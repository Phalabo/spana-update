import { initializeApp, getApps, getApp, FirebaseApp } from 'firebase/app';
import {
  getAuth,
  Auth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  User as FirebaseUser,
} from 'firebase/auth';
import {
  getFirestore,
  Firestore,
  collection,
  doc,
  getDoc,
  getDocs,
  getDocFromServer,
  query,
  where,
  limit,
  setDoc,
  updateDoc,
  deleteDoc,
  deleteField,
  writeBatch,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { ResumeData, TargetJob, TemplateId, AccentColor } from '../types/resume';

const CUSTOM_AUTH_DOMAINS = new Set(['spana.co.za', 'www.spana.co.za']);

const runtimeAuthDomain =
  typeof window !== 'undefined' && CUSTOM_AUTH_DOMAINS.has(window.location.hostname.toLowerCase())
    ? window.location.hostname.toLowerCase()
    : firebaseConfig.authDomain;

const effectiveFirebaseConfig = {
  ...firebaseConfig,
  authDomain: runtimeAuthDomain,
};

const app: FirebaseApp =
  getApps().length > 0 ? getApp() : initializeApp(effectiveFirebaseConfig);

const databaseId = (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId;

export const auth: Auth = getAuth(app);
export const db: Firestore = databaseId ? getFirestore(app, databaseId) : getFirestore(app);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account',
});

let popupSignInInProgress = false;

export function isFirebasePopupSignInInProgress(): boolean {
  return popupSignInInProgress;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function signInWithGoogle(): Promise<{
  firebaseUser: FirebaseUser;
  idToken: string;
}> {
  popupSignInInProgress = true;
  try {
    const credentialResult = await signInWithPopup(auth, googleProvider);
    const idToken = await credentialResult.user.getIdToken();
    return {
      firebaseUser: credentialResult.user,
      idToken,
    };
  } finally {
    popupSignInInProgress = false;
  }
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}

export { onAuthStateChanged };
export type { FirebaseUser };

export interface CandidateProfileRecord {
  uid: string;
  email: string;
  displayName?: string;
  template: TemplateId;
  accentColor: AccentColor;
  resume: ResumeData;
  targetJob?: TargetJob;
  currentFormStep?: number;
  updatedAt?: unknown;
  updatedAtIso?: string;
}

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined && typeof item !== 'function' && !(typeof item === 'number' && !Number.isFinite(item)))
      .map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    if (value instanceof Date) {
      return value.toISOString() as unknown as T;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined || typeof v === 'function') continue;
      if (typeof v === 'number' && !Number.isFinite(v)) continue;
      out[k] = stripUndefinedDeep(v);
    }
    return out as T;
  }
  if (typeof value === 'number' && !Number.isFinite(value)) {
    return null as unknown as T;
  }
  return value;
}

function prepareSafeResumeForFirestore(resume: ResumeData): ResumeData {
  return stripUndefinedDeep(resume);
}

