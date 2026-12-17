import { GoogleGenAI, type GenerateContentParameters, type GenerateContentResponse } from '@google/genai';

interface ModelQuotaRule {
  maxPerMinuteInteractive: number;
  maxPerMinuteBackground: number;
  minSpacingBackgroundMs: number;
}

interface CooldownEntry {
  until: number;
  reason: 'rpm_quota' | 'daily_quota' | 'transient_503';
  hitAt: number;
}

const DEFAULT_RULE: ModelQuotaRule = {
  maxPerMinuteInteractive: 6,
  maxPerMinuteBackground: 2,
  minSpacingBackgroundMs: 12_000,
};

const MODEL_RULES: Record<string, ModelQuotaRule> = {
  'gemini-4-hydrogen': {
    // Free tier enforces strict RPM on gemini-4-hydrogen; reserve headroom for interactive calls
    maxPerMinuteInteractive: 4,
    maxPerMinuteBackground: 1,
    minSpacingBackgroundMs: 35_000,
  },
  'gemini-3.5-flash-lite': {
    maxPerMinuteInteractive: 18,
    maxPerMinuteBackground: 3,
    minSpacingBackgroundMs: 10_000,
  },
  'gemini-3.8-flash-lite-tts': {
    maxPerMinuteInteractive: 8,
    maxPerMinuteBackground: 1,
    minSpacingBackgroundMs: 15_000,
  },
  'gemini-3.8-flash-tts': {
    maxPerMinuteInteractive: 6,
    maxPerMinuteBackground: 1,
    minSpacingBackgroundMs: 20_000,
  },
  'gemini-embedding-2': {
    maxPerMinuteInteractive: 30,
    maxPerMinuteBackground: 6,
    minSpacingBackgroundMs: 3_000,
  },
};

const modelCooldownInfo = new Map<string, CooldownEntry>();
const modelRequestHistory = new Map<string, number[]>();
const lastBackgroundCallAt = new Map<string, number>();
const lastCooldownLogAt = new Map<string, number>();
const billingDepletedCooldownByKey = new Map<string, { until: number; message: string; loggedAt: number }>();

const BILLING_COOLDOWN_MS = 45_000;
const BILLING_LOG_THROTTLE_MS = 60_000;

let freeKeyFingerprint = '';
let cachedPaidKey = '';
let cachedPaidClient: GoogleGenAI | null = null;
let cachedPaidTtsClient: GoogleGenAI | null = null;
let lastPaidOverflowLogAt = 0;
let activeTierMode: 'free' | 'paid' = 'free';

