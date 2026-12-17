/**
 * Data structures for Resume, Target Job, and AI Optimization
 */
import type { QualificationTierKey } from './vacancy';
import type { NormalizedCandidateQualification } from './qualification';

export interface ExperienceItem {
  id: string;
  company: string;
  role: string;
  location?: string;
  reference?: string;
  referenceName?: string;
  referencePosition?: string;
  referenceContact?: string;
  startDate: string;
  endDate: string;
  isCurrent: boolean;
  highlights: string[];
}

export interface CharacterReference {
  id: string;
  name: string;
  relationship: string;
  companyOrAffiliation?: string;
  phoneOrEmail: string;
}

export type SubjectDisplayMode = 'show_subjects' | 'certificate_attached' | 'hide_subjects';

export interface EducationSemesterItem {
  id: string;
  label: string;
  modules: string[];
}

export interface NcvFundamentalItem {
  subject: string;
  passed: boolean;
}

export interface EducationItem {
  id: string;
  level?: 'High School' | 'Tertiary' | 'Tertiary / College' | 'University' | 'Post Graduate' | 'Postgraduate' | string;
  institution: string;
  degree: string;
  field: string;
  subjects?: string[];
  graduationDate: string;
  location?: string;
  gpa?: string;
  honors?: string;
  endorsement?: string;
  course?: string;
  tertiaryType?:
    | 'NCV'
    | 'NATED'
    | 'Higher Certificate'
    | 'National Diploma'
    | 'QCTO / Occupational'
    | 'Trade / Short Course'
    | string;
  stream?: string;
  qualificationLevel?: string;
  highestLevelObtained?: string;
  enrollmentStatus?: 'completed' | 'enrolled';
  ncvFundamentals?: NcvFundamentalItem[];
  major?: string;
  listModules?: boolean;
  semesters?: EducationSemesterItem[];
  subjectDisplayMode?: SubjectDisplayMode;
}

export interface ProjectItem {
  id: string;
  title: string;
  role?: string;
  link?: string;
  description: string;
  highlights: string[];
  technologies?: string[];
}

export interface CandidateAcademicEntry {
  qualification_name: string;
  nqf_level: string;
  status: 'completed' | 'enrolled';
  institution?: string;
  field?: string;
  priority?: 'Essential' | 'Advantageous' | string;
}

export interface CandidatePrerequisiteTierStatus {
  key: QualificationTierKey;
  label: string;
  order: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  held: boolean;
  evidenceText: string | null;
  equivalents: string[];
}

export interface CandidateStructuredSections {
  prerequisites: {
    qualificationLevels: CandidatePrerequisiteTierStatus[];
    highestTierKey: QualificationTierKey | null;
    registrationsAndLicences: string[];
    formalComplianceSummary: string;
  };
  roleSpecificCompetencies: {
    items: string[];
  };
  relevantExperience: {
    summary: string;
    totalYears: number;
    roles: string[];
    trackRecord: string[];
  };
  cultureAddAndValues: {
    items: string[];
  };
}

export interface DeducedCandidateProfile {
  qualificationLevel: string;
  nqfLevel: number | null;
  formalTier: number;
  specialization: string | null;
  relatedSpecializations?: string[];
  experienceLevel: string;
  deducedSkills?: string[];
  deducedAptitudes?: string[];
  deducedStrengths?: string[];
  deducedCertifications?: string[];
  deducedFromSummary?: string;
  confidence: 'high' | 'medium' | 'low';
  // Ideal-Candidate-mirrored fields for structured candidate-to-vacancy matching
  fullJobTitle?: string;
  actualFunctionalRole?: string;
  alternativePhrasings?: string[];
  academic?: CandidateAcademicEntry[];
  experienceYears?: number;
  skillsRequired?: string[];
  domainCompetencies?: string[];
  aptitudes?: string[];
  certificationsAndTraining?: string[];
  professionalRegistrations?: string[];
  licenseRequired?: string | null;
  languages?: string[];
  city?: string;
  province?: string;
  weighingRationale?: string;
  structuredSections?: CandidateStructuredSections;
  normalizedQualifications?: NormalizedCandidateQualification[];
}

export type SkillProficiencyTier = 'Beginner' | 'Intermediate' | 'Advanced' | 'Expert';

