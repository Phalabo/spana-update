import crypto from 'node:crypto';
import {
  findOneDoc,
  getDocById,
  runAtomicUserUpdate,
  setDocRecord,
  updateDocRecord,
} from '../db/firestoreStore.ts';
import { TransactionDoc, TransactionType, UserDoc } from '../types/ats.ts';

export const VERIFIED_PROFILE_ANNUAL_FEE_ZAR = 19;
const ANNUAL_MS = 365 * 24 * 60 * 60 * 1000;

const DEFAULT_PAYSTACK_TEST_SECRET = 'sk_test_6da9814de685b2b9994e9cfca23cc63aff923688';
const DEFAULT_PAYSTACK_TEST_PUBLIC = 'pk_test_a8d976040ddca327d85430105df4c319ccf599e4';

export function normalizePaystackKey(raw?: string): string {
  if (!raw) return '';
  let key = raw.trim();
  if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
    key = key.slice(1, -1).trim();
  }
  if (key.toLowerCase().startsWith('bearer ')) {
    key = key.slice(7).trim();
  }
  return key;
}

export function getPaystackSecret(): string {
  return (
    normalizePaystackKey(process.env.PAYSTACK_LIVE_SECRET_KEY) ||
    normalizePaystackKey(process.env.PAYSTACK_SECRET_KEY) ||
    DEFAULT_PAYSTACK_TEST_SECRET
  );
}

export function getPaystackPublicKey(): string {
  const configured =
    normalizePaystackKey(process.env.PAYSTACK_LIVE_PUBLIC_KEY) ||
    normalizePaystackKey(process.env.PAYSTACK_PUBLIC_KEY) ||
    normalizePaystackKey(process.env.VITE_PAYSTACK_PUBLIC_KEY);
  if (configured) return configured;
  return getPaystackSecret().startsWith('sk_live_') ? '' : DEFAULT_PAYSTACK_TEST_PUBLIC;
}

export function getPaystackWebhookSecret(): string {
  return normalizePaystackKey(process.env.PAYSTACK_WEBHOOK_SECRET);
}

export function getPaystackKeyMode(): 'live' | 'test' | 'invalid_secret_prefix' {
  const secretKey = getPaystackSecret();
  if (secretKey.startsWith('sk_live_')) return 'live';
  if (secretKey.startsWith('sk_test_')) return 'test';
  return 'invalid_secret_prefix';
}

export function verifyPaystackWebhookSignature(rawBody: Buffer | string, signature?: string): boolean {
  if (!signature) return false;
  const sigBuf = Buffer.from(signature.trim(), 'utf8');
  const candidateKeys = Array.from(new Set([getPaystackSecret(), getPaystackWebhookSecret()].filter(Boolean)));
  return candidateKeys.some((key) => {
    const expected = crypto
      .createHmac('sha512', key)
      .update(rawBody)
      .digest('hex');
    const expectedBuf = Buffer.from(expected, 'utf8');
    return sigBuf.length === expectedBuf.length && crypto.timingSafeEqual(sigBuf, expectedBuf);
  });
}

export async function initializeCandidateProfilePayment(params: {
  user: UserDoc;
  type: TransactionType;
  callbackUrl?: string;
}): Promise<{
  transaction: TransactionDoc;
  authorizationUrl: string;
  accessCode?: string;
}> {
  if (params.user.role !== 'candidate' && params.user.role !== 'admin') {
    throw new Error('Only candidate accounts can activate the R19 Annual Profile.');
  }

  const finalAmountZar = VERIFIED_PROFILE_ANNUAL_FEE_ZAR;
  const secretKey = getPaystackSecret();
  if (!secretKey.startsWith('sk_live_') && !secretKey.startsWith('sk_test_')) {
    throw new Error(
      'Paystack secret key configuration error: PAYSTACK_SECRET_KEY must start with sk_live_ or sk_test_.'
    );
  }

  const reference = `SPANA-VP-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const transactionId = `tx-${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const now = new Date().toISOString();

  const txDoc: TransactionDoc = {
    transactionId,
    userId: params.user.uid,
    amountZAR: finalAmountZar,
    type: params.type || 'verified_profile_annual',
    paystackReference: reference,
    status: 'pending',
    metadata: { subscriptionTier: 'verified_annual', subscriptionInterval: 'annual' },
    timestamp: now,
  };
  await setDocRecord('transactions', transactionId, txDoc);

  const email = params.user.email || `${params.user.uid}@candidates.spana.co.za`;
  const psRes = await fetch('https://api.paystack.co/transaction/initialize', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/json',
    },
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify({
      email,
      amount: Math.round(finalAmountZar * 100),
      currency: 'ZAR',
      reference,
      callback_url: params.callbackUrl,
      metadata: {
        transactionId,
        userId: params.user.uid,
        type: 'verified_profile_annual',
        subscriptionTier: 'verified_annual',
        subscriptionInterval: 'annual',
        amountZAR: finalAmountZar,
      },
    }),
  });

  const psData: any = await psRes.json().catch(() => ({}));
  if (!psRes.ok || !psData?.status || !psData?.data?.authorization_url) {
    const psMsg = String(psData?.message || 'Paystack transaction initialization failed.');
    if (psMsg.toLowerCase().includes('invalid key')) {
      throw new Error(
        'Paystack rejected PAYSTACK_SECRET_KEY (Invalid key). Verify your Secret Key in Secrets.'
      );
    }
    throw new Error(psMsg);
  }

  return {
    transaction: txDoc,
    authorizationUrl: psData.data.authorization_url,
    accessCode: psData.data.access_code,
  };
}

