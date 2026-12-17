import crypto from 'node:crypto';
import { ThinkingLevel, Type } from '@google/genai';
import {
  firestoreTriggerBus,
  getDocById,
  listDocs,
  setDocRecord,
  updateDocRecord,
  type FirestoreTriggerEvent,
} from '../db/firestoreStore.ts';
import {
  generateContentWithQuotaGuard,
  getSharedGeminiClient,
  isRateLimitError,
} from './geminiRateLimiter.ts';
import type { ResumeData } from '../../src/types/resume.ts';
import type { CandidateCard } from '../../src/types/recruit.ts';
import type {
  CompatibilityClassification,
  CompatibilityGapItem,
  EvidenceSkillMatch,
  JobVacancy,
  MandatoryRequirementCheck,
  MatchPathType,
  StructuredMatchReport,
  WeightedCategoryScores,
} from '../../src/types/vacancy.ts';
import {
  classifyCompatibilityScore,
  computeWeightedCompatibilityScore,
  deduplicateAndRankVacancies,
  extractIdealCandidateProfileFromVacancy,
  scoreCandidateForVacancy,
  scoreVacancyForResume,
  type MatchBreakdown,
} from '../../src/utils/matchingEngine.ts';
import { getEffectiveDeducedCandidateProfile } from '../../src/utils/cvMatchParameters.ts';
import {
  candidateCardToResumeData,
  checkSequentialHardGateFast,
  deduplicateIngestedVacancies,
  evaluateSequentialMatch,
  type SequentialMatchResult,
} from './backendMatchingEngine.ts';

