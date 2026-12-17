import React from 'react';
import {
  FileText,
  Check,
  ArrowRight,
  ArrowLeft,
  ArrowUp,
  Cookie,
  X,
  ChevronLeft,
  ChevronRight,
  ShieldCheck,
  CheckCircle2,
  Download,
  UserPlus,
  Cloud,
} from 'lucide-react';
import { ResumeData, TemplateId, AccentColor } from '../types/resume';
import { ResumePreview } from './ResumePreview';
import { TEMPLATES } from './TemplateSelector';
import { LegalFooterBar, LegalModalSection } from './LegalTermsModal';
import type { AuthUser } from '../types/auth';
import { SpanaReactionAvatar } from './SpanaReactionAvatar';

export const SAMPLE_TEMPLATE_RESUME: ResumeData = {
  personalInfo: {
    fullName: 'Thabo Mokoena',
    title: 'Financial Accountant & Operations Specialist',
    email: 'thabo.mokoena@example.co.za',
    phone: '072 555 0142',
    location: 'Sandton, Gauteng',
    whatsapp: '072 555 0142',
    github: '',
    website: '',
    idNumber: '9304185021084',
    maritalStatus: 'Single',
    drivingLicense: 'Code 8/B',
  },
  summary:
    'Detail-oriented South African Chartered Management Accountant with 6+ years of experience driving monthly financial reporting, SARS VAT/EMP201 compliance, budgeting, and operational cost controls across financial services and logistics teams.',
  experience: [
    {
      id: 'sample-exp-1',
      company: 'Apex Logistics South Africa',
      role: 'Senior Financial Accountant',
      location: 'Johannesburg, Gauteng',
      reference: 'Mrs. N. Dlamini (011 440 2190)',
      startDate: 'Jan 2022',
      endDate: 'Present',
      isCurrent: true,
      highlights: [
        'Prepared full-cycle monthly management accounts, cash-flow forecasts, and IFRS-compliant annual financial statements for R180M turnover division.',
        'Automated general ledger reconciliations in Sage Evolution and Excel, cutting month-end close turnaround from 9 days to 4 days.',
        'Managed SARS VAT201, PAYE, and statutory audit schedules with zero penalties across three consecutive audit cycles.',
      ],
    },
    {
      id: 'sample-exp-2',
      company: 'Ubuntu Retail Group',
      role: 'Junior Financial Analyst',
      location: 'Pretoria, Gauteng',
      reference: 'Mr. P. van der Merwe (012 310 8821)',
      startDate: 'Feb 2019',
      endDate: 'Dec 2021',
      isCurrent: false,
      highlights: [
        'Conducted branch variance analysis across 24 Gauteng and Limpopo retail stores, identifying R2.4M in annual supplier rebates.',
        'Reconciled daily POS settlements, creditors ledgers, and inventory write-offs in SAP ERP.',
      ],
    },
  ],
  education: [
    {
      id: 'sample-edu-1',
      level: 'Post Graduate',
      institution: 'University of Johannesburg',
      degree: 'BCom Honours in Accounting',
      field: 'Financial Accounting & Auditing',
      graduationDate: '2018',
      location: 'Johannesburg',
      gpa: 'Cum Laude',
      honors: 'Golden Key Society',
    },
    {
      id: 'sample-edu-2',
      level: 'University',
      institution: 'University of Johannesburg',
      degree: 'BCom Accounting',
      field: 'Commerce & Taxation',
      graduationDate: '2017',
      location: 'Johannesburg',
    },
  ],
  skills: {
    technical: ['IFRS Financial Reporting', 'SARS Tax & VAT Compliance', 'Budgeting & Forecasting', 'Internal Controls'],
    tools: ['Sage Pastel Evolution', 'SAP ERP', 'Microsoft Excel (Advanced)', 'Power BI'],
    soft: ['Stakeholder Reporting', 'Team Supervision', 'Analytical Problem Solving'],
  },
  projects: [],
  certifications: ['SAIPA Professional Accountant', 'SAGE Evolution Certified User'],
  languages: [
    { language: 'English', proficiency: 'Fluent' },
    { language: 'isiZulu', proficiency: 'Native' },
    { language: 'Sesotho', proficiency: 'Conversational' },
  ],
  characterReferences: [
    {
      id: 'sample-ref-1',
      name: 'Nomsa Dlamini',
      relationship: 'Finance Director',
      companyOrAffiliation: 'Apex Logistics South Africa',
      phoneOrEmail: '011 440 2190',
    },
  ],
};

