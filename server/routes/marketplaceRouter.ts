import express from 'express';
import {
  authenticateJwt,
  AuthenticatedRequest,
  isMasterAdminUser,
  requireMasterAdmin,
  requireRole,
  resolveUserFromRequest,
  sanitizePublicUser,
} from '../auth/nativeAuth.ts';
import {
  deleteDocRecord,
  getDocById,
  listDocs,
  setDocRecord,
  updateDocRecord,
} from '../db/firestoreStore.ts';
import type {
  AdvertisementDoc,
  UserDoc,
} from '../types/ats.ts';
import {
  initializeAdStripPayment,
} from '../services/companyAndAdService.ts';
import {
  calculateFrequentUsersMetrics,
  getAdSlotPricingSnapshot,
  getTargetedAds,
  verifyAdOptOutToken,
} from '../services/interestsEngineService.ts';
import {
  computeMinimumNextBidZar,
  formatRemainingDurationLabel,
  getAdSlotBiddingDetails,
  initializeAdBidCheckout,
} from '../services/adBiddingService.ts';
import { verifyAtsPaystackReference } from '../services/paystackService.ts';
import {
  getAdminPaymentAndRenewalOverview,
  getRegisteredCvPassSnapshots,
  getUserBillingAndRenewals,
  runRenewalReminderSweep,
} from '../services/renewalService.ts';
import { isEmailTransportConfigured } from '../services/emailService.ts';
import {
  SA_UNIVERSITIES_DIRECTORY,
  SA_COLLEGES_DIRECTORY,
  SA_SCHOOLS_DIRECTORY,
  SA_COLLEGE_COURSES,
  SA_UNIVERSITY_QUALIFICATION_LEVELS,
  SA_POSTGRADUATE_PROGRAMME_LEVELS,
} from '../../src/data/saInstitutionsCourses.ts';

export const marketplaceRouter = express.Router();

function resolveRequestBaseUrl(req: express.Request): string {
  const rawAppUrl = (process.env.APP_URL || '').trim();
  const validAppUrl = /^https?:\/\//i.test(rawAppUrl) ? rawAppUrl : '';
  const forwardedProto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim();
  return (validAppUrl || `${forwardedProto || req.protocol}://${req.get('host')}`).replace(/\/$/, '');
}

// ============================================================================
// PUBLIC SOUTH AFRICAN EDUCATIONAL & TRAINING INSTITUTIONS DIRECTORY (EXPLORE)
// ============================================================================

