import { CoachStoredAnswer } from '../types/resume';
import {
  SA_TERTIARY_TYPES,
  SA_TERTIARY_NCV_LEVELS,
  SA_TERTIARY_NATED_LEVELS,
  SA_TERTIARY_GENERAL_LEVELS,
  SA_UNIVERSITY_ALL_LEVELS,
} from '../data/saInstitutionsCourses';
import { HIGH_SCHOOL_GRADE_OPTIONS } from './cvMatchParameters';

export const CV_QUESTION_CODES = [
  'Q_PERSONAL_NAME',
  'Q_PERSONAL_MIDDLE_MAIDEN',
  'Q_PERSONAL_TITLE',
  'Q_PERSONAL_ID_MARITAL',
  'Q_PERSONAL_DRIVING_LICENSE',
  'Q_LANGUAGES_LIST',
  'Q_CONTACT_EMAIL_PHONE',
  'Q_CONTACT_WHATSAPP_WEBSITE',
  'Q_CONTACT_ADDRESS',
  'Q_EDU_WHICH',
  'Q_EDU_HIGH_SCHOOL_DETAILS',
  'Q_EDU_HIGH_SCHOOL_SUBJECTS',
  'Q_EDU_TERTIARY_DETAILS',
  'Q_EDU_TERTIARY_SUBJECTS',
  'Q_EDU_UNIVERSITY_DETAILS',
  'Q_EDU_UNIVERSITY_MODULES',
  'Q_EDU_ADD_ANOTHER',
  'Q_EXP_DETAILS',
  'Q_EXP_HIGHLIGHTS',
  'Q_EXP_REFERENCE',
  'Q_EXP_ADD_ANOTHER',
  'Q_SKILLS_LIST',
  'Q_TOOLS_LIST',
  'Q_REF_DETAILS',
  'Q_REF_ADD_ANOTHER',
  'Q_SUMMARY',
  'Q_CLARIFICATION',
  'Q_CV_EDIT',
] as const;

export type CvQuestionCode = (typeof CV_QUESTION_CODES)[number];

const VALID_CODE_SET = new Set<string>([...CV_QUESTION_CODES, 'Q_WELCOME_BACK']);

export function isValidQuestionCode(code: unknown): code is CvQuestionCode {
  return typeof code === 'string' && VALID_CODE_SET.has(code.trim());
}

export function isEducationQuestionCode(code?: string): boolean {
  return typeof code === 'string' && code.startsWith('Q_EDU_');
}

export function detectCvEditIntent(text: string): boolean {
  const s = String(text || '').trim();
  if (!s) return false;
  return /\b(edit|change|update|fix|correct|replace|remove|delete|modify|wrong|typo|mistake|instead of|rename)\b/i.test(s);
}

/**
 * Hard sections (Education, Skills, Languages, plus edits touching them)
 * are stored immediately with their questionCode and routed to slow/deep high-accuracy processing.
 */
export function isHardAccuracyQuestionCode(
  code?: string,
  answerText = '',
  questionText = ''
): boolean {
  const c = String(code || '').trim();
  if (
    c.startsWith('Q_EDU_') ||
    c === 'Q_SKILLS_LIST' ||
    c === 'Q_LANGUAGES_LIST'
  ) {
    return true;
  }

  const combined = `${questionText} ${answerText}`.toLowerCase();
  const touchesHardTopic =
    /\b(school|high\s*school|matric|grade\s*\d+|tertiary|tvet|college|ncv|nated|n[1-6]\b|nqf|diploma|certificate|degree|bachelor|honours|master|phd|university|unisa|uct|wits|uj|up|tut|cput|dut|ukzn|subjects?|modules?|qualification|aptitudes?|competenc(?:y|ies)|skills?|languages?|isizulu|isixhosa|afrikaans|sepedi|setswana|sesotho|xitsonga|siswati|tshivenda|isindebele)\b/i.test(
      combined
    );

  if (c === 'Q_CV_EDIT' || c === 'Q_CLARIFICATION') {
    return touchesHardTopic;
  }

  // Also catch spontaneous cross-section replies where user provides education/skills/languages early
  if (
    /\b(matric|ncv|nated|n[1-6]\b|bcom|bsc|ba\b|btech|diploma|university|college|high\s*school|subjects?:|aptitudes?:|competenc(?:y|ies):|skills?:|languages?:)\b/i.test(
      answerText
    )
  ) {
    return true;
  }

  return false;
}

