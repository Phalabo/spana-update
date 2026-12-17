import React, { useEffect, useState } from 'react';
import { X, Megaphone, Users, CheckCircle2, Loader2, ExternalLink } from 'lucide-react';
import type { AuthUser } from '../types/auth';
import { computeScrollSlotPriceZar } from '../utils/adPricing';
import { parseApiResponseJson, safeTryParseJson } from '../utils/safeFetchJson';

interface AdPricingPlan {
  durationDays: number;
  label: string;
  explorePriceZar: number;
  applyPriceZar: number;
  bothPriceZar: number;
  discountPercent: number;
}

interface AdPricingSnapshot {
  registeredUsersCount: number;
  frequentUsersCount: number;
  activeCvUsersCount: number;
  pricingFormulaDescription: string;
  plans: AdPricingPlan[];
}

interface AdvertiseModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultPlacement?: 'explore' | 'apply' | 'both';
  defaultSlotPosition?: number;
  authUser: AuthUser | null;
  authToken?: string | null;
  onRequireAuth: () => void;
}

const INDUSTRY_OPTIONS = [
  'All',
  'Tech & Telecoms',
  'Banking & Finance',
  'Mining, Trade & Industrial',
  'Retail & Hospitality',
  'Logistics & Transport',
  'Healthcare',
  'Construction & Civil',
  'Administration & Sales',
  'Education & Training',
  'Security & Safety',
  'Government & Municipal',
];

const PROVINCE_OPTIONS = [
  'All',
  'Gauteng',
  'Western Cape',
  'KwaZulu-Natal',
  'Limpopo',
  'Eastern Cape',
  'Mpumalanga',
  'Free State',
  'North West',
  'Northern Cape',
];

