import crypto from 'node:crypto';
import {
  findOneDoc,
  getDocById,
  listDocs,
  setDocRecord,
  updateDocRecord,
} from '../db/firestoreStore.ts';
import type {
  AdvertisementDoc,
  TransactionDoc,
  TransactionType,
  UserDoc,
} from '../types/ats.ts';
import { dispatchTransactionalEmail, escapeHtml, isEmailTransportConfigured } from './emailService.ts';
import { promoteExpiredAndQueuedReplacementAds } from './adBiddingService.ts';

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const SCHEDULER_POLL_MS = 60 * 60 * 1000; // Check every hour

export type RenewalHealthStatus = 'active' | 'due_soon' | 'urgent' | 'expired';

export interface RenewalTraceItem {
  id: string;
  kind: 'candidate_annual' | 'ad_strip';
  planTitle: string;
  ownerUid: string;
  ownerName: string;
  ownerEmail: string;
  priceZar: number;
  renewable: boolean;
  status: string;
  paidAt: string | null;
  startedAt: string | null;
  expiresAt: string;
  daysRemaining: number;
  renewalStatus: RenewalHealthStatus;
  renewalNeeded: boolean;
  remindersSent: string[];
  lastReference?: string;
}

export interface TracedPaymentRecord {
  transactionId: string;
  userId: string;
  customerEmail?: string;
  customerName?: string;
  type: TransactionType;
  planLabel: string;
  amountZAR: number;
  paystackReference: string;
  status: string;
  paidAt: string;
  expiresAt: string | null;
  renewable: boolean;
  daysRemaining: number | null;
  renewalStatus: RenewalHealthStatus | null;
  source: 'ledger' | 'cv_pass';
}

export interface CvPassSnapshot {
  receiptId: string;
  plan: string;
  tier?: string;
  planLabel: string;
  amountZar: number;
  paidTotalZar?: number;
  lastChargeZar?: number;
  method?: string;
  customerEmail: string;
  userId?: string;
  paidAt: string;
  expiresAt: string | null;
}

let cvPassSnapshotReader: (() => CvPassSnapshot[]) | null = null;

export function registerCvPassSnapshotReader(reader: () => CvPassSnapshot[]): void {
  cvPassSnapshotReader = reader;
}

export function getRegisteredCvPassSnapshots(): CvPassSnapshot[] {
  try {
    return cvPassSnapshotReader ? cvPassSnapshotReader() : [];
  } catch {
    return [];
  }
}

let lastSweepAtIso: string | null = null;
let lastSweepSummary: {
  checkedCount: number;
  remindersDispatched: number;
  expiredUpdated: number;
  skippedNoEmail: number;
  errors: number;
} | null = null;

function sanitizeSafeOrigin(raw?: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol === 'https:' || u.protocol === 'http:') {
      return u.toString().replace(/\/$/, '');
    }
  } catch {
    return '';
  }
  return '';
}

