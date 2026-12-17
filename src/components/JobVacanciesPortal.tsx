import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { 
  Briefcase, 
  MapPin, 
  Building2, 
  Clock, 
  Search, 
  Filter, 
  CheckCircle2, 
  Send, 
  ChevronLeft,
  ChevronRight, 
  ShieldCheck, 
  Banknote, 
  GraduationCap, 
  X, 
  Calendar, 
  Check, 
  ExternalLink,
  SlidersHorizontal,
  RotateCcw,
  RefreshCw,
  Loader2,
  ChevronDown,
  ArrowUp,
  Sliders,
  Plus,
  Sparkles,
  BookOpen,
  Award,
  UserCheck,
  Car,
  Globe,
  FileText,
  AlertCircle,
  AlertTriangle,
} from 'lucide-react';
import { DeducedCandidateProfile, ResumeData } from '../types/resume';
import type { AuthUser } from '../types/auth';
import type { JobVacancy, MatchFilterOverrides, UpskillCredentialType } from '../types/vacancy';
import { SALARY_RANGE_OPTIONS, matchesSalaryRange, formatSalaryBullets } from '../utils/salaryFilter';
import {
  scoreVacancyForResume,
  isResumeCompleted,
  isVacancyQualificationUnclear,
  hasAnyMatchingSignals,
  computeUpskillPlan,
  computeCvCompleteness,
  resolveSaCourseUrl,
} from '../utils/matchingEngine';
import { safeTryParseJson } from '../utils/safeFetchJson';
import {
  EDUCATIONAL_FILTER_LEVEL_OPTIONS,
  EXPANDED_EXPERIENCE_LEVEL_OPTIONS,
  extractWorkExperienceMetrics,
  formatShortDrivingLicense,
  getEffectiveDeducedCandidateProfile,
  mapExperienceLevelToOption,
  parseExperienceOptionToMetrics,
  resolveHighestQualificationOption,
} from '../utils/cvMatchParameters';
import { buildCandidateStructuredSections, extractVacancyStructuredSections } from '../utils/qualificationHierarchy';
import {
  inferQualificationDeterministic,
  readCachedLlmInference,
  requestLlmQualificationInference,
  type InferredQualificationResult,
} from '../utils/qualificationInference';
import { VacancyFourSectionsBlock } from './VacancyFourSectionsBlock';
import { VacancyProfileSummary } from './VacancyProfileSummary';
import { isDirectJobApplicationUrl, isVerifiedEmployerLink } from '../utils/directJobUrl';
import {
  cleanVacancyTitle,
  formatClosingDateLabel,
  mergeVacanciesPreservingParsedData,
  readOfflineVacanciesCache,
  sanitizeVacancyText,
  writeOfflineVacanciesCache,
} from '../utils/vacancyDeductionSummary';
import { getClosingDateUrgencyColor } from '../utils/closingDateUrgency';
import { auth } from '../lib/firebase';
import type { PublicAdStripItem } from './AdStrip';
import { SpanaReactionAvatar } from './SpanaReactionAvatar';

export type { JobVacancy } from '../types/vacancy';

export function isVacancyActive(closingDate?: string): boolean {
  if (!closingDate) return true;
  const parsed = new Date(`${closingDate.slice(0, 10)}T23:59:59`);
  if (Number.isNaN(parsed.getTime())) return true;
  return parsed.getTime() >= Date.now();
}



const SA_PROVINCES = [
  'All',
  'Gauteng',
  'Western Cape',
  'KwaZulu-Natal',
  'Eastern Cape',
  'Free State',
  'Limpopo',
  'Mpumalanga',
  'North West',
  'Northern Cape',
  'Remote'
];

const INDUSTRIES = [
  'All',
  'General Worker & Labour',
  'Public Service & Government',
  'Banking & Finance',
  'Retail & Hospitality',
  'Retail & FMCG',
  'Administration & Sales',
  'Healthcare',
  'Logistics & Transport',
  'Tech & Telecoms',
  'Mining, Trade & Industrial',
  'Agriculture & Forestry',
  'Construction & Civil',
  'Security & Safety',
  'Education & Training',
  'Executive & Scarce Skills',
];

const JOB_LEVELS = [
  'All',
  'General Worker',
  'Entry-Level & Learnership',
  'Junior & Frontline',
  'Intermediate & Skilled',
  'Senior & Specialist',
  'Management & Executive',
];

const EMPLOYMENT_TYPES = [
  'All',
  'Permanent',
  'Full-time',
  'Contract',
  'Part-time',
  'Learnership / Internship',
];

const COMPAT_CACHE_KEY = 'spana_apply_compat_cache_v2';

interface CachedCompatStore {
  cvFingerprint: string;
  candidateProfile?: DeducedCandidateProfile | null;
  updatedAt: number;
}

const GENERIC_UNSPECIFIED_QUAL_RE =
  /^(?:not\s+specified|none|n\/a|unclear|see\s+(?:below|advert|posting|official|requirements)|requirements?\s+specified\s+below|relevant\s+qualification)$/i;

function extractInferenceParamsFromVacancy(vacancy: JobVacancy) {
  const jobTitle = (vacancy.analysis?.job_title || vacancy.title || '').trim();
  const licence = (vacancy.licenseRequired || '').trim();
  const experience = (vacancy.experienceRequired || '').trim();
  const registrations =
    (Array.isArray(vacancy.deducedRequirements?.professionalRegistrations)
      ? vacancy.deducedRequirements.professionalRegistrations
      : []
    ).join('; ') ||
    (Array.isArray(vacancy.requiredSkills) ? vacancy.requiredSkills : [])
      .filter((s) => /sanc|ecsa|hpcsa|saica|saipa|sapc|sace|sacssp|regis|council|board|pr\./i.test(s))
      .join(', ') ||
    (vacancy.requirements || [])
      .filter((r) => /sanc|ecsa|hpcsa|saica|saipa|sapc|sace|sacssp|registration|council|licensed/i.test(r))
      .join('; ');
  const employer = (vacancy.analysis?.employer || vacancy.company || '').trim();
  return { jobTitle, licence, experience, registrations, employer };
}

function isVacancyQualificationMissing(vacancy: JobVacancy): boolean {
  const minQ = (vacancy.minimumQualification || '').trim();
  const eduReq = (vacancy.educationRequired || '').trim();
  const dedMinQ = (vacancy.deducedRequirements?.minimumQualification || '').trim();
  const hasMatchedQuals = Boolean(
    vacancy.qualificationRequirements &&
      vacancy.qualificationRequirements.minimumNqfLevel > 0 &&
      vacancy.qualificationRequirements.matchedQualifications.length > 0
  );
  const structuredTiers = vacancy.structuredSections?.prerequisites?.qualificationLevels || [];
  const hasStatedStructured =
    structuredTiers.some((t) => t.stated && t.requirementText) ||
    Boolean(vacancy.structuredSections?.prerequisites?.isolatedQualifications?.length);

  const hasExplicitMin = Boolean(minQ && !GENERIC_UNSPECIFIED_QUAL_RE.test(minQ));
  const hasExplicitEdu = Boolean(eduReq && !GENERIC_UNSPECIFIED_QUAL_RE.test(eduReq));
  const hasExplicitDed = Boolean(dedMinQ && !GENERIC_UNSPECIFIED_QUAL_RE.test(dedMinQ));

  return !hasExplicitMin && !hasExplicitEdu && !hasExplicitDed && !hasMatchedQuals && !hasStatedStructured;
}

const VacancyInferredQualificationBox: React.FC<{ vacancy: JobVacancy }> = ({ vacancy }) => {
  const missing = isVacancyQualificationMissing(vacancy);
  const params = extractInferenceParamsFromVacancy(vacancy);

  const [llmResult, setLlmResult] = React.useState<InferredQualificationResult | null>(() => {
    if (!missing || !params.jobTitle) return null;
    return readCachedLlmInference(params);
  });

  React.useEffect(() => {
    if (!missing || !params.jobTitle) return;
    const cached = readCachedLlmInference(params);
    if (cached) {
      setLlmResult(cached);
      return;
    }
    let cancelled = false;
    void requestLlmQualificationInference(params).then((res) => {
      if (!cancelled && res) {
        setLlmResult(res);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [missing, params.jobTitle, params.licence, params.experience, params.registrations, params.employer]);

  if (!missing || !params.jobTitle) return null;
  const inf = llmResult || inferQualificationDeterministic(params);

  return (
    <div className="mt-2 p-2 rounded-xl bg-amber-50/80 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-900/60 text-xs space-y-0.5">
      <p className="font-extrabold text-amber-900 dark:text-amber-200">
        QUALIFICATIONS (Inferred): {inf.inferredText}
      </p>
      <div className="flex items-start gap-1.5 pt-0.5">
        <SpanaReactionAvatar state="thinking" size="xs" className="!w-4 !h-4 mt-0.5" />
        <p className="text-[10px] italic text-slate-500 dark:text-slate-400 leading-snug">
          {inf.finePrint.replace(/^spana\s+/i, '')}
        </p>
      </div>
    </div>
  );
};

function hydrateVacanciesFromDeductionCache(list: JobVacancy[]): JobVacancy[] {
  return list.map((v) => {
    if (v.deducedRequirements?.deductionSource === 'llm') {
      return {
        ...v,
        deducedRequirements: undefined,
        structuredSections: extractVacancyStructuredSections({ ...v, deducedRequirements: undefined }),
      };
    }
    return v;
  });
}

function readCompatCache(): CachedCompatStore | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(COMPAT_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || typeof parsed.cvFingerprint !== 'string') {
      return null;
    }
    return {
      cvFingerprint: parsed.cvFingerprint,
      candidateProfile: parsed.candidateProfile || null,
      updatedAt: Number(parsed.updatedAt) || Date.now(),
    };
  } catch {
    return null;
  }
}

function writeCompatCache(store: CachedCompatStore): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(COMPAT_CACHE_KEY, JSON.stringify(store));
  } catch {
    // ignore storage quota errors
  }
}

const CURATED_SA_UPSKILL_COURSES: Array<{
  title: string;
  providerOrBody: string;
  offeringInstitutions: string[];
  courseUrl: string;
  nqfLevel: string;
  duration: string;
  credentialType: UpskillCredentialType;
  targetGap: string;
  industry: string;
}> = [
  {
    title: 'Higher Certificate in Accounting Sciences / Financial Management',
    providerOrBody: 'UNISA · ICB · Boston City Campus',
    offeringInstitutions: ['UNISA', 'ICB', 'Boston City Campus'],
    courseUrl: 'https://www.unisa.ac.za/sites/corporate/default/Apply-for-admission',
    nqfLevel: 'NQF Level 5',
    duration: '12 months',
    credentialType: 'Certificate',
    targetGap: 'Entry into Finance, Bookkeeping, Payroll & SARS Compliance roles',
    industry: 'Finance & Accounting',
  },
  {
    title: 'National N-Diploma (N4–N6) Business, Engineering & ICT Studies',
    providerOrBody: 'DHET Public TVET Colleges (National)',
    offeringInstitutions: ['DHET TVET Colleges'],
    courseUrl: 'https://www.dhet.gov.za/SitePages/TVETColleges.aspx',
    nqfLevel: 'NQF Level 6',
    duration: '18 months + 18 months WIL',
    credentialType: 'Diploma',
    targetGap: 'Accredited technical, engineering, HR & administration pathways',
    industry: 'Engineering & Technical',
  },
  {
    title: 'QCTO Occupational Certificates & SETA Learnerships',
    providerOrBody: 'Quality Council for Trades & Occupations (QCTO)',
    offeringInstitutions: ['QCTO', 'SETA Providers'],
    courseUrl: 'https://www.qcto.org.za/',
    nqfLevel: 'NQF Level 3–5',
    duration: '6–12 months',
    credentialType: 'Certificate',
    targetGap: 'Workplace-accredited vocational certificates & artisan trades',
    industry: 'General Worker & Labour',
  },
  {
    title: 'Microsoft Office, Excel, Power BI & Cloud Fundamentals',
    providerOrBody: 'Microsoft Learn (Free Official Pathways)',
    offeringInstitutions: ['Microsoft Learn'],
    courseUrl: 'https://learn.microsoft.com/en-us/training/',
    nqfLevel: 'Industry Short Course',
    duration: '2–6 weeks',
    credentialType: 'Short Course',
    targetGap: 'Workplace computer literacy, data reporting & cloud readiness',
    industry: 'Information Technology',
  },
  {
    title: 'Occupational Health & Safety (SAMTRAC / OHS Act / First Aid)',
    providerOrBody: 'NOSA Training Academy',
    offeringInstitutions: ['NOSA'],
    courseUrl: 'https://www.nosa.co.za/training/',
    nqfLevel: 'SAQA / SETA Aligned',
    duration: '1–4 weeks',
    credentialType: 'Certificate',
    targetGap: 'Essential statutory safety compliance for mining, logistics & retail',
    industry: 'Mining & Resources',
  },
  {
    title: 'Software Engineering & Digital Careers Bootcamp (Tuition-Free)',
    providerOrBody: 'WeThinkCode_ (Johannesburg · Cape Town · Durban)',
    offeringInstitutions: ['WeThinkCode_'],
    courseUrl: 'https://www.wethinkcode.co.za/',
    nqfLevel: 'NQF Level 5–6',
    duration: '16 months',
    credentialType: 'Certificate',
    targetGap: 'Full-stack software development & enterprise tech placement',
    industry: 'Information Technology',
  },
  {
    title: 'Second Chance Matric (NSC) & Subject Upgrade Programme',
    providerOrBody: 'Department of Basic Education (DBE)',
    offeringInstitutions: ['DBE South Africa'],
    courseUrl: 'https://www.education.gov.za/Curriculum/NationalSeniorCertificate(NSC)Examinations/SecondChanceMatricProgramme.aspx',
    nqfLevel: 'NQF Level 4',
    duration: '6–12 months',
    credentialType: 'Certificate',
    targetGap: 'Complete Grade 12 / Matric to unlock entry-level & formal jobs',
    industry: 'Education & Training',
  },
  {
    title: 'Youth Work-Readiness & Job Acceleration Pathways',
    providerOrBody: 'Harambee · YES4Youth',
    offeringInstitutions: ['Harambee', 'YES4Youth'],
    courseUrl: 'https://sayouth.mobi/',
    nqfLevel: 'Work Readiness',
    duration: '2–12 weeks',
    credentialType: 'Short Course',
    targetGap: 'Interview prep, workplace readiness & paid youth work experience',
    industry: 'Retail & Hospitality',
  },
];

interface JobVacanciesPortalProps {
  currentResume?: ResumeData;
  isLoggedIn?: boolean;
  userEmail?: string;
  authToken?: string | null;
  adOptOut?: boolean;
  onOpenAdvertise?: (placement: 'explore' | 'apply', slotPosition?: number) => void;
  onOpenBidModal?: (ad: PublicAdStripItem) => void;
  onSwitchToBuild?: () => void;
  vacancies?: JobVacancy[];
  onVacanciesLoaded?: (vacancies: JobVacancy[]) => void;
  vacancyRefreshSeq?: number;
  adSlotsRefreshSeq?: number;
  authUser?: AuthUser | null;
}

