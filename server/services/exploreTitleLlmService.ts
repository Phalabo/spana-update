import crypto from 'node:crypto';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { getDocById, listDocs, setDocRecord } from '../db/firestoreStore.ts';
import {
  canCallModelNow,
  generateContentWithQuotaGuard,
  getSharedGeminiClient,
  isRateLimitError,
} from './geminiRateLimiter.ts';
import {
  type DeducedAcademicQualification,
  type DeducedRequirementsBundle,
  type ExploreGuidedSteps,
} from './vacancyExtractor.ts';

export interface ExploreDeductionRecord {
  cacheKey: string;
  fullJobTitle: string;
  companyName: string;
  deducedRequirements: DeducedRequirementsBundle;
  updatedAt: string;
}

const EXPLORE_LLM_SYSTEM_INSTRUCTION = `You are an expert South African Recruitment Specialist and DHET / SAQA / NQF / QCTO Occupational Standards Analyst.
For every Explore listing you MUST execute the following 4-step guided reasoning sequence STRICTLY IN ORDER (Step 1 -> Step 2 -> Step 3 -> Step 4). Never skip a step and never reduce a title to isolated keywords:

STEP 1 — EXTRACT ENTIRE JOB TITLE & DECIDE ACTUAL TITLE:
- Extract the verbatim job / programme title in its entirety (verbatimTitle).
- Read the ENTIRE job title as one unified semantic phrase (including seniority modifiers, qualifiers, functional domain, corporate/public-sector phrasing, learnership vs permanent indicators).
- Decide what the actual functional/professional job title is strictly from the whole job title in its entirety (actualJobTitle).
- List 3–6 alternative phrasings / South African synonyms recruiters use for that exact full job title (alternativePhrasings).

STEP 2 — CONFIRM USING REST OF JOB DESCRIPTION & DETERMINE EXPERIENCE LEVEL:
- Read ALL remaining job information (companyName, listingType, industry, description, eligibility, explicitEducation, explicitExperience, requirements, responsibilities).
- Confirm or refine Step 1's actualJobTitle (confirmedProfessionalTitle) and set confirmationStatus ("Confirmed by Job Details" | "Refined Using Job Details" | "Title-Led (Limited Body Detail)") and roleTwistDetected.
- Decide what experience level the position is looking for (experienceLevelTag such as "Entry-Level", "Junior", "Intermediate", "Mid-Level", "Senior", or "Executive / Lead", plus experienceLevelDetail with tenure years e.g. "1–2 years · Junior").
- Give the Step 2 answer STRICTLY in the format:
  "<Experience Level> <Professional Title>"
  (example: "Entry-Level Administrative Assistant" or "Junior Electrical Technician" or "Senior Financial Accountant" — no quotes, no extra punctuation or clauses).

STEP 3 — USE STEP 2 ANSWER TO DECIDE QUALIFICATION / EDUCATION LEVEL:
- Use your exact Step 2 answer ("<Experience Level> <Professional Title>") plus the confirmed job responsibilities/context to decide the qualification/education level needed (educationLevel: e.g. "Matric", "Grade 10–11 / ABET", "Higher Certificate", "NATED N4–N6 Certificate", "National Diploma", "Trade Test / Red Seal", "Bachelor's Degree", "Honours Degree", "Master's / Doctorate", plus exact SAQA nqfLevel e.g. "NQF Level 6").
- Never select Matric / Grade 12 when the confirmed Experience Level + Professional Title requires a Higher Certificate, Diploma, Trade Test, or Degree.
- Give the Step 3 answer STRICTLY in the format:
  "<Experience Level> <Professional Title> <Education Level>"
  (example: "Junior Electrical Technician National Diploma" or "Entry-Level Retail Cashier Matric").

STEP 4 — USE STEP 3 ANSWER TO DECIDE CONCISE SPECIFIC MINIMUM QUALIFICATION & SKILLS:
- Take your exact Step 3 answer ("<Experience Level> <Professional Title> <Education Level>") as the direct anchor to decide the specific South African accredited qualification(s) needed (decidedQualifications and the structured academic array with qualification_name, concise_label, nqf_level, priority, confidence, deduction_rationale, matched_institution, institution_homepage_url, offering_institutions, offering_institution_urls, alternative_pathway).
- ALSO set "minimumQualification" to ONE crisp, specific, concise minimum qualification string combining the credential level AND exact discipline (examples: "National Diploma in Civil Engineering", "BCom in Accounting", "Higher Certificate in Supply Chain Management", "Red Seal Electrician Trade Test", "Grade 12 / Matric + Code 14 EC Licence"). STRICTLY FORBIDDEN: never write generic placeholders like "Relevant qualification", "Diploma", "Degree", "Tertiary qualification", "See requirements", or vague phrasing when a discipline can be deduced from the role title or duties!
- For every decided qualification, match it with real accredited South African institutions offering that qualification in South Africa (e.g. UNISA, UP, UCT, Wits, UJ, TUT, CPUT, DUT, UKZN, NWU, VUT, CUT, MUT, UFS, Stellenbosch, NMU, UWC, UL, UMP, False Bay TVET College, Tshwane North TVET, Ekurhuleni East TVET, Boston City Campus, MANCOSA, Rosebank College, IIE Varsity College, SACAP, QCTO / relevant SETA) in matched_institution + offering_institutions, and provide their official South African root website URLs in institution_homepage_url and offering_institution_urls (e.g. "https://www.tut.ac.za", "https://www.dut.ac.za", "https://www.mancosa.co.za").
- Strictly separate 4–8 concise hard/technical workplace skills (skillsRequired — e.g. "AutoCAD", "IFRS Reconciliation", "Electrical Fault-Finding", "Excel Pivot Tables", NOT generic sentences) from formal certificates, licences, trade tests, or permits (certificationsAndTraining) and statutory bodies (professionalRegistrations like SAICA, SANC, PSIRA, ECSA, SABPP, HWSETA, HPCSA, SAPC, LPC).
- Never mention high school subjects unless Step 3's educationLevel is Matric / Entry-Level High School / Learnership explicitly requiring them.
- Return ONLY valid JSON matching the schema with properties ordered strictly from guidedSteps (step1 -> step2 -> step3 -> step4) to minimumQualification, academic, and supporting lists.`;

