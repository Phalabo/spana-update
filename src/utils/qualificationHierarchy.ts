import type {
  CandidatePrerequisiteTierStatus,
  CandidateStructuredSections,
  DeducedCandidateProfile,
  EducationItem,
  ResumeData,
} from '../types/resume';
import type {
  ApplyFourSectionScoreBreakdown,
  JobVacancy,
  NormalizedCandidateQualification,
  PrerequisiteQualificationTier,
  QualificationTierKey,
  VacancyQualificationRequirements,
  VacancyStructuredSections,
} from '../types/vacancy';

export type { VacancyStructuredSections };

export interface TierMetadata {
  key: QualificationTierKey;
  label: string;
  order: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  nqfLabel: string;
}

export const QUALIFICATION_TIERS: TierMetadata[] = [
  { key: 'high_school', label: 'High School / Equivalent', order: 1, nqfLabel: 'NQF Level 4 (Matric / N3 / NCV 4)' },
  { key: 'tertiary', label: 'Tertiary / Equivalent', order: 2, nqfLabel: 'NQF Level 5 (Higher Cert / N4 / NCV 4 / QCTO)' },
  { key: 'diploma', label: 'Diploma / Equivalent', order: 3, nqfLabel: 'NQF Level 6 (National Diploma / N5–N6 / R425 / Red Seal)' },
  { key: 'degree', label: 'Degree / Equivalent', order: 4, nqfLabel: 'NQF Level 7 (Bachelor / BTech / Adv Dip / LLB)' },
  { key: 'postgraduate', label: 'Postgraduate / Equivalent', order: 5, nqfLabel: 'NQF Level 8 (PGDip / PGCE / Postgrad Cert)' },
  { key: 'honours', label: 'Honours / Equivalent', order: 6, nqfLabel: 'NQF Level 8 (Honours / CTA / CA(SA))' },
  { key: 'masters', label: 'Masters / Equivalent', order: 7, nqfLabel: "NQF Level 9 (Master's / MBA / MSc / MCom)" },
  { key: 'doctorate', label: 'Doctorate / Equivalent', order: 8, nqfLabel: 'NQF Level 10 (PhD / Doctorate)' },
];

export const TIER_ORDER_MAP: Record<QualificationTierKey, 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8> = {
  high_school: 1,
  tertiary: 2,
  diploma: 3,
  degree: 4,
  postgraduate: 5,
  honours: 6,
  masters: 7,
  doctorate: 8,
};

const INCOMPLETE_EDU_RE =
  /\b(currently\s*enrolled|in[\s-]?progress|incomplete|unfinished|pending(?:\s+completion)?|present|ongoing|current|expected|anticipated|studying|pursuing|attending|tbc|tbd|not\s*completed|not\s*yet\s*completed)\b/i;

function isEduRecordIncomplete(edu?: Partial<EducationItem> | null): boolean {
  if (!edu) return true;
  const statusStr = String(edu.enrollmentStatus || '').trim().toLowerCase();
  if (statusStr && statusStr !== 'completed') {
    if (/enrolled|incomplete|in[\s_-]?progress|studying|pursuing|pending|unfinished|ongoing|current/.test(statusStr)) {
      return true;
    }
  }
  const gradStr = String(edu.graduationDate || '').trim();
  if (gradStr) {
    if (INCOMPLETE_EDU_RE.test(gradStr)) return true;
    const years = Array.from(gradStr.matchAll(/\b((?:19|20)\d{2})\b/g))
      .map((m) => parseInt(m[1], 10))
      .filter((y) => Number.isFinite(y));
    const currentYear = new Date().getFullYear();
    if (years.length > 0 && Math.max(...years) > currentYear) return true;
  }
  const fields = `${edu.qualificationLevel || ''} ${edu.degree || ''} ${edu.course || ''} ${edu.highestLevelObtained || ''} ${edu.honors || ''}`;
  return /\b(currently\s*enrolled|in[\s-]?progress|incomplete|unfinished|not\s*completed|pending\s*completion|currently\s*studying|currently\s*pursuing)\b/i.test(fields);
}

/**
 * Comprehensive South African & International Discipline Equivalency Families
 * Ensures e.g. Industrial Psychology === Human Resources, Public Admin <=> Office Admin, etc.
 */
export interface DisciplineFamilyRule {
  family: string;
  label: string;
  pattern: RegExp;
  equivalentsLabel: string[];
}

export const DISCIPLINE_FAMILIES: DisciplineFamilyRule[] = [
  {
    family: 'human_resources',
    label: 'Human Resources / Industrial Psychology',
    pattern: /\b(human\s+resources|\bhr\b|industrial\s+psycholog\w*|organi[sz]ational\s+psycholog\w*|labour\s+relations|industrial\s+relations|employee\s+relations|people\s+(?:management|operations)|personnel\s+management|talent\s+(?:acquisition|management)|b\.?\s*admin\s*(?:hr|human)|human\s+capital)\b/i,
    equivalentsLabel: [
      'Human Resources Management',
      'Industrial & Organisational Psychology',
      'Labour / Employee Relations',
      'People Management / BAdmin',
    ],
  },
  {
    family: 'finance_accounting',
    label: 'Accounting / Finance / Auditing',
    pattern: /\b(accounting|accountant\w*|financial\s+(?:management|accounting|reporting|control)|management\s+accounting|internal\s+audit\w*|external\s+audit\w*|auditing|auditor|taxation|tax\s+law|bookkeep\w*|b\.?\s*com\s*(?:acc|fin|econom|tax|audit)|commerce|chartered\s+accountant|ca\s*\(\s*sa\s*\)|cta\b|saica|saipa|cima|acca|icb|banking|treasury|payroll|fiscal|pastel|sage)\b/i,
    equivalentsLabel: [
      'Financial Accounting / BCom Accounting',
      'Financial Management / Management Accounting',
      'Internal / External Auditing / Taxation',
      'CA(SA) / SAICA / SAIPA / CIMA / ACCA / ICB',
    ],
  },
  {
    family: 'public_office_admin',
    label: 'Public / Office / Business Administration',
    pattern: /\b(public\s+admin\w*|public\s+management|municipal\s+admin\w*|office\s+admin\w*|office\s+management|business\s+admin\w*|business\s+management|management\s+assistant|b\.?\s*admin\b|\bmba\b|master\s+of\s+business\s+administration|secretarial|executive\s+assistant|personal\s+assistant|records?\s+management|registry|(?<!nursing\s+|health\s+|hospital\s+)administration|clerical|administrative\s+(?:studies|management))\b/i,
    equivalentsLabel: [
      'Public Administration / Public Management / BAdmin',
      'Business Administration / Business Management / MBA',
      'Office Management & Technology / Management Assistant',
      'Records & Registry Administration',
    ],
  },
  {
    family: 'nursing',
    label: 'Nursing Science (SANC)',
    pattern: /\b(nurs(?:e|es|ing)(?!\s+management)|\bmidwif\w*|\bsanc\b|south\s+african?\s+nursing\s+council|r\.?\s*425|government\s+notice\s*(?:r\.?\s*)?425|b\.?\s*cur\b|primary\s+health\s+care)\b/i,
    equivalentsLabel: [
      'Diploma / Degree in Nursing (SANC R425 / BCur)',
      'General / Psychiatric / Community Nursing & Midwifery',
    ],
  },
  {
    family: 'nursing_management',
    label: 'Nursing Management / Health Service Management',
    pattern: /\b(nursing\s+management|health\s+services?(?:\s+management)?|nursing\s+administration|health\s+care\s+management)\b/i,
    equivalentsLabel: [
      'Diploma / Degree in Nursing Management',
      'Health Service Management / Health Care Administration',
    ],
  },
  {
    family: 'dentistry',
    label: 'Dentistry / Dental & Oral Health (HPCSA)',
    pattern: /\b(dentist\w*|dental\s+surg\w*|dental\s+science|dental\s+therap\w*|oral\s+hygien\w*|oral\s+health|\bbds\b|\bbchd\b|\bbdt\b|\bboh\b|orthodont\w*|maxillofacial|periodont\w*|prosthodont\w*)\b/i,
    equivalentsLabel: [
      'Bachelor of Dental Surgery (BDS / BChD)',
      'Bachelor of Dental Therapy / Oral Health (BDT / BOH)',
      'HPCSA Registered Dental Practitioner',
    ],
  },
  {
    family: 'medicine_clinical',
    label: 'Medicine / Clinical Science (HPCSA)',
    pattern: /\b(mbchb|mmed|medicine|medical\s+(?:officer|practitioner|specialist|doctor)|clinical\s+associate|bcmp|surgeon|paediatric\w*|psychiat\w*|obstetric\w*|anaesthet\w*|internal\s+medicine|registrar)\b/i,
    equivalentsLabel: ['MBChB / MMed Medical Degree', 'BCMP Clinical Associate / HPCSA Medical Practitioner'],
  },
  {
    family: 'pharmacy',
    label: 'Pharmacy (SAPC)',
    pattern: /\b(bpharm|pharma\w*|sapc|south\s+african?\s+pharmacy\s+council|dispensary)\b/i,
    equivalentsLabel: ['Bachelor of Pharmacy (BPharm)', 'SAPC Registered Pharmacist'],
  },
  {
    family: 'allied_health',
    label: 'Allied Health Professions (HPCSA)',
    pattern: /\b(physiotherap\w*|bphysio|occupational\s+therap\w*|radiograph\w*|speech\s+therap\w*|audiolog\w*|optometr\w*|boptom|podiatr\w*|dietiti\w*|dietetic\w*|paramedic|emergency\s+medical|biomedical|sonograph\w*|hpcsa)\b/i,
    equivalentsLabel: ['Allied Health Degree/Diploma', 'HPCSA Registered Practitioner'],
  },
  {
    family: 'tech_it',
    label: 'Information Technology / Computer Science',
    pattern: /\b(computer\s+science|information\s+technology|\bit\b|\bict\b|information\s+systems|informatics|software\s+(?:engineering|development)|systems\s+development|network\s+engineering|cyber\s*security|data\s+science|computer\s+engineering|computing|multimedia)\b/i,
    equivalentsLabel: [
      'Computer Science / Software Engineering',
      'Information Technology / Informatics / Information Systems',
      'Data Science / Cybersecurity / Systems Development',
    ],
  },
  {
    family: 'electrical_engineering',
    label: 'Electrical / Electronic Engineering',
    pattern: /\b(electrical\s+engineering|electronic\s+engineering|mechatronic\w*|instrumentation|heavy\s+current|light\s+current|power\s+engineering|electrician|wireman|millwright)\b/i,
    equivalentsLabel: [
      'Electrical / Electronic Engineering (BEng/BSc/BTech/NDip)',
      'Mechatronics / Instrumentation / Red Seal Electrician',
    ],
  },
  {
    family: 'mechanical_engineering',
    label: 'Mechanical / Industrial Engineering & Artisan Trades',
    pattern: /\b(mechanical\s+engineering|industrial\s+engineering|millwright|fitter|turner|boilermaker|welder|diesel\s+mechanic|automotive\s+mechanic|plant\s+maintenance|artisan)\b/i,
    equivalentsLabel: [
      'Mechanical / Industrial Engineering',
      'Red Seal Artisan Trade Test / Mechatronics',
    ],
  },
  {
    family: 'civil_construction',
    label: 'Civil Engineering / Built Environment',
    pattern: /\b(civil\s+engineering|structural\s+engineering|quantity\s+surveying|construction\s+management|built\s+environment|building\s+science|town\s+planning|architecture)\b/i,
    equivalentsLabel: [
      'Civil / Structural Engineering',
      'Quantity Surveying / Construction Management / Built Environment',
    ],
  },
  {
    family: 'chemical_mining',
    label: 'Chemical / Metallurgical / Mining Engineering',
    pattern: /\b(chemical\s+engineering|metallurg\w*|mining\s+engineering|geology|mineral\s+processing|petrochemical|process\s+engineering|process\s+controller)\b/i,
    equivalentsLabel: [
      'Chemical / Process Engineering',
      'Metallurgy / Mining / Geology',
    ],
  },
  {
    family: 'logistics_supply_chain',
    label: 'Logistics / Supply Chain / Procurement',
    pattern: /\b(logistics|supply\s+chain|procurement|purchasing|inventory\s+management|warehouse\s+management|transport\s+management|operations\s+management|fleet\s+management|distribution)\b/i,
    equivalentsLabel: [
      'Logistics / Supply Chain Management',
      'Procurement / Purchasing / Operations Management',
    ],
  },
  {
    family: 'marketing_media',
    label: 'Marketing / Communications / Media',
    pattern: /\b(marketing|communications?|public\s+relations|\bpr\b|journalism|media\s+studies|advertising|brand\s+management|digital\s+marketing|copywriting|graphic\s+design)\b/i,
    equivalentsLabel: [
      'Marketing Management / Brand Management',
      'Corporate Communications / Public Relations / Media',
    ],
  },
  {
    family: 'law_legal',
    label: 'Law / Legal / Compliance (LPC)',
    pattern: /\b(\bllb\b|legal\s+studies|jurisprudence|paralegal|attorney|advocate|conveyanc\w*|corporate\s+governance|legal\s+compliance|regulatory\s+compliance|fais\s+compliance|criminology|b\.?\s*com\s*law|ba\s*law|law\s+degree)\b/i,
    equivalentsLabel: ['LLB / BCom Law / BA Law', 'Legal Studies / Corporate Compliance / Paralegal'],
  },
  {
    family: 'education_training',
    label: 'Education / Training & Development (SACE)',
    pattern: /\b(\bbed\b|pgce|education|teaching|pedagog\w*|early\s+childhood|\becd\b|skills\s+development|training\s+and\s+development|etd\s+practices|assessor|moderator|sace)\b/i,
    equivalentsLabel: ['BEd / PGCE / Teaching Diploma', 'Training & Development / ETD / SACE'],
  },
  {
    family: 'sheq_safety',
    label: 'Safety Management / OHS / Environmental Health',
    pattern: /\b(sheq|safety\s+management|occupational\s+health|environmental\s+health|environmental\s+management|\bohs\b|\bohsa\b|samtrac|comsoc|nebosh)\b/i,
    equivalentsLabel: ['Safety Management / SHEQ', 'Environmental Health / OHS / SAMTRAC'],
  },
  {
    family: 'science_agri',
    label: 'Natural / Environmental / Agricultural Sciences',
    pattern: /\b(chemistry|biochemist\w*|microbiolog\w*|biology|biotechnolog\w*|physics|environmental\s+science|food\s+science|agricult\w*|agronom\w*|animal\s+science|horticult\w*|laboratory)\b/i,
    equivalentsLabel: ['Natural / Biological / Chemical Sciences', 'Agricultural / Environmental Science'],
  },
  {
    family: 'hospitality_retail',
    label: 'Hospitality / Tourism / Retail Management',
    pattern: /\b(hospitality|tourism|culinary|hotel\s+management|food\s+and\s+beverage|retail\s+management|wholesale\s+and\s+retail|merchandising)\b/i,
    equivalentsLabel: ['Hospitality / Tourism Management', 'Retail Management / Customer Service'],
  },
  {
    family: 'social_community',
    label: 'Social Work / Psychology / Community Development',
    pattern: /\b(social\s+work|psychology|sociology|community\s+development|youth\s+development|counselling|behavioural\s+science)\b/i,
    equivalentsLabel: ['Social Work / Community Development', 'Psychology / Sociology / Behavioural Sciences'],
  },
];

/**
 * Directional compatibility: if vacancy seeks key discipline, which candidate discipline families are accepted equivalents/relevant.
 */
export const COMPATIBLE_DISCIPLINE_MAP: Record<string, string[]> = {
  human_resources: ['public_office_admin', 'social_community'],
  public_office_admin: ['finance_accounting', 'human_resources', 'logistics_supply_chain'],
  logistics_supply_chain: ['public_office_admin', 'finance_accounting', 'mechanical_engineering'],
  marketing_media: ['public_office_admin'],
  hospitality_retail: ['public_office_admin', 'marketing_media'],
  finance_accounting: [],
  sheq_safety: ['chemical_mining', 'mechanical_engineering', 'electrical_engineering', 'civil_construction', 'science_agri'],
  nursing: ['nursing'],
  nursing_management: [],
  dentistry: [],
  medicine_clinical: [],
  allied_health: [],
  social_community: ['human_resources'],
  education_training: [],
  tech_it: ['electrical_engineering'],
  electrical_engineering: ['mechanical_engineering', 'tech_it'],
  mechanical_engineering: ['electrical_engineering', 'chemical_mining'],
};

const GENERIC_QUALIFICATION_NOISE_RE =
  /^(?:national|senior|certificate|higher|advanced|diploma|ndip|n\.?dip|degree|bachelor|bachelors|bachelor's|honours|hons|postgrad|postgraduate|post|graduate|master|masters|master's|doctorate|doctoral|phd|grade|gr|matric|nsc|ncv|nated|report|191|abet|qcto|saqa|nqf|level|lvl|tier|tertiary|university|college|tvet|accredited|recognised|recognized|registered|completed|complete|full|minimum|entry|requirement|requirements|qualification|qualifications|equivalent|equivalents|relevant|related|appropriate|similar|suitable|applicable|field|fields|study|studies|discipline|disciplines|area|areas|year|years|yr|yrs|one|two|three|four|basic|general|occupational|programme|program|trade|test|skill|skills|must|have|hold|holder|possess|valid|proof|copy|copies|attached|in|of|the|and|or|for|with|to|a|an|on|at|by|from|as|any|into|such|etc|ie|eg|per|via|\d+)$/i;

export function extractSpecificQualificationTokens(text: string): string[] {
  return Array.from(
    new Set(
      String(text || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .map((w) => w.trim())
        .filter((w) => w.length >= 3 && !GENERIC_QUALIFICATION_NOISE_RE.test(w))
    )
  );
}

export function detectDisciplineFamilies(text: string): DisciplineFamilyRule[] {
  const s = String(text || '');
  if (!s.trim()) return [];
  return DISCIPLINE_FAMILIES.filter((rule) => rule.pattern.test(s));
}

const PROTECTED_COMPOUND_DISCIPLINES: Array<{ pattern: RegExp; replacement: string }> = [
  { pattern: /\b(Training)\s+and\s+(Development)\b/gi, replacement: '$1 __PROTECTED_AND__ $2' },
  { pattern: /\b(Research)\s+and\s+(Development)\b/gi, replacement: '$1 __PROTECTED_AND__ $2' },
  { pattern: /\b(Monitoring)\s+and\s+(Evaluation)\b/gi, replacement: '$1 __PROTECTED_AND__ $2' },
  { pattern: /\b(Health)\s+and\s+(Safety)\b/gi, replacement: '$1 __PROTECTED_AND__ $2' },
  { pattern: /\b(Safety)\s+and\s+(Health)\b/gi, replacement: '$1 __PROTECTED_AND__ $2' },
  { pattern: /\b(Fitter)\s+and\s+(Turner)\b/gi, replacement: '$1 __PROTECTED_AND__ $2' },
  { pattern: /\b(Wholesale)\s+and\s+(Retail)\b/gi, replacement: '$1 __PROTECTED_AND__ $2' },
  { pattern: /\b(Food)\s+and\s+(Beverage)\b/gi, replacement: '$1 __PROTECTED_AND__ $2' },
  { pattern: /\b(Hospitality)\s+and\s+(Tourism)\b/gi, replacement: '$1 __PROTECTED_AND__ $2' },
  { pattern: /\b(Arts)\s+and\s+(Culture)\b/gi, replacement: '$1 __PROTECTED_AND__ $2' },
  { pattern: /\b(Audit)\s+and\s+(Risk)\b/gi, replacement: '$1 __PROTECTED_AND__ $2' },
  { pattern: /\b(Governance)\s+and\s+(Compliance)\b/gi, replacement: '$1 __PROTECTED_AND__ $2' },
  { pattern: /\b(Customs)\s+and\s+(Excise)\b/gi, replacement: '$1 __PROTECTED_AND__ $2' },
  { pattern: /\b(Teaching)\s+and\s+(Learning)\b/gi, replacement: '$1 __PROTECTED_AND__ $2' },
  { pattern: /\b(Command)\s+and\s+(Control)\b/gi, replacement: '$1 __PROTECTED_AND__ $2' },
];

export function stripUnmatchedParentheses(text: string): string {
  const s = String(text || '');
  if (!s) return '';
  const dropIndices = new Set<number>();
  const openStack: number[] = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '(') {
      openStack.push(i);
    } else if (s[i] === ')') {
      if (openStack.length === 0) {
        dropIndices.add(i);
      } else {
        openStack.pop();
      }
    }
  }
  for (const idx of openStack) {
    dropIndices.add(idx);
  }
  if (dropIndices.size === 0) {
    return s.replace(/\(\s*\)/g, '').replace(/\s+/g, ' ').trim();
  }
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (!dropIndices.has(i)) out += s[i];
  }
  return out.replace(/\(\s*\)/g, '').replace(/\s+/g, ' ').trim();
}

export function normalizeNqfLabelText(text: string): string {
  return String(text || '').replace(/\bnqf\s*(?:level\s*)?(\d{1,2})\b/gi, 'NQF Level $1');
}

function protectCompoundDisciplines(text: string): string {
  let out = String(text || '');
  for (const rule of PROTECTED_COMPOUND_DISCIPLINES) {
    out = out.replace(rule.pattern, rule.replacement);
  }
  return out;
}

function restoreCompoundDisciplines(text: string): string {
  return String(text || '').replace(/\s*__PROTECTED_AND__\s*/g, ' and ').replace(/\s+/g, ' ').trim();
}

const CUMULATIVE_LEFT_CREDENTIAL_RE =
  /\b(grade\s*1[0-2]|matric|nsc\b|national\s+senior\s+certificate|senior\s+certificate|nated\s*n[1-6]|ncv\s*(?:level\s*)?[2-4]|higher\s*certificate|national\s*diploma|post[\s-]?basic\s+diploma|postgraduate\s+(?:diploma|certificate|qualification)|advanced\s+diploma|diploma|bachelor(?:'?s)?|degree|\bbcom\b|\bbsc\b|\bbeng\b|\bbtech\b|\bllb\b|\bbcur\b|\bbadmin\b|honours|master(?:'?s)?|\bmsc\b|\bmcom\b|\bmba\b|doctorate|\bphd\b|qualification|red\s*seal|trade\s*test|sanc|hpcsa|sapc|psira|ecsa|saica|saipa|sace|sacssp|lpc|driver'?s?\s*licen[cs]e|prdp|\d+\+?\s*(?:years?|yrs?))\b/i;

const CUMULATIVE_RIGHT_START_CREDENTIAL_RE =
  /^(?:(?:a|an|the|completed|appropriate|relevant|suitable|valid|current|active|recogni[sz]ed|accredited|formal)\s+)*(?:grade\s*1[0-2]|matric|nsc\b|national\s+senior\s+certificate|senior\s+certificate|nated\s*n[1-6]|ncv\s*(?:level\s*)?[2-4]|higher\s*certificate|national\s*diploma|post[\s-]?basic\s+diploma|postgraduate\s+(?:diploma|certificate|qualification)|advanced\s+diploma|undergraduate\s+(?:\([^)]*\)\s+)?(?:qualification|diploma|degree)|diploma\b|bachelor(?:'?s)?|degree\b|\bbcom\b|\bbsc\b|\bbeng\b|\bbtech\b|\bllb\b|\bbcur\b|\bbadmin\b|honours\b|master(?:'?s)?|\bmsc\b|\bmcom\b|\bmba\b|doctorate\b|\bphd\b|nqf\s*(?:level\s*)?\d+|red\s*seal\b|trade\s*test\b|sanc\b|hpcsa\b|sapc\b|psira\b|ecsa\b|saica\b|saipa\b|sace\b|sacssp\b|lpc\b|registration\s+with\b|registered\s+with\b|current\s+registration\b|proof\s+of\s+registration\b|computer\s+litera(?:cy|te)\b|(?:at\s+least\s+|minimum\s+(?:of\s+)?)?\d+\+?(?:\s*(?:-|to)\s*\d+)?\s*(?:years?|yrs?)\b)/i;

/**
 * Splits a requirement clause strictly on top-level cumulative operators (`plus`, ` + `,
 * and `and` when the right side introduces a distinct credential, registration, or years of experience)
 * while respecting parentheses and preserving compound discipline names inside `in A, B and C`.
 */
export function splitCumulativeQualificationClauses(rawText: string): string[] {
  const input = stripUnmatchedParentheses(
    String(rawText || '').replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ').trim()
  );
  if (!input) return [];

  const protectedText = protectCompoundDisciplines(input);
  const parts: string[] = [];
  let buf = '';
  let depth = 0;
  let i = 0;

  while (i < protectedText.length) {
    const ch = protectedText[i];
    if (ch === '(') {
      depth++;
      buf += ch;
      i++;
      continue;
    }
    if (ch === ')' && depth > 0) {
      depth--;
      buf += ch;
      i++;
      continue;
    }

    if (depth === 0) {
      const rest = protectedText.slice(i);
      // Match top-level ` plus ` or spaced ` + ` (do not touch A+, N+, 5+)
      const plusMatch = rest.match(/^(\s+\bplus\b\s+|\s+\+\s+)/i);
      if (plusMatch) {
        const leftTrim = restoreCompoundDisciplines(buf.trim());
        const rightRest = restoreCompoundDisciplines(protectedText.slice(i + plusMatch[0].length).trim());
        if (leftTrim.length >= 4 && rightRest.length >= 4 && !/^(?:or\s+minus|tax|benefits?)\b/i.test(rightRest)) {
          parts.push(leftTrim);
          buf = '';
          i += plusMatch[0].length;
          continue;
        }
      }

      // Match top-level ` and ` ONLY when separating two distinct requirements/credentials
      const andMatch = rest.match(/^(\s+\band\b\s+|,\s+\band\b\s+)/i);
      if (andMatch) {
        const leftTrim = restoreCompoundDisciplines(buf.trim());
        const rightRest = restoreCompoundDisciplines(protectedText.slice(i + andMatch[0].length).trim());
        if (
          leftTrim.length >= 4 &&
          rightRest.length >= 4 &&
          CUMULATIVE_LEFT_CREDENTIAL_RE.test(leftTrim) &&
          CUMULATIVE_RIGHT_START_CREDENTIAL_RE.test(rightRest)
        ) {
          parts.push(leftTrim);
          buf = '';
          i += andMatch[0].length;
          continue;
        }
      }
    }

    buf += ch;
    i++;
  }

  const tail = restoreCompoundDisciplines(buf.trim());
  if (tail) parts.push(tail);
  return parts.length > 0 ? parts : [input];
}

