import { DeducedCandidateProfile, ResumeData } from '../types/resume';
import { CandidateCard } from '../types/recruit';
import {
  ApplyFourSectionScoreBreakdown,
  ClassifiedVacancyRequirement,
  CompatibilityClassification,
  CompatibilityGapItem,
  EvidenceSkillMatch,
  HybridMatchBreakdown,
  JobVacancy,
  MandatoryRequirementCheck,
  MandatoryRequirementStatus,
  MatchPathType,
  RequirementImportance,
  StructuredMatchReport,
  UpskillCredentialType,
  VacancyExtractedParameters,
  VacancyStructuredSections,
  WeightedCategoryScores,
} from '../types/vacancy';
import {
  extractCandidateMatchParameters,
  extractWorkExperienceMetrics,
  getEffectiveDeducedCandidateProfile,
  isEducationRecordIncomplete,
  isPresentPeriodMarker,
  normalizeDrivingLicenseClass,
  parseHighSchoolGradeNumber,
} from './cvMatchParameters';
import { splitEditableNames } from './avatarUtils';
import {
  evaluateApplyPrerequisitesAndScore,
  extractVacancyStructuredSections,
  isCompetencyOrAptitudeOverlap,
} from './qualificationHierarchy';
import { evaluateVacancyProfileComparison } from './vacancyProfileComparison';

export interface MatchSubScores {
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
}

export interface MatchBreakdown {
  score: number; // 0 - 100 exact integer weighted score (never decimals)
  classification: CompatibilityClassification;
  categoryScores: WeightedCategoryScores;
  qualificationScore: number; // Legacy UI alias
  skillsScore: number;
  experienceScore: number;
  aiDeliberationScore: number;
  subScores: MatchSubScores;
  parameterScores?: Record<string, number>;
  matchedCriteria: string[];
  transferableEquivalents: string[];
  missingCriticalGaps: string[];
  matchedQualification: string;
  matchedSkills: string[];
  matchedStrengths?: string[];
  matchedAptitudes?: string[];
  matchedCertifications: string[];
  deducedCandidateProfile?: DeducedCandidateProfile;
  isMatch: boolean;
  qualificationsUnclear?: boolean;
  matchAccuracy?: 'accurate' | 'inaccurate';
  matchPathType: MatchPathType;
  isCareerProgression: boolean;
  careerProgressionNote?: string;
  mandatoryOverrideFlag: boolean;
  mandatoryRequirements: MandatoryRequirementCheck[];
  matchingSkillsDetailed: EvidenceSkillMatch[];
  transferableSkillsDetailed: EvidenceSkillMatch[];
  experienceGapsDetailed: CompatibilityGapItem[];
  qualificationGapsDetailed: CompatibilityGapItem[];
  strengths: string[];
  cvRecommendations: string[];
  matchExplanation: string;
  assessmentStatus: string;
  qualificationGateHalted?: boolean;
  qualificationGateReason?: string;
  applyFourSections?: ApplyFourSectionScoreBreakdown;
  structuredSections?: VacancyStructuredSections;
  structuredReport: StructuredMatchReport;
  hybridBreakdown?: HybridMatchBreakdown;
}

export const COMPATIBILITY_CATEGORY_WEIGHTS = {
  qualifications: 55,
  technical_skills: 15,
  work_experience: 10,
  responsibilities: 5,
  industry_experience: 10,
  soft_skills: 5,
} as const;

export function computeCategoryWeightedContribution(categoryScore: number, weightPercent: number): number {
  const clamped = Math.max(0, Math.min(100, Number(categoryScore) || 0));
  return Math.round((clamped * weightPercent) / 100);
}

export function classifyCompatibilityScore(score: number): CompatibilityClassification {
  const s = Math.max(0, Math.min(100, Math.round(score)));
  if (s >= 95) return 'Perfect match';
  if (s >= 90) return 'Strong match';
  if (s >= 80) return 'Confident match';
  if (s >= 70) return 'Good Match';
  if (s >= 50) return 'Potential match';
  if (s >= 35) return 'Limited match';
  return 'Low match';
}

export function computeWeightedCompatibilityScore(categoryScores: WeightedCategoryScores): number {
  const clamp = (v: number) => Math.max(0, Math.min(100, Number(v) || 0));
  const weighted =
    clamp(categoryScores.qualifications) * (COMPATIBILITY_CATEGORY_WEIGHTS.qualifications / 100) +
    clamp(categoryScores.technical_skills) * (COMPATIBILITY_CATEGORY_WEIGHTS.technical_skills / 100) +
    clamp(categoryScores.work_experience) * (COMPATIBILITY_CATEGORY_WEIGHTS.work_experience / 100) +
    clamp(categoryScores.responsibilities) * (COMPATIBILITY_CATEGORY_WEIGHTS.responsibilities / 100) +
    clamp(categoryScores.industry_experience) * (COMPATIBILITY_CATEGORY_WEIGHTS.industry_experience / 100) +
    clamp(categoryScores.soft_skills) * (COMPATIBILITY_CATEGORY_WEIGHTS.soft_skills / 100);
  return Math.max(0, Math.min(100, Math.round(weighted)));
}

const SEMANTIC_COMPETENCY_CLUSTERS: Array<{ canonical: string; aliases: string[] }> = [
  {
    canonical: 'Staff Supervision & Team Leadership',
    aliases: [
      'staff supervision',
      'team leadership',
      'shift supervision',
      'managing staff',
      'supervising staff',
      'crew leadership',
      'line supervision',
      'leading teams',
      'team management',
      'supervisory',
    ],
  },
  {
    canonical: 'Production Monitoring & Control',
    aliases: [
      'production monitoring',
      'production control',
      'output tracking',
      'throughput monitoring',
      'line monitoring',
      'plant monitoring',
      'process control',
      'production coordination',
    ],
  },
  {
    canonical: 'Equipment Inspections & Asset Condition Monitoring',
    aliases: [
      'equipment inspections',
      'asset condition monitoring',
      'pre-start checks',
      'prestart inspection',
      'plant inspection',
      'machinery inspection',
      'preventative maintenance checks',
      'condition monitoring',
    ],
  },
  {
    canonical: 'Workplace Safety & Occupational Health Compliance',
    aliases: [
      'workplace safety',
      'occupational health and safety',
      'ohs',
      'ohsa',
      'sheq',
      'safety compliance',
      'hira',
      'hazard identification',
      'zero harm',
      'safety audits',
    ],
  },
  {
    canonical: 'Stockpile & Inventory Management',
    aliases: [
      'stockpile management',
      'inventory management',
      'stock control',
      'stock counts',
      'warehouse stock',
      'material handling',
      'inventory control',
      'stock reconciliation',
    ],
  },
  {
    canonical: 'Employee Scheduling & Workforce Planning',
    aliases: [
      'employee scheduling',
      'workforce planning',
      'shift rostering',
      'roster management',
      'staff scheduling',
      'labour allocation',
      'shift planning',
    ],
  },
  {
    canonical: 'Performance Monitoring & Management',
    aliases: [
      'performance monitoring',
      'performance management',
      'kpi tracking',
      'productivity tracking',
      'staff appraisals',
      'performance reviews',
    ],
  },
  {
    canonical: 'Operational & Production Reporting',
    aliases: [
      'operational reporting',
      'production reporting',
      'shift handover reporting',
      'management reporting',
      'daily logs',
      'kpi reporting',
      'operations report',
    ],
  },
  {
    canonical: 'Financial Reconciliation & Ledger Control',
    aliases: [
      'financial reconciliation',
      'bank reconciliation',
      'general ledger',
      'creditors reconciliation',
      'debtors reconciliation',
      'month end close',
    ],
  },
  {
    canonical: 'Client Liaison & Customer Service',
    aliases: [
      'customer service',
      'client liaison',
      'stakeholder communication',
      'customer care',
      'client support',
      'frontline service',
    ],
  },
];

export function assessResponsibilityDepth(text: string): 1 | 2 | 3 {
  const s = (text || '').toLowerCase();
  if (
    /\b(managed|led|directed|headed|supervised|oversaw|owned|accountable\s+for|chaired|implemented|spearheaded|controlled|coordinated\s+team|coordinated\s+operations)\b/.test(
      s
    )
  ) {
    return 3;
  }
  if (
    /\b(performed|executed|conducted|operated|monitored|compiled|prepared|administered|processed|reconciled|inspected|planned|scheduled|resolved)\b/.test(
      s
    )
  ) {
    return 2;
  }
  if (/\b(assisted|supported|helped|aided|shadowed|contributed\s+to|participated\s+in|observed)\b/.test(s)) {
    return 1;
  }
  return 2;
}

const CAREER_PROGRESSION_PATHWAYS: Array<{
  fromPattern: RegExp;
  toPattern: RegExp;
  label: string;
  evidencePattern: RegExp;
}> = [
  {
    fromPattern: /\b(plant\s+operator|machine\s+operator|process\s+operator|production\s+operator)\b/i,
    toPattern: /\b(production\s+coordinator|operations\s+coordinator|production\s+supervisor|shift\s+supervisor)\b/i,
    label: 'Plant Operator → Production / Operations Coordinator',
    evidencePattern: /\b(monitor|inspect|safety|sheq|handover|report|shift|team|throughput|stockpile|quality)\b/i,
  },
  {
    fromPattern: /\b(administrator|office\s+admin|admin\s+clerk|receptionist|executive\s+assistant)\b/i,
    toPattern: /\b(office\s+manager|operations\s+coordinator|admin\s+supervisor|office\s+coordinator)\b/i,
    label: 'Administrator → Office Manager / Operations Coordinator',
    evidencePattern: /\b(schedul|vendor|budget|report|coordinat|filing|compliance|workflow|procure|supervis)\b/i,
  },
  {
    fromPattern: /\b(team\s+leader|shift\s+leader|line\s+leader|senior\s+operator|chargehand)\b/i,
    toPattern: /\b(supervisor|foreman|shift\s+manager|operations\s+supervisor|area\s+manager)\b/i,
    label: 'Team Leader → Supervisor',
    evidencePattern: /\b(lead|supervis|roster|kpi|safety|discipline|coaching|handover|target)\b/i,
  },
  {
    fromPattern: /\b(warehouse\s+controller|storeman|stock\s+controller|receiving\s+clerk|dispatch\s+clerk)\b/i,
    toPattern: /\b(logistics\s+controller|inventory\s+controller|warehouse\s+supervisor|supply\s+chain\s+coordinator)\b/i,
    label: 'Warehouse Controller → Logistics / Inventory Controller',
    evidencePattern: /\b(inventory|stock|dispatch|despatch|erp|sap|pallet|fleet|reconcil|audit)\b/i,
  },
  {
    fromPattern: /\b(hr\s+administrator|human\s+resources\s+assistant|people\s+coordinator|payroll\s+clerk)\b/i,
    toPattern: /\b(recruitment\s+coordinator|hr\s+officer|talent\s+acquisition|people\s+partner|hr\s+generalist)\b/i,
    label: 'HR Administrator → Recruitment Coordinator / HR Officer',
    evidencePattern: /\b(recruit|shortlist|interview|onboard|bcea|lra|ccma|payroll|leave|compliance)\b/i,
  },
];

export function classifyVacancyRequirements(vacancy: JobVacancy): ClassifiedVacancyRequirement[] {
  if (Array.isArray(vacancy.classifiedRequirements) && vacancy.classifiedRequirements.length > 0) {
    return vacancy.classifiedRequirements;
  }

  const out: ClassifiedVacancyRequirement[] = [];
  const seen = new Set<string>();
  const add = (
    raw: string,
    defaultImportance: RequirementImportance,
    category: ClassifiedVacancyRequirement['category']
  ) => {
    const clean = String(raw || '').trim();
    if (!clean || seen.has(clean.toLowerCase())) return;
    seen.add(clean.toLowerCase());
    const lower = clean.toLowerCase();
    let importance: RequirementImportance = defaultImportance;
    if (
      /\b(advantageous|preferred|desirable|nice\s+to\s+have|added\s+advantage|bonus|beneficial|optional)\b/i.test(lower)
    ) {
      importance = 'Advantageous';
    } else if (
      /\b(mandatory|must\s+have|essential|required|compulsory|minimum|valid\s+(?:code|prdp|psira|sanc|hpcsa|sapc|saica|ecsa|red\s+seal|samtrac)|clean\s+criminal|no\s+criminal)\b/i.test(
        lower
      )
    ) {
      importance = 'Mandatory';
    }
    out.push({ text: clean, importance, category });
  };

  if (vacancy.educationRequired && !/^unclear$/i.test(vacancy.educationRequired.trim())) {
    add(vacancy.educationRequired, 'Mandatory', 'qualification');
  }
  if (vacancy.licenseRequired && !/^(none|not required|optional)$/i.test(vacancy.licenseRequired.trim())) {
    add(`Driving Licence: ${vacancy.licenseRequired}`, 'Mandatory', 'licence_registration');
  }
  for (const reg of vacancy.deducedRequirements?.professionalRegistrations || []) {
    add(reg, 'Mandatory', 'licence_registration');
  }
  for (const reqLine of vacancy.requirements || []) {
    const cat: ClassifiedVacancyRequirement['category'] = /\b(psira|prdp|code\s*(?:8|10|14)|sanc|hpcsa|sapc|saica|ecsa|sacpcmp|licen[cs]e|registration|criminal)\b/i.test(
      reqLine
    )
      ? 'licence_registration'
      : /\b(matric|grade\s*1[0-2]|nqf|degree|diploma|certificate|n[1-6]\b|ncv|red\s+seal|trade\s+test)\b/i.test(reqLine)
      ? 'qualification'
      : /\b(years?|experience)\b/i.test(reqLine)
      ? 'experience'
      : 'technical_skill';
    add(reqLine, cat === 'qualification' || cat === 'licence_registration' ? 'Mandatory' : 'Important', cat);
  }
  for (const skill of vacancy.skills || []) {
    add(skill, 'Important', 'technical_skill');
  }
  for (const resp of vacancy.responsibilities || []) {
    add(resp, 'Important', 'responsibility');
  }

  return out;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'your', 'will', 'have',
  'into', 'using', 'requirements', 'required', 'preferred', 'equivalent',
  'south', 'africa', 'african', 'national', 'relevant', 'degree', 'diploma',
  'certificate', 'qualification', 'qualifications', 'experience', 'years',
  'year', 'work', 'role', 'position', 'check', 'brief', 'valid', 'grade',
  'ability', 'skills', 'skill', 'strong', 'good', 'knowledge', 'proven',
]);

