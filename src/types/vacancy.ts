import type { DeducedCandidateProfile } from './resume';
import type { VacancyQualificationRequirements } from './qualification';

export * from './qualification';
export type UpskillCredentialType = 'Short Course' | 'Certificate' | 'Diploma' | 'Degree';

export interface SaOccupationalProfile {
  input_title: string;
  normalized_ofo_title: string;
  ofo_code: string;
  ofo_major_group: string;
  relevant_seta: string;
  alternative_sa_titles: string[];
  role_summary: string;
  nqf_level_range: string;
  education_and_qualifications: {
    minimum_entry_requirement: string;
    formal_qualifications: Array<{
      qualification_name: string;
      framework_body: 'SAQA' | 'QCTO' | 'DHET NATED' | 'CHE' | string;
      nqf_level: number;
    }>;
    learnerships_or_apprenticeships: string[];
  };
  certifications_and_registrations: {
    mandatory_statutory: string[];
    recommended_training_and_short_courses: string[];
  };
  competencies: {
    core_tasks_and_duties: string[];
    technical_and_hard_skills: string[];
    south_african_regulatory_knowledge: string[];
    soft_and_behavioral_skills: string[];
  };
  experience_guidelines: {
    entry_level: string;
    mid_level: string;
    senior_level: string;
  };
  confidence_note: string;
}

export interface VacancyExtractedParameters {
  ageRequirement: {
    minAge: number | null;
    maxAge: number | null;
    source: 'explicit' | 'ai_deduced';
    note?: string;
  };
  maritalStatusPreference: {
    preference: string | null;
    source: 'explicit' | 'ai_deduced';
  };
  driversLicenseRequired: {
    code: string | null;
    required: boolean;
    prdpRequired: boolean;
    source: 'explicit' | 'ai_deduced';
  };
  languagesRequired: {
    languages: Array<{ language: string; minProficiency?: string }>;
    source: 'explicit' | 'ai_deduced';
  };
  locationDetails: {
    suburb?: string;
    city: string;
    province: string;
    areaCode?: string;
    workType: string;
    source: 'explicit' | 'ai_deduced';
  };
  experienceParameters: {
    jobTitles: string[];
    minYears: number;
    maxYears?: number | null;
    seniorityLevel: string;
    source: 'explicit' | 'ai_deduced';
  };
  qualificationParameters: {
    institutionType: 'High School' | 'Tertiary' | 'University' | 'Post Graduate' | 'Any';
    minGradeLevel?: string;
    minNqfLevel: number;
    completionYearMin?: number | null;
    requiredSubjectsOrModules: string[];
    formalQualifications: string[];
    source: 'explicit' | 'ai_deduced';
  };
  skillsRequired: {
    hardAndTechnical: string[];
    softAndBehavioral: string[];
    toolsAndSoftware: string[];
    regulatoryKnowledge: string[];
    mandatoryCertifications: string[];
    source: 'explicit' | 'ai_deduced';
  };
  ofoProfile?: SaOccupationalProfile;
}

export type CompatibilityClassification =
  | 'Perfect match'
  | 'Strong match'
  | 'Confident match'
  | 'Good Match'
  | 'Potential match'
  | 'Limited match'
  | 'Low match';

export type RequirementImportance = 'Mandatory' | 'Important' | 'Advantageous';

export type MandatoryRequirementStatus =
  | 'Met'
  | 'Conditionally met'
  | 'Not met'
  | 'Not demonstrated in CV'
  | 'Requires verification';

export type MatchPathType = 'direct' | 'transferable' | 'career_progression';

export interface ClassifiedVacancyRequirement {
  text: string;
  importance: RequirementImportance;
  category: 'qualification' | 'licence_registration' | 'technical_skill' | 'responsibility' | 'experience' | 'soft_skill';
}

export interface MandatoryRequirementCheck {
  requirement: string;
  category: RequirementImportance;
  status: MandatoryRequirementStatus;
  evidence?: string;
  note?: string;
}

