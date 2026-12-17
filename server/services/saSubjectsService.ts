import crypto from 'node:crypto';
import { Type } from '@google/genai';
import { getDocById, listDocs, setDocRecord } from '../db/firestoreStore.ts';
import {
  generateContentWithQuotaGuard,
  getSharedGeminiClient,
  isRateLimitError,
} from './geminiRateLimiter.ts';
import {
  normalizeInstitutionTypeKey,
  SA_SUBJECTS_MODULES_CATALOG,
  type SaInstitutionTypeKey,
  type SaSubjectCatalogEntry,
} from '../../src/data/saSubjectsModules.ts';
import {
  SA_CERTIFICATIONS_TRAINING_DIRECTORY,
  SA_COLLEGE_COURSES,
  SA_COLLEGES_DIRECTORY,
  SA_SCHOOLS_DIRECTORY,
  SA_UNIVERSITIES_DIRECTORY,
  searchLocalDirectoryCatalog,
  type SaDirectoryCatalogEntry,
  type SaDirectoryCategory,
} from '../../src/data/saInstitutionsCourses.ts';

export interface StoredSaSubjectDoc extends SaSubjectCatalogEntry {
  subjectId: string;
  source: 'seeded' | 'monthly_ai_sync';
  updatedMonth: string; // YYYY-MM
  updatedAt: string;
}

export interface StoredSaDirectoryDoc extends SaDirectoryCatalogEntry {
  entryId: string;
  source: 'seeded' | 'monthly_ai_sync';
  updatedMonth: string; // YYYY-MM
  updatedAt: string;
}

export interface SastClockParts {
  year: number;
  month: number;
  dayOfMonth: number;
  weekday: string;
  hour: number;
  minute: number;
  dayKey: string;
  monthKey: string;
}

export function getSastClockParts(date: Date = new Date()): SastClockParts {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Johannesburg',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const getVal = (t: string) => parts.find((p) => p.type === t)?.value || '';
  const yearStr = getVal('year') || String(date.getUTCFullYear());
  const monthStr = getVal('month') || '01';
  const dayStr = getVal('day') || '01';
  const weekday = getVal('weekday') || 'Mon';
  const rawHour = Number(getVal('hour') || '0');
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(getVal('minute') || '0');

  return {
    year: Number(yearStr),
    month: Number(monthStr),
    dayOfMonth: Number(dayStr),
    weekday,
    hour,
    minute,
    dayKey: `${yearStr}-${monthStr}-${dayStr}`,
    monthKey: `${yearStr}-${monthStr}`,
  };
}

/**
 * Monthly Database Maintenance Window:
 * 1st day of the month between 01:00 and 01:30 South Africa Standard Time (Africa/Johannesburg).
 */
export function isInMonthlyMaintenanceWindowSast(date: Date = new Date()): boolean {
  const sast = getSastClockParts(date);
  return sast.dayOfMonth === 1 && sast.hour === 1 && sast.minute >= 0 && sast.minute < 30;
}

function getSastMonthKey(date: Date = new Date()): string {
  return getSastClockParts(date).monthKey;
}

function makeSubjectId(institutionType: SaInstitutionTypeKey, name: string): string {
  const hash = crypto
    .createHash('sha1')
    .update(`${institutionType}::${name.toLowerCase().trim()}`)
    .digest('hex')
    .slice(0, 10);
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  const prefix = institutionType.toLowerCase().replace(/[^a-z]/g, '').slice(0, 6);
  return `subj-${prefix}-${slug || 'mod'}-${hash}`;
}

function makeDirectoryEntryId(category: SaDirectoryCategory, name: string): string {
  const hash = crypto
    .createHash('sha1')
    .update(`${category}::${name.toLowerCase().trim()}`)
    .digest('hex')
    .slice(0, 10);
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  return `sadir-${category}-${slug || 'entry'}-${hash}`;
}

