import crypto from 'node:crypto';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { getDocById, setDocRecord } from '../db/firestoreStore.ts';
import { generateContentWithQuotaGuard, isRateLimitError } from './geminiRateLimiter.ts';
import {
  cleanPlainTextPreserveLines,
  extractStructuredVacancyDetails,
  hasExplicitSoftwareItSignal,
  inferHolisticSuitableQualifications,
  inferNqfAndInstitutions,
  inferSpecificDisciplineLabel,
  normalizeQuestionRequirementLine,
  type DeducedAcademicQualification,
  type DeducedRequirementsBundle,
} from './vacancyExtractor.ts';
import {
  CULTURE_VALUES_RE,
  distillToConciseBullet,
  excludeCompetenciesAndAptitudesFromRequirements,
  extractHeadingRequirementSentences,
  extractVacancyStructuredSections,
  isolateQualificationsFromMinimumRequirements,
  MIN_REQ_NOISE_HEADING_RE,
  PARSE_ADVANTAGEOUS_HEADING_RE,
  PARSE_REQUIREMENT_HEADING_RE,
  splitParagraphIntoSentences,
  stripPostAndSalaryGrades,
  type VacancyStructuredSections,
} from '../../src/utils/qualificationHierarchy.ts';

export type HashExtractionMethod = 'local_rules' | 'llm';

export interface VacancyClarityAssessment {
  isStructuredAndUnambiguous: boolean;
  clarityScore: number;
  hasExplicitHeadings: boolean;
  hasStructuredBullets: boolean;
  bulletCount: number;
  reasons: string[];
  ambiguitySignals: string[];
}

export interface VacancyTextDeductionRecord {
  textHash: string;
  extractionMethod: HashExtractionMethod;
  isStructuredAndUnambiguous: boolean;
  clarityScore: number;
  clarityAssessment: VacancyClarityAssessment;
  mandatoryQualifications: string[];
  preferredSkills: string[];
  educationRequired: string;
  experienceRequired: string;
  licenseRequired?: string;
  deducedRequirements: DeducedRequirementsBundle;
  createdAt: string;
  updatedAt: string;
}

export interface VacancyHashExtractionResult extends VacancyTextDeductionRecord {
  cacheHit: boolean;
}

export class VacancyHashExtractionError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.name = 'VacancyHashExtractionError';
    this.status = status;
  }
}

const MEMORY_HASH_CACHE = new Map<string, VacancyTextDeductionRecord>();
const INFLIGHT_BY_HASH = new Map<string, Promise<VacancyHashExtractionResult>>();

const PREFERRED_LINE_RE =
  /\b(advantageous|added\s+advantage|preferred|preferable|desirable|nice\s+to\s+have|bonus|asset|beneficial|would\s+be\s+an?\s+advantage)\b/i;

const MANDATORY_LINE_RE =
  /\b(must\s+have|mandatory|required|essential|minimum|matric|grade\s*1[0-2]|nsc|nqf|diploma|degree|bachelor|honours|masters|red\s*seal|trade\s*test|certificate|licen[cs]e|code\s*(?:8|10|14|b|eb|c1|ec)|prdp|psira|private\s+security\s+industry\s+regulatory\s+authority|sanc|south\s+african?\s+nursing\s+council|government\s+notice\s*r?425|r\.?425|saica|ecsa|hpcsa|health\s+professions\s+council|sapc|south\s+african?\s+pharmacy\s+council|samtrac|after\s+registration|years?\s+(?:of\s+)?(?:[a-z]+\s+){0,4}experience)\b/i;

const EXPLICIT_HEADING_RE =
  /^(?:minimum\s+|essential\s+|mandatory\s+|basic\s+|desired\s+|preferred\s+|key\s+|job\s+|role\s+)?(?:requirements?|qualifications?(?:\s*(?:&|and)\s*(?:experience|skills|attributes|competencies))?|eligibility(?:\s+criteria)?|education(?:\s*(?:&|and)\s*(?:experience|training))?|skills?(?:\s*(?:&|and)\s*(?:experience|qualifications?|competencies))?|must\s+have|preferred\s+skills?|advantageous)\s*(?::|$)/i;

const AMBIGUOUS_HEDGING_RE =
  /\b(relevant\s+qualification|equivalent\s+experience|related\s+(?:field|qualification|degree|diploma)|appropriate\s+qualification|or\s+similar|or\s+equivalent|depending\s+on\s+experience|advantageous\s+if|negotiable\s+based\s+on|various\s+duties|dynamic\s+all[- ]rounder)\b/i;

const CONFLICTING_LEVEL_GROUP_A_RE = /\b(matric|grade\s*12|nsc|entry[- ]level|no\s+experience|0[-–]1\s*year)\b/i;
const CONFLICTING_LEVEL_GROUP_B_RE = /\b(honours|masters|mba|phd|doctorate|5\+\s*years|7\+\s*years|10\+\s*years|senior\s+manager|director|executive)\b/i;

/**
 * Normalizes vacancy text consistently for cryptographic hashing while keeping line structure intact
 * for clarity and formatting inspection.
 */
export function normalizeVacancyTextForHash(rawText: string): string {
  const plain = cleanPlainTextPreserveLines(String(rawText || ''));
  return plain
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line, idx, arr) => line.length > 0 || (idx > 0 && arr[idx - 1].length > 0))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const GENERIC_PLACEHOLDER_LINE_RE =
  /^(?:see official|qualifications and specific job requirements are unclear|open the official|click apply|apply directly)/i;

/**
 * Builds canonical vacancy text from structured vacancy fields while stripping synthetic placeholders.
 */
export function buildCanonicalVacancyText(input: {
  title?: string;
  fullJobTitle?: string;
  programmeTitle?: string;
  originalText?: string;
  description?: string;
  requirements?: string[];
  requiredQualifications?: string[];
  responsibilities?: string[];
  duties?: string[];
  eligibility?: string;
  educationRequired?: string;
  experienceRequired?: string;
  qualificationsUnclear?: boolean;
}): string {
  const title = String(input.fullJobTitle || input.programmeTitle || input.title || '').trim();
  const fullOriginal = String(input.originalText || '').trim();
  if (fullOriginal && fullOriginal.length >= 120 && !GENERIC_PLACEHOLDER_LINE_RE.test(fullOriginal)) {
    return `${title ? `${title}\n\n` : ''}${fullOriginal}`.trim();
  }

  const rawReqs = [
    ...(Array.isArray(input.requirements) ? input.requirements : []),
    ...(Array.isArray(input.requiredQualifications) ? input.requiredQualifications : []),
  ]
    .map((s) => String(s || '').trim())
    .filter((s) => s.length >= 4 && !GENERIC_PLACEHOLDER_LINE_RE.test(s));

  const rawDuties = [
    ...(Array.isArray(input.responsibilities) ? input.responsibilities : []),
    ...(Array.isArray(input.duties) ? input.duties : []),
  ]
    .map((s) => String(s || '').trim())
    .filter((s) => s.length >= 4 && !GENERIC_PLACEHOLDER_LINE_RE.test(s));

  const desc = String(input.description || '').trim();
  const cleanDesc = GENERIC_PLACEHOLDER_LINE_RE.test(desc) ? '' : desc;
  const eligibility =
    input.eligibility && !GENERIC_PLACEHOLDER_LINE_RE.test(input.eligibility)
      ? String(input.eligibility).trim()
      : '';

  const sections: string[] = [];
  if (title) sections.push(title);
  if (!input.qualificationsUnclear && rawReqs.length > 0) {
    sections.push(`Requirements:\n${rawReqs.map((r) => `• ${r}`).join('\n')}`);
  } else if (eligibility && eligibility.toLowerCase() !== 'unclear') {
    sections.push(`Requirements:\n• ${eligibility}`);
  }
  if (cleanDesc) sections.push(cleanDesc);
  if (rawDuties.length > 0) {
    sections.push(`Responsibilities:\n${rawDuties.map((d) => `• ${d}`).join('\n')}`);
  }

  return sections.join('\n\n').trim();
}