function splitFieldListOutsideParens(fieldListStr: string): string[] {
  const cleaned = stripUnmatchedParentheses(fieldListStr)
    .replace(
      /,?\s*(?:\bor\s+equivalent(?:\s+(?:qualification|field))?\b|\bor\s+related(?:\s+(?:field|qualification|discipline))?s?\b|\bas\s+recogni[sz]ed\b.*|\(or\s+equivalent\)|from\s+a\s+recogni[sz]ed\b.*|registered\s+with\b.*|accredited\s+with\b.*)+$/i,
      ''
    )
    .replace(/\(\s*nqf\s*(?:level\s*)?\d{1,2}\s*\)$/i, '')
    .trim();

  const protectedStr = protectCompoundDisciplines(cleaned);
  const commaAndOrSplit: string[] = [];
  let buf = '';
  let depth = 0;

  for (let i = 0; i < protectedStr.length; i++) {
    const ch = protectedStr[i];
    if (ch === '(') {
      depth++;
      buf += ch;
      continue;
    }
    if (ch === ')' && depth > 0) {
      depth--;
      buf += ch;
      continue;
    }

    if (depth === 0) {
      const rest = protectedStr.slice(i);
      const sepMatch = rest.match(/^(?:\s*,\s*(?:and|or)\s+|\s*,\s*|\s+\b(?:and|or)\b\s+)/i);
      if (sepMatch) {
        if (buf.trim()) commaAndOrSplit.push(buf.trim());
        buf = '';
        i += sepMatch[0].length - 1;
        continue;
      }
    }
    buf += ch;
  }
  if (buf.trim()) commaAndOrSplit.push(buf.trim());

  // Also expand slash-separated fields outside parens if every segment is >= 4 chars (e.g. "Nursing Management / Health Service Management")
  const finalFields: string[] = [];
  for (const item of commaAndOrSplit) {
    const slashParts: string[] = [];
    let sBuf = '';
    let sDepth = 0;
    for (let i = 0; i < item.length; i++) {
      const ch = item[i];
      if (ch === '(') sDepth++;
      else if (ch === ')' && sDepth > 0) sDepth--;
      if (ch === '/' && sDepth === 0) {
        if (sBuf.trim()) slashParts.push(sBuf.trim());
        sBuf = '';
      } else {
        sBuf += ch;
      }
    }
    if (sBuf.trim()) slashParts.push(sBuf.trim());

    const useSlashSplit =
      slashParts.length > 1 &&
      slashParts.every((fp) => fp.length >= 4 && !/^(?:sa|sanc|r\d+|nqf\s*\d+)$/i.test(fp));
    const chosen = useSlashSplit ? slashParts : [item];
    for (const c of chosen) {
      const restored = stripUnmatchedParentheses(restoreCompoundDisciplines(c))
        .replace(/^[,;\s]+|[,;.\s]+$/g, '')
        .trim();
      if (
        restored.length >= 3 &&
        !/^(?:and|or|an|the|a|in|of|appropriate|undergraduate|postgraduate|qualification|qualifications|equivalent|related)$/i.test(
          restored
        )
      ) {
        finalFields.push(restored);
      }
    }
  }
  return finalFields;
}

const SPECIFIC_CREDENTIAL_IN_PREFIX_RE =
  /\b(national\s+diploma|post[\s-]?basic\s+diploma|advanced\s+diploma|postgraduate\s+diploma|postgraduate\s+certificate|higher\s+certificate|national\s+certificate|nated\s*n\d|ncv|red\s*seal|diploma|bachelor(?:'?s)?(?:\s+degree)?|degree|\bbcom\b|\bbsc\b|\bbeng\b|\bbtech\b|\bllb\b|\bbcur\b|\bbadmin\b|honours|master(?:'?s)?(?:\s+degree)?|\bmsc\b|\bmcom\b|\bmba\b|doctorate|\bphd\b|pgdip|pgce)\b/i;

/**
 * Expands compound qualification requirements such as:
 * "Grade 12 plus an appropriate undergraduate (NQF level 6) qualification in Purchasing Management, Supply Chain Management and Logistics Management)"
 * into clean individual bullets:
 * ["Grade 12", "Purchasing Management (NQF Level 6)", "Supply Chain Management (NQF Level 6)", "Logistics Management (NQF Level 6)"]
 */
export function expandCompoundQualificationRequirements(rawText: string): string[] {
  const input = stripUnmatchedParentheses(
    String(rawText || '').replace(/\s+/g, ' ').trim()
  );
  if (!input) return [];

  const cumulativeParts = splitCumulativeQualificationClauses(input);
  const results: string[] = [];
  const pushResult = (val: string) => {
    const clean = stripUnmatchedParentheses(val).replace(/\s+/g, ' ').trim();
    if (clean && !results.some((x) => x.toLowerCase() === clean.toLowerCase())) {
      results.push(clean);
    }
  };

  for (const rawPart of cumulativeParts) {
    const part = stripUnmatchedParentheses(rawPart).replace(/^(?:a|an|the)\s+/i, '').trim();
    if (!part) continue;

    // Standalone high school requirement
    const lowPart = part.toLowerCase();
    if (
      /\b(grade\s*12|matric|nsc\b|national\s+senior\s+certificate|nated\s*n3|ncv\s*(?:level\s*)?4)\b/i.test(lowPart) &&
      !/\b(diploma|degree|bachelor|honours|masters|doctorate|higher\s*certificate|r\.?\s*425|nqf\s*(?:level\s*)?(?:[5-9]|10)|qualification\s+in)\b/i.test(
        lowPart
      ) &&
      lowPart.length <= 75
    ) {
      if (/\bgrade\s*12\b/i.test(lowPart) && !/\b(matric|nsc\b|national\s+senior\s+certificate|nated\s*n3|ncv)\b/i.test(lowPart)) {
        pushResult('Grade 12');
      } else if (/\bnated\s*n3|\bn3\b/i.test(lowPart)) {
        pushResult('NATED N3 Certificate');
      } else if (/\bncv\s*(?:level\s*)?4\b/i.test(lowPart)) {
        pushResult('NCV Level 4 Certificate');
      } else {
        pushResult('Grade 12 / Matric (NSC)');
      }
      continue;
    }

    // Match "<Qualification Prefix> in <Fields>"
    const inMatch = part.match(/^(.+?)\s+\bin\b\s+(.+)$/i);
    if (inMatch) {
      const rawPrefix = inMatch[1].trim();
      const fieldListStr = inMatch[2].trim();

      const nqfMatch = `${rawPrefix} ${fieldListStr}`.match(/\bnqf\s*(?:level\s*)?(\d{1,2})\b/i);
      const nqfLabel = nqfMatch ? `NQF Level ${nqfMatch[1]}` : '';

      const prefixNoNqf = stripUnmatchedParentheses(
        rawPrefix
          .replace(/\(\s*nqf\s*(?:level\s*)?\d{1,2}\s*\)/gi, '')
          .replace(/\bnqf\s*(?:level\s*)?\d{1,2}\b/gi, '')
      )
        .replace(/^(?:(?:a|an|the|appropriate|relevant|suitable|recogni[sz]ed|accredited|formal|completed|min\.?|minimum|required|essential|valid|approved)\s+)+/i, '')
        .replace(/\s+/g, ' ')
        .trim();

      const isGenericWrapper =
        !SPECIFIC_CREDENTIAL_IN_PREFIX_RE.test(prefixNoNqf) &&
        /\bqualifications?\b/i.test(prefixNoNqf);

      const fields = splitFieldListOutsideParens(fieldListStr);
      if (fields.length > 0 && (fields.length > 1 || isGenericWrapper || /\s\/\s|\s+\bor\b\s+/i.test(prefixNoNqf))) {
        if (isGenericWrapper) {
          for (const f of fields) {
            const capField = f.charAt(0).toUpperCase() + f.slice(1);
            if (nqfLabel && !/\bnqf\b/i.test(capField)) {
              pushResult(`${capField} (${nqfLabel})`);
            } else if (/\bnqf\b/i.test(capField)) {
              pushResult(normalizeNqfLabelText(capField));
            } else {
              pushResult(`Qualification in ${capField}`);
            }
          }
          continue;
        }

        const credOpts = prefixNoNqf
          .split(/\s*\/\s*|\s+\bor\b\s+/i)
          .map((c) => c.trim())
          .filter(Boolean);
        const credsToUse = credOpts.length > 0 ? credOpts : [prefixNoNqf || rawPrefix];

        if (credsToUse.length > 1 || fields.length > 1) {
          for (const c of credsToUse) {
            for (const f of fields) {
              const capField = f.charAt(0).toUpperCase() + f.slice(1);
              const needsNqf = Boolean(nqfLabel) && !/\bnqf\b|\br\d+\b|\bsanc\b/i.test(capField) && !/\bnqf\b/i.test(c);
              pushResult(`${c} in ${capField}${needsNqf ? ` (${nqfLabel})` : ''}`);
            }
          }
          continue;
        }
      }
    }

    pushResult(normalizeNqfLabelText(part));
  }

  return results.length > 0 ? results : [input];
}

export function expandEitherOrQualificationOptions(rawText: string): string[] {
  const input = stripUnmatchedParentheses(
    String(rawText || '').replace(/\s+/g, ' ').trim()
  );
  if (!input) return [];

  const bulletSegments = input
    .split(/\s*[•▪►·|;]+\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);

  const compoundExpanded = bulletSegments.flatMap((seg) => expandCompoundQualificationRequirements(seg));
  const topSegments = compoundExpanded
    .flatMap((seg) => seg.split(/\s+\bor\b\s+/i))
    .map((s) => s.trim())
    .filter(Boolean);

  const expanded: string[] = [];
  const pushOpt = (opt: string) => {
    const clean = stripUnmatchedParentheses(opt).replace(/\s+/g, ' ').trim();
    if (clean && !expanded.some((x) => x.toLowerCase() === clean.toLowerCase())) {
      expanded.push(clean);
    }
  };

  for (const seg of topSegments) {
    // Pattern: "<Cred1> / <Cred2> in <Field1> / <Field2>" (e.g. "Diploma / Degree in Nursing Management / Health Service Management")
    const inMatch = seg.match(/^(.+?)\s+\b(in|of)\b\s+(.+)$/i);
    if (inMatch) {
      const credPart = inMatch[1].trim();
      const prep = inMatch[2].trim();
      const fieldPart = inMatch[3].trim();

      const credOpts = /\//.test(credPart)
        ? credPart.split(/\s*\/\s*/).map((c) => c.trim()).filter(Boolean)
        : [credPart];

      // Split fieldPart on "/" outside parentheses when it separates distinct fields/disciplines
      const splitFieldsOutsideParens = (txt: string): string[] => {
        const parts: string[] = [];
        let buf = '';
        let depth = 0;
        for (let i = 0; i < txt.length; i++) {
          const ch = txt[i];
          if (ch === '(') depth++;
          else if (ch === ')' && depth > 0) depth--;
          if (ch === '/' && depth === 0) {
            if (buf.trim()) parts.push(buf.trim());
            buf = '';
          } else {
            buf += ch;
          }
        }
        if (buf.trim()) parts.push(buf.trim());
        return parts;
      };

      const rawFieldParts = splitFieldsOutsideParens(fieldPart);
      const fieldOpts =
        rawFieldParts.length > 1 &&
        rawFieldParts.every((fp) => fp.length >= 4 && !/^(?:sa|sanc|r\d+|nqf\s*\d+)$/i.test(fp))
          ? rawFieldParts
          : [fieldPart];

      if (credOpts.length > 1 || fieldOpts.length > 1) {
        for (const c of credOpts) {
          for (const f of fieldOpts) {
            pushOpt(`${c} ${prep} ${f}`);
          }
        }
        continue;
      }
    }

    // Handle slash-separated standalone alternatives e.g. "BCom Accounting / BTech Accounting"
    if (/\s\/\s/.test(seg)) {
      const slashParts = seg.split(/\s+\/\s+/).map((p) => p.trim()).filter((p) => p.length >= 4);
      if (slashParts.length > 1 && !/^(?:grade\s*12|matric)\s*\/\s*(?:nsc|matric)/i.test(seg)) {
        slashParts.forEach(pushOpt);
        continue;
      }
    }

    pushOpt(seg);
  }

  return expanded.length > 0 ? expanded : [input];
}

function isSingleDisciplineCompatible(
  vacText: string,
  candText: string
): { matched: boolean; exact: boolean; viaEquivalent: boolean; matchedLabel?: string; isGeneral?: boolean } {
  const vacFams = detectDisciplineFamilies(vacText);
  const vacSpecificTokens = extractSpecificQualificationTokens(vacText);

  if (vacFams.length === 0 && vacSpecificTokens.length === 0) {
    // Non-specialized / general tier (e.g. Grade 12 / generic Matric / Any 3-year Diploma or Degree)
    return { matched: true, exact: true, viaEquivalent: false, isGeneral: true };
  }

  if (vacFams.length === 0 && vacSpecificTokens.length > 0) {
    // Specific named field outside curated discipline families (e.g. "Diploma in Horticulture" or "Theology")
    const candLow = String(candText || '').toLowerCase();
    const candTokens = extractSpecificQualificationTokens(candLow);
    if (candTokens.length === 0) {
      return { matched: false, exact: false, viaEquivalent: false };
    }
    const tokenHits = vacSpecificTokens.filter((vt) => {
      const stem = vt.length >= 5 ? vt.slice(0, 5) : vt;
      return candTokens.some((ct) => ct === vt || (stem.length >= 5 && ct.startsWith(stem)) || candLow.includes(stem));
    });
    const ratio = tokenHits.length / vacSpecificTokens.length;
    if (ratio >= 0.5) {
      return {
        matched: true,
        exact: true,
        viaEquivalent: false,
        matchedLabel: vacSpecificTokens.join(' '),
      };
    }
    return { matched: false, exact: false, viaEquivalent: false };
  }

  const candFams = new Set(detectDisciplineFamilies(candText).map((f) => f.family));
  if (candFams.size === 0) {
    return { matched: false, exact: false, viaEquivalent: false };
  }

  // Require specific post-basic specialization if explicitly demanded without a basic nursing OR-alternative
  if (vacFams.some((vf) => vf.family === 'nursing_management') && !candFams.has('nursing_management')) {
    return { matched: false, exact: false, viaEquivalent: false };
  }

  for (const vf of vacFams) {
    if (candFams.has(vf.family)) {
      return { matched: true, exact: true, viaEquivalent: false, matchedLabel: vf.label };
    }
  }
  for (const vf of vacFams) {
    const compat = COMPATIBLE_DISCIPLINE_MAP[vf.family] || [];
    const hit = compat.find((c) => candFams.has(c));
    if (hit) {
      const matchedRule = DISCIPLINE_FAMILIES.find((d) => d.family === hit);
      return {
        matched: true,
        exact: false,
        viaEquivalent: true,
        matchedLabel: `${matchedRule?.label || hit} (Relevant/Equivalent to ${vf.label})`,
      };
    }
  }
  return { matched: false, exact: false, viaEquivalent: false };
}

export function isDisciplineCompatible(
  vacText: string,
  candText: string
): { matched: boolean; exact: boolean; viaEquivalent: boolean; matchedLabel?: string; isGeneral?: boolean } {
  const options = expandEitherOrQualificationOptions(vacText);
  if (options.length <= 1) {
    return isSingleDisciplineCompatible(vacText, candText);
  }
  let bestFallback: { matched: boolean; exact: boolean; viaEquivalent: boolean; matchedLabel?: string; isGeneral?: boolean } | null = null;
  for (const opt of options) {
    const res = isSingleDisciplineCompatible(opt, candText);
    if (res.matched) {
      if (res.exact && !res.isGeneral) {
        return res;
      }
      if (!bestFallback || (!res.isGeneral && bestFallback.isGeneral) || (res.exact && !bestFallback.exact)) {
        bestFallback = res;
      }
    }
  }
  return bestFallback || { matched: false, exact: false, viaEquivalent: false };
}

/**
 * Strips South African public-sector post grades, OSD grades, salary levels, Paterson/Task grades,
 * and security grades before school-grade or NQF qualification classification so e.g.
 * "Professional Nurse Grade 1" or "Admin Clerk Salary Level 5" is NEVER mistaken for a qualification.
 * Note: NQF Level, NCV Level, and ABET Level are explicitly preserved.
 */
export function stripPostAndSalaryGrades(rawText: string): string {
  return String(rawText || '')
    // Preserve NQF / NCV / ABET levels while removing Salary / Post / Job / Pay / OSD / Paterson / Task levels & grades
    .replace(
      /\b(?:salary\s+level|sal\.?\s*level|post\s+level|pay\s+level|pay\s+grade|job\s+grade|osd\s+grade|paterson(?:\s+grade)?|task\s+grade|hay\s+grade|peromnes(?:\s+grade)?|bar\s+grade)\s*[-:]?\s*(?:[a-f]?\d{1,2}[a-z]?|[a-e][1-5]?)\b/gi,
      ' '
    )
    // "Admin Clerk Level 5", "Social Worker Grade 1", "Professional Nurse Grade 2 (PN-A2)"
    .replace(
      /\b(?:clerk|officer|nurse|nursing|practitioner|social\s+worker|educator|teacher|lecturer|artisan|technician|engineer|inspector|assistant|specialist|analyst|supervisor|coordinator|worker|attendant|driver|guard|psira|security)\s*(?:[-–:/(,]\s*)*(?:salary\s+)?(?:grade|gr\.?|level|lvl)\s*(?:[1-9]|1[0-6]|[a-e])(?:\s*[-–]\s*(?:[1-9]|1[0-6]|[a-e]))?(?:\s*\))?/gi,
      ' '
    )
    // "OSD Post Grade 1", "PL1", "SL5", "SL 7", "P1"
    .replace(/\b(?:osd\s+)?(?:post\s+grade|salary\s+grade)\s*(?:[1-9]|1[0-6]|[a-e])\b/gi, ' ')
    .replace(/\b(?:sl|pl)\s*[-]?\s*(?:1[0-6]|[1-9])\b/gi, ' ')
    // Standalone "(Level 5)" / "Level 5" when NOT preceded by NQF, NCV, or ABET
    .replace(/(?<!\b(?:nqf|ncv|abet)\s*)\blevel\s*(?:1[0-6]|[1-9])\b/gi, ' ')
    // Standalone "Grade 1" .. "Grade 7" (post grades / OSD grades, not Grade 12 matric)
    .replace(/\bgrade\s*[1-7]\b(?!\s*(?:to|-)\s*(?:1[0-2]|[89]))/gi, ' ')
    // PSIRA / post Grade A-E
    .replace(/\bgrade\s*[a-e]\b(?:\s*(?:psira|security|officer|post))?/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const STATUTORY_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  { label: 'SANC Registration (South African Nursing Council)', pattern: /\b(sanc|south\s+african?\s+nursing\s+council)\b/i },
  { label: 'HPCSA Registration (Health Professions Council of SA)', pattern: /\b(hpcsa|health\s+professions\s+council)\b/i },
  { label: 'SAPC Registration (SA Pharmacy Council)', pattern: /\b(sapc|south\s+african?\s+pharmacy\s+council)\b/i },
  { label: 'SAICA / CA(SA) Registration', pattern: /\b(saica|ca\s*\(\s*sa\s*\))\b/i },
  { label: 'SAIPA Registration', pattern: /\bsaipa\b/i },
  { label: 'ECSA Registration (Engineering Council of SA)', pattern: /\b(ecsa|engineering\s+council)\b/i },
  { label: 'SACPCMP Registration', pattern: /\bsacpcmp\b/i },
  { label: 'PSIRA Registration', pattern: /\b(psira|private\s+security\s+industry\s+regulatory\s+authority)\b/i },
  { label: 'SACE Registration (SA Council for Educators)', pattern: /\b(sace|south\s+african?\s+council\s+for\s+educators)\b/i },
  { label: 'LPC Admission (Legal Practice Council)', pattern: /\b(\blpc\b|legal\s+practice\s+council|admitted\s+attorney|admitted\s+advocate)\b/i },
  { label: 'Red Seal Trade Test Certificate', pattern: /\b(red\s*seal|trade\s*test)\b/i },
  { label: 'PrDP (Professional Driving Permit)', pattern: /\b(prdp|professional\s+driving\s+permit)\b/i },
  { label: 'SAMTRAC / COMSOC Safety Certification', pattern: /\b(samtrac|comsoc)\b/i },
  { label: 'FAIS RE5 / RE1 Regulatory Exam', pattern: /\b(fais\s*re[15]|\bre5\b)\b/i },
];

const POST_REG_EXPERIENCE_ONLY_RE =
  /\b(\d+\+?\s*(?:years?|yrs?)(?:\s+of)?(?:\s+[a-z-]+){0,6}\s+(?:post[- ]?registration|after\s+registration)|(?:post[- ]?registration|after\s+registration)\s+[a-z\s-]{0,40}\bexperience)\b/i;

const EXPLICIT_STATUTORY_REG_STATEMENT_RE =
  /\b(current\s+registration|proof\s+of\s+registration|registered\s+with|registration\s+with|annual\s+practicing\s+certificate|must\s+be\s+registered|active\s+registration|admitted\s+(?:attorney|advocate)|sanc\s+registration|hpcsa\s+registration|sapc\s+registration|saica|saipa|ecsa|sacpcmp|psira|sace|lpc)\b/i;

export function extractRegistrationsAndLicences(text: string, fallbackLicenseRequired?: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (val: string) => {
    const clean = val.trim();
    if (!clean) return;
    const k = clean.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      out.push(clean);
    }
  };

  const segments = String(text || '')
    .split(/[\n•▪►·;]+|(?<=[.?!])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const seg of segments) {
    const isPostRegExpSentence =
      POST_REG_EXPERIENCE_ONLY_RE.test(seg) ||
      (/\b(post[- ]?registration|after\s+registration)\b/i.test(seg) && /\bexperience\b/i.test(seg));

    // A sentence like "7+ years post-registration nursing experience" (or "7+ years post-registration nursing experience (SANC)")
    // is Experience — NOT a registration bullet unless the sentence also contains an explicit registration statement.
    const skipRegsInSeg = isPostRegExpSentence && !/\b(current\s+registration|proof\s+of\s+registration|registered\s+with|registration\s+with|must\s+be\s+registered|active\s+registration)\b/i.test(seg);

    if (!skipRegsInSeg) {
      for (const item of STATUTORY_PATTERNS) {
        if (item.pattern.test(seg)) {
          if (item.label === 'PSIRA Registration') {
            const psiraGrade = seg.match(/\bpsira\b[^.\n]{0,28}\bgrade\s*([a-e])\b|\bgrade\s*([a-e])\b[^.\n]{0,20}\bpsira\b/i);
            const g = (psiraGrade?.[1] || psiraGrade?.[2] || '').toUpperCase();
            push(g ? `PSIRA Grade ${g} Registration` : item.label);
          } else {
            push(item.label);
          }
        }
      }
    }

    const licMatch = seg.match(
      /\b(?:a\s+|valid\s+)?(?:south\s+african\s+)?(?:code\s*(?:8|10|14|b|eb|c1|ec|a)\s+)?driver'?s?\s*licen[cs]e(?:\s*\(?(?:code\s*)?(?:8|10|14|b|eb|c1|ec|a)\)?)?(?:\s*(?:is\s+essential|required|mandatory))?/i
    );
    if (licMatch && !/\b(learners?|student)\b/i.test(licMatch[0]) && EXPLICIT_STATUTORY_REG_STATEMENT_RE.test(seg) === false || (licMatch && !/\b(learners?)\b/i.test(licMatch[0]))) {
      if (licMatch && !/\b(advantageous|preferred|bonus|desirable)\b/i.test(seg)) {
        push(normalizeCommonDriverLicenceLabel(licMatch[0]));
      }
    }
  }

  if (fallbackLicenseRequired && !/^(none|not\s+(?:required|specified)|optional)$/i.test(fallbackLicenseRequired.trim())) {
    const normFallback = normalizeCommonDriverLicenceLabel(fallbackLicenseRequired.trim());
    if (!out.some((x) => /\bdriver'?s?\s*licen[cs]e\b/i.test(x))) {
      push(normFallback);
    }
  }
  return dedupeSynonymousRequirements(out);
}

function normalizeCommonDriverLicenceLabel(raw: string): string {
  const s = String(raw || '').trim();
  const hasPrdp = /\b(prdp|professional\s+driving\s+permit)\b/i.test(s);
  if (/\b(code\s*14|\bec1?\b)\b/i.test(s)) return hasPrdp ? 'Driver’s license Code 14/EC + PrDP' : 'Driver’s license Code 14/EC';
  if (/\b(code\s*10|\bc1\b)\b/i.test(s)) return hasPrdp ? 'Driver’s license Code 10/C1 + PrDP' : 'Driver’s license Code 10/C1';
  if (/\b(code\s*8|\beb\b|code\s*b)\b/i.test(s)) {
    return /\beb\b/i.test(s) ? 'Driver’s license Code 8/EB' : 'Driver’s license Code 8/B';
  }
  if (/\b(code\s*a|motorcycle)\b/i.test(s)) return 'Driver’s license Code A (Motorcycle)';
  return hasPrdp ? "Valid South African Driver's Licence + PrDP" : "Valid South African Driver's Licence";
}

export function isAdvantageousClause(txt: string, advantageousSet?: Set<string>): boolean {
  const clean = String(txt || '').trim();
  if (!clean) return false;
  if (advantageousSet && advantageousSet.has(clean.toLowerCase())) return true;
  const hasAdvPhrase = /\b(will\s+be\s+an?\s+(?:added\s+)?advantage|added\s+advantage|advantageous|nice\s+to\s+have|preferred\b|desirable|beneficial|bonus)\b/i.test(clean);
  if (!hasAdvPhrase) return false;
  return !/^(?:minimum|mandatory|essential|required)\b|\b(?:is\s+(?:mandatory|essential|required)|must\s+have)\b/i.test(clean);
}

const COMPLIANCE_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  { label: 'Clean criminal record / Criminal vetting clearance', pattern: /\b(clean\s+criminal\s+record|no\s+criminal\s+record|criminal\s+record\s+check)\b/i },
  { label: 'Security / Pre-employment vetting & reference verification', pattern: /\b(security\s+(?:vetting|clearance)|suitability\s+check)\b/i },
  { label: 'Signed Z83 Application Form (Public Service)', pattern: /\bz83\b/i },
  { label: 'South African Citizenship / Valid Work Permit', pattern: /\b(south\s+african\s+citizen|valid\s+work\s+permit)\b/i },
];

