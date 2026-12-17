export type SubFramework = 'HEQSF' | 'OQSF' | 'GFETQSF' | 'LEGACY';

export type QualificationStatus = 'active' | 'inactive';

export type QualificationResolutionMethod = 'deterministic' | 'hybrid_llm' | 'fallback_llm';

export type ResolvedQualificationMatchType = 'exact' | 'alias' | 'semantic_llm';

export interface QualificationReferenceRecord {
  saqaId: string;
  docId?: string;
  title: string;
  normalizedTitle: string;
  qualificationType: string;
  nqfLevel: number;
  subFramework: SubFramework;
  fieldOfLearning: string;
  ofoCodes: string[];
  searchTokens: string[];
  aliases: string[];
  jobTitles?: string[];
  sourceUrl: string;
  status: QualificationStatus;
  lastScrapedAt: string;
  contentHash?: string;
  updatedAt?: string;
}

export interface QualificationScrapeRun {
  runId: string;
  startedAt: string;
  completedAt: string | null;
  sourceLinksProcessed: number;
  sourceUrls?: string[];
  recordsAdded: number;
  recordsUpdated: number;
  recordsDeactivated: number;
  errors: string[];
  status: 'running' | 'completed' | 'completed_with_errors' | 'failed';
  triggeredBy?: string;
  updatedAt?: string;
}

export interface ResolvedVacancyQualification {
  saqaId: string;
  title: string;
  nqfLevel: number;
  qualificationType: string;
  fieldOfLearning: string;
  subFramework?: SubFramework;
  matchConfidence: number;
  matchType: ResolvedQualificationMatchType;
}

export interface VacancyQualificationRequirements {
  matchedQualifications: ResolvedVacancyQualification[];
  minimumNqfLevel: number;
  preferredNqfLevel: number | null;
  acceptsEquivalent: boolean;
  experienceAlternativeAllowed: boolean;
  resolutionMethod: QualificationResolutionMethod;
  rawRequirementLines: string[];
  candidateCountQueried?: number;
  explanation?: string;
  resolvedAt: string;
  discrepancyFlagged?: boolean;
  insufficientDataReason?: string | null;
  statedMinimumNqfLevel?: number | null;
  industryStandardInferred?: boolean;
}

export interface NormalizedCandidateQualification {
  saqaId?: string | null;
  canonicalTitle: string;
  rawInput: string;
  rawDegree?: string;
  rawFieldOfStudy?: string;
  nqfLevel: number;
  qualificationType: string;
  fieldOfLearning: string;
  subFramework: SubFramework;
  matchConfidence?: number;
  matchType: 'exact' | 'alias' | 'nqf_inferred' | 'semantic_llm';
}
