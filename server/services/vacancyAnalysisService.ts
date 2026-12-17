import { createHash } from 'crypto';
import { getDocById, setDocRecord } from '../db/firestoreStore.ts';
import {
  distillToConciseBullet,
  extractHeadingRequirementSentences,
  splitParagraphIntoSentences,
} from '../../src/utils/qualificationHierarchy.ts';
import type {
  VacancyAnalysis,
  VacancyRequirementItem,
  VacancyRequirementType,
} from '../../src/types/vacancy.ts';

interface StoredVacancyAnalysisRecord {
  textHash: string;
  sourceUrl: string;
  analysis: VacancyAnalysis;
  updatedAt: string;
}

const memoryAnalysisCache = new Map<string, VacancyAnalysis>();
const inFlightAnalyses = new Map<string, Promise<VacancyAnalysis>>();
let llmBillingBlockedUntil = 0;

export function computeVacancyAnalysisHash(sourceUrl: string, originalText: string): string {
  const normalizedUrl = String(sourceUrl || '').trim();
  const normalizedText = String(originalText || '')
    .replace(/\r\n/g, '\n')
    .trim();
  return createHash('sha256')
    .update(`${normalizedUrl}\n${normalizedText}`)
    .digest('hex');
}

function classifyParsedRequirementType(line: string): VacancyRequirementType {
  if (
    /\b(licen[cs]e|code\s*(?:8|10|14|b|c1|ec)|prdp|psira|sanc|south\s+african?\s+nursing\s+council|hpcsa|ecsa|saica|sapc|sace|lpc)\b/i.test(
      line
    ) &&
    !/\b(diploma|degree|bachelor|honours|masters|grade\s*12|matric|nsc|experience)\b/i.test(line)
  ) {
    return 'licence';
  }
  if (
    /\b(grade\s*\d+|matric|nsc|senior\s+certificate|certificate|diploma|degree|bachelor|bcom|bsc|btech|honours|masters|phd|doctorate|pgdip|nqf|ncv|nated|n[1-6]\b|red\s*seal|trade\s*test|government\s+notice\s*r?425|r\.?425)\b/i.test(
      line
    )
  ) {
    return 'qualification';
  }
  if (/\b(\d+\+?(?:\s*[-–]\s*|\s+)years?|experience|after\s+registration|track\s+record)\b/i.test(line)) {
    return 'experience';
  }
  if (/\b(skill|proficiency|excel|word|sap|react|python|sql|communication|customer|pos)\b/i.test(line)) {
    return 'skill';
  }
  return 'other';
}

