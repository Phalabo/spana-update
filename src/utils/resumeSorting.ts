import { isPresentPeriodMarker, normalizeWorkExperiencePeriod } from './cvMatchParameters';

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

/**
 * Extracts a numeric YYYYMM sort key from a date or year string.
 * Returns -1 when no valid 4-digit year is present so undated entries sort last.
 */
export function extractDateSortValue(dateStr?: string, mode: 'first' | 'last' = 'first'): number {
  const raw = (dateStr || '').trim();
  if (!raw) return -1;

  const yearMatches = raw.match(/\b(19|20)\d{2}\b/g);
  if (!yearMatches || yearMatches.length === 0) return -1;

  const yearStr = mode === 'last' ? yearMatches[yearMatches.length - 1] : yearMatches[0];
  const year = parseInt(yearStr, 10);
  if (!Number.isFinite(year)) return -1;

  let month = 0;
  const lower = raw.toLowerCase();
  for (const [name, num] of Object.entries(MONTH_MAP)) {
    if (new RegExp(`\\b${name}\\b`).test(lower)) {
      month = num;
      break;
    }
  }

  if (month === 0) {
    const slashMatch = raw.match(/\b(0?[1-9]|1[0-2])\s*[\/-]\s*(19|20)\d{2}\b/);
    const isoMatch = raw.match(/\b(19|20)\d{2}\s*[\/-]\s*(0?[1-9]|1[0-2])\b/);
    if (slashMatch) {
      month = parseInt(slashMatch[1], 10);
    } else if (isoMatch) {
      month = parseInt(isoMatch[2], 10);
    }
  }

  return year * 100 + month;
}

/**
 * Sorts work experience items in descending order using startDate year (newest start year first),
 * keeping active/current roles ahead of undated roles when startDate is missing.
 */
export function sortExperienceDescending<T extends { startDate?: string; endDate?: string; isCurrent?: boolean }>(items: T[]): T[] {
  return items
    .map((item, idx) => {
      const period = normalizeWorkExperiencePeriod({
        startDate: item.startDate,
        endDate: item.endDate,
        isCurrent: item.isCurrent,
      });
      const startKey = extractDateSortValue(period.startDate, 'first');
      const isPresent = Boolean(period.isCurrent) || isPresentPeriodMarker(period.endDate);
      const endKey = isPresent ? 999999 : extractDateSortValue(period.endDate, 'last');
      const key = startKey >= 0 ? startKey : endKey;
      return { item, idx, key, isPresent };
    })
    .sort((a, b) => {
      if (b.key !== a.key) return b.key - a.key;
      if (a.isPresent !== b.isPresent) return a.isPresent ? -1 : 1;
      return a.idx - b.idx;
    })
    .map((entry) => entry.item);
}

/**
 * Sorts qualifications/education items in descending order using graduationDate year (newest first).
 */
export function sortEducationDescending<T extends { graduationDate?: string }>(items: T[]): T[] {
  return items
    .map((item, idx) => ({ item, idx, key: extractDateSortValue(item.graduationDate, 'last') }))
    .sort((a, b) => {
      if (b.key !== a.key) return b.key - a.key;
      return a.idx - b.idx;
    })
    .map((entry) => entry.item);
}