export function inferQuestionCodeFromQuestionText(questionText: string): CvQuestionCode {
  const q = String(questionText || '').toLowerCase();
  if (!q.trim()) return 'Q_PERSONAL_NAME';

  if (/\b(typo|confirm|did you mean|is that|spelled|spelling|clarify)\b/i.test(q)) {
    return 'Q_CLARIFICATION';
  }
  if (/\b(summary|career summary|summary options|tailored.*summary|choose one.*summary)\b/i.test(q)) {
    return 'Q_SUMMARY';
  }
  if (/\b(another qualification|add another.*(?:qualification|education|school|college|university)|tertiary or university)\b/i.test(q)) {
    return 'Q_EDU_ADD_ANOTHER';
  }
  if (/\b(high\s*school|matric|school)\b.*\b(subjects?)\b|\b(list.*subjects?|subjects?.*high\s*school)\b/i.test(q)) {
    return 'Q_EDU_HIGH_SCHOOL_SUBJECTS';
  }
  if (/\b(tertiary|college|tvet|ncv|nated)\b.*\b(subjects?|modules?)\b|\b(subjects?\s*or\s*modules?|list.*modules?)\b/i.test(q)) {
    return 'Q_EDU_TERTIARY_SUBJECTS';
  }
  if (/\b(university)\b.*\b(modules?|subjects?|major)\b/i.test(q)) {
    return 'Q_EDU_UNIVERSITY_MODULES';
  }
  if (/\b(high\s*school|school attended|grade.*year|which school)\b/i.test(q)) {
    return 'Q_EDU_HIGH_SCHOOL_DETAILS';
  }
  if (/\b(tertiary|tvet|college|ncv|nated|higher certificate|national diploma|qcto|trade)\b/i.test(q)) {
    return 'Q_EDU_TERTIARY_DETAILS';
  }
  if (/\b(university|bachelor|honours|master|doctorate|phd|degree)\b/i.test(q)) {
    return 'Q_EDU_UNIVERSITY_DETAILS';
  }
  if (/\b(education|qualification|qualify)\b/i.test(q)) {
    return 'Q_EDU_WHICH';
  }
  if (/\b(competenc(?:y|ies)|technical\s*skills?|certifications?|workplace\s*tools?|software|equipment|systems|pos|erp|pastel|psira|forklift|first aid)\b/i.test(q)) {
    return 'Q_TOOLS_LIST';
  }
  if (/\b(aptitudes?|culture\s*add|work\s*style|core skills|skills you have|list.*skills|what skills)\b/i.test(q)) {
    return 'Q_SKILLS_LIST';
  }
  if (/\b(languages?|speak)\b/i.test(q)) {
    return 'Q_LANGUAGES_LIST';
  }
  if (/\b(achievements?|responsibilities|duties|what did you do)\b/i.test(q)) {
    return 'Q_EXP_HIGHLIGHTS';
  }
  if (/\b(company reference|supervisor|manager.*reference|referee.*work)\b/i.test(q)) {
    return 'Q_EXP_REFERENCE';
  }
  if (/\b(another job|another company|another role|another work)\b/i.test(q)) {
    return 'Q_EXP_ADD_ANOTHER';
  }
  if (/\b(work experience|company|employer|job title|worked|role|start date|end date)\b/i.test(q)) {
    return 'Q_EXP_DETAILS';
  }
  if (/\b(another reference)\b/i.test(q)) {
    return 'Q_REF_ADD_ANOTHER';
  }
  if (/\b(character reference|reference|referee|relationship)\b/i.test(q)) {
    return 'Q_REF_DETAILS';
  }
  if (/\b(street|suburb|city|postal|area code|physical address|where do you live|address)\b/i.test(q)) {
    return 'Q_CONTACT_ADDRESS';
  }
  if (/\b(whatsapp|website|portfolio|linkedin)\b/i.test(q)) {
    return 'Q_CONTACT_WHATSAPP_WEBSITE';
  }
  if (/\b(email|phone|cell|mobile|contact)\b/i.test(q)) {
    return 'Q_CONTACT_EMAIL_PHONE';
  }
  if (/\b(driving|driver'?s|licen[cs]e|code\s*8|code\s*10|code\s*14)\b/i.test(q)) {
    return 'Q_PERSONAL_DRIVING_LICENSE';
  }
  if (/\b(id\s*number|national id|marital)\b/i.test(q)) {
    return 'Q_PERSONAL_ID_MARITAL';
  }
  if (/\b(professional title|headline|job target)\b/i.test(q)) {
    return 'Q_PERSONAL_TITLE';
  }
  if (/\b(middle name|maiden name)\b/i.test(q)) {
    return 'Q_PERSONAL_MIDDLE_MAIDEN';
  }
  if (/\b(name and surname|your name|full name)\b/i.test(q)) {
    return 'Q_PERSONAL_NAME';
  }

  return 'Q_PERSONAL_NAME';
}

export function extractQuestionCodeTag(
  rawReply: string,
  fallbackQuestionText?: string
): { cleanText: string; questionCode: CvQuestionCode } {
  const raw = String(rawReply || '');
  let parsedCode: CvQuestionCode | null = null;
  const tagRegex = /\[QCODE\s*:\s*([A-Z0-9_]+)\s*\]/gi;
  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(raw)) !== null) {
    const candidate = String(match[1] || '').trim().toUpperCase();
    if (isValidQuestionCode(candidate)) {
      parsedCode = candidate;
    }
  }
  const cleanText = raw.replace(tagRegex, '').replace(/\s+\n/g, '\n').trim();
  const questionCode = parsedCode || inferQuestionCodeFromQuestionText(fallbackQuestionText || cleanText);
  return { cleanText, questionCode };
}