function extractIsoTimestamp(ts: unknown): string | undefined {
  if (!ts) return undefined;
  if (typeof ts === 'string') return ts;
  if (typeof ts === 'object' && ts !== null && 'toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
    try {
      return (ts as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export async function loadCandidateProfileFromFirestore(
  uid: string
): Promise<CandidateProfileRecord | null> {
  const path = `profiles/${uid}`;
  try {
    const ref = doc(db, 'profiles', uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const raw = snap.data() as CandidateProfileRecord;
    return {
      ...raw,
      updatedAtIso: extractIsoTimestamp(raw.updatedAt),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveCandidateProfileToFirestore(
  uid: string,
  payload: Omit<CandidateProfileRecord, 'uid' | 'updatedAt' | 'updatedAtIso'>
): Promise<void> {
  const path = `profiles/${uid}`;
  try {
    const ref = doc(db, 'profiles', uid);
    const existing = await getDoc(ref);
    const cleanResume = prepareSafeResumeForFirestore(payload.resume);
    const safeTemplate = String(payload.template || 'modern').trim().slice(0, 60) || 'modern';
    const rawAccent = String(payload.accentColor || '#0f172a').trim().slice(0, 20);
    const safeAccent = rawAccent.length >= 4 ? rawAccent : '#0f172a';
    const baseData: Record<string, unknown> = {
      email: (payload.email || auth.currentUser?.email || '').slice(0, 254),
      template: safeTemplate,
      accentColor: safeAccent,
      resume: cleanResume,
      updatedAt: serverTimestamp(),
    };
    if (payload.displayName) {
      baseData.displayName = payload.displayName.slice(0, 160);
    }
    if (payload.targetJob) {
      baseData.targetJob = stripUndefinedDeep(payload.targetJob);
    }
    if (
      typeof payload.currentFormStep === 'number' &&
      Number.isFinite(payload.currentFormStep) &&
      payload.currentFormStep >= 1 &&
      payload.currentFormStep <= 10
    ) {
      baseData.currentFormStep = Math.round(payload.currentFormStep);
    }

    if (existing.exists()) {
      const existingData = existing.data() || {};
      if (existingData.uid === uid && isFirestoreTimestampLike(existingData.createdAt)) {
        await updateDoc(ref, baseData);
      } else {
        await deleteDoc(ref);
        await setDoc(ref, {
          uid,
          ...baseData,
          createdAt: serverTimestamp(),
        });
      }
    } else {
      await setDoc(ref, {
        uid,
        ...baseData,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCandidateProfileFromFirestore(uid: string): Promise<void> {
  const path = `profiles/${uid}`;
  try {
    await deleteDoc(doc(db, 'profiles', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export interface FirestoreScraperTargetRecord {
  targetId: string;
  portalId: string;
  name: string;
  sector: 'public_sector' | 'institution' | 'company';
  baseUrl: string;
  entryUrls: string[];
  allowedHosts?: string[];
  defaultProvince?: string;
  defaultOrg?: string;
  industry?: string;
  enabled: boolean;
  deleted?: boolean;
  isBuiltinOverride?: boolean;
  addedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  createdAtIso?: string;
  updatedAtIso?: string;
}

const VALID_DOC_ID_RE = /^[a-zA-Z0-9_-]{4,128}$/;

const utf8Encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

function utf8ByteLength(str: string): number {
  if (utf8Encoder) return utf8Encoder.encode(str).length;
  return unescape(encodeURIComponent(str)).length;
}

function truncateUtf8(str: string, maxBytes: number): string {
  if (!str) return '';
  if (maxBytes <= 0) return '';
  if (str.length * 3 <= maxBytes) return str;
  if (utf8ByteLength(str) <= maxBytes) return str;

  let lo = 0;
  let hi = str.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (utf8ByteLength(str.slice(0, mid)) <= maxBytes) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  let end = lo;
  // Avoid cutting inside a UTF-16 surrogate pair
  if (end > 0) {
    const lastCode = str.charCodeAt(end - 1);
    if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
      end--;
    }
  }
  return str.slice(0, end);
}

function isFirestoreTimestampLike(val: unknown): boolean {
  if (!val || typeof val !== 'object') return false;
  if (val instanceof Timestamp) return true;
  if (
    typeof (val as { toDate?: unknown }).toDate === 'function' &&
    typeof (val as { toMillis?: unknown }).toMillis === 'function'
  ) {
    return true;
  }
  return false;
}

function sanitizeBoundedStringList(arr: unknown, maxItems: number, maxItemBytes = 1000): string[] {
  if (!Array.isArray(arr)) return [];
  return arr
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .slice(0, maxItems)
    .map((item) => truncateUtf8(item.trim(), maxItemBytes));
}

function sanitizeMapForRuleCap(val: unknown, maxKeys = 30): Record<string, unknown> | undefined {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return undefined;
  const cleaned = stripUndefinedDeep(val as Record<string, unknown>);
  const entries = Object.entries(cleaned).slice(0, maxKeys);
  if (entries.length === 0) return undefined;
  return Object.fromEntries(entries);
}

function sanitizeScraperTargetForFirestore(raw: Record<string, any>): {
  id: string;
  immutableCreateFields: Record<string, unknown>;
  mutableFields: Record<string, unknown>;
} {
  const rawId = String(raw.targetId || raw.portalId || '').trim();
  const safeId = VALID_DOC_ID_RE.test(rawId)
    ? rawId
    : rawId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128).padEnd(4, '_');
  const rawSector = String(raw.sector || 'company').trim();
  const sector: 'public_sector' | 'institution' | 'company' =
    rawSector === 'public_sector' || rawSector === 'institution' || rawSector === 'company'
      ? rawSector
      : 'company';
  const baseUrl = String(raw.baseUrl || raw.entryUrls?.[0] || '').trim().slice(0, 500) || 'https://spana.co.za';
  const entryUrls = sanitizeBoundedStringList(
    Array.isArray(raw.entryUrls) && raw.entryUrls.length > 0 ? raw.entryUrls : [baseUrl],
    20,
    1000
  );
  if (entryUrls.length === 0) entryUrls.push(baseUrl);

  const mutableFields: Record<string, unknown> = {
    name: String(raw.name || baseUrl).trim().slice(0, 160) || 'Custom Portal',
    sector,
    baseUrl,
    entryUrls,
    enabled: raw.enabled !== false,
  };
  const allowedHosts = sanitizeBoundedStringList(raw.allowedHosts, 20, 255);
  if (allowedHosts.length > 0) mutableFields.allowedHosts = allowedHosts;
  if (typeof raw.defaultProvince === 'string' && raw.defaultProvince.trim()) {
    mutableFields.defaultProvince = raw.defaultProvince.trim().slice(0, 80);
  }
  if (typeof raw.defaultOrg === 'string' && raw.defaultOrg.trim()) {
    mutableFields.defaultOrg = raw.defaultOrg.trim().slice(0, 160);
  }
  if (typeof raw.industry === 'string' && raw.industry.trim()) {
    mutableFields.industry = raw.industry.trim().slice(0, 120);
  }
  if (typeof raw.deleted === 'boolean') {
    mutableFields.deleted = raw.deleted;
  }
  if (typeof raw.isBuiltinOverride === 'boolean') {
    mutableFields.isBuiltinOverride = raw.isBuiltinOverride;
  }
  if (typeof raw.addedBy === 'string' && raw.addedBy.trim()) {
    mutableFields.addedBy = raw.addedBy.trim().slice(0, 128);
  }

  return {
    id: safeId,
    immutableCreateFields: {
      targetId: safeId,
      portalId: safeId,
    },
    mutableFields,
  };
}

export async function listAdminScraperTargetsFromFirestore(): Promise<FirestoreScraperTargetRecord[]> {
  if (!auth.currentUser?.uid) return [];
  const path = 'scraper_targets';
  try {
    const q = query(collection(db, path), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const raw = d.data() as FirestoreScraperTargetRecord;
      return {
        ...raw,
        targetId: raw.targetId || d.id,
        portalId: raw.portalId || d.id,
        createdAtIso: extractIsoTimestamp(raw.createdAt),
        updatedAtIso: extractIsoTimestamp(raw.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveAdminScraperTargetToFirestore(target: Record<string, any>): Promise<void> {
  if (!auth.currentUser?.uid) return;
  const { id, immutableCreateFields, mutableFields } = sanitizeScraperTargetForFirestore(target);
  const path = `scraper_targets/${id}`;
  try {
    const ref = doc(db, 'scraper_targets', id);
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        ...mutableFields,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...immutableCreateFields,
        ...mutableFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteAdminScraperTargetFromFirestore(portalId: string): Promise<void> {
  if (!auth.currentUser?.uid) return;
  const cleanId = String(portalId || '').trim();
  if (!VALID_DOC_ID_RE.test(cleanId)) return;
  const path = `scraper_targets/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'scraper_targets', cleanId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

function sanitizeScrapedVacancyForFirestore(raw: Record<string, any>): {
  id: string;
  immutableCreateFields: Record<string, unknown>;
  mutableFields: Record<string, unknown>;
} | null {
  const rawId = String(raw.id || '').replace(/^(?:portal-explore-|apply-)/, '').trim();
  if (!VALID_DOC_ID_RE.test(rawId)) return null;
  const rawSector = String(raw.sector || 'company').trim();
  const sector: 'public_sector' | 'institution' | 'company' =
    rawSector === 'public_sector' || rawSector === 'institution' || rawSector === 'company'
      ? rawSector
      : 'company';
  const portalId = truncateUtf8(String(raw.portalId || 'custom').trim(), 128);
  if (utf8ByteLength(portalId) < 2) return null;

  const jobTitle = truncateUtf8(String(raw.jobTitle || raw.title || 'Vacancy').trim(), 240) || 'Vacancy';
  const departmentOrCompany =
    truncateUtf8(String(raw.departmentOrCompany || raw.company || 'Employer').trim(), 200) || 'Employer';
  const postingUrl =
    truncateUtf8(String(raw.postingUrl || raw.sourceUrl || raw.applicationUrl || '').trim(), 1000);
  if (!postingUrl) return null;
  const scrapedAt =
    truncateUtf8(String(raw.scrapedAt || new Date().toISOString()).trim(), 64) || new Date().toISOString();

  const mutableFields: Record<string, unknown> = {
    jobTitle,
    departmentOrCompany,
    sector,
    postingUrl,
    scrapedAt,
  };

  if (typeof raw.portalName === 'string' && raw.portalName.trim()) {
    mutableFields.portalName = truncateUtf8(raw.portalName.trim(), 160);
  }
  if (typeof raw.department === 'string' && raw.department.trim()) {
    mutableFields.department = truncateUtf8(raw.department.trim(), 200);
  }
  if (typeof raw.institution === 'string' && raw.institution.trim()) {
    mutableFields.institution = truncateUtf8(raw.institution.trim(), 200);
  }
  if (typeof raw.directorate === 'string' && raw.directorate.trim()) {
    mutableFields.directorate = truncateUtf8(raw.directorate.trim(), 200);
  }
  if (typeof raw.numberOfPosts === 'string' && raw.numberOfPosts.trim()) {
    mutableFields.numberOfPosts = truncateUtf8(raw.numberOfPosts.trim(), 64);
  } else if (typeof raw.numberOfPosts === 'number' && Number.isFinite(raw.numberOfPosts)) {
    mutableFields.numberOfPosts = truncateUtf8(String(raw.numberOfPosts), 64);
  }
  if (typeof raw.employmentType === 'string' && raw.employmentType.trim()) {
    mutableFields.employmentType = truncateUtf8(raw.employmentType.trim(), 80);
  }
  if (typeof raw.location === 'string' && raw.location.trim()) {
    mutableFields.location = truncateUtf8(raw.location.trim(), 160);
  }
  if (typeof raw.province === 'string' && raw.province.trim()) {
    mutableFields.province = truncateUtf8(raw.province.trim(), 80);
  }
  if (typeof raw.industry === 'string' && raw.industry.trim()) {
    mutableFields.industry = truncateUtf8(raw.industry.trim(), 120);
  }
  if (Array.isArray(raw.requiredQualifications)) {
    mutableFields.requiredQualifications = sanitizeBoundedStringList(raw.requiredQualifications, 60, 500);
  }
  if (Array.isArray(raw.advantageousRequirements)) {
    mutableFields.advantageousRequirements = sanitizeBoundedStringList(raw.advantageousRequirements, 40, 400);
  }
  if (Array.isArray(raw.duties)) {
    mutableFields.duties = sanitizeBoundedStringList(raw.duties, 60, 500);
  }
  if (Array.isArray(raw.notes)) {
    mutableFields.notes = sanitizeBoundedStringList(raw.notes, 30, 500);
  }
  if (Array.isArray(raw.contradictions)) {
    mutableFields.contradictions = sanitizeBoundedStringList(raw.contradictions, 30, 400);
  }
  if (typeof raw.enquiries === 'string' && raw.enquiries.trim()) {
    mutableFields.enquiries = truncateUtf8(raw.enquiries.trim(), 240);
  }
  if (typeof raw.closingDate === 'string' && raw.closingDate.trim()) {
    mutableFields.closingDate = truncateUtf8(raw.closingDate.trim(), 64);
  }
  if (typeof raw.closingDateRaw === 'string' && raw.closingDateRaw.trim()) {
    mutableFields.closingDateRaw = truncateUtf8(raw.closingDateRaw.trim(), 120);
  }
  if (typeof raw.salary === 'string' && raw.salary.trim()) {
    mutableFields.salary = truncateUtf8(raw.salary.trim(), 240);
  }
  if (typeof raw.referenceNumber === 'string' && raw.referenceNumber.trim()) {
    mutableFields.referenceNumber = truncateUtf8(raw.referenceNumber.trim(), 120);
  }
  if (typeof raw.sourceUrl === 'string' && raw.sourceUrl.trim()) {
    mutableFields.sourceUrl = truncateUtf8(raw.sourceUrl.trim(), 1000);
  }
  if (typeof raw.originalText === 'string' && raw.originalText.trim()) {
    mutableFields.originalText = truncateUtf8(raw.originalText.trim(), 80000);
  }
  if (
    raw.originalTextSource === 'source_url' ||
    raw.originalTextSource === 'listing_page' ||
    raw.originalTextSource === 'table_row'
  ) {
    mutableFields.originalTextSource = raw.originalTextSource;
  }
  if (typeof raw.sourceScrapedAt === 'string' && raw.sourceScrapedAt.trim()) {
    mutableFields.sourceScrapedAt = truncateUtf8(raw.sourceScrapedAt.trim(), 64);
  }
  if (typeof raw.discoveredFromUrl === 'string' && raw.discoveredFromUrl.trim()) {
    mutableFields.discoveredFromUrl = truncateUtf8(raw.discoveredFromUrl.trim(), 1000);
  }
  if (typeof raw.description === 'string' && raw.description.trim()) {
    mutableFields.description = truncateUtf8(raw.description.trim(), 20000);
  }
  if (typeof raw.experienceRequired === 'string' && raw.experienceRequired.trim()) {
    mutableFields.experienceRequired = truncateUtf8(raw.experienceRequired.trim(), 240);
  }
  if (typeof raw.educationRequired === 'string' && raw.educationRequired.trim()) {
    mutableFields.educationRequired = truncateUtf8(raw.educationRequired.trim(), 240);
  }
  if (typeof raw.minimumQualification === 'string' && raw.minimumQualification.trim()) {
    mutableFields.minimumQualification = truncateUtf8(raw.minimumQualification.trim(), 240);
  }
  if (typeof raw.licenseRequired === 'string' && raw.licenseRequired.trim()) {
    mutableFields.licenseRequired = truncateUtf8(raw.licenseRequired.trim(), 160);
  }
  if (Array.isArray(raw.skills)) {
    mutableFields.skills = sanitizeBoundedStringList(raw.skills, 60, 160);
  }
  if (typeof raw.qualificationsUnclear === 'boolean') {
    mutableFields.qualificationsUnclear = raw.qualificationsUnclear;
  }
  const analysisMap = sanitizeMapForRuleCap(raw.analysis, 30);
  if (analysisMap) mutableFields.analysis = analysisMap;
  if (typeof raw.textHash === 'string' && raw.textHash.trim()) {
    mutableFields.textHash = truncateUtf8(raw.textHash.trim(), 128);
  }
  if (raw.extractionMethod === 'local_rules' || raw.extractionMethod === 'llm') {
    mutableFields.extractionMethod = raw.extractionMethod;
  }
  if (Array.isArray(raw.mandatoryQualifications)) {
    mutableFields.mandatoryQualifications = sanitizeBoundedStringList(raw.mandatoryQualifications, 60, 400);
  }
  if (Array.isArray(raw.preferredSkills)) {
    mutableFields.preferredSkills = sanitizeBoundedStringList(raw.preferredSkills, 60, 400);
  }
  const deducedMap = sanitizeMapForRuleCap(raw.deducedRequirements, 30);
  if (deducedMap) mutableFields.deducedRequirements = deducedMap;
  const paramsMap = sanitizeMapForRuleCap(raw.extractedParameters, 30);
  if (paramsMap) mutableFields.extractedParameters = paramsMap;
  const qualReqMap = sanitizeMapForRuleCap(raw.qualificationRequirements, 30);
  if (qualReqMap) mutableFields.qualificationRequirements = qualReqMap;
  if (typeof raw.deductionSummary === 'string' && raw.deductionSummary.trim()) {
    mutableFields.deductionSummary = truncateUtf8(raw.deductionSummary.trim(), 500);
  }
  if (typeof raw.deducedAt === 'string' && raw.deducedAt.trim()) {
    mutableFields.deducedAt = truncateUtf8(raw.deducedAt.trim(), 64);
  }

  return {
    id: rawId,
    immutableCreateFields: {
      id: rawId,
      portalId,
    },
    mutableFields,
  };
}

export async function listScrapedVacanciesFromFirestore(): Promise<Record<string, any>[]> {
  const path = 'scraped_vacancies';
  try {
    const q = query(
      collection(db, path),
      where('sector', 'in', ['public_sector', 'institution', 'company']),
      limit(2500)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const raw = d.data() as Record<string, any>;
      return {
        ...raw,
        id: raw.id || d.id,
        createdAt: extractIsoTimestamp(raw.createdAt) || raw.scrapedAt,
        updatedAt: extractIsoTimestamp(raw.updatedAt) || raw.scrapedAt,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

let scrapedVacanciesWriteTail: Promise<void> = Promise.resolve();

function enqueueScrapedVacancyWrite<T>(task: () => Promise<T>): Promise<T> {
  const next = scrapedVacanciesWriteTail.then(task, task);
  scrapedVacanciesWriteTail = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

async function fetchServerScrapedVacancySnap(docRef: ReturnType<typeof doc>): Promise<{
  snap: Awaited<ReturnType<typeof getDoc>> | null;
  error?: unknown;
}> {
  try {
    return { snap: await getDoc(docRef) };
  } catch (err1) {
    try {
      return { snap: await getDoc(docRef) };
    } catch (err2) {
      return { snap: null, error: err2 || err1 };
    }
  }
}

function buildCleanScrapedVacancyDoc(
  prepared: NonNullable<ReturnType<typeof sanitizeScrapedVacancyForFirestore>>,
  existingData: Record<string, any> | null
): Record<string, unknown> {
  const existingPortalId =
    existingData &&
    typeof existingData.portalId === 'string' &&
    utf8ByteLength(existingData.portalId) >= 2 &&
    utf8ByteLength(existingData.portalId) <= 128
      ? existingData.portalId
      : null;

  const hasTimestampCreatedAt = Boolean(existingData && isFirestoreTimestampLike(existingData.createdAt));

  return {
    ...prepared.immutableCreateFields,
    ...(existingPortalId ? { portalId: existingPortalId } : {}),
    ...prepared.mutableFields,
    createdAt: hasTimestampCreatedAt ? existingData!.createdAt : serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function canUseSafeUpdateOnExistingDoc(
  prepared: NonNullable<ReturnType<typeof sanitizeScrapedVacancyForFirestore>>,
  existingData: Record<string, any> | null
): existingData is Record<string, any> {
  if (!existingData) return false;
  if (existingData.id !== prepared.id) return false;
  if (
    typeof existingData.portalId !== 'string' ||
    utf8ByteLength(existingData.portalId) < 2 ||
    utf8ByteLength(existingData.portalId) > 128
  ) {
    return false;
  }
  if (!isFirestoreTimestampLike(existingData.createdAt)) return false;
  return true;
}

function buildCleanScrapedVacancyUpdatePayload(
  prepared: NonNullable<ReturnType<typeof sanitizeScrapedVacancyForFirestore>>,
  existingData: Record<string, any>
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    ...prepared.mutableFields,
    updatedAt: serverTimestamp(),
  };
  for (const key of Object.keys(existingData)) {
    if (
      key !== 'id' &&
      key !== 'portalId' &&
      key !== 'createdAt' &&
      key !== 'updatedAt' &&
      !(key in prepared.mutableFields)
    ) {
      payload[key] = deleteField();
    }
  }
  return payload;
}

async function upsertSingleScrapedVacancyDoc(
  prepared: NonNullable<ReturnType<typeof sanitizeScrapedVacancyForFirestore>>,
  existingSnap: Awaited<ReturnType<typeof getDoc>> | null
): Promise<void> {
  const ref = doc(db, 'scraped_vacancies', prepared.id);
  if (!existingSnap || !existingSnap.exists()) {
    await setDoc(ref, buildCleanScrapedVacancyDoc(prepared, null));
    return;
  }
  const existingData = existingSnap.data() || {};
  if (canUseSafeUpdateOnExistingDoc(prepared, existingData)) {
    try {
      await updateDoc(ref, buildCleanScrapedVacancyUpdatePayload(prepared, existingData));
      return;
    } catch {
      // Fall through to clean delete + recreate if existing doc violates an immutable field constraint
    }
  }
  await deleteDoc(ref);
  await setDoc(ref, buildCleanScrapedVacancyDoc(prepared, null));
}

export async function saveScrapedVacancyToFirestore(posting: Record<string, any>): Promise<void> {
  if (!auth.currentUser?.uid || !auth.currentUser.emailVerified) return;
  const prepared = sanitizeScrapedVacancyForFirestore(posting);
  if (!prepared) return;
  return enqueueScrapedVacancyWrite(async () => {
    const path = `scraped_vacancies/${prepared.id}`;
    try {
      const ref = doc(db, 'scraped_vacancies', prepared.id);
      const { snap: existing, error: readErr } = await fetchServerScrapedVacancySnap(ref);
      if (readErr) throw readErr;
      await upsertSingleScrapedVacancyDoc(prepared, existing);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  });
}

export async function saveScrapedVacanciesBatchToFirestore(
  postings: Record<string, any>[]
): Promise<void> {
  if (!auth.currentUser?.uid || !auth.currentUser.emailVerified || !Array.isArray(postings) || postings.length === 0) return;

  const dedupedPrepared = new Map<string, NonNullable<ReturnType<typeof sanitizeScrapedVacancyForFirestore>>>();
  for (const raw of postings) {
    const prepared = sanitizeScrapedVacancyForFirestore(raw);
    if (prepared) {
      dedupedPrepared.set(prepared.id, prepared);
    }
  }
  const allPrepared = Array.from(dedupedPrepared.values());
  if (allPrepared.length === 0) return;

  return enqueueScrapedVacancyWrite(async () => {
    const chunkSize = 20;
    for (let i = 0; i < allPrepared.length; i += chunkSize) {
      const slice = allPrepared.slice(i, i + chunkSize);
      const existingResults = await Promise.all(
        slice.map((prepared) => fetchServerScrapedVacancySnap(doc(db, 'scraped_vacancies', prepared.id)))
      );
      const batch = writeBatch(db);
      let ops = 0;
      let firstReadError: { error: unknown; path: string } | null = null;
      const legacyReplacements: Array<{
        prepared: NonNullable<ReturnType<typeof sanitizeScrapedVacancyForFirestore>>;
        existingSnap: Awaited<ReturnType<typeof getDoc>> | null;
      }> = [];
      for (let idx = 0; idx < slice.length; idx++) {
        const prepared = slice[idx];
        const { snap: existingSnap, error: readErr } = existingResults[idx];
        if (!existingSnap) {
          if (readErr && !firstReadError) {
            firstReadError = { error: readErr, path: `scraped_vacancies/${prepared.id}` };
          }
          continue;
        }
        const ref = doc(db, 'scraped_vacancies', prepared.id);
        if (!existingSnap.exists()) {
          batch.set(ref, buildCleanScrapedVacancyDoc(prepared, null));
          ops++;
        } else {
          const existingData = existingSnap.data() || {};
          if (canUseSafeUpdateOnExistingDoc(prepared, existingData)) {
            batch.update(ref, buildCleanScrapedVacancyUpdatePayload(prepared, existingData));
            ops++;
          } else {
            legacyReplacements.push({ prepared, existingSnap });
          }
        }
      }
      if (firstReadError && ops === 0 && legacyReplacements.length === 0) {
        handleFirestoreError(firstReadError.error, OperationType.GET, firstReadError.path);
      }
      if (ops > 0) {
        try {
          await batch.commit();
        } catch {
          // Recover from any concurrent-writer race or legacy doc mismatch and isolate per-doc failures
          let firstError: { error: unknown; path: string } | null = null;
          for (const prepared of slice) {
            const ref = doc(db, 'scraped_vacancies', prepared.id);
            const { snap: freshSnap, error: freshErr } = await fetchServerScrapedVacancySnap(ref);
            if (!freshSnap) {
              if (freshErr && !firstError) {
                firstError = { error: freshErr, path: `scraped_vacancies/${prepared.id}` };
              }
              continue;
            }
            try {
              await upsertSingleScrapedVacancyDoc(prepared, freshSnap);
            } catch (docErr) {
              if (!firstError) {
                firstError = { error: docErr, path: `scraped_vacancies/${prepared.id}` };
              }
            }
          }
          if (firstError) {
            handleFirestoreError(firstError.error, OperationType.WRITE, firstError.path);
          }
          continue;
        }
      }
      if (legacyReplacements.length > 0) {
        let firstLegacyError: { error: unknown; path: string } | null = null;
        for (const item of legacyReplacements) {
          try {
            await upsertSingleScrapedVacancyDoc(item.prepared, item.existingSnap);
          } catch (docErr) {
            if (!firstLegacyError) {
              firstLegacyError = { error: docErr, path: `scraped_vacancies/${item.prepared.id}` };
            }
          }
        }
        if (firstLegacyError) {
          handleFirestoreError(firstLegacyError.error, OperationType.WRITE, firstLegacyError.path);
        }
      }
    }
  });
}

export async function deleteScrapedVacancyFromFirestore(id: string): Promise<void> {
  if (!auth.currentUser?.uid) return;
  const cleanId = String(id || '').replace(/^(?:portal-explore-|apply-)/, '').trim();
  if (!VALID_DOC_ID_RE.test(cleanId)) return;
  return enqueueScrapedVacancyWrite(async () => {
    const path = `scraped_vacancies/${cleanId}`;
    try {
      await deleteDoc(doc(db, 'scraped_vacancies', cleanId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  });
}

export async function clearAllScrapedVacanciesFromFirestore(): Promise<void> {
  if (!auth.currentUser?.uid) return;
  return enqueueScrapedVacancyWrite(async () => {
    const path = 'scraped_vacancies';
    try {
      const snap = await getDocs(query(collection(db, path), limit(1000)));
      if (snap.empty) return;
      const chunkSize = 150;
      for (let i = 0; i < snap.docs.length; i += chunkSize) {
        const batch = writeBatch(db);
        for (const d of snap.docs.slice(i, i + chunkSize)) {
          batch.delete(d.ref);
        }
        await batch.commit();
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  });
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