export async function activateVerifiedAnnualProfileForUser(
  userId: string,
  paymentMeta?: { paidAt?: string; amountZar?: number; paystackReference?: string }
): Promise<UserDoc | null> {
  const nowMs = Date.now();
  const nowIso = paymentMeta?.paidAt || new Date(nowMs).toISOString();
  const expiresAtIso = new Date(nowMs + ANNUAL_MS).toISOString();

  await runAtomicUserUpdate<UserDoc>(userId, (rawUser) => {
    const user = rawUser as UserDoc;
    const currentExpiryMs = user.subscriptionExpiresAt ? new Date(user.subscriptionExpiresAt).getTime() : 0;
    const baseMs = currentExpiryMs > nowMs ? currentExpiryMs : nowMs;
    const nextExpiry = new Date(baseMs + ANNUAL_MS).toISOString();
    const resolvedExpiry =
      user.subscriptionStatus === 'active' && currentExpiryMs > nowMs ? nextExpiry : expiresAtIso;
    const nextDoc: UserDoc = {
      ...user,
      subscriptionTier: 'verified_annual',
      subscriptionInterval: 'annual',
      subscriptionStatus: 'active',
      subscriptionStartedAt: user.subscriptionStartedAt || nowIso,
      subscriptionExpiresAt: resolvedExpiry,
      lastPaymentAt: nowIso,
      ...(paymentMeta?.amountZar !== undefined ? { lastPaymentAmountZar: paymentMeta.amountZar } : {}),
      ...(paymentMeta?.paystackReference ? { lastPaymentReference: paymentMeta.paystackReference } : {}),
      renewalRemindersSent: [],
      verifiedProfileActive: true,
      reviewFlag: false,
      flagReason: '',
      updatedAt: nowIso,
    };
    return {
      next: nextDoc,
      result: nextDoc,
    };
  });

  return getDocById<UserDoc>('users', userId);
}

