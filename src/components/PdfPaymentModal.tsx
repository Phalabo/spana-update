import React, { useState, useEffect, useCallback } from 'react';
import {
  X,
  CreditCard,
  ShieldCheck,
  CheckCircle2,
  Download,
  Lock,
  Loader2,
  Receipt,
  ExternalLink,
  RefreshCw,
  FilePlus2,
  Check,
  UserCheck,
} from 'lucide-react';
import type { AuthUser } from '../types/auth';

export type CvTierId = 'basic' | 'clean_docs' | 'candidate_verification';
export type PaymentPlanId = CvTierId | 'single' | 'watermark_removal';
export type PaymentMethodId = 'card' | 'eft' | 'snapscan' | 'paystack';

export interface PdfPaymentPass {
  paid: boolean;
  receiptId: string;
  plan: PaymentPlanId | 'advert';
  tier?: CvTierId | 'advert';
  planLabel: string;
  amountZar: number;
  paidTotalZar?: number;
  lastChargeZar?: number;
  subscriptionInterval?: 'annual';
  verifiedProfileActive?: boolean;
  certificateVerificationIncluded?: boolean;
  unlimitedDownloads?: boolean;
  watermarkRemoved?: boolean;
  attachmentsUnlocked?: boolean;
  maxPages?: number | null;
  method: PaymentMethodId | 'payfast' | 'paystack' | 'yoco';
  customerEmail: string;
  paidAt: string;
  expiresAt: string | null;
  remainingDownloads: number | null;
}

interface PdfPaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  candidateName: string;
  defaultEmail?: string;
  templateName: string;
  onPaymentSuccess: (pass: PdfPaymentPass) => void;
  onDownloadNow: (pass: PdfPaymentPass) => void;
  existingPass?: PdfPaymentPass | null;
  initialSelectedTier?: CvTierId;
  attachmentsCount?: number;
  attachmentsPageCount?: number;
  onOpenAttachments?: () => void;
  authUser?: AuthUser | null;
  authToken?: string | null;
  onRequireCandidateAuth?: () => void;
  onOpenTerms?: () => void;
}

interface PaystackTransactionResult {
  reference?: string;
  status?: string;
  trans?: string;
  transaction?: string;
}

interface PaystackPopInstance {
  resumeTransaction: (
    accessCode: string,
    callbacks?: {
      onSuccess?: (transaction: PaystackTransactionResult) => void;
      onCancel?: () => void;
      onError?: (error: { message?: string }) => void;
    }
  ) => void;
}

declare global {
  interface Window {
    PaystackPop?: new () => PaystackPopInstance;
  }
}

const TIER_DEFINITIONS: Array<{
  id: CvTierId;
  name: string;
  originalPriceZar: number;
  priceZar: number;
  tagline: string;
  bullets: string[];
}> = [
  {
    id: 'basic',
    name: 'Download Pass (R9)',
    originalPriceZar: 29,
    priceZar: 9,
    tagline: 'Progress saved using cookies · Valid for 5 days',
    bullets: [
      'Formatted multi-page A4 CV PDF conversion',
      'Progress saved using cookies (valid 5 days from purchase)',
      '5 PDF downloads included · Includes "Drafted with spana.co.za" watermark',
    ],
  },
  {
    id: 'clean_docs',
    name: 'Remove Watermark (R15)',
    originalPriceZar: 55,
    priceZar: 15,
    tagline: 'Clean, professional, unwatermarked look + certificate uploads · Valid for 10 days',
    bullets: [
      'Removes "Drafted with spana.co.za" watermark',
      'Option to upload certificates & ID for clean professional finish',
      'Progress saved using cookies · 5 PDF downloads included (valid 10 days)',
    ],
  },
  {
    id: 'candidate_verification',
    name: 'Candidate Profile (R19 Annual)',
    originalPriceZar: 119,
    priceZar: 19,
    tagline: 'Annual subscription (renews yearly) · Unlimited downloads, unlimited pages & saved profile',
    bullets: [
      'Progress stored on your account',
      'Access progress on any device',
      'Free unlimited watermark-free CV downloads for 1 full year',
      'Unlimited pages — merge SA ID & certificates with no page cap · Google login required',
    ],
  },
];

