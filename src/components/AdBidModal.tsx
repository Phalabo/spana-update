import React, { useCallback, useEffect, useState } from 'react';
import {
  X,
  Gavel,
  Clock,
  Trophy,
  Loader2,
  ExternalLink,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react';
import type { AuthUser } from '../types/auth';

interface AdBidSummaryItem {
  bidId: string;
  bidderCompanyName: string;
  amountZar: number;
  durationDays: number;
  isCurrentOwnerDefense: boolean;
  isViewerBid: boolean;
  status: string;
  createdAt: string;
}

interface AdBiddingDetailsResponse {
  ad: {
    adId: string;
    companyName: string;
    placement: 'explore' | 'apply' | 'both';
    headline: string;
    body: string;
    ctaText: string;
    targetUrl: string;
    targetCategories: string[];
    targetProvinces: string[];
    targetKeywords?: string[];
    durationDays: number;
    slotPosition: number;
    priceZar: number;
    startsAt?: string;
    endsAt?: string;
    status: string;
  };
  remainingMs: number;
  remainingLabel: string;
  viewerIsCompany: boolean;
  viewerCompanyName?: string;
  viewerCompanyWebsite?: string;
  isCurrentOwnerViewer: boolean;
  highestBidZar: number;
  minimumNextBidZar: number;
  bidCount: number;
  leadingBidderCompanyName: string | null;
  leadingBidderIsViewer: boolean;
  viewerEscrowPaidZar: number;
  bids: AdBidSummaryItem[];
}

interface AdBidModalProps {
  isOpen: boolean;
  adId: string | null;
  onClose: () => void;
  authUser: AuthUser | null;
  authToken?: string | null;
  onRequireAuth: () => void;
  onBidSettled?: () => void;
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

const DURATION_OPTIONS = [
  { days: 7, label: '7 Days' },
  { days: 14, label: '14 Days' },
  { days: 30, label: '30 Days' },
  { days: 90, label: '90 Days' },
];

function formatExpiryZa(iso?: string): string {
  if (!iso) return 'Not specified';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'Not specified';
  return `${new Date(ms).toLocaleString('en-ZA', {
    timeZone: 'Africa/Johannesburg',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })} SAST`;
}

export const AdBidModal: React.FC<AdBidModalProps> = ({
  isOpen,
  adId,
  onClose,
  authUser,
  authToken,
  onRequireAuth,
}) => {
  const [details, setDetails] = useState<AdBiddingDetailsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [bidAmountZar, setBidAmountZar] = useState<number>(0);
  const [durationDays, setDurationDays] = useState<number>(7);
  const [companyName, setCompanyName] = useState('');
  const [targetUrl, setTargetUrl] = useState('');
  const [headline, setHeadline] = useState('');
  const [body, setBody] = useState('');
  const [ctaText, setCtaText] = useState('Visit Website');
  const [targetCategory, setTargetCategory] = useState('All');
  const [targetProvince, setTargetProvince] = useState('All');
  const [targetKeywordsInput, setTargetKeywordsInput] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const loadDetails = useCallback(async () => {
    if (!isOpen || !adId) return;
    setLoading(true);
    setLoadError(null);
    setSubmitError(null);
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`/api/ads/${encodeURIComponent(adId)}/bids`, {
        credentials: 'include',
        headers,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Could not load ad strip bidding details.');
      }
      const typed = data as AdBiddingDetailsResponse;
      setDetails(typed);
      setBidAmountZar(typed.minimumNextBidZar);
      setDurationDays(typed.ad.durationDays || 7);

      if (typed.isCurrentOwnerViewer) {
        setCompanyName(typed.ad.companyName || typed.viewerCompanyName || authUser?.fullName || '');
        setTargetUrl(typed.ad.targetUrl || typed.viewerCompanyWebsite || '');
        setHeadline(typed.ad.headline || '');
        setBody(typed.ad.body || '');
        setCtaText(typed.ad.ctaText || 'Visit Website');
        setTargetCategory(typed.ad.targetCategories?.[0] || 'All');
        setTargetProvince(typed.ad.targetProvinces?.[0] || 'All');
        setTargetKeywordsInput((typed.ad.targetKeywords || []).join(', '));
      } else {
        setCompanyName((prev) => prev || typed.viewerCompanyName || authUser?.fullName || '');
        setTargetUrl((prev) => prev || typed.viewerCompanyWebsite || '');
      }
    } catch (err: any) {
      setLoadError(err?.message || 'Unable to load bidding details.');
    } finally {
      setLoading(false);
    }
  }, [isOpen, adId, authToken]);

  useEffect(() => {
    if (!isOpen || !adId) return;
    void loadDetails();
  }, [isOpen, adId, authUser?.uid, loadDetails]);

  if (!isOpen || !adId) return null;

  const viewerEscrowPaidZar = Number(details?.viewerEscrowPaidZar || 0);
  const effectiveBidNum = Math.max(details?.minimumNextBidZar || 25, Math.round(Number(bidAmountZar || 0)));
  const netTopUpDueZar = Math.max(10, effectiveBidNum - viewerEscrowPaidZar);

  const handlePlaceBid = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (!authUser) {
      onRequireAuth();
      return;
    }

    if (!details) return;

    if (effectiveBidNum < details.minimumNextBidZar) {
      setSubmitError(`Bid must be at least R${details.minimumNextBidZar} to take the lead.`);
      return;
    }

    setSubmitting(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const keywords = targetKeywordsInput
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean);

      const res = await fetch(`/api/ads/${encodeURIComponent(details.ad.adId)}/bids/checkout`, {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({
          amountZar: effectiveBidNum,
          durationDays,
          companyName,
          headline,
          body,
          ctaText,
          targetUrl,
          targetCategories: [targetCategory],
          targetProvinces: [targetProvince],
          targetKeywords: keywords,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Could not start replacement bid checkout.');
      }

      if (data?.authorizationUrl) {
        if (data.transaction?.paystackReference) {
          window.sessionStorage.setItem('spana_pending_ad_bid_ref', data.transaction.paystackReference);
        }
        window.location.href = data.authorizationUrl;
      }
    } catch (err: any) {
      setSubmitError(err?.message || 'Unable to process replacement bid payment.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-[78] flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="w-full max-w-2xl bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Gavel className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white tracking-tight truncate">
                {details?.isCurrentOwnerViewer
                  ? 'Defend & Extend Your Ad Strip'
                  : 'Bid to Lock In Ad Strip Replacement'}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Compete for this strip — highest bidder activates automatically when the current booking expires
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadDetails()}
              disabled={loading}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              title="Refresh live bids"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Close bid modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {loading && !details ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2.5 text-slate-500">
              <Loader2 className="w-6 h-6 animate-spin text-emerald-600" />
              <span>Loading ad strip expiry &amp; live bids...</span>
            </div>
          ) : loadError ? (
            <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{loadError}</span>
            </div>
          ) : details ? (
            <>
              {/* Current Booking & Expiry Summary */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      <span>Strip #{details.ad.slotPosition}</span>
                      <span aria-hidden="true">·</span>
                      <span>{details.ad.placement}</span>
                      {details.isCurrentOwnerViewer && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 text-[9.5px] font-extrabold">
                          Your Active Strip
                        </span>
                      )}
                    </div>
                    <p className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white truncate mt-0.5">
                      {details.ad.companyName} — {details.ad.headline}
                    </p>
                  </div>

                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 font-bold text-[11px] tabular-nums shrink-0">
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                    <span>{details.remainingLabel}</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-slate-200/80 dark:border-slate-700/80 text-[11px]">
                  <div>
                    <span className="text-slate-500 dark:text-slate-400 block">Current Booking Expires</span>
                    <span className="font-bold text-slate-900 dark:text-white tabular-nums">
                      {formatExpiryZa(details.ad.endsAt)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400 block">Current Highest Bid</span>
                    <span className="font-extrabold text-emerald-700 dark:text-emerald-400 tabular-nums">
                      {details.highestBidZar > 0
                        ? `R${details.highestBidZar} (${details.leadingBidderCompanyName || 'Bidder'})`
                        : 'No replacement bids yet'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400 block">Minimum Next Bid</span>
                    <span className="font-mono font-extrabold text-slate-900 dark:text-white tabular-nums">
                      R{details.minimumNextBidZar}
                    </span>
                  </div>
                </div>
              </div>

              {/* Leading / Outbid Status Notice */}
              {details.leadingBidderIsViewer && (
                <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 flex items-center gap-2 font-semibold">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>
                    You currently hold the #1 leading bid (R{details.highestBidZar}). We will email you with a direct link to bid higher if another advertiser outbids you.
                  </span>
                </div>
              )}

              {/* Live Bid Leaderboard */}
              {details.bids.length > 0 && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                  <div className="px-3.5 py-2 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-[11px] font-bold text-slate-700 dark:text-slate-200">
                    <span className="inline-flex items-center gap-1.5">
                      <Trophy className="w-3.5 h-3.5 text-amber-500" />
                      <span>Replacement Bid History ({details.bids.length})</span>
                    </span>
                    <span className="text-slate-500 dark:text-slate-400 font-semibold">Live Ranking</span>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-40 overflow-y-auto">
                    {details.bids.map((b) => (
                      <div
                        key={b.bidId}
                        className="px-3.5 py-2 flex items-center justify-between gap-2 text-[11px] bg-white dark:bg-slate-900"
                      >
                        <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-slate-900 dark:text-white truncate">
                            {b.bidderCompanyName}
                          </span>
                          {b.isCurrentOwnerDefense && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[9.5px] font-bold">
                              Current Booker
                            </span>
                          )}
                          {b.isViewerBid && (
                            <span className="px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 text-[9.5px] font-bold">
                              You
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0 tabular-nums">
                          <span className="text-slate-500 dark:text-slate-400">{b.durationDays}d</span>
                          <span className="font-mono font-extrabold text-slate-900 dark:text-white">
                            R{b.amountZar}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold ${
                              b.status === 'leading'
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                            }`}
                          >
                            {b.status === 'leading' ? 'Leading' : 'Outbid'}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Auth Gate */}
              {!authUser ? (
                <div className="p-4 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <p className="font-extrabold text-slate-900 dark:text-white">
                      Sign in to place a bid
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300">
                      Bidders receive instant email alerts with direct links whenever they are outbid.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onRequireAuth}
                    className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] shrink-0 cursor-pointer"
                  >
                    Sign In to Bid Higher
                  </button>
                </div>
              ) : details.ad.status !== 'active' ? (
                <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 font-semibold">
                  This ad strip booking has already ended and cannot accept new replacement bids.
                </div>
              ) : (
                <form onSubmit={handlePlaceBid} className="space-y-3.5 pt-1">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                        Your Bid Amount (ZAR · Min R{details.minimumNextBidZar}) *
                      </label>
                      <input
                        type="number"
                        required
                        min={details.minimumNextBidZar}
                        step={5}
                        value={bidAmountZar}
                        onChange={(e) => setBidAmountZar(Number(e.target.value))}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-mono font-bold text-xs tabular-nums"
                      />
                      <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                        {[0, 25, 50, 100].map((inc) => {
                          const targetAmt = details.minimumNextBidZar + inc;
                          return (
                            <button
                              key={inc}
                              type="button"
                              onClick={() => setBidAmountZar(targetAmt)}
                              className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/60 border border-slate-200 dark:border-slate-700 text-[10.5px] font-bold text-slate-700 dark:text-slate-200 cursor-pointer tabular-nums"
                            >
                              {inc === 0 ? `Min R${targetAmt}` : `+R${inc} (R${targetAmt})`}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                        Replacement Campaign Duration
                      </label>
                      <select
                        value={durationDays}
                        onChange={(e) => setDurationDays(Number(e.target.value))}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs font-semibold"
                      >
                        {DURATION_OPTIONS.map((opt) => (
                          <option key={opt.days} value={opt.days}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      {viewerEscrowPaidZar > 0 && (
                        <p className="mt-1.5 text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                          Existing escrow R{viewerEscrowPaidZar} credited · Top-up due now: R{netTopUpDueZar}
                        </p>
                      )}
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
                      Ad Headline *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={110}
                      value={headline}
                      onChange={(e) => setHeadline(e.target.value)}
                      placeholder="Headline shown when your replacement campaign goes live"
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
                      placeholder="Concise offer message shown between cards (max 260 characters)..."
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
                        placeholder="Visit Website"
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                      Matching Keywords (comma-separated)
                    </label>
                    <input
                      type="text"
                      value={targetKeywordsInput}
                      onChange={(e) => setTargetKeywordsInput(e.target.value)}
                      placeholder="e.g. forklift, learnership, accounting, matric"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs"
                    />
                  </div>

                  {submitError && (
                    <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-semibold">
                      {submitError}
                    </div>
                  )}

                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Current booker &amp; outbid competitors receive instant email alerts with direct links to bid higher.
                    </p>

                    <button
                      type="submit"
                      disabled={submitting}
                      className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer shrink-0 transition-colors tabular-nums"
                    >
                      {submitting ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <ExternalLink className="w-3 h-3" />
                      )}
                      <span>
                        {submitting
                          ? 'Redirecting to Paystack...'
                          : viewerEscrowPaidZar > 0
                          ? `Pay R${netTopUpDueZar} Top-Up (Bid R${effectiveBidNum})`
                          : `Pay R${netTopUpDueZar} & Lock Bid`}
                      </span>
                    </button>
                  </div>
                </form>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