export interface EvidenceSkillMatch {
  requirement: string;
  evidence: string;
  relevance: string;
  match_type: 'direct' | 'transferable';
}

export interface CompatibilityGapItem {
  requirement: string;
  cv_demonstrates: string;
  missing: string;
  resolvable_with_more_info: boolean;
}

export interface WeightedCategoryScores {
  qualifications: number; // 0 - 100 (weight 55%)
  technical_skills: number; // 0 - 100 (weight 15%)
  work_experience: number; // 0 - 100 (weight 10%)
  responsibilities: number; // 0 - 100 (weight 5%)
  industry_experience: number; // 0 - 100 (weight 10%)
  soft_skills: number; // 0 - 100 (weight 5%)
}

export interface StructuredMatchReport {
  candidate_profile: {
    name: string;
    current_position: string;
    highest_qualification: string;
    relevant_experience_years: number | null;
  };
  vacancy: {
    job_title: string;
    employer: string;
    industry: string;
  };
  compatibility: {
    overall_score: number;
    classification: CompatibilityClassification;
    category_scores: WeightedCategoryScores;
  };
  mandatory_requirements: MandatoryRequirementCheck[];
  matching_skills: EvidenceSkillMatch[];
  transferable_skills: EvidenceSkillMatch[];
  experience_gaps: CompatibilityGapItem[];
  qualification_gaps: CompatibilityGapItem[];
  strengths: string[];
  recommendations: string[];
  match_explanation: string;
  assessment_status: string;
}

export interface HybridMatchBreakdown {
  hybridScore: number; // 0 - 100
  requiredSkillsScore: number; // 0 - 100 (weight 50%)
  niceToHaveSkillsScore: number; // 0 - 100 (weight 15%)
  experienceScore: number; // 0 - 100 (weight 15%)
  titleScore: number; // 0 - 100 (weight 10%)
  locationScore: number; // 0 - 100 (weight 10%)
  matchedRequiredSkills: string[];
  missingRequiredSkills: string[];
  matchedNiceToHaveSkills: string[];
  missingNiceToHaveSkills: string[];
  experienceMatchNote: string;
  locationMatchNote: string;
  titleMatchNote: string;
  improvementTip: string;
}

export interface ApplicantMatchDistribution {
  totalApplicants: number;
  avgScore: number;
  topScore?: number;
}

export type VacancyRequirementType = 'qualification' | 'experience' | 'skill' | 'licence' | 'other';
export type VacancyRequirementPriority = 'must_have' | 'nice_to_have';
export type VacancyRequirementSource = 'stated' | 'inferred';

export interface VacancyRequirementItem {
  text: string;
  type: VacancyRequirementType;
  priority: VacancyRequirementPriority;
  source: VacancyRequirementSource;
  evidence: string | null;
}

export interface VacancyAnalysis {
  job_title: string;
  seniority: string;
  employer: string;
  location: string;
  closing_date: string | null;
  requirements: VacancyRequirementItem[];
  analyzedAt: string;
  textHash: string;
  modelUsed: string;
}

export type RequirementMatchStatus = 'met' | 'not_met' | 'unclear';

export interface VacancyRequirementEvaluation {
  requirementIndex: number;
  text: string;
  type: VacancyRequirementType;
  priority: VacancyRequirementPriority;
  source: VacancyRequirementSource;
  vacancyEvidence: string | null;
  status: RequirementMatchStatus;
  cvEvidence: string | null;
}

export type CandidateQualificationTier = 'Qualified' | 'Possibly qualified' | 'Not yet qualified';