/**
 * Computes the deterministic SHA-256 cryptographic hex digest (64 lowercase hex chars)
 * of the normalized vacancy text.
 */
export function computeVacancyTextHash(vacancyText: string): {
  textHash: string;
  normalizedText: string;
} {
  const normalizedText = normalizeVacancyTextForHash(vacancyText);
  const textHash = crypto.createHash('sha256').update(normalizedText, 'utf8').digest('hex');
  return { textHash, normalizedText };
}

/**
 * Evaluates whether the vacancy text follows standard structured formatting and contains
 * clear, unambiguous qualification criteria vs. ambiguous or complex prose requiring LLM deduction.
 */
export function evaluateVacancyFormattingAndClarity(
  normalizedText: string,
  title?: string
): {
  assessment: VacancyClarityAssessment;
  extracted: ReturnType<typeof extractStructuredVacancyDetails>;
} {
  const extracted = extractStructuredVacancyDetails({
    title,
    descriptionHtmlOrText: normalizedText,
  });

  const lines = normalizedText
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  let hasExplicitHeadings = false;
  let bulletCount = 0;
  let longUnstructuredProseLines = 0;

  for (const line of lines) {
    if (EXPLICIT_HEADING_RE.test(line)) {
      hasExplicitHeadings = true;
    }
    if (/^(?:[•\-*·▪►]|\d+[.)])\s+/.test(line)) {
      bulletCount++;
    } else if (line.length > 260) {
      longUnstructuredProseLines++;
    }
  }

  const hasStructuredBullets = bulletCount >= 2;
  const reasons: string[] = [];
  const ambiguitySignals: string[] = [];

  if (hasExplicitHeadings) reasons.push('Contains standard requirement/qualification section headings.');
  if (hasStructuredBullets) reasons.push(`Uses structured bullet/numbered criteria (${bulletCount} items).`);
  if (!extracted.qualificationsUnclear && extracted.educationRequired !== 'Unclear') {
    reasons.push(`Unambiguous education requirement detected (${extracted.educationRequired}).`);
  }
  if (extracted.experienceRequired && extracted.experienceRequired !== 'Unclear' && !/^Experience criteria in requirements$/i.test(extracted.experienceRequired)) {
    reasons.push(`Clear experience duration detected (${extracted.experienceRequired}).`);
  }
  if (extracted.licenseRequired) {
    reasons.push(`Explicit licence credential detected (${extracted.licenseRequired}).`);
  }

  if (extracted.qualificationsUnclear || extracted.educationRequired === 'Unclear') {
    ambiguitySignals.push('Missing or unclear minimum education/qualification criteria.');
  }
  if (!hasExplicitHeadings && !hasStructuredBullets) {
    ambiguitySignals.push('Lacks standard section headings and structured bullet lists.');
  }
  if (longUnstructuredProseLines > 0 && bulletCount < 2) {
    ambiguitySignals.push('Dense multi-sentence unstructured prose narrative.');
  }
  if (AMBIGUOUS_HEDGING_RE.test(normalizedText)) {
    ambiguitySignals.push('Contains open-ended/hedged wording ("relevant/equivalent qualification" or "or similar").');
  }
  const safeGradeText = stripPostAndSalaryGrades(normalizedText);
  const hasSubstantiveTertiary =
    /\b(?:diploma\s*(?:\/|\bor\b)\s*degree|national\s+diploma|bachelor|b\.?sc|b\.?com|b\.?eng|llb|honours|masters|phd|pgdip)\b/i.test(
      safeGradeText
    );
  if (
    !hasSubstantiveTertiary &&
    CONFLICTING_LEVEL_GROUP_A_RE.test(safeGradeText) &&
    CONFLICTING_LEVEL_GROUP_B_RE.test(safeGradeText)
  ) {
    ambiguitySignals.push('Conflicting seniority or education level signals detected.');
  }
  if (title && /[\/|&+]/.test(title) && title.split(/[\/|&+]/).length >= 3) {
    ambiguitySignals.push('Hybrid multi-discipline job title requiring contextual interpretation.');
  }
  if (
    PREFERRED_LINE_RE.test(normalizedText) &&
    !hasExplicitHeadings &&
    !hasStructuredBullets
  ) {
    ambiguitySignals.push('Preferred vs. mandatory criteria are blended in prose without clear separation.');
  }

  let score = 45;
  if (hasExplicitHeadings) score += 20;
  if (hasStructuredBullets) score += 18;
  if (!extracted.qualificationsUnclear && extracted.educationRequired !== 'Unclear') score += 17;
  if (extracted.requirements.length >= 2) score += 8;
  score -= ambiguitySignals.length * 22;
  const clarityScore = Math.max(0, Math.min(100, Math.round(score)));

  const isStructuredAndUnambiguous =
    !extracted.qualificationsUnclear &&
    extracted.educationRequired !== 'Unclear' &&
    (hasExplicitHeadings || hasStructuredBullets) &&
    ambiguitySignals.length === 0 &&
    clarityScore >= 75;

  return {
    assessment: {
      isStructuredAndUnambiguous,
      clarityScore,
      hasExplicitHeadings,
      hasStructuredBullets,
      bulletCount,
      reasons,
      ambiguitySignals,
    },
    extracted,
  };
}

function inferNqfAndInstitutionsForEducation(educationText: string, industryHint?: string): {
  conciseLabel: string;
  nqfLevel: string;
  institutions: Array<{ name: string; url: string }>;
} {
  return inferNqfAndInstitutions(educationText, industryHint);
}