function tokenizeKeywords(text: string): string[] {
  return Array.from(
    new Set(
      (text || '')
        .toLowerCase()
        .replace(/[^a-z0-9+#/\s-]/g, ' ')
        .split(/[\s/]+/)
        .filter((w) => w.length > 2 && !STOP_WORDS.has(w))
    )
  );
}

function normalizePhrase(text: string): string {
  return (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9+#\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 6-level South African formal qualification tier scale:
 * 1 = Entry / Grade 10–11 / ABET / No Matric
 * 2 = Matric / Grade 12 (NSC / Senior Certificate)
 * 3 = Accredited Certificate / Higher Cert / NCV L4 / N2–N4 / Regulatory Permit
 * 4 = Diploma / National Diploma / N5–N6 / Red Seal Artisan / NQF 6
 * 5 = Bachelor's Degree / BSc / BCom / BTech / LLB / NQF 7
 * 6 = Postgraduate / Honours / Masters / PhD / CA(SA) / GCC / NQF 8–10
 */
function inferQualificationTier(text: string): number {
  const s = (text || '').toLowerCase();
  if (!s.trim()) return 0;

  if (/\b(phd|doctorate|masters|mmed|mba|msc|mcom|honours|hons|postgrad|post-grad|pgdip|ca\(sa\)|chartered accountant|cima|acca|saica|gcc|mbchb|bds|bchd|bachelor\s+of\s+dental\s+surgery|bachelor\s+of\s+medicine|nqf\s*(8|9|10))\b/.test(s)) {
    return 6;
  }
  if (/\b(advanced diploma|adv\s*dip|bachelor|bcom|bsc|btech|beng|ba\b|llb|university degree|b\.?sc|b\.?com|b\.?eng|nqf\s*7|\bdegree\b)\b/.test(s)) {
    return 5;
  }
  if (/\b(national diploma|ndip|advanced certificate|n5|n6|n4-n6|n4–n6|nated|red seal|artisan|trade test|\bdiploma\b|nqf\s*6)\b/.test(s) && !/\b(postgraduate diploma|pgdip|advanced diploma)\b/.test(s)) {
    return 4;
  }
  if (
    /\b(higher certificate|ncv(\s*level)?\s*4|n[234]\b|nqf\s*[45]\b|samtrac|comsoc|comptia|psira|prdp|icd-10|fibre splicing|working at heights|forklift|first aid|icb|pastel|accredited certificate|trade certificate|\bcertificate\b)\b/.test(s) &&
    !/\bsenior certificate\b/.test(s) ||
    /(?:^|[\s,/])(a\+|n\+|network\+)(?:$|[\s,/])/i.test(s)
  ) {
    return 3;
  }
  if (/\b(matric|grade\s*12|nsc|senior certificate|high school)\b/.test(s)) {
    return 2;
  }
  if (/\b(grade\s*10|grade\s*11|learnership|internship|entry|no matric|abet|general worker|labour|cleaner|porter)\b/.test(s)) {
    return 1;
  }
  return 0;
}

const QUALIFICATION_DOMAINS: Array<{ domain: string; patterns: RegExp }> = [
  {
    domain: 'finance',
    patterns: /\b(accounting|accountant\w*|accounts?\s*(?:clerk|payable|receivable|officer|assistant|admin\w*)|chartered\s*account\w*|financ\w*|bcom\s*(?:in\s*)?(?:account\w*|financ\w*|audit\w*|tax\w*|econom\w*|invest\w*|bank\w*)|audit\w*|tax\w*|bookkeep\w*|pastel|sage|banking|fais|ica|saica|saipa|icb|economics|payroll|vat201|reconcil\w*)\b/i,
  },
  {
    domain: 'tech',
    patterns: /\b(computer\w*|software|informatic\w*|information technology|\bict\b|it\s+(?:support|systems?|technician|administrator|manager|specialist|analyst|infrastructure|helpdesk|security|governance|management)|(?:bsc|btech|ndip|diploma|degree|certificate)\s+in\s+it|developer\w*|software\s*engineer\w*|cloud\s*engineer\w*|network\s*engineer\w*|devops|cyber\w*|data\s*science|data\s*analyst|\bsaas\b|c\+\+|c#|\.net|golang|mern\s*stack|comptia|a\+|n\+|helpdesk|aws|azure|react|typescript|javascript|python|sql|docker|web\s*develop\w*|full[\s-]?stack|frontend|backend)\b/i,
  },
  {
    domain: 'civil_construction',
    patterns: /\b(civil|structural|quantity\s*survey\w*|construction|built\s*environment|town\s*planning|architecture)\b/i,
  },
  {
    domain: 'electrical_engineering',
    patterns: /\b(electrical|electronic|mechatronic\w*|instrumentation|wireman|high\s*voltage|power\s*systems|electrician)\b/i,
  },
  {
    domain: 'mechanical_engineering',
    patterns: /\b(mechanical|artisan|millwright|boilermaker|welder|fitter|turner|diesel\s*mechanic|industrial\s*engineering|manufacturing|rigging|automotive\s*mechanic)\b/i,
  },
  {
    domain: 'chemical_process',
    patterns: /\b(chemical\s*engineering|process\s*controller|plant\s*operator|metallurg\w*|petrochemical|water\s*treatment|mineral\s*processing)\b/i,
  },
  {
    domain: 'sheq_safety',
    patterns: /\b(sheq|samtrac|comsoc|safety\s*(?:officer|management)|ohsa|\bohs\b|nebosh|hira|working\s*at\s*heights)\b/i,
  },
  {
    domain: 'mining_geology',
    patterns: /\b(mining|geolog\w*|mineral|mine\s*surveyor|blasting)\b/i,
  },
  {
    domain: 'healthcare_nursing',
    patterns: /\b(nurs\w*|sanc|midwif\w*|enrolled\s*nurse|professional\s*nurse|clinical\s*nurse)\b/i,
  },
  {
    domain: 'healthcare_medicine',
    patterns: /\b(mbchb|medical\s*officer|physician|doctor|surgeon|paediatric\w*|psychiat\w*|obstetric\w*|anaesthet\w*|general\s*practitioner)\b/i,
  },
  {
    domain: 'healthcare_pharmacy',
    patterns: /\b(pharma\w*|sapc|dispensary)\b/i,
  },
  {
    domain: 'healthcare_allied',
    patterns: /\b(podiatr\w*|occupational\s*therap\w*|physiotherap\w*|radiograph\w*|speech\s*therap\w*|audiolog\w*|optometr\w*|dietitian|dietetic\w*|paramedic|emergency\s*medical|biomed\w*|sonograph\w*|dental\s*therap\w*|hpcsa|icd-10)\b/i,
  },
  {
    domain: 'logistics',
    patterns: /\b(logistics|supply\s*chain|fleet\s*management|dispatch|despatch|warehous\w*|inventory|prdp|code\s*10|code\s*14|freight|procurement|forklift|packer|picker|delivery\s*driver|truck\s*driver)\b/i,
  },
  {
    domain: 'retail_hospitality',
    patterns: /\b(retail|hospitality|cashier|merchandis\w*|fmcg|pos\b|till\s*operat\w*|tourism|upselling|culinary|chef|hotel\s*management|store\s*manager|account\s*manager|business\s*development|chief\s*of\s*staff)\b/i,
  },
  {
    domain: 'law_legal',
    patterns: /\b(\bllb\b|legal|attorney|advocate|conveyanc\w*|paralegal|magistrate|prosecutor|lpc|law\s+degree)\b/i,
  },
  {
    domain: 'human_resources',
    patterns: /\b(human\s*resources|\bhr\b|industrial\s*psychology|labour\s*relations|talent\s*acquisition|employee\s*relations|people\s*operations)\b/i,
  },
  {
    domain: 'public_office_admin',
    patterns: /\b(public\s*administration|public\s*management|municipal\s*admin\w*|office\s*management|office\s*admin\w*|business\s*administration|business\s*management|management\s*assistant|b\.?admin\b|administrative\s*(?:assistant|clerk|officer)|personal\s*assistant|secretarial|executive\s*assistant|registry|z83|data\s*captur\w*)\b/i,
  },
  {
    domain: 'general_labour',
    patterns: /\b(general worker|general assistant|cleaner|cleaning|groundskeeper|messenger|handyman|gardening|refuse|sanitation|security|psira|labour\w*)\b/i,
  },
  {
    domain: 'media_marketing',
    patterns: /\b(copywrit\w*|journalis\w*|media|marketing|communicat\w*|advertis\w*|public relations|\bpr\b|content produc\w*|graphic design\w*|multimedia|broadcast\w*|creative writing|brand management|digital marketing|drama|performing arts|film|publishing)\b/i,
  },
  {
    domain: 'education_training',
    patterns: /\b(education|teaching|\bbed\b|pgce|pedagog\w*|foundation phase|intermediate phase|early childhood|\becd\b|sace|curriculum|facilitator|assessor|moderator|skills development)\b/i,
  },
  {
    domain: 'science_lab',
    patterns: /\b(chemistry|chemist|biology|biolog\w*|biochemist\w*|microbiolog\w*|physics|environmental science|laboratory|biotechnolog\w*|food science|agricult\w*|agronom\w*)\b/i,
  },
  {
    domain: 'social_community',
    patterns: /\b(social\s*work|psychology|sociology|community\s*development|counselling)\b/i,
  },
];

const SPECIALIZED_ACADEMIC_DOMAINS = new Set([
  'finance',
  'tech',
  'civil_construction',
  'electrical_engineering',
  'mechanical_engineering',
  'chemical_process',
  'sheq_safety',
  'mining_geology',
  'healthcare_nursing',
  'healthcare_medicine',
  'healthcare_pharmacy',
  'healthcare_allied',
  'law_legal',
  'education_training',
  'science_lab',
  'social_community',
]);

// Directional / related field equivalence: e.g., BCom Finance or HR Degree is relevant for Business/Office Admin; Industrial/Mechanical aligns with Logistics/Operations where overlapping
const COMPATIBLE_ACADEMIC_DOMAIN_MAP: Record<string, string[]> = {
  public_office_admin: ['finance', 'human_resources', 'logistics', 'retail_hospitality', 'media_marketing'],
  logistics: ['public_office_admin', 'finance', 'retail_hospitality'],
  retail_hospitality: ['public_office_admin', 'media_marketing', 'finance'],
  human_resources: ['public_office_admin', 'social_community'],
  media_marketing: ['public_office_admin', 'retail_hospitality'],
  sheq_safety: ['chemical_process', 'mining_geology', 'mechanical_engineering', 'civil_construction', 'electrical_engineering'],
};

function detectDomains(text: string): string[] {
  return QUALIFICATION_DOMAINS.filter((d) => d.patterns.test(text || '')).map((d) => d.domain);
}

function countCompatibleDomainMatches(candDomains: Set<string>, vacDomains: string[]): {
  exactOverlapCount: number;
  compatibleOverlapCount: number;
} {
  let exactOverlapCount = 0;
  let compatibleOverlapCount = 0;
  for (const vd of vacDomains) {
    if (candDomains.has(vd)) {
      exactOverlapCount++;
      continue;
    }
    const compatList = COMPATIBLE_ACADEMIC_DOMAIN_MAP[vd] || [];
    if (compatList.some((cd) => candDomains.has(cd))) {
      compatibleOverlapCount++;
    }
  }
  return { exactOverlapCount, compatibleOverlapCount };
}

const IMPLICIT_CREDENTIAL_DOMAINS: Array<{
  domain: string;
  jobPattern: RegExp;
  candidatePattern: RegExp;
  impliedRequirement: string;
  impliedCredentialType: UpskillCredentialType;
}> = [
  {
    domain: 'finance',
    jobPattern: /\b(accountant|chartered accountant|ca\(sa\)|auditor|bookkeeper|tax specialist|financial manager|finance manager|financial controller|cfo|payroll specialist|treasury)\b/i,
    candidatePattern: /\b(accounting|accountant\w*|accounts?\s*(?:clerk|payable|receivable|officer|assistant)|financ\w*|bcom\s*(?:in\s*)?(?:account|financ|audit|tax|econom)|financial audit|internal audit|external audit|auditor|auditing|tax\w*|bookkeep\w*|pastel|sage|ca\(sa\)|saica|saipa|cima|acca|icb|payroll)\b/i,
    impliedRequirement: 'Finance / Accounting qualification',
    impliedCredentialType: 'Degree',
  },
  {
    domain: 'tech',
    jobPattern: /\b(software\s*developers?|software\s*engineers?|devops|cloud\s*engineers?|cybersecurity|data\s*scientists?|full[- ]?stack|frontend\s*developers?|backend\s*developers?|systems?\s*analysts?|technical\s*vetting|\bsaas\b)\b/i,
    candidatePattern: /\b(computer\w*|software|informatic\w*|information technology|\bict\b|it\s+(?:support|systems?|technician|administrator|manager|specialist|analyst|infrastructure|helpdesk)|(?:bsc|btech|ndip|diploma|degree|certificate)\s+in\s+it|developer|programming|react|python|java|typescript|javascript|aws|azure|sql|cloud\s*(?:engineer|architect|computing)|golang|c\+\+|c#|\.net)\b/i,
    impliedRequirement: 'IT / Computer Science qualification or Software Portfolio',
    impliedCredentialType: 'Diploma',
  },
  {
    domain: 'civil_construction',
    jobPattern: /\b(civil engineer|structural engineer|quantity surveyor|construction manager|town planner)\b/i,
    candidatePattern: /\b(civil|structural|quantity\s*survey\w*|construction|built\s*environment|town\s*planning|sacpcmp|ecsa)\b/i,
    impliedRequirement: 'Civil Engineering / Built Environment qualification',
    impliedCredentialType: 'Degree',
  },
  {
    domain: 'electrical_engineering',
    jobPattern: /\b(electrician|electrical engineer|electrical technician|instrumentation technician|millwright)\b/i,
    candidatePattern: /\b(electrical|electronic|instrumentation|millwright|wireman|red seal|trade test|n[2-6])\b/i,
    impliedRequirement: 'Electrical Engineering / Red Seal Trade qualification',
    impliedCredentialType: 'Diploma',
  },
  {
    domain: 'mechanical_engineering',
    jobPattern: /\b(mechanical engineer|boilermaker|fitter and turner|diesel mechanic|coded welder|plant artisan)\b/i,
    candidatePattern: /\b(mechanical|boilermaker|fitter|turner|welder|diesel\s*mechanic|red seal|trade test|n[2-6])\b/i,
    impliedRequirement: 'Mechanical Engineering / Red Seal Trade qualification',
    impliedCredentialType: 'Diploma',
  },
  {
    domain: 'healthcare_nursing',
    jobPattern: /\b(registered nurse|professional nurse|enrolled nurse|staff nurse|nursing manager|nurse)\b/i,
    candidatePattern: /\b(nurs\w*|sanc|midwif\w*)\b/i,
    impliedRequirement: 'Accredited Nursing Qualification & SANC Registration',
    impliedCredentialType: 'Diploma',
  },
  {
    domain: 'healthcare_medicine',
    jobPattern: /\b(medical officer|medical doctor|physician|surgeon|paediatrician|psychiatrist|general practitioner)\b/i,
    candidatePattern: /\b(mbchb|medicine|medical\s*doctor|medical\s*officer|hpcsa)\b/i,
    impliedRequirement: 'MBChB / Medical Degree & HPCSA Registration',
    impliedCredentialType: 'Degree',
  },
  {
    domain: 'healthcare_pharmacy',
    jobPattern: /\b(pharmacist|pharmacy manager|locum pharmacist)\b/i,
    candidatePattern: /\b(pharma\w*|sapc|bpharm)\b/i,
    impliedRequirement: 'BPharm & SAPC Registration',
    impliedCredentialType: 'Degree',
  },
  {
    domain: 'healthcare_allied',
    jobPattern: /\b(podiatrist|occupational therapist|physiotherapist|radiographer|paramedic|dietitian|speech therapist|optometrist)\b/i,
    candidatePattern: /\b(podiatr\w*|occupational\s*therap\w*|physiotherap\w*|radiograph\w*|paramedic|dietit\w*|speech\s*therap\w*|optometr\w*|hpcsa)\b/i,
    impliedRequirement: 'Allied Health Degree/Diploma & HPCSA Registration',
    impliedCredentialType: 'Degree',
  },
  {
    domain: 'law_legal',
    jobPattern: /\b(attorney|advocate|legal counsel|conveyancer|magistrate|prosecutor)\b/i,
    candidatePattern: /\b(\bllb\b|\blaw\b|legal|attorney|advocate|conveyanc\w*|lpc|admitted)\b/i,
    impliedRequirement: 'LLB / Legal Practice qualification',
    impliedCredentialType: 'Degree',
  },
  {
    domain: 'media_marketing',
    jobPattern: /\b(copywriter|content producer|journalist|public relations|communications officer|communications specialist|marketing manager|brand manager|graphic designer)\b/i,
    candidatePattern: /\b(media|marketing|journalis\w*|communicat\w*|copywrit\w*|advertis\w*|public relations|graphic design\w*|multimedia|english|creative writing|brand|digital marketing|publishing)\b/i,
    impliedRequirement: 'Communications / Journalism / Marketing qualification',
    impliedCredentialType: 'Diploma',
  },
];

function evaluateImplicitCredentialGate(
  candidateText: string,
  vacancyText: string
): { blocked: boolean; reason?: string; credentialType?: UpskillCredentialType } {
  for (const rule of IMPLICIT_CREDENTIAL_DOMAINS) {
    if (rule.jobPattern.test(vacancyText) && !rule.candidatePattern.test(candidateText)) {
      return {
        blocked: true,
        reason: rule.impliedRequirement,
        credentialType: rule.impliedCredentialType,
      };
    }
  }
  return { blocked: false };
}

interface VacancyCredentialRequirement {
  minTier: number;
  maxMentionedTier: number;
  allowsProvenExperience: boolean;
  requiresSpecificCert: boolean;
  specificCertKeywords: string[];
  preferredCredentialType: UpskillCredentialType;
}

const SPECIFIC_CERT_PATTERN = /\b(psira|samtrac|comsoc|comptia|a\+|n\+|prdp|code\s*10|code\s*14|code\s*8|icd-10|fibre splicing|working at heights|first aid|forklift|firefighting|sapc|sanc|hpcsa|gcc|icb|sage pastel|red seal|trade test|ncv(\s*level)?\s*4|n2|n3|n4|higher certificate)\b/gi;

function inferVacancyCredentialRequirement(vacancy: JobVacancy): VacancyCredentialRequirement {
  const minQualText = (
    vacancy.minimumQualification ||
    vacancy.deducedRequirements?.minimumQualification ||
    ''
  ).trim();
  const rawEduText = (vacancy.educationRequired || '').trim();
  const eduText =
    minQualText && !/^(unclear|not specified|relevant qualification|see posting|see deduced)/i.test(minQualText)
      ? minQualText
      : rawEduText;
  const reqQualLines = (vacancy.requirements || []).filter((r) =>
    /\b(matric|grade\s*1[0-2]|degree|diploma|certificate|bcom|bsc|beng|btech|llb|nqf|n[2-6]|psira|samtrac|prdp|comptia|red seal|trade test|honours|masters|ca\(sa\)|sanc|sapc|gcc|abet)\b/i.test(r)
  );
  const combinedEdu = [minQualText, rawEduText, ...reqQualLines].filter(Boolean).join(' ; ');
  const combinedAll = `${vacancy.title || ''} ${combinedEdu}`.toLowerCase();

  const allowsProvenExperience = /\b(proven\s*(sa\s*|work\s*)?experience|equivalent\s*(practical\s*)?experience|proven\s*(software\s*)?portfolio|relevant\s+qualification\s+or\s+(sa\s+|work\s+)?experience)\b/i.test(
    combinedEdu
  );

  // Parse conjunction clauses (' + ' or ';') and 'or' / ',' / '/' alternatives
  const parseClauseTier = (sourceText: string) => {
    const parts = sourceText
      .split(/\s+\+\s+|;+/)
      .map((p) => p.trim())
      .filter(Boolean);

    let localMin = 0;
    let localMax = 0;
    let hasMandatoryPartCert = false;

    for (const part of parts) {
      const normalizedPart = part
        .replace(/grade\s*10\s*[/–-]\s*(grade\s*)?11/gi, 'grade 10')
        .replace(/grade\s*10\s*[/–-]\s*12/gi, 'grade 10')
        .replace(/grade\s*11\s*[/–-]\s*12/gi, 'grade 11')
        .replace(/nqf\s*([4-8])\s*[/–-]\s*([4-9])/gi, 'nqf $1')
        .replace(/n([2-6])\s*[/–-]\s*n?([2-6])/gi, 'n$1');

      const alts = normalizedPart
        .split(/\s+(?:or|\/)\s+|,|(?:\s*\/\s*(?=[a-z]*(?:matric|grade|degree|diploma|cert|bcom|bsc|beng|btech|ndip|tvet|n[2-6]|samtrac|comsoc|red seal|proven|abet|icb|honours|ca\(sa\))))/i)
        .map((a) => a.trim())
        .filter(Boolean);

      const altTiers: number[] = [];
      for (const alt of alts) {
        if (/\b(proven|portfolio|equivalent experience)\b/i.test(alt) && !/\b(degree|diploma|certificate|matric)\b/i.test(alt)) {
          continue;
        }
        const t = inferQualificationTier(alt);
        if (t > 0) {
          altTiers.push(t);
          if (t > localMax) localMax = t;
        }
      }

      if (altTiers.length > 0) {
        const partMin = Math.min(...altTiers);
        const isPermitOnlyClause =
          /\b(psira|prdp|code\s*8|code\s*10|code\s*14|first aid|forklift|firefighting|samtrac|working at heights|comptia)\b/i.test(part) &&
          !/\b(higher certificate|ncv|n[2-6]\b|national diploma|diploma|degree|bcom|bsc|beng|btech|llb|honours|masters|phd|trade test|red seal)\b/i.test(part);
        if (!isPermitOnlyClause && partMin > localMin) {
          localMin = partMin;
        }
        if (partMin >= 3 && SPECIFIC_CERT_PATTERN.test(part)) {
          hasMandatoryPartCert = true;
        }
        SPECIFIC_CERT_PATTERN.lastIndex = 0;
      }
    }

    return { localMin, localMax, hasMandatoryPartCert };
  };

  let { localMin: minTier, localMax: maxMentionedTier, hasMandatoryPartCert } = parseClauseTier(
    eduText || vacancy.title || ''
  );

  if (minTier === 0 && combinedEdu) {
    const combinedParsed = parseClauseTier(combinedEdu);
    minTier = combinedParsed.localMin;
    maxMentionedTier = Math.max(maxMentionedTier, combinedParsed.localMax);
    hasMandatoryPartCert = hasMandatoryPartCert || combinedParsed.hasMandatoryPartCert;
  }

  if (minTier === 0) {
    const fallback = inferQualificationTier(combinedEdu || vacancy.title || '');
    minTier = fallback || 2;
    maxMentionedTier = Math.max(maxMentionedTier, minTier);
  }

  const certMatches = Array.from(
    new Set(
      (`${combinedEdu} ${(vacancy.skills || []).join(' ')} ${(vacancy.requirements || []).join(' ')}`
        .match(SPECIFIC_CERT_PATTERN) || []
      ).map((m) => m.toLowerCase().trim())
    )
  );

  const eduSpecificMatches = Array.from(
    new Set(
      (`${combinedEdu} ${vacancy.licenseRequired || ''}`.match(SPECIFIC_CERT_PATTERN) || []).map((m) =>
        m.toLowerCase().trim()
      )
    )
  );

  const hasRequiredPlusCert = /\s+\+\s+/.test(eduText) && eduSpecificMatches.length > 0;
  const requiresSpecificCert =
    minTier === 3 ||
    hasMandatoryPartCert ||
    hasRequiredPlusCert ||
    (minTier >= 3 && eduSpecificMatches.some((c) => !/^(n2|n3|n4|red seal|trade test)$/.test(c)));

  let preferredCredentialType: UpskillCredentialType = 'Short Course';
  if (minTier >= 5 || (/\b(degree|bcom|bsc|beng|btech|llb|honours|masters|ca\(sa\)|phd)\b/i.test(combinedAll) && minTier >= 5)) {
    preferredCredentialType = 'Degree';
  } else if (minTier === 4) {
    preferredCredentialType = 'Diploma';
  } else if (minTier === 3 || requiresSpecificCert || (minTier === 2 && !/\bgrade\s*10\b/i.test(eduText))) {
    preferredCredentialType = 'Certificate';
  }

  return {
    minTier,
    maxMentionedTier: Math.max(minTier, maxMentionedTier),
    allowsProvenExperience,
    requiresSpecificCert,
    specificCertKeywords: eduSpecificMatches.length > 0 ? eduSpecificMatches : certMatches,
    preferredCredentialType,
  };
}

export interface CompleteCvSignals {
  qualTexts: string[];
  postSchoolQualTexts: string[];
  incompleteQualTexts: string[];
  hasIncompleteQualification: boolean;
  formalTier: number;
  academicFormalTier: number;
  strengths: string[]; // resume.skills.technical (Strengths in StepByStepForm)
  aptitudes: string[]; // resume.skills.soft (Aptitudes in StepByStepForm)
  trainingTools: string[]; // resume.skills.tools (Training in StepByStepForm)
  skillLevels: Record<string, number>;
  experienceTexts: string[];
  experienceHighlights: string[];
  projectTexts: string[];
  projectTechs: string[];
  certifications: string[];
  license: string;
  languages: string[];
  allSkillAndStrengthEntries: Array<{
    label: string;
    norm: string;
    source: 'strength' | 'aptitude' | 'training' | 'project' | 'certification' | 'language' | 'education';
    level: number;
  }>;
  fullContextText: string;
  allEvidenceCorpusLower: string;
}

export function extractCompleteCvSignals(resume: ResumeData): CompleteCvSignals {
  const edus = Array.isArray(resume.education) ? resume.education : [];
  const completedEdus = edus.filter((e) => !isEducationRecordIncomplete(e));
  const incompleteEdus = edus.filter((e) => isEducationRecordIncomplete(e));

  const formatEduText = (e: ResumeData['education'][number]) =>
    `${e.level || ''} ${e.qualificationLevel || ''} ${e.degree || ''} ${e.course || ''} ${e.stream || ''} ${e.major || ''} ${e.highestLevelObtained || ''} ${e.field || ''} ${(e.subjects || []).join(' ')} ${e.honors || ''} ${e.institution || ''}`.trim();

  // Only completed qualifications count toward matching signals
  const qualTexts = completedEdus.map(formatEduText).filter(Boolean);
  const incompleteQualTexts = incompleteEdus.map(formatEduText).filter(Boolean);
  const hasIncompleteQualification = incompleteEdus.length > 0;

  const postSchoolQualTexts = completedEdus
    .filter((e) => {
      const levelLower = `${e.level || ''} ${e.qualificationLevel || ''} ${e.degree || ''}`.toLowerCase();
      return !/high\s*school|matric|grade\s*\d+|no formal/i.test(levelLower) ||
        /\b(advanced diploma|higher certificate|advanced certificate|degree|diploma|certificate|bcom|bsc|ba\b|btech|beng|llb|honours|masters|phd|n[1-6]\b|ncv|nqf\s*[5-9]|nqf\s*10)\b/i.test(levelLower);
    })
    .map(formatEduText)
    .filter(Boolean);

  const eduTier = completedEdus.reduce(
    (max, e) =>
      Math.max(
        max,
        inferQualificationTier(
          `${e.level || ''} ${e.qualificationLevel || ''} ${e.degree || ''} ${e.course || ''} ${e.stream || ''} ${e.major || ''} ${e.highestLevelObtained || ''} ${e.field || ''}`
        )
      ),
    0
  );

  const certs = Array.from(
    new Set([
      ...(Array.isArray(resume.certifications) ? resume.certifications : []),
      ...(Array.isArray(resume.certificationsTools) ? resume.certificationsTools : []),
      ...(Array.isArray(resume.certificationsWorkplace) ? resume.certificationsWorkplace : []),
      ...(Array.isArray(resume.certificationsGeneral) ? resume.certificationsGeneral : []),
    ])
  ).filter(Boolean);
  const certTier = certs.reduce((max, c) => Math.max(max, inferQualificationTier(c)), 0);

  const strengths = Array.from(
    new Set([
      ...(resume.skills?.technical || []),
      ...(resume.skills?.tools || []),
      ...certs,
    ].filter(Boolean))
  );
  const aptitudes = Array.from(
    new Set([
      ...(resume.aptitudes || []),
      ...(resume.skills?.soft || []),
    ].filter(Boolean))
  );
  const trainingTools = Array.from(
    new Set([
      ...(resume.skills?.tools || []),
      ...(resume.certificationsTools || []),
      ...(resume.skills?.technical || []),
    ].filter(Boolean))
  );
  const skillLevels = resume.skills?.levels || {};

  const exps = Array.isArray(resume.experience) ? resume.experience : [];
  const experienceHighlights = exps.flatMap((x) => (Array.isArray(x.highlights) ? x.highlights : [])).filter(Boolean);
  const experienceTexts = exps
    .map((x) => `${x.role || ''} ${x.company || ''} ${(x.highlights || []).join(' ')}`.trim())
    .filter(Boolean);

  const projs = Array.isArray(resume.projects) ? resume.projects : [];
  const projectTechs = projs.flatMap((p) => (Array.isArray(p.technologies) ? p.technologies : [])).filter(Boolean);
  const projectTexts = projs
    .map((p) =>
      `${p.title || ''} ${p.role || ''} ${p.description || ''} ${(p.highlights || []).join(' ')} ${(p.technologies || []).join(' ')}`.trim()
    )
    .filter(Boolean);

  const eduSubjects = completedEdus.flatMap((e) => [...(e.subjects || []), ...(e.honors ? [e.honors] : [])]).filter(Boolean);
  const languages = (Array.isArray(resume.languages) ? resume.languages : [])
    .map((l) => l.language)
    .filter(Boolean);

  const license = (resume.personalInfo?.drivingLicense || '').trim();
  const academicFormalTier = Math.max(eduTier, inferQualificationTier(qualTexts.join(' ')));
  const formalTier = Math.max(academicFormalTier, certTier);

  const allSkillAndStrengthEntries: CompleteCvSignals['allSkillAndStrengthEntries'] = [];
  const seenNorms = new Set<string>();
  const addEntry = (
    label: string,
    source: CompleteCvSignals['allSkillAndStrengthEntries'][number]['source']
  ) => {
    const clean = (label || '').trim();
    const norm = normalizePhrase(clean);
    if (!norm || seenNorms.has(`${source}:${norm}`)) return;
    seenNorms.add(`${source}:${norm}`);
    const level = typeof skillLevels[clean] === 'number' ? skillLevels[clean] : 3;
    allSkillAndStrengthEntries.push({ label: clean, norm, source, level });
  };

  strengths.forEach((s) => addEntry(s, 'strength'));
  aptitudes.forEach((s) => addEntry(s, 'aptitude'));
  trainingTools.forEach((s) => addEntry(s, 'training'));
  projectTechs.forEach((s) => addEntry(s, 'project'));
  certs.forEach((s) => addEntry(s, 'certification'));
  eduSubjects.forEach((s) => addEntry(s, 'education'));
  languages.forEach((s) => addEntry(s, 'language'));

  const fullContextText = [
    resume.personalInfo?.title || '',
    resume.summary || '',
    ...experienceTexts,
    ...projectTexts,
    ...strengths,
    ...aptitudes,
    ...trainingTools,
    ...certs,
    license,
    ...languages,
    ...eduSubjects,
  ]
    .filter(Boolean)
    .join(' ')
    .trim();

  const allEvidenceCorpusLower = normalizePhrase(`${qualTexts.join(' ')} ${fullContextText}`);

  return {
    qualTexts,
    postSchoolQualTexts,
    incompleteQualTexts,
    hasIncompleteQualification,
    formalTier,
    academicFormalTier,
    strengths,
    aptitudes,
    trainingTools,
    skillLevels,
    experienceTexts,
    experienceHighlights,
    projectTexts,
    projectTechs,
    certifications: certs,
    license,
    languages,
    allSkillAndStrengthEntries,
    fullContextText,
    allEvidenceCorpusLower,
  };
}

function findSemanticCompetencyMatch(
  targetPhrase: string,
  corpusLower: string,
  corpusEntries: string[]
): { matched: boolean; matchType: 'direct' | 'transferable'; evidenceHint?: string } {
  const targetNorm = normalizePhrase(targetPhrase);
  if (!targetNorm) return { matched: false, matchType: 'direct' };

  // 1. Direct or substring match against explicit CV entries
  const directEntry = corpusEntries.find((entry) => {
    const e = normalizePhrase(entry);
    return e && (e === targetNorm || e.includes(targetNorm) || targetNorm.includes(e));
  });
  if (directEntry) {
    return { matched: true, matchType: 'direct', evidenceHint: directEntry };
  }

  // 2. Direct phrase match inside complete CV corpus
  if (targetNorm.length >= 3 && corpusLower.includes(targetNorm)) {
    return { matched: true, matchType: 'direct', evidenceHint: targetPhrase };
  }

  // 3. Semantic cluster equivalence (e.g., "staff supervision" <-> "team leadership")
  for (const cluster of SEMANTIC_COMPETENCY_CLUSTERS) {
    const targetInCluster = cluster.aliases.some(
      (alias) => targetNorm.includes(alias) || alias.includes(targetNorm)
    );
    if (!targetInCluster) continue;
    const matchedAliasInEntries = corpusEntries.find((entry) => {
      const eNorm = normalizePhrase(entry);
      return cluster.aliases.some((alias) => eNorm.includes(alias) || alias.includes(eNorm));
    });
    if (matchedAliasInEntries) {
      return {
        matched: true,
        matchType: 'transferable',
        evidenceHint: `${matchedAliasInEntries} (${cluster.canonical})`,
      };
    }
    const matchedAliasInCorpus = cluster.aliases.find((alias) => corpusLower.includes(alias));
    if (matchedAliasInCorpus) {
      return {
        matched: true,
        matchType: 'transferable',
        evidenceHint: `${matchedAliasInCorpus} (${cluster.canonical})`,
      };
    }
  }

  // 4. Meaningful token / stem overlap
  const tokens = tokenizeKeywords(targetPhrase);
  if (tokens.length === 0) return { matched: false, matchType: 'direct' };
  const matchedTokens = tokens.filter((t) => {
    const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${escaped}`, 'i').test(corpusLower)) return true;
    if (t.length >= 5) {
      const stem = t.replace(/(?:ation|ment|ning|ing|ers|er|ed|es|s)$/i, '');
      if (stem.length >= 4) {
        const escapedStem = stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`\\b${escapedStem}`, 'i').test(corpusLower);
      }
    }
    return false;
  });

  const rawWordCount = targetNorm.split(/\s+/).filter(Boolean).length;
  if (tokens.length === 1) {
    // Do not let a multi-word tool/code like "Civil 3D" match solely on "Civil"
    if (rawWordCount >= 2) {
      return { matched: false, matchType: 'direct' };
    }
    return {
      matched: matchedTokens.length === 1 && tokens[0].length >= 4,
      matchType: 'direct',
      evidenceHint: matchedTokens[0],
    };
  }
  const hit = matchedTokens.length >= Math.max(2, Math.ceil(tokens.length * 0.65));
  return {
    matched: hit,
    matchType: 'transferable',
    evidenceHint: hit ? matchedTokens.join(', ') : undefined,
  };
}

function matchPhraseInCorpus(targetPhrase: string, corpusLower: string, corpusEntries: string[]): boolean {
  return findSemanticCompetencyMatch(targetPhrase, corpusLower, corpusEntries).matched;
}

function checkProvenExperienceFit(
  signals: CompleteCvSignals,
  resumeYears: number,
  vacancy: JobVacancy,
  vacReq: VacancyCredentialRequirement
): boolean {
  if (!vacReq.allowsProvenExperience) return false;
  const reqYears = Math.max(1, parseRequiredYears(`${vacancy.experienceRequired || ''} ${vacancy.jobLevel || ''} ${vacancy.title || ''}`));
  if (resumeYears < Math.max(1, reqYears - 1) && signals.experienceTexts.length === 0 && signals.projectTexts.length === 0) {
    return false;
  }

  const vacDomains = detectDomains(
    `${vacancy.actualFunctionalRole || vacancy.title || ''} ${vacancy.minimumQualification || vacancy.educationRequired || ''}`
  );
  const candDomains = new Set([
    ...detectDomains(signals.experienceTexts.join(' ')),
    ...detectDomains(signals.projectTexts.join(' ')),
    ...detectDomains([...signals.strengths, ...signals.trainingTools].join(' ')),
  ]);
  const domainHit = vacDomains.some((d) => candDomains.has(d));

  const vacTokens = tokenizeKeywords(`${vacancy.actualFunctionalRole || vacancy.title || ''} ${(vacancy.skills || []).join(' ')}`);
  const expAndProjTokens = tokenizeKeywords(`${signals.experienceTexts.join(' ')} ${signals.projectTexts.join(' ')} ${signals.strengths.join(' ')} ${signals.trainingTools.join(' ')}`);
  const keywordHits = vacTokens.filter((vt) => expAndProjTokens.some((ct) => ct === vt || ct.includes(vt) || vt.includes(ct))).length;

  return domainHit && keywordHits >= 1;
}

function computeSkillsScore(
  signals: CompleteCvSignals,
  vacancy: JobVacancy
): {
  points: number;
  matchedSkills: string[];
  matchedStrengths: string[];
  matchedCertifications: string[];
} {
  // Isolate Skills (15%) strictly to Strengths (technical), Training/Tools, Projects, Languages & Certs (Aptitudes live in aptitudesScore 3%)
  const explicitEntries = [
    ...signals.strengths,
    ...signals.trainingTools,
    ...signals.projectTechs,
    ...signals.certifications,
    ...signals.languages,
    ...(signals.license ? [signals.license] : []),
  ];

  const skillEvidenceCorpusLower = normalizePhrase(
    `${signals.qualTexts.join(' ')} ${resumeTextWithoutAptitudes(signals)}`
  );

  const vacSkillsText = (vacancy.skills || []).join(' ').toLowerCase();
  const vacFullLower = normalizePhrase(
    `${vacancy.title || ''} ${vacancy.description || ''} ${(vacancy.requirements || []).join(' ')} ${(vacancy.responsibilities || []).join(' ')} ${vacancy.licenseRequired || ''} ${vacancy.educationRequired || ''} ${vacSkillsText}`
  );

  // 1. Forward match: Vacancy hard/technical skills matched in CV strengths, training/tools, highlights, projects, summary
  const matchedSkills: string[] = [];
  for (const vs of vacancy.skills || []) {
    if (matchPhraseInCorpus(vs, skillEvidenceCorpusLower, explicitEntries)) {
      matchedSkills.push(vs);
    }
  }
  const skillRatio = (vacancy.skills?.length || 0) > 0 ? matchedSkills.length / vacancy.skills.length : 0;

  // 2. Reverse match: Candidate's Strengths, Training/Tools, Project Techs & Languages matched against Vacancy requirements/description/skills
  const matchedStrengths: string[] = [];
  const seenStrengths = new Set<string>();
  let strengthBonusWeight = 0;

  for (const entry of signals.allSkillAndStrengthEntries) {
    if (entry.source === 'certification' || entry.source === 'aptitude') continue;
    const isMatchedInVacancy =
      vacFullLower.includes(entry.norm) ||
      matchPhraseInCorpus(entry.label, vacFullLower, vacancy.skills || []);
    if (isMatchedInVacancy && !seenStrengths.has(entry.norm)) {
      seenStrengths.add(entry.norm);
      matchedStrengths.push(entry.label);
      const lvlMultiplier = entry.level >= 4 ? 1.25 : 1;
      strengthBonusWeight += lvlMultiplier;
    }
  }

  // 3. Certifications & Driving License matched
  const matchedCertifications: string[] = [];
  const normCerts = [...signals.certifications, signals.license].filter(Boolean);
  for (const cert of normCerts) {
    const tokens = tokenizeKeywords(cert);
    const certLower = cert.toLowerCase().trim();
    const matchesCert =
      vacFullLower.includes(normalizePhrase(certLower)) ||
      tokens.some((t) => vacFullLower.includes(t));
    if (matchesCert) {
      matchedCertifications.push(cert);
    }
  }

  const skillPts = Math.round(skillRatio * 10);
  const strengthPts = Math.min(4, Math.round(strengthBonusWeight * 1.2));
  const certPts = matchedCertifications.length > 0 ? Math.min(3, matchedCertifications.length + 1) : 0;

  return {
    points: Math.min(15, skillPts + strengthPts + certPts),
    matchedSkills,
    matchedStrengths,
    matchedCertifications,
  };
}

function resumeTextWithoutAptitudes(signals: CompleteCvSignals): string {
  return [
    ...signals.experienceTexts,
    ...signals.projectTexts,
    ...signals.strengths,
    ...signals.trainingTools,
    ...signals.certifications,
    signals.license,
    ...signals.languages,
  ]
    .filter(Boolean)
    .join(' ');
}

const APTITUDE_SYNONYM_GROUPS: string[][] = [
  ['attention to detail', 'accuracy', 'thoroughness', 'precision', 'meticulous', 'detail oriented'],
  ['communication', 'clear communication', 'active listening', 'interpersonal', 'verbal', 'written'],
  ['teamwork', 'team collaboration', 'collaboration', 'team player'],
  ['time management', 'deadline driven', 'punctuality', 'prioritisation', 'prioritization', 'organized', 'organisational'],
  ['problem solving', 'analytical thinking', 'critical thinking', 'troubleshooting', 'decision making'],
  ['reliability', 'dependability', 'accountability', 'work ethic', 'integrity', 'honesty', 'trustworthy'],
  ['adaptability', 'fast learner', 'flexibility', 'initiative', 'self motivated', 'proactive'],
  ['customer service', 'customer empathy', 'empathy', 'patience under pressure', 'client focus', 'conflict resolution'],
  ['leadership', 'supervision', 'mentoring', 'coaching', 'multitasking'],
];

function inferDefaultAptitudesForVacancy(vacancy: JobVacancy): string[] {
  const s = `${vacancy.title || ''} ${vacancy.industry || ''} ${vacancy.jobLevel || ''} ${vacancy.description || ''} ${(vacancy.requirements || []).join(' ')}`.toLowerCase();
  const deduced: string[] = [];
  if (/\b(account|audit|tax|cashier|data|admin|clerk|compliance|quality|inspector|lab)\b/.test(s)) {
    deduced.push('Attention to Detail', 'Accuracy & Thoroughness');
  }
  if (/\b(customer|client|retail|sales|reception|call centre|nurse|patient|care|support)\b/.test(s)) {
    deduced.push('Clear Communication', 'Customer Empathy');
  }
  if (/\b(manager|supervisor|lead|coordinator|principal|foreman)\b/.test(s)) {
    deduced.push('Leadership', 'Decision Making');
  }
  if (/\b(engineer|developer|technician|artisan|mechanic|analyst|specialist|it\b)\b/.test(s)) {
    deduced.push('Problem Solving', 'Analytical Thinking');
  }
  if (/\b(driver|warehouse|logistics|security|general|cleaner|packer|picker)\b/.test(s)) {
    deduced.push('Dependability', 'Time Management');
  }
  if (deduced.length < 3) {
    deduced.push('Time Management', 'Team Collaboration', 'Communication', 'Work Ethic');
  }
  return Array.from(new Set(deduced)).slice(0, 6);
}

function computeAptitudesScore(
  cvAptitudes: string[],
  deducedVacancyAptitudes: string[],
  vacancy: JobVacancy
): {
  points: number;
  matchedAptitudes: string[];
  targetAptitudes: string[];
} {
  const cleanCv = cvAptitudes.map((a) => a.trim()).filter(Boolean);
  const targetAptitudes = Array.from(
    new Set(
      deducedVacancyAptitudes.length > 0
        ? deducedVacancyAptitudes
        : inferDefaultAptitudesForVacancy(vacancy)
    )
  ).filter(Boolean);

  if (cleanCv.length === 0 || targetAptitudes.length === 0) {
    return { points: 0, matchedAptitudes: [], targetAptitudes };
  }

  const matchedAptitudes: string[] = [];
  const normTargets = targetAptitudes.map((t) => ({ raw: t, norm: normalizePhrase(t) }));

  for (const candApt of cleanCv) {
    const candNorm = normalizePhrase(candApt);
    if (!candNorm) continue;

    const directHit = normTargets.some(
      (t) =>
        t.norm === candNorm ||
        t.norm.includes(candNorm) ||
        candNorm.includes(t.norm) ||
        matchPhraseInCorpus(candApt, targetAptitudes.map((x) => normalizePhrase(x)).join(' '), targetAptitudes)
    );

    const synonymGroupHit = APTITUDE_SYNONYM_GROUPS.some((group) => {
      const candInGroup = group.some((syn) => candNorm.includes(syn) || syn.includes(candNorm));
      if (!candInGroup) return false;
      return normTargets.some((t) =>
        group.some((syn) => t.norm.includes(syn) || syn.includes(t.norm))
      );
    });

    if (directHit || synonymGroupHit) {
      matchedAptitudes.push(candApt);
    }
  }

  const hitCount = matchedAptitudes.length;
  const targetDenom = Math.max(1, Math.min(3, targetAptitudes.length));
  const ratio = hitCount / targetDenom;
  let points = 0;
  if (hitCount >= 3 || ratio >= 0.75) {
    points = 3;
  } else if (hitCount === 2 || ratio >= 0.45) {
    points = 2;
  } else if (hitCount === 1) {
    points = 1;
  }

  return {
    points,
    matchedAptitudes: Array.from(new Set(matchedAptitudes)),
    targetAptitudes,
  };
}

function parseRequiredYears(text: string): number {
  const s = (text || '').toLowerCase();
  const rangeMatch = s.match(/(\d+)\s*[-–]\s*(\d+)\s*y/);
  if (rangeMatch) return Number(rangeMatch[1]) || 0;
  const plusMatch = s.match(/(\d+)\+?\s*y/);
  if (plusMatch) return Number(plusMatch[1]) || 0;
  if (/\b(no experience|entry|general worker|intern|learnership|0\s*year)\b/.test(s)) return 0;
  if (/\b(senior|lead|manager|principal|executive)\b/.test(s)) return 5;
  if (/\b(mid|intermediate)\b/.test(s)) return 3;
  return 1;
}

function inferResumeYears(resume: ResumeData): number {
  const metrics = extractWorkExperienceMetrics(resume.experience);
  if (metrics.totalYears > 0) return metrics.totalYears;
  return metrics.roles.length > 0 ? Math.max(1, metrics.roles.length) : 0;
}

function computeHeuristicDeliberationScore(
  qualificationScore: number,
  skillsScore: number,
  experienceScore: number,
  candidateContextText: string,
  vacancy: JobVacancy,
  blocked: boolean
): number {
  if (blocked) return 0;
  const candTokens = tokenizeKeywords(candidateContextText);
  const vacTokens = tokenizeKeywords(
    `${vacancy.title} ${vacancy.description} ${(vacancy.requirements || []).join(' ')} ${(vacancy.responsibilities || []).join(' ')} ${vacancy.industry}`
  );
  const overlap = vacTokens.filter((vt) => candTokens.some((ct) => ct === vt || ct.includes(vt))).length;
  let pts = 0;
  if (qualificationScore >= 45) pts += 2;
  else if (qualificationScore >= 25) pts += 1;
  if (skillsScore >= 6) pts += 1;
  if (experienceScore >= 4) pts += 1;
  if (overlap >= 3) pts += 1;
  return Math.min(5, pts);
}

export function isResumeCompleted(resume?: ResumeData | null): boolean {
  if (!resume) return false;
  const nameParts = (resume.personalInfo?.fullName || '').trim().split(/\s+/).filter(Boolean);
  const hasNameAndSurname = nameParts.length >= 2;
  const hasContact = Boolean(
    resume.personalInfo?.email?.trim() && resume.personalInfo?.phone?.trim()
  );
  const hasEdu =
    Array.isArray(resume.education) &&
    resume.education.some((e) =>
      Boolean(
        e.degree?.trim() ||
          e.course?.trim() ||
          e.highestLevelObtained?.trim() ||
          e.field?.trim() ||
          (e.subjects && e.subjects.length > 0) ||
          e.institution?.trim()
      )
    );
  const hasRole = Boolean(resume.personalInfo?.title?.trim());
  const hasExp =
    Array.isArray(resume.experience) &&
    resume.experience.some((x) => Boolean(x.role?.trim() || x.company?.trim()));
  const totalSkills =
    (resume.aptitudes?.length || 0) +
    (resume.skills?.technical?.length || 0) +
    (resume.skills?.tools?.length || 0) +
    (resume.skills?.soft?.length || 0) +
    (resume.certificationsTools?.length || 0);
  const hasSummary = Boolean(resume.summary?.trim());
  return hasNameAndSurname && hasContact && (hasEdu || hasExp || hasRole || totalSkills >= 1) && hasSummary;
}

export const isProfileComplete = isResumeCompleted;

const BOILERPLATE_QUAL_RE =
  /^(?:unclear|not specified|check role|check qualifications|open the official|click apply|relevant (?:degree|qualification|south african qualification)[^,]*|south african matric \/ diploma \/ relevant experience as specified|south african nqf \/ national diploma \/ degree as specified)$/i;

const GENERIC_REQ_BULLET_RE =
  /^(?:open the official|click apply|apply directly|view complete|review (?:full|the complete)|south africa eligible|valid south african work authorization|qualifications and specific job requirements are unclear)/i;

export function isVacancyQualificationUnclear(vacancy: JobVacancy): boolean {
  if (!vacancy) return true;
  if (
    vacancy.qualificationRequirements?.industryStandardInferred &&
    (vacancy.qualificationRequirements.minimumNqfLevel || 0) >= 5
  ) {
    return false;
  }
  if (
    vacancy.structuredSections?.prerequisites?.stated ||
    vacancy.structuredSections?.roleSpecificCompetencies?.stated ||
    vacancy.structuredSections?.relevantExperience?.stated
  ) {
    return false;
  }
  const fullBody = `${vacancy.originalText || ''}\n${vacancy.description || ''}`.trim();
  const isStubUnclearText =
    /\bqualifications and specific job requirements are unclear\b/i.test(fullBody) ||
    fullBody.length < 40;
  if (vacancy.qualificationsUnclear === true && isStubUnclearText) {
    return true;
  }
  if (!isStubUnclearText && (vacancy.title || '').trim().length >= 3) {
    // Full source advert text exists: unstated qualification levels become auto_met in the 8-tier prerequisite cascade
    return false;
  }
  const minQual = (vacancy.minimumQualification || vacancy.deducedRequirements?.minimumQualification || '').trim();
  const hasSpecificMinQual =
    Boolean(minQual) && !/^unclear\b/i.test(minQual) && !BOILERPLATE_QUAL_RE.test(minQual);
  const edu = (vacancy.educationRequired || '').trim();
  if (!edu || /^unclear\b/i.test(edu)) {
    return !hasSpecificMinQual;
  }
  if (BOILERPLATE_QUAL_RE.test(edu) && !hasSpecificMinQual) {
    const reqs = Array.isArray(vacancy.requirements) ? vacancy.requirements : [];
    const hasSpecificReqLine = reqs.some(
      (r) =>
        r.trim().length > 12 &&
        !GENERIC_REQ_BULLET_RE.test(r.trim()) &&
        /\b(matric|grade\s*1[0-2]|nsc|nqf|n[1-6]\b|nated|ncv|certificate|diploma|degree|bcom|bsc|beng|btech|llb|honours|masters|phd|psira|prdp|code\s*(?:8|10|14)|samtrac|sanc|sapc|hpcsa|saica|icb|comptia|red seal|trade test|years?\s+(?:of\s+)?experience|proficiency|proven\s+experience)\b/i.test(
          r
        )
    );
    if (!hasSpecificReqLine) return true;
  }
  return false;
}

export interface NormalizedIdealCandidateProfile {
  fullJobTitle: string;
  actualFunctionalRole: string;
  alternativePhrasings: string[];
  academic: Array<{ qualification_name: string; nqf_level: string; priority?: string; alternative_pathway?: string }>;
  experienceLevel: string;
  minYears: number;
  skillsRequired: string[];
  domainCompetencies: string[];
  aptitudes: string[];
  certificationsAndTraining: string[];
  professionalRegistrations: string[];
  licenseRequired: string | null;
  languages: string[];
  city: string;
  province: string;
  workType: string;
  weighingRationale: string;
}

export function extractIdealCandidateProfileFromVacancy(vacancy: JobVacancy): NormalizedIdealCandidateProfile {
  const deduced = vacancy.deducedRequirements;
  const extracted = vacancy.extractedParameters;
  const ofo = extracted?.ofoProfile;

  const fullJobTitle =
    deduced?.fullJobTitle ||
    ofo?.normalized_ofo_title ||
    vacancy.actualFunctionalRole ||
    vacancy.title ||
    '';
  const actualFunctionalRole = vacancy.actualFunctionalRole || fullJobTitle;

  const alternativePhrasings = Array.from(
    new Set([
      ...(deduced?.alternativePhrasings || []),
      ...(extracted?.experienceParameters?.jobTitles || []),
      ...(ofo?.alternative_sa_titles || []),
      vacancy.title || '',
      actualFunctionalRole,
    ])
  )
    .map((s) => String(s || '').trim())
    .filter(Boolean);

  const academic =
    Array.isArray(deduced?.academic) && deduced.academic.length > 0
      ? deduced.academic
      : (ofo?.education_and_qualifications?.formal_qualifications || []).map((q) => ({
          qualification_name: q.qualification_name,
          nqf_level: `NQF ${q.nqf_level}`,
          priority: 'Essential' as const,
        }));

  const experienceLevel =
    deduced?.experienceLevel ||
    extracted?.experienceParameters?.seniorityLevel ||
    `${vacancy.experienceRequired || ''} ${vacancy.jobLevel || ''}`.trim();

  const minYears =
    typeof extracted?.experienceParameters?.minYears === 'number'
      ? extracted.experienceParameters.minYears
      : parseRequiredYears(`${vacancy.experienceRequired || ''} ${experienceLevel} ${fullJobTitle}`);

  const skillsRequired = Array.from(
    new Set([
      ...(deduced?.skillsRequired || []),
      ...(vacancy.requiredSkills || []),
      ...(vacancy.skills || []),
      ...(extracted?.skillsRequired?.hardAndTechnical || []),
      ...(extracted?.skillsRequired?.toolsAndSoftware || []),
      ...(ofo?.competencies?.technical_and_hard_skills || []),
    ])
  )
    .map((s) => String(s || '').trim())
    .filter(Boolean);

  const domainCompetencies = Array.from(
    new Set([
      ...(deduced?.domainCompetencies || []),
      ...(extracted?.skillsRequired?.regulatoryKnowledge || []),
      ...(ofo?.competencies?.core_tasks_and_duties || []),
    ])
  )
    .map((s) => String(s || '').trim())
    .filter(Boolean);

  const aptitudes = Array.from(
    new Set([
      ...(deduced?.aptitudes || []),
      ...(extracted?.skillsRequired?.softAndBehavioral || []),
      ...(ofo?.competencies?.soft_and_behavioral_skills || []),
    ])
  )
    .map((s) => String(s || '').trim())
    .filter(Boolean);

  const certificationsAndTraining = Array.from(
    new Set([
      ...(deduced?.certificationsAndTraining || []),
      ...(ofo?.certifications_and_registrations?.recommended_training_and_short_courses || []),
      ...(ofo?.education_and_qualifications?.learnerships_or_apprenticeships || []),
    ])
  )
    .map((s) => String(s || '').trim())
    .filter(Boolean);

  const professionalRegistrations = Array.from(
    new Set([
      ...(deduced?.professionalRegistrations || []),
      ...(extracted?.skillsRequired?.mandatoryCertifications || []),
      ...(ofo?.certifications_and_registrations?.mandatory_statutory || []),
    ])
  )
    .map((s) => String(s || '').trim())
    .filter(Boolean);

  const licenseRequired =
    extracted?.driversLicenseRequired?.code ??
    (vacancy.licenseRequired && !/^(none|not required|optional)$/i.test(vacancy.licenseRequired.trim())
      ? vacancy.licenseRequired.trim()
      : null);

  const languages = Array.from(
    new Set(
      (extracted?.languagesRequired?.languages || [])
        .map((l) => String(l?.language || '').trim())
        .filter(Boolean)
    )
  );

  return {
    fullJobTitle,
    actualFunctionalRole,
    alternativePhrasings,
    academic,
    experienceLevel,
    minYears,
    skillsRequired,
    domainCompetencies,
    aptitudes,
    certificationsAndTraining,
    professionalRegistrations,
    licenseRequired,
    languages,
    city: extracted?.locationDetails?.city || vacancy.city || '',
    province: extracted?.locationDetails?.province || vacancy.province || '',
    workType: extracted?.locationDetails?.workType || vacancy.workType || 'On-site',
    weighingRationale: deduced?.weighingRationale || '',
  };
}

const SOUTH_AFRICAN_PROVINCE_LIST = [
  'gauteng',
  'western cape',
  'kwazulu-natal',
  'eastern cape',
  'free state',
  'limpopo',
  'mpumalanga',
  'north west',
  'northern cape',
];

function inferLocationFitScore(
  candidateLocation: string,
  vacancy: JobVacancy
): { points: number; label: string } {
  const candLower = (candidateLocation || '').toLowerCase().trim();
  const vacCity = (vacancy.city || '').toLowerCase().trim();
  const vacProv = (vacancy.province || '').toLowerCase().trim();
  const workType = (vacancy.workType || '').toLowerCase();

  if (workType === 'remote' || vacProv === 'remote') {
    return {
      points: candLower ? 9 : 8,
      label: `Remote South Africa alignment (${vacancy.province || 'National'})`,
    };
  }

  if (!candLower) {
    return {
      points: workType === 'hybrid' ? 7 : 6,
      label: 'Location open / confirmation pending on application',
    };
  }

  const cleanCity = vacCity.replace(/\s*\([^)]+\)/g, '').trim();
  if (cleanCity && candLower.includes(cleanCity)) {
    return {
      points: workType === 'hybrid' ? 10 : 9,
      label: `Direct city fit (${vacancy.city})`,
    };
  }

  if (vacProv && candLower.includes(vacProv)) {
    return {
      points: 7,
      label: `Same province (${vacancy.province})`,
    };
  }

  // Metro commuter clusters (Pretoria<->JHB<->Midrand<->Sandton<->Centurion, Cape Town<->Stellenbosch, Durban<->Umhlanga)
  const gautengHubs = /\b(johannesburg|sandton|rosebank|midrand|centurion|pretoria|tshwane|kempton|boksburg|benoni|ekurhuleni|randburg|fourways|gauteng)\b/i;
  const wcHubs = /\b(cape town|stellenbosch|bellville|paarl|tygervalley|claremont|western cape)\b/i;
  const kznHubs = /\b(durban|umhlanga|pinetown|pietermaritzburg|kwazulu-natal)\b/i;

  if (
    (gautengHubs.test(candLower) && gautengHubs.test(`${vacCity} ${vacProv}`)) ||
    (wcHubs.test(candLower) && wcHubs.test(`${vacCity} ${vacProv}`)) ||
    (kznHubs.test(candLower) && kznHubs.test(`${vacCity} ${vacProv}`))
  ) {
    return {
      points: 8,
      label: `Same metro corridor (${vacancy.city})`,
    };
  }

  const candProv = SOUTH_AFRICAN_PROVINCE_LIST.find((p) => candLower.includes(p));
  if (candProv && vacProv && candProv !== vacProv) {
    return {
      points: workType === 'hybrid' ? 5 : 3,
      label: `Relocation required (${candProv} → ${vacancy.province})`,
    };
  }

  return {
    points: 5,
    label: `National eligibility (${vacancy.city || vacancy.province || 'South Africa'})`,
  };
}

function getDeducedCombinedVacancyContext(vacancy: JobVacancy): {
  nqfTexts: string[];
  essentialNqfTexts: string[];
  statutoryBodies: string[];
  recommendedCerts: string[];
  domainCompetencies: string[];
  deducedSkills: string[];
  deducedAptitudes: string[];
  effectiveTitle: string;
  seniorityTierText: string;
} {
  const deduced = vacancy.deducedRequirements;
  const extracted = vacancy.extractedParameters;
  const ofo = extracted?.ofoProfile;

  const essentialAcademicEntries = (deduced?.academic || []).filter(
    (a, idx) =>
      idx === 0 ||
      (String(a.priority || '') !== 'Advantageous' && String(a.priority || '') !== 'Preferred')
  );

  const essentialNqfTexts = Array.from(
    new Set([
      ...essentialAcademicEntries.map((a) => `${a.qualification_name} ${a.nqf_level}`),
      ...(ofo?.education_and_qualifications?.minimum_entry_requirement
        ? [ofo.education_and_qualifications.minimum_entry_requirement]
        : []),
      ...(extracted?.qualificationParameters?.formalQualifications || []),
    ])
  )
    .map((s) => String(s).trim())
    .filter(Boolean);

  const nqfTexts = Array.from(
    new Set([
      ...(deduced?.academic || []).map((a) => `${a.qualification_name} ${a.nqf_level}`),
      ...(ofo?.education_and_qualifications?.formal_qualifications || []).map(
        (q) => `${q.qualification_name} NQF ${q.nqf_level}`
      ),
      ...(ofo?.education_and_qualifications?.minimum_entry_requirement
        ? [ofo.education_and_qualifications.minimum_entry_requirement]
        : []),
      ...(extracted?.qualificationParameters?.formalQualifications || []),
    ])
  )
    .map((s) => String(s).trim())
    .filter(Boolean);

  const statutoryBodies = Array.from(
    new Set([
      ...(deduced?.professionalRegistrations || []),
      ...(extracted?.skillsRequired?.mandatoryCertifications || []),
      ...(ofo?.certifications_and_registrations?.mandatory_statutory || []),
    ])
  )
    .map((s) => String(s).trim())
    .filter(Boolean);

  const recommendedCerts = Array.from(
    new Set([
      ...(ofo?.certifications_and_registrations?.recommended_training_and_short_courses || []),
      ...(ofo?.education_and_qualifications?.learnerships_or_apprenticeships || []),
    ])
  )
    .map((s) => String(s).trim())
    .filter(Boolean);

  const domainCompetencies = Array.from(
    new Set([
      ...(deduced?.domainCompetencies || []),
      ...(extracted?.skillsRequired?.regulatoryKnowledge || []),
      ...(ofo?.competencies?.core_tasks_and_duties || []),
    ])
  )
    .map((s) => String(s).trim())
    .filter(Boolean);

  // Isolate hard/technical skills from behavioral aptitudes
  const deducedSkills = Array.from(
    new Set([
      ...(extracted?.skillsRequired?.hardAndTechnical || []),
      ...(extracted?.skillsRequired?.toolsAndSoftware || []),
      ...(ofo?.competencies?.technical_and_hard_skills || []),
    ])
  )
    .map((s) => String(s).trim())
    .filter(Boolean);

  const deducedAptitudes = Array.from(
    new Set([
      ...(deduced?.aptitudes || []),
      ...(extracted?.skillsRequired?.softAndBehavioral || []),
      ...(ofo?.competencies?.soft_and_behavioral_skills || []),
    ])
  )
    .map((s) => String(s).trim())
    .filter(Boolean);

  return {
    nqfTexts,
    essentialNqfTexts,
    statutoryBodies,
    recommendedCerts,
    domainCompetencies,
    deducedSkills,
    deducedAptitudes,
    effectiveTitle: ofo?.normalized_ofo_title || vacancy.actualFunctionalRole || vacancy.title || '',
    seniorityTierText:
      deduced?.experienceLevel ||
      extracted?.experienceParameters?.seniorityLevel ||
      `${vacancy.experienceRequired || ''} ${vacancy.jobLevel || ''}`.trim(),
  };
}

function getVacancyParametersFallback(vacancy: JobVacancy): VacancyExtractedParameters {
  if (vacancy.extractedParameters) return vacancy.extractedParameters;
  const corpus = [
    vacancy.title,
    vacancy.actualFunctionalRole,
    vacancy.industry,
    vacancy.jobLevel,
    vacancy.educationRequired,
    vacancy.experienceRequired,
    vacancy.licenseRequired,
    vacancy.description,
    ...(vacancy.requirements || []),
    ...(vacancy.skills || []),
  ]
    .filter(Boolean)
    .join(' ');

  const ageRange = corpus.match(/\bages?\s*(?:of\s*)?(\d{2})\s*[-–to]+\s*(\d{2})\b/i);
  const isYouth = /\b(yes4youth|yes\s+youth|youth\s+learnership|learnership|internship)\b/i.test(corpus);
  const minAge = ageRange ? Number(ageRange[1]) : 18;
  const maxAge = ageRange ? Number(ageRange[2]) : isYouth ? 34 : null;

  const explicitLicLines = [
    vacancy.licenseRequired || '',
    ...(vacancy.requirements || []).filter((r) =>
      /\b(driv(?:ing|er'?s?)\s+licen[cs]e|prdp|pdp|code\s*(?:8|10|14|eb|ec1?|c1?)|valid\s+(?:code|licen[cs]e)|driver'?s?\s+permit)\b/i.test(
        r
      )
    ),
  ]
    .map((s) => s.trim())
    .filter(Boolean)
    .join(' ');
  const licNorm = normalizeDrivingLicenseClass(explicitLicLines);
  const langs: Array<{ language: string; minProficiency?: string }> = [];
  for (const lang of ['English', 'Afrikaans', 'isiZulu', 'isiXhosa', 'Sepedi', 'Setswana', 'Sesotho', 'Xitsonga', 'Siswati', 'Tshivenda', 'isiNdebele', 'German', 'French', 'Portuguese', 'Spanish', 'Mandarin', 'Dutch']) {
    if (new RegExp(`\\b${lang}\\b`, 'i').test(corpus)) {
      langs.push({ language: lang, minProficiency: 'Fluent' });
    }
  }
  if (langs.length === 0) langs.push({ language: 'English', minProficiency: 'Conversational' });

  const tier = inferQualificationTier(`${vacancy.educationRequired || ''} ${(vacancy.requirements || []).join(' ')}`);
  const minNqf = tier >= 6 ? 8 : tier === 5 ? 7 : tier === 4 ? 6 : tier === 3 ? 5 : tier === 2 ? 4 : 2;
  const instType: VacancyExtractedParameters['qualificationParameters']['institutionType'] =
    tier >= 6 ? 'Post Graduate' : tier === 5 ? 'University' : tier >= 3 ? 'Tertiary' : 'High School';

  return {
    ageRequirement: { minAge, maxAge, source: ageRange || isYouth ? 'explicit' : 'ai_deduced' },
    maritalStatusPreference: { preference: null, source: 'ai_deduced' },
    driversLicenseRequired: {
      code: licNorm.hasLicense ? licNorm.codeLabel : null,
      required: licNorm.hasLicense,
      prdpRequired: licNorm.hasPrdp,
      source: vacancy.licenseRequired ? 'explicit' : 'ai_deduced',
    },
    languagesRequired: { languages: langs, source: langs.length > 1 ? 'explicit' : 'ai_deduced' },
    locationDetails: {
      city: vacancy.city || 'South Africa',
      province: vacancy.province || 'South Africa',
      workType: vacancy.workType || 'On-site',
      source: vacancy.city ? 'explicit' : 'ai_deduced',
    },
    experienceParameters: {
      jobTitles: [vacancy.actualFunctionalRole || vacancy.title || ''].filter(Boolean),
      minYears: parseRequiredYears(`${vacancy.experienceRequired || ''} ${vacancy.jobLevel || ''} ${vacancy.title || ''}`),
      seniorityLevel: vacancy.jobLevel || 'Intermediate & Skilled',
      source: vacancy.experienceRequired ? 'explicit' : 'ai_deduced',
    },
    qualificationParameters: {
      institutionType: instType,
      minGradeLevel:
        tier <= 1
          ? /\bgrade\s*11\b/i.test(corpus)
            ? 'Grade 11'
            : 'Grade 10'
          : 'Grade 12 (Matric)',
      minNqfLevel: minNqf,
      requiredSubjectsOrModules: [],
      formalQualifications: [vacancy.educationRequired || ''].filter(Boolean),
      source: vacancy.qualificationsUnclear ? 'ai_deduced' : 'explicit',
    },
    skillsRequired: {
      hardAndTechnical: vacancy.skills || [],
      softAndBehavioral: [],
      toolsAndSoftware: vacancy.skills || [],
      regulatoryKnowledge: [],
      mandatoryCertifications: vacancy.deducedRequirements?.professionalRegistrations || [],
      source: (vacancy.skills || []).length > 0 ? 'explicit' : 'ai_deduced',
    },
  };
}

export function detectCareerProgressionPathway(
  resume: ResumeData,
  vacancy: JobVacancy
): { matchPathType: MatchPathType; isCareerProgression: boolean; note?: string } {
  const candTitles = [
    resume.personalInfo?.title || '',
    ...(resume.experience || []).map((e) => e.role || ''),
  ]
    .filter(Boolean)
    .join(' ');
  const vacTitle = `${vacancy.actualFunctionalRole || ''} ${vacancy.title || ''}`.trim();
  const candEvidence = [
    resume.summary || '',
    ...(resume.experience || []).flatMap((e) => [e.role || '', ...(e.highlights || [])]),
    ...(resume.skills?.technical || []),
    ...(resume.skills?.soft || []),
  ]
    .filter(Boolean)
    .join(' ');

  const vacNorm = normalizePhrase(vacTitle);
  const candTitlesList = [
    resume.personalInfo?.title || '',
    ...(resume.experience || []).map((e) => e.role || ''),
  ]
    .map((t) => normalizePhrase(t))
    .filter(Boolean);
  if (candTitlesList.some((ct) => ct === vacNorm || (ct.length >= 5 && (vacNorm.includes(ct) || ct.includes(vacNorm))))) {
    return { matchPathType: 'direct', isCareerProgression: false };
  }

  for (const pathway of CAREER_PROGRESSION_PATHWAYS) {
    if (
      pathway.fromPattern.test(candTitles) &&
      pathway.toPattern.test(vacTitle) &&
      pathway.evidencePattern.test(candEvidence)
    ) {
      return {
        matchPathType: 'career_progression',
        isCareerProgression: true,
        note: `Evidence-supported career progression (${pathway.label})`,
      };
    }
  }

  return { matchPathType: 'direct', isCareerProgression: false };
}

export function scoreVacancyForResume(resume: ResumeData | undefined, vacancy: JobVacancy): MatchBreakdown {
  const unclearQuals = isVacancyQualificationUnclear(vacancy);
  const emptySubScores: MatchSubScores = {
    qualificationScore: 0,
    qualificationBase: 0,
    qualificationExpBonus: 0,
    qualificationSkillsBonus: 0,
    experienceScore: 0,
    experienceTitleScore: 0,
    experienceYearsScore: 0,
    certificationsTrainingScore: 0,
    skillsScore: 0,
    extraPointsScore: 0,
    extraMatric: 0,
    extraOtherParams: 0,
    extraSummaryKeywords: 0,
  };
  const emptyCategoryScores: WeightedCategoryScores = {
    qualifications: 0,
    technical_skills: 0,
    work_experience: 0,
    responsibilities: 0,
    industry_experience: 0,
    soft_skills: 0,
  };
  const emptyReport: StructuredMatchReport = {
    candidate_profile: {
      name: 'Candidate',
      current_position: '',
      highest_qualification: '',
      relevant_experience_years: null,
    },
    vacancy: {
      job_title: vacancy.title || '',
      employer: vacancy.company || '',
      industry: vacancy.industry || '',
    },
    compatibility: {
      overall_score: 0,
      classification: 'Low match',
      category_scores: emptyCategoryScores,
    },
    mandatory_requirements: [],
    matching_skills: [],
    transferable_skills: [],
    experience_gaps: [],
    qualification_gaps: [],
    strengths: [],
    recommendations: ['Complete your CV education, experience, and skills to enable automated matching.'],
    match_explanation: 'Candidate profile is incomplete; add qualifications and work history to evaluate compatibility.',
    assessment_status: 'Incomplete Candidate Profile',
  };

  if (!resume || unclearQuals) {
    const candProfileForUnclear = resume ? getEffectiveDeducedCandidateProfile(resume) : undefined;
    const statusLabel = unclearQuals
      ? 'Excluded — Unclear Vacancy Requirements'
      : 'Incomplete Candidate Profile';
    const explanationText = unclearQuals
      ? `Excluded from matching because requirements for ${vacancy.title || 'this vacancy'} are marked as unclear.`
      : 'Candidate profile is incomplete; add qualifications and work history to evaluate compatibility.';
    return {
      score: 0,
      classification: 'Low match',
      categoryScores: emptyCategoryScores,
      qualificationScore: 0,
      skillsScore: 0,
      experienceScore: 0,
      aiDeliberationScore: 0,
      subScores: emptySubScores,
      parameterScores: {},
      matchedCriteria: [],
      transferableEquivalents: [],
      missingCriticalGaps: unclearQuals ? ['Vacancy requirements marked as unclear'] : [],
      matchedQualification: unclearQuals ? 'Qualifications & requirements unclear — excluded from matching' : '',
      matchedSkills: [],
      matchedStrengths: [],
      matchedAptitudes: [],
      matchedCertifications: [],
      deducedCandidateProfile: candProfileForUnclear,
      isMatch: false,
      qualificationsUnclear: unclearQuals,
      matchAccuracy: unclearQuals ? 'inaccurate' : 'accurate',
      matchPathType: 'direct',
      isCareerProgression: false,
      mandatoryOverrideFlag: unclearQuals,
      mandatoryRequirements: [],
      matchingSkillsDetailed: [],
      transferableSkillsDetailed: [],
      experienceGapsDetailed: [],
      qualificationGapsDetailed: [],
      strengths: [],
      cvRecommendations: unclearQuals ? ['Focus on vacancies with clear, verified qualification requirements.'] : emptyReport.recommendations,
      matchExplanation: explanationText,
      assessmentStatus: statusLabel,
      structuredReport: {
        ...emptyReport,
        match_explanation: explanationText,
        assessment_status: statusLabel,
      },
    };
  }

  const signals = extractCompleteCvSignals(resume);
  const candParams = extractCandidateMatchParameters(resume);
  const deducedCandidateProfile = getEffectiveDeducedCandidateProfile(resume);
  const idealCandidate = extractIdealCandidateProfileFromVacancy(vacancy);
  const vacParams = getVacancyParametersFallback(vacancy);
  const inferredOrHistoryYears =
    (typeof deducedCandidateProfile.experienceYears === 'number' && deducedCandidateProfile.experienceYears > 0
      ? deducedCandidateProfile.experienceYears
      : candParams.workExperience.totalYears) || inferResumeYears(resume);
  const resumeYears = inferredOrHistoryYears;
  const deducedCtx = getDeducedCombinedVacancyContext(vacancy);
  const hasAiDeductions =
    deducedCtx.nqfTexts.length > 0 ||
    deducedCtx.statutoryBodies.length > 0 ||
    deducedCtx.deducedSkills.length > 0 ||
    deducedCtx.deducedAptitudes.length > 0 ||
    Boolean(vacancy.extractedParameters?.ofoProfile);

  const idealAcademicTexts = idealCandidate.academic
    .map((a) => `${a.qualification_name || ''} ${a.nqf_level || ''} ${a.alternative_pathway || ''}`.trim())
    .filter(Boolean);

  const deducedMinQual = (
    vacancy.minimumQualification ||
    vacancy.deducedRequirements?.minimumQualification ||
    ''
  ).trim();
  const primaryEduReq =
    deducedMinQual && !/^(unclear|not specified|relevant qualification|see posting|see deduced)/i.test(deducedMinQual)
      ? deducedMinQual
      : (vacancy.educationRequired || '').trim();

  const combinedEduReq = primaryEduReq
    ? [primaryEduReq, vacancy.educationRequired, ...deducedCtx.essentialNqfTexts.slice(0, 2)]
        .filter(Boolean)
        .join(' ; ')
    : [...deducedCtx.essentialNqfTexts, ...idealAcademicTexts.slice(0, 1)].join(' ; ') ||
      vacancy.educationRequired ||
      '';

  const mergedVacancyForReq: JobVacancy = {
    ...vacancy,
    title: idealCandidate.actualFunctionalRole || vacancy.actualFunctionalRole || vacancy.title,
    minimumQualification: deducedMinQual || vacancy.minimumQualification,
    educationRequired: combinedEduReq,
    skills: Array.from(
      new Set([...(vacancy.skills || []), ...idealCandidate.skillsRequired, ...deducedCtx.deducedSkills])
    ).filter(Boolean),
    requirements: Array.from(
      new Set([
        ...(vacancy.requirements || []),
        ...((vacancy.requirements || []).length === 0 ? [...deducedCtx.essentialNqfTexts] : []),
        ...idealCandidate.professionalRegistrations,
        ...deducedCtx.statutoryBodies,
        ...idealCandidate.domainCompetencies.slice(0, 4),
        ...deducedCtx.domainCompetencies.slice(0, 4),
      ])
    ).filter(Boolean),
  };

  const vacReq = inferVacancyCredentialRequirement(mergedVacancyForReq);
  const provenExpFit = checkProvenExperienceFit(signals, resumeYears, mergedVacancyForReq, vacReq);

  const effectiveAcademicTier = Math.max(signals.academicFormalTier, deducedCandidateProfile.formalTier);
  const completedCandidateAcademicTexts = (deducedCandidateProfile.academic || [])
    .filter((a) => a.status === 'completed')
    .map((a) => `${a.qualification_name} ${a.nqf_level} ${a.field || ''}`.trim())
    .filter(Boolean);
  const deducedSpecializationList = deducedCandidateProfile.specialization
    ? [
        deducedCandidateProfile.qualificationLevel,
        deducedCandidateProfile.specialization,
        ...(deducedCandidateProfile.relatedSpecializations || []),
      ]
    : [];

  const matchedQualification =
    Array.from(new Set([...signals.qualTexts, ...completedCandidateAcademicTexts, ...deducedSpecializationList]))
      .find((q) => q.trim().length > 0) ||
    (effectiveAcademicTier >= 5
      ? 'University Degree'
      : effectiveAcademicTier === 4
      ? 'Diploma / Trade'
      : effectiveAcademicTier === 3
      ? 'Accredited Certificate'
      : effectiveAcademicTier === 2
      ? 'Matric / Grade 12'
      : 'General / Entry Profile');

  // =========================================================================
  // 1. UPFRONT QUALIFICATION GATE (STOP IMMEDIATELY IF QUALIFICATION NOT MET / UNRELATED)
  //    Never evaluate Experience, Skills, Certs, Licences, Responsibilities,
  //    or Industry Experience if the qualification requirement fails.
  // =========================================================================
  const vacTitleCandidates = Array.from(
    new Set([
      idealCandidate.fullJobTitle,
      idealCandidate.actualFunctionalRole,
      ...idealCandidate.alternativePhrasings,
      deducedCtx.effectiveTitle,
      vacancy.actualFunctionalRole || '',
      vacancy.title || '',
      ...(vacParams.experienceParameters.jobTitles || []),
    ])
  )
    .map((t) => t.trim())
    .filter(Boolean);
  const candJobTitles = Array.from(
    new Set([
      deducedCandidateProfile.fullJobTitle || '',
      deducedCandidateProfile.actualFunctionalRole || '',
      ...(deducedCandidateProfile.alternativePhrasings || []),
      resume.personalInfo?.title || '',
      ...candParams.workExperience.jobTitles,
    ])
  )
    .map((t) => t.trim())
    .filter(Boolean);

  const ACADEMIC_NOISE_WORDS = new Set([
    'nqf', 'level', 'levels', 'saqa', 'qcto', 'ofo', 'dhet', 'seta',
    'bachelor', 'bachelors', 'honours', 'masters', 'doctorate', 'phd',
    'higher', 'ndip', 'ncv', 'nated', 'nsc', 'matric', 'senior', 'junior',
    'grade', 'grades', 'standard', 'abet', 'required', 'qualification', 'qualifications', 'south', 'african',
    'entry', 'minimum', 'accredited', 'university', 'college', 'tvet',
    'institute', 'institution', 'school', 'high', 'tertiary', 'postgraduate',
    'programme', 'program', 'course', 'courses', 'studies', 'study',
    'field', 'discipline', 'major', 'subject', 'subjects', 'module', 'modules',
    'training', 'skills', 'specialist', 'officer', 'assistant', 'coordinator',
    'associate', 'manager', 'supervisor', 'lead', 'director', 'general',
    'plus', 'including', 'related', 'equivalent', 'advantageous', 'preferred',
    'mandatory', 'essential', 'proven', 'years', 'year', 'diploma', 'certificate',
    'degree', 'national', 'arts', 'business', 'management', 'science', 'technology',
    'engineering', 'health', 'medical', 'clinical', 'services', 'service',
    'operations', 'public', 'social', 'systems', 'commerce', 'commercial',
    'development', 'applied', 'practice', 'professional',
  ]);

  const candAcademicText = signals.qualTexts.join(' ').trim();
  const hasExplicitPostSchoolQuals = signals.postSchoolQualTexts.length > 0;
  const candPostSchoolText = [
    signals.postSchoolQualTexts.join(' ').trim(),
    candParams.educationDetails.streams.join(' '),
    candParams.educationDetails.majors.join(' '),
    !hasExplicitPostSchoolQuals && deducedCandidateProfile.formalTier >= 3 && deducedCandidateProfile.specialization
      ? `${deducedCandidateProfile.qualificationLevel} ${deducedCandidateProfile.specialization}`
      : '',
  ]
    .filter(Boolean)
    .join(' ')
    .trim();
  const candQualCombined = [
    candAcademicText,
    candParams.allSubjectsAndModules.join(' '),
    candParams.educationDetails.endorsements.join(' '),
    candParams.educationDetails.streams.join(' '),
    candParams.educationDetails.majors.join(' '),
    !candAcademicText && deducedCandidateProfile.formalTier >= 3 && deducedCandidateProfile.specialization
      ? `${deducedCandidateProfile.specialization}`
      : '',
  ]
    .filter(Boolean)
    .join(' ')
    .trim();
  const vacEduCombined = `${deducedMinQual} ${mergedVacancyForReq.educationRequired || ''} ${deducedCtx.nqfTexts.join(' ')} ${vacParams.qualificationParameters.formalQualifications.join(' ')}`.trim();
  // Exclude vacancy.industry (e.g. "Public Service & Government") so sector tags never cross-match clinical/engineering roles
  const vacAcademicAndRoleText = `${deducedMinQual} ${mergedVacancyForReq.title || ''} ${vacEduCombined} ${deducedCtx.effectiveTitle}`.trim();

  const academicImplicitCheck = evaluateImplicitCredentialGate(
    provenExpFit ? `${candQualCombined} ${signals.experienceTexts.join(' ')}` : candQualCombined,
    vacAcademicAndRoleText
  );
  const inferredReason = academicImplicitCheck.blocked ? academicImplicitCheck.reason : undefined;

  const candAcademicDomains = new Set(
    detectDomains(vacReq.minTier >= 4 && candPostSchoolText ? candPostSchoolText : candQualCombined)
  );
  const vacEduDomains = detectDomains(vacAcademicAndRoleText);
  const domainCompat = countCompatibleDomainMatches(candAcademicDomains, vacEduDomains);
  const domainOverlapCount = domainCompat.exactOverlapCount;
  const compatibleDomainCount = domainCompat.compatibleOverlapCount;

  const vacReqSubjects = vacParams.qualificationParameters.requiredSubjectsOrModules || [];
  const candSubjLower = candParams.allSubjectsAndModules.map((s) => s.toLowerCase());
  const matchedSubjects = vacReqSubjects.filter((vs) => {
    const vLower = vs.toLowerCase();
    return candSubjLower.some((cs) => cs === vLower || cs.includes(vLower) || vLower.includes(cs));
  });
  const subjRatio = vacReqSubjects.length > 0 ? matchedSubjects.length / vacReqSubjects.length : 0;
  const subjectModPts = vacReqSubjects.length > 0 ? Math.round(subjRatio * 100) : candSubjLower.length > 0 ? 85 : 50;

  const vacMinGradeNum =
    parseHighSchoolGradeNumber(primaryEduReq || vacEduCombined) ??
    parseHighSchoolGradeNumber(vacParams.qualificationParameters.minGradeLevel);
  const meetsGradeLevel =
    vacMinGradeNum === null ||
    vacReq.minTier > 2 ||
    effectiveAcademicTier >= 3 ||
    (effectiveAcademicTier >= 2 && candParams.highestHighSchoolGrade === null) ||
    (candParams.highestHighSchoolGrade !== null && candParams.highestHighSchoolGrade >= vacMinGradeNum);

  const vacDisciplineKeywords = Array.from(
    new Set(
      tokenizeKeywords(`${vacEduCombined} ${deducedCtx.effectiveTitle}`).filter(
        (w) => !ACADEMIC_NOISE_WORDS.has(w) && w.length >= 4
      )
    )
  );
  const vacEduAlternatives = String(deducedMinQual || mergedVacancyForReq.educationRequired || vacEduCombined)
    .split(/\s*(?:\bor\b|\/|\||;)\s*/i)
    .map((part) =>
      Array.from(
        new Set(
          tokenizeKeywords(part).filter((w) => !ACADEMIC_NOISE_WORDS.has(w) && w.length >= 4)
        )
      )
    )
    .filter((toks) => toks.length > 0);
  const candExactAcademicLower = (
    vacReq.minTier >= 4
      ? [
          signals.postSchoolQualTexts.join(' '),
          candParams.educationDetails.streams.join(' '),
          candParams.educationDetails.majors.join(' '),
          candParams.allSubjectsAndModules.join(' '),
        ]
          .filter(Boolean)
          .join(' ')
      : candAcademicText
  ).toLowerCase();
  const candAcademicCorpusLower = (
    vacReq.minTier >= 4 && candPostSchoolText ? candPostSchoolText : candQualCombined
  ).toLowerCase();
  const academicKwHits = vacDisciplineKeywords.filter((vk) => candAcademicCorpusLower.includes(vk)).length;
  const exactAlternativeMatched =
    vacEduAlternatives.length > 0 &&
    vacEduAlternatives.some((altTokens) =>
      altTokens.every((tok) => candExactAcademicLower.includes(tok))
    );

  const hasCompletedEducationEntry = signals.qualTexts.length > 0 || effectiveAcademicTier >= 1;
  const hasOnlyIncompleteQualifications = !hasCompletedEducationEntry && signals.hasIncompleteQualification;
  const meetsFormalTier = hasCompletedEducationEntry && effectiveAcademicTier >= vacReq.minTier;

  // Strictly require COMPLETED qualifications — never match incomplete / currently enrolled qualifications
  const hasOnlyEnrolledPostSchool =
    signals.hasIncompleteQualification &&
    !candParams.educationDetails.hasCompletedHigherEd &&
    vacReq.minTier >= 3;

  // TVET N4-N6 vs NCV check when vacancy specifies N4/N5/N6 vs NCV
  const vacWantsNated4Plus = /\bn[4-6]\b|\bnated\b|\bnational\s+diploma\b/i.test(vacEduCombined);
  const vacWantsNcv = /\bncv\b/i.test(vacEduCombined);
  const tvetEquivalentOnly =
    (vacWantsNated4Plus && candParams.educationDetails.hasNcv && !candParams.educationDetails.hasN4ToN6 && effectiveAcademicTier >= 3) ||
    (vacWantsNcv && candParams.educationDetails.hasN4ToN6 && !candParams.educationDetails.hasNcv);

  const hasSpecializedVacDomain = vacEduDomains.some((d) => SPECIALIZED_ACADEMIC_DOMAINS.has(d));
  const hasSpecializedCandDomain = Array.from(candAcademicDomains).some((d) => SPECIALIZED_ACADEMIC_DOMAINS.has(d));
  const hasGenericAcademicOnly = vacEduDomains.length === 0 && vacDisciplineKeywords.length === 0;
  const minKwRequired = vacDisciplineKeywords.length >= 2 ? 2 : 1;

  // Check lightweight title overlap strictly for general-role guard without vetting experience/skills/other requirements
  let hasTitleOverlapForGeneralRole = false;
  if (candJobTitles.length > 0 && vacTitleCandidates.length > 0) {
    const exactTitleHit = vacTitleCandidates.some((vt) =>
      candJobTitles.some((ct) => {
        const vNorm = normalizePhrase(vt);
        const cNorm = normalizePhrase(ct);
        return Boolean(vNorm && cNorm && (vNorm === cNorm || vNorm.includes(cNorm) || cNorm.includes(vNorm)));
      })
    );
    if (exactTitleHit) {
      hasTitleOverlapForGeneralRole = true;
    } else {
      const vacTitleTokens = tokenizeKeywords(vacTitleCandidates.join(' '));
      const candTokens = tokenizeKeywords(normalizePhrase(candJobTitles.join(' ')));
      const tokenHits = vacTitleTokens.filter((vt) =>
        candTokens.some((ct) => ct === vt || ct.includes(vt) || vt.includes(ct))
      ).length;
      if (vacTitleTokens.length > 0 && Math.round((tokenHits / Math.max(1, vacTitleTokens.length)) * 8) >= 5) {
        hasTitleOverlapForGeneralRole = true;
      } else {
        const vacDoms = detectDomains(vacTitleCandidates.join(' '));
        const expDoms = new Set(detectDomains(`${candJobTitles.join(' ')} ${signals.experienceTexts.join(' ')}`));
        hasTitleOverlapForGeneralRole = vacDoms.some((d) => expDoms.has(d));
      }
    }
  } else if ((resume.experience || []).length > 0 && parseRequiredYears(`${vacancy.experienceRequired || ''} ${idealCandidate.experienceLevel} ${deducedCtx.seniorityTierText} ${vacancy.jobLevel || ''} ${deducedCtx.effectiveTitle}`) === 0) {
    hasTitleOverlapForGeneralRole = true;
  }

  // Enforce discipline overlap whenever the vacancy belongs to a specialized field (even if deduced tier fell back to <= 2)
  const needsDisciplineCheck = vacReq.minTier >= 3 || hasSpecializedVacDomain;
  const unalignedSpecializedCandidateOnGeneralRole =
    !hasSpecializedVacDomain &&
    hasSpecializedCandDomain &&
    domainOverlapCount === 0 &&
    !hasTitleOverlapForGeneralRole &&
    academicKwHits < minKwRequired;

  const meetsExactDiscipline =
    !inferredReason &&
    !unalignedSpecializedCandidateOnGeneralRole &&
    (!needsDisciplineCheck ||
      hasGenericAcademicOnly ||
      exactAlternativeMatched ||
      domainOverlapCount > 0 ||
      matchedSubjects.length > 0 ||
      academicKwHits >= minKwRequired);

  const explicitCrossDomainMismatch =
    needsDisciplineCheck &&
    vacEduDomains.length > 0 &&
    domainOverlapCount === 0 &&
    compatibleDomainCount === 0 &&
    academicKwHits < minKwRequired &&
    matchedSubjects.length === 0;

  const meetsRelevantDiscipline =
    !inferredReason &&
    !explicitCrossDomainMismatch &&
    !unalignedSpecializedCandidateOnGeneralRole &&
    (!needsDisciplineCheck ||
      domainOverlapCount > 0 ||
      compatibleDomainCount > 0 ||
      matchedSubjects.length > 0 ||
      academicKwHits >= minKwRequired ||
      hasGenericAcademicOnly);

  const vacSections = extractVacancyStructuredSections(vacancy);
  const applyFourSections = evaluateApplyPrerequisitesAndScore({
    resume,
    vacancy,
    deducedProfile: deducedCandidateProfile,
    candidateYears: resumeYears,
    vacancySections: vacSections,
  });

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
  applyFourSections.totalScore = applyFourSections.prerequisitesPassed
    ? profileComparison.totalScore
    : 0;

  const isExactAcademicMatch =
    applyFourSections.prerequisitesPassed &&
    (applyFourSections.formalQualificationsCompliance.score >= 29 || !vacSections.prerequisites.stated);
  const isSimilarAcademicMatch = applyFourSections.prerequisitesPassed && !isExactAcademicMatch;
  const qualificationBase = applyFourSections.prerequisitesPassed
    ? isExactAcademicMatch
      ? 50
      : 45
    : 0;
  const targetEducationRequirement = primaryEduReq || (vacancy.educationRequired || '').trim();

  // PREREQUISITE GATE STOP: Halt vetting immediately if any sequential qualification tier, registration, or statutory post-reg experience floor fails
  if (!applyFourSections.prerequisitesPassed) {
    const gateReason =
      applyFourSections.failedPrerequisiteReason ||
      `Requires completed ${targetEducationRequirement || 'relevant prerequisite qualification'}.`;

    const reqLabel = targetEducationRequirement || 'Relevant Formal Qualification';
    const gateMandatoryCheck: MandatoryRequirementCheck = {
      requirement: reqLabel,
      category: 'Mandatory',
      status: 'Not met',
      evidence: candQualCombined || undefined,
      note: gateReason,
    };
    const gateQualGap: CompatibilityGapItem = {
      requirement: reqLabel,
      cv_demonstrates:
        candQualCombined ||
        (signals.hasIncompleteQualification
          ? `Incomplete / currently enrolled: ${signals.incompleteQualTexts.join('; ')}`
          : 'No completed formal qualification documented in CV'),
      missing: gateReason,
      resolvable_with_more_info: false,
    };
    const gateExplanation = `Vetting stopped at the Qualification Gate (${gateReason}). Remaining requirements (experience, skills, licences, and duties) were not evaluated.`;
    const highestQualLabel =
      deducedCandidateProfile.specialization
        ? `${deducedCandidateProfile.qualificationLevel} (${deducedCandidateProfile.specialization})`
        : matchedQualification || candQualCombined || 'Unspecified';

    return {
      score: 0,
      classification: 'Low match',
      categoryScores: emptyCategoryScores,
      qualificationScore: 0,
      skillsScore: 0,
      experienceScore: 0,
      aiDeliberationScore: 0,
      subScores: emptySubScores,
      parameterScores: { qualificationsFit: 0 },
      matchedCriteria: [],
      transferableEquivalents: [],
      missingCriticalGaps: [`Qualification Gate Not Met: ${gateReason}`],
      matchedQualification: highestQualLabel,
      matchedSkills: [],
      matchedStrengths: [],
      matchedAptitudes: [],
      matchedCertifications: [],
      deducedCandidateProfile,
      isMatch: false,
      qualificationsUnclear: false,
      matchAccuracy: 'accurate',
      matchPathType: 'direct',
      isCareerProgression: false,
      mandatoryOverrideFlag: true,
      mandatoryRequirements: [gateMandatoryCheck],
      matchingSkillsDetailed: [],
      transferableSkillsDetailed: [],
      experienceGapsDetailed: [],
      qualificationGapsDetailed: [gateQualGap],
      strengths: [],
      cvRecommendations: [
        `Obtain or record a completed relevant qualification meeting "${reqLabel}" to unlock further vetting for this role.`,
      ],
      matchExplanation: gateExplanation,
      assessmentStatus: 'Stopped at Prerequisites Gate — Requirement Not Met',
      qualificationGateHalted: true,
      qualificationGateReason: gateReason,
      applyFourSections,
      structuredSections: vacSections,
      structuredReport: {
        ...emptyReport,
        candidate_profile: {
          name: resume.personalInfo?.fullName || 'Candidate',
          current_position: resume.personalInfo?.title || candParams.workExperience.jobTitles[0] || '',
          highest_qualification: highestQualLabel,
          relevant_experience_years: resumeYears || null,
        },
        vacancy: {
          job_title: vacancy.title || '',
          employer: vacancy.company || '',
          industry: vacancy.industry || '',
        },
        compatibility: {
          overall_score: 0,
          classification: 'Low match',
          category_scores: emptyCategoryScores,
        },
        mandatory_requirements: [gateMandatoryCheck],
        qualification_gaps: [gateQualGap],
        recommendations: [
          `Obtain or record a completed relevant qualification meeting "${reqLabel}" to unlock further vetting for this role.`,
        ],
        match_explanation: gateExplanation,
        assessment_status: 'Stopped at Prerequisites Gate — Requirement Not Met',
      },
    };
  }

  // =========================================================================
  // 2. EXPERIENCE (15%): Job Title + Alternative Phrasings Match (0-10) + Years >= Seniority (0-5)
  //    (Only vetted AFTER passing Qualification Gate)
  // =========================================================================
  const reqYears = Math.max(
    idealCandidate.minYears || 0,
    parseRequiredYears(
      `${vacancy.experienceRequired || ''} ${idealCandidate.experienceLevel} ${deducedCtx.seniorityTierText} ${vacancy.jobLevel || ''} ${deducedCtx.effectiveTitle}`
    )
  );

  let experienceTitleScore = 0;
  if (candJobTitles.length > 0 && vacTitleCandidates.length > 0) {
    const exactOrPhraseHit = vacTitleCandidates.some((vt) =>
      candJobTitles.some((ct) => {
        const vNorm = normalizePhrase(vt);
        const cNorm = normalizePhrase(ct);
        return vNorm && cNorm && (vNorm === cNorm || vNorm.includes(cNorm) || cNorm.includes(vNorm));
      })
    );
    if (exactOrPhraseHit) {
      experienceTitleScore = 10;
    } else {
      const vacTitleTokens = tokenizeKeywords(vacTitleCandidates.join(' '));
      const candTitleCorpus = normalizePhrase(
        `${candJobTitles.join(' ')} ${signals.experienceTexts.join(' ')}`
      );
      const candTokens = tokenizeKeywords(candTitleCorpus);
      const tokenHits = vacTitleTokens.filter((vt) =>
        candTokens.some((ct) => ct === vt || ct.includes(vt) || vt.includes(ct))
      ).length;
      if (vacTitleTokens.length > 0 && tokenHits > 0) {
        const ratio = tokenHits / Math.max(1, vacTitleTokens.length);
        experienceTitleScore = Math.max(4, Math.min(8, Math.round(ratio * 8)));
      } else {
        const vacDoms = detectDomains(vacTitleCandidates.join(' '));
        const expDoms = new Set(detectDomains(`${candJobTitles.join(' ')} ${signals.experienceTexts.join(' ')}`));
        if (vacDoms.some((d) => expDoms.has(d))) {
          experienceTitleScore = 5;
        }
      }
    }
  } else if (reqYears === 0 && (resume.experience || []).length > 0) {
    experienceTitleScore = 6;
  }

  // Fallback relevance check: match CV experience role, company, and highlights against vacancy responsibilities & requirements
  if (experienceTitleScore < 5 && signals.experienceTexts.length > 0) {
    const expOnlyCorpus = normalizePhrase(signals.experienceTexts.join(' '));
    const expOnlyTokens = new Set(tokenizeKeywords(expOnlyCorpus));
    const vacExpTargets = tokenizeKeywords(
      [
        ...vacTitleCandidates,
        ...(vacancy.responsibilities || []),
        ...(vacancy.requirements || []),
        ...(vacancy.skills || []),
      ].join(' ')
    );
    if (vacExpTargets.length > 0 && expOnlyTokens.size > 0) {
      const expOnlyArr = Array.from(expOnlyTokens);
      const expHits = vacExpTargets.filter((vt) =>
        expOnlyArr.some((et) => et === vt || et.includes(vt) || vt.includes(et))
      ).length;
      if (expHits >= 2) {
        const expRelevanceRatio = expHits / Math.min(8, vacExpTargets.length);
        experienceTitleScore = Math.max(
          experienceTitleScore,
          Math.min(7, Math.max(4, Math.round(expRelevanceRatio * 7)))
        );
      }
    }
  }

  const inferExpRank = (text: string, years: number): number => {
    const s = (text || '').toLowerCase();
    if (/\b(executive|director|chief|exco|vice president|\bvp\b|head of|principal)\b/.test(s)) return 4;
    if (/\b(senior|snr\.?|manager|superintendent|architect|team lead|tech lead|project lead|\blead\b)\b/.test(s)) return 3;
    if (/\b(junior|jnr\.?|entry|trainee|intern|learnership|apprentice|assistant|clerk|cashier|receptionist|cleaner|packer|porter|general worker)\b/.test(s)) return 1;
    if (/\b(intermediate|mid[- ]?level|mid\b|coordinator|officer|supervisor|technician|specialist|analyst|administrator)\b/.test(s)) return 2;
    if (years >= 8) return 4;
    if (years >= 5) return 3;
    if (years >= 2) return 2;
    return 1;
  };
  const candExpRank = inferExpRank(deducedCandidateProfile.experienceLevel, resumeYears);
  const vacExpRank =
    reqYears === 0 ? 1 : inferExpRank(`${deducedCtx.seniorityTierText} ${vacancy.jobLevel || ''}`, reqYears);

  let experienceYearsScore = 0;
  if (reqYears === 0) {
    experienceYearsScore = resumeYears > 0 || (resume.experience || []).length > 0 ? 5 : 4;
  } else if (resumeYears >= reqYears && candExpRank >= vacExpRank) {
    experienceYearsScore = 5;
  } else if (resumeYears >= reqYears) {
    experienceYearsScore = 4;
  } else if (resumeYears >= Math.max(1, reqYears - 1)) {
    experienceYearsScore = 3;
  } else if (resumeYears > 0 || (resume.experience || []).length > 0) {
    experienceYearsScore = 1;
  }

  const experienceScore = Math.max(0, Math.min(15, experienceTitleScore + experienceYearsScore));

  // =========================================================================
  // 3. SKILLS & APTITUDES (10%): Candidate Profile skills & aptitudes vs Ideal Candidate
  // =========================================================================
  const augmentedSignals: CompleteCvSignals = {
    ...signals,
    strengths: Array.from(
      new Set([
        ...signals.strengths,
        ...(deducedCandidateProfile.skillsRequired || []),
        ...(deducedCandidateProfile.deducedSkills || []),
        ...(deducedCandidateProfile.deducedStrengths || []),
      ])
    ),
    aptitudes: Array.from(
      new Set([
        ...signals.aptitudes,
        ...(deducedCandidateProfile.aptitudes || []),
        ...(deducedCandidateProfile.deducedAptitudes || []),
      ])
    ),
  };

  const { matchedSkills, matchedStrengths, matchedCertifications } = computeSkillsScore(
    augmentedSignals,
    mergedVacancyForReq
  );
  const { points: rawAptitudes3, matchedAptitudes } = computeAptitudesScore(
    augmentedSignals.aptitudes,
    Array.from(new Set([...idealCandidate.aptitudes, ...deducedCtx.deducedAptitudes])),
    mergedVacancyForReq
  );

  const regulatoryAndDomainTerms = Array.from(
    new Set([
      ...idealCandidate.domainCompetencies,
      ...deducedCtx.domainCompetencies,
      ...(vacParams.skillsRequired.regulatoryKnowledge || []),
    ])
  ).filter(Boolean);
  const explicitSkillEntries = [
    ...augmentedSignals.strengths,
    ...augmentedSignals.trainingTools,
    ...augmentedSignals.projectTechs,
    ...augmentedSignals.aptitudes,
    ...augmentedSignals.certifications,
    ...(deducedCandidateProfile.certificationsAndTraining || []),
    ...(deducedCandidateProfile.professionalRegistrations || []),
    ...(deducedCandidateProfile.domainCompetencies || []),
    ...augmentedSignals.languages,
    ...(deducedCandidateProfile.licenseRequired ? [deducedCandidateProfile.licenseRequired] : []),
    ...(augmentedSignals.license ? [augmentedSignals.license] : []),
  ];
  const candSkillCorpusLower = normalizePhrase(
    `${signals.allEvidenceCorpusLower} ${(deducedCandidateProfile.skillsRequired || []).join(' ')} ${(deducedCandidateProfile.deducedSkills || []).join(' ')} ${(deducedCandidateProfile.domainCompetencies || []).join(' ')} ${(deducedCandidateProfile.aptitudes || []).join(' ')} ${(deducedCandidateProfile.deducedAptitudes || []).join(' ')} ${(deducedCandidateProfile.deducedStrengths || []).join(' ')}`
  );
  const regHits = regulatoryAndDomainTerms.filter((rk) =>
    matchPhraseInCorpus(rk, candSkillCorpusLower, explicitSkillEntries)
  ).length;

  const vacSkillTotal = Math.max(1, (mergedVacancyForReq.skills || []).length);
  const forwardSkillPts = Math.min(5, Math.round((matchedSkills.length / Math.min(vacSkillTotal, 5)) * 5));
  const strengthToolPts = Math.min(2, Math.round(matchedStrengths.length * 0.75) + (regHits > 0 ? 1 : 0));
  const aptitudePts3 = Math.max(0, Math.min(3, rawAptitudes3));
  const skillsScore = Math.max(0, Math.min(10, forwardSkillPts + strengthToolPts + aptitudePts3));

  // =========================================================================
  // 4. CERTIFICATIONS & TRAINING (15%): Tools, Workplace Certs, General Certs & Statutory
  // =========================================================================
  const vacCertTerms = Array.from(
    new Set([
      ...idealCandidate.professionalRegistrations,
      ...idealCandidate.certificationsAndTraining,
      ...deducedCtx.statutoryBodies,
      ...deducedCtx.recommendedCerts,
      ...(vacParams.skillsRequired.mandatoryCertifications || []),
      ...((vacancy.requirements || []).filter((r) =>
        /\b(certificat|registration|licen[cs]e|prdp|pdp|psira|samtrac|comsoc|red seal|trade test|first aid|hira|fire\s*fighting|forklift|comptia|saica|saipa|sanc|hpcsa|sapc|ecsa|sacpcmp|wireman|icb|icd-10|working at heights|erp|sap|jde|crs|sage|pastel|excel|word|power bi|n[1-6]\b|ncv|higher certificate)\b/i.test(
          r
        )
      )),
    ])
  )
    .map((s) => s.trim())
    .filter(Boolean);

  const candEduCerts = (resume.education || [])
    .filter((edu) =>
      !isEducationRecordIncomplete(edu) &&
      /\b(certificat|trade|red seal|higher cert|ncv|n[1-6]\b|samtrac|psira|comptia|short course|diploma in|award)\b/i.test(
        `${edu.level || ''} ${edu.course || ''} ${edu.degree || ''} ${edu.field || ''}`
      )
    )
    .map((edu) => [edu.course || edu.degree, edu.stream || edu.field].filter(Boolean).join(' '))
    .filter(Boolean);

  const candCertPool = Array.from(
    new Set([
      ...(resume.certificationsTools || []),
      ...(resume.certificationsWorkplace || []),
      ...(resume.certificationsGeneral || []),
      ...(resume.certifications || []),
      ...(resume.skills?.tools || []),
      ...(deducedCandidateProfile.certificationsAndTraining || []),
      ...(deducedCandidateProfile.professionalRegistrations || []),
      ...(deducedCandidateProfile.deducedCertifications || []),
      ...candEduCerts,
      ...(candParams.drivingLicense.hasPrdp ? ['PrDP / Professional Driving Permit'] : []),
      ...(deducedCandidateProfile.licenseRequired ? [deducedCandidateProfile.licenseRequired] : []),
      ...(signals.license ? [signals.license] : []),
    ])
  )
    .map((c) => c.trim())
    .filter(Boolean);

  const candCertCorpusLower = candCertPool.join(' | ').toLowerCase();
  const vacFullLower = normalizePhrase(
    `${deducedCtx.effectiveTitle} ${vacancy.industry || ''} ${vacancy.description || ''} ${combinedEduReq} ${(vacancy.requirements || []).join(' ')} ${(vacancy.skills || []).join(' ')} ${vacCertTerms.join(' ')}`
  );

  const matchedVacCertTerms = vacCertTerms.filter((vc) =>
    matchPhraseInCorpus(vc, `${candCertCorpusLower} ${signals.allEvidenceCorpusLower}`, candCertPool)
  );
  const matchedCandCerts = candCertPool.filter((cc) =>
    matchPhraseInCorpus(cc, vacFullLower, vacCertTerms)
  );
  const allMatchedCertLabels = Array.from(
    new Set([...matchedCertifications, ...matchedCandCerts, ...matchedVacCertTerms])
  );

  const DETERMINISTIC_STATUTORY_TOKENS: Array<{ label: string; pattern: RegExp }> = [
    { label: 'PSIRA', pattern: /\bpsira\b/i },
    { label: 'SANC', pattern: /\bsanc\b/i },
    { label: 'HPCSA', pattern: /\bhpcsa\b/i },
    { label: 'SAPC', pattern: /\bsapc\b/i },
    { label: 'SAICA', pattern: /\bsaica\b|ca\s*\(\s*sa\s*\)/i },
    { label: 'SAIPA', pattern: /\bsaipa\b/i },
    { label: 'ECSA', pattern: /\becsa\b/i },
    { label: 'SACPCMP', pattern: /\bsacpcmp\b/i },
    { label: 'Red Seal', pattern: /\bred\s*seal\b/i },
    { label: 'SAMTRAC', pattern: /\bsamtrac\b/i },
    { label: 'PrDP', pattern: /\bprdp\b|professional\s+driving\s+permit/i },
  ];
  const vacStatutoryText = `${vacancy.description || ''} ${vacancy.educationRequired || ''} ${vacancy.licenseRequired || ''} ${(vacancy.requirements || []).join(' ')}`;
  const detectedStatutory = DETERMINISTIC_STATUTORY_TOKENS
    .filter((item) => item.pattern.test(vacStatutoryText))
    .map((item) => item.label);
  const statutoryNeeded = Array.from(
    new Set([...deducedCtx.statutoryBodies.filter(Boolean), ...detectedStatutory])
  );
  const matchedStatutory = statutoryNeeded.filter((body) =>
    matchPhraseInCorpus(body, `${candCertCorpusLower} ${signals.allEvidenceCorpusLower}`, candCertPool)
  );

  let certificationsTrainingScore = 0;
  if (candCertPool.length > 0 && (matchedVacCertTerms.length > 0 || matchedCandCerts.length > 0 || matchedCertifications.length > 0)) {
    if (vacCertTerms.length > 0) {
      const denom = Math.max(1, Math.min(vacCertTerms.length, 4));
      const vacHitRatio = Math.min(1, matchedVacCertTerms.length / denom);
      const candHitBonus = Math.min(4, matchedCandCerts.length * 2);
      certificationsTrainingScore = Math.round(vacHitRatio * 11 + candHitBonus);
      if (matchedVacCertTerms.length > 0 && certificationsTrainingScore < 7) {
        certificationsTrainingScore = 7 + Math.min(5, matchedCandCerts.length * 2);
      }
      if (statutoryNeeded.length > 0 && matchedStatutory.length === 0) {
        certificationsTrainingScore = Math.min(7, certificationsTrainingScore);
      }
    } else {
      certificationsTrainingScore = Math.min(15, 8 + matchedCandCerts.length * 3);
    }
  }
  certificationsTrainingScore = Math.max(0, Math.min(15, Math.round(certificationsTrainingScore)));

  const qualificationExpBonus =
    qualificationBase > 0 ? (experienceScore >= 12 ? 3 : experienceScore >= 7 ? 2 : experienceScore >= 3 ? 1 : 0) : 0;
  const qualificationSkillsBonus =
    qualificationBase > 0 ? (skillsScore >= 7 ? 2 : skillsScore >= 3 ? 1 : 0) : 0;
  const qualificationScore =
    qualificationBase > 0
      ? Math.min(55, qualificationBase + qualificationExpBonus + qualificationSkillsBonus)
      : 0;

  // =========================================================================
  // 5. LOCATION, LICENCE & WORKING LANGUAGE FIT (Strictly Job-Related — Fairness Compliant)
  // =========================================================================
  const hasMatric =
    (candParams.highestHighSchoolGrade !== null && candParams.highestHighSchoolGrade >= 12) ||
    effectiveAcademicTier >= 2 ||
    /\b(matric|grade\s*12|nsc|senior certificate)\b/i.test(candQualCombined);
  const extraMatric = hasMatric ? 1 : 0;

  const candLocationForFit =
    candParams.physicalAddress.combinedLocation ||
    [candParams.physicalAddress.suburb, candParams.physicalAddress.city, candParams.physicalAddress.areaCode]
      .filter(Boolean)
      .join(', ');
  const locFit = inferLocationFitScore(candLocationForFit, vacancy);
  const locFitPct = Math.min(100, locFit.points * 10);

  const vacReqLic = vacParams.driversLicenseRequired;
  let licenseFitPct = 100;
  let licenseMismatchGap: string | null = null;
  if (vacReqLic.required) {
    const reqLicNorm = normalizeDrivingLicenseClass(vacReqLic.code || '');
    const candLic = candParams.drivingLicense;
    if (!candLic.hasLicense) {
      licenseFitPct = 10;
      licenseMismatchGap = `Driving licence required (${vacReqLic.code || 'Valid Driver’s License'})`;
    } else if (candLic.rank < reqLicNorm.rank || (vacReqLic.prdpRequired && !candLic.hasPrdp)) {
      licenseFitPct = 55;
      licenseMismatchGap = `Licence upgrade needed (${vacReqLic.code || 'Higher code'}${vacReqLic.prdpRequired && !candLic.hasPrdp ? ' + PrDP' : ''})`;
    }
  }

  const vacLangs = vacParams.languagesRequired.languages || [];
  const matchedLangs = vacLangs.filter((vl) =>
    candParams.languages.some((cl) => cl.language.toLowerCase() === vl.language.toLowerCase() && cl.level >= 35)
  );
  const langFitPct =
    vacLangs.length > 0
      ? Math.round((matchedLangs.length / vacLangs.length) * 100)
      : candParams.languages.length > 0
      ? 100
      : 75;

  const otherParamsAvgPct = Math.round((locFitPct + licenseFitPct + langFitPct) / 3);
  const extraOtherParams = otherParamsAvgPct >= 75 ? 2 : 0;
  const extraSummaryKeywords = experienceScore >= 10 ? 2 : 0;
  const extraPointsScore = Math.max(0, Math.min(5, extraMatric + extraOtherParams + extraSummaryKeywords));

  // =========================================================================
  // 6. RESPONSIBILITIES & DOMAIN COMPETENCIES ALIGNMENT (5% WEIGHT)
  // =========================================================================
  const vacResponsibilities = Array.from(
    new Set([...(vacancy.responsibilities || []), ...idealCandidate.domainCompetencies])
  ).filter(Boolean);
  const cvExpBulletEntries = [
    ...signals.experienceHighlights,
    ...signals.experienceTexts,
    ...signals.projectTexts,
    ...(deducedCandidateProfile.domainCompetencies || []),
  ].filter(Boolean);
  const cvRespCorpusLower = normalizePhrase(cvExpBulletEntries.join(' '));
  const cvBulletDepthPairs = cvExpBulletEntries.map((bullet) => ({
    bullet,
    norm: normalizePhrase(bullet),
    depth: assessResponsibilityDepth(bullet),
  }));

  const experienceGapsDetailed: CompatibilityGapItem[] = [];
  let respAccum = 0;
  if (vacResponsibilities.length > 0) {
    for (const respItem of vacResponsibilities) {
      const reqDepth = assessResponsibilityDepth(respItem);
      const semMatch = findSemanticCompetencyMatch(respItem, cvRespCorpusLower, cvExpBulletEntries);
      if (semMatch.matched) {
        const respTokens = tokenizeKeywords(respItem);
        const matchingBullet = cvBulletDepthPairs.find(
          (bp) =>
            (semMatch.evidenceHint && bp.norm.includes(normalizePhrase(semMatch.evidenceHint.split('(')[0]))) ||
            respTokens.some((rt) => bp.norm.includes(rt))
        );
        const candDepth = matchingBullet ? matchingBullet.depth : 2;
        if (reqDepth === 3 && candDepth === 1) {
          // Assisted vs Managed calibration: partial credit + explicit ownership gap
          respAccum += 45;
          experienceGapsDetailed.push({
            requirement: respItem,
            cv_demonstrates: matchingBullet?.bullet || semMatch.evidenceHint || 'Assisted/supported similar activities',
            missing: 'Independent leadership/management ownership (CV indicates assisting/supporting only)',
            resolvable_with_more_info: true,
          });
        } else {
          respAccum += semMatch.matchType === 'direct' ? 100 : 88;
        }
      } else {
        experienceGapsDetailed.push({
          requirement: respItem,
          cv_demonstrates:
            signals.experienceTexts.length > 0
              ? 'Other duties listed in CV without explicit coverage of this responsibility'
              : 'No work experience bullets recorded yet',
          missing: `Demonstrated execution of: ${respItem}`,
          resolvable_with_more_info: signals.experienceTexts.length > 0,
        });
      }
    }
  }
  const responsibilitiesScore100 =
    vacResponsibilities.length > 0
      ? Math.round(respAccum / vacResponsibilities.length)
      : Math.min(100, Math.round((experienceTitleScore / 10) * 85 + (regHits > 0 ? 15 : 0)));

  // =========================================================================
  // 7. INDUSTRY EXPERIENCE ALIGNMENT (10% WEIGHT)
  // =========================================================================
  const vacIndText = `${vacancy.title || ''} ${idealCandidate.fullJobTitle} ${deducedCtx.effectiveTitle} ${deducedMinQual}`.trim();
  const vacIndDomains = detectDomains(vacIndText);
  const hasRealExperienceOrProjects =
    signals.experienceTexts.length > 0 || signals.projectTexts.length > 0 || resumeYears > 0;
  const candIndDomains = new Set(
    hasRealExperienceOrProjects
      ? [
          ...detectDomains(signals.experienceTexts.join(' ')),
          ...detectDomains(signals.projectTexts.join(' ')),
          ...detectDomains(candQualCombined),
          ...detectDomains((deducedCandidateProfile.domainCompetencies || []).join(' ')),
          ...detectDomains(deducedCandidateProfile.specialization || ''),
        ]
      : []
  );
  const directIndMatch =
    hasRealExperienceOrProjects &&
    Boolean(vacancy.industry) &&
    normalizePhrase(`${signals.experienceTexts.join(' ')} ${resume.summary || ''} ${deducedCandidateProfile.specialization || ''}`).includes(
      normalizePhrase(vacancy.industry.split('&')[0])
    );
  const indDomainOverlap = vacIndDomains.filter((d) => candIndDomains.has(d)).length;
  const industryExperienceScore100 = !hasRealExperienceOrProjects
    ? 20
    : directIndMatch
    ? 95
    : indDomainOverlap >= 2
    ? 90
    : indDomainOverlap === 1
    ? 80
    : signals.experienceTexts.length > 0
    ? 42
    : 20;

  // =========================================================================
  // 8. CAREER PROGRESSION & TRANSFERABLE PATHWAY TAGGING
  // =========================================================================
  const progression = detectCareerProgressionPathway(resume, vacancy);
  const hasTransferableEquivalence =
    qualificationBase === 45 ||
    (provenExpFit && signals.formalTier < vacReq.minTier) ||
    responsibilitiesScore100 >= 60;
  const matchPathType: MatchPathType = progression.isCareerProgression
    ? 'career_progression'
    : experienceTitleScore >= 8 && qualificationBase === 50
    ? 'direct'
    : hasTransferableEquivalence
    ? 'transferable'
    : 'direct';

  // =========================================================================
  // 9. SIX-CATEGORY WEIGHTED COMPATIBILITY SCORE (55 / 15 / 10 / 5 / 10 / 5)
  // =========================================================================
  // Exact match = 55% out of 55% (100/100); relevant degree/qualification = 45% or less (<=81/100);
  // completed qualification not relevant = 15% out of 55% (27/100); incomplete/none = 0%.
  const qualificationsScore100 =
    qualificationBase === 50
      ? 100
      : qualificationBase === 45
      ? Math.min(81, 68 + Math.round((qualificationExpBonus + qualificationSkillsBonus) * 2.5))
      : hasCompletedEducationEntry
      ? 27
      : 0;

  const techSkillPool = Array.from(
    new Set([...(mergedVacancyForReq.skills || []), ...idealCandidate.skillsRequired, ...deducedCtx.deducedSkills, ...vacCertTerms])
  ).filter(Boolean);
  const matchingSkillsDetailed: EvidenceSkillMatch[] = [];
  const transferableSkillsDetailed: EvidenceSkillMatch[] = [];
  const skillEvidenceEntries = [
    ...augmentedSignals.strengths,
    ...augmentedSignals.trainingTools,
    ...augmentedSignals.projectTechs,
    ...candCertPool,
    ...augmentedSignals.experienceHighlights,
    ...(deducedCandidateProfile.domainCompetencies || []),
  ];
  const fullEvidenceLower = normalizePhrase(
    `${candSkillCorpusLower} ${candCertCorpusLower} ${cvRespCorpusLower}`
  );
  for (const reqSkill of techSkillPool.slice(0, 12)) {
    const sem = findSemanticCompetencyMatch(reqSkill, fullEvidenceLower, skillEvidenceEntries);
    if (sem.matched) {
      const item: EvidenceSkillMatch = {
        requirement: reqSkill,
        evidence: sem.evidenceHint || 'Demonstrated in CV skills/experience',
        relevance:
          sem.matchType === 'direct'
            ? 'Direct match against vacancy technical requirement'
            : 'Transferable equivalent competency demonstrated in CV',
        match_type: sem.matchType,
      };
      if (sem.matchType === 'direct') matchingSkillsDetailed.push(item);
      else transferableSkillsDetailed.push(item);
    }
  }

  const techCoverageRatio =
    techSkillPool.length > 0
      ? Math.min(1, (matchingSkillsDetailed.length + transferableSkillsDetailed.length * 0.85) / Math.min(techSkillPool.length, 6))
      : matchedCandCerts.length > 0
      ? 0.45
      : 0;
  const certFactor =
    vacCertTerms.length > 0
      ? Math.min(1, matchedVacCertTerms.length / Math.min(vacCertTerms.length, 3))
      : certificationsTrainingScore / 15;
  const technicalSkillsScore100 = Math.max(
    0,
    Math.min(100, Math.round(techCoverageRatio * 75 + certFactor * 25))
  );

  const effectiveExpTitle10 =
    progression.isCareerProgression && experienceTitleScore < 7 ? 7 : experienceTitleScore;
  const workExperienceScore100 = Math.max(
    0,
    Math.min(100, Math.round(((effectiveExpTitle10 + experienceYearsScore) / 15) * 100))
  );

  const softTargetCount = Math.max(
    1,
    Math.min(4, idealCandidate.aptitudes.length || deducedCtx.deducedAptitudes.length || 3)
  );
  const softSkillsScore100 = Math.max(
    0,
    Math.min(
      100,
      matchedAptitudes.length > 0
        ? Math.round((Math.min(matchedAptitudes.length, softTargetCount) / softTargetCount) * 85 + (langFitPct >= 80 ? 15 : 0))
        : Math.round(langFitPct * 0.4)
    )
  );

  const categoryScores: WeightedCategoryScores = {
    qualifications: Math.round((applyFourSections.formalQualificationsCompliance.score / 30) * 100),
    technical_skills: Math.round((applyFourSections.roleSpecificCompetencies.score / 30) * 100),
    work_experience: Math.round((applyFourSections.relevantExperienceTrackRecord.score / 25) * 100),
    responsibilities: Math.round((applyFourSections.roleSpecificCompetencies.score / 30) * 100),
    industry_experience: Math.round((applyFourSections.relevantExperienceTrackRecord.score / 25) * 100),
    soft_skills: Math.round((applyFourSections.cultureAddValues.score / 15) * 100),
  };

  let score = applyFourSections.totalScore;
  const hybridBreakdown = computeHybridMatchBreakdown(resume, vacancy);
  let classification = classifyCompatibilityScore(score);

  // =========================================================================
  // 10. INDEPENDENT MANDATORY REQUIREMENTS OVERRIDE EVALUATION
  // =========================================================================
  const classifiedReqs = classifyVacancyRequirements(vacancy);
  const mandatoryRequirements: MandatoryRequirementCheck[] = [];
  const qualificationGapsDetailed: CompatibilityGapItem[] = [];

  // 10a. Formal Education requirement check (verified at Qualification Gate)
  if (targetEducationRequirement && !/^unclear$/i.test(targetEducationRequirement)) {
    let eduStatus: MandatoryRequirementStatus = 'Not met';
    let eduNote = '';
    if (hasOnlyIncompleteQualifications || (hasOnlyEnrolledPostSchool && !isExactAcademicMatch)) {
      eduStatus = 'Not met';
      eduNote = 'CV shows an incomplete / currently enrolled qualification — only completed qualifications can match.';
    } else if (!hasCompletedEducationEntry) {
      eduStatus = 'Not met';
      eduNote = `Requires completed ${targetEducationRequirement}; no completed matching qualification recorded on CV.`;
    } else if (!meetsFormalTier) {
      eduStatus = 'Not met';
      eduNote = `Completed qualification level does not meet required ${targetEducationRequirement}.`;
    } else if (isExactAcademicMatch) {
      eduStatus = 'Met';
      eduNote = matchedQualification;
    } else if (isSimilarAcademicMatch) {
      eduStatus = 'Conditionally met';
      eduNote = 'Relevant completed qualification demonstrated at required NQF tier; verify exact specialisation.';
    } else {
      eduStatus = 'Not met';
      eduNote = signals.hasIncompleteQualification
        ? `Incomplete qualification excluded; requires completed ${targetEducationRequirement}.`
        : inferredReason || `Qualification field/tier does not meet deduced minimum requirement: ${targetEducationRequirement}.`;
    }
    mandatoryRequirements.push({
      requirement: targetEducationRequirement,
      category: 'Mandatory',
      status: eduStatus,
      evidence:
        eduStatus === 'Met' || eduStatus === 'Conditionally met'
          ? matchedQualification
          : candQualCombined || undefined,
      note: eduNote,
    });
    if (eduStatus !== 'Met') {
      qualificationGapsDetailed.push({
        requirement: targetEducationRequirement,
        cv_demonstrates:
          candQualCombined ||
          (signals.hasIncompleteQualification
            ? `Incomplete / currently enrolled: ${signals.incompleteQualTexts.join('; ')}`
            : 'No completed formal qualification documented in CV'),
        missing: eduNote || targetEducationRequirement,
        resolvable_with_more_info: eduStatus === 'Conditionally met',
      });
    }
  }

  // 10b. Statutory Registrations & Regulatory Licences
  for (const body of statutoryNeeded) {
    const bodyMatched = matchedStatutory.includes(body);
    const isClearance = /\b(criminal\s*record|security\s*clearance|vetting|polygraph)\b/i.test(body);
    const status: MandatoryRequirementStatus = bodyMatched
      ? 'Met'
      : isClearance
      ? 'Requires verification'
      : candCertPool.length === 0 && !explicitCrossDomainMismatch && domainOverlapCount > 0
      ? 'Not demonstrated in CV'
      : 'Not met';
    mandatoryRequirements.push({
      requirement: body,
      category: 'Mandatory',
      status,
      evidence: bodyMatched ? allMatchedCertLabels.find((c) => c.toLowerCase().includes(body.toLowerCase())) || body : undefined,
      note:
        status === 'Not demonstrated in CV'
          ? 'Registration not listed on CV; confirm whether candidate holds active registration.'
          : status === 'Requires verification'
          ? 'External statutory/background verification required.'
          : undefined,
    });
    if (status !== 'Met') {
      qualificationGapsDetailed.push({
        requirement: body,
        cv_demonstrates: candCertPool.slice(0, 3).join(', ') || 'No statutory registrations listed',
        missing: `Verified ${body} registration/certificate`,
        resolvable_with_more_info: status !== 'Not met',
      });
    }
  }

  // 10c. Driving Licence requirement check
  if (vacReqLic.required) {
    const candLic = candParams.drivingLicense;
    let licStatus: MandatoryRequirementStatus = 'Met';
    let licNote = candLic.codeLabel || undefined;
    if (!candLic.hasLicense) {
      licStatus = resume.personalInfo?.drivingLicense ? 'Not met' : 'Not demonstrated in CV';
      licNote = licStatus === 'Not demonstrated in CV'
        ? `Licence (${vacReqLic.code || 'Valid Driver’s License'}) not stated on CV`
        : `Requires ${vacReqLic.code || 'Valid Driver’s License'}`;
    } else if (candLic.rank < normalizeDrivingLicenseClass(vacReqLic.code || '').rank || (vacReqLic.prdpRequired && !candLic.hasPrdp)) {
      licStatus = 'Not met';
      licNote = licenseMismatchGap || 'Higher licence class or PrDP required';
    }
    mandatoryRequirements.push({
      requirement: `Valid Driving Licence (${vacReqLic.code || 'Valid Driver’s License'}${vacReqLic.prdpRequired && !/prdp/i.test(vacReqLic.code || '') ? ' + PrDP' : ''})`,
      category: 'Mandatory',
      status: licStatus,
      evidence: candLic.hasLicense ? candLic.codeLabel : undefined,
      note: licNote,
    });
  }

  // 10d. Work Experience requirement check (e.g. 0-1 years Entry-level / N+ years)
  if (vacancy.experienceRequired && !/^(unclear|not specified)$/i.test(vacancy.experienceRequired.trim())) {
    let expStatus: MandatoryRequirementStatus = 'Met';
    let expNote = '';
    const minAcceptableYears = reqYears >= 3 ? Math.max(1, Math.floor(reqYears * 0.4)) : 0;
    if (reqYears === 0 || resumeYears >= reqYears) {
      expStatus = 'Met';
      expNote = resumeYears > 0 ? `${resumeYears} year(s) reflected on CV` : 'Entry-level / 0+ years criterion satisfied';
    } else if (reqYears >= 3 && resumeYears < minAcceptableYears) {
      expStatus = 'Not met';
      expNote = `Seniority gate not met: requires ${vacancy.experienceRequired}; CV shows ${resumeYears} year(s)`;
    } else if (
      resumeYears >= Math.max(0, reqYears - 1) ||
      (resume.experience || []).some((e) => !e.startDate || !e.endDate)
    ) {
      expStatus = 'Requires verification';
      expNote = `${resumeYears} year(s) calculated; confirm full dates against ${vacancy.experienceRequired}`;
    } else {
      expStatus = (resume.experience || []).length === 0 ? 'Not demonstrated in CV' : 'Not met';
      expNote = `Requires ${vacancy.experienceRequired}; CV shows ${resumeYears} year(s)`;
    }
    mandatoryRequirements.push({
      requirement: vacancy.experienceRequired,
      category: 'Mandatory',
      status: expStatus,
      evidence: resumeYears > 0 ? `${resumeYears} yrs experience` : undefined,
      note: expNote,
    });
  }

  // 10e. Cross-reference & exclude Competencies, Aptitudes, and Skills from Minimum Requirements
  const crossRefCompList = [
    ...(vacSections.roleSpecificCompetencies?.items || []),
    ...(vacancy.deducedRequirements?.domainCompetencies || []),
    ...(vacancy.deducedRequirements?.skillsRequired || []),
    ...(vacancy.extractedParameters?.skillsRequired?.hardAndTechnical || []),
    ...(vacancy.extractedParameters?.skillsRequired?.toolsAndSoftware || []),
    ...(vacancy.extractedParameters?.skillsRequired?.regulatoryKnowledge || []),
  ];
  const crossRefAptList = [
    ...(vacSections.cultureAddAndValues?.items || []),
    ...(vacancy.deducedRequirements?.aptitudes || []),
    ...(vacancy.extractedParameters?.skillsRequired?.softAndBehavioral || []),
  ];
  const crossRefSkillList = [
    ...(vacancy.skills || []),
    ...(vacancy.requiredSkills || []),
    ...(vacancy.niceToHaveSkills || []),
  ];
  for (let i = mandatoryRequirements.length - 1; i >= 0; i--) {
    if (
      isCompetencyOrAptitudeOverlap(
        mandatoryRequirements[i].requirement,
        crossRefCompList,
        crossRefAptList,
        crossRefSkillList
      )
    ) {
      mandatoryRequirements.splice(i, 1);
    }
  }

  // 10f. Any explicit "Mandatory" criminal clearance, regulatory, or non-English language lines
  for (const creq of classifiedReqs) {
    if (creq.importance !== 'Mandatory') continue;
    if (/\b(criminal\s*record|clean\s*record|security\s*clearance|medical\s*fitness)\b/i.test(creq.text)) {
      mandatoryRequirements.push({
        requirement: creq.text,
        category: 'Mandatory',
        status: 'Requires verification',
        note: 'Verify clearance status during pre-employment screening.',
      });
    }
  }

  const requiredForeignLangs = vacLangs.filter((vl) => !/^(english|afrikaans)$/i.test(vl.language));
  for (const fl of requiredForeignLangs) {
    const hasLang = candParams.languages.some(
      (cl) => cl.language.toLowerCase() === fl.language.toLowerCase() && cl.level >= 35
    );
    if (!hasLang) {
      mandatoryRequirements.push({
        requirement: `Fluent in ${fl.language}`,
        category: 'Mandatory',
        status: 'Not met',
        note: `Vacancy requires ${fl.language} proficiency.`,
      });
    }
  }

  if (reqYears > resumeYears + 1) {
    experienceGapsDetailed.push({
      requirement: `${reqYears}+ years relevant experience`,
      cv_demonstrates: `${resumeYears} years calculated from CV work history`,
      missing: `${Math.max(1, reqYears - resumeYears)} additional year(s) of experience`,
      resolvable_with_more_info: (resume.experience || []).some((e) => !e.startDate || !e.endDate),
    });
  }

  const hasHardMandatoryFailure = !applyFourSections.prerequisitesPassed;
  const mandatoryOverrideFlag = !applyFourSections.prerequisitesPassed;

  // Step 2 Gate: Prerequisites passed is verified before scoring; never zero out a Prerequisites-passed match
  if (!applyFourSections.prerequisitesPassed) {
    score = 0;
    classification = classifyCompatibilityScore(0);
  }

  // =========================================================================
  // 11. LEGACY SUBSCORES + LIST SUMMARIES + TRUTHFUL CV RECOMMENDATIONS
  // =========================================================================
  const subScores: MatchSubScores = {
    qualificationScore: computeCategoryWeightedContribution(qualificationsScore100, 55),
    qualificationBase,
    qualificationExpBonus,
    qualificationSkillsBonus,
    experienceScore,
    experienceTitleScore,
    experienceYearsScore,
    certificationsTrainingScore,
    skillsScore,
    extraPointsScore,
    extraMatric,
    extraOtherParams,
    extraSummaryKeywords,
  };

  const parameterScores: Record<string, number> = {
    qualificationsFit: qualificationsScore100,
    technicalSkillsFit: technicalSkillsScore100,
    workExperienceFit: workExperienceScore100,
    responsibilitiesFit: responsibilitiesScore100,
    industryExperienceFit: industryExperienceScore100,
    softSkillsFit: softSkillsScore100,
    academicFit: qualificationsScore100,
    certificatesFit: Math.round((certificationsTrainingScore / 15) * 100),
    skillsFit: technicalSkillsScore100,
    experienceFit: workExperienceScore100,
    aptitudesFit: softSkillsScore100,
    locationFit: Math.round(locFitPct),
    drivingLicenseFit: Math.round(licenseFitPct),
    languagesFit: Math.round(langFitPct),
    subjectsModulesFit: Math.round(subjectModPts),
  };

  const matchedCriteria: string[] = [];
  if (qualificationBase >= 45) {
    matchedCriteria.push(
      `${qualificationBase === 50 ? 'Qualification matched' : 'Equivalent qualification'} (${qualificationsScore100}%): ${deducedCandidateProfile.deducedFromSummary || matchedQualification}`
    );
  }
  if (matchedSubjects.length > 0) matchedCriteria.push(`Subjects / Modules: ${matchedSubjects.slice(0, 3).join(', ')}`);
  if (workExperienceScore100 >= 50) {
    matchedCriteria.push(`Work Experience (${workExperienceScore100}% · ${resumeYears} yrs)`);
  }
  if (allMatchedCertLabels.length > 0) {
    matchedCriteria.push(`Certs & Licences: ${allMatchedCertLabels.slice(0, 3).join(', ')}`);
  }
  if (matchingSkillsDetailed.length > 0) {
    matchedCriteria.push(`Direct Skills: ${matchingSkillsDetailed.slice(0, 4).map((s) => s.requirement).join(', ')}`);
  }
  if (matchedAptitudes.length > 0) {
    matchedCriteria.push(`Soft Skills / Aptitudes: ${matchedAptitudes.slice(0, 3).join(', ')}`);
  }
  if (locFitPct >= 70) matchedCriteria.push(locFit.label);

  const transferableEquivalents: string[] = [];
  for (const ts of transferableSkillsDetailed.slice(0, 4)) {
    transferableEquivalents.push(`${ts.requirement} ← ${ts.evidence}`);
  }
  if (progression.isCareerProgression && progression.note) {
    transferableEquivalents.push(progression.note);
  }
  if (provenExpFit && signals.formalTier < vacReq.minTier) {
    transferableEquivalents.push('Proven operational experience aligns with role competency requirements');
  }

  const missingCriticalGaps: string[] = [];
  for (const m of mandatoryRequirements) {
    if (m.status !== 'Met') {
      missingCriticalGaps.push(`Mandatory [${m.status}]: ${m.requirement}`);
    }
  }
  for (const eg of experienceGapsDetailed.slice(0, 3)) {
    missingCriticalGaps.push(`${eg.requirement} — ${eg.missing}`);
  }

  // Truthful, factual CV improvement recommendations (never suggest fabricating credentials)
  const cvRecommendations: string[] = [];
  if (experienceGapsDetailed.some((g) => g.resolvable_with_more_info)) {
    cvRecommendations.push(
      'Clarify dates and independent responsibilities on existing roles where duties were performed or led rather than assisted.'
    );
  }
  if (mandatoryRequirements.some((m) => m.status === 'Not demonstrated in CV')) {
    cvRecommendations.push(
      'If you legitimately hold the required licence, registration, or qualification, add the exact credential title and year to your CV.'
    );
  }
  if ((resume.experience || []).some((e) => (e.highlights || []).length < 2)) {
    cvRecommendations.push(
      'Expand factual bullet points under your current and past positions with measurable outputs, tools used, and safety/reporting duties.'
    );
  }
  if (transferableSkillsDetailed.length > 0) {
    cvRecommendations.push(
      `Highlight transferable experience (${transferableSkillsDetailed
        .slice(0, 2)
        .map((t) => t.evidence)
        .join('; ')}) near the top of your CV summary.`
    );
  }
  if (cvRecommendations.length === 0) {
    cvRecommendations.push('Your CV already presents clear evidence aligned with this vacancy; verify all dates and contact details before applying.');
  }

  const strengths: string[] = Array.from(
    new Set([
      ...matchingSkillsDetailed.slice(0, 4).map((s) => `${s.requirement} (${s.evidence})`),
      ...matchedCriteria.slice(0, 3),
    ])
  ).slice(0, 6);

  const assessmentStatus = hasHardMandatoryFailure
    ? 'Mandatory Requirement Gap — Unmet Essential Criterion'
    : mandatoryOverrideFlag
    ? 'Conditional — Mandatory Criterion Requires Verification / CV Clarification'
    : progression.isCareerProgression
    ? `Career Progression Candidate — ${classification}`
    : `${classification} — Verified Against Job Criteria`;

  const matchExplanation = [
    `${classification} (${score}% overall compatibility) for ${vacancy.title} at ${vacancy.company}.`,
    vacancy.qualificationRequirements?.minimumNqfLevel
      ? applyFourSections.formalQualificationsCompliance.reason
      : '',
    matchingSkillsDetailed.length > 0
      ? `Demonstrated evidence covers ${matchingSkillsDetailed.slice(0, 3).map((s) => s.requirement).join(', ')}.`
      : '',
    transferableSkillsDetailed.length > 0
      ? `Transferable strengths include ${transferableSkillsDetailed.slice(0, 2).map((s) => s.requirement).join(', ')}.`
      : '',
    mandatoryOverrideFlag
      ? `Mandatory check requires attention: ${mandatoryRequirements
          .filter((m) => m.status !== 'Met')
          .map((m) => `${m.requirement} (${m.status})`)
          .join('; ')}.`
      : 'All evaluated mandatory criteria appear aligned based on CV evidence.',
  ]
    .filter(Boolean)
    .join(' ');

  const isMatch = !unclearQuals && applyFourSections.prerequisitesPassed && score >= 50;

  const experienceScore5 = Math.max(1, Math.min(5, Math.round((applyFourSections.relevantExperienceTrackRecord.score / 25) * 5)));
  const aiDeliberationScore = computeHeuristicDeliberationScore(
    Math.round((applyFourSections.formalQualificationsCompliance.score / 30) * 75),
    applyFourSections.roleSpecificCompetencies.score,
    experienceScore5,
    signals.fullContextText,
    mergedVacancyForReq,
    hasHardMandatoryFailure
  );

  const highestQualLabel =
    deducedCandidateProfile.specialization
      ? `${deducedCandidateProfile.qualificationLevel} (${deducedCandidateProfile.specialization})`
      : matchedQualification || candQualCombined || 'Unspecified';

  const structuredReport: StructuredMatchReport = {
    candidate_profile: {
      name: resume.personalInfo?.fullName || 'Candidate',
      current_position: resume.personalInfo?.title || candParams.workExperience.jobTitles[0] || '',
      highest_qualification: highestQualLabel,
      relevant_experience_years: resumeYears || null,
    },
    vacancy: {
      job_title: vacancy.title || '',
      employer: vacancy.company || '',
      industry: vacancy.industry || '',
    },
    compatibility: {
      overall_score: score,
      classification,
      category_scores: categoryScores,
    },
    mandatory_requirements: mandatoryRequirements,
    matching_skills: matchingSkillsDetailed,
    transferable_skills: transferableSkillsDetailed,
    experience_gaps: experienceGapsDetailed,
    qualification_gaps: qualificationGapsDetailed,
    strengths,
    recommendations: cvRecommendations,
    match_explanation: matchExplanation,
    assessment_status: assessmentStatus,
  };

  return {
    score,
    classification,
    categoryScores,
    qualificationScore: applyFourSections.formalQualificationsCompliance.score,
    skillsScore: applyFourSections.roleSpecificCompetencies.score,
    experienceScore: applyFourSections.relevantExperienceTrackRecord.score,
    aiDeliberationScore,
    subScores: {
      ...subScores,
      qualificationScore: applyFourSections.formalQualificationsCompliance.score,
      skillsScore: applyFourSections.roleSpecificCompetencies.score,
      experienceScore: applyFourSections.relevantExperienceTrackRecord.score,
      extraPointsScore: applyFourSections.cultureAddValues.score,
    },
    parameterScores,
    matchedCriteria,
    transferableEquivalents,
    missingCriticalGaps,
    matchedQualification: highestQualLabel,
    matchedSkills,
    matchedStrengths,
    matchedAptitudes,
    matchedCertifications: allMatchedCertLabels,
    deducedCandidateProfile,
    isMatch,
    qualificationsUnclear: false,
    matchAccuracy: 'accurate',
    matchPathType,
    isCareerProgression: progression.isCareerProgression,
    careerProgressionNote: progression.note,
    mandatoryOverrideFlag,
    mandatoryRequirements,
    matchingSkillsDetailed,
    transferableSkillsDetailed,
    experienceGapsDetailed,
    qualificationGapsDetailed,
    strengths,
    cvRecommendations,
    matchExplanation,
    assessmentStatus,
    qualificationGateHalted: !applyFourSections.prerequisitesPassed,
    qualificationGateReason: applyFourSections.failedPrerequisiteReason,
    applyFourSections,
    structuredSections: vacSections,
    structuredReport,
    hybridBreakdown,
  };
}

export function deduplicateAndRankVacancies<T extends JobVacancy>(
  vacancies: T[],
  resume: ResumeData | undefined,
  options?: { excludeExpired?: boolean; excludeUnavailable?: boolean; excludeUnclear?: boolean; matchesOnly?: boolean }
): {
  directAndTransferable: Array<{ vacancy: T; breakdown: MatchBreakdown }>;
  careerProgression: Array<{ vacancy: T; breakdown: MatchBreakdown }>;
  excludedExpiredOrUnavailableCount: number;
  excludedUnclearCount: number;
  deduplicatedCount: number;
} {
  const excludeExpired = options?.excludeExpired !== false;
  const excludeUnavailable = options?.excludeUnavailable !== false;
  const excludeUnclear = options?.excludeUnclear !== false;
  const matchesOnly = options?.matchesOnly !== false;
  const nowMs = Date.now();
  const seenKeys = new Set<string>();
  let excludedExpiredOrUnavailableCount = 0;
  let excludedUnclearCount = 0;
  let deduplicatedCount = 0;

  const directAndTransferable: Array<{ vacancy: T; breakdown: MatchBreakdown }> = [];
  const careerProgression: Array<{ vacancy: T; breakdown: MatchBreakdown }> = [];

  for (const v of vacancies) {
    const closeMs = v.closingDate ? new Date(`${String(v.closingDate).slice(0, 10)}T23:59:59`).getTime() : NaN;
    const isExpired = Number.isFinite(closeMs) && closeMs < nowMs;
    const isUnavailable = (v as any).status === 'closed' || (v as any).status === 'expired' || (v as any).isExpired === true;
    if ((excludeExpired && isExpired) || (excludeUnavailable && isUnavailable)) {
      excludedExpiredOrUnavailableCount++;
      continue;
    }

    if (excludeUnclear && isVacancyQualificationUnclear(v)) {
      excludedUnclearCount++;
      continue;
    }

    const dedupKey = `${normalizePhrase(v.title || '')}::${normalizePhrase(v.company || '')}::${normalizePhrase(v.city || '')}`;
    if (dedupKey !== '::::' && seenKeys.has(dedupKey)) {
      deduplicatedCount++;
      continue;
    }
    seenKeys.add(dedupKey);

    const breakdown = scoreVacancyForResume(resume, v);
    if (matchesOnly && (!breakdown.isMatch || breakdown.qualificationGateHalted)) {
      continue;
    }
    if (breakdown.isCareerProgression) {
      careerProgression.push({ vacancy: v, breakdown });
    } else {
      directAndTransferable.push({ vacancy: v, breakdown });
    }
  }

  const sortDesc = (a: { breakdown: MatchBreakdown }, b: { breakdown: MatchBreakdown }) => {
    if (b.breakdown.score !== a.breakdown.score) return b.breakdown.score - a.breakdown.score;
    return (b.breakdown.mandatoryOverrideFlag ? 0 : 1) - (a.breakdown.mandatoryOverrideFlag ? 0 : 1);
  };

  directAndTransferable.sort(sortDesc);
  careerProgression.sort(sortDesc);

  return {
    directAndTransferable,
    careerProgression,
    excludedExpiredOrUnavailableCount,
    excludedUnclearCount,
    deduplicatedCount,
  };
}

export interface UpskillCourseSuggestion {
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
}

export interface UpskillPlan {
  currentScore: number;
  projectedScore: number;
  potentialGain: number;
  effortLevel: 1 | 2 | 3 | 4 | 5;
  effortRankScore: number;
  effortLabel: UpskillCredentialType | 'CV Ready';
  neededCredentials: UpskillCredentialType[];
  primaryCredentialType: UpskillCredentialType | null;
  summaryHint: string;
  courses: UpskillCourseSuggestion[];
}

const CREDENTIAL_PRIORITY: Record<UpskillCredentialType, number> = {
  Degree: 4,
  Diploma: 3,
  Certificate: 2,
  'Short Course': 1,
};

function getCredentialEffortLevel(type: UpskillCredentialType): 1 | 2 | 3 | 4 | 5 {
  if (type === 'Degree') return 5;
  if (type === 'Diploma') return 4;
  if (type === 'Certificate') return 3;
  return 1;
}

const SA_INSTITUTION_URLS: Array<{ pattern: RegExp; url: string }> = [
  { pattern: /\bunisa\b|university of south africa/i, url: 'https://www.unisa.ac.za/sites/corporate/default/Apply-for-admission' },
  { pattern: /\buct\b|university of cape town/i, url: 'https://www.uct.ac.za/students/prospective/programmes' },
  { pattern: /\bwits\b|witwatersrand/i, url: 'https://www.wits.ac.za/study-at-wits/' },
  { pattern: /\buniversity of pretoria|\bup\b|\btuks\b/i, url: 'https://www.up.ac.za/programmes' },
  { pattern: /\buj\b|university of johannesburg/i, url: 'https://www.uj.ac.za/study-at-uj/' },
  { pattern: /\bstellenbosch\b|\bsu\b/i, url: 'https://www.sun.ac.za/english/faculty' },
  { pattern: /\bukzn\b|kwazulu-natal/i, url: 'https://applications.ukzn.ac.za/' },
  { pattern: /\bnwu\b|north-west/i, url: 'https://studies.nwu.ac.za/' },
  { pattern: /\buwc\b|western cape/i, url: 'https://www.uwc.ac.za/study' },
  { pattern: /\bufs\b|free state/i, url: 'https://www.ufs.ac.za/prospective' },
  { pattern: /\brhodes\b/i, url: 'https://www.ru.ac.za/admissiongateway/' },
  { pattern: /\bnmu\b|nelson mandela/i, url: 'https://www.mandela.ac.za/Study-at-Mandela' },
  { pattern: /\btut\b|tshwane university/i, url: 'https://www.tut.ac.za/study-at-tut' },
  { pattern: /\bcput\b|cape peninsula/i, url: 'https://www.cput.ac.za/study/courses' },
  { pattern: /\bdut\b|durban university/i, url: 'https://www.dut.ac.za/student_portal/' },
  { pattern: /\bvut\b|vaal university/i, url: 'https://www.vut.ac.za/study-at-vut/' },
  { pattern: /\bcut\b|central university/i, url: 'https://www.cut.ac.za/programmes-offered' },
  { pattern: /\bmut\b|mangosuthu/i, url: 'https://www.mut.ac.za/' },
  { pattern: /\buniven\b|venda/i, url: 'https://www.univen.ac.za/study-at-univen/' },
  { pattern: /\buniversity of limpopo|\bul\b/i, url: 'https://www.ul.ac.za/' },
  { pattern: /\bufh\b|fort hare/i, url: 'https://www.ufh.ac.za/' },
  { pattern: /\bwsu\b|walter sisulu/i, url: 'https://www.wsu.ac.za/' },
  { pattern: /\bunizulu\b|zululand/i, url: 'https://www.unizulu.ac.za/' },
  { pattern: /\bump\b|mpumalanga/i, url: 'https://www.ump.ac.za/' },
  { pattern: /\bspu\b|sol plaatje/i, url: 'https://www.spu.ac.za/' },
  { pattern: /\bsmu\b|sefako makgatho/i, url: 'https://www.smu.ac.za/' },
  { pattern: /\bvarsity college|\biie\b/i, url: 'https://www.varsitycollege.co.za/programmes' },
  { pattern: /\brosebank\b/i, url: 'https://www.rosebankcollege.co.za/programmes' },
  { pattern: /\bboston\b/i, url: 'https://www.boston.ac.za/qualifications/' },
  { pattern: /\bmancosa\b/i, url: 'https://www.mancosa.co.za/programmes/' },
  { pattern: /\bregenesys\b/i, url: 'https://www.regenesys.net/programmes' },
  { pattern: /\bstadio\b/i, url: 'https://stadio.ac.za/qualifications' },
  { pattern: /\bmilpark\b/i, url: 'https://www.milpark.ac.za/qualifications' },
  { pattern: /\boxbridge\b/i, url: 'https://www.oxbridgeacademy.edu.za/courses/' },
  { pattern: /\bctu\b/i, url: 'https://ctutraining.ac.za/' },
  { pattern: /\brichfield\b/i, url: 'https://www.richfield.ac.za/' },
  { pattern: /\bwethinkcode\b/i, url: 'https://www.wethinkcode.co.za/' },
  { pattern: /\bnosa\b/i, url: 'https://www.nosa.co.za/training/' },
  { pattern: /\bnetcare\b/i, url: 'https://www.netcare.co.za/Careers/Netcare-Education' },
  { pattern: /\bmediclinic\b/i, url: 'https://www.mediclinic.co.za/' },
  { pattern: /\bsaica\b/i, url: 'https://www.saica.org.za/initiatives/become-a-ca' },
  { pattern: /\bicb\b/i, url: 'https://www.icb.org.za/qualifications/' },
  { pattern: /\bpsira\b/i, url: 'https://www.psira.co.za/' },
  { pattern: /\btvet\b|nated|ncv/i, url: 'https://www.dhet.gov.za/SitePages/TVETColleges.aspx' },
  { pattern: /\bseta\b|qcto|learnership/i, url: 'https://www.qcto.org.za/' },
];

export function resolveSaCourseUrl(
  explicitUrl: string | null | undefined,
  institutions: string[] = [],
  courseTitle = '',
  credentialType: UpskillCredentialType = 'Certificate'
): string {
  const cleanExplicit = (explicitUrl || '').trim();
  if (/^https?:\/\//i.test(cleanExplicit)) return cleanExplicit;

  const haystack = `${institutions.join(' ')} ${courseTitle}`;
  for (const entry of SA_INSTITUTION_URLS) {
    if (entry.pattern.test(haystack)) return entry.url;
  }

  const lower = haystack.toLowerCase();
  if (/\b(excel|power bi|office|word|outlook|azure|sql|python|microsoft|data|cloud)\b/.test(lower)) {
    return 'https://learn.microsoft.com/en-us/training/';
  }
  if (/\b(sap|sage|pastel|xero|payroll|bookkeeping|accounting)\b/.test(lower)) {
    return 'https://www.icb.org.za/qualifications/';
  }
  if (/\b(first aid|ohs|safety|samtrac|sheq|fire|forklift)\b/.test(lower)) {
    return 'https://www.nosa.co.za/training/';
  }
  if (/\b(matric|grade 12|nsc|senior certificate)\b/.test(lower)) {
    return 'https://www.education.gov.za/Curriculum/NationalSeniorCertificate(NSC)Examinations/SecondChanceMatricProgramme.aspx';
  }
  if (credentialType === 'Degree') {
    return 'https://www.unisa.ac.za/sites/corporate/default/Apply-for-admission';
  }
  if (credentialType === 'Diploma') {
    return 'https://www.dhet.gov.za/SitePages/TVETColleges.aspx';
  }
  if (credentialType === 'Short Course') {
    return 'https://www.coursera.org/courses?query=' + encodeURIComponent(courseTitle || 'south africa career skills');
  }
  return 'https://www.qcto.org.za/';
}

export function computeUpskillPlan(
  resume: ResumeData | undefined,
  vacancy: JobVacancy,
  existingBreakdown?: MatchBreakdown
): UpskillPlan {
  const safeResume: ResumeData = resume || {
    personalInfo: {
      fullName: '',
      title: '',
      email: '',
      phone: '',
      location: '',
      drivingLicense: '',
    },
    summary: '',
    experience: [],
    education: [],
    skills: { technical: [], soft: [], tools: [] },
    projects: [],
    certifications: [],
    languages: [],
  };

  const base = existingBreakdown || scoreVacancyForResume(resume, vacancy);
  const currentScore = Math.max(0, Math.min(100, base.score || 0));

  const signals = extractCompleteCvSignals(safeResume);
  const resumeYears = inferResumeYears(safeResume);
  const vacReq = inferVacancyCredentialRequirement(vacancy);
  const provenExpFit = checkProvenExperienceFit(signals, resumeYears, vacancy, vacReq);
  const effectiveCandTier = provenExpFit ? Math.max(signals.formalTier, vacReq.minTier) : signals.formalTier;

  const vacFullText = `${vacancy.actualFunctionalRole || vacancy.title || ''} ${vacancy.minimumQualification || vacancy.educationRequired || ''} ${vacancy.licenseRequired || ''} ${(vacancy.skills || []).join(' ')} ${(vacancy.requirements || []).join(' ')}`;
  const implicitCheck = evaluateImplicitCredentialGate(
    `${signals.qualTexts.join(' ')} ${signals.fullContextText}`,
    vacFullText
  );

  // Explicit CV entries for skill matching
  const explicitEntries = [
    ...signals.strengths,
    ...signals.aptitudes,
    ...signals.trainingTools,
    ...signals.projectTechs,
    ...signals.certifications,
    ...signals.languages,
    ...(signals.license ? [signals.license] : []),
  ];

  // Missing vacancy skills (cross-referenced against the COMPLETE CV)
  const vacSkills = Array.isArray(vacancy.skills) ? vacancy.skills : [];
  const missingSkills = vacSkills.filter((vs) => {
    const clean = (vs || '').trim();
    if (!clean) return false;
    return !matchPhraseInCorpus(clean, signals.allEvidenceCorpusLower, explicitEntries);
  });

  const courses: UpskillCourseSuggestion[] = [];
  const seenTargets = new Set<string>();
  const addedSkills: string[] = [];
  const addedCerts: string[] = [];
  let addsDriverLicense = false;
  let simulatedDegreeAdded: { level: string; degree: string; field: string } | null = null;
  let addedDomainProject = false;

  const inferCredTypeFromNqf = (titleStr: string, nqfStr: string): UpskillCredentialType => {
    const joined = `${titleStr} ${nqfStr}`.toLowerCase();
    if (/\b(bachelor|bcom|bsc|ba\b|llb|beng|honours|masters|mba|pgdip|nqf\s*(?:level\s*)?[789])\b/.test(joined)) {
      return 'Degree';
    }
    if (/\b(diploma|ndip|nated|n[4-6]|red seal|trade test|nqf\s*(?:level\s*)?6)\b/.test(joined)) {
      return 'Diploma';
    }
    if (/\b(certificate|higher cert|samtrac|psira|comptia|icd-10|nqf\s*(?:level\s*)?[345])\b/.test(joined)) {
      return 'Certificate';
    }
    return 'Short Course';
  };

  // 1. Prioritize parsed academic qualifications + Alternative/Combination pathway
  const llmAcademicList =
    vacancy.deducedRequirements && vacancy.deducedRequirements.deductionSource !== 'llm'
      ? vacancy.deducedRequirements.academic || []
      : [];
  const primaryDeduced =
    llmAcademicList.find((a) => a.covers_combined_requirements && a.priority === 'Essential') ||
    llmAcademicList[0];

  const hasSpecificCertGap =
    vacReq.specificCertKeywords.length > 0 &&
    !vacReq.specificCertKeywords.some((kw) =>
      matchPhraseInCorpus(kw, signals.allEvidenceCorpusLower, explicitEntries)
    );

  const needsFormalUpskill =
    effectiveCandTier < vacReq.minTier ||
    implicitCheck.blocked ||
    (vacReq.requiresSpecificCert && hasSpecificCertGap) ||
    Boolean(
      primaryDeduced &&
        !matchPhraseInCorpus(primaryDeduced.qualification_name, signals.allEvidenceCorpusLower, explicitEntries) &&
        currentScore < 82
    );

  if (needsFormalUpskill && primaryDeduced) {
    const primaryCredType = inferCredTypeFromNqf(primaryDeduced.qualification_name, primaryDeduced.nqf_level);
    const institutions = Array.isArray(primaryDeduced.offering_institutions)
      ? primaryDeduced.offering_institutions.filter(Boolean)
      : [];
    if (primaryDeduced.matched_institution && !institutions.includes(primaryDeduced.matched_institution)) {
      institutions.unshift(primaryDeduced.matched_institution);
    }
    const tierGapBoost = primaryCredType === 'Degree' ? 28 : primaryCredType === 'Diploma' ? 23 : 16;

    courses.push({
      title: primaryDeduced.qualification_name,
      providerOrBody:
        institutions.length > 0 ? institutions.slice(0, 3).join(' · ') : 'Accredited South African Institution',
      offeringInstitutions: institutions,
      courseUrl: resolveSaCourseUrl(
        primaryDeduced.qualification_url,
        institutions,
        primaryDeduced.qualification_name,
        primaryCredType
      ),
      saqaId: null,
      institutionType: primaryCredType === 'Degree' || primaryCredType === 'Diploma' ? 'SA Accredited Institution' : 'SA Accredited Provider',
      nqfLevel: primaryDeduced.nqf_level,
      duration: primaryCredType === 'Degree' ? '3–4 years' : primaryCredType === 'Diploma' ? '18–36 months' : '6–12 months',
      effortLevel: getCredentialEffortLevel(primaryCredType),
      credentialType: primaryCredType,
      recommendationRole: 'Primary Comprehensive',
      targetGap: primaryDeduced.covers_combined_requirements
        ? `Comprehensive qualification covering core role requirements (${primaryDeduced.concise_label || primaryDeduced.nqf_level})`
        : vacancy.educationRequired || primaryDeduced.nqf_level,
      estimatedBoost: tierGapBoost,
    });

    simulatedDegreeAdded = {
      level: primaryCredType === 'Degree' ? 'University Degree' : primaryCredType === 'Diploma' ? 'National Diploma' : 'Certificate',
      degree: primaryDeduced.qualification_name,
      field: vacancy.industry || 'Comprehensive Qualification',
    };
    if (implicitCheck.blocked) addedDomainProject = true;
    addedCerts.push(primaryDeduced.qualification_name);

    if (primaryDeduced.alternative_pathway) {
      const altCredType = inferCredTypeFromNqf(primaryDeduced.alternative_pathway, 'NQF Level 5–6');
      courses.push({
        title: primaryDeduced.alternative_pathway,
        providerOrBody: 'Accredited SA Universities · TVET Colleges · SETA Providers',
        offeringInstitutions: institutions,
        courseUrl: resolveSaCourseUrl(
          null,
          institutions,
          primaryDeduced.alternative_pathway,
          altCredType === 'Degree' ? 'Diploma' : altCredType
        ),
        saqaId: null,
        institutionType: 'Alternative / Combination Pathway',
        nqfLevel: altCredType === 'Short Course' ? 'Modular Combination' : 'NQF Level 5–6 Combination',
        duration: 'Modular (8 weeks – 18 months)',
        effortLevel: Math.max(2, getCredentialEffortLevel(altCredType === 'Degree' ? 'Diploma' : altCredType)) as 1 | 2 | 3 | 4 | 5,
        credentialType: altCredType === 'Degree' ? 'Diploma' : altCredType,
        recommendationRole: 'Alternative / Combination',
        targetGap: 'Alternative qualification or modular combination covering individual role criteria',
        estimatedBoost: Math.max(10, Math.round(tierGapBoost * 0.72)),
      });
    }
  } else if (effectiveCandTier < vacReq.minTier || implicitCheck.blocked || (vacReq.requiresSpecificCert && hasSpecificCertGap)) {
    const explicitEdu = (vacancy.educationRequired || '').trim();
    const targetCredType: UpskillCredentialType =
      vacReq.minTier >= 5
        ? 'Degree'
        : vacReq.minTier === 4
        ? 'Diploma'
        : vacReq.minTier === 3 || (vacReq.requiresSpecificCert && hasSpecificCertGap)
        ? 'Certificate'
        : implicitCheck.credentialType || 'Certificate';
    const rawIndustryLabel = String(vacancy.industry || '').trim();
    const safeFieldLabel =
      rawIndustryLabel &&
      !/^(?:multi[- ]?sector.*|multi\s+sector.*|general|public service & government)$/i.test(rawIndustryLabel)
        ? rawIndustryLabel
        : vacancy.actualFunctionalRole || vacancy.title || 'Relevant Field';
    const gapTitle =
      (explicitEdu && !/^(?:unclear|.*multi[- ]?sector.*)$/i.test(explicitEdu) ? explicitEdu : '') ||
      implicitCheck.reason ||
      vacReq.specificCertKeywords[0] ||
      (targetCredType === 'Degree'
        ? `Bachelor's Degree in ${safeFieldLabel}`
        : targetCredType === 'Diploma'
        ? `National Diploma in ${safeFieldLabel}`
        : vacReq.minTier === 2
        ? 'National Senior Certificate (Matric / Grade 12)'
        : `Accredited Certificate in ${safeFieldLabel}`);

    courses.push({
      title: gapTitle,
      providerOrBody: 'Accredited SA Institution (UNISA / TVET / QCTO)',
      courseUrl: resolveSaCourseUrl(null, [], gapTitle, targetCredType),
      saqaId: null,
      institutionType: targetCredType === 'Degree' || targetCredType === 'Diploma' ? 'SA Accredited Institution' : 'SA Accredited Provider',
      nqfLevel:
        targetCredType === 'Degree'
          ? 'NQF Level 7+'
          : targetCredType === 'Diploma'
          ? 'NQF Level 6'
          : vacReq.minTier === 2
          ? 'NQF Level 4'
          : 'NQF Level 4–5',
      duration: targetCredType === 'Degree' ? '3–4 years' : targetCredType === 'Diploma' ? '18–36 months' : '3–12 months',
      effortLevel: getCredentialEffortLevel(targetCredType),
      credentialType: targetCredType,
      recommendationRole: 'Primary Comprehensive',
      targetGap: explicitEdu || implicitCheck.reason || gapTitle,
      estimatedBoost: targetCredType === 'Degree' ? 28 : targetCredType === 'Diploma' ? 24 : 18,
    });
    simulatedDegreeAdded = {
      level:
        targetCredType === 'Degree'
          ? vacReq.minTier >= 6
            ? 'Post Graduate'
            : 'University Degree'
          : targetCredType === 'Diploma'
          ? 'National Diploma'
          : vacReq.minTier === 2
          ? 'Matric / Grade 12 (NSC)'
          : 'Certificate',
      degree: gapTitle,
      field: safeFieldLabel,
    };
    if (implicitCheck.blocked) addedDomainProject = true;
    addedCerts.push(gapTitle);
  }

  // 2. Check explicit driving license requirement gap
  const reqLicense = (vacancy.licenseRequired || '').trim();
  const hasRequiredLicense =
    !reqLicense ||
    /not required|none|optional/i.test(reqLicense) ||
    Boolean(signals.license);
  if (!hasRequiredLicense) {
    seenTargets.add('drivers-license');
    addsDriverLicense = true;
    courses.push({
      title: `Valid ${reqLicense.split(/[,/]/)[0].trim()}`,
      providerOrBody: 'Department of Transport / eNaTIS DLTC',
      courseUrl: 'https://www.natis.gov.za/',
      saqaId: null,
      institutionType: 'SA National Licensing Authority',
      nqfLevel: 'Statutory Permit',
      duration: '2–6 weeks',
      effortLevel: 2,
      credentialType: 'Certificate',
      recommendationRole: courses.length === 0 ? 'Primary Comprehensive' : 'Alternative / Combination',
      targetGap: reqLicense,
      estimatedBoost: 8,
    });
    addedCerts.push(reqLicense);
  }

  // 3. Missing explicit or LLM-deduced skills (no static catalog lookup)
  for (const ms of missingSkills) {
    if (courses.length >= 3) break;
    const key = ms.toLowerCase();
    if (!seenTargets.has(key)) {
      seenTargets.add(key);
      courses.push({
        title: `${ms} Training / Practical Certification`,
        providerOrBody: 'Accredited SA Training Provider / SETA',
        courseUrl: resolveSaCourseUrl(null, [], ms, 'Short Course'),
        saqaId: null,
        institutionType: 'Accredited Skills Programme',
        nqfLevel: 'Short Learning Programme',
        duration: '2–8 weeks',
        effortLevel: 1,
        credentialType: 'Short Course',
        recommendationRole: courses.some((c) => c.recommendationRole === 'Primary Comprehensive')
          ? 'Alternative / Combination'
          : 'Primary Comprehensive',
        targetGap: ms,
        estimatedBoost: 5,
      });
      if (/\b(code\s*8|code\s*10|code\s*14|prdp|driving licen[cs]e)\b/i.test(ms)) {
        addsDriverLicense = true;
      }
      addedCerts.push(ms);
    }
    addedSkills.push(ms);
  }

  // 4. If candidate meets formal qualification AND all listed skills, only suggest focused short training if score < 80
  if (courses.length === 0 && currentScore < 80) {
    const area = vacancy.industry || vacancy.title || 'Applied Practice';
    courses.push({
      title: `${area} Applied Skills Short Course`,
      providerOrBody: 'Accredited SA Institution / SETA',
      courseUrl: resolveSaCourseUrl(null, [], area, 'Short Course'),
      saqaId: null,
      institutionType: 'Accredited Short Course',
      nqfLevel: 'Short Learning Programme',
      duration: '4–8 weeks',
      effortLevel: 1,
      credentialType: 'Short Course',
      recommendationRole: 'Primary Comprehensive',
      targetGap: `Build verified practical depth in ${area}`,
      estimatedBoost: Math.max(3, Math.min(8, 86 - currentScore)),
    });
    if (vacSkills.length > 0) addedSkills.push(...vacSkills.slice(0, 2));
  }

  // Order courses: Primary Comprehensive first, then by credential priority (Degree -> Diploma -> Certificate -> Short Course)
  courses.sort((a, b) => {
    const roleA = a.recommendationRole === 'Primary Comprehensive' ? 1 : 0;
    const roleB = b.recommendationRole === 'Primary Comprehensive' ? 1 : 0;
    if (roleB !== roleA) return roleB - roleA;
    const pDiff = CREDENTIAL_PRIORITY[b.credentialType] - CREDENTIAL_PRIORITY[a.credentialType];
    if (pDiff !== 0) return pDiff;
    return b.estimatedBoost - a.estimatedBoost;
  });
  const topCourses = courses.slice(0, 3);

  const neededCredentials = Array.from(
    new Set(topCourses.map((c) => c.credentialType))
  ).sort((a, b) => CREDENTIAL_PRIORITY[b] - CREDENTIAL_PRIORITY[a]);
  const primaryCredentialType: UpskillCredentialType | null = neededCredentials[0] || null;

  if (topCourses.length === 0) {
    const effortRankScore = Math.round(((base.qualificationsUnclear ? 240 : 40) - currentScore * 0.2) * 10) / 10;
    return {
      currentScore,
      projectedScore: currentScore,
      potentialGain: 0,
      effortLevel: 1,
      effortRankScore,
      effortLabel: 'CV Ready',
      neededCredentials: [],
      primaryCredentialType: null,
      summaryHint: base.qualificationsUnclear
        ? 'Qualifications and requirements are unclear in the source post (inaccurate match). Verify exact criteria on the employer portal.'
        : `Your CV already covers the required qualification and core skills for this role (${currentScore}% fit).`,
      courses: [],
    };
  }

  // 5. Simulate upskilled CV score using the actual matching engine
  const simulatedResume: ResumeData = {
    ...safeResume,
    personalInfo: {
      ...safeResume.personalInfo,
      fullName: safeResume.personalInfo?.fullName || 'Candidate',
      title: safeResume.personalInfo?.title || vacancy.title,
      drivingLicense: addsDriverLicense
        ? reqLicense || 'Code 8 / Valid SA License'
        : safeResume.personalInfo?.drivingLicense,
    },
    education: simulatedDegreeAdded
      ? [
          {
            id: 'upskill-sim-edu',
            institution: 'Accredited Training Provider',
            level: simulatedDegreeAdded.level,
            degree: simulatedDegreeAdded.degree,
            field: simulatedDegreeAdded.field,
            graduationDate: 'Upskill Plan',
          },
          ...(safeResume.education || []),
        ]
      : safeResume.education || [],
    experience:
      addedDomainProject && (safeResume.experience || []).length === 0
        ? [
            {
              id: 'upskill-sim-exp',
              company: 'Accredited Practicum / Workplace Readiness',
              role: vacancy.title,
              startDate: String(new Date().getFullYear() - 1),
              endDate: 'Present',
              isCurrent: true,
              highlights: topCourses.map((c) => c.title),
            },
          ]
        : safeResume.experience || [],
    projects: addedDomainProject
      ? [
          {
            id: 'upskill-sim-proj',
            title: `${vacancy.industry} Practical Portfolio`,
            description: topCourses.map((c) => c.title).join('; '),
            highlights: addedSkills,
            technologies: addedSkills,
          },
          ...(safeResume.projects || []),
        ]
      : safeResume.projects || [],
    skills: {
      technical: Array.from(new Set([...(safeResume.skills?.technical || []), ...addedSkills])),
      tools: safeResume.skills?.tools || [],
      soft: safeResume.skills?.soft || [],
      levels: safeResume.skills?.levels,
    },
    certifications: Array.from(new Set([...(safeResume.certifications || []), ...addedCerts])),
  };

  const simulated = scoreVacancyForResume(simulatedResume, vacancy);
  const rawMinGain = topCourses.reduce((sum, c) => sum + c.estimatedBoost, 0);
  const unblockedCeiling = simulated.isMatch || !implicitCheck.blocked ? 99 : Math.max(currentScore, simulated.score);
  const projectedScore = Math.min(
    unblockedCeiling,
    Math.max(
      currentScore,
      simulated.score,
      topCourses.length > 0 ? Math.min(96, currentScore + Math.min(28, Math.max(4, Math.round(rawMinGain * 0.85)))) : currentScore
    )
  );
  const potentialGain = Math.max(0, projectedScore - currentScore);

  // Reconcile individual course boost pills so they coherently sum to potentialGain
  if (potentialGain > 0 && topCourses.length > 0) {
    const rawTotal = topCourses.reduce((s, c) => s + Math.max(1, c.estimatedBoost), 0);
    let allocated = 0;
    for (let i = 0; i < topCourses.length; i++) {
      if (i === topCourses.length - 1) {
        topCourses[i].estimatedBoost = Math.max(1, potentialGain - allocated);
      } else {
        const share = Math.max(1, Math.round((topCourses[i].estimatedBoost / rawTotal) * potentialGain));
        const clamped = Math.min(share, Math.max(1, potentialGain - allocated - (topCourses.length - 1 - i)));
        topCourses[i].estimatedBoost = clamped;
        allocated += clamped;
      }
    }
  } else {
    topCourses.forEach((c) => {
      c.estimatedBoost = 0;
    });
  }

  const tierGap = Math.max(0, vacReq.minTier - effectiveCandTier);
  const primaryType = primaryCredentialType || 'Short Course';
  let effortLevel: 1 | 2 | 3 | 4 | 5 = getCredentialEffortLevel(primaryType);
  if (primaryType === 'Short Course' && topCourses.length > 1) {
    effortLevel = 2;
  }

  // Lower rank score = EASIER upskill requirement -> placed FIRST in Apply
  const effortRankScore =
    Math.round(
      (effortLevel * 100 +
        tierGap * 45 +
        (implicitCheck.blocked ? 35 : 0) +
        (base.qualificationsUnclear ? 120 : 0) +
        missingSkills.length * 6 +
        (100 - projectedScore) * 0.25 -
        currentScore * 0.2) *
        10
    ) / 10;

  const primaryCourse = topCourses[0];
  const neededPhrase =
    neededCredentials.length > 1
      ? `${neededCredentials.join(' + ')} needed`
      : `${primaryType} needed`;

  const unclearPrefix = base.qualificationsUnclear
    ? 'Source qualifications/requirements unclear (inaccurate match) — recommended accredited SA option: '
    : '';
  const summaryHint =
    potentialGain > 0
      ? `${unclearPrefix}${neededPhrase}: ${primaryCourse.title} at ${primaryCourse.providerOrBody} (${primaryCourse.duration}) to boost fit from ${currentScore}% to ${projectedScore}%.`
      : `${unclearPrefix}${neededPhrase}: ${primaryCourse.title} at ${primaryCourse.providerOrBody} (${primaryCourse.duration}).`;

  return {
    currentScore,
    projectedScore,
    potentialGain,
    effortLevel,
    effortRankScore,
    effortLabel: primaryType,
    neededCredentials,
    primaryCredentialType,
    summaryHint,
    courses: topCourses,
  };
}

export function scoreCandidateForVacancy(candidate: CandidateCard, vacancy: JobVacancy): MatchBreakdown {
  const full = candidate.fullCv;
  const mergedResume: ResumeData = {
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

  return scoreVacancyForResume(mergedResume, vacancy);
}


// =========================================================================
// HYBRID 5-FACTOR SCORING ENGINE (50% Required / 15% Nice-to-Have /
// 15% Experience / 10% Title / 10% Location) + CV COMPLETENESS METER
// =========================================================================

const SKILL_SYNONYM_GROUPS: string[][] = [
  ['javascript', 'js', 'ecmascript', 'es6'],
  ['typescript', 'ts'],
  ['react', 'reactjs', 'react.js'],
  ['next.js', 'nextjs', 'next'],
  ['node.js', 'nodejs', 'node'],
  ['express', 'expressjs', 'express.js'],
  ['microsoft excel', 'ms excel', 'excel', 'spreadsheets', 'vlookup', 'pivot tables'],
  ['microsoft word', 'ms word', 'word'],
  ['microsoft powerpoint', 'ms powerpoint', 'powerpoint'],
  ['microsoft office', 'ms office', 'office suite', 'ms office suite'],
  ['power bi', 'powerbi', 'microsoft power bi'],
  ['point of sale', 'pos', 'till operations', 'cash handling'],
  ['sage', 'sage pastel', 'pastel', 'sage one', 'sage evolution', 'sage 50'],
  ['sap', 'sap erp', 'sap s/4hana'],
  ['sql', 'postgresql', 'postgres', 'mysql', 'mssql', 't-sql', 'sqlite'],
  ['c#', 'csharp', '.net', 'dotnet', 'asp.net'],
  ['aws', 'amazon web services'],
  ['gcp', 'google cloud', 'google cloud platform'],
  ['azure', 'microsoft azure'],
  ['customer service', 'client service', 'customer care', 'client relations'],
  ['bookkeeping', 'accounts payable', 'accounts receivable', 'bank reconciliations', 'reconciliations'],
  ['sheq', 'ohs', 'occupational health and safety', 'health and safety', 'samtrac', 'hira'],
  ['project management', 'pmp', 'prince2', 'agile'],
  ['crm', 'salesforce', 'hubspot', 'zoho crm'],
  ['code 8', 'code b', 'code eb', 'drivers licence', 'driving licence', 'driving license'],
  ['code 10', 'code c1', 'code c'],
  ['code 14', 'code ec', 'prdp', 'pdp'],
  ['python', 'py'],
  ['tailwind', 'tailwindcss', 'tailwind css'],
  ['graphql', 'gql'],
  ['docker', 'containers', 'kubernetes', 'k8s'],
  ['git', 'github', 'gitlab', 'version control'],
];

const SKILL_SYNONYM_LOOKUP = new Map<string, string[]>();
for (const group of SKILL_SYNONYM_GROUPS) {
  for (const term of group) {
    SKILL_SYNONYM_LOOKUP.set(term, group);
  }
}

export function normalizeSkillToken(skill: string): string {
  return String(skill || '')
    .toLowerCase()
    .replace(/[^\w\s+#./-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function skillMatchesCandidateCorpus(
  targetSkill: string,
  candidateEntries: string[],
  candidateCorpusLower: string
): boolean {
  const norm = normalizeSkillToken(targetSkill);
  if (!norm) return false;
  const variants = SKILL_SYNONYM_LOOKUP.get(norm) || [norm];
  for (const variant of variants) {
    if (candidateEntries.some((entry) => {
      const e = normalizeSkillToken(entry);
      return e === variant || (variant.length >= 3 && (e.includes(variant) || variant.includes(e)));
    })) {
      return true;
    }
    if (variant.length >= 3) {
      const escaped = variant.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`(?:^|\\b|\\s)${escaped}(?:$|\\b|\\s)`, 'i');
      if (regex.test(candidateCorpusLower)) {
        return true;
      }
    }
  }
  return matchPhraseInCorpus(targetSkill, candidateCorpusLower, candidateEntries);
}

export function hasAnyMatchingSignals(resume: ResumeData | undefined | null): boolean {
  if (!resume) return false;
  const hasSkills =
    (resume.skills?.technical?.length || 0) > 0 ||
    (resume.skills?.tools?.length || 0) > 0 ||
    (resume.skills?.soft?.length || 0) > 0;
  const hasCerts =
    (resume.certifications?.length || 0) > 0 ||
    (resume.certificationsTools?.length || 0) > 0 ||
    (resume.certificationsWorkplace?.length || 0) > 0 ||
    (resume.certificationsGeneral?.length || 0) > 0;

  return Boolean(
    resume.personalInfo?.title?.trim() ||
      resume.summary?.trim() ||
      (resume.experience?.length || 0) > 0 ||
      (resume.education?.length || 0) > 0 ||
      hasSkills ||
      hasCerts
  );
}

export function computeHybridMatchBreakdown(
  resume: ResumeData | undefined,
  vacancy: JobVacancy
): HybridMatchBreakdown {
  if (!resume || !hasAnyMatchingSignals(resume)) {
    const reqList = Array.from(
      new Set((vacancy.requiredSkills?.length ? vacancy.requiredSkills : vacancy.skills) || [])
    ).filter(Boolean);
    const niceList = Array.from(new Set(vacancy.niceToHaveSkills || [])).filter(Boolean);
    return {
      hybridScore: 0,
      requiredSkillsScore: 0,
      niceToHaveSkillsScore: 0,
      experienceScore: 0,
      titleScore: 0,
      locationScore: 0,
      matchedRequiredSkills: [],
      missingRequiredSkills: reqList,
      matchedNiceToHaveSkills: [],
      missingNiceToHaveSkills: niceList,
      experienceMatchNote: 'Add work experience in Build CV to score seniority alignment.',
      locationMatchNote: 'Add your city in Build CV to score location fit.',
      titleMatchNote: 'Add a professional title in Build CV to score title similarity.',
      improvementTip: 'Add your skills or work experience in Build CV to unlock personalised match scores.',
    };
  }

  const candSignals = extractCompleteCvSignals(resume);
  const candParams = extractCandidateMatchParameters(resume);
  const candProfile = getEffectiveDeducedCandidateProfile(resume);
  const idealProfile = extractIdealCandidateProfileFromVacancy(vacancy);

  const explicitEntries = Array.from(
    new Set([
      ...(resume.skills?.technical || []),
      ...(resume.skills?.tools || []),
      ...(resume.aptitudes || []),
      ...(resume.skills?.soft || []),
      ...(resume.certifications || []),
      ...(resume.certificationsTools || []),
      ...(resume.certificationsWorkplace || []),
      ...(resume.certificationsGeneral || []),
      ...(resume.projects || []).flatMap((p) => p.technologies || []),
      ...(candProfile.skillsRequired || []),
      ...(candProfile.aptitudes || []),
      ...(candProfile.domainCompetencies || []),
      ...(candProfile.certificationsAndTraining || []),
      ...(candProfile.professionalRegistrations || []),
      ...(candProfile.licenseRequired ? [candProfile.licenseRequired] : []),
      ...(resume.personalInfo?.drivingLicense ? [resume.personalInfo.drivingLicense] : []),
    ])
  )
    .map((s) => s.trim())
    .filter(Boolean);

  const candidateCorpusLower = normalizePhrase(
    [
      explicitEntries.join(' '),
      candProfile.fullJobTitle || '',
      (candProfile.alternativePhrasings || []).join(' '),
      candProfile.specialization || '',
      resume.personalInfo?.title || '',
      resume.summary || '',
      (resume.experience || []).map((e) => `${e.role || ''} ${e.company || ''} ${(e.highlights || []).join(' ')}`).join(' '),
      (candProfile.academic || [])
        .filter((a) => a.status === 'completed')
        .map((a) => `${a.qualification_name} ${a.field || ''}`)
        .join(' '),
      candSignals.allEvidenceCorpusLower,
    ].join(' ')
  );

  // 1. Required Skills (50%)
  const explicitRequired = (vacancy.requiredSkills && vacancy.requiredSkills.length > 0
    ? vacancy.requiredSkills
    : vacancy.skills || []
  ).filter(Boolean);
  const requiredPool = Array.from(
    new Set([
      ...explicitRequired,
      ...idealProfile.skillsRequired,
      ...idealProfile.professionalRegistrations,
    ])
  ).filter(Boolean);

  const matchedRequiredSkills: string[] = [];
  const missingRequiredSkills: string[] = [];
  let proficiencyBonusWeight = 0;

  for (const reqSkill of requiredPool) {
    if (skillMatchesCandidateCorpus(reqSkill, explicitEntries, candidateCorpusLower)) {
      matchedRequiredSkills.push(reqSkill);
      const normKey = Object.keys(resume.skills?.levels || {}).find(
        (k) => normalizeSkillToken(k) === normalizeSkillToken(reqSkill)
      );
      const lvl = normKey ? resume.skills?.levels?.[normKey] : undefined;
      const yrs = normKey ? resume.skills?.years?.[normKey] : undefined;
      if ((typeof lvl === 'number' && lvl >= 75) || (typeof yrs === 'number' && yrs >= 2)) {
        proficiencyBonusWeight += 0.08;
      }
    } else {
      missingRequiredSkills.push(reqSkill);
    }
  }

  let requiredSkillsScore = 45;
  if (requiredPool.length > 0) {
    const rawRatio = matchedRequiredSkills.length / requiredPool.length;
    requiredSkillsScore = Math.min(
      100,
      Math.round((rawRatio + Math.min(0.12, proficiencyBonusWeight / Math.max(1, requiredPool.length))) * 100)
    );
  } else {
    requiredSkillsScore = explicitEntries.length >= 3 ? 65 : 45;
  }

  // 2. Nice-to-Have Skills (15%)
  const reqNormSet = new Set(requiredPool.map((s) => normalizeSkillToken(s)));
  const inferredNiceFromReqs = (vacancy.requirements || [])
    .filter((r) => /\b(advantageous|preferred|bonus|nice to have|plus|desirable)\b/i.test(r))
    .slice(0, 3);
  const rawNicePool =
    vacancy.niceToHaveSkills && vacancy.niceToHaveSkills.length > 0
      ? vacancy.niceToHaveSkills
      : [
          ...inferredNiceFromReqs,
          ...idealProfile.domainCompetencies.slice(0, 4),
          ...idealProfile.certificationsAndTraining.slice(0, 3),
        ];
  const nicePool = Array.from(new Set(rawNicePool))
    .filter((s) => s && !reqNormSet.has(normalizeSkillToken(s)))
    .slice(0, 8);

  const matchedNiceToHaveSkills: string[] = [];
  const missingNiceToHaveSkills: string[] = [];
  for (const niceSkill of nicePool) {
    if (skillMatchesCandidateCorpus(niceSkill, explicitEntries, candidateCorpusLower)) {
      matchedNiceToHaveSkills.push(niceSkill);
    } else {
      missingNiceToHaveSkills.push(niceSkill);
    }
  }

  const niceToHaveSkillsScore =
    nicePool.length > 0
      ? Math.round((matchedNiceToHaveSkills.length / nicePool.length) * 100)
      : requiredSkillsScore >= 70
      ? 90
      : Math.max(40, requiredSkillsScore);

  // 3. Experience / Seniority Alignment (15%)
  const candidateYears =
    (typeof candProfile.experienceYears === 'number' && candProfile.experienceYears > 0
      ? candProfile.experienceYears
      : candParams.workExperience.totalYears) || inferResumeYears(resume);
  const reqYears = Math.max(
    idealProfile.minYears || 0,
    parseRequiredYears(
      `${vacancy.experienceRequired || ''} ${idealProfile.experienceLevel} ${vacancy.jobLevel || ''} ${vacancy.title || ''}`
    )
  );

  const expContentTokens = Array.from(
    new Set(
      tokenizeKeywords(
        (resume.experience || [])
          .map((e) => `${e.role || ''} ${e.company || ''} ${(e.highlights || []).join(' ')}`)
          .join(' ')
      )
    )
  );
  const vacExpContentTargets = tokenizeKeywords(
    [
      vacancy.title || '',
      ...(vacancy.responsibilities || []),
      ...(vacancy.requirements || []),
    ].join(' ')
  );
  const expContentHits =
    vacExpContentTargets.length > 0 && expContentTokens.length > 0
      ? vacExpContentTargets.filter((vt) =>
          expContentTokens.some((ct) => ct === vt || ct.includes(vt) || vt.includes(ct))
        ).length
      : 0;
  const expContentRatio =
    vacExpContentTargets.length > 0 ? Math.min(1, expContentHits / Math.min(8, vacExpContentTargets.length)) : 0;

  let experienceScore = 60;
  let experienceMatchNote = '';
  if (reqYears <= 0) {
    experienceScore = candidateYears >= 1 || (resume.experience?.length || 0) > 0 ? 100 : 80;
    experienceMatchNote =
      candidateYears > 0
        ? `${candidateYears} yrs experience fits entry / open level`
        : 'Entry-level role · no minimum years barrier';
  } else if (candidateYears >= reqYears) {
    const yearsPart = 80;
    const relevanceBonus = expContentHits > 0 ? Math.round(expContentRatio * 20) : 20;
    experienceScore = Math.min(100, yearsPart + relevanceBonus);
    experienceMatchNote =
      expContentHits > 0
        ? `${candidateYears} yrs meets ${reqYears}+ yrs required · relevant experience verified`
        : `${candidateYears} yrs meets ${reqYears}+ yrs required`;
  } else if (candidateYears >= Math.max(0, reqYears - 1)) {
    experienceScore = Math.min(90, 70 + Math.round(expContentRatio * 15));
    experienceMatchNote = `${candidateYears} yrs vs ${reqYears}+ yrs required (1 yr gap)`;
  } else if (candidateYears > 0) {
    const baseExp = Math.round((candidateYears / reqYears) * 75);
    experienceScore = Math.max(30, Math.min(85, baseExp + Math.round(expContentRatio * 15)));
    const gapYrs = Math.max(1, reqYears - candidateYears);
    experienceMatchNote = `${candidateYears} yrs vs ${reqYears}+ yrs required (${gapYrs} yr gap)`;
  } else {
    experienceScore = expContentHits >= 2 ? 40 : 25;
    experienceMatchNote = `Requires ${reqYears}+ yrs experience (add experience or total years)`;
  }

  // 4. Title Similarity (10%) — compares Candidate fullJobTitle & alternativePhrasings vs Ideal Candidate
  const vacTitles = Array.from(
    new Set([
      idealProfile.fullJobTitle,
      idealProfile.actualFunctionalRole,
      ...idealProfile.alternativePhrasings,
      vacancy.actualFunctionalRole || '',
      vacancy.title || '',
    ].filter(Boolean))
  );
  const candTitles = Array.from(
    new Set([
      candProfile.fullJobTitle || '',
      candProfile.actualFunctionalRole || '',
      ...(candProfile.alternativePhrasings || []),
      resume.personalInfo?.title || '',
      ...(resume.experience || []).map((e) => e.role || ''),
    ].filter(Boolean))
  );

  let titleScore = 25;
  let titleMatchNote = 'Add a professional title or past role to boost title alignment';
  if (candTitles.length > 0 && vacTitles.length > 0) {
    const exactMatch = vacTitles.some((vt) =>
      candTitles.some((ct) => {
        const vn = normalizePhrase(vt);
        const cn = normalizePhrase(ct);
        return vn && cn && (vn === cn || vn.includes(cn) || cn.includes(vn));
      })
    );
    if (exactMatch) {
      titleScore = 100;
      titleMatchNote = `Strong role alignment with "${vacancy.title}"`;
    } else {
      const vtTokens = tokenizeKeywords(vacTitles.join(' '));
      const ctTokens = tokenizeKeywords(candTitles.join(' '));
      const overlap = vtTokens.filter((t) => ctTokens.some((c) => c === t || c.includes(t) || t.includes(c)));
      if (vtTokens.length > 0 && overlap.length > 0) {
        titleScore = Math.min(92, Math.max(55, Math.round((overlap.length / vtTokens.length) * 100)));
        titleMatchNote = `Related title keywords (${overlap.slice(0, 3).join(', ')})`;
      } else {
        const vacDomains = detectDomains(vacTitles.join(' '));
        const candDomains = new Set(detectDomains(candTitles.join(' ')));
        if (vacDomains.some((d) => candDomains.has(d))) {
          titleScore = 55;
          titleMatchNote = 'Same career domain as target/past roles';
        } else {
          titleScore = 25;
          titleMatchNote = 'Different role title from current CV titles';
        }
      }
    }
  }

  // 5. Location Match (10%)
  const candLocTokens = Array.from(
    new Set([
      candProfile.city || '',
      candProfile.province || '',
      resume.personalInfo?.city || '',
      resume.personalInfo?.suburb || '',
      resume.personalInfo?.location || '',
    ].filter(Boolean))
  );
  const vacCity = (idealProfile.city || vacancy.city || '').toLowerCase();
  const vacProv = (idealProfile.province || vacancy.province || '').toLowerCase();
  const vacWork = idealProfile.workType || vacancy.workType || 'On-site';

  let locationScore = 65;
  let locationMatchNote = 'Add your city in Contact Info to verify proximity';

  const wantsAnywhere = candLocTokens.some((l) =>
    /\b(any|anywhere|national|south africa|all provinces|remote)\b/i.test(l)
  );
  const cityHit =
    vacCity &&
    candLocTokens.some((l) => {
      const nl = l.toLowerCase();
      return nl.includes(vacCity) || vacCity.includes(nl);
    });
  const provHit =
    vacProv &&
    candLocTokens.some((l) => {
      const nl = l.toLowerCase();
      return nl.includes(vacProv) || vacProv.includes(nl);
    });

  if (vacWork === 'Remote') {
    locationScore = 100;
    locationMatchNote = 'Remote role — accessible from anywhere in South Africa';
  } else if (cityHit) {
    locationScore = 100;
    locationMatchNote = `Exact city match in ${vacancy.city} (${vacWork})`;
  } else if (wantsAnywhere || provHit) {
    locationScore = 80;
    locationMatchNote = wantsAnywhere
      ? `Open to relocation (${vacancy.city || vacancy.province})`
      : `Same province (${vacancy.province})`;
  } else if (candLocTokens.length > 0) {
    locationScore = 40;
    locationMatchNote = `Role in ${[vacancy.city, vacancy.province].filter(Boolean).join(', ')} (${vacWork})`;
  }

  const hybridScore = Math.max(
    0,
    Math.min(
      100,
      Math.round(
        requiredSkillsScore * 0.5 +
          niceToHaveSkillsScore * 0.15 +
          experienceScore * 0.15 +
          titleScore * 0.1 +
          locationScore * 0.1
      )
    )
  );

  // Actionable Improvement Tip
  let improvementTip = 'Strong alignment across required skills, experience, and location.';
  if (hybridScore < 75) {
    if (missingRequiredSkills.length > 0) {
      const gapSample = missingRequiredSkills.slice(0, 3).join(', ');
      improvementTip =
        reqYears > candidateYears
          ? `Add missing skills (${gapSample}) and highlight ${reqYears - candidateYears}+ yr relevant projects to reach 75%+.`
          : `You're missing: ${gapSample} — add matching skills or project experience to boost your match to 75%+.`;
    } else if (reqYears > candidateYears) {
      const yrsDelta = Math.max(1, reqYears - candidateYears);
      improvementTip = `Add ${yrsDelta} more year${yrsDelta > 1 ? 's' : ''} of experience or highlight relevant projects to reach 75%+.`;
    } else if (titleScore < 70) {
      improvementTip = `Add "${vacancy.title}" or a closely related role to your Professional Title or Experience to boost title similarity.`;
    } else if (missingNiceToHaveSkills.length > 0) {
      improvementTip = `Adding nice-to-have skills (${missingNiceToHaveSkills.slice(0, 2).join(', ')}) will lift your score further.`;
    }
  } else if (missingRequiredSkills.length > 0) {
    improvementTip = `Good match — consider adding ${missingRequiredSkills.slice(0, 2).join(', ')} if you have practical experience.`;
  }

  return {
    hybridScore,
    requiredSkillsScore,
    niceToHaveSkillsScore,
    experienceScore,
    titleScore,
    locationScore,
    matchedRequiredSkills,
    missingRequiredSkills,
    matchedNiceToHaveSkills,
    missingNiceToHaveSkills,
    experienceMatchNote,
    locationMatchNote,
    titleMatchNote,
    improvementTip,
  };
}

export interface CvCompletenessBonusItem {
  id: string;
  label: string;
  points: number;
  step: number;
}

export interface CvCompletenessResult {
  score: number;
  mandatoryCompleted: number;
  mandatoryTotal: number;
  bonusPoints: number;
  maxBonusPoints: number;
  earnedBonuses: CvCompletenessBonusItem[];
  availableBonuses: CvCompletenessBonusItem[];
  completedChecks: string[];
  missingChecks: Array<{ id: string; label: string; step: number; weight: number }>;
  nextTip: string;
}

export function computeCvCompleteness(resume: ResumeData | undefined | null): CvCompletenessResult {
  if (!resume) {
    return {
      score: 0,
      mandatoryCompleted: 0,
      mandatoryTotal: 5,
      bonusPoints: 0,
      maxBonusPoints: 100,
      earnedBonuses: [],
      availableBonuses: [],
      completedChecks: [],
      missingChecks: [
        { id: 'firstName', label: 'First Name', step: 1, weight: 20 },
        { id: 'surname', label: 'Surname', step: 1, weight: 20 },
        { id: 'email', label: 'Email Address', step: 2, weight: 20 },
        { id: 'phone', label: 'Phone Number', step: 2, weight: 20 },
        { id: 'summary', label: 'Career Summary', step: 6, weight: 20 },
      ],
      nextTip: 'Add your First Name and Surname in Step 1: Personal Details.',
    };
  }

  const pInfo = resume.personalInfo || ({} as ResumeData['personalInfo']);
  const { firstName, surname } = splitEditableNames(pInfo.fullName);
  const edus = Array.isArray(resume.education) ? resume.education : [];
  const exps = Array.isArray(resume.experience) ? resume.experience : [];
  const refs = Array.isArray(resume.characterReferences) ? resume.characterReferences : [];

  const mandatoryChecks: Array<{ id: string; label: string; step: number; done: boolean; tip: string }> = [
    {
      id: 'firstName',
      label: 'First Name',
      step: 1,
      done: Boolean(firstName.trim()),
      tip: 'Add your First Name in Step 1: Personal Details.',
    },
    {
      id: 'surname',
      label: 'Surname',
      step: 1,
      done: Boolean(surname.trim()),
      tip: 'Add your Surname in Step 1: Personal Details.',
    },
    {
      id: 'email',
      label: 'Email Address',
      step: 2,
      done: Boolean((pInfo.email || '').trim()),
      tip: 'Add your Email Address in Step 2: Contact Information.',
    },
    {
      id: 'phone',
      label: 'Phone Number',
      step: 2,
      done: Boolean((pInfo.phone || '').trim()),
      tip: 'Add your Phone Number in Step 2: Contact Information.',
    },
  ];

  edus.forEach((edu, i) => {
    mandatoryChecks.push({
      id: `edu-${i}-institution`,
      label: `Qualification #${i + 1} Institution`,
      step: 3,
      done: Boolean((edu?.institution || '').trim()),
      tip: `Enter the institution for Qualification #${i + 1} in Step 3: Education.`,
    });
    mandatoryChecks.push({
      id: `edu-${i}-degree`,
      label: `Qualification #${i + 1} Grade / Course / Qualification`,
      step: 3,
      done: Boolean((edu?.degree || edu?.course || edu?.qualificationLevel || edu?.highestLevelObtained || '').trim()),
      tip: `Enter the grade, course, or qualification for Qualification #${i + 1} in Step 3: Education.`,
    });
  });

  exps.forEach((exp, i) => {
    mandatoryChecks.push({
      id: `exp-${i}-company`,
      label: `Role #${i + 1} Company Name`,
      step: 4,
      done: Boolean((exp?.company || '').trim()),
      tip: `Enter the company name for Role #${i + 1} in Step 4: Work Experience.`,
    });
    mandatoryChecks.push({
      id: `exp-${i}-role`,
      label: `Role #${i + 1} Job Title`,
      step: 4,
      done: Boolean((exp?.role || '').trim()),
      tip: `Enter the job title for Role #${i + 1} in Step 4: Work Experience.`,
    });
    mandatoryChecks.push({
      id: `exp-${i}-endDate`,
      label: `Role #${i + 1} End Date`,
      step: 4,
      done: Boolean(exp?.isCurrent || isPresentPeriodMarker(exp?.endDate) || (exp?.endDate || '').trim()),
      tip: `Enter the end date (or mark Present) for Role #${i + 1} in Step 4: Work Experience.`,
    });
  });

  refs.forEach((refItem, i) => {
    mandatoryChecks.push({
      id: `ref-${i}-name`,
      label: `Reference #${i + 1} Name`,
      step: 6,
      done: Boolean((refItem?.name || '').trim()),
      tip: `Enter the name for Reference #${i + 1} in Step 6: References & Summary.`,
    });
    mandatoryChecks.push({
      id: `ref-${i}-role`,
      label: `Reference #${i + 1} Relationship`,
      step: 6,
      done: Boolean((refItem?.relationship || '').trim()),
      tip: `Enter the relationship for Reference #${i + 1} in Step 6: References & Summary.`,
    });
    mandatoryChecks.push({
      id: `ref-${i}-contact`,
      label: `Reference #${i + 1} Phone or Email`,
      step: 6,
      done: Boolean((refItem?.phoneOrEmail || '').trim()),
      tip: `Enter the phone number for Reference #${i + 1} in Step 6: References & Summary.`,
    });
  });

  mandatoryChecks.push({
    id: 'summary',
    label: 'Career Summary',
    step: 6,
    done: Boolean((resume.summary || '').trim()),
    tip: 'Generate or write your Career Summary in Step 6: References & Summary.',
  });

  const mandatoryTotal = mandatoryChecks.length;
  const mandatoryCompleted = mandatoryChecks.filter((c) => c.done).length;
  const perCheckWeight = mandatoryTotal > 0 ? Math.round(100 / mandatoryTotal) : 100;
  const score =
    mandatoryTotal > 0 && mandatoryCompleted === mandatoryTotal
      ? 100
      : Math.min(99, Math.round((mandatoryCompleted / Math.max(1, mandatoryTotal)) * 100));

  const totalCerts = (resume.certifications?.length || 0) + (resume.certificationsGeneral?.length || 0);
  const totalRegs = resume.professionalRegistrations?.length || 0;
  const totalTools =
    (resume.certificationsTools?.length || 0) +
    (resume.certificationsWorkplace?.length || 0) +
    (resume.skills?.tools?.length || 0);
  const totalAptitudes =
    (resume.aptitudes?.length || 0) +
    (resume.skills?.soft?.length || 0) +
    (resume.skills?.technical?.length || 0);

  const bonusDefinitions: Array<CvCompletenessBonusItem & { done: boolean }> = [
    {
      id: 'location',
      label: 'City / Address',
      points: 5,
      step: 2,
      done: Boolean(
        (pInfo.city || '').trim() ||
          (pInfo.location || '').trim() ||
          (pInfo.streetAddress || '').trim() ||
          (pInfo.suburb || '').trim()
      ),
    },
    {
      id: 'personalExtras',
      label: 'SA ID / Driving Licence',
      points: 5,
      step: 1,
      done: Boolean(
        (pInfo.idNumber || '').trim() ||
          (pInfo.drivingLicense && !/^none/i.test(pInfo.drivingLicense.trim()))
      ),
    },
    {
      id: 'languages',
      label: 'Languages Spoken',
      points: 5,
      step: 1,
      done: (resume.languages?.length || 0) > 0,
    },
    {
      id: 'education',
      label: 'Education',
      points: 15,
      step: 3,
      done: edus.some((e) =>
        Boolean(
          (e?.institution || '').trim() &&
            (e?.degree || e?.course || e?.qualificationLevel || e?.highestLevelObtained || '').trim()
        )
      ),
    },
    {
      id: 'title',
      label: 'Professional Title',
      points: 5,
      step: 4,
      done: Boolean((pInfo.title || '').trim()),
    },
    {
      id: 'experience',
      label: 'Work Experience',
      points: 15,
      step: 4,
      done: exps.some((e) => Boolean((e?.company || '').trim() && (e?.role || '').trim())),
    },
    {
      id: 'achievements',
      label: 'Achievements, Responsibilities or Duties',
      points: 5,
      step: 4,
      done: exps.some(
        (e) => Array.isArray(e?.highlights) && e.highlights.some((h) => String(h || '').trim().length > 0)
      ),
    },
    {
      id: 'certifications',
      label: 'Certifications',
      points: 10,
      step: 5,
      done: totalCerts > 0,
    },
    {
      id: 'registrations',
      label: 'Professional Registrations',
      points: 10,
      step: 5,
      done: totalRegs > 0,
    },
    {
      id: 'workplaceTools',
      label: 'Workplace Tools',
      points: 10,
      step: 5,
      done: totalTools > 0,
    },
    {
      id: 'aptitudes',
      label: 'Aptitudes',
      points: 10,
      step: 5,
      done: totalAptitudes > 0,
    },
    {
      id: 'references',
      label: 'References',
      points: 5,
      step: 6,
      done: refs.some((r) =>
        Boolean((r?.name || '').trim() && (r?.relationship || '').trim() && (r?.phoneOrEmail || '').trim())
      ),
    },
  ];

  const earnedBonuses: CvCompletenessBonusItem[] = bonusDefinitions
    .filter((b) => b.done)
    .map(({ id, label, points, step }) => ({ id, label, points, step }));
  const availableBonuses: CvCompletenessBonusItem[] = bonusDefinitions
    .filter((b) => !b.done)
    .map(({ id, label, points, step }) => ({ id, label, points, step }));
  const bonusPoints = earnedBonuses.reduce((acc, b) => acc + b.points, 0);
  const maxBonusPoints = bonusDefinitions.reduce((acc, b) => acc + b.points, 0);

  const completedChecks = mandatoryChecks.filter((c) => c.done).map((c) => c.label);
  const missingChecks = mandatoryChecks
    .filter((c) => !c.done)
    .map(({ id, label, step }) => ({ id, label, step, weight: perCheckWeight }));
  const firstMissing = mandatoryChecks.find((c) => !c.done);

  let nextTip: string;
  if (firstMissing) {
    nextTip = firstMissing.tip;
  } else if (availableBonuses.length > 0) {
    nextTip = `Mandatory fields complete! Add ${availableBonuses[0].label} for +${availableBonuses[0].points} bonus pts.`;
  } else {
    nextTip = `Mandatory fields complete with all ${bonusPoints} bonus pts earned!`;
  }

  return {
    score,
    mandatoryCompleted,
    mandatoryTotal,
    bonusPoints,
    maxBonusPoints,
    earnedBonuses,
    availableBonuses,
    completedChecks,
    missingChecks,
    nextTip,
  };
}