const BOILERPLATE_SENTENCE_RE =
  /\b(evaluation\s+certificate|foreign\s+qualifications|late\s+applications|correspondence\s+will\s+be\s+limited|equal\s+opportunity|employment\s+equity|should\s+you\s+not\s+receive|reserves\s+the\s+right\s+not\s+to\s+appoint|applicants\s+with\s+foreign|applications\s+must\s+be\s+submitted|no\s+faxed\s+or\s+emailed|closing\s+date\s*:)\b/i;

const CONTACT_OR_EMAIL_RE =
  /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}|\b(?:enquir(?:y|ies)|contact\s+person|tel(?:\s+no\.?)?|telephone|fax|cellphone|for\s+(?:further|more)\s+(?:information|details|enquiries)|send\s+(?:your\s+)?cv\s+to|email\s+(?:your\s+)?(?:cv|application)\s+to|hand[- ]deliver(?:ed)?\s+to|postal\s+address)\s*[:–—-]/i;

const HONORIFIC_PERSON_RE =
  /\b(?:mr|mrs|ms|miss|dr|prof)\.?\s+(?:[a-z]\.?\s*){1,4}[a-z]{2,}\b/gi;

function cleanScreeningQuestionLine(raw: string): string {
  return String(raw || '')
    .replace(/\\/g, ' / ')
    .replace(/^(?:(?:[•\-*·▪►]+|\d+[.)])\s*)+/, '')
    .replace(
      /^(?:do\s+you\s+(?:have|hold|possess)|have\s+you\s+(?:obtained|completed|got|acquired)|are\s+you\s+(?:in\s+possession\s+of|currently\s+registered)|applicants\s+(?:must|are\s+required\s+to)\s+(?:have|hold|possess|be)|the\s+(?:successful|ideal)\s+candidate\s+(?:must|will|should)\s+(?:have|hold|possess)|you\s+(?:must|will|should)\s+(?:have|hold|possess)|demonstrated\s+ability\s+to)\s+(?:a|an|the)?\s*/i,
      ''
    )
    .replace(/\bSouth\s+Africa\s+Nursing\s+Council\b/gi, 'SANC')
    .replace(/\bSouth\s+African\s+Nursing\s+Council\b(?:\s*\(SANC\))?/gi, 'SANC')
    .replace(/\bi\.?\s*e\.?,?\s*/gi, '')
    .replace(/\?+$/, '')
    .replace(/\s*\/\s*/g, ' / ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeWordNumbersForYears(text: string): string {
  const wordMap: Record<string, string> = {
    one: '1', two: '2', three: '3', four: '4', five: '5',
    six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
    twelve: '12', fifteen: '15', twenty: '20',
  };
  return String(text || '')
    .replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty)\s*\(\s*(\d{1,2})\s*\)\s*(years?|yrs?)/gi, '$2 $3')
    .replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty)\s+(years?|yrs?)\b/gi, (_m, w, unit) => `${wordMap[w.toLowerCase()] || w} ${unit}`);
}

/**
 * Distills raw scraped advert clauses/sentences into concise, standardized bullet points
 * using common South African HR phrasing rather than long verbatim paragraphs.
 */