marketplaceRouter.get('/institutions', (req, res) => {
  try {
    const q = String(req.query.q || '').trim().toLowerCase();
    const typeFilter = String(req.query.type || 'All').trim().toLowerCase();
    const provinceFilter = String(req.query.province || 'All').trim();
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.max(1, Math.min(50, Number(req.query.limit) || 12));

    const allEntries = [
      ...SA_UNIVERSITIES_DIRECTORY,
      ...SA_COLLEGES_DIRECTORY,
      ...SA_SCHOOLS_DIRECTORY,
    ].map((entry, idx) => {
      const cat = entry.category;
      const defaultProgrammes =
        cat === 'university'
          ? [...SA_UNIVERSITY_QUALIFICATION_LEVELS.slice(0, 5), ...SA_POSTGRADUATE_PROGRAMME_LEVELS.slice(0, 3)]
          : cat === 'college'
          ? SA_COLLEGE_COURSES.slice(0, 8).map((c) => c.name)
          : [
              'National Senior Certificate (NSC / Matric)',
              'Mathematics & Physical Sciences Stream',
              'Accounting & Commerce Stream',
              'Humanities & Languages Stream',
            ];
      return {
        id: `inst-${cat}-${idx + 1}`,
        name: entry.name,
        category: cat,
        typeLabel:
          cat === 'university'
            ? 'University'
            : cat === 'college'
            ? 'TVET & Private College'
            : 'High / Secondary School',
        subCategory: entry.subCategory,
        province: entry.province || 'National',
        aliases: entry.aliases || [],
        programmes: defaultProgrammes,
      };
    });

    const provincesSet = new Set<string>();
    for (const item of allEntries) {
      if (item.province) provincesSet.add(item.province);
    }

    const filtered = allEntries.filter((item) => {
      if (typeFilter !== 'all' && item.category !== typeFilter) {
        return false;
      }
      if (
        provinceFilter !== 'All' &&
        item.province.toLowerCase() !== provinceFilter.toLowerCase() &&
        !item.province.toLowerCase().includes(provinceFilter.toLowerCase())
      ) {
        return false;
      }
      if (q) {
        const hay = `${item.name} ${item.typeLabel} ${item.subCategory} ${item.province} ${item.aliases.join(' ')} ${item.programmes.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * limit;
    const items = filtered.slice(start, start + limit);

    return res.json({
      items,
      total,
      page: safePage,
      limit,
      totalPages,
      counts: {
        total: allEntries.length,
        university: SA_UNIVERSITIES_DIRECTORY.length,
        college: SA_COLLEGES_DIRECTORY.length,
        school: SA_SCHOOLS_DIRECTORY.length,
      },
      facets: {
        provinces: Array.from(provincesSet).sort(),
      },
    });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Unable to load institutions directory.' });
  }
});

// ============================================================================
// RECTANGULAR AD STRIPS, INTERESTS ENGINE & SIGNED EMAIL OPT-OUT
// ============================================================================

const escapeOptOutHtml = (s: string) =>
  String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

marketplaceRouter.get('/ads/opt-out', async (req, res) => {
  const uid = typeof req.query.uid === 'string' ? req.query.uid.trim() : '';
  const sig = typeof req.query.sig === 'string' ? req.query.sig.trim() : '';
  const baseUrl = resolveRequestBaseUrl(req);

  const renderPage = (title: string, message: string, ok: boolean) => `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>${escapeOptOutHtml(title)} · spana</title>
  </head>
  <body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
    <div style="max-width:480px;margin:48px auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:28px;text-align:center;">
      <div style="width:44px;height:44px;margin:0 auto 14px auto;border-radius:12px;background:${
        ok ? '#ecfdf5' : '#fff1f2'
      };color:${ok ? '#059669' : '#be123c'};font-weight:900;font-size:20px;line-height:44px;">${
    ok ? '✓' : '!'
  }</div>
      <h1 style="margin:0 0 10px 0;font-size:18px;font-weight:800;">${escapeOptOutHtml(title)}</h1>
      <p style="margin:0 0 20px 0;font-size:13.5px;color:#475569;line-height:1.55;">${escapeOptOutHtml(message)}</p>
      <a href="${escapeOptOutHtml(baseUrl || '/')}" style="display:inline-block;padding:10px 18px;background:#059669;color:#ffffff;text-decoration:none;border-radius:10px;font-weight:700;font-size:13px;">Return to Spana</a>
    </div>
  </body>
</html>`;

  try {
    if (!uid || !sig) {
      return res
        .status(400)
        .type('html')
        .send(
          renderPage(
            'Invalid Opt-Out Link',
            'This advertisement opt-out link is incomplete. Sign in to Spana and open Settings -> Advertisement & Partner Email Preferences to opt out anytime.',
            false
          )
        );
    }

    const user = await getDocById<UserDoc>('users', uid);
    if (!user || !user.email || !verifyAdOptOutToken(user.uid, user.email, sig)) {
      return res
        .status(403)
        .type('html')
        .send(
          renderPage(
            'Opt-Out Verification Failed',
            'We could not verify this opt-out link. Please sign in to Spana and open Settings -> Advertisement & Partner Email Preferences to manage your preference.',
            false
          )
        );
    }

    await updateDocRecord<UserDoc>('users', user.uid, {
      adOptOut: true,
      updatedAt: new Date().toISOString(),
    });

    return res
      .status(200)
      .type('html')
      .send(
        renderPage(
          'You Have Opted Out of Advertisements',
          `Your Spana account (${user.email}) has been opted out of promotional advertisement emails and targeted ad strips. You can opt back in anytime from Settings -> Advertisement & Partner Email Preferences.`,
          true
        )
      );
  } catch {
    return res
      .status(500)
      .type('html')
      .send(
        renderPage(
          'Could Not Process Opt-Out',
          'Please sign in to Spana and open Settings -> Advertisement & Partner Email Preferences to update your advertisement preference.',
          false
        )
      );
  }
});

marketplaceRouter.get('/payments/history', authenticateJwt, async (req: AuthenticatedRequest, res) => {
  try {
    const summary = await getUserBillingAndRenewals(req.authUser!.uid, getRegisteredCvPassSnapshots());
    return res.json(summary);
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Unable to load payment and renewal history.' });
  }
});

marketplaceRouter.get('/ads/slots', async (req, res) => {
  try {
    const user = await resolveUserFromRequest(req).catch(() => null);
    const placement = req.query.placement === 'apply' ? 'apply' : 'explore';
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const province = typeof req.query.province === 'string' ? req.query.province : 'All';
    const industry = typeof req.query.industry === 'string' ? req.query.industry : 'All';

    const [targeted, pricing] = await Promise.all([
      getTargetedAds({ user, placement, q, province, industry }),
      getAdSlotPricingSnapshot(),
    ]);

    const viewerIsCompany = Boolean(user?.uid);
    const nowMs = Date.now();

    const publicAds = targeted.ads.map((ad) => {
      const baseAd = {
        adId: ad.adId,
        companyName: ad.companyName,
        placement: ad.placement,
        headline: ad.headline,
        body: ad.body,
        ctaText: ad.ctaText,
        targetUrl: ad.targetUrl,
        targetCategories: ad.targetCategories,
        targetProvinces: ad.targetProvinces,
        durationDays: ad.durationDays,
        slotPosition: ad.slotPosition,
        priceZar: ad.priceZar,
        relevanceScore: ad.relevanceScore,
      };
      if (!viewerIsCompany) {
        return baseAd;
      }
      const endMs = ad.endsAt ? Date.parse(ad.endsAt) : 0;
      const remainingMs = Number.isFinite(endMs) && endMs > nowMs ? endMs - nowMs : 0;
      return {
        ...baseAd,
        startsAt: ad.startsAt,
        endsAt: ad.endsAt,
        remainingMs,
        remainingLabel: formatRemainingDurationLabel(ad.endsAt, nowMs),
        bidCount: Number(ad.bidCount || 0),
        highestBidZar: Number(ad.currentHighestBidZar || 0),
        minimumNextBidZar: computeMinimumNextBidZar(ad, pricing.frequentUsersCount),
        leadingBidderCompanyName: ad.leadingBidderCompanyName || null,
        leadingBidderIsViewer: Boolean(user?.uid && ad.leadingBidderUid === user.uid),
        isCurrentOwnerViewer: Boolean(user?.uid && ad.ownerUid === user.uid),
      };
    });

    return res.json({
      adOptOut: targeted.adOptOut,
      viewerIsCompany,
      viewerCompanyProfile: viewerIsCompany && user
        ? {
            companyId: user.uid,
            companyName: user.fullName || '',
            industry: 'General Business',
            province: 'All',
            website: '',
          }
        : null,
      pricing,
      ads: publicAds,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Could not load ad slot configuration.' });
  }
});

marketplaceRouter.post('/ads/checkout', authenticateJwt, async (req: AuthenticatedRequest, res) => {
  try {
    const body = req.body || {};
    const baseUrl = resolveRequestBaseUrl(req);
    const result = await initializeAdStripPayment({
      user: req.authUser!,
      companyName: body.companyName,
      placement: body.placement,
      durationDays: Number(body.durationDays || 7),
      slotPosition: body.slotPosition !== undefined ? Number(body.slotPosition) : 1,
      headline: body.headline,
      body: body.body,
      ctaText: body.ctaText,
      targetUrl: body.targetUrl,
      targetCategories: Array.isArray(body.targetCategories) ? body.targetCategories : ['All'],
      targetProvinces: Array.isArray(body.targetProvinces) ? body.targetProvinces : ['All'],
      targetKeywords: Array.isArray(body.targetKeywords) ? body.targetKeywords : [],
      callbackUrl: `${baseUrl}/?ad_payment_ref=`,
    });
    return res.status(201).json(result);
  } catch (err: any) {
    return res.status(400).json({ error: String(err?.message || 'Could not initialize ad strip checkout.') });
  }
});

marketplaceRouter.get('/ads/verify/:reference', authenticateJwt, async (req: AuthenticatedRequest, res) => {
  try {
    const result = await verifyAtsPaystackReference(String(req.params.reference || ''), req.authUser!.uid);
    const adId = String(result.transaction?.metadata?.adId || '');
    const ad = adId ? await getDocById<AdvertisementDoc>('advertisements', adId) : null;
    return res.json({ ...result, ad });
  } catch (err: any) {
    return res.status(400).json({ error: err?.message || 'Could not verify advertisement payment.' });
  }
});

marketplaceRouter.get('/ads/:adId/bids', async (req, res) => {
  try {
    const adId = String(req.params.adId || '').trim();
    if (!adId) return res.status(400).json({ error: 'Advertisement ID is required.' });
    const viewerUser = await resolveUserFromRequest(req).catch(() => null);
    const summary = await getAdSlotBiddingDetails({ adId, viewerUser });
    return res.json(summary);
  } catch (err: any) {
    const msg = String(err?.message || 'Could not load ad strip bids.');
    return res.status(msg.toLowerCase().includes('not found') ? 404 : 400).json({ error: msg });
  }
});

marketplaceRouter.post('/ads/:adId/bids/checkout', authenticateJwt, async (req: AuthenticatedRequest, res) => {
  try {
    const adId = String(req.params.adId || '').trim();
    if (!adId) return res.status(400).json({ error: 'Advertisement ID is required.' });
    const body = req.body || {};
    const baseUrl = resolveRequestBaseUrl(req);
    const result = await initializeAdBidCheckout({
      user: req.authUser!,
      targetAdId: adId,
      amountZar: Number(body.amountZar || 0),
      durationDays: body.durationDays !== undefined ? Number(body.durationDays) : undefined,
      companyName: body.companyName,
      headline: body.headline,
      body: body.body,
      ctaText: body.ctaText,
      targetUrl: body.targetUrl,
      targetCategories: Array.isArray(body.targetCategories) ? body.targetCategories : undefined,
      targetProvinces: Array.isArray(body.targetProvinces) ? body.targetProvinces : undefined,
      targetKeywords: Array.isArray(body.targetKeywords) ? body.targetKeywords : undefined,
      callbackUrl: `${baseUrl}/?ad_bid_payment_ref=`,
      appOrigin: baseUrl,
    });
    return res.status(201).json(result);
  } catch (err: any) {
    return res.status(400).json({ error: String(err?.message || 'Could not initialize ad bid payment.') });
  }
});

marketplaceRouter.get('/ads/bids/verify/:reference', authenticateJwt, async (req: AuthenticatedRequest, res) => {
  try {
    const result = await verifyAtsPaystackReference(String(req.params.reference || ''), req.authUser!.uid);
    const targetAdId = String(result.transaction?.metadata?.targetAdId || '');
    const slotSummary = targetAdId
      ? await getAdSlotBiddingDetails({ adId: targetAdId, viewerUser: req.authUser! }).catch(() => null)
      : null;
    return res.json({ ...result, targetAdId, slotSummary });
  } catch (err: any) {
    return res.status(400).json({ error: err?.message || 'Could not verify ad bid payment.' });
  }
});

marketplaceRouter.post('/ads/:adId/impression', async (req, res) => {
  try {
    const adId = String(req.params.adId || '').trim();
    const ad = adId ? await getDocById<AdvertisementDoc>('advertisements', adId) : null;
    if (!ad) return res.status(404).json({ error: 'Advertisement not found.' });
    const updated = await updateDocRecord<AdvertisementDoc>('advertisements', adId, {
      impressions: (ad.impressions || 0) + 1,
    });
    return res.json({ ok: true, impressions: updated?.impressions ?? (ad.impressions || 0) + 1 });
  } catch {
    return res.status(500).json({ error: 'Unable to record impression.' });
  }
});

// ============================================================================
// ADMIN DASHBOARD ROUTES (RBAC PROTECTED + MASTER ADMIN ROLE CONTROLS)
// ============================================================================

marketplaceRouter.get(
  '/admin/overview',
  authenticateJwt,
  requireRole('admin'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const [
        users,
        advertisements,
        frequentMetrics,
        pricing,
        paymentRenewalOverview,
      ] = await Promise.all([
        listDocs<UserDoc>('users'),
        listDocs<AdvertisementDoc>('advertisements'),
        calculateFrequentUsersMetrics(),
        getAdSlotPricingSnapshot(),
        getAdminPaymentAndRenewalOverview(getRegisteredCvPassSnapshots()),
      ]);

      const sanitizedUsers = users
        .map((u) => {
          const base = sanitizePublicUser(u);
          return {
            ...base,
            isMasterAdmin: isMasterAdminUser(u),
          };
        })
        .sort((a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));

      advertisements.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

      return res.json({
        viewerIsMasterAdmin: isMasterAdminUser(req.authUser!),
        frequentUsersMetrics: frequentMetrics,
        adPricing: pricing,
        users: sanitizedUsers,
        advertisements,
        transactions: paymentRenewalOverview.transactions,
        renewalWatchlist: paymentRenewalOverview.renewalWatchlist,
        paymentSummary: paymentRenewalOverview.paymentSummary,
        emailTransportConfigured: isEmailTransportConfigured(),
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Unable to load admin overview.' });
    }
  }
);

marketplaceRouter.post(
  '/admin/renewals/run',
  authenticateJwt,
  requireRole('admin'),
  async (req, res) => {
    try {
      const result = await runRenewalReminderSweep({ appOrigin: resolveRequestBaseUrl(req) });
      const refreshed = await getAdminPaymentAndRenewalOverview(getRegisteredCvPassSnapshots());
      return res.json({
        ok: true,
        sweep: result,
        renewalWatchlist: refreshed.renewalWatchlist,
        paymentSummary: refreshed.paymentSummary,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Could not run renewal reminder sweep.' });
    }
  }
);

marketplaceRouter.post(
  '/admin/users/:uid/role',
  authenticateJwt,
  requireMasterAdmin,
  async (req: AuthenticatedRequest, res) => {
    try {
      const targetUid = String(req.params.uid || '').trim();
      const targetRole = req.body?.role === 'admin' ? 'admin' : req.body?.role === 'candidate' ? 'candidate' : null;
      if (!targetUid || !targetRole) {
        return res.status(400).json({ error: 'Valid user UID and role ("admin" or "candidate") are required.' });
      }

      const targetUser = await getDocById<UserDoc>('users', targetUid);
      if (!targetUser) {
        return res.status(404).json({ error: 'User account not found.' });
      }
      if (isMasterAdminUser(targetUser) && targetRole !== 'admin') {
        return res.status(400).json({ error: 'Master Admin privileges cannot be revoked.' });
      }

      const nowIso = new Date().toISOString();
      const updated = await updateDocRecord<UserDoc>('users', targetUid, {
        role: targetRole,
        isMasterAdmin: isMasterAdminUser(targetUser),
        updatedAt: nowIso,
      });

      if (targetRole === 'admin') {
        await setDocRecord('admins', targetUid, {
          uid: targetUid,
          email: targetUser.email || '',
          isMasterAdmin: isMasterAdminUser(targetUser),
          grantedBy: req.authUser!.email || req.authUser!.uid,
          updatedAt: nowIso,
        });
      } else {
        await deleteDocRecord('admins', targetUid).catch(() => false);
      }

      return res.json({
        ok: true,
        user: updated ? sanitizePublicUser(updated) : sanitizePublicUser({ ...targetUser, role: targetRole }),
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Unable to update user admin role.' });
    }
  }
);

marketplaceRouter.patch(
  '/admin/ads/:adId',
  authenticateJwt,
  requireRole('admin'),
  async (req, res) => {
    try {
      const adId = String(req.params.adId || '').trim();
      const status = req.body?.status;
      if (status !== 'active' && status !== 'paused') {
        return res.status(400).json({ error: 'Status must be "active" or "paused".' });
      }
      const updated = await updateDocRecord<AdvertisementDoc>('advertisements', adId, {
        status,
        updatedAt: new Date().toISOString(),
      });
      if (!updated) return res.status(404).json({ error: 'Advertisement not found.' });
      return res.json({ ok: true, ad: updated });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Could not update ad status.' });
    }
  }
);
