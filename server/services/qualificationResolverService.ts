import { GoogleGenAI, Type } from '@google/genai';
import {
  NormalizedCandidateQualification,
  QualificationReferenceRecord,
  QualificationResolutionMethod,
  ResolvedQualificationMatchType,
  ResolvedVacancyQualification,
  VacancyQualificationRequirements,
} from '../../src/types/qualification.js';
import { ResumeData } from '../../src/types/resume.js';
import { queryQualificationsReference } from '../db/firestoreStore.js';
import { generateContentWithQuotaGuard } from './geminiRateLimiter.js';
import {
  ensureQualificationReferenceSeeded,
  normalizeQualificationTitle,
  populateSouthAfricanAliases,
} from './qualificationReferenceScraperService.js';

const GEMINI_MODEL = 'gemini-4-hydrogen';

const GENERIC_NQF_RE =
  /\bany\s+(?:nqf\s*(?:level\s*)?(10|[1-9])|3[- ]?year\s+(?:degree|diploma)|relevant\s+(?:tertiary\s+)?(?:qualification|diploma|degree)|recognized\s+(?:diploma|degree|qualification))\b/i;

const KNOWN_SA_ALIAS_PATTERNS: Array<{ pattern: RegExp; alias: string }> = [
  { pattern: /\b(matric|grade\s*12|gr\.?\s*12|nsc|national\s+senior\s+certificate|std\.?\s*10)\b/i, alias: 'matric' },
  { pattern: /\b(ncv\s*(?:level|l)?\s*4)\b/i, alias: 'ncv level 4' },
  { pattern: /\b(n[1-6]|nated|report\s*191)\b/i, alias: 'nated' },
  { pattern: /\bn3\b/i, alias: 'n3' },
  { pattern: /\bn4\b/i, alias: 'n4' },
  { pattern: /\bn5\b/i, alias: 'n5' },
  { pattern: /\bn6\b|national\s+n\s+diploma/i, alias: 'n6' },
  { pattern: /\b(ndip|n\.?\s*dip|national\s+diploma)\b/i, alias: 'ndip' },
  { pattern: /\b(hcert|h\.?\s*cert|higher\s+certificate)\b/i, alias: 'hcert' },
  { pattern: /\b(advdip|adv\.?\s*dip|advanced\s+diploma)\b/i, alias: 'advdip' },
  { pattern: /\b(btech|b\.?\s*tech|bachelor\s+of\s+technology)\b/i, alias: 'btech' },
  { pattern: /\b(bcom|b\.?\s*com|bachelor\s+of\s+commerce)\b/i, alias: 'bcom' },
  { pattern: /\b(bsc|b\.?\s*sc|bachelor\s+of\s+science)\b/i, alias: 'bsc' },
  { pattern: /\b(bcur|b\.?\s*cur|r425|sanc\s*r425)\b/i, alias: 'r425' },
  { pattern: /\b(badmin|b\.?\s*admin|public\s+administration|public\s+management)\b/i, alias: 'public administration' },
  { pattern: /\b(llb|bachelor\s+of\s+laws)\b/i, alias: 'llb' },
  { pattern: /\b(bed|b\.?\s*ed|bachelor\s+of\s+education)\b/i, alias: 'bed' },
  { pattern: /\b(pgce|postgraduate\s+certificate\s+in\s+education)\b/i, alias: 'pgce' },
  { pattern: /\b(pgdip|postgraduate\s+diploma)\b/i, alias: 'pgdip' },
  { pattern: /\b(honours|hons)\b/i, alias: 'honours' },
  { pattern: /\b(mba|master'?s|masters|msc|mcom|mpa)\b/i, alias: 'masters' },
  { pattern: /\b(phd|doctorate|doctoral)\b/i, alias: 'phd' },
  { pattern: /\b(red\s+seal|trade\s+test|section\s*(?:26d|13)|artisan)\b/i, alias: 'red seal' },
  { pattern: /\b(industrial\s+psychology)\b/i, alias: 'industrial psychology' },
  { pattern: /\b(human\s+resource|hrm|\bhr\b)\b/i, alias: 'human resources' },
  { pattern: /\b(supply\s+chain|logistics|procurement)\b/i, alias: 'supply chain' },
  { pattern: /\b(ca\s*\(sa\)|chartered\s+accountant)\b/i, alias: 'ca(sa)' },
  { pattern: /\b(nursing\s+management|health\s+service\s+management)\b/i, alias: 'nursing management' },
];

const STOP_WORDS = new Set([
  'with', 'from', 'that', 'this', 'will', 'must', 'have', 'your', 'only', 'also', 'such',
  'into', 'within', 'years', 'year', 'experience', 'relevant', 'appropriate', 'recognized',
  'recognised', 'accredited', 'equivalent', 'qualification', 'qualifications', 'required',
  'minimum', 'registration', 'registered', 'council', 'south', 'african', 'africa',
  'following', 'requirements', 'post', 'position', 'role', 'candidate', 'candidates',
  'salary', 'grade', 'level', 'per', 'annum', 'closing', 'date', 'enquiries', 'email',
]);

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

/**
 * Extracts raw education & qualification requirement lines from scraped vacancy text.
 * Filters out contact lines, emails, salary levels, and closing dates so downstream resolution
 * operates strictly on genuine qualification clauses.
 */
export function extractRawQualificationLines(input: {
  title?: string;
  originalText?: string;
  description?: string;
  requirements?: string[];
  educationRequired?: string;
  minimumQualification?: string;
}): string[] {
  const seen = new Set<string>();
  const lines: string[] = [];

  const pushLine = (raw: string) => {
    const clean = raw
      .replace(/^[\s•*\-–—\d.)]+/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (clean.length < 4 || clean.length > 320) return;
    // Ignore contact emails, telephone numbers, salary notches, and application instructions
    if (/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(clean)) return;
    if (/\b(?:enquiries|tel|fax|z83|closing\s+date|applications\s+must\s+be\s+submitted|salary\s*:|r\s?\d{3}[\s,]?\d{3})\b/i.test(clean)) {
      return;
    }
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    lines.push(clean);
  };

  if (input.educationRequired && !/^(see posting|unclear|not specified)$/i.test(input.educationRequired.trim())) {
    pushLine(input.educationRequired);
  }
  if (
    input.minimumQualification &&
    !/^(see posting|unclear|not specified)$/i.test(input.minimumQualification.trim())
  ) {
    pushLine(input.minimumQualification);
  }

  for (const req of input.requirements || []) {
    if (
      /\b(grade\s*12|matric|nsc|ncv|nated|n[1-6]|nqf|saqa|certificate|diploma|degree|bachelor|bcom|bsc|btech|bcur|llb|bed|beng|honours|pgdip|pgce|master|mba|phd|doctor|trade\s+test|red\s+seal|sanc|r425|hpcsa|ecsa|sace|saica|qualification|accredited|tertiary)\b/i.test(
        req
      )
    ) {
      pushLine(req);
    }
  }

  const rawText = `${input.originalText || ''}\n${input.description || ''}`;
  const rawChunks = rawText
    .split(/\r?\n|[•●▪◦]|\s+-\s+(?=[A-Z])/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const chunk of rawChunks) {
    if (
      /\b(grade\s*12|matric|nsc|ncv\s*(?:level)?\s*[2-4]|nated|report\s*191|n[1-6]|nqf\s*(?:level)?\s*(?:10|[1-9])|saqa|higher\s+certificate|national\s+diploma|advanced\s+diploma|bachelor|bcom|bsc|btech|bcur|llb|bed|beng|honours|postgraduate\s+diploma|pgdip|pgce|master|mba|doctorate|phd|trade\s+test|red\s+seal|r425|nursing\s+management|health\s+service\s+management|minimum\s+qualification|basic\s+qualification)\b/i.test(
        chunk
      )
    ) {
      pushLine(chunk);
    }
  }

  if (lines.length === 0 && input.title) {
    const tLow = input.title.toLowerCase();
    if (/\b(nurse|nursing|electrician|artisan|engineer|accountant|teacher|social worker|pharmacist)\b/.test(tLow)) {
      pushLine(input.title);
    }
  }

  return lines.slice(0, 12);
}

export function extractQuerySignalsFromLines(lines: string[], title = ''): {
  saqaIds: string[];
  aliases: string[];
  tokens: string[];
  nqfLevelHint: number | null;
} {
  const joined = `${title}\n${lines.join('\n')}`;
  const saqaIds = Array.from(
    new Set(
      Array.from(joined.matchAll(/\b(?:saqa\s*(?:id|no\.?|#)?\s*[:\-]?\s*)?(\d{4,7})\b/gi))
        .map((m) => m[1])
        .filter((id) => {
          const num = Number(id);
          // Exclude years (1990-2035) and likely telephone chunks
          return !(num >= 1980 && num <= 2039);
        })
    )
  ).slice(0, 10);

  const aliasSet = new Set<string>();
  for (const { pattern, alias } of KNOWN_SA_ALIAS_PATTERNS) {
    if (pattern.test(joined)) aliasSet.add(alias);
  }
  const nCodeMatches = joined.match(/\bn[1-6]\b/gi) || [];
  for (const n of nCodeMatches) aliasSet.add(n.toLowerCase());

  const nqfMatches = Array.from(joined.matchAll(/\bnqf\s*(?:level|lvl)?\s*[:\-]?\s*(10|[1-9])\b/gi)).map((m) =>
    Number(m[1])
  );
  let nqfLevelHint: number | null = nqfMatches.length > 0 ? Math.min(...nqfMatches) : null;
  if (nqfLevelHint === null) {
    if (/\b(doctorate|phd|dphil)\b/i.test(joined)) nqfLevelHint = 10;
    else if (/\b(master|mba|msc|mcom|llm)\b/i.test(joined)) nqfLevelHint = 9;
    else if (/\b(honours|postgraduate\s+diploma|pgdip|nursing\s+management)\b/i.test(joined)) nqfLevelHint = 8;
    else if (/\b(bachelor|bcur|bcom|bsc|btech|llb|bed|beng)\b/i.test(joined)) nqfLevelHint = 7;
    else if (/\b(national\s+diploma|ndip|n6|national\s+n\s+diploma|r425|diploma)\b/i.test(joined)) nqfLevelHint = 6;
    else if (/\b(higher\s+certificate|hcert|n4|n5)\b/i.test(joined)) nqfLevelHint = 5;
    else if (/\b(grade\s*12|matric|nsc|ncv\s*level\s*4|n3|red\s+seal|trade\s+test)\b/i.test(joined)) nqfLevelHint = 4;
  }

  const normalizedWords = normalizeQualificationTitle(lines.join(' '))
    .split(/[\s/,-]+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w) && !/^\d+$/.test(w));

  const tokens = Array.from(new Set(normalizedWords)).slice(0, 10);
  if (nqfLevelHint) tokens.push(`nqf${nqfLevelHint}`);

  return {
    saqaIds,
    aliases: Array.from(aliasSet).slice(0, 10),
    tokens: tokens.slice(0, 10),
    nqfLevelHint,
  };
}

function inferMinimumAndPreferredNqf(
  lines: string[],
  matched: ResolvedVacancyQualification[],
  fallbackNqfHint: number | null
): { minimumNqfLevel: number; preferredNqfLevel?: number } {
  const joined = lines.join(' ');
  const explicitLevels = Array.from(
    joined.matchAll(/\bnqf\s*(?:level|lvl)?\s*[:\-]?\s*(10|[1-9])\b/gi)
  ).map((m) => Number(m[1]));

  const matchedLevels = matched.map((m) => m.nqfLevel).filter((n) => n >= 1 && n <= 10);
  const allLevels = [...explicitLevels, ...matchedLevels];

  if (allLevels.length > 0) {
    const min = Math.min(...allLevels);
    const max = Math.max(...allLevels);
    return {
      minimumNqfLevel: min,
      ...(max > min ? { preferredNqfLevel: max } : {}),
    };
  }

  if (fallbackNqfHint && fallbackNqfHint >= 1 && fallbackNqfHint <= 10) {
    return { minimumNqfLevel: fallbackNqfHint };
  }

  return { minimumNqfLevel: 0 };
}

function scoreCandidateOverlap(
  lineText: string,
  candidate: QualificationReferenceRecord,
  saqaIds: string[],
  aliases: string[]
): { confidence: number; matchType: ResolvedQualificationMatchType } {
  const lowLine = normalizeQualificationTitle(lineText);
  if (saqaIds.includes(candidate.saqaId)) {
    return { confidence: 0.99, matchType: 'exact' };
  }

  if (lowLine.includes(candidate.normalizedTitle) && candidate.normalizedTitle.length >= 6) {
    return { confidence: 0.95, matchType: 'exact' };
  }

  const candAliases = new Set((candidate.aliases || []).map((a) => a.toLowerCase()));
  const aliasHits = aliases.filter((a) => candAliases.has(a.toLowerCase()) || lowLine.includes(a.toLowerCase()) && candAliases.has(a.toLowerCase()));
  const directPhraseAliases = (candidate.aliases || []).filter(
    (a) => a.length >= 3 && new RegExp(`\\b${a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lowLine)
  );

  const lineWords = new Set(
    lowLine
      .split(/[\s/,-]+/)
      .filter((w) => w.length >= 2 && !STOP_WORDS.has(w))
  );
  const candTokens = (candidate.searchTokens || []).filter((t) => !t.startsWith('nqf'));
  const tokenHits = candTokens.filter((t) => lineWords.has(t)).length;
  const recall = candTokens.length > 0 ? tokenHits / Math.min(candTokens.length, 6) : 0;

  if (directPhraseAliases.length >= 2 && recall >= 0.45) {
    return { confidence: Math.min(0.92, 0.72 + recall * 0.2), matchType: 'alias' };
  }
  if (aliasHits.length >= 1 && recall >= 0.5) {
    return { confidence: Math.min(0.9, 0.68 + recall * 0.22), matchType: 'alias' };
  }
  if (directPhraseAliases.some((a) => ['r425', 'bcur', 'pgce', 'llb', 'red seal', 'matric', 'grade 12', 'ncv level 4', 'nated n3', 'nursing management'].includes(a))) {
    return { confidence: 0.84, matchType: 'alias' };
  }

  return {
    confidence: Math.min(0.82, Math.max(0.15, recall * 0.8)),
    matchType: 'semantic_llm',
  };
}

export interface TitleQualificationDiscrepancyAnalysis {
  discrepancyFlagged: boolean;
  expectedMinimumNqfLevel: number;
  expectedPreferredNqfLevel: number;
  expectedTierLabel: string;
  roleCategory: string;
  statedMinimumNqfLevel: number | null;
  statedMaxNqfLevel: number | null;
  reason: string | null;
}

const NON_EXECUTIVE_SUPPORT_TITLE_RE =
  /\b(executive\s+assistant|personal\s+assistant|office\s+assistant|admin(?:istrative)?\s+assistant|admin(?:istration)?\s+clerk|registry\s+clerk|data\s+capturer|receptionist|switchboard|cashier|teller|cleaner|messenger|general\s+worker|driver|chauffe?ur|security\s+guard|security\s+officer|intern\b|internship|learnership|apprentice|student\b|volunteer|enrolled\s+nurse|auxiliary\s+nurse|nursing\s+assistant|assistant\s+nurse|staff\s+nurse|store\s+manager|shop\s+manager|restaurant\s+manager|shift\s+manager|shift\s+supervisor)\b/i;

function stripPostGradesForNqfScan(raw: string): string {
  return String(raw || '')
    .replace(
      /\b(?:salary\s+level|sal\.?\s*level|post\s+level|pay\s+level|pay\s+grade|job\s+grade|osd\s+grade|paterson(?:\s+grade)?|task\s+grade|hay\s+grade)\s*[-:]?\s*(?:[a-f]?\d{1,2}[a-z]?|[a-e][1-5]?)\b/gi,
      ' '
    )
    .replace(/(?<!\b(?:nqf|ncv|abet)\s*)\blevel\s*(?:1[0-6]|[1-9])\b/gi, ' ')
    .replace(/\bgrade\s*[1-7]\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function inferExpectedRoleQualificationStandard(
  title: string,
  _description = ''
): { expectedMinNqf: number; expectedPreferredNqf: number; tierLabel: string; roleCategory: string } | null {
  const cleanTitle = stripPostGradesForNqfScan(title);
  if (!cleanTitle || NON_EXECUTIVE_SUPPORT_TITLE_RE.test(cleanTitle)) {
    return null;
  }

  // Tier 1: Executive & C-Suite / Top Public-Sector Leadership (NQF 7-9)
  if (
    /\b(chief\s+executive(?:\s+officer)?|\bceo\b|\bcfo\b|\bcoo\b|\bcto\b|\bcio\b|\bchro\b|\bcmo\b|chief\s+financial\s+officer|chief\s+operating\s+officer|chief\s+information\s+officer|chief\s+director|director[-\s]?general|deputy\s+director[-\s]?general|head\s+of\s+department|\bhod\b|head\s+of\s+(?:finance|operations|hr|human\s+resources|legal|it|ict|engineering|clinical|medical|nursing)|managing\s+director|executive\s+director|executive\s+officer|executive\s+manager|municipal\s+manager|city\s+manager|hospital\s+ceo|general\s+manager|vice\s+president|deputy\s+vice\s+chancellor)\b/i.test(
      cleanTitle
    )
  ) {
    return {
      expectedMinNqf: 7,
      expectedPreferredNqf: 8,
      tierLabel: "Bachelor's Degree / Postgraduate Diploma / Master's (NQF 7–9)",
      roleCategory: 'Executive & Senior Leadership',
    };
  }

  // Tier 2: Statutory / Honours-Level Regulated Professions (NQF 8)
  if (
    /\b(medical\s+officer|medical\s+specialist|medical\s+practitioner|surgeon|dentist|dental\s+specialist|orthodontist|maxillofacial|pharmacist|attorney|advocate|legal\s+advisor|legal\s+counsel|chartered\s+accountant|actuary|psychologist|social\s+worker|physiotherapist|occupational\s+therapist|optometrist|speech\s+therapist|audiologist|dietitian)\b/i.test(
      cleanTitle
    )
  ) {
    return {
      expectedMinNqf: 8,
      expectedPreferredNqf: 8,
      tierLabel: "Professional Bachelor's / Honours Degree (NQF 8)",
      roleCategory: 'Regulated Specialist Profession',
    };
  }

  // Tier 3: Engineering / Senior Management / Specialist Degree or Diploma Roles (NQF 6-7)
  if (
    /\b(dental\s+therapist|oral\s+hygienist|clinical\s+associate|radiographer|civil\s+engineer|electrical\s+engineer|mechanical\s+engineer|chemical\s+engineer|structural\s+engineer|industrial\s+engineer|architect\b|chief\s+engineer|engineering\s+manager|finance\s+manager|financial\s+manager|financial\s+controller|audit\s+manager|compliance\s+manager|risk\s+manager|it\s+manager|ict\s+manager|hr\s+manager|human\s+resources?\s+manager|supply\s+chain\s+manager|procurement\s+manager|senior\s+manager|deputy\s+director|assistant\s+director|director\b|school\s+principal|deputy\s+principal)\b/i.test(
      cleanTitle
    )
  ) {
    return {
      expectedMinNqf: 7,
      expectedPreferredNqf: 8,
      tierLabel: "Bachelor's Degree / Honours / Postgraduate (NQF 7–8)",
      roleCategory: 'Senior Management / Engineering & Health',
    };
  }

  // Tier 4: Operational / Functional Management & Registered Diploma/Degree Professions (NQF 6-7)
  if (
    /\b(operational\s+manager|operations\s+manager|unit\s+manager|facility\s+manager|area\s+manager|nursing\s+service\s+manager|clinical\s+manager|project\s+manager|programme\s+manager|program\s+manager|plant\s+manager|superintendent|accountant|auditor|lecturer|teacher|educator|registered\s+nurse|professional\s+nurse|quantity\s+surveyor|software\s+engineer|software\s+developer|systems\s+analyst|data\s+scientist|industrial\s+psychologist)\b/i.test(
      cleanTitle
    )
  ) {
    return {
      expectedMinNqf: 6,
      expectedPreferredNqf: 7,
      tierLabel: "National Diploma / Bachelor's Degree (NQF 6–7)",
      roleCategory: 'Functional Management & Specialist',
    };
  }

  return null;
}

function extractMentionedNqfLevelsFromLine(line: string): number[] {
  const safe = stripPostGradesForNqfScan(line).toLowerCase();
  if (!safe) return [];
  const levels: number[] = [];

  for (const m of safe.matchAll(/\bnqf\s*(?:level|lvl)?\s*[:\-]?\s*(10|[1-9])\b/gi)) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 10) levels.push(n);
  }

  if (/\b(doctorate|doctoral|\bphd\b|\bd\.?\s*phil\b|\bdba\b)\b/.test(safe)) levels.push(10);
  if (/\b(master'?s|mba|msc|mcom|llm|mpa|meng|mtech|mmed)\b/.test(safe)) levels.push(9);
  if (/\b(honours|b\.?\s*hons|postgraduate\s+diploma|pgdip|nursing\s+management|health\s+service\s+management|ca\s*\(\s*sa\s*\)|mbchb|bds\b|bchd\b)\b/.test(safe)) levels.push(8);
  if (/\b(bachelor(?:'?s)?|advanced\s+diploma|adv\s*dip|bcom|bsc|bcur|badmin|llb|bed\b|beng|btech|bpharm|bdt\b|boh\b|bcmp\b|bphysio|boptom|bsw|pgce|\bdegree\b)\b/.test(safe)) levels.push(7);
  if (/\b(national\s+diploma|ndip|n\.?\s*dip|nated\s*n6|n6\s+diploma|national\s+n\s+diploma|r\.?\s*425|\bdiploma\b)\b/.test(safe)) levels.push(6);
  if (/\b(higher\s+certificate|hcert|nated\s*n[45]|\bn[45]\b|qcto)\b/.test(safe)) levels.push(5);
  if (/\b(grade\s*12|gr\.?\s*12|matric|nsc\b|national\s+senior\s+certificate|senior\s+certificate|std\.?\s*10|ncv\s*(?:level\s*)?4|nated\s*n3|\bn3\b|red\s*seal|trade\s*test)\b/.test(safe)) {
    levels.push(4);
  }
  if (/\b(grade\s*11|ncv\s*(?:level\s*)?3|n2\b)\b/.test(safe)) levels.push(3);
  if (/\b(grade\s*10|ncv\s*(?:level\s*)?2|n1\b|abet)\b/.test(safe)) levels.push(2);

  return Array.from(new Set(levels));
}

/**
 * Analyzes job title vs stated qualification lines to flag anomalies such as a listing
 * demanding only Grade 12 / NQF 4 for an executive, director, or regulated specialist role.
 */
export function analyzeTitleVsQualificationDiscrepancy(
  title: string,
  rawRequirementLines: string[],
  description = ''
): TitleQualificationDiscrepancyAnalysis {
  const standard = inferExpectedRoleQualificationStandard(title, description);
  const statedLevels = rawRequirementLines.flatMap((line) => extractMentionedNqfLevelsFromLine(line));
  const statedMin = statedLevels.length > 0 ? Math.min(...statedLevels) : null;
  const statedMax = statedLevels.length > 0 ? Math.max(...statedLevels) : null;

  if (!standard) {
    return {
      discrepancyFlagged: false,
      expectedMinimumNqfLevel: 0,
      expectedPreferredNqfLevel: 0,
      expectedTierLabel: '',
      roleCategory: 'General',
      statedMinimumNqfLevel: statedMin,
      statedMaxNqfLevel: statedMax,
      reason: null,
    };
  }

  const cleanTitle = stripPostGradesForNqfScan(title) || title || 'Executive / Senior Role';

  if (statedMax !== null && statedMax < standard.expectedMinNqf) {
    const snippet = rawRequirementLines[0] ? `"${rawRequirementLines[0]}"` : `NQF Level ${statedMax}`;
    return {
      discrepancyFlagged: true,
      expectedMinimumNqfLevel: standard.expectedMinNqf,
      expectedPreferredNqfLevel: standard.expectedPreferredNqf,
      expectedTierLabel: standard.tierLabel,
      roleCategory: standard.roleCategory,
      statedMinimumNqfLevel: statedMin,
      statedMaxNqfLevel: statedMax,
      reason: `Insufficient qualification data: listing for "${cleanTitle}" demands ${snippet} (NQF Level ${statedMax}), which is below the industry-standard ${standard.tierLabel} for this position. Industry-standard SAQA/NQF qualifications were inferred from the reference database.`,
    };
  }

  if (statedMax === null && rawRequirementLines.length === 0) {
    return {
      discrepancyFlagged: true,
      expectedMinimumNqfLevel: standard.expectedMinNqf,
      expectedPreferredNqfLevel: standard.expectedPreferredNqf,
      expectedTierLabel: standard.tierLabel,
      roleCategory: standard.roleCategory,
      statedMinimumNqfLevel: null,
      statedMaxNqfLevel: null,
      reason: `Insufficient qualification data: listing for "${cleanTitle}" omits formal qualification requirements expected for this ${standard.roleCategory} role (${standard.tierLabel}). Industry-standard SAQA/NQF qualifications were inferred from the reference database.`,
    };
  }

  return {
    discrepancyFlagged: false,
    expectedMinimumNqfLevel: standard.expectedMinNqf,
    expectedPreferredNqfLevel: standard.expectedPreferredNqf,
    expectedTierLabel: standard.tierLabel,
    roleCategory: standard.roleCategory,
    statedMinimumNqfLevel: statedMin,
    statedMaxNqfLevel: statedMax,
    reason: null,
  };
}

export function buildRoleIndustryQuerySignals(
  title: string,
  description = '',
  expectedMinNqf = 7
): { aliases: string[]; tokens: string[]; nqfLevelHint: number } {
  const corpus = `${title} ${description}`.toLowerCase();
  const aliasSet = new Set<string>();
  const tokenSet = new Set<string>();

  const addAliases = (...items: string[]) => items.forEach((a) => aliasSet.add(a));
  const addTokens = (...items: string[]) => items.forEach((t) => tokenSet.add(t));

  if (/\b(dentist|dental\s+(?:surgeon|officer|practitioner|specialist|therapist)|oral\s+hygien\w*|bds\b|bchd\b|bdt\b|boh\b)\b/.test(corpus)) {
    addAliases('bds', 'bchd', 'dentist', 'dental therapist', 'oral hygienist');
    addTokens('dental', 'dentist', 'surgery', 'therapy', 'hygiene', 'hpcsa');
  } else if (/\b(medical\s+(?:officer|specialist|practitioner)|mbchb|mmed|surgeon|clinical\s+associate|physiotherap|occupational\s+therap|radiograph|pharmacist|bpharm)\b/.test(corpus)) {
    addAliases('mbchb', 'mmed', 'medical officer', 'medical specialist', 'bpharm', 'physiotherapy', 'occupational therapy', 'radiography');
    addTokens('medicine', 'medical', 'specialist', 'surgery', 'health', 'hpcsa');
  } else if (/\b(nurse|nursing|midwife|sanc|r425|matron)\b/.test(corpus)) {
    addAliases('nursing management', 'bcur', 'pgdip', 'mba');
    addTokens('nursing', 'health', 'management', 'nursing management');
  } else if (/\b(hospital|health\s+services?|clinical\s+service|patient\s+care|doh|department\s+of\s+health)\b/.test(corpus)) {
    addAliases('public administration', 'pgdip', 'mba', 'bcom');
    addTokens('health', 'management', 'public', 'administration', 'business');
  }
  if (/\b(financ|account|audit|treasury|cfo|budget|tax|revenue)\b/.test(corpus)) {
    addAliases('bcom accounting', 'ca(sa)', 'bcom hons', 'pgdip', 'mba');
    addTokens('accounting', 'financial', 'commerce', 'management', 'honours', 'bcom');
  }
  if (/\b(human\s+resource|\bhr\b|chro|industrial\s+psycholog|labour|people|talent)\b/.test(corpus)) {
    addAliases('bcom hr', 'industrial psychology', 'bcom hons', 'pgdip', 'mba');
    addTokens('human', 'resources', 'industrial', 'psychology', 'commerce', 'management');
  }
  if (/\b(information\s+technology|\bit\b|\bict\b|cto|cio|software|cyber|data|digital|systems)\b/.test(corpus)) {
    addAliases('bsc computer science', 'btech', 'pgdip', 'mba');
    addTokens('computer', 'science', 'information', 'systems', 'technology', 'software');
  }
  if (/\b(engineer|engineering|technical|infrastructure|plant|civil|electrical|mechanical)\b/.test(corpus)) {
    addAliases('beng', 'btech', 'ndip electrical engineering', 'ndip civil engineering', 'ndip mechanical engineering');
    addTokens('engineering', 'bachelor', 'technology', 'civil', 'electrical', 'mechanical');
  }
  if (/\b(legal|attorney|advocate|compliance|governance|counsel)\b/.test(corpus) && !/\b(social\s+work|social\s+worker|psycholog|sociolog|community\s+development)\b/.test(corpus)) {
    addAliases('llb', 'bachelor of laws', 'public administration', 'pgdip');
    addTokens('laws', 'llb', 'public', 'administration', 'management');
  }
  if (/\b(supply\s+chain|procurement|logistics|fleet|warehouse)\b/.test(corpus)) {
    addAliases('supply chain', 'bcom', 'pgdip', 'mba');
    addTokens('supply', 'chain', 'logistics', 'commerce', 'management');
  }
  if (/\b(education|school|principal|curriculum|academic|university|college|lecturer|teacher)\b/.test(corpus)) {
    addAliases('bed', 'pgce', 'masters');
    addTokens('education', 'teaching', 'pgce', 'bed', 'management');
  }
  if (/\b(municipal|public|government|department|state|director[-\s]?general|executive\s+officer|chief\s+executive|\bceo\b|managing\s+director|general\s+manager)\b/.test(corpus) || aliasSet.size === 0) {
    addAliases('mba', 'pgdip', 'bcom', 'public administration', 'bcom hons');
    addTokens('business', 'administration', 'management', 'commerce', 'public', 'mba', 'pgdip');
  }

  return {
    aliases: Array.from(aliasSet).slice(0, 10),
    tokens: Array.from(tokenSet).slice(0, 10),
    nqfLevelHint: expectedMinNqf,
  };
}

function scoreIndustryInferenceCandidate(
  candidate: QualificationReferenceRecord,
  title: string,
  description: string,
  expectedMinNqf: number,
  expectedPreferredNqf: number,
  industrySignals: { aliases: string[]; tokens: string[] }
): number {
  const corpusWords = new Set(
    normalizeQualificationTitle(`${title} ${description}`)
      .split(/[\s/,-]+/)
      .filter((w) => w.length >= 2 && !STOP_WORDS.has(w))
  );
  const candWords = (candidate.searchTokens || []).filter((t) => !t.startsWith('nqf'));
  const overlapHits = candWords.filter((w) => corpusWords.has(w) || industrySignals.tokens.includes(w)).length;
  const aliasHits = (candidate.aliases || []).filter((a) => industrySignals.aliases.includes(a.toLowerCase())).length;

  // Favor NQF levels at or near expectedPreferredNqf without jumping blindly to PhD
  const nqfFit =
    candidate.nqfLevel === expectedPreferredNqf
      ? 0.25
      : candidate.nqfLevel === expectedMinNqf
      ? 0.22
      : candidate.nqfLevel === expectedPreferredNqf + 1
      ? 0.2
      : candidate.nqfLevel > expectedMinNqf
      ? 0.14
      : 0;

  return Math.min(0.95, 0.45 + Math.min(0.25, overlapHits * 0.06) + Math.min(0.15, aliasHits * 0.05) + nqfFit);
}

/**
 * Resolves a job vacancy's qualification requirements against the canonical Firebase
 * `qualifications_reference` collection using bounded indexed lookups (max 15 docs) +
 * deterministic rules or Gemini JSON-constrained disambiguation (never scanning the full DB
 * and never scraping external qualification registries during live vacancy parsing).
 */
export async function resolveVacancyQualificationRequirements(
  input: {
    title?: string;
    originalText?: string;
    description?: string;
    requirements?: string[];
    educationRequired?: string;
    minimumQualification?: string;
  },
  options: { allowLlm?: boolean } = {}
): Promise<VacancyQualificationRequirements> {
  await ensureQualificationReferenceSeeded();

  const resolvedAt = new Date().toISOString();
  const rawRequirementLines = extractRawQualificationLines(input);
  const joinedLines = rawRequirementLines.join('\n');
  const vacancyTitle = String(input.title || '').trim();
  const vacancyDesc = `${input.description || ''}\n${input.originalText || ''}`.trim();

  const discrepancy = analyzeTitleVsQualificationDiscrepancy(
    vacancyTitle,
    rawRequirementLines,
    vacancyDesc
  );

  const acceptsEquivalent =
    discrepancy.discrepancyFlagged ||
    /\b(equivalent|relevant|or\s+equivalent|related\s+(?:qualification|field|discipline))\b/i.test(
      `${joinedLines}\n${input.originalText || ''}`
    ) ||
    rawRequirementLines.some((l) => /\b(matric|grade\s*12|diploma|degree|hr|human\s+resource)\b/i.test(l));

  const experienceAlternativeAllowed = /\b(or\s+(?:\d+\s+years?|relevant)\s+experience|experience\s+in\s+lieu|recognition\s+of\s+prior\s+learning|\brpl\b)\b/i.test(
    `${joinedLines}\n${input.originalText || ''}`
  );



  if (rawRequirementLines.length === 0) {
    return {
      matchedQualifications: [],
      minimumNqfLevel: 0,
      preferredNqfLevel: null,
      acceptsEquivalent: false,
      experienceAlternativeAllowed,
      resolutionMethod: 'deterministic',
      rawRequirementLines: [],
      explanation: 'No explicit formal qualification clause detected in vacancy text.',
      discrepancyFlagged: false,
      insufficientDataReason: null,
      statedMinimumNqfLevel: null,
      industryStandardInferred: false,
      resolvedAt,
    };
  }

  const signals = extractQuerySignalsFromLines(rawRequirementLines, input.title || '');
  const topCandidates = await queryQualificationsReference<QualificationReferenceRecord>({
    saqaIds: signals.saqaIds,
    aliases: signals.aliases,
    tokens: signals.tokens,
    jobTitle: vacancyTitle,
    nqfLevelHint: signals.nqfLevelHint,
    limit: 15,
  });

  const isGenericClause = GENERIC_NQF_RE.test(joinedLines) && topCandidates.length === 0;

  // Score candidates deterministically against each requirement line
  const bestByCandidate = new Map<string, { cand: QualificationReferenceRecord; confidence: number; matchType: ResolvedQualificationMatchType }>();
  for (const cand of topCandidates) {
    let bestScore = 0;
    let bestType: ResolvedQualificationMatchType = 'semantic_llm';
    for (const line of rawRequirementLines) {
      const scored = scoreCandidateOverlap(line, cand, signals.saqaIds, signals.aliases);
      if (scored.confidence > bestScore) {
        bestScore = scored.confidence;
        bestType = scored.matchType;
      }
    }
    if (bestScore > 0) {
      bestByCandidate.set(cand.saqaId, { cand, confidence: bestScore, matchType: bestType });
    }
  }

  const ranked = Array.from(bestByCandidate.values()).sort((a, b) => b.confidence - a.confidence);
  const strongDeterministic = ranked.filter((r) => r.confidence >= 0.72);

  // If deterministic matching already unambiguously grounded the requirement(s), return immediately
  if (strongDeterministic.length > 0 && !isGenericClause) {
    const matchedQualifications: ResolvedVacancyQualification[] = strongDeterministic.slice(0, 6).map((item) => ({
      saqaId: item.cand.saqaId,
      title: item.cand.title,
      nqfLevel: item.cand.nqfLevel,
      qualificationType: item.cand.qualificationType,
      fieldOfLearning: item.cand.fieldOfLearning,
      matchConfidence: Number(item.confidence.toFixed(2)),
      matchType: item.matchType,
    }));

    const { minimumNqfLevel, preferredNqfLevel } = inferMinimumAndPreferredNqf(
      rawRequirementLines,
      matchedQualifications,
      signals.nqfLevelHint
    );

    return {
      matchedQualifications,
      minimumNqfLevel,
      preferredNqfLevel: preferredNqfLevel ?? null,
      acceptsEquivalent,
      experienceAlternativeAllowed,
      resolutionMethod: 'deterministic',
      rawRequirementLines,
      explanation: `Matched deterministically against ${matchedQualifications.length} canonical SAQA/NQF record(s) (minimum NQF ${minimumNqfLevel}).`,
      discrepancyFlagged: false,
      insufficientDataReason: null,
      statedMinimumNqfLevel: discrepancy.statedMinimumNqfLevel,
      industryStandardInferred: false,
      resolvedAt,
    };
  }

  // LLM disambiguation disabled: use only exact deterministic reference parsing
  const ai = null;
  if (ai && !isGenericClause) {
    try {
      const candidateSummaries = topCandidates.slice(0, 15).map((c) => ({
        saqaId: c.saqaId,
        title: c.title,
        nqfLevel: c.nqfLevel,
        qualificationType: c.qualificationType,
        fieldOfLearning: c.fieldOfLearning,
        aliases: c.aliases.slice(0, 8),
      }));

      const prompt = [
        'You are a South African SAQA / NQF qualification compliance engine.',
        'Map the job vacancy qualification requirement lines ONLY to matching canonical qualification IDs from the provided Firebase reference candidates, or mark generic when the vacancy asks for a generic requirement (e.g., "Any NQF 6 qualification").',
        `Vacancy Title: ${input.title || 'Unspecified'}`,
        `Raw Qualification Lines:\n${rawRequirementLines.map((l, i) => `${i + 1}. ${l}`).join('\n')}`,
        `Canonical SAQA/NQF Reference Candidates (Top ${candidateSummaries.length}):\n${JSON.stringify(candidateSummaries, null, 2)}`,
        'Return JSON adhering strictly to the schema.',
      ].join('\n\n');

      const quotaResult = await generateContentWithQuotaGuard({
        ai,
        models: [GEMINI_MODEL, 'gemini-3.5-flash-lite'],
        isBackground: true,
        quotaBucketSuffix: 'qual-resolver',
        timeoutMs: 12_000,
        buildRequest: () => ({
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                selectedSaqaIds: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                minimumNqfLevel: { type: Type.INTEGER },
                preferredNqfLevel: { type: Type.INTEGER },
                acceptsEquivalent: { type: Type.BOOLEAN },
                experienceAlternativeAllowed: { type: Type.BOOLEAN },
                isGenericRequirement: { type: Type.BOOLEAN },
                explanation: { type: Type.STRING },
              },
              required: [
                'selectedSaqaIds',
                'minimumNqfLevel',
                'acceptsEquivalent',
                'experienceAlternativeAllowed',
                'isGenericRequirement',
                'explanation',
              ],
            },
          },
        }),
      });

      const parsed = JSON.parse(quotaResult.response?.text || '{}');
      const candMap = new Map(topCandidates.map((c) => [c.saqaId, c]));
      const selectedSaqaIds: string[] = Array.isArray(parsed.selectedSaqaIds)
        ? parsed.selectedSaqaIds.map(String).filter((id: string) => candMap.has(id))
        : [];

      const matchedQualifications: ResolvedVacancyQualification[] = selectedSaqaIds.slice(0, 6).map((id) => {
        const c = candMap.get(id)!;
        return {
          saqaId: c.saqaId,
          title: c.title,
          nqfLevel: c.nqfLevel,
          qualificationType: c.qualificationType,
          fieldOfLearning: c.fieldOfLearning,
          matchConfidence: 0.85,
          matchType: 'semantic_llm',
        };
      });

      const method: QualificationResolutionMethod =
        parsed.isGenericRequirement || matchedQualifications.length === 0 ? 'fallback_llm' : 'hybrid_llm';

      const minNqf =
        Number.isFinite(Number(parsed.minimumNqfLevel)) && Number(parsed.minimumNqfLevel) >= 1 && Number(parsed.minimumNqfLevel) <= 10
          ? Number(parsed.minimumNqfLevel)
          : inferMinimumAndPreferredNqf(rawRequirementLines, matchedQualifications, signals.nqfLevelHint).minimumNqfLevel;

      const prefNqf =
        Number.isFinite(Number(parsed.preferredNqfLevel)) && Number(parsed.preferredNqfLevel) > minNqf
          ? Number(parsed.preferredNqfLevel)
          : null;

      return {
        matchedQualifications,
        minimumNqfLevel: minNqf,
        preferredNqfLevel: prefNqf,
        acceptsEquivalent: Boolean(parsed.acceptsEquivalent ?? acceptsEquivalent),
        experienceAlternativeAllowed: Boolean(parsed.experienceAlternativeAllowed ?? experienceAlternativeAllowed),
        resolutionMethod: method,
        rawRequirementLines,
        explanation: String(parsed.explanation || 'Resolved via hybrid SAQA/NQF semantic evaluation.').slice(0, 500),
        discrepancyFlagged: false,
        insufficientDataReason: null,
        statedMinimumNqfLevel: discrepancy.statedMinimumNqfLevel,
        industryStandardInferred: false,
        resolvedAt,
      };
    } catch {
      // Fall through gracefully to grounded fallback below
    }
  }

  // Grounded fallback (generic NQF clause or best partial top-15 candidates without hallucination)
  const partialMatches: ResolvedVacancyQualification[] = isGenericClause
    ? []
    : ranked
        .filter((r) => r.confidence >= 0.48)
        .slice(0, 4)
        .map((item) => ({
          saqaId: item.cand.saqaId,
          title: item.cand.title,
          nqfLevel: item.cand.nqfLevel,
          qualificationType: item.cand.qualificationType,
          fieldOfLearning: item.cand.fieldOfLearning,
          matchConfidence: Number(item.confidence.toFixed(2)),
          matchType: item.matchType,
        }));

  const { minimumNqfLevel, preferredNqfLevel } = inferMinimumAndPreferredNqf(
    rawRequirementLines,
    partialMatches,
    signals.nqfLevelHint
  );

  return {
    matchedQualifications: partialMatches,
    minimumNqfLevel,
    preferredNqfLevel: preferredNqfLevel ?? null,
    acceptsEquivalent,
    experienceAlternativeAllowed,
    resolutionMethod: 'deterministic',
    rawRequirementLines,
    explanation:
      partialMatches.length > 0
        ? `Grounded to ${partialMatches.length} reference qualification(s) (minimum NQF ${minimumNqfLevel}).`
        : minimumNqfLevel > 0
        ? `Generic NQF Level ${minimumNqfLevel} requirement resolved (${acceptsEquivalent ? 'equivalents accepted' : 'strict tier'}).`
        : 'Qualification requirement could not be mapped to a specific SAQA ID; generic equivalency rules apply.',
    discrepancyFlagged: false,
    insufficientDataReason: null,
    statedMinimumNqfLevel: discrepancy.statedMinimumNqfLevel,
    industryStandardInferred: false,
    resolvedAt,
  };
}

/**
 * Normalizes a candidate's CV education/certification entries against the indexed
 * `qualifications_reference` collection using bounded top-15 lookups.
 */
export async function normalizeCandidateQualificationsWithReference(
  resume: Partial<ResumeData>
): Promise<NormalizedCandidateQualification[]> {
  await ensureQualificationReferenceSeeded();

  const rawEntries: Array<{ degree: string; fieldOfStudy: string; explicitNqf?: string | number }> = [];
  for (const edu of resume.education || []) {
    const eduAny = edu as unknown as Record<string, unknown>;
    const degree = String(edu.degree || edu.course || edu.qualificationLevel || '').trim();
    const field = String(edu.field || eduAny.fieldOfStudy || edu.stream || edu.major || '').trim();
    if (!degree && !field) continue;
    rawEntries.push({
      degree: degree || field,
      fieldOfStudy: field || degree,
      explicitNqf: (eduAny.nqfLevel as string | number | undefined) ?? edu.qualificationLevel,
    });
  }
  for (const cert of resume.certifications || []) {
    const certAny = cert as unknown as Record<string, unknown>;
    const name = typeof cert === 'string' ? cert.trim() : String(certAny?.name || '').trim();
    if (!name) continue;
    rawEntries.push({
      degree: name,
      fieldOfStudy: typeof cert === 'string' ? name : String(certAny?.issuer || name).trim(),
    });
  }

  const results: NormalizedCandidateQualification[] = [];
  for (const entry of rawEntries.slice(0, 10)) {
    const combinedText = `${entry.degree} ${entry.fieldOfStudy}`.trim();
    const signals = extractQuerySignalsFromLines([combinedText], combinedText);
    const aliases = Array.from(
      new Set([
        ...signals.aliases,
        ...populateSouthAfricanAliases(combinedText, '', signals.nqfLevelHint || 5),
      ])
    ).slice(0, 10);

    const candidates = await queryQualificationsReference<QualificationReferenceRecord>({
      saqaIds: signals.saqaIds,
      aliases,
      tokens: signals.tokens,
      nqfLevelHint: signals.nqfLevelHint,
      limit: 15,
    });

    let best: { cand: QualificationReferenceRecord; confidence: number; matchType: ResolvedQualificationMatchType } | null = null;
    for (const cand of candidates) {
      const scored = scoreCandidateOverlap(combinedText, cand, signals.saqaIds, aliases);
      if (!best || scored.confidence > best.confidence) {
        best = { cand, confidence: scored.confidence, matchType: scored.matchType };
      }
    }

    if (best && best.confidence >= 0.45) {
      results.push({
        rawInput: combinedText,
        rawDegree: entry.degree,
        rawFieldOfStudy: entry.fieldOfStudy,
        saqaId: best.cand.saqaId,
        canonicalTitle: best.cand.title,
        nqfLevel: best.cand.nqfLevel,
        qualificationType: best.cand.qualificationType,
        fieldOfLearning: best.cand.fieldOfLearning,
        subFramework: best.cand.subFramework,
        matchType: best.matchType,
        matchConfidence: Number(best.confidence.toFixed(2)),
      });
    } else {
      const inferredNqf =
        signals.nqfLevelHint ||
        (Number.isFinite(Number(String(entry.explicitNqf || '').replace(/[^\d]/g, '')))
          ? Number(String(entry.explicitNqf || '').replace(/[^\d]/g, ''))
          : 4);
      results.push({
        saqaId: null,
        rawInput: combinedText,
        rawDegree: entry.degree,
        rawFieldOfStudy: entry.fieldOfStudy,
        canonicalTitle: entry.degree,
        nqfLevel: Math.max(1, Math.min(10, inferredNqf)),
        qualificationType: 'Qualification',
        fieldOfLearning: 'General and Multidisciplinary',
        subFramework: inferredNqf <= 4 ? 'GFETQSF' : 'HEQSF',
        matchType: 'nqf_inferred',
        matchConfidence: 0.4,
      });
    }
  }

  return results;
}