export interface MatchAssessmentDoc {
  assessmentId: string;
  candidateUid?: string;
  employerUid?: string;
  vacancyId: string;
  candidateHash: string;
  vacancyHash: string;
  overallScore: number;
  classification: CompatibilityClassification;
  categoryScores: WeightedCategoryScores;
  matchPathType: MatchPathType;
  isCareerProgression: boolean;
  mandatoryOverrideFlag: boolean;
  mandatoryRequirements: MandatoryRequirementCheck[];
  structuredReport: StructuredMatchReport;
  engineSource: 'ai_verified' | 'deterministic';
  stale: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * Section 10 Fairness & Non-Discrimination:
 * Strips all protected / non-job-related attributes (age, idNumber, maritalStatus,
 * gender, race, religion, disability) before hashing, scoring, or sending to Gemini.
 */
export function sanitizeCandidateForMatching(resume: ResumeData): Record<string, unknown> {
  return {
    personalInfo: {
      // Only job-relevant mobility, location & target title
      title: resume.personalInfo?.title || '',
      drivingLicense: resume.personalInfo?.drivingLicense || '',
      suburb: resume.personalInfo?.suburb || '',
      city: resume.personalInfo?.city || '',
      areaCode: resume.personalInfo?.areaCode || '',
      location: resume.personalInfo?.location || '',
    },
    summary: resume.summary || '',
    education: (resume.education || []).map((e) => ({
      institution: e.institution || '',
      highestLevelObtained: e.highestLevelObtained || '',
      level: e.level || '',
      degree: e.degree || '',
      course: e.course || '',
      stream: e.stream || '',
      field: e.field || '',
      endorsement: e.endorsement || '',
      enrollmentStatus: e.enrollmentStatus || '',
      graduationDate: e.graduationDate || '',
      subjects: e.subjects || [],
      honors: e.honors || '',
    })),
    experience: (resume.experience || []).map((exp) => ({
      role: exp.role || '',
      company: exp.company || '',
      startDate: exp.startDate || '',
      endDate: exp.endDate || '',
      isCurrent: Boolean(exp.isCurrent),
      highlights: (exp.highlights || []).slice(0, 8),
    })),
    skills: {
      technical: resume.skills?.technical || [],
      tools: resume.skills?.tools || [],
      soft: resume.skills?.soft || [],
    },
    projects: (resume.projects || []).map((p) => ({
      title: p.title || '',
      role: p.role || '',
      description: p.description || '',
      technologies: p.technologies || [],
      highlights: (p.highlights || []).slice(0, 6),
    })),
    certificationsTools: resume.certificationsTools || [],
    certificationsWorkplace: resume.certificationsWorkplace || [],
    certificationsGeneral: resume.certificationsGeneral || [],
    certifications: resume.certifications || [],
    languages: (resume.languages || []).map((l) => ({
      language: l.language,
      proficiency: l.proficiency,
    })),
    aiDeducedProfile: getEffectiveDeducedCandidateProfile(resume),
    candidateProfile: getEffectiveDeducedCandidateProfile(resume),
  };
}

export function sanitizeVacancyForMatching(vacancy: JobVacancy): Record<string, unknown> {
  return {
    id: vacancy.id,
    title: vacancy.title || '',
    actualFunctionalRole: vacancy.actualFunctionalRole || '',
    company: vacancy.company || '',
    city: vacancy.city || '',
    province: vacancy.province || '',
    industry: vacancy.industry || '',
    workType: vacancy.workType || '',
    employmentType: vacancy.employmentType || '',
    jobLevel: vacancy.jobLevel || '',
    experienceRequired: vacancy.experienceRequired || '',
    educationRequired: vacancy.educationRequired || '',
    qualificationsUnclear: Boolean(vacancy.qualificationsUnclear),
    licenseRequired: vacancy.licenseRequired || '',
    skills: vacancy.skills || [],
    responsibilities: vacancy.responsibilities || [],
    requirements: vacancy.requirements || [],
    deducedRequirements: vacancy.deducedRequirements || null,
    idealCandidate: extractIdealCandidateProfileFromVacancy(vacancy),
    extractedParameters: vacancy.extractedParameters || null,
    description: (vacancy.description || '').slice(0, 2500),
  };
}

export function hashCandidateProfile(resume: ResumeData): string {
  const sanitized = sanitizeCandidateForMatching(resume);
  return crypto.createHash('sha1').update(JSON.stringify(sanitized)).digest('hex').slice(0, 20);
}

export function hashVacancyProfile(vacancy: JobVacancy): string {
  const sanitized = sanitizeVacancyForMatching(vacancy);
  return crypto
    .createHash('sha1')
    .update(JSON.stringify({ rubric: '55-15-10-5-10-5-v5', vacancy: sanitized }))
    .digest('hex')
    .slice(0, 20);
}

export function buildMatchAssessmentId(candidateHash: string, vacancyHash: string, vacancyId: string): string {
  const cleanVacId = String(vacancyId || 'vac').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
  return `match-${candidateHash}-${vacancyHash}-${cleanVacId}`.slice(0, 120);
}

export const STRUCTURED_MATCH_REPORT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    candidate_profile: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING },
        current_position: { type: Type.STRING },
        highest_qualification: { type: Type.STRING },
        relevant_experience_years: { type: Type.NUMBER, nullable: true },
      },
      required: ['name', 'current_position', 'highest_qualification', 'relevant_experience_years'],
    },
    vacancy: {
      type: Type.OBJECT,
      properties: {
        job_title: { type: Type.STRING },
        employer: { type: Type.STRING },
        industry: { type: Type.STRING },
      },
      required: ['job_title', 'employer', 'industry'],
    },
    compatibility: {
      type: Type.OBJECT,
      properties: {
        overall_score: { type: Type.INTEGER },
        classification: {
          type: Type.STRING,
          enum: ['Perfect match', 'Strong match', 'Confident match', 'Good Match', 'Potential match', 'Limited match', 'Low match'],
        },
        category_scores: {
          type: Type.OBJECT,
          properties: {
            qualifications: { type: Type.INTEGER },
            technical_skills: { type: Type.INTEGER },
            work_experience: { type: Type.INTEGER },
            responsibilities: { type: Type.INTEGER },
            industry_experience: { type: Type.INTEGER },
            soft_skills: { type: Type.INTEGER },
          },
          required: [
            'qualifications',
            'technical_skills',
            'work_experience',
            'responsibilities',
            'industry_experience',
            'soft_skills',
          ],
        },
      },
      required: ['overall_score', 'classification', 'category_scores'],
    },
    mandatory_requirements: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          requirement: { type: Type.STRING },
          category: { type: Type.STRING, enum: ['Mandatory', 'Important', 'Advantageous'] },
          status: {
            type: Type.STRING,
            enum: ['Met', 'Conditionally met', 'Not met', 'Not demonstrated in CV', 'Requires verification'],
          },
          evidence: { type: Type.STRING },
          note: { type: Type.STRING },
        },
        required: ['requirement', 'category', 'status'],
      },
    },
    matching_skills: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          requirement: { type: Type.STRING },
          evidence: { type: Type.STRING },
          relevance: { type: Type.STRING },
          match_type: { type: Type.STRING, enum: ['direct', 'transferable'] },
        },
        required: ['requirement', 'evidence', 'relevance', 'match_type'],
      },
    },
    transferable_skills: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          requirement: { type: Type.STRING },
          evidence: { type: Type.STRING },
          relevance: { type: Type.STRING },
          match_type: { type: Type.STRING, enum: ['direct', 'transferable'] },
        },
        required: ['requirement', 'evidence', 'relevance', 'match_type'],
      },
    },
    experience_gaps: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          requirement: { type: Type.STRING },
          cv_demonstrates: { type: Type.STRING },
          missing: { type: Type.STRING },
          resolvable_with_more_info: { type: Type.BOOLEAN },
        },
        required: ['requirement', 'cv_demonstrates', 'missing', 'resolvable_with_more_info'],
      },
    },
    qualification_gaps: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          requirement: { type: Type.STRING },
          cv_demonstrates: { type: Type.STRING },
          missing: { type: Type.STRING },
          resolvable_with_more_info: { type: Type.BOOLEAN },
        },
        required: ['requirement', 'cv_demonstrates', 'missing', 'resolvable_with_more_info'],
      },
    },
    strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
    recommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
    match_explanation: { type: Type.STRING },
    assessment_status: { type: Type.STRING },
    match_path_type: {
      type: Type.STRING,
      enum: ['direct', 'transferable', 'career_progression'],
    },
    career_progression_note: { type: Type.STRING },
  },
  required: [
    'candidate_profile',
    'vacancy',
    'compatibility',
    'mandatory_requirements',
    'matching_skills',
    'transferable_skills',
    'experience_gaps',
    'qualification_gaps',
    'strengths',
    'recommendations',
    'match_explanation',
    'assessment_status',
  ],
};

