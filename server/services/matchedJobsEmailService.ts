import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { dispatchTransactionalEmail, escapeHtml, isEmailTransportConfigured } from './emailService.ts';
import { resolveCanonicalAppOrigin } from './appOriginService.ts';
import type { NotificationLogDoc } from '../types/ats.ts';

export interface MatchedJobEmailItem {
  id: string;
  title: string;
  company: string;
  city?: string;
  province?: string;
  closingDate?: string;
  salaryDisplay?: string;
  matchScore?: number;
  prerequisitesPassed?: boolean;
  applicationUrl?: string;
}

export const MIN_EMAIL_MATCH_SCORE = 50;

export function normalizeCanonicalVacancyUrl(rawUrl?: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    const dropParams = [
      'utm_source',
      'utm_medium',
      'utm_campaign',
      'utm_term',
      'utm_content',
      'fbclid',
      'gclid',
      'ref',
      'source',
      'trk',
      'mc_cid',
      'mc_eid',
    ];
    for (const key of dropParams) {
      parsed.searchParams.delete(key);
    }
    parsed.hash = '';
    const cleanPath = parsed.pathname.replace(/\/+$/, '') || '/';
    const qs = parsed.searchParams.toString();
    return `${parsed.protocol.toLowerCase()}//${parsed.host.toLowerCase()}${cleanPath}${qs ? `?${qs}` : ''}`;
  } catch {
    return '';
  }
}

