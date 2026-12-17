import fs from 'node:fs';
import path from 'node:path';
import { listDocs, updateDocRecord } from '../db/firestoreStore.ts';
import type { JobMatchFrequency, UserDoc } from '../types/ats.ts';
import { isEmailTransportConfigured } from './emailService.ts';
import {
  getVacancyDedupeKeys,
  isEligibleForMatchEmail,
  sendMatchedJobsEmail,
  type MatchedJobEmailItem,
} from './matchedJobsEmailService.ts';

export const DEFAULT_JOB_MATCH_FREQUENCY: JobMatchFrequency = 'every_2_days';
export const JOB_MATCH_DISPATCH_HOUR_SAST = 8; // 08:00 AM South African Standard Time (Africa/Johannesburg)
export const TWO_DAYS_MS = 2 * 24 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const SCHEDULER_INTERVAL_MS = 15 * 60 * 1000;

interface BackgroundRefreshState {
  lastJobRefreshAt: string | null;
  lastAllUserMatchAt: string | null;
  lastCheckedUsers: number;
  lastEmailedUsers: number;
}

const REFRESH_STATE_PATH = path.resolve(process.cwd(), '.data', 'background-job-refresh-state.json');

function loadBackgroundRefreshState(): BackgroundRefreshState {
  try {
    if (fs.existsSync(REFRESH_STATE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(REFRESH_STATE_PATH, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        return {
          lastJobRefreshAt: typeof parsed.lastJobRefreshAt === 'string' ? parsed.lastJobRefreshAt : null,
          lastAllUserMatchAt: typeof parsed.lastAllUserMatchAt === 'string' ? parsed.lastAllUserMatchAt : null,
          lastCheckedUsers: Number(parsed.lastCheckedUsers || 0),
          lastEmailedUsers: Number(parsed.lastEmailedUsers || 0),
        };
      }
    }
  } catch {
    // ignore corrupt state file
  }
  return {
    lastJobRefreshAt: null,
    lastAllUserMatchAt: null,
    lastCheckedUsers: 0,
    lastEmailedUsers: 0,
  };
}

function saveBackgroundRefreshState(state: BackgroundRefreshState): void {
  try {
    const dir = path.dirname(REFRESH_STATE_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(REFRESH_STATE_PATH, JSON.stringify(state, null, 2), 'utf8');
  } catch {
    // non-fatal disk persistence
  }
}

export function getBackgroundJobRefreshStatus(): BackgroundRefreshState & {
  cadenceMs: number;
  nextScheduledRefreshAt: string | null;
} {
  const state = loadBackgroundRefreshState();
  const lastRefreshMs = state.lastJobRefreshAt ? Date.parse(state.lastJobRefreshAt) : 0;
  return {
    ...state,
    cadenceMs: TWO_DAYS_MS,
    nextScheduledRefreshAt:
      Number.isFinite(lastRefreshMs) && lastRefreshMs > 0
        ? new Date(lastRefreshMs + TWO_DAYS_MS).toISOString()
        : null,
  };
}

export function getSastDateKey(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Johannesburg',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function getSastHour(date: Date = new Date()): number {
  const hourStr = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Johannesburg',
    hour: '2-digit',
    hour12: false,
  }).format(date);
  return (Number(hourStr) || 0) % 24;
}

export function normalizeJobMatchFrequency(raw?: unknown): JobMatchFrequency {
  if (raw === 'every_2_days' || raw === 'realtime' || raw === 'daily' || raw === 'weekly') {
    return raw;
  }
  return DEFAULT_JOB_MATCH_FREQUENCY;
}

export function getFrequencyLabel(freq: JobMatchFrequency): string {
  if (freq === 'realtime') return 'As they are matched';
  if (freq === 'daily') return 'Once a calendar day at 08:00 AM SAST';
  if (freq === 'weekly') return 'Once a week';
  return 'Every 2 days — Background job match digest (Default)';
}

