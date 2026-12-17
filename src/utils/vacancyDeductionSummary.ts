import type { JobVacancy, VacancyStructuredSections } from '../types/vacancy';
import { extractVacancyStructuredSections } from './qualificationHierarchy';

const VAGUE_MIN_QUAL_UI_RE =
  /^(?:unclear|not\s+specified|relevant\s+qualification|matric\s*\/\s*relevant\s+qualification|see\s+deduced\s+requirements|see\s+official|see\s+posting|requirements\s+specified\s+below|n\/a|none|diploma|degree|.*multi[- ]?sector.*)$/i;

const GENERIC_NON_SKILL_UI_RE =
  /^(?:gauteng|western cape|kwazulu-natal|eastern cape|limpopo|mpumalanga|free state|north west|northern cape|south africa|public service & government|tech & telecoms|banking & finance|retail & hospitality|multi[- ]?sector|general|employer|department|institution|directorate|hospital|province|centre|center|public administration|public service)$/i;

export function formatClosingDateLabel(closingDate?: string): string {
  if (!closingDate) return 'Open';
  const parsed = new Date(`${closingDate.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return closingDate;
  const formatted = parsed.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const now = new Date();
  const todayMid = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const targetMid = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate()).getTime();
  const diffDays = Math.round((targetMid - todayMid) / 86400000);
  if (diffDays < 0) return `${formatted} (Closed)`;
  if (diffDays === 0) return `${formatted} (Urgent: Closes Today)`;
  if (diffDays <= 3) return `${formatted} (Urgent)`;
  return formatted;
}

export function sanitizeVacancyText(raw?: string): string {
  if (!raw) return '';
  let text = String(raw);
  for (let pass = 0; pass < 2; pass++) {
    const decoded = text
      .replace(/&#(\d+);/g, (_m, dec) => {
        const code = parseInt(dec, 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : '';
      })
      .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
        const code = parseInt(hex, 16);
        return Number.isFinite(code) ? String.fromCodePoint(code) : '';
      })
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&apos;|&rsquo;|&lsquo;/gi, "'")
      .replace(/&ldquo;|&rdquo;/gi, '"')
      .replace(/&ndash;|&mdash;/gi, '–')
      .replace(/&hellip;/gi, '...')
      .replace(/&bull;|&middot;/gi, '•');
    if (decoded === text) break;
    text = decoded;
  }
  return text
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<img[^>]*>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(p|div|li|h1|h2|h3|h4|h5|h6|tr|section|article)>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const BOARD_ATTRIBUTION_WORDS = [
  'PNet',
  'Careers24',
  'CareerJunction',
  'Indeed South Africa',
  'Indeed',
  'LinkedIn Jobs',
  'LinkedIn',
  'SA Youth',
  'JOBJACK',
  'Job Mail',
  'DPSA Vacancy Circular',
  'DPSA',
  'Executive Placements',
  'Harambee',
  'Gumtree Jobs',
  'Gumtree',
  'Adzuna',
  'OfferZen',
  'Jooble',
  'CareerJet',
  'Company Vacancy',
  'spana',
];

export function cleanVacancyTitle(rawTitle?: string, company?: string, sourceName?: string): string {
  let cleaned = sanitizeVacancyText(rawTitle);
  if (!cleaned) return '';

  const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const termsToStrip = [
    ...(company && company.trim().length > 2 ? [company.trim()] : []),
    ...(sourceName && sourceName.trim().length > 2 ? [sourceName.trim()] : []),
    ...BOARD_ATTRIBUTION_WORDS,
  ];

  for (const term of termsToStrip) {
    const cleanTerm = term.replace(/\s+via\s+.+$/i, '').trim();
    if (!cleanTerm || cleanTerm.length < 2) continue;
    const escaped = escapeRe(cleanTerm);
    cleaned = cleaned
      .replace(new RegExp(`\\s*(?:[-–—|•@]|\\bat\\b|\\bvia\\b|\\bon\\b|\\bwith\\b)\\s*${escaped}\\b.*$`, 'i'), '')
      .replace(new RegExp(`^\\s*${escaped}\\s*(?:[-–—:|•])\\s*`, 'i'), '')
      .replace(new RegExp(`\\s*\\(${escaped}\\)\\s*`, 'gi'), ' ')
      .replace(new RegExp(`\\s*\\[${escaped}\\]\\s*`, 'gi'), ' ');
  }

  return (
    cleaned
      .replace(/\b(GRADE|LEVEL|TIER|CODE|POST|CLASS)(\d+)\b/gi, '$1 $2')
      .replace(/(\d)(?!(?:st|nd|rd|th)\b)([A-Za-z]{3,})/g, '$1 $2')
      .replace(/\s*(?:-|–|—|\|)\s*(?:via|at)\s+[A-Z0-9][A-Za-z0-9\s&.'/-]{2,}$/i, '')
      .replace(/\s+\bat\s+[A-Z][A-Za-z0-9&.'\s-]{2,}$/, '')
      .replace(/\s+/g, ' ')
      .replace(/^[-–—:|•\s]+|[-–—:|•\s]+$/g, '')
      .trim() || sanitizeVacancyText(rawTitle)
  );
}

export function cleanPlainVacancySnippet(raw?: string): string {
  return sanitizeVacancyText(raw);
}

export function normalizeConciseSummaryToken(raw: string): string {
  const clean = sanitizeVacancyText(raw)
    .replace(/\(\d{4,6}\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean || clean.length < 2) return '';
  if (GENERIC_NON_SKILL_UI_RE.test(clean)) return '';
  if (clean.length <= 40) return clean;
  return `${clean.slice(0, 37).trim()}...`;
}

export interface VacancyDeductionCardSummary {
  minimumQualification: string;
  nqfLevel: string;
  isLlmDeduced: boolean;
  hasStoredBundle: boolean;
  skills: string[];
  gates: string[];
  structuredSections: VacancyStructuredSections;
}

export function buildVacancyDeductionSummary(item: {
  title?: string;
  jobTitle?: string;
  company?: string;
  companyName?: string;
  minimumQualification?: string;
  educationRequired?: string;
  eligibility?: string;
  experienceRequired?: string;
  licenseRequired?: string;
  originalText?: string;
  description?: string;
  requirements?: string[];
  requiredQualifications?: string[];
  responsibilities?: string[];
  duties?: string[];
  qualificationsUnclear?: boolean;
  skills?: string[];
  requiredSkills?: string[];
  preferredSkills?: string[];
  niceToHaveSkills?: string[];
  aptitudes?: string[];
  extractedParameters?: JobVacancy['extractedParameters'];
  deducedRequirements?: JobVacancy['deducedRequirements'];
  structuredSections?: VacancyStructuredSections;
}): VacancyDeductionCardSummary {
  const rawBundle = item.deducedRequirements;
  const bundle =
    rawBundle && rawBundle.deductionSource !== 'llm' ? rawBundle : undefined;
  const primaryAcademic =
    bundle?.academic?.find((a) => a.priority === 'Essential') || bundle?.academic?.[0];

  const minQualCandidates = [
    bundle?.minimumQualification,
    item.minimumQualification,
    primaryAcademic?.concise_label,
    primaryAcademic?.qualification_name,
    item.educationRequired,
    item.eligibility,
  ]
    .map((s) => cleanPlainVacancySnippet(String(s || '')))
    .filter((s) => Boolean(s) && !VAGUE_MIN_QUAL_UI_RE.test(s));

  const minimumQualification =
    minQualCandidates[0] ||
    (item.qualificationsUnclear ? 'Qualification unclear in posting' : 'Not explicitly stated');

  const nqfLevel = String(
    primaryAcademic?.nqf_level || bundle?.guidedSteps?.step3?.nqfLevel || ''
  ).trim();

  const skillPool = [
    ...(Array.isArray(bundle?.skillsRequired) ? bundle.skillsRequired : []),
    ...(Array.isArray(item.requiredSkills) ? item.requiredSkills : []),
    ...(Array.isArray(item.preferredSkills) ? item.preferredSkills : []),
    ...(Array.isArray(item.niceToHaveSkills) ? item.niceToHaveSkills : []),
    ...(Array.isArray(item.skills) ? item.skills : []),
    ...(Array.isArray(bundle?.domainCompetencies) ? bundle.domainCompetencies : []),
  ];

  const employerNorm = String(item.company || item.companyName || '').trim().toLowerCase();
  const seenSkills = new Set<string>();
  const skills: string[] = [];
  for (const rawSkill of skillPool) {
    const concise = normalizeConciseSummaryToken(String(rawSkill || ''));
    if (!concise) continue;
    const key = concise.toLowerCase();
    if (employerNorm && (key === employerNorm || (employerNorm.length >= 6 && employerNorm.includes(key) && key.length >= 5))) {
      continue;
    }
    if (seenSkills.has(key)) continue;
    seenSkills.add(key);
    skills.push(concise);
    if (skills.length >= 6) break;
  }

  const expText =
    item.experienceRequired && !VAGUE_MIN_QUAL_UI_RE.test(item.experienceRequired.trim())
      ? item.experienceRequired
      : bundle?.experienceLevel;
  const licText =
    item.licenseRequired && !/^not\s+(required|specified)$/i.test(item.licenseRequired.trim())
      ? item.licenseRequired
      : undefined;

  const gatePool = [
    expText,
    licText,
    ...(Array.isArray(bundle?.professionalRegistrations) ? bundle.professionalRegistrations : []),
    ...(Array.isArray(bundle?.certificationsAndTraining) ? bundle.certificationsAndTraining : []),
  ];

  const seenGates = new Set<string>();
  const gates: string[] = [];
  for (const rawGate of gatePool) {
    const concise = normalizeConciseSummaryToken(String(rawGate || ''));
    if (!concise) continue;
    const key = concise.toLowerCase();
    if (seenGates.has(key) || seenSkills.has(key)) continue;
    seenGates.add(key);
    gates.push(concise);
    if (gates.length >= 4) break;
  }

  const structuredSections = extractVacancyStructuredSections({
    ...item,
    deducedRequirements: bundle,
  });

  return {
    minimumQualification,
    nqfLevel,
    isLlmDeduced: false,
    hasStoredBundle: Boolean(bundle?.academic?.length && minQualCandidates.length > 0),
    skills,
    gates,
    structuredSections,
  };
}

export const EXPLORE_VACANCIES_OFFLINE_CACHE_KEY = 'spana_explore_vacancies_cache_v1';

export function convertExploreFeedItemToJobVacancy(item: Record<string, any>): JobVacancy {
  const title =
    String(item.analysis?.job_title || item.fullJobTitle || item.programmeTitle || item.title || '').trim() ||
    'South African Vacancy';
  const company =
    String(item.analysis?.employer || item.companyName || item.company || '').trim() ||
    'South African Employer';
  const rawOriginalText = String(item.originalText || item.description || '').trim();
  const baseObj: JobVacancy = {
    id: String(item.id || `${company}-${title}`.toLowerCase().replace(/[^a-z0-9]+/g, '-')),
    title,
    company,
    province: String(item.province || 'National').trim(),
    city: String(item.city || item.province || 'South Africa').trim(),
    workType: item.workType === 'Remote' || item.workType === 'Hybrid' ? item.workType : 'On-site',
    employmentType: (item.employmentType ||
      (item.type === 'Training & Learnership' &&
      /\b(learnership|internship|apprenticeship|graduate\s+(?:programme|program))\b/i.test(
        `${item.programmeTitle || ''} ${item.fullJobTitle || ''} ${item.title || ''}`
      )
        ? 'Learnership / Internship'
        : 'Not specified')) as JobVacancy['employmentType'],
    referenceNumber: item.referenceNumber ? String(item.referenceNumber).trim() : undefined,
    department: item.department ? String(item.department).trim() : undefined,
    institution: item.institution ? String(item.institution).trim() : undefined,
    directorate: item.directorate ? String(item.directorate).trim() : undefined,
    numberOfPosts: item.numberOfPosts,
    advantageousRequirements: Array.isArray(item.advantageousRequirements) ? item.advantageousRequirements : undefined,
    notes: Array.isArray(item.notes) ? item.notes : undefined,
    enquiries: item.enquiries ? String(item.enquiries).trim() : undefined,
    contradictions: Array.isArray(item.contradictions) ? item.contradictions : undefined,
    industry: String(item.industry || 'General').trim(),
    jobLevel: (item.analysis?.seniority
      ? String(item.analysis.seniority)
      : item.jobLevel || 'Intermediate & Skilled') as JobVacancy['jobLevel'],
    salaryRange: String(item.verifiedSalaryDisplay || item.stipendOrSalary || item.salaryRange || '').trim(),
    salaryVerificationStatus: item.salaryVerificationStatus,
    showSalaryOnListing: item.showSalaryOnListing,
    verifiedSalaryDisplay: item.verifiedSalaryDisplay,
    salaryFilterMonthlyZar: item.salaryFilterMonthlyZar,
    salaryFilterBadgeLabel: item.salaryFilterBadgeLabel,
    description: sanitizeVacancyText(item.description || rawOriginalText),
    originalText: rawOriginalText || undefined,
    originalTextSource: item.originalTextSource,
    sourceScrapedAt: item.sourceScrapedAt,
    analysis: item.analysis,
    responsibilities: Array.isArray(item.responsibilities) ? item.responsibilities : [],
    requirements: Array.isArray(item.requirements) ? item.requirements : [],
    skills: Array.isArray(item.skills) ? item.skills : [],
    educationRequired: String(item.educationRequired || item.minimumQualification || '').trim(),
    minimumQualification: String(item.minimumQualification || item.educationRequired || '').trim() || undefined,
    experienceRequired: String(item.experienceRequired || '').trim(),
    licenseRequired: item.licenseRequired ? String(item.licenseRequired).trim() : undefined,
    qualificationsUnclear: Boolean(item.qualificationsUnclear),
    deducedRequirements:
      item.deducedRequirements?.deductionSource !== 'llm' ? item.deducedRequirements : undefined,
    extractedParameters: item.extractedParameters,
    structuredSections: undefined,
    qualificationRequirements: item.qualificationRequirements,
    actualFunctionalRole: item.actualFunctionalRole,
    roleTwistDetected: item.roleTwistDetected,
    recruiterName: String(item.recruiterName || `${company} Talent Team`).trim(),
    recruiterRole: String(item.recruiterRole || 'Recruitment Desk').trim(),
    recruiterEmail: String(item.recruiterEmail || '').trim(),
    postedDate: String(item.postedDate || item.updatedAt || 'Recent').trim(),
    closingDate: String(item.analysis?.closing_date || item.closingDate || '').trim() || undefined,
    applicationUrl: String(item.applicationUrl || item.sourceUrl || '').trim(),
    sourceUrl: String(item.sourceUrl || item.applicationUrl || '').trim() || undefined,
    urgentHire: Boolean(item.urgentHire),
  };

  baseObj.structuredSections = extractVacancyStructuredSections(baseObj);
  return baseObj;
}

export function readOfflineVacanciesCache(): JobVacancy[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(EXPLORE_VACANCIES_OFFLINE_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v) => v && typeof v === 'object' && v.id && v.title);
  } catch {
    return [];
  }
}

export function writeOfflineVacanciesCache(vacancies: JobVacancy[]): void {
  if (typeof window === 'undefined' || !Array.isArray(vacancies) || vacancies.length === 0) return;
  try {
    const existing = readOfflineVacanciesCache();
    const byId = new Map<string, JobVacancy>();
    for (const item of existing) {
      if (item?.id) byId.set(item.id, item);
    }
    for (const item of vacancies) {
      if (!item?.id) continue;
      const prev = byId.get(item.id);
      const compactOriginal = item.originalText
        ? item.originalText.slice(0, 8000)
        : prev?.originalText;
      const nextDeduced =
        item.deducedRequirements && item.deducedRequirements.deductionSource !== 'llm'
          ? item.deducedRequirements
          : prev?.deducedRequirements?.deductionSource !== 'llm'
          ? prev?.deducedRequirements
          : undefined;
      const structuredSections = extractVacancyStructuredSections({
        ...prev,
        ...item,
        originalText: compactOriginal,
        deducedRequirements: nextDeduced,
      });
      byId.set(item.id, {
        ...prev,
        ...item,
        ...(compactOriginal ? { originalText: compactOriginal } : {}),
        structuredSections,
        ...(nextDeduced ? { deducedRequirements: nextDeduced } : {}),
      });
    }
    const merged = Array.from(byId.values()).slice(-150);
    window.localStorage.setItem(EXPLORE_VACANCIES_OFFLINE_CACHE_KEY, JSON.stringify(merged));
  } catch {
    // ignore storage quota errors
  }
}

export function mergeVacanciesPreservingParsedData(
  primaryList: JobVacancy[],
  secondarySources: JobVacancy[][]
): JobVacancy[] {
  const secondaryMap = new Map<string, JobVacancy>();
  for (const src of secondarySources) {
    if (!Array.isArray(src)) continue;
    for (const item of src) {
      if (!item) continue;
      if (item.id) secondaryMap.set(`id:${item.id}`, item);
      const urlKey = String(item.sourceUrl || item.applicationUrl || '').trim().toLowerCase();
      if (urlKey) secondaryMap.set(`url:${urlKey}`, item);
      const tcKey = `${String(item.title || '').toLowerCase().trim()}::${String(item.company || '').toLowerCase().trim()}`;
      if (tcKey !== '::') secondaryMap.set(`tc:${tcKey}`, item);
    }
  }

  return primaryList.map((v) => {
    const urlKey = String(v.sourceUrl || v.applicationUrl || '').trim().toLowerCase();
    const tcKey = `${String(v.title || '').toLowerCase().trim()}::${String(v.company || '').toLowerCase().trim()}`;
    const donor =
      secondaryMap.get(`id:${v.id}`) ||
      (urlKey ? secondaryMap.get(`url:${urlKey}`) : undefined) ||
      (tcKey !== '::' ? secondaryMap.get(`tc:${tcKey}`) : undefined);
    const originalText =
      v.originalText && v.originalText.length >= (donor?.originalText?.length || 0)
        ? v.originalText
        : donor?.originalText || v.originalText;
    const rawDeduced = v.deducedRequirements || donor?.deducedRequirements;
    const deducedRequirements =
      rawDeduced && rawDeduced.deductionSource !== 'llm' ? rawDeduced : undefined;
    const structuredSections = extractVacancyStructuredSections({
      ...donor,
      ...v,
      originalText,
      deducedRequirements,
    });

    return {
      ...v,
      ...(originalText ? { originalText } : {}),
      ...(deducedRequirements ? { deducedRequirements } : {}),
      structuredSections,
      minimumQualification: v.minimumQualification || donor?.minimumQualification,
      educationRequired: v.educationRequired || donor?.educationRequired || '',
      experienceRequired: v.experienceRequired || donor?.experienceRequired || '',
      requirements: v.requirements?.length ? v.requirements : donor?.requirements || [],
      responsibilities: v.responsibilities?.length ? v.responsibilities : donor?.responsibilities || [],
      skills: v.skills?.length ? v.skills : donor?.skills || [],
      analysis: v.analysis || donor?.analysis,
    };
  });
}
