import express from 'express';
import {
  authenticateJwt,
  AuthenticatedRequest,
  clearAuthSessionCookie,
  loginOrCreateFirebaseCandidate,
  requireRole,
  resolveUserFromRequest,
  sanitizePublicUser,
  setAuthSessionCookie,
} from '../auth/nativeAuth.ts';
import {
  deleteDocRecord,
  getDocById,
  listDocs,
  setDocRecord,
  updateDocRecord,
} from '../db/firestoreStore.ts';
import { AtsApplicationDoc, AtsJobDoc, CertificateCategory, UserDoc } from '../types/ats.ts';
import { scheduleBackgroundExploreLlmDeductions } from '../services/exploreTitleLlmService.ts';
import {
  getUserWalletSummary,
  initializeCandidateProfilePayment,
  processPaystackAtsWebhookEvent,
  verifyAtsPaystackReference,
  verifyPaystackWebhookSignature,
} from '../services/paystackService.ts';
import {
  isVerifiedAnnualSubscriptionActive,
  verifyAndSaveCandidateCertificate,
} from '../services/verificationService.ts';
import { parseResumeDocument } from '../services/atsAiService.ts';
import {
  createJobMatchUnsubscribeToken,
  getVacancyDedupeKeys,
  isEligibleForMatchEmail,
  sendMatchedJobsEmail,
  verifyJobMatchUnsubscribeToken,
  type MatchedJobEmailItem,
} from '../services/matchedJobsEmailService.ts';
import { resolveCanonicalAppOrigin } from '../services/appOriginService.ts';
import {
  getFrequencyLabel,
  getNotificationThrottleState,
  normalizeJobMatchFrequency,
} from '../services/offlineJobMatchScheduler.ts';
import { isVacancyClosedOrExpired } from '../services/saPortalScraperService.ts';

export const atsRouter = express.Router();

// ============================================================================
// 1. FIREBASE AUTHENTICATION ENDPOINTS
// ============================================================================

atsRouter.post('/v1/auth/firebase', async (req, res) => {
  try {
    const { idToken, fullName } = req.body || {};
    const { user, token } = await loginOrCreateFirebaseCandidate({
      idToken,
      fullName,
    });
    setAuthSessionCookie(res, token);
    return res.json({ token, user: sanitizePublicUser(user) });
  } catch (err) {
    return res.status(401).json({ error: (err as Error).message });
  }
});

atsRouter.post('/v1/auth/logout', (_req, res) => {
  clearAuthSessionCookie(res);
  return res.json({ loggedOut: true });
});

atsRouter.get('/v1/auth/session', async (req, res) => {
  try {
    const user = await resolveUserFromRequest(req);
    if (!user) {
      return res.json({ authenticated: false, user: null });
    }
    return res.json({ authenticated: true, user: sanitizePublicUser(user) });
  } catch {
    return res.json({ authenticated: false, user: null });
  }
});

atsRouter.get('/v1/auth/me', authenticateJwt, (req: AuthenticatedRequest, res) => {
  return res.json({ user: sanitizePublicUser(req.authUser!) });
});

// ============================================================================
// 2. CANDIDATE PROFILE & CERTIFICATES (R19 ANNUAL TIER)
// ============================================================================

atsRouter.get('/v1/profile/summary', authenticateJwt, async (req: AuthenticatedRequest, res) => {
  try {
    const user = await getDocById<UserDoc>('users', req.authUser!.uid);
    if (!user) return res.status(404).json({ error: 'Candidate profile not found.' });
    const activeAnnual = isVerifiedAnnualSubscriptionActive(user);
    return res.json({
      user: sanitizePublicUser(user),
      verifiedProfileActive: activeAnnual,
      unlimitedDownloads: activeAnnual,
      subscriptionInterval: 'annual',
      subscriptionExpiresAt: user.subscriptionExpiresAt || null,
      certificates: Array.isArray(user.certificates) ? user.certificates : [],
    });
  } catch (err) {
    return res.status(500).json({ error: (err as Error).message });
  }
});

