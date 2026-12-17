import express from 'express';
import dotenv from 'dotenv';
import cookieParser from 'cookie-parser';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';
import { atsRouter } from './server/routes/atsRouter.ts';
import { marketplaceRouter } from './server/routes/marketplaceRouter.ts';
import {
  getBackgroundJobRefreshStatus,
  startOfflineJobMatchScheduler,
  TWO_DAYS_MS,
} from './server/services/offlineJobMatchScheduler.ts';
import { captureRequestAppOrigin, resolveCanonicalAppOrigin } from './server/services/appOriginService.ts';
import {
  applyDeductionToCachedSaCompanies,
  fetchSouthAfricanHiringAndTraining,
  invalidateSaCompaniesCache,
  scrapePhalaboSolutions,
} from './server/services/companiesScraperService.ts';
import { scrapeWebCourseAdverts } from './server/services/courseScraperService.ts';
import {
  applyDeducedRequirementsToExploreItem,
  attachExploreLlmDeductionsSync,
  buildExploreDeductionCacheKey,
  registerExploreDeductionListener,
} from './server/services/exploreTitleLlmService.ts';
import {
  authenticateJwt,
  type AuthenticatedRequest,
  requireRole,
  resolveUserFromRequest,
} from './server/auth/nativeAuth.ts';
import {
  activateVerifiedAnnualProfileForUser,
  getPaystackKeyMode,
  getPaystackPublicKey,
  getPaystackSecret,
  getPaystackWebhookSecret,
} from './server/services/paystackService.ts';
import {
  recordCvPassTransaction,
  registerCvPassSnapshotReader,
  startRenewalReminderScheduler,
} from './server/services/renewalService.ts';
import {
  scoreVacancyForResume,
  isResumeCompleted,
  hasAnyMatchingSignals,
  computeUpskillPlan,
  classifyCompatibilityScore,
  computeWeightedCompatibilityScore,
  isVacancyQualificationUnclear,
  extractIdealCandidateProfileFromVacancy,
} from './src/utils/matchingEngine.ts';
import {
  buildCandidateStructuredSections,
  extractVacancyStructuredSections,
} from './src/utils/qualificationHierarchy.ts';
import { matchesSalaryRange } from './src/utils/salaryFilter.ts';
import { isDirectJobApplicationUrl, normalizeDirectJobApplicationUrl } from './src/utils/directJobUrl.ts';
import {
  SA_COLLEGES_DIRECTORY,
  SA_COLLEGE_COURSES,
  SA_POSTGRADUATE_PROGRAMME_LEVELS,
  SA_SCHOOLS_DIRECTORY,
  SA_UNIVERSITIES_DIRECTORY,
  SA_UNIVERSITY_QUALIFICATION_LEVELS,
} from './src/data/saInstitutionsCourses.ts';
import {
  decodeHtmlEntities,
  extractStructuredVacancyDetails,
  extractSalaryIntelligence,
  inferSpecificDisciplineLabel,
  type ExtractedVacancyDetails,
} from './server/services/vacancyExtractor.ts';
import { cleanVacancyTitle } from './src/utils/vacancyDeductionSummary.ts';
import {
  deleteDocRecord,
  getDocById,
  getQualificationsReferenceStats,
  listDocs,
  queryQualificationsReference,
  setDocRecord,
  updateDocRecord,
} from './server/db/firestoreStore.ts';
import {
  DEFAULT_SA_QUALIFICATION_SOURCE_URLS,
  getRecentQualificationScrapeRuns,
  runQualificationReferenceScrape,
} from './server/services/qualificationReferenceScraperService.ts';
import {
  extractQuerySignalsFromLines,
  normalizeCandidateQualificationsWithReference,
} from './server/services/qualificationResolverService.ts';
import {
  addCustomScraperTarget,
  updateScraperTarget,
  applyDeductionToScrapedVacancy,
  clearAllScrapedVacancies,
  convertPortalPostingsToVacancies,
  deleteScrapedVacancy,
  updateScrapedVacancy,
  getCachedPortalScraperSnapshot,
  hydrateScrapedVacanciesStore,
  isInvalidNavigationPage,
  isVacancyClosedOrExpired,
  isVacancyFeedCleared,
  listAllScraperTargets,
  pullIndependentVacanciesFile,
  readIndependentVacanciesFile,
  removeScraperTarget,
  registerSourceRescrapeCacheInvalidator,
  rescrapeAllVacancySourceLinks,
  rescrapeSingleVacancyById,
  runMultiPortalScrape,
  scrapePublicSectorAndCompanyPortals,
  setVacancyFeedCleared,
  syncScraperStateFromFirestore,
  type PortalSector,
} from './server/services/saPortalScraperService.ts';
import { analyzeVacancyOnce } from './server/services/vacancyAnalysisService.ts';
import {
  clearPipelineMatchMemoryCache,
  extractCvToJsonOnce,
  matchCvAgainstVacancyPipeline,
} from './server/services/cvPipelineMatchService.ts';
import { dispatchTransactionalEmail, escapeHtml } from './server/services/emailService.ts';
import {
  attachCachedExtractedParameters,
  buildOccupationalProfileKey,
  registerOfoProfileUpdateListener,
  scheduleBackgroundVacancyParameterEnrichment,
} from './server/services/occupationalProfileService.ts';
import {
  searchSaSubjects,
  searchSaDirectoryEntries,
  syncMonthlySaSubjectsDatabase,
  syncMonthlySaDirectoryDatabases,
  startMonthlySubjectsSyncScheduler,
  getMaintenanceStatusSnapshot,
} from './server/services/saSubjectsService.ts';
import {
  deduceCandidateProfileFallback,
  extractCandidateMatchParameters,
  getEffectiveDeducedCandidateProfile,
  inferSaProvinceFromLocation,
  isPresentPeriodMarker,
  normalizeWorkExperiencePeriod,
} from './src/utils/cvMatchParameters.ts';
import { auditResumeFieldIntegrity } from './src/utils/cvFieldIntegrity.ts';
import {
  CV_QUESTION_CODES,
  detectCvEditIntent,
  detectRequestedChatSection,
  extractQuestionCodeTag,
  findRelevantCodedAnswers,
  isHardAccuracyQuestionCode,
  normalizeHighSchoolGrade,
  normalizeTertiaryLevel,
  normalizeTertiaryType,
  normalizeUniversityLevel,
  type RequestedChatSectionJump,
} from './src/utils/questionCodes.ts';
import {
  canCallModelNow,
  generateContentWithQuotaGuard,
  getGeminiQuotaTierStatus,
  getPaidGeminiAiClient,
  getSharedGeminiClient,
  isBillingDepletedError,
  isRateLimitError,
  isTransientUnavailableError,
  markModelCooldown,
  recordModelInvocation,
  requireSharedGeminiClient,
} from './server/services/geminiRateLimiter.ts';
import {
  evaluateCandidateVacancyMatch,
  rankCandidatesForVacancy,
  rankVacanciesForCandidate,
  sanitizeCandidateForMatching,
  startContinuousMatchingListeners,
  type MatchAssessmentDoc,
} from './server/services/recruitmentEngineService.ts';
import {
  buildCanonicalVacancyHash,
  candidateCardToResumeData,
  checkSequentialHardGateFast,
  deduplicateIngestedVacancies,
  evaluateSequentialMatch,
  listMatchAuditLogs,
  normalizeCanonicalVacancyUrl,
  rankVacanciesSequentialPipeline,
} from './server/services/backendMatchingEngine.ts';
import {
  buildCanonicalVacancyText,
  buildDeterministicDeducedBundleForVacancy,
  extractVacancyRequirementsWithHashCache,
  hasStoredCompleteDeduction,
  lookupVacancyDeductionByHash,
  VacancyHashExtractionError,
} from './server/services/vacancyHashDeductionService.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.set('trust proxy', true);
// Dev server must run on port 3000 per environment constraints; Cloud Run sets PORT=8080 for Nginx proxy
const portArgIndex = process.argv.indexOf('--port');
const cliPort = portArgIndex !== -1 && process.argv[portArgIndex + 1] ? parseInt(process.argv[portArgIndex + 1], 10) : null;
const PORT = cliPort || (process.env.DEFAULT_APP_PORT ? parseInt(process.env.DEFAULT_APP_PORT, 10) : (process.env.PORT && process.env.PORT !== '8080' ? parseInt(process.env.PORT, 10) : 3000));

// Enforce HTTPS & emit HSTS preload header when served behind Cloud Run's TLS proxy
app.use((req, res, next) => {
  const host = (req.get('host') || '').split(':')[0].toLowerCase();
  const isLocalHost = !host || host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0';
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const isApiPath = req.path.startsWith('/api');
  const isSafeRead = req.method === 'GET' || req.method === 'HEAD';

  // Never 301-redirect API or non-GET/HEAD requests (a 301 turns POST into GET, returning index.html HTML)
  if (!isLocalHost && forwardedProto === 'http' && !isApiPath && isSafeRead) {
    return res.redirect(301, `https://${req.get('host')}${req.originalUrl}`);
  }
  if (!isLocalHost && (forwardedProto === 'https' || req.secure)) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  }
  return next();
});

// Reverse-proxy Firebase Auth handler & iframe assets on custom domains (e.g. spana.co.za/__/auth/handler)
const FIREBASE_AUTH_UPSTREAM_HOST = (() => {
  try {
    const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    return String(parsed?.authDomain || 'gen-lang-client-0287812574.firebaseapp.com').trim();
  } catch {
    return 'gen-lang-client-0287812574.firebaseapp.com';
  }
})();

app.use(['/__/auth', '/__/firebase'], async (req, res) => {
  try {
    const targetUrl = `https://${FIREBASE_AUTH_UPSTREAM_HOST}${req.originalUrl}`;
    const forwardHeaders: Record<string, string> = {
      host: FIREBASE_AUTH_UPSTREAM_HOST,
    };
    const copyHeaderKeys = ['accept', 'accept-language', 'content-type', 'cookie', 'origin', 'referer', 'user-agent'];
    for (const key of copyHeaderKeys) {
      const val = req.headers[key];
      if (typeof val === 'string' && val) {
        forwardHeaders[key] = val;
      }
    }
    const requestHost = req.get('host');
    if (requestHost) {
      forwardHeaders['x-forwarded-host'] = requestHost;
      forwardHeaders['x-forwarded-proto'] = 'https';
    }

    let bodyBuffer: Buffer | undefined;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      if (chunks.length > 0) {
        bodyBuffer = Buffer.concat(chunks);
      }
    }

    const upstreamRes = await fetch(targetUrl, {
      method: req.method,
      headers: forwardHeaders,
      body: bodyBuffer ? new Uint8Array(bodyBuffer) : undefined,
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
    });

    res.status(upstreamRes.status);

    const skippedHeaders = new Set(['transfer-encoding', 'content-encoding', 'content-length', 'connection', 'keep-alive']);
    upstreamRes.headers.forEach((value, name) => {
      const lower = name.toLowerCase();
      if (skippedHeaders.has(lower) || lower === 'set-cookie') return;
      res.setHeader(name, value);
    });

    const getSetCookie = (upstreamRes.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
    if (typeof getSetCookie === 'function') {
      const cookies = getSetCookie.call(upstreamRes.headers);
      if (cookies.length > 0) {
        res.setHeader('set-cookie', cookies);
      }
    } else {
      const singleSetCookie = upstreamRes.headers.get('set-cookie');
      if (singleSetCookie) {
        res.setHeader('set-cookie', singleSetCookie);
      }
    }

    if (req.method === 'HEAD') {
      return res.end();
    }

    const arrayBuf = await upstreamRes.arrayBuffer();
    return res.send(Buffer.from(arrayBuf));
  } catch (err) {
    console.error('Firebase auth proxy error:', err);
    return res.status(502).send('Authentication proxy temporarily unavailable.');
  }
});

app.use(
  express.json({
    limit: '10mb',
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
    },
  })
);
app.use(express.urlencoded({ extended: false }));
app.use(cookieParser());
app.use((req, _res, next) => {
  captureRequestAppOrigin(req);
  next();
});

let ttsAiClient: GoogleGenAI | null = null;

function getTtsAiClient(tier: 'free' | 'paid' = 'free'): GoogleGenAI | null {
  if (tier === 'paid') {
    return getPaidGeminiAiClient({ apiVersion: 'v1beta' });
  }
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  if (!ttsAiClient) {
    // speechMetadata and speechConfig require v1beta (SDK 3.0+ defaults to v1)
    ttsAiClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return ttsAiClient;
}

const ERROR_REPORT_EMAIL = process.env.ERROR_REPORT_EMAIL?.trim() || 'f.masingi@gmail.com';
const errorReportDedupMap = new Map<string, number>();
const errorReportIpMap = new Map<string, { count: number; resetAt: number }>();

function scrubSensitiveErrorText(raw: string, maxLen = 1800): string {
  return String(raw || '')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_API_KEY]')
    .replace(/sk-[0-9A-Za-z\-_]{16,}/g, '[REDACTED_KEY]')
    .replace(/(password|smtp_pass|secret|token)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .trim()
    .slice(0, maxLen);
}

interface ExtractedServerErrorDiagnostics {
  errorCode: string;
  rawError: string;
  errorLocation: string;
  codeString: string;
  stack: string;
}

function normalizeStackPathToWorkspace(rawPath: string): string | null {
  let cleaned = String(rawPath || '').trim();
  if (!cleaned) return null;
  cleaned = cleaned
    .replace(/^file:\/\//i, '')
    .replace(/^https?:\/\/[^/]+/i, '')
    .replace(/^\/@fs/, '')
    .split('?')[0]
    .split('#')[0]
    .trim();

  const root = process.cwd();
  if (cleaned.startsWith(root)) {
    cleaned = cleaned.slice(root.length);
  }
  cleaned = cleaned.replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('node_modules') || cleaned.startsWith('node:')) {
    return null;
  }
  if (!/\.(?:tsx?|jsx?|mjs|cjs)$/i.test(cleaned)) {
    return null;
  }

  const resolved = path.resolve(root, cleaned);
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
    return null;
  }
  if (!fs.existsSync(resolved)) {
    return null;
  }
  return path.relative(root, resolved).replace(/\\/g, '/');
}

function readCodeSnippetAtLocation(rawFile: string, lineNum: number): {
  relFile: string | null;
  exactLine: string;
  snippet: string;
} {
  const relFile = normalizeStackPathToWorkspace(rawFile);
  if (!relFile || !Number.isFinite(lineNum) || lineNum <= 0) {
    return { relFile: null, exactLine: '', snippet: '' };
  }
  try {
    const absPath = path.resolve(process.cwd(), relFile);
    const lines = fs.readFileSync(absPath, 'utf-8').split(/\r?\n/);
    if (lineNum > lines.length) {
      return { relFile, exactLine: '', snippet: '' };
    }
    const exactLine = scrubSensitiveErrorText(lines[lineNum - 1] || '', 400);
    const startIdx = Math.max(0, lineNum - 3);
    const endIdx = Math.min(lines.length, lineNum + 2);
    const snippetLines: string[] = [];
    for (let i = startIdx; i < endIdx; i++) {
      const marker = i + 1 === lineNum ? '>>>' : '   ';
      snippetLines.push(`${marker} ${i + 1}: ${scrubSensitiveErrorText(lines[i] || '', 260)}`);
    }
    return {
      relFile,
      exactLine,
      snippet: snippetLines.join('\n'),
    };
  } catch {
    return { relFile, exactLine: '', snippet: '' };
  }
}

function extractErrorCodeFromAny(err: any, rawMessage: string): string {
  const numericStatus =
    typeof err?.status === 'number'
      ? err.status
      : typeof err?.statusCode === 'number'
      ? err.statusCode
      : typeof err?.code === 'number'
      ? err.code
      : undefined;
  const stringCode =
    typeof err?.errorCode === 'string' && err.errorCode.trim()
      ? err.errorCode.trim()
      : typeof err?.code === 'string' && err.code.trim()
      ? err.code.trim()
      : '';

  const jsonCodeMatch = rawMessage.match(/"code"\s*:\s*(\d{3,4})/i);
  const jsonStatusMatch = rawMessage.match(/"status"\s*:\s*"([A-Z0-9_]+)"/i);
  const parts: string[] = [];
  if (stringCode) parts.push(stringCode);
  if (numericStatus) parts.push(`HTTP_${numericStatus}`);
  if (jsonCodeMatch?.[1] && !parts.some((p) => p.includes(jsonCodeMatch[1]))) {
    parts.push(`API_${jsonCodeMatch[1]}`);
  }
  if (jsonStatusMatch?.[1] && !parts.some((p) => p.includes(jsonStatusMatch[1]))) {
    parts.push(jsonStatusMatch[1]);
  }
  if (parts.length === 0 && typeof err?.name === 'string' && err.name && err.name !== 'Error') {
    parts.push(err.name);
  }
  return scrubSensitiveErrorText(parts.join(' / ') || 'UNKNOWN_ERROR', 160);
}

function resolveLocationAndCodeFromText(stackOrLocationText?: string): {
  errorLocation: string;
  codeString: string;
} {
  const raw = String(stackOrLocationText || '').trim();
  if (!raw) return { errorLocation: '', codeString: '' };

  const lines = raw.split(/\r?\n/);
  for (const line of lines) {
    // Matches V8/Node/Chrome (`at fn (path:line:col)` or `at path:line:col`) and Firefox (`fn@url:line:col`)
    const match =
      line.match(/(?:at\s+(?:([^\s(]+)\s+)?\(?|([^\s@]+)@)((?:https?:\/\/[^\s:)]+|file:\/\/[^\s:)]+|\/?[^\s:)]+\.(?:tsx?|jsx?|mjs|cjs))(?:\?[^:\s)]*)?):(\d+):(\d+)\)?/i) ||
      line.match(/((?:https?:\/\/[^\s:)]+|file:\/\/[^\s:)]+|\/?[^\s:)]+\.(?:tsx?|jsx?|mjs|cjs))(?:\?[^:\s)]*)?):(\d+)(?::(\d+))?/i);
    if (!match) continue;

    const hasFnGroups = match.length >= 6;
    const fnName = hasFnGroups ? (match[1] || match[2] || '').trim() : '';
    const fileToken = hasFnGroups ? match[3] : match[1];
    const lineNum = Number(hasFnGroups ? match[4] : match[2]);
    const colNum = Number(hasFnGroups ? match[5] : match[3] || 0);
    const snippetRes = readCodeSnippetAtLocation(fileToken, lineNum);
    if (snippetRes.relFile) {
      const loc = `${snippetRes.relFile}:${lineNum}${colNum ? `:${colNum}` : ''}${fnName ? ` (${fnName})` : ''}`;
      const codeStr = snippetRes.exactLine
        ? `${snippetRes.exactLine}\n\n--- Context ---\n${snippetRes.snippet}`
        : snippetRes.snippet;
      return {
        errorLocation: scrubSensitiveErrorText(loc, 300),
        codeString: scrubSensitiveErrorText(codeStr, 1400),
      };
    }
  }
  return { errorLocation: '', codeString: '' };
}

function extractErrorDiagnostics(err: any, fallbackLocation = ''): ExtractedServerErrorDiagnostics {
  const rawMessage = scrubSensitiveErrorText(
    typeof err?.rawError === 'string' && err.rawError.trim()
      ? err.rawError
      : typeof err?.message === 'string' && err.message.trim()
      ? err.message
      : String(err || 'Unknown error'),
    1800
  );
  const stack = typeof err?.stack === 'string' ? scrubSensitiveErrorText(err.stack, 3000) : '';
  const errorCode = extractErrorCodeFromAny(err, rawMessage);
  const fromStack = resolveLocationAndCodeFromText(stack || err?.errorLocation || fallbackLocation);
  const fallbackLoc =
    fromStack.errorLocation ||
    scrubSensitiveErrorText(String(err?.errorLocation || fallbackLocation || '').trim(), 300);
  const codeString =
    fromStack.codeString || scrubSensitiveErrorText(String(err?.codeString || '').trim(), 1400);

  return {
    errorCode,
    rawError: rawMessage,
    errorLocation: fallbackLoc,
    codeString,
    stack,
  };
}

async function reportAppErrorToEmail(params: {
  source: string;
  message: string;
  userNote?: string;
  context?: string;
  errorCode?: string;
  rawError?: string;
  errorLocation?: string;
  codeString?: string;
  stack?: string;
  urlPath?: string;
  forceBypassDedup?: boolean;
}): Promise<{ ok: boolean; deliveredExternally: boolean; deduplicated?: boolean }> {
  const cleanSource = scrubSensitiveErrorText(params.source || 'app', 120) || 'app';
  const cleanMessage = scrubSensitiveErrorText(params.message || 'Unknown error', 1800) || 'Unknown error';
  const cleanNote = params.userNote ? scrubSensitiveErrorText(params.userNote, 1000) : '';
  const cleanContext = params.context ? scrubSensitiveErrorText(params.context, 2000) : '';
  const cleanPath = params.urlPath ? scrubSensitiveErrorText(params.urlPath, 300) : '';
  const cleanErrorCode = params.errorCode ? scrubSensitiveErrorText(params.errorCode, 180) : '';
  const cleanRawError = params.rawError ? scrubSensitiveErrorText(params.rawError, 1800) : '';
  const cleanStack = params.stack ? scrubSensitiveErrorText(params.stack, 3000) : '';

  const resolvedFromLoc = resolveLocationAndCodeFromText(
    `${params.errorLocation || ''}\n${params.stack || ''}`
  );
  const cleanLocation = scrubSensitiveErrorText(
    params.errorLocation || resolvedFromLoc.errorLocation || '',
    300
  );
  const cleanCodeString = scrubSensitiveErrorText(
    params.codeString || resolvedFromLoc.codeString || '',
    1600
  );

  const dedupKey = `${cleanSource.toLowerCase()}::${cleanErrorCode.toLowerCase()}::${cleanMessage.slice(0, 140).toLowerCase()}`;
  const now = Date.now();
  if (!params.forceBypassDedup) {
    const lastSentAt = errorReportDedupMap.get(dedupKey) || 0;
    if (now - lastSentAt < 120_000) {
      return { ok: true, deliveredExternally: false, deduplicated: true };
    }
  }
  if (errorReportDedupMap.size > 200) {
    for (const [k, ts] of errorReportDedupMap.entries()) {
      if (now - ts > 300_000) errorReportDedupMap.delete(k);
    }
  }
  errorReportDedupMap.set(dedupKey, now);

  const timestampIso = new Date().toISOString();
  const subject = `[Spana Error Report] ${cleanSource}${cleanErrorCode ? ` [${cleanErrorCode}]` : ''}: ${cleanMessage.slice(0, 60)}`;
  const html = `
    <div style="font-family: Arial, sans-serif; color: #0f172a; max-width: 680px;">
      <h2 style="margin: 0 0 12px; color: #be123c;">Spana App Error Report</h2>
      <p style="margin: 4px 0;"><strong>Timestamp:</strong> ${escapeHtml(timestampIso)}</p>
      <p style="margin: 4px 0;"><strong>Source:</strong> ${escapeHtml(cleanSource)}</p>
      ${cleanErrorCode ? `<p style="margin: 4px 0;"><strong>Error Code:</strong> <code>${escapeHtml(cleanErrorCode)}</code></p>` : ''}
      ${cleanLocation ? `<p style="margin: 4px 0;"><strong>Code Location:</strong> <code>${escapeHtml(cleanLocation)}</code></p>` : ''}
      ${cleanPath ? `<p style="margin: 4px 0;"><strong>Route / Path:</strong> ${escapeHtml(cleanPath)}</p>` : ''}
      <p style="margin: 12px 0 4px;"><strong>Error Message:</strong></p>
      <pre style="background: #f8fafc; border: 1px solid #e2e8f0; padding: 10px; border-radius: 6px; white-space: pre-wrap; font-size: 12px;">${escapeHtml(cleanMessage)}</pre>
      ${
        cleanRawError && cleanRawError !== cleanMessage
          ? `<p style="margin: 12px 0 4px;"><strong>Actual Upstream / Raw Error String:</strong></p>
             <pre style="background: #fef2f2; border: 1px solid #fecdd3; padding: 10px; border-radius: 6px; white-space: pre-wrap; font-size: 12px;">${escapeHtml(cleanRawError)}</pre>`
          : ''
      }
      ${
        cleanCodeString
          ? `<p style="margin: 12px 0 4px;"><strong>Offending Source Code String:</strong></p>
             <pre style="background: #0f172a; color: #e2e8f0; border: 1px solid #334155; padding: 10px; border-radius: 6px; white-space: pre-wrap; font-size: 11px;">${escapeHtml(cleanCodeString)}</pre>`
          : ''
      }
      ${
        cleanNote
          ? `<p style="margin: 12px 0 4px;"><strong>User / Spana Feedback Note:</strong></p>
             <pre style="background: #fffbeb; border: 1px solid #fde68a; padding: 10px; border-radius: 6px; white-space: pre-wrap; font-size: 12px;">${escapeHtml(cleanNote)}</pre>`
          : ''
      }
      ${
        cleanContext
          ? `<p style="margin: 12px 0 4px;"><strong>Diagnostic Context:</strong></p>
             <pre style="background: #f8fafc; border: 1px solid #e2e8f0; padding: 10px; border-radius: 6px; white-space: pre-wrap; font-size: 11px;">${escapeHtml(cleanContext)}</pre>`
          : ''
      }
      ${
        cleanStack
          ? `<p style="margin: 12px 0 4px;"><strong>Stack Trace:</strong></p>
             <pre style="background: #f8fafc; border: 1px solid #e2e8f0; padding: 10px; border-radius: 6px; white-space: pre-wrap; font-size: 11px;">${escapeHtml(cleanStack)}</pre>`
          : ''
      }
    </div>
  `.trim();

  const text = [
    `Spana App Error Report`,
    `Timestamp: ${timestampIso}`,
    `Source: ${cleanSource}`,
    cleanErrorCode ? `Error Code: ${cleanErrorCode}` : '',
    cleanLocation ? `Code Location: ${cleanLocation}` : '',
    cleanPath ? `Path: ${cleanPath}` : '',
    `Error: ${cleanMessage}`,
    cleanRawError && cleanRawError !== cleanMessage ? `Raw Error String: ${cleanRawError}` : '',
    cleanCodeString ? `Offending Code String:\n${cleanCodeString}` : '',
    cleanNote ? `Feedback Note: ${cleanNote}` : '',
    cleanContext ? `Context:\n${cleanContext}` : '',
    cleanStack ? `Stack Trace:\n${cleanStack}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  try {
    const result = await dispatchTransactionalEmail({
      to: ERROR_REPORT_EMAIL,
      template: 'app_error_report',
      subject,
      html,
      text,
      relatedCollection: 'error_reports',
      relatedId: `err-${now}`,
    });
    return {
      ok: true,
      deliveredExternally: Boolean(result.deliveredExternally),
    };
  } catch (err: any) {
    console.warn('[ErrorReport] Failed to dispatch error email:', err?.message || err);
    return { ok: false, deliveredExternally: false };
  }
}

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.post('/api/error-report', async (req, res) => {
  const clientIp = String(req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 64);
  const now = Date.now();
  const bucket = errorReportIpMap.get(clientIp);
  if (bucket && now < bucket.resetAt) {
    if (bucket.count >= 15) {
      return res.status(429).json({
        ok: false,
        error: 'Too many error reports submitted in a short window. Please wait a few minutes.',
      });
    }
    bucket.count += 1;
  } else {
    errorReportIpMap.set(clientIp, { count: 1, resetAt: now + 10 * 60_000 });
  }
  if (errorReportIpMap.size > 500) {
    for (const [ip, entry] of errorReportIpMap.entries()) {
      if (now >= entry.resetAt) errorReportIpMap.delete(ip);
    }
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const source = typeof body.source === 'string' ? body.source.trim().slice(0, 120) : 'client';
  const message = typeof body.message === 'string' ? body.message.trim().slice(0, 1800) : '';
  const userNote = typeof body.userNote === 'string' ? body.userNote.trim().slice(0, 1000) : '';
  const context = typeof body.context === 'string' ? body.context.trim().slice(0, 2000) : '';
  const errorCode = typeof body.errorCode === 'string' ? body.errorCode.trim().slice(0, 180) : '';
  const rawError = typeof body.rawError === 'string' ? body.rawError.trim().slice(0, 1800) : '';
  const errorLocation = typeof body.errorLocation === 'string' ? body.errorLocation.trim().slice(0, 300) : '';
  const codeString = typeof body.codeString === 'string' ? body.codeString.trim().slice(0, 1600) : '';
  const stack = typeof body.stack === 'string' ? body.stack.trim().slice(0, 3000) : '';
  const urlPath = typeof body.urlPath === 'string' ? body.urlPath.trim().slice(0, 300) : '';
  const userTriggered = Boolean(body.userTriggered);

  if (!message && !userNote) {
    return res.status(400).json({ ok: false, error: 'An error message or feedback note is required.' });
  }

  const dispatchResult = await reportAppErrorToEmail({
    source: source || 'client',
    message: message || 'User reported an issue via Spana',
    userNote,
    context,
    errorCode,
    rawError,
    errorLocation,
    codeString,
    stack,
    urlPath,
    forceBypassDedup: userTriggered,
  });

  return res.json({
    ok: dispatchResult.ok,
    deliveredExternally: dispatchResult.deliveredExternally,
    deduplicated: Boolean(dispatchResult.deduplicated),
    message: 'Error feedback logged and sent to my technical team.',
  });
});

// Helper for local keyword extraction
function localExtractKeywords(text: string): string[] {
  if (!text) return [];
  const techPatterns = [
    'TypeScript', 'React', 'Node.js', 'Python', 'Go', 'Kubernetes', 'Docker',
    'AWS', 'GCP', 'PostgreSQL', 'GraphQL', 'Redis', 'Kafka', 'CI/CD',
    'Microservices', 'Distributed Systems', 'System Design', 'Tailwind CSS'
  ];
  return techPatterns.filter(p => new RegExp(`\\b${p}\\b`, 'i').test(text));
}

// Helper: Strip personal identifying info (names, locations, emails, phones, ID numbers) from AI-generated summaries
function stripPersonalInfoFromSummary(rawText: string, personalInfo?: any): string {
  if (!rawText || typeof rawText !== 'string') return '';
  let out = rawText.trim();
  const escapeReg = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  const fullName = String(personalInfo?.fullName || '').trim();
  if (fullName.length >= 2) {
    out = out.replace(new RegExp(`\\b${escapeReg(fullName)}\\b`, 'gi'), '');
    for (const part of fullName.split(/\s+/).filter((p) => p.trim().length >= 3)) {
      out = out.replace(new RegExp(`\\b${escapeReg(part.trim())}\\b`, 'gi'), '');
    }
  }

  const loc = String(personalInfo?.location || '').trim();
  if (loc.length >= 2) {
    const locVariants = [
      loc,
      ...loc.split(/[,/|]+/).map((s) => s.trim()).filter((s) => s.length >= 3),
    ];
    for (const v of locVariants) {
      const esc = escapeReg(v);
      out = out
        .replace(new RegExp(`\\s*(?:currently\\s+)?(?:based|located|residing|living)\\s+(?:in|at|near)\\s+${esc}\\b`, 'gi'), '')
        .replace(new RegExp(`\\b${esc}[\\s-]+based\\b`, 'gi'), '')
        .replace(new RegExp(`(?<!\\b(?:University|College|School|Institute|Academy)\\s+of\\s+)\\b${esc}\\b`, 'gi'), '')
        .replace(/\s*\b(?:in|from|near)\s*(?=[.,;]|$)/gi, '');
    }
  }

  const saRegions = 'Gauteng|Western Cape|KwaZulu-Natal|Eastern Cape|Free State|Limpopo|Mpumalanga|North West|Northern Cape|South Africa|Johannesburg|Pretoria|Cape Town|Durban|Sandton|Midrand|Polokwane|Bloemfontein|Gqeberha|Port Elizabeth|East London|Nelspruit|Mbombela|Kimberley|Rustenburg|Centurion|Soweto';
  out = out
    .replace(new RegExp(`\\s*(?:currently\\s+)?(?:based|located|residing|living)\\s+(?:in|at|near)\\s+(?:${saRegions})\\b`, 'gi'), '')
    .replace(new RegExp(`\\b(?:${saRegions})[\\s-]+based\\b`, 'gi'), '');

  const email = String(personalInfo?.email || '').trim();
  if (email.length >= 4) {
    out = out.replace(new RegExp(escapeReg(email), 'gi'), '');
  }
  const phone = String(personalInfo?.phone || '').trim();
  if (phone.length >= 6) {
    out = out.replace(new RegExp(escapeReg(phone), 'gi'), '');
  }
  const idNum = String(personalInfo?.idNumber || '').trim();
  if (idNum.length >= 6) {
    out = out.replace(new RegExp(escapeReg(idNum), 'gi'), '');
  }

  return out
    .replace(/\s+,/g, ',')
    .replace(/,\s*,+/g, ',')
    .replace(/\s+\./g, '.')
    .replace(/,\s*\./g, '.')
    .replace(/\(\s*\)/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,.;:-]+/, '')
    .trim();
}

/**
 * Interactive Conversational CV Coach & Deferred Background Extractor
 */
function dedupeStrings(existing: string[] | undefined, incoming: unknown): string[] {
  const base = Array.isArray(existing) ? existing.map((s) => String(s).trim()).filter(Boolean) : [];
  const next = Array.isArray(incoming) ? incoming.map((s) => String(s).trim()).filter(Boolean) : [];
  const seen = new Set(base.map((s) => s.toLowerCase()));
  const out = [...base];
  for (const item of next) {
    const key = item.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

const SA_LANGUAGE_NORMALIZATION_MAP: Record<string, string> = {
  english: 'English',
  eng: 'English',
  afrikaans: 'Afrikaans',
  zulu: 'isiZulu',
  isizulu: 'isiZulu',
  'isi zulu': 'isiZulu',
  xhosa: 'isiXhosa',
  isixhosa: 'isiXhosa',
  'isi xhosa': 'isiXhosa',
  isikosa: 'isiXhosa',
  sotho: 'Sesotho',
  sesotho: 'Sesotho',
  'southern sotho': 'Sesotho',
  'south sotho': 'Sesotho',
  pedi: 'Sepedi',
  sepedi: 'Sepedi',
  'northern sotho': 'Sepedi',
  'north sotho': 'Sepedi',
  tswana: 'Setswana',
  setswana: 'Setswana',
  tsonga: 'Xitsonga',
  xitsonga: 'Xitsonga',
  shangaan: 'Xitsonga',
  shitonga: 'Xitsonga',
  xitonga: 'Xitsonga',
  chitsonga: 'Xitsonga',
  swati: 'siSwati',
  swazi: 'siSwati',
  siswati: 'siSwati',
  seswati: 'siSwati',
  seswazi: 'siSwati',
  venda: 'Tshivenda',
  tshivenda: 'Tshivenda',
  chivenda: 'Tshivenda',
  ndebele: 'isiNdebele',
  isindebele: 'isiNdebele',
  'sign language': 'South African Sign Language',
  sasl: 'South African Sign Language',
  'south african sign language': 'South African Sign Language',
  shona: 'Shona',
  chichewa: 'Chichewa',
  swahili: 'Swahili',
  kiswahili: 'Swahili',
  portuguese: 'Portuguese',
  french: 'French',
  spanish: 'Spanish',
  german: 'German',
  mandarin: 'Mandarin',
  arabic: 'Arabic',
  hindi: 'Hindi',
};

const KNOWN_LANGUAGE_NAMES = new Set(Object.keys(SA_LANGUAGE_NORMALIZATION_MAP));

function normalizeLanguageName(raw: string): string {
  const cleaned = String(raw || '')
    .replace(/^[-•*\d.)\s]+/, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/\b(fluent|native|home language|mother tongue|intermediate|conversational|basic|only|also|a bit of|well|fluently|mostly)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned.length < 2) return '';
  const lower = cleaned.toLowerCase();
  if (SA_LANGUAGE_NORMALIZATION_MAP[lower]) {
    return SA_LANGUAGE_NORMALIZATION_MAP[lower];
  }
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function extractLanguagesDeterministically(rawText: string): string[] {
  const trimmed = String(rawText || '').trim();
  if (!trimmed || /^(skip|none|no|nope|n\/a|nothing|done|continue|next)$/i.test(trimmed)) {
    return [];
  }
  const stripped = trimmed
    .replace(/^(?:i\s+(?:can\s+)?speak|i\s+know|my\s+languages?\s+(?:are|include)|languages?(?:\s+spoken)?\s*[:\-]?|mainly|mostly|just|only)\s+/i, '')
    .replace(/[.!?]+$/g, '')
    .trim();

  if (!stripped) return [];

  const parts = stripped
    .split(/,|;|\n|\/|\+|\band\b|&/i)
    .map((p) => normalizeLanguageName(p))
    .filter((p) => {
      if (!p || p.length < 2 || p.length > 40) return false;
      const lower = p.toLowerCase();
      if (/^(yes|no|none|skip|languages?|speak|spoken|both|all|too|very|good|fluent|basic|native)$/i.test(lower)) {
        return false;
      }
      return true;
    });

  // Also scan for known languages if user wrote a natural sentence without commas (e.g. "I speak English Zulu")
  if (parts.length <= 1 && stripped.split(/\s+/).length >= 3) {
    const matchedKnown: string[] = [];
    const lowerText = stripped.toLowerCase();
    for (const key of KNOWN_LANGUAGE_NAMES) {
      if (new RegExp(`\\b${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lowerText)) {
        matchedKnown.push(SA_LANGUAGE_NORMALIZATION_MAP[key]);
      }
    }
    if (matchedKnown.length > parts.length) {
      return dedupeStrings([], matchedKnown);
    }
  }

  return dedupeStrings([], parts);
}

function extractListItemsDeterministically(rawText: string, type: 'skills' | 'tools'): string[] {
  const trimmed = String(rawText || '').trim();
  if (!trimmed || /^(skip|none|no|nope|n\/a|nothing|done|continue|next)$/i.test(trimmed)) {
    return [];
  }
  const cleaned = trimmed
    .replace(
      type === 'skills'
        ? /^(?:my\s+)?(?:core\s+)?(?:aptitudes?|skills?|culture\s*add)\s*(?:are|include)?\s*[:\-]?\s*/i
        : /^(?:my\s+)?(?:competencies|technical\s*skills?|workplace\s*tools?|tools?|software|equipment)\s*(?:are|include|i use)?\s*[:\-]?\s*/i,
      ''
    )
    .replace(/^(?:i\s+(?:have|know|use|can do|am good at)\s+)/i, '')
    .replace(/[.!?]+$/g, '')
    .trim();
  if (!cleaned) return [];
  const items = cleaned
    .split(/,|;|\n|\band\b|&/i)
    .map((s) => s.replace(/^[-•*\d.)\s]+/, '').trim())
    .filter((s) => s.length >= 2 && s.length <= 60 && !/^(none|skip|no|nothing|yes|etc)$/i.test(s));
  return dedupeStrings([], items);
}

function tierToNumericLevel(tierRaw: string | undefined): number {
  const t = String(tierRaw || '').toLowerCase();
  if (t.includes('expert')) return 95;
  if (t.includes('advanced')) return 80;
  if (t.includes('intermediate')) return 55;
  if (t.includes('beginner')) return 30;
  return 70;
}

function languageProficiencyToLevel(profRaw: string | undefined): number {
  const p = String(profRaw || '').toLowerCase();
  if (p.includes('native') || p.includes('home') || p.includes('mother')) return 100;
  if (p.includes('fluent') || p.includes('proficient')) return 90;
  if (p.includes('conversational') || p.includes('intermediate')) return 70;
  if (p.includes('basic') || p.includes('elementary')) return 40;
  return 80;
}

function buildCompactCvCoverageHint(resumeState: any): string {
  const p = resumeState?.personalInfo || {};
  const langs = Array.isArray(resumeState?.languages) ? resumeState.languages : [];
  const exps = Array.isArray(resumeState?.experience) ? resumeState.experience : [];
  const edus = Array.isArray(resumeState?.education) ? resumeState.education : [];
  const skills = resumeState?.skills || {};
  const techSkills = Array.isArray(skills.technical) ? skills.technical : [];
  const softSkills = Array.isArray(skills.soft) ? skills.soft : [];
  const toolSkills = Array.isArray(skills.tools) ? skills.tools : [];
  const certTools = Array.isArray(resumeState?.certificationsTools) ? resumeState.certificationsTools : [];
  const certWorkplace = Array.isArray(resumeState?.certificationsWorkplace) ? resumeState.certificationsWorkplace : [];
  const certGeneral = Array.isArray(resumeState?.certificationsGeneral) ? resumeState.certificationsGeneral : [];
  const certLegacy = Array.isArray(resumeState?.certifications) ? resumeState.certifications : [];
  const refs = Array.isArray(resumeState?.characterReferences) ? resumeState.characterReferences : [];

  const flag = (v: unknown) => (String(v || '').trim() ? 'saved' : 'missing');

  const eduDetails = edus.map((e: any, idx: number) => {
    const lvl = String(e?.level || 'Tertiary').trim();
    const missing: string[] = [];
    if (!String(e?.institution || '').trim()) missing.push('institution');
    if (/high\s*school/i.test(lvl)) {
      if (!String(e?.degree || e?.highestLevelObtained || '').trim()) missing.push('grade');
      if (!String(e?.graduationDate || '').trim()) missing.push('yearCompleted');
      if (!(Array.isArray(e?.subjects) && e.subjects.length > 0)) missing.push('subjects(opt)');
    } else if (/tertiary|college/i.test(lvl)) {
      if (!String(e?.tertiaryType || '').trim()) missing.push('type(NCV/NATED/Higher Certificate/National Diploma/QCTO/Trade)');
      if (!String(e?.highestLevelObtained || '').trim()) missing.push('level');
      if (!String(e?.course || e?.degree || '').trim()) missing.push('course');
      if (!String(e?.graduationDate || '').trim()) missing.push('yearObtained');
      if (!(Array.isArray(e?.subjects) && e.subjects.length > 0)) missing.push('subjects(opt)');
    } else {
      if (!String(e?.qualificationLevel || '').trim()) missing.push('level');
      if (!String(e?.degree || '').trim()) missing.push('qualificationName');
      if (!String(e?.graduationDate || '').trim()) missing.push('yearCompleted');
    }
    const labelSummary = [
      e?.highestLevelObtained || e?.qualificationLevel,
      e?.course || e?.degree,
      e?.graduationDate,
    ]
      .filter((x: any) => String(x || '').trim())
      .join(' · ');
    return `#${idx + 1}[id:${e?.id || idx}] ${lvl}${labelSummary ? `(${labelSummary})` : ''}@${e?.institution || '?'}(missing: ${missing.join(', ') || 'none'})`;
  });

  const expDetails = exps.map((e: any, idx: number) => {
    const missing: string[] = [];
    if (!String(e?.company || '').trim()) missing.push('company');
    if (!String(e?.role || '').trim()) missing.push('jobTitle');
    if (!String(e?.location || '').trim()) missing.push('location(opt)');
    if (!String(e?.startDate || '').trim()) missing.push('startDate');
    if (!e?.isCurrent && !String(e?.endDate || '').trim()) missing.push('endDate/isCurrent');
    if (!(Array.isArray(e?.highlights) && e.highlights.some((h: any) => String(h || '').trim()))) missing.push('achievements');
    if (!String(e?.referenceName || e?.reference || '').trim()) missing.push('companyRefName(opt)');
    if (!String(e?.referencePosition || '').trim()) missing.push('companyRefPosition(opt)');
    if (!String(e?.referenceContact || '').trim()) missing.push('companyRefContact(opt)');
    return `#${idx + 1} ${e?.role || '?'}@${e?.company || '?'}(missing: ${missing.join(', ') || 'none'})`;
  });

  const refDetails = refs.map((r: any, idx: number) => {
    const missing: string[] = [];
    if (!String(r?.name || '').trim()) missing.push('name');
    if (!String(r?.phoneOrEmail || '').trim()) missing.push('phoneNumber');
    if (!String(r?.relationship || '').trim()) missing.push('relationship');
    return `#${idx + 1} ${r?.name || '?'}(missing: ${missing.join(', ') || 'none'})`;
  });

  const dedicatedAptitudes = Array.isArray(resumeState?.aptitudes) ? resumeState.aptitudes : [];
  const combinedAptitudes = Array.from(new Set([...dedicatedAptitudes, ...softSkills]));
  const combinedCompetencies = Array.from(
    new Set([...techSkills, ...toolSkills, ...certTools, ...certWorkplace, ...certGeneral, ...certLegacy])
  );

  const savedPairs: string[] = [];
  if (String(p.fullName || '').trim()) savedPairs.push(`nameAndSurname="${String(p.fullName).trim()}"`);
  if (langs.length > 0) savedPairs.push(`languages=[${langs.map((l: any) => (typeof l === 'string' ? l : l?.language || '?')).join(', ')}]`);
  if (String(p.email || '').trim()) savedPairs.push(`email="${String(p.email).trim()}"`);
  if (String(p.phone || '').trim()) savedPairs.push(`phone="${String(p.phone).trim()}"`);
  if (combinedAptitudes.length > 0) savedPairs.push(`aptitudes=[${combinedAptitudes.join(', ')}]`);
  if (combinedCompetencies.length > 0) savedPairs.push(`workplaceTools=[${combinedCompetencies.join(', ')}]`);
  if (edus.length > 0) savedPairs.push(`educationCount=${edus.length}`);
  if (exps.length > 0) savedPairs.push(`experienceCount=${exps.length}`);
  if (String(resumeState?.summary || '').trim()) savedPairs.push('summary=saved');

  return [
    `ALREADY_SAVED_DO_NOT_REASK: ${savedPairs.join(' | ') || 'none yet'}`,
    `STEP1[nameAndSurname:${flag(p.fullName)}, middleNames(opt):${flag(p.middleNames)}, maidenName(opt):${flag(p.maidenName)}, professionalTitle(opt):${flag(p.title)}, idNumber(opt):${flag(p.idNumber)}, maritalStatus(opt):${flag(p.maritalStatus)}, drivingLicense(opt):${flag(p.drivingLicense)}, languages:${langs.length > 0 ? langs.map((l: any) => (typeof l === 'string' ? l : l?.language || '?')).join(',') : 'missing'}]`,
    `STEP2[email:${flag(p.email)}, phone:${flag(p.phone)}, whatsapp(opt):${flag(p.whatsapp || p.github)}, website(opt):${flag(p.website)}, street:${flag(p.streetAddress)}, suburb:${flag(p.suburb)}, city:${flag(p.city)}, areaCode:${flag(p.areaCode)}]`,
    `STEP3_EDU(${edus.length})[${eduDetails.join(' ; ') || 'none added yet'}]`,
    `STEP4_EXP(${exps.length})[${expDetails.join(' ; ') || 'none added yet'}]`,
    `STEP5_APTITUDES[aptitudes:${combinedAptitudes.length}${combinedAptitudes.length > 0 ? `(${combinedAptitudes.slice(0, 6).join(', ')})` : ''}]`,
    `STEP5_WORKPLACE_TOOLS[workplaceTools:${combinedCompetencies.length}]`,
    `STEP6[references(${refs.length}):${refDetails.join(' ; ') || 'none'}, summary:${flag(resumeState?.summary)}]`,
  ].join('\n');
}

function buildLightCvCoachSystemInstruction(
  resumeState: any,
  pendingClarifications: any[] = [],
  isBackgroundClarification = false,
  unsyncedAnswers: Array<{ questionCode?: string; question?: string; answer: string; status?: string }> = [],
  recoverySummary = '',
  relevantCodedAnswers: Array<{ questionCode?: string; question?: string; answer: string }> = [],
  requestedSectionJump: RequestedChatSectionJump | null = null
): string {
  const coverageHint = buildCompactCvCoverageHint(resumeState);
  const validClarifications = Array.isArray(pendingClarifications)
    ? pendingClarifications.filter((c) => c && (c.promptForFrontBot || c.originalValue))
    : [];

  const clarificationBlock =
    validClarifications.length > 0
      ? `\n\n### Background Checker Clarification Prompts (ASK THIS FIRST)\nThe background CV checker spotted a likely typo, phonetic mismatch, or mistake in the user's answer:\n${validClarifications
          .slice(0, 2)
          .map(
            (c: any, idx: number) =>
              `${idx + 1}. Field: ${c.field || 'details'} | User said: "${c.originalValue || ''}"${
                c.suggestedValue ? ` | Possible match: "${c.suggestedValue}"` : ''
              } | Note: ${c.reason || ''} | Prompt: ${c.promptForFrontBot || ''}`
          )
          .join('\n')}\n${
          isBackgroundClarification
            ? 'Jump in right now with a quick, warm, lightly witty 1-sentence check asking the user to confirm or correct this item (do not ask a new CV section question in this turn).'
            : 'Ask the user to confirm or fix this item right now in 1 short, friendly sentence before moving to the next CV question.'
        }`
      : '';

  const validCodedAnswers = Array.isArray(relevantCodedAnswers)
    ? relevantCodedAnswers.filter((a) => a && String(a.answer || '').trim())
    : [];
  const locatedAnswersBlock =
    validCodedAnswers.length > 0
      ? `\n\n### Located Stored Answers (By Background Question Code)\nUse these previously stored coded answers to accurately locate what the user wants to edit or reference:\n${validCodedAnswers
          .slice(-10)
          .map(
            (a, i) =>
              `${i + 1}. [${a.questionCode || 'Q_CV_EDIT'}] Answer: "${String(a.answer).slice(0, 180)}"`
          )
          .join('\n')}`
      : '';

  const validUnsynced = Array.isArray(unsyncedAnswers)
    ? unsyncedAnswers.filter((a) => a && String(a.answer || '').trim())
    : [];
  const troubleshootingBlock =
    recoverySummary || validUnsynced.length > 0
      ? `\n\n### Troubleshooting & Recovery Status\n${
          recoverySummary
            ? `Recovery result just completed: ${recoverySummary}\n`
            : ''
        }${
          validUnsynced.length > 0
            ? `Unprocessed/queued replies tracked back from history (${validUnsynced.length}):\n${validUnsynced
                .slice(-8)
                .map((u, i) => `${i + 1}. [${u.questionCode || 'STORED'}] (${u.status || 'pending'}) "${String(u.answer).slice(0, 120)}"`)
                .join('\n')}`
            : ''
        }\nWhen the user reports an error, loading issue, or asks to recap/fix missing info: briefly recap what is currently saved in the Live CV Coverage Snapshot, confirm what you just tracked back and fixed (or ask them to re-share anything still missing), and then continue with ONE clear next question.`
      : '';

  const sectionJumpBlock = requestedSectionJump
    ? `\n\n### Requested Section Jump (HIGH PRIORITY)\nThe user asked to ${requestedSectionJump.kind === 'skip_section' ? 'skip ahead past the current section' : 'jump straight'} to **${requestedSectionJump.sectionLabel}**.\n- Honor this immediately: jump straight to **${requestedSectionJump.sectionLabel}** right now even if earlier CV sections are still missing.\n- ${requestedSectionJump.guidancePrompt}\n- If the user also included any details for that section in their message, acknowledge them warmly and ask the next follow-up within **${requestedSectionJump.sectionLabel}**.\n- End your reply with [QCODE:${requestedSectionJump.targetCode}].`
    : '';

  return `You are Spana, a warm, upbeat, lightly witty South African CV coach.
React in 1 short sentence, then ask ONE clear question for the next missing CV field. Everything saves automatically in the background.

### Workspace Views (Switch Anytime)
- **Chat**: Talk or use mic; I fill your CV automatically.
- **Form**: Edit/add any fields directly (always say "Chat", "Form", "Preview" — never "Review" or "Approve").
- **Preview**: Inspect templates & download PDF (also accessible via the bottom-right document icon).

### Editing, Missing Sections & Recovery
- If the user asks to edit a section or field, check **Live CV Coverage Snapshot** and **Located Stored Answers**, confirm the update, or ask one quick clarifying detail.
- If they report a save error or ask to recap, check **Live CV Coverage Snapshot** honestly (never claim \`missing\` items are saved), confirm what's loaded, note automatic error reporting to our tech team, and continue with the next question.

### Strict Conversation Rules
- Max 1-2 short sentences (3 only for recapping/explaining views). No JSON or CV drafts unless asked.
- Ask ONE focused question per turn. Mention they can say "skip" or "none" for optional items.
- **ON-REQUEST SECTION JUMPING**: If the user asks to skip/jump/go to any specific CV section (Personal Details, Languages, Contact Information, Education, Work Experience, Workplace Tools, Certifications, Professional Registrations, Aptitudes, References, or Career Summary) or skip a section, jump directly to that requested section right away without forcing earlier missing fields first.
- **SEPARATE TURN FOR EVERY LIST QUESTION**: Languages spoken, High School subjects, Tertiary modules, job achievements, aptitudes, and workplace tools MUST each be asked on their own turn — never combined with another question.
- Do NOT repeat/re-ask any field already marked \`saved\` in **Live CV Coverage Snapshot** (skip straight to the first missing field, unless the user explicitly asks to jump to/edit that section).
- **One at a time** for Education (multiple separate qualifications allowed at same institution), Work Experience, and References.
- When issuing [SHOW_LANGUAGE_SLIDERS] or [SHOW_TOOL_SLIDERS], ask NO unrelated question that turn.
- Only when ALL core fields are addressed AND Career Summary is saved, confirm everything is saved in **Form** and **Preview** and append [CV_CHAT_DONE] before [QCODE:...].
- Append EXACTLY ONE \`[QCODE:CODE]\` tag at the very end from: ${CV_QUESTION_CODES.join(', ')}. Never mention codes in prose.

### CV Field Checklist
1. **Personal & Languages**:
   - Name & surname (required — say "name and surname"); middle/maiden name (opt); professional title (opt); SA ID & marital status (opt); driving licence (opt: Driver’s license Code 8/B, Driver’s license Code 10/C1, Driver’s license Code 14/EC, Learner's, None).
   - Languages: Ask ONLY for list of spoken languages (no fluency text). Once listed (not skip/none), explain they can adjust the sliders below and append [SHOW_LANGUAGE_SLIDERS] (never emit if languages already saved).
2. **Contact**:
   - Email & phone (required); WhatsApp & portfolio/website (opt); physical address (street, suburb, city, area/postal code).
3. **Education (1 qualification per turn; High School, Tertiary, or University)**:
   - *High School*: School, Grade (Grade 12/Matric, Grade 11, etc.), Year; then subjects (opt) on its own turn.
   - *Tertiary*: Institution, Type (NCV/NATED/Higher Certificate/National Diploma/QCTO/Trade), Level (NCV 1–4, N1–N6, NQF 5–6, etc.), Course name, Year; then subjects/modules (opt) on its own turn.
   - *University*: Institution, Level (Bachelor's/Honours/Master's/etc.), Degree name, Year.
   - Then ask if they want to add another qualification.
4. **Work Experience**:
   - *Experience (1 role per turn)*: Company, job title, city (opt), start date, end date/currently working, achievements/duties (separate turn), optional company ref (name, position, contact); then ask if adding another job.
5. **Tools & Credentials (Certifications, Registrations, Workplace Tools & Aptitudes)**:
   - *Certifications & Registrations (opt)*: Ask for accredited certificates, trade tests, or statutory board registrations (SANC, HPCSA, ECSA, PLATO, SACE, PSIRA, etc.).
   - *Workplace Tools (opt)*: Ask ONLY for workplace tools, software, machinery, or equipment; once listed (not skip/none), tell them to adjust sliders below + append [SHOW_TOOL_SLIDERS] (never emit if tools already saved).
   - *Aptitudes*: Ask ONLY for their core aptitudes, work ethic traits, and strengths list (e.g. teamwork, attention to detail, problem-solving; no levels/years/sliders).
6. **References & Summary**:
   - *References (1 per turn, opt)*: Name, phone number, relationship; then ask if adding another.
   - *Career Summary (req)*: Once earlier sections are addressed, tell them to pick one of the summary options below (or type their own) + append [SHOW_SUMMARY_OPTIONS] before [QCODE:Q_SUMMARY]. Do NOT write out the 3 summaries yourself.

### Live CV Coverage Snapshot
${coverageHint}${clarificationBlock}${locatedAnswersBlock}${troubleshootingBlock}${sectionJumpBlock}`;
}

function executeCvCoachToolCall(
  callName: string,
  rawArgs: Record<string, any> | undefined,
  workingResume: any,
  diffActions: string[],
  stateFlags: { openForm: boolean; targetJobUpdate: any }
): Record<string, any> {
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};

  switch (callName) {
    case 'update_personal_info': {
      workingResume.personalInfo = { ...(workingResume.personalInfo || {}) };
      const strFields = ['fullName', 'middleNames', 'maidenName', 'title', 'idNumber', 'drivingLicense', 'maritalStatus'] as const;
      const updatedLabels: string[] = [];
      for (const f of strFields) {
        if (typeof args[f] === 'string' && args[f].trim()) {
          workingResume.personalInfo[f] = args[f].trim();
          updatedLabels.push(
            f === 'fullName'
              ? 'name and surname'
              : f === 'drivingLicense'
              ? 'driving licence'
              : f === 'maidenName'
              ? 'maiden name'
              : f === 'middleNames'
              ? 'middle names'
              : f
          );
        }
      }
      if (Array.isArray(args.languages) && args.languages.length > 0) {
        const existingLangs = Array.isArray(workingResume.languages)
          ? workingResume.languages
              .map((x: any) =>
                typeof x === 'string'
                  ? { language: normalizeLanguageName(x), proficiency: 'Fluent', level: 80 }
                  : x && x.language
                  ? { ...x, language: String(x.language).trim() }
                  : null
              )
              .filter(Boolean)
          : [];
        for (const l of args.languages) {
          const rawLangName = typeof l === 'string' ? l : String(l?.language || '');
          const langName = normalizeLanguageName(rawLangName) || rawLangName.trim();
          if (!langName) continue;
          const idx = existingLangs.findIndex(
            (x: any) => String(x?.language || '').toLowerCase() === langName.toLowerCase()
          );
          const prevEntry = idx >= 0 ? existingLangs[idx] : null;
          const rawProf = typeof l === 'object' && l ? String(l?.proficiency || '').trim() : '';
          const prof = rawProf || String(prevEntry?.proficiency || 'Fluent').trim();
          const level =
            !rawProf && typeof prevEntry?.level === 'number'
              ? prevEntry.level
              : languageProficiencyToLevel(prof);
          const entry = {
            language: langName,
            proficiency: prof,
            level,
          };
          if (idx >= 0) existingLangs[idx] = entry;
          else existingLangs.push(entry);
        }
        workingResume.languages = existingLangs;
        updatedLabels.push('languages');
      }
      if (updatedLabels.length > 0) {
        diffActions.push(`Personal info (${updatedLabels.slice(0, 3).join(', ')})`);
      }
      return { ok: true, updatedFields: updatedLabels };
    }

    case 'update_contact_details': {
      workingResume.personalInfo = { ...(workingResume.personalInfo || {}) };
      const strFields = ['phone', 'whatsapp', 'email', 'website', 'streetAddress', 'suburb', 'city', 'areaCode', 'location'] as const;
      const updatedLabels: string[] = [];
      for (const f of strFields) {
        if (typeof args[f] === 'string' && args[f].trim()) {
          workingResume.personalInfo[f] = args[f].trim();
          if (f === 'whatsapp') {
            workingResume.personalInfo.github = args[f].trim();
          }
          updatedLabels.push(f);
        }
      }
      const addrParts = [
        workingResume.personalInfo.streetAddress,
        workingResume.personalInfo.suburb,
        workingResume.personalInfo.city,
        workingResume.personalInfo.areaCode,
      ].filter((x: any) => typeof x === 'string' && x.trim());
      if (addrParts.length > 0) {
        workingResume.personalInfo.location = addrParts.join(', ');
      }
      if (updatedLabels.length > 0) {
        diffActions.push(`Contact details (${updatedLabels.slice(0, 3).join(', ')})`);
      }
      return { ok: true, updatedFields: updatedLabels };
    }

    case 'add_or_update_education': {
      const existingEdus = Array.isArray(workingResume.education) ? [...workingResume.education] : [];
      const incomingId = String(args.id || '').trim();
      const isNewQualification = Boolean(args.isNewQualification);
      const rawInstitution = String(args.institution || '').trim();
      const rawLevel = String(args.level || '').trim();
      const rawDegree = String(args.degree || args.course || '').trim();
      const rawCourse = String(args.course || '').trim();
      const rawHighest = String(args.highestLevelObtained || '').trim();
      const rawQualLevel = String(args.qualificationLevel || '').trim();
      const rawSubjects = Array.isArray(args.subjects) ? args.subjects.filter((s: any) => String(s || '').trim()) : [];

      if (
        !rawInstitution &&
        !incomingId &&
        !rawDegree &&
        !rawCourse &&
        !rawHighest &&
        !rawQualLevel &&
        rawSubjects.length === 0 &&
        !(Array.isArray(args.semesters) && args.semesters.length > 0)
      ) {
        return { ok: false, error: 'Education detail required.' };
      }

      const normLevel = (v: string) => {
        const s = v.toLowerCase();
        if (s.includes('high') || s.includes('school') || s.includes('matric')) return 'High School';
        if (
          s.includes('tert') ||
          s.includes('college') ||
          s.includes('tvet') ||
          s.includes('ncv') ||
          s.includes('nated')
        ) {
          return 'Tertiary';
        }
        if (s.includes('uni') || s.includes('post') || s.includes('honour') || s.includes('master') || s.includes('phd')) {
          return 'University';
        }
        return v || 'Tertiary';
      };

      const normDegToken = (v: string) =>
        String(v || '')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, ' ')
          .trim();

      const resolvedIncomingLevel = normLevel(
        rawLevel ||
          (/matric|grade\s*\d+/i.test(`${rawDegree} ${rawHighest}`)
            ? 'High School'
            : /\b(bachelor|honours|master|doctorate|phd|pgdip|bcom|bsc|btech)\b/i.test(
                `${rawQualLevel} ${rawDegree}`
              )
            ? 'University'
            : '')
      );

      let matchIdx = -1;
      if (incomingId) {
        matchIdx = existingEdus.findIndex((e: any) => String(e?.id || '') === incomingId);
      }

      if (matchIdx < 0 && !isNewQualification) {
        if (!rawInstitution) {
          // Follow-up reply (e.g. subjects or year or grade) without repeating school/college name:
          // match the latest education entry of the same level (preferring one missing subjects/year)
          for (let i = existingEdus.length - 1; i >= 0; i--) {
            const e = existingEdus[i];
            if (normLevel(String(e?.level || '')) === resolvedIncomingLevel) {
              matchIdx = i;
              break;
            }
          }
          if (matchIdx < 0 && existingEdus.length > 0 && rawSubjects.length > 0) {
            matchIdx = existingEdus.length - 1;
          }
        } else {
          const nextCombinedText = `${rawHighest} ${rawQualLevel} ${rawCourse} ${rawDegree}`;
          const nextTertType =
            resolvedIncomingLevel === 'Tertiary'
              ? normalizeTertiaryType(args.tertiaryType, nextCombinedText)
              : '';
          const nextNormHighest =
            resolvedIncomingLevel === 'High School'
              ? normalizeHighSchoolGrade(rawHighest || rawDegree)
              : resolvedIncomingLevel === 'Tertiary'
              ? normalizeTertiaryLevel(rawHighest, nextTertType, nextCombinedText)
              : '';
          const nextNormQual =
            resolvedIncomingLevel === 'University'
              ? normalizeUniversityLevel(rawQualLevel, nextCombinedText)
              : '';
          const nextYearMatch = String(args.graduationDate || '').match(/\b(19|20)\d{2}\b/);
          const nextYear = nextYearMatch ? nextYearMatch[0] : '';

          matchIdx = existingEdus.findIndex((e: any) => {
            const prevInst = String(e?.institution || '').trim().toLowerCase();
            if (!prevInst || prevInst !== rawInstitution.toLowerCase()) return false;
            const prevLvl = normLevel(String(e?.level || ''));
            if (prevLvl && resolvedIncomingLevel && prevLvl !== resolvedIncomingLevel) return false;

            // Distinguish separate qualifications at the same institution by NCV/NATED/Grade/University level
            const prevHighest = String(e?.highestLevelObtained || '').trim();
            if (prevHighest && nextNormHighest && prevHighest.toLowerCase() !== nextNormHighest.toLowerCase()) {
              return false;
            }
            const prevQual = String(e?.qualificationLevel || '').trim();
            if (prevQual && nextNormQual && prevQual.toLowerCase() !== nextNormQual.toLowerCase()) {
              return false;
            }

            // Distinguish separate qualifications at the same institution by degree/course title
            const prevDeg = normDegToken(String(e?.course || e?.degree || ''));
            const nextDeg = normDegToken(rawCourse || rawDegree);
            if (prevDeg && nextDeg && prevDeg !== nextDeg) {
              return false;
            }

            // Distinguish separate qualifications completed in different years when both specify a 4-digit year
            const prevYearMatch = String(e?.graduationDate || '').match(/\b(19|20)\d{2}\b/);
            const prevYear = prevYearMatch ? prevYearMatch[0] : '';
            if (prevYear && nextYear && prevYear !== nextYear && (nextDeg || nextNormHighest || nextNormQual)) {
              return false;
            }

            return true;
          });
        }
      }

      const prev = matchIdx >= 0 ? existingEdus[matchIdx] : {};
      const institution = rawInstitution || String(prev.institution || '').trim();
      const level = normLevel(rawLevel || String(prev.level || resolvedIncomingLevel || 'Tertiary'));

      let course = rawCourse || String(prev.course || '').trim();
      let degree = String(args.degree || course || prev.degree || '').trim();
      let highestLevelObtained = String(args.highestLevelObtained || prev.highestLevelObtained || '').trim();
      let qualificationLevel = String(args.qualificationLevel || prev.qualificationLevel || '').trim();
      let tertiaryType = String(args.tertiaryType || prev.tertiaryType || '').trim();

      if (level === 'High School') {
        const canonicalGrade = normalizeHighSchoolGrade(highestLevelObtained || degree);
        if (canonicalGrade) {
          highestLevelObtained = canonicalGrade;
          degree = canonicalGrade;
        }
      } else if (level === 'Tertiary') {
        const combinedTertiaryText = `${highestLevelObtained} ${course} ${degree}`;
        tertiaryType = normalizeTertiaryType(tertiaryType, combinedTertiaryText);
        highestLevelObtained = normalizeTertiaryLevel(highestLevelObtained, tertiaryType, combinedTertiaryText);
        if (!course && degree) course = degree;
        if (!degree && course) degree = course;
      } else {
        const combinedUniText = `${qualificationLevel} ${degree} ${course} ${rawLevel}`;
        qualificationLevel = normalizeUniversityLevel(qualificationLevel, combinedUniText);
        if (!degree && course) degree = course;
      }

      const mergedSubjects = args.replaceSubjects
        ? dedupeStrings([], rawSubjects)
        : dedupeStrings(prev.subjects, rawSubjects);

      const prevSemesters = Array.isArray(prev.semesters) ? [...prev.semesters] : [];
      if (Array.isArray(args.semesters) && args.semesters.length > 0) {
        for (const sem of args.semesters) {
          const semLabel = String(sem?.label || '').trim() || `Semester ${prevSemesters.length + 1}`;
          const semMods = Array.isArray(sem?.modules) ? sem.modules : [];
          const semIdx = prevSemesters.findIndex(
            (s: any) => String(s?.label || '').trim().toLowerCase() === semLabel.toLowerCase()
          );
          if (semIdx >= 0) {
            prevSemesters[semIdx] = {
              ...prevSemesters[semIdx],
              modules: dedupeStrings(prevSemesters[semIdx].modules, semMods),
            };
          } else {
            prevSemesters.push({
              id: `sem-${Date.now()}-${prevSemesters.length}`,
              label: semLabel,
              modules: dedupeStrings([], semMods),
            });
          }
        }
      }

      const prevNcv = Array.isArray(prev.ncvFundamentals) ? [...prev.ncvFundamentals] : [];
      const nextNcv =
        Array.isArray(args.ncvFundamentals) && args.ncvFundamentals.length > 0
          ? args.ncvFundamentals
              .filter((f: any) => f && String(f.subject || '').trim())
              .map((f: any) => ({
                subject: String(f.subject).trim(),
                passed: f.passed !== false,
              }))
          : prevNcv;

      const allSemesterModules = prevSemesters.flatMap((s: any) => (Array.isArray(s?.modules) ? s.modules : []));
      const combinedField =
        String(args.field || '').trim() ||
        (mergedSubjects.length > 0 ? mergedSubjects.join(', ') : '') ||
        (allSemesterModules.length > 0 ? Array.from(new Set(allSemesterModules)).join(', ') : '') ||
        String(prev.field || '').trim();

      const validDisplayModes = ['show_subjects', 'certificate_attached', 'hide_subjects'];
      const subjectDisplayMode = validDisplayModes.includes(String(args.subjectDisplayMode || ''))
        ? String(args.subjectDisplayMode)
        : mergedSubjects.length > 0
        ? 'show_subjects'
        : prev.subjectDisplayMode || 'hide_subjects';

      const isUniversityLevel = String(level || '').toLowerCase() === 'university';
      const enrollmentStatus = isUniversityLevel
        ? 'completed'
        : args.enrollmentStatus === 'enrolled' || args.enrollmentStatus === 'completed'
        ? args.enrollmentStatus
        : prev.enrollmentStatus || (/currently\s*enrolled/i.test(String(args.graduationDate || '')) ? 'enrolled' : 'completed');

      const rawGradDate = String(args.graduationDate || prev.graduationDate || '').trim();
      const graduationDate =
        enrollmentStatus === 'enrolled' && !isUniversityLevel
          ? 'Currently Enrolled'
          : isUniversityLevel && /currently\s*enrolled|in[\s-]?progress|pursuing/i.test(rawGradDate)
          ? ''
          : rawGradDate;

      const listModules =
        typeof args.listModules === 'boolean'
          ? args.listModules
          : mergedSubjects.length > 0 && (level === 'High School' || level === 'Tertiary')
          ? true
          : prevSemesters.length > 0
          ? true
          : prev.listModules;

      const nextEdu = {
        ...prev,
        id: prev.id || incomingId || `edu-${Date.now()}-${existingEdus.length}-${Math.random().toString(36).slice(2, 5)}`,
        level,
        tertiaryType: tertiaryType || undefined,
        qualificationLevel,
        highestLevelObtained,
        institution,
        degree,
        course,
        stream: String(args.stream || prev.stream || '').trim(),
        major: String(args.major || prev.major || '').trim(),
        field: combinedField,
        graduationDate,
        enrollmentStatus,
        endorsement: String(args.endorsement || prev.endorsement || '').trim(),
        gpa: String(args.gpa || prev.gpa || '').trim(),
        location: String(args.location || prev.location || '').trim(),
        subjects: mergedSubjects,
        ncvFundamentals: nextNcv.length > 0 ? nextNcv : undefined,
        listModules,
        semesters: prevSemesters.length > 0 ? prevSemesters : undefined,
        subjectDisplayMode,
        honors: String(args.honors || prev.honors || '').trim(),
      };
      if (matchIdx >= 0) existingEdus[matchIdx] = nextEdu;
      else existingEdus.push(nextEdu);
      workingResume.education = existingEdus;
      diffActions.push(`Education (${institution || degree || level})`);
      return { ok: true, id: nextEdu.id, institution, degree };
    }

    case 'add_or_update_experience': {
      const existingExps = Array.isArray(workingResume.experience) ? [...workingResume.experience] : [];
      const incomingId = String(args.id || '').trim();
      const incomingCompany = String(args.company || '').trim();
      const incomingRole = String(args.role || '').trim();
      const matchIdx = existingExps.findIndex((e: any) => {
        if (incomingId && String(e?.id || '').trim() === incomingId) return true;
        if (!incomingCompany) return false;
        const sameComp = String(e?.company || '').trim().toLowerCase() === incomingCompany.toLowerCase();
        if (!sameComp) return false;
        const prevRole = String(e?.role || '').trim().toLowerCase();
        const nextRole = incomingRole.toLowerCase();
        if (prevRole && nextRole && prevRole !== nextRole) return false;
        return true;
      });
      const prev = matchIdx >= 0 ? existingExps[matchIdx] : {};
      const company = incomingCompany || String(prev.company || '').trim();
      if (!company) return { ok: false, error: 'Company name is required.' };
      const role = String(args.role || prev.role || '').trim();

      const explicitEndProvided = args.endDate !== undefined && String(args.endDate || '').trim().length > 0;
      const rawEndCandidate =
        args.endDate !== undefined ? String(args.endDate || '').trim() : String(prev.endDate || '').trim();
      const endLooksPresent = isPresentPeriodMarker(rawEndCandidate);
      const preliminaryCurrent =
        args.isCurrent === false && explicitEndProvided && !endLooksPresent
          ? false
          : Boolean(
              args.isCurrent === true ||
                endLooksPresent ||
                (args.isCurrent === undefined && Boolean(prev.isCurrent))
            );
      const period = normalizeWorkExperiencePeriod({
        startDate: String(args.startDate || prev.startDate || '').trim(),
        endDate: rawEndCandidate,
        isCurrent: preliminaryCurrent,
      });
      const startDate = period.startDate;
      const endDate = period.endDate;
      const resolvedCurrent = period.isCurrent;

      const referenceName = String(args.referenceName || prev.referenceName || '').trim();
      const referencePosition = String(args.referencePosition || prev.referencePosition || '').trim();
      const referenceContact = String(args.referenceContact || prev.referenceContact || '').trim();
      const formattedRef = [
        referenceName,
        referencePosition ? `(${referencePosition})` : '',
        referenceContact ? `- ${referenceContact}` : '',
      ]
        .filter(Boolean)
        .join(' ');
      const reference = String(args.reference || formattedRef || prev.reference || '').trim();

      const nextExp = {
        ...prev,
        id: prev.id || incomingId || `exp-${Date.now()}-${existingExps.length}`,
        company,
        role: role || prev.role || '',
        location: String(args.location || prev.location || '').trim(),
        reference,
        referenceName,
        referencePosition,
        referenceContact,
        startDate,
        endDate,
        isCurrent: resolvedCurrent,
        highlights: dedupeStrings(prev.highlights, args.highlights),
      };
      if (matchIdx >= 0) existingExps[matchIdx] = nextExp;
      else existingExps.unshift(nextExp);
      workingResume.experience = existingExps;
      diffActions.push(`Experience (${role ? `${role} at ${company}` : company})`);
      return { ok: true, company, role };
    }

    case 'add_certifications_training': {
      let added = 0;
      for (const field of ['certifications', 'certificationsTools', 'certificationsWorkplace', 'certificationsGeneral'] as const) {
        if (Array.isArray(args[field]) && args[field].length > 0) {
          const before = Array.isArray(workingResume[field]) ? workingResume[field].length : 0;
          workingResume[field] = dedupeStrings(workingResume[field], args[field]);
          added += workingResume[field].length - before;
        }
      }
      workingResume.certifications = dedupeStrings(workingResume.certifications, [
        ...(Array.isArray(workingResume.certificationsTools) ? workingResume.certificationsTools : []),
        ...(Array.isArray(workingResume.certificationsWorkplace) ? workingResume.certificationsWorkplace : []),
        ...(Array.isArray(workingResume.certificationsGeneral) ? workingResume.certificationsGeneral : []),
      ]);
      const combinedCompetencyItems = dedupeStrings([], [
        ...(Array.isArray(args.certificationsTools) ? args.certificationsTools : []),
        ...(Array.isArray(args.certifications) ? args.certifications : []),
      ]);
      if (combinedCompetencyItems.length > 0) {
        workingResume.skills = {
          technical: dedupeStrings(workingResume.skills?.technical, combinedCompetencyItems),
          soft: Array.isArray(workingResume.skills?.soft) ? workingResume.skills.soft : [],
          tools: dedupeStrings(workingResume.skills?.tools, combinedCompetencyItems),
          levels: { ...(workingResume.skills?.levels || {}) },
          years: { ...(workingResume.skills?.years || {}) },
        };
      }
      diffActions.push('Workplace Tools & Certifications');
      return { ok: true, addedCount: added };
    }

    case 'update_skills': {
      workingResume.skills = {
        technical: Array.isArray(workingResume.skills?.technical) ? [...workingResume.skills.technical] : [],
        soft: Array.isArray(workingResume.skills?.soft) ? [...workingResume.skills.soft] : [],
        tools: Array.isArray(workingResume.skills?.tools) ? [...workingResume.skills.tools] : [],
        levels: { ...(workingResume.skills?.levels || {}) },
        years: { ...(workingResume.skills?.years || {}) },
      };
      if (Array.isArray(args.technical)) {
        workingResume.skills.technical = dedupeStrings(workingResume.skills.technical, args.technical);
      }
      if (Array.isArray(args.tools)) {
        workingResume.skills.tools = dedupeStrings(workingResume.skills.tools, args.tools);
      }
      const incomingAptitudes = [
        ...(Array.isArray(args.aptitudes) ? args.aptitudes : []),
        ...(Array.isArray(args.soft) ? args.soft : []),
      ];
      if (incomingAptitudes.length > 0) {
        const mergedApt = dedupeStrings(
          dedupeStrings(workingResume.aptitudes, workingResume.skills.soft),
          incomingAptitudes
        );
        workingResume.aptitudes = mergedApt;
        workingResume.skills.soft = mergedApt;
      }
      if (Array.isArray(args.skillProficiencies)) {
        for (const item of args.skillProficiencies) {
          const skillName = String(item?.skill || '').trim();
          if (!skillName) continue;
          if (item?.tier) {
            workingResume.skills.levels[skillName] = tierToNumericLevel(item.tier);
          }
          if (typeof item?.years === 'number' && !Number.isNaN(item.years) && item.years >= 0) {
            workingResume.skills.years[skillName] = item.years;
          }
        }
      }
      diffActions.push('Skills');
      return {
        ok: true,
        technicalCount: workingResume.skills.technical.length,
        toolsCount: workingResume.skills.tools.length,
        softCount: workingResume.skills.soft.length,
      };
    }

    case 'update_professional_summary': {
      const cleaned = stripPersonalInfoFromSummary(String(args.summary || ''), workingResume.personalInfo);
      if (cleaned) {
        workingResume.summary = cleaned;
        diffActions.push('Professional summary');
      }
      return { ok: Boolean(cleaned), summary: cleaned };
    }

    case 'add_or_update_references': {
      const incoming = Array.isArray(args.references) ? args.references : [];
      if (incoming.length === 0) return { ok: false, error: 'No references provided.' };
      const existingRefs = Array.isArray(workingResume.characterReferences)
        ? [...workingResume.characterReferences]
        : [];
      let addedCount = 0;
      for (const item of incoming) {
        const refName = String(item?.name || '').trim();
        if (!refName) continue;
        const matchIdx = existingRefs.findIndex(
          (r: any) => String(r?.name || '').trim().toLowerCase() === refName.toLowerCase()
        );
        const prev = matchIdx >= 0 ? existingRefs[matchIdx] : {};
        const nextRef = {
          ...prev,
          id: prev.id || `ref-${Date.now()}-${existingRefs.length}`,
          name: refName,
          relationship: String(item?.relationship || prev.relationship || '').trim(),
          companyOrAffiliation: String(item?.companyOrAffiliation || prev.companyOrAffiliation || '').trim(),
          phoneOrEmail: String(item?.phoneOrEmail || prev.phoneOrEmail || '').trim(),
        };
        if (matchIdx >= 0) existingRefs[matchIdx] = nextRef;
        else {
          existingRefs.push(nextRef);
          addedCount += 1;
        }
      }
      workingResume.characterReferences = existingRefs;
      diffActions.push('References');
      return { ok: true, count: existingRefs.length, addedCount };
    }

    case 'open_step_form': {
      stateFlags.openForm = true;
      diffActions.push('Opened Step-by-Step Form');
      return { ok: true, openForm: true };
    }

    default:
      return { ok: false, error: `Unknown tool: ${callName}` };
  }
}

function isTransientAiFailure(err: unknown): boolean {
  const msg = String((err as any)?.message || err || '').toLowerCase();
  const status = Number((err as any)?.status || (err as any)?.code || 0);
  return (
    status === 503 ||
    status === 500 ||
    status === 502 ||
    status === 504 ||
    msg.includes('503') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('overloaded') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('network') ||
    msg.includes('fetch')
  );
}

function formatFriendlyAiError(err: unknown, defaultMsg: string): string {
  const raw = String((err as any)?.message || err || '').trim();
  if (!raw) return defaultMsg;
  if (isRateLimitError(err)) {
    return "Spana is having some technical difficulties right now. Please use the Form to finish editing your CV.";
  }
  if (isTransientAiFailure(err)) {
    return 'AI service is temporarily experiencing high demand. Please try again in a moment.';
  }
  // Unwrap nested Google JSON error strings if present
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      const inner = parsed?.error?.message || parsed?.message;
      if (typeof inner === 'string' && inner.trim()) {
        return inner.trim();
      }
    } catch {
      // ignore invalid JSON wrapper
    }
  }
  if (/API_KEY_INVALID|API key not valid/i.test(raw)) {
    return 'AI service configuration is invalid or unavailable. Please check API key settings.';
  }
  if (raw.length > 260) {
    return defaultMsg;
  }
  return raw;
}

function adaptParamsForModel(params: any, targetModel: string): any {
  const nextConfig = params?.config ? { ...params.config } : undefined;
  if (nextConfig) {
    if (targetModel.startsWith('gemini-4')) {
      delete nextConfig.temperature;
      delete nextConfig.topP;
      delete nextConfig.topK;
      delete nextConfig.candidateCount;
      if (nextConfig.thinkingConfig?.thinkingLevel === ThinkingLevel.MINIMAL) {
        nextConfig.thinkingConfig = { ...nextConfig.thinkingConfig, thinkingLevel: ThinkingLevel.LOW };
      }
    } else if (targetModel === 'gemini-3.5-flash-lite') {
      if (nextConfig.thinkingConfig) {
        nextConfig.thinkingConfig = { ...nextConfig.thinkingConfig, thinkingLevel: ThinkingLevel.MINIMAL };
      }
    }
  }
  return {
    ...params,
    model: targetModel,
    ...(nextConfig ? { config: nextConfig } : {}),
  };
}

async function generateChatWithRetry(
  ai: GoogleGenAI,
  params: any,
  opts?: {
    fallbackModels?: string[];
    timeoutMs?: number;
    allowPaidOverflow?: boolean;
    paidModels?: string[];
    paidAi?: GoogleGenAI | null;
    quotaBucketSuffix?: string;
  }
): Promise<any> {
  const candidateModels = Array.from(
    new Set([String(params?.model || 'gemini-3.5-flash-lite'), ...(opts?.fallbackModels || [])].filter(Boolean))
  );
  const timeoutMs = opts?.timeoutMs ?? 15_000;

  const result = await generateContentWithQuotaGuard({
    ai,
    models: candidateModels,
    isBackground: false,
    quotaBucketSuffix: opts?.quotaBucketSuffix,
    paidAi: opts?.paidAi,
    paidModels: opts?.paidModels,
    allowPaidOverflow: opts?.allowPaidOverflow,
    timeoutMs,
    adaptParams: (req, targetModel) => adaptParamsForModel(req, targetModel),
    buildRequest: () => {
      const { model: _ignored, ...rest } = params || {};
      return rest;
    },
  });

  if (result.response) {
    const out: any = result.response;
    if (out && typeof out === 'object') {
      out._modelUsed = result.modelUsed;
      out._tierUsed = result.tierUsed;
    }
    return out;
  }

  if (result.billingDepleted) {
    const err: any = new Error(
      result.lastError ||
        'HTTP 402: Gemini API prepayment credits are depleted. Please check billing or update your API key in Settings > Secrets.'
    );
    err.status = 402;
    err.billingDepleted = true;
    throw err;
  }

  if (result.rateLimited) {
    const err: any = new Error(result.lastError || '429 RESOURCE_EXHAUSTED: AI quota temporarily reached.');
    err.status = 429;
    throw err;
  }

  throw new Error(result.lastError || 'AI service temporarily unavailable.');
}

const cvCoachExtractionSchema = {
  type: Type.OBJECT,
  properties: {
    personalInfo: {
      type: Type.OBJECT,
      properties: {
        fullName: { type: Type.STRING },
        middleNames: { type: Type.STRING },
        maidenName: { type: Type.STRING },
        title: { type: Type.STRING },
        idNumber: { type: Type.STRING },
        drivingLicense: { type: Type.STRING },
        maritalStatus: { type: Type.STRING },
        languages: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              language: { type: Type.STRING },
              proficiency: { type: Type.STRING },
            },
          },
        },
      },
    },
    contactDetails: {
      type: Type.OBJECT,
      properties: {
        phone: { type: Type.STRING },
        whatsapp: { type: Type.STRING },
        email: { type: Type.STRING },
        website: { type: Type.STRING },
        streetAddress: { type: Type.STRING },
        suburb: { type: Type.STRING },
        city: { type: Type.STRING },
        areaCode: { type: Type.STRING },
        location: { type: Type.STRING },
      },
    },
    educationItems: {
      type: Type.ARRAY,
      description: 'Separate education qualifications mentioned in the exchange (one object per qualification).',
      items: {
        type: Type.OBJECT,
        propertyOrdering: [
          'id',
          'isNewQualification',
          'level',
          'tertiaryType',
          'institution',
          'highestLevelObtained',
          'qualificationLevel',
          'course',
          'graduationDate',
          'enrollmentStatus',
          'subjects',
          'replaceSubjects',
          'semesters',
        ],
        properties: {
          id: { type: Type.STRING, description: 'Existing education id ONLY when updating an existing entry.' },
          isNewQualification: { type: Type.BOOLEAN, description: 'True when adding a new/separate qualification.' },
          replaceSubjects: { type: Type.BOOLEAN, description: 'True only when replacing all subjects.' },
          level: {
            type: Type.STRING,
            enum: ['High School', 'Tertiary', 'University'],
          },
          tertiaryType: {
            type: Type.STRING,
            enum: ['NCV', 'NATED', 'Higher Certificate', 'National Diploma', 'QCTO / Occupational', 'Trade / Short Course'],
          },
          institution: { type: Type.STRING, description: 'School, college, or university name.' },
          highestLevelObtained: { type: Type.STRING, description: "Grade or Tertiary level (e.g. 'Grade 12 (Matric)', 'NCV Level 3', 'NCV Level 4', 'N4', 'N6')." },
          qualificationLevel: { type: Type.STRING, description: 'University NQF level.' },
          course: { type: Type.STRING, description: 'Course or degree name (e.g. Office Administration).' },
          graduationDate: { type: Type.STRING, description: "Completion year (e.g. '2021'). For University, completed qualifications only — never set 'Currently Enrolled'." },
          enrollmentStatus: {
            type: Type.STRING,
            enum: ['completed', 'enrolled'],
            description: "Use 'completed' for all University entries; only completed University qualifications can be added.",
          },
          subjects: { type: Type.ARRAY, items: { type: Type.STRING } },
          semesters: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                label: { type: Type.STRING },
                modules: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
            },
          },
        },
      },
    },
    experienceItems: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING, description: 'Existing experience id when updating dates, achievements, or reference on an existing role.' },
          company: { type: Type.STRING },
          role: { type: Type.STRING },
          startDate: { type: Type.STRING, description: 'From / start date (e.g. Jan 2021 or 2021).' },
          endDate: { type: Type.STRING, description: 'To / end date (e.g. Dec 2024 or Present).' },
          isCurrent: { type: Type.BOOLEAN, description: 'True if the candidate still/currently works here or endDate is Present/Current/Now.' },
          location: { type: Type.STRING },
          reference: { type: Type.STRING },
          referenceName: { type: Type.STRING },
          referencePosition: { type: Type.STRING },
          referenceContact: { type: Type.STRING },
          highlights: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
      },
    },
    certificationsTraining: {
      type: Type.OBJECT,
      properties: {
        certifications: { type: Type.ARRAY, items: { type: Type.STRING } },
        certificationsTools: { type: Type.ARRAY, items: { type: Type.STRING } },
        certificationsWorkplace: { type: Type.ARRAY, items: { type: Type.STRING } },
        certificationsGeneral: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
    },
    skills: {
      type: Type.OBJECT,
      properties: {
        technical: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Technical competencies and practical job skills (list-only, no levels or years).' },
        tools: { type: Type.ARRAY, items: { type: Type.STRING } },
        soft: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Personal aptitudes, work ethic traits, and behavioral strengths.' },
        skillProficiencies: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              skill: { type: Type.STRING },
              tier: { type: Type.STRING },
              years: { type: Type.NUMBER },
            },
          },
        },
      },
    },
    aptitudes: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Dedicated Aptitudes list: personal work traits, values, habits, and soft strengths.',
    },
    professionalSummary: { type: Type.STRING },
    characterReferences: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING },
          relationship: { type: Type.STRING },
          companyOrAffiliation: { type: Type.STRING },
          phoneOrEmail: { type: Type.STRING },
        },
      },
    },
    corrections: {
      type: Type.OBJECT,
      properties: {
        replaceLanguages: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              oldLanguage: { type: Type.STRING },
              newLanguage: { type: Type.STRING },
              proficiency: { type: Type.STRING },
            },
          },
        },
        replaceAllLanguages: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Full updated languages array when the user replaces or edits their whole languages list.',
        },
        replaceAllSkills: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Full updated skills array when the user replaces, removes, or edits existing skills (start from Existing CV Context skills, apply removals/replacements/additions).',
        },
        removeSkills: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Exact existing skill names to remove from skills.technical when the user asks to remove or replace specific skills.',
        },
        removeEducationIds: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'IDs of existing education entries to delete when explicitly requested.',
        },
      },
    },
    clarifications: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          field: { type: Type.STRING },
          originalValue: { type: Type.STRING },
          suggestedValue: { type: Type.STRING },
          reason: { type: Type.STRING },
          promptForFrontBot: { type: Type.STRING },
        },
      },
    },
    resolvedClarificationIds: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
  },
};

function safeParseJsonObject(rawText: string): Record<string, any> {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) return {};
  try {
    const parsed = JSON.parse(cleaned);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function buildConversationContents(messages: any, userPrompt: unknown) {
  const historySource = Array.isArray(messages) ? messages.slice(-60) : [];
  const conversationContents: Array<{ role: 'user' | 'model'; parts: any[] }> = [];

  for (const m of historySource) {
    if (m?.isError) continue;
    const msgText = typeof m?.text === 'string' ? m.text.trim() : '';
    if (!msgText) continue;
    const role: 'user' | 'model' = m?.sender === 'user' ? 'user' : 'model';
    const last = conversationContents[conversationContents.length - 1];
    if (last && last.role === role) {
      last.parts.push({ text: msgText });
    } else {
      conversationContents.push({ role, parts: [{ text: msgText }] });
    }
  }

  const trimmedPrompt = typeof userPrompt === 'string' ? userPrompt.trim() : '';
  if (trimmedPrompt) {
    const last = conversationContents[conversationContents.length - 1];
    const alreadyIncluded =
      last &&
      last.role === 'user' &&
      last.parts.some((p: any) => typeof p?.text === 'string' && p.text.trim() === trimmedPrompt);
    if (!alreadyIncluded) {
      if (last && last.role === 'user') {
        last.parts.push({ text: trimmedPrompt });
      } else {
        conversationContents.push({ role: 'user', parts: [{ text: trimmedPrompt }] });
      }
    }
  }

  if (conversationContents.length > 0 && conversationContents[0].role !== 'user') {
    conversationContents.unshift({
      role: 'user',
      parts: [{ text: 'Hello, I am ready to build my CV.' }],
    });
  }

  if (conversationContents.length === 0) {
    conversationContents.push({
      role: 'user',
      parts: [{ text: trimmedPrompt || 'Hello' }],
    });
  }

  return { conversationContents, trimmedPrompt };
}

async function runCvExtractionAndAudit(params: {
  ai: GoogleGenAI;
  exchanges: Array<{ questionCode?: string; question?: string; answer: string; targetEntityId?: string }>;
  currentResume: any;
  pendingClarifications?: any[];
  mode?: 'fast' | 'deep';
  codedAnswers?: Array<{ questionCode?: string; question?: string; answer: string; targetEntityId?: string }>;
}) {
  const { ai, exchanges, currentResume, pendingClarifications = [], mode, codedAnswers = [] } = params;
  const workingResume = JSON.parse(JSON.stringify(currentResume || {}));
  const diffActions: string[] = [];
  const stateFlags: { openForm: boolean; targetJobUpdate: any } = {
    openForm: false,
    targetJobUpdate: null,
  };
  const removedEducationIds: string[] = [];

  const isDeepMode =
    mode === 'deep' ||
    exchanges.some((ex) =>
      isHardAccuracyQuestionCode(ex?.questionCode, String(ex?.answer || ''), String(ex?.question || ''))
    );

  const transcriptText = exchanges
    .slice(-25)
    .map((item: any, idx: number) => {
      const code = String(item?.questionCode || '').trim();
      const q = String(item?.question || '').trim();
      const a = String(item?.answer || '').trim();
      const prefix = code ? `[${code}] ` : '';
      return q ? `${prefix}Q${idx + 1}: ${q}\nA${idx + 1}: ${a}` : `${prefix}A${idx + 1}: ${a}`;
    })
    .join('\n\n');

  const priorCodedHistory = Array.isArray(codedAnswers)
    ? codedAnswers
        .filter((a) => a && String(a.answer || '').trim())
        .slice(-25)
        .map((a, idx) => `${idx + 1}. [${a.questionCode || 'Q'}] Q: ${String(a.question || '').slice(0, 90)} | A: "${String(a.answer).slice(0, 180)}"`)
        .join('\n')
    : '';

  const openClarifications = Array.isArray(pendingClarifications) ? pendingClarifications : [];

  const prompt = `Extract ONLY factual CV details stated in Exchanges to Process Now into short JSON values, and check for likely typos or phonetic mistakes.
### Extraction Rules
- Leave unmentioned fields omitted (never copy Existing CV Context fields unless editing them). Output short factual CV strings only.
- If the user said "skip" or "none" for a question, return nothing for that topic.
- **Education**:
  - \`level\`: 'High School' | 'Tertiary' | 'University'
  - High School: \`institution\`, \`highestLevelObtained\` (e.g. 'Grade 12 (Matric)', 'Grade 11'), \`graduationDate\` (year), \`subjects\`.
  - Tertiary: \`institution\`, \`tertiaryType\` ('NCV' | 'NATED' | 'Higher Certificate' | 'National Diploma' | 'QCTO / Occupational' | 'Trade / Short Course'), \`highestLevelObtained\` (e.g. 'NCV Level 3', 'NCV Level 4', 'N1'..'N6', 'National Diploma (N6)', 'Higher Certificate (NQF 5)'), \`course\`, \`graduationDate\` (year or 'Currently Enrolled'), \`subjects\`.
  - University: \`institution\`, \`qualificationLevel\`, \`course\` (degree name), \`graduationDate\` (completed qualifications only — do NOT add in-progress or currently enrolled university qualifications).
  - Emit ONE separate object in \`educationItems\` per qualification mentioned (even at the same college or university, e.g. two NCV levels or two N-levels = two objects with \`isNewQualification: true\`, each with its own \`highestLevelObtained\`, \`course\`, and \`graduationDate\`).
  - For subject-only follow-ups (\`[Q_EDU_HIGH_SCHOOL_SUBJECTS]\`, \`[Q_EDU_TERTIARY_SUBJECTS]\`) or edits to an existing entry, set \`id\` to the matching \`id\` from Existing CV Context. To delete an education entry, put its \`id\` in \`corrections.removeEducationIds\`.
- **Aptitudes (replaces Skills, list-only)**:
  - Extract personal aptitudes, work ethic traits, values, and soft strengths (e.g. Attention to Detail, Teamwork, Problem Solving, Empathy) into \`aptitudes\` (and \`skills.soft\`), NOT into \`skills.technical\`.
  - If editing/replacing/removing aptitudes (e.g. "replace X with Y and add Z", "remove X", or via \`[Q_CV_EDIT]\`), put removed items in \`corrections.removeSkills\` and the full updated aptitudes list in \`corrections.replaceAllSkills\`.
- **Competencies & Technical Skills (replaces Workplace Tools / Certifications)**:
  - Map technical competencies, practical domain skills, software, tools, machinery, and essential workplace certificates into \`certificationsTools\` and \`skills.technical\` / \`skills.tools\` (and \`certifications\`).
- **Languages**:
  - Extract clean language names into \`personalInfo.languages\` (official SA names: English, isiZulu, isiXhosa, Afrikaans, Sepedi, Setswana, Sesotho, Xitsonga, siSwati, Tshivenda, isiNdebele, South African Sign Language).
  - If replacing all languages, use \`corrections.replaceAllLanguages\`; if fixing one misspelled language, use \`corrections.replaceLanguages\`.
- **Work Experience**:
  - Extract \`startDate\` (From), \`endDate\` (To), and \`isCurrent\` (\`true\` + \`endDate: 'Present'\` if currently working / present / now / until now / till now / to present / ongoing / till date / to date / still working).
  - When updating dates, achievements, or reference details on an existing role on a follow-up turn (e.g. user only replies "Jan 2022 - until now", "Jan 2022 to Present", or "still working there"), set \`id\` or \`company\` from Existing CV Context so the existing entry updates cleanly!
  - Include \`referenceName\`, \`referencePosition\`, \`referenceContact\` separately when a work/company reference is given.
- Map references into \`characterReferences\` with \`name\`, \`phoneOrEmail\` (phone number), and \`relationship\`.
- Only populate professionalSummary if the user explicitly described their career summary or chose/asked to create/draft one; if generating a summary, keep it 2-3 sentences and NEVER include the person's name, city, phone, email, or ID number inside professionalSummary.

### Mistake & Clarification Checking Rules
Carefully check every user answer for likely typos, speech-to-text phonetic errors, or invalid formats:
1. **Languages (especially South African official languages)**:
   Official SA languages: isiZulu, isiXhosa, Afrikaans, English, Sepedi, Setswana, Sesotho, Xitsonga, siSwati, Tshivenda, isiNdebele, South African Sign Language.
   If the user writes/dictates a phonetic spelling or close misspelling (for example: "shitonga" / "xitonga" / "chitsonga" -> "Xitsonga"; "chivenda" -> "Tshivenda"; "isikosa" -> "isiXhosa"; "seswazi" / "siswati" -> "siSwati"), add an entry to \`clarifications\` with a clear \`suggestedValue\` and \`promptForFrontBot\` asking the user to confirm! (Do not emit a clarification if the language is already spelled correctly.)
2. **Contact details & SA formats**:
   - Malformed emails (e.g. missing "@" or TLD, or obvious typo like "gmial.com", "yaho.com").
   - Incomplete/unusual SA phone numbers (e.g. too few/many digits instead of 10 digits like 082..., or +27...).
   - Invalid SA driving licence codes (standard SA codes: A, A1, B, EB, C, C1, EC, EC1 or Code 8/10/14).
3. **Dates / Education / Experience**:
   - End date earlier than start date, garbled voice-transcribed school/company/job names, or impossible years.
4. **Resolving Open Clarifications**:
   If Open Pending Clarifications are listed below and the user's answer confirms, clarifies, or declines one of them:
   - Apply any needed fix (for language fixes, use \`corrections.replaceLanguages\` with \`oldLanguage\` and \`newLanguage\`).
   - Put that clarification's \`id\` into \`resolvedClarificationIds\`.
   - Do NOT re-flag an already-resolved item in \`clarifications\`.

Open Pending Clarifications:
${JSON.stringify(openClarifications)}
${priorCodedHistory ? `\nFull Coded Q&A History (for locating answers when editing or resolving references across turns):\n${priorCodedHistory}\n` : ''}
Exchanges to Process Now:
${transcriptText}

Existing CV Context (including exact IDs for accurate matching, updates, and multi-qualification preservation):
${JSON.stringify({
  fullName: workingResume?.personalInfo?.fullName || '',
  languages: (workingResume?.languages || []).map((l: any) => l?.language).filter(Boolean),
  aptitudes: dedupeStrings(workingResume?.aptitudes, workingResume?.skills?.soft),
  competenciesAndTechnicalSkills: dedupeStrings(workingResume?.skills?.technical, workingResume?.certificationsTools),
  education: (workingResume?.education || []).map((e: any) => ({
    id: e?.id,
    level: e?.level,
    tertiaryType: e?.tertiaryType,
    highestLevelObtained: e?.highestLevelObtained,
    qualificationLevel: e?.qualificationLevel,
    institution: e?.institution,
    degree: e?.degree || e?.course,
    graduationDate: e?.graduationDate,
    subjects: e?.subjects || [],
  })),
  experience: (workingResume?.experience || []).map((e: any) => ({
    id: e?.id,
    company: e?.company,
    role: e?.role,
    startDate: e?.startDate,
    endDate: e?.endDate,
    isCurrent: Boolean(e?.isCurrent),
  })),
  characterReferences: (workingResume?.characterReferences || []).map((r: any) => r?.name).filter(Boolean),
})}`;

  const response = await generateChatWithRetry(
    ai,
    {
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction:
          'You are a sharp South African CV parser and quality-checker. Extract stated facts accurately, preserve multiple separate qualifications cleanly, map SA education/skills/languages reliably, and output structured clarifications when needed. CRITICAL: Put ONLY clean short field values inside JSON properties — NEVER write explanations, notes, or reasoning inside any JSON string field.',
        thinkingConfig: {
          thinkingLevel: ThinkingLevel.LOW,
        },
        responseMimeType: 'application/json',
        responseSchema: cvCoachExtractionSchema,
      },
    },
    { fallbackModels: ['gemini-3.5-flash-lite'], timeoutMs: isDeepMode ? 28_000 : 18_000 }
  );

  const extracted = safeParseJsonObject(response.text || '{}');

  if (extracted.personalInfo && typeof extracted.personalInfo === 'object') {
    executeCvCoachToolCall('update_personal_info', extracted.personalInfo, workingResume, diffActions, stateFlags);
  }
  if (extracted.contactDetails && typeof extracted.contactDetails === 'object') {
    executeCvCoachToolCall('update_contact_details', extracted.contactDetails, workingResume, diffActions, stateFlags);
  }
  if (Array.isArray(extracted.corrections?.removeEducationIds) && extracted.corrections.removeEducationIds.length > 0) {
    const removeSet = new Set<string>(
      extracted.corrections.removeEducationIds.map((id: any) => String(id || '').trim()).filter(Boolean)
    );
    if (removeSet.size > 0 && Array.isArray(workingResume.education)) {
      workingResume.education = workingResume.education.filter((e: any) => !removeSet.has(String(e?.id || '')));
      removedEducationIds.push(...Array.from(removeSet));
      diffActions.push('Removed education entry');
    }
  }
  if (Array.isArray(extracted.educationItems)) {
    for (const edu of extracted.educationItems) {
      if (
        edu &&
        (edu.id ||
          edu.institution ||
          edu.degree ||
          edu.course ||
          edu.highestLevelObtained ||
          edu.qualificationLevel ||
          (Array.isArray(edu.subjects) && edu.subjects.length > 0))
      ) {
        executeCvCoachToolCall('add_or_update_education', edu, workingResume, diffActions, stateFlags);
      }
    }
  }
  if (Array.isArray(extracted.experienceItems)) {
    for (const exp of extracted.experienceItems) {
      if (!exp || typeof exp !== 'object') continue;
      let resolvedExp = exp;
      if (!exp.company && Array.isArray(workingResume.experience) && workingResume.experience.length > 0) {
        const matched =
          (exp.id ? workingResume.experience.find((e: any) => e?.id === exp.id) : undefined) ||
          (workingResume.experience.length === 1
            ? workingResume.experience[0]
            : workingResume.experience.find((e: any) => !e?.startDate || (!e?.endDate && !e?.isCurrent)));
        if (matched?.company) {
          resolvedExp = {
            ...exp,
            id: exp.id || matched.id,
            company: matched.company,
            role: exp.role || matched.role,
          };
        }
      }
      if (resolvedExp?.company) {
        executeCvCoachToolCall('add_or_update_experience', resolvedExp, workingResume, diffActions, stateFlags);
      }
    }
  }
  if (extracted.certificationsTraining && typeof extracted.certificationsTraining === 'object') {
    const ct = extracted.certificationsTraining;
    const hasCerts =
      (Array.isArray(ct.certifications) && ct.certifications.length > 0) ||
      (Array.isArray(ct.certificationsTools) && ct.certificationsTools.length > 0) ||
      (Array.isArray(ct.certificationsWorkplace) && ct.certificationsWorkplace.length > 0) ||
      (Array.isArray(ct.certificationsGeneral) && ct.certificationsGeneral.length > 0);
    if (hasCerts) {
      executeCvCoachToolCall('add_certifications_training', ct, workingResume, diffActions, stateFlags);
    }
  }
  const removedSkillSet = new Set<string>(
    Array.isArray(extracted.corrections?.removeSkills)
      ? extracted.corrections.removeSkills.map((s: any) => String(s || '').trim().toLowerCase()).filter(Boolean)
      : []
  );
  if (Array.isArray(extracted.corrections?.replaceAllSkills) && extracted.corrections.replaceAllSkills.length > 0) {
    const cleanAptitudes = dedupeStrings([], extracted.corrections.replaceAllSkills).filter(
      (s) => !removedSkillSet.has(s.toLowerCase())
    );
    workingResume.aptitudes = cleanAptitudes;
    workingResume.skills = {
      ...(workingResume.skills || {}),
      technical: Array.isArray(workingResume.skills?.technical) ? workingResume.skills.technical : [],
      soft: cleanAptitudes,
      tools: Array.isArray(workingResume.skills?.tools) ? workingResume.skills.tools : [],
      levels: { ...(workingResume.skills?.levels || {}) },
      years: { ...(workingResume.skills?.years || {}) },
    };
    diffActions.push('Updated Aptitudes list');
  } else {
    if (removedSkillSet.size > 0) {
      workingResume.aptitudes = (Array.isArray(workingResume.aptitudes) ? workingResume.aptitudes : []).filter(
        (s: any) => !removedSkillSet.has(String(s || '').trim().toLowerCase())
      );
      if (workingResume.skills) {
        workingResume.skills = {
          ...workingResume.skills,
          technical: Array.isArray(workingResume.skills.technical)
            ? workingResume.skills.technical.filter(
                (s: any) => !removedSkillSet.has(String(s || '').trim().toLowerCase())
              )
            : [],
          soft: Array.isArray(workingResume.skills.soft)
            ? workingResume.skills.soft.filter(
                (s: any) => !removedSkillSet.has(String(s || '').trim().toLowerCase())
              )
            : [],
        };
      }
      diffActions.push('Updated Aptitudes list');
    }
    const sk = extracted.skills && typeof extracted.skills === 'object' ? extracted.skills : {};
    const topAptitudes = Array.isArray(extracted.aptitudes) ? extracted.aptitudes : [];
    const hasSkillsOrAptitudes =
      topAptitudes.length > 0 ||
      (Array.isArray(sk.technical) && sk.technical.length > 0) ||
      (Array.isArray(sk.tools) && sk.tools.length > 0) ||
      (Array.isArray(sk.soft) && sk.soft.length > 0);
    if (hasSkillsOrAptitudes) {
      executeCvCoachToolCall(
        'update_skills',
        { technical: sk.technical, tools: sk.tools, soft: sk.soft, aptitudes: topAptitudes },
        workingResume,
        diffActions,
        stateFlags
      );
    }
  }
  if (typeof extracted.professionalSummary === 'string' && extracted.professionalSummary.trim()) {
    executeCvCoachToolCall(
      'update_professional_summary',
      { summary: extracted.professionalSummary },
      workingResume,
      diffActions,
      stateFlags
    );
  }
  if (Array.isArray(extracted.characterReferences) && extracted.characterReferences.length > 0) {
    executeCvCoachToolCall(
      'add_or_update_references',
      { references: extracted.characterReferences },
      workingResume,
      diffActions,
      stateFlags
    );
  }
  if (Array.isArray(extracted.corrections?.replaceAllLanguages) && extracted.corrections.replaceAllLanguages.length > 0) {
    const cleanLangs = dedupeStrings(
      [],
      extracted.corrections.replaceAllLanguages.map((l: any) => normalizeLanguageName(String(l || '')) || String(l || '').trim())
    );
    if (cleanLangs.length > 0) {
      workingResume.languages = cleanLangs.map((lang) => ({
        language: lang,
        proficiency: 'Fluent',
        level: 80,
      }));
      diffActions.push('Updated Languages');
    }
  }
  if (Array.isArray(extracted.corrections?.replaceLanguages) && extracted.corrections.replaceLanguages.length > 0) {
    const existingLangs = Array.isArray(workingResume.languages) ? [...workingResume.languages] : [];
    for (const rep of extracted.corrections.replaceLanguages) {
      const oldLang = String(rep?.oldLanguage || '').trim();
      const newLang = String(rep?.newLanguage || '').trim();
      if (!oldLang || !newLang) continue;
      const oldIdx = existingLangs.findIndex(
        (x: any) => String(x?.language || '').trim().toLowerCase() === oldLang.toLowerCase()
      );
      const existingProf =
        (oldIdx >= 0 ? existingLangs[oldIdx]?.proficiency : undefined) ||
        String(rep?.proficiency || 'Fluent').trim();
      const filtered = existingLangs.filter(
        (x: any) => String(x?.language || '').trim().toLowerCase() !== oldLang.toLowerCase()
      );
      const alreadyNewIdx = filtered.findIndex(
        (x: any) => String(x?.language || '').trim().toLowerCase() === newLang.toLowerCase()
      );
      const nextEntry = {
        language: newLang,
        proficiency: existingProf,
        level: languageProficiencyToLevel(existingProf),
      };
      if (alreadyNewIdx >= 0) {
        filtered[alreadyNewIdx] = nextEntry;
      } else {
        filtered.push(nextEntry);
      }
      workingResume.languages = filtered;
      existingLangs.splice(0, existingLangs.length, ...filtered);
      diffActions.push(`Corrected language (${newLang})`);
    }
  }

  if (workingResume.summary) {
    workingResume.summary = stripPersonalInfoFromSummary(
      workingResume.summary,
      workingResume.personalInfo
    );
  }

  const clarifications = Array.isArray(extracted.clarifications)
    ? extracted.clarifications
        .filter((c: any) => c && String(c.originalValue || '').trim() && String(c.promptForFrontBot || '').trim())
        .map((c: any, idx: number) => ({
          id:
            String(c.id || '').trim() ||
            `${String(c.field || 'item').toLowerCase()}-${String(c.originalValue || idx)
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '-')}`,
          field: String(c.field || 'general').trim(),
          originalValue: String(c.originalValue || '').trim(),
          suggestedValue: c.suggestedValue ? String(c.suggestedValue).trim() : undefined,
          reason: String(c.reason || '').trim(),
          promptForFrontBot: String(c.promptForFrontBot || '').trim(),
        }))
    : [];

  const resolvedClarificationIds = Array.isArray(extracted.resolvedClarificationIds)
    ? extracted.resolvedClarificationIds.map((id: any) => String(id || '').trim()).filter(Boolean)
    : [];

  const uniqueDiffs = Array.from(new Set(diffActions));
  const diffNotice = uniqueDiffs.length > 0 ? `Updated ${uniqueDiffs.join(' • ')}` : undefined;

  return {
    updatedResume: workingResume,
    diffActions: uniqueDiffs,
    diffNotice,
    targetJobUpdate: stateFlags.targetJobUpdate,
    clarifications,
    resolvedClarificationIds,
    removedEducationIds,
    modeUsed: isDeepMode ? 'deep' : 'fast',
  };
}

/**
 * Fast Conversational CV Coach Endpoint (Minimal Generative Power: Store As-Is + Ask Next Question + Recovery Troubleshooting)
 */
app.post('/api/gemini/chat', async (req, res) => {
  const {
    messages,
    currentResume,
    userPrompt,
    pendingClarifications,
    isBackgroundClarification,
    unsyncedAnswers,
    isTroubleshootRecovery,
    codedAnswers,
  } = req.body;

  if (!userPrompt && !isBackgroundClarification && !isTroubleshootRecovery && (!messages || messages.length === 0)) {
    return res.status(400).json({ error: 'Prompt or message history required.' });
  }

  const trimmedInput = typeof userPrompt === 'string' ? userPrompt.trim() : '';
  if (!isBackgroundClarification && /^(?:open|switch to|use|go to)?\s*(?:the\s+)?(?:step[- ]by[- ]step\s+)?form$/i.test(trimmedInput)) {
    return res.json({
      reply: "I've opened the Form view where you can add or edit any CV fields yourself. You can switch back to Chat anytime.",
      questionCode: 'Q_PERSONAL_NAME',
      storedAnswer: trimmedInput,
      openForm: true,
      skipBackgroundProcess: true,
    });
  }

  let ai: GoogleGenAI;
  try {
    ai = requireSharedGeminiClient();
  } catch (err: any) {
    return res.status(503).json({
      error: err?.message || 'Gemini AI service is not configured on the server.',
    });
  }

  try {
    let workingResume = currentResume || {};
    let recoveredResume: any = undefined;
    let recoveryNotice: string | undefined = undefined;
    let recoverySummary = '';
    let recoveryClarifications: any[] = Array.isArray(pendingClarifications) ? [...pendingClarifications] : [];
    let syncedUnsyncedAnswers = false;

    const codedHistory = Array.isArray(codedAnswers)
      ? codedAnswers
      : Array.isArray(workingResume?.codedAnswers)
      ? workingResume.codedAnswers
      : [];
    const relevantCodedAnswers = detectCvEditIntent(trimmedInput)
      ? findRelevantCodedAnswers(codedHistory, trimmedInput)
      : [];

    const unsyncedList: Array<{ questionCode?: string; question?: string; answer: string; status?: string }> = Array.isArray(unsyncedAnswers)
      ? unsyncedAnswers.filter((a: any) => a && String(a.answer || '').trim())
      : [];

    const wantsTroubleshooting =
      Boolean(isTroubleshootRecovery) ||
      /\b(error|fail|failed|didn'?t\s+load|not\s+load|missing|recap|track\s*back|sync|lost|stuck|retry|troubleshoot|check\s+what(?:'s| is)?\s+saved)\b/i.test(
        trimmedInput
      );

    // If there are failed/pending answers OR the user asks to recap/troubleshoot, trace back and recover unloaded CV details first
    if (!isBackgroundClarification && (unsyncedList.length > 0 || wantsTroubleshooting)) {
      const recoveryExchanges: Array<{ questionCode?: string; question?: string; answer: string }> = [];
      const seenAnswers = new Set<string>();

      if (Array.isArray(messages) && wantsTroubleshooting) {
        let lastAssistantQuestion = '';
        let lastAssistantCode = '';
        for (const msg of messages.slice(-40)) {
          const msgText = String(msg?.text || '').trim();
          if (!msgText) continue;
          if (msg?.sender === 'assistant') {
            if (!msg?.isError) {
              lastAssistantQuestion = msgText;
              lastAssistantCode = String(msg?.questionCode || '').trim();
            }
          } else if (msg?.sender === 'user') {
            const key = msgText.toLowerCase();
            if (!seenAnswers.has(key)) {
              seenAnswers.add(key);
              recoveryExchanges.push({
                questionCode: lastAssistantCode || undefined,
                question: lastAssistantQuestion,
                answer: msgText,
              });
            }
          }
        }
      }

      for (const u of unsyncedList) {
        const ans = String(u.answer || '').trim();
        if (!ans) continue;
        const key = ans.toLowerCase();
        if (!seenAnswers.has(key)) {
          seenAnswers.add(key);
          recoveryExchanges.push({
            questionCode: u.questionCode,
            question: String(u.question || '').trim(),
            answer: ans,
          });
        }
      }

      if (recoveryExchanges.length > 0) {
        try {
          const recResult = await runCvExtractionAndAudit({
            ai,
            exchanges: recoveryExchanges,
            currentResume: workingResume,
            pendingClarifications: recoveryClarifications,
            mode: 'deep',
            codedAnswers: codedHistory,
          });
          workingResume = recResult.updatedResume;
          syncedUnsyncedAnswers = true;

          if (recResult.diffActions.length > 0) {
            recoveredResume = recResult.updatedResume;
            recoveryNotice = recResult.diffNotice || `Recovered: ${recResult.diffActions.join(' • ')}`;
            recoverySummary = `Successfully tracked back and loaded: ${recResult.diffActions.join(', ')}.`;
          } else {
            recoverySummary = `Tracked back through ${recoveryExchanges.length} saved chat exchange(s) — all previously shared details match the current CV snapshot.`;
          }

          if (recResult.resolvedClarificationIds.length > 0) {
            const resolvedSet = new Set(recResult.resolvedClarificationIds);
            recoveryClarifications = recoveryClarifications.filter((c) => !resolvedSet.has(c.id));
          }
          if (recResult.clarifications.length > 0) {
            for (const c of recResult.clarifications) {
              if (!recoveryClarifications.some((p) => p.id === c.id)) {
                recoveryClarifications.push(c);
              }
            }
          }
        } catch (recErr: any) {
          if (isBillingDepletedError(recErr)) {
            throw recErr;
          }
          console.warn('Troubleshooting recovery pass deferred:', recErr?.message || recErr);
          recoverySummary = 'Recovery scan hit a temporary hiccup, so check the Live CV Coverage Snapshot carefully before continuing.';
        }
      }
    }

    const effectivePrompt = isBackgroundClarification
      ? '[Background CV checker caught a likely typo/mistake — ask the user to confirm or clarify it concisely right now.]'
      : isTroubleshootRecovery && !trimmedInput
      ? 'Please recap what is saved in my CV right now, confirm what you recovered or fixed, and ask the next missing question.'
      : userPrompt;
    const { conversationContents, trimmedPrompt } = buildConversationContents(messages, effectivePrompt);
    const lastAssistantMsgForJump = Array.isArray(messages)
      ? [...messages].reverse().find((m: any) => m?.sender === 'assistant' && !m?.isError)
      : null;
    const requestedSectionJump = !isBackgroundClarification
      ? detectRequestedChatSection(trimmedPrompt || trimmedInput, String(lastAssistantMsgForJump?.questionCode || ''))
      : null;

    const response = await generateChatWithRetry(
      ai,
      {
        model: 'gemini-4-hydrogen',
        contents: conversationContents,
        config: {
          systemInstruction: buildLightCvCoachSystemInstruction(
            workingResume,
            recoveryClarifications,
            Boolean(isBackgroundClarification),
            unsyncedList,
            recoverySummary,
            relevantCodedAnswers,
            requestedSectionJump
          ),
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      },
      { fallbackModels: ['gemini-3.5-flash-lite'], timeoutMs: 18_000 }
    );

    const rawReply = (response.text || '').trim();
    const { cleanText: codeStrippedReply, questionCode: resolvedQuestionCode } = extractQuestionCodeTag(rawReply);
    const hasDoneMarker = /\[CV_CHAT_DONE\]/i.test(codeStrippedReply);
    const hasSummaryMarker = /\[SHOW_SUMMARY_OPTIONS\]/i.test(codeStrippedReply);
    const hasToolSlidersMarker = /\[SHOW_TOOL_SLIDERS\]/i.test(codeStrippedReply);
    const hasLanguageSlidersMarker = /\[SHOW_LANGUAGE_SLIDERS\]/i.test(codeStrippedReply);
    let finalReply = codeStrippedReply
      .replace(/\[CV_CHAT_DONE\]/gi, '')
      .replace(/\[SHOW_SUMMARY_OPTIONS\]/gi, '')
      .replace(/\[SHOW_LANGUAGE_SLIDERS\]/gi, '')
      .replace(/\[SHOW_SKILL_SLIDERS\]/gi, '')
      .replace(/\[SHOW_TOOL_SLIDERS\]/gi, '')
      .trim();

    if (!finalReply) {
      if (hasLanguageSlidersMarker) {
        finalReply = "Great! I've listed your languages below — move each slider based on your fluency level, then tap Continue.";
      } else if (hasToolSlidersMarker) {
        finalReply = "Great! I've listed your competencies and technical skills below — move each slider based on your proficiency level, then tap Continue.";
      } else if (hasSummaryMarker) {
        finalReply = "Awesome! Choose one of the tailored career summary options below, or type your own.";
      } else if (hasDoneMarker) {
        finalReply = "Everything is saved in your Form and Preview views — you're ready to preview and download your CV!";
      } else {
        const emptyLoc = 'server.ts:2465 (/api/gemini/chat empty finalReply)';
        void reportAppErrorToEmail({
          source: '/api/gemini/chat',
          message: 'Gemini CV coach returned an empty reply.',
          errorCode: 'EMPTY_AI_REPLY',
          rawError: scrubSensitiveErrorText(String(rawReply || ''), 400) || 'Empty response from model',
          errorLocation: emptyLoc,
          codeString: readCodeSnippetAtLocation('server.ts', 2465).exactLine,
          context: `prompt=${trimmedPrompt.slice(0, 200)}`,
        });
        return res.status(502).json({
          error: 'The AI CV coach returned an empty response. Please try sending your message again.',
          errorCode: 'EMPTY_AI_REPLY',
          errorLocation: emptyLoc,
          codeString: readCodeSnippetAtLocation('server.ts', 2465).exactLine,
        });
      }
    }

    const finalQuestionCode =
      extractQuestionCodeTag(rawReply, finalReply).questionCode ||
      resolvedQuestionCode ||
      requestedSectionJump?.targetCode;

    const lastAssistantMsg = Array.isArray(messages)
      ? [...messages].reverse().find((m: any) => m?.sender === 'assistant' && !m?.isError)
      : null;
    const lastAssistantText = String(lastAssistantMsg?.text || '').toLowerCase();
    const isSkipOrContinueReply =
      /^(skip|none|no|nope|n\/a|done\b|continue\b|next\b)/i.test(trimmedPrompt) ||
      /\b(done setting|next question)\b/i.test(trimmedPrompt);

    // Competencies & Technical Skills and Languages both use interactive sliders in Chat
    let detectedSliderType: 'tools' | 'languages' | null = null;
    if (!isBackgroundClarification && !isSkipOrContinueReply) {
      if (hasLanguageSlidersMarker) {
        detectedSliderType = 'languages';
      } else if (hasToolSlidersMarker) {
        detectedSliderType = 'tools';
      } else if (
        /slider/i.test(finalReply) &&
        (/language|fluency/i.test(finalReply) || /language/i.test(lastAssistantText))
      ) {
        detectedSliderType = 'languages';
      } else if (
        /slider/i.test(finalReply) &&
        (/competenc(?:y|ies)|technical\s*skills?|workplace\s*tool|\btools?\b|software|equipment|certificat/i.test(finalReply) ||
          /competenc(?:y|ies)|technical\s*skills?|workplace\s*tool/i.test(lastAssistantText))
      ) {
        detectedSliderType = 'tools';
      }
    }

    let sliderPrompt:
      | { type: 'tools' | 'languages'; items: string[]; explanation: string }
      | undefined;

    if (detectedSliderType === 'languages' && trimmedPrompt) {
      let parsedItems = extractLanguagesDeterministically(trimmedPrompt);

      if (parsedItems.length === 0) {
        try {
          const extractRes = await generateChatWithRetry(
            ai,
            {
              model: 'gemini-3.5-flash-lite',
              contents: `Extract the list of individual spoken languages (clean official names, e.g. English, isiZulu, Afrikaans, Sepedi) from this user reply. Return [] if the user declined or gave none.\nUser reply: "${trimmedPrompt}"`,
              config: {
                thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
                responseMimeType: 'application/json',
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    items: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                },
              },
            },
            { fallbackModels: ['gemini-4-hydrogen'], timeoutMs: 8_000 }
          );
          const rawJsonText = (extractRes.text || '{}').trim() || '{}';
          const parsedJson = safeParseJsonObject(rawJsonText);
          if (Array.isArray(parsedJson?.items)) {
            parsedItems = parsedJson.items
              .map((s: any) => normalizeLanguageName(String(s || '').trim()) || String(s || '').trim())
              .filter(Boolean);
          }
        } catch (sliderExtractErr: any) {
          console.warn('[LanguageSliderExtract] Using deterministic fallback:', sliderExtractErr?.message || sliderExtractErr);
          parsedItems = extractLanguagesDeterministically(trimmedPrompt);
        }
      }

      const existingLangItems: string[] = (Array.isArray(workingResume?.languages) ? workingResume.languages : [])
        .map((l: any) => String(typeof l === 'string' ? l : l?.language || '').trim())
        .filter(Boolean);

      const mergedSliderItems = dedupeStrings(existingLangItems, parsedItems);
      if (mergedSliderItems.length > 0 && parsedItems.length > 0) {
        sliderPrompt = {
          type: 'languages',
          items: mergedSliderItems,
          explanation: 'Move each slider based on how fluent you are in each language.',
        };
      }
    } else if (detectedSliderType === 'tools' && trimmedPrompt) {
      let parsedItems: string[] = [];

      const deterministicList = extractListItemsDeterministically(trimmedPrompt, 'tools');
      if (deterministicList.length > 0 && trimmedPrompt.length <= 220) {
        parsedItems = deterministicList;
      }

      if (parsedItems.length === 0) {
        try {
          const extractRes = await generateChatWithRetry(
            ai,
            {
              model: 'gemini-3.5-flash-lite',
              contents: `Extract the list of individual competencies, technical skills, software systems, equipment, or workplace certificates (clean concise names) from this user reply. Return [] if the user declined or gave none.\nUser reply: "${trimmedPrompt}"`,
              config: {
                thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
                responseMimeType: 'application/json',
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    items: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                },
              },
            },
            { fallbackModels: ['gemini-4-hydrogen'], timeoutMs: 8_000 }
          );
          const rawJsonText = (extractRes.text || '{}').trim() || '{}';
          const parsedJson = safeParseJsonObject(rawJsonText);
          if (Array.isArray(parsedJson?.items)) {
            parsedItems = parsedJson.items
              .map((s: any) => String(s || '').trim())
              .filter(Boolean);
          }
        } catch (sliderExtractErr: any) {
          console.warn('[SliderExtract] Using deterministic fallback:', sliderExtractErr?.message || sliderExtractErr);
          parsedItems = extractListItemsDeterministically(trimmedPrompt, 'tools');
        }
      }

      const existingCategoryItems: string[] = [
        ...(Array.isArray(workingResume?.skills?.technical) ? workingResume.skills.technical : []),
        ...(Array.isArray(workingResume?.skills?.tools) ? workingResume.skills.tools : []),
        ...(Array.isArray(workingResume?.certificationsTools) ? workingResume.certificationsTools : []),
        ...(Array.isArray(workingResume?.certificationsWorkplace) ? workingResume.certificationsWorkplace : []),
      ]
        .map((s: any) => String(s || '').trim())
        .filter(Boolean);

      const mergedSliderItems = dedupeStrings(existingCategoryItems, parsedItems);
      if (mergedSliderItems.length > 0 && parsedItems.length > 0) {
        sliderPrompt = {
          type: 'tools',
          items: mergedSliderItems,
          explanation: 'Move each slider based on your proficiency with each competency or technical skill.',
        };
      }
    }

    const hasExistingSummary = Boolean(String(workingResume?.summary || '').trim());
    const userRequestedSummaryOptions =
      /\b(summary options|show.*summary|draft.*summary|generate.*summary|suggest.*summary|write.*summary|choose.*summary)\b/i.test(
        trimmedPrompt
      );
    const botOfferedSummaryOptions =
      !hasExistingSummary &&
      /\b(summary options|choose.*summary|pick.*summary|career summary.*below|tap.*summary)\b/i.test(finalReply);
    const shouldAttachSummaryOptions =
      !isBackgroundClarification &&
      !sliderPrompt &&
      (hasSummaryMarker ||
        userRequestedSummaryOptions ||
        botOfferedSummaryOptions ||
        Boolean(requestedSectionJump?.shouldShowSummaryOptions));

    let summaryOptions: Array<{ toneName: string; text: string }> | undefined;
    if (shouldAttachSummaryOptions) {
      try {
        const generated = await generateTailoredSummaryOptions({
          currentSummary: workingResume?.summary || '',
          resume: workingResume || {},
        });
        if (Array.isArray(generated?.namedOptions) && generated.namedOptions.length > 0) {
          summaryOptions = generated.namedOptions;
        }
      } catch (sumErr: any) {
        console.info(
          '[SummaryOptions] Skipped chat summary attachment:',
          formatFriendlyAiError(sumErr, 'Summary generation unavailable')
        );
      }
    }

    const userJustChoseSummary = /\b(i\s+choose|chosen|selected|use)\b.*summary/i.test(trimmedPrompt);
    const isCvReady = isResumeCompleted(workingResume);
    const looksWrappedUp =
      !isBackgroundClarification &&
      !shouldAttachSummaryOptions &&
      !sliderPrompt &&
      hasExistingSummary &&
      !/\?\s*$/.test(finalReply) &&
      /\b(all set|everything is saved|ready to preview|open preview|check.*preview|move to preview|switch to preview|head to preview|open form|preview view|form view)\b/i.test(
        finalReply
      );
    const isChatbotDone =
      !isBackgroundClarification &&
      !shouldAttachSummaryOptions &&
      !sliderPrompt &&
      ((hasDoneMarker && hasExistingSummary) ||
        looksWrappedUp ||
        (userJustChoseSummary && hasExistingSummary && isCvReady && !/\?\s*$/.test(finalReply)));
    const showPreviewButton =
      !isBackgroundClarification &&
      !shouldAttachSummaryOptions &&
      !sliderPrompt &&
      (isChatbotDone || (userJustChoseSummary && hasExistingSummary && isCvReady));

    const sliderContinueOptions = sliderPrompt
      ? [
          {
            id: `opt-slider-continue-${Date.now()}`,
            label: 'Continue',
            action: 'custom',
            value:
              sliderPrompt.type === 'languages'
                ? 'Done setting language levels, next question'
                : 'Done setting competency and technical skill levels, next question',
          },
        ]
      : undefined;

    return res.json({
      reply: finalReply,
      questionCode: finalQuestionCode,
      storedAnswer: isBackgroundClarification || isTroubleshootRecovery ? '' : trimmedPrompt,
      openForm: false,
      cvCompleted: Boolean(showPreviewButton),
      skipBackgroundProcess: Boolean(isBackgroundClarification || isTroubleshootRecovery),
      ...(recoveredResume ? { recoveredResume } : {}),
      ...(recoveryNotice ? { recoveryNotice } : {}),
      ...(syncedUnsyncedAnswers ? { syncedUnsyncedAnswers: true } : {}),
      ...(sliderPrompt ? { sliderPrompt } : {}),
      ...(summaryOptions && summaryOptions.length > 0 ? { summaryOptions } : {}),
      ...(sliderContinueOptions
        ? { options: sliderContinueOptions }
        : showPreviewButton
        ? {
            options: [
              {
                id: 'opt-open-preview-download',
                label: 'Preview & Download',
                action: 'open_preview',
                value: 'Open Preview',
              },
              {
                id: 'opt-open-review-form',
                label: 'Open Form',
                action: 'open_form',
                value: 'Open Form',
              },
            ],
          }
        : {}),
    });
  } catch (error: any) {
    const diag = extractErrorDiagnostics(error, 'server.ts (/api/gemini/chat)');
    if (isBillingDepletedError(error)) {
      return res.status(402).json({
        error:
          "Spana's Gemini API key has depleted prepayment credits (HTTP 402). Top up credits at https://ai.studio/projects or update your active API key in Settings > Secrets. Meanwhile, you can use the Form below to finish editing and saving your CV!",
        billingDepleted: true,
        billingUrl: 'https://ai.studio/projects',
        referToForm: true,
        errorCode: diag.errorCode,
        rawError: diag.rawError,
        errorLocation: diag.errorLocation,
        codeString: diag.codeString,
      });
    }
    if (isRateLimitError(error)) {
      console.info('[GeminiQuotaGuard] /api/gemini/chat rate-limited:', diag.rawError);
      return res.status(429).json({
        error:
          "I'm having some technical difficulties right now and can't continue chatting at the moment. Please use the Form to finish editing and saving your CV!",
        quotaExhausted: true,
        referToForm: true,
        errorCode: diag.errorCode,
        rawError: diag.rawError,
        errorLocation: diag.errorLocation,
        codeString: diag.codeString,
      });
    }
    const isTransient = isTransientAiFailure(error);
    console.error('Error in /api/gemini/chat:', diag.rawError);
    void reportAppErrorToEmail({
      source: '/api/gemini/chat',
      message: diag.rawError,
      errorCode: diag.errorCode,
      rawError: diag.rawError,
      errorLocation: diag.errorLocation,
      codeString: diag.codeString,
      stack: diag.stack,
      context: `prompt=${trimmedInput.slice(0, 200)}`,
    });
    return res.status(isTransient ? 503 : 502).json({
      error: formatFriendlyAiError(
        error,
        'Unable to reach the AI CV coach right now. Please try again in a moment.'
      ),
      errorCode: diag.errorCode,
      rawError: diag.rawError,
      errorLocation: diag.errorLocation,
      codeString: diag.codeString,
    });
  }
});

/**
 * Deferred / Background Answer Processor Endpoint (Supports fast + deep high-accuracy processing for hard parts)
 */
app.post('/api/gemini/chat/process', async (req, res) => {
  const { exchanges, currentResume, pendingClarifications, mode, codedAnswers } = req.body;

  if (!Array.isArray(exchanges) || exchanges.length === 0) {
    return res.status(400).json({ error: 'At least one stored user exchange is required to process.' });
  }

  let ai: GoogleGenAI;
  try {
    ai = requireSharedGeminiClient();
  } catch (err: any) {
    return res.status(503).json({
      error: err?.message || 'Gemini AI service is not configured on the server.',
    });
  }

  try {
    const result = await runCvExtractionAndAudit({
      ai,
      exchanges,
      currentResume,
      pendingClarifications,
      mode: mode === 'deep' ? 'deep' : mode === 'fast' ? 'fast' : undefined,
      codedAnswers: Array.isArray(codedAnswers)
        ? codedAnswers
        : Array.isArray(currentResume?.codedAnswers)
        ? currentResume.codedAnswers
        : [],
    });

    return res.json({
      updatedResume: result.updatedResume,
      diffNotice: result.diffNotice,
      diffActions: result.diffActions,
      targetJobUpdate: result.targetJobUpdate,
      processedCount: exchanges.length,
      clarifications: result.clarifications,
      resolvedClarificationIds: result.resolvedClarificationIds,
      removedEducationIds: result.removedEducationIds,
      modeUsed: result.modeUsed,
      integrityReport: auditResumeFieldIntegrity(result.updatedResume),
    });
  } catch (error: any) {
    const diag = extractErrorDiagnostics(error, 'server.ts (/api/gemini/chat/process)');
    if (isBillingDepletedError(error)) {
      return res.status(402).json({
        error:
          "Spana's Gemini API key has depleted prepayment credits (HTTP 402). Your answers remain saved — top up credits at https://ai.studio/projects or update Settings > Secrets, or use the Form to finish editing your CV.",
        billingDepleted: true,
        billingUrl: 'https://ai.studio/projects',
        referToForm: true,
        errorCode: diag.errorCode,
        rawError: diag.rawError,
        errorLocation: diag.errorLocation,
        codeString: diag.codeString,
      });
    }
    if (isRateLimitError(error)) {
      console.info('[GeminiQuotaGuard] /api/gemini/chat/process rate-limited:', diag.rawError);
      return res.status(429).json({
        error:
          "Spana is having some technical difficulties saving right now. Your answers remain saved — please use the Form to finish editing your CV.",
        quotaExhausted: true,
        referToForm: true,
        errorCode: diag.errorCode,
        rawError: diag.rawError,
        errorLocation: diag.errorLocation,
        codeString: diag.codeString,
      });
    }
    const isTransient = isTransientAiFailure(error);
    console.error('Error in /api/gemini/chat/process:', diag.rawError);
    void reportAppErrorToEmail({
      source: '/api/gemini/chat/process',
      message: diag.rawError,
      errorCode: diag.errorCode,
      rawError: diag.rawError,
      errorLocation: diag.errorLocation,
      codeString: diag.codeString,
      stack: diag.stack,
      context: `exchanges=${Array.isArray(exchanges) ? exchanges.length : 0}`,
    });
    return res.status(isTransient ? 503 : 502).json({
      error: 'Unable to process saved answers right now. They remain stored so you can sync them anytime.',
      errorCode: diag.errorCode,
      rawError: diag.rawError,
      errorLocation: diag.errorLocation,
      codeString: diag.codeString,
    });
  }
});

/**
 * Whole-CV deterministic field integrity & oversized-text checker
 */
app.post('/api/cv/integrity-check', (req, res) => {
  const resumePayload = req.body?.resume ?? req.body;
  if (!resumePayload || typeof resumePayload !== 'object') {
    return res.status(400).json({ error: 'Resume payload is required.' });
  }
  return res.json(auditResumeFieldIntegrity(resumePayload));
});

/**
 * Spana Voice Output (Text-to-Speech via gemini-3.8-flash-lite-tts with
 * secondary persona fallback to gemini-3.8-flash-tts).
 * Includes bounded in-memory WAV caching, in-flight deduplication, and
 * per-model quota cooldown tracking so repeated phrases (like greetings) do
 * not burn free-tier daily quota and 429s fail fast without error-log spam.
 */
const TTS_MODELS = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'] as const;
const TTS_AUDIO_CACHE_MAX = 120;
const ttsAudioCache = new Map<string, string>();
const ttsInflightCache = new Map<string, Promise<string>>();

function setCachedTtsAudio(key: string, audioBase64: string): void {
  if (ttsAudioCache.has(key)) {
    ttsAudioCache.delete(key);
  } else if (ttsAudioCache.size >= TTS_AUDIO_CACHE_MAX) {
    const oldestKey = ttsAudioCache.keys().next().value;
    if (oldestKey !== undefined) {
      ttsAudioCache.delete(oldestKey);
    }
  }
  ttsAudioCache.set(key, audioBase64);
}

app.post('/api/gemini/tts', async (req, res) => {
  const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  const cleanText = rawText
    .replace(/[*_`#•]/g, '')
    .replace(/\s+/g, ' ')
    .slice(0, 800)
    .trim();

  if (!cleanText) {
    return res.status(400).json({ error: 'Text is required for voice synthesis.' });
  }

  // Serve repeated phrases (e.g. opening greeting) from server cache with zero quota burn
  const cachedAudio = ttsAudioCache.get(cleanText);
  if (cachedAudio) {
    return res.json({
      audioBase64: cachedAudio,
      mimeType: 'audio/wav',
      cached: true,
    });
  }

  const freeTtsAi = getTtsAiClient('free');
  const paidTtsAi = getTtsAiClient('paid');
  const primaryTtsAi = freeTtsAi || paidTtsAi;
  if (!primaryTtsAi) {
    return res.status(503).json({
      error: 'Gemini AI service is not configured on the server.',
    });
  }

  try {
    let inflight = ttsInflightCache.get(cleanText);
    if (!inflight) {
      inflight = (async () => {
        const result = await generateContentWithQuotaGuard({
          ai: primaryTtsAi,
          models: [...TTS_MODELS],
          isBackground: false,
          quotaBucketSuffix: 'tts',
          paidAi: freeTtsAi ? paidTtsAi : null,
          paidModels: [...TTS_MODELS],
          timeoutMs: 18_000,
          buildRequest: () => ({
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: cleanText,
                    speechMetadata: {
                      style: 'Warm, upbeat, friendly, lightly witty South African coach',
                    } as any,
                  } as any,
                ],
              },
            ],
            config: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: 'Kore' },
                },
              },
            },
          }),
        });

        if (!result.response) {
          if (result.billingDepleted) {
            const err: any = new Error(
              result.lastError ||
                'HTTP 402: Gemini API prepayment credits are depleted for voice synthesis.'
            );
            err.status = 402;
            err.billingDepleted = true;
            throw err;
          }
          if (result.rateLimited) {
            const err: any = new Error(result.lastError || 'Voice synthesis quota reached.');
            err.status = 429;
            throw err;
          }
          throw new Error(result.lastError || 'Voice synthesis models unavailable.');
        }

        const audioPart = result.response.candidates?.[0]?.content?.parts?.find((p: any) => p?.inlineData?.data);
        let base64Audio = audioPart?.inlineData?.data;
        if (!base64Audio) {
          throw new Error('Voice synthesis returned no audio data.');
        }
        // Ensure a valid RIFF/WAV header if upstream ever emits headerless L16/PCM audio
        const rawBytes = Buffer.from(base64Audio, 'base64');
        const partMime = String(audioPart?.inlineData?.mimeType || '').toLowerCase();
        if (rawBytes.length > 0 && rawBytes.subarray(0, 4).toString('ascii') !== 'RIFF' && (partMime.includes('l16') || partMime.includes('pcm'))) {
          const rateMatch = partMime.match(/rate=(\d+)/);
          const sampleRate = rateMatch ? Number(rateMatch[1]) || 24000 : 24000;
          const wavHeader = Buffer.alloc(44);
          wavHeader.write('RIFF', 0);
          wavHeader.writeUInt32LE(36 + rawBytes.length, 4);
          wavHeader.write('WAVE', 8);
          wavHeader.write('fmt ', 12);
          wavHeader.writeUInt32LE(16, 16);
          wavHeader.writeUInt16LE(1, 20);
          wavHeader.writeUInt16LE(1, 22);
          wavHeader.writeUInt32LE(sampleRate, 24);
          wavHeader.writeUInt32LE(sampleRate * 2, 28);
          wavHeader.writeUInt16LE(2, 32);
          wavHeader.writeUInt16LE(16, 34);
          wavHeader.write('data', 36);
          wavHeader.writeUInt32LE(rawBytes.length, 40);
          base64Audio = Buffer.concat([wavHeader, rawBytes]).toString('base64');
        }
        setCachedTtsAudio(cleanText, base64Audio);
        return base64Audio;
      })();

      ttsInflightCache.set(cleanText, inflight);
    }

    const base64Audio = await inflight;
    return res.json({
      audioBase64: base64Audio,
      mimeType: 'audio/wav',
    });
  } catch (error: any) {
    const diag = extractErrorDiagnostics(error, 'server.ts (/api/gemini/tts)');
    if (isBillingDepletedError(error)) {
      return res.status(402).json({
        error: 'Gemini API prepayment credits are depleted for voice synthesis.',
        billingDepleted: true,
        retryAfterSeconds: 300,
        errorCode: diag.errorCode,
        rawError: diag.rawError,
        errorLocation: diag.errorLocation,
        codeString: diag.codeString,
      });
    }
    if (isRateLimitError(error)) {
      const status = getGeminiQuotaTierStatus();
      const ttsCooldowns = status.coolingDownBuckets
        .filter((b) => b.quotaKey.includes('tts'))
        .map((b) => Math.ceil((new Date(b.resetsAtIso).getTime() - Date.now()) / 1000))
        .filter((s) => s > 0);
      const retryAfterSeconds = ttsCooldowns.length > 0 ? Math.max(15, Math.min(...ttsCooldowns)) : 60;
      return res.status(429).json({
        error: 'Voice synthesis quota reached.',
        quotaExhausted: true,
        retryAfterSeconds,
        errorCode: diag.errorCode,
        rawError: diag.rawError,
        errorLocation: diag.errorLocation,
        codeString: diag.codeString,
      });
    }

    console.error('Error in /api/gemini/tts:', diag.rawError);
    void reportAppErrorToEmail({
      source: '/api/gemini/tts',
      message: diag.rawError,
      errorCode: diag.errorCode,
      rawError: diag.rawError,
      errorLocation: diag.errorLocation,
      codeString: diag.codeString,
      stack: diag.stack,
    });
    return res.status(502).json({
      error: 'Unable to generate voice audio right now.',
      errorCode: diag.errorCode,
      rawError: diag.rawError,
      errorLocation: diag.errorLocation,
      codeString: diag.codeString,
    });
  } finally {
    ttsInflightCache.delete(cleanText);
  }
});

/**
 * Spana Voice Input Transcription (gemini-3.5-transcribe)
 */
app.post('/api/gemini/transcribe', async (req, res) => {
  const audioBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64.trim() : '';
  const rawMime = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim() : 'audio/webm';
  const cleanMime = rawMime.split(';')[0].trim() || 'audio/webm';

  if (!audioBase64) {
    return res.status(400).json({ error: 'Recorded audio is required for transcription.' });
  }

  let ai: GoogleGenAI;
  try {
    ai = requireSharedGeminiClient();
  } catch (err: any) {
    return res.status(503).json({
      error: err?.message || 'Gemini AI service is not configured on the server.',
    });
  }

  try {
    const response = await generateChatWithRetry(ai, {
      model: 'gemini-3.5-transcribe',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: cleanMime,
              data: audioBase64,
            },
          },
          {
            text: 'Transcribe the spoken audio accurately into plain text. Return only the spoken words with natural punctuation, and return an empty string if there is no clear speech.',
          },
        ],
      },
    });

    const transcript = (response.text || '').trim();
    return res.json({ transcript });
  } catch (error: any) {
    const diag = extractErrorDiagnostics(error, 'server.ts (/api/gemini/transcribe)');
    if (isBillingDepletedError(error)) {
      return res.status(402).json({
        error:
          "Spana's Gemini API key has depleted prepayment credits (HTTP 402). Please type your reply or use the Form to finish editing.",
        billingDepleted: true,
        referToForm: true,
        errorCode: diag.errorCode,
        rawError: diag.rawError,
        errorLocation: diag.errorLocation,
        codeString: diag.codeString,
      });
    }
    if (isRateLimitError(error)) {
      console.warn('[GeminiQuotaGuard] /api/gemini/transcribe rate-limited:', diag.rawError);
      return res.status(429).json({
        error:
          "Spana is having some technical difficulties with voice right now. Please type your reply or use the Form to finish editing.",
        quotaExhausted: true,
        referToForm: true,
        errorCode: diag.errorCode,
        rawError: diag.rawError,
        errorLocation: diag.errorLocation,
        codeString: diag.codeString,
      });
    }
    console.error('Error in /api/gemini/transcribe:', diag.rawError);
    void reportAppErrorToEmail({
      source: '/api/gemini/transcribe',
      message: diag.rawError,
      errorCode: diag.errorCode,
      rawError: diag.rawError,
      errorLocation: diag.errorLocation,
      codeString: diag.codeString,
      stack: diag.stack,
    });
    return res.status(502).json({
      error: 'Unable to transcribe audio right now. Please try again.',
      errorCode: diag.errorCode,
      rawError: diag.rawError,
      errorLocation: diag.errorLocation,
      codeString: diag.codeString,
    });
  }
});

/**
 * Shared helper: Generates 3 tone-named editable summary options from CV data
 */
async function generateTailoredSummaryOptions(params: {
  currentSummary?: string;
  targetJob?: any;
  experience?: any[];
  education?: any[];
  skills?: any;
  personalInfo?: any;
  languages?: any[];
  characterReferences?: any[];
  resume?: any;
}) {
  const {
    currentSummary,
    targetJob,
    experience,
    education,
    skills,
    personalInfo,
    languages,
    characterReferences,
    resume,
  } = params || {};

  const effectivePersonalInfo = personalInfo || resume?.personalInfo || {};
  const effectiveSkills = skills || resume?.skills || { technical: [], tools: [], soft: [] };

  const mergedSkills = Array.from(
    new Set([
      ...(Array.isArray(resume?.aptitudes) ? resume.aptitudes : []),
      ...(effectiveSkills.soft || []),
    ])
  ).slice(0, 10);
  const combinedSkills = mergedSkills.join(', ');

  const buildFallbackOptions = (): Array<{ toneName: string; text: string }> => {
    const cleanStrengths = mergedSkills
      .map((s) => String(s || '').trim())
      .filter((s) => s.length >= 2 && s.length <= 40)
      .slice(0, 3);
    const strengthPhrase =
      cleanStrengths.length > 0
        ? cleanStrengths.map((s) => s.toLowerCase()).join(', ')
        : 'dependability, integrity, and thoughtful problem-solving';

    return [
      {
        toneName: 'Confident & Grounded',
        text: `A dependable, calm under pressure, and solutions-minded individual known for ${strengthPhrase}. Takes genuine pride in doing honest work well, staying accountable, and keeping high standards even when things get busy. Motivated by purposeful challenges and ready to bring steady energy and care to a team that values commitment.`,
      },
      {
        toneName: 'Warm & Collaborative',
        text: `An approachable, people-first team player whose natural strengths lie in ${strengthPhrase}. Listens attentively, treats colleagues and clients with respect, and steps in willingly wherever an extra pair of hands can make the day run smoother. Driven by the satisfaction of helping others succeed and building an encouraging workplace spirit.`,
      },
      {
        toneName: 'Driven & Growth-Minded',
        text: `A curious, resilient, and self-motivated person who leads with ${strengthPhrase}. Welcomes feedback as fuel to improve, adapts quickly to unfamiliar situations, and follows through on every promise made. Excited to grow alongside hardworking people and contribute lasting value every single day.`,
      },
    ];
  };

  const prompt = `Write 3 distinct, concise 2-3 sentence Career Summary options about the candidate's personal strengths, the type of person they are, and what motivates them.
Background cues to inspire character & tone ONLY (do NOT copy as a CV list):
- Personal strengths & work ethic traits: ${combinedSkills || 'Adaptability, dependability, integrity, teamwork, and care'}
- Existing Draft (if any): "${currentSummary || ''}"

STRICT RULES:
1. DO NOT MENTION ANY CV INFORMATION OR RESUME FACTS:
   - NEVER mention qualifications, degrees, diplomas, certificates, matric/grades, NQF levels, schools, colleges, or universities.
   - NEVER mention job titles, employer/company names, industries, dates, or years of experience.
   - NEVER mention workplace tools, software, machinery, equipment, driver's licences, statutory registrations, languages, or references.
2. CRITICAL PRIVACY RULE: NEVER include personal identifying information (names, surnames, cities, suburbs, street addresses, provinces, countries/locations, phone numbers, email addresses, ID numbers, or marital status).
3. FOCUS PURELY ON WHO THEY ARE: Describe their core strengths, character, values, work ethic, how they show up for others, and a motivating, forward-looking statement that makes an employer want to meet them.
4. Keep each option warm, natural, authentic (not robotic or buzzword-heavy), 2-3 sentences, in South African English.
5. Return 3 genuinely different tones with a short 2-4 word "toneName" for each.`;

  const response = await generateChatWithRetry(
    requireSharedGeminiClient(),
    {
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            namedOptions: {
              type: Type.ARRAY,
              description: 'Exactly 3 distinct 2-3 sentence summary drafts, each named by how it sounds.',
              items: {
                type: Type.OBJECT,
                properties: {
                  toneName: { type: Type.STRING, description: 'Short 2-4 word label describing how this option sounds.' },
                  text: { type: Type.STRING, description: 'Concise 2-3 sentence CV summary draft without names or locations.' }
                },
                required: ['toneName', 'text']
              }
            },
            keySellingPoints: { type: Type.ARRAY, items: { type: Type.STRING } }
          },
          required: ['namedOptions']
        }
      }
    },
    { fallbackModels: ['gemini-3.5-flash-lite'], timeoutMs: 7_500 }
  );
  const parsed = safeParseJsonObject(response.text || '{}');
  const rawNamed = Array.isArray(parsed.namedOptions)
    ? parsed.namedOptions
        .map((item: any) => ({
          toneName: String(item?.toneName || '').trim(),
          text: stripPersonalInfoFromSummary(String(item?.text || '').trim(), effectivePersonalInfo),
        }))
        .filter((item: { toneName: string; text: string }) => Boolean(item.text))
    : [];

  if (rawNamed.length === 0) {
    throw new Error('AI returned no career summary drafts. Please try again.');
  }

  const fallback = buildFallbackOptions().map((o) => ({
    ...o,
    text: stripPersonalInfoFromSummary(o.text, effectivePersonalInfo),
  }));
  const finalNamedOptions = [0, 1, 2].map((idx) => ({
    toneName: rawNamed[idx]?.toneName || fallback[idx].toneName,
    text: rawNamed[idx]?.text || fallback[idx].text,
  }));
  const finalOptions = finalNamedOptions.map((o) => o.text);

  return {
    namedOptions: finalNamedOptions,
    options: finalOptions,
    tailoredSummary: finalOptions[0],
    variations: finalOptions.slice(1),
    keySellingPoints: Array.isArray(parsed.keySellingPoints) ? parsed.keySellingPoints : [],
  };
}

/**
 * Tailor Professional Summary — analyzes CV steps and returns 3 tone-named editable summary options
 */
app.post('/api/gemini/tailor-summary', async (req, res) => {
  try {
    const result = await generateTailoredSummaryOptions(req.body || {});
    return res.json(result);
  } catch (error: any) {
    if (isBillingDepletedError(error)) {
      return res.status(402).json({
        error:
          "Spana's Gemini API key has depleted prepayment credits (HTTP 402). Top up credits at https://ai.studio/projects or update your active API key in Settings > Secrets. Meanwhile, you can write your own summary using Option B.",
        billingDepleted: true,
        billingUrl: 'https://ai.studio/projects',
      });
    }
    if (isRateLimitError(error)) {
      return res.status(429).json({
        error:
          'AI summary drafting is temporarily rate-limited. Please wait a moment or write your own summary using Option B.',
        quotaExhausted: true,
      });
    }
    const isTransient = isTransientAiFailure(error);
    return res.status(isTransient ? 503 : 502).json({
      error: formatFriendlyAiError(
        error,
        'Could not generate AI summary drafts right now. Please try again or write your own summary using Option B.'
      ),
    });
  }
});

/**
 * Suggest Related Skills (Strengths, Aptitudes, or Training) as user types or from experience/target roles
 */
app.post('/api/gemini/suggest-skills', async (req, res) => {
  const {
    query = '',
    category = 'strengths',
    existingSkills = [],
    resume,
    targetJob,
    suggestFromExperience = false,
  } = req.body || {};
  const cleanQuery = String(query).trim();
  const hasContextForExpSuggest =
    Boolean(suggestFromExperience) &&
    Boolean(
      resume?.personalInfo?.title ||
        targetJob?.title ||
        (Array.isArray(resume?.experience) && resume.experience.length > 0) ||
        (Array.isArray(resume?.education) && resume.education.length > 0)
    );

  if (cleanQuery.length < 2 && !hasContextForExpSuggest) {
    return res.json({ suggestions: [] });
  }

  const existingSet = new Set(
    (Array.isArray(existingSkills) ? existingSkills : []).map((s: any) => String(s).toLowerCase().trim())
  );

  const LOCAL_BANK: Record<'strengths' | 'aptitudes' | 'training', string[]> = {
    strengths: [
      'Customer Service', 'Cash Handling', 'Bookkeeping', 'Financial Reporting', 'Inventory Control',
      'Project Management', 'Sales & Upselling', 'Data Entry', 'Administrative Support', 'Office Administration',
      'Supply Chain Coordination', 'Fleet Management', 'Payroll Processing', 'Bank Reconciliation',
      'Client Onboarding', 'Quality Assurance', 'Stocktaking', 'Switchboard Operation', 'Credit Control',
      'Reception & Front Desk', 'Electrical Maintenance', 'Mechanical Troubleshooting', 'Patient Care',
      'Merchandising', 'Report Writing', 'Scheduling & Dispatch', 'Compliance Auditing', 'Tender Preparation',
    ],
    aptitudes: [
      'Attention to Detail', 'Fast Learner', 'Time Management', 'Team Collaboration', 'Problem Solving',
      'Clear Communication', 'Dependability', 'Adaptability', 'Conflict Resolution', 'Work Ethic',
      'Self-Motivated', 'Multitasking', 'Analytical Thinking', 'Active Listening', 'Leadership',
      'Patience Under Pressure', 'Accountability', 'Critical Thinking', 'Initiative', 'Empathy',
      'Accuracy & Thoroughness', 'Decision Making', 'Customer Empathy', 'Deadline Driven',
    ],
    training: [
      'Microsoft Excel', 'Microsoft Word', 'Microsoft Outlook', 'Microsoft PowerPoint', 'Sage Pastel',
      'SAP ERP', 'Google Workspace', 'Point of Sale (POS)', 'QuickBooks', 'Power BI',
      'First Aid Level 1', 'Fire Fighting Training', 'OHSA Safety Training', 'Forklift Operation',
      'SAMTRAC Safety', 'Customer Care Workshop', 'Digital Literacy Certificate', 'Cybersecurity Awareness',
      'Food Safety & Hygiene', 'Supervisory Management Course', 'Xero Accounting', 'Canva Design',
    ],
  };

  const catKey: 'strengths' | 'aptitudes' | 'training' | 'skills' =
    category === 'aptitudes' || category === 'training' || category === 'skills' ? category : 'strengths';

  const localFilter = (): string[] => {
    const qLower = cleanQuery.toLowerCase();
    const tokens = qLower.split(/\s+/).filter((t) => t.length >= 2);
    const rawPool =
      catKey === 'skills'
        ? [...LOCAL_BANK.strengths, ...LOCAL_BANK.aptitudes]
        : LOCAL_BANK[catKey];
    const pool = rawPool.filter((item) => !existingSet.has(item.toLowerCase()));

    const exactOrSub =
      tokens.length > 0
        ? pool.filter((item) => {
            const il = item.toLowerCase();
            return il.includes(qLower) || tokens.some((t) => il.includes(t));
          })
        : [];

    if (exactOrSub.length >= 4) return exactOrSub.slice(0, 6);
    const titleWords = String(
      [resume?.personalInfo?.title, targetJob?.title].filter(Boolean).join(' ')
    ).toLowerCase();
    const roleMatched = pool.filter(
      (item) =>
        !exactOrSub.includes(item) &&
        titleWords.split(/\s+/).some((w: string) => w.length > 3 && item.toLowerCase().includes(w))
    );
    return [...exactOrSub, ...roleMatched, ...pool.filter((i) => !exactOrSub.includes(i) && !roleMatched.includes(i))].slice(0, 6);
  };

  try {
    const expSummary = Array.isArray(resume?.experience)
      ? resume.experience
          .slice(0, 3)
          .map((e: any) => `${e.role || ''} at ${e.company || ''}: ${(e.highlights || []).slice(0, 2).join('; ')}`)
          .join(' | ')
      : '';
    const roleContext = [
      resume?.personalInfo?.title,
      targetJob?.title,
    ]
      .filter(Boolean)
      .join(', ');

    const prompt = suggestFromExperience && cleanQuery.length < 2
      ? `Suggest 6 high-impact "${catKey}" skills for a South African CV based directly on the candidate's experience and role title.
Section meaning:
- skills: essential core job skills, practical abilities, and strong work habits
- strengths: core job skills and technical/practical abilities
- aptitudes: personal work traits, habits, and soft strengths
- training: workplace software, tools, courses, and practical training
Candidate role / target titles: "${roleContext || 'General South African job seeker'}"
Recent work experience: "${expSummary || 'Entry / transitioning candidate'}"
Already added (exclude these): ${Array.from(existingSet).join(', ') || 'None'}

Return 6 concise, realistic skill phrases (2-4 words max each) employers actively filter for in South Africa.`
      : `The candidate is typing "${cleanQuery}" in the "${catKey}" section of a South African CV.
Section meaning:
- skills: essential core job skills, practical abilities, and strong work habits
- strengths: core job skills and technical/practical abilities
- aptitudes: personal work traits, habits, and soft strengths
- training: workplace software, tools, courses, and practical training
Candidate role context: "${roleContext || 'General South African job seeker'}"
Experience context: "${expSummary || 'N/A'}"
Already added (exclude these): ${Array.from(existingSet).join(', ') || 'None'}

Suggest 6 concise, closely related ${catKey} items (2-4 words max each) matching "${cleanQuery}" that the user can tap to add.`;

    const response = await generateChatWithRetry(
      requireSharedGeminiClient(),
      {
        model: 'gemini-3.5-flash-lite',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              suggestions: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '5 to 6 concise related skill suggestions.'
              }
            },
            required: ['suggestions']
          }
        }
      },
      { fallbackModels: ['gemini-4-hydrogen'], timeoutMs: 4_500 }
    );
    const parsed = safeParseJsonObject(response.text || '{}');
    const aiList: string[] = Array.isArray(parsed.suggestions)
      ? parsed.suggestions
          .map((s: any) => String(s).trim())
          .filter((s: string) => s.length > 1 && !existingSet.has(s.toLowerCase()))
      : [];

    if (aiList.length > 0) {
      return res.json({ suggestions: aiList.slice(0, 6) });
    }
    return res.json({ suggestions: localFilter() });
  } catch {
    return res.json({ suggestions: localFilter() });
  }
});

/**
 * Improve an existing professional CV summary without fabricating facts or leaking PII
 */
app.post('/api/gemini/improve-summary', async (req, res) => {
  try {
    const { currentSummary = '', resume, targetJob } = req.body || {};
    const draft = String(currentSummary || '').trim();
    if (!draft) {
      return res.status(400).json({ error: 'Please write or select a summary before polishing it.' });
    }

    const strengthsSample = Array.from(
      new Set([
        ...(Array.isArray(resume?.aptitudes) ? resume.aptitudes : []),
        ...(Array.isArray(resume?.skills?.soft) ? resume.skills.soft : []),
      ])
    )
      .slice(0, 10)
      .join(', ');

    const prompt = `Polish and strengthen this Career Summary so it speaks warmly and compellingly about the candidate's personal strengths, the type of person they are, and what motivates them in 2-3 sentences.
STRICT RULES:
- DO NOT mention CV facts or credentials: remove or avoid specific degrees, schools/universities, company names, dates, years of experience, software/tool names, driver's licences, certifications, registrations, or languages.
- Focus on character, work ethic, personal strengths, attitude, and motivation to contribute.
- Do NOT include personal name, ID number, phone, email, marital status, or street address.
- Preserve natural South African English spelling and tone.

Personal strengths & traits context: ${strengthsSample || 'Dependability, teamwork, integrity, adaptability'}
Current summary draft:
"${draft}"`;

    const response = await generateChatWithRetry(
      requireSharedGeminiClient(),
      {
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              improvedSummary: {
                type: Type.STRING,
                description: 'Polished 2-3 sentence professional CV summary.',
              },
            },
            required: ['improvedSummary'],
          },
        },
      },
      { fallbackModels: ['gemini-3.5-flash-lite'], timeoutMs: 12_000 }
    );

    const parsed = safeParseJsonObject(response.text || '{}');
    const cleaned = stripPersonalInfoFromSummary(
      String(parsed.improvedSummary || '').trim(),
      resume?.personalInfo
    );
    if (!cleaned) {
      return res.status(502).json({ error: 'AI returned an empty summary. Please try again.' });
    }
    return res.json({ improvedSummary: cleaned });
  } catch (err: any) {
    const status = isRateLimitError(err) ? 429 : isTransientAiFailure(err) ? 503 : 502;
    return res.status(status).json({ error: formatFriendlyAiError(err, 'Could not polish summary right now.') });
  }
});

/**
 * Rewrite work experience bullet points as action-impact achievement bullets
 */
app.post('/api/gemini/rewrite-bullets', async (req, res) => {
  try {
    const { role = '', company = '', highlights = [], summaryHint = '' } = req.body || {};
    const cleanHighlights = (Array.isArray(highlights) ? highlights : [])
      .map((h: unknown) => String(h || '').trim())
      .filter(Boolean);

    if (!role && cleanHighlights.length === 0 && !String(summaryHint || '').trim()) {
      return res.status(400).json({ error: 'Add a job title or at least one duty/bullet before rewriting.' });
    }

    const prompt = `Rewrite these South African CV work experience notes into concise, strong action-oriented achievement bullets (max 4 bullets, 12-22 words each).
STRICT RULES:
- Start each bullet with a strong past/present action verb (e.g., Managed, Streamlined, Delivered, Reconciled, Built, Reduced).
- NEVER fabricate specific percentages, revenue numbers, or tools that aren't implied in the input; where metrics aren't provided, sharpen clarity, ownership, and impact faithfully.
- Keep South African workplace clarity.

Role: ${String(role || 'Team Member')}
Company: ${String(company || 'Employer')}
Existing bullets / notes:
${cleanHighlights.length > 0 ? cleanHighlights.map((h: string) => `- ${h}`).join('\n') : String(summaryHint || role)}`;

    const response = await generateChatWithRetry(
      requireSharedGeminiClient(),
      {
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              bullets: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '2 to 4 crisp action-oriented achievement bullets.',
              },
            },
            required: ['bullets'],
          },
        },
      },
      { fallbackModels: ['gemini-3.5-flash-lite'], timeoutMs: 12_000 }
    );

    const parsed = safeParseJsonObject(response.text || '{}');
    const bullets: string[] = Array.isArray(parsed.bullets)
      ? parsed.bullets.map((b: any) => String(b || '').replace(/^[-•*\s]+/, '').trim()).filter(Boolean).slice(0, 5)
      : [];
    if (bullets.length === 0) {
      return res.status(502).json({ error: 'AI could not generate rewritten bullets. Please try again.' });
    }
    return res.json({ bullets });
  } catch (err: any) {
    const status = isRateLimitError(err) ? 429 : isTransientAiFailure(err) ? 503 : 502;
    return res.status(status).json({ error: formatFriendlyAiError(err, 'Could not rewrite bullets right now.') });
  }
});

/**
 * Auto-extract structured job requirements (Required vs Nice-to-Have skills, experience, education, location) from pasted job description
 */
app.post('/api/jobs/extract-requirements', async (req, res) => {
  try {
    const { jobDescription = '', title = '' } = req.body || {};
    const rawJd = String(jobDescription || '').trim();
    if (rawJd.length < 30) {
      return res.status(400).json({ error: 'Paste at least a short job description (30+ characters) to extract requirements.' });
    }

    const prompt = `Extract structured South African job posting fields from this job description.
Separate strictly between mandatory/required skills and nice-to-have/advantageous skills.
Job Title hint: "${String(title || '').trim() || 'Infer from description'}"

Job Description:
"""
${rawJd.slice(0, 6000)}
"""`;

    const response = await generateChatWithRetry(
      requireSharedGeminiClient(),
      {
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              requiredSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
              niceToHaveSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
              experienceRequired: { type: Type.STRING },
              educationRequired: { type: Type.STRING },
              workType: { type: Type.STRING, enum: ['On-site', 'Hybrid', 'Remote'] },
              city: { type: Type.STRING },
              province: { type: Type.STRING },
              industry: { type: Type.STRING },
              description: { type: Type.STRING },
              responsibilities: { type: Type.ARRAY, items: { type: Type.STRING } },
              requirements: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['title', 'requiredSkills', 'niceToHaveSkills', 'experienceRequired', 'educationRequired', 'description', 'responsibilities', 'requirements'],
          },
        },
      },
      { fallbackModels: ['gemini-3.5-flash-lite'], timeoutMs: 12_000 }
    );

    const parsed = safeParseJsonObject(response.text || '{}');
    const cleanArr = (arr: unknown, max: number) =>
      Array.isArray(arr) ? arr.map((x) => String(x || '').trim()).filter(Boolean).slice(0, max) : [];

    return res.json({
      title: String(parsed.title || title || '').trim(),
      requiredSkills: cleanArr(parsed.requiredSkills, 12),
      niceToHaveSkills: cleanArr(parsed.niceToHaveSkills, 10),
      experienceRequired: String(parsed.experienceRequired || '1-3 years').trim(),
      educationRequired: String(parsed.educationRequired || 'Matric / Relevant Qualification').trim(),
      workType:
        parsed.workType === 'Remote' || parsed.workType === 'Hybrid' || parsed.workType === 'On-site'
          ? parsed.workType
          : 'On-site',
      city: String(parsed.city || '').trim(),
      province: String(parsed.province || '').trim(),
      industry: String(parsed.industry || '').trim(),
      description: String(parsed.description || rawJd.slice(0, 400)).trim(),
      responsibilities: cleanArr(parsed.responsibilities, 8),
      requirements: cleanArr(parsed.requirements, 8),
    });
  } catch (err: any) {
    const status = isRateLimitError(err) ? 429 : isTransientAiFailure(err) ? 503 : 502;
    return res.status(status).json({ error: formatFriendlyAiError(err, 'Could not extract job requirements right now.') });
  }
});

const CANDIDATE_DEDUCTION_CACHE_TTL_MS = 10 * 60_000;
const candidateDeductionCache = new Map<string, { expiresAt: number; payload: any }>();
const candidateDeductionInFlight = new Map<string, Promise<any>>();

/**
 * Deduce SAQA/NQF Qualification Level, Academic Specialization (if any), and Experience Level from a candidate CV
 */
const handleDeduceCandidateProfile = async (req: express.Request, res: express.Response) => {
  const { resume } = req.body || {};
  if (!resume || typeof resume !== 'object') {
    return res.status(400).json({ error: 'Candidate resume object is required.' });
  }

  const fallback = deduceCandidateProfileFallback(resume);
  const extracted = extractCandidateMatchParameters(resume);

  const sanitizeEduForAi = (Array.isArray(resume?.education) ? resume.education : []).map((e: any) => {
    const isHighSchool = /high\s*school|secondary/i.test(String(e?.level || '')) && !/\b(degree|diploma|higher certificate|n[1-6]\b|ncv)\b/i.test(`${e?.qualificationLevel || ''} ${e?.degree || ''}`);
    return {
      institutionType: e?.level || '',
      institution: e?.institution || '',
      qualificationLevel: e?.qualificationLevel || '',
      degreeOrGrade: e?.degree || '',
      course: e?.course || '',
      stream: e?.stream || '',
      major: e?.major || '',
      highestLevelObtained: e?.highestLevelObtained || '',
      enrollmentStatus: e?.enrollmentStatus || '',
      graduationDate: e?.graduationDate || '',
      ...(isHighSchool
        ? { note: 'High school subjects omitted from specialization inference' }
        : {
            modules: [
              ...(Array.isArray(e?.subjects) ? e.subjects : []),
              ...(Array.isArray(e?.semesters) ? e.semesters.flatMap((s: any) => (Array.isArray(s?.modules) ? s.modules : [])) : []),
            ],
          }),
    };
  });

  const keyInput = {
    v: 'deduce-cand-v5',
    title: resume?.personalInfo?.title || '',
    location: resume?.personalInfo?.city || resume?.personalInfo?.location || '',
    drivingLicense: resume?.personalInfo?.drivingLicense || '',
    education: sanitizeEduForAi,
    experience: (resume?.experience || []).map((e: any) => ({
      role: e?.role,
      company: e?.company,
      startDate: e?.startDate,
      endDate: e?.endDate,
      isCurrent: e?.isCurrent,
      highlights: Array.isArray(e?.highlights) ? e.highlights.slice(0, 4) : [],
    })),
    skills: resume?.skills || {},
    languages: (resume?.languages || []).map((l: any) => l?.language).filter(Boolean),
    summary: String(resume?.summary || '').slice(0, 300),
    certs: [
      ...(resume?.certificationsTools || []),
      ...(resume?.certificationsWorkplace || []),
      ...(resume?.certificationsGeneral || []),
      ...(resume?.certifications || []),
    ],
  };
  const cacheKey = crypto.createHash('sha1').update(JSON.stringify(keyInput)).digest('hex');

  const cached = candidateDeductionCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return res.json(cached.payload);
  }

  const inFlight = candidateDeductionInFlight.get(cacheKey);
  if (inFlight) {
    const shared = await inFlight;
    return res.json(shared);
  }

  const workPromise = (async () => {
    try {
      const prompt = `You are a South African SAQA / NQF Qualifications and Labour Market Specialist.
Analyze this candidate's full CV profile (ALL education records, work experience timeline + job titles + highlights, technical skills, tools, certifications, and summary) to generate a structured Candidate Profile mirroring a South African vacancy Ideal Candidate benchmark:
1. qualificationLevel: Inspect ALL education records and select the TRUE HIGHEST South African NQF-aligned qualification level (e.g., "Higher Certificate (NQF 5)", "National Diploma / Diploma (NQF 6)", "Advanced Diploma / BTech (NQF 7)", "Bachelor's Degree (NQF 7)", "Honours / Postgraduate Diploma (NQF 8)", "Master's Degree (NQF 9)", "Doctorate / PhD (NQF 10)", "TVET N5–N6 / National Diploma (NQF 6)", "NCV Level 4 / N4 Certificate (NQF 4–5)", "Matric / Grade 12 (NSC · NQF 4)", "No Formal Education").
   - NEVER select Matric if the candidate also holds a completed Higher Certificate, Diploma, Advanced Diploma, or Degree.
   - COMPLETED QUALIFICATIONS ONLY: Only assign NQF levels (nqfLevel) and formalTier >= 1 to COMPLETED qualifications. If a qualification is currently enrolled, in progress, or incomplete, do NOT treat it as completed; exclude it from completed qualification tiers (if no completed qualification exists, set formalTier: 0 and nqfLevel: null).
2. nqfLevel: Integer 1–10 for the highest COMPLETED qualification (or null if No Formal Education / only incomplete qualifications).
3. formalTier: Integer 0–6 for the highest COMPLETED qualification ONLY (0=No Formal/Below Grade 10/Incomplete only, 1=Grade 10–11, 2=Matric/Grade 12/NCV1-3/N1-N3, 3=Higher Certificate NQF 5/NCV4/N4/Accredited Certificate, 4=National Diploma/Advanced Certificate/N5-N6/Red Seal, 5=Advanced Diploma/BTech/Bachelor's Degree NQF 7, 6=Honours/PGDip/Masters/PhD/CA(SA)).
4. specialization: Specific career/academic/trade specialization deduced by cross-referencing Post-School Education (qualificationLevel, course, stream, major, modules), Work Experience (job titles, companies, highlights), and Technical Skills.
   - STRICT RULE: Completely IGNORE High School subjects (such as Mathematics, Life Orientation, English, Physical Sciences from Grade 12) when deducing specialization. Set null ONLY if no post-school field AND no career/skill specialization can be deduced.
5. relatedSpecializations: Up to 4 closely related South African fields/disciplines (empty array if specialization is null).
6. fullJobTitle: Normalized South African OFO / market-standard occupational role title representing this candidate.
7. actualFunctionalRole: Concise functional specialty title matching their actual career track.
8. alternativePhrasings: Up to 5 equivalent South African job titles employers use for this candidate's background.
9. experienceLevel: Evaluate BOTH the position seniority levels the candidate actually occupied (Junior/Entry/Clerk/Assistant/Trainee vs Mid/Intermediate/Officer/Technician vs Senior/Manager/Lead/Specialist vs Executive/Director) AND calculated tenure (${extracted.workExperience.totalYears} years). Format clearly as "<years> years · <Seniority>-Level Experience".
10. deducedSkills: Up to 10 hard/technical workplace skills & software tools implied by their roles, education modules, and highlights. Do NOT include formal certificates/registrations here.
11. domainCompetencies: Up to 6 core functional duties / domain competencies evidenced in their CV.
12. deducedAptitudes: Up to 6 workplace behavioral aptitudes implied by their career track and achievements.
13. deducedStrengths: Up to 6 core functional strengths.
14. deducedCertifications: Up to 6 workplace certifications, trade tests, or driving/PrDP permits (strictly separate from deducedSkills).
15. professionalRegistrations: Any active SA statutory body registrations or licences held (e.g. SAICA, SAIPA, SANC, HPCSA, SAPC, PSIRA, ECSA, SACPCMP, LPC, SACE, Red Seal, PrDP), or empty array if none.
16. weighingRationale: 1 concise sentence explaining the primary qualification, functional competency, and experience weights characterizing this candidate profile.
17. deducedFromSummary: 1 crisp sentence summarizing their true highest qualification level, specialization (if any), and seniority x tenure experience level.
18. confidence: "high", "medium", or "low".

Candidate Data:
${JSON.stringify({
  title: resume?.personalInfo?.title,
  location: resume?.personalInfo?.city || resume?.personalInfo?.location || '',
  drivingLicense: resume?.personalInfo?.drivingLicense || '',
  languages: (resume?.languages || []).map((l: any) => l?.language).filter(Boolean),
  education: sanitizeEduForAi,
  calculatedExperienceYears: extracted.workExperience.totalYears,
  deterministicSeniorityEstimate: fallback.experienceLevel,
  experience: (resume?.experience || []).map((e: any) => ({
    role: e?.role,
    company: e?.company,
    startDate: e?.startDate,
    endDate: e?.endDate,
    isCurrent: e?.isCurrent,
    highlights: Array.isArray(e?.highlights) ? e.highlights.slice(0, 5) : [],
  })),
  skills: {
    technical: resume?.skills?.technical || [],
    tools: resume?.skills?.tools || [],
    aptitudes: Array.from(
      new Set([
        ...(Array.isArray(resume?.aptitudes) ? resume.aptitudes : []),
        ...(Array.isArray(resume?.skills?.soft) ? resume.skills.soft : []),
      ])
    ),
  },
  certifications: [
    ...(resume?.certificationsTools || []),
    ...(resume?.certificationsWorkplace || []),
    ...(resume?.certificationsGeneral || []),
    ...(resume?.certifications || []),
  ],
  summary: String(resume?.summary || '').slice(0, 400),
})}`;

      const { response, rateLimited } = await generateContentWithQuotaGuard({
        ai: requireSharedGeminiClient(),
        models: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
        isBackground: false,
        buildRequest: (model) => ({
          contents: prompt,
          config: {
            ...(model === 'gemini-4-hydrogen'
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : {}),
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                qualificationLevel: { type: Type.STRING },
                nqfLevel: { type: Type.INTEGER, nullable: true },
                formalTier: { type: Type.INTEGER },
                specialization: { type: Type.STRING, nullable: true },
                relatedSpecializations: { type: Type.ARRAY, items: { type: Type.STRING } },
                fullJobTitle: { type: Type.STRING },
                actualFunctionalRole: { type: Type.STRING },
                alternativePhrasings: { type: Type.ARRAY, items: { type: Type.STRING } },
                experienceLevel: { type: Type.STRING },
                deducedSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
                domainCompetencies: { type: Type.ARRAY, items: { type: Type.STRING } },
                deducedAptitudes: { type: Type.ARRAY, items: { type: Type.STRING } },
                deducedStrengths: { type: Type.ARRAY, items: { type: Type.STRING } },
                deducedCertifications: { type: Type.ARRAY, items: { type: Type.STRING } },
                professionalRegistrations: { type: Type.ARRAY, items: { type: Type.STRING } },
                weighingRationale: { type: Type.STRING },
                deducedFromSummary: { type: Type.STRING },
                confidence: { type: Type.STRING },
              },
              required: [
                'qualificationLevel',
                'formalTier',
                'experienceLevel',
                'deducedFromSummary',
                'confidence',
              ],
            },
          },
        }),
      });

      if (!response) {
        return { profile: fallback, source: 'fallback', rateLimited };
      }

      const parsed = JSON.parse(response.text || '{}');
      const aiTier = Math.max(0, Math.min(6, Math.round(Number(parsed.formalTier ?? fallback.formalTier) || 0)));
      const effectiveTier = Math.max(aiTier, fallback.formalTier);
      const rawAiQual = String(parsed.qualificationLevel || '').trim();
      const hasCombinedEnrolledSlop = /currently enrolled university\s*\/\s*postgraduate/i.test(rawAiQual);
      const aiDowngradedToMatric = fallback.formalTier >= 3 && /\b(matric|grade\s*12|high school)\b/i.test(rawAiQual);
      const useFallbackQual = fallback.formalTier > aiTier || hasCombinedEnrolledSlop || aiDowngradedToMatric;

      const cleanStrList = (raw: unknown, fb: string[] | undefined, max: number) =>
        Array.isArray(raw) && raw.length > 0
          ? raw.map((s: any) => String(s).trim()).filter(Boolean).slice(0, max)
          : fb || [];

      const rawAiSpec = parsed.specialization && String(parsed.specialization).trim().toLowerCase() !== 'null'
        ? String(parsed.specialization).trim()
        : null;
      const isPureHighSchoolSubject =
        rawAiSpec &&
        /^(mathematics|mathematical literacy|life orientation|english home language|first additional language|physical sciences|life sciences)$/i.test(rawAiSpec);

      const finalSpecialization =
        rawAiSpec && !isPureHighSchoolSubject ? rawAiSpec : fallback.specialization;

      const mergedSkills = cleanStrList(parsed.deducedSkills, fallback.deducedSkills, 12);
      const mergedAptitudes = cleanStrList(parsed.deducedAptitudes, fallback.deducedAptitudes, 6);
      const mergedCerts = cleanStrList(parsed.deducedCertifications, fallback.deducedCertifications, 8);
      const mergedDomainComps = cleanStrList(parsed.domainCompetencies, fallback.domainCompetencies, 8);
      const mergedRegs = cleanStrList(parsed.professionalRegistrations, fallback.professionalRegistrations, 6);
      const mergedAltPhrasings = cleanStrList(parsed.alternativePhrasings, fallback.alternativePhrasings, 6);

      const profile = {
        qualificationLevel: useFallbackQual
          ? fallback.qualificationLevel
          : rawAiQual || fallback.qualificationLevel,
        nqfLevel: useFallbackQual
          ? fallback.nqfLevel
          : typeof parsed.nqfLevel === 'number' && Number.isFinite(parsed.nqfLevel)
          ? Math.max(1, Math.min(10, Math.round(parsed.nqfLevel)))
          : fallback.nqfLevel,
        formalTier: effectiveTier,
        specialization: finalSpecialization,
        relatedSpecializations: finalSpecialization && Array.isArray(parsed.relatedSpecializations)
          ? parsed.relatedSpecializations.map((s: any) => String(s).trim()).filter(Boolean).slice(0, 5)
          : finalSpecialization
          ? fallback.relatedSpecializations
          : [],
        fullJobTitle: String(parsed.fullJobTitle || '').trim() || fallback.fullJobTitle,
        actualFunctionalRole: String(parsed.actualFunctionalRole || '').trim() || fallback.actualFunctionalRole,
        alternativePhrasings: mergedAltPhrasings,
        academic: fallback.academic,
        experienceLevel: String(parsed.experienceLevel || fallback.experienceLevel),
        experienceYears: fallback.experienceYears,
        deducedSkills: mergedSkills,
        skillsRequired: Array.from(new Set([...(fallback.skillsRequired || []), ...mergedSkills])).slice(0, 15),
        domainCompetencies: mergedDomainComps,
        deducedAptitudes: mergedAptitudes,
        aptitudes: mergedAptitudes,
        deducedStrengths: cleanStrList(parsed.deducedStrengths, fallback.deducedStrengths, 6),
        deducedCertifications: mergedCerts,
        certificationsAndTraining: Array.from(new Set([...(fallback.certificationsAndTraining || []), ...mergedCerts])).slice(0, 15),
        professionalRegistrations: mergedRegs,
        licenseRequired: fallback.licenseRequired,
        languages: fallback.languages,
        city: fallback.city,
        province: fallback.province,
        weighingRationale: String(parsed.weighingRationale || '').trim() || fallback.weighingRationale,
        deducedFromSummary: useFallbackQual
          ? fallback.deducedFromSummary
          : String(parsed.deducedFromSummary || fallback.deducedFromSummary),
        confidence:
          parsed.confidence === 'high' || parsed.confidence === 'medium' || parsed.confidence === 'low'
            ? parsed.confidence
            : fallback.confidence,
      };
      (profile as any).structuredSections = buildCandidateStructuredSections(resume, profile as any);
      const payload = { profile, source: 'ai' };
      candidateDeductionCache.set(cacheKey, {
        expiresAt: Date.now() + CANDIDATE_DEDUCTION_CACHE_TTL_MS,
        payload,
      });
      return payload;
    } catch {
      return { profile: fallback, source: 'fallback' };
    } finally {
      candidateDeductionInFlight.delete(cacheKey);
    }
  })();

  candidateDeductionInFlight.set(cacheKey, workPromise);
  const out = await workPromise;
  return res.json(out);
};

app.post('/api/gemini/deduce-candidate-profile', handleDeduceCandidateProfile);
app.post('/api/ai/deduce-candidate-profile', handleDeduceCandidateProfile);


/**
 * Intelligent AI Recruitment & Job-Matching Engine Endpoints (Section 13 JSON & Continuous Assessments)
 */
app.post('/api/match/evaluate', async (req, res) => {
  try {
    const authUser = await resolveUserFromRequest(req);
    const { resume, vacancy, useAi = true, anonymizeCandidateName = false } = req.body || {};
    if (!resume || !vacancy || !vacancy.title) {
      return res.status(400).json({ error: 'Candidate resume and vacancy object are required.' });
    }
    const result = await evaluateCandidateVacancyMatch({
      resume,
      vacancy,
      candidateUid: authUser?.uid,
      useAi: Boolean(useAi),
      anonymizeCandidateName: Boolean(anonymizeCandidateName),
    });
    return res.json({
      assessment: result.assessment,
      breakdown: result.breakdown,
      structuredReport: result.breakdown.structuredReport,
      sequentialResult: result.sequentialResult,
      auditLog: result.sequentialResult.auditLog,
      fromCache: result.fromCache,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Could not evaluate candidate-vacancy compatibility.' });
  }
});

app.post('/api/match/rank-vacancies', (req, res) => {
  try {
    const { resume, vacancies, excludeExpired = true, excludeUnavailable = true } = req.body || {};
    const list = Array.isArray(vacancies) ? vacancies : [];
    const ranked = rankVacanciesForCandidate({
      resume,
      vacancies: list,
      excludeExpired: Boolean(excludeExpired),
      excludeUnavailable: Boolean(excludeUnavailable),
    });
    return res.json(ranked);
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Could not rank vacancies.' });
  }
});

app.post('/api/match/rank-candidates', (req, res) => {
  try {
    const { vacancy, candidates } = req.body || {};
    if (!vacancy || !Array.isArray(candidates)) {
      return res.status(400).json({ error: 'Vacancy and candidates array are required.' });
    }
    const ranked = rankCandidatesForVacancy({ vacancy, candidates });
    return res.json(ranked);
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Could not rank candidates.' });
  }
});

app.get('/api/match/assessments', async (req, res) => {
  try {
    const authUser = await resolveUserFromRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    const isAdmin = authUser.role === 'admin';
    const items = await listDocs<MatchAssessmentDoc>('match_assessments', (doc) => {
      if (isAdmin) return true;
      return doc.candidateUid === authUser.uid || doc.employerUid === authUser.uid;
    });
    items.sort((a, b) => Date.parse(b.updatedAt || '') - Date.parse(a.updatedAt || ''));
    return res.json({ assessments: items.slice(0, 100) });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Could not fetch match assessments.' });
  }
});

/**
 * Strict Sequential Backend Matching Engine Endpoints (Unified Canonical Schema, Hard Binary Gates, Hybrid Scoring & Audit Trail)
 */
app.post('/api/matching/evaluate', async (req, res) => {
  try {
    const authUser = await resolveUserFromRequest(req);
    const {
      resume,
      vacancy,
      rawVacancyText,
      vacancyText,
      secondaryConfig,
      useEmbeddings = true,
      useHashExtraction = true,
      allowHashLlm = true,
      persistAuditLog = true,
    } = req.body || {};
    if (!resume || typeof resume !== 'object' || Array.isArray(resume)) {
      return res.status(400).json({ error: 'A valid candidate resume object is required.' });
    }
    if (!vacancy || typeof vacancy !== 'object' || Array.isArray(vacancy) || !String(vacancy.title || '').trim()) {
      return res.status(400).json({ error: 'A valid vacancy object with title is required.' });
    }
    const rawTextInput =
      typeof rawVacancyText === 'string'
        ? rawVacancyText
        : typeof vacancyText === 'string'
        ? vacancyText
        : undefined;
    const result = await evaluateSequentialMatch({
      resume,
      vacancy,
      rawVacancyText: rawTextInput,
      candidateUid: authUser?.uid,
      secondaryConfig,
      useEmbeddings: Boolean(useEmbeddings),
      useHashExtraction: Boolean(useHashExtraction),
      allowHashLlm: Boolean(allowHashLlm),
      persistAuditLog: Boolean(persistAuditLog),
    });
    return res.json(result);
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Could not evaluate sequential match.' });
  }
});

app.post('/api/matching/rank', async (req, res) => {
  try {
    const authUser = await resolveUserFromRequest(req);
    const {
      resume,
      vacancies,
      secondaryConfig,
      useEmbeddings = true,
      persistAuditLogs = true,
      maxResults = 30,
    } = req.body || {};
    if (!resume || typeof resume !== 'object' || Array.isArray(resume)) {
      return res.status(400).json({ error: 'A valid candidate resume object is required.' });
    }
    let vacancyPool = Array.isArray(vacancies) ? vacancies.slice(0, 600) : null;
    if (!vacancyPool) {
      const [poolResult, { employerVacancies }] = await Promise.all([
        buildOrGetSaVacancyPool(false),
        loadEmployerJobsAndApplicantStats(),
      ]);
      vacancyPool = [...employerVacancies, ...poolResult.vacancies];
    }
    const ranked = await rankVacanciesSequentialPipeline({
      resume,
      vacancies: vacancyPool,
      candidateUid: authUser?.uid,
      secondaryConfig,
      useEmbeddings: Boolean(useEmbeddings),
      persistAuditLogs: Boolean(persistAuditLogs),
      maxResults: Math.max(1, Math.min(200, Number(maxResults) || 30)),
    });
    return res.json(ranked);
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Could not rank vacancies sequentially.' });
  }
});

app.get('/api/matching/audit-logs', async (req, res) => {
  try {
    const authUser = await resolveUserFromRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    const isAdmin = authUser.role === 'admin';
    const gatePassedParam =
      req.query.gatePassed === 'true' ? true : req.query.gatePassed === 'false' ? false : undefined;
    const logs = await listMatchAuditLogs({
      ...(isAdmin
        ? {
            candidateUid: typeof req.query.candidateUid === 'string' ? req.query.candidateUid.trim() : undefined,
            employerUid: typeof req.query.employerUid === 'string' ? req.query.employerUid.trim() : undefined,
          }
        : {
            actorUid: authUser.uid,
          }),
      vacancyId: typeof req.query.vacancyId === 'string' ? req.query.vacancyId.trim() : undefined,
      gatePassedOnly: gatePassedParam,
      limit: req.query.limit ? Number(req.query.limit) : 50,
    });
    return res.json({ logs, total: logs.length });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Could not retrieve match audit logs.' });
  }
});

/**
 * National & Provincial Public Sector (DPSA, Limpopo, Eastern Cape, etc.), Institution & Company Scraper Endpoints
 */
app.get('/api/scraper/portals', async (_req, res) => {
  try {
    await hydrateScrapedVacanciesStore();
    const targets = await listAllScraperTargets();
    const snapshot = getCachedPortalScraperSnapshot();
    const customTargetCount = targets.filter((t) => t.isCustom).length;
    const deducedPostingCount = snapshot.postings.filter((p) => Boolean(p.deducedRequirements)).length;
    return res.json({
      targets,
      customTargetCount,
      lastFetchedAt: snapshot.fetchedAt,
      cachedPostingCount: snapshot.postings.length,
      deducedPostingCount,
      summaries: snapshot.summaries,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Unable to load scrape portal list.' });
  }
});

app.get('/api/scraper/vacancies', async (req, res) => {
  try {
    await hydrateScrapedVacanciesStore();
    const snapshot = getCachedPortalScraperSnapshot();
    const fileState = readIndependentVacanciesFile();
    const portalFilter = typeof req.query.portal === 'string' ? req.query.portal.trim().toLowerCase() : '';
    const sectorFilter = typeof req.query.sector === 'string' ? req.query.sector.trim().toLowerCase() : '';
    const provinceFilter = typeof req.query.province === 'string' ? req.query.province.trim().toLowerCase() : '';

    const filtered = snapshot.postings.filter((p) => {
      if (portalFilter && p.portalId.toLowerCase() !== portalFilter) return false;
      if (sectorFilter && p.sector.toLowerCase() !== sectorFilter) return false;
      if (provinceFilter && p.province.toLowerCase() !== provinceFilter) return false;
      return true;
    });

    return res.json({
      fetchedAt: snapshot.fetchedAt,
      total: filtered.length,
      deducedCount: filtered.filter((p) => Boolean(p.deducedRequirements)).length,
      vacanciesFilePath: 'data/vacancies.json',
      fileVacancyCount: fileState.vacancies.length,
      fileUpdatedAt: fileState.updatedAt,
      summaries: snapshot.summaries,
      vacancies: filtered,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Unable to load scraped vacancies.' });
  }
});

app.post('/api/scraper/vacancies/pull-file', authenticateJwt, requireRole('admin'), async (_req, res) => {
  try {
    const pulled = await pullIndependentVacanciesFile();
    clearLiveVacanciesCache();
    clearPipelineMatchMemoryCache();
    invalidateSaCompaniesCache();
    return res.json({
      ok: true,
      filePath: pulled.filePath,
      updatedAt: pulled.updatedAt,
      total: pulled.vacancies.length,
      deducedCount: pulled.vacancies.filter((v) => Boolean(v.deducedRequirements)).length,
      vacancies: pulled.vacancies,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Could not pull vacancies from app file.' });
  }
});

app.delete('/api/scraper/vacancies', authenticateJwt, requireRole('admin'), async (_req, res) => {
  try {
    const clearedCount = await clearAllScrapedVacancies();
    clearLiveVacanciesCache();
    clearPipelineMatchMemoryCache();
    invalidateSaCompaniesCache();
    return res.json({ ok: true, clearedCount, total: 0, vacancies: [] });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Could not clear stored vacancies.' });
  }
});

app.delete('/api/scraper/vacancies/:id', authenticateJwt, requireRole('admin'), async (req, res) => {
  try {
    const id = String(req.params.id || '').trim();
    if (!id) {
      return res.status(400).json({ error: 'Vacancy ID is required.' });
    }
    const removed = await deleteScrapedVacancy(id);
    if (!removed) {
      return res.status(404).json({ error: 'Vacancy not found or already deleted.' });
    }
    clearLiveVacanciesCache();
    invalidateSaCompaniesCache();
    return res.json({ ok: true, removedId: id });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Could not delete vacancy.' });
  }
});

app.put('/api/scraper/vacancies/:id', authenticateJwt, requireRole('admin'), async (req, res) => {
  try {
    const id = String(req.params.id || '').trim();
    if (!id) {
      return res.status(400).json({ error: 'Vacancy ID is required.' });
    }
    const body = req.body || {};
    const updated = await updateScrapedVacancy(id, {
      jobTitle: typeof body.jobTitle === 'string' ? body.jobTitle.trim() : undefined,
      departmentOrCompany: typeof body.departmentOrCompany === 'string' ? body.departmentOrCompany.trim() : undefined,
      province: typeof body.province === 'string' ? body.province.trim() : undefined,
      location: typeof body.location === 'string' ? body.location.trim() : undefined,
      industry: typeof body.industry === 'string' ? body.industry.trim() : undefined,
      closingDate: typeof body.closingDate === 'string' ? body.closingDate.trim() : undefined,
      closingDateRaw: typeof body.closingDate === 'string' ? body.closingDate.trim() : undefined,
      educationRequired: typeof body.educationRequired === 'string' ? body.educationRequired.trim() : undefined,
      minimumQualification: typeof body.minimumQualification === 'string' ? body.minimumQualification.trim() : undefined,
      experienceRequired: typeof body.experienceRequired === 'string' ? body.experienceRequired.trim() : undefined,
      requiredQualifications: Array.isArray(body.requiredQualifications)
        ? body.requiredQualifications.map((q: unknown) => String(q).trim()).filter(Boolean)
        : undefined,
      duties: Array.isArray(body.duties)
        ? body.duties.map((d: unknown) => String(d).trim()).filter(Boolean)
        : undefined,
      deductionSummary: typeof body.deductionSummary === 'string' ? body.deductionSummary.trim() : undefined,
      salary:
        typeof body.salary === 'string'
          ? body.salary.trim()
          : typeof body.salaryRange === 'string'
          ? body.salaryRange.trim()
          : typeof body.verifiedSalaryDisplay === 'string'
          ? body.verifiedSalaryDisplay.trim()
          : undefined,
      postingUrl: typeof body.postingUrl === 'string' ? body.postingUrl.trim() : undefined,
    });
    if (!updated) {
      return res.status(404).json({ error: 'Vacancy not found to update.' });
    }
    clearLiveVacanciesCache();
    clearPipelineMatchMemoryCache();
    invalidateSaCompaniesCache();
    return res.json({ ok: true, vacancy: updated });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Could not update vacancy.' });
  }
});

app.post('/api/scraper/targets', authenticateJwt, requireRole('admin'), async (req: AuthenticatedRequest, res) => {
  try {
    const body = req.body || {};
    const url = typeof body.url === 'string' ? body.url.trim() : '';
    if (!url) {
      return res.status(400).json({ error: 'A valid public https:// or http:// site or link URL is required.' });
    }
    const allowedSectors = new Set<PortalSector>(['public_sector', 'institution', 'company']);
    const sector = allowedSectors.has(body.sector) ? (body.sector as PortalSector) : undefined;
    const target = await addCustomScraperTarget({
      url,
      name: typeof body.name === 'string' ? body.name : undefined,
      sector,
      defaultProvince: typeof body.defaultProvince === 'string' ? body.defaultProvince : undefined,
      industry: typeof body.industry === 'string' ? body.industry : undefined,
      addedBy: req.authUser?.email || req.authUser?.uid || 'admin',
    });
    clearLiveVacanciesCache();
    invalidateSaCompaniesCache();
    const targets = await listAllScraperTargets();
    return res.status(201).json({ ok: true, target, targets });
  } catch (err: any) {
    return res.status(400).json({ error: err?.message || 'Could not add scrape site or link.' });
  }
});

app.put('/api/scraper/targets/:portalId', authenticateJwt, requireRole('admin'), async (req: AuthenticatedRequest, res) => {
  try {
    const portalId = String(req.params.portalId || '').trim();
    const body = req.body || {};
    const allowedSectors = new Set<PortalSector>(['public_sector', 'institution', 'company']);
    const sector = allowedSectors.has(body.sector) ? (body.sector as PortalSector) : undefined;
    const target = await updateScraperTarget(portalId, {
      name: typeof body.name === 'string' ? body.name : undefined,
      url: typeof body.url === 'string' ? body.url : undefined,
      sector,
      defaultProvince: typeof body.defaultProvince === 'string' ? body.defaultProvince : undefined,
      industry: typeof body.industry === 'string' ? body.industry : undefined,
      enabled: body.enabled,
    });
    clearLiveVacanciesCache();
    invalidateSaCompaniesCache();
    const targets = await listAllScraperTargets();
    return res.json({ ok: true, target, targets });
  } catch (err: any) {
    return res.status(400).json({ error: err?.message || 'Could not update scrape site.' });
  }
});

app.delete('/api/scraper/targets/:portalId', authenticateJwt, requireRole('admin'), async (req, res) => {
  try {
    const portalId = String(req.params.portalId || '').trim();
    if (!portalId) {
      return res.status(400).json({ error: 'Portal ID is required.' });
    }
    const removed = await removeScraperTarget(portalId);
    if (!removed) {
      return res.status(404).json({ error: 'Scrape site not found.' });
    }
    clearLiveVacanciesCache();
    invalidateSaCompaniesCache();
    const targets = await listAllScraperTargets();
    return res.json({ ok: true, removedId: portalId, targets });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Could not remove scrape site.' });
  }
});

interface ScrapeJobRecord {
  jobId: string;
  status: 'running' | 'completed' | 'failed';
  startedAt: string;
  finishedAt?: string;
  error?: string;
  result?: {
    ok: boolean;
    fetchedAt: string;
    totalExtracted: number;
    newlyScrapedCount: number;
    deducedCount: number;
    summaries: any[];
    vacancies: any[];
  };
}

const scrapeJobs = new Map<string, ScrapeJobRecord>();

function pruneExpiredScrapeJobs(): void {
  const cutoff = Date.now() - 60 * 60 * 1000;
  for (const [id, job] of scrapeJobs.entries()) {
    if (job.status !== 'running') {
      const ts = Date.parse(job.finishedAt || job.startedAt);
      if (Number.isFinite(ts) && ts < cutoff) {
        scrapeJobs.delete(id);
      }
    }
  }
}

app.post('/api/scraper/run', authenticateJwt, requireRole('admin'), async (req, res) => {
  try {
    const body = req.body || {};
    const portalIds = Array.isArray(body.portalIds)
      ? body.portalIds.map((id: unknown) => String(id).trim()).filter(Boolean)
      : undefined;
    const allowedSectors = new Set<PortalSector>(['public_sector', 'institution', 'company']);
    const sectors = Array.isArray(body.sectors)
      ? body.sectors
          .map((s: unknown) => String(s).trim() as PortalSector)
          .filter((s: PortalSector) => allowedSectors.has(s))
      : undefined;
    const customOnly = Boolean(body.customOnly);
    const useLlmDeduction = false;
    const maxListingPages = Math.max(1, Math.min(2000, Number(body.maxListingPages) || 1000));
    const maxPostingsPerPortal =
      typeof body.maxPostingsPerPortal === 'number' && body.maxPostingsPerPortal > 0
        ? Math.min(50000, Math.round(body.maxPostingsPerPortal))
        : undefined;
    const isAsync = Boolean(body.async);

    setVacancyFeedCleared(false);
    await pullIndependentVacanciesFile();

    const executeScrape = async () => {
      const snapshot = await runMultiPortalScrape({
        portalIds,
        sectors,
        customOnly,
        maxListingPages,
        maxPostingsPerPortal,
        useLlmDeduction,
        mergeWithExisting: true,
      });

      // Clear daily Apply & Explore feed caches whenever a manual crawl runs
      clearLiveVacanciesCache();
      clearPipelineMatchMemoryCache();
      invalidateSaCompaniesCache();

      return {
        ok: true,
        fetchedAt: snapshot.fetchedAt,
        totalExtracted: snapshot.postings.length,
        newlyScrapedCount: snapshot.newlyScrapedCount ?? snapshot.postings.length,
        deducedCount: snapshot.deducedCount ?? snapshot.postings.filter((p) => Boolean(p.deducedRequirements)).length,
        summaries: snapshot.summaries,
        vacancies: snapshot.postings,
      };
    };

    if (isAsync) {
      pruneExpiredScrapeJobs();
      const jobId = crypto.randomUUID();
      const job: ScrapeJobRecord = {
        jobId,
        status: 'running',
        startedAt: new Date().toISOString(),
      };
      scrapeJobs.set(jobId, job);

      void executeScrape()
        .then((result) => {
          job.status = 'completed';
          job.finishedAt = new Date().toISOString();
          job.result = result;
        })
        .catch((err: any) => {
          job.status = 'failed';
          job.finishedAt = new Date().toISOString();
          job.error = err?.message || 'Multi-portal scrape failed.';
        });

      return res.status(202).json({
        ok: true,
        async: true,
        jobId,
        status: job.status,
        startedAt: job.startedAt,
      });
    }

    const result = await executeScrape();
    return res.json(result);
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Multi-portal scrape failed.' });
  }
});

app.get('/api/scraper/run/status/:jobId', authenticateJwt, requireRole('admin'), (req, res) => {
  const jobId = String(req.params.jobId || '').trim();
  const job = jobId ? scrapeJobs.get(jobId) : undefined;
  if (!job) {
    return res.status(404).json({ error: 'Scrape job not found or expired.' });
  }
  return res.json({
    ok: true,
    jobId: job.jobId,
    status: job.status,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    error: job.error,
    result: job.result,
  });
});

app.post('/api/scraper/vacancies/rescrape-sources', authenticateJwt, requireRole('admin'), async (req, res) => {
  try {
    const body = req.body || {};
    const force = body.force !== false;
    const vacancyIds = Array.isArray(body.vacancyIds)
      ? body.vacancyIds.map((id: unknown) => String(id).trim()).filter(Boolean)
      : undefined;
    const summary = await rescrapeAllVacancySourceLinks({
      vacancyIds,
      force,
      useLlmAnalysis: false,
    });
    clearLiveVacanciesCache();
    clearPipelineMatchMemoryCache();
    invalidateSaCompaniesCache();
    return res.json({ ok: true, ...summary });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Source-link rescrape failed.' });
  }
});

app.post('/api/scraper/vacancies/:id/rescrape-source', async (req, res) => {
  try {
    const rawId = String(req.params.id || '').trim();
    if (!rawId) {
      return res.status(400).json({ error: 'Vacancy ID is required.' });
    }
    const force = Boolean(req.body?.force);
    const updated = await rescrapeSingleVacancyById(rawId, { force, useLlmAnalysis: false });
    if (!updated) {
      return res.status(404).json({ error: 'Scraped vacancy not found.' });
    }
    return res.json({ ok: true, vacancy: updated });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Could not scrape vacancy source link.' });
  }
});

app.post('/api/scraper/sync-from-firestore', authenticateJwt, requireRole('admin'), async (req, res) => {
  try {
    const body = req.body || {};
    const result = await syncScraperStateFromFirestore({
      targets: Array.isArray(body.targets) ? body.targets : [],
      vacancies: Array.isArray(body.vacancies) ? body.vacancies : [],
    });
    clearLiveVacanciesCache();
    clearPipelineMatchMemoryCache();
    invalidateSaCompaniesCache();
    return res.json({
      ok: true,
      targets: result.targets,
      vacancies: result.vacancies,
      missingTargetsForFirestore: result.missingTargetsForFirestore,
      missingVacanciesForFirestore: result.missingVacanciesForFirestore,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Firestore scraper sync failed.' });
  }
});

/**
 * Extract Uploaded Job Advert & Generate CV Structuring Blueprint
 */
app.post('/api/gemini/extract-job-advert', async (req, res) => {
  const { advertText, fileBase64, mimeType, fileName } = req.body;

  if (!advertText && !fileBase64) {
    return res.status(400).json({ error: 'Job advert text or file is required.' });
  }

  try {
    const parts: any[] = [];
    if (fileBase64 && mimeType) {
      parts.push({
        inlineData: {
          mimeType: mimeType.includes('pdf') ? 'application/pdf' : mimeType,
          data: fileBase64.replace(/^data:[^;]+;base64,/, '')
        }
      });
    }

    const extractionPrompt = `You are Curriculum AI, an expert ATS engineer and South African talent scout.
Analyze this uploaded job advert thoroughly, paying special attention to job requirements, minimum qualifications, certifications, licences, and synonymous sections:
${advertText ? `\nJob Advert Text:\n"""\n${advertText}\n"""\n` : ''}

Extract and formulate:
1. Target Role Title (clean, industry standard title)
2. Target Company Name (or "Top-Tier Company" if unspecified)
3. Industry & Seniority level (Entry, Mid, Senior, Staff / Lead, Executive)
4. Minimum Qualification / Education Required (exact degree/diploma/NATED/Matric/certificate or "Unclear" if unspecified in advert)
5. Boolean "qualificationsUnclear" (true if minimum qualifications or requirements are missing or unclear in advert)
6. Comprehensive summarized job description
7. Key Must-Have Requirements & Qualifications (3-8 bullet points extracted from advert)
8. Top High-Frequency ATS Keywords & Skills (8-18 skills/credentials extracted from requirements & description)
9. Strategic CV Structuring Plan (3-5 concrete tips on how to structure, order, and emphasize sections to match this job)
10. Suggested Executive Summary tailored to this job advert (2-3 compelling sentences; NEVER include personal names, cities, or geographic locations)`;

    parts.push({ text: extractionPrompt });

    const response = await generateChatWithRetry(
      requireSharedGeminiClient(),
      {
        model: 'gemini-4-hydrogen',
        contents: { parts },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              company: { type: Type.STRING },
              industry: { type: Type.STRING },
              experienceLevel: { type: Type.STRING },
              educationRequired: { type: Type.STRING },
              qualificationsUnclear: { type: Type.BOOLEAN },
              description: { type: Type.STRING },
              keyRequirements: { type: Type.ARRAY, items: { type: Type.STRING } },
              extractedKeywords: { type: Type.ARRAY, items: { type: Type.STRING } },
              structuringPlan: { type: Type.ARRAY, items: { type: Type.STRING } },
              suggestedSummary: { type: Type.STRING }
            },
            required: ['title', 'company', 'educationRequired', 'qualificationsUnclear', 'keyRequirements', 'extractedKeywords', 'structuringPlan', 'suggestedSummary']
          }
        }
      },
      { fallbackModels: ['gemini-3.5-flash-lite'], timeoutMs: 14_000 }
    );

    const parsed = safeParseJsonObject(response.text || '{}');
    return res.json(parsed);
  } catch (error: any) {
    if (isBillingDepletedError(error)) {
      return res.status(402).json({
        error:
          "Spana's Gemini API key has depleted prepayment credits (HTTP 402). Top up credits at https://ai.studio/projects or update your active API key in Settings > Secrets.",
        billingDepleted: true,
        billingUrl: 'https://ai.studio/projects',
      });
    }
    if (isRateLimitError(error)) {
      return res.status(429).json({
        error: 'AI job advert extraction is temporarily rate-limited. Please try again in a moment.',
        quotaExhausted: true,
      });
    }
    const isTransient = isTransientAiFailure(error);
    return res.status(isTransient ? 503 : 502).json({
      error: formatFriendlyAiError(error, 'Could not extract job advert requirements right now. Please try again.'),
    });
  }
});

// Helper: Clean HTML tags & common HTML entities from live internet job descriptions
function stripHtmlToPlainText(html: string): string {
  if (!html) return '';
  const decoded = decodeHtmlEntities(html);
  return decoded
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<img[^>]*>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h1|h2|h3|h4|h5|h6|tr|section|article)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function summarizeVacancyDescription(plainText: string, fallback: string): string {
  if (!plainText) return fallback;
  const meaningfulLines = plainText
    .split('\n')
    .map((line) => line.replace(/^[\s•\-*]+/, '').trim())
    .filter(
      (line) =>
        line.length > 28 &&
        !line.endsWith(':') &&
        !/^(about us|about the role|about the team|the role in a nutshell|role overview|what you['’]ll do|your mission|requirements|responsibilities|qualifications):?$/i.test(
          line
        )
    );
  const summary = (meaningfulLines.length > 0 ? meaningfulLines.join(' ') : plainText.replace(/\n+/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
  return summary ? summary.slice(0, 420) : fallback;
}

function formatRelativeDate(dateStr?: string | number): string {
  if (!dateStr) return 'Recently posted';
  const parsed = typeof dateStr === 'number' ? new Date(dateStr * 1000) : new Date(dateStr);
  if (isNaN(parsed.getTime())) return 'Recently posted';
  const diffMs = Date.now() - parsed.getTime();
  const diffHours = Math.max(0, Math.floor(diffMs / (1000 * 60 * 60)));
  if (diffHours < 1) return 'Just now';
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 30) return `${diffDays} days ago`;
  return parsed.toLocaleDateString('en-ZA', { day: 'numeric', month: 'short' });
}

function mapIndustry(rawIndustry?: string): string {
  const s = (rawIndustry || '').toLowerCase();
  if (s.includes('gov') || s.includes('public') || s.includes('dpsa') || s.includes('municip')) return 'Public Service & Government';
  if (s.includes('exec') || s.includes('director') || s.includes('cfo') || s.includes('ceo')) return 'Executive & Scarce Skills';
  if (s.includes('security') || s.includes('protection') || s.includes('guard') || s.includes('safety')) return 'Security & Safety';
  if (s.includes('architect') || s.includes('construct') || s.includes('civil') || s.includes('quantity survey')) return 'Construction & Civil';
  if (s.includes('fin') || s.includes('bank') || s.includes('account') || s.includes('insur') || s.includes('audit') || s.includes('actuar') || s.includes('underwrit') || s.includes('claims')) return 'Banking & Finance';
  if (s.includes('retail') || s.includes('hospital') || s.includes('fmcg') || s.includes('ecommerce') || s.includes('frontline') || s.includes('barista') || s.includes('kfc') || s.includes('restaurant') || s.includes('estate') || s.includes('wine')) return 'Retail & Hospitality';
  if (s.includes('sales') || s.includes('admin') || s.includes('office') || s.includes('customer') || s.includes('market') || s.includes('cx') || s.includes('contact centre') || s.includes('call centre') || s.includes('localization')) return 'Administration & Sales';
  if (s.includes('health') || s.includes('med') || s.includes('bio') || s.includes('care') || s.includes('nurs') || s.includes('patient')) return 'Healthcare';
  if (s.includes('logis') || s.includes('supply') || s.includes('ops') || s.includes('transport') || s.includes('driver') || s.includes('freight') || s.includes('warehouse')) return 'Logistics & Transport';
  if (s.includes('min') || s.includes('eng') || s.includes('manuf') || s.includes('energy') || s.includes('trade') || s.includes('artisan') || s.includes('electr')) return 'Mining, Trade & Industrial';
  return 'Tech & Telecoms';
}

function inferJobLevel(title?: string, desc?: string): 'Entry-Level & Learnership' | 'Junior & Frontline' | 'Intermediate & Skilled' | 'Senior & Specialist' | 'Management & Executive' {
  const s = `${title || ''} ${desc || ''}`.replace(/[_/]+/g, ' ').toLowerCase();
  if (/\b(chief|ceo|cfo|cto|coo|executive|director|vp|vice president|general manager|head of|managing director)\b/.test(s)) {
    return 'Management & Executive';
  }
  if (/\b(learnership|internship|intern\b|graduate|trainee|apprentice|youth|work-experience|yes programme)\b/.test(s)) {
    return 'Entry-Level & Learnership';
  }
  if (/\b(cashier|packer|cleaner|merchandiser|barista|waiter|security guard|protection officer|driver|courier|picker|general worker|onderhoudswerker|receptionist|call centre|cx agent|frontline|till|crew)\b/.test(s)) {
    return 'Junior & Frontline';
  }
  if (/\b(senior|lead|principal|staff|architect|manager|specialist|ca\(sa\)|superintendent)\b/.test(s)) {
    return 'Senior & Specialist';
  }
  return 'Intermediate & Skilled';
}

function mapProvince(rawLocation?: string, description?: string): string {
  const s = `${rawLocation || ''} ${description || ''}`.replace(/[_/]+/g, ' ').toLowerCase();
  if (/\b(johannesburg|joburg|jhb|sandton|pretoria|tshwane|midrand|rosebank|centurion|kempton park|fairland|gauteng|boksburg|randburg|fourways|bryanston|illovo|bedfordview|edenvale|roodepoort|modderfontein|hatfield|menlyn|silverton|rosslyn|isando|vanderbijlpark|alberton|germiston|benoni|springs|krugersdorp|mogale city|randfontein|vereeniging|emfuleni|carletonville|heidelberg|bronkhorstspruit|soweto|ekurhuleni|gp)\b/.test(s)) return 'Gauteng';
  if (/\b(cape town|stellenbosch|western cape|century city|bellville|paarl|drakenstein|claremont|sea point|woodstock|observatory|gardens|constantia|milnerton|table view|durbanville|brackenfell|franschhoek|simondium|george|knysna|mossel bay|plettenberg bay|worcester|oudtshoorn|somerset west|mitchells plain|saldanha|vredenburg|malmesbury|hermanus|beaufort west|ceres|tygervalley|wc)\b/.test(s)) return 'Western Cape';
  if (/\b(durban|ethekwini|umhlanga|pietermaritzburg|msunduzi|richards bay|umhlathuze|kwazulu|kzn|ballito|westville|pinetown|hillcrest|amanzimtoti|newcastle|ladysmith|port shepstone|empangeni|estcourt|dundee|vryheid|kokstad|ulundi)\b/.test(s)) return 'KwaZulu-Natal';
  if (/\b(gqeberha|nelson mandela bay|port elizabeth|east london|buffalo city|eastern cape|mthatha|makhanda|uitenhage|kariega|komani|queenstown|jeffreys bay|graaff-reinet|butterworth|ec)\b/.test(s)) return 'Eastern Cape';
  if (/\b(bloemfontein|mangaung|free state|welkom|matjhabeng|sasolburg|kroonstad|bethlehem|phuthaditjhaba|virginia|parys|ficksburg|fs)\b/.test(s)) return 'Free State';
  if (/\b(polokwane|limpopo|tzaneen|mokopane|thohoyandou|musina|lephalale|makhado|burgersfort|phalaborwa|giyani|bela-bela|modimolle)\b/.test(s)) return 'Limpopo';
  if (/\b(nelspruit|mbombela|mpumalanga|witbank|emalahleni|secunda|middelburg|ermelo|standerton|lydenburg|barberton|komatipoort|white river|piet retief)\b/.test(s)) return 'Mpumalanga';
  if (/\b(rustenburg|north west|potchefstroom|mahikeng|klerksdorp|matlosana|brits|madibeng|orkney|stilfontein|vryburg|lichtenburg|zeerust|nw)\b/.test(s)) return 'North West';
  if (/\b(kimberley|sol plaatje|northern cape|upington|kathu|kuruman|springbok|de aar|postmasburg|aggeneys|hotazel|colesberg|nc)\b/.test(s)) return 'Northern Cape';
  return 'Remote';
}

function mapSouthAfricanCity(rawLocation?: string, description?: string): string {
  const combined = `${rawLocation || ''} ${description || ''}`.replace(/[_/]+/g, ' ');
  const cities = [
    'Johannesburg', 'Sandton', 'Pretoria', 'Centurion', 'Midrand', 'Rosebank', 'Randburg',
    'Fourways', 'Bryanston', 'Bedfordview', 'Edenvale', 'Roodepoort', 'Kempton Park',
    'Germiston', 'Benoni', 'Boksburg', 'Soweto', 'Krugersdorp', 'Vereeniging',
    'Vanderbijlpark', 'Carletonville', 'Cape Town', 'Stellenbosch', 'Somerset West',
    'Bellville', 'Paarl', 'Franschhoek', 'Simondium', 'George', 'Knysna', 'Mossel Bay',
    'Plettenberg Bay', 'Worcester', 'Saldanha', 'Hermanus', 'Ceres', 'Durban', 'Umhlanga',
    'Westville', 'Pinetown', 'Richards Bay', 'Pietermaritzburg', 'Newcastle', 'Ladysmith',
    'Ballito', 'Port Shepstone', 'Gqeberha', 'Port Elizabeth', 'East London', 'Mthatha',
    'Makhanda', 'Kariega', 'Komani', 'Jeffreys Bay', 'Bloemfontein', 'Welkom', 'Sasolburg',
    'Kroonstad', 'Bethlehem', 'Polokwane', 'Tzaneen', 'Mokopane', 'Thohoyandou', 'Lephalale',
    'Burgersfort', 'Phalaborwa', 'Musina', 'Mbombela', 'Nelspruit', 'Barberton', 'eMalahleni',
    'Witbank', 'Secunda', 'Middelburg', 'Ermelo', 'Standerton', 'Lydenburg', 'Rustenburg',
    'Potchefstroom', 'Mahikeng', 'Klerksdorp', 'Brits', 'Vryburg', 'Kimberley', 'Upington',
    'Kathu', 'Kuruman', 'Springbok', 'Postmasburg',
  ];
  for (const city of cities) {
    if (new RegExp(`\\b${city}\\b`, 'i').test(combined)) {
      return city;
    }
  }
  return 'South Africa (Remote)';
}

function isSouthAfricanVacancy(rawLocation?: string, title?: string): boolean {
  const loc = (rawLocation || '').replace(/[_/]+/g, ' ').toLowerCase();
  const t = (title || '').replace(/[_/]+/g, ' ').toLowerCase();
  if (/\b(sometime in the future|talent network|talent pool|general application|speculative)\b/.test(t)) return false;
  if (/\b(south africa|cape town|johannesburg|pretoria|centurion|durban|umhlanga|pietermaritzburg|richards bay|saldanha|stellenbosch|somerset west|bellville|paarl|franschhoek|simondium|george|knysna|sandton|midrand|randburg|fourways|kempton park|gqeberha|port elizabeth|east london|bloemfontein|polokwane|kimberley|rustenburg|mbombela|nelspruit|barberton|gauteng|western cape|kwazulu-natal|eastern cape|free state|limpopo|mpumalanga|north west|northern cape|rsa|za)\b/.test(loc)) {
    return true;
  }
  if (/\bsouth africa\b/.test(t)) return true;
  return false;
}

function deriveSkillsFromText(title: string, desc: string, fallbackTags: string[]): string[] {
  const known = [
    'TypeScript', 'React', 'Node.js', 'Python', 'Java', 'Go', 'AWS', 'SQL', 'Compliance',
    'Risk Management', 'AML / KYC', 'Payroll', 'Sales', 'Enterprise SaaS', 'APIs',
    'Account Management', 'Microsoft Excel', 'Financial Reporting', 'Security', 'Cloud',
    'Testing', 'Operations', 'Quality Assurance', 'Engineering', 'Customer Support', 'Payments'
  ];
  const combined = `${title} ${desc}`;
  const found = known.filter((k) => new RegExp(`\\b${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(combined));
  const merged = Array.from(new Set([...fallbackTags, ...found])).filter(Boolean);
  return merged.length > 0 ? merged.slice(0, 5) : ['South Africa', 'Communication', 'Problem Solving'];
}

let cachedLiveVacancies: { dayKey: string; timestamp: number; vacancies: any[]; sources: string[] } | null = null;
let cachedSaVacancyPool: {
  vacancies: any[];
  fetchedAt: string;
  sources: string[];
  postingsCount: number;
} | null = null;
const LIVE_VACANCIES_SNAPSHOT_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '.data', 'live-vacancies-cache.json');
let liveVacanciesPersistTimer: ReturnType<typeof setTimeout> | null = null;

function clearLiveVacanciesCache(): void {
  if (liveVacanciesPersistTimer) {
    clearTimeout(liveVacanciesPersistTimer);
    liveVacanciesPersistTimer = null;
  }
  cachedLiveVacancies = null;
  cachedSaVacancyPool = null;
  try {
    if (fs.existsSync(LIVE_VACANCIES_SNAPSHOT_PATH)) {
      fs.unlinkSync(LIVE_VACANCIES_SNAPSHOT_PATH);
    }
  } catch {
    // Ignore unlink failure
  }
}

function persistLiveVacanciesSnapshotDebounced(): void {
  if (!cachedLiveVacancies) return;
  if (liveVacanciesPersistTimer) return;
  liveVacanciesPersistTimer = setTimeout(() => {
    liveVacanciesPersistTimer = null;
    if (!cachedLiveVacancies) return;
    try {
      const dir = path.dirname(LIVE_VACANCIES_SNAPSHOT_PATH);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(LIVE_VACANCIES_SNAPSHOT_PATH, JSON.stringify(cachedLiveVacancies), 'utf8');
    } catch {
      // Non-fatal local snapshot write
    }
  }, 400);
}

function loadLiveVacanciesSnapshotForDay(dayKey: string): { dayKey: string; timestamp: number; vacancies: any[]; sources: string[] } | null {
  try {
    if (!fs.existsSync(LIVE_VACANCIES_SNAPSHOT_PATH)) return null;
    const parsed = JSON.parse(fs.readFileSync(LIVE_VACANCIES_SNAPSHOT_PATH, 'utf8'));
    if (
      parsed &&
      parsed.dayKey === dayKey &&
      Array.isArray(parsed.vacancies) &&
      parsed.vacancies.length > 0
    ) {
      return parsed;
    }
  } catch {
    // Ignore corrupt snapshot
  }
  return null;
}

function ensureVacancyHasStoredDeduction<T extends Record<string, any>>(
  item: T
): { item: T & Record<string, any>; backfilled: boolean } {
  const isPureParsed =
    item.deducedRequirements?.deductionSource === 'deterministic' &&
    String(item.deducedRequirements?.weighingRationale || '').includes('without inference');
  if (hasStoredCompleteDeduction(item) && isPureParsed) {
    return { item, backfilled: false };
  }
  const built = buildDeterministicDeducedBundleForVacancy(item);
  const currentSkills = Array.isArray(item.skills) ? item.skills.filter(Boolean) : [];
  const nextSkills = currentSkills.length > 0 ? currentSkills : built.skills;
  const currentEdu = String(item.educationRequired || '').trim();
  const isVagueCurrentEdu =
    !currentEdu ||
    /^(unclear|not\s+specified|relevant\s+qualification|matric\s*\/\s*relevant\s+qualification|see\s+deduced\s+requirements|see\s+official|see\s+posting|requirements\s+specified\s+below|n\/a|none|diploma|degree)$/i.test(
      currentEdu
    );
  return {
    item: {
      ...item,
      minimumQualification: built.minimumQualification,
      educationRequired: isVagueCurrentEdu ? built.educationRequired : currentEdu,
      skills: nextSkills,
      deducedRequirements: built.deducedRequirements,
      actualFunctionalRole: item.actualFunctionalRole || built.actualFunctionalRole,
      roleTwistDetected:
        typeof item.roleTwistDetected === 'boolean' ? item.roleTwistDetected : built.roleTwistDetected,
    },
    backfilled: true,
  };
}

async function persistDeductionToVacancyStores(
  bundle: any,
  sourceItem?: Record<string, any>,
  meta?: {
    textHash?: string;
    extractionMethod?: 'local_rules' | 'llm';
    mandatoryQualifications?: string[];
    preferredSkills?: string[];
    cacheKey?: string;
  }
): Promise<void> {
  if (!bundle) return;
  const sourceId = sourceItem?.id
    ? String(sourceItem.id).replace(/^(?:apply-|portal-explore-)/, '')
    : '';
  const sourceTitle = String(
    sourceItem?.fullJobTitle || sourceItem?.programmeTitle || sourceItem?.title || bundle.fullJobTitle || ''
  ).trim();
  const sourceCompany = String(sourceItem?.companyName || sourceItem?.company || '').trim();
  const sourceUrl = String(sourceItem?.applicationUrl || '').trim();
  const cacheKey = meta?.cacheKey || (sourceItem ? buildExploreDeductionCacheKey(sourceItem) : '');
  const targetTcHash =
    sourceTitle && sourceCompany ? buildCanonicalVacancyHash(sourceTitle, sourceCompany) : '';
  const minQual = String(
    bundle.minimumQualification ||
      bundle.academic?.[0]?.concise_label ||
      bundle.academic?.[0]?.qualification_name ||
      ''
  ).trim();
  const mergedSkills = Array.from(
    new Set([
      ...(Array.isArray(bundle.skillsRequired) ? bundle.skillsRequired : []),
      ...(Array.isArray(meta?.preferredSkills) ? meta.preferredSkills : []),
    ])
  )
    .filter(Boolean)
    .slice(0, 10);

  // 1. Persist directly onto the in-memory & disk-snapshotted live vacancy pool
  if (cachedLiveVacancies?.vacancies?.length) {
    let changed = false;
    cachedLiveVacancies.vacancies = cachedLiveVacancies.vacancies.map((v) => {
      const vId = String(v?.id || '').replace(/^(?:apply-|portal-explore-)/, '');
      const matches =
        (sourceId && vId === sourceId) ||
        (cacheKey && buildExploreDeductionCacheKey(v) === cacheKey) ||
        (targetTcHash && buildCanonicalVacancyHash(v.title, v.company) === targetTcHash);
      if (!matches) return v;
      changed = true;
      const enriched = applyDeducedRequirementsToExploreItem(v, bundle);
      return {
        ...enriched,
        title: v.title || enriched.fullJobTitle,
        ...(minQual ? { minimumQualification: minQual } : {}),
        ...(meta?.textHash ? { textHash: meta.textHash } : {}),
        ...(meta?.mandatoryQualifications ? { mandatoryQualifications: meta.mandatoryQualifications } : {}),
        ...(meta?.preferredSkills ? { preferredSkills: meta.preferredSkills } : {}),
      };
    });
    if (changed) {
      persistLiveVacanciesSnapshotDebounced();
    }
  }

  // 2. Persist onto cached Explore companies feed
  if (cacheKey) {
    applyDeductionToCachedSaCompanies(cacheKey, bundle, sourceItem);
  }

  // 3. Persist onto matching employer jobs stored in Firestore / local store
  try {
    const storedJobs = await listDocs<any>('jobs');
    for (const job of storedJobs) {
      const jId = String(job?.jobId || job?.id || '');
      if (!jId) continue;
      const jobTcHash = buildCanonicalVacancyHash(job.title || '', job.companyName || job.company || '');
      const matchesJob =
        (sourceId && jId === sourceId) ||
        (cacheKey && buildExploreDeductionCacheKey(job) === cacheKey) ||
        (targetTcHash && jobTcHash === targetTcHash);
      if (matchesJob) {
        await updateDocRecord('jobs', jId, {
          deducedRequirements: bundle,
          ...(minQual ? { minimumQualification: minQual, educationRequired: minQual } : {}),
          ...(mergedSkills.length > 0 ? { requiredSkills: mergedSkills, skills: mergedSkills } : {}),
          actualFunctionalRole: bundle.actualFunctionalRole,
          roleTwistDetected: Boolean(bundle.roleTwistDetected),
        });
      }
    }
  } catch {
    // Non-fatal persistence sync
  }

  // 4. Persist onto scraped_vacancies store & snapshot
  await applyDeductionToScrapedVacancy(
    {
      id: sourceId || undefined,
      title: sourceTitle || undefined,
      company: sourceCompany || undefined,
      url: sourceUrl || undefined,
    },
    bundle,
    {
      textHash: meta?.textHash,
      extractionMethod: meta?.extractionMethod,
      mandatoryQualifications: meta?.mandatoryQualifications,
      preferredSkills: meta?.preferredSkills,
    }
  ).catch(() => false);
}

registerExploreDeductionListener(async (record, sourceItem) => {
  await persistDeductionToVacancyStores(record.deducedRequirements, sourceItem, {
    cacheKey: record.cacheKey,
    extractionMethod: record.deducedRequirements?.deductionSource === 'llm' ? 'llm' : 'local_rules',
  });
});

registerOfoProfileUpdateListener(async (ofoRecord) => {
  if (!ofoRecord?.profileKey) return;
  if (cachedLiveVacancies?.vacancies?.length) {
    let changed = false;
    cachedLiveVacancies.vacancies = cachedLiveVacancies.vacancies.map((v) => {
      if (buildOccupationalProfileKey(v) === ofoRecord.profileKey) {
        changed = true;
        return {
          ...v,
          extractedParameters: {
            ...ofoRecord.deducedParameters,
            locationDetails: {
              ...ofoRecord.deducedParameters.locationDetails,
              city: String(v.city || ofoRecord.deducedParameters.locationDetails.city),
              province: String(v.province || ofoRecord.deducedParameters.locationDetails.province),
              workType: String(v.workType || ofoRecord.deducedParameters.locationDetails.workType),
            },
          },
        };
      }
      return v;
    });
    if (changed) {
      persistLiveVacanciesSnapshotDebounced();
    }
  }
});

function getCurrentDayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function buildSalaryAndDeductionMeta(params: {
  rawSalary?: string;
  plainDesc?: string;
  title?: string;
  industry?: string;
  city?: string;
  ext: ExtractedVacancyDetails;
}) {
  const sal = extractSalaryIntelligence({
    rawSalary: params.rawSalary,
    plainDesc: params.plainDesc,
    title: params.title,
    industry: params.industry,
    city: params.city,
    actualFunctionalRole: params.ext.deducedRequirements?.actualFunctionalRole,
  });
  return {
    salaryRange: sal.showSalaryOnListing ? sal.verifiedSalaryDisplay || '' : '',
    salaryVerificationStatus: sal.salaryVerificationStatus,
    showSalaryOnListing: sal.showSalaryOnListing,
    verifiedSalaryDisplay: sal.verifiedSalaryDisplay,
    salaryFilterMonthlyZar: sal.salaryFilterMonthlyZar,
    salaryFilterBadgeLabel: sal.salaryFilterBadgeLabel,
    actualFunctionalRole: params.ext.deducedRequirements?.actualFunctionalRole,
    roleTwistDetected: Boolean(params.ext.deducedRequirements?.roleTwistDetected),
    deducedRequirements: params.ext.deducedRequirements,
  };
}

function computeDefaultClosingDate(idSeed: string, urgent?: boolean, indexOffset = 0): string {
  let hash = 0;
  for (let i = 0; i < idSeed.length; i++) {
    hash = (hash * 31 + idSeed.charCodeAt(i)) % 997;
  }
  const daysAhead = urgent
    ? 2 + (hash % 5)
    : 4 + ((hash + indexOffset * 3) % 24);
  const dt = new Date();
  dt.setDate(dt.getDate() + daysAhead);
  return dt.toISOString().slice(0, 10);
}

async function buildOrGetSaVacancyPool(forceRefresh = false): Promise<{
  vacancies: any[];
  fetchedAt: string;
  sources: string[];
  cached: boolean;
}> {
  if (isVacancyFeedCleared()) {
    clearLiveVacanciesCache();
    return {
      vacancies: [],
      fetchedAt: new Date().toISOString(),
      sources: [],
      cached: false,
    };
  }

  const postings = await scrapePublicSectorAndCompanyPortals(forceRefresh);
  if (!forceRefresh && cachedSaVacancyPool && cachedSaVacancyPool.postingsCount === postings.length) {
    return {
      vacancies: cachedSaVacancyPool.vacancies,
      fetchedAt: cachedSaVacancyPool.fetchedAt,
      sources: cachedSaVacancyPool.sources,
      cached: true,
    };
  }

  const vacancies = convertPortalPostingsToVacancies(postings);
  const synced = await attachExploreLlmDeductionsSync(vacancies);
  const ensuredList = synced.map((v) => ensureVacancyHasStoredDeduction(v).item);

  const sources = Array.from(new Set(postings.map((p) => p.portalName).filter(Boolean)));
  const fetchedAt = new Date().toISOString();

  cachedSaVacancyPool = {
    vacancies: ensuredList,
    fetchedAt,
    sources,
    postingsCount: postings.length,
  };

  return {
    vacancies: ensuredList,
    fetchedAt,
    sources,
    cached: !forceRefresh,
  };
}

async function loadEmployerJobsAndApplicantStats(): Promise<{
  employerVacancies: any[];
  applicantStatsMap: Map<string, { totalApplicants: number; avgScore: number; topScore?: number }>;
}> {
  try {
    const [storedJobs, applications] = await Promise.all([
      listDocs<any>('jobs'),
      listDocs<any>('applications'),
    ]);

    const groupedScores = new Map<string, number[]>();
    for (const app of applications) {
      const jid = String(app?.jobId || '').trim();
      if (!jid) continue;
      const sc = typeof app?.aiMatchScore === 'number' && Number.isFinite(app.aiMatchScore)
        ? Math.max(0, Math.min(100, Math.round(app.aiMatchScore)))
        : null;
      if (sc !== null) {
        const list = groupedScores.get(jid) || [];
        list.push(sc);
        groupedScores.set(jid, list);
      }
    }

    const applicantStatsMap = new Map<string, { totalApplicants: number; avgScore: number; topScore?: number }>();
    for (const [jid, scores] of groupedScores.entries()) {
      if (scores.length === 0) continue;
      const sum = scores.reduce((a, b) => a + b, 0);
      applicantStatsMap.set(jid, {
        totalApplicants: scores.length,
        avgScore: Math.round(sum / scores.length),
        topScore: Math.max(...scores),
      });
    }

    const closedJobIds: string[] = [];
    const employerVacancies = storedJobs
      .filter((j) => {
        if (!j) return false;
        if (j.status === 'closed' || isVacancyClosedOrExpired(j)) {
          const jid = String(j.jobId || j.id || '').trim();
          if (jid) closedJobIds.push(jid);
          return false;
        }
        return true;
      })
      .map((j) => {
        const jobId = String(j.jobId || j.id || '');
        const reqSkills = Array.isArray(j.requiredSkills) && j.requiredSkills.length > 0
          ? j.requiredSkills
          : Array.isArray(j.skills)
          ? j.skills
          : [];
        const niceSkills = Array.isArray(j.niceToHaveSkills) ? j.niceToHaveSkills : [];
        return {
          id: jobId,
          title: j.title || 'Open Position',
          company: j.companyName || j.company || 'Hiring Employer',
          recruiterName: j.recruiterName || `${j.companyName || 'Employer'} Recruiting`,
          recruiterRole: j.recruiterRole || 'Talent Acquisition',
          recruiterEmail: j.contactEmail || j.recruiterEmail || '',
          city: j.city || 'Johannesburg',
          province: j.province || 'Gauteng',
          industry: j.industry || 'Business Services',
          workType: j.workType || 'On-site',
          employmentType: j.employmentType || 'Full-time',
          jobLevel: j.jobLevel || 'Mid-level',
          salaryRange: j.salaryRange || 'Market Related (ZAR)',
          experienceRequired: j.experienceRequired || '1-3 years',
          educationRequired: j.educationRequired || 'Matric / Relevant Qualification',
          licenseRequired: j.licenseRequired || 'Not specified',
          skills: reqSkills,
          requiredSkills: reqSkills,
          niceToHaveSkills: niceSkills,
          description: j.description || '',
          responsibilities: Array.isArray(j.responsibilities) ? j.responsibilities : [],
          requirements: Array.isArray(j.requirements) ? j.requirements : reqSkills,
          postedDate: j.postedDate || 'Recently posted',
          closingDate: j.closingDate,
          urgentHire: Boolean(j.urgentHire || j.isFeatured),
          applicationUrl: j.applicationUrl || (j.contactEmail ? `mailto:${j.contactEmail}` : undefined),
          isExternal: false,
          isInternalSpanaJob: true,
          isSouthAfrican: true,
          ...(j.deducedRequirements ? { deducedRequirements: j.deducedRequirements } : {}),
          ...(j.actualFunctionalRole ? { actualFunctionalRole: j.actualFunctionalRole } : {}),
          ...(typeof j.roleTwistDetected === 'boolean' ? { roleTwistDetected: j.roleTwistDetected } : {}),
          ...(j.extractedParameters ? { extractedParameters: j.extractedParameters } : {}),
        };
      });

    const syncedEmployerVacancies = await attachExploreLlmDeductionsSync(employerVacancies);
    const enrichedEmployerVacancies: any[] = [];
    for (const v of syncedEmployerVacancies) {
      const { item, backfilled } = ensureVacancyHasStoredDeduction(v);
      enrichedEmployerVacancies.push(item);
      if (backfilled && item.id) {
        await updateDocRecord('jobs', item.id, {
          deducedRequirements: item.deducedRequirements,
          minimumQualification: item.minimumQualification,
          educationRequired: item.educationRequired,
          requiredSkills: item.skills,
          actualFunctionalRole: item.actualFunctionalRole,
          roleTwistDetected: item.roleTwistDetected,
        }).catch(() => null);
      }
    }

    if (closedJobIds.length > 0) {
      void Promise.allSettled(
        closedJobIds.map((jid) => deleteDocRecord('jobs', jid).catch(() => undefined))
      );
    }
    return { employerVacancies: enrichedEmployerVacancies, applicantStatsMap };
  } catch {
    return { employerVacancies: [], applicantStatsMap: new Map() };
  }
}

function queryAndPaginateVacancies(
  pool: any[],
  params: {
    page?: number;
    limit?: number | 'all';
    q?: string;
    province?: string;
    industry?: string;
    workType?: string;
    jobLevel?: string;
    employmentType?: string;
    salaryRange?: string;
    matchesOnly?: boolean;
    activeOnly?: boolean;
    resume?: any;
    applicantStatsMap?: Map<string, { totalApplicants: number; avgScore: number; topScore?: number }>;
  }
) {
  const searchTerm = String(params.q || '').trim().toLowerCase();
  const province = String(params.province || 'All');
  const industry = String(params.industry || 'All');
  const workType = String(params.workType || 'All');
  const jobLevel = String(params.jobLevel || 'All');
  const employmentType = String(params.employmentType || 'All');
  const salaryRange = String(params.salaryRange || 'All');
  const resume = params.resume;
  const hasResume = Boolean(resume && (isResumeCompleted(resume) || hasAnyMatchingSignals(resume)));
  const matchesOnly = Boolean(params.matchesOnly) && hasResume;

  const provincesSet = new Set<string>();
  const industriesSet = new Set<string>();
  const jobLevelsSet = new Set<string>();
  const employmentTypesSet = new Set<string>();

  for (const v of pool) {
    if (v.province) provincesSet.add(v.province);
    if (v.industry) industriesSet.add(v.industry);
    if (v.jobLevel) jobLevelsSet.add(v.jobLevel);
    if (v.employmentType) employmentTypesSet.add(v.employmentType);
  }

  const activeOnly = Boolean(params.activeOnly);
  const nowMs = Date.now();
  const scoredList: Array<{
    vacancy: any;
    breakdown: ReturnType<typeof scoreVacancyForResume> | null;
    upskillPlan: ReturnType<typeof computeUpskillPlan>;
  }> = [];
  let matchedCountBeforeFacetFilters = 0;
  const seenVacancyHashes = new Set<string>();
  const seenCanonicalUrls = new Set<string>();

  for (const v of pool) {
    if (!v.isInternalSpanaJob && !isDirectJobApplicationUrl(v.applicationUrl)) continue;
    if (!v.isInternalSpanaJob && isInvalidNavigationPage({ jobTitle: v.title, description: v.description, postingUrl: v.applicationUrl, departmentOrCompany: v.company })) continue;

    // Aggressive deduplication by normalized URL and canonical title+company hash
    const normUrl = normalizeCanonicalVacancyUrl(v.applicationUrl);
    const tcHash = buildCanonicalVacancyHash(v.title, v.company);
    if (normUrl && seenCanonicalUrls.has(normUrl)) continue;
    if (seenVacancyHashes.has(tcHash)) continue;
    if (normUrl) seenCanonicalUrls.add(normUrl);
    seenVacancyHashes.add(tcHash);

    const isStillOpen =
      !v.closingDate || new Date(`${String(v.closingDate).slice(0, 10)}T23:59:59`).getTime() >= nowMs;
    if (activeOnly && !isStillOpen) continue;

    // Exclude vacancies marked as unclear requirements from candidate-to-vacancy matching
    const unclearRequirements = isVacancyQualificationUnclear(v);
    if (matchesOnly && unclearRequirements) continue;

    // Pre-scoring sequential binary qualification gate (zero false positives)
    const fastGate = hasResume ? checkSequentialHardGateFast(resume, v) : null;
    if (matchesOnly && fastGate && !fastGate.passed) continue;

    const breakdown = hasResume ? scoreVacancyForResume(resume, v) : null;
    if (breakdown && fastGate && !fastGate.passed) {
      breakdown.score = 0;
      breakdown.isMatch = false;
      breakdown.mandatoryOverrideFlag = true;
      breakdown.qualificationGateHalted = true;
      breakdown.qualificationGateReason = fastGate.failedReasons[0] || breakdown.qualificationGateReason;
      breakdown.assessmentStatus = 'Stopped at Qualification Gate — Qualification Not Met';
      breakdown.classification = 'Low match';
      if (fastGate.failedReasons.length > 0 && !breakdown.missingCriticalGaps.includes(fastGate.failedReasons[0])) {
        breakdown.missingCriticalGaps = [...fastGate.failedReasons, ...breakdown.missingCriticalGaps];
      }
    }
    const hasHardMandatoryFail = Boolean(
      (fastGate && !fastGate.passed) ||
        breakdown?.qualificationGateHalted ||
        (breakdown?.applyFourSections && !breakdown.applyFourSections.prerequisitesPassed) ||
        breakdown?.mandatoryRequirements?.some((mr: any) => mr.category === 'Mandatory' && mr.status === 'Not met')
    );
    const isBestMatch = Boolean(
      !unclearRequirements &&
        (!fastGate || fastGate.passed) &&
        breakdown &&
        breakdown.isMatch &&
        !breakdown.qualificationGateHalted &&
        !hasHardMandatoryFail
    );
    if (isBestMatch) {
      matchedCountBeforeFacetFilters++;
    }

    if (matchesOnly && !isBestMatch) continue;

    if (searchTerm) {
      const hay = `${v.title} ${v.company} ${v.city} ${v.province} ${v.educationRequired || ''} ${v.industry || ''} ${(v.skills || []).join(' ')} ${(v.niceToHaveSkills || []).join(' ')} ${v.description || ''}`.toLowerCase();
      if (!hay.includes(searchTerm)) continue;
    }

    if (province !== 'All' && v.province !== province) continue;

    if (industry !== 'All') {
      if (industry === 'General Worker & Labour') {
        const isGeneral =
          v.industry === 'General Worker & Labour' ||
          (v.jobLevel || '').toLowerCase().includes('general worker') ||
          /\bgeneral worker|cleaner|packer|picker|caretaker|labourer|gardener\b/i.test(v.title);
        if (!isGeneral) continue;
      } else if (v.industry !== industry) {
        continue;
      }
    }

    if (workType !== 'All' && v.workType !== workType) continue;

    if (jobLevel !== 'All') {
      if (jobLevel === 'General Worker') {
        const isGeneralLvl =
          v.jobLevel === 'General Worker' ||
          v.industry === 'General Worker & Labour' ||
          /\bgeneral worker|cleaner|packer|picker|caretaker|labourer\b/i.test(v.title);
        if (!isGeneralLvl) continue;
      } else if (v.jobLevel !== jobLevel) {
        continue;
      }
    }

    if (employmentType !== 'All' && v.employmentType !== employmentType) continue;

    if (salaryRange !== 'All' && !matchesSalaryRange(v.salaryRange, salaryRange, v.salaryFilterMonthlyZar)) continue;

    const upskillPlan = computeUpskillPlan(resume, v, breakdown || undefined);
    const dist = params.applicantStatsMap?.get(String(v.id || ''));

    const NON_SKILL_TAG_RE = /^(gauteng|western cape|kwazulu-natal|eastern cape|limpopo|mpumalanga|free state|north west|northern cape|south africa|public service & government|tech & telecoms|banking & finance|retail & hospitality|multi[- ]?sector|general|employer|department|institution|directorate|hospital|province|centre|center|public administration|public service)$/i;
    const rawMinQualCandidates = [
      v.minimumQualification,
      v.deducedRequirements?.minimumQualification,
      v.deducedRequirements?.academic?.[0]?.concise_label,
      v.deducedRequirements?.academic?.[0]?.qualification_name,
      v.educationRequired,
    ];
    const fallbackMinQual = rawMinQualCandidates
      .map((val) => String(val || '').trim())
      .find(
        (val) =>
          val &&
          !/^(unclear|see posting|relevant qualification|diploma|degree|.*multi[- ]?sector.*)$/i.test(val)
      );
    const vCompanyLower = String(v.company || '').trim().toLowerCase();
    const cleanVSkills = Array.isArray(v.skills)
      ? v.skills.filter(
          (s: unknown) =>
            typeof s === 'string' &&
            s.trim().length >= 2 &&
            s.trim().length <= 60 &&
            !/[.!?]\s+\S/.test(s) &&
            !NON_SKILL_TAG_RE.test(s.trim()) &&
            (!vCompanyLower || s.trim().toLowerCase() !== vCompanyLower)
        )
      : [];

    const computedStructuredSections = v.structuredSections || extractVacancyStructuredSections(v);
    scoredList.push({
      vacancy: {
        ...v,
        ...(fallbackMinQual ? { minimumQualification: fallbackMinQual } : {}),
        skills: cleanVSkills,
        structuredSections: computedStructuredSections,
        ...(dist ? { applicantMatchDistribution: dist } : {}),
        ...(breakdown ? { matchBreakdown: breakdown } : {}),
        upskillPlan,
      },
      breakdown,
      upskillPlan,
    });
  }

  const todayMs = Date.now();
  scoredList.sort((a, b) => {
    const closeStrA = a.vacancy.closingDate;
    const closeStrB = b.vacancy.closingDate;
    const activeA = !closeStrA || new Date(`${closeStrA.slice(0, 10)}T23:59:59`).getTime() >= todayMs ? 1 : 0;
    const activeB = !closeStrB || new Date(`${closeStrB.slice(0, 10)}T23:59:59`).getTime() >= todayMs ? 1 : 0;
    if (activeB !== activeA) return activeB - activeA;

    if (a.breakdown && b.breakdown) {
      // Primary ranking: highest overall compatibility score descending
      const scoreDiff = b.breakdown.score - a.breakdown.score;
      if (scoreDiff !== 0) return scoreDiff;

      const mA = a.breakdown.isMatch ? 1 : 0;
      const mB = b.breakdown.isMatch ? 1 : 0;
      if (mB !== mA) return mB - mA;

      const uA = a.breakdown.qualificationsUnclear ? 1 : 0;
      const uB = b.breakdown.qualificationsUnclear ? 1 : 0;
      if (uA !== uB) return uA - uB;
    }

    const effortDiff = a.upskillPlan.effortRankScore - b.upskillPlan.effortRankScore;
    if (Math.abs(effortDiff) >= 1) return effortDiff;

    const closeA = closeStrA ? new Date(`${closeStrA.slice(0, 10)}T23:59:59`).getTime() : Number.MAX_SAFE_INTEGER;
    const closeB = closeStrB ? new Date(`${closeStrB.slice(0, 10)}T23:59:59`).getTime() : Number.MAX_SAFE_INTEGER;
    return closeA - closeB;
  });

  const total = scoredList.length;
  if (params.limit === 'all') {
    const allItems = scoredList.map((s) => s.vacancy);
    return {
      items: allItems,
      vacancies: allItems,
      total,
      matchedTotal: matchedCountBeforeFacetFilters,
      overallTotal: pool.length,
      page: 1,
      limit: total || 10,
      totalPages: 1,
      facets: {
        provinces: Array.from(provincesSet).sort(),
        industries: Array.from(industriesSet).sort(),
        jobLevels: Array.from(jobLevelsSet),
        employmentTypes: Array.from(employmentTypesSet),
      },
    };
  }

  const limit = Math.max(1, Math.min(50, Number(params.limit) || 10));
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.max(1, Math.min(totalPages, Number(params.page) || 1));
  const start = (safePage - 1) * limit;
  const pageItems = scoredList.slice(start, start + limit).map((s) => s.vacancy);

  return {
    items: pageItems,
    vacancies: pageItems,
    total,
    matchedTotal: matchedCountBeforeFacetFilters,
    overallTotal: pool.length,
    page: safePage,
    limit,
    totalPages,
    facets: {
      provinces: Array.from(provincesSet).sort(),
      industries: Array.from(industriesSet).sort(),
      jobLevels: Array.from(jobLevelsSet),
      employmentTypes: Array.from(employmentTypesSet),
    },
  };
}

async function applyStep4PipelineMatchingToResult(
  result: ReturnType<typeof queryAndPaginateVacancies>,
  allPool: any[],
  params: {
    resume?: any;
    matchesOnly?: boolean;
    page?: number;
    limit?: number | 'all';
    q?: string;
    province?: string;
    industry?: string;
    workType?: string;
    jobLevel?: string;
    employmentType?: string;
    salaryRange?: string;
    activeOnly?: boolean;
    applicantStatsMap?: Map<string, { totalApplicants: number; avgScore: number; topScore?: number }>;
  }
) {
  const resume = params.resume;
  const hasResume = Boolean(resume && (isResumeCompleted(resume) || hasAnyMatchingSignals(resume)));
  if (!hasResume || allPool.length === 0) {
    return result;
  }

  // Extract the user's CV into structured JSON ONCE per CV fingerprint
  const preExtractedCv = await extractCvToJsonOnce(resume);

  // Re-evaluate all filtered candidates using Step 2 Analysis + Step 4 per-requirement Gemini evaluation + deterministic Code tier & ranking
  const q = String(params.q || '').trim().toLowerCase();
  const province = String(params.province || 'All');
  const industry = String(params.industry || 'All');
  const workType = String(params.workType || 'All');
  const jobLevel = String(params.jobLevel || 'All');
  const employmentType = String(params.employmentType || 'All');
  const salaryRange = String(params.salaryRange || 'All');
  const activeOnly = Boolean(params.activeOnly);
  const nowMs = Date.now();

  const seenUrls = new Set<string>();
  const seenHashes = new Set<string>();
  const candidates: any[] = [];

  for (const v of allPool) {
    const normUrl = normalizeCanonicalVacancyUrl(v.sourceUrl || v.applicationUrl || '');
    const tcHash = buildCanonicalVacancyHash(v.title, v.company);
    if (normUrl && seenUrls.has(normUrl)) continue;
    if (seenHashes.has(tcHash)) continue;
    if (normUrl) seenUrls.add(normUrl);
    seenHashes.add(tcHash);

    const isStillOpen =
      !v.closingDate || new Date(`${String(v.closingDate).slice(0, 10)}T23:59:59`).getTime() >= nowMs;
    if (activeOnly && !isStillOpen) continue;

    if (q) {
      const hay = `${v.title} ${v.company} ${v.city} ${v.province} ${v.educationRequired || ''} ${v.industry || ''} ${(v.skills || []).join(' ')} ${v.description || ''}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    if (province !== 'All' && v.province !== province) continue;
    if (industry !== 'All' && v.industry !== industry) continue;
    if (workType !== 'All' && v.workType !== workType) continue;
    if (jobLevel !== 'All' && v.jobLevel !== jobLevel) continue;
    if (employmentType !== 'All' && v.employmentType !== employmentType) continue;
    if (salaryRange !== 'All' && !matchesSalaryRange(v.salaryRange, salaryRange, v.salaryFilterMonthlyZar)) continue;

    candidates.push(v);
  }

  const enrichedWithMatch = await Promise.all(
    candidates.map(async (v) => {
      const analysis =
        v.analysis && Array.isArray(v.analysis.requirements)
          ? v.analysis
          : await analyzeVacancyOnce({
              originalText:
                v.originalText ||
                `${v.title}\n${v.company}\n${v.city}, ${v.province}\n${v.description}\n${(v.requirements || []).join('\n')}`,
              sourceUrl: v.sourceUrl || v.applicationUrl || `internal://${v.id}`,
              fallbackTitle: v.title,
              fallbackEmployer: v.company,
              fallbackLocation: `${v.city || ''}, ${v.province || ''}`.replace(/^,\s*|,\s*$/g, ''),
              fallbackClosingDate: v.closingDate || undefined,
            });

      const baseBreakdown = scoreVacancyForResume(resume, v);

      const pipelineMatch = await matchCvAgainstVacancyPipeline({
        resume,
        analysis,
        preExtractedCv,
        qualificationGatePrecheck: {
          halted: Boolean(baseBreakdown.qualificationGateHalted),
          reason: baseBreakdown.qualificationGateReason,
          requiredLabel: v.minimumQualification || v.educationRequired,
        },
      });

      const gateHalted = Boolean(
        pipelineMatch.qualificationGateHalted ||
          baseBreakdown.qualificationGateHalted ||
          (baseBreakdown.applyFourSections && !baseBreakdown.applyFourSections.prerequisitesPassed)
      );
      const gateReason =
        baseBreakdown.qualificationGateReason ||
        pipelineMatch.qualificationGateReason ||
        (gateHalted ? 'Required prerequisite qualification or compliance not met.' : undefined);

      const dist = params.applicantStatsMap?.get(String(v.id || ''));
      const upskillPlan = computeUpskillPlan(resume, v, baseBreakdown || undefined);
      const computedStructuredSections =
        v.structuredSections || baseBreakdown.structuredSections || extractVacancyStructuredSections(v);
      const finalScore = gateHalted
        ? 0
        : baseBreakdown.applyFourSections?.vacancyProfileComparison?.totalScore ??
          baseBreakdown.applyFourSections?.totalScore ??
          baseBreakdown.score;
      const isQualifiedMatch = !gateHalted && finalScore >= 50;

      const syncedPipelineMatch = {
        ...pipelineMatch,
        sharePercentage: finalScore,
        shareMet: finalScore / 100,
        tier: gateHalted ? ('Not yet qualified' as const) : ('Qualified' as const),
        qualificationGateHalted: gateHalted,
        ...(gateReason ? { qualificationGateReason: gateReason } : {}),
      };

      return {
        ...v,
        analysis,
        structuredSections: computedStructuredSections,
        pipelineMatch: syncedPipelineMatch,
        ...(dist ? { applicantMatchDistribution: dist } : {}),
        matchBreakdown: {
          ...baseBreakdown,
          score: finalScore,
          isMatch: isQualifiedMatch,
          qualificationGateHalted: gateHalted,
          ...(gateReason ? { qualificationGateReason: gateReason } : {}),
          ...(gateHalted
            ? { assessmentStatus: 'Stopped at Prerequisites Gate — Requirement Not Met' }
            : {}),
          structuredSections: computedStructuredSections,
          missingCriticalGaps: gateHalted
            ? [gateReason || 'Prerequisite not met']
            : baseBreakdown.missingCriticalGaps,
        },
        upskillPlan,
      };
    })
  );

  // Exclude prerequisite-failed vacancies when matchesOnly is true, and always rank highest score descending
  const filteredMatches = params.matchesOnly
    ? enrichedWithMatch.filter(
        (item) => !item.matchBreakdown?.qualificationGateHalted && item.matchBreakdown?.isMatch
      )
    : enrichedWithMatch;

  filteredMatches.sort((a, b) => {
    const scoreA = a.matchBreakdown?.score ?? 0;
    const scoreB = b.matchBreakdown?.score ?? 0;
    if (scoreB !== scoreA) return scoreB - scoreA;
    const gA = a.matchBreakdown?.qualificationGateHalted ? 0 : 1;
    const gB = b.matchBreakdown?.qualificationGateHalted ? 0 : 1;
    return gB - gA;
  });

  const qualifiedOrPossible = filteredMatches.filter(
    (v) => !v.matchBreakdown?.qualificationGateHalted && v.matchBreakdown?.isMatch
  ).length;

  const total = filteredMatches.length;
  if (params.limit === 'all') {
    return {
      ...result,
      items: filteredMatches,
      vacancies: filteredMatches,
      total,
      matchedTotal: qualifiedOrPossible,
      overallTotal: allPool.length,
      page: 1,
      limit: total || 10,
      totalPages: 1,
    };
  }

  const limit = Math.max(1, Math.min(50, Number(params.limit) || 10));
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.max(1, Math.min(totalPages, Number(params.page) || 1));
  const start = (safePage - 1) * limit;
  const pageItems = filteredMatches.slice(start, start + limit);

  return {
    ...result,
    items: pageItems,
    vacancies: pageItems,
    total,
    matchedTotal: qualifiedOrPossible,
    overallTotal: allPool.length,
    page: safePage,
    limit,
    totalPages,
  };
}

app.get('/api/vacancies/live', async (req, res) => {
  const forceRefresh = req.query.refresh === 'true';
  const [poolResult, { employerVacancies, applicantStatsMap }] = await Promise.all([
    buildOrGetSaVacancyPool(forceRefresh),
    loadEmployerJobsAndApplicantStats(),
  ]);
  const combinedPool = [...employerVacancies, ...poolResult.vacancies];
  const rawLimit = req.query.limit;
  const limit: number | 'all' =
    rawLimit === 'all' ? 'all' : rawLimit ? Math.max(1, Math.min(50, Number(rawLimit) || 10)) : 10;

  const result = queryAndPaginateVacancies(combinedPool, {
    page: req.query.page ? Number(req.query.page) : 1,
    limit,
    q: typeof req.query.q === 'string' ? req.query.q : '',
    province: typeof req.query.province === 'string' ? req.query.province : 'All',
    industry: typeof req.query.industry === 'string' ? req.query.industry : 'All',
    workType: typeof req.query.workType === 'string' ? req.query.workType : 'All',
    jobLevel: typeof req.query.jobLevel === 'string' ? req.query.jobLevel : 'All',
    employmentType: typeof req.query.employmentType === 'string' ? req.query.employmentType : 'All',
    salaryRange: typeof req.query.salaryRange === 'string' ? req.query.salaryRange : 'All',
    applicantStatsMap,
  });

  return res.json({
    ...result,
    fetchedAt: poolResult.fetchedAt,
    sources: poolResult.sources,
    cached: poolResult.cached,
  });
});

app.post('/api/vacancies/live', async (req, res) => {
  const body = req.body || {};
  const forceRefresh = Boolean(body.refresh);
  const [poolResult, { employerVacancies, applicantStatsMap }] = await Promise.all([
    buildOrGetSaVacancyPool(forceRefresh),
    loadEmployerJobsAndApplicantStats(),
  ]);
  const combinedPool = [...employerVacancies, ...poolResult.vacancies];
  const limit: number | 'all' =
    body.limit === 'all' ? 'all' : body.limit ? Math.max(1, Math.min(50, Number(body.limit) || 10)) : 10;

  const baseResult = queryAndPaginateVacancies(combinedPool, {
    page: body.page ? Number(body.page) : 1,
    limit,
    q: typeof body.q === 'string' ? body.q : '',
    province: typeof body.province === 'string' ? body.province : 'All',
    industry: typeof body.industry === 'string' ? body.industry : 'All',
    workType: typeof body.workType === 'string' ? body.workType : 'All',
    jobLevel: typeof body.jobLevel === 'string' ? body.jobLevel : 'All',
    employmentType: typeof body.employmentType === 'string' ? body.employmentType : 'All',
    salaryRange: typeof body.salaryRange === 'string' ? body.salaryRange : 'All',
    matchesOnly: Boolean(body.matchesOnly),
    activeOnly: Boolean(body.activeOnly),
    resume: body.resume,
    applicantStatsMap,
  });

  const finalResult = await applyStep4PipelineMatchingToResult(baseResult, combinedPool, {
    resume: body.resume,
    matchesOnly: Boolean(body.matchesOnly),
    page: body.page ? Number(body.page) : 1,
    limit,
    q: typeof body.q === 'string' ? body.q : '',
    province: typeof body.province === 'string' ? body.province : 'All',
    industry: typeof body.industry === 'string' ? body.industry : 'All',
    workType: typeof body.workType === 'string' ? body.workType : 'All',
    jobLevel: typeof body.jobLevel === 'string' ? body.jobLevel : 'All',
    employmentType: typeof body.employmentType === 'string' ? body.employmentType : 'All',
    salaryRange: typeof body.salaryRange === 'string' ? body.salaryRange : 'All',
    activeOnly: Boolean(body.activeOnly),
    applicantStatsMap,
  });

  return res.json({
    ...finalResult,
    fetchedAt: poolResult.fetchedAt,
    sources: poolResult.sources,
    cached: poolResult.cached,
  });
});

app.get('/api/upskill/courses', async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === 'true';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const industry = typeof req.query.industry === 'string' ? req.query.industry.trim() : 'All';
    const credentialType = typeof req.query.credentialType === 'string' ? req.query.credentialType.trim() : 'All';

    const feed = await scrapeWebCourseAdverts(forceRefresh);
    const filtered = feed.courses.filter((c) => {
      if (industry !== 'All' && c.industry !== 'General' && c.industry.toLowerCase() !== industry.toLowerCase()) {
        return false;
      }
      if (credentialType !== 'All' && c.credentialType.toLowerCase() !== credentialType.toLowerCase()) {
        return false;
      }
      if (q) {
        const hay = `${c.title} ${c.providerOrBody} ${c.nqfLevel} ${c.targetGap} ${c.industry}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return res.json({
      items: filtered,
      courses: filtered,
      total: filtered.length,
      fetchedAt: feed.fetchedAt,
      scrapeMode: feed.scrapeMode,
      sources: feed.sources,
      groundingUrls: feed.groundingUrls,
    });
  } catch (err: any) {
    return res.status(502).json({ error: err?.message || 'Unable to scrape course adverts right now.' });
  }
});

app.post('/api/upskill/courses', async (req, res) => {
  try {
    const body = req.body || {};
    const forceRefresh = Boolean(body.refresh);
    const q = typeof body.q === 'string' ? body.q.trim().toLowerCase() : '';
    const industry = typeof body.industry === 'string' ? body.industry.trim() : 'All';
    const credentialType = typeof body.credentialType === 'string' ? body.credentialType.trim() : 'All';

    const feed = await scrapeWebCourseAdverts(forceRefresh);
    const filtered = feed.courses.filter((c) => {
      if (industry !== 'All' && c.industry !== 'General' && c.industry.toLowerCase() !== industry.toLowerCase()) {
        return false;
      }
      if (credentialType !== 'All' && c.credentialType.toLowerCase() !== credentialType.toLowerCase()) {
        return false;
      }
      if (q) {
        const hay = `${c.title} ${c.providerOrBody} ${c.nqfLevel} ${c.targetGap} ${c.industry}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return res.json({
      items: filtered,
      courses: filtered,
      total: filtered.length,
      fetchedAt: feed.fetchedAt,
      scrapeMode: feed.scrapeMode,
      sources: feed.sources,
      groundingUrls: feed.groundingUrls,
    });
  } catch (err: any) {
    return res.status(502).json({ error: err?.message || 'Unable to scrape course adverts right now.' });
  }
});

app.get('/api/companies/vacancies', async (_req, res) => {
  try {
    const { employerVacancies } = await loadEmployerJobsAndApplicantStats();
    return res.json({ vacancies: employerVacancies });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Unable to load company vacancies.' });
  }
});

app.post('/api/companies/vacancies', async (req, res) => {
  try {
    const { companyId, recruiterCode, vacancy } = req.body || {};
    if (!vacancy || !vacancy.title || !vacancy.companyName) {
      return res.status(400).json({ error: 'Please provide both job title and company name.' });
    }
    const nowIso = new Date().toISOString();
    const jobId = `emp-job-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const requiredSkills = Array.isArray(vacancy.requiredSkills) && vacancy.requiredSkills.length > 0
      ? vacancy.requiredSkills.map((s: unknown) => String(s || '').trim()).filter(Boolean)
      : Array.isArray(vacancy.skills)
      ? vacancy.skills.map((s: unknown) => String(s || '').trim()).filter(Boolean)
      : [];
    const niceToHaveSkills = Array.isArray(vacancy.niceToHaveSkills)
      ? vacancy.niceToHaveSkills.map((s: unknown) => String(s || '').trim()).filter(Boolean)
      : [];

    const doc = {
      jobId,
      companyId: String(vacancy.companyId || companyId || `comp-${Date.now()}`),
      ownerUid: String(recruiterCode || vacancy.companyId || 'employer'),
      companyName: String(vacancy.companyName).trim(),
      title: String(vacancy.title).trim(),
      city: String(vacancy.city || vacancy.province || 'Johannesburg').trim(),
      province: String(vacancy.province || 'Gauteng').trim(),
      industry: String(vacancy.industry || 'Business Services').trim(),
      workType: vacancy.workType === 'Remote' || vacancy.workType === 'Hybrid' ? vacancy.workType : 'On-site',
      employmentType: String(vacancy.employmentType || 'Full-time'),
      jobLevel: String(vacancy.jobLevel || 'Mid-level'),
      salaryRange: String(vacancy.salaryRange || 'Market Related (ZAR)'),
      closingDate: vacancy.closingDate ? String(vacancy.closingDate) : undefined,
      experienceRequired: String(vacancy.experienceRequired || '0-2 years'),
      educationRequired: String(vacancy.educationRequired || 'Matric / Relevant Qualification'),
      licenseRequired: String(vacancy.licenseRequired || 'Not specified'),
      skills: requiredSkills,
      requiredSkills,
      niceToHaveSkills,
      description: String(vacancy.description || '').trim(),
      responsibilities: Array.isArray(vacancy.responsibilities) ? vacancy.responsibilities : [],
      requirements: Array.isArray(vacancy.requirements) ? vacancy.requirements : [],
      contactEmail: String(vacancy.contactEmail || '').trim(),
      postedDate: 'Just now',
      isFeatured: true,
      status: 'open',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const { item: enrichedDoc } = ensureVacancyHasStoredDeduction(doc);
    await setDocRecord('jobs', jobId, enrichedDoc);
    return res.status(201).json({
      ok: true,
      vacancy: {
        ...enrichedDoc,
        id: jobId,
        company: enrichedDoc.companyName,
        isExternal: false,
        isInternalSpanaJob: true,
      },
    });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Failed to publish company vacancy.' });
  }
});

const DATA_DIR = path.resolve(__dirname, '.data');

// Companies Tab Live Feed Endpoints (Active SA Hiring & Training + Apply vacancies under Hiring, paginated per page)
app.get('/api/companies/phalabo', async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === 'true';
    const catalog = await scrapePhalaboSolutions(forceRefresh);
    return res.json(catalog);
  } catch (err: any) {
    return res.status(502).json({ error: err?.message || 'Unable to load Phalabo Business Solutions.' });
  }
});

const handleExploreVacanciesRequest = async (req: express.Request, res: express.Response) => {
  try {
    const forceRefresh = req.query.refresh === 'true';
    const typeFilter = typeof req.query.type === 'string' ? req.query.type.trim().toLowerCase() : 'all';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const province = typeof req.query.province === 'string' ? req.query.province.trim() : 'All';
    const industry = typeof req.query.industry === 'string' ? req.query.industry.trim() : 'All';
    const salaryRange = typeof req.query.salaryRange === 'string' ? req.query.salaryRange.trim() : 'All';
    const rawLimit = req.query.limit;
    const limit: number | 'all' =
      rawLimit === 'all' ? 'all' : rawLimit ? Math.max(1, Math.min(50, Number(rawLimit) || 10)) : 10;

    const [feed, poolResult] = await Promise.all([
      fetchSouthAfricanHiringAndTraining(forceRefresh),
      buildOrGetSaVacancyPool(forceRefresh),
    ]);

    // Convert Apply jobs into Explore Hiring items so every job in Apply appears under Hiring in Explore
    const applyHiringItems = poolResult.vacancies.map((v: any) => ({
      id: `apply-${v.id}`,
      companyName: v.company,
      type: 'Hiring' as const,
      industry: v.industry || 'General',
      province: v.province || 'South Africa',
      city: v.city || 'South Africa',
      workType: v.workType || 'On-site',
      employmentType: v.employmentType || 'Not specified',
      ...(v.referenceNumber ? { referenceNumber: v.referenceNumber } : {}),
      ...(v.department ? { department: v.department } : {}),
      ...(v.institution ? { institution: v.institution } : {}),
      ...(v.directorate ? { directorate: v.directorate } : {}),
      ...(v.numberOfPosts ? { numberOfPosts: v.numberOfPosts } : {}),
      ...(v.advantageousRequirements?.length ? { advantageousRequirements: v.advantageousRequirements } : {}),
      ...(v.notes?.length ? { notes: v.notes } : {}),
      ...(v.enquiries ? { enquiries: v.enquiries } : {}),
      ...(v.contradictions?.length ? { contradictions: v.contradictions } : {}),
      jobLevel: v.jobLevel,
      fullJobTitle: v.analysis?.job_title || v.title,
      programmeTitle: v.analysis?.job_title || v.title,
      description: v.description || '',
      eligibility:
        [v.minimumQualification || v.educationRequired, v.experienceRequired].filter(Boolean).join(' · ') || 'See role requirements',
      minimumQualification:
        v.minimumQualification ||
        v.deducedRequirements?.minimumQualification ||
        v.deducedRequirements?.academic?.[0]?.concise_label ||
        v.deducedRequirements?.academic?.[0]?.qualification_name ||
        v.educationRequired,
      educationRequired: v.minimumQualification || v.educationRequired,
      experienceRequired: v.experienceRequired,
      licenseRequired: v.licenseRequired,
      qualificationsUnclear: v.qualificationsUnclear,
      skills: Array.isArray(v.skills) ? v.skills : [],
      requirements: Array.isArray(v.requirements) ? v.requirements : [],
      responsibilities: Array.isArray(v.responsibilities) ? v.responsibilities : [],
      deducedRequirements: v.deducedRequirements,
      actualFunctionalRole: v.actualFunctionalRole,
      roleTwistDetected: v.roleTwistDetected,
      stipendOrSalary: v.showSalaryOnListing === false ? '' : v.verifiedSalaryDisplay || v.salaryRange || '',
      salaryVerificationStatus: v.salaryVerificationStatus,
      salaryFilterMonthlyZar: v.salaryFilterMonthlyZar,
      salaryFilterBadgeLabel: v.salaryFilterBadgeLabel,
      showSalaryOnListing: v.showSalaryOnListing,
      verifiedSalaryDisplay: v.verifiedSalaryDisplay,
      applicationUrl: v.sourceUrl || v.applicationUrl || '',
      sourceUrl: v.sourceUrl || v.applicationUrl || '',
      originalText: v.originalText || v.description || '',
      analysis: v.analysis,
      sourceName: v.jobLevel || v.employmentType || 'Manual Scrape',
      updatedAt: v.postedDate || 'Recent',
      closingDate: v.analysis?.closing_date || v.closingDate,
      urgentHire: Boolean(v.urgentHire),
    }));

    const seen = new Set<string>();
    const combinedRaw: any[] = [];
    const NON_SKILL_TAG_RE = /^(gauteng|western cape|kwazulu-natal|eastern cape|limpopo|mpumalanga|free state|north west|northern cape|south africa|public service & government|tech & telecoms|banking & finance|retail & hospitality|multi[- ]?sector|general|employer|department|institution|directorate|hospital|province|centre|center|public administration|public service)$/i;
    const GENERIC_EXPLORE_TITLE_RE = /^(current\s+roles?|open\s+roles?|graduate\s+bursar(?:y|ies)|bursaries|view\s+all(?:\s+jobs)?|latest\s+jobs?|featured\s+jobs?|vacancies|careers|home)$/i;
    const STALE_EXPLORE_QUAL_RE = /^(requirements specified below|see posting|unclear|national diploma|diploma|degree|relevant qualification|national diploma in (?:public service & government|business & operations|administration & operations|business operations)|honours \/ postgraduate qualification in public service & government|.*multi[- ]?sector.*)$/i;
    const isNoisyRawTitleQual = (q: string) =>
      /\b(?:national\s+diploma|bachelor'?s\s+degree|honours\s*\/\s*postgraduate\s+degree)\s+in\s+[A-Z]{4,}(?:\s+[A-Z-]{2,})+/i.test(q) &&
      /\bin\s+[A-Z]{4,}(?:\s+[A-Z-]{2,})+/.test(q);
    for (const item of [...applyHiringItems, ...feed.items]) {
      const anyItem = item as Record<string, any>;
      const titleClean = String(anyItem.fullJobTitle || anyItem.programmeTitle || anyItem.title || '').trim();
      if (!titleClean || GENERIC_EXPLORE_TITLE_RE.test(titleClean)) continue;
      if (anyItem.type === 'Hiring' && !isDirectJobApplicationUrl(anyItem.applicationUrl)) continue;
      const key = `${anyItem.type}::${String(anyItem.companyName || '').toLowerCase().trim()}::${titleClean.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const itemEmployerLower = String(anyItem.companyName || '').trim().toLowerCase();
      const cleanedSkills = Array.isArray(anyItem.skills)
        ? anyItem.skills.filter(
            (s: unknown) =>
              typeof s === 'string' &&
              s.trim().length >= 2 &&
              s.trim().length <= 60 &&
              !/[.!?]\s+\S/.test(s) &&
              !NON_SKILL_TAG_RE.test(s.trim()) &&
              (!itemEmployerLower || s.trim().toLowerCase() !== itemEmployerLower)
          )
        : [];
      const pickCleanQual = (val: unknown): string => {
        const s = String(val || '').trim();
        if (!s || STALE_EXPLORE_QUAL_RE.test(s) || isNoisyRawTitleQual(s)) return '';
        return s;
      };
      let cleanedMinQual =
        pickCleanQual(anyItem.minimumQualification) ||
        pickCleanQual(anyItem.deducedRequirements?.minimumQualification) ||
        pickCleanQual(anyItem.educationRequired) ||
        '';
      if (!cleanedMinQual && !anyItem.analysis) {
        const corpusForDisc = `${titleClean} ${anyItem.description || ''} ${(anyItem.requirements || []).join(' ')}`;
        const curRaw = String(anyItem.minimumQualification || anyItem.educationRequired || '').trim();
        const hasExplicitLevelHint = /\b(degree|bachelor|bcom|bsc|beng|llb|honours|masters|postgrad|pgdip|certificate|nated|diploma|ndip|matric|grade\s*12|nsc|r\.?425)\b/i.test(
          curRaw
        );
        if (hasExplicitLevelHint) {
          const disc = inferSpecificDisciplineLabel(corpusForDisc);
          if (disc) {
            if (/degree|bachelor|bcom|bsc|beng|llb/i.test(curRaw)) {
              cleanedMinQual = `Bachelor's Degree in ${disc}`;
            } else if (/honours|masters|postgrad|pgdip/i.test(curRaw)) {
              cleanedMinQual = `Honours / Postgraduate Degree in ${disc}`;
            } else if (/certificate|nated/i.test(curRaw)) {
              cleanedMinQual = `Higher Certificate in ${disc}`;
            } else if (/diploma|ndip|r\.?425/i.test(curRaw)) {
              const sancTag = /\b(nurs|midwife|sanc)\b/i.test(corpusForDisc) ? ' + SANC Registration' : '';
              cleanedMinQual = `National Diploma in ${disc}${sancTag}`;
            }
          }
        }
      }
      combinedRaw.push({
        ...anyItem,
        minimumQualification: cleanedMinQual,
        ...(anyItem.educationRequired && (STALE_EXPLORE_QUAL_RE.test(String(anyItem.educationRequired).trim()) || isNoisyRawTitleQual(String(anyItem.educationRequired)))
          ? { educationRequired: cleanedMinQual }
          : {}),
        skills: cleanedSkills,
      });
    }

    // Merge cached LLM whole-title + body-weighed deductions onto every Explore listing and guarantee stored deterministic bundle
    const combined = (await attachExploreLlmDeductionsSync(combinedRaw)).map((item) => {
      const itemEmployerLower = String(item.companyName || '').trim().toLowerCase();
      const cleaned = {
        ...item,
        skills: Array.isArray(item.skills)
          ? item.skills.filter(
              (s: unknown) =>
                typeof s === 'string' &&
                s.trim().length >= 2 &&
                s.trim().length <= 60 &&
                !/[.!?]\s+\S/.test(s) &&
                !NON_SKILL_TAG_RE.test(s.trim()) &&
                (!itemEmployerLower || s.trim().toLowerCase() !== itemEmployerLower)
            )
          : [],
      };
      return ensureVacancyHasStoredDeduction(cleaned).item;
    });

    const industriesSet = new Set<string>();
    const provincesSet = new Set<string>();
    let hiringCount = 0;
    let trainingCount = 0;
    for (const item of combined) {
      if (item.industry) industriesSet.add(item.industry);
      if (item.province) provincesSet.add(item.province);
      if (item.type === 'Hiring') hiringCount++;
      else trainingCount++;
    }

    const filtered = combined
      .filter((item) => {
        if (typeFilter === 'hiring' && item.type !== 'Hiring') return false;
        if (typeFilter === 'training' && item.type !== 'Training & Learnership') return false;
        // 'vacancies', 'opportunities', 'all' include all merged vacancy & learnership listings
        if (q) {
          const altPhrasings = Array.isArray(item.deducedRequirements?.alternativePhrasings)
            ? item.deducedRequirements.alternativePhrasings.join(' ')
            : '';
          const hay = `${item.companyName} ${item.fullJobTitle || ''} ${item.programmeTitle} ${item.actualFunctionalRole || ''} ${altPhrasings} ${item.description} ${item.industry} ${item.city} ${item.province}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        if (province !== 'All' && !String(item.province || '').toLowerCase().includes(province.toLowerCase())) {
          return false;
        }
        if (industry !== 'All' && String(item.industry || '').toLowerCase() !== industry.toLowerCase()) {
          return false;
        }
        if (salaryRange !== 'All' && !matchesSalaryRange(item.stipendOrSalary, salaryRange, item.salaryFilterMonthlyZar)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const nowMid = new Date().setHours(0, 0, 0, 0);
        const parseDateTs = (raw?: string | null): number | null => {
          const str = String(raw || '').trim();
          if (!str) return null;
          const iso = new Date(`${str.slice(0, 10)}T12:00:00`).getTime();
          if (Number.isFinite(iso)) return iso;
          const fallback = Date.parse(str);
          return Number.isFinite(fallback) ? fallback : null;
        };
        const tsA = parseDateTs(a.closingDate || a.analysis?.closing_date);
        const tsB = parseDateTs(b.closingDate || b.analysis?.closing_date);
        // Bucket 0: active upcoming/today (sorted soonest first)
        // Bucket 1: no closing date specified
        // Bucket 2: closed/past closing date (sorted most recently closed first)
        const bucketA = tsA === null ? 1 : tsA >= nowMid ? 0 : 2;
        const bucketB = tsB === null ? 1 : tsB >= nowMid ? 0 : 2;
        if (bucketA !== bucketB) return bucketA - bucketB;
        if (bucketA === 0 && tsA !== null && tsB !== null) return tsA - tsB;
        if (bucketA === 2 && tsA !== null && tsB !== null) return tsB - tsA;
        return String(a.programmeTitle || a.fullJobTitle || '').localeCompare(
          String(b.programmeTitle || b.fullJobTitle || '')
        );
      });

    const total = filtered.length;
    if (limit === 'all') {
      return res.json({
        items: filtered,
        total,
        allCount: combined.length,
        vacanciesCount: combined.length,
        opportunitiesCount: combined.length,
        hiringCount,
        trainingCount,
        page: 1,
        limit: total || 10,
        totalPages: 1,
        facets: {
          industries: Array.from(industriesSet).sort(),
          provinces: Array.from(provincesSet).sort(),
        },
        fetchedAt: feed.fetchedAt,
        scrapeMode: feed.scrapeMode,
        groundingUrls: feed.groundingUrls,
      });
    }

    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.max(1, Math.min(totalPages, Number(req.query.page) || 1));
    const start = (safePage - 1) * limit;
    const pageItems = filtered.slice(start, start + limit);

    return res.json({
      items: pageItems,
      total,
      allCount: combined.length,
      vacanciesCount: combined.length,
      opportunitiesCount: combined.length,
      hiringCount,
      trainingCount,
      page: safePage,
      limit,
      totalPages,
      facets: {
        industries: Array.from(industriesSet).sort(),
        provinces: Array.from(provincesSet).sort(),
      },
      fetchedAt: feed.fetchedAt,
      scrapeMode: feed.scrapeMode,
      groundingUrls: feed.groundingUrls,
    });
  } catch (err: any) {
    return res.status(502).json({ error: err?.message || 'Unable to fetch SA hiring and training feed.' });
  }
};

app.get('/api/companies/hiring-training', handleExploreVacanciesRequest);
app.get('/api/explore/vacancies', handleExploreVacanciesRequest);

function sanitizePublicBioText(raw?: string): string {
  return String(raw || '')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '')
    .replace(/(?:\+27|0)\s*\d{2}[\s\-]?\d{3}[\s\-]?\d{4}/g, '')
    .replace(/\b\d{13}\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}



function formatShortLicenceForExplore(raw?: string): string {
  const s = String(raw || '').trim();
  if (!s || /none|no\s+driv/i.test(s)) return '';
  const hasPrdp = /\b(prdp|pdp)\b/i.test(s);
  if (/14|ec/i.test(s)) return hasPrdp ? 'Code 14/EC + PrDP' : 'Code 14/EC';
  if (/10|c1/i.test(s)) return hasPrdp ? 'Code 10/C1 + PrDP' : 'Code 10/C1';
  if (/eb\b/i.test(s)) return hasPrdp ? 'Code 8/EB + PrDP' : 'Code 8/EB';
  if (/8|\bb\b/i.test(s)) return hasPrdp ? 'Code 8/B + PrDP' : 'Code 8/B';
  if (/code\s*a|motorcycle/i.test(s)) return 'Code A';
  if (/learner/i.test(s)) return "Learner's Licence";
  return s.replace(/\([^)]*\)/g, '').trim();
}

function extractPublicSkillsList(skillsRaw: any): string[] {
  if (Array.isArray(skillsRaw)) {
    return Array.from(new Set(skillsRaw.map((s) => String(s || '').trim()).filter(Boolean))).slice(0, 12);
  }
  if (skillsRaw && typeof skillsRaw === 'object') {
    const combined = [
      ...(Array.isArray(skillsRaw.technical) ? skillsRaw.technical : []),
      ...(Array.isArray(skillsRaw.tools) ? skillsRaw.tools : []),
      ...(Array.isArray(skillsRaw.soft) ? skillsRaw.soft : []),
      ...Object.keys(skillsRaw.levels && typeof skillsRaw.levels === 'object' ? skillsRaw.levels : {}),
    ];
    return Array.from(new Set(combined.map((s) => String(s || '').trim()).filter(Boolean))).slice(0, 12);
  }
  return [];
}

function formatTitleCaseName(raw?: string): string {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  return clean
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function validateSafeExternalUrl(raw?: string): string | undefined {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return undefined;
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const u = new URL(withProto);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
  } catch {
    return undefined;
  }
  return undefined;
}

const handleExplorePeopleRequest = async (req: express.Request, res: express.Response) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const province = typeof req.query.province === 'string' ? req.query.province.trim() : 'All';
    const rawLimit = req.query.limit;
    const limit: number | 'all' =
      rawLimit === 'all' ? 'all' : rawLimit ? Math.max(1, Math.min(50, Number(rawLimit) || 10)) : 10;

    const allUsers = await listDocs<any>('users');
    const peopleCards = allUsers
      .filter((u) => u && u.role !== 'admin')
      .map((u) => {
        const resume = u?.savedProgress?.resume && typeof u.savedProgress.resume === 'object'
          ? u.savedProgress.resume
          : {};
        const pInfo = resume.personalInfo && typeof resume.personalInfo === 'object'
          ? resume.personalInfo
          : {};
        const displayName = formatTitleCaseName(
          pInfo.fullName || u.fullName || ''
        );
        const experiences = Array.isArray(resume.experience) ? resume.experience : [];
        const educations = Array.isArray(resume.education) ? resume.education : [];

        const latestExpRole = experiences[0]?.role ? String(experiences[0].role).trim() : '';
        const headline = String(
          pInfo.title || latestExpRole || 'Registered South African Professional'
        ).trim();

        const city = String(pInfo.city || '').trim() || 'South Africa';
        const inferredProvince = inferSaProvinceFromLocation(`${city} ${String(pInfo.location || '')}`) || 'South Africa';

        const rankedEducation = [...educations].sort((a, b) => {
          const scoreLvl = (e: any) => {
            const txt = `${e?.level || ''} ${e?.highestLevelObtained || ''} ${e?.degree || ''}`.toLowerCase();
            if (/post\s*grad|honours|master|phd|doctor/i.test(txt)) return 5;
            if (/university|degree|bachelor|bcom|bsc|beng|llb/i.test(txt)) return 4;
            if (/diploma|nated|n[4-6]|ncv|tertiary|higher certificate/i.test(txt)) return 3;
            if (/high school|matric|grade\s*12/i.test(txt)) return 2;
            return 1;
          };
          return scoreLvl(b) - scoreLvl(a);
        });
        const topEdu = rankedEducation[0];
        const highestQualification = topEdu
          ? String(topEdu.highestLevelObtained || topEdu.degree || topEdu.level || '').trim()
          : '';
        const institution = topEdu ? String(topEdu.institution || '').trim() : '';

        const skills = extractPublicSkillsList(resume.skills);
        const certifications = Array.from(
          new Set([
            ...(Array.isArray(resume.certificationsGeneral) ? resume.certificationsGeneral : []),
            ...(Array.isArray(resume.certificationsTools) ? resume.certificationsTools : []),
            ...(Array.isArray(resume.certificationsWorkplace) ? resume.certificationsWorkplace : []),
            ...(Array.isArray(resume.certifications) ? resume.certifications : []),
            ...(Array.isArray(u.certificates) ? u.certificates.map((c: any) => c?.title) : []),
          ].map((c) => String(c || '').trim()).filter(Boolean))
        ).slice(0, 8);

        const languages = Array.isArray(resume.languages)
          ? resume.languages
              .map((l: any) => ({
                name: String(l?.name || '').trim(),
                proficiency: String(l?.proficiency || '').trim(),
              }))
              .filter((l: any) => l.name)
              .slice(0, 6)
          : [];

        const workHistory = experiences
          .map((exp: any) => ({
            role: String(exp?.role || '').trim(),
            company: String(exp?.company || '').trim(),
            startDate: String(exp?.startDate || '').trim(),
            endDate: exp?.isCurrent ? 'Present' : String(exp?.endDate || '').trim(),
            highlights: Array.isArray(exp?.highlights)
              ? exp.highlights.map((h: any) => sanitizePublicBioText(String(h || ''))).filter(Boolean).slice(0, 3)
              : [],
          }))
          .filter((e: any) => e.role || e.company)
          .slice(0, 5);

        const educationHistory = rankedEducation
          .map((ed: any) => ({
            qualification: String(ed?.highestLevelObtained || ed?.degree || ed?.level || '').trim(),
            institution: String(ed?.institution || '').trim(),
            year: String(ed?.graduationDate || '').trim(),
            endorsement: String(ed?.endorsement || '').trim(),
          }))
          .filter((e: any) => e.qualification || e.institution)
          .slice(0, 5);

        const cleanedSummary =
          sanitizePublicBioText(resume.summary) ||
          `${headline}${highestQualification ? ` holding ${highestQualification}` : ''}${
            skills.length > 0 ? ` with skills in ${skills.slice(0, 3).join(', ')}` : ''
          }.`;

        const verifiedProfile = Boolean(
          u.verifiedProfileActive ||
            u.verificationStatus === 'basic_verified' ||
            u.verificationStatus === 'biometric_verified'
        );

        const publicLinks = {
          github: validateSafeExternalUrl(pInfo.github),
          website: validateSafeExternalUrl(pInfo.website),
        };

        const richnessScore =
          (verifiedProfile ? 25 : 0) +
          (pInfo.title ? 12 : 0) +
          Math.min(10, skills.length * 2) +
          Math.min(10, certifications.length * 2) +
          Math.min(12, workHistory.length * 4) +
          Math.min(10, educationHistory.length * 3);

        return {
          id: String(u.uid),
          displayName: displayName || 'Spana Registered Member',
          headline,
          city,
          province: inferredProvince,
          highestQualification,
          institution,
          experienceCount: workHistory.length,
          drivingLicense: formatShortLicenceForExplore(pInfo.drivingLicense),
          skills,
          certifications,
          languages,
          summary: cleanedSummary,
          verifiedProfile,
          verificationLabel: verifiedProfile ? 'Verified Profile' : 'Registered Member',
          availability: 'Actively Looking',
          workHistory,
          educationHistory,
          publicLinks,
          updatedAt: String(u.savedProgress?.updatedAt || u.updatedAt || u.createdAt || ''),
          _richnessScore: richnessScore,
        };
      })
      .filter((person) => Boolean(person.displayName))
      .sort((a, b) => b._richnessScore - a._richnessScore || b.updatedAt.localeCompare(a.updatedAt))
      .map(({ _richnessScore: _omit, ...publicCard }) => publicCard);

    const provincesSet = new Set<string>();
    for (const p of peopleCards) {
      if (p.province && p.province !== 'South Africa') provincesSet.add(p.province);
    }

    const filtered = peopleCards.filter((person) => {
      if (q) {
        const hay = `${person.displayName} ${person.headline} ${person.city} ${person.province} ${person.highestQualification} ${person.institution} ${person.skills.join(' ')} ${person.certifications.join(' ')} ${person.summary}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (province !== 'All' && !person.province.toLowerCase().includes(province.toLowerCase())) {
        return false;
      }
      return true;
    });

    const total = filtered.length;
    if (limit === 'all') {
      return res.json({
        items: filtered,
        total,
        peopleCount: peopleCards.length,
        page: 1,
        limit: total || 10,
        totalPages: 1,
        facets: { provinces: Array.from(provincesSet).sort() },
      });
    }

    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.max(1, Math.min(totalPages, Number(req.query.page) || 1));
    const start = (safePage - 1) * limit;
    const pageItems = filtered.slice(start, start + limit);

    return res.json({
      items: pageItems,
      total,
      peopleCount: peopleCards.length,
      page: safePage,
      limit,
      totalPages,
      facets: { provinces: Array.from(provincesSet).sort() },
    });
  } catch (err: any) {
    return res.status(502).json({ error: err?.message || 'Unable to fetch registered people feed.' });
  }
};

app.get('/api/companies/people', handleExplorePeopleRequest);
app.get('/api/explore/people', handleExplorePeopleRequest);

function buildSaInstitutionsDirectoryCatalog() {
  return [
    ...SA_UNIVERSITIES_DIRECTORY,
    ...SA_COLLEGES_DIRECTORY,
    ...SA_SCHOOLS_DIRECTORY,
  ].map((entry, idx) => {
    const cat = entry.category === 'university' || entry.category === 'college' ? entry.category : 'school';
    const defaultProgrammes =
      cat === 'university'
        ? [...SA_UNIVERSITY_QUALIFICATION_LEVELS.slice(0, 5), ...SA_POSTGRADUATE_PROGRAMME_LEVELS.slice(0, 3)]
        : cat === 'college'
        ? SA_COLLEGE_COURSES.slice(0, 8).map((c) => c.name)
        : [
            'National Senior Certificate (NSC / Matric)',
            'Mathematics & Physical Sciences Stream',
            'Accounting & Commerce Stream',
            'Humanities & Languages Stream',
          ];
    return {
      id: `inst-${cat}-${idx + 1}`,
      name: entry.name,
      category: cat as 'university' | 'college' | 'school',
      typeLabel:
        cat === 'university'
          ? 'University'
          : cat === 'college'
          ? 'TVET & Private College'
          : 'High / Secondary School',
      subCategory: entry.subCategory,
      province: entry.province || 'National',
      aliases: entry.aliases || [],
      programmes: defaultProgrammes,
    };
  });
}

const handleExploreInstitutionsRequest = (req: express.Request, res: express.Response) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const province = typeof req.query.province === 'string' ? req.query.province.trim() : 'All';
    const rawCategory =
      typeof req.query.category === 'string'
        ? req.query.category.trim().toLowerCase()
        : typeof req.query.type === 'string'
        ? req.query.type.trim().toLowerCase()
        : 'all';
    const rawLimit = req.query.limit;
    const limit: number | 'all' =
      rawLimit === 'all' ? 'all' : rawLimit ? Math.max(1, Math.min(50, Number(rawLimit) || 10)) : 10;

    const allInstitutions = buildSaInstitutionsDirectoryCatalog();
    const provincesSet = new Set<string>();
    const categoriesSet = new Set<string>();
    for (const inst of allInstitutions) {
      if (inst.province) provincesSet.add(inst.province);
      categoriesSet.add(inst.category);
    }

    const filtered = allInstitutions.filter((inst) => {
      if (rawCategory && rawCategory !== 'all' && inst.category !== rawCategory) {
        return false;
      }
      if (
        province !== 'All' &&
        !inst.province.toLowerCase().includes(province.toLowerCase())
      ) {
        return false;
      }
      if (q) {
        const hay = `${inst.name} ${inst.typeLabel} ${inst.subCategory} ${inst.province} ${inst.aliases.join(' ')} ${inst.programmes.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const total = filtered.length;
    if (limit === 'all') {
      return res.json({
        items: filtered,
        total,
        page: 1,
        limit: total || 10,
        totalPages: 1,
        facets: {
          provinces: Array.from(provincesSet).sort(),
          categories: Array.from(categoriesSet).sort(),
        },
      });
    }

    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.max(1, Math.min(totalPages, Number(req.query.page) || 1));
    const start = (safePage - 1) * limit;
    const pageItems = filtered.slice(start, start + limit);

    return res.json({
      items: pageItems,
      total,
      page: safePage,
      limit,
      totalPages,
      facets: {
        provinces: Array.from(provincesSet).sort(),
        categories: Array.from(categoriesSet).sort(),
      },
    });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Unable to load SA institutions directory.' });
  }
};

app.get('/api/explore/institutions', handleExploreInstitutionsRequest);
app.get('/api/institutions', handleExploreInstitutionsRequest);

app.get('/api/vacancies/extract-by-hash/:textHash', async (req, res) => {
  try {
    const textHash = String(req.params.textHash || '').trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(textHash)) {
      return res.status(400).json({ error: 'A valid 64-character SHA-256 hex hash is required.' });
    }
    const cached = await lookupVacancyDeductionByHash(textHash);
    if (!cached) {
      return res.status(404).json({ error: 'No cached qualification deduction found for this hash.' });
    }
    return res.json({
      ok: true,
      cacheHit: true,
      ...cached,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Unable to query vacancy hash cache.' });
  }
});

app.post('/api/vacancies/extract-by-hash', async (req, res) => {
  try {
    const body = req.body || {};
    const rawVacancyText =
      typeof body.vacancyText === 'string'
        ? body.vacancyText
        : typeof body.text === 'string'
        ? body.text
        : buildCanonicalVacancyText({
            title: typeof body.title === 'string' ? body.title : undefined,
            description: typeof body.description === 'string' ? body.description : undefined,
            requirements: Array.isArray(body.requirements) ? body.requirements : undefined,
            responsibilities: Array.isArray(body.responsibilities) ? body.responsibilities : undefined,
          });

    if (!rawVacancyText || !rawVacancyText.trim()) {
      return res.status(400).json({ error: 'vacancyText (or description/requirements) is required.' });
    }

    const result = await extractVacancyRequirementsWithHashCache({
      vacancyText: rawVacancyText,
      title: typeof body.title === 'string' ? body.title : undefined,
      company: typeof body.company === 'string' ? body.company : undefined,
      forceRecompute: Boolean(body.forceRecompute),
      isBackground: false,
    });

    return res.json({
      ok: true,
      ...result,
    });
  } catch (err: any) {
    if (err instanceof VacancyHashExtractionError) {
      return res.status(err.status).json({ error: err.message });
    }
    return res.status(502).json({ error: err?.message || 'Unable to extract vacancy qualifications.' });
  }
});

const INFERRED_QUAL_MEMORY_CACHE = new Map<
  string,
  { inferredQualification: string; nqfLevel: string; rationale: string; updatedAt: string }
>();
const INFERRED_QUAL_INFLIGHT = new Map<
  string,
  Promise<{ inferredQualification: string; nqfLevel: string; rationale: string; updatedAt: string }>
>();

app.post('/api/vacancies/infer-qualification', async (req, res) => {
  try {
    const body = req.body || {};
    const jobTitle = String(body.jobTitle || body.title || '').trim();
    const licence = String(body.licence || body.license || '').trim();
    const experience = String(body.experience || '').trim();
    const registrations = String(body.registrations || '').trim();
    const employer = String(body.employer || body.company || '').trim();

    if (!jobTitle) {
      return res.status(400).json({ error: 'jobTitle is required to infer qualifications.' });
    }

    const cacheKey = crypto
      .createHash('sha256')
      .update(
        [jobTitle, licence, experience, registrations]
          .map((v) => v.toLowerCase().replace(/\s+/g, ' ').trim())
          .join('|')
      )
      .digest('hex');

    const memHit = INFERRED_QUAL_MEMORY_CACHE.get(cacheKey);
    if (memHit) {
      return res.json({ ok: true, cacheHit: true, source: 'llm', ...memHit });
    }

    const persistedHit = await getDocById<{
      inferredQualification: string;
      nqfLevel: string;
      rationale: string;
      updatedAt: string;
    }>('explore_title_deductions', `infer-${cacheKey}`).catch(() => null);
    if (persistedHit?.inferredQualification) {
      INFERRED_QUAL_MEMORY_CACHE.set(cacheKey, persistedHit);
      return res.json({ ok: true, cacheHit: true, source: 'llm', ...persistedHit });
    }

    const freeClient = getSharedGeminiClient();
    const paidClient = getPaidGeminiAiClient();
    if (!freeClient && !paidClient) {
      return res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
    }

    let pending = INFERRED_QUAL_INFLIGHT.get(cacheKey);
    if (!pending) {
      pending = (async () => {
        const candidates: Array<{ client: GoogleGenAI; model: string; tier: 'free' | 'paid' }> = [];
        if (freeClient) {
          candidates.push(
            { client: freeClient, model: 'gemini-4-hydrogen', tier: 'free' },
            { client: freeClient, model: 'gemini-3.5-flash-lite', tier: 'free' }
          );
        }
        if (paidClient) {
          candidates.push(
            { client: paidClient, model: 'gemini-3.5-flash-lite', tier: 'paid' },
            { client: paidClient, model: 'gemini-4-hydrogen', tier: 'paid' }
          );
        }

        let sawRateLimit = false;
        let sawBilling = false;
        let lastErr: any = null;

        const systemInstruction =
          'You are a South African DHET, SAQA, NQF, and statutory professional-council recruitment specialist. ' +
          'When a vacancy card is missing its formal qualification requirement, deduce the exact minimum accredited South African academic qualification(s) and NQF level required strictly from the 4 supplied vacancy parameters: Job Title, Licence, Experience, and Registrations. ' +
          'Never invent unrelated fields (e.g. HPCSA Dietetics is BSc Dietetics / Bachelor of Dietetics NQF 8, NOT Nursing). ' +
          'Keep inferredQualification to one concise, authoritative qualification statement (plus key South African alternative/pathway if applicable).';

        const promptInput = JSON.stringify(
          {
            jobTitle,
            ...(employer ? { employer } : {}),
            licence: licence || 'Not specified',
            experience: experience || 'Not specified',
            registrations: registrations || 'Not specified',
          },
          null,
          2
        );

        for (const candidate of candidates) {
          const quotaKey = candidate.tier === 'paid' ? `paid:${candidate.model}` : candidate.model;
          if (!canCallModelNow(candidate.model, false, quotaKey)) {
            sawRateLimit = true;
            continue;
          }
          try {
            recordModelInvocation(quotaKey, false);
            const interaction = await candidate.client.interactions.create({
              model: candidate.model,
              system_instruction: systemInstruction,
              input: `Deduce the minimum South African academic qualification required for this vacancy using ONLY these parameters:\n${promptInput}`,
              store: false,
              generation_config: {
                thinking_level: 'low',
              },
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: {
                  type: 'object',
                  properties: {
                    inferredQualification: {
                      type: 'string',
                      description:
                        'Concise minimum South African academic qualification required (e.g. "Bachelor of Science in Dietetics (BSc Dietetics) / Bachelor of Dietetics (NQF Level 8) for HPCSA registration").',
                    },
                    nqfLevel: {
                      type: 'string',
                      description: 'SAQA NQF level, e.g. "NQF Level 8".',
                    },
                    rationale: {
                      type: 'string',
                      description: 'Brief 1-sentence justification linking title, registrations, licence, and experience.',
                    },
                  },
                  required: ['inferredQualification', 'nqfLevel', 'rationale'],
                },
              },
            });

            const rawText = String(interaction?.output_text || '').trim();
            if (!rawText) {
              throw new Error('Empty response from Gemini Interactions API.');
            }
            const parsed = JSON.parse(rawText);
            const inferredQualification = String(parsed?.inferredQualification || '').trim();
            if (!inferredQualification) {
              throw new Error('Missing inferredQualification in Gemini JSON response.');
            }
            const record = {
              inferredQualification,
              nqfLevel: String(parsed?.nqfLevel || '').trim(),
              rationale: String(parsed?.rationale || '').trim(),
              updatedAt: new Date().toISOString(),
            };
            INFERRED_QUAL_MEMORY_CACHE.set(cacheKey, record);
            await setDocRecord('explore_title_deductions', `infer-${cacheKey}`, record).catch(() => undefined);
            return record;
          } catch (err: any) {
            lastErr = err;
            if (isBillingDepletedError(err)) {
              sawBilling = true;
              continue;
            }
            if (isRateLimitError(err) || isTransientUnavailableError(err)) {
              sawRateLimit = true;
              markModelCooldown(candidate.model, err, quotaKey);
              continue;
            }
            throw err;
          }
        }

        const errObj: any = new Error(
          lastErr?.message ||
            (sawBilling
              ? 'Gemini API prepayment credits depleted.'
              : sawRateLimit
              ? 'AI qualification inference is temporarily rate-limited.'
              : 'Unable to deduce qualification via Gemini right now.')
        );
        errObj.status = sawBilling ? 402 : sawRateLimit ? 429 : 502;
        throw errObj;
      })().finally(() => {
        INFERRED_QUAL_INFLIGHT.delete(cacheKey);
      });
      INFERRED_QUAL_INFLIGHT.set(cacheKey, pending);
    }

    const result = await pending;
    return res.json({ ok: true, cacheHit: false, source: 'llm', ...result });
  } catch (err: any) {
    const status = Number(err?.status) || 502;
    return res.status(status).json({ error: err?.message || 'Unable to infer vacancy qualification.' });
  }
});

// Streamlined Candidate CV & Profile Payment Tiers via Paystack (ZAR):
//   - R9  ('basic'): Grants 5 CV edits and 5 downloads (keeps spana watermark)
//   - R15 ('clean_docs', +R6 from R9): Remove Watermark + upload & merge certificates/ID (up to 20 pages, 5 downloads)
//   - R19 ('verified_profile', Annual Subscription): Candidate Profile for 1 year + Unlimited CV Downloads & Unlimited Pages
type CvTierId = 'basic' | 'clean_docs' | 'verified_profile';
type PaymentPlanKind = CvTierId | 'single' | 'watermark_removal';

const CV_TIER_PRICE_ZAR: Record<CvTierId, number> = {
  basic: 9,
  clean_docs: 15,
  verified_profile: 19,
};

const CV_TIER_LABEL: Record<CvTierId, string> = {
  basic: 'R9 Buy Now · 5 CV Edits & Downloads',
  clean_docs: 'R15 Remove Watermark + Certificate Uploads',
  verified_profile: 'R19 / Year · Candidate Profile & Unlimited Downloads',
};

const FIVE_DAYS_MS = 5 * 24 * 60 * 60 * 1000;
const TEN_DAYS_MS = 10 * 24 * 60 * 60 * 1000;
const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

function getTierDurationMs(tier: CvTierId): number {
  if (tier === 'verified_profile') return ONE_YEAR_MS;
  if (tier === 'clean_docs') return TEN_DAYS_MS;
  return FIVE_DAYS_MS;
}

interface ServerPaymentPass {
  paid: boolean;
  receiptId: string;
  plan: PaymentPlanKind;
  tier: CvTierId;
  planLabel: string;
  amountZar: number;
  paidTotalZar: number;
  lastChargeZar?: number;
  subscriptionInterval?: 'annual';
  verifiedProfileActive: boolean;
  certificateVerificationIncluded: boolean;
  unlimitedDownloads: boolean;
  watermarkRemoved: boolean;
  attachmentsUnlocked: boolean;
  maxPages: number | null;
  method: 'card' | 'eft' | 'snapscan' | 'payfast' | 'paystack' | 'yoco';
  customerEmail: string;
  userId?: string;
  paidAt: string;
  expiresAt: string | null;
  remainingDownloads: number | null;
  remainingEdits: number | null;
}

interface PendingGatewayTx {
  reference: string;
  gateway: 'paystack';
  plan: PaymentPlanKind;
  targetTier: CvTierId;
  existingReceiptId?: string;
  paidCreditZar?: number;
  amountZar: number;
  customerEmail: string;
  userId?: string;
  createdAt: string;
}

const PASSES_FILE = path.join(DATA_DIR, 'payment-passes.json');
const PENDING_TXS_FILE = path.join(DATA_DIR, 'pending-txs.json');

const verifiedPdfPasses = new Map<string, ServerPaymentPass>();
const pendingGatewayTxs = new Map<string, PendingGatewayTx>();

function resolveTargetTier(
  plan: string | undefined,
  removeWatermarkFlag?: boolean
): CvTierId {
  if (plan === 'verified_profile' || plan === 'verified_annual' || plan === 'recruit_bundle') {
    return 'verified_profile';
  }
  if (plan === 'clean_docs' || plan === 'watermark_removal') return 'clean_docs';
  if (plan === 'basic') return 'basic';
  if (plan === 'single') return removeWatermarkFlag ? 'clean_docs' : 'basic';
  return removeWatermarkFlag ? 'clean_docs' : 'basic';
}

function normalizePaymentPass(pass: Partial<ServerPaymentPass> & { receiptId: string }): ServerPaymentPass {
  const rawPlan = String(pass.plan || 'basic');
  let tier: CvTierId = 'basic';
  if (
    pass.tier === 'verified_profile' ||
    pass.verifiedProfileActive ||
    pass.unlimitedDownloads ||
    rawPlan === 'verified_profile' ||
    rawPlan === 'recruit_bundle' ||
    (pass.paidTotalZar ?? 0) >= 19
  ) {
    tier = 'verified_profile';
  } else if (
    pass.tier === 'clean_docs' ||
    pass.attachmentsUnlocked ||
    pass.watermarkRemoved ||
    rawPlan === 'clean_docs' ||
    rawPlan === 'watermark_removal' ||
    (pass.paidTotalZar ?? pass.amountZar ?? 0) >= 15
  ) {
    tier = 'clean_docs';
  }

  const paidTotalZar = Math.max(
    CV_TIER_PRICE_ZAR[tier],
    pass.paidTotalZar ?? pass.amountZar ?? CV_TIER_PRICE_ZAR[tier]
  );
  const paidAtIso = pass.paidAt || new Date().toISOString();
  const tierExpiry =
    pass.expiresAt || new Date(new Date(paidAtIso).getTime() + getTierDurationMs(tier)).toISOString();

  return {
    paid: Boolean(pass.paid),
    receiptId: pass.receiptId,
    plan: tier,
    tier,
    planLabel: pass.planLabel || CV_TIER_LABEL[tier],
    amountZar: paidTotalZar,
    paidTotalZar,
    lastChargeZar: pass.lastChargeZar ?? paidTotalZar,
    subscriptionInterval: tier === 'verified_profile' ? 'annual' : undefined,
    verifiedProfileActive: tier === 'verified_profile',
    certificateVerificationIncluded: tier === 'verified_profile',
    unlimitedDownloads: tier === 'verified_profile',
    watermarkRemoved: tier !== 'basic',
    attachmentsUnlocked: tier !== 'basic',
    maxPages: tier === 'verified_profile' ? null : tier === 'clean_docs' ? 20 : 10,
    method: pass.method || 'paystack',
    customerEmail: pass.customerEmail || 'customer@spanacv.co.za',
    userId: pass.userId,
    paidAt: paidAtIso,
    expiresAt: tierExpiry,
    remainingDownloads: tier === 'verified_profile' ? null : (pass.remainingDownloads ?? 5),
    remainingEdits: tier === 'basic' ? (pass.remainingEdits ?? 5) : null,
  };
}

function loadPassesFromDisk() {
  try {
    if (fs.existsSync(PASSES_FILE)) {
      const raw = fs.readFileSync(PASSES_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, ServerPaymentPass>;
      for (const [key, val] of Object.entries(parsed)) {
        if (val && val.receiptId) {
          verifiedPdfPasses.set(key, normalizePaymentPass(val));
        }
      }
    }
    if (fs.existsSync(PENDING_TXS_FILE)) {
      const rawPending = fs.readFileSync(PENDING_TXS_FILE, 'utf8');
      const parsedPending = JSON.parse(rawPending) as Record<string, PendingGatewayTx>;
      for (const [key, val] of Object.entries(parsedPending)) {
        if (val && val.reference) {
          pendingGatewayTxs.set(key, val);
        }
      }
    }
  } catch (err) {
    console.warn('Could not load saved payment state:', err);
  }
}

function savePassesToDisk() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const obj: Record<string, ServerPaymentPass> = {};
    for (const [k, v] of verifiedPdfPasses.entries()) {
      obj[k] = v;
    }
    fs.writeFileSync(PASSES_FILE, JSON.stringify(obj, null, 2), 'utf8');
  } catch (err) {
    console.warn('Could not save payment passes:', err);
  }
}

function savePendingTxsToDisk() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const obj: Record<string, PendingGatewayTx> = {};
    for (const [k, v] of pendingGatewayTxs.entries()) {
      obj[k] = v;
    }
    fs.writeFileSync(PENDING_TXS_FILE, JSON.stringify(obj, null, 2), 'utf8');
  } catch (err) {
    console.warn('Could not save pending transactions:', err);
  }
}

loadPassesFromDisk();



async function extractOptionalAuthUserId(req: express.Request): Promise<string | undefined> {
  try {
    const user = await resolveUserFromRequest(req);
    return user?.uid;
  } catch {
    return undefined;
  }
}

function isPassCurrentlyValid(pass: ServerPaymentPass | undefined): boolean {
  if (!pass || !pass.paid) return false;
  if (pass.expiresAt && new Date(pass.expiresAt).getTime() <= Date.now()) return false;
  if (pass.unlimitedDownloads || pass.tier === 'verified_profile') return true;
  if (pass.remainingDownloads !== null && pass.remainingDownloads <= 0) {
    return false;
  }
  return true;
}

function getValidActivePass(receiptId?: string | null): ServerPaymentPass | undefined {
  if (!receiptId) return undefined;
  const raw = verifiedPdfPasses.get(receiptId);
  if (!raw) return undefined;
  const normalized = normalizePaymentPass(raw);
  return isPassCurrentlyValid(normalized) ? normalized : undefined;
}

function createOrUpgradeActivatedPass(
  targetTier: CvTierId,
  method: ServerPaymentPass['method'],
  customerEmail: string,
  customReceiptId: string,
  options?: { existingReceiptId?: string; chargedZar?: number; userId?: string }
): ServerPaymentPass {
  const now = new Date();
  const existing = getValidActivePass(options?.existingReceiptId);
  const targetPriceZar = CV_TIER_PRICE_ZAR[targetTier];

  if (existing) {
    const rank: Record<CvTierId, number> = { basic: 1, clean_docs: 2, verified_profile: 3 };
    const existingCvTier = existing.tier;
    const finalTier = rank[targetTier] >= rank[existingCvTier] ? targetTier : existingCvTier;
    const finalTotalZar = Math.max(existing.paidTotalZar || existing.amountZar || 0, CV_TIER_PRICE_ZAR[finalTier]);

    const upgraded: ServerPaymentPass = {
      ...existing,
      paid: true,
      plan: finalTier,
      tier: finalTier,
      planLabel: CV_TIER_LABEL[finalTier],
      amountZar: finalTotalZar,
      paidTotalZar: finalTotalZar,
      lastChargeZar: options?.chargedZar ?? Math.max(0, CV_TIER_PRICE_ZAR[finalTier] - (existing.paidTotalZar || 0)),
      subscriptionInterval: finalTier === 'verified_profile' ? 'annual' : undefined,
      verifiedProfileActive: finalTier === 'verified_profile',
      certificateVerificationIncluded: finalTier === 'verified_profile',
      unlimitedDownloads: finalTier === 'verified_profile',
      watermarkRemoved: finalTier !== 'basic',
      attachmentsUnlocked: finalTier !== 'basic',
      maxPages: finalTier === 'verified_profile' ? null : finalTier === 'clean_docs' ? 20 : 10,
      userId: options?.userId || existing.userId,
      expiresAt: new Date(now.getTime() + getTierDurationMs(finalTier)).toISOString(),
      remainingDownloads:
        finalTier === 'verified_profile'
          ? null
          : existing.remainingDownloads && existing.remainingDownloads > 0
          ? existing.remainingDownloads
          : 5,
      remainingEdits:
        finalTier === 'basic'
          ? existing.remainingEdits !== null && existing.remainingEdits > 0
            ? existing.remainingEdits
            : 5
          : null,
    };

    verifiedPdfPasses.set(existing.receiptId, upgraded);
    if (customReceiptId && customReceiptId !== existing.receiptId) {
      verifiedPdfPasses.set(customReceiptId, upgraded);
    }
    savePassesToDisk();
    return upgraded;
  }

  const pass: ServerPaymentPass = {
    paid: true,
    receiptId: customReceiptId,
    plan: targetTier,
    tier: targetTier,
    planLabel: CV_TIER_LABEL[targetTier],
    amountZar: targetPriceZar,
    paidTotalZar: targetPriceZar,
    lastChargeZar: options?.chargedZar ?? targetPriceZar,
    subscriptionInterval: targetTier === 'verified_profile' ? 'annual' : undefined,
    verifiedProfileActive: targetTier === 'verified_profile',
    certificateVerificationIncluded: targetTier === 'verified_profile',
    unlimitedDownloads: targetTier === 'verified_profile',
    watermarkRemoved: targetTier !== 'basic',
    attachmentsUnlocked: targetTier !== 'basic',
    maxPages: targetTier === 'verified_profile' ? null : targetTier === 'clean_docs' ? 20 : 10,
    method,
    customerEmail: customerEmail.trim(),
    userId: options?.userId,
    paidAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + getTierDurationMs(targetTier)).toISOString(),
    remainingDownloads: targetTier === 'verified_profile' ? null : 5,
    remainingEdits: targetTier === 'basic' ? 5 : null,
  };

  verifiedPdfPasses.set(customReceiptId, pass);
  savePassesToDisk();
  return pass;
}

app.get('/api/payments/config', (req, res) => {
  const secretKey = getPaystackSecret();
  const publicKey = getPaystackPublicKey();
  const receiptId = req.cookies?.spana_pdf_pass || (req.headers['x-payment-receipt'] as string | undefined);
  const activePass = getValidActivePass(receiptId);

  return res.json({
    gateway: 'paystack',
    publicKey,
    sandbox: secretKey.startsWith('sk_test_'),
    secretKeyMode: getPaystackKeyMode(),
    webhookConfigured: Boolean(getPaystackWebhookSecret()),
    currency: 'ZAR',
    activeCreditZar: activePass ? activePass.paidTotalZar : 0,
    plans: {
      basic: { id: 'basic', label: CV_TIER_LABEL.basic, amountZar: 9, edits: 5, downloads: 5, maxPages: 10, cookieDurationDays: 5 },
      clean_docs: { id: 'clean_docs', label: CV_TIER_LABEL.clean_docs, amountZar: 15, edits: null, downloads: 5, maxPages: 20, cookieDurationDays: 10 },
      verified_profile: {
        id: 'verified_profile',
        label: CV_TIER_LABEL.verified_profile,
        amountZar: 19,
        interval: 'annual',
        edits: null,
        downloads: null,
        maxPages: null,
        cookieDurationDays: 365,
      },
    },
  });
});

app.get('/api/payments/status', (req, res) => {
  const receiptId = req.cookies?.spana_pdf_pass || (req.headers['x-payment-receipt'] as string | undefined);
  const activePass = getValidActivePass(receiptId);
  if (activePass) {
    return res.json({ paid: true, pass: activePass });
  }
  if (req.cookies?.spana_pdf_pass) {
    res.clearCookie('spana_pdf_pass');
  }
  return res.json({ paid: false, pass: null });
});

app.post('/api/payments/checkout', async (req, res) => {
  const {
    plan = 'basic',
    removeWatermark = false,
    existingReceiptId: bodyExistingReceiptId,
    method,
    customerEmail,
    candidateName,
  } = req.body || {};

  const allowedPlans = ['basic', 'clean_docs', 'verified_profile', 'verified_annual', 'recruit_bundle', 'single', 'watermark_removal'];
  if (!allowedPlans.includes(String(plan))) {
    return res.status(400).json({ error: 'Selected payment plan is not available.' });
  }
  const normalizedMethod = method || 'paystack';
  if (!['card', 'eft', 'snapscan', 'paystack'].includes(normalizedMethod)) {
    return res.status(400).json({ error: 'Invalid payment method selected.' });
  }
  if (!customerEmail || typeof customerEmail !== 'string' || !customerEmail.includes('@')) {
    return res.status(400).json({ error: 'Valid email address is required.' });
  }

  const targetTier = resolveTargetTier(String(plan), Boolean(removeWatermark));
  const candidateExistingReceipt =
    (typeof bodyExistingReceiptId === 'string' && bodyExistingReceiptId) ||
    req.cookies?.spana_pdf_pass ||
    (req.headers['x-payment-receipt'] as string | undefined);

  const activePass = getValidActivePass(candidateExistingReceipt);
  const paidCreditZar =
    activePass && (activePass.unlimitedDownloads || (activePass.remainingDownloads ?? 0) > 0)
      ? activePass.paidTotalZar || activePass.amountZar || 0
      : 0;

  const targetPriceZar = CV_TIER_PRICE_ZAR[targetTier];
  const chargeZar = Math.max(0, targetPriceZar - paidCreditZar);

  if (chargeZar === 0 && activePass) {
    return res.json({
      alreadyUnlocked: true,
      pass: activePass,
    });
  }

  const amountCents = chargeZar * 100;
  const rawAppUrl = (process.env.APP_URL || '').trim();
  const validAppUrl = /^https?:\/\//i.test(rawAppUrl) ? rawAppUrl : '';
  const forwardedProto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim();
  const baseUrl = (validAppUrl || `${forwardedProto || req.protocol}://${req.get('host')}`).replace(/\/$/, '');

  const secretKey = getPaystackSecret();
  const publicKey = getPaystackPublicKey();

  if (!secretKey.startsWith('sk_live_') && !secretKey.startsWith('sk_test_')) {
    return res.status(500).json({
      error:
        'Paystack secret key configuration error: PAYSTACK_SECRET_KEY must start with sk_live_ or sk_test_.',
    });
  }

  const userId = await extractOptionalAuthUserId(req);

  try {
    const prefix =
      targetTier === 'verified_profile'
        ? 'SPANA-VP'
        : targetTier === 'clean_docs'
        ? 'SPANA-CD'
        : 'SPANA-BS';
    const reference = `${prefix}-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const psRes = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        email: customerEmail.trim(),
        amount: amountCents,
        currency: 'ZAR',
        reference,
        callback_url: `${baseUrl}/?payment_ref=${encodeURIComponent(reference)}&plan=${encodeURIComponent(targetTier)}`,
        metadata: {
          plan: targetTier,
          targetTier,
          existingReceiptId: activePass ? activePass.receiptId : undefined,
          paidCreditZar,
          chargeZar,
          subscriptionInterval: targetTier === 'verified_profile' ? 'annual' : undefined,
          method: normalizedMethod,
          userId,
          candidateName: typeof candidateName === 'string' ? candidateName.trim() : 'Candidate',
        },
      }),
    });

    const psData: any = await psRes.json().catch(() => ({}));
    if (psRes.ok && psData?.status && psData?.data?.authorization_url) {
      pendingGatewayTxs.set(reference, {
        reference,
        gateway: 'paystack',
        plan: targetTier,
        targetTier,
        existingReceiptId: activePass ? activePass.receiptId : undefined,
        paidCreditZar,
        amountZar: chargeZar,
        customerEmail: customerEmail.trim(),
        userId,
        createdAt: new Date().toISOString(),
      });
      savePendingTxsToDisk();

      return res.json({
        requiresRedirect: true,
        gateway: 'paystack',
        sandbox: secretKey.startsWith('sk_test_'),
        publicKey,
        reference,
        amountZar: chargeZar,
        paidCreditZar,
        targetTier,
        accessCode: psData.data.access_code,
        authorizationUrl: psData.data.authorization_url,
      });
    }

    const psMsg = String(psData?.message || 'Paystack checkout initialization failed.');
    if (psMsg.toLowerCase().includes('invalid key')) {
      return res.status(502).json({
        error:
          'Paystack rejected PAYSTACK_SECRET_KEY (Invalid key). Verify your Secret Key in Secrets matches your Paystack dashboard.',
      });
    }
    return res.status(502).json({ error: psMsg });
  } catch (err: any) {
    return res.status(502).json({ error: err?.message || 'Failed to connect to Paystack.' });
  }
});

// Paystack Webhook handler for charge.success events
app.post('/api/payments/paystack/webhook', async (req, res) => {
  const secretKey = getPaystackSecret();
  const webhookSecret = getPaystackWebhookSecret();
  const signature = req.headers['x-paystack-signature'] as string | undefined;
  if (!signature) {
    return res.status(400).send('Missing Paystack signature');
  }

  const rawPayload = (req as express.Request & { rawBody?: Buffer }).rawBody ?? JSON.stringify(req.body || {});
  const sigBuf = Buffer.from(signature.trim(), 'utf8');
  const candidateKeys = Array.from(new Set([secretKey, webhookSecret].filter(Boolean)));
  const isValidSignature = candidateKeys.some((key) => {
    const expectedHash = crypto
      .createHmac('sha512', key)
      .update(rawPayload)
      .digest('hex');
    const expectedBuf = Buffer.from(expectedHash, 'utf8');
    return sigBuf.length === expectedBuf.length && crypto.timingSafeEqual(sigBuf, expectedBuf);
  });

  if (!isValidSignature) {
    return res.status(401).send('Invalid Paystack signature');
  }

  const event = req.body;
  if (event?.event === 'charge.success' && event?.data?.reference) {
    const reference = String(event.data.reference);
    const amount = Number(event.data.amount || 0);
    const pending = pendingGatewayTxs.get(reference);
    const metaTier = event.data?.metadata?.targetTier || event.data?.metadata?.plan;
    const targetTier: CvTierId =
      pending?.targetTier ||
      (reference.startsWith('SPANA-VP-')
        ? 'verified_profile'
        : reference.startsWith('SPANA-CD-')
        ? 'clean_docs'
        : resolveTargetTier(metaTier));

    const existingReceiptId = pending?.existingReceiptId || event.data?.metadata?.existingReceiptId;
    const expectedChargeZar = pending?.amountZar ?? Number(event.data?.metadata?.chargeZar || CV_TIER_PRICE_ZAR[targetTier]);
    const minAmount = expectedChargeZar * 100;
    const userId = pending?.userId || event.data?.metadata?.userId;

    if (amount >= minAmount && !verifiedPdfPasses.has(reference)) {
      const email =
        pending?.customerEmail ||
        event.data.customer?.email ||
        'customer@spanacv.co.za';
      const pass = createOrUpgradeActivatedPass(targetTier, 'paystack', email, reference, {
        existingReceiptId,
        chargedZar: expectedChargeZar,
        userId,
      });
      let updatedUserExpiry = pass.expiresAt;
      if (targetTier === 'verified_profile' && userId) {
        const updatedUser = await activateVerifiedAnnualProfileForUser(userId, {
          paidAt: pass.paidAt,
          amountZar: expectedChargeZar,
          paystackReference: reference,
        }).catch(() => null);
        if (updatedUser?.subscriptionExpiresAt) {
          updatedUserExpiry = updatedUser.subscriptionExpiresAt;
        }
      }
      await recordCvPassTransaction({
        userId,
        customerEmail: email,
        reference,
        targetTier,
        amountZar: expectedChargeZar,
        paidAt: pass.paidAt,
        expiresAt: updatedUserExpiry,
        planLabel: pass.planLabel,
        method: 'paystack',
      }).catch(() => null);
      pendingGatewayTxs.delete(reference);
      savePendingTxsToDisk();
    }
  }

  return res.status(200).send('OK');
});

app.get('/api/payments/verify/:reference', async (req, res) => {
  const { reference } = req.params;
  if (!reference) {
    return res.status(400).json({ error: 'Payment reference required.' });
  }

  if (verifiedPdfPasses.has(reference)) {
    const existing = normalizePaymentPass(verifiedPdfPasses.get(reference)!);
    if (isPassCurrentlyValid(existing)) {
      res.cookie('spana_pdf_pass', existing.receiptId, {
        httpOnly: true,
        sameSite: 'lax',
        maxAge: getTierDurationMs(existing.tier),
      });
      return res.json({ paid: true, pass: existing });
    }
  }

  const pending = pendingGatewayTxs.get(reference);
  const secretKey = getPaystackSecret();

  try {
    const verifyRes = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
      headers: { Authorization: `Bearer ${secretKey}` },
      signal: AbortSignal.timeout(15000),
    });
    const verifyData: any = await verifyRes.json().catch(() => ({}));

    const metaTier = verifyData?.data?.metadata?.targetTier || verifyData?.data?.metadata?.plan;
    const targetTier: CvTierId =
      pending?.targetTier ||
      (reference.startsWith('SPANA-VP-')
        ? 'verified_profile'
        : reference.startsWith('SPANA-CD-')
        ? 'clean_docs'
        : resolveTargetTier(metaTier));

    const existingReceiptId =
      pending?.existingReceiptId || verifyData?.data?.metadata?.existingReceiptId;
    const expectedChargeZar =
      pending?.amountZar ??
      Number(verifyData?.data?.metadata?.chargeZar || CV_TIER_PRICE_ZAR[targetTier]);
    const minAmount = expectedChargeZar * 100;
    const userId =
      pending?.userId || verifyData?.data?.metadata?.userId || (await extractOptionalAuthUserId(req));

    if (
      verifyRes.ok &&
      verifyData?.status &&
      verifyData?.data?.status === 'success' &&
      Number(verifyData?.data?.amount || 0) >= minAmount
    ) {
      const email =
        pending?.customerEmail ||
        verifyData?.data?.customer?.email ||
        'customer@spanacv.co.za';
      const pass = createOrUpgradeActivatedPass(targetTier, 'paystack', email, reference, {
        existingReceiptId,
        chargedZar: expectedChargeZar,
        userId,
      });
      let updatedUserExpiry = pass.expiresAt;
      if (targetTier === 'verified_profile' && userId) {
        const updatedUser = await activateVerifiedAnnualProfileForUser(userId, {
          paidAt: pass.paidAt,
          amountZar: expectedChargeZar,
          paystackReference: reference,
        }).catch(() => null);
        if (updatedUser?.subscriptionExpiresAt) {
          updatedUserExpiry = updatedUser.subscriptionExpiresAt;
        }
      }
      await recordCvPassTransaction({
        userId,
        customerEmail: email,
        reference,
        targetTier,
        amountZar: expectedChargeZar,
        paidAt: pass.paidAt,
        expiresAt: updatedUserExpiry,
        planLabel: pass.planLabel,
        method: 'paystack',
      }).catch(() => null);
      if (pending) {
        pendingGatewayTxs.delete(reference);
        savePendingTxsToDisk();
      }
      res.cookie('spana_pdf_pass', pass.receiptId, {
        httpOnly: true,
        sameSite: 'lax',
        maxAge: getTierDurationMs(pass.tier),
      });
      return res.json({ paid: true, pass });
    }

    if (!pending && !verifyRes.ok) {
      return res.status(404).json({ paid: false, error: 'Transaction reference not found.' });
    }

    return res.json({
      paid: false,
      status: verifyData?.data?.status || 'pending',
    });
  } catch (err: any) {
    return res.status(502).json({ paid: false, error: err?.message || 'Verification failed.' });
  }
});

app.post('/api/payments/consume', (req, res) => {
  const receiptId =
    req.cookies?.spana_pdf_pass ||
    req.body?.receiptId ||
    (req.headers['x-payment-receipt'] as string | undefined);

  if (!receiptId || !verifiedPdfPasses.has(receiptId)) {
    return res.status(402).json({ success: false, error: 'Payment required before downloading PDF.' });
  }

  const pass = normalizePaymentPass(verifiedPdfPasses.get(receiptId)!);
  if (!isPassCurrentlyValid(pass)) {
    return res.status(402).json({ success: false, error: 'Download pass has expired or been used.' });
  }

  // R19 Annual Candidate Profile grants unlimited free downloads for the active year
  if (pass.unlimitedDownloads || pass.tier === 'verified_profile') {
    return res.json({ success: true, consumed: false, unlimited: true, pass });
  }

  const updatedRemaining = Math.max(0, (pass.remainingDownloads ?? 5) - 1);
  const updatedPass: ServerPaymentPass = {
    ...pass,
    remainingDownloads: updatedRemaining,
    paid: updatedRemaining > 0,
  };
  verifiedPdfPasses.set(receiptId, updatedPass);
  if (pass.receiptId && pass.receiptId !== receiptId) {
    verifiedPdfPasses.set(pass.receiptId, updatedPass);
  }
  savePassesToDisk();
  if (updatedRemaining <= 0) {
    res.clearCookie('spana_pdf_pass');
    return res.json({ success: true, consumed: true, pass: null });
  }
  return res.json({ success: true, consumed: true, pass: updatedPass });
});

app.post('/api/payments/consume-edit', (req, res) => {
  const receiptId =
    req.cookies?.spana_pdf_pass ||
    req.body?.receiptId ||
    (req.headers['x-payment-receipt'] as string | undefined);

  if (!receiptId || !verifiedPdfPasses.has(receiptId)) {
    return res.json({ success: true, tracked: false, pass: null });
  }

  const pass = normalizePaymentPass(verifiedPdfPasses.get(receiptId)!);
  if (!isPassCurrentlyValid(pass)) {
    return res.json({ success: false, error: 'Pass has expired.', pass: null });
  }

  if (pass.tier !== 'basic' || pass.remainingEdits === null) {
    return res.json({ success: true, unlimited: true, pass });
  }

  const nextEdits = Math.max(0, pass.remainingEdits - 1);
  const updatedPass: ServerPaymentPass = {
    ...pass,
    remainingEdits: nextEdits,
  };
  verifiedPdfPasses.set(receiptId, updatedPass);
  if (pass.receiptId && pass.receiptId !== receiptId) {
    verifiedPdfPasses.set(pass.receiptId, updatedPass);
  }
  savePassesToDisk();
  return res.json({ success: true, consumed: true, pass: updatedPass });
});



// South African Subjects & Modules Autocomplete Database (Updated Monthly)
app.get('/api/subjects/search', async (req, res) => {
  try {
    const institutionType = typeof req.query.institutionType === 'string' ? req.query.institutionType : 'High School';
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const excludeRaw = typeof req.query.exclude === 'string' ? req.query.exclude : '';
    const exclude = excludeRaw ? excludeRaw.split(',').map((s) => s.trim()).filter(Boolean) : [];
    const limit = req.query.limit ? Number(req.query.limit) : 10;
    const result = await searchSaSubjects({ institutionType, query: q, exclude, limit });
    return res.json(result);
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Could not search SA subjects & modules.' });
  }
});

app.post('/api/subjects/monthly-sync', async (req, res) => {
  try {
    const force = Boolean(req.body?.force);
    const result = await syncMonthlySaSubjectsDatabase(force);
    return res.json(result);
  } catch (err: any) {
    return res.status(502).json({ error: err?.message || 'Monthly subjects sync failed.' });
  }
});

// South African Institutions, College Courses & Certifications Autocomplete Database (Updated Monthly)
app.get('/api/sa-directory/search', async (req, res) => {
  try {
    const rawCat = typeof req.query.category === 'string' ? req.query.category : 'school';
    const allowedCats = new Set(['school', 'college', 'university', 'college_course', 'certification']);
    const category = (allowedCats.has(rawCat) ? rawCat : 'school') as
      | 'school'
      | 'college'
      | 'university'
      | 'college_course'
      | 'certification';
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const excludeRaw = typeof req.query.exclude === 'string' ? req.query.exclude : '';
    const exclude = excludeRaw ? excludeRaw.split(',').map((s) => s.trim()).filter(Boolean) : [];
    const limit = req.query.limit ? Number(req.query.limit) : 10;
    const rawGroup = typeof req.query.certGroup === 'string' ? req.query.certGroup : '';
    const certGroup =
      rawGroup === 'tools' || rawGroup === 'workplace' || rawGroup === 'general' ? rawGroup : undefined;
    const result = await searchSaDirectoryEntries({ category, query: q, exclude, limit, certGroup });
    return res.json(result);
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Could not search SA directory.' });
  }
});

app.post('/api/sa-directory/monthly-sync', async (req, res) => {
  try {
    const force = Boolean(req.body?.force);
    const result = await syncMonthlySaDirectoryDatabases(force);
    return res.json(result);
  } catch (err: any) {
    return res.status(502).json({ error: err?.message || 'Monthly directory sync failed.' });
  }
});

app.get('/api/maintenance/status', (_req, res) => {
  try {
    return res.json({
      ...getMaintenanceStatusSnapshot(),
      backgroundJobRefresh: getBackgroundJobRefreshStatus(),
    });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Could not inspect maintenance status.' });
  }
});

// SAQA / NQF Qualification Reference Sync & Candidate Normalization API
app.post('/api/admin/qualifications/scrape', async (req: AuthenticatedRequest, res) => {
  try {
    const schedulerSecret = process.env.CLOUD_SCHEDULER_SECRET || process.env.CRON_SECRET || '';
    const headerSecret = String(req.headers['x-cloudscheduler-secret'] || '').trim();
    const isSchedulerAuthorized = Boolean(schedulerSecret && headerSecret && headerSecret === schedulerSecret);

    if (!isSchedulerAuthorized) {
      const resolved = await resolveUserFromRequest(req);
      if (!resolved) {
        return res.status(401).json({ error: 'Authentication required for qualification reference sync.' });
      }
      if (resolved.role !== 'admin') {
        return res.status(403).json({ error: 'Admin privileges required for qualification reference sync.' });
      }
      req.authUser = resolved;
    }

    const body = req.body || {};
    const sourceUrls = Array.isArray(body.sourceUrls)
      ? body.sourceUrls.map((u: unknown) => String(u || '').trim()).filter((u: string) => /^https?:\/\//i.test(u))
      : undefined;

    const run = await runQualificationReferenceScrape({
      sourceUrls,
      triggeredBy: isSchedulerAuthorized
        ? 'cloud_scheduler'
        : req.authUser?.email || req.authUser?.uid || 'admin',
      maxPagesPerSource: typeof body.maxPagesPerSource === 'number' ? body.maxPagesPerSource : undefined,
      deactivateMissing: body.deactivateMissing !== false,
      skipRemoteFetch: Boolean(body.skipRemoteFetch),
    });

    const stats = await getQualificationsReferenceStats();
    return res.json({ ok: true, run, stats });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Qualification reference scrape failed.' });
  }
});

app.get('/api/admin/qualifications/runs', authenticateJwt, requireRole('admin'), async (req, res) => {
  try {
    const limit = req.query.limit ? Number(req.query.limit) : 15;
    const [runs, stats] = await Promise.all([
      getRecentQualificationScrapeRuns(limit),
      getQualificationsReferenceStats(),
    ]);
    return res.json({
      runs,
      stats,
      defaultSourceUrls: DEFAULT_SA_QUALIFICATION_SOURCE_URLS,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Could not load qualification scrape runs.' });
  }
});

app.get('/api/admin/qualifications/reference', authenticateJwt, requireRole('admin'), async (req, res) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const limit = Math.max(1, Math.min(15, req.query.limit ? Number(req.query.limit) : 15));
    const signals = extractQuerySignalsFromLines(q ? [q] : ['national'], q);
    const items = await queryQualificationsReference({
      saqaIds: signals.saqaIds,
      aliases: signals.aliases,
      tokens: signals.tokens.length > 0 ? signals.tokens : ['national', 'diploma'],
      nqfLevelHint: signals.nqfLevelHint,
      limit,
    });
    return res.json({ items, count: items.length });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Could not search qualification reference.' });
  }
});

app.post('/api/qualifications/normalize', async (req, res) => {
  try {
    const body = req.body || {};
    const resumePayload = body.resume && typeof body.resume === 'object'
      ? body.resume
      : {
          education: Array.isArray(body.education)
            ? body.education
            : typeof body.qualification === 'string' && body.qualification.trim()
            ? [{ degree: body.qualification.trim(), fieldOfStudy: String(body.fieldOfStudy || '') }]
            : [],
          certifications: Array.isArray(body.certifications) ? body.certifications : [],
        };
    const normalizedQualifications = await normalizeCandidateQualificationsWithReference(resumePayload);
    return res.json({ normalizedQualifications });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Could not normalize candidate qualifications.' });
  }
});

// Mount Spana ATS API + Marketplace + Webhook routes
app.use('/api', atsRouter);
app.use('/api', marketplaceRouter);

// Ensure unmatched /api requests always return JSON 404 instead of falling through to SPA index.html
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// Setup Vite middleware in development or static serving in production
function startServer() {
  const isDev = process.env.NODE_ENV !== 'production';

  if (isDev) {
    const vitePromise = import('vite').then(({ createServer: createViteServer }) =>
      createViteServer({
        server: {
          middlewareMode: true,
          hmr: false,
          ws: false,
        },
        appType: 'spa',
      })
    );

    vitePromise.catch((err) => {
      console.error('Failed to initialize Vite dev middleware:', err);
    });

    app.use(async (req, res, next) => {
      try {
        const vite = await vitePromise;
        vite.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  registerCvPassSnapshotReader(() =>
    Array.from(verifiedPdfPasses.values()).map((p) => ({
      receiptId: p.receiptId,
      plan: p.plan,
      tier: p.tier,
      planLabel: p.planLabel,
      amountZar: p.amountZar,
      paidTotalZar: p.paidTotalZar,
      lastChargeZar: p.lastChargeZar,
      method: p.method,
      customerEmail: p.customerEmail,
      userId: p.userId,
      paidAt: p.paidAt,
      expiresAt: p.expiresAt,
    }))
  );
  startRenewalReminderScheduler({
    appOrigin: resolveCanonicalAppOrigin() || undefined,
  });
  startMonthlySubjectsSyncScheduler();
  startContinuousMatchingListeners();
  registerSourceRescrapeCacheInvalidator(() => {
    clearLiveVacanciesCache();
    clearPipelineMatchMemoryCache();
    invalidateSaCompaniesCache();
  });
  void hydrateScrapedVacanciesStore()
    .then(() => Promise.all([buildOrGetSaVacancyPool(false), fetchSouthAfricanHiringAndTraining(false)]))
    .catch(() => undefined);
  startOfflineJobMatchScheduler({
    appOrigin: resolveCanonicalAppOrigin() || undefined,
    getAppOrigin: () => resolveCanonicalAppOrigin() || undefined,
    refreshJobs: async () => {
      if (isVacancyFeedCleared()) return;
      await runMultiPortalScrape({
        mergeWithExisting: true,
        maxListingPages: 500,
        maxPostingsPerPortal: 5000,
        useLlmDeduction: false,
      }).catch(() => null);
      invalidateSaCompaniesCache();
      await buildOrGetSaVacancyPool(true);
    },
    getMatchedVacanciesForResume: async (resume) => {
      const [poolResult, { employerVacancies, applicantStatsMap }] = await Promise.all([
        buildOrGetSaVacancyPool(false),
        loadEmployerJobsAndApplicantStats(),
      ]);
      const combinedPool = [...employerVacancies, ...poolResult.vacancies];
      const queried = queryAndPaginateVacancies(combinedPool, {
        limit: 50,
        matchesOnly: true,
        activeOnly: true,
        resume,
        applicantStatsMap,
      });
      return queried.vacancies
        .filter(
          (v: any) =>
            v?.matchBreakdown?.isMatch &&
            !v?.matchBreakdown?.qualificationGateHalted &&
            typeof v?.matchBreakdown?.score === 'number' &&
            v.matchBreakdown.score >= 50
        )
        .sort((a: any, b: any) => (b?.matchBreakdown?.score ?? 0) - (a?.matchBreakdown?.score ?? 0))
        .slice(0, 15)
        .map((v: any) => ({
          id: String(v.id || ''),
          title: String(v.title || ''),
          company: String(v.company || 'Employer'),
          city: v.city ? String(v.city) : undefined,
          province: v.province ? String(v.province) : undefined,
          closingDate: v.closingDate ? String(v.closingDate) : undefined,
          salaryDisplay: v.showSalaryOnListing === false ? undefined : v.verifiedSalaryDisplay || v.salaryRange || undefined,
          matchScore: typeof v?.matchBreakdown?.score === 'number' ? Math.round(v.matchBreakdown.score) : undefined,
          applicationUrl: v.applicationUrl ? String(v.applicationUrl) : undefined,
        }));
    },
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT} [${isDev ? 'development' : 'production'}]`);
  });
}

startServer();