function extractLocalMandatoryAndPreferred(
  normalizedText: string,
  extracted: ReturnType<typeof extractStructuredVacancyDetails>
): {
  mandatoryQualifications: string[];
  preferredSkills: string[];
  aptitudes: string[];
  registrations: string[];
  certifications: string[];
} {
  const mandatory: string[] = [];
  const preferred: string[] = [];
  const aptitudes: string[] = [];
  const pushUnique = (target: string[], item: string, limit = 12) => {
    const clean = item.replace(/\s+/g, ' ').trim();
    if (!clean || clean.length < 2 || MIN_REQ_NOISE_HEADING_RE.test(clean)) return;
    if (!target.some((t) => t.toLowerCase() === clean.toLowerCase()) && target.length < limit) {
      target.push(clean);
    }
  };

  if (extracted.educationRequired && extracted.educationRequired !== 'Unclear') {
    pushUnique(mandatory, extracted.educationRequired);
  }
  if (extracted.licenseRequired) {
    pushUnique(mandatory, extracted.licenseRequired);
  }
  if (
    extracted.experienceRequired &&
    extracted.experienceRequired !== 'Unclear' &&
    !/^Experience criteria in requirements$/i.test(extracted.experienceRequired)
  ) {
    pushUnique(mandatory, extracted.experienceRequired);
  }

  const isConciseSkillTag = (item: string) => {
    const clean = item.replace(/\s+/g, ' ').trim();
    return clean.length >= 2 && clean.length <= 60 && !/[.!?]\s+\S/.test(clean) && !MIN_REQ_NOISE_HEADING_RE.test(clean);
  };

  // Parse sentences under Minimum Requirements / Prerequisites / Must Have etc. separately into concise requirements
  const headingParsed = extractHeadingRequirementSentences(normalizedText);
  for (const sent of headingParsed.requirementSentences) {
    const normSent = normalizeQuestionRequirementLine(sent);
    if (!normSent || normSent.length > 260 || MIN_REQ_NOISE_HEADING_RE.test(normSent)) continue;
    if (CULTURE_VALUES_RE.test(normSent) && !MANDATORY_LINE_RE.test(normSent)) {
      pushUnique(aptitudes, distillToConciseBullet(normSent, 'culture') || normSent, 10);
      continue;
    }
    const concise = distillToConciseBullet(normSent, 'prereq') || normSent;
    pushUnique(mandatory, concise, 20);
  }
  for (const sent of headingParsed.advantageousSentences) {
    const normSent = normalizeQuestionRequirementLine(sent);
    if (isConciseSkillTag(normSent)) {
      pushUnique(preferred, normSent, 12);
    }
  }

  let inPreferredSection = false;
  for (const rawLine of normalizedText.split('\n')) {
    const cleanLine = normalizeQuestionRequirementLine(rawLine);
    if (!cleanLine) continue;

    if (PARSE_ADVANTAGEOUS_HEADING_RE.test(cleanLine) || /^(?:preferred|advantageous|desired|nice\s+to\s+have|added\s+advantage)\b/i.test(cleanLine)) {
      inPreferredSection = true;
      const afterColon = cleanLine.includes(':') ? cleanLine.split(':').slice(1).join(':').trim() : '';
      if (afterColon.length >= 3 && isConciseSkillTag(afterColon)) pushUnique(preferred, afterColon);
      continue;
    }
    if (PARSE_REQUIREMENT_HEADING_RE.test(cleanLine) || EXPLICIT_HEADING_RE.test(cleanLine)) {
      inPreferredSection = false;
      continue;
    }

    for (const sent of splitParagraphIntoSentences(cleanLine)) {
      if (MIN_REQ_NOISE_HEADING_RE.test(sent)) continue;
      if (CULTURE_VALUES_RE.test(sent) && !MANDATORY_LINE_RE.test(sent)) {
        pushUnique(aptitudes, distillToConciseBullet(sent, 'culture') || sent, 10);
      } else if ((inPreferredSection || PREFERRED_LINE_RE.test(sent)) && isConciseSkillTag(sent)) {
        pushUnique(preferred, sent);
      } else if (MANDATORY_LINE_RE.test(sent) && sent.length <= 240) {
        pushUnique(mandatory, distillToConciseBullet(sent, 'prereq') || sent, 20);
      }
    }
  }

  for (const reqLine of extracted.requirements) {
    const normalizedReqLine = normalizeQuestionRequirementLine(reqLine);
    if (MIN_REQ_NOISE_HEADING_RE.test(normalizedReqLine)) continue;
    if (CULTURE_VALUES_RE.test(normalizedReqLine) && !MANDATORY_LINE_RE.test(normalizedReqLine)) {
      pushUnique(aptitudes, distillToConciseBullet(normalizedReqLine, 'culture') || normalizedReqLine, 10);
    } else if (MANDATORY_LINE_RE.test(normalizedReqLine) && normalizedReqLine.length <= 260) {
      pushUnique(mandatory, distillToConciseBullet(normalizedReqLine, 'prereq') || normalizedReqLine, 20);
    }
    if (PREFERRED_LINE_RE.test(normalizedReqLine) && isConciseSkillTag(normalizedReqLine)) {
      pushUnique(preferred, normalizedReqLine);
    }
  }

  for (const skill of extracted.skills) {
    if (isConciseSkillTag(skill)) {
      pushUnique(preferred, skill);
    }
  }
  const filteredMandatory = excludeCompetenciesAndAptitudesFromRequirements(
    mandatory,
    [...preferred, ...extracted.skills],
    aptitudes,
    [...preferred, ...extracted.skills]
  );
  mandatory.length = 0;
  mandatory.push(...filteredMandatory);

  const registrations: string[] = [];
  if (/\bpsira\b|\bprivate\s+security\s+industry\s+regulatory\s+authority\b/i.test(normalizedText)) {
    registrations.push('PSIRA Registration');
  }
  if (
    /\bsanc\b|\bsouth\s+african?\s+nursing\s+council\b|\b(?:government\s+notice|gn|reg(?:ulation)?)\s*\.?\s*r?425\b|\br\.?425\b/i.test(
      normalizedText
    )
  ) {
    registrations.push('SANC Nursing Registration');
  }
  if (/\bsaica\b|\bca\s*\(sa\)/i.test(normalizedText)) registrations.push('SAICA CA(SA)');
  if (/\becsa\b|\bengineering\s+council(?:\s+of\s+south\s+africa)?\b/i.test(normalizedText)) {
    registrations.push('ECSA Registration');
  }
  if (/\bhpcsa\b|\bhealth\s+professions\s+council(?:\s+of\s+south\s+africa)?\b/i.test(normalizedText)) {
    registrations.push('HPCSA Registration');
  }
  if (/\bsapc\b|\bsouth\s+african?\s+pharmacy\s+council\b/i.test(normalizedText)) {
    registrations.push('SAPC Registration');
  }
  if (/\bsace\b|\bsouth\s+african?\s+council\s+for\s+educators\b/i.test(normalizedText)) {
    registrations.push('SACE Registration');
  }

  const certifications: string[] = [];
  if (extracted.licenseRequired) certifications.push(extracted.licenseRequired);
  if (/\bsamtrac|comsoc\b/i.test(normalizedText)) certifications.push('SAMTRAC / COMSOC');
  if (/\bfais|re5|re1\b/i.test(normalizedText)) certifications.push('FAIS RE5 Regulatory Exam');
  if (/\bz83\b/i.test(normalizedText)) certifications.push('Signed Z83 Form');

  return {
    mandatoryQualifications: mandatory,
    preferredSkills: preferred,
    aptitudes,
    registrations,
    certifications,
  };
}