atsRouter.post('/v1/profile/certificates', authenticateJwt, async (req: AuthenticatedRequest, res) => {
  try {
    const { title, issuer, certificateNumber, issuedYear, category, fileName, mimeType } = req.body || {};
    const result = await verifyAndSaveCandidateCertificate({
      userId: req.authUser!.uid,
      title,
      issuer,
      certificateNumber,
      issuedYear,
      category: category as CertificateCategory | undefined,
      fileName,
      mimeType,
    });
    return res.status(201).json({
      certificate: result.certificate,
      user: sanitizePublicUser(result.user),
      certificates: result.user.certificates || [],
    });
  } catch (err) {
    return res.status(400).json({ error: (err as Error).message });
  }
});

atsRouter.delete('/v1/profile/certificates/:certificateId', authenticateJwt, async (req: AuthenticatedRequest, res) => {
  try {
    const user = await getDocById<UserDoc>('users', req.authUser!.uid);
    if (!user) return res.status(404).json({ error: 'Candidate profile not found.' });
    const certId = String(req.params.certificateId || '');
    const current = Array.isArray(user.certificates) ? user.certificates : [];
    const next = current.filter((c) => c.certificateId !== certId);
    const updated = await updateDocRecord<UserDoc>('users', user.uid, {
      certificates: next,
      updatedAt: new Date().toISOString(),
    });
    return res.json({
      removed: next.length !== current.length,
      certificates: next,
      user: updated ? sanitizePublicUser(updated) : sanitizePublicUser(user),
    });
  } catch (err) {
    return res.status(400).json({ error: (err as Error).message });
  }
});

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

atsRouter.get('/v1/profile/notifications', authenticateJwt, async (req: AuthenticatedRequest, res) => {
  try {
    const user = await getDocById<UserDoc>('users', req.authUser!.uid);
    if (!user) return res.status(404).json({ error: 'Candidate profile not found.' });
    const throttle = getNotificationThrottleState(user);
    return res.json({
      lastOnlineAt: user.lastOnlineAt || null,
      notifiedVacancyIds: Array.isArray(user.notifiedVacancyIds) ? user.notifiedVacancyIds : [],
      dismissedVacancyIds: Array.isArray(user.dismissedVacancyIds) ? user.dismissedVacancyIds : [],
      recentSentVacancyIds: throttle.recentSentVacancyIds,
      sentVacancyCanonicalKeys: throttle.sentVacancyCanonicalKeys,
      sendsTodayCount: throttle.sendsTodayCount,
      maxSendsPerDay: throttle.maxSendsPerDay,
      canSendNow: !user.jobMatchOptOut && throttle.canSendNow,
      lastSentAt: throttle.lastSentAt,
      jobMatchFrequency: throttle.frequency,
      frequencyLabel: throttle.frequencyLabel,
      jobMatchOptOut: Boolean(user.jobMatchOptOut),
      jobMatchUnsubscribedAt: user.jobMatchUnsubscribedAt || null,
      adOptOut: Boolean(user.adOptOut),
    });
  } catch (err) {
    return res.status(500).json({ error: (err as Error).message });
  }
});

atsRouter.put('/v1/profile/preferences', authenticateJwt, async (req: AuthenticatedRequest, res) => {
  try {
    const user = await getDocById<UserDoc>('users', req.authUser!.uid);
    if (!user) return res.status(404).json({ error: 'Candidate profile not found.' });

    const body = req.body || {};
    const nowIso = new Date().toISOString();
    const patch: Partial<UserDoc> = {
      updatedAt: nowIso,
    };

    if (body.jobMatchFrequency !== undefined) {
      patch.jobMatchFrequency = normalizeJobMatchFrequency(body.jobMatchFrequency);
    }
    if (body.jobMatchOptOut !== undefined) {
      const nextOptOut = Boolean(body.jobMatchOptOut);
      patch.jobMatchOptOut = nextOptOut;
      patch.jobMatchUnsubscribedAt = nextOptOut ? nowIso : '';
    }
    if (body.adOptOut !== undefined) {
      patch.adOptOut = Boolean(body.adOptOut);
    }

    const updated = await updateDocRecord<UserDoc>('users', user.uid, patch);
    const finalUser = updated || { ...user, ...patch };
    const throttle = getNotificationThrottleState(finalUser);

    return res.json({
      ok: true,
      user: sanitizePublicUser(finalUser),
      jobMatchFrequency: throttle.frequency,
      frequencyLabel: getFrequencyLabel(throttle.frequency),
      jobMatchOptOut: Boolean(finalUser.jobMatchOptOut),
      jobMatchUnsubscribedAt: finalUser.jobMatchUnsubscribedAt || null,
      adOptOut: Boolean(finalUser.adOptOut),
    });
  } catch (err) {
    return res.status(400).json({ error: (err as Error).message });
  }
});

