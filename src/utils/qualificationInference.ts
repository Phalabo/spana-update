export const INFERENCE_FINE_PRINT =
  '“The listed requirement was found missing and is inferred, confirm with listing company or institution”';

export interface InferQualificationParams {
  jobTitle: string;
  licence?: string;
  experience?: string;
  registrations?: string;
  employer?: string;
}

export interface InferredQualificationResult {
  inferredText: string;
  nqfLevel?: string;
  rationale?: string;
  finePrint: string;
  source: 'llm' | 'deterministic';
}

const CLIENT_INFER_CACHE_KEY = 'spana_inferred_qualification_cache_v1';
const MEMORY_INFER_CACHE = new Map<string, InferredQualificationResult>();
const INFLIGHT_INFER_REQUESTS = new Map<string, Promise<InferredQualificationResult | null>>();

function buildClientCacheKey(params: InferQualificationParams): string {
  return [
    params.jobTitle,
    params.licence || '',
    params.experience || '',
    params.registrations || '',
  ]
    .map((s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim())
    .join('|');
}

function loadPersistedCache(): Record<string, InferredQualificationResult> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(CLIENT_INFER_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function savePersistedCache(key: string, value: InferredQualificationResult): void {
  if (typeof window === 'undefined') return;
  try {
    const current = loadPersistedCache();
    const keys = Object.keys(current);
    if (keys.length > 150) {
      for (const oldKey of keys.slice(0, keys.length - 120)) {
        delete current[oldKey];
      }
    }
    current[key] = value;
    window.localStorage.setItem(CLIENT_INFER_CACHE_KEY, JSON.stringify(current));
  } catch {
    // Ignore quota errors
  }
}

export function readCachedLlmInference(
  params: InferQualificationParams
): InferredQualificationResult | null {
  const key = buildClientCacheKey(params);
  if (!key || !params.jobTitle.trim()) return null;
  const memHit = MEMORY_INFER_CACHE.get(key);
  if (memHit) {
    return { ...memHit, finePrint: INFERENCE_FINE_PRINT };
  }
  const persisted = loadPersistedCache()[key];
  if (persisted?.inferredText) {
    const normalized: InferredQualificationResult = {
      ...persisted,
      finePrint: INFERENCE_FINE_PRINT,
    };
    MEMORY_INFER_CACHE.set(key, normalized);
    return normalized;
  }
  return null;
}

export function inferQualificationDeterministic(
  params: InferQualificationParams
): InferredQualificationResult {
  const jobTitle = String(params.jobTitle || '').trim();
  const licence = String(params.licence || '').trim();
  const experience = String(params.experience || '').trim();
  const registrations = String(params.registrations || '').trim();

  const titleLower = jobTitle.toLowerCase();
  const combinedLower = `${jobTitle} ${experience} ${registrations}`.toLowerCase();

  let inferred = '';
  let nqfLevel: string | undefined;

  if (/\b(dietician|dietitian|dietetics)\b/i.test(combinedLower)) {
    nqfLevel = 'NQF Level 8';
    inferred = `Bachelor of Science in Dietetics (BSc Dietetics) / Bachelor of Dietetics (NQF Level 8)${
      registrations ? ' with HPCSA registration in Dietetics' : ''
    }${experience ? ` (${experience})` : ''}`;
  } else if (/\bpharmacist\s+assistant\b/i.test(combinedLower)) {
    nqfLevel = 'NQF Level 4–5';
    inferred = `National Certificate / Higher Certificate: Pharmacist Assistance (Basic / Post-Basic)${
      registrations ? ' with SAPC registration' : ''
    }`;
  } else if (/\b(pharmacist|pharmacy)\b/i.test(combinedLower)) {
    nqfLevel = 'NQF Level 8';
    inferred = `Bachelor of Pharmacy (BPharm, NQF Level 8)${
      registrations ? ' with SAPC registration' : ''
    }`;
  } else if (/\b(physiotherapist|physiotherapy)\b/i.test(combinedLower)) {
    nqfLevel = 'NQF Level 8';
    inferred = `Bachelor of Science in Physiotherapy (BSc Physiotherapy, NQF Level 8)${
      registrations ? ' with HPCSA registration' : ''
    }`;
  } else if (/\b(occupational\s+therap)/i.test(combinedLower)) {
    nqfLevel = 'NQF Level 8';
    inferred = `Bachelor of Science in Occupational Therapy (BSc OT, NQF Level 8)${
      registrations ? ' with HPCSA registration' : ''
    }`;
  } else if (/\b(speech\s+therap|audiolog)/i.test(combinedLower)) {
    nqfLevel = 'NQF Level 8';
    inferred = `Bachelor of Arts / Science in Speech-Language Pathology & Audiology (NQF Level 8)${
      registrations ? ' with HPCSA registration' : ''
    }`;
  } else if (/\b(radiographer|radiography|sonographer)\b/i.test(combinedLower)) {
    nqfLevel = 'NQF Level 7–8';
    inferred = `National Diploma / Bachelor of Radiography (NQF Level 7–8)${
      registrations ? ' with HPCSA registration' : ''
    }`;
  } else if (/\b(clinical\s+associate)\b/i.test(combinedLower)) {
    nqfLevel = 'NQF Level 7';
    inferred = `Bachelor of Clinical Medical Practice (BCMP, NQF Level 7) with HPCSA registration`;
  } else if (/\b(medical\s+officer|medical\s+practitioner|registrar|physician|surgeon|doctor)\b/i.test(titleLower)) {
    nqfLevel = 'NQF Level 8';
    inferred = `MBChB / Bachelor of Medicine and Bachelor of Surgery (NQF Level 8)${
      registrations ? ' with HPCSA registration' : ''
    }`;
  } else if (/\b(psychologist|clinical\s+psycholog)/i.test(combinedLower)) {
    nqfLevel = 'NQF Level 9';
    inferred = `Master’s Degree in Psychology (MA / MSc, NQF Level 9)${
      registrations ? ' with HPCSA registration' : ''
    }`;
  } else if (/\b(dentist|dental\s+practitioner|oral\s+hygienist|dental\s+therap)\b/i.test(combinedLower)) {
    nqfLevel = 'NQF Level 7–8';
    inferred = /\boral\s+hygienist\b/i.test(combinedLower)
      ? `Bachelor of Oral Hygiene (NQF Level 7) with HPCSA registration`
      : `Bachelor of Dental Surgery (BDS / BChD, NQF Level 8) with HPCSA registration`;
  } else if (/\b(social\s+worker|social\s+work)\b/i.test(combinedLower) || /\bsacssp\b/i.test(registrations)) {
    nqfLevel = 'NQF Level 8';
    inferred = `Bachelor of Social Work (BSW, NQF Level 8) with SACSSP registration`;
  } else if (/\b(nurse|nursing|sanc|midwi(?:fe|fery)|matron|ward\s+sister|nursing\s+sister)\b/i.test(combinedLower)) {
    nqfLevel = 'NQF Level 6–8';
    inferred = `Diploma or Degree in Nursing (SANC R425 / R171 / R174)${
      licence ? ` with ${licence}` : ''
    }${registrations ? ' and registration with SANC' : ''}`;
  } else if (/\b(account|finance|auditor|bookkeeper|tax|ledger|invoice)\b/i.test(combinedLower) || /\b(saica|saipa)\b/i.test(registrations)) {
    nqfLevel = 'NQF Level 6–8';
    inferred = /\bsaica\b/i.test(registrations)
      ? `BCom Accounting / Honours (CTA, NQF Level 8) with SAICA registration`
      : `National Diploma / Bachelor’s Degree in Accounting or Financial Management${
          experience ? ` (${experience})` : ''
        }`;
  } else if (/\b(engineer|technician|electric|mechanic|artisan|welder|plumber|builder|carpenter|fitter)\b/i.test(combinedLower) || /\becsa\b/i.test(registrations)) {
    nqfLevel = 'NQF Level 4–7';
    inferred = `National Certificate (N6) / National Diploma / Relevant Trade Test${
      licence ? ` with ${licence}` : ''
    }${experience ? ` (${experience})` : ''}`;
  } else if (/\b(teacher|educator|lecturer|instructor|tutor)\b/i.test(titleLower) || /\bsace\b/i.test(registrations)) {
    nqfLevel = 'NQF Level 7';
    inferred = `Bachelor of Education (B.Ed) / PGCE (NQF Level 7)${
      registrations ? ' with SACE registration' : ''
    }`;
  } else if (/\b(admin|secretary|clerk|reception|office|assistant|data)\b/i.test(titleLower)) {
    nqfLevel = 'NQF Level 4–6';
    inferred = `National Senior Certificate (Grade 12) / National Diploma in Office Administration${
      experience ? ` with ${experience}` : ''
    }`;
  } else if (/\b(manager|director|head|lead|supervisor|coordinator|executive)\b/i.test(titleLower)) {
    nqfLevel = 'NQF Level 6–7';
    inferred = `Bachelor’s Degree or National Diploma in Management / Business Administration${
      experience ? ` requiring ${experience}` : ''
    }`;
  } else {
    inferred = `Relevant National Diploma / Bachelor’s Degree aligned to "${jobTitle || 'Role'}"${
      registrations ? ` (${registrations})` : ''
    }${experience ? ` and ${experience}` : ''}${licence ? ` (${licence})` : ''}`;
  }

  return {
    inferredText: inferred,
    nqfLevel,
    finePrint: INFERENCE_FINE_PRINT,
    source: 'deterministic',
  };
}

export async function requestLlmQualificationInference(
  params: InferQualificationParams
): Promise<InferredQualificationResult | null> {
  const jobTitle = String(params.jobTitle || '').trim();
  if (!jobTitle) return null;

  const cached = readCachedLlmInference(params);
  if (cached) return cached;

  const key = buildClientCacheKey(params);
  const existingFlight = INFLIGHT_INFER_REQUESTS.get(key);
  if (existingFlight) return existingFlight;

  const promise = (async (): Promise<InferredQualificationResult | null> => {
    try {
      const response = await fetch('/api/vacancies/infer-qualification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobTitle,
          licence: params.licence || '',
          experience: params.experience || '',
          registrations: params.registrations || '',
          employer: params.employer || '',
        }),
      });
      if (!response.ok) return null;
      const data = await response.json();
      const inferredText = String(data?.inferredQualification || '').trim();
      if (!inferredText) return null;
      const result: InferredQualificationResult = {
        inferredText,
        nqfLevel: typeof data?.nqfLevel === 'string' ? data.nqfLevel.trim() : undefined,
        rationale: typeof data?.rationale === 'string' ? data.rationale.trim() : undefined,
        finePrint: INFERENCE_FINE_PRINT,
        source: 'llm',
      };
      MEMORY_INFER_CACHE.set(key, result);
      savePersistedCache(key, result);
      return result;
    } catch {
      return null;
    } finally {
      INFLIGHT_INFER_REQUESTS.delete(key);
    }
  })();

  INFLIGHT_INFER_REQUESTS.set(key, promise);
  return promise;
}
