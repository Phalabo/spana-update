import type { ResumeData } from '../types/resume';
import {
  isPresentPeriodMarker,
  normalizeWorkExperiencePeriod,
  parseMonthYearToken,
} from './cvMatchParameters';

export type CvIntegritySeverity = 'error' | 'warning';
export type CvIntegrityCategory =
  | 'oversized'
  | 'contamination'
  | 'format'
  | 'date_order'
  | 'unsplit_list';

export interface CvIntegrityQuickFix {
  label: string;
  kind: 'normalize_present' | 'split_skills' | 'swap_dates';
  expIndex?: number;
  skillBucket?: 'technical' | 'soft' | 'tools';
  skillIndex?: number;
}

export interface CvIntegrityIssue {
  id: string;
  step: number;
  stepName: string;
  fieldKey: string;
  fieldLabel: string;
  severity: CvIntegritySeverity;
  category: CvIntegrityCategory;
  message: string;
  charCount?: number;
  quickFix?: CvIntegrityQuickFix;
}

export interface CvFieldIntegrityReport {
  isHealthy: boolean;
  errorCount: number;
  warningCount: number;
  issues: CvIntegrityIssue[];
  summaryText: string;
}

const MULTI_SECTION_DUMP_RE =
  /\b(work\s+experience|employment\s+history|career\s+history|curriculum\s+vitae|educational\s+background|academic\s+qualifications|references|personal\s+details|contact\s+details|skills\s+and\s+competencies)\b/gi;

const RAW_HTML_OR_CTRL_RE =
  /<\s*\/?\s*(?:div|span|p|br|script|style|html|head|body|table|tr|td|ul|li|h[1-6])\b|[\x00-\x08\x0B\x0C\x0E-\x1F]/i;

const EMAIL_FINDER_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const URL_FINDER_RE = /\b(?:https?:\/\/|www\.)\S+/i;
const STRICT_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const COMMON_EMAIL_DOMAIN_TYPOS: Record<string, string> = {
  'gmial.com': 'gmail.com',
  'gmal.com': 'gmail.com',
  'gmaill.com': 'gmail.com',
  'gamil.com': 'gmail.com',
  'gnail.com': 'gmail.com',
  'yaho.com': 'yahoo.com',
  'yahooo.com': 'yahoo.com',
  'outlok.com': 'outlook.com',
  'hotmal.com': 'hotmail.com',
  'hotmial.com': 'hotmail.com',
};

function looksLikeWholeCvOrSectionDump(text: string, maxLines = 2): boolean {
  const lineCount = text.split(/\r?\n/).filter((l) => l.trim()).length;
  if (lineCount > maxLines) return true;
  const headerMatches = text.match(MULTI_SECTION_DUMP_RE);
  return Boolean(headerMatches && headerMatches.length >= 2);
}

function checkTextFieldAnomalies(params: {
  issues: CvIntegrityIssue[];
  value: unknown;
  step: number;
  stepName: string;
  fieldKey: string;
  fieldLabel: string;
  maxChars: number;
  maxLines?: number;
  disallowEmailOrUrl?: boolean;
}) {
  const text = typeof params.value === 'string' ? params.value.trim() : '';
  if (!text) return;

  if (RAW_HTML_OR_CTRL_RE.test(text)) {
    params.issues.push({
      id: `${params.fieldKey}-html`,
      step: params.step,
      stepName: params.stepName,
      fieldKey: params.fieldKey,
      fieldLabel: params.fieldLabel,
      severity: 'error',
      category: 'format',
      charCount: text.length,
      message: `${params.fieldLabel} contains raw HTML tags or unreadable control characters.`,
    });
  }

  const isDump = looksLikeWholeCvOrSectionDump(text, params.maxLines ?? 2);
  if (text.length > params.maxChars || isDump) {
    const severity: CvIntegritySeverity =
      text.length > Math.max(params.maxChars * 2, 300) || isDump ? 'error' : 'warning';
    params.issues.push({
      id: `${params.fieldKey}-oversized`,
      step: params.step,
      stepName: params.stepName,
      fieldKey: params.fieldKey,
      fieldLabel: params.fieldLabel,
      severity,
      category: 'oversized',
      charCount: text.length,
      message: isDump
        ? `${params.fieldLabel} appears to contain multiple lines or pasted CV sections (${text.length} chars). Move extra text into the matching sections.`
        : `${params.fieldLabel} is unusually long (${text.length} chars; expected <= ${params.maxChars}). Check that extra CV text was not accidentally pasted here.`,
    });
  }

  if (params.disallowEmailOrUrl && (EMAIL_FINDER_RE.test(text) || URL_FINDER_RE.test(text))) {
    params.issues.push({
      id: `${params.fieldKey}-contamination`,
      step: params.step,
      stepName: params.stepName,
      fieldKey: params.fieldKey,
      fieldLabel: params.fieldLabel,
      severity: 'warning',
      category: 'contamination',
      message: `${params.fieldLabel} contains an email address or web link. Move contact links to Step 2 (Contact Information).`,
    });
  }
}