atsRouter.post('/v1/profile/notifications/ack', authenticateJwt, async (req: AuthenticatedRequest, res) => {
  try {
    const user = await getDocById<UserDoc>('users', req.authUser!.uid);
    if (!user) return res.status(404).json({ error: 'Candidate profile not found.' });

    const { notifiedIds, dismissedIds } = req.body || {};
    const existingNotified = Array.isArray(user.notifiedVacancyIds) ? user.notifiedVacancyIds : [];
    const existingDismissed = Array.isArray(user.dismissedVacancyIds) ? user.dismissedVacancyIds : [];

    const incomingNotified = Array.isArray(notifiedIds)
      ? notifiedIds.map((id: unknown) => String(id || '').trim()).filter(Boolean)
      : [];
    const incomingDismissed = Array.isArray(dismissedIds)
      ? dismissedIds.map((id: unknown) => String(id || '').trim()).filter(Boolean)
      : [];

    const mergedNotified = Array.from(new Set([...existingNotified, ...incomingNotified])).slice(-500);
    const mergedDismissed = Array.from(new Set([...existingDismissed, ...incomingDismissed])).slice(-500);
    const nowIso = new Date().toISOString();

    await updateDocRecord<UserDoc>('users', user.uid, {
      lastOnlineAt: nowIso,
      notifiedVacancyIds: mergedNotified,
      dismissedVacancyIds: mergedDismissed,
      updatedAt: nowIso,
    });

    return res.json({
      ok: true,
      lastOnlineAt: nowIso,
      notifiedVacancyIds: mergedNotified,
      dismissedVacancyIds: mergedDismissed,
    });
  } catch (err) {
    return res.status(400).json({ error: (err as Error).message });
  }
});

