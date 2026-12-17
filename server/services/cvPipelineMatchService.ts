import { createHash } from 'crypto';
import { Type } from '@google/genai';
import { getDocById, setDocRecord } from '../db/firestoreStore.ts';
import { generateContentWithQuotaGuard, getSharedGeminiClient } from './geminiRateLimiter.ts';
import type { ResumeData } from '../../src/types/resume.ts';
import type {
  CandidateQualificationTier,
  RequirementMatchStatus,
  VacancyAnalysis,
  VacancyPipelineMatchResult,
  VacancyRequirementEvaluation,
  VacancyRequirementItem,
} from '../../src/types/vacancy.ts';
import { isDisciplineCompatible } from '../../src/utils/qualificationHierarchy.ts';

export interface ExtractedCvJson {
  candidate_name: string;
  target_role: string;
  highest_qualification: string;
  qualifications: Array<{
    qualification: string;
    institution: string;
    level: string;
    year: string;
    subjects: string[];
  }>;
  experience: Array<{
    role: string;
    company: string;
    duration: string;
    highlights: string[];
  }>;
  skills: string[];
  licences_and_registrations: string[];
  languages: string[];
  summary: string;
}

interface StoredCvExtraction {
  cvHash: string;
  extractedCv: ExtractedCvJson;
  modelUsed: string;
  extractedAt: string;
}

interface StoredRequirementMatch {
  matchId: string;
  cvHash: string;
  analysisHash: string;
  evaluations: Array<{
    requirementIndex: number;
    status: RequirementMatchStatus;
    cvEvidence: string | null;
  }>;
  evaluatedAt: string;
}

const memoryCvCache = new Map<string, { cvHash: string; extractedCv: ExtractedCvJson }>();
const memoryEvalCache = new Map<string, StoredRequirementMatch>();

export function computeCvFingerprintHash(resume: ResumeData | Record<string, any>): string {
  const r: any = resume || {};
  const payload = JSON.stringify({
    personalInfo: {
      fullName: r.personalInfo?.fullName || '',
      title: r.personalInfo?.title || '',
      city: r.personalInfo?.city || '',
      drivingLicense: r.personalInfo?.drivingLicense || '',
    },
    summary: r.summary || '',
    education: Array.isArray(r.education) ? r.education : [],
    experience: Array.isArray(r.experience) ? r.experience : [],
    skills: r.skills || {},
    certifications: r.certifications || [],
    certificationsGeneral: r.certificationsGeneral || [],
    certificationsTools: r.certificationsTools || [],
    certificationsWorkplace: r.certificationsWorkplace || [],
    languages: r.languages || [],
  });
  return createHash('sha256').update(payload).digest('hex');
}

const CV_EXTRACTION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    candidate_name: { type: Type.STRING },
    target_role: { type: Type.STRING },
    highest_qualification: { type: Type.STRING },
    qualifications: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          qualification: { type: Type.STRING },
          institution: { type: Type.STRING },
          level: { type: Type.STRING },
          year: { type: Type.STRING },
          subjects: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        propertyOrdering: ['qualification', 'institution', 'level', 'year', 'subjects'],
        required: ['qualification', 'institution', 'level', 'year', 'subjects'],
      },
    },
    experience: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          role: { type: Type.STRING },
          company: { type: Type.STRING },
          duration: { type: Type.STRING },
          highlights: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        propertyOrdering: ['role', 'company', 'duration', 'highlights'],
        required: ['role', 'company', 'duration', 'highlights'],
      },
    },
    skills: { type: Type.ARRAY, items: { type: Type.STRING } },
    licences_and_registrations: { type: Type.ARRAY, items: { type: Type.STRING } },
    languages: { type: Type.ARRAY, items: { type: Type.STRING } },
    summary: { type: Type.STRING },
  },
  propertyOrdering: [
    'candidate_name',
    'target_role',
    'highest_qualification',
    'qualifications',
    'experience',
    'skills',
    'licences_and_registrations',
    'languages',
    'summary',
  ],
  required: [
    'candidate_name',
    'target_role',
    'highest_qualification',
    'qualifications',
    'experience',
    'skills',
    'licences_and_registrations',
    'languages',
    'summary',
  ],
};

