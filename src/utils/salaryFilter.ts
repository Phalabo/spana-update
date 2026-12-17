export interface SalaryRangeOption {
  value: string;
  label: string;
  min?: number;
  max?: number;
}

export const SALARY_RANGE_OPTIONS: SalaryRangeOption[] = [
  { value: 'All', label: 'All Salary Ranges' },
  { value: '0-6000', label: 'Up to R6,000 / month', min: 0, max: 6000 },
  { value: '6000-10000', label: 'R6,000 – R10,000 / month', min: 6000, max: 10000 },
  { value: '10000-20000', label: 'R10,000 – R20,000 / month', min: 10000, max: 20000 },
  { value: '20000-35000', label: 'R20,000 – R35,000 / month', min: 20000, max: 35000 },
  { value: '35000+', label: 'R35,000+ / month', min: 35000 },
];

export function parseMonthlyZarRange(salaryText?: string): { min: number; max: number } | null {
  if (!salaryText) return null;
  const text = salaryText.trim();
  const matches = Array.from(text.matchAll(/R\s?(\d[\d,\s.]*)\s*(k)?/gi));
  if (matches.length === 0) return null;

  const isAnnual = /\b(per\s*annum|p\.a\.?|annual|yearly|\/\s*year|\/\s*yr)\b/i.test(text);
  const values = matches
    .map((m) => {
      const num = parseFloat(m[1].replace(/[,\s]/g, ''));
      if (!Number.isFinite(num)) return NaN;
      let normalized = m[2] ? num * 1000 : num;
      if (isAnnual || normalized >= 180000) {
        normalized = normalized / 12;
      }
      return Math.round(normalized);
    })
    .filter((n) => Number.isFinite(n) && n > 0);

  if (values.length === 0) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  return { min, max };
}

export function matchesSalaryRange(
  salaryText: string | undefined,
  selectedBand: string,
  salaryFilterMonthlyZar?: number
): boolean {
  if (!selectedBand || selectedBand === 'All') return true;
  const parsed =
    typeof salaryFilterMonthlyZar === 'number' && Number.isFinite(salaryFilterMonthlyZar) && salaryFilterMonthlyZar > 0
      ? { min: Math.round(salaryFilterMonthlyZar), max: Math.round(salaryFilterMonthlyZar) }
      : parseMonthlyZarRange(salaryText);
  if (!parsed) return false;

  switch (selectedBand) {
    case '0-6000':
      return parsed.min <= 6000;
    case '6000-10000':
      return parsed.max >= 6000 && parsed.min <= 10000;
    case '10000-20000':
      return parsed.max >= 10000 && parsed.min <= 20000;
    case '20000-35000':
      return parsed.max >= 20000 && parsed.min <= 35000;
    case '35000+':
      return parsed.max >= 35000;
    default:
      return true;
  }
}

export function formatConciseSalary(salaryText?: string): string {
  if (!salaryText) return '';
  const raw = String(salaryText).trim();
  const zarMatch = raw.match(
    /(?:R|ZAR)\s?[\d\s,]+(?:[.,]\d+)?(?:\s*(?:per\s*(?:hour|hr|day|week|month|annum|year)|p\.h\.|p\.d\.|p\.m\.|p\.a\.))?/i
  );
  const baseFigure = zarMatch ? zarMatch[0].replace(/\s+/g, ' ').replace(/\.per\b/i, ' per').trim() : '';

  if (raw.length <= 75 && !/consists of|remuneration package|pension fund|flexible portion|sms guidelines|inclusive/i.test(raw)) {
    return raw.replace(/\.per\b/i, ' per');
  }

  if (/Senior Management Service|GEPF|pension fund|70%|all-inclusive|remuneration package/i.test(raw) || raw.length > 80) {
    const lines: string[] = [];
    if (baseFigure) lines.push(baseFigure);
    lines.push('All-inclusive SMS Package:');
    lines.push('• 70% base package');
    lines.push('• 13% State GEPF pension contribution');
    lines.push('• Flexible portion (SMS guidelines)');
    return lines.join('\n');
  }

  return baseFigure || raw.slice(0, 95);
}

export function formatSalaryBullets(salaryText?: string): string {
  if (!salaryText) return '';
  let raw = String(salaryText)
    .replace(/\r\n/g, '\n')
    .trim();
  if (!raw) return '';

  // Repair previously broken decimal/unit lines (e.g. "• Grade 1: R357\n• 00 per hour")
  raw = raw
    .replace(
      /(\b(?:R|ZAR)\s*\d[\d\s]*)\s*(?:\n\s*[•\-*]?\s*)+[.,]?(\d{2}\b(?:\s*(?:per\s*(?:hour|hr|day|week|month|annum|year)|p\.h\.|p\.d\.|p\.m\.|p\.a\.|\/\s*(?:h(?:ou)?r|day|wk|m(?:onth)?|y(?:ear|r)?)))?)/gi,
      '$1.$2'
    )
    .replace(
      /\n\s*[•\-*]?\s*((?:per\s*(?:hour|hr|day|week|month|annum|year)|p\.h\.|p\.d\.|p\.m\.|p\.a\.|\/\s*(?:h(?:ou)?r|day|wk|m(?:onth)?|y(?:ear|r)?))\b[^\n]*)/gi,
      ' $1'
    );

  if (/\n/.test(raw)) {
    const preSplitLines = raw
      .split(/\n+/)
      .map((l) => l.replace(/^\s*[•\-*]+\s*/, '').trim())
      .filter(Boolean);
    if (preSplitLines.length > 1) {
      return preSplitLines.map((l) => `• ${l}`).join('\n');
    }
    raw = preSplitLines[0] || raw;
  }

  // Split multi-grade / multi-band salary clauses without breaking decimal separators (\d[.,]\d) or thousands commas (\d,\d{3})
  const hasMultiGrade =
    (raw.match(/\b(?:grade|level)\s*\d+\s*:/gi) || []).length >= 2 ||
    /\bgrade\s*\d+\b/i.test(raw);
  const splitChunks = raw
    .split(
      /(?<!\d)[,;]+(?!\d)|(?<!\d)\.(?!\d)(?=\s*(?:[A-Za-z]|R\s*\d|ZAR\s*\d|$))|\s+(?=(?:Grade|Level)\s*\d+\s*:)/i
    )
    .map((p) => p.replace(/^\s*[•\-*]+\s*/, '').replace(/[.,;]+$/, '').trim())
    .filter(Boolean);

  if (splitChunks.length > 1 && (hasMultiGrade || splitChunks.every((p) => /(?:R|ZAR)\s*\d|\b(?:Grade|Level)\s*\d+/i.test(p)))) {
    return splitChunks.map((p) => `• ${p}`).join('\n');
  }

  return formatConciseSalary(raw);
}


