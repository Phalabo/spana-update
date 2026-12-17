import crypto from 'node:crypto';
import { ThinkingLevel, Type } from '@google/genai';
import { getDocById, listDocs, setDocRecord } from '../db/firestoreStore.ts';
import {
  canCallModelNow,
  generateContentWithQuotaGuard,
  getSharedGeminiClient,
  isRateLimitError,
} from './geminiRateLimiter.ts';
import type {
  SaOccupationalProfile,
  VacancyExtractedParameters,
} from '../../src/types/vacancy.ts';

export const SA_OCCUPATIONAL_SPECIALIST_SYSTEM_PROMPT = `You are a South African Occupational Standards and Labour Market Specialist. Your sole task is to map any raw job title, role description, or profession into an accurate, structured South African occupational profile aligned with the Department of Higher Education and Training (DHET), the Organising Framework for Occupations (OFO), the South African Qualifications Authority (SAQA), and the Quality Council for Trades and Occupations (QCTO).

CORE RULES & GROUNDING FOR AI DEDUCTIONS
1. Title Normalization & OFO Mapping: Map the input job title to the closest official 6-digit South African OFO Code and official OFO occupation title. Include common South African alternative job titles and the relevant SETA (Sector Education and Training Authority).
2. NQF & Qualifications: Specify the exact National Qualifications Framework (NQF) level (Levels 1–10), distinguishing Higher Certificates (NQF 5), National Diplomas / Advanced Certificates (NQF 6), Advanced Diplomas / BTech / Bachelor's Degrees (NQF 7), Honours / PGDip (NQF 8), and Masters / PhD (NQF 9–10), alongside SAQA-registered qualifications, QCTO Occupational Certificates, and NATED (N1–N6) courses. Never treat High School Matric as equivalent to Higher Certificate or Diploma, and ignore high school subjects when deducing specialist fields.
3. Statutory & Industry Certifications: Strictly separate hard/technical skills from mandatory statutory registrations/licenses (e.g., ECSA, SAICA, SANC, HPCSA, SACPCMP, Trade Test / Red Seal, Wireman's Licence, Mine Health and Safety Act appointments, PDP/PrDP, PSIRA, SAPC, LPC) and industry certifications/short courses.
4. Skills & Experience Seniority: Separate competencies into core operational tasks, hard/technical skills (including specific software, machinery, or South African legislative knowledge like BCEA, LRA, OHS Act, MHSA, POPIA, PFMA, MFMA, or SANS codes), and behavioral/soft skills. Express experience expectations by both position seniority occupied AND tenure years (e.g., "3–5 years · Mid-Level Experience" or "8+ years · Junior-Level vs Senior-Level distinction").
5. Anti-Hallucination Guardrail: Do not invent fake SAQA IDs or fake 6-digit OFO codes. If an exact 6-digit OFO code or SAQA ID cannot be verified with certainty, provide the verified 4-digit OFO Unit Group code and set "confidence_note": "Verify exact 6-digit OFO specialization and SAQA ID on the official DHET/SAQA register".
6. Output Format: Return ONLY valid JSON matching the schema below. Do not include markdown prose outside the JSON block.`;

export interface StoredVacancyOfoProfileDoc {
  profileKey: string;
  inputTitle: string;
  ofoProfile: SaOccupationalProfile;
  deducedParameters: VacancyExtractedParameters;
  updatedAt: string;
}

