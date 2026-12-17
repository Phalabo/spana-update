import crypto from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { onDocumentCreated, onDocumentUpdated } from 'firebase-functions/v2/firestore';
import { onRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { GoogleGenAI, Type } from '@google/genai';
import nodemailer from 'nodemailer';

initializeApp();

const DATABASE_ID =
  process.env.FIRESTORE_DATABASE_ID ||
  'ai-studio-spanaphalabo-cd22598c-1312-4d8e-af67-bcc6733a4561';
const REGION = 'africa-south1';
const db = getFirestore(DATABASE_ID);

function getAiClient(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

async function sendTransactionalEmail(to: string, subject: string, html: string): Promise<void> {
  if (!to || !process.env.SMTP_HOST) {
    console.info(`[Email:DryRun] To=${to} Subject="${subject}"`);
    return;
  }
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: Number(process.env.SMTP_PORT || 587) === 465,
    auth: process.env.SMTP_USER
      ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
      : undefined,
  });
  await transporter.sendMail({
    from: process.env.SMTP_FROM || 'Spana by Phalabo <noreply@spana.co.za>',
    to,
    subject,
    html,
  });
}

function signSmileIdPayload(): { signature: string; timestamp: string } {
  const timestamp = new Date().toISOString();
  const partnerId = process.env.SMILE_ID_PARTNER_ID || '';
  const apiKey = process.env.SMILE_ID_API_KEY || '';
  const signature = crypto
    .createHmac('sha256', apiKey)
    .update(`${timestamp}${partnerId}sid_request`)
    .digest('base64');
  return { signature, timestamp };
}

// ============================================================================
// 1. FIRESTORE ON-CREATE TRIGGERS
// ============================================================================

export const onUserCreated = onDocumentCreated(
  { document: 'users/{uid}', database: DATABASE_ID, region: REGION },
  async (event) => {
    const user = event.data?.data();
    if (!user) return;
    if (user.verificationStatus === 'unverified' && user.reviewFlag) {
      const adminEmail = process.env.ADMIN_ALERT_EMAIL || 'compliance@spana.co.za';
      await sendTransactionalEmail(
        adminEmail,
        `[Spana Admin Flag] New unverified ${user.role} profile (${event.params.uid})`,
        `<p>User <strong>${event.params.uid}</strong> created in unverified state.</p><p>Reason: ${user.flagReason || 'Pending verification'}</p>`
      );
    }
  }
);

export const onCompanyCreated = onDocumentCreated(
  { document: 'companies/{companyId}', database: DATABASE_ID, region: REGION },
  async (event) => {
    const company = event.data?.data();
    if (!company || company.cipcStatus !== 'pending') return;

    const cipcUrl = process.env.CIPC_API_URL;
    const cipcKey = process.env.CIPC_API_KEY;
    if (!cipcUrl || !cipcKey) return;

    await fetch(cipcUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cipcKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        companyId: event.params.companyId,
        ownerUid: company.ownerUid,
        registrationNumber: company.registrationNumber,
      }),
    });
  }
);

export const onApplicationCreated = onDocumentCreated(
  { document: 'applications/{applicationId}', database: DATABASE_ID, region: REGION },
  async (event) => {
    const appData = event.data?.data();
    if (!appData || (appData.aiMatchScore && appData.aiMatchScore > 0)) return;

    const jobSnap = await db.collection('jobs').doc(appData.jobId).get();
    if (!jobSnap.exists) return;
    const job = jobSnap.data()!;

    const response = await getAiClient().models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `JOB: ${job.title}\nREQUIRED SKILLS: ${JSON.stringify(job.requiredSkills)}\nDESCRIPTION:\n${job.description}\n\nCANDIDATE:\n${JSON.stringify(appData.resumeParsedData)}`,
      config: {
        systemInstruction:
          'You are an objective South African ATS Candidate Evaluator for Spana by Phalabo. Return a normalized 0-100 aiMatchScore and concise 2-4 sentence aiMatchReasoning.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            aiMatchScore: { type: Type.INTEGER },
            aiMatchReasoning: { type: Type.STRING },
          },
          required: ['aiMatchScore', 'aiMatchReasoning'],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim());
    await event.data!.ref.update({
      aiMatchScore: Math.max(0, Math.min(100, Math.round(Number(parsed.aiMatchScore || 0)))),
      aiMatchReasoning: String(parsed.aiMatchReasoning || '').slice(0, 2000),
    });
  }
);