function inferDeterministicFallbackAnalysis(params: {
  originalText: string;
  sourceUrl: string;
  fallbackTitle?: string;
  fallbackEmployer?: string;
  fallbackLocation?: string;
  fallbackClosingDate?: string;
  textHash: string;
}): VacancyAnalysis {
  const { originalText } = params;
  const lines = originalText
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const rawFallbackTitle =
    params.fallbackTitle?.trim() ||
    lines.find((l) => l.length > 3 && l.length < 110 && !/home|menu|login|search/i.test(l)) ||
    'Vacancy';
  const job_title = rawFallbackTitle
    .replace(/\b(GRADE|LEVEL|TIER|CODE|POST|CLASS)(\d+)\b/gi, '$1 $2')
    .replace(/(\d)(?!(?:st|nd|rd|th)\b)([A-Za-z]{3,})/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
  const employer = params.fallbackEmployer?.trim() || 'Employer';
  const location = params.fallbackLocation?.trim() || 'South Africa';
  const seniorityMatch = job_title.match(
    /\b(intern|learnership|trainee|junior|entry|assistant|intermediate|senior|lead|specialist|manager|director|head|chief|executive)\b/i
  );
  const seniority = seniorityMatch
    ? seniorityMatch[1].charAt(0).toUpperCase() + seniorityMatch[1].slice(1).toLowerCase()
    : 'Not specified';

  const stated: VacancyRequirementItem[] = [];
  const seen = new Set<string>();
  const reqSignalRe =
    /\b(grade\s*\d+|matric|nsc|certificate|diploma|degree|bcom|bsc|btech|honours|masters|phd|doctorate|nqf|\d+\+?(?:\s*[-–]\s*|\s+)years?(?:\s+of)?(?:\s+[a-z-]+){0,5}\s*experience|after\s+registration|experience\s+(?:in|with)|driver'?s?\s*licen[cs]e|code\s*(?:8|10|14|b|c1|ec)|prdp|psira|sanc|south\s+african?\s+nursing\s+council|government\s+notice\s*r?425|r\.?425|nursing\s+management|health\s+service\s+management|hpcsa|ecsa|saica|sapc|sace|proficiency\s+in|knowledge\s+of|must\s+have|required|minimum\s+requirement|prerequisite)\b/i;
  const boilerplateSkipRe =
    /\b(evaluation\s+certificate|foreign\s+qualifications|criminal\s+record\s+check|social\s+media\s+check|security\s+vetting|suitability\s+check|shortlisted\s+candidates|late\s+applications|z83\s+form\s+obtainable|correspondence\s+will\s+be\s+limited|equal\s+opportunity|employment\s+equity)\b/i;

  const pushSentenceItem = (rawSentence: string, priority: 'must_have' | 'nice_to_have') => {
    const clean = rawSentence.replace(/^[•\-*·▪►]\s*/, '').replace(/\s+/g, ' ').trim();
    if (clean.length < 8 || clean.length > 280) return;
    if (boilerplateSkipRe.test(clean)) return;
    const cleanedDisplayText = clean
      .replace(/^(?:do\s+you\s+(?:have|hold|possess)|have\s+you\s+(?:obtained|completed))\s+(?:a|an|the)?\s*/i, '')
      .replace(/\?+$/, '')
      .trim();
    const type = classifyParsedRequirementType(cleanedDisplayText);
    const concise =
      distillToConciseBullet(
        cleanedDisplayText,
        type === 'experience' ? 'experience' : type === 'skill' ? 'competency' : 'prereq'
      ) || cleanedDisplayText;
    const finalText = concise ? concise.charAt(0).toUpperCase() + concise.slice(1) : clean;
    const key = finalText.toLowerCase();
    if (seen.has(key) || stated.length >= 20) return;
    seen.add(key);
    stated.push({
      text: finalText,
      type,
      priority,
      source: 'stated',
      evidence: clean,
    });
  };

  // 1. Parse every sentence separately under requirement headings (Minimum Requirements, Prerequisites, Must Have, etc.)
  const headingParsed = extractHeadingRequirementSentences(originalText);
  for (const sent of headingParsed.requirementSentences) {
    pushSentenceItem(sent, 'must_have');
  }
  for (const sent of headingParsed.advantageousSentences) {
    pushSentenceItem(sent, 'nice_to_have');
  }

  // 2. Fallback sentence-by-sentence scan if no heading-scoped sentences matched
  if (stated.length === 0) {
    for (const line of lines) {
      for (const sent of splitParagraphIntoSentences(line)) {
        if (!reqSignalRe.test(sent)) continue;
        const explicitlyPreferred = /\b(advantage|preferred|desirable|beneficial|nice\s*to\s*have)\b/i.test(sent);
        pushSentenceItem(sent, explicitlyPreferred ? 'nice_to_have' : 'must_have');
      }
    }
  }

  return {
    job_title,
    seniority,
    employer,
    location,
    closing_date: params.fallbackClosingDate || null,
    requirements: stated,
    analyzedAt: new Date().toISOString(),
    textHash: params.textHash,
    modelUsed: 'pure_parse_v1',
  };
}

export async function analyzeVacancyOnce(params: {
  originalText: string;
  sourceUrl: string;
  fallbackTitle?: string;
  fallbackEmployer?: string;
  fallbackLocation?: string;
  fallbackClosingDate?: string;
  forceReanalyze?: boolean;
}): Promise<VacancyAnalysis> {
  const originalText = String(params.originalText || '').trim();
  const sourceUrl = String(params.sourceUrl || '').trim();
  const textHash = computeVacancyAnalysisHash(sourceUrl, originalText);

  if (!params.forceReanalyze) {
    const mem = memoryAnalysisCache.get(textHash);
    if (mem && mem.modelUsed === 'pure_parse_v1') return mem;

    const stored = await getDocById<StoredVacancyAnalysisRecord>('vacancy_analyses', textHash).catch(() => null);
    if (stored?.analysis && stored.analysis.modelUsed === 'pure_parse_v1' && Array.isArray(stored.analysis.requirements)) {
      memoryAnalysisCache.set(textHash, stored.analysis);
      return stored.analysis;
    }

    const inflight = inFlightAnalyses.get(textHash);
    if (inflight) return inflight;
  }

  const work = (async (): Promise<VacancyAnalysis> => {
    const parsed = inferDeterministicFallbackAnalysis({
      originalText,
      sourceUrl,
      fallbackTitle: params.fallbackTitle,
      fallbackEmployer: params.fallbackEmployer,
      fallbackLocation: params.fallbackLocation,
      fallbackClosingDate: params.fallbackClosingDate,
      textHash,
    });
    memoryAnalysisCache.set(textHash, parsed);
    await setDocRecord<StoredVacancyAnalysisRecord>('vacancy_analyses', textHash, {
      textHash,
      sourceUrl,
      analysis: parsed,
      updatedAt: parsed.analyzedAt,
    }).catch(() => undefined);
    return parsed;
  })();

  inFlightAnalyses.set(textHash, work);
  try {
    return await work;
  } finally {
    inFlightAnalyses.delete(textHash);
  }
}

export function clearVacancyAnalysisMemoryCache(): void {
  memoryAnalysisCache.clear();
}