function buildBundleFromExtracted(params: {
  title: string;
  company?: string;
  industry?: string;
  description?: string;
  responsibilities?: string[];
  educationRequired: string;
  experienceRequired: string;
  licenseRequired?: string;
  mandatoryQualifications: string[];
  preferredSkills: string[];
  aptitudes?: string[];
  registrations: string[];
  certifications: string[];
  nqfLevel?: string;
  experienceLevelTag?: string;
  rationale: string;
  source: 'deterministic' | 'llm';
  roleTwistDetected?: boolean;
}): DeducedRequirementsBundle {
  const nqfInfo = inferNqfAndInstitutionsForEducation(params.educationRequired, params.industry);
  const nqfLevel = params.nqfLevel || nqfInfo.nqfLevel;
  const cleanExperience =
    params.experienceRequired &&
    !/^(unclear|not explicitly stated|see posting|see official|n\/a)$/i.test(params.experienceRequired.trim())
      ? params.experienceRequired.trim()
      : '';
  const hasExplicitExp = Boolean(cleanExperience);
  const expTag =
    params.experienceLevelTag ||
    (hasExplicitExp
      ? /\b(intern|learnership|0[-–]1\s*year|entry)\b/i.test(cleanExperience)
        ? 'Entry-Level'
        : /\b(8\s*(?:\+|years?|yrs?)|9\s*(?:\+|years?|yrs?)|10\s*(?:\+|years?|yrs?))\b/i.test(cleanExperience)
        ? 'Senior / Management'
        : /\b(5\+|6\+|7\+)\b/i.test(cleanExperience)
        ? 'Senior'
        : 'Mid-Level'
      : '');

  const holistic =
    params.educationRequired && !isVagueOrNoisyQual(params.educationRequired)
      ? inferHolisticSuitableQualifications({
          title: params.title,
          company: params.company,
          industry: params.industry,
          description: params.description,
          requirements: params.mandatoryQualifications,
          responsibilities: params.responsibilities,
          primaryEducation: params.educationRequired,
          existingRationale: params.rationale,
        })
      : {
          primaryAcademic: null,
          supplementaryAcademic: [] as DeducedAcademicQualification[],
          allAcademic: [] as DeducedAcademicQualification[],
          decidedQualificationsList: [] as string[],
          holisticRationale: '',
          combinedEducationText: '',
        };

  const primaryAcademic: DeducedAcademicQualification | null =
    params.educationRequired && !isVagueOrNoisyQual(params.educationRequired)
      ? {
          ...(holistic.primaryAcademic || {
            alternative_pathway: '',
          }),
          qualification_name: params.educationRequired,
          concise_label: nqfInfo.conciseLabel,
          nqf_level: nqfLevel,
          priority: 'Essential',
          confidence: 'high',
          deduction_rationale: params.rationale,
          matched_institution: nqfInfo.institutions[0]?.name || 'UNISA',
          offering_institutions: nqfInfo.institutions.map((i) => i.name),
          covers_combined_requirements: true,
        }
      : null;

  const holisticExtraEssential = primaryAcademic
    ? holistic.allAcademic.filter(
        (a, idx) =>
          idx > 0 &&
          a.priority === 'Essential' &&
          a.qualification_name.toLowerCase() !== primaryAcademic.qualification_name.toLowerCase()
      )
    : [];

  const academic: DeducedAcademicQualification[] = primaryAcademic
    ? [primaryAcademic, ...holisticExtraEssential, ...holistic.supplementaryAcademic]
    : [];

  const step2Formatted = expTag ? `${expTag} ${params.title}`.replace(/\s+/g, ' ').trim() : params.title;
  const step3Formatted = params.educationRequired
    ? `${step2Formatted} ${nqfInfo.conciseLabel}`.replace(/\s+/g, ' ').trim()
    : step2Formatted;

  const minimumQualification =
    params.educationRequired && !isVagueOrNoisyQual(params.educationRequired)
      ? params.educationRequired.trim()
      : '';

  const combinedRationale = holistic.supplementaryAcademic.length > 0
    ? `${params.rationale} ${holistic.holisticRationale}`.trim()
    : params.rationale;

  const decidedList = Array.from(
    new Set([
      ...(params.mandatoryQualifications || []),
      ...academic.map((a) => a.qualification_name),
    ])
  ).filter(Boolean);

  const structuredSections: VacancyStructuredSections = extractVacancyStructuredSections({
    title: params.title,
    originalText: params.description || '',
    description: params.description || '',
    requirements: params.mandatoryQualifications,
    responsibilities: params.responsibilities || [],
    skills: params.preferredSkills,
    aptitudes: params.aptitudes || [],
    minimumQualification,
    educationRequired: params.educationRequired,
    experienceRequired: cleanExperience,
    licenseRequired: params.licenseRequired,
  });

  const cleanDecidedList = excludeCompetenciesAndAptitudesFromRequirements(
    decidedList,
    [...params.preferredSkills, ...(structuredSections.roleSpecificCompetencies.items || [])],
    [...(params.aptitudes || []), ...(structuredSections.cultureAddAndValues.items || [])],
    params.preferredSkills
  );
  const isolatedDecidedQualifications = isolateQualificationsFromMinimumRequirements([
    ...(structuredSections.prerequisites.isolatedQualifications || []),
    ...academic.map((a) => a.qualification_name),
    ...cleanDecidedList,
  ]);
  const crossRefAptitudes = Array.from(
    new Set([
      ...(structuredSections.cultureAddAndValues.items || []),
      ...(params.aptitudes || []),
    ])
  ).slice(0, 6);

  return {
    fullJobTitle: params.title,
    minimumQualification,
    titleImpliedRole: params.title,
    alternativePhrasings: [],
    deductionConfirmationStatus: 'Confirmed by Job Details',
    weighingRationale: combinedRationale,
    matchConfidence: minimumQualification || params.mandatoryQualifications.length > 0 ? 'high' : 'low',
    confidenceScore: 95,
    deductionSource: 'deterministic',
    actualFunctionalRole: params.title,
    roleTwistDetected: Boolean(params.roleTwistDetected),
    experienceLevel: cleanExperience,
    academic,
    professionalRegistrations: params.registrations,
    domainCompetencies: params.preferredSkills.slice(0, 6),
    skillsRequired: params.preferredSkills.slice(0, 10),
    certificationsAndTraining: params.certifications,
    aptitudes: crossRefAptitudes,
    structuredSections,
    guidedSteps: {
      step1: {
        verbatimTitle: params.title,
        actualJobTitle: params.title,
        alternativePhrasings: [],
        rationale: params.rationale,
      },
      step2: {
        confirmedProfessionalTitle: params.title,
        confirmationStatus: 'Confirmed by Job Details',
        experienceLevelTag: expTag || 'Not specified',
        experienceLevelDetail: cleanExperience || 'Not explicitly stated',
        formattedAnswer: cleanExperience ? `${cleanExperience} ${params.title}` : params.title,
        rationale: params.rationale,
      },
      step3: {
        educationLevel: minimumQualification ? nqfInfo.conciseLabel : 'Not explicitly stated',
        nqfLevel: minimumQualification ? nqfLevel : 'N/A',
        formattedAnswer: step3Formatted,
        rationale: combinedRationale,
      },
      step4: {
        decidedQualifications:
          isolatedDecidedQualifications.length > 0
            ? isolatedDecidedQualifications
            : academic.map((a) => a.qualification_name),
        rationale: combinedRationale,
      },
    },
  };
}

export type LlmVacancyDeductionPayload = {
  actualFunctionalRole: string;
  roleTwistDetected: boolean;
  mandatoryQualifications: string[];
  preferredSkills: string[];
  educationRequired: string;
  experienceRequired: string;
  licenseRequired?: string | null;
  nqfLevel: string;
  experienceLevelTag: string;
  professionalRegistrations: string[];
  certificationsAndTraining: string[];
  deductionRationale: string;
};