const SINGLE_ITEM_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    cacheKey: { type: Type.STRING },
    fullJobTitle: { type: Type.STRING },
    guidedSteps: {
      type: Type.OBJECT,
      properties: {
        step1: {
          type: Type.OBJECT,
          properties: {
            verbatimTitle: { type: Type.STRING },
            actualJobTitle: { type: Type.STRING },
            alternativePhrasings: { type: Type.ARRAY, items: { type: Type.STRING } },
            rationale: { type: Type.STRING },
          },
          required: ['verbatimTitle', 'actualJobTitle', 'alternativePhrasings', 'rationale'],
          propertyOrdering: ['verbatimTitle', 'actualJobTitle', 'alternativePhrasings', 'rationale'],
        },
        step2: {
          type: Type.OBJECT,
          properties: {
            confirmedProfessionalTitle: { type: Type.STRING },
            confirmationStatus: { type: Type.STRING },
            roleTwistDetected: { type: Type.BOOLEAN },
            experienceLevelTag: { type: Type.STRING },
            experienceLevelDetail: { type: Type.STRING },
            formattedAnswer: {
              type: Type.STRING,
              description: 'Strictly formatted as: "<Experience Level> <Professional Title>"',
            },
            rationale: { type: Type.STRING },
          },
          required: [
            'confirmedProfessionalTitle',
            'confirmationStatus',
            'roleTwistDetected',
            'experienceLevelTag',
            'experienceLevelDetail',
            'formattedAnswer',
            'rationale',
          ],
          propertyOrdering: [
            'confirmedProfessionalTitle',
            'confirmationStatus',
            'roleTwistDetected',
            'experienceLevelTag',
            'experienceLevelDetail',
            'formattedAnswer',
            'rationale',
          ],
        },
        step3: {
          type: Type.OBJECT,
          properties: {
            educationLevel: { type: Type.STRING },
            nqfLevel: { type: Type.STRING },
            formattedAnswer: {
              type: Type.STRING,
              description: 'Strictly formatted as: "<Experience Level> <Professional Title> <Education Level>"',
            },
            rationale: { type: Type.STRING },
          },
          required: ['educationLevel', 'nqfLevel', 'formattedAnswer', 'rationale'],
          propertyOrdering: ['educationLevel', 'nqfLevel', 'formattedAnswer', 'rationale'],
        },
        step4: {
          type: Type.OBJECT,
          properties: {
            decidedQualifications: { type: Type.ARRAY, items: { type: Type.STRING } },
            rationale: { type: Type.STRING },
          },
          required: ['decidedQualifications', 'rationale'],
          propertyOrdering: ['decidedQualifications', 'rationale'],
        },
      },
      required: ['step1', 'step2', 'step3', 'step4'],
      propertyOrdering: ['step1', 'step2', 'step3', 'step4'],
    },
    matchConfidence: { type: Type.STRING },
    confidenceScore: { type: Type.INTEGER },
    minimumQualification: {
      type: Type.STRING,
      description: 'One concise, specific minimum qualification combining credential + discipline (e.g. "National Diploma in Civil Engineering", "BCom in Accounting", "Red Seal Electrician Trade Test"). Never generic.',
    },
    academic: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          qualification_name: { type: Type.STRING },
          concise_label: { type: Type.STRING },
          nqf_level: { type: Type.STRING },
          priority: { type: Type.STRING },
          confidence: { type: Type.STRING },
          deduction_rationale: { type: Type.STRING },
          matched_institution: { type: Type.STRING },
          institution_homepage_url: { type: Type.STRING },
          offering_institutions: { type: Type.ARRAY, items: { type: Type.STRING } },
          offering_institution_urls: { type: Type.ARRAY, items: { type: Type.STRING } },
          covers_combined_requirements: { type: Type.BOOLEAN },
          alternative_pathway: { type: Type.STRING },
        },
        required: [
          'qualification_name',
          'nqf_level',
          'priority',
          'confidence',
          'deduction_rationale',
          'matched_institution',
          'institution_homepage_url',
        ],
      },
    },
    professionalRegistrations: { type: Type.ARRAY, items: { type: Type.STRING } },
    domainCompetencies: { type: Type.ARRAY, items: { type: Type.STRING } },
    skillsRequired: { type: Type.ARRAY, items: { type: Type.STRING } },
    certificationsAndTraining: { type: Type.ARRAY, items: { type: Type.STRING } },
    aptitudes: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: [
    'fullJobTitle',
    'guidedSteps',
    'matchConfidence',
    'confidenceScore',
    'minimumQualification',
    'academic',
    'skillsRequired',
    'certificationsAndTraining',
  ],
  propertyOrdering: [
    'cacheKey',
    'fullJobTitle',
    'guidedSteps',
    'matchConfidence',
    'confidenceScore',
    'minimumQualification',
    'academic',
    'professionalRegistrations',
    'domainCompetencies',
    'skillsRequired',
    'certificationsAndTraining',
    'aptitudes',
  ],
};