export function resolveTurnQuestionCode(
  lastAssistantCode: string | undefined,
  lastAssistantQuestion: string,
  userAnswer: string
): CvQuestionCode {
  if (detectCvEditIntent(userAnswer)) {
    return 'Q_CV_EDIT';
  }
  if (isValidQuestionCode(lastAssistantCode)) {
    return lastAssistantCode;
  }
  return inferQuestionCodeFromQuestionText(lastAssistantQuestion);
}

export function getQuestionCodeTopicGroup(code: string): string {
  if (code.startsWith('Q_EDU_')) return 'education';
  if (code === 'Q_SKILLS_LIST') return 'skills';
  if (code === 'Q_TOOLS_LIST') return 'tools';
  if (code === 'Q_LANGUAGES_LIST') return 'languages';
  if (code.startsWith('Q_EXP_')) return 'experience';
  if (code.startsWith('Q_CONTACT_')) return 'contact';
  if (code.startsWith('Q_PERSONAL_')) return 'personal';
  if (code.startsWith('Q_REF_')) return 'references';
  if (code === 'Q_SUMMARY') return 'summary';
  return 'general';
}

/**
 * Uses stored questionCode tags to locate relevant prior answers when the user edits their CV
 * or when the deep background processor needs full context across related turns (e.g. school + subjects).
 */
