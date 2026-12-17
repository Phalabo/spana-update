import { generateContentWithQuotaGuard, getSharedGeminiClient } from './geminiRateLimiter.ts';
import type { UpskillCredentialType } from '../../src/types/vacancy.ts';

export interface ScrapedCourseAdvert {
  id: string;
  title: string;
  providerOrBody: string;
  offeringInstitutions: string[];
  courseUrl: string;
  nqfLevel: string;
  duration: string;
  credentialType: UpskillCredentialType;
  targetGap: string;
  industry: string;
  studyMode?: string;
  feesOrFunding?: string;
  intakeInfo?: string;
  sourceName: string;
  scrapedAt: string;
  isWebScraped: boolean;
}

export interface CourseAdvertsFeedResponse {
  courses: ScrapedCourseAdvert[];
  fetchedAt: string;
  scrapeMode: 'live' | 'hybrid';
  sources: string[];
  groundingUrls: string[];
}

const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
let cachedCourses: { timestamp: number; data: CourseAdvertsFeedResponse } | null = null;

function stripTags(raw: string): string {
  return String(raw || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&ndash;/gi, '–')
    .replace(/&mdash;/gi, '—')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeCredentialType(raw?: unknown, title = ''): UpskillCredentialType {
  const hay = `${String(raw || '')} ${title}`.toLowerCase();
  if (/\b(degree|bachelor|bcom|bsc|ba\b|btech|honours|master|mba|phd|doctorate)\b/i.test(hay)) {
    return 'Degree';
  }
  if (/\b(diploma|national n-diploma|ndip|n6\b)\b/i.test(hay)) {
    return 'Diploma';
  }
  if (/\b(certificate|higher certificate|learnership|ncv|nqf|accredited|trade|qcto|seta|n1|n2|n3|n4|n5)\b/i.test(hay)) {
    return 'Certificate';
  }
  return 'Short Course';
}

function normalizeCourseUrl(raw?: unknown): string | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  try {
    const parsed = new URL(s.startsWith('http') ? s : `https://${s}`);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (/localhost|127\.0\.0\.1|example\.com/i.test(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

async function verifyCourseAdvertUrl(rawUrl: string): Promise<{ ok: boolean; finalUrl: string; metaDescription?: string }> {
  const normalized = normalizeCourseUrl(rawUrl);
  if (!normalized) return { ok: false, finalUrl: '' };

  try {
    let res = await fetch(normalized, {
      method: 'HEAD',
      redirect: 'follow',
      signal: AbortSignal.timeout(4000),
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; SpanaCourseBot/1.0)',
      },
    });
    if (res.status === 405 || res.status === 403 || !res.ok) {
      res = await fetch(normalized, {
        method: 'GET',
        redirect: 'follow',
        signal: AbortSignal.timeout(4500),
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; SpanaCourseBot/1.0)',
          Accept: 'text/html,application/xhtml+xml',
        },
      });
    }
    if (!res.ok) return { ok: false, finalUrl: normalized };

    const contentType = res.headers.get('content-type') || '';
    let metaDescription: string | undefined;
    if (contentType.includes('text/html')) {
      const html = (await res.text().catch(() => '')).slice(0, 24000);
      if (/\b(404\s*not\s*found|page\s*not\s*found|course\s*not\s*found)\b/i.test(html)) {
        return { ok: false, finalUrl: res.url || normalized };
      }
      const descMatch =
        html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']{20,240})["']/i) ||
        html.match(/<meta[^>]+content=["']([^"']{20,240})["'][^>]+name=["']description["']/i);
      if (descMatch?.[1]) {
        metaDescription = stripTags(descMatch[1]);
      }
    }

    return { ok: true, finalUrl: res.url || normalized, metaDescription };
  } catch {
    // Allow reputable HTTPS domains when network/bot-protection blocks server HEAD/GET
    const host = new URL(normalized).hostname.toLowerCase();
    const trustedSaOrEduDomain =
      /\.(ac\.za|edu\.za|gov\.za|org\.za|co\.za|org|edu|coursera\.org|edx\.org|microsoft\.com|alison\.com|futurelearn\.com|udemy\.com)$/i.test(
        host
      );
    return { ok: trustedSaOrEduDomain, finalUrl: normalized };
  }
}