const REQUIREMENT_EVALUATION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    evaluations: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          requirementIndex: { type: Type.INTEGER },
          status: {
            type: Type.STRING,
            enum: ['met', 'not_met', 'unclear'],
          },
          cvEvidence: {
            type: Type.STRING,
            nullable: true,
          },
        },
        propertyOrdering: ['requirementIndex', 'status', 'cvEvidence'],
        required: ['requirementIndex', 'status', 'cvEvidence'],
      },
    },
  },
  propertyOrdering: ['evaluations'],
  required: ['evaluations'],
};

function buildDeterministicCvJson(resume: ResumeData | Record<string, any>): ExtractedCvJson {
  const r: any = resume || {};
  const educations = Array.isArray(r.education) ? r.education : [];
  const experiences = Array.isArray(r.experience) ? r.experience : [];
  const skillSet = new Set<string>();
  if (Array.isArray(r.skills)) {
    r.skills.forEach((s: any) => s && skillSet.add(String(s).trim()));
  } else if (r.skills && typeof r.skills === 'object') {
    ['technical', 'tools', 'soft'].forEach((k) => {
      if (Array.isArray(r.skills[k])) {
        r.skills[k].forEach((s: any) => s && skillSet.add(String(s).trim()));
      }
    });
  }
  const certs = [
    ...(Array.isArray(r.certifications) ? r.certifications : []),
    ...(Array.isArray(r.certificationsGeneral) ? r.certificationsGeneral : []),
    ...(Array.isArray(r.certificationsTools) ? r.certificationsTools : []),
    ...(Array.isArray(r.certificationsWorkplace) ? r.certificationsWorkplace : []),
  ]
    .map((c) => String(c || '').trim())
    .filter(Boolean);
  const licences = [
    ...(r.personalInfo?.drivingLicense && !/^none$/i.test(String(r.personalInfo.drivingLicense))
      ? [String(r.personalInfo.drivingLicense).trim()]
      : []),
    ...certs,
  ];
  const mappedEdu = educations.map((ed: any) => ({
    qualification: String(ed?.highestLevelObtained || ed?.degree || ed?.level || '').trim(),
    institution: String(ed?.institution || '').trim(),
    level: String(ed?.level || ed?.highestLevelObtained || '').trim(),
    year: String(ed?.graduationDate || ed?.completionYear || '').trim(),
    subjects: Array.isArray(ed?.subjects)
      ? ed.subjects.map((s: any) => String(s?.name || s || '').trim()).filter(Boolean)
      : [],
  })).filter((e: any) => e.qualification || e.level);

  const mappedExp = experiences.map((ex: any) => ({
    role: String(ex?.role || '').trim(),
    company: String(ex?.company || '').trim(),
    duration: [ex?.startDate, ex?.isCurrent ? 'Present' : ex?.endDate].filter(Boolean).join(' - '),
    highlights: Array.isArray(ex?.highlights)
      ? ex.highlights.map((h: any) => String(h || '').trim()).filter(Boolean)
      : ex?.description
      ? [String(ex.description).trim()]
      : [],
  })).filter((e: any) => e.role || e.company);

  return {
    candidate_name: String(r.personalInfo?.fullName || '').trim(),
    target_role: String(r.personalInfo?.title || mappedExp[0]?.role || '').trim(),
    highest_qualification: mappedEdu[0]?.qualification || '',
    qualifications: mappedEdu,
    experience: mappedExp,
    skills: Array.from(skillSet),
    licences_and_registrations: Array.from(new Set(licences)),
    languages: Array.isArray(r.languages)
      ? r.languages.map((l: any) => `${l?.name || ''}${l?.proficiency ? ` (${l.proficiency})` : ''}`.trim()).filter(Boolean)
      : [],
    summary: String(r.summary || '').trim(),
  };
}

