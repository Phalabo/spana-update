import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ResumeData,
  ResumeAttachment,
  TemplateId,
  AccentColor,
} from '../types/resume';
import {
  FileText,
  ZoomIn,
  ZoomOut,
  Plus,
  Mail,
  Phone,
  MapPin,
  Globe,
  Maximize2,
  Minimize2,
  Briefcase,
  GraduationCap,
  Users,
  Award,
  User,
  ArrowLeft,
  Download,
  Printer,
  Lock,
  Layout,
  FilePlus2,
  Pencil,
  Paperclip,
  X,
  ChevronUp,
  Wrench,
  Car,
} from 'lucide-react';
import { PersonalInfoModal } from './PersonalInfoModal';
import { normalizeWorkExperiencePeriod } from '../utils/cvMatchParameters';
import { splitFirstAndLastName, splitEditableNames } from '../utils/avatarUtils';
import { sortExperienceDescending, sortEducationDescending } from '../utils/resumeSorting';
import { formatShortDrivingLicense } from '../utils/cvMatchParameters';

import {
  A4_PAGE_HEIGHT_PX,
  A4_PAGE_WIDTH_PX,
  PAGE_TOP_CONTENT_GAP_PX,
  CvPageSlice,
  computeCvPageSlices,
} from '../utils/cvPagination';
import {
  CvContinuationHeader,
  CvPageBackdrop,
  CvContinuedSectionsRow,
  CvPageFooterOverlay,
} from './CvTemplateChrome';

