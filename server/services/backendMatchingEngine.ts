import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import type { CandidateCard } from '../../src/types/recruit.ts';
import type { ResumeData } from '../../src/types/resume.ts';
import type { CompatibilityClassification, JobVacancy } from '../../src/types/vacancy.ts';
import {
  extractCandidateMatchParameters,
  getEffectiveDeducedCandidateProfile,
  isEducationRecordIncomplete,
  normalizeDrivingLicenseClass,
} from '../../src/utils/cvMatchParameters.ts';
import {
  classifyCompatibilityScore,
  extractIdealCandidateProfileFromVacancy,
  isVacancyQualificationUnclear,
} from '../../src/utils/matchingEngine.ts';
import {
  evaluateApplyPrerequisitesAndScore,
  excludeCompetenciesAndAptitudesFromRequirements,
  extractVacancyStructuredSections,
  stripPostAndSalaryGrades,
} from '../../src/utils/qualificationHierarchy.ts';
import { evaluateVacancyProfileComparison } from '../../src/utils/vacancyProfileComparison.ts';
import { listDocs, setDocRecord } from '../db/firestoreStore.ts';
import {
  embedContentWithQuotaGuard,
} from './geminiRateLimiter.ts';
import {
  buildCanonicalVacancyText,
  extractVacancyRequirementsWithHashCache,
} from './vacancyHashDeductionService.ts';
import {
  normalizeQuestionRequirementLine,
  splitCompoundEducationRequirements,
} from './vacancyExtractor.ts';
import {
  normalizeCandidateQualificationsWithReference,
  resolveVacancyQualificationRequirements,
} from './qualificationResolverService.ts';

// ---------------------------------------------------------------------------
// 1. Unified Normalized Canonical Schema (Candidate CVs & Job Vacancies)
// ---------------------------------------------------------------------------

export type CanonicalSeniority =
  | 'Entry'
  | 'Junior'
  | 'Intermediate'
  | 'Senior'
  | 'Management';

export type CanonicalHardGateCategory =
  | 'qualification'
  | 'trade_test'
  | 'licence'
  | 'registration'
  | 'certification'
  | 'experience'
  | 'security_clearance'
  | 'location_restriction';

export interface HardRequirementGateItem {
  id: string;
  category: CanonicalHardGateCategory;
  requirement: string;
  is_hard_gate: boolean;
  required_nqf_tier?: number;
  required_field_keywords?: string[];
  required_code?: string;
}

export interface CanonicalQualificationEntry {
  name: string;
  field?: string;
  nqf_level: number | null;
  formal_tier: number;
  completed: boolean;
}

export interface CanonicalProfile {
  entity_type: 'candidate' | 'vacancy';
  entity_id: string;
  job_titles: {
    primary_title: string;
    standardized_titles: string[];
    inferred_seniority: CanonicalSeniority;
  };
  skills: {
    hard: string[];
    soft: string[];
  };
  tools: {
    software: string[];
    machinery_and_equipment: string[];
    all: string[];
  };
  qualifications: {
    degrees_diplomas: CanonicalQualificationEntry[];
    trade_tests: string[];
    licences: string[];
    certifications: string[];
    registrations: string[];
    highest_nqf_tier: number;
    highest_nqf_level: number | null;
    completed_only: boolean;
  };
  experience_years: {
    total_years: number;
    role_relevant_years: number;
    strict_minimum_enforced?: boolean;
  };
  location: {
    city: string;
    province: string;
    work_type: 'On-site' | 'Hybrid' | 'Remote' | 'Any';
    relocation_willing: boolean;
  };
  hard_requirements: HardRequirementGateItem[];
}

// ---------------------------------------------------------------------------
// 2. Pipeline Output & Explainable Audit Log Types
// ---------------------------------------------------------------------------

export interface SecondaryFilterConfig {
  enforceSecurityClearance?: boolean;
  enforceStrictLocation?: boolean;
  strictMode?: boolean;
}

export interface GateCheckAuditEntry {
  gateId: string;
  category: CanonicalHardGateCategory;
  requirement: string;
  is_hard_gate: boolean;
  passed: boolean;
  candidateEvidence: string;
  reason: string;
}

export interface WeightedScoreBreakdown {
  qualificationWeight: number; // 0.30
  lexicalWeight: number; // 0.30
  semanticWeight: number; // 0.25
  experienceLocationWeight: number; // 0.15
  qualificationComponentScore: number; // 0 - 100
  lexicalComponentScore: number; // 0 - 100
  semanticComponentScore: number; // 0 - 100
  experienceLocationComponentScore: number; // 0 - 100
  weightedContributions: {
    qualifications: number;
    lexical: number;
    semantic: number;
    experienceAndLocation: number;
  };
  finalScore: number;
  formula: string;
}

export interface MatchAuditLogDoc {
  auditId: string;
  timestamp: string;
  pipelineVersion: string;
  candidateUid?: string;
  employerUid?: string;
  candidateHash: string;
  vacancyId: string;
  vacancyTitle: string;
  company: string;
  vacancyHash: string;
  vacancyTextHash?: string;
  vacancyExtractionMethod?: 'local_rules' | 'llm' | 'pre_extracted';
  canonicalTitleCompanyHash: string;
  normalizedApplicationUrl: string | null;
  gateResult: {
    passed: boolean;
    shortCircuitedAtStep:
      | 'unclear_requirements'
      | 'step2_hard_binary_gate'
      | 'step3_secondary_constraint'
      | 'completed_step4_hybrid';
    checkedGates: GateCheckAuditEntry[];
    failedGates: string[];
    skippedHybridScoring: boolean;
  };
  secondaryConstraintsResult: {
    passed: boolean;
    checked: GateCheckAuditEntry[];
    failed: string[];
  };
  lexicalDetails: {
    score: number;
    matchedKeywords: string[];
    missingKeywords: string[];
  };
  semanticDetails: {
    score: number;
    cosineSimilarity: number;
    modelUsed: 'gemini-embedding-2' | 'semantic-concept-fallback' | 'skipped_on_gate_fail';
  };
  weightedBreakdown: WeightedScoreBreakdown;
  finalScore: number;
  isMatch: boolean;
  classification: CompatibilityClassification;
  canonicalSnapshot: {
    candidateTitles: string[];
    candidateHighestNqfTier: number;
    candidateTradeTests: string[];
    candidateLicences: string[];
    candidateRegistrations: string[];
    vacancyTitles: string[];
    vacancyRequiredNqfTier: number;
    vacancyHardGatesCount: number;
  };
}

export interface SequentialMatchResult {
  candidateCanonical: CanonicalProfile;
  vacancyCanonical: CanonicalProfile;
  gatePassed: boolean;
  isMatch: boolean;
  overallScore: number;
  classification: CompatibilityClassification;
  skippedHybridScoring: boolean;
  failedGateReasons: string[];
  lexicalScore: number;
  matchedKeywords: string[];
  missingKeywords: string[];
  semanticSimilarityScore: number;
  semanticModelUsed: 'gemini-embedding-2' | 'semantic-concept-fallback' | 'skipped_on_gate_fail';
  weightedBreakdown: WeightedScoreBreakdown;
  vacancyTextHash?: string;
  vacancyExtractionMethod?: 'local_rules' | 'llm' | 'pre_extracted';
  auditLog: MatchAuditLogDoc;
}

export interface DeduplicationStats {
  originalCount: number;
  uniqueCount: number;
  removedByUrl: number;
  removedByTitleCompanyHash: number;
}

// ---------------------------------------------------------------------------
// 3. Domain Dictionaries (SA Qualifications, Tools, Licences, Synonyms)
// ---------------------------------------------------------------------------

const TRACKING_QUERY_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
  'fbclid',
  'gclid',
  'dclid',
  'msclkid',
  'mc_cid',
  'mc_eid',
  'trk',
  'trackingid',
  'ref',
  'refid',
  'source',
  'src',
  '_hsenc',
  '_hsmi',
]);

const SOFTWARE_TOOL_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  { label: 'SAP', pattern: /\bsap(?:\s+(?:erp|s\/4hana|fiori|mm|sd|fi|co|hr|successfactors))?\b/i },
  { label: 'Sage', pattern: /\bsage(?:\s+(?:pastel|one|300|evolution|x3|vip|payroll))?\b/i },
  { label: 'Pastel', pattern: /\bpastel\b/i },
  { label: 'QuickBooks', pattern: /\bquickbooks\b/i },
  { label: 'Xero', pattern: /\bxero\b/i },
  { label: 'Microsoft Excel', pattern: /\b(?:ms\s*)?excel\b/i },
  { label: 'Microsoft Word', pattern: /\b(?:ms\s*)?word\b/i },
  { label: 'Microsoft PowerPoint', pattern: /\b(?:ms\s*)?powerpoint\b/i },
  { label: 'Microsoft Office', pattern: /\b(?:ms\s*office|microsoft\s*office|office\s*365|m365)\b/i },
  { label: 'Power BI', pattern: /\bpower\s*bi\b/i },
  { label: 'SQL', pattern: /\b(?:sql|postgresql|mysql|t-?sql|mssql|oracle\s*db)\b/i },
  { label: 'Python', pattern: /\bpython\b/i },
  { label: 'JavaScript', pattern: /\b(?:javascript|typescript|node\.?js|react|angular|vue)\b/i },
  { label: 'Java', pattern: /\bjava\b(?!script)/i },
  { label: 'C# / .NET', pattern: /\b(?:c#|\.net|asp\.net)\b/i },
  { label: 'AutoCAD', pattern: /\bautocad\b/i },
  { label: 'SolidWorks', pattern: /\bsolidworks\b/i },
  { label: 'Revit', pattern: /\brevit\b/i },
  { label: 'SCADA', pattern: /\bscada\b/i },
  { label: 'PLC', pattern: /\bplc\b/i },
  { label: 'GIS', pattern: /\b(?:arcgis|qgis|gis)\b/i },
  { label: 'Salesforce', pattern: /\bsalesforce\b/i },
  { label: 'Jira', pattern: /\bjira\b/i },
  { label: 'AWS', pattern: /\b(?:aws|amazon\s*web\s*services)\b/i },
  { label: 'Azure', pattern: /\bazure\b/i },
  { label: 'POS / Till System', pattern: /\b(?:pos|point\s*of\s*sale|cash\s*register|till)\b/i },
  { label: 'Syspro', pattern: /\bsyspro\b/i },
  { label: 'VIP Payroll', pattern: /\bvip\s*payroll\b/i },
];

const MACHINERY_EQUIPMENT_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  { label: 'Forklift', pattern: /\bforklift\b/i },
  { label: 'Reach Truck', pattern: /\breach\s*truck\b/i },
  { label: 'Overhead Crane', pattern: /\b(?:overhead\s*crane|mobile\s*crane|tower\s*crane|crane\s*operator)\b/i },
  { label: 'CNC Machine', pattern: /\bcnc\b/i },
  { label: 'Lathe & Milling', pattern: /\b(?:lathe|milling\s*machine)\b/i },
  { label: 'Welding Equipment', pattern: /\b(?:mig|tig|arc|co2)\s*weld|\bweld(?:ing|er)\b/i },
  { label: 'Multimeter / Test Gear', pattern: /\b(?:multimeter|megger|oscilloscope|clamp\s*meter)\b/i },
  { label: 'Boiler / Turbine', pattern: /\b(?:boiler|turbine|compressor|centrifuge)\b/i },
  { label: 'Hydraulic Systems', pattern: /\b(?:hydraulic|pneumatic)s?\b/i },
  { label: 'Switchgear / HV', pattern: /\b(?:switchgear|high\s*voltage|hv\b|transformer|substation)\b/i },
  { label: 'Conveyor / Crushing Plant', pattern: /\b(?:conveyor|crusher|mill\s*plant|flotation|kiln)\b/i },
  { label: 'Excavator / TLB', pattern: /\b(?:excavator|tlb|front[\s-]end\s*loader|bulldozer|grader|dump\s*truck|adt\b|haul\s*truck)\b/i },
  { label: 'Pallet Jack', pattern: /\bpallet\s*jack\b/i },
  { label: 'RF Scanner', pattern: /\b(?:rf\s*scanner|barcode\s*scanner)\b/i },
  { label: 'Diagnostic Scanner (OBD)', pattern: /\b(?:diagnostic\s*scanner|obd|fault\s*finding)\b/i },
];

