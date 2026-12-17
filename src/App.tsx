import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { 
  ResumeData, 
  ResumeAttachment,
  TargetJob, 
  TemplateId, 
  AccentColor, 
  ChatMessage, 
  ErrorDiagnostics,
  CoachStoredAnswer,
  CoachClarificationPrompt,
  AppDraftState,
  DEFAULT_TEMPLATE_ID,
} from './types/resume';
import { 
  saveDraftToCookies, 
  loadDraftFromCookies, 
  clearDraftCookies,
  hasActiveAppCookies,
  hasVisitedAppCookie,
  markVisitedAppCookie,
  hasAcknowledgedCookieNoticeCookie,
  markCookieNoticeAcknowledgedCookie,
  normalizeTemplateId,
  defaultResumeData, 
  defaultTargetJob, 
  defaultInitialMessages 
} from './utils/cookieUtils';
import { runAtsAudit } from './utils/atsOptimizer';
import { Header, AppModeType } from './components/Header';
import { StepByStepForm, FORM_STEPS } from './components/StepByStepForm';
import { ChatPanel } from './components/ChatPanel';
import { ResumePreview } from './components/ResumePreview';
import { ApprovePanel } from './components/ApprovePanel';
import { JobAdvertModal } from './components/JobAdvertModal';
import { ExportModal } from './components/ExportModal';
import { FileText, Download, HelpCircle, Briefcase, CheckCircle2, X, ArrowRight, Cookie, Cloud } from 'lucide-react';
import { SpanaReactionAvatar } from './components/SpanaReactionAvatar';
import { JobVacanciesPortal, JobVacancy, isVacancyActive } from './components/JobVacanciesPortal';
import { CompaniesPortal } from './components/CompaniesPortal';
import { PdfPaymentModal, PdfPaymentPass, CvTierId, getActivePassCreditZar } from './components/PdfPaymentModal';
import { AttachmentsModal } from './components/AttachmentsModal';
import { BuilderOnboardingFlow, OnboardingStage, UiTutorialCard, CookieNoticeBanner } from './components/BuilderOnboardingModal';
import { LegalTermsModal, LegalFooterBar, LegalModalSection } from './components/LegalTermsModal';
import { TypingMirrorBubble } from './components/TypingMirrorBubble';
import { AuthModal } from './components/AuthModal';
import { SettingsModal } from './components/SettingsModal';
import { MatchedJobsNotificationOverlay } from './components/MatchedJobsNotificationOverlay';
import { AdvertiseModal } from './components/AdvertiseModal';
import { AdBidModal } from './components/AdBidModal';
import { AdminDashboard } from './components/AdminDashboard';
import type { AuthModalContext, AuthUser } from './types/auth';
import { TEMPLATES } from './components/TemplateSelector';
import { useResumeHistory } from './hooks/useResumeHistory';
import { exportResumeToPdf, ExportResumePdfResult, printPdfBlobInHiddenIframe } from './utils/pdfExport';
import { loadAttachmentsFromDb, saveAttachmentsToDb } from './utils/attachmentStorage';
import { isResumeCompleted } from './utils/matchingEngine';
import { isDirectJobApplicationUrl } from './utils/directJobUrl';
import {
  cleanVacancyTitle,
  mergeVacanciesPreservingParsedData,
  sanitizeVacancyText,
  writeOfflineVacanciesCache,
} from './utils/vacancyDeductionSummary';
import {
  auth as firebaseAuth,
  onAuthStateChanged,
  signOutFirebase,
  loadCandidateProfileFromFirestore,
  saveCandidateProfileToFirestore,
  deleteCandidateProfileFromFirestore,
  isFirebasePopupSignInInProgress,
  listAdminScraperTargetsFromFirestore,
  listScrapedVacanciesFromFirestore,
  saveAdminScraperTargetToFirestore,
  saveScrapedVacanciesBatchToFirestore,
} from './lib/firebase';
import {
  installSpanaAudioUnlocker,
  unlockSpanaAudio,
  preloadSpanaTts,
} from './utils/spanaAudioPlayer';
import { parseApiResponseJson, safeTryParseJson } from './utils/safeFetchJson';
import {
  inferQuestionCodeFromQuestionText,
  isHardAccuracyQuestionCode,
  resolveTurnQuestionCode,
} from './utils/questionCodes';
import { buildSavedProgressGreeting } from './utils/cvProgressSummary';