export interface VacancyPipelineMatchResult {
  tier: CandidateQualificationTier;
  shareMet: number;
  sharePercentage: number;
  metCount: number;
  totalCount: number;
  statedMustHaveMetCount: number;
  statedMustHaveUnclearCount: number;
  statedMustHaveNotMetCount: number;
  statedMustHaveTotal: number;
  evaluations: VacancyRequirementEvaluation[];
  missingRequirements: Array<{
    text: string;
    type: VacancyRequirementType;
    priority: VacancyRequirementPriority;
    source: VacancyRequirementSource;
    status: 'not_met' | 'unclear';
    cvEvidence: string | null;
  }>;
  qualificationGateHalted?: boolean;
  qualificationGateReason?: string;
  cvHash: string;
  analysisHash: string;
  evaluatedAt: string;
}

export interface JobVacancy {
  id: string;
  title: string;
  company: string;
  recruiterName: string;
  recruiterRole: string;
  recruiterEmail: string;
  city: string;
  province: string;
  industry: string;
  workType: 'Hybrid' | 'On-site' | 'Remote';
  employmentType:
    | 'Full-time'
    | 'Contract'
    | 'Permanent'
    | 'Sessional'
    | 'Temporary'
    | 'Fixed-term'
    | 'Part-time'
    | 'Learnership / Internship'
    | 'Not specified';
  jobLevel?: string;
  referenceNumber?: string;
  department?: string;
  institution?: string;
  directorate?: string;
  numberOfPosts?: string | number;
  advantageousRequirements?: string[];
  notes?: string[];
  enquiries?: string;
  contradictions?: string[];
  salaryRange: string;
  experienceRequired: string;
  educationRequired: string;
  minimumQualification?: string;
  licenseRequired?: string;
  skills: string[];
  requiredSkills?: string[];
  niceToHaveSkills?: string[];
  applicantMatchDistribution?: ApplicantMatchDistribution;
  description: string;
  responsibilities: string[];
  requirements: string[];
  postedDate: string;
  closingDate?: string;
  urgentHire?: boolean;
  applicationUrl?: string;
  sourceUrl?: string;
  originalText?: string;
  originalTextSource?: 'source_url' | 'listing_page' | 'table_row';
  sourceScrapedAt?: string;
  analysis?: VacancyAnalysis;
  pipelineMatch?: VacancyPipelineMatchResult;
  sourceName?: string;
  isExternal?: boolean;
  isSouthAfrican?: boolean;
  qualificationsUnclear?: boolean;
  actualFunctionalRole?: string;
  roleTwistDetected?: boolean;
  salaryVerificationStatus?: 'Verified' | 'Estimated';
  showSalaryOnListing?: boolean;
  verifiedSalaryDisplay?: string | null;
  salaryFilterMonthlyZar?: number;
  salaryFilterBadgeLabel?: 'Verified' | 'Estimated';
  classifiedRequirements?: ClassifiedVacancyRequirement[];
  deducedRequirements?: {
    fullJobTitle?: string;
    minimumQualification?: string;
    alternativePhrasings?: string[];
    titleImpliedRole?: string;
    deductionConfirmationStatus?:
      | 'Confirmed by Job Details'
      | 'Refined Using Job Details'
      | 'Title-Led (Limited Body Detail)';
    weighingRationale?: string;
    matchConfidence?: 'high' | 'medium' | 'low';
    confidenceScore?: number;
    deductionSource?: 'llm' | 'deterministic';
    saInstitutionUrlsAttempted?: boolean;
    guidedSteps?: {
      step1: {
        verbatimTitle: string;
        actualJobTitle: string;
        alternativePhrasings: string[];
        rationale: string;
      };
      step2: {
        confirmedProfessionalTitle: string;
        confirmationStatus:
          | 'Confirmed by Job Details'
          | 'Refined Using Job Details'
          | 'Title-Led (Limited Body Detail)';
        experienceLevelTag: string;
        experienceLevelDetail: string;
        formattedAnswer: string;
        rationale: string;
      };
      step3: {
        educationLevel: string;
        nqfLevel: string;
        formattedAnswer: string;
        rationale: string;
      };
      step4: {
        decidedQualifications: string[];
        rationale: string;
        matchedInstitutions?: Array<{
          qualification: string;
          institution: string;
          qualificationUrl: string | null;
        }>;
      };
    };
    academic: Array<{
      qualification_name: string;
      concise_label?: string;
      nqf_level: string;
      priority: 'Essential' | 'Advantageous';
      confidence: 'high' | 'medium' | 'low';
      deduction_rationale: string;
      offering_institutions?: string[];
      matched_institution?: string;
      qualification_url?: string | null;
      institution_url_verified?: boolean;
      covers_combined_requirements?: boolean;
      alternative_pathway?: string;
    }>;
    professionalRegistrations: string[];
    experienceLevel: string;
    domainCompetencies: string[];
    aptitudes?: string[];
    certificationsAndTraining?: string[];
    skillsRequired?: string[];
    structuredSections?: VacancyStructuredSections;
  };
  structuredSections?: VacancyStructuredSections;
  qualificationRequirements?: VacancyQualificationRequirements;
  extractedParameters?: VacancyExtractedParameters;
  matchBreakdown?: {
    score: number;
    classification?: CompatibilityClassification;
    categoryScores?: WeightedCategoryScores;
    applyFourSections?: ApplyFourSectionScoreBreakdown;
    matchedQualification?: string;
    matchedSkills?: string[];
    matchedStrengths?: string[];
    matchedAptitudes?: string[];
    matchedCertifications?: string[];
    deducedCandidateProfile?: DeducedCandidateProfile;
    isMatch?: boolean;
    qualificationsUnclear?: boolean;
    matchAccuracy?: 'accurate' | 'inaccurate';
    matchPathType?: MatchPathType;
    isCareerProgression?: boolean;
    careerProgressionNote?: string;
    mandatoryOverrideFlag?: boolean;
    mandatoryRequirements?: MandatoryRequirementCheck[];
    matchingSkillsDetailed?: EvidenceSkillMatch[];
    transferableSkillsDetailed?: EvidenceSkillMatch[];
    experienceGapsDetailed?: CompatibilityGapItem[];
    qualificationGapsDetailed?: CompatibilityGapItem[];
    strengths?: string[];
    cvRecommendations?: string[];
    matchExplanation?: string;
    assessmentStatus?: string;
    qualificationGateHalted?: boolean;
    qualificationGateReason?: string;
    structuredReport?: StructuredMatchReport;
    subScores?: {
      qualificationScore: number;
      qualificationBase?: number;
      qualificationExpBonus?: number;
      qualificationSkillsBonus?: number;
      experienceScore: number;
      experienceTitleScore?: number;
      experienceYearsScore?: number;
      certificationsTrainingScore: number;
      skillsScore: number;
      extraPointsScore: number;
      extraMatric?: number;
      extraOtherParams?: number;
      extraSummaryKeywords?: number;
    };
    parameterScores?: Record<string, number>;
    matchedCriteria?: string[];
    transferableEquivalents?: string[];
    missingCriticalGaps?: string[];
    hybridBreakdown?: HybridMatchBreakdown;
  };
  upskillPlan?: {
    currentScore: number;
    projectedScore: number;
    potentialGain: number;
    effortLevel: 1 | 2 | 3 | 4 | 5;
    effortRankScore: number;
    effortLabel: UpskillCredentialType | 'CV Ready';
    neededCredentials: UpskillCredentialType[];
    primaryCredentialType: UpskillCredentialType | null;
    summaryHint: string;
    courses: Array<{
      title: string;
      providerOrBody: string;
      duration: string;
      effortLevel: 1 | 2 | 3 | 4 | 5;
      credentialType: UpskillCredentialType;
      targetGap: string;
      estimatedBoost: number;
      courseUrl?: string | null;
      saqaId?: string | null;
      institutionType?: string;
      nqfLevel?: string;
      recommendationRole?: 'Primary Comprehensive' | 'Alternative / Combination';
      offeringInstitutions?: string[];
    }>;
  };
}