/**
 * 1. Direct HTTP scraping from Microsoft Learn public Learning Paths catalog API
 */
async function scrapeMicrosoftLearnPaths(scrapedAt: string): Promise<ScrapedCourseAdvert[]> {
  try {
    const res = await fetch(
      'https://learn.microsoft.com/api/catalog/?locale=en-us&type=learningPaths',
      {
        signal: AbortSignal.timeout(5000),
        headers: { Accept: 'application/json' },
      }
    );
    if (!res.ok) return [];
    const data: any = await res.json().catch(() => null);
    const paths: any[] = Array.isArray(data?.learningPaths) ? data.learningPaths : [];
    if (paths.length === 0) return [];

    const careerKeywords =
      /\b(excel|power bi|azure|data|office|word|outlook|teams|security|admin|support|python|sql|cloud|ai|copilot|dynamics|business central|accounting)\b/i;

    const picked = paths
      .filter((p) => p?.title && p?.url && careerKeywords.test(`${p.title} ${p.summary || ''}`))
      .slice(0, 8);

    return picked.map((p, idx) => {
      const mins = Number(p.duration_in_minutes || 90);
      const hours = Math.max(1, Math.round(mins / 60));
      const title = stripTags(String(p.title)).slice(0, 120);
      const summary = stripTags(String(p.summary || '')).slice(0, 220);
      const cleanUrl = String(p.url).startsWith('http')
        ? String(p.url)
        : `https://learn.microsoft.com${String(p.url)}`;

      return {
        id: `mslearn-${idx}-${String(p.uid || title).slice(0, 14).replace(/[^a-z0-9]/gi, '')}`,
        title,
        providerOrBody: 'Microsoft Learn',
        offeringInstitutions: ['Microsoft Learn'],
        courseUrl: cleanUrl,
        nqfLevel: 'Industry Accredited',
        duration: `${hours} hour${hours === 1 ? '' : 's'} self-paced`,
        credentialType: 'Short Course',
        targetGap: summary || 'Free official Microsoft workplace & digital career training pathway.',
        industry: /\b(excel|dynamics|business central|power bi)\b/i.test(title)
          ? 'Finance & Accounting'
          : 'Information Technology',
        studyMode: 'Online · Self-paced',
        feesOrFunding: 'Free Online Course',
        intakeInfo: 'Open Enrolment',
        sourceName: 'Microsoft Learn Catalog',
        scrapedAt,
        isWebScraped: true,
      };
    });
  } catch {
    return [];
  }
}

/**
 * 2. Direct HTTP HTML scraping of public South African skills/learnership/course advert pages
 */
