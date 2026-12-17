import {
  AppDraftState,
  ResumeData,
  TargetJob,
  TemplateId,
  ChatMessage,
  VALID_TEMPLATE_IDS,
  DEFAULT_TEMPLATE_ID,
} from '../types/resume';
import { formatShortDrivingLicense, normalizeWorkExperiencePeriod } from './cvMatchParameters';

export function normalizeTemplateId(value: unknown): TemplateId {
  if (typeof value === 'string' && (VALID_TEMPLATE_IDS as string[]).includes(value)) {
    return value as TemplateId;
  }
  return DEFAULT_TEMPLATE_ID;
}

const COOKIE_META_KEY = 'curriculum_draft_meta';
const COOKIE_CORE_KEY = 'curriculum_draft_core';
const STORAGE_BACKUP_KEY = 'curriculum_draft_full_backup';

export const COOKIE_VISITED_KEY = 'spana_visited_app';
export const COOKIE_NOTICE_ACK_KEY = 'spana_cookie_notice_ack';
export const COOKIE_MIC_ALLOWED_KEY = 'spana_mic_allowed';

function getCookieAttributes(): string {
  if (typeof window !== 'undefined' && window.location?.protocol === 'https:') {
    return 'path=/;SameSite=None;Secure';
  }
  return 'path=/;SameSite=Lax';
}

export function setCookie(name: string, value: string, days: number = 30) {
  if (typeof document === 'undefined') return;
  const expires = new Date();
  expires.setTime(expires.getTime() + days * 24 * 60 * 60 * 1000);
  // Encode URI component to handle special characters safely
  document.cookie = `${name}=${encodeURIComponent(value)};expires=${expires.toUTCString()};${getCookieAttributes()}`;
}

export function getCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const nameEQ = name + '=';
  const ca = document.cookie.split(';');
  for (let i = 0; i < ca.length; i++) {
    let c = ca[i];
    while (c.charAt(0) === ' ') c = c.substring(1, c.length);
    if (c.indexOf(nameEQ) === 0) {
      try {
        return decodeURIComponent(c.substring(nameEQ.length, c.length));
      } catch {
        return c.substring(nameEQ.length, c.length);
      }
    }
  }
  return null;
}

export function deleteCookie(name: string) {
  if (typeof document === 'undefined') return;
  document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;${getCookieAttributes()}`;
  document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/;SameSite=Lax`;
}

export function hasVisitedAppCookie(): boolean {
  if (getCookie(COOKIE_VISITED_KEY) === '1') return true;
  if (getCookie(COOKIE_META_KEY) || getCookie(COOKIE_CORE_KEY)) return true;
  try {
    return (
      localStorage.getItem('spana_onboarding_v1') === '1' ||
      localStorage.getItem('spana_returning_visitor_v1') === '1'
    );
  } catch {
    return false;
  }
}

export function markVisitedAppCookie(): void {
  setCookie(COOKIE_VISITED_KEY, '1', 365);
  try {
    localStorage.setItem('spana_onboarding_v1', '1');
    localStorage.setItem('spana_returning_visitor_v1', '1');
  } catch {
    // ignore storage errors
  }
}

export function hasAcknowledgedCookieNoticeCookie(): boolean {
  if (getCookie(COOKIE_NOTICE_ACK_KEY) === '1') return true;
  try {
    return localStorage.getItem('spana_cookie_notice_ack') === '1';
  } catch {
    return false;
  }
}

export function markCookieNoticeAcknowledgedCookie(): void {
  setCookie(COOKIE_NOTICE_ACK_KEY, '1', 365);
  try {
    localStorage.setItem('spana_cookie_notice_ack', '1');
  } catch {
    // ignore storage errors
  }
}

export function getMicPermissionCookie(): 'granted' | 'denied' | null {
  const cookieVal = getCookie(COOKIE_MIC_ALLOWED_KEY);
  if (cookieVal === 'granted' || cookieVal === 'denied') return cookieVal;
  try {
    const lsVal = localStorage.getItem(COOKIE_MIC_ALLOWED_KEY);
    if (lsVal === 'granted' || lsVal === 'denied') return lsVal;
  } catch {
    // ignore
  }
  return null;
}

export function setMicPermissionCookie(status: 'granted' | 'denied'): void {
  setCookie(COOKIE_MIC_ALLOWED_KEY, status, 365);
  try {
    localStorage.setItem(COOKIE_MIC_ALLOWED_KEY, status);
  } catch {
    // ignore storage errors
  }
}