const HASH_LLM_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    actualFunctionalRole: { type: Type.STRING },
    roleTwistDetected: { type: Type.BOOLEAN },
    mandatoryQualifications: { type: Type.ARRAY, items: { type: Type.STRING } },
    preferredSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
    educationRequired: { type: Type.STRING },
    experienceRequired: { type: Type.STRING },
    licenseRequired: { type: Type.STRING, nullable: true },
    nqfLevel: { type: Type.STRING },
    experienceLevelTag: { type: Type.STRING },
    professionalRegistrations: { type: Type.ARRAY, items: { type: Type.STRING } },
    certificationsAndTraining: { type: Type.ARRAY, items: { type: Type.STRING } },
    deductionRationale: { type: Type.STRING },
  },
  required: [
    'actualFunctionalRole',
    'roleTwistDetected',
    'mandatoryQualifications',
    'preferredSkills',
    'educationRequired',
    'experienceRequired',
    'nqfLevel',
    'experienceLevelTag',
    'professionalRegistrations',
    'certificationsAndTraining',
    'deductionRationale',
  ],
};

async function deduceAmbiguousVacancyWithLlm(params: {
  normalizedText: string;
  title?: string;
  company?: string;
  clarityAssessment: VacancyClarityAssessment;
  isBackground?: boolean;
}): Promise<LlmVacancyDeductionPayload> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new VacancyHashExtractionError('Gemini API key is not configured on the server.', 503);
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const prompt = `Analyze this ambiguous or complex South African job vacancy text and strictly separate MANDATORY QUALIFICATIONS from PREFERRED SKILLS.

Context:
- Job Title Hint: ${params.title || 'Unspecified in header — infer from body'}
- Organization Hint: ${params.company || 'Unspecified'}
- Clarity Gate Signals: ${params.clarityAssessment.ambiguitySignals.join(' | ') || 'Complex unstructured text'}

Instructions:
1. Determine the actualFunctionalRole (and whether a hybrid role twist exists).
2. Extract ALL non-negotiable academic, post-basic/specialist, trade, licence, statutory registration (e.g. SANC / South African Nursing Council, HPCSA, ECSA, SAICA, PSIRA), and minimum years (e.g. post-registration years) criteria into "mandatoryQualifications" as clear factual statements (convert screening questions like "Do you have a ...?" into clean factual requirements). If multiple separate qualifications are required (e.g. Basic Nursing R425 Diploma/Degree AND Nursing Management / Health Service Management Diploma/Degree), preserve BOTH! When an advert states "Diploma/Degree", preserve "Diploma / Degree" (NQF Level 6–7) rather than excluding Diploma holders. Never invent fake formal degrees if the listing explicitly says none or equivalent experience suffices.
3. Extract 4–8 concise, specific core technical/workplace skills into "preferredSkills" (e.g. "Nursing & Health Service Management", "IFRS Reporting", "AutoCAD" — never long vague sentences).
4. Set "educationRequired" to combine ALL mandatory academic credentials & statutory registrations concisely (e.g. "Diploma / Degree in Nursing (R425) + Diploma / Degree in Nursing Management / Health Service Management + SANC Registration", "National Diploma in Civil Engineering", "BCom in Accounting"). NEVER write "See deduced requirements", "Relevant qualification", or generic "Diploma"/"Degree" without field. Set "experienceRequired", nullable "licenseRequired", "nqfLevel", "experienceLevelTag", "professionalRegistrations", "certificationsAndTraining", and a 1-2 sentence "deductionRationale".

Vacancy Text:
"""
${params.normalizedText.slice(0, 7500)}
"""`;

  try {
    const { response, rateLimited } = await generateContentWithQuotaGuard({
      ai,
      models: params.isBackground
        ? ['gemini-3.5-flash-lite']
        : ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
      isBackground: Boolean(params.isBackground),
      buildRequest: (model) => ({
        contents: prompt,
        config: {
          systemInstruction:
            'You are a Senior South African Recruitment & SAQA/NQF Qualifications Analyst. Output strictly valid JSON matching the schema.',
          ...(model === 'gemini-4-hydrogen'
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
          responseMimeType: 'application/json',
          responseSchema: HASH_LLM_SCHEMA,
        },
      }),
    });

    if (!response) {
      if (rateLimited) {
        throw new VacancyHashExtractionError(
          'Gemini LLM deduction is temporarily rate-limited. Please retry shortly.',
          429
        );
      }
      throw new VacancyHashExtractionError('Gemini LLM deduction service is currently unavailable.', 503);
    }

    const parsed = JSON.parse((response.text || '{}').trim()) as Partial<LlmVacancyDeductionPayload>;
    return {
      actualFunctionalRole: String(parsed.actualFunctionalRole || params.title || 'South African Vacancy').trim(),
      roleTwistDetected: Boolean(parsed.roleTwistDetected),
      mandatoryQualifications: Array.isArray(parsed.mandatoryQualifications)
        ? parsed.mandatoryQualifications.map((s) => String(s).trim()).filter(Boolean).slice(0, 15)
        : [],
      preferredSkills: Array.isArray(parsed.preferredSkills)
        ? parsed.preferredSkills.map((s) => String(s).trim()).filter(Boolean).slice(0, 15)
        : [],
      educationRequired: (() => {
        const rawEdu = String(parsed.educationRequired || '').trim();
        if (rawEdu && !/^(see deduced requirements|relevant qualification|requirements specified below)$/i.test(rawEdu)) {
          return rawEdu;
        }
        const firstMand = Array.isArray(parsed.mandatoryQualifications)
          ? String(parsed.mandatoryQualifications[0] || '').trim()
          : '';
        return firstMand || '';
      })(),
      experienceRequired: String(parsed.experienceRequired || '0–2 years relevant experience').trim(),
      licenseRequired: parsed.licenseRequired ? String(parsed.licenseRequired).trim() : null,
      nqfLevel: String(parsed.nqfLevel || 'NQF Level 6').trim(),
      experienceLevelTag: String(parsed.experienceLevelTag || 'Mid-Level').trim(),
      professionalRegistrations: Array.isArray(parsed.professionalRegistrations)
        ? parsed.professionalRegistrations.map((s) => String(s).trim()).filter(Boolean).slice(0, 8)
        : [],
      certificationsAndTraining: Array.isArray(parsed.certificationsAndTraining)
        ? parsed.certificationsAndTraining.map((s) => String(s).trim()).filter(Boolean).slice(0, 8)
        : [],
      deductionRationale: String(
        parsed.deductionRationale || 'Deduced mandatory qualifications and preferred skills via Gemini LLM.'
      ).trim(),
    };
  } catch (err: any) {
    if (err instanceof VacancyHashExtractionError) throw err;
    if (isRateLimitError(err)) {
      throw new VacancyHashExtractionError(
        'Gemini LLM deduction is temporarily rate-limited. Please retry shortly.',
        429
      );
    }
    throw new VacancyHashExtractionError(err?.message || 'LLM qualification deduction failed.', 502);
  }
}

/**
 * Direct local DB / memory lookup by SHA-256 vacancy text hash.
 */