let inMemoryCatalogCache: { loadedAt: number; entries: StoredSaSubjectDoc[] } | null = null;
let inMemoryDirectoryCache: { loadedAt: number; entries: StoredSaDirectoryDoc[] } | null = null;
const MEMORY_TTL_MS = 10 * 60 * 1000;

export async function ensureSeededSaSubjectsDatabase(): Promise<StoredSaSubjectDoc[]> {
  if (inMemoryCatalogCache && Date.now() - inMemoryCatalogCache.loadedAt < MEMORY_TTL_MS) {
    return inMemoryCatalogCache.entries;
  }

  const existing = await listDocs<StoredSaSubjectDoc>('sa_subjects_modules');
  const existingKeys = new Set(existing.map((e) => `${e.institutionType}::${e.name.toLowerCase().trim()}`));
  const nowIso = new Date().toISOString();
  const monthKey = getSastMonthKey();
  const merged = [...existing];

  for (const key of Object.keys(SA_SUBJECTS_MODULES_CATALOG) as SaInstitutionTypeKey[]) {
    for (const item of SA_SUBJECTS_MODULES_CATALOG[key]) {
      const dedupKey = `${key}::${item.name.toLowerCase().trim()}`;
      if (existingKeys.has(dedupKey)) continue;
      existingKeys.add(dedupKey);
      const subjectId = makeSubjectId(key, item.name);
      const doc: StoredSaSubjectDoc = {
        subjectId,
        name: item.name,
        institutionType: key,
        category: item.category,
        aliases: item.aliases || [],
        source: 'seeded',
        updatedMonth: monthKey,
        updatedAt: nowIso,
      };
      await setDocRecord('sa_subjects_modules', subjectId, doc);
      merged.push(doc);
    }
  }

  inMemoryCatalogCache = { loadedAt: Date.now(), entries: merged };
  return merged;
}

export async function ensureSeededSaDirectoryCatalog(): Promise<StoredSaDirectoryDoc[]> {
  if (inMemoryDirectoryCache && Date.now() - inMemoryDirectoryCache.loadedAt < MEMORY_TTL_MS) {
    return inMemoryDirectoryCache.entries;
  }

  const existing = await listDocs<StoredSaDirectoryDoc>('sa_directory_catalog');
  const existingByKey = new Map<string, StoredSaDirectoryDoc>();
  for (const doc of existing) {
    existingByKey.set(`${doc.category}::${doc.name.toLowerCase().trim()}`, doc);
  }

  const nowIso = new Date().toISOString();
  const monthKey = getSastMonthKey();
  const allSeedLists: Array<SaDirectoryCatalogEntry & { certGroup?: string }> = [
    ...SA_SCHOOLS_DIRECTORY,
    ...SA_COLLEGES_DIRECTORY,
    ...SA_UNIVERSITIES_DIRECTORY,
    ...SA_COLLEGE_COURSES,
    ...SA_CERTIFICATIONS_TRAINING_DIRECTORY,
  ];

  const merged: StoredSaDirectoryDoc[] = [...existing];
  for (const item of allSeedLists) {
    const dedup = `${item.category}::${item.name.toLowerCase().trim()}`;
    const already = existingByKey.get(dedup);
    if (already) {
      if (item.certGroup && !(already as any).certGroup) {
        (already as any).certGroup = item.certGroup;
      }
      continue;
    }

    const entryId = makeDirectoryEntryId(item.category, item.name);
    const doc: StoredSaDirectoryDoc & { certGroup?: string } = {
      entryId,
      name: item.name,
      category: item.category,
      subCategory: item.subCategory,
      province: item.province,
      streams: item.streams,
      aliases: item.aliases || [],
      ...(item.certGroup ? { certGroup: item.certGroup } : {}),
      source: 'seeded',
      updatedMonth: monthKey,
      updatedAt: nowIso,
    };
    existingByKey.set(dedup, doc);
    await setDocRecord('sa_directory_catalog', entryId, doc);
    merged.push(doc);
  }

  inMemoryDirectoryCache = { loadedAt: Date.now(), entries: merged };
  return merged;
}