export const AdvertiseModal: React.FC<AdvertiseModalProps> = ({
  isOpen,
  onClose,
  defaultPlacement = 'both',
  defaultSlotPosition = 1,
  authUser,
  authToken,
  onRequireAuth,
}) => {
  const [pricing, setPricing] = useState<AdPricingSnapshot | null>(null);
  const [loadingPricing, setLoadingPricing] = useState(false);

  const [placement, setPlacement] = useState<'explore' | 'apply' | 'both'>(defaultPlacement);
  const [durationDays, setDurationDays] = useState<number>(7);
  const [slotPosition, setSlotPosition] = useState<number>(Math.max(1, defaultSlotPosition || 1));
  const [companyName, setCompanyName] = useState('');
  const [headline, setHeadline] = useState('');
  const [body, setBody] = useState('');
  const [ctaText, setCtaText] = useState('Visit Website');
  const [targetUrl, setTargetUrl] = useState('');
  const [targetCategory, setTargetCategory] = useState('All');
  const [targetProvince, setTargetProvince] = useState('All');
  const [targetKeywordsInput, setTargetKeywordsInput] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setPlacement(defaultPlacement);
    setSlotPosition(Math.max(1, Math.min(20, Math.round(defaultSlotPosition || 1))));
    setError(null);
    setLoadingPricing(true);

    const headers: Record<string, string> = {};
    const token =
      authToken ||
      (typeof window !== 'undefined' ? window.localStorage.getItem('spana_auth_token') : null);
    if (token) headers.Authorization = `Bearer ${token}`;

    fetch('/api/ads/slots?placement=explore', { credentials: 'include', headers })
      .then((r) => (r.ok ? safeTryParseJson<any>(r) : null))
      .then((data) => {
        if (!data) return;
        if (data?.pricing) {
          setPricing(data.pricing);
        }
        if (authUser?.fullName) {
          setCompanyName((prev) => prev || authUser.fullName || '');
        }
      })
      .catch(() => null)
      .finally(() => setLoadingPricing(false));
  }, [isOpen, defaultPlacement, defaultSlotPosition, authUser?.uid, authToken]);

  if (!isOpen) return null;

  const selectedPlan = pricing?.plans?.find((p) => p.durationDays === durationDays) || pricing?.plans?.[0];
  const basePlanPriceZar = selectedPlan
    ? placement === 'both'
      ? selectedPlan.bothPriceZar
      : placement === 'apply'
      ? selectedPlan.applyPriceZar
      : selectedPlan.explorePriceZar
    : 105;
  const scrollPricing = computeScrollSlotPriceZar(basePlanPriceZar, slotPosition);
  const computedPriceZar = scrollPricing.priceZar;

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!authUser) {
      onRequireAuth();
      return;
    }

    setSubmitting(true);
    try {
      const keywords = targetKeywordsInput
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean);

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const token =
        authToken ||
        (typeof window !== 'undefined' ? window.localStorage.getItem('spana_auth_token') : null);
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await fetch('/api/ads/checkout', {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify({
          companyName,
          placement,
          durationDays,
          slotPosition,
          headline,
          body,
          ctaText,
          targetUrl,
          targetCategories: [targetCategory],
          targetProvinces: [targetProvince],
          targetKeywords: keywords,
        }),
      });
      const data = await parseApiResponseJson<any>(res, 'Could not start ad strip payment');

      if (data.authorizationUrl) {
        if (data.transaction?.paystackReference) {
          window.sessionStorage.setItem('spana_pending_ad_ref', data.transaction.paystackReference);
        }
        window.location.href = data.authorizationUrl;
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to process advertisement checkout.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-[75] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="w-full max-w-2xl bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <Megaphone className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white tracking-tight">
                Purchase Rectangular Ad Strip
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Targeted via Spana&apos;s Interests Engine between Explore &amp; Apply cards
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleCheckout} className="p-5 overflow-y-auto space-y-4 text-xs">
          {/* Transparent Audience & Dynamic Price Banner */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-bold text-slate-900 dark:text-white">
                <Users className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span className="tabular-nums">
                  {loadingPricing
                    ? 'Calculating frequent active users...'
                    : `${(pricing?.frequentUsersCount ?? 0).toLocaleString('en-ZA')} frequent 30-day users · ${(pricing?.registeredUsersCount ?? 0).toLocaleString('en-ZA')} registered members`}
                </span>
              </span>
              <span className="font-mono font-extrabold text-sm text-emerald-700 dark:text-emerald-400 tabular-nums">
                R{computedPriceZar}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {pricing?.pricingFormulaDescription ||
                'Pricing updates automatically based on verified 30-day frequent users on Spana.'}
            </p>
          </div>

          {/* Placement, Duration & Scroll Depth Selectors */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                Placement Feed
              </label>
              <select
                value={placement}
                onChange={(e) => setPlacement(e.target.value as 'explore' | 'apply' | 'both')}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs font-semibold"
              >
                <option value="both">Explore &amp; Apply Feeds</option>
                <option value="explore">Explore Feed Only</option>
                <option value="apply">Apply Feed Only</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                Campaign Duration
              </label>
              <select
                value={durationDays}
                onChange={(e) => setDurationDays(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs font-semibold"
              >
                {(pricing?.plans || [
                  { durationDays: 7, label: '7 Days', discountPercent: 0, explorePriceZar: 105, applyPriceZar: 105, bothPriceZar: 168 },
                  { durationDays: 14, label: '14 Days', discountPercent: 10, explorePriceZar: 189, applyPriceZar: 189, bothPriceZar: 302 },
                  { durationDays: 30, label: '30 Days', discountPercent: 22, explorePriceZar: 351, applyPriceZar: 351, bothPriceZar: 562 },
                  { durationDays: 90, label: '90 Days', discountPercent: 35, explorePriceZar: 878, applyPriceZar: 878, bothPriceZar: 1404 },
                ]).map((plan) => {
                  const baseAmt =
                    placement === 'both'
                      ? plan.bothPriceZar
                      : placement === 'apply'
                      ? plan.applyPriceZar
                      : plan.explorePriceZar;
                  const amt = computeScrollSlotPriceZar(baseAmt, slotPosition).priceZar;
                  return (
                    <option key={plan.durationDays} value={plan.durationDays}>
                      {plan.label} — R{amt} {plan.discountPercent > 0 ? `(${plan.discountPercent}% off)` : ''}
                    </option>
                  );
                })}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                Scroll Position (Lower = Cheaper)
              </label>
              <select
                value={slotPosition}
                onChange={(e) => setSlotPosition(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs font-semibold"
              >
                {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20].map((pos) => {
                  const sp = computeScrollSlotPriceZar(basePlanPriceZar, pos);
                  return (
                    <option key={pos} value={pos}>
                      Strip #{pos} {pos === 1 ? '(Top)' : `(-${sp.discountPercent}%)`} · R{sp.priceZar}
                    </option>
                  );
                })}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                Business / Advertiser Name *
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="e.g. Phalabo Training Academy"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                Destination URL (https://) *
              </label>
              <input
                type="url"
                required
                value={targetUrl}
                onChange={(e) => setTargetUrl(e.target.value)}
                placeholder="https://yourcompany.co.za/offer"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
              Headline *
            </label>
            <input
              type="text"
              required
              maxLength={110}
              value={headline}
              onChange={(e) => setHeadline(e.target.value)}
              placeholder="e.g. Accredited Forklift & Code 10 Operator Training — Enrol Now"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
              Short Strip Copy *
            </label>
            <textarea
              required
              rows={2}
              maxLength={260}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Concise message shown between cards (max 260 characters)..."
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                Interests Category
              </label>
              <select
                value={targetCategory}
                onChange={(e) => setTargetCategory(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs"
              >
                {INDUSTRY_OPTIONS.map((ind) => (
                  <option key={ind} value={ind}>
                    {ind}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                Target Province
              </label>
              <select
                value={targetProvince}
                onChange={(e) => setTargetProvince(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs"
              >
                {PROVINCE_OPTIONS.map((prov) => (
                  <option key={prov} value={prov}>
                    {prov}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                Button Text
              </label>
              <input
                type="text"
                maxLength={40}
                value={ctaText}
                onChange={(e) => setCtaText(e.target.value)}
                placeholder="Learn More"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
              Optional Matching Keywords (comma-separated for Interests Engine)
            </label>
            <input
              type="text"
              value={targetKeywordsInput}
              onChange={(e) => setTargetKeywordsInput(e.target.value)}
              placeholder="e.g. forklift, driver, matric, learnership, accounting"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs"
            />
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-semibold">
              {error}
            </div>
          )}

          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>Ads respect user ad opt-outs &amp; match interested job seekers first.</span>
            </p>

            <button
              type="submit"
              disabled={submitting}
              className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer shrink-0 transition-colors"
            >
              {submitting ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <ExternalLink className="w-3 h-3" />
              )}
              <span>
                {authUser
                  ? submitting
                    ? 'Redirecting to Paystack...'
                    : `Pay R${computedPriceZar} & Publish Ad`
                  : 'Sign In to Purchase Ad'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