export async function lookupVacancyDeductionByHash(
  textHash: string
): Promise<VacancyTextDeductionRecord | null> {
  const cleanHash = String(textHash || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(cleanHash)) return null;

  const mem = MEMORY_HASH_CACHE.get(cleanHash);
  if (mem) return mem;

  const stored = await getDocById<VacancyTextDeductionRecord>('vacancy_text_deductions', cleanHash);
  if (stored) {
    MEMORY_HASH_CACHE.set(cleanHash, stored);
    return stored;
  }
  return null;
}

/**
 * Full hash-cached, clarity-gated vacancy requirement extraction pipeline:
 * 1. Generate SHA-256 hash of normalized vacancy text.
 * 2. Check local/Firestore database (`vacancy_text_deductions`); if matched, return immediately.
 * 3. Evaluate standard formatting & clarity:
 *    - Structured & unambiguous -> local deterministic rules.
 *    - Ambiguous or complex -> route to Gemini LLM.
 * 4. Save final output mapped to `textHash` and return it.
 */
export async function extractVacancyRequirementsWithHashCache(params: {
  vacancyText: string;
  title?: string;
  company?: string;
  forceRecompute?: boolean;
  isBackground?: boolean;
  skipLlmOnAmbiguous?: boolean;
  llmDeduceOverride?: (ctx: {
    normalizedText: string;
    title?: string;
    company?: string;
    clarityAssessment: VacancyClarityAssessment;
  }) => Promise<LlmVacancyDeductionPayload>;
}): Promise<VacancyHashExtractionResult> {
  const rawText = String(params.vacancyText || '').trim();
  if (!rawText) {
    throw new VacancyHashExtractionError('Vacancy text is required.', 400);
  }

  const { textHash, normalizedText } = computeVacancyTextHash(rawText);
  if (!normalizedText) {
    throw new VacancyHashExtractionError('Vacancy text contains no readable content.', 400);
  }

  // Step 1: Check local database / cache immediately (ignore legacy LLM/deduced caches so pure parsing is always used)
  if (!params.forceRecompute) {
    const cached = await lookupVacancyDeductionByHash(textHash);
    const isPureParseCache = Boolean(
      cached &&
        cached.extractionMethod === 'local_rules' &&
        cached.deducedRequirements?.deductionSource === 'deterministic' &&
        String(cached.deducedRequirements?.weighingRationale || '').includes('pure exact-text parser')
    );
    if (cached && isPureParseCache) {
      return { ...cached, cacheHit: true };
    }
  }

  // Coalesce concurrent identical requests for the same hash
  if (!params.forceRecompute && INFLIGHT_BY_HASH.has(textHash)) {
    return INFLIGHT_BY_HASH.get(textHash)!;
  }

  const work = (async (): Promise<VacancyHashExtractionResult> => {
    const { assessment, extracted } = evaluateVacancyFormattingAndClarity(
      normalizedText,
      params.title
    );

    const now = new Date().toISOString();
    const resolvedTitle =
      String(params.title || '').trim() ||
      normalizedText.split('\n')[0]?.slice(0, 120) ||
      'South African Vacancy';

    const localExtracted = extractLocalMandatoryAndPreferred(normalizedText, extracted);
    const cleanEdu =
      extracted.minimumQualification ||
      (extracted.educationRequired && extracted.educationRequired !== 'Unclear' ? extracted.educationRequired : '');
    const cleanExp =
      extracted.experienceRequired &&
      !/^(unclear|not explicitly stated|experience criteria in requirements)$/i.test(extracted.experienceRequired.trim())
        ? extracted.experienceRequired
        : '';

    const bundle = buildBundleFromExtracted({
      title: resolvedTitle,
      company: params.company,
      description: normalizedText,
      educationRequired: cleanEdu,
      experienceRequired: cleanExp,
      licenseRequired: extracted.licenseRequired,
      mandatoryQualifications: localExtracted.mandatoryQualifications,
      preferredSkills: localExtracted.preferredSkills,
      aptitudes: localExtracted.aptitudes,
      registrations: localExtracted.registrations,
      certifications: localExtracted.certifications,
      rationale: `Extracted via pure exact-text parser without LLM deduction (${localExtracted.mandatoryQualifications.length} parsed requirement item(s)).`,
      source: 'deterministic',
    });

    const record: VacancyTextDeductionRecord = {
      textHash,
      extractionMethod: 'local_rules',
      isStructuredAndUnambiguous: assessment.isStructuredAndUnambiguous,
      clarityScore: assessment.clarityScore,
      clarityAssessment: assessment,
      mandatoryQualifications: localExtracted.mandatoryQualifications,
      preferredSkills: localExtracted.preferredSkills,
      educationRequired: cleanEdu || 'Unclear',
      experienceRequired: cleanExp || 'Not explicitly stated',
      ...(extracted.licenseRequired ? { licenseRequired: extracted.licenseRequired } : {}),
      deducedRequirements: bundle,
      createdAt: now,
      updatedAt: now,
    };

    // Step 3: Persist mapped strictly to SHA-256 textHash
    MEMORY_HASH_CACHE.set(textHash, record);
    await setDocRecord('vacancy_text_deductions', textHash, record);

    return {
      ...record,
      cacheHit: false,
    };
  })();

  if (!params.forceRecompute) {
    INFLIGHT_BY_HASH.set(textHash, work);
  }
  try {
    return await work;
  } finally {
    INFLIGHT_BY_HASH.delete(textHash);
  }
}

const VAGUE_STORED_QUAL_RE =
  /^(?:unclear|not\s+specified|not\s+stated|not\s+explicitly\s+stated|relevant\s+qualification|matric\s*\/\s*relevant\s+qualification|see\s+deduced\s+requirements|see\s+official|see\s+posting|requirements\s+specified\s+below|n\/a|none|diploma|degree|accredited\s+qualification|national\s+diploma|national\s+diploma\s+in\s+(?:public\s+service\s*&\s*government|business\s*&\s*operations|administration\s*&\s*operations|business\s+operations)|honours\s*\/\s*postgraduate\s+qualification\s+in\s+public\s+service\s*&\s*government)$/i;

const NOISY_QUAL_FRAGMENT_RE =
  /\b(?:what\s+we\s+expect|the\s+following\s+experience|preferred\s+but\s+not\s+required|remuneration\s+package|located\s+at|closing\s+date|apply\s+through\s+official|right\s+to\s+work\s+there|based\s+in\s+south\s+africa|business\s*&\s*operations|administration\s*&\s*operations|district\s+hospital)\b/i;

const CREDENTIAL_NOUN_RE =
  /\b(?:matric|grade\s*1[0-2]|nsc|nqf|n[1-6]\b|ncv|degree|bachelor|bcom|bsc|beng|btech|bpharm|llb|mbchb|honours|masters|mba|phd|doctorate|pgdip|diploma|ndip|certificate|red\s*seal|trade\s*test|artisan|psira|prdp|sanc|hpcsa|sapc|saica|saipa|ecsa|samtrac|licen[cs]e|ca\s*\(\s*sa\s*\)|proven\s+(?:practical\s+)?experience|learnership|internship|abet)\b/i;