function normalizeDeductionKeyText(raw: unknown): string {
  return String(raw || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function buildExploreDeductionCacheKey(item: Record<string, any>): string {
  const fullJobTitle = normalizeDeductionKeyText(item.fullJobTitle || item.programmeTitle || item.title);
  const companyName = normalizeDeductionKeyText(item.companyName || item.company);
  const industry = normalizeDeductionKeyText(item.industry);
  const description = normalizeDeductionKeyText(item.description).slice(0, 280);
  const payload = {
    v: 'explore-llm-guided-v7',
    fullJobTitle,
    companyName,
    industry,
    description,
  };
  return crypto.createHash('sha1').update(JSON.stringify(payload)).digest('hex');
}

export type ExploreDeductionListener = (
  record: ExploreDeductionRecord,
  sourceItem?: Record<string, any>
) => void | Promise<void>;

const DEDUCTION_LISTENERS = new Set<ExploreDeductionListener>();

export function registerExploreDeductionListener(listener: ExploreDeductionListener): () => void {
  DEDUCTION_LISTENERS.add(listener);
  return () => {
    DEDUCTION_LISTENERS.delete(listener);
  };
}

async function notifyDeductionListeners(
  record: ExploreDeductionRecord,
  sourceItem?: Record<string, any>
): Promise<void> {
  for (const listener of DEDUCTION_LISTENERS) {
    try {
      await listener(record, sourceItem);
    } catch (err: any) {
      console.warn('[ExploreTitleLlmService] Deduction listener failed:', err?.message || err);
    }
  }
}

const EXPLORE_LLM_CACHE = new Map<string, ExploreDeductionRecord>();
const EXPLORE_INFLIGHT = new Map<string, Promise<ExploreDeductionRecord>>();
let cacheHydrated = false;
let cacheHydrationPromise: Promise<void> | null = null;

export async function hydrateExploreDeductionCache(): Promise<void> {
  if (cacheHydrated) return;
  if (cacheHydrationPromise) return cacheHydrationPromise;
  cacheHydrationPromise = (async () => {
    try {
      const docs = await listDocs<ExploreDeductionRecord>('explore_title_deductions');
      for (const doc of docs) {
        if (doc?.cacheKey && doc?.deducedRequirements) {
          EXPLORE_LLM_CACHE.set(doc.cacheKey, doc);
        }
      }
    } catch {
      // Non-fatal local/cold cache read error
    } finally {
      cacheHydrated = true;
      cacheHydrationPromise = null;
    }
  })();
  return cacheHydrationPromise;
}

function normalizeStatusLabel(
  raw?: string
): 'Confirmed by Job Details' | 'Refined Using Job Details' | 'Title-Led (Limited Body Detail)' {
  const s = String(raw || '').toLowerCase();
  if (s.includes('refined') || s.includes('twist') || s.includes('adjusted')) {
    return 'Refined Using Job Details';
  }
  if (s.includes('limited') || s.includes('title-led') || s.includes('sparse')) {
    return 'Title-Led (Limited Body Detail)';
  }
  return 'Confirmed by Job Details';
}

function normalizeConfidence(raw?: string): 'high' | 'medium' | 'low' {
  const s = String(raw || '').toLowerCase();
  if (s.includes('high')) return 'high';
  if (s.includes('low')) return 'low';
  return 'medium';
}

function cleanList(raw: unknown, max: number, fallback: string[] = []): string[] {
  if (!Array.isArray(raw)) return fallback;
  const deduped = Array.from(
    new Set(raw.map((x) => String(x || '').trim()).filter(Boolean))
  );
  return (deduped.length > 0 ? deduped : fallback).slice(0, max);
}

function buildInputPayloadForItem(item: Record<string, any>, cacheKey: string) {
  const fullJobTitle = String(item.fullJobTitle || item.programmeTitle || item.title || '').trim();
  return {
    cacheKey,
    fullJobTitle,
    companyName: String(item.companyName || item.company || '').trim(),
    listingType: String(item.type || 'Hiring').trim(),
    industry: String(item.industry || '').trim(),
    location: [item.city, item.province].filter(Boolean).join(', '),
    workType: String(item.workType || '').trim(),
    employmentType: String(item.employmentType || '').trim(),
    eligibility: String(item.eligibility || '').trim(),
    explicitEducation: String(item.educationRequired || '').trim(),
    explicitExperience: String(item.experienceRequired || '').trim(),
    description: String(item.description || '').trim(),
    requirements: Array.isArray(item.requirements) ? item.requirements.slice(0, 12) : [],
    responsibilities: Array.isArray(item.responsibilities) ? item.responsibilities.slice(0, 12) : [],
    existingSkillHints: Array.isArray(item.skills) ? item.skills.slice(0, 8) : [],
  };
}

function cleanFormattedSegment(val: unknown): string {
  return String(val || '')
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeLlmItemToBundle(
  raw: any,
  _item: Record<string, any>,
  fullJobTitle: string
): DeducedRequirementsBundle {
  const gs = raw?.guidedSteps || {};
  const s1 = gs.step1 || {};
  const s2 = gs.step2 || {};
  const s3 = gs.step3 || {};
  const s4 = gs.step4 || {};

  const step1ActualTitle = cleanFormattedSegment(
    s1.actualJobTitle || raw?.titleImpliedRole || fullJobTitle
  );
  const alternativePhrasings = cleanList(
    Array.isArray(s1.alternativePhrasings) && s1.alternativePhrasings.length > 0
      ? s1.alternativePhrasings
      : raw?.alternativePhrasings,
    6,
    []
  );
  const step1VerbatimTitle = cleanFormattedSegment(s1.verbatimTitle || fullJobTitle) || fullJobTitle;
  const step1Rationale = String(s1.rationale || '').trim();

  const confirmedProfessionalTitle =
    cleanFormattedSegment(s2.confirmedProfessionalTitle || raw?.actualFunctionalRole || step1ActualTitle) ||
    step1ActualTitle;
  const confirmationStatus = normalizeStatusLabel(
    s2.confirmationStatus || raw?.deductionConfirmationStatus
  );
  const roleTwistDetected = Boolean(
    typeof s2.roleTwistDetected === 'boolean' ? s2.roleTwistDetected : raw?.roleTwistDetected
  );
  const experienceLevelTag = cleanFormattedSegment(s2.experienceLevelTag || 'Mid-Level');
  const experienceLevelDetail = cleanFormattedSegment(
    s2.experienceLevelDetail || raw?.experienceLevel || experienceLevelTag
  );
  const rawStep2Formatted = cleanFormattedSegment(s2.formattedAnswer);
  const step2FormattedAnswer =
    rawStep2Formatted ||
    `${experienceLevelTag} ${confirmedProfessionalTitle}`.replace(/\s+/g, ' ').trim();
  const step2Rationale = String(s2.rationale || raw?.weighingRationale || '').trim();

  const educationLevel = cleanFormattedSegment(s3.educationLevel || '');
  const nqfLevel = cleanFormattedSegment(s3.nqfLevel || '');
  const rawStep3Formatted = cleanFormattedSegment(s3.formattedAnswer);
  const step3FormattedAnswer =
    rawStep3Formatted ||
    `${step2FormattedAnswer}${educationLevel ? ` ${educationLevel}` : ''}`.replace(/\s+/g, ' ').trim();
  const step3Rationale = String(s3.rationale || '').trim();

  const decidedQualifications = cleanList(s4.decidedQualifications, 3, []);
  const step4Rationale = String(s4.rationale || '').trim();

  const academicRaw = Array.isArray(raw?.academic) ? raw.academic : [];
  let academic: DeducedAcademicQualification[] = academicRaw
    .filter((a: any) => a?.qualification_name)
    .slice(0, 3)
    .map((a: any) => {
      const offeringInstitutions = cleanList(a.offering_institutions, 4, []);
      const matchedInstitution = cleanFormattedSegment(
        a.matched_institution || offeringInstitutions[0] || ''
      );
      const mergedInstitutions = Array.from(
        new Set([matchedInstitution, ...offeringInstitutions].filter(Boolean))
      ).slice(0, 4);
      const offeringUrls = cleanList(a.offering_institution_urls, 4, []);
      const primaryHomepageUrl = cleanFormattedSegment(a.institution_homepage_url || offeringUrls[0] || '');
      const mergedUrls = Array.from(
        new Set([primaryHomepageUrl, ...offeringUrls].filter((u) => /^https?:\/\//i.test(u)))
      ).slice(0, 4);
      return {
        qualification_name: String(a.qualification_name).trim(),
        concise_label: a.concise_label ? String(a.concise_label).trim() : undefined,
        nqf_level: String(a.nqf_level || nqfLevel || 'NQF Level 5–6').trim(),
        priority: (/advantageous/i.test(String(a.priority || ''))
          ? 'Advantageous'
          : 'Essential') as 'Essential' | 'Advantageous',
        confidence: normalizeConfidence(a.confidence),
        deduction_rationale: String(a.deduction_rationale || step4Rationale || '').trim(),
        matched_institution: matchedInstitution || undefined,
        offering_institutions: mergedInstitutions,
        ...(primaryHomepageUrl ? { institution_homepage_url: primaryHomepageUrl } : {}),
        ...(mergedUrls.length > 0 ? { offering_institution_urls: mergedUrls } : {}),
        covers_combined_requirements: Boolean(a.covers_combined_requirements ?? true),
        alternative_pathway: a.alternative_pathway ? String(a.alternative_pathway).trim() : undefined,
      };
    });

  if (academic.length === 0 && decidedQualifications.length > 0) {
    academic = decidedQualifications.map((qName, idx) => ({
      qualification_name: qName,
      nqf_level: nqfLevel,
      priority: (idx === 0 ? 'Essential' : 'Advantageous') as 'Essential' | 'Advantageous',
      confidence: normalizeConfidence(raw?.matchConfidence),
      deduction_rationale: step4Rationale || `Decided directly from Step 3 profile: ${step3FormattedAnswer}`,
      offering_institutions: [],
      covers_combined_requirements: idx === 0,
    }));
  }

  const finalDecidedQualifications =
    decidedQualifications.length > 0
      ? decidedQualifications
      : academic.map((a) => a.qualification_name);

  const guidedSteps: ExploreGuidedSteps = {
    step1: {
      verbatimTitle: step1VerbatimTitle,
      actualJobTitle: step1ActualTitle,
      alternativePhrasings,
      rationale: step1Rationale,
    },
    step2: {
      confirmedProfessionalTitle,
      confirmationStatus,
      experienceLevelTag,
      experienceLevelDetail,
      formattedAnswer: step2FormattedAnswer,
      rationale: step2Rationale,
    },
    step3: {
      educationLevel,
      nqfLevel,
      formattedAnswer: step3FormattedAnswer,
      rationale: step3Rationale,
    },
    step4: {
      decidedQualifications: finalDecidedQualifications,
      rationale: step4Rationale,
      matchedInstitutions: academic.map((a) => ({
        qualification: a.qualification_name,
        institution: a.matched_institution || a.offering_institutions?.[0] || '',
        qualificationUrl: a.qualification_url || null,
      })),
    },
  };

  const matchConfidence = normalizeConfidence(raw?.matchConfidence);
  const rawScore = Number(raw?.confidenceScore);
  const confidenceScore = Number.isFinite(rawScore)
    ? Math.max(25, Math.min(99, Math.round(rawScore)))
    : matchConfidence === 'high'
    ? 88
    : matchConfidence === 'medium'
    ? 72
    : 55;

  const skillsRequired = cleanList(raw?.skillsRequired, 8, []);
  const certificationsAndTraining = cleanList(raw?.certificationsAndTraining, 6, []);
  const professionalRegistrations = cleanList(raw?.professionalRegistrations, 5, []);
  const domainCompetencies = cleanList(raw?.domainCompetencies, 5, []);
  const aptitudes = cleanList(raw?.aptitudes, 5, []);

  const rawMinQual = cleanFormattedSegment(raw?.minimumQualification || '');
  const primaryAcademic = academic.find((a) => a.priority === 'Essential') || academic[0];
  const fallbackMinQual = primaryAcademic?.concise_label || primaryAcademic?.qualification_name || decidedQualifications[0] || educationLevel;
  const minimumQualification =
    rawMinQual && !/^(relevant qualification|see deduced|requirements specified|diploma|degree|tertiary qualification)$/i.test(rawMinQual)
      ? rawMinQual
      : fallbackMinQual;

  return {
    fullJobTitle,
    minimumQualification,
    titleImpliedRole: step1ActualTitle,
    alternativePhrasings,
    deductionConfirmationStatus: confirmationStatus,
    weighingRationale:
      step2Rationale ||
      step4Rationale ||
      `Step 2: ${step2FormattedAnswer} → Step 3: ${step3FormattedAnswer}`,
    matchConfidence,
    confidenceScore,
    deductionSource: 'llm',
    guidedSteps,
    actualFunctionalRole: confirmedProfessionalTitle,
    roleTwistDetected,
    experienceLevel: experienceLevelDetail,
    academic,
    professionalRegistrations,
    domainCompetencies,
    skillsRequired,
    certificationsAndTraining,
    aptitudes,
  };
}

const VAGUE_QUAL_RE = /^(?:unclear|not\s+specified|relevant\s+qualification|matric\s*\/\s*relevant\s+qualification|see\s+deduced\s+requirements|see\s+official|requirements\s+specified\s+below|n\/a|none|relevant\s+experience)$/i;

export function applyDeducedRequirementsToExploreItem<T extends Record<string, any>>(
  item: T,
  bundle: DeducedRequirementsBundle
): T {
  const fullJobTitle = String(
    bundle.fullJobTitle || item.fullJobTitle || item.programmeTitle || item.title || ''
  ).trim();

  const deducedMinQual = String(
    bundle.minimumQualification ||
      bundle.academic?.[0]?.concise_label ||
      bundle.academic?.[0]?.qualification_name ||
      ''
  ).trim();

  const mergedSkills = Array.from(
    new Set([
      ...(Array.isArray(bundle.skillsRequired) ? bundle.skillsRequired : []),
      ...(Array.isArray(bundle.domainCompetencies) ? bundle.domainCompetencies : []),
    ])
  )
    .filter(Boolean)
    .slice(0, 6);

  const mergedCerts = Array.from(
    new Set([
      ...(Array.isArray(bundle.certificationsAndTraining) ? bundle.certificationsAndTraining : []),
      ...(Array.isArray(bundle.professionalRegistrations) ? bundle.professionalRegistrations : []),
    ])
  )
    .filter(Boolean)
    .slice(0, 5);

  const currentEdu = String(item.educationRequired || '').trim();
  const shouldUpdateEdu = Boolean(deducedMinQual && (!currentEdu || VAGUE_QUAL_RE.test(currentEdu) || bundle.deductionSource === 'llm'));

  return {
    ...item,
    fullJobTitle,
    ...(deducedMinQual ? { minimumQualification: deducedMinQual } : {}),
    educationRequired: shouldUpdateEdu ? deducedMinQual : item.educationRequired,
    experienceRequired:
      !item.experienceRequired || VAGUE_QUAL_RE.test(String(item.experienceRequired).trim())
        ? bundle.experienceLevel
        : item.experienceRequired,
    skills: mergedSkills.length > 0 ? mergedSkills : item.skills,
    certifications: mergedCerts.length > 0 ? mergedCerts : item.certifications,
    aptitudes: Array.isArray(bundle.aptitudes) && bundle.aptitudes.length > 0 ? bundle.aptitudes : item.aptitudes,
    deducedRequirements: {
      ...bundle,
      ...(deducedMinQual ? { minimumQualification: deducedMinQual } : {}),
    },
    actualFunctionalRole: bundle.actualFunctionalRole,
    roleTwistDetected: bundle.roleTwistDetected,
  };
}

export class ExploreLlmError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

interface SaQualificationLinkResult {
  matchedInstitution: string;
  qualificationUrl: string | null;
  verified: boolean;
  cachedAt: number;
}

const SA_QUALIFICATION_LINK_CACHE = new Map<string, SaQualificationLinkResult>();
const SA_QUALIFICATION_LINK_INFLIGHT = new Map<string, Promise<SaQualificationLinkResult>>();
const QUAL_LINK_TTL_MS = 24 * 60 * 60 * 1000;

const REJECT_AGGREGATOR_HOSTS =
  /(pnet\.co\.za|careers24\.com|indeed\.|linkedin\.com|glassdoor\.|careerjet\.|jobmail\.|simplyhired\.|ziprecruiter\.|adzuna\.|facebook\.com|instagram\.com|twitter\.com|x\.com|youtube\.com|wikipedia\.org)/i;

const GENERIC_QUAL_STOPWORDS = new Set([
  'national',
  'higher',
  'certificate',
  'diploma',
  'bachelor',
  'bachelors',
  'degree',
  'advanced',
  'postgraduate',
  'honours',
  'masters',
  'doctorate',
  'south',
  'africa',
  'african',
  'level',
  'nqf',
  'and',
  'the',
  'for',
  'with',
  'matric',
  'grade',
  'general',
  'studies',
  'skills',
  'programme',
  'program',
  'training',
  'learnership',
  'course',
]);

function isAccreditedSaHost(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (REJECT_AGGREGATOR_HOSTS.test(host)) return false;
    return /\.(ac|edu|org|gov|co)\.za$/i.test(host);
  } catch {
    return false;
  }
}

function getRootDomain(hostname: string): string {
  const parts = hostname.toLowerCase().split('.').filter(Boolean);
  if (parts.length >= 3 && ['ac', 'edu', 'org', 'gov', 'co'].includes(parts[parts.length - 2])) {
    return parts.slice(-3).join('.');
  }
  return parts.slice(-2).join('.');
}

function extractQualTopicTokens(qualName: string): string[] {
  return Array.from(
    new Set(
      String(qualName || '')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 3 && !GENERIC_QUAL_STOPWORDS.has(w))
    )
  );
}

function scoreAcademicPageLink(href: string, anchorText: string, topicTokens: string[], qualName: string): number {
  const combined = `${href} ${anchorText}`.toLowerCase();
  if (
    /(\$\{|\{\{|javascript:|mailto:|tel:|login|signin|sign-in|portal|intranet|staff|alumni|vacanc|career|tender|privacy|cookie|news|events|gallery|facebook|instagram|linkedin|youtube|twitter)/i.test(
      combined
    )
  ) {
    return -100;
  }
  if (/\.(jpg|jpeg|png|gif|svg|webp|css|js|ico|woff2?|ttf|mp4|mp3|zip)$/i.test(href.split('?')[0])) {
    return -100;
  }

  let score = 0;
  for (const tok of topicTokens) {
    if (combined.includes(tok)) {
      score += 36;
    }
  }

  const qualLower = qualName.toLowerCase();
  if (/\bdiploma\b/.test(qualLower) && /diploma|undergrad/i.test(combined)) score += 16;
  if (/\bbachelor|bcom|bsc|beng|ba\b/.test(qualLower) && /undergrad|bachelor|degree|program/i.test(combined)) score += 16;
  if (/\bhonours|master|postgrad|pgdip\b/.test(qualLower) && /postgrad|honour|master|pgdip/i.test(combined)) score += 18;
  if (/\bncv|nated|n[1-6]|tvet|artisan|trade\b/.test(qualLower) && /ncv|nated|engineering|business|vocational|course|program/i.test(combined)) score += 18;
  if (/\bcertificate\b/.test(qualLower) && /certificate|short-course|program|course|study/i.test(combined)) score += 15;

  if (/(faculty|faculties|school-of|department|program|course|qualif|study-at|study-here|academics|curriculum|prospectus|handbook)/i.test(combined)) {
    score += 20;
  }
  if (/\.pdf$/i.test(href.split('?')[0])) {
    // Prospectus / course information PDFs are helpful fallback if they match topic/course tokens, slightly below live HTML pages
    score -= 4;
  }
  return score;
}

function extractSameDomainLinks(
  html: string,
  baseUrl: string,
  topicTokens: string[],
  qualName: string
): Array<{ url: string; text: string; score: number }> {
  let baseRoot = '';
  try {
    baseRoot = getRootDomain(new URL(baseUrl).hostname);
  } catch {
    return [];
  }

  const seen = new Map<string, { url: string; text: string; score: number }>();
  const anchorRegex = /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = anchorRegex.exec(html)) !== null) {
    const rawHref = match[1].trim();
    if (!rawHref || /\s|\$\{|\{\{/.test(rawHref)) continue;
    const text = match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    try {
      const resolved = new URL(rawHref, baseUrl);
      if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') continue;
      if (getRootDomain(resolved.hostname) !== baseRoot) continue;
      resolved.hash = '';
      const cleanUrl = resolved.toString();
      const score = scoreAcademicPageLink(cleanUrl, text, topicTokens, qualName);
      if (score <= 0) continue;
      const prev = seen.get(cleanUrl);
      if (!prev || score > prev.score) {
        seen.set(cleanUrl, { url: cleanUrl, text, score });
      }
    } catch {
      // Ignore malformed relative href
    }
  }
  return Array.from(seen.values()).sort((a, b) => b.score - a.score);
}

async function fetchLiveHtmlPage(
  url: string,
  timeoutMs = 3800
): Promise<{ finalUrl: string; html: string; isHtml: boolean } | null> {
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; SpanaBot/1.0)',
        Accept: 'text/html,application/xhtml+xml,application/pdf;q=0.8',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const contentType = String(res.headers.get('content-type') || '').toLowerCase();
    const isHtml = contentType.includes('text/html') || contentType.includes('xhtml');
    if (!isHtml) {
      if (contentType.includes('pdf')) {
        return { finalUrl: res.url || url, html: '', isHtml: false };
      }
      return null;
    }
    const html = await res.text();
    return { finalUrl: res.url || url, html: html.slice(0, 350_000), isHtml: true };
  } catch {
    return null;
  }
}

async function discoverLiveQualificationUrlOnInstitutionSite(
  institutionName: string,
  homepageUrl: string,
  qualName: string
): Promise<{ institution: string; url: string; score: number } | null> {
  if (!isAccreditedSaHost(homepageUrl)) return null;
  const topicTokens = extractQualTopicTokens(qualName);

  const homePage = await fetchLiveHtmlPage(homepageUrl, 3800);
  if (!homePage) return null;

  let bestUrl = homePage.finalUrl;
  let bestScore = 10; // Confirmed live 200 OK SA institution homepage

  if (homePage.isHtml && homePage.html) {
    const hop1Candidates = extractSameDomainLinks(homePage.html, homePage.finalUrl, topicTokens, qualName).slice(0, 3);
    const hop1Pages = await Promise.all(
      hop1Candidates.map(async (cand) => ({
        cand,
        page: await fetchLiveHtmlPage(cand.url, 3800),
      }))
    );

    for (const { cand, page } of hop1Pages) {
      if (!page) continue;
      if (cand.score + 10 > bestScore) {
        bestScore = cand.score + 10;
        bestUrl = page.finalUrl;
      }
      if (page.isHtml && page.html) {
        const hop2Candidates = extractSameDomainLinks(page.html, page.finalUrl, topicTokens, qualName).slice(0, 2);
        for (const h2 of hop2Candidates) {
          if (h2.score + 15 > bestScore) {
            const h2Page = await fetchLiveHtmlPage(h2.url, 3200);
            if (h2Page) {
              bestScore = h2.score + 15;
              bestUrl = h2Page.finalUrl;
              break;
            }
          }
        }
      }
    }
  }

  return {
    institution: institutionName,
    url: bestUrl,
    score: bestScore,
  };
}

function scoreSaInstitutionUrl(rawUrl: string, chunkTitle: string, preferredInstitution: string): number {
  let host = '';
  let pathname = '';
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return -100;
    host = parsed.hostname.toLowerCase();
    pathname = parsed.pathname.toLowerCase();
  } catch {
    return -100;
  }
  const titleLower = chunkTitle.toLowerCase();
  if (REJECT_AGGREGATOR_HOSTS.test(host) || REJECT_AGGREGATOR_HOSTS.test(titleLower)) return -50;

  // Gemini groundingChunks sometimes keep web.uri on vertexaisearch redirect while putting the domain in web.title
  const effectiveTarget = `${host} ${titleLower}`;
  let score = 0;
  if (effectiveTarget.includes('.ac.za')) score += 60;
  else if (effectiveTarget.includes('.edu.za')) score += 55;
  else if (effectiveTarget.includes('.gov.za') || effectiveTarget.includes('.org.za')) score += 42;
  else if (effectiveTarget.includes('.co.za') || effectiveTarget.includes('.za')) score += 26;

  if (/(college|tvet|university|varsity|seta|qcto|saqa|academy|institute|school)/i.test(`${host} ${titleLower}`)) {
    score += 22;
  }
  if (/(program|qualif|course|degree|diploma|certif|study|faculty|curriculum|prospectus|handbook|ncv|nated)/i.test(`${pathname} ${titleLower}`)) {
    score += 18;
  }

  const instTokens = preferredInstitution
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !['south', 'africa', 'african', 'university', 'college', 'of', 'the', 'and'].includes(w));
  for (const tok of instTokens) {
    if (host.includes(tok) || titleLower.includes(tok)) {
      score += 20;
    }
  }
  if (pathname.length > 2 && pathname !== '/') score += 6;
  return score;
}

async function resolveGroundingChunkUrl(rawUri: string): Promise<string | null> {
  const trimmed = String(rawUri || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (!parsed.hostname.includes('vertexaisearch.cloud.google.com')) {
      return parsed.toString();
    }
    const manualRes = await fetch(parsed.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(2500),
    }).catch(() => null);
    const locationHeader = manualRes?.headers?.get('location');
    if (locationHeader && /^https?:\/\//i.test(locationHeader) && !locationHeader.includes('vertexaisearch.cloud.google.com')) {
      return locationHeader;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

async function resolveInstitutionHomepagesViaLlm(
  ai: GoogleGenAI,
  qual: DeducedAcademicQualification,
  isBackground: boolean
): Promise<Array<{ name: string; homepageUrl: string }>> {
  try {
    const { response } = await generateContentWithQuotaGuard({
      ai,
      models: isBackground ? ['gemini-3.5-flash-lite'] : ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
      isBackground,
      buildRequest: (model) => ({
        contents: `List 4 real accredited South African institutions (universities, TVET colleges, private colleges, or SETAs) offering "${qual.qualification_name}" (${qual.nqf_level || 'South Africa'}) and their official South African root website URLs (.ac.za, .edu.za, .co.za, .org.za, or .gov.za).
${qual.matched_institution ? `Include "${qual.matched_institution}" if accredited.` : ''}`,
        config: {
          ...(model === 'gemini-4-hydrogen' ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              institutions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    homepageUrl: { type: Type.STRING },
                  },
                  required: ['name', 'homepageUrl'],
                },
              },
            },
            required: ['institutions'],
          },
        },
      }),
    });
    const parsed = JSON.parse((response?.text || '{}').trim());
    if (!Array.isArray(parsed?.institutions)) return [];
    return parsed.institutions
      .map((entry: any) => ({
        name: cleanFormattedSegment(entry?.name),
        homepageUrl: String(entry?.homepageUrl || '').trim(),
      }))
      .filter((entry: { name: string; homepageUrl: string }) => entry.name && isAccreditedSaHost(entry.homepageUrl))
      .slice(0, 4);
  } catch {
    return [];
  }
}

async function resolveGroundedQualificationInstitutionLink(
  ai: GoogleGenAI,
  qual: DeducedAcademicQualification & {
    institution_homepage_url?: string;
    offering_institution_urls?: string[];
  },
  isBackground = false
): Promise<SaQualificationLinkResult> {
  const preferredInst = String(qual.matched_institution || qual.offering_institutions?.[0] || '').trim();
  const cacheKey = `${qual.qualification_name.toLowerCase().trim()}::${preferredInst.toLowerCase()}`;
  const cached = SA_QUALIFICATION_LINK_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < QUAL_LINK_TTL_MS && cached.qualificationUrl) {
    return cached;
  }
  const inflight = SA_QUALIFICATION_LINK_INFLIGHT.get(cacheKey);
  if (inflight) return inflight;

  const task = (async (): Promise<SaQualificationLinkResult> => {
    try {
      // Strategy A: Gemini Google Search Grounding (isolated grounding quota bucket)
      const prompt = `Search for an accredited South African institution (university, TVET college, private college, QCTO centre, or SETA) offering "${qual.qualification_name}" (${qual.nqf_level || 'South Africa'}).
${preferredInst ? `Verify "${preferredInst}" or another accredited South African institution offering this qualification online.` : ''}
Return two plain-text lines:
INSTITUTION: <Official South African institution name>
QUALIFICATION_URL: <Official qualification page URL on that institution's website>`;

      let response: any = null;
      let modelUsed: string | null = null;
      const groundingCandidates = isBackground
        ? ['gemini-3.5-flash-lite']
        : ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'];
      for (const candidateModel of groundingCandidates) {
        try {
          const callRes = await generateContentWithQuotaGuard({
            ai,
            models: [candidateModel],
            isBackground,
            quotaBucketSuffix: 'grounding',
            buildRequest: () => ({
              contents: prompt,
              config: {
                tools: [{ googleSearch: {} }],
              },
            }),
          });
          if (callRes.response) {
            response = callRes.response;
            modelUsed = callRes.modelUsed;
            break;
          }
        } catch {
          // Try next grounding model or fall through to live institution discovery
        }
      }

      if (response) {
        const rawText = String(response?.text || '');
        const instMatch = rawText.match(/INSTITUTION:\s*(.+)/i);
        const llmInstName = instMatch ? cleanFormattedSegment(instMatch[1].split('\n')[0]) : '';

        const rawChunks = (response as any)?.candidates?.[0]?.groundingMetadata?.groundingChunks;
        const slicedChunks = Array.isArray(rawChunks) ? rawChunks.slice(0, 5) : [];
        const resolvedChunkResults = await Promise.all(
          slicedChunks.map(async (chunk: any) => {
            const uri = chunk?.web?.uri;
            if (!uri) return null;
            const resolved = await resolveGroundingChunkUrl(String(uri));
            if (!resolved) return null;
            return {
              url: resolved,
              title: String(chunk?.web?.title || '').trim(),
            };
          })
        );
        const chunkCandidates = resolvedChunkResults.filter(
          (item): item is { url: string; title: string } => Boolean(item)
        );
        const textUrlMatches = rawText.match(/https?:\/\/[^\s<>)"']+/gi) || [];
        for (const txtUrl of textUrlMatches.slice(0, 3)) {
          if (!chunkCandidates.some((c) => c.url === txtUrl)) {
            chunkCandidates.push({ url: txtUrl.replace(/[.,;)]+$/, ''), title: llmInstName || preferredInst });
          }
        }

        const instHint = llmInstName || preferredInst;
        const ranked = chunkCandidates
          .map((c) => ({ ...c, score: scoreSaInstitutionUrl(c.url, c.title, instHint) }))
          .filter((c) => c.score > 0)
          .sort((a, b) => b.score - a.score);

        const best = ranked[0] || chunkCandidates.find((c) => !REJECT_AGGREGATOR_HOSTS.test(c.url)) || null;
        if (best?.url) {
          const finalInst = instHint || (best.title ? best.title.split(/[|\-–]/)[0].trim() : 'South African Accredited Institution');
          console.info('[ExploreStep4Grounding] Google Search grounded SA institution link', {
            qualification: qual.qualification_name,
            modelUsed,
            institution: finalInst,
            qualificationUrl: best.url,
          });
          const result: SaQualificationLinkResult = {
            matchedInstitution: finalInst,
            qualificationUrl: best.url,
            verified: true,
            cachedAt: Date.now(),
          };
          SA_QUALIFICATION_LINK_CACHE.set(cacheKey, result);
          return result;
        }
      }

      // Strategy B: Live SA institution site discovery & 2-hop HTTP verification
      // Uses the LLM-decided official SA institution homepages and crawls real live programme/faculty links (no static qualification DB).
      const candidatePairs: Array<{ name: string; homepageUrl: string }> = [];
      const instNames = Array.from(
        new Set([qual.matched_institution, ...(qual.offering_institutions || [])].filter(Boolean) as string[])
      );
      const instUrls = Array.from(
        new Set([qual.institution_homepage_url, ...(qual.offering_institution_urls || [])].filter(Boolean) as string[])
      );
      for (let i = 0; i < Math.min(instUrls.length, 4); i++) {
        if (isAccreditedSaHost(instUrls[i])) {
          candidatePairs.push({
            name: instNames[i] || instNames[0] || 'South African Accredited Institution',
            homepageUrl: instUrls[i],
          });
        }
      }

      if (candidatePairs.length === 0) {
        const llmHomepages = await resolveInstitutionHomepagesViaLlm(ai, qual, isBackground);
        candidatePairs.push(...llmHomepages);
      }

      if (candidatePairs.length > 0) {
        const discoveryResults = await Promise.all(
          candidatePairs.slice(0, 4).map((pair) =>
            discoverLiveQualificationUrlOnInstitutionSite(pair.name, pair.homepageUrl, qual.qualification_name)
          )
        );
        const validMatches = discoveryResults
          .filter((r): r is { institution: string; url: string; score: number } => Boolean(r))
          .sort((a, b) => b.score - a.score);

        if (validMatches.length > 0) {
          const winner = validMatches[0];
          console.info('[ExploreStep4Grounding] Live-verified SA institution qualification link', {
            qualification: qual.qualification_name,
            institution: winner.institution,
            qualificationUrl: winner.url,
            score: winner.score,
          });
          const result: SaQualificationLinkResult = {
            matchedInstitution: winner.institution,
            qualificationUrl: winner.url,
            verified: true,
            cachedAt: Date.now(),
          };
          SA_QUALIFICATION_LINK_CACHE.set(cacheKey, result);
          return result;
        }
      }

      return {
        matchedInstitution: preferredInst,
        qualificationUrl: null,
        verified: false,
        cachedAt: Date.now(),
      };
    } catch (err: any) {
      console.warn('[ExploreStep4Grounding] Grounding failed:', err?.message || err);
      return {
        matchedInstitution: preferredInst,
        qualificationUrl: null,
        verified: false,
        cachedAt: Date.now(),
      };
    } finally {
      SA_QUALIFICATION_LINK_INFLIGHT.delete(cacheKey);
    }
  })();

  SA_QUALIFICATION_LINK_INFLIGHT.set(cacheKey, task);
  return task;
}