atsRouter.post('/v1/notifications/send-matched-jobs', authenticateJwt, async (req: AuthenticatedRequest, res) => {
  let clientAborted = false;
  req.on('aborted', () => {
    clientAborted = true;
  });
  res.on('close', () => {
    if (!res.writableEnded) {
      clientAborted = true;
    }
  });

  try {
    const user = await getDocById<UserDoc>('users', req.authUser!.uid);
    if (!user) return res.status(404).json({ error: 'Candidate profile not found.' });
    if (clientAborted) return res.status(499).json({ cancelled: true, error: 'Sending was cancelled.' });

    const { matches, recipientName, manual } = req.body || {};
    if (!Array.isArray(matches) || matches.length === 0) {
      return res.status(400).json({ error: 'No active matched jobs provided to email.' });
    }

    if (user.jobMatchOptOut && manual !== true) {
      return res.json({
        ok: false,
        skipped: true,
        optedOut: true,
        reason: 'Job match emails are turned off for this account.',
      });
    }

    const nowMs = Date.now();
    const respectScheduleWindow = manual === true ? false : true;
    const throttle = getNotificationThrottleState(user, nowMs, { respectScheduleWindow });
    if (!throttle.canSendNow && manual !== true) {
      return res.json({
        ok: false,
        skipped: true,
        limitReached: true,
        reason: throttle.limitReason || 'Job match alert frequency window reached.',
        sendsTodayCount: throttle.sendsTodayCount,
        maxSendsPerDay: throttle.maxSendsPerDay,
        jobMatchFrequency: throttle.frequency,
      });
    }

    const cleanMatches: MatchedJobEmailItem[] = matches
      .filter((item: unknown): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .slice(0, 50)
      .map((item) => ({
        id: String(item.id || '').slice(0, 120),
        title: String(item.title || '').slice(0, 160),
        company: String(item.company || '').slice(0, 120),
        city: item.city ? String(item.city).slice(0, 80) : undefined,
        province: item.province ? String(item.province).slice(0, 80) : undefined,
        closingDate: item.closingDate ? String(item.closingDate).slice(0, 40) : undefined,
        salaryDisplay: item.salaryDisplay ? String(item.salaryDisplay).slice(0, 80) : undefined,
        matchScore:
          typeof item.matchScore === 'number' && Number.isFinite(item.matchScore)
            ? Math.round(item.matchScore)
            : undefined,
        prerequisitesPassed:
          typeof item.prerequisitesPassed === 'boolean' ? item.prerequisitesPassed : undefined,
        applicationUrl: item.applicationUrl ? String(item.applicationUrl).slice(0, 600) : undefined,
      }));

    // Enforce >= 50% & prerequisites passed, plus permanent deduplication against already emailed vacancies
    const sentKeySet = new Set<string>([
      ...throttle.recentSentVacancyIds.map((id) => `id:${id}`),
      ...throttle.sentVacancyCanonicalKeys,
    ]);
    const seenBatchKeys = new Set<string>();
    const newMatches = cleanMatches.filter((item) => {
      if (!isEligibleForMatchEmail(item)) return false;
      const keys = getVacancyDedupeKeys(item);
      if (keys.length === 0) return false;
      if (keys.some((k) => sentKeySet.has(k) || seenBatchKeys.has(k))) return false;
      keys.forEach((k) => seenBatchKeys.add(k));
      return true;
    });

    if (newMatches.length === 0) {
      return res.json({
        ok: false,
        skipped: true,
        skippedNoNewPositions: true,
        reason:
          'No new 50%+ matched positions since your previous emails (vacancies already sent are permanently recorded).',
        sendsTodayCount: throttle.sendsTodayCount,
        maxSendsPerDay: throttle.maxSendsPerDay,
      });
    }

    const fallbackSavedEmail =
      user.savedProgress &&
      typeof user.savedProgress === 'object' &&
      (user.savedProgress as any).resume?.personalInfo?.email
        ? String((user.savedProgress as any).resume.personalInfo.email)
        : '';

    const toEmail = String(
      user.email || req.authUser!.email || fallbackSavedEmail || (typeof req.body?.fallbackEmail === 'string' ? req.body.fallbackEmail : '')
    ).trim();

    const appOrigin = resolveCanonicalAppOrigin(req);

    if (clientAborted) {
      return res.status(499).json({ cancelled: true, error: 'Sending was cancelled.' });
    }

    const logRecord = await sendMatchedJobsEmail({
      userId: user.uid,
      toEmail,
      recipientName:
        (typeof recipientName === 'string' && recipientName.trim()) || user.fullName || undefined,
      matches: newMatches,
      appOrigin,
    });

    if (clientAborted) return;

    if (!logRecord.deliveredExternally) {
      return res.status(502).json({
        error: logRecord.deliveryError || 'Could not deliver matched job email right now.',
        logRecord,
      });
    }

    const nowIso = new Date().toISOString();
    const existingHistory = Array.isArray(user.matchedJobsSentHistory) ? user.matchedJobsSentHistory : [];
    const updatedHistory = existingHistory.filter((item) => Boolean(item?.vacancyId));
    const newCanonicalKeys: string[] = [];

    for (const m of newMatches) {
      const keys = getVacancyDedupeKeys(m);
      const primaryCanonical = keys.find((k) => !k.startsWith('id:'));
      updatedHistory.push({
        vacancyId: m.id,
        sentAt: nowIso,
        ...(primaryCanonical ? { canonicalKey: primaryCanonical } : {}),
      });
      newCanonicalKeys.push(...keys);
    }

    const existingTimestamps = Array.isArray(user.matchedJobsEmailSendTimestamps)
      ? user.matchedJobsEmailSendTimestamps.filter((iso) => {
          const ts = Date.parse(iso);
          return Number.isFinite(ts) && nowMs - ts < THIRTY_DAYS_MS;
        })
      : [];
    existingTimestamps.push(nowIso);

    const existingNotified = Array.isArray(user.notifiedVacancyIds) ? user.notifiedVacancyIds : [];
    const mergedNotified = Array.from(
      new Set([...existingNotified, ...newMatches.map((m) => m.id)])
    ).slice(-3000);

    const existingCanonical = Array.isArray(user.sentVacancyCanonicalKeys)
      ? user.sentVacancyCanonicalKeys
      : [];
    const mergedCanonical = Array.from(
      new Set([...existingCanonical, ...newCanonicalKeys])
    ).slice(-5000);

    await updateDocRecord<UserDoc>('users', user.uid, {
      matchedJobsSentHistory: updatedHistory.slice(-3000),
      matchedJobsEmailSendTimestamps: existingTimestamps.slice(-60),
      notifiedVacancyIds: mergedNotified,
      sentVacancyCanonicalKeys: mergedCanonical,
      updatedAt: nowIso,
    });

    return res.json({
      ok: true,
      sentCount: newMatches.length,
      filteredOutCount: cleanMatches.length - newMatches.length,
      recipientEmail: logRecord.recipientEmail,
      logId: logRecord.logId,
      deliveryProvider: logRecord.deliveryProvider,
      sentVacancyCanonicalKeys: newCanonicalKeys,
      sendsTodayCount: throttle.sendsTodayCount + 1,
      maxSendsPerDay: throttle.maxSendsPerDay,
    });
  } catch (err) {
    return res.status(400).json({ error: (err as Error).message });
  }
});

function renderUnsubscribeStatusPage(params: {
  title: string;
  heading: string;
  message: string;
  actionHref?: string;
  actionLabel?: string;
  appHref?: string;
}): string {
  const esc = (s: string) =>
    String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${esc(params.title)}</title>
  </head>
  <body style="margin:0;padding:32px 16px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
    <div style="max-width:480px;margin:40px auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;box-shadow:0 8px 24px rgba(15,23,42,0.06);">
      <div style="background:#059669;color:#ffffff;padding:18px 24px;font-weight:800;font-size:17px;">spana</div>
      <div style="padding:24px;">
        <h1 style="margin:0 0 10px 0;font-size:18px;font-weight:800;">${esc(params.heading)}</h1>
        <p style="margin:0 0 20px 0;font-size:14px;line-height:1.55;color:#475569;">${esc(params.message)}</p>
        <div style="display:flex;flex-wrap:wrap;gap:10px;">
          ${
            params.appHref
              ? `<a href="${esc(params.appHref)}" style="display:inline-block;padding:10px 16px;background:#059669;color:#ffffff;text-decoration:none;border-radius:8px;font-size:13px;font-weight:700;">Open spana</a>`
              : ''
          }
          ${
            params.actionHref && params.actionLabel
              ? `<a href="${esc(params.actionHref)}" style="display:inline-block;padding:10px 16px;background:#f1f5f9;color:#0f172a;text-decoration:none;border-radius:8px;font-size:13px;font-weight:700;border:1px solid #cbd5e1;">${esc(params.actionLabel)}</a>`
              : ''
          }
        </div>
      </div>
    </div>
  </body>
</html>`;
}

async function handleJobMatchOptToggle(
  req: express.Request,
  res: express.Response,
  optOut: boolean
) {
  const uid = String(req.query.uid || req.body?.uid || '').trim();
  const token = String(req.query.token || req.body?.token || '').trim();
  const wantsJson = Boolean(req.headers.accept?.includes('application/json')) && req.method === 'POST';

  if (!uid || !token) {
    if (wantsJson) return res.status(400).json({ error: 'Invalid or incomplete unsubscribe link.' });
    return res.status(400).send(
      renderUnsubscribeStatusPage({
        title: 'Invalid Link · spana',
        heading: 'Invalid preference link',
        message: 'This unsubscribe link is missing required details. Sign in to spana Settings to update your email preferences.',
        appHref: resolveCanonicalAppOrigin(req) || '/',
      })
    );
  }

  const user = await getDocById<UserDoc>('users', uid);
  const candidateEmail = String(
    user?.email ||
      ((user?.savedProgress as any)?.resume?.personalInfo?.email || '')
  )
    .trim()
    .toLowerCase();

  if (!user || !candidateEmail || !verifyJobMatchUnsubscribeToken(uid, candidateEmail, token)) {
    if (wantsJson) return res.status(400).json({ error: 'Invalid or expired unsubscribe token.' });
    return res.status(400).send(
      renderUnsubscribeStatusPage({
        title: 'Invalid Link · spana',
        heading: 'Invalid or expired link',
        message: 'We could not verify this job match preference link. Sign in to spana Settings to manage job match emails.',
        appHref: resolveCanonicalAppOrigin(req) || '/',
      })
    );
  }

  const nowIso = new Date().toISOString();
  await updateDocRecord<UserDoc>('users', user.uid, {
    jobMatchOptOut: optOut,
    jobMatchUnsubscribedAt: optOut ? nowIso : '',
    updatedAt: nowIso,
  });

  if (wantsJson) {
    return res.json({ ok: true, jobMatchOptOut: optOut, jobMatchUnsubscribedAt: optOut ? nowIso : null });
  }

  const origin = resolveCanonicalAppOrigin(req) || '/';
  const signedToken = createJobMatchUnsubscribeToken(user.uid, candidateEmail);
  const toggleHref = optOut
    ? `/api/v1/notifications/resubscribe?uid=${encodeURIComponent(user.uid)}&token=${encodeURIComponent(signedToken)}`
    : `/api/v1/notifications/unsubscribe?uid=${encodeURIComponent(user.uid)}&token=${encodeURIComponent(signedToken)}`;

  return res.status(200).send(
    renderUnsubscribeStatusPage({
      title: optOut ? 'Unsubscribed · spana' : 'Subscribed · spana',
      heading: optOut ? 'Job match emails turned off' : 'Job match emails turned back on',
      message: optOut
        ? `You will no longer receive background matched job emails at ${candidateEmail}. You can turn them back on anytime.`
        : `Background matched job emails (every 2 days) are now active again for ${candidateEmail}.`,
      appHref: origin,
      actionHref: toggleHref,
      actionLabel: optOut ? 'Turn job match emails back on' : 'Unsubscribe again',
    })
  );
}

atsRouter.get('/v1/notifications/unsubscribe', async (req, res) => {
  try {
    return await handleJobMatchOptToggle(req, res, true);
  } catch (err) {
    return res.status(500).send((err as Error).message);
  }
});

atsRouter.post('/v1/notifications/unsubscribe', async (req, res) => {
  try {
    return await handleJobMatchOptToggle(req, res, true);
  } catch (err) {
    return res.status(500).json({ error: (err as Error).message });
  }
});

atsRouter.get('/v1/notifications/resubscribe', async (req, res) => {
  try {
    return await handleJobMatchOptToggle(req, res, false);
  } catch (err) {
    return res.status(500).send((err as Error).message);
  }
});

atsRouter.get('/v1/profile/progress', authenticateJwt, async (req: AuthenticatedRequest, res) => {
  try {
    const user = await getDocById<UserDoc>('users', req.authUser!.uid);
    if (!user) return res.status(404).json({ error: 'Candidate profile not found.' });
    return res.json({
      savedProgress: user.savedProgress || null,
      verifiedProfileActive: isVerifiedAnnualSubscriptionActive(user),
    });
  } catch (err) {
    return res.status(500).json({ error: (err as Error).message });
  }
});

atsRouter.put('/v1/profile/progress', authenticateJwt, async (req: AuthenticatedRequest, res) => {
  try {
    const user = await getDocById<UserDoc>('users', req.authUser!.uid);
    if (!user) return res.status(404).json({ error: 'Candidate profile not found.' });

    const { resume, targetJob, template, accentColor, currentFormStep } = req.body || {};
    if (!resume || typeof resume !== 'object' || Array.isArray(resume)) {
      return res.status(400).json({ error: 'Valid resume object is required.' });
    }

    const serializedSize = JSON.stringify(resume).length;
    if (serializedSize > 1_500_000) {
      return res.status(413).json({ error: 'Resume payload exceeds storage limit.' });
    }

    const nowIso = new Date().toISOString();
    const nextProgress = {
      resume,
      ...(targetJob && typeof targetJob === 'object' && !Array.isArray(targetJob) ? { targetJob } : {}),
      template: typeof template === 'string' && template.trim() ? template.trim().slice(0, 60) : 'geometric-dark',
      accentColor: typeof accentColor === 'string' && accentColor.trim() ? accentColor.trim().slice(0, 20) : '#1e3a8a',
      ...(typeof currentFormStep === 'number' && Number.isFinite(currentFormStep)
        ? { currentFormStep: Math.max(1, Math.min(10, Math.round(currentFormStep))) }
        : {}),
      updatedAt: nowIso,
    };

    await updateDocRecord<UserDoc>('users', user.uid, {
      savedProgress: nextProgress,
      updatedAt: nowIso,
    });

    return res.json({
      ok: true,
      savedProgress: nextProgress,
    });
  } catch (err) {
    return res.status(400).json({ error: (err as Error).message });
  }
});

atsRouter.delete('/v1/profile/data', authenticateJwt, async (req: AuthenticatedRequest, res) => {
  try {
    const uid = req.authUser!.uid;
    await deleteDocRecord('users', uid);
    clearAuthSessionCookie(res);
    return res.json({ deleted: true, uid });
  } catch (err) {
    return res.status(500).json({ error: (err as Error).message });
  }
});

atsRouter.get('/v1/verifications/mine', authenticateJwt, async (req: AuthenticatedRequest, res) => {
  const uid = req.authUser!.uid;
  const transactions = await listDocs('transactions', (t: any) => t.userId === uid);
  (transactions as any[]).sort(
    (a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime()
  );
  return res.json({
    verifications: [],
    transactions,
  });
});

// ============================================================================
// 3. RESUME PARSING (Candidate Utility)
// ============================================================================

atsRouter.post(
  '/v1/resumes/parse',
  authenticateJwt,
  requireRole('candidate', 'admin'),
  async (req, res) => {
    try {
      const { base64Data, mimeType, plainText } = req.body || {};
      if (!base64Data && !plainText) {
        return res.status(400).json({ error: 'Provide base64Data (PDF/DOCX) or plainText resume.' });
      }
      const parsed = await parseResumeDocument({
        base64Data,
        mimeType: mimeType || 'application/pdf',
        plainTextFallback: plainText,
      });
      return res.json({ resumeParsedData: parsed });
    } catch (err) {
      return res.status(502).json({ error: (err as Error).message });
    }
  }
);

// ============================================================================
// 3B. ATS JOBS & APPLICATIONS (Required vs Nice-to-Have Skills)
// ============================================================================

atsRouter.get('/v1/jobs', async (_req, res) => {
  try {
    const [jobs, applications] = await Promise.all([
      listDocs<AtsJobDoc>('jobs'),
      listDocs<AtsApplicationDoc>('applications'),
    ]);
    const countsByJob = new Map<string, number>();
    for (const app of applications) {
      if (app?.jobId) {
        countsByJob.set(app.jobId, (countsByJob.get(app.jobId) || 0) + 1);
      }
    }
    const closedJobIds: string[] = [];
    const openJobs = jobs
      .filter((j) => {
        if (j.status === 'closed' || isVacancyClosedOrExpired(j as any)) {
          const jid = String(j.jobId || (j as any).id || '').trim();
          if (jid) closedJobIds.push(jid);
          return false;
        }
        return true;
      })
      .sort((a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''))
      .map((j) => ({
        ...j,
        requiredSkills: Array.isArray(j.requiredSkills) ? j.requiredSkills : [],
        niceToHaveSkills: Array.isArray(j.niceToHaveSkills) ? j.niceToHaveSkills : [],
        applicationCount: countsByJob.get(j.jobId) || 0,
      }));
    if (closedJobIds.length > 0) {
      void Promise.allSettled(
        closedJobIds.map((jid) => deleteDocRecord('jobs', jid).catch(() => undefined))
      );
    }
    return res.json({ jobs: openJobs });
  } catch (err) {
    return res.status(500).json({ error: (err as Error).message });
  }
});

atsRouter.post('/v1/jobs', authenticateJwt, async (req: AuthenticatedRequest, res) => {
  try {
    const body = req.body || {};
    const title = String(body.title || '').trim().slice(0, 160);
    const description = String(body.description || '').trim().slice(0, 5000);
    const companyId = String(body.companyId || '').trim() || `comp-${req.authUser!.uid}`;
    const requiredSkills = Array.isArray(body.requiredSkills)
      ? body.requiredSkills.map((s: unknown) => String(s || '').trim()).filter(Boolean).slice(0, 30)
      : [];
    const niceToHaveSkills = Array.isArray(body.niceToHaveSkills)
      ? body.niceToHaveSkills.map((s: unknown) => String(s || '').trim()).filter(Boolean).slice(0, 20)
      : [];

    if (!title || !description || requiredSkills.length === 0) {
      return res.status(400).json({ error: 'Job title, description, and at least one required skill are needed.' });
    }

    const companyProfile = await getDocById<Record<string, any>>('companies', companyId);
    const nowIso = new Date().toISOString();
    const jobId = `job_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    const jobDoc: AtsJobDoc = {
      jobId,
      companyId,
      ownerUid: req.authUser!.uid,
      title,
      description,
      requiredSkills,
      niceToHaveSkills,
      experienceRequired: typeof body.experienceRequired === 'string' ? body.experienceRequired.trim().slice(0, 120) : undefined,
      educationRequired: typeof body.educationRequired === 'string' ? body.educationRequired.trim().slice(0, 180) : undefined,
      workType: body.workType === 'Remote' || body.workType === 'Hybrid' || body.workType === 'On-site' ? body.workType : 'On-site',
      city: typeof body.city === 'string' ? body.city.trim().slice(0, 80) : companyProfile?.city || 'Johannesburg',
      province: typeof body.province === 'string' ? body.province.trim().slice(0, 80) : companyProfile?.province || 'Gauteng',
      industry: typeof body.industry === 'string' ? body.industry.trim().slice(0, 100) : companyProfile?.industry || 'General',
      isFeatured: Boolean(body.isFeatured),
      status: 'open',
      companyName:
        (typeof body.companyName === 'string' && body.companyName.trim()) ||
        companyProfile?.companyName ||
        req.authUser!.fullName ||
        'Employer',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const saved = await setDocRecord<AtsJobDoc>('jobs', jobId, jobDoc);
    scheduleBackgroundExploreLlmDeductions([saved]);
    return res.status(201).json({ job: saved });
  } catch (err) {
    return res.status(400).json({ error: (err as Error).message });
  }
});