function isVagueOrNoisyQual(raw: string): boolean {
  const s = String(raw || '').trim();
  if (!s) return true;
  if (VAGUE_STORED_QUAL_RE.test(s)) return true;
  if (NOISY_QUAL_FRAGMENT_RE.test(s)) return true;
  // Catch fabricated "National Diploma in RAW ALL-CAPS TITLE - FACILITY"
  if (/\b(?:national\s+diploma|bachelor'?s\s+degree|honours\s*\/\s*postgraduate\s+degree)\s+in\s+[A-Z]{4,}/i.test(s) && /\bin\s+[A-Z]{4,}(?:\s+[A-Z-]{2,})+/.test(s)) {
    return true;
  }
  if (/\bmulti[- ]?sector\b/i.test(s)) return true;
  if (s.length > 220) return true;
  if (s.split(/\s+/).length >= 5 && !CREDENTIAL_NOUN_RE.test(s)) return true;
  return false;
}

const GENERIC_NON_SKILL_TAG_RE =
  /^(?:gauteng|western cape|kwazulu-natal|eastern cape|limpopo|mpumalanga|free state|north west|northern cape|south africa|public service & government|tech & telecoms|banking & finance|retail & hospitality|multi[- ]?sector|general|employer|department|institution|directorate|hospital|province|centre|center)$/i;

export function hasStoredCompleteDeduction(item: Record<string, any> | null | undefined): boolean {
  if (!item || typeof item !== 'object') return false;
  const bundle = item.deducedRequirements;
  if (!bundle || typeof bundle !== 'object') return false;
  const minQual = String(
    bundle.minimumQualification ||
      bundle.academic?.[0]?.concise_label ||
      bundle.academic?.[0]?.qualification_name ||
      ''
  ).trim();
  if (minQual && isVagueOrNoisyQual(minQual)) return false;
  if (item.minimumQualification && isVagueOrNoisyQual(String(item.minimumQualification))) return false;
  const ssCheck = item.structuredSections || bundle.structuredSections;
  const hasStructuredOnlyUnstated = Boolean(
    !minQual && ssCheck && Array.isArray(ssCheck?.prerequisites?.qualificationLevels) && ssCheck.prerequisites.qualificationLevels.length === 8
  );
  if (!hasStructuredOnlyUnstated && (!Array.isArray(bundle.academic) || bundle.academic.length === 0 || !minQual)) {
    return false;
  }
  if (item.minimumQualification && isVagueOrNoisyQual(String(item.minimumQualification))) return false;
  const rawEvidence = `${item.jobTitle || item.fullJobTitle || item.title || ''} ${item.industry || ''} ${item.originalText || item.description || ''} ${(Array.isArray(item.requirements) ? item.requirements : Array.isArray(item.requiredQualifications) ? item.requiredQualifications : []).join(' ')}`;
  if (
    /\bdiploma\s*(?:\/|\bor\b)\s*degree\b|\bdegree\s*(?:\/|\bor\b)\s*diploma\b/i.test(rawEvidence) &&
    /^bachelor/i.test(minQual) &&
    !/diploma\s*\/\s*degree/i.test(minQual)
  ) {
    return false;
  }
  if (
    /\b(nursing\s+management|health\s+service\s+management)\b/i.test(rawEvidence) &&
    !/\b(nursing\s+management|health\s+service\s+management)\b/i.test(minQual)
  ) {
    return false;
  }
  if (
    bundle.deductionSource !== 'llm' &&
    /information technology\s*\/\s*computer science/i.test(minQual) &&
    !hasExplicitSoftwareItSignal(rawEvidence)
  ) {
    return false;
  }
  const allSkills = [
    ...(Array.isArray(item.skills) ? item.skills : []),
    ...(Array.isArray(bundle.skillsRequired) ? bundle.skillsRequired : []),
  ].map((s) => String(s || '').trim());
  if (allSkills.some((s) => s.length > 60 || /[.!?]\s+\S/.test(s))) {
    return false;
  }
  if (
    allSkills.some((s) => /^digital marketing$/i.test(s)) &&
    /\bsocial\s+media\s+check/i.test(rawEvidence) &&
    !/\b(digital\s+marketing|seo|google\s+ads|content\s+marketing|copywriting)\b/i.test(rawEvidence)
  ) {
    return false;
  }
  if (
    /^Experience criteria in requirements$/i.test(String(item.experienceRequired || '').trim()) &&
    /\d+\+?(?:\s*[-–]\s*|\s+)years?(?:\s+of)?(?:\s+[a-z-]+){0,5}\s+experience/i.test(rawEvidence)
  ) {
    return false;
  }
  const ss = item.structuredSections || bundle.structuredSections;
  if (
    !ss ||
    !Array.isArray(ss?.prerequisites?.qualificationLevels) ||
    ss.prerequisites.qualificationLevels.length !== 8 ||
    !Array.isArray(ss?.prerequisites?.isolatedQualifications) ||
    !Array.isArray(ss?.prerequisites?.mandatoryRequirements) ||
    !Array.isArray(ss?.relevantExperience?.trackRecord) ||
    ss.prerequisites.mandatoryRequirements.some((r: string) => MIN_REQ_NOISE_HEADING_RE.test(String(r || '').trim()))
  ) {
    return false;
  }
  return true;
}

function inferRoleFallbackEducation(title: string, industry: string, corpus: string, typeHint?: string): string {
  const combined = `${title} ${corpus}`.toLowerCase();
  const isGenericIndustry = /^(general|public service & government|multi[- ]?sector.*|multi\s+sector.*|various|all sectors|cross[- ]?sector)$/i.test(
    industry.trim()
  );
  const rawDisc =
    inferSpecificDisciplineLabel(corpus, title) ||
    (!isGenericIndustry && industry && !/\b(?:business\s*&\s*operations|administration\s*&\s*operations)\b/i.test(industry)
      ? industry.trim()
      : '');
  const discipline =
    rawDisc && !/\bmulti[- ]?sector\b/i.test(rawDisc) ? rawDisc : '';
  const isTraining = /learnership|internship|apprenticeship|trainee|training/i.test(
    `${typeHint || ''} ${title}`
  );

  if (/\b(ca\s*\(sa\)|chartered accountant)\b/i.test(combined)) {
    return 'Chartered Accountant CA(SA) + SAICA Registration';
  }
  if (/\b(honours|masters|mba|phd|doctorate|pgdip)\b/i.test(combined)) {
    return discipline
      ? `Honours / Postgraduate Degree in ${discipline}`
      : 'Honours / Postgraduate Degree';
  }
  if (
    /\b(red\s*seal|trade\s*test|artisan|electrician|millwright|plumber|fitter|boilermaker|welder)\b/i.test(
      combined
    )
  ) {
    return 'Red Seal Artisan Trade Test';
  }
  if (/\b(nurse|nursing|midwife|sanc|south\s+african?\s+nursing\s+council)\b/i.test(combined)) {
    const hasMgmt = /\b(nursing\s+management|health\s+service\s+management)\b/i.test(combined);
    return hasMgmt
      ? 'Diploma / Degree in Nursing (R425) + Diploma / Degree in Nursing Management / Health Service Management + SANC Registration'
      : 'Diploma / Degree in Nursing Science + SANC Registration';
  }
  if (
    /\b(engineer|developer|software|architect|data scientist|pharmacist|attorney|doctor|medical officer|chartered)\b/i.test(
      combined
    )
  ) {
    return discipline ? `Bachelor's Degree in ${discipline}` : "Bachelor's Degree";
  }
  if (
    /\b(general worker|cleaner|packer|picker|cashier|till|security|guard|driver|courier|caretaker|labourer|gardener|attendant|waiter|barista)\b/i.test(
      combined
    )
  ) {
    return /\bcode\s*14\b/i.test(combined)
      ? 'Matric / Grade 12 + Code 14 EC Licence'
      : /\bcode\s*10\b/i.test(combined)
      ? 'Matric / Grade 12 + Code 10 C1 Licence'
      : /\bpsira\b/i.test(combined)
      ? 'Matric / Grade 12 + PSIRA Registration'
      : 'Matric / Grade 12 (NSC)';
  }
  if (isTraining) {
    return discipline
      ? `Matric (Grade 12 / NSC) — ${discipline} Learnership / Internship`
      : 'Matric (Grade 12 / NSC)';
  }
  if (/\b(intern|graduate)\b/i.test(combined) && discipline) {
    return `National Diploma or Bachelor's Degree in ${discipline}`;
  }
  // Never default unstated vacancies to "National Diploma in <title>" or "Business & Operations"
  return '';
}

export function buildDeterministicDeducedBundleForVacancy(vacancy: Record<string, any>): {
  deducedRequirements: DeducedRequirementsBundle;
  structuredSections?: VacancyStructuredSections;
  minimumQualification: string;
  educationRequired: string;
  skills: string[];
  actualFunctionalRole: string;
  roleTwistDetected: boolean;
} {
  const title = String(
    vacancy.fullJobTitle || vacancy.programmeTitle || vacancy.title || 'South African Vacancy'
  ).trim();
  const company = String(vacancy.companyName || vacancy.company || '').trim();
  const industry = String(vacancy.industry || '').trim();
  const rawReqs = [
    ...(Array.isArray(vacancy.requirements) ? vacancy.requirements : []),
    ...(Array.isArray(vacancy.requiredQualifications) ? vacancy.requiredQualifications : []),
  ]
    .map((s) => String(s || '').trim())
    .filter(Boolean);
  const rawResps = [
    ...(Array.isArray(vacancy.responsibilities) ? vacancy.responsibilities : []),
    ...(Array.isArray(vacancy.duties) ? vacancy.duties : []),
  ]
    .map((s) => String(s || '').trim())
    .filter(Boolean);

  const rawText = buildCanonicalVacancyText({
    title,
    originalText: String(vacancy.originalText || ''),
    description: String(vacancy.description || ''),
    requirements: rawReqs,
    responsibilities: rawResps,
    eligibility: String(vacancy.eligibility || ''),
    educationRequired: String(vacancy.educationRequired || ''),
    experienceRequired: String(vacancy.experienceRequired || ''),
  });

  const normalized = normalizeVacancyTextForHash(
    rawText || `${title}\n${company}\n${industry}\n${String(vacancy.originalText || vacancy.description || '')}`
  );
  const extracted = extractStructuredVacancyDetails({
    title,
    descriptionHtmlOrText: normalized,
    requirementsHtmlOrText: rawReqs.join('\n'),
    responsibilitiesHtmlOrText: rawResps.join('\n'),
    extraTags: Array.isArray(vacancy.skills) ? vacancy.skills : [],
  });
  const localExtracted = extractLocalMandatoryAndPreferred(normalized, extracted);

  const hasRealItEvidence = hasExplicitSoftwareItSignal(
    `${title} ${industry} ${normalized} ${rawReqs.join(' ')}`
  );
  const candidateEdu = [
    extracted.minimumQualification,
    extracted.educationRequired,
    vacancy.minimumQualification,
    vacancy.educationRequired,
  ]
    .map((s) => String(s || '').trim())
    .find(
      (s) =>
        Boolean(s) &&
        !isVagueOrNoisyQual(s) &&
        !(/information technology\s*\/\s*computer science/i.test(s) && !hasRealItEvidence)
    );

  const resolvedEducation = candidateEdu || '';

  const resolvedExperience =
    [extracted.experienceRequired, vacancy.experienceRequired]
      .map((s) => String(s || '').trim())
      .find(
        (s) =>
          Boolean(s) &&
          !/^(unclear|not explicitly stated|see posting|see official|experience criteria in requirements|n\/a)$/i.test(s)
      ) || '';

  const hasBogusSocialMediaCheckDigitalMarketing =
    /\bsocial\s+media\s+check/i.test(normalized) &&
    !/\b(digital\s+marketing|seo|google\s+ads|content\s+marketing|copywriting)\b/i.test(normalized);

  const employerNorm = String(vacancy.company || '').trim().toLowerCase();
  const existingSkills = [
    ...extracted.skills,
    ...localExtracted.preferredSkills,
    ...(Array.isArray(vacancy.skills) ? vacancy.skills : []),
    ...(Array.isArray(vacancy.requiredSkills) ? vacancy.requiredSkills : []),
  ]
    .map((s) => String(s || '').trim())
    .filter(
      (s) =>
        Boolean(s) &&
        s.length <= 60 &&
        !/[.!?]\s+\S/.test(s) &&
        !GENERIC_NON_SKILL_TAG_RE.test(s) &&
        (!employerNorm || s.toLowerCase() !== employerNorm) &&
        !(hasBogusSocialMediaCheckDigitalMarketing && /^digital marketing$/i.test(s))
    );

  const dedupedSkills = Array.from(new Set(existingSkills)).slice(0, 8);
  const registrations = Array.from(new Set(localExtracted.registrations)).slice(0, 6);
  const certifications = Array.from(
    new Set([
      ...localExtracted.certifications,
      ...(vacancy.licenseRequired && !/^not\s+(required|specified)$/i.test(String(vacancy.licenseRequired).trim())
        ? [String(vacancy.licenseRequired).trim()]
        : []),
    ])
  ).slice(0, 6);

  const mandatoryList = Array.from(
    new Set([resolvedEducation, ...localExtracted.mandatoryQualifications, ...certifications, ...registrations])
  )
    .filter((s) => Boolean(s) && !isVagueOrNoisyQual(s))
    .slice(0, 20);

  const bundle = buildBundleFromExtracted({
    title,
    company,
    industry,
    description: normalized,
    responsibilities: rawResps,
    educationRequired: resolvedEducation,
    experienceRequired: resolvedExperience,
    licenseRequired:
      vacancy.licenseRequired && !/^not\s+(required|specified)$/i.test(String(vacancy.licenseRequired).trim())
        ? String(vacancy.licenseRequired).trim()
        : extracted.licenseRequired,
    mandatoryQualifications: mandatoryList,
    preferredSkills: dedupedSkills,
    aptitudes: Array.from(
      new Set([
        ...localExtracted.aptitudes,
        ...(Array.isArray(vacancy.aptitudes) ? vacancy.aptitudes : []),
      ])
    ).slice(0, 10),
    registrations,
    certifications,
    rationale: resolvedEducation
      ? `Parsed directly from stated requirements (${resolvedEducation}) without inference.`
      : `Parsed directly from stated job text for "${title}" without inference.`,
    source: 'deterministic',
    roleTwistDetected: false,
  });

  return {
    deducedRequirements: bundle,
    structuredSections: bundle.structuredSections,
    minimumQualification: bundle.minimumQualification || resolvedEducation,
    educationRequired: resolvedEducation,
    skills: dedupedSkills,
    actualFunctionalRole: bundle.actualFunctionalRole || title,
    roleTwistDetected: Boolean(bundle.roleTwistDetected),
  };
}