/**
 * Runs a fast, deterministic whole-CV integrity audit across all 6 sections to catch
 * abnormally large single-field text dumps, pasted CV contamination, inverted work dates,
 * unsplit skill blobs, and field-type/format errors.
 */
export function auditResumeFieldIntegrity(
  resume?: Partial<ResumeData> | null,
  nowDate: Date = new Date()
): CvFieldIntegrityReport {
  const issues: CvIntegrityIssue[] = [];
  const r = resume || {};
  const p = r.personalInfo || ({} as ResumeData['personalInfo']);
  const currentYear = nowDate.getFullYear();

  // Step 1: Personal Details
  checkTextFieldAnomalies({
    issues,
    value: p.fullName,
    step: 1,
    stepName: 'Personal Details',
    fieldKey: 'fullName',
    fieldLabel: 'Full Name',
    maxChars: 80,
    maxLines: 1,
    disallowEmailOrUrl: true,
  });
  checkTextFieldAnomalies({
    issues,
    value: p.middleNames,
    step: 1,
    stepName: 'Personal Details',
    fieldKey: 'middleNames',
    fieldLabel: 'Middle Name(s)',
    maxChars: 60,
    maxLines: 1,
    disallowEmailOrUrl: true,
  });
  checkTextFieldAnomalies({
    issues,
    value: p.maidenName,
    step: 1,
    stepName: 'Personal Details',
    fieldKey: 'maidenName',
    fieldLabel: 'Maiden Name',
    maxChars: 60,
    maxLines: 1,
    disallowEmailOrUrl: true,
  });
  checkTextFieldAnomalies({
    issues,
    value: p.title,
    step: 1,
    stepName: 'Personal Details',
    fieldKey: 'title',
    fieldLabel: 'Professional Title',
    maxChars: 100,
    maxLines: 1,
    disallowEmailOrUrl: true,
  });

  const rawId = String(p.idNumber || '').trim();
  if (rawId) {
    checkTextFieldAnomalies({
      issues,
      value: rawId,
      step: 1,
      stepName: 'Personal Details',
      fieldKey: 'idNumber',
      fieldLabel: 'SA ID / Passport Number',
      maxChars: 24,
      maxLines: 1,
      disallowEmailOrUrl: true,
    });
    const digitsOnly = rawId.replace(/\s+/g, '');
    if (/^\d+$/.test(digitsOnly)) {
      const mm = Number(digitsOnly.slice(2, 4));
      const dd = Number(digitsOnly.slice(4, 6));
      if (digitsOnly.length !== 13 || mm < 1 || mm > 12 || dd < 1 || dd > 31) {
        issues.push({
          id: 'idNumber-format',
          step: 1,
          stepName: 'Personal Details',
          fieldKey: 'idNumber',
          fieldLabel: 'SA ID Number',
          severity: 'warning',
          category: 'format',
          message:
            digitsOnly.length !== 13
              ? `SA ID Number currently has ${digitsOnly.length} digits (standard SA IDs have 13 digits).`
              : 'SA ID Number birth month/day digits look invalid (expected YYMMDD...).',
        });
      }
    }
  }

  const langs = Array.isArray(r.languages) ? r.languages : [];
  langs.forEach((l, idx) => {
    checkTextFieldAnomalies({
      issues,
      value: l?.language,
      step: 1,
      stepName: 'Personal Details',
      fieldKey: `lang-${idx}`,
      fieldLabel: `Language #${idx + 1}`,
      maxChars: 45,
      maxLines: 1,
      disallowEmailOrUrl: true,
    });
  });

  // Step 2: Contact Information
  const rawEmail = String(p.email || '').trim();
  if (rawEmail) {
    checkTextFieldAnomalies({
      issues,
      value: rawEmail,
      step: 2,
      stepName: 'Contact Information',
      fieldKey: 'email',
      fieldLabel: 'Email Address',
      maxChars: 100,
      maxLines: 1,
    });
    if (!STRICT_EMAIL_RE.test(rawEmail)) {
      issues.push({
        id: 'email-format',
        step: 2,
        stepName: 'Contact Information',
        fieldKey: 'email',
        fieldLabel: 'Email Address',
        severity: 'error',
        category: 'format',
        message: 'Email Address does not match a valid email format (e.g. name@example.com).',
      });
    } else {
      const domain = rawEmail.split('@')[1]?.toLowerCase() || '';
      const suggestedDomain = COMMON_EMAIL_DOMAIN_TYPOS[domain];
      if (suggestedDomain) {
        issues.push({
          id: 'email-typo',
          step: 2,
          stepName: 'Contact Information',
          fieldKey: 'email',
          fieldLabel: 'Email Address',
          severity: 'warning',
          category: 'format',
          message: `Email domain "${domain}" looks like a typo — did you mean "${suggestedDomain}"?`,
        });
      }
    }
  }

  for (const phoneField of [
    { key: 'phone', label: 'Phone Number', val: p.phone },
    { key: 'whatsapp', label: 'WhatsApp Number', val: p.whatsapp },
  ]) {
    const rawNum = String(phoneField.val || '').trim();
    if (!rawNum) continue;
    checkTextFieldAnomalies({
      issues,
      value: rawNum,
      step: 2,
      stepName: 'Contact Information',
      fieldKey: phoneField.key,
      fieldLabel: phoneField.label,
      maxChars: 32,
      maxLines: 1,
    });
    const strippedLetters = rawNum.replace(/\bext\.?\s*\d+/gi, '').trim();
    const digits = strippedLetters.replace(/\D/g, '');
    if (EMAIL_FINDER_RE.test(rawNum) || /[a-z]{3,}/i.test(strippedLetters)) {
      issues.push({
        id: `${phoneField.key}-contamination`,
        step: 2,
        stepName: 'Contact Information',
        fieldKey: phoneField.key,
        fieldLabel: phoneField.label,
        severity: 'error',
        category: 'contamination',
        message: `${phoneField.label} contains text or an email instead of a phone number.`,
      });
    } else if (digits.length < 9 || digits.length > 15) {
      issues.push({
        id: `${phoneField.key}-digits`,
        step: 2,
        stepName: 'Contact Information',
        fieldKey: phoneField.key,
        fieldLabel: phoneField.label,
        severity: 'warning',
        category: 'format',
        message: `${phoneField.label} has ${digits.length} digits (expected 10-digit SA number like 082 123 4567 or +27...).`,
      });
    }
  }

  checkTextFieldAnomalies({
    issues,
    value: p.streetAddress,
    step: 2,
    stepName: 'Contact Information',
    fieldKey: 'streetAddress',
    fieldLabel: 'Street Address',
    maxChars: 160,
    maxLines: 2,
    disallowEmailOrUrl: true,
  });
  checkTextFieldAnomalies({
    issues,
    value: p.suburb,
    step: 2,
    stepName: 'Contact Information',
    fieldKey: 'suburb',
    fieldLabel: 'Suburb',
    maxChars: 70,
    maxLines: 1,
    disallowEmailOrUrl: true,
  });
  checkTextFieldAnomalies({
    issues,
    value: p.city,
    step: 2,
    stepName: 'Contact Information',
    fieldKey: 'city',
    fieldLabel: 'City / Town',
    maxChars: 70,
    maxLines: 1,
    disallowEmailOrUrl: true,
  });
  checkTextFieldAnomalies({
    issues,
    value: p.areaCode,
    step: 2,
    stepName: 'Contact Information',
    fieldKey: 'areaCode',
    fieldLabel: 'Postal Code',
    maxChars: 12,
    maxLines: 1,
    disallowEmailOrUrl: true,
  });

  // Step 3: Education
  const edus = Array.isArray(r.education) ? r.education : [];
  edus.forEach((edu, i) => {
    const labelPrefix = `Qualification #${i + 1}`;
    checkTextFieldAnomalies({
      issues,
      value: edu?.institution,
      step: 3,
      stepName: 'Education',
      fieldKey: `edu-${i}-institution`,
      fieldLabel: `${labelPrefix} Institution`,
      maxChars: 130,
      maxLines: 2,
      disallowEmailOrUrl: true,
    });
    checkTextFieldAnomalies({
      issues,
      value: edu?.degree || edu?.course,
      step: 3,
      stepName: 'Education',
      fieldKey: `edu-${i}-degree`,
      fieldLabel: `${labelPrefix} Qualification`,
      maxChars: 140,
      maxLines: 2,
      disallowEmailOrUrl: true,
    });
    checkTextFieldAnomalies({
      issues,
      value: edu?.field || edu?.major,
      step: 3,
      stepName: 'Education',
      fieldKey: `edu-${i}-field`,
      fieldLabel: `${labelPrefix} Field / Subjects`,
      maxChars: 240,
      maxLines: 3,
      disallowEmailOrUrl: true,
    });

    const gradRaw = String(edu?.graduationDate || '').trim();
    if (gradRaw) {
      checkTextFieldAnomalies({
        issues,
        value: gradRaw,
        step: 3,
        stepName: 'Education',
        fieldKey: `edu-${i}-grad`,
        fieldLabel: `${labelPrefix} Graduation Year`,
        maxChars: 40,
        maxLines: 1,
      });
      const parsedGrad = parseMonthYearToken(gradRaw, 12);
      const isOngoingMarker =
        isPresentPeriodMarker(gradRaw) ||
        /\b(currently\s*enrolled|in\s*progress|incomplete|pending|expected|ongoing|studying)\b/i.test(gradRaw);
      if (!parsedGrad && !isOngoingMarker) {
        issues.push({
          id: `edu-${i}-grad-format`,
          step: 3,
          stepName: 'Education',
          fieldKey: `edu-${i}-grad`,
          fieldLabel: `${labelPrefix} Graduation Year`,
          severity: 'warning',
          category: 'format',
          message: `${labelPrefix} completion year "${gradRaw}" could not be parsed cleanly (use e.g. "2023" or "Currently Enrolled").`,
        });
      }
    }
  });

  // Step 4: Work Experience
  const exps = Array.isArray(r.experience) ? r.experience : [];
  exps.forEach((exp, i) => {
    const labelPrefix = `Role #${i + 1}`;
    checkTextFieldAnomalies({
      issues,
      value: exp?.company,
      step: 4,
      stepName: 'Work Experience',
      fieldKey: `exp-${i}-company`,
      fieldLabel: `${labelPrefix} Company Name`,
      maxChars: 120,
      maxLines: 1,
      disallowEmailOrUrl: true,
    });
    checkTextFieldAnomalies({
      issues,
      value: exp?.role,
      step: 4,
      stepName: 'Work Experience',
      fieldKey: `exp-${i}-role`,
      fieldLabel: `${labelPrefix} Job Title`,
      maxChars: 110,
      maxLines: 1,
      disallowEmailOrUrl: true,
    });

    const rawStart = String(exp?.startDate || '').trim();
    const rawEnd = String(exp?.endDate || '').trim();
    checkTextFieldAnomalies({
      issues,
      value: rawStart,
      step: 4,
      stepName: 'Work Experience',
      fieldKey: `exp-${i}-startDate`,
      fieldLabel: `${labelPrefix} Start Date`,
      maxChars: 35,
      maxLines: 1,
    });
    checkTextFieldAnomalies({
      issues,
      value: rawEnd,
      step: 4,
      stepName: 'Work Experience',
      fieldKey: `exp-${i}-endDate`,
      fieldLabel: `${labelPrefix} End Date`,
      maxChars: 35,
      maxLines: 1,
    });

    const period = normalizeWorkExperiencePeriod({
      startDate: rawStart,
      endDate: rawEnd,
      isCurrent: exp?.isCurrent,
    });

    const startParsed = period.startDate ? parseMonthYearToken(period.startDate, 1) : null;
    const endParsed =
      period.isCurrent || isPresentPeriodMarker(period.endDate)
        ? { year: nowDate.getFullYear(), month: nowDate.getMonth() + 1 }
        : period.endDate
        ? parseMonthYearToken(period.endDate, 12)
        : null;

    if (period.startDate && !startParsed) {
      issues.push({
        id: `exp-${i}-start-format`,
        step: 4,
        stepName: 'Work Experience',
        fieldKey: `exp-${i}-startDate`,
        fieldLabel: `${labelPrefix} Start Date`,
        severity: 'warning',
        category: 'format',
        message: `${labelPrefix} Start Date "${period.startDate}" is missing a valid year (use e.g. "Jan 2021" or "2021").`,
      });
    } else if (startParsed && (startParsed.year < 1950 || startParsed.year > currentYear + 1)) {
      issues.push({
        id: `exp-${i}-start-year`,
        step: 4,
        stepName: 'Work Experience',
        fieldKey: `exp-${i}-startDate`,
        fieldLabel: `${labelPrefix} Start Date`,
        severity: 'warning',
        category: 'format',
        message: `${labelPrefix} Start Date year (${startParsed.year}) looks out of range.`,
      });
    }

    if (period.endDate && !period.isCurrent && !endParsed) {
      issues.push({
        id: `exp-${i}-end-format`,
        step: 4,
        stepName: 'Work Experience',
        fieldKey: `exp-${i}-endDate`,
        fieldLabel: `${labelPrefix} End Date`,
        severity: 'warning',
        category: 'format',
        message: `${labelPrefix} End Date "${period.endDate}" is not recognized (use e.g. "Dec 2024" or "Present").`,
      });
    } else if (startParsed && endParsed && !period.isCurrent) {
      const startAbs = startParsed.year * 12 + startParsed.month;
      const endAbs = endParsed.year * 12 + endParsed.month;
      if (endAbs < startAbs) {
        issues.push({
          id: `exp-${i}-date-order`,
          step: 4,
          stepName: 'Work Experience',
          fieldKey: `exp-${i}-endDate`,
          fieldLabel: `${labelPrefix} Dates`,
          severity: 'error',
          category: 'date_order',
          message: `${labelPrefix} End Date (${period.endDate}) is earlier than Start Date (${period.startDate}).`,
          quickFix: {
            label: 'Swap Start & End',
            kind: 'swap_dates',
            expIndex: i,
          },
        });
      }
    }

    if (!exp?.isCurrent && rawEnd && isPresentPeriodMarker(rawEnd) && rawEnd !== 'Present') {
      issues.push({
        id: `exp-${i}-present-phrase`,
        step: 4,
        stepName: 'Work Experience',
        fieldKey: `exp-${i}-endDate`,
        fieldLabel: `${labelPrefix} End Date`,
        severity: 'warning',
        category: 'format',
        message: `${labelPrefix} End Date "${rawEnd}" means currently employed.`,
        quickFix: {
          label: 'Normalize to Present',
          kind: 'normalize_present',
          expIndex: i,
        },
      });
    }

    const highlights = Array.isArray(exp?.highlights) ? exp.highlights : [];
    highlights.forEach((bullet, bIdx) => {
      checkTextFieldAnomalies({
        issues,
        value: bullet,
        step: 4,
        stepName: 'Work Experience',
        fieldKey: `exp-${i}-highlight-${bIdx}`,
        fieldLabel: `${labelPrefix} Duty #${bIdx + 1}`,
        maxChars: 420,
        maxLines: 3,
      });
    });
  });

  // Step 5: Tools & Credentials (Certifications, Professional Registrations, Workplace Tools, Aptitudes)

  const skillBuckets: Array<{
    bucket: 'technical' | 'soft' | 'tools';
    label: string;
    items: string[];
  }> = [
    { bucket: 'technical', label: 'Skill', items: Array.isArray(r.skills?.technical) ? r.skills!.technical : [] },
    { bucket: 'soft', label: 'Soft Skill', items: Array.isArray(r.skills?.soft) ? r.skills!.soft : [] },
    { bucket: 'tools', label: 'Workplace Tool', items: Array.isArray(r.skills?.tools) ? r.skills!.tools : [] },
  ];

  for (const sb of skillBuckets) {
    sb.items.forEach((item, idx) => {
      const text = String(item || '').trim();
      if (!text) return;
      const commaParts = text.split(/[,;•|\n]+/).map((s) => s.trim()).filter(Boolean);
      if (commaParts.length >= 2) {
        issues.push({
          id: `skill-${sb.bucket}-${idx}-unsplit`,
          step: 5,
          stepName: 'Tools & Credentials',
          fieldKey: `skill-${sb.bucket}-${idx}`,
          fieldLabel: `${sb.label} Tag`,
          severity: 'warning',
          category: 'unsplit_list',
          charCount: text.length,
          message: `Multiple items pasted into one ${sb.label.toLowerCase()} tag ("${text.slice(0, 48)}${text.length > 48 ? '...' : ''}"). Split into separate tags for accurate job matching.`,
          quickFix: {
            label: `Split into ${commaParts.length} tags`,
            kind: 'split_skills',
            skillBucket: sb.bucket,
            skillIndex: idx,
          },
        });
      } else if (text.length > 65) {
        checkTextFieldAnomalies({
          issues,
          value: text,
          step: 5,
          stepName: 'Tools & Credentials',
          fieldKey: `skill-${sb.bucket}-${idx}`,
          fieldLabel: `${sb.label} "${text.slice(0, 24)}..."`,
          maxChars: 65,
          maxLines: 1,
        });
      }
    });
  }

  // Step 6: Summary & References
  const rawSummary = String(r.summary || '').trim();
  if (rawSummary) {
    const dumpInSummary = looksLikeWholeCvOrSectionDump(rawSummary, 8);
    if (rawSummary.length > 1800 || dumpInSummary) {
      issues.push({
        id: 'summary-oversized',
        step: 6,
        stepName: 'References & Summary',
        fieldKey: 'summary',
        fieldLabel: 'Career Summary',
        severity: dumpInSummary || rawSummary.length > 2600 ? 'error' : 'warning',
        category: 'oversized',
        charCount: rawSummary.length,
        message: dumpInSummary
          ? `Career Summary appears to contain full CV sections (${rawSummary.length} chars). Keep it to 2–4 concise sentences.`
          : `Career Summary is unusually long (${rawSummary.length} chars). Concise 2–4 sentence summaries score higher with recruiters.`,
      });
    }
    if (RAW_HTML_OR_CTRL_RE.test(rawSummary)) {
      issues.push({
        id: 'summary-html',
        step: 6,
        stepName: 'References & Summary',
        fieldKey: 'summary',
        fieldLabel: 'Career Summary',
        severity: 'error',
        category: 'format',
        message: 'Career Summary contains raw HTML tags or unreadable characters.',
      });
    }
  }

  const refs = Array.isArray(r.characterReferences) ? r.characterReferences : [];
  refs.forEach((ref, i) => {
    checkTextFieldAnomalies({
      issues,
      value: ref?.name,
      step: 6,
      stepName: 'References & Summary',
      fieldKey: `ref-${i}-name`,
      fieldLabel: `Reference #${i + 1} Name`,
      maxChars: 80,
      maxLines: 1,
      disallowEmailOrUrl: true,
    });
    checkTextFieldAnomalies({
      issues,
      value: ref?.relationship,
      step: 6,
      stepName: 'References & Summary',
      fieldKey: `ref-${i}-role`,
      fieldLabel: `Reference #${i + 1} Relationship`,
      maxChars: 90,
      maxLines: 1,
      disallowEmailOrUrl: true,
    });
    checkTextFieldAnomalies({
      issues,
      value: ref?.phoneOrEmail,
      step: 6,
      stepName: 'References & Summary',
      fieldKey: `ref-${i}-contact`,
      fieldLabel: `Reference #${i + 1} Contact`,
      maxChars: 100,
      maxLines: 1,
    });
  });

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  const isHealthy = issues.length === 0;
  const summaryText = isHealthy
    ? 'All populated CV fields passed length, date-period, and format checks.'
    : `Detected ${errorCount} field error(s) and ${warningCount} warning(s) across the CV.`;

  return {
    isHealthy,
    errorCount,
    warningCount,
    issues,
    summaryText,
  };
}