const TRADE_TEST_PATTERNS: Array<{ code: string; label: string; pattern: RegExp }> = [
  { code: 'TRADE_RED_SEAL', label: 'Red Seal Trade Test', pattern: /\b(?:red\s*seal|section\s*13|section\s*26d|section\s*28|national\s*trade\s*certificate)\b/i },
  { code: 'TRADE_ELECTRICIAN', label: 'Electrician Trade Test', pattern: /\b(?:electrician\s+trade\s+test|qualified\s+electrician|red\s*seal\s*electrician|wireman'?s\s*licen[cs]e|installation\s*electrician)\b/i },
  { code: 'TRADE_MILLWRIGHT', label: 'Millwright Trade Test', pattern: /\b(?:qualified\s+millwright|red\s*seal\s*millwright|millwright\s+trade)\b/i },
  { code: 'TRADE_FITTER', label: 'Fitter / Fitter & Turner Trade Test', pattern: /\b(?:fitter(?:\s*(?:and|&)\s*turner)?\s*(?:trade|red\s*seal|qualified)|qualified\s+fitter)\b/i },
  { code: 'TRADE_BOILERMAKER', label: 'Boilermaker Trade Test', pattern: /\b(?:qualified\s+boilermaker|red\s*seal\s*boilermaker|boilermaker\s+trade)\b/i },
  { code: 'TRADE_DIESEL_MECHANIC', label: 'Diesel Mechanic Trade Test', pattern: /\b(?:qualified\s+diesel\s*mechanic|red\s*seal\s*(?:diesel\s*)?mechanic|earthmoving\s*mechanic\s*trade)\b/i },
  { code: 'TRADE_WELDER', label: 'Welder Trade Test', pattern: /\b(?:qualified\s+welder|red\s*seal\s*welder|coded\s*welder)\b/i },
  { code: 'TRADE_PLUMBER', label: 'Plumber Trade Test', pattern: /\b(?:qualified\s+plumber|red\s*seal\s*plumber|pirb\s*licen[cs]ed\s*plumber)\b/i },
  { code: 'TRADE_INSTRUMENTATION', label: 'Instrumentation Trade Test', pattern: /\b(?:instrumentation\s*(?:mechanician|technician)\s*(?:trade|red\s*seal)|qualified\s*instrument(?:ation)?)\b/i },
];

const STATUTORY_REGISTRATION_PATTERNS: Array<{ code: string; label: string; pattern: RegExp }> = [
  { code: 'SAICA_CA', label: 'CA(SA) / SAICA', pattern: /\b(?:ca\s*\(\s*sa\s*\)|chartered\s*accountant\s*\(sa\)|saica(?:\s*(?:member|registered|chartered))?)\b/i },
  { code: 'SAIPA', label: 'SAIPA Registered', pattern: /\bsaipa\b/i },
  { code: 'SANC', label: 'SANC Registration', pattern: /\bsanc\b|\bsouth\s*african?\s*nursing\s*council\b|\b(?:government\s+notice|gn|reg(?:ulation)?)\s*\.?\s*r?425\b|\br\.?425\b/i },
  { code: 'HPCSA', label: 'HPCSA Registration', pattern: /\bhpCSA\b|\bhealth\s*professions\s*council(?:\s*of\s*south\s*africa)?\b/i },
  { code: 'SAPC', label: 'SAPC Pharmacist Registration', pattern: /\bsapc\b|\bsouth\s*african?\s*pharmacy\s*council\b/i },
  { code: 'ECSA', label: 'ECSA Registration (Pr.Eng / Pr.Tech)', pattern: /\b(?:ecsa|pr\.?\s*eng\b|pr\.?\s*tech(?:\s*eng)?|engineering\s*council(?:\s*of\s*south\s*africa)?)\b/i },
  { code: 'SACE', label: 'SACE Registration', pattern: /\bsace\b|\bsouth\s*african?\s*council\s*for\s*educators\b/i },
  { code: 'PSIRA', label: 'PSIRA Registration', pattern: /\bpsira\b|\bprivate\s+security\s+industry\s+regulatory\s+authority\b/i },
  { code: 'SACPCMP', label: 'SACPCMP Registration', pattern: /\bsacpcmp\b/i },
  { code: 'LPC', label: 'Legal Practice Council (Admitted Attorney)', pattern: /\b(?:admitted\s*attorney|legal\s*practice\s*council|lpc\s*registered)\b/i },
  { code: 'FAIS_RE', label: 'FSCA / FAIS RE5 / RE1', pattern: /\b(?:re5|re1|fais\s*(?:fit\s*and\s*proper|compliant)|fsca\s*registered)\b/i },
];

const DISCIPLINE_FAMILIES: Array<{ family: string; pattern: RegExp; keywords: string[] }> = [
  {
    family: 'accounting_finance',
    pattern: /\b(accounting|accountant\w*|accounts?\s*(?:clerk|payable|receivable|officer|assistant)|finance|financial|audit|tax|bookkeep|ca\(sa\)|bcom\s*(?:in\s*)?(?:account|financ|audit|tax|econom)|cost\s*accounting|payroll|cfo|saica|saipa|icb)\b/i,
    keywords: ['accounting', 'finance', 'audit', 'tax', 'bookkeeping'],
  },
  {
    family: 'software_it',
    pattern: /\b(software|computer\s*science|information\s*technology|informatics|data\s*science|cybersecurity|cloud\s*engineer|devops|web\s*develop|network\s*engineer|systems?\s*admin|helpdesk|active\s*directory|\bict\b|it\s+(?:support|systems?|technician|administrator|manager|specialist|analyst|infrastructure|helpdesk|governance|audit)|(?:bsc|btech|ndip|diploma|degree|certificate)\s+in\s+it|\bsaas\b|c\+\+|c#|\.net|golang|mern\s*stack)\b/i,
    keywords: ['software', 'computer science', 'information technology', 'informatics', 'it support', 'it systems', 'systems'],
  },
  {
    family: 'electrical_engineering',
    pattern: /\b(electrical|electronic|mechatronic|instrumentation|millwright|power\s*systems|high\s*voltage|wireman)\b/i,
    keywords: ['electrical', 'electronic', 'instrumentation', 'mechatronic'],
  },
  {
    family: 'mechanical_engineering',
    pattern: /\b(mechanical|fitting|fitter|turner|boilermaker|welder|diesel\s*mechanic|automotive|industrial\s*engineering|plant\s*maintenance)\b/i,
    keywords: ['mechanical', 'fitter', 'boilermaker', 'diesel mechanic', 'maintenance'],
  },
  {
    family: 'process_chemical',
    pattern: /\b(chemical\s*engineering|process\s*controller|plant\s*operator|metallurg|chemical\s*operations|water\s*treatment|refinery|petrochemical|mineral\s*processing)\b/i,
    keywords: ['chemical', 'process', 'plant', 'metallurgy', 'operations'],
  },
  {
    family: 'nursing_management',
    pattern: /\b(nursing\s+management|health\s+service\s+management|nursing\s+administration|health\s+services?\s+administration|nursing\s+education\s+and\s+management|hospital\s+management)\b/i,
    keywords: ['nursing management', 'health service management', 'nursing administration'],
  },
  {
    family: 'healthcare_nursing',
    pattern: /\b(nursing|nurse|sanc|south\s*african?\s*nursing\s*council|government\s+notice\s*r?425|r\.?425|midwif|clinical\s*nurse|enrolled\s*nurse|professional\s*nurse)\b/i,
    keywords: ['nursing', 'nurse', 'sanc', 'midwifery'],
  },
  {
    family: 'healthcare_medicine',
    pattern: /\b(mbchb|medical\s*officer|physician|doctor|surgeon|paediatric|psychiat|obstetric|anaesthet|general\s*practitioner)\b/i,
    keywords: ['mbchb', 'medical officer', 'doctor', 'medicine', 'clinical'],
  },
  {
    family: 'healthcare_pharmacy',
    pattern: /\b(pharmacy|pharmacist|sapc|pharmacology|dispensary)\b/i,
    keywords: ['pharmacy', 'pharmacist', 'sapc', 'pharmacology'],
  },
  {
    family: 'healthcare_allied',
    pattern: /\b(podiatr|occupational\s*therap|physiotherap|radiograph|speech\s*therap|audiolog|optometr|dietitian|dietetic|paramedic|emergency\s*medical|biomedical|sonograph|dental\s*therap|hpcsa)\b/i,
    keywords: ['podiatry', 'occupational therapy', 'physiotherapy', 'radiography', 'paramedic', 'hpcsa'],
  },
  {
    family: 'education_teaching',
    pattern: /\b(education|teaching|teacher|\bbed\b|pgce|sace|curriculum|lecturer|pedagog)\b/i,
    keywords: ['education', 'teaching', 'pgce', 'sace'],
  },
  {
    family: 'civil_construction',
    pattern: /\b(civil\s*engineering|quantity\s*survey|construction\s*management|structural|built\s*environment|architecture|town\s*planning)\b/i,
    keywords: ['civil', 'construction', 'quantity surveying', 'structural'],
  },
  {
    family: 'law_legal',
    pattern: /\b(\bllb\b|attorney|advocate|conveyanc|paralegal|magistrate|prosecutor|lpc|law\s+degree)\b/i,
    keywords: ['llb', 'attorney', 'advocate'],
  },
  {
    family: 'human_resources',
    pattern: /\b(human\s*resources|\bhr\b|industrial\s*psychology|labour\s*relations|talent\s*acquisition|employee\s*relations|people\s*operations)\b/i,
    keywords: ['human resources', 'hr', 'labour relations'],
  },
  {
    family: 'supply_chain_logistics',
    pattern: /\b(supply\s*chain|logistics|procurement|warehouse|fleet|freight|dispatch|despatch)\b/i,
    keywords: ['supply chain', 'logistics', 'procurement', 'warehouse'],
  },
  {
    family: 'marketing_comms',
    pattern: /\b(marketing|digital\s*marketing|brand\s*management|public\s*relations|communications|journalism|copywriting|advertising)\b/i,
    keywords: ['marketing', 'digital marketing', 'public relations', 'communications'],
  },
  {
    family: 'hospitality_tourism',
    pattern: /\b(hospitality|tourism|hotel\s*management|culinary|chef|catering|food\s*service)\b/i,
    keywords: ['hospitality', 'tourism', 'culinary', 'hotel'],
  },
  {
    family: 'agriculture_env',
    pattern: /\b(agricultur|agronom|horticult|environmental\s*(?:science|management)|forestry|conservation|ecology)\b/i,
    keywords: ['agriculture', 'agronomy', 'environmental', 'conservation'],
  },
  {
    family: 'sheq_safety',
    pattern: /\b(safety\s*(?:management|officer)|sheq|ohs|ohsa|samtrac|comsoc|nebosh|environmental\s*health)\b/i,
    keywords: ['safety', 'sheq', 'ohs', 'samtrac'],
  },
  {
    family: 'mining_geology',
    pattern: /\b(mining|geology|geotech|mineral|mine\s*surveyor|blasting)\b/i,
    keywords: ['mining', 'geology', 'mineral', 'surveyor'],
  },
  {
    family: 'social_community',
    pattern: /\b(social\s*work|psychology|sociology|community\s*development|counselling)\b/i,
    keywords: ['social work', 'psychology', 'community development'],
  },
  {
    family: 'public_admin',
    pattern: /\b(public\s*administration|public\s*management|municipal\s*admin|office\s*administration|business\s*administration|business\s*management|management\s*assistant|b\.?admin\b|secretarial|executive\s*assistant)\b/i,
    keywords: ['public administration', 'municipal', 'office administration', 'business management'],
  },
];

const COMPATIBLE_DISCIPLINE_FAMILIES: Record<string, string[]> = {
  public_admin: ['accounting_finance', 'human_resources', 'supply_chain_logistics', 'marketing_comms', 'hospitality_tourism'],
  supply_chain_logistics: ['public_admin', 'accounting_finance', 'hospitality_tourism'],
  hospitality_tourism: ['public_admin', 'marketing_comms', 'accounting_finance'],
  human_resources: ['public_admin', 'social_community'],
  marketing_comms: ['public_admin', 'hospitality_tourism'],
  sheq_safety: ['process_chemical', 'mining_geology', 'mechanical_engineering', 'civil_construction', 'electrical_engineering'],
};

// Curated South African & international occupational synonym clusters for zero-API/offline semantic alignment
const SEMANTIC_SYNONYM_CLUSTERS: string[][] = [
  ['process controller', 'plant operator', 'production operator', 'control room operator', 'panel operator', 'chemical plant operator', 'treatment plant operator'],
  ['general worker', 'general assistant', 'labourer', 'packer', 'picker', 'cleaner', 'handyman', 'caretaker', 'stores assistant'],
  ['cashier', 'till operator', 'checkout operator', 'point of sale operator', 'retail sales assistant', 'customer service cashier'],
  ['admin clerk', 'administrative assistant', 'office administrator', 'data capturer', 'receptionist', 'office clerk', 'front desk coordinator'],
  ['bookkeeper', 'accounts clerk', 'junior accountant', 'creditors clerk', 'debtors clerk', 'financial administrator', 'accounting technician'],
  ['software developer', 'software engineer', 'full stack developer', 'backend developer', 'frontend developer', 'application programmer', 'web developer'],
  ['fitter and turner', 'mechanical technician', 'millwright', 'plant maintenance technician', 'maintenance fitter'],
  ['diesel mechanic', 'heavy duty mechanic', 'earthmoving mechanic', 'fleet mechanic', 'auto mechanic'],
  ['truck driver', 'heavy vehicle driver', 'code 14 driver', 'code 10 driver', 'delivery driver', 'courier driver', 'fleet driver'],
  ['forklift driver', 'forklift operator', 'reach truck operator', 'warehouse equipment operator'],
  ['security officer', 'security guard', 'loss prevention officer', 'access control officer', 'site protection officer'],
  ['call centre agent', 'contact centre consultant', 'customer care representative', 'client support agent', 'telesales agent'],
  ['registered nurse', 'professional nurse', 'staff nurse', 'enrolled nurse', 'clinical nurse'],
  ['hr officer', 'human resources coordinator', 'talent acquisition specialist', 'recruitment officer', 'people operations coordinator'],
  ['inventory management', 'stockpile management', 'stock control', 'cycle counting', 'warehouse inventory'],
  ['team leadership', 'staff supervision', 'shift supervision', 'line management', 'crew supervision'],
  ['ohs compliance', 'workplace safety', 'sheq', 'health and safety', 'risk assessment', 'hira'],
  ['production control', 'production monitoring', 'output tracking', 'shift reporting', 'operational reporting'],
];

// ---------------------------------------------------------------------------
// 4. Aggressive Data Hygiene: URL Normalization & Title+Company Canonical Hash
// ---------------------------------------------------------------------------

export function normalizeCanonicalVacancyUrl(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  if (/^mailto:/i.test(trimmed)) {
    return trimmed.toLowerCase();
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  const hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const pathname = parsed.pathname.replace(/\/+$/, '') || '/';

  // Keep non-tracking query parameters sorted deterministically
  const cleanParams = new URLSearchParams();
  const keys = Array.from(parsed.searchParams.keys()).sort();
  for (const key of keys) {
    if (TRACKING_QUERY_PARAMS.has(key.toLowerCase())) continue;
    const val = parsed.searchParams.get(key);
    if (val !== null && val !== '') {
      cleanParams.set(key.toLowerCase(), val.trim());
    }
  }
  const qs = cleanParams.toString();
  return `https://${hostname}${pathname}${qs ? `?${qs}` : ''}`;
}

export function normalizeCanonicalVacancyTitle(title?: string | null): string {
  return String(title || '')
    .toLowerCase()
    .replace(/\((?:urgent|re-?advertised|repost|contract|permanent|new|full[\s-]?time|part[\s-]?time|x\d+)\)/gi, ' ')
    .replace(/\[[^\]]*ref[^\]]*\]/gi, ' ')
    .replace(/\bref(?:erence)?\s*[:#-]?\s*[a-z0-9/-]+/gi, ' ')
    .replace(/\s*[-–|]\s*(?:johannesburg|cape town|durban|pretoria|gauteng|western cape|kwazulu-natal|south africa)\s*$/i, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeCanonicalCompanyName(company?: string | null): string {
  return String(company || '')
    .toLowerCase()
    .replace(/\b(?:via|on|from)\s+(?:pnet|careers24|careerjunction|indeed(?:\s+south\s+africa)?|linkedin(?:\s+jobs)?|sa\s+youth|jobjack|job\s+mail|dpsa|remotive|remoteok|workable|greenhouse)\b.*$/gi, ' ')
    .replace(/\(\s*(?:pty\s*)?ltd\s*\)/gi, ' ')
    .replace(/\b(?:pty|ltd|limited|inc|incorporated|corp|corporation|soc|npc|rf|llc|plc)\b/gi, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildCanonicalVacancyHash(title?: string | null, company?: string | null): string {
  const normTitle = normalizeCanonicalVacancyTitle(title);
  const normCompany = normalizeCanonicalCompanyName(company);
  const raw = `${normTitle}::${normCompany}`;
  return crypto.createHash('sha1').update(raw).digest('hex').slice(0, 20);
}

function vacancyRichnessScore(v: any): number {
  let score = 0;
  if (v?.isInternalSpanaJob) score += 20;
  if (Array.isArray(v?.requirements) && v.requirements.length > 0) score += v.requirements.length * 2;
  if (Array.isArray(v?.skills) && v.skills.length > 0) score += v.skills.length;
  if (typeof v?.description === 'string') score += Math.min(10, Math.floor(v.description.length / 80));
  if (v?.educationRequired && !/unclear|not specified/i.test(String(v.educationRequired))) score += 5;
  if (v?.deducedRequirements?.deductionSource === 'llm') score += 8;
  return score;
}

export function deduplicateIngestedVacancies<T extends Record<string, any>>(
  vacancies: T[]
): { unique: T[]; stats: DeduplicationStats } {
  const byUrl = new Map<string, number>();
  const byTitleCompanyHash = new Map<string, number[]>();
  const result: T[] = [];
  let removedByUrl = 0;
  let removedByTitleCompanyHash = 0;

  const normalizeDistinctVal = (val: unknown): string =>
    String(val || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ');

  const isGenericLocationVal = (loc: string): boolean =>
    !loc ||
    /^(?:south africa|national|gauteng|western cape|kwazulu-natal|eastern cape|limpopo|mpumalanga|free state|north west|northern cape|various|not specified|see portal)$/i.test(
      loc
    );

  const isTrueDuplicateVacancy = (incoming: T, existing: T): boolean => {
    const refA = normalizeDistinctVal(incoming.referenceNumber);
    const refB = normalizeDistinctVal(existing.referenceNumber);
    if (refA && refB && refA !== refB) return false;

    const locA = normalizeDistinctVal(incoming.city || incoming.location);
    const locB = normalizeDistinctVal(existing.city || existing.location);
    if (!isGenericLocationVal(locA) && !isGenericLocationVal(locB) && locA !== locB) {
      return false;
    }

    const portalA = normalizeDistinctVal(incoming.portalId);
    const portalB = normalizeDistinctVal(existing.portalId);
    const urlA = normalizeCanonicalVacancyUrl(incoming.applicationUrl || incoming.postingUrl);
    const urlB = normalizeCanonicalVacancyUrl(existing.applicationUrl || existing.postingUrl);
    if (portalA && portalA === portalB && urlA && urlB && urlA !== urlB) {
      return false;
    }

    return true;
  };

  for (const v of vacancies) {
    if (!v || !v.title) continue;

    const normUrl = normalizeCanonicalVacancyUrl(v.applicationUrl || v.postingUrl);
    const tcHash = buildCanonicalVacancyHash(v.title, v.company);
    const titleCompanyIndices = byTitleCompanyHash.get(tcHash);
    const urlExists = normUrl ? byUrl.get(normUrl) : undefined;

    if (urlExists !== undefined) {
      removedByUrl++;
      if (vacancyRichnessScore(v) > vacancyRichnessScore(result[urlExists])) {
        result[urlExists] = v;
      }
      continue;
    }

    const matchingExistingIdx = titleCompanyIndices?.find((idx) =>
      isTrueDuplicateVacancy(v, result[idx])
    );

    if (matchingExistingIdx !== undefined) {
      removedByTitleCompanyHash++;
      if (vacancyRichnessScore(v) > vacancyRichnessScore(result[matchingExistingIdx])) {
        result[matchingExistingIdx] = v;
        if (normUrl) byUrl.set(normUrl, matchingExistingIdx);
      }
      continue;
    }

    const idx = result.length;
    result.push(v);
    if (normUrl) byUrl.set(normUrl, idx);
    if (titleCompanyIndices) {
      titleCompanyIndices.push(idx);
    } else {
      byTitleCompanyHash.set(tcHash, [idx]);
    }
  }

  return {
    unique: result,
    stats: {
      originalCount: vacancies.length,
      uniqueCount: result.length,
      removedByUrl,
      removedByTitleCompanyHash,
    },
  };
}

// ---------------------------------------------------------------------------
// 5. Extraction & Normalization Helpers
// ---------------------------------------------------------------------------

function dedupeList(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const clean = String(item || '').trim().replace(/\s+/g, ' ');
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

function inferSeniorityFromText(text: string, expYears: number): CanonicalSeniority {
  const lower = text.toLowerCase();
  if (/\b(director|executive|head of|vp\b|chief\b|cfo|cto|ceo|general manager|plant manager|senior manager)\b/.test(lower)) {
    return 'Management';
  }
  if (/\b(senior|lead|principal|specialist|manager|supervisor|superintendent|foreman|team leader)\b/.test(lower) || expYears >= 6) {
    return 'Senior';
  }
  if (/\b(intermediate|mid[\s-]?level|analyst|officer|coordinator|technician|artisan|controller|operator)\b/.test(lower) || expYears >= 3) {
    return 'Intermediate';
  }
  if (/\b(entry|intern|learnership|apprentice|trainee|graduate|student)\b/.test(lower)) {
    return 'Entry';
  }
  if (/\bjunior\b/.test(lower) || expYears <= 2) {
    return 'Junior';
  }
  return 'Intermediate';
}

function extractToolsFromText(corpus: string, explicitTools: string[] = []): {
  software: string[];
  machinery_and_equipment: string[];
  all: string[];
} {
  const software: string[] = [];
  const machinery: string[] = [];

  for (const rule of SOFTWARE_TOOL_PATTERNS) {
    if (rule.pattern.test(corpus)) software.push(rule.label);
  }
  for (const rule of MACHINERY_EQUIPMENT_PATTERNS) {
    if (rule.pattern.test(corpus)) machinery.push(rule.label);
  }

  for (const t of explicitTools) {
    const clean = String(t || '').trim();
    if (!clean) continue;
    const isMachinery = MACHINERY_EQUIPMENT_PATTERNS.some((r) => r.pattern.test(clean));
    if (isMachinery) {
      machinery.push(clean);
    } else {
      software.push(clean);
    }
  }

  const dedupedSw = dedupeList(software);
  const dedupedMach = dedupeList(machinery);
  return {
    software: dedupedSw,
    machinery_and_equipment: dedupedMach,
    all: dedupeList([...dedupedSw, ...dedupedMach]),
  };
}

function extractTradeTestsFromText(corpus: string): Array<{ code: string; label: string }> {
  const found: Array<{ code: string; label: string }> = [];
  const seen = new Set<string>();
  for (const rule of TRADE_TEST_PATTERNS) {
    if (rule.pattern.test(corpus) && !seen.has(rule.code)) {
      seen.add(rule.code);
      found.push({ code: rule.code, label: rule.label });
    }
  }
  return found;
}

function extractStatutoryRegistrationsFromText(corpus: string): Array<{ code: string; label: string }> {
  const found: Array<{ code: string; label: string }> = [];
  const seen = new Set<string>();
  for (const rule of STATUTORY_REGISTRATION_PATTERNS) {
    if (rule.pattern.test(corpus) && !seen.has(rule.code)) {
      seen.add(rule.code);
      found.push({ code: rule.code, label: rule.label });
    }
  }
  return found;
}

function extractPsiraGrade(corpus: string): string | null {
  const m = corpus.match(/\bpsira\s*(?:grade|gr)?\s*([a-e])\b/i);
  if (m) return m[1].toUpperCase();
  const m2 = corpus.match(/\bgrade\s*([a-e])\s*psira\b/i);
  return m2 ? m2[1].toUpperCase() : null;
}

function extractSpecialEquipmentLicences(corpus: string): string[] {
  const licences: string[] = [];
  if (/\b(?:forklift\s*(?:licence|license|cert|ticket)|valid\s*forklift)\b/i.test(corpus)) {
    licences.push('Forklift Licence');
  }
  if (/\b(?:crane\s*(?:licence|license|cert|ticket|operator\s*cert))\b/i.test(corpus)) {
    licences.push('Crane Licence');
  }
  if (/\b(?:reach\s*truck\s*(?:licence|license|cert))\b/i.test(corpus)) {
    licences.push('Reach Truck Licence');
  }
  return licences;
}

function expandSynonymsForTitles(titles: string[], corpus: string): string[] {
  const out = [...titles];
  const hay = `${titles.join(' ')} ${corpus}`.toLowerCase();
  for (const cluster of SEMANTIC_SYNONYM_CLUSTERS) {
    if (cluster.some((term) => hay.includes(term))) {
      for (const term of cluster) {
        out.push(term.replace(/\b\w/g, (ch) => ch.toUpperCase()));
      }
    }
  }
  return dedupeList(out).slice(0, 12);
}

function inferDisciplineFamilies(corpus: string): Array<{ family: string; keywords: string[] }> {
  const matches: Array<{ family: string; keywords: string[] }> = [];
  for (const d of DISCIPLINE_FAMILIES) {
    if (d.pattern.test(corpus)) {
      matches.push({ family: d.family, keywords: d.keywords });
    }
  }
  return matches;
}

function inferTierFromEducationCorpus(corpus: string, mode: 'minimum' | 'highest' = 'highest'): number {
  let s = stripPostAndSalaryGrades(corpus).toLowerCase();
  if (!s.trim()) return 0;
  if (mode === 'minimum') {
    // "Diploma/Degree" or "Diploma or Degree" accepts NQF 6 Diploma as the minimum floor
    s = s.replace(
      /\b(?:national\s+)?diploma\s*(?:\/|\bor\b)\s*(?:bachelor(?:'s)?\s+)?degree\b|\b(?:bachelor(?:'s)?\s+)?degree\s*(?:\/|\bor\b)\s*(?:national\s+)?diploma\b/g,
      'diploma'
    );
  }
  if (/\b(phd|doctorate)\b/.test(s)) return 7;
  if (/\b(masters|mba|msc|mcom|honours|pgdip|ca\(sa\)|nqf\s*(?:8|9|10))\b/.test(s)) return 6;
  if (/\b(bachelor|bcom|bsc|ba\b|btech|beng|llb|degree|nqf\s*7)\b/.test(s)) return 5;
  if (/\b(diploma|ndip|n5|n6|nqf\s*6)\b/.test(s)) return 4;
  if (/\b(higher\s*certificate|n4|ncv\s*(?:level\s*)?4|nqf\s*5)\b/.test(s)) return 3;
  if (/\b(matric|grade\s*12|nsc|senior\s*certificate|nqf\s*4|n[1-3])\b/.test(s)) return 2;
  if (/\b(grade\s*(?:10|11)|abet)\b/.test(s)) return 1;
  return 0;
}

function parseExplicitGradeNum(text: string): number | null {
  const m = stripPostAndSalaryGrades(String(text || '')).match(/\bgrade\s*(10|11|12)\b/i);
  return m ? Number(m[1]) : null;
}

function inferVacancyRequiredTier(vacancy: JobVacancy, ideal: ReturnType<typeof extractIdealCandidateProfileFromVacancy>): number {
  const essentialAcademicText = (ideal.academic || [])
    .filter((a, idx) => idx === 0 || (a.priority !== 'Advantageous' && a.priority !== 'Preferred'))
    .map((a) => `${a.qualification_name} ${a.nqf_level}`)
    .join(' ');
  const minQualText =
    vacancy.minimumQualification || vacancy.deducedRequirements?.minimumQualification || '';
  const step3Edu = vacancy.deducedRequirements?.guidedSteps?.step3?.educationLevel || '';
  const step3Nqf = vacancy.deducedRequirements?.guidedSteps?.step3?.nqfLevel || '';
  const mandatoryReqs = (vacancy.requirements || [])
    .filter((r) => !/\b(advantageous|preferred|desirable|nice to have|bonus)\b/i.test(r))
    .join(' ');

  if (
    vacancy.qualificationRequirements?.discrepancyFlagged &&
    vacancy.qualificationRequirements.minimumNqfLevel > 0
  ) {
    const infNqf = vacancy.qualificationRequirements.minimumNqfLevel;
    return infNqf >= 9 ? 7 : infNqf === 8 ? 6 : infNqf === 7 ? 5 : infNqf === 6 ? 4 : infNqf === 5 ? 3 : infNqf >= 4 ? 2 : 1;
  }

  let tier = 0;
  const minNqf = vacancy.extractedParameters?.qualificationParameters?.minNqfLevel || 0;
  if (minNqf >= 9) tier = 7;
  else if (minNqf === 8) tier = 6;
  else if (minNqf === 7) tier = 5;
  else if (minNqf === 6) tier = 4;
  else if (minNqf === 5) tier = 3;
  else if (minNqf === 4) tier = 2;
  else if (minNqf >= 1) tier = 1;

  // Prefer the stated / essential primary requirement first so higher advantageous supplements never inflate the minimum bar
  const primaryText = `${minQualText} ${vacancy.educationRequired || ''} ${essentialAcademicText}`.trim();
  const primaryTier = inferTierFromEducationCorpus(primaryText, 'minimum');
  if (primaryTier > 0) {
    tier = primaryTier;
  } else {
    const fallbackTier = inferTierFromEducationCorpus(`${mandatoryReqs} ${step3Edu} ${step3Nqf}`, 'minimum');
    if (fallbackTier > tier) tier = fallbackTier;
  }

  return tier;
}

function tierToApproxNqf(tier: number): number | null {
  if (tier >= 7) return 9;
  if (tier === 6) return 8;
  if (tier === 5) return 7;
  if (tier === 4) return 6;
  if (tier === 3) return 5;
  if (tier === 2) return 4;
  if (tier === 1) return 3;
  return null;
}

function parseMinExperienceYears(expText?: string | null): number {
  const s = String(expText || '');
  const rangeMatch = s.match(/(\d+(?:\.\d+)?)\s*(?:-|to|\+)\s*(\d+(?:\.\d+)?)?\s*(?:years?|yrs?)/i);
  if (rangeMatch) return Number(rangeMatch[1]) || 0;
  const singleMatch = s.match(/(\d+(?:\.\d+)?)\s*\+?\s*(?:years?|yrs?)/i);
  if (singleMatch) return Number(singleMatch[1]) || 0;
  return 0;
}

// ---------------------------------------------------------------------------
// 6. Normalizers: Candidate CV -> Canonical & Vacancy -> Canonical
// ---------------------------------------------------------------------------

export function normalizeCandidateToCanonical(resume: ResumeData, candidateUid?: string): CanonicalProfile {
  const params = extractCandidateMatchParameters(resume);
  const deduced = getEffectiveDeducedCandidateProfile(resume);

  const rawExpCorpus = (resume.experience || [])
    .map((e) => `${e.role || ''} ${e.company || ''} ${(e.highlights || []).join(' ')}`)
    .join(' ');
  const rawEduCorpus = (resume.education || [])
    .filter((e) => !isEducationRecordIncomplete(e))
    .map((e) => `${e.level || ''} ${e.qualificationLevel || ''} ${e.degree || ''} ${e.course || ''} ${e.field || ''} ${e.major || ''} ${e.highestLevelObtained || ''} ${e.honors || ''}`)
    .join(' ');
  const rawCertCorpus = [
    ...(resume.certifications || []),
    ...(resume.certificationsTools || []),
    ...(resume.certificationsWorkplace || []),
    ...(resume.certificationsGeneral || []),
    ...(deduced.certificationsAndTraining || []),
    ...(deduced.professionalRegistrations || []),
  ].join(' ');
  const rawProjCorpus = (resume.projects || [])
    .map((p) => `${p.title || ''} ${p.description || ''} ${(p.technologies || []).join(' ')} ${(p.highlights || []).join(' ')}`)
    .join(' ');

  const fullCompletedCorpus = [
    resume.personalInfo?.title || '',
    resume.summary || '',
    rawExpCorpus,
    rawEduCorpus,
    rawCertCorpus,
    rawProjCorpus,
    ...(resume.skills?.technical || []),
    ...(resume.skills?.tools || []),
    ...(resume.certificationsTools || []),
    resume.personalInfo?.drivingLicense || '',
  ]
    .join(' ')
    .replace(/\s+/g, ' ');

  const primaryTitle =
    String(deduced.actualFunctionalRole || deduced.fullJobTitle || resume.personalInfo?.title || '').trim() ||
    params.workExperience.jobTitles[0] ||
    'Candidate';

  const standardizedTitles = expandSynonymsForTitles(
    [
      primaryTitle,
      resume.personalInfo?.title || '',
      ...params.workExperience.jobTitles,
      ...(deduced.alternativePhrasings || []),
    ],
    `${primaryTitle} ${rawExpCorpus}`
  );

  const totalYears = Math.max(params.workExperience.totalYears || 0, deduced.experienceYears || 0);
  const inferredSeniority = inferSeniorityFromText(
    `${primaryTitle} ${deduced.experienceLevel || ''} ${rawExpCorpus}`,
    totalYears
  );

  const hardSkills = dedupeList([
    ...(resume.skills?.technical || []),
    ...(resume.skills?.tools || []),
    ...(resume.certificationsTools || []),
    ...(deduced.deducedStrengths || []),
    ...(deduced.skillsRequired || []),
  ]);
  const softSkills = dedupeList([
    ...(resume.aptitudes || []),
    ...(resume.skills?.soft || []),
    ...(deduced.deducedAptitudes || []),
    ...(deduced.aptitudes || []),
  ]);

  const tools = extractToolsFromText(
    `${fullCompletedCorpus} ${(resume.skills?.tools || []).join(' ')} ${(resume.skills?.technical || []).join(' ')} ${(resume.certificationsTools || []).join(' ')}`,
    [...(resume.skills?.tools || []), ...(resume.skills?.technical || []), ...(resume.certificationsTools || [])]
  );

  // Completed qualifications only!
  const degreesDiplomas: CanonicalQualificationEntry[] = (deduced.academic || [])
    .filter((a) => a.status === 'completed')
    .map((a) => {
      const nqfMatch = String(a.nqf_level || '').match(/(\d+)/);
      const nqfNum = nqfMatch ? Number(nqfMatch[1]) : null;
      const tier =
        nqfNum && nqfNum >= 8
          ? 6
          : nqfNum === 7
          ? 5
          : nqfNum === 6
          ? 4
          : nqfNum === 5
          ? 3
          : nqfNum === 4
          ? 2
          : 1;
      return {
        name: a.qualification_name,
        field: a.field,
        nqf_level: nqfNum,
        formal_tier: tier,
        completed: true,
      };
    });

  // Also ensure direct completed education records are represented if deduced.academic was sparse
  for (const edu of resume.education || []) {
    if (isEducationRecordIncomplete(edu)) continue;
    const label = String(edu.degree || edu.course || edu.qualificationLevel || edu.highestLevelObtained || '').trim();
    if (!label) continue;
    if (!degreesDiplomas.some((d) => d.name.toLowerCase().includes(label.toLowerCase()))) {
      degreesDiplomas.push({
        name: label,
        field: edu.major || edu.stream || edu.field || undefined,
        nqf_level: deduced.nqfLevel || null,
        formal_tier: deduced.formalTier || 2,
        completed: true,
      });
    }
  }

  const completedQualText = `${rawEduCorpus} ${rawCertCorpus} ${rawExpCorpus}`;
  const tradeTests = dedupeList(extractTradeTestsFromText(completedQualText).map((t) => t.label));

  const normLic = params.drivingLicense.hasLicense ? [params.drivingLicense.codeLabel] : [];
  const equipLicences = extractSpecialEquipmentLicences(`${rawCertCorpus} ${rawExpCorpus} ${resume.personalInfo?.drivingLicense || ''}`);
  const licences = dedupeList([...normLic, ...equipLicences]);

  const registrations = dedupeList([
    ...(deduced.professionalRegistrations || []),
    ...extractStatutoryRegistrationsFromText(`${completedQualText} ${resume.personalInfo?.title || ''}`).map((r) => r.label),
  ]);

  const certifications = dedupeList([
    ...(resume.certifications || []),
    ...(resume.certificationsWorkplace || []),
    ...(resume.certificationsGeneral || []),
    ...(deduced.certificationsAndTraining || []),
  ]);

  // A verified Red Seal / Section 13 / Section 26D Trade Test is an NQF 4-6 artisan credential
  let highestTier = Math.max(0, deduced.formalTier || params.highestNqfTier || 0);
  if (tradeTests.length > 0) {
    highestTier = Math.max(highestTier, 4);
  }
  const highestNqfLevel = deduced.nqfLevel ?? tierToApproxNqf(highestTier);

  const city = String(deduced.city || resume.personalInfo?.city || '').trim();
  const province = String(deduced.province || '').trim();
  const relocationWilling = Boolean(
    /\b(willing to relocate|open to relocation|relocate|nationwide|anywhere in sa|any province)\b/i.test(
      `${resume.summary || ''} ${resume.personalInfo?.location || ''}`
    )
  );

  return {
    entity_type: 'candidate',
    entity_id: candidateUid || 'candidate-session',
    job_titles: {
      primary_title: primaryTitle,
      standardized_titles: standardizedTitles,
      inferred_seniority: inferredSeniority,
    },
    skills: {
      hard: hardSkills,
      soft: softSkills,
    },
    tools,
    qualifications: {
      degrees_diplomas: degreesDiplomas,
      trade_tests: tradeTests,
      licences,
      certifications,
      registrations,
      highest_nqf_tier: highestTier,
      highest_nqf_level: highestNqfLevel,
      completed_only: true,
    },
    experience_years: {
      total_years: totalYears,
      role_relevant_years: totalYears,
    },
    location: {
      city,
      province,
      work_type: 'Any',
      relocation_willing: relocationWilling,
    },
    hard_requirements: [],
  };
}

export function normalizeVacancyToCanonical(vacancy: JobVacancy): CanonicalProfile {
  const ideal = extractIdealCandidateProfileFromVacancy(vacancy);
  const deduced = vacancy.deducedRequirements;
  const reqText = (vacancy.requirements || []).join(' | ');
  const minQualText =
    vacancy.minimumQualification ||
    deduced?.minimumQualification ||
    deduced?.academic?.[0]?.concise_label ||
    deduced?.academic?.[0]?.qualification_name ||
    '';
  const step3EduText = deduced?.guidedSteps?.step3?.educationLevel || '';
  const step3DetailText = deduced?.guidedSteps?.step3?.formattedAnswer || '';
  const extractedTools = vacancy.extractedParameters?.skillsRequired?.toolsAndSoftware || [];
  const idealQualFallback =
    minQualText || step3EduText || ideal.academic?.[0]?.qualification_name || vacancy.educationRequired || 'Relevant Qualification';

  const fullCorpus = [
    vacancy.title,
    vacancy.actualFunctionalRole || '',
    minQualText,
    vacancy.educationRequired,
    vacancy.licenseRequired || '',
    vacancy.experienceRequired,
    reqText,
    (vacancy.skills || []).join(' '),
    (vacancy.niceToHaveSkills || []).join(' '),
    (vacancy.responsibilities || []).join(' '),
    vacancy.description || '',
    step3EduText,
    step3DetailText,
  ]
    .join(' ')
    .replace(/\s+/g, ' ');

  const primaryTitle = String(
    vacancy.actualFunctionalRole || ideal.actualFunctionalRole || ideal.fullJobTitle || vacancy.title || ''
  ).trim();
  const standardizedTitles = expandSynonymsForTitles(
    [
      primaryTitle,
      vacancy.title,
      ...(ideal.alternativePhrasings || []),
      ...(vacancy.extractedParameters?.experienceParameters?.jobTitles || []),
    ],
    fullCorpus
  );

  const minYears = Math.max(
    parseMinExperienceYears(vacancy.experienceRequired),
    parseMinExperienceYears(deduced?.experienceLevel),
    vacancy.extractedParameters?.experienceParameters?.minYears || 0
  );
  const inferredSeniority = inferSeniorityFromText(
    `${vacancy.jobLevel || ''} ${primaryTitle} ${deduced?.experienceLevel || ''} ${vacancy.experienceRequired || ''}`,
    minYears
  );

  const hardSkills = dedupeList([
    ...(deduced?.skillsRequired || []),
    ...(vacancy.requiredSkills || []),
    ...(vacancy.skills || []),
    ...(ideal.skillsRequired || []),
    ...(ideal.domainCompetencies || []),
  ]);
  const softSkills = dedupeList([
    ...(deduced?.aptitudes || []),
    ...(ideal.aptitudes || []),
    ...(vacancy.niceToHaveSkills || []),
  ]);

  const tools = extractToolsFromText(
    `${fullCorpus} ${extractedTools.join(' ')} ${(deduced?.skillsRequired || []).join(' ')}`,
    extractedTools
  );

  const requiredTier = inferVacancyRequiredTier(vacancy, ideal);
  const requiredNqf = tierToApproxNqf(requiredTier);

  const titleHardSignals = /\b(red\s*seal|trade\s*test|ca\s*\(\s*sa\s*\)|chartered\s*accountant|registered\s*nurse|code\s*(?:10|14)|pr\.?\s*eng|admitted\s*attorney)\b/i.test(
    vacancy.title || ''
  )
    ? vacancy.title
    : '';

  const deducedAcademicBlock = (deduced?.academic || [])
    .map((a) => `${a.qualification_name || ''} ${a.nqf_level || ''}`.trim())
    .filter(Boolean)
    .join(' | ');
  const deducedRegBlock = (deduced?.professionalRegistrations || []).join(' | ');

  const filteredVacReqs = excludeCompetenciesAndAptitudesFromRequirements(
    (vacancy.requirements || []).filter((r) => !/\b(advantageous|preferred|desirable|nice to have|bonus)\b/i.test(r)),
    dedupeList([
      ...hardSkills,
      ...(tools.all || []),
      ...(vacancy.extractedParameters?.skillsRequired?.hardAndTechnical || []),
      ...(vacancy.extractedParameters?.skillsRequired?.toolsAndSoftware || []),
      ...(vacancy.extractedParameters?.skillsRequired?.regulatoryKnowledge || []),
    ]),
    dedupeList([
      ...softSkills,
      ...(vacancy.extractedParameters?.skillsRequired?.softAndBehavioral || []),
    ]),
    dedupeList([
      ...(vacancy.skills || []),
      ...(vacancy.requiredSkills || []),
      ...((vacancy as Record<string, any>).preferredSkills || []),
      ...(vacancy.niceToHaveSkills || []),
    ])
  );

  const mandatoryBlock = [
    titleHardSignals,
    minQualText,
    deducedAcademicBlock,
    deducedRegBlock,
    vacancy.educationRequired || '',
    vacancy.licenseRequired || '',
    ...filteredVacReqs,
    step3EduText,
    step3DetailText,
    // Only scan description lines that look like explicit requirements
    ...String(vacancy.description || '')
      .split(/[.\n;]/)
      .filter((s) => /\b(must have|required|mandatory|essential|prerequisite|minimum|valid\s+code|red\s*seal|registered\s+with|sanc|saica|psira|ecsa|hpcsa|sapc|lpc|sacpcmp|sace|trade\s*test|samtrac|comsoc|working\s+at\s+heights)\b/i.test(s)),
  ]
    .filter(Boolean)
    .join(' | ');

  const tradeTests = extractTradeTestsFromText(mandatoryBlock);
  const registrations = extractStatutoryRegistrationsFromText(mandatoryBlock);

  // Build strict hard_requirements items flagged with is_hard_gate: true
  const hardRequirements: HardRequirementGateItem[] = [];

  // A. Mandatory Qualification Gate
  if (requiredTier >= 1) {
    const families = inferDisciplineFamilies(
      `${minQualText} ${vacancy.title} ${vacancy.educationRequired} ${reqText} ${step3EduText}`
    );
    const reqFields = dedupeList(families.flatMap((f) => f.keywords));
    const hasAdvantageOnlyEdu =
      /\b(degree|diploma)\s+(?:would\s+be\s+an\s+advantage|preferred|advantageous|desirable)\b/i.test(mandatoryBlock) &&
      requiredTier >= 4 &&
      !minQualText;

    const resolvedGateReq =
      minQualText && !/^(unclear|not specified|relevant qualification|see posting|see deduced)/i.test(minQualText)
        ? minQualText
        : vacancy.educationRequired && !/^(unclear|not specified|relevant qualification|see posting|see deduced)/i.test(vacancy.educationRequired)
        ? vacancy.educationRequired
        : idealQualFallback;

    hardRequirements.push({
      id: 'gate-qualification',
      category: 'qualification',
      requirement: resolvedGateReq,
      is_hard_gate: !hasAdvantageOnlyEdu,
      required_nqf_tier: requiredTier,
      required_field_keywords: requiredTier >= 3 ? reqFields : [],
    });
  }

  // B. Mandatory Trade Test Gate
  for (const tt of tradeTests) {
    hardRequirements.push({
      id: `gate-${tt.code.toLowerCase()}`,
      category: 'trade_test',
      requirement: tt.label,
      is_hard_gate: true,
      required_code: tt.code,
    });
  }

  // C. Mandatory Driving / Machinery Licence Gate
  const licSource = `${vacancy.licenseRequired || ''} | ${mandatoryBlock}`;
  const explicitLicReq = normalizeDrivingLicenseClass(vacancy.licenseRequired || '');
  const hasMandatoryDriverSentence =
    /\b(code\s*(?:8|10|14)|\b(?:eb|c1|ec1?)\b|driver'?s?\s*licen[cs]e|driving\s*licen[cs]e|prdp|pdp)\b/i.test(licSource) &&
    !/\b(driver'?s?\s*licen[cs]e.*?(?:advantage|preferred|bonus|desirable))\b/i.test(licSource);

  if (explicitLicReq.hasLicense || hasMandatoryDriverSentence) {
    const parsedFromMandatory = explicitLicReq.hasLicense
      ? explicitLicReq
      : normalizeDrivingLicenseClass(licSource);
    if (parsedFromMandatory.hasLicense) {
      hardRequirements.push({
        id: 'gate-driving-licence',
        category: 'licence',
        requirement: parsedFromMandatory.codeLabel,
        is_hard_gate: true,
        required_code: parsedFromMandatory.codeLabel,
      });
    }
  }

  for (const equipLic of extractSpecialEquipmentLicences(mandatoryBlock)) {
    hardRequirements.push({
      id: `gate-equip-${equipLic.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
      category: 'licence',
      requirement: equipLic,
      is_hard_gate: true,
      required_code: equipLic,
    });
  }

  // D. Mandatory Statutory / Professional Registration Gate
  for (const reg of registrations) {
    const psiraGrade = reg.code === 'PSIRA' ? extractPsiraGrade(mandatoryBlock) : null;
    hardRequirements.push({
      id: `gate-reg-${reg.code.toLowerCase()}`,
      category: 'registration',
      requirement: psiraGrade ? `PSIRA Grade ${psiraGrade}` : reg.label,
      is_hard_gate: true,
      required_code: psiraGrade ? `PSIRA_${psiraGrade}` : reg.code,
    });
  }

  // D2. Mandatory Occupational Safety / Regulatory Certification Gates
  const mandatoryCertPatterns: Array<{ code: string; label: string; pattern: RegExp }> = [
    { code: 'SAMTRAC', label: 'SAMTRAC / COMSOC Safety Certificate', pattern: /\b(samtrac|comsoc)\b/i },
    { code: 'WORKING_AT_HEIGHTS', label: 'Working at Heights Certification', pattern: /\bworking\s+at\s+heights\b/i },
    { code: 'FIRST_AID', label: 'First Aid Level 1–3 Certificate', pattern: /\bfirst\s+aid\s*(?:level\s*[1-3])?\b/i },
    { code: 'FAIS_RE', label: 'FAIS RE5 / RE1 Certificate', pattern: /\b(?:fais|re5|re1)\b/i },
  ];
  for (const mc of mandatoryCertPatterns) {
    if (mc.pattern.test(mandatoryBlock)) {
      hardRequirements.push({
        id: `gate-cert-${mc.code.toLowerCase()}`,
        category: 'certification',
        requirement: mc.label,
        is_hard_gate: true,
        required_code: mc.label,
      });
    }
  }

  // E. Secondary Hard Constraints (Security Clearance / Location Restriction)
  if (/\b(clear\s+criminal\s+record|no\s+criminal\s+record|saps\s+clearance|security\s+clearance|background\s+vetting\s+mandatory)\b/i.test(mandatoryBlock)) {
    hardRequirements.push({
      id: 'gate-security-clearance',
      category: 'security_clearance',
      requirement: 'Clean Criminal Record / Security Clearance',
      is_hard_gate: true,
      required_code: 'CLEAR_RECORD',
    });
  }

  if (
    vacancy.workType === 'On-site' &&
    /\b(local\s+residents?\s+only|must\s+reside\s+in|strictly\s+based\s+in|residing\s+within)\b/i.test(mandatoryBlock)
  ) {
    hardRequirements.push({
      id: 'gate-location-restriction',
      category: 'location_restriction',
      requirement: `Must reside in ${vacancy.city || vacancy.province}`,
      is_hard_gate: true,
      required_code: vacancy.province || vacancy.city,
    });
  }

  return {
    entity_type: 'vacancy',
    entity_id: vacancy.id,
    job_titles: {
      primary_title: primaryTitle,
      standardized_titles: standardizedTitles,
      inferred_seniority: inferredSeniority,
    },
    skills: {
      hard: hardSkills,
      soft: softSkills,
    },
    tools,
    qualifications: {
      degrees_diplomas:
        requiredTier >= 2
          ? [
              {
                name: vacancy.educationRequired || idealQualFallback,
                field: inferDisciplineFamilies(mandatoryBlock)[0]?.family,
                nqf_level: requiredNqf,
                formal_tier: requiredTier,
                completed: true,
              },
            ]
          : [],
      trade_tests: tradeTests.map((t) => t.label),
      licences: dedupeList([
        ...(explicitLicReq.hasLicense ? [explicitLicReq.codeLabel] : []),
        ...extractSpecialEquipmentLicences(mandatoryBlock),
      ]),
      certifications: dedupeList(ideal.certificationsAndTraining || []),
      registrations: registrations.map((r) => r.label),
      highest_nqf_tier: requiredTier,
      highest_nqf_level: requiredNqf,
      completed_only: true,
    },
    experience_years: {
      total_years: minYears,
      role_relevant_years: minYears,
    },
    location: {
      city: String(vacancy.city || '').trim(),
      province: String(vacancy.province || '').trim(),
      work_type: vacancy.workType || 'On-site',
      relocation_willing: false,
    },
    hard_requirements: hardRequirements,
  };
}

// ---------------------------------------------------------------------------
// 7. Strict Binary Pre-Scoring Qualification Gate & Secondary Filtering
// ---------------------------------------------------------------------------

function evaluateStep2HardBinaryGates(
  candidate: CanonicalProfile,
  vacancy: CanonicalProfile
): { passed: boolean; checked: GateCheckAuditEntry[]; failedReasons: string[] } {
  const checked: GateCheckAuditEntry[] = [];
  const failedReasons: string[] = [];

  const hardGates = vacancy.hard_requirements.filter(
    (g) =>
      g.is_hard_gate &&
      g.category !== 'security_clearance' &&
      g.category !== 'location_restriction'
  );

  const candCompletedEduText = [
    ...candidate.qualifications.degrees_diplomas.map((d) => `${d.name} ${d.field || ''}`),
    ...candidate.qualifications.trade_tests,
    ...candidate.qualifications.certifications,
    ...candidate.qualifications.registrations,
  ]
    .join(' ')
    .toLowerCase();

  for (const gate of hardGates) {
    if (gate.category === 'qualification') {
      const reqTier = gate.required_nqf_tier || 0;
      const candTier = candidate.qualifications.highest_nqf_tier || 0;

      if (candTier < reqTier) {
        const reason = `Candidate highest completed qualification tier (${candTier}) is below mandatory requirement (${reqTier}: ${gate.requirement}). Incomplete or enrolled qualifications are not accepted.`;
        checked.push({
          gateId: gate.id,
          category: gate.category,
          requirement: gate.requirement,
          is_hard_gate: true,
          passed: false,
          candidateEvidence:
            candidate.qualifications.degrees_diplomas.map((d) => d.name).join(', ') ||
            'No completed qualification on CV',
          reason,
        });
        failedReasons.push(reason);
        continue;
      }

      // Check Grade 10 vs Grade 11 vs Grade 12 hierarchy (Grade 12 / Matric or higher tertiary automatically satisfies Grade 10/11)
      const reqGradeNum = parseExplicitGradeNum(gate.requirement);
      if (reqGradeNum !== null && candTier < 2) {
        const candGradeNum = parseExplicitGradeNum(candCompletedEduText);
        if (candGradeNum !== null && candGradeNum < reqGradeNum) {
          const reason = `Candidate highest high school grade (Grade ${candGradeNum}) is below mandatory requirement (Grade ${reqGradeNum}).`;
          checked.push({
            gateId: gate.id,
            category: gate.category,
            requirement: gate.requirement,
            is_hard_gate: true,
            passed: false,
            candidateEvidence: `Grade ${candGradeNum}`,
            reason,
          });
          failedReasons.push(reason);
          continue;
        }
      }

      // Check field/discipline compatibility whenever post-school tertiary OR specialized family is detected
      const vacFamilies = inferDisciplineFamilies(
        `${gate.requirement} ${vacancy.job_titles.primary_title}`
      );
      const specializedFamilySet = new Set([
        'accounting_finance',
        'software_it',
        'electrical_engineering',
        'mechanical_engineering',
        'process_chemical',
        'healthcare_nursing',
        'healthcare_medicine',
        'healthcare_pharmacy',
        'healthcare_allied',
        'education_teaching',
        'civil_construction',
        'law_legal',
        'human_resources',
        'supply_chain_logistics',
        'marketing_comms',
        'hospitality_tourism',
        'agriculture_env',
        'sheq_safety',
        'mining_geology',
        'social_community',
      ]);
      const hasSpecializedVacFamily = vacFamilies.some((f) => specializedFamilySet.has(f.family));
      if ((reqTier >= 3 || hasSpecializedVacFamily) && vacFamilies.length > 0) {
        // Prefer qualifications whose individual tier satisfies reqTier when available, otherwise use full completed edu text
        const tierQualifiedTexts = candidate.qualifications.degrees_diplomas
          .filter((d) => (d.formal_tier || candTier) >= reqTier)
          .map((d) => `${d.name} ${d.field || ''}`)
          .join(' ')
          .toLowerCase();
        const eduMatchCorpus = tierQualifiedTexts.trim() ? tierQualifiedTexts : candCompletedEduText;

        const candFamilies = inferDisciplineFamilies(eduMatchCorpus);
        const anyFamilyMatch = vacFamilies.some((vf) => {
          if (candFamilies.some((cf) => cf.family === vf.family)) return true;
          const compat = COMPATIBLE_DISCIPLINE_FAMILIES[vf.family] || [];
          return compat.some((compatFam) => candFamilies.some((cf) => cf.family === compatFam));
        });
        const vacKeywords = vacFamilies.flatMap((f) => f.keywords);
        const directKeywordHit = vacKeywords.some((kw) => eduMatchCorpus.includes(kw));
        const isGenericBusinessVacancy =
          !hasSpecializedVacFamily &&
          /\b(general\s+worker|general\s+assistant|office\s+admin|administrative\s+assistant|retail\s+sales|customer\s+service|call\s+centre|receptionist|cashier|store\s+assistant)\b/i.test(
            `${vacancy.job_titles.primary_title} ${gate.requirement}`
          );
        if (!anyFamilyMatch && !directKeywordHit && (hasSpecializedVacFamily || !isGenericBusinessVacancy)) {
          const candDesc =
            candFamilies.length > 0
              ? candFamilies.map((f) => f.family).join(', ')
              : candidate.qualifications.degrees_diplomas.map((d) => d.name).join(', ') || 'Unspecified field';
          const reason = `Candidate completed field (${candDesc}) does not match mandatory discipline (${vacFamilies.map((f) => f.family).join(', ')}).`;
          checked.push({
            gateId: gate.id,
            category: gate.category,
            requirement: gate.requirement,
            is_hard_gate: true,
            passed: false,
            candidateEvidence: candidate.qualifications.degrees_diplomas.map((d) => d.name).join(', ') || 'None',
            reason,
          });
          failedReasons.push(reason);
          continue;
        }
      }

      checked.push({
        gateId: gate.id,
        category: gate.category,
        requirement: gate.requirement,
        is_hard_gate: true,
        passed: true,
        candidateEvidence:
          candidate.qualifications.degrees_diplomas.map((d) => d.name).join(', ') ||
          `Completed tier ${candTier}`,
        reason: 'Completed qualification satisfies mandatory tier & domain gate.',
      });
    } else if (gate.category === 'trade_test') {
      const candTrades = extractTradeTestsFromText(candCompletedEduText).map((t) => t.code);
      const hasRedSeal = candTrades.includes('TRADE_RED_SEAL');
      const reqCode = gate.required_code || 'TRADE_RED_SEAL';

      let passed = false;
      if (reqCode === 'TRADE_RED_SEAL') {
        passed = candTrades.length > 0;
      } else {
        passed = candTrades.includes(reqCode) || (hasRedSeal && candCompletedEduText.includes(reqCode.replace('TRADE_', '').toLowerCase()));
      }

      const reason = passed
        ? `Verified ${gate.requirement} found on candidate profile.`
        : `Missing mandatory trade test / artisan qualification: ${gate.requirement}.`;
      checked.push({
        gateId: gate.id,
        category: gate.category,
        requirement: gate.requirement,
        is_hard_gate: true,
        passed,
        candidateEvidence: candidate.qualifications.trade_tests.join(', ') || 'None',
        reason,
      });
      if (!passed) failedReasons.push(reason);
    } else if (gate.category === 'licence') {
      const reqCode = String(gate.required_code || gate.requirement);
      const isVehicleLicence = /\b(code|prdp|eb|c1|ec|\bb\b|driver'?s?\s*licen[cs]e|driving\s*licen[cs]e)\b/i.test(reqCode);

      if (isVehicleLicence) {
        const reqLic = normalizeDrivingLicenseClass(reqCode);
        const candLicRaw = candidate.qualifications.licences.join(' ');
        const candLic = normalizeDrivingLicenseClass(candLicRaw);
        const meetsCodeHierarchy = candLic.hasLicense && candLic.rank >= reqLic.rank;
        const meetsPrdp = !reqLic.hasPrdp || candLic.hasPrdp;
        const passed = meetsCodeHierarchy && meetsPrdp;

        const reason = passed
          ? `Candidate licence (${candLic.codeLabel}) meets or exceeds required ${reqLic.codeLabel}.`
          : `Mandatory licence not met: requires ${reqLic.codeLabel}, candidate holds ${candLic.codeLabel || 'None'}.`;

        checked.push({
          gateId: gate.id,
          category: gate.category,
          requirement: gate.requirement,
          is_hard_gate: false,
          passed,
          candidateEvidence: candidate.qualifications.licences.join(', ') || 'None',
          reason,
        });
      } else {
        // Equipment licence (Forklift, Crane, Reach Truck) — audited non-halting check
        const needle = reqCode.toLowerCase().replace(/\s*licen[cs]e/i, '').trim();
        const candHay = [
          ...candidate.qualifications.licences,
          ...candidate.qualifications.certifications,
          ...candidate.tools.machinery_and_equipment,
        ]
          .join(' ')
          .toLowerCase();
        const passed = candHay.includes(needle);
        const reason = passed
          ? `Candidate holds required ${gate.requirement}.`
          : `Missing equipment licence: ${gate.requirement}.`;
        checked.push({
          gateId: gate.id,
          category: gate.category,
          requirement: gate.requirement,
          is_hard_gate: false,
          passed,
          candidateEvidence: candidate.qualifications.licences.join(', ') || 'None',
          reason,
        });
      }
    } else if (gate.category === 'registration') {
      const reqCode = String(gate.required_code || gate.requirement);
      const candRegs = extractStatutoryRegistrationsFromText(candCompletedEduText).map((r) => r.code);
      let passed = false;

      if (reqCode.startsWith('PSIRA_')) {
        const reqGrade = reqCode.replace('PSIRA_', ''); // A is highest, E is lowest
        const hasPsira = candRegs.includes('PSIRA');
        const candGrade = extractPsiraGrade(candCompletedEduText);
        if (hasPsira && candGrade) {
          passed = candGrade.charCodeAt(0) <= reqGrade.charCodeAt(0);
        } else {
          passed = false;
        }
      } else {
        passed = candRegs.includes(reqCode);
      }

      const reason = passed
        ? `Candidate holds active registration matching ${gate.requirement}.`
        : `Missing statutory registration: ${gate.requirement}.`;

      checked.push({
        gateId: gate.id,
        category: gate.category,
        requirement: gate.requirement,
        is_hard_gate: false,
        passed,
        candidateEvidence: candidate.qualifications.registrations.join(', ') || 'None',
        reason,
      });
    } else if (gate.category === 'certification') {
      const targetTokens = normalizeLexToken(gate.required_code || gate.requirement)
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !/certificate|certification|safety|level/.test(w));
      const candCertHay = [
        ...candidate.qualifications.certifications,
        ...candidate.qualifications.registrations,
        ...candidate.skills.hard,
        ...candidate.tools.all,
      ]
        .join(' ')
        .toLowerCase();
      const passed =
        targetTokens.length === 0
          ? candCertHay.includes(normalizeLexToken(gate.requirement))
          : targetTokens.some((tok) => new RegExp(`\\b${tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(candCertHay));
      const reason = passed
        ? `Candidate holds required certification matching ${gate.requirement}.`
        : `Missing certification: ${gate.requirement}.`;
      checked.push({
        gateId: gate.id,
        category: gate.category,
        requirement: gate.requirement,
        is_hard_gate: false,
        passed,
        candidateEvidence: candidate.qualifications.certifications.join(', ') || 'None',
        reason,
      });
    }
  }

  // Informational experience threshold check (scored in Relevant Experience; prerequisite gate uses only isolated qualifications)
  const reqExpYears = vacancy.experience_years.role_relevant_years || 0;
  const candExpYears = candidate.experience_years.role_relevant_years || 0;
  if (reqExpYears >= 3) {
    const minAcceptableYears = Math.max(1, Math.floor(reqExpYears * 0.4));
    const expPassed = candExpYears >= minAcceptableYears;
    const expReason = expPassed
      ? `Candidate experience (${candExpYears} yrs) meets threshold for ${reqExpYears}+ yr role.`
      : `Experience delta: role notes ${reqExpYears}+ years, CV shows ${candExpYears} year(s).`;
    checked.push({
      gateId: 'gate-experience-seniority',
      category: 'experience',
      requirement: `${reqExpYears}+ years relevant experience`,
      is_hard_gate: false,
      passed: expPassed,
      candidateEvidence: `${candExpYears} year(s)`,
      reason: expReason,
    });
  }

  return {
    passed: failedReasons.length === 0,
    checked,
    failedReasons,
  };
}

function evaluateStep3SecondaryConstraints(
  candidate: CanonicalProfile,
  vacancy: CanonicalProfile,
  config: SecondaryFilterConfig
): { passed: boolean; checked: GateCheckAuditEntry[]; failedReasons: string[] } {
  const checked: GateCheckAuditEntry[] = [];
  const failedReasons: string[] = [];

  const secondaryGates = vacancy.hard_requirements.filter(
    (g) => g.category === 'security_clearance' || g.category === 'location_restriction'
  );

  for (const gate of secondaryGates) {
    if (gate.category === 'security_clearance' && config.enforceSecurityClearance !== false) {
      // Pass unless CV explicitly indicates criminal conviction / adverse status or strictMode requires explicit cert
      const candHay = [
        ...candidate.qualifications.certifications,
        ...candidate.qualifications.registrations,
      ]
        .join(' ')
        .toLowerCase();
      const hasExplicitCert = /\b(clear\s*criminal|saps\s*clearance|security\s*clearance|psira)\b/.test(candHay);
      const passed = config.strictMode ? hasExplicitCert : true;
      const reason = passed
        ? hasExplicitCert
          ? 'Security clearance / PSIRA verified on profile.'
          : 'Secondary security clearance flagged for employer verification.'
        : 'Strict mode: explicit criminal/security clearance certificate required.';
      checked.push({
        gateId: gate.id,
        category: gate.category,
        requirement: gate.requirement,
        is_hard_gate: gate.is_hard_gate,
        passed,
        candidateEvidence: hasExplicitCert ? 'Clearance / PSIRA noted' : 'Pending declaration',
        reason,
      });
      if (!passed) failedReasons.push(reason);
    } else if (gate.category === 'location_restriction' && config.enforceStrictLocation) {
      const vacProv = vacancy.location.province.toLowerCase();
      const vacCity = vacancy.location.city.toLowerCase();
      const candProv = candidate.location.province.toLowerCase();
      const candCity = candidate.location.city.toLowerCase();
      const matched =
        candidate.location.relocation_willing ||
        (vacCity && candCity && (candCity.includes(vacCity) || vacCity.includes(candCity))) ||
        (vacProv && candProv && candProv === vacProv);
      const reason = matched
        ? 'Candidate meets mandatory location/residency constraint.'
        : `Mandatory local residency not met: vacancy requires ${vacancy.location.city || vacancy.location.province}.`;
      checked.push({
        gateId: gate.id,
        category: gate.category,
        requirement: gate.requirement,
        is_hard_gate: true,
        passed: Boolean(matched),
        candidateEvidence: `${candidate.location.city || 'Unspecified'}, ${candidate.location.province || 'Unspecified'}`,
        reason,
      });
      if (!matched) failedReasons.push(reason);
    }
  }

  return {
    passed: failedReasons.length === 0,
    checked,
    failedReasons,
  };
}

// ---------------------------------------------------------------------------
// 8. Step 4A: Lexical / Keyword Matching (Tools, Machinery, Licence Codes, Hard Skills)
// ---------------------------------------------------------------------------

function normalizeLexToken(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9+#./\s-]/g, ' ').replace(/\s+/g, ' ').trim();
}

function evaluateLexicalKeywordMatching(
  candidate: CanonicalProfile,
  vacancy: CanonicalProfile
): { score: number; matchedKeywords: string[]; missingKeywords: string[] } {
  const candidateBag = [
    ...candidate.tools.all,
    ...candidate.skills.hard,
    ...candidate.skills.soft,
    ...candidate.qualifications.licences,
    ...candidate.qualifications.trade_tests,
    ...candidate.qualifications.certifications,
    ...candidate.qualifications.registrations,
    ...candidate.job_titles.standardized_titles,
    ...candidate.qualifications.degrees_diplomas.map((d) => `${d.name} ${d.field || ''}`),
  ]
    .map(normalizeLexToken)
    .filter(Boolean);

  const candidateCorpus = candidateBag.join(' | ');

  // Critical industry targets from vacancy
  const criticalTerms = dedupeList([
    ...vacancy.tools.all,
    ...vacancy.qualifications.licences,
    ...vacancy.qualifications.trade_tests,
    ...vacancy.qualifications.registrations,
    ...vacancy.skills.hard,
    vacancy.job_titles.primary_title,
  ]);

  if (criticalTerms.length === 0) {
    return { score: 80, matchedKeywords: [], missingKeywords: [] };
  }

  const matchedKeywords: string[] = [];
  const missingKeywords: string[] = [];

  for (const term of criticalTerms) {
    const norm = normalizeLexToken(term);
    if (!norm) continue;

    // For short alphanumeric codes (<= 4 chars), require strict token/word-boundary match
    if (norm.length <= 4 && !norm.includes(' ')) {
      const escaped = norm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const tokenMatch = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(candidateCorpus);
      if (tokenMatch) {
        matchedKeywords.push(term);
      } else {
        missingKeywords.push(term);
      }
      continue;
    }

    // Exact phrase match first, then multi-word token overlap (>= 65%)
    if (candidateCorpus.includes(norm)) {
      matchedKeywords.push(term);
      continue;
    }

    const words = norm.split(/\s+/).filter((w) => w.length >= 3);
    if (words.length >= 2) {
      const hitCount = words.filter((w) => candidateCorpus.includes(w)).length;
      if (hitCount / words.length >= 0.65) {
        matchedKeywords.push(term);
        continue;
      }
    }

    missingKeywords.push(term);
  }

  const ratio = matchedKeywords.length / criticalTerms.length;
  const score = Math.max(0, Math.min(100, Math.round(ratio * 100)));

  return {
    score,
    matchedKeywords: dedupeList(matchedKeywords).slice(0, 20),
    missingKeywords: dedupeList(missingKeywords).slice(0, 15),
  };
}

// ---------------------------------------------------------------------------
// 9. Step 4B: Semantic Embedding Similarity (gemini-embedding-2 + Concept Fallback)
// ---------------------------------------------------------------------------

const embeddingVectorCache = new Map<string, { vector: number[]; ts: number }>();
const EMBEDDING_CACHE_MAX = 1500;
const EMBEDDING_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

function getAiClientForEmbeddings(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function buildCanonicalSemanticText(profile: CanonicalProfile): string {
  return [
    `Role titles: ${profile.job_titles.standardized_titles.join(', ')} (${profile.job_titles.inferred_seniority})`,
    `Qualifications: ${profile.qualifications.degrees_diplomas.map((d) => d.name).join(', ')}`,
    profile.qualifications.trade_tests.length > 0 ? `Trade tests: ${profile.qualifications.trade_tests.join(', ')}` : '',
    profile.qualifications.registrations.length > 0 ? `Registrations: ${profile.qualifications.registrations.join(', ')}` : '',
    profile.qualifications.licences.length > 0 ? `Licences: ${profile.qualifications.licences.join(', ')}` : '',
    profile.tools.all.length > 0 ? `Tools & Machinery: ${profile.tools.all.join(', ')}` : '',
    profile.skills.hard.length > 0 ? `Hard skills: ${profile.skills.hard.slice(0, 20).join(', ')}` : '',
    profile.skills.soft.length > 0 ? `Soft skills: ${profile.skills.soft.slice(0, 10).join(', ')}` : '',
    `Experience years: ${profile.experience_years.role_relevant_years}`,
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, 2200);
}

function cosineSimilarity(vecA: number[], vecB: number[]): number {
  if (vecA.length === 0 || vecA.length !== vecB.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    dot += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom <= 0) return 0;
  return dot / denom;
}

function computeDeterministicConceptVectorScore(
  candidate: CanonicalProfile,
  vacancy: CanonicalProfile
): { score: number; cosineSimilarity: number } {
  const buildConceptTokens = (p: CanonicalProfile): Map<string, number> => {
    const weights = new Map<string, number>();
    const addToken = (tok: string, w: number) => {
      const clean = tok.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (clean.length < 2) return;
      weights.set(clean, Math.max(weights.get(clean) || 0, w));
    };

    const rawCorpus = [
      p.job_titles.primary_title,
      ...p.job_titles.standardized_titles,
      ...p.skills.hard,
      ...p.skills.soft,
      ...p.tools.all,
      ...p.qualifications.certifications,
    ]
      .join(' ')
      .toLowerCase();

    for (const word of rawCorpus.split(/[^a-z0-9]+/)) {
      addToken(word, 1);
    }

    // Add canonical concept cluster IDs so synonyms (e.g. "Process Controller" <-> "Plant Operator") share orthogonal concept dimensions
    SEMANTIC_SYNONYM_CLUSTERS.forEach((cluster, idx) => {
      if (cluster.some((phrase) => rawCorpus.includes(phrase))) {
        addToken(`__concept_cluster_${idx}`, 3.5);
        for (const phrase of cluster) {
          for (const w of phrase.split(/\s+/)) addToken(w, 0.8);
        }
      }
    });

    // Add discipline family dimensions
    for (const fam of inferDisciplineFamilies(rawCorpus)) {
      addToken(`__discipline_${fam.family}`, 2.5);
    }

    return weights;
  };

  const vecA = buildConceptTokens(candidate);
  const vecB = buildConceptTokens(vacancy);
  let dot = 0;
  let magA = 0;
  let magB = 0;

  for (const [k, wA] of vecA.entries()) {
    magA += wA * wA;
    const wB = vecB.get(k);
    if (wB) dot += wA * wB;
  }
  for (const wB of vecB.values()) {
    magB += wB * wB;
  }

  const cos = magA > 0 && magB > 0 ? dot / (Math.sqrt(magA) * Math.sqrt(magB)) : 0;
  // Calibrate concept cosine to 0-100 scale cleanly
  const calibrated = Math.max(0, Math.min(100, Math.round(Math.min(1, cos * 1.35) * 100)));
  return { score: calibrated, cosineSimilarity: Number(cos.toFixed(4)) };
}

async function computeSemanticEmbeddingScore(
  candidate: CanonicalProfile,
  vacancy: CanonicalProfile,
  useEmbeddings = true
): Promise<{
  score: number;
  cosineSimilarity: number;
  modelUsed: 'gemini-embedding-2' | 'semantic-concept-fallback';
}> {
  const ai = useEmbeddings ? getAiClientForEmbeddings() : null;
  const candText = buildCanonicalSemanticText(candidate);
  const vacText = buildCanonicalSemanticText(vacancy);
  const candKey = crypto.createHash('sha1').update(candText).digest('hex');
  const vacKey = crypto.createHash('sha1').update(vacText).digest('hex');

  const now = Date.now();
  const cachedCand = embeddingVectorCache.get(candKey);
  const cachedVac = embeddingVectorCache.get(vacKey);
  const hasValidCand = Boolean(cachedCand && now - cachedCand.ts < EMBEDDING_CACHE_TTL_MS);
  const hasValidVac = Boolean(cachedVac && now - cachedVac.ts < EMBEDDING_CACHE_TTL_MS);

  try {
    let candVec = hasValidCand ? cachedCand!.vector : null;
    let vacVec = hasValidVac ? cachedVac!.vector : null;

    if (!candVec || !vacVec) {
      if (!useEmbeddings) {
        const fallback = computeDeterministicConceptVectorScore(candidate, vacancy);
        return { ...fallback, modelUsed: 'semantic-concept-fallback' };
      }

      const missingInputs: Array<{ target: 'cand' | 'vac'; key: string; text: string }> = [];
      if (!candVec) missingInputs.push({ target: 'cand', key: candKey, text: candText });
      if (!vacVec) missingInputs.push({ target: 'vac', key: vacKey, text: vacText });

      const embedRes = await embedContentWithQuotaGuard({
        ai,
        model: 'gemini-embedding-2',
        contents: missingInputs.map((i) => i.text),
      });

      const vectors = embedRes.embeddings || [];
      missingInputs.forEach((item, idx) => {
        const vals = vectors[idx]?.values;
        if (Array.isArray(vals) && vals.length > 0) {
          if (embeddingVectorCache.size >= EMBEDDING_CACHE_MAX) {
            const firstKey = embeddingVectorCache.keys().next().value;
            if (firstKey) embeddingVectorCache.delete(firstKey);
          }
          embeddingVectorCache.set(item.key, { vector: vals, ts: Date.now() });
          if (item.target === 'cand') candVec = vals;
          else vacVec = vals;
        }
      });
    }

    if (candVec && vacVec) {
      const cos = cosineSimilarity(candVec, vacVec);
      // gemini-embedding-2 related English/domain documents typically fall in ~0.48 - 0.88 cosine
      const normalizedScore = Math.max(
        0,
        Math.min(100, Math.round(((Math.max(0.35, Math.min(0.88, cos)) - 0.35) / 0.53) * 100))
      );
      return {
        score: normalizedScore,
        cosineSimilarity: Number(cos.toFixed(4)),
        modelUsed: 'gemini-embedding-2',
      };
    }
  } catch {
    // Fall through cleanly to deterministic concept similarity if embeddings are unavailable
  }

  const fallback = computeDeterministicConceptVectorScore(candidate, vacancy);
  return { ...fallback, modelUsed: 'semantic-concept-fallback' };
}

// ---------------------------------------------------------------------------
// 10. Audit Log Persistence & Retrieval
// ---------------------------------------------------------------------------

async function persistMatchAuditLog(auditLog: MatchAuditLogDoc): Promise<void> {
  try {
    await setDocRecord('match_audit_logs', auditLog.auditId, auditLog);
  } catch (err: any) {
    console.warn('[BackendMatchingEngine] Audit log write warning:', err?.message || err);
  }
}

export async function listMatchAuditLogs(opts?: {
  candidateUid?: string;
  employerUid?: string;
  actorUid?: string;
  vacancyId?: string;
  gatePassedOnly?: boolean;
  limit?: number;
}): Promise<MatchAuditLogDoc[]> {
  const docs = await listDocs<MatchAuditLogDoc>('match_audit_logs', (d) => {
    if (opts?.actorUid && d.candidateUid !== opts.actorUid && d.employerUid !== opts.actorUid) {
      return false;
    }
    if (opts?.candidateUid && d.candidateUid !== opts.candidateUid) return false;
    if (opts?.employerUid && d.employerUid !== opts.employerUid) return false;
    if (opts?.vacancyId && d.vacancyId !== opts.vacancyId) return false;
    if (opts?.gatePassedOnly === true && !d.gateResult?.passed) return false;
    if (opts?.gatePassedOnly === false && d.gateResult?.passed) return false;
    return true;
  });
  docs.sort((a, b) => Date.parse(b.timestamp || '') - Date.parse(a.timestamp || ''));
  const cap = Math.max(1, Math.min(200, Number(opts?.limit) || 50));
  return docs.slice(0, cap);
}

// ---------------------------------------------------------------------------
// 11. Main Sequential Matching Pipeline Entrypoint
// ---------------------------------------------------------------------------

export async function evaluateSequentialMatch(input: {
  resume: ResumeData;
  vacancy: JobVacancy;
  rawVacancyText?: string;
  candidateUid?: string;
  employerUid?: string;
  secondaryConfig?: SecondaryFilterConfig;
  useEmbeddings?: boolean;
  useHashExtraction?: boolean;
  allowHashLlm?: boolean;
  persistAuditLog?: boolean;
}): Promise<SequentialMatchResult> {
  const {
    resume,
    vacancy: rawVacancy,
    rawVacancyText,
    candidateUid,
    employerUid,
    secondaryConfig = { enforceSecurityClearance: true, enforceStrictLocation: false },
    useEmbeddings = true,
    useHashExtraction = true,
    allowHashLlm = false,
    persistAuditLog = true,
  } = input;

  let vacancy: JobVacancy = rawVacancy;
  let vacancyTextHash: string | undefined;
  let vacancyExtractionMethod: 'local_rules' | 'llm' | 'pre_extracted' = 'pre_extracted';

  const needsHashHydration =
    useHashExtraction &&
    (Boolean(rawVacancyText && rawVacancyText.trim().length >= 40) ||
      ((!rawVacancy.educationRequired || /^unclear$/i.test(rawVacancy.educationRequired.trim()) || !rawVacancy.deducedRequirements) &&
        String(rawVacancy.description || '').trim().length >= 60));

  if (needsHashHydration) {
    const canonicalText = rawVacancyText?.trim()
      ? rawVacancyText.trim()
      : buildCanonicalVacancyText({
          title: rawVacancy.title,
          description: rawVacancy.description,
          requirements: rawVacancy.requirements,
          responsibilities: rawVacancy.responsibilities,
          educationRequired: rawVacancy.educationRequired,
          experienceRequired: rawVacancy.experienceRequired,
          qualificationsUnclear: rawVacancy.qualificationsUnclear,
        });
    if (canonicalText.length >= 40) {
      try {
        const hashResult = await extractVacancyRequirementsWithHashCache({
          vacancyText: canonicalText,
          title: rawVacancy.title,
          company: rawVacancy.company,
          skipLlmOnAmbiguous: !allowHashLlm,
        });
        vacancyTextHash = hashResult.textHash;
        vacancyExtractionMethod = hashResult.extractionMethod;
        const hasConcreteMand =
          hashResult.mandatoryQualifications.length > 0 ||
          (hashResult.educationRequired && !/^unclear$/i.test(hashResult.educationRequired.trim())) ||
          Boolean(hashResult.licenseRequired);
        vacancy = {
          ...rawVacancy,
          educationRequired:
            rawVacancy.educationRequired && !/^unclear$/i.test(rawVacancy.educationRequired.trim())
              ? rawVacancy.educationRequired
              : hashResult.educationRequired,
          experienceRequired:
            rawVacancy.experienceRequired && !/^unclear$/i.test(rawVacancy.experienceRequired.trim())
              ? rawVacancy.experienceRequired
              : hashResult.experienceRequired,
          licenseRequired: rawVacancy.licenseRequired || hashResult.licenseRequired,
          requirements:
            Array.isArray(rawVacancy.requirements) && rawVacancy.requirements.length > 0 && !rawVacancy.qualificationsUnclear
              ? rawVacancy.requirements
              : hashResult.mandatoryQualifications,
          skills:
            Array.isArray(rawVacancy.skills) && rawVacancy.skills.length > 0
              ? rawVacancy.skills
              : hashResult.preferredSkills,
          deducedRequirements: rawVacancy.deducedRequirements || hashResult.deducedRequirements,
          qualificationsUnclear: hasConcreteMand ? false : rawVacancy.qualificationsUnclear,
        };
      } catch (err: any) {
        if (err?.status !== 202) {
          console.warn('[BackendMatchingEngine] Hash requirement extraction warning:', err?.message || err);
        }
      }
    }
  }

  // Hydrate SAQA/NQF structured qualificationRequirements (or refresh discrepancy analysis if missing)
  if (!vacancy.qualificationRequirements || vacancy.qualificationRequirements.discrepancyFlagged === undefined) {
    try {
      const resolvedQuals = await resolveVacancyQualificationRequirements(
        {
          title: vacancy.title,
          originalText: vacancy.originalText,
          description: vacancy.description,
          requirements: vacancy.requirements,
          educationRequired: vacancy.educationRequired,
          minimumQualification: vacancy.minimumQualification,
        },
        { allowLlm: false }
      );
      vacancy = {
        ...vacancy,
        qualificationRequirements: resolvedQuals,
        ...(resolvedQuals.discrepancyFlagged
          ? {
              qualificationsUnclear: true,
              ...(resolvedQuals.matchedQualifications[0]?.title
                ? { minimumQualification: resolvedQuals.matchedQualifications[0].title }
                : {}),
            }
          : {}),
      };
    } catch {
      // Non-fatal fallback
    }
  }

  // Normalize candidate CV education entries if not already attached
  let resumeForMatch = resume;
  if (
    (!resume.aiDeducedProfile?.normalizedQualifications || resume.aiDeducedProfile.normalizedQualifications.length === 0) &&
    ((resume.education && resume.education.length > 0) || (resume.certifications && resume.certifications.length > 0))
  ) {
    try {
      const normalizedQuals = await normalizeCandidateQualificationsWithReference(resume);
      if (normalizedQuals.length > 0) {
        const topNorm = [...normalizedQuals].sort((a, b) => b.nqfLevel - a.nqfLevel)[0];
        resumeForMatch = {
          ...resume,
          aiDeducedProfile: {
            ...(resume.aiDeducedProfile || {
              qualificationLevel: topNorm.canonicalTitle || 'Matric / Grade 12',
              nqfLevel: topNorm.nqfLevel ?? null,
              formalTier: 1,
              specialization: topNorm.fieldOfLearning || null,
              experienceLevel: 'Intermediate & Skilled',
              confidence: 'medium' as const,
            }),
            normalizedQualifications: normalizedQuals,
          },
        };
      }
    } catch {
      // Non-fatal fallback
    }
  }

  const candidateCanonical = normalizeCandidateToCanonical(resumeForMatch, candidateUid);
  const vacancyCanonical = normalizeVacancyToCanonical(vacancy);

  const candidateHash = crypto
    .createHash('sha1')
    .update(JSON.stringify(candidateCanonical))
    .digest('hex')
    .slice(0, 20);
  const canonicalTitleCompanyHash = buildCanonicalVacancyHash(vacancy.title, vacancy.company);
  const vacancyHash = crypto
    .createHash('sha1')
    .update(JSON.stringify(vacancyCanonical))
    .digest('hex')
    .slice(0, 20);
  const normalizedUrl = normalizeCanonicalVacancyUrl(vacancy.applicationUrl);
  const nowIso = new Date().toISOString();
  const auditId = `audit-${candidateHash.slice(0, 10)}-${canonicalTitleCompanyHash.slice(0, 10)}-${Date.now().toString(36)}`;

  const makeZeroWeightedBreakdown = (): WeightedScoreBreakdown => ({
    qualificationWeight: 0.3,
    lexicalWeight: 0.3,
    semanticWeight: 0.25,
    experienceLocationWeight: 0.15,
    qualificationComponentScore: 0,
    lexicalComponentScore: 0,
    semanticComponentScore: 0,
    experienceLocationComponentScore: 0,
    weightedContributions: {
      qualifications: 0,
      lexical: 0,
      semantic: 0,
      experienceAndLocation: 0,
    },
    finalScore: 0,
    formula: 'Hard qualification gate failed — hybrid scoring aborted (score = 0).',
  });

  // Step 0: Exclude unclear requirements vacancies (unless explicit hard gates were extracted)
  if (isVacancyQualificationUnclear(vacancy) && vacancyCanonical.hard_requirements.length === 0) {
    const zeroBreakdown = makeZeroWeightedBreakdown();
    zeroBreakdown.formula = 'Vacancy requirements marked unclear — excluded before scoring (score = 0).';
    const auditLog: MatchAuditLogDoc = {
      auditId,
      timestamp: nowIso,
      pipelineVersion: 'seq-v1',
      ...(candidateUid ? { candidateUid } : {}),
      ...(employerUid ? { employerUid } : {}),
      candidateHash,
      vacancyId: vacancy.id,
      vacancyTitle: vacancy.title,
      company: vacancy.company,
      vacancyHash,
      ...(vacancyTextHash ? { vacancyTextHash } : {}),
      vacancyExtractionMethod,
      canonicalTitleCompanyHash,
      normalizedApplicationUrl: normalizedUrl,
      gateResult: {
        passed: false,
        shortCircuitedAtStep: 'unclear_requirements',
        checkedGates: [],
        failedGates: ['Vacancy requirements are unclear or unspecified.'],
        skippedHybridScoring: true,
      },
      secondaryConstraintsResult: { passed: false, checked: [], failed: [] },
      lexicalDetails: { score: 0, matchedKeywords: [], missingKeywords: [] },
      semanticDetails: { score: 0, cosineSimilarity: 0, modelUsed: 'skipped_on_gate_fail' },
      weightedBreakdown: zeroBreakdown,
      finalScore: 0,
      isMatch: false,
      classification: 'Low match',
      canonicalSnapshot: {
        candidateTitles: candidateCanonical.job_titles.standardized_titles.slice(0, 5),
        candidateHighestNqfTier: candidateCanonical.qualifications.highest_nqf_tier,
        candidateTradeTests: candidateCanonical.qualifications.trade_tests,
        candidateLicences: candidateCanonical.qualifications.licences,
        candidateRegistrations: candidateCanonical.qualifications.registrations,
        vacancyTitles: vacancyCanonical.job_titles.standardized_titles.slice(0, 5),
        vacancyRequiredNqfTier: vacancyCanonical.qualifications.highest_nqf_tier,
        vacancyHardGatesCount: vacancyCanonical.hard_requirements.length,
      },
    };
    if (persistAuditLog) await persistMatchAuditLog(auditLog);
    return {
      candidateCanonical,
      vacancyCanonical,
      gatePassed: false,
      isMatch: false,
      overallScore: 0,
      classification: 'Low match',
      skippedHybridScoring: true,
      failedGateReasons: auditLog.gateResult.failedGates,
      lexicalScore: 0,
      matchedKeywords: [],
      missingKeywords: [],
      semanticSimilarityScore: 0,
      semanticModelUsed: 'skipped_on_gate_fail',
      weightedBreakdown: zeroBreakdown,
      ...(vacancyTextHash ? { vacancyTextHash } : {}),
      vacancyExtractionMethod,
      auditLog,
    };
  }

  // Step 1 & Step 2: 8-Tier Sequential Qualification Prerequisite Cascade & Isolated Qualifications Gate (INSTANT STOP on fail!)
  const vacSections = vacancy.structuredSections?.prerequisites?.isolatedQualifications
    ? vacancy.structuredSections
    : extractVacancyStructuredSections(vacancy);
  const deducedCand = getEffectiveDeducedCandidateProfile(resumeForMatch);
  const applyFourSections = evaluateApplyPrerequisitesAndScore({
    resume: resumeForMatch,
    vacancy,
    deducedProfile: deducedCand,
    candidateYears: candidateCanonical.experience_years.role_relevant_years,
    vacancySections: vacSections,
  });
  const step2 = evaluateStep2HardBinaryGates(candidateCanonical, vacancyCanonical);
  const combinedStep2Passed = applyFourSections.prerequisitesPassed && step2.passed;
  const combinedStep2FailedReasons = !applyFourSections.prerequisitesPassed
    ? [applyFourSections.failedPrerequisiteReason || 'Sequential qualification prerequisite not met.']
    : step2.failedReasons;

  if (!combinedStep2Passed) {
    const zeroBreakdown = makeZeroWeightedBreakdown();
    const auditLog: MatchAuditLogDoc = {
      auditId,
      timestamp: nowIso,
      pipelineVersion: 'seq-v2-8tier',
      ...(candidateUid ? { candidateUid } : {}),
      ...(employerUid ? { employerUid } : {}),
      candidateHash,
      vacancyId: vacancy.id,
      vacancyTitle: vacancy.title,
      company: vacancy.company,
      vacancyHash,
      ...(vacancyTextHash ? { vacancyTextHash } : {}),
      vacancyExtractionMethod,
      canonicalTitleCompanyHash,
      normalizedApplicationUrl: normalizedUrl,
      gateResult: {
        passed: false,
        shortCircuitedAtStep: 'step2_hard_binary_gate',
        checkedGates: step2.checked,
        failedGates: combinedStep2FailedReasons,
        skippedHybridScoring: true,
      },
      secondaryConstraintsResult: { passed: true, checked: [], failed: [] },
      lexicalDetails: { score: 0, matchedKeywords: [], missingKeywords: [] },
      semanticDetails: { score: 0, cosineSimilarity: 0, modelUsed: 'skipped_on_gate_fail' },
      weightedBreakdown: zeroBreakdown,
      finalScore: 0,
      isMatch: false,
      classification: 'Low match',
      canonicalSnapshot: {
        candidateTitles: candidateCanonical.job_titles.standardized_titles.slice(0, 5),
        candidateHighestNqfTier: candidateCanonical.qualifications.highest_nqf_tier,
        candidateTradeTests: candidateCanonical.qualifications.trade_tests,
        candidateLicences: candidateCanonical.qualifications.licences,
        candidateRegistrations: candidateCanonical.qualifications.registrations,
        vacancyTitles: vacancyCanonical.job_titles.standardized_titles.slice(0, 5),
        vacancyRequiredNqfTier: vacancyCanonical.qualifications.highest_nqf_tier,
        vacancyHardGatesCount: vacancyCanonical.hard_requirements.length,
      },
    };
    if (persistAuditLog) await persistMatchAuditLog(auditLog);
    return {
      candidateCanonical,
      vacancyCanonical,
      gatePassed: false,
      isMatch: false,
      overallScore: 0,
      classification: 'Low match',
      skippedHybridScoring: true,
      failedGateReasons: combinedStep2FailedReasons,
      lexicalScore: 0,
      matchedKeywords: [],
      missingKeywords: [],
      semanticSimilarityScore: 0,
      semanticModelUsed: 'skipped_on_gate_fail',
      weightedBreakdown: zeroBreakdown,
      auditLog,
    };
  }

  // Step 3: Secondary Configurable Constraints
  const step3 = evaluateStep3SecondaryConstraints(candidateCanonical, vacancyCanonical, secondaryConfig);
  if (!step3.passed) {
    const zeroBreakdown = makeZeroWeightedBreakdown();
    zeroBreakdown.formula = 'Secondary hard constraint failed — hybrid scoring aborted (score = 0).';
    const auditLog: MatchAuditLogDoc = {
      auditId,
      timestamp: nowIso,
      pipelineVersion: 'seq-v1',
      ...(candidateUid ? { candidateUid } : {}),
      ...(employerUid ? { employerUid } : {}),
      candidateHash,
      vacancyId: vacancy.id,
      vacancyTitle: vacancy.title,
      company: vacancy.company,
      vacancyHash,
      ...(vacancyTextHash ? { vacancyTextHash } : {}),
      vacancyExtractionMethod,
      canonicalTitleCompanyHash,
      normalizedApplicationUrl: normalizedUrl,
      gateResult: {
        passed: false,
        shortCircuitedAtStep: 'step3_secondary_constraint',
        checkedGates: [...step2.checked, ...step3.checked],
        failedGates: step3.failedReasons,
        skippedHybridScoring: true,
      },
      secondaryConstraintsResult: {
        passed: false,
        checked: step3.checked,
        failed: step3.failedReasons,
      },
      lexicalDetails: { score: 0, matchedKeywords: [], missingKeywords: [] },
      semanticDetails: { score: 0, cosineSimilarity: 0, modelUsed: 'skipped_on_gate_fail' },
      weightedBreakdown: zeroBreakdown,
      finalScore: 0,
      isMatch: false,
      classification: 'Low match',
      canonicalSnapshot: {
        candidateTitles: candidateCanonical.job_titles.standardized_titles.slice(0, 5),
        candidateHighestNqfTier: candidateCanonical.qualifications.highest_nqf_tier,
        candidateTradeTests: candidateCanonical.qualifications.trade_tests,
        candidateLicences: candidateCanonical.qualifications.licences,
        candidateRegistrations: candidateCanonical.qualifications.registrations,
        vacancyTitles: vacancyCanonical.job_titles.standardized_titles.slice(0, 5),
        vacancyRequiredNqfTier: vacancyCanonical.qualifications.highest_nqf_tier,
        vacancyHardGatesCount: vacancyCanonical.hard_requirements.length,
      },
    };
    if (persistAuditLog) await persistMatchAuditLog(auditLog);
    return {
      candidateCanonical,
      vacancyCanonical,
      gatePassed: false,
      isMatch: false,
      overallScore: 0,
      classification: 'Low match',
      skippedHybridScoring: true,
      failedGateReasons: step3.failedReasons,
      lexicalScore: 0,
      matchedKeywords: [],
      missingKeywords: [],
      semanticSimilarityScore: 0,
      semanticModelUsed: 'skipped_on_gate_fail',
      weightedBreakdown: zeroBreakdown,
      auditLog,
    };
  }

  // Step 4: Continuous Hybrid Scoring (ONLY reached when Steps 1–3 passed!)
  const lexical = evaluateLexicalKeywordMatching(candidateCanonical, vacancyCanonical);
  const semantic = await computeSemanticEmbeddingScore(candidateCanonical, vacancyCanonical, useEmbeddings);

  const profileComparison = evaluateVacancyProfileComparison({
    sections: vacSections,
    scoreBreakdown: applyFourSections,
    qualificationRequirements: vacancy.qualificationRequirements,
    advantageousRequirements: vacancy.advantageousRequirements,
    extraSkills: [
      ...(vacancy.skills || []),
      ...(vacancy.requiredSkills || []),
      ...(vacancy.niceToHaveSkills || []),
    ],
    extraCompetencies: [
      ...(vacancy.deducedRequirements?.domainCompetencies || []),
      ...(vacancy.deducedRequirements?.skillsRequired || []),
      ...(vacancy.extractedParameters?.skillsRequired?.hardAndTechnical || []),
      ...(vacancy.extractedParameters?.skillsRequired?.toolsAndSoftware || []),
      ...(vacancy.extractedParameters?.skillsRequired?.regulatoryKnowledge || []),
    ],
    extraAptitudes: [
      ...(vacancy.deducedRequirements?.aptitudes || []),
      ...(vacancy.extractedParameters?.skillsRequired?.softAndBehavioral || []),
    ],
    vacancyContext: {
      jobTitle: vacancy.title || '',
      licence: vacancy.licenseRequired || '',
      experience: vacancy.experienceRequired || '',
      employer: vacancy.company || '',
    },
    candidateResume: resume,
  });
  applyFourSections.vacancyProfileComparison = profileComparison;

  const qualCompPct = Math.round((profileComparison.bucketScores.qualifications / 25) * 100);
  const compPct = Math.round(
    ((profileComparison.bucketScores.licenses + profileComparison.bucketScores.registrations) / 20) * 100
  );
  const expPct = Math.round((profileComparison.bucketScores.experience / 25) * 100);
  const culturePct = Math.round((profileComparison.bucketScores.otherAdvantages / 30) * 100);

  const wQual = profileComparison.bucketScores.qualifications;
  const wComp = profileComparison.bucketScores.licenses + profileComparison.bucketScores.registrations;
  const wExp = profileComparison.bucketScores.experience;
  const wCulture = profileComparison.bucketScores.otherAdvantages;
  const finalScore = profileComparison.totalScore;
  const classification = classifyCompatibilityScore(finalScore);
  const isMatch = applyFourSections.prerequisitesPassed && finalScore >= 50;

  const weightedBreakdown: WeightedScoreBreakdown = {
    qualificationWeight: 0.25,
    lexicalWeight: 0.2,
    semanticWeight: 0.25,
    experienceLocationWeight: 0.3,
    qualificationComponentScore: qualCompPct,
    lexicalComponentScore: compPct,
    semanticComponentScore: expPct,
    experienceLocationComponentScore: culturePct,
    weightedContributions: {
      qualifications: wQual,
      lexical: wComp,
      semantic: wExp,
      experienceAndLocation: wCulture,
    },
    finalScore,
    formula: `${profileComparison.tooltipSummary} = ${finalScore}%`,
  };

  const auditLog: MatchAuditLogDoc = {
    auditId,
    timestamp: nowIso,
    pipelineVersion: 'seq-v1',
    ...(candidateUid ? { candidateUid } : {}),
    ...(employerUid ? { employerUid } : {}),
    candidateHash,
    vacancyId: vacancy.id,
    vacancyTitle: vacancy.title,
    company: vacancy.company,
    vacancyHash,
    ...(vacancyTextHash ? { vacancyTextHash } : {}),
    vacancyExtractionMethod,
    canonicalTitleCompanyHash,
    normalizedApplicationUrl: normalizedUrl,
    gateResult: {
      passed: true,
      shortCircuitedAtStep: 'completed_step4_hybrid',
      checkedGates: [...step2.checked, ...step3.checked],
      failedGates: [],
      skippedHybridScoring: false,
    },
    secondaryConstraintsResult: {
      passed: true,
      checked: step3.checked,
      failed: [],
    },
    lexicalDetails: {
      score: lexical.score,
      matchedKeywords: lexical.matchedKeywords,
      missingKeywords: lexical.missingKeywords,
    },
    semanticDetails: {
      score: semantic.score,
      cosineSimilarity: semantic.cosineSimilarity,
      modelUsed: semantic.modelUsed,
    },
    weightedBreakdown,
    finalScore,
    isMatch,
    classification,
    canonicalSnapshot: {
      candidateTitles: candidateCanonical.job_titles.standardized_titles.slice(0, 5),
      candidateHighestNqfTier: candidateCanonical.qualifications.highest_nqf_tier,
      candidateTradeTests: candidateCanonical.qualifications.trade_tests,
      candidateLicences: candidateCanonical.qualifications.licences,
      candidateRegistrations: candidateCanonical.qualifications.registrations,
      vacancyTitles: vacancyCanonical.job_titles.standardized_titles.slice(0, 5),
      vacancyRequiredNqfTier: vacancyCanonical.qualifications.highest_nqf_tier,
      vacancyHardGatesCount: vacancyCanonical.hard_requirements.length,
    },
  };

  if (persistAuditLog) {
    await persistMatchAuditLog(auditLog);
  }

  return {
    candidateCanonical,
    vacancyCanonical,
    gatePassed: true,
    isMatch,
    overallScore: finalScore,
    classification,
    skippedHybridScoring: false,
    failedGateReasons: [],
    lexicalScore: lexical.score,
    matchedKeywords: lexical.matchedKeywords,
    missingKeywords: lexical.missingKeywords,
    semanticSimilarityScore: semantic.score,
    semanticModelUsed: semantic.modelUsed,
    weightedBreakdown,
    ...(vacancyTextHash ? { vacancyTextHash } : {}),
    vacancyExtractionMethod,
    auditLog,
  };
}

// ---------------------------------------------------------------------------
// 12. Batch Sequential Ranking with Aggressive Deduplication
// ---------------------------------------------------------------------------

export async function rankVacanciesSequentialPipeline(input: {
  resume: ResumeData;
  vacancies: JobVacancy[];
  candidateUid?: string;
  secondaryConfig?: SecondaryFilterConfig;
  useEmbeddings?: boolean;
  persistAuditLogs?: boolean;
  maxResults?: number;
}): Promise<{
  matches: SequentialMatchResult[];
  rejectedByGate: SequentialMatchResult[];
  dedupStats: DeduplicationStats;
}> {
  const { unique, stats } = deduplicateIngestedVacancies(input.vacancies);
  const candidateCanonical = normalizeCandidateToCanonical(input.resume, input.candidateUid);

  const passedPreliminary: Array<{ vacancy: JobVacancy; seqImmediate?: SequentialMatchResult }> = [];
  const rejectedByGate: SequentialMatchResult[] = [];

  // Fast synchronous Pass 1–3 gating across full pool (zero embeddings/soft-skills spent on failed gates!)
  for (const vacancy of unique) {
    const seqVac = normalizeVacancyToCanonical(vacancy);
    if (isVacancyQualificationUnclear(vacancy) && seqVac.hard_requirements.length === 0) {
      const res = await evaluateSequentialMatch({
        resume: input.resume,
        vacancy,
        candidateUid: input.candidateUid,
        secondaryConfig: input.secondaryConfig,
        useEmbeddings: false,
        useHashExtraction: false,
        allowHashLlm: false,
        persistAuditLog: Boolean(input.persistAuditLogs),
      });
      rejectedByGate.push(res);
      continue;
    }

    const seqGate = checkSequentialHardGateFast(
      input.resume,
      vacancy,
      input.secondaryConfig || { enforceSecurityClearance: true, enforceStrictLocation: false }
    );
    if (!seqGate.passed) {
      const res = await evaluateSequentialMatch({
        resume: input.resume,
        vacancy,
        candidateUid: input.candidateUid,
        secondaryConfig: input.secondaryConfig,
        useEmbeddings: false,
        useHashExtraction: false,
        allowHashLlm: false,
        persistAuditLog: Boolean(input.persistAuditLogs),
      });
      rejectedByGate.push(res);
      continue;
    }

    passedPreliminary.push({ vacancy });
  }

  // Score ALL gate-passed vacancies out of 100% (30/30/25/15) and sort strictly highest first
  const matches: SequentialMatchResult[] = [];
  for (const item of passedPreliminary) {
    const res = await evaluateSequentialMatch({
      resume: input.resume,
      vacancy: item.vacancy,
      candidateUid: input.candidateUid,
      secondaryConfig: input.secondaryConfig,
      useEmbeddings: input.useEmbeddings !== false,
      allowHashLlm: false,
      persistAuditLog: Boolean(input.persistAuditLogs),
    });
    if (res.gatePassed && res.isMatch) {
      matches.push(res);
    }
  }

  matches.sort((a, b) => b.overallScore - a.overallScore);
  const cap = input.maxResults ? Math.max(1, input.maxResults) : matches.length;

  return {
    matches: matches.slice(0, cap),
    rejectedByGate,
    dedupStats: stats,
  };
}

export function candidateCardToResumeData(candidate: CandidateCard): ResumeData {
  const full = candidate.fullCv;
  return {
    personalInfo: {
      fullName: full?.personalInfo?.fullName || candidate.candidateCode || 'Candidate',
      title: full?.personalInfo?.title || candidate.role || '',
      email: full?.personalInfo?.email || '',
      phone: full?.personalInfo?.phone || '',
      idNumber: full?.personalInfo?.idNumber,
      maritalStatus: full?.personalInfo?.maritalStatus,
      streetAddress: full?.personalInfo?.streetAddress,
      suburb: full?.personalInfo?.suburb,
      city: full?.personalInfo?.city || candidate.city,
      areaCode: full?.personalInfo?.areaCode,
      location:
        full?.personalInfo?.location ||
        [candidate.city, candidate.province].filter(Boolean).join(', '),
      drivingLicense: full?.personalInfo?.drivingLicense || candidate.drivingLicense || '',
    },
    summary: full?.summary || candidate.summary || '',
    experience:
      Array.isArray(full?.experience) && full.experience.length > 0
        ? full.experience
        : candidate.experienceYears > 0
        ? [
            {
              id: 'cand-exp',
              company: 'Verified Experience',
              role: candidate.role || '',
              startDate: String(new Date().getFullYear() - candidate.experienceYears),
              endDate: 'Present',
              isCurrent: true,
              highlights: [],
            },
          ]
        : [],
    education:
      Array.isArray(full?.education) && full.education.length > 0
        ? full.education
        : [
            {
              id: 'cand-edu',
              institution: candidate.institution || '',
              level: candidate.educationLevel || '',
              degree: candidate.highestQualification || candidate.educationLevel || '',
              field: '',
              graduationDate: '',
            },
          ],
    skills: {
      technical: Array.from(new Set([...(full?.skills?.technical || []), ...(candidate.skills || [])])),
      soft: full?.skills?.soft || [],
      tools: full?.skills?.tools || [],
      levels: full?.skills?.levels,
    },
    projects: full?.projects || [],
    certificationsTools: full?.certificationsTools || [],
    certificationsWorkplace: full?.certificationsWorkplace || [],
    certificationsGeneral: full?.certificationsGeneral || [],
    certifications: full?.certifications || [],
    languages: full?.languages || [],
    aiDeducedProfile: candidate.aiDeducedProfile || full?.aiDeducedProfile,
  };
}

export function checkSequentialHardGateFast(
  resume: ResumeData,
  vacancy: JobVacancy,
  secondaryConfig: SecondaryFilterConfig = { enforceSecurityClearance: true, enforceStrictLocation: false }
): { passed: boolean; failedReasons: string[]; canonicalTitleCompanyHash: string; normalizedUrl: string | null } {
  const canonicalTitleCompanyHash = buildCanonicalVacancyHash(vacancy.title, vacancy.company);
  const normalizedUrl = normalizeCanonicalVacancyUrl(vacancy.applicationUrl);
  const cand = normalizeCandidateToCanonical(resume);
  const vac = normalizeVacancyToCanonical(vacancy);
  if (isVacancyQualificationUnclear(vacancy) && vac.hard_requirements.length === 0) {
    return {
      passed: false,
      failedReasons: ['Vacancy requirements are unclear or unspecified.'],
      canonicalTitleCompanyHash,
      normalizedUrl,
    };
  }
  const deducedCand = getEffectiveDeducedCandidateProfile(resume);
  const fourSectionGate = evaluateApplyPrerequisitesAndScore({
    resume,
    vacancy,
    deducedProfile: deducedCand,
    candidateYears: cand.experience_years.role_relevant_years,
    vacancySections: vacancy.structuredSections?.prerequisites?.isolatedQualifications
      ? vacancy.structuredSections
      : extractVacancyStructuredSections(vacancy),
  });
  if (!fourSectionGate.prerequisitesPassed) {
    return {
      passed: false,
      failedReasons: [fourSectionGate.failedPrerequisiteReason || 'Qualification prerequisite not met.'],
      canonicalTitleCompanyHash,
      normalizedUrl,
    };
  }
  const step3 = evaluateStep3SecondaryConstraints(cand, vac, secondaryConfig);
  if (!step3.passed) {
    return {
      passed: false,
      failedReasons: step3.failedReasons,
      canonicalTitleCompanyHash,
      normalizedUrl,
    };
  }
  return {
    passed: true,
    failedReasons: [],
    canonicalTitleCompanyHash,
    normalizedUrl,
  };
}