async function scrapeSaCoursePortalsHtml(scrapedAt: string): Promise<ScrapedCourseAdvert[]> {
  const portals = [
    {
      url: 'https://www.skillsportal.co.za/courses',
      sourceName: 'Skills Portal SA',
      defaultProvider: 'Skills Portal SA Training Partners',
    },
    {
      url: 'https://www.bursaries-southafrica.co.za/',
      sourceName: 'Bursaries South Africa',
      defaultProvider: 'SA Accredited Study & Learnership Advert',
    },
  ];

  const found: ScrapedCourseAdvert[] = [];

  await Promise.all(
    portals.map(async (portal) => {
      try {
        const res = await fetch(portal.url, {
          signal: AbortSignal.timeout(4500),
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; SpanaCourseBot/1.0)',
            Accept: 'text/html',
          },
        });
        if (!res.ok) return;
        const html = (await res.text().catch(() => '')).slice(0, 120000);
        const anchorRegex = /<a[^>]+href=["'](https?:\/\/[^"'#]+|\/[^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
        let match: RegExpExecArray | null;
        let count = 0;

        while ((match = anchorRegex.exec(html)) !== null && count < 6) {
          const hrefRaw = match[1].trim();
          const label = stripTags(match[2]);
          if (label.length < 18 || label.length > 120) continue;
          if (!/\b(course|certificate|diploma|learnership|training|bursary|programme|nqf|seta|short course|matric|accounting|engineering|ict|safety|logistics|management|nursing)\b/i.test(label)) {
            continue;
          }
          if (/\b(login|register|privacy|terms|contact|cookie|about us|home|read more|apply here)\b/i.test(label)) {
            continue;
          }
          let resolvedUrl: string;
          try {
            resolvedUrl = new URL(hrefRaw, portal.url).toString();
          } catch {
            continue;
          }
          if (found.some((f) => f.title.toLowerCase() === label.toLowerCase() || f.courseUrl === resolvedUrl)) {
            continue;
          }

          const credType = normalizeCredentialType('', label);
          found.push({
            id: `html-course-${found.length + 1}`,
            title: label,
            providerOrBody: portal.defaultProvider,
            offeringInstitutions: [portal.sourceName],
            courseUrl: resolvedUrl,
            nqfLevel: credType === 'Diploma' ? 'NQF Level 6' : credType === 'Certificate' ? 'SAQA / SETA' : 'Short Course',
            duration: credType === 'Diploma' ? '12–36 months' : credType === 'Certificate' ? '6–12 months' : '4–12 weeks',
            credentialType: credType,
            targetGap: `Advertised on ${portal.sourceName} — click to view full course advert, entry requirements, and enrolment details.`,
            industry: /\b(account|financ|bookkeep)\b/i.test(label)
              ? 'Finance & Accounting'
              : /\b(it|software|data|ict|cyber|digital|computer)\b/i.test(label)
              ? 'Information Technology'
              : /\b(engineer|artisan|electric|mechanical|weld|plumb)\b/i.test(label)
              ? 'Engineering & Technical'
              : /\b(safety|ohs|first aid|health|nurs)\b/i.test(label)
              ? 'Healthcare & Safety'
              : 'General',
            studyMode: 'Blended / Online',
            intakeInfo: 'Current Advert',
            sourceName: portal.sourceName,
            scrapedAt,
            isWebScraped: true,
          });
          count++;
        }
      } catch {
        // Non-blocking portal fetch
      }
    })
  );

  return found;
}

/**
 * 3. Live Web Scraping of Real South African Course Adverts via Gemini Google Search Grounding
 */
