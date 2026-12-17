import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Search,
  ExternalLink,
  MapPin,
  RefreshCw,
  AlertCircle,
  Loader2,
  SlidersHorizontal,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Filter,
  RotateCcw,
  X,
  Check,
  CheckCircle2,
  Building2,
  Calendar,
  ArrowUp,
  Banknote,
  Clock,
  GraduationCap,
  AlertTriangle,
  ShieldCheck,
  Users,
  Briefcase,
  Award,
  Car,
  Languages,
  UserCheck,
  FileText,
} from 'lucide-react';
import type { JobVacancy } from '../types/vacancy';
import type { ResumeData } from '../types/resume';
import { SALARY_RANGE_OPTIONS, formatSalaryBullets, matchesSalaryRange } from '../utils/salaryFilter';
import { isVerifiedEmployerLink } from '../utils/directJobUrl';
import { getClosingDateUrgencyColor } from '../utils/closingDateUrgency';
import {
  buildVacancyDeductionSummary,
  cleanVacancyTitle,
  convertExploreFeedItemToJobVacancy,
  formatClosingDateLabel,
  readOfflineVacanciesCache,
  sanitizeVacancyText,
  writeOfflineVacanciesCache,
} from '../utils/vacancyDeductionSummary';
import type { PublicAdStripItem } from './AdStrip';
import { VacancyFourSectionsBlock } from './VacancyFourSectionsBlock';
import { VacancyProfileSummary } from './VacancyProfileSummary';
import type { AuthUser } from '../types/auth';
import {
  SA_UNIVERSITIES_DIRECTORY,
  SA_COLLEGES_DIRECTORY,
  SA_SCHOOLS_DIRECTORY,
  SA_COLLEGE_COURSES,
  SA_UNIVERSITY_QUALIFICATION_LEVELS,
  SA_POSTGRADUATE_PROGRAMME_LEVELS,
} from '../data/saInstitutionsCourses';

function getStatedClosingDate(raw?: string): string | null {
  const clean = String(raw || '').trim();
  if (!clean) return null;
  if (/^(open|ongoing|continuous|rolling|tba|tbd|n\/a|none|not\s+stated|unknown)$/i.test(clean)) {
    return null;
  }
  return clean;
}

interface SaFeedItem {
  id: string;
  companyName: string;
  type: 'Hiring' | 'Training & Learnership';
  industry: string;
  province: string;
  city: string;
  workType?: 'On-site' | 'Hybrid' | 'Remote';
  employmentType?: string;
  referenceNumber?: string;
  department?: string;
  institution?: string;
  directorate?: string;
  numberOfPosts?: string | number;
  advantageousRequirements?: string[];
  notes?: string[];
  enquiries?: string;
  contradictions?: string[];
  fullJobTitle?: string;
  programmeTitle: string;
  description: string;
  eligibility: string;
  stipendOrSalary: string;
  salaryVerificationStatus?: 'Verified' | 'Estimated';
  showSalaryOnListing?: boolean;
  verifiedSalaryDisplay?: string | null;
  salaryFilterMonthlyZar?: number;
  salaryFilterBadgeLabel?: 'Verified' | 'Estimated';
  educationRequired?: string;
  minimumQualification?: string;
  experienceRequired?: string;
  licenseRequired?: string;
  qualificationsUnclear?: boolean;
  skills?: string[];
  certifications?: string[];
  aptitudes?: string[];
  requirements?: string[];
  responsibilities?: string[];
  deducedRequirements?: JobVacancy['deducedRequirements'];
  extractedParameters?: JobVacancy['extractedParameters'];
  structuredSections?: JobVacancy['structuredSections'];
  qualificationRequirements?: JobVacancy['qualificationRequirements'];
  actualFunctionalRole?: string;
  roleTwistDetected?: boolean;
  applicationUrl: string;
  sourceUrl?: string;
  originalText?: string;
  originalTextSource?: 'source_url' | 'listing_page' | 'table_row';
  sourceScrapedAt?: string;
  analysis?: JobVacancy['analysis'];
  sourceName: string;
  updatedAt: string;
  closingDate?: string;
  urgentHire?: boolean;
}

interface ExplorePersonCard {
  id: string;
  displayName: string;
  headline: string;
  city: string;
  province: string;
  highestQualification: string;
  institution: string;
  experienceCount: number;
  drivingLicense: string;
  skills: string[];
  certifications: string[];
  languages: Array<{ name: string; proficiency: string }>;
  summary: string;
  verifiedProfile: boolean;
  verificationLabel: string;
  availability: string;
  workHistory: Array<{
    role: string;
    company: string;
    startDate: string;
    endDate: string;
    highlights: string[];
  }>;
  educationHistory: Array<{
    qualification: string;
    institution: string;
    year: string;
    endorsement?: string;
  }>;
  publicLinks?: {
    github?: string;
    website?: string;
  };
  updatedAt: string;
}

interface ExploreInstitutionCard {
  id: string;
  name: string;
  category: 'university' | 'college' | 'school';
  typeLabel: string;
  subCategory: string;
  province: string;
  aliases: string[];
  programmes: string[];
}

function buildLocalInstitutionsDirectory(): ExploreInstitutionCard[] {
  return [
    ...SA_UNIVERSITIES_DIRECTORY,
    ...SA_COLLEGES_DIRECTORY,
    ...SA_SCHOOLS_DIRECTORY,
  ].map((entry, idx) => {
    const cat = entry.category === 'university' || entry.category === 'college' ? entry.category : 'school';
    const defaultProgrammes =
      cat === 'university'
        ? [...SA_UNIVERSITY_QUALIFICATION_LEVELS.slice(0, 5), ...SA_POSTGRADUATE_PROGRAMME_LEVELS.slice(0, 3)]
        : cat === 'college'
        ? SA_COLLEGE_COURSES.slice(0, 8).map((c) => c.name)
        : [
            'National Senior Certificate (NSC / Matric)',
            'Mathematics & Physical Sciences Stream',
            'Accounting & Commerce Stream',
            'Humanities & Languages Stream',
          ];
    return {
      id: `inst-${cat}-${idx + 1}`,
      name: entry.name,
      category: cat,
      typeLabel:
        cat === 'university'
          ? 'University'
          : cat === 'college'
          ? 'TVET & Private College'
          : 'High / Secondary School',
      subCategory: entry.subCategory,
      province: entry.province || 'National',
      aliases: entry.aliases || [],
      programmes: defaultProgrammes,
    };
  });
}

function convertJobVacancyToFeedItem(v: JobVacancy): SaFeedItem {
  const isLearnership = /learnership|internship|apprenticeship|training/i.test(String(v.employmentType || ''));
  return {
    id: v.id,
    companyName: v.analysis?.employer || v.company,
    type: isLearnership ? 'Training & Learnership' : 'Hiring',
    industry: v.industry || 'General',
    province: v.province || 'National',
    city: v.city || v.province || 'South Africa',
    workType: v.workType || 'On-site',
    employmentType: v.employmentType || 'Not specified',
    ...(v.referenceNumber ? { referenceNumber: v.referenceNumber } : {}),
    ...(v.department ? { department: v.department } : {}),
    ...(v.institution ? { institution: v.institution } : {}),
    ...(v.directorate ? { directorate: v.directorate } : {}),
    ...(v.numberOfPosts ? { numberOfPosts: v.numberOfPosts } : {}),
    ...(v.advantageousRequirements?.length ? { advantageousRequirements: v.advantageousRequirements } : {}),
    ...(v.notes?.length ? { notes: v.notes } : {}),
    ...(v.enquiries ? { enquiries: v.enquiries } : {}),
    ...(v.contradictions?.length ? { contradictions: v.contradictions } : {}),
    fullJobTitle: v.analysis?.job_title || v.title,
    programmeTitle: v.title,
    description: v.description || '',
    eligibility: v.educationRequired || v.minimumQualification || '',
    stipendOrSalary: v.verifiedSalaryDisplay || v.salaryRange || '',
    salaryVerificationStatus: v.salaryVerificationStatus,
    showSalaryOnListing: v.showSalaryOnListing,
    verifiedSalaryDisplay: v.verifiedSalaryDisplay,
    salaryFilterMonthlyZar: v.salaryFilterMonthlyZar,
    salaryFilterBadgeLabel: v.salaryFilterBadgeLabel,
    educationRequired: v.educationRequired,
    minimumQualification: v.minimumQualification,
    experienceRequired: v.experienceRequired,
    licenseRequired: v.licenseRequired,
    qualificationsUnclear: v.qualificationsUnclear,
    skills: v.skills,
    requirements: v.requirements,
    responsibilities: v.responsibilities,
    deducedRequirements: v.deducedRequirements,
    extractedParameters: v.extractedParameters,
    structuredSections: v.structuredSections,
    qualificationRequirements: v.qualificationRequirements,
    actualFunctionalRole: v.actualFunctionalRole,
    roleTwistDetected: v.roleTwistDetected,
    applicationUrl: v.applicationUrl || v.sourceUrl || '',
    sourceUrl: v.sourceUrl || v.applicationUrl || '',
    originalText: v.originalText,
    originalTextSource: v.originalTextSource,
    sourceScrapedAt: v.sourceScrapedAt,
    analysis: v.analysis,
    sourceName: v.company,
    updatedAt: v.postedDate || 'Recent',
    closingDate: v.analysis?.closing_date || v.closingDate,
    urgentHire: v.urgentHire,
  };
}