export function findRelevantCodedAnswers(
  codedAnswers: CoachStoredAnswer[] = [],
  queryOrCodes: string | string[]
): CoachStoredAnswer[] {
  const list = Array.isArray(codedAnswers) ? codedAnswers : [];
  if (list.length === 0) return [];

  if (Array.isArray(queryOrCodes)) {
    const wanted = new Set(queryOrCodes.map((c) => String(c || '').trim()));
    return list.filter((a) => wanted.has(String(a.questionCode || '')));
  }

  const q = String(queryOrCodes || '').toLowerCase();
  const wantedGroups = new Set<string>();

  if (/\b(edu|education|school|high\s*school|matric|grade|college|tertiary|tvet|ncv|nated|university|degree|diploma|certificate|qualif|subject|module)\b/i.test(q)) {
    wantedGroups.add('education');
  }
  if (/\b(skill|skills|ability|competenc)\b/i.test(q)) {
    wantedGroups.add('skills');
  }
  if (/\b(tool|tools|software|equipment|pastel|excel|sap|cert)\b/i.test(q)) {
    wantedGroups.add('tools');
  }
  if (/\b(lang|language|languages|speak)\b/i.test(q)) {
    wantedGroups.add('languages');
  }
  if (/\b(work|exp|experience|job|company|employer|role|date|highlight|duties|responsibilit)\b/i.test(q)) {
    wantedGroups.add('experience');
  }
  if (/\b(contact|phone|cell|email|whatsapp|address|suburb|city|postal|area code|website)\b/i.test(q)) {
    wantedGroups.add('contact');
  }
  if (/\b(name|surname|middle|maiden|title|id\s*number|marital|licen[cs]e|driving)\b/i.test(q)) {
    wantedGroups.add('personal');
  }
  if (/\b(ref|reference|references|referee)\b/i.test(q)) {
    wantedGroups.add('references');
  }
  if (/\b(summary|bio|profile|objective)\b/i.test(q)) {
    wantedGroups.add('summary');
  }

  if (wantedGroups.size === 0) {
    return list.slice(-15);
  }

  return list.filter((a) => {
    const code = String(a.questionCode || '');
    const grp = getQuestionCodeTopicGroup(code);
    return wantedGroups.has(grp) || code === 'Q_CV_EDIT';
  });
}

// ---------- Canonical SA Education Normalizers (matches StepByStepForm dropdowns) ----------

export function normalizeHighSchoolGrade(raw?: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  const lower = s.toLowerCase();
  if (/\b(no formal|none)\b/i.test(lower)) return 'No Formal Education';
  if (/\b(matric|nsc|grade\s*12|gr\.?\s*12|std\s*10|standard\s*10)\b/i.test(lower) || lower === '12') {
    return 'Grade 12 (Matric)';
  }
  const match = lower.match(/\b(?:grade|gr\.?)\s*(\d{1,2})\b|^(\d{1,2})$/);
  if (match) {
    const num = Number(match[1] || match[2]);
    if (num === 12) return 'Grade 12 (Matric)';
    if (num >= 1 && num <= 11) {
      return HIGH_SCHOOL_GRADE_OPTIONS.find((opt) => opt === `Grade ${num}`) || `Grade ${num}`;
    }
  }
  const exact = HIGH_SCHOOL_GRADE_OPTIONS.find((opt) => opt.toLowerCase() === lower);
  return exact || s;
}

export function normalizeTertiaryType(rawType?: string, combinedText = ''): string {
  const raw = String(rawType || '').trim();
  const probe = `${raw} ${combinedText}`.toLowerCase();

  if (/\bncv\b|national certificate \(?vocational\)?/i.test(probe)) return 'NCV';
  if (/\bnated\b|\breport\s*191\b|\bn[1-6]\b|national diploma \(n6\)/i.test(probe)) return 'NATED';
  if (/\bhigher\s*certificate\b/i.test(probe)) return 'Higher Certificate';
  if (/\bnational\s*diploma\b|\bdiploma\b/i.test(probe)) return 'National Diploma';
  if (/\bqcto\b|\boccupational\b|\blearnership\b/i.test(probe)) return 'QCTO / Occupational';
  if (/\btrade\b|\bred\s*seal\b|\bartisan\b|\bshort\s*course\b|\bskills\s*programme\b/i.test(probe)) {
    return 'Trade / Short Course';
  }

  const exact = SA_TERTIARY_TYPES.find((t) => t.toLowerCase() === raw.toLowerCase());
  return exact || raw;
}