export function buildCanonicalVacancyHash(
  title?: string,
  company?: string,
  province?: string
): string {
  const norm = (val?: string) =>
    String(val || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const t = norm(title);
  const c = norm(company);
  const p = norm(province);
  if (!t) return '';
  const payload = `${t}|${c}|${p}`;
  return crypto.createHash('sha256').update(payload).digest('hex').slice(0, 24);
}

export function getVacancyDedupeKeys(job: {
  id?: string;
  title?: string;
  company?: string;
  province?: string;
  applicationUrl?: string;
}): string[] {
  const keys: string[] = [];
  const id = String(job.id || '').trim();
  if (id) keys.push(`id:${id}`);
  const normUrl = normalizeCanonicalVacancyUrl(job.applicationUrl);
  if (normUrl) {
    keys.push(`url:${normUrl}`);
  } else {
    const tcHash = buildCanonicalVacancyHash(job.title, job.company, job.province);
    if (tcHash) keys.push(`tc:${tcHash}`);
  }
  return keys;
}

export function isEligibleForMatchEmail(job: MatchedJobEmailItem): boolean {
  if (!job || typeof job.title !== 'string' || !job.title.trim()) return false;
  if (job.prerequisitesPassed === false) return false;
  if (typeof job.matchScore === 'number' && Number.isFinite(job.matchScore)) {
    return Math.round(job.matchScore) >= MIN_EMAIL_MATCH_SCORE;
  }
  return true;
}

function getJobMatchUnsubscribeSecret(): string {
  const envSecret =
    process.env.JWT_SECRET?.trim() ||
    process.env.JOB_MATCH_UNSUBSCRIBE_SECRET?.trim() ||
    process.env.AD_OPT_OUT_SECRET?.trim();
  if (envSecret) return envSecret;
  try {
    const keyDir = path.resolve(process.cwd(), '.data');
    const keyPath = path.join(keyDir, 'job_match_unsubscribe_hmac.key');
    if (fs.existsSync(keyPath)) {
      const existing = fs.readFileSync(keyPath, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    fs.mkdirSync(keyDir, { recursive: true });
    const created = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(keyPath, created, { mode: 0o600 });
    return created;
  } catch {
    return 'spana-job-match-unsubscribe-fallback-key';
  }
}

export function createJobMatchUnsubscribeToken(uid: string, email: string): string {
  const secret = getJobMatchUnsubscribeSecret();
  return crypto
    .createHmac('sha256', secret)
    .update(`${String(uid || '').trim()}:${String(email || '').trim().toLowerCase()}:job_match_opt_out`)
    .digest('hex');
}

export function verifyJobMatchUnsubscribeToken(uid: string, email: string, token: string): boolean {
  const cleanToken = String(token || '').trim();
  if (!cleanToken || !uid || !email) return false;
  const expected = createJobMatchUnsubscribeToken(uid, email);
  const a = Buffer.from(cleanToken, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function sanitizeSafeHttpUrl(rawUrl?: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString().slice(0, 600);
    }
    return '';
  } catch {
    return '';
  }
}

function formatClosingLabel(closingDate?: string): string {
  if (!closingDate) return 'Open';
  const parsed = new Date(`${closingDate.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return closingDate.slice(0, 40);
  const formatted = parsed.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const now = new Date();
  const todayMid = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const targetMid = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate()).getTime();
  const diffDays = Math.round((targetMid - todayMid) / 86400000);
  if (diffDays < 0) return `${formatted} (Closed)`;
  if (diffDays === 0) return `${formatted} (Urgent: Closes Today)`;
  if (diffDays <= 3) return `${formatted} (Urgent)`;
  return formatted;
}

export function buildMatchedJobsEmailContent(params: {
  userId: string;
  toEmail: string;
  recipientName?: string;
  matches: MatchedJobEmailItem[];
  appOrigin?: string;
}): {
  subject: string;
  html: string;
  text: string;
  applyFeedUrl: string;
  unsubscribeUrl: string;
  siteOrigin: string;
} {
  const cleanEmail = String(params.toEmail || '').trim().toLowerCase();
  const validMatches = Array.isArray(params.matches)
    ? params.matches.filter(isEligibleForMatchEmail).slice(0, 50)
    : [];

  const count = validMatches.length;
  const subject = `spana: Hey, I've found ${count} open vacanc${count === 1 ? 'y' : 'ies'} that match your CV`;
  const greetingName = params.recipientName?.trim()
    ? ` ${escapeHtml(params.recipientName.trim().slice(0, 100))}`
    : '';

  const safeOrigin = sanitizeSafeHttpUrl(params.appOrigin) || sanitizeSafeHttpUrl(resolveCanonicalAppOrigin());
  const applyFeedUrl = (() => {
    if (!safeOrigin) return '';
    try {
      const parsed = new URL(safeOrigin);
      parsed.searchParams.set('tab', 'apply');
      return parsed.toString();
    } catch {
      return '';
    }
  })();

  const unsubscribeUrl = (() => {
    if (!safeOrigin || !params.userId || !cleanEmail) return '';
    try {
      const parsed = new URL('/api/v1/notifications/unsubscribe', safeOrigin);
      parsed.searchParams.set('uid', params.userId);
      parsed.searchParams.set('token', createJobMatchUnsubscribeToken(params.userId, cleanEmail));
      return parsed.toString();
    } catch {
      return '';
    }
  })();

  const displayedMatches = validMatches.slice(0, 15);
  const rowsHtml = displayedMatches
    .map((job) => {
      const scoreNum =
        typeof job.matchScore === 'number' && Number.isFinite(job.matchScore)
          ? Math.max(0, Math.min(100, Math.round(job.matchScore)))
          : null;
      const score = scoreNum !== null ? `${scoreNum}% match` : 'Matched';
      const closing = formatClosingLabel(job.closingDate);
      const locationStr = [job.city, job.province].filter(Boolean).join(', ');
      const salary = job.salaryDisplay ? ` · ${escapeHtml(job.salaryDisplay.slice(0, 80))}` : '';
      const directApplyHref = sanitizeSafeHttpUrl(job.applicationUrl);
      const primaryHref = directApplyHref || applyFeedUrl || safeOrigin;

      return `
        <tr>
          <td style="padding:12px 14px;border-bottom:1px solid #e2e8f0;">
            <div style="font-weight:700;color:#0f172a;font-size:14px;">${escapeHtml(job.title.slice(0, 160))}</div>
            <div style="color:#475569;font-size:12px;margin-top:3px;">
              ${escapeHtml(String(job.company || 'Employer').slice(0, 120))}${locationStr ? ` · ${escapeHtml(locationStr.slice(0, 100))}` : ''}${salary}
            </div>
            <div style="margin-top:6px;font-size:11px;color:#059669;font-weight:600;">
              ${escapeHtml(score)} &nbsp;|&nbsp; Closes: ${escapeHtml(closing)}
              ${primaryHref ? ` &nbsp;|&nbsp; <a href="${escapeHtml(primaryHref)}" style="color:#0284c7;text-decoration:none;font-weight:700;">Apply &rarr;</a>` : ''}
              ${applyFeedUrl && directApplyHref ? ` &nbsp;|&nbsp; <a href="${escapeHtml(applyFeedUrl)}" style="color:#059669;text-decoration:none;font-weight:700;">View on spana</a>` : ''}
            </div>
          </td>
        </tr>`;
    })
    .join('');

  const extraNote =
    count > 15
      ? `<p style="font-size:12px;color:#64748b;margin-top:12px;">+${count - 15} more open matches waiting in your Apply feed.</p>`
      : '';

  const html = `<!DOCTYPE html>
<html>
  <body style="margin:0;padding:16px;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
    <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
      <div style="background:#059669;color:#ffffff;padding:16px 20px;">
        <div style="font-size:16px;font-weight:800;">spana · Matched Job Alerts</div>
        <div style="font-size:12px;opacity:0.92;margin-top:2px;">Hey, I've found open vacancies that match your CV (50%+ match)</div>
      </div>
      <div style="padding:16px 20px 8px 20px;font-size:13px;color:#334155;">
        Hey${greetingName},<br/><br/>
        Hey, I've found ${count === 1 ? 'an open vacancy' : `${count} open vacancies`} that match your CV${safeOrigin ? ` on <a href="${escapeHtml(safeOrigin)}" style="color:#059669;font-weight:700;text-decoration:none;">spana</a>` : ''}:
      </div>
      <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
        ${rowsHtml}
      </table>
      <div style="padding:14px 20px 20px 20px;">
        ${extraNote}
        ${
          applyFeedUrl
            ? `<a href="${escapeHtml(applyFeedUrl)}" style="display:inline-block;margin-top:10px;padding:10px 16px;background:#059669;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:700;font-size:12px;">Open spana Apply Feed</a>`
            : ''
        }
        <div style="margin-top:16px;padding-top:12px;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;line-height:1.5;">
          Job matches (50%+ after prerequisites) are refreshed automatically every 2 days on spana. Vacancies already sent are tracked so you won't receive duplicate emails.
          You can adjust preferences anytime in Settings${
            unsubscribeUrl
              ? ` or <a href="${escapeHtml(unsubscribeUrl)}" style="color:#dc2626;font-weight:700;text-decoration:underline;">unsubscribe / turn off job match emails</a>.`
              : '.'
          }
        </div>
      </div>
    </div>
  </body>
</html>`.trim();

  const textLines = displayedMatches.map((job, idx) => {
    const score =
      typeof job.matchScore === 'number' && Number.isFinite(job.matchScore)
        ? `${Math.round(job.matchScore)}% match`
        : 'Matched';
    const loc = [job.city, job.province].filter(Boolean).join(', ');
    const closing = formatClosingLabel(job.closingDate);
    const url = sanitizeSafeHttpUrl(job.applicationUrl) || applyFeedUrl;
    return `${idx + 1}. ${job.title} — ${job.company}${loc ? ` (${loc})` : ''} | ${score} | Closes: ${closing}${url ? ` | ${url}` : ''}`;
  });

  const text = [
    `Hey${params.recipientName?.trim() ? ` ${params.recipientName.trim()}` : ''},`,
    `Hey, I've found ${count === 1 ? 'an open vacancy' : `${count} open vacancies`} that match your CV (${count} open, 50%+ match).`,
    ...(applyFeedUrl ? [`Apply Feed: ${applyFeedUrl}`] : []),
    '',
    ...textLines,
    ...(count > 15 ? ['', `+${count - 15} more open matches in your Apply feed.`] : []),
    '',
    'Job matches are refreshed automatically every 2 days on spana. Already sent vacancies are tracked to avoid duplicates.',
    ...(unsubscribeUrl ? [`Unsubscribe from job match emails: ${unsubscribeUrl}`] : []),
  ].join('\n');

  return {
    subject,
    html,
    text,
    applyFeedUrl,
    unsubscribeUrl,
    siteOrigin: safeOrigin,
  };
}

export async function sendMatchedJobsEmail(params: {
  userId: string;
  toEmail: string;
  recipientName?: string;
  matches: MatchedJobEmailItem[];
  appOrigin?: string;
}): Promise<NotificationLogDoc & { deliveredExternally: boolean; deliveryProvider: string; deliveryError?: string }> {
  const cleanEmail = String(params.toEmail || '').trim().toLowerCase();
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(cleanEmail)) {
    throw new Error('A valid account email address is required to deliver matched job alerts.');
  }

  const validMatches = Array.isArray(params.matches)
    ? params.matches.filter(isEligibleForMatchEmail).slice(0, 50)
    : [];

  if (validMatches.length === 0) {
    throw new Error('No active matched jobs (50%+ with prerequisites met) to send.');
  }

  if (!isEmailTransportConfigured()) {
    throw new Error('Server email delivery is not configured right now.');
  }

  const built = buildMatchedJobsEmailContent({
    userId: params.userId,
    toEmail: cleanEmail,
    recipientName: params.recipientName,
    matches: validMatches,
    appOrigin: params.appOrigin,
  });

  return dispatchTransactionalEmail({
    to: cleanEmail,
    template: 'matched_job_alerts',
    subject: built.subject,
    html: built.html,
    text: built.text,
    relatedCollection: 'users',
    relatedId: params.userId,
  });
}