interface CompaniesPortalProps {
  vacancies?: JobVacancy[];
  onVacanciesLoaded?: (vacancies: JobVacancy[]) => void;
  onSwitchToApply?: () => void;
  onSwitchToBuild?: () => void;
  currentResume?: ResumeData | null;
  authUser?: AuthUser | null;
  authToken?: string | null;
  onOpenAdvertise?: (placement: 'explore' | 'apply', slotPosition?: number) => void;
  onOpenBidModal?: (ad: PublicAdStripItem) => void;
  adSlotsRefreshSeq?: number;
}

const SA_PROVINCE_OPTIONS = [
  'All',
  'Gauteng',
  'Western Cape',
  'KwaZulu-Natal',
  'Eastern Cape',
  'Limpopo',
  'Mpumalanga',
  'Free State',
  'North West',
  'Northern Cape',
  'Remote',
];

const POSTS_PER_PAGE = 10;

export const CompaniesPortal: React.FC<CompaniesPortalProps> = ({
  vacancies: externalVacanciesProp,
  onVacanciesLoaded,
  onSwitchToApply,
  onSwitchToBuild,
  currentResume,
  authUser,
}) => {
  const [feedItems, setFeedItems] = useState<SaFeedItem[]>([]);
  const [peopleItems, setPeopleItems] = useState<ExplorePersonCard[]>([]);
  const [institutionItems, setInstitutionItems] = useState<ExploreInstitutionCard[]>([]);
  const [totalItems, setTotalItems] = useState<number>(0);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [facetIndustries, setFacetIndustries] = useState<string[]>([]);

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedType, setSelectedType] = useState<'vacancies' | 'people' | 'institutions'>('vacancies');
  const [selectedInstitutionCategory, setSelectedInstitutionCategory] = useState<'All' | 'university' | 'college' | 'school'>('All');
  const [selectedProvince, setSelectedProvince] = useState<string>('All');
  const [selectedIndustry, setSelectedIndustry] = useState<string>('All');
  const [selectedSalaryRange, setSelectedSalaryRange] = useState<string>('All');
  const [showFilters, setShowFilters] = useState<boolean>(false);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [detailItem, setDetailItem] = useState<SaFeedItem | null>(null);
  const [detailPerson, setDetailPerson] = useState<ExplorePersonCard | null>(null);
  const [detailInstitution, setDetailInstitution] = useState<ExploreInstitutionCard | null>(null);
  const [reportErrorTarget, setReportErrorTarget] = useState<{ title: string; subtitle: string; kind?: 'listing' | 'profile' } | null>(null);
  const [reportErrorDescription, setReportErrorDescription] = useState<string>('');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4000);
  };
  const [showScrollTop, setShowScrollTop] = useState<boolean>(false);
  const [showTypeToggle, setShowTypeToggle] = useState<boolean>(true);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const lastScrollTopRef = useRef<number>(0);
  const showTypeToggleRef = useRef<boolean>(true);
  showTypeToggleRef.current = showTypeToggle;
  const upwardScrollCountRef = useRef<number>(0);
  const upwardScrollDeltaAccumRef = useRef<number>(0);
  const lastUpwardGestureTsRef = useRef<number>(0);
  const lastWheelTriggerTsRef = useRef<number>(0);
  const toggleTransitionLockUntilRef = useRef<number>(0);

  const onVacanciesLoadedRef = useRef(onVacanciesLoaded);
  onVacanciesLoadedRef.current = onVacanciesLoaded;
  const externalVacanciesRef = useRef(externalVacanciesProp);
  externalVacanciesRef.current = externalVacanciesProp;

  const isAdminUser = Boolean(
    authUser && (authUser.role === 'admin' || authUser.isMasterAdmin || authUser.email === 'f.masingi@gmail.com')
  );

  const handleOpenDetails = useCallback((item: SaFeedItem) => {
    setDetailItem(item);
    const hasSrcUrl = Boolean(item.sourceUrl || item.applicationUrl);
    if (
      item.id.startsWith('portal-explore-') &&
      hasSrcUrl &&
      item.originalTextSource !== 'source_url'
    ) {
      void fetch(`/api/scraper/vacancies/${encodeURIComponent(item.id)}/rescrape-source`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force: false }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          const fresh = data?.vacancy;
          if (!fresh || !fresh.originalText) return;
          const patch: Partial<SaFeedItem> = {
            originalText: fresh.originalText,
            originalTextSource: fresh.originalTextSource || 'source_url',
            sourceScrapedAt: fresh.sourceScrapedAt,
            sourceUrl: fresh.sourceUrl || item.sourceUrl,
            analysis: fresh.analysis || item.analysis,
            structuredSections: fresh.structuredSections || item.structuredSections,
            deducedRequirements: fresh.deducedRequirements || item.deducedRequirements,
            qualificationRequirements: fresh.qualificationRequirements || item.qualificationRequirements,
          };
          const mergedItem = { ...item, ...patch };
          const convertedUpdated = convertExploreFeedItemToJobVacancy(mergedItem);
          writeOfflineVacanciesCache([convertedUpdated]);
          setDetailItem((prev) => (prev && prev.id === item.id ? { ...prev, ...patch } : prev));
          setFeedItems((prev) => {
            const nextList = prev.map((row) => (row.id === item.id ? { ...row, ...patch } : row));
            onVacanciesLoadedRef.current?.(nextList.map(convertExploreFeedItemToJobVacancy));
            return nextList;
          });
        })
        .catch(() => undefined);
    }
  }, []);

  const registerUpwardScrollGesture = () => {
    const now = Date.now();
    if (now < toggleTransitionLockUntilRef.current) return;
    if (showTypeToggleRef.current) return;
    if (now - lastUpwardGestureTsRef.current >= 140) {
      upwardScrollCountRef.current += 1;
      lastUpwardGestureTsRef.current = now;
      if (upwardScrollCountRef.current >= 3) {
        upwardScrollCountRef.current = 0;
        upwardScrollDeltaAccumRef.current = 0;
        toggleTransitionLockUntilRef.current = now + 420;
        setShowTypeToggle(true);
      }
    }
  };

  const handleExploreWheel = (deltaY: number) => {
    const container = scrollContainerRef.current;
    const scrollTop = container ? container.scrollTop : lastScrollTopRef.current;
    if (scrollTop <= 140) {
      upwardScrollCountRef.current = 0;
      upwardScrollDeltaAccumRef.current = 0;
      return;
    }
    if (Date.now() < toggleTransitionLockUntilRef.current) return;
    if (deltaY > 6) {
      upwardScrollCountRef.current = 0;
      upwardScrollDeltaAccumRef.current = 0;
    } else if (deltaY < -6 && !showTypeToggleRef.current) {
      lastWheelTriggerTsRef.current = Date.now();
      registerUpwardScrollGesture();
    }
  };

  const handleExploreScroll = (scrollTop: number) => {
    const now = Date.now();
    const isPastDelay = scrollTop > 220;
    setShowScrollTop(isPastDelay);

    const delta = scrollTop - lastScrollTopRef.current;
    lastScrollTopRef.current = scrollTop;

    if (scrollTop <= 140) {
      upwardScrollCountRef.current = 0;
      upwardScrollDeltaAccumRef.current = 0;
      if (!showTypeToggleRef.current) {
        toggleTransitionLockUntilRef.current = now + 420;
        setShowTypeToggle(true);
      }
      return;
    }

    if (now < toggleTransitionLockUntilRef.current) {
      return;
    }

    if (isPastDelay && delta > 10) {
      upwardScrollCountRef.current = 0;
      upwardScrollDeltaAccumRef.current = 0;
      if (showTypeToggleRef.current) {
        toggleTransitionLockUntilRef.current = now + 420;
        setShowTypeToggle(false);
      }
    } else if (delta < -6 && !showTypeToggleRef.current) {
      // Avoid double-counting the same gesture if onWheel just registered it
      if (now - lastWheelTriggerTsRef.current < 160) return;
      upwardScrollDeltaAccumRef.current += Math.abs(delta);
      if (upwardScrollDeltaAccumRef.current >= 14) {
        upwardScrollDeltaAccumRef.current = 0;
        registerUpwardScrollGesture();
      }
    }
  };

  // Debounce search query before querying backend page
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchTerm), 220);
    return () => clearTimeout(t);
  }, [searchTerm]);

  // Reset to page 1 when search, tab, or filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [debouncedSearch, selectedType, selectedInstitutionCategory, selectedProvince, selectedIndustry, selectedSalaryRange]);

  const loadSeqRef = useRef<number>(0);

  const loadPage = useCallback(
    async (pageToLoad: number, refresh = false) => {
      const reqSeq = ++loadSeqRef.current;
      if (refresh) setIsRefreshing(true);
      else if (
        (selectedType === 'vacancies' && feedItems.length === 0) ||
        (selectedType === 'people' && peopleItems.length === 0) ||
        (selectedType === 'institutions' && institutionItems.length === 0)
      ) {
        setIsLoading(true);
      }
      setErrorMsg(null);

      try {
        if (selectedType === 'people') {
          const params = new URLSearchParams({
            page: String(pageToLoad),
            limit: String(POSTS_PER_PAGE),
            province: selectedProvince,
          });
          if (debouncedSearch.trim()) params.set('q', debouncedSearch.trim());
          const res = await fetch(`/api/explore/people?${params.toString()}`);
          const data = await res.json().catch(() => ({}));
          if (res.ok && Array.isArray(data.items)) {
            setPeopleItems(data.items);
            setTotalItems(typeof data.total === 'number' ? data.total : data.items.length);
            setTotalPages(Math.max(1, Number(data.totalPages) || 1));
          } else {
            setErrorMsg('Could not fetch registered people profiles.');
          }
        } else if (selectedType === 'institutions') {
          const params = new URLSearchParams({
            page: String(pageToLoad),
            limit: String(POSTS_PER_PAGE),
            type: selectedInstitutionCategory,
            province: selectedProvince,
          });
          if (debouncedSearch.trim()) params.set('q', debouncedSearch.trim());

          const applyLocalFallback = () => {
            const qLower = debouncedSearch.trim().toLowerCase();
            const filtered = buildLocalInstitutionsDirectory().filter((item) => {
              if (selectedInstitutionCategory !== 'All' && item.category !== selectedInstitutionCategory) {
                return false;
              }
              if (
                selectedProvince !== 'All' &&
                item.province.toLowerCase() !== selectedProvince.toLowerCase() &&
                !item.province.toLowerCase().includes(selectedProvince.toLowerCase())
              ) {
                return false;
              }
              if (qLower) {
                const hay = `${item.name} ${item.typeLabel} ${item.subCategory} ${item.province} ${item.aliases.join(' ')} ${item.programmes.join(' ')}`.toLowerCase();
                if (!hay.includes(qLower)) return false;
              }
              return true;
            });
            const pages = Math.max(1, Math.ceil(filtered.length / POSTS_PER_PAGE));
            const safePage = Math.min(pageToLoad, pages);
            const start = (safePage - 1) * POSTS_PER_PAGE;
            setInstitutionItems(filtered.slice(start, start + POSTS_PER_PAGE));
            setTotalItems(filtered.length);
            setTotalPages(pages);
          };

          try {
            const res = await fetch(`/api/explore/institutions?${params.toString()}`);
            const data = await res.json().catch(() => ({}));
            if (res.ok && Array.isArray(data.items)) {
              setInstitutionItems(data.items as ExploreInstitutionCard[]);
              setTotalItems(typeof data.total === 'number' ? data.total : data.items.length);
              setTotalPages(Math.max(1, Number(data.totalPages) || 1));
            } else {
              applyLocalFallback();
            }
          } catch {
            applyLocalFallback();
          }
        } else {
          const applyVacanciesOfflineFallback = (): boolean => {
            const offlineCached = readOfflineVacanciesCache();
            const sourceList =
              offlineCached.length > 0
                ? offlineCached
                : Array.isArray(externalVacanciesRef.current)
                ? externalVacanciesRef.current
                : [];
            if (sourceList.length === 0) return false;
            const qLower = debouncedSearch.trim().toLowerCase();
            const filtered = sourceList.filter((v) => {
              if (
                selectedProvince !== 'All' &&
                String(v.province || '').toLowerCase() !== selectedProvince.toLowerCase()
              ) {
                return false;
              }
              if (
                selectedIndustry !== 'All' &&
                String(v.industry || '').toLowerCase() !== selectedIndustry.toLowerCase()
              ) {
                return false;
              }
              if (
                selectedSalaryRange !== 'All' &&
                !matchesSalaryRange(
                  v.verifiedSalaryDisplay || v.salaryRange,
                  selectedSalaryRange,
                  v.salaryFilterMonthlyZar
                )
              ) {
                return false;
              }
              if (qLower) {
                const hay = `${v.title} ${v.company} ${v.city} ${v.province} ${v.industry} ${v.originalText || ''}`.toLowerCase();
                if (!hay.includes(qLower)) return false;
              }
              return true;
            });
            filtered.sort((a, b) => {
              const nowMid = new Date().setHours(0, 0, 0, 0);
              const parseDateTs = (raw?: string | null): number | null => {
                const str = String(raw || '').trim();
                if (!str) return null;
                const iso = new Date(`${str.slice(0, 10)}T12:00:00`).getTime();
                if (Number.isFinite(iso)) return iso;
                const fallback = Date.parse(str);
                return Number.isFinite(fallback) ? fallback : null;
              };
              const tsA = parseDateTs(a.closingDate || a.analysis?.closing_date);
              const tsB = parseDateTs(b.closingDate || b.analysis?.closing_date);
              const bucketA = tsA === null ? 1 : tsA >= nowMid ? 0 : 2;
              const bucketB = tsB === null ? 1 : tsB >= nowMid ? 0 : 2;
              if (bucketA !== bucketB) return bucketA - bucketB;
              if (bucketA === 0 && tsA !== null && tsB !== null) return tsA - tsB;
              if (bucketA === 2 && tsA !== null && tsB !== null) return tsB - tsA;
              return String(a.title || '').localeCompare(String(b.title || ''));
            });
            const pages = Math.max(1, Math.ceil(filtered.length / POSTS_PER_PAGE));
            const safePage = Math.min(pageToLoad, pages);
            const start = (safePage - 1) * POSTS_PER_PAGE;
            const pageFeed = filtered.slice(start, start + POSTS_PER_PAGE).map(convertJobVacancyToFeedItem);
            setFeedItems(pageFeed);
            setTotalItems(filtered.length);
            setTotalPages(pages);
            setFacetIndustries(
              Array.from(new Set(sourceList.map((v) => v.industry).filter(Boolean))).sort()
            );
            onVacanciesLoadedRef.current?.(sourceList);
            return true;
          };

          const params = new URLSearchParams({
            page: String(pageToLoad),
            limit: String(POSTS_PER_PAGE),
            type: 'vacancies',
            province: selectedProvince,
            industry: selectedIndustry,
            salaryRange: selectedSalaryRange,
          });
          if (debouncedSearch.trim()) params.set('q', debouncedSearch.trim());
          if (refresh) params.set('refresh', 'true');

          try {
            const res = await fetch(`/api/explore/vacancies?${params.toString()}`);
            const data = await res.json().catch(() => ({}));

            if (reqSeq !== loadSeqRef.current) return;
            const serverHasNoVacancies =
              res.ok &&
              Array.isArray(data.items) &&
              data.items.length === 0 &&
              (typeof data.allCount !== 'number' || data.allCount === 0) &&
              (externalVacanciesRef.current?.length || 0) > 0;
            if (serverHasNoVacancies && applyVacanciesOfflineFallback()) {
              return;
            }
            if (res.ok && Array.isArray(data.items)) {
              const items = data.items as SaFeedItem[];
              setFeedItems(items);
              setTotalItems(typeof data.total === 'number' ? data.total : items.length);
              setTotalPages(Math.max(1, Number(data.totalPages) || 1));
              if (Array.isArray(data.facets?.industries)) {
                setFacetIndustries(data.facets.industries);
              }
              const converted = items.map(convertExploreFeedItemToJobVacancy);
              writeOfflineVacanciesCache(converted);
              const fullOffline = readOfflineVacanciesCache();
              onVacanciesLoadedRef.current?.(fullOffline.length >= converted.length ? fullOffline : converted);
            } else if (!applyVacanciesOfflineFallback()) {
              setErrorMsg('Could not fetch live South African vacancies feed.');
            }
          } catch {
            if (reqSeq !== loadSeqRef.current) return;
            if (!applyVacanciesOfflineFallback()) {
              setErrorMsg('Could not fetch live South African vacancies feed.');
            }
          }
        }
      } catch {
        if (reqSeq !== loadSeqRef.current) return;
        setErrorMsg(
          selectedType === 'people'
            ? 'Could not fetch registered people profiles.'
            : selectedType === 'institutions'
            ? 'Could not fetch South African institutions directory.'
            : 'Could not fetch live South African vacancies feed.'
        );
      } finally {
        if (reqSeq === loadSeqRef.current) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedType, selectedInstitutionCategory, debouncedSearch, selectedProvince, selectedIndustry, selectedSalaryRange]
  );

  useEffect(() => {
    void loadPage(currentPage, false);
  }, [currentPage, loadPage]);

  const industryOptions = useMemo(() => {
    const merged = Array.from(new Set(facetIndustries)).sort();
    return ['All', ...merged];
  }, [facetIndustries]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (selectedProvince !== 'All') count++;
    if (selectedType === 'institutions' && selectedInstitutionCategory !== 'All') count++;
    if (selectedType === 'vacancies' && selectedIndustry !== 'All') count++;
    if (selectedType === 'vacancies' && selectedSalaryRange !== 'All') count++;
    if (searchTerm.trim()) count++;
    return count;
  }, [selectedType, selectedInstitutionCategory, selectedProvince, selectedIndustry, selectedSalaryRange, searchTerm]);

  const handleResetFilters = () => {
    setSearchTerm('');
    setDebouncedSearch('');
    setSelectedInstitutionCategory('All');
    setSelectedProvince('All');
    setSelectedIndustry('All');
    setSelectedSalaryRange('All');
    setCurrentPage(1);
  };

  const safeCurrentPage = Math.min(currentPage, totalPages);

  const handleGoToPage = (page: number) => {
    const clamped = Math.max(1, Math.min(totalPages, page));
    setCurrentPage(clamped);
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  return (
    <div
      ref={scrollContainerRef}
      onScroll={(e) => handleExploreScroll(e.currentTarget.scrollTop)}
      onWheel={(e) => handleExploreWheel(e.deltaY)}
      className="flex-1 min-h-0 flex flex-col bg-slate-100 dark:bg-slate-950 overflow-y-auto"
    >
      {toastMessage && (
        <div className="fixed top-20 right-6 z-50 animate-bounce">
          <div className="bg-emerald-600 text-white px-4 py-3 rounded-xl shadow-xl flex items-center gap-2.5 text-xs font-bold border border-emerald-500">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{toastMessage}</span>
          </div>
        </div>
      )}
      <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {/* Top Header Banner */}
        <div className="p-6 sm:p-8 rounded-2xl bg-gradient-to-br from-slate-900 via-slate-900 to-emerald-950 text-white shadow-xl relative overflow-hidden flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="space-y-2 relative z-10">
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-balance">
              {selectedType === 'vacancies'
                ? 'Explore Active Vacancies'
                : selectedType === 'people'
                ? 'Explore South African Professionals'
                : 'South African Accredited Institutions'}
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 max-w-2xl leading-relaxed">
              {selectedType === 'vacancies'
                ? 'Browse active job vacancies across South Africa, open Details to review what each role looks for, and apply directly on the official employer portal or match your CV in Apply.'
                : 'Real-time feed of registered South African professionals, active vacancies, and accredited institutions.'}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0 relative z-10 flex-wrap">
            <button
              type="button"
              onClick={() => void loadPage(currentPage, true)}
              disabled={isRefreshing}
              className="px-2 sm:px-3 py-1.5 rounded-md bg-white/10 hover:bg-white/20 text-white font-bold text-[11px] flex items-center gap-1 backdrop-blur-sm border border-white/15 transition-colors cursor-pointer disabled:opacity-50"
            >
              {isRefreshing ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
              <span>Refresh Feed</span>
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {isLoading ? (
          <div className="py-20 flex flex-col items-center justify-center gap-3">
            <Loader2 className="w-8 h-8 text-emerald-600 animate-spin" />
            <p className="text-xs text-slate-500 font-semibold">
              {selectedType === 'people'
                ? 'Loading registered South African professionals...'
                : selectedType === 'institutions'
                ? 'Loading South African universities, colleges & schools...'
                : 'Loading South African vacancies feed...'}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Sticky Freeze-Pane Search & Filter Bar */}
            <div className="sticky top-2 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md rounded-2xl border border-slate-200 dark:border-slate-800 px-3 py-2.5 shadow-sm">
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <div className="flex-1 min-w-0 h-[38px] flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 overflow-hidden focus-within:ring-2 focus-within:ring-emerald-500">
                  <div className="relative flex-1 min-w-0 h-full">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
                    <input
                      type="text"
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      placeholder="Search"
                      aria-label="Search"
                      data-mirror-mode="search"
                      data-mirror-placeholder={
                        selectedType === 'people'
                          ? 'Search registered professionals by role, skills, qualification, town...'
                          : selectedType === 'institutions'
                          ? 'Search South African universities, TVET colleges, schools, provinces, programmes...'
                          : 'Search vacancies, towns, municipalities, retail shops, mines, companies...'
                      }
                      className="w-full h-full pl-9 pr-3 bg-transparent font-['Plus_Jakarta_Sans'] font-bold tracking-tight text-[10px] sm:text-[11px] text-slate-900 dark:text-white focus:outline-none"
                    />
                  </div>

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

                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="px-2 sm:px-3 py-1.5 rounded-md bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-slate-700 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset</span>
                  </button>
                )}
              </div>

              {/* Centered 3-Way Category Switcher: People | Vacancies | Institutions */}
              {(() => {
                const isTypeToggleVisible = showTypeToggle || showFilters || activeFilterCount > 0;
                return (
                  <div
                    className={`grid transition-[grid-template-rows,opacity,margin,transform] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                      isTypeToggleVisible
                        ? 'grid-rows-[1fr] opacity-100 translate-y-0 mt-2.5'
                        : 'grid-rows-[0fr] opacity-0 -translate-y-1 mt-0 pointer-events-none'
                    }`}
                    aria-hidden={!isTypeToggleVisible}
                  >
                    <div className="overflow-hidden">
                      <div className="flex justify-center">
                        <div className="grid grid-cols-3 w-full max-w-xl p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 gap-0.5">
                          <button
                            type="button"
                            onClick={() => setSelectedType('people')}
                            className={`w-full px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold transition-colors cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap ${
                              selectedType === 'people'
                                ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow-2xs'
                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            <Users className="w-3 h-3 shrink-0" />
                            <span>People</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedType('vacancies')}
                            className={`w-full px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold transition-colors cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap ${
                              selectedType === 'vacancies'
                                ? 'bg-emerald-600 text-white shadow-2xs'
                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            <Briefcase className="w-3 h-3 shrink-0" />
                            <span>Vacancies</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedType('institutions')}
                            className={`w-full px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold transition-colors cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap ${
                              selectedType === 'institutions'
                                ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow-2xs'
                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            <GraduationCap className="w-3 h-3 shrink-0" />
                            <span>Institutions</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Expandable Filter Panel */}
              {showFilters && (
                <div className="mt-2.5 w-full border-t border-slate-200 dark:border-slate-800 pt-3.5 space-y-3 animate-fadeIn">
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                    <div className="flex items-center gap-2">
                      <Filter className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                        Filter Feeds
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

                  <div className={`grid grid-cols-1 ${selectedType === 'people' ? 'sm:grid-cols-1 max-w-xs' : selectedType === 'institutions' ? 'sm:grid-cols-2 max-w-xl' : 'sm:grid-cols-3'} gap-3`}>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1 flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-slate-400" />
                        <span>Province</span>
                      </label>
                      <select
                        data-compact-select="true"
                        value={selectedProvince}
                        onChange={(e) => setSelectedProvince(e.target.value)}
                        className="w-full px-2.5 py-[6px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-['Plus_Jakarta_Sans'] font-bold tracking-tight text-[10px] focus:outline-none cursor-pointer"
                      >
                        {SA_PROVINCE_OPTIONS.map((prov) => (
                          <option key={prov} value={prov}>
                            {prov === 'All' ? 'All 9 SA Provinces' : prov}
                          </option>
                        ))}
                      </select>
                    </div>

                    {selectedType === 'institutions' && (
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1 flex items-center gap-1">
                          <GraduationCap className="w-3 h-3 text-slate-400" />
                          <span>Institution Type</span>
                        </label>
                        <select
                          data-compact-select="true"
                          value={selectedInstitutionCategory}
                          onChange={(e) =>
                            setSelectedInstitutionCategory(
                              e.target.value as 'All' | 'university' | 'college' | 'school'
                            )
                          }
                          className="w-full px-2.5 py-[6px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-['Plus_Jakarta_Sans'] font-bold tracking-tight text-[10px] focus:outline-none cursor-pointer"
                        >
                          <option value="All">All Institutions</option>
                          <option value="university">Universities</option>
                          <option value="college">TVET &amp; Private Colleges</option>
                          <option value="school">High &amp; Secondary Schools</option>
                        </select>
                      </div>
                    )}

                    {selectedType === 'vacancies' && (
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
                    )}

                    {selectedType === 'vacancies' && (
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
                    )}
                  </div>

                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {totalItems} matching{' '}
                      {selectedType === 'people'
                        ? totalItems === 1 ? 'profile' : 'profiles'
                        : selectedType === 'institutions'
                        ? totalItems === 1 ? 'institution' : 'institutions'
                        : totalItems === 1 ? 'vacancy' : 'vacancies'}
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

            {/* Feeds: People | Vacancies | Institutions (with rectangular AdStrip between every card) */}
            {selectedType === 'people' ? (
              peopleItems.length === 0 ? (
                <div className="py-16 text-center bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-3">
                  <Users className="w-8 h-8 text-slate-400 mx-auto" />
                  <p className="text-sm font-bold text-slate-800 dark:text-slate-200">No registered profiles match your filter.</p>
                  <p className="text-xs text-slate-500">Try resetting your search query or province filter.</p>
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="px-2 sm:px-3 py-1.5 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-bold cursor-pointer"
                  >
                    Reset Filters
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex flex-col gap-3.5">
                    {peopleItems.map((person) => {
                      const certTags = Array.from(
                        new Set((person.certifications || []).map((c) => String(c || '').trim()).filter(Boolean))
                      ).slice(0, 6);
                      const certKeySet = new Set(certTags.map((c) => c.toLowerCase()));
                      const skillTags = Array.from(
                        new Set(
                          (person.skills || [])
                            .map((s) => String(s || '').trim())
                            .filter((s) => s && !certKeySet.has(s.toLowerCase()))
                        )
                      ).slice(0, 6);
                      return (
                        <React.Fragment key={person.id}>
                          <div
                            className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-500 dark:hover:border-emerald-500 transition-all shadow-xs flex flex-col justify-between gap-1.5"
                          >
                            <div className="space-y-3">
                              {/* Top Row: Member Status (left) & Licence / Availability (right) */}
                              <div className="pb-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 w-full">
                                <span
                                  className={`inline-flex items-center gap-1 text-[10px] font-bold whitespace-nowrap ${
                                    person.verifiedProfile
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : 'text-slate-600 dark:text-slate-400'
                                  }`}
                                >
                                  {person.verifiedProfile ? (
                                    <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                                  ) : (
                                    <UserCheck className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                                  )}
                                  <span>{person.verificationLabel}</span>
                                </span>

                                <span className="ml-auto text-[10px] font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                  {[person.drivingLicense, person.availability].filter(Boolean).join(' · ')}
                                </span>
                              </div>

                              {/* Person Name & Target Role / Headline */}
                              <div>
                                <h3 className="text-base font-black text-slate-900 dark:text-white tracking-tight leading-snug">
                                  {person.displayName}
                                </h3>
                                <p className="text-xs font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                                  {person.headline}
                                </p>
                              </div>

                              {/* Location & Experience */}
                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
                                  <span className="inline-flex items-center gap-1 min-w-0 truncate">
                                    <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                    <span className="truncate">
                                      {person.city}, {person.province}
                                    </span>
                                  </span>
                                  <span className="inline-flex items-center gap-1 shrink-0 whitespace-nowrap font-medium text-slate-700 dark:text-slate-300">
                                    <Briefcase className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                    <span>
                                      {person.experienceCount > 0
                                        ? `${person.experienceCount} prior ${person.experienceCount === 1 ? 'role' : 'roles'}`
                                        : 'Career Starter'}
                                    </span>
                                  </span>
                                </div>

                                {person.highestQualification && (
                                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                                    <GraduationCap className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                    <span className="truncate">
                                      {person.highestQualification}
                                      {person.institution ? ` · ${person.institution}` : ''}
                                    </span>
                                  </div>
                                )}
                              </div>

                              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-2">
                                {person.summary}
                              </p>

                              {skillTags.length > 0 && (
                                <div className="space-y-1.5 pt-0.5">
                                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                    Skills
                                  </span>
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    {skillTags.map((tag, sIdx) => (
                                      <span
                                        key={`${tag}-${sIdx}`}
                                        className="text-[10.5px] font-semibold px-2 py-0.5 rounded-md border bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200/70 dark:border-slate-700/60"
                                      >
                                        {tag}
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              )}

                              {certTags.length > 0 && (
                                <div className="space-y-1.5 pt-0.5">
                                  <span className="text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                                    Certifications
                                  </span>
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    {certTags.map((cert, cIdx) => (
                                      <span
                                        key={`${cert}-${cIdx}`}
                                        className="text-[10.5px] font-semibold px-2 py-0.5 rounded-md border bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200/70 dark:border-amber-800/60"
                                      >
                                        {cert}
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>

                            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setReportErrorTarget({
                                      title: person.displayName,
                                      subtitle:
                                        person.headline ||
                                        [person.city, person.province].filter(Boolean).join(', ') ||
                                        'Professional Profile',
                                      kind: 'profile',
                                    })
                                  }
                                  className="px-2 py-1.5 rounded-md text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1"
                                  title="Report this profile"
                                >
                                  <AlertTriangle className="w-3 h-3" />
                                  <span>Report profile</span>
                                </button>
                              </div>

                              <button
                                type="button"
                                onClick={() => setDetailPerson(person)}
                                className="ml-auto px-2 sm:px-3 py-1.5 rounded-md bg-slate-900 dark:bg-white hover:bg-slate-800 dark:hover:bg-slate-100 text-white dark:text-slate-900 font-bold text-[11px] flex items-center gap-1 shadow-xs transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <span>View Profile</span>
                              </button>
                            </div>
                          </div>
                        </React.Fragment>
                      );
                    })}
                  </div>
                </>
              )
            ) : selectedType === 'institutions' ? (
              institutionItems.length === 0 ? (
                <div className="space-y-4">
                  <div className="py-16 text-center bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-3 px-4">
                    <GraduationCap className="w-8 h-8 text-slate-400 mx-auto" />
                    <p className="text-sm font-bold text-slate-800 dark:text-slate-200">
                      No South African institutions match your filter.
                    </p>
                    <p className="text-xs text-slate-500 max-w-md mx-auto">
                      Try searching another university, TVET college, high school, province, or qualification area.
                    </p>
                    {activeFilterCount > 0 && (
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={handleResetFilters}
                          className="px-2 sm:px-3 py-1.5 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-bold cursor-pointer"
                        >
                          Reset Filters
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-3.5">
                  {institutionItems.map((inst, idx) => {
                    const badgeStyle =
                      inst.category === 'university'
                        ? 'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 border-blue-200 dark:border-blue-900'
                        : inst.category === 'college'
                        ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-900'
                        : 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 border-amber-200 dark:border-amber-900';

                    return (
                      <React.Fragment key={inst.id}>
                        <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-500 dark:hover:border-emerald-500 transition-all shadow-xs flex flex-col justify-between gap-2.5">
                          <div className="space-y-3">
                            <div className="pb-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap">
                              <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md border ${badgeStyle}`}>
                                <GraduationCap className="w-3 h-3 shrink-0" />
                                <span>{inst.typeLabel}</span>
                              </span>
                              <span className="ml-auto text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                                {inst.subCategory}
                              </span>
                            </div>

                            <div>
                              <h3 className="text-base font-black text-slate-900 dark:text-white tracking-tight leading-snug">
                                {inst.name}
                              </h3>
                              <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5 flex-wrap">
                                <span className="inline-flex items-center gap-1">
                                  <MapPin className="w-3.5 h-3.5 shrink-0" />
                                  <span>{inst.province}</span>
                                </span>
                                {inst.aliases.length > 0 && (
                                  <span className="text-[11px] text-slate-400 dark:text-slate-500">
                                    · {inst.aliases.join(', ')}
                                  </span>
                                )}
                              </p>
                            </div>

                            {inst.programmes.length > 0 && (
                              <div className="space-y-1.5 pt-0.5">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                                  <Award className="w-3 h-3 text-emerald-600" />
                                  <span>Qualifications &amp; Programmes</span>
                                </span>
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {inst.programmes.slice(0, 4).map((prog, pIdx) => (
                                    <span
                                      key={`${inst.id}-prog-${pIdx}`}
                                      className="text-[10.5px] font-semibold px-2 py-0.5 rounded-md border bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200/70 dark:border-slate-700/60"
                                    >
                                      {prog}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>

                          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-[1fr_auto_1fr] items-center gap-1.5">
                            <div className="justify-self-start">
                              <button
                                type="button"
                                onClick={() => setDetailInstitution(inst)}
                                className="px-2 sm:px-2.5 py-1.5 rounded-md text-[11px] font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
                              >
                                Details
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setReportErrorTarget({
                                  title: inst.name,
                                  subtitle: `${inst.typeLabel} • ${inst.province}`,
                                })
                              }
                              className="justify-self-center px-2 py-1.5 rounded-md text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1"
                              title="Report error in this listing"
                            >
                              <AlertTriangle className="w-3 h-3" />
                              <span>Report errors</span>
                            </button>
                            <div className="justify-self-end">
                              <button
                                type="button"
                                onClick={() => setDetailInstitution(inst)}
                                className="px-2 sm:px-3 py-1.5 rounded-md bg-slate-900 dark:bg-white hover:bg-slate-800 dark:hover:bg-slate-100 text-white dark:text-slate-900 font-bold text-[11px] cursor-pointer transition-colors whitespace-nowrap"
                              >
                                View Programmes
                              </button>
                            </div>
                          </div>
                        </div>
                      </React.Fragment>
                    );
                  })}
                </div>
              )
            ) : feedItems.length === 0 ? (
              <div className="py-16 text-center bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-3 px-4">
                <AlertCircle className="w-8 h-8 text-slate-400 mx-auto" />
                <p className="text-sm font-bold text-slate-800 dark:text-slate-200">
                  {activeFilterCount > 0 ? 'No scraped vacancies match your filter.' : 'No scraped vacancies yet.'}
                </p>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  {activeFilterCount > 0
                    ? 'Try resetting your search query or filters.'
                    : 'Vacancies appear here once the admin adds scrape links and runs a scrape in the Admin Dashboard.'}
                </p>
                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="px-2 sm:px-3 py-1.5 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-bold cursor-pointer"
                  >
                    Reset Filters
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 items-stretch">
                  {feedItems.map((item, idx) => {
                    const isHiring = item.type === 'Hiring';
                    const statedClosingDate = getStatedClosingDate(item.analysis?.closing_date || item.closingDate);
                    const workTypeLabel = item.workType || 'On-site';
                    const employmentTypeLabel =
                      item.employmentType ||
                      (!isHiring &&
                      /\b(learnership|internship|apprenticeship|graduate\s+(?:programme|program))\b/i.test(
                        `${item.fullJobTitle || ''} ${item.programmeTitle || ''}`
                      )
                        ? 'Learnership / Internship'
                        : 'Not specified');
                    const displaySalary =
                      item.showSalaryOnListing !== false
                        ? item.verifiedSalaryDisplay || item.stipendOrSalary
                        : '';
                    const deductionSummary = buildVacancyDeductionSummary(item);
                    const fullTitleDisplay =
                      sanitizeVacancyText(item.analysis?.job_title || item.fullJobTitle || item.programmeTitle) ||
                      cleanVacancyTitle(item.programmeTitle, item.companyName, item.sourceName) ||
                      item.programmeTitle;
                    const employerDisplay = sanitizeVacancyText(item.analysis?.employer || item.companyName) || item.companyName;
                    const locationDisplay =
                      sanitizeVacancyText(item.analysis?.location) || `${item.city}, ${item.province}`;
                    const isVerifiedSource = isVerifiedEmployerLink(
                      employerDisplay,
                      item.sourceUrl || item.applicationUrl
                    );

                    const fourSections = deductionSummary.structuredSections;

                    return (
                      <React.Fragment key={item.id}>
                        <div
                          className="h-full bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-5 flex flex-col justify-between shadow-2xs hover:shadow-md transition-all relative overflow-hidden"
                        >
                          <div className="space-y-3">
                            {/* Top Badge Row matching Apply Cards */}
                            <div className="flex items-center justify-between gap-2 w-full flex-wrap">
                              <div className="flex items-center justify-start gap-1.5 flex-wrap">
                                {isVerifiedSource && (
                                  <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 rounded-md border border-emerald-200 dark:border-emerald-900 whitespace-nowrap">
                                    <ShieldCheck className="w-3 h-3 shrink-0" />
                                    <span>{isHiring ? 'Verified' : 'Verified Institution'}</span>
                                  </span>
                                )}
                                {item.urgentHire && (
                                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-900 whitespace-nowrap">
                                    Urgent Hire
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center justify-end ml-auto shrink-0">
                                {statedClosingDate ? (() => {
                                  const urg = getClosingDateUrgencyColor(statedClosingDate);
                                  return (
                                    <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap ${urg.bg} ${urg.text} ${urg.border}`}>
                                      <Calendar className={`w-3 h-3 shrink-0 ${urg.iconColor}`} />
                                      <span>Closes {formatClosingDateLabel(statedClosingDate)}</span>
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

                            {/* Title & Employer matching Apply Cards */}
                            <div className="min-w-0 space-y-1">
                              <h3
                                className={`text-base sm:text-lg font-black tracking-tight leading-snug ${
                                  selectedType === 'vacancies' || isHiring
                                    ? 'text-blue-700 dark:text-blue-400'
                                    : 'text-slate-900 dark:text-white'
                                }`}
                              >
                                {fullTitleDisplay}
                              </h3>
                              <p className="text-xs font-extrabold text-emerald-700 dark:text-emerald-400 truncate">
                                {employerDisplay}
                              </p>
                            </div>

                            {/* Location, Work Mode & Salary matching Apply Cards */}
                            <div className="space-y-1">
                              <div className="flex flex-col gap-1 text-xs text-slate-600 dark:text-slate-400">
                                <div className="flex items-center gap-1 min-w-0">
                                  <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                  <span className="truncate">{locationDisplay}</span>
                                </div>
                                <div className="flex items-center gap-1 shrink-0 whitespace-nowrap font-medium text-slate-700 dark:text-slate-300">
                                  <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                  <span>{workTypeLabel} • {employmentTypeLabel}</span>
                                </div>
                              </div>

                              {displaySalary && (
                                <div className="flex items-start gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                                  <Banknote className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                                  <span className="whitespace-pre-line">{formatSalaryBullets(displaySalary)}</span>
                                </div>
                              )}
                            </div>

                            {/* 4 Structured Vacancy Sections (Prerequisites, Role-Specific Competencies, Relevant Experience, Culture Add & Values) */}
                            <VacancyFourSectionsBlock
                              sections={fourSections}
                              qualificationRequirements={item.qualificationRequirements}
                              advantageousRequirements={item.advantageousRequirements}
                              extraSkills={item.skills || []}
                              extraCompetencies={[
                                ...(item.deducedRequirements?.domainCompetencies || []),
                                ...(item.deducedRequirements?.skillsRequired || []),
                                ...(item.extractedParameters?.skillsRequired?.hardAndTechnical || []),
                                ...(item.extractedParameters?.skillsRequired?.toolsAndSoftware || []),
                                ...(item.extractedParameters?.skillsRequired?.regulatoryKnowledge || []),
                              ]}
                              extraAptitudes={[
                                ...(item.aptitudes || []),
                                ...(item.deducedRequirements?.aptitudes || []),
                                ...(item.extractedParameters?.skillsRequired?.softAndBehavioral || []),
                              ]}
                              vacancyContext={{
                                jobTitle: fullTitleDisplay,
                                employer: employerDisplay,
                                licence: item.licenseRequired || '',
                                experience: item.experienceRequired || '',
                                registrations: (item.deducedRequirements?.professionalRegistrations || []).join('; '),
                              }}
                            />

                            </div>

                          {/* Bottom action bar matching Apply Cards */}
                          <div className="mt-2 pt-2.5 border-t border-slate-100 dark:border-slate-800/80 grid grid-cols-[1fr_auto_1fr] items-center gap-1.5">
                            <div className="justify-self-start">
                              <button
                                type="button"
                                onClick={() => handleOpenDetails(item)}
                                className="px-2 sm:px-2.5 py-1.5 rounded-md text-[11px] font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1"
                              >
                                <FileText className="w-3 h-3" />
                                <span>Details</span>
                              </button>
                            </div>

                            <button
                              type="button"
                              onClick={() =>
                                setReportErrorTarget({
                                  title: fullTitleDisplay,
                                  subtitle: employerDisplay,
                                })
                              }
                              className="justify-self-center px-2 py-1.5 rounded-md text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1"
                              title="Report error in this vacancy listing"
                            >
                              <AlertTriangle className="w-3 h-3" />
                              <span>Report errors</span>
                            </button>

                            <div className="flex items-center gap-2 justify-self-end">
                              {(item.sourceUrl || item.applicationUrl) ? (
                                <a
                                  href={item.sourceUrl || item.applicationUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 shadow-xs transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  <span>Apply</span>
                                </a>
                              ) : onSwitchToApply ? (
                                <button
                                  type="button"
                                  onClick={onSwitchToApply}
                                  className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 shadow-xs transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  <span>Apply</span>
                                </button>
                              ) : (
                                <span className="text-[11px] font-semibold text-slate-400">Direct Intake</span>
                              )}
                            </div>
                          </div>
                        </div>
                      </React.Fragment>
                    );
                  })}
                </div>
              </>
            )}

            {/* Shared Pagination Controls for People, Vacancies & Institutions (10 posts per page) */}
            {((selectedType === 'people' && peopleItems.length > 0) ||
              (selectedType === 'vacancies' && feedItems.length > 0) ||
              (selectedType === 'institutions' && institutionItems.length > 0)) &&
              totalPages > 1 && (
                <div className="mt-6 pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                    Page <span className="font-bold text-slate-900 dark:text-white">{safeCurrentPage}</span> of{' '}
                    <span className="font-bold text-slate-900 dark:text-white">{totalPages}</span> · Showing{' '}
                    {(safeCurrentPage - 1) * POSTS_PER_PAGE + 1}–
                    {Math.min(safeCurrentPage * POSTS_PER_PAGE, totalItems)} of {totalItems}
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
                        .map((pageItem, idx) =>
                          pageItem === 'ellipsis' ? (
                            <span key={`ellipsis-${idx}`} className="px-1.5 text-xs text-slate-400 select-none">
                              …
                            </span>
                          ) : (
                            <button
                              key={pageItem}
                              type="button"
                              onClick={() => handleGoToPage(pageItem)}
                              className={`px-2 py-1.5 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                                pageItem === safeCurrentPage
                                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow-xs'
                                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                              }`}
                            >
                              {pageItem}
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
          </div>
        )}
      </div>

      {/* Explore Vacancy Details Modal (Step 3: Stated vs Typically Required + Full Original Text & Source Link) */}
      {detailItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fadeIn">
          <div className="w-full max-w-4xl bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[90vh]">
            <div className="p-6 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
              <div>
                <h2 className="text-[16.8px] font-black text-blue-700 dark:text-blue-400 tracking-tight leading-snug">
                  {sanitizeVacancyText(detailItem.analysis?.job_title || detailItem.fullJobTitle || detailItem.programmeTitle) ||
                    cleanVacancyTitle(detailItem.programmeTitle, detailItem.companyName, detailItem.sourceName) ||
                    detailItem.programmeTitle}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setDetailItem(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 cursor-pointer"
                aria-label="Close vacancy details"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              <div className="space-y-2 pb-4 border-b border-slate-100 dark:border-slate-800">
                <h3 className="font-bold text-slate-900 dark:text-white text-sm">
                  Vacancy Summary
                </h3>
                <div className="space-y-1 text-xs text-slate-600 dark:text-slate-400">
                  <div className="flex items-center gap-1 font-bold text-emerald-600 dark:text-emerald-400">
                    <Building2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{detailItem.analysis?.employer || detailItem.companyName}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 shrink-0" />
                    <span>{detailItem.analysis?.location || `${detailItem.city}, ${detailItem.province}`}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {getStatedClosingDate(detailItem.analysis?.closing_date || detailItem.closingDate)
                        ? `Closes ${formatClosingDateLabel(getStatedClosingDate(detailItem.analysis?.closing_date || detailItem.closingDate) || undefined)}`
                        : 'Closing date not stated'}
                    </span>
                  </div>
                </div>
                {(detailItem.referenceNumber ||
                  detailItem.department ||
                  detailItem.institution ||
                  detailItem.directorate ||
                  detailItem.numberOfPosts ||
                  detailItem.enquiries) && (
                  <div className="pt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] text-slate-700 dark:text-slate-300">
                    {detailItem.referenceNumber && (
                      <p><strong className="text-slate-900 dark:text-white">Reference Number: </strong>{detailItem.referenceNumber}</p>
                    )}
                    {detailItem.department && (
                      <p><strong className="text-slate-900 dark:text-white">Department: </strong>{detailItem.department}</p>
                    )}
                    {detailItem.institution && (
                      <p><strong className="text-slate-900 dark:text-white">Institution: </strong>{detailItem.institution}</p>
                    )}
                    {detailItem.directorate && (
                      <p><strong className="text-slate-900 dark:text-white">Directorate: </strong>{detailItem.directorate}</p>
                    )}
                    {detailItem.numberOfPosts && (
                      <p><strong className="text-slate-900 dark:text-white">Number of Posts: </strong>{detailItem.numberOfPosts}</p>
                    )}
                    {detailItem.employmentType && (
                      <p><strong className="text-slate-900 dark:text-white">Employment Type: </strong>{detailItem.employmentType}</p>
                    )}
                    {detailItem.enquiries && (
                      <p className="sm:col-span-2"><strong className="text-slate-900 dark:text-white">Enquiries: </strong>{detailItem.enquiries}</p>
                    )}
                  </div>
                )}
              </div>

              {((detailItem.notes && detailItem.notes.length > 0) ||
                (detailItem.contradictions && detailItem.contradictions.length > 0)) && (
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 space-y-1 text-[11px]">
                  <p className="font-bold text-slate-900 dark:text-white">Notes</p>
                  <ul className="list-disc ml-4 space-y-0.5 text-slate-600 dark:text-slate-300">
                    {detailItem.contradictions?.map((c, idx) => (
                      <li key={`c-${idx}`} className="text-amber-700 dark:text-amber-300 font-medium">{c}</li>
                    ))}
                    {detailItem.notes?.map((note, idx) => (
                      <li key={`n-${idx}`}>{note}</li>
                    ))}
                  </ul>
                </div>
              )}

              <VacancyFourSectionsBlock
                sections={buildVacancyDeductionSummary(detailItem).structuredSections}
                qualificationRequirements={detailItem.qualificationRequirements}
                advantageousRequirements={detailItem.advantageousRequirements}
                extraSkills={detailItem.skills || []}
                extraCompetencies={[
                  ...(detailItem.deducedRequirements?.domainCompetencies || []),
                  ...(detailItem.deducedRequirements?.skillsRequired || []),
                  ...(detailItem.extractedParameters?.skillsRequired?.hardAndTechnical || []),
                  ...(detailItem.extractedParameters?.skillsRequired?.toolsAndSoftware || []),
                  ...(detailItem.extractedParameters?.skillsRequired?.regulatoryKnowledge || []),
                ]}
                extraAptitudes={[
                  ...(detailItem.aptitudes || []),
                  ...(detailItem.deducedRequirements?.aptitudes || []),
                  ...(detailItem.extractedParameters?.skillsRequired?.softAndBehavioral || []),
                ]}
                vacancyContext={{
                  jobTitle:
                    sanitizeVacancyText(detailItem.analysis?.job_title || detailItem.fullJobTitle || detailItem.programmeTitle) ||
                    cleanVacancyTitle(detailItem.programmeTitle, detailItem.companyName, detailItem.sourceName) ||
                    detailItem.programmeTitle,
                  employer: sanitizeVacancyText(detailItem.analysis?.employer || detailItem.companyName) || detailItem.companyName,
                  licence: detailItem.licenseRequired || '',
                  experience: detailItem.experienceRequired || '',
                  registrations: (detailItem.deducedRequirements?.professionalRegistrations || []).join('; '),
                }}
                detailed
              />

              <VacancyProfileSummary
                sections={buildVacancyDeductionSummary(detailItem).structuredSections}
                qualificationRequirements={detailItem.qualificationRequirements}
                advantageousRequirements={detailItem.advantageousRequirements}
                extraSkills={detailItem.skills || []}
                extraCompetencies={[
                  ...(detailItem.deducedRequirements?.domainCompetencies || []),
                  ...(detailItem.deducedRequirements?.skillsRequired || []),
                  ...(detailItem.extractedParameters?.skillsRequired?.hardAndTechnical || []),
                  ...(detailItem.extractedParameters?.skillsRequired?.toolsAndSoftware || []),
                  ...(detailItem.extractedParameters?.skillsRequired?.regulatoryKnowledge || []),
                ]}
                extraAptitudes={[
                  ...(detailItem.aptitudes || []),
                  ...(detailItem.deducedRequirements?.aptitudes || []),
                  ...(detailItem.extractedParameters?.skillsRequired?.softAndBehavioral || []),
                ]}
                vacancyContext={{
                  jobTitle:
                    sanitizeVacancyText(detailItem.analysis?.job_title || detailItem.fullJobTitle || detailItem.programmeTitle) ||
                    cleanVacancyTitle(detailItem.programmeTitle, detailItem.companyName, detailItem.sourceName) ||
                    detailItem.programmeTitle,
                  employer: sanitizeVacancyText(detailItem.analysis?.employer || detailItem.companyName) || detailItem.companyName,
                  licence: detailItem.licenseRequired || '',
                  experience: detailItem.experienceRequired || '',
                  registrations: (detailItem.deducedRequirements?.professionalRegistrations || []).join('; '),
                }}
                candidateResume={currentResume}
              />
            </div>

            <div className="p-4 px-6 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-slate-50 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setDetailItem(null)}
                className="px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                Close
              </button>

              {(detailItem.sourceUrl || detailItem.applicationUrl) ? (
                <a
                  href={detailItem.sourceUrl || detailItem.applicationUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 shadow-xs cursor-pointer"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Open Original Advert</span>
                </a>
              ) : onSwitchToApply ? (
                <button
                  type="button"
                  onClick={() => {
                    setDetailItem(null);
                    onSwitchToApply();
                  }}
                  className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 shadow-xs cursor-pointer"
                >
                  <span>Go to Apply</span>
                </button>
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* Registered Person Profile Modal */}
      {detailPerson && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fadeIn">
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[90vh]">
            <div className="p-6 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
              <div>
                <h2 className="text-[16.8px] font-black text-slate-900 dark:text-white tracking-tight leading-snug">
                  {detailPerson.displayName}
                </h2>
                <p className="text-xs font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                  {detailPerson.headline}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailPerson(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 cursor-pointer"
                aria-label="Close profile"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              <div className="flex items-center gap-3 text-xs text-slate-600 dark:text-slate-400 flex-wrap pb-4 border-b border-slate-100 dark:border-slate-800">
                <span className="flex items-center gap-1 font-bold text-slate-800 dark:text-slate-200">
                  {detailPerson.verifiedProfile ? (
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  ) : (
                    <UserCheck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  )}
                  <span>{detailPerson.verificationLabel}</span>
                </span>
                <span>•</span>
                <span className="flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 shrink-0" />
                  <span>{detailPerson.city}, {detailPerson.province}</span>
                </span>
                {detailPerson.drivingLicense && (
                  <>
                    <span>•</span>
                    <span className="flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-300">
                      <Car className="w-3.5 h-3.5 shrink-0" />
                      <span>{detailPerson.drivingLicense}</span>
                    </span>
                  </>
                )}
              </div>

              <div>
                <h3 className="font-bold text-slate-900 dark:text-white text-sm mb-1.5">
                  Professional Summary
                </h3>
                <p>{detailPerson.summary}</p>
              </div>

              {detailPerson.educationHistory.length > 0 && (
                <div>
                  <h3 className="font-bold text-slate-900 dark:text-white text-sm mb-2 flex items-center gap-1.5">
                    <GraduationCap className="w-4 h-4 text-emerald-600" />
                    <span>Education &amp; Qualifications</span>
                  </h3>
                  <ul className="space-y-2">
                    {detailPerson.educationHistory.map((ed, idx) => (
                      <li key={idx} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/70">
                        <p className="font-bold text-slate-900 dark:text-white">{ed.qualification}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {[ed.institution, ed.year, ed.endorsement].filter(Boolean).join(' · ')}
                        </p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {detailPerson.workHistory.length > 0 && (
                <div>
                  <h3 className="font-bold text-slate-900 dark:text-white text-sm mb-2 flex items-center gap-1.5">
                    <Briefcase className="w-4 h-4 text-emerald-600" />
                    <span>Work Experience</span>
                  </h3>
                  <ul className="space-y-2.5">
                    {detailPerson.workHistory.map((w, idx) => (
                      <li key={idx} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/70 space-y-1">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="font-bold text-slate-900 dark:text-white">
                            {w.role}{w.company ? ` · ${w.company}` : ''}
                          </span>
                          {(w.startDate || w.endDate) && (
                            <span className="text-[10.5px] text-slate-500 dark:text-slate-400">
                              {[w.startDate, w.endDate].filter(Boolean).join(' – ')}
                            </span>
                          )}
                        </div>
                        {w.highlights.length > 0 && (
                          <ul className="list-disc ml-4 text-[11px] text-slate-600 dark:text-slate-400 space-y-0.5">
                            {w.highlights.map((h, hIdx) => (
                              <li key={hIdx}>{h}</li>
                            ))}
                          </ul>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {(detailPerson.skills.length > 0 || detailPerson.certifications.length > 0) && (
                <div className="space-y-2">
                  <h3 className="font-bold text-slate-900 dark:text-white text-sm flex items-center gap-1.5">
                    <Award className="w-4 h-4 text-emerald-600" />
                    <span>Skills &amp; Certifications</span>
                  </h3>
                  {detailPerson.skills.length > 0 && (
                    <p className="text-[11px]">
                      <strong className="text-slate-800 dark:text-slate-200">Skills: </strong>
                      {detailPerson.skills.join(' · ')}
                    </p>
                  )}
                  {detailPerson.certifications.length > 0 && (
                    <p className="text-[11px]">
                      <strong className="text-slate-800 dark:text-slate-200">Certifications: </strong>
                      {detailPerson.certifications.join(' · ')}
                    </p>
                  )}
                </div>
              )}

              {detailPerson.languages.length > 0 && (
                <div className="flex items-center gap-2 text-[11px] flex-wrap">
                  <Languages className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <strong className="text-slate-800 dark:text-slate-200">Languages: </strong>
                  <span>
                    {detailPerson.languages
                      .map((l) => (l.proficiency ? `${l.name} (${l.proficiency})` : l.name))
                      .join(' · ')}
                  </span>
                </div>
              )}

              {(detailPerson.publicLinks?.github || detailPerson.publicLinks?.website) && (
                <div className="flex items-center gap-3 flex-wrap pt-1">
                  {detailPerson.publicLinks.github && (
                    <a
                      href={detailPerson.publicLinks.github}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-400 hover:underline"
                    >
                      <span>GitHub</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                  {detailPerson.publicLinks.website && (
                    <a
                      href={detailPerson.publicLinks.website}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-400 hover:underline"
                    >
                      <span>Portfolio</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              )}
            </div>

            <div className="p-4 px-6 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-slate-50 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setDetailPerson(null)}
                className="px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                Close
              </button>
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                Promoted Spana Member Profile
              </span>
            </div>
          </div>
        </div>
      )}

      {/* South African Institution Detail Modal */}
      {detailInstitution && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fadeIn">
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[90vh]">
            <div className="p-6 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 flex-wrap mb-1">
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 rounded-md border border-emerald-200 dark:border-emerald-900">
                    <GraduationCap className="w-3 h-3 shrink-0" />
                    <span>{detailInstitution.typeLabel}</span>
                  </span>
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    {detailInstitution.subCategory}
                  </span>
                </div>
                <h2 className="text-[17px] font-black text-slate-900 dark:text-white tracking-tight leading-snug">
                  {detailInstitution.name}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5 flex-wrap">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 shrink-0" />
                    <span>{detailInstitution.province}</span>
                  </span>
                  {detailInstitution.aliases.length > 0 && (
                    <span>· {detailInstitution.aliases.join(', ')}</span>
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailInstitution(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 cursor-pointer"
                aria-label="Close institution details"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              <div>
                <h3 className="font-bold text-slate-900 dark:text-white text-sm mb-1.5">
                  Institution Overview
                </h3>
                <p>
                  {detailInstitution.name} is listed in Spana&rsquo;s South African education directory under{' '}
                  <strong className="text-slate-900 dark:text-white">{detailInstitution.subCategory}</strong> ({detailInstitution.province}).
                </p>
              </div>

              {detailInstitution.programmes.length > 0 && (
                <div>
                  <h3 className="font-bold text-slate-900 dark:text-white text-sm mb-2 flex items-center gap-1.5">
                    <Award className="w-4 h-4 text-emerald-600" />
                    <span>Qualifications &amp; Study Pathways</span>
                  </h3>
                  <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {detailInstitution.programmes.map((prog, pIdx) => (
                      <li
                        key={`${detailInstitution.id}-modal-prog-${pIdx}`}
                        className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/70 font-semibold text-slate-800 dark:text-slate-200 text-[11px]"
                      >
                        {prog}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <div className="p-4 px-6 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-slate-50 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setDetailInstitution(null)}
                className="px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  setDetailInstitution(null);
                  if (onSwitchToBuild) {
                    onSwitchToBuild();
                  } else {
                    setSelectedType('vacancies');
                  }
                }}
                className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1 shadow-xs cursor-pointer"
              >
                <GraduationCap className="w-3 h-3" />
                <span>{onSwitchToBuild ? 'Add to My CV' : 'Browse Vacancies'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Report Error */}
      {reportErrorTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-lg w-full p-6 space-y-5 shadow-2xl relative">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-black text-slate-900 dark:text-white flex items-center gap-2">
                  <AlertTriangle className="w-5 h-5 text-rose-500 shrink-0" />
                  <span>{reportErrorTarget.kind === 'profile' ? 'Report Profile' : 'Report Error in Listing'}</span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {reportErrorTarget.title} • {reportErrorTarget.subtitle}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setReportErrorTarget(null);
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
                  {reportErrorTarget.kind === 'profile'
                    ? 'Describe the issue with this profile (e.g. inaccurate credentials, impersonation, spam):'
                    : 'Describe the error or discrepancy (e.g. incorrect closing date, wrong requirements, closed role):'}
                </label>
                <textarea
                  value={reportErrorDescription}
                  onChange={(e) => setReportErrorDescription(e.target.value)}
                  rows={4}
                  placeholder={
                    reportErrorTarget.kind === 'profile'
                      ? 'Please detail the issue with this profile...'
                      : 'Please detail what is incorrect or missing in this posting...'
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white text-xs focus:outline-none focus:ring-2 focus:ring-rose-500/20 resize-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setReportErrorTarget(null);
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
                  showToast(
                    reportErrorTarget.kind === 'profile'
                      ? '✓ Profile report submitted successfully. Admin review team will verify this profile.'
                      : '✓ Error report submitted successfully. Admin review team will verify this listing.'
                  );
                  setReportErrorTarget(null);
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

      {/* Bottom-left Scroll to Top button (visible after scrolling) */}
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