function formatZaDate(iso?: string | null): string {
  if (!iso) return 'Not recorded';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'Not recorded';
  return new Date(ms).toLocaleDateString('en-ZA', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function inferTransactionPlanLabel(type: TransactionType, metadata?: Record<string, unknown>): string {
  switch (type) {
    case 'cv_basic':
      return 'CV Download Pass (R9)';
    case 'cv_clean_docs':
      return 'Remove Watermark + Docs Pass (R15)';
    case 'verified_profile_annual':
      return 'Candidate Profile Verification (R19/yr)';
    case 'ad_strip': {
      const days = metadata?.durationDays ? ` · ${metadata.durationDays}d` : '';
      const placement = metadata?.placement ? ` · ${metadata.placement}` : '';
      return `Rectangular Ad Strip${placement}${days}`;
    }
    case 'ad_strip_bid': {
      const bidAmt = metadata?.bidAmountZar ? ` R${metadata.bidAmountZar}` : '';
      return `Ad Strip Replacement Bid${bidAmt}`;
    }
    default:
      return String(type || 'Spana Payment');
  }
}

export function computeRenewalState(
  expiresAtIso?: string | null,
  nowMs: number = Date.now()
): {
  expiresAt: string | null;
  daysRemaining: number | null;
  renewalStatus: RenewalHealthStatus | null;
  renewalNeeded: boolean;
} {
  if (!expiresAtIso) {
    return { expiresAt: null, daysRemaining: null, renewalStatus: null, renewalNeeded: false };
  }
  const expMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(expMs)) {
    return { expiresAt: null, daysRemaining: null, renewalStatus: null, renewalNeeded: false };
  }
  const diffMs = expMs - nowMs;
  const daysRemaining = diffMs <= 0 ? Math.floor(diffMs / ONE_DAY_MS) : Math.ceil(diffMs / ONE_DAY_MS);

  let renewalStatus: RenewalHealthStatus = 'active';
  if (daysRemaining <= 0) {
    renewalStatus = 'expired';
  } else if (daysRemaining <= 7) {
    renewalStatus = 'urgent';
  } else if (daysRemaining <= 30) {
    renewalStatus = 'due_soon';
  }

  return {
    expiresAt: new Date(expMs).toISOString(),
    daysRemaining,
    renewalStatus,
    renewalNeeded: daysRemaining <= 30,
  };
}

/**
 * Records any settled CV builder pass payment (R9, R15, R19) into the durable `transactions` collection
 * idempotently by Paystack reference so all payments are permanently traced with payment date & expiry.
 */
export async function recordCvPassTransaction(params: {
  userId?: string;
  customerEmail?: string;
  reference: string;
  targetTier: 'basic' | 'clean_docs' | 'verified_profile';
  amountZar: number;
  paidAt: string;
  expiresAt?: string | null;
  planLabel?: string;
  method?: string;
}): Promise<TransactionDoc | null> {
  const cleanRef = String(params.reference || '').trim();
  if (!cleanRef) return null;

  const existing = await findOneDoc<TransactionDoc>('transactions', 'paystackReference', cleanRef);
  const type: TransactionType =
    params.targetTier === 'verified_profile'
      ? 'verified_profile_annual'
      : params.targetTier === 'clean_docs'
      ? 'cv_clean_docs'
      : 'cv_basic';
  const planLabel = params.planLabel || inferTransactionPlanLabel(type);
  const resolvedUserId =
    params.userId ||
    (params.customerEmail ? `guest-${crypto.createHash('sha256').update(params.customerEmail.trim().toLowerCase()).digest('hex').slice(0, 14)}` : 'guest-checkout');

  if (existing) {
    const updated = await updateDocRecord<TransactionDoc>('transactions', existing.transactionId, {
      status: 'success',
      paidAt: existing.paidAt || params.paidAt,
      expiresAt: params.expiresAt || existing.expiresAt,
      renewable: params.targetTier === 'verified_profile',
      planLabel,
      metadata: {
        ...(existing.metadata || {}),
        customerEmail: params.customerEmail,
        method: params.method || 'paystack',
      },
    });
    return updated || existing;
  }

  const transactionId = `tx-${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const doc: TransactionDoc = {
    transactionId,
    userId: resolvedUserId,
    amountZAR: Math.max(0, Number(params.amountZar || 0)),
    type,
    paystackReference: cleanRef,
    status: 'success',
    planLabel,
    paidAt: params.paidAt,
    ...(params.expiresAt ? { expiresAt: params.expiresAt } : {}),
    renewable: params.targetTier === 'verified_profile',
    metadata: {
      kind: 'cv_pass',
      tier: params.targetTier,
      customerEmail: params.customerEmail || '',
      method: params.method || 'paystack',
    },
    timestamp: params.paidAt,
  };
  return setDocRecord('transactions', transactionId, doc);
}

function resolveTxTargetDate(tx: TransactionDoc): string {
  return tx.paidAt || tx.timestamp;
}

function mergeCvPassesIntoTransactions(
  txs: TransactionDoc[],
  cvPasses: CvPassSnapshot[],
  usersById: Map<string, UserDoc>,
  filterUser?: UserDoc | null
): TracedPaymentRecord[] {
  const seenRefs = new Set<string>();
  const records: TracedPaymentRecord[] = [];
  const nowMs = Date.now();

  for (const tx of txs) {
    if (!tx) continue;
    if (filterUser) {
      const metaEmail = String(tx.metadata?.customerEmail || '').trim().toLowerCase();
      const userEmail = String(filterUser.email || '').trim().toLowerCase();
      const matchesUser = tx.userId === filterUser.uid || (userEmail && metaEmail === userEmail);
      if (!matchesUser) continue;
    }

    if (tx.paystackReference) seenRefs.add(tx.paystackReference);
    const owner = usersById.get(tx.userId);
    const renewal = computeRenewalState(tx.expiresAt || null, nowMs);
    const paidAt = resolveTxTargetDate(tx);

    records.push({
      transactionId: tx.transactionId,
      userId: tx.userId,
      customerEmail: owner?.email || String(tx.metadata?.customerEmail || '') || undefined,
      customerName: owner?.fullName || undefined,
      type: tx.type,
      planLabel: tx.planLabel || inferTransactionPlanLabel(tx.type, tx.metadata),
      amountZAR: Number(tx.amountZAR || 0),
      paystackReference: tx.paystackReference,
      status: tx.status,
      paidAt,
      expiresAt: renewal.expiresAt,
      renewable: Boolean(
        tx.renewable ||
          tx.type === 'verified_profile_annual' ||
          tx.type === 'ad_strip'
      ),
      daysRemaining: renewal.daysRemaining,
      renewalStatus: renewal.renewalStatus,
      source: 'ledger',
    });
  }

  for (const pass of cvPasses) {
    if (!pass || !pass.receiptId || seenRefs.has(pass.receiptId)) continue;
    if (filterUser) {
      const passEmail = String(pass.customerEmail || '').trim().toLowerCase();
      const userEmail = String(filterUser.email || '').trim().toLowerCase();
      const matches = pass.userId === filterUser.uid || (userEmail && passEmail === userEmail);
      if (!matches) continue;
    }

    seenRefs.add(pass.receiptId);
    const owner = pass.userId ? usersById.get(pass.userId) : undefined;
    const renewal = computeRenewalState(pass.expiresAt, nowMs);
    const tier = pass.tier || pass.plan;
    const type: TransactionType =
      tier === 'verified_profile'
        ? 'verified_profile_annual'
        : tier === 'clean_docs'
        ? 'cv_clean_docs'
        : 'cv_basic';

    records.push({
      transactionId: `pass-${pass.receiptId}`,
      userId: pass.userId || owner?.uid || pass.customerEmail,
      customerEmail: owner?.email || pass.customerEmail,
      customerName: owner?.fullName || undefined,
      type,
      planLabel: pass.planLabel || inferTransactionPlanLabel(type),
      amountZAR: Number(pass.lastChargeZar ?? pass.paidTotalZar ?? pass.amountZar ?? 0),
      paystackReference: pass.receiptId,
      status: 'success',
      paidAt: pass.paidAt,
      expiresAt: renewal.expiresAt,
      renewable: tier === 'verified_profile',
      daysRemaining: renewal.daysRemaining,
      renewalStatus: renewal.renewalStatus,
      source: 'cv_pass',
    });
  }

  records.sort((a, b) => Date.parse(b.paidAt || '') - Date.parse(a.paidAt || ''));
  return records;
}

function buildRenewalWatchlistFromDocs(params: {
  users: UserDoc[];
  ads: AdvertisementDoc[];
  nowMs?: number;
}): RenewalTraceItem[] {
  const nowMs = params.nowMs ?? Date.now();
  const usersById = new Map<string, UserDoc>();
  for (const u of params.users) {
    if (u?.uid) usersById.set(u.uid, u);
  }

  const items: RenewalTraceItem[] = [];

  for (const user of params.users) {
    if (user.subscriptionTier !== 'verified_annual' || !user.subscriptionExpiresAt) continue;
    const state = computeRenewalState(user.subscriptionExpiresAt, nowMs);
    if (!state.expiresAt || state.daysRemaining === null || !state.renewalStatus) continue;
    items.push({
      id: `user-${user.uid}`,
      kind: 'candidate_annual',
      planTitle: 'Candidate Profile Verification (R19/yr)',
      ownerUid: user.uid,
      ownerName: user.fullName || user.email || 'Candidate',
      ownerEmail: user.email || '',
      priceZar: 19,
      renewable: true,
      status: state.daysRemaining <= 0 ? 'expired' : user.subscriptionStatus,
      paidAt: user.lastPaymentAt || user.subscriptionStartedAt || null,
      startedAt: user.subscriptionStartedAt || null,
      expiresAt: state.expiresAt,
      daysRemaining: state.daysRemaining,
      renewalStatus: state.renewalStatus,
      renewalNeeded: state.renewalNeeded,
      remindersSent: Array.isArray(user.renewalRemindersSent) ? user.renewalRemindersSent : [],
      lastReference: user.lastPaymentReference,
    });
  }

  for (const ad of params.ads) {
    if (!ad.endsAt || ad.status === 'pending_payment' || ad.status === 'queued_replacement') continue;
    const owner = usersById.get(ad.ownerUid);
    const state = computeRenewalState(ad.endsAt, nowMs);
    if (!state.expiresAt || state.daysRemaining === null || !state.renewalStatus) continue;
    items.push({
      id: `ad-${ad.adId}`,
      kind: 'ad_strip',
      planTitle: `Ad Strip · ${ad.companyName} (${ad.placement}, ${ad.durationDays}d)`,
      ownerUid: ad.ownerUid,
      ownerName: owner?.fullName || ad.companyName,
      ownerEmail: owner?.email || '',
      priceZar: ad.priceZar,
      renewable: true,
      status: state.daysRemaining <= 0 ? 'expired' : ad.status,
      paidAt: ad.lastPaidAt || ad.startsAt || null,
      startedAt: ad.startsAt || null,
      expiresAt: state.expiresAt,
      daysRemaining: state.daysRemaining,
      renewalStatus: state.renewalStatus,
      renewalNeeded: state.renewalNeeded,
      remindersSent: Array.isArray(ad.renewalRemindersSent) ? ad.renewalRemindersSent : [],
      lastReference: ad.paystackReference,
    });
  }

  items.sort((a, b) => a.daysRemaining - b.daysRemaining);
  return items;
}

export async function getUserBillingAndRenewals(
  userId: string,
  cvPasses: CvPassSnapshot[] = []
): Promise<{
  transactions: TracedPaymentRecord[];
  plans: RenewalTraceItem[];
  upcomingRenewalsCount: number;
}> {
  const [user, allTxs, userAds] = await Promise.all([
    getDocById<UserDoc>('users', userId),
    listDocs<TransactionDoc>('transactions'),
    listDocs<AdvertisementDoc>('advertisements', (a) => a.ownerUid === userId),
  ]);

  if (!user) {
    throw new Error('User account not found.');
  }

  const usersById = new Map<string, UserDoc>([[user.uid, user]]);
  const transactions = mergeCvPassesIntoTransactions(allTxs, cvPasses, usersById, user);
  const plans = buildRenewalWatchlistFromDocs({
    users: [user],
    ads: userAds,
  });

  return {
    transactions,
    plans,
    upcomingRenewalsCount: plans.filter((p) => p.renewalNeeded).length,
  };
}

export async function getAdminPaymentAndRenewalOverview(cvPasses: CvPassSnapshot[] = []) {
  const [users, ads, txs] = await Promise.all([
    listDocs<UserDoc>('users'),
    listDocs<AdvertisementDoc>('advertisements'),
    listDocs<TransactionDoc>('transactions'),
  ]);

  const usersById = new Map<string, UserDoc>();
  for (const u of users) {
    if (u?.uid) usersById.set(u.uid, u);
  }

  const transactions = mergeCvPassesIntoTransactions(txs, cvPasses, usersById, null);
  const renewalWatchlist = buildRenewalWatchlistFromDocs({ users, ads });

  const successfulTxs = transactions.filter((t) => t.status === 'success');
  const totalRevenueZar = successfulTxs.reduce((sum, t) => sum + (Number(t.amountZAR) || 0), 0);
  const dueWithin30DaysCount = renewalWatchlist.filter((r) => r.daysRemaining > 0 && r.daysRemaining <= 30).length;
  const dueWithin7DaysCount = renewalWatchlist.filter((r) => r.daysRemaining > 0 && r.daysRemaining <= 7).length;
  const expiredCount = renewalWatchlist.filter((r) => r.daysRemaining <= 0).length;
  const remindersSentCount = renewalWatchlist.reduce((sum, r) => sum + r.remindersSent.length, 0);

  return {
    transactions: transactions.slice(0, 250),
    renewalWatchlist,
    paymentSummary: {
      totalRevenueZar,
      totalPaidTransactions: successfulTxs.length,
      totalTrackedSubscriptions: renewalWatchlist.length,
      dueWithin30DaysCount,
      dueWithin7DaysCount,
      expiredCount,
      remindersSentCount,
      lastSweepAt: lastSweepAtIso,
      lastSweepSummary,
    },
  };
}

function selectAnnualPlanMilestone(daysRemaining: number): '30d' | '7d' | '1d' | 'expired' | null {
  if (daysRemaining <= 0 && daysRemaining >= -3) return 'expired';
  if (daysRemaining > 0 && daysRemaining <= 1) return '1d';
  if (daysRemaining > 1 && daysRemaining <= 7) return '7d';
  if (daysRemaining > 7 && daysRemaining <= 30) return '30d';
  return null;
}

function selectAdMilestone(daysRemaining: number, durationDays: number): '7d' | '3d' | '1d' | 'expired' | null {
  if (daysRemaining <= 0 && daysRemaining >= -2) return 'expired';
  if (daysRemaining > 0 && daysRemaining <= 1) return '1d';
  if (daysRemaining > 1 && daysRemaining <= 3 && durationDays >= 7) return '3d';
  if (daysRemaining > 3 && daysRemaining <= 7 && durationDays >= 14) return '7d';
  return null;
}

async function sendPlanRenewalReminderEmail(params: {
  toEmail: string;
  recipientName?: string;
  planName: string;
  amountZar: number;
  isOnceOff?: boolean;
  paidAt?: string | null;
  expiresAt: string;
  daysRemaining: number;
  milestone: string;
  actionHint: string;
  relatedCollection: string;
  relatedId: string;
  appOrigin?: string;
}): Promise<boolean> {
  const cleanEmail = String(params.toEmail || '').trim().toLowerCase();
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(cleanEmail)) {
    return false;
  }

  const origin = sanitizeSafeOrigin(params.appOrigin);
  const greeting = params.recipientName?.trim() ? `Hi ${escapeHtml(params.recipientName.trim())},` : 'Hi,';
  const isExpired = params.daysRemaining <= 0;
  const urgencyLabel = isExpired
    ? 'Plan Expired — Action Needed'
    : params.daysRemaining <= 1
    ? 'Final Renewal Reminder (Expires Within 24 Hours)'
    : params.daysRemaining <= 7
    ? `Renewal Due Soon (${params.daysRemaining} Days Remaining)`
    : `Upcoming Renewal Notice (${params.daysRemaining} Days Remaining)`;

  const subject = isExpired
    ? `spana: Your ${params.planName} has expired — renew to keep access`
    : `spana Renewal Reminder: ${params.planName} expires in ${params.daysRemaining} day${
        params.daysRemaining === 1 ? '' : 's'
      }`;

  const paidDateStr = formatZaDate(params.paidAt);
  const expiryDateStr = formatZaDate(params.expiresAt);
  const renewalTypeLine = params.isOnceOff
    ? `R${params.amountZar} once-off 1-year plan (expires automatically unless re-activated or upgraded)`
    : `R${params.amountZar} renewable plan`;

  const html = `<!DOCTYPE html>
<html>
  <body style="margin:0;padding:16px;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
    <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
      <div style="background:${isExpired ? '#b91c1c' : '#059669'};color:#ffffff;padding:16px 20px;">
        <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.08em;font-weight:700;opacity:0.9;">Spana Billing &amp; Renewal Trace</div>
        <div style="font-size:17px;font-weight:800;margin-top:4px;">${escapeHtml(urgencyLabel)}</div>
      </div>
      <div style="padding:20px;font-size:13.5px;color:#334155;line-height:1.6;">
        <p style="margin-top:0;">${greeting}</p>
        <p>
          This is an automated renewal notice for your <strong>${escapeHtml(params.planName)}</strong> on Spana.
        </p>
        <table width="100%" cellpadding="0" cellspacing="0" style="margin:14px 0;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:12.5px;">
          <tr>
            <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;color:#64748b;width:44%;">Plan</td>
            <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;font-weight:700;color:#0f172a;">${escapeHtml(params.planName)} (${escapeHtml(renewalTypeLine)})</td>
          </tr>
          <tr>
            <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;color:#64748b;">Last Payment Date</td>
            <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;font-weight:700;color:#0f172a;">${escapeHtml(paidDateStr)}</td>
          </tr>
          <tr>
            <td style="padding:10px 14px;color:#64748b;">Renewal / Expiry Date</td>
            <td style="padding:10px 14px;font-weight:800;color:${isExpired ? '#b91c1c' : '#059669'};">${escapeHtml(expiryDateStr)}${
              isExpired
                ? ' (Expired)'
                : ` (${params.daysRemaining} day${params.daysRemaining === 1 ? '' : 's'} left)`
            }</td>
          </tr>
        </table>
        <p>${escapeHtml(params.actionHint)}</p>
        ${
          origin
            ? `<div style="margin-top:16px;"><a href="${escapeHtml(origin)}" style="display:inline-block;padding:10px 18px;background:#059669;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:700;font-size:13px;">Open Spana to Renew &rarr;</a></div>`
            : ''
        }
        <p style="margin-top:18px;font-size:11px;color:#64748b;">
          Spana by Phalabo Business Solutions (Pty) Ltd · Need billing help? Reply to spana@phalabo.co.za or call 071 557 4456.
        </p>
      </div>
    </div>
  </body>
</html>`.trim();

  const text = [
    `Spana Renewal Notice — ${urgencyLabel}`,
    '',
    `Plan: ${params.planName} (${renewalTypeLine})`,
    `Last Payment Date: ${paidDateStr}`,
    `Renewal / Expiry Date: ${expiryDateStr}`,
    '',
    params.actionHint,
    origin ? `Renew at: ${origin}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const log = await dispatchTransactionalEmail({
    to: cleanEmail,
    template: 'plan_renewal_reminder',
    subject,
    html,
    text,
    relatedCollection: params.relatedCollection,
    relatedId: `${params.relatedId}:${params.milestone}`,
  });

  return log.status !== 'failed';
}

export async function runRenewalReminderSweep(options?: {
  appOrigin?: string;
}): Promise<{
  checkedCount: number;
  remindersDispatched: number;
  expiredUpdated: number;
  skippedNoEmail: number;
  errors: number;
  emailTransportConfigured: boolean;
}> {
  await promoteExpiredAndQueuedReplacementAds().catch(() => 0);

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const [users, ads] = await Promise.all([
    listDocs<UserDoc>('users'),
    listDocs<AdvertisementDoc>('advertisements'),
  ]);

  const usersById = new Map<string, UserDoc>();
  for (const u of users) {
    if (u?.uid) usersById.set(u.uid, u);
  }

  let checkedCount = 0;
  let remindersDispatched = 0;
  let expiredUpdated = 0;
  let skippedNoEmail = 0;
  let errors = 0;

  // 1. Candidate R19/yr Plans
  for (const user of users) {
    if (user.subscriptionTier !== 'verified_annual' || !user.subscriptionExpiresAt) continue;
    checkedCount += 1;
    const state = computeRenewalState(user.subscriptionExpiresAt, nowMs);
    if (!state.expiresAt || state.daysRemaining === null) continue;

    if (state.daysRemaining <= 0 && user.subscriptionStatus === 'active') {
      await updateDocRecord<UserDoc>('users', user.uid, {
        subscriptionStatus: 'expired',
        verifiedProfileActive: false,
        updatedAt: nowIso,
      }).catch(() => null);
      expiredUpdated += 1;
    }

    const milestone = selectAnnualPlanMilestone(state.daysRemaining);
    if (!milestone) continue;
    const cycleKey = `${state.expiresAt.slice(0, 10)}:${milestone}`;
    const sentList = Array.isArray(user.renewalRemindersSent) ? user.renewalRemindersSent : [];
    if (sentList.includes(cycleKey)) continue;

    if (!user.email) {
      skippedNoEmail += 1;
      continue;
    }

    try {
      const ok = await sendPlanRenewalReminderEmail({
        toEmail: user.email,
        recipientName: user.fullName,
        planName: 'Candidate Profile Verification (R19/yr)',
        amountZar: 19,
        isOnceOff: false,
        paidAt: user.lastPaymentAt || user.subscriptionStartedAt,
        expiresAt: state.expiresAt,
        daysRemaining: state.daysRemaining,
        milestone,
        actionHint:
          'Sign in to Spana and click Settings or Download PDF to renew your R19/year Candidate Profile for uninterrupted unlimited watermark-free PDF downloads and verified certificates.',
        relatedCollection: 'users',
        relatedId: user.uid,
        appOrigin: options?.appOrigin,
      });
      if (ok) {
        remindersDispatched += 1;
        await updateDocRecord<UserDoc>('users', user.uid, {
          renewalRemindersSent: [...sentList, cycleKey].slice(-20),
          updatedAt: nowIso,
        });
      }
    } catch {
      errors += 1;
    }
  }

  // 2. Rectangular Ad Strips
  for (const ad of ads) {
    if (!ad.endsAt || ad.status === 'pending_payment' || ad.status === 'queued_replacement' || ad.status === 'paused') continue;
    checkedCount += 1;
    const state = computeRenewalState(ad.endsAt, nowMs);
    if (!state.expiresAt || state.daysRemaining === null) continue;

    if (state.daysRemaining <= 0 && ad.status === 'active') {
      await updateDocRecord<AdvertisementDoc>('advertisements', ad.adId, {
        status: 'expired',
        updatedAt: nowIso,
      }).catch(() => null);
      expiredUpdated += 1;
    }

    const milestone = selectAdMilestone(state.daysRemaining, ad.durationDays || 7);
    if (!milestone) continue;
    const cycleKey = `${state.expiresAt.slice(0, 10)}:${milestone}`;
    const sentList = Array.isArray(ad.renewalRemindersSent) ? ad.renewalRemindersSent : [];
    if (sentList.includes(cycleKey)) continue;

    const owner = usersById.get(ad.ownerUid);
    const targetEmail = owner?.email || '';
    if (!targetEmail) {
      skippedNoEmail += 1;
      continue;
    }

    try {
      const ok = await sendPlanRenewalReminderEmail({
        toEmail: targetEmail,
        recipientName: owner?.fullName || ad.companyName,
        planName: `Ad Strip (${ad.placement} · ${ad.durationDays}d) — ${ad.companyName}`,
        amountZar: ad.priceZar,
        isOnceOff: false,
        paidAt: ad.lastPaidAt || ad.startsAt,
        expiresAt: state.expiresAt,
        daysRemaining: state.daysRemaining,
        milestone,
        actionHint: `Your ad strip has generated ${
          ad.impressions || 0
        } impression(s). Select any "Advertise Here" strip in Explore or Apply to book your next placement period.`,
        relatedCollection: 'advertisements',
        relatedId: ad.adId,
        appOrigin: options?.appOrigin,
      });
      if (ok) {
        remindersDispatched += 1;
        await updateDocRecord<AdvertisementDoc>('advertisements', ad.adId, {
          renewalRemindersSent: [...sentList, cycleKey].slice(-20),
          updatedAt: nowIso,
        });
      }
    } catch {
      errors += 1;
    }
  }

  lastSweepAtIso = nowIso;
  lastSweepSummary = {
    checkedCount,
    remindersDispatched,
    expiredUpdated,
    skippedNoEmail,
    errors,
  };

  return {
    ...lastSweepSummary,
    emailTransportConfigured: isEmailTransportConfigured(),
  };
}

let schedulerStarted = false;

export function startRenewalReminderScheduler(options?: { appOrigin?: string }): void {
  if (schedulerStarted) return;
  schedulerStarted = true;

  const runSafe = () => {
    void runRenewalReminderSweep({ appOrigin: options?.appOrigin }).catch((err) => {
      console.warn('[RenewalScheduler] Sweep warning:', (err as Error)?.message || err);
    });
  };

  setTimeout(runSafe, 20_000);
  setInterval(runSafe, SCHEDULER_POLL_MS);
}
