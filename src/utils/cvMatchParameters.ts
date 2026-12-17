import { ResumeData, ExperienceItem, EducationItem, DeducedCandidateProfile, CandidateAcademicEntry } from '../types/resume';
import { normalizeInstitutionTypeKey, type SaInstitutionTypeKey } from '../data/saSubjectsModules';
import { buildCandidateStructuredSections, stripPostAndSalaryGrades } from './qualificationHierarchy';

export const MARITAL_STATUS_OPTIONS = [
  'Single',
  'Married',
  'Divorced',
  'Widowed',
] as const;

export const DRIVING_LICENSE_OPTIONS = [
  'None / No Driving License',
  "Learner's Licence",
  'Driver’s license Code 8/B',
  'Driver’s license Code 8/EB',
  'Driver’s license Code 10/C1',
  'Driver’s license Code 10/C1 + PrDP',
  'Driver’s license Code 14/EC',
  'Driver’s license Code 14/EC + PrDP',
  'Driver’s license Code A',
] as const;

export const HIGH_SCHOOL_GRADE_OPTIONS = [
  'No Formal Education',
  'Grade 1',
  'Grade 2',
  'Grade 3',
  'Grade 4',
  'Grade 5',
  'Grade 6',
  'Grade 7',
  'Grade 8',
  'Grade 9',
  'Grade 10',
  'Grade 11',
  'Grade 12 (Matric)',
] as const;

export function combinePhysicalAddressLine(parts: {
  streetAddress?: string;
  suburb?: string;
  city?: string;
  areaCode?: string;
}): string {
  return [parts.streetAddress, parts.suburb, parts.city, parts.areaCode]
    .map((s) => (typeof s === 'string' ? s.trim() : ''))
    .filter(Boolean)
    .join(', ');
}

export interface ExtractedSaIdAgeResult {
  age: number | null;
  birthYear: number | null;
  birthMonth: number | null;
  birthDay: number | null;
  validPrefix: boolean;
}

/**
 * Extracts candidate age from the first 6 digits (YYMMDD) of a South African ID number.
 */
export function extractAgeFromSaId(idNumber?: string, referenceDate: Date = new Date()): ExtractedSaIdAgeResult {
  const digits = String(idNumber || '').replace(/\D+/g, '');
  if (digits.length < 6) {
    return { age: null, birthYear: null, birthMonth: null, birthDay: null, validPrefix: false };
  }

  const yy = parseInt(digits.slice(0, 2), 10);
  const mm = parseInt(digits.slice(2, 4), 10);
  const dd = parseInt(digits.slice(4, 6), 10);

  if (!Number.isFinite(yy) || !Number.isFinite(mm) || !Number.isFinite(dd) || mm < 1 || mm > 12 || dd < 1 || dd > 31) {
    return { age: null, birthYear: null, birthMonth: null, birthDay: null, validPrefix: false };
  }

  const refYear = referenceDate.getFullYear();
  const refMonth = referenceDate.getMonth() + 1;
  const refDay = referenceDate.getDate();

  // Resolve 2-digit year into 19xx or 20xx (working age >= 14 preferred, fallback 19xx)
  const cand2000 = 2000 + yy;
  const birthYear = cand2000 <= refYear - 14 ? cand2000 : 1900 + yy;

  const daysInMonth = new Date(birthYear, mm, 0).getDate();
  if (dd > daysInMonth) {
    return { age: null, birthYear: null, birthMonth: null, birthDay: null, validPrefix: false };
  }

  let age = refYear - birthYear;
  if (refMonth < mm || (refMonth === mm && refDay < dd)) {
    age -= 1;
  }

  if (age < 14 || age > 105) {
    return { age: null, birthYear: null, birthMonth: null, birthDay: null, validPrefix: false };
  }

  return {
    age,
    birthYear,
    birthMonth: mm,
    birthDay: dd,
    validPrefix: true,
  };
}

export interface NormalizedLicenseInfo {
  rank: number; // 0 = none/learner, 1 = Code A, 2 = Code 8/B/EB, 3 = Code 10/C1, 4 = Code 14/EC
  codeLabel: string;
  hasLicense: boolean;
  hasPrdp: boolean;
  isLearnerOnly: boolean;
  raw: string;
}

export function normalizeDrivingLicenseClass(raw?: string): NormalizedLicenseInfo {
  const s = String(raw || '').trim();
  const lower = s.toLowerCase();
  if (!lower || /\b(none|no\s+driv|n\/a|unlicensed)\b/.test(lower)) {
    return { rank: 0, codeLabel: 'None', hasLicense: false, hasPrdp: false, isLearnerOnly: false, raw: s };
  }
  const hasPrdp = /\b(prdp|pdp)\b/.test(lower);
  if (/\blearner/i.test(lower)) {
    return { rank: 0, codeLabel: "Learner's Licence", hasLicense: false, hasPrdp: false, isLearnerOnly: true, raw: s };
  }
  if (/\b(code\s*14|\bec1?\b|heavy\s*articulated)\b/.test(lower)) {
    return {
      rank: 4,
      codeLabel: hasPrdp ? 'Driver’s license Code 14/EC + PrDP' : 'Driver’s license Code 14/EC',
      hasLicense: true,
      hasPrdp,
      isLearnerOnly: false,
      raw: s,
    };
  }
  if (/\b(code\s*10|\bc1\b|\bc\b|heavy\s*vehicle)\b/.test(lower)) {
    return {
      rank: 3,
      codeLabel: hasPrdp ? 'Driver’s license Code 10/C1 + PrDP' : 'Driver’s license Code 10/C1',
      hasLicense: true,
      hasPrdp,
      isLearnerOnly: false,
      raw: s,
    };
  }
  if (/\b(code\s*8|code\s*b|code\s*eb|\beb\b|\bb\b|light\s*(?:motor\s*)?vehicle)\b/.test(lower)) {
    return {
      rank: 2,
      codeLabel: /\beb\b/.test(lower)
        ? hasPrdp
          ? 'Driver’s license Code 8/EB + PrDP'
          : 'Driver’s license Code 8/EB'
        : hasPrdp
        ? 'Driver’s license Code 8/B + PrDP'
        : 'Driver’s license Code 8/B',
      hasLicense: true,
      hasPrdp,
      isLearnerOnly: false,
      raw: s,
    };
  }
  if (/\b(code\s*a|motorcycle)\b/.test(lower)) {
    return { rank: 1, codeLabel: 'Driver’s license Code A', hasLicense: true, hasPrdp: false, isLearnerOnly: false, raw: s };
  }
  if (/\b((?:driver'?s?|driving)\s*licen[cs]e|valid\s*(?:sa\s*|south\s*african?\s*)?licen[cs]e|prdp|pdp|clean\s*licen[cs]e)\b/.test(lower)) {
    return {
      rank: 1,
      codeLabel: hasPrdp ? 'Valid Driver’s License + PrDP' : 'Valid Driver’s License',
      hasLicense: true,
      hasPrdp,
      isLearnerOnly: false,
      raw: s,
    };
  }
  return { rank: 1, codeLabel: s, hasLicense: true, hasPrdp, isLearnerOnly: false, raw: s };
}

/**
 * Formats a driving licence cleanly for CV display with "Driver’s license Code ..." prefix.
 * Examples: "Code 10 / Code C1 (Heavy Vehicle)" -> "Driver’s license Code 10/C1"
 */
export function formatShortDrivingLicense(raw?: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  const norm = normalizeDrivingLicenseClass(s);
  if (!norm.hasLicense && !norm.isLearnerOnly) {
    return /\b(none|no\s+driv)/i.test(s) ? 'None' : '';
  }
  if (norm.codeLabel && norm.codeLabel !== s) {
    return norm.codeLabel;
  }
  const cleaned = s
    .replace(/\([^)]*(?:vehicle|motor|heavy|light|articulated|trailer|weight|kg|ton|gvm|sa license|valid)[^)]*\)/gi, '')
    .replace(/\s*\/\s*Code\s*/gi, '/')
    .replace(/\s+/g, ' ')
    .trim();
  return /^code\s+/i.test(cleaned) ? `Driver’s license ${cleaned}` : cleaned;
}

export const PRESENT_PERIOD_TEXT_RE =
  /^(?:present|presently|current|currently(?:\s+(?:working|employed))?|now|until\s*now|till?\s*now|up\s*to\s*now|until\s*present|till?\s*present|to\s*present|ongoing|to\s*date|till?\s*date|up\s*to\s*date|today|as\s*of\s*(?:now|today)|still\s*(?:working|employed|here)|working\s*here|active)$/i;

export function isPresentPeriodMarker(raw?: string | null): boolean {
  const s = String(raw || '').trim().replace(/[.,;:]+$/, '').trim();
  if (!s) return false;
  return PRESENT_PERIOD_TEXT_RE.test(s);
}

export interface NormalizedWorkPeriod {
  startDate: string;
  endDate: string;
  isCurrent: boolean;
}

const DATE_RANGE_SPLIT_RE =
  /^(.+?)\s*(?:–|—|-|\bto\b|\buntil\b|\btill\b)\s*(.+)$/i;

/**
 * Deduces normalized { startDate, endDate, isCurrent } from raw work-experience date inputs,
 * handling phrases like "until now", "till now", "to present", "ongoing", "still working",
 * trailing open dashes ("Jan 2021 -"), and combined ranges pasted into a single field.
 */
export function normalizeWorkExperiencePeriod(input: {
  startDate?: string | null;
  endDate?: string | null;
  isCurrent?: boolean | null;
}): NormalizedWorkPeriod {
  let start = String(input?.startDate || '').trim();
  let end = String(input?.endDate || '').trim();
  let isCurrent = Boolean(input?.isCurrent);

  // Check if startDate contains a full combined range while endDate is blank
  // e.g. "Jan 2021 - until now", "2020 to present", "Mar 2019 - Dec 2023", or "Jan 2021 -"
  if (start && !end) {
    const trailingOpenDash = start.match(/^(.+?)\s*(?:-|–|—)\s*$/);
    if (trailingOpenDash && trailingOpenDash[1].trim()) {
      start = trailingOpenDash[1].trim();
      end = 'Present';
      isCurrent = true;
    } else {
      const untilSplit = start.match(
        /^(.+?)(?:\s*(?:–|—|-)\s*|\s+)(until\s+now|till?\s+now|until\s+present|till?\s+present|to\s+present|to\s+date|till?\s+date|up\s+to\s+now|until\s+today|till?\s+today)$/i
      );
      if (untilSplit && untilSplit[1].trim()) {
        start = untilSplit[1].trim();
        end = 'Present';
        isCurrent = true;
      } else {
        const rangeMatch = start.match(DATE_RANGE_SPLIT_RE);
        if (rangeMatch && rangeMatch[1].trim() && rangeMatch[2].trim()) {
          start = rangeMatch[1].trim();
          end = rangeMatch[2].trim();
        }
      }
    }
  }

  // Check if user pasted a combined range into endDate while startDate is blank
  if (!start && end) {
    const untilSplit = end.match(
      /^(.+?)(?:\s*(?:–|—|-)\s*|\s+)(until\s+now|till?\s+now|until\s+present|till?\s+present|to\s+present|to\s+date|till?\s+date|up\s+to\s+now|until\s+today|till?\s+today)$/i
    );
    if (untilSplit && untilSplit[1].trim()) {
      start = untilSplit[1].trim();
      end = 'Present';
      isCurrent = true;
    } else {
      const rangeMatch = end.match(DATE_RANGE_SPLIT_RE);
      if (rangeMatch && rangeMatch[1].trim() && rangeMatch[2].trim()) {
        start = rangeMatch[1].trim();
        end = rangeMatch[2].trim();
      }
    }
  }

  if (isPresentPeriodMarker(end)) {
    isCurrent = true;
    end = 'Present';
  } else if (isCurrent) {
    end = 'Present';
  }

  return {
    startDate: start,
    endDate: end,
    isCurrent,
  };
}

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