// ============================================================================
// 2. FIRESTORE ON-UPDATE TRIGGERS
// ============================================================================

export const onTransactionUpdated = onDocumentUpdated(
  { document: 'transactions/{transactionId}', database: DATABASE_ID, region: REGION },
  async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!before || !after) return;

    // Trigger Smile ID Tier 1 DHA ID lookup once R24 candidate payment succeeds
    if (
      before.status !== 'success' &&
      after.status === 'success' &&
      after.type === 'candidate_verification'
    ) {
      const userSnap = await db.collection('users').doc(after.userId).get();
      const user = userSnap.data();
      if (!user?.idNumber || !process.env.SMILE_ID_PARTNER_ID) return;

      const { signature, timestamp } = signSmileIdPayload();
      await fetch(`${process.env.SMILE_ID_BASE_URL || 'https://testapi.smileidentity.com/v1'}/id_verification`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          partner_id: process.env.SMILE_ID_PARTNER_ID,
          timestamp,
          signature,
          country: 'ZA',
          id_type: 'NATIONAL_ID',
          id_number: user.idNumber,
          partner_params: { user_id: user.uid, job_id: `tier1-${Date.now()}`, job_type: 5 },
        }),
      });
    }
  }
);

export const onUserUpdated = onDocumentUpdated(
  { document: 'users/{uid}', database: DATABASE_ID, region: REGION },
  async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!before || !after || before.verificationStatus === after.verificationStatus) return;

    if (after.verificationStatus === 'flagged') {
      await sendTransactionalEmail(
        process.env.ADMIN_ALERT_EMAIL || 'compliance@spana.co.za',
        `[Spana Admin Flag] User ${event.params.uid} flagged`,
        `<p>Discrepancy detected during verification: ${after.flagReason || 'Manual review required'}</p>`
      );
    } else if (
      (after.verificationStatus === 'basic_verified' ||
        after.verificationStatus === 'biometric_verified') &&
      after.email
    ) {
      await sendTransactionalEmail(
        after.email,
        'Spana by Phalabo: Identity Verification Confirmed',
        `<p>Your profile has reached <strong>${after.verificationStatus}</strong> status.</p>`
      );
    }
  }
);

export const onApplicationUpdated = onDocumentUpdated(
  { document: 'applications/{applicationId}', database: DATABASE_ID, region: REGION },
  async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!before || !after) return;

    if (before.status !== 'shortlisted' && after.status === 'shortlisted') {
      const [candidateSnap, jobSnap] = await Promise.all([
        db.collection('users').doc(after.candidateId).get(),
        db.collection('jobs').doc(after.jobId).get(),
      ]);
      const candidateEmail = candidateSnap.data()?.email;
      const jobTitle = jobSnap.data()?.title || 'Open Role';
      if (candidateEmail) {
        await sendTransactionalEmail(
          candidateEmail,
          `Shortlisted for ${jobTitle} on Spana by Phalabo`,
          `<p>Congratulations — you have been shortlisted for <strong>${jobTitle}</strong>. Complete your biometric liveness link if prompted.</p>`
        );
      }
    }
  }
);

// ============================================================================
// 3. DEDICATED PAYSTACK WEBHOOK FUNCTION
// ============================================================================