export type QualificationTierKey =
  | 'high_school'
  | 'tertiary'
  | 'diploma'
  | 'degree'
  | 'postgraduate'
  | 'honours'
  | 'masters'
  | 'doctorate';

export interface PrerequisiteQualificationComparisonSubLayer {
  levelMet: boolean;
  vacancyQualification: string;
  candidateQualification: string | null;
  matchType: 'exact' | 'relevant' | 'general' | 'mismatch' | 'level_not_met';
  passed: boolean;
  reason: string;
}

export interface PrerequisiteQualificationTier {
  key: QualificationTierKey;
  label: string;
  order: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  stated: boolean;
  requirementText: string | null;
  additionalClauses?: string[];
  displayBullets?: string[];
  requiredOptionGroups?: string[][];
  acceptedEquivalents?: string[];
  fieldKeywords?: string[];
  status?: 'auto_met' | 'met' | 'not_met';
  matchedEvidence?: string;
  equivalentApplied?: string;
  qualificationComparison?: PrerequisiteQualificationComparisonSubLayer;
}

export interface VacancyStructuredSections {
  prerequisites: {
    qualificationLevels: PrerequisiteQualificationTier[];
    isolatedQualifications?: string[];
    mandatoryRequirements: string[];
    registrationsAndLicences: string[];
    formalComplianceItems: string[];
    mandatoryExperienceSummary?: string | null;
    summary: string;
    stated: boolean;
  };
  roleSpecificCompetencies: {
    items: string[];
    stated: boolean;
  };
  relevantExperience: {
    summary: string;
    minYears: number | null;
    roles: string[];
    trackRecord: string[];
    stated: boolean;
  };
  cultureAddAndValues: {
    items: string[];
    stated: boolean;
  };
  advantageousItems?: string[];
}