export function getActivePassCreditZar(pass?: PdfPaymentPass | null): number {
  if (!pass || !pass.paid) return 0;
  if (pass.expiresAt && new Date(pass.expiresAt).getTime() <= Date.now()) return 0;
  if (
    pass.remainingDownloads !== null &&
    pass.remainingDownloads !== undefined &&
    pass.remainingDownloads <= 0
  ) {
    return 0;
  }
  if (
    pass.tier === 'candidate_verification' ||
    pass.verifiedProfileActive ||
    pass.unlimitedDownloads ||
    (pass.paidTotalZar ?? pass.amountZar ?? 0) >= 19
  ) {
    return 19;
  }
  if (
    pass.tier === 'clean_docs' ||
    pass.attachmentsUnlocked ||
    pass.watermarkRemoved ||
    (pass.paidTotalZar ?? pass.amountZar ?? 0) >= 15
  ) {
    return 15;
  }
  return Math.max(9, pass.paidTotalZar ?? pass.amountZar ?? 9);
}

function loadPaystackScript(): Promise<typeof window.PaystackPop | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.PaystackPop) return Promise.resolve(window.PaystackPop);

  return new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>('script[src*="js.paystack.co/v2/inline.js"]');
    const timeoutId = window.setTimeout(() => resolve(window.PaystackPop || null), 6000);

    const onReady = () => {
      window.clearTimeout(timeoutId);
      resolve(window.PaystackPop || null);
    };

    if (existing) {
      existing.addEventListener('load', onReady, { once: true });
      existing.addEventListener(
        'error',
        () => {
          window.clearTimeout(timeoutId);
          resolve(null);
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://js.paystack.co/v2/inline.js';
    script.async = true;
    script.onload = onReady;
    script.onerror = () => {
      window.clearTimeout(timeoutId);
      resolve(null);
    };
    document.head.appendChild(script);
  });
}