atsRouter.get('/v1/jobs/:jobId/applications', authenticateJwt, async (req: AuthenticatedRequest, res) => {
  try {
    const jobId = String(req.params.jobId || '').trim();
    const job = await getDocById<AtsJobDoc>('jobs', jobId);
    if (!job) {
      return res.status(404).json({ error: 'Job not found.' });
    }
    if (job.ownerUid !== req.authUser!.uid && req.authUser!.role !== 'admin') {
      return res.status(403).json({ error: 'Not authorized to view applicants for this job.' });
    }
    const apps = await listDocs<AtsApplicationDoc>('applications', (a) => a.jobId === jobId);
    apps.sort((a, b) => (b.aiMatchScore || 0) - (a.aiMatchScore || 0));
    return res.json({ applications: apps });
  } catch (err) {
    return res.status(500).json({ error: (err as Error).message });
  }
});

// ============================================================================
// 4. PAYSTACK R19 ANNUAL PROFILE & WEBHOOK ENDPOINT
// ============================================================================

atsRouter.get('/v1/wallet', authenticateJwt, async (req: AuthenticatedRequest, res) => {
  try {
    const summary = await getUserWalletSummary(req.authUser!.uid);
    return res.json({ wallet: summary });
  } catch (err) {
    return res.status(404).json({ error: (err as Error).message });
  }
});

