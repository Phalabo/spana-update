export type ApiErrorWithDiagnostics = Error & {
  status?: number;
  quotaExhausted?: boolean;
  billingDepleted?: boolean;
  referToForm?: boolean;
  errorCode?: string;
  rawError?: string;
  errorLocation?: string;
  codeString?: string;
};

export async function parseApiResponseJson<T = any>(
  response: Response,
  fallbackErrorPrefix = 'Server responded with status'
): Promise<T> {
  const rawText = await response.text();
  const trimmed = rawText.trim();
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  const looksLikeHtml =
    contentType.includes('text/html') ||
    trimmed.startsWith('<!DOCTYPE') ||
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<html');

  let parsed: any = null;
  if (trimmed && !looksLikeHtml) {
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    const serverMsg =
      parsed && typeof parsed === 'object' && typeof parsed.error === 'string' && parsed.error.trim()
        ? parsed.error.trim()
        : '';
    const err = new Error(
      serverMsg ||
        (looksLikeHtml
          ? `Temporary connection issue (HTTP ${response.status}). Please try again.`
          : `${fallbackErrorPrefix} ${response.status}`)
    ) as ApiErrorWithDiagnostics;
    err.status = response.status;
    err.errorCode =
      parsed && typeof parsed === 'object' && typeof parsed.errorCode === 'string' && parsed.errorCode.trim()
        ? parsed.errorCode.trim()
        : `HTTP_${response.status}`;
    err.rawError =
      parsed && typeof parsed === 'object' && typeof parsed.rawError === 'string' && parsed.rawError.trim()
        ? parsed.rawError.trim()
        : trimmed
        ? trimmed.slice(0, 600)
        : `HTTP ${response.status} ${response.statusText || ''}`.trim();
    if (parsed && typeof parsed === 'object') {
      err.quotaExhausted = Boolean(parsed.quotaExhausted);
      err.billingDepleted = Boolean(parsed.billingDepleted);
      err.referToForm = Boolean(parsed.referToForm);
      if (typeof parsed.errorLocation === 'string' && parsed.errorLocation.trim()) {
        err.errorLocation = parsed.errorLocation.trim();
      }
      if (typeof parsed.codeString === 'string' && parsed.codeString.trim()) {
        err.codeString = parsed.codeString.trim();
      }
    }
    throw err;
  }

  if (looksLikeHtml || parsed === null) {
    const parseErr = new Error(
      trimmed
        ? 'Received an unexpected response from the server. Please try again.'
        : 'Server returned an empty response. Please try again.'
    ) as ApiErrorWithDiagnostics;
    parseErr.status = response.status;
    parseErr.errorCode = looksLikeHtml ? 'UNEXPECTED_HTML_RESPONSE' : trimmed ? 'INVALID_JSON_RESPONSE' : 'EMPTY_RESPONSE';
    parseErr.rawError = trimmed ? trimmed.slice(0, 500) : `Empty response (HTTP ${response.status})`;
    throw parseErr;
  }

  return parsed as T;
}

export async function safeTryParseJson<T = any>(response: Response): Promise<T | null> {
  try {
    const rawText = await response.text();
    const trimmed = rawText.trim();
    if (!trimmed || trimmed.startsWith('<')) return null;
    return JSON.parse(trimmed) as T;
  } catch {
    return null;
  }
}
