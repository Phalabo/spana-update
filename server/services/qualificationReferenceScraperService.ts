import crypto from 'node:crypto';
import net from 'node:net';
import * as cheerio from 'cheerio';
import {
  QualificationReferenceRecord,
  QualificationScrapeRun,
  SubFramework,
} from '../../src/types/qualification.js';
import {
  batchUpsertDocs,
  deactivateStaleQualifications,
  getAdminFirestore,
  getDocById,
  listQualificationScrapeRuns,
  setDocRecord,
  getQualificationsReferenceStats,
} from '../db/firestoreStore.js';

export const DEFAULT_SA_QUALIFICATION_SOURCE_URLS: string[] = [
  'https://regqs.saqa.org.za/',
  'https://allqs.saqa.org.za/',
  'https://www.qcto.org.za/',
  'https://www.dhet.gov.za/',
];

const STOP_WORDS = new Set([
  'in', 'of', 'the', 'and', 'or', 'for', 'with', 'to', 'a', 'an', 'on', 'at', 'by', 'from',
  'as', 'level', 'nqf', 'saqa', 'national', 'south', 'africa', 'african', 'accredited',
  'qualification', 'qualifications', 'programme', 'program', 'further', 'higher', 'general',
  'registered', 'unit', 'standard', 'standards',
]);

export interface RawScrapedQualificationInput {
  saqaId?: string | number | null;
  title: string;
  qualificationType?: string;
  nqfLevel?: number | string | null;
  subFramework?: string;
  fieldOfLearning?: string;
  ofoCodes?: string[];
  aliases?: string[];
  jobTitles?: string[];
  sourceUrl: string;
}