function clampCategoryScores(raw: any): WeightedCategoryScores {
  const c = (v: unknown) => Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
  return {
    qualifications: c(raw?.qualifications),
    technical_skills: c(raw?.technical_skills),
    work_experience: c(raw?.work_experience),
    responsibilities: c(raw?.responsibilities),
    industry_experience: c(raw?.industry_experience),
    soft_skills: c(raw?.soft_skills),
  };
}

export async function evaluateCandidateVacancyMatch(input: {
  resume: ResumeData;
  vacancy: JobVacancy;
  candidateUid?: string;
  employerUid?: string;
  useAi?: boolean;
  anonymizeCandidateName?: boolean;
}): Promise<{
  assessment: MatchAssessmentDoc;
  breakdown: MatchBreakdown;
  sequentialResult: SequentialMatchResult;
  fromCache: boolean;
}> {
  const { resume, vacancy, candidateUid, employerUid, useAi = true, anonymizeCandidateName = false } = input;
  const candidateHash = hashCandidateProfile(resume);
  const vacancyHash = hashVacancyProfile(vacancy);
  const assessmentId = buildMatchAssessmentId(candidateHash, vacancyHash, vacancy.id);

  // Strict Sequential Pipeline: Steps 0–3 MUST run and pass BEFORE any AI/soft-skill/embedding scoring
  const sequentialResult = await evaluateSequentialMatch({
    resume,
    vacancy,
    candidateUid,
    employerUid,
    useEmbeddings: useAi,
    persistAuditLog: true,
  });

  const existing = await getDocById<MatchAssessmentDoc>('match_assessments', assessmentId);
  const deterministicBase = scoreVacancyForResume(resume, vacancy);

  if (!sequentialResult.gatePassed) {
    const nowIso = new Date().toISOString();
    const zeroCategoryScores: WeightedCategoryScores = {
      qualifications: 0,
      technical_skills: 0,
      work_experience: 0,
      responsibilities: 0,
      industry_experience: 0,
      soft_skills: 0,
    };
    const gateNote = sequentialResult.failedGateReasons[0] || 'Mandatory qualification or clarity gate failed.';
    const gateReport: StructuredMatchReport = {
      ...deterministicBase.structuredReport,
      compatibility: {
        overall_score: 0,
        classification: 'Low match',
        category_scores: zeroCategoryScores,
      },
      match_explanation: gateNote,
      assessment_status: 'Filtered out by strict mandatory qualification gate (score = 0).',
    };
    const gateBreakdown: MatchBreakdown = {
      ...deterministicBase,
      score: 0,
      classification: 'Low match',
      categoryScores: zeroCategoryScores,
      isMatch: false,
      mandatoryOverrideFlag: true,
      matchExplanation: gateNote,
      assessmentStatus: gateReport.assessment_status,
      structuredReport: gateReport,
    };
    const excludedAssessment: MatchAssessmentDoc = {
      assessmentId,
      ...(candidateUid ? { candidateUid } : {}),
      ...(employerUid ? { employerUid } : {}),
      vacancyId: vacancy.id,
      candidateHash,
      vacancyHash,
      overallScore: 0,
      classification: 'Low match',
      categoryScores: zeroCategoryScores,
      matchPathType: 'direct',
      isCareerProgression: false,
      mandatoryOverrideFlag: true,
      mandatoryRequirements: deterministicBase.mandatoryRequirements,
      structuredReport: gateReport,
      engineSource: 'deterministic',
      stale: false,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    };
    await setDocRecord('match_assessments', assessmentId, excludedAssessment);
    return { assessment: excludedAssessment, breakdown: gateBreakdown, sequentialResult, fromCache: false };
  }

  if (
    existing &&
    !existing.stale &&
    existing.candidateHash === candidateHash &&
    existing.vacancyHash === vacancyHash
  ) {
    const hydratedReport = {
      ...existing.structuredReport,
      candidate_profile: {
        ...existing.structuredReport.candidate_profile,
        name: anonymizeCandidateName ? 'Candidate (Anonymized)' : resume.personalInfo?.fullName || existing.structuredReport.candidate_profile.name,
      },
    };
    const mergedBreakdown: MatchBreakdown = {
      ...deterministicBase,
      score: existing.overallScore,
      classification: existing.classification,
      categoryScores: existing.categoryScores,
      matchPathType: existing.matchPathType,
      isCareerProgression: existing.isCareerProgression,
      mandatoryOverrideFlag: existing.mandatoryOverrideFlag,
      mandatoryRequirements: existing.mandatoryRequirements,
      matchingSkillsDetailed: hydratedReport.matching_skills,
      transferableSkillsDetailed: hydratedReport.transferable_skills,
      experienceGapsDetailed: hydratedReport.experience_gaps,
      qualificationGapsDetailed: hydratedReport.qualification_gaps,
      strengths: hydratedReport.strengths,
      cvRecommendations: hydratedReport.recommendations,
      matchExplanation: hydratedReport.match_explanation,
      assessmentStatus: hydratedReport.assessment_status,
      structuredReport: hydratedReport,
    };
    return { assessment: existing, breakdown: mergedBreakdown, sequentialResult, fromCache: true };
  }

  let finalReport: StructuredMatchReport = {
    ...deterministicBase.structuredReport,
    candidate_profile: {
      ...deterministicBase.structuredReport.candidate_profile,
      name: anonymizeCandidateName ? 'Candidate (Anonymized)' : deterministicBase.structuredReport.candidate_profile.name,
    },
  };
  let matchPathType: MatchPathType = deterministicBase.matchPathType;
  let isCareerProgression = deterministicBase.isCareerProgression;
  let careerProgressionNote = deterministicBase.careerProgressionNote;
  let engineSource: 'ai_verified' | 'deterministic' = 'deterministic';

  const ai = useAi ? getSharedGeminiClient() : null;
  if (ai) {
    try {
      const sanitizedResume = sanitizeCandidateForMatching(resume);
      const sanitizedVacancy = sanitizeVacancyForMatching(vacancy);
      const prompt = `You are an Intelligent AI Recruitment and Job-Matching Engine evaluating a candidate CV against a job vacancy.

RULES:
1. Evaluate strictly on job-related qualifications, skills, experience, responsibilities, occupational licences, working languages, and work location. NEVER consider or mention age, ID number, marital status, gender, race, religion, or disability.
2. Score each of the 6 categories independently (0 to 100 whole integer based on demonstrated evidence):
   - qualifications (55% weight): Exact completed qualification match = 100 (55% out of 55%); relevant/related completed qualification = <= 81 (45% or less out of 55%); completed qualification not relevant = 27 (15% out of 55%); incomplete or missing qualification = 0.
   - technical_skills (15%)
   - work_experience (10%)
   - responsibilities (5%)
   - industry_experience (10%)
   - soft_skills (5%)
   Compute compatibility.overall_score = round(qualifications*0.55 + technical_skills*0.15 + work_experience*0.10 + responsibilities*0.05 + industry_experience*0.10 + soft_skills*0.05).
3. Classify compatibility (minimum 50% for a match): 95-100 "Perfect match", 90-94 "Strong match", 80-89 "Confident match", 70-79 "Good Match", 50-69 "Potential match", 35-49 "Limited match", <35 "Low match".
4. Assess mandatory requirements independently using ONLY statuses: "Met", "Conditionally met", "Not met", "Not demonstrated in CV", "Requires verification". For formal qualifications, ONLY write "Met" if qualifications match exactly; write "Conditionally met" if relevant qualification; write "Not met" if not relevant, not matched, or incomplete.
5. COMPLETED QUALIFICATIONS ONLY: Only count qualifications explicitly shown as completed on the CV; do NOT match incomplete, currently enrolled, in-progress, or pending qualifications.
6. Recognize semantic equivalents (e.g. staff supervision <-> team leadership, production monitoring <-> production control, equipment inspections <-> asset condition monitoring, workplace safety <-> OHS, stockpile management <-> inventory management, employee scheduling <-> workforce planning, performance monitoring <-> performance management, operational reporting <-> production reporting).
7. Calibrate responsibility depth: "assisted"/"supported" does NOT automatically earn full credit for "managed/supervised/led". Cite exact evidence vs missing ownership in experience_gaps.
8. Truthful CV recommendations only — NEVER suggest fabricating qualifications, licences, or experience.

Candidate CV (Sanitized):
${JSON.stringify(sanitizedResume)}

Vacancy:
${JSON.stringify(sanitizedVacancy)}

Return ONLY valid JSON matching the response schema.`;

      const { response } = await generateContentWithQuotaGuard({
        ai,
        models: ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
        isBackground: false,
        buildRequest: (model) => ({
          contents: prompt,
          config: {
            ...(model === 'gemini-4-hydrogen'
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : {}),
            responseMimeType: 'application/json',
            responseSchema: STRUCTURED_MATCH_REPORT_SCHEMA,
          },
        }),
      });

      if (response?.text) {
        const parsed = JSON.parse(response.text) as StructuredMatchReport & {
          match_path_type?: MatchPathType;
          career_progression_note?: string;
        };
        const rawCatScores = clampCategoryScores(parsed?.compatibility?.category_scores);
        const mandatoryList = Array.isArray(parsed.mandatory_requirements) && parsed.mandatory_requirements.length > 0
          ? parsed.mandatory_requirements
          : deterministicBase.mandatoryRequirements;
        const qualReq = mandatoryList.find((mr) =>
          mr?.category === 'Mandatory' &&
          /qualification|degree|diploma|certificate|matric|nqf|education|n[2-6]\b|ncv/i.test(String(mr?.requirement || ''))
        );
        let calibratedQual = rawCatScores.qualifications;
        if (qualReq?.status === 'Met') {
          calibratedQual = 100;
        } else if (qualReq?.status === 'Conditionally met') {
          calibratedQual = Math.min(calibratedQual, 81);
        } else if (qualReq?.status === 'Not met') {
          calibratedQual = deterministicBase.categoryScores.qualifications === 0 ? 0 : Math.min(calibratedQual, 27);
        }
        const catScores = { ...rawCatScores, qualifications: calibratedQual };
        const exactScore = computeWeightedCompatibilityScore(catScores);
        const classification = classifyCompatibilityScore(exactScore);

        finalReport = {
          candidate_profile: {
            name: anonymizeCandidateName
              ? 'Candidate (Anonymized)'
              : resume.personalInfo?.fullName || parsed?.candidate_profile?.name || 'Candidate',
            current_position:
              parsed?.candidate_profile?.current_position ||
              deterministicBase.structuredReport.candidate_profile.current_position,
            highest_qualification:
              parsed?.candidate_profile?.highest_qualification ||
              deterministicBase.structuredReport.candidate_profile.highest_qualification,
            relevant_experience_years:
              typeof parsed?.candidate_profile?.relevant_experience_years === 'number'
                ? parsed.candidate_profile.relevant_experience_years
                : deterministicBase.structuredReport.candidate_profile.relevant_experience_years,
          },
          vacancy: {
            job_title: vacancy.title || parsed?.vacancy?.job_title || '',
            employer: vacancy.company || parsed?.vacancy?.employer || '',
            industry: vacancy.industry || parsed?.vacancy?.industry || '',
          },
          compatibility: {
            overall_score: exactScore,
            classification,
            category_scores: catScores,
          },
          mandatory_requirements:
            Array.isArray(parsed.mandatory_requirements) && parsed.mandatory_requirements.length > 0
              ? parsed.mandatory_requirements
              : deterministicBase.mandatoryRequirements,
          matching_skills: Array.isArray(parsed.matching_skills)
            ? (parsed.matching_skills as EvidenceSkillMatch[])
            : deterministicBase.matchingSkillsDetailed,
          transferable_skills: Array.isArray(parsed.transferable_skills)
            ? (parsed.transferable_skills as EvidenceSkillMatch[])
            : deterministicBase.transferableSkillsDetailed,
          experience_gaps: Array.isArray(parsed.experience_gaps)
            ? (parsed.experience_gaps as CompatibilityGapItem[])
            : deterministicBase.experienceGapsDetailed,
          qualification_gaps: Array.isArray(parsed.qualification_gaps)
            ? (parsed.qualification_gaps as CompatibilityGapItem[])
            : deterministicBase.qualificationGapsDetailed,
          strengths:
            Array.isArray(parsed.strengths) && parsed.strengths.length > 0
              ? parsed.strengths
              : deterministicBase.strengths,
          recommendations:
            Array.isArray(parsed.recommendations) && parsed.recommendations.length > 0
              ? parsed.recommendations
              : deterministicBase.cvRecommendations,
          match_explanation: parsed.match_explanation || deterministicBase.matchExplanation,
          assessment_status: parsed.assessment_status || deterministicBase.assessmentStatus,
        };
        if (parsed.match_path_type) {
          matchPathType = parsed.match_path_type;
          isCareerProgression = parsed.match_path_type === 'career_progression';
        }
        if (parsed.career_progression_note) {
          careerProgressionNote = parsed.career_progression_note;
        }
        engineSource = 'ai_verified';
      }
    } catch (err: any) {
      if (!isRateLimitError(err)) {
        console.warn('[RecruitmentEngine] AI evaluation fallback to deterministic:', err?.message || err);
      }
    }
  }

  const mandatoryOverrideFlag = finalReport.mandatory_requirements.some(
    (m) => m.category === 'Mandatory' && m.status !== 'Met'
  );
  const hasHardMandatoryFailure = finalReport.mandatory_requirements.some(
    (m) => m.category === 'Mandatory' && m.status === 'Not met'
  );
  const gatedScore = hasHardMandatoryFailure ? 0 : finalReport.compatibility.overall_score;
  const gatedClassification = hasHardMandatoryFailure
    ? 'Low match'
    : finalReport.compatibility.classification;
  if (hasHardMandatoryFailure) {
    finalReport = {
      ...finalReport,
      compatibility: {
        ...finalReport.compatibility,
        overall_score: 0,
        classification: 'Low match',
      },
      assessment_status: 'Filtered out by mandatory qualification gate (score = 0).',
    };
  }
  const nowIso = new Date().toISOString();

  const assessmentDoc: MatchAssessmentDoc = {
    assessmentId,
    ...(candidateUid ? { candidateUid } : {}),
    ...(employerUid ? { employerUid } : {}),
    vacancyId: vacancy.id,
    candidateHash,
    vacancyHash,
    overallScore: gatedScore,
    classification: gatedClassification,
    categoryScores: finalReport.compatibility.category_scores,
    matchPathType,
    isCareerProgression,
    mandatoryOverrideFlag,
    mandatoryRequirements: finalReport.mandatory_requirements,
    structuredReport: finalReport,
    engineSource,
    stale: false,
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso,
  };

  await setDocRecord('match_assessments', assessmentId, assessmentDoc);

  const mergedBreakdown: MatchBreakdown = {
    ...deterministicBase,
    score: gatedScore,
    classification: gatedClassification,
    categoryScores: finalReport.compatibility.category_scores,
    isMatch: !hasHardMandatoryFailure && gatedScore >= 50,
    matchPathType,
    isCareerProgression,
    careerProgressionNote,
    mandatoryOverrideFlag,
    mandatoryRequirements: finalReport.mandatory_requirements,
    matchingSkillsDetailed: finalReport.matching_skills,
    transferableSkillsDetailed: finalReport.transferable_skills,
    experienceGapsDetailed: finalReport.experience_gaps,
    qualificationGapsDetailed: finalReport.qualification_gaps,
    strengths: finalReport.strengths,
    cvRecommendations: finalReport.recommendations,
    matchExplanation: finalReport.match_explanation,
    assessmentStatus: finalReport.assessment_status,
    structuredReport: finalReport,
  };

  return { assessment: assessmentDoc, breakdown: mergedBreakdown, sequentialResult, fromCache: false };
}