export async function syncMonthlySaSubjectsDatabase(force = false): Promise<{
  monthKey: string;
  addedCount: number;
  totalCount: number;
  skipped: boolean;
  maintenanceWindowActive: boolean;
}> {
  const monthKey = getSastMonthKey();
  const logId = `sa-subjects-monthly-${monthKey}`;
  const existingEntries = await ensureSeededSaSubjectsDatabase();
  const inWindow = isInMonthlyMaintenanceWindowSast();

  if (!force) {
    if (!inWindow) {
      return {
        monthKey,
        addedCount: 0,
        totalCount: existingEntries.length,
        skipped: true,
        maintenanceWindowActive: false,
      };
    }
    const marker = await getDocById('notification_logs', logId);
    if (marker) {
      return {
        monthKey,
        addedCount: 0,
        totalCount: existingEntries.length,
        skipped: true,
        maintenanceWindowActive: true,
      };
    }
  }

  const ai = getSharedGeminiClient();
  let addedCount = 0;

  if (ai) {
    try {
      const existingNamesByType: Record<SaInstitutionTypeKey, string[]> = {
        'High School': [],
        Tertiary: [],
        University: [],
        'Post Graduate': [],
      };
      for (const e of existingEntries) {
        existingNamesByType[e.institutionType]?.push(e.name);
      }

      const prompt = `You are maintaining South Africa's accredited Subjects & Modules directory (CAPS/IEB High School, DHET TVET NATED N1–N6/NCV/QCTO Tertiary Colleges, South African Public Universities, and Postgraduate/Honours/MBA/CA(SA) programmes).
Suggest up to 24 additional real, current South African subjects or modules across the 4 institution types (especially newly high-demand QCTO, CAPS, NCV, TVET NATED, Health Sciences, Mining, FinTech, Cloud, and Commerce modules) that are NOT already in the existing lists below:
${JSON.stringify(existingNamesByType)}

Return ONLY valid JSON matching the schema.`;

      const { response } = await generateContentWithQuotaGuard({
        ai,
        models: ['gemini-3.5-flash-lite'],
        isBackground: !force,
        buildRequest: () => ({
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                subjects: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      name: { type: Type.STRING },
                      institutionType: {
                        type: Type.STRING,
                        enum: ['High School', 'Tertiary', 'University', 'Post Graduate'],
                      },
                      category: { type: Type.STRING },
                      aliases: { type: Type.ARRAY, items: { type: Type.STRING } },
                    },
                    required: ['name', 'institutionType', 'category'],
                  },
                },
              },
              required: ['subjects'],
            },
          },
        }),
      });

      const parsed = response
        ? (JSON.parse(response.text || '{}') as {
            subjects?: Array<{
              name: string;
              institutionType: SaInstitutionTypeKey;
              category: string;
              aliases?: string[];
            }>;
          })
        : {};

      const seenLower = new Set(
        existingEntries.map((e) => `${e.institutionType}::${e.name.toLowerCase().trim()}`)
      );
      const nowIso = new Date().toISOString();

      for (const s of parsed.subjects || []) {
        const cleanName = String(s?.name || '').trim();
        if (cleanName.length < 3) continue;
        const instType = normalizeInstitutionTypeKey(s.institutionType);
        const dedupKey = `${instType}::${cleanName.toLowerCase()}`;
        if (seenLower.has(dedupKey)) continue;
        seenLower.add(dedupKey);

        const subjectId = makeSubjectId(instType, cleanName);
        const doc: StoredSaSubjectDoc = {
          subjectId,
          name: cleanName,
          institutionType: instType,
          category: String(s.category || 'Accredited Module').trim().slice(0, 60),
          aliases: Array.isArray(s.aliases)
            ? s.aliases.map((a) => String(a).trim()).filter(Boolean).slice(0, 5)
            : [],
          source: 'monthly_ai_sync',
          updatedMonth: monthKey,
          updatedAt: nowIso,
        };
        await setDocRecord('sa_subjects_modules', subjectId, doc);
        addedCount++;
      }

      if (addedCount > 0) {
        inMemoryCatalogCache = null;
      }
    } catch (err: any) {
      if (!isRateLimitError(err)) {
        console.warn('[SaSubjectsService] Monthly AI refresh warning:', err?.message || err);
      }
    }
  }

  await setDocRecord('notification_logs', logId, {
    logId,
    recipientEmail: 'system@spana.co.za',
    template: 'monthly_sa_subjects_sync',
    subject: `Monthly SA Subjects & Modules Sync (${monthKey})`,
    relatedCollection: 'sa_subjects_modules',
    status: 'sent',
    createdAt: new Date().toISOString(),
  });

  const refreshed = await ensureSeededSaSubjectsDatabase();
  return {
    monthKey,
    addedCount,
    totalCount: refreshed.length,
    skipped: false,
    maintenanceWindowActive: inWindow,
  };
}