export interface ResumeData {
  personalInfo: {
    fullName: string;
    middleNames?: string;
    maidenName?: string;
    title: string;
    email: string;
    phone: string;
    location: string;
    streetAddress?: string;
    suburb?: string;
    city?: string;
    areaCode?: string;
    whatsapp?: string;
    github?: string;
    website?: string;
    idNumber?: string;
    maritalStatus?: string;
    drivingLicense?: string;
  };
  summary: string;
  experience: ExperienceItem[];
  education: EducationItem[];
  skills: {
    technical: string[];
    soft: string[];
    tools: string[];
    levels?: Record<string, number>;
    years?: Record<string, number>;
  };
  aptitudes?: string[];
  projects: ProjectItem[];
  certifications: string[];
  professionalRegistrations?: string[];
  certificationsAndRegistrations?: string[];
  certificationsTools?: string[];
  certificationsWorkplace?: string[];
  certificationsGeneral?: string[];
  languages: Array<{ language: string; proficiency: string; level?: number }>;
  characterReferences?: CharacterReference[];
  aiDeducedProfile?: DeducedCandidateProfile;
  codedAnswers?: CoachStoredAnswer[];
}

export interface ResumeAttachment {
  id: string;
  category: 'id' | 'certificate';
  title: string;
  fileName: string;
  mimeType: string;
  dataUrl: string;
  pageCount: number;
  addedAt: string;
}

export interface TargetJob {
  title: string;
  company: string;
  industry: string;
  experienceLevel: 'Entry' | 'Mid' | 'Senior' | 'Staff / Lead' | 'Executive';
  description: string;
  extractedKeywords: string[];
  keyRequirements?: string[];
  structuringPlan?: string[];
  sourceFileName?: string;
}

export interface OptimizationTip {
  id: string;
  type: 'keyword' | 'metric' | 'verb' | 'formatting' | 'summary';
  severity: 'high' | 'medium' | 'info';
  title: string;
  suggestion: string;
  actionLabel?: string;
  fieldTarget?: string;
}

export interface OptimizationAudit {
  score: number;
  keywordScore: number;
  impactScore: number;
  verbScore: number;
  matchedKeywords: string[];
  missingKeywords: string[];
  tips: OptimizationTip[];
}

export type TemplateId =
  | 'geometric-dark'
  | 'minimal-editorial'
  | 'nordic-framed'
  | 'spotlight-panel'
  | 'navy-ribbon'
  | 'amber-ribbon'
  | 'framed-banner'
  | 'cyan-split'
  | 'blue-ribbon';

export const VALID_TEMPLATE_IDS: TemplateId[] = [
  'geometric-dark',
  'minimal-editorial',
  'nordic-framed',
  'spotlight-panel',
  'navy-ribbon',
  'amber-ribbon',
  'framed-banner',
  'cyan-split',
  'blue-ribbon',
];

export const DEFAULT_TEMPLATE_ID: TemplateId = 'geometric-dark';

export type AccentColor =
  | '#1e3a8a' // Royal Navy
  | '#0f172a'; // Slate Black

export interface ChatOption {
  id: string;
  label: string;
  action: 'draft_ai' | 'open_form' | 'open_preview' | 'custom';
  value?: string;
}

export interface ChatSummaryOption {
  toneName: string;
  text: string;
}

export interface ChatSliderPrompt {
  type: 'skills' | 'tools' | 'languages';
  items: string[];
  explanation?: string;
}

export interface ErrorDiagnostics {
  errorCode?: string;
  rawError?: string;
  errorLocation?: string;
  codeString?: string;
  stack?: string;
  source?: string;
}

export interface ChatMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  timestamp: number;
  questionCode?: string;
  suggestions?: string[];
  diffNotice?: string;
  options?: ChatOption[];
  summaryOptions?: ChatSummaryOption[];
  sliderPrompt?: ChatSliderPrompt;
  isError?: boolean;
  isApiLimit?: boolean;
  retryPrompt?: string;
  errorDiagnostics?: ErrorDiagnostics;
}

export interface CoachStoredAnswer {
  id: string;
  questionCode?: string;
  question: string;
  answer: string;
  timestamp: number;
  status: 'pending' | 'deferred' | 'processing' | 'processed' | 'failed';
  processingTier?: 'fast' | 'deep';
  targetEntityId?: string;
  processedAt?: number;
}

export interface CoachClarificationPrompt {
  id: string;
  field: string;
  originalValue: string;
  suggestedValue?: string;
  reason: string;
  promptForFrontBot: string;
}

export interface AppDraftState {
  resume: ResumeData;
  targetJob: TargetJob;
  template: TemplateId;
  accentColor: AccentColor;
  chatMessages: ChatMessage[];
  lastSaved: string;
}