export function getNotificationThrottleState(
  user: UserDoc,
  nowMs: number = Date.now(),
  options?: { respectScheduleWindow?: boolean }
): {
  frequency: JobMatchFrequency;
  frequencyLabel: string;
  optedOut: boolean;
  recentSentVacancyIds: string[];
  sentVacancyCanonicalKeys: string[];
  sendsTodayCount: number;
  maxSendsPerDay: number;
  canSendNow: boolean;
  lastSentAt: string | null;
  limitReason: string;
  sastHour: number;
  scheduledDispatchHourSast: number;
} {
  const frequency = normalizeJobMatchFrequency(user.jobMatchFrequency);
  const optedOut = Boolean(user.jobMatchOptOut);
  const nowDate = new Date(nowMs);
  const todayKey = getSastDateKey(nowDate);
  const sastHour = getSastHour(nowDate);
  const respectScheduleWindow = options?.respectScheduleWindow !== false;

  // Permanent deduplication across all previously emailed vacancies (by ID and canonical URL/hash)
  const sentIdSet = new Set<string>();
  const sentCanonicalSet = new Set<string>();

  const existingNotified = Array.isArray(user.notifiedVacancyIds) ? user.notifiedVacancyIds : [];
  for (const id of existingNotified) {
    const clean = String(id || '').trim();
    if (clean) {
      sentIdSet.add(clean);
      sentCanonicalSet.add(`id:${clean}`);
    }
  }

  const history = Array.isArray(user.matchedJobsSentHistory) ? user.matchedJobsSentHistory : [];
  for (const item of history) {
    if (item?.vacancyId) {
      const clean = String(item.vacancyId).trim();
      if (clean) {
        sentIdSet.add(clean);
        sentCanonicalSet.add(`id:${clean}`);
      }
    }
    if (item?.canonicalKey) {
      sentCanonicalSet.add(String(item.canonicalKey).trim());
    }
  }

  const storedCanonical = Array.isArray(user.sentVacancyCanonicalKeys)
    ? user.sentVacancyCanonicalKeys
    : [];
  for (const key of storedCanonical) {
    const clean = String(key || '').trim();
    if (clean) sentCanonicalSet.add(clean);
  }

  const timestamps = Array.isArray(user.matchedJobsEmailSendTimestamps)
    ? user.matchedJobsEmailSendTimestamps
    : [];
  const todaySends = timestamps.filter((iso) => {
    const ts = Date.parse(iso);
    return Number.isFinite(ts) && getSastDateKey(new Date(ts)) === todayKey;
  });

  const sortedTimestamps = [...timestamps]
    .filter((iso) => Number.isFinite(Date.parse(iso)))
    .sort((a, b) => Date.parse(b) - Date.parse(a));

  const lastSentAt = sortedTimestamps[0] || user.lastAutoMatchedEmailAt || null;
  const lastSentMs = lastSentAt ? Date.parse(lastSentAt) : 0;

  let maxSendsPerDay = 1;
  let canSendNow = true;
  let limitReason = '';

  if (optedOut) {
    maxSendsPerDay = 0;
    canSendNow = false;
    limitReason = 'You have unsubscribed from job match emails.';
  } else if (frequency === 'realtime') {
    maxSendsPerDay = 24;
    canSendNow = true;
  } else if (frequency === 'weekly') {
    maxSendsPerDay = 1;
    const withinSevenDays = Boolean(lastSentMs && nowMs - lastSentMs < SEVEN_DAYS_MS);
    if (withinSevenDays) {
      canSendNow = false;
      limitReason = 'Weekly job match alerts are limited to once every 7 days.';
    }
  } else if (frequency === 'daily') {
    maxSendsPerDay = 1;
    if (todaySends.length >= 1) {
      canSendNow = false;
      limitReason = 'Daily job match alerts are sent once per calendar day (SAST).';
    } else if (respectScheduleWindow && sastHour < JOB_MATCH_DISPATCH_HOUR_SAST) {
      canSendNow = false;
      limitReason = 'Daily job match alerts dispatch at 08:00 AM SAST (even when offline).';
    }
  } else {
    // Default ('every_2_days'): background match digest every 2 days (48 hours)
    maxSendsPerDay = 1;
    const withinTwoDays = Boolean(lastSentMs && nowMs - lastSentMs < TWO_DAYS_MS);
    if (withinTwoDays) {
      canSendNow = false;
      limitReason = 'Background job match alerts are sent once every 2 days.';
    }
  }

  return {
    frequency,
    frequencyLabel: getFrequencyLabel(frequency),
    optedOut,
    recentSentVacancyIds: Array.from(sentIdSet),
    sentVacancyCanonicalKeys: Array.from(sentCanonicalSet),
    sendsTodayCount: todaySends.length,
    maxSendsPerDay,
    canSendNow,
    lastSentAt,
    limitReason,
    sastHour,
    scheduledDispatchHourSast: JOB_MATCH_DISPATCH_HOUR_SAST,
  };
}

