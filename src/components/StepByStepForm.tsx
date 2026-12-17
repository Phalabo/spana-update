import React, { useState, useEffect, useRef } from 'react';
import {
  IdCard,
  Mail,
  Briefcase,
  GraduationCap,
  FileText,
  Plus,
  Trash2,
  ChevronRight,
  ChevronLeft,
  Check,
  Heart,
  Car,
  MapPin,
  Phone,
  Award,
  RefreshCw,
  MessageCircle,
  Users,
  Languages,
  Loader2,
  AlertCircle,
  Wrench,
  Sparkles,
} from 'lucide-react';
import {
  ResumeData,
  ExperienceItem,
  EducationItem,
  TargetJob,
  CharacterReference,
  SkillProficiencyTier,
} from '../types/resume';
import { splitEditableNames, combineEditableNames } from '../utils/avatarUtils';
import {
  MARITAL_STATUS_OPTIONS,
  DRIVING_LICENSE_OPTIONS,
  HIGH_SCHOOL_GRADE_OPTIONS,
  combinePhysicalAddressLine,
  extractAgeFromSaId,
  extractWorkExperienceMetrics,
  formatShortDrivingLicense,
  isPresentPeriodMarker,
  normalizeWorkExperiencePeriod,
} from '../utils/cvMatchParameters';
import { auditResumeFieldIntegrity, type CvIntegrityIssue } from '../utils/cvFieldIntegrity';
import { searchLocalSaSubjects, normalizeInstitutionTypeKey } from '../data/saSubjectsModules';
import { computeCvCompleteness } from '../utils/matchingEngine';
import { SpanaReactionAvatar } from './SpanaReactionAvatar';
import { safeTryParseJson } from '../utils/safeFetchJson';
import {
  SA_TERTIARY_TYPES,
  SA_TERTIARY_NCV_LEVELS,
  SA_TERTIARY_NATED_LEVELS,
  SA_TERTIARY_GENERAL_LEVELS,
  SA_UNIVERSITY_ALL_LEVELS,
  searchLocalSaInstitutions,
  searchLocalSaCollegeCourses,
  searchLocalSaCertifications,
} from '../data/saInstitutionsCourses';

export interface StepByStepFormProps {
  resume: ResumeData;
  onUpdateResume: (updated: ResumeData) => void;
  onTailorSummaryRequest?: () => void;
  targetJob?: TargetJob;
  onComplete?: () => void;
  currentStep?: number;
  onStepChange?: (step: number) => void;
  onTogglePreview?: () => void;
  showPreview?: boolean;
}

export const FORM_STEPS = [
  { id: 1, name: 'Personal Details', shortName: 'Personal', icon: IdCard },
  { id: 2, name: 'Contact Information', shortName: 'Contact', icon: Mail },
  { id: 3, name: 'Education', shortName: 'Education', icon: GraduationCap },
  { id: 4, name: 'Work Experience', shortName: 'Experience', icon: Briefcase },
  { id: 5, name: 'Tools & Credentials', shortName: 'Tools & Certs', icon: Wrench },
  { id: 6, name: 'References & Summary', shortName: 'Summary', icon: FileText },
];

const SKILL_SECTION = {
  title: 'Aptitudes',
  explanation: 'List your core aptitudes, work style, values, and personal strengths',
  placeholder: 'e.g. Teamwork, Integrity, Attention to Detail, Analytical Problem-Solving',
};

const WORKPLACE_TOOLS_SECTION = {
  title: 'Workplace Tools',
  explanation: 'Add the workplace tools, software, machinery, and technical systems you operate.',
  placeholder: 'Type to search: e.g. Microsoft Excel, SAP ERP, Forklift, AutoCAD, POS System...',
};

const QUICK_SA_LANGUAGES = [
  'English',
  'isiZulu',
  'isiXhosa',
  'Afrikaans',
  'Sepedi',
  'Setswana',
  'Sesotho',
  'Xitsonga',
  'Siswati',
  'Tshivenda',
  'isiNdebele',
];