export function rankVacanciesForCandidate(input: {
  resume: ResumeData | undefined;
  vacancies: JobVacancy[];
  excludeExpired?: boolean;
  excludeUnavailable?: boolean;
  excludeUnclear?: boolean;
}) {
  const { unique, stats } = deduplicateIngestedVacancies(input.vacancies);
  const gatedVacancies = input.resume
    ? unique.filter((v) => checkSequentialHardGateFast(input.resume!, v).passed)
    : unique;

  const ranked = deduplicateAndRankVacancies(gatedVacancies, input.resume, {
    excludeExpired: input.excludeExpired !== false,
    excludeUnavailable: input.excludeUnavailable !== false,
    excludeUnclear: input.excludeUnclear !== false,
  });

  return {
    directAndTransferable: ranked.directAndTransferable
      .filter(({ breakdown }) => breakdown.isMatch && breakdown.score >= 50)
      .map(({ vacancy, breakdown }) => ({
        vacancyId: vacancy.id,
        title: vacancy.title,
        company: vacancy.company,
        city: vacancy.city,
        province: vacancy.province,
        industry: vacancy.industry,
        overallScore: breakdown.score,
        classification: breakdown.classification,
        categoryScores: breakdown.categoryScores,
        matchPathType: breakdown.matchPathType,
        mandatoryOverrideFlag: breakdown.mandatoryOverrideFlag,
        mandatoryRequirements: breakdown.mandatoryRequirements,
        structuredReport: breakdown.structuredReport,
        vacancy,
        breakdown,
      })),
    careerProgression: ranked.careerProgression
      .filter(({ breakdown }) => breakdown.isMatch && breakdown.score >= 50)
      .map(({ vacancy, breakdown }) => ({
        vacancyId: vacancy.id,
        title: vacancy.title,
        company: vacancy.company,
        city: vacancy.city,
        province: vacancy.province,
        industry: vacancy.industry,
        overallScore: breakdown.score,
        classification: breakdown.classification,
        categoryScores: breakdown.categoryScores,
        matchPathType: breakdown.matchPathType,
        careerProgressionNote: breakdown.careerProgressionNote,
        mandatoryOverrideFlag: breakdown.mandatoryOverrideFlag,
        mandatoryRequirements: breakdown.mandatoryRequirements,
        structuredReport: breakdown.structuredReport,
        vacancy,
        breakdown,
      })),
    excludedExpiredOrUnavailableCount: ranked.excludedExpiredOrUnavailableCount,
    excludedUnclearCount: ranked.excludedUnclearCount,
    deduplicatedCount: ranked.deduplicatedCount + stats.removedByUrl + stats.removedByTitleCompanyHash,
  };
}