let schedulerStarted = false;
let schedulerRunning = false;

export async function runOfflineJobMatchCycle(params: {
  getMatchedVacanciesForResume: (resume: Record<string, any>) => Promise<MatchedJobEmailItem[]>;
  appOrigin?: string;
  getAppOrigin?: () => string | undefined;
}): Promise<{ checkedUsers: number; emailedUsers: number; skippedOptOut: number }> {
  let checkedUsers = 0;
  let emailedUsers = 0;
  let skippedOptOut = 0;

  const users = await listDocs<UserDoc>('users');
  const nowMs = Date.now();
  const canDeliverEmail = isEmailTransportConfigured();
  const resolvedOrigin = params.getAppOrigin?.() || params.appOrigin;

  for (const user of users) {
    if (!user || !user.uid) continue;
    if (user.jobMatchOptOut) {
      skippedOptOut += 1;
      continue;
    }

    const resume = user.savedProgress?.resume as Record<string, any> | undefined;
    if (!resume || typeof resume !== 'object') continue;

    const fallbackEmail =
      resume?.personalInfo && typeof resume.personalInfo === 'object'
        ? String((resume.personalInfo as any).email || '')
        : '';
    const toEmail = String(user.email || fallbackEmail || '').trim().toLowerCase();
    if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(toEmail)) continue;

    checkedUsers += 1;
    const throttle = getNotificationThrottleState(user, nowMs, { respectScheduleWindow: false });
    if (!throttle.canSendNow) continue;

    const matched = await params.getMatchedVacanciesForResume(resume).catch(() => []);
    if (!matched || matched.length === 0) continue;

    const sentKeySet = new Set<string>([
      ...throttle.recentSentVacancyIds.map((id) => `id:${id}`),
      ...throttle.sentVacancyCanonicalKeys,
    ]);
    const seenBatchKeys = new Set<string>();
    const unseenMatches = matched.filter((m) => {
      if (!isEligibleForMatchEmail(m)) return false;
      const keys = getVacancyDedupeKeys(m);
      if (keys.length === 0) return false;
      if (keys.some((k) => sentKeySet.has(k) || seenBatchKeys.has(k))) return false;
      keys.forEach((k) => seenBatchKeys.add(k));
      return true;
    });
    if (unseenMatches.length === 0) continue;

    if (!canDeliverEmail) continue;

    try {
      const logRecord = await sendMatchedJobsEmail({
        userId: user.uid,
        toEmail,
        recipientName: user.fullName || undefined,
        matches: unseenMatches,
        appOrigin: resolvedOrigin,
      });

      if (logRecord.deliveredExternally) {
        emailedUsers += 1;
        const nowIso = new Date().toISOString();
        const existingHistory = Array.isArray(user.matchedJobsSentHistory) ? user.matchedJobsSentHistory : [];
        const updatedHistory = existingHistory.filter((item) => Boolean(item?.vacancyId));
        const newCanonicalKeys: string[] = [];

        for (const m of unseenMatches) {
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
          new Set([...existingNotified, ...unseenMatches.map((m) => m.id)])
        ).slice(-3000);

        const existingCanonical = Array.isArray(user.sentVacancyCanonicalKeys)
          ? user.sentVacancyCanonicalKeys
          : [];
        const mergedCanonical = Array.from(
          new Set([...existingCanonical, ...newCanonicalKeys])
        ).slice(-5000);

        await updateDocRecord<UserDoc>('users', user.uid, {
          lastAutoMatchedEmailAt: nowIso,
          matchedJobsSentHistory: updatedHistory.slice(-3000),
          matchedJobsEmailSendTimestamps: existingTimestamps.slice(-60),
          notifiedVacancyIds: mergedNotified,
          sentVacancyCanonicalKeys: mergedCanonical,
        });
      }
    } catch (err) {
      console.warn(`[OfflineJobMatch] Delivery failed for user ${user.uid}:`, (err as Error).message);
    }
  }

  return { checkedUsers, emailedUsers, skippedOptOut };
}