export function distillToConciseBullet(
  raw: string,
  category: 'prereq' | 'competency' | 'experience' | 'culture'
): string {
  let s = cleanScreeningQuestionLine(raw);
  if (!s) return '';

  // Remove verbose legal/bureaucratic filler phrases while keeping key facts & cleaning grammar
  s = s
    .replace(/\bno\s+experienced\s+required\b/gi, 'No experience required')
    .replace(/\bin\s+terms\s+of\s+Government\s+Notice\s*(?:No\.?\s*)?(?:R\.?\s*)?425\b/gi, '(R425)')
    .replace(/\bappropriate\s+and\s+recogni[sz]able\s+/gi, '')
    .replace(/\brecogni[sz]able\s+/gi, '')
    .replace(/\bfrom\s+a\s+recogni[sz]ed\s+(?:university|institution|college|tertiary\s+institution)(?:\s+of\s+technology)?\b/gi, '')
    .replace(/\bwhich\s+allows\s+registration\s+with\b/gi, 'with')
    .replace(/\bqualification\s+(?:registered|accredited)\s+with\s+SANC\b/gi, '(SANC registered)')
    .replace(/\bas\s+a\s+Professional\s+Nurse\s+with\s+SANC\b/gi, 'as a Professional Nurse (SANC)')
    .replace(/\bBasic\s+qualification\s+accredited\s+with\s+SANC\s*\(R425\)\s*(?:,?\s*a\s+)?/gi, 'R425 ')
    .replace(/^(?:proven|demonstrated|solid|extensive|strong|sound|thorough|good|excellent)\s+(?:knowledge|understanding|working\s+knowledge)\s+(?:and\s+(?:understanding|application)\s+)?of\s+/i, 'Knowledge of ')
    .replace(/^(?:ability\s+to\s+work\s+(?:effectively|well|independently)\s+)/i, 'Work ')
    .replace(/^(?:ability\s+to\s+)/i, '')
    .replace(/\b(?:and\s+the\s+ability\s+to|as\s+well\s+as\s+the\s+ability\s+to)\b/gi, '&')
    .replace(/\s+/g, ' ')
    .replace(/\(\s*\)/g, '')
    .replace(/^[,;:\-–\s]+|[,;:\-–.\s]+$/g, '')
    .trim();

  if (category === 'experience') {
    const expNorm = normalizeWordNumbersForYears(s);
    // Normalize explicit years + after registration patterns (both before and after "experience")
    const yrPostReg = expNorm.match(/(?:minimum\s+(?:of\s+)?|at\s+least\s+)?(\d+)\+?\s*(?:years?|yrs?)\b.*?\bin\s+([A-Za-z][A-Za-z0-9\s/&,-]{2,40}?)(?:\s+after\s+registration|\s+post[- ]?registration|,|$)/i);
    if (/\b(?:after\s+registration|post[- ]?registration)\b/i.test(expNorm) && yrPostReg) {
      const domain = yrPostReg[2].replace(/\s+as\s+a\b.*/i, '').trim();
      const hasSanc = /\bsanc\b/i.test(expNorm) ? ' (SANC)' : '';
      return `${yrPostReg[1]}+ years post-registration ${domain} experience${hasSanc}`.replace(/\s+/g, ' ').trim();
    }
    const yrRange = expNorm.match(/(?:minimum\s+(?:of\s+)?|at\s+least\s+)?(\d+\s*(?:[-–]|to)\s*\d+|\d+\+?)\s*(?:years?|yrs?)(?:'|\s+of)?((?:\s+(?:post[- ]?registration|relevant|practical|related|work|clinical|hands-on|proven|[a-z-]+)){0,4})\s*experience(?:\s+(?:in|with|within|managing|leading|supporting|working\s+in)\s+([^.;]{3,55}))?/i);
    if (yrRange) {
      const yrLabel = yrRange[1].replace(/\s*to\s*/i, '–');
      const plus = yrLabel.includes('+') || yrLabel.includes('–') ? '' : '+';
      const midQualifiers = (yrRange[2] || '').replace(/\s+/g, ' ').trim();
      const midLabel = midQualifiers ? `${midQualifiers} experience` : 'relevant experience';
      const tail = yrRange[3] ? ` in ${yrRange[3].replace(/\b(?:environment|sector|setting)\b/gi, '').trim()}` : '';
      return `${yrLabel}${plus} years ${midLabel}${tail}`.replace(/\s+/g, ' ').trim();
    }
    if (/^(?:track\s+record|proven\s+track\s+record)/i.test(s)) {
      s = s.replace(/^proven\s+/i, '');
    } else if (/^(?:hands[- ]on\s+experience|prior\s+experience|previous\s+experience|experience)\s+/i.test(s)) {
      s = s.replace(/^(?:hands[- ]on|prior|previous)\s+/i, '');
    }
  }

  if (category === 'culture') {
    const cultureStandardMap: Array<{ re: RegExp; label: string }> = [
      { re: /\b(team\s*work|team\s*player|collaborat)\b/i, label: 'Teamwork & collaboration' },
      { re: /\b(integrity|honest|ethic|trustworth)\b/i, label: 'Integrity & ethical conduct' },
      { re: /\b(accountab|ownership|reliable|dependab)\b/i, label: 'Accountability & reliability' },
      { re: /\b(attention\s+to\s+detail|accura(?:te|cy)|meticulous)\b/i, label: 'Attention to detail' },
      { re: /\b(deadline|under\s+pressure|resilien|high[- ]pressure)\b/i, label: 'Resilience under deadline pressure' },
      { re: /\b(communication\s+skill|interpersonal|verbal\s+and\s+written)\b/i, label: 'Strong interpersonal & communication skills' },
      { re: /\b(problem[- ]solving|analytical\s+thinking|critical\s+thinking)\b/i, label: 'Analytical problem-solving' },
      { re: /\b(service\s+excellence|batho\s+pele|customer[- ]centric|patient[- ]centric|compassion|empathy)\b/i, label: 'Service excellence & Batho Pele ethos' },
      { re: /\b(adaptab|flexib|self[- ]motivated|initiative|proactive)\b/i, label: 'Proactive & adaptable mindset' },
      { re: /\b(time\s+management|organi[sz]ational\s+skill|multitask)\b/i, label: 'Time management & organisation' },
    ];
    for (const entry of cultureStandardMap) {
      if (entry.re.test(s)) return entry.label;
    }
  }

  // Concise canonical Prerequisite normalization without inventing unstated fields
  if (category === 'prereq') {
    s = stripUnmatchedParentheses(s);
    const lowPrereq = s.toLowerCase();
    if (
      /\b(?:r\.?\s*425|425)\b/i.test(lowPrereq) &&
      /\b(nursing|nurse|sanc)\b/i.test(lowPrereq) &&
      /\b(diploma|degree)\b/i.test(lowPrereq)
    ) {
      return 'Diploma / Degree in Nursing (SANC R425)';
    }
    if (
      /\b(nursing\s+management|health\s+service\s+management|health\s+services\s+management)\b/i.test(lowPrereq) &&
      /\b(diploma|degree)\b/i.test(lowPrereq)
    ) {
      return 'Diploma / Degree in Nursing Management / Health Service Management';
    }
    if (/\b(?:valid\s+)?(?:south\s+african\s+)?driver'?s?\s*licen[cs]e\b/i.test(lowPrereq) && lowPrereq.length <= 75) {
      return normalizeCommonDriverLicenceLabel(s);
    }
    if (
      /\b(grade\s*12|matric|nsc|national\s+senior\s+certificate)\b/i.test(lowPrereq) &&
      !/\b(diploma|degree|bachelor|honours|masters|doctorate|higher\s*certificate|r\.?\s*425|nqf\s*(?:level\s*)?(?:[5-9]|10)|qualification\s+in)\b/i.test(lowPrereq) &&
      lowPrereq.length <= 75
    ) {
      if (/\bgrade\s*12\b/i.test(lowPrereq) && !/\b(matric|nsc|national\s+senior\s+certificate)\b/i.test(lowPrereq)) {
        return 'Grade 12';
      }
      return 'Grade 12 / Matric (NSC)';
    }
    s = s
      .replace(/^grade\s*12\s*(?:\/|\band\b|\bplus\b|\bwith\b|,)\s*(?:a\s+|an\s+)?(?:basic\s+qualification\s+)?(?=basic|r\.?\s*425|diploma|degree|bachelor|honours|masters|doctorate|higher\s*certificate)/i, '')
      .replace(/^basic\s+r\.?\s*425\b/i, 'R425 Nursing')
      .replace(/\bdiploma\s*\/\s*degree\s+in\s+nursing\s+as\s+a\s+professional\s+nurse\b/gi, 'Diploma / Degree in Nursing')
      .replace(/\bqualification\s*\(sanc\s+registered\)/gi, '(SANC Registered)')
      .replace(/\s+/g, ' ')
      .trim();
    s = normalizeNqfLabelText(s);
  }

  // Cap overly long bullets cleanly along word/clause boundaries without dangling unclosed parentheses
  if (s.length > 160) {
    const firstClause = s.split(/[;–—]|,\s+(?=(?:plus|and\s+(?:at\s+least|must|with)|which|who))/i)[0].trim();
    s = firstClause.length >= 18 && firstClause.length <= 155
      ? firstClause
      : `${s.slice(0, 152).replace(/\s+\S*$/, '')}`;
  }
  s = stripUnmatchedParentheses(s).replace(/[\s,;:\-–(]+$/g, '').trim();
  if (s.length > 1) {
    s = s.charAt(0).toUpperCase() + s.slice(1);
  }
  return s;
}

const DOT_TOKEN = '__DOT__';

function protectAbbreviationDots(text: string): string {
  return String(text || '')
    // Decimal numbers like 3.5 or R.425
    .replace(/(\d)\.(\d)/g, `$1${DOT_TOKEN}$2`)
    .replace(/\b(Gov|Reg|No|Dr|Mr|Mrs|Ms|Prof|vs|approx|min|max|dept|ref|tel|ext|St|Inc|Ltd|Pty)\./gi, `$1${DOT_TOKEN}`)
    .replace(/\b(e)\.(g)\./gi, `$1${DOT_TOKEN}$2${DOT_TOKEN}`)
    .replace(/\b(i)\.(e)\./gi, `$1${DOT_TOKEN}$2${DOT_TOKEN}`)
    .replace(/\b(etc)\./gi, `$1${DOT_TOKEN}`)
    .replace(/\b(p)\.(a|m)\./gi, `$1${DOT_TOKEN}$2${DOT_TOKEN}`)
    .replace(/\b(a)\.(m)\./gi, `$1${DOT_TOKEN}$2${DOT_TOKEN}`)
    .replace(/\b(N)\.(Dip)\b/gi, `$1${DOT_TOKEN}$2`)
    .replace(/\b(B|M)\.(Sc|Com|Eng|Cur|Admin|Ed|Tech|A)\b/gi, `$1${DOT_TOKEN}$2`)
    .replace(/\b(Ph)\.(D)\b/gi, `$1${DOT_TOKEN}$2`)
    .replace(/\b(Pr)\.(Eng|Tech)\b/gi, `$1${DOT_TOKEN}$2`)
    .replace(/\b(R)\.(425)\b/gi, `$1${DOT_TOKEN}$2`)
    // Single-letter initials like M.A.
    .replace(/\b([A-Z])\.([A-Z])\./g, `$1${DOT_TOKEN}$2${DOT_TOKEN}`);
}

function restoreProtectedDots(text: string): string {
  return String(text || '').replace(new RegExp(DOT_TOKEN, 'g'), '.');
}

/**
 * Splits compound requirement lines like "A valid driver's license and Computer Literacy",
 * "Grade 12 plus an appropriate undergraduate (NQF level 6) qualification...", or inline
 * advantageous clauses into distinct requirement clauses while respecting parentheses
 * and preserving `in Field1, Field2 and Field3` discipline lists.
 */
export function splitCompoundRequirementClauses(rawClause: string): string[] {
  const clean = stripUnmatchedParentheses(
    String(rawClause || '')
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/\s+/g, ' ')
      .trim()
  );
  if (!clean) return [];

  // Split trailing parenthetical advantageous note: "... (SAP experience will be an added advantage)"
  const parenAdvMatch = clean.match(
    /^(.{8,}?)\s*\(([^)]*\b(?:will\s+be\s+an?\s+(?:added\s+)?advantage|added\s+advantage|advantageous|preferred|desirable|beneficial|nice\s+to\s+have|bonus)\b[^)]*)\)\s*$/i
  );
  if (parenAdvMatch) {
    const left = parenAdvMatch[1].trim();
    const right = parenAdvMatch[2].trim();
    return [...splitCompoundRequirementClauses(left), right];
  }

  // Split comma/conjunction-joined inline advantageous tail: "..., and SAP experience will be an added advantage"
  const inlineAdvMatch = clean.match(
    /^(.{8,}?)\s*(?:,\s*(?:and\s+)?|\band\b\s+|;\s*)((?:an?\s+|the\s+|having\s+|with\s+|relevant\s+|prior\s+|previous\s+)?[^.;]{4,}?\b(?:will\s+be\s+an?\s+(?:added\s+)?advantage|added\s+advantage|is\s+advantageous|is\s+preferred|preferred\s*$|desirable\s*$|beneficial\s*$))$/i
  );
  if (inlineAdvMatch) {
    const left = inlineAdvMatch[1].trim();
    const right = inlineAdvMatch[2].trim();
    if (left.length >= 6 && right.length >= 8 && !isAdvantageousClause(left)) {
      return [...splitCompoundRequirementClauses(left), right];
    }
  }

  const driverPrefix = `(?:(?:a|an|valid|current|unendorsed|clean|sa|south\\s+african)\\s+)*(?:code\\s*(?:8|10|14|b|eb|c1|ec|a)\\s+)?driver'?s?\\s*licen[cs]e(?:\\s*\\(?(?:code\\s*)?(?:8|10|14|b|eb|c1|ec|a)\\)?)?(?:\\s+(?:is\\s+essential|required|mandatory))?`;

  const leftDriverMatch = clean.match(
    new RegExp(`^(${driverPrefix})\\s+(?:and|&|with|\\+|,)\\s+(.+)$`, 'i')
  );
  if (leftDriverMatch) {
    const left = leftDriverMatch[1].trim();
    const right = leftDriverMatch[2].trim();
    if (
      right.length >= 4 &&
      !/^(?:a\s+|valid\s+)?(?:prdp|pdp|professional\s+driving\s+permit|clean\s+driving\s+record|own\s+(?:vehicle|transport))\b/i.test(right)
    ) {
      return [left, ...splitCompoundRequirementClauses(right)];
    }
  }

  const rightDriverMatch = clean.match(
    /^(.+?)\s+(?:and|&|,)\s+((?:(?:a|an|valid|current|unendorsed|clean|sa|south\s+african)\s+)*(?:code\s*(?:8|10|14|b|eb|c1|ec|a)\s+)?driver'?s?\s*licen[cs]e.*)$/i
  );
  if (rightDriverMatch) {
    const left = rightDriverMatch[1].trim();
    const right = rightDriverMatch[2].trim();
    if (left.length >= 4 && !/\b(?:valid|south\s+african|current|clean)\s*$/i.test(left)) {
      return [...splitCompoundRequirementClauses(left), right];
    }
  }

  const cumulativeParts = splitCumulativeQualificationClauses(clean);
  if (cumulativeParts.length > 1) {
    return cumulativeParts.flatMap((cp) => {
      const subClean = cp.trim();
      return subClean === clean ? [subClean] : splitCompoundRequirementClauses(subClean);
    });
  }

  return [clean];
}

/**
 * Returns a canonical synonym key for requirement cross-referencing & deduplication,
 * ensuring phrases like "red seal trade test" & "trade test", or
 * "Valid South African Driver's Licence" & "A valid driver's license is essential",
 * resolve to the same key so only the FIRST occurrence is retained.
 */
export function getRequirementSynonymKey(raw: string): string {
  const clean = String(raw || '').replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const low = clean.toLowerCase();

  // 1. Driver's licence synonyms
  if (/\b(?:driver'?s?\s*licen[cs]e|driving\s*licen[cs]e)\b/i.test(low)) {
    const prdpSuffix = /\b(?:prdp|pdp|professional\s+driving\s+permit)\b/i.test(low) ? '+prdp' : '';
    if (/\b(code\s*14|\bec1?\b)\b/i.test(low)) return `syn:driver_licence:code14${prdpSuffix}`;
    if (/\b(code\s*10|\bc1\b)\b/i.test(low)) return `syn:driver_licence:code10${prdpSuffix}`;
    if (/\b(code\s*8|\beb\b|code\s*b)\b/i.test(low)) return `syn:driver_licence:${/\beb\b/i.test(low) ? 'code8eb' : 'code8b'}${prdpSuffix}`;
    if (/\b(code\s*a|motorcycle)\b/i.test(low)) return `syn:driver_licence:codea`;
    return `syn:driver_licence:generic${prdpSuffix}`;
  }

  // 2. Red Seal Trade Test / Trade Test synonyms
  if (/\b(?:red\s*seal\s*)?trade\s*test(?:\s+certificate)?\b/i.test(low) && low.length <= 95) {
    const tradeSpec = low.match(/\b(electrician|electrical|millwright|fitter|turner|boilermaker|welder|diesel\s*mechanic|mechanic|plumber|carpenter|rigger|instrumentation)\b/i);
    return tradeSpec ? `syn:trade_test:${tradeSpec[1].toLowerCase().replace(/\s+/g, '_')}` : 'syn:trade_test:general';
  }

  // 3. Statutory registrations (canonical per council)
  if (/\b(?:sanc|south\s+african?\s+nursing\s+council)\b/i.test(low) && !/\b(years?|yrs?|experience|r\.?\s*425|diploma|degree)\b/i.test(low)) {
    return 'syn:reg:sanc';
  }
  if (/\b(?:hpcsa|health\s+professions\s+council)\b/i.test(low) && !/\b(years?|yrs?|experience|bds|bchd|mbchb|degree)\b/i.test(low)) {
    return 'syn:reg:hpcsa';
  }
  if (/\b(?:sapc|pharmacy\s+council)\b/i.test(low) && !/\b(years?|yrs?|experience|bpharm|degree)\b/i.test(low)) {
    return 'syn:reg:sapc';
  }
  if (/\bpsira\b/i.test(low)) {
    const g = low.match(/\bgrade\s*([a-e])\b/i);
    return g ? `syn:reg:psira_${g[1]}` : 'syn:reg:psira';
  }
  if (/\bsaica\b|ca\s*\(\s*sa\s*\)/i.test(low) && !/\b(degree|bcom|honours|cta)\b/i.test(low)) return 'syn:reg:saica';
  if (/\bsaipa\b/i.test(low)) return 'syn:reg:saipa';
  if (/\becsa\b/i.test(low)) return 'syn:reg:ecsa';
  if (/\bsacpcmp\b/i.test(low)) return 'syn:reg:sacpcmp';
  if (/\bsace\b/i.test(low)) return 'syn:reg:sace';
  if (/\bsacssp\b/i.test(low) && !/\b(years?|yrs?|experience|degree|bachelor)\b/i.test(low)) return 'syn:reg:sacssp';

  // 4. Matric / Grade 12 standalone synonyms
  if (
    /\b(grade\s*12|matric|nsc|national\s+senior\s+certificate|senior\s+certificate)\b/i.test(low) &&
    !/\b(diploma|degree|bachelor|r\.?\s*425|higher\s+certificate|nated|n[4-6])\b/i.test(low) &&
    low.length <= 75
  ) {
    return 'syn:qual:matric';
  }

  // 5. Criminal record / Citizenship / Computer literacy
  if (/\b(?:clean|no)\s+criminal\s+record\b/i.test(low)) return 'syn:compliance:criminal_record';
  if (/\bsouth\s+african\s+citizen/i.test(low) && low.length <= 70) return 'syn:compliance:sa_citizen';
  if (/^(?:proficiency\s+in\s+|basic\s+|good\s+)?computer\s+litera(?:cy|te)$/i.test(low)) return 'syn:skill:computer_literacy';

  const stripped = low
    .replace(/\b(?:a|an|the|is|are|essential|mandatory|required|requisite|valid|current|active|south|african|certificate|proof|of|in|with)\b/g, ' ')
    .replace(/[^a-z0-9]/g, '');
  return stripped || low.replace(/[^a-z0-9]/g, '');
}

/**
 * Deduplicates a list of requirements across exact duplicates and synonymous phrases
 * (e.g. "red seal trade test" & "trade test", or "Valid South African Driver's Licence" & "A valid driver's license is essential"),
 * strictly keeping ONLY the FIRST occurrence.
 */
export function dedupeSynonymousRequirements(items: string[]): string[] {
  const out: string[] = [];
  const seenKeys = new Set<string>();
  let hasAnyDriverLicence = false;
  let hasSpecificTradeTest = false;

  for (const raw of items) {
    const clean = String(raw || '').trim();
    if (!clean) continue;
    const key = getRequirementSynonymKey(clean);
    if (!key) continue;

    if (key.startsWith('syn:driver_licence:generic') && hasAnyDriverLicence) {
      continue;
    }
    if (key === 'syn:trade_test:general' && hasSpecificTradeTest) {
      continue;
    }
    if (seenKeys.has(key)) continue;

    seenKeys.add(key);
    if (key.startsWith('syn:driver_licence:')) hasAnyDriverLicence = true;
    if (key.startsWith('syn:trade_test:')) hasSpecificTradeTest = true;
    out.push(clean);
  }
  return out;
}

/**
 * Splits paragraphs, bulleted lines, and prose blocks into individual sentences separately
 * (never leaving multi-sentence requirement paragraphs merged together).
 */
export function splitParagraphIntoSentences(rawText: string): string[] {
  const normalized = String(rawText || '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const out: string[] = [];

  for (const rawLine of lines) {
    const strippedLine = rawLine
      .replace(/\b(?:enquiries|contact\s+person|for\s+(?:further\s+)?enquiries)\s*[:–—-].*$/i, '')
      .trim();
    if (!strippedLine || CONTACT_OR_EMAIL_RE.test(strippedLine)) continue;

    // Split bullet markers and compound "and a Postgraduate/Diploma/Degree" clauses
    const bulletParts = strippedLine.split(
      /(?=\s*[•▪►·]\s*)|\s+and\s+(?=(?:a|an|completed)\s+(?:post[\s-]?basic|postgraduate|diploma|degree|honours|masters|doctorate))/i
    );

    for (const bp of bulletParts) {
      const protectedText = protectAbbreviationDots(bp);
      const sentenceParts = protectedText.split(/(?<=[.?!])\s+|;\s+/);
      for (const sp of sentenceParts) {
        const restored = restoreProtectedDots(sp)
          .replace(/^[\s•\-*·▪►]+/, '')
          .replace(/^\d+[.)]\s*/, '')
          .replace(/\s+/g, ' ')
          .trim();
        if (restored.length >= 4 && !CONTACT_OR_EMAIL_RE.test(restored)) {
          for (const sub of splitCompoundRequirementClauses(restored)) {
            if (sub.length >= 4 && !CONTACT_OR_EMAIL_RE.test(sub)) {
              out.push(sub);
            }
          }
        }
      }
    }
  }
  return out;
}

export const PARSE_REQUIREMENT_HEADING_RE =
  /^(?:minimum\s+|min\.?\s+|essential\s+|mandatory\s+|basic\s+|core\s+|entry\s+|job\s+|role\s+|position\s+|key\s+|formal\s+|specific\s+|applicant\s+|candidate\s+)?(?:requirements?|qualifications?(?:\s*(?:&|and)\s*(?:experience|skills|attributes|competencies))?|prerequisites?|pre[\s-]?requisites?|must[\s-]?haves?|eligibility(?:\s+criteria)?|credentials?|education(?:\s*(?:&|and)\s*(?:experience|training))?|academic\s+(?:requirements?|background|qualifications?)|selection\s+criteria|person\s+specification|person\s+profile|what\s+you(?:'ll|\s+will)?\s+(?:need|bring|must\s+have)|what\s+we(?:'re|\s+are)\s+looking\s+for|who\s+you\s+are|your\s+(?:profile|background|qualifications?|skills|experience)|you\s+(?:must\s+)?have|candidates?\s+must(?:\s+(?:have|possess|meet))?|applicants?\s+must(?:\s+(?:have|possess|meet))?|knowledge,?\s*skills?\s*(?:&|and)\s*(?:experience|qualifications?|competencies)|skills?\s*(?:&|and)\s*(?:experience|qualifications?|competencies|abilities)|required\s+(?:qualifications?|skills?|experience|credentials?)|mandatory\s+criteria|essential\s+criteria|ideal\s+(?:candidate|applicant)|core\s+competencies)\s*[:–—-]?$/i;

export const PARSE_ADVANTAGEOUS_HEADING_RE =
  /^(?:added\s+advantage|advantageous(?:\s+requirements?)?|preferred(?:\s+(?:requirements?|qualifications?|skills?|experience))?|desirable(?:\s+(?:requirements?|criteria|skills?))?|desired(?:\s+(?:requirements?|qualifications?|skills?))?|nice[\s-]+to[\s-]+haves?|bonus(?:\s+(?:points|skills))?|recommended(?:\s+qualifications?)?)\s*[:–—-]?$/i;

export const PARSE_EXIT_HEADING_RE =
  /^(?:key\s+|main\s+|primary\s+|core\s+|role\s+|position\s+)?(?:responsibilities|duties|what\s+you(?:'ll|\s+will)\s+do|day[\s-]+to[\s-]+day|your\s+(?:mission|role|impact|day)|key\s+deliverables|key\s+performance\s+areas|kpas?|accountabilities|job\s+purpose|purpose\s+of\s+(?:the\s+)?(?:role|post|job)|overview|about\s+(?:the\s+(?:role|job|position|company|organisation|organization)|us)|what\s+we\s+offer|benefits|perks|compensation|remuneration|salary|why\s+(?:join|work)|enquiries|contact(?:\s+person|\s+details)?|how\s+to\s+apply|application\s+process|notes?|please\s+note|closing\s+date|equal\s+opportunity|employment\s+equity)\s*[:–—-]?$/i;

function stripHeadingFormatting(rawLine: string): string {
  return String(rawLine || '')
    .replace(/^[\s#*•\-_·▪►]+/, '')
    .replace(/[*_#]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const LEADING_REQ_PREFIX_RE =
  /^(?:minimum\s+requirements?|min\.?\s+requirements?|prerequisites?|pre[\s-]?requisites?|must[\s-]?haves?|essential\s+requirements?|mandatory\s+requirements?|requirements?|qualifications?|eligibility(?:\s+criteria)?)\s*[:–—-]\s*/i;

const GENERIC_STALE_TEXT_RE =
  /^(?:see official|qualifications and specific job requirements are unclear|open the official|click apply|apply directly)/i;

/**
 * Finds paragraphs and bullets under requirement headings (Minimum Requirements, Prerequisites,
 * Must Have, etc.) and parses EVERY sentence separately without LLM deduction.
 */
export function extractHeadingRequirementSentences(rawText: string): {
  requirementSentences: string[];
  advantageousSentences: string[];
  responsibilitySentences: string[];
  foundExplicitHeading: boolean;
} {
  const normalized = String(rawText || '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const requirementSentences: string[] = [];
  const advantageousSentences: string[] = [];
  const responsibilitySentences: string[] = [];
  let foundExplicitHeading = false;

  const pushSentence = (target: string[], rawSent: string) => {
    const clean = cleanScreeningQuestionLine(rawSent.replace(LEADING_REQ_PREFIX_RE, ''));
    if (
      clean.length < 4 ||
      BOILERPLATE_SENTENCE_RE.test(clean) ||
      CONTACT_OR_EMAIL_RE.test(clean) ||
      GENERIC_STALE_TEXT_RE.test(clean) ||
      PARSE_REQUIREMENT_HEADING_RE.test(clean) ||
      PARSE_ADVANTAGEOUS_HEADING_RE.test(clean) ||
      PARSE_EXIT_HEADING_RE.test(clean)
    ) {
      return;
    }
    const lower = clean.toLowerCase();
    if (!target.some((x) => x.toLowerCase() === lower)) {
      target.push(clean);
    }
  };

  let mode: 'none' | 'req' | 'adv' | 'resp' | 'other' = 'none';

  for (const rawLine of lines) {
    const trimmed = stripHeadingFormatting(rawLine);
    if (!trimmed) continue;

    // Check inline "Heading: body..." on single line
    const colonMatch = trimmed.match(/^([^:–—-]{2,64}?)\s*[:–—]\s+(.+)$/);
    if (colonMatch) {
      const possibleHeading = stripHeadingFormatting(colonMatch[1]);
      const restAfter = colonMatch[2].trim();
      if (PARSE_ADVANTAGEOUS_HEADING_RE.test(possibleHeading)) {
        mode = 'adv';
        for (const s of splitParagraphIntoSentences(restAfter)) {
          pushSentence(advantageousSentences, s);
        }
        continue;
      }
      if (PARSE_REQUIREMENT_HEADING_RE.test(possibleHeading)) {
        mode = 'req';
        foundExplicitHeading = true;
        for (const s of splitParagraphIntoSentences(restAfter)) {
          pushSentence(requirementSentences, s);
        }
        continue;
      }
      if (PARSE_EXIT_HEADING_RE.test(possibleHeading)) {
        const isResp = /responsibilit|duties|what\s+you(?:'ll|\s+will)\s+do|deliverables|kpas?|accountabilities/i.test(possibleHeading);
        mode = isResp ? 'resp' : 'other';
        if (isResp) {
          for (const s of splitParagraphIntoSentences(restAfter)) {
            pushSentence(responsibilitySentences, s);
          }
        }
        continue;
      }
    }

    // Check standalone heading line
    if (PARSE_ADVANTAGEOUS_HEADING_RE.test(trimmed)) {
      mode = 'adv';
      continue;
    }
    if (PARSE_REQUIREMENT_HEADING_RE.test(trimmed)) {
      mode = 'req';
      foundExplicitHeading = true;
      continue;
    }
    if (PARSE_EXIT_HEADING_RE.test(trimmed)) {
      const isResp = /responsibilit|duties|what\s+you(?:'ll|\s+will)\s+do|deliverables|kpas?|accountabilities/i.test(trimmed);
      mode = isResp ? 'resp' : 'other';
      continue;
    }

    if (mode === 'req') {
      for (const s of splitParagraphIntoSentences(rawLine)) {
        pushSentence(requirementSentences, s);
      }
    } else if (mode === 'adv') {
      for (const s of splitParagraphIntoSentences(rawLine)) {
        pushSentence(advantageousSentences, s);
      }
    } else if (mode === 'resp') {
      for (const s of splitParagraphIntoSentences(rawLine)) {
        pushSentence(responsibilitySentences, s);
      }
    }
  }

  return {
    requirementSentences,
    advantageousSentences,
    responsibilitySentences,
    foundExplicitHeading,
  };
}

export function splitCandidateClauses(rawText: string): string[] {
  const sentences = splitParagraphIntoSentences(rawText);
  return sentences
    .map((sp) => cleanScreeningQuestionLine(sp.replace(LEADING_REQ_PREFIX_RE, '')))
    .filter(
      (cleaned) =>
        cleaned.length >= 4 &&
        !BOILERPLATE_SENTENCE_RE.test(cleaned) &&
        !CONTACT_OR_EMAIL_RE.test(cleaned) &&
        !GENERIC_STALE_TEXT_RE.test(cleaned) &&
        !PARSE_REQUIREMENT_HEADING_RE.test(cleaned) &&
        !PARSE_ADVANTAGEOUS_HEADING_RE.test(cleaned) &&
        !PARSE_EXIT_HEADING_RE.test(cleaned)
    );
}

const EXCLUDE_NON_EDUCATION_LINE_RE =
  /^(?:see official|qualifications and specific|click apply|apply directly|no formal education|unclear|not specified|enquiries|contact person)/i;

function classifyClauseTiers(clause: string): Array<{ tier: QualificationTierKey; isOrFloor: boolean }> {
  if (!clause || CONTACT_OR_EMAIL_RE.test(clause)) return [];
  // Remove honorific names/initials (e.g., "Ms. M.A. Ngobeni", "Dr. B.K. Mokoena") and emails before checking tiers
  const withoutNamesOrGrades = stripPostAndSalaryGrades(clause)
    .replace(HONORIFIC_PERSON_RE, ' ')
    .replace(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const s = withoutNamesOrGrades.toLowerCase();
  if (!s || EXCLUDE_NON_EDUCATION_LINE_RE.test(s)) return [];
  const hits: Array<{ tier: QualificationTierKey; isOrFloor: boolean }> = [];

  const hasDiplomaOrDegree =
    /\b(?:national\s+)?diploma\s*(?:\/|\bor\b)\s*(?:a\s+)?(?:university\s+|bachelor'?s?\s+)?degree\b|\b(?:university\s+|bachelor'?s?\s+)?degree\s*(?:\/|\bor\b)\s*(?:a\s+)?(?:national\s+)?diploma\b/i.test(s);

  if (/\b(doctorate|doctoral|\bphd\b|\bd\.?\s*phil\b|\bdba\b|\bd\.?\s*eng\b|\bll\.?\s*d\b|nqf\s*(?:level\s*)?10)\b/.test(s)) {
    hits.push({ tier: 'doctorate', isOrFloor: false });
  }
  if (
    /\b(master'?s(?:\s+degree|\s+in\b|\s+of\b)?|master\s+of\s+(?:arts|science|commerce|business|education|laws|nursing|public|medicine)|msc\b|mcom\b|mba\b|meng\b|m\.?\s*tech\b|mmed\b|llm\b|m\.?\s*ed\b|nqf\s*(?:level\s*)?9)\b/.test(s) ||
    /\bm\.?\s*a\.?\s+(?:degree\b|in\s+[a-z]{3,})/i.test(s)
  ) {
    hits.push({ tier: 'masters', isOrFloor: false });
  }
  if (/\b(honours|b\.?\s*hons|bachelor\s*\(?hons\)?|cta\b|ca\s*\(\s*sa\s*\)|chartered\s+accountant)\b/.test(s)) {
    hits.push({ tier: 'honours', isOrFloor: false });
  }
  if (
    /\b(postgraduate\s+(?:diploma|certificate|qualification)|post[\s-]?graduate\s+(?:diploma|certificate|qualification)|pgdip|pgce|mbchb|bds|bchd|bachelor\s+of\s+dental\s+surgery|bachelor\s+of\s+medicine|nqf\s*(?:level\s*)?8)\b/.test(s)
  ) {
    hits.push({ tier: 'postgraduate', isOrFloor: false });
  }

  if (hasDiplomaOrDegree) {
    hits.push({ tier: 'diploma', isOrFloor: true });
  } else {
    if (
      /\b(advanced\s+diploma|adv\s*dip|bachelor(?:'?s)?(?:\s+degree)?|\bbcom\b|\bbsc\b|\bbeng\b|\bbtech\b|\bllb\b|\bbcur\b|\bbadmin\b|\bbdt\b|\bboh\b|\bbcmp\b|\bbphysio\b|\bboptom\b|\bbpharm\b|university\s+degree|nqf\s*(?:level\s*)?7|\bdegree\b)\b/.test(s) &&
      !/\bpost[\s-]?graduate\b|\bmaster'?s\b|\bhonours\b|\bdoctorate\b|\bmbchb\b|\bbds\b|\bbchd\b/.test(s.replace(/\bbachelor(?:'?s)?(?:\s+degree)?\b/g, ''))
    ) {
      hits.push({ tier: 'degree', isOrFloor: false });
    }
    if (
      /\b(national\s+diploma|ndip|post[\s-]?basic\s+diploma|3[\s-]?year\s+diploma|nated\s*n5\s*[-–]\s*n6|n6\s+diploma|red\s*seal|artisan\s+trade\s+test|nqf\s*(?:level\s*)?6|\bdiploma\b|government\s+notice\s*(?:r\.?\s*)?425|\br\.?\s*425\b)\b/.test(s) &&
      !/\b(postgraduate\s+diploma|pgdip|advanced\s+diploma)\b/.test(s)
    ) {
      hits.push({ tier: 'diploma', isOrFloor: false });
    }
  }

  if (
    /\b(higher\s*certificate|nated\s*n4|\bn4\b|qcto\s*(?:occupational\s+)?certificate|post[\s-]?matric\s+(?:certificate|qualification)|tertiary\s+(?:certificate|qualification)|accredited\s+(?:tertiary\s+)?certificate|nqf\s*(?:level\s*)?5)\b/.test(s) &&
    !/\b(senior\s+certificate|matric|grade\s*12|nsc|n3\b)\b/.test(s)
  ) {
    hits.push({ tier: 'tertiary', isOrFloor: false });
  } else if (
    /\bncv\s*(?:level\s*)?4\b/.test(s) &&
    !/\b(grade\s*12|matric|nsc|senior\s+certificate|nated\s*n3|\bn3\b)\b/.test(s)
  ) {
    hits.push({ tier: 'tertiary', isOrFloor: false });
  }

  // Avoid emitting redundant Grade 12 / High School tier when the SAME clause is already a composite post-school R425/Diploma/Degree requirement
  const alreadyHasPostSchoolInSameClause = hits.some((h) => h.tier === 'diploma' || h.tier === 'degree');
  if (
    !alreadyHasPostSchoolInSameClause &&
    /\b(grade\s*12|matric|nsc\b|national\s+senior\s+certificate|senior\s+certificate|standard\s*10|std\.?\s*10|high\s+school|nated\s*n3|\bn3\b|ncv\s*(?:level\s*)?4)\b/.test(s) &&
    !/\bhigher\s+certificate\b/.test(s)
  ) {
    hits.push({ tier: 'high_school', isOrFloor: false });
  }

  return hits;
}

const EXPERIENCE_LINE_RE =
  /\b(\d+\+?(?:\s*[-–to]+\s*\d+)?\s*(?:years?|yrs?)(?:\s+of)?(?:\s+[a-z-]+){0,7}\s+(?:experience|in\s+nursing|after\s+registration)|experience\s+(?:in|with|of|within|working|managing|supervising|leading|handling|after\s+registration)|minimum\s+of\s+\d+\s*(?:years?|yrs?)|proven\s+(?:experience|ability|track\s+record)|track\s+record\s+(?:in|of|delivering|managing)|previous(?:ly)?\s+(?:experience|managed|supervised|worked|employment)|prior\s+(?:experience|exposure|background)|background\s+in|hands[- ]on\s+(?:experience|exposure)|work\s+history)\b/i;

const COMPETENCY_SIGNAL_RE =
  /\b(skill|competen|proficiency|proficient|knowledge\s+of|understanding\s+of|legislation|act\b|policy|system|software|excel|word|sap|erp|pastel|sage|coding|programming|reconcil|report|audit|supervis|clinical|patient|admin|registry|filing|records|dispatch|maintenance|inspection|triage|management|analysis|drafting|negotiation|procurement)\b/i;

export const CULTURE_VALUES_RE =
  /\b(team\s*work|team\s*player|collaborat|integrity|honest|ethic|accountab|resilien|adaptab|flexib|empathy|compassion|patient[- ]centric|service\s+excellence|batho\s+pele|values|culture|communication\s+skill|interpersonal|attention\s+to\s+detail|self[- ]motivated|initiative|deadline|pressure|work\s+ethic|punctual|reliable|trustworth|diversity|inclusion|leadership\s+style|problem[- ]solving|time\s+management)\b/i;

const MANDATORY_NON_QUAL_LINE_RE =
  /\b(must\s+(?:have|hold|possess|be\s+registered|be\s+in\s+possession)|mandatory|essential\s+(?:requirement|criteria)|compulsory|prerequisite|strictly\s+required|minimum\s+(?:requirement|of\s+\d+\s*(?:years?|yrs?))|registered\s+with\s+(?:sanc|hpcsa|sapc|psira|ecsa|saica|saipa|sace|lpc|sacpcmp)|valid\s+(?:code\s*(?:8|10|14|b|eb|c1|ec)\s+)?driver'?s?\s*licen[cs]e|prdp|red\s*seal|trade\s*test|samtrac|comsoc|working\s+at\s+heights|forklift\s+licen[cs]e)\b/i;

const ADMIN_APPLICATION_INSTRUCTION_RE =
  /\b(z83|application\s+form|certified\s+cop(?:y|ies)|updated\s+cv|curriculum\s+vitae|attach\s+your|closing\s+date|late\s+applications|hand[- ]deliver|submit\s+to)\b/i;

const CLIENT_NON_EXEC_SUPPORT_RE =
  /\b(executive\s+assistant|personal\s+assistant|office\s+assistant|admin(?:istrative)?\s+assistant|admin(?:istration)?\s+clerk|registry\s+clerk|data\s+capturer|receptionist|switchboard|cashier|teller|cleaner|messenger|general\s+worker|driver|chauffe?ur|security\s+guard|security\s+officer|intern\b|internship|learnership|apprentice|student\b|volunteer|enrolled\s+nurse|auxiliary\s+nurse|nursing\s+assistant|assistant\s+nurse|staff\s+nurse|store\s+manager|shop\s+manager|restaurant\s+manager|shift\s+manager|shift\s+supervisor)\b/i;

function inferClientExpectedRoleMinOrder(title: string): {
  minOrder: 3 | 4 | 5 | 6;
  minNqf: number;
  defaultQualLabel: string;
} | null {
  const clean = stripPostAndSalaryGrades(title);
  if (!clean || CLIENT_NON_EXEC_SUPPORT_RE.test(clean)) return null;
  if (
    /\b(chief\s+executive(?:\s+officer)?|\bceo\b|\bcfo\b|\bcoo\b|\bcto\b|\bcio\b|\bchro\b|\bcmo\b|chief\s+financial\s+officer|chief\s+operating\s+officer|chief\s+information\s+officer|chief\s+director|director[-\s]?general|deputy\s+director[-\s]?general|head\s+of\s+department|\bhod\b|head\s+of\s+(?:finance|operations|hr|human\s+resources|legal|it|ict|engineering|clinical|medical|nursing)|managing\s+director|executive\s+director|executive\s+officer|executive\s+manager|municipal\s+manager|city\s+manager|hospital\s+ceo|general\s+manager|vice\s+president|deputy\s+vice\s+chancellor)\b/i.test(
      clean
    )
  ) {
    return {
      minOrder: 4,
      minNqf: 7,
      defaultQualLabel: 'Bachelor of Business Administration / Public Administration / BCom (NQF 7–9)',
    };
  }
  if (
    /\b(medical\s+officer|medical\s+specialist|medical\s+practitioner|surgeon|dentist|dental\s+specialist|orthodontist|maxillofacial|pharmacist|attorney|advocate|legal\s+advisor|legal\s+counsel|chartered\s+accountant|actuary|psychologist|social\s+worker|physiotherapist|occupational\s+therapist|optometrist|speech\s+therapist|audiologist|dietitian|civil\s+engineer|electrical\s+engineer|mechanical\s+engineer|chemical\s+engineer|structural\s+engineer|industrial\s+engineer|architect\b|chief\s+engineer|engineering\s+manager|finance\s+manager|financial\s+manager|financial\s+controller|audit\s+manager|compliance\s+manager|risk\s+manager|it\s+manager|ict\s+manager|hr\s+manager|human\s+resources?\s+manager|supply\s+chain\s+manager|procurement\s+manager|senior\s+manager|deputy\s+director|assistant\s+director|director\b|school\s+principal|deputy\s+principal|dental\s+therapist|oral\s+hygienist|clinical\s+associate|radiographer)\b/i.test(
      clean
    )
  ) {
    return {
      minOrder: 4,
      minNqf: 7,
      defaultQualLabel: "Relevant Bachelor's Degree / Professional Qualification (NQF 7–8)",
    };
  }
  if (
    /\b(operational\s+manager|operations\s+manager|unit\s+manager|facility\s+manager|area\s+manager|nursing\s+service\s+manager|clinical\s+manager|project\s+manager|programme\s+manager|program\s+manager|plant\s+manager|superintendent|accountant|auditor|lecturer|teacher|educator|registered\s+nurse|professional\s+nurse|quantity\s+surveyor|software\s+engineer|software\s+developer|systems\s+analyst|data\s+scientist|industrial\s+psychologist)\b/i.test(
      clean
    )
  ) {
    return {
      minOrder: 3,
      minNqf: 6,
      defaultQualLabel: "Relevant National Diploma / Bachelor's Degree (NQF 6–7)",
    };
  }
  return null;
}

function nqfLevelToTierKey(nqfLevel: number): QualificationTierKey {
  if (nqfLevel >= 10) return 'doctorate';
  if (nqfLevel === 9) return 'masters';
  if (nqfLevel === 8) return 'postgraduate';
  if (nqfLevel === 7) return 'degree';
  if (nqfLevel === 6) return 'diploma';
  if (nqfLevel === 5) return 'tertiary';
  return 'high_school';
}

const HARD_PREREQ_ANCHOR_RE =
  /\b(grade\s*1[0-2]|matric|nsc\b|national\s+senior\s+certificate|senior\s+certificate|nated\s*n[1-6]|ncv\s*(?:level\s*)?[2-4]|higher\s+certificate|national\s+diploma|diploma|bachelor|degree|honours|masters|doctorate|phd|nqf\s*(?:level\s*)?\d+|sanc|south\s+african?\s+nursing\s+council|hpcsa|sapc|psira|ecsa|saica|saipa|sace|sacssp|sacpcmp|sacnasp|ahpcsa|plato|sagc|lpc|admitted\s+(?:attorney|advocate)|driver'?s?\s*licen[cs]e|prdp|code\s*(?:8|10|14|b|eb|c1|ec)|red\s*seal|trade\s*test|\d+\+?\s*(?:years?|yrs?)|minimum\s+(?:of\s+)?\d+|criminal\s+record|clear\s+record|sa\s+citizen|south\s+african\s+citizen)\b/i;

export const MIN_REQ_NOISE_HEADING_RE =
  /^(?:person\s+profile|candidate\s+profile|job\s+profile|role\s+profile|competency\s+profile|key\s+competencies|core\s+competencies|functional\s+competencies|technical\s+competencies|behavio(?:u)?ral\s+competencies|personal\s+attributes|attributes|aptitudes(?:\s*(?:&|and)\s*values)?|technical\s+skills|skills\s+required|skills\s*(?:&|and)\s*competencies|knowledge\s*(?:&|and)\s*skills|minimum\s+requirements?|prerequisites?|must\s+haves?)\s*[:–—-]?$/i;

const FORMAL_QUALIFICATION_TEXT_RE =
  /\b(saqa\s*(?:id|qual)|nqf\s*(?:level\s*)?(?:10|[1-9])\b|formal\s+qualification|tertiary\s+qualification|academic\s+qualification|recogni[sz]ed\s+qualification|accredited\s+qualification|undergraduate\s+qualification|postgraduate\s+qualification|post[\s-]?basic\s+qualification)\b/i;

export function isQualificationRequirementItem(clause: string): boolean {
  const clean = String(clause || '').trim();
  if (!clean || MIN_REQ_NOISE_HEADING_RE.test(clean) || CONTACT_OR_EMAIL_RE.test(clean)) return false;
  if (classifyClauseTiers(clean).length > 0) return true;
  return FORMAL_QUALIFICATION_TEXT_RE.test(clean);
}

export function isolateQualificationsFromMinimumRequirements(clauses: string[]): string[] {
  if (!Array.isArray(clauses) || clauses.length === 0) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of clauses) {
    const clean = String(raw || '').trim();
    if (!clean || MIN_REQ_NOISE_HEADING_RE.test(clean)) continue;
    if (!isQualificationRequirementItem(clean)) continue;
    const norm = clean.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(clean);
  }
  return out;
}

const CROSS_REF_STOPWORDS_RE =
  /^(?:and|or|the|of|in|to|for|with|on|at|by|an|a|be|is|are|as|into|from|must|have|hold|possess|required|strong|excellent|good|sound|proven|demonstrated|working|practical|relevant|ability|skills?|skill|knowledge|understanding|proficiency|proficient|competenc(?:y|ies)|experience|level|levels|literacy|detail)$/;

function normalizeCrossRefStem(tok: string): string {
  let t = tok.toLowerCase().trim();
  if (!t) return '';
  if (t === 'microsoft') return 'ms';
  if (/^manag(?:erial|ement|ing|er)?$/.test(t)) return 'manag';
  if (/^analyt(?:ical|ics)?$|^analys(?:is|e)$/.test(t)) return 'analyt';
  if (/^communicat(?:ion|ions|ing|e)?$/.test(t)) return 'communicat';
  if (/^financ(?:ial|e|es)?$/.test(t)) return 'financ';
  if (/^account(?:ing|ant|ants|ability)?$/.test(t)) return 'account';
  if (/^supervis(?:ory|ing|ion|e)?$/.test(t)) return 'supervis';
  if (/^report(?:ing|s)?$/.test(t)) return 'report';
  if (/^legislat(?:ive|ion)?$/.test(t)) return 'legislat';
  if (/^organi[sz](?:ational|ation|ing|e)?$/.test(t)) return 'organis';
  if (/^interpersonal$/.test(t)) return 'interperson';
  if (t.length >= 6 && t.endsWith('ies')) return `${t.slice(0, -3)}y`;
  if (t.length >= 5 && t.endsWith('s') && !t.endsWith('ss')) return t.slice(0, -1);
  return t;
}

function tokenizeForCrossRef(text: string): string[] {
  return String(text || '')
    .toLowerCase()
    .replace(/\bmicrosoft\b/g, 'ms')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !CROSS_REF_STOPWORDS_RE.test(t))
    .map(normalizeCrossRefStem)
    .filter((t) => t.length >= 2);
}

function expandCrossRefItems(rawList: string[]): string[] {
  const expanded: string[] = [];
  for (const raw of rawList) {
    const clean = String(raw || '').trim();
    if (clean.length < 2) continue;
    expanded.push(clean);
    if (/[,/&;]|\band\b/i.test(clean) && clean.length <= 140) {
      const parts = clean
        .split(/\s*(?:,|\/|;|&|\band\b)\s*/i)
        .map((p) => p.trim())
        .filter((p) => p.length >= 3);
      for (const part of parts) {
        if (part.toLowerCase() !== clean.toLowerCase()) {
          expanded.push(part);
        }
      }
    }
  }
  return expanded;
}

export function isCompetencyOrAptitudeOverlap(
  requirementItem: string,
  competencies: string[] = [],
  aptitudes: string[] = [],
  skills: string[] = []
): boolean {
  const cleanItem = String(requirementItem || '').trim();
  if (!cleanItem) return false;
  const refs = expandCrossRefItems([...competencies, ...aptitudes, ...skills]);
  if (refs.length === 0) return false;

  // Never drop genuine statutory council, licence, formal qualification, or numeric minimum-years requirements
  if (HARD_PREREQ_ANCHOR_RE.test(cleanItem)) {
    return false;
  }

  const itemNorm = cleanItem.toLowerCase().replace(/\bmicrosoft\b/g, 'ms').replace(/[^a-z0-9]/g, '');
  const itemTokens = tokenizeForCrossRef(cleanItem);
  const allRefTokenList: string[] = [];

  for (const ref of refs) {
    const refNorm = ref.toLowerCase().replace(/\bmicrosoft\b/g, 'ms').replace(/[^a-z0-9]/g, '');
    if (!refNorm || refNorm.length < 3) continue;

    if (
      itemNorm === refNorm ||
      (refNorm.length >= 4 && (itemNorm.includes(refNorm) || refNorm.includes(itemNorm)))
    ) {
      return true;
    }

    const refTokens = tokenizeForCrossRef(ref);
    for (const rt of refTokens) allRefTokenList.push(rt);

    if (itemTokens.length > 0 && refTokens.length > 0) {
      const refTokenSet = new Set(refTokens);
      const matched = itemTokens.filter(
        (tok) =>
          refTokenSet.has(tok) ||
          refTokens.some((rt) => (tok.length >= 4 && rt.includes(tok)) || (rt.length >= 4 && tok.includes(rt)))
      );
      const itemCoverage = matched.length / itemTokens.length;
      const refCoverage = matched.length / refTokens.length;
      if (
        itemCoverage >= 0.55 ||
        (matched.length >= 2 && refCoverage >= 0.6) ||
        (matched.length >= 1 && itemCoverage >= 0.5 && refCoverage >= 0.5)
      ) {
        return true;
      }
    }
  }

  if (itemTokens.length > 0 && allRefTokenList.length > 0) {
    const combinedSet = new Set(allRefTokenList);
    const coveredCount = itemTokens.filter(
      (tok) =>
        combinedSet.has(tok) ||
        allRefTokenList.some((rt) => (tok.length >= 4 && rt.includes(tok)) || (rt.length >= 4 && tok.includes(rt)))
    ).length;
    if (coveredCount / itemTokens.length >= 0.6) {
      return true;
    }
  }

  return false;
}

export function excludeCompetenciesAndAptitudesFromRequirements(
  requirements: string[],
  competencies: string[] = [],
  aptitudes: string[] = [],
  skills: string[] = []
): string[] {
  if (!Array.isArray(requirements) || requirements.length === 0) return [];
  return requirements.filter((req) => {
    const clean = String(req || '').trim();
    if (!clean || MIN_REQ_NOISE_HEADING_RE.test(clean)) return false;
    return !isCompetencyOrAptitudeOverlap(clean, competencies, aptitudes, skills);
  });
}

/**
 * Pure Parse System:
 * Extracts the 4 structured sections + 8 sequential qualification prerequisite tiers +
 * mandatory requirements gate strictly from parsed sentences in the vacancy text
 * (without LLM deductions or title-based qualification inference).
 */
export function extractVacancyStructuredSections(vacancy: Partial<JobVacancy> & Record<string, any>): VacancyStructuredSections {
  const rawOriginal = String(vacancy.originalText || '').trim();
  const rawDescription = String(vacancy.description || '').trim();
  const rawReqsRaw = Array.isArray(vacancy.requirements)
    ? vacancy.requirements
    : Array.isArray(vacancy.requiredQualifications)
    ? vacancy.requiredQualifications
    : [];
  const rawReqs = rawReqsRaw
    .map((r) => String(r || '').trim())
    .filter((r) => r.length > 0 && !GENERIC_STALE_TEXT_RE.test(r) && !CONTACT_OR_EMAIL_RE.test(r));

  const rawResps = Array.isArray(vacancy.responsibilities)
    ? vacancy.responsibilities
    : Array.isArray(vacancy.duties)
    ? vacancy.duties
    : [];
  const rawSkills = [
    ...(Array.isArray(vacancy.skills) ? vacancy.skills : []),
    ...(Array.isArray(vacancy.requiredSkills) ? vacancy.requiredSkills : []),
    ...(Array.isArray(vacancy.preferredSkills) ? vacancy.preferredSkills : []),
    ...(Array.isArray(vacancy.niceToHaveSkills) ? vacancy.niceToHaveSkills : []),
    ...(Array.isArray(vacancy.domainCompetencies) ? vacancy.domainCompetencies : []),
    ...(Array.isArray(vacancy.skillsRequired) ? vacancy.skillsRequired : []),
    ...(Array.isArray(vacancy.extractedParameters?.skillsRequired?.hardAndTechnical)
      ? vacancy.extractedParameters.skillsRequired.hardAndTechnical
      : []),
    ...(Array.isArray(vacancy.extractedParameters?.skillsRequired?.toolsAndSoftware)
      ? vacancy.extractedParameters.skillsRequired.toolsAndSoftware
      : []),
    ...(Array.isArray(vacancy.extractedParameters?.skillsRequired?.regulatoryKnowledge)
      ? vacancy.extractedParameters.skillsRequired.regulatoryKnowledge
      : []),
    ...(Array.isArray(vacancy.deducedRequirements?.domainCompetencies)
      ? vacancy.deducedRequirements.domainCompetencies
      : []),
    ...(Array.isArray(vacancy.deducedRequirements?.skillsRequired)
      ? vacancy.deducedRequirements.skillsRequired
      : []),
  ];

  const isPlaceholderVal = (val: string) =>
    !val ||
    /^(unclear|not\s+specified|not\s+stated|not\s+explicitly\s+stated|not\s+required|n\/a|none|see\s+posting|see\s+official|see\s+deduced\s+requirements|experience\s+criteria\s+in\s+requirements)$/i.test(
      val.trim()
    );

  const rawMinQual = String(vacancy.minimumQualification || vacancy.educationRequired || '').trim();
  const rawExp = String(vacancy.experienceRequired || '').trim();
  const rawLic = String(vacancy.licenseRequired || '').trim();

  // Parse paragraphs & sentences directly under requirement headings (Minimum Requirements, Prerequisites, Must Have, etc.)
  const sourceCorpus = [rawOriginal, rawDescription].filter(Boolean).join('\n');
  const parsedHeadings = extractHeadingRequirementSentences(sourceCorpus);
  const splitExplicitReqSentences = splitCandidateClauses(rawReqs.join('\n'));

  const combinedReqSentences: string[] = [];
  const pushReqUnique = (s: string) => {
    const clean = cleanScreeningQuestionLine(s.replace(LEADING_REQ_PREFIX_RE, ''));
    if (!clean || clean.length < 4) return;
    if (
      BOILERPLATE_SENTENCE_RE.test(clean) ||
      CONTACT_OR_EMAIL_RE.test(clean) ||
      GENERIC_STALE_TEXT_RE.test(clean) ||
      MIN_REQ_NOISE_HEADING_RE.test(clean)
    ) {
      return;
    }
    const norm = clean.toLowerCase();
    if (!combinedReqSentences.some((x) => x.toLowerCase() === norm)) {
      combinedReqSentences.push(clean);
    }
  };
  for (const s of parsedHeadings.requirementSentences) pushReqUnique(s);
  for (const s of splitExplicitReqSentences) pushReqUnique(s);

  const advantageousSet = new Set(
    parsedHeadings.advantageousSentences.map((a) => a.toLowerCase().trim())
  );

  const collectedAdvList: string[] = [];
  const pushAdvantageousUnique = (txt: string) => {
    const clean = stripUnmatchedParentheses(cleanScreeningQuestionLine(txt));
    if (!clean || clean.length < 4 || BOILERPLATE_SENTENCE_RE.test(clean) || CONTACT_OR_EMAIL_RE.test(clean)) return;
    const norm = clean.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (norm && !collectedAdvList.some((x) => x.toLowerCase().replace(/[^a-z0-9]/g, '') === norm)) {
      collectedAdvList.push(clean);
    }
  };
  for (const advSent of parsedHeadings.advantageousSentences) {
    pushAdvantageousUnique(advSent);
  }

  const isLocalAdvantageous = (txt: string): boolean => isAdvantageousClause(txt, advantageousSet);

  const fullText = [
    rawOriginal,
    rawDescription,
    rawReqs.join('\n'),
    !isPlaceholderVal(rawMinQual) ? rawMinQual : '',
    !isPlaceholderVal(rawExp) ? rawExp : '',
    !isPlaceholderVal(rawLic) ? rawLic : '',
  ]
    .filter(Boolean)
    .join('\n');

  const allBodyClausesRaw = splitCandidateClauses(fullText);
  for (const c of [...combinedReqSentences, ...allBodyClausesRaw]) {
    if (isLocalAdvantageous(c)) {
      pushAdvantageousUnique(c);
    }
  }

  const bodyClauses = allBodyClausesRaw.filter(
    (c) => !isLocalAdvantageous(c)
  );

  // Use heading-parsed requirement sentences first; fall back to unheaded body clauses when no requirement section exists
  const activeReqClauses = (
    combinedReqSentences.length > 0 ? combinedReqSentences : bodyClauses
  ).filter((c) => !isLocalAdvantageous(c));

  // Track clauses that explicitly follow cumulative `plus` / ` + ` / distinct-credential `and`
  // so two credentials landing on the same tier require BOTH (AND) rather than either/or (OR).
  const cumulativeRightNorms = new Set<string>();
  for (const rawLine of [sourceCorpus, ...rawReqs].join('\n').split('\n')) {
    const lineClean = cleanScreeningQuestionLine(stripUnmatchedParentheses(rawLine));
    const cumParts = splitCumulativeQualificationClauses(lineClean);
    if (cumParts.length > 1) {
      for (let i = 1; i < cumParts.length; i++) {
        const strippedArt = cumParts[i].replace(/^(?:a|an|the)\s+/i, '').trim();
        for (const candidateNormSrc of [cumParts[i], strippedArt, distillToConciseBullet(cumParts[i], 'prereq')]) {
          const norm = String(candidateNormSrc || '').toLowerCase().replace(/[^a-z0-9]/g, '');
          if (norm.length >= 4) cumulativeRightNorms.add(norm);
        }
      }
    }
  }

  // Initialize 8 sequential tiers empty (auto-met by default unless stated)
  const tierMap = new Map<QualificationTierKey, PrerequisiteQualificationTier>();
  for (const meta of QUALIFICATION_TIERS) {
    tierMap.set(meta.key, {
      key: meta.key,
      label: meta.label,
      order: meta.order,
      stated: false,
      requirementText: null,
      additionalClauses: [],
      displayBullets: [],
      requiredOptionGroups: [],
      acceptedEquivalents: [],
      fieldKeywords: [],
    });
  }

  const cleanDirectMinQualParts =
    !isPlaceholderVal(rawMinQual) &&
    !/\b(?:business\s*&\s*operations|administration\s*&\s*operations|executive\s+officer\s*-)\b/i.test(rawMinQual)
      ? splitCompoundRequirementClauses(rawMinQual).map(cleanScreeningQuestionLine)
      : [];

  const qualSourceLines = [
    ...activeReqClauses,
    ...(activeReqClauses.length === 0 ? cleanDirectMinQualParts : []),
  ].filter(Boolean);

  for (const clause of qualSourceLines) {
    if (clause.length > 320 || CONTACT_OR_EMAIL_RE.test(clause)) continue;
    if (isAdvantageousClause(clause, advantageousSet)) {
      pushAdvantageousUnique(clause);
      continue;
    }
    const tierHits = classifyClauseTiers(clause);
    if (tierHits.length === 0) continue;

    const rawClauseNorm = clause.toLowerCase().replace(/[^a-z0-9]/g, '');
    const strippedClauseNorm = clause.replace(/^(?:a|an|the)\s+/i, '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const isCumulativeFromConjunction =
      cumulativeRightNorms.has(rawClauseNorm) || cumulativeRightNorms.has(strippedClauseNorm);

    // Detect discipline families strictly from the exact requirement clause (NEVER mixing job title)
    const fams = detectDisciplineFamilies(stripPostAndSalaryGrades(clause));

    for (const hit of tierHits) {
      const entry = tierMap.get(hit.tier)!;
      let expandedOptions: string[] = [];
      let conciseTierText = '';

      if (hit.tier === 'high_school') {
        const hsLabel = /\bnated\s*n3|\bn3\b/i.test(clause)
          ? 'NATED N3 Certificate'
          : /\bncv\s*(?:level\s*)?4\b/i.test(clause)
          ? 'NCV Level 4 Certificate'
          : /\bgrade\s*12\b/i.test(clause) && !/\b(?:matric|nsc\b|national\s+senior\s+certificate)\b/i.test(clause)
          ? 'Grade 12'
          : 'Grade 12 / Matric (NSC)';
        conciseTierText = distillToConciseBullet(hsLabel, 'prereq') || hsLabel;
        expandedOptions = [conciseTierText];
      } else {
        const distilledClause =
          distillToConciseBullet(clause, 'prereq')
            .replace(/^(?:grade\s*12|matric|nsc|national\s+senior\s+certificate)\s*(?:\/|\band\b|\bplus\b|\bwith\b|,)\s*(?:a\s+|an\s+)?/i, '')
            .trim() || clause;
        const expandedRaw = expandCompoundQualificationRequirements(clause)
          .map((item) =>
            stripUnmatchedParentheses(
              item.replace(/^(?:grade\s*12|matric|nsc|national\s+senior\s+certificate)\s*(?:\/|\band\b|\bplus\b|\bwith\b|,)\s*(?:a\s+|an\s+)?/i, '').trim()
            )
          )
          .filter(Boolean);
        expandedOptions = expandedRaw.length > 1 ? dedupeSynonymousRequirements(expandedRaw) : [];
        if (expandedOptions.length > 1) {
          conciseTierText = expandedOptions.join(' / ');
        } else if (expandedRaw.length === 1 && /\bnqf\s+level\s+\d+/i.test(expandedRaw[0]) && !SPECIFIC_CREDENTIAL_IN_PREFIX_RE.test(clause)) {
          conciseTierText = expandedRaw[0];
          expandedOptions = [expandedRaw[0]];
        } else {
          conciseTierText = distilledClause;
          expandedOptions = [distilledClause];
        }
      }

      if (!conciseTierText) continue;

      if (!entry.stated) {
        entry.stated = true;
        entry.requirementText = conciseTierText;
        entry.displayBullets = [...expandedOptions];
        entry.requiredOptionGroups = [expandedOptions];
        entry.acceptedEquivalents = [];
        entry.fieldKeywords = hit.tier === 'high_school' ? [] : fams.map((f) => f.family);
      } else if (entry.requirementText) {
        const existingNorm = entry.requirementText.toLowerCase().replace(/[^a-z0-9]/g, '');
        const newNorm = conciseTierText.toLowerCase().replace(/[^a-z0-9]/g, '');
        const existingFams = new Set(detectDisciplineFamilies(entry.requirementText).map((f) => f.family));
        const newFams = detectDisciplineFamilies(conciseTierText).map((f) => f.family);
        const introducesDistinctSpecialty = newFams.some((nf) => !existingFams.has(nf));
        const isDuplicateClause =
          existingNorm === newNorm ||
          existingNorm.includes(newNorm) ||
          newNorm.includes(existingNorm) ||
          (entry.displayBullets || []).some((db) => {
            const dbNorm = db.toLowerCase().replace(/[^a-z0-9]/g, '');
            return dbNorm === newNorm || (dbNorm.length >= 6 && (dbNorm.includes(newNorm) || newNorm.includes(dbNorm)));
          }) ||
          (entry.additionalClauses || []).some((ac) => {
            const acNorm = ac.toLowerCase().replace(/[^a-z0-9]/g, '');
            return acNorm === newNorm || acNorm.includes(newNorm) || newNorm.includes(acNorm);
          });

        if (!isDuplicateClause && hit.tier !== 'high_school' && (introducesDistinctSpecialty || isCumulativeFromConjunction)) {
          entry.additionalClauses = [...(entry.additionalClauses || []), conciseTierText].slice(0, 6);
          entry.displayBullets = dedupeSynonymousRequirements([
            ...(entry.displayBullets || []),
            ...expandedOptions,
          ]);
          const existingGroups = entry.requiredOptionGroups || [[entry.requirementText]];
          if (isCumulativeFromConjunction) {
            entry.requiredOptionGroups = [...existingGroups, expandedOptions];
          } else {
            // Non-cumulative alternative (e.g. bulleted options): append to OR group 0
            entry.requiredOptionGroups = [
              Array.from(new Set([...existingGroups[0], ...expandedOptions])),
              ...existingGroups.slice(1),
            ];
          }
          entry.fieldKeywords = Array.from(
            new Set([...(entry.fieldKeywords || []), ...newFams])
          );
        }
      }
    }
  }

  // If Diploma/Degree OR-floor already covers the exact same discipline family on Diploma tier,
  // avoid redundantly flagging Degree tier from duplicate lines
  const diplomaEntry = tierMap.get('diploma')!;
  const degreeEntry = tierMap.get('degree')!;
  if (
    diplomaEntry.stated &&
    degreeEntry.stated &&
    /\b(?:national\s+)?diploma\s*(?:\/|\bor\b)\s*(?:a\s+)?(?:university\s+|bachelor'?s?\s+)?degree\b/i.test(diplomaEntry.requirementText || '')
  ) {
    const dipFams = new Set(diplomaEntry.fieldKeywords || []);
    const degFams = degreeEntry.fieldKeywords || [];
    const sameSpecialtyOnly =
      degFams.length === 0 || degFams.every((df) => dipFams.has(df));
    if (sameSpecialtyOnly && !degreeEntry.additionalClauses?.length) {
      degreeEntry.stated = false;
      degreeEntry.requirementText = null;
      degreeEntry.additionalClauses = [];
      degreeEntry.displayBullets = [];
      degreeEntry.requiredOptionGroups = [];
      degreeEntry.acceptedEquivalents = [];
      degreeEntry.fieldKeywords = [];
    }
  }

  // Fallback check on explicit direct qualification field ONLY if no body/requirements clause matched
  const anyTierStated = Array.from(tierMap.values()).some((t) => t.stated);
  if (
    !anyTierStated &&
    !isPlaceholderVal(rawMinQual) &&
    !/\b(?:business\s*&\s*operations|administration\s*&\s*operations|executive\s+officer\s*-)\b/i.test(rawMinQual)
  ) {
    const fallbackParts = splitCompoundRequirementClauses(rawMinQual);
    for (const part of fallbackParts) {
      if (isAdvantageousClause(part, advantageousSet)) {
        pushAdvantageousUnique(part);
        continue;
      }
      const inferredHits = classifyClauseTiers(part);
      for (const hit of inferredHits) {
        const entry = tierMap.get(hit.tier)!;
        const expanded = expandCompoundQualificationRequirements(part);
        const text = expanded.length > 1 ? expanded.join(' / ') : (distillToConciseBullet(part, 'prereq') || part);
        if (!entry.stated) {
          entry.stated = true;
          entry.requirementText = text;
          entry.displayBullets = expanded.length > 0 ? expanded : [text];
          entry.requiredOptionGroups = [entry.displayBullets];
          const fams = detectDisciplineFamilies(stripPostAndSalaryGrades(part));
          entry.fieldKeywords = fams.map((f) => f.family);
          entry.acceptedEquivalents = [];
        }
      }
    }
  }

  // Deduplicate across all tiers to eliminate repetitive minimum qualifications
  const seenNormReqs = new Set<string>();
  for (const tierEntry of tierMap.values()) {
    if (!tierEntry.stated || !tierEntry.requirementText) continue;
    const reqNorm = tierEntry.requirementText.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (seenNormReqs.has(reqNorm)) {
      tierEntry.stated = false;
      tierEntry.requirementText = null;
      tierEntry.additionalClauses = [];
      tierEntry.displayBullets = [];
      tierEntry.requiredOptionGroups = [];
      tierEntry.acceptedEquivalents = [];
      tierEntry.fieldKeywords = [];
    } else {
      seenNormReqs.add(reqNorm);
      if (tierEntry.additionalClauses && tierEntry.additionalClauses.length > 0) {
        const uniqueClauses: string[] = [];
        const seenAC = new Set<string>([reqNorm]);
        for (const ac of tierEntry.additionalClauses) {
          const acNorm = ac.toLowerCase().replace(/[^a-z0-9]/g, '');
          if (!seenAC.has(acNorm) && acNorm.length > 3) {
            seenAC.add(acNorm);
            uniqueClauses.push(ac);
          }
        }
        tierEntry.additionalClauses = uniqueClauses;
      }
      tierEntry.acceptedEquivalents = [];
    }
  }

  const qualificationLevels = Array.from(tierMap.values()).sort((a, b) => a.order - b.order);
  const reqCorpusForRegs = activeReqClauses.join('\n') || bodyClauses.join('\n') || fullText;
  const registrationsAndLicences = extractRegistrationsAndLicences(reqCorpusForRegs, rawLic);
  const formalComplianceItems = COMPLIANCE_PATTERNS.filter((p) => p.pattern.test(fullText)).map((p) => p.label);

  // Extract mandatory experience summary strictly from non-advantageous parsed requirement lines/text
  let mandatoryExperienceSummary: string | null = null;
  const mandExpLine = activeReqClauses.find(
    (c) =>
      !isLocalAdvantageous(c) &&
      /\b(minimum\s+(?:of\s+)?\d+\s*(?:years?|yrs?)|\d+\+?\s*(?:years?|yrs?).*(?:after\s+registration|post[- ]?registration|in\s+nursing|relevant\s+experience))\b/i.test(
        normalizeWordNumbersForYears(stripPostAndSalaryGrades(c))
      )
  );
  if (mandExpLine) {
    mandatoryExperienceSummary = distillToConciseBullet(mandExpLine, 'experience');
  } else if (
    rawExp &&
    /\d+/.test(rawExp) &&
    !/^0\s*[-–]\s*1/.test(rawExp) &&
    !/no\s+experience/i.test(rawExp) &&
    !isLocalAdvantageous(rawExp)
  ) {
    mandatoryExperienceSummary = distillToConciseBullet(rawExp, 'experience');
  }

  // Section 2: Role-Specific Competencies & Technical Skills (build BEFORE finalizing Minimum Requirements so overlapping items can be excluded)
  const employerNameNorm = String(vacancy.company || vacancy.departmentOrCompany || '').toLowerCase().trim();
  const compSet = new Set<string>();
  const addComp = (raw: string) => {
    const distilled = distillToConciseBullet(raw, 'competency');
    if (!distilled || distilled.length < 3 || distilled.length > 140) return;
    if (
      BOILERPLATE_SENTENCE_RE.test(distilled) ||
      ADMIN_APPLICATION_INSTRUCTION_RE.test(distilled) ||
      MIN_REQ_NOISE_HEADING_RE.test(distilled)
    ) {
      return;
    }
    if (/^(employer|department|institution|directorate|gauteng|western cape|kwazulu-natal|eastern cape|limpopo|mpumalanga|free state|north west|northern cape|south africa|multi[- ]?sector|general)$/i.test(distilled)) return;
    if (employerNameNorm && employerNameNorm.length >= 4 && distilled.toLowerCase() === employerNameNorm) return;
    if (!Array.from(compSet).some((x) => x.toLowerCase() === distilled.toLowerCase())) {
      compSet.add(distilled);
    }
  };

  for (const s of rawSkills) addComp(String(s || ''));
  for (const resp of rawResps) {
    if ((COMPETENCY_SIGNAL_RE.test(resp) || resp.length <= 120) && !CULTURE_VALUES_RE.test(resp)) {
      addComp(resp);
    }
  }
  for (const c of activeReqClauses) {
    if (
      (COMPETENCY_SIGNAL_RE.test(c) || /\b(standards\s+and\s+procedures|legislative\s+framework)\b/i.test(c)) &&
      !classifyClauseTiers(c).length &&
      !CULTURE_VALUES_RE.test(c) &&
      !HARD_PREREQ_ANCHOR_RE.test(c)
    ) {
      addComp(c);
    }
  }
  const allExtractedComp = Array.from(compSet);
  const compItems = allExtractedComp.slice(0, 8);

  // Section 4: Aptitudes & Values Alignment (build BEFORE finalizing Minimum Requirements so overlapping items can be excluded)
  const cultureSet = new Set<string>();
  const addCulture = (raw: string) => {
    const distilled = distillToConciseBullet(raw, 'culture');
    if (!distilled || distilled.length < 3 || distilled.length > 105) return;
    if (
      BOILERPLATE_SENTENCE_RE.test(distilled) ||
      ADMIN_APPLICATION_INSTRUCTION_RE.test(distilled) ||
      MIN_REQ_NOISE_HEADING_RE.test(distilled)
    ) {
      return;
    }
    if (!Array.from(cultureSet).some((x) => x.toLowerCase() === distilled.toLowerCase())) {
      cultureSet.add(distilled);
    }
  };
  const explicitVacAptitudes = [
    ...(Array.isArray(vacancy.aptitudes) ? vacancy.aptitudes : []),
    ...(Array.isArray(vacancy.deducedRequirements?.aptitudes) ? vacancy.deducedRequirements.aptitudes : []),
    ...(Array.isArray(vacancy.extractedParameters?.skillsRequired?.softAndBehavioral)
      ? vacancy.extractedParameters.skillsRequired.softAndBehavioral
      : []),
    ...(Array.isArray((vacancy as Record<string, any>).skills?.soft)
      ? (vacancy as Record<string, any>).skills.soft
      : []),
  ];
  for (const a of explicitVacAptitudes) addCulture(String(a || ''));
  for (const c of activeReqClauses) {
    if (CULTURE_VALUES_RE.test(c) && !HARD_PREREQ_ANCHOR_RE.test(c)) addCulture(c);
  }
  const allExtractedCulture = Array.from(cultureSet);
  const cultureItems = allExtractedCulture.slice(0, 6);

  const extraCompRefs: string[] = [
    ...rawSkills.map((s) => String(s || '').trim()),
    ...allExtractedComp,
  ].filter(Boolean);
  const extraAptRefs: string[] = [
    ...explicitVacAptitudes.map((a) => String(a || '').trim()),
    ...allExtractedCulture,
  ].filter(Boolean);
  const extraSkillRefs: string[] = rawSkills.map((s) => String(s || '').trim()).filter(Boolean);

  // Mandatory Requirements: capture every individual parsed sentence under Minimum Requirements / Prerequisites / Must Have headings
  // plus explicitly matched statutory/licence/experience constraints — excluding items present in Competencies, Aptitudes, & Skills
  const mandatoryReqSet = new Set<string>();
  const addMandReq = (rawItem: string) => {
    for (const part of splitCompoundRequirementClauses(rawItem)) {
      let clean = part.trim();
      if (
        !clean ||
        clean.length < 4 ||
        ADMIN_APPLICATION_INSTRUCTION_RE.test(clean) ||
        BOILERPLATE_SENTENCE_RE.test(clean) ||
        MIN_REQ_NOISE_HEADING_RE.test(clean) ||
        isLocalAdvantageous(clean)
      ) {
        continue;
      }
      if (/\bdriver'?s?\s*licen[cs]e\b/i.test(clean)) {
        clean = normalizeCommonDriverLicenceLabel(clean);
      }
      if (isCompetencyOrAptitudeOverlap(clean, extraCompRefs, extraAptRefs, extraSkillRefs)) {
        continue;
      }
      const existingList = Array.from(mandatoryReqSet);
      const isDriverItem = /\bdriver'?s?\s*licen[cs]e\b/i.test(clean);
      if (isDriverItem) {
        const existingDriver = existingList.find((x) => /\bdriver'?s?\s*licen[cs]e\b/i.test(x));
        if (existingDriver) {
          const newNorm = clean.toLowerCase();
          const hasSpecNew = /\bcode\s*(?:8|10|14|b|eb|c1|ec|a)\b/i.test(newNorm);
          const hasSpecOld = /\bcode\s*(?:8|10|14|b|eb|c1|ec|a)\b/i.test(existingDriver.toLowerCase());
          if (hasSpecNew && !hasSpecOld) {
            mandatoryReqSet.delete(existingDriver);
            mandatoryReqSet.add(clean);
          }
          continue;
        }
      }
      const synKey = getRequirementSynonymKey(clean);
      if (
        !existingList.some((x) => getRequirementSynonymKey(x) === synKey)
      ) {
        mandatoryReqSet.add(clean);
      }
    }
  };

  for (const reg of registrationsAndLicences) addMandReq(reg);
  if (mandatoryExperienceSummary) addMandReq(mandatoryExperienceSummary);

  // Add every non-tier sentence parsed from Requirement/Prerequisite/Must-Have sections concisely
  if (combinedReqSentences.length > 0) {
    for (const c of combinedReqSentences) {
      if (
        ADMIN_APPLICATION_INSTRUCTION_RE.test(c) ||
        BOILERPLATE_SENTENCE_RE.test(c) ||
        MIN_REQ_NOISE_HEADING_RE.test(c) ||
        isLocalAdvantageous(c)
      ) {
        continue;
      }
      const tierHits = classifyClauseTiers(c);
      if (
        tierHits.length === 0 ||
        /\b(registration|sanc|hpcsa|psira|ecsa|saica|licen[cs]e|prdp|after\s+registration|post[- ]?registration|minimum\s+(?:of\s+)?\d+)\b/i.test(c)
      ) {
        addMandReq(distillToConciseBullet(c, EXPERIENCE_LINE_RE.test(c) ? 'experience' : 'prereq'));
      }
    }
  } else {
    for (const c of bodyClauses) {
      if (
        MANDATORY_NON_QUAL_LINE_RE.test(c) &&
        !ADMIN_APPLICATION_INSTRUCTION_RE.test(c) &&
        !MIN_REQ_NOISE_HEADING_RE.test(c) &&
        !isLocalAdvantageous(c)
      ) {
        if (!classifyClauseTiers(c).length || /\b(registration|sanc|hpcsa|psira|ecsa|saica|licen[cs]e|prdp|after\s+registration|post[- ]?registration|minimum\s+(?:of\s+)?\d+)\b/i.test(c)) {
          addMandReq(distillToConciseBullet(c, EXPERIENCE_LINE_RE.test(c) ? 'experience' : 'prereq'));
        }
      }
    }
  }
  const mandatoryRequirements = dedupeSynonymousRequirements(
    excludeCompetenciesAndAptitudesFromRequirements(
      Array.from(mandatoryReqSet),
      extraCompRefs,
      extraAptRefs,
      extraSkillRefs
    )
  ).slice(0, 12);

  // Isolate ONLY formal qualifications from Minimum Requirements (used for Prerequisite Gate)
  const isolatedQualificationSet = new Set<string>();
  const addIsolatedQual = (q: string) => {
    const clean = String(q || '').trim();
    if (!clean || MIN_REQ_NOISE_HEADING_RE.test(clean)) return;
    if (isCompetencyOrAptitudeOverlap(clean, extraCompRefs, extraAptRefs, extraSkillRefs)) return;
    const norm = clean.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!norm) return;
    if (!Array.from(isolatedQualificationSet).some((x) => x.toLowerCase().replace(/[^a-z0-9]/g, '') === norm)) {
      isolatedQualificationSet.add(clean);
    }
  };
  for (const tier of qualificationLevels) {
    if (!tier.stated || !tier.requirementText) continue;
    const bullets = tier.displayBullets && tier.displayBullets.length > 0 ? tier.displayBullets : [tier.requirementText];
    for (const b of bullets) addIsolatedQual(b);
    for (const ac of tier.additionalClauses || []) {
      for (const expAc of expandCompoundQualificationRequirements(ac)) {
        addIsolatedQual(expAc);
      }
    }
  }
  for (const c of activeReqClauses) {
    if (isQualificationRequirementItem(c)) {
      const tierHits = classifyClauseTiers(c);
      if (tierHits.length === 0) {
        addIsolatedQual(distillToConciseBullet(c, 'prereq'));
      }
    }
  }
  const isolatedQualifications = Array.from(isolatedQualificationSet).slice(0, 10);

  const statedQualLabels = qualificationLevels
    .filter((q) => q.stated && q.requirementText)
    .map((q) => `${q.label}: ${q.requirementText}${q.additionalClauses?.length ? ` • ${q.additionalClauses.join(' • ')}` : ''}`);

  const prereqSummary =
    statedQualLabels.length > 0 || isolatedQualifications.length > 0 || mandatoryRequirements.length > 0
      ? [...statedQualLabels, ...mandatoryRequirements].slice(0, 6).join(' • ')
      : 'No formal qualification or minimum requirements stated (Auto-met)';

  // Section 3: Relevant Experience & Track Record (parsed strictly from non-advantageous stated sentences)
  const nonAdvantageousExpText = [
    ...activeReqClauses,
    ...bodyClauses,
    ...rawResps.filter((r) => !isLocalAdvantageous(r)),
    !isPlaceholderVal(rawExp) && !isLocalAdvantageous(rawExp) ? rawExp : '',
  ]
    .filter(Boolean)
    .join('\n');
  const safeTextForExp = normalizeWordNumbersForYears(stripPostAndSalaryGrades(nonAdvantageousExpText));
  const expYearMatches = Array.from(safeTextForExp.matchAll(/\b(?:minimum\s+(?:of\s+)?|at\s+least\s+)?(\d{1,2})\s*(?:\+|[-–to]+\s*\d{1,2})?\s*(?:years?|yrs?)(?:\s+of)?(?:\s+[a-z-]+){0,6}\s*(?:experience|after\s+registration|post[- ]?registration)/gi))
    .map((m) => parseInt(m[1], 10))
    .filter((n) => Number.isFinite(n) && n >= 0 && n <= 35);
  const explicitlyNoExp = /\b(no\s+(?:prior\s+)?experience\s+required|no\s+experience\s+needed)\b/i.test(nonAdvantageousExpText);
  const parsedMinYears = explicitlyNoExp
    ? 0
    : expYearMatches.length > 0
    ? Math.max(...expYearMatches)
    : (() => {
        const m = !isPlaceholderVal(rawExp) && !isLocalAdvantageous(rawExp) ? rawExp.match(/\b(\d{1,2})\b/) : null;
        return m ? parseInt(m[1], 10) : null;
      })();

  const expTrackRecord: string[] = [];
  const pushExpBullet = (rawClause: string) => {
    if (isLocalAdvantageous(rawClause)) return;
    const bullet = distillToConciseBullet(rawClause, 'experience');
    if (!bullet || bullet.length < 5) return;
    if (BOILERPLATE_SENTENCE_RE.test(bullet) || ADMIN_APPLICATION_INSTRUCTION_RE.test(bullet)) return;
    const normNew = bullet.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (
      !expTrackRecord.some((e) => {
        const normOld = e.toLowerCase().replace(/[^a-z0-9]/g, '');
        return normOld === normNew || normOld.includes(normNew) || normNew.includes(normOld);
      })
    ) {
      expTrackRecord.push(bullet);
    }
  };
  for (const c of activeReqClauses) {
    if (EXPERIENCE_LINE_RE.test(c)) {
      pushExpBullet(c);
    }
  }
  for (const c of bodyClauses) {
    if (EXPERIENCE_LINE_RE.test(c)) {
      pushExpBullet(c);
    }
  }
  for (const r of rawResps) {
    if (expTrackRecord.length >= 6) break;
    if (EXPERIENCE_LINE_RE.test(r)) {
      pushExpBullet(r);
    }
  }
  if (expTrackRecord.length === 0 && !isPlaceholderVal(rawExp) && !/^(0\s*years|no\s+experience)/i.test(rawExp)) {
    pushExpBullet(rawExp);
  }

  const titleStr = String(vacancy.title || vacancy.jobTitle || '').trim();
  const expRoles: string[] = [];
  if (titleStr) expRoles.push(stripPostAndSalaryGrades(titleStr) || titleStr);
  const hasStatedExp = Boolean(
    !explicitlyNoExp &&
      ((parsedMinYears !== null && parsedMinYears > 0) ||
        expTrackRecord.length > 0 ||
        (!isPlaceholderVal(rawExp) && !/^(0\s*years|no\s+experience)/i.test(rawExp)))
  );
  const expSummary = hasStatedExp
    ? expTrackRecord[0] ||
      (parsedMinYears ? `${parsedMinYears}+ years relevant experience` : rawExp)
    : 'Not explicitly stated (Automatic 25% in Apply matching)';

  const advantageousItems = dedupeSynonymousRequirements(collectedAdvList).slice(0, 10);

  return {
    prerequisites: {
      qualificationLevels,
      isolatedQualifications,
      mandatoryRequirements,
      registrationsAndLicences,
      formalComplianceItems,
      mandatoryExperienceSummary,
      summary: prereqSummary,
      stated:
        qualificationLevels.some((q) => q.stated) ||
        isolatedQualifications.length > 0 ||
        mandatoryRequirements.length > 0 ||
        registrationsAndLicences.length > 0 ||
        Boolean(mandatoryExperienceSummary),
    },
    roleSpecificCompetencies: {
      items: compItems,
      stated: compItems.length > 0,
    },
    relevantExperience: {
      summary: expSummary,
      minYears: hasStatedExp ? parsedMinYears : null,
      roles: expRoles.slice(0, 4),
      trackRecord: expTrackRecord.slice(0, 6),
      stated: hasStatedExp,
    },
    cultureAddAndValues: {
      items: cultureItems,
      stated: cultureItems.length > 0,
    },
    advantageousItems,
  };
}

/**
 * Extracts a candidate's completed 8-tier qualification holdings and 4 deduced CV sections.
 */
export function buildCandidateStructuredSections(
  resume?: ResumeData | null,
  deducedProfile?: Partial<DeducedCandidateProfile> | null
): CandidateStructuredSections {
  const tierEvidence = new Map<QualificationTierKey, { held: boolean; texts: string[]; equivalents: Set<string> }>();
  for (const meta of QUALIFICATION_TIERS) {
    tierEvidence.set(meta.key, { held: false, texts: [], equivalents: new Set<string>() });
  }

  const edus = Array.isArray(resume?.education) ? resume!.education : [];
  const completedEdus = edus.filter((e) => !isEduRecordIncomplete(e));

  let hasExplicitLowerSchoolOnly = false;
  let maxHeldOrder = 0;

  for (const edu of completedEdus) {
    const rawStr = [
      edu.level,
      edu.tertiaryType,
      edu.qualificationLevel,
      edu.degree,
      edu.course,
      edu.stream,
      edu.major,
      edu.field,
      edu.highestLevelObtained,
      edu.honors,
      ...(Array.isArray(edu.subjects) ? edu.subjects : []),
    ]
      .filter(Boolean)
      .join(' ')
      .trim();
    const low = rawStr.toLowerCase();
    const baseDeg = String(edu.degree || edu.course || edu.qualificationLevel || edu.level || '').trim();
    const subField = String(edu.field || edu.stream || edu.major || '').trim();
    const label =
      baseDeg && subField && !baseDeg.toLowerCase().includes(subField.toLowerCase())
        ? `${baseDeg} in ${subField}`
        : baseDeg || subField || rawStr.slice(0, 80);
    const fams = detectDisciplineFamilies(rawStr);
    const equivs = fams.flatMap((f) => f.equivalentsLabel);

    const markHeld = (key: QualificationTierKey, eqExtras: string[] = []) => {
      const slot = tierEvidence.get(key)!;
      slot.held = true;
      if (label && !slot.texts.includes(label)) slot.texts.push(label);
      equivs.forEach((eq) => slot.equivalents.add(eq));
      eqExtras.forEach((eq) => slot.equivalents.add(eq));
      const ord = TIER_ORDER_MAP[key];
      if (ord > maxHeldOrder) maxHeldOrder = ord;
    };

    if (/\b(phd|doctorate|doctoral|\bd\.?\s*phil\b|\bdba\b|\bd\.?\s*eng\b|\bll\.?\s*d\b|nqf\s*(?:level\s*)?10)\b/.test(low)) {
      markHeld('doctorate');
    } else if (/\b(master'?s(?:\s+degree)?|\bmsc\b|\bmcom\b|\bmba\b|\bmeng\b|\bm\.?\s*tech\b|\bmmed\b|\bllm\b|\bm\.?\s*ed\b|nqf\s*(?:level\s*)?9)\b/.test(low)) {
      markHeld('masters');
    } else if (/\b(honours|b\.?\s*hons|bachelor\s*\(?hons\)?|cta\b|ca\s*\(\s*sa\s*\)|chartered\s+accountant)\b/.test(low)) {
      markHeld('honours');
    } else if (
      /\b(postgraduate\s+(?:diploma|certificate)|post[\s-]?graduate\s+(?:diploma|certificate)|pgdip|pgce|mbchb|bds|bchd|bachelor\s+of\s+dental\s+surgery|bachelor\s+of\s+medicine|nqf\s*(?:level\s*)?8)\b/.test(low)
    ) {
      markHeld('postgraduate');
    } else if (
      /\b(advanced\s+diploma|adv\s*dip|bachelor(?:'?s)?|\bbcom\b|\bbsc\b|\bbeng\b|\bbtech\b|\bba\b|\bllb\b|\bbcur\b|\bbadmin\b|\bbdt\b|\bboh\b|\bbcmp\b|\bbphysio\b|\bboptom\b|\bbpharm\b|university\s+degree|nqf\s*(?:level\s*)?7)\b/.test(low) ||
      /university/i.test(String(edu.level || ''))
    ) {
      markHeld('degree');
    } else if (
      /\b(national\s+diploma|ndip|post[\s-]?basic\s+diploma|n5|n6|n5\s*[-–]\s*n6|red\s*seal|artisan|trade\s*test|\bdiploma\b|nqf\s*(?:level\s*)?6|r\.?\s*425)\b/.test(low) &&
      !/\b(postgraduate|advanced\s+diploma|pgdip)\b/.test(low)
    ) {
      markHeld('diploma');
    } else if (
      /\b(higher\s*certificate|ncv\s*(?:level\s*)?4|nated\s*n4|\bn4\b|qcto|occupational\s+certificate|accredited\s+certificate|nqf\s*(?:level\s*)?5)\b/.test(low) &&
      !/\b(senior\s+certificate|matric|grade\s*12|nsc|n3\b)\b/.test(low)
    ) {
      markHeld('tertiary');
      if (/\bncv\s*(?:level\s*)?4\b/.test(low)) {
        markHeld('high_school', ['NCV Level 4 (Grade 12 Equivalent)']);
      }
    } else if (/\b(grade\s*12|matric|nsc\b|national\s+senior\s+certificate|senior\s+certificate|standard\s*10|std\.?\s*10|nated\s*n3|\bn3\b)\b/.test(low)) {
      markHeld('high_school', /\bn3\b/.test(low) ? ['NATED N3 (Grade 12 Equivalent)'] : ['NSC / Grade 12']);
    } else if (/\b(grade\s*(?:9|10|11)|n[12]\b|ncv\s*(?:level\s*)?[123]|abet)\b/.test(low)) {
      hasExplicitLowerSchoolOnly = true;
    } else if (/\bcertificate\b/.test(low) && !/\b(first\s+aid|fire\s*fighting|forklift|matric|grade\s*12)\b/.test(low)) {
      markHeld('tertiary');
    } else if (/tertiary/i.test(String(edu.level || ''))) {
      markHeld('tertiary');
    } else if (/post\s*grad/i.test(String(edu.level || ''))) {
      markHeld('postgraduate');
    }
  }

  // Fallback to deducedProfile.formalTier only if resume.education didn't populate a completed tier (and resume doesn't have only incomplete entries)
  const hasOnlyIncomplete = edus.length > 0 && completedEdus.length === 0;
  if (!hasOnlyIncomplete && !hasExplicitLowerSchoolOnly && maxHeldOrder === 0 && deducedProfile && typeof deducedProfile.formalTier === 'number' && deducedProfile.formalTier >= 2) {
    const tierMapFrom6: Record<number, QualificationTierKey> = {
      2: 'high_school',
      3: 'tertiary',
      4: 'diploma',
      5: 'degree',
      6: 'honours',
    };
    const k = tierMapFrom6[Math.min(6, Math.max(2, deducedProfile.formalTier))];
    if (k) {
      const slot = tierEvidence.get(k)!;
      slot.held = true;
      slot.texts.push(
        deducedProfile.specialization
          ? `${deducedProfile.qualificationLevel || 'Accredited Qualification'} in ${deducedProfile.specialization}`
          : deducedProfile.qualificationLevel || 'Accredited Qualification'
      );
      maxHeldOrder = TIER_ORDER_MAP[k];
    }
  }

  // Cascade upwards: completed NQF 5+ tertiary / diploma / degree naturally implies High School & Tertiary schooling progression
  // (unless candidate explicitly only recorded incomplete Grade 10-11 with no post-school completions)
  if (maxHeldOrder >= 3 && !hasExplicitLowerSchoolOnly) {
    const hs = tierEvidence.get('high_school')!;
    if (!hs.held) {
      hs.held = true;
      hs.texts.push('Satisfied via completed higher accredited qualification');
      hs.equivalents.add('Accredited Higher Qualification Exemption');
    }
    const tert = tierEvidence.get('tertiary')!;
    if (!tert.held) {
      tert.held = true;
      tert.texts.push('Satisfied via completed higher accredited qualification');
    }
  } else if (maxHeldOrder >= 2 && !tierEvidence.get('high_school')!.held && !hasExplicitLowerSchoolOnly) {
    const hs = tierEvidence.get('high_school')!;
    hs.held = true;
    hs.texts.push('Satisfied via completed NQF 5 Higher Certificate / Tertiary credential');
  }

  // Masters satisfies Honours & Postgraduate; Doctorate satisfies all below; Honours satisfies Postgraduate NQF 8
  if (tierEvidence.get('doctorate')!.held) {
    for (const lowerKey of ['masters', 'honours', 'postgraduate', 'degree', 'diploma', 'tertiary', 'high_school'] as QualificationTierKey[]) {
      const s = tierEvidence.get(lowerKey)!;
      if (!s.held) {
        s.held = true;
        s.texts.push('Covered by completed Doctorate');
      }
    }
  } else if (tierEvidence.get('masters')!.held) {
    for (const lowerKey of ['honours', 'postgraduate', 'degree', 'diploma', 'tertiary', 'high_school'] as QualificationTierKey[]) {
      const s = tierEvidence.get(lowerKey)!;
      if (!s.held) {
        s.held = true;
        s.texts.push("Covered by completed Master's Degree");
      }
    }
  } else if (tierEvidence.get('honours')!.held) {
    for (const lowerKey of ['postgraduate', 'degree', 'diploma', 'tertiary', 'high_school'] as QualificationTierKey[]) {
      const s = tierEvidence.get(lowerKey)!;
      if (!s.held) {
        s.held = true;
        s.texts.push('Covered by completed Honours / NQF 8 Degree');
      }
    }
  } else if (tierEvidence.get('postgraduate')!.held) {
    for (const lowerKey of ['degree', 'diploma', 'tertiary', 'high_school'] as QualificationTierKey[]) {
      const s = tierEvidence.get(lowerKey)!;
      if (!s.held) {
        s.held = true;
        s.texts.push('Covered by completed Postgraduate Diploma / Qualification');
      }
    }
  } else if (tierEvidence.get('degree')!.held) {
    for (const lowerKey of ['diploma', 'tertiary', 'high_school'] as QualificationTierKey[]) {
      const s = tierEvidence.get(lowerKey)!;
      if (!s.held) {
        s.held = true;
        s.texts.push("Covered by completed Bachelor's Degree");
      }
    }
  }

  const qualificationLevels: CandidatePrerequisiteTierStatus[] = QUALIFICATION_TIERS.map((meta) => {
    const data = tierEvidence.get(meta.key)!;
    return {
      key: meta.key,
      label: meta.label,
      order: meta.order,
      held: data.held,
      evidenceText: data.texts.length > 0 ? data.texts.join(' | ') : null,
      equivalents: Array.from(data.equivalents).slice(0, 6),
    };
  });

  const highestHeld = [...qualificationLevels].reverse().find((q) => q.held);

  // Registrations & Licences held by candidate
  const explicitCandRegs = Array.isArray(resume?.professionalRegistrations)
    ? resume!.professionalRegistrations.map((s) => String(s || '').trim()).filter(Boolean)
    : [];
  const certBag = [
    ...explicitCandRegs,
    ...(resume?.certificationsTools || []),
    ...(resume?.certificationsWorkplace || []),
    ...(resume?.certificationsGeneral || []),
    ...(resume?.certifications || []),
    ...(deducedProfile?.professionalRegistrations || []),
    ...(deducedProfile?.deducedCertifications || []),
    ...(deducedProfile?.certificationsAndTraining || []),
    resume?.personalInfo?.drivingLicense ? `Driving Licence: ${resume.personalInfo.drivingLicense}` : '',
    deducedProfile?.licenseRequired ? `Driving Licence: ${deducedProfile.licenseRequired}` : '',
  ]
    .map((s) => String(s || '').trim())
    .filter(Boolean);

  const fullCandRegText = `${certBag.join(' ')} ${completedEdus.map((e) => `${e.degree} ${e.course} ${e.field}`).join(' ')} ${(resume?.experience || []).map((e) => `${e.role} ${(e.highlights || []).join(' ')}`).join(' ')}`;
  const detectedRegs = extractRegistrationsAndLicences(fullCandRegText, resume?.personalInfo?.drivingLicense);
  const registrationsAndLicences = dedupeSynonymousRequirements([
    ...explicitCandRegs,
    ...detectedRegs,
    ...(deducedProfile?.professionalRegistrations || []),
  ]).slice(0, 10);

  // Competencies & Technical Skills
  const competencies = Array.from(
    new Set([
      ...(resume?.skills?.technical || []),
      ...(resume?.skills?.tools || []),
      ...(resume?.certificationsTools || []),
      ...(resume?.certificationsWorkplace || []),
      ...(resume?.certificationsGeneral || []),
      ...(resume?.certifications || []),
      ...(deducedProfile?.deducedSkills || []),
      ...(deducedProfile?.domainCompetencies || []),
      ...(deducedProfile?.skillsRequired || []),
      ...(resume?.experience || []).flatMap((e) => e.highlights || []),
    ])
  )
    .map((s) => String(s || '').trim())
    .filter(Boolean);

  // Relevant Experience & Track Record (month-accurate merged intervals, preserving company, role, and all highlights)
  const expList = Array.isArray(resume?.experience) ? resume!.experience : [];
  const calculatedExpYears = computeMergedExperienceYears(expList);
  const totalYears =
    calculatedExpYears > 0
      ? calculatedExpYears
      : typeof deducedProfile?.experienceYears === 'number'
      ? deducedProfile.experienceYears
      : 0;
  const roles = Array.from(
    new Set(
      expList
        .flatMap((e) => {
          const r = String(e.role || '').trim();
          const c = String(e.company || '').trim();
          return [r && c ? `${r} at ${c}` : '', r].filter(Boolean);
        })
    )
  );
  const trackRecord = expList
    .flatMap((e) => (Array.isArray(e.highlights) ? e.highlights : []))
    .map((h) => String(h || '').trim())
    .filter(Boolean);

  // Aptitudes & Values Alignment
  const cultureItems = Array.from(
    new Set([
      ...(resume?.aptitudes || []),
      ...(resume?.skills?.soft || []),
      ...(deducedProfile?.deducedAptitudes || []),
      ...(deducedProfile?.aptitudes || []),
      ...(deducedProfile?.deducedStrengths || []),
      ...(resume?.languages || []).map((l) => `${l.language}${l.proficiency ? ` (${l.proficiency})` : ''}`),
    ])
  )
    .map((s) => String(s || '').trim())
    .filter(Boolean)
    .slice(0, 12);

  return {
    prerequisites: {
      qualificationLevels,
      highestTierKey: highestHeld ? highestHeld.key : null,
      registrationsAndLicences,
      formalComplianceSummary: highestHeld
        ? `${highestHeld.label}${deducedProfile?.specialization ? ` (${deducedProfile.specialization})` : ''}`
        : 'No completed formal qualification documented',
    },
    roleSpecificCompetencies: {
      items: competencies,
    },
    relevantExperience: {
      summary: deducedProfile?.experienceLevel || `${totalYears} years experience`,
      totalYears,
      roles,
      trackRecord,
    },
    cultureAddAndValues: {
      items: cultureItems,
    },
  };
}

const EXPERIENCE_STOPWORDS_RE =
  /^(and|the|for|with|from|into|skills?|ability|knowledge|strong|good|proven|years?|yrs?|experience|experienced|relevant|related|minimum|min|least|track|record|work|working|similar|field|environment|role|position|area|sector|level|demonstrated|appropriate|recognizable|after|registration|as|an?)$/i;

function computeTokenOverlapRatio(targetItems: string[], candidateCorpus: string): { matched: string[]; ratio: number } {
  if (targetItems.length === 0) return { matched: [], ratio: 1 };
  const corpusLow = candidateCorpus.toLowerCase();
  const matched: string[] = [];
  const corpusFams = new Set(detectDisciplineFamilies(corpusLow).map((f) => f.family));

  for (const item of targetItems) {
    const norm = item.toLowerCase().replace(/[^a-z0-9+#/\s-]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!norm) continue;
    if (corpusLow.includes(norm)) {
      matched.push(item);
      continue;
    }
    const tokens = norm
      .split(/[\s/,-]+/)
      .filter((w) => w.length >= 3 && !EXPERIENCE_STOPWORDS_RE.test(w));
    if (tokens.length > 0) {
      const hits = tokens.filter((t) => {
        if (corpusLow.includes(t)) return true;
        const stem = t.length > 5 ? t.slice(0, -2) : '';
        return Boolean(stem && stem.length >= 4 && corpusLow.includes(stem));
      }).length;
      if (hits / tokens.length >= 0.5) {
        matched.push(item);
        continue;
      }
    }
    // Check discipline / semantic synonym overlap
    const itemFams = detectDisciplineFamilies(item).map((f) => f.family);
    if (itemFams.some((f) => corpusFams.has(f))) {
      matched.push(item);
    }
  }
  const denom = Math.min(targetItems.length, 6);
  const ratio = Math.min(1, matched.length / Math.max(1, denom));
  return { matched, ratio };
}

const EXP_MONTH_MAP: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3,
  apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7,
  aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10,
  nov: 11, november: 11, dec: 12, december: 12,
};

function parseExpMonthYearToken(raw: string | undefined, defaultMonth: number): { year: number; month: number } | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  const isoMatch = s.match(/\b((?:19|20)\d{2})[-/](0?[1-9]|1[0-2])\b/);
  if (isoMatch) {
    return { year: parseInt(isoMatch[1], 10), month: parseInt(isoMatch[2], 10) };
  }
  const slashMatch = s.match(/\b(0?[1-9]|1[0-2])[-/]((?:19|20)\d{2})\b/);
  if (slashMatch) {
    return { year: parseInt(slashMatch[2], 10), month: parseInt(slashMatch[1], 10) };
  }
  const yearMatch = s.match(/\b((?:19|20)\d{2})\b/);
  if (!yearMatch) return null;
  const year = parseInt(yearMatch[1], 10);
  const low = s.toLowerCase();
  for (const [name, m] of Object.entries(EXP_MONTH_MAP)) {
    if (new RegExp(`\\b${name}\\b`, 'i').test(low)) {
      return { year, month: m };
    }
  }
  return { year, month: defaultMonth };
}

function computeMergedExperienceYears(experience: ResumeData['experience'], nowDate: Date = new Date()): number {
  const exps = Array.isArray(experience) ? experience : [];
  if (exps.length === 0) return 0;
  const nowAbs = nowDate.getFullYear() * 12 + (nowDate.getMonth() + 1);
  const intervals: Array<[number, number]> = [];
  for (const exp of exps) {
    const startRaw = String(exp?.startDate || '').trim();
    const endRaw = String(exp?.endDate || '').trim();
    const isCurr =
      Boolean(exp?.isCurrent) ||
      /^(?:present|current|currently|now|until\s*now|till?\s*now|to\s*present|ongoing|to\s*date)$/i.test(endRaw) ||
      !endRaw;
    const startParsed = parseExpMonthYearToken(startRaw, 1);
    if (!startParsed) continue;
    const startAbs = startParsed.year * 12 + startParsed.month;
    const endParsed = isCurr
      ? { year: nowDate.getFullYear(), month: nowDate.getMonth() + 1 }
      : parseExpMonthYearToken(endRaw, 12);
    if (!endParsed) continue;
    const endAbs = Math.min(nowAbs, endParsed.year * 12 + endParsed.month);
    if (endAbs >= startAbs) {
      intervals.push([startAbs, endAbs]);
    }
  }
  if (intervals.length === 0) return 0;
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
  const mergedMonths = merged.reduce((sum, [s, e]) => sum + Math.max(1, e - s + 1), 0);
  return Math.max(0, Math.round(mergedMonths / 12));
}

function computeCandidateYearsFallback(resume: ResumeData, fallbackTotalYears: number): number {
  const computed = computeMergedExperienceYears(resume.experience);
  return computed > 0 ? computed : fallbackTotalYears;
}

/**
 * Evaluates the strict 8-tier sequential Qualification Cascade + Mandatory Requirements Gate BEFORE
 * computing the 30 / 30 / 25 / 15 Apply score.
 */
export function evaluateApplyPrerequisitesAndScore(params: {
  resume: ResumeData;
  vacancy: Partial<JobVacancy> & Record<string, any>;
  deducedProfile?: DeducedCandidateProfile | null;
  candidateYears?: number;
  vacancySections?: VacancyStructuredSections;
}): ApplyFourSectionScoreBreakdown {
  const { resume, vacancy, deducedProfile } = params;
  const vacSections = params.vacancySections || extractVacancyStructuredSections(vacancy);
  const candSections = deducedProfile?.structuredSections || buildCandidateStructuredSections(resume, deducedProfile);

  const completedEduText = (resume.education || [])
    .filter((e) => !isEduRecordIncomplete(e))
    .map((e) => `${e.level || ''} ${e.degree || ''} ${e.course || ''} ${e.stream || ''} ${e.major || ''} ${e.field || ''} ${e.honors || ''} ${(e.subjects || []).join(' ')}`)
    .join(' | ');
  const fullCandAcademicText = [
    completedEduText,
    ...(deducedProfile?.academic || []).filter((a) => a.status === 'completed').map((a) => `${a.qualification_name} ${a.field || ''}`),
    ...(deducedProfile?.specialization ? [deducedProfile.specialization] : []),
    ...(resume.certificationsWorkplace || []),
    ...(resume.certificationsGeneral || []),
    ...(resume.certifications || []),
  ]
    .filter(Boolean)
    .join(' | ');

  const fullCandExpAndSkillsText = [
    fullCandAcademicText,
    ...(resume.experience || []).map((e) => `${e.role || ''} ${e.company || ''} ${(e.highlights || []).join(' ')}`),
    ...(resume.skills?.technical || []),
    ...(resume.skills?.tools || []),
    ...(resume.certificationsTools || []),
    ...(resume.aptitudes || []),
    ...(resume.skills?.soft || []),
    ...(deducedProfile?.deducedSkills || []),
    ...(deducedProfile?.domainCompetencies || []),
    ...(deducedProfile?.deducedAptitudes || []),
    ...(deducedProfile?.deducedStrengths || []),
    resume.summary || '',
  ]
    .filter(Boolean)
    .join(' | ');

  // Build clean list of actual completed qualifications the user holds (for Sub-Layer Qualification Comparison)
  interface CandidateQualEntry {
    title: string;
    order: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
    corpus: string;
    hasSubjects: boolean;
  }
  const candCompletedQualEntries: CandidateQualEntry[] = [];
  for (const edu of resume.education || []) {
    if (isEduRecordIncomplete(edu)) continue;
    const rawCombined = [
      edu.level,
      edu.tertiaryType,
      edu.qualificationLevel,
      edu.degree,
      edu.course,
      edu.stream,
      edu.major,
      edu.field,
      edu.highestLevelObtained,
      edu.honors,
      ...(Array.isArray(edu.subjects) ? edu.subjects : []),
    ]
      .filter(Boolean)
      .join(' ')
      .trim();
    if (!rawCombined) continue;
    const baseDeg = String(edu.degree || edu.course || edu.qualificationLevel || edu.level || '').trim();
    const subField = String(edu.field || edu.stream || edu.major || '').trim();
    const label =
      baseDeg && subField && !baseDeg.toLowerCase().includes(subField.toLowerCase())
        ? `${baseDeg} in ${subField}`
        : baseDeg || subField || rawCombined.slice(0, 80);
    const nqfInf = inferDeterministicNqfLevel(rawCombined, (edu as unknown as Record<string, unknown>)?.nqfLevel as string | number | undefined);
    const low = rawCombined.toLowerCase();
    let order: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 = 1;
    if (/\b(phd|doctorate|doctoral|\bd\.?\s*phil\b|\bdba\b)\b/.test(low) || nqfInf >= 10) order = 8;
    else if (/\b(master'?s(?:\s+degree)?|\bmsc\b|\bmcom\b|\bmba\b|\bmeng\b|\bm\.?\s*tech\b|\bmmed\b|\bllm\b)\b/.test(low) || nqfInf === 9) order = 7;
    else if (/\b(honours|b\.?\s*hons|cta\b|ca\s*\(\s*sa\s*\)|chartered\s+accountant)\b/.test(low)) order = 6;
    else if (/\b(postgraduate\s+(?:diploma|certificate)|post[\s-]?graduate|pgdip|pgce|mbchb|bds|bchd|bachelor\s+of\s+dental\s+surgery|bachelor\s+of\s+medicine)\b/.test(low) || nqfInf === 8) order = 5;
    else if (/\b(advanced\s+diploma|adv\s*dip|bachelor(?:'?s)?|\bbcom\b|\bbsc\b|\bbeng\b|\bbtech\b|\bba\b|\bllb\b|\bbcur\b|\bbadmin\b|\bbdt\b|\bboh\b|\bbcmp\b|\bbphysio\b|\bboptom\b|\bbpharm\b)\b/.test(low) || /university/i.test(String(edu.level || '')) || nqfInf === 7) order = 4;
    else if ((/\b(national\s+diploma|ndip|post[\s-]?basic\s+diploma|n5|n6|red\s*seal|artisan|trade\s*test|\bdiploma\b|r\.?\s*425)\b/.test(low) && !/\b(postgraduate|advanced\s+diploma|pgdip)\b/.test(low)) || nqfInf === 6) order = 3;
    else if ((/\b(higher\s*certificate|ncv\s*(?:level\s*)?4|nated\s*n4|\bn4\b|qcto|occupational\s+certificate)\b/.test(low) && !/\b(grade\s*12|matric|nsc|n3\b)\b/.test(low)) || nqfInf === 5) order = 2;
    else order = 1;

    candCompletedQualEntries.push({
      title: label,
      order,
      corpus: rawCombined,
      hasSubjects: Array.isArray(edu.subjects) && edu.subjects.length > 0,
    });
  }
  for (const acad of deducedProfile?.academic || []) {
    if (acad.status !== 'completed') continue;
    const title = [acad.qualification_name, acad.field].filter(Boolean).join(' ').trim();
    if (!title || candCompletedQualEntries.some((c) => c.title.toLowerCase() === title.toLowerCase())) continue;
    const nqfInf = inferDeterministicNqfLevel(title, acad.nqf_level);
    const order: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 =
      nqfInf >= 10 ? 8 : nqfInf === 9 ? 7 : nqfInf === 8 ? 5 : nqfInf === 7 ? 4 : nqfInf === 6 ? 3 : nqfInf === 5 ? 2 : 1;
    candCompletedQualEntries.push({ title, order, corpus: title, hasSubjects: false });
  }
  for (const cert of resume.certificationsWorkplace || []) {
    if (/\b(red\s*seal|trade\s*test|r\.?\s*425|nursing\s+management|post[\s-]?basic)\b/i.test(cert)) {
      const order: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 = /\bnursing\s+management\b/i.test(cert) ? 5 : 3;
      candCompletedQualEntries.push({ title: cert, order, corpus: cert, hasSubjects: false });
    }
  }
  if (candCompletedQualEntries.length === 0 && deducedProfile?.qualificationLevel) {
    const fallbackOrder: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 =
      deducedProfile.formalTier >= 6 ? 6 : deducedProfile.formalTier === 5 ? 4 : deducedProfile.formalTier === 4 ? 3 : deducedProfile.formalTier === 3 ? 2 : 1;
    const fallbackTitle = deducedProfile.specialization
      ? `${deducedProfile.qualificationLevel} in ${deducedProfile.specialization}`
      : deducedProfile.qualificationLevel;
    candCompletedQualEntries.push({ title: fallbackTitle, order: fallbackOrder, corpus: fallbackTitle, hasSubjects: false });
  }
  const highestCandQualEntry = [...candCompletedQualEntries].sort((a, b) => b.order - a.order)[0] || null;

  // Hybrid SAQA/NQF Qualification Requirements Check (runs alongside 8-tier cascade)
  const nqfEval = evaluateStructuredNqfRequirements(
    resume,
    deducedProfile ?? undefined,
    vacancy,
    vacancy.qualificationRequirements
  );

  // Layer 1: Sequential 8-Tier Qualification Cascade (1 -> 8) + Sub-Layer Comparison per Prerequisite
  const cascade: PrerequisiteQualificationTier[] = [];
  let prerequisitesPassed = true;
  let failedReason: string | undefined;
  let exactQualificationHits = 0;
  let equivalentQualificationHits = 0;
  let statedQualificationCount = 0;

  for (const vTier of vacSections.prerequisites.qualificationLevels) {
    if (!vTier.stated || !vTier.requirementText) {
      cascade.push({
        ...vTier,
        status: 'auto_met',
        matchedEvidence: 'Not required / not stated (automatically met)',
      });
      continue;
    }

    statedQualificationCount++;
    const candTierSlot = candSections.prerequisites.qualificationLevels.find((c) => c.key === vTier.key);
    const candAtOrAbove = candCompletedQualEntries
      .filter((e) => e.order >= vTier.order)
      .sort((a, b) => a.order - b.order); // Closest matching tier order first (e.g. Diploma before higher tiers for display)
    const holdsLevel = Boolean(candTierSlot?.held || candAtOrAbove.length > 0);
    const allowedViaNqfPartial = Boolean(nqfEval && nqfEval.handled && nqfEval.passed && nqfEval.isPartialMatch);

    if (!holdsLevel && !allowedViaNqfPartial) {
      const comparison: NonNullable<PrerequisiteQualificationTier['qualificationComparison']> = {
        levelMet: false,
        vacancyQualification: vTier.requirementText,
        candidateQualification: highestCandQualEntry?.title || null,
        matchType: 'level_not_met',
        passed: false,
        reason:
          nqfEval && nqfEval.handled && !nqfEval.passed
            ? nqfEval.reason
            : `Qualification level not met for ${vTier.label}: requires "${vTier.requirementText}"${
                highestCandQualEntry ? `; your CV shows "${highestCandQualEntry.title}"` : ''
              }`,
      };
      prerequisitesPassed = false;
      failedReason = comparison.reason;
      cascade.push({
        ...vTier,
        status: 'not_met',
        matchedEvidence: candSections.prerequisites.formalComplianceSummary,
        qualificationComparison: comparison,
      });
      const remaining = vacSections.prerequisites.qualificationLevels.filter((t) => t.order > vTier.order);
      for (const rem of remaining) {
        cascade.push({
          ...rem,
          status: rem.stated ? 'not_met' : 'auto_met',
        });
      }
      break;
    }

    // Sub-layer Step 2: Level is met — now compare actual vacancy qualification vs user's qualification
    const candComparePool: CandidateQualEntry[] =
      candAtOrAbove.length > 0
        ? candAtOrAbove
        : allowedViaNqfPartial
        ? candCompletedQualEntries.filter((e) => e.order >= Math.max(1, vTier.order - 1))
        : [];
    const fallbackCorpEntry: CandidateQualEntry = {
      title:
        (candTierSlot?.evidenceText && !/^(Satisfied via|Covered by)/i.test(candTierSlot.evidenceText)
          ? candTierSlot.evidenceText
          : highestCandQualEntry?.title) || candSections.prerequisites.formalComplianceSummary,
      order: vTier.order,
      corpus: fullCandAcademicText,
      hasSubjects: false,
    };
    const entriesToCompare = candComparePool.length > 0 ? candComparePool : [fallbackCorpEntry];

    const rawTierClauses = [vTier.requirementText, ...(vTier.additionalClauses || [])];
    const groupsToVerify: string[][] =
      vTier.requiredOptionGroups && vTier.requiredOptionGroups.length > 0
        ? vTier.requiredOptionGroups.map((grp) =>
            Array.from(new Set(grp.flatMap((g) => expandEitherOrQualificationOptions(g))))
          )
        : [
            Array.from(
              new Set(rawTierClauses.flatMap((c) => expandEitherOrQualificationOptions(c)))
            ),
          ];

    let tierUsedEquivalent = allowedViaNqfPartial && !holdsLevel;
    const tierMatchedLabels: string[] = [];
    let bestMatchedCandTitle: string | null = null;
    let bestMatchKind: 'exact' | 'relevant' | 'general' = 'general';
    let clauseFailed: string | null = null;
    let bestOverallMatch: {
      candTitle: string;
      exact: boolean;
      viaEquivalent: boolean;
      isGeneral?: boolean;
      label?: string;
    } | null = null;

    // Each outer group represents a cumulative mandatory requirement (`plus` / distinct-credential `and`),
    // while options inside a single group represent `or` / `in A, B and C` alternatives.
    for (const groupOptions of groupsToVerify) {
      let bestGroupMatch: {
        candTitle: string;
        exact: boolean;
        viaEquivalent: boolean;
        isGeneral?: boolean;
        label?: string;
      } | null = null;

      for (const clauseText of groupOptions) {
        const clauseHasOwnDiscipline =
          detectDisciplineFamilies(clauseText).length > 0 || extractSpecificQualificationTokens(clauseText).length > 0;
        const effectiveVacText =
          clauseHasOwnDiscipline || vTier.key === 'high_school'
            ? clauseText
            : `${clauseText} ${stripPostAndSalaryGrades(vacancy.title || '')}`.trim();

        if (vTier.key === 'high_school') {
          const hsFams = detectDisciplineFamilies(clauseText);
          const hsSpecific = extractSpecificQualificationTokens(clauseText);
          const isTradeOrVoc = /\b(n[1-3]|nated|ncv|trade|engineering|electrical|mechanical|commerce)\b/i.test(clauseText);
          const candHasHighSchoolSubjects = entriesToCompare.some((e) => e.order === 1 && e.hasSubjects);
          if (hsFams.length === 0 && hsSpecific.length === 0) {
            bestGroupMatch = {
              candTitle: entriesToCompare[0]?.title || candTierSlot?.evidenceText || 'Matric / Higher Qual',
              exact: true,
              viaEquivalent: false,
              isGeneral: true,
            };
            break;
          }
          if (!isTradeOrVoc && !candHasHighSchoolSubjects && candAtOrAbove.some((e) => e.order >= 3)) {
            bestGroupMatch = {
              candTitle: entriesToCompare[0]?.title || candTierSlot?.evidenceText || 'Completed Higher Qualification',
              exact: true,
              viaEquivalent: false,
              isGeneral: true,
            };
            break;
          }
        }

        for (const candEntry of entriesToCompare) {
          const compat = isDisciplineCompatible(effectiveVacText, candEntry.corpus);
          if (compat.matched) {
            if (
              !bestGroupMatch ||
              (compat.exact && !bestGroupMatch.exact) ||
              (bestGroupMatch.isGeneral && !compat.isGeneral)
            ) {
              bestGroupMatch = {
                candTitle: candEntry.title,
                exact: compat.exact,
                viaEquivalent: compat.viaEquivalent,
                isGeneral: compat.isGeneral,
                label: compat.matchedLabel,
              };
            }
            if (compat.exact && !compat.isGeneral) break;
          }
        }
        if (bestGroupMatch && bestGroupMatch.exact && !bestGroupMatch.isGeneral) {
          break;
        }
      }

      if (!bestGroupMatch) {
        clauseFailed = groupOptions.join(' / ');
        break;
      }

      if (
        !bestOverallMatch ||
        (bestGroupMatch.exact && !bestOverallMatch.exact) ||
        (bestOverallMatch.isGeneral && !bestGroupMatch.isGeneral)
      ) {
        bestOverallMatch = bestGroupMatch;
      }
      if (bestGroupMatch.viaEquivalent) tierUsedEquivalent = true;
      if (bestGroupMatch.label) tierMatchedLabels.push(bestGroupMatch.label);
    }

    if (!clauseFailed && bestOverallMatch) {
      bestMatchedCandTitle = bestOverallMatch.candTitle;
      if (bestOverallMatch.isGeneral) {
        exactQualificationHits++;
      } else if (tierUsedEquivalent || (allowedViaNqfPartial && !holdsLevel)) {
        tierUsedEquivalent = true;
        bestMatchKind = 'relevant';
        equivalentQualificationHits++;
      } else {
        bestMatchKind = 'exact';
        exactQualificationHits++;
      }
    }

    if (clauseFailed) {
      const userQualSummary = Array.from(new Set(entriesToCompare.map((e) => e.title).filter(Boolean)))
        .slice(0, 2)
        .join(' • ') || 'No matching qualification in this field';
      const comparison: NonNullable<PrerequisiteQualificationTier['qualificationComparison']> = {
        levelMet: true,
        vacancyQualification: clauseFailed,
        candidateQualification: userQualSummary,
        matchType: 'mismatch',
        passed: false,
        reason: `Qualification level met (${vTier.label}), but "${userQualSummary}" does not match or count as a relevant qualification for "${clauseFailed}".`,
      };
      prerequisitesPassed = false;
      failedReason = comparison.reason;
      cascade.push({
        ...vTier,
        status: 'not_met',
        matchedEvidence: userQualSummary,
        qualificationComparison: comparison,
      });
      const remaining = vacSections.prerequisites.qualificationLevels.filter((t) => t.order > vTier.order);
      for (const rem of remaining) {
        cascade.push({ ...rem, status: rem.stated ? 'not_met' : 'auto_met' });
      }
      break;
    }

    const matchedCandDisplay = bestMatchedCandTitle || candTierSlot?.evidenceText || tierMatchedLabels[0] || 'Completed qualification verified';
    const comparison: NonNullable<PrerequisiteQualificationTier['qualificationComparison']> = {
      levelMet: true,
      vacancyQualification: vTier.requirementText,
      candidateQualification: matchedCandDisplay,
      matchType: bestMatchKind === 'general' ? 'general' : tierUsedEquivalent ? 'relevant' : 'exact',
      passed: true,
      reason:
        bestMatchKind === 'general'
          ? `Level met — general ${vTier.label} accepted ("${matchedCandDisplay}").`
          : tierUsedEquivalent
          ? `Level met & relevant qualification verified ("${matchedCandDisplay}" aligns with "${vTier.requirementText}").`
          : `Level met & exact qualification field matched ("${matchedCandDisplay}" ≈ "${vTier.requirementText}").`,
    };

    cascade.push({
      ...vTier,
      status: 'met',
      matchedEvidence: matchedCandDisplay,
      equivalentApplied: tierUsedEquivalent ? tierMatchedLabels.join(', ') || `NQF ${nqfEval?.candidateNqf} pathway` : undefined,
      qualificationComparison: comparison,
    });
  }

  // Layer 2: Evaluate non-qualification mandatory items (compliance, registrations, licences, years)
  // for audit & compliance weighting, while using ONLY isolated qualifications for Prerequisite Gate halting!
  const candYears =
    typeof params.candidateYears === 'number'
      ? params.candidateYears
      : computeCandidateYearsFallback(resume, candSections.relevantExperience.totalYears);
  const vacRegs = vacSections.prerequisites.registrationsAndLicences || [];
  const rawMandReqList = Array.from(
    new Set([
      ...vacRegs,
      ...(vacSections.prerequisites.mandatoryRequirements || []),
    ])
  ).filter(Boolean);
  const gateCompRefs = [
    ...(vacSections.roleSpecificCompetencies?.items || []),
    ...(Array.isArray(vacancy.skillsRequired) ? vacancy.skillsRequired : []),
    ...(Array.isArray(vacancy.domainCompetencies) ? vacancy.domainCompetencies : []),
    ...(Array.isArray(vacancy.extractedParameters?.skillsRequired?.hardAndTechnical)
      ? vacancy.extractedParameters.skillsRequired.hardAndTechnical
      : []),
    ...(Array.isArray(vacancy.extractedParameters?.skillsRequired?.toolsAndSoftware)
      ? vacancy.extractedParameters.skillsRequired.toolsAndSoftware
      : []),
    ...(Array.isArray(vacancy.extractedParameters?.skillsRequired?.regulatoryKnowledge)
      ? vacancy.extractedParameters.skillsRequired.regulatoryKnowledge
      : []),
  ];
  const gateAptRefs = [
    ...(vacSections.cultureAddAndValues?.items || []),
    ...(Array.isArray(vacancy.aptitudes) ? vacancy.aptitudes : []),
    ...(Array.isArray(vacancy.extractedParameters?.skillsRequired?.softAndBehavioral)
      ? vacancy.extractedParameters.skillsRequired.softAndBehavioral
      : []),
  ];
  const gateSkillRefs = [
    ...(Array.isArray(vacancy.skills) ? vacancy.skills : []),
    ...(Array.isArray(vacancy.requiredSkills) ? vacancy.requiredSkills : []),
    ...(Array.isArray(vacancy.preferredSkills) ? vacancy.preferredSkills : []),
    ...(Array.isArray(vacancy.niceToHaveSkills) ? vacancy.niceToHaveSkills : []),
  ];
  const mandReqList = excludeCompetenciesAndAptitudesFromRequirements(
    rawMandReqList,
    gateCompRefs,
    gateAptRefs,
    gateSkillRefs
  );

  const candRegCorpus = `${candSections.prerequisites.registrationsAndLicences.join(' ')} ${(resume.professionalRegistrations || []).join(' ')} ${fullCandExpAndSkillsText}`.toLowerCase();
  const candDriving = String(resume.personalInfo?.drivingLicense || '').trim();
  const candDrivingCodeRank = (txt: string): number => {
    const l = txt.toLowerCase();
    if (!l || /\b(none|no\s+driv|learner|unlicensed)\b/.test(l)) return 0;
    if (/\b(code\s*14|\bec1?\b)\b/.test(l)) return 4;
    if (/\b(code\s*10|\bc1\b)\b/.test(l)) return 3;
    if (/\b(code\s*(?:8|b|eb)|\beb\b|light\s*motor)\b/.test(l)) return 2;
    if (/\b(code\s*a|motorcycle|driver'?s?\s*licen[cs]e|driving\s*licen[cs]e|yes|valid)\b/.test(l)) return 1;
    return 0;
  };
  const candLicRank = Math.max(candDrivingCodeRank(candDriving), candDrivingCodeRank(candRegCorpus));
  const candHasPrdp = /\b(prdp|pdp|professional\s+driving\s+permit)\b/i.test(`${candDriving} ${candRegCorpus}`);

  if (prerequisitesPassed && nqfEval && nqfEval.handled && !nqfEval.passed) {
    prerequisitesPassed = false;
    failedReason = nqfEval.reason;
  }

  const mandatoryRequirementChecks: Array<{ requirement: string; met: boolean; evidence?: string }> = [];
  let matchedRegsCount = 0;

  if (prerequisitesPassed && mandReqList.length > 0) {
    for (const mandItem of mandReqList) {
      const checks: Array<{ ok: boolean; evidence: string }> = [];

      // 1) Mandatory minimum years experience check (scored in Experience section; never halts qualification gate)
      if (/\b(\d+)\+?\s*(?:years?|yrs?)\b/i.test(mandItem)) {
        const yrM = mandItem.match(/\b(\d+)\b/);
        const reqY = yrM ? parseInt(yrM[1], 10) : 0;
        const hasPostReg = /\b(post[- ]?registration|after\s+registration)\b/i.test(mandItem);
        const minAccept = hasPostReg ? reqY : reqY >= 3 ? Math.max(1, Math.floor(reqY * 0.6)) : reqY;
        const yrOk = reqY <= 0 || candYears >= minAccept;
        checks.push({
          ok: yrOk,
          evidence: yrOk ? `CV reflects ${candYears} yr(s)` : `Requires ${minAccept}+ yr(s), CV reflects ${candYears} yr(s)`,
        });
      }

      // 2) Driver's licence & PrDP hierarchy (generic licence passes for ANY non-learner code >= 1)
      if (/\b(driver'?s?\s*licen[cs]e|driving\s*licen[cs]e|prdp|professional\s+driving\s+permit|code\s*(?:8|10|14|b|eb|c1|ec|a))\b/i.test(mandItem)) {
        const reqPrdp = /\b(prdp|professional\s+driving\s+permit)\b/i.test(mandItem);
        const reqRank = /\b(code\s*14|\bec1?\b)\b/i.test(mandItem)
          ? 4
          : /\b(code\s*10|\bc1\b)\b/i.test(mandItem)
          ? 3
          : /\b(code\s*(?:8|b|eb))\b/i.test(mandItem)
          ? 2
          : 1;
        const licOk = candLicRank >= reqRank && (!reqPrdp || candHasPrdp);
        checks.push({
          ok: licOk,
          evidence: candDriving || (candLicRank > 0 ? 'Licence noted on CV' : 'No driving licence listed'),
        });
      }

      // 3) Statutory council registrations + PSIRA Grade hierarchy
      if (/\bsanc\b|nursing\s+council/i.test(mandItem)) {
        const sancOk = /\bsanc\b|south\s+african?\s+nursing\s+council/i.test(candRegCorpus);
        if (sancOk) matchedRegsCount++;
        checks.push({
          ok: sancOk,
          evidence: sancOk ? 'SANC registration verified' : 'Missing SANC registration',
        });
      } else if (/\bhpcsa\b/i.test(mandItem)) {
        const hpcsaOk = /\bhpcsa\b|health\s+professions\s+council/i.test(candRegCorpus);
        if (hpcsaOk) matchedRegsCount++;
        checks.push({ ok: hpcsaOk, evidence: hpcsaOk ? 'HPCSA verified' : 'Missing HPCSA registration' });
      } else if (/\bsapc\b/i.test(mandItem)) {
        const sapcOk = /\bsapc\b|pharmacy\s+council/i.test(candRegCorpus);
        if (sapcOk) matchedRegsCount++;
        checks.push({ ok: sapcOk, evidence: sapcOk ? 'SAPC verified' : 'Missing SAPC registration' });
      } else if (/\bpsira\b/i.test(mandItem)) {
        const hasPsira = /\bpsira\b/i.test(candRegCorpus);
        const reqGradeMatch = mandItem.match(/\bgrade\s*([a-e])\b/i);
        let psiraOk = hasPsira;
        if (hasPsira && reqGradeMatch) {
          const candGradeMatch = candRegCorpus.match(/\bpsira\b[^.\n]{0,25}\bgrade\s*([a-e])\b|\bgrade\s*([a-e])\b[^.\n]{0,20}\bpsira\b/i);
          const cg = (candGradeMatch?.[1] || candGradeMatch?.[2] || '').toUpperCase();
          const rg = reqGradeMatch[1].toUpperCase();
          psiraOk = cg ? cg.charCodeAt(0) <= rg.charCodeAt(0) : true;
        }
        if (psiraOk) matchedRegsCount++;
        checks.push({ ok: psiraOk, evidence: psiraOk ? 'PSIRA verified' : 'Missing/lower PSIRA grade' });
      } else if (/\becsa\b/i.test(mandItem)) {
        const ecsaOk = /\becsa\b/i.test(candRegCorpus);
        if (ecsaOk) matchedRegsCount++;
        checks.push({ ok: ecsaOk, evidence: ecsaOk ? 'ECSA verified' : 'Missing ECSA registration' });
      } else if (/\bsaica\b|ca\s*\(\s*sa\s*\)/i.test(mandItem)) {
        const saicaOk = /\bsaica\b|ca\s*\(\s*sa\s*\)/i.test(candRegCorpus);
        if (saicaOk) matchedRegsCount++;
        checks.push({ ok: saicaOk, evidence: saicaOk ? 'SAICA / CA(SA) verified' : 'Missing SAICA registration' });
      } else if (/\bsace\b/i.test(mandItem)) {
        const saceOk = /\bsace\b/i.test(candRegCorpus);
        if (saceOk) matchedRegsCount++;
        checks.push({ ok: saceOk, evidence: saceOk ? 'SACE verified' : 'Missing SACE registration' });
      } else if (/\blpc\b|admitted\s+attorney/i.test(mandItem)) {
        const lpcOk = /\b(lpc|admitted\s+attorney|admitted\s+advocate|legal\s+practice\s+council)\b/i.test(candRegCorpus);
        if (lpcOk) matchedRegsCount++;
        checks.push({ ok: lpcOk, evidence: lpcOk ? 'LPC verified' : 'Missing LPC admission' });
      } else if (/\b(red\s*seal|trade\s*test)\b/i.test(mandItem)) {
        const tradeOk = /\b(red\s*seal|trade\s*test)\b/i.test(candRegCorpus);
        if (tradeOk) matchedRegsCount++;
        checks.push({ ok: tradeOk, evidence: tradeOk ? 'Red Seal / Trade Test verified' : 'Missing Trade Test / Red Seal' });
      } else if (/\b(samtrac|comsoc|fais|re5|re1|first\s+aid|firefighting|forklift|working\s+at\s+heights)\b/i.test(mandItem)) {
        const toks = mandItem.toLowerCase().match(/\b(samtrac|comsoc|fais|re5|re1|first\s+aid|firefighting|forklift|working\s+at\s+heights)\b/gi) || [];
        const certOk = toks.some((t) => candRegCorpus.includes(t.toLowerCase()));
        if (certOk) matchedRegsCount++;
        checks.push({ ok: certOk, evidence: certOk ? 'Mandatory ticket verified' : 'Missing mandatory ticket' });
      }

      // 4) Fallback informational check for other minimum requirement clauses
      if (checks.length === 0) {
        const overlap = computeTokenOverlapRatio([mandItem], fullCandExpAndSkillsText);
        const ok = overlap.matched.length > 0;
        checks.push({ ok, evidence: ok ? 'Matched on CV' : 'Not evidenced in CV' });
      }

      const met = checks.every((c) => c.ok);
      const evidence = checks.map((c) => c.evidence).filter(Boolean).join(' • ');

      mandatoryRequirementChecks.push({ requirement: mandItem, met, ...(evidence ? { evidence } : {}) });
      // Prerequisite Gate evaluates ONLY isolated formal qualifications (Layer 1 cascade & NQF/SAQA).
      // Non-qualification criteria never trigger a 0% prerequisite gate halt.
    }
  }

  if (!prerequisitesPassed) {
    return {
      formalQualificationsCompliance: {
        score: 0,
        maxScore: 30,
        autoAwarded: false,
        reason: failedReason || 'Prerequisites not met — stopped before scoring',
      },
      roleSpecificCompetencies: {
        score: 0,
        maxScore: 30,
        autoAwarded: false,
        matchedItems: [],
        reason: 'Not evaluated — stopped at Prerequisites gate',
      },
      relevantExperienceTrackRecord: {
        score: 0,
        maxScore: 25,
        autoAwarded: false,
        reason: 'Not evaluated — stopped at Prerequisites gate',
      },
      cultureAddValues: {
        score: 0,
        maxScore: 15,
        autoAwarded: false,
        matchedItems: [],
        reason: 'Not evaluated — stopped at Prerequisites gate',
      },
      prerequisiteCascade: cascade,
      mandatoryRequirementChecks,
      prerequisitesPassed: false,
      failedPrerequisiteReason: failedReason,
      totalScore: 0,
    };
  }

  // =========================================================================
  // ALL PREREQUISITES PASSED -> SCORE OUT OF 100% (30 + 30 + 25 + 15)
  // =========================================================================

  // 1. Formal Qualifications & Compliance (30%)
  let formalScore = 30;
  let formalAuto = false;
  let formalReason = '';
  const hasFormalCriteria =
    statedQualificationCount > 0 ||
    vacRegs.length > 0 ||
    vacSections.prerequisites.formalComplianceItems.length > 0 ||
    Boolean(nqfEval && nqfEval.handled);
  if (!hasFormalCriteria) {
    formalScore = 30;
    formalAuto = true;
    formalReason = 'Not stated — Automatic 30%';
  } else if (nqfEval && nqfEval.handled) {
    const complianceScoreRatio = vacRegs.length > 0 ? matchedRegsCount / vacRegs.length : 1;
    if (nqfEval.isPartialMatch) {
      // Partial education points (~18/30 = 60%) when candidate is 1 NQF level below with equivalent/experience pathway
      formalScore = Math.max(0, Math.min(30, Math.round(nqfEval.formalScore * (0.85 + 0.15 * complianceScoreRatio))));
    } else {
      formalScore = Math.max(0, Math.min(30, Math.round(nqfEval.formalScore * (0.8 + 0.2 * complianceScoreRatio))));
    }
    formalReason = `${nqfEval.reason} (${formalScore}/30)`;
  } else {
    let baseQualPct = 1;
    if (statedQualificationCount > 0) {
      const totalHits = exactQualificationHits + equivalentQualificationHits;
      baseQualPct = totalHits > 0
        ? (exactQualificationHits + equivalentQualificationHits * 0.88) / totalHits
        : 0.9;
    }
    const complianceScoreRatio =
      vacRegs.length > 0 ? matchedRegsCount / vacRegs.length : 1;
    formalScore = Math.max(0, Math.min(30, Math.round((baseQualPct * 0.8 + complianceScoreRatio * 0.2) * 30)));
    if (exactQualificationHits > 0 && equivalentQualificationHits === 0 && complianceScoreRatio === 1) {
      formalScore = 30;
    }
    formalReason =
      equivalentQualificationHits > 0 && exactQualificationHits === 0
        ? `Matched via relevant/equivalent SA qualification (${formalScore}/30)`
        : `Completed formal qualifications & compliance verified (${formalScore}/30)`;
  }

  // 2. Role-Specific Competencies & Technical Skills (30%)
  let compScore = 30;
  let compAuto = false;
  let compMatched: string[] = [];
  let compReason = '';
  if (!vacSections.roleSpecificCompetencies.stated || vacSections.roleSpecificCompetencies.items.length === 0) {
    compScore = 30;
    compAuto = true;
    compReason = 'Not stated — Automatic 30%';
  } else {
    const overlap = computeTokenOverlapRatio(vacSections.roleSpecificCompetencies.items, fullCandExpAndSkillsText);
    compMatched = overlap.matched;
    compScore = Math.max(0, Math.min(30, Math.round(overlap.ratio * 30)));
    compReason = `Matched ${compMatched.length} of ${vacSections.roleSpecificCompetencies.items.length} stated competencies/skills (${compScore}/30)`;
  }

  // 3. Relevant Experience & Track Record (25%)
  let expScore = 25;
  let expAuto = false;
  let expReason = '';
  if (!vacSections.relevantExperience.stated) {
    expScore = 25;
    expAuto = true;
    expReason = 'Not stated — Automatic 25%';
  } else {
    const reqY = vacSections.relevantExperience.minYears || 0;
    const yearsRatio = reqY <= 0 ? (candYears > 0 ? 1 : 0.85) : Math.min(1, candYears / reqY);
    const yearsPts = Math.round(yearsRatio * 12);

    const candRolesAndTrack = [
      resume.personalInfo?.title || '',
      ...(resume.experience || []).map((e) => `${e.role || ''} ${e.company || ''} ${(e.highlights || []).join(' ')}`),
      ...candSections.relevantExperience.roles,
      ...candSections.relevantExperience.trackRecord,
      resume.summary || '',
    ]
      .filter(Boolean)
      .join(' ');
    const roleAndTrackTargets = Array.from(
      new Set([
        ...vacSections.relevantExperience.roles,
        ...vacSections.relevantExperience.trackRecord,
        ...(vacancy.title ? [String(vacancy.title)] : []),
        ...(vacancy.actualFunctionalRole ? [String(vacancy.actualFunctionalRole)] : []),
      ].map((s) => String(s || '').trim()).filter(Boolean))
    );
    const roleOverlap = computeTokenOverlapRatio(roleAndTrackTargets, candRolesAndTrack);
    const rolePts = Math.round(roleOverlap.ratio * 13);
    expScore = Math.max(0, Math.min(25, yearsPts + rolePts));
    expReason = `${candYears} yrs experience${reqY > 0 ? ` vs ${reqY}+ yrs stated` : ''} & role track record (${expScore}/25)`;
  }

  // 4. Culture Add & Values Alignment (15%)
  let cultureScore = 15;
  let cultureAuto = false;
  let cultureMatched: string[] = [];
  let cultureReason = '';
  if (!vacSections.cultureAddAndValues.stated || vacSections.cultureAddAndValues.items.length === 0) {
    cultureScore = 15;
    cultureAuto = true;
    cultureReason = 'Not stated — Automatic 15%';
  } else {
    const candCultureCorpus = `${candSections.cultureAddAndValues.items.join(' ')} ${fullCandExpAndSkillsText}`;
    const overlap = computeTokenOverlapRatio(vacSections.cultureAddAndValues.items, candCultureCorpus);
    cultureMatched = overlap.matched;
    cultureScore = Math.max(0, Math.min(15, Math.round(overlap.ratio * 15)));
    cultureReason = `Aligned on ${cultureMatched.length} of ${vacSections.cultureAddAndValues.items.length} stated values/attributes (${cultureScore}/15)`;
  }

  const totalScore = Math.max(0, Math.min(100, formalScore + compScore + expScore + cultureScore));

  return {
    formalQualificationsCompliance: {
      score: formalScore,
      maxScore: 30,
      autoAwarded: formalAuto,
      reason: formalReason,
    },
    roleSpecificCompetencies: {
      score: compScore,
      maxScore: 30,
      autoAwarded: compAuto,
      matchedItems: compMatched,
      reason: compReason,
    },
    relevantExperienceTrackRecord: {
      score: expScore,
      maxScore: 25,
      autoAwarded: expAuto,
      reason: expReason,
    },
    cultureAddValues: {
      score: cultureScore,
      maxScore: 15,
      autoAwarded: cultureAuto,
      matchedItems: cultureMatched,
      reason: cultureReason,
    },
    prerequisiteCascade: cascade,
    mandatoryRequirementChecks,
    prerequisitesPassed: true,
    totalScore,
  };
}

export function inferDeterministicNqfLevel(text: string, explicit?: string | number | null): number {
  if (explicit !== undefined && explicit !== null && explicit !== '') {
    const num = Number(String(explicit).replace(/[^\d.]/g, ''));
    if (Number.isFinite(num) && num >= 1 && num <= 10) return Math.round(num);
  }
  const low = String(text || '').toLowerCase();
  const m = low.match(/\bnqf\s*(?:level|lvl)?\s*[:\-]?\s*(10|[1-9])\b/);
  if (m) return Number(m[1]);
  if (/\b(doctorate|doctoral|phd|dphil|dtech)\b/.test(low)) return 10;
  if (/\b(master|masters|mba|msc|mcom|mtech|mmed|llm|mpa)\b/.test(low)) return 9;
  if (/\b(honours|hons|postgraduate\s+diploma|pgdip|nursing\s+management|mbchb|bds\b|bchd\b)\b/.test(low)) return 8;
  if (/\b(bachelor|btech|b\.?tech|bcur|bcom|bsc|llb|bed|beng|bpharm|bdt\b|boh\b|bcmp\b|bphysio|boptom|advanced\s+diploma|pgce)\b/.test(low)) return 7;
  if (/\b(national\s+diploma|ndip|n\.?dip|diploma|national\s+n\s+diploma|n6|r425)\b/.test(low)) return 6;
  if (/\b(higher\s+certificate|hcert|n4|n5)\b/.test(low)) return 5;
  if (/\b(grade\s*12|matric|nsc|national\s+senior\s+certificate|ncv\s*(?:level)?\s*4|n3|red\s*seal|trade\s*test)\b/.test(low)) {
    return 4;
  }
  if (/\b(ncv\s*(?:level)?\s*3|n2|grade\s*11)\b/.test(low)) return 3;
  if (/\b(ncv\s*(?:level)?\s*2|n1|grade\s*10)\b/.test(low)) return 2;
  return 0;
}

export function inferDeterministicFieldOfLearning(text: string): string {
  const low = String(text || '').toLowerCase();
  if (/\b(nurs|midwif|sanc|r425|bcur|pharmac|medical|health|clinical|dentist|dental|oral\s+hygien|bds\b|bchd\b|bdt\b|boh\b|mbchb|mmed|bcmp|physiotherap|occupational\s+therap|radiograph|optometr)\b/.test(low)) {
    return 'Health Sciences and Social Services';
  }
  if (/\b(account|financ|audit|tax|bcom|human\s+resource|hr\b|industrial\s+psycholog|public\s+(?:admin|management)|business|supply\s+chain|logistics|commerce)\b/.test(low)) {
    return 'Business, Commerce and Management Studies';
  }
  if (/\b(software|computer|information\s+technology|\bit\b|data|cyber|network|informatics)\b/.test(low)) {
    return 'Information and Communication Technology';
  }
  if (/\b(civil|mechanical|electrical|engineering|artisan|millwright|fitter|electrician|plumber|welder|diesel|construction)\b/.test(low)) {
    return 'Manufacturing, Engineering and Technology';
  }
  if (/\b(law|legal|llb|policing|forensic|compliance)\b/.test(low)) {
    return 'Law, Military Science and Security';
  }
  if (/\b(education|teach|pgce|bed\b|assessor|facilitator|moderator|odetdp)\b/.test(low)) {
    return 'Education, Training and Development';
  }
  return 'General and Multidisciplinary';
}

export function normalizeCandidateQualificationsDeterministic(
  resume: ResumeData
): NormalizedCandidateQualification[] {
  const out: NormalizedCandidateQualification[] = [];
  for (const edu of resume.education || []) {
    if (isEduRecordIncomplete(edu)) continue;
    const eduAny = edu as unknown as Record<string, unknown>;
    const rawDegree = String(edu.degree || edu.course || edu.qualificationLevel || '').trim();
    const rawField = String(edu.field || eduAny.fieldOfStudy || edu.stream || edu.major || '').trim();
    if (!rawDegree && !rawField) continue;
    const combined = `${edu.qualificationLevel || ''} ${rawDegree} ${rawField}`.trim();
    const nqfLevel = inferDeterministicNqfLevel(combined, (eduAny.nqfLevel as string | number | undefined) ?? edu.qualificationLevel) || 4;
    const fieldOfLearning = inferDeterministicFieldOfLearning(combined);
    out.push({
      saqaId: null,
      rawInput: combined,
      rawDegree: rawDegree || rawField,
      rawFieldOfStudy: rawField || rawDegree,
      canonicalTitle: rawDegree || rawField,
      nqfLevel,
      qualificationType: rawDegree || 'Qualification',
      fieldOfLearning,
      subFramework: nqfLevel <= 4 ? 'GFETQSF' : 'HEQSF',
      matchType: 'alias',
      matchConfidence: 0.78,
    });
  }
  for (const cert of resume.certifications || []) {
    const certAny = cert as unknown as Record<string, unknown>;
    const name = typeof cert === 'string' ? cert.trim() : String(certAny?.name || '').trim();
    if (!name) continue;
    const nqfLevel = inferDeterministicNqfLevel(name);
    if (nqfLevel <= 0) continue;
    const issuerOrName = typeof cert === 'string' ? name : String(certAny?.issuer || name).trim();
    out.push({
      saqaId: null,
      rawInput: name,
      rawDegree: name,
      rawFieldOfStudy: issuerOrName,
      canonicalTitle: name,
      nqfLevel,
      qualificationType: /\b(red\s+seal|trade\s+test)\b/i.test(name) ? 'Occupational Certificate' : 'Certificate',
      fieldOfLearning: inferDeterministicFieldOfLearning(name),
      subFramework: /\b(red\s+seal|trade\s+test)\b/i.test(name) ? 'OQSF' : 'HEQSF',
      matchType: 'alias',
      matchConfidence: 0.75,
    });
  }
  return out;
}

interface StructuredNqfEvaluation {
  handled: boolean;
  passed: boolean;
  formalScore: number;
  isPartialMatch: boolean;
  candidateNqf: number;
  reason: string;
}

function evaluateStructuredNqfRequirements(
  resume: ResumeData,
  deducedProfile: DeducedCandidateProfile | undefined,
  vacancy: Partial<JobVacancy> & Record<string, any>,
  qualReqs?: VacancyQualificationRequirements
): StructuredNqfEvaluation | null {
  if (!qualReqs || !qualReqs.minimumNqfLevel || qualReqs.minimumNqfLevel < 1) {
    return null;
  }

  const normalizedCand: NormalizedCandidateQualification[] = [
    ...(deducedProfile?.normalizedQualifications || []),
    ...normalizeCandidateQualificationsDeterministic(resume),
  ];

  if (normalizedCand.length === 0) {
    return {
      handled: true,
      passed: false,
      formalScore: 0,
      isPartialMatch: false,
      candidateNqf: 0,
      reason: `Requires minimum NQF Level ${qualReqs.minimumNqfLevel}; no completed formal qualification found on CV.`,
    };
  }

  const candidateMaxNqf = Math.max(...normalizedCand.map((q) => q.nqfLevel));
  const vacMatched = qualReqs.matchedQualifications || [];
  const vacSaqaIds = new Set(vacMatched.map((m) => m.saqaId));
  const vacMatchedTitleText = vacMatched.map((m) => m.title).join(' ');
  const vacRawText = qualReqs.discrepancyFlagged ? '' : (qualReqs.rawRequirementLines || []).join(' ');
  const vacHasSpecificDiscipline =
    detectDisciplineFamilies(vacMatchedTitleText || vacRawText).length > 0 ||
    extractSpecificQualificationTokens(vacMatchedTitleText || vacRawText).length > 0;
  const vacTextForDiscipline = vacHasSpecificDiscipline
    ? `${vacMatchedTitleText} ${vacRawText}`.trim()
    : `${vacMatchedTitleText} ${vacRawText} ${stripPostAndSalaryGrades(vacancy.title || '')}`.trim();

  const isAligned = (cand: NormalizedCandidateQualification): boolean => {
    const candText = `${cand.canonicalTitle} ${cand.rawDegree || cand.rawInput || ''} ${cand.rawFieldOfStudy || ''}`;
    if (vacMatched.length === 0) {
      if (vacRawText.trim()) {
        return isDisciplineCompatible(vacTextForDiscipline, candText).matched;
      }
      return true; // Generic NQF requirement ("Any NQF 6")
    }
    if (cand.saqaId && vacSaqaIds.has(cand.saqaId)) return true;
    return isDisciplineCompatible(vacTextForDiscipline, candText).matched;
  };

  // Check full match: candidate holds NQF >= minimumNqfLevel AND aligned field/SAQA
  const fullAligned = normalizedCand.find((c) => c.nqfLevel >= qualReqs.minimumNqfLevel && isAligned(c));
  if (fullAligned) {
    const idNote = fullAligned.saqaId ? ` [SAQA ${fullAligned.saqaId}]` : '';
    const targetNote =
      vacMatched.length > 0 ? `${vacMatched[0].title} (min NQF ${qualReqs.minimumNqfLevel})` : `NQF Level ${qualReqs.minimumNqfLevel}`;
    return {
      handled: true,
      passed: true,
      formalScore: 30,
      isPartialMatch: false,
      candidateNqf: fullAligned.nqfLevel,
      reason: `Completed ${fullAligned.canonicalTitle}${idNote} (NQF ${fullAligned.nqfLevel}) aligns with ${targetNote}`,
    };
  }

  // Check partial match: candidate holds NQF === minimumNqfLevel - 1 AND equivalent/experience alternative allowed AND aligned
  const allowPartialPath = Boolean(qualReqs.acceptsEquivalent || qualReqs.experienceAlternativeAllowed);
  const partialAligned = allowPartialPath
    ? normalizedCand.find((c) => c.nqfLevel === qualReqs.minimumNqfLevel - 1 && isAligned(c))
    : undefined;

  if (partialAligned) {
    return {
      handled: true,
      passed: true,
      formalScore: 18,
      isPartialMatch: true,
      candidateNqf: partialAligned.nqfLevel,
      reason: `Partial qualification match: holds NQF Level ${partialAligned.nqfLevel} (${partialAligned.canonicalTitle}) vs required NQF Level ${qualReqs.minimumNqfLevel}; accepted via equivalent/experience alternative pathway`,
    };
  }

  // Check if candidate meets NQF level numerically, but completely wrong domain
  const sameOrHigherDifferentField = normalizedCand.find((c) => c.nqfLevel >= qualReqs.minimumNqfLevel);
  if (sameOrHigherDifferentField && (vacMatched.length > 0 || vacRawText.trim())) {
    const vacTargetLabel = vacMatched.length > 0 ? vacMatched[0].title : qualReqs.rawRequirementLines[0] || vacancy.title || 'specified qualification';
    return {
      handled: true,
      passed: false,
      formalScore: 0,
      isPartialMatch: false,
      candidateNqf: sameOrHigherDifferentField.nqfLevel,
      reason: `Qualification level met (NQF ${sameOrHigherDifferentField.nqfLevel}), but field mismatch: candidate holds "${sameOrHigherDifferentField.canonicalTitle}", whereas vacancy requires "${vacTargetLabel}"`,
    };
  }

  return {
    handled: true,
    passed: false,
    formalScore: 0,
    isPartialMatch: false,
    candidateNqf: candidateMaxNqf,
    reason: `Requires minimum NQF Level ${qualReqs.minimumNqfLevel}; candidate's highest completed level is NQF Level ${candidateMaxNqf}`,
  };
}
