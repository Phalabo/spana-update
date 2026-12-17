import crypto from 'node:crypto';
import {
  getDocById,
  listDocs,
  setDocRecord,
  updateDocRecord,
} from '../db/firestoreStore.ts';
import type {
  AdBidDoc,
  AdvertisementDoc,
  TransactionDoc,
  UserDoc,
} from '../types/ats.ts';
import { getPaystackSecret } from './paystackService.ts';
import { dispatchTransactionalEmail, escapeHtml } from './emailService.ts';
import {
  AD_DURATIONS,
  calculateFrequentUsersMetrics,
  computeDynamicAdPriceZar,
  sanitizeSafeExternalHttpUrl,
  type AdPlacement,
} from './interestsEngineService.ts';

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
export const MIN_AD_BID_INCREMENT_ZAR = 10;

function sanitizeOriginUrl(raw?: string): string {
  const s = String(raw || process.env.APP_URL || '').trim();
  if (!s) return '';
  try {
    const parsed = new URL(s);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString().replace(/\/$/, '');
    }
  } catch {
    return '';
  }
  return '';
}

function formatZaDateTime(iso?: string | null): string {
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

export function formatRemainingDurationLabel(endsAtIso?: string | null, nowMs: number = Date.now()): string {
  if (!endsAtIso) return 'Active';
  const endMs = Date.parse(endsAtIso);
  if (!Number.isFinite(endMs)) return 'Active';
  const diffMs = endMs - nowMs;
  if (diffMs <= 0) return 'Expired';
  const totalMinutes = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const mins = totalMinutes % 60;
  if (days >= 1) return `${days}d ${hours}h left`;
  if (hours >= 1) return `${hours}h ${mins}m left`;
  return `${Math.max(1, mins)}m left`;
}

export function isUserLoggedInCompany(
  user?: Pick<UserDoc, 'uid' | 'role'> | null
): boolean {
  return Boolean(user?.uid);
}

export function computeMinimumNextBidZar(
  ad: Pick<AdvertisementDoc, 'placement' | 'slotPosition' | 'currentHighestBidZar'>,
  frequentUsersCount: number
): number {
  const highest = Number(ad.currentHighestBidZar || 0);
  if (highest > 0) {
    return highest + MIN_AD_BID_INCREMENT_ZAR;
  }
  const slotFloor = computeDynamicAdPriceZar({
    frequentUsersCount,
    durationDays: 7,
    placement: ad.placement,
    slotPosition: ad.slotPosition || 1,
  }).priceZar;
  return Math.max(25, slotFloor);
}

/**
 * Automatically promotes locked replacement bids when an active ad strip's booking period expires,
 * and marks superseded/outbid entries cleanly.
 */
export async function promoteExpiredAndQueuedReplacementAds(): Promise<number> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const [allAds, allBids] = await Promise.all([
    listDocs<AdvertisementDoc>('advertisements'),
    listDocs<AdBidDoc>('ad_bids'),
  ]);

  let promotedCount = 0;

  for (const ad of allAds) {
    if (!ad || ad.status !== 'active' || !ad.endsAt) continue;
    const endMs = Date.parse(ad.endsAt);
    if (!Number.isFinite(endMs) || endMs > nowMs) continue;

    const slotBids = allBids.filter((b) => b.targetAdId === ad.adId);
    const leadingBid = slotBids.find((b) => b.status === 'leading') || null;

    if (!leadingBid) {
      await updateDocRecord<AdvertisementDoc>('advertisements', ad.adId, {
        status: 'expired',
        updatedAt: nowIso,
      }).catch(() => null);
      continue;
    }

    const durationDays = Math.max(1, Number(leadingBid.durationDays || 7));
    const nextStartsAt = nowIso;
    const nextEndsAt = new Date(nowMs + durationDays * ONE_DAY_MS).toISOString();

    if (leadingBid.isCurrentOwnerDefense) {
      await updateDocRecord<AdvertisementDoc>('advertisements', ad.adId, {
        companyName: leadingBid.bidderCompanyName,
        headline: leadingBid.headline,
        body: leadingBid.body,
        ctaText: leadingBid.ctaText,
        targetUrl: leadingBid.targetUrl,
        targetCategories: leadingBid.targetCategories,
        targetProvinces: leadingBid.targetProvinces,
        targetKeywords: leadingBid.targetKeywords || [],
        durationDays,
        priceZar: leadingBid.amountZar,
        startsAt: nextStartsAt,
        endsAt: nextEndsAt,
        lastPaidAt: leadingBid.updatedAt || nowIso,
        renewalRemindersSent: [],
        bidCount: 0,
        currentHighestBidZar: 0,
        highestBidId: '',
        leadingBidderUid: '',
        leadingBidderCompanyId: '',
        leadingBidderCompanyName: '',
        replacementLockedAdId: '',
        status: 'active',
        updatedAt: nowIso,
      }).catch(() => null);
    } else {
      await updateDocRecord<AdvertisementDoc>('advertisements', ad.adId, {
        status: 'expired',
        updatedAt: nowIso,
      }).catch(() => null);

      const lockedAd = ad.replacementLockedAdId
        ? allAds.find((a) => a.adId === ad.replacementLockedAdId)
        : allAds.find((a) => a.replacesAdId === ad.adId && a.status === 'queued_replacement');

      if (lockedAd) {
        await updateDocRecord<AdvertisementDoc>('advertisements', lockedAd.adId, {
          status: 'active',
          startsAt: nextStartsAt,
          endsAt: nextEndsAt,
          lastPaidAt: leadingBid.updatedAt || nowIso,
          renewalRemindersSent: [],
          updatedAt: nowIso,
        }).catch(() => null);
      } else {
        const activatedAdId = `ad-repl-${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
        const metrics = await calculateFrequentUsersMetrics();
        const createdAd: AdvertisementDoc = {
          adId: activatedAdId,
          ...(leadingBid.bidderCompanyId ? { companyId: leadingBid.bidderCompanyId } : {}),
          ownerUid: leadingBid.bidderUid,
          companyName: leadingBid.bidderCompanyName,
          placement: leadingBid.placement,
          headline: leadingBid.headline,
          body: leadingBid.body,
          ctaText: leadingBid.ctaText,
          targetUrl: leadingBid.targetUrl,
          targetCategories: leadingBid.targetCategories,
          targetProvinces: leadingBid.targetProvinces,
          targetKeywords: leadingBid.targetKeywords || [],
          durationDays,
          slotPosition: leadingBid.slotPosition || ad.slotPosition || 1,
          priceZar: leadingBid.amountZar,
          frequentUsersSnapshot: metrics.frequentUsersCount,
          startsAt: nextStartsAt,
          endsAt: nextEndsAt,
          lastPaidAt: leadingBid.updatedAt || nowIso,
          renewalRemindersSent: [],
          impressions: 0,
          status: 'active',
          paystackReference: leadingBid.paystackReference,
          replacesAdId: ad.adId,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        await setDocRecord('advertisements', activatedAdId, createdAd);
      }
    }

    await updateDocRecord<AdBidDoc>('ad_bids', leadingBid.bidId, {
      status: 'activated',
      updatedAt: nowIso,
    }).catch(() => null);

    for (const oldBid of slotBids) {
      if (oldBid.bidId !== leadingBid.bidId && oldBid.status === 'outbid') {
        await updateDocRecord<AdBidDoc>('ad_bids', oldBid.bidId, {
          status: 'refund_pending',
          updatedAt: nowIso,
        }).catch(() => null);
      }
    }

    promotedCount += 1;
  }

  return promotedCount;
}

export interface PublicAdBidSummary {
  bidId: string;
  bidderCompanyName: string;
  amountZar: number;
  durationDays: number;
  isCurrentOwnerDefense: boolean;
  isViewerBid: boolean;
  status: AdBidDoc['status'];
  createdAt: string;
}

export async function getAdSlotBiddingDetails(params: {
  adId: string;
  viewerUser?: UserDoc | null;
}): Promise<{
  ad: {
    adId: string;
    companyName: string;
    placement: AdPlacement;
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
    status: AdvertisementDoc['status'];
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
  bids: PublicAdBidSummary[];
}> {
  await promoteExpiredAndQueuedReplacementAds();

  const ad = await getDocById<AdvertisementDoc>('advertisements', params.adId);
  if (!ad) {
    throw new Error('Ad strip not found.');
  }

  const [metrics, rawBids] = await Promise.all([
    calculateFrequentUsersMetrics(),
    listDocs<AdBidDoc>('ad_bids', (b) => b.targetAdId === ad.adId),
  ]);

  const viewerIsCompany = Boolean(params.viewerUser?.uid);
  const viewerUid = params.viewerUser?.uid || '';
  const visibleBids = rawBids
    .filter((b) => b.status !== 'pending_payment' && b.status !== 'cancelled')
    .sort((a, b) => b.amountZar - a.amountZar || Date.parse(b.createdAt) - Date.parse(a.createdAt));

  const viewerEscrowPaidZar = viewerUid
    ? visibleBids
        .filter((b) => b.bidderUid === viewerUid && (b.status === 'leading' || b.status === 'outbid'))
        .reduce((sum, b) => sum + (Number(b.chargedAmountZar) || 0), 0)
    : 0;

  const minimumNextBidZar = computeMinimumNextBidZar(ad, metrics.frequentUsersCount);
  const nowMs = Date.now();
  const endMs = ad.endsAt ? Date.parse(ad.endsAt) : 0;
  const remainingMs = Number.isFinite(endMs) && endMs > nowMs ? endMs - nowMs : 0;

  return {
    ad: {
      adId: ad.adId,
      companyName: ad.companyName,
      placement: ad.placement,
      headline: ad.headline,
      body: ad.body,
      ctaText: ad.ctaText,
      targetUrl: ad.targetUrl,
      targetCategories: ad.targetCategories || ['All'],
      targetProvinces: ad.targetProvinces || ['All'],
      targetKeywords: ad.targetKeywords || [],
      durationDays: ad.durationDays,
      slotPosition: ad.slotPosition || 1,
      priceZar: ad.priceZar,
      startsAt: ad.startsAt,
      endsAt: ad.endsAt,
      status: ad.status,
    },
    remainingMs,
    remainingLabel: formatRemainingDurationLabel(ad.endsAt, nowMs),
    viewerIsCompany,
    viewerCompanyName: params.viewerUser?.fullName || undefined,
    viewerCompanyWebsite: undefined,
    isCurrentOwnerViewer: Boolean(viewerUid && ad.ownerUid === viewerUid),
    highestBidZar: Number(ad.currentHighestBidZar || 0),
    minimumNextBidZar,
    bidCount: Number(ad.bidCount || 0),
    leadingBidderCompanyName: ad.leadingBidderCompanyName || null,
    leadingBidderIsViewer: Boolean(viewerUid && ad.leadingBidderUid === viewerUid),
    viewerEscrowPaidZar,
    bids: visibleBids.map((b) => ({
      bidId: b.bidId,
      bidderCompanyName: b.bidderCompanyName,
      amountZar: b.amountZar,
      durationDays: b.durationDays,
      isCurrentOwnerDefense: Boolean(b.isCurrentOwnerDefense),
      isViewerBid: Boolean(viewerUid && b.bidderUid === viewerUid),
      status: b.status,
      createdAt: b.createdAt,
    })),
  };
}

export async function initializeAdBidCheckout(params: {
  user: UserDoc;
  targetAdId: string;
  amountZar: number;
  durationDays?: number;
  companyName?: string;
  headline?: string;
  body?: string;
  ctaText?: string;
  targetUrl?: string;
  targetCategories?: string[];
  targetProvinces?: string[];
  targetKeywords?: string[];
  callbackUrl?: string;
  appOrigin?: string;
}): Promise<{
  transaction: TransactionDoc;
  bid: AdBidDoc;
  authorizationUrl: string;
  accessCode?: string;
}> {
  await promoteExpiredAndQueuedReplacementAds();

  const targetAd = await getDocById<AdvertisementDoc>('advertisements', params.targetAdId);
  if (!targetAd || targetAd.status !== 'active') {
    throw new Error('This ad strip is no longer active for replacement bidding.');
  }
  if (targetAd.endsAt && Date.parse(targetAd.endsAt) <= Date.now()) {
    throw new Error('This ad strip booking has already expired.');
  }

  const isCurrentOwner = targetAd.ownerUid === params.user.uid;

  const metrics = await calculateFrequentUsersMetrics();
  const minimumNextBidZar = computeMinimumNextBidZar(targetAd, metrics.frequentUsersCount);
  const bidAmountZar = Math.round(Number(params.amountZar || 0));
  if (!Number.isFinite(bidAmountZar) || bidAmountZar < minimumNextBidZar) {
    throw new Error(`Your bid must be at least R${minimumNextBidZar} to compete for this ad strip.`);
  }

  const durationDays = AD_DURATIONS.includes(Number(params.durationDays) as any)
    ? Number(params.durationDays)
    : targetAd.durationDays || 7;

  const cleanCompanyName = String(
    params.companyName || (isCurrentOwner ? targetAd.companyName : params.user.fullName || '')
  )
    .trim()
    .slice(0, 120);
  const cleanHeadline = String(
    params.headline || (isCurrentOwner ? targetAd.headline : '')
  )
    .trim()
    .slice(0, 110);
  const cleanBody = String(
    params.body || (isCurrentOwner ? targetAd.body : '')
  )
    .trim()
    .slice(0, 260);
  const cleanCta = String(
    params.ctaText || (isCurrentOwner ? targetAd.ctaText : 'Visit Website')
  )
    .trim()
    .slice(0, 40);
  const safeTargetUrl = sanitizeSafeExternalHttpUrl(
    params.targetUrl || (isCurrentOwner ? targetAd.targetUrl : '')
  );

  if (cleanCompanyName.length < 2) {
    throw new Error('Company or advertiser name is required.');
  }
  if (cleanHeadline.length < 4) {
    throw new Error('Replacement ad headline (min 4 characters) is required.');
  }
  if (cleanBody.length < 8) {
    throw new Error('Replacement ad summary copy (min 8 characters) is required.');
  }
  if (!safeTargetUrl) {
    throw new Error('Valid http(s) destination URL is required.');
  }

  // If bidder already has unsettled escrow on this slot (e.g., they were outbid and are bidding higher),
  // charge only the top-up difference (minimum R10).
  const existingBids = await listDocs<AdBidDoc>(
    'ad_bids',
    (b) =>
      b.targetAdId === targetAd.adId &&
      b.bidderUid === params.user.uid &&
      (b.status === 'leading' || b.status === 'outbid')
  );
  const alreadyPaidEscrowZar = existingBids.reduce(
    (sum, b) => sum + (Number(b.chargedAmountZar) || 0),
    0
  );
  const chargedAmountZar = Math.max(10, bidAmountZar - alreadyPaidEscrowZar);

  const bidId = `bid-${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
  const reference = `SPANA-ADB-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const transactionId = `tx-${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const nowIso = new Date().toISOString();

  const bidDoc: AdBidDoc = {
    bidId,
    targetAdId: targetAd.adId,
    targetAdOwnerUid: targetAd.ownerUid,
    bidderUid: params.user.uid,
    bidderCompanyName: cleanCompanyName,
    ...(params.user.email ? { bidderEmail: params.user.email } : {}),
    isCurrentOwnerDefense: isCurrentOwner,
    amountZar: bidAmountZar,
    chargedAmountZar,
    durationDays,
    placement: targetAd.placement,
    slotPosition: targetAd.slotPosition || 1,
    headline: cleanHeadline,
    body: cleanBody,
    ctaText: cleanCta,
    targetUrl: safeTargetUrl,
    targetCategories:
      Array.isArray(params.targetCategories) && params.targetCategories.length > 0
        ? params.targetCategories.map((c) => String(c || '').trim()).filter(Boolean).slice(0, 8)
        : targetAd.targetCategories || ['All'],
    targetProvinces:
      Array.isArray(params.targetProvinces) && params.targetProvinces.length > 0
        ? params.targetProvinces.map((p) => String(p || '').trim()).filter(Boolean).slice(0, 9)
        : targetAd.targetProvinces || ['All'],
    targetKeywords:
      Array.isArray(params.targetKeywords) && params.targetKeywords.length > 0
        ? params.targetKeywords.map((k) => String(k || '').trim().toLowerCase()).filter(Boolean).slice(0, 15)
        : targetAd.targetKeywords || [],
    status: 'pending_payment',
    paystackReference: reference,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  await setDocRecord('ad_bids', bidId, bidDoc);

  const txDoc: TransactionDoc = {
    transactionId,
    userId: params.user.uid,
    amountZAR: chargedAmountZar,
    type: 'ad_strip_bid',
    paystackReference: reference,
    status: 'pending',
    planLabel: `Ad Strip Bid R${bidAmountZar} (${targetAd.placement} #${targetAd.slotPosition || 1})`,
    metadata: {
      kind: 'ad_strip_bid',
      bidId,
      targetAdId: targetAd.adId,
      bidAmountZar,
      chargedAmountZar,
      durationDays,
      appOrigin: sanitizeOriginUrl(params.appOrigin),
    },
    timestamp: nowIso,
  };
  await setDocRecord('transactions', transactionId, txDoc);

  const secretKey = getPaystackSecret();
  if (!secretKey.startsWith('sk_live_') && !secretKey.startsWith('sk_test_')) {
    throw new Error('Paystack secret key configuration error.');
  }

  const resolvedCallbackUrl =
    params.callbackUrl && params.callbackUrl.endsWith('=')
      ? `${params.callbackUrl}${encodeURIComponent(reference)}`
      : params.callbackUrl;

  const email = params.user.email || `${params.user.uid}@advertisers.spana.co.za`;
  const psRes = await fetch('https://api.paystack.co/transaction/initialize', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/json',
    },
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify({
      email,
      amount: Math.round(chargedAmountZar * 100),
      currency: 'ZAR',
      reference,
      callback_url: resolvedCallbackUrl,
      metadata: {
        transactionId,
        kind: 'ad_strip_bid',
        bidId,
        targetAdId: targetAd.adId,
        userId: params.user.uid,
        bidAmountZar,
        chargedAmountZar,
      },
    }),
  });

  const psData: any = await psRes.json().catch(() => ({}));
  if (!psRes.ok || !psData?.status || !psData?.data?.authorization_url) {
    throw new Error(String(psData?.message || 'Paystack bid checkout initialization failed.'));
  }

  return {
    transaction: txDoc,
    bid: bidDoc,
    authorizationUrl: psData.data.authorization_url,
    accessCode: psData.data.access_code,
  };
}

function buildDirectBidUrl(ad: AdvertisementDoc, appOrigin?: string): string {
  const origin = sanitizeOriginUrl(appOrigin);
  const query = `?bid_ad=${encodeURIComponent(ad.adId)}&placement=${encodeURIComponent(
    ad.placement === 'apply' ? 'apply' : 'explore'
  )}&slot=${encodeURIComponent(String(ad.slotPosition || 1))}`;
  return origin ? `${origin}/${query}` : `/${query}`;
}

async function resolveUserEmail(uid?: string): Promise<{ email: string; name?: string }> {
  if (!uid) return { email: '' };
  const user = await getDocById<UserDoc>('users', uid).catch(() => null);
  if (user?.email) {
    return { email: user.email.trim().toLowerCase(), name: user.fullName };
  }
  return { email: '' };
}

async function dispatchAdBidCompetitionEmails(params: {
  targetAd: AdvertisementDoc;
  winningBid: AdBidDoc;
  previousLeadingBid: AdBidDoc | null;
  allSlotBids: AdBidDoc[];
  appOrigin?: string;
}): Promise<void> {
  const { targetAd, winningBid, previousLeadingBid, allSlotBids, appOrigin } = params;
  const directBidLink = buildDirectBidUrl(targetAd, appOrigin);
  const expiryText = formatZaDateTime(targetAd.endsAt);
  const remainingText = formatRemainingDurationLabel(targetAd.endsAt);
  const nextMinBid = winningBid.amountZar + MIN_AD_BID_INCREMENT_ZAR;
  const slotLabel = `Strip #${targetAd.slotPosition || 1} (${targetAd.placement})`;

  const notifiedEmails = new Set<string>();

  // 1. Notify Current Booker whenever a rival company places a new/higher replacement bid
  if (!winningBid.isCurrentOwnerDefense) {
    const ownerInfo = await resolveUserEmail(targetAd.ownerUid);
    if (ownerInfo.email && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(ownerInfo.email)) {
      notifiedEmails.add(ownerInfo.email);
      const html = `<!DOCTYPE html>
<html>
  <body style="margin:0;padding:16px;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
    <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
      <div style="background:#b45309;color:#ffffff;padding:16px 20px;">
        <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.08em;font-weight:700;opacity:0.95;">Spana Ad Strip Alert · Replacement Bid Received</div>
        <div style="font-size:18px;font-weight:800;margin-top:4px;">New R${winningBid.amountZar} Bid on Your Active Ad Strip</div>
      </div>
      <div style="padding:20px;font-size:13.5px;color:#334155;line-height:1.6;">
        <p style="margin-top:0;">Hi ${escapeHtml(ownerInfo.name || targetAd.companyName)},</p>
        <p>
          <strong>${escapeHtml(winningBid.bidderCompanyName)}</strong> has placed a replacement bid of
          <strong>R${winningBid.amountZar}</strong> to take over your active ad strip when your current booking expires.
        </p>
        <table width="100%" cellpadding="0" cellspacing="0" style="margin:14px 0;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:12.5px;">
          <tr>
            <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;color:#64748b;width:42%;">Your Active Strip</td>
            <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;font-weight:700;color:#0f172a;">${escapeHtml(targetAd.headline)} (${escapeHtml(slotLabel)})</td>
          </tr>
          <tr>
            <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;color:#64748b;">Booking Expires</td>
            <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;font-weight:700;color:#b45309;">${escapeHtml(expiryText)} (${escapeHtml(remainingText)})</td>
          </tr>
          <tr>
            <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;color:#64748b;">Challenger Highest Bid</td>
            <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;font-weight:800;color:#0f172a;">R${winningBid.amountZar} (${escapeHtml(winningBid.bidderCompanyName)})</td>
          </tr>
          <tr>
            <td style="padding:10px 14px;color:#64748b;">Bid Higher to Keep Slot</td>
            <td style="padding:10px 14px;font-weight:800;color:#059669;">From R${nextMinBid}</td>
          </tr>
        </table>
        <p>
          You have the option to <strong>bid higher</strong> before expiry to defend and lock in your continuation on this slot.
        </p>
        <div style="margin-top:18px;">
          <a href="${escapeHtml(directBidLink)}" style="display:inline-block;padding:11px 20px;background:#059669;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:800;font-size:13px;">Bid Higher to Keep Your Slot &rarr;</a>
        </div>
        <p style="margin-top:14px;font-size:11.5px;color:#64748b;word-break:break-all;">
          Direct link: <a href="${escapeHtml(directBidLink)}" style="color:#0284c7;">${escapeHtml(directBidLink)}</a>
        </p>
      </div>
    </div>
  </body>
</html>`.trim();

      const text = [
        `Spana Ad Strip Alert: New R${winningBid.amountZar} replacement bid on your ad strip`,
        '',
        `Challenger: ${winningBid.bidderCompanyName}`,
        `Active Strip: ${targetAd.headline} (${slotLabel})`,
        `Current Booking Expires: ${expiryText} (${remainingText})`,
        `Bid Higher to Keep Slot: From R${nextMinBid}`,
        '',
        `Direct link to bid higher: ${directBidLink}`,
      ].join('\n');

      await dispatchTransactionalEmail({
        to: ownerInfo.email,
        template: 'ad_strip_owner_bid_alert',
        subject: `Spana Ad Strip Alert: New R${winningBid.amountZar} replacement bid on ${slotLabel}`,
        html,
        text,
        relatedCollection: 'ad_bids',
        relatedId: winningBid.bidId,
      }).catch(() => null);
    }
  }

  // 2. Notify Displaced Leader & Other Outbid Competitors with a direct link to Bid Higher
  const outbidUids = new Set<string>();
  if (previousLeadingBid && previousLeadingBid.bidderUid !== winningBid.bidderUid) {
    outbidUids.add(previousLeadingBid.bidderUid);
  }
  for (const b of allSlotBids) {
    if (
      b.bidderUid !== winningBid.bidderUid &&
      (b.status === 'leading' || b.status === 'outbid')
    ) {
      outbidUids.add(b.bidderUid);
    }
  }

  const outbidderLabel = winningBid.isCurrentOwnerDefense
    ? `${targetAd.companyName} (Current Slot Holder)`
    : winningBid.bidderCompanyName;

  for (const competitorUid of outbidUids) {
    const compInfo = await resolveUserEmail(competitorUid);
    if (
      !compInfo.email ||
      !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(compInfo.email) ||
      notifiedEmails.has(compInfo.email)
    ) {
      continue;
    }
    notifiedEmails.add(compInfo.email);

    const competitorLastBid = allSlotBids
      .filter((b) => b.bidderUid === competitorUid && (b.status === 'leading' || b.status === 'outbid'))
      .sort((a, b) => b.amountZar - a.amountZar)[0];

    const html = `<!DOCTYPE html>
<html>
  <body style="margin:0;padding:16px;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
    <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
      <div style="background:#be123c;color:#ffffff;padding:16px 20px;">
        <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.08em;font-weight:700;opacity:0.95;">Spana Ad Strip Bidding · Outbid Notification</div>
        <div style="font-size:18px;font-weight:800;margin-top:4px;">You Were Outbid — New Lead is R${winningBid.amountZar}</div>
      </div>
      <div style="padding:20px;font-size:13.5px;color:#334155;line-height:1.6;">
        <p style="margin-top:0;">Hi ${escapeHtml(compInfo.name || competitorLastBid?.bidderCompanyName || 'Advertiser')},</p>
        <p>
          <strong>${escapeHtml(outbidderLabel)}</strong> placed a higher bid of
          <strong>R${winningBid.amountZar}</strong> for ${escapeHtml(slotLabel)} (currently held by ${escapeHtml(targetAd.companyName)}).
        </p>
        <table width="100%" cellpadding="0" cellspacing="0" style="margin:14px 0;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:12.5px;">
          <tr>
            <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;color:#64748b;width:44%;">Your Prior Bid</td>
            <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;font-weight:700;color:#0f172a;">R${competitorLastBid?.amountZar || 0}</td>
          </tr>
          <tr>
            <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;color:#64748b;">Current Highest Bid</td>
            <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;font-weight:800;color:#be123c;">R${winningBid.amountZar}</td>
          </tr>
          <tr>
            <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;color:#64748b;">Minimum Next Bid</td>
            <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;font-weight:800;color:#059669;">R${nextMinBid}</td>
          </tr>
          <tr>
            <td style="padding:10px 14px;color:#64748b;">Slot Expires</td>
            <td style="padding:10px 14px;font-weight:700;color:#0f172a;">${escapeHtml(expiryText)} (${escapeHtml(remainingText)})</td>
          </tr>
        </table>
        <p>
          You only pay the top-up difference over your existing bid escrow when bidding higher.
        </p>
        <div style="margin-top:18px;">
          <a href="${escapeHtml(directBidLink)}" style="display:inline-block;padding:11px 20px;background:#059669;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:800;font-size:13px;">Bid Higher Now (Min R${nextMinBid}) &rarr;</a>
        </div>
        <p style="margin-top:14px;font-size:11.5px;color:#64748b;word-break:break-all;">
          Direct link: <a href="${escapeHtml(directBidLink)}" style="color:#0284c7;">${escapeHtml(directBidLink)}</a>
        </p>
      </div>
    </div>
  </body>
</html>`.trim();

    const text = [
      `You were outbid on ${slotLabel} — New highest bid: R${winningBid.amountZar}`,
      '',
      `Outbid by: ${outbidderLabel}`,
      `Your prior bid: R${competitorLastBid?.amountZar || 0}`,
      `Minimum next bid: R${nextMinBid}`,
      `Slot expires: ${expiryText} (${remainingText})`,
      '',
      `Bid higher directly here: ${directBidLink}`,
    ].join('\n');

    await dispatchTransactionalEmail({
      to: compInfo.email,
      template: 'ad_strip_outbid_alert',
      subject: `Outbid on Spana ${slotLabel} — Bid Higher (Min R${nextMinBid})`,
      html,
      text,
      relatedCollection: 'ad_bids',
      relatedId: winningBid.bidId,
    }).catch(() => null);
  }

  // 3. Confirmation email to the Leading Bidder
  const winnerInfo = await resolveUserEmail(winningBid.bidderUid);
  const winnerEmail = winningBid.bidderEmail?.trim().toLowerCase() || winnerInfo.email;
  if (winnerEmail && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(winnerEmail)) {
    const html = `<!DOCTYPE html>
<html>
  <body style="margin:0;padding:16px;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
    <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
      <div style="background:#059669;color:#ffffff;padding:16px 20px;">
        <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.08em;font-weight:700;opacity:0.95;">Spana Ad Strip Bidding · Leading Bid Confirmed</div>
        <div style="font-size:18px;font-weight:800;margin-top:4px;">You Lead ${escapeHtml(slotLabel)} at R${winningBid.amountZar}</div>
      </div>
      <div style="padding:20px;font-size:13.5px;color:#334155;line-height:1.6;">
        <p style="margin-top:0;">Hi ${escapeHtml(winnerInfo.name || winningBid.bidderCompanyName)},</p>
        <p>
          Your bid of <strong>R${winningBid.amountZar}</strong> is now locked in as the <strong>#1 leading ${
            winningBid.isCurrentOwnerDefense ? 'slot defense' : 'replacement bid'
          }</strong> for ${escapeHtml(slotLabel)}.
        </p>
        <p>
          When the current booking expires on <strong>${escapeHtml(expiryText)}</strong> (${escapeHtml(
            remainingText
          )}), your campaign will activate automatically if you remain the highest bidder. We will email you immediately with a direct link to bid higher if another advertiser outbids you.
        </p>
        <div style="margin-top:18px;">
          <a href="${escapeHtml(directBidLink)}" style="display:inline-block;padding:10px 18px;background:#0f172a;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:700;font-size:13px;">View Live Bid Status &rarr;</a>
        </div>
      </div>
    </div>
  </body>
</html>`.trim();

    await dispatchTransactionalEmail({
      to: winnerEmail,
      template: 'ad_strip_bid_confirmed',
      subject: `Spana Ad Bid Confirmed: You lead ${slotLabel} at R${winningBid.amountZar}`,
      html,
      text: `Your bid of R${winningBid.amountZar} leads ${slotLabel} (expires ${expiryText}). Direct link: ${directBidLink}`,
      relatedCollection: 'ad_bids',
      relatedId: winningBid.bidId,
    }).catch(() => null);
  }
}

export async function settleAdBidTransaction(
  tx: TransactionDoc,
  paidAtIso: string
): Promise<{
  action: string;
  bid?: AdBidDoc | null;
  ad?: AdvertisementDoc | null;
  expiresAt?: string;
  renewable?: boolean;
  planLabel?: string;
}> {
  const bidId = String(tx.metadata?.bidId || '');
  if (!bidId) return { action: 'ad_bid_missing' };

  const bid = await getDocById<AdBidDoc>('ad_bids', bidId);
  if (!bid) return { action: 'ad_bid_missing' };

  if (bid.status !== 'pending_payment') {
    const existingTarget = await getDocById<AdvertisementDoc>('advertisements', bid.targetAdId);
    return {
      action: 'ad_bid_already_settled',
      bid,
      ad: existingTarget,
    };
  }

  const targetAd = await getDocById<AdvertisementDoc>('advertisements', bid.targetAdId);
  if (!targetAd) return { action: 'ad_missing' };

  const allSlotBids = await listDocs<AdBidDoc>('ad_bids', (b) => b.targetAdId === targetAd.adId);
  const currentHighest = Number(targetAd.currentHighestBidZar || 0);
  const appOrigin = typeof tx.metadata?.appOrigin === 'string' ? tx.metadata.appOrigin : undefined;

  // Handle rare race where another bid >= amount settled while user was on Paystack
  if (targetAd.status !== 'active' || currentHighest >= bid.amountZar) {
    const outbidUpdate = await updateDocRecord<AdBidDoc>('ad_bids', bid.bidId, {
      status: 'outbid',
      updatedAt: paidAtIso,
    });
    const bidderInfo = await resolveUserEmail(bid.bidderUid);
    const toEmail = bid.bidderEmail?.trim().toLowerCase() || bidderInfo.email;
    const directLink = buildDirectBidUrl(targetAd, appOrigin);
    if (toEmail && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(toEmail)) {
      await dispatchTransactionalEmail({
        to: toEmail,
        template: 'ad_strip_outbid_alert',
        subject: `Spana Ad Bid Update: Higher bid R${currentHighest} already placed — Bid Higher`,
        html: `<p>While your R${bid.amountZar} bid was processing, another company placed R${currentHighest}. <a href="${escapeHtml(directLink)}">Click here to bid higher (from R${currentHighest + MIN_AD_BID_INCREMENT_ZAR})</a>.</p>`,
        text: `Another bid of R${currentHighest} is already ahead of your R${bid.amountZar} bid. Bid higher here: ${directLink}`,
        relatedCollection: 'ad_bids',
        relatedId: bid.bidId,
      }).catch(() => null);
    }
    return {
      action: 'ad_bid_outbid_on_arrival',
      bid: outbidUpdate || bid,
      ad: targetAd,
      expiresAt: targetAd.endsAt,
      renewable: false,
      planLabel: `Ad Strip Bid R${bid.amountZar} (Outbid)`,
    };
  }

  const previousLeadingBid =
    allSlotBids.find((b) => b.bidId !== bid.bidId && b.status === 'leading') || null;

  for (const b of allSlotBids) {
    if (b.bidId !== bid.bidId && b.status === 'leading') {
      await updateDocRecord<AdBidDoc>('ad_bids', b.bidId, {
        status: 'outbid',
        updatedAt: paidAtIso,
      }).catch(() => null);
    }
  }

  let replacementLockedAdId = targetAd.replacementLockedAdId || '';
  if (!bid.isCurrentOwnerDefense) {
    // Supersede any older queued_replacement creative tied to this targetAd
    if (replacementLockedAdId) {
      await updateDocRecord<AdvertisementDoc>('advertisements', replacementLockedAdId, {
        status: 'expired',
        updatedAt: paidAtIso,
      }).catch(() => null);
    }
    const replAdId = `ad-repl-${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const metrics = await calculateFrequentUsersMetrics();
    const queuedDoc: AdvertisementDoc = {
      adId: replAdId,
      ...(bid.bidderCompanyId ? { companyId: bid.bidderCompanyId } : {}),
      ownerUid: bid.bidderUid,
      companyName: bid.bidderCompanyName,
      placement: bid.placement,
      headline: bid.headline,
      body: bid.body,
      ctaText: bid.ctaText,
      targetUrl: bid.targetUrl,
      targetCategories: bid.targetCategories,
      targetProvinces: bid.targetProvinces,
      targetKeywords: bid.targetKeywords || [],
      durationDays: bid.durationDays,
      slotPosition: bid.slotPosition || targetAd.slotPosition || 1,
      priceZar: bid.amountZar,
      frequentUsersSnapshot: metrics.frequentUsersCount,
      startsAt: targetAd.endsAt,
      impressions: 0,
      status: 'queued_replacement',
      paystackReference: bid.paystackReference,
      replacesAdId: targetAd.adId,
      createdAt: paidAtIso,
      updatedAt: paidAtIso,
    };
    await setDocRecord('advertisements', replAdId, queuedDoc);
    replacementLockedAdId = replAdId;
  }

  const updatedBid = await updateDocRecord<AdBidDoc>('ad_bids', bid.bidId, {
    status: 'leading',
    updatedAt: paidAtIso,
  });

  const updatedTargetAd = await updateDocRecord<AdvertisementDoc>('advertisements', targetAd.adId, {
    bidCount: (targetAd.bidCount || 0) + 1,
    currentHighestBidZar: bid.amountZar,
    highestBidId: bid.bidId,
    leadingBidderUid: bid.bidderUid,
    leadingBidderCompanyId: bid.bidderCompanyId || '',
    leadingBidderCompanyName: bid.bidderCompanyName,
    replacementLockedAdId,
    updatedAt: paidAtIso,
  });

  await dispatchAdBidCompetitionEmails({
    targetAd: updatedTargetAd || targetAd,
    winningBid: updatedBid || { ...bid, status: 'leading' },
    previousLeadingBid,
    allSlotBids,
    appOrigin,
  });

  return {
    action: bid.isCurrentOwnerDefense ? 'ad_bid_defense_leading' : 'ad_bid_replacement_locked',
    bid: updatedBid || bid,
    ad: updatedTargetAd || targetAd,
    expiresAt: targetAd.endsAt,
    renewable: false,
    planLabel: `Ad Strip Bid R${bid.amountZar} (Leading)`,
  };
}