export function rankCandidatesForVacancy(input: {
  vacancy: JobVacancy;
  candidates: CandidateCard[];
}) {
  const ranked = input.candidates
    .map((candidate) => {
      const candidateResume = candidateCardToResumeData(candidate);
      const gate = checkSequentialHardGateFast(candidateResume, input.vacancy);
      const breakdown = scoreCandidateForVacancy(candidate, input.vacancy);

      if (!gate.passed) {
        const zeroCats: WeightedCategoryScores = {
          qualifications: 0,
          technical_skills: 0,
          work_experience: 0,
          responsibilities: 0,
          industry_experience: 0,
          soft_skills: 0,
        };
        const gateReason = gate.failedReasons[0] || 'Mandatory qualification gate not met.';
        const gatedBreakdown: MatchBreakdown = {
          ...breakdown,
          score: 0,
          classification: 'Low match',
          categoryScores: zeroCats,
          isMatch: false,
          mandatoryOverrideFlag: true,
          matchExplanation: gateReason,
          assessmentStatus: 'Filtered out by strict mandatory qualification gate (score = 0).',
        };
        return {
          candidateId: candidate.id,
          candidateCode: candidate.candidateCode,
          role: candidate.role,
          province: candidate.province,
          experienceYears: candidate.experienceYears,
          highestQualification: candidate.highestQualification,
          gatePassed: false,
          skippedHybridScoring: true,
          failedGateReasons: gate.failedReasons,
          overallScore: 0,
          classification: 'Low match' as CompatibilityClassification,
          categoryScores: zeroCats,
          matchPathType: 'direct' as MatchPathType,
          isCareerProgression: false,
          mandatoryOverrideFlag: true,
          mandatoryRequirements: breakdown.mandatoryRequirements,
          matchingSkillsDetailed: [],
          transferableSkillsDetailed: [],
          experienceGapsDetailed: breakdown.experienceGapsDetailed,
          qualificationGapsDetailed: breakdown.qualificationGapsDetailed,
          matchExplanation: gateReason,
          assessmentStatus: 'Filtered out by strict mandatory qualification gate (score = 0).',
          humanOversightNotice: 'Advisory compatibility ranking only — employer human review and final hiring oversight required.',
          breakdown: gatedBreakdown,
        };
      }

      return {
        candidateId: candidate.id,
        candidateCode: candidate.candidateCode,
        role: candidate.role,
        province: candidate.province,
        experienceYears: candidate.experienceYears,
        highestQualification: candidate.highestQualification,
        gatePassed: true,
        skippedHybridScoring: false,
        failedGateReasons: [] as string[],
        overallScore: breakdown.score,
        classification: breakdown.classification,
        categoryScores: breakdown.categoryScores,
        matchPathType: breakdown.matchPathType,
        isCareerProgression: breakdown.isCareerProgression,
        mandatoryOverrideFlag: breakdown.mandatoryOverrideFlag,
        mandatoryRequirements: breakdown.mandatoryRequirements,
        matchingSkillsDetailed: breakdown.matchingSkillsDetailed,
        transferableSkillsDetailed: breakdown.transferableSkillsDetailed,
        experienceGapsDetailed: breakdown.experienceGapsDetailed,
        qualificationGapsDetailed: breakdown.qualificationGapsDetailed,
        matchExplanation: breakdown.matchExplanation,
        assessmentStatus: breakdown.assessmentStatus,
        humanOversightNotice: 'Advisory compatibility ranking only — employer human review and final hiring oversight required.',
        breakdown,
      };
    })
    .sort((a, b) => {
      if (a.gatePassed !== b.gatePassed) return a.gatePassed ? -1 : 1;
      const failA = a.mandatoryRequirements.some((m) => m.category === 'Mandatory' && m.status === 'Not met') ? 1 : 0;
      const failB = b.mandatoryRequirements.some((m) => m.category === 'Mandatory' && m.status === 'Not met') ? 1 : 0;
      if (failA !== failB) return failA - failB;
      return b.overallScore - a.overallScore;
    });

  return {
    vacancyId: input.vacancy.id,
    vacancyTitle: input.vacancy.title,
    humanOversightNotice: 'All compatibility scores are advisory; employers remain responsible for fair, human-led shortlisting and final selection.',
    rankedCandidates: ranked,
  };
}