export async function syncMonthlySaDirectoryDatabases(force = false): Promise<{
  monthKey: string;
  addedCount: number;
  totalCount: number;
  skipped: boolean;
  maintenanceWindowActive: boolean;
}> {
  const monthKey = getSastMonthKey();
  const logId = `sa-directory-monthly-${monthKey}`;
  const existingEntries = await ensureSeededSaDirectoryCatalog();
  const inWindow = isInMonthlyMaintenanceWindowSast();

  if (!force) {
    if (!inWindow) {
      return {
        monthKey,
        addedCount: 0,
        totalCount: existingEntries.length,
        skipped: true,
        maintenanceWindowActive: false,
      };
    }
    const marker = await getDocById('notification_logs', logId);
    if (marker) {
      return {
        monthKey,
        addedCount: 0,
        totalCount: existingEntries.length,
        skipped: true,
        maintenanceWindowActive: true,
      };
    }
  }

  const ai = getSharedGeminiClient();
  let addedCount = 0;

  if (ai) {
    try {
      const countsByCategory: Record<SaDirectoryCategory, number> = {
        school: 0,
        college: 0,
        university: 0,
        college_course: 0,
        certification: 0,
      };
      for (const e of existingEntries) {
        countsByCategory[e.category] = (countsByCategory[e.category] || 0) + 1;
      }

      const prompt = `You maintain South Africa's verified national education & training catalog (Primary/High/Secondary Schools, Public TVET & Registered Private Colleges, Registered SA Universities, Accredited College Courses/Programmes with Streams, and QCTO/SETA/Statutory Certifications & Short Courses).
Current database counts: ${JSON.stringify(countsByCategory)}.
Suggest up to 20 additional real, verified South African entries (schools across rural/urban provinces, newly registered technical/QCTO private colleges, accredited college programmes with streams, or high-demand SA certifications) not commonly listed yet.
Return ONLY valid JSON.`;

      const { response } = await generateContentWithQuotaGuard({
        ai,
        models: ['gemini-3.5-flash-lite'],
        isBackground: !force,
        buildRequest: () => ({
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                entries: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      name: { type: Type.STRING },
                      category: {
                        type: Type.STRING,
                        enum: ['school', 'college', 'university', 'college_course', 'certification'],
                      },
                      subCategory: { type: Type.STRING },
                      province: { type: Type.STRING },
                      streams: { type: Type.ARRAY, items: { type: Type.STRING } },
                    },
                    required: ['name', 'category', 'subCategory'],
                  },
                },
              },
              required: ['entries'],
            },
          },
        }),
      });

      const parsed = response
        ? (JSON.parse(response.text || '{}') as {
            entries?: Array<{
              name: string;
              category: SaDirectoryCategory;
              subCategory: string;
              province?: string;
              streams?: string[];
            }>;
          })
        : {};

      const seenLower = new Set(
        existingEntries.map((e) => `${e.category}::${e.name.toLowerCase().trim()}`)
      );
      const nowIso = new Date().toISOString();

      for (const item of parsed.entries || []) {
        const cleanName = String(item?.name || '').trim();
        if (cleanName.length < 4) continue;
        const cat = item.category;
        const dedup = `${cat}::${cleanName.toLowerCase()}`;
        if (seenLower.has(dedup)) continue;
        seenLower.add(dedup);

        const entryId = makeDirectoryEntryId(cat, cleanName);
        const doc: StoredSaDirectoryDoc = {
          entryId,
          name: cleanName,
          category: cat,
          subCategory: String(item.subCategory || 'Accredited SA Entry').trim().slice(0, 80),
          province: item.province ? String(item.province).trim().slice(0, 60) : 'National',
          streams: Array.isArray(item.streams)
            ? item.streams.map((s) => String(s).trim()).filter(Boolean).slice(0, 8)
            : undefined,
          source: 'monthly_ai_sync',
          updatedMonth: monthKey,
          updatedAt: nowIso,
        };
        await setDocRecord('sa_directory_catalog', entryId, doc);
        addedCount++;
      }

      if (addedCount > 0) {
        inMemoryDirectoryCache = null;
      }
    } catch (err: any) {
      if (!isRateLimitError(err)) {
        console.warn('[SaDirectoryService] Monthly AI directory sync warning:', err?.message || err);
      }
    }
  }

  await setDocRecord('notification_logs', logId, {
    logId,
    recipientEmail: 'system@spana.co.za',
    template: 'monthly_sa_directory_sync',
    subject: `Monthly SA Institutions, Courses & Certifications Sync (${monthKey})`,
    relatedCollection: 'sa_directory_catalog',
    status: 'sent',
    createdAt: new Date().toISOString(),
  });

  const refreshed = await ensureSeededSaDirectoryCatalog();
  return {
    monthKey,
    addedCount,
    totalCount: refreshed.length,
    skipped: false,
    maintenanceWindowActive: inWindow,
  };
}

