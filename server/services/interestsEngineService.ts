import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { listDocs, updateDocRecord } from '../db/firestoreStore.ts';
import { getAdScrollSlotMultiplier } from '../../src/utils/adPricing.ts';
import type {
  AdvertisementDoc,
  UserDoc,
  UserInterestsProfile,
} from '../types/ats.ts';

function getAdOptOutHmacSecret(): string {
  const envSecret = process.env.JWT_SECRET?.trim() || process.env.AD_OPT_OUT_SECRET?.trim();
  if (envSecret) return envSecret;
  try {
    const keyDir = path.resolve(process.cwd(), '.data');
    const keyPath = path.join(keyDir, 'ad_optout_hmac.key');
    if (fs.existsSync(keyPath)) {
      const existing = fs.readFileSync(keyPath, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    fs.mkdirSync(keyDir, { recursive: true });
    const created = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(keyPath, created, { mode: 0o600 });
    return created;
  } catch {
    return 'spana-default-hmac-fallback-key';
  }
}

export function createAdOptOutToken(uid: string, email: string): string {
  const secret = getAdOptOutHmacSecret();
  return crypto
    .createHmac('sha256', secret)
    .update(`${uid}:${String(email || '').trim().toLowerCase()}:ad_opt_out`)
    .digest('hex');
}

export function verifyAdOptOutToken(uid: string, email: string, token: string): boolean {
  const cleanToken = String(token || '').trim();
  if (!cleanToken || !uid || !email) return false;
  const expected = createAdOptOutToken(uid, email);
  const a = Buffer.from(cleanToken, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export const AD_DURATIONS = [7, 14, 30, 90] as const;
export type AdDurationDays = (typeof AD_DURATIONS)[number];
export type AdPlacement = 'explore' | 'apply' | 'both';

const INDUSTRY_KEYWORDS: Array<{ category: string; pattern: RegExp }> = [
  { category: 'Tech & Telecoms', pattern: /\b(software|developer|engineer|it\b|data|cloud|devops|cyber|network|telecom|react|python|typescript|sql|helpdesk|support)\b/i },
  { category: 'Banking & Finance', pattern: /\b(finance|accounting|accountant|audit|tax|bank|bookkeeper|payroll|fintech|credit|treasury|bcom|ca\(sa\)|saica)\b/i },
  { category: 'Mining, Trade & Industrial', pattern: /\b(mining|millwright|artisan|electrician|fitter|turner|welder|mechanic|boiler|safety|sheq|nated|n[1-6]|plant|engineering|diesel)\b/i },
  { category: 'Retail & Hospitality', pattern: /\b(retail|cashier|store|merchandising|hospitality|chef|waiter|hotel|barista|sales assistant|customer service|fmcg)\b/i },
  { category: 'Logistics & Transport', pattern: /\b(logistics|driver|code\s*10|code\s*14|prdp|forklift|supply chain|warehouse|fleet|courier|dispatch|transport)\b/i },
  { category: 'Healthcare', pattern: /\b(nurse|nursing|medical|pharmacy|pharmacist|clinic|health|caregiver|hpcsa|sanc|dental|paramedic)\b/i },
  { category: 'Construction & Civil', pattern: /\b(construction|civil|quantity surveyor|architect|site manager|bricklayer|plumber|carpenter|foreman|project manager)\b/i },
  { category: 'Administration & Sales', pattern: /\b(admin|administrator|receptionist|secretary|pa\b|office|sales|marketing|representative|account manager|hr\b|human resources|recruitment)\b/i },
  { category: 'Education & Training', pattern: /\b(teacher|educator|lecturer|tutor|facilitator|assessor|moderator|seta|training|learnership|early childhood)\b/i },
  { category: 'Security & Safety', pattern: /\b(security|psira|guard|patrol|armed response|ohs|hse|safety officer|firefighter)\b/i },
  { category: 'Government & Municipal', pattern: /\b(municipality|public sector|government|department|dpsa|clerk|policy|civic|inspector)\b/i },
];

const SA_PROVINCE_MATCHERS: Array<{ province: string; pattern: RegExp }> = [
  { province: 'Gauteng', pattern: /\b(gauteng|johannesburg|joburg|jhb|pretoria|tshwane|sandton|midrand|centurion|soweto|benoni|boksburg|kempton|germiston|roodepoort|randburg|ekurhuleni)\b/i },
  { province: 'Western Cape', pattern: /\b(western cape|cape town|stellenbosch|paarl|george|mossel bay|bellville|somerset west|worcester)\b/i },
  { province: 'KwaZulu-Natal', pattern: /\b(kwazulu|kzn|durban|umhlanga|pietermaritzburg|richards bay|newcastle|ballito|pinetown)\b/i },
  { province: 'Limpopo', pattern: /\b(limpopo|polokwane|phalaborwa|tzaneen|thohoyandou|mokopane|lephalale|burgersfort|makhado)\b/i },
  { province: 'Eastern Cape', pattern: /\b(eastern cape|gqeberha|port elizabeth|east london|makhanda|mthatha|kariega)\b/i },
  { province: 'Mpumalanga', pattern: /\b(mpumalanga|mbombela|nelspruit|witbank|emalahleni|secunda|middelburg)\b/i },
  { province: 'Free State', pattern: /\b(free state|bloemfontein|welkom|sasolburg|bethlehem|kroonstad)\b/i },
  { province: 'North West', pattern: /\b(north west|rustenburg|mahikeng|klerksdorp|potchefstroom|brits)\b/i },
  { province: 'Northern Cape', pattern: /\b(northern cape|kimberley|upington|kuruman|kathu)\b/i },
];

export function sanitizeSafeExternalHttpUrl(rawUrl?: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(normalized);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString().slice(0, 600);
    }
  } catch {
    return '';
  }
  return '';
}

function collectSkillsFromResume(resume: Record<string, any>): string[] {
  const rawSkills = resume?.skills;
  if (Array.isArray(rawSkills)) {
    return rawSkills.map((s) => String(s || '').trim()).filter(Boolean);
  }
  if (rawSkills && typeof rawSkills === 'object') {
    return [
      ...(Array.isArray(rawSkills.technical) ? rawSkills.technical : []),
      ...(Array.isArray(rawSkills.tools) ? rawSkills.tools : []),
      ...(Array.isArray(rawSkills.soft) ? rawSkills.soft : []),
      ...Object.keys(rawSkills.levels && typeof rawSkills.levels === 'object' ? rawSkills.levels : {}),
    ]
      .map((s) => String(s || '').trim())
      .filter(Boolean);
  }
  return [];
}

export function extractUserInterests(
  user?: UserDoc | null
): UserInterestsProfile {
  const resume =
    user?.savedProgress?.resume && typeof user.savedProgress.resume === 'object'
      ? (user.savedProgress.resume as Record<string, any>)
      : {};
  const pInfo =
    resume.personalInfo && typeof resume.personalInfo === 'object'
      ? (resume.personalInfo as Record<string, any>)
      : {};

  const experiences = Array.isArray(resume.experience) ? resume.experience : [];
  const educations = Array.isArray(resume.education) ? resume.education : [];
  const skills = collectSkillsFromResume(resume);
  const certs = [
    ...(Array.isArray(resume.certificationsGeneral) ? resume.certificationsGeneral : []),
    ...(Array.isArray(resume.certificationsTools) ? resume.certificationsTools : []),
    ...(Array.isArray(resume.certificationsWorkplace) ? resume.certificationsWorkplace : []),
    ...(Array.isArray(resume.certifications) ? resume.certifications : []),
    ...(Array.isArray(user?.certificates) ? user!.certificates.map((c) => c.title) : []),
  ]
    .map((c) => String(c || '').trim())
    .filter(Boolean);

  const rawTextParts = [
    pInfo.title,
    resume.summary,
    ...experiences.map((e: any) => `${e?.role || ''} ${e?.company || ''} ${(e?.highlights || []).join(' ')}`),
    ...educations.map((ed: any) => `${ed?.degree || ''} ${ed?.stream || ''} ${ed?.level || ''} ${ed?.highestLevelObtained || ''}`),
    ...skills,
    ...certs,
  ]
    .map((part) => String(part || '').trim())
    .filter(Boolean);

  const combinedText = rawTextParts.join(' ');
  const categories = new Set<string>();
  for (const rule of INDUSTRY_KEYWORDS) {
    if (rule.pattern.test(combinedText)) {
      categories.add(rule.category);
    }
  }

  const provinces = new Set<string>();
  const locText = `${pInfo.city || ''} ${pInfo.location || ''}`;
  for (const rule of SA_PROVINCE_MATCHERS) {
    if (rule.pattern.test(locText)) {
      provinces.add(rule.province);
    }
  }

  const keywordTokens = new Set<string>();
  const seedKeywords = [
    pInfo.title,
    ...experiences.slice(0, 4).map((e: any) => e?.role),
    ...skills.slice(0, 14),
    ...certs.slice(0, 8),
    ...educations.slice(0, 4).map((ed: any) => ed?.degree || ed?.stream),
  ];

  for (const phrase of seedKeywords) {
    const clean = String(phrase || '').trim();
    if (!clean) continue;
    keywordTokens.add(clean.toLowerCase());
    for (const word of clean.toLowerCase().split(/[^a-z0-9+#/]+/)) {
      if (word.length >= 3 && !['and', 'the', 'for', 'with', 'certificate', 'diploma', 'degree'].includes(word)) {
        keywordTokens.add(word);
      }
    }
  }

  return {
    categories: Array.from(categories).slice(0, 12),
    keywords: Array.from(keywordTokens).slice(0, 40),
    provinces: Array.from(provinces),
    updatedAt: new Date().toISOString(),
  };
}

export async function calculateFrequentUsersMetrics(): Promise<{
  registeredUsersCount: number;
  frequentUsersCount: number;
  activeCvUsersCount: number;
  computedAt: string;
}> {
  const users = await listDocs<UserDoc>('users');
  const nowMs = Date.now();
  let registeredUsersCount = 0;
  let frequentUsersCount = 0;
  let activeCvUsersCount = 0;

  for (const u of users) {
    if (!u || !u.uid) continue;
    registeredUsersCount += 1;

    const activityTs = Math.max(
      Date.parse(u.lastOnlineAt || '') || 0,
      Date.parse(u.updatedAt || '') || 0,
      Date.parse(u.createdAt || '') || 0
    );
    if (activityTs > 0 && nowMs - activityTs <= THIRTY_DAYS_MS) {
      frequentUsersCount += 1;
    }
    if (u.savedProgress && typeof u.savedProgress === 'object' && (u.savedProgress as any).resume) {
      activeCvUsersCount += 1;
    }
  }

  return {
    registeredUsersCount,
    frequentUsersCount,
    activeCvUsersCount,
    computedAt: new Date(nowMs).toISOString(),
  };
}

export function computeDynamicAdPriceZar(params: {
  frequentUsersCount: number;
  durationDays: number;
  placement: AdPlacement;
  slotPosition?: number;
}): {
  priceZar: number;
  dailyBaseRateZar: number;
  discountPercent: number;
  slotPosition: number;
  slotDiscountPercent: number;
  effectiveFrequentUsers: number;
} {
  const effectiveFrequentUsers = Math.max(1, Math.round(params.frequentUsersCount));
  // Transparent frequent-user pricing:
  // R15 platform floor + R0.75 per 30-day frequent active user per day for single feed; 1.6x for Explore + Apply
  const singleDailyRate = Math.max(15, Math.round(12 + effectiveFrequentUsers * 0.75));
  const placementMultiplier = params.placement === 'both' ? 1.6 : 1;
  const dailyBaseRateZar = Math.round(singleDailyRate * placementMultiplier);

  const duration = Math.max(1, Math.min(365, Math.round(params.durationDays || 7)));
  const discountFactor =
    duration >= 90 ? 0.65 : duration >= 30 ? 0.78 : duration >= 14 ? 0.9 : 1;
  const discountPercent = Math.round((1 - discountFactor) * 100);

  const slotPosition = Math.max(1, Math.round(Number(params.slotPosition) || 1));
  const slotMultiplier = getAdScrollSlotMultiplier(slotPosition);
  const slotDiscountPercent = Math.max(0, Math.round((1 - slotMultiplier) * 100));

  const priceZar = Math.max(
    10,
    Math.round(dailyBaseRateZar * duration * discountFactor * slotMultiplier)
  );

  return {
    priceZar,
    dailyBaseRateZar,
    discountPercent,
    slotPosition,
    slotDiscountPercent,
    effectiveFrequentUsers,
  };
}

export async function getAdSlotPricingSnapshot(): Promise<{
  registeredUsersCount: number;
  frequentUsersCount: number;
  activeCvUsersCount: number;
  pricingFormulaDescription: string;
  plans: Array<{
    durationDays: number;
    label: string;
    explorePriceZar: number;
    applyPriceZar: number;
    bothPriceZar: number;
    discountPercent: number;
  }>;
}> {
  const metrics = await calculateFrequentUsersMetrics();
  const plans = AD_DURATIONS.map((durationDays) => {
    const explore = computeDynamicAdPriceZar({
      frequentUsersCount: metrics.frequentUsersCount,
      durationDays,
      placement: 'explore',
      slotPosition: 1,
    });
    const apply = computeDynamicAdPriceZar({
      frequentUsersCount: metrics.frequentUsersCount,
      durationDays,
      placement: 'apply',
      slotPosition: 1,
    });
    const both = computeDynamicAdPriceZar({
      frequentUsersCount: metrics.frequentUsersCount,
      durationDays,
      placement: 'both',
      slotPosition: 1,
    });
    return {
      durationDays,
      label: durationDays === 7 ? '7 Days' : durationDays === 14 ? '14 Days' : durationDays === 30 ? '30 Days' : '90 Days',
      explorePriceZar: explore.priceZar,
      applyPriceZar: apply.priceZar,
      bothPriceZar: both.priceZar,
      discountPercent: explore.discountPercent,
    };
  });

  return {
    registeredUsersCount: metrics.registeredUsersCount,
    frequentUsersCount: metrics.frequentUsersCount,
    activeCvUsersCount: metrics.activeCvUsersCount,
    pricingFormulaDescription:
      'Pricing scales with 30-day frequent active job seekers (R12 base + R0.75/user/day), multi-week discounts, and progressively cheaper rates the further down the feed the ad strip appears.',
    plans,
  };
}

export function scoreAdForInterests(
  ad: Pick<AdvertisementDoc, 'headline' | 'body' | 'companyName' | 'targetCategories' | 'targetProvinces' | 'targetKeywords'>,
  interests: UserInterestsProfile,
  searchContext?: { q?: string; province?: string; industry?: string }
): number {
  let score = 10; // baseline relevance so active ads still show when user has sparse profile

  const adCats = Array.isArray(ad.targetCategories) ? ad.targetCategories.map((c) => c.toLowerCase()) : [];
  const adProvs = Array.isArray(ad.targetProvinces) ? ad.targetProvinces.map((p) => p.toLowerCase()) : [];
  const adText = `${ad.headline} ${ad.body} ${ad.companyName} ${(ad.targetKeywords || []).join(' ')}`.toLowerCase();

  for (const cat of interests.categories) {
    if (adCats.some((c) => c === 'all' || c.includes(cat.toLowerCase()) || cat.toLowerCase().includes(c))) {
      score += 25;
    } else if (adText.includes(cat.toLowerCase().split(' ')[0])) {
      score += 10;
    }
  }

  for (const prov of interests.provinces) {
    if (adProvs.some((p) => p === 'all' || p === 'south africa' || p.includes(prov.toLowerCase()))) {
      score += 18;
    }
  }

  let kwHits = 0;
  for (const kw of interests.keywords) {
    if (kw.length >= 3 && adText.includes(kw)) {
      kwHits += 1;
      if (kwHits >= 5) break;
    }
  }
  score += kwHits * 8;

  if (searchContext?.industry && searchContext.industry !== 'All') {
    const indLower = searchContext.industry.toLowerCase();
    if (adCats.some((c) => c === 'all' || c.includes(indLower))) score += 20;
  }
  if (searchContext?.province && searchContext.province !== 'All') {
    const provLower = searchContext.province.toLowerCase();
    if (adProvs.some((p) => p === 'all' || p.includes(provLower))) score += 16;
  }
  if (searchContext?.q && searchContext.q.trim().length >= 2) {
    const qLower = searchContext.q.trim().toLowerCase();
    if (adText.includes(qLower)) score += 24;
  }

  return score;
}

export async function getTargetedAds(params: {
  user?: UserDoc | null;
  placement: 'explore' | 'apply';
  q?: string;
  province?: string;
  industry?: string;
}): Promise<{
  adOptOut: boolean;
  ads: Array<AdvertisementDoc & { relevanceScore: number }>;
}> {
  if (params.user?.adOptOut) {
    return { adOptOut: true, ads: [] };
  }

  const { promoteExpiredAndQueuedReplacementAds } = await import('./adBiddingService.ts');
  await promoteExpiredAndQueuedReplacementAds().catch(() => 0);

  const nowMs = Date.now();
  const allAds = await listDocs<AdvertisementDoc>('advertisements');
  const activeAds: AdvertisementDoc[] = [];

  for (const ad of allAds) {
    if (!ad || ad.status !== 'active') continue;
    if (ad.endsAt && Date.parse(ad.endsAt) < nowMs) {
      await updateDocRecord<AdvertisementDoc>('advertisements', ad.adId, { status: 'expired' }).catch(() => null);
      continue;
    }
    if (ad.placement !== params.placement && ad.placement !== 'both') continue;
    activeAds.push(ad);
  }

  if (activeAds.length === 0) {
    return { adOptOut: false, ads: [] };
  }

  const interests = extractUserInterests(params.user);

  const scored = activeAds
    .map((ad) => ({
      ...ad,
      relevanceScore: scoreAdForInterests(ad, interests, {
        q: params.q,
        province: params.province,
        industry: params.industry,
      }),
    }))
    .sort((a, b) => b.relevanceScore - a.relevanceScore || Date.parse(b.createdAt) - Date.parse(a.createdAt));

  return { adOptOut: false, ads: scored };
}