export function clearMicPermissionCookie(): void {
  deleteCookie(COOKIE_MIC_ALLOWED_KEY);
  try {
    localStorage.removeItem(COOKIE_MIC_ALLOWED_KEY);
  } catch {
    // ignore storage errors
  }
}

export function getCookieExpirationDisplay(): string {
  const metaStr = getCookie(COOKIE_META_KEY);
  if (!metaStr) return 'No active draft cookie';
  try {
    const meta = JSON.parse(metaStr);
    if (meta.savedAt) {
      const savedDate = new Date(meta.savedAt);
      const expiryDate = new Date(savedDate.getTime() + 30 * 24 * 60 * 60 * 1000);
      return `Valid until ${expiryDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`;
    }
  } catch {
    // fallback
  }
  return 'Saved in cookie (30 days)';
}

export function hasActiveAppCookies(): boolean {
  if (typeof document === 'undefined') return false;
  const raw = document.cookie || '';
  if (!raw.trim()) return false;
  return Boolean(
    getCookie(COOKIE_META_KEY) ||
      getCookie(COOKIE_CORE_KEY) ||
      getCookie(COOKIE_VISITED_KEY) ||
      getCookie(COOKIE_MIC_ALLOWED_KEY) ||
      getCookie(COOKIE_NOTICE_ACK_KEY)
  );
}

/**
 * Saves resume progress to browser cookies and localStorage backup
 */
export function saveDraftToCookies(state: AppDraftState): boolean {
  try {
    const nowIso = new Date().toISOString();
    
    // 1. Write metadata cookie
    const metaData = {
      draftId: 'draft_' + Date.now(),
      fullName: state.resume.personalInfo.fullName,
      targetJob: state.targetJob.title,
      template: state.template,
      accentColor: state.accentColor,
      savedAt: nowIso,
    };
    setCookie(COOKIE_META_KEY, JSON.stringify(metaData), 30);

    // 2. Write core resume info cookie (compacted to stay under 4KB cookie limit)
    const coreData = {
      personalInfo: state.resume.personalInfo,
      targetJob: state.targetJob,
      summary: state.resume.summary.slice(0, 300),
      experienceCount: state.resume.experience.length,
      skillsCount: state.resume.skills.technical.length,
      template: normalizeTemplateId(state.template),
      accentColor: state.accentColor,
    };
    setCookie(COOKIE_CORE_KEY, JSON.stringify(coreData), 30);

    // 3. Sync full draft payload to localStorage with the draft timestamp
    const fullPayload = {
      ...state,
      lastSaved: nowIso,
    };
    localStorage.setItem(STORAGE_BACKUP_KEY, JSON.stringify(fullPayload));
    return true;
  } catch (err) {
    console.warn('Failed to save draft to cookies/storage:', err);
    return false;
  }
}

/**
 * Restores draft from cookie metadata and storage
 */
/**
 * Restores draft from cookie metadata and storage
 */