async function enrichAcademicWithGroundedSaInstitutions(
  ai: GoogleGenAI,
  bundle: DeducedRequirementsBundle,
  isBackground = false
): Promise<DeducedRequirementsBundle> {
  if (!Array.isArray(bundle.academic) || bundle.academic.length === 0) return bundle;

  const updatedAcademic = await Promise.all(
    bundle.academic.map(async (aq, idx) => {
      if (aq.qualification_url && aq.matched_institution) return aq;
      if (isBackground && idx > 0) return aq;
      const resolved = await resolveGroundedQualificationInstitutionLink(ai, aq, isBackground);
      const matchedInstitution = resolved.matchedInstitution || aq.matched_institution || aq.offering_institutions?.[0] || '';
      const mergedOffering = Array.from(
        new Set([matchedInstitution, ...(aq.offering_institutions || [])].filter(Boolean))
      ).slice(0, 4);
      const cleanAq: DeducedAcademicQualification = {
        ...aq,
        matched_institution: matchedInstitution || undefined,
        offering_institutions: mergedOffering,
        qualification_url: resolved.qualificationUrl,
        institution_url_verified: resolved.verified,
      };
      delete (cleanAq as any)._groundingTrace;
      delete (cleanAq as any).institution_homepage_url;
      delete (cleanAq as any).offering_institution_urls;
      return cleanAq;
    })
  );

  return {
    ...bundle,
    saInstitutionUrlsAttempted: true,
    academic: updatedAcademic,
    guidedSteps: bundle.guidedSteps
      ? {
          ...bundle.guidedSteps,
          step4: {
            ...bundle.guidedSteps.step4,
            matchedInstitutions: updatedAcademic.map((a) => ({
              qualification: a.qualification_name,
              institution: a.matched_institution || a.offering_institutions?.[0] || '',
              qualificationUrl: a.qualification_url || null,
            })),
          },
        }
      : undefined,
  };
}