export const StepByStepForm: React.FC<StepByStepFormProps> = ({
  resume,
  onUpdateResume,
  targetJob,
  onComplete,
  currentStep: externalStep,
  onStepChange,
}) => {
  const [internalStep, setInternalStep] = useState<number>(1);
  const [validationAttempted, setValidationAttempted] = useState<boolean>(false);
  const rawStep = externalStep !== undefined ? externalStep : internalStep;
  const currentStep = Math.min(FORM_STEPS.length, Math.max(1, rawStep));

  const formScrollRef = useRef<HTMLDivElement>(null);

  const scrollFormToTop = () => {
    if (formScrollRef.current) {
      formScrollRef.current.scrollTop = 0;
    }
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  };

  useEffect(() => {
    scrollFormToTop();
  }, [currentStep]);

  const setCurrentStep = (step: number) => {
    const clamped = Math.min(FORM_STEPS.length, Math.max(1, step));
    setInternalStep(clamped);
    if (onStepChange) onStepChange(clamped);
    requestAnimationFrame(() => {
      scrollFormToTop();
    });
  };

  // Step 1: Language input
  const [langInput, setLangInput] = useState<string>('');

  // Step 4: Merged Essential Skills inputs + AI suggestions
  const [skillInput, setSkillInput] = useState<string>('');
  const [aiSkillSuggestions, setAiSkillSuggestions] = useState<string[]>([]);
  const [loadingSkillSuggestions, setLoadingSkillSuggestions] = useState<boolean>(false);
  const skillDebounceTimerRef = useRef<number | undefined>(undefined);

  // Step 3: Education type-to-search state keyed by stable section slot (e.g. 'High School-0')
  const [instSuggestions, setInstSuggestions] = useState<Record<string, string[]>>({});
  const [loadingInstSuggestions, setLoadingInstSuggestions] = useState<Record<string, boolean>>({});
  const [courseSuggestions, setCourseSuggestions] = useState<Record<string, string[]>>({});
  const [loadingCourseSuggestions, setLoadingCourseSuggestions] = useState<Record<string, boolean>>({});
  const [subjectInputs, setSubjectInputs] = useState<Record<string, string>>({});
  const [subjectSuggestions, setSubjectSuggestions] = useState<Record<string, string[]>>({});
  const [loadingSubjectSuggestions, setLoadingSubjectSuggestions] = useState<Record<string, boolean>>({});
  const [showSubjectsSlots, setShowSubjectsSlots] = useState<Record<string, boolean>>({});
  const subjectDebounceTimersRef = useRef<Record<string, number>>({});

  // Step 5: Workplace Tools, Certifications & Professional Registrations inputs
  const [workplaceToolInput, setWorkplaceToolInput] = useState<string>('');
  const [workplaceToolSuggestions, setWorkplaceToolSuggestions] = useState<string[]>([]);
  const [loadingWorkplaceToolSuggestions, setLoadingWorkplaceToolSuggestions] = useState<boolean>(false);
  const workplaceToolDebounceTimerRef = useRef<number | undefined>(undefined);
  const [certInput, setCertInput] = useState<string>('');
  const [regInput, setRegInput] = useState<string>('');

  // Step 8: Summary Option A (AI Summary with tone-named options) vs Option B (Type Summary)
  const [summaryMode, setSummaryMode] = useState<'ai' | 'type'>('ai');
  const [isGeneratingSummary, setIsGeneratingSummary] = useState<boolean>(false);
  const [summaryDrafts, setSummaryDrafts] = useState<Array<{ toneName: string; text: string }>>([]);
  const [selectedDraftIndex, setSelectedDraftIndex] = useState<number | null>(null);
  const [summaryNotice, setSummaryNotice] = useState<string | null>(null);
  const [improvingSummary, setImprovingSummary] = useState<boolean>(false);

  // Step 4 AI bullet rewrite state
  const [rewritingExpIdx, setRewritingExpIdx] = useState<number | null>(null);
  const [rewriteExpError, setRewriteExpError] = useState<Record<number, string>>({});

  const pInfo = resume.personalInfo || ({} as any);
  const exps = Array.isArray(resume.experience) ? resume.experience : [];
  const edus = Array.isArray(resume.education) ? resume.education : [];
  const skills = resume.skills || { technical: [], tools: [], soft: [], levels: {}, years: {} };
  const skillLevels = skills.levels || {};
  const skillYears = skills.years || {};
  const languages = Array.isArray(resume.languages) ? resume.languages : [];
  const characterRefs = Array.isArray(resume.characterReferences) ? resume.characterReferences : [];
  const completeness = React.useMemo(() => computeCvCompleteness(resume), [resume]);

  const [firstNameInput, setFirstNameInput] = useState<string>(() => splitEditableNames(pInfo.fullName).firstName);
  const [surnameInput, setSurnameInput] = useState<string>(() => splitEditableNames(pInfo.fullName).surname);

  useEffect(() => {
    const combinedLocal = combineEditableNames(firstNameInput, surnameInput);
    const externalTrimmed = (pInfo.fullName || '').trim();
    if (externalTrimmed !== combinedLocal) {
      const split = splitEditableNames(externalTrimmed);
      setFirstNameInput(split.firstName);
      setSurnameInput(split.surname);
    }
  }, [pInfo.fullName, firstNameInput, surnameInput]);

  useEffect(() => {
    return () => {
      if (skillDebounceTimerRef.current) window.clearTimeout(skillDebounceTimerRef.current);
      (Object.values(subjectDebounceTimersRef.current) as Array<number | undefined>).forEach((t) => {
        if (t) window.clearTimeout(t);
      });
      if (workplaceToolDebounceTimerRef.current) window.clearTimeout(workplaceToolDebounceTimerRef.current);
    };
  }, []);

  const handleUpdatePersonalInfo = (field: keyof ResumeData['personalInfo'], value: string | boolean) => {
    onUpdateResume({
      ...resume,
      personalInfo: {
        ...pInfo,
        [field]: value,
      },
    });
  };

  const handleUpdateAddressPart = (
    part: 'streetAddress' | 'suburb' | 'city' | 'areaCode',
    value: string
  ) => {
    const nextParts = {
      streetAddress: part === 'streetAddress' ? value : pInfo.streetAddress || '',
      suburb: part === 'suburb' ? value : pInfo.suburb || '',
      city: part === 'city' ? value : pInfo.city || '',
      areaCode: part === 'areaCode' ? value : pInfo.areaCode || '',
    };
    const combinedLocation = combinePhysicalAddressLine(nextParts);
    onUpdateResume({
      ...resume,
      personalInfo: {
        ...pInfo,
        [part]: value,
        location: combinedLocation || pInfo.location || '',
      },
    });
  };

  const handleUpdateFirstName = (firstName: string) => {
    setFirstNameInput(firstName);
    handleUpdatePersonalInfo('fullName', combineEditableNames(firstName, surnameInput));
  };

  const handleUpdateSurname = (surname: string) => {
    setSurnameInput(surname);
    handleUpdatePersonalInfo('fullName', combineEditableNames(firstNameInput, surname));
  };

  const languageLevelToLabel = (pct: number): string => {
    if (pct >= 90) return 'Native';
    if (pct >= 70) return 'Fluent';
    if (pct >= 40) return 'Conversational';
    return 'Basic';
  };

  const languageLabelToPct = (prof?: string, explicitLevel?: number): number => {
    if (typeof explicitLevel === 'number' && Number.isFinite(explicitLevel)) {
      return Math.max(10, Math.min(100, Math.round(explicitLevel)));
    }
    const p = String(prof || '').toLowerCase();
    if (p.includes('native') || p.includes('home') || p.includes('mother')) return 100;
    if (p.includes('fluent') || p.includes('proficient') || p.includes('advanced')) return 85;
    if (p.includes('conversational') || p.includes('intermediate')) return 60;
    if (p.includes('basic') || p.includes('beginner') || p.includes('elementary')) return 30;
    return 80;
  };

  // Languages handlers (Step 1)
  const handleAddLanguage = (nameRaw: string) => {
    const items = String(nameRaw || '')
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (items.length === 0) return;

    const existingLower = new Set(
      languages.map((l: any) => (typeof l === 'string' ? l : String(l?.language || '')).trim().toLowerCase())
    );
    const additions = items
      .filter((item) => {
        const key = item.toLowerCase();
        if (existingLower.has(key)) return false;
        existingLower.add(key);
        return true;
      })
      .map((item) => ({ language: item, proficiency: 'Fluent', level: 80 }));

    if (additions.length > 0) {
      onUpdateResume({
        ...resume,
        languages: [...languages, ...additions],
      });
    }
    setLangInput('');
  };

  const handleUpdateLanguageProficiency = (index: number, level: number) => {
    const clamped = Math.max(10, Math.min(100, Math.round(level)));
    const nextProficiency = languageLevelToLabel(clamped);
    const updated = languages.map((lang: any, idx: number) => {
      if (idx !== index) return lang;
      const langName = typeof lang === 'string' ? lang : String(lang?.language || '').trim();
      return {
        language: langName,
        proficiency: nextProficiency,
        level: clamped,
      };
    });
    onUpdateResume({
      ...resume,
      languages: updated,
    });
  };

  const handleRemoveLanguage = (index: number) => {
    onUpdateResume({
      ...resume,
      languages: languages.filter((_, i) => i !== index),
    });
  };

  // Experience handlers (Step 4)
  const createBlankExperienceItem = (): ExperienceItem => ({
    id: `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    company: '',
    role: '',
    reference: '',
    referenceName: '',
    referencePosition: '',
    referenceContact: '',
    startDate: '',
    endDate: '',
    isCurrent: false,
    highlights: [''],
  });

  const handleAddExperience = () => {
    onUpdateResume({
      ...resume,
      experience: [...exps, createBlankExperienceItem()],
    });
  };

  const upsertExperience = (existingIdx: number | null, patch: Partial<ExperienceItem>) => {
    if (existingIdx !== null && exps[existingIdx]) {
      const updated = [...exps];
      const nextItem: ExperienceItem = {
        ...updated[existingIdx],
        ...patch,
      };
      if ('referenceName' in patch || 'referencePosition' in patch || 'referenceContact' in patch) {
        const n = (nextItem.referenceName || '').trim();
        const p = (nextItem.referencePosition || '').trim();
        const c = (nextItem.referenceContact || '').trim();
        nextItem.reference = [n, p ? `(${p})` : '', c ? `- ${c}` : ''].filter(Boolean).join(' ');
      }
      updated[existingIdx] = nextItem;
      onUpdateResume({ ...resume, experience: updated });
      return;
    }
    const created: ExperienceItem = {
      ...createBlankExperienceItem(),
      ...patch,
    };
    const n = (created.referenceName || '').trim();
    const p = (created.referencePosition || '').trim();
    const c = (created.referenceContact || '').trim();
    created.reference = [n, p ? `(${p})` : '', c ? `- ${c}` : ''].filter(Boolean).join(' ');
    onUpdateResume({
      ...resume,
      experience: [...exps, created],
    });
  };

  const handleUpdateExpField = (index: number | null, field: keyof ExperienceItem, value: any) => {
    if (field === 'endDate') {
      const strVal = String(value || '');
      if (isPresentPeriodMarker(strVal)) {
        upsertExperience(index, { endDate: 'Present', isCurrent: true });
        return;
      }
      upsertExperience(index, { endDate: strVal, isCurrent: false });
      return;
    }
    upsertExperience(index, { [field]: value });
  };

  const handleNormalizeExpDatesOnBlur = (index: number | null) => {
    if (index === null || !exps[index]) return;
    const exp = exps[index];
    const period = normalizeWorkExperiencePeriod({
      startDate: exp.startDate,
      endDate: exp.endDate,
      isCurrent: exp.isCurrent,
    });
    if (
      period.startDate !== (exp.startDate || '').trim() ||
      period.endDate !== (exp.endDate || '').trim() ||
      period.isCurrent !== Boolean(exp.isCurrent)
    ) {
      upsertExperience(index, {
        startDate: period.startDate,
        endDate: period.endDate,
        isCurrent: period.isCurrent,
      });
    }
  };

  // Atomic handler for "I currently work here" so checking one role works immediately and unchecks any others
  const handleToggleCurrentExperience = (index: number | null, isCurrent: boolean) => {
    if (index === null) {
      const updatedExisting = isCurrent
        ? exps.map((item) =>
            item.isCurrent
              ? {
                  ...item,
                  isCurrent: false,
                  endDate: item.endDate === 'Present' ? '' : item.endDate || '',
                }
              : item
          )
        : exps;
      const created: ExperienceItem = {
        ...createBlankExperienceItem(),
        isCurrent,
        endDate: isCurrent ? 'Present' : '',
      };
      onUpdateResume({
        ...resume,
        experience: [...updatedExisting, created],
      });
      return;
    }

    const updated = exps.map((item, idx) => {
      if (idx === index) {
        return {
          ...item,
          isCurrent,
          endDate: isCurrent ? 'Present' : item.endDate === 'Present' ? '' : item.endDate || '',
        };
      }
      if (isCurrent && item.isCurrent) {
        return {
          ...item,
          isCurrent: false,
          endDate: item.endDate === 'Present' ? '' : item.endDate || '',
        };
      }
      return item;
    });
    onUpdateResume({
      ...resume,
      experience: updated,
    });
  };

  const handleDeleteExperience = (index: number) => {
    const updated = exps.filter((_, i) => i !== index);
    onUpdateResume({
      ...resume,
      experience: updated,
    });
  };

  const handleAddExpBullet = (expIndex: number | null) => {
    if (expIndex === null) {
      upsertExperience(null, { highlights: ['', ''] });
      return;
    }
    const updated = [...exps];
    const highlights = [...(updated[expIndex].highlights || [])];
    highlights.push('');
    updated[expIndex] = { ...updated[expIndex], highlights };
    onUpdateResume({ ...resume, experience: updated });
  };

  const handleUpdateExpBullet = (expIndex: number | null, bulletIndex: number, text: string) => {
    if (expIndex === null) {
      const highlights = [''];
      highlights[bulletIndex] = text;
      upsertExperience(null, { highlights });
      return;
    }
    const updated = [...exps];
    const highlights = [...(updated[expIndex].highlights || [])];
    highlights[bulletIndex] = text;
    updated[expIndex] = { ...updated[expIndex], highlights };
    onUpdateResume({ ...resume, experience: updated });
  };

  const handleDeleteExpBullet = (expIndex: number | null, bulletIndex: number) => {
    if (expIndex === null) return;
    const updated = [...exps];
    const highlights = (updated[expIndex].highlights || []).filter((_, i) => i !== bulletIndex);
    updated[expIndex] = { ...updated[expIndex], highlights };
    onUpdateResume({ ...resume, experience: updated });
  };

  // Education handlers (Step 3 — High School, Tertiary, University)
  const createBlankEducationItem = (level: 'High School' | 'Tertiary' | 'University'): EducationItem => ({
    id: `edu-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    level,
    institution: '',
    degree: '',
    field: '',
    subjects: [],
    graduationDate: '',
    enrollmentStatus: 'completed',
    subjectDisplayMode: 'hide_subjects',
    listModules: false,
  });

  const handleAddEducation = (level: 'High School' | 'Tertiary' | 'University', existingCount = 1) => {
    if (existingCount === 0) {
      onUpdateResume({
        ...resume,
        education: [...edus, createBlankEducationItem(level), createBlankEducationItem(level)],
      });
      return;
    }
    onUpdateResume({
      ...resume,
      education: [...edus, createBlankEducationItem(level)],
    });
  };

  const upsertSectionEducation = (
    sectionLevel: 'High School' | 'Tertiary' | 'University',
    existingIdx: number | null,
    patch: Partial<EducationItem>
  ) => {
    if (existingIdx !== null && edus[existingIdx]) {
      const updated = [...edus];
      updated[existingIdx] = {
        ...updated[existingIdx],
        ...patch,
      };
      onUpdateResume({ ...resume, education: updated });
      return;
    }
    const created: EducationItem = {
      ...createBlankEducationItem(sectionLevel),
      ...patch,
    };
    onUpdateResume({ ...resume, education: [...edus, created] });
  };

  const getDirectoryCategoryForLevel = (level: string): 'school' | 'college' | 'university' => {
    const canonical = normalizeInstitutionTypeKey(level);
    if (canonical === 'High School') return 'school';
    if (canonical === 'Tertiary') return 'college';
    return 'university';
  };

  const handleInstitutionInputChange = (
    slotKey: string,
    sectionLevel: 'High School' | 'Tertiary' | 'University',
    existingIdx: number | null,
    value: string
  ) => {
    upsertSectionEducation(sectionLevel, existingIdx, { institution: value });
    const timerKey = `inst-${slotKey}`;
    const existingTimer = subjectDebounceTimersRef.current[timerKey];
    if (existingTimer) window.clearTimeout(existingTimer);

    const localHits = searchLocalSaInstitutions(sectionLevel, value, 6).map((e) => e.name);
    setInstSuggestions((prev) => ({
      ...prev,
      [slotKey]: localHits.filter((n) => n.toLowerCase() !== value.trim().toLowerCase()),
    }));

    if (value.trim().length < 2) {
      setLoadingInstSuggestions((prev) => ({ ...prev, [slotKey]: false }));
      return;
    }

    subjectDebounceTimersRef.current[timerKey] = window.setTimeout(async () => {
      setLoadingInstSuggestions((prev) => ({ ...prev, [slotKey]: true }));
      try {
        const qs = new URLSearchParams({
          category: getDirectoryCategoryForLevel(sectionLevel),
          q: value.trim(),
          limit: '6',
        });
        const res = await fetch(`/api/sa-directory/search?${qs.toString()}`);
        if (res.ok) {
          const data = await safeTryParseJson<{ results?: any[] }>(res);
          const remote: string[] = Array.isArray(data?.results)
            ? data.results.map((r: any) => String(r?.name || '').trim()).filter(Boolean)
            : [];
          const merged = Array.from(new Set([...remote, ...localHits])).filter(
            (n) => n.toLowerCase() !== value.trim().toLowerCase()
          );
          setInstSuggestions((prev) => ({ ...prev, [slotKey]: merged.slice(0, 6) }));
        }
      } catch {
        // keep local hits
      } finally {
        setLoadingInstSuggestions((prev) => ({ ...prev, [slotKey]: false }));
      }
    }, 240);
  };

  const handleCourseInputChange = (
    slotKey: string,
    existingIdx: number | null,
    currentEdu: EducationItem | null,
    value: string
  ) => {
    const prevCourse = currentEdu?.course || '';
    const nextDegree = !currentEdu?.degree || currentEdu.degree === prevCourse ? value : currentEdu.degree;
    upsertSectionEducation('Tertiary', existingIdx, { course: value, degree: nextDegree });

    const timerKey = `course-${slotKey}`;
    const existingTimer = subjectDebounceTimersRef.current[timerKey];
    if (existingTimer) window.clearTimeout(existingTimer);

    const localHits = searchLocalSaCollegeCourses(value, 6).map((c) => c.name);
    setCourseSuggestions((prev) => ({
      ...prev,
      [slotKey]: localHits.filter((n) => n.toLowerCase() !== value.trim().toLowerCase()),
    }));

    if (value.trim().length < 2) {
      setLoadingCourseSuggestions((prev) => ({ ...prev, [slotKey]: false }));
      return;
    }

    subjectDebounceTimersRef.current[timerKey] = window.setTimeout(async () => {
      setLoadingCourseSuggestions((prev) => ({ ...prev, [slotKey]: true }));
      try {
        const qs = new URLSearchParams({
          category: 'college_course',
          q: value.trim(),
          limit: '6',
        });
        const res = await fetch(`/api/sa-directory/search?${qs.toString()}`);
        if (res.ok) {
          const data = await safeTryParseJson<{ results?: any[] }>(res);
          const remote: string[] = Array.isArray(data?.results)
            ? data.results.map((r: any) => String(r?.name || '').trim()).filter(Boolean)
            : [];
          const merged = Array.from(new Set([...remote, ...localHits])).filter(
            (n) => n.toLowerCase() !== value.trim().toLowerCase()
          );
          setCourseSuggestions((prev) => ({ ...prev, [slotKey]: merged.slice(0, 6) }));
        }
      } catch {
        // keep local hits
      } finally {
        setLoadingCourseSuggestions((prev) => ({ ...prev, [slotKey]: false }));
      }
    }, 240);
  };

  const fetchSubjectSuggestions = async (
    slotKey: string,
    level: string,
    query: string,
    exclude: string[]
  ) => {
    const trimmed = query.trim();
    const localHits = searchLocalSaSubjects(level, trimmed, exclude, 8).map((s) => s.name);
    setSubjectSuggestions((prev) => ({ ...prev, [slotKey]: localHits }));

    if (trimmed.length < 1) {
      setLoadingSubjectSuggestions((prev) => ({ ...prev, [slotKey]: false }));
      return;
    }

    setLoadingSubjectSuggestions((prev) => ({ ...prev, [slotKey]: true }));
    try {
      const qs = new URLSearchParams({
        institutionType: normalizeInstitutionTypeKey(level),
        q: trimmed,
        exclude: exclude.join(','),
        limit: '8',
      });
      const res = await fetch(`/api/subjects/search?${qs.toString()}`);
      if (res.ok) {
        const data = await safeTryParseJson<{ results?: any[] }>(res);
        const remoteNames: string[] = Array.isArray(data?.results)
          ? data.results.map((r: any) => String(r?.name || '').trim()).filter(Boolean)
          : [];
        const merged = Array.from(new Set([...remoteNames, ...localHits])).filter(
          (name) => !exclude.some((ex) => ex.toLowerCase() === name.toLowerCase())
        );
        setSubjectSuggestions((prev) => ({ ...prev, [slotKey]: merged.slice(0, 8) }));
      }
    } catch {
      // keep local SA catalog results on transient failure
    } finally {
      setLoadingSubjectSuggestions((prev) => ({ ...prev, [slotKey]: false }));
    }
  };

  const handleSubjectInputChange = (
    slotKey: string,
    level: string,
    value: string,
    existingList: string[]
  ) => {
    setSubjectInputs((prev) => ({ ...prev, [slotKey]: value }));
    const timerKey = `subj-${slotKey}`;
    const existingTimer = subjectDebounceTimersRef.current[timerKey];
    if (existingTimer) window.clearTimeout(existingTimer);

    const localImmediate = searchLocalSaSubjects(level, value, existingList, 8).map((s) => s.name);
    setSubjectSuggestions((prev) => ({ ...prev, [slotKey]: localImmediate }));

    if (value.trim().length < 1) {
      setLoadingSubjectSuggestions((prev) => ({ ...prev, [slotKey]: false }));
      return;
    }

    subjectDebounceTimersRef.current[timerKey] = window.setTimeout(() => {
      void fetchSubjectSuggestions(slotKey, level, value, existingList);
    }, 240);
  };

  const handleAddEduSubject = (
    slotKey: string,
    sectionLevel: 'High School' | 'Tertiary',
    existingIdx: number | null,
    currentEdu: EducationItem | null,
    rawSubject: string
  ) => {
    const clean = rawSubject.trim();
    if (!clean) return;
    const existingList = currentEdu
      ? Array.isArray(currentEdu.subjects)
        ? currentEdu.subjects
        : (currentEdu.field || '').split(',').map((s) => s.trim()).filter(Boolean)
      : [];
    if (existingList.some((s) => s.toLowerCase() === clean.toLowerCase())) {
      setSubjectInputs((prev) => ({ ...prev, [slotKey]: '' }));
      setSubjectSuggestions((prev) => ({ ...prev, [slotKey]: [] }));
      return;
    }
    const nextSubjects = [...existingList, clean];
    upsertSectionEducation(sectionLevel, existingIdx, {
      subjects: nextSubjects,
      field: nextSubjects.join(', '),
      listModules: true,
      subjectDisplayMode: 'show_subjects',
    });
    setShowSubjectsSlots((prev) => ({ ...prev, [slotKey]: true }));
    setSubjectInputs((prev) => ({ ...prev, [slotKey]: '' }));
    setSubjectSuggestions((prev) => ({
      ...prev,
      [slotKey]: (prev[slotKey] || []).filter((s) => s.toLowerCase() !== clean.toLowerCase()),
    }));
  };

  const handleRemoveEduSubject = (
    existingIdx: number,
    subjectToRemove: string
  ) => {
    const current = edus[existingIdx];
    if (!current) return;
    const existingList = Array.isArray(current.subjects)
      ? current.subjects
      : (current.field || '').split(',').map((s) => s.trim()).filter(Boolean);
    const nextSubjects = existingList.filter((s) => s !== subjectToRemove);
    const updated = [...edus];
    updated[existingIdx] = {
      ...current,
      subjects: nextSubjects,
      field: nextSubjects.join(', '),
    };
    onUpdateResume({ ...resume, education: updated });
  };

  // Step 5: Workplace Tools, Certifications, Professional Registrations, and Aptitudes
  const LEGACY_REG_HINT_RE =
    /\b(sanc|hpcsa|ecsa|sace|sacssp|saica|saipa|plato|sabsa|psira|sapc|lpc|sacpcmp|ahpcsa|cibd|registration|registered|reg\.?\s*no|council|statutory\s*body|board|pr\.?\s*eng|pr\.?\s*tech|ca\s*\(sa\)|practitioner|licen[cs]ed)\b/i;

  const combinedRegistrations = React.useMemo(() => {
    const legacyRegs = (Array.isArray(resume.certificationsAndRegistrations) ? resume.certificationsAndRegistrations : [])
      .map((c) => (typeof c === 'string' ? c.trim() : ''))
      .filter((c) => c && LEGACY_REG_HINT_RE.test(c));
    return Array.from(
      new Set(
        [
          ...(Array.isArray(resume.professionalRegistrations) ? resume.professionalRegistrations : []),
          ...legacyRegs,
        ]
          .map((c) => (typeof c === 'string' ? c.trim() : ''))
          .filter(Boolean)
      )
    );
  }, [resume.professionalRegistrations, resume.certificationsAndRegistrations]);

  const combinedCertifications = React.useMemo(() => {
    const regLowerSet = new Set(combinedRegistrations.map((r) => r.toLowerCase()));
    const legacyCerts = (Array.isArray(resume.certificationsAndRegistrations) ? resume.certificationsAndRegistrations : [])
      .map((c) => (typeof c === 'string' ? c.trim() : ''))
      .filter((c) => c && !LEGACY_REG_HINT_RE.test(c));
    return Array.from(
      new Set(
        [
          ...(Array.isArray(resume.certifications) ? resume.certifications : []),
          ...(Array.isArray(resume.certificationsWorkplace) ? resume.certificationsWorkplace : []),
          ...(Array.isArray(resume.certificationsGeneral) ? resume.certificationsGeneral : []),
          ...legacyCerts,
        ]
          .map((c) => (typeof c === 'string' ? c.trim() : ''))
          .filter((c) => Boolean(c) && !regLowerSet.has(c.toLowerCase()))
      )
    );
  }, [
    resume.certifications,
    resume.certificationsWorkplace,
    resume.certificationsGeneral,
    resume.certificationsAndRegistrations,
    combinedRegistrations,
  ]);

  const combinedWorkplaceTools = React.useMemo(
    () =>
      Array.from(
        new Set(
          [
            ...(Array.isArray(skills.technical) ? skills.technical : []),
            ...(Array.isArray(skills.tools) ? skills.tools : []),
            ...(Array.isArray(resume.certificationsTools) ? resume.certificationsTools : []),
          ]
            .map((c) => (typeof c === 'string' ? c.trim() : ''))
            .filter(Boolean)
        )
      ),
    [skills.technical, skills.tools, resume.certificationsTools]
  );

  // Dedicated Aptitudes list
  const combinedSkillsList = React.useMemo(
    () =>
      Array.from(
        new Set(
          [
            ...(Array.isArray(resume.aptitudes) ? resume.aptitudes : []),
            ...(Array.isArray(skills.soft) ? skills.soft : []),
          ]
            .map((s) => (typeof s === 'string' ? s.trim() : ''))
            .filter(Boolean)
        )
      ),
    [resume.aptitudes, skills.soft]
  );

  const handleAddCertification = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    if (combinedCertifications.some((c) => c.toLowerCase() === clean.toLowerCase())) {
      setCertInput('');
      return;
    }
    const nextCerts = Array.from(new Set([...(resume.certifications || []), clean]));
    onUpdateResume({
      ...resume,
      certifications: nextCerts,
    });
    setCertInput('');
  };

  const handleRemoveCertification = (certToRemove: string) => {
    const targetLower = certToRemove.toLowerCase();
    const filterItem = (arr?: string[]) => (arr || []).filter((c) => c.toLowerCase() !== targetLower);
    onUpdateResume({
      ...resume,
      certifications: filterItem(resume.certifications),
      certificationsWorkplace: filterItem(resume.certificationsWorkplace),
      certificationsGeneral: filterItem(resume.certificationsGeneral),
      certificationsAndRegistrations: filterItem(resume.certificationsAndRegistrations),
    });
  };

  const handleAddRegistration = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    if (combinedRegistrations.some((r) => r.toLowerCase() === clean.toLowerCase())) {
      setRegInput('');
      return;
    }
    const nextRegs = Array.from(new Set([...combinedRegistrations, clean]));
    onUpdateResume({
      ...resume,
      professionalRegistrations: nextRegs,
    });
    setRegInput('');
  };

  const handleRemoveRegistration = (regToRemove: string) => {
    const targetLower = regToRemove.toLowerCase();
    const nextRegs = combinedRegistrations.filter((r) => r.toLowerCase() !== targetLower);
    const nextLegacy = (resume.certificationsAndRegistrations || []).filter((r) => r.toLowerCase() !== targetLower);
    onUpdateResume({
      ...resume,
      professionalRegistrations: nextRegs,
      certificationsAndRegistrations: nextLegacy,
    });
  };

  const handleWorkplaceToolInputChange = (value: string) => {
    setWorkplaceToolInput(value);
    if (workplaceToolDebounceTimerRef.current) window.clearTimeout(workplaceToolDebounceTimerRef.current);

    const localHits = searchLocalSaCertifications(value, combinedWorkplaceTools, 8).map((c) => c.name);
    setWorkplaceToolSuggestions(localHits);

    if (value.trim().length < 1) {
      setLoadingWorkplaceToolSuggestions(false);
      return;
    }

    workplaceToolDebounceTimerRef.current = window.setTimeout(async () => {
      setLoadingWorkplaceToolSuggestions(true);
      try {
        const qs = new URLSearchParams({
          category: 'certification',
          q: value.trim(),
          exclude: combinedWorkplaceTools.join(','),
          limit: '8',
        });
        const [certRes, skillRes] = await Promise.all([
          fetch(`/api/sa-directory/search?${qs.toString()}`),
          value.trim().length >= 2
            ? fetch('/api/gemini/suggest-skills', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  query: value.trim(),
                  category: 'strengths',
                  existingSkills: combinedWorkplaceTools,
                  resume,
                  targetJob,
                }),
              })
            : Promise.resolve(null),
        ]);
        const certData = certRes && certRes.ok ? await safeTryParseJson<{ results?: any[] }>(certRes) : null;
        const skillData = skillRes && skillRes.ok ? await safeTryParseJson<{ suggestions?: string[] }>(skillRes) : null;
        const remoteCerts: string[] = Array.isArray(certData?.results)
          ? certData.results.map((r: any) => String(r?.name || '').trim()).filter(Boolean)
          : [];
        const remoteSkills: string[] = Array.isArray(skillData?.suggestions)
          ? skillData.suggestions.map((r: any) => String(r || '').trim()).filter(Boolean)
          : [];
        const merged = Array.from(new Set([...remoteSkills, ...remoteCerts, ...localHits])).filter(
          (name) => !combinedWorkplaceTools.some((ex) => ex.toLowerCase() === name.toLowerCase())
        );
        setWorkplaceToolSuggestions(merged.slice(0, 8));
      } catch {
        // keep local catalog results
      } finally {
        setLoadingWorkplaceToolSuggestions(false);
      }
    }, 240);
  };

  const handleSuggestCompetenciesFromExperience = async () => {
    setLoadingWorkplaceToolSuggestions(true);
    try {
      const res = await fetch('/api/gemini/suggest-skills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: workplaceToolInput || '',
          category: 'strengths',
          existingSkills: combinedWorkplaceTools,
          suggestFromExperience: true,
          resume,
          targetJob,
        }),
      });
      if (res.ok) {
        const data = await safeTryParseJson<{ suggestions?: string[] }>(res);
        const sugs = Array.isArray(data?.suggestions) ? data.suggestions : [];
        setWorkplaceToolSuggestions(
          sugs.filter((name) => !combinedWorkplaceTools.some((ex) => ex.toLowerCase() === name.toLowerCase()))
        );
      }
    } catch {
      // ignore transient error
    } finally {
      setLoadingWorkplaceToolSuggestions(false);
    }
  };

  const handleAddWorkplaceTool = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    if (combinedWorkplaceTools.some((c) => c.toLowerCase() === clean.toLowerCase())) {
      setWorkplaceToolInput('');
      return;
    }
    const nextTools = [...(resume.certificationsTools || []), clean];
    const nextTech = Array.from(new Set([...(skills.technical || []), clean]));
    const nextSkillTools = Array.from(new Set([...(skills.tools || []), clean]));

    onUpdateResume({
      ...resume,
      skills: {
        ...skills,
        technical: nextTech,
        tools: nextSkillTools,
        levels: {
          ...skillLevels,
          [clean]: skillLevels[clean] ?? 80,
        },
      },
      certificationsTools: nextTools,
    });
    setWorkplaceToolInput('');
    setWorkplaceToolSuggestions((prev) => prev.filter((s) => s.toLowerCase() !== clean.toLowerCase()));
  };

  const handleRemoveWorkplaceTool = (toolToRemove: string) => {
    const targetLower = toolToRemove.toLowerCase();
    const filterItem = (arr?: string[]) => (arr || []).filter((c) => c.toLowerCase() !== targetLower);
    const nextTools = filterItem(resume.certificationsTools);
    const nextSkillTools = filterItem(skills.tools);
    const nextSkillTech = filterItem(skills.technical);
    const nextLevels = { ...skillLevels };
    delete nextLevels[toolToRemove];

    onUpdateResume({
      ...resume,
      skills: {
        ...skills,
        technical: nextSkillTech,
        tools: nextSkillTools,
        levels: nextLevels,
      },
      certificationsTools: nextTools,
    });
  };

  const handleDeleteEducation = (index: number) => {
    const updated = edus.filter((_, i) => i !== index);
    onUpdateResume({
      ...resume,
      education: updated,
    });
  };

  // Aptitudes handlers (Dedicated aptitudes field + AI Suggestions)
  const fetchSkillSuggestions = async (query: string, currentList: string[]) => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setAiSkillSuggestions([]);
      setLoadingSkillSuggestions(false);
      return;
    }

    setLoadingSkillSuggestions(true);
    try {
      const res = await fetch('/api/gemini/suggest-skills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: trimmed,
          category: 'aptitudes',
          existingSkills: currentList,
          resume,
          targetJob,
        }),
      });
      if (res.ok) {
        const data = await safeTryParseJson<{ suggestions?: string[] }>(res);
        const sugs = Array.isArray(data?.suggestions) ? data.suggestions : [];
        setAiSkillSuggestions(sugs);
      }
    } catch {
      // ignore transient suggestion fetch errors
    } finally {
      setLoadingSkillSuggestions(false);
    }
  };

  const handleSkillInputChange = (value: string) => {
    setSkillInput(value);

    if (skillDebounceTimerRef.current) window.clearTimeout(skillDebounceTimerRef.current);

    if (value.trim().length < 2) {
      setAiSkillSuggestions([]);
      setLoadingSkillSuggestions(false);
      return;
    }

    skillDebounceTimerRef.current = window.setTimeout(() => {
      void fetchSkillSuggestions(value, combinedSkillsList);
    }, 280);
  };

  const handleAddSkillItem = (value: string) => {
    const parts = String(value || '')
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    const existingLower = new Set(combinedSkillsList.map((s) => s.toLowerCase()));
    const additions = parts.filter((item) => {
      const key = item.toLowerCase();
      if (existingLower.has(key)) return false;
      existingLower.add(key);
      return true;
    });
    if (additions.length > 0) {
      const nextAptitudes = Array.from(
        new Set([...(Array.isArray(resume.aptitudes) ? resume.aptitudes : []), ...(skills.soft || []), ...additions])
      );
      onUpdateResume({
        ...resume,
        aptitudes: nextAptitudes,
        skills: {
          ...skills,
          soft: nextAptitudes,
        },
      });
    }
    setSkillInput('');
    setAiSkillSuggestions([]);
  };

  const handleSuggestSkillsFromExperience = async () => {
    setLoadingSkillSuggestions(true);
    try {
      const res = await fetch('/api/gemini/suggest-skills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: skillInput || '',
          category: 'aptitudes',
          existingSkills: combinedSkillsList,
          suggestFromExperience: true,
          resume,
          targetJob,
        }),
      });
      if (res.ok) {
        const data = await safeTryParseJson<{ suggestions?: string[] }>(res);
        const sugs = Array.isArray(data?.suggestions) ? data.suggestions : [];
        setAiSkillSuggestions(sugs);
      }
    } catch {
      // ignore transient error
    } finally {
      setLoadingSkillSuggestions(false);
    }
  };

  const levelPctToTier = (pct: number): SkillProficiencyTier => {
    if (pct >= 90) return 'Expert';
    if (pct >= 70) return 'Advanced';
    if (pct >= 40) return 'Intermediate';
    return 'Beginner';
  };

  const tierToPct = (tier: SkillProficiencyTier): number => {
    if (tier === 'Expert') return 95;
    if (tier === 'Advanced') return 80;
    if (tier === 'Intermediate') return 55;
    return 25;
  };

  const handleUpdateSkillProficiency = (skillName: string, level: number) => {
    const clamped = Math.max(10, Math.min(100, Math.round(level)));
    onUpdateResume({
      ...resume,
      skills: {
        ...skills,
        levels: {
          ...skillLevels,
          [skillName]: clamped,
        },
      },
    });
  };

  const handleRemoveSkillItem = (tag: string) => {
    const targetLower = tag.toLowerCase();
    const nextLevels = { ...skillLevels };
    const nextYears = { ...skillYears };
    delete nextLevels[tag];
    delete nextYears[tag];
    const nextAptitudes = (Array.isArray(resume.aptitudes) ? resume.aptitudes : []).filter(
      (s) => s.toLowerCase() !== targetLower
    );
    const nextSoft = (skills.soft || []).filter((s) => s.toLowerCase() !== targetLower);
    onUpdateResume({
      ...resume,
      aptitudes: nextAptitudes,
      skills: {
        ...skills,
        soft: nextSoft,
        levels: nextLevels,
        years: nextYears,
      },
    });
  };

  const handleRewriteExpBullets = async (expIdx: number) => {
    const targetExp = exps[expIdx];
    if (!targetExp) return;
    setRewritingExpIdx(expIdx);
    setRewriteExpError((prev) => {
      const copy = { ...prev };
      delete copy[expIdx];
      return copy;
    });
    try {
      const res = await fetch('/api/gemini/rewrite-bullets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role: targetExp.role,
          company: targetExp.company,
          highlights: targetExp.highlights || [],
          summaryHint: resume.summary,
        }),
      });
      const data = await safeTryParseJson<{ bullets?: string[]; error?: string }>(res);
      const bullets = Array.isArray(data?.bullets) ? data.bullets : [];
      if (!res.ok || bullets.length === 0) {
        setRewriteExpError((prev) => ({
          ...prev,
          [expIdx]: data?.error || 'Could not rewrite bullets right now.',
        }));
        return;
      }
      const nextExps = exps.map((e, i) => (i === expIdx ? { ...e, highlights: bullets } : e));
      onUpdateResume({ ...resume, experience: nextExps });
    } catch {
      setRewriteExpError((prev) => ({
        ...prev,
        [expIdx]: 'Network error while rewriting bullets.',
      }));
    } finally {
      setRewritingExpIdx(null);
    }
  };

  const handleImproveSummaryText = async (sourceText: string, draftIdx?: number) => {
    const trimmed = sourceText.trim();
    if (!trimmed) {
      setSummaryNotice('Enter or choose a summary draft first before improving it.');
      return;
    }
    setImprovingSummary(true);
    setSummaryNotice(null);
    try {
      const res = await fetch('/api/gemini/improve-summary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentSummary: trimmed,
          resume,
          targetJob,
        }),
      });
      const data = await safeTryParseJson<{ improvedSummary?: string; error?: string }>(res);
      const improvedSummary = typeof data?.improvedSummary === 'string' ? data.improvedSummary : '';
      if (!res.ok || !improvedSummary) {
        setSummaryNotice(data?.error || 'Could not improve summary right now.');
        return;
      }
      if (typeof draftIdx === 'number') {
        setSummaryDrafts((prev) =>
          prev.map((d, i) => (i === draftIdx ? { ...d, text: improvedSummary } : d))
        );
        setSelectedDraftIndex(draftIdx);
      }
      onUpdateResume({ ...resume, summary: improvedSummary });
    } catch {
      setSummaryNotice('Network issue while improving summary. Please try again.');
    } finally {
      setImprovingSummary(false);
    }
  };

  // Character References handlers (Step 6)
  const handleAddCharacterRef = () => {
    const newRef: CharacterReference = {
      id: `ref-${Date.now()}`,
      name: '',
      relationship: '',
      companyOrAffiliation: '',
      phoneOrEmail: '',
    };
    onUpdateResume({
      ...resume,
      characterReferences: [...characterRefs, newRef],
    });
  };

  const handleUpdateCharacterRef = (index: number, field: keyof CharacterReference, value: string) => {
    const updated = [...characterRefs];
    updated[index] = {
      ...updated[index],
      [field]: value,
    };
    onUpdateResume({
      ...resume,
      characterReferences: updated,
    });
  };

  const handleDeleteCharacterRef = (index: number) => {
    const updated = characterRefs.filter((_, i) => i !== index);
    onUpdateResume({
      ...resume,
      characterReferences: updated,
    });
  };

  const autoSummaryAttemptedRef = React.useRef(false);

  // Summary AI Drafts Handler (Step 7: Option A - 3 tone-named editable options from all 7 steps)
  const handleGenerateSummaryOptions = async (applyFirstIfEmptyOnly: boolean = false) => {
    setIsGeneratingSummary(true);
    try {
      const res = await fetch('/api/gemini/tailor-summary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentSummary: resume.summary,
          resume,
          targetJob,
          experience: exps,
          education: edus,
          skills,
          personalInfo: pInfo,
          languages,
          characterReferences: characterRefs,
        }),
      });

      const data = (await safeTryParseJson<any>(res)) || {};
      if (res.ok) {
        const defaultTones = [
          'Confident & Direct',
          'Results & Impact-Focused',
          'Warm & Growth-Oriented',
        ];
        let namedOpts: Array<{ toneName: string; text: string }> = [];

        if (Array.isArray(data.namedOptions) && data.namedOptions.length > 0) {
          namedOpts = data.namedOptions
            .slice(0, 3)
            .map((item: any, i: number) => ({
              toneName: String(item?.toneName || defaultTones[i] || `Style ${i + 1}`).trim(),
              text: String(item?.text || '').trim(),
            }))
            .filter((item: { toneName: string; text: string }) => Boolean(item.text));
        } else {
          const fallbackTexts: string[] = Array.isArray(data.options) && data.options.length > 0
            ? data.options.slice(0, 3)
            : [data.tailoredSummary, ...(Array.isArray(data.variations) ? data.variations : [])]
                .filter(Boolean)
                .slice(0, 3);
          namedOpts = fallbackTexts.map((txt, i) => ({
            toneName: defaultTones[i] || `Style ${i + 1}`,
            text: txt,
          }));
        }

        if (namedOpts.length > 0) {
          setSummaryDrafts(namedOpts);
          setSummaryNotice(null);
          if (!applyFirstIfEmptyOnly || !resume.summary?.trim()) {
            setSelectedDraftIndex(0);
            onUpdateResume({
              ...resume,
              summary: namedOpts[0].text,
            });
          }
        }
      } else {
        setSummaryNotice(
          String(data?.error || '').trim() ||
            'Could not refresh summary drafts right now. You can switch to Option B to write your summary.'
        );
      }
    } catch {
      setSummaryNotice('Network issue while drafting summary options. Switch to Option B or tap Refresh Drafts to retry.');
    } finally {
      setIsGeneratingSummary(false);
    }
  };

  useEffect(() => {
    if (
      currentStep === 6 &&
      summaryMode === 'ai' &&
      summaryDrafts.length === 0 &&
      !isGeneratingSummary &&
      !autoSummaryAttemptedRef.current
    ) {
      autoSummaryAttemptedRef.current = true;
      handleGenerateSummaryOptions(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, summaryMode]);

  const handleSelectSummaryMode = (mode: 'ai' | 'type') => {
    setSummaryMode(mode);
    if (mode === 'ai' && summaryDrafts.length === 0 && !isGeneratingSummary) {
      autoSummaryAttemptedRef.current = true;
      handleGenerateSummaryOptions(true);
    }
  };

  const handleEditDraftOption = (idx: number, text: string) => {
    setSummaryDrafts((prev) => prev.map((item, i) => (i === idx ? { ...item, text } : item)));
    if (selectedDraftIndex === idx) {
      onUpdateResume({ ...resume, summary: text });
    }
  };

  const handleChooseDraftOption = (idx: number) => {
    const chosen = summaryDrafts[idx];
    if (!chosen) return;
    setSelectedDraftIndex(idx);
    onUpdateResume({ ...resume, summary: chosen.text });
  };

  const missingFields = React.useMemo(() => {
    const missing: Array<{ step: number; stepName: string; key: string; label: string }> = [];
    if (!firstNameInput.trim()) {
      missing.push({ step: 1, stepName: 'Personal Details', key: 'firstName', label: 'First Name' });
    }
    if (!surnameInput.trim()) {
      missing.push({ step: 1, stepName: 'Personal Details', key: 'surname', label: 'Surname' });
    }
    if (!(pInfo.email || '').trim()) {
      missing.push({ step: 2, stepName: 'Contact Information', key: 'email', label: 'Email Address' });
    }
    if (!(pInfo.phone || '').trim()) {
      missing.push({ step: 2, stepName: 'Contact Information', key: 'phone', label: 'Phone Number' });
    }
    edus.forEach((edu, i) => {
      if (!(edu.institution || '').trim()) {
        missing.push({ step: 3, stepName: 'Education', key: `edu-${i}-institution`, label: `Qualification #${i + 1} Institution` });
      }
      if (!(edu.degree || edu.course || edu.qualificationLevel || edu.highestLevelObtained || '').trim()) {
        missing.push({ step: 3, stepName: 'Education', key: `edu-${i}-degree`, label: `Qualification #${i + 1} Grade / Course / Qualification` });
      }
    });
    exps.forEach((exp, i) => {
      if (!(exp.company || '').trim()) {
        missing.push({ step: 4, stepName: 'Work Experience', key: `exp-${i}-company`, label: `Role #${i + 1} Company Name` });
      }
      if (!(exp.role || '').trim()) {
        missing.push({ step: 4, stepName: 'Work Experience', key: `exp-${i}-role`, label: `Role #${i + 1} Job Title` });
      }
      if (!exp.isCurrent && !isPresentPeriodMarker(exp.endDate) && !(exp.endDate || '').trim()) {
        missing.push({ step: 4, stepName: 'Work Experience', key: `exp-${i}-endDate`, label: `Role #${i + 1} End Date` });
      }
    });
    characterRefs.forEach((refItem, i) => {
      if (!(refItem.name || '').trim()) {
        missing.push({ step: 6, stepName: 'References & Summary', key: `ref-${i}-name`, label: `Reference #${i + 1} Name` });
      }
      if (!(refItem.relationship || '').trim()) {
        missing.push({ step: 6, stepName: 'References & Summary', key: `ref-${i}-role`, label: `Reference #${i + 1} Relationship` });
      }
      if (!(refItem.phoneOrEmail || '').trim()) {
        missing.push({ step: 6, stepName: 'References & Summary', key: `ref-${i}-contact`, label: `Reference #${i + 1} Phone or Email` });
      }
    });
    if (!(resume.summary || '').trim()) {
      missing.push({ step: 6, stepName: 'References & Summary', key: 'summary', label: 'Career Summary' });
    }
    return missing;
  }, [firstNameInput, surnameInput, pInfo.email, pInfo.phone, exps, edus, characterRefs, resume.summary]);

  const cvIntegrity = React.useMemo(() => auditResumeFieldIntegrity(resume), [resume]);

  const handleApplyIntegrityQuickFix = (issue: CvIntegrityIssue) => {
    const fix = issue.quickFix;
    if (!fix) return;

    if (fix.kind === 'normalize_present' && typeof fix.expIndex === 'number' && exps[fix.expIndex]) {
      const exp = exps[fix.expIndex];
      const period = normalizeWorkExperiencePeriod({
        startDate: exp.startDate,
        endDate: exp.endDate || 'Present',
        isCurrent: true,
      });
      upsertExperience(fix.expIndex, {
        startDate: period.startDate,
        endDate: 'Present',
        isCurrent: true,
      });
      return;
    }

    if (fix.kind === 'swap_dates' && typeof fix.expIndex === 'number' && exps[fix.expIndex]) {
      const exp = exps[fix.expIndex];
      upsertExperience(fix.expIndex, {
        startDate: exp.endDate || '',
        endDate: exp.startDate || '',
        isCurrent: isPresentPeriodMarker(exp.startDate),
      });
      return;
    }

    if (
      fix.kind === 'split_skills' &&
      fix.skillBucket &&
      typeof fix.skillIndex === 'number'
    ) {
      const currentSkills = resume.skills || { technical: [], soft: [], tools: [] };
      const list = Array.isArray(currentSkills[fix.skillBucket])
        ? [...currentSkills[fix.skillBucket]]
        : [];
      const rawItem = list[fix.skillIndex];
      if (!rawItem) return;
      const parts = rawItem
        .split(/[,;•|\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.length < 2) return;
      list.splice(fix.skillIndex, 1, ...parts);
      const deduped = Array.from(new Set(list));
      onUpdateResume({
        ...resume,
        skills: {
          ...currentSkills,
          [fix.skillBucket]: deduped,
        },
      });
    }
  };

  const isFieldInvalid = (key: string) => validationAttempted && missingFields.some((m) => m.key === key);

  const handleDoneClick = () => {
    if (missingFields.length > 0) {
      setValidationAttempted(true);
      const firstMissingStep = missingFields[0].step;
      if (firstMissingStep !== currentStep) {
        setCurrentStep(firstMissingStep);
      }
      return;
    }
    setValidationAttempted(false);
    onComplete?.();
  };

  return (
    <div
      data-cv-builder-form="true"
      className="flex flex-col h-full min-h-0 bg-slate-50/70 dark:bg-slate-900/60 overflow-hidden animate-fadeIn"
    >
      {/* Main Form Body - Scrollable */}
      <div ref={formScrollRef} className="flex-1 min-h-0 overflow-y-auto px-4 py-4">
        <div className="max-w-3xl mx-auto space-y-4">
        {/* Clean CV Completeness Bar */}
        <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-800/80 shadow-2xs space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <SpanaReactionAvatar
                state={completeness.score >= 85 ? 'approve' : 'reviewing'}
                size="sm"
              />
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 whitespace-nowrap">
                Progress
              </span>
              <span
                className={`text-xs font-extrabold tabular-nums ${
                  completeness.score >= 75
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : completeness.score >= 45
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-slate-700 dark:text-slate-200'
                }`}
              >
                {completeness.score}%
              </span>
              {(completeness.bonusPoints > 0 || completeness.score === 100) && (
                <span className="text-[11px] font-bold text-blue-600 dark:text-blue-400 tabular-nums whitespace-nowrap">
                  +{completeness.bonusPoints} bonus pts
                </span>
              )}
              <span className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                {completeness.nextTip}
              </span>
            </div>
          </div>

          <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-700 overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                completeness.score >= 75
                  ? 'bg-emerald-500'
                  : completeness.score >= 45
                  ? 'bg-amber-500'
                  : 'bg-slate-400'
              }`}
              style={{ width: `${Math.max(4, completeness.score)}%` }}
            />
          </div>
        </div>

        {/* Whole-CV Field Integrity & Oversized Text Guard */}
        {cvIntegrity.issues.length > 0 && (
          <div
            data-cv-integrity-banner="true"
            className={`p-3 rounded-xl border space-y-2 ${
              cvIntegrity.errorCount > 0
                ? 'bg-amber-50/95 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700 text-amber-950 dark:text-amber-100'
                : 'bg-sky-50/90 dark:bg-sky-950/35 border-sky-200 dark:border-sky-800 text-slate-800 dark:text-slate-100'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold">
                <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>
                  CV Field Check ({cvIntegrity.issues.length} item{cvIntegrity.issues.length === 1 ? '' : 's'} detected)
                </span>
              </div>
              <span className="text-[10.5px] font-medium text-slate-600 dark:text-slate-300">
                Prevents oversized dumps &amp; date/format mismatches
              </span>
            </div>
            <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
              {cvIntegrity.issues.slice(0, 6).map((issue) => (
                <div
                  key={issue.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white/85 dark:bg-slate-900/75 border border-slate-200/80 dark:border-slate-700/70 text-[11px]"
                >
                  <div className="min-w-0 flex-1">
                    <span
                      className={`font-bold mr-1.5 ${
                        issue.severity === 'error'
                          ? 'text-rose-700 dark:text-rose-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      Step {issue.step} · {issue.fieldLabel}:
                    </span>
                    <span className="text-slate-700 dark:text-slate-200">{issue.message}</span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {issue.quickFix && (
                      <button
                        type="button"
                        onClick={() => handleApplyIntegrityQuickFix(issue)}
                        className="px-2 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[10.5px] font-bold cursor-pointer"
                      >
                        {issue.quickFix.label}
                      </button>
                    )}
                    {issue.step !== currentStep && (
                      <button
                        type="button"
                        onClick={() => setCurrentStep(issue.step)}
                        className="px-2 py-1 rounded-md border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-[10.5px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        Open Step {issue.step}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {validationAttempted && missingFields.length > 0 && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-bold">
              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
              <span>Please complete all mandatory fields before finishing ({missingFields.length} remaining):</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {missingFields.map((m) => (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => setCurrentStep(m.step)}
                  className="px-2 sm:px-3 py-1.5 rounded-md bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-700 text-[11px] font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/50 cursor-pointer"
                >
                  Step {m.step}: {m.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* STEP 1: Personal Details + Languages */}
        {currentStep === 1 && (
          <div className="space-y-4 animate-fadeIn">
            <div className="border-b border-slate-200 dark:border-slate-800 pb-2.5">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <IdCard className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <span>Step 1: Personal Details</span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                First name, optional middle &amp; maiden names, surname, personal details, and languages spoken
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="order-1 sm:order-1">
                <label htmlFor="cv-first-name" className={`block text-xs font-semibold mb-1 ${isFieldInvalid('firstName') ? 'text-rose-600 dark:text-rose-400' : 'text-slate-700 dark:text-slate-300'}`}>
                  First Name <span className="text-rose-500">*</span>
                </label>
                <input
                  id="cv-first-name"
                  name="given-name"
                  type="text"
                  autoComplete="given-name"
                  placeholder="e.g. Sipho"
                  value={firstNameInput}
                  onChange={(e) => handleUpdateFirstName(e.target.value)}
                  className={`w-full text-xs px-3.5 py-[6px] rounded-xl border bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 ${
                    isFieldInvalid('firstName')
                      ? 'border-rose-500 ring-1 ring-rose-500/40 focus:ring-rose-500'
                      : 'border-slate-200 dark:border-slate-700 focus:ring-slate-900 dark:focus:ring-white'
                  }`}
                />
                {isFieldInvalid('firstName') && (
                  <p className="text-[10.5px] font-semibold text-rose-600 dark:text-rose-400 mt-1">First name is required.</p>
                )}
              </div>

              <div className="order-4 sm:order-2">
                <label htmlFor="cv-surname" className={`block text-xs font-semibold mb-1 ${isFieldInvalid('surname') ? 'text-rose-600 dark:text-rose-400' : 'text-slate-700 dark:text-slate-300'}`}>
                  Surname <span className="text-rose-500">*</span>
                </label>
                <input
                  id="cv-surname"
                  name="family-name"
                  type="text"
                  autoComplete="family-name"
                  placeholder="e.g. Dlamini"
                  value={surnameInput}
                  onChange={(e) => handleUpdateSurname(e.target.value)}
                  className={`w-full text-xs px-3.5 py-[6px] rounded-xl border bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 ${
                    isFieldInvalid('surname')
                      ? 'border-rose-500 ring-1 ring-rose-500/40 focus:ring-rose-500'
                      : 'border-slate-200 dark:border-slate-700 focus:ring-slate-900 dark:focus:ring-white'
                  }`}
                />
                {isFieldInvalid('surname') && (
                  <p className="text-[10.5px] font-semibold text-rose-600 dark:text-rose-400 mt-1">Surname is required.</p>
                )}
              </div>

              <div className="order-2 sm:order-3">
                <label htmlFor="cv-middle-names" className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-300">
                  Middle Names <span className="text-[10px] font-normal text-slate-400">(Optional)</span>
                </label>
                <input
                  id="cv-middle-names"
                  name="additional-name"
                  type="text"
                  autoComplete="additional-name"
                  placeholder="e.g. Thabo"
                  value={pInfo.middleNames || ''}
                  onChange={(e) => handleUpdatePersonalInfo('middleNames', e.target.value)}
                  className="w-full text-xs px-3.5 py-[6px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-white"
                />
              </div>

              <div className="order-3 sm:order-4">
                <label htmlFor="cv-maiden-name" className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-300">
                  Maiden Name <span className="text-[10px] font-normal text-slate-400">(Optional)</span>
                </label>
                <input
                  id="cv-maiden-name"
                  name="maiden-name"
                  type="text"
                  autoComplete="off"
                  placeholder="e.g. Ndlovu"
                  value={pInfo.maidenName || ''}
                  onChange={(e) => handleUpdatePersonalInfo('maidenName', e.target.value)}
                  className="w-full text-xs px-3.5 py-[6px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-white"
                />
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-100/70 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700/80 space-y-3">
              <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider block">
                Optional Identity & Personal Details
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="cv-id-number" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1 flex items-center justify-between gap-1">
                    <span className="flex items-center gap-1">
                      <IdCard className="w-3.5 h-3.5 text-slate-400" />
                      <span>ID / National ID</span>
                      <span className="text-[10px] font-normal text-slate-400">(POPIA)</span>
                    </span>
                    {(() => {
                      const derived = extractAgeFromSaId(pInfo.idNumber);
                      return derived.age !== null ? (
                        <span className="text-[10px] font-semibold text-blue-600 dark:text-blue-400">
                          Age: {derived.age}
                        </span>
                      ) : null;
                    })()}
                  </label>
                  <input
                    id="cv-id-number"
                    name="national-id"
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="e.g. 940212 5098 087"
                    value={pInfo.idNumber || ''}
                    onChange={(e) => handleUpdatePersonalInfo('idNumber', e.target.value)}
                    className="w-full text-xs px-3 py-[6px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900"
                  />
                </div>

                <div>
                  <label htmlFor="cv-marital-status" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1 flex items-center gap-1">
                    <Heart className="w-3.5 h-3.5 text-slate-400" />
                    <span>Marital Status</span>
                  </label>
                  <select
                    id="cv-marital-status"
                    name="marital-status"
                    value={pInfo.maritalStatus || ''}
                    onChange={(e) => handleUpdatePersonalInfo('maritalStatus', e.target.value)}
                    className="w-full text-xs px-3 py-[6px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900"
                  >
                    <option value="">Select marital status...</option>
                    {MARITAL_STATUS_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                    {pInfo.maritalStatus &&
                      !MARITAL_STATUS_OPTIONS.some((o) => o.toLowerCase() === String(pInfo.maritalStatus).toLowerCase()) && (
                        <option value={pInfo.maritalStatus}>{pInfo.maritalStatus}</option>
                      )}
                  </select>
                </div>

                <div>
                  <label htmlFor="cv-driving-license" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1 flex items-center gap-1">
                    <Car className="w-3.5 h-3.5 text-slate-400" />
                    <span>Driving License</span>
                  </label>
                  <select
                    id="cv-driving-license"
                    name="driving-license"
                    value={pInfo.drivingLicense ? formatShortDrivingLicense(pInfo.drivingLicense) : ''}
                    onChange={(e) => handleUpdatePersonalInfo('drivingLicense', e.target.value)}
                    className="w-full text-xs px-3 py-[6px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900"
                  >
                    <option value="">Select driving license...</option>
                    {DRIVING_LICENSE_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                    {(() => {
                      const normalizedVal = pInfo.drivingLicense
                        ? formatShortDrivingLicense(pInfo.drivingLicense)
                        : '';
                      if (
                        normalizedVal &&
                        !DRIVING_LICENSE_OPTIONS.some((o) => o.toLowerCase() === normalizedVal.toLowerCase())
                      ) {
                        return <option value={normalizedVal}>{normalizedVal}</option>;
                      }
                      return null;
                    })()}
                  </select>
                </div>
              </div>
            </div>

            {/* Languages Adder with Proficiency Sliders (matching Workplace Tools) */}
            <div className="p-3.5 rounded-xl bg-white dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700/80 space-y-3">
              <div>
                <h4 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Languages className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Languages</span>
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Add the languages you speak, then move each slider based on your fluency level.
                </p>
              </div>

              {/* Added Languages Sliders */}
              {languages.length > 0 && (
                <div className="space-y-2">
                  {languages.map((lang: any, idx: number) => {
                    const langLabel = typeof lang === 'string' ? lang : String(lang?.language || '').trim();
                    if (!langLabel) return null;
                    const pct = languageLabelToPct(
                      typeof lang === 'string' ? undefined : lang?.proficiency,
                      typeof lang === 'string' ? undefined : lang?.level
                    );
                    const currentTierLabel = languageLevelToLabel(pct);
                    return (
                      <div
                        key={`${langLabel}-${idx}`}
                        className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-700/80 space-y-1.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-slate-900 dark:text-white truncate">
                            {langLabel}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <select
                              aria-label={`${langLabel} fluency level`}
                              value={currentTierLabel}
                              onChange={(e) => {
                                const val = e.target.value;
                                const nextPct =
                                  val === 'Native'
                                    ? 100
                                    : val === 'Fluent'
                                    ? 80
                                    : val === 'Conversational'
                                    ? 55
                                    : 25;
                                handleUpdateLanguageProficiency(idx, nextPct);
                              }}
                              className="text-[10.5px] font-semibold px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 focus:outline-none cursor-pointer"
                            >
                              <option value="Basic">Basic</option>
                              <option value="Conversational">Conversational</option>
                              <option value="Fluent">Fluent</option>
                              <option value="Native">Native</option>
                            </select>
                            <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300 tabular-nums w-8 text-right">
                              {pct}%
                            </span>
                            <button
                              type="button"
                              onClick={() => handleRemoveLanguage(idx)}
                              className="text-slate-400 hover:text-rose-500 cursor-pointer p-0.5"
                              title={`Remove ${langLabel}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                        <input
                          type="range"
                          min={10}
                          max={100}
                          step={5}
                          aria-label={`${langLabel} proficiency`}
                          value={pct}
                          onChange={(e) => handleUpdateLanguageProficiency(idx, Number(e.target.value))}
                          className="w-full h-1.5 accent-slate-900 dark:accent-white cursor-pointer"
                        />
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="flex gap-2">
                <input
                  id="cv-language-input"
                  name="language"
                  aria-label="Language Spoken"
                  type="text"
                  autoComplete="language"
                  placeholder="e.g. English, isiZulu, Afrikaans"
                  value={langInput}
                  onChange={(e) => setLangInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddLanguage(langInput);
                    }
                  }}
                  className="flex-1 text-xs px-3 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900 dark:focus:ring-white"
                />
                <button
                  type="button"
                  onClick={() => handleAddLanguage(langInput)}
                  className="px-2 sm:px-3 py-1.5 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-bold cursor-pointer shrink-0 whitespace-nowrap"
                >
                  Add
                </button>
              </div>

              {/* Quick-add SA Languages */}
              <div className="flex flex-wrap gap-1.5">
                {QUICK_SA_LANGUAGES.filter(
                  (ql) =>
                    !languages.some(
                      (l: any) => (typeof l === 'string' ? l : String(l?.language || '')).trim().toLowerCase() === ql.toLowerCase()
                    )
                ).map((ql) => (
                  <button
                    key={ql}
                    type="button"
                    onClick={() => handleAddLanguage(ql)}
                    className="px-2 sm:px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-blue-500 hover:text-blue-600 text-[11px] font-bold cursor-pointer transition-colors whitespace-nowrap"
                  >
                    + {ql}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* STEP 2: Contact Information */}
        {currentStep === 2 && (
          <div className="space-y-4 animate-fadeIn">
            <div className="border-b border-slate-200 dark:border-slate-800 pb-2.5">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Mail className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <span>Step 2: Contact Information</span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                How recruiters and hiring managers reach you directly
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label htmlFor="cv-email" className={`block text-xs font-semibold mb-1 flex items-center gap-1 ${isFieldInvalid('email') ? 'text-rose-600 dark:text-rose-400' : 'text-slate-700 dark:text-slate-300'}`}>
                  <Mail className="w-3.5 h-3.5 text-slate-400" />
                  <span>Email Address <span className="text-rose-500">*</span></span>
                </label>
                <input
                  id="cv-email"
                  name="email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  placeholder="sipho.dlamini@gmail.com"
                  value={pInfo.email || ''}
                  onChange={(e) => handleUpdatePersonalInfo('email', e.target.value)}
                  className={`w-full text-xs px-3.5 py-[6px] rounded-xl border bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 ${
                    isFieldInvalid('email')
                      ? 'border-rose-500 ring-1 ring-rose-500/40 focus:ring-rose-500'
                      : 'border-slate-200 dark:border-slate-700 focus:ring-slate-900'
                  }`}
                />
                {isFieldInvalid('email') && (
                  <p className="text-[10.5px] font-semibold text-rose-600 dark:text-rose-400 mt-1">Email address is required.</p>
                )}
              </div>

              <div>
                <label htmlFor="cv-phone" className={`block text-xs font-semibold mb-1 flex items-center gap-1 ${isFieldInvalid('phone') ? 'text-rose-600 dark:text-rose-400' : 'text-slate-700 dark:text-slate-300'}`}>
                  <Phone className="w-3.5 h-3.5 text-slate-400" />
                  <span>Phone Number <span className="text-rose-500">*</span></span>
                </label>
                <input
                  id="cv-phone"
                  name="tel"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="072 123 4567"
                  value={pInfo.phone || ''}
                  onChange={(e) => handleUpdatePersonalInfo('phone', e.target.value)}
                  className={`w-full text-xs px-3.5 py-[6px] rounded-xl border bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 ${
                    isFieldInvalid('phone')
                      ? 'border-rose-500 ring-1 ring-rose-500/40 focus:ring-rose-500'
                      : 'border-slate-200 dark:border-slate-700 focus:ring-slate-900'
                  }`}
                />
                {isFieldInvalid('phone') && (
                  <p className="text-[10.5px] font-semibold text-rose-600 dark:text-rose-400 mt-1">Phone number is required.</p>
                )}
              </div>
            </div>

            {/* Physical Address (4 separate fields, rendered on CV as a single line) */}
            <div className="p-3.5 rounded-xl bg-white dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700/80 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Physical Address</span>
                </span>
                {pInfo.location && (
                  <span className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate max-w-full sm:max-w-[300px]">
                    CV line: {pInfo.location}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="cv-street-address" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Street Address / House Number
                  </label>
                  <input
                    id="cv-street-address"
                    name="address-line1"
                    type="text"
                    autoComplete="address-line1"
                    placeholder="e.g. 42 Rivonia Road"
                    value={pInfo.streetAddress || ''}
                    onChange={(e) => handleUpdateAddressPart('streetAddress', e.target.value)}
                    className="w-full text-xs px-3 py-[6px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>

                <div>
                  <label htmlFor="cv-suburb" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Suburb
                  </label>
                  <input
                    id="cv-suburb"
                    name="address-level3"
                    type="text"
                    autoComplete="off"
                    placeholder="e.g. Sandton"
                    value={pInfo.suburb || ''}
                    onChange={(e) => handleUpdateAddressPart('suburb', e.target.value)}
                    className="w-full text-xs px-3 py-[6px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>

                <div>
                  <label htmlFor="cv-city" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    City
                  </label>
                  <input
                    id="cv-city"
                    name="address-level2"
                    type="text"
                    autoComplete="address-level2"
                    placeholder="e.g. Johannesburg"
                    value={pInfo.city || ''}
                    onChange={(e) => handleUpdateAddressPart('city', e.target.value)}
                    className="w-full text-xs px-3 py-[6px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>

                <div>
                  <label htmlFor="cv-area-code" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Area Code
                  </label>
                  <input
                    id="cv-area-code"
                    name="postal-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="postal-code"
                    placeholder="e.g. 2196"
                    value={pInfo.areaCode || ''}
                    onChange={(e) => handleUpdateAddressPart('areaCode', e.target.value)}
                    className="w-full text-xs px-3 py-[6px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
              <div>
                <label htmlFor="cv-whatsapp" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1 flex items-center justify-between gap-1">
                  <span className="flex items-center gap-1">
                    <MessageCircle className="w-3.5 h-3.5 text-emerald-600" />
                    <span>WhatsApp Number</span>
                  </span>
                  <span className="text-[10px] font-medium text-slate-400">Optional</span>
                </label>
                <input
                  id="cv-whatsapp"
                  name="whatsapp"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="072 123 4567"
                  value={pInfo.whatsapp || pInfo.github || ''}
                  onChange={(e) => {
                    handleUpdatePersonalInfo('whatsapp', e.target.value);
                    handleUpdatePersonalInfo('github', e.target.value);
                  }}
                  className="w-full text-xs px-3.5 py-[6px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>
            </div>
          </div>
        )}

        {/* STEP 3: Education (High School, Tertiary, University) */}
        {currentStep === 3 && (() => {
          const indexedEdus = edus.map((item, idx) => ({
            item,
            idx,
            section: (
              normalizeInstitutionTypeKey(item.level || 'High School') === 'High School'
                ? 'High School'
                : normalizeInstitutionTypeKey(item.level || 'High School') === 'Tertiary'
                ? 'Tertiary'
                : 'University'
            ) as 'High School' | 'Tertiary' | 'University',
          }));

          const highSchoolSlots = indexedEdus.filter((e) => e.section === 'High School');
          const tertiarySlots = indexedEdus.filter((e) => e.section === 'Tertiary');
          const universitySlots = indexedEdus.filter((e) => e.section === 'University');

          const renderSubjectPicker = (
            slotKey: string,
            sectionLevel: 'High School' | 'Tertiary',
            existingIdx: number | null,
            edu: EducationItem | null
          ) => {
            const subjList = edu
              ? Array.isArray(edu.subjects) && edu.subjects.length > 0
                ? edu.subjects
                : (edu.field || '').split(',').map((s) => s.trim()).filter(Boolean)
              : [];
            const isListed =
              showSubjectsSlots[slotKey] !== undefined
                ? showSubjectsSlots[slotKey]
                : Boolean(
                    edu &&
                      edu.subjectDisplayMode !== 'hide_subjects' &&
                      (edu.listModules || subjList.length > 0)
                  );
            const subjDraft = subjectInputs[slotKey] || '';
            const activeSubjSugs = (
              subjectSuggestions[slotKey] && subjectSuggestions[slotKey].length > 0
                ? subjectSuggestions[slotKey]
                : subjDraft.trim().length > 0
                ? searchLocalSaSubjects(sectionLevel, subjDraft, subjList, 8).map((s) => s.name)
                : []
            ).filter((sug) => !subjList.some((item) => item.toLowerCase() === sug.toLowerCase()));
            const isLoadingSubj = Boolean(loadingSubjectSuggestions[slotKey]);

            return (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-700/60 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    List subjects? <span className="text-[10px] text-slate-400">(Optional)</span>
                  </span>
                  <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setShowSubjectsSlots((prev) => ({ ...prev, [slotKey]: false }));
                        if (existingIdx !== null) {
                          upsertSectionEducation(sectionLevel, existingIdx, {
                            listModules: false,
                            subjectDisplayMode: 'hide_subjects',
                          });
                        }
                      }}
                      className={`px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold cursor-pointer transition-colors ${
                        !isListed
                          ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      No
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowSubjectsSlots((prev) => ({ ...prev, [slotKey]: true }));
                        if (existingIdx !== null) {
                          upsertSectionEducation(sectionLevel, existingIdx, {
                            listModules: true,
                            subjectDisplayMode: 'show_subjects',
                          });
                        }
                      }}
                      className={`px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold cursor-pointer transition-colors ${
                        isListed
                          ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      Yes
                    </button>
                  </div>
                </div>

                {isListed && (
                  <div className="space-y-2">
                    {subjList.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {subjList.map((subj) => (
                          <span
                            key={subj}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-700 text-slate-800 dark:text-slate-100 text-[11px] font-medium border border-slate-200 dark:border-slate-600"
                          >
                            <span>{subj}</span>
                            {existingIdx !== null && (
                              <button
                                type="button"
                                onClick={() => handleRemoveEduSubject(existingIdx, subj)}
                                className="text-slate-400 hover:text-rose-500 cursor-pointer ml-0.5"
                                title={`Remove ${subj}`}
                              >
                                ×
                              </button>
                            )}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="flex gap-2">
                      <input
                        id={`cv-edu-${slotKey}-subjects`}
                        type="text"
                        autoComplete="off"
                        placeholder={
                          sectionLevel === 'High School'
                            ? 'Type to search: e.g. Mathematics, Accounting, Physical Sciences'
                            : 'Type to search: e.g. Financial Accounting, Electrical Trade Theory'
                        }
                        value={subjDraft}
                        onFocus={() => {
                          if (!subjectSuggestions[slotKey] || subjectSuggestions[slotKey].length === 0) {
                            setSubjectSuggestions((prev) => ({
                              ...prev,
                              [slotKey]: searchLocalSaSubjects(sectionLevel, subjDraft, subjList, 6).map((s) => s.name),
                            }));
                          }
                        }}
                        onChange={(e) => handleSubjectInputChange(slotKey, sectionLevel, e.target.value, subjList)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddEduSubject(slotKey, sectionLevel, existingIdx, edu, subjDraft);
                          }
                        }}
                        className="flex-1 text-xs px-3 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900"
                      />
                      <button
                        type="button"
                        onClick={() => handleAddEduSubject(slotKey, sectionLevel, existingIdx, edu, subjDraft)}
                        className="px-2 sm:px-3 py-1.5 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-bold cursor-pointer shrink-0 whitespace-nowrap"
                      >
                        Add
                      </button>
                    </div>
                    {(isLoadingSubj || activeSubjSugs.length > 0) && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {isLoadingSubj ? (
                          <span className="text-[10.5px] text-slate-400 flex items-center gap-1">
                            <Loader2 className="w-3 h-3 animate-spin" />
                            Searching subjects...
                          </span>
                        ) : (
                          activeSubjSugs.map((sug) => (
                            <button
                              key={sug}
                              type="button"
                              onClick={() => handleAddEduSubject(slotKey, sectionLevel, existingIdx, edu, sug)}
                              className="px-2 sm:px-3 py-1.5 rounded-md border border-blue-200 dark:border-blue-800/80 bg-blue-50/70 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-[11px] font-bold cursor-pointer transition-colors"
                            >
                              + {sug}
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          };

          const renderInstitutionAutocomplete = (
            slotKey: string,
            sectionLevel: 'High School' | 'Tertiary' | 'University',
            existingIdx: number | null,
            edu: EducationItem | null,
            label: string,
            placeholder: string
          ) => {
            const instVal = edu?.institution || '';
            const instSugs =
              instSuggestions[slotKey] && instSuggestions[slotKey].length > 0
                ? instSuggestions[slotKey]
                : instVal.trim().length >= 2
                ? searchLocalSaInstitutions(sectionLevel, instVal, 6)
                    .map((e) => e.name)
                    .filter((n) => n.toLowerCase() !== instVal.trim().toLowerCase())
                : [];
            const isLoadingInst = Boolean(loadingInstSuggestions[slotKey]);
            const invalid = existingIdx !== null && isFieldInvalid(`edu-${existingIdx}-institution`);

            return (
              <div>
                <label
                  htmlFor={`cv-edu-${slotKey}-institution`}
                  className={`block text-xs font-medium mb-1 ${invalid ? 'text-rose-600 dark:text-rose-400' : 'text-slate-700 dark:text-slate-300'}`}
                >
                  {label} {existingIdx !== null && <span className="text-rose-500">*</span>}
                </label>
                <input
                  id={`cv-edu-${slotKey}-institution`}
                  type="text"
                  autoComplete="off"
                  placeholder={placeholder}
                  value={instVal}
                  onFocus={() => {
                    if (!instSuggestions[slotKey] || instSuggestions[slotKey].length === 0) {
                      setInstSuggestions((prev) => ({
                        ...prev,
                        [slotKey]: searchLocalSaInstitutions(sectionLevel, instVal, 5).map((x) => x.name),
                      }));
                    }
                  }}
                  onChange={(e) => handleInstitutionInputChange(slotKey, sectionLevel, existingIdx, e.target.value)}
                  className={`w-full text-xs px-3 py-[5px] rounded-lg border bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-1 ${
                    invalid
                      ? 'border-rose-500 ring-1 ring-rose-500/40 focus:ring-rose-500'
                      : 'border-slate-200 dark:border-slate-700 focus:ring-slate-900'
                  }`}
                />
                {(isLoadingInst || instSugs.length > 0) && (
                  <div className="pt-1.5 flex flex-wrap items-center gap-1.5">
                    {isLoadingInst ? (
                      <span className="text-[10.5px] text-slate-400 flex items-center gap-1">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        Searching directory...
                      </span>
                    ) : (
                      instSugs.map((sug) => (
                        <button
                          key={sug}
                          type="button"
                          onClick={() => {
                            upsertSectionEducation(sectionLevel, existingIdx, { institution: sug });
                            setInstSuggestions((prev) => ({ ...prev, [slotKey]: [] }));
                          }}
                          className="px-2 sm:px-3 py-1.5 rounded-md border border-blue-200 dark:border-blue-800/80 bg-blue-50/70 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-[11px] font-bold cursor-pointer transition-colors"
                        >
                          {sug}
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            );
          };

          const hsRenderList = highSchoolSlots.length > 0 ? highSchoolSlots : [{ item: null as EducationItem | null, idx: null as number | null }];
          const tertiaryRenderList = tertiarySlots.length > 0 ? tertiarySlots : [{ item: null as EducationItem | null, idx: null as number | null }];
          const universityRenderList = universitySlots.length > 0 ? universitySlots : [{ item: null as EducationItem | null, idx: null as number | null }];

          return (
            <div className="space-y-4 animate-fadeIn">
              <div className="border-b border-slate-200 dark:border-slate-800 pb-2.5">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <GraduationCap className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>Step 3: Education</span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Fill in whichever applies to you — High School, Tertiary Qualifications, or University.
                </p>
              </div>

              {/* 1. HIGH SCHOOL */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                    High School
                  </h4>
                  {highSchoolSlots.length > 0 && (
                    <button
                      type="button"
                      onClick={() => handleAddEducation('High School')}
                      className="px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Add Another</span>
                    </button>
                  )}
                </div>

                {hsRenderList.map(({ item: edu, idx: existingIdx }, slotIdx) => {
                  const slotKey = `High School-${slotIdx}`;
                  const gradeInvalid = existingIdx !== null && isFieldInvalid(`edu-${existingIdx}-degree`);
                  return (
                    <div
                      key={edu?.id || slotKey}
                      className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 shadow-2xs space-y-3"
                    >
                      {existingIdx !== null && (
                        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-700/60 pb-2">
                          <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                            High School #{slotIdx + 1}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleDeleteEducation(existingIdx)}
                            className="px-2 py-1.5 rounded-md text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Remove</span>
                          </button>
                        </div>
                      )}

                      {renderInstitutionAutocomplete(
                        slotKey,
                        'High School',
                        existingIdx,
                        edu,
                        'School Attended',
                        'e.g. Pretoria Boys High School, Morris Isaacson High...'
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor={`cv-edu-${slotKey}-grade`}
                            className={`block text-xs font-medium mb-1 ${gradeInvalid ? 'text-rose-600 dark:text-rose-400' : 'text-slate-700 dark:text-slate-300'}`}
                          >
                            Grade {existingIdx !== null && <span className="text-rose-500">*</span>}
                          </label>
                          <select
                            id={`cv-edu-${slotKey}-grade`}
                            value={edu?.degree || edu?.highestLevelObtained || ''}
                            onChange={(e) =>
                              upsertSectionEducation('High School', existingIdx, {
                                degree: e.target.value,
                                highestLevelObtained: e.target.value,
                              })
                            }
                            className={`w-full text-xs px-3 py-[5px] rounded-lg border bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-1 ${
                              gradeInvalid
                                ? 'border-rose-500 ring-1 ring-rose-500/40 focus:ring-rose-500'
                                : 'border-slate-200 dark:border-slate-700 focus:ring-slate-900'
                            }`}
                          >
                            <option value="">Select grade...</option>
                            {HIGH_SCHOOL_GRADE_OPTIONS.map((grade) => (
                              <option key={grade} value={grade}>
                                {grade}
                              </option>
                            ))}
                            {edu?.degree &&
                              !HIGH_SCHOOL_GRADE_OPTIONS.some((g) => g.toLowerCase() === String(edu.degree).toLowerCase()) && (
                                <option value={edu.degree}>{edu.degree}</option>
                              )}
                          </select>
                        </div>

                        <div>
                          <label htmlFor={`cv-edu-${slotKey}-year`} className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                            Year Completed
                          </label>
                          <input
                            id={`cv-edu-${slotKey}-year`}
                            type="text"
                            inputMode="numeric"
                            autoComplete="off"
                            placeholder="e.g. 2021"
                            value={edu?.graduationDate || ''}
                            onChange={(e) =>
                              upsertSectionEducation('High School', existingIdx, { graduationDate: e.target.value })
                            }
                            className="w-full text-xs px-3 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900"
                          />
                        </div>
                      </div>

                      {renderSubjectPicker(slotKey, 'High School', existingIdx, edu)}
                    </div>
                  );
                })}
              </div>

              {/* 2. TERTIARY QUALIFICATIONS */}
              <div className="space-y-3 pt-1">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                    Tertiary Qualifications
                  </h4>
                  {tertiarySlots.length > 0 && (
                    <button
                      type="button"
                      onClick={() => handleAddEducation('Tertiary')}
                      className="px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Add Another</span>
                    </button>
                  )}
                </div>

                {tertiaryRenderList.map(({ item: edu, idx: existingIdx }, slotIdx) => {
                  const slotKey = `Tertiary-${slotIdx}`;
                  const combinedTertText = `${edu?.highestLevelObtained || ''} ${edu?.course || ''} ${edu?.degree || ''}`;
                  const inferredType =
                    edu?.tertiaryType ||
                    (/\bncv\b/i.test(combinedTertText)
                      ? 'NCV'
                      : /\bn[1-6]\b|\bnated\b/i.test(combinedTertText)
                      ? 'NATED'
                      : /\bhigher certificate\b/i.test(combinedTertText)
                      ? 'Higher Certificate'
                      : /\bdiploma\b/i.test(combinedTertText)
                      ? 'National Diploma'
                      : /\bqcto\b|\boccupational\b/i.test(combinedTertText)
                      ? 'QCTO / Occupational'
                      : /\btrade\b|\bshort course\b|\bskills programme\b/i.test(combinedTertText)
                      ? 'Trade / Short Course'
                      : '');
                  const levelOptions =
                    inferredType === 'NCV'
                      ? SA_TERTIARY_NCV_LEVELS
                      : inferredType === 'NATED'
                      ? SA_TERTIARY_NATED_LEVELS
                      : inferredType === 'Higher Certificate' ||
                        inferredType === 'National Diploma' ||
                        inferredType === 'QCTO / Occupational' ||
                        inferredType === 'Trade / Short Course'
                      ? SA_TERTIARY_GENERAL_LEVELS
                      : [...SA_TERTIARY_GENERAL_LEVELS, ...SA_TERTIARY_NCV_LEVELS, ...SA_TERTIARY_NATED_LEVELS];
                  const courseVal = edu?.course ?? edu?.degree ?? '';
                  const courseSugs =
                    courseSuggestions[slotKey] && courseSuggestions[slotKey].length > 0
                      ? courseSuggestions[slotKey]
                      : courseVal.trim().length >= 2
                      ? searchLocalSaCollegeCourses(courseVal, 6)
                          .map((c) => c.name)
                          .filter((n) => n.toLowerCase() !== courseVal.trim().toLowerCase())
                      : [];
                  const isLoadingCourse = Boolean(loadingCourseSuggestions[slotKey]);
                  const courseInvalid = existingIdx !== null && isFieldInvalid(`edu-${existingIdx}-degree`);

                  return (
                    <div
                      key={edu?.id || slotKey}
                      className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 shadow-2xs space-y-3"
                    >
                      {existingIdx !== null && (
                        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-700/60 pb-2">
                          <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                            Tertiary Qualification #{slotIdx + 1}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleDeleteEducation(existingIdx)}
                            className="px-2 py-1.5 rounded-md text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Remove</span>
                          </button>
                        </div>
                      )}

                      {renderInstitutionAutocomplete(
                        slotKey,
                        'Tertiary',
                        existingIdx,
                        edu,
                        'College / Institution',
                        'e.g. False Bay TVET College, Rosebank College, Boston City Campus...'
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label htmlFor={`cv-edu-${slotKey}-type`} className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                            Qualification Type
                          </label>
                          <select
                            id={`cv-edu-${slotKey}-type`}
                            value={inferredType}
                            onChange={(e) => {
                              const nextType = e.target.value;
                              const currentLvl = edu?.highestLevelObtained || '';
                              const resetLvl =
                                (nextType === 'NCV' && !/\bncv\b/i.test(currentLvl)) ||
                                (nextType === 'NATED' && !/\bn[1-6]\b|national diploma/i.test(currentLvl))
                                  ? ''
                                  : currentLvl;
                              upsertSectionEducation('Tertiary', existingIdx, {
                                tertiaryType: nextType,
                                highestLevelObtained: resetLvl,
                              });
                            }}
                            className="w-full text-xs px-3 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900"
                          >
                            <option value="">Select qualification type...</option>
                            {SA_TERTIARY_TYPES.map((tOpt) => (
                              <option key={tOpt} value={tOpt}>
                                {tOpt}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label htmlFor={`cv-edu-${slotKey}-level`} className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                            Level / NQF
                          </label>
                          <select
                            id={`cv-edu-${slotKey}-level`}
                            value={edu?.highestLevelObtained || ''}
                            onChange={(e) => {
                              const nextLvl = e.target.value;
                              const autoType = /\bncv\b/i.test(nextLvl)
                                ? 'NCV'
                                : /\bn[1-6]\b|national diploma \(n6\)/i.test(nextLvl)
                                ? 'NATED'
                                : /\bhigher certificate\b/i.test(nextLvl)
                                ? 'Higher Certificate'
                                : /\bdiploma\b/i.test(nextLvl)
                                ? 'National Diploma'
                                : /\bqcto\b|\boccupational\b/i.test(nextLvl)
                                ? 'QCTO / Occupational'
                                : /\btrade\b|\bshort course\b|\bskills\b/i.test(nextLvl)
                                ? 'Trade / Short Course'
                                : inferredType;
                              upsertSectionEducation('Tertiary', existingIdx, {
                                tertiaryType: autoType || undefined,
                                highestLevelObtained: nextLvl,
                              });
                            }}
                            className="w-full text-xs px-3 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900"
                          >
                            <option value="">Select level...</option>
                            {levelOptions.map((lvlOpt) => (
                              <option key={lvlOpt} value={lvlOpt}>
                                {lvlOpt}
                              </option>
                            ))}
                            {edu?.highestLevelObtained &&
                              !levelOptions.some((o) => o === edu.highestLevelObtained) && (
                                <option value={edu.highestLevelObtained}>{edu.highestLevelObtained}</option>
                              )}
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor={`cv-edu-${slotKey}-course`}
                            className={`block text-xs font-medium mb-1 ${courseInvalid ? 'text-rose-600 dark:text-rose-400' : 'text-slate-700 dark:text-slate-300'}`}
                          >
                            Course / Qualification {existingIdx !== null && <span className="text-rose-500">*</span>}
                          </label>
                          <input
                            id={`cv-edu-${slotKey}-course`}
                            type="text"
                            autoComplete="off"
                            placeholder="e.g. National Diploma in Accounting, Electrical Engineering..."
                            value={courseVal}
                            onFocus={() => {
                              if (!courseSuggestions[slotKey] || courseSuggestions[slotKey].length === 0) {
                                setCourseSuggestions((prev) => ({
                                  ...prev,
                                  [slotKey]: searchLocalSaCollegeCourses(courseVal, 5).map((c) => c.name),
                                }));
                              }
                            }}
                            onChange={(e) => handleCourseInputChange(slotKey, existingIdx, edu, e.target.value)}
                            className={`w-full text-xs px-3 py-[5px] rounded-lg border bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-1 ${
                              courseInvalid
                                ? 'border-rose-500 ring-1 ring-rose-500/40 focus:ring-rose-500'
                                : 'border-slate-200 dark:border-slate-700 focus:ring-slate-900'
                            }`}
                          />
                          {(isLoadingCourse || courseSugs.length > 0) && (
                            <div className="pt-1.5 flex flex-wrap items-center gap-1.5">
                              {isLoadingCourse ? (
                                <span className="text-[10.5px] text-slate-400 flex items-center gap-1">
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                  Searching courses...
                                </span>
                              ) : (
                                courseSugs.map((sug) => (
                                  <button
                                    key={sug}
                                    type="button"
                                    onClick={() => {
                                      upsertSectionEducation('Tertiary', existingIdx, { course: sug, degree: sug });
                                      setCourseSuggestions((prev) => ({ ...prev, [slotKey]: [] }));
                                    }}
                                    className="px-2 sm:px-3 py-1.5 rounded-md border border-blue-200 dark:border-blue-800/80 bg-blue-50/70 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-[11px] font-bold cursor-pointer transition-colors"
                                  >
                                    {sug}
                                  </button>
                                ))
                              )}
                            </div>
                          )}
                        </div>

                        <div>
                          <label htmlFor={`cv-edu-${slotKey}-year`} className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                            Year Obtained
                          </label>
                          <input
                            id={`cv-edu-${slotKey}-year`}
                            type="text"
                            inputMode="numeric"
                            autoComplete="off"
                            placeholder="e.g. 2023"
                            value={edu?.graduationDate || ''}
                            onChange={(e) =>
                              upsertSectionEducation('Tertiary', existingIdx, { graduationDate: e.target.value })
                            }
                            className="w-full text-xs px-3 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900"
                          />
                        </div>
                      </div>

                      {renderSubjectPicker(slotKey, 'Tertiary', existingIdx, edu)}
                    </div>
                  );
                })}

                <div>
                  <button
                    type="button"
                    onClick={() => handleAddEducation('Tertiary', tertiarySlots.length)}
                    className="px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add Another</span>
                  </button>
                </div>
              </div>

              {/* 3. UNIVERSITY */}
              <div className="space-y-3 pt-1">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                    University
                  </h4>
                </div>

                {universityRenderList.map(({ item: edu, idx: existingIdx }, slotIdx) => {
                  const slotKey = `University-${slotIdx}`;
                  const qualInvalid = existingIdx !== null && isFieldInvalid(`edu-${existingIdx}-degree`);
                  return (
                    <div
                      key={edu?.id || slotKey}
                      className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 shadow-2xs space-y-3"
                    >
                      {existingIdx !== null && (
                        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-700/60 pb-2">
                          <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                            University #{slotIdx + 1}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleDeleteEducation(existingIdx)}
                            className="px-2 py-1.5 rounded-md text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Remove</span>
                          </button>
                        </div>
                      )}

                      {renderInstitutionAutocomplete(
                        slotKey,
                        'University',
                        existingIdx,
                        edu,
                        'Institution',
                        'e.g. University of Cape Town (UCT), Wits, UP, UNISA...'
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label htmlFor={`cv-edu-${slotKey}-level`} className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                            Level
                          </label>
                          <select
                            id={`cv-edu-${slotKey}-level`}
                            value={edu?.qualificationLevel || ''}
                            onChange={(e) =>
                              upsertSectionEducation('University', existingIdx, {
                                qualificationLevel: e.target.value,
                              })
                            }
                            className="w-full text-xs px-3 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900"
                          >
                            <option value="">Select level...</option>
                            {SA_UNIVERSITY_ALL_LEVELS.map((qualOpt) => (
                              <option key={qualOpt} value={qualOpt}>
                                {qualOpt}
                              </option>
                            ))}
                            {edu?.qualificationLevel &&
                              !SA_UNIVERSITY_ALL_LEVELS.some((o) => o === edu.qualificationLevel) && (
                                <option value={edu.qualificationLevel}>{edu.qualificationLevel}</option>
                              )}
                          </select>
                        </div>

                        <div>
                          <label
                            htmlFor={`cv-edu-${slotKey}-qual-name`}
                            className={`block text-xs font-medium mb-1 ${qualInvalid ? 'text-rose-600 dark:text-rose-400' : 'text-slate-700 dark:text-slate-300'}`}
                          >
                            Qualification Name {existingIdx !== null && <span className="text-rose-500">*</span>}
                          </label>
                          <input
                            id={`cv-edu-${slotKey}-qual-name`}
                            type="text"
                            autoComplete="off"
                            placeholder="e.g. Bachelor of Commerce in Accounting"
                            value={edu?.degree || ''}
                            onChange={(e) =>
                              upsertSectionEducation('University', existingIdx, { degree: e.target.value })
                            }
                            className={`w-full text-xs px-3 py-[5px] rounded-lg border bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-1 ${
                              qualInvalid
                                ? 'border-rose-500 ring-1 ring-rose-500/40 focus:ring-rose-500'
                                : 'border-slate-200 dark:border-slate-700 focus:ring-slate-900'
                            }`}
                          />
                        </div>
                      </div>

                      <div>
                        <label htmlFor={`cv-edu-${slotKey}-year`} className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          Year Completed <span className="text-[10.5px] font-normal text-slate-400 dark:text-slate-500">(Completed qualifications only)</span>
                        </label>
                        <input
                          id={`cv-edu-${slotKey}-year`}
                          type="text"
                          inputMode="numeric"
                          autoComplete="off"
                          placeholder="e.g. 2024"
                          value={
                            /currently\s*enrolled|in[\s-]?progress|pursuing/i.test(String(edu?.graduationDate || ''))
                              ? ''
                              : edu?.graduationDate || ''
                          }
                          onChange={(e) => {
                            const cleanedYear = e.target.value.replace(/currently\s*enrolled|in[\s-]?progress|pursuing/gi, '').trim();
                            upsertSectionEducation('University', existingIdx, {
                              graduationDate: cleanedYear,
                              enrollmentStatus: 'completed',
                            });
                          }}
                          className="w-full sm:w-1/2 text-xs px-3 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900"
                        />
                      </div>
                    </div>
                  );
                })}

                <div>
                  <button
                    type="button"
                    onClick={() => handleAddEducation('University', universitySlots.length)}
                    className="px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add Another</span>
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

        {/* STEP 4: Work Experience */}
        {currentStep === 4 && (
          <div className="space-y-6 animate-fadeIn">
            <div className="border-b border-slate-200 dark:border-slate-800 pb-2.5">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Briefcase className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <span>Step 4: Work Experience</span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Your professional title, roles, dates, responsibilities, and achievements
              </p>
            </div>

            {/* Professional Title (Optional) */}
            <div className="space-y-2.5">
              <div>
                <label htmlFor="cv-professional-title" className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-300">
                  Professional Title <span className="text-[11px] font-normal text-slate-400 dark:text-slate-500">(Optional)</span>
                </label>
                <input
                  id="cv-professional-title"
                  name="organization-title"
                  type="text"
                  autoComplete="organization-title"
                  placeholder="e.g. Operations Manager, Lead Administrator, Senior Associate"
                  value={pInfo.title || ''}
                  onChange={(e) => handleUpdatePersonalInfo('title', e.target.value)}
                  className="w-full text-xs px-3.5 py-[6px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-medium focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-white"
                />
              </div>
            </div>

            {(() => {
              const expRenderList =
                exps.length > 0
                  ? exps.map((item, idx) => ({ item: item as ExperienceItem | null, idx: idx as number | null }))
                  : [{ item: null as ExperienceItem | null, idx: null as number | null }];

              return (
                <div className="space-y-3 pt-1">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                      Work Experience
                    </h4>
                  </div>

                  {expRenderList.map(({ item: exp, idx: existingIdx }, slotIdx) => {
                    const slotKey = `exp-${slotIdx}`;
                    const companyInvalid = existingIdx !== null && isFieldInvalid(`exp-${existingIdx}-company`);
                    const roleInvalid = existingIdx !== null && isFieldInvalid(`exp-${existingIdx}-role`);
                    const endDateInvalid = existingIdx !== null && isFieldInvalid(`exp-${existingIdx}-endDate`);
                    const highlights = exp?.highlights && exp.highlights.length > 0 ? exp.highlights : [''];

                    return (
                      <div
                        key={exp?.id || slotKey}
                        className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 shadow-2xs space-y-3"
                      >
                        {existingIdx !== null && (
                          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-700/60 pb-2">
                            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                              Role #{slotIdx + 1}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleDeleteExperience(existingIdx)}
                              className="px-2 py-1.5 rounded-md text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer"
                              title="Delete role"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Remove</span>
                            </button>
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label
                              htmlFor={`cv-exp-${slotKey}-company`}
                              className={`block text-xs font-medium mb-1 ${companyInvalid ? 'text-rose-600 dark:text-rose-400' : 'text-slate-700 dark:text-slate-300'}`}
                            >
                              Company Name {existingIdx !== null && <span className="text-rose-500">*</span>}
                            </label>
                            <input
                              id={`cv-exp-${slotKey}-company`}
                              name="organization"
                              type="text"
                              autoComplete="organization"
                              placeholder="e.g. Standard Bank / Shoprite Group / Sasol"
                              value={exp?.company || ''}
                              onChange={(e) => handleUpdateExpField(existingIdx, 'company', e.target.value)}
                              className={`w-full text-xs px-3 py-[5px] rounded-lg border bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-1 ${
                                companyInvalid
                                  ? 'border-rose-500 ring-1 ring-rose-500/40 focus:ring-rose-500'
                                  : 'border-slate-200 dark:border-slate-700 focus:ring-slate-900'
                              }`}
                            />
                            {companyInvalid && (
                              <p className="text-[10.5px] font-semibold text-rose-600 dark:text-rose-400 mt-1">Company name is required.</p>
                            )}
                          </div>

                          <div>
                            <label
                              htmlFor={`cv-exp-${slotKey}-role`}
                              className={`block text-xs font-medium mb-1 ${roleInvalid ? 'text-rose-600 dark:text-rose-400' : 'text-slate-700 dark:text-slate-300'}`}
                            >
                              Job Title {existingIdx !== null && <span className="text-rose-500">*</span>}
                            </label>
                            <input
                              id={`cv-exp-${slotKey}-role`}
                              name="organization-title"
                              type="text"
                              autoComplete="organization-title"
                              placeholder="e.g. Operations Manager, Senior Financial Accountant"
                              value={exp?.role || ''}
                              onChange={(e) => handleUpdateExpField(existingIdx, 'role', e.target.value)}
                              className={`w-full text-xs px-3 py-[5px] rounded-lg border bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-1 ${
                                roleInvalid
                                  ? 'border-rose-500 ring-1 ring-rose-500/40 focus:ring-rose-500'
                                  : 'border-slate-200 dark:border-slate-700 focus:ring-slate-900'
                              }`}
                            />
                            {roleInvalid && (
                              <p className="text-[10.5px] font-semibold text-rose-600 dark:text-rose-400 mt-1">Job title is required.</p>
                            )}
                          </div>
                        </div>

                        {(() => {
                          const period = normalizeWorkExperiencePeriod({
                            startDate: exp?.startDate,
                            endDate: exp?.endDate,
                            isCurrent: exp?.isCurrent,
                          });
                          const expIsCurrent = Boolean(period.isCurrent) || isPresentPeriodMarker(exp?.endDate);
                          const expMetrics =
                            existingIdx !== null && exp
                              ? extractWorkExperienceMetrics([
                                  {
                                    ...exp,
                                    startDate: period.startDate,
                                    endDate: period.endDate,
                                    isCurrent: expIsCurrent,
                                  },
                                ])
                              : null;
                          const monthsWorked = expMetrics?.roles?.[0]?.months || 0;
                          const tenureLabel =
                            monthsWorked > 0
                              ? monthsWorked >= 12
                                ? `${Math.floor(monthsWorked / 12)} yr${Math.floor(monthsWorked / 12) === 1 ? '' : 's'}${
                                    monthsWorked % 12 > 0 ? ` ${monthsWorked % 12} mo${monthsWorked % 12 === 1 ? '' : 's'}` : ''
                                  }`
                                : `${monthsWorked} mo${monthsWorked === 1 ? '' : 's'}`
                              : '';

                          return (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div>
                                <label htmlFor={`cv-exp-${slotKey}-start`} className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                                  From (Start Date)
                                </label>
                                <input
                                  id={`cv-exp-${slotKey}-start`}
                                  name="start-date"
                                  type="text"
                                  autoComplete="off"
                                  placeholder="e.g. Jan 2021"
                                  value={exp?.startDate || ''}
                                  onChange={(e) => handleUpdateExpField(existingIdx, 'startDate', e.target.value)}
                                  onBlur={() => handleNormalizeExpDatesOnBlur(existingIdx)}
                                  className="w-full text-xs px-3 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900"
                                />
                              </div>

                              <div>
                                <label
                                  htmlFor={`cv-exp-${slotKey}-end`}
                                  className={`block text-xs font-medium mb-1 ${endDateInvalid ? 'text-rose-600 dark:text-rose-400' : 'text-slate-700 dark:text-slate-300'}`}
                                >
                                  To (End Date) {existingIdx !== null && !expIsCurrent && <span className="text-rose-500">*</span>}
                                </label>
                                <input
                                  id={`cv-exp-${slotKey}-end`}
                                  name="end-date"
                                  type="text"
                                  autoComplete="off"
                                  placeholder="e.g. Dec 2024 or until now / Present"
                                  disabled={expIsCurrent}
                                  value={expIsCurrent ? 'Present' : (exp?.endDate || '')}
                                  onChange={(e) => handleUpdateExpField(existingIdx, 'endDate', e.target.value)}
                                  onBlur={() => handleNormalizeExpDatesOnBlur(existingIdx)}
                                  className={`w-full text-xs px-3 py-[5px] rounded-lg border bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white disabled:opacity-70 focus:outline-none focus:ring-1 ${
                                    endDateInvalid
                                      ? 'border-rose-500 ring-1 ring-rose-500/40 focus:ring-rose-500'
                                      : 'border-slate-200 dark:border-slate-700 focus:ring-slate-900'
                                  }`}
                                />
                                {endDateInvalid && (
                                  <p className="text-[10.5px] font-semibold text-rose-600 dark:text-rose-400 mt-1">
                                    End date is required (or tick currently working here).
                                  </p>
                                )}
                                <div className="flex flex-wrap items-center justify-between gap-2 mt-1.5">
                                  <div className="flex items-center gap-2">
                                    <input
                                      type="checkbox"
                                      id={`curr-${slotKey}`}
                                      checked={expIsCurrent}
                                      onChange={(e) => handleToggleCurrentExperience(existingIdx, e.target.checked)}
                                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                                    />
                                    <label htmlFor={`curr-${slotKey}`} className="text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                                      I currently work at {exp?.company || 'this company'} (Present)
                                    </label>
                                  </div>
                                  {tenureLabel && (
                                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                                      {expIsCurrent ? `Active -> Present · ${tenureLabel}` : `Period: ${tenureLabel}`}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })()}

                        {/* Company Reference Breakdown */}
                        <div className="pt-2 border-t border-slate-100 dark:border-slate-700/60 space-y-2">
                          <span className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                            Company Reference <span className="text-[10px] font-normal text-slate-400">(Optional)</span>
                          </span>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                            <div>
                              <label htmlFor={`cv-exp-${slotKey}-ref-name`} className="block text-[10.5px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                                Reference Name
                              </label>
                              <input
                                id={`cv-exp-${slotKey}-ref-name`}
                                name="manager-reference-name"
                                type="text"
                                autoComplete="off"
                                placeholder="e.g. J. Sithole"
                                value={exp?.referenceName || ''}
                                onChange={(e) => handleUpdateExpField(existingIdx, 'referenceName', e.target.value)}
                                className="w-full text-xs px-2.5 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900"
                              />
                            </div>

                            <div>
                              <label htmlFor={`cv-exp-${slotKey}-ref-pos`} className="block text-[10.5px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                                Position / Relationship
                              </label>
                              <input
                                id={`cv-exp-${slotKey}-ref-pos`}
                                name="manager-reference-position"
                                type="text"
                                autoComplete="off"
                                placeholder="e.g. Store Manager"
                                value={exp?.referencePosition || ''}
                                onChange={(e) => handleUpdateExpField(existingIdx, 'referencePosition', e.target.value)}
                                className="w-full text-xs px-2.5 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900"
                              />
                            </div>

                            <div>
                              <label htmlFor={`cv-exp-${slotKey}-ref-contact`} className="block text-[10.5px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                                Contact Details
                              </label>
                              <input
                                id={`cv-exp-${slotKey}-ref-contact`}
                                name="manager-reference-contact"
                                type="text"
                                autoComplete="off"
                                placeholder="e.g. 082 123 4567"
                                value={exp?.referenceContact || ''}
                                onChange={(e) => handleUpdateExpField(existingIdx, 'referenceContact', e.target.value)}
                                className="w-full text-xs px-2.5 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900"
                              />
                            </div>
                          </div>
                        </div>

                        {/* Bullet Highlights */}
                        <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-700/60">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                              Achievements, Responsibilities or Duties
                            </label>
                            {existingIdx !== null && (
                              <button
                                type="button"
                                onClick={() => handleRewriteExpBullets(existingIdx)}
                                disabled={rewritingExpIdx === existingIdx}
                                className="px-2 sm:px-3 py-1.5 rounded-md border border-blue-200 dark:border-blue-800 bg-blue-50/80 dark:bg-blue-950/50 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-[11px] font-bold text-blue-700 dark:text-blue-300 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                              >
                                {rewritingExpIdx === existingIdx ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Sparkles className="w-3 h-3" />
                                )}
                                <span>
                                  {rewritingExpIdx === existingIdx ? 'Rewriting...' : 'Rewrite as achievement bullets'}
                                </span>
                              </button>
                            )}
                          </div>

                          {existingIdx !== null && rewriteExpError[existingIdx] && (
                            <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
                              {rewriteExpError[existingIdx]}
                            </p>
                          )}

                          <div className="space-y-2">
                            {highlights.map((h, bIdx) => (
                              <div key={bIdx} className="flex items-center gap-1.5">
                                <span className="text-slate-400 text-xs shrink-0">•</span>
                                <input
                                  id={`cv-exp-${slotKey}-bullet-${bIdx}`}
                                  aria-label={`Achievement #${bIdx + 1}`}
                                  type="text"
                                  autoComplete="off"
                                  value={h}
                                  onChange={(e) => handleUpdateExpBullet(existingIdx, bIdx, e.target.value)}
                                  placeholder="Describe your impact, responsibilities, or accomplishments..."
                                  className="flex-1 text-xs px-3 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900"
                                />
                                {existingIdx !== null && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteExpBullet(existingIdx, bIdx)}
                                    className="p-1.5 text-slate-400 hover:text-rose-500 rounded-md cursor-pointer shrink-0"
                                    title="Delete bullet"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>

                          <button
                            type="button"
                            onClick={() => handleAddExpBullet(existingIdx)}
                            className="px-2 sm:px-3 py-1.5 rounded-md text-[11px] text-blue-600 dark:text-blue-400 font-bold inline-flex items-center gap-1 cursor-pointer hover:bg-blue-50 dark:hover:bg-blue-950/40 whitespace-nowrap"
                          >
                            <Plus className="w-3 h-3" />
                            <span>Add Bullet</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}

                  <div>
                    <button
                      type="button"
                      onClick={() => {
                        if (exps.length === 0) {
                          onUpdateResume({
                            ...resume,
                            experience: [createBlankExperienceItem(), createBlankExperienceItem()],
                          });
                        } else {
                          handleAddExperience();
                        }
                      }}
                      className="px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Add Another</span>
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>
        )}

        {/* STEP 5: Tools & Credentials (Certifications, Professional Registrations, Workplace Tools, Aptitudes) */}
        {currentStep === 5 && (
          <div className="space-y-6 animate-fadeIn">
            <div className="border-b border-slate-200 dark:border-slate-800 pb-2.5">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Wrench className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <span>Step 5: Tools &amp; Credentials</span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Add your certifications, professional registrations, workplace tools, and aptitudes
              </p>
            </div>

            {/* Certifications Field */}
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 space-y-2.5">
              <div>
                <h5 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Award className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Certifications</span>
                </h5>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Add accredited certificates, trade tests, safety permits, or short courses (e.g. Red Seal Trade Test, First Aid Level 1, Forklift Licence).
                </p>
              </div>
              {combinedCertifications.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {combinedCertifications.map((cert, idx) => (
                    <span
                      key={`${cert}-${idx}`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-[11px] font-semibold text-emerald-900 dark:text-emerald-200"
                    >
                      <span>{cert}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveCertification(cert)}
                        className="text-emerald-500 hover:text-rose-500 cursor-pointer p-0.5 rounded"
                        title={`Remove ${cert}`}
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <div className="flex gap-2">
                <input
                  id="cv-certifications-input"
                  type="text"
                  aria-label="Certifications"
                  autoComplete="off"
                  placeholder="e.g. Red Seal Electrician Trade Test, First Aid Level 3, OHSA Compliance"
                  value={certInput}
                  onChange={(e) => setCertInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddCertification(certInput);
                    }
                  }}
                  className="flex-1 text-xs px-3 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900 dark:focus:ring-white"
                />
                <button
                  type="button"
                  onClick={() => handleAddCertification(certInput)}
                  className="px-2 sm:px-3 py-1.5 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-bold cursor-pointer shrink-0 whitespace-nowrap"
                >
                  Add
                </button>
              </div>
            </div>

            {/* Professional Registrations Field */}
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 space-y-2.5">
              <div>
                <h5 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <IdCard className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Professional Registrations</span>
                </h5>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Add statutory or regulatory board registrations (e.g. SANC, HPCSA, ECSA, PLATO, SACE, PSIRA, SAICA).
                </p>
              </div>
              {combinedRegistrations.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {combinedRegistrations.map((reg, idx) => (
                    <span
                      key={`${reg}-${idx}`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 text-[11px] font-semibold text-blue-800 dark:text-blue-200"
                    >
                      <span>{reg}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveRegistration(reg)}
                        className="text-blue-400 hover:text-rose-500 cursor-pointer p-0.5 rounded"
                        title={`Remove ${reg}`}
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <div className="flex gap-2">
                <input
                  id="cv-registrations-input"
                  type="text"
                  aria-label="Professional Registrations"
                  autoComplete="off"
                  placeholder="e.g. SANC Registered Professional Nurse, HPCSA Registration, ECSA Pr.Tech"
                  value={regInput}
                  onChange={(e) => setRegInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddRegistration(regInput);
                    }
                  }}
                  className="flex-1 text-xs px-3 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900 dark:focus:ring-white"
                />
                <button
                  type="button"
                  onClick={() => handleAddRegistration(regInput)}
                  className="px-2 sm:px-3 py-1.5 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-bold cursor-pointer shrink-0 whitespace-nowrap"
                >
                  Add
                </button>
              </div>
            </div>

            {/* Workplace Tools Card (aligned with job matching) */}
            {(() => {
              const activeSugs = (
                workplaceToolSuggestions.length > 0
                  ? workplaceToolSuggestions
                  : searchLocalSaCertifications(workplaceToolInput, combinedWorkplaceTools, 8).map((c) => c.name)
              ).filter((sug) => !combinedWorkplaceTools.some((it) => it.toLowerCase() === sug.toLowerCase()));

              return (
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h5 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <Wrench className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                        <span>{WORKPLACE_TOOLS_SECTION.title}</span>
                      </h5>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {WORKPLACE_TOOLS_SECTION.explanation}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleSuggestCompetenciesFromExperience}
                      disabled={loadingWorkplaceToolSuggestions}
                      className="px-2 sm:px-3 py-1.5 rounded-md border border-blue-200 dark:border-blue-800 bg-blue-50/80 dark:bg-blue-950/50 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-[11px] font-bold text-blue-700 dark:text-blue-300 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      {loadingWorkplaceToolSuggestions ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Sparkles className="w-3 h-3" />
                      )}
                      <span>Suggest workplace tools based on my experience</span>
                    </button>
                  </div>

                  {combinedWorkplaceTools.length > 0 && (
                    <div className="space-y-2">
                      {combinedWorkplaceTools.map((tool, tIdx) => {
                        const pct =
                          typeof skillLevels[tool] === 'number' && Number.isFinite(skillLevels[tool])
                            ? skillLevels[tool]
                            : 80;
                        const currentTier = levelPctToTier(pct);
                        return (
                          <div
                            key={`${tool}-${tIdx}`}
                            className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-700/80 space-y-1.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <span className="font-semibold text-slate-900 dark:text-white truncate">
                                {tool}
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <select
                                  aria-label={`${tool} proficiency tier`}
                                  value={currentTier}
                                  onChange={(e) =>
                                    handleUpdateSkillProficiency(
                                      tool,
                                      tierToPct(e.target.value as SkillProficiencyTier)
                                    )
                                  }
                                  className="text-[10.5px] font-semibold px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 focus:outline-none cursor-pointer"
                                >
                                  <option value="Beginner">Beginner</option>
                                  <option value="Intermediate">Intermediate</option>
                                  <option value="Advanced">Advanced</option>
                                  <option value="Expert">Expert</option>
                                </select>
                                <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300 tabular-nums w-8 text-right">
                                  {pct}%
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveWorkplaceTool(tool)}
                                  className="text-slate-400 hover:text-rose-500 cursor-pointer p-0.5"
                                  title={`Remove ${tool}`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                            <input
                              type="range"
                              min={10}
                              max={100}
                              step={5}
                              aria-label={`${tool} proficiency`}
                              value={pct}
                              onChange={(e) => handleUpdateSkillProficiency(tool, Number(e.target.value))}
                              className="w-full h-1.5 accent-slate-900 dark:accent-white cursor-pointer"
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="flex gap-2">
                    <input
                      id="cv-cert-tools"
                      type="text"
                      aria-label={WORKPLACE_TOOLS_SECTION.title}
                      autoComplete="off"
                      placeholder={WORKPLACE_TOOLS_SECTION.placeholder}
                      value={workplaceToolInput}
                      onFocus={() => {
                        if (workplaceToolSuggestions.length === 0) {
                          setWorkplaceToolSuggestions(
                            searchLocalSaCertifications(workplaceToolInput, combinedWorkplaceTools, 8).map(
                              (c) => c.name
                            )
                          );
                        }
                      }}
                      onChange={(e) => handleWorkplaceToolInputChange(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddWorkplaceTool(workplaceToolInput);
                        }
                      }}
                      className="flex-1 text-xs px-3 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900 dark:focus:ring-white"
                    />
                    <button
                      type="button"
                      onClick={() => handleAddWorkplaceTool(workplaceToolInput)}
                      className="px-2 sm:px-3 py-1.5 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-bold cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      Add
                    </button>
                  </div>

                  {(loadingWorkplaceToolSuggestions || activeSugs.length > 0) && (
                    <div className="pt-0.5 flex flex-wrap items-center gap-1.5">
                      {loadingWorkplaceToolSuggestions ? (
                        <span className="text-[10.5px] text-slate-400 flex items-center gap-1">
                          <Loader2 className="w-3 h-3 animate-spin" />
                          Searching workplace tools...
                        </span>
                      ) : (
                        activeSugs.map((sug) => (
                          <button
                            key={sug}
                            type="button"
                            onClick={() => handleAddWorkplaceTool(sug)}
                            className="px-2 sm:px-3 py-1.5 rounded-md border border-blue-200 dark:border-blue-800/80 bg-blue-50/70 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-[11px] font-bold cursor-pointer transition-colors"
                          >
                            + {sug}
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Aptitudes Card */}
            {(() => {
              const suggestions = aiSkillSuggestions.filter(
                (sug) => !combinedSkillsList.some((item) => item.toLowerCase() === sug.toLowerCase())
              );
              return (
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h5 className="text-xs font-bold text-slate-900 dark:text-white">
                        {SKILL_SECTION.title}
                      </h5>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {SKILL_SECTION.explanation}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleSuggestSkillsFromExperience}
                      disabled={loadingSkillSuggestions}
                      className="px-2 sm:px-3 py-1.5 rounded-md border border-blue-200 dark:border-blue-800 bg-blue-50/80 dark:bg-blue-950/50 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-[11px] font-bold text-blue-700 dark:text-blue-300 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      {loadingSkillSuggestions ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Sparkles className="w-3 h-3" />
                      )}
                      <span>Suggest aptitudes based on my experience</span>
                    </button>
                  </div>

                  {combinedSkillsList.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {combinedSkillsList.map((item, idx) => (
                        <span
                          key={`${item}-${idx}`}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-900 dark:text-white"
                        >
                          <span>{item}</span>
                          <button
                            type="button"
                            onClick={() => handleRemoveSkillItem(item)}
                            className="text-slate-400 hover:text-rose-500 cursor-pointer p-0.5 rounded"
                            title={`Remove ${item}`}
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex gap-2">
                    <input
                      id="cv-skill-skills"
                      name="skill-skills"
                      aria-label={SKILL_SECTION.title}
                      type="text"
                      autoComplete="off"
                      placeholder={SKILL_SECTION.placeholder}
                      value={skillInput}
                      onChange={(e) => handleSkillInputChange(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddSkillItem(skillInput);
                        }
                      }}
                      className="flex-1 text-xs px-3 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900 dark:focus:ring-white"
                    />
                    <button
                      type="button"
                      onClick={() => handleAddSkillItem(skillInput)}
                      className="px-2 sm:px-3 py-1.5 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-bold cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      Add
                    </button>
                  </div>

                  {(loadingSkillSuggestions || suggestions.length > 0) && (
                    <div className="pt-0.5 space-y-1">
                      <span className="text-[10px] font-medium text-slate-400 flex items-center gap-1">
                        {loadingSkillSuggestions ? (
                          <>
                            <Loader2 className="w-3 h-3 animate-spin" />
                            <span>Finding related aptitudes...</span>
                          </>
                        ) : (
                          <span>AI suggestions (tap to add):</span>
                        )}
                      </span>
                      {suggestions.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {suggestions.map((sug) => (
                            <button
                              key={sug}
                              type="button"
                              onClick={() => handleAddSkillItem(sug)}
                              className="px-2 sm:px-3 py-1.5 rounded-md border border-blue-200 dark:border-blue-800/80 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-[11px] font-bold transition-colors cursor-pointer"
                            >
                              + {sug}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        )}

        {/* STEP 6: References & Summary */}
        {currentStep === 6 && (
          <div className="space-y-6 animate-fadeIn">
            <div className="border-b border-slate-200 dark:border-slate-800 pb-2.5">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <FileText className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <span>Step 6: References &amp; Summary</span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Add people who can vouch for you, then pick or write your career summary
              </p>
            </div>

            <div className="space-y-3">
              <div>
                <h4 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5 uppercase tracking-wider">
                  <Users className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>References (Optional)</span>
                </h4>
              </div>

            {characterRefs.length === 0 ? (
              <div className="p-6 text-center border-2 border-dashed border-slate-200 dark:border-slate-800 rounded-2xl bg-white/60 dark:bg-slate-800/20 space-y-2">
                <Users className="w-7 h-7 text-slate-400 dark:text-slate-500 mx-auto" />
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  No references added yet (Optional)
                </p>
                <p className="text-[11px] text-slate-400">
                  Adding a trusted reference builds confidence with South African employers.
                </p>
                <button
                  type="button"
                  onClick={handleAddCharacterRef}
                  className="px-2 sm:px-3 py-1.5 rounded-md bg-blue-600 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer shadow-xs whitespace-nowrap"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add Reference</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {characterRefs.map((ref, rIdx) => (
                  <div
                    key={ref.id || rIdx}
                    className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 space-y-2.5"
                  >
                    <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-700/60 pb-2">
                      <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                        Reference #{rIdx + 1}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDeleteCharacterRef(rIdx)}
                        className="px-2 py-1.5 rounded-md text-[11px] font-bold text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Remove</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label htmlFor={`cv-ref-${rIdx}-name`} className={`block text-[11px] font-medium mb-1 ${isFieldInvalid(`ref-${rIdx}-name`) ? 'text-rose-600 dark:text-rose-400' : 'text-slate-600 dark:text-slate-400'}`}>
                          Name <span className="text-rose-500">*</span>
                        </label>
                        <input
                          id={`cv-ref-${rIdx}-name`}
                          name="reference-name"
                          type="text"
                          autoComplete="off"
                          placeholder="e.g. M. Khumalo / L. Ndlovu"
                          value={ref.name || ''}
                          onChange={(e) => handleUpdateCharacterRef(rIdx, 'name', e.target.value)}
                          className={`w-full text-xs px-3 py-[5px] rounded-lg border bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 ${
                            isFieldInvalid(`ref-${rIdx}-name`)
                              ? 'border-rose-500 ring-1 ring-rose-500/40 focus:ring-rose-500'
                              : 'border-slate-200 dark:border-slate-700 focus:ring-slate-900'
                          }`}
                        />
                      </div>

                      <div>
                        <label htmlFor={`cv-ref-${rIdx}-role`} className={`block text-[11px] font-medium mb-1 ${isFieldInvalid(`ref-${rIdx}-role`) ? 'text-rose-600 dark:text-rose-400' : 'text-slate-600 dark:text-slate-400'}`}>
                          Relationship / Role <span className="text-rose-500">*</span>
                        </label>
                        <input
                          id={`cv-ref-${rIdx}-role`}
                          name="reference-role"
                          type="text"
                          autoComplete="off"
                          placeholder="e.g. Former Manager / Mentor / Elder"
                          value={ref.relationship || ''}
                          onChange={(e) => handleUpdateCharacterRef(rIdx, 'relationship', e.target.value)}
                          className={`w-full text-xs px-3 py-[5px] rounded-lg border bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 ${
                            isFieldInvalid(`ref-${rIdx}-role`)
                              ? 'border-rose-500 ring-1 ring-rose-500/40 focus:ring-rose-500'
                              : 'border-slate-200 dark:border-slate-700 focus:ring-slate-900'
                          }`}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label htmlFor={`cv-ref-${rIdx}-org`} className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Company / Organization (Optional)
                        </label>
                        <input
                          id={`cv-ref-${rIdx}-org`}
                          name="reference-org"
                          type="text"
                          autoComplete="off"
                          placeholder="e.g. Shoprite Group / Community Centre"
                          value={ref.companyOrAffiliation || ''}
                          onChange={(e) => handleUpdateCharacterRef(rIdx, 'companyOrAffiliation', e.target.value)}
                          className="w-full text-xs px-3 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900"
                        />
                      </div>

                      <div>
                        <label htmlFor={`cv-ref-${rIdx}-contact`} className={`block text-[11px] font-medium mb-1 ${isFieldInvalid(`ref-${rIdx}-contact`) ? 'text-rose-600 dark:text-rose-400' : 'text-slate-600 dark:text-slate-400'}`}>
                          Phone Number <span className="text-rose-500">*</span>
                        </label>
                        <input
                          id={`cv-ref-${rIdx}-contact`}
                          name="reference-contact"
                          type="text"
                          autoComplete="off"
                          placeholder="e.g. 072 456 7890"
                          value={ref.phoneOrEmail || ''}
                          onChange={(e) => handleUpdateCharacterRef(rIdx, 'phoneOrEmail', e.target.value)}
                          className={`w-full text-xs px-3 py-[5px] rounded-lg border bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 ${
                            isFieldInvalid(`ref-${rIdx}-contact`)
                              ? 'border-rose-500 ring-1 ring-rose-500/40 focus:ring-rose-500'
                              : 'border-slate-200 dark:border-slate-700 focus:ring-slate-900'
                          }`}
                        />
                      </div>
                    </div>
                  </div>
                ))}

                {/* Single Add Reference Button placed cleanly below the last added reference form */}
                <button
                  type="button"
                  onClick={handleAddCharacterRef}
                  className="w-full sm:w-auto px-2 sm:px-3 py-1.5 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-bold inline-flex items-center justify-center gap-1 hover:bg-slate-800 dark:hover:bg-slate-100 shadow-xs cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add Reference</span>
                </button>
              </div>
            )}
            </div>

            {/* Career Summary Section inside Step 6 */}
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
              <div>
                <h4 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5 uppercase tracking-wider">
                  <FileText className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Career Summary</span>
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Pick a tone-styled AI summary about your strengths, character, and motivation, or write your own
                </p>
              </div>

            {/* Swapped Selector: Option A AI Summary (default) vs Option B Type Summary */}
            <div className="grid grid-cols-2 gap-1.5 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80">
              <button
                type="button"
                onClick={() => handleSelectSummaryMode('ai')}
                className={`px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold transition-all cursor-pointer flex items-center justify-center gap-1 ${
                  summaryMode === 'ai'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <FileText className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />
                <span>Option A · AI Summary</span>
              </button>
              <button
                type="button"
                onClick={() => handleSelectSummaryMode('type')}
                className={`px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold transition-all cursor-pointer text-center ${
                  summaryMode === 'type'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Option B · Type Summary
              </button>
            </div>

            {summaryMode === 'ai' ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Strengths, character &amp; motivation · Choose a tone
                  </span>
                  <button
                    type="button"
                    onClick={() => handleGenerateSummaryOptions(false)}
                    disabled={isGeneratingSummary}
                    className="px-2 sm:px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3 h-3 ${isGeneratingSummary ? 'animate-spin' : ''}`} />
                    <span>{isGeneratingSummary ? 'Drafting...' : 'Refresh Drafts'}</span>
                  </button>
                </div>

                {isGeneratingSummary && summaryDrafts.length === 0 ? (
                  <div className="space-y-2.5">
                    {[1, 2, 3].map((n) => (
                      <div
                        key={n}
                        className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/60 space-y-2 animate-pulse"
                      >
                        <div className="h-3 w-28 bg-slate-200 dark:bg-slate-700 rounded" />
                        <div className="h-12 w-full bg-slate-100 dark:bg-slate-700/60 rounded" />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {summaryDrafts.map((draft, idx) => {
                      const isSelected = selectedDraftIndex === idx || resume.summary === draft.text;
                      return (
                        <div
                          key={idx}
                          className={`p-3 rounded-xl border transition-colors space-y-2 ${
                            isSelected
                              ? 'border-slate-900 dark:border-white bg-white dark:bg-slate-800 shadow-xs'
                              : 'border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-800/50'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                              <span className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0" />
                              <span>{draft.toneName}</span>
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleImproveSummaryText(draft.text, idx)}
                                disabled={improvingSummary}
                                className="px-2 sm:px-3 py-1.5 rounded-md border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                              >
                                <Sparkles className="w-3 h-3" />
                                <span>{improvingSummary ? 'Polishing...' : 'Improve this summary'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleChooseDraftOption(idx)}
                                className={`px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                                  isSelected
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-600'
                                }`}
                              >
                                {isSelected && <Check className="w-3 h-3" />}
                                <span>{isSelected ? 'Selected' : 'Use Draft'}</span>
                              </button>
                            </div>
                          </div>
                          <textarea
                            id={`cv-summary-draft-${idx}`}
                            rows={3}
                            aria-label={`${draft.toneName} summary draft`}
                            value={draft.text}
                            onChange={(e) => handleEditDraftOption(idx, e.target.value)}
                            className="w-full text-xs px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white leading-relaxed focus:outline-none focus:ring-1 focus:ring-slate-900 dark:focus:ring-white"
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
                {summaryNotice && (
                  <div className="p-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-700 dark:text-slate-300">
                    {summaryNotice}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="cv-summary-textarea" className={`text-xs font-semibold ${isFieldInvalid('summary') ? 'text-rose-600 dark:text-rose-400' : 'text-slate-700 dark:text-slate-300'}`}>
                    Your Career Summary <span className="text-rose-500">*</span>
                  </label>
                  <div className="flex items-center gap-2">
                    {resume.summary && (
                      <span className="text-[11px] text-slate-400 tabular-nums">
                        {resume.summary.trim().split(/\s+/).filter(Boolean).length} words
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => handleImproveSummaryText(resume.summary || '')}
                      disabled={improvingSummary || !(resume.summary || '').trim()}
                      className="px-2 sm:px-3 py-1.5 rounded-md border border-blue-200 dark:border-blue-800 bg-blue-50/80 dark:bg-blue-950/50 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-[11px] font-bold text-blue-700 dark:text-blue-300 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      {improvingSummary ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Sparkles className="w-3 h-3" />
                      )}
                      <span>{improvingSummary ? 'Polishing...' : 'Improve this summary'}</span>
                    </button>
                  </div>
                </div>
                <textarea
                  id="cv-summary-textarea"
                  name="career-summary"
                  rows={5}
                  placeholder="Write 2–3 sentences about your strengths, the type of person you are, and what motivates you—without listing CV details..."
                  value={resume.summary || ''}
                  onChange={(e) => {
                    setSelectedDraftIndex(null);
                    onUpdateResume({ ...resume, summary: e.target.value });
                  }}
                  className={`w-full text-xs px-3.5 py-2.5 rounded-xl border bg-white dark:bg-slate-800 text-slate-900 dark:text-white leading-relaxed focus:outline-none focus:ring-2 ${
                    isFieldInvalid('summary')
                      ? 'border-rose-500 ring-1 ring-rose-500/40 focus:ring-rose-500'
                      : 'border-slate-200 dark:border-slate-700 focus:ring-slate-900 dark:focus:ring-white'
                  }`}
                />
                {summaryNotice && (
                  <div className="p-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-700 dark:text-slate-300">
                    {summaryNotice}
                  </div>
                )}
                {isFieldInvalid('summary') && (
                  <p className="text-[10.5px] font-semibold text-rose-600 dark:text-rose-400">
                    Career summary is required. Use AI Summary above or type your own.
                  </p>
                )}
              </div>
            )}

            {isFieldInvalid('summary') && summaryMode === 'ai' && (
              <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>Career summary is required. Click &quot;Use Draft&quot; on one of the options above or switch to Option B.</span>
              </p>
            )}
            </div>
          </div>
        )}
        </div>
      </div>

      {/* Footer Navigation Bar */}
      <div className="shrink-0 px-3 py-1.5 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 grid grid-cols-[1fr_auto_1fr] items-center gap-2 shadow-sm">
        <div className="justify-self-start flex items-center">
          {currentStep > 1 && (
            <button
              type="button"
              onClick={() => setCurrentStep(Math.max(1, currentStep - 1))}
              className="px-2 sm:px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-bold flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ChevronLeft className="w-3 h-3" />
              <span>Previous</span>
            </button>
          )}
        </div>

        <div className="justify-self-center text-center">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap tabular-nums">
            <span>Step {currentStep} of {FORM_STEPS.length}</span>
            <span className="text-slate-400 dark:text-slate-500">·</span>
            <span className="sm:hidden">{FORM_STEPS[currentStep - 1]?.shortName}</span>
            <span className="hidden sm:inline">{FORM_STEPS[currentStep - 1]?.name}</span>
          </span>
        </div>

        <div className="justify-self-end flex items-center">
          {currentStep < FORM_STEPS.length ? (
            <button
              type="button"
              onClick={() => setCurrentStep(Math.min(FORM_STEPS.length, currentStep + 1))}
              className="px-2 sm:px-3 py-1.5 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-bold flex items-center gap-1 shadow-xs hover:bg-slate-800 dark:hover:bg-slate-100 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>Next: {FORM_STEPS[currentStep]?.shortName || 'Continue'}</span>
              <ChevronRight className="w-3 h-3 shrink-0" />
            </button>
          ) : (
            <button
              type="button"
              onClick={handleDoneClick}
              className={`px-2 sm:px-3 py-1.5 rounded-md text-white text-[11px] font-bold flex items-center gap-1 shadow-xs transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                missingFields.length > 0 && validationAttempted
                  ? 'bg-rose-600 hover:bg-rose-700'
                  : 'bg-emerald-600 hover:bg-emerald-700'
              }`}
            >
              <Check className="w-3 h-3" />
              <span>Done · Preview</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