export async function searchSaSubjects(params: {
  institutionType?: string;
  query?: string;
  exclude?: string[];
  limit?: number;
}): Promise<{
  institutionType: SaInstitutionTypeKey;
  monthKey: string;
  results: Array<{ name: string; category: string; institutionType: SaInstitutionTypeKey }>;
}> {
  const instKey = normalizeInstitutionTypeKey(params.institutionType);
  const allEntries = await ensureSeededSaSubjectsDatabase();
  const excludeSet = new Set((params.exclude || []).map((e) => e.toLowerCase().trim()));
  const qLower = String(params.query || '').trim().toLowerCase();
  const maxItems = Math.max(1, Math.min(25, Number(params.limit) || 10));

  const pool = allEntries.filter(
    (e) => e.institutionType === instKey && !excludeSet.has(e.name.toLowerCase().trim())
  );

  let matched: StoredSaSubjectDoc[];
  if (!qLower) {
    matched = pool.slice(0, maxItems);
  } else {
    const tokens = qLower.split(/\s+/).filter(Boolean);
    const scored: Array<{ entry: StoredSaSubjectDoc; rank: number }> = [];
    for (const entry of pool) {
      const nameLower = entry.name.toLowerCase();
      const catLower = entry.category.toLowerCase();
      const aliasJoined = (entry.aliases || []).join(' ').toLowerCase();
      const combined = `${nameLower} ${catLower} ${aliasJoined}`;
      let rank = 0;
      if (nameLower.startsWith(qLower)) rank += 100;
      else if (nameLower.includes(qLower)) rank += 75;
      else if (aliasJoined.includes(qLower)) rank += 65;
      else if (catLower.includes(qLower)) rank += 35;

      if (tokens.length > 0 && tokens.every((t) => combined.includes(t))) {
        rank += 40;
      } else if (tokens.some((t) => t.length >= 2 && combined.includes(t))) {
        rank += 20;
      }
      if (rank > 0) scored.push({ entry, rank });
    }
    scored.sort((a, b) => b.rank - a.rank || a.entry.name.localeCompare(b.entry.name));
    matched = scored.slice(0, maxItems).map((s) => s.entry);
  }

  return {
    institutionType: instKey,
    monthKey: getSastMonthKey(),
    results: matched.map((m) => ({
      name: m.name,
      category: m.category,
      institutionType: m.institutionType,
    })),
  };
}

