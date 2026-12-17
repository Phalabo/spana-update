import crypto from 'node:crypto';
import {
  getDocById,
  setDocRecord,
  updateDocRecord,
} from '../db/firestoreStore.ts';
import type {
  AdvertisementDoc,
  TransactionDoc,
  UserDoc,
} from '../types/ats.ts';
import { getPaystackSecret } from './paystackService.ts';
import {
  AD_DURATIONS,
  calculateFrequentUsersMetrics,
  computeDynamicAdPriceZar,
  sanitizeSafeExternalHttpUrl,
  type AdPlacement,
} from './interestsEngineService.ts';
import { settleAdBidTransaction } from './adBiddingService.ts';

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

async function callPaystackInitialize(params: {
  email: string;
  amountZar: number;
  reference: string;
  callbackUrl?: string;
  metadata: Record<string, unknown>;
}): Promise<{ authorizationUrl: string; accessCode?: string }> {
  const secretKey = getPaystackSecret();
  if (!secretKey.startsWith('sk_live_') && !secretKey.startsWith('sk_test_')) {
    throw new Error('Paystack secret key configuration error.');
  }

  const resolvedCallbackUrl =
    params.callbackUrl && params.callbackUrl.endsWith('=')
      ? `${params.callbackUrl}${encodeURIComponent(params.reference)}`
      : params.callbackUrl;

  const psRes = await fetch('https://api.paystack.co/transaction/initialize', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/json',
    },
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify({
      email: params.email,
      amount: Math.round(params.amountZar * 100),
      currency: 'ZAR',
      reference: params.reference,
      callback_url: resolvedCallbackUrl,
      metadata: params.metadata,
    }),
  });

  const psData: any = await psRes.json().catch(() => ({}));
  if (!psRes.ok || !psData?.status || !psData?.data?.authorization_url) {
    throw new Error(String(psData?.message || 'Paystack checkout initialization failed.'));
  }

  return {
    authorizationUrl: psData.data.authorization_url,
    accessCode: psData.data.access_code,
  };
}