export interface MandatoryPrerequisiteCheckItem {
  requirement: string;
  met: boolean;
  evidence?: string;
}

export type VacancyProfileComparisonBucketKey =
  | 'qualifications'
  | 'licenses'
  | 'registrations'
  | 'experience'
  | 'otherAdvantages';

export interface VacancyProfileComparisonBucket {
  key: VacancyProfileComparisonBucketKey;
  title: string;
  weight: number;
  requiredItems: string[];
  candidateItems: string[];
  matchedCount: number;
  totalCount: number;
  earnedPct: number;
  scoreLabel: string;
  isInferredQualification?: boolean;
  inferredFinePrint?: string;
}

export interface VacancyProfileComparisonResult {
  buckets: VacancyProfileComparisonBucket[];
  rawTotalScore: number;
  totalScore: number;
  prerequisitesPassed: boolean;
  tooltipSummary: string;
  bucketScores: Record<VacancyProfileComparisonBucketKey, number>;
}

export interface ApplyFourSectionScoreBreakdown {
  formalQualificationsCompliance: {
    score: number;
    maxScore: 30;
    autoAwarded: boolean;
    reason: string;
  };
  roleSpecificCompetencies: {
    score: number;
    maxScore: 30;
    autoAwarded: boolean;
    matchedItems: string[];
    reason: string;
  };
  relevantExperienceTrackRecord: {
    score: number;
    maxScore: 25;
    autoAwarded: boolean;
    reason: string;
  };
  cultureAddValues: {
    score: number;
    maxScore: 15;
    autoAwarded: boolean;
    matchedItems: string[];
    reason: string;
  };
  prerequisiteCascade: PrerequisiteQualificationTier[];
  mandatoryRequirementChecks?: MandatoryPrerequisiteCheckItem[];
  prerequisitesPassed: boolean;
  failedPrerequisiteReason?: string;
  totalScore: number;
  vacancyProfileComparison?: VacancyProfileComparisonResult;
}

export interface MatchFilterOverrides {
  roleTitle: string;
  educationLevel: string;
  educationField: string;
  skills: string[];
  certifications?: string[];
  aptitudes?: string[];
  experienceYears: string;
  experienceSeniority?: string;
}