export function parseMonthYearToken(raw?: string, defaultMonth = 1): { year: number; month: number } | null {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null;

  const yearMatch = s.match(/(?:19|20)\d{2}/);
  if (!yearMatch) return null;
  const year = parseInt(yearMatch[0], 10);

  // Check named month
  for (const [name, num] of Object.entries(MONTH_NAME_MAP)) {
    if (new RegExp(`\\b${name}\\b`, 'i').test(s)) {
      return { year, month: num };
    }
  }

  // Check DD/MM/YYYY or MM/DD/YYYY first (3 numeric parts)
  const dmyMatch = s.match(/\b(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(?:19|20)\d{2}\b/);
  if (dmyMatch) {
    const first = parseInt(dmyMatch[1], 10);
    const second = parseInt(dmyMatch[2], 10);
    const month = second >= 1 && second <= 12 ? second : first >= 1 && first <= 12 ? first : defaultMonth;
    return { year, month };
  }

  // Check numeric MM/YYYY
  const slashMatch = s.match(/\b(0?[1-9]|1[0-2])\s*[/.-]\s*(?:19|20)\d{2}\b/);
  if (slashMatch) {
    return { year, month: parseInt(slashMatch[1], 10) };
  }

  // Check ISO YYYY-MM or YYYY/MM
  const isoMatch = s.match(/\b(?:19|20)\d{2}\s*[/.-]\s*(0?[1-9]|1[0-2])\b/);
  if (isoMatch) {
    return { year, month: parseInt(isoMatch[1], 10) };
  }

  return { year, month: defaultMonth };
}

export interface ParsedExperienceRole {
  jobTitle: string;
  startDate: string;
  endDate: string;
  isCurrent: boolean;
  months: number;
}

export function extractWorkExperienceMetrics(
  experience?: ExperienceItem[],
  nowDate: Date = new Date()
): {
  roles: ParsedExperienceRole[];
  jobTitles: string[];
  totalMonths: number;
  totalYears: number;
} {
  const list = Array.isArray(experience) ? experience : [];
  if (list.length === 0) {
    return { roles: [], jobTitles: [], totalMonths: 0, totalYears: 0 };
  }

  const nowAbs = nowDate.getFullYear() * 12 + (nowDate.getMonth() + 1);
  const intervals: Array<[number, number]> = [];
  const roles: ParsedExperienceRole[] = [];
  const jobTitles: string[] = [];

  for (const exp of list) {
    const title = String(exp?.role || '').trim();
    if (title) jobTitles.push(title);

    const period = normalizeWorkExperiencePeriod({
      startDate: exp?.startDate,
      endDate: exp?.endDate,
      isCurrent: exp?.isCurrent,
    });

    const startParsed = parseMonthYearToken(period.startDate, 1);
    const endParsed = period.isCurrent
      ? { year: nowDate.getFullYear(), month: nowDate.getMonth() + 1 }
      : parseMonthYearToken(period.endDate, 12);

    let months = 0;
    if (startParsed && endParsed) {
      const startAbs = startParsed.year * 12 + startParsed.month;
      const endAbs = Math.min(nowAbs, endParsed.year * 12 + endParsed.month);
      if (endAbs >= startAbs) {
        months = Math.max(1, endAbs - startAbs + 1);
        intervals.push([startAbs, endAbs]);
      }
    } else if (startParsed) {
      const startAbs = startParsed.year * 12 + startParsed.month;
      if (nowAbs >= startAbs) {
        months = Math.max(1, nowAbs - startAbs + 1);
        intervals.push([startAbs, nowAbs]);
      }
    }

    roles.push({
      jobTitle: title,
      startDate: period.startDate,
      endDate: period.endDate,
      isCurrent: period.isCurrent,
      months,
    });
  }

  // Merge overlapping employment date intervals so simultaneous roles don't double-count years
  let mergedMonths = 0;
  if (intervals.length > 0) {
    intervals.sort((a, b) => a[0] - b[0]);
    const merged: Array<[number, number]> = [intervals[0]];
    for (let i = 1; i < intervals.length; i++) {
      const prev = merged[merged.length - 1];
      const curr = intervals[i];
      if (curr[0] <= prev[1] + 1) {
        prev[1] = Math.max(prev[1], curr[1]);
      } else {
        merged.push(curr);
      }
    }
    mergedMonths = merged.reduce((sum, [s, e]) => sum + Math.max(1, e - s + 1), 0);
  } else {
    mergedMonths = roles.reduce((sum, r) => sum + r.months, 0);
  }

  const totalYears = Math.max(0, Math.round(mergedMonths / 12));
  return {
    roles,
    jobTitles: Array.from(new Set(jobTitles)),
    totalMonths: mergedMonths,
    totalYears,
  };
}

export function parseHighSchoolGradeNumber(raw?: string): number | null {
  const s = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\b(?:salary|sal\.?|post|pay|job|task|paterson|hay|peromnes|osd|bar)\s*(?:grade|gr\.?|level|lvl)\s*[-:]?\s*[a-f]?\d{1,2}[a-z]?\b/gi, ' ')
    .replace(/\b(?:nurse|nursing|practitioner|social\s+worker|educator|teacher|artisan|technician|officer|clerk|assistant|inspector|psira|security)\s*(?:[-–:/(,]\s*)*(?:grade|gr\.?|level)\s*(?:[1-9]|1[0-6]|[a-e])(?:\s*\))?/gi, ' ')
    .replace(/\bgrade\s*[1-7]\b(?!\s*(?:to|-)\s*(?:1[0-2]|[89]))/gi, ' ')
    .replace(/\bgrade\s*[a-e]\b/gi, ' ');
  if (!s.trim()) return null;
  if (/no\s+formal|none|uneducated/.test(s)) return 0;
  if (/\b(matric|national\s+senior\s+certificate|\bnsc\b|senior\s+certificate|nated\s*n3|\bn3\b)\b/.test(s)) return 12;
  const gMatch = s.match(/\bgrade\s*(1[0-2]|[89])\b/i);
  if (gMatch) return parseInt(gMatch[1], 10);
  if (/\bstandard\s*10\b|\bstd\s*10\b/.test(s)) return 12;
  if (/\bstandard\s*8\b|\bstd\s*8\b/.test(s)) return 10;
  return null;
}

const INCOMPLETE_EDU_TEXT_RE =
  /\b(currently\s*enrolled|in[\s-]?progress|incomplete|unfinished|pending(?:\s+completion)?|present|ongoing|current|expected|anticipated|studying|pursuing|attending|tbc|tbd|not\s*completed|not\s*yet\s*completed)\b/i;

export function isEducationRecordIncomplete(edu?: Partial<EducationItem> | null): boolean {
  if (!edu) return true;
  const statusStr = String(edu.enrollmentStatus || '').trim();
  if (statusStr && statusStr.toLowerCase() !== 'completed') {
    if (/enrolled|incomplete|in[\s_-]?progress|studying|pursuing|pending|unfinished|ongoing|current/i.test(statusStr)) {
      return true;
    }
  }
  const gradStr = String(edu.graduationDate || '').trim();
  if (gradStr) {
    if (INCOMPLETE_EDU_TEXT_RE.test(gradStr)) return true;
    const years = Array.from(gradStr.matchAll(/\b((?:19|20)\d{2})\b/g))
      .map((m) => parseInt(m[1], 10))
      .filter((y) => Number.isFinite(y));
    const currentYear = new Date().getFullYear();
    if (years.length > 0 && Math.max(...years) > currentYear) {
      return true;
    }
  }
  const textFields = [
    edu.qualificationLevel,
    edu.degree,
    edu.course,
    edu.highestLevelObtained,
    edu.honors,
  ]
    .filter(Boolean)
    .join(' ');
  if (
    /\b(currently\s*enrolled|in[\s-]?progress|incomplete|unfinished|not\s*completed|pending\s*completion|currently\s*studying|currently\s*pursuing)\b/i.test(
      textFields
    )
  ) {
    return true;
  }
  return false;
}

function resolveEducationInstitutionCategory(edu: EducationItem): SaInstitutionTypeKey {
  const rawLevel = String(edu.level || '').trim();
  if (rawLevel) {
    return normalizeInstitutionTypeKey(rawLevel);
  }
  const combined = `${edu.qualificationLevel || ''} ${edu.degree || ''} ${edu.course || ''} ${edu.highestLevelObtained || ''} ${edu.institution || ''}`.toLowerCase();
  if (/\b(phd|doctorate|masters|mba|msc|mcom|med\b|llm|honours|hons|pgdip|postgrad|post-grad|cta)\b/.test(combined)) {
    return 'Post Graduate';
  }
  if (/\b(bachelor|bcom|bsc|beng|btech|ba\b|llb|\bdegree\b|university)\b/.test(combined)) {
    return 'University';
  }
  if (/\b(tvet|college|nated|ncv|n[1-6]\b|diploma|ndip|higher\s*certificate|advanced\s*certificate|red\s*seal|trade\s*test|certificate)\b/.test(combined)) {
    return 'Tertiary';
  }
  if (/\b(high\s*school|secondary\s*school|matric|grade\s*\d+|std\.?\s*\d+|standard\s*\d+|nsc|senior\s*certificate|no\s*formal|school)\b/.test(combined)) {
    return 'High School';
  }
  return 'High School';
}