export function loadDraftFromCookies(): AppDraftState | null {
  try {
    const metaStr = getCookie(COOKIE_META_KEY);
    if (!metaStr) return null;

    const sanitizeResume = (raw: any): ResumeData => {
      const pInfo = raw?.personalInfo || {};
      return {
        personalInfo: {
          fullName: typeof pInfo.fullName === 'string' ? pInfo.fullName : '',
          middleNames: typeof pInfo.middleNames === 'string' ? pInfo.middleNames : '',
          maidenName: typeof pInfo.maidenName === 'string' ? pInfo.maidenName : '',
          title: typeof pInfo.title === 'string' ? pInfo.title : '',
          email: typeof pInfo.email === 'string' ? pInfo.email : '',
          phone: typeof pInfo.phone === 'string' ? pInfo.phone : '',
          location:
            typeof pInfo.location === 'string' && pInfo.location.trim()
              ? pInfo.location
              : [pInfo.streetAddress, pInfo.suburb, pInfo.city, pInfo.areaCode]
                  .filter((v: unknown) => typeof v === 'string' && v.trim())
                  .map((v: string) => v.trim())
                  .join(', '),
          streetAddress: typeof pInfo.streetAddress === 'string' ? pInfo.streetAddress : '',
          suburb: typeof pInfo.suburb === 'string' ? pInfo.suburb : '',
          city: typeof pInfo.city === 'string' ? pInfo.city : '',
          areaCode: typeof pInfo.areaCode === 'string' ? pInfo.areaCode : '',
          whatsapp: typeof pInfo.whatsapp === 'string' ? pInfo.whatsapp : (typeof pInfo.github === 'string' ? pInfo.github : ''),
          github: typeof pInfo.github === 'string' ? pInfo.github : '',
          website: typeof pInfo.website === 'string' ? pInfo.website : '',
          idNumber: typeof pInfo.idNumber === 'string' ? pInfo.idNumber : '',
          maritalStatus: typeof pInfo.maritalStatus === 'string' ? pInfo.maritalStatus : '',
          drivingLicense:
            typeof pInfo.drivingLicense === 'string' && pInfo.drivingLicense.trim()
              ? formatShortDrivingLicense(pInfo.drivingLicense)
              : '',
        },
        summary: typeof raw?.summary === 'string' ? raw.summary : '',
        experience: Array.isArray(raw?.experience)
          ? raw.experience.map((exp: any, i: number) => {
              const period = normalizeWorkExperiencePeriod({
                startDate: typeof exp?.startDate === 'string' ? exp.startDate : '',
                endDate: typeof exp?.endDate === 'string' ? exp.endDate : '',
                isCurrent: Boolean(exp?.isCurrent),
              });
              return {
                id: exp?.id || `exp-${i}`,
                company: exp?.company || '',
                role: exp?.role || '',
                location: exp?.location || '',
                reference: exp?.reference || '',
                referenceName: exp?.referenceName || '',
                referencePosition: exp?.referencePosition || '',
                referenceContact: exp?.referenceContact || '',
                startDate: period.startDate,
                endDate: period.endDate,
                isCurrent: period.isCurrent,
                highlights: Array.isArray(exp?.highlights)
                  ? exp.highlights.filter((h: any) => typeof h === 'string' && h.trim())
                  : [],
              };
            })
          : [],
        education: Array.isArray(raw?.education)
          ? raw.education.map((edu: any, i: number) => ({
              id: edu?.id || `edu-${i}`,
              level: edu?.level || 'High School',
              institution: edu?.institution || '',
              degree: edu?.degree || '',
              field: edu?.field || '',
              endorsement: typeof edu?.endorsement === 'string' ? edu.endorsement : '',
              course: typeof edu?.course === 'string' ? edu.course : '',
              tertiaryType: typeof edu?.tertiaryType === 'string' ? edu.tertiaryType : '',
              stream: typeof edu?.stream === 'string' ? edu.stream : '',
              highestLevelObtained:
                typeof edu?.highestLevelObtained === 'string' ? edu.highestLevelObtained : '',
              enrollmentStatus:
                edu?.enrollmentStatus === 'enrolled' || edu?.enrollmentStatus === 'completed'
                  ? edu.enrollmentStatus
                  : undefined,
              ncvFundamentals: Array.isArray(edu?.ncvFundamentals)
                ? edu.ncvFundamentals.map((f: any) => ({
                    subject: String(f?.subject || f?.name || ''),
                    passed: f?.passed !== false,
                  }))
                : undefined,
              major: typeof edu?.major === 'string' ? edu.major : '',
              listModules: typeof edu?.listModules === 'boolean' ? edu.listModules : undefined,
              semesters: Array.isArray(edu?.semesters)
                ? edu.semesters.map((s: any, si: number) => ({
                    id: String(s?.id || `sem-${si}`),
                    label: String(s?.label || `Semester ${si + 1}`),
                    modules: Array.isArray(s?.modules)
                      ? s.modules.filter((m: any) => typeof m === 'string' && m.trim())
                      : [],
                  }))
                : undefined,
              subjectDisplayMode:
                edu?.subjectDisplayMode === 'certificate_attached' ||
                edu?.subjectDisplayMode === 'hide_subjects' ||
                edu?.subjectDisplayMode === 'show_subjects'
                  ? edu.subjectDisplayMode
                  : undefined,
              subjects: Array.isArray(edu?.subjects)
                ? edu.subjects.filter((s: any) => typeof s === 'string' && s.trim())
                : typeof edu?.field === 'string' && edu.field.includes(',')
                ? edu.field.split(',').map((s: string) => s.trim()).filter(Boolean)
                : [],
              graduationDate: edu?.graduationDate || '',
              location: edu?.location || '',
              gpa: edu?.gpa || '',
              honors: edu?.honors || '',
            }))
          : [],
        skills: {
          technical: Array.isArray(raw?.skills?.technical)
            ? raw.skills.technical.filter((s: any) => typeof s === 'string')
            : [],
          tools: Array.isArray(raw?.skills?.tools)
            ? raw.skills.tools.filter((s: any) => typeof s === 'string')
            : [],
          soft: Array.isArray(raw?.skills?.soft)
            ? raw.skills.soft.filter((s: any) => typeof s === 'string')
            : [],
          levels:
            raw?.skills?.levels && typeof raw.skills.levels === 'object'
              ? Object.fromEntries(
                  Object.entries(raw.skills.levels).filter(
                    ([k, v]) => typeof k === 'string' && typeof v === 'number' && Number.isFinite(v)
                  )
                ) as Record<string, number>
              : {},
          years:
            raw?.skills?.years && typeof raw.skills.years === 'object'
              ? Object.fromEntries(
                  Object.entries(raw.skills.years).filter(
                    ([k, v]) => typeof k === 'string' && typeof v === 'number' && Number.isFinite(v) && v >= 0
                  )
                ) as Record<string, number>
              : {},
        },
        aptitudes: Array.isArray(raw?.aptitudes)
          ? raw.aptitudes.filter((s: any) => typeof s === 'string' && s.trim()).map((s: string) => s.trim())
          : Array.isArray(raw?.skills?.soft)
          ? raw.skills.soft.filter((s: any) => typeof s === 'string' && s.trim()).map((s: string) => s.trim())
          : [],
        projects: Array.isArray(raw?.projects)
          ? raw.projects.map((proj: any, i: number) => ({
              id: proj?.id || `proj-${i}`,
              title: proj?.title || '',
              description: proj?.description || '',
              highlights: Array.isArray(proj?.highlights) ? proj.highlights : [],
              link: proj?.link || '',
            }))
          : [],
        ...(() => {
          const explicitRegs = Array.isArray(raw?.professionalRegistrations)
            ? raw.professionalRegistrations.filter((c: any) => typeof c === 'string' && c.trim()).map((c: string) => c.trim())
            : [];
          const legacyCombined = Array.isArray(raw?.certificationsAndRegistrations)
            ? raw.certificationsAndRegistrations.filter((c: any) => typeof c === 'string' && c.trim()).map((c: string) => c.trim())
            : [];
          const REG_HINT_RE = /\b(sanc|hpcsa|ecsa|sace|sacssp|saica|saipa|plato|sabsa|psira|sapc|lpc|sacpcmp|ahpcsa|cibd|registration|registered|reg\.?\s*no|council|statutory\s*body|board|pr\.?\s*eng|pr\.?\s*tech|ca\s*\(sa\)|practitioner|licen[cs]ed)\b/i;
          const migratedRegs = legacyCombined.filter((item: string) => REG_HINT_RE.test(item));
          const migratedCerts = legacyCombined.filter((item: string) => !REG_HINT_RE.test(item));
          const baseCerts = Array.isArray(raw?.certifications)
            ? raw.certifications.filter((c: any) => typeof c === 'string' && c.trim()).map((c: string) => c.trim())
            : [];
          return {
            certificationsTools: Array.isArray(raw?.certificationsTools)
              ? raw.certificationsTools.filter((c: any) => typeof c === 'string')
              : [],
            certificationsWorkplace: Array.isArray(raw?.certificationsWorkplace)
              ? raw.certificationsWorkplace.filter((c: any) => typeof c === 'string')
              : [],
            certificationsGeneral: Array.isArray(raw?.certificationsGeneral)
              ? raw.certificationsGeneral.filter((c: any) => typeof c === 'string')
              : [],
            certifications: Array.from(new Set([...baseCerts, ...migratedCerts])),
            professionalRegistrations: Array.from(new Set([...explicitRegs, ...migratedRegs])),
            certificationsAndRegistrations: legacyCombined,
          };
        })(),
        languages: Array.isArray(raw?.languages)
          ? raw.languages
              .filter((l: any) => l && (typeof l === 'string' || typeof l.language === 'string'))
              .map((l: any) =>
                typeof l === 'string'
                  ? { language: l, proficiency: 'Fluent', level: 80 }
                  : {
                      language: String(l.language || '').trim(),
                      proficiency: typeof l.proficiency === 'string' ? l.proficiency : 'Fluent',
                      level: typeof l.level === 'number' && Number.isFinite(l.level) ? l.level : undefined,
                    }
              )
          : [],
        characterReferences: Array.isArray(raw?.characterReferences) ? raw.characterReferences : [],
        ...(Array.isArray(raw?.codedAnswers) && raw.codedAnswers.length > 0
          ? {
              codedAnswers: raw.codedAnswers
                .filter((a: any) => a && typeof a.answer === 'string' && a.answer.trim())
                .slice(-80)
                .map((a: any, idx: number) => ({
                  id: String(a.id || `ans-${idx}`),
                  questionCode: typeof a.questionCode === 'string' ? a.questionCode : undefined,
                  question: typeof a.question === 'string' ? a.question : '',
                  answer: String(a.answer).trim(),
                  timestamp: typeof a.timestamp === 'number' ? a.timestamp : Date.now(),
                  status:
                    a.status === 'processed' ||
                    a.status === 'failed' ||
                    a.status === 'processing' ||
                    a.status === 'deferred'
                      ? a.status
                      : 'pending',
                  processingTier: a.processingTier === 'deep' || a.processingTier === 'fast' ? a.processingTier : undefined,
                  targetEntityId: typeof a.targetEntityId === 'string' ? a.targetEntityId : undefined,
                  processedAt: typeof a.processedAt === 'number' ? a.processedAt : undefined,
                })),
            }
          : {}),
      };
    };

    const sanitizeChatMessages = (msgs: any[]): ChatMessage[] => {
      if (!Array.isArray(msgs) || msgs.length === 0) {
        return [];
      }
      return msgs.map((m: any, idx: number) => {
        let text = typeof m?.text === 'string' ? m.text : '';
        let options = Array.isArray(m?.options) ? m.options : undefined;

        // If this is the initial greeting and uses a legacy prompt or lacks options, refresh to current greeting + options
        if (idx === 0 && m?.sender === 'assistant') {
          if (
            !options ||
            text.includes('what is your full name and what is your professional title') ||
            text.includes('Would you like me to draft your CV with you step-by-step') ||
            text.includes('• Review:') ||
            text.includes('• Approve:') ||
            text.includes('3 quick tabs') ||
            (msgs.length === 1 &&
              (text.includes("Sanibonani! I'm spana, your South African CV coach") ||
                text.includes("Howzit! I'm Spana, your CV hype-squad")))
          ) {
            text = defaultInitialMessages[0].text;
            options = defaultInitialMessages[0].options;
          } else {
            if (text.includes('what is your full name?')) {
              text = text.replace('what is your full name?', 'what is your name and surname?');
            }
            if (text.includes('buy/download your PDF')) {
              text = text.replace(/buy\/download your PDF/g, 'download your PDF');
            }
            if (Array.isArray(options)) {
              options = options.map((opt: any) =>
                opt?.action === 'open_form' &&
                (opt?.label === 'Open Review Form' || opt?.label === 'Open Form')
                  ? { ...opt, label: 'Use Form' }
                  : opt
              );
            }
          }
        } else if (Array.isArray(options)) {
          options = options.map((opt: any) =>
            opt?.action === 'open_form' && opt?.label === 'Open Review Form'
              ? { ...opt, label: 'Open Form', value: 'Open Form' }
              : opt
          );
        }
        return {
          id: m?.id || `msg-${idx}`,
          sender: m?.sender === 'user' ? 'user' : 'assistant',
          text,
          timestamp: typeof m?.timestamp === 'number' ? m.timestamp : Date.now(),
          questionCode: typeof m?.questionCode === 'string' ? m.questionCode : undefined,
          diffNotice: typeof m?.diffNotice === 'string' ? m.diffNotice : undefined,
          options,
          ...(Array.isArray(m?.summaryOptions) && m.summaryOptions.length > 0
            ? { summaryOptions: m.summaryOptions }
            : {}),
          ...(m?.sliderPrompt &&
          typeof m.sliderPrompt === 'object' &&
          (m.sliderPrompt.type === 'tools' || m.sliderPrompt.type === 'languages') &&
          Array.isArray(m.sliderPrompt.items) &&
          m.sliderPrompt.items.length > 0
            ? { sliderPrompt: m.sliderPrompt }
            : {}),
        };
      });
    };

    // First try full payload from localStorage
    const stored = localStorage.getItem(STORAGE_BACKUP_KEY);
    if (stored) {
      const parsed = JSON.parse(stored);
      // If draft contains old legacy sample data ("Alex Vance"), ignore it so user starts with a clean blank canvas
      if (parsed?.resume?.personalInfo?.fullName === 'Alex Vance') {
        clearDraftCookies();
        return null;
      }
      if (parsed && parsed.resume) {
        return {
          resume: sanitizeResume(parsed.resume),
          targetJob: {
            title: parsed.targetJob?.title || defaultTargetJob.title,
            company: parsed.targetJob?.company || defaultTargetJob.company,
            industry: parsed.targetJob?.industry || defaultTargetJob.industry,
            experienceLevel: parsed.targetJob?.experienceLevel || defaultTargetJob.experienceLevel,
            description: parsed.targetJob?.description || defaultTargetJob.description,
            extractedKeywords: Array.isArray(parsed.targetJob?.extractedKeywords) ? parsed.targetJob.extractedKeywords : [],
            keyRequirements: Array.isArray(parsed.targetJob?.keyRequirements) ? parsed.targetJob.keyRequirements : [],
            structuringPlan: Array.isArray(parsed.targetJob?.structuringPlan) ? parsed.targetJob.structuringPlan : [],
            sourceFileName: parsed.targetJob?.sourceFileName,
          },
          template: normalizeTemplateId(parsed.template),
          accentColor: parsed.accentColor || '#1e3a8a',
          chatMessages: sanitizeChatMessages(parsed.chatMessages),
          lastSaved: parsed.lastSaved || new Date().toISOString(),
        };
      }
    }

    // Fallback: reconstruct from core cookie
    const coreStr = getCookie(COOKIE_CORE_KEY);
    if (coreStr) {
      const core = JSON.parse(coreStr);
      if (core?.personalInfo?.fullName === 'Alex Vance') {
        clearDraftCookies();
        return null;
      }
      return {
        resume: sanitizeResume({
          personalInfo: core.personalInfo,
          summary: core.summary,
        }),
        targetJob: core.targetJob || defaultTargetJob,
        template: normalizeTemplateId(core.template),
        accentColor: core.accentColor || '#1e3a8a',
        chatMessages: [],
        lastSaved: new Date().toISOString(),
      };
    }
  } catch (err) {
    console.warn('Error reading draft from cookies:', err);
  }
  return null;
}