export const PdfPaymentModal: React.FC<PdfPaymentModalProps> = ({
  isOpen,
  onClose,
  candidateName,
  defaultEmail = '',
  templateName,
  onPaymentSuccess,
  onDownloadNow,
  existingPass,
  initialSelectedTier,
  attachmentsCount = 0,
  attachmentsPageCount = 0,
  onOpenAttachments,
  authUser = null,
  authToken = null,
  onRequireCandidateAuth,
  onOpenTerms,
}) => {
  const [selectedTier, setSelectedTier] = useState<CvTierId>(initialSelectedTier || 'basic');
  const [customerEmail, setCustomerEmail] = useState<string>(defaultEmail);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [isVerifyingGateway, setIsVerifyingGateway] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmedPass, setConfirmedPass] = useState<PdfPaymentPass | null>(existingPass || null);
  const [isSandboxGateway, setIsSandboxGateway] = useState<boolean>(false);
  const [paystackPublicKey, setPaystackPublicKey] = useState<string>('');
  const [pendingGateway, setPendingGateway] = useState<{
    gateway: string;
    reference: string;
    accessCode?: string;
    authorizationUrl: string;
    amountZar: number;
    targetTier: CvTierId;
  } | null>(null);

  useEffect(() => {
    if (isOpen) {
      setConfirmedPass(existingPass || null);
      setErrorMsg(null);
      setPendingGateway(null);

      const credit = getActivePassCreditZar(existingPass);
      if (initialSelectedTier) {
        setSelectedTier(initialSelectedTier);
      } else if (credit === 9) {
        setSelectedTier('clean_docs');
      } else if (credit === 15) {
        setSelectedTier('candidate_verification');
      } else {
        setSelectedTier(attachmentsCount > 0 ? 'clean_docs' : 'basic');
      }

      if ((existingPass?.customerEmail || defaultEmail) && !customerEmail) {
        setCustomerEmail(existingPass?.customerEmail || defaultEmail);
      }
      loadPaystackScript();
      fetch('/api/payments/config')
        .then((res) => (res.ok ? res.json() : null))
        .then((cfg) => {
          if (cfg) {
            setIsSandboxGateway(Boolean(cfg.sandbox));
            if (cfg.publicKey) {
              setPaystackPublicKey(cfg.publicKey);
            }
          }
        })
        .catch(() => {
          // keep server-configured Paystack state
        });
    }
  }, [isOpen, existingPass, defaultEmail, customerEmail, initialSelectedTier, attachmentsCount]);

  const handleVerifyGateway = useCallback(
    async (ref: string, tierHint?: CvTierId) => {
      setIsVerifyingGateway(true);
      setErrorMsg(null);
      try {
        const effectiveTier = tierHint || pendingGateway?.targetTier;
        if (effectiveTier === 'candidate_verification') {
          const headers: Record<string, string> = {};
          if (authToken) headers.Authorization = `Bearer ${authToken}`;
          const res = await fetch(`/api/v1/payments/verify/${encodeURIComponent(ref)}`, {
            credentials: 'include',
            headers,
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok && data?.paid) {
            const annualExpiry =
              data?.wallet?.subscriptionExpiresAt ||
              new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
            const verifiedPass: PdfPaymentPass = {
              paid: true,
              receiptId: ref,
              plan: 'candidate_verification',
              tier: 'candidate_verification',
              planLabel: 'R19 / Year · Candidate Profile & Unlimited Downloads',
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
              customerEmail: authUser?.email || customerEmail || 'candidate@spana.co.za',
              paidAt: new Date().toISOString(),
              expiresAt: annualExpiry,
              remainingDownloads: null,
            };
            setPendingGateway(null);
            setConfirmedPass(verifiedPass);
            onPaymentSuccess(verifiedPass);
            return;
          }
          setErrorMsg(data?.error || 'R19 annual profile payment not yet confirmed. Complete checkout securely online and click Verify Payment.');
          return;
        }

        const res = await fetch(`/api/payments/verify/${encodeURIComponent(ref)}`);
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.paid && data?.pass) {
          setPendingGateway(null);
          setConfirmedPass(data.pass);
          onPaymentSuccess(data.pass);
        } else {
          setErrorMsg(data?.error || 'Payment not yet confirmed. Complete checkout securely online and click Verify Payment.');
        }
      } catch {
        setErrorMsg('Could not verify payment status right now. Please try again.');
      } finally {
        setIsVerifyingGateway(false);
      }
    },
    [onPaymentSuccess, pendingGateway?.targetTier, authToken, authUser?.email, customerEmail]
  );

  const launchPaystackPopup = useCallback(
    async (accessCode: string, reference: string, targetTier?: CvTierId) => {
      const PaystackPop = await loadPaystackScript();
      if (!PaystackPop) {
        setErrorMsg('Payment popup could not load. Click "Open Payment Page" below to complete checkout securely online.');
        return false;
      }

      try {
        const popup = new PaystackPop();
        popup.resumeTransaction(accessCode, {
          onSuccess: (transaction) => {
            handleVerifyGateway(transaction?.reference || reference, targetTier);
          },
          onCancel: () => {
            setErrorMsg('Checkout was closed before completing payment. Click "Open Payment Popup" or "Open Payment Page" to finish.');
          },
          onError: (err) => {
            setErrorMsg(
              err?.message || 'Payment popup encountered an issue. Use "Open Payment Page" below.'
            );
          },
        });
        return true;
      } catch {
        setErrorMsg('Could not open payment popup. Use "Open Payment Page" below to pay.');
        return false;
      }
    },
    [handleVerifyGateway]
  );

  if (!isOpen) return null;

  const rawActivePass = confirmedPass || existingPass || null;
  const activeCreditZar = getActivePassCreditZar(rawActivePass);
  const activePass = activeCreditZar > 0 ? rawActivePass : null;

  const activeTierDef = TIER_DEFINITIONS.find((t) => t.id === selectedTier) || TIER_DEFINITIONS[0];
  const chargeZar = Math.max(0, activeTierDef.priceZar - activeCreditZar);

  const isR19MissingCandidateAuth =
    selectedTier === 'candidate_verification' && (!authUser || authUser.role !== 'candidate');

  const startPaystackTransaction = async (tierToBuy: CvTierId) => {
    setErrorMsg(null);

    if (tierToBuy === 'candidate_verification' && (!authUser || authUser.role !== 'candidate')) {
      setErrorMsg('Please sign in with Google to open your profile and activate the R19 Annual option.');
      onRequireCandidateAuth?.();
      return;
    }

    const effectiveEmail = (customerEmail || activePass?.customerEmail || defaultEmail || authUser?.email || '').trim();
    if (tierToBuy !== 'candidate_verification' && (!effectiveEmail || !effectiveEmail.includes('@'))) {
      setErrorMsg('Please enter a valid email address for your payment receipt.');
      return;
    }

    const tierInfo = TIER_DEFINITIONS.find((t) => t.id === tierToBuy) || TIER_DEFINITIONS[0];
    const expectedChargeZar =
      tierToBuy === 'candidate_verification'
        ? 19
        : Math.max(0, tierInfo.priceZar - activeCreditZar);

    if (expectedChargeZar === 0 && activePass) {
      setConfirmedPass(activePass);
      onPaymentSuccess(activePass);
      return;
    }

    setIsSubmitting(true);
    try {
      if (tierToBuy === 'candidate_verification') {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        const callbackUrl = `${window.location.origin}/?payment_ref_ats=1&plan=candidate_verification`;
        const res = await fetch('/api/v1/payments/initialize', {
          method: 'POST',
          credentials: 'include',
          headers,
          body: JSON.stringify({
            type: 'verified_profile_annual',
            callbackUrl,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.authorizationUrl || !data?.transaction?.paystackReference) {
          throw new Error(data?.error || 'Could not initialize R19 Annual Candidate Profile checkout.');
        }

        const reference = String(data.transaction.paystackReference);
        setPendingGateway({
          gateway: 'paystack',
          reference,
          accessCode: data.accessCode,
          authorizationUrl: data.authorizationUrl,
          amountZar: 19,
          targetTier: 'candidate_verification',
        });

        if (data.accessCode) {
          await launchPaystackPopup(data.accessCode, reference, 'candidate_verification');
        }
        return;
      }

      const res = await fetch('/api/payments/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          plan: tierToBuy,
          existingReceiptId: activePass?.receiptId,
          method: 'paystack',
          customerEmail: effectiveEmail,
          candidateName: candidateName || 'Candidate',
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Online checkout could not be initialized. Please try again.');
      }

      if (data.alreadyUnlocked && data.pass) {
        setConfirmedPass(data.pass);
        onPaymentSuccess(data.pass);
        return;
      }

      if (data.publicKey) {
        setPaystackPublicKey(data.publicKey);
      }
      if (typeof data.sandbox === 'boolean') {
        setIsSandboxGateway(data.sandbox);
      }

      if (data.authorizationUrl && data.reference) {
        const pendingTx = {
          gateway: data.gateway || 'paystack',
          reference: data.reference,
          accessCode: data.accessCode,
          authorizationUrl: data.authorizationUrl,
          amountZar: typeof data.amountZar === 'number' ? data.amountZar : expectedChargeZar,
          targetTier: tierToBuy,
        };
        setPendingGateway(pendingTx);

        if (data.accessCode) {
          await launchPaystackPopup(data.accessCode, data.reference, tierToBuy);
        }
        return;
      }

      if (!data.pass) {
        throw new Error('Payment confirmation missing. Please try again.');
      }

      setConfirmedPass(data.pass);
      onPaymentSuccess(data.pass);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Payment failed. Please verify your details and try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    await startPaystackTransaction(selectedTier);
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-xs animate-fadeIn"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              {activePass ? <CheckCircle2 className="w-5 h-5" /> : <Lock className="w-4 h-4" />}
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white tracking-tight">
                {activePass ? 'Active Spana Pass' : 'Choose Your CV Package'}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {candidateName || 'Your CV'} · {templateName} Template
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        {pendingGateway ? (
          <div className="p-6 space-y-4 overflow-y-auto text-xs">
            <div className="p-4 rounded-2xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="font-bold text-slate-900 dark:text-white text-sm">
                  Complete R{pendingGateway.amountZar}.00 Payment Securely Online
                </p>
                {isSandboxGateway && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                    Test Mode
                  </span>
                )}
              </div>
              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                Complete your R{pendingGateway.amountZar}.00 ZAR checkout in the payment window. Once authorized, your pass unlocks automatically—or click <strong>Verify Payment</strong>.
              </p>
              <p className="font-mono text-[11px] text-slate-500">
                Reference: {pendingGateway.reference}
              </p>
            </div>

            {errorMsg && (
              <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[11px] font-semibold">
                {errorMsg}
              </div>
            )}

            <div className="flex flex-col gap-2.5">
              <div className="flex flex-col sm:flex-row gap-2.5">
                {pendingGateway.accessCode && (
                  <button
                    type="button"
                    onClick={() => launchPaystackPopup(pendingGateway.accessCode!, pendingGateway.reference, pendingGateway.targetTier)}
                    className="flex-1 px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center justify-center gap-1 shadow-sm transition-colors cursor-pointer"
                  >
                    <CreditCard className="w-3 h-3" />
                    <span>Open Payment Popup</span>
                  </button>
                )}

                <a
                  href={pendingGateway.authorizationUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 px-2 sm:px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-900 dark:text-white text-[11px] font-bold flex items-center justify-center gap-1 transition-colors"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Open Payment Page</span>
                </a>
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => handleVerifyGateway(pendingGateway.reference, pendingGateway.targetTier)}
                  disabled={isVerifyingGateway}
                  className="flex-1 px-2 sm:px-3 py-1.5 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3 h-3 ${isVerifyingGateway ? 'animate-spin' : ''}`} />
                  <span>{isVerifyingGateway ? 'Verifying payment...' : 'Verify Payment'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPendingGateway(null);
                    setErrorMsg(null);
                  }}
                  className="px-2 sm:px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-bold cursor-pointer"
                >
                  Back
                </button>
              </div>
            </div>
          </div>
        ) : (
          <form onSubmit={handleCheckout} className="p-5 space-y-4 overflow-y-auto text-xs">
            {/* Active Pass Credit Summary (shown whenever downloads remain) */}
            {activePass && (
              <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/80 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-800 dark:text-emerald-300">
                    <Receipt className="w-4 h-4" />
                    <span>Active Credit: R{activeCreditZar} Paid</span>
                  </span>
                  <span className="font-mono text-[10.5px] font-bold px-2 py-0.5 rounded bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800">
                    {activePass.unlimitedDownloads || activePass.remainingDownloads === null
                      ? 'Unlimited Downloads (Annual)'
                      : `${activePass.remainingDownloads} of 5 Downloads Left`}
                  </span>
                </div>
                <p className="text-[11px] text-emerald-900/80 dark:text-emerald-200/90">
                  {activeCreditZar >= 19
                    ? 'Your R19 Candidate Profile is active — enjoy unlimited watermark-free CV downloads and cross-device profile saves all year.'
                    : `Active through ${
                        activePass.expiresAt
                          ? new Date(activePass.expiresAt).toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' })
                          : activeCreditZar >= 15
                          ? '10 days'
                          : '5 days'
                      }. Upgrading to Remove Watermark (R15) only charges the R6 difference — or open a profile for R19/year for unlimited downloads.`}
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() => onDownloadNow(activePass)}
                    className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 shadow-2xs cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    <span>Download PDF Now</span>
                  </button>
                  {onOpenAttachments && activeCreditZar >= 15 && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenAttachments();
                      }}
                      className="px-2 sm:px-3 py-1.5 rounded-md bg-white dark:bg-slate-800 border border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <FilePlus2 className="w-3 h-3" />
                      <span>Manage ID &amp; Certs ({attachmentsCount})</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* 3 Pricing Tiers */}
            <div className="space-y-2.5">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {activePass ? 'Upgrade or Select Plan (Difference Pricing Active)' : '1. Select Your Plan'}
              </span>

              {TIER_DEFINITIONS.map((tier) => {
                const diffZar = Math.max(0, tier.priceZar - activeCreditZar);
                const isAlreadyIncluded = activeCreditZar >= tier.priceZar;
                const isSelected = selectedTier === tier.id;

                return (
                  <button
                    key={tier.id}
                    type="button"
                    onClick={() => setSelectedTier(tier.id)}
                    className={`w-full text-left p-3.5 rounded-xl border transition-all cursor-pointer ${
                      isSelected
                        ? 'border-emerald-600 bg-emerald-50/75 dark:bg-emerald-950/35 ring-2 ring-emerald-500/20'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/50 hover:border-slate-300 dark:hover:border-slate-600'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5">
                        <div
                          className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                            isSelected
                              ? 'border-emerald-600 bg-emerald-600 text-white'
                              : 'border-slate-300 dark:border-slate-600'
                          }`}
                        >
                          {isSelected && <Check className="w-2.5 h-2.5" />}
                        </div>
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-slate-900 dark:text-white">{tier.name}</span>
                            {tier.id === 'clean_docs' && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300">
                                <FilePlus2 className="w-2.5 h-2.5" />
                                <span>Up to 20 Pages</span>
                              </span>
                            )}
                            {tier.id === 'candidate_verification' && (
                              <>
                                <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300">
                                  <span>Best Value · R19/yr</span>
                                </span>
                                <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-950/70 text-blue-800 dark:text-blue-300">
                                  <UserCheck className="w-2.5 h-2.5" />
                                  <span>Google Profile</span>
                                </span>
                              </>
                            )}
                          </div>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 block mt-0.5">
                            {tier.tagline}
                          </span>
                          <ul className="mt-1.5 space-y-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                            {tier.bullets.map((b) => (
                              <li key={b} className="flex items-center gap-1.5">
                                <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                <span>{b}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        {isAlreadyIncluded ? (
                          <span className="inline-block px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold">
                            Included
                          </span>
                        ) : activeCreditZar > 0 && tier.id !== 'candidate_verification' ? (
                          <div>
                            <span className="font-black text-base text-emerald-700 dark:text-emerald-400 tabular-nums block">
                              +R{diffZar}
                            </span>
                            <span className="text-[10px] text-slate-400 line-through tabular-nums block">
                              R{tier.originalPriceZar}
                            </span>
                            <span className="block text-[9.5px] font-medium text-emerald-700 dark:text-emerald-400">
                              Limited time offer
                            </span>
                          </div>
                        ) : (
                          <div>
                            <div className="flex items-baseline justify-end gap-1">
                              <span className="text-[11px] font-semibold text-slate-400 line-through tabular-nums">
                                R{tier.originalPriceZar}
                              </span>
                              <span className="font-black text-base text-emerald-700 dark:text-emerald-400 tabular-nums">
                                R{tier.priceZar}{tier.id === 'candidate_verification' ? '/yr' : ''}
                              </span>
                            </div>
                            <span className="block text-[9.5px] font-medium text-emerald-700 dark:text-emerald-400">
                              Limited time offer
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {selectedTier !== 'candidate_verification' && activeCreditZar < 19 && (
              <div className="px-3 py-2 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/70 flex items-center justify-between gap-2 text-[11px] text-emerald-900 dark:text-emerald-200">
                <span>
                  Tip: Open a free profile for the <strong>R19/year</strong> option to save your CV across devices &amp; get unlimited downloads.
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedTier('candidate_verification')}
                  className="font-bold text-emerald-700 dark:text-emerald-300 hover:underline shrink-0 cursor-pointer"
                >
                  Choose R19 →
                </button>
              </div>
            )}

            {isR19MissingCandidateAuth && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 space-y-2">
                <p className="text-[11px] text-amber-900 dark:text-amber-200 font-medium leading-relaxed">
                  <strong>Open a Profile for R19 Unlimited Downloads:</strong> Sign in with Google once so we can save your CV and link your R19 annual unlimited downloads pass across any device. Standard R9–R15 passes work without signing in.
                </p>
                {onRequireCandidateAuth && (
                  <button
                    type="button"
                    onClick={onRequireCandidateAuth}
                    className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    <UserCheck className="w-3 h-3" />
                    <span>Sign in with Google for R19</span>
                  </button>
                )}
              </div>
            )}

            {attachmentsCount > 0 && selectedTier === 'basic' && activeCreditZar < 15 && (
              <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-800 dark:text-amber-300 font-medium">
                You have {attachmentsCount} attached document{attachmentsCount === 1 ? '' : 's'} ({attachmentsPageCount}{' '}
                {attachmentsPageCount === 1 ? 'page' : 'pages'}). Select <strong>R15 (Remove Watermark)</strong> or <strong>R19 (Candidate Profile)</strong> to merge them into your clean PDF.
              </div>
            )}

            {/* Paystack Checkout Section */}
            {chargeZar > 0 && !isR19MissingCandidateAuth && (
              <>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <CreditCard className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                      <span>Card &amp; EFT Checkout</span>
                    </span>
                    <div className="flex items-center gap-1.5">
                      {isSandboxGateway && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                          Test Mode
                        </span>
                      )}
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300">
                        ZAR
                      </span>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">
                    Visa, Mastercard, Instant EFT, SnapScan, or Apple Pay.
                  </p>
                </div>

                {selectedTier !== 'candidate_verification' && (
                  <div>
                    <label htmlFor="pay-receipt-email" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Receipt Email Address
                    </label>
                    <input
                      id="pay-receipt-email"
                      name="email"
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                      required
                      value={customerEmail}
                      onChange={(e) => setCustomerEmail(e.target.value)}
                      placeholder="you@example.co.za"
                      className="w-full px-3 py-[6px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                )}
              </>
            )}

            {errorMsg && (
              <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[11px] font-semibold">
                {errorMsg}
              </div>
            )}

            <div className="pt-1 space-y-2.5">
              {isR19MissingCandidateAuth ? (
                <button
                  type="button"
                  onClick={() => onRequireCandidateAuth?.()}
                  className="w-full px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] flex items-center justify-center gap-1 shadow-sm transition-colors cursor-pointer"
                >
                  <UserCheck className="w-3 h-3" />
                  <span>Sign in with Google for R19 Profile</span>
                </button>
              ) : chargeZar > 0 ? (
                <button
                  type="submit"
                  disabled={isSubmitting}
                  data-paystack-key={paystackPublicKey}
                  className="w-full px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold text-[11px] flex items-center justify-center gap-1 shadow-sm transition-colors cursor-pointer"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin" />
                      <span>Connecting to checkout...</span>
                    </>
                  ) : (
                    <>
                      <Lock className="w-3 h-3" />
                      <span>
                        {selectedTier === 'candidate_verification'
                          ? 'Pay R19.00 / year for Candidate Profile Securely Online'
                          : activeCreditZar > 0
                          ? `Pay R${chargeZar}.00 Difference Securely Online`
                          : `Pay R${chargeZar}.00 Securely Online`}
                      </span>
                    </>
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => activePass && onDownloadNow(activePass)}
                  className="w-full px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] flex items-center justify-center gap-1 shadow-sm transition-colors cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>Already Included · Download PDF Now</span>
                </button>
              )}

              <p className="text-[10px] text-center text-slate-500 dark:text-slate-400 flex items-center justify-center gap-1 whitespace-nowrap">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>256-bit encrypted checkout (Instant A4 PDF unlock)</span>
              </p>
              <p className="text-[10px] text-center text-slate-500 dark:text-slate-400 leading-snug">
                By paying, you consent to immediate digital PDF delivery (ECTA s42) and our{' '}
                {onOpenTerms ? (
                  <button
                    type="button"
                    onClick={onOpenTerms}
                    className="underline font-semibold hover:text-emerald-700 dark:hover:text-emerald-400 cursor-pointer"
                  >
                    Terms &amp; POPIA Privacy Notice
                  </button>
                ) : (
                  'Terms & POPIA Privacy Notice'
                )}
                . Support: spana@phalabo.co.za · 071 557 4456
              </p>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