export const paystackWebhook = onRequest({ region }, async (req, res) => {
  const secret = process.env.PAYSTACK_SECRET_KEY || '';
  const signature = String(req.headers['x-paystack-signature'] || '');
  const expected = crypto
    .createHmac('sha512', secret)
    .update(req.rawBody)
    .digest('hex');

  const a = Buffer.from(signature, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (!signature || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    res.status(401).send('Invalid signature');
    return;
  }

  const event = req.body;
  if (event?.event === 'charge.success') {
    const reference = String(event?.data?.reference || '');
    const txQuery = await db
      .collection('transactions')
      .where('paystackReference', '==', reference)
      .limit(1)
      .get();

    if (!txQuery.empty) {
      const txDoc = txQuery.docs[0];
      const tx = txDoc.data();
      if (tx.status !== 'success') {
        await db.runTransaction(async (t) => {
          const userRef = db.collection('users').doc(tx.userId);
          if (tx.type === 'credit_topup') {
            t.update(userRef, { creditBalance: FieldValue.increment(tx.amountZAR) });
          } else if (tx.type === 'subscription') {
            const tier = String(tx.metadata?.subscriptionTier || 'starter');
            const quota = tier === 'enterprise' ? 150 : tier === 'growth' ? 40 : 10;
            t.update(userRef, {
              subscriptionTier: tier,
              subscriptionStatus: 'active',
              subscriptionQuota: FieldValue.increment(quota),
            });
          }
          t.update(txDoc.ref, { status: 'success' });
        });
      }
    }
  }

  res.status(200).json({ received: true });
});

// ============================================================================
// 4. SCHEDULED & TRIGGERABLE SAQA/NQF QUALIFICATION SCRAPER DISPATCH
// ============================================================================

async function dispatchQualificationReferenceSync(sourceUrls?: string[]): Promise<Record<string, unknown>> {
  const origin = (process.env.SPANA_API_ORIGIN || '').replace(/\/+$/, '');
  const secret = process.env.CLOUD_SCHEDULER_SECRET || process.env.CRON_SECRET || '';
  if (!origin) {
    const runId = `qrun-fn-${Date.now()}`;
    const now = new Date().toISOString();
    await db.collection('qualification_scrape_runs').doc(runId).set({
      runId,
      startedAt: now,
      completedAt: now,
      sourceLinksProcessed: 0,
      recordsAdded: 0,
      recordsUpdated: 0,
      recordsDeactivated: 0,
      errors: ['SPANA_API_ORIGIN not configured on Cloud Function runtime'],
      status: 'failed',
      triggeredBy: 'cloud_scheduler',
      updatedAt: now,
    });
    return { runId, status: 'failed', reason: 'SPANA_API_ORIGIN missing' };
  }

  const resp = await fetch(`${origin}/api/admin/qualifications/scrape`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(secret ? { 'x-cloudscheduler-secret': secret } : {}),
    },
    body: JSON.stringify({ ...(sourceUrls ? { sourceUrls } : {}) }),
  });
  return (await resp.json().catch(() => ({ ok: resp.ok, status: resp.status }))) as Record<string, unknown>;
}

export const scheduledQualificationScrape = onSchedule(
  {
    schedule: 'every sunday 02:00',
    timeZone: 'Africa/Johannesburg',
    region: REGION,
  },
  async () => {
    await dispatchQualificationReferenceSync();
  }
);

export const triggerQualificationScrape = onRequest({ region }, async (req, res) => {
  const secret = process.env.CLOUD_SCHEDULER_SECRET || process.env.CRON_SECRET || '';
  const provided = String(req.headers['x-cloudscheduler-secret'] || '').trim();
  if (secret && provided !== secret) {
    res.status(401).json({ error: 'Unauthorized scheduler trigger' });
    return;
  }
  const sourceUrls = Array.isArray(req.body?.sourceUrls) ? req.body.sourceUrls.map(String) : undefined;
  const result = await dispatchQualificationReferenceSync(sourceUrls);
  res.status(200).json(result);
});