export async function runBackgroundJobRefreshAndMatchCycle(
  params: {
    refreshJobs?: () => Promise<void>;
    getMatchedVacanciesForResume: (resume: Record<string, any>) => Promise<MatchedJobEmailItem[]>;
    appOrigin?: string;
    getAppOrigin?: () => string | undefined;
  },
  options?: { forceRefresh?: boolean; forceMatchAll?: boolean }
): Promise<{
  refreshedJobs: boolean;
  checkedUsers: number;
  emailedUsers: number;
  skippedOptOut: number;
}> {
  if (schedulerRunning) {
    return { refreshedJobs: false, checkedUsers: 0, emailedUsers: 0, skippedOptOut: 0 };
  }
  schedulerRunning = true;

  try {
    const nowMs = Date.now();
    const state = loadBackgroundRefreshState();
    const lastRefreshMs = state.lastJobRefreshAt ? Date.parse(state.lastJobRefreshAt) : 0;
    const lastMatchMs = state.lastAllUserMatchAt ? Date.parse(state.lastAllUserMatchAt) : 0;

    const shouldRefreshJobs =
      Boolean(options?.forceRefresh) ||
      !lastRefreshMs ||
      !Number.isFinite(lastRefreshMs) ||
      nowMs - lastRefreshMs >= TWO_DAYS_MS;

    let refreshedJobs = false;
    if (shouldRefreshJobs && params.refreshJobs) {
      try {
        await params.refreshJobs();
        refreshedJobs = true;
        state.lastJobRefreshAt = new Date().toISOString();
        saveBackgroundRefreshState(state);
      } catch (err) {
        console.warn('[BackgroundJobRefresh] Job refresh failed:', (err as Error).message);
      }
    }

    const shouldMatchAllUsers =
      Boolean(options?.forceMatchAll) ||
      refreshedJobs ||
      !lastMatchMs ||
      !Number.isFinite(lastMatchMs) ||
      nowMs - lastMatchMs >= TWO_DAYS_MS;

    let matchResult = { checkedUsers: 0, emailedUsers: 0, skippedOptOut: 0 };
    if (shouldMatchAllUsers) {
      matchResult = await runOfflineJobMatchCycle({
        getMatchedVacanciesForResume: params.getMatchedVacanciesForResume,
        appOrigin: params.appOrigin,
        getAppOrigin: params.getAppOrigin,
      });
      state.lastAllUserMatchAt = new Date().toISOString();
      state.lastCheckedUsers = matchResult.checkedUsers;
      state.lastEmailedUsers = matchResult.emailedUsers;
      saveBackgroundRefreshState(state);
    }

    return {
      refreshedJobs,
      ...matchResult,
    };
  } finally {
    schedulerRunning = false;
  }
}

export function startOfflineJobMatchScheduler(params: {
  refreshJobs?: () => Promise<void>;
  getMatchedVacanciesForResume: (resume: Record<string, any>) => Promise<MatchedJobEmailItem[]>;
  appOrigin?: string;
  getAppOrigin?: () => string | undefined;
}) {
  if (schedulerStarted) return;
  schedulerStarted = true;

  // Initial pass 30s after boot, then poll every 15 minutes to enforce the 2-day job refresh & all-user match cadence
  setTimeout(() => {
    void runBackgroundJobRefreshAndMatchCycle(params).catch(() => null);
  }, 30_000);

  setInterval(() => {
    void runBackgroundJobRefreshAndMatchCycle(params).catch(() => null);
  }, SCHEDULER_INTERVAL_MS);
}