let listenersRegistered = false;

async function markAssessmentsStaleForVacancy(vacancyId: string): Promise<void> {
  if (!vacancyId) return;
  const affected = await listDocs<MatchAssessmentDoc>(
    'match_assessments',
    (doc) => doc.vacancyId === vacancyId && !doc.stale
  );
  for (const doc of affected) {
    await updateDocRecord<MatchAssessmentDoc>('match_assessments', doc.assessmentId, {
      stale: true,
      updatedAt: new Date().toISOString(),
    });
  }
}

async function markAssessmentsStaleForCandidate(candidateUid: string): Promise<void> {
  if (!candidateUid) return;
  const affected = await listDocs<MatchAssessmentDoc>(
    'match_assessments',
    (doc) => doc.candidateUid === candidateUid && !doc.stale
  );
  for (const doc of affected) {
    await updateDocRecord<MatchAssessmentDoc>('match_assessments', doc.assessmentId, {
      stale: true,
      updatedAt: new Date().toISOString(),
    });
  }
}

export function startContinuousMatchingListeners(): void {
  if (listenersRegistered) return;
  listenersRegistered = true;

  const handleEvent = async (event: FirestoreTriggerEvent) => {
    try {
      if (event.collection === 'jobs') {
        const afterVac = event.after;
        if (!afterVac) return;
        const beforeHash = event.before ? hashVacancyProfile(event.before as unknown as JobVacancy) : null;
        const afterHash = hashVacancyProfile(afterVac as unknown as JobVacancy);
        if (beforeHash !== afterHash) {
          await markAssessmentsStaleForVacancy(event.docId);
        }
      } else if (event.collection === 'users') {
        const beforeResume = (event.before as any)?.savedProgress?.resume as ResumeData | undefined;
        const afterResume = (event.after as any)?.savedProgress?.resume as ResumeData | undefined;
        if (!afterResume) return;
        const beforeHash = beforeResume ? hashCandidateProfile(beforeResume) : null;
        const afterHash = hashCandidateProfile(afterResume);
        if (beforeHash !== afterHash) {
          await markAssessmentsStaleForCandidate(event.docId);
        }
      }
    } catch (err: any) {
      console.warn('[ContinuousMatchingListener] Sync warning:', err?.message || err);
    }
  };

  firestoreTriggerBus.on('onCreate', (evt: FirestoreTriggerEvent) => {
    void handleEvent(evt);
  });
  firestoreTriggerBus.on('onUpdate', (evt: FirestoreTriggerEvent) => {
    void handleEvent(evt);
  });
}