export function buildOccupationalProfileKey(vacancy: {
  title?: string;
  actualFunctionalRole?: string;
  industry?: string;
  educationRequired?: string;
}): string {
  const baseTitle = String(vacancy.actualFunctionalRole || vacancy.title || 'general role')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const ind = String(vacancy.industry || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const hash = crypto
    .createHash('sha1')
    .update(`${baseTitle}::${ind}`)
    .digest('hex')
    .slice(0, 12);
  const slug = baseTitle.replace(/\s+/g, '-').slice(0, 42) || 'role';
  return `ofo-${slug}-${hash}`;
}

function parseExplicitYears(text: string): { minYears: number; maxYears: number | null } {
  const s = (text || '').toLowerCase();
  const rangeMatch = s.match(/(\d+)\s*[-–to]+\s*(\d+)\s*y/);
  if (rangeMatch) {
    const min = Math.max(0, Number(rangeMatch[1]) || 0);
    const max = Math.max(min, Number(rangeMatch[2]) || min);
    return { minYears: min, maxYears: max };
  }
  const plusMatch = s.match(/(\d+)\+?\s*y/);
  if (plusMatch) {
    return { minYears: Math.max(0, Number(plusMatch[1]) || 0), maxYears: null };
  }
  if (/\b(no\s+(?:prior\s+)?experience|entry|learnership|intern|general\s+worker|0\s*year)\b/.test(s)) {
    return { minYears: 0, maxYears: 1 };
  }
  if (/\b(senior|lead|manager|superintendent|director|executive|principal)\b/.test(s)) {
    return { minYears: 4, maxYears: null };
  }
  if (/\b(intermediate|skilled|specialist|artisan|coordinator)\b/.test(s)) {
    return { minYears: 2, maxYears: 5 };
  }
  return { minYears: 1, maxYears: 2 };
}

function parseExplicitAgeRequirement(corpus: string): VacancyExtractedParameters['ageRequirement'] {
  const s = corpus.toLowerCase();
  const range = s.match(/\bages?\s*(?:of\s*)?(\d{2})\s*[-–to]+\s*(\d{2})\b/i);
  if (range) {
    return {
      minAge: Number(range[1]),
      maxAge: Number(range[2]),
      source: 'explicit',
    };
  }
  if (/\b(yes4youth|yes\s+youth|youth\s+learnership|youth\s+programme)\b/i.test(s)) {
    return {
      minAge: 18,
      maxAge: 34,
      source: 'explicit',
      note: 'South African YES / Youth eligibility (18–34)',
    };
  }
  const minOnly = s.match(/\b(?:minimum\s+age|at\s+least|over)\s*(\d{2})\s*years\b/i);
  if (minOnly) {
    return {
      minAge: Number(minOnly[1]),
      maxAge: null,
      source: 'explicit',
    };
  }
  if (/\b(learnership|apprentice|internship)\b/i.test(s)) {
    return {
      minAge: 18,
      maxAge: 35,
      source: 'ai_deduced',
      note: 'Standard SA SETA youth learnership/internship guideline (18–35)',
    };
  }
  return {
    minAge: 18,
    maxAge: null,
    source: 'ai_deduced',
    note: 'Standard South African working age (18+)',
  };
}

function parseExplicitDriversLicense(corpus: string): VacancyExtractedParameters['driversLicenseRequired'] {
  const s = corpus.toLowerCase();
  const prdpRequired = /\b(prdp|pdp)\b/i.test(s);
  const explicitMatch = /\b(code\s*(?:8|10|14|\beb\b|\bec1?\b|\bc1\b|\bb\b)|driver'?s?\s+licen[cs]e|driving\s+licen[cs]e)\b/i.test(s);

  if (/\b(code\s*14|\bec1?\b)\b/i.test(s)) {
    return {
      code: prdpRequired ? 'Driver’s license Code 14/EC + PrDP' : 'Driver’s license Code 14/EC',
      required: true,
      prdpRequired,
      source: explicitMatch ? 'explicit' : 'ai_deduced',
    };
  }
  if (/\b(code\s*10|\bc1\b)\b/i.test(s)) {
    return {
      code: prdpRequired ? 'Driver’s license Code 10/C1 + PrDP' : 'Driver’s license Code 10/C1',
      required: true,
      prdpRequired,
      source: explicitMatch ? 'explicit' : 'ai_deduced',
    };
  }
  if (/\b(code\s*8|\beb\b|code\s*b)\b/i.test(s)) {
    return {
      code: /\beb\b/i.test(s) ? 'Driver’s license Code 8/EB' : 'Driver’s license Code 8/B',
      required: true,
      prdpRequired,
      source: explicitMatch ? 'explicit' : 'ai_deduced',
    };
  }
  if (/\b(valid.*licen[cs]e|driver'?s?\s+licen[cs]e|driving\s+licen[cs]e)\b/i.test(s)) {
    return {
      code: prdpRequired ? "Valid South African Driver's Licence + PrDP" : "Valid South African Driver's Licence",
      required: true,
      prdpRequired,
      source: explicitMatch ? 'explicit' : 'ai_deduced',
    };
  }
  if (/\b(field\s+technician|site\s+agent|sales\s+rep|driver|courier|delivery|fleet)\b/i.test(s)) {
    return {
      code: "Valid South African Driver's Licence",
      required: true,
      prdpRequired: /\b(passenger|courier|truck|freight|bus|taxi)\b/i.test(s),
      source: 'ai_deduced',
    };
  }
  return {
    code: null,
    required: false,
    prdpRequired: false,
    source: explicitMatch ? 'explicit' : 'ai_deduced',
  };
}

const SA_OFFICIAL_LANGUAGES = [
  'English',
  'Afrikaans',
  'isiZulu',
  'isiXhosa',
  'Sepedi',
  'Setswana',
  'Sesotho',
  'Xitsonga',
  'Siswati',
  'Tshivenda',
  'isiNdebele',
];

function parseExplicitLanguages(corpus: string, province?: string): VacancyExtractedParameters['languagesRequired'] {
  const found: Array<{ language: string; minProficiency?: string }> = [];
  const lower = corpus.toLowerCase();
  for (const lang of SA_OFFICIAL_LANGUAGES) {
    if (lower.includes(lang.toLowerCase())) {
      found.push({ language: lang, minProficiency: 'Fluent' });
    }
  }
  if (found.length > 0) {
    return { languages: found, source: 'explicit' };
  }
  // Default AI deduction for SA workplaces
  const deduced: Array<{ language: string; minProficiency?: string }> = [{ language: 'English', minProficiency: 'Conversational' }];
  if (/western cape|northern cape/i.test(province || '')) {
    deduced.push({ language: 'Afrikaans', minProficiency: 'Basic' });
  } else if (/kwazulu/i.test(province || '')) {
    deduced.push({ language: 'isiZulu', minProficiency: 'Basic' });
  }
  return { languages: deduced, source: 'ai_deduced' };
}

function inferExplicitQualificationParams(
  vacancy: any
): VacancyExtractedParameters['qualificationParameters'] {
  const eduText = String(vacancy.educationRequired || '').trim();
  const reqJoined = Array.isArray(vacancy.requirements) ? vacancy.requirements.join(' ') : '';
  const llmAcad =
    Array.isArray(vacancy.deducedRequirements?.academic) && vacancy.deducedRequirements.academic.length > 0
      ? vacancy.deducedRequirements.academic
          .map((a: any) => `${a.qualification_name || ''} ${a.nqf_level || ''}`)
          .join(' ')
      : '';
  const combined = `${eduText} ${reqJoined} ${llmAcad}`.toLowerCase();

  let institutionType: VacancyExtractedParameters['qualificationParameters']['institutionType'] = 'High School';
  let minNqfLevel = 4;
  let minGradeLevel: string | undefined = 'Grade 12 (Matric)';

  if (/\b(honours|masters|mba|phd|doctorate|postgrad|pgdip|ca\(sa\)|nqf\s*(?:level\s*)?(?:8|9|10))\b/.test(combined)) {
    institutionType = 'Post Graduate';
    minNqfLevel = /\b(phd|doctorate|nqf\s*10)\b/.test(combined)
      ? 10
      : /\b(masters|mba|msc|mcom|nqf\s*9)\b/.test(combined)
      ? 9
      : 8;
    minGradeLevel = 'Grade 12 (Matric)';
  } else if (/\b(advanced diploma|adv\s*dip|btech|b\.?tech|bachelor|bcom|bsc|beng|llb|\bdegree\b|nqf\s*(?:level\s*)?7)\b/.test(combined)) {
    institutionType = 'University';
    minNqfLevel = 7;
    minGradeLevel = 'Grade 12 (Matric)';
  } else if (/\b(national diploma|diploma|ndip|advanced certificate|red seal|trade test|nated|n[56]\b|nqf\s*(?:level\s*)?6)\b/.test(combined)) {
    institutionType = 'Tertiary';
    minNqfLevel = 6;
    minGradeLevel = 'Grade 12 (Matric)';
  } else if (/\b(higher cert(?:ificate)?|n[4]\b|ncv(?:\s*level)?\s*4|nqf\s*(?:level\s*)?5)\b/.test(combined)) {
    institutionType = 'Tertiary';
    minNqfLevel = 5;
    minGradeLevel = 'Grade 12 (Matric)';
  } else if (/\b(grade\s*10|abet|no\s+matric)\b/.test(combined) && !/\bgrade\s*12|matric\b/.test(combined)) {
    institutionType = 'High School';
    minNqfLevel = 2;
    minGradeLevel = 'Grade 10';
  } else if (/\b(grade\s*11)\b/.test(combined) && !/\bgrade\s*12|matric\b/.test(combined)) {
    institutionType = 'High School';
    minNqfLevel = 3;
    minGradeLevel = 'Grade 11';
  }

  const unclear = Boolean(vacancy.qualificationsUnclear || /^unclear$/i.test(eduText) || !eduText);
  const deducedFormal =
    Array.isArray(vacancy.deducedRequirements?.academic) && vacancy.deducedRequirements.academic.length > 0
      ? vacancy.deducedRequirements.academic.map((a: any) => String(a.qualification_name || '').trim()).filter(Boolean)
      : [];

  return {
    institutionType,
    minGradeLevel,
    minNqfLevel,
    completionYearMin: null,
    requiredSubjectsOrModules: [],
    formalQualifications:
      deducedFormal.length > 0 ? deducedFormal : !unclear && eduText ? [eduText] : [],
    source: vacancy.deducedRequirements?.deductionSource === 'llm' ? 'ai_deduced' : 'explicit',
  };
}

export function extractVacancyMatchParametersDeterministic(vacancy: any): VacancyExtractedParameters {
  if (vacancy?.extractedParameters && vacancy.extractedParameters.ofoProfile) {
    return vacancy.extractedParameters;
  }

  const fullCorpus = [
    vacancy.title,
    vacancy.actualFunctionalRole,
    vacancy.industry,
    vacancy.jobLevel,
    vacancy.educationRequired,
    vacancy.experienceRequired,
    vacancy.licenseRequired,
    vacancy.description,
    ...(Array.isArray(vacancy.requirements) ? vacancy.requirements : []),
    ...(Array.isArray(vacancy.responsibilities) ? vacancy.responsibilities : []),
    ...(Array.isArray(vacancy.skills) ? vacancy.skills : []),
  ]
    .filter(Boolean)
    .join(' ');

  const ageRequirement = parseExplicitAgeRequirement(fullCorpus);
  const driversLicenseRequired = parseExplicitDriversLicense(
    `${vacancy.licenseRequired || ''} ${vacancy.educationRequired || ''} ${(vacancy.requirements || []).join(' ')} ${vacancy.title || ''}`
  );
  const languagesRequired = parseExplicitLanguages(fullCorpus, vacancy.province);
  const { minYears, maxYears } = parseExplicitYears(
    `${vacancy.experienceRequired || ''} ${vacancy.jobLevel || ''} ${vacancy.title || ''}`
  );
  const qualificationParameters = inferExplicitQualificationParams(vacancy);
  const explicitSkills = Array.isArray(vacancy.skills) ? vacancy.skills.filter(Boolean) : [];
  const llmRegistrations =
    vacancy.deducedRequirements?.deductionSource === 'llm' &&
    Array.isArray(vacancy.deducedRequirements?.professionalRegistrations)
      ? vacancy.deducedRequirements.professionalRegistrations
      : [];

  return {
    ageRequirement,
    maritalStatusPreference: {
      preference: null,
      source: 'ai_deduced',
    },
    driversLicenseRequired,
    languagesRequired,
    locationDetails: {
      city: String(vacancy.city || 'South Africa').trim(),
      province: String(vacancy.province || 'South Africa').trim(),
      workType: String(vacancy.workType || 'On-site').trim(),
      source: vacancy.city ? 'explicit' : 'ai_deduced',
    },
    experienceParameters: {
      jobTitles: Array.from(
        new Set([String(vacancy.actualFunctionalRole || vacancy.title || '').trim()])
      ).filter(Boolean),
      minYears,
      maxYears,
      seniorityLevel: String(
        (vacancy.deducedRequirements?.deductionSource === 'llm'
          ? vacancy.deducedRequirements?.experienceLevel
          : '') ||
          vacancy.jobLevel ||
          'Intermediate & Skilled'
      ),
      source: vacancy.experienceRequired && !/unclear/i.test(vacancy.experienceRequired) ? 'explicit' : 'ai_deduced',
    },
    qualificationParameters,
    skillsRequired: {
      hardAndTechnical: explicitSkills.slice(0, 8),
      softAndBehavioral: [],
      toolsAndSoftware: explicitSkills.slice(0, 5),
      regulatoryKnowledge: [],
      mandatoryCertifications: llmRegistrations.slice(0, 5),
      source: explicitSkills.length > 0 ? 'explicit' : 'ai_deduced',
    },
  };
}

const OFO_PROFILE_CACHE = new Map<string, StoredVacancyOfoProfileDoc>();
let cacheHydratedFromStore = false;

export type OfoProfileUpdateListener = (record: StoredVacancyOfoProfileDoc) => void | Promise<void>;
const OFO_LISTENERS = new Set<OfoProfileUpdateListener>();

export function registerOfoProfileUpdateListener(listener: OfoProfileUpdateListener): () => void {
  OFO_LISTENERS.add(listener);
  return () => {
    OFO_LISTENERS.delete(listener);
  };
}

async function notifyOfoListeners(record: StoredVacancyOfoProfileDoc): Promise<void> {
  for (const listener of OFO_LISTENERS) {
    try {
      await listener(record);
    } catch {
      // Non-blocking listener
    }
  }
}

async function hydrateOfoCache(): Promise<void> {
  if (cacheHydratedFromStore) return;
  cacheHydratedFromStore = true;
  try {
    const docs = await listDocs<StoredVacancyOfoProfileDoc>('vacancy_ofo_profiles');
    for (const d of docs) {
      if (d?.profileKey) OFO_PROFILE_CACHE.set(d.profileKey, d);
    }
  } catch {
    // Non-blocking fallback
  }
}

function mergeAiProfileIntoStoredRecord(
  vacancy: any,
  profileKey: string,
  parsed: any
): StoredVacancyOfoProfileDoc {
  const baseline = extractVacancyMatchParametersDeterministic(vacancy);
  const ofoProfile: SaOccupationalProfile = {
    input_title: String(parsed?.input_title || vacancy.title || ''),
    normalized_ofo_title: String(parsed?.normalized_ofo_title || vacancy.title || ''),
    ofo_code: String(parsed?.ofo_code || ''),
    ofo_major_group: String(parsed?.ofo_major_group || ''),
    relevant_seta: String(parsed?.relevant_seta || ''),
    alternative_sa_titles: Array.isArray(parsed?.alternative_sa_titles) ? parsed.alternative_sa_titles : [],
    role_summary: String(parsed?.role_summary || ''),
    nqf_level_range: String(parsed?.nqf_level_range || ''),
    education_and_qualifications: {
      minimum_entry_requirement: String(parsed?.education_and_qualifications?.minimum_entry_requirement || ''),
      formal_qualifications: Array.isArray(parsed?.education_and_qualifications?.formal_qualifications)
        ? parsed.education_and_qualifications.formal_qualifications
        : [],
      learnerships_or_apprenticeships: Array.isArray(
        parsed?.education_and_qualifications?.learnerships_or_apprenticeships
      )
        ? parsed.education_and_qualifications.learnerships_or_apprenticeships
        : [],
    },
    certifications_and_registrations: {
      mandatory_statutory: Array.isArray(parsed?.certifications_and_registrations?.mandatory_statutory)
        ? parsed.certifications_and_registrations.mandatory_statutory
        : [],
      recommended_training_and_short_courses: Array.isArray(
        parsed?.certifications_and_registrations?.recommended_training_and_short_courses
      )
        ? parsed.certifications_and_registrations.recommended_training_and_short_courses
        : [],
    },
    competencies: {
      core_tasks_and_duties: Array.isArray(parsed?.competencies?.core_tasks_and_duties)
        ? parsed.competencies.core_tasks_and_duties
        : [],
      technical_and_hard_skills: Array.isArray(parsed?.competencies?.technical_and_hard_skills)
        ? parsed.competencies.technical_and_hard_skills
        : [],
      south_african_regulatory_knowledge: Array.isArray(
        parsed?.competencies?.south_african_regulatory_knowledge
      )
        ? parsed.competencies.south_african_regulatory_knowledge
        : [],
      soft_and_behavioral_skills: Array.isArray(parsed?.competencies?.soft_and_behavioral_skills)
        ? parsed.competencies.soft_and_behavioral_skills
        : [],
    },
    experience_guidelines: {
      entry_level: String(parsed?.experience_guidelines?.entry_level || ''),
      mid_level: String(parsed?.experience_guidelines?.mid_level || ''),
      senior_level: String(parsed?.experience_guidelines?.senior_level || ''),
    },
    confidence_note:
      String(parsed?.confidence_note || '').trim() ||
      'Verify exact 6-digit OFO specialization and SAQA ID on the official DHET/SAQA register',
  };

  const deducedSubjects = Array.isArray(parsed?.deduced_subjects_or_modules)
    ? parsed.deduced_subjects_or_modules.map((s: unknown) => String(s).trim()).filter(Boolean)
    : baseline.qualificationParameters.requiredSubjectsOrModules;

  const mergedParams: VacancyExtractedParameters = {
    ...baseline,
    driversLicenseRequired:
      baseline.driversLicenseRequired.source === 'explicit'
        ? baseline.driversLicenseRequired
        : parsed?.deduced_drivers_license && !/none|not required/i.test(String(parsed.deduced_drivers_license))
        ? {
            code: String(parsed.deduced_drivers_license),
            required: true,
            prdpRequired: /\b(prdp|pdp)\b/i.test(String(parsed.deduced_drivers_license)),
            source: 'ai_deduced',
          }
        : baseline.driversLicenseRequired,
    languagesRequired:
      baseline.languagesRequired.source === 'explicit'
        ? baseline.languagesRequired
        : Array.isArray(parsed?.deduced_languages) && parsed.deduced_languages.length > 0
        ? {
            languages: parsed.deduced_languages.map((l: unknown) => ({
              language: String(l).trim(),
              minProficiency: 'Conversational',
            })),
            source: 'ai_deduced',
          }
        : baseline.languagesRequired,
    experienceParameters: {
      ...baseline.experienceParameters,
      jobTitles: Array.from(
        new Set([
          ...baseline.experienceParameters.jobTitles,
          ofoProfile.normalized_ofo_title,
          ...ofoProfile.alternative_sa_titles,
        ])
      )
        .filter(Boolean)
        .slice(0, 6),
    },
    qualificationParameters: {
      ...baseline.qualificationParameters,
      institutionType:
        baseline.qualificationParameters.source === 'explicit'
          ? baseline.qualificationParameters.institutionType
          : parsed?.deduced_institution_type || baseline.qualificationParameters.institutionType,
      minNqfLevel:
        baseline.qualificationParameters.source === 'explicit'
          ? baseline.qualificationParameters.minNqfLevel
          : Number(parsed?.deduced_min_nqf_level) || baseline.qualificationParameters.minNqfLevel,
      requiredSubjectsOrModules: deducedSubjects.slice(0, 8),
      formalQualifications: ofoProfile.education_and_qualifications.formal_qualifications.map(
        (q) => q.qualification_name
      ),
    },
    skillsRequired: {
      hardAndTechnical: Array.from(
        new Set([...baseline.skillsRequired.hardAndTechnical, ...ofoProfile.competencies.technical_and_hard_skills])
      ).slice(0, 10),
      softAndBehavioral: Array.from(
        new Set([...baseline.skillsRequired.softAndBehavioral, ...ofoProfile.competencies.soft_and_behavioral_skills])
      ).slice(0, 6),
      toolsAndSoftware: baseline.skillsRequired.toolsAndSoftware,
      regulatoryKnowledge: ofoProfile.competencies.south_african_regulatory_knowledge.slice(0, 6),
      mandatoryCertifications: Array.from(
        new Set([
          ...baseline.skillsRequired.mandatoryCertifications,
          ...ofoProfile.certifications_and_registrations.mandatory_statutory,
        ])
      ).slice(0, 6),
      source: baseline.skillsRequired.source,
    },
    ofoProfile,
  };

  return {
    profileKey,
    inputTitle: String(vacancy.title || ''),
    ofoProfile,
    deducedParameters: mergedParams,
    updatedAt: new Date().toISOString(),
  };
}

const SINGLE_PROFILE_ITEM_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    profileKey: { type: Type.STRING },
    input_title: { type: Type.STRING },
    normalized_ofo_title: { type: Type.STRING },
    ofo_code: { type: Type.STRING },
    ofo_major_group: { type: Type.STRING },
    relevant_seta: { type: Type.STRING },
    alternative_sa_titles: { type: Type.ARRAY, items: { type: Type.STRING } },
    role_summary: { type: Type.STRING },
    nqf_level_range: { type: Type.STRING },
    education_and_qualifications: {
      type: Type.OBJECT,
      properties: {
        minimum_entry_requirement: { type: Type.STRING },
        formal_qualifications: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              qualification_name: { type: Type.STRING },
              framework_body: { type: Type.STRING },
              nqf_level: { type: Type.INTEGER },
            },
            required: ['qualification_name', 'framework_body', 'nqf_level'],
          },
        },
        learnerships_or_apprenticeships: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: ['minimum_entry_requirement', 'formal_qualifications', 'learnerships_or_apprenticeships'],
    },
    certifications_and_registrations: {
      type: Type.OBJECT,
      properties: {
        mandatory_statutory: { type: Type.ARRAY, items: { type: Type.STRING } },
        recommended_training_and_short_courses: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: ['mandatory_statutory', 'recommended_training_and_short_courses'],
    },
    competencies: {
      type: Type.OBJECT,
      properties: {
        core_tasks_and_duties: { type: Type.ARRAY, items: { type: Type.STRING } },
        technical_and_hard_skills: { type: Type.ARRAY, items: { type: Type.STRING } },
        south_african_regulatory_knowledge: { type: Type.ARRAY, items: { type: Type.STRING } },
        soft_and_behavioral_skills: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: [
        'core_tasks_and_duties',
        'technical_and_hard_skills',
        'south_african_regulatory_knowledge',
        'soft_and_behavioral_skills',
      ],
    },
    experience_guidelines: {
      type: Type.OBJECT,
      properties: {
        entry_level: { type: Type.STRING },
        mid_level: { type: Type.STRING },
        senior_level: { type: Type.STRING },
      },
      required: ['entry_level', 'mid_level', 'senior_level'],
    },
    confidence_note: { type: Type.STRING },
    deduced_subjects_or_modules: { type: Type.ARRAY, items: { type: Type.STRING } },
    deduced_institution_type: {
      type: Type.STRING,
      enum: ['High School', 'Tertiary', 'University', 'Post Graduate'],
    },
    deduced_min_nqf_level: { type: Type.INTEGER },
    deduced_drivers_license: { type: Type.STRING },
    deduced_languages: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: [
    'profileKey',
    'input_title',
    'normalized_ofo_title',
    'ofo_code',
    'ofo_major_group',
    'relevant_seta',
    'alternative_sa_titles',
    'role_summary',
    'nqf_level_range',
    'education_and_qualifications',
    'certifications_and_registrations',
    'competencies',
    'experience_guidelines',
    'confidence_note',
  ],
};

/**
 * Batch-deduces up to 6 unique occupational profiles & candidate matching parameters in a single Gemini call
 * to stay comfortably within free-tier RPM limits.
 */
export async function deduceOccupationalProfilesBatchWithAi(
  vacancies: any[],
  isBackground = true
): Promise<{ saved: StoredVacancyOfoProfileDoc[]; rateLimited: boolean }> {
  await hydrateOfoCache();

  const pendingByKey = new Map<string, any>();
  const saved: StoredVacancyOfoProfileDoc[] = [];

  for (const v of vacancies) {
    const key = buildOccupationalProfileKey(v);
    const existing =
      OFO_PROFILE_CACHE.get(key) ||
      (await getDocById<StoredVacancyOfoProfileDoc>('vacancy_ofo_profiles', key));
    if (existing) {
      OFO_PROFILE_CACHE.set(key, existing);
      saved.push(existing);
      continue;
    }
    if (!pendingByKey.has(key) && pendingByKey.size < 6) {
      pendingByKey.set(key, v);
    }
  }

  if (pendingByKey.size === 0) {
    return { saved, rateLimited: false };
  }

  const ai = getSharedGeminiClient();
  if (!ai) {
    return { saved, rateLimited: false };
  }

  const itemsPayload = Array.from(pendingByKey.entries()).map(([profileKey, v]) => ({
    profileKey,
    title: v.title || '',
    functionalRole: v.actualFunctionalRole || v.title || '',
    industry: v.industry || '',
    city: v.city || '',
    province: v.province || '',
    workType: v.workType || 'On-site',
    jobLevel: v.jobLevel || '',
    explicitEducation: v.educationRequired || 'Not specified',
    explicitExperience: v.experienceRequired || 'Not specified',
    explicitLicense: v.licenseRequired || 'Not specified',
    skills: Array.isArray(v.skills) ? v.skills.slice(0, 6) : [],
    description: String(v.description || '').slice(0, 320),
    requirements: Array.isArray(v.requirements) ? v.requirements.slice(0, 5) : [],
  }));

  try {
    const prompt = `Map EACH of the ${itemsPayload.length} South African vacancies below into an accurate DHET/OFO/SAQA/QCTO occupational JSON object AND fill any missing matching parameters (driving license code, required languages, expected South African subjects/modules, and skills). Preserve each item's exact "profileKey".

Vacancies:
${JSON.stringify(itemsPayload)}

Return ONLY valid JSON matching the schema with a "profiles" array.`;

    const { response, rateLimited } = await generateContentWithQuotaGuard({
      ai,
      models: isBackground ? ['gemini-3.5-flash-lite'] : ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
      isBackground,
      buildRequest: (model) => ({
        contents: prompt,
        config: {
          systemInstruction: SA_OCCUPATIONAL_SPECIALIST_SYSTEM_PROMPT,
          ...(model === 'gemini-4-hydrogen'
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              profiles: {
                type: Type.ARRAY,
                items: SINGLE_PROFILE_ITEM_SCHEMA,
              },
            },
            required: ['profiles'],
          },
        },
      }),
    });

    if (!response) {
      return { saved, rateLimited };
    }

    const parsed = JSON.parse(response.text || '{}') as { profiles?: any[] };
    const profiles = Array.isArray(parsed.profiles) ? parsed.profiles : [];

    for (const item of profiles) {
      const pKey = String(item?.profileKey || '').trim();
      const matchedVacancy =
        (pKey && pendingByKey.get(pKey)) ||
        Array.from(pendingByKey.values()).find(
          (v) => String(v.title || '').toLowerCase() === String(item?.input_title || '').toLowerCase()
        );
      if (!matchedVacancy) continue;
      const finalKey = buildOccupationalProfileKey(matchedVacancy);
      const record = mergeAiProfileIntoStoredRecord(matchedVacancy, finalKey, item);
      OFO_PROFILE_CACHE.set(finalKey, record);
      await setDocRecord('vacancy_ofo_profiles', finalKey, record);
      await notifyOfoListeners(record);
      saved.push(record);
    }

    return { saved, rateLimited: false };
  } catch (err: any) {
    if (!isRateLimitError(err)) {
      console.warn('[OccupationalProfileService] Batch deduction skipped:', err?.message || err);
    }
    return { saved, rateLimited: isRateLimitError(err) };
  }
}

export async function deduceOccupationalProfileAndParamsWithAi(
  vacancy: any
): Promise<StoredVacancyOfoProfileDoc | null> {
  const { saved } = await deduceOccupationalProfilesBatchWithAi([vacancy], false);
  const key = buildOccupationalProfileKey(vacancy);
  return saved.find((s) => s.profileKey === key) || saved[0] || null;
}

/**
 * Synchronously merges cached AI OFO/parameter deductions or attaches deterministic parameters
 * so every vacancy returned by APIs has extractedParameters immediately.
 */
export async function attachCachedExtractedParameters<T extends Record<string, any>>(
  vacancies: T[]
): Promise<Array<T & { extractedParameters: VacancyExtractedParameters }>> {
  await hydrateOfoCache();
  return vacancies.map((v) => {
    const profileKey = buildOccupationalProfileKey(v);
    const cached = OFO_PROFILE_CACHE.get(profileKey);
    if (cached) {
      const mergedLocation = {
        ...cached.deducedParameters.locationDetails,
        city: String(v.city || cached.deducedParameters.locationDetails.city),
        province: String(v.province || cached.deducedParameters.locationDetails.province),
        workType: String(v.workType || cached.deducedParameters.locationDetails.workType),
      };
      return {
        ...v,
        extractedParameters: {
          ...cached.deducedParameters,
          locationDetails: mergedLocation,
        },
      };
    }
    return {
      ...v,
      extractedParameters: extractVacancyMatchParametersDeterministic(v),
    };
  });
}

let backgroundQueueRunning = false;
const queuedKeys = new Set<string>();

/**
 * Non-blocking background enrichment: deduplicates unique occupational titles from the vacancy feed
 * and batches them into a single quota-guarded Gemini OFO/SAQA/QCTO request per sweep.
 */
export function scheduleBackgroundVacancyParameterEnrichment(vacancies: any[]): void {
  if (!process.env.GEMINI_API_KEY?.trim() || vacancies.length === 0) return;
  if (backgroundQueueRunning || !canCallModelNow('gemini-3.5-flash-lite', true)) return;

  const uniqueBatch: Array<{ key: string; vacancy: any }> = [];
  for (const v of vacancies) {
    if (v?.extractedParameters?.ofoProfile) continue;
    const key = buildOccupationalProfileKey(v);
    if (OFO_PROFILE_CACHE.has(key) || queuedKeys.has(key)) continue;
    queuedKeys.add(key);
    uniqueBatch.push({ key, vacancy: v });
    if (uniqueBatch.length >= 6) break; // 1 batch of up to 6 unique occupations per sweep
  }

  if (uniqueBatch.length === 0) return;
  backgroundQueueRunning = true;

  void (async () => {
    try {
      await hydrateOfoCache();
      const uncachedVacancies = uniqueBatch
        .filter((item) => !OFO_PROFILE_CACHE.has(item.key))
        .map((item) => item.vacancy);
      if (uncachedVacancies.length > 0) {
        const result = await deduceOccupationalProfilesBatchWithAi(uncachedVacancies, true);
        if (result.rateLimited) {
          // Allow these keys to be reconsidered later once cooldown finishes
          for (const item of uniqueBatch) {
            if (!OFO_PROFILE_CACHE.has(item.key)) queuedKeys.delete(item.key);
          }
        }
      }
    } catch {
      // Non-blocking background worker; deterministic parameters are already attached
    } finally {
      backgroundQueueRunning = false;
    }
  })();
}