export const JobVacanciesPortal: React.FC<JobVacanciesPortalProps> = ({
  currentResume,
  isLoggedIn = false,
  onSwitchToBuild,
  vacancies: externalVacanciesProp,
  onVacanciesLoaded,
  vacancyRefreshSeq = 0,
  authUser = null,
}) => {
  const isAdminUser = Boolean(
    authUser && (authUser.role === 'admin' || authUser.isMasterAdmin || authUser.email === 'f.masingi@gmail.com')
  );
  const [vacancies, setVacancies] = useState<JobVacancy[]>(() => {
    const cachedOffline = readOfflineVacanciesCache();
    const initialSource =
      externalVacanciesProp && externalVacanciesProp.length > 0
        ? mergeVacanciesPreservingParsedData(externalVacanciesProp, [cachedOffline])
        : cachedOffline;
    return initialSource.length > 0
      ? hydrateVacanciesFromDeductionCache(
          initialSource.filter(
            (v) =>
              isDirectJobApplicationUrl(v.sourceUrl || v.applicationUrl) ||
              Boolean((v as JobVacancy & { isInternalSpanaJob?: boolean }).isInternalSpanaJob)
          )
        )
      : [];
  });
  const [serverTotal, setServerTotal] = useState<number>(0);
  const [serverOverallTotal, setServerOverallTotal] = useState<number>(0);
  const [usingServerPagination, setUsingServerPagination] = useState<boolean>(false);
  const [facetIndustries, setFacetIndustries] = useState<string[]>([]);
  const [isLoadingLive, setIsLoadingLive] = useState<boolean>(true);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [appliedVacancyIds, setAppliedVacancyIds] = useState<Set<string>>(new Set());
  const [currentPage, setCurrentPage] = useState<number>(1);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [showScrollTop, setShowScrollTop] = useState<boolean>(false);
  const VACANCIES_PER_PAGE = 10;
  const externalVacanciesRef = useRef(externalVacanciesProp);
  externalVacanciesRef.current = externalVacanciesProp;

  // Search & Filters
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');
  const [selectedProvince, setSelectedProvince] = useState<string>('All');
  const [selectedIndustry, setSelectedIndustry] = useState<string>('All');
  const [selectedWorkType, setSelectedWorkType] = useState<string>('All');
  const [selectedJobLevel, setSelectedJobLevel] = useState<string>('All');
  const [selectedEmploymentType, setSelectedEmploymentType] = useState<string>('All');
  const [selectedSalaryRange, setSelectedSalaryRange] = useState<string>('All');
  const [showFilters, setShowFilters] = useState<boolean>(false);
  const [activeFeedTab, setActiveFeedTab] = useState<'matches' | 'upskill'>(() =>
    isResumeCompleted(currentResume) ? 'matches' : 'matches'
  );
  const userToggledFeedTabRef = useRef<boolean>(false);

  // Editable Match Filters (allows user to inspect & edit the criteria driving matched jobs)
  const [matchFilterOverrides, setMatchFilterOverrides] = useState<MatchFilterOverrides | null>(null);
  const [isEditMatchFiltersOpen, setIsEditMatchFiltersOpen] = useState<boolean>(false);
  const [draftMatchFilters, setDraftMatchFilters] = useState<MatchFilterOverrides>({
    roleTitle: '',
    educationLevel: 'Matric / Grade 12 (NSC)',
    educationField: '',
    skills: [],
    certifications: [],
    aptitudes: [],
    experienceYears: 'junior:0',
  });
  const [newSkillInput, setNewSkillInput] = useState<string>('');
  const [newCertificationInput, setNewCertificationInput] = useState<string>('');
  const [newAptitudeInput, setNewAptitudeInput] = useState<string>('');
  const [draftProvinceFilter, setDraftProvinceFilter] = useState<string>('All');
  const [draftSalaryFilter, setDraftSalaryFilter] = useState<string>('All');
  const [draftIndustryFilter, setDraftIndustryFilter] = useState<string>('All');
  const [draftJobLevelFilter, setDraftJobLevelFilter] = useState<string>('All');

  // Deterministic CV fingerprint used to persist AI deductions & compatibility scores until CV details change
  const cvFingerprint = useMemo(() => {
    if (!currentResume && !matchFilterOverrides) return 'empty';
    return JSON.stringify({
      fn: currentResume?.personalInfo?.fullName || '',
      t: currentResume?.personalInfo?.title || '',
      e: currentResume?.personalInfo?.email || '',
      ph: currentResume?.personalInfo?.phone || '',
      loc: currentResume?.personalInfo?.city || currentResume?.personalInfo?.location || '',
      dl: currentResume?.personalInfo?.drivingLicense || '',
      sum: currentResume?.summary || '',
      edu: (currentResume?.education || []).map((ed) => ({
        l: ed.level,
        ql: ed.qualificationLevel,
        d: ed.degree,
        c: ed.course,
        st: ed.stream,
        m: ed.major,
        es: ed.enrollmentStatus,
        hl: ed.highestLevelObtained,
        f: ed.field,
        s: ed.subjects,
        sem: ed.semesters,
        inst: ed.institution,
        gd: ed.graduationDate,
      })),
      exp: (currentResume?.experience || []).map((x) => ({
        r: x.role,
        c: x.company,
        sd: x.startDate,
        ed: x.endDate,
        cur: x.isCurrent,
        hl: x.highlights,
      })),
      skills: currentResume?.skills || {},
      certs: [
        ...(currentResume?.certifications || []),
        ...(currentResume?.certificationsTools || []),
        ...(currentResume?.certificationsWorkplace || []),
        ...(currentResume?.certificationsGeneral || []),
      ],
      langs: currentResume?.languages || [],
      proj: (currentResume?.projects || []).map((p) => p.title),
      ovr: matchFilterOverrides || null,
    });
  }, [currentResume, matchFilterOverrides]);

  // AI-deduced candidate qualification level, specialization & experience level (hydrated from cache)
  const [aiDeducedProfile, setAiDeducedProfile] = useState<DeducedCandidateProfile | null>(() => {
    const cached = readCompatCache();
    return cached && cached.cvFingerprint === cvFingerprint ? cached.candidateProfile || null : null;
  });
  const candidateDeductionKeyRef = useRef<string>('');

  // Modals
  const [detailModalVacancy, setDetailModalVacancy] = useState<JobVacancy | null>(null);
  const [reportErrorModalVacancy, setReportErrorModalVacancy] = useState<JobVacancy | null>(null);
  const [reportErrorDescription, setReportErrorDescription] = useState<string>('');
  const handleOpenDetailModal = useCallback((vacancy: JobVacancy) => {
    setDetailModalVacancy(vacancy);
    if (
      vacancy?.id &&
      vacancy.originalTextSource !== 'source_url' &&
      (vacancy.sourceUrl || vacancy.applicationUrl)
    ) {
      void fetch(`/api/scraper/vacancies/${encodeURIComponent(vacancy.id)}/rescrape-source`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force: false }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          const updated = data?.vacancy;
          if (!updated?.originalText) return;
          const patch: Partial<JobVacancy> = {
            originalText: updated.originalText,
            originalTextSource: updated.originalTextSource || 'source_url',
            sourceScrapedAt: updated.sourceScrapedAt || vacancy.sourceScrapedAt,
            sourceUrl: updated.sourceUrl || vacancy.sourceUrl,
            description: updated.description || vacancy.description,
            deducedRequirements: updated.deducedRequirements || vacancy.deducedRequirements,
            structuredSections: updated.structuredSections || vacancy.structuredSections,
            qualificationRequirements: updated.qualificationRequirements || vacancy.qualificationRequirements,
            analysis: updated.analysis || vacancy.analysis,
          };
          const mergedVacancy: JobVacancy = { ...vacancy, ...patch };
          writeOfflineVacanciesCache([mergedVacancy]);
          setDetailModalVacancy((prev) => (prev && prev.id === vacancy.id ? { ...prev, ...patch } : prev));
          setVacancies((prev) =>
            prev.map((row) => (row.id === vacancy.id ? { ...row, ...patch } : row))
          );
        })
        .catch(() => undefined);
    }
  }, []);
  const [isCandidateProfileModalOpen, setIsCandidateProfileModalOpen] = useState<boolean>(false);
  const [applyModalVacancy, setApplyModalVacancy] = useState<JobVacancy | null>(null);
  const [applicantNote, setApplicantNote] = useState<string>('');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const searchFilterContainerRef = useRef<HTMLDivElement | null>(null);

  // Live Web-Scraped Course Adverts for Upskill tab
  const [scrapedCourses, setScrapedCourses] = useState<
    Array<{
      id: string;
      title: string;
      providerOrBody: string;
      offeringInstitutions: string[];
      courseUrl: string;
      nqfLevel: string;
      duration: string;
      credentialType: UpskillCredentialType;
      targetGap: string;
      industry: string;
      studyMode?: string;
      feesOrFunding?: string;
      intakeInfo?: string;
      sourceName?: string;
      scrapedAt?: string;
      isWebScraped?: boolean;
    }>
  >([]);
  const [isLoadingCourses, setIsLoadingCourses] = useState<boolean>(false);
  const [coursesError, setCoursesError] = useState<string | null>(null);
  const hasFetchedCoursesRef = useRef<boolean>(false);

  // Sync / reset candidate deduction cache whenever CV details change
  useEffect(() => {
    const cached = readCompatCache();
    if (cached && cached.cvFingerprint === cvFingerprint) {
      if (cached.candidateProfile) setAiDeducedProfile(cached.candidateProfile);
      return;
    }
    setAiDeducedProfile(null);
    candidateDeductionKeyRef.current = '';
    writeCompatCache({
      cvFingerprint,
      candidateProfile: null,
      updatedAt: Date.now(),
    });
  }, [cvFingerprint]);

  const onVacanciesLoadedRef = useRef(onVacanciesLoaded);
  onVacanciesLoadedRef.current = onVacanciesLoaded;

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4000);
  };

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchQuery), 220);
    return () => clearTimeout(t);
  }, [searchQuery]);

  useEffect(() => {
    if (!externalVacanciesProp || externalVacanciesProp.length === 0) return;
    setVacancies((prev) => {
      if (prev.length === 0) {
        return hydrateVacanciesFromDeductionCache(
          mergeVacanciesPreservingParsedData(externalVacanciesProp, [readOfflineVacanciesCache()])
        );
      }
      return mergeVacanciesPreservingParsedData(prev, [externalVacanciesProp]);
    });
  }, [externalVacanciesProp]);

  useEffect(() => {
    if (!currentResume) return;
    if (!isResumeCompleted(currentResume)) return;
    const cached = readCompatCache();
    if (cached && cached.cvFingerprint === cvFingerprint && cached.candidateProfile) {
      if (!aiDeducedProfile) setAiDeducedProfile(cached.candidateProfile);
      return;
    }
    if (candidateDeductionKeyRef.current === cvFingerprint) return;
    candidateDeductionKeyRef.current = cvFingerprint;
    let cancelled = false;
    fetch('/api/ai/deduce-candidate-profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resume: currentResume }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data?.profile) {
          setAiDeducedProfile(data.profile);
          writeCompatCache({
            cvFingerprint,
            candidateProfile: data.profile,
            updatedAt: Date.now(),
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentResume, cvFingerprint]);

  // Build effective ResumeData combining CV data with AI deduction & any user-edited Match Filters
  const effectiveResume = useMemo<ResumeData | undefined>(() => {
    if (!matchFilterOverrides) {
      if (!currentResume) return undefined;
      return aiDeducedProfile
        ? { ...currentResume, aiDeducedProfile }
        : currentResume;
    }
    const base: ResumeData = currentResume || {
      personalInfo: {
        fullName: 'Candidate',
        title: '',
        email: '',
        phone: '',
        location: '',
      },
      summary: '',
      experience: [],
      education: [],
      skills: { technical: [], soft: [], tools: [] },
      projects: [],
      certifications: [],
      languages: [],
    };
    const parsedExp = parseExperienceOptionToMetrics(matchFilterOverrides.experienceYears);
    const yearsCount = Math.max(0, parsedExp.years);
    const seniorityPrefix =
      parsedExp.seniority === 'executive'
        ? 'Executive'
        : parsedExp.seniority === 'senior'
        ? 'Senior'
        : parsedExp.seniority === 'junior'
        ? 'Junior'
        : '';
    const baseRole = matchFilterOverrides.roleTitle.trim() || base.personalInfo?.title?.trim() || 'Specialist';
    const syntheticRole =
      seniorityPrefix && !new RegExp(`\\b${seniorityPrefix}\\b`, 'i').test(baseRole)
        ? `${seniorityPrefix} ${baseRole}`
        : baseRole;

    const syntheticExperience =
      yearsCount > 0 || parsedExp.seniority !== 'junior'
        ? [
            {
              id: 'match-filter-exp',
              company: 'Relevant Experience',
              role: syntheticRole,
              startDate: String(new Date().getFullYear() - Math.max(1, yearsCount)),
              endDate: 'Present',
              isCurrent: true,
              highlights: [],
            },
          ]
        : base.experience || [];

    const hasEduOverride = Boolean(
      matchFilterOverrides.educationLevel?.trim() || matchFilterOverrides.educationField?.trim()
    );
    const overriddenCerts = matchFilterOverrides.certifications ?? base.certifications ?? [];

    const baseDeduced = aiDeducedProfile || getEffectiveDeducedCandidateProfile(base);
    const overriddenResume: ResumeData = {
      ...base,
      personalInfo: {
        ...base.personalInfo,
        fullName: base.personalInfo?.fullName?.trim() || 'Candidate',
        title: matchFilterOverrides.roleTitle.trim(),
      },
      education: hasEduOverride
        ? [
            {
              id: 'match-filter-edu',
              institution: 'South African Qualification',
              level: matchFilterOverrides.educationLevel,
              qualificationLevel: matchFilterOverrides.educationLevel,
              degree: matchFilterOverrides.educationLevel,
              field: matchFilterOverrides.educationField,
              graduationDate: '',
            },
            ...(base.education || []),
          ]
        : base.education || [],
      skills: {
        technical: matchFilterOverrides.skills,
        soft: matchFilterOverrides.aptitudes ?? base.skills?.soft ?? [],
        tools: [],
        levels: base.skills?.levels,
      },
      certifications: overriddenCerts,
      certificationsTools: matchFilterOverrides.certifications ? [] : base.certificationsTools,
      certificationsWorkplace: matchFilterOverrides.certifications ? [] : base.certificationsWorkplace,
      certificationsGeneral: overriddenCerts,
      experience: syntheticExperience,
      aiDeducedProfile: {
        ...baseDeduced,
        fullJobTitle: matchFilterOverrides.roleTitle.trim() || baseDeduced.fullJobTitle,
        actualFunctionalRole: matchFilterOverrides.roleTitle.trim() || baseDeduced.actualFunctionalRole,
        qualificationLevel: matchFilterOverrides.educationLevel || baseDeduced.qualificationLevel || 'Matric / Grade 12 (NSC)',
        specialization: matchFilterOverrides.educationField.trim() || null,
        experienceLevel: parsedExp.label,
        experienceYears: yearsCount,
        skillsRequired: matchFilterOverrides.skills,
        deducedSkills: matchFilterOverrides.skills,
        certificationsAndTraining: overriddenCerts,
        deducedCertifications: overriddenCerts,
        aptitudes: matchFilterOverrides.aptitudes ?? base.skills?.soft ?? [],
        deducedAptitudes: matchFilterOverrides.aptitudes ?? base.skills?.soft ?? [],
      },
    };

    return overriddenResume;
  }, [currentResume, matchFilterOverrides, aiDeducedProfile]);

  const effectiveDeducedProfile = useMemo(
    () => getEffectiveDeducedCandidateProfile(effectiveResume),
    [effectiveResume]
  );

  const pInfo = currentResume?.personalInfo;
  const applicantName = pInfo?.fullName?.trim() || 'Job Seeker';
  const applicantEmail = pInfo?.email?.trim() || 'f.masingi@gmail.com';
  const applicantPhone = pInfo?.phone?.trim() || '072 123 4567';
  const applicantTitle = effectiveResume?.personalInfo?.title?.trim() || pInfo?.title?.trim() || 'South African Professional';

  const cvCompleted = useMemo(() => isResumeCompleted(currentResume), [currentResume]);
  const cvCompleteness = useMemo(() => computeCvCompleteness(currentResume), [currentResume]);

  const hasMatchingSignals = useMemo(
    () => cvCompleted && Boolean(matchFilterOverrides || hasAnyMatchingSignals(effectiveResume)),
    [cvCompleted, matchFilterOverrides, effectiveResume]
  );

  useEffect(() => {
    if (cvCompleted && !userToggledFeedTabRef.current && activeFeedTab !== 'matches') {
      setActiveFeedTab('matches');
    }
  }, [cvCompleted, activeFeedTab]);

  const hasCandidateProfileData = useMemo(() => {
    if (!cvCompleted) return false;
    if (matchFilterOverrides) return true;
    if (!currentResume) return false;
    return hasAnyMatchingSignals(currentResume);
  }, [cvCompleted, currentResume, matchFilterOverrides]);

  const effectiveLoggedIn = Boolean(isLoggedIn || auth.currentUser);

  const deriveDefaultMatchFilters = useCallback((): MatchFilterOverrides => {
    const resumeWithDeduction = currentResume
      ? aiDeducedProfile
        ? { ...currentResume, aiDeducedProfile }
        : currentResume
      : undefined;
    const deduced = getEffectiveDeducedCandidateProfile(resumeWithDeduction);
    const edus = Array.isArray(currentResume?.education) ? currentResume.education : [];
    const postSchoolEdus = edus.filter((e) => !/high\s*school|secondary/i.test(String(e.level || '')));

    // Skills strictly from technical + tools (NO certificates mixed in!)
    const allSkills = Array.from(
      new Set([
        ...(currentResume?.skills?.technical || []),
        ...(currentResume?.skills?.tools || []),
      ])
    ).filter(Boolean);

    // Certifications kept completely separate from skills
    const allCertifications = Array.from(
      new Set([
        ...(currentResume?.certifications || []),
        ...(currentResume?.certificationsTools || []),
        ...(currentResume?.certificationsWorkplace || []),
        ...(currentResume?.certificationsGeneral || []),
      ])
    ).filter(Boolean);

    const allAptitudes = Array.from(
      new Set([...(currentResume?.skills?.soft || [])])
    ).filter(Boolean);

    const derivedRoleTitle =
      currentResume?.personalInfo?.title?.trim() ||
      currentResume?.experience?.[0]?.role?.trim() ||
      '';

    const fallbackPostSchoolField =
      postSchoolEdus
        .map((e) => String(e.major || e.stream || e.course || e.field || '').trim())
        .find((v) => v && !/^(general|n\/a|none)$/i.test(v)) || '';

    const workTotalYears = extractWorkExperienceMetrics(currentResume?.experience).totalYears;

    return {
      roleTitle: derivedRoleTitle,
      educationLevel: resolveHighestQualificationOption(currentResume, deduced),
      educationField: deduced.specialization || fallbackPostSchoolField || '',
      skills: allSkills,
      certifications: allCertifications,
      aptitudes: allAptitudes,
      experienceYears: mapExperienceLevelToOption(deduced.experienceLevel, workTotalYears),
    };
  }, [currentResume, aiDeducedProfile]);

  // Auto-detect CV details and pre-populate the Match Filters form; Province ALWAYS defaults to 'All' unless explicitly changed by the user
  useEffect(() => {
    if (!effectiveLoggedIn && !hasCandidateProfileData) return;
    if (matchFilterOverrides) return;
    setDraftMatchFilters(deriveDefaultMatchFilters());
    setDraftProvinceFilter(selectedProvince);
  }, [
    effectiveLoggedIn,
    hasCandidateProfileData,
    matchFilterOverrides,
    deriveDefaultMatchFilters,
    selectedProvince,
  ]);

  const handleOpenEditMatchFilters = () => {
    setDraftMatchFilters(matchFilterOverrides || deriveDefaultMatchFilters());
    setDraftProvinceFilter(selectedProvince);
    setDraftSalaryFilter(selectedSalaryRange);
    setDraftIndustryFilter(selectedIndustry);
    setDraftJobLevelFilter(selectedJobLevel);
    setNewSkillInput('');
    setNewCertificationInput('');
    setNewAptitudeInput('');
    setIsEditMatchFiltersOpen(true);
  };

  const effectiveResumeRef = useRef(effectiveResume);
  effectiveResumeRef.current = effectiveResume;
  const vacanciesCountRef = useRef(0);
  vacanciesCountRef.current = vacancies.length;
  const liveFetchSeqRef = useRef<number>(0);

  const fetchLiveVacancies = useCallback(
    async (pageToLoad: number, forceRefresh = false) => {
      const reqSeq = ++liveFetchSeqRef.current;
      if (forceRefresh || vacanciesCountRef.current === 0) {
        setIsLoadingLive(true);
      }
      setLiveError(null);
      try {
        const res = await fetch('/api/vacancies/live', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            page: pageToLoad,
            limit: VACANCIES_PER_PAGE,
            q: debouncedSearch.trim(),
            province: selectedProvince,
            industry: selectedIndustry,
            workType: selectedWorkType,
            jobLevel: selectedJobLevel,
            employmentType: selectedEmploymentType,
            salaryRange: selectedSalaryRange,
            matchesOnly: cvCompleted && activeFeedTab === 'matches',
            resume: cvCompleted ? effectiveResumeRef.current : undefined,
            refresh: forceRefresh,
          }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await safeTryParseJson<any>(res);
        if (reqSeq !== liveFetchSeqRef.current) return;
        if (Array.isArray(data?.vacancies)) {
          const backendOverallZero =
            typeof data.overallTotal === 'number' &&
            data.overallTotal === 0 &&
            data.vacancies.length === 0 &&
            (externalVacanciesRef.current?.length || 0) > 0;
          if (backendOverallZero) {
            const cachedOffline = readOfflineVacanciesCache();
            const offlinePool = mergeVacanciesPreservingParsedData(
              externalVacanciesRef.current?.length ? externalVacanciesRef.current : cachedOffline,
              [cachedOffline]
            );
            if (offlinePool.length > 0) {
              setUsingServerPagination(false);
              setVacancies(hydrateVacanciesFromDeductionCache(offlinePool));
              return;
            }
          }
          const cleanedVacancies: JobVacancy[] = mergeVacanciesPreservingParsedData(
            hydrateVacanciesFromDeductionCache(
              data.vacancies
                .filter(
                  (v: JobVacancy) =>
                    isDirectJobApplicationUrl(v.sourceUrl || v.applicationUrl) ||
                    Boolean((v as JobVacancy & { isInternalSpanaJob?: boolean }).isInternalSpanaJob)
                )
                .map((v: JobVacancy) => ({
                  ...v,
                  sourceName: undefined,
                  title: v.analysis?.job_title || cleanVacancyTitle(v.title, v.company),
                  company: v.analysis?.employer || v.company,
                  sourceUrl: v.sourceUrl || v.applicationUrl,
                  originalText: v.originalText,
                  analysis: v.analysis,
                  pipelineMatch: v.pipelineMatch,
                  closingDate: v.analysis?.closing_date || v.closingDate || undefined,
                  description: sanitizeVacancyText(v.description),
                  responsibilities: Array.isArray(v.responsibilities)
                    ? v.responsibilities.map((r) => sanitizeVacancyText(r)).filter(Boolean)
                    : [],
                  requirements: Array.isArray(v.requirements)
                    ? v.requirements.map((r) => sanitizeVacancyText(r)).filter(Boolean)
                    : [],
                }))
            ),
            [externalVacanciesRef.current || [], readOfflineVacanciesCache()]
          );
          writeOfflineVacanciesCache(cleanedVacancies);
          setUsingServerPagination(true);
          setVacancies(cleanedVacancies);
          setServerTotal(typeof data.total === 'number' ? data.total : cleanedVacancies.length);
          setServerOverallTotal(
            typeof data.overallTotal === 'number'
              ? data.overallTotal
              : typeof data.total === 'number'
              ? data.total
              : cleanedVacancies.length
          );
          if (Array.isArray(data.facets?.industries)) {
            setFacetIndustries(data.facets.industries);
          }
          setLastSyncedAt(data.fetchedAt ? new Date(data.fetchedAt) : new Date());
          onVacanciesLoadedRef.current?.(cleanedVacancies);
          if (forceRefresh) {
            showToast(`✓ Refreshed ${data.overallTotal || data.total || cleanedVacancies.length} South African opportunities`);
          }
        } else {
          const cachedOffline = readOfflineVacanciesCache();
          const offlinePool = mergeVacanciesPreservingParsedData(
            externalVacanciesRef.current?.length ? externalVacanciesRef.current : cachedOffline,
            [cachedOffline]
          );
          if (offlinePool.length > 0) {
            setUsingServerPagination(false);
            setVacancies(hydrateVacanciesFromDeductionCache(offlinePool));
          } else {
            setLiveError('Unable to reach job listings feed right now; showing available South African listings.');
          }
        }
      } catch (err) {
        if (reqSeq !== liveFetchSeqRef.current) return;
        console.warn('Could not load live vacancies from internet:', err);
        setUsingServerPagination(false);
        const cachedOffline = readOfflineVacanciesCache();
        const offlinePool = mergeVacanciesPreservingParsedData(
          externalVacanciesRef.current?.length ? externalVacanciesRef.current : cachedOffline,
          [cachedOffline]
        );
        if (offlinePool.length > 0) {
          setVacancies(hydrateVacanciesFromDeductionCache(offlinePool));
        } else {
          setLiveError('Unable to reach job listings feed right now; showing available South African listings.');
        }
      } finally {
        if (reqSeq === liveFetchSeqRef.current) {
          setIsLoadingLive(false);
        }
      }
    },
    [
      debouncedSearch,
      selectedProvince,
      selectedIndustry,
      selectedWorkType,
      selectedJobLevel,
      selectedEmploymentType,
      selectedSalaryRange,
      activeFeedTab,
      cvCompleted,
      cvFingerprint,
    ]
  );

  const fetchLiveVacanciesRef = useRef(fetchLiveVacancies);
  fetchLiveVacanciesRef.current = fetchLiveVacancies;

  // Fetch paginated slice when page or query/filters change
  useEffect(() => {
    void fetchLiveVacancies(currentPage, false);
  }, [currentPage, fetchLiveVacancies]);

  // Auto-refresh daily at midnight without resetting on unrelated callback updates
  useEffect(() => {
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const scheduleMidnightRefresh = () => {
      const now = new Date();
      const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5);
      const delayMs = Math.max(60_000, nextMidnight.getTime() - now.getTime());
      timeoutId = setTimeout(() => {
        void fetchLiveVacanciesRef.current(1, true);
        scheduleMidnightRefresh();
      }, delayMs);
    };

    scheduleMidnightRefresh();
    return () => {
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, []);

  useEffect(() => {
    if (vacancyRefreshSeq > 0) {
      void fetchLiveVacanciesRef.current(currentPage, false);
    }
  }, [vacancyRefreshSeq, currentPage]);

  const fetchWebCourseAdverts = useCallback(async (forceRefresh = false) => {
    setIsLoadingCourses(true);
    setCoursesError(null);
    try {
      const res = await fetch('/api/upskill/courses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          refresh: forceRefresh,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await safeTryParseJson<any>(res);
      if (Array.isArray(data?.courses)) {
        setScrapedCourses(data.courses);
        if (forceRefresh) {
          showToast(`✓ Refreshed ${data.courses.length} web course adverts`);
        }
      }
    } catch (err) {
      console.warn('Could not load scraped course adverts:', err);
      setCoursesError('Unable to reach live course adverts right now; showing available SA courses.');
    } finally {
      setIsLoadingCourses(false);
    }
  }, []);

  useEffect(() => {
    if (!hasFetchedCoursesRef.current) {
      hasFetchedCoursesRef.current = true;
      void fetchWebCourseAdverts(false);
    }
  }, [fetchWebCourseAdverts]);

  // Precompute deterministic match breakdown strictly driven by Step 4 pipeline (if present) or fallback stored rules
  const vacancyMatchMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof scoreVacancyForResume> & { aiReason?: string }>();
    vacancies.forEach((v) => {
      const serverBreakdown = (v as JobVacancy & { matchBreakdown?: ReturnType<typeof scoreVacancyForResume> }).matchBreakdown;
      const base = serverBreakdown || scoreVacancyForResume(effectiveResume, v);
      if (v.pipelineMatch && !base.applyFourSections) {
        const gateHalted = Boolean(v.pipelineMatch.qualificationGateHalted || base.qualificationGateHalted);
        const gateReason = v.pipelineMatch.qualificationGateReason || base.qualificationGateReason;
        const computedScore = gateHalted ? 0 : v.pipelineMatch.sharePercentage;
        map.set(v.id, {
          ...base,
          score: computedScore,
          isMatch: !gateHalted && v.pipelineMatch.tier !== 'Not yet qualified' && computedScore >= 50,
          qualificationsUnclear: false,
          qualificationGateHalted: gateHalted,
          ...(gateReason ? { qualificationGateReason: gateReason } : {}),
          assessmentStatus: gateHalted
            ? 'Stopped at Prerequisites Gate — Prerequisite Not Met'
            : 'Prerequisites Met',
          matchExplanation: gateHalted
            ? `Stopped at Prerequisites Gate: ${gateReason || 'Required prerequisite not met.'}`
            : 'All prerequisites met from CV evidence.',
        });
        return;
      }
      const isUnclear = !v.analysis && (isVacancyQualificationUnclear(v) || Boolean(base.qualificationsUnclear));
      if (isUnclear) {
        map.set(v.id, {
          ...base,
          score: 0,
          isMatch: false,
          qualificationsUnclear: true,
          matchAccuracy: 'inaccurate',
          assessmentStatus: 'Excluded — Unclear Vacancy Requirements',
          matchExplanation:
            'Qualifications or job requirements are unclear in this posting — excluded from candidate-to-vacancy matching.',
          aiReason:
            'Qualifications or job requirements are unclear in this posting — excluded from candidate-to-vacancy matching.',
        });
        return;
      }
      const baseHardFail = Boolean(
        base.qualificationGateHalted ||
          (base.applyFourSections && !base.applyFourSections.prerequisitesPassed) ||
          (!base.applyFourSections &&
            (base.mandatoryRequirements?.some(
              (mr) => mr.category === 'Mandatory' && mr.status === 'Not met'
            ) ||
              (base.score === 0 && !base.isMatch && base.mandatoryOverrideFlag)))
      );
      if (baseHardFail) {
        map.set(v.id, {
          ...base,
          score: 0,
          classification: 'Low match',
          isMatch: false,
          qualificationGateHalted: Boolean(base.qualificationGateHalted || baseHardFail),
          qualificationGateReason:
            base.qualificationGateReason || base.missingCriticalGaps?.[0] || base.matchExplanation,
          assessmentStatus:
            base.assessmentStatus ||
            'Stopped at Prerequisites Gate — Prerequisite Not Met',
        });
        return;
      }
      map.set(v.id, base);
    });
    return map;
  }, [vacancies, effectiveResume, hasMatchingSignals]);

  // Upskill feed: live course adverts scraped from the web + personalized CV-gap recommendations
  const upskillCoursesFeed = useMemo(() => {
    const byKey = new Map<
      string,
      {
        title: string;
        providerOrBody: string;
        offeringInstitutions: string[];
        courseUrl: string;
        nqfLevel: string;
        duration: string;
        credentialType: UpskillCredentialType;
        targetGap: string;
        estimatedBoost: number;
        relatedRoles: string[];
        industry: string;
        studyMode?: string;
        feesOrFunding?: string;
        intakeInfo?: string;
        sourceName?: string;
        isWebScraped?: boolean;
      }
    >();

    // 1. Live web-scraped course adverts first
    scrapedCourses.forEach((sc) => {
      const key = sc.title.toLowerCase().trim();
      if (!byKey.has(key)) {
        byKey.set(key, {
          title: sc.title,
          providerOrBody: sc.providerOrBody,
          offeringInstitutions: sc.offeringInstitutions || [],
          courseUrl: sc.courseUrl,
          nqfLevel: sc.nqfLevel || 'Accredited',
          duration: sc.duration || 'Flexible',
          credentialType: sc.credentialType,
          targetGap: sc.targetGap,
          estimatedBoost: 0,
          relatedRoles: [],
          industry: sc.industry || 'General',
          studyMode: sc.studyMode,
          feesOrFunding: sc.feesOrFunding,
          intakeInfo: sc.intakeInfo,
          sourceName: sc.sourceName || 'Web Course Advert',
          isWebScraped: true,
        });
      }
    });

    // 2. Personalized gap recommendations when CV has matching signals
    vacancies.slice(0, 20).forEach((v) => {
      const plan = computeUpskillPlan(effectiveResume, v, vacancyMatchMap.get(v.id));
      plan.courses.forEach((c) => {
        const key = c.title.toLowerCase().trim();
        const resolvedUrl = resolveSaCourseUrl(
          c.courseUrl,
          c.offeringInstitutions || [c.providerOrBody],
          c.title,
          c.credentialType
        );
        const existing = byKey.get(key);
        if (existing) {
          if (v.title && !existing.relatedRoles.includes(v.title) && existing.relatedRoles.length < 3) {
            existing.relatedRoles.push(v.title);
          }
          existing.estimatedBoost = Math.max(existing.estimatedBoost, c.estimatedBoost);
        } else {
          byKey.set(key, {
            title: c.title,
            providerOrBody: c.providerOrBody,
            offeringInstitutions: c.offeringInstitutions || [],
            courseUrl: resolvedUrl,
            nqfLevel: c.nqfLevel || 'SA Accredited',
            duration: c.duration,
            credentialType: c.credentialType,
            targetGap: c.targetGap,
            estimatedBoost: c.estimatedBoost,
            relatedRoles: v.title ? [v.title] : [],
            industry: v.industry || 'General',
            sourceName: 'CV Gap Recommendation',
            isWebScraped: false,
          });
        }
      });
    });

    // 3. Fallback curated courses only if live scraper returned no items
    if (scrapedCourses.length === 0) {
      CURATED_SA_UPSKILL_COURSES.forEach((cur) => {
        const key = cur.title.toLowerCase().trim();
        if (!byKey.has(key)) {
          byKey.set(key, {
            ...cur,
            estimatedBoost: 0,
            relatedRoles: [],
            sourceName: 'SA Accredited Pathway',
            isWebScraped: false,
          });
        }
      });
    }

    const q = debouncedSearch.trim().toLowerCase();
    return Array.from(byKey.values()).filter((item) => {
      if (selectedIndustry !== 'All' && item.industry !== 'General' && item.industry !== selectedIndustry) {
        return false;
      }
      if (!q) return true;
      const hay = `${item.title} ${item.providerOrBody} ${item.nqfLevel} ${item.targetGap} ${item.relatedRoles.join(' ')} ${item.industry} ${item.studyMode || ''} ${item.feesOrFunding || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [scrapedCourses, vacancies, effectiveResume, vacancyMatchMap, debouncedSearch, selectedIndustry]);

  // Step 4 deterministic ranking preserves all analyzed server vacancies (Qualified -> Possibly qualified -> Not yet qualified)
  const filteredVacancies = useMemo(() => {
    if (!cvCompleted) return [];
    if (usingServerPagination) {
      return vacancies;
    }

    const seenDupKeys = new Set<string>();
    const list = vacancies.filter((v) => {
      if (!v.analysis && isVacancyQualificationUnclear(v)) return false;
      if (!isDirectJobApplicationUrl(v.sourceUrl || v.applicationUrl) && !(v as JobVacancy & { isInternalSpanaJob?: boolean }).isInternalSpanaJob) return false;
      const mb = vacancyMatchMap.get(v.id);
      if (mb && (mb.qualificationGateHalted || !mb.isMatch || mb.score < 50 || (mb.applyFourSections && !mb.applyFourSections.prerequisitesPassed))) {
        return false;
      }
      const dedupKey = `${(v.title || '').toLowerCase().trim()}::${(v.company || '').toLowerCase().trim()}::${(v.city || '').toLowerCase().trim()}`;
      if (dedupKey !== '::::' && seenDupKeys.has(dedupKey)) return false;
      seenDupKeys.add(dedupKey);
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchesTitle = v.title.toLowerCase().includes(q);
        const matchesCompany = v.company.toLowerCase().includes(q);
        const matchesCity = v.city.toLowerCase().includes(q);
        const matchesEdu = (v.educationRequired || '').toLowerCase().includes(q);
        const matchesIndustry = (v.industry || '').toLowerCase().includes(q);
        const matchesSkills = v.skills.some((s) => s.toLowerCase().includes(q));
        if (!matchesTitle && !matchesCompany && !matchesCity && !matchesSkills && !matchesEdu && !matchesIndustry) {
          return false;
        }
      }

      if (selectedProvince !== 'All' && v.province !== selectedProvince) return false;
      if (selectedIndustry !== 'All') {
        if (selectedIndustry === 'General Worker & Labour') {
          const isGeneral =
            v.industry === 'General Worker & Labour' ||
            (v.jobLevel || '').toLowerCase().includes('general worker') ||
            /\bgeneral worker|cleaner|packer|picker|caretaker|labourer|gardener\b/i.test(v.title);
          if (!isGeneral) return false;
        } else if (v.industry !== selectedIndustry) {
          return false;
        }
      }
      if (selectedWorkType !== 'All' && v.workType !== selectedWorkType) return false;
      if (selectedJobLevel !== 'All') {
        if (selectedJobLevel === 'General Worker') {
          const isGeneralLvl =
            v.jobLevel === 'General Worker' ||
            v.industry === 'General Worker & Labour' ||
            /\bgeneral worker|cleaner|packer|picker|caretaker|labourer\b/i.test(v.title);
          if (!isGeneralLvl) return false;
        } else if (v.jobLevel !== selectedJobLevel) {
          return false;
        }
      }
      if (selectedEmploymentType !== 'All' && v.employmentType !== selectedEmploymentType) return false;
      if (selectedSalaryRange !== 'All' && !matchesSalaryRange(v.salaryRange, selectedSalaryRange, v.salaryFilterMonthlyZar)) return false;

      return true;
    });

    return [...list].sort((a, b) => {
      const activeA = isVacancyActive(a.closingDate) ? 1 : 0;
      const activeB = isVacancyActive(b.closingDate) ? 1 : 0;
      if (activeB !== activeA) return activeB - activeA;

      const closeA = a.closingDate ? new Date(`${a.closingDate.slice(0, 10)}T23:59:59`).getTime() : Number.MAX_SAFE_INTEGER;
      const closeB = b.closingDate ? new Date(`${b.closingDate.slice(0, 10)}T23:59:59`).getTime() : Number.MAX_SAFE_INTEGER;
      if (closeA !== closeB) return closeA - closeB;

      const matchA = vacancyMatchMap.get(a.id);
      const matchB = vacancyMatchMap.get(b.id);
      const scoreA =
        matchA?.applyFourSections?.vacancyProfileComparison?.totalScore ??
        matchA?.applyFourSections?.totalScore ??
        matchA?.score ??
        a.matchBreakdown?.score ??
        0;
      const scoreB =
        matchB?.applyFourSections?.vacancyProfileComparison?.totalScore ??
        matchB?.applyFourSections?.totalScore ??
        matchB?.score ??
        b.matchBreakdown?.score ??
        0;
      return scoreB - scoreA;
    });
  }, [
    cvCompleted,
    usingServerPagination,
    vacancies,
    searchQuery,
    selectedProvince,
    selectedIndustry,
    selectedWorkType,
    selectedJobLevel,
    selectedEmploymentType,
    selectedSalaryRange,
    vacancyMatchMap,
  ]);

  const industryOptions = useMemo(() => {
    const merged = Array.from(
      new Set([...INDUSTRIES.filter((i) => i !== 'All'), ...facetIndustries])
    ).sort((a, b) => a.localeCompare(b));
    return ['All', ...merged];
  }, [facetIndustries]);

  const activeFilterCount = useMemo(() => {
    let c = 0;
    if (selectedProvince !== 'All') c++;
    if (selectedIndustry !== 'All') c++;
    if (selectedSalaryRange !== 'All') c++;
    if (selectedWorkType !== 'All') c++;
    if (selectedJobLevel !== 'All') c++;
    if (selectedEmploymentType !== 'All') c++;
    if (searchQuery.trim()) c++;
    if (matchFilterOverrides) c++;
    return c;
  }, [
    selectedProvince,
    selectedIndustry,
    selectedSalaryRange,
    selectedWorkType,
    selectedJobLevel,
    selectedEmploymentType,
    searchQuery,
    matchFilterOverrides,
  ]);

  // Reset to page 1 when filters/search/match overrides/feed tab change
  useEffect(() => {
    setCurrentPage(1);
  }, [
    debouncedSearch,
    selectedProvince,
    selectedIndustry,
    selectedSalaryRange,
    selectedWorkType,
    selectedJobLevel,
    selectedEmploymentType,
    matchFilterOverrides,
    activeFeedTab,
  ]);

  const paginatedVacancies = useMemo(() => {
    if (!cvCompleted) return [];
    if (usingServerPagination) {
      return [...vacancies]
        .filter((v) => {
          const mb = vacancyMatchMap.get(v.id);
          return !mb || (!mb.qualificationGateHalted && mb.isMatch);
        })
        .sort((a, b) => {
          const mA = vacancyMatchMap.get(a.id);
          const mB = vacancyMatchMap.get(b.id);
          const sA =
            mA?.applyFourSections?.vacancyProfileComparison?.totalScore ??
            mA?.score ??
            a.matchBreakdown?.score ??
            0;
          const sB =
            mB?.applyFourSections?.vacancyProfileComparison?.totalScore ??
            mB?.score ??
            b.matchBreakdown?.score ??
            0;
          return sB - sA;
        });
    }
    const clientTotalPages = Math.max(1, Math.ceil(filteredVacancies.length / VACANCIES_PER_PAGE));
    const clientSafePage = Math.min(currentPage, clientTotalPages);
    const startIdx = (clientSafePage - 1) * VACANCIES_PER_PAGE;
    return filteredVacancies.slice(startIdx, startIdx + VACANCIES_PER_PAGE);
  }, [cvCompleted, usingServerPagination, vacancies, vacancyMatchMap, filteredVacancies, currentPage]);

  const totalMatchingCount = !cvCompleted
    ? 0
    : usingServerPagination
    ? serverTotal
    : filteredVacancies.length;
  const totalPages = !cvCompleted
    ? 1
    : usingServerPagination
    ? Math.max(1, Math.ceil(totalMatchingCount / VACANCIES_PER_PAGE))
    : Math.max(1, Math.ceil(filteredVacancies.length / VACANCIES_PER_PAGE));
  const safeCurrentPage = Math.min(currentPage, totalPages);

  const handleGoToPage = (page: number) => {
    const clamped = Math.max(1, Math.min(totalPages, page));
    setCurrentPage(clamped);
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleResetFilters = () => {
    setSearchQuery('');
    setDebouncedSearch('');
    setSelectedProvince('All');
    setSelectedIndustry('All');
    setSelectedSalaryRange('All');
    setSelectedWorkType('All');
    setSelectedJobLevel('All');
    setSelectedEmploymentType('All');
    setMatchFilterOverrides(null);
    setCurrentPage(1);
  };

  // Single Application Handlers
  const handleOpenApplyModal = (vacancy: JobVacancy) => {
    const cleanTitle = cleanVacancyTitle(vacancy.title, vacancy.company, vacancy.sourceName);
    setApplyModalVacancy(vacancy);
    setApplicantNote(
      `Good day ${vacancy.recruiterName},\n\nI am applying for the ${cleanTitle} position at ${vacancy.company}. My verified spana CV is attached with my professional history, verified credentials, and references.`
    );
  };

  const handleSubmitApplication = () => {
    if (!applyModalVacancy) return;

    setAppliedVacancyIds((prev) => new Set(prev).add(applyModalVacancy.id));
    showToast(`✓ Application submitted to ${applyModalVacancy.company}!`);
    setApplyModalVacancy(null);
  };

  const myCvProfileSummarySection = currentResume ? (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 shadow-xs">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5 uppercase tracking-wider">
          <UserCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          <span>MY CV PROFILE SUMMARY</span>
        </h3>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-[11px]">
        <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-700/60 space-y-1">
          <span className="font-bold text-slate-700 dark:text-slate-200 block uppercase tracking-wider text-[10px]">Qualifications</span>
          {Array.isArray(currentResume.education) && currentResume.education.length > 0 ? (
            <ul className="list-disc ml-3 space-y-0.5 text-slate-600 dark:text-slate-300">
              {currentResume.education.slice(0, 4).map((ed, i) => (
                <li key={i}>{ed.degree || ed.qualificationLevel || ed.course || 'Completed Qualification'}</li>
              ))}
            </ul>
          ) : (
            <p className="text-slate-400 italic">No qualifications added</p>
          )}
        </div>

        <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-700/60 space-y-1">
          <span className="font-bold text-slate-700 dark:text-slate-200 block uppercase tracking-wider text-[10px]">Licenses</span>
          {currentResume.personalInfo?.drivingLicense &&
          !/^(none|not applicable|no licence)$/i.test(currentResume.personalInfo.drivingLicense.trim()) ? (
            <p className="text-slate-600 dark:text-slate-300 font-medium">
              {formatShortDrivingLicense(currentResume.personalInfo.drivingLicense)}
            </p>
          ) : (
            <p className="text-slate-400 italic">None stated</p>
          )}
        </div>

        <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-700/60 space-y-1">
          <span className="font-bold text-slate-700 dark:text-slate-200 block uppercase tracking-wider text-[10px]">Registrations</span>
          {(() => {
            const regs = Array.from(
              new Set([
                ...(Array.isArray(currentResume.professionalRegistrations)
                  ? currentResume.professionalRegistrations
                  : []),
                ...((Array.isArray(currentResume.certificationsAndRegistrations)
                  ? currentResume.certificationsAndRegistrations
                  : []
                ).filter((r) =>
                  /\b(registration|registered|sanc|hpcsa|ecsa|saica|saipa|sace|plato|sacnasp|sapc|lpc|psira|pr\.?\s*eng|council|board)\b/i.test(
                    String(r)
                  )
                )),
              ])
            ).filter(Boolean);
            return regs.length > 0 ? (
              <ul className="list-disc ml-3 space-y-0.5 text-slate-600 dark:text-slate-300">
                {regs.slice(0, 4).map((reg, i) => (
                  <li key={i}>{reg}</li>
                ))}
              </ul>
            ) : (
              <p className="text-slate-400 italic">None stated</p>
            );
          })()}
        </div>

        <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-700/60 space-y-1">
          <span className="font-bold text-slate-700 dark:text-slate-200 block uppercase tracking-wider text-[10px]">Experience</span>
          {Array.isArray(currentResume.experience) && currentResume.experience.length > 0 ? (
            <ul className="list-disc ml-3 space-y-0.5 text-slate-600 dark:text-slate-300">
              {currentResume.experience.slice(0, 3).map((exp, i) => (
                <li key={i}>{exp.role ? `${exp.role} at ${exp.company}` : exp.company}</li>
              ))}
            </ul>
          ) : (
            <p className="text-slate-400 italic">No experience added</p>
          )}
        </div>

        <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-700/60 space-y-1">
          <span className="font-bold text-slate-700 dark:text-slate-200 block uppercase tracking-wider text-[10px]">Other Advantages</span>
          {(() => {
            const otherAdv = Array.from(
              new Set([
                ...(Array.isArray(currentResume.skills?.tools) ? currentResume.skills.tools : []),
                ...(Array.isArray(currentResume.skills?.technical) ? currentResume.skills.technical : []),
                ...(Array.isArray(currentResume.aptitudes) ? currentResume.aptitudes : []),
                ...(Array.isArray(currentResume.skills?.soft) ? currentResume.skills.soft : []),
                ...(Array.isArray(currentResume.certifications)
                  ? currentResume.certifications
                      .map((c) => (typeof c === 'string' ? c : String((c as { name?: string })?.name || '')))
                      .filter(Boolean)
                  : []),
              ])
            ).filter(Boolean);
            return otherAdv.length > 0 ? (
              <ul className="list-disc ml-3 space-y-0.5 text-slate-600 dark:text-slate-300">
                {otherAdv.slice(0, 5).map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            ) : (
              <p className="text-slate-400 italic">No other advantages added</p>
            );
          })()}
        </div>
      </div>
    </div>
  ) : null;

  return (
    <div
      ref={scrollContainerRef}
      onScroll={(e) => setShowScrollTop(e.currentTarget.scrollTop > 220)}
      className="flex-1 flex flex-col min-h-0 bg-slate-50 dark:bg-slate-950 overflow-y-auto"
    >
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-20 right-6 z-50 animate-bounce">
          <div className="bg-emerald-600 text-white px-4 py-3 rounded-xl shadow-xl flex items-center gap-2.5 text-xs font-bold border border-emerald-500">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{toastMessage}</span>
          </div>
        </div>
      )}

      {/* Hero Section */}
      <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shrink-0">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-10 py-2">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
            <div className="space-y-0.5">
              <h1 className="text-lg sm:text-xl font-black text-slate-900 dark:text-white tracking-tight leading-tight">
                South African Job Vacancies
              </h1>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 max-w-2xl">
                Job opportunities across South Africa.
              </p>
            </div>
          </div>

          {liveError && (
            <div className="mt-3 px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-[11px] text-amber-800 dark:text-amber-300">
              {liveError}
            </div>
          )}
        </div>
      </div>

      {/* Main Container: Unified Search Bubble with inline collapsible Filter Dropdown + Full-width Listings */}
      <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-10 py-6 flex-1 w-full space-y-6">
        {/* Sticky Search & Extending Filter Bubble (matching Explore filter behavior & compact height) */}
        <div
          ref={searchFilterContainerRef}
          className="sticky top-2 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md rounded-2xl border border-slate-200 dark:border-slate-800 px-3 py-2.5 shadow-sm space-y-2.5"
        >
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            {/* Search Input + Match (left of Filters) + Filters Toggle */}
            <div className="flex-1 min-w-0 h-[38px] flex items-center bg-slate-50 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 focus-within:ring-2 focus-within:ring-emerald-500 overflow-hidden">
              <div className="relative flex-1 min-w-0 h-full">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Search"
                  aria-label="Search"
                  data-mirror-mode="search"
                  data-mirror-placeholder="Search town, municipality, retail shop, mine, company, job title..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full h-full pl-9 pr-3 font-['Plus_Jakarta_Sans'] font-bold tracking-tight text-[10px] sm:text-[11px] bg-transparent text-slate-900 dark:text-white focus:outline-none"
                />
              </div>

              <button
                type="button"
                onClick={handleOpenEditMatchFilters}
                className={`h-full px-2 sm:px-3 border-l border-slate-200 dark:border-slate-700 text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                  matchFilterOverrides
                    ? 'bg-emerald-600 text-white'
                    : 'bg-white dark:bg-slate-900/70 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-slate-700'
                }`}
                title="Edit Match Filters"
              >
                <Sliders className="w-3 h-3" />
                <span>Match</span>
              </button>

              <button
                type="button"
                onClick={() => setShowFilters((prev) => !prev)}
                className={`h-full px-2 sm:px-3 border-l border-slate-200 dark:border-slate-700 text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                  showFilters || activeFilterCount > 0
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                    : 'bg-white dark:bg-slate-900/70 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
              >
                <SlidersHorizontal className="w-3 h-3" />
                <span>Filters</span>
                {activeFilterCount > 0 && (
                  <span className="w-4 h-4 rounded-full bg-emerald-500 text-white text-[10px] font-bold flex items-center justify-center">
                    {activeFilterCount}
                  </span>
                )}
                <ChevronDown className={`w-3 h-3 transition-transform ${showFilters ? 'rotate-180' : ''}`} />
              </button>
            </div>

            {(searchQuery || activeFilterCount > 0) && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="px-2 sm:px-3 py-1.5 rounded-md bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-slate-700 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
                title="Reset all filters"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            )}
          </div>

          {/* Expandable Filter Panel (behaves identically to Explore filter panel) */}
          {showFilters && (
            <div className="w-full border-t border-slate-200 dark:border-slate-800 pt-3.5 space-y-3 animate-fadeIn">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <Filter className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                    Filter Vacancies
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {activeFilterCount > 0 && (
                    <button
                      type="button"
                      onClick={handleResetFilters}
                      className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Reset ({activeFilterCount})</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowFilters(false)}
                    className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                    aria-label="Close filters"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="max-h-[42vh] overflow-y-auto pr-1">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {/* Province Filter */}
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1 flex items-center gap-1">
                      <MapPin className="w-3 h-3 text-slate-400" />
                      <span>Province (All 9)</span>
                    </label>
                    <select
                      data-compact-select="true"
                      value={selectedProvince}
                      onChange={(e) => setSelectedProvince(e.target.value)}
                      className="w-full px-2.5 py-[6px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-['Plus_Jakarta_Sans'] font-bold tracking-tight text-[10px] focus:outline-none cursor-pointer"
                    >
                      {SA_PROVINCES.map((p) => (
                        <option key={p} value={p}>
                          {p === 'All' ? 'All 9 SA Provinces & Remote' : p === 'Remote' ? 'Remote (South Africa)' : p}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Industry Filter */}
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1 flex items-center gap-1">
                      <Building2 className="w-3 h-3 text-slate-400" />
                      <span>Industry</span>
                    </label>
                    <select
                      data-compact-select="true"
                      value={selectedIndustry}
                      onChange={(e) => setSelectedIndustry(e.target.value)}
                      className="w-full px-2.5 py-[6px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-['Plus_Jakarta_Sans'] font-bold tracking-tight text-[10px] focus:outline-none cursor-pointer"
                    >
                      {industryOptions.map((ind) => (
                        <option key={ind} value={ind}>
                          {ind === 'All' ? 'All Industries' : ind}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Salary Range Filter */}
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1 flex items-center gap-1">
                      <Banknote className="w-3 h-3 text-slate-400" />
                      <span>Salary Range</span>
                    </label>
                    <select
                      data-compact-select="true"
                      value={selectedSalaryRange}
                      onChange={(e) => setSelectedSalaryRange(e.target.value)}
                      className="w-full px-2.5 py-[6px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-['Plus_Jakarta_Sans'] font-bold tracking-tight text-[10px] focus:outline-none cursor-pointer"
                    >
                      {SALARY_RANGE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Job Level Filter */}
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1 flex items-center gap-1">
                      <GraduationCap className="w-3 h-3 text-slate-400" />
                      <span>Job Level</span>
                    </label>
                    <select
                      data-compact-select="true"
                      value={selectedJobLevel}
                      onChange={(e) => setSelectedJobLevel(e.target.value)}
                      className="w-full px-2.5 py-[6px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-['Plus_Jakarta_Sans'] font-bold tracking-tight text-[10px] focus:outline-none cursor-pointer"
                    >
                      {JOB_LEVELS.map((lvl) => (
                        <option key={lvl} value={lvl}>
                          {lvl === 'All' ? 'All Levels (Entry to Executive)' : lvl}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Employment Type Filter */}
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1 flex items-center gap-1">
                      <Briefcase className="w-3 h-3 text-slate-400" />
                      <span>Employment Type</span>
                    </label>
                    <select
                      data-compact-select="true"
                      value={selectedEmploymentType}
                      onChange={(e) => setSelectedEmploymentType(e.target.value)}
                      className="w-full px-2.5 py-[6px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-['Plus_Jakarta_Sans'] font-bold tracking-tight text-[10px] focus:outline-none cursor-pointer"
                    >
                      {EMPLOYMENT_TYPES.map((et) => (
                        <option key={et} value={et}>
                          {et === 'All' ? 'All Types (Permanent, Learnership...)' : et}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Work Arrangement Filter */}
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1 flex items-center gap-1">
                      <Clock className="w-3 h-3 text-slate-400" />
                      <span>Work Arrangement</span>
                    </label>
                    <select
                      data-compact-select="true"
                      value={selectedWorkType}
                      onChange={(e) => setSelectedWorkType(e.target.value)}
                      className="w-full px-2.5 py-[6px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-['Plus_Jakarta_Sans'] font-bold tracking-tight text-[10px] focus:outline-none cursor-pointer"
                    >
                      <option value="All">All Types (Hybrid, On-site, Remote)</option>
                      <option value="Hybrid">Hybrid</option>
                      <option value="On-site">On-site</option>
                      <option value="Remote">Remote</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Filter Footer (matching Explore filter panel) */}
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {totalMatchingCount} matching {totalMatchingCount === 1 ? 'vacancy' : 'vacancies'}
                </span>
                <button
                  type="button"
                  onClick={() => setShowFilters(false)}
                  className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 shadow-xs cursor-pointer transition-colors"
                >
                  <Check className="w-3 h-3" />
                  <span>Done</span>
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="w-full">
          {/* MAIN CONTENT: Dedicated Vacancy Matches vs Upskill */}
          <main className="w-full space-y-4">
            {/* Dedicated Feed Tabs: Vacancy Matches vs Upskill */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-2 sm:px-3">
              <div className="inline-flex items-center gap-1 bg-slate-100 dark:bg-slate-800/80 p-0.5 rounded-lg w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => {
                    userToggledFeedTabRef.current = true;
                    setActiveFeedTab('matches');
                  }}
                  className={`flex-1 sm:flex-initial px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold flex items-center justify-center gap-1 transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                    activeFeedTab === 'matches'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                  title={
                    cvCompleted
                      ? 'Roles matching your completed CV'
                      : 'Complete your CV to unlock Vacancy Matches'
                  }
                >
                  <Sparkles className="w-3 h-3 shrink-0" />
                  <span>Vacancy Matches</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    userToggledFeedTabRef.current = true;
                    setActiveFeedTab('upskill');
                  }}
                  className={`flex-1 sm:flex-initial px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold flex items-center justify-center gap-1 transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                    activeFeedTab === 'upskill'
                      ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <GraduationCap className="w-3 h-3 shrink-0" />
                  <span>Upskill</span>
                </button>
              </div>
              <div className="flex items-center justify-between sm:justify-end gap-2 px-1">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {activeFeedTab === 'upskill'
                    ? 'Accredited South African courses, qualifications & links to grow your career.'
                    : cvCompleted
                    ? 'Showing South African vacancies matched to your CV.'
                    : 'Complete your CV to unlock your matched vacancies.'}
                </p>
              </div>
            </div>

            {activeFeedTab === 'upskill' ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs font-semibold text-slate-600 dark:text-slate-400 flex items-center gap-2">
                    <GraduationCap className="w-4 h-4 text-emerald-600" />
                    <span>
                      Showing <span className="font-bold text-slate-900 dark:text-white tabular-nums">{upskillCoursesFeed.length}</span>{' '}
                      {scrapedCourses.length > 0 ? 'live web course adverts & upskill pathways' : 'upskill courses & accredited links'}
                    </span>
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void fetchWebCourseAdverts(true)}
                      disabled={isLoadingCourses}
                      className="px-2 sm:px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                    >
                      <RefreshCw className={`w-3 h-3 ${isLoadingCourses ? 'animate-spin text-emerald-600' : ''}`} />
                      <span>{isLoadingCourses ? 'Scraping Adverts...' : 'Refresh Adverts'}</span>
                    </button>
                    {!cvCompleted && onSwitchToBuild && (
                      <button
                        type="button"
                        onClick={onSwitchToBuild}
                        className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer whitespace-nowrap"
                      >
                        Complete CV for Matches →
                      </button>
                    )}
                  </div>
                </div>

                {coursesError && (
                  <div className="px-3.5 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200">
                    {coursesError}
                  </div>
                )}

                {isLoadingCourses && scrapedCourses.length === 0 ? (
                  <div className="p-10 text-center bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-2.5">
                    <Loader2 className="w-8 h-8 text-emerald-600 animate-spin mx-auto" />
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Scraping live course adverts from the web...
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Fetching current accredited courses, short courses, and learnership adverts.
                    </p>
                  </div>
                ) : upskillCoursesFeed.length === 0 ? (
                  <div className="p-10 text-center bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-2.5">
                    <BookOpen className="w-9 h-9 text-slate-400 mx-auto" />
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      No courses match your search
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Try clearing your search or industry filter to see all scraped course adverts.
                    </p>
                    <button
                      type="button"
                      onClick={handleResetFilters}
                      className="px-2 sm:px-3 py-1.5 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-bold cursor-pointer"
                    >
                      Reset Filters
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    {upskillCoursesFeed.map((course, idx) => {
                      const badgeStyle =
                        course.credentialType === 'Degree'
                          ? 'bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800'
                          : course.credentialType === 'Diploma'
                          ? 'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800'
                          : course.credentialType === 'Certificate'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                          : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800';
                      return (
                        <div
                          key={`upskill-${idx}-${course.title}`}
                          className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-5 flex flex-col justify-between gap-3 shadow-2xs hover:shadow-md transition-all"
                        >
                          <div className="space-y-2.5">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${badgeStyle}`}>
                                  {course.credentialType}
                                </span>
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                                  {course.nqfLevel}
                                </span>
                                {course.feesOrFunding && (
                                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                                    {course.feesOrFunding}
                                  </span>
                                )}
                              </div>
                              {cvCompleted && course.estimatedBoost > 0 && (
                                <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 tabular-nums">
                                  +{course.estimatedBoost}% match boost
                                </span>
                              )}
                            </div>

                            <h3 className="text-sm font-black text-slate-900 dark:text-white leading-snug">
                              {course.title}
                            </h3>

                            <p className="text-[11px] font-semibold text-blue-700 dark:text-blue-400">
                              {course.providerOrBody}
                            </p>

                            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                              {course.targetGap}
                            </p>

                            <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400 flex-wrap">
                              <span className="inline-flex items-center gap-1">
                                <Clock className="w-3 h-3 shrink-0" />
                                <span>{course.duration}</span>
                              </span>
                              {course.studyMode && (
                                <span className="inline-flex items-center gap-1">
                                  <BookOpen className="w-3 h-3 shrink-0" />
                                  <span>{course.studyMode}</span>
                                </span>
                              )}
                              {course.intakeInfo && (
                                <span className="inline-flex items-center gap-1">
                                  <Calendar className="w-3 h-3 shrink-0" />
                                  <span>{course.intakeInfo}</span>
                                </span>
                              )}
                              {course.relatedRoles.length > 0 && (
                                <span className="inline-flex items-center gap-1 truncate max-w-full">
                                  <Briefcase className="w-3 h-3 shrink-0" />
                                  <span className="truncate">Supports: {course.relatedRoles.join(', ')}</span>
                                </span>
                              )}
                            </div>

                            {course.offeringInstitutions.length > 0 && (
                              <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                                {course.offeringInstitutions.slice(0, 3).map((inst) => (
                                  <a
                                    key={inst}
                                    href={
                                      course.isWebScraped
                                        ? course.courseUrl
                                        : resolveSaCourseUrl(null, [inst], course.title, course.credentialType)
                                    }
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-[10.5px] font-semibold px-2 py-0.5 rounded-md bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-emerald-500 hover:text-emerald-700 dark:hover:text-emerald-300 transition-colors"
                                  >
                                    <span>{inst}</span>
                                    <ExternalLink className="w-2.5 h-2.5" />
                                  </a>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                            <span className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                              {course.sourceName || (course.isWebScraped ? 'Web Course Advert' : 'Accredited SA Pathway')}
                            </span>
                            <a
                              href={course.courseUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1 shadow-xs transition-colors whitespace-nowrap"
                            >
                              <ExternalLink className="w-3 h-3" />
                              <span>{course.isWebScraped ? 'View Course Advert' : 'View Course'}</span>
                            </a>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Accredited SA Learning & Funding Portals */}
                <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3">
                  <div className="flex items-center gap-2">
                    <Award className="w-4 h-4 text-emerald-600 shrink-0" />
                    <h3 className="text-xs sm:text-sm font-black text-slate-900 dark:text-white">
                      Official South African Accreditation &amp; Study Portals
                    </h3>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                    {[
                      { name: 'UNISA Admissions', desc: 'Distance Certificates & Degrees', url: 'https://www.unisa.ac.za/sites/corporate/default/Apply-for-admission' },
                      { name: 'DHET TVET Colleges', desc: 'Public NATED & NCV Programmes', url: 'https://www.dhet.gov.za/SitePages/TVETColleges.aspx' },
                      { name: 'QCTO Portal', desc: 'Occupational Qualifications & Trades', url: 'https://www.qcto.org.za/' },
                      { name: 'NSFAS Funding', desc: 'University & TVET Financial Aid', url: 'https://www.nsfas.org.za/' },
                    ].map((portal) => (
                      <a
                        key={portal.name}
                        href={portal.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 hover:border-emerald-500 transition-colors flex items-start justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-extrabold text-slate-900 dark:text-white truncate">{portal.name}</p>
                          <p className="text-[10.5px] text-slate-500 dark:text-slate-400">{portal.desc}</p>
                        </div>
                        <ExternalLink className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      </a>
                    ))}
                  </div>
                </div>
              </div>
            ) : !cvCompleted ? (
              <div className="space-y-4">
                <div className="p-8 sm:p-10 text-center bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-4">
                  <div className="flex justify-center">
                    <SpanaReactionAvatar state="encouraging" size="lg" />
                  </div>
                  <div className="space-y-1.5 max-w-lg mx-auto">
                    <h3 className="text-base font-black text-slate-900 dark:text-white">
                      Complete Your CV to Unlock Vacancy Matches
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      Spana needs your name and surname, contact details, education or work experience, and career summary to unlock your Vacancy Matches. Meanwhile, browse accredited courses in Upskill.
                    </p>
                  </div>

                  {cvCompleteness.missingChecks.length > 0 && (
                    <div className="max-w-md mx-auto p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-left space-y-2">
                      <div className="flex items-center justify-between text-[11px] font-bold">
                        <span className="text-slate-700 dark:text-slate-200">CV Completeness</span>
                        <span className="text-emerald-700 dark:text-emerald-400 tabular-nums">
                          {cvCompleteness.score}%
                          {cvCompleteness.bonusPoints > 0 ? ` · +${cvCompleteness.bonusPoints} bonus pts` : ''}
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-emerald-600 transition-all"
                          style={{ width: `${Math.max(4, cvCompleteness.score)}%` }}
                        />
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300">
                        <strong className="text-slate-800 dark:text-slate-100">Still needed: </strong>
                        {cvCompleteness.missingChecks.map((m) => m.label).join(' · ')}
                      </p>
                    </div>
                  )}

                  <div className="flex items-center justify-center gap-2 flex-wrap pt-1">
                    {onSwitchToBuild && (
                      <button
                        type="button"
                        onClick={onSwitchToBuild}
                        className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer shadow-xs"
                      >
                        Complete Your CV
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        userToggledFeedTabRef.current = true;
                        setActiveFeedTab('upskill');
                      }}
                      className="px-2 sm:px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <GraduationCap className="w-3 h-3 text-emerald-600" />
                      <span>Open Upskill Courses</span>
                    </button>
                  </div>
                </div>
                {myCvProfileSummarySection}
              </div>
            ) : (
              <>
                {myCvProfileSummarySection && (
                  <div className="mb-4">{myCvProfileSummarySection}</div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <div className="flex items-center gap-3 flex-wrap">
                    <p className="text-xs font-semibold text-slate-600 dark:text-slate-400 flex items-center gap-2">
                      {isLoadingLive && <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />}
                      <span>
                        Showing <span className="font-bold text-slate-900 dark:text-white tabular-nums">{totalMatchingCount}</span>{' '}
                        matched vacancies
                      </span>
                    </p>
                  </div>

                  <div className="flex items-center gap-3 flex-wrap ml-auto">
                    {lastSyncedAt && (
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 hidden sm:inline">
                        Synced {lastSyncedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    )}
                    {appliedVacancyIds.size > 0 && (
                      <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span className="tabular-nums">{appliedVacancyIds.size} Applied</span>
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => fetchLiveVacancies(currentPage, true)}
                      disabled={isLoadingLive}
                      className="px-2 sm:px-3 py-1.5 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-100 disabled:opacity-60 text-[11px] font-bold flex items-center gap-1 shadow-xs transition-all cursor-pointer"
                      title="Extract fresh matched job vacancies from South Africa now"
                    >
                      <RefreshCw className={`w-3 h-3 ${isLoadingLive ? 'animate-spin' : ''}`} />
                      <span>{isLoadingLive ? 'Refreshing...' : 'Refresh'}</span>
                    </button>
                  </div>
                </div>

                {isLoadingLive && paginatedVacancies.length === 0 ? (
                  <div className="p-12 text-center bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-3">
                    <Loader2 className="w-8 h-8 text-emerald-600 animate-spin mx-auto" />
                    <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200">Finding your Vacancy Matches...</h3>
                    <p className="text-xs text-slate-500 max-w-md mx-auto">
                      Matching verified South African roles to your CV.
                    </p>
                  </div>
                ) : paginatedVacancies.length === 0 ? (
                  <div className="space-y-4">
                    <div className="p-12 text-center bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-3">
                      <div className="flex justify-center mb-1">
                        <SpanaReactionAvatar state="encouraging" size="lg" />
                      </div>
                      <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200">
                        {serverOverallTotal === 0 && vacancies.length === 0
                          ? 'No scraped vacancies available yet'
                          : 'No vacancies match your current filters'}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                        {serverOverallTotal === 0 && vacancies.length === 0
                          ? 'All prior job scrapes have been cleared. Once the admin provides manual job links and runs a scrape, vacancies will be analysed and ranked against your CV here.'
                          : 'Try adjusting or resetting your search or match filters, or explore Upskill courses to strengthen missing requirements.'}
                      </p>
                      <div className="flex items-center justify-center gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() => {
                            userToggledFeedTabRef.current = true;
                            setActiveFeedTab('upskill');
                          }}
                          className="px-2 sm:px-3 py-1.5 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-bold cursor-pointer"
                        >
                          Open Upskill Courses
                        </button>
                        {serverOverallTotal > 0 && (
                          <button
                            type="button"
                            onClick={handleResetFilters}
                            className="px-2 sm:px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-bold cursor-pointer"
                          >
                            Reset Filters
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
                {paginatedVacancies.map((vacancy) => {
                  const hasApplied = appliedVacancyIds.has(vacancy.id);
                  const breakdown = vacancyMatchMap.get(vacancy.id);
                  const pipelineMatch = vacancy.pipelineMatch;
                  const analysis = vacancy.analysis;
                  const displayTitle = analysis?.job_title || cleanVacancyTitle(vacancy.title, vacancy.company);
                  const displayEmployer = analysis?.employer || vacancy.company;
                  const displayLocation = analysis?.location || `${vacancy.city}, ${vacancy.province}`;
                  const closingDateValue = analysis?.closing_date || vacancy.closingDate;
                  const isGateHalted = Boolean(
                    pipelineMatch?.qualificationGateHalted ||
                      breakdown?.qualificationGateHalted ||
                      (breakdown?.applyFourSections && !breakdown.applyFourSections.prerequisitesPassed)
                  );
                  const matchScore = isGateHalted
                    ? 0
                    : breakdown?.applyFourSections?.vacancyProfileComparison?.totalScore ??
                      breakdown?.applyFourSections?.totalScore ??
                      breakdown?.score ??
                      pipelineMatch?.sharePercentage ??
                      0;
                  const isVerifiedEmployer = isVerifiedEmployerLink(
                    displayEmployer,
                    vacancy.sourceUrl || vacancy.applicationUrl
                  );

                  const scoreToneClass = isGateHalted
                    ? 'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/80 dark:text-rose-300 dark:border-rose-800'
                    : matchScore >= 50
                    ? 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/80 dark:text-emerald-300 dark:border-emerald-800'
                    : matchScore >= 40
                    ? 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/80 dark:text-amber-300 dark:border-amber-800'
                    : 'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/80 dark:text-rose-300 dark:border-rose-800';

                  const barColorClass = isGateHalted
                    ? 'bg-rose-500'
                    : matchScore >= 50
                    ? 'bg-emerald-500'
                    : matchScore >= 40
                    ? 'bg-amber-500'
                    : 'bg-rose-500';

                  return (
                    <React.Fragment key={vacancy.id}>
                      <div
                        className="h-full bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-5 flex flex-col justify-between shadow-2xs hover:shadow-md transition-all relative overflow-hidden"
                      >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2 w-full flex-wrap">
                          <div className="flex items-center justify-start gap-1.5 flex-wrap">
                            {isVerifiedEmployer && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 rounded-md border border-emerald-200 dark:border-emerald-900 whitespace-nowrap">
                                <ShieldCheck className="w-3 h-3 shrink-0" />
                                <span>Verified</span>
                              </span>
                            )}
                            {vacancy.urgentHire && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-900 whitespace-nowrap">
                                Urgent Hire
                              </span>
                            )}
                          </div>
                          <div className="flex items-center justify-end ml-auto shrink-0">
                            {closingDateValue ? (() => {
                              const urg = getClosingDateUrgencyColor(closingDateValue);
                              return (
                                <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap ${urg.bg} ${urg.text} ${urg.border}`}>
                                  <Calendar className={`w-3 h-3 shrink-0 ${urg.iconColor}`} />
                                  <span>Closes {formatClosingDateLabel(closingDateValue)}</span>
                                </span>
                              );
                            })() : (
                              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                <Calendar className="w-3 h-3 shrink-0" />
                                <span>Closing date not stated</span>
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="min-w-0 space-y-1">
                          <h2 className="text-base sm:text-lg font-black text-blue-700 dark:text-blue-400 tracking-tight leading-snug">
                            {displayTitle}
                          </h2>
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <p className="text-xs font-extrabold text-emerald-700 dark:text-emerald-400 truncate">
                              {displayEmployer}
                            </p>
                            {(breakdown || hasMatchingSignals) && (
                              <span
                                className={`ml-auto shrink-0 inline-flex items-center text-[10.5px] font-extrabold px-2 py-0.5 rounded-md border whitespace-nowrap tabular-nums ${scoreToneClass}`}
                                title={
                                  isGateHalted
                                    ? 'Stopped at Prerequisites Gate — prerequisite requirement not met'
                                    : breakdown?.applyFourSections?.vacancyProfileComparison?.tooltipSummary
                                    ? breakdown.applyFourSections.vacancyProfileComparison.tooltipSummary
                                    : breakdown?.applyFourSections
                                    ? `Formal ${breakdown.applyFourSections.formalQualificationsCompliance.score}/30 · Workplace Tools ${breakdown.applyFourSections.roleSpecificCompetencies.score}/30 · Experience ${breakdown.applyFourSections.relevantExperienceTrackRecord.score}/25 · Aptitudes ${breakdown.applyFourSections.cultureAddValues.score}/15`
                                    : 'Scored out of 100% using Vacancy-Profile Comparison'
                                }
                              >
                                {isGateHalted ? 'Prerequisites Not Met (0%)' : `${matchScore}% Match`}
                              </span>
                            )}
                          </div>
                        </div>

                        {(breakdown || hasMatchingSignals) && (
                          <div className="w-full h-[3px] bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all duration-500 ${barColorClass}`}
                              style={{ width: `${Math.min(100, Math.max(6, matchScore))}%` }}
                            />
                          </div>
                        )}

                        <div className="space-y-1">
                          <div className="flex flex-col gap-1 text-xs text-slate-600 dark:text-slate-400">
                            <div className="flex items-center gap-1 min-w-0">
                              <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              <span className="truncate">{displayLocation}</span>
                            </div>
                            <div className="flex items-center gap-1 shrink-0 whitespace-nowrap font-medium text-slate-700 dark:text-slate-300">
                              <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              <span>{vacancy.workType} • {vacancy.employmentType}</span>
                            </div>
                          </div>

                          {vacancy.showSalaryOnListing !== false && (vacancy.verifiedSalaryDisplay || vacancy.salaryRange) && (
                            <div className="flex items-start gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                              <Banknote className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                              <span className="whitespace-pre-line">{formatSalaryBullets(vacancy.verifiedSalaryDisplay || vacancy.salaryRange)}</span>
                            </div>
                          )}

                          <VacancyInferredQualificationBox vacancy={vacancy} />
                        </div>

                        </div>

                      {/* Bottom actions: Details (left-aligned), Report errors (centre-aligned) & Apply / Apply with CV (right-aligned) */}
                      <div className="mt-2 pt-2.5 border-t border-slate-100 dark:border-slate-800/80 grid grid-cols-[1fr_auto_1fr] items-center gap-1.5">
                        <div className="justify-self-start">
                          <button
                            type="button"
                            onClick={() => handleOpenDetailModal(vacancy)}
                            className="px-2 sm:px-2.5 py-1.5 rounded-md text-[11px] font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1"
                          >
                            <FileText className="w-3 h-3" />
                            <span>Details</span>
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => setReportErrorModalVacancy(vacancy)}
                          className="justify-self-center px-2 py-1.5 rounded-md text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1"
                          title="Report error in this vacancy listing"
                        >
                          <AlertTriangle className="w-3 h-3" />
                          <span>Report errors</span>
                        </button>

                        <div className="flex items-center gap-2 justify-self-end">

                          {(vacancy.sourceUrl || vacancy.applicationUrl) ? (
                            <a
                              href={vacancy.sourceUrl || vacancy.applicationUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => {
                                setAppliedVacancyIds((prev) => new Set(prev).add(vacancy.id));
                              }}
                              className={`px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold flex items-center gap-1 shadow-xs transition-colors cursor-pointer whitespace-nowrap ${
                                hasApplied
                                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-900'
                                  : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                              }`}
                              title="Open application link"
                            >
                              <ExternalLink className="w-3 h-3" />
                              <span>{hasApplied ? 'Opened' : 'Apply'}</span>
                            </a>
                          ) : hasApplied ? (
                            <button
                              type="button"
                              disabled
                              className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-900 text-[11px] font-bold flex items-center gap-1 cursor-default whitespace-nowrap"
                            >
                              <Check className="w-3 h-3" />
                              <span>Applied</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleOpenApplyModal(vacancy)}
                              className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 shadow-xs transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <Send className="w-3 h-3" />
                              <span>Apply with CV</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                    </React.Fragment>
                  );
                })}
              </div>
            )}

            {/* Pagination Controls (10 per page + Next Page at end of list) */}
            {activeFeedTab === 'matches' && cvCompleted && totalMatchingCount > 0 && totalPages > 1 && (
              <div className="mt-6 pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                  Page <span className="font-bold text-slate-900 dark:text-white">{safeCurrentPage}</span> of{' '}
                  <span className="font-bold text-slate-900 dark:text-white">{totalPages}</span> · Showing{' '}
                  {(safeCurrentPage - 1) * VACANCIES_PER_PAGE + 1}–
                  {Math.min(safeCurrentPage * VACANCIES_PER_PAGE, totalMatchingCount)} of {totalMatchingCount}
                </p>

                <div className="flex items-center gap-1.5 ml-auto">
                  <button
                    type="button"
                    onClick={() => handleGoToPage(safeCurrentPage - 1)}
                    disabled={safeCurrentPage <= 1}
                    className="px-2 sm:px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    <ChevronLeft className="w-3 h-3" />
                    <span>Previous</span>
                  </button>

                  <div className="hidden sm:flex items-center gap-1">
                    {Array.from({ length: totalPages }, (_, i) => i + 1)
                      .filter((p) => p === 1 || p === totalPages || Math.abs(p - safeCurrentPage) <= 1)
                      .reduce<(number | 'ellipsis')[]>((acc, p, idx, arr) => {
                        if (idx > 0 && p - (arr[idx - 1] as number) > 1) {
                          acc.push('ellipsis');
                        }
                        acc.push(p);
                        return acc;
                      }, [])
                      .map((item, idx) =>
                        item === 'ellipsis' ? (
                          <span key={`ellipsis-${idx}`} className="px-1.5 text-xs text-slate-400 select-none">
                            …
                          </span>
                        ) : (
                          <button
                            key={item}
                            type="button"
                            onClick={() => handleGoToPage(item)}
                            className={`px-2 py-1.5 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                              item === safeCurrentPage
                                ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow-xs'
                                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                            }`}
                          >
                            {item}
                          </button>
                        )
                      )}
                  </div>

                  <button
                    type="button"
                    onClick={() => handleGoToPage(safeCurrentPage + 1)}
                    disabled={safeCurrentPage >= totalPages}
                    className="px-2 sm:px-3 py-1.5 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed text-[11px] font-bold flex items-center gap-1 shadow-xs cursor-pointer transition-colors"
                  >
                    <span>Next Page</span>
                    <ChevronRight className="w-3 h-3" />
                  </button>
                </div>
              </div>
            )}
              </>
            )}
          </main>
        </div>
      </div>

      {/* MODAL 1: Job Details Drawer */}
      {detailModalVacancy && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fadeIn">
          <div className="w-full max-w-4xl bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[90vh]">
            {/* Header */}
            <div className="p-6 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
              <div>
                <h2 className="text-[16.8px] font-black text-blue-700 dark:text-blue-400 tracking-tight leading-snug">
                  {cleanVacancyTitle(detailModalVacancy.title, detailModalVacancy.company, detailModalVacancy.sourceName)}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setDetailModalVacancy(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 cursor-pointer"
                aria-label="Close details"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Content Body: Vacancy Profile Summary, Prerequisites & 4-Section Match Score, Original Source Text, and Recruiter in charge */}
            <div className="p-6 overflow-y-auto space-y-5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              {/* 1. Role Match & Vacancy Breakdown */}
              {(() => {
                const detailMatch = vacancyMatchMap.get(detailModalVacancy.id);
                const detailFourScore = detailMatch?.applyFourSections;
                const detailGateHalted = Boolean(
                  detailMatch?.qualificationGateHalted ||
                    (detailFourScore && !detailFourScore.prerequisitesPassed)
                );
                const detailScoreValue = detailGateHalted
                  ? 0
                  : detailFourScore?.vacancyProfileComparison?.totalScore ??
                    detailFourScore?.totalScore ??
                    detailMatch?.score ??
                    0;

                return (
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700/80 space-y-3">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-xs font-extrabold text-slate-900 dark:text-white">
                        Role Match &amp; Vacancy Breakdown
                      </span>
                      {cvCompleted && detailMatch && (
                        <span
                          className={`text-[11px] font-extrabold tabular-nums px-2 py-0.5 rounded-md border ${
                            detailGateHalted
                              ? 'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/80 dark:text-rose-300 dark:border-rose-800'
                              : detailScoreValue >= 50
                              ? 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/80 dark:text-emerald-300 dark:border-emerald-800'
                              : 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/80 dark:text-amber-300 dark:border-amber-800'
                          }`}
                        >
                          {detailGateHalted ? 'Requirements Not Met (0%)' : `${detailScoreValue}% Match`}
                        </span>
                      )}
                    </div>

                    {(detailModalVacancy.referenceNumber ||
                      detailModalVacancy.department ||
                      detailModalVacancy.institution ||
                      detailModalVacancy.directorate ||
                      detailModalVacancy.numberOfPosts ||
                      detailModalVacancy.enquiries) && (
                      <div className="p-3 rounded-lg bg-white/90 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-700/80 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                        {detailModalVacancy.referenceNumber && (
                          <p><strong className="text-slate-900 dark:text-white">Reference Number: </strong>{detailModalVacancy.referenceNumber}</p>
                        )}
                        {detailModalVacancy.department && (
                          <p><strong className="text-slate-900 dark:text-white">Department: </strong>{detailModalVacancy.department}</p>
                        )}
                        {detailModalVacancy.institution && (
                          <p><strong className="text-slate-900 dark:text-white">Institution: </strong>{detailModalVacancy.institution}</p>
                        )}
                        {detailModalVacancy.directorate && (
                          <p><strong className="text-slate-900 dark:text-white">Directorate: </strong>{detailModalVacancy.directorate}</p>
                        )}
                        {detailModalVacancy.numberOfPosts && (
                          <p><strong className="text-slate-900 dark:text-white">Number of Posts: </strong>{detailModalVacancy.numberOfPosts}</p>
                        )}
                        {detailModalVacancy.employmentType && (
                          <p><strong className="text-slate-900 dark:text-white">Employment Type: </strong>{detailModalVacancy.employmentType}</p>
                        )}
                        {detailModalVacancy.enquiries && (
                          <p className="sm:col-span-2"><strong className="text-slate-900 dark:text-white">Enquiries: </strong>{detailModalVacancy.enquiries}</p>
                        )}
                      </div>
                    )}

                    {((detailModalVacancy.notes && detailModalVacancy.notes.length > 0) ||
                      (detailModalVacancy.contradictions && detailModalVacancy.contradictions.length > 0)) && (
                      <div className="p-3 rounded-lg bg-white/90 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-700/80 space-y-1 text-[11px]">
                        <p className="font-bold text-slate-900 dark:text-white">Notes</p>
                        <ul className="list-disc ml-4 space-y-0.5 text-slate-600 dark:text-slate-300">
                          {detailModalVacancy.contradictions?.map((c, idx) => (
                            <li key={`c-${idx}`} className="text-amber-700 dark:text-amber-300 font-medium">{c}</li>
                          ))}
                          {detailModalVacancy.notes?.map((note, idx) => (
                            <li key={`n-${idx}`}>{note}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/80">
                      <VacancyFourSectionsBlock
                        sections={
                          detailMatch?.structuredSections ||
                          extractVacancyStructuredSections(detailModalVacancy)
                        }
                        scoreBreakdown={detailFourScore}
                        qualificationRequirements={detailModalVacancy.qualificationRequirements}
                        advantageousRequirements={detailModalVacancy.advantageousRequirements}
                        extraSkills={[
                          ...(detailModalVacancy.skills || []),
                          ...(detailModalVacancy.requiredSkills || []),
                          ...(detailModalVacancy.niceToHaveSkills || []),
                        ]}
                        extraCompetencies={[
                          ...(detailModalVacancy.deducedRequirements?.domainCompetencies || []),
                          ...(detailModalVacancy.deducedRequirements?.skillsRequired || []),
                          ...(detailModalVacancy.extractedParameters?.skillsRequired?.hardAndTechnical || []),
                          ...(detailModalVacancy.extractedParameters?.skillsRequired?.toolsAndSoftware || []),
                          ...(detailModalVacancy.extractedParameters?.skillsRequired?.regulatoryKnowledge || []),
                        ]}
                        extraAptitudes={[
                          ...(detailModalVacancy.deducedRequirements?.aptitudes || []),
                          ...(detailModalVacancy.extractedParameters?.skillsRequired?.softAndBehavioral || []),
                        ]}
                        vacancyContext={extractInferenceParamsFromVacancy(detailModalVacancy)}
                        detailed
                      />
                    </div>
                  </div>
                );
              })()}

              {/* 3. Recruiter in charge */}
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-4">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Recruiter in charge
                  </p>
                  <p className="font-bold text-slate-900 dark:text-white">
                    {detailModalVacancy.recruiterName}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {detailModalVacancy.recruiterRole} • {detailModalVacancy.company}
                  </p>
                </div>
                {isVerifiedEmployerLink(detailModalVacancy.company, detailModalVacancy.applicationUrl) && (
                  <div className="text-right">
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Verified
                    </span>
                  </div>
                )}
              </div>

              {/* 4. Vacancy Profile Summary */}
              {(() => {
                const detailMatch = vacancyMatchMap.get(detailModalVacancy.id);
                return (
                  <VacancyProfileSummary
                    sections={
                      detailMatch?.structuredSections ||
                      extractVacancyStructuredSections(detailModalVacancy)
                    }
                    scoreBreakdown={detailMatch?.applyFourSections}
                    qualificationRequirements={detailModalVacancy.qualificationRequirements}
                    advantageousRequirements={detailModalVacancy.advantageousRequirements}
                    extraSkills={[
                      ...(detailModalVacancy.skills || []),
                      ...(detailModalVacancy.requiredSkills || []),
                      ...(detailModalVacancy.niceToHaveSkills || []),
                    ]}
                    extraCompetencies={[
                      ...(detailModalVacancy.deducedRequirements?.domainCompetencies || []),
                      ...(detailModalVacancy.deducedRequirements?.skillsRequired || []),
                      ...(detailModalVacancy.extractedParameters?.skillsRequired?.hardAndTechnical || []),
                      ...(detailModalVacancy.extractedParameters?.skillsRequired?.toolsAndSoftware || []),
                      ...(detailModalVacancy.extractedParameters?.skillsRequired?.regulatoryKnowledge || []),
                    ]}
                    extraAptitudes={[
                      ...(detailModalVacancy.deducedRequirements?.aptitudes || []),
                      ...(detailModalVacancy.extractedParameters?.skillsRequired?.softAndBehavioral || []),
                    ]}
                    vacancyContext={extractInferenceParamsFromVacancy(detailModalVacancy)}
                    candidateResume={effectiveResume || currentResume || null}
                  />
                );
              })()}
            </div>

            {/* Footer */}
            <div className="p-4 px-6 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-slate-50 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setDetailModalVacancy(null)}
                className="px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                Close
              </button>

              {detailModalVacancy.applicationUrl ? (
                <a
                  href={detailModalVacancy.applicationUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => {
                    setAppliedVacancyIds((prev) => new Set(prev).add(detailModalVacancy.id));
                  }}
                  className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 shadow-xs cursor-pointer"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Open Application</span>
                </a>
              ) : appliedVacancyIds.has(detailModalVacancy.id) ? (
                <span className="text-xs font-bold text-emerald-600 flex items-center gap-1.5">
                  <Check className="w-4 h-4" />
                  <span>Application already submitted</span>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    const vac = detailModalVacancy;
                    setDetailModalVacancy(null);
                    handleOpenApplyModal(vac);
                  }}
                  className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 shadow-xs cursor-pointer"
                >
                  <Send className="w-3 h-3" />
                  <span>Apply with spana CV</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Report Error */}
      {reportErrorModalVacancy && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-lg w-full p-6 space-y-5 shadow-2xl relative">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-black text-slate-900 dark:text-white flex items-center gap-2">
                  <AlertTriangle className="w-5 h-5 text-rose-500 shrink-0" />
                  <span>Report Error in Vacancy Listing</span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {cleanVacancyTitle(reportErrorModalVacancy.title, reportErrorModalVacancy.company)} • {reportErrorModalVacancy.company}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setReportErrorModalVacancy(null);
                  setReportErrorDescription('');
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Describe the error or discrepancy (e.g. incorrect closing date, wrong requirements, closed role):
                </label>
                <textarea
                  value={reportErrorDescription}
                  onChange={(e) => setReportErrorDescription(e.target.value)}
                  rows={4}
                  placeholder="Please detail what is incorrect or missing in this posting..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white text-xs focus:outline-none focus:ring-2 focus:ring-rose-500/20 resize-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setReportErrorModalVacancy(null);
                  setReportErrorDescription('');
                }}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!reportErrorDescription.trim()}
                onClick={() => {
                  showToast('✓ Error report submitted successfully. Admin review team will verify this listing.');
                  setReportErrorModalVacancy(null);
                  setReportErrorDescription('');
                }}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 shadow-md cursor-pointer transition-colors"
              >
                <Check className="w-4 h-4" />
                <span>Submit Report</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: Single Apply with spana CV Modal */}
      {applyModalVacancy && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fadeIn">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col">
            {/* Header */}
            <div className="p-5 sm:p-6 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
              <div>
                <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider">
                  One-Click Application
                </span>
                <h2 className="text-lg font-black text-slate-900 dark:text-white tracking-tight mt-0.5">
                  Apply for {cleanVacancyTitle(applyModalVacancy.title, applyModalVacancy.company, applyModalVacancy.sourceName)}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {applyModalVacancy.company} • {applyModalVacancy.city}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setApplyModalVacancy(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-300"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 sm:p-6 space-y-4 text-xs">
              {/* Profile Card being submitted */}
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-900 dark:text-white text-sm">
                    {applicantName}
                  </span>
                  <span className="text-[10px] font-bold text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60 px-2 py-0.5 rounded border border-blue-200 dark:border-blue-900">
                    Live spana CV
                  </span>
                </div>
                <p className="text-slate-600 dark:text-slate-400">
                  {applicantTitle} • {applicantEmail} • {applicantPhone}
                </p>
                <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-400 pt-1">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Verified credentials & formatted layout attached automatically</span>
                </div>
              </div>

              {/* Cover Note to Recruiter */}
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1.5">
                  Note to Recruiter ({applyModalVacancy.recruiterName})
                </label>
                <textarea
                  value={applicantNote}
                  onChange={(e) => setApplicantNote(e.target.value)}
                  rows={4}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  placeholder="Include a short introductory note or motivation..."
                />
              </div>

              <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-100 dark:border-blue-900/50 text-[11px] text-blue-900 dark:text-blue-300">
                Your application will be delivered straight to <span className="font-bold">{applyModalVacancy.recruiterEmail}</span> along with your full tailored PDF CV.
              </div>
            </div>

            {/* Footer */}
            <div className="p-4 px-6 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-slate-50 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setApplyModalVacancy(null)}
                className="px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={handleSubmitApplication}
                className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 shadow-xs transition-colors cursor-pointer"
              >
                <Send className="w-3 h-3" />
                <span>Submit Application</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: Edit Match Filters (allows user to tune qualification, role, skills, experience & salary filters) */}
      {isEditMatchFiltersOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fadeIn">
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[90vh]">
            <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
              <div>
                <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider flex items-center gap-1">
                  <Sliders className="w-3.5 h-3.5" />
                  <span>Match Criteria</span>
                </span>
                <h2 className="text-lg font-black text-slate-900 dark:text-white tracking-tight mt-0.5">
                  Edit Match Filters
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setIsEditMatchFiltersOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 cursor-pointer"
                aria-label="Close match filters"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto text-xs">
              {/* AI-Deduced CV Candidate Profile Summary (Mirrors Ideal Candidate fields) */}
              {effectiveDeducedProfile && (
                <div className="p-3 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/80 dark:border-blue-900/70 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-blue-800 dark:text-blue-300">
                      CV Candidate Profile (Matched vs Ideal Candidate)
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300">
                        {effectiveDeducedProfile.confidence} confidence
                      </span>
                    </div>
                  </div>
                  <p className="text-[11px] font-bold text-slate-800 dark:text-slate-100">
                    {effectiveDeducedProfile.fullJobTitle || effectiveDeducedProfile.actualFunctionalRole || applicantTitle}
                    {' · '}
                    {effectiveDeducedProfile.qualificationLevel}
                    {effectiveDeducedProfile.specialization
                      ? ` (${effectiveDeducedProfile.specialization})`
                      : ''}
                  </p>
                  <p className="text-[10.5px] text-slate-600 dark:text-slate-400">
                    Experience: <strong className="text-slate-700 dark:text-slate-200">{effectiveDeducedProfile.experienceLevel}</strong>
                    {effectiveDeducedProfile.province
                      ? ` · Location: ${[effectiveDeducedProfile.city, effectiveDeducedProfile.province].filter(Boolean).join(', ')}`
                      : ''}
                    {effectiveDeducedProfile.licenseRequired
                      ? ` · Licence: ${effectiveDeducedProfile.licenseRequired}`
                      : ''}
                  </p>
                  {effectiveDeducedProfile.alternativePhrasings && effectiveDeducedProfile.alternativePhrasings.length > 0 && (
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">
                      <strong className="text-slate-600 dark:text-slate-300">Equivalent Roles: </strong>
                      {effectiveDeducedProfile.alternativePhrasings.slice(0, 4).join(' · ')}
                    </p>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                    Role / Job Title
                  </label>
                  <input
                    data-compact-input="true"
                    type="text"
                    value={draftMatchFilters.roleTitle}
                    onChange={(e) =>
                      setDraftMatchFilters((prev) => ({ ...prev, roleTitle: e.target.value }))
                    }
                    placeholder="e.g. Cashier, Artisan, Clerk, Engineer"
                    className="w-full px-3 py-[6px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-['Plus_Jakarta_Sans'] font-bold tracking-tight text-[10px] placeholder:text-[10px] placeholder:font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                    Qualification Level
                  </label>
                  <select
                    data-compact-select="true"
                    value={draftMatchFilters.educationLevel}
                    onChange={(e) =>
                      setDraftMatchFilters((prev) => ({ ...prev, educationLevel: e.target.value }))
                    }
                    className="w-full px-3 py-[6px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-['Plus_Jakarta_Sans'] font-bold tracking-tight text-[10px] text-slate-900 dark:text-white focus:outline-none cursor-pointer"
                  >
                    {EDUCATIONAL_FILTER_LEVEL_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                    Field of Study / Specialization
                  </label>
                  <input
                    data-compact-input="true"
                    type="text"
                    value={draftMatchFilters.educationField}
                    onChange={(e) =>
                      setDraftMatchFilters((prev) => ({ ...prev, educationField: e.target.value }))
                    }
                    placeholder="e.g. Retail, Electrical, Accounting, IT"
                    className="w-full px-3 py-[6px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-['Plus_Jakarta_Sans'] font-bold tracking-tight text-[10px] placeholder:text-[10px] placeholder:font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                    Experience Level
                  </label>
                  <select
                    data-compact-select="true"
                    value={draftMatchFilters.experienceYears}
                    onChange={(e) =>
                      setDraftMatchFilters((prev) => ({ ...prev, experienceYears: e.target.value }))
                    }
                    className="w-full px-3 py-[6px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-['Plus_Jakarta_Sans'] font-bold tracking-tight text-[10px] text-slate-900 dark:text-white focus:outline-none cursor-pointer"
                  >
                    {EXPANDED_EXPERIENCE_LEVEL_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Editable Skills (Strictly separated from Certifications) */}
              <div>
                <label className="block text-[10px] font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                  Skills Used for Matching
                </label>
                <div className="flex items-center gap-2 mb-2">
                  <input
                    data-compact-input="true"
                    type="text"
                    value={newSkillInput}
                    onChange={(e) => setNewSkillInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && newSkillInput.trim()) {
                        e.preventDefault();
                        const s = newSkillInput.trim();
                        if (!draftMatchFilters.skills.includes(s)) {
                          setDraftMatchFilters((prev) => ({ ...prev, skills: [...prev.skills, s] }));
                        }
                        setNewSkillInput('');
                      }
                    }}
                    placeholder="Add a technical/workplace skill (e.g. Excel, POS, Sage, Python) & press Enter"
                    className="flex-1 px-3 py-[6px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-['Plus_Jakarta_Sans'] font-bold tracking-tight text-[10px] placeholder:text-[10px] placeholder:font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const s = newSkillInput.trim();
                      if (s && !draftMatchFilters.skills.includes(s)) {
                        setDraftMatchFilters((prev) => ({ ...prev, skills: [...prev.skills, s] }));
                      }
                      setNewSkillInput('');
                    }}
                    className="px-3 py-[6px] rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add</span>
                  </button>
                </div>

                {draftMatchFilters.skills.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {draftMatchFilters.skills.map((skill, idx) => (
                      <span
                        key={`${skill}-${idx}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-semibold"
                      >
                        <span>{skill}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setDraftMatchFilters((prev) => ({
                              ...prev,
                              skills: prev.skills.filter((_, i) => i !== idx),
                            }))
                          }
                          className="text-emerald-600 hover:text-rose-600 cursor-pointer"
                          aria-label={`Remove ${skill}`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Editable Certifications & Licences (Separate from Skills) */}
              <div>
                <label className="block text-[10px] font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                  Certifications Used for Matching
                </label>
                <div className="flex items-center gap-2 mb-2">
                  <input
                    data-compact-input="true"
                    type="text"
                    value={newCertificationInput}
                    onChange={(e) => setNewCertificationInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && newCertificationInput.trim()) {
                        e.preventDefault();
                        const c = newCertificationInput.trim();
                        const existing = draftMatchFilters.certifications || [];
                        if (!existing.includes(c)) {
                          setDraftMatchFilters((prev) => ({ ...prev, certifications: [...existing, c] }));
                        }
                        setNewCertificationInput('');
                      }
                    }}
                    placeholder="Add a certification / licence (e.g. PSIRA, SAMTRAC, Red Seal, PrDP, CompTIA)"
                    className="flex-1 px-3 py-[6px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-['Plus_Jakarta_Sans'] font-bold tracking-tight text-[10px] placeholder:text-[10px] placeholder:font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const c = newCertificationInput.trim();
                      const existing = draftMatchFilters.certifications || [];
                      if (c && !existing.includes(c)) {
                        setDraftMatchFilters((prev) => ({ ...prev, certifications: [...existing, c] }));
                      }
                      setNewCertificationInput('');
                    }}
                    className="px-3 py-[6px] rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add</span>
                  </button>
                </div>

                {(draftMatchFilters.certifications || []).length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {(draftMatchFilters.certifications || []).map((cert, idx) => (
                      <span
                        key={`${cert}-${idx}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 font-semibold"
                      >
                        <span>{cert}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setDraftMatchFilters((prev) => ({
                              ...prev,
                              certifications: (prev.certifications || []).filter((_, i) => i !== idx),
                            }))
                          }
                          className="text-amber-600 hover:text-rose-600 cursor-pointer"
                          aria-label={`Remove ${cert}`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Editable Aptitudes (Matched with AI-Deduced Role Aptitudes) */}
              <div>
                <label className="block text-[10px] font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                  Aptitudes Used for Matching
                </label>
                <div className="flex items-center gap-2 mb-2">
                  <input
                    data-compact-input="true"
                    type="text"
                    value={newAptitudeInput}
                    onChange={(e) => setNewAptitudeInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && newAptitudeInput.trim()) {
                        e.preventDefault();
                        const a = newAptitudeInput.trim();
                        const existing = draftMatchFilters.aptitudes || [];
                        if (!existing.includes(a)) {
                          setDraftMatchFilters((prev) => ({ ...prev, aptitudes: [...existing, a] }));
                        }
                        setNewAptitudeInput('');
                      }
                    }}
                    placeholder="Add an aptitude (e.g. Attention to Detail, Fast Learner, Time Management)"
                    className="flex-1 px-3 py-[6px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-['Plus_Jakarta_Sans'] font-bold tracking-tight text-[10px] placeholder:text-[10px] placeholder:font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const a = newAptitudeInput.trim();
                      const existing = draftMatchFilters.aptitudes || [];
                      if (a && !existing.includes(a)) {
                        setDraftMatchFilters((prev) => ({ ...prev, aptitudes: [...existing, a] }));
                      }
                      setNewAptitudeInput('');
                    }}
                    className="px-3 py-[6px] rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add</span>
                  </button>
                </div>

                {(draftMatchFilters.aptitudes || []).length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {(draftMatchFilters.aptitudes || []).map((apt, idx) => (
                      <span
                        key={`${apt}-${idx}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 border border-blue-200 dark:border-blue-800 font-semibold"
                      >
                        <span>{apt}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setDraftMatchFilters((prev) => ({
                              ...prev,
                              aptitudes: (prev.aptitudes || []).filter((_, i) => i !== idx),
                            }))
                          }
                          className="text-blue-600 hover:text-rose-600 cursor-pointer"
                          aria-label={`Remove ${apt}`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Location, Salary & Role Filters */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                    Province
                  </label>
                  <select
                    data-compact-select="true"
                    value={draftProvinceFilter}
                    onChange={(e) => setDraftProvinceFilter(e.target.value)}
                    className="w-full px-3 py-[6px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-['Plus_Jakarta_Sans'] font-bold tracking-tight text-[10px] text-slate-900 dark:text-white cursor-pointer"
                  >
                    {SA_PROVINCES.map((p) => (
                      <option key={p} value={p}>
                        {p === 'All' ? 'All 9 SA Provinces & Remote' : p}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                    Salary Range
                  </label>
                  <select
                    data-compact-select="true"
                    value={draftSalaryFilter}
                    onChange={(e) => setDraftSalaryFilter(e.target.value)}
                    className="w-full px-3 py-[6px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-['Plus_Jakarta_Sans'] font-bold tracking-tight text-[10px] text-slate-900 dark:text-white cursor-pointer"
                  >
                    {SALARY_RANGE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                    Industry
                  </label>
                  <select
                    data-compact-select="true"
                    value={draftIndustryFilter}
                    onChange={(e) => setDraftIndustryFilter(e.target.value)}
                    className="w-full px-3 py-[6px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-['Plus_Jakarta_Sans'] font-bold tracking-tight text-[10px] text-slate-900 dark:text-white cursor-pointer"
                  >
                    {industryOptions.map((ind) => (
                      <option key={ind} value={ind}>
                        {ind === 'All' ? 'All Industries' : ind}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                    Job Level
                  </label>
                  <select
                    data-compact-select="true"
                    value={draftJobLevelFilter}
                    onChange={(e) => setDraftJobLevelFilter(e.target.value)}
                    className="w-full px-3 py-[6px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-['Plus_Jakarta_Sans'] font-bold tracking-tight text-[10px] text-slate-900 dark:text-white cursor-pointer"
                  >
                    {JOB_LEVELS.map((lvl) => (
                      <option key={lvl} value={lvl}>
                        {lvl === 'All' ? 'All Levels' : lvl}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="p-4 px-5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  setMatchFilterOverrides(null);
                  setDraftMatchFilters(deriveDefaultMatchFilters());
                  setDraftProvinceFilter('All');
                  setDraftSalaryFilter('All');
                  setDraftIndustryFilter('All');
                  setDraftJobLevelFilter('All');
                  setSelectedProvince('All');
                  setSelectedSalaryRange('All');
                  setSelectedIndustry('All');
                  setSelectedJobLevel('All');
                  setIsEditMatchFiltersOpen(false);
                }}
                className="px-2 sm:px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 cursor-pointer flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsEditMatchFiltersOpen(false)}
                  className="px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold text-slate-600 dark:text-slate-400 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMatchFilterOverrides({ ...draftMatchFilters });
                    setSelectedProvince(draftProvinceFilter);
                    setSelectedSalaryRange(draftSalaryFilter);
                    setSelectedIndustry(draftIndustryFilter);
                    setSelectedJobLevel(draftJobLevelFilter);
                    setIsEditMatchFiltersOpen(false);
                  }}
                  className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 shadow-xs cursor-pointer"
                >
                  <Check className="w-3 h-3" />
                  <span>Apply</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 5: Candidate Profile (Structured under the exact 4 matching subheadings) */}
      {isCandidateProfileModalOpen && effectiveDeducedProfile && (() => {
        const cp = effectiveDeducedProfile;
        const cs = cp.structuredSections || buildCandidateStructuredSections(effectiveResume, cp);
        const roleHeading = cp.fullJobTitle || cp.actualFunctionalRole || applicantTitle || 'South African Professional';
        const locationSummary = [cp.city, cp.province].filter(Boolean).join(', ') || 'South Africa';
        const langList = Array.isArray(cp.languages) ? cp.languages : [];

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fadeIn"
            onClick={() => setIsCandidateProfileModalOpen(false)}
          >
            <div
              className="w-full max-w-2xl bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[90vh]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-6 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>Your CV Candidate Profile</span>
                  </div>
                  <h2 className="text-[16.8px] font-black text-slate-900 dark:text-white tracking-tight leading-snug">
                    {roleHeading}
                  </h2>
                  <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    {locationSummary} · {cp.experienceLevel}
                    {cp.specialization ? ` · ${cp.specialization}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsCandidateProfileModalOpen(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 cursor-pointer"
                  aria-label="Close candidate profile"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-6 overflow-y-auto space-y-5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/70 space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <h3 className="font-bold text-slate-900 dark:text-white text-sm">
                      Apply Matching Benchmark (8-Tier Prerequisites + 30/30/25/15 Scoring)
                    </h3>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300">
                      {cp.confidence} confidence
                    </span>
                  </div>
                  <p className="text-slate-700 dark:text-slate-200">
                    {cp.weighingRationale ||
                      `Evaluated across sequential 8-tier Qualification Prerequisites first, then scored on Formal Qualifications & Compliance (30%), Workplace Tools (30%), Relevant Experience & Track Record (25%), and Aptitudes & Values Alignment (15%).`}
                  </p>
                  {cp.alternativePhrasings && cp.alternativePhrasings.length > 0 && (
                    <p className="text-[11px] text-slate-600 dark:text-slate-300">
                      <strong className="text-slate-800 dark:text-slate-100">Matched Role Equivalents: </strong>
                      {cp.alternativePhrasings.join(' · ')}
                    </p>
                  )}
                </div>

                {/* 1. Prerequisites */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <h3 className="font-bold text-slate-900 dark:text-white text-sm flex items-center gap-1.5">
                      <GraduationCap className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      <span>REQUIREMENTS</span>
                    </h3>
                    <span className="text-[10.5px] font-bold text-slate-600 dark:text-slate-300">
                      {cs.prerequisites.formalComplianceSummary}
                    </span>
                  </div>
                  <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {cs.prerequisites.qualificationLevels.map((tier) => (
                      <li
                        key={tier.key}
                        className={`p-2 rounded-lg border text-[11px] space-y-0.5 ${
                          tier.held
                            ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/70'
                            : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200/80 dark:border-slate-700/70'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="font-bold text-slate-900 dark:text-white">
                            {tier.label}
                          </span>
                          <span
                            className={`text-[10px] font-extrabold ${
                              tier.held
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-slate-400 dark:text-slate-500'
                            }`}
                          >
                            {tier.held ? 'Held' : 'Not held'}
                          </span>
                        </div>
                        {tier.held && tier.evidenceText && (
                          <p className="text-[10.5px] text-slate-600 dark:text-slate-300 truncate" title={tier.evidenceText}>
                            {tier.evidenceText}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                  {(cs.prerequisites.registrationsAndLicences.length > 0 || cp.licenseRequired || langList.length > 0) && (
                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/70 space-y-1 text-[11px]">
                      {cs.prerequisites.registrationsAndLicences.length > 0 && (
                        <p>
                          <strong className="text-slate-900 dark:text-white">Statutory Registrations &amp; Certifications: </strong>
                          {cs.prerequisites.registrationsAndLicences.join(' · ')}
                        </p>
                      )}
                      {cp.licenseRequired && (
                        <p className="flex items-center gap-1.5">
                          <Car className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          <span>
                            <strong className="text-slate-900 dark:text-white">Driver’s Licence: </strong>
                            {cp.licenseRequired}
                          </span>
                        </p>
                      )}
                      {langList.length > 0 && (
                        <p className="flex items-center gap-1.5">
                          <Globe className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          <span>
                            <strong className="text-slate-900 dark:text-white">Languages: </strong>
                            {langList.join(' · ')}
                          </span>
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* 2. Workplace Tools */}
                <div className="space-y-2">
                  <h3 className="font-bold text-slate-900 dark:text-white text-sm flex items-center gap-1.5">
                    <Award className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <span>Workplace Tools</span>
                  </h3>
                  {cs.roleSpecificCompetencies.items.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {cs.roleSpecificCompetencies.items.map((skill, idx) => (
                        <span
                          key={`${skill}-${idx}`}
                          className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700"
                        >
                          {skill}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/70 text-slate-500 dark:text-slate-400">
                      No workplace tools or technical skills extracted yet.
                    </p>
                  )}
                </div>

                {/* 3. Relevant Experience & Track Record */}
                <div className="space-y-1.5">
                  <h3 className="font-bold text-slate-900 dark:text-white text-sm flex items-center gap-1.5">
                    <Briefcase className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <span>Relevant Experience &amp; Track Record</span>
                  </h3>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/70 space-y-1.5">
                    <p className="font-semibold text-slate-800 dark:text-slate-100">
                      {cs.relevantExperience.summary}
                      {typeof cs.relevantExperience.totalYears === 'number' && cs.relevantExperience.totalYears > 0
                        ? ` (${cs.relevantExperience.totalYears} ${cs.relevantExperience.totalYears === 1 ? 'year' : 'years'} documented)`
                        : ''}
                    </p>
                    {cs.relevantExperience.roles.length > 0 && (
                      <p className="text-[11px] text-slate-600 dark:text-slate-300">
                        <strong className="text-slate-800 dark:text-slate-100">Roles Held: </strong>
                        {cs.relevantExperience.roles.join(' · ')}
                      </p>
                    )}
                    {cs.relevantExperience.trackRecord.length > 0 && (
                      <ul className="list-disc ml-4 space-y-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                        {cs.relevantExperience.trackRecord.slice(0, 5).map((tr, i) => (
                          <li key={i}>{tr}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                {/* 4. Aptitudes & Values Alignment */}
                <div className="space-y-2">
                  <h3 className="font-bold text-slate-900 dark:text-white text-sm flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <span>Aptitudes &amp; Values Alignment</span>
                  </h3>
                  {cs.cultureAddAndValues.items.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {cs.cultureAddAndValues.items.map((attr, idx) => (
                        <span
                          key={`${attr}-${idx}`}
                          className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border border-emerald-200/80 dark:border-emerald-800/70"
                        >
                          {attr}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/70 text-slate-500 dark:text-slate-400">
                      Add soft skills, interpersonal strengths, or values in your CV Builder to enrich Aptitudes alignment.
                    </p>
                  )}
                </div>
              </div>

              <div className="p-4 px-6 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50 dark:bg-slate-900">
                <button
                  type="button"
                  onClick={() => {
                    setIsCandidateProfileModalOpen(false);
                    handleOpenEditMatchFilters();
                  }}
                  className="px-2 sm:px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1 cursor-pointer"
                >
                  <Sliders className="w-3 h-3" />
                  <span>Edit Match Filters</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsCandidateProfileModalOpen(false)}
                  className="px-2 sm:px-3 py-1.5 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-bold cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Bottom-left Scroll to Top button in Apply (visible only after scrolling down) */}
      {showScrollTop && (
        <button
          type="button"
          onClick={() => {
            scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
            if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className="no-print fixed bottom-5 left-5 z-40 px-2 sm:px-3 py-1.5 rounded-md bg-slate-900/90 dark:bg-white/95 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-100 shadow-lg border border-slate-700/60 dark:border-slate-200 text-[11px] font-bold flex items-center gap-1 backdrop-blur-sm transition-all cursor-pointer animate-fadeIn"
          title="Scroll to top"
          aria-label="Scroll to top"
        >
          <ArrowUp className="w-3 h-3" />
          <span className="hidden sm:inline">Top</span>
        </button>
      )}
    </div>
  );
};