function getLegalSectionFromLocation(): LegalModalSection | null {
  if (typeof window === 'undefined') return null;
  const path = window.location.pathname.replace(/\/+$/, '').toLowerCase();
  const params = new URLSearchParams(window.location.search);
  const queryLegal = (params.get('legal') || '').toLowerCase();
  const hash = window.location.hash.replace(/^#\/?/, '').toLowerCase();

  if (
    path === '/privacy' ||
    path === '/privacy-policy' ||
    queryLegal === 'privacy' ||
    hash === 'privacy'
  ) {
    return 'privacy';
  }
  if (
    path === '/copyright' ||
    path === '/intellectual-property' ||
    queryLegal === 'copyright' ||
    hash === 'copyright'
  ) {
    return 'copyright';
  }
  if (
    path === '/terms' ||
    path === '/terms-of-service' ||
    path === '/tos' ||
    queryLegal === 'terms' ||
    hash === 'terms'
  ) {
    return 'terms';
  }
  return null;
}

export default function App() {
  const {
    resume,
    setResume,
    setResumeDirect,
    undo,
    redo,
    canUndo,
    canRedo,
    resetHistory,
  } = useResumeHistory(defaultResumeData);

  const [targetJob, setTargetJob] = useState<TargetJob>(defaultTargetJob);
  const [template, setTemplate] = useState<TemplateId>(DEFAULT_TEMPLATE_ID);
  const [accentColor, setAccentColor] = useState<AccentColor>('#1e3a8a');
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [hasHydratedLocalDraft, setHasHydratedLocalDraft] = useState<boolean>(false);
  const [coachStoredAnswers, setCoachStoredAnswers] = useState<CoachStoredAnswer[]>(() => {
    try {
      const raw = localStorage.getItem('spana_coach_answers_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return [];
  });
  const [isBackgroundProcessing, setIsBackgroundProcessing] = useState<boolean>(false);
  
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [recentDiffNotice, setRecentDiffNotice] = useState<string | null>(null);
  const [lastSavedText, setLastSavedText] = useState<string>('Just now');
  const initialUrlTab: AppModeType | null = useMemo(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    const tabParam = (params.get('tab') || params.get('mode') || '').toLowerCase();
    const hashParam = window.location.hash.replace(/^#\/?/, '').toLowerCase();
    const candidate = tabParam || hashParam;
    if (candidate === 'apply' || candidate === 'explore' || candidate === 'build') {
      return candidate as AppModeType;
    }
    if (params.has('bid_ad')) {
      return params.get('placement') === 'apply' ? 'apply' : 'explore';
    }
    return null;
  }, []);

  useEffect(() => {
    installSpanaAudioUnlocker();
  }, []);

  const [activeTab, setActiveTab] = useState<'editor' | 'target' | 'templates'>('editor');
  const [appMode, setAppMode] = useState<AppModeType>(() => initialUrlTab || 'build');
  const [areCookiesActive, setAreCookiesActive] = useState<boolean>(() => hasActiveAppCookies());
  const [sharedVacancies, setSharedVacancies] = useState<JobVacancy[]>([]);
  const [buildTab, setBuildTab] = useState<'chat' | 'review' | 'approve'>('chat');
  const [isPrintView, setIsPrintView] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [isChatPreviewOpen, setIsChatPreviewOpen] = useState<boolean>(false);

  const [cvTimerState, setCvTimerState] = useState<{ startMs: number | null; endMs: number | null }>(() => {
    try {
      const raw = localStorage.getItem('spana_cv_timer_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        const startMs = typeof parsed?.startMs === 'number' && Number.isFinite(parsed.startMs) ? parsed.startMs : null;
        const endMs = typeof parsed?.endMs === 'number' && Number.isFinite(parsed.endMs) ? parsed.endMs : null;
        return { startMs, endMs };
      }
    } catch {
      // ignore storage errors
    }
    return { startMs: null, endMs: null };
  });
  const [cvTimerNowMs, setCvTimerNowMs] = useState<number>(() => Date.now());

  const hasPaymentRefOnLoad =
    typeof window !== 'undefined' &&
    (new URLSearchParams(window.location.search).has('payment_ref') ||
      new URLSearchParams(window.location.search).has('payment_ref_ats') ||
      new URLSearchParams(window.location.search).has('ad_payment_ref') ||
      new URLSearchParams(window.location.search).has('ad_bid_payment_ref') ||
      new URLSearchParams(window.location.search).has('bid_ad') ||
      window.location.pathname.replace(/\/+$/, '').toLowerCase() === '/admin');

  const [isAdminRoute, setIsAdminRoute] = useState<boolean>(
    () =>
      typeof window !== 'undefined' &&
      window.location.pathname.replace(/\/+$/, '').toLowerCase() === '/admin'
  );

  const navigateAdmin = useCallback((open: boolean) => {
    setIsAdminRoute(open);
    if (typeof window === 'undefined') return;
    const targetPath = open ? '/admin' : '/';
    if (window.location.pathname.replace(/\/+$/, '').toLowerCase() !== targetPath) {
      try {
        window.history.pushState({ admin: open }, '', targetPath);
      } catch {
        // ignore history errors
      }
    }
  }, []);

  const [onboardingStage, setOnboardingStage] = useState<OnboardingStage>(() => {
    if (hasPaymentRefOnLoad || initialUrlTab === 'apply' || initialUrlTab === 'explore') return null;
    try {
      return !hasVisitedAppCookie() ? 'welcome' : null;
    } catch {
      return 'welcome';
    }
  });
  const initialLegalSection = useMemo(() => getLegalSectionFromLocation(), []);
  const [legalModalSection, setLegalModalSection] = useState<LegalModalSection>(
    () => initialLegalSection || 'terms'
  );
  const [isLegalModalOpen, setIsLegalModalOpen] = useState<boolean>(() => Boolean(initialLegalSection));

  const openLegalModal = useCallback((section: LegalModalSection = 'terms') => {
    const targetSection: LegalModalSection =
      section === 'privacy' ? 'privacy' : section === 'copyright' ? 'copyright' : 'terms';
    setLegalModalSection(targetSection);
    setIsLegalModalOpen(true);
    if (typeof window !== 'undefined') {
      const targetPath =
        targetSection === 'privacy'
          ? '/privacy'
          : targetSection === 'copyright'
          ? '/copyright'
          : '/terms';
      const currentPath = window.location.pathname.replace(/\/+$/, '').toLowerCase();
      if (currentPath !== targetPath) {
        try {
          window.history.pushState(
            { legalSection: targetSection },
            '',
            `${targetPath}${window.location.search}`
          );
        } catch {
          // ignore history errors
        }
      }
    }
  }, []);

  const closeLegalModal = useCallback(() => {
    setIsLegalModalOpen(false);
    if (typeof window !== 'undefined' && getLegalSectionFromLocation()) {
      try {
        window.history.pushState({}, '', `/${window.location.search}`);
      } catch {
        // ignore history errors
      }
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePopState = () => {
      const path = window.location.pathname.replace(/\/+$/, '').toLowerCase();
      setIsAdminRoute(path === '/admin');
      const section = getLegalSectionFromLocation();
      if (section) {
        setLegalModalSection(section);
        setIsLegalModalOpen(true);
      } else {
        setIsLegalModalOpen(false);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);
  const [advertiseModalOpen, setAdvertiseModalOpen] = useState<boolean>(false);
  const [advertiseDefaultPlacement, setAdvertiseDefaultPlacement] = useState<'explore' | 'apply' | 'both'>('explore');
  const [advertiseDefaultSlotPosition, setAdvertiseDefaultSlotPosition] = useState<number>(1);
  const [bidModalAdId, setBidModalAdId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const raw = new URLSearchParams(window.location.search).get('bid_ad');
    return raw ? raw.trim() : null;
  });
  const [adSlotsRefreshSeq, setAdSlotsRefreshSeq] = useState<number>(0);
  const [exploreRefreshSeq, setExploreRefreshSeq] = useState<number>(0);
  const [isWorkspaceTemplatePickerOpen, setIsWorkspaceTemplatePickerOpen] = useState<boolean>(false);
  const [tutorialStep, setTutorialStep] = useState<number | null>(null);
  const [showCookieNotice, setShowCookieNotice] = useState<boolean>(() => {
    try {
      return !hasAcknowledgedCookieNoticeCookie() && !hasVisitedAppCookie();
    } catch {
      return false;
    }
  });
  useEffect(() => {
    const timer = window.setTimeout(() => {
      markVisitedAppCookie();
      setAreCookiesActive(hasActiveAppCookies());
    }, 1500);
    return () => window.clearTimeout(timer);
  }, []);
  const [vacancyRefreshSeq] = useState<number>(0);
  const [showPostDownloadApplyPrompt, setShowPostDownloadApplyPrompt] = useState<boolean>(false);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState<boolean>(false);
  const [generatedPdfDownload, setGeneratedPdfDownload] = useState<ExportResumePdfResult | null>(null);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(() => {
    try {
      return localStorage.getItem('spana_auth_token') || null;
    } catch {
      return null;
    }
  });
  const [isAuthModalOpen, setIsAuthModalOpen] = useState<boolean>(false);
  const [authModalContext, setAuthModalContext] = useState<AuthModalContext | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('spana_dark_mode') === 'true';
    } catch {
      return false;
    }
  });
  const [missedOfflineMatches, setMissedOfflineMatches] = useState<JobVacancy[]>([]);
  const [missedLastOnlineAt, setMissedLastOnlineAt] = useState<string | null>(null);
  const [autoSendMatches, setAutoSendMatches] = useState<JobVacancy[]>([]);

  const effectiveDarkMode = Boolean(authUser && isDarkMode);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('dark', effectiveDarkMode);
    document.documentElement.style.colorScheme = effectiveDarkMode ? 'dark' : 'light';
  }, [effectiveDarkMode]);

  const handleToggleDarkMode = useCallback((nextDark: boolean) => {
    setIsDarkMode(nextDark);
    try {
      localStorage.setItem('spana_dark_mode', String(nextDark));
    } catch {
      // ignore storage errors
    }
  }, []);

  const notifiedIdsRef = React.useRef<Set<string>>(new Set());
  const dismissedIdsRef = React.useRef<Set<string>>(new Set());
  const recentSentIdsRef = React.useRef<Set<string>>(new Set());
  const sentCanonicalKeysRef = React.useRef<Set<string>>(new Set());

  const getClientVacancyCanonicalKey = (job: Pick<JobVacancy, 'id' | 'title' | 'company' | 'province' | 'applicationUrl'>): string => {
    const rawUrl = String(job.applicationUrl || '').trim();
    if (rawUrl) {
      try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'fbclid', 'gclid', 'ref', 'source', 'trk'].forEach((p) =>
            parsed.searchParams.delete(p)
          );
          parsed.hash = '';
          const cleanPath = parsed.pathname.replace(/\/+$/, '') || '/';
          const qs = parsed.searchParams.toString();
          return `url:${parsed.protocol.toLowerCase()}//${parsed.host.toLowerCase()}${cleanPath}${qs ? `?${qs}` : ''}`;
        }
      } catch {
        // fallback below
      }
    }
    const norm = (s?: string) =>
      String(s || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    return `tc_raw:${norm(job.title)}|${norm(job.company)}|${norm(job.province)}`;
  };

  const isVacancyAlertEligible = (v: JobVacancy): boolean => {
    if (!isVacancyActive(v.closingDate) || !isDirectJobApplicationUrl(v.applicationUrl)) return false;
    if (v.matchBreakdown?.qualificationGateHalted) return false;
    if (v.matchBreakdown?.applyFourSections?.prerequisitesPassed === false) return false;
    if (v.matchBreakdown && v.matchBreakdown.isMatch === false) return false;
    const score = v.matchBreakdown?.score;
    return typeof score === 'number' && Number.isFinite(score) && Math.round(score) >= 50;
  };
  const sendsTodayRef = React.useRef<number>(0);
  const sendsTodayDateRef = React.useRef<string>('');
  const knownSessionMatchIdsRef = React.useRef<Set<string>>(new Set());
  const offlineCheckDoneForUidRef = React.useRef<string | null>(null);

  const openAuthModal = useCallback((ctx?: AuthModalContext) => {
    setAuthModalContext(ctx || null);
    setIsAuthModalOpen(true);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const headers: Record<string, string> = {};
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`;
    }
    fetch('/api/v1/auth/session', {
      credentials: 'include',
      headers,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then(async (data) => {
        if (cancelled) return;
        if (data?.user) {
          const hydratedUser = data.user as AuthUser;
          setAuthUser(hydratedUser);
          const hasAnnualProfile =
            hydratedUser.verifiedProfileActive ||
            (hydratedUser.subscriptionTier === 'verified_annual' && hydratedUser.subscriptionStatus === 'active');
          if (hasAnnualProfile) {
            const expiryIso =
              hydratedUser.subscriptionExpiresAt ||
              new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
            if (new Date(expiryIso).getTime() > Date.now()) {
              const annualPass: PdfPaymentPass = {
                paid: true,
                receiptId: `annual-${hydratedUser.uid}`,
                plan: 'candidate_verification',
                tier: 'candidate_verification',
                planLabel: 'R19/yr Candidate Profile + Unlimited Downloads',
                amountZar: 19,
                paidTotalZar: 19,
                lastChargeZar: 19,
                subscriptionInterval: 'annual',
                verifiedProfileActive: true,
                certificateVerificationIncluded: true,
                unlimitedDownloads: true,
                watermarkRemoved: true,
                attachmentsUnlocked: true,
                maxPages: null,
                method: 'paystack',
                customerEmail: hydratedUser.email || 'candidate@spana.co.za',
                paidAt: hydratedUser.updatedAt || new Date().toISOString(),
                expiresAt: expiryIso,
                remainingDownloads: null,
              };
              setPdfPaymentPass((prev) =>
                prev && prev.tier === 'candidate_verification' && prev.unlimitedDownloads ? prev : annualPass
              );
              try {
                localStorage.setItem('spana_pdf_pass', JSON.stringify(annualPass));
              } catch {
                // ignore
              }
            }
          }
        } else {
          if (firebaseAuth.currentUser && !isFirebasePopupSignInInProgress()) {
            try {
              const freshIdToken = await firebaseAuth.currentUser.getIdToken(true);
              const fbRes = await fetch('/api/v1/auth/firebase', {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  idToken: freshIdToken,
                  fullName: firebaseAuth.currentUser.displayName || undefined,
                }),
              });
              if (!cancelled && fbRes.ok) {
                const fbData = await fbRes.json().catch(() => null);
                if (fbData?.user && fbData?.token) {
                  setAuthUser(fbData.user as AuthUser);
                  setAuthToken(String(fbData.token));
                  try {
                    localStorage.setItem('spana_auth_token', String(fbData.token));
                  } catch {
                    // ignore
                  }
                  return;
                }
              }
            } catch {
              // ignore refresh error
            }
          }
          if (cancelled) return;
          setAuthUser(null);
          if (authToken) {
            setAuthToken(null);
            try {
              localStorage.removeItem('spana_auth_token');
            } catch {
              // ignore
            }
          }
        }
      })
      .catch(() => {
        // ignore network errors during session hydration
      });
    return () => {
      cancelled = true;
    };
  }, [authToken]);

  const handleAuthSuccess = useCallback((user: AuthUser, token: string) => {
    setAuthUser(user);
    setAuthToken(token);
    try {
      localStorage.setItem('spana_auth_token', token);
    } catch {
      // ignore
    }
    setRecentDiffNotice(`Signed in as ${user.fullName || user.email || user.idNumber || user.role}`);
    setTimeout(() => setRecentDiffNotice(null), 4000);
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      await Promise.all([
        fetch('/api/v1/auth/logout', { method: 'POST', credentials: 'include' }),
        signOutFirebase(),
      ]);
    } catch {
      // ignore errors
    }
    offlineCheckDoneForUidRef.current = null;
    syncedCloudUidRef.current = null;
    knownSessionMatchIdsRef.current.clear();
    notifiedIdsRef.current.clear();
    dismissedIdsRef.current.clear();
    recentSentIdsRef.current.clear();
    sendsTodayRef.current = 0;
    sendsTodayDateRef.current = '';
    setMissedOfflineMatches([]);
    setMissedLastOnlineAt(null);
    setAutoSendMatches([]);
    setIsSettingsOpen(false);
    setAuthUser(null);
    setAuthToken(null);
    try {
      localStorage.removeItem('spana_auth_token');
    } catch {
      // ignore
    }
    setPdfPaymentPass((prev) => {
      if (prev?.tier === 'candidate_verification') {
        try {
          localStorage.removeItem('spana_pdf_pass');
        } catch {
          // ignore
        }
        return null;
      }
      return prev;
    });
    setRecentDiffNotice('Signed out · R9–R15 CV drafts stay saved in cookies.');
    setTimeout(() => setRecentDiffNotice(null), 4000);
  }, []);

  const handleDeleteAccountData = useCallback(async () => {
    const fbUid = firebaseAuth.currentUser?.uid;
    if (fbUid) {
      await deleteCandidateProfileFromFirestore(fbUid);
    }

    const hasServerSession = Boolean(authUserRef.current || authTokenRef.current);
    const headers: Record<string, string> = {};
    if (authTokenRef.current) {
      headers.Authorization = `Bearer ${authTokenRef.current}`;
    }
    const res = await fetch('/api/v1/profile/data', {
      method: 'DELETE',
      credentials: 'include',
      headers,
    });
    if (!res.ok && (hasServerSession || !fbUid)) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody?.error || 'Failed to delete server account data.');
    }

    try {
      await signOutFirebase();
    } catch {
      // ignore firebase signout cleanup errors
    }

    offlineCheckDoneForUidRef.current = null;
    syncedCloudUidRef.current = null;
    knownSessionMatchIdsRef.current.clear();
    notifiedIdsRef.current.clear();
    dismissedIdsRef.current.clear();
    recentSentIdsRef.current.clear();
    sendsTodayRef.current = 0;
    sendsTodayDateRef.current = '';
    setMissedOfflineMatches([]);
    setMissedLastOnlineAt(null);
    setAutoSendMatches([]);
    setActiveFirebaseUid(null);
    setIsAccountSynced(false);
    setLastSavedText('Saved to cookie');
    setIsSettingsOpen(false);
    setAuthUser(null);
    setAuthToken(null);
    setCvTimerState({ startMs: null, endMs: null });
    try {
      localStorage.removeItem('spana_auth_token');
      localStorage.removeItem('spana_cv_timer_v1');
    } catch {
      // ignore
    }
    setPdfPaymentPass((prev) => {
      if (prev?.tier === 'candidate_verification') {
        try {
          localStorage.removeItem('spana_pdf_pass');
        } catch {
          // ignore
        }
        return null;
      }
      return prev;
    });
    setRecentDiffNotice('Account & cloud profile deleted under POPIA Section 24.');
    setTimeout(() => setRecentDiffNotice(null), 5000);
  }, []);

  const userManuallyNavigatedRef = useRef<boolean>(false);
  const didUserStartSessionEditRef = useRef<boolean>(false);
  const returnRedirectStageRef = useRef<'none' | 'preview' | 'apply'>('none');
  const [isSpanaHeaderCollapsed, setIsSpanaHeaderCollapsed] = useState<boolean>(false);

  const handleSelectBuildTab = (tab: 'chat' | 'review' | 'approve') => {
    userManuallyNavigatedRef.current = true;
    if (tab === 'chat') {
      unlockSpanaAudio();
    }
    setIsPrintView(false);
    setIsFullscreen(false);
    setIsChatPreviewOpen(false);
    setBuildTab(tab);
  };

  // Modals & View state
  const [isTargetModalOpen, setIsTargetModalOpen] = useState<boolean>(false);
  const [isExportModalOpen, setIsExportModalOpen] = useState<boolean>(false);
  const [isPdfPaymentModalOpen, setIsPdfPaymentModalOpen] = useState<boolean>(false);
  const [pdfPaymentModalTier, setPdfPaymentModalTier] = useState<CvTierId>('basic');
  const [isAttachmentsModalOpen, setIsAttachmentsModalOpen] = useState<boolean>(false);
  const [attachments, setAttachments] = useState<ResumeAttachment[]>([]);
  const [cvPageCount, setCvPageCount] = useState<number>(1);
  const [pdfPaymentPass, setPdfPaymentPass] = useState<PdfPaymentPass | null>(() => {
    try {
      const raw = localStorage.getItem('spana_pdf_pass');
      if (!raw) return null;
      const parsed = JSON.parse(raw) as PdfPaymentPass;
      if (parsed?.paid && (!parsed.expiresAt || new Date(parsed.expiresAt).getTime() > Date.now())) {
        return parsed;
      }
      localStorage.removeItem('spana_pdf_pass');
    } catch {
      // ignore storage errors
    }
    return null;
  });
  const persistPurchasedReceipt = useCallback((receiptId?: string | null) => {
    if (!receiptId) return;
    try {
      localStorage.setItem('spana_purchased_receipt', receiptId);
    } catch {
      // ignore
    }
  }, []);
  const [currentFormStep, setCurrentFormStep] = useState<number>(1);

  // Strip ?tab= / ?mode= / ?bid_ad= query params once applied on mount
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (
      params.has('tab') ||
      params.has('mode') ||
      params.has('bid_ad') ||
      params.has('placement') ||
      params.has('slot')
    ) {
      params.delete('tab');
      params.delete('mode');
      params.delete('bid_ad');
      params.delete('placement');
      params.delete('slot');
      const cleanUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', cleanUrl);
    }
  }, []);

  // Sync payment pass from URL redirect (?payment_ref= or ?payment_ref_ats=1) or server cookie on mount
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const paymentRef = params.get('payment_ref');
    const isAtsReturn = params.get('payment_ref_ats') === '1';
    const atsRef = params.get('reference') || params.get('trxref');

    if (isAtsReturn && atsRef) {
      let cancelled = false;
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      fetch(`/api/v1/payments/verify/${encodeURIComponent(atsRef)}`, {
        credentials: 'include',
        headers,
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (cancelled) return;
          if (data?.paid) {
            const oneYearFromNowIso = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
            const verifiedPass: PdfPaymentPass = {
              paid: true,
              receiptId: atsRef,
              plan: 'candidate_verification',
              tier: 'candidate_verification',
              planLabel: 'R19/yr Candidate Profile + Unlimited Downloads',
              amountZar: 19,
              paidTotalZar: 19,
              lastChargeZar: 19,
              subscriptionInterval: 'annual',
              verifiedProfileActive: true,
              certificateVerificationIncluded: true,
              unlimitedDownloads: true,
              watermarkRemoved: true,
              attachmentsUnlocked: true,
              maxPages: null,
              method: 'paystack',
              customerEmail: authUser?.email || 'candidate@spana.co.za',
              paidAt: new Date().toISOString(),
              expiresAt: data.subscriptionExpiresAt || oneYearFromNowIso,
              remainingDownloads: null,
            };
            setPdfPaymentPass(verifiedPass);
            persistPurchasedReceipt(verifiedPass.receiptId);
            try {
              localStorage.setItem('spana_pdf_pass', JSON.stringify(verifiedPass));
            } catch {
              // ignore
            }
            setBuildTab('approve');
            setIsPrintView(true);
            setAppMode('build');
            setRecentDiffNotice(
              'R19 Candidate Profile activated! Unlimited CV downloads unlocked for 1 year.'
            );
            setTimeout(() => setRecentDiffNotice(null), 5000);
          }
        })
        .catch(() => {
          // ignore
        })
        .finally(() => {
          if (!cancelled) {
            params.delete('payment_ref_ats');
            params.delete('reference');
            params.delete('trxref');
            params.delete('plan');
            const cleanUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
            window.history.replaceState({}, '', cleanUrl);
          }
        });
      return () => {
        cancelled = true;
      };
    }

    if (paymentRef) {
      let cancelled = false;
      const verifyWithRetry = async (attempt: number) => {
        try {
          const res = await fetch(`/api/payments/verify/${encodeURIComponent(paymentRef)}`);
          const data = res.ok ? await res.json() : null;
          if (!cancelled && data?.paid && data?.pass) {
            setPdfPaymentPass(data.pass);
            persistPurchasedReceipt(data.pass.receiptId);
            try {
              localStorage.setItem('spana_pdf_pass', JSON.stringify(data.pass));
            } catch {
              // ignore
            }
            setBuildTab('approve');
            setIsPrintView(true);
            setAppMode('build');
            params.delete('payment_ref');
            params.delete('plan');
            const cleanUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
            window.history.replaceState({}, '', cleanUrl);
            return;
          }
          if (!cancelled && data?.status === 'pending' && attempt < 3) {
            setTimeout(() => verifyWithRetry(attempt + 1), 1500);
            return;
          }
        } catch {
          // ignore network errors
        }
        if (!cancelled) {
          params.delete('payment_ref');
          params.delete('plan');
          const cleanUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
          window.history.replaceState({}, '', cleanUrl);
        }
      };
      verifyWithRetry(0);
      return () => {
        cancelled = true;
      };
    }

    const headers: Record<string, string> = {};
    if (pdfPaymentPass?.receiptId) {
      headers['x-payment-receipt'] = pdfPaymentPass.receiptId;
    }

    fetch('/api/payments/status', { headers })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.paid && data?.pass) {
          setPdfPaymentPass(data.pass);
          persistPurchasedReceipt(data.pass.receiptId);
          try {
            localStorage.setItem('spana_pdf_pass', JSON.stringify(data.pass));
          } catch {
            // ignore
          }
        } else if (data && data.paid === false && pdfPaymentPass?.tier !== 'candidate_verification') {
          setPdfPaymentPass(null);
          try {
            localStorage.removeItem('spana_pdf_pass');
          } catch {
            // ignore
          }
        }
      })
      .catch(() => {
        // ignore network check failures
      });
  }, [persistPurchasedReceipt]);

  // Verify Paystack returns for Rectangular Ad Strips and Replacement Bids
  useEffect(() => {
    if (typeof window === 'undefined' || (!authUser?.uid && !authToken)) return;
    const params = new URLSearchParams(window.location.search);
    const rawFallbackRef = params.get('reference') || params.get('trxref') || '';

    const adRef =
      params.get('ad_payment_ref') ||
      (rawFallbackRef.startsWith('SPANA-AD-') ? rawFallbackRef : '');
    const adBidRef =
      params.get('ad_bid_payment_ref') ||
      (rawFallbackRef.startsWith('SPANA-ADB-') ? rawFallbackRef : '');

    if (!adRef && !adBidRef) return;

    let cancelled = false;
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;

    const cleanParams = () => {
      params.delete('ad_payment_ref');
      params.delete('ad_bid_payment_ref');
      params.delete('reference');
      params.delete('trxref');
      const cleanUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
      window.history.replaceState({}, '', cleanUrl);
    };

    if (adRef) {
      fetch(`/api/ads/verify/${encodeURIComponent(adRef)}`, {
        credentials: 'include',
        headers,
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (cancelled) return;
          if (data?.paid) {
            const targetMode: AppModeType = data?.ad?.placement === 'apply' ? 'apply' : 'explore';
            setAppMode(targetMode);
            setExploreRefreshSeq((n) => n + 1);
            setAdSlotsRefreshSeq((n) => n + 1);
            setRecentDiffNotice('Advertisement strip is now live!');
            setTimeout(() => setRecentDiffNotice(null), 5000);
          }
        })
        .catch(() => null)
        .finally(() => {
          if (!cancelled) cleanParams();
        });
    } else if (adBidRef) {
      fetch(`/api/ads/bids/verify/${encodeURIComponent(adBidRef)}`, {
        credentials: 'include',
        headers,
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (cancelled) return;
          if (data?.paid) {
            const targetPlacement = data?.slotSummary?.ad?.placement;
            setAppMode(targetPlacement === 'apply' ? 'apply' : 'explore');
            setExploreRefreshSeq((n) => n + 1);
            setAdSlotsRefreshSeq((n) => n + 1);
            if (data?.targetAdId) {
              setBidModalAdId(String(data.targetAdId));
            }
            setRecentDiffNotice('Replacement bid confirmed! You now lead this ad strip.');
            setTimeout(() => setRecentDiffNotice(null), 5000);
          }
        })
        .catch(() => null)
        .finally(() => {
          if (!cancelled) cleanParams();
        });
    }

    return () => {
      cancelled = true;
    };
  }, [authUser?.uid, authToken]);

  // Load persisted ID & Certificates attachments from IndexedDB
  useEffect(() => {
    loadAttachmentsFromDb().then((items) => {
      if (items.length > 0) setAttachments(items);
    });
  }, []);

  const handleChangeAttachments = useCallback((next: ResumeAttachment[]) => {
    setAttachments(next);
    saveAttachmentsToDb(next);
  }, []);

  const attachmentPageCount = useMemo(
    () => attachments.reduce((sum, item) => sum + Math.max(1, item.pageCount || 1), 0),
    [attachments]
  );

  const activePassCreditZar = useMemo(
    () => getActivePassCreditZar(pdfPaymentPass),
    [pdfPaymentPass]
  );

  const hasValidPdfPass = activePassCreditZar > 0;
  const watermarkRemoved = Boolean(hasValidPdfPass && (activePassCreditZar >= 15 || pdfPaymentPass?.watermarkRemoved));
  const attachmentsUnlocked = Boolean(hasValidPdfPass && (activePassCreditZar >= 15 || pdfPaymentPass?.attachmentsUnlocked));
  const isR19UnlimitedPass = Boolean(
    hasValidPdfPass &&
      (activePassCreditZar >= 19 ||
        pdfPaymentPass?.tier === 'candidate_verification' ||
        pdfPaymentPass?.verifiedProfileActive ||
        pdfPaymentPass?.unlimitedDownloads)
  );
  const effectiveMaxPages: number | null = isR19UnlimitedPass ? null : 20;

  // Returning user redirects:
  // - Already paid users go straight to Apply
  // - Completed CV users (not yet paid) go straight to Preview
  useEffect(() => {
    if (!hasHydratedLocalDraft) return;
    if (initialUrlTab || hasPaymentRefOnLoad || isAdminRoute) return;
    if (userManuallyNavigatedRef.current || didUserStartSessionEditRef.current) return;

    const isPaidReturn = Boolean(
      hasValidPdfPass ||
        authUser?.verifiedProfileActive ||
        (authUser?.subscriptionTier === 'verified_annual' && authUser?.subscriptionStatus === 'active')
    );

    if (isPaidReturn) {
      if (returnRedirectStageRef.current !== 'apply') {
        returnRedirectStageRef.current = 'apply';
        setOnboardingStage(null);
        setIsPrintView(false);
        setIsFullscreen(false);
        setIsChatPreviewOpen(false);
        setAppMode('apply');
      }
      return;
    }

    if (returnRedirectStageRef.current === 'none' && isResumeCompleted(resume)) {
      returnRedirectStageRef.current = 'preview';
      setOnboardingStage(null);
      setIsPrintView(false);
      setIsFullscreen(false);
      setIsChatPreviewOpen(false);
      setBuildTab('approve');
      setAppMode('build');
    }
  }, [hasHydratedLocalDraft, hasValidPdfPass, authUser, resume, initialUrlTab, hasPaymentRefOnLoad, isAdminRoute]);

  const openPaymentModalForTier = useCallback((tier: CvTierId = 'basic') => {
    setPdfPaymentModalTier(tier);
    setIsPdfPaymentModalOpen(true);
  }, []);

  const executeIsolatedPrintAndConsume = useCallback(
    async (passOverride?: PdfPaymentPass | null) => {
      if (isGeneratingPdf) return;
      const active = passOverride ?? pdfPaymentPass;
      const effectiveCredit = getActivePassCreditZar(active);
      const includeWatermark = !(effectiveCredit >= 15 || active?.watermarkRemoved);
      const canMergeAttachments = Boolean(effectiveCredit >= 15 || active?.attachmentsUnlocked);
      const sourceEl = document.getElementById('spana-pdf-export-source');

      if (!sourceEl) {
        document.body.setAttribute('data-resume-print-active', 'true');
        window.print();
        window.setTimeout(() => {
          if (!document.querySelector('#print-resume-root .print-a4-page')) {
            document.body.removeAttribute('data-resume-print-active');
          }
          setShowPostDownloadApplyPrompt(true);
        }, 700);
        return;
      }

      setIsGeneratingPdf(true);
      try {
        if (generatedPdfDownload?.blobUrl) {
          URL.revokeObjectURL(generatedPdfDownload.blobUrl);
        }

        const isUnlimitedAnnual = Boolean(
          active &&
            (active.unlimitedDownloads ||
              active.tier === 'candidate_verification' ||
              active.verifiedProfileActive ||
              effectiveCredit >= 19)
        );

        const result = await exportResumeToPdf({
          sourceElement: sourceEl,
          candidateName: resume?.personalInfo?.fullName || '',
          includeWatermark,
          attachments,
          attachmentsUnlocked: canMergeAttachments,
          maxPages: isUnlimitedAnnual ? null : 20,
          autoDownload: true,
        });

        setGeneratedPdfDownload(result);
        setShowPostDownloadApplyPrompt(true);

        if (active && !isUnlimitedAnnual) {
          fetch('/api/payments/consume', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ receiptId: active.receiptId }),
          })
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
              if (!data) return;
              if (data.unlimited) return;
              const nextPass = data?.pass || null;
              setPdfPaymentPass(nextPass);
              try {
                if (nextPass) {
                  localStorage.setItem('spana_pdf_pass', JSON.stringify(nextPass));
                } else {
                  localStorage.removeItem('spana_pdf_pass');
                }
              } catch {
                // ignore
              }
            })
            .catch(() => {
              const nextRemaining = Math.max(0, (active.remainingDownloads ?? 5) - 1);
              const fallbackPass =
                nextRemaining > 0
                  ? { ...active, remainingDownloads: nextRemaining, paid: true }
                  : null;
              setPdfPaymentPass(fallbackPass);
              try {
                if (fallbackPass) {
                  localStorage.setItem('spana_pdf_pass', JSON.stringify(fallbackPass));
                } else {
                  localStorage.removeItem('spana_pdf_pass');
                }
              } catch {
                // ignore
              }
            });
        }
      } catch (err) {
        console.warn('Direct PDF generation fell back to browser print:', err);
        document.body.setAttribute('data-resume-print-active', 'true');
        window.print();
        window.setTimeout(() => {
          if (!document.querySelector('#print-resume-root .print-a4-page')) {
            document.body.removeAttribute('data-resume-print-active');
          }
          setShowPostDownloadApplyPrompt(true);
        }, 700);
      } finally {
        setIsGeneratingPdf(false);
      }
    },
    [isGeneratingPdf, pdfPaymentPass, generatedPdfDownload, resume?.personalInfo?.fullName, attachments]
  );

  const handlePrintCvOnly = useCallback(async () => {
    if (isGeneratingPdf) return;
    const sourceEl = document.getElementById('spana-pdf-export-source');
    if (!sourceEl) {
      document.body.setAttribute('data-resume-print-active', 'true');
      window.print();
      window.setTimeout(() => {
        if (!document.querySelector('#print-resume-root .print-a4-page')) {
          document.body.removeAttribute('data-resume-print-active');
        }
      }, 700);
      return;
    }

    setIsGeneratingPdf(true);
    try {
      const result = await exportResumeToPdf({
        sourceElement: sourceEl,
        candidateName: resume?.personalInfo?.fullName || '',
        includeWatermark: !watermarkRemoved,
        attachments,
        attachmentsUnlocked,
        maxPages: effectiveMaxPages,
        autoDownload: false,
      });

      const printedViaIframe = await printPdfBlobInHiddenIframe(result.blobUrl);
      if (!printedViaIframe) {
        document.body.setAttribute('data-resume-print-active', 'true');
        window.print();
        window.setTimeout(() => {
          if (!document.querySelector('#print-resume-root .print-a4-page')) {
            document.body.removeAttribute('data-resume-print-active');
          }
        }, 700);
      }
    } catch {
      document.body.setAttribute('data-resume-print-active', 'true');
      window.print();
      window.setTimeout(() => {
        if (!document.querySelector('#print-resume-root .print-a4-page')) {
          document.body.removeAttribute('data-resume-print-active');
        }
      }, 700);
    } finally {
      setIsGeneratingPdf(false);
    }
  }, [isGeneratingPdf, resume?.personalInfo?.fullName, watermarkRemoved, attachments, attachmentsUnlocked, effectiveMaxPages]);

  const handleTriggerPdfDownload = useCallback(() => {
    if (hasValidPdfPass) {
      executeIsolatedPrintAndConsume();
      return;
    }
    openPaymentModalForTier(attachments.length > 0 ? 'clean_docs' : 'basic');
  }, [hasValidPdfPass, executeIsolatedPrintAndConsume, openPaymentModalForTier, attachments.length]);

  // Load draft from cookie on mount
  const localDraftLastSavedRef = React.useRef<number>(0);
  useEffect(() => {
    const savedDraft = loadDraftFromCookies();
    if (savedDraft) {
      if (savedDraft.resume) {
        setResumeDirect(savedDraft.resume);
        if (Array.isArray(savedDraft.resume.codedAnswers) && savedDraft.resume.codedAnswers.length > 0) {
          setCoachStoredAnswers((prev) =>
            prev.length > 0 ? prev : savedDraft.resume.codedAnswers!
          );
        }
      }
      if (savedDraft.targetJob) setTargetJob(savedDraft.targetJob);
      setTemplate(normalizeTemplateId(savedDraft.template));
      if (savedDraft.accentColor) {
        setAccentColor(
          (savedDraft.accentColor as any) === '#065f46' || (savedDraft.accentColor as any) === '#4c1d95'
            ? '#1e3a8a'
            : savedDraft.accentColor
        );
      }
      const hasRealConversation =
        Array.isArray(savedDraft.chatMessages) &&
        (savedDraft.chatMessages.length > 1 ||
          savedDraft.chatMessages.some((m) => m.sender === 'user'));
      if (hasRealConversation) {
        setChatMessages(savedDraft.chatMessages);
      } else if (!savedDraft.resume?.personalInfo?.fullName?.trim()) {
        setCvTimerState({ startMs: null, endMs: null });
        try {
          localStorage.removeItem('spana_cv_timer_v1');
        } catch {
          // ignore
        }
      }
      if (savedDraft.lastSaved) {
        const parsedMs = Date.parse(savedDraft.lastSaved);
        if (!Number.isNaN(parsedMs)) {
          localDraftLastSavedRef.current = parsedMs;
        }
      }
      setRecentDiffNotice('Draft restored from your browser cookie');
      setTimeout(() => setRecentDiffNotice(null), 4000);
    } else {
      setCvTimerState({ startMs: null, endMs: null });
      try {
        localStorage.removeItem('spana_cv_timer_v1');
      } catch {
        // ignore
      }
    }
    setHasHydratedLocalDraft(true);
  }, [setResumeDirect]);

  const isBuildChatActive =
    onboardingStage === null &&
    appMode === 'build' &&
    !isWorkspaceTemplatePickerOpen &&
    !isAdminRoute &&
    !isPrintView &&
    buildTab === 'chat';

  useEffect(() => {
    if (!isBuildChatActive) {
      setIsSpanaHeaderCollapsed(false);
    }
  }, [isBuildChatActive]);

  const hasMeaningfulResume = useCallback((r?: ResumeData | null): boolean => {
    if (!r) return false;
    const p = r.personalInfo;
    return Boolean(
      p?.fullName?.trim() ||
        p?.title?.trim() ||
        p?.email?.trim() ||
        p?.phone?.trim() ||
        r.summary?.trim() ||
        (Array.isArray(r.experience) && r.experience.length > 0) ||
        (Array.isArray(r.education) && r.education.length > 0) ||
        (Array.isArray(r.skills?.technical) && r.skills.technical.length > 0) ||
        (Array.isArray(r.certifications) && r.certifications.length > 0)
    );
  }, []);

  const welcomeBackInjectedRef = useRef<boolean>(false);

  // Spana greets fresh users normally, or acknowledges saved CV progress and offers to fill missing sections or edit
  useEffect(() => {
    if (!hasHydratedLocalDraft || !isBuildChatActive) return;

    const hasActiveSession = (() => {
      try {
        return sessionStorage.getItem('spana_active_chat_session_v1') === '1';
      } catch {
        return false;
      }
    })();

    const savedMeaningful = hasMeaningfulResume(resume);

    if (chatMessages.length === 0) {
      const initialMsg = savedMeaningful
        ? buildSavedProgressGreeting(resume, { source: 'cookie' })
        : defaultInitialMessages[0]
        ? { ...defaultInitialMessages[0], timestamp: Date.now() }
        : null;
      if (!initialMsg) return;
      welcomeBackInjectedRef.current = true;
      try {
        sessionStorage.setItem('spana_active_chat_session_v1', '1');
      } catch {
        // ignore storage errors
      }
      if (initialMsg.text) {
        preloadSpanaTts(initialMsg.text);
      }
      setChatMessages([initialMsg]);
      return;
    }

    if (!hasActiveSession && !welcomeBackInjectedRef.current && savedMeaningful) {
      welcomeBackInjectedRef.current = true;
      try {
        sessionStorage.setItem('spana_active_chat_session_v1', '1');
      } catch {
        // ignore storage errors
      }
      const lastMsg = chatMessages[chatMessages.length - 1];
      const alreadyWelcomeBack =
        lastMsg?.sender === 'assistant' && lastMsg?.questionCode === 'Q_WELCOME_BACK';
      if (!alreadyWelcomeBack) {
        const welcomeBackMsg = buildSavedProgressGreeting(resume, { source: 'cookie' });
        if (welcomeBackMsg.text) {
          preloadSpanaTts(welcomeBackMsg.text);
        }
        setChatMessages((prev) => [...prev, welcomeBackMsg]);
      }
    } else if (!hasActiveSession) {
      try {
        sessionStorage.setItem('spana_active_chat_session_v1', '1');
      } catch {
        // ignore storage errors
      }
    }
  }, [hasHydratedLocalDraft, isBuildChatActive, chatMessages, resume, hasMeaningfulResume]);

  // Save to cookies whenever critical draft state changes
  useEffect(() => {
    const nowIso = new Date().toISOString();
    const draftState: AppDraftState = {
      resume,
      targetJob,
      template,
      accentColor,
      chatMessages,
      lastSaved: nowIso,
    };
    saveDraftToCookies(draftState);
    localDraftLastSavedRef.current = Date.parse(nowIso);
    setAreCookiesActive(hasActiveAppCookies());
    setLastSavedText(authUser || activeFirebaseUid ? 'Saving to account...' : 'Saved to cookie');
  }, [resume, targetJob, template, accentColor, chatMessages]);

  const isCvDoneForTimer = useMemo(() => isResumeCompleted(resume), [resume]);

  useEffect(() => {
    try {
      if (cvTimerState.startMs === null) {
        localStorage.removeItem('spana_cv_timer_v1');
      } else {
        localStorage.setItem('spana_cv_timer_v1', JSON.stringify(cvTimerState));
      }
    } catch {
      // ignore storage errors
    }
  }, [cvTimerState]);

  useEffect(() => {
    if (cvTimerState.startMs !== null && cvTimerState.endMs === null && isCvDoneForTimer) {
      const doneAt = Date.now();
      setCvTimerNowMs(doneAt);
      setCvTimerState((prev) =>
        prev.startMs !== null && prev.endMs === null ? { ...prev, endMs: doneAt } : prev
      );
    }
  }, [cvTimerState.startMs, cvTimerState.endMs, isCvDoneForTimer]);

  useEffect(() => {
    if (cvTimerState.startMs === null || cvTimerState.endMs !== null) return;
    setCvTimerNowMs(Date.now());
    const interval = window.setInterval(() => {
      setCvTimerNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(interval);
  }, [cvTimerState.startMs, cvTimerState.endMs]);

  const cvTimerText = useMemo(() => {
    if (cvTimerState.startMs === null) return '00:00';
    const effectiveEnd = cvTimerState.endMs ?? cvTimerNowMs;
    const totalSeconds = Math.max(0, Math.floor((effectiveEnd - cvTimerState.startMs) / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
  }, [cvTimerState.startMs, cvTimerState.endMs, cvTimerNowMs]);

  // Sync Firebase login state & cross-device account CV progress (Firestore + /api/v1/profile/progress)
  const syncedCloudUidRef = React.useRef<string | null>(null);
  const resumeRef = React.useRef(resume);
  resumeRef.current = resume;
  const touchedSliderKeysRef = React.useRef<Set<string>>(new Set());
  const targetJobRef = React.useRef(targetJob);
  targetJobRef.current = targetJob;
  const templateRef = React.useRef(template);
  templateRef.current = template;
  const accentColorRef = React.useRef(accentColor);
  accentColorRef.current = accentColor;
  const currentFormStepRef = React.useRef(currentFormStep);
  currentFormStepRef.current = currentFormStep;
  const authTokenRef = React.useRef(authToken);
  authTokenRef.current = authToken;
  const authUserRef = React.useRef(authUser);
  authUserRef.current = authUser;
  const [activeFirebaseUid, setActiveFirebaseUid] = useState<string | null>(
    () => firebaseAuth.currentUser?.uid || null
  );
  const [isAccountSynced, setIsAccountSynced] = useState<boolean>(false);



  // Reset CV timer automatically whenever Spana resets to an empty CV and fresh chat
  useEffect(() => {
    if (!hasHydratedLocalDraft) return;
    const hasUserChatReply = chatMessages.some((m) => m.sender === 'user');
    if (!hasUserChatReply && !hasMeaningfulResume(resume)) {
      if (cvTimerState.startMs !== null || cvTimerState.endMs !== null) {
        setCvTimerState({ startMs: null, endMs: null });
      }
    }
  }, [hasHydratedLocalDraft, chatMessages, resume, hasMeaningfulResume, cvTimerState.startMs, cvTimerState.endMs]);

  const persistProgressToAccount = useCallback(
    async (opts?: { keepalive?: boolean }) => {
      const fbUser = firebaseAuth.currentUser;
      const currentAuthUser = authUserRef.current;
      const targetUid = fbUser?.uid || currentAuthUser?.uid;
      if (!targetUid) return;

      const payload = {
        email: fbUser?.email || currentAuthUser?.email || '',
        displayName: fbUser?.displayName || currentAuthUser?.fullName || undefined,
        template: templateRef.current,
        accentColor: accentColorRef.current,
        resume: resumeRef.current,
        targetJob: targetJobRef.current,
        currentFormStep: currentFormStepRef.current,
      };

      const tasks: Promise<unknown>[] = [];

      if (fbUser && !opts?.keepalive) {
        tasks.push(
          saveCandidateProfileToFirestore(fbUser.uid, payload).catch((err) => {
            console.warn('Firestore profile sync fallback to backend:', err);
          })
        );
      }

      if (currentAuthUser || authTokenRef.current) {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (authTokenRef.current) {
          headers.Authorization = `Bearer ${authTokenRef.current}`;
        }
        tasks.push(
          fetch('/api/v1/profile/progress', {
            method: 'PUT',
            credentials: 'include',
            keepalive: Boolean(opts?.keepalive),
            headers,
            body: JSON.stringify({
              resume: payload.resume,
              targetJob: payload.targetJob,
              template: payload.template,
              accentColor: payload.accentColor,
              currentFormStep: payload.currentFormStep,
            }),
          }).catch(() => {
            // ignore offline transient failures
          })
        );
      }

      if (tasks.length > 0) {
        await Promise.allSettled(tasks);
        setIsAccountSynced(true);
        setLastSavedText('Saved to account');
      }
    },
    []
  );

  const restoreProgressFromAccount = useCallback(
    async (uid: string) => {
      if (!uid || syncedCloudUidRef.current === uid) return;
      syncedCloudUidRef.current = uid;

      type CloudCandidateSnapshot = {
        resume?: ResumeData;
        targetJob?: TargetJob;
        template?: TemplateId;
        accentColor?: AccentColor;
        currentFormStep?: number;
        updatedAtMs: number;
      };

      const candidates: CloudCandidateSnapshot[] = [];

      const fbUser = firebaseAuth.currentUser;
      if (fbUser && fbUser.uid === uid) {
        try {
          const fsProfile = await loadCandidateProfileFromFirestore(uid);
          if (fsProfile?.resume) {
            const ms = fsProfile.updatedAtIso ? Date.parse(fsProfile.updatedAtIso) : 0;
            candidates.push({
              resume: fsProfile.resume,
              targetJob: fsProfile.targetJob,
              template: fsProfile.template,
              accentColor: fsProfile.accentColor,
              currentFormStep: fsProfile.currentFormStep,
              updatedAtMs: Number.isNaN(ms) ? 0 : ms,
            });
          }
        } catch {
          // fallback to server progress endpoint
        }
      }

      try {
        const headers: Record<string, string> = {};
        if (authTokenRef.current) headers.Authorization = `Bearer ${authTokenRef.current}`;
        const res = await fetch('/api/v1/profile/progress', {
          credentials: 'include',
          headers,
        });
        if (res.ok) {
          const data = await res.json().catch(() => null);
          const sp = data?.savedProgress;
          if (sp?.resume) {
            const ms = sp.updatedAt ? Date.parse(String(sp.updatedAt)) : 0;
            candidates.push({
              resume: sp.resume as ResumeData,
              targetJob: sp.targetJob as TargetJob | undefined,
              template: sp.template as TemplateId | undefined,
              accentColor: sp.accentColor as AccentColor | undefined,
              currentFormStep: typeof sp.currentFormStep === 'number' ? sp.currentFormStep : undefined,
              updatedAtMs: Number.isNaN(ms) ? 0 : ms,
            });
          }
        }
      } catch {
        // ignore transient network errors
      }

      const bestCloud = candidates
        .filter((c) => c.resume && hasMeaningfulResume(c.resume))
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs)[0];

      const currentLocal = resumeRef.current;
      const localPopulated = hasMeaningfulResume(currentLocal);
      const cloudIsNewer = Boolean(
        bestCloud && bestCloud.updatedAtMs > 0 && bestCloud.updatedAtMs > localDraftLastSavedRef.current + 2000
      );

      if (bestCloud?.resume && (!localPopulated || cloudIsNewer)) {
        setResumeDirect(bestCloud.resume);
        if (Array.isArray(bestCloud.resume.codedAnswers) && bestCloud.resume.codedAnswers.length > 0) {
          setCoachStoredAnswers(bestCloud.resume.codedAnswers.slice(-80));
        }
        if (bestCloud.targetJob) {
          setTargetJob(bestCloud.targetJob);
        }
        if (bestCloud.template) {
          setTemplate(normalizeTemplateId(bestCloud.template));
        }
        if (bestCloud.accentColor) {
          setAccentColor(bestCloud.accentColor);
        }
        if (typeof bestCloud.currentFormStep === 'number' && bestCloud.currentFormStep >= 1) {
          setCurrentFormStep(Math.min(FORM_STEPS.length, Math.max(1, bestCloud.currentFormStep)));
        }
        setIsAccountSynced(true);
        setLastSavedText('Saved to account');
        setRecentDiffNotice('Progress restored from your account');
        setTimeout(() => setRecentDiffNotice(null), 4000);

        if (hasMeaningfulResume(bestCloud.resume)) {
          const welcomeMsg = buildSavedProgressGreeting(bestCloud.resume, { source: 'account' });
          welcomeBackInjectedRef.current = true;
          try {
            sessionStorage.setItem('spana_active_chat_session_v1', '1');
          } catch {
            // ignore storage errors
          }
          if (welcomeMsg.text) {
            preloadSpanaTts(welcomeMsg.text);
          }
          setChatMessages((prev) => {
            const hasUserMessages = prev.some((m) => m.sender === 'user');
            if (prev.length === 0 || (!hasUserMessages && prev.length <= 1)) {
              return [welcomeMsg];
            }
            const last = prev[prev.length - 1];
            if (last?.sender === 'assistant' && last?.questionCode === 'Q_WELCOME_BACK') {
              return [...prev.slice(0, -1), welcomeMsg];
            }
            return [...prev, welcomeMsg];
          });
        }
      } else if (localPopulated) {
        // User drafted locally first, then logged in — push immediately to account
        await persistProgressToAccount();
      }
    },
    [hasMeaningfulResume, persistProgressToAccount, setResumeDirect]
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(firebaseAuth, async (fbUser) => {
      if (!fbUser) {
        setActiveFirebaseUid(null);
        return;
      }

      setActiveFirebaseUid(fbUser.uid);

      // Hydrate backend session cookie/token if needed (skip if AuthModal popup sign-in is handling it)
      if (!authTokenRef.current && !isFirebasePopupSignInInProgress()) {
        try {
          const idToken = await fbUser.getIdToken();
          const res = await fetch('/api/v1/auth/firebase', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              idToken,
              fullName: fbUser.displayName || undefined,
            }),
          });
          if (res.ok) {
            const data = await res.json().catch(() => null);
            if (data?.user && data?.token) {
              handleAuthSuccess(data.user as AuthUser, String(data.token));
            }
          }
        } catch {
          // ignore transient sync error
        }
      }

      await restoreProgressFromAccount(fbUser.uid);
    });

    return () => unsubscribe();
  }, [handleAuthSuccess, restoreProgressFromAccount]);

  // Also restore progress if backend session authenticated without Firebase SDK triggering first
  useEffect(() => {
    if (authUser?.uid) {
      restoreProgressFromAccount(authUser.uid);
    } else if (!activeFirebaseUid) {
      setIsAccountSynced(false);
    }
  }, [authUser?.uid, activeFirebaseUid, restoreProgressFromAccount]);

  // Load active public vacancies directly from Firestore on boot without requiring admin or login
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const fbVacancies = await listScrapedVacanciesFromFirestore();
        if (cancelled || !Array.isArray(fbVacancies) || fbVacancies.length === 0) return;
        const converted: JobVacancy[] = fbVacancies
          .filter((raw) => {
            if (!raw || !raw.id) return false;
            const url = String(raw.sourceUrl || raw.postingUrl || raw.applicationUrl || '').trim();
            return isDirectJobApplicationUrl(url);
          })
          .map((raw) => {
            const url = String(raw.sourceUrl || raw.postingUrl || raw.applicationUrl || '').trim();
            const company = String(raw.analysis?.employer || raw.departmentOrCompany || raw.company || 'Employer').trim();
            const rawTitle = String(raw.analysis?.job_title || raw.jobTitle || raw.title || 'Vacancy').trim();
            const cleanTitle = cleanVacancyTitle(rawTitle, company) || rawTitle;
            const requirements = Array.isArray(raw.mandatoryQualifications) && raw.mandatoryQualifications.length > 0
              ? raw.mandatoryQualifications
              : Array.isArray(raw.requiredQualifications)
              ? raw.requiredQualifications
              : [];
            const responsibilities = Array.isArray(raw.duties) ? raw.duties : [];
            const skills = Array.isArray(raw.skills) ? raw.skills : [];
            const minQual =
              raw.minimumQualification ||
              raw.deducedRequirements?.minimumQualification ||
              raw.educationRequired ||
              '';
            return {
              id: String(raw.id),
              title: cleanTitle,
              company,
              recruiterName: `${company} Careers`,
              recruiterRole: 'Talent Acquisition',
              city: String(raw.location || raw.province || 'South Africa').trim(),
              province: String(raw.province || 'South Africa').trim(),
              industry: String(raw.industry || 'General').trim(),
              workType: 'On-site',
              employmentType: String(raw.employmentType || 'Not specified').trim(),
              jobLevel: 'Mid-level',
              salaryRange: String(raw.salary || 'Market Related (ZAR)').trim(),
              experienceRequired: String(raw.experienceRequired || '').trim(),
              educationRequired: String(minQual || raw.educationRequired || '').trim(),
              minimumQualification: minQual ? String(minQual) : undefined,
              licenseRequired: String(raw.licenseRequired || '').trim(),
              skills,
              requiredSkills: skills,
              niceToHaveSkills: Array.isArray(raw.preferredSkills) ? raw.preferredSkills : [],
              advantageousRequirements: Array.isArray(raw.advantageousRequirements) ? raw.advantageousRequirements : [],
              description: sanitizeVacancyText(String(raw.description || '')),
              responsibilities: responsibilities.map((r: unknown) => sanitizeVacancyText(String(r || ''))).filter(Boolean),
              requirements: requirements.map((r: unknown) => sanitizeVacancyText(String(r || ''))).filter(Boolean),
              postedDate: String(raw.scrapedAt || 'Recently posted'),
              closingDate: raw.analysis?.closing_date || raw.closingDate || undefined,
              referenceNumber: raw.referenceNumber ? String(raw.referenceNumber) : undefined,
              department: raw.department ? String(raw.department) : undefined,
              institution: raw.institution ? String(raw.institution) : undefined,
              directorate: raw.directorate ? String(raw.directorate) : undefined,
              numberOfPosts: raw.numberOfPosts ? String(raw.numberOfPosts) : undefined,
              enquiries: raw.enquiries ? String(raw.enquiries) : undefined,
              notes: Array.isArray(raw.notes) ? raw.notes : undefined,
              contradictions: Array.isArray(raw.contradictions) ? raw.contradictions : undefined,
              applicationUrl: url,
              sourceUrl: url,
              originalText: typeof raw.originalText === 'string' ? raw.originalText : undefined,
              originalTextSource: raw.originalTextSource,
              sourceScrapedAt: raw.sourceScrapedAt,
              analysis: raw.analysis,
              qualificationsUnclear: raw.qualificationsUnclear,
              deducedRequirements: raw.deducedRequirements,
              extractedParameters: raw.extractedParameters,
              qualificationRequirements: raw.qualificationRequirements,
              isExternal: true,
              isSouthAfrican: true,
            } as JobVacancy;
          });
        if (cancelled || converted.length === 0) return;
        writeOfflineVacanciesCache(converted);
        setSharedVacancies((prev) =>
          mergeVacanciesPreservingParsedData(
            prev.length > 0 ? prev : converted,
            [converted, prev]
          )
        );
      } catch {
        // Non-blocking fallback when offline or Firestore rules reject guest read
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const adminFirestoreSyncedRef = React.useRef<string | null>(null);
  useEffect(() => {
    const isAdminUser = Boolean(authUser && (authUser.role === 'admin' || authUser.isMasterAdmin));
    if (!isAdminUser || !activeFirebaseUid || adminFirestoreSyncedRef.current === activeFirebaseUid) {
      return;
    }
    void (async () => {
      try {
        const [fbTargets, fbVacancies] = await Promise.all([
          listAdminScraperTargetsFromFirestore(),
          listScrapedVacanciesFromFirestore(),
        ]);
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (authTokenRef.current) headers.Authorization = `Bearer ${authTokenRef.current}`;
        const res = await fetch('/api/scraper/sync-from-firestore', {
          method: 'POST',
          headers,
          credentials: 'include',
          body: JSON.stringify({ targets: fbTargets, vacancies: fbVacancies }),
        });
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data?.missingTargetsForFirestore)) {
            for (const mt of data.missingTargetsForFirestore) {
              await saveAdminScraperTargetToFirestore(mt);
            }
          }
          if (Array.isArray(data?.missingVacanciesForFirestore) && data.missingVacanciesForFirestore.length > 0) {
            await saveScrapedVacanciesBatchToFirestore(data.missingVacanciesForFirestore);
          }
          adminFirestoreSyncedRef.current = activeFirebaseUid;
        }
      } catch (err) {
        console.warn('Admin Firestore sync retry scheduled:', err);
      }
    })();
  }, [authUser, activeFirebaseUid]);

  // Debounced save to account (Firestore /profiles/{uid} + /api/v1/profile/progress) whenever signed-in user updates progress
  useEffect(() => {
    const targetUid = firebaseAuth.currentUser?.uid || authUser?.uid;
    if (!targetUid) return;

    const timer = window.setTimeout(() => {
      void persistProgressToAccount();
    }, 1000);

    return () => window.clearTimeout(timer);
  }, [activeFirebaseUid, authUser?.uid, resume, targetJob, template, accentColor, currentFormStep, persistProgressToAccount]);

  // Flush-save account progress when tab hides/closes so no keystrokes are lost across devices
  useEffect(() => {
    const targetUid = firebaseAuth.currentUser?.uid || authUser?.uid;
    if (!targetUid) return;

    const flushOnExit = () => {
      void persistProgressToAccount({ keepalive: true });
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushOnExit();
      }
    };
    window.addEventListener('pagehide', flushOnExit);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('pagehide', flushOnExit);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [activeFirebaseUid, authUser?.uid, persistProgressToAccount]);

  const ackNotificationsOnServer = useCallback(
    async (notifiedIds: string[], dismissedIds: string[], keepalive = false) => {
      const uid = authUser?.uid;
      if (!uid) return;

      for (const id of notifiedIds) notifiedIdsRef.current.add(id);
      for (const id of dismissedIds) dismissedIdsRef.current.add(id);

      try {
        localStorage.setItem(
          `spana_notif_v1_${uid}`,
          JSON.stringify({
            notifiedIds: Array.from(notifiedIdsRef.current).slice(-500),
            dismissedIds: Array.from(dismissedIdsRef.current).slice(-500),
            lastOnlineAt: new Date().toISOString(),
          })
        );
      } catch {
        // ignore storage failures
      }

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authTokenRef.current) {
        headers.Authorization = `Bearer ${authTokenRef.current}`;
      }

      try {
        await fetch('/api/v1/profile/notifications/ack', {
          method: 'POST',
          credentials: 'include',
          keepalive,
          headers,
          body: JSON.stringify({ notifiedIds, dismissedIds }),
        });
      } catch {
        // ignore transient network errors
      }
    },
    [authUser?.uid]
  );

  // On login: check matched open jobs missed while offline (shows only jobs that have not closed yet)
  useEffect(() => {
    const uid = authUser?.uid;
    if (!uid) return;
    if (offlineCheckDoneForUidRef.current === uid) return;

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      if (cancelled || offlineCheckDoneForUidRef.current === uid) return;

      const currentResume = resumeRef.current;
      const cvReady = isResumeCompleted(currentResume);

      // Load local fallback notification history first
      try {
        const rawLocal = localStorage.getItem(`spana_notif_v1_${uid}`);
        if (rawLocal) {
          const parsed = JSON.parse(rawLocal);
          if (Array.isArray(parsed?.notifiedIds)) {
            parsed.notifiedIds.forEach((id: string) => notifiedIdsRef.current.add(String(id)));
          }
          if (Array.isArray(parsed?.dismissedIds)) {
            parsed.dismissedIds.forEach((id: string) => dismissedIdsRef.current.add(String(id)));
          }
        }
      } catch {
        // ignore
      }

      const headers: Record<string, string> = {};
      if (authTokenRef.current) headers.Authorization = `Bearer ${authTokenRef.current}`;

      let serverLastOnline: string | null = null;
      try {
        const stateRes = await fetch('/api/v1/profile/notifications', {
          credentials: 'include',
          headers,
        });
        if (stateRes.ok) {
          const stateData = await safeTryParseJson<any>(stateRes);
          serverLastOnline = stateData?.lastOnlineAt || null;
          if (Array.isArray(stateData?.notifiedVacancyIds)) {
            stateData.notifiedVacancyIds.forEach((id: string) => notifiedIdsRef.current.add(String(id)));
          }
          if (Array.isArray(stateData?.dismissedVacancyIds)) {
            stateData.dismissedVacancyIds.forEach((id: string) => dismissedIdsRef.current.add(String(id)));
          }
          if (Array.isArray(stateData?.recentSentVacancyIds)) {
            stateData.recentSentVacancyIds.forEach((id: string) => recentSentIdsRef.current.add(String(id)));
          }
          if (Array.isArray(stateData?.sentVacancyCanonicalKeys)) {
            stateData.sentVacancyCanonicalKeys.forEach((k: string) => sentCanonicalKeysRef.current.add(String(k)));
          }
          if (typeof stateData?.sendsTodayCount === 'number') {
            sendsTodayRef.current = stateData.sendsTodayCount;
            sendsTodayDateRef.current = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Johannesburg' });
          } else if (typeof stateData?.sendsTodaySast === 'number') {
            sendsTodayRef.current = stateData.sendsTodaySast;
            sendsTodayDateRef.current = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Johannesburg' });
          }
        }
      } catch {
        // fallback to localStorage history
      }

      if (cancelled) return;
      offlineCheckDoneForUidRef.current = uid;

      if (!cvReady) {
        ackNotificationsOnServer([], []);
        return;
      }

      try {
        const matchRes = await fetch('/api/vacancies/live', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            resume: currentResume,
            matchesOnly: true,
            activeOnly: true,
            limit: 50,
          }),
        });
        if (!matchRes.ok || cancelled) return;
        const matchData = await safeTryParseJson<any>(matchRes);
        const openMatched: JobVacancy[] = Array.isArray(matchData?.vacancies)
          ? matchData.vacancies.filter(isVacancyAlertEligible)
          : [];

        for (const v of openMatched) {
          knownSessionMatchIdsRef.current.add(v.id);
        }

        const unseenOpen = openMatched.filter((v) => {
          const canonicalKey = getClientVacancyCanonicalKey(v);
          return (
            !notifiedIdsRef.current.has(v.id) &&
            !dismissedIdsRef.current.has(v.id) &&
            !recentSentIdsRef.current.has(v.id) &&
            !sentCanonicalKeysRef.current.has(`id:${v.id}`) &&
            !sentCanonicalKeysRef.current.has(canonicalKey)
          );
        });

        const todaySast = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Johannesburg' });
        const sendsToday = sendsTodayDateRef.current === todaySast ? sendsTodayRef.current : 0;
        const maxSendsForFrequency = authUser?.jobMatchFrequency === 'realtime' ? 50 : 1;

        if (!authUser?.jobMatchOptOut && unseenOpen.length > 0 && sendsToday < maxSendsForFrequency && !cancelled) {
          setMissedLastOnlineAt(serverLastOnline);
          setMissedOfflineMatches(unseenOpen);
        } else {
          ackNotificationsOnServer([], []);
        }
      } catch {
        // ignore transient errors
      }
    }, 650);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [authUser?.uid, authUser?.jobMatchFrequency, authUser?.jobMatchOptOut, resume, ackNotificationsOnServer]);

  // Active browser session watcher: enforces user-selected frequency (every 2 days default / daily / realtime / weekly) & 5-day cooldown
  const checkNewSessionMatches = useCallback(async () => {
    const uid = authUser?.uid;
    if (!uid || authUser?.jobMatchOptOut || offlineCheckDoneForUidRef.current !== uid) return;
    const currentResume = resumeRef.current;
    if (!isResumeCompleted(currentResume)) return;

    const todaySast = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Johannesburg' });
    if (sendsTodayDateRef.current !== todaySast) {
      sendsTodayDateRef.current = todaySast;
      sendsTodayRef.current = 0;
    }
    const maxSendsForFrequency = authUser?.jobMatchFrequency === 'realtime' ? 50 : 1;
    if (sendsTodayRef.current >= maxSendsForFrequency) return;

    try {
      const res = await fetch('/api/vacancies/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resume: currentResume,
          matchesOnly: true,
          activeOnly: true,
          limit: 50,
        }),
      });
      if (!res.ok) return;
      const data = await safeTryParseJson<any>(res);
      const openMatched: JobVacancy[] = Array.isArray(data?.vacancies)
        ? data.vacancies.filter(isVacancyAlertEligible)
        : [];

      const brandNew = openMatched.filter((v) => {
        const canonicalKey = getClientVacancyCanonicalKey(v);
        return (
          !knownSessionMatchIdsRef.current.has(v.id) &&
          !notifiedIdsRef.current.has(v.id) &&
          !dismissedIdsRef.current.has(v.id) &&
          !recentSentIdsRef.current.has(v.id) &&
          !sentCanonicalKeysRef.current.has(`id:${v.id}`) &&
          !sentCanonicalKeysRef.current.has(canonicalKey)
        );
      });

      if (brandNew.length > 0) {
        for (const v of brandNew) {
          knownSessionMatchIdsRef.current.add(v.id);
        }
        setAutoSendMatches((prev) => {
          const existingIds = new Set(prev.map((p) => p.id));
          const additions = brandNew.filter((b) => !existingIds.has(b.id));
          return additions.length > 0 ? [...prev, ...additions] : prev;
        });
      }
    } catch {
      // ignore transient network errors
    }
  }, [authUser?.uid, authUser?.jobMatchFrequency, authUser?.jobMatchOptOut]);

  useEffect(() => {
    if (!authUser?.uid) return;
    const interval = window.setInterval(() => {
      checkNewSessionMatches();
    }, 30 * 60_000);
    return () => window.clearInterval(interval);
  }, [authUser?.uid, checkNewSessionMatches]);

  useEffect(() => {
    if (!authUser?.uid || offlineCheckDoneForUidRef.current !== authUser.uid) return;
    const timer = window.setTimeout(() => {
      checkNewSessionMatches();
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [authUser?.uid, resume, sharedVacancies.length, checkNewSessionMatches]);

  const sendMatchedJobsViaServer = useCallback(
    async (jobs: JobVacancy[], signal?: AbortSignal, manual = false) => {
      const activeJobs = jobs.filter((j) => {
        if (!isVacancyActive(j.closingDate)) return false;
        if (recentSentIdsRef.current.has(j.id)) return false;
        if (sentCanonicalKeysRef.current.has(`id:${j.id}`)) return false;
        if (sentCanonicalKeysRef.current.has(getClientVacancyCanonicalKey(j))) return false;
        if (j.matchBreakdown?.qualificationGateHalted) return false;
        if (j.matchBreakdown?.applyFourSections?.prerequisitesPassed === false) return false;
        if (typeof j.matchBreakdown?.score === 'number' && Math.round(j.matchBreakdown.score) < 50) {
          return false;
        }
        return true;
      });
      if (activeJobs.length === 0) return;
      if (signal?.aborted) {
        throw new DOMException('Job match sending was cancelled.', 'AbortError');
      }

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authTokenRef.current) {
        headers.Authorization = `Bearer ${authTokenRef.current}`;
      }

      const payloadMatches = activeJobs.map((job) => ({
        id: job.id,
        title: job.title,
        company: job.company,
        city: job.city,
        province: job.province,
        closingDate: job.closingDate,
        salaryDisplay:
          job.showSalaryOnListing !== false ? job.verifiedSalaryDisplay || job.salaryRange || '' : '',
        matchScore: job.matchBreakdown?.score,
        prerequisitesPassed:
          job.matchBreakdown?.qualificationGateHalted
            ? false
            : job.matchBreakdown?.applyFourSections?.prerequisitesPassed ?? true,
        applicationUrl: job.applicationUrl,
      }));

      const res = await fetch('/api/v1/notifications/send-matched-jobs', {
        method: 'POST',
        credentials: 'include',
        headers,
        signal,
        body: JSON.stringify({
          matches: payloadMatches,
          manual,
          recipientName: authUserRef.current?.fullName || resumeRef.current?.personalInfo?.fullName,
          fallbackEmail: resumeRef.current?.personalInfo?.email || undefined,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Could not send matched jobs email.');
      }

      const todaySast = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Johannesburg' });
      sendsTodayDateRef.current = todaySast;
      if (typeof data?.sendsTodayCount === 'number') {
        sendsTodayRef.current = data.sendsTodayCount;
      } else if (typeof data?.sendsTodaySast === 'number') {
        sendsTodayRef.current = data.sendsTodaySast;
      } else if (!data?.skipped && !data?.skippedDailyLimit && !data?.skippedNoNewPositions) {
        sendsTodayRef.current = sendsTodayRef.current + 1;
      }
      if (!data?.skipped && !data?.skippedDailyLimit && !data?.skippedNoNewPositions) {
        activeJobs.forEach((j) => {
          recentSentIdsRef.current.add(j.id);
          sentCanonicalKeysRef.current.add(`id:${j.id}`);
          sentCanonicalKeysRef.current.add(getClientVacancyCanonicalKey(j));
        });
        if (Array.isArray(data?.sentVacancyCanonicalKeys)) {
          data.sentVacancyCanonicalKeys.forEach((k: string) => sentCanonicalKeysRef.current.add(String(k)));
        }
      }
    },
    []
  );

  // Periodic lastOnlineAt heartbeat & clean pagehide tracking
  useEffect(() => {
    if (!authUser?.uid) return;
    const heartbeat = window.setInterval(() => {
      ackNotificationsOnServer([], []);
    }, 60_000);
    const handlePageHide = () => {
      ackNotificationsOnServer([], [], true);
    };
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.clearInterval(heartbeat);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [authUser?.uid, ackNotificationsOnServer]);

  // Periodically check active cookies (so clearing browser cookies reflects Red immediately)
  useEffect(() => {
    const checkCookies = () => setAreCookiesActive(hasActiveAppCookies());
    window.addEventListener('focus', checkCookies);
    const interval = window.setInterval(checkCookies, 3000);
    return () => {
      window.removeEventListener('focus', checkCookies);
      window.clearInterval(interval);
    };
  }, []);

  // Real-time ATS & Tailoring Audit calculation
  const atsAudit = useMemo(() => {
    return runAtsAudit(resume, targetJob);
  }, [resume, targetJob]);

  const activeTemplateLabel = useMemo(
    () => TEMPLATES.find((t) => t.id === template)?.name || template,
    [template]
  );

  const handleStartBuildingFromWelcome = (chosenTemplate: TemplateId) => {
    userManuallyNavigatedRef.current = true;
    didUserStartSessionEditRef.current = true;
    unlockSpanaAudio();
    setTemplate(chosenTemplate);
    setAppMode('build');
    setIsPrintView(false);
    setBuildTab('chat');
    setCurrentFormStep(1);
    setOnboardingStage(null);
    markVisitedAppCookie();
    setAreCookiesActive(hasActiveAppCookies());
    let shouldShowTutorial = false;
    try {
      if (!localStorage.getItem('spana_tutorial_seen_v1')) {
        shouldShowTutorial = true;
        localStorage.setItem('spana_tutorial_seen_v1', '1');
      }
    } catch {
      // ignore
    }
    setTutorialStep(shouldShowTutorial ? 0 : null);
  };

  const handleAcknowledgeCookieNotice = () => {
    setShowCookieNotice(false);
    markCookieNoticeAcknowledgedCookie();
    markVisitedAppCookie();
    setAreCookiesActive(hasActiveAppCookies());
  };

  useEffect(() => {
    const trimmed = coachStoredAnswers.slice(-80);
    try {
      localStorage.setItem('spana_coach_answers_v1', JSON.stringify(trimmed));
    } catch {
      // ignore storage quota errors
    }
    setResumeDirect((prev) => {
      const prevLen = Array.isArray(prev.codedAnswers) ? prev.codedAnswers.length : 0;
      if (prevLen === 0 && trimmed.length === 0) return prev;
      const prevJson = JSON.stringify(prev.codedAnswers || []);
      const nextJson = JSON.stringify(trimmed);
      if (prevJson === nextJson) return prev;
      return {
        ...prev,
        codedAnswers: trimmed,
      };
    });
  }, [coachStoredAnswers, setResumeDirect]);

  const pendingCoachQueueRef = useRef<CoachStoredAnswer[]>([]);
  const deepCoachQueueRef = useRef<CoachStoredAnswer[]>([]);
  const deepDrainTimerRef = useRef<number | null>(null);
  const isBgWorkerRunningRef = useRef<boolean>(false);
  const isDeepWorkerRunningRef = useRef<boolean>(false);
  const pendingClarificationsRef = useRef<CoachClarificationPrompt[]>([]);
  const askedClarificationIdsRef = useRef<Set<string>>(new Set());
  const isProcessingRef = useRef<boolean>(false);
  isProcessingRef.current = isProcessing;
  const chatMessagesRef = useRef<ChatMessage[]>(chatMessages);
  chatMessagesRef.current = chatMessages;
  const coachStoredAnswersRef = useRef<CoachStoredAnswer[]>(coachStoredAnswers);
  coachStoredAnswersRef.current = coachStoredAnswers;
  const chatTurnSeqRef = useRef<number>(0);

  useEffect(() => {
    return () => {
      if (deepDrainTimerRef.current) {
        window.clearTimeout(deepDrainTimerRef.current);
      }
    };
  }, []);

  const mergeCoachResumePatch = useCallback(
    (
      prev: ResumeData,
      up: any,
      opts?: { removedEducationIds?: string[]; diffActions?: string[] }
    ): ResumeData => {
      if (!up || typeof up !== 'object') return prev;

      const mergedPersonalInfo = { ...prev.personalInfo };
      if (up.personalInfo && typeof up.personalInfo === 'object') {
        for (const [key, val] of Object.entries(up.personalInfo)) {
          if (val !== undefined && val !== null && String(val).trim() !== '') {
            (mergedPersonalInfo as any)[key] = typeof val === 'boolean' ? val : String(val).trim();
          }
        }
      }

      const mergedExperience = (Array.isArray(up.experience) && up.experience.length > 0)
        ? up.experience.map((exp: any, i: number) => {
            const prevExp =
              (exp.id ? prev.experience.find((p) => p.id === exp.id) : undefined) ||
              prev.experience.find(
                (p) =>
                  String(p.company || '').trim().toLowerCase() === String(exp.company || '').trim().toLowerCase() &&
                  String(p.role || '').trim().toLowerCase() === String(exp.role || '').trim().toLowerCase()
              );
            const presentRegex = /^(present|current|currently|now|ongoing|till\s*date|to\s*date|still\s*working)$/i;
            let startDate = String(exp.startDate ?? prevExp?.startDate ?? '').trim();
            let rawEndDate = exp.endDate !== undefined ? String(exp.endDate || '').trim() : String(prevExp?.endDate ?? '').trim();
            if (startDate && !exp.endDate) {
              const rangeMatch = startDate.match(/^(.+?)\s*(?:–|—|-|\bto\b)\s*(.+)$/i);
              if (rangeMatch && rangeMatch[1].trim() && rangeMatch[2].trim()) {
                startDate = rangeMatch[1].trim();
                rawEndDate = rangeMatch[2].trim();
              }
            }
            const endLooksPresent = presentRegex.test(rawEndDate);
            const isCurrent =
              exp.isCurrent === true ||
              (exp.isCurrent === undefined && (endLooksPresent || Boolean(prevExp?.isCurrent))) ||
              (exp.isCurrent === false && endLooksPresent && !rawEndDate);
            const resolvedCurrent =
              exp.isCurrent === false && rawEndDate && !endLooksPresent
                ? false
                : Boolean(isCurrent || endLooksPresent);
            const endDate = resolvedCurrent ? 'Present' : rawEndDate;
            return {
              id: exp.id || prevExp?.id || `exp-${Date.now()}-${i}`,
              company: exp.company || prevExp?.company || '',
              role: exp.role || prevExp?.role || '',
              location: exp.location || prevExp?.location || '',
              reference: exp.reference || prevExp?.reference || '',
              referenceName: exp.referenceName || prevExp?.referenceName || '',
              referencePosition: exp.referencePosition || prevExp?.referencePosition || '',
              referenceContact: exp.referenceContact || prevExp?.referenceContact || '',
              startDate,
              endDate,
              isCurrent: resolvedCurrent,
              highlights: Array.isArray(exp.highlights)
                ? exp.highlights.filter((h: any) => Boolean(h && String(h).trim()))
                : (prevExp?.highlights || []),
            };
          })
        : prev.experience;

      const isExplicitSkillReplace = Array.isArray(opts?.diffActions) && opts!.diffActions.includes('Updated Skills list');
      const mergedSkills = {
        technical: isExplicitSkillReplace
          ? (Array.isArray(up.skills?.technical) ? up.skills.technical : [])
          : Array.from(
              new Set(
                [
                  ...(Array.isArray(prev.skills?.technical) ? prev.skills.technical : []),
                  ...(Array.isArray(up.skills?.technical) ? up.skills.technical : []),
                ]
                  .map((s) => String(s || '').trim())
                  .filter(Boolean)
              )
            ),
        tools: Array.from(
          new Set(
            [
              ...(Array.isArray(prev.skills?.tools) ? prev.skills.tools : []),
              ...(Array.isArray(up.skills?.tools) ? up.skills.tools : []),
            ]
              .map((s) => String(s || '').trim())
              .filter(Boolean)
          )
        ),
        soft: isExplicitSkillReplace
          ? (Array.isArray(up.skills?.soft) ? up.skills.soft : [])
          : Array.from(
              new Set(
                [
                  ...(Array.isArray(prev.skills?.soft) ? prev.skills.soft : []),
                  ...(Array.isArray(up.skills?.soft) ? up.skills.soft : []),
                ]
                  .map((s) => String(s || '').trim())
                  .filter(Boolean)
              )
            ),
        levels: (() => {
          const merged: Record<string, number> = {
            ...(up.skills?.levels || {}),
            ...(prev.skills?.levels || {}),
          };
          if (up.skills?.levels && typeof up.skills.levels === 'object') {
            for (const [k, v] of Object.entries(up.skills.levels)) {
              if (typeof v === 'number' && Number.isFinite(v)) {
                const prevVal = prev.skills?.levels?.[k];
                if (
                  prevVal === undefined ||
                  (prevVal === 80 && v !== 80 && !touchedSliderKeysRef.current.has(`skill:${k.toLowerCase()}`))
                ) {
                  merged[k] = v;
                }
              }
            }
          }
          return merged;
        })(),
        years: {
          ...(prev.skills?.years || {}),
          ...(up.skills?.years || {}),
        },
      };

      const removedEduSet = new Set(
        Array.isArray(opts?.removedEducationIds) ? opts!.removedEducationIds.map((id) => String(id)) : []
      );
      const eduSignature = (e: any) =>
        [
          String(e?.level || '').trim().toLowerCase(),
          String(e?.institution || '').trim().toLowerCase(),
          String(e?.highestLevelObtained || '').trim().toLowerCase(),
          String(e?.qualificationLevel || '').trim().toLowerCase(),
          String(e?.course || e?.degree || '').trim().toLowerCase(),
          String(e?.graduationDate || '').trim().toLowerCase(),
        ].join('|');

      const mergedEducation = (() => {
        const prevEdus = (Array.isArray(prev.education) ? prev.education : []).filter(
          (p) => !removedEduSet.has(String(p?.id || ''))
        );
        const upEdus = Array.isArray(up.education) ? up.education : [];
        if (upEdus.length === 0) {
          return prevEdus;
        }
        const matchedPrevIds = new Set<string>();
        const mergedList = upEdus.map((edu: any, i: number) => {
          const sig = eduSignature(edu);
          const prevEdu =
            (edu.id ? prevEdus.find((p) => p.id === edu.id) : undefined) ||
            prevEdus.find((p) => eduSignature(p) === sig);
          if (prevEdu?.id) matchedPrevIds.add(prevEdu.id);
          return {
            ...(prevEdu || {}),
            id: edu.id || prevEdu?.id || `edu-${Date.now()}-${i}`,
            level: edu.level || prevEdu?.level || 'Tertiary',
            tertiaryType: edu.tertiaryType || prevEdu?.tertiaryType || '',
            qualificationLevel: edu.qualificationLevel || prevEdu?.qualificationLevel || '',
            highestLevelObtained: edu.highestLevelObtained || prevEdu?.highestLevelObtained || '',
            institution: edu.institution || prevEdu?.institution || '',
            degree: edu.degree || prevEdu?.degree || '',
            course: edu.course || prevEdu?.course || '',
            stream: edu.stream || prevEdu?.stream || '',
            major: edu.major || prevEdu?.major || '',
            field: edu.field || prevEdu?.field || '',
            graduationDate: edu.graduationDate || prevEdu?.graduationDate || '',
            enrollmentStatus: edu.enrollmentStatus || prevEdu?.enrollmentStatus || 'completed',
            endorsement: edu.endorsement || prevEdu?.endorsement || '',
            subjects:
              Array.isArray(edu.subjects) && edu.subjects.length > 0
                ? edu.subjects
                : Array.isArray(prevEdu?.subjects)
                ? prevEdu.subjects
                : [],
            ncvFundamentals: Array.isArray(edu.ncvFundamentals)
              ? edu.ncvFundamentals
              : prevEdu?.ncvFundamentals,
            listModules: typeof edu.listModules === 'boolean' ? edu.listModules : prevEdu?.listModules,
            semesters: Array.isArray(edu.semesters) ? edu.semesters : prevEdu?.semesters,
            subjectDisplayMode: edu.subjectDisplayMode || prevEdu?.subjectDisplayMode,
            location: edu.location || prevEdu?.location || '',
            gpa: edu.gpa || prevEdu?.gpa || '',
            honors: edu.honors || prevEdu?.honors || '',
          };
        });
        for (const p of prevEdus) {
          const pSig = eduSignature(p);
          const alreadyIncluded =
            (p.id && matchedPrevIds.has(p.id)) ||
            mergedList.some((m: any) => (m.id && p.id && m.id === p.id) || eduSignature(m) === pSig);
          if (!alreadyIncluded) {
            mergedList.push(p);
          }
        }
        return mergedList;
      })();

      const mergedSummary = (up.summary && typeof up.summary === 'string' && up.summary.trim() !== '')
        ? up.summary.trim()
        : prev.summary;

      const isExplicitAptitudeReplace =
        Array.isArray(opts?.diffActions) &&
        (opts!.diffActions.includes('Updated Aptitudes list') || opts!.diffActions.includes('Updated Skills list'));
      const mergedAptitudes = isExplicitAptitudeReplace
        ? Array.from(
            new Set([
              ...(Array.isArray(up.aptitudes) ? up.aptitudes : []),
              ...(Array.isArray(up.skills?.soft) ? up.skills.soft : []),
            ].map((s) => String(s || '').trim()).filter(Boolean))
          )
        : Array.from(
            new Set([
              ...(Array.isArray(prev.aptitudes) ? prev.aptitudes : []),
              ...(Array.isArray(prev.skills?.soft) ? prev.skills.soft : []),
              ...(Array.isArray(up.aptitudes) ? up.aptitudes : []),
              ...(Array.isArray(up.skills?.soft) ? up.skills.soft : []),
            ].map((s) => String(s || '').trim()).filter(Boolean))
          );

      return {
        ...prev,
        personalInfo: mergedPersonalInfo,
        summary: mergedSummary,
        experience: mergedExperience,
        education: mergedEducation,
        skills: {
          ...mergedSkills,
          soft: mergedAptitudes,
        },
        aptitudes: mergedAptitudes,
        codedAnswers: prev.codedAnswers,
        projects: (Array.isArray(up.projects) && up.projects.length > 0) ? up.projects : prev.projects,
        certifications: (Array.isArray(up.certifications) && up.certifications.length > 0) ? up.certifications : prev.certifications,
        professionalRegistrations: (Array.isArray(up.professionalRegistrations) && up.professionalRegistrations.length > 0) ? up.professionalRegistrations : prev.professionalRegistrations,
        certificationsTools: (Array.isArray(up.certificationsTools) && up.certificationsTools.length > 0) ? up.certificationsTools : prev.certificationsTools,
        certificationsWorkplace: (Array.isArray(up.certificationsWorkplace) && up.certificationsWorkplace.length > 0) ? up.certificationsWorkplace : prev.certificationsWorkplace,
        certificationsGeneral: (Array.isArray(up.certificationsGeneral) && up.certificationsGeneral.length > 0) ? up.certificationsGeneral : prev.certificationsGeneral,
        characterReferences: (Array.isArray(up.characterReferences) && up.characterReferences.length > 0) ? up.characterReferences : prev.characterReferences,
        languages: (() => {
          if (!Array.isArray(up.languages) || up.languages.length === 0) return prev.languages;
          const normalizedPrev = (Array.isArray(prev.languages) ? prev.languages : [])
            .map((l: any) =>
              typeof l === 'string'
                ? { language: l.trim(), proficiency: 'Fluent', level: 80 }
                : l && typeof l === 'object' && l.language
                ? { ...l, language: String(l.language).trim() }
                : null
            )
            .filter(Boolean) as Array<{ language: string; proficiency: string; level?: number }>;
          const prevMap = new Map(normalizedPrev.map((l) => [l.language.toLowerCase(), l]));
          return up.languages
            .map((u: any) => {
              const langStr = typeof u === 'string' ? u.trim() : String(u?.language || '').trim();
              if (!langStr) return null;
              const normU =
                typeof u === 'string'
                  ? { language: langStr, proficiency: 'Fluent', level: 80 }
                  : { ...u, language: langStr };
              const key = langStr.toLowerCase();
              const prevLang = prevMap.get(key);
              if (
                prevLang &&
                (touchedSliderKeysRef.current.has(`lang:${key}`) ||
                  (typeof prevLang.level === 'number' && prevLang.level !== 80))
              ) {
                return {
                  ...normU,
                  proficiency: prevLang.proficiency || normU.proficiency || 'Fluent',
                  level: prevLang.level,
                };
              }
              return normU;
            })
            .filter(Boolean) as Array<{ language: string; proficiency: string; level?: number }>;
        })(),
      };
    },
    []
  );

  const sendBackgroundClarificationToFrontBot = useCallback(
    async (newClarifications: CoachClarificationPrompt[]) => {
      const fresh = newClarifications.filter(
        (c) => c && c.id && !askedClarificationIdsRef.current.has(c.id)
      );
      if (fresh.length === 0 || isProcessingRef.current) return;

      for (const c of fresh) {
        askedClarificationIdsRef.current.add(c.id);
      }

      const turnSeq = chatTurnSeqRef.current;
      try {
        const response = await fetch('/api/gemini/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages: chatMessagesRef.current,
            currentResume: resumeRef.current,
            pendingClarifications: fresh,
            isBackgroundClarification: true,
          }),
        });
        if (!response.ok) return;
        const data = await safeTryParseJson<any>(response);
        if (!data?.reply) return;
        if (isProcessingRef.current || chatTurnSeqRef.current !== turnSeq) return;

        const clarificationMessage: ChatMessage = {
          id: 'msg-clarify-' + Date.now(),
          sender: 'assistant',
          text: data.reply,
          timestamp: Date.now(),
        };
        setChatMessages((prev) => [...prev, clarificationMessage]);
      } catch {
        // Pending clarifications stay in pendingClarificationsRef for the next turn
      }
    },
    []
  );

  const reportedClientErrorsRef = useRef<Map<string, number>>(new Map());

  const buildClientErrorDiagnostics = useCallback(
    (err: any, fallbackLocation?: string, source?: string): ErrorDiagnostics => {
      const stack = typeof err?.stack === 'string' ? err.stack : '';
      let parsedLoc = typeof err?.errorLocation === 'string' && err.errorLocation.trim() ? err.errorLocation.trim() : '';
      if (!parsedLoc && stack) {
        const lines = stack.split('\n').map((l: string) => l.trim());
        const appFrame =
          lines.find((l: string) => /\/src\/|src\/|App\.tsx|safeFetchJson/i.test(l)) ||
          lines.find((l: string) => /\.(?:tsx?|jsx?)[^/\s]*:\d+:\d+/i.test(l));
        if (appFrame) {
          parsedLoc = appFrame.replace(/^at\s+/, '').slice(0, 260);
        }
      }
      const statusNum = typeof err?.status === 'number' ? err.status : undefined;
      const explicitCode =
        typeof err?.errorCode === 'string' && err.errorCode.trim()
          ? err.errorCode.trim()
          : typeof err?.code === 'string' && err.code.trim()
          ? err.code.trim()
          : statusNum
          ? `HTTP_${statusNum}`
          : typeof err?.name === 'string' && err.name !== 'Error'
          ? err.name
          : undefined;
      return {
        source,
        errorCode: explicitCode,
        rawError:
          typeof err?.rawError === 'string' && err.rawError.trim()
            ? err.rawError.trim()
            : typeof err?.message === 'string' && err.message.trim()
            ? err.message.trim()
            : err
            ? String(err)
            : undefined,
        errorLocation: parsedLoc || fallbackLocation,
        codeString: typeof err?.codeString === 'string' && err.codeString.trim() ? err.codeString.trim() : undefined,
        stack: stack ? stack.slice(0, 2500) : undefined,
      };
    },
    []
  );

  const reportClientError = useCallback(
    (
      source: string,
      message: string,
      context?: string,
      userNote?: string,
      userTriggered = false,
      diagnostics?: ErrorDiagnostics
    ): Promise<{ ok: boolean; message?: string }> => {
      const cleanMsg = String(message || 'Unknown app error').trim();
      const dedupKey = `${source}::${cleanMsg.slice(0, 100)}`;
      const now = Date.now();
      if (!userTriggered && now - (reportedClientErrorsRef.current.get(dedupKey) || 0) < 90_000) {
        return Promise.resolve({ ok: true });
      }
      reportedClientErrorsRef.current.set(dedupKey, now);

      return fetch('/api/error-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: diagnostics?.source || source,
          message: cleanMsg,
          userNote,
          context,
          errorCode: diagnostics?.errorCode,
          rawError: diagnostics?.rawError,
          errorLocation: diagnostics?.errorLocation,
          codeString: diagnostics?.codeString,
          stack: diagnostics?.stack,
          urlPath: typeof window !== 'undefined' ? `${window.location.pathname}${window.location.hash}` : '',
          userTriggered,
        }),
      })
        .then((r) => r.json().catch(() => ({ ok: r.ok })))
        .catch(() => ({ ok: false }));
    },
    []
  );

  useEffect(() => {
    const onWindowError = (event: ErrorEvent) => {
      const msg = event?.message || String(event?.error || 'Uncaught browser error');
      const loc = `${event?.filename || 'unknown'}:${event?.lineno || 0}:${event?.colno || 0}`;
      const diag = buildClientErrorDiagnostics(event?.error || { message: msg }, loc, 'window.onerror');
      void reportClientError('window.onerror', msg, loc, undefined, false, diag);
    };
    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      const reason = event?.reason;
      const msg =
        reason instanceof Error
          ? reason.message
          : typeof reason === 'string'
          ? reason
          : 'Unhandled promise rejection';
      const diag = buildClientErrorDiagnostics(reason, undefined, 'unhandledrejection');
      void reportClientError('unhandledrejection', msg, diag.errorLocation, undefined, false, diag);
    };
    window.addEventListener('error', onWindowError);
    window.addEventListener('unhandledrejection', onUnhandledRejection);
    return () => {
      window.removeEventListener('error', onWindowError);
      window.removeEventListener('unhandledrejection', onUnhandledRejection);
    };
  }, [buildClientErrorDiagnostics, reportClientError]);

  const runQueueWorker = useCallback(
    async (
      queueRef: React.MutableRefObject<CoachStoredAnswer[]>,
      runningRef: React.MutableRefObject<boolean>,
      mode: 'fast' | 'deep'
    ) => {
      if (runningRef.current || queueRef.current.length === 0) return;
      runningRef.current = true;
      setIsBackgroundProcessing(true);

      try {
        while (queueRef.current.length > 0) {
          const batch = queueRef.current.splice(0, queueRef.current.length);
          const batchIds = new Set(batch.map((b) => b.id));

          setCoachStoredAnswers((prev) =>
            prev.map((item) => (batchIds.has(item.id) ? { ...item, status: 'processing' } : item))
          );

          try {
            let data: any = null;
            let lastAttemptErr: any = null;
            for (let attempt = 1; attempt <= 2; attempt++) {
              try {
                const res = await fetch('/api/gemini/chat/process', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                  body: JSON.stringify({
                    mode,
                    exchanges: batch.map((b) => ({
                      questionCode: b.questionCode,
                      question: b.question,
                      answer: b.answer,
                      targetEntityId: b.targetEntityId,
                    })),
                    codedAnswers: coachStoredAnswersRef.current.slice(-50),
                    currentResume: resumeRef.current,
                    pendingClarifications: pendingClarificationsRef.current,
                  }),
                });
                data = await parseApiResponseJson<any>(res, 'Background processor responded with status');
                lastAttemptErr = null;
                break;
              } catch (attemptErr: any) {
                lastAttemptErr = attemptErr;
                const status = Number(attemptErr?.status || 0);
                if (status === 402 || status === 429 || attempt === 2) {
                  break;
                }
                await new Promise((r) => setTimeout(r, mode === 'deep' ? 2000 : 1400));
              }
            }

            if (lastAttemptErr || !data) {
              throw lastAttemptErr || new Error('Background processor unavailable');
            }

            if (data.updatedResume) {
              setResume((prev) =>
                mergeCoachResumePatch(prev, data.updatedResume, {
                  removedEducationIds: Array.isArray(data.removedEducationIds) ? data.removedEducationIds : undefined,
                  diffActions: Array.isArray(data.diffActions) ? data.diffActions : undefined,
                })
              );
            }

            if (data.targetJobUpdate && (data.targetJobUpdate.title || data.targetJobUpdate.company)) {
              setTargetJob((prev) => ({
                ...prev,
                title: data.targetJobUpdate.title || prev.title,
                company: data.targetJobUpdate.company || prev.company,
                industry: data.targetJobUpdate.industry || prev.industry,
                experienceLevel: (data.targetJobUpdate.experienceLevel as any) || prev.experienceLevel,
                description: data.targetJobUpdate.description || prev.description,
                extractedKeywords: data.targetJobUpdate.extractedKeywords || prev.extractedKeywords,
              }));
            }

            // Reconcile resolved & newly detected clarifications from the background checker
            const resolvedSet = new Set<string>(
              Array.isArray(data.resolvedClarificationIds) ? data.resolvedClarificationIds : []
            );
            if (resolvedSet.size > 0) {
              pendingClarificationsRef.current = pendingClarificationsRef.current.filter(
                (c) => !resolvedSet.has(c.id)
              );
            }

            const incomingClarifications: CoachClarificationPrompt[] = Array.isArray(data.clarifications)
              ? data.clarifications
              : [];
            const newlyAdded: CoachClarificationPrompt[] = [];
            for (const c of incomingClarifications) {
              if (!c?.id || resolvedSet.has(c.id)) continue;
              const exists = pendingClarificationsRef.current.some(
                (p) =>
                  p.id === c.id ||
                  (p.field === c.field &&
                    p.originalValue.toLowerCase() === String(c.originalValue || '').toLowerCase())
              );
              if (!exists) {
                pendingClarificationsRef.current.push(c);
                newlyAdded.push(c);
              }
            }

            const completedAt = Date.now();
            setCoachStoredAnswers((prev) =>
              prev.map((item) =>
                batchIds.has(item.id) ? { ...item, status: 'processed', processedAt: completedAt } : item
              )
            );

            if (data.diffNotice) {
              setRecentDiffNotice(data.diffNotice);
              setTimeout(() => setRecentDiffNotice(null), 4000);
            }

            if (newlyAdded.length > 0) {
              void sendBackgroundClarificationToFrontBot(newlyAdded);
            }
          } catch (bgErr: any) {
            const isBgBilling =
              bgErr?.status === 402 ||
              Boolean(bgErr?.billingDepleted) ||
              /\b402\b|prepayment|credits\s+are\s+depleted/i.test(String(bgErr?.message || ''));
            const isBgRateLimit =
              !isBgBilling &&
              (bgErr?.status === 429 ||
                Boolean(bgErr?.quotaExhausted) ||
                /\b429\b|rate.?limit|quota|resource_exhausted/i.test(String(bgErr?.message || '')));
            const bgDiag = buildClientErrorDiagnostics(
              bgErr,
              'src/App.tsx (runQueueWorker -> /api/gemini/chat/process)',
              `Background CV Processor (${mode})`
            );
            if (!isBgBilling && !isBgRateLimit) {
              console.warn(`Background CV answer processing (${mode}) deferred:`, bgErr);
              void reportClientError(
                `Background CV Processor (${mode})`,
                String(bgErr?.message || bgErr || 'Background answer sync failed'),
                `pendingCount=${queueRef.current.length}`,
                undefined,
                false,
                bgDiag
              );
            }
            setCoachStoredAnswers((prev) =>
              prev.map((item) => (batchIds.has(item.id) ? { ...item, status: 'failed' } : item))
            );
            setRecentDiffNotice(
              isBgBilling
                ? 'Gemini API prepayment credits are depleted (402) — top up in AI Studio Billing / Secrets or use the Form to finish editing.'
                : isBgRateLimit
                ? 'Spana is having some technical difficulties saving right now — please use the Form to finish editing.'
                : 'Some answers hit a save hiccup — tap "Recap & Fix" below to recover & continue.'
            );
            setTimeout(() => setRecentDiffNotice(null), 5000);
          }
        }
      } finally {
        runningRef.current = false;
        setIsBackgroundProcessing(isBgWorkerRunningRef.current || isDeepWorkerRunningRef.current);
      }
    },
    [buildClientErrorDiagnostics, mergeCoachResumePatch, reportClientError, sendBackgroundClarificationToFrontBot, setResume]
  );

  const drainCoachProcessingQueue = useCallback(() => {
    return runQueueWorker(pendingCoachQueueRef, isBgWorkerRunningRef, 'fast');
  }, [runQueueWorker]);

  const drainDeepCoachQueue = useCallback(() => {
    return runQueueWorker(deepCoachQueueRef, isDeepWorkerRunningRef, 'deep');
  }, [runQueueWorker]);

  const scheduleDeferredDeepProcessing = useCallback(() => {
    if (deepDrainTimerRef.current) {
      window.clearTimeout(deepDrainTimerRef.current);
    }
    // Brief settle window so Education, Skills, and Languages can batch cleanly & run slowly with gemini-4-hydrogen
    deepDrainTimerRef.current = window.setTimeout(() => {
      deepDrainTimerRef.current = null;
      void drainDeepCoachQueue();
    }, 1500);
  }, [drainDeepCoachQueue]);

  const handleProcessPendingAnswers = useCallback(() => {
    const toProcess = coachStoredAnswers.filter((a) => a.status !== 'processed');
    if (toProcess.length === 0) return;
    if (deepDrainTimerRef.current) {
      window.clearTimeout(deepDrainTimerRef.current);
      deepDrainTimerRef.current = null;
    }
    const existingFastIds = new Set(pendingCoachQueueRef.current.map((x) => x.id));
    const existingDeepIds = new Set(deepCoachQueueRef.current.map((x) => x.id));
    for (const item of toProcess) {
      const isDeep =
        item.processingTier === 'deep' ||
        isHardAccuracyQuestionCode(item.questionCode, item.answer, item.question);
      if (isDeep) {
        if (!existingDeepIds.has(item.id)) {
          deepCoachQueueRef.current.push(item);
        }
      } else if (!existingFastIds.has(item.id)) {
        pendingCoachQueueRef.current.push(item);
      }
    }
    void drainCoachProcessingQueue();
    void drainDeepCoachQueue();
  }, [coachStoredAnswers, drainCoachProcessingQueue, drainDeepCoachQueue]);

  // Fast conversational turn: store coded raw answer verbatim, ask next question immediately, then process fast vs slow/deep in background
  const handleSendMessage = async (
    text: string,
    opts?: { resumeOverride?: ResumeData; skipBackground?: boolean }
  ) => {
    if (!text.trim() || isProcessing) return;
    didUserStartSessionEditRef.current = true;

    chatTurnSeqRef.current += 1;
    let effectiveResume = opts?.resumeOverride || resumeRef.current;
    const trimmedText = text.trim();
    if (/^(\bpresent\b|\bstill\s+working\s+there\b|\bstill\s+there\b)$/i.test(trimmedText)) {
      const currentExps = [...(effectiveResume.experience || [])];
      if (currentExps.length > 0) {
        const lastIdx = currentExps.length - 1;
        currentExps[lastIdx] = {
          ...currentExps[lastIdx],
          endDate: 'Present',
          isCurrent: true,
        };
        effectiveResume = { ...effectiveResume, experience: currentExps };
        resumeRef.current = effectiveResume;
        setResume(effectiveResume);
      }
    }

    const latestMessages = chatMessagesRef.current;
    const lastAssistantMsg = [...latestMessages]
      .reverse()
      .find((m) => m.sender === 'assistant' && !m.isError);

    const turnQuestionCode = resolveTurnQuestionCode(
      lastAssistantMsg?.questionCode,
      lastAssistantMsg?.text || '',
      text.trim()
    );
    const isHardTurn = isHardAccuracyQuestionCode(
      turnQuestionCode,
      text.trim(),
      lastAssistantMsg?.text || ''
    );

    const storedEntry: CoachStoredAnswer = {
      id: 'ans-' + Date.now(),
      questionCode: turnQuestionCode,
      question: lastAssistantMsg?.text || '',
      answer: text.trim(),
      timestamp: Date.now(),
      status: isHardTurn ? 'deferred' : 'pending',
      processingTier: isHardTurn ? 'deep' : 'fast',
    };

    const userMessage: ChatMessage = {
      id: 'msg-' + Date.now(),
      sender: 'user',
      text,
      timestamp: Date.now(),
      questionCode: turnQuestionCode,
    };

    const unsyncedSnapshot = coachStoredAnswersRef.current.filter((a) => a.status !== 'processed');
    const unsyncedIds = new Set(unsyncedSnapshot.map((a) => a.id));

    setChatMessages((prev) => [...prev, userMessage]);
    if (cvTimerState.startMs === null && !isResumeCompleted(effectiveResume)) {
      const startedAt = Date.now();
      setCvTimerNowMs(startedAt);
      setCvTimerState({ startMs: startedAt, endMs: null });
    }
    setIsProcessing(true);

    const activeClarifications = [...pendingClarificationsRef.current];
    for (const c of activeClarifications) {
      if (c?.id) askedClarificationIdsRef.current.add(c.id);
    }

    try {
      const requestBody = JSON.stringify({
        messages: [...latestMessages, userMessage],
        currentResume: effectiveResume,
        userPrompt: text,
        pendingClarifications: activeClarifications,
        codedAnswers: coachStoredAnswersRef.current.slice(-60),
        unsyncedAnswers: unsyncedSnapshot.map((a) => ({
          questionCode: a.questionCode,
          question: a.question,
          answer: a.answer,
          status: a.status,
        })),
      });

      let data: any = null;
      let lastChatErr: any = null;
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const response = await fetch('/api/gemini/chat', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: requestBody,
          });
          data = await parseApiResponseJson<any>(response, 'AI coach responded with status');
          lastChatErr = null;
          break;
        } catch (attemptErr: any) {
          lastChatErr = attemptErr;
          const msg = String(attemptErr?.message || '').toLowerCase();
          const isRetryable =
            attempt === 1 &&
            lastChatErr?.status !== 402 &&
            lastChatErr?.status !== 429 &&
            !msg.includes('prepayment') &&
            !msg.includes('rate limit') &&
            !msg.includes('429') &&
            (msg.includes('502') ||
              msg.includes('503') ||
              msg.includes('504') ||
              msg.includes('high demand') ||
              msg.includes('unexpected response') ||
              msg.includes('connection issue') ||
              msg.includes('network') ||
              msg.includes('failed to fetch'));
          if (!isRetryable) break;
          await new Promise((r) => setTimeout(r, 750));
        }
      }

      if (lastChatErr || !data) {
        throw lastChatErr || new Error('Unable to reach the AI CV coach right now.');
      }

      if (data.openForm) {
        setIsPrintView(false);
        setIsChatPreviewOpen(false);
        setBuildTab('review');
      }

      if (data.recoveredResume) {
        const nextRec = mergeCoachResumePatch(resumeRef.current, data.recoveredResume);
        resumeRef.current = nextRec;
        setResume(nextRec);
      }

      if (data.syncedUnsyncedAnswers && unsyncedIds.size > 0) {
        setCoachStoredAnswers((prev) =>
          prev.map((item) =>
            unsyncedIds.has(item.id) ? { ...item, status: 'processed', processedAt: Date.now() } : item
          )
        );
      }

      if (data.recoveryNotice) {
        setRecentDiffNotice(data.recoveryNotice);
        setTimeout(() => setRecentDiffNotice(null), 4000);
      }

      if (
        data.sliderPrompt &&
        (data.sliderPrompt.type === 'tools' || data.sliderPrompt.type === 'languages') &&
        Array.isArray(data.sliderPrompt.items) &&
        data.sliderPrompt.items.length > 0
      ) {
        const sp = data.sliderPrompt as { type: 'tools' | 'languages'; items: string[] };
        const prev = resumeRef.current;
        if (sp.type === 'tools') {
          const existingTools = Array.isArray(prev.certificationsTools) ? [...prev.certificationsTools] : [];
          const seenTools = new Set(existingTools.map((t) => String(t || '').trim().toLowerCase()));
          const existingTech = Array.isArray(prev.skills?.technical) ? [...prev.skills.technical] : [];
          const seenTech = new Set(existingTech.map((t) => String(t || '').trim().toLowerCase()));
          const existingSkillTools = Array.isArray(prev.skills?.tools) ? [...prev.skills.tools] : [];
          const seenSkillTools = new Set(existingSkillTools.map((t) => String(t || '').trim().toLowerCase()));
          const nextLevels = { ...(prev.skills?.levels || {}) };
          for (const item of sp.items) {
            const clean = String(item || '').trim();
            if (!clean) continue;
            if (!seenTools.has(clean.toLowerCase())) {
              seenTools.add(clean.toLowerCase());
              existingTools.push(clean);
            }
            if (!seenTech.has(clean.toLowerCase())) {
              seenTech.add(clean.toLowerCase());
              existingTech.push(clean);
            }
            if (!seenSkillTools.has(clean.toLowerCase())) {
              seenSkillTools.add(clean.toLowerCase());
              existingSkillTools.push(clean);
            }
            if (typeof nextLevels[clean] !== 'number') {
              nextLevels[clean] = 80;
            }
          }
          const next = {
            ...prev,
            certificationsTools: existingTools,
            skills: {
              ...prev.skills,
              technical: existingTech,
              tools: existingSkillTools,
              levels: nextLevels,
            },
          };
          resumeRef.current = next;
          setResume(next);
        } else {
          const existingLangs = (Array.isArray(prev.languages) ? prev.languages : [])
            .map((l: any) =>
              typeof l === 'string'
                ? { language: l.trim(), proficiency: 'Fluent', level: 80 }
                : l && typeof l === 'object' && l.language
                ? {
                    language: String(l.language).trim(),
                    proficiency: String(l.proficiency || 'Fluent').trim() || 'Fluent',
                    level: typeof l.level === 'number' ? l.level : 80,
                  }
                : null
            )
            .filter(Boolean) as Array<{ language: string; proficiency: string; level?: number }>;
          const seenLangs = new Set(existingLangs.map((l) => l.language.toLowerCase()));
          for (const item of sp.items) {
            const clean = String(item || '').trim();
            if (!clean) continue;
            if (!seenLangs.has(clean.toLowerCase())) {
              seenLangs.add(clean.toLowerCase());
              existingLangs.push({ language: clean, proficiency: 'Fluent', level: 80 });
            }
          }
          const next = {
            ...prev,
            languages: existingLangs,
          };
          resumeRef.current = next;
          setResume(next);
        }
      }

      const replyText = data.reply || "Got it! What detail would you like to share next?";
      const assistantMessage: ChatMessage = {
        id: 'msg-' + (Date.now() + 1),
        sender: 'assistant',
        text: replyText,
        timestamp: Date.now(),
        questionCode: data.questionCode || inferQuestionCodeFromQuestionText(replyText),
        options: data.options,
        diffNotice: data.recoveryNotice || undefined,
        summaryOptions: Array.isArray(data.summaryOptions) ? data.summaryOptions : undefined,
        sliderPrompt:
          data.sliderPrompt &&
          typeof data.sliderPrompt === 'object' &&
          (data.sliderPrompt.type === 'tools' || data.sliderPrompt.type === 'languages') &&
          Array.isArray(data.sliderPrompt.items) &&
          data.sliderPrompt.items.length > 0
            ? data.sliderPrompt
            : undefined,
      };

      setChatMessages((prev) => [...prev, assistantMessage]);
      if (data.cvCompleted) {
        const doneAt = Date.now();
        setCvTimerNowMs(doneAt);
        setCvTimerState((prev) =>
          prev.startMs !== null && prev.endMs === null ? { ...prev, endMs: doneAt } : prev
        );
      }

      const isSliderContinueMsg =
        /^Done setting (?:skill levels|workplace tool levels|language levels), next question$/i.test(text.trim());

      // Store coded answer immediately and route fast vs deferred slow deep processing
      if (!data.skipBackgroundProcess && !opts?.skipBackground && !isSliderContinueMsg) {
        setCoachStoredAnswers((prev) => [...prev, storedEntry]);
        if (isHardTurn) {
          deepCoachQueueRef.current.push(storedEntry);
          scheduleDeferredDeepProcessing();
        } else {
          pendingCoachQueueRef.current.push(storedEntry);
          void drainCoachProcessingQueue();
        }
      }
    } catch (err: any) {
      const errMsg = String(err?.message || '').trim();
      const isBillingDepleted =
        err?.status === 402 ||
        Boolean(err?.billingDepleted) ||
        /\b402\b|prepayment|credits\s+are\s+depleted/i.test(errMsg);
      const isApiLimit =
        isBillingDepleted ||
        err?.status === 429 ||
        Boolean(err?.quotaExhausted) ||
        Boolean(err?.referToForm) ||
        /\b429\b|rate.?limit|quota|resource_exhausted|too many requests|api limit|technical difficulties/i.test(
          errMsg
        );
      const chatDiag = buildClientErrorDiagnostics(
        err,
        'src/App.tsx (handleSendMessage -> /api/gemini/chat)',
        'Spana Chat (/api/gemini/chat)'
      );
      if (isApiLimit) {
        console.info('AI assistant paused (billing/quota limit):', errMsg || err);
      } else {
        console.error('Error contacting AI assistant:', err);
        void reportClientError(
          'Spana Chat (/api/gemini/chat)',
          String(err?.message || 'Unable to reach AI CV coach'),
          `userPrompt=${text.slice(0, 180)}`,
          undefined,
          false,
          chatDiag
        );
      }
      const priorErrorCount = chatMessagesRef.current.filter((m) => m.isError).length;
      const hasMultipleErrors = priorErrorCount >= 1;
      const shouldShowFormButton = isApiLimit || hasMultipleErrors;
      const errorMessage: ChatMessage = {
        id: 'msg-err-' + Date.now(),
        sender: 'assistant',
        text: isBillingDepleted
          ? errMsg ||
            "Spana's Gemini API key has depleted prepayment credits (HTTP 402). Top up credits at https://ai.studio/projects or update your active key in Settings > Secrets. Meanwhile, you can use the Form below to finish editing and saving your CV!"
          : isApiLimit
          ? "I'm having some technical difficulties right now and can't continue chatting at the moment. Please use the Form below to finish editing your CV — everything you've shared so far is safely saved!"
          : hasMultipleErrors
          ? `${errMsg || 'Unable to reach the AI CV coach right now.'}\n\nIt looks like we're hitting multiple errors in chat right now — please use the Form for now so you can finish and save your CV smoothly.`
          : `${errMsg || 'Unable to reach the AI CV coach right now.'}\n\nThis error has been logged for our team. You can also tap Retry & Continue, Recap & Fix Unloaded, or Send Error Feedback below.`,
        timestamp: Date.now(),
        isError: true,
        isApiLimit,
        retryPrompt: text,
        errorDiagnostics: chatDiag,
        ...(shouldShowFormButton
          ? {
              options: [
                {
                  id: 'opt-use-form-errors-' + Date.now(),
                  label: isApiLimit ? 'Use Form' : 'Use Form for Now',
                  action: 'open_form',
                  value: 'Open Form',
                },
              ],
            }
          : {}),
      };
      setChatMessages((prev) => [...prev, errorMessage]);
    } finally {
      setIsProcessing(false);
    }
  };

  // Explicit Troubleshooting & Recovery: track back through stored/chat exchanges, fix unloaded fields, recap & continue
  const handleTroubleshootAndRecover = async (retryPrompt?: string) => {
    if (isProcessing) return;
    chatTurnSeqRef.current += 1;
    setIsProcessing(true);

    const unsyncedSnapshot = coachStoredAnswersRef.current.filter((a) => a.status !== 'processed');
    const unsyncedIds = new Set(unsyncedSnapshot.map((a) => a.id));
    const activeClarifications = [...pendingClarificationsRef.current];

    try {
      const response = await fetch('/api/gemini/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          messages: chatMessagesRef.current,
          currentResume: resumeRef.current,
          userPrompt: retryPrompt || '',
          pendingClarifications: activeClarifications,
          codedAnswers: coachStoredAnswersRef.current.slice(-60),
          unsyncedAnswers: unsyncedSnapshot.map((a) => ({
            questionCode: a.questionCode,
            question: a.question,
            answer: a.answer,
            status: a.status,
          })),
          isTroubleshootRecovery: true,
        }),
      });

      const data = await parseApiResponseJson<any>(response, 'Recovery coach responded with status');

      if (data.recoveredResume) {
        const nextRec = mergeCoachResumePatch(resumeRef.current, data.recoveredResume);
        resumeRef.current = nextRec;
        setResume(nextRec);
      }

      if ((data.syncedUnsyncedAnswers || data.recoveredResume) && unsyncedIds.size > 0) {
        setCoachStoredAnswers((prev) =>
          prev.map((item) =>
            unsyncedIds.has(item.id) ? { ...item, status: 'processed', processedAt: Date.now() } : item
          )
        );
      }

      if (data.recoveryNotice) {
        setRecentDiffNotice(data.recoveryNotice);
        setTimeout(() => setRecentDiffNotice(null), 4500);
      }

      const recoveryText =
        data.reply || "I've tracked back through our chat and synced your CV. What detail should we cover next?";
      const recoveryReply: ChatMessage = {
        id: 'msg-recover-' + Date.now(),
        sender: 'assistant',
        text: recoveryText,
        timestamp: Date.now(),
        questionCode: data.questionCode || inferQuestionCodeFromQuestionText(recoveryText),
        options: data.options,
        diffNotice: data.recoveryNotice || undefined,
        summaryOptions: Array.isArray(data.summaryOptions) ? data.summaryOptions : undefined,
        sliderPrompt:
          data.sliderPrompt &&
          typeof data.sliderPrompt === 'object' &&
          (data.sliderPrompt.type === 'tools' || data.sliderPrompt.type === 'languages') &&
          Array.isArray(data.sliderPrompt.items) &&
          data.sliderPrompt.items.length > 0
            ? data.sliderPrompt
            : undefined,
      };
      setChatMessages((prev) => [...prev, recoveryReply]);
    } catch (err: any) {
      const errMsg = String(err?.message || '').trim();
      const isBillingDepleted =
        err?.status === 402 ||
        Boolean(err?.billingDepleted) ||
        /\b402\b|prepayment|credits\s+are\s+depleted/i.test(errMsg);
      const isApiLimit =
        isBillingDepleted ||
        err?.status === 429 ||
        Boolean(err?.quotaExhausted) ||
        Boolean(err?.referToForm) ||
        /\b429\b|rate.?limit|quota|resource_exhausted|too many requests|api limit|technical difficulties/i.test(
          errMsg
        );
      const recoverDiag = buildClientErrorDiagnostics(
        err,
        'src/App.tsx (handleTroubleshootAndRecover -> /api/gemini/chat)',
        'Spana Troubleshooting Recovery'
      );
      if (isApiLimit) {
        console.info('Troubleshooting recovery paused (billing/quota limit):', errMsg || err);
      } else {
        console.error('Error during troubleshooting recovery:', err);
        void reportClientError(
          'Spana Troubleshooting Recovery',
          String(err?.message || 'Troubleshooting recovery failed'),
          retryPrompt ? `retryPrompt=${retryPrompt.slice(0, 180)}` : undefined,
          undefined,
          false,
          recoverDiag
        );
      }
      const priorErrorCount = chatMessagesRef.current.filter((m) => m.isError).length;
      const hasMultipleErrors = priorErrorCount >= 1;
      const shouldShowFormButton = isApiLimit || hasMultipleErrors;
      const errMsgObj: ChatMessage = {
        id: 'msg-err-' + Date.now(),
        sender: 'assistant',
        text: isBillingDepleted
          ? errMsg ||
            "Spana's Gemini API key has depleted prepayment credits (HTTP 402). Top up credits at https://ai.studio/projects or update your active key in Settings > Secrets. Meanwhile, you can use the Form below to finish editing your CV!"
          : isApiLimit
          ? "I'm having some technical difficulties right now and can't continue chatting at the moment. Please use the Form below to finish editing your CV — everything you've shared so far is safely saved!"
          : hasMultipleErrors
          ? `${errMsg || 'Still unable to reach the AI CV coach right now.'}\n\nSince multiple errors occurred, please use the Form for now so you can keep editing and saving your CV without delay.`
          : errMsg || 'Still unable to reach the AI CV coach right now. Your replies are safely stored — try again in a moment.',
        timestamp: Date.now(),
        isError: true,
        isApiLimit,
        retryPrompt,
        errorDiagnostics: recoverDiag,
        ...(shouldShowFormButton
          ? {
              options: [
                {
                  id: 'opt-use-form-recover-' + Date.now(),
                  label: isApiLimit ? 'Use Form' : 'Use Form for Now',
                  action: 'open_form',
                  value: 'Open Form',
                },
              ],
            }
          : {}),
      };
      setChatMessages((prev) => [...prev, errMsgObj]);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSendErrorFeedback = async (
    errorText: string,
    note?: string,
    diagnostics?: ErrorDiagnostics
  ) => {
    const res = await reportClientError(
      diagnostics?.source || 'Spana User Error Feedback',
      errorText,
      `failedAnswers=${coachStoredAnswersRef.current.filter((a) => a.status === 'failed').length}`,
      note ? `User prompt involved: ${note}` : 'User clicked Send Error Feedback in Spana Chat',
      true,
      diagnostics
    );
    const confirmMsg: ChatMessage = {
      id: 'msg-feedback-' + Date.now(),
      sender: 'assistant',
      text: res?.ok
        ? "Thank you — I've sent that error feedback report straight to my technical team so it can be checked. Tap Retry & Continue or Recap & Fix whenever you're ready to carry on!"
        : "I logged that error locally and tried to send feedback to my technical team. You can still continue building in Chat or Form anytime!",
      timestamp: Date.now(),
    };
    setChatMessages((prev) => [...prev, confirmMsg]);
  };

  const handleSelectSummaryOption = (summaryText: string, toneName: string) => {
    const clean = summaryText.trim();
    if (!clean) return;
    const updatedResume: ResumeData = {
      ...resumeRef.current,
      summary: clean,
    };
    resumeRef.current = updatedResume;
    setResume(updatedResume);
    setRecentDiffNotice(`Career summary (${toneName}) saved to Form.`);
    setTimeout(() => setRecentDiffNotice(null), 4000);
    void handleSendMessage(`I choose the "${toneName}" career summary.`, {
      resumeOverride: updatedResume,
      skipBackground: true,
    });
  };

  // Handler when user uploads & extracts a job advert
  const handleAdvertExtractedAndStructured = (extractedJob: TargetJob, suggestedSummary?: string) => {
    setTargetJob(extractedJob);
    if (suggestedSummary) {
      setResume((prev) => ({ ...prev, summary: suggestedSummary }));
    }

    // Add proactive guidance message from AI Career Strategist
    const advertCoachMsg: ChatMessage = {
      id: 'msg-ad-' + Date.now(),
      sender: 'assistant',
      text: `Parsed advert for ${extractedJob.title} at ${extractedJob.company}. What quantified metric or project should we highlight first?`,
      timestamp: Date.now(),
      diffNotice: `Target set: ${extractedJob.title}`,
    };

    setChatMessages((prev) => [...prev, advertCoachMsg]);
    setRecentDiffNotice(`Job advert parsed: ${extractedJob.title}`);
    setTimeout(() => setRecentDiffNotice(null), 4000);
  };

  // Undo & Redo Handlers
  const handleUndo = useCallback(() => {
    if (!canUndo) return;
    undo();
    setRecentDiffNotice('Reverted previous change');
    setTimeout(() => setRecentDiffNotice(null), 3000);
  }, [canUndo, undo]);

  const handleRedo = useCallback(() => {
    if (!canRedo) return;
    redo();
    setRecentDiffNotice('Restored change');
    setTimeout(() => setRecentDiffNotice(null), 3000);
  }, [canRedo, redo]);

  // Global Keyboard Shortcuts (Escape closes chat preview overlay, Cmd+Z / Ctrl+Z for Undo, Cmd+Shift+Z / Cmd+Y for Redo)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isChatPreviewOpen) {
        e.preventDefault();
        setIsChatPreviewOpen(false);
        return;
      }

      // Don't intercept when user is typing in form inputs, textareas, or contentEditable elements
      const activeEl = document.activeElement;
      const isTextInput = activeEl && (
        activeEl.tagName === 'INPUT' || 
        activeEl.tagName === 'TEXTAREA' ||
        (activeEl as HTMLElement).isContentEditable
      );

      if (isTextInput) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        if (e.shiftKey) {
          e.preventDefault();
          handleRedo();
        } else {
          e.preventDefault();
          handleUndo();
        }
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleUndo, handleRedo, isChatPreviewOpen]);

  // Reset draft
  const handleResetDraft = () => {
    if (confirm('Reset your resume and clear stored cookies? You can reload sample data anytime.')) {
      clearDraftCookies();
      pendingCoachQueueRef.current = [];
      deepCoachQueueRef.current = [];
      if (deepDrainTimerRef.current) {
        window.clearTimeout(deepDrainTimerRef.current);
        deepDrainTimerRef.current = null;
      }
      pendingClarificationsRef.current = [];
      askedClarificationIdsRef.current.clear();
      setCoachStoredAnswers([]);
      try {
        localStorage.removeItem('spana_coach_answers_v1');
      } catch {
        // Ignore storage restrictions
      }
      resetHistory(defaultResumeData);
      setTargetJob(defaultTargetJob);
      setTemplate(DEFAULT_TEMPLATE_ID);
      welcomeBackInjectedRef.current = false;
      try {
        sessionStorage.removeItem('spana_active_chat_session_v1');
      } catch {
        // Ignore storage restrictions
      }
      setChatMessages([]);
      setCvTimerState({ startMs: null, endMs: null });
      try {
        localStorage.removeItem('spana_cv_timer_v1');
      } catch {
        // Ignore storage restrictions
      }
      setRecentDiffNotice('Draft cleared and reset to default template');
      setTimeout(() => setRecentDiffNotice(null), 3000);
    }
  };

  if (isAdminRoute) {
    return (
      <>
        <AdminDashboard
          authUser={authUser}
          onExitAdmin={() => navigateAdmin(false)}
          onOpenAuthModal={() =>
            openAuthModal({
              defaultRole: 'candidate',
              defaultMode: 'login',
              reason: 'Sign in with your administrator account to access the /admin dashboard.',
            })
          }
        />
        <AuthModal
          isOpen={isAuthModalOpen}
          onClose={() => setIsAuthModalOpen(false)}
          onAuthSuccess={handleAuthSuccess}
          context={authModalContext}
          defaultSaId={resume?.personalInfo?.idNumber || ''}
          defaultFullName={resume?.personalInfo?.fullName || ''}
          defaultEmail={resume?.personalInfo?.email || ''}
          onReturnToWelcome={() => navigateAdmin(false)}
        />
      </>
    );
  }

  return (
    <div className="h-screen h-[100dvh] max-h-screen max-h-[100dvh] bg-slate-100 dark:bg-slate-950 flex flex-col font-sans overflow-hidden">
      {/* Top Navigation Bar (auto-pulls down when scrolling to top in Spana view) */}
      <div
        className={`no-print shrink-0 transition-[max-height,opacity,transform] duration-200 ease-out overflow-hidden ${
          isBuildChatActive && isSpanaHeaderCollapsed
            ? 'max-h-0 opacity-0 -translate-y-2 pointer-events-none'
            : 'max-h-24 opacity-100 translate-y-0'
        }`}
      >
        <Header
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          onOpenExportModal={() => setIsExportModalOpen(true)}
          onOpenTargetModal={() => setIsTargetModalOpen(true)}
          onOpenStepForm={() => {
            userManuallyNavigatedRef.current = true;
            setAppMode('build');
          }}
          onResetDraft={handleResetDraft}
          targetJob={targetJob}
          atsScore={atsAudit.score}
          lastSavedText={lastSavedText}
          onUndo={handleUndo}
          onRedo={handleRedo}
          canUndo={canUndo}
          canRedo={canRedo}
          showPreview={buildTab === 'approve'}
          onTogglePreview={() => handleSelectBuildTab(buildTab === 'approve' ? 'review' : 'approve')}
          appMode={appMode}
          onAppModeChange={(mode) => {
            userManuallyNavigatedRef.current = true;
            setAppMode(mode);
          }}
          onReturnToWelcome={() => {
            userManuallyNavigatedRef.current = true;
            setOnboardingStage('welcome');
          }}
          authUser={authUser}
          onOpenAuthModal={() => openAuthModal()}
          onOpenSettings={() => setIsSettingsOpen(true)}
        />
      </div>

      {/* Main Content: Explore (People, Vacancies, Companies), Apply (Vacancies), or Build CV */}
      {appMode === 'explore' ? (
        <main className="flex-1 min-h-0 flex flex-col overflow-hidden relative">
          <CompaniesPortal
            key={exploreRefreshSeq}
            vacancies={sharedVacancies}
            onVacanciesLoaded={setSharedVacancies}
            currentResume={resume}
            onSwitchToBuild={() => {
              userManuallyNavigatedRef.current = true;
              setAppMode('build');
            }}
            onSwitchToApply={() => {
              userManuallyNavigatedRef.current = true;
              setAppMode('apply');
            }}
            authUser={authUser}
            authToken={authToken}
            adSlotsRefreshSeq={adSlotsRefreshSeq}
            onOpenAdvertise={(placement, slotPosition) => {
              setAdvertiseDefaultPlacement(placement);
              setAdvertiseDefaultSlotPosition(slotPosition || 1);
              setAdvertiseModalOpen(true);
            }}
            onOpenBidModal={(targetAd) => setBidModalAdId(targetAd.adId)}
          />
        </main>
      ) : appMode === 'apply' ? (
        <main className="flex-1 min-h-0 flex flex-col overflow-hidden relative">
          <JobVacanciesPortal
            currentResume={resume}
            isLoggedIn={Boolean(authUser)}
            userEmail={authUser?.email || resume?.personalInfo?.email || ''}
            authUser={authUser}
            authToken={authToken}
            adOptOut={Boolean(authUser?.adOptOut)}
            adSlotsRefreshSeq={adSlotsRefreshSeq}
            onOpenAdvertise={(placement, slotPosition) => {
              setAdvertiseDefaultPlacement(placement);
              setAdvertiseDefaultSlotPosition(slotPosition || 1);
              setAdvertiseModalOpen(true);
            }}
            onOpenBidModal={(targetAd) => setBidModalAdId(targetAd.adId)}
            onSwitchToBuild={() => {
              userManuallyNavigatedRef.current = true;
              setAppMode('build');
            }}
            vacancies={sharedVacancies}
            onVacanciesLoaded={setSharedVacancies}
            vacancyRefreshSeq={vacancyRefreshSeq}
          />
        </main>
      ) : (
        <main className="flex-1 min-h-0 flex flex-col overflow-hidden relative">
          {/* Clean Subheader Toolbar: Chat | Form | Preview */}
          <div className="no-print shrink-0 px-3 sm:px-5 py-1.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 text-xs shadow-2xs z-20">
            <div className="flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 shadow-2xs flex-1 max-w-md">
              <button
                type="button"
                onClick={() => handleSelectBuildTab('chat')}
                className={`flex-1 justify-center px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold transition-all flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 ${
                  buildTab === 'chat' && !isPrintView
                    ? 'bg-emerald-600 text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <SpanaReactionAvatar state="greeting" size="xs" />
                <span>Chat</span>
              </button>

              <button
                type="button"
                onClick={() => handleSelectBuildTab('review')}
                className={`flex-1 justify-center px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold transition-all flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 ${
                  buildTab === 'review' && !isPrintView
                    ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <FileText className="w-3 h-3 shrink-0" />
                <span>Form</span>
              </button>

              <button
                type="button"
                onClick={() => handleSelectBuildTab('approve')}
                className={`flex-1 justify-center px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold transition-all flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 ${
                  buildTab === 'approve' || isPrintView
                    ? 'bg-emerald-600 text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <CheckCircle2 className={`w-3 h-3 shrink-0 ${buildTab === 'approve' || isPrintView ? 'text-white' : 'text-emerald-600 dark:text-emerald-400'}`} />
                <span>Preview</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setTutorialStep(0)}
                className="px-2 sm:px-3 py-1.5 rounded-md bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                title="View brief UI tutorial"
              >
                <HelpCircle className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                <span className="hidden sm:inline">Guide</span>
              </button>

              {authUser || activeFirebaseUid ? (
                <button
                  type="button"
                  onClick={() => {
                    void persistProgressToAccount();
                    setRecentDiffNotice('Progress stored on your account — accessible on any device.');
                    setTimeout(() => setRecentDiffNotice(null), 3500);
                  }}
                  className="px-2 sm:px-3 py-1.5 rounded-md border text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer shrink-0 bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 whitespace-nowrap"
                  title="Progress stored on your account — access progress on any device"
                  aria-label="Account progress synced"
                >
                  <Cloud className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                  <span className="hidden md:inline">
                    {isAccountSynced ? 'Account Synced' : 'Account Sync'}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    const active = hasActiveAppCookies();
                    if (!active) {
                      saveDraftToCookies({
                        resume,
                        targetJob,
                        template,
                        accentColor,
                        chatMessages,
                        lastSaved: new Date().toISOString(),
                      });
                      const nextActive = hasActiveAppCookies();
                      setAreCookiesActive(nextActive);
                      setRecentDiffNotice(nextActive ? 'Draft cookies activated (30-day auto-save).' : 'Browser cookies appear disabled.');
                    } else {
                      setAreCookiesActive(true);
                      setRecentDiffNotice('Cookies active — CV progress auto-saved for 30 days.');
                    }
                    setTimeout(() => setRecentDiffNotice(null), 3500);
                  }}
                  className={`px-2 sm:px-3 py-1.5 rounded-md border text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                    areCookiesActive
                      ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                      : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                  }`}
                  title={
                    areCookiesActive
                      ? 'Cookies active — your CV progress is saved automatically'
                      : 'No cookies active — click to save CV cookies'
                  }
                  aria-label={areCookiesActive ? 'Cookies active' : 'No cookies active'}
                >
                  <Cookie className={`w-3 h-3 ${areCookiesActive ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`} />
                </button>
              )}
            </div>
          </div>

          {/* Build Body Area: Isolated Print View OR Chat / Form / Preview */}
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden relative">
            {isPrintView ? (
              <section
                aria-label="Isolated CV Print View"
                className="flex-1 min-h-0 flex flex-col overflow-hidden bg-slate-200 dark:bg-slate-950 animate-fadeIn"
              >
                <ResumePreview
                  resume={resume}
                  onUpdateResume={(updated) => setResume(updated)}
                  template={template}
                  accentColor={accentColor}
                  isPrintView
                  onExitPrintView={() => setIsPrintView(false)}
                  hasPdfPass={hasValidPdfPass}
                  onRequestPdfDownload={handleTriggerPdfDownload}
                  hideWatermark={watermarkRemoved}
                  isGeneratingPdf={isGeneratingPdf}
                  attachments={attachments}
                  attachmentCount={attachments.length}
                  attachmentPageCount={attachmentPageCount}
                  attachmentsUnlocked={attachmentsUnlocked}
                  onOpenAttachmentsModal={() => setIsAttachmentsModalOpen(true)}
                  onPrintCvPdf={handlePrintCvOnly}
                  onEditCv={() => {
                    setIsPrintView(false);
                    setCurrentFormStep(1);
                    handleSelectBuildTab('review');
                  }}
                  onPageCountChange={setCvPageCount}
                />
              </section>
            ) : buildTab === 'chat' ? (
              <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden relative">
                {/* Left Pane: Spana Chat */}
                <section
                  aria-label="Spana Chat"
                  className="flex-1 min-h-0 flex flex-col overflow-hidden bg-slate-50 dark:bg-slate-900 lg:w-[48%] xl:w-[45%] lg:shrink-0 lg:border-r lg:border-slate-200 dark:lg:border-slate-800"
                >
                  <ChatPanel
                    messages={chatMessages}
                    onSendMessage={handleSendMessage}
                    isProcessing={isProcessing}
                    targetJob={targetJob}
                    onOpenTargetModal={() => setIsTargetModalOpen(true)}
                    onOpenStepForm={() => handleSelectBuildTab('review')}
                    onOpenApprove={() => handleSelectBuildTab('approve')}
                    activeOptimizationTips={atsAudit.tips}
                    onApplyTip={() => handleSelectBuildTab('review')}
                    recentDiffNotice={recentDiffNotice}
                    onUndo={handleUndo}
                    canUndo={canUndo}
                    onRedo={handleRedo}
                    canRedo={canRedo}
                    resume={resume}
                    onUpdateResume={(updated) => {
                      if (updated.skills?.levels) {
                        for (const [k, v] of Object.entries(updated.skills.levels)) {
                          if (resumeRef.current.skills?.levels?.[k] !== v) {
                            touchedSliderKeysRef.current.add(`skill:${k.trim().toLowerCase()}`);
                          }
                        }
                      }
                      if (Array.isArray(updated.languages)) {
                        for (const l of updated.languages) {
                          const langName = typeof l === 'string' ? l : l?.language;
                          if (!langName) continue;
                          const prevL = (resumeRef.current.languages || []).find(
                            (p: any) => String(typeof p === 'string' ? p : p?.language || '').trim().toLowerCase() === langName.trim().toLowerCase()
                          );
                          const prevLevel = typeof prevL === 'object' ? prevL?.level : undefined;
                          const prevProf = typeof prevL === 'object' ? prevL?.proficiency : undefined;
                          const nextLevel = typeof l === 'object' ? l?.level : undefined;
                          const nextProf = typeof l === 'object' ? l?.proficiency : undefined;
                          if (prevLevel !== nextLevel || prevProf !== nextProf) {
                            touchedSliderKeysRef.current.add(`lang:${langName.trim().toLowerCase()}`);
                          }
                        }
                      }
                      resumeRef.current = updated;
                      setResume(updated);
                    }}
                    onTailorSummaryRequest={() => handleSelectBuildTab('chat')}
                    onSelectSummaryOption={(summaryText, toneName) => handleSelectSummaryOption(summaryText, toneName)}
                    isBackgroundProcessing={isBackgroundProcessing}
                    pendingAnswerCount={
                      coachStoredAnswers.filter(
                        (a) => a.status === 'pending' || a.status === 'deferred' || a.status === 'processing'
                      ).length
                    }
                    failedAnswerCount={coachStoredAnswers.filter((a) => a.status === 'failed').length}
                    onProcessPendingAnswers={handleProcessPendingAnswers}
                    onTroubleshootAndRecover={(retryText) => void handleTroubleshootAndRecover(retryText)}
                    onSendErrorFeedback={(errText, note, diag) => handleSendErrorFeedback(errText, note, diag)}
                    onOpenFullPreview={() => setIsChatPreviewOpen(true)}
                    cvTimerText={cvTimerText}
                    isBuildActive={isBuildChatActive && !isChatPreviewOpen}
                    onHeaderRevealChange={setIsSpanaHeaderCollapsed}
                  />
                </section>

                {/* Right Pane: Live Formatted CV Canvas on Desktop */}
                <section
                  aria-label="Live CV Canvas"
                  className="hidden lg:flex flex-1 min-h-0 flex-col overflow-hidden bg-slate-100 dark:bg-slate-950"
                >
                  <ResumePreview
                    resume={resume}
                    onUpdateResume={(updated) => setResume(updated)}
                    template={template}
                    onSelectTemplate={(tmpl) => setTemplate(tmpl)}
                    onOpenTemplateGallery={() => setIsWorkspaceTemplatePickerOpen(true)}
                    accentColor={accentColor}
                    onSelectAccent={(color) => setAccentColor(color)}
                    hideWatermark={watermarkRemoved}
                    isGeneratingPdf={isGeneratingPdf}
                    attachments={attachments}
                    attachmentCount={attachments.length}
                    attachmentPageCount={attachmentPageCount}
                    attachmentsUnlocked={attachmentsUnlocked}
                    onOpenAttachmentsModal={() => setIsAttachmentsModalOpen(true)}
                    onPrintCvPdf={handlePrintCvOnly}
                    onEditCv={() => {
                      setCurrentFormStep(1);
                      handleSelectBuildTab('review');
                    }}
                    onPageCountChange={setCvPageCount}
                    hasPdfPass={hasValidPdfPass}
                    onRequestPdfDownload={handleTriggerPdfDownload}
                    onOpenPrintView={() => {
                      setBuildTab('approve');
                      setIsPrintView(true);
                    }}
                    onOpenExportModal={() => setIsExportModalOpen(true)}
                  />
                </section>

                {/* Mobile Offscreen Print Render */}
                <div className="lg:hidden">
                  <ResumePreview
                    resume={resume}
                    onUpdateResume={(updated) => setResume(updated)}
                    template={template}
                    accentColor={accentColor}
                    printOnly
                    hideWatermark={watermarkRemoved}
                    isGeneratingPdf={isGeneratingPdf}
                    attachments={attachments}
                    attachmentCount={attachments.length}
                    attachmentPageCount={attachmentPageCount}
                    attachmentsUnlocked={attachmentsUnlocked}
                    onPageCountChange={setCvPageCount}
                  />
                </div>

                {/* Full-screen preview modal if user clicks expand */}
                {isChatPreviewOpen && (
                  <div
                    role="dialog"
                    aria-modal="true"
                    aria-label="Full-screen preview"
                    className="no-print fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex flex-col animate-fadeIn"
                  >
                    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                      <ResumePreview
                        resume={resume}
                        onUpdateResume={(updated) => setResume(updated)}
                        template={template}
                        onSelectTemplate={(tmpl) => setTemplate(tmpl)}
                        onOpenTemplateGallery={() => setIsWorkspaceTemplatePickerOpen(true)}
                        accentColor={accentColor}
                        onSelectAccent={(color) => setAccentColor(color)}
                        isFullscreen
                        onToggleFullscreen={() => setIsChatPreviewOpen(false)}
                        onBackToChat={() => setIsChatPreviewOpen(false)}
                        onOpenExportModal={() => {
                          setIsChatPreviewOpen(false);
                          setIsExportModalOpen(true);
                        }}
                        onOpenPrintView={() => {
                          setIsChatPreviewOpen(false);
                          setBuildTab('approve');
                          setIsPrintView(true);
                        }}
                        hasPdfPass={hasValidPdfPass}
                        onRequestPdfDownload={handleTriggerPdfDownload}
                        hideWatermark={watermarkRemoved}
                        isGeneratingPdf={isGeneratingPdf}
                        attachments={attachments}
                        attachmentCount={attachments.length}
                        attachmentPageCount={attachmentPageCount}
                        attachmentsUnlocked={attachmentsUnlocked}
                        onOpenAttachmentsModal={() => setIsAttachmentsModalOpen(true)}
                        onPrintCvPdf={handlePrintCvOnly}
                        onEditCv={() => {
                          setIsChatPreviewOpen(false);
                          setCurrentFormStep(1);
                          handleSelectBuildTab('review');
                        }}
                        onPageCountChange={setCvPageCount}
                      />
                    </div>
                  </div>
                )}
              </div>
            ) : buildTab === 'review' ? (
              <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden relative">
                {/* Left Pane: 5-Step CV Form */}
                <section
                  aria-label="5-Step CV Form"
                  className="flex-1 min-h-0 flex flex-col overflow-hidden bg-slate-50 dark:bg-slate-900 lg:w-[48%] xl:w-[45%] lg:shrink-0 lg:border-r lg:border-slate-200 dark:lg:border-slate-800"
                >
                  <StepByStepForm
                    resume={resume}
                    onUpdateResume={(updated) => {
                      didUserStartSessionEditRef.current = true;
                      setResume(updated);
                    }}
                    targetJob={targetJob}
                    currentStep={currentFormStep}
                    onStepChange={(step) => setCurrentFormStep(step)}
                    onComplete={() => handleSelectBuildTab('approve')}
                  />
                </section>

                {/* Right Pane: Live Formatted CV Canvas on Desktop */}
                <section
                  aria-label="Live CV Canvas"
                  className="hidden lg:flex flex-1 min-h-0 flex-col overflow-hidden bg-slate-100 dark:bg-slate-950"
                >
                  <ResumePreview
                    resume={resume}
                    onUpdateResume={(updated) => setResume(updated)}
                    template={template}
                    onSelectTemplate={(tmpl) => setTemplate(tmpl)}
                    onOpenTemplateGallery={() => setIsWorkspaceTemplatePickerOpen(true)}
                    accentColor={accentColor}
                    onSelectAccent={(color) => setAccentColor(color)}
                    hideWatermark={watermarkRemoved}
                    isGeneratingPdf={isGeneratingPdf}
                    attachments={attachments}
                    attachmentCount={attachments.length}
                    attachmentPageCount={attachmentPageCount}
                    attachmentsUnlocked={attachmentsUnlocked}
                    onOpenAttachmentsModal={() => setIsAttachmentsModalOpen(true)}
                    onPrintCvPdf={handlePrintCvOnly}
                    onEditCv={() => {
                      setCurrentFormStep(1);
                      handleSelectBuildTab('review');
                    }}
                    onPageCountChange={setCvPageCount}
                    hasPdfPass={hasValidPdfPass}
                    onRequestPdfDownload={handleTriggerPdfDownload}
                    onOpenPrintView={() => {
                      setBuildTab('approve');
                      setIsPrintView(true);
                    }}
                    onOpenExportModal={() => setIsExportModalOpen(true)}
                  />
                </section>

                {/* Mobile Offscreen Print Render */}
                <div className="lg:hidden">
                  <ResumePreview
                    resume={resume}
                    onUpdateResume={(updated) => setResume(updated)}
                    template={template}
                    accentColor={accentColor}
                    printOnly
                    hideWatermark={watermarkRemoved}
                    isGeneratingPdf={isGeneratingPdf}
                    attachments={attachments}
                    attachmentCount={attachments.length}
                    attachmentPageCount={attachmentPageCount}
                    attachmentsUnlocked={attachmentsUnlocked}
                    onPageCountChange={setCvPageCount}
                  />
                </div>
              </div>
            ) : (
              <ApprovePanel
                resume={resume}
                onUpdateResume={(updated) => setResume(updated)}
                template={template}
                onSelectTemplate={(tmpl) => setTemplate(tmpl)}
                accentColor={accentColor}
                onSelectAccent={(color) => setAccentColor(color)}
                onOpenTemplateGallery={() => setIsWorkspaceTemplatePickerOpen(true)}
                onEditStep={(step) => {
                  setCurrentFormStep(step);
                  handleSelectBuildTab('review');
                }}
                isFullscreen={isFullscreen}
                onToggleFullscreen={() => setIsFullscreen((prev) => !prev)}
                onOpenExportModal={() => setIsExportModalOpen(true)}
                onOpenPrintView={() => {
                  setIsFullscreen(false);
                  setIsPrintView(true);
                }}
                watermarkRemoved={watermarkRemoved}
                isGeneratingPdf={isGeneratingPdf}
                attachments={attachments}
                attachmentPageCount={attachmentPageCount}
                attachmentsUnlocked={attachmentsUnlocked}
                onOpenAttachmentsModal={() => setIsAttachmentsModalOpen(true)}
                onPageCountChange={setCvPageCount}
                onGoToApply={() => {
                  userManuallyNavigatedRef.current = true;
                  setAppMode('apply');
                }}
                hasPdfPass={hasValidPdfPass}
                onRequestPdfDownload={handleTriggerPdfDownload}
              />
            )}
          </div>
        </main>
      )}

      {/* Upload Job Advert & CV Structuring Modal */}
      <JobAdvertModal
        isOpen={isTargetModalOpen}
        onClose={() => setIsTargetModalOpen(false)}
        targetJob={targetJob}
        onUpdateTargetJob={(job) => setTargetJob(job)}
        audit={atsAudit}
        resume={resume}
        onUpdateResume={(r) => setResume(r)}
        onAdvertExtractedAndStructured={handleAdvertExtractedAndStructured}
      />

      {/* Export & PDF Download Modal */}
      <ExportModal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
        resume={resume}
        targetJob={targetJob}
        template={template}
        onDownloadPdf={() => {
          setIsExportModalOpen(false);
          handleTriggerPdfDownload();
        }}
      />

      {/* ID Copy & Certificates Attachment Manager */}
      <AttachmentsModal
        isOpen={isAttachmentsModalOpen}
        onClose={() => setIsAttachmentsModalOpen(false)}
        attachments={attachments}
        onChangeAttachments={handleChangeAttachments}
        cvPageCount={cvPageCount}
        attachmentsUnlocked={attachmentsUnlocked}
        hasBasicPass={hasValidPdfPass}
        maxPages={effectiveMaxPages}
        onRequireUpgrade={() => {
          setIsAttachmentsModalOpen(false);
          openPaymentModalForTier('clean_docs');
        }}
      />

      {/* PDF Resume Download Payment Modal (ZAR: R9 · R15 · R19 + Difference Upgrades) */}
      <PdfPaymentModal
        isOpen={isPdfPaymentModalOpen}
        onClose={() => setIsPdfPaymentModalOpen(false)}
        candidateName={resume?.personalInfo?.fullName || ''}
        defaultEmail={resume?.personalInfo?.email || ''}
        templateName={template.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
        existingPass={hasValidPdfPass ? pdfPaymentPass : null}
        initialSelectedTier={pdfPaymentModalTier}
        attachmentsCount={attachments.length}
        attachmentsPageCount={attachmentPageCount}
        onOpenAttachments={() => setIsAttachmentsModalOpen(true)}
        authUser={authUser}
        authToken={authToken}
        onOpenTerms={() => openLegalModal('terms')}
        onRequireCandidateAuth={() => {
          setIsPdfPaymentModalOpen(false);
          openAuthModal({
            defaultRole: 'candidate',
            defaultMode: 'register',
            reason:
              'Sign in with Google to save your CV across devices and unlock the R19/year Candidate Profile (unlimited watermark-free CV downloads for 1 year).',
          });
        }}
        onPaymentSuccess={(pass) => {
          didUserStartSessionEditRef.current = true;
          setPdfPaymentPass(pass);
          persistPurchasedReceipt(pass.receiptId);
          try {
            localStorage.setItem('spana_pdf_pass', JSON.stringify(pass));
          } catch {
            // ignore
          }
          if (pass.tier === 'candidate_verification' || pass.verifiedProfileActive) {
            void persistProgressToAccount();
          }
          setRecentDiffNotice(`Payment confirmed (${pass.receiptId}) — ${pass.planLabel} unlocked`);
          setTimeout(() => setRecentDiffNotice(null), 5000);
        }}
        onDownloadNow={(activePass) => {
          didUserStartSessionEditRef.current = true;
          setIsPdfPaymentModalOpen(false);
          setTimeout(() => {
            executeIsolatedPrintAndConsume(activePass);
          }, 150);
        }}
      />

      {/* Full-Page Welcome / Pre-Populated Templates Showcase & Workspace Template Picker */}
      <BuilderOnboardingFlow
        stage={onboardingStage || (isWorkspaceTemplatePickerOpen ? 'templates' : null)}
        selectedTemplate={template}
        accentColor={accentColor}
        isWorkspacePicker={isWorkspaceTemplatePickerOpen && onboardingStage === null}
        authUser={authUser}
        onOpenAuthModal={() =>
          openAuthModal({
            defaultRole: 'candidate',
            defaultMode: 'register',
            reason:
              'Sign in with Google to open your R19/yr Candidate Profile — get unlimited watermark-free CV downloads for 1 year and automatic email matched job alerts.',
          })
        }
        onOpenTerms={(section) => openLegalModal(section || 'terms')}
        onReadyToStart={() => {
          markVisitedAppCookie();
          setAreCookiesActive(hasActiveAppCookies());
          setOnboardingStage('templates');
        }}
        onBackToWelcome={() => {
          if (isWorkspaceTemplatePickerOpen && onboardingStage === null) {
            setIsWorkspaceTemplatePickerOpen(false);
          } else {
            setOnboardingStage('welcome');
          }
        }}
        onSelectTemplateAndStartForm={(chosenTemplate) => {
          if (isWorkspaceTemplatePickerOpen && onboardingStage === null) {
            setTemplate(chosenTemplate);
            setIsWorkspaceTemplatePickerOpen(false);
          } else {
            handleStartBuildingFromWelcome(chosenTemplate);
          }
        }}
      />

      {/* Brief UI Quick Tutorial */}
      <UiTutorialCard
        step={tutorialStep}
        onNext={() => setTutorialStep((prev) => (prev === null ? null : prev + 1))}
        onPrev={() => setTutorialStep((prev) => (prev === null ? null : Math.max(0, prev - 1)))}
        onClose={() => {
          setTutorialStep(null);
          try {
            localStorage.setItem('spana_tutorial_seen_v1', '1');
          } catch {
            // ignore
          }
        }}
        onSelectBuildTab={(tab) => handleSelectBuildTab(tab)}
        onOpenPrintView={() => {
          setIsFullscreen(false);
          setBuildTab('approve');
          setIsPrintView(true);
          setTutorialStep(null);
          try {
            localStorage.setItem('spana_tutorial_seen_v1', '1');
          } catch {
            // ignore
          }
        }}
      />

      {/* Cookie Progress Auto-Save Notification (only shown on first-time visit) */}
      <CookieNoticeBanner
        visible={showCookieNotice && !(authUser || activeFirebaseUid)}
        onAcknowledge={handleAcknowledgeCookieNotice}
      />

      {/* Top-Center Live Typing Mirror Bubble */}
      <TypingMirrorBubble activeTemplateLabel={appMode === 'build' ? activeTemplateLabel : undefined} />

      {/* App & Profile Settings Modal (exclusive to logged-in users) */}
      <SettingsModal
        isOpen={isSettingsOpen && Boolean(authUser)}
        onClose={() => setIsSettingsOpen(false)}
        authUser={authUser}
        authToken={authToken}
        isDarkMode={isDarkMode}
        onToggleDarkMode={handleToggleDarkMode}
        isAccountSynced={isAccountSynced}
        lastSavedText={lastSavedText}
        onSyncNow={async () => {
          await persistProgressToAccount();
          setRecentDiffNotice('Progress stored on your account — accessible on any device.');
          setTimeout(() => setRecentDiffNotice(null), 3500);
        }}
        onEditCvProfile={() => {
          setAppMode('build');
          handleSelectBuildTab('review');
          setCurrentFormStep(1);
        }}
        onOpenLegal={(section) => openLegalModal(section || 'privacy')}
        onLogout={handleLogout}
        onUserUpdated={(updatedUser) => setAuthUser(updatedUser)}
        onOpenAdmin={() => navigateAdmin(true)}
      />

      {/* Rectangular Ad Strip Booking Modal (Dynamically Priced by Frequent Users & Scroll Position) */}
      <AdvertiseModal
        isOpen={advertiseModalOpen}
        onClose={() => setAdvertiseModalOpen(false)}
        defaultPlacement={advertiseDefaultPlacement}
        defaultSlotPosition={advertiseDefaultSlotPosition}
        authUser={authUser}
        authToken={authToken}
        onRequireAuth={() => {
          setAdvertiseModalOpen(false);
          openAuthModal({
            defaultRole: 'employer',
            defaultMode: 'register',
            reason: 'Sign in with Google to book an Advertisement Strip across Explore and Apply feeds.',
          });
        }}
      />

      {/* Ad Strip Expiry & Competitive Replacement Bidding Modal */}
      <AdBidModal
        isOpen={Boolean(bidModalAdId)}
        adId={bidModalAdId}
        onClose={() => setBidModalAdId(null)}
        authUser={authUser}
        authToken={authToken}
        onRequireAuth={() => {
          openAuthModal({
            defaultRole: 'employer',
            defaultMode: 'login',
            reason: 'Sign in with your Google account to bid higher or defend this ad strip.',
          });
        }}
      />

      {/* Optional Google Profile Sign-In Modal (Unlocks R19 Annual Candidate Profile & Email Alerts) */}
      <AuthModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
        onAuthSuccess={handleAuthSuccess}
        context={authModalContext}
        defaultSaId={resume?.personalInfo?.idNumber || ''}
        defaultFullName={resume?.personalInfo?.fullName || ''}
        defaultEmail={resume?.personalInfo?.email || ''}
        onReturnToWelcome={() => setOnboardingStage('welcome')}
      />

      {/* Offline Missed Open Matches + Active-Session 5-Second Auto-Send Email Overlay */}
      {authUser && (
        <MatchedJobsNotificationOverlay
          userEmail={authUser.email || resume?.personalInfo?.email}
          missedOfflineMatches={missedOfflineMatches}
          lastOnlineAt={missedLastOnlineAt}
          onDismissMissed={(jobs) => {
            ackNotificationsOnServer(
              [],
              jobs.map((j) => j.id)
            );
            setMissedOfflineMatches([]);
          }}
          onViewMissedInApply={(jobs) => {
            userManuallyNavigatedRef.current = true;
            ackNotificationsOnServer(
              [],
              jobs.map((j) => j.id)
            );
            setMissedOfflineMatches([]);
            setAppMode('apply');
          }}
          onEmailMissedMatches={async (jobs, signal) => {
            await sendMatchedJobsViaServer(jobs, signal, true);
            if (signal?.aborted) {
              throw new DOMException('Job match sending was cancelled.', 'AbortError');
            }
            await ackNotificationsOnServer(
              jobs.map((j) => j.id),
              []
            );
            const sentIds = new Set(jobs.map((j) => j.id));
            setMissedOfflineMatches((prev) => prev.filter((m) => !sentIds.has(m.id)));
          }}
          autoSendMatches={autoSendMatches}
          onAutoSendNow={async (jobs, signal) => {
            const openJobs = jobs.filter((j) => isVacancyActive(j.closingDate));
            if (openJobs.length === 0) {
              setAutoSendMatches([]);
              return;
            }
            await sendMatchedJobsViaServer(openJobs, signal);
            if (signal?.aborted) {
              throw new DOMException('Job match sending was cancelled.', 'AbortError');
            }
            await ackNotificationsOnServer(
              openJobs.map((j) => j.id),
              []
            );
            setAutoSendMatches([]);
          }}
          onCancelAutoSend={(jobs) => {
            ackNotificationsOnServer(
              [],
              jobs.map((j) => j.id)
            );
            setAutoSendMatches([]);
          }}
        />
      )}

      {/* Post-Download Prompt -> Go to Apply */}
      {showPostDownloadApplyPrompt && (
        <div
          className="no-print fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fadeIn"
          role="dialog"
          aria-modal="true"
          aria-labelledby="post-download-apply-title"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 id="post-download-apply-title" className="text-base font-bold text-slate-900 dark:text-white">
                    CV Ready to Apply
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Next step: browse vacancies matched to your qualifications.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowPostDownloadApplyPrompt(false)}
                className="p-1.5 rounded-md text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex flex-col gap-2 pt-1">
              {generatedPdfDownload && (
                <a
                  href={generatedPdfDownload.blobUrl}
                  download={generatedPdfDownload.filename}
                  className="w-full px-3 py-1.5 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-100 text-[11px] font-bold flex items-center justify-center gap-1.5 shadow-sm transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    Save {generatedPdfDownload.filename}
                    {generatedPdfDownload.pageCount > 1 ? ` (${generatedPdfDownload.pageCount} pages)` : ''}
                  </span>
                </a>
              )}
              <button
                type="button"
                onClick={() => {
                  userManuallyNavigatedRef.current = true;
                  setShowPostDownloadApplyPrompt(false);
                  setIsPrintView(false);
                  setAppMode('apply');
                }}
                className="w-full px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center justify-center gap-1.5 shadow-sm transition-colors cursor-pointer"
              >
                <Briefcase className="w-3.5 h-3.5" />
                <span>Go to Apply</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setShowPostDownloadApplyPrompt(false)}
                className="w-full px-3 py-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-bold transition-colors cursor-pointer"
              >
                Stay in CV Builder
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Small POPIA & South African Law Terms Footer */}
      <LegalFooterBar onOpenTerms={(section) => openLegalModal(section || 'terms')} />

      {/* Terms & Conditions / POPIA Privacy Modal */}
      <LegalTermsModal
        isOpen={isLegalModalOpen}
        onClose={closeLegalModal}
        initialSection={legalModalSection}
        canDeleteAccount={Boolean(authUser || activeFirebaseUid)}
        onDeleteAccountData={handleDeleteAccountData}
      />
    </div>
  );
}