export function clearDraftCookies() {
  deleteCookie(COOKIE_META_KEY);
  deleteCookie(COOKIE_CORE_KEY);
  try {
    localStorage.removeItem(STORAGE_BACKUP_KEY);
    localStorage.removeItem('spana_cv_timer_v1');
  } catch {
    // ignore
  }
}

export const defaultResumeData: ResumeData = {
  personalInfo: {
    fullName: '',
    middleNames: '',
    maidenName: '',
    title: '',
    email: '',
    phone: '',
    location: '',
    streetAddress: '',
    suburb: '',
    city: '',
    areaCode: '',
    whatsapp: '',
    github: '',
    website: '',
    idNumber: '',
    maritalStatus: '',
    drivingLicense: '',
  },
  summary: '',
  experience: [],
  education: [],
  skills: {
    technical: [],
    soft: [],
    tools: []
  },
  projects: [],
  certifications: [],
  professionalRegistrations: [],
  certificationsAndRegistrations: [],
  languages: [],
};

export const defaultTargetJob: TargetJob = {
  title: '',
  company: '',
  industry: '',
  experienceLevel: 'Senior',
  description: '',
  extractedKeywords: []
};

export const defaultInitialMessages: ChatMessage[] = [
  {
    id: 'msg-1',
    sender: 'assistant',
    questionCode: 'Q_PERSONAL_NAME',
    text: "Howzit! I'm Spana. You can switch between 3 views anytime while we build your CV:\n• Chat: Answer my questions here (type or tap the mic) and I'll fill everything in for you.\n• Form: The form view where you can add or edit any CV fields yourself.\n• Preview: The live preview of your CV where you can switch templates and download your PDF.\n\nLet's start with Personal Details — what is your name and surname?",
    timestamp: Date.now() - 120000,
    options: [
      {
        id: 'opt-step-form',
        label: 'Use Form',
        action: 'open_form',
        value: 'Open Form',
      },
    ],
  }
];