export async function initializeAdStripPayment(params: {
  user: UserDoc;
  companyName: string;
  placement: AdPlacement;
  durationDays: number;
  slotPosition?: number;
  headline: string;
  body: string;
  ctaText: string;
  targetUrl: string;
  targetCategories: string[];
  targetProvinces: string[];
  targetKeywords?: string[];
  callbackUrl?: string;
}): Promise<{
  transaction: TransactionDoc;
  ad: AdvertisementDoc;
  authorizationUrl: string;
  accessCode?: string;
}> {
  const cleanCompany = String(params.companyName || '').trim().slice(0, 120);
  const cleanHeadline = String(params.headline || '').trim().slice(0, 110);
  const cleanBody = String(params.body || '').trim().slice(0, 260);
  const cleanCta = String(params.ctaText || 'Learn More').trim().slice(0, 40);
  const safeTargetUrl = sanitizeSafeExternalHttpUrl(params.targetUrl);

  if (cleanCompany.length < 2) throw new Error('Company or advertiser name is required.');
  if (cleanHeadline.length < 4) throw new Error('Advertisement headline is required.');
  if (cleanBody.length < 8) throw new Error('Advertisement summary copy is required.');
  if (!safeTargetUrl) throw new Error('Valid http(s) destination URL is required.');

  const placement: AdPlacement =
    params.placement === 'explore' || params.placement === 'apply' || params.placement === 'both'
      ? params.placement
      : 'both';
  const durationDays = AD_DURATIONS.includes(Number(params.durationDays) as any)
    ? Number(params.durationDays)
    : 7;
  const slotPosition = Math.max(1, Math.min(100, Math.round(Number(params.slotPosition) || 1)));

  const metrics = await calculateFrequentUsersMetrics();
  const pricing = computeDynamicAdPriceZar({
    frequentUsersCount: metrics.frequentUsersCount,
    durationDays,
    placement,
    slotPosition,
  });

  const adId = `ad-${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
  const reference = `SPANA-AD-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const transactionId = `tx-${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const nowIso = new Date().toISOString();

  const adDoc: AdvertisementDoc = {
    adId,
    ownerUid: params.user.uid,
    companyName: cleanCompany,
    placement,
    headline: cleanHeadline,
    body: cleanBody,
    ctaText: cleanCta,
    targetUrl: safeTargetUrl,
    targetCategories: Array.isArray(params.targetCategories)
      ? params.targetCategories.map((c) => String(c || '').trim()).filter(Boolean).slice(0, 8)
      : ['All'],
    targetProvinces: Array.isArray(params.targetProvinces)
      ? params.targetProvinces.map((p) => String(p || '').trim()).filter(Boolean).slice(0, 9)
      : ['All'],
    targetKeywords: Array.isArray(params.targetKeywords)
      ? params.targetKeywords.map((k) => String(k || '').trim().toLowerCase()).filter(Boolean).slice(0, 15)
      : [],
    durationDays,
    slotPosition,
    priceZar: pricing.priceZar,
    frequentUsersSnapshot: metrics.frequentUsersCount,
    impressions: 0,
    status: 'pending_payment',
    paystackReference: reference,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  await setDocRecord('advertisements', adId, adDoc);

  const txDoc: TransactionDoc = {
    transactionId,
    userId: params.user.uid,
    amountZAR: pricing.priceZar,
    type: 'ad_strip',
    paystackReference: reference,
    status: 'pending',
    metadata: {
      kind: 'ad_strip',
      adId,
      placement,
      durationDays,
      slotPosition,
      frequentUsersSnapshot: metrics.frequentUsersCount,
      amountZAR: pricing.priceZar,
    },
    timestamp: nowIso,
  };
  await setDocRecord('transactions', transactionId, txDoc);

  const email = params.user.email || `${params.user.uid}@advertisers.spana.co.za`;
  const ps = await callPaystackInitialize({
    email,
    amountZar: pricing.priceZar,
    reference,
    callbackUrl: params.callbackUrl,
    metadata: {
      transactionId,
      kind: 'ad_strip',
      adId,
      userId: params.user.uid,
      amountZAR: pricing.priceZar,
    },
  });

  return {
    transaction: txDoc,
    ad: adDoc,
    authorizationUrl: ps.authorizationUrl,
    accessCode: ps.accessCode,
  };
}

export async function settleMarketplaceTransaction(
  tx: TransactionDoc,
  paidAtIso?: string
): Promise<{
  action: string;
  ad?: AdvertisementDoc | null;
  expiresAt?: string;
  renewable?: boolean;
  planLabel?: string;
}> {
  const nowIso = paidAtIso || new Date().toISOString();
  const nowMs = Date.parse(nowIso) || Date.now();

  if (tx.type === 'ad_strip') {
    const adId = String(tx.metadata?.adId || '');
    if (adId) {
      const ad = await getDocById<AdvertisementDoc>('advertisements', adId);
      if (ad) {
        const endsAt = new Date(nowMs + Math.max(1, ad.durationDays) * ONE_DAY_MS).toISOString();
        const updated = await updateDocRecord<AdvertisementDoc>('advertisements', adId, {
          status: 'active',
          startsAt: nowIso,
          endsAt,
          lastPaidAt: nowIso,
          renewalRemindersSent: [],
          updatedAt: nowIso,
        });
        return {
          action: 'ad_strip_activated',
          ad: updated,
          expiresAt: endsAt,
          renewable: true,
          planLabel: `Ad Strip (${ad.placement} · ${ad.durationDays}d)`,
        };
      }
    }
    return { action: 'ad_missing' };
  }

  if (tx.type === 'ad_strip_bid') {
    return settleAdBidTransaction(tx, nowIso);
  }

  return { action: 'no_op' };
}
