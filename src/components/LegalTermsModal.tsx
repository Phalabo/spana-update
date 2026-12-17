import React, { useEffect, useRef, useState } from 'react';
import { X, ShieldCheck, Scale, FileText, Lock, Cookie, Mail, Phone, MapPin, Trash2, Loader2 } from 'lucide-react';

export type LegalModalSection = 'terms' | 'copyright' | 'privacy';

interface LegalTermsModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialSection?: LegalModalSection;
  canDeleteAccount?: boolean;
  onDeleteAccountData?: () => Promise<void>;
}

export const LegalTermsModal: React.FC<LegalTermsModalProps> = ({
  isOpen,
  onClose,
  initialSection = 'terms',
  canDeleteAccount = false,
  onDeleteAccountData,
}) => {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteSuccess, setDeleteSuccess] = useState<string | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const copyrightSectionRef = useRef<HTMLElement | null>(null);
  const privacySectionRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setTimeout(() => {
      if (initialSection === 'copyright' && copyrightSectionRef.current) {
        copyrightSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (initialSection === 'privacy' && privacySectionRef.current) {
        privacySectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTo({ top: 0, behavior: 'auto' });
      }
    }, 40);
    return () => window.clearTimeout(timer);
  }, [isOpen, initialSection]);

  if (!isOpen) return null;

  const handleConfirmDelete = async () => {
    if (!onDeleteAccountData) return;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      await onDeleteAccountData();
      setConfirmingDelete(false);
      setDeleteSuccess('Your account profile and cloud CV progress have been permanently deleted under POPIA Section 24.');
    } catch (err: any) {
      setDeleteError(err?.message || 'Could not delete account data right now. Please contact spana support.');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs animate-fadeIn"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="spana-legal-modal-title"
    >
      <div
        className="w-full max-w-2xl bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <Scale className="w-4 h-4" />
            </div>
            <div>
              <h2
                id="spana-legal-modal-title"
                className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white tracking-tight"
              >
                Terms &amp; Conditions of Use &amp; POPIA Privacy Notice
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Phalabo Business Solutions (Pty) Ltd · Reg No. 2025/609503/07 · Republic of South Africa
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Close legal terms"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div ref={scrollContainerRef} className="p-5 overflow-y-auto space-y-4 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
          <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800 text-[11px] text-emerald-900 dark:text-emerald-200 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <span>
              By accessing or using <strong>spana</strong> (&ldquo;the Platform&rdquo;), you agree to these Terms and Conditions of Use, governed by the laws of the Republic of South Africa, including POPIA, ECTA, the Consumer Protection Act, PAIA, the Employment Services Act, and the Cybercrimes Act.
            </span>
          </div>

          <section className="space-y-1.5">
            <h3 className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5 text-emerald-600" />
              <span>1. Operator Information (ECTA Section 43 Disclosures)</span>
            </h3>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1 text-[11px]">
              <p>
                <strong>Full Legal Name:</strong> Phalabo Business Solutions (Pty) Ltd
              </p>
              <p>
                <strong>CIPC Registration Number:</strong> 2025/609503/07
              </p>
              <p className="flex items-start gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                <span>
                  <strong>Physical Address &amp; Domicilium:</strong> 656 Zone C, Namakgale, Phalaborwa, 1391, Limpopo, Republic of South Africa
                </span>
              </p>
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="inline-flex items-center gap-1">
                  <Mail className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <strong>Email:</strong>{' '}
                  <a href="mailto:spana@phalabo.co.za" className="underline text-emerald-700 dark:text-emerald-400">
                    spana@phalabo.co.za
                  </a>
                </span>
                <span className="inline-flex items-center gap-1">
                  <Phone className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <strong>Tel:</strong>{' '}
                  <a href="tel:0715574456" className="underline text-emerald-700 dark:text-emerald-400">
                    071 557 4456
                  </a>
                </span>
              </p>
              <p>
                <strong>Statutory Information Officer &amp; Director (POPIA s55 / ECTA s43):</strong> Fortunate Masingi (all support &amp; privacy queries handled by <strong>spana support</strong> at{' '}
                <span className="font-semibold">spana@phalabo.co.za</span>)
              </p>
            </div>
            <p>
              All digital CV formatting passes (R9, R15) and annual Candidate Profile subscriptions (R19/year) are billed securely online in South African Rand (ZAR).
            </p>
          </section>

          <section
            id="spana-privacy-section"
            ref={privacySectionRef}
            className={`space-y-1.5 rounded-xl transition-colors ${
              initialSection === 'privacy'
                ? 'p-3 -mx-3 bg-emerald-50/50 dark:bg-emerald-950/25 ring-1 ring-emerald-200 dark:ring-emerald-800/70'
                : ''
            }`}
          >
            <h3 className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-emerald-600" />
              <span>2. Protection of Personal Information Act (POPIA Act 4 of 2013) &amp; Privacy Policy</span>
            </h3>
            <ul className="list-disc pl-4 space-y-1">
              <li>
                <strong>Purpose &amp; Consent (Sections 11 &amp; 13):</strong> Personal information you enter (such as your name, contact details, South African ID number if voluntarily supplied, employment history, qualifications, and uploaded ID/certificate files) is processed strictly to generate your CV, match you with active job vacancies, and—when you explicitly sign in with Google—sync your CV progress across devices and send matched job alerts to your email inbox.
              </li>
              <li>
                <strong>Minimality &amp; Optional Fields (Section 10):</strong> Providing a South African ID number or character references is strictly optional unless you choose to include them on your CV.
              </li>
              <li>
                <strong>Security Safeguards &amp; Cloud Storage (Sections 19 &amp; 72):</strong> Account-synced data (for signed-in / R19 Candidate Profile users) is transmitted over HTTPS and stored using Firebase / Google Cloud infrastructure subject to access controls and owner-only security rules. Cookie-tier drafts (R9 / R15) and uploaded attachments remain stored locally in your browser cookies and local device storage.
              </li>
              <li>
                <strong>Your Rights as a Data Subject (Sections 23–25):</strong> You have the right to access, correct, update, or request deletion of your personal information via <strong>spana support</strong> (<span className="font-semibold">spana@phalabo.co.za</span>), to withdraw consent (including disconnecting Google sign-in), and to lodge a complaint with the <strong>Information Regulator (South Africa)</strong> at{' '}
                <span className="font-mono text-[11px]">POPIAComplaints@inforegulator.org.za</span>.
              </li>
            </ul>
          </section>

          <section className="space-y-1.5">
            <h3 className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
              <Cookie className="w-3.5 h-3.5 text-emerald-600" />
              <span>3. Cookies &amp; Local Device Storage (POPIA &amp; ECTA)</span>
            </h3>
            <p>
              For guest, R9, and R15 users, spana uses essential browser cookies and local storage to retain your CV draft, template selection, and download pass validity (5–30 days). Clearing your browser cookies removes locally stored draft progress unless you sign in and store progress on your R19 Candidate Profile account.
            </p>
          </section>

          <section className="space-y-1.5">
            <h3 className="text-xs font-extrabold text-slate-900 dark:text-white">
              4. Consumer Protection Act (CPA 68 of 2008) &amp; ECTA Payments
            </h3>
            <ul className="list-disc pl-4 space-y-1">
              <li>
                <strong>Transparent Pricing:</strong> All prices are clearly displayed upfront in ZAR (R9 Download cookie pass, R15 Remove Watermark cookie pass with difference-only R6 upgrade from R9, and R19/year Candidate Profile subscription, alongside rectangular Ad Strips priced dynamically from verified frequent active users).
              </li>
              <li>
                <strong>Instant Digital Goods &amp; Cooling-Off (ECTA Section 42(2)(f) &amp; Section 44):</strong> PDF exports are generated and delivered immediately upon payment confirmation with your consent. Under ECTA, digital content supplied immediately is non-refundable once downloaded, except where a technical fault prevents delivery or as required by the CPA. For billing assistance, contact <strong>spana support</strong>.
              </li>
              <li>
                <strong>Annual Subscriptions (R19/year), Payment Tracing &amp; Renewal Reminders:</strong> R19/year grants 1 full year of unlimited watermark-free PDF downloads and account progress sync. Spana traces payment dates and expiry dates for all paid plans and sends automated renewal reminder emails (at 30 days, 7 days, and 1 day prior to expiry) so you can renew uninterrupted. You may cancel or manage renewal anytime prior to expiry or contact <strong>spana support</strong> at{' '}
                <span className="font-semibold">spana@phalabo.co.za</span> or <span className="font-semibold">071 557 4456</span>.
              </li>
            </ul>
          </section>

          <section className="space-y-1.5">
            <h3 className="text-xs font-extrabold text-slate-900 dark:text-white">
              5. Employment Services Act (Act 4 of 2014) &amp; Vacancy Disclaimer
            </h3>
            <p>
              In accordance with Section 15 of the Employment Services Act, spana does <strong>not</strong> charge job seekers any fee for job placement or employment. Fees apply solely to CV software formatting, PDF document generation, optional cloud profile storage, and business/advertising listings. Job vacancies displayed in the Explore and Apply tabs are aggregated from verified employers and public South African career portals; you apply directly on the employer&apos;s official application channel. Phalabo Business Solutions (Pty) Ltd does not guarantee interviews or employment outcomes.
            </p>
          </section>

          <section className="space-y-1.5">
            <h3 className="text-xs font-extrabold text-slate-900 dark:text-white">
              6. Acceptable Use, Cybercrimes Act (Act 19 of 2020) &amp; PAIA (Act 2 of 2000)
            </h3>
            <p>
              You warrant that all personal, identity, business registration, and qualification information you include in your CV, advertisement, or uploaded attachments is truthful and accurate. Falsifying identity numbers, academic certificates, business registrations, or attempting unauthorized access, scraping, or disruption of the Platform is prohibited and may be reported under the Cybercrimes Act. Formal requests for access to records under PAIA or POPIA may be directed to <strong>spana support</strong> at <span className="font-semibold">spana@phalabo.co.za</span> or 656 Zone C, Namakgale, Phalaborwa, 1391.
            </p>
          </section>

          <section
            id="spana-copyright-section"
            ref={copyrightSectionRef}
            className={`space-y-1.5 rounded-xl transition-colors ${
              initialSection === 'copyright'
                ? 'p-3 -mx-3 bg-emerald-50/50 dark:bg-emerald-950/25 ring-1 ring-emerald-200 dark:ring-emerald-800/70'
                : ''
            }`}
          >
            <h3 className="text-xs font-extrabold text-slate-900 dark:text-white">
              7. Copyright &amp; Intellectual Property (Copyright Act 98 of 1978)
            </h3>
            <p>
              spana is owned by <strong>Phalabo Business Solutions (Pty) Ltd</strong> and maintains all copyright, database, design, branding, template, and software intellectual property rights in the Platform. You retain full ownership of the personal biographical text and documents you input into your CV.
            </p>
          </section>

          <section className="space-y-1.5">
            <h3 className="text-xs font-extrabold text-slate-900 dark:text-white">
              8. Rectangular Ad Strips, Interests Engine &amp; POPIA Section 69 Opt-Out
            </h3>
            <ul className="list-disc pl-4 space-y-1">
              <li>
                <strong>Advertiser Accuracy:</strong> Businesses and institutions publishing rectangular Ad Strips warrant under the Consumer Protection Act (CPA) and Companies Act that their trading identity, pricing, and offers are lawful, truthful, and non-misleading.
              </li>
              <li>
                <strong>Advertising Strip Pricing &amp; ASA Compliance:</strong> Rectangular ad strips in Explore and Apply are billed upfront based on verified 30-day frequent active platform users and selected placement/duration. All creatives must comply with the Code of Advertising Practice (Advertising Regulatory Board of South Africa) and must not link to deceptive, harmful, or illegal websites.
              </li>
              <li>
                <strong>Interests Engine, Default Opt-In &amp; Marketing Opt-Out (POPIA Section 69):</strong> spana uses an automated Interests Engine (derived from career categories, skills, education, and province signals) to match relevant job alerts and rectangular ad strips. All registered user accounts are <strong>opted in by default</strong> to relevant advertisements and partner offers, and retain the unconditional right to <strong>unsubscribe or opt out at any time</strong> via <strong>Settings</strong> or by following the one-click unsubscribe link included in alerts. Users may also configure job match alert frequency (every 2 days by default, daily, weekly, or as matched) or turn off job match emails per account.
              </li>
              <li>
                <strong>Platform Moderation &amp; Governance:</strong> Appointed platform administrators under the Master Admin may pause or remove any Ad Strip that violates these Terms, misleads job seekers, or breaches South African law, without liability beyond pro-rata statutory remedies where applicable.
              </li>
            </ul>
          </section>

          {/* POPIA Section 24 In-App Data Deletion */}
          {(canDeleteAccount || deleteSuccess) && (
            <section className="p-3.5 rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/70 space-y-2">
              <h3 className="text-xs font-extrabold text-rose-900 dark:text-rose-200 flex items-center gap-1.5">
                <Trash2 className="w-3.5 h-3.5" />
                <span>POPIA Data Deletion (Section 24)</span>
              </h3>
              {deleteSuccess ? (
                <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                  {deleteSuccess}
                </p>
              ) : confirmingDelete ? (
                <div className="space-y-2">
                  <p className="text-[11px] text-rose-800 dark:text-rose-200">
                    This permanently deletes your saved cloud CV profile and account record from spana and signs you out. Local browser cookies can be cleared via Reset Draft. Continue?
                  </p>
                  {deleteError && (
                    <p className="text-[11px] font-semibold text-rose-700 dark:text-rose-300">{deleteError}</p>
                  )}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={handleConfirmDelete}
                      className="px-2 sm:px-3 py-1.5 rounded-md bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      {isDeleting ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
                      <span>{isDeleting ? 'Deleting...' : 'Confirm Permanent Deletion'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={() => setConfirmingDelete(false)}
                      className="px-2 sm:px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-bold cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <p className="text-[11px] text-slate-700 dark:text-slate-300">
                    Delete your signed-in account and cloud-saved CV progress directly under POPIA.
                  </p>
                  <button
                    type="button"
                    onClick={() => setConfirmingDelete(true)}
                    className="px-2 sm:px-3 py-1.5 rounded-md border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-900 hover:bg-rose-100 dark:hover:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-[11px] font-bold shrink-0 cursor-pointer"
                  >
                    Delete Account Data
                  </button>
                </div>
              )}
            </section>
          )}

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-[11px] flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-600 dark:text-slate-300">
            <span className="inline-flex items-center gap-1.5">
              <Mail className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>
                <strong>spana support:</strong>{' '}
                <a href="mailto:spana@phalabo.co.za" className="font-semibold underline">
                  spana@phalabo.co.za
                </a>
              </span>
            </span>
            <span className="inline-flex items-center gap-1">
              <Phone className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <a href="tel:0715574456" className="font-semibold underline">
                071 557 4456
              </a>
            </span>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-between gap-3">
          <p className="text-[10px] text-slate-500 dark:text-slate-400">
            spana is owned by Phalabo Business Solutions (pty) Ltd
          </p>
          <button
            type="button"
            onClick={onClose}
            className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold shrink-0 cursor-pointer transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};

interface LegalFooterBarProps {
  onOpenTerms: (section?: LegalModalSection) => void;
  className?: string;
}

export const LegalFooterBar: React.FC<LegalFooterBarProps> = ({ onOpenTerms, className = '' }) => {
  return (
    <footer
      className={`no-print shrink-0 bg-white/95 dark:bg-slate-900/95 border-t border-slate-200 dark:border-slate-800 px-3 sm:px-6 py-1.5 ${className}`}
    >
      <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-1 text-center sm:text-left">
        <p className="text-[9.5px] leading-tight text-slate-500 dark:text-slate-400">
          spana is owned by Phalabo Business Solutions (pty) Ltd
        </p>
        <div className="flex items-center gap-2 text-[9.5px] leading-tight text-slate-500 dark:text-slate-400 shrink-0">
          <a
            href="/terms"
            onClick={(e) => {
              e.preventDefault();
              onOpenTerms('terms');
            }}
            className="underline hover:text-emerald-700 dark:hover:text-emerald-400 font-semibold cursor-pointer transition-colors"
          >
            Terms &amp; Conditions
          </a>
          <span aria-hidden="true">·</span>
          <a
            href="/copyright"
            onClick={(e) => {
              e.preventDefault();
              onOpenTerms('copyright');
            }}
            className="underline hover:text-emerald-700 dark:hover:text-emerald-400 font-semibold cursor-pointer transition-colors"
          >
            Copyright
          </a>
          <span aria-hidden="true">·</span>
          <a
            href="/privacy"
            onClick={(e) => {
              e.preventDefault();
              onOpenTerms('privacy');
            }}
            className="underline hover:text-emerald-700 dark:hover:text-emerald-400 font-semibold cursor-pointer transition-colors"
          >
            POPIA Privacy &amp; Cookie Policy
          </a>
        </div>
      </div>
    </footer>
  );
};