export function inferNqfTierFromEducation(edu: EducationItem): number {
  if (isEducationRecordIncomplete(edu)) return 0;
  const hasExplicitLevel = String(edu.level || '').trim().length > 0;
  const levelKey = resolveEducationInstitutionCategory(edu);
  const highestLvl = String(edu.highestLevelObtained || '').toLowerCase();
  const qualLevel = String(edu.qualificationLevel || '').toLowerCase();
  const tertiaryType = String(edu.tertiaryType || '').toLowerCase();
  const rawCombinedEdu = `${edu.level || ''} ${tertiaryType} ${qualLevel} ${edu.degree || ''} ${edu.course || ''} ${edu.stream || ''} ${edu.major || ''} ${edu.field || ''} ${highestLvl}`;
  const degreeLower = stripPostAndSalaryGrades(rawCombinedEdu).toLowerCase();

  // Explicit Postgraduate NQF 8–10 (must precede undergrad checks)
  if (/\b(phd|doctorate|masters|mba|msc|mcom|med\b|llm|honours|hons|pgdip|postgrad|post-grad|ca\(sa\)|cta|nqf\s*(?:level\s*)?(?:8|9|10))\b/.test(degreeLower)) {
    if (/\b(llb|beng|b\.?eng|mbchb|bds|bchd|bachelor\s+of\s+dental\s+surgery|bachelor\s+of\s+medicine|professional bachelor)\b/.test(degreeLower) && !/\b(honours|hons|masters|phd|pgdip|postgrad)\b/.test(degreeLower)) {
      return 5;
    }
    return 6;
  }

  // Advanced Diploma / BTech / Bachelor's Degree (NQF 7 / Professional Bachelor's NQF 8)
  if (/\b(advanced diploma|adv\s*dip|bachelor|bcom|bsc|beng|btech|ba\b|llb|\bdegree\b|nqf\s*(?:level\s*)?7)\b/.test(degreeLower)) {
    return 5;
  }

  // National Diploma / Advanced Certificate / N5–N6 / Red Seal (NQF 6)
  if (/\b(n5|n6|national diploma|ndip|advanced certificate|red seal|trade test|\bdiploma\b|nqf\s*(?:level\s*)?6)\b/.test(degreeLower) && !/\b(postgraduate diploma|pgdip|advanced diploma)\b/.test(degreeLower)) {
    return 4;
  }

  // Higher Certificate / NCV Level 4 / N4 / Accredited Certificate (NQF 5 / 4-5)
  if (/\b(higher certificate|ncv\s*(?:level\s*)?4|n4\b|nqf\s*(?:level\s*)?5)\b/.test(degreeLower)) {
    return 3;
  }

  // NATED N3 satisfies Grade 12 / Matric equivalent (tier 2); N1–N2 & NCV 1–3 are below Grade 12 (tier 1)
  if (/\b(nated\s*n3|\bn3\b)\b/.test(degreeLower) && !/\b(n[456]\b|ncv\s*(?:level\s*)?4)\b/.test(degreeLower)) {
    return 2; // NATED N3 (Grade 12 / NQF 4 equivalent)
  }
  if (/\b(ncv\s*(?:level\s*)?[123]|n[12]\b)\b/.test(degreeLower) && !/\b(ncv\s*(?:level\s*)?4|n[3-6]\b)\b/.test(degreeLower)) {
    return 1; // N1–N2 / NCV 1–3 (Below Grade 12)
  }

  if (/\b(certificate)\b/.test(degreeLower) && !/\b(senior\s+certificate|matric|grade\s*12|nsc|n3\b)\b/.test(degreeLower)) {
    return 3; // Accredited certificate (NQF 4–5)
  }

  // High School grade-level granularity BEFORE levelKey fallback so missing edu.level doesn't inflate Grade 10/11
  const gradeNum = parseHighSchoolGradeNumber(edu.degree || edu.highestLevelObtained);
  if (gradeNum !== null) {
    if (gradeNum >= 12) return 2; // Matric / Grade 12 (NQF 4)
    if (gradeNum >= 10) return 1; // Grade 10–11 (NQF 2–3)
    return 0; // Below Grade 10 / No formal education
  }
  if (/\b(matric|grade\s*12|nsc|senior certificate)\b/.test(degreeLower)) {
    return 2;
  }

  if (hasExplicitLevel) {
    if (levelKey === 'Post Graduate') return 6;
    if (levelKey === 'University') return 5;
    if (levelKey === 'Tertiary') return 4;
  }

  return 1;
}

export interface ParsedEducationRecord {
  institutionType: SaInstitutionTypeKey;
  institution: string;
  gradeOrDegreeTitle: string;
  qualificationLevel?: string;
  course?: string;
  stream?: string;
  major?: string;
  highestLevelObtained?: string;
  endorsement?: string;
  enrollmentStatus: 'completed' | 'enrolled';
  highSchoolGradeNumber: number | null;
  completionYear: number | null;
  subjectsOrModules: string[];
  nqfTier: number;
}

export interface CandidateMatchParameters {
  age: number | null;
  maritalStatus: string;
  drivingLicense: NormalizedLicenseInfo;
  languages: Array<{ language: string; proficiency: string; level: number }>;
  physicalAddress: {
    streetAddress: string;
    suburb: string;
    city: string;
    areaCode: string;
    combinedLocation: string;
  };
  workExperience: {
    roles: ParsedExperienceRole[];
    jobTitles: string[];
    totalMonths: number;
    totalYears: number;
  };
  qualifications: ParsedEducationRecord[];
  highestNqfTier: number;
  highestHighSchoolGrade: number | null;
  endorsements: string[];
  streams: string[];
  educationDetails: {
    streams: string[];
    majors: string[];
    endorsements: string[];
    hasCurrentlyEnrolled: boolean;
    hasCompletedHigherEd: boolean;
    hasNcv: boolean;
    hasN4ToN6: boolean;
  };
  allSubjectsAndModules: string[];
  skills: {
    strengths: string[];
    aptitudes: string[];
    training: string[];
    certifications: string[];
    certificationsTools: string[];
    certificationsWorkplace: string[];
    certificationsGeneral: string[];
    allCombined: string[];
    levels: Record<string, number>;
  };
}