export async function processPaystackAtsWebhookEvent(event: Record<string, any>): Promise<{
  handled: boolean;
  transactionId?: string;
  action?: string;
}> {
  const eventType = String(event?.event || '');
  const data = event?.data || {};
  const reference = String(data?.reference || data?.transaction?.reference || '');

  if (
    eventType === 'charge.success' ||
    eventType === 'invoice.payment_success' ||
    eventType === 'subscription.create'
  ) {
    if (!reference) {
      const custEmail = String(data?.customer?.email || '').trim().toLowerCase();
      if (custEmail && eventType === 'subscription.create') {
        const user = await findOneDoc<UserDoc>('users', 'email', custEmail);
        if (user) {
          await activateVerifiedAnnualProfileForUser(user.uid, {
            paidAt: new Date().toISOString(),
            amountZar: VERIFIED_PROFILE_ANNUAL_FEE_ZAR,
          });
          return { handled: true, action: 'annual_profile_activated' };
        }
      }
      return { handled: false };
    }

    const existingTx = await findOneDoc<TransactionDoc>('transactions', 'paystackReference', reference);
    if (!existingTx) {
      return { handled: false };
    }

    if (existingTx.status === 'success') {
      return { handled: true, transactionId: existingTx.transactionId, action: 'already_processed' };
    }

    const paidZar = Number(data?.amount || 0) / 100;
    if (paidZar < existingTx.amountZAR) {
      await updateDocRecord<TransactionDoc>('transactions', existingTx.transactionId, {
        status: 'failed',
      });
      return { handled: true, transactionId: existingTx.transactionId, action: 'amount_mismatch' };
    }

    const settledAtIso =
      (typeof data?.paid_at === 'string' && !Number.isNaN(Date.parse(data.paid_at))
        ? new Date(data.paid_at).toISOString()
        : undefined) || new Date().toISOString();

    if (existingTx.type === 'ad_strip' || existingTx.type === 'ad_strip_bid') {
      const { settleMarketplaceTransaction } = await import('./companyAndAdService.ts');
      const settled = await settleMarketplaceTransaction(existingTx, settledAtIso);
      await updateDocRecord<TransactionDoc>('transactions', existingTx.transactionId, {
        status: 'success',
        paidAt: settledAtIso,
        ...(settled.expiresAt ? { expiresAt: settled.expiresAt } : {}),
        ...(settled.renewable !== undefined ? { renewable: settled.renewable } : {}),
        ...(settled.planLabel ? { planLabel: settled.planLabel } : {}),
      });
      return {
        handled: true,
        transactionId: existingTx.transactionId,
        action: settled.action,
      };
    }

    const updatedUser = await activateVerifiedAnnualProfileForUser(existingTx.userId, {
      paidAt: settledAtIso,
      amountZar: existingTx.amountZAR,
      paystackReference: existingTx.paystackReference,
    });
    await updateDocRecord<TransactionDoc>('transactions', existingTx.transactionId, {
      status: 'success',
      paidAt: settledAtIso,
      expiresAt: updatedUser?.subscriptionExpiresAt,
      renewable: true,
      planLabel: 'Candidate Profile (R19/yr)',
    });

    return {
      handled: true,
      transactionId: existingTx.transactionId,
      action: 'annual_profile_settled',
    };
  }

  if (eventType === 'subscription.disable' || eventType === 'invoice.payment_failed') {
    const custEmail = String(data?.customer?.email || '').trim().toLowerCase();
    if (custEmail) {
      const user = await findOneDoc<UserDoc>('users', 'email', custEmail);
      if (user) {
        await updateDocRecord<UserDoc>('users', user.uid, {
          subscriptionStatus: eventType === 'subscription.disable' ? 'cancelled' : 'past_due',
          verifiedProfileActive: false,
        });
        return { handled: true, action: eventType };
      }
    }
  }

  return { handled: false };
}

export async function getUserWalletSummary(uid: string) {
  const user = await getDocById<UserDoc>('users', uid);
  if (!user) throw new Error('User not found.');
  const notExpired = !user.subscriptionExpiresAt || new Date(user.subscriptionExpiresAt).getTime() > Date.now();
  const verifiedProfileActive =
    Boolean(user.verifiedProfileActive || (user.subscriptionTier === 'verified_annual' && user.subscriptionStatus === 'active')) &&
    notExpired;

  return {
    uid: user.uid,
    role: user.role,
    creditBalance: user.creditBalance,
    subscriptionTier: user.subscriptionTier,
    subscriptionInterval: user.subscriptionInterval || 'annual',
    subscriptionStatus: verifiedProfileActive ? 'active' : user.subscriptionStatus,
    subscriptionStartedAt: user.subscriptionStartedAt || null,
    subscriptionExpiresAt: user.subscriptionExpiresAt || null,
    lastPaymentAt: user.lastPaymentAt || null,
    verifiedProfileActive,
    unlimitedDownloads: verifiedProfileActive,
    verificationStatus: user.verificationStatus,
    certificateCount: Array.isArray(user.certificates) ? user.certificates.length : 0,
  };
}

export async function verifyAtsPaystackReference(reference: string, expectedUserId: string) {
  const cleanRef = String(reference || '').trim();
  if (!cleanRef) throw new Error('Payment reference is required.');

  const existingTx = await findOneDoc<TransactionDoc>('transactions', 'paystackReference', cleanRef);
  if (!existingTx) {
    throw new Error('Transaction reference not found.');
  }
  if (existingTx.userId !== expectedUserId) {
    throw new Error('Forbidden: transaction does not belong to this account.');
  }

  let settledAction: string | undefined;
  if (existingTx.status !== 'success') {
    const psRes = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(cleanRef)}`,
      {
        headers: {
          Authorization: `Bearer ${getPaystackSecret()}`,
        },
        signal: AbortSignal.timeout(15000),
      }
    );
    const psData: any = await psRes.json().catch(() => ({}));
    if (psRes.ok && psData?.status && psData?.data?.status === 'success') {
      const processed = await processPaystackAtsWebhookEvent({
        event: 'charge.success',
        data: psData.data,
      });
      settledAction = processed.action;
    }
  }

  const latestTx = await getDocById<TransactionDoc>('transactions', existingTx.transactionId);
  const wallet = await getUserWalletSummary(expectedUserId);
  return {
    paid: latestTx?.status === 'success',
    status: latestTx?.status || existingTx.status,
    action: settledAction,
    transaction: latestTx || existingTx,
    wallet,
  };
}