export type OnboardingStage = 'welcome' | 'templates' | null;

interface BuilderOnboardingFlowProps {
  stage: OnboardingStage;
  selectedTemplate: TemplateId;
  accentColor: AccentColor;
  isWorkspacePicker?: boolean;
  onReadyToStart: () => void;
  onBackToWelcome: () => void;
  onSelectTemplateAndStartForm: (template: TemplateId) => void;
  authUser?: AuthUser | null;
  onOpenAuthModal?: () => void;
  onOpenTerms?: (section?: LegalModalSection) => void;
}

export const BuilderOnboardingFlow: React.FC<BuilderOnboardingFlowProps> = ({
  stage,
  selectedTemplate,
  accentColor,
  isWorkspacePicker = false,
  onReadyToStart,
  onBackToWelcome,
  onSelectTemplateAndStartForm,
  authUser = null,
  onOpenAuthModal,
  onOpenTerms,
}) => {
  const templatesScrollRef = React.useRef<HTMLDivElement | null>(null);
  const templateCardRefs = React.useRef<Record<string, HTMLDivElement | null>>({});
  const [showTemplatesScrollTop, setShowTemplatesScrollTop] = React.useState<boolean>(false);
  const [selectedWelcomeTier, setSelectedWelcomeTier] = React.useState<'r9' | 'r15' | 'r19'>('r19');

  React.useEffect(() => {
    if (stage !== 'templates') {
      setShowTemplatesScrollTop(false);
      return;
    }
    const timer = window.setTimeout(() => {
      const target = templateCardRefs.current[selectedTemplate];
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [stage, selectedTemplate]);

  if (!stage) return null;

  if (stage === 'welcome') {
    const handleStartClick = () => {
      onReadyToStart();
    };

    return (
      <div className="no-print fixed inset-0 z-50 bg-slate-50 dark:bg-slate-950 overflow-y-auto flex flex-col">
        {/* Top bar */}
        <header className="shrink-0 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-3 sm:px-6 lg:px-8 py-1.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/logo.png"
              alt="spana by Phalabo"
              className="w-[34px] h-[34px] rounded-md object-contain bg-white border border-slate-200/90 dark:border-slate-700 p-0.5 shadow-2xs shrink-0"
            />
            <div className="min-w-0 flex flex-col justify-center leading-none">
              <span className="text-lg sm:text-xl font-black tracking-tight text-slate-900 dark:text-white block leading-none">
                spana
              </span>
              <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 block leading-tight truncate">
                by Phalabo
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 ml-auto shrink-0 self-center">
            <span className="text-xs sm:text-base italic font-semibold text-slate-600 dark:text-slate-300 text-right whitespace-nowrap leading-none">
              find work, easy!
            </span>

            {authUser && (
              <div className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-bold">
                <Check className="w-3.5 h-3.5 shrink-0" />
                <span className="max-w-[160px] truncate">
                  {authUser.fullName || authUser.email || 'Signed in'}
                </span>
              </div>
            )}
          </div>
        </header>

        {/* Full-Page Welcome Body */}
        <main className="flex-1 flex flex-col justify-center max-w-7xl w-full mx-auto px-4 sm:px-8 py-8 sm:py-12 pb-24 space-y-6">
          {/* Spana Welcome Bubble */}
          <div className="w-full p-6 sm:p-8 rounded-2xl bg-white dark:bg-slate-900 border-2 border-emerald-500/60 shadow-xl flex items-start gap-4">
            <SpanaReactionAvatar state="greeting" size="lg" className="mt-0.5" />
            <div className="space-y-2.5 min-w-0">
              <span className="inline-flex items-center px-3 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-bold uppercase tracking-wider">
                WELCOME TO SPANA
              </span>
              <div className="space-y-2 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                <p>
                  Build your CV step by step with our guided form or with me, Spana, then download a polished PDF from a range of professional templates.
                </p>
                <p>
                  You&rsquo;ll be automatically matched with verified vacancies, learnerships, training programmes, and opportunities across South African companies and institutions.
                </p>
              </div>
            </div>
          </div>

          {/* Auto-Save Assurance Card (Above Pricing Plans) */}
          <div className="p-4 sm:p-5 rounded-2xl bg-slate-900 dark:bg-slate-900/90 text-white border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  authUser ? 'bg-emerald-500/15 text-emerald-400' : 'bg-amber-500/15 text-amber-400'
                }`}
              >
                {authUser ? <Cloud className="w-5 h-5" /> : <Cookie className="w-5 h-5" />}
              </div>
              <div className="space-y-1">
                <p className="text-xs sm:text-sm font-bold text-white flex items-center gap-2">
                  <span>Ready to Build?</span>
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                </p>
                <div className="space-y-1 text-[11px] sm:text-xs text-slate-300 leading-relaxed">
                  <p>
                    Progress Saved Automatically via Browser Cookies or cloud when signed in
                  </p>
                  <p>
                    Easy Google sign in for added convenience and security.
                  </p>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={handleStartClick}
              className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-[11px] font-bold flex items-center gap-1 shrink-0 cursor-pointer transition-colors self-end sm:self-center ml-auto"
            >
              <span>Start Building Free</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>

          {/* Pricing Tiers on Welcome Page (Incentivising R19 Annual Profile) */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-1 px-1">
              <div>
                <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white tracking-tight">
                  Simple Pay-As-You-Go &amp; Annual Profile Plans
                </h3>
                <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
                  Build and edit free anytime — pay securely online only when ready to download your A4 PDF.
                </p>
              </div>
              <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                R19/year unlocks unlimited downloads for just R4 more than R15
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* R9 Tier */}
              <div
                onClick={() => setSelectedWelcomeTier('r9')}
                className={`relative p-5 rounded-2xl flex flex-col justify-between gap-4 cursor-pointer transition-all ${
                  selectedWelcomeTier === 'r9'
                    ? 'bg-emerald-50/70 dark:bg-emerald-950/35 border-2 border-emerald-600 shadow-lg'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xs hover:border-emerald-300 dark:hover:border-emerald-700'
                }`}
              >
                {selectedWelcomeTier === 'r9' && (
                  <span className="absolute -top-2.5 right-4 px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-bold uppercase tracking-wider shadow-xs">
                    Selected
                  </span>
                )}
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-sm font-extrabold text-slate-900 dark:text-white">Download PDF</span>
                    <div className="text-right shrink-0">
                      <div className="flex items-baseline justify-end gap-1.5">
                        <span className="text-xs font-bold text-slate-400 line-through tabular-nums">R29</span>
                        <span
                          className={`text-lg font-black tabular-nums ${
                            selectedWelcomeTier === 'r9'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          R9
                        </span>
                      </div>
                      <span className="block text-[9.5px] font-medium text-emerald-700 dark:text-emerald-400">
                        Limited time offer
                      </span>
                    </div>
                  </div>
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Cookie pass · Valid for 5 days
                  </p>
                  <ul className="space-y-1.5 pt-1 text-xs text-slate-600 dark:text-slate-300">
                    <li className="flex items-start gap-1.5">
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      <span>Progress saved using cookies</span>
                    </li>
                    <li className="flex items-start gap-1.5">
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      <span>5 PDF downloads · Includes &ldquo;Drafted with spana.co.za&rdquo; watermark</span>
                    </li>
                    <li className="flex items-start gap-1.5">
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      <span>No sign-in required</span>
                    </li>
                  </ul>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    if (selectedWelcomeTier === 'r9') {
                      e.stopPropagation();
                      handleStartClick();
                    }
                  }}
                  className={`w-full px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                    selectedWelcomeTier === 'r9'
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm'
                      : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100'
                  }`}
                >
                  <span>{selectedWelcomeTier === 'r9' ? 'Continue with R9 Plan' : 'Start with R9 Plan'}</span>
                  {selectedWelcomeTier === 'r9' && <ArrowRight className="w-3 h-3" />}
                </button>
              </div>

              {/* R15 Tier */}
              <div
                onClick={() => setSelectedWelcomeTier('r15')}
                className={`relative p-5 rounded-2xl flex flex-col justify-between gap-4 cursor-pointer transition-all ${
                  selectedWelcomeTier === 'r15'
                    ? 'bg-emerald-50/70 dark:bg-emerald-950/35 border-2 border-emerald-600 shadow-lg'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xs hover:border-emerald-300 dark:hover:border-emerald-700'
                }`}
              >
                {selectedWelcomeTier === 'r15' && (
                  <span className="absolute -top-2.5 right-4 px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-bold uppercase tracking-wider shadow-xs">
                    Selected
                  </span>
                )}
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-sm font-extrabold text-slate-900 dark:text-white">Remove Watermark</span>
                    <div className="text-right shrink-0">
                      <div className="flex items-baseline justify-end gap-1.5">
                        <span className="text-xs font-bold text-slate-400 line-through tabular-nums">R55</span>
                        <span
                          className={`text-lg font-black tabular-nums ${
                            selectedWelcomeTier === 'r15'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          R15
                        </span>
                      </div>
                      <span className="block text-[9.5px] font-medium text-emerald-700 dark:text-emerald-400">
                        Limited time offer
                      </span>
                    </div>
                  </div>
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Cookie pass · Valid for 10 days
                  </p>
                  <ul className="space-y-1.5 pt-1 text-xs text-slate-600 dark:text-slate-300">
                    <li className="flex items-start gap-1.5">
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      <span>Clean, unwatermarked professional CV</span>
                    </li>
                    <li className="flex items-start gap-1.5">
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      <span>Upload &amp; merge SA ID + certificates (up to 20 pages)</span>
                    </li>
                    <li className="flex items-start gap-1.5">
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      <span>5 PDF downloads · No sign-in required</span>
                    </li>
                  </ul>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    if (selectedWelcomeTier === 'r15') {
                      e.stopPropagation();
                      handleStartClick();
                    }
                  }}
                  className={`w-full px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                    selectedWelcomeTier === 'r15'
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm'
                      : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100'
                  }`}
                >
                  <span>{selectedWelcomeTier === 'r15' ? 'Continue with R15 Plan' : 'Start with R15 Plan'}</span>
                  {selectedWelcomeTier === 'r15' && <ArrowRight className="w-3 h-3" />}
                </button>
              </div>

              {/* R19 Tier (Default Selected / Incentivised) */}
              <div
                onClick={() => setSelectedWelcomeTier('r19')}
                className={`relative p-5 rounded-2xl flex flex-col justify-between gap-4 cursor-pointer transition-all ${
                  selectedWelcomeTier === 'r19'
                    ? 'bg-emerald-50/70 dark:bg-emerald-950/35 border-2 border-emerald-600 shadow-lg'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xs hover:border-emerald-300 dark:hover:border-emerald-700'
                }`}
              >
                {selectedWelcomeTier === 'r19' && (
                  <span className="absolute -top-2.5 right-4 px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-bold uppercase tracking-wider shadow-xs">
                    Selected
                  </span>
                )}
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-sm font-black text-slate-900 dark:text-white">Candidate Profile</span>
                      <span className="px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold">
                        Best Value
                      </span>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="flex items-baseline justify-end gap-1.5">
                        <span className="text-xs font-bold text-slate-400 line-through tabular-nums">R119</span>
                        <span
                          className={`text-lg font-black tabular-nums shrink-0 ${
                            selectedWelcomeTier === 'r19'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          R19<span className="text-xs font-bold">/yr</span>
                        </span>
                      </div>
                      <span className="block text-[9.5px] font-medium text-emerald-700 dark:text-emerald-400">
                        Limited time offer
                      </span>
                    </div>
                  </div>
                  <p
                    className={`text-[11px] font-bold ${
                      selectedWelcomeTier === 'r19'
                        ? 'text-emerald-800 dark:text-emerald-300'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    Full 1-year pass · Unlimited downloads + saved profile
                  </p>
                  <ul className="space-y-1.5 pt-1 text-xs text-slate-700 dark:text-slate-200">
                    <li className="flex items-start gap-1.5">
                      <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      <span><strong>Progress stored on your account</strong></span>
                    </li>
                    <li className="flex items-start gap-1.5">
                      <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      <span><strong>Access progress on any device</strong></span>
                    </li>
                    <li className="flex items-start gap-1.5">
                      <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      <span><strong>Unlimited</strong> watermark-free CV downloads &amp; edits for 1 year</span>
                    </li>
                    <li className="flex items-start gap-1.5">
                      <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      <span>Merge SA ID/certificates (<strong>unlimited pages</strong>) &amp; email job alerts</span>
                    </li>
                  </ul>
                </div>

                {authUser ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      if (selectedWelcomeTier === 'r19') {
                        e.stopPropagation();
                        handleStartClick();
                      }
                    }}
                    className={`w-full px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                      selectedWelcomeTier === 'r19'
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm'
                        : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100'
                    }`}
                  >
                    <span>{selectedWelcomeTier === 'r19' ? 'Profile Ready · Build CV' : 'Start with R19 Plan'}</span>
                    {selectedWelcomeTier === 'r19' && <ArrowRight className="w-3 h-3" />}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={(e) => {
                      if (selectedWelcomeTier === 'r19') {
                        e.stopPropagation();
                        if (onOpenAuthModal) {
                          onOpenAuthModal();
                        } else {
                          handleStartClick();
                        }
                      }
                    }}
                    className={`w-full px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                      selectedWelcomeTier === 'r19'
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm'
                        : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100'
                    }`}
                  >
                    {selectedWelcomeTier === 'r19' && <UserPlus className="w-3 h-3" />}
                    <span>{selectedWelcomeTier === 'r19' ? 'Create Google Link' : 'Start with R19 Plan'}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </main>

        {onOpenTerms && <LegalFooterBar onOpenTerms={onOpenTerms} />}
      </div>
    );
  }

  // Stage === 'templates': Full-Page Templates Gallery centered on Selected Template
  return (
    <div
      ref={templatesScrollRef}
      onScroll={(e) => setShowTemplatesScrollTop(e.currentTarget.scrollTop > 220)}
      className="no-print fixed inset-0 z-50 bg-slate-100 dark:bg-slate-950 overflow-y-auto flex flex-col"
    >
      {/* Top Sticky Bar */}
      <header className="sticky top-0 z-20 shrink-0 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-3 sm:px-6 lg:px-8 py-1.5">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onBackToWelcome}
              className="px-2 sm:px-3 py-1.5 rounded-md bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3 h-3" />
              <span>{isWorkspacePicker ? 'Back to CV' : 'Back'}</span>
            </button>
            <div>
              <h1 className="text-sm sm:text-base font-black tracking-tight text-slate-900 dark:text-white leading-tight">
                Choose Your CV Template
              </h1>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Centered on your selected template ({TEMPLATES.find((t) => t.id === selectedTemplate)?.name || 'Geometric Dark'}). Click any card to continue.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0 self-end sm:self-auto">
            <button
              type="button"
              onClick={() => onSelectTemplateAndStartForm(selectedTemplate)}
              className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 shadow-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>
                {isWorkspacePicker
                  ? `Apply ${TEMPLATES.find((t) => t.id === selectedTemplate)?.name || 'Template'}`
                  : `Continue with ${TEMPLATES.find((t) => t.id === selectedTemplate)?.name || 'Template'}`}
              </span>
              <ArrowRight className="w-3 h-3" />
            </button>

            <span className="hidden lg:inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {authUser ? (
                <>
                  <Cloud className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Syncs to account</span>
                </>
              ) : (
                <>
                  <Cookie className="w-3.5 h-3.5 text-amber-500" />
                  <span>Auto-saves</span>
                </>
              )}
            </span>
          </div>
        </div>
      </header>

      {/* Full-Page 9-Template Pre-Populated Showcase Grid */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-8 py-6 sm:py-8 pb-24 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
          {TEMPLATES.map((tmpl) => {
            const isDefaultOrCurrent = tmpl.id === selectedTemplate;
            return (
              <div
                key={tmpl.id}
                ref={(el) => {
                  templateCardRefs.current[tmpl.id] = el;
                }}
                role="button"
                tabIndex={0}
                onClick={() => onSelectTemplateAndStartForm(tmpl.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectTemplateAndStartForm(tmpl.id);
                  }
                }}
                className={`group text-left rounded-2xl border overflow-hidden transition-all cursor-pointer flex flex-col bg-white dark:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                  isDefaultOrCurrent
                    ? 'border-emerald-600 ring-2 ring-emerald-500/40 shadow-xl scale-[1.01]'
                    : 'border-slate-200 dark:border-slate-800 hover:border-emerald-500 hover:shadow-lg shadow-2xs'
                }`}
              >
                {/* Live Pre-Populated Scaled A4 CV Preview */}
                <div className="relative h-72 w-full bg-slate-200/70 dark:bg-slate-950 overflow-hidden border-b border-slate-200 dark:border-slate-800 flex justify-center pt-3">
                  <div
                    className="pointer-events-none select-none origin-top shadow-xl"
                    style={{
                      width: '794px',
                      transform: 'scale(0.36)',
                      transformOrigin: 'top center',
                    }}
                  >
                    <ResumePreview
                      resume={SAMPLE_TEMPLATE_RESUME}
                      onUpdateResume={() => {}}
                      template={tmpl.id}
                      accentColor={accentColor}
                      isThumbnail
                    />
                  </div>

                  {tmpl.id === 'geometric-dark' && (
                    <span className="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-md bg-slate-900/90 text-white text-[10px] font-bold shadow">
                      Default
                    </span>
                  )}

                  {isDefaultOrCurrent && (
                    <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-bold flex items-center gap-1 shadow">
                      <Check className="w-3 h-3" />
                      <span>Selected</span>
                    </span>
                  )}
                </div>

                {/* Card Footer */}
                <div className="p-4 space-y-3 flex-1 flex flex-col justify-between">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                        <span
                          className="w-3 h-3 rounded-full inline-block shrink-0 border border-black/10"
                          style={{ backgroundColor: tmpl.swatch }}
                        />
                        {tmpl.name}
                      </span>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        {tmpl.category}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-2">
                      {tmpl.description}
                    </p>
                  </div>

                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Sample info included
                    </span>
                    <span className="px-3 py-1.5 rounded-lg bg-emerald-600 group-hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 transition-colors">
                      <span>{isWorkspacePicker ? 'Use Template' : 'Use & Enter Details'}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </main>

      {/* Bottom-left Scroll to Top button on CV Templates (visible only after scrolling down) */}
      {showTemplatesScrollTop && (
        <button
          type="button"
          onClick={() => templatesScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}
          className="no-print fixed bottom-5 left-5 z-[55] px-2 sm:px-3 py-1.5 rounded-md bg-slate-900/90 dark:bg-white/95 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-100 shadow-lg border border-slate-700/60 dark:border-slate-200 text-[11px] font-bold flex items-center gap-1 backdrop-blur-sm transition-all cursor-pointer animate-fadeIn"
          title="Scroll to top"
          aria-label="Scroll to top"
        >
          <ArrowUp className="w-3 h-3" />
          <span className="hidden sm:inline">Top</span>
        </button>
      )}

      {onOpenTerms && <LegalFooterBar onOpenTerms={onOpenTerms} />}
    </div>
  );
};

interface UiTutorialCardProps {
  step: number | null;
  onNext: () => void;
  onPrev: () => void;
  onClose: () => void;
  onSelectBuildTab?: (tab: 'chat' | 'review' | 'approve') => void;
  onOpenPrintView?: () => void;
}

const TUTORIAL_STEPS: Array<{
  title: string;
  reaction: 'greeting' | 'approve';
  body: string;
}> = [
  {
    title: 'Chat, Form & Preview',
    reaction: 'greeting',
    body: 'Three easy views to build your CV: Chat with Spana, open Form to add or edit fields yourself, or open Preview to see your CV & pick templates.',
  },
  {
    title: 'Pick Template & Download PDF',
    reaction: 'approve',
    body: 'Switch between the Chat, Form, and Preview views anytime, or open Print View to download your finished CV.',
  },
];

export const UiTutorialCard: React.FC<UiTutorialCardProps> = ({
  step,
  onNext,
  onPrev,
  onClose,
  onSelectBuildTab,
  onOpenPrintView,
}) => {
  if (step === null || step < 0 || step >= TUTORIAL_STEPS.length) return null;

  const current = TUTORIAL_STEPS[step];
  const isLast = step === TUTORIAL_STEPS.length - 1;

  return (
    <div className="no-print fixed bottom-16 sm:bottom-5 right-5 z-[55] w-[calc(100vw-2.5rem)] max-w-xs bg-slate-900 dark:bg-slate-800 text-white rounded-2xl shadow-2xl border border-slate-700 p-3.5 space-y-2.5 animate-fadeIn">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <SpanaReactionAvatar state={current.reaction} size="sm" className="!w-7 !h-7" />
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400 block leading-none">
              Quick Guide ({step + 1}/{TUTORIAL_STEPS.length})
            </span>
            <h3 className="text-xs font-extrabold text-white truncate mt-0.5">{current.title}</h3>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer shrink-0"
          title="Close guide"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Mini UI Workspace Screenshot Preview */}
      <div className="rounded-xl bg-slate-950 border border-slate-700/80 p-2 space-y-1.5">
        <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
          <div className="flex items-center gap-1">
            <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-[9px] font-bold text-white inline-flex items-center gap-0.5">
              <SpanaReactionAvatar state="greeting" size="xs" className="!w-3 !h-3" />
              <span>Chat</span>
            </span>
            <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[9px] font-semibold text-slate-300 inline-flex items-center gap-0.5">
              <FileText className="w-2.5 h-2.5 text-emerald-400" />
              <span>Form</span>
            </span>
            <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[9px] font-semibold text-slate-300 inline-flex items-center gap-0.5">
              <CheckCircle2 className="w-2.5 h-2.5 text-emerald-400" />
              <span>Preview</span>
            </span>
          </div>
          <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[9px] font-bold">
            PDF
          </span>
        </div>
        <div className="grid grid-cols-12 gap-1.5 h-14">
          <div className="col-span-7 rounded bg-slate-900 border border-slate-800 p-1.5 space-y-1">
            <div className="h-1.5 w-14 rounded bg-slate-600" />
            <div className="h-2.5 w-full rounded bg-slate-800 border border-slate-700" />
            <div className="h-2.5 w-4/5 rounded bg-slate-800 border border-slate-700" />
          </div>
          <div className="col-span-5 rounded bg-white p-1.5 space-y-1">
            <div className="h-2 w-full rounded-xs bg-slate-900" />
            <div className="h-1 w-3/4 rounded-xs bg-slate-300" />
            <div className="h-1 w-full rounded-xs bg-slate-200" />
            <div className="h-1 w-2/3 rounded-xs bg-slate-200" />
          </div>
        </div>
      </div>

      <p className="text-[11px] text-slate-300 leading-snug">{current.body}</p>

      {/* Interactive Build Action Buttons */}
      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
        <button
          type="button"
          onClick={() => onSelectBuildTab?.('chat')}
          className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10.5px] font-semibold text-white flex items-center gap-1 cursor-pointer"
        >
          <SpanaReactionAvatar state="greeting" size="xs" className="!w-3.5 !h-3.5" />
          <span>Chat</span>
        </button>
        <button
          type="button"
          onClick={() => onSelectBuildTab?.('review')}
          className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10.5px] font-semibold text-white flex items-center gap-1 cursor-pointer"
        >
          <FileText className="w-3 h-3 text-emerald-400" />
          <span>Form</span>
        </button>
        <button
          type="button"
          onClick={() => onSelectBuildTab?.('approve')}
          className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10.5px] font-semibold text-white flex items-center gap-1 cursor-pointer"
        >
          <CheckCircle2 className="w-3 h-3 text-emerald-400" />
          <span>Preview</span>
        </button>
        <button
          type="button"
          onClick={() => onOpenPrintView?.()}
          className="px-2 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-[10.5px] font-bold text-white flex items-center gap-1 cursor-pointer"
        >
          <Download className="w-3 h-3" />
          <span>PDF</span>
        </button>
      </div>

      <div className="flex items-center justify-between pt-1 border-t border-slate-800">
        <button
          type="button"
          onClick={onClose}
          className="text-[11px] font-semibold text-slate-400 hover:text-white cursor-pointer"
        >
          Dismiss
        </button>

        <div className="flex items-center gap-1.5">
          {step > 0 && (
            <button
              type="button"
              onClick={onPrev}
              className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
            >
              <ChevronLeft className="w-3 h-3" />
              <span>Back</span>
            </button>
          )}
          <button
            type="button"
            onClick={isLast ? onClose : onNext}
            className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
          >
            <span>{isLast ? 'Done' : 'Next'}</span>
            {!isLast && <ChevronRight className="w-3 h-3" />}
          </button>
        </div>
      </div>
    </div>
  );
};

interface CookieNoticeBannerProps {
  visible: boolean;
  onAcknowledge: () => void;
}

export const CookieNoticeBanner: React.FC<CookieNoticeBannerProps> = ({
  visible,
  onAcknowledge,
}) => {
  if (!visible) return null;

  return (
    <div className="no-print fixed bottom-0 inset-x-0 bg-slate-900 dark:bg-slate-950 text-slate-100 border-t border-slate-800 px-4 py-2.5 text-xs z-[60] shadow-2xl">
      <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          <Cookie className="w-4 h-4 text-amber-400 shrink-0" />
          <p className="text-[11px] sm:text-xs text-slate-200 leading-snug">
            <strong className="text-white">Cookies &amp; Auto-Save:</strong> spana uses essential browser cookies and local storage to save your CV details, template choice, and progress for 30 days so you don&apos;t lose your work.
          </p>
        </div>
        <button
          type="button"
          onClick={onAcknowledge}
          className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold shrink-0 cursor-pointer transition-colors"
        >
          Got it
        </button>
      </div>
    </div>
  );
};