export function extractCandidateMatchParameters(resume?: ResumeData | null): CandidateMatchParameters {
  const p = resume?.personalInfo || ({} as ResumeData['personalInfo']);
  const saId = extractAgeFromSaId(p?.idNumber);
  const license = normalizeDrivingLicenseClass(p?.drivingLicense);

  const streetAddress = String(p?.streetAddress || '').trim();
  const suburb = String(p?.suburb || '').trim();
  const city = String(p?.city || '').trim();
  const areaCode = String(p?.areaCode || '').trim();
  const combinedLocation =
    String(p?.location || '').trim() ||
    combinePhysicalAddressLine({ streetAddress, suburb, city, areaCode });

  // If split fields weren't filled separately, derive city/areaCode heuristically from combinedLocation
  let derivedCity = city;
  let derivedSuburb = suburb;
  let derivedAreaCode = areaCode;
  if (!derivedCity && combinedLocation) {
    const postalMatch = combinedLocation.match(/\b(\d{4})\b/);
    if (postalMatch && !derivedAreaCode) derivedAreaCode = postalMatch[1];
    const parts = combinedLocation.split(',').map((x) => x.replace(/\b\d{4}\b/g, '').trim()).filter(Boolean);
    if (parts.length === 1) derivedCity = parts[0];
    else if (parts.length === 2) {
      derivedSuburb = derivedSuburb || parts[0];
      derivedCity = parts[1];
    } else if (parts.length >= 3) {
      derivedSuburb = derivedSuburb || parts[parts.length - 2];
      derivedCity = parts[parts.length - 1];
    }
  }

  const workExperience = extractWorkExperienceMetrics(resume?.experience);

  const edus = Array.isArray(resume?.education) ? resume.education : [];
  const qualifications: ParsedEducationRecord[] = edus.map((e) => {
    const institutionType = resolveEducationInstitutionCategory(e);
    const semesterModules = Array.isArray(e.semesters)
      ? e.semesters.flatMap((sem) => (Array.isArray(sem?.modules) ? sem.modules : []))
      : [];
    const passedNcvFundamentals = Array.isArray(e.ncvFundamentals)
      ? e.ncvFundamentals.filter((f) => f && f.passed !== false).map((f) => f.subject)
      : [];
    const baseSubjects =
      Array.isArray(e.subjects) && e.subjects.length > 0
        ? e.subjects.map((s) => s.trim()).filter(Boolean)
        : String(e.field || '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
    const subjectsOrModules = Array.from(
      new Set([...baseSubjects, ...semesterModules, ...passedNcvFundamentals].map((s) => String(s).trim()).filter(Boolean))
    );
    const isIncomplete = isEducationRecordIncomplete(e);
    const enrollmentStatus: 'completed' | 'enrolled' = isIncomplete ? 'enrolled' : 'completed';
    const yearMatch = String(e.graduationDate || '').match(/(19|20)\d{2}/);
    const completionYear = enrollmentStatus === 'enrolled' ? null : yearMatch ? parseInt(yearMatch[0], 10) : null;
    const combinedTitle = [e.qualificationLevel, e.degree, e.course, e.stream, e.major, e.highestLevelObtained]
      .filter((v) => typeof v === 'string' && v.trim())
      .join(' — ');
    return {
      institutionType,
      institution: String(e.institution || '').trim(),
      gradeOrDegreeTitle: combinedTitle || String(e.degree || '').trim(),
      qualificationLevel: e.qualificationLevel ? String(e.qualificationLevel).trim() : undefined,
      course: e.course ? String(e.course).trim() : undefined,
      stream: e.stream ? String(e.stream).trim() : undefined,
      major: e.major ? String(e.major).trim() : undefined,
      highestLevelObtained: e.highestLevelObtained ? String(e.highestLevelObtained).trim() : undefined,
      endorsement: e.endorsement ? String(e.endorsement).trim() : undefined,
      enrollmentStatus,
      highSchoolGradeNumber: institutionType === 'High School' ? parseHighSchoolGradeNumber(e.degree) : null,
      completionYear,
      subjectsOrModules,
      nqfTier: inferNqfTierFromEducation(e),
    };
  });

  // Only completed qualifications count toward matching tiers, grades, streams, majors, and subjects
  const completedQualifications = qualifications.filter((q) => q.enrollmentStatus === 'completed');

  const highestNqfTier = completedQualifications.reduce((max, q) => Math.max(max, q.nqfTier), 0);
  const highestHighSchoolGrade = completedQualifications.reduce<number | null>((max, q) => {
    if (q.highSchoolGradeNumber === null) return max;
    return max === null ? q.highSchoolGradeNumber : Math.max(max, q.highSchoolGradeNumber);
  }, null);

  const endorsements = Array.from(
    new Set(completedQualifications.map((q) => q.endorsement || '').filter(Boolean))
  );
  const streams = Array.from(
    new Set(completedQualifications.map((q) => q.stream || '').filter(Boolean))
  );
  const majors = Array.from(
    new Set(completedQualifications.map((q) => q.major || '').filter(Boolean))
  );
  const hasCurrentlyEnrolled = qualifications.some((q) => q.enrollmentStatus === 'enrolled');
  const hasCompletedHigherEd = completedQualifications.some((q) => q.institutionType !== 'High School');
  const hasNcv = completedQualifications.some((q) =>
    /\bncv\b/i.test(`${q.highestLevelObtained || ''} ${q.gradeOrDegreeTitle || ''} ${q.course || ''} ${edus.find((raw) => raw.institution === q.institution)?.tertiaryType || ''}`)
  );
  const hasN4ToN6 = completedQualifications.some((q) =>
    /\bn[456]\b|\bnated\b/i.test(`${q.highestLevelObtained || ''} ${q.gradeOrDegreeTitle || ''} ${q.course || ''} ${edus.find((raw) => raw.institution === q.institution)?.tertiaryType || ''}`)
  );
  const allSubjectsAndModules = Array.from(
    new Set(completedQualifications.flatMap((q) => q.subjectsOrModules))
  );

  const certificationsTools = (resume?.certificationsTools || []).map((s) => s.trim()).filter(Boolean);
  const certificationsWorkplace = (resume?.certificationsWorkplace || []).map((s) => s.trim()).filter(Boolean);
  const certificationsGeneral = (resume?.certificationsGeneral || []).map((s) => s.trim()).filter(Boolean);
  const certifications = Array.from(
    new Set([
      ...(resume?.certifications || []).map((s) => s.trim()).filter(Boolean),
      ...certificationsTools,
      ...certificationsWorkplace,
      ...certificationsGeneral,
    ])
  );
  const strengths = Array.from(
    new Set([
      ...(resume?.skills?.technical || []).map((s) => s.trim()).filter(Boolean),
      ...(resume?.skills?.tools || []).map((s) => s.trim()).filter(Boolean),
      ...certificationsTools,
    ])
  );
  const aptitudes = Array.from(
    new Set([
      ...(resume?.aptitudes || []).map((s) => s.trim()).filter(Boolean),
      ...(resume?.skills?.soft || []).map((s) => s.trim()).filter(Boolean),
    ])
  );
  const training = Array.from(
    new Set([
      ...(resume?.skills?.tools || []).map((s) => s.trim()).filter(Boolean),
      ...(resume?.skills?.technical || []).map((s) => s.trim()).filter(Boolean),
      ...certificationsTools,
    ])
  );

  const languages = (Array.isArray(resume?.languages) ? resume.languages : [])
    .map((l: unknown) => {
      if (typeof l === 'string') {
        const clean = l.trim();
        return clean ? { language: clean, proficiency: 'Fluent', level: 80 } : null;
      }
      if (l && typeof l === 'object' && 'language' in l) {
        const obj = l as { language?: string; proficiency?: string; level?: number };
        const clean = String(obj.language || '').trim();
        if (!clean) return null;
        return {
          language: clean,
          proficiency: String(obj.proficiency || 'Fluent').trim(),
          level: typeof obj.level === 'number' && Number.isFinite(obj.level) ? obj.level : 80,
        };
      }
      return null;
    })
    .filter((l): l is { language: string; proficiency: string; level: number } => Boolean(l));

  return {
    age: saId.age,
    maritalStatus: String(p?.maritalStatus || '').trim(),
    drivingLicense: license,
    languages,
    physicalAddress: {
      streetAddress,
      suburb: derivedSuburb,
      city: derivedCity,
      areaCode: derivedAreaCode,
      combinedLocation,
    },
    workExperience,
    qualifications,
    highestNqfTier,
    highestHighSchoolGrade,
    endorsements,
    streams,
    educationDetails: {
      streams,
      majors,
      endorsements,
      hasCurrentlyEnrolled,
      hasCompletedHigherEd,
      hasNcv,
      hasN4ToN6,
    },
    allSubjectsAndModules,
    skills: {
      strengths,
      aptitudes,
      training,
      certifications,
      certificationsTools,
      certificationsWorkplace,
      certificationsGeneral,
      allCombined: Array.from(new Set([...strengths, ...aptitudes, ...training, ...certifications])),
      levels: resume?.skills?.levels || {},
    },
  };
}

const SPECIALIZATION_INFERENCE_RULES: Array<{ label: string; related: string[]; pattern: RegExp }> = [
  {
    label: 'Accounting, Auditing & Finance',
    related: ['Accounting', 'Finance', 'Auditing', 'Taxation', 'Commerce'],
    pattern: /\b(accountant|accounting|financ|audit|tax|bookkeep|bcom|ca\(sa\)|saica|saipa|icb|payroll|economics|banking|commerce|cost and management|sage|pastel|vat\s*201|reconcil)\b/i,
  },
  {
    label: 'Software Engineering & Information Technology',
    related: ['Computer Science', 'Information Technology', 'Software Development', 'Systems Support'],
    pattern: /\b(computer science|software|information technology|informatics|\bict\b|it\s+(?:support|systems?|technician|administrator|manager|specialist|analyst|infrastructure|helpdesk|management)|(?:bsc|btech|ndip|diploma|degree|certificate)\s+in\s+it|data science|cybersecurity|programming|networking|systems development|web development|helpdesk|active directory|react|typescript|python|sql|aws|azure|comptia)\b/i,
  },
  {
    label: 'Electrical, Mechanical & Civil Engineering / Artisans',
    related: ['Engineering', 'Artisan Trade', 'Industrial Maintenance', 'Electrical / Mechanical'],
    pattern: /\b(mechanical|electrical|civil|industrial|chemical engineering|mechatronic|millwright|boilermaker|fitter|welder|metallurg|mining engineering|thermodynamics|strength of materials|red seal|trade test|switchgear|plc)\b/i,
  },
  {
    label: 'Nursing, Medicine & Allied Healthcare',
    related: ['Nursing', 'Clinical Healthcare', 'Pharmacy', 'Medical Administration'],
    pattern: /\b(nurs|medicine|mbchb|pharma|anatomy|physiology|pharmacology|clinical|midwifery|community health|biomedical|radiograph|physiotherap|icd-10|sanc|hpcsa|sapc|hwseta)\b/i,
  },
  {
    label: 'Law, Governance & Human Resources',
    related: ['Law', 'Legal Compliance', 'Public Administration', 'Human Resources'],
    pattern: /\b(llb|law|legal|jurisprudence|constitutional|criminal law|public administration|human resource|industrial relations|labour law|governance|lra|bcea|ccma|sabpp|payroll hr)\b/i,
  },
  {
    label: 'Journalism, Media, Marketing & Communications',
    related: ['Communications', 'Marketing', 'Media Studies', 'Brand & Digital Marketing'],
    pattern: /\b(journalis|communications|media studies|marketing|advertising|public relations|copywrit|dramatic art|theatre|performing arts|film|english literature|brand management|social media|seo)\b/i,
  },
  {
    label: 'Education & Teaching',
    related: ['Education', 'Teaching', 'Curriculum Studies', 'ECD'],
    pattern: /\b(education|pedagog|curriculum|foundation phase|intermediate phase|early childhood|pgce|bed\b|teaching|sace|facilitator|assessor|moderator)\b/i,
  },
  {
    label: 'Logistics, Supply Chain & Fleet Operations',
    related: ['Supply Chain', 'Logistics', 'Transport & Fleet', 'Warehouse Management'],
    pattern: /\b(supply chain|logistics|procurement|transport management|operations management|warehousing|inventory management|dispatch|despatch|forklift|reach truck|fleet|freight)\b/i,
  },
  {
    label: 'Occupational Health, Safety & Environmental (SHEQ)',
    related: ['Occupational Health & Safety', 'Environmental Management', 'Risk'],
    pattern: /\b(occupational health|safety management|environmental science|samtrac|comsoc|sheq|risk management|ohsa|hira|mhsa)\b/i,
  },
  {
    label: 'Retail Operations, Sales & Customer Service',
    related: ['Retail Management', 'Customer Experience', 'Merchandising', 'Sales'],
    pattern: /\b(retail|merchandising|planogram|point of sale|\bpos\b|cashier|fmcg|customer service|customer experience|call centre|bpo|b2b sales|account manager|store manager)\b/i,
  },
  {
    label: 'Office Administration & Public Sector Operations',
    related: ['Office Administration', 'Records Management', 'Secretarial', 'Public Management'],
    pattern: /\b(office admin|administrative|receptionist|executive assistant|personal assistant|data captur|records management|registry|filing|pfma|mfma|microsoft office|ms word|excel)\b/i,
  },
  {
    label: 'Security & Protective Services',
    related: ['Security Operations', 'Access Control', 'Risk & Loss Prevention'],
    pattern: /\b(psira|security officer|security guard|cctv|access control|loss prevention|armed response|patrol)\b/i,
  },
];

export type ExperienceSeniorityKey = 'junior' | 'mid' | 'senior' | 'executive';

export const EDUCATIONAL_FILTER_LEVEL_OPTIONS = [
  { value: 'Grade 10 / ABET Level 4', label: 'Grade 10 / ABET (General Worker)' },
  { value: 'Matric / Grade 12 (NSC)', label: 'Matric / Grade 12 (NSC)' },
  { value: 'Higher Certificate (NQF 5)', label: 'Higher Certificate (NQF 5)' },
  { value: 'TVET N4-N6 / Technical Certificate', label: 'TVET / N2–N6 / Trade Certificate' },
  { value: 'National Diploma', label: 'National Diploma (NQF 6)' },
  { value: 'Advanced Diploma / BTech (NQF 7)', label: 'Advanced Diploma / BTech (NQF 7)' },
  { value: "Bachelor's Degree / BCom / BSc", label: "Bachelor's Degree (BCom / BSc / BA · NQF 7)" },
  { value: 'Honours / Masters / CA(SA)', label: 'Honours / Masters / Postgraduate (NQF 8–10)' },
] as const;

export const EXPANDED_EXPERIENCE_LEVEL_OPTIONS: ReadonlyArray<{
  value: string;
  label: string;
  seniority: ExperienceSeniorityKey;
  years: number;
}> = [
  { value: 'junior:0', label: '0–1 years · Entry / Junior-Level Experience', seniority: 'junior', years: 0 },
  { value: 'junior:2', label: '2–4 years · Junior-Level Experience', seniority: 'junior', years: 2 },
  { value: 'junior:5', label: '5–7 years · Junior-Level Experience', seniority: 'junior', years: 5 },
  { value: 'junior:8', label: '8+ years · Junior-Level Experience', seniority: 'junior', years: 8 },
  { value: 'mid:0', label: '0–1 years · Mid-Level Experience', seniority: 'mid', years: 1 },
  { value: 'mid:2', label: '2–4 years · Mid-Level / Intermediate Experience', seniority: 'mid', years: 3 },
  { value: 'mid:5', label: '5–7 years · Mid-Level Experience', seniority: 'mid', years: 5 },
  { value: 'mid:8', label: '8+ years · Mid-Level Experience', seniority: 'mid', years: 8 },
  { value: 'senior:0', label: '0–2 years · Senior-Level Experience', seniority: 'senior', years: 1 },
  { value: 'senior:3', label: '3–4 years · Senior-Level Experience', seniority: 'senior', years: 3 },
  { value: 'senior:5', label: '5–7 years · Senior-Level Experience', seniority: 'senior', years: 5 },
  { value: 'senior:8', label: '8+ years · Senior-Level Experience', seniority: 'senior', years: 8 },
  { value: 'executive:3', label: '3–4 years · Executive / Lead Experience', seniority: 'executive', years: 3 },
  { value: 'executive:5', label: '5–7 years · Executive / Lead Experience', seniority: 'executive', years: 5 },
  { value: 'executive:8', label: '8+ years · Executive / Lead Experience', seniority: 'executive', years: 8 },
];

const EXEC_TITLE_RE = /\b(executive|director|chief\s+executive|chief\s+financial|chief\s+operating|ceo|cfo|coo|cto|cio|vice\s+president|\bvp\b|head\s+of|general\s+manager|principal\s+(?:engineer|architect|consultant))\b/i;
const SENIOR_TITLE_RE = /\b(senior|snr\.?|manager|superintendent|architect|team\s+lead|tech\s+lead|project\s+lead|\blead\b|specialist|foreman|supervisor)\b/i;
const JUNIOR_TITLE_RE = /\b(junior|jnr\.?|entry[- ]?level|trainee|intern|internship|learnership|apprentice|assistant|aide|clerk|receptionist|cashier|teller|cleaner|packer|picker|porter|general\s+worker|helper|attendant|operator|driver|guard|promoter)\b/i;
const MID_TITLE_RE = /\b(intermediate|mid[- ]?level|coordinator|officer|technician|administrator|analyst|associate|consultant|representative|accountant|bookkeeper|artisan|developer|engineer|nurse|practitioner)\b/i;

function classifySingleRoleSeniority(roleTitle: string, highlightsText = ''): ExperienceSeniorityKey {
  const title = String(roleTitle || '').trim();
  const hl = String(highlightsText || '').trim();
  if (!title) return 'junior';

  // Explicit modifier precedence first (e.g. "Junior Manager" or "Assistant Manager" stays Junior/Mid, not Senior)
  if (/\b(junior|jnr\.?|trainee|intern|learnership|apprentice)\b/i.test(title)) {
    return 'junior';
  }
  if (/\bassistant\b/i.test(title) && !/\bexecutive assistant\b/i.test(title)) {
    return 'junior';
  }
  if (EXEC_TITLE_RE.test(title)) {
    return 'executive';
  }
  if (/\b(senior|snr\.?)\b/i.test(title)) {
    return 'senior';
  }
  if (JUNIOR_TITLE_RE.test(title)) {
    // Unless explicitly Senior or Manager in the same title, frontline/assistant roles are Junior
    if (/\b(senior|manager|superintendent|director|head of)\b/i.test(title)) return 'senior';
    return 'junior';
  }
  if (SENIOR_TITLE_RE.test(title)) {
    // "Supervisor" without management scope might be Mid; with team/budget/shift management is Senior
    if (/\bsupervisor\b/i.test(title) && !/\b(manage|team|budget|shift|department|operations)\b/i.test(hl)) {
      return 'mid';
    }
    return 'senior';
  }
  if (MID_TITLE_RE.test(title)) {
    return 'mid';
  }
  if (/\b(led|managed|supervised|oversaw|directed|budget|p&l)\b/i.test(hl)) {
    return 'senior';
  }
  return 'mid';
}

export function assessExperienceSeniorityAndTenure(resume?: ResumeData | null): {
  totalYears: number;
  seniority: ExperienceSeniorityKey;
  label: string;
} {
  const workMetrics = extractWorkExperienceMetrics(resume?.experience);
  const totalYears = workMetrics.totalYears;
  const exps = Array.isArray(resume?.experience) ? resume.experience : [];

  if (exps.length === 0 && !resume?.personalInfo?.title?.trim()) {
    return {
      totalYears: 0,
      seniority: 'junior',
      label: '0–1 years · Entry / Junior-Level Experience',
    };
  }

  // Evaluate every role occupied + headline title, weighting current/recent roles so e.g. 8 years of Junior/Clerk roles stays Junior-Level,
  // while 3 years in Senior/Manager roles registers as Senior-Level.
  const roleScores: Array<{ seniority: ExperienceSeniorityKey; months: number; isCurrentOrLatest: boolean }> = exps.map((exp, idx) => {
    const hl = Array.isArray(exp.highlights) ? exp.highlights.join(' ') : '';
    const sen = classifySingleRoleSeniority(exp.role || '', hl);
    const months = workMetrics.roles[idx]?.months || 12;
    return {
      seniority: sen,
      months,
      isCurrentOrLatest: idx === 0 || Boolean(exp.isCurrent),
    };
  });

  const headlineTitle = String(resume?.personalInfo?.title || '').trim();
  const headlineSeniority = headlineTitle ? classifySingleRoleSeniority(headlineTitle, '') : null;

  const rankOf = (s: ExperienceSeniorityKey) => (s === 'executive' ? 4 : s === 'senior' ? 3 : s === 'mid' ? 2 : 1);

  let chosenSeniority: ExperienceSeniorityKey = 'junior';
  if (roleScores.length > 0) {
    // Weighted average rank by months occupied, then combine with latest role's actual level
    const totalM = roleScores.reduce((acc, r) => acc + r.months, 0) || 1;
    const weightedRank = roleScores.reduce((acc, r) => acc + rankOf(r.seniority) * r.months, 0) / totalM;
    const latestRole = roleScores.find((r) => r.isCurrentOrLatest) || roleScores[0];
    const latestRank = rankOf(latestRole.seniority);

    // If all or majority of career tenure was spent in Junior roles (weightedRank <= 1.45) and latest isn't Senior/Exec, keep Junior even at 8+ yrs
    if (latestRank >= 4 || (weightedRank >= 3.5 && latestRank >= 3)) chosenSeniority = 'executive';
    else if (latestRank === 3 || weightedRank >= 2.75) chosenSeniority = 'senior';
    else if (latestRank === 2 || weightedRank >= 1.6) chosenSeniority = 'mid';
    else chosenSeniority = 'junior';

    // Respect explicit Junior / Executive modifier on personal headline if consistent with recent role
    if (headlineSeniority === 'junior' && latestRank <= 2) chosenSeniority = 'junior';
  } else if (headlineSeniority) {
    chosenSeniority = headlineSeniority;
  }

  const seniorityTextMap: Record<ExperienceSeniorityKey, string> = {
    junior: 'Junior-Level Experience',
    mid: 'Mid-Level Experience',
    senior: 'Senior-Level Experience',
    executive: 'Executive / Lead Experience',
  };

  if (totalYears <= 1 && chosenSeniority === 'junior') {
    return {
      totalYears,
      seniority: chosenSeniority,
      label: '0–1 years · Entry / Junior-Level Experience',
    };
  }

  const yearLabel = totalYears === 0 ? '0–1 years' : `${totalYears} ${totalYears === 1 ? 'year' : 'years'}`;
  return {
    totalYears,
    seniority: chosenSeniority,
    label: `${yearLabel} · ${seniorityTextMap[chosenSeniority]}`,
  };
}

export function normalizeEduSelectOption(rawEdu?: string): string {
  const txt = String(rawEdu || '').toLowerCase();
  if (/\b(honour|hons|master|mba|msc|mcom|phd|doctorate|ca\s*\(sa\)|pgdip)\b/.test(txt)) {
    return 'Honours / Masters / CA(SA)';
  }
  if (/\b(advanced diploma|adv\s*dip|btech|b\.?tech)\b/.test(txt)) {
    return 'Advanced Diploma / BTech (NQF 7)';
  }
  if (/\b(bachelor|bcom|b\.?com|bsc|b\.?sc|beng|b\.?eng|ba\b|llb|\bdegree\b)\b/.test(txt)) {
    return "Bachelor's Degree / BCom / BSc";
  }
  if (/\b(national diploma|ndip|advanced certificate|\bdiploma\b)\b/.test(txt)) {
    return 'National Diploma';
  }
  if (/\b(higher certificate|higher cert|nqf\s*(?:level\s*)?5)\b/.test(txt)) {
    return 'Higher Certificate (NQF 5)';
  }
  if (/\b(tvet|n[1-6]\b|nated|ncv|trade|artisan|certificate)\b/.test(txt) && !/\bsenior certificate\b/.test(txt)) {
    return 'TVET N4-N6 / Technical Certificate';
  }
  if (/\b(grade\s*1[01]|abet|no formal)\b/.test(txt)) {
    return 'Grade 10 / ABET Level 4';
  }
  return 'Matric / Grade 12 (NSC)';
}

export function resolveHighestQualificationOption(
  resume?: ResumeData | null,
  deduced?: DeducedCandidateProfile | null
): string {
  const edus = Array.isArray(resume?.education) ? resume.education : [];
  if (edus.length === 0) {
    return deduced?.qualificationLevel ? normalizeEduSelectOption(deduced.qualificationLevel) : 'Matric / Grade 12 (NSC)';
  }

  let bestEdu: EducationItem | null = null;
  let bestTier = -1;
  for (const edu of edus) {
    const t = inferNqfTierFromEducation(edu);
    if (t > bestTier) {
      bestTier = t;
      bestEdu = edu;
    }
  }

  const deducedTier = typeof deduced?.formalTier === 'number' ? deduced.formalTier : -1;
  if (deduced && deducedTier > bestTier) {
    return normalizeEduSelectOption(deduced.qualificationLevel);
  }
  if (bestEdu) {
    return normalizeEduSelectOption(
      `${bestEdu.qualificationLevel || ''} ${bestEdu.degree || ''} ${bestEdu.highestLevelObtained || ''} ${bestEdu.level || ''}`
    );
  }
  return 'Matric / Grade 12 (NSC)';
}

export function mapExperienceLevelToOption(experienceLevel?: string, totalYears = 0): string {
  const s = String(experienceLevel || '').toLowerCase();
  const yrMatch = s.match(/(\d+)\s*\+?\s*(?:year|yr)/);
  const parsedYears = yrMatch ? parseInt(yrMatch[1], 10) : totalYears;
  const yrs = Number.isFinite(parsedYears) ? parsedYears : totalYears;

  let seniority: ExperienceSeniorityKey = 'junior';
  if (/\b(executive|director|chief|exco|lead\s*experience|principal)\b/.test(s)) seniority = 'executive';
  else if (/\b(senior|manager|specialist)\b/.test(s)) seniority = 'senior';
  else if (/\b(mid|intermediate)\b/.test(s)) seniority = 'mid';
  else if (/\b(junior|entry)\b/.test(s)) seniority = 'junior';
  else if (yrs >= 8) seniority = 'senior';
  else if (yrs >= 2) seniority = 'mid';

  const bucketFor = (sen: ExperienceSeniorityKey, y: number): string => {
    if (sen === 'executive') return y >= 8 ? 'executive:8' : y >= 5 ? 'executive:5' : 'executive:3';
    if (sen === 'senior') return y >= 8 ? 'senior:8' : y >= 5 ? 'senior:5' : y >= 3 ? 'senior:3' : 'senior:0';
    if (sen === 'mid') return y >= 8 ? 'mid:8' : y >= 5 ? 'mid:5' : y >= 2 ? 'mid:2' : 'mid:0';
    return y >= 8 ? 'junior:8' : y >= 5 ? 'junior:5' : y >= 2 ? 'junior:2' : 'junior:0';
  };

  return bucketFor(seniority, yrs);
}

export function parseExperienceOptionToMetrics(value?: string): {
  years: number;
  seniority: ExperienceSeniorityKey;
  label: string;
} {
  const raw = String(value || 'junior:0').trim();
  const matched = EXPANDED_EXPERIENCE_LEVEL_OPTIONS.find((opt) => opt.value === raw);
  if (matched) {
    return { years: matched.years, seniority: matched.seniority, label: matched.label };
  }
  // Legacy numeric keys ('0', '1', '3', '5') compatibility
  if (raw === '5') return { years: 5, seniority: 'senior', label: '5–7 years · Senior-Level Experience' };
  if (raw === '3') return { years: 3, seniority: 'mid', label: '2–4 years · Mid-Level / Intermediate Experience' };
  if (raw === '1') return { years: 1, seniority: 'junior', label: '0–1 years · Entry / Junior-Level Experience' };
  return { years: 0, seniority: 'junior', label: '0–1 years · Entry / Junior-Level Experience' };
}

function isPostSchoolEducationItem(e: EducationItem): boolean {
  const inst = resolveEducationInstitutionCategory(e);
  if (inst !== 'High School') return true;
  return /\b(degree|diploma|higher\s*certificate|advanced\s*certificate|n[1-6]\b|ncv|bcom|bsc|ba\b|btech|beng|llb|honours|masters|phd|pgdip)\b/i.test(
    `${e.qualificationLevel || ''} ${e.degree || ''} ${e.field || ''}`
  );
}

function isPostgraduateEducationItem(e: EducationItem): boolean {
  const inst = resolveEducationInstitutionCategory(e);
  if (inst === 'Post Graduate') return true;
  return /\b(phd|doctorate|masters|mba|msc|mcom|med\b|llm|honours|hons|pgdip|postgrad|post-grad|cta)\b/i.test(
    `${e.qualificationLevel || ''} ${e.degree || ''} ${e.highestLevelObtained || ''}`
  );
}

const SA_PROVINCE_MATCHERS: Array<{ province: string; pattern: RegExp }> = [
  {
    province: 'Gauteng',
    pattern: /\b(gauteng|johannesburg|joburg|jhb|sandton|rosebank|midrand|centurion|pretoria|tshwane|soweto|randburg|roodepoort|fourways|kempton\s*park|boksburg|benoni|brakpan|springs|germiston|alberton|ekurhuleni|vereeniging|vanderbijlpark|krugersdorp|bedfordview|edenvale)\b/i,
  },
  {
    province: 'Western Cape',
    pattern: /\b(western\s*cape|cape\s*town|stellenbosch|bellville|paarl|somerset\s*west|tygervalley|claremont|george|knysna|mossel\s*bay|worcester|saldanha|milnerton|brackenfell|durbanville|parow|mitchells\s*plain|khayelitsha)\b/i,
  },
  {
    province: 'KwaZulu-Natal',
    pattern: /\b(kwazulu[\s-]*natal|kzn|durban|umhlanga|pinetown|pietermaritzburg|richards\s*bay|newcastle|ballito|ladysmith|empangeni|port\s*shepstone|chatsworth|phoenix|amanzimtoti)\b/i,
  },
  {
    province: 'Eastern Cape',
    pattern: /\b(eastern\s*cape|gqeberha|port\s*elizabeth|east\s*london|mthatha|umtata|uitenhage|kariega|makhanda|grahamstown|queenstown|komani|king\s*william'?s\s*town|bhisho)\b/i,
  },
  {
    province: 'Free State',
    pattern: /\b(free\s*state|bloemfontein|mangaung|welkom|kroonstad|bethlehem|sasolburg|phuthaditjhaba|parys)\b/i,
  },
  {
    province: 'Limpopo',
    pattern: /\b(limpopo|polokwane|pietersburg|tzaneen|thohoyandou|lephalale|mokopane|musina|phalaborwa|makhado|louis\s*trichardt|giyani)\b/i,
  },
  {
    province: 'Mpumalanga',
    pattern: /\b(mpumalanga|mbombela|nelspruit|emalahleni|witbank|middelburg|secunda|standerton|ermelo|barberton|lydenburg|hazyview)\b/i,
  },
  {
    province: 'North West',
    pattern: /\b(north\s*west|rustenburg|mahikeng|mafikeng|klerksdorp|potchefstroom|brits|lichtenburg|vryburg|hartbeespoort)\b/i,
  },
  {
    province: 'Northern Cape',
    pattern: /\b(northern\s*cape|kimberley|upington|kuruman|kathu|springbok|de\s*aar|postmasburg)\b/i,
  },
];

export function inferSaProvinceFromLocation(cityOrLocation?: string): string {
  const s = String(cityOrLocation || '').trim();
  if (!s) return '';
  for (const m of SA_PROVINCE_MATCHERS) {
    if (m.pattern.test(s)) return m.province;
  }
  return '';
}

const STATUTORY_REGISTRATION_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  {
    label: 'SAICA / CA(SA)',
    pattern: /\b(ca\s*\(\s*sa\s*\)|aga\s*\(\s*sa\s*\)|chartered\s+accountant)\b|\bsaica\b(?!\s*(?:trainee|articles|exposure|aspiring))/i,
  },
  { label: 'SAIPA', pattern: /\bsaipa\b/i },
  { label: 'ICB', pattern: /\bicb\b|institute\s+of\s+certified\s+bookkeepers/i },
  { label: 'SANC', pattern: /\bsanc\b|south\s+african\s+nursing\s+council/i },
  { label: 'HPCSA', pattern: /\bhpcsa\b|health\s+professions\s+council/i },
  { label: 'SAPC', pattern: /\bsapc\b|south\s+african\s+pharmacy\s+council/i },
  { label: 'PSIRA', pattern: /\bpsira\b/i },
  { label: 'ECSA', pattern: /\becsa\b|engineering\s+council\s+of\s+south\s+africa/i },
  { label: 'SACPCMP', pattern: /\bsacpcmp\b/i },
  { label: 'LPC (Legal Practice Council)', pattern: /\blpc\b|legal\s+practice\s+council|admitted\s+attorney|admitted\s+advocate/i },
  { label: 'SACE', pattern: /\bsace\b|south\s+african\s+council\s+for\s+educators/i },
  { label: 'SABPP', pattern: /\bsabpp\b/i },
  { label: 'Red Seal Trade Test', pattern: /\bred\s*seal\b|trade\s+test/i },
  { label: 'Wireman’s Licence', pattern: /\bwireman'?s?\s*licen[cs]e\b/i },
  { label: 'PrDP (Professional Driving Permit)', pattern: /\bprdp\b|\bpdp\b|professional\s+driving\s+permit/i },
  { label: 'SAMTRAC / SHEQ', pattern: /\bsamtrac\b|\bcomsoc\b/i },
  { label: 'HWSETA / SETA Accredited', pattern: /\bhwseta\b/i },
];

export function detectCandidateProfessionalRegistrations(resume?: ResumeData | null): string[] {
  if (!resume) return [];
  const completedEduText = (Array.isArray(resume.education) ? resume.education : [])
    .filter((e) => !isEducationRecordIncomplete(e))
    .map((e) => `${e.level || ''} ${e.qualificationLevel || ''} ${e.degree || ''} ${e.course || ''} ${e.honors || ''}`)
    .join(' ');
  const certText = [
    ...(resume.certificationsTools || []),
    ...(resume.certificationsWorkplace || []),
    ...(resume.certificationsGeneral || []),
    ...(resume.certifications || []),
    ...(resume.skills?.tools || []),
    ...(resume.skills?.technical || []),
    resume.personalInfo?.drivingLicense || '',
  ].join(' ');
  const expText = (Array.isArray(resume.experience) ? resume.experience : [])
    .map((x) => `${x.role || ''} ${(x.highlights || []).join(' ')}`)
    .join(' ');
  const corpus = `${completedEduText} ${certText} ${resume.summary || ''} ${expText}`;

  const found: string[] = [];
  for (const reg of STATUTORY_REGISTRATION_PATTERNS) {
    if (reg.pattern.test(corpus)) {
      found.push(reg.label);
    }
  }
  return Array.from(new Set(found));
}

const ROLE_ALT_PHRASINGS_MAP: Array<{ pattern: RegExp; phrasings: string[] }> = [
  {
    pattern: /\b(cashier|till\s*operator|pos\s*operator|teller)\b/i,
    phrasings: ['Cashier', 'Till Operator', 'Point of Sale Attendant', 'Retail Sales Assistant'],
  },
  {
    pattern: /\b(accountant|bookkeeper|audit|accounts\s*(?:payable|receivable|clerk))\b/i,
    phrasings: ['Accountant', 'Financial Accountant', 'Bookkeeper', 'Accounts Clerk', 'Audit Associate'],
  },
  {
    pattern: /\b(software\s*developer|software\s*engineer|full[- ]?stack|frontend|backend|web\s*developer|programmer)\b/i,
    phrasings: ['Software Developer', 'Software Engineer', 'Full-Stack Developer', 'Application Developer'],
  },
  {
    pattern: /\b(it\s*support|helpdesk|desktop\s*support|systems?\s*administrator|network\s*technician)\b/i,
    phrasings: ['IT Support Technician', 'Service Desk Analyst', 'Desktop Support Specialist', 'Systems Support Engineer'],
  },
  {
    pattern: /\b(electrician|millwright|artisan|fitter|boilermaker|welder|mechanic)\b/i,
    phrasings: ['Qualified Artisan', 'Maintenance Technician', 'Industrial Electrician', 'Plant Maintenance Specialist'],
  },
  {
    pattern: /\b(registered\s*nurse|professional\s*nurse|enrolled\s*nurse|staff\s*nurse|nurse)\b/i,
    phrasings: ['Registered Nurse', 'Professional Nurse', 'Clinical Nurse', 'Staff Nurse'],
  },
  {
    pattern: /\b(driver|truck\s*driver|delivery\s*driver|chauffeur|courier)\b/i,
    phrasings: ['Commercial Driver', 'Delivery Driver', 'Code 10/14 Driver', 'Fleet & Dispatch Driver'],
  },
  {
    pattern: /\b(warehouse|storeman|stock\s*controller|inventory|dispatch|despatch|logistics)\b/i,
    phrasings: ['Warehouse Controller', 'Inventory & Stock Controller', 'Dispatch Clerk', 'Logistics Coordinator'],
  },
  {
    pattern: /\b(security\s*(?:officer|guard)|access\s*control|patrol)\b/i,
    phrasings: ['Security Officer', 'PSIRA Registered Guard', 'Access Control Officer', 'Loss Prevention Officer'],
  },
  {
    pattern: /\b(admin(?:istrator|istrative)?|office\s*assistant|receptionist|data\s*capturer|clerk|personal\s*assistant)\b/i,
    phrasings: ['Office Administrator', 'Administrative Assistant', 'Data Capturer', 'Operations Clerk'],
  },
  {
    pattern: /\b(human\s*resources|hr\s*(?:officer|assistant|generalist|coordinator)|recruitment|payroll)\b/i,
    phrasings: ['HR Officer', 'Human Resources Generalist', 'HR Administrator', 'People & Talent Coordinator'],
  },
  {
    pattern: /\b(sales\s*(?:rep|representative|consultant|executive)|retail\s*assistant|merchandiser|call\s*centre|customer\s*service)\b/i,
    phrasings: ['Sales Representative', 'Customer Service Consultant', 'Client Liaison Officer', 'Retail Sales Associate'],
  },
  {
    pattern: /\b(safety\s*officer|sheq|hse|ohs|health\s*and\s*safety)\b/i,
    phrasings: ['SHEQ Officer', 'Health & Safety Officer', 'OHS Compliance Officer', 'Safety Coordinator'],
  },
  {
    pattern: /\b(teacher|educator|lecturer|facilitator|tutor)\b/i,
    phrasings: ['Educator / Teacher', 'Subject Facilitator', 'Curriculum Instructor', 'Academic Tutor'],
  },
];

export function inferAlternativeJobTitlePhrasings(
  title: string,
  specialization: string | null,
  expRoles: string[]
): string[] {
  const seeds = [title, specialization || '', ...expRoles].filter(Boolean);
  const corpus = seeds.join(' ');
  const out: string[] = [];
  if (title.trim()) out.push(title.trim());
  for (const role of expRoles) {
    if (role.trim() && !out.some((x) => x.toLowerCase() === role.trim().toLowerCase())) {
      out.push(role.trim());
    }
  }
  for (const entry of ROLE_ALT_PHRASINGS_MAP) {
    if (entry.pattern.test(corpus)) {
      for (const p of entry.phrasings) {
        if (!out.some((x) => x.toLowerCase() === p.toLowerCase())) {
          out.push(p);
        }
      }
    }
  }
  return out.slice(0, 6);
}

function tierToNqfLabel(tier: number, rawText: string): string {
  const lower = rawText.toLowerCase();
  if (/\b(phd|doctorate)\b/.test(lower)) return 'NQF 10';
  if (/\b(masters|mba|msc|mcom|med\b|llm)\b/.test(lower)) return 'NQF 9';
  if (/\b(honours|hons|pgdip|postgrad|cta|ca\(sa\)|llb|beng|mbchb|bds|bchd|bachelor\s+of\s+dental\s+surgery|bachelor\s+of\s+medicine)\b/.test(lower)) return 'NQF 8';
  if (tier >= 6) return 'NQF 8–10';
  if (tier === 5) return 'NQF 7';
  if (tier === 4) return 'NQF 6';
  if (tier === 3) return 'NQF 5';
  if (tier === 2) return 'NQF 4';
  if (tier === 1) return 'NQF 2–3';
  return 'NQF 1–2';
}

export function buildStructuredCandidateAcademic(resume?: ResumeData | null): CandidateAcademicEntry[] {
  const edus = Array.isArray(resume?.education) ? resume.education : [];
  if (edus.length === 0) return [];

  return edus
    .map((e) => {
      const incomplete = isEducationRecordIncomplete(e);
      const rawTier = inferNqfTierFromEducation(e);
      const textCombo = `${e.level || ''} ${e.qualificationLevel || ''} ${e.degree || ''} ${e.course || ''} ${e.major || ''} ${e.stream || ''} ${e.highestLevelObtained || ''} ${e.field || ''}`.trim();
      const nameParts = [
        e.qualificationLevel || e.degree || e.course || e.highestLevelObtained || e.level || 'Qualification',
        e.major || e.stream || (e.field && !/high\s*school/i.test(String(e.level || '')) ? e.field : ''),
      ]
        .map((s) => String(s || '').trim())
        .filter(Boolean);
      const qualification_name = Array.from(new Set(nameParts)).join(' — ').slice(0, 110);
      const tierGuess =
        rawTier > 0
          ? rawTier
          : /\b(phd|doctorate|masters|honours|pgdip)\b/i.test(textCombo)
          ? 6
          : /\b(bachelor|bcom|bsc|btech|degree)\b/i.test(textCombo)
          ? 5
          : /\b(diploma|ndip|red seal)\b/i.test(textCombo)
          ? 4
          : /\b(higher certificate|ncv|n[456]|certificate)\b/i.test(textCombo)
          ? 3
          : 2;
      return {
        qualification_name,
        nqf_level: incomplete ? `${tierToNqfLabel(tierGuess, textCombo)} (In Progress)` : tierToNqfLabel(tierGuess, textCombo),
        status: (incomplete ? 'enrolled' : 'completed') as 'completed' | 'enrolled',
        institution: String(e.institution || '').trim() || undefined,
        field: String(e.major || e.stream || e.field || '').trim() || undefined,
        priority: incomplete ? 'In Progress' : 'Verified Completed',
      };
    })
    .filter((entry) => Boolean(entry.qualification_name))
    .sort((a, b) => (a.status === b.status ? 0 : a.status === 'completed' ? -1 : 1));
}

export function extractDomainCompetencies(resume?: ResumeData | null, specialization?: string | null): string[] {
  if (!resume) return [];
  const competencies: string[] = [];
  if (specialization) competencies.push(specialization);

  for (const exp of Array.isArray(resume.experience) ? resume.experience : []) {
    for (const h of Array.isArray(exp.highlights) ? exp.highlights : []) {
      const clean = String(h || '').trim().replace(/\s+/g, ' ');
      if (clean.length >= 10) {
        competencies.push(clean.length > 90 ? `${clean.slice(0, 87).trim()}...` : clean);
      }
      if (competencies.length >= 8) break;
    }
    if (competencies.length >= 8) break;
  }

  for (const p of Array.isArray(resume.projects) ? resume.projects : []) {
    if (p.title?.trim() && competencies.length < 10) {
      competencies.push(p.title.trim());
    }
  }

  return Array.from(new Set(competencies)).slice(0, 8);
}

export function deduceCandidateProfileFallback(resume?: ResumeData | null): DeducedCandidateProfile {
  if (!resume) {
    return {
      qualificationLevel: 'Not Specified',
      nqfLevel: null,
      formalTier: 0,
      specialization: null,
      relatedSpecializations: [],
      experienceLevel: '0–1 years · Entry / Junior-Level Experience',
      experienceYears: 0,
      deducedSkills: [],
      deducedAptitudes: [],
      deducedStrengths: [],
      deducedCertifications: [],
      fullJobTitle: '',
      actualFunctionalRole: '',
      alternativePhrasings: [],
      academic: [],
      skillsRequired: [],
      domainCompetencies: [],
      aptitudes: [],
      certificationsAndTraining: [],
      professionalRegistrations: [],
      licenseRequired: null,
      languages: [],
      city: '',
      province: '',
      weighingRationale: 'Add education, work experience, and skills to build your candidate matching profile.',
      deducedFromSummary: 'Add education and work experience to deduce SAQA qualification level.',
      confidence: 'low',
    };
  }

  const params = extractCandidateMatchParameters(resume);
  const edus = Array.isArray(resume.education) ? resume.education : [];

  // Rank ONLY completed education records for qualification tier deduction
  const rankedEdus = edus
    .map((e) => {
      const isEnrolled = isEducationRecordIncomplete(e);
      return {
        item: e,
        tier: isEnrolled ? 0 : inferNqfTierFromEducation(e),
        inst: resolveEducationInstitutionCategory(e),
        isEnrolled,
        isPostgrad: isPostgraduateEducationItem(e),
        isPostSchool: isPostSchoolEducationItem(e),
      };
    })
    .sort((a, b) => {
      if (a.isEnrolled !== b.isEnrolled) return a.isEnrolled ? 1 : -1;
      return b.tier - a.tier;
    });

  const completedEdus = rankedEdus.filter((r) => !r.isEnrolled);
  const highestEduEntry = completedEdus[0];
  const highestTier = Math.max(params.highestNqfTier, highestEduEntry?.tier || 0);
  const postSchoolEdus = completedEdus.map((r) => r.item).filter(isPostSchoolEducationItem);

  const allEduText = completedEdus
    .map(({ item: e }) => `${e.level || ''} ${e.qualificationLevel || ''} ${e.degree || ''} ${e.course || ''} ${e.stream || ''} ${e.major || ''} ${e.highestLevelObtained || ''} ${e.field || ''} ${e.honors || ''}`)
    .join(' ')
    .trim();

  // Explicitly exclude High School subjects and incomplete qualifications from specialization corpus!
  const postSchoolCorpus = postSchoolEdus
    .map((e) => {
      const semMods = Array.isArray(e.semesters)
        ? e.semesters.flatMap((s) => (Array.isArray(s?.modules) ? s.modules : [])).join(' ')
        : '';
      return `${e.level || ''} ${e.qualificationLevel || ''} ${e.degree || ''} ${e.course || ''} ${e.stream || ''} ${e.major || ''} ${e.highestLevelObtained || ''} ${e.field || ''} ${(e.subjects || []).join(' ')} ${semMods} ${e.honors || ''}`;
    })
    .join(' ')
    .trim();

  let qualificationLevel = 'No Formal Education';
  let nqfLevel: number | null = null;

  if (!highestEduEntry && rankedEdus.some((r) => r.isEnrolled)) {
    const enrolledEntry = rankedEdus.find((r) => r.isEnrolled)!;
    const enrolledDetail = enrolledEntry.item.highestLevelObtained ? ` (${enrolledEntry.item.highestLevelObtained})` : '';
    qualificationLevel = `Incomplete / Currently Enrolled${enrolledDetail} — Completed Qualification Required`;
    nqfLevel = null;
  } else if (highestEduEntry) {
    const top = highestEduEntry;
    const topText = `${top.item.level || ''} ${top.item.qualificationLevel || ''} ${top.item.degree || ''} ${top.item.highestLevelObtained || ''}`.toLowerCase();

    if (/\b(phd|doctorate)\b/.test(topText) || highestTier >= 6 && /\b(phd|doctorate)\b/.test(allEduText)) {
      qualificationLevel = 'Doctorate / PhD (NQF 10)';
      nqfLevel = 10;
    } else if (/\b(masters|mba|msc|mcom|med\b|llm)\b/.test(topText)) {
      qualificationLevel = "Master's Degree (NQF 9)";
      nqfLevel = 9;
    } else if (highestTier >= 6 || /\b(honours|hons|pgdip|postgrad|cta|ca\(sa\))\b/.test(topText)) {
      qualificationLevel = 'Honours / Postgraduate Diploma (NQF 8)';
      nqfLevel = 8;
    } else if (highestTier === 5) {
      if (/\b(advanced diploma|adv\s*dip|btech|b\.?tech)\b/.test(topText)) {
        qualificationLevel = 'Advanced Diploma / BTech (NQF 7)';
      } else if (/\b(llb|beng|b\.?eng|mbchb|bds|bchd|bachelor\s+of\s+dental\s+surgery|bachelor\s+of\s+medicine)\b/.test(topText)) {
        qualificationLevel = "Professional Bachelor's Degree (NQF 8)";
      } else {
        qualificationLevel = "Bachelor's Degree (NQF 7)";
      }
      nqfLevel = /\b(llb|beng|b\.?eng|mbchb|bds|bchd|bachelor\s+of\s+dental\s+surgery|bachelor\s+of\s+medicine)\b/.test(topText) ? 8 : 7;
    } else if (highestTier === 4) {
      if (/\badvanced certificate\b/.test(topText)) {
        qualificationLevel = 'Advanced Certificate (NQF 6)';
      } else if (/\b(n5|n6|nated)\b/.test(topText)) {
        qualificationLevel = 'TVET N5–N6 / National Diploma (NQF 6)';
      } else if (/\b(red seal|trade test)\b/.test(topText)) {
        qualificationLevel = 'Red Seal Artisan / Trade Test (NQF 6)';
      } else {
        qualificationLevel = 'National Diploma / Diploma (NQF 6)';
      }
      nqfLevel = 6;
    } else if (highestTier === 3) {
      if (/\bhigher certificate\b/.test(topText) || /\bhigher certificate\b/.test(allEduText.toLowerCase())) {
        qualificationLevel = 'Higher Certificate (NQF 5)';
        nqfLevel = 5;
      } else if (/\b(ncv\s*(?:level\s*)?4|n4\b)\b/.test(topText)) {
        qualificationLevel = 'NCV Level 4 / N4 Certificate (NQF 4–5)';
        nqfLevel = 5;
      } else {
        qualificationLevel = 'Accredited Certificate (NQF 5)';
        nqfLevel = 5;
      }
    } else if (highestTier === 2) {
      const isN3 = /\b(nated\s*n3|\bn3\b)\b/i.test(topText);
      qualificationLevel = isN3
        ? 'TVET NATED N3 Certificate (Grade 12 Equivalent · NQF 4)'
        : 'Matric / Grade 12 (NSC · NQF 4)';
      nqfLevel = 4;
    } else if (highestTier === 1) {
      const isNcvOrN12 = /\b(n[12]\b|ncv\s*(?:level\s*)?[123])\b/i.test(topText);
      qualificationLevel = isNcvOrN12
        ? 'TVET N1–N2 / NCV Level 1–3 (NQF 2–3)'
        : `High School Grade ${params.highestHighSchoolGrade || 10} (NQF 2–3)`;
      nqfLevel = params.highestHighSchoolGrade && params.highestHighSchoolGrade >= 11 ? 3 : 2;
    } else if (params.highestHighSchoolGrade === 0 || /no formal/i.test(allEduText)) {
      qualificationLevel = 'No Formal Education';
      nqfLevel = null;
    } else {
      qualificationLevel = 'Below Matric (NQF 1–2)';
      nqfLevel = 1;
    }
  }

  // Deduce Field of Study / Specialization across Post-School Education + Work Experience + Technical Skills (NEVER High School subjects!)
  const workCorpus = (resume.experience || [])
    .map((x) => `${x.role || ''} ${x.company || ''} ${(x.highlights || []).join(' ')}`)
    .join(' ')
    .trim();
  const headlineAndSkillsCorpus = `${resume.personalInfo?.title || ''} ${params.skills.strengths.join(' ')} ${params.skills.training.join(' ')} ${params.skills.certifications.join(' ')}`.trim();
  const specializationCorpus = `${postSchoolCorpus} ${workCorpus} ${headlineAndSkillsCorpus}`.replace(/\s+/g, ' ').trim();

  let specialization: string | null = null;
  let relatedSpecializations: string[] = [];

  const postSchoolRanked = completedEdus.filter((r) => r.isPostSchool);
  const primaryPost = postSchoolRanked[0]?.item;
  const postSchoolMatchedRule = postSchoolCorpus
    ? SPECIALIZATION_INFERENCE_RULES.find((r) => r.pattern.test(postSchoolCorpus))
    : undefined;
  const matchedRule = specializationCorpus
    ? SPECIALIZATION_INFERENCE_RULES.find((r) => r.pattern.test(specializationCorpus))
    : undefined;

  if (primaryPost) {
    const explicitField = String(primaryPost.major || primaryPost.stream || primaryPost.course || primaryPost.field || '').trim();
    const cleanedDegreeField = String(primaryPost.degree || '')
      .replace(/\b(bachelor\s+of|national\s+diploma\s+in|advanced\s+diploma\s+in|diploma\s+in|higher\s+certificate\s+in|advanced\s+certificate\s+in|certificate\s+in|honours\s+in|masters\s+in|bcom|bsc|ba\b|btech|beng|ndip|pgdip)\b/gi, '')
      .trim();

    if (explicitField && !/^(general|n\/a|none)$/i.test(explicitField)) {
      specialization = explicitField.length > 60 ? postSchoolMatchedRule?.label || explicitField.split(',')[0].trim() : explicitField;
      relatedSpecializations = postSchoolMatchedRule?.related || [];
    } else if (cleanedDegreeField.length >= 3) {
      specialization = postSchoolMatchedRule?.label || cleanedDegreeField;
      relatedSpecializations = postSchoolMatchedRule?.related || [];
    } else if (postSchoolMatchedRule) {
      specialization = postSchoolMatchedRule.label;
      relatedSpecializations = postSchoolMatchedRule.related;
    }
  } else if (matchedRule && (workCorpus.length > 0 || params.skills.strengths.length > 0 || params.skills.training.length > 0)) {
    specialization = matchedRule.label;
    relatedSpecializations = matchedRule.related;
  }

  // Deduce Experience Level combining position seniority occupied AND tenure years
  const expAssessment = assessExperienceSeniorityAndTenure(resume);
  const experienceLevel = expAssessment.label;

  // Keep Skills strictly separate from Certifications!
  const deducedStrengths = Array.from(new Set([...params.skills.strengths])).slice(0, 12);
  const deducedAptitudes = Array.from(new Set([...params.skills.aptitudes])).slice(0, 10);
  const deducedSkills = Array.from(new Set([...params.skills.strengths, ...params.skills.training])).slice(0, 15);
  const deducedCertifications = Array.from(new Set([...params.skills.certifications])).slice(0, 15);

  const primaryTitle =
    String(resume.personalInfo?.title || '').trim() ||
    params.workExperience.jobTitles[0] ||
    (specialization ? `${specialization} Specialist` : '');
  const alternativePhrasings = inferAlternativeJobTitlePhrasings(
    primaryTitle,
    specialization,
    params.workExperience.jobTitles
  );
  const academic = buildStructuredCandidateAcademic(resume);
  const domainCompetencies = extractDomainCompetencies(resume, specialization);
  const professionalRegistrations = detectCandidateProfessionalRegistrations(resume);
  const licenseRequired = params.drivingLicense.hasLicense ? params.drivingLicense.codeLabel : null;
  const languages = params.languages.map((l) => l.language).filter(Boolean);
  const city = params.physicalAddress.city || '';
  const province = inferSaProvinceFromLocation(
    [params.physicalAddress.city, params.physicalAddress.suburb, params.physicalAddress.combinedLocation]
      .filter(Boolean)
      .join(', ')
  );
  const weighingRationale = specialization
    ? `Candidate evaluated via sequential 8-tier Qualification Prerequisites first, then scored on Formal Qualifications & Compliance (30%), Workplace Tools (30% — ${specialization}), Relevant Experience & Track Record (25% — ${experienceLevel}), and Aptitudes & Values Alignment (15%).`
    : `Candidate evaluated via sequential 8-tier Qualification Prerequisites first, then scored on Formal Qualifications & Compliance (30% — ${qualificationLevel}), Workplace Tools (30%), Relevant Experience & Track Record (25% — ${experienceLevel}), and Aptitudes & Values Alignment (15%).`;

  const baseProfile: DeducedCandidateProfile = {
    qualificationLevel,
    nqfLevel,
    formalTier: highestTier,
    specialization,
    relatedSpecializations,
    experienceLevel,
    experienceYears: expAssessment.totalYears,
    deducedSkills,
    deducedAptitudes,
    deducedStrengths,
    deducedCertifications,
    fullJobTitle: primaryTitle,
    actualFunctionalRole: primaryTitle,
    alternativePhrasings,
    academic,
    skillsRequired: deducedSkills,
    domainCompetencies,
    aptitudes: deducedAptitudes,
    certificationsAndTraining: deducedCertifications,
    professionalRegistrations,
    licenseRequired,
    languages,
    city,
    province,
    weighingRationale,
    deducedFromSummary: specialization
      ? `${qualificationLevel} · ${specialization}`
      : qualificationLevel,
    confidence: edus.length > 0 ? (specialization || highestTier <= 2 ? 'high' : 'medium') : 'low',
  };
  baseProfile.structuredSections = buildCandidateStructuredSections(resume, baseProfile);
  return baseProfile;
}

export function getEffectiveDeducedCandidateProfile(resume?: ResumeData | null): DeducedCandidateProfile {
  const fallback = deduceCandidateProfileFallback(resume);
  const ai = resume?.aiDeducedProfile;
  if (!ai) return fallback;

  const hasIncompleteRecords = Array.isArray(resume?.education) && resume.education.some((e) => isEducationRecordIncomplete(e));
  const aiTier = typeof ai.formalTier === 'number' ? ai.formalTier : fallback.formalTier;
  const aiMentionsEnrolled = /currently enrolled|incomplete/i.test(String(ai.qualificationLevel || ''));
  const useFallbackQual =
    fallback.formalTier > aiTier ||
    (hasIncompleteRecords && (aiTier > fallback.formalTier || aiMentionsEnrolled)) ||
    /currently enrolled university\s*\/\s*postgraduate/i.test(String(ai.qualificationLevel || ''));

  const effectiveTier =
    hasIncompleteRecords && fallback.formalTier < aiTier
      ? fallback.formalTier
      : Math.max(aiTier, fallback.formalTier);

  const pickList = (aiList?: string[], fbList?: string[]) =>
    Array.isArray(aiList) && aiList.length > 0 ? aiList : fbList || [];

  const skillsRequired = pickList(ai.skillsRequired, pickList(ai.deducedSkills, fallback.skillsRequired));
  const aptitudes = pickList(ai.aptitudes, pickList(ai.deducedAptitudes, fallback.aptitudes));
  const certificationsAndTraining = pickList(
    ai.certificationsAndTraining,
    pickList(ai.deducedCertifications, fallback.certificationsAndTraining)
  );

  const mergedProfile: DeducedCandidateProfile = {
    qualificationLevel: useFallbackQual
      ? fallback.qualificationLevel
      : ai.qualificationLevel || fallback.qualificationLevel,
    nqfLevel: useFallbackQual
      ? fallback.nqfLevel
      : typeof ai.nqfLevel === 'number'
      ? ai.nqfLevel
      : fallback.nqfLevel,
    formalTier: effectiveTier,
    specialization: ai.specialization ?? fallback.specialization,
    relatedSpecializations: pickList(ai.relatedSpecializations, fallback.relatedSpecializations),
    experienceLevel: ai.experienceLevel || fallback.experienceLevel,
    experienceYears:
      typeof ai.experienceYears === 'number' && Number.isFinite(ai.experienceYears)
        ? ai.experienceYears
        : fallback.experienceYears,
    deducedSkills: pickList(ai.deducedSkills, fallback.deducedSkills),
    deducedAptitudes: pickList(ai.deducedAptitudes, fallback.deducedAptitudes),
    deducedStrengths: pickList(ai.deducedStrengths, fallback.deducedStrengths),
    deducedCertifications: pickList(ai.deducedCertifications, fallback.deducedCertifications),
    fullJobTitle: ai.fullJobTitle || fallback.fullJobTitle,
    actualFunctionalRole: ai.actualFunctionalRole || ai.fullJobTitle || fallback.actualFunctionalRole,
    alternativePhrasings: pickList(ai.alternativePhrasings, fallback.alternativePhrasings),
    academic:
      Array.isArray(ai.academic) && ai.academic.length > 0 ? ai.academic : fallback.academic,
    skillsRequired,
    domainCompetencies: pickList(ai.domainCompetencies, fallback.domainCompetencies),
    aptitudes,
    certificationsAndTraining,
    professionalRegistrations: pickList(ai.professionalRegistrations, fallback.professionalRegistrations),
    licenseRequired: ai.licenseRequired !== undefined ? ai.licenseRequired : fallback.licenseRequired,
    languages: pickList(ai.languages, fallback.languages),
    city: ai.city || fallback.city,
    province: ai.province || fallback.province,
    weighingRationale: ai.weighingRationale || fallback.weighingRationale,
    deducedFromSummary: useFallbackQual
      ? fallback.deducedFromSummary
      : ai.deducedFromSummary || fallback.deducedFromSummary,
    confidence: ai.confidence || fallback.confidence,
  };
  mergedProfile.structuredSections = buildCandidateStructuredSections(resume, mergedProfile);
  return mergedProfile;
}