async function scrapeCourseAdvertsViaSearch(scrapedAt: string): Promise<{
  courses: ScrapedCourseAdvert[];
  groundingUrls: string[];
}> {
  const ai = getSharedGeminiClient();
  if (!ai) return { courses: [], groundingUrls: [] };

  const groundingUrls = new Set<string>();
  const courses: ScrapedCourseAdvert[] = [];

  try {
    const { response } = await generateContentWithQuotaGuard({
      ai,
      models: ['gemini-3.5-flash-lite'],
      isBackground: true,
      quotaBucketSuffix: 'grounding',
      buildRequest: () => ({
        contents: `Search the web and find 16 real, currently advertised accredited courses, short courses, certificates, diplomas, SETA learnerships, and career training programmes open to South Africans (for example from UNISA, Boston City Campus, Damelin, Oxbridge Academy, MANCOSA, GetSmarter/UCT, Richfield, WeThinkCode_, NOSA, DHET TVET colleges, Coursera, Microsoft Learn, Google Career Certificates, or SETA training portals).
Return ONLY a valid JSON array (no markdown fences) where each object has:
- title (string: exact advertised course/programme name)
- providerOrBody (string: offering college, university, academy, or training provider)
- offeringInstitutions (array of 1-3 short institution names)
- credentialType ("Short Course" | "Certificate" | "Diploma" | "Degree")
- nqfLevel (string, e.g. "NQF Level 4", "NQF Level 5", "NQF Level 6", "SETA Accredited", or "Industry Certificate")
- duration (string, e.g. "8 weeks", "6 months", "12 months", "3 years")
- studyMode (string: "Online", "Part-time", "Full-time", or "Blended")
- feesOrFunding (string: stated fee in ZAR or "Free" or "SETA Funded / Stipend", or "" if not stated)
- intakeInfo (string: e.g. "2026 Intake Open", "Enrolling Now", "Self-paced", or closing date if stated)
- industry (string: e.g. "Information Technology", "Finance & Accounting", "Engineering & Technical", "Healthcare & Safety", "Retail & Hospitality", "Business & Administration", "Logistics & Supply Chain", "Education & Training")
- targetGap (string: 1-2 sentence advert summary explaining what skills/qualification it gives and what jobs it leads to)
- courseUrl (string: direct official HTTPS URL to the course advert or programme page)`,
        config: {
          tools: [{ googleSearch: {} }],
        },
      }),
    });

    const chunks = (response as any)?.candidates?.[0]?.groundingMetadata?.groundingChunks;
    if (Array.isArray(chunks)) {
      for (const ch of chunks) {
        if (ch?.web?.uri) groundingUrls.add(String(ch.web.uri));
      }
    }

    const rawText = (response?.text || '').trim();
    const jsonMatch = rawText.match(/\[[\s\S]*\]/);
    if (!jsonMatch) return { courses: [], groundingUrls: Array.from(groundingUrls) };

    const parsed = JSON.parse(jsonMatch[0]);
    if (!Array.isArray(parsed)) return { courses: [], groundingUrls: Array.from(groundingUrls) };

    const verified = await Promise.all(
      parsed.slice(0, 18).map(async (row: any, idx: number) => {
        const title = stripTags(String(row?.title || ''));
        const provider = stripTags(String(row?.providerOrBody || ''));
        const rawUrl = String(row?.courseUrl || '').trim();
        if (!title || !provider || !rawUrl) return null;

        const check = await verifyCourseAdvertUrl(rawUrl);
        if (!check.ok || !check.finalUrl) return null;

        const credType = normalizeCredentialType(row.credentialType, title);
        const targetGap =
          stripTags(String(row.targetGap || '')) ||
          check.metaDescription ||
          `Accredited ${credType.toLowerCase()} offered by ${provider}.`;

        const institutions = Array.isArray(row.offeringInstitutions)
          ? row.offeringInstitutions.map((s: any) => stripTags(String(s))).filter(Boolean).slice(0, 3)
          : [provider];

        return {
          id: `web-course-${Date.now()}-${idx}`,
          title,
          providerOrBody: provider,
          offeringInstitutions: institutions.length > 0 ? institutions : [provider],
          courseUrl: check.finalUrl,
          nqfLevel: stripTags(String(row.nqfLevel || '')) || 'Accredited Pathway',
          duration: stripTags(String(row.duration || '')) || 'Flexible',
          credentialType: credType,
          targetGap: targetGap.slice(0, 240),
          industry: stripTags(String(row.industry || '')) || 'General',
          studyMode: stripTags(String(row.studyMode || '')) || undefined,
          feesOrFunding: stripTags(String(row.feesOrFunding || '')) || undefined,
          intakeInfo: stripTags(String(row.intakeInfo || '')) || 'Open for Applications',
          sourceName: 'Live Web Course Advert',
          scrapedAt,
          isWebScraped: true,
        } satisfies ScrapedCourseAdvert;
      })
    );

    for (const item of verified) {
      if (item) courses.push(item);
    }
  } catch {
    // Non-blocking fallback to direct HTTP scrapers
  }

  return { courses, groundingUrls: Array.from(groundingUrls) };
}

export async function scrapeWebCourseAdverts(forceRefresh = false): Promise<CourseAdvertsFeedResponse> {
  if (!forceRefresh && cachedCourses && Date.now() - cachedCourses.timestamp < CACHE_TTL_MS) {
    return cachedCourses.data;
  }

  const scrapedAt = new Date().toISOString();

  const [searchResult, msLearnCourses, htmlPortalCourses] = await Promise.all([
    scrapeCourseAdvertsViaSearch(scrapedAt),
    scrapeMicrosoftLearnPaths(scrapedAt),
    scrapeSaCoursePortalsHtml(scrapedAt),
  ]);

  const seen = new Set<string>();
  const combined: ScrapedCourseAdvert[] = [];
  const sources = new Set<string>();

  for (const item of [...searchResult.courses, ...htmlPortalCourses, ...msLearnCourses]) {
    const key = `${item.title.toLowerCase().trim()}::${item.providerOrBody.toLowerCase().trim()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    combined.push(item);
    if (item.sourceName) sources.add(item.sourceName);
  }

  const payload: CourseAdvertsFeedResponse = {
    courses: combined,
    fetchedAt: scrapedAt,
    scrapeMode: searchResult.courses.length > 0 || htmlPortalCourses.length > 0 || msLearnCourses.length > 0 ? 'live' : 'hybrid',
    sources: Array.from(sources),
    groundingUrls: searchResult.groundingUrls.slice(0, 10),
  };

  if (combined.length > 0) {
    cachedCourses = { timestamp: Date.now(), data: payload };
  }

  return payload;
}