export function normalizeTertiaryLevel(
  rawLevel?: string,
  tertiaryType?: string,
  combinedText = ''
): string {
  const raw = String(rawLevel || '').trim();
  const probe = `${raw} ${combinedText}`.toLowerCase();

  const exactAll = [
    ...SA_TERTIARY_NCV_LEVELS,
    ...SA_TERTIARY_NATED_LEVELS,
    ...SA_TERTIARY_GENERAL_LEVELS,
  ].find((opt) => opt.toLowerCase() === raw.toLowerCase());
  if (exactAll) return exactAll;

  if (tertiaryType === 'NCV' || /\bncv\b/i.test(probe)) {
    const m = probe.match(/(?:ncv\s*)?(?:level|l)\s*([1-4])\b|\b([1-4])\b/);
    const lvlNum = m ? m[1] || m[2] : '';
    if (lvlNum) return `NCV Level ${lvlNum}`;
  }

  if (tertiaryType === 'NATED' || /\bnated\b|\bn[1-6]\b/i.test(probe)) {
    if (/national\s*diploma/i.test(probe)) return 'National Diploma (N6)';
    const m = probe.match(/\bn\s*([1-6])\b/i);
    if (m) return `N${m[1]}`;
  }

  if (/higher\s*certificate/i.test(probe)) return 'Higher Certificate (NQF 5)';
  if (/national\s*certificate/i.test(probe)) return 'National Certificate (NQF 5)';
  if (/advanced\s*certificate/i.test(probe)) return 'Advanced Certificate (NQF 6)';
  if (/national\s*diploma|\bdiploma\b/i.test(probe)) return 'National Diploma / Diploma (NQF 6)';
  if (/qcto|occupational/i.test(probe)) return 'Occupational Certificate (QCTO)';
  if (/red\s*seal|artisan|trade/i.test(probe)) return 'Artisan / Red Seal Trade Certificate';
  if (/short\s*course|skills\s*programme/i.test(probe)) return 'Short Course / Skills Programme';

  return raw;
}