const WhatsAppLogoIcon: React.FC<{ className?: string }> = ({ className = 'w-3.5 h-3.5' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-label="WhatsApp"
    className={className}
  >
    <path d="M3 21l1.65 -3.8a9 9 0 1 1 3.4 2.9l-5.05 .9" />
    <path d="M9 10a.5 .5 0 0 0 1 0v-1a.5 .5 0 0 0 -1 0v1a5 5 0 0 0 5 5h1a.5 .5 0 0 0 0 -1h-1a.5 .5 0 0 0 0 1" />
  </svg>
);

let activeResumePreviewMountCount = 0;

interface ResumePreviewProps {
  resume: ResumeData;
  onUpdateResume: (updated: ResumeData) => void;
  template: TemplateId;
  onSelectTemplate?: (template: TemplateId) => void;
  onOpenTemplateGallery?: () => void;
  accentColor: AccentColor;
  onSelectAccent?: (accent: AccentColor) => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  onOpenExportModal?: () => void;
  printOnly?: boolean;
  isPrintView?: boolean;
  isThumbnail?: boolean;
  onExitPrintView?: () => void;
  hasPdfPass?: boolean;
  onRequestPdfDownload?: () => void;
  hideWatermark?: boolean;
  isGeneratingPdf?: boolean;
  attachments?: ResumeAttachment[];
  attachmentCount?: number;
  attachmentPageCount?: number;
  attachmentsUnlocked?: boolean;
  onOpenAttachmentsModal?: () => void;
  onPrintCvPdf?: () => void;
  onOpenPrintView?: () => void;
  onEditCv?: () => void;
  isEditFieldsOpen?: boolean;
  onToggleEditFields?: () => void;
  onBackToChat?: () => void;
  onPageCountChange?: (count: number) => void;
  isPreviewTab?: boolean;
}

const GEOMETRIC_PATTERN_SVG = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='48' height='48' viewBox='0 0 48 48'%3E%3Cg fill='none' stroke='%23ffffff' stroke-opacity='0.09' stroke-width='1.1'%3E%3Cpath d='M0 12 L12 0 L24 12 L12 24 Z M24 12 L36 0 L48 12 L36 24 Z M0 36 L12 24 L24 36 L12 48 Z M24 36 L36 24 L48 36 L36 48 Z'/%3E%3Cpath d='M6 12 L12 6 L18 12 L12 18 Z M30 12 L36 6 L42 12 L36 18 Z M6 36 L12 30 L18 36 L12 42 Z M30 36 L36 30 L42 36 L36 42 Z'/%3E%3C/g%3E%3C/svg%3E")`;

export const ResumePreview: React.FC<ResumePreviewProps> = ({
  resume,
  onUpdateResume,
  template,
  onSelectTemplate,
  onOpenTemplateGallery,
  isFullscreen = false,
  onToggleFullscreen,
  onOpenExportModal,
  printOnly = false,
  isPrintView = false,
  isThumbnail = false,
  onExitPrintView,
  hasPdfPass = false,
  onRequestPdfDownload,
  hideWatermark = false,
  isGeneratingPdf = false,
  attachments = [],
  attachmentCount = 0,
  attachmentPageCount = 0,
  attachmentsUnlocked = false,
  onOpenAttachmentsModal,
  onPrintCvPdf,
  onOpenPrintView,
  isEditFieldsOpen = false,
  onToggleEditFields,
  onBackToChat,
  onPageCountChange,
  isPreviewTab = false,
}) => {
  const [zoomLevel, setZoomLevel] = useState<number>(() => {
    if (isPrintView && typeof window !== 'undefined') {
      return Math.min(95, Math.max(42, Math.floor(((window.innerWidth - 48) / 794) * 100)));
    }
    return 50;
  });
  const [isPersonalInfoModalOpen, setIsPersonalInfoModalOpen] = useState<boolean>(false);
  const contentRef = React.useRef<HTMLDivElement>(null);
  const [pageSlices, setPageSlices] = useState<CvPageSlice[]>([
    {
      pageIndex: 0,
      startY: 0,
      endY: A4_PAGE_HEIGHT_PX,
      contentHeight: A4_PAGE_HEIGHT_PX,
      showContinuationHeader: false,
      headerHeight: 0,
      continuedBandHeight: 0,
      topOffsetPx: 0,
      continuedSections: [],
    },
  ]);
  const pageCount = pageSlices.length;
  const [printPortalEl, setPrintPortalEl] = useState<HTMLElement | null>(null);

  React.useEffect(() => {
    if (isPrintView && typeof window !== 'undefined') {
      const fitZoom = Math.min(95, Math.max(42, Math.floor(((window.innerWidth - 48) / 794) * 100)));
      setZoomLevel(fitZoom);
    } else if (!isPrintView) {
      setZoomLevel((prev) => (prev > 80 ? 50 : prev));
    }
  }, [isPrintView]);

  React.useEffect(() => {
    if (isThumbnail) return;
    let el = document.getElementById('print-resume-root');
    if (!el) {
      el = document.createElement('div');
      el.id = 'print-resume-root';
      document.body.appendChild(el);
    }
    setPrintPortalEl(el);
    activeResumePreviewMountCount += 1;
    document.body.setAttribute('data-resume-print-active', 'true');
    return () => {
      activeResumePreviewMountCount = Math.max(0, activeResumePreviewMountCount - 1);
      if (activeResumePreviewMountCount === 0) {
        document.body.removeAttribute('data-resume-print-active');
      }
    };
  }, [isThumbnail]);

  React.useEffect(() => {
    const updatePageCount = () => {
      if (contentRef.current) {
        const slices = computeCvPageSlices(contentRef.current, 20);
        setPageSlices(slices);
        onPageCountChange?.(slices.length);
      }
    };

    updatePageCount();
    const rafId = window.requestAnimationFrame(updatePageCount);
    const observer = new ResizeObserver(updatePageCount);
    if (contentRef.current) {
      observer.observe(contentRef.current);
    }
    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [resume, template, onPageCountChange]);

  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isFullscreen && onToggleFullscreen) {
        onToggleFullscreen();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isFullscreen, onToggleFullscreen]);

  const handleUpdatePersonalInfo = (key: keyof ResumeData['personalInfo'], val: string | boolean) => {
    onUpdateResume({
      ...resume,
      personalInfo: {
        ...(resume.personalInfo || {}),
        [key]: val,
      },
    });
  };

  const handleUpdateSummary = (val: string) => {
    onUpdateResume({ ...resume, summary: val });
  };

  const handleUpdateBullet = (expIdOrIndex: string | number, bulletIndex: number, newVal: string) => {
    if (!resume.experience) return;
    const expIndex =
      typeof expIdOrIndex === 'string'
        ? resume.experience.findIndex((item) => item.id === expIdOrIndex)
        : expIdOrIndex;
    if (expIndex < 0 || !resume.experience[expIndex]) return;
    const updatedExp = [...resume.experience];
    const currentHighlights = Array.isArray(updatedExp[expIndex].highlights)
      ? [...updatedExp[expIndex].highlights]
      : [];
    currentHighlights[bulletIndex] = newVal;
    updatedExp[expIndex] = {
      ...updatedExp[expIndex],
      highlights: currentHighlights,
    };
    onUpdateResume({ ...resume, experience: updatedExp });
  };

  const handleAddBullet = (expIdOrIndex: string | number) => {
    if (!resume.experience) return;
    const expIndex =
      typeof expIdOrIndex === 'string'
        ? resume.experience.findIndex((item) => item.id === expIdOrIndex)
        : expIdOrIndex;
    if (expIndex < 0 || !resume.experience[expIndex]) return;
    const updatedExp = [...resume.experience];
    const currentHighlights = Array.isArray(updatedExp[expIndex].highlights)
      ? [...updatedExp[expIndex].highlights]
      : [];
    currentHighlights.push('');
    updatedExp[expIndex] = {
      ...updatedExp[expIndex],
      highlights: currentHighlights,
    };
    onUpdateResume({ ...resume, experience: updatedExp });
  };

  const effectiveScale = isPrintView ? zoomLevel / 100 : (zoomLevel * 0.8) / 100;
  const scaledWidth = Math.round(794 * effectiveScale);
  const scaledHeight = Math.round(1123 * effectiveScale);

  const handleDownloadPdf = () => {
    if (onRequestPdfDownload) {
      onRequestPdfDownload();
      return;
    }
    if (onOpenExportModal) {
      onOpenExportModal();
      return;
    }
    document.body.setAttribute('data-resume-print-active', 'true');
    window.print();
  };

  const TEMPLATE_OPTIONS: Array<{ id: TemplateId; label: string }> = [
    { id: 'geometric-dark', label: 'Geometric Dark' },
    { id: 'minimal-editorial', label: 'Minimal Editorial' },
    { id: 'nordic-framed', label: 'Nordic Framed' },
    { id: 'spotlight-panel', label: 'Spotlight Panel' },
    { id: 'navy-ribbon', label: 'Navy Ribbon' },
    { id: 'amber-ribbon', label: 'Amber Ribbon' },
    { id: 'framed-banner', label: 'Framed Banner' },
    { id: 'cyan-split', label: 'Cyan Split' },
    { id: 'blue-ribbon', label: 'Blue Ribbon' },
  ];

  const pInfo = resume?.personalInfo || ({} as any);
  const rawExps = Array.isArray(resume?.experience) ? resume.experience : [];
  const rawEdus = Array.isArray(resume?.education) ? resume.education : [];
  const exps = sortExperienceDescending(rawExps);
  const edus = sortEducationDescending(rawEdus);
  const dedupeCaseInsensitive = (items: Array<string | undefined | null>): string[] => {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const raw of items) {
      const clean = typeof raw === 'string' ? raw.trim() : '';
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(clean);
    }
    return result;
  };

  const skills = resume?.skills || { technical: [], tools: [], soft: [] };
  const techSkills = Array.isArray(skills.technical) ? skills.technical : [];
  const toolSkills = Array.isArray(skills.tools) ? skills.tools : [];
  const rawSoftAndAptitudes = dedupeCaseInsensitive([
    ...(Array.isArray(resume?.aptitudes) ? resume.aptitudes : []),
    ...(Array.isArray(skills.soft) ? skills.soft : []),
  ]);

  const workplaceTools = dedupeCaseInsensitive([
    ...toolSkills,
    ...(Array.isArray(resume?.certificationsTools) ? resume.certificationsTools : []),
  ]);
  const workplaceToolsLowerSet = new Set(workplaceTools.map((t) => t.toLowerCase()));

  const skillsList = dedupeCaseInsensitive(techSkills).filter(
    (s) => !workplaceToolsLowerSet.has(s.toLowerCase())
  );
  const skillsLowerSet = new Set(skillsList.map((s) => s.toLowerCase()));

  const aptitudesList = rawSoftAndAptitudes.filter(
    (a) => !workplaceToolsLowerSet.has(a.toLowerCase()) && !skillsLowerSet.has(a.toLowerCase())
  );
  const aptitudesLowerSet = new Set(aptitudesList.map((a) => a.toLowerCase()));

  const formatDrivingLicenseDisplay = (raw: string): string => {
    const clean = raw.trim();
    if (!clean) return '';
    if (/licen[cs]e/i.test(clean)) return clean;
    return `Driving Licence (${clean})`;
  };

  const licensesList = dedupeCaseInsensitive([
    pInfo.drivingLicense && !/^(none|no\s+licen[cs]e)/i.test(pInfo.drivingLicense.trim())
      ? formatDrivingLicenseDisplay(pInfo.drivingLicense)
      : '',
  ]);
  const shortLicense = formatShortDrivingLicense(pInfo.drivingLicense);
  const licensesLowerSet = new Set([
    ...licensesList.map((l) => l.toLowerCase()),
    ...(pInfo.drivingLicense ? [pInfo.drivingLicense.trim().toLowerCase()] : []),
    ...(shortLicense ? [shortLicense.toLowerCase()] : []),
  ]);

  const REG_HINT_RE =
    /\b(sanc|hpcsa|ecsa|sace|sacssp|saica|saipa|plato|sabsa|psira|sapc|lpc|sacpcmp|ahpcsa|cibd|registration|registered|reg\.?\s*no|council|statutory\s*body|board|pr\.?\s*eng|pr\.?\s*tech|ca\s*\(sa\)|practitioner|licen[cs]ed)\b/i;
  const legacyCombinedCertsAndRegs = Array.isArray(resume?.certificationsAndRegistrations)
    ? resume.certificationsAndRegistrations.map((c) => (typeof c === 'string' ? c.trim() : '')).filter(Boolean)
    : [];
  const profRegistrations = dedupeCaseInsensitive([
    ...(Array.isArray(resume?.professionalRegistrations) ? resume.professionalRegistrations : []),
    ...legacyCombinedCertsAndRegs.filter((c) => REG_HINT_RE.test(c)),
  ]);
  const profRegLowerSet = new Set(profRegistrations.map((r) => r.toLowerCase()));

  const licensesAndRegistrations = dedupeCaseInsensitive([
    ...licensesList,
    ...profRegistrations,
  ]);

  const certs = dedupeCaseInsensitive([
    ...(Array.isArray(resume?.certifications) ? resume.certifications : []),
    ...(Array.isArray(resume?.certificationsWorkplace) ? resume.certificationsWorkplace : []),
    ...(Array.isArray(resume?.certificationsGeneral) ? resume.certificationsGeneral : []),
    ...legacyCombinedCertsAndRegs.filter((c) => !REG_HINT_RE.test(c)),
  ]).filter(
    (c) =>
      !profRegLowerSet.has(c.toLowerCase()) &&
      !workplaceToolsLowerSet.has(c.toLowerCase()) &&
      !licensesLowerSet.has(c.toLowerCase()) &&
      !skillsLowerSet.has(c.toLowerCase()) &&
      !aptitudesLowerSet.has(c.toLowerCase())
  );
  const languages = Array.isArray(resume?.languages) ? resume.languages : [];
  const refs = (Array.isArray(resume?.characterReferences) ? resume.characterReferences : []).filter(
    (r) => Boolean(r && (r.name?.trim() || r.relationship?.trim() || r.companyOrAffiliation?.trim() || r.phoneOrEmail?.trim()))
  );

  const { first: firstNamePart, rest: surnamePart } = splitFirstAndLastName(pInfo.fullName);
  const { firstName: rawFirstName, surname: rawSurname } = splitEditableNames(pInfo.fullName);
  const middleNamesText = typeof pInfo.middleNames === 'string' ? pInfo.middleNames.trim() : '';
  const maidenNameText = typeof pInfo.maidenName === 'string' ? pInfo.maidenName.trim() : '';
  const personalSurnameText = rawSurname.trim();
  const hasPersonalNameFields = Boolean(rawFirstName || middleNamesText || maidenNameText || personalSurnameText);
  const whatsappValue = String(pInfo.whatsapp || pInfo.github || '').trim();
  const hasContactInfo = Boolean(pInfo.phone || pInfo.email || pInfo.location || whatsappValue || pInfo.website);

  const renderPersonalNameLines = (lineClassName?: string) => {
    if (!hasPersonalNameFields) return null;
    return (
      <>
        {rawFirstName && <p className={lineClassName}>First Name: {rawFirstName}</p>}
        {middleNamesText && <p className={lineClassName}>Middle Name: {middleNamesText}</p>}
        {maidenNameText && <p className={lineClassName}>Maiden Name: {maidenNameText}</p>}
        {personalSurnameText && <p className={lineClassName}>Surname: {personalSurnameText}</p>}
      </>
    );
  };

  const isResumeBlank = !pInfo.fullName &&
    !hasPersonalNameFields &&
    !pInfo.title &&
    !pInfo.idNumber &&
    !pInfo.maritalStatus &&
    !hasContactInfo &&
    licensesAndRegistrations.length === 0 &&
    !resume.summary &&
    exps.length === 0 &&
    edus.length === 0 &&
    workplaceTools.length === 0 &&
    skillsList.length === 0 &&
    aptitudesList.length === 0 &&
    certs.length === 0 &&
    languages.length === 0 &&
    refs.length === 0;

  // Percentage helper using explicit slider levels when available, else deterministic defaults
  const skillLevelsMap = (skills as any)?.levels && typeof (skills as any).levels === 'object' ? (skills as any).levels : {};
  const getSkillPercent = (idx: number, itemName?: string, explicitLevel?: number) => {
    if (typeof explicitLevel === 'number' && Number.isFinite(explicitLevel)) {
      return Math.max(10, Math.min(100, Math.round(explicitLevel)));
    }
    if (itemName && typeof skillLevelsMap[itemName] === 'number' && Number.isFinite(skillLevelsMap[itemName])) {
      return Math.max(10, Math.min(100, Math.round(skillLevelsMap[itemName])));
    }
    const levels = [92, 86, 80, 88, 76, 84, 78, 90];
    return levels[idx % levels.length];
  };

  const formatExpReference = (exp: any): string => {
    const parts = [exp?.referenceName, exp?.referencePosition, exp?.referenceContact]
      .map((v) => (typeof v === 'string' ? v.trim() : ''))
      .filter(Boolean);
    if (parts.length > 0) return parts.join(' · ');
    return typeof exp?.reference === 'string' ? exp.reference.trim() : '';
  };

  const formatExpDateRange = (exp: any): string => {
    const period = normalizeWorkExperiencePeriod({
      startDate: exp?.startDate,
      endDate: exp?.endDate,
      isCurrent: exp?.isCurrent,
    });
    return [period.startDate, period.endDate].filter(Boolean).join(' – ');
  };

  const formatEduTitle = (edu: any): string => {
    const rawParts = [edu?.qualificationLevel, edu?.degree, edu?.course, edu?.major]
      .map((v) => (typeof v === 'string' ? v.trim() : ''))
      .filter(Boolean);
    const dedupedBase: string[] = [];
    for (const part of rawParts) {
      if (!dedupedBase.some((existing) => existing.toLowerCase() === part.toLowerCase() || existing.toLowerCase().includes(part.toLowerCase()))) {
        dedupedBase.push(part);
      }
    }
    const title = dedupedBase.length > 0 ? dedupedBase.join(' — ') : String(edu?.level || '').trim();
    const extras = [edu?.tertiaryType, edu?.stream, edu?.highestLevelObtained, edu?.endorsement]
      .map((v) => (typeof v === 'string' ? v.trim() : ''))
      .filter((v) => v && !title.toLowerCase().includes(v.toLowerCase()));
    const dedupedExtras: string[] = [];
    for (const ext of extras) {
      if (!dedupedExtras.some((e) => e.toLowerCase().includes(ext.toLowerCase()) || ext.toLowerCase().includes(e.toLowerCase()))) {
        dedupedExtras.push(ext);
      } else if (dedupedExtras.some((e) => ext.toLowerCase().includes(e.toLowerCase()))) {
        const idx = dedupedExtras.findIndex((e) => ext.toLowerCase().includes(e.toLowerCase()));
        if (idx >= 0) dedupedExtras[idx] = ext;
      }
    }
    return [title, ...dedupedExtras].filter(Boolean).join(' · ');
  };

  const formatEduGraduation = (edu: any): string => {
    if (edu?.enrollmentStatus === 'enrolled') {
      return edu?.highestLevelObtained
        ? `Currently Enrolled (${edu.highestLevelObtained})`
        : 'Currently Enrolled';
    }
    return typeof edu?.graduationDate === 'string' ? edu.graduationDate.trim() : '';
  };

  const formatEduField = (edu: any): string => {
    if (edu?.subjectDisplayMode === 'hide_subjects') return '';
    if (edu?.subjectDisplayMode === 'certificate_attached') return 'Certificate Attached';
    if (edu?.listModules === false && edu?.subjectDisplayMode !== 'show_subjects') return '';
    const baseSubjects =
      Array.isArray(edu?.subjects) && edu.subjects.length > 0
        ? edu.subjects.map((s: any) => String(s).trim()).filter(Boolean)
        : typeof edu?.field === 'string'
        ? edu.field
            .split(',')
            .map((s: string) => s.trim())
            .filter(Boolean)
        : [];
    const ncvPassed = Array.isArray(edu?.ncvFundamentals)
      ? edu.ncvFundamentals
          .filter((f: any) => f && f.passed !== false)
          .map((f: any) => String(f.subject || '').trim())
          .filter(Boolean)
      : [];
    const semModules = Array.isArray(edu?.semesters)
      ? edu.semesters.flatMap((sem: any) =>
          Array.isArray(sem?.modules) ? sem.modules.map((m: any) => String(m || '').trim()).filter(Boolean) : []
        )
      : [];
    return Array.from(new Set([...baseSubjects, ...ncvPassed, ...semModules])).join(', ');
  };

  const renderTemplateContent = () => {
    if (isResumeBlank) {
      return (
        <div className="h-[900px] flex flex-col items-center justify-center p-8 sm:p-12 text-center select-none font-serif text-slate-800">
          <div className="w-14 h-14 rounded-2xl bg-slate-50 border border-slate-200/80 flex items-center justify-center mb-4 text-slate-400 shadow-2xs">
            <FileText className="w-6 h-6 text-slate-400" />
          </div>
          <h2 className="text-xl sm:text-2xl font-normal tracking-wide uppercase font-serif-heading text-slate-800 mb-2">
            Your CV Canvas
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 max-w-md leading-relaxed mb-6 font-sans">
            Your CV is clean and ready to build. Share your details in Chat or fill in the 6-step Form, and your CV will be drafted, formatted, and updated here live.
          </p>
          <div className="w-full max-w-sm border-t border-dashed border-slate-200 pt-4 space-y-2 text-left font-sans">
            <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
              6-step CV flow:
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs text-slate-500">
              <span className="flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full bg-slate-300" /> 1. Personal Details</span>
              <span className="flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full bg-slate-300" /> 2. Contact Information</span>
              <span className="flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full bg-slate-300" /> 3. Education</span>
              <span className="flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full bg-slate-300" /> 4. Work Experience</span>
              <span className="flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full bg-slate-300" /> 5. Tools &amp; Credentials</span>
              <span className="flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full bg-slate-300" /> 6. References &amp; Summary</span>
            </div>
          </div>
        </div>
      );
    }

    return (
      <>
        {/* 1. GEOMETRIC DARK (IMG_7352) */}
        {template === 'geometric-dark' && (
          <div className="grid grid-cols-12 min-h-[1123px] font-sans bg-white text-slate-900">
            {/* Dark Patterned Left Sidebar */}
            <div
              className="col-span-4 text-white flex flex-col"
              style={{
                backgroundColor: '#1a1b1d',
                backgroundImage: GEOMETRIC_PATTERN_SVG,
              }}
            >
              {/* Solid Top Cap */}
              <div className="bg-[#2c2d30] px-7 pt-7 pb-6">
                <div className="pt-1">
                  <div className="text-xs font-bold uppercase tracking-[0.2em] text-[#b3a59c]">
                    Curriculum Vitae
                  </div>
                </div>
              </div>

              <div className="px-6 py-5 space-y-4 flex-1">
                {/* 1. Personal Details */}
                {(hasPersonalNameFields || pInfo.idNumber || pInfo.maritalStatus) && (
                  <div data-cv-section="Personal Details" className="space-y-1.5">
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-white">
                      Personal Details
                    </h3>
                    <div className="space-y-1 text-[10.5px] text-slate-300">
                      {renderPersonalNameLines()}
                      {pInfo.idNumber && <p>ID: {pInfo.idNumber}</p>}
                      {pInfo.maritalStatus && <p>Marital Status: {pInfo.maritalStatus}</p>}
                    </div>
                  </div>
                )}

                {/* 2. Contact Information */}
                {hasContactInfo && (
                  <div data-cv-section="Contact Information" className="space-y-2 text-[11px] text-slate-200">
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-white">
                      Contact Information
                    </h3>
                    {pInfo.location && (
                      <div className="flex items-start gap-2.5">
                        <MapPin className="w-3.5 h-3.5 text-white shrink-0 mt-0.5" />
                        <span>{pInfo.location}</span>
                      </div>
                    )}
                    {pInfo.phone && (
                      <div className="flex items-start gap-2.5">
                        <Phone className="w-3.5 h-3.5 text-white shrink-0 mt-0.5" />
                        <span>{pInfo.phone}</span>
                      </div>
                    )}
                    {pInfo.email && (
                      <div className="flex items-start gap-2.5">
                        <Mail className="w-3.5 h-3.5 text-white shrink-0 mt-0.5" />
                        <span className="break-all">{pInfo.email}</span>
                      </div>
                    )}
                    {whatsappValue && (
                      <div className="flex items-start gap-2.5">
                        <WhatsAppLogoIcon className="w-3.5 h-3.5 text-white shrink-0 mt-0.5" />
                        <span>{whatsappValue}</span>
                      </div>
                    )}
                    {pInfo.website && (
                      <div className="flex items-start gap-2.5">
                        <Globe className="w-3.5 h-3.5 text-white shrink-0 mt-0.5" />
                        <span className="break-all">{pInfo.website}</span>
                      </div>
                    )}
                  </div>
                )}

                {/* 3. Languages */}
                {languages.length > 0 && (
                  <div data-cv-section="Languages" className="space-y-2.5">
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-white">
                      Languages
                    </h3>
                    <div className="space-y-2">
                      {languages.map((lang: any, idx: number) => {
                        const langName = typeof lang === 'string' ? lang : lang.language;
                        const langPct = getSkillPercent(idx, langName, typeof lang !== 'string' ? lang.level : undefined);
                        return (
                          <div key={idx} className="text-[10.5px]">
                            <div className="flex justify-between text-slate-200 mb-1">
                              <span className="font-semibold">{langName}</span>
                              {typeof lang !== 'string' && lang.proficiency && (
                                <span className="text-slate-400">{lang.proficiency}</span>
                              )}
                            </div>
                            <div className="h-1 bg-white/15 w-full">
                              <div className="h-full bg-[#b3a59c]" style={{ width: `${langPct}%` }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* 4. Skills */}
                {skillsList.length > 0 && (
                  <div data-cv-section="Skills" className="space-y-2">
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-white">
                      Skills
                    </h3>
                    <ul className="space-y-1.5 text-[11px] text-slate-200">
                      {skillsList.map((s, idx) => (
                        <li key={idx} className="flex items-start gap-1.5">
                          <span className="text-white/80">•</span>
                          <span>{s}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* 5. Aptitudes */}
                {aptitudesList.length > 0 && (
                  <div data-cv-section="Aptitudes" className="space-y-2">
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-white">
                      Aptitudes
                    </h3>
                    <ul className="space-y-1.5 text-[11px] text-slate-200">
                      {aptitudesList.map((apt, idx) => (
                        <li key={idx} className="flex items-start gap-1.5">
                          <span className="text-white/80">•</span>
                          <span>{apt}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* 6. Personal References */}
                {refs.length > 0 && (
                  <div data-cv-section="References" className="space-y-2 pt-2 border-t border-white/20">
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-white">
                      Personal References
                    </h3>
                    <div className="space-y-2 text-[10.5px] text-slate-200">
                      {refs.map((r, idx) => (
                        <div key={r.id || idx} className="space-y-0.5">
                          <p className="font-bold text-white uppercase">{r.name}</p>
                          <p className="text-[10px] text-slate-300">
                            {r.relationship}{r.companyOrAffiliation ? ` · ${r.companyOrAffiliation}` : ''}
                          </p>
                          {r.phoneOrEmail && (
                            <p className="text-[10px] text-slate-200">{r.phoneOrEmail}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Right White Body */}
            <div className="col-span-8 px-9 py-9 space-y-5 bg-white">
              <div className="border-b border-[#b3a59c]/60 pb-4">
                <h1
                  contentEditable
                  suppressContentEditableWarning
                  onBlur={(e) => handleUpdatePersonalInfo('fullName', e.currentTarget.innerText)}
                  className="text-[34px] font-bold tracking-tight leading-none text-[#b3a59c]"
                >
                  {pInfo.fullName}
                </h1>
                {pInfo.title && (
                  <p
                    contentEditable
                    suppressContentEditableWarning
                    onBlur={(e) => handleUpdatePersonalInfo('title', e.currentTarget.innerText)}
                    className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500 mt-2"
                  >
                    {pInfo.title}
                  </p>
                )}
              </div>

              <div className="space-y-5">
                {/* 1. Summary */}
                {resume.summary && (
                  <div data-cv-section="Summary">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900 mb-2">
                      Summary
                    </h2>
                    <p
                      contentEditable
                      suppressContentEditableWarning
                      onBlur={(e) => handleUpdateSummary(e.currentTarget.innerText)}
                      className="text-[12px] text-slate-700 leading-relaxed font-medium"
                    >
                      {resume.summary}
                    </p>
                  </div>
                )}

                {/* 2. Education */}
                {edus.length > 0 && (
                  <div data-cv-section="Education">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900 mb-3">
                      Education
                    </h2>
                    <div className="grid grid-cols-2 gap-4">
                      {edus.map((edu, idx) => {
                        const eduFieldText = formatEduField(edu);
                        const eduTitleText = formatEduTitle(edu);
                        const eduGradText = formatEduGraduation(edu);
                        return (
                          <div key={idx} className="text-[11px] leading-snug text-slate-700 space-y-0.5">
                            <p className="font-bold text-slate-900">{eduTitleText}</p>
                            <p className="font-semibold text-slate-700">
                              {edu.institution}{eduGradText ? ` (${eduGradText})` : ''}
                            </p>
                            {eduFieldText && <p className="text-slate-600">{eduFieldText}</p>}
                            {(edu.honors || edu.gpa) && (
                              <p className="text-[10px] text-slate-500">{edu.honors || edu.gpa}</p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* 3. Certificates */}
                {certs.length > 0 && (
                  <div data-cv-section="Certificates">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900 mb-2.5">
                      Certificates
                    </h2>
                    <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-slate-700">
                      {certs.map((c, idx) => (
                        <li key={idx} className="flex items-start gap-1.5">
                          <span className="font-bold text-slate-800 shrink-0">•</span>
                          <span>{c}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* 4. Licenses & Registrations */}
                {licensesAndRegistrations.length > 0 && (
                  <div data-cv-section="Licenses & Registrations">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900 mb-2.5">
                      Licenses &amp; Registrations
                    </h2>
                    <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-slate-700">
                      {licensesAndRegistrations.map((item, idx) => (
                        <li key={idx} className="flex items-start gap-1.5">
                          <span className="font-bold text-slate-800 shrink-0">•</span>
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* 5. Workplace Tools */}
                {workplaceTools.length > 0 && (
                  <div data-cv-section="Workplace Tools">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900 mb-3">
                      Workplace Tools
                    </h2>
                    <div className="grid grid-cols-2 gap-x-6 gap-y-2.5">
                      {workplaceTools.map((tool, idx) => (
                        <div key={idx} className="text-[11px]">
                          <div className="flex justify-between font-bold text-slate-800 mb-1">
                            <span className="truncate">{tool}</span>
                          </div>
                          <div className="h-1 bg-slate-200 w-full">
                            <div className="h-full bg-[#b3a59c]" style={{ width: `${getSkillPercent(idx, tool)}%` }} />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 6. Work History */}
                {exps.length > 0 && (
                  <div data-cv-section="Work History">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900 mb-3.5">
                      Work History
                    </h2>
                    <div className="space-y-4">
                      {exps.map((exp, expIdx) => {
                        const expRef = formatExpReference(exp);
                        const expDateRange = formatExpDateRange(exp);
                        return (
                          <div key={exp.id || expIdx} className="group">
                            {expDateRange && (
                              <div className="text-[11px] font-bold text-slate-700">
                                {expDateRange}
                              </div>
                            )}
                            <div className="text-[12px] font-bold text-slate-900">
                              {exp.role}{' '}
                              <span className="font-semibold text-slate-700">
                                {exp.company}
                                {exp.location ? ` | ${exp.location}` : ''}
                              </span>
                            </div>
                            {expRef && (
                              <p className="text-[10.5px] font-medium text-slate-500 mt-0.5">
                                Reference: {expRef}
                              </p>
                            )}
                            <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-slate-700 leading-snug mt-1.5">
                              {(exp.highlights || []).map((b, bIdx) => (
                                <li key={bIdx} className="flex items-start gap-1.5">
                                  <span className="font-bold text-slate-800 shrink-0">•</span>
                                  <span
                                    contentEditable
                                    suppressContentEditableWarning
                                    onBlur={(e) => handleUpdateBullet(exp.id || expIdx, bIdx, e.currentTarget.innerText)}
                                  >
                                    {b}
                                  </span>
                                </li>
                              ))}
                            </ul>
                            {!isThumbnail && (
                              <button
                                type="button"
                                onClick={() => handleAddBullet(exp.id || expIdx)}
                                className="no-print mt-1 opacity-0 group-hover:opacity-100 text-[10px] text-slate-500 hover:text-slate-900 flex items-center gap-1"
                              >
                                <Plus className="w-3 h-3" /> Add Bullet
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 2. AMBER RIBBON (IMG_7353) */}
        {template === 'amber-ribbon' && (
          <div className="grid grid-cols-12 min-h-[1123px] font-sans bg-[#f4f4f5] text-slate-900 relative overflow-hidden">
            {/* Dark Charcoal Left Column */}
            <div className="col-span-4 bg-[#2d2e30] text-white relative flex flex-col pb-10">
              {/* Top-left Amber Corner Ribbon */}
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                aria-hidden="true"
                className="absolute top-0 left-0 pointer-events-none w-20 h-20"
              >
                <polygon points="0,0 100,0 0,100" fill="#f2a900" />
              </svg>

              <div className="h-16" />

              {/* Vertical Timeline Rail inside Dark Sidebar */}
              <div className="relative flex-1 px-5 space-y-5">
                <div className="absolute left-[29px] top-2 bottom-4 w-px bg-[#f2a900]/45" />

                {/* 1. Personal Details */}
                {(hasPersonalNameFields || pInfo.idNumber || pInfo.maritalStatus) && (
                  <div data-cv-section="Personal Details" className="relative pl-9">
                    <div className="absolute left-0 top-0 w-5 h-7 rounded-full bg-[#f2a900] flex items-center justify-center text-[#2d2e30] shadow-xs">
                      <User className="w-3 h-3" />
                    </div>
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-white mb-2.5 pt-1">
                      Personal Details
                    </h3>
                    <div className="relative space-y-1 text-[10.5px] text-slate-300">
                      <span className="absolute -left-[29px] top-1.5 w-2 h-2 rounded-full bg-[#f2a900]" />
                      {renderPersonalNameLines()}
                      {pInfo.idNumber && <p>ID: {pInfo.idNumber}</p>}
                      {pInfo.maritalStatus && <p>Marital Status: {pInfo.maritalStatus}</p>}
                    </div>
                    {(hasContactInfo || languages.length > 0 || skillsList.length > 0 || aptitudesList.length > 0) && (
                      <div className="border-t border-dashed border-white/25 mt-4" />
                    )}
                  </div>
                )}

                {/* 2. Contact Information */}
                {hasContactInfo && (
                  <div data-cv-section="Contact Information" className="relative pl-9">
                    <div className="absolute left-0 top-0 w-5 h-7 rounded-full bg-[#f2a900] flex items-center justify-center text-[#2d2e30] shadow-xs">
                      <Phone className="w-3 h-3" />
                    </div>
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-white mb-2.5 pt-1">
                      Contact Information
                    </h3>
                    <div className="space-y-2 text-[11px] text-slate-300">
                      {pInfo.phone && (
                        <div className="relative flex items-start gap-2">
                          <span className="absolute -left-[29px] top-1.5 w-2 h-2 rounded-full bg-[#f2a900]" />
                          <Phone className="w-3 h-3 text-[#f2a900] shrink-0 mt-0.5" />
                          <span>{pInfo.phone}</span>
                        </div>
                      )}
                      {pInfo.email && (
                        <div className="relative flex items-start gap-2">
                          <span className="absolute -left-[29px] top-1.5 w-2 h-2 rounded-full bg-[#f2a900]" />
                          <Mail className="w-3 h-3 text-[#f2a900] shrink-0 mt-0.5" />
                          <span className="break-all">{pInfo.email}</span>
                        </div>
                      )}
                      {pInfo.location && (
                        <div className="relative flex items-start gap-2">
                          <span className="absolute -left-[29px] top-1.5 w-2 h-2 rounded-full bg-[#f2a900]" />
                          <MapPin className="w-3 h-3 text-[#f2a900] shrink-0 mt-0.5" />
                          <span>{pInfo.location}</span>
                        </div>
                      )}
                      {whatsappValue && (
                        <div className="relative flex items-start gap-2">
                          <span className="absolute -left-[29px] top-1.5 w-2 h-2 rounded-full bg-[#f2a900]" />
                          <WhatsAppLogoIcon className="w-3 h-3 text-[#f2a900] shrink-0 mt-0.5" />
                          <span>{whatsappValue}</span>
                        </div>
                      )}
                      {pInfo.website && (
                        <div className="relative flex items-start gap-2">
                          <span className="absolute -left-[29px] top-1.5 w-2 h-2 rounded-full bg-[#f2a900]" />
                          <Globe className="w-3 h-3 text-[#f2a900] shrink-0 mt-0.5" />
                          <span className="break-all">{pInfo.website}</span>
                        </div>
                      )}
                    </div>
                    {(languages.length > 0 || skillsList.length > 0 || aptitudesList.length > 0) && (
                      <div className="border-t border-dashed border-white/25 mt-4" />
                    )}
                  </div>
                )}

                {/* 3. Languages */}
                {languages.length > 0 && (
                  <div data-cv-section="Languages" className="relative pl-9">
                    <div className="absolute left-0 top-0 w-5 h-7 rounded-full bg-[#f2a900] flex items-center justify-center text-[#2d2e30] shadow-xs">
                      <Globe className="w-3 h-3" />
                    </div>
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-white mb-2.5 pt-1">
                      Languages
                    </h3>
                    <ul className="space-y-1.5 text-[11px] text-slate-300">
                      {languages.map((l: any, idx: number) => (
                        <li key={idx} className="relative">
                          <span className="absolute -left-[29px] top-1.5 w-2 h-2 rounded-full bg-[#f2a900]" />
                          <span className="font-semibold text-white">
                            {typeof l === 'string' ? l : l.language}
                          </span>
                          {typeof l !== 'string' && l.proficiency ? ` (${l.proficiency})` : ''}
                        </li>
                      ))}
                    </ul>
                    {(skillsList.length > 0 || aptitudesList.length > 0) && (
                      <div className="border-t border-dashed border-white/25 mt-4" />
                    )}
                  </div>
                )}

                {/* 4. Skills */}
                {skillsList.length > 0 && (
                  <div data-cv-section="Skills" className="relative pl-9">
                    <div className="absolute left-0 top-0 w-5 h-7 rounded-full bg-[#f2a900] flex items-center justify-center text-[#2d2e30] shadow-xs">
                      <Award className="w-3 h-3" />
                    </div>
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-white mb-2.5 pt-1">
                      Skills
                    </h3>
                    <ul className="space-y-1.5 text-[11px] text-slate-300">
                      {skillsList.map((sk, idx) => (
                        <li key={idx} className="relative">
                          <span className="absolute -left-[29px] top-1.5 w-2 h-2 rounded-full bg-[#f2a900]" />
                          <span>{sk}</span>
                        </li>
                      ))}
                    </ul>
                    {aptitudesList.length > 0 && (
                      <div className="border-t border-dashed border-white/25 mt-4" />
                    )}
                  </div>
                )}

                {/* 5. Aptitudes */}
                {aptitudesList.length > 0 && (
                  <div data-cv-section="Aptitudes" className="relative pl-9">
                    <div className="absolute left-0 top-0 w-5 h-7 rounded-full bg-[#f2a900] flex items-center justify-center text-[#2d2e30] shadow-xs">
                      <Users className="w-3 h-3" />
                    </div>
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-white mb-2.5 pt-1">
                      Aptitudes
                    </h3>
                    <ul className="space-y-1.5 text-[11px] text-slate-300">
                      {aptitudesList.map((apt, idx) => (
                        <li key={idx} className="relative">
                          <span className="absolute -left-[29px] top-1.5 w-2 h-2 rounded-full bg-[#f2a900]" />
                          <span>{apt}</span>
                        </li>
                      ))}
                    </ul>
                    {refs.length > 0 && (
                      <div className="border-t border-dashed border-white/25 mt-4" />
                    )}
                  </div>
                )}

                {/* 6. Personal References */}
                {refs.length > 0 && (
                  <div data-cv-section="References" className="relative pl-9">
                    <div className="absolute left-0 top-0 w-5 h-7 rounded-full bg-[#f2a900] flex items-center justify-center text-[#2d2e30] shadow-xs">
                      <Users className="w-3 h-3" />
                    </div>
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-white mb-2.5 pt-1">
                      Personal References
                    </h3>
                    <div className="space-y-3 text-[11px] text-slate-300">
                      {refs.map((r, idx) => (
                        <div key={r.id || idx} className="relative">
                          <span className="absolute -left-[29px] top-1.5 w-2 h-2 rounded-full bg-[#f2a900]" />
                          <p className="font-bold text-white uppercase">{r.name}</p>
                          <p className="text-[10px] text-slate-400">
                            {r.relationship}{r.companyOrAffiliation ? ` · ${r.companyOrAffiliation}` : ''}
                          </p>
                          {r.phoneOrEmail && (
                            <p className="text-[10px] text-slate-300">{r.phoneOrEmail}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Right Light Grey Body */}
            <div className="col-span-8 bg-[#f4f4f5] relative flex flex-col py-9">
              {/* Continuous timeline rail */}
              <div className="absolute left-[38px] top-0 bottom-8 w-px bg-slate-400/70" />

              {/* Top Light-Grey Name Band */}
              <div className="relative bg-[#e6e7e8] py-7 pl-14 pr-8 mb-7">
                <div className="absolute left-[34px] top-6 bottom-6 w-2 rounded-full bg-[#f2a900]" />
                <h1
                  contentEditable
                  suppressContentEditableWarning
                  onBlur={(e) => handleUpdatePersonalInfo('fullName', e.currentTarget.innerText)}
                  className="text-3xl font-black uppercase tracking-wide leading-tight"
                >
                  <span className="text-[#2d2e30]">{firstNamePart} </span>
                  <span className="text-[#f2a900]">{surnamePart}</span>
                </h1>
                {pInfo.title && (
                  <p className="text-xs font-medium uppercase tracking-[0.2em] text-slate-600 mt-1">
                    {pInfo.title}
                  </p>
                )}
              </div>

              <div className="px-6 space-y-6 flex-1 pb-6">
                {/* 1. Summary */}
                {resume.summary && (
                  <div data-cv-section="Summary" className="relative pl-10">
                    <div className="absolute left-[6px] top-0 w-5 h-7 rounded-full bg-[#f2a900] flex items-center justify-center text-[#2d2e30]">
                      <FileText className="w-3 h-3" />
                    </div>
                    <h2 className="text-sm font-black uppercase tracking-wider text-[#2d2e30] mb-2 pt-1">
                      Summary
                    </h2>
                    <p
                      contentEditable
                      suppressContentEditableWarning
                      onBlur={(e) => handleUpdateSummary(e.currentTarget.innerText)}
                      className="text-[11.5px] text-slate-600 leading-relaxed text-justify"
                    >
                      {resume.summary}
                    </p>
                  </div>
                )}

                {/* 2. Education */}
                {edus.length > 0 && (
                  <div data-cv-section="Education" className="relative pl-10">
                    <div className="absolute left-[6px] top-0 w-5 h-7 rounded-full bg-[#f2a900] flex items-center justify-center text-[#2d2e30]">
                      <GraduationCap className="w-3 h-3" />
                    </div>
                    <h2 className="text-sm font-black uppercase tracking-wider text-[#2d2e30] mb-3 pt-1">
                      Education
                    </h2>
                    <div className="space-y-3 text-[11px]">
                      {edus.map((edu, idx) => {
                        const eduFieldText = formatEduField(edu);
                        const eduTitleText = formatEduTitle(edu);
                        const eduGradText = formatEduGraduation(edu);
                        return (
                          <div key={idx} className="relative">
                            <span className="absolute -left-[29px] top-1.5 w-2 h-2 rounded-full bg-[#f2a900]" />
                            <div className="flex justify-between items-baseline gap-2">
                              <p className="font-extrabold uppercase text-[#2d2e30]">{eduTitleText}</p>
                              {eduGradText && (
                                <span className="text-[10.5px] font-bold text-slate-700 shrink-0">{eduGradText}</span>
                              )}
                            </div>
                            <p className="text-slate-700 font-semibold">{edu.institution}</p>
                            {eduFieldText && <p className="text-slate-600">{eduFieldText}</p>}
                            {(edu.honors || edu.gpa) && (
                              <p className="text-[10px] text-slate-500">{edu.honors || edu.gpa}</p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* 3. Certificates */}
                {certs.length > 0 && (
                  <div data-cv-section="Certificates" className="relative pl-10">
                    <div className="absolute left-[6px] top-0 w-5 h-7 rounded-full bg-[#f2a900] flex items-center justify-center text-[#2d2e30]">
                      <Award className="w-3 h-3" />
                    </div>
                    <h2 className="text-sm font-black uppercase tracking-wider text-[#2d2e30] mb-2.5 pt-1">
                      Certificates
                    </h2>
                    <ul className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-[11px] text-slate-700">
                      {certs.map((c, idx) => (
                        <li key={idx} className="relative flex items-start gap-1.5">
                          <span className="text-[#f2a900] font-bold">•</span>
                          <span>{c}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* 4. Licenses & Registrations */}
                {licensesAndRegistrations.length > 0 && (
                  <div data-cv-section="Licenses & Registrations" className="relative pl-10">
                    <div className="absolute left-[6px] top-0 w-5 h-7 rounded-full bg-[#f2a900] flex items-center justify-center text-[#2d2e30]">
                      <Car className="w-3 h-3" />
                    </div>
                    <h2 className="text-sm font-black uppercase tracking-wider text-[#2d2e30] mb-2.5 pt-1">
                      Licenses &amp; Registrations
                    </h2>
                    <ul className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-[11px] text-slate-700">
                      {licensesAndRegistrations.map((item, idx) => (
                        <li key={idx} className="relative flex items-start gap-1.5">
                          <span className="text-[#f2a900] font-bold">•</span>
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* 5. Workplace Tools */}
                {workplaceTools.length > 0 && (
                  <div data-cv-section="Workplace Tools" className="relative pl-10">
                    <div className="absolute left-[6px] top-0 w-5 h-7 rounded-full bg-[#f2a900] flex items-center justify-center text-[#2d2e30]">
                      <Wrench className="w-3 h-3" />
                    </div>
                    <h2 className="text-sm font-black uppercase tracking-wider text-[#2d2e30] mb-3 pt-1">
                      Workplace Tools
                    </h2>
                    <div className="grid grid-cols-2 gap-x-6 gap-y-2.5">
                      {workplaceTools.map((tool, idx) => (
                        <div key={idx} className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-bold text-slate-800 truncate">{tool}</span>
                          <div className="w-20 h-1.5 bg-slate-300 rounded-full overflow-hidden shrink-0">
                            <div
                              className="h-full bg-[#f2a900] rounded-full"
                              style={{ width: `${getSkillPercent(idx, tool)}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 6. Work History */}
                {exps.length > 0 && (
                  <div data-cv-section="Work History" className="relative pl-10">
                    <div className="absolute left-[6px] top-0 w-5 h-7 rounded-full bg-[#f2a900] flex items-center justify-center text-[#2d2e30]">
                      <Briefcase className="w-3 h-3" />
                    </div>
                    <h2 className="text-sm font-black uppercase tracking-wider text-[#2d2e30] mb-3.5 pt-1">
                      Work History
                    </h2>
                    <div className="space-y-4">
                      {exps.map((exp, expIdx) => {
                        const expRef = formatExpReference(exp);
                        return (
                          <div key={exp.id || expIdx} className="relative">
                            <span className="absolute -left-[29px] top-1.5 w-2 h-2 rounded-full bg-[#f2a900]" />
                            <div className="flex justify-between items-baseline">
                              <h3 className="text-xs font-extrabold uppercase text-[#2d2e30]">
                                {exp.role}
                              </h3>
                              {formatExpDateRange(exp) && (
                                <span className="text-[11px] font-bold text-slate-700">
                                  {formatExpDateRange(exp)}
                                </span>
                              )}
                            </div>
                            {expRef && (
                              <p className="text-[10.5px] font-medium text-slate-500">
                                Reference: {expRef}
                              </p>
                            )}
                            <p className="text-[11px] italic text-slate-600 mb-1.5">
                              {exp.company}
                              {exp.location ? ` / ${exp.location}` : ''}
                            </p>
                            <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-slate-600 leading-snug">
                              {(exp.highlights || []).map((b, bIdx) => (
                                <li key={bIdx}>• {b}</li>
                              ))}
                            </ul>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Bottom-Right Amber Corner Triangle (thumbnail only; paged view uses CvPageFooterOverlay) */}
              {isThumbnail && (
                <svg
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                  className="absolute bottom-0 right-0 w-24 h-24 pointer-events-none"
                >
                  <polygon points="100,0 100,100 0,100" fill="#f2a900" />
                </svg>
              )}
            </div>
          </div>
        )}

        {/* 3. CYAN SPLIT (IMG_7354) */}
        {template === 'cyan-split' && (
          <div className="grid grid-cols-12 min-h-[1123px] font-sans bg-[#f4f5f6] text-slate-900">
            {/* Dark Slate-Navy Left Column */}
            <div className="col-span-5 bg-[#262e38] text-white p-6 flex flex-col space-y-5">
              {/* Top: Identity Header */}
              <div className="pb-4 border-b border-[#00a8c6]/40">
                <h1 className="text-2xl font-black uppercase tracking-wide text-white leading-tight">
                  {pInfo.fullName}
                </h1>
                {pInfo.title && (
                  <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#00a8c6] mt-1.5">
                    {pInfo.title}
                  </p>
                )}
              </div>

              {/* 1. Personal Details */}
              {(hasPersonalNameFields || pInfo.idNumber || pInfo.maritalStatus) && (
                <div data-cv-section="Personal Details">
                  <div className="flex items-center gap-2.5 mb-2.5">
                    <div className="w-6 h-6 rounded-full bg-[#00a8c6] text-[#262e38] flex items-center justify-center shrink-0">
                      <User className="w-3.5 h-3.5" />
                    </div>
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                      Personal Details
                    </h3>
                  </div>
                  <div className="relative pl-6 ml-3 border-l border-[#00a8c6]/70 space-y-1 text-[10.5px] text-slate-200">
                    <span className="absolute -left-[4.5px] top-1.5 w-2 h-2 rounded-full bg-[#00a8c6]" />
                    {renderPersonalNameLines()}
                    {pInfo.idNumber && <p>ID: {pInfo.idNumber}</p>}
                    {pInfo.maritalStatus && <p>Marital Status: {pInfo.maritalStatus}</p>}
                  </div>
                </div>
              )}

              {/* 2. Contact Information */}
              {hasContactInfo && (
                <div data-cv-section="Contact Information">
                  <div className="flex items-center gap-2.5 mb-2.5">
                    <div className="w-6 h-6 rounded-full bg-[#00a8c6] text-[#262e38] flex items-center justify-center shrink-0">
                      <Phone className="w-3.5 h-3.5" />
                    </div>
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                      Contact Information
                    </h3>
                  </div>
                  <div className="relative pl-6 ml-3 border-l border-[#00a8c6]/70 space-y-2 text-[11px] text-slate-200">
                    {pInfo.phone && (
                      <div className="relative flex items-center gap-2">
                        <span className="absolute -left-[28px] w-2 h-2 rounded-full bg-[#00a8c6]" />
                        <Phone className="w-3 h-3 text-[#00a8c6] shrink-0" />
                        <span>{pInfo.phone}</span>
                      </div>
                    )}
                    {pInfo.email && (
                      <div className="relative flex items-center gap-2">
                        <span className="absolute -left-[28px] w-2 h-2 rounded-full bg-[#00a8c6]" />
                        <Mail className="w-3 h-3 text-[#00a8c6] shrink-0" />
                        <span className="break-all">{pInfo.email}</span>
                      </div>
                    )}
                    {pInfo.location && (
                      <div className="relative flex items-center gap-2">
                        <span className="absolute -left-[28px] w-2 h-2 rounded-full bg-[#00a8c6]" />
                        <MapPin className="w-3 h-3 text-[#00a8c6] shrink-0" />
                        <span>{pInfo.location}</span>
                      </div>
                    )}
                    {whatsappValue && (
                      <div className="relative flex items-center gap-2">
                        <span className="absolute -left-[28px] w-2 h-2 rounded-full bg-[#00a8c6]" />
                        <WhatsAppLogoIcon className="w-3 h-3 text-[#00a8c6] shrink-0" />
                        <span>{whatsappValue}</span>
                      </div>
                    )}
                    {pInfo.website && (
                      <div className="relative flex items-center gap-2">
                        <span className="absolute -left-[28px] w-2 h-2 rounded-full bg-[#00a8c6]" />
                        <Globe className="w-3 h-3 text-[#00a8c6] shrink-0" />
                        <span className="break-all">{pInfo.website}</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* 3. Languages */}
              {languages.length > 0 && (
                <div data-cv-section="Languages">
                  <div className="flex items-center gap-2.5 mb-2.5">
                    <div className="w-6 h-6 rounded-full bg-[#00a8c6] text-[#262e38] flex items-center justify-center shrink-0">
                      <Globe className="w-3.5 h-3.5" />
                    </div>
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                      Languages
                    </h3>
                  </div>
                  <ul className="relative pl-6 ml-3 border-l border-[#00a8c6]/70 space-y-1.5 text-[10.5px] text-slate-200">
                    {languages.map((l: any, idx: number) => (
                      <li key={idx} className="relative">
                        <span className="absolute -left-[28px] top-1.5 w-2 h-2 rounded-full bg-[#00a8c6]" />
                        <span className="font-semibold text-white">
                          {typeof l === 'string' ? l : l.language}
                        </span>
                        {typeof l !== 'string' && l.proficiency ? ` (${l.proficiency})` : ''}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* 4. Skills */}
              {skillsList.length > 0 && (
                <div data-cv-section="Skills">
                  <div className="flex items-center gap-2.5 mb-2.5">
                    <div className="w-6 h-6 rounded-full bg-[#00a8c6] text-[#262e38] flex items-center justify-center shrink-0">
                      <Award className="w-3.5 h-3.5" />
                    </div>
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                      Skills
                    </h3>
                  </div>
                  <ul className="relative pl-6 ml-3 border-l border-[#00a8c6]/70 space-y-1.5 text-[10.5px] text-slate-200">
                    {skillsList.map((sk, idx) => (
                      <li key={idx} className="relative">
                        <span className="absolute -left-[28px] top-1.5 w-2 h-2 rounded-full bg-[#00a8c6]" />
                        <span>{sk}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* 5. Aptitudes */}
              {aptitudesList.length > 0 && (
                <div data-cv-section="Aptitudes">
                  <div className="flex items-center gap-2.5 mb-2.5">
                    <div className="w-6 h-6 rounded-full bg-[#00a8c6] text-[#262e38] flex items-center justify-center shrink-0">
                      <Users className="w-3.5 h-3.5" />
                    </div>
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                      Aptitudes
                    </h3>
                  </div>
                  <ul className="relative pl-6 ml-3 border-l border-[#00a8c6]/70 space-y-1.5 text-[10.5px] text-slate-200">
                    {aptitudesList.map((apt, idx) => (
                      <li key={idx} className="relative">
                        <span className="absolute -left-[28px] top-1.5 w-2 h-2 rounded-full bg-[#00a8c6]" />
                        <span>{apt}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* 6. Personal References */}
              {refs.length > 0 && (
                <div data-cv-section="References" className="pt-2 border-t border-white/20">
                  <div className="flex items-center gap-2.5 mb-2.5">
                    <div className="w-6 h-6 rounded-full bg-[#00a8c6] text-[#262e38] flex items-center justify-center shrink-0">
                      <Users className="w-3.5 h-3.5" />
                    </div>
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                      Personal References
                    </h3>
                  </div>
                  <div className="relative pl-6 ml-3 border-l border-[#00a8c6]/70 space-y-2 text-[10.5px] text-slate-200">
                    {refs.map((r, idx) => (
                      <div key={r.id || idx} className="relative space-y-0.5">
                        <span className="absolute -left-[28px] top-1.5 w-2 h-2 rounded-full bg-[#00a8c6]" />
                        <p className="font-bold text-white uppercase">{r.name}</p>
                        <p className="text-[10px] text-slate-300">
                          {r.relationship}{r.companyOrAffiliation ? ` · ${r.companyOrAffiliation}` : ''}
                        </p>
                        {r.phoneOrEmail && (
                          <p className="text-[10px] text-slate-200">{r.phoneOrEmail}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Light Right Column */}
            <div className="col-span-7 p-7 space-y-5 bg-[#f4f5f6]">
              {/* 1. Summary */}
              {resume.summary && (
                <div data-cv-section="Summary">
                  <div className="flex items-center gap-2.5 mb-2.5">
                    <div className="w-6 h-6 rounded-full bg-[#00a8c6] text-white flex items-center justify-center shrink-0">
                      <FileText className="w-3.5 h-3.5" />
                    </div>
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                      Summary
                    </h2>
                  </div>
                  <p className="pl-9 text-[11.5px] text-slate-700 leading-relaxed">
                    {resume.summary}
                  </p>
                </div>
              )}

              {/* 2. Education */}
              {edus.length > 0 && (
                <div data-cv-section="Education">
                  <div className="flex items-center gap-2.5 mb-3">
                    <div className="w-6 h-6 rounded-full bg-[#00a8c6] text-white flex items-center justify-center shrink-0">
                      <GraduationCap className="w-3.5 h-3.5" />
                    </div>
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                      Education
                    </h2>
                  </div>
                  <div className="relative pl-6 ml-3 border-l border-[#00a8c6] space-y-3">
                    {edus.map((edu, idx) => {
                      const eduFieldText = formatEduField(edu);
                      const eduTitleText = formatEduTitle(edu);
                      const eduGradText = formatEduGraduation(edu);
                      return (
                        <div key={idx} className="relative text-[11px]">
                          <span className="absolute -left-[28px] top-1 w-2 h-2 rounded-full bg-[#00a8c6]" />
                          <div className="flex justify-between items-baseline gap-2">
                            <p className="font-extrabold uppercase text-slate-900">{eduTitleText}</p>
                            {eduGradText && (
                              <span className="text-[10.5px] font-bold text-[#00a8c6] shrink-0">
                                {eduGradText}
                              </span>
                            )}
                          </div>
                          <p className="font-semibold text-slate-700">{edu.institution}</p>
                          {eduFieldText && <p className="text-slate-600">{eduFieldText}</p>}
                          {(edu.honors || edu.gpa) && (
                            <p className="text-[10px] text-slate-500">{edu.honors || edu.gpa}</p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 3. Certificates */}
              {certs.length > 0 && (
                <div data-cv-section="Certificates">
                  <div className="flex items-center gap-2.5 mb-2.5">
                    <div className="w-6 h-6 rounded-full bg-[#00a8c6] text-white flex items-center justify-center shrink-0">
                      <Award className="w-3.5 h-3.5" />
                    </div>
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                      Certificates
                    </h2>
                  </div>
                  <ul className="relative pl-6 ml-3 border-l border-[#00a8c6] space-y-1.5 text-[11px] text-slate-700">
                    {certs.map((c, idx) => (
                      <li key={idx} className="relative">
                        <span className="absolute -left-[28px] top-1.5 w-2 h-2 rounded-full bg-[#00a8c6]" />
                        <span>{c}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* 4. Licenses & Registrations */}
              {licensesAndRegistrations.length > 0 && (
                <div data-cv-section="Licenses & Registrations">
                  <div className="flex items-center gap-2.5 mb-2.5">
                    <div className="w-6 h-6 rounded-full bg-[#00a8c6] text-white flex items-center justify-center shrink-0">
                      <Car className="w-3.5 h-3.5" />
                    </div>
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                      Licenses &amp; Registrations
                    </h2>
                  </div>
                  <ul className="relative pl-6 ml-3 border-l border-[#00a8c6] space-y-1.5 text-[11px] text-slate-700">
                    {licensesAndRegistrations.map((item, idx) => (
                      <li key={idx} className="relative">
                        <span className="absolute -left-[28px] top-1.5 w-2 h-2 rounded-full bg-[#00a8c6]" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* 5. Workplace Tools */}
              {workplaceTools.length > 0 && (
                <div data-cv-section="Workplace Tools">
                  <div className="flex items-center gap-2.5 mb-3">
                    <div className="w-6 h-6 rounded-full bg-[#00a8c6] text-white flex items-center justify-center shrink-0">
                      <Wrench className="w-3.5 h-3.5" />
                    </div>
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                      Workplace Tools
                    </h2>
                  </div>
                  <div className="pl-9 grid grid-cols-2 gap-x-5 gap-y-2">
                    {workplaceTools.map((tool, idx) => {
                      const filledDots = Math.max(1, Math.round((getSkillPercent(idx, tool) / 100) * 5));
                      return (
                        <div key={idx} className="flex items-center justify-between gap-2 text-[10.5px]">
                          <span className="font-semibold text-slate-800 truncate">{tool}</span>
                          <div className="flex items-center gap-0.5 shrink-0">
                            {[1, 2, 3, 4, 5].map((dot) => (
                              <span
                                key={dot}
                                className={`w-1.5 h-1.5 rounded-full ${
                                  dot <= filledDots ? 'bg-[#00a8c6]' : 'bg-slate-300'
                                }`}
                              />
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 6. Work History */}
              {exps.length > 0 && (
                <div data-cv-section="Work History">
                  <div className="flex items-center gap-2.5 mb-3">
                    <div className="w-6 h-6 rounded-full bg-[#00a8c6] text-white flex items-center justify-center shrink-0">
                      <Briefcase className="w-3.5 h-3.5" />
                    </div>
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                      Work History
                    </h2>
                  </div>
                  <div className="relative pl-6 ml-3 border-l border-[#00a8c6] space-y-4">
                    {exps.map((exp, expIdx) => {
                      const expRef = formatExpReference(exp);
                      return (
                        <div key={exp.id || expIdx} className="relative">
                          <span className="absolute -left-[28px] top-1 w-2 h-2 rounded-full bg-[#00a8c6]" />
                          <div className="flex justify-between items-baseline">
                            <h3 className="text-xs font-extrabold uppercase text-slate-900">{exp.role}</h3>
                            {formatExpDateRange(exp) && (
                              <span className="text-[11px] font-bold text-[#00a8c6]">
                                {formatExpDateRange(exp)}
                              </span>
                            )}
                          </div>
                          {expRef && (
                            <p className="text-[10.5px] font-medium text-slate-500">
                              Reference: {expRef}
                            </p>
                          )}
                          <p className="text-[11px] italic text-slate-600 mb-1.5">
                            {exp.company}
                            {exp.location ? ` / ${exp.location}` : ''}
                          </p>
                          <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-slate-600">
                            {(exp.highlights || []).map((b, bIdx) => (
                              <li key={bIdx}>• {b}</li>
                            ))}
                          </ul>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* 4. SPOTLIGHT PANEL (IMG_7355) */}
        {template === 'spotlight-panel' && (
          <div className="grid grid-cols-12 min-h-[1123px] font-sans bg-white text-slate-900">
            {/* Left Sidebar Split: Top Dark, Bottom Silver */}
            <div className="col-span-4 flex flex-col">
              {/* Top Dark Charcoal Block */}
              <div className="bg-[#1e1e1e] text-white pb-6 space-y-5">
                {pInfo.title && (
                  <div className="px-6 pt-6 pb-1">
                    <div className="bg-[#f4c41c] text-[#1e1e1e] text-[11px] font-extrabold uppercase tracking-[0.18em] py-1.5 px-3 text-center">
                      {pInfo.title}
                    </div>
                  </div>
                )}

                {/* 1. Personal Details */}
                {(hasPersonalNameFields || pInfo.idNumber || pInfo.maritalStatus) && (
                  <div data-cv-section="Personal Details" className="px-6 pt-2">
                    <div className="mb-2.5">
                      <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                        Personal Details
                      </h3>
                      <div className="w-7 h-0.5 bg-[#f4c41c] mt-1" />
                    </div>
                    <div className="text-[10.5px] text-slate-300 space-y-0.5">
                      {renderPersonalNameLines()}
                      {pInfo.idNumber && <p>ID: {pInfo.idNumber}</p>}
                      {pInfo.maritalStatus && <p>Marital Status: {pInfo.maritalStatus}</p>}
                    </div>
                  </div>
                )}

                {/* 2. Contact Information */}
                {hasContactInfo && (
                  <div data-cv-section="Contact Information" className="px-6">
                    <div className="mb-2.5">
                      <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                        Contact Information
                      </h3>
                      <div className="w-7 h-0.5 bg-[#f4c41c] mt-1" />
                    </div>
                    <div className="flex items-stretch gap-3">
                      <div className="w-7 bg-[#f4c41c] rounded-xs py-2 flex flex-col items-center justify-around text-[#1e1e1e] shrink-0">
                        <Phone className="w-3 h-3" />
                        <Mail className="w-3 h-3" />
                        <MapPin className="w-3 h-3" />
                      </div>
                      <div className="text-[10.5px] space-y-2 py-0.5 min-w-0">
                        {pInfo.phone && (
                          <div>
                            <p className="font-bold text-white">Phone</p>
                            <p className="text-slate-300 text-[10px]">{pInfo.phone}</p>
                          </div>
                        )}
                        {pInfo.email && (
                          <div>
                            <p className="font-bold text-white">Email</p>
                            <p className="text-slate-300 text-[10px] break-all">{pInfo.email}</p>
                          </div>
                        )}
                        {pInfo.location && (
                          <div>
                            <p className="font-bold text-white">Address</p>
                            <p className="text-slate-300 text-[10px]">{pInfo.location}</p>
                          </div>
                        )}
                        {whatsappValue && (
                          <div className="flex items-center gap-1.5 text-slate-300 text-[10px]">
                            <WhatsAppLogoIcon className="w-3 h-3 text-[#f4c41c] shrink-0" />
                            <span>{whatsappValue}</span>
                          </div>
                        )}
                        {pInfo.website && (
                          <div className="flex items-center gap-1.5 text-slate-300 text-[10px]">
                            <Globe className="w-3 h-3 text-[#f4c41c] shrink-0" />
                            <span className="break-all">{pInfo.website}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Bottom Light Silver Block */}
              <div className="bg-[#e6e6e6] text-slate-900 flex-1 flex flex-col pt-6 pb-6 space-y-5">
                {/* 3. Languages */}
                {languages.length > 0 && (
                  <div data-cv-section="Languages" className="px-6 space-y-2.5">
                    <div>
                      <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                        Languages
                      </h3>
                      <div className="w-7 h-0.5 bg-[#f4c41c] mt-1" />
                    </div>
                    <ul className="space-y-1 text-[10.5px] text-slate-800">
                      {languages.map((l: any, idx: number) => (
                        <li key={idx} className="flex items-center gap-1.5">
                          <Globe className="w-3 h-3 text-[#1e1e1e] shrink-0" />
                          <span>
                            <span className="font-semibold">
                              {typeof l === 'string' ? l : l.language}
                            </span>
                            {typeof l !== 'string' && l.proficiency ? ` (${l.proficiency})` : ''}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* 4. Skills */}
                {skillsList.length > 0 && (
                  <div data-cv-section="Skills" className="px-6 space-y-2.5">
                    <div>
                      <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                        Skills
                      </h3>
                      <div className="w-7 h-0.5 bg-[#f4c41c] mt-1" />
                    </div>
                    <ul className="space-y-1 text-[10.5px] text-slate-800 font-medium">
                      {skillsList.map((sk, idx) => (
                        <li key={idx}>• {sk}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* 5. Aptitudes */}
                {aptitudesList.length > 0 && (
                  <div data-cv-section="Aptitudes" className="px-6 space-y-2.5">
                    <div>
                      <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                        Aptitudes
                      </h3>
                      <div className="w-7 h-0.5 bg-[#f4c41c] mt-1" />
                    </div>
                    <ul className="space-y-1 text-[10.5px] text-slate-800 font-medium">
                      {aptitudesList.map((apt, idx) => (
                        <li key={idx}>• {apt}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* 6. Personal References */}
                {refs.length > 0 && (
                  <div data-cv-section="References" className="px-6 space-y-2.5 pt-2">
                    <div>
                      <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                        Personal References
                      </h3>
                      <div className="w-7 h-0.5 bg-[#f4c41c] mt-1" />
                    </div>
                    <div className="space-y-2 text-[10.5px] text-slate-800">
                      {refs.map((r, idx) => (
                        <div key={r.id || idx} className="space-y-0.5">
                          <p className="font-bold text-slate-900 uppercase">{r.name}</p>
                          <p className="text-[10px] text-slate-600">
                            {r.relationship}{r.companyOrAffiliation ? ` · ${r.companyOrAffiliation}` : ''}
                          </p>
                          {r.phoneOrEmail && (
                            <p className="text-[10px] text-slate-800">{r.phoneOrEmail}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Right Main Panel */}
            <div className="col-span-8 flex flex-col bg-[#f8f8f8]">
              {/* Top Silver Header */}
              <div className="bg-[#e4e4e4] px-8 py-7 space-y-4">
                <div>
                  <h1 className="text-3xl tracking-tight leading-tight">
                    <span className="font-black text-[#1e2430]">{firstNamePart} </span>
                    <span className="font-light text-[#1e2430]">{surnamePart}</span>
                  </h1>
                  {pInfo.title && (
                    <span className="inline-block mt-2 px-3 py-0.5 rounded-full bg-[#f4c41c] text-[10px] font-bold uppercase tracking-widest text-[#1e1e1e]">
                      {pInfo.title}
                    </span>
                  )}
                </div>

                {/* 1. Summary */}
                {resume.summary && (
                  <div data-cv-section="Summary">
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                      Summary
                    </h2>
                    <div className="w-7 h-0.5 bg-[#f4c41c] mt-1 mb-2" />
                    <p className="text-[11.5px] text-slate-600 leading-relaxed">{resume.summary}</p>
                  </div>
                )}
              </div>

              {/* Lower White Body */}
              <div className="px-8 py-6 space-y-5 flex-1 bg-white">
                {/* 2. Education */}
                {edus.length > 0 && (
                  <div data-cv-section="Education">
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                      Education
                    </h2>
                    <div className="w-7 h-0.5 bg-[#f4c41c] mt-1 mb-3" />
                    <div className="grid grid-cols-2 gap-4 text-[11px]">
                      {edus.map((edu, idx) => {
                        const eduFieldText = formatEduField(edu);
                        const eduTitleText = formatEduTitle(edu);
                        const eduGradText = formatEduGraduation(edu);
                        return (
                          <div key={idx} className="space-y-0.5">
                            <p className="font-bold uppercase text-slate-900">{eduTitleText}</p>
                            <p className="font-semibold text-slate-700">
                              {edu.institution}{eduGradText ? ` (${eduGradText})` : ''}
                            </p>
                            {eduFieldText && <p className="text-slate-600">{eduFieldText}</p>}
                            {(edu.honors || edu.gpa) && (
                              <p className="text-slate-500 text-[10px]">{edu.honors || edu.gpa}</p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* 3. Certificates */}
                {certs.length > 0 && (
                  <div data-cv-section="Certificates">
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                      Certificates
                    </h2>
                    <div className="w-7 h-0.5 bg-[#f4c41c] mt-1 mb-2.5" />
                    <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-slate-700">
                      {certs.map((c, idx) => (
                        <li key={idx}>• {c}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* 4. Licenses & Registrations */}
                {licensesAndRegistrations.length > 0 && (
                  <div data-cv-section="Licenses & Registrations">
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                      Licenses &amp; Registrations
                    </h2>
                    <div className="w-7 h-0.5 bg-[#f4c41c] mt-1 mb-2.5" />
                    <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-slate-700">
                      {licensesAndRegistrations.map((item, idx) => (
                        <li key={idx}>• {item}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* 5. Workplace Tools */}
                {workplaceTools.length > 0 && (
                  <div data-cv-section="Workplace Tools">
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                      Workplace Tools
                    </h2>
                    <div className="w-7 h-0.5 bg-[#f4c41c] mt-1 mb-3" />
                    <div className="grid grid-cols-2 gap-x-6 gap-y-2.5">
                      {workplaceTools.map((tool, idx) => (
                        <div key={idx} className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-semibold text-slate-800 truncate">{tool}</span>
                          <div className="w-20 h-1 bg-slate-200 shrink-0">
                            <div className="h-full bg-[#f4c41c]" style={{ width: `${getSkillPercent(idx, tool)}%` }} />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 6. Work History */}
                {exps.length > 0 && (
                  <div data-cv-section="Work History">
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                      Work History
                    </h2>
                    <div className="w-7 h-0.5 bg-[#f4c41c] mt-1 mb-3.5" />
                    <div className="space-y-4">
                      {exps.map((exp, expIdx) => {
                        const expRef = formatExpReference(exp);
                        return (
                          <div key={exp.id || expIdx}>
                            <h3 className="text-xs font-bold text-slate-900 mb-0.5">{exp.role}</h3>
                            {expRef && (
                              <p className="text-[10.5px] font-medium text-slate-500 mb-1">
                                Reference: {expRef}
                              </p>
                            )}
                            <div className="flex items-center gap-2 mb-1.5">
                              {formatExpDateRange(exp) && (
                                <span className="px-2 py-0.5 rounded-full bg-[#f4c41c] text-[10px] font-bold text-[#1e1e1e]">
                                  {formatExpDateRange(exp)}
                                </span>
                              )}
                              <span className="text-[11px] font-semibold text-slate-700">
                                {exp.company}
                                {exp.location ? ` / ${exp.location}` : ''}
                              </span>
                            </div>
                            <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-slate-600">
                              {(exp.highlights || []).map((b, bIdx) => (
                                <li key={bIdx}>• {b}</li>
                              ))}
                            </ul>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 5. NAVY RIBBON (IMG_7356) */}
        {template === 'navy-ribbon' && (
          <div className="grid grid-cols-12 min-h-[1123px] font-sans bg-[#f7f7f7] text-slate-900">
            {/* Deep Navy Left Sidebar */}
            <div className="col-span-4 bg-[#1b2131] text-white py-7 space-y-6">
              {/* 1. Personal Details Ribbon */}
              {(hasPersonalNameFields || pInfo.idNumber || pInfo.maritalStatus) && (
                <div data-cv-section="Personal Details">
                  <div className="bg-[#252c40] flex items-center gap-3 py-1.5 pr-4 mb-3">
                    <span className="w-2.5 h-5 bg-[#f2c21a]" />
                    <h3 className="text-xs font-bold uppercase tracking-[0.18em]">Personal Details</h3>
                  </div>
                  <div className="px-6 text-[10.5px] text-slate-300 space-y-0.5">
                    {renderPersonalNameLines()}
                    {pInfo.idNumber && <p>ID: {pInfo.idNumber}</p>}
                    {pInfo.maritalStatus && <p>Marital Status: {pInfo.maritalStatus}</p>}
                  </div>
                </div>
              )}

              {/* 2. Contact Information Ribbon */}
              {hasContactInfo && (
                <div data-cv-section="Contact Information">
                  <div className="bg-[#252c40] flex items-center gap-3 py-1.5 pr-4 mb-3">
                    <span className="w-2.5 h-5 bg-[#f2c21a]" />
                    <h3 className="text-xs font-bold uppercase tracking-[0.18em]">Contact Information</h3>
                  </div>
                  <div className="px-6 space-y-2.5 text-[11px] text-slate-200">
                    {pInfo.location && (
                      <div>
                        <p className="font-bold text-white">Address</p>
                        <p className="text-slate-300 text-[10px]">{pInfo.location}</p>
                      </div>
                    )}
                    {pInfo.phone && (
                      <div>
                        <p className="font-bold text-white">Phone</p>
                        <p className="text-slate-300 text-[10px]">{pInfo.phone}</p>
                      </div>
                    )}
                    {pInfo.email && (
                      <div>
                        <p className="font-bold text-white">Email</p>
                        <p className="text-slate-300 text-[10px] break-all">{pInfo.email}</p>
                      </div>
                    )}
                    {whatsappValue && (
                      <div>
                        <p className="font-bold text-white">WhatsApp</p>
                        <p className="text-slate-300 text-[10px] flex items-center gap-1.5">
                          <WhatsAppLogoIcon className="w-3 h-3 text-slate-300 shrink-0" />
                          <span>{whatsappValue}</span>
                        </p>
                      </div>
                    )}
                    {pInfo.website && (
                      <div>
                        <p className="font-bold text-white">Website</p>
                        <p className="text-slate-300 text-[10px] break-all">{pInfo.website}</p>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* 3. Languages Ribbon */}
              {languages.length > 0 && (
                <div data-cv-section="Languages">
                  <div className="bg-[#252c40] flex items-center gap-3 py-1.5 pr-4 mb-3">
                    <span className="w-2.5 h-5 bg-[#f2c21a]" />
                    <h3 className="text-xs font-bold uppercase tracking-[0.18em]">Languages</h3>
                  </div>
                  <ul className="px-6 space-y-1.5 text-[11px] text-slate-200">
                    {languages.map((l: any, idx: number) => (
                      <li key={idx}>
                        <span className="font-semibold text-white">
                          {typeof l === 'string' ? l : l.language}
                        </span>
                        {typeof l !== 'string' && l.proficiency ? ` (${l.proficiency})` : ''}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* 4. Skills Ribbon */}
              {skillsList.length > 0 && (
                <div data-cv-section="Skills">
                  <div className="bg-[#252c40] flex items-center gap-3 py-1.5 pr-4 mb-3">
                    <span className="w-2.5 h-5 bg-[#f2c21a]" />
                    <h3 className="text-xs font-bold uppercase tracking-[0.18em]">Skills</h3>
                  </div>
                  <ul className="px-6 space-y-1.5 text-[11px] text-slate-200">
                    {skillsList.map((sk, idx) => (
                      <li key={idx}>• {sk}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* 5. Aptitudes Ribbon */}
              {aptitudesList.length > 0 && (
                <div data-cv-section="Aptitudes">
                  <div className="bg-[#252c40] flex items-center gap-3 py-1.5 pr-4 mb-3">
                    <span className="w-2.5 h-5 bg-[#f2c21a]" />
                    <h3 className="text-xs font-bold uppercase tracking-[0.18em]">Aptitudes</h3>
                  </div>
                  <ul className="px-6 space-y-1.5 text-[11px] text-slate-200">
                    {aptitudesList.map((apt, idx) => (
                      <li key={idx}>• {apt}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* 6. Personal References Ribbon */}
              {refs.length > 0 && (
                <div data-cv-section="References" className="pt-2">
                  <div className="bg-[#252c40] flex items-center gap-3 py-1.5 pr-4 mb-3">
                    <span className="w-2.5 h-5 bg-[#f2c21a]" />
                    <h3 className="text-xs font-bold uppercase tracking-[0.18em]">References</h3>
                  </div>
                  <div className="px-6 space-y-2 text-[11px] text-slate-200">
                    {refs.map((r, idx) => (
                      <div key={r.id || idx} className="space-y-0.5">
                        <p className="font-bold text-white uppercase">{r.name}</p>
                        <p className="text-[10px] text-slate-300">
                          {r.relationship}{r.companyOrAffiliation ? ` · ${r.companyOrAffiliation}` : ''}
                        </p>
                        {r.phoneOrEmail && (
                          <p className="text-[10px] text-slate-200">{r.phoneOrEmail}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Right Body */}
            <div className="col-span-8 py-7 space-y-6 bg-[#f7f7f7]">
              {/* Top Light Grey Header Band */}
              <div className="bg-[#e5e6e7] flex items-stretch">
                <div className="w-2.5 bg-[#f2c21a] shrink-0" />
                <div className="px-7 py-7">
                  <h1 className="text-2xl uppercase tracking-[0.18em]">
                    <span className="font-black text-[#1b2131]">{firstNamePart} </span>
                    <span className="font-normal text-[#1b2131]">{surnamePart}</span>
                  </h1>
                  {pInfo.title && (
                    <p className="text-[11px] uppercase tracking-[0.22em] text-slate-600 mt-1.5">
                      {pInfo.title}
                    </p>
                  )}
                </div>
              </div>

              {/* 1. Summary */}
              {resume.summary && (
                <div data-cv-section="Summary">
                  <div className="bg-[#e8e8e8] flex items-center gap-3 py-1.5 pr-4 mb-3">
                    <span className="w-2.5 h-5 bg-[#f2c21a]" />
                    <h2 className="text-xs font-bold uppercase tracking-[0.18em] text-[#1b2131]">
                      Summary
                    </h2>
                  </div>
                  <p className="px-7 text-[11.5px] text-slate-700 leading-relaxed">{resume.summary}</p>
                </div>
              )}

              {/* 2. Education */}
              {edus.length > 0 && (
                <div data-cv-section="Education">
                  <div className="bg-[#e8e8e8] flex items-center gap-3 py-1.5 pr-4 mb-3.5">
                    <span className="w-2.5 h-5 bg-[#f2c21a]" />
                    <h2 className="text-xs font-bold uppercase tracking-[0.18em] text-[#1b2131]">
                      Education
                    </h2>
                  </div>
                  <div className="px-7 grid grid-cols-2 gap-4 text-[11px]">
                    {edus.map((edu, idx) => {
                      const eduFieldText = formatEduField(edu);
                      const eduTitleText = formatEduTitle(edu);
                      const eduGradText = formatEduGraduation(edu);
                      return (
                        <div key={idx}>
                          <p className="font-extrabold uppercase text-[#1b2131]">{eduTitleText}</p>
                          <p className="font-semibold text-slate-700">
                            {edu.institution}{eduGradText ? ` (${eduGradText})` : ''}
                          </p>
                          {eduFieldText && <p className="text-slate-600">{eduFieldText}</p>}
                          {(edu.honors || edu.gpa) && (
                            <p className="text-slate-500 text-[10px]">{edu.honors || edu.gpa}</p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 3. Certificates */}
              {certs.length > 0 && (
                <div data-cv-section="Certificates">
                  <div className="bg-[#e8e8e8] flex items-center gap-3 py-1.5 pr-4 mb-3">
                    <span className="w-2.5 h-5 bg-[#f2c21a]" />
                    <h2 className="text-xs font-bold uppercase tracking-[0.18em] text-[#1b2131]">
                      Certificates
                    </h2>
                  </div>
                  <ul className="px-7 grid grid-cols-2 gap-x-8 gap-y-1.5 text-[11px] text-slate-700">
                    {certs.map((c, idx) => (
                      <li key={idx}>• {c}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* 4. Licenses & Registrations */}
              {licensesAndRegistrations.length > 0 && (
                <div data-cv-section="Licenses & Registrations">
                  <div className="bg-[#e8e8e8] flex items-center gap-3 py-1.5 pr-4 mb-3">
                    <span className="w-2.5 h-5 bg-[#f2c21a]" />
                    <h2 className="text-xs font-bold uppercase tracking-[0.18em] text-[#1b2131]">
                      Licenses &amp; Registrations
                    </h2>
                  </div>
                  <ul className="px-7 grid grid-cols-2 gap-x-8 gap-y-1.5 text-[11px] text-slate-700">
                    {licensesAndRegistrations.map((item, idx) => (
                      <li key={idx}>• {item}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* 5. Workplace Tools */}
              {workplaceTools.length > 0 && (
                <div data-cv-section="Workplace Tools">
                  <div className="bg-[#e8e8e8] flex items-center gap-3 py-1.5 pr-4 mb-4">
                    <span className="w-2.5 h-5 bg-[#f2c21a]" />
                    <h2 className="text-xs font-bold uppercase tracking-[0.18em] text-[#1b2131]">
                      Workplace Tools
                    </h2>
                  </div>
                  <div className="px-7 grid grid-cols-2 gap-x-8 gap-y-3">
                    {workplaceTools.map((tool, idx) => (
                      <div key={idx} className="space-y-1 text-[11px]">
                        <span className="text-slate-700 font-medium block">{tool}</span>
                        <div className="h-1 bg-slate-300 w-full">
                          <div className="h-full bg-[#f2c21a]" style={{ width: `${getSkillPercent(idx, tool)}%` }} />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 6. Work History */}
              {exps.length > 0 && (
                <div data-cv-section="Work History">
                  <div className="bg-[#e8e8e8] flex items-center gap-3 py-1.5 pr-4 mb-4">
                    <span className="w-2.5 h-5 bg-[#f2c21a]" />
                    <h2 className="text-xs font-bold uppercase tracking-[0.18em] text-[#1b2131]">
                      Work History
                    </h2>
                  </div>
                  <div className="px-7 space-y-4">
                    {exps.map((exp, expIdx) => {
                      const expRef = formatExpReference(exp);
                      return (
                        <div key={exp.id || expIdx} className="grid grid-cols-12 gap-3 text-[11px]">
                          <div className="col-span-3 font-bold text-slate-800">
                            {formatExpDateRange(exp)}
                          </div>
                          <div className="col-span-9 space-y-1">
                            <h3 className="font-extrabold uppercase text-[#1b2131]">{exp.role}</h3>
                            {expRef && (
                              <p className="text-[10.5px] font-medium text-slate-500">
                                Reference: {expRef}
                              </p>
                            )}
                            <p className="font-medium text-slate-700">
                              {exp.company}
                              {exp.location ? ` / ${exp.location}` : ''}
                            </p>
                            <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-slate-600">
                              {(exp.highlights || []).map((b, bIdx) => (
                                <li key={bIdx}>• {b}</li>
                              ))}
                            </ul>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* 6. FRAMED BANNER (IMG_7357) */}
        {template === 'framed-banner' && (
          <div className="min-h-[1123px] font-sans bg-white text-slate-900 p-6 flex flex-col">
            {/* Top Sky-Blue Framed Header Box */}
            <div className="border-[1.5px] border-[#3898d4] px-6 py-4 flex items-center justify-between gap-4 mb-5">
              <div className="space-y-1">
                <h1 className="text-2xl font-black uppercase text-[#3898d4] leading-tight">
                  {pInfo.fullName}
                </h1>
                {pInfo.title && (
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
                    {pInfo.title}
                  </p>
                )}
                <div className="flex items-center gap-1.5 pt-1">
                  <span className="w-4 h-3 rounded-xs bg-[#3898d4]" />
                  <span className="w-4 h-3 rounded-xs bg-[#3898d4]" />
                  <span className="w-4 h-3 rounded-xs bg-[#3898d4]" />
                </div>
              </div>
              <div className="w-20 h-1 bg-[#525659] shrink-0" />
            </div>

            {/* Body Split */}
            <div className="grid grid-cols-12 flex-1 gap-0">
              {/* Left Slate Grey Sidebar */}
              <div className="col-span-5 bg-[#525659] text-white p-6 space-y-5">
                {/* 1. Personal Details */}
                {(hasPersonalNameFields || pInfo.idNumber || pInfo.maritalStatus) && (
                  <div data-cv-section="Personal Details">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#5cb3eb] mb-2">
                      Personal Details
                    </h3>
                    <div className="space-y-0.5 text-[10.5px] text-slate-100">
                      {renderPersonalNameLines()}
                      {pInfo.idNumber && <p>ID: {pInfo.idNumber}</p>}
                      {pInfo.maritalStatus && <p>Marital Status: {pInfo.maritalStatus}</p>}
                    </div>
                  </div>
                )}

                {/* 2. Contact Information */}
                {hasContactInfo && (
                  <div data-cv-section="Contact Information">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#5cb3eb] mb-2">
                      Contact Information
                    </h3>
                    <div className="space-y-1.5 text-[11px] text-slate-100">
                      {pInfo.phone && (
                        <div className="flex items-center gap-2">
                          <Phone className="w-3.5 h-3.5 text-[#5cb3eb] shrink-0" />
                          <span>{pInfo.phone}</span>
                        </div>
                      )}
                      {whatsappValue && (
                        <div className="flex items-center gap-2">
                          <WhatsAppLogoIcon className="w-3.5 h-3.5 text-[#5cb3eb] shrink-0" />
                          <span>{whatsappValue}</span>
                        </div>
                      )}
                      {pInfo.location && (
                        <div className="flex items-center gap-2">
                          <MapPin className="w-3.5 h-3.5 text-[#5cb3eb] shrink-0" />
                          <span>{pInfo.location}</span>
                        </div>
                      )}
                      {pInfo.email && (
                        <div className="flex items-center gap-2">
                          <Mail className="w-3.5 h-3.5 text-[#5cb3eb] shrink-0" />
                          <span className="break-all">{pInfo.email}</span>
                        </div>
                      )}
                      {pInfo.website && (
                        <div className="flex items-center gap-2">
                          <Globe className="w-3.5 h-3.5 text-[#5cb3eb] shrink-0" />
                          <span className="break-all">{pInfo.website}</span>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* 3. Languages */}
                {languages.length > 0 && (
                  <div data-cv-section="Languages">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#5cb3eb] mb-1.5">
                      Languages
                    </h3>
                    <ul className="space-y-1 text-[10.5px] text-slate-100">
                      {languages.map((l: any, idx: number) => (
                        <li key={idx}>
                          • <span className="font-semibold">{typeof l === 'string' ? l : l.language}</span>
                          {typeof l !== 'string' && l.proficiency ? ` (${l.proficiency})` : ''}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* 4. Skills */}
                {skillsList.length > 0 && (
                  <div data-cv-section="Skills">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#5cb3eb] mb-2">
                      Skills
                    </h3>
                    <ul className="space-y-1 text-[10.5px] text-slate-100">
                      {skillsList.map((sk, idx) => (
                        <li key={idx}>• {sk}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* 5. Aptitudes */}
                {aptitudesList.length > 0 && (
                  <div data-cv-section="Aptitudes">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#5cb3eb] mb-2">
                      Aptitudes
                    </h3>
                    <ul className="space-y-1 text-[10.5px] text-slate-100">
                      {aptitudesList.map((apt, idx) => (
                        <li key={idx}>• {apt}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* 6. Personal References */}
                {refs.length > 0 && (
                  <div data-cv-section="References" className="pt-2 border-t border-white/20">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#5cb3eb] mb-2">
                      Personal References
                    </h3>
                    <div className="space-y-2 text-[10.5px] text-slate-100">
                      {refs.map((r, idx) => (
                        <div key={r.id || idx} className="space-y-0.5">
                          <p className="font-bold text-white uppercase">{r.name}</p>
                          <p className="text-[10px] text-slate-300">
                            {r.relationship}{r.companyOrAffiliation ? ` · ${r.companyOrAffiliation}` : ''}
                          </p>
                          {r.phoneOrEmail && (
                            <p className="text-[10px] text-slate-200">{r.phoneOrEmail}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Right White Column with Vertical Blue Date Strips */}
              <div className="col-span-7 pl-6 pr-2 py-2 space-y-5">
                {/* 1. Summary */}
                {resume.summary && (
                  <div data-cv-section="Summary">
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#3898d4] mb-2">
                      Summary
                    </h2>
                    <p className="text-[11.5px] text-slate-700 leading-relaxed">{resume.summary}</p>
                  </div>
                )}

                {/* 2. Education */}
                {edus.length > 0 && (
                  <div data-cv-section="Education">
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#3898d4] mb-3.5">
                      Education
                    </h2>
                    <div className="space-y-4">
                      {edus.map((edu, idx) => {
                        const eduFieldText = formatEduField(edu);
                        const eduTitleText = formatEduTitle(edu);
                        const eduGradText = formatEduGraduation(edu);
                        return (
                          <div key={idx} className="flex gap-3">
                            <div className="w-6 bg-[#3898d4] text-white flex items-center justify-center shrink-0 py-2">
                              <span
                                className="text-[9.5px] font-bold tracking-wider whitespace-nowrap"
                                style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}
                              >
                                {edu.enrollmentStatus === 'enrolled' ? 'Enrolled' : edu.graduationDate || 'Grad'}
                              </span>
                            </div>
                            <div className="flex-1">
                              <h3 className="text-xs font-extrabold uppercase text-slate-900">
                                {eduTitleText}
                              </h3>
                              <p className="text-[11px] font-semibold text-slate-600 uppercase">
                                {edu.institution}{edu.enrollmentStatus === 'enrolled' ? ` · ${eduGradText}` : ''}
                              </p>
                              {eduFieldText && <p className="text-[11px] text-slate-600">{eduFieldText}</p>}
                              {(edu.honors || edu.gpa) && (
                                <p className="text-[10.5px] text-slate-500">{edu.honors || edu.gpa}</p>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* 3. Certificates */}
                {certs.length > 0 && (
                  <div data-cv-section="Certificates">
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#3898d4] mb-2.5">
                      Certificates
                    </h2>
                    <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-slate-700">
                      {certs.map((c, idx) => (
                        <li key={idx}>• {c}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* 4. Licenses & Registrations */}
                {licensesAndRegistrations.length > 0 && (
                  <div data-cv-section="Licenses & Registrations">
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#3898d4] mb-2.5">
                      Licenses &amp; Registrations
                    </h2>
                    <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-slate-700">
                      {licensesAndRegistrations.map((item, idx) => (
                        <li key={idx}>• {item}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* 5. Workplace Tools */}
                {workplaceTools.length > 0 && (
                  <div data-cv-section="Workplace Tools">
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#3898d4] mb-2.5">
                      Workplace Tools
                    </h2>
                    <div className="grid grid-cols-2 gap-x-5 gap-y-2">
                      {workplaceTools.map((tool, idx) => (
                        <div key={idx} className="grid grid-cols-12 items-center gap-2 text-[10.5px]">
                          <span className="col-span-6 truncate font-semibold text-slate-700">{tool}</span>
                          <div className="col-span-6 relative h-0.5 bg-[#3898d4]">
                            <span
                              className="w-2.5 h-2.5 rounded-full bg-[#3898d4] absolute top-1/2 -translate-y-1/2 border border-white"
                              style={{ left: `${Math.min(86, getSkillPercent(idx, tool))}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 6. Work History */}
                {exps.length > 0 && (
                  <div data-cv-section="Work History">
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#3898d4] mb-3.5">
                      Work History
                    </h2>
                    <div className="space-y-4">
                      {exps.map((exp, expIdx) => {
                        const expRef = formatExpReference(exp);
                        return (
                          <div key={exp.id || expIdx} className="flex gap-3">
                            <div className="w-6 bg-[#3898d4] text-white flex items-center justify-center shrink-0 py-2">
                              {formatExpDateRange(exp) && (
                                <span
                                  className="text-[9.5px] font-bold tracking-wider whitespace-nowrap"
                                  style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}
                                >
                                  {formatExpDateRange(exp)}
                                </span>
                              )}
                            </div>
                            <div className="flex-1">
                              <h3 className="text-xs font-extrabold uppercase text-slate-900">{exp.role}</h3>
                              {expRef && (
                                <p className="text-[10.5px] font-medium text-slate-500">
                                  Reference: {expRef}
                                </p>
                              )}
                              <p className="text-[11px] font-semibold text-slate-600 uppercase mb-1">
                                {exp.company}
                                {exp.location ? ` · ${exp.location}` : ''}
                              </p>
                              <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-slate-600">
                                {(exp.highlights || []).map((b, bIdx) => (
                                  <li key={bIdx}>• {b}</li>
                                ))}
                              </ul>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 7. MINIMAL EDITORIAL (IMG_7358) */}
        {template === 'minimal-editorial' && (
          <div className="min-h-[1123px] font-sans bg-white text-slate-900 px-10 py-9">
            {/* Clean Top Header */}
            <div className="flex items-center justify-between gap-4 pb-5 border-b border-slate-300">
              <div className="flex items-center gap-4">
                <div>
                  <h1 className="text-3xl tracking-tight leading-none uppercase">
                    <span className="font-extrabold text-slate-900">{firstNamePart} </span>
                    <span className="font-light text-slate-400">{surnamePart}</span>
                  </h1>
                  {pInfo.title && (
                    <p className="text-[11px] font-medium uppercase tracking-[0.22em] text-slate-600 mt-1.5">
                      {pInfo.title}
                    </p>
                  )}
                </div>
              </div>

              <div className="space-y-1.5 text-[11px] text-slate-700 text-right">
                {pInfo.phone && (
                  <div className="flex items-center justify-end gap-2">
                    <span>{pInfo.phone}</span>
                    <span className="w-4 h-4 bg-slate-900 text-white flex items-center justify-center rounded-[2px]">
                      <Phone className="w-2.5 h-2.5" />
                    </span>
                  </div>
                )}
                {pInfo.email && (
                  <div className="flex items-center justify-end gap-2">
                    <span>{pInfo.email}</span>
                    <span className="w-4 h-4 bg-slate-900 text-white flex items-center justify-center rounded-[2px]">
                      <Mail className="w-2.5 h-2.5" />
                    </span>
                  </div>
                )}
                {pInfo.location && (
                  <div className="flex items-center justify-end gap-2">
                    <span>{pInfo.location}</span>
                    <span className="w-4 h-4 bg-slate-900 text-white flex items-center justify-center rounded-[2px]">
                      <MapPin className="w-2.5 h-2.5" />
                    </span>
                  </div>
                )}
                {whatsappValue && (
                  <div className="flex items-center justify-end gap-2">
                    <span>{whatsappValue}</span>
                    <span className="w-4 h-4 bg-slate-900 text-white flex items-center justify-center rounded-[2px]">
                      <WhatsAppLogoIcon className="w-2.5 h-2.5" />
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Two-Column Body Divided by Vertical Rule */}
            <div className="grid grid-cols-12 pt-6">
              {/* Left 32% Column */}
              <div className="col-span-4 pr-5 border-r border-slate-300 space-y-6">
                {workplaceTools.length > 0 && (
                  <div data-cv-section="Workplace Tools">
                    <h3 className="text-xs font-extrabold uppercase tracking-widest text-slate-900 pb-1 border-b border-slate-300 inline-block mb-3">
                      Workplace Tools
                    </h3>
                    <ul className="space-y-1.5 text-[11px] text-slate-700">
                      {workplaceTools.map((t, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <span>•</span>
                          <span>{t}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {skillsList.length > 0 && (
                  <div data-cv-section="Skills">
                    <h3 className="text-xs font-extrabold uppercase tracking-widest text-slate-900 pb-1 border-b border-slate-300 inline-block mb-3">
                      Skills
                    </h3>
                    <div className="space-y-1 text-[11px] text-slate-700">
                      {skillsList.map((sk, idx) => (
                        <p key={idx}>• {sk}</p>
                      ))}
                    </div>
                  </div>
                )}

                {licensesList.length > 0 && (
                  <div data-cv-section="Licenses">
                    <h3 className="text-xs font-extrabold uppercase tracking-widest text-slate-900 pb-1 border-b border-slate-300 inline-block mb-3">
                      Licenses
                    </h3>
                    <div className="space-y-1 text-[11px] text-slate-700">
                      {licensesList.map((lic, idx) => (
                        <p key={idx}>• {lic}</p>
                      ))}
                    </div>
                  </div>
                )}

                {languages.length > 0 && (
                  <div data-cv-section="Languages">
                    <h3 className="text-xs font-extrabold uppercase tracking-widest text-slate-900 pb-1 border-b border-slate-300 inline-block mb-3">
                      Languages
                    </h3>
                    <div className="space-y-1.5 text-[11px] text-slate-700">
                      {languages.map((l: any, idx: number) => (
                        <p key={idx}>
                          <strong className="uppercase">{typeof l === 'string' ? l : l.language}</strong>
                          {typeof l !== 'string' && l.proficiency ? ` – ${l.proficiency}` : ''}
                        </p>
                      ))}
                    </div>
                  </div>
                )}

                {(hasPersonalNameFields || pInfo.idNumber || pInfo.maritalStatus) && (
                  <div data-cv-section="Personal Details">
                    <h3 className="text-xs font-extrabold uppercase tracking-widest text-slate-900 pb-1 border-b border-slate-300 inline-block mb-3">
                      Personal Details
                    </h3>
                    <div className="space-y-1 text-[11px] text-slate-700">
                      {renderPersonalNameLines()}
                      {pInfo.idNumber && <p>ID: {pInfo.idNumber}</p>}
                      {pInfo.maritalStatus && <p>Marital Status: {pInfo.maritalStatus}</p>}
                    </div>
                  </div>
                )}

                {refs.length > 0 && (
                  <div data-cv-section="References">
                    <h3 className="text-xs font-extrabold uppercase tracking-widest text-slate-900 pb-1 border-b border-slate-300 inline-block mb-3">
                      References
                    </h3>
                    <div className="space-y-2 text-[11px] text-slate-700">
                      {refs.map((r, idx) => (
                        <div key={r.id || idx} className="space-y-0.5">
                          <p className="font-bold text-slate-900 uppercase">{r.name}</p>
                          <p className="text-[10px] text-slate-600">
                            {r.relationship}{r.companyOrAffiliation ? ` · ${r.companyOrAffiliation}` : ''}
                          </p>
                          {r.phoneOrEmail && (
                            <p className="text-[10px] text-slate-700">{r.phoneOrEmail}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Right 68% Column */}
              <div className="col-span-8 pl-7 space-y-6">
                {resume.summary && (
                  <div data-cv-section="Profile">
                    <h2 className="text-xs font-extrabold uppercase tracking-widest text-slate-900 pb-1 border-b border-slate-300 inline-block mb-2.5">
                      Profile
                    </h2>
                    <p className="text-[11.5px] text-slate-700 leading-relaxed">{resume.summary}</p>
                  </div>
                )}

                {exps.length > 0 && (
                  <div data-cv-section="Professional Experience">
                    <h2 className="text-xs font-extrabold uppercase tracking-widest text-slate-900 pb-1 border-b border-slate-300 inline-block mb-3.5">
                      Professional Experience
                    </h2>
                    <div className="space-y-4">
                      {exps.map((exp, expIdx) => {
                        const expRef = formatExpReference(exp);
                        return (
                          <div key={exp.id || expIdx}>
                            <h3 className="text-xs font-bold uppercase text-slate-900">{exp.role}</h3>
                            {expRef && (
                              <p className="text-[10.5px] font-medium text-slate-500">
                                Reference: {expRef}
                              </p>
                            )}
                            <p className="text-[11px] font-bold text-slate-800 mb-1.5">
                              {[
                                `${exp.company || ''}${exp.location ? ` (${exp.location})` : ''}`.trim(),
                                formatExpDateRange(exp),
                              ]
                                .filter(Boolean)
                                .join(' – ')}
                            </p>
                            <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-slate-700">
                              {(exp.highlights || []).map((b, bIdx) => (
                                <li key={bIdx}>• {b}</li>
                              ))}
                            </ul>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {edus.length > 0 && (
                  <div data-cv-section="Education">
                    <h2 className="text-xs font-extrabold uppercase tracking-widest text-slate-900 pb-1 border-b border-slate-300 inline-block mb-3">
                      Education
                    </h2>
                    <div className="grid grid-cols-2 gap-4 text-[11px]">
                      {edus.map((edu, idx) => {
                        const eduFieldText = formatEduField(edu);
                        const eduTitleText = formatEduTitle(edu);
                        const eduGradText = formatEduGraduation(edu);
                        return (
                          <div key={idx}>
                            <p className="font-bold uppercase text-slate-900">{eduTitleText}</p>
                            <p className="font-semibold text-slate-700">
                              {edu.institution} {eduGradText ? `(${eduGradText})` : ''}
                            </p>
                            {eduFieldText && <p className="text-slate-600">{eduFieldText}</p>}
                            {(edu.honors || edu.gpa) && (
                              <p className="text-slate-500 text-[10px]">{edu.honors || edu.gpa}</p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {certs.length > 0 && (
                  <div data-cv-section="Certifications">
                    <h2 className="text-xs font-extrabold uppercase tracking-widest text-slate-900 pb-1 border-b border-slate-300 inline-block mb-3">
                      Certifications
                    </h2>
                    <ul className="space-y-1 text-[11px] text-slate-700">
                      {certs.map((c, idx) => (
                        <li key={idx}>• {c}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {profRegistrations.length > 0 && (
                  <div data-cv-section="Professional Registrations">
                    <h2 className="text-xs font-extrabold uppercase tracking-widest text-slate-900 pb-1 border-b border-slate-300 inline-block mb-3">
                      Professional Registrations
                    </h2>
                    <ul className="space-y-1 text-[11px] text-slate-700">
                      {profRegistrations.map((reg, idx) => (
                        <li key={idx}>• {reg}</li>
                      ))}
                    </ul>
                  </div>
                )}


              </div>
            </div>
          </div>
        )}

        {/* 8. BLUE RIBBON (IMG_7359) */}
        {template === 'blue-ribbon' && (
          <div className="grid grid-cols-12 min-h-[1123px] font-sans bg-white text-slate-900">
            {/* Left Sidebar with Blue Top/Middle/Bottom Ribbons */}
            <div className="col-span-4 flex flex-col">
              <div className="h-2 bg-[#0886c9]" />

              {/* Solid Bright Blue Identity Banner */}
              <div className="bg-[#0886c9] px-5 py-3.5 text-white">
                <h1 className="text-2xl font-black uppercase tracking-wide leading-tight">
                  <span className="text-slate-950">{firstNamePart} </span>
                  <span className="text-white">{surnamePart}</span>
                </h1>
                {pInfo.title && (
                  <p className="text-xs text-sky-100 mt-1 flex items-center gap-2">
                    <span>{pInfo.title}</span>
                    <span className="h-px bg-white/70 flex-1" />
                  </p>
                )}
              </div>

              {/* Grey Lower Sidebar */}
              <div className="bg-[#e5e6e7] px-5 py-5 space-y-5 flex-1">
                {workplaceTools.length > 0 && (
                  <div data-cv-section="Workplace Tools">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-900 border-b border-slate-700 inline-block pb-0.5 mb-3">
                      Workplace Tools
                    </h3>
                    <div className="space-y-2.5">
                      {workplaceTools.map((tool, idx) => {
                        const pct = getSkillPercent(idx, tool);
                        return (
                          <div key={idx} className="text-[11px]">
                            <div className="font-medium text-slate-800 mb-1">{tool}</div>
                            <div className="flex items-center gap-2">
                              <div className="flex-1 h-1 bg-white">
                                <div className="h-full bg-slate-900" style={{ width: `${pct}%` }} />
                              </div>
                              <span className="text-[10px] font-bold text-slate-800 tabular-nums">{pct}%</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {skillsList.length > 0 && (
                  <div data-cv-section="Skills">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-900 border-b border-slate-700 inline-block pb-0.5 mb-2.5">
                      Skills
                    </h3>
                    <ul className="space-y-1 text-[11px] text-slate-800 font-medium">
                      {skillsList.map((sk, idx) => (
                        <li key={idx}>• {sk}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {licensesList.length > 0 && (
                  <div data-cv-section="Licenses">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-900 border-b border-slate-700 inline-block pb-0.5 mb-2.5">
                      Licenses
                    </h3>
                    <ul className="space-y-1 text-[11px] text-slate-800 font-medium">
                      {licensesList.map((lic, idx) => (
                        <li key={idx}>• {lic}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div data-cv-section="Contacts">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-900 border-b border-slate-700 inline-block pb-0.5 mb-3">
                    Contacts
                  </h3>
                  <div className="space-y-2.5 text-[11px] text-slate-800">
                    {pInfo.phone && (
                      <div className="flex items-center gap-2.5 pb-2 border-b border-slate-400/60">
                        <span className="w-5 h-5 rounded-full bg-slate-900 text-white flex items-center justify-center shrink-0">
                          <Phone className="w-2.5 h-2.5" />
                        </span>
                        <span>{pInfo.phone}</span>
                      </div>
                    )}
                    {pInfo.email && (
                      <div className="flex items-center gap-2.5 pb-2 border-b border-slate-400/60">
                        <span className="w-5 h-5 rounded-full bg-slate-900 text-white flex items-center justify-center shrink-0">
                          <Mail className="w-2.5 h-2.5" />
                        </span>
                        <span className="break-all">{pInfo.email}</span>
                      </div>
                    )}
                    {pInfo.location && (
                      <div className="flex items-center gap-2.5 pb-2 border-b border-slate-400/60">
                        <span className="w-5 h-5 rounded-full bg-slate-900 text-white flex items-center justify-center shrink-0">
                          <MapPin className="w-2.5 h-2.5" />
                        </span>
                        <span>{pInfo.location}</span>
                      </div>
                    )}
                    {whatsappValue && (
                      <div className="flex items-center gap-2.5 pb-2 border-b border-slate-400/60">
                        <span className="w-5 h-5 rounded-full bg-slate-900 text-white flex items-center justify-center shrink-0">
                          <WhatsAppLogoIcon className="w-2.5 h-2.5" />
                        </span>
                        <span>{whatsappValue}</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {isThumbnail && <div className="h-3 bg-[#0886c9]" />}
            </div>

            {/* Right White Main Column */}
            <div className="col-span-8 px-7 py-6 space-y-5 bg-white">
              {resume.summary && (
                <div data-cv-section="Profile" className="pb-4 border-b border-slate-300">
                  <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-900 inline-block pb-1 border-b-2 border-[#0886c9] mb-2.5">
                    Profile
                  </h2>
                  <p className="text-[11.5px] text-slate-700 leading-relaxed">{resume.summary}</p>
                </div>
              )}

              {(hasPersonalNameFields || pInfo.idNumber || pInfo.maritalStatus) && (
                <div data-cv-section="Personal Details" className="pb-4 border-b border-slate-300">
                  <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-900 inline-block pb-1 border-b-2 border-[#0886c9] mb-3">
                    Personal Details
                  </h2>
                  <div className="grid grid-cols-2 gap-3 text-[11px]">
                    {hasPersonalNameFields && (
                      <div className="col-span-2 space-y-0.5 text-slate-700">
                        {rawFirstName && (
                          <p>
                            <span className="font-bold text-slate-900">First Name:</span> {rawFirstName}
                          </p>
                        )}
                        {middleNamesText && (
                          <p>
                            <span className="font-bold text-slate-900">Middle Name:</span> {middleNamesText}
                          </p>
                        )}
                        {maidenNameText && (
                          <p>
                            <span className="font-bold text-slate-900">Maiden Name:</span> {maidenNameText}
                          </p>
                        )}
                        {personalSurnameText && (
                          <p>
                            <span className="font-bold text-slate-900">Surname:</span> {personalSurnameText}
                          </p>
                        )}
                      </div>
                    )}
                    {pInfo.idNumber && (
                      <div>
                        <p className="font-bold text-slate-900">ID Number</p>
                        <p className="text-slate-600">{pInfo.idNumber}</p>
                      </div>
                    )}
                    {pInfo.maritalStatus && (
                      <div>
                        <p className="font-bold text-slate-900">Marital Status</p>
                        <p className="text-slate-600">{pInfo.maritalStatus}</p>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {exps.length > 0 && (
                <div data-cv-section="Work Experience" className="pb-4 border-b border-slate-300">
                  <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-900 inline-block pb-1 border-b-2 border-[#0886c9] mb-3.5">
                    Work Experience
                  </h2>
                  <div className="relative space-y-4">
                    {exps.map((exp, expIdx) => {
                      const expRef = formatExpReference(exp);
                      return (
                        <div key={exp.id || expIdx} className="grid grid-cols-12 gap-3 text-[11px] relative">
                          <div className="col-span-4 flex items-start gap-2">
                            <span className="w-3 h-3 rounded-full border-2 border-slate-500 flex items-center justify-center shrink-0 mt-0.5 bg-white">
                              <span className="w-1 h-1 rounded-full bg-slate-700" />
                            </span>
                            <div>
                              <span className="font-bold text-slate-900 leading-snug block">{exp.role}</span>
                              {expRef && (
                                <span className="text-[10px] font-medium text-slate-500 block mt-0.5">
                                  Ref: {expRef}
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="col-span-8">
                            <div className="flex justify-between items-baseline mb-1">
                              <span className="font-bold text-slate-800">
                                {exp.company}{exp.location ? ` · ${exp.location}` : ''}
                              </span>
                              {formatExpDateRange(exp) && (
                                <span className="text-[10px] font-mono text-slate-500">
                                  {formatExpDateRange(exp)}
                                </span>
                              )}
                            </div>
                            <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-slate-600">
                              {(exp.highlights || []).map((b, bIdx) => (
                                <li key={bIdx}>• {b}</li>
                              ))}
                            </ul>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {edus.length > 0 && (
                <div data-cv-section="Education" className="pb-4 border-b border-slate-300">
                  <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-900 inline-block pb-1 border-b-2 border-[#0886c9] mb-3">
                    Education
                  </h2>
                  <div className="space-y-3">
                    {edus.map((edu, idx) => {
                      const eduFieldText = formatEduField(edu);
                      const eduTitleText = formatEduTitle(edu);
                      const eduGradText = formatEduGraduation(edu);
                      return (
                        <div key={idx} className="grid grid-cols-12 gap-3 text-[11px]">
                          <div className="col-span-4 flex items-start gap-2">
                            <span className="w-3 h-3 rounded-full border-2 border-slate-500 flex items-center justify-center shrink-0 mt-0.5 bg-white">
                              <span className="w-1 h-1 rounded-full bg-slate-700" />
                            </span>
                            <span className="font-bold text-slate-900">{edu.institution}</span>
                          </div>
                          <div className="col-span-8 flex justify-between items-baseline gap-2">
                            <div>
                              <span className="font-semibold text-slate-700 block">
                                {eduTitleText} {eduFieldText ? `• ${eduFieldText}` : ''}
                              </span>
                              {(edu.honors || edu.gpa) && (
                                <span className="text-[10px] text-slate-500">{edu.honors || edu.gpa}</span>
                              )}
                            </div>
                            <span className="text-[10px] font-mono text-slate-500 shrink-0">{eduGradText}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {certs.length > 0 && (
                <div data-cv-section="Certifications" className="pb-4 border-b border-slate-300">
                  <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-900 inline-block pb-1 border-b-2 border-[#0886c9] mb-2.5">
                    Certifications
                  </h2>
                  <ul className="space-y-1 text-[11px] text-slate-700">
                    {certs.map((c, idx) => (
                      <li key={idx}>• {c}</li>
                    ))}
                  </ul>
                </div>
              )}

              {profRegistrations.length > 0 && (
                <div data-cv-section="Professional Registrations" className="pb-4 border-b border-slate-300">
                  <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-900 inline-block pb-1 border-b-2 border-[#0886c9] mb-2.5">
                    Professional Registrations
                  </h2>
                  <ul className="space-y-1 text-[11px] text-slate-700">
                    {profRegistrations.map((reg, idx) => (
                      <li key={idx}>• {reg}</li>
                    ))}
                  </ul>
                </div>
              )}

              {languages.length > 0 && (
                <div data-cv-section="Languages" className="pb-4 border-b border-slate-300">
                  <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-900 inline-block pb-1 border-b-2 border-[#0886c9] mb-2">
                    Languages
                  </h2>
                  <p className="text-[11px] text-slate-700">
                    {languages
                      .map((l: any) => (typeof l === 'string' ? l : `${l.language}${l.proficiency ? ` (${l.proficiency})` : ''}`))
                      .join(' · ')}
                  </p>
                </div>
              )}

              {refs.length > 0 && (
                <div data-cv-section="References" className="pb-2">
                  <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-900 inline-block pb-1 border-b-2 border-[#0886c9] mb-2.5">
                    Personal References
                  </h2>
                  <div className="space-y-2.5 text-[11px] text-slate-700">
                    {refs.map((r, idx) => (
                      <div key={r.id || idx} className="space-y-0.5">
                        {r.name && <p className="font-bold text-slate-900 uppercase">{r.name}</p>}
                        {(r.relationship || r.companyOrAffiliation) && (
                          <p className="text-[10px] text-slate-600">
                            {r.relationship}{r.companyOrAffiliation ? `${r.relationship ? ' · ' : ''}${r.companyOrAffiliation}` : ''}
                          </p>
                        )}
                        {r.phoneOrEmail && (
                          <p className="text-[10px] text-slate-700">{r.phoneOrEmail}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

            </div>
          </div>
        )}

        {/* 9. NORDIC FRAMED (IMG_7360) */}
        {template === 'nordic-framed' && (
          <div className="min-h-[1123px] font-sans bg-[#f5f6f4] text-[#3d413a] flex flex-col justify-between">
            <div className="px-8 pt-7 pb-6 space-y-6 flex-1">
              {/* Top Row: Outlined Rectangular Box Header */}
              <div className="flex items-stretch gap-6">
                <div className="flex-1 border-[1.5px] border-[#454942] px-6 py-6 flex flex-col items-center justify-center text-center">
                  <h1 className="text-3xl uppercase tracking-[0.14em] leading-tight">
                    <span className="font-bold text-[#3a3e37]">{firstNamePart} </span>
                    <span className="font-light text-[#4e534a]">{surnamePart}</span>
                  </h1>
                  {pInfo.title && (
                    <p className="text-xs uppercase tracking-[0.18em] text-[#5c6158] mt-2">
                      {pInfo.title}
                    </p>
                  )}
                </div>
              </div>

              {/* Lower Two-Column Body */}
              <div className="grid grid-cols-12 gap-7">
                {/* Left Column */}
                <div className="col-span-4 space-y-5">
                  {/* Sage-Green Vertical Strip Contact Block */}
                  <div data-cv-section="Contact" className="flex items-stretch gap-3">
                    <div className="w-7 bg-[#9bc472] rounded-xs py-2.5 flex flex-col items-center justify-around shrink-0">
                      <span className="w-4 h-4 rounded-full bg-[#3a3e37] text-[#9bc472] flex items-center justify-center">
                        <Phone className="w-2.5 h-2.5" />
                      </span>
                      <span className="w-4 h-4 rounded-full bg-[#3a3e37] text-[#9bc472] flex items-center justify-center">
                        <Mail className="w-2.5 h-2.5" />
                      </span>
                      <span className="w-4 h-4 rounded-full bg-[#3a3e37] text-[#9bc472] flex items-center justify-center">
                        <MapPin className="w-2.5 h-2.5" />
                      </span>
                    </div>

                    <div className="space-y-2.5 text-[11px] py-0.5">
                      {pInfo.phone && (
                        <div>
                          <p className="font-bold uppercase text-[10px] tracking-wider">Phone</p>
                          <p className="text-[#4c5148]">{pInfo.phone}</p>
                        </div>
                      )}
                      {pInfo.email && (
                        <div>
                          <p className="font-bold uppercase text-[10px] tracking-wider">Email</p>
                          <p className="text-[#4c5148] break-all">{pInfo.email}</p>
                        </div>
                      )}
                      {pInfo.location && (
                        <div>
                          <p className="font-bold uppercase text-[10px] tracking-wider">Address</p>
                          <p className="text-[#4c5148]">{pInfo.location}</p>
                        </div>
                      )}
                      {whatsappValue && (
                        <div className="flex items-center gap-1.5 text-[#4c5148]">
                          <WhatsAppLogoIcon className="w-3.5 h-3.5 text-[#4c5148] shrink-0" />
                          <span>{whatsappValue}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {(hasPersonalNameFields || pInfo.idNumber || pInfo.maritalStatus) && (
                    <div data-cv-section="Personal Details" className="border-t border-[#5a5e56]/40 pt-3.5">
                      <h3 className="text-xs font-extrabold uppercase tracking-wider mb-2">
                        Personal Details
                      </h3>
                      <div className="text-[10.5px] text-[#4c5148] space-y-0.5">
                        {renderPersonalNameLines()}
                        {pInfo.idNumber && <p>ID: {pInfo.idNumber}</p>}
                        {pInfo.maritalStatus && <p>Marital Status: {pInfo.maritalStatus}</p>}
                      </div>
                    </div>
                  )}

                  {/* Skills */}
                  {skillsList.length > 0 && (
                    <div data-cv-section="Skills" className="border-t border-[#5a5e56]/40 pt-4">
                      <h3 className="text-xs font-extrabold uppercase tracking-wider mb-2.5">
                        Skills
                      </h3>
                      <ul className="space-y-1 text-[11px] text-[#4c5148]">
                        {skillsList.map((sk, idx) => (
                          <li key={idx}>• {sk}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {certs.length > 0 && (
                    <div data-cv-section="Certifications" className="border-t border-[#5a5e56]/40 pt-4">
                      <h3 className="text-xs font-extrabold uppercase tracking-wider mb-2.5">
                        Certifications
                      </h3>
                      <ul className="space-y-1 text-[11px] text-[#4c5148]">
                        {certs.map((c, idx) => (
                          <li key={idx}>• {c}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {refs.length > 0 && (
                    <div data-cv-section="References" className="border-t border-[#5a5e56]/40 pt-4">
                      <h3 className="text-xs font-extrabold uppercase tracking-wider mb-2.5">
                        References
                      </h3>
                      <div className="space-y-2 text-[11px] text-[#4c5148]">
                        {refs.map((r, idx) => (
                          <div key={r.id || idx} className="space-y-0.5">
                            <p className="font-bold text-slate-900 uppercase">{r.name}</p>
                            <p className="text-[10px] text-[#5c6158]">
                              {r.relationship}{r.companyOrAffiliation ? ` · ${r.companyOrAffiliation}` : ''}
                            </p>
                            {r.phoneOrEmail && (
                              <p className="text-[10px] text-[#4c5148]">{r.phoneOrEmail}</p>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {licensesList.length > 0 && (
                    <div data-cv-section="Licenses" className="border-t border-[#5a5e56]/40 pt-4">
                      <h3 className="text-xs font-extrabold uppercase tracking-wider mb-2.5">
                        Licenses
                      </h3>
                      <ul className="space-y-1 text-[11px] text-[#4c5148]">
                        {licensesList.map((lic, idx) => (
                          <li key={idx}>• {lic}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {profRegistrations.length > 0 && (
                    <div data-cv-section="Professional Registrations" className="border-t border-[#5a5e56]/40 pt-4">
                      <h3 className="text-xs font-extrabold uppercase tracking-wider mb-2.5">
                        Professional Registrations
                      </h3>
                      <ul className="space-y-1 text-[11px] text-[#4c5148]">
                        {profRegistrations.map((reg, idx) => (
                          <li key={idx}>• {reg}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {languages.length > 0 && (
                    <div data-cv-section="Languages" className="border-t border-[#5a5e56]/40 pt-4">
                      <h3 className="text-xs font-extrabold uppercase tracking-wider mb-2">
                        Languages
                      </h3>
                      <p className="text-[11px] text-[#4c5148]">
                        {languages
                          .map((l: any) => (typeof l === 'string' ? l : `${l.language}${l.proficiency ? ` (${l.proficiency})` : ''}`))
                          .join(' · ')}
                      </p>
                    </div>
                  )}
                </div>

                {/* Right Main Column */}
                <div className="col-span-8 space-y-6">
                  {resume.summary && (
                    <div data-cv-section="Summary">
                      <h2 className="text-xs font-extrabold uppercase tracking-wider pb-1.5 border-b border-[#5a5e56] mb-3">
                        Summary
                      </h2>
                      <p className="text-[11.5px] leading-relaxed text-[#474b44]">{resume.summary}</p>
                    </div>
                  )}

                  {exps.length > 0 && (
                    <div data-cv-section="Work Experience">
                      <h2 className="text-xs font-extrabold uppercase tracking-wider pb-1.5 border-b border-[#5a5e56] mb-3.5">
                        Work Experience
                      </h2>
                      <div className="space-y-4">
                        {exps.map((exp, expIdx) => {
                          const expRef = formatExpReference(exp);
                          return (
                            <div key={exp.id || expIdx}>
                              <div className="flex justify-between items-baseline">
                                <h3 className="text-xs font-bold uppercase text-[#3a3e37]">{exp.role}</h3>
                                {formatExpDateRange(exp) && (
                                  <span className="text-[11px] text-[#5c6158]">
                                    ({formatExpDateRange(exp)})
                                  </span>
                                )}
                              </div>
                              {expRef && (
                                <p className="text-[10.5px] font-medium text-[#5c6158]">
                                  Reference: {expRef}
                                </p>
                              )}
                              <p className="text-[11px] uppercase tracking-wider text-[#5c6158] mb-1.5">
                                {exp.company}
                                {exp.location ? ` / ${exp.location}` : ''}
                              </p>
                              <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-[#474b44]">
                                {(exp.highlights || []).map((b, bIdx) => (
                                  <li key={bIdx}>• {b}</li>
                                ))}
                              </ul>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {edus.length > 0 && (
                    <div data-cv-section="Education">
                      <h2 className="text-xs font-extrabold uppercase tracking-wider pb-1.5 border-b border-[#5a5e56] mb-3">
                        Education
                      </h2>
                      <div className="grid grid-cols-2 gap-4 text-[11px]">
                        {edus.map((edu, idx) => {
                          const eduFieldText = formatEduField(edu);
                          const eduTitleText = formatEduTitle(edu);
                          const eduGradText = formatEduGraduation(edu);
                          return (
                            <div key={idx} className="space-y-0.5">
                              <div className="flex justify-between font-bold gap-2 text-[#3a3e37]">
                                <span>{eduTitleText}</span>
                                {eduGradText && (
                                  <span className="font-normal text-[#5c6158] shrink-0">
                                    ({eduGradText})
                                  </span>
                                )}
                              </div>
                              <p className="text-[#5c6158]">{edu.institution}</p>
                              {eduFieldText && <p className="text-[10.5px] text-[#5c6158]">{eduFieldText}</p>}
                              {(edu.honors || edu.gpa) && (
                                <p className="text-[10px] text-[#5c6158]">{edu.honors || edu.gpa}</p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {workplaceTools.length > 0 && (
                    <div data-cv-section="Workplace Tools">
                      <h2 className="text-xs font-extrabold uppercase tracking-wider pb-1.5 border-b border-[#5a5e56] mb-3">
                        Workplace Tools
                      </h2>
                      <div className="grid grid-cols-2 gap-x-6 gap-y-2.5">
                        {workplaceTools.map((tool, idx) => (
                          <div key={idx} className="grid grid-cols-12 items-center gap-2 text-[11px]">
                            <span className="col-span-6 truncate font-medium text-[#3a3e37]">{tool}</span>
                            <div className="col-span-6 h-1.5 bg-[#d7dad4]">
                              <div className="h-full bg-[#5a5e56]" style={{ width: `${getSkillPercent(idx, tool)}%` }} />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Bottom Sage-Green Bar (thumbnail only; paged view uses CvPageFooterOverlay at page bottom) */}
            {isThumbnail && <div className="h-4 w-full bg-[#9bc472]" />}
          </div>
        )}
      </>
    );
  };

  const visibleAttachments = attachmentsUnlocked ? attachments : [];
  const totalPreviewPages = pageCount + (attachmentsUnlocked ? Math.max(attachmentPageCount, visibleAttachments.length) : 0);
  const totalPagedHeight = Math.max(
    A4_PAGE_HEIGHT_PX,
    pageSlices[pageSlices.length - 1]?.endY || A4_PAGE_HEIGHT_PX
  );

  const renderSlicedPageInner = (slice: CvPageSlice, allowSelectText = false) => {
    return (
      <div className="relative w-full h-full flex flex-col bg-white text-slate-900 overflow-hidden">
        <CvPageBackdrop template={template} isContinuation={slice.showContinuationHeader} />

        {slice.showContinuationHeader && (
          <CvContinuationHeader template={template} resume={resume} />
        )}

        {slice.showContinuationHeader && slice.continuedSections.length > 0 && (
          <CvContinuedSectionsRow
            template={template}
            continuedSections={slice.continuedSections}
          />
        )}

        <div
          className="relative z-10 w-full overflow-hidden shrink-0"
          style={{
            marginTop: slice.showContinuationHeader ? `${PAGE_TOP_CONTENT_GAP_PX}px` : undefined,
            height: `${slice.contentHeight}px`,
          }}
        >
          <div
            className={`w-[794px] flex flex-col [&>*]:flex-1 ${allowSelectText ? 'select-text' : ''}`}
            style={{
              position: 'relative',
              top: slice.startY > 0 ? `-${slice.startY}px` : undefined,
              minHeight: `${totalPagedHeight}px`,
            }}
          >
            {renderTemplateContent()}
          </div>
        </div>

        <CvPageFooterOverlay template={template} />
      </div>
    );
  };

  // Isolated A4 print portal rendered directly outside #root with invisible page bounds so printing exports ONLY the CV pages
  const isolatedPrintPortal = printPortalEl
    ? createPortal(
        <div className="print-resume-pages-container">
          {pageSlices.map((slice) => (
            <div
              key={slice.pageIndex}
              data-cv-page-bounds={String(slice.pageIndex + 1)}
              data-cv-start-x="0"
              data-cv-end-x={String(A4_PAGE_WIDTH_PX)}
              data-cv-start-y={String(slice.startY)}
              data-cv-end-y={String(slice.endY)}
              className="print-a4-page"
            >
              <div className="print-a4-page-canvas">
                {renderSlicedPageInner(slice, false)}
              </div>
              {!hideWatermark ? (
                <div className="print-watermark">
                  Drafted with spana.co.za{totalPreviewPages > 1 ? ` | Page ${slice.pageIndex + 1} of ${totalPreviewPages}` : ''}
                </div>
              ) : totalPreviewPages > 1 ? (
                <div className="print-watermark">Page {slice.pageIndex + 1} of {totalPreviewPages}</div>
              ) : null}
            </div>
          ))}
          {visibleAttachments.map((att, attIdx) => {
            const isPdf = att.mimeType === 'application/pdf' || att.fileName.toLowerCase().endsWith('.pdf');
            const badge = att.category === 'id' ? 'SA ID COPY' : 'CERTIFICATE / RECORD';
            const displayPageNum = pageCount + attIdx + 1;
            return (
              <div
                key={`print-att-${att.id}`}
                data-cv-page-bounds={String(displayPageNum)}
                data-cv-start-x="0"
                data-cv-end-x={String(A4_PAGE_WIDTH_PX)}
                data-cv-start-y="0"
                data-cv-end-y={String(A4_PAGE_HEIGHT_PX)}
                className="print-a4-page"
              >
                <div className="print-a4-page-canvas bg-white text-slate-900 p-10 flex flex-col">
                  <div className="flex items-center justify-between border-b border-slate-200 pb-3 mb-4 shrink-0">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
                      {badge}: {(att.title || att.fileName).slice(0, 64)}
                    </span>
                    <span className="text-[10px] text-slate-400">Attached via spana.co.za</span>
                  </div>
                  <div className="flex-1 min-h-0 flex items-center justify-center overflow-hidden">
                    {isPdf ? (
                      <iframe
                        src={`${att.dataUrl}#toolbar=0&navpanes=0&scrollbar=0`}
                        title={att.title || att.fileName}
                        className="w-full h-full border-0 bg-white"
                      />
                    ) : (
                      <img
                        src={att.dataUrl}
                        alt={att.title || att.fileName}
                        className="max-w-full max-h-full object-contain"
                      />
                    )}
                  </div>
                </div>
                {totalPreviewPages > 1 && (
                  <div className="print-watermark">Page {displayPageNum} of {totalPreviewPages}</div>
                )}
              </div>
            );
          })}
        </div>,
        printPortalEl
      )
    : null;

  const pdfChromeBlueprint = (
    <div
      id="spana-pdf-chrome-source"
      data-cv-template={template}
      aria-hidden="true"
      className="no-print fixed left-[-9999px] top-0 w-[794px] pointer-events-none opacity-0 select-none"
    >
      <div id="spana-pdf-page-backdrop" className="relative w-[794px] h-[1123px]">
        <CvPageBackdrop template={template} isContinuation />
      </div>
      <div id="spana-pdf-continuation-header" className="w-[794px]">
        <CvContinuationHeader template={template} resume={resume} />
      </div>
      <div id="spana-pdf-footer-overlay" className="relative w-[794px] h-[1123px]">
        <CvPageFooterOverlay template={template} />
      </div>
    </div>
  );

  if (isThumbnail) {
    return (
      <div className="a4-page relative w-[794px] h-[1123px] bg-white text-slate-900 overflow-hidden pointer-events-none select-none">
        {renderTemplateContent()}
      </div>
    );
  }

  if (printOnly) {
    return (
      <>
        <div
          ref={contentRef}
          aria-hidden="true"
          className="no-print fixed left-[-9999px] top-0 w-[794px] pointer-events-none opacity-0 select-none"
        >
          <div
            id="spana-pdf-export-source"
            data-cv-template={template}
            data-cv-name={pInfo.fullName || ''}
            data-cv-title={pInfo.title || ''}
            className="w-[794px] bg-white text-slate-900"
          >
            {renderTemplateContent()}
          </div>
        </div>
        {pdfChromeBlueprint}
        {isolatedPrintPortal}
      </>
    );
  }

  return (
    <div
      data-print-view={isPrintView ? 'true' : undefined}
      className="flex-1 min-h-0 flex flex-col bg-slate-200/70 dark:bg-slate-950/80 overflow-hidden"
    >
      {/* Hidden measurement & clean PDF export container */}
      <div
        ref={contentRef}
        aria-hidden="true"
        className="no-print fixed left-[-9999px] top-0 w-[794px] pointer-events-none opacity-0 select-none"
      >
        <div
          id="spana-pdf-export-source"
          data-cv-template={template}
          data-cv-name={pInfo.fullName || ''}
          data-cv-title={pInfo.title || ''}
          className="w-[794px] bg-white text-slate-900"
        >
          {renderTemplateContent()}
        </div>
      </div>
      {pdfChromeBlueprint}

      {/* Canvas Toolbar or Print View Bar */}
      {isPrintView ? (
        <div className="no-print px-3 sm:px-5 py-1.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 text-xs shadow-2xs">
          <div className="flex items-center gap-2.5 min-w-0">
            {onExitPrintView && (
              <button
                type="button"
                onClick={onExitPrintView}
                className="px-2 sm:px-3 py-1.5 rounded-md bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
              >
                <ArrowLeft className="w-3 h-3" />
                <span>Back</span>
              </button>
            )}
              <div className="flex items-center gap-2 text-slate-800 dark:text-slate-100 font-bold truncate">
              <Printer className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="truncate">Isolated CV Print View</span>
              <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[10.5px] font-semibold text-slate-700 dark:text-slate-200 shrink-0">
                Template: {TEMPLATE_OPTIONS.find((opt) => opt.id === template)?.label || template}
              </span>
              {(pageCount > 1 || attachmentPageCount > 0) && (
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
                  · {pageCount + (attachmentsUnlocked ? attachmentPageCount : 0)} A4 pages
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 flex-wrap justify-end">
            {onOpenAttachmentsModal && (
              <button
                type="button"
                onClick={onOpenAttachmentsModal}
                className={`px-2 sm:px-3 py-1.5 rounded-md border text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                  attachmentCount > 0
                    ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                    : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
                title="Attach SA ID copy & certificates (up to 20 pages on R15, unlimited on R19)"
              >
                <FilePlus2 className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                <span>ID &amp; Certs{attachmentCount > 0 ? ` (${attachmentCount})` : ''}</span>
                {!attachmentsUnlocked && <Lock className="w-3 h-3 opacity-70" />}
              </button>
            )}

            <div className="hidden sm:flex items-center bg-slate-100 dark:bg-slate-800 px-0.5 py-0.5 rounded-md border border-slate-200/60 dark:border-slate-700/60">
              <button
                type="button"
                onClick={() => setZoomLevel((prev) => Math.max(40, prev - 10))}
                className="p-1 hover:bg-white dark:hover:bg-slate-700 rounded text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
                title="Zoom Out"
              >
                <ZoomOut className="w-3 h-3" />
              </button>
              <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300 w-9 text-center text-[11px] font-semibold leading-none select-none">
                {zoomLevel}%
              </span>
              <button
                type="button"
                onClick={() => setZoomLevel((prev) => Math.min(120, prev + 10))}
                className="p-1 hover:bg-white dark:hover:bg-slate-700 rounded text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
                title="Zoom In"
              >
                <ZoomIn className="w-3 h-3" />
              </button>
            </div>

            {onPrintCvPdf && (
              <button
                type="button"
                onClick={onPrintCvPdf}
                disabled={isGeneratingPdf}
                className="px-2 sm:px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-60 text-slate-800 dark:text-slate-100 text-[11px] font-bold flex items-center gap-1 shadow-2xs transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                title="Print only the isolated CV pages (never the web page)"
              >
                <Printer className="w-3 h-3" />
                <span>Print CV</span>
              </button>
            )}

            {onExitPrintView && (
              <button
                type="button"
                onClick={onExitPrintView}
                aria-label="Close print preview"
                title="Close print preview"
                className="p-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer shrink-0 flex items-center justify-center shadow-2xs"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={isGeneratingPdf}
              className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-[11px] font-bold flex items-center gap-1 shadow-sm transition-colors cursor-pointer whitespace-nowrap shrink-0"
              title={hasPdfPass ? 'Download CV as PDF' : 'Download PDF (From R9 · 5 downloads)'}
            >
              {isGeneratingPdf ? (
                <span>Generating PDF...</span>
              ) : hasPdfPass ? (
                <>
                  <Download className="w-3 h-3" />
                  <span>Download PDF</span>
                </>
              ) : (
                <>
                  <Lock className="w-3 h-3" />
                  <span>Download PDF</span>
                  <span className="px-1 py-0.2 rounded bg-emerald-700/90 text-[10px] font-bold">
                    From R9
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      ) : (
        <div
          className={`no-print px-3 py-1.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center ${
            isPreviewTab ? 'justify-end' : 'justify-between'
          } gap-2 text-xs text-slate-600 dark:text-slate-300 shadow-2xs overflow-x-auto no-scrollbar`}
        >
          {!isPreviewTab && (
            <div className="flex items-center gap-1.5 shrink-0">
              {/* Preview / Print View button */}
              <button
                type="button"
                onClick={() => (onOpenPrintView ? onOpenPrintView() : handleDownloadPdf())}
                className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 transition-colors shadow-xs cursor-pointer whitespace-nowrap shrink-0"
                title="Open Print Preview & Download PDF"
              >
                <Printer className="w-3 h-3 shrink-0" />
                <span>Preview</span>
              </button>
            </div>
          )}

          {/* Right: Zoom Controls, Template Selector, Fullscreen */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center bg-slate-100 dark:bg-slate-800 px-0.5 py-0.5 rounded-md border border-slate-200/60 dark:border-slate-700/60 shrink-0">
              <button
                type="button"
                onClick={() => setZoomLevel((prev) => Math.max(30, prev - 10))}
                className="p-1 hover:bg-white dark:hover:bg-slate-700 rounded text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
                title="Zoom Out"
              >
                <ZoomOut className="w-3 h-3" />
              </button>
              <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300 w-6 text-center text-[11px] font-semibold leading-none select-none">
                {zoomLevel}%
              </span>
              <button
                type="button"
                onClick={() => setZoomLevel((prev) => Math.min(130, prev + 10))}
                className="p-1 hover:bg-white dark:hover:bg-slate-700 rounded text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
                title="Zoom In"
              >
                <ZoomIn className="w-3 h-3" />
              </button>
            </div>

            {(onOpenTemplateGallery || onSelectTemplate) && (
              <div className="flex items-center gap-1 shrink-0">
                <span className="hidden sm:inline font-semibold text-slate-700 dark:text-slate-300 text-[11px] leading-none">
                  Template:
                </span>
                <button
                  type="button"
                  id="template-dropdown"
                  onClick={() => onOpenTemplateGallery?.()}
                  title="Open full-view CV template selector"
                  className="flex items-center gap-1 px-2 sm:px-3 py-1.5 text-[11px] font-bold rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-white cursor-pointer transition-colors whitespace-nowrap shrink-0"
                >
                  <Layout className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span>{TEMPLATE_OPTIONS.find((opt) => opt.id === template)?.label || 'Template'}</span>
                </button>
              </div>
            )}

            {onToggleFullscreen && (
              <button
                type="button"
                onClick={onToggleFullscreen}
                title={
                  isFullscreen
                    ? 'Exit Full Screen (Esc)'
                    : isPreviewTab
                    ? 'View Full Screen'
                    : 'Full Screen Preview'
                }
                className="flex items-center gap-1 px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border border-slate-200/80 dark:border-slate-700/80 transition-colors cursor-pointer shadow-2xs shrink-0 whitespace-nowrap"
              >
                {isFullscreen ? (
                  <>
                    <Minimize2 className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />
                    <span className={isPreviewTab ? 'whitespace-nowrap' : 'hidden sm:inline'}>
                      Exit Full Screen
                    </span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3 h-3 text-slate-600 dark:text-slate-300 shrink-0" />
                    <span className={isPreviewTab ? 'whitespace-nowrap' : 'hidden sm:inline'}>
                      {isPreviewTab ? 'View Full Screen' : 'Full Screen'}
                    </span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Scrollable Document Viewport with Centered Separate A4 Page Sheets */}
      <div className={`flex-1 w-full overflow-auto ${isPrintView ? 'p-4 sm:p-8 bg-slate-200/90 dark:bg-slate-900/95' : 'p-3 sm:p-5'}`}>
        <div
          id="resume-document-root"
          className="mx-auto w-fit flex flex-col items-center gap-6 sm:gap-8 pb-8"
        >
          {pageSlices.map((slice) => (
            <div
              key={slice.pageIndex}
              style={{ width: `${scaledWidth}px`, height: `${scaledHeight}px` }}
              className="shrink-0 relative mx-auto transition-all duration-150 ease-out"
            >
              <div
                data-cv-page-bounds={String(slice.pageIndex + 1)}
                data-cv-start-x="0"
                data-cv-end-x={String(A4_PAGE_WIDTH_PX)}
                data-cv-start-y={String(slice.startY)}
                data-cv-end-y={String(slice.endY)}
                style={{
                  transform: `scale(${effectiveScale})`,
                  transformOrigin: 'top left',
                }}
                className={`a4-page relative w-[794px] h-[1123px] max-h-[1123px] bg-white text-slate-900 shadow-2xl rounded-xs overflow-hidden`}
              >
                {renderSlicedPageInner(slice, isPrintView)}

                {/* Watermark branding (unless removed for R15+) and page number ONLY if > 1 page */}
                {(!hideWatermark || totalPreviewPages > 1) && (
                  <div className="absolute bottom-2.5 right-6 flex items-center gap-2 text-[9.5px] text-slate-500/80 font-mono tracking-tight select-none pointer-events-none z-10 bg-white/75 px-1.5 py-0.5 rounded-xs">
                    {!hideWatermark && <span>Drafted with spana.co.za</span>}
                    {totalPreviewPages > 1 && (
                      <span className={`${isPrintView ? '' : 'no-print '}opacity-70`}>
                        {!hideWatermark ? '| ' : ''}Page {slice.pageIndex + 1} of {totalPreviewPages}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))}

          {/* Uploaded Supporting Documents (SA ID & Certificates) rendered in Preview for R15 and R19 plans */}
          {visibleAttachments.map((att, attIdx) => {
            const isPdf = att.mimeType === 'application/pdf' || att.fileName.toLowerCase().endsWith('.pdf');
            const badge = att.category === 'id' ? 'SA ID COPY' : 'CERTIFICATE / RECORD';
            const displayPageNum = pageCount + attIdx + 1;
            return (
              <div
                key={`preview-att-${att.id}`}
                style={{ width: `${scaledWidth}px`, height: `${scaledHeight}px` }}
                className="shrink-0 relative mx-auto transition-all duration-150 ease-out"
              >
                <div
                  data-cv-page-bounds={String(displayPageNum)}
                  data-cv-start-x="0"
                  data-cv-end-x={String(A4_PAGE_WIDTH_PX)}
                  data-cv-start-y="0"
                  data-cv-end-y={String(A4_PAGE_HEIGHT_PX)}
                  style={{
                    transform: `scale(${effectiveScale})`,
                    transformOrigin: 'top left',
                  }}
                  className="a4-page relative w-[794px] h-[1123px] max-h-[1123px] bg-white text-slate-900 shadow-2xl rounded-xs overflow-hidden flex flex-col p-10"
                >
                  <div className="flex items-center justify-between border-b border-slate-200 pb-3 mb-4 shrink-0">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
                      {badge}: {(att.title || att.fileName).slice(0, 64)}
                    </span>
                    <span className="text-[10px] text-slate-400">
                      {isPdf && att.pageCount > 1 ? `${att.pageCount} pages · ` : ''}Attached via spana.co.za
                    </span>
                  </div>
                  <div className="flex-1 min-h-0 flex items-center justify-center overflow-hidden bg-slate-50/40 rounded-xs">
                    {isPdf ? (
                      <iframe
                        src={`${att.dataUrl}#toolbar=0&navpanes=0&scrollbar=0`}
                        title={att.title || att.fileName}
                        className="w-full h-full border-0 bg-white"
                      />
                    ) : (
                      <img
                        src={att.dataUrl}
                        alt={att.title || att.fileName}
                        className="max-w-full max-h-full object-contain"
                      />
                    )}
                  </div>
                  {totalPreviewPages > 1 && (
                    <div className="absolute bottom-2.5 right-6 flex items-center gap-2 text-[9.5px] text-slate-500/80 font-mono tracking-tight select-none pointer-events-none z-10 bg-white/75 px-1.5 py-0.5 rounded-xs">
                      <span className={`${isPrintView ? '' : 'no-print '}opacity-70`}>
                        Page {displayPageNum} of {totalPreviewPages}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Pinned Bottom Action Bar in Preview View: Edit Fields & Add Docs on left, Download PDF on right */}
      {!printOnly && !isThumbnail && !isPrintView && (
        <div className="no-print shrink-0 px-3 sm:px-5 py-1.5 pb-[max(0.375rem,calc(env(safe-area-inset-bottom)*0.5))] bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shadow-sm z-20">
          <div className="flex items-center gap-1.5 min-w-0">
            {onToggleEditFields && (
              <button
                type="button"
                onClick={onToggleEditFields}
                className="px-2 sm:px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                title={isEditFieldsOpen ? 'Hide CV fields' : 'Edit your CV fields'}
              >
                {isEditFieldsOpen ? <ChevronUp className="w-3 h-3" /> : <Pencil className="w-3 h-3" />}
                <span>{isEditFieldsOpen ? 'Hide Fields' : 'Edit Fields'}</span>
              </button>
            )}
            {onOpenAttachmentsModal && (
              <button
                type="button"
                onClick={onOpenAttachmentsModal}
                className="px-2 sm:px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                title="Add ID copy & certificates"
              >
                <Paperclip className="w-3 h-3 text-slate-500 dark:text-slate-400" />
                <span>Add Docs{attachmentCount > 0 ? ` (${attachmentCount})` : ''}</span>
              </button>
            )}
            {onBackToChat && (
              <button
                type="button"
                onClick={onBackToChat}
                className="px-2 sm:px-3 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 shadow-xs transition-colors"
                title="Back to Chat"
              >
                <ArrowLeft className="w-3 h-3" />
                <span>Back to Chat</span>
              </button>
            )}
            <p className="hidden md:block text-[11px] text-slate-500 dark:text-slate-400 font-medium truncate ml-1">
              {hasPdfPass
                ? 'PDF pass active · Ready to download'
                : 'Unlock clean PDF downloads & certificate merging (From R9)'}
            </p>
          </div>
          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={isGeneratingPdf}
            className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-[11px] font-bold flex items-center gap-1 shadow-sm transition-colors cursor-pointer whitespace-nowrap shrink-0"
            title={hasPdfPass ? 'Download CV as PDF' : 'Download PDF (From R9 · 5 downloads)'}
          >
            {isGeneratingPdf ? (
              <span>Generating PDF...</span>
            ) : hasPdfPass ? (
              <>
                <Download className="w-3 h-3" />
                <span>Download PDF</span>
              </>
            ) : (
              <>
                <Lock className="w-3 h-3" />
                <span>Download PDF</span>
                <span className="px-1 py-0.2 rounded bg-emerald-700/90 text-[10px] font-bold">
                  From R9
                </span>
              </>
            )}
          </button>
        </div>
      )}

      {/* Personal Info & ID Details Modal */}
      {!isPrintView && (
        <PersonalInfoModal
          isOpen={isPersonalInfoModalOpen}
          onClose={() => setIsPersonalInfoModalOpen(false)}
          personalInfo={resume.personalInfo}
          onSave={(updated) => onUpdateResume({ ...resume, personalInfo: updated })}
        />
      )}

      {/* Isolated A4 pages portal for clean PDF printing */}
      {isolatedPrintPortal}
    </div>
  );
};