atsRouter.post('/v1/payments/initialize', authenticateJwt, async (req: AuthenticatedRequest, res) => {
  try {
    const { callbackUrl } = req.body || {};
    const result = await initializeCandidateProfilePayment({
      user: req.authUser!,
      type: 'verified_profile_annual',
      callbackUrl,
    });
    return res.status(201).json(result);
  } catch (err) {
    return res.status(400).json({ error: (err as Error).message });
  }
});

atsRouter.get('/v1/payments/verify/:reference', authenticateJwt, async (req: AuthenticatedRequest, res) => {
  try {
    const result = await verifyAtsPaystackReference(String(req.params.reference || ''), req.authUser!.uid);
    return res.json(result);
  } catch (err) {
    return res.status(400).json({ error: (err as Error).message });
  }
});

atsRouter.post('/webhooks/paystack', async (req, res) => {
  const signature = req.headers['x-paystack-signature'] as string | undefined;
  const rawBody = (req as any).rawBody || JSON.stringify(req.body || {});
  if (!verifyPaystackWebhookSignature(rawBody, signature)) {
    return res.status(401).send('Invalid Paystack signature');
  }
  try {
    const result = await processPaystackAtsWebhookEvent(req.body || {});
    return res.status(200).json({ received: true, ...result });
  } catch (err) {
    console.error('[PaystackWebhook] Error:', err);
    return res.status(500).json({ error: 'Webhook processing failed' });
  }
});