export function normalizeUniversityLevel(rawLevel?: string, combinedText = ''): string {
  const raw = String(rawLevel || '').trim();
  const probe = `${raw} ${combinedText}`.toLowerCase();

  const exact = SA_UNIVERSITY_ALL_LEVELS.find((opt) => opt.toLowerCase() === raw.toLowerCase());
  if (exact) return exact;

  if (/\b(phd|doctorate|doctoral)\b/i.test(probe)) return 'Doctorate / PhD (NQF 10)';
  if (/\bmba\b|master of business administration/i.test(probe)) {
    return 'Master of Business Administration (MBA · NQF 9)';
  }
  if (/\b(master'?s?|mcom|msc|ma\b|meng|llm|med|mtech)\b/i.test(probe)) {
    return "Master's Degree / MCom / MSc / MA (NQF 9)";
  }
  if (/\bcta\b|saica/i.test(probe)) return 'CTA / SAICA Accountancy Honours (NQF 8)';
  if (/\b(pgdip|postgraduate\s*diploma|post\s*grad.*diploma)\b/i.test(probe)) {
    return 'Postgraduate Diploma / PGDip (NQF 8)';
  }
  if (/\b(honours|hons|b\.?\s*com\s*hons|bsc\s*hons|ba\s*hons)\b/i.test(probe)) {
    return 'Honours Degree (NQF 8)';
  }
  if (/\b(beng|llb|mbchb|b\.?\s*eng|professional bachelor)\b/i.test(probe)) {
    return "Professional Bachelor's Degree / BEng / LLB (NQF 8)";
  }
  if (/\b(btech|b\.?\s*tech|bachelor of technology)\b/i.test(probe)) {
    return 'Bachelor of Technology / BTech (NQF 7)';
  }
  if (/\b(bachelor|bcom|bsc|ba\b|bba|b\.?\s*com|b\.?\s*sc|b\.?\s*ed|b\.?\s*acc)\b/i.test(probe)) {
    return "Bachelor's Degree / BCom / BSc / BA (NQF 7)";
  }
  if (/\badvanced\s*diploma\b/i.test(probe)) return 'Advanced Diploma (NQF 7)';
  if (/\badvanced\s*certificate\b/i.test(probe)) return 'Advanced Certificate (NQF 6)';
  if (/\b(national\s*diploma|diploma)\b/i.test(probe)) return 'National Diploma / Diploma (NQF 6)';
  if (/\bhigher\s*certificate\b/i.test(probe)) return 'Higher Certificate (NQF 5)';

  return raw;
}

export interface RequestedChatSectionJump {
  kind: 'jump_to' | 'skip_section';
  sectionLabel: string;
  targetCode: CvQuestionCode;
  guidancePrompt: string;
  shouldShowSummaryOptions?: boolean;
}

function getSectionOrderFromCode(code?: string): number {
  const c = String(code || '').trim();
  if (!c) return 0;
  if (c === 'Q_LANGUAGES_LIST') return 1;
  if (c.startsWith('Q_PERSONAL_')) return 0;
  if (c.startsWith('Q_CONTACT_')) return 2;
  if (c.startsWith('Q_EDU_')) return 3;
  if (c.startsWith('Q_EXP_')) return 4;
  if (c === 'Q_SKILLS_LIST') return 5;
  if (c === 'Q_TOOLS_LIST') return 6;
  if (c.startsWith('Q_REF_')) return 7;
  if (c === 'Q_SUMMARY') return 8;
  return 0;
}

const ORDERED_SECTION_TARGETS: Array<{
  sectionLabel: string;
  targetCode: CvQuestionCode;
  guidancePrompt: string;
  shouldShowSummaryOptions?: boolean;
}> = [
  {
    sectionLabel: 'Personal Details',
    targetCode: 'Q_PERSONAL_NAME',
    guidancePrompt: 'Ask for their full name and surname (or the next missing Personal Details field).',
  },
  {
    sectionLabel: 'Languages',
    targetCode: 'Q_LANGUAGES_LIST',
    guidancePrompt: 'Ask ONLY for the list of spoken languages (without fluency text yet).',
  },
  {
    sectionLabel: 'Contact Information',
    targetCode: 'Q_CONTACT_EMAIL_PHONE',
    guidancePrompt: 'Ask for their contact email address and phone number.',
  },
  {
    sectionLabel: 'Education',
    targetCode: 'Q_EDU_WHICH',
    guidancePrompt:
      'Ask whether they want to add High School (Matric), Tertiary / College (TVET/Diploma), or University qualification details.',
  },
  {
    sectionLabel: 'Work Experience',
    targetCode: 'Q_EXP_DETAILS',
    guidancePrompt:
      'Ask for one role: company name, job title, and start/end dates (or whether they currently work there).',
  },
  {
    sectionLabel: 'Aptitudes',
    targetCode: 'Q_SKILLS_LIST',
    guidancePrompt: 'Ask ONLY for their core aptitudes, work ethic traits, and strengths list (e.g. attention to detail, teamwork, problem-solving).',
  },
  {
    sectionLabel: 'Workplace Tools',
    targetCode: 'Q_TOOLS_LIST',
    guidancePrompt: 'Ask ONLY for their workplace tools, software, equipment, or certifications (list first, without proficiency ratings yet).',
  },
  {
    sectionLabel: 'References',
    targetCode: 'Q_REF_DETAILS',
    guidancePrompt: 'Ask for one reference: name, phone number, and relationship (or tell them they can say skip).',
  },
  {
    sectionLabel: 'Career Summary',
    targetCode: 'Q_SUMMARY',
    guidancePrompt:
      'Tell them to pick one of the tailored career summary options below (or type their own) and append [SHOW_SUMMARY_OPTIONS].',
    shouldShowSummaryOptions: true,
  },
];

/**
 * Detects explicit user requests in Spana Chat to jump directly to a CV section
 * (e.g., "skip to work experience", "jump to skills", "go to summary") or skip a whole section.
 */
export function detectRequestedChatSection(
  userPrompt: string,
  lastAssistantQuestionCode?: string
): RequestedChatSectionJump | null {
  const raw = String(userPrompt || '').trim();
  if (!raw || raw.length > 220) return null;

  const isFormSwitchOnly =
    /^(?:open|switch to|use|go to)?\s*(?:the\s+)?(?:step[- ]by[- ]step\s+)?form$/i.test(raw);
  if (isFormSwitchOnly) return null;

  // Pattern 1: Explicit target jump ("skip to X", "jump to X", "go to X", "move to X", "take me to X", "let's do X", "ask about X")
  const jumpIntent =
    /\b(?:skip\s+(?:straight\s+|ahead\s+)?to|jump\s+(?:straight\s+|ahead\s+)?to|go\s+(?:straight\s+|back\s+|ahead\s+)?to|move\s+(?:straight\s+|ahead\s+)?to|switch\s+to|fast[- ]?forward\s+to|take\s+me\s+to|head\s+to|start\s+(?:at|with)|focus\s+on|ask\s+(?:me\s+)?about|let'?s\s+do|can\s+(?:we|you)\s+(?:do|go\s+to|skip\s+to|jump\s+to))\b/i.test(
      raw
    );

  // Pattern 2: Negative section skip ("skip contact", "skip education section", "skip references", "skip this section")
  const skipSectionIntent =
    !jumpIntent &&
    /^(?:please\s+)?(?:can\s+(?:we|i)\s+)?skip(?:\s+the)?(?:\s+this)?\s+(?:section|part|step|personal(?:\s+details|\s+info)?|languages?|contact(?:\s+details|\s+info(?:rmation)?)?|address|education|qualifications?|high\s*school|matric|tertiary|college|university|work\s+experience|experience|work\s+history|jobs?|employment|aptitudes?|culture\s*add|competenc(?:y|ies)|technical\s+skills?|certifications?|skills?|workplace\s+tools?|tools?|references?|summary|career\s+summary)\b/i.test(
      raw
    );

  if (!jumpIntent && !skipSectionIntent) {
    return null;
  }

  const probe = raw.toLowerCase();

  if (skipSectionIntent) {
    if (/\b(?:this\s+)?(section|part|step)\b/i.test(probe)) {
      const currentOrder = getSectionOrderFromCode(lastAssistantQuestionCode);
      const nextTarget =
        ORDERED_SECTION_TARGETS[Math.min(ORDERED_SECTION_TARGETS.length - 1, currentOrder + 1)];
      return {
        kind: 'skip_section',
        ...nextTarget,
      };
    }
    if (/\bpersonal\b/.test(probe)) return { kind: 'skip_section', ...ORDERED_SECTION_TARGETS[2] };
    if (/\blanguage/.test(probe)) return { kind: 'skip_section', ...ORDERED_SECTION_TARGETS[2] };
    if (/\b(contact|address|phone|email)\b/.test(probe)) {
      return { kind: 'skip_section', ...ORDERED_SECTION_TARGETS[3] };
    }
    if (/\b(education|qualification|school|matric|tertiary|college|university)\b/.test(probe)) {
      return { kind: 'skip_section', ...ORDERED_SECTION_TARGETS[4] };
    }
    if (/\b(work\s*experience|experience|work\s*history|employment|jobs?)\b/.test(probe)) {
      return { kind: 'skip_section', ...ORDERED_SECTION_TARGETS[5] };
    }
    if (/\b(aptitudes?|culture\s*add|skills?)\b/.test(probe) && !/\btechnical\s+skills?\b/.test(probe)) {
      return { kind: 'skip_section', ...ORDERED_SECTION_TARGETS[6] };
    }
    if (/\b(competenc(?:y|ies)|technical\s*skills?|certifications?|workplace\s*tools?|tools?)\b/.test(probe)) {
      return { kind: 'skip_section', ...ORDERED_SECTION_TARGETS[7] };
    }
    if (/\breferences?\b/.test(probe)) {
      return { kind: 'skip_section', ...ORDERED_SECTION_TARGETS[8] };
    }
    return null;
  }

  // Specific target sub-section routing
  if (/\b(summary|career\s*summary|profile\s*summary|objective|bio)\b/.test(probe)) {
    return { kind: 'jump_to', ...ORDERED_SECTION_TARGETS[8] };
  }
  if (/\breferences?\b/.test(probe)) {
    return { kind: 'jump_to', ...ORDERED_SECTION_TARGETS[7] };
  }
  if (/\b(competenc(?:y|ies)|technical\s*skills?|certifications?|workplace\s*tools?|software|equipment|tools?)\b/.test(probe)) {
    return { kind: 'jump_to', ...ORDERED_SECTION_TARGETS[6] };
  }
  if (/\b(aptitudes?|culture\s*add|work\s*style|skills?)\b/.test(probe)) {
    return { kind: 'jump_to', ...ORDERED_SECTION_TARGETS[5] };
  }
  if (/\b(work\s*experience|experience|work\s*history|employment|career\s*history|jobs?)\b/.test(probe)) {
    return { kind: 'jump_to', ...ORDERED_SECTION_TARGETS[4] };
  }
  if (/\b(high\s*school|matric|secondary\s*school)\b/.test(probe)) {
    return {
      kind: 'jump_to',
      sectionLabel: 'High School Education',
      targetCode: 'Q_EDU_HIGH_SCHOOL_DETAILS',
      guidancePrompt: 'Ask for their high school name, highest grade passed, and year completed.',
    };
  }
  if (/\b(tvet|college|tertiary|ncv|nated)\b/.test(probe)) {
    return {
      kind: 'jump_to',
      sectionLabel: 'Tertiary / College Education',
      targetCode: 'Q_EDU_TERTIARY_DETAILS',
      guidancePrompt: 'Ask for the college/institution name, qualification type/level, course name, and year.',
    };
  }
  if (/\b(university|degree|honours|masters|phd|varsity)\b/.test(probe)) {
    return {
      kind: 'jump_to',
      sectionLabel: 'University Education',
      targetCode: 'Q_EDU_UNIVERSITY_DETAILS',
      guidancePrompt: 'Ask for the university name, qualification level, degree name, and year completed.',
    };
  }
  if (/\b(education|qualifications?|study|studies|academics?)\b/.test(probe)) {
    return { kind: 'jump_to', ...ORDERED_SECTION_TARGETS[3] };
  }
  if (/\b(address|suburb|street)\b/.test(probe)) {
    return {
      kind: 'jump_to',
      sectionLabel: 'Physical Address',
      targetCode: 'Q_CONTACT_ADDRESS',
      guidancePrompt: 'Ask for their street address, suburb, city, and postal code.',
    };
  }
  if (/\b(contact|phone|email|whatsapp)\b/.test(probe)) {
    return { kind: 'jump_to', ...ORDERED_SECTION_TARGETS[2] };
  }
  if (/\blanguages?\b/.test(probe)) {
    return { kind: 'jump_to', ...ORDERED_SECTION_TARGETS[1] };
  }
  if (/\b(driving\s*licen[cs]e|driver'?s?\s*licen[cs]e)\b/.test(probe)) {
    return {
      kind: 'jump_to',
      sectionLabel: 'Driving Licence',
      targetCode: 'Q_PERSONAL_DRIVING_LICENSE',
      guidancePrompt: "Ask whether they hold a driving licence (Driver’s license Code 8/B, Driver’s license Code 10/C1, Driver’s license Code 14/EC, Learner's, or None).",
    };
  }
  if (/\b(personal(?:\s*details|\s*info)?|id\s*number|name)\b/.test(probe)) {
    return { kind: 'jump_to', ...ORDERED_SECTION_TARGETS[0] };
  }

  return null;
}