const CERT_GROUP_BY_NAME = new Map<string, string>(
  SA_CERTIFICATIONS_TRAINING_DIRECTORY.map((c) => [c.name.toLowerCase().trim(), c.certGroup])
);

export async function searchSaDirectoryEntries(params: {
  category: SaDirectoryCategory;
  query?: string;
  exclude?: string[];
  limit?: number;
  certGroup?: 'tools' | 'workplace' | 'general';
}): Promise<{
  category: SaDirectoryCategory;
  monthKey: string;
  results: SaDirectoryCatalogEntry[];
}> {
  const allEntries = await ensureSeededSaDirectoryCatalog();
  let pool = allEntries.filter((e) => e.category === params.category);

  if (params.category === 'certification' && params.certGroup) {
    pool = pool.filter((e) => {
      const explicitGroup = (e as any).certGroup || CERT_GROUP_BY_NAME.get(e.name.toLowerCase().trim());
      if (explicitGroup) return explicitGroup === params.certGroup;
      const sub = (e.subCategory || '').toLowerCase();
      if (params.certGroup === 'tools') return sub.includes('workplace tools');
      if (params.certGroup === 'workplace') return sub.includes('workplace certificates');
      return !sub.includes('workplace tools') && !sub.includes('workplace certificates');
    });
  }

  const maxItems = Math.max(1, Math.min(25, Number(params.limit) || 10));
  const matched = searchLocalDirectoryCatalog(
    pool,
    params.query || '',
    params.exclude || [],
    maxItems
  );
  return {
    category: params.category,
    monthKey: getSastMonthKey(),
    results: matched,
  };
}

export function getMaintenanceStatusSnapshot(date: Date = new Date()): {
  timezone: string;
  sastClock: SastClockParts;
  weekly: {
    schedule: string;
    active: boolean;
  };
  monthly: {
    schedule: string;
    active: boolean;
  };
} {
  const sast = getSastClockParts(date);
  const weeklyActive =
    sast.weekday === 'Sun' && sast.hour === 1 && sast.minute >= 0 && sast.minute < 15;
  const monthlyActive = isInMonthlyMaintenanceWindowSast(date);
  return {
    timezone: 'Africa/Johannesburg (SAST)',
    sastClock: sast,
    weekly: {
      schedule: 'Every Sunday · 01:00–01:15 SAST',
      active: weeklyActive,
    },
    monthly: {
      schedule: '1st of Every Month · 01:00–01:30 SAST',
      active: monthlyActive,
    },
  };
}

let monthlySubjectsSchedulerStarted = false;

export function startMonthlySubjectsSyncScheduler(): void {
  if (monthlySubjectsSchedulerStarted) return;
  monthlySubjectsSchedulerStarted = true;

  // Seed static SA databases cleanly on boot without hitting AI endpoints
  setTimeout(() => {
    void Promise.all([ensureSeededSaSubjectsDatabase(), ensureSeededSaDirectoryCatalog()]).catch((err) => {
      console.warn('[SaMonthlyMaintenance] Initial seed warning:', err?.message || err);
    });
  }, 5_000);

  // Poll every 60s so the strict 1st-of-month 01:00–01:30 SAST maintenance window is never missed
  const checkMonthlyMaintenanceWindow = async () => {
    try {
      if (!isInMonthlyMaintenanceWindowSast()) return;
      await syncMonthlySaSubjectsDatabase(false);
      await syncMonthlySaDirectoryDatabases(false);
    } catch (err: any) {
      console.warn('[SaMonthlyMaintenance] Scheduler check failed:', err?.message || err);
    }
  };

  setInterval(() => {
    void checkMonthlyMaintenanceWindow();
  }, 60_000);
}