function hashKeyFingerprint(rawKey: string): string {
  const clean = rawKey.trim();
  if (!clean) return 'none';
  let hash = 2166136261;
  for (let i = 0; i < clean.length; i++) {
    hash ^= clean.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${clean.slice(0, 6)}:${clean.length}:${(hash >>> 0).toString(16)}`;
}

function getTierKeyFingerprint(client: GoogleGenAI | null | undefined, tier: 'free' | 'paid'): string {
  const clientKey =
    typeof (client as any)?.apiKey === 'string' && (client as any).apiKey.trim()
      ? (client as any).apiKey.trim()
      : '';
  if (clientKey) return `${tier}:${hashKeyFingerprint(clientKey)}`;
  const envKey =
    tier === 'paid'
      ? (process.env.GEMINI_PAID_API_KEY || process.env.GEMINI_API_KEY_PAID || '').trim()
      : (process.env.GEMINI_API_KEY || '').trim();
  return `${tier}:${hashKeyFingerprint(envKey)}`;
}

function getActiveBillingCooldown(keyFp: string, now: number = Date.now()): { until: number; message: string } | null {
  const entry = billingDepletedCooldownByKey.get(keyFp);
  if (!entry) return null;
  if (now >= entry.until) {
    billingDepletedCooldownByKey.delete(keyFp);
    return null;
  }
  return entry;
}

function markKeyBillingDepleted(keyFp: string, message: string): void {
  const now = Date.now();
  const prev = billingDepletedCooldownByKey.get(keyFp);
  const shouldLog = !prev || now - prev.loggedAt > BILLING_LOG_THROTTLE_MS;
  billingDepletedCooldownByKey.set(keyFp, {
    until: now + BILLING_COOLDOWN_MS,
    message:
      message ||
      'HTTP 402: Gemini API prepayment credits are depleted. Top up credits at https://ai.studio/projects or update your API key in Settings > Secrets.',
    loggedAt: shouldLog ? now : prev?.loggedAt || now,
  });
  if (shouldLog) {
    console.info(
      `[GeminiQuotaGuard] API key (${keyFp}) returned 402 prepayment credits depleted; pausing upstream retries for 45s or until key/billing updates.`
    );
  }
}

function ensureFreeKeyFingerprintFresh(): void {
  const freeKey = (process.env.GEMINI_API_KEY || '').trim();
  const fp = freeKey ? `${freeKey.slice(0, 6)}:${freeKey.length}` : 'none';
  if (freeKeyFingerprint && fp !== freeKeyFingerprint) {
    for (const key of Array.from(modelCooldownInfo.keys())) {
      if (!key.startsWith('paid:')) modelCooldownInfo.delete(key);
    }
    for (const key of Array.from(modelRequestHistory.keys())) {
      if (!key.startsWith('paid:')) modelRequestHistory.delete(key);
    }
    for (const key of Array.from(lastBackgroundCallAt.keys())) {
      if (!key.startsWith('paid:')) lastBackgroundCallAt.delete(key);
    }
    activeTierMode = 'free';
  }
  freeKeyFingerprint = fp;
}

/**
 * Clears expired cooldown entries and returns true if a cooldown just finished
 * (signaling that free tier quota has reset and can cycle back to Stage 1).
 */
export function syncCooldownIfExpired(quotaKey: string, now: number = Date.now()): boolean {
  ensureFreeKeyFingerprintFresh();
  const entry = modelCooldownInfo.get(quotaKey);
  if (!entry) return false;
  if (now >= entry.until) {
    modelCooldownInfo.delete(quotaKey);
    if (!quotaKey.startsWith('paid:')) {
      if (activeTierMode === 'paid') {
        activeTierMode = 'free';
      }
      console.info(
        `[GeminiQuotaGuard] Free tier reset window reached for ${quotaKey} (${entry.reason}); cycling back to free tier.`
      );
    }
    return true;
  }
  return false;
}

let cachedFreeKey = '';
let cachedFreeClient: GoogleGenAI | null = null;

/**
 * Shared singleton Gemini client for the configured free-tier GEMINI_API_KEY (or null when unconfigured).
 */
export function getSharedGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  if (apiKey !== cachedFreeKey) {
    cachedFreeKey = apiKey;
    cachedFreeClient = null;
  }
  if (!cachedFreeClient) {
    cachedFreeClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedFreeClient;
}

/**
 * Returns the primary Gemini client (free key or paid fallback), throwing a friendly error if none is configured.
 */
export function requireSharedGeminiClient(): GoogleGenAI {
  const primary = getSharedGeminiClient();
  if (primary) return primary;
  const paidFallback = getPaidGeminiAiClient();
  if (paidFallback) return paidFallback;
  throw new Error('Optional AI enhancement not configured; using local builder mode.');
}

/**
 * Optional paid overflow client (GEMINI_PAID_API_KEY or GEMINI_API_KEY_PAID).
 * Used ONLY after free-tier quota limits are reached, and automatically yielded
 * back to the free tier as soon as the free-tier cooldown/reset expires.
 */
export function getPaidGeminiAiClient(opts?: { apiVersion?: string }): GoogleGenAI | null {
  const paidKey = (
    process.env.GEMINI_PAID_API_KEY ||
    process.env.GEMINI_API_KEY_PAID ||
    ''
  ).trim();
  const freeKey = (process.env.GEMINI_API_KEY || '').trim();

  if (!paidKey || paidKey === 'MY_GEMINI_API_KEY' || paidKey === freeKey) {
    return null;
  }

  if (paidKey !== cachedPaidKey) {
    cachedPaidKey = paidKey;
    cachedPaidClient = null;
    cachedPaidTtsClient = null;
    for (const key of Array.from(modelCooldownInfo.keys())) {
      if (key.startsWith('paid:')) modelCooldownInfo.delete(key);
    }
  }

  if (opts?.apiVersion === 'v1beta') {
    if (!cachedPaidTtsClient) {
      cachedPaidTtsClient = new GoogleGenAI({
        apiKey: paidKey,
        apiVersion: 'v1beta',
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
    }
    return cachedPaidTtsClient;
  }

  if (!cachedPaidClient) {
    cachedPaidClient = new GoogleGenAI({
      apiKey: paidKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedPaidClient;
}

export function isBillingDepletedError(err: unknown): boolean {
  const msg = String((err as any)?.message || err || '').toLowerCase();
  const status = Number((err as any)?.status || (err as any)?.code || (err as any)?.response?.status || 0);
  return (
    status === 402 ||
    Boolean((err as any)?.billingDepleted) ||
    msg.includes('prepayment') ||
    msg.includes('credits are depleted') ||
    msg.includes('billing#prepayment') ||
    /\b402\b/.test(msg)
  );
}

export function isRateLimitError(err: unknown): boolean {
  if (isBillingDepletedError(err)) return false;
  const msg = String((err as any)?.message || err || '').toLowerCase();
  const status = Number((err as any)?.status || (err as any)?.code || (err as any)?.response?.status || 0);
  return (
    status === 429 ||
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('rate_limit') ||
    msg.includes('too many requests')
  );
}

export function isTransientUnavailableError(err: unknown): boolean {
  const msg = String((err as any)?.message || err || '').toLowerCase();
  const status = Number((err as any)?.status || (err as any)?.code || 0);
  return (
    status === 503 ||
    msg.includes('503') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('overloaded')
  );
}

export function parseRetryDelayMs(err: unknown): number | null {
  const msg = String((err as any)?.message || err || '');

  // Check JSON "retryDelay": "42s" or "1.5s"
  const delayJsonMatch = msg.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i);
  if (delayJsonMatch) {
    const secs = Number(delayJsonMatch[1]);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.ceil(secs * 1000) + 1_500;
    }
  }

  // Check "retry in 1h2m3s" or "retry in 45s"
  const retryInMatch = msg.match(/retry in\s+(?:(\d+)h)?(?:(\d+)m)?(\d+(?:\.\d+)?)s/i);
  if (retryInMatch) {
    const hours = Number(retryInMatch[1] || 0);
    const mins = Number(retryInMatch[2] || 0);
    const secs = Number(retryInMatch[3] || 0);
    const totalSecs = hours * 3600 + mins * 60 + secs;
    if (Number.isFinite(totalSecs) && totalSecs > 0) {
      return Math.ceil(totalSecs * 1000) + 1_500;
    }
  }

  return null;
}

export function isDailyQuotaError(err: unknown): boolean {
  const msg = String((err as any)?.message || err || '');
  if (
    /\b(FreeTier|PerDay|RequestsPerDay|GenerateRequestsPerDay|daily|RPD|limit\s*:\s*0)\b/i.test(msg)
  ) {
    return true;
  }
  const parsedMs = parseRetryDelayMs(err);
  return parsedMs !== null && parsedMs >= 180_000;
}

/**
 * Gemini API daily free-tier quotas reset at midnight US Pacific Time (America/Los_Angeles).
 */
export function msUntilNextPacificMidnight(nowDate: Date = new Date()): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(nowDate);
    const getPart = (t: string) => Number(parts.find((p) => p.type === t)?.value || 0);
    const hour = getPart('hour') % 24;
    const minute = getPart('minute');
    const second = getPart('second');
    const elapsedTodaySecs = hour * 3600 + minute * 60 + second;
    const remainingSecs = Math.max(60, 86_400 - elapsedTodaySecs + 30);
    return Math.min(24 * 3600 * 1000 + 60_000, remainingSecs * 1000);
  } catch {
    // Fallback: 6 hours if timezone formatting fails in constrained environments
    return 6 * 3600 * 1000;
  }
}

export function markModelCooldown(model: string, err: unknown, quotaKey = model): number {
  ensureFreeKeyFingerprintFresh();
  const isTransient = isTransientUnavailableError(err) && !isRateLimitError(err);
  const parsedMs = parseRetryDelayMs(err);
  const daily = !isTransient && isDailyQuotaError(err);

  let delayMs: number;
  let reason: CooldownEntry['reason'];
  if (isTransient) {
    delayMs = 15_000;
    reason = 'transient_503';
  } else if (daily) {
    // Wait until either the explicit server retryDelay (capped at 24h) or midnight Pacific Time reset
    delayMs =
      parsedMs !== null && parsedMs >= 180_000
        ? Math.min(24 * 3600 * 1000 + 60_000, parsedMs)
        : msUntilNextPacificMidnight();
    reason = 'daily_quota';
  } else {
    delayMs = Math.min(65_000, Math.max(8_000, parsedMs ?? 25_000));
    reason = 'rpm_quota';
  }

  const now = Date.now();
  const until = now + delayMs;
  const prev = modelCooldownInfo.get(quotaKey)?.until || 0;
  if (until > prev) {
    modelCooldownInfo.set(quotaKey, { until, reason, hitAt: now });
  }

  const lastLog = lastCooldownLogAt.get(quotaKey) || 0;
  if (now - lastLog > 15_000) {
    lastCooldownLogAt.set(quotaKey, now);
    const secs = Math.ceil(delayMs / 1000);
    const formattedWait = secs >= 3600 ? `${(secs / 3600).toFixed(1)}h` : `${secs}s`;
    console.info(
      `[GeminiQuotaGuard] Pausing ${quotaKey} calls for ${formattedWait} due to upstream ${
        reason === 'transient_503'
          ? '503 high demand'
          : reason === 'daily_quota'
          ? 'daily quota limit (until reset)'
          : 'RPM quota'
      }.`
    );
  }
  return delayMs;
}

function pruneHistory(quotaKey: string, now: number): number[] {
  const arr = (modelRequestHistory.get(quotaKey) || []).filter((ts) => now - ts < 62_000);
  modelRequestHistory.set(quotaKey, arr);
  return arr;
}

export function canCallModelNow(model: string, isBackground: boolean, quotaKey = model): boolean {
  const now = Date.now();
  syncCooldownIfExpired(quotaKey, now);
  const cooldownUntil = modelCooldownInfo.get(quotaKey)?.until || 0;
  if (now < cooldownUntil) return false;

  const isPaidBucket = quotaKey.startsWith('paid:');
  const rule = MODEL_RULES[model] || DEFAULT_RULE;
  const history = pruneHistory(quotaKey, now);

  if (isBackground) {
    const bgLimit = isPaidBucket ? Math.max(rule.maxPerMinuteBackground * 2, 4) : rule.maxPerMinuteBackground;
    if (history.length >= bgLimit) return false;
    const minSpacing = isPaidBucket ? Math.min(rule.minSpacingBackgroundMs, 4_000) : rule.minSpacingBackgroundMs;
    const lastBg = lastBackgroundCallAt.get(quotaKey) || 0;
    if (now - lastBg < minSpacing) return false;
  } else {
    const limit = isPaidBucket ? Math.max(rule.maxPerMinuteInteractive * 2, 20) : rule.maxPerMinuteInteractive;
    if (history.length >= limit) return false;
  }

  return true;
}

export function recordModelInvocation(quotaKey: string, isBackground: boolean): void {
  const now = Date.now();
  const history = pruneHistory(quotaKey, now);
  history.push(now);
  modelRequestHistory.set(quotaKey, history);
  if (isBackground) {
    lastBackgroundCallAt.set(quotaKey, now);
  }
}

export function isModelCoolingDown(quotaKey: string): boolean {
  const now = Date.now();
  syncCooldownIfExpired(quotaKey, now);
  return now < (modelCooldownInfo.get(quotaKey)?.until || 0);
}

export function resetGeminiQuotaGuardStateForTests(): void {
  modelCooldownInfo.clear();
  modelRequestHistory.clear();
  lastBackgroundCallAt.clear();
  lastCooldownLogAt.clear();
  billingDepletedCooldownByKey.clear();
  freeKeyFingerprint = '';
  cachedPaidKey = '';
  cachedPaidClient = null;
  cachedPaidTtsClient = null;
  lastPaidOverflowLogAt = 0;
  activeTierMode = 'free';
}

export function getGeminiQuotaTierStatus(): {
  activeTier: 'free' | 'paid';
  paidKeyConfigured: boolean;
  coolingDownBuckets: Array<{ quotaKey: string; reason: CooldownEntry['reason']; resetsAtIso: string }>;
} {
  const now = Date.now();
  for (const key of Array.from(modelCooldownInfo.keys())) {
    syncCooldownIfExpired(key, now);
  }
  const coolingDownBuckets = Array.from(modelCooldownInfo.entries()).map(([quotaKey, entry]) => ({
    quotaKey,
    reason: entry.reason,
    resetsAtIso: new Date(entry.until).toISOString(),
  }));
  return {
    activeTier: activeTierMode,
    paidKeyConfigured: Boolean(getPaidGeminiAiClient()),
    coolingDownBuckets,
  };
}

export interface QuotaGuardedCallOptions {
  ai: GoogleGenAI;
  models: string[];
  isBackground: boolean;
  quotaBucketSuffix?: string;
  paidAi?: GoogleGenAI | null;
  paidModels?: string[];
  allowPaidOverflow?: boolean;
  timeoutMs?: number;
  maxAttemptsPerModel?: number;
  adaptParams?: (
    req: Omit<GenerateContentParameters, 'model'>,
    model: string
  ) => Omit<GenerateContentParameters, 'model'>;
  buildRequest: (model: string) => Omit<GenerateContentParameters, 'model'>;
}

export interface QuotaGuardedCallResult {
  response: GenerateContentResponse | null;
  modelUsed: string | null;
  tierUsed?: 'free' | 'paid';
  rateLimited: boolean;
  billingDepleted?: boolean;
  lastError?: string;
}

async function runWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  if (!timeoutMs || timeoutMs <= 0) return promise;
  let timerId: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timerId = setTimeout(() => reject(new Error(`AI request timeout after ${timeoutMs}ms`)), timeoutMs);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timerId) clearTimeout(timerId);
  }
}

/**
 * Coordinates Gemini API calls across services to exhaust free-tier limits first,
 * seamlessly switch to paid overflow (GEMINI_PAID_API_KEY / GEMINI_API_KEY_PAID)
 * when free limits deplete, and automatically cycle back to the free tier once
 * the RPM or daily reset window expires.
 */
export async function generateContentWithQuotaGuard(
  opts: QuotaGuardedCallOptions
): Promise<QuotaGuardedCallResult> {
  ensureFreeKeyFingerprintFresh();
  let sawRateLimit = false;
  let sawBillingDepleted = false;
  let lastTransientErr: unknown = null;
  let lastErrorMsg: string | undefined;

  const canFailoverToPaid =
    opts.allowPaidOverflow !== false &&
    (!opts.isBackground || process.env.GEMINI_BACKGROUND_PAID_OVERFLOW !== 'false');
  const paidClient = canFailoverToPaid
    ? opts.paidAi !== undefined
      ? opts.paidAi
      : getPaidGeminiAiClient()
    : null;

  const runLoop = async (
    client: GoogleGenAI,
    models: string[],
    tier: 'free' | 'paid'
  ): Promise<QuotaGuardedCallResult | null> => {
    const keyFp = getTierKeyFingerprint(client, tier);
    const activeBillingCooldown = getActiveBillingCooldown(keyFp);
    if (activeBillingCooldown) {
      sawBillingDepleted = true;
      lastErrorMsg = activeBillingCooldown.message;
      return null;
    }

    for (let mIdx = 0; mIdx < models.length; mIdx++) {
      const model = models[mIdx];
      const baseKey = opts.quotaBucketSuffix ? `${model}:${opts.quotaBucketSuffix}` : model;
      const quotaKey = tier === 'paid' ? `paid:${baseKey}` : baseKey;

      if (!canCallModelNow(model, opts.isBackground, quotaKey)) {
        if (isModelCoolingDown(quotaKey)) {
          sawRateLimit = true;
          lastErrorMsg = `${quotaKey} cooling down`;
        } else {
          sawRateLimit = true;
          lastErrorMsg = `${quotaKey} local RPM window full`;
        }
        continue;
      }

      const isFinalCandidateOverall =
        mIdx === models.length - 1 && (tier === 'paid' || !paidClient);
      const maxAttempts = opts.maxAttemptsPerModel ?? (isFinalCandidateOverall ? 2 : 1);

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          recordModelInvocation(quotaKey, opts.isBackground);
          const rawReq = opts.buildRequest(model);
          const reqBody = opts.adaptParams ? opts.adaptParams(rawReq, model) : rawReq;
          const callPromise = client.models.generateContent({
            model,
            ...reqBody,
          });
          const response = await runWithTimeout(callPromise, opts.timeoutMs ?? 0);
          billingDepletedCooldownByKey.delete(keyFp);
          if (tier === 'free') {
            if (activeTierMode === 'paid') {
              activeTierMode = 'free';
              console.info(`[GeminiQuotaGuard] Free tier recovered; resumed primary free-tier routing (${model}).`);
            }
          } else {
            activeTierMode = 'paid';
          }
          return { response, modelUsed: model, tierUsed: tier, rateLimited: false };
        } catch (err: any) {
          lastErrorMsg = String(err?.message || err || '').slice(0, 320);
          if (isBillingDepletedError(err)) {
            sawBillingDepleted = true;
            markKeyBillingDepleted(keyFp, lastErrorMsg);
            // Billing/prepayment depletion applies across all models on this API key; stop looping this tier cleanly without poisoning RPM cooldowns
            return null;
          }
          if (isRateLimitError(err)) {
            sawRateLimit = true;
            markModelCooldown(model, err, quotaKey);
            break;
          }
          if (isTransientUnavailableError(err) || /timeout|timed out/i.test(lastErrorMsg)) {
            lastTransientErr = err;
            markModelCooldown(model, err, quotaKey);
            if (attempt < maxAttempts) {
              await new Promise((r) => setTimeout(r, 700 * attempt));
              continue;
            }
            break;
          }
          throw err;
        }
      }
    }
    return null;
  };

  // Stage 1: Always try free tier first (automatically resumes when cooldown/reset window expires)
  const freeResult = await runLoop(opts.ai, opts.models, 'free');
  if (freeResult) return freeResult;

  // Stage 2: Seamlessly switch to paid tier ONLY after free limits/cooldowns, billing depletion on separate key, or temporary unavailability
  if (paidClient && (sawRateLimit || sawBillingDepleted || lastTransientErr)) {
    const costOptimizedPaidModels = Array.from(
      new Set(
        opts.paidModels && opts.paidModels.length > 0
          ? opts.paidModels
          : ['gemini-3.5-flash-lite', ...opts.models]
      )
    );
    activeTierMode = 'paid';
    if (Date.now() - lastPaidOverflowLogAt > 30_000) {
      lastPaidOverflowLogAt = Date.now();
      console.info(
        `[GeminiQuotaGuard] Primary key unavailable; switching seamlessly to paid tier (${costOptimizedPaidModels[0]}). Will cycle back automatically on reset.`
      );
    }
    const paidResult = await runLoop(paidClient, costOptimizedPaidModels, 'paid');
    if (paidResult) return paidResult;
  }

  if (lastTransientErr && !sawRateLimit && !sawBillingDepleted) {
    throw lastTransientErr;
  }

  return {
    response: null,
    modelUsed: null,
    rateLimited: sawRateLimit && !sawBillingDepleted,
    billingDepleted: sawBillingDepleted,
    lastError: lastErrorMsg,
  };
}

export interface EmbedQuotaGuardedOptions {
  ai: GoogleGenAI | null;
  contents: string[];
  model?: string;
  paidAi?: GoogleGenAI | null;
  isBackground?: boolean;
}

export async function embedContentWithQuotaGuard(opts: EmbedQuotaGuardedOptions): Promise<{
  embeddings: Array<{ values?: number[] }>;
  tierUsed?: 'free' | 'paid';
  rateLimited: boolean;
  billingDepleted?: boolean;
}> {
  ensureFreeKeyFingerprintFresh();
  const model = opts.model || 'gemini-embedding-2';
  const isBg = Boolean(opts.isBackground);
  let sawRateLimit = false;
  let sawBillingDepleted = false;

  const tryEmbed = async (client: GoogleGenAI, tier: 'free' | 'paid') => {
    const keyFp = getTierKeyFingerprint(client, tier);
    const activeBillingCooldown = getActiveBillingCooldown(keyFp);
    if (activeBillingCooldown) {
      sawBillingDepleted = true;
      return null;
    }

    const quotaKey = tier === 'paid' ? `paid:${model}` : model;
    if (!canCallModelNow(model, isBg, quotaKey)) {
      sawRateLimit = true;
      return null;
    }
    try {
      recordModelInvocation(quotaKey, isBg);
      const res = await client.models.embedContent({
        model,
        contents: opts.contents,
      });
      billingDepletedCooldownByKey.delete(keyFp);
      if (tier === 'free' && activeTierMode === 'paid') {
        activeTierMode = 'free';
        console.info(`[GeminiQuotaGuard] Free tier recovered; resumed primary free-tier embeddings.`);
      } else if (tier === 'paid') {
        activeTierMode = 'paid';
      }
      return {
        embeddings: (res?.embeddings || []) as Array<{ values?: number[] }>,
        tierUsed: tier,
        rateLimited: false,
      };
    } catch (err) {
      if (isBillingDepletedError(err)) {
        sawBillingDepleted = true;
        markKeyBillingDepleted(keyFp, String((err as any)?.message || err || ''));
        return null;
      }
      if (isRateLimitError(err) || isTransientUnavailableError(err)) {
        sawRateLimit = true;
        markModelCooldown(model, err, quotaKey);
        return null;
      }
      throw err;
    }
  };

  if (opts.ai) {
    const freeRes = await tryEmbed(opts.ai, 'free');
    if (freeRes) return freeRes;
  }

  const paidClient = opts.paidAi !== undefined ? opts.paidAi : getPaidGeminiAiClient();
  if (paidClient && (sawRateLimit || sawBillingDepleted || !opts.ai)) {
    const paidRes = await tryEmbed(paidClient, 'paid');
    if (paidRes) return paidRes;
  }

  return { embeddings: [], rateLimited: sawRateLimit && !sawBillingDepleted, billingDepleted: sawBillingDepleted };
}
