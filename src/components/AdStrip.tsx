import React from 'react';
import { Clock, ExternalLink, Gavel, Megaphone, Sparkles } from 'lucide-react';
import { computeScrollSlotPriceZar } from '../utils/adPricing';

export interface PublicAdStripItem {
  adId: string;
  companyName: string;
  placement: 'explore' | 'apply' | 'both';
  headline: string;
  body: string;
  ctaText: string;
  targetUrl: string;
  targetCategories?: string[];
  targetProvinces?: string[];
  durationDays: number;
  slotPosition?: number;
  priceZar: number;
  relevanceScore?: number;
  startsAt?: string;
  endsAt?: string;
  remainingMs?: number;
  remainingLabel?: string;
  bidCount?: number;
  highestBidZar?: number;
  minimumNextBidZar?: number;
  leadingBidderCompanyName?: string | null;
  leadingBidderIsViewer?: boolean;
  isCurrentOwnerViewer?: boolean;
}

interface AdStripProps {
  ad?: PublicAdStripItem | null;
  adOptOut?: boolean;
  viewerIsCompany?: boolean;
  frequentUsersCount?: number;
  minPriceZar?: number;
  slotPosition?: number;
  placement: 'explore' | 'apply';
  onAdvertiseClick: () => void;
  onBidClick?: (ad: PublicAdStripItem) => void;
}

function getSafeHref(rawUrl?: string): string {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  try {
    const parsed = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

function formatExpiryShortZa(iso?: string): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  return new Date(ms).toLocaleString('en-ZA', {
    timeZone: 'Africa/Johannesburg',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export const AdStrip: React.FC<AdStripProps> = ({
  ad,
  adOptOut = false,
  viewerIsCompany = false,
  frequentUsersCount = 0,
  minPriceZar = 105,
  slotPosition = 1,
  placement,
  onAdvertiseClick,
  onBidClick,
}) => {
  const safeHref = ad ? getSafeHref(ad.targetUrl) : '';
  const slotPricing = computeScrollSlotPriceZar(minPriceZar, slotPosition);

  if (ad && !adOptOut && safeHref) {
    const highestBid = Number(ad.highestBidZar || 0);
    const minNextBid = Number(ad.minimumNextBidZar || Math.max(25, slotPricing.priceZar));
    const expiryLabel = formatExpiryShortZa(ad.endsAt);

    let bidCtaLabel = `Bid to Replace (Min R${minNextBid})`;
    if (ad.isCurrentOwnerViewer) {
      bidCtaLabel = highestBid > 0 ? `Bid Higher to Defend (Min R${minNextBid})` : 'Defend / Extend Slot';
    } else if (ad.leadingBidderIsViewer) {
      bidCtaLabel = `Leading R${highestBid} · Raise Bid`;
    } else if (highestBid > 0) {
      bidCtaLabel = `Bid Higher (Min R${minNextBid})`;
    }

    return (
      <div
        data-ad-strip={placement}
        className="w-full rounded-xl border border-emerald-200/90 dark:border-emerald-800/80 bg-gradient-to-r from-emerald-50/70 via-white to-slate-50 dark:from-emerald-950/25 dark:via-slate-900 dark:to-slate-900 px-3.5 sm:px-4 py-2.5 space-y-2 transition-colors"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
              <Sparkles className="w-3 h-3 shrink-0" />
              <span>Sponsored</span>
              <span aria-hidden="true">·</span>
              <span className="text-slate-700 dark:text-slate-300 normal-case tracking-normal font-extrabold truncate max-w-[200px]">
                {ad.companyName}
              </span>
            </div>
            <p className="text-xs sm:text-[13px] font-extrabold text-slate-900 dark:text-white leading-snug truncate">
              {ad.headline}
            </p>
            <p className="text-[11px] text-slate-600 dark:text-slate-300 line-clamp-1">
              {ad.body}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0 self-start sm:self-center">
            <a
              href={safeHref}
              target="_blank"
              rel="noopener noreferrer sponsored"
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors"
            >
              <span>{ad.ctaText || 'View Offer'}</span>
              <ExternalLink className="w-3 h-3" />
            </a>
            {viewerIsCompany && (
              <button
                type="button"
                onClick={onAdvertiseClick}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-emerald-400 text-[10.5px] font-bold text-slate-600 dark:text-slate-300 cursor-pointer transition-colors"
              >
                Book Strip
              </button>
            )}
          </div>
        </div>

        {viewerIsCompany && (
          <div className="pt-2 border-t border-emerald-200/70 dark:border-emerald-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[10.5px]">
            <div className="flex flex-wrap items-center gap-2 text-slate-600 dark:text-slate-300 min-w-0">
              <span className="inline-flex items-center gap-1 font-bold text-amber-700 dark:text-amber-300 tabular-nums">
                <Clock className="w-3 h-3 shrink-0" />
                <span>
                  {ad.remainingLabel || 'Active'}
                  {expiryLabel ? ` · Expires ${expiryLabel} SAST` : ''}
                </span>
              </span>
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span className="truncate tabular-nums">
                {highestBid > 0
                  ? `Highest replacement bid: R${highestBid}${
                      ad.leadingBidderCompanyName ? ` by ${ad.leadingBidderCompanyName}` : ''
                    }`
                  : `No replacement bids locked yet · Min R${minNextBid}`}
              </span>
              {ad.isCurrentOwnerViewer && (
                <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 text-[9.5px] font-extrabold">
                  Your Booking
                </span>
              )}
              {ad.leadingBidderIsViewer && (
                <span className="px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-950 text-blue-800 dark:text-blue-300 text-[9.5px] font-extrabold">
                  You Lead
                </span>
              )}
            </div>

            {onBidClick && (
              <button
                type="button"
                onClick={() => onBidClick(ad)}
                className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-extrabold text-[10.5px] inline-flex items-center gap-1.5 cursor-pointer shrink-0 self-start sm:self-center transition-colors tabular-nums"
              >
                <Gavel className="w-3 h-3 shrink-0" />
                <span>{bidCtaLabel}</span>
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  // Book-ad-strip placeholders show ONLY for logged-in companies
  if (!viewerIsCompany) {
    return null;
  }

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onAdvertiseClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onAdvertiseClick();
        }
      }}
      data-ad-strip={placement}
      className="w-full rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-900/60 hover:border-emerald-500 dark:hover:border-emerald-500 hover:bg-emerald-50/40 dark:hover:bg-emerald-950/20 px-3.5 sm:px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 cursor-pointer transition-colors group"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="w-7 h-7 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0 text-emerald-600 dark:text-emerald-400">
          <Megaphone className="w-3.5 h-3.5" />
        </div>
        <div className="min-w-0">
          <p className="text-xs font-extrabold text-slate-800 dark:text-slate-100 group-hover:text-emerald-700 dark:group-hover:text-emerald-300 truncate">
            Advertise Here
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
            {adOptOut
              ? 'Targeted ads paused on your account · Click to promote your business'
              : `Reach ${Math.max(1, frequentUsersCount).toLocaleString('en-ZA')} frequent users · Strip #${slotPricing.slotPosition} from R${slotPricing.priceZar}${
                  slotPricing.discountPercent > 0 ? ` (${slotPricing.discountPercent}% lower scroll rate)` : ''
                }`}
          </p>
        </div>
      </div>

      <span className="px-3 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 group-hover:bg-emerald-600 group-hover:text-white group-hover:border-emerald-600 text-[11px] font-bold text-slate-700 dark:text-slate-200 shrink-0 self-start sm:self-center transition-colors tabular-nums">
        Book Strip · From R{slotPricing.priceZar}
      </span>
    </div>
  );
};