export async function extractCvToJsonOnce(
  resume: ResumeData | Record<string, any>
): Promise<{ cvHash: string; extractedCv: ExtractedCvJson }> {
  const cvHash = computeCvFingerprintHash(resume);

  const mem = memoryCvCache.get(cvHash);
  if (mem) return mem;

  const stored = await getDocById<StoredCvExtraction>('cv_extractions', cvHash).catch(() => null);
  if (stored?.extractedCv) {
    const out = { cvHash, extractedCv: stored.extractedCv };
    memoryCvCache.set(cvHash, out);
    return out;
  }

  const ai = getSharedGeminiClient();
  const baseline = buildDeterministicCvJson(resume);

  if (ai) {
    try {
      const prompt = `Convert this candidate CV data into a clean, factual JSON summary. Never invent qualifications, dates, employers, skills, or licences that are not present in the input.
INPUT CV JSON:
${JSON.stringify(resume).slice(0, 28000)}`;

      const result = await generateContentWithQuotaGuard({
        ai,
        models: ['gemini-3.5-flash-lite'],
        isBackground: false,
        quotaBucketSuffix: 'cv_extraction',
        timeoutMs: 18_000,
        adaptParams: (req, targetModel) => {
          const cfg = req?.config ? { ...req.config } : {};
          if (targetModel.startsWith('gemini-4')) delete cfg.temperature;
          return { ...req, model: targetModel, config: cfg };
        },
        buildRequest: () => ({
          contents: prompt,
          config: {
            temperature: 0,
            responseMimeType: 'application/json',
            responseSchema: CV_EXTRACTION_SCHEMA,
          },
        }),
      });

      const raw = result.response?.text?.trim();
      if (raw) {
        const parsed = JSON.parse(raw) as ExtractedCvJson;
        const out = { cvHash, extractedCv: parsed };
        memoryCvCache.set(cvHash, out);
        await setDocRecord<StoredCvExtraction>('cv_extractions', cvHash, {
          cvHash,
          extractedCv: parsed,
          modelUsed: result.modelUsed || 'gemini-3.5-flash-lite',
          extractedAt: new Date().toISOString(),
        }).catch(() => undefined);
        return out;
      }
    } catch (err) {
      console.warn('[CvPipelineMatch] Gemini CV extraction fallback:', (err as Error)?.message);
    }
  }

  const fallbackOut = { cvHash, extractedCv: baseline };
  memoryCvCache.set(cvHash, fallbackOut);
  await setDocRecord<StoredCvExtraction>('cv_extractions', cvHash, {
    cvHash,
    extractedCv: baseline,
    modelUsed: 'deterministic_fallback',
    extractedAt: new Date().toISOString(),
  }).catch(() => undefined);
  return fallbackOut;
}

const QUAL_FIELD_NOISE_RE =
  /^(diploma|national|degree|bachelor|bachelors|honours|masters|doctorate|certificate|higher|matric|grade|senior|junior|nqf|level|levels|saqa|qcto|tvet|nated|ncv|relevant|qualification|qualifications|completed|minimum|required|field|study|studies|equivalent|including|plus|with|from|must|have|registration|registered|body|valid|trade|test|red|seal)$/i;

const QUAL_DISCIPLINE_SYNONYM_GROUPS: RegExp[] = [
  /\b(account|financ|audit|tax|bookkeep|bcom|chartered|saica|saipa)\b/i,
  /\b(nurs|midwif|clinical|medical|health|sanc|hpcsa|patient|care)\b/i,
  /\b(pharmac|dispens|sapc|medicine)\b/i,
  /\b(software|developer|programm|computer|informatic|it\b|information\s+technology|cyber|cloud|data\s+scien|systems)\b/i,
  /\b(civil|structural|construction|quantity\s+survey|built\s+environment)\b/i,
  /\b(electric|electron|power\s+system|wireman|mechatron|instrumentat)\b/i,
  /\b(mechanic|millwright|fitter|turner|diesel|automotive|boilermaker|welder)\b/i,
  /\b(chemical|metallurg|mining|geolog|mineral)\b/i,
  /\b(human\s+resource|\bhr\b|industrial\s+psych|labour\s+relation|payroll|people\s+management)\b/i,
  /\b(supply\s+chain|logistic|procure|purchasing|warehous|inventory|transport)\b/i,
  /\b(market|brand|digital\s+media|public\s+relation|journalis|communicat)\b/i,
  /\b(legal|law|llb|attorney|advocate|paralegal|compliance|governance)\b/i,
  /\b(educat|teach|pedagog|bed\b|pgce|sace|early\s+childhood|ecd)\b/i,
  /\b(safety|sheq|ohs|samtrac|environment|hygiene|risk)\b/i,
  /\b(public\s+admin|public\s+management|municipal|local\s+government|office\s+admin|secretar|reception)\b/i,
  /\b(hospit|tourism|culinary|chef|hotel|food\s+beverage)\b/i,
  /\b(agricult|agronom|veterinar|horticult|forestry)\b/i,
];