export interface ScrapeQualificationRunOptions {
  sourceUrls?: string[];
  triggeredBy?: string;
  maxPagesPerSource?: number;
  requestDelayMs?: number;
  batchSize?: number;
  deactivateMissing?: boolean;
  skipRemoteFetch?: boolean;
  extraRecords?: RawScrapedQualificationInput[];
}

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function normalizeQualificationTitle(title: string): string {
  return String(title || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s/-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function inferQualificationType(title: string, explicitType?: string): string {
  const explicit = String(explicitType || '').trim();
  if (explicit && explicit.length >= 2 && explicit.length <= 120) return explicit;
  const low = normalizeQualificationTitle(title);

  if (/\b(doctorate|doctoral|phd|dphil|dcom|dlitt|dtech)\b/.test(low)) return 'Doctoral Degree';
  if (/\b(master|masters|mmed|m\.med|msc|mcom|ma\b|mba|mpa|med|meng|mtech|llm|mphil)\b/.test(low)) return 'Master\'s Degree';
  if (/\b(honours|hons|bachelor of .* honours)\b/.test(low)) return 'Honours Degree';
  if (/\b(postgraduate diploma|pgdip|pgce|post graduate diploma|postgraduate certificate)\b/.test(low)) {
    return 'Postgraduate Diploma';
  }
  if (/\b(bachelor of technology|btech|b\.tech)\b/.test(low)) return 'Bachelor of Technology';
  if (/\b(bachelor|bcur|bcom|bsc|ba\b|beng|btech|llb|bed\b|bsocsci|badmin|bacc|bbus|bds\b|bchd\b|bdt\b|boh\b|mbchb|bpharm|bsw\b|boptom|bphysio|bcmp)\b/.test(low)) {
    return 'Bachelor\'s Degree';
  }
  if (/\b(advanced diploma|advdip|adv dip)\b/.test(low)) return 'Advanced Diploma';
  if (/\b(national diploma|ndip|n\.dip|diploma)\b/.test(low)) return 'National Diploma';
  if (/\b(higher certificate|hcert|h\.cert)\b/.test(low)) return 'Higher Certificate';
  if (/\b(advanced certificate)\b/.test(low)) return 'Advanced Certificate';
  if (/\b(red seal|trade test|artisan|occupational certificate)\b/.test(low)) return 'Occupational Certificate';
  if (/\b(nated|report 191|\bn[4-6]\b)\b/.test(low)) return 'National N Diploma / NATED';
  if (/\b(\bn[1-3]\b)\b/.test(low)) return 'NATED Certificate';
  if (/\b(ncv|national certificate vocational)\b/.test(low)) return 'National Certificate (Vocational)';
  if (/\b(national senior certificate|matric|grade 12|senior certificate)\b/.test(low)) {
    return 'National Senior Certificate';
  }
  if (/\b(certificate|fet certificate|further education and training)\b/.test(low)) return 'National Certificate';
  return 'Qualification';
}

export function inferNqfLevelFromType(
  qualificationType: string,
  title: string,
  explicitLevel?: number | string | null
): number {
  if (explicitLevel !== undefined && explicitLevel !== null && explicitLevel !== '') {
    const parsed = Number(String(explicitLevel).replace(/[^\d.]/g, ''));
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 10) {
      return Math.round(parsed);
    }
  }
  const combined = `${qualificationType} ${title}`.toLowerCase();
  const explicitMatch = combined.match(/\bnqf\s*(?:level|lvl)?\s*[:\-]?\s*(10|[1-9])\b/);
  if (explicitMatch) {
    return Number(explicitMatch[1]);
  }
  if (/\b(doctorate|doctoral|phd|dphil|dtech|dcom)\b/.test(combined)) return 10;
  if (/\b(master|masters|mmed|m\.med|mba|msc|mcom|mtech|mpa|meng|llm|mphil)\b/.test(combined)) return 9;
  if (/\b(honours|hons|postgraduate diploma|pgdip|pgce|bachelor of .* honours|mbchb|bds|bchd|bpharm|bachelor of dental surgery|bachelor of medicine|480 credit)\b/.test(combined)) return 8;
  if (/\b(bachelor|btech|b\.tech|bcur|bcom|bsc|beng|llb|bed\b|bdt|boh|bcmp|boptom|bphysio|advanced diploma)\b/.test(combined)) {
    return 7;
  }
  if (/\b(national diploma|ndip|n\.dip|diploma|advanced certificate|360 credit|r425)\b/.test(combined)) return 6;
  if (/\b(higher certificate|hcert|h\.cert|n6|national n diploma|occupational certificate)\b/.test(combined)) return 5;
  if (/\b(national senior certificate|matric|grade 12|ncv level 4|n3|n4|n5|red seal|trade test|fet certificate)\b/.test(combined)) {
    return 4;
  }
  if (/\b(ncv level 3|n2|grade 11)\b/.test(combined)) return 3;
  if (/\b(ncv level 2|n1|grade 10)\b/.test(combined)) return 2;
  if (/\b(abet|grade 9|general education)\b/.test(combined)) return 1;
  return 5;
}

export function inferSubFramework(
  qualificationType: string,
  nqfLevel: number,
  explicit?: string
): SubFramework {
  const upper = String(explicit || '').toUpperCase().trim();
  if (upper === 'HEQSF' || upper === 'OQSF' || upper === 'GFETQSF' || upper === 'LEGACY') {
    return upper;
  }
  const low = qualificationType.toLowerCase();
  if (/\b(occupational|trade test|red seal|artisan|nated|n[1-6]|report 191)\b/.test(low)) {
    return /\b(nated|report 191)\b/.test(low) ? 'LEGACY' : 'OQSF';
  }
  if (/\b(senior certificate|matric|grade 12|ncv|fet)\b/.test(low) || nqfLevel <= 4) {
    return 'GFETQSF';
  }
  if (nqfLevel >= 5) return 'HEQSF';
  return 'OQSF';
}

export function inferFieldOfLearning(title: string, explicitField?: string): string {
  const explicit = String(explicitField || '').trim();
  if (explicit && explicit.length >= 2) return explicit.slice(0, 160);
  const low = normalizeQualificationTitle(title);

  if (/\b(nurs|midwif|sanc|r425|bcur|medicine|mbchb|mmed|pharmac|clinical|health|medical|radiograph|physio|occupational therap|speech therap|optometr|dental|dentist|bds\b|bchd\b|bdt\b|boh\b|oral hygien|stomatolog|surgeon|bcmp|ems|paramedic)\b/.test(low)) {
    return 'Health Sciences and Social Services';
  }
  if (/\b(account|financ|audit|tax|bcom|economics|banking|chartered|ca\(sa\)|bookkeep|investment|insurance)\b/.test(low)) {
    return 'Business, Commerce and Management Studies';
  }
  if (/\b(human resource|hr\b|industrial psycholog|labour|payroll|administration|public management|office|business management|logistics|supply chain|procurement)\b/.test(low)) {
    return 'Business, Commerce and Management Studies';
  }
  if (/\b(software|computer|information technology|\bit\b|data|cyber|network|system|informatics|cloud|ai\b|computing)\b/.test(low)) {
    return 'Information and Communication Technology';
  }
  if (/\b(civil|mechanical|electrical|electronic|chemical|industrial|mining|metallurg|mechatronic|artisan|millwright|fitter|welder|boilermaker|plumber|electrician|motor mechanic|diesel|engineering|building|construction|quantity survey|architect)\b/.test(low)) {
    return 'Manufacturing, Engineering and Technology';
  }
  if (/\b(law|legal|llb|attorney|paralegal|compliance|criminolog|policing|forensic|governance|public admin)\b/.test(low)) {
    return 'Law, Military Science and Security';
  }
  if (/\b(education|teach|pedagog|pgce|bed\b|early childhood|ecd\b|training|assessor|moderator|facilitator)\b/.test(low)) {
    return 'Education, Training and Development';
  }
  if (/\b(agricult|horticult|veterinar|forestry|nature|environment|geology|chemistry|physics|biology|mathematics|biotech|science)\b/.test(low)) {
    return 'Physical, Mathematical, Computer and Life Sciences';
  }
  if (/\b(social work|psycholog|sociolog|community|communication|journalism|media|arts|design|hospitality|tourism|culinary)\b/.test(low)) {
    return 'Human and Social Studies';
  }
  return 'General and Multidisciplinary';
}

export function buildQualificationSearchTokens(
  title: string,
  qualificationType: string,
  fieldOfLearning: string,
  nqfLevel: number,
  aliases: string[]
): string[] {
  const tokenSet = new Set<string>();
  const rawParts = [
    normalizeQualificationTitle(title),
    normalizeQualificationTitle(qualificationType),
    normalizeQualificationTitle(fieldOfLearning),
    ...aliases.map((a) => normalizeQualificationTitle(a)),
  ];

  for (const part of rawParts) {
    for (const word of part.split(/[\s/,-]+/)) {
      const clean = word.trim();
      if (clean.length < 2 || STOP_WORDS.has(clean)) continue;
      tokenSet.add(clean.slice(0, 80));
    }
  }

  tokenSet.add(`nqf${nqfLevel}`);
  tokenSet.add(`nqf-${nqfLevel}`);
  return Array.from(tokenSet).slice(0, 60);
}

export function populateSouthAfricanAliases(
  title: string,
  qualificationType: string,
  nqfLevel: number,
  explicitAliases: string[] = []
): string[] {
  const aliases = new Set<string>();
  const add = (val: string) => {
    const clean = val.toLowerCase().trim();
    if (clean.length >= 2 && clean.length <= 120) aliases.add(clean);
  };

  add(normalizeQualificationTitle(title));
  for (const a of explicitAliases) add(a);

  const low = normalizeQualificationTitle(title);
  const typeLow = qualificationType.toLowerCase();

  // National Senior Certificate / Matric / Grade 12
  if (/\b(national senior certificate|matric|grade 12|senior certificate)\b/.test(low) || nqfLevel === 4 && /\bsenior certificate\b/.test(low)) {
    ['matric', 'grade 12', 'gr 12', 'gr12', 'nsc', 'national senior certificate', 'std 10', 'standard 10', 'senior certificate'].forEach(add);
  }

  // NCV
  if (/\b(ncv|national certificate vocational)\b/.test(low)) {
    ['ncv', 'national certificate vocational', `ncv level ${nqfLevel}`].forEach(add);
    if (nqfLevel === 4) ['ncv l4', 'ncv level 4', 'matric equivalent'].forEach(add);
  }

  // NATED / Report 191 (N1-N6)
  const nLevelMatch = low.match(/\b(n[1-6])\b/);
  if (nLevelMatch || /\b(nated|report 191)\b/.test(low)) {
    const nCode = nLevelMatch ? nLevelMatch[1] : '';
    ['nated', 'report 191'].forEach(add);
    if (nCode) {
      add(nCode);
      add(`nated ${nCode}`);
      add(`${nCode} certificate`);
    }
    if (nCode === 'n3') ['n3', 'nated n3', 'matric equivalent'].forEach(add);
    if (nCode === 'n6' || /\bnational n diploma\b/.test(low)) {
      ['n6', 'nated n6', 'national n diploma', 'n diploma', 'ndip'].forEach(add);
    }
  }

  // National Diploma
  if (/\b(national diploma|ndip|n\.dip)\b/.test(low) || typeLow.includes('national diploma')) {
    ['ndip', 'n.dip', 'n dip', 'nat dip', 'national diploma', 'diploma'].forEach(add);
  }

  // Higher Certificate
  if (/\b(higher certificate|hcert)\b/.test(low)) {
    ['hcert', 'h.cert', 'higher certificate'].forEach(add);
  }

  // Advanced Diploma
  if (/\b(advanced diploma|advdip)\b/.test(low)) {
    ['advdip', 'adv dip', 'advanced diploma'].forEach(add);
  }

  // BTech
  if (/\b(bachelor of technology|btech|b\.tech)\b/.test(low)) {
    ['btech', 'b.tech', 'b tech', 'bachelor of technology'].forEach(add);
  }

  // Bachelor's variants
  if (/\b(bachelor of commerce|bcom)\b/.test(low)) ['bcom', 'b.com', 'b com', 'bachelor of commerce'].forEach(add);
  if (/\b(bachelor of science|bsc)\b/.test(low)) ['bsc', 'b.sc', 'b sc', 'bachelor of science'].forEach(add);
  if (/\b(bachelor of arts|ba\b)\b/.test(low)) ['ba', 'b.a', 'bachelor of arts'].forEach(add);
  if (/\b(bachelor of laws|llb)\b/.test(low)) ['llb', 'bachelor of laws', 'law degree'].forEach(add);
  if (/\b(bachelor of education|bed\b)\b/.test(low)) ['bed', 'b.ed', 'bachelor of education'].forEach(add);
  if (/\b(bachelor of engineering|beng|b\.eng)\b/.test(low)) ['beng', 'b.eng', 'bachelor of engineering'].forEach(add);
  if (/\b(bachelor of nursing|bcur|b\.cur|r425|nursing)\b/.test(low)) {
    ['sanc', 'r425', 'bcur', 'b.cur', 'registered nurse', 'professional nurse'].forEach(add);
  }
  if (/\b(dental surgery|bds\b|bchd\b|dentist)\b/.test(low)) {
    ['bds', 'bchd', 'b.ch.d', 'dentist', 'dental surgeon', 'dental officer', 'dental practitioner', 'hpcsa'].forEach(add);
  }
  if (/\b(dental therapy|bdt\b)\b/.test(low)) {
    ['bdt', 'dental therapist', 'dental therapy', 'hpcsa'].forEach(add);
  }
  if (/\b(oral hygiene|boh\b)\b/.test(low)) {
    ['boh', 'oral hygienist', 'oral hygiene', 'hpcsa'].forEach(add);
  }
  if (/\b(mbchb|bachelor of medicine)\b/.test(low)) {
    ['mbchb', 'mb chb', 'medical officer', 'medical practitioner', 'medical doctor', 'intern doctor', 'hpcsa'].forEach(add);
  }
  if (/\b(mmed|master of medicine)\b/.test(low)) {
    ['mmed', 'm.med', 'medical specialist', 'specialist physician', 'registrar', 'consultant specialist', 'hpcsa'].forEach(add);
  }
  if (/\b(physiotherapy|occupational therapy|radiography|clinical associate)\b/.test(low)) {
    add('hpcsa');
  }

  // Postgraduate / Honours / Masters / Doctorate
  if (/\b(postgraduate diploma|pgdip|pgce)\b/.test(low)) {
    ['pgdip', 'pgd', 'postgraduate diploma'].forEach(add);
    if (/\bpgce\b|education/.test(low)) add('pgce');
  }
  if (/\b(honours|hons)\b/.test(low)) ['hons', 'honours', 'bachelor honours'].forEach(add);
  if (/\b(master|mba|msc|mcom|llm|mpa|mtech)\b/.test(low)) {
    ['masters', 'master'].forEach(add);
    if (/\bmba\b/.test(low)) add('mba');
    if (/\bmsc\b/.test(low)) add('msc');
    if (/\bmcom\b/.test(low)) add('mcom');
  }
  if (/\b(doctorate|doctoral|phd|dphil)\b/.test(low)) {
    ['phd', 'ph.d', 'doctorate', 'doctoral'].forEach(add);
  }

  // Red Seal / Trade Test / Artisan
  if (/\b(red seal|trade test|artisan)\b/.test(low)) {
    ['red seal', 'trade test', 'artisan', 'section 26d', 'section 13', 'qualified artisan'].forEach(add);
  }

  // Field-specific SA shorthand aliases
  if (/\bindustrial psychology\b/.test(low)) {
    ['hr', 'human resources', 'industrial psychology', 'iop'].forEach(add);
  }
  if (/\bhuman resource/.test(low)) {
    ['hr', 'hrm', 'human resources', 'industrial psychology'].forEach(add);
  }
  if (/\bpublic administration\b|\bpublic management\b/.test(low)) {
    ['public admin', 'public management', 'public administration', 'local government'].forEach(add);
  }
  if (/\bchartered accountant\b|\bca\(sa\)\b/.test(low)) {
    ['ca(sa)', 'ca sa', 'saica', 'chartered accountant'].forEach(add);
  }

  return Array.from(aliases).slice(0, 60);
}

export function deterministicSaqaDocId(rawSaqaId: string | number | null | undefined, normalizedTitle: string, nqfLevel: number): string {
  const digits = String(rawSaqaId || '').replace(/[^a-zA-Z0-9_-]/g, '').trim();
  if (digits.length >= 4 && digits.length <= 128) {
    return digits;
  }
  if (digits.length > 0 && digits.length < 4) {
    return `saqa-${digits.padStart(4, '0')}`;
  }
  const slug = normalizedTitle
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  const hashSuffix = sha256Hex(`${normalizedTitle}|${nqfLevel}`).slice(0, 8);
  return `qual-${slug || 'record'}-${hashSuffix}`.slice(0, 128);
}

export function buildCanonicalQualificationRecord(
  raw: RawScrapedQualificationInput,
  scrapedAtIso: string
): QualificationReferenceRecord {
  const cleanTitle = String(raw.title || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const normalizedTitle = normalizeQualificationTitle(cleanTitle).slice(0, 300);
  const qualificationType = inferQualificationType(cleanTitle, raw.qualificationType).slice(0, 120);
  const nqfLevel = inferNqfLevelFromType(qualificationType, cleanTitle, raw.nqfLevel);
  const subFramework = inferSubFramework(qualificationType, nqfLevel, raw.subFramework);
  const fieldOfLearning = inferFieldOfLearning(cleanTitle, raw.fieldOfLearning);
  const aliases = populateSouthAfricanAliases(cleanTitle, qualificationType, nqfLevel, raw.aliases || []);
  const ofoCodes = Array.from(
    new Set((raw.ofoCodes || []).map((c) => String(c).trim()).filter((c) => c.length >= 4 && c.length <= 40))
  ).slice(0, 30);
  const searchTokens = buildQualificationSearchTokens(
    cleanTitle,
    qualificationType,
    fieldOfLearning,
    nqfLevel,
    aliases
  );
  const saqaId = deterministicSaqaDocId(raw.saqaId, normalizedTitle, nqfLevel);
  const sourceUrl = String(raw.sourceUrl || 'https://regqs.saqa.org.za/').trim().slice(0, 1000);
  const contentHash = sha256Hex(
    JSON.stringify({
      saqaId,
      normalizedTitle,
      qualificationType,
      nqfLevel,
      subFramework,
      fieldOfLearning,
      ofoCodes,
      aliases,
    })
  );

  return {
    saqaId,
    title: cleanTitle,
    normalizedTitle,
    qualificationType,
    nqfLevel,
    subFramework,
    fieldOfLearning,
    ofoCodes,
    searchTokens,
    aliases,
    jobTitles: Array.isArray(raw.jobTitles) ? raw.jobTitles.slice(0, 30) : [],
    sourceUrl,
    status: 'active',
    contentHash,
    lastScrapedAt: scrapedAtIso,
    updatedAt: scrapedAtIso,
  };
}

/**
 * Authoritative South African SAQA / NQF baseline catalog ensuring complete coverage of
 * common SA qualifications, NQF 1-10 tiers, regulated professions, TVET N1-N6, NCV, and Red Seal trades
 * even if external portals temporarily rate-limit automated pagination.
 */
export const CANONICAL_SA_QUALIFICATION_BASELINE: RawScrapedQualificationInput[] = [
  { saqaId: '49647', title: 'National Senior Certificate (Grade 12 / Matric)', qualificationType: 'National Senior Certificate', nqfLevel: 4, subFramework: 'GFETQSF', fieldOfLearning: 'General and Multidisciplinary', aliases: ['grade 12', 'matric', 'nsc', 'std 10'], jobTitles: ['General Worker', 'Cleaner', 'Messenger', 'Data Capturer', 'Cashier', 'Receptionist', 'Admin Clerk', 'Security Officer', 'Driver', 'Packer', 'Porter'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '50440', title: 'National Certificate (Vocational): Office Administration Level 4', qualificationType: 'National Certificate (Vocational)', nqfLevel: 4, subFramework: 'GFETQSF', fieldOfLearning: 'Business, Commerce and Management Studies', aliases: ['ncv level 4', 'ncv l4', 'office administration'], jobTitles: ['Office Administrator', 'Admin Clerk', 'Receptionist', 'Data Capturer', 'Secretary', 'Registry Clerk'], sourceUrl: 'https://www.dhet.gov.za/' },
  { saqaId: '50441', title: 'National Certificate (Vocational): Engineering and Related Design Level 4', qualificationType: 'National Certificate (Vocational)', nqfLevel: 4, subFramework: 'GFETQSF', fieldOfLearning: 'Manufacturing, Engineering and Technology', aliases: ['ncv level 4 engineering', 'ncv l4'], jobTitles: ['Apprentice', 'Engineering Assistant', 'Workshop Assistant', 'Maintenance Assistant'], sourceUrl: 'https://www.dhet.gov.za/' },
  { saqaId: '66749', title: 'National Certificate: N1 Engineering Studies', qualificationType: 'NATED Certificate', nqfLevel: 2, subFramework: 'LEGACY', fieldOfLearning: 'Manufacturing, Engineering and Technology', aliases: ['n1', 'nated n1', 'report 191 n1'], jobTitles: ['Apprentice', 'Workshop Assistant', 'Tradesman Aid'], sourceUrl: 'https://www.dhet.gov.za/' },
  { saqaId: '66875', title: 'National Certificate: N2 Engineering Studies', qualificationType: 'NATED Certificate', nqfLevel: 3, subFramework: 'LEGACY', fieldOfLearning: 'Manufacturing, Engineering and Technology', aliases: ['n2', 'nated n2', 'report 191 n2'], jobTitles: ['Apprentice', 'Artisan Assistant', 'Tradesman Aid', 'Maintenance Assistant'], sourceUrl: 'https://www.dhet.gov.za/' },
  { saqaId: '67491', title: 'National Certificate: N3 Engineering Studies', qualificationType: 'NATED Certificate', nqfLevel: 4, subFramework: 'LEGACY', fieldOfLearning: 'Manufacturing, Engineering and Technology', aliases: ['n3', 'nated n3', 'report 191 n3', 'matric equivalent'], jobTitles: ['Artisan Assistant', 'Plant Operator', 'Maintenance Technician', 'Electrician Apprentice'], sourceUrl: 'https://www.dhet.gov.za/' },
  { saqaId: '66881', title: 'National Certificate: N4 Engineering Studies', qualificationType: 'National N Diploma / NATED', nqfLevel: 5, subFramework: 'LEGACY', fieldOfLearning: 'Manufacturing, Engineering and Technology', aliases: ['n4', 'nated n4', 'report 191 n4'], jobTitles: ['Engineering Technician', 'Maintenance Technician', 'Junior Technician'], sourceUrl: 'https://www.dhet.gov.za/' },
  { saqaId: '66960', title: 'National Certificate: N5 Engineering Studies', qualificationType: 'National N Diploma / NATED', nqfLevel: 5, subFramework: 'LEGACY', fieldOfLearning: 'Manufacturing, Engineering and Technology', aliases: ['n5', 'nated n5', 'report 191 n5'], jobTitles: ['Engineering Technician', 'Maintenance Technician', 'Plant Technician'], sourceUrl: 'https://www.dhet.gov.za/' },
  { saqaId: '67005', title: 'National N Diploma: Engineering Studies (N6)', qualificationType: 'National N Diploma / NATED', nqfLevel: 6, subFramework: 'LEGACY', fieldOfLearning: 'Manufacturing, Engineering and Technology', aliases: ['n6', 'nated n6', 'national n diploma', 'n6 engineering'], jobTitles: ['Engineering Technician', 'Electrical Technician', 'Mechanical Technician', 'Maintenance Supervisor'], sourceUrl: 'https://www.dhet.gov.za/' },
  { saqaId: '67001', title: 'National N Diploma: Human Resource Management (N4-N6)', qualificationType: 'National N Diploma / NATED', nqfLevel: 6, subFramework: 'LEGACY', fieldOfLearning: 'Business, Commerce and Management Studies', aliases: ['n6 hr', 'n6 human resources', 'national n diploma hr'], jobTitles: ['HR Officer', 'HR Administrator', 'Personnel Officer', 'Human Resources Clerk'], sourceUrl: 'https://www.dhet.gov.za/' },
  { saqaId: '67002', title: 'National N Diploma: Financial Management (N4-N6)', qualificationType: 'National N Diploma / NATED', nqfLevel: 6, subFramework: 'LEGACY', fieldOfLearning: 'Business, Commerce and Management Studies', aliases: ['n6 financial management', 'nated finance'], jobTitles: ['Finance Clerk', 'Bookkeeper', 'Accounts Clerk', 'Payroll Clerk', 'Accounting Technician'], sourceUrl: 'https://www.dhet.gov.za/' },
  { saqaId: '91761', title: 'Occupational Certificate: Electrician (Red Seal Trade Test)', qualificationType: 'Occupational Certificate', nqfLevel: 4, subFramework: 'OQSF', fieldOfLearning: 'Manufacturing, Engineering and Technology', ofoCodes: ['671101'], aliases: ['red seal', 'trade test', 'electrician', 'artisan electrician'], jobTitles: ['Electrician', 'Artisan Electrician', 'Electrical Artisan', 'Maintenance Electrician'], sourceUrl: 'https://www.qcto.org.za/' },
  { saqaId: '94020', title: 'Occupational Certificate: Millwright (Red Seal Trade Test)', qualificationType: 'Occupational Certificate', nqfLevel: 4, subFramework: 'OQSF', fieldOfLearning: 'Manufacturing, Engineering and Technology', ofoCodes: ['671202'], aliases: ['red seal millwright', 'trade test millwright'], jobTitles: ['Millwright', 'Artisan Millwright', 'Maintenance Millwright'], sourceUrl: 'https://www.qcto.org.za/' },
  { saqaId: '94022', title: 'Occupational Certificate: Diesel Mechanic (Red Seal Trade Test)', qualificationType: 'Occupational Certificate', nqfLevel: 4, subFramework: 'OQSF', fieldOfLearning: 'Manufacturing, Engineering and Technology', ofoCodes: ['653306'], aliases: ['red seal diesel mechanic', 'diesel mechanic trade test'], jobTitles: ['Diesel Mechanic', 'Heavy Vehicle Mechanic', 'Fleet Mechanic', 'Artisan Mechanic'], sourceUrl: 'https://www.qcto.org.za/' },
  { saqaId: '91782', title: 'Occupational Certificate: Plumber (Red Seal Trade Test)', qualificationType: 'Occupational Certificate', nqfLevel: 4, subFramework: 'OQSF', fieldOfLearning: 'Manufacturing, Engineering and Technology', ofoCodes: ['642601'], aliases: ['red seal plumber', 'plumber trade test'], jobTitles: ['Plumber', 'Artisan Plumber', 'Maintenance Plumber'], sourceUrl: 'https://www.qcto.org.za/' },
  { saqaId: '94100', title: 'Occupational Certificate: Fitter and Turner (Red Seal Trade Test)', qualificationType: 'Occupational Certificate', nqfLevel: 4, subFramework: 'OQSF', fieldOfLearning: 'Manufacturing, Engineering and Technology', ofoCodes: ['652301'], aliases: ['fitter and turner', 'red seal fitter'], jobTitles: ['Fitter and Turner', 'Artisan Fitter', 'Mechanical Fitter', 'Machinist'], sourceUrl: 'https://www.qcto.org.za/' },
  { saqaId: '99687', title: 'Higher Certificate in Business Administration', qualificationType: 'Higher Certificate', nqfLevel: 5, subFramework: 'HEQSF', fieldOfLearning: 'Business, Commerce and Management Studies', aliases: ['hcert business', 'higher certificate business'], jobTitles: ['Administrative Officer', 'Office Coordinator', 'Admin Assistant', 'Operations Coordinator'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '97898', title: 'Higher Certificate in Information Technology', qualificationType: 'Higher Certificate', nqfLevel: 5, subFramework: 'HEQSF', fieldOfLearning: 'Information and Communication Technology', aliases: ['hcert it', 'higher certificate it'], jobTitles: ['IT Support Technician', 'Helpdesk Technician', 'Desktop Support Engineer', 'Junior IT Technician'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '94561', title: 'Higher Certificate in Nursing (Auxiliary Nursing R169)', qualificationType: 'Higher Certificate', nqfLevel: 5, subFramework: 'HEQSF', fieldOfLearning: 'Health Sciences and Social Services', aliases: ['ena', 'r169', 'auxiliary nurse', 'higher certificate nursing'], jobTitles: ['Enrolled Nursing Auxiliary', 'Nursing Assistant', 'Auxiliary Nurse'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '94562', title: 'Diploma in Nursing (General Nursing R171 / Staff Nurse)', qualificationType: 'National Diploma', nqfLevel: 6, subFramework: 'HEQSF', fieldOfLearning: 'Health Sciences and Social Services', aliases: ['r171', 'diploma in nursing', 'staff nurse'], jobTitles: ['Enrolled Nurse', 'Staff Nurse', 'General Nurse'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '20975', title: 'Diploma in Nursing (General, Psychiatric, Community and Midwifery - SANC R425)', qualificationType: 'National Diploma', nqfLevel: 6, subFramework: 'HEQSF', fieldOfLearning: 'Health Sciences and Social Services', ofoCodes: ['222101'], aliases: ['r425', 'sanc r425', 'diploma in nursing', 'professional nurse', 'registered nurse'], jobTitles: ['Professional Nurse', 'Registered Nurse', 'Clinical Nurse Practitioner', 'Midwife', 'Operational Manager Nursing'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '101420', title: 'Bachelor of Nursing (BCur / SANC R425 Professional Nurse)', qualificationType: 'Bachelor\'s Degree', nqfLevel: 7, subFramework: 'HEQSF', fieldOfLearning: 'Health Sciences and Social Services', ofoCodes: ['222101'], aliases: ['bcur', 'b.cur', 'bachelor of nursing', 'professional nurse', 'sanc r425'], jobTitles: ['Professional Nurse', 'Registered Nurse', 'Nursing Service Manager', 'Area Manager Nursing', 'Operational Manager Nursing'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '62749', title: 'Diploma / Postgraduate Diploma in Nursing Management / Health Service Management (SANC)', qualificationType: 'Postgraduate Diploma', nqfLevel: 8, subFramework: 'HEQSF', fieldOfLearning: 'Health Sciences and Social Services', aliases: ['nursing management', 'health service management', 'nursing administration'], jobTitles: ['Nursing Service Manager', 'Deputy Director Nursing', 'Area Manager Nursing', 'Operational Manager Nursing', 'Matron'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '74201', title: 'Bachelor of Dental Surgery (BDS / BChD - HPCSA Dentist)', qualificationType: 'Bachelor\'s Degree', nqfLevel: 8, subFramework: 'HEQSF', fieldOfLearning: 'Health Sciences and Social Services', ofoCodes: ['226101'], aliases: ['bds', 'bchd', 'b.ch.d', 'dentist', 'dental surgeon', 'dental officer', 'hpcsa'], jobTitles: ['Dentist', 'Dental Officer', 'Dental Practitioner', 'Dental Surgeon', 'Principal Dentist', 'Clinical Head Dental'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '74202', title: 'Bachelor of Dental Therapy (BDT - HPCSA)', qualificationType: 'Bachelor\'s Degree', nqfLevel: 7, subFramework: 'HEQSF', fieldOfLearning: 'Health Sciences and Social Services', ofoCodes: ['325101'], aliases: ['bdt', 'dental therapist', 'dental therapy', 'hpcsa'], jobTitles: ['Dental Therapist', 'Community Dental Therapist'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '74203', title: 'Bachelor of Oral Hygiene (BOH - HPCSA)', qualificationType: 'Bachelor\'s Degree', nqfLevel: 7, subFramework: 'HEQSF', fieldOfLearning: 'Health Sciences and Social Services', ofoCodes: ['325102'], aliases: ['boh', 'oral hygienist', 'oral hygiene', 'hpcsa'], jobTitles: ['Oral Hygienist', 'Dental Hygienist'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '74210', title: 'Bachelor of Medicine and Bachelor of Surgery (MBChB - HPCSA)', qualificationType: 'Bachelor\'s Degree', nqfLevel: 8, subFramework: 'HEQSF', fieldOfLearning: 'Health Sciences and Social Services', ofoCodes: ['221101'], aliases: ['mbchb', 'mb chb', 'medical officer', 'medical practitioner', 'medical doctor', 'hpcsa'], jobTitles: ['Medical Officer', 'Medical Practitioner', 'General Practitioner', 'Clinical Manager Medical', 'Hospital Medical Officer', 'Intern Medical Doctor'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '96840', title: 'Master of Medicine (MMed - HPCSA Medical Specialist)', qualificationType: 'Master\'s Degree', nqfLevel: 9, subFramework: 'HEQSF', fieldOfLearning: 'Health Sciences and Social Services', ofoCodes: ['221201'], aliases: ['mmed', 'm.med', 'medical specialist', 'specialist physician', 'registrar', 'hpcsa'], jobTitles: ['Medical Specialist', 'Specialist Physician', 'Head of Clinical Unit', 'Head of Clinical Department', 'Registrar', 'Consultant Specialist', 'Surgeon', 'Paediatrician', 'Psychiatrist', 'Anaesthetist'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '74215', title: 'Bachelor of Clinical Medical Practice (BCMP - Clinical Associate HPCSA)', qualificationType: 'Bachelor\'s Degree', nqfLevel: 7, subFramework: 'HEQSF', fieldOfLearning: 'Health Sciences and Social Services', ofoCodes: ['224001'], aliases: ['bcmp', 'clinical associate', 'hpcsa'], jobTitles: ['Clinical Associate'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '74220', title: 'Bachelor of Science in Physiotherapy (HPCSA)', qualificationType: 'Bachelor\'s Degree', nqfLevel: 8, subFramework: 'HEQSF', fieldOfLearning: 'Health Sciences and Social Services', ofoCodes: ['226401'], aliases: ['physiotherapy', 'physiotherapist', 'bsc physiotherapy', 'hpcsa'], jobTitles: ['Physiotherapist', 'Senior Physiotherapist', 'Chief Physiotherapist'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '74225', title: 'Bachelor of Science in Occupational Therapy (HPCSA)', qualificationType: 'Bachelor\'s Degree', nqfLevel: 8, subFramework: 'HEQSF', fieldOfLearning: 'Health Sciences and Social Services', ofoCodes: ['226904'], aliases: ['occupational therapy', 'occupational therapist', 'hpcsa'], jobTitles: ['Occupational Therapist', 'Senior Occupational Therapist', 'Chief Occupational Therapist'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '74230', title: 'Bachelor of Radiography / National Diploma in Radiography (HPCSA)', qualificationType: 'Bachelor\'s Degree', nqfLevel: 7, subFramework: 'HEQSF', fieldOfLearning: 'Health Sciences and Social Services', ofoCodes: ['321101'], aliases: ['radiographer', 'radiography', 'diagnostic radiographer', 'hpcsa'], jobTitles: ['Radiographer', 'Diagnostic Radiographer', 'Sonographer', 'Assistant Director Radiography'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '90512', title: 'National Diploma: Human Resources Management', qualificationType: 'National Diploma', nqfLevel: 6, subFramework: 'HEQSF', fieldOfLearning: 'Business, Commerce and Management Studies', ofoCodes: ['242303'], aliases: ['ndip hr', 'ndip hrm', 'diploma human resources'], jobTitles: ['HR Officer', 'HR Practitioner', 'Recruitment Officer', 'Labour Relations Officer'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '90501', title: 'National Diploma: Public Management / Public Administration', qualificationType: 'National Diploma', nqfLevel: 6, subFramework: 'HEQSF', fieldOfLearning: 'Business, Commerce and Management Studies', ofoCodes: ['242202'], aliases: ['ndip public management', 'diploma public administration', 'public admin'], jobTitles: ['Administrative Officer', 'Senior Administrative Officer', 'Public Administration Officer', 'State Administration Officer'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '90509', title: 'National Diploma: Accounting / Financial Information Systems', qualificationType: 'National Diploma', nqfLevel: 6, subFramework: 'HEQSF', fieldOfLearning: 'Business, Commerce and Management Studies', ofoCodes: ['241101'], aliases: ['ndip accounting', 'diploma accounting', 'ndip finance'], jobTitles: ['Assistant Accountant', 'State Accountant', 'Finance Officer', 'Internal Auditor', 'Accounts Payable Officer'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '90531', title: 'National Diploma: Information Technology (Software Development / Networking)', qualificationType: 'National Diploma', nqfLevel: 6, subFramework: 'HEQSF', fieldOfLearning: 'Information and Communication Technology', ofoCodes: ['251201'], aliases: ['ndip it', 'diploma it', 'ndip software development'], jobTitles: ['Software Developer', 'IT Technician', 'Network Administrator', 'Systems Administrator', 'Web Developer'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '90541', title: 'National Diploma: Civil Engineering', qualificationType: 'National Diploma', nqfLevel: 6, subFramework: 'HEQSF', fieldOfLearning: 'Manufacturing, Engineering and Technology', ofoCodes: ['214201'], aliases: ['ndip civil engineering', 'diploma civil engineering'], jobTitles: ['Civil Engineering Technician', 'Site Agent', 'Works Inspector', 'Civil Technologist'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '90542', title: 'National Diploma: Electrical Engineering', qualificationType: 'National Diploma', nqfLevel: 6, subFramework: 'HEQSF', fieldOfLearning: 'Manufacturing, Engineering and Technology', ofoCodes: ['215101'], aliases: ['ndip electrical engineering', 'diploma electrical engineering'], jobTitles: ['Electrical Engineering Technician', 'Control Systems Technician', 'Electrical Foreman'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '90543', title: 'National Diploma: Mechanical Engineering', qualificationType: 'National Diploma', nqfLevel: 6, subFramework: 'HEQSF', fieldOfLearning: 'Manufacturing, Engineering and Technology', ofoCodes: ['214401'], aliases: ['ndip mechanical engineering', 'diploma mechanical engineering'], jobTitles: ['Mechanical Engineering Technician', 'Plant Technician', 'Maintenance Planner'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '101600', title: 'Diploma in Supply Chain Management / Logistics', qualificationType: 'National Diploma', nqfLevel: 6, subFramework: 'HEQSF', fieldOfLearning: 'Business, Commerce and Management Studies', ofoCodes: ['132401'], aliases: ['supply chain', 'logistics', 'procurement diploma'], jobTitles: ['Supply Chain Officer', 'Procurement Officer', 'Buyer', 'Logistics Coordinator', 'Fleet Officer'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '72887', title: 'Bachelor of Commerce (BCom) in Accounting / Financial Management', qualificationType: 'Bachelor\'s Degree', nqfLevel: 7, subFramework: 'HEQSF', fieldOfLearning: 'Business, Commerce and Management Studies', ofoCodes: ['241101'], aliases: ['bcom accounting', 'bcom finance', 'bcom'], jobTitles: ['Accountant', 'Financial Analyst', 'Finance Manager', 'Management Accountant', 'Financial Controller'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '72889', title: 'Bachelor of Commerce (BCom) in Human Resource Management / Industrial Psychology', qualificationType: 'Bachelor\'s Degree', nqfLevel: 7, subFramework: 'HEQSF', fieldOfLearning: 'Business, Commerce and Management Studies', ofoCodes: ['242303'], aliases: ['bcom hr', 'bcom industrial psychology', 'industrial psychology', 'iop'], jobTitles: ['HR Manager', 'HR Business Partner', 'Industrial Psychologist', 'Talent Acquisition Specialist', 'Deputy Director HRM'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '73210', title: 'Bachelor of Science (BSc) in Computer Science / Information Systems', qualificationType: 'Bachelor\'s Degree', nqfLevel: 7, subFramework: 'HEQSF', fieldOfLearning: 'Information and Communication Technology', ofoCodes: ['251201'], aliases: ['bsc computer science', 'bsc it', 'bachelor of science computer science'], jobTitles: ['Software Engineer', 'Data Scientist', 'Solutions Architect', 'Systems Analyst', 'Cybersecurity Analyst', 'IT Manager'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '73255', title: 'Bachelor of Technology (BTech) in Engineering / Management', qualificationType: 'Bachelor of Technology', nqfLevel: 7, subFramework: 'HEQSF', fieldOfLearning: 'Manufacturing, Engineering and Technology', aliases: ['btech', 'b.tech'], jobTitles: ['Engineering Technologist', 'Project Engineer', 'Operations Manager', 'Quality Manager'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '73411', title: 'Bachelor of Administration (BAdmin) / Public Administration', qualificationType: 'Bachelor\'s Degree', nqfLevel: 7, subFramework: 'HEQSF', fieldOfLearning: 'Business, Commerce and Management Studies', ofoCodes: ['242202'], aliases: ['badmin', 'b.admin', 'bachelor of public administration'], jobTitles: ['Assistant Director', 'Deputy Director', 'Operations Manager', 'Director Corporate Services', 'Hospital CEO'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '73501', title: 'Bachelor of Laws (LLB)', qualificationType: 'Bachelor\'s Degree', nqfLevel: 8, subFramework: 'HEQSF', fieldOfLearning: 'Law, Military Science and Security', ofoCodes: ['261101'], aliases: ['llb', 'bachelor of laws'], jobTitles: ['Attorney', 'Advocate', 'Legal Advisor', 'Legal Counsel', 'Compliance Officer', 'State Law Advisor'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '73602', title: 'Bachelor of Engineering (BEng / BSc Eng)', qualificationType: 'Bachelor\'s Degree', nqfLevel: 8, subFramework: 'HEQSF', fieldOfLearning: 'Manufacturing, Engineering and Technology', ofoCodes: ['214101'], aliases: ['beng', 'bsc eng', 'ecsa'], jobTitles: ['Civil Engineer', 'Electrical Engineer', 'Mechanical Engineer', 'Chief Engineer', 'Engineering Manager', 'Production Engineer'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '73701', title: 'Bachelor of Education (BEd)', qualificationType: 'Bachelor\'s Degree', nqfLevel: 7, subFramework: 'HEQSF', fieldOfLearning: 'Education, Training and Development', ofoCodes: ['234101'], aliases: ['bed', 'b.ed', 'sace'], jobTitles: ['Teacher', 'Educator', 'Head of Department Education', 'Deputy Principal', 'School Principal', 'Subject Advisor'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '93711', title: 'Postgraduate Certificate in Education (PGCE)', qualificationType: 'Postgraduate Diploma', nqfLevel: 7, subFramework: 'HEQSF', fieldOfLearning: 'Education, Training and Development', ofoCodes: ['233001'], aliases: ['pgce', 'sace'], jobTitles: ['High School Teacher', 'FET Educator', 'Lecturer'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '96722', title: 'Bachelor of Commerce Honours (BCom Hons)', qualificationType: 'Honours Degree', nqfLevel: 8, subFramework: 'HEQSF', fieldOfLearning: 'Business, Commerce and Management Studies', aliases: ['bcom hons', 'honours commerce', 'honours'], jobTitles: ['Senior Accountant', 'Finance Manager', 'Audit Manager', 'Economist', 'Risk Manager'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '96725', title: 'Postgraduate Diploma in Business Administration / Management (PGDip)', qualificationType: 'Postgraduate Diploma', nqfLevel: 8, subFramework: 'HEQSF', fieldOfLearning: 'Business, Commerce and Management Studies', aliases: ['pgdip', 'postgraduate diploma'], jobTitles: ['Senior Manager', 'General Manager', 'Director', 'Head of Department', 'Facility Manager'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '96810', title: 'Master of Business Administration (MBA) / Master\'s Degree', qualificationType: 'Master\'s Degree', nqfLevel: 9, subFramework: 'HEQSF', fieldOfLearning: 'Business, Commerce and Management Studies', aliases: ['mba', 'masters', 'master degree'], jobTitles: ['Chief Executive Officer', 'CEO', 'Managing Director', 'Chief Operating Officer', 'Chief Financial Officer', 'Chief Director', 'Executive Director', 'Municipal Manager'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '96910', title: 'Doctor of Philosophy (PhD / Doctoral Degree)', qualificationType: 'Doctoral Degree', nqfLevel: 10, subFramework: 'HEQSF', fieldOfLearning: 'General and Multidisciplinary', aliases: ['phd', 'doctorate', 'doctoral degree'], jobTitles: ['Chief Research Scientist', 'Professor', 'Dean', 'Vice Chancellor', 'Principal Researcher'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '74101', title: 'Bachelor of Pharmacy (BPharm)', qualificationType: 'Bachelor\'s Degree', nqfLevel: 8, subFramework: 'HEQSF', fieldOfLearning: 'Health Sciences and Social Services', ofoCodes: ['226201'], aliases: ['bpharm', 'pharmacist', 'sapc'], jobTitles: ['Pharmacist', 'Responsible Pharmacist', 'Clinical Pharmacist', 'Pharmacy Manager'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '74151', title: 'Bachelor of Social Work (BSW)', qualificationType: 'Bachelor\'s Degree', nqfLevel: 8, subFramework: 'HEQSF', fieldOfLearning: 'Health Sciences and Social Services', ofoCodes: ['263501'], aliases: ['bsw', 'social worker', 'sacssp'], jobTitles: ['Social Worker', 'Social Work Supervisor', 'Social Work Manager'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '50334', title: 'National Certificate: Generic Management (NQF 5)', qualificationType: 'National Certificate', nqfLevel: 5, subFramework: 'OQSF', fieldOfLearning: 'Business, Commerce and Management Studies', aliases: ['generic management', 'management certificate'], jobTitles: ['Team Leader', 'Shift Supervisor', 'Branch Supervisor', 'Store Manager'], sourceUrl: 'https://www.qcto.org.za/' },
  { saqaId: '50332', title: 'National Certificate: Occupationally Directed Education, Training and Development Practices (ODETDP / SDF)', qualificationType: 'National Certificate', nqfLevel: 5, subFramework: 'OQSF', fieldOfLearning: 'Education, Training and Development', aliases: ['odetdp', 'sdf', 'assessor', 'moderator', 'facilitator'], jobTitles: ['Skills Development Facilitator', 'Training Facilitator', 'Assessor', 'Moderator', 'Learning and Development Officer'], sourceUrl: 'https://www.qcto.org.za/' },
  { saqaId: '88101', title: 'Chartered Accountant South Africa (CA(SA) / SAICA Designation)', qualificationType: 'Professional Designation', nqfLevel: 8, subFramework: 'HEQSF', fieldOfLearning: 'Business, Commerce and Management Studies', ofoCodes: ['241101'], aliases: ['ca(sa)', 'ca sa', 'saica', 'chartered accountant'], jobTitles: ['Chartered Accountant', 'Chief Financial Officer', 'CFO', 'Financial Director', 'Audit Partner', 'Group Financial Controller'], sourceUrl: 'https://www.saica.co.za/' },
  { saqaId: '88102', title: 'Professional Engineer (Pr Eng / ECSA)', qualificationType: 'Professional Designation', nqfLevel: 8, subFramework: 'HEQSF', fieldOfLearning: 'Manufacturing, Engineering and Technology', ofoCodes: ['214101'], aliases: ['pr eng', 'ecsa', 'professional engineer'], jobTitles: ['Professional Engineer', 'Chief Engineer', 'Director Engineering Services', 'Principal Engineer'], sourceUrl: 'https://www.ecsa.co.za/' },
  { saqaId: '88103', title: 'Professional Quantity Surveyor (SACQSP Designation)', qualificationType: 'Professional Designation', nqfLevel: 8, subFramework: 'HEQSF', fieldOfLearning: 'Manufacturing, Engineering and Technology', aliases: ['sacqsp', 'quantity surveyor'], jobTitles: ['Quantity Surveyor', 'Senior Quantity Surveyor', 'Chief Quantity Surveyor'], sourceUrl: 'https://www.sacqsp.org.za/' },
  { saqaId: '88104', title: 'Professional Construction Project Manager (SACPCMP Designation)', qualificationType: 'Professional Designation', nqfLevel: 8, subFramework: 'HEQSF', fieldOfLearning: 'Manufacturing, Engineering and Technology', aliases: ['sacpcmp', 'construction project manager'], jobTitles: ['Construction Project Manager', 'Chief Construction Project Manager', 'Programme Manager Infrastructure'], sourceUrl: 'https://www.sacpcmp.org.za/' },
  { saqaId: '88105', title: 'Professional Natural Scientist (SACNASP Designation)', qualificationType: 'Professional Designation', nqfLevel: 8, subFramework: 'HEQSF', fieldOfLearning: 'Physical, Mathematical, Computer and Life Sciences', aliases: ['sacnasp', 'natural scientist'], jobTitles: ['Production Scientist', 'Environmental Scientist', 'Geologist', 'Chief Scientist'], sourceUrl: 'https://www.sacnasp.org.za/' },
  { saqaId: '72895', title: 'Bachelor of Accounting Science (BCompt)', qualificationType: 'Bachelor\'s Degree', nqfLevel: 7, subFramework: 'HEQSF', fieldOfLearning: 'Business, Commerce and Management Studies', ofoCodes: ['241101'], aliases: ['bcompt', 'b.compt', 'accounting science'], jobTitles: ['Accountant', 'Internal Auditor', 'Tax Practitioner', 'State Accountant'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '96820', title: 'Master of Public Administration (MPA)', qualificationType: 'Master\'s Degree', nqfLevel: 9, subFramework: 'HEQSF', fieldOfLearning: 'Business, Commerce and Management Studies', ofoCodes: ['242202'], aliases: ['mpa', 'master of public administration'], jobTitles: ['Director-General', 'Deputy Director-General', 'Head of Department', 'Chief Director', 'Director Public Administration'], sourceUrl: 'https://regqs.saqa.org.za/' },
  { saqaId: '90515', title: 'National Diploma in Policing (SASSETA)', qualificationType: 'National Diploma', nqfLevel: 6, subFramework: 'OQSF', fieldOfLearning: 'Law, Military Science and Security', ofoCodes: ['335501'], aliases: ['ndip policing', 'policing diploma', 'sasseta'], jobTitles: ['Police Officer', 'Traffic Officer', 'Law Enforcement Officer', 'Security Manager', 'Investigator'], sourceUrl: 'https://www.sasseta.org.za/' },
  { saqaId: '90518', title: 'National Diploma in Local Government Finance (LGSETA)', qualificationType: 'National Diploma', nqfLevel: 6, subFramework: 'OQSF', fieldOfLearning: 'Business, Commerce and Management Studies', ofoCodes: ['241101'], aliases: ['ndip local government finance', 'lgseta finance'], jobTitles: ['Municipal Finance Officer', 'Budget and Treasury Officer', 'Revenue Officer'], sourceUrl: 'https://www.lgseta.co.za/' },
];

function isPrivateOrBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().trim();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return true;
  if (net.isIP(host)) {
    if (
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('169.254.') ||
      host.startsWith('192.168.') ||
      host.startsWith('fc') ||
      host.startsWith('fd')
    ) {
      return true;
    }
    const octets = host.split('.').map(Number);
    if (octets.length === 4 && octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) {
      return true;
    }
  }
  return false;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithRetry(
  rawUrl: string,
  maxRetries = 3,
  timeoutMs = 15000
): Promise<{ status: number; contentType: string; body: string; finalUrl: string }> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported protocol for ${rawUrl}`);
  }
  if (isPrivateOrBlockedHost(parsed.hostname)) {
    throw new Error(`Blocked non-public host: ${parsed.hostname}`);
  }

  let lastErr: Error | null = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(rawUrl, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent': 'SpanaSAQAReferenceSync/1.0 (+https://spana.co.za)',
          Accept: 'application/json,text/html,application/xhtml+xml,text/csv;q=0.9,*/*;q=0.8',
        },
      });
      clearTimeout(timer);
      if (res.status === 429 || res.status >= 500) {
        throw new Error(`HTTP ${res.status} from ${rawUrl}`);
      }
      const body = await res.text();
      return {
        status: res.status,
        contentType: res.headers.get('content-type') || '',
        body,
        finalUrl: res.url || rawUrl,
      };
    } catch (err) {
      clearTimeout(timer);
      lastErr = err as Error;
      if (attempt < maxRetries) {
        const backoff = Math.min(8000, 600 * Math.pow(2, attempt)) + Math.floor(Math.random() * 250);
        await sleep(backoff);
      }
    }
  }
  throw lastErr || new Error(`Failed fetching ${rawUrl}`);
}

/**
 * Parses HTML tables, lists, JSON payloads, or CSV feeds returned by SAQA RegQS/AllQS,
 * QCTO, DHET, or institution qualification directories into raw qualification items + pagination links.
 */
export function parseQualificationRecordsFromResponse(
  body: string,
  contentType: string,
  sourceUrl: string
): { records: RawScrapedQualificationInput[]; nextLinks: string[] } {
  const records: RawScrapedQualificationInput[] = [];
  const nextLinks: string[] = [];
  const seenKeys = new Set<string>();

  const pushUnique = (rec: RawScrapedQualificationInput) => {
    const title = String(rec.title || '').replace(/\s+/g, ' ').trim();
    if (title.length < 4 || title.length > 260) return;
    if (/^(home|login|search|contact|about|menu|privacy|terms|next|previous|page \d+)$/i.test(title)) return;
    const key = `${String(rec.saqaId || '')}|${normalizeQualificationTitle(title)}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    records.push({ ...rec, title, sourceUrl });
  };

  // 1. JSON API payload support
  if (contentType.includes('application/json') || body.trim().startsWith('[') || body.trim().startsWith('{')) {
    try {
      const json = JSON.parse(body);
      const arr = Array.isArray(json)
        ? json
        : Array.isArray(json?.data)
        ? json.data
        : Array.isArray(json?.records)
        ? json.records
        : Array.isArray(json?.qualifications)
        ? json.qualifications
        : [];
      for (const item of arr) {
        if (!item || typeof item !== 'object') continue;
        const title = item.title || item.qualificationTitle || item.name || item.QUALIFICATION_TITLE || '';
        if (!title) continue;
        pushUnique({
          saqaId: item.saqaId || item.SAQA_ID || item.id || item.qualId || null,
          title: String(title),
          qualificationType: item.qualificationType || item.type || undefined,
          nqfLevel: item.nqfLevel || item.NQF_LEVEL || item.nqf || null,
          subFramework: item.subFramework || item.SUBFRAMEWORK || undefined,
          fieldOfLearning: item.fieldOfLearning || item.field || undefined,
          ofoCodes: Array.isArray(item.ofoCodes) ? item.ofoCodes.map(String) : undefined,
          aliases: Array.isArray(item.aliases) ? item.aliases.map(String) : undefined,
          sourceUrl,
        });
      }
      if (typeof json?.nextPageUrl === 'string') nextLinks.push(json.nextPageUrl);
      if (records.length > 0) return { records, nextLinks };
    } catch {
      // fall through to HTML parser
    }
  }

  // 2. HTML DOM parsing (Cheerio)
  const $ = cheerio.load(body);

  // Extract structured table rows (typical SAQA / QCTO search result tables)
  $('table tr').each((_, tr) => {
    const tdCount = $(tr).find('td').length;
    const thCount = $(tr).find('th').length;
    if (tdCount === 0 && thCount > 0) return;
    const cells = $(tr)
      .find('td, th')
      .map((__, td) => $(td).text().replace(/\s+/g, ' ').trim())
      .get()
      .filter(Boolean);
    if (cells.length < 2) return;
    const hasHeaderLabelOnly = cells.every((c) =>
      /^(saqa\s*id|id|qualification\s*title|title|qualification|nqf\s*level|nqf|status|sub[- ]?framework|field)$/i.test(c)
    );
    if (hasHeaderLabelOnly) return;

    const idCell = cells.find((c) => /^\d{4,7}$/.test(c));
    const nqfCell = cells.find((c) => /^(?:nqf\s*(?:level)?\s*)?(10|[1-9])$/i.test(c));
    const titleCell = cells.find(
      (c) =>
        c.length >= 6 &&
        c !== idCell &&
        c !== nqfCell &&
        !/^(registered|active|expired|heqsf|oqsf|gfetqsf)$/i.test(c)
    );
    if (!titleCell) return;

    const nqfNum = nqfCell ? Number(nqfCell.replace(/[^\d]/g, '')) : null;
    pushUnique({
      saqaId: idCell || null,
      title: titleCell,
      nqfLevel: nqfNum,
      sourceUrl,
    });
  });

  // Extract qualification links / list items mentioning SAQA IDs or NQF levels
  $('a, li, p').each((_, el) => {
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    if (text.length < 8 || text.length > 260) return;
    const saqaMatch = text.match(/\bSAQA\s*(?:ID|No\.?|#)?\s*[:\-]?\s*(\d{4,7})\b/i);
    const qualPattern = /\b(National Senior Certificate|Higher Certificate|Advanced Certificate|National Diploma|Advanced Diploma|Bachelor|Honours|Postgraduate Diploma|Master|Doctor|PhD|Occupational Certificate|National N Diploma|N[1-6]|NCV)\b/i;
    if (!saqaMatch && !qualPattern.test(text)) return;
    const nqfMatch = text.match(/\bNQF\s*(?:Level|Lvl)?\s*[:\-]?\s*(10|[1-9])\b/i);
    pushUnique({
      saqaId: saqaMatch ? saqaMatch[1] : null,
      title: text,
      nqfLevel: nqfMatch ? Number(nqfMatch[1]) : null,
      sourceUrl,
    });
  });

  // Discover next-page pagination URLs on the same origin
  try {
    const base = new URL(sourceUrl);
    $('a[href]').each((_, a) => {
      const href = $(a).attr('href');
      const label = $(a).text().trim().toLowerCase();
      if (!href) return;
      if (
        /next|more|page=|pg=|offset=|start=/i.test(href) ||
        label === 'next' ||
        label === 'next >' ||
        label === '›' ||
        label === '»'
      ) {
        try {
          const resolved = new URL(href, base.toString());
          if (resolved.hostname === base.hostname && (resolved.protocol === 'https:' || resolved.protocol === 'http:')) {
            nextLinks.push(resolved.toString());
          }
        } catch {
          // ignore malformed href
        }
      }
    });
  } catch {
    // ignore base URL parse errors
  }

  return {
    records,
    nextLinks: Array.from(new Set(nextLinks)).slice(0, 10),
  };
}

/**
 * Resolves existing records in bounded batches of 500 to perform idempotent content-hash diffing.
 */
async function lookupExistingQualificationHashes(
  ids: string[]
): Promise<Map<string, { contentHash?: string; status?: string }>> {
  const out = new Map<string, { contentHash?: string; status?: string }>();
  if (ids.length === 0) return out;
  const db = getAdminFirestore();

  if (db) {
    for (let i = 0; i < ids.length; i += 250) {
      const slice = ids.slice(i, i + 250);
      const refs = slice.map((id) => db.collection('qualifications_reference').doc(id));
      const snaps = await db.getAll(...refs);
      for (const snap of snaps) {
        if (snap.exists) {
          const data = snap.data() || {};
          out.set(snap.id, {
            contentHash: typeof data.contentHash === 'string' ? data.contentHash : undefined,
            status: typeof data.status === 'string' ? data.status : undefined,
          });
        }
      }
    }
    return out;
  }

  for (const id of ids) {
    const existing = await getDocById<QualificationReferenceRecord>('qualifications_reference', id);
    if (existing) {
      out.set(id, { contentHash: existing.contentHash, status: existing.status });
    }
  }
  return out;
}

/**
 * Runs the background South African SAQA / NQF qualification reference scraper & normalizer:
 * - Scrapes source URLs in throttled, paginated batches with retry/backoff
 * - Merges canonical SAQA/NQF baseline records
 * - Upserts changes idempotently in batches of 500
 * - Marks deprecated/unseen records as `status: 'inactive'` instead of deleting
 * - Logs structured run telemetry to `qualification_scrape_runs`
 */
export async function runQualificationReferenceScrape(
  options: ScrapeQualificationRunOptions = {}
): Promise<QualificationScrapeRun> {
  const startedAt = new Date().toISOString();
  const runId = `qrun-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const sourceUrls = Array.from(
    new Set(
      (options.sourceUrls && options.sourceUrls.length > 0
        ? options.sourceUrls
        : DEFAULT_SA_QUALIFICATION_SOURCE_URLS
      )
        .map((u) => String(u || '').trim())
        .filter((u) => /^https?:\/\//i.test(u))
    )
  ).slice(0, 50);

  const maxPagesPerSource = Math.max(1, Math.min(200, options.maxPagesPerSource ?? 10));
  const requestDelayMs = Math.max(0, Math.min(3000, options.requestDelayMs ?? 350));
  const batchSize = Math.max(1, Math.min(500, options.batchSize ?? 500));

  const runLog: QualificationScrapeRun = {
    runId,
    startedAt,
    completedAt: null,
    sourceLinksProcessed: 0,
    sourceUrls,
    recordsAdded: 0,
    recordsUpdated: 0,
    recordsDeactivated: 0,
    errors: [],
    status: 'running',
    triggeredBy: options.triggeredBy || 'admin',
    updatedAt: startedAt,
  };

  await setDocRecord('qualification_scrape_runs', runId, runLog);

  const collectedRaw: RawScrapedQualificationInput[] = [
    ...CANONICAL_SA_QUALIFICATION_BASELINE,
    ...(options.extraRecords || []),
  ];

  let anyRemoteSuccess = false;
  if (!options.skipRemoteFetch) {
    for (const seedUrl of sourceUrls) {
      const visited = new Set<string>();
      const queue: string[] = [seedUrl];
      let pagesForSource = 0;

      while (queue.length > 0 && pagesForSource < maxPagesPerSource) {
        const currentUrl = queue.shift()!;
        if (visited.has(currentUrl)) continue;
        visited.add(currentUrl);
        pagesForSource++;
        runLog.sourceLinksProcessed++;

        try {
          const resp = await fetchWithRetry(currentUrl, 2, 12000);
          anyRemoteSuccess = true;
          const { records, nextLinks } = parseQualificationRecordsFromResponse(
            resp.body,
            resp.contentType,
            resp.finalUrl
          );
          for (const rec of records) collectedRaw.push(rec);
          for (const next of nextLinks) {
            if (!visited.has(next) && queue.length < maxPagesPerSource * 2) {
              queue.push(next);
            }
          }
        } catch (err) {
          runLog.errors.push(`${currentUrl}: ${(err as Error).message}`.slice(0, 300));
        }

        if (queue.length > 0 && requestDelayMs > 0) {
          await sleep(requestDelayMs + Math.floor(Math.random() * 120));
        }
      }
    }
  } else {
    runLog.sourceLinksProcessed = sourceUrls.length;
  }

  try {
    const dedupedById = new Map<string, QualificationReferenceRecord>();
    for (const raw of collectedRaw) {
      if (!raw.title || raw.title.trim().length < 2) continue;
      const normalized = buildCanonicalQualificationRecord(raw, startedAt);
      const prev = dedupedById.get(normalized.saqaId);
      if (!prev) {
        dedupedById.set(normalized.saqaId, normalized);
      } else {
        // Merge aliases and searchTokens idempotently
        const mergedAliases = Array.from(new Set([...prev.aliases, ...normalized.aliases])).slice(0, 60);
        const mergedTokens = Array.from(new Set([...prev.searchTokens, ...normalized.searchTokens])).slice(0, 60);
        const mergedOfo = Array.from(new Set([...prev.ofoCodes, ...normalized.ofoCodes])).slice(0, 30);
        dedupedById.set(normalized.saqaId, {
          ...prev,
          aliases: mergedAliases,
          searchTokens: mergedTokens,
          ofoCodes: mergedOfo,
        });
      }
    }

    const allIds = Array.from(dedupedById.keys());
    const existingMeta = await lookupExistingQualificationHashes(allIds);

    const toUpsert: Array<{ id: string; data: QualificationReferenceRecord }> = [];
    for (const record of dedupedById.values()) {
      const prev = existingMeta.get(record.saqaId);
      if (!prev) {
        runLog.recordsAdded++;
        toUpsert.push({ id: record.saqaId, data: record });
      } else if (prev.contentHash !== record.contentHash || prev.status !== 'active') {
        runLog.recordsUpdated++;
        toUpsert.push({ id: record.saqaId, data: record });
      }
    }

    if (toUpsert.length > 0) {
      await batchUpsertDocs('qualifications_reference', toUpsert, batchSize);
    }

    if (options.deactivateMissing !== false && (anyRemoteSuccess || options.skipRemoteFetch)) {
      const seenIds = new Set<string>(dedupedById.keys());
      runLog.recordsDeactivated = await deactivateStaleQualifications(seenIds, startedAt, batchSize);
    }

    runLog.completedAt = new Date().toISOString();
    runLog.updatedAt = runLog.completedAt;
    runLog.errors = runLog.errors.slice(0, 100);
    runLog.status = runLog.errors.length > 0 ? 'completed_with_errors' : 'completed';
    await setDocRecord('qualification_scrape_runs', runId, runLog);
    return runLog;
  } catch (err) {
    runLog.completedAt = new Date().toISOString();
    runLog.updatedAt = runLog.completedAt;
    runLog.errors.push(`Fatal sync error: ${(err as Error).message}`.slice(0, 300));
    runLog.errors = runLog.errors.slice(0, 100);
    runLog.status = 'failed';
    await setDocRecord('qualification_scrape_runs', runId, runLog);
    return runLog;
  }
}

/**
 * Ensures baseline SAQA/NQF records are seeded once when `qualifications_reference` is empty
 * without triggering slow external scraping during live requests.
 */
let baselineChecked = false;
export async function ensureQualificationReferenceSeeded(): Promise<void> {
  if (baselineChecked) return;
  baselineChecked = true;
  try {
    const stats = await getQualificationsReferenceStats();
    if (stats.activeCount === 0) {
      await runQualificationReferenceScrape({
        triggeredBy: 'auto_baseline_seed',
        skipRemoteFetch: true,
        deactivateMissing: false,
      });
    }
  } catch (err) {
    console.warn('[QualRef] Baseline seed check skipped:', (err as Error).message);
  }
}

export async function getRecentQualificationScrapeRuns(maxLimit = 15): Promise<QualificationScrapeRun[]> {
  return listQualificationScrapeRuns<QualificationScrapeRun>(maxLimit);
}