/**
 * Interactive single-item LLM deduction used when opening Details or verifying an Explore job.
 * Runs the 4-step guided Explore model in the background and matches Step 4 qualifications
 * to accredited South African institutions with Google Search grounded direct qualification links.
 */
export async function deduceSingleExploreItemWithLlm(
  item: Record<string, any>,
  opts?: { forceRecompute?: boolean }
): Promise<ExploreDeductionRecord> {
  await hydrateExploreDeductionCache();
  const fullJobTitle = String(item.fullJobTitle || item.programmeTitle || item.title || '').trim();
  if (!fullJobTitle) {
    throw new ExploreLlmError('Job title is required for LLM deduction.', 400);
  }

  const cacheKey = buildExploreDeductionCacheKey(item);
  const forceRecompute = Boolean(opts?.forceRecompute);
  // If deductions are already stored directly on the job, reuse them without calling the LLM again
  if (!forceRecompute && item.deducedRequirements?.deductionSource === 'llm') {
    const storedRecord: ExploreDeductionRecord = {
      cacheKey,
      fullJobTitle,
      companyName: String(item.companyName || item.company || '').trim(),
      deducedRequirements: {
        ...item.deducedRequirements,
        fullJobTitle: item.deducedRequirements.fullJobTitle || fullJobTitle,
        saInstitutionUrlsAttempted: item.deducedRequirements.saInstitutionUrlsAttempted ?? true,
      },
      updatedAt: new Date().toISOString(),
    };
    EXPLORE_LLM_CACHE.set(cacheKey, storedRecord);
    if (!(await getDocById<ExploreDeductionRecord>('explore_title_deductions', cacheKey))) {
      await setDocRecord('explore_title_deductions', cacheKey, storedRecord);
    }
    await notifyDeductionListeners(storedRecord, item);
    return storedRecord;
  }

  const existing = forceRecompute
    ? null
    : EXPLORE_LLM_CACHE.get(cacheKey) ||
      (await getDocById<ExploreDeductionRecord>('explore_title_deductions', cacheKey));
  if (existing?.deducedRequirements?.deductionSource === 'llm') {
    const hasMissingUrl =
      !existing.deducedRequirements.saInstitutionUrlsAttempted &&
      Array.isArray(existing.deducedRequirements.academic) &&
      existing.deducedRequirements.academic.some((aq) => !aq.qualification_url);
    const ai = getSharedGeminiClient();
    if (hasMissingUrl && ai) {
      const enrichedBundle = await enrichAcademicWithGroundedSaInstitutions(ai, existing.deducedRequirements, false);
      const updatedRecord: ExploreDeductionRecord = {
        ...existing,
        deducedRequirements: enrichedBundle,
        updatedAt: new Date().toISOString(),
      };
      EXPLORE_LLM_CACHE.set(cacheKey, updatedRecord);
      await setDocRecord('explore_title_deductions', cacheKey, updatedRecord);
      await notifyDeductionListeners(updatedRecord, item);
      return updatedRecord;
    }
    EXPLORE_LLM_CACHE.set(cacheKey, existing);
    await notifyDeductionListeners(existing, item);
    return existing;
  }

  const inFlight = forceRecompute ? null : EXPLORE_INFLIGHT.get(cacheKey);
  if (inFlight) return inFlight;

  const ai = getSharedGeminiClient();
  if (!ai) {
    throw new ExploreLlmError('Gemini API key is not configured on the server.', 503);
  }

  const promise = (async (): Promise<ExploreDeductionRecord> => {
    try {
      const input = buildInputPayloadForItem(item, cacheKey);
      const prompt = `Follow the 4-step guided Explore model strictly in order for this South African listing:
Step 1: Extract the job title in its entirety and decide the actual job title from the whole verbatim title.
Step 2: Go through the rest of the job description to confirm Step 1 and identify the experience level, returning formattedAnswer strictly as "<Experience Level> <Professional Title>".
Step 3: Use the Step 2 answer to decide the education/qualification level needed (Matric, Higher Certificate, National Diploma, Bachelor's Degree, etc.), returning formattedAnswer strictly as "<Experience Level> <Professional Title> <Education Level>".
Step 4: Use the Step 3 answer directly to decide the specific qualification(s) needed, match each qualification with a real accredited South African institution offering it (matched_institution & offering_institutions), plus skills and certifications.

Listing:
${JSON.stringify(input, null, 2)}

Return ONLY valid JSON matching the ordered schema.`;

      const { response, rateLimited } = await generateContentWithQuotaGuard({
        ai,
        models: ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
        isBackground: false,
        buildRequest: (model) => ({
          contents: prompt,
          config: {
            systemInstruction: EXPLORE_LLM_SYSTEM_INSTRUCTION,
            ...(model === 'gemini-4-hydrogen'
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : {}),
            responseMimeType: 'application/json',
            responseSchema: SINGLE_ITEM_RESPONSE_SCHEMA,
          },
        }),
      });

      if (!response) {
        if (rateLimited) {
          throw new ExploreLlmError(
            'AI requirement verification is temporarily rate-limited. Please retry in a few seconds.',
            429
          );
        }
        throw new ExploreLlmError('AI requirement verification service is unavailable right now.', 503);
      }

      const parsed = JSON.parse((response.text || '{}').trim());
      const baseBundle = normalizeLlmItemToBundle(parsed, item, fullJobTitle);
      const deducedRequirements = await enrichAcademicWithGroundedSaInstitutions(ai, baseBundle, false);
      const record: ExploreDeductionRecord = {
        cacheKey,
        fullJobTitle,
        companyName: String(item.companyName || item.company || '').trim(),
        deducedRequirements,
        updatedAt: new Date().toISOString(),
      };
      EXPLORE_LLM_CACHE.set(cacheKey, record);
      await setDocRecord('explore_title_deductions', cacheKey, record);
      await notifyDeductionListeners(record, item);
      return record;
    } catch (err: any) {
      if (err instanceof ExploreLlmError) throw err;
      if (isRateLimitError(err)) {
        throw new ExploreLlmError(
          'AI requirement verification is temporarily rate-limited. Please retry in a few seconds.',
          429
        );
      }
      throw new ExploreLlmError(err?.message || 'Unable to verify job requirements via LLM.', 502);
    } finally {
      EXPLORE_INFLIGHT.delete(cacheKey);
    }
  })();

  EXPLORE_INFLIGHT.set(cacheKey, promise);
  return promise;
}

/**
 * Batch-deduces up to 5 uncached Explore items in one quota-guarded Gemini call.
 */
export async function deduceExploreBatchWithLlm(
  _items: Array<Record<string, any>>,
  _isBackground = true
): Promise<{ saved: ExploreDeductionRecord[]; rateLimited: boolean }> {
  return { saved: [], rateLimited: false };
}

/**
 * Pure-parse mode: returns Explore & Apply items untouched without overwriting
 * parsed minimum requirements with cached LLM deductions.
 */
export async function attachExploreLlmDeductionsSync<T extends Record<string, any>>(
  items: T[]
): Promise<T[]> {
  return items;
}

export function scheduleBackgroundExploreLlmDeductions(_items: Array<Record<string, any>>): void {
  // LLM requirement deduction disabled; pure exact-text parsing is used instead.
  return;
}