function checkQualificationDisciplineRelevance(reqText: string, cvQualCorpusLower: string): boolean {
  const compat = isDisciplineCompatible(reqText, cvQualCorpusLower);
  if (compat.matched) return true;
  if (/nursing\s+management|health\s+service\s+management/i.test(reqText)) {
    return false;
  }

  const reqClean = reqText
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !QUAL_FIELD_NOISE_RE.test(w));

  if (reqClean.length === 0) return true;

  const tokenMatch = reqClean.some((tok) => cvQualCorpusLower.includes(tok.slice(0, Math.min(tok.length, 6))));
  if (tokenMatch) return true;

  const reqFamilies = QUAL_DISCIPLINE_SYNONYM_GROUPS.filter((re) => re.test(reqText));
  if (reqFamilies.length > 0) {
    return reqFamilies.some((re) => re.test(cvQualCorpusLower));
  }

  return false;
}

function deterministicEvaluateSingleRequirement(
  req: VacancyRequirementItem,
  extractedCv: ExtractedCvJson
): { status: RequirementMatchStatus; cvEvidence: string | null } {
  const cvQualsText = extractedCv.qualifications
    .map((q) => `${q.level} ${q.qualification} ${q.subjects.join(' ')}`)
    .join(' | ');
  const cvQualCorpusLower = `${extractedCv.highest_qualification} ${cvQualsText}`.toLowerCase();
  const cvExpText = extractedCv.experience
    .map((e) => `${e.role} (${e.duration}) ${e.highlights.join(' ')}`)
    .join(' | ');
  const cvSkillsText = extractedCv.skills.join(', ');
  const cvLicenceText = extractedCv.licences_and_registrations.join(', ');
  const fullCvLower = `${cvQualCorpusLower} ${cvExpText} ${cvSkillsText} ${cvLicenceText} ${extractedCv.summary}`.toLowerCase();

  const reqLower = req.text.toLowerCase();

  if (req.type === 'qualification') {
    const reqGrade = reqLower.match(/\bgrade\s*(\d{1,2})\b/);
    const hasMatric = /\b(matric|grade\s*12|nsc|senior certificate|nated\s*n3|\bn3\b|ncv\s*(?:level\s*)?4)\b/i.test(cvQualCorpusLower);
    const hasDiploma = /\b(diploma|ndip|nated|n[4-6]|higher certificate|ncv\s*(?:level\s*)?4|red\s*seal|r\.?\s*425)\b/i.test(cvQualCorpusLower);
    const hasDegree = /\b(degree|bachelor|bcom|bsc|beng|btech|badmin|bcur|llb|honours|masters|phd)\b/i.test(cvQualCorpusLower);
    const hasPostgrad = /\b(honours|pgdip|pgce|postgraduate|masters|phd|doctorate)\b/i.test(cvQualCorpusLower);

    if (reqGrade) {
      const needed = Number(reqGrade[1]);
      if (hasMatric || hasDiploma || hasDegree || (needed <= 11 && /\bgrade\s*1[12]\b/i.test(cvQualCorpusLower))) {
        return {
          status: 'met',
          cvEvidence: extractedCv.highest_qualification || extractedCv.qualifications[0]?.qualification || 'Completed higher schooling/qualification',
        };
      }
      return { status: 'not_met', cvEvidence: extractedCv.highest_qualification || null };
    }
    if (/\b(matric|grade\s*12|nsc|senior certificate|nated\s*n3|\bn3\b)\b/.test(reqLower)) {
      if (hasMatric || hasDiploma || hasDegree) {
        return {
          status: 'met',
          cvEvidence: extractedCv.qualifications[0]?.qualification || extractedCv.highest_qualification || 'Grade 12 / equivalent qualification on CV',
        };
      }
      return { status: 'not_met', cvEvidence: extractedCv.highest_qualification || null };
    }
    if (/\b(honours|pgdip|postgraduate|masters|phd)\b/.test(reqLower)) {
      if (hasPostgrad && checkQualificationDisciplineRelevance(req.text, cvQualCorpusLower)) {
        return {
          status: 'met',
          cvEvidence: extractedCv.qualifications[0]?.qualification || extractedCv.highest_qualification,
        };
      }
      return { status: 'not_met', cvEvidence: extractedCv.highest_qualification || null };
    }
    if (/\b(diploma\s*(?:\/|\bor\b)\s*(?:a\s+)?(?:university\s+)?degree|degree\s*(?:\/|\bor\b)\s*(?:a\s+)?diploma)\b/.test(reqLower)) {
      if (hasDiploma || hasDegree) {
        const relevant = checkQualificationDisciplineRelevance(req.text, cvQualCorpusLower);
        return {
          status: relevant ? 'met' : 'not_met',
          cvEvidence: extractedCv.qualifications[0]?.qualification || extractedCv.highest_qualification,
        };
      }
      return { status: 'not_met', cvEvidence: extractedCv.highest_qualification || null };
    }
    if (/\b(degree|bachelor|bcom|bsc|beng|llb)\b/.test(reqLower)) {
      if (hasDegree) {
        const relevant = checkQualificationDisciplineRelevance(req.text, cvQualCorpusLower);
        return {
          status: relevant ? 'met' : 'not_met',
          cvEvidence: extractedCv.qualifications[0]?.qualification || extractedCv.highest_qualification,
        };
      }
      return { status: 'not_met', cvEvidence: extractedCv.highest_qualification || null };
    }
    if (/\b(diploma|ndip|higher certificate|n[4-6]|nated|ncv\s*(?:level\s*)?4)\b/.test(reqLower)) {
      if (hasDiploma || hasDegree) {
        const relevant = checkQualificationDisciplineRelevance(req.text, cvQualCorpusLower);
        return {
          status: relevant ? 'met' : 'not_met',
          cvEvidence: extractedCv.qualifications[0]?.qualification || extractedCv.highest_qualification,
        };
      }
      return { status: 'not_met', cvEvidence: extractedCv.highest_qualification || null };
    }
  }

  const tokens = reqLower
    .replace(/[^a-z0-9+\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !/^(with|from|must|have|able|work|experience|years|valid|required|relevant|minimum|good|strong|knowledge|skills)$/.test(w));

  if (tokens.length === 0) {
    return { status: 'unclear', cvEvidence: null };
  }
  const hits = tokens.filter((t) => fullCvLower.includes(t));
  if (hits.length >= Math.max(1, Math.ceil(tokens.length * 0.5))) {
    const ev =
      req.type === 'licence'
        ? cvLicenceText || null
        : req.type === 'skill'
        ? cvSkillsText || null
        : cvExpText.slice(0, 140) || extractedCv.highest_qualification || null;
    return { status: 'met', cvEvidence: ev };
  }
  if (hits.length > 0) {
    return { status: 'unclear', cvEvidence: extractedCv.target_role || null };
  }
  return { status: 'not_met', cvEvidence: null };
}

async function evaluateRequirementsWithGeminiOnce(params: {
  cvHash: string;
  extractedCv: ExtractedCvJson;
  analysis: VacancyAnalysis;
  targetIndices?: number[];
}): Promise<Array<{ requirementIndex: number; status: RequirementMatchStatus; cvEvidence: string | null }>> {
  const { cvHash, extractedCv, analysis, targetIndices } = params;
  const scopedIndices =
    Array.isArray(targetIndices) && targetIndices.length > 0
      ? targetIndices
      : analysis.requirements.map((_r, idx) => idx);
  const analysisHash = analysis.textHash;
  const scopeTag =
    scopedIndices.length === analysis.requirements.length ? 'all' : `sub:${scopedIndices.join(',')}`;
  const matchId = createHash('sha256')
    .update(`${cvHash}:${analysisHash}:gatev2:${scopeTag}`)
    .digest('hex')
    .slice(0, 32);

  const mem = memoryEvalCache.get(matchId);
  if (mem) return mem.evaluations;

  const stored = await getDocById<StoredRequirementMatch>('requirement_matches', matchId).catch(() => null);
  if (stored?.evaluations && stored.evaluations.length === scopedIndices.length) {
    memoryEvalCache.set(matchId, stored);
    return stored.evaluations;
  }

  if (scopedIndices.length === 0) {
    return [];
  }

  const ai = getSharedGeminiClient();
  if (ai) {
    try {
      const reqList = scopedIndices.map((idx) => {
        const r = analysis.requirements[idx];
        return {
          requirementIndex: idx,
          text: r.text,
          type: r.type,
          priority: r.priority,
          source: r.source,
        };
      });

      const prompt = `Evaluate EVERY numbered requirement below against the candidate's extracted CV JSON.
Rules:
- Treat higher South African qualifications in a matching or more advanced level appropriately (e.g., having Grade 12 meets Grade 11; having a Degree in the relevant field meets a Diploma in that field; having a Postgraduate Degree meets a Bachelor's Degree in that field).
- Do NOT invent qualifications, experience, or licences not shown in the CV.
- Return status "met" if clearly satisfied by CV evidence, "not_met" if clearly absent/contradicted, or "unclear" if potentially satisfied or insufficient detail in the CV.
- Provide concise "cvEvidence" citing the specific CV qualification/experience/skill/licence if found, otherwise null.

VACANCY TITLE: ${analysis.job_title} (${analysis.seniority})
CANDIDATE CV JSON:
${JSON.stringify(extractedCv)}

REQUIREMENTS TO EVALUATE:
${JSON.stringify(reqList)}`;

      const result = await generateContentWithQuotaGuard({
        ai,
        models: ['gemini-3.5-flash-lite'],
        isBackground: false,
        quotaBucketSuffix: 'req_evaluation',
        timeoutMs: 20_000,
        adaptParams: (req, targetModel) => {
          const cfg = req?.config ? { ...req.config } : {};
          if (targetModel.startsWith('gemini-4')) delete cfg.temperature;
          return { ...req, model: targetModel, config: cfg };
        },
        buildRequest: () => ({
          contents: prompt,
          config: {
            temperature: 0,
            responseMimeType: 'application/json',
            responseSchema: REQUIREMENT_EVALUATION_SCHEMA,
          },
        }),
      });

      const raw = result.response?.text?.trim();
      if (raw) {
        const parsed = JSON.parse(raw);
        const byIndex = new Map<number, { status: RequirementMatchStatus; cvEvidence: string | null }>();
        for (const row of Array.isArray(parsed?.evaluations) ? parsed.evaluations : []) {
          const idx = Number(row?.requirementIndex);
          const status: RequirementMatchStatus =
            row?.status === 'met' || row?.status === 'not_met' || row?.status === 'unclear'
              ? row.status
              : 'unclear';
          byIndex.set(idx, {
            status,
            cvEvidence: typeof row?.cvEvidence === 'string' && row.cvEvidence.trim() ? row.cvEvidence.trim() : null,
          });
        }
        const normalized = scopedIndices.map((idx) => {
          const req = analysis.requirements[idx];
          const hit = byIndex.get(idx);
          if (hit) return { requirementIndex: idx, ...hit };
          const fb = deterministicEvaluateSingleRequirement(req, extractedCv);
          return { requirementIndex: idx, ...fb };
        });

        const record: StoredRequirementMatch = {
          matchId,
          cvHash,
          analysisHash,
          evaluations: normalized,
          evaluatedAt: new Date().toISOString(),
        };
        memoryEvalCache.set(matchId, record);
        await setDocRecord('requirement_matches', matchId, record).catch(() => undefined);
        return normalized;
      }
    } catch (err) {
      console.warn('[CvPipelineMatch] Gemini requirement evaluation fallback:', (err as Error)?.message);
    }
  }

  const deterministicEvals = scopedIndices.map((idx) => ({
    requirementIndex: idx,
    ...deterministicEvaluateSingleRequirement(analysis.requirements[idx], extractedCv),
  }));
  const record: StoredRequirementMatch = {
    matchId,
    cvHash,
    analysisHash,
    evaluations: deterministicEvals,
    evaluatedAt: new Date().toISOString(),
  };
  memoryEvalCache.set(matchId, record);
  await setDocRecord('requirement_matches', matchId, record).catch(() => undefined);
  return deterministicEvals;
}

/**
 * Pure TypeScript Step 4 Decision Engine (Code, NOT Gemini, decides tier & ranking):
 * - Qualification Gate: if qualification is not_met (or precheck failed), stop vetting immediately
 * - Qualified: all stated must-haves met
 * - Possibly qualified: none not_met among stated must-haves, and some unclear
 * - Not yet qualified: any stated must-have is not_met
 * - Rank by share of all requirements met (inferred items affect ranking only!)
 */
export function computeDeterministicPipelineMatch(params: {
  analysis: VacancyAnalysis;
  rawEvaluations: Array<{ requirementIndex: number; status: RequirementMatchStatus; cvEvidence: string | null }>;
  cvHash: string;
  qualificationGateHalted?: boolean;
  qualificationGateReason?: string;
}): VacancyPipelineMatchResult {
  const { analysis, rawEvaluations, cvHash, qualificationGateHalted, qualificationGateReason } = params;
  const evalMap = new Map(rawEvaluations.map((e) => [e.requirementIndex, e]));

  const evaluatedIndices = new Set(rawEvaluations.map((e) => e.requirementIndex));
  const evaluations: VacancyRequirementEvaluation[] = qualificationGateHalted
    ? analysis.requirements
        .map((req, idx) => ({ req, idx }))
        .filter(({ idx }) => evaluatedIndices.has(idx))
        .map(({ req, idx }) => {
          const ev = evalMap.get(idx)!;
          return {
            requirementIndex: idx,
            text: req.text,
            type: req.type,
            priority: req.priority,
            source: req.source,
            vacancyEvidence: req.evidence,
            status: ev.status,
            cvEvidence: ev.cvEvidence,
          };
        })
    : analysis.requirements.map((req, idx) => {
        const ev = evalMap.get(idx) || {
          requirementIndex: idx,
          status: 'unclear' as RequirementMatchStatus,
          cvEvidence: null,
        };
        return {
          requirementIndex: idx,
          text: req.text,
          type: req.type,
          priority: req.priority,
          source: req.source,
          vacancyEvidence: req.evidence,
          status: ev.status,
          cvEvidence: ev.cvEvidence,
        };
      });

  if (qualificationGateHalted) {
    const failedQualMissing = evaluations
      .filter((e) => e.status === 'not_met' || e.status === 'unclear')
      .map((e) => ({
        text: e.text,
        type: e.type,
        priority: e.priority,
        source: e.source,
        status: e.status as 'not_met' | 'unclear',
        cvEvidence: e.cvEvidence,
      }));
    const fallbackReason =
      qualificationGateReason ||
      failedQualMissing[0]?.text ||
      'Required or relevant formal qualification not met.';
    if (failedQualMissing.length === 0) {
      failedQualMissing.push({
        text: fallbackReason,
        type: 'qualification',
        priority: 'must_have',
        source: 'stated',
        status: 'not_met',
        cvEvidence: null,
      });
    }
    return {
      tier: 'Not yet qualified',
      shareMet: 0,
      sharePercentage: 0,
      metCount: 0,
      totalCount: analysis.requirements.length,
      statedMustHaveMetCount: 0,
      statedMustHaveUnclearCount: 0,
      statedMustHaveNotMetCount: Math.max(1, failedQualMissing.length),
      statedMustHaveTotal: Math.max(
        1,
        analysis.requirements.filter((r) => r.source === 'stated' && r.priority === 'must_have').length
      ),
      evaluations,
      missingRequirements: failedQualMissing,
      qualificationGateHalted: true,
      qualificationGateReason: fallbackReason,
      cvHash,
      analysisHash: analysis.textHash,
      evaluatedAt: new Date().toISOString(),
    };
  }

  // Only STATED must-have items determine Qualified / Possibly qualified / Not yet qualified.
  // Fallback: if a vacancy has 0 stated must-haves, evaluate any stated items; if 0 stated items at all, check unclear vs qualified.
  const statedMustHaves = evaluations.filter((e) => e.source === 'stated' && e.priority === 'must_have');
  const tierScope =
    statedMustHaves.length > 0
      ? statedMustHaves
      : evaluations.filter((e) => e.source === 'stated');

  const statedMustHaveMetCount = tierScope.filter((e) => e.status === 'met').length;
  const statedMustHaveUnclearCount = tierScope.filter((e) => e.status === 'unclear').length;
  const statedMustHaveNotMetCount = tierScope.filter((e) => e.status === 'not_met').length;

  let tier: CandidateQualificationTier;
  if (tierScope.length === 0) {
    tier = 'Possibly qualified';
  } else if (statedMustHaveNotMetCount > 0) {
    tier = 'Not yet qualified';
  } else if (statedMustHaveUnclearCount > 0) {
    tier = 'Possibly qualified';
  } else {
    tier = 'Qualified';
  }

  // Ranking uses SHARE OF ALL REQUIREMENTS MET (stated + inferred)
  const totalCount = evaluations.length;
  const metCount = evaluations.filter((e) => e.status === 'met').length;
  const shareMet = totalCount > 0 ? metCount / totalCount : 0;
  const sharePercentage = Math.round(shareMet * 100);

  const missingRequirements = evaluations
    .filter((e) => e.status === 'not_met' || e.status === 'unclear')
    .map((e) => ({
      text: e.text,
      type: e.type,
      priority: e.priority,
      source: e.source,
      status: e.status as 'not_met' | 'unclear',
      cvEvidence: e.cvEvidence,
    }));

  return {
    tier,
    shareMet,
    sharePercentage,
    metCount,
    totalCount,
    statedMustHaveMetCount,
    statedMustHaveUnclearCount,
    statedMustHaveNotMetCount,
    statedMustHaveTotal: statedMustHaves.length,
    evaluations,
    missingRequirements,
    cvHash,
    analysisHash: analysis.textHash,
    evaluatedAt: new Date().toISOString(),
  };
}

export async function matchCvAgainstVacancyPipeline(params: {
  resume: ResumeData | Record<string, any>;
  analysis: VacancyAnalysis;
  preExtractedCv?: { cvHash: string; extractedCv: ExtractedCvJson };
  qualificationGatePrecheck?: {
    halted: boolean;
    reason?: string;
    requiredLabel?: string;
  };
}): Promise<VacancyPipelineMatchResult> {
  const cvBundle = params.preExtractedCv || (await extractCvToJsonOnce(params.resume));
  const qualIndices = params.analysis.requirements
    .map((r, i) => (r.type === 'qualification' ? i : -1))
    .filter((i) => i >= 0);

  // If deterministic qualification gate already halted and there are no stated qualification requirements to override it, stop immediately.
  if (params.qualificationGatePrecheck?.halted && qualIndices.length === 0) {
    return computeDeterministicPipelineMatch({
      analysis: params.analysis,
      rawEvaluations: [],
      cvHash: cvBundle.cvHash,
      qualificationGateHalted: true,
      qualificationGateReason:
        params.qualificationGatePrecheck.reason ||
        `Required qualification (${params.qualificationGatePrecheck.requiredLabel || 'minimum qualification'}) not met.`,
    });
  }

  // Step 1 of Apply Vetting: Evaluate qualification requirements FIRST before evaluating experience/skills/licences
  if (qualIndices.length > 0) {
    const qualEvals = await evaluateRequirementsWithGeminiOnce({
      cvHash: cvBundle.cvHash,
      extractedCv: cvBundle.extractedCv,
      analysis: params.analysis,
      targetIndices: qualIndices,
    });

    const mustHaveQualIndices = qualIndices.filter(
      (idx) => params.analysis.requirements[idx]?.priority === 'must_have'
    );
    const gateQualScope = mustHaveQualIndices.length > 0 ? mustHaveQualIndices : qualIndices;
    const gateScopeSet = new Set(gateQualScope);
    const gateFailed = qualEvals.some((ev) => gateScopeSet.has(ev.requirementIndex) && ev.status === 'not_met');
    const precheckHaltedWithoutMetQual =
      Boolean(params.qualificationGatePrecheck?.halted) &&
      !qualEvals.some((ev) => gateScopeSet.has(ev.requirementIndex) && ev.status === 'met');

    if (gateFailed || precheckHaltedWithoutMetQual) {
      const firstFailIdx = qualEvals.find((ev) => ev.status !== 'met')?.requirementIndex ?? qualIndices[0];
      const reason =
        params.qualificationGatePrecheck?.reason ||
        params.analysis.requirements[firstFailIdx]?.text ||
        'Required qualification not met.';
      return computeDeterministicPipelineMatch({
        analysis: params.analysis,
        rawEvaluations: qualEvals,
        cvHash: cvBundle.cvHash,
        qualificationGateHalted: true,
        qualificationGateReason: reason,
      });
    }

    // Qualification Gate passed -> evaluate remaining non-qualification requirements and merge
    const remainingIndices = params.analysis.requirements
      .map((_r, i) => i)
      .filter((i) => !qualIndices.includes(i));
    const remainingEvals =
      remainingIndices.length > 0
        ? await evaluateRequirementsWithGeminiOnce({
            cvHash: cvBundle.cvHash,
            extractedCv: cvBundle.extractedCv,
            analysis: params.analysis,
            targetIndices: remainingIndices,
          })
        : [];
    return computeDeterministicPipelineMatch({
      analysis: params.analysis,
      rawEvaluations: [...qualEvals, ...remainingEvals],
      cvHash: cvBundle.cvHash,
    });
  }

  const rawEvaluations = await evaluateRequirementsWithGeminiOnce({
    cvHash: cvBundle.cvHash,
    extractedCv: cvBundle.extractedCv,
    analysis: params.analysis,
  });
  return computeDeterministicPipelineMatch({
    analysis: params.analysis,
    rawEvaluations,
    cvHash: cvBundle.cvHash,
  });
}

export function clearPipelineMatchMemoryCache(): void {
  memoryCvCache.clear();
  memoryEvalCache.clear();
}
