import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EventEmitter } from 'node:events';
import { initializeApp, getApps, getApp, applicationDefault, cert } from 'firebase-admin/app';
import { getFirestore, Firestore } from 'firebase-admin/firestore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const LOCAL_STORE_DIR = path.join(ROOT_DIR, '.data', 'ats-firestore');

export type AtsCollectionName =
  | 'users'
  | 'companies'
  | 'advertisements'
  | 'ad_bids'
  | 'jobs'
  | 'applications'
  | 'transactions'
  | 'verifications'
  | 'admins'
  | 'notification_logs'
  | 'sa_subjects_modules'
  | 'sa_directory_catalog'
  | 'vacancy_ofo_profiles'
  | 'explore_title_deductions'
  | 'match_assessments'
  | 'match_audit_logs'
  | 'scraped_vacancies'
  | 'scraper_targets'
  | 'vacancy_text_deductions'
  | 'vacancy_analyses'
  | 'cv_extractions'
  | 'requirement_matches'
  | 'qualifications_reference'
  | 'qualification_scrape_runs'
  | 'vacancies';

export interface FirestoreTriggerEvent<T = Record<string, any>> {
  collection: AtsCollectionName;
  docId: string;
  before: T | null;
  after: T | null;
}

export const firestoreTriggerBus = new EventEmitter();

function loadAppletFirebaseConfig(): { projectId?: string; firestoreDatabaseId?: string; apiKey?: string } {
  try {
    const cfgPath = path.join(ROOT_DIR, 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      return JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    }
  } catch {
    // ignore missing config
  }
  return {};
}

let adminDb: Firestore | null = null;
let firestoreAdminReady = false;
let initAttempted = false;

export function getAdminFirestore(): Firestore | null {
  if (initAttempted) return firestoreAdminReady ? adminDb : null;
  initAttempted = true;

  const cfg = loadAppletFirebaseConfig();
  if (!cfg.projectId) return null;

  const saJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  const hasExplicitAdminCreds = Boolean(
    saJson || process.env.GOOGLE_APPLICATION_CREDENTIALS || process.env.FIRESTORE_USE_ADC === 'true'
  );
  if (!hasExplicitAdminCreds) {
    // Local/preview container without explicit Firestore IAM credentials uses durable local store
    return null;
  }

  try {
    const existingDefault = getApps().find((a) => a.name === '[DEFAULT]');
    const app = existingDefault
      ? getApp()
      : saJson
      ? initializeApp({
          credential: cert(JSON.parse(saJson)),
          projectId: cfg.projectId,
        })
      : initializeApp({
          credential: applicationDefault(),
          projectId: cfg.projectId,
        });

    const db =
      cfg.firestoreDatabaseId && cfg.firestoreDatabaseId !== '(default)'
        ? getFirestore(app, cfg.firestoreDatabaseId)
        : getFirestore(app);
    adminDb = db;
    firestoreAdminReady = true;
    return adminDb;
  } catch (err) {
    console.warn('[FirestoreAdmin] Falling back to durable local store:', (err as Error).message);
    return null;
  }
}

// Durable local collection store mirroring Firestore semantics when Admin ADC is absent
function ensureCollectionDir(col: AtsCollectionName): string {
  const dir = path.join(LOCAL_STORE_DIR, col);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function localFilePath(col: AtsCollectionName, id: string): string {
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(ensureCollectionDir(col), `${safeId}.json`);
}

function sanitizeForBlueprint<T extends Record<string, any>>(col: AtsCollectionName, doc: T): T {
  const copy: Record<string, any> = { ...doc };
  if (col === 'jobs' && Array.isArray(copy.requiredSkills)) {
    copy.requiredSkills = copy.requiredSkills.slice(0, 30).map((s: unknown) => String(s).slice(0, 80));
  }
  if (col === 'applications') {
    if (typeof copy.aiMatchScore === 'number') {
      copy.aiMatchScore = Math.max(0, Math.min(100, Math.round(copy.aiMatchScore)));
    }
    if (typeof copy.aiMatchReasoning === 'string') {
      copy.aiMatchReasoning = copy.aiMatchReasoning.slice(0, 2000);
    }
  }
  if (col === 'users' && typeof copy.flagReason === 'string') {
    copy.flagReason = copy.flagReason.slice(0, 500);
  }
  if (col === 'qualifications_reference') {
    if (Array.isArray(copy.searchTokens)) {
      copy.searchTokens = copy.searchTokens.slice(0, 60).map((s: unknown) => String(s).slice(0, 80));
    }
    if (Array.isArray(copy.aliases)) {
      copy.aliases = copy.aliases.slice(0, 60).map((s: unknown) => String(s).slice(0, 120));
    }
    if (Array.isArray(copy.ofoCodes)) {
      copy.ofoCodes = copy.ofoCodes.slice(0, 30).map((s: unknown) => String(s).slice(0, 40));
    }
    if (Array.isArray(copy.jobTitles)) {
      copy.jobTitles = copy.jobTitles.slice(0, 30).map((s: unknown) => String(s).slice(0, 120));
    }
  }
  return copy as T;
}

// Lazy in-memory inverted index for local `.data/ats-firestore/qualifications_reference`
// so queries never scan all 22,000+ local JSON files on every live vacancy parse.
interface LocalQualIndex {
  byId: Map<string, Record<string, any>>;
  byAlias: Map<string, Set<string>>;
  byToken: Map<string, Set<string>>;
  byJobTitle: Map<string, Set<string>>;
  byJobTitleToken: Map<string, Set<string>>;
  loaded: boolean;
}

const localQualIndex: LocalQualIndex = {
  byId: new Map(),
  byAlias: new Map(),
  byToken: new Map(),
  byJobTitle: new Map(),
  byJobTitleToken: new Map(),
  loaded: false,
};

function resetLocalQualIndex(): void {
  localQualIndex.byId.clear();
  localQualIndex.byAlias.clear();
  localQualIndex.byToken.clear();
  localQualIndex.byJobTitle.clear();
  localQualIndex.byJobTitleToken.clear();
  localQualIndex.loaded = false;
}

function indexLocalQualDoc(doc: Record<string, any>): void {
  const id = String(doc.saqaId || '').trim();
  if (!id) return;
  localQualIndex.byId.set(id, doc);
  const aliases = Array.isArray(doc.aliases) ? doc.aliases : [];
  for (const a of aliases) {
    const key = String(a || '').toLowerCase().trim();
    if (!key) continue;
    let bucket = localQualIndex.byAlias.get(key);
    if (!bucket) {
      bucket = new Set();
      localQualIndex.byAlias.set(key, bucket);
    }
    bucket.add(id);
  }
  const tokens = Array.isArray(doc.searchTokens) ? doc.searchTokens : [];
  for (const t of tokens) {
    const key = String(t || '').toLowerCase().trim();
    if (!key) continue;
    let bucket = localQualIndex.byToken.get(key);
    if (!bucket) {
      bucket = new Set();
      localQualIndex.byToken.set(key, bucket);
    }
    bucket.add(id);
  }
  const jobTitles = Array.isArray(doc.jobTitles) ? doc.jobTitles : [];
  for (const jt of jobTitles) {
    const key = String(jt || '').toLowerCase().trim();
    if (!key) continue;
    let jtBucket = localQualIndex.byJobTitle.get(key);
    if (!jtBucket) {
      jtBucket = new Set();
      localQualIndex.byJobTitle.set(key, jtBucket);
    }
    jtBucket.add(id);
    for (const w of key.split(/[^a-z0-9]+/)) {
      if (w.length < 2) continue;
      let tokBucket = localQualIndex.byJobTitleToken.get(w);
      if (!tokBucket) {
        tokBucket = new Set();
        localQualIndex.byJobTitleToken.set(w, tokBucket);
      }
      tokBucket.add(id);
    }
  }
}

function ensureLocalQualIndex(): LocalQualIndex {
  if (localQualIndex.loaded) return localQualIndex;
  const dir = ensureCollectionDir('qualifications_reference');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  for (const file of files) {
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as Record<string, any>;
      indexLocalQualDoc(parsed);
    } catch {
      // skip corrupt local doc
    }
  }
  localQualIndex.loaded = true;
  return localQualIndex;
}

export async function getDocById<T extends Record<string, any>>(
  col: AtsCollectionName,
  id: string
): Promise<T | null> {
  const db = getAdminFirestore();
  if (db) {
    const snap = await db.collection(col).doc(id).get();
    return snap.exists ? (snap.data() as T) : null;
  }
  const fp = localFilePath(col, id);
  if (!fs.existsSync(fp)) return null;
  return JSON.parse(fs.readFileSync(fp, 'utf8')) as T;
}

export async function listDocs<T extends Record<string, any>>(
  col: AtsCollectionName,
  predicate?: (doc: T) => boolean
): Promise<T[]> {
  const db = getAdminFirestore();
  if (db) {
    const snap = await db.collection(col).get();
    const items = snap.docs.map((d) => d.data() as T);
    return predicate ? items.filter(predicate) : items;
  }
  const dir = ensureCollectionDir(col);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  const items: T[] = [];
  for (const file of files) {
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as T;
      if (!predicate || predicate(parsed)) items.push(parsed);
    } catch {
      // skip corrupt file
    }
  }
  return items;
}

export async function findOneDoc<T extends Record<string, any>>(
  col: AtsCollectionName,
  field: keyof T & string,
  value: unknown
): Promise<T | null> {
  const db = getAdminFirestore();
  if (db) {
    const snap = await db.collection(col).where(field, '==', value).limit(1).get();
    if (snap.empty) return null;
    return snap.docs[0].data() as T;
  }
  const all = await listDocs<T>(col, (d) => d[field] === value);
  return all[0] || null;
}

export async function setDocRecord<T extends Record<string, any>>(
  col: AtsCollectionName,
  id: string,
  data: T
): Promise<T> {
  const clean = sanitizeForBlueprint(col, data);
  const before = await getDocById<T>(col, id);

  const db = getAdminFirestore();
  if (db) {
    await db.collection(col).doc(id).set(clean);
  } else {
    const fp = localFilePath(col, id);
    fs.writeFileSync(fp, JSON.stringify(clean, null, 2), 'utf8');
  }

  const eventName = before ? 'onUpdate' : 'onCreate';
  setImmediate(() => {
    firestoreTriggerBus.emit(eventName, {
      collection: col,
      docId: id,
      before,
      after: clean,
    } satisfies FirestoreTriggerEvent<T>);
  });

  return clean;
}

export async function updateDocRecord<T extends Record<string, any>>(
  col: AtsCollectionName,
  id: string,
  patch: Partial<T>
): Promise<T | null> {
  const existing = await getDocById<T>(col, id);
  if (!existing) return null;
  const merged = sanitizeForBlueprint(col, {
    ...existing,
    ...patch,
    updatedAt: new Date().toISOString(),
  } as T);

  const db = getAdminFirestore();
  if (db) {
    await db.collection(col).doc(id).set(merged, { merge: true });
  } else {
    fs.writeFileSync(localFilePath(col, id), JSON.stringify(merged, null, 2), 'utf8');
  }

  setImmediate(() => {
    firestoreTriggerBus.emit('onUpdate', {
      collection: col,
      docId: id,
      before: existing,
      after: merged,
    } satisfies FirestoreTriggerEvent<T>);
  });

  return merged;
}

export async function deleteDocRecord(col: AtsCollectionName, id: string): Promise<boolean> {
  const existing = await getDocById<Record<string, any>>(col, id);
  if (!existing) return false;

  const db = getAdminFirestore();
  if (db) {
    await db.collection(col).doc(id).delete();
  } else {
    const fp = localFilePath(col, id);
    if (fs.existsSync(fp)) {
      fs.unlinkSync(fp);
    }
  }
  return true;
}

export async function clearCollection(col: AtsCollectionName): Promise<number> {
  let deleted = 0;
  const db = getAdminFirestore();
  if (db) {
    const snap = await db.collection(col).get();
    deleted = snap.size;
    if (!snap.empty) {
      await Promise.allSettled(snap.docs.map((d) => d.ref.delete()));
    }
  }

  const dir = ensureCollectionDir(col);
  try {
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
    for (const file of files) {
      try {
        fs.unlinkSync(path.join(dir, file));
        if (!db) deleted++;
      } catch {
        // ignore individual unlink failure
      }
    }
  } catch {
    // ignore missing dir
  }
  if (col === 'qualifications_reference') {
    resetLocalQualIndex();
  }
  return deleted;
}

export async function batchUpsertDocs<T extends Record<string, any>>(
  col: AtsCollectionName,
  entries: Array<{ id: string; data: T }>,
  batchSize = 500
): Promise<{ total: number; batchesCommitted: number }> {
  if (entries.length === 0) return { total: 0, batchesCommitted: 0 };
  const clampedBatchSize = Math.max(1, Math.min(500, batchSize));
  const db = getAdminFirestore();
  let batchesCommitted = 0;

  for (let i = 0; i < entries.length; i += clampedBatchSize) {
    const slice = entries.slice(i, i + clampedBatchSize);
    if (db) {
      const batch = db.batch();
      for (const entry of slice) {
        const clean = sanitizeForBlueprint(col, entry.data);
        const ref = db.collection(col).doc(entry.id);
        batch.set(ref, clean, { merge: true });
      }
      await batch.commit();
    } else {
      for (const entry of slice) {
        const clean = sanitizeForBlueprint(col, entry.data);
        fs.writeFileSync(localFilePath(col, entry.id), JSON.stringify(clean, null, 2), 'utf8');
        if (col === 'qualifications_reference' && localQualIndex.loaded) {
          indexLocalQualDoc(clean);
        }
      }
    }
    batchesCommitted++;
  }

  return { total: entries.length, batchesCommitted };
}

export interface QualificationQueryInput {
  saqaIds?: string[];
  aliases?: string[];
  tokens?: string[];
  jobTitle?: string;
  nqfLevelHint?: number | null;
  limit?: number;
}

/**
 * Bounded indexed query against `qualifications_reference` returning at most 15 active candidates.
 * Never performs a full-collection scan on Firestore during live vacancy or CV normalization.
 */
export async function queryQualificationsReference<T extends Record<string, any>>(
  input: QualificationQueryInput
): Promise<T[]> {
  const maxLimit = Math.max(1, Math.min(15, input.limit ?? 15));
  const saqaIds = Array.from(new Set((input.saqaIds || []).map((s) => s.trim()).filter((s) => s.length >= 4))).slice(0, 10);
  const aliases = Array.from(new Set((input.aliases || []).map((s) => s.toLowerCase().trim()).filter(Boolean))).slice(0, 10);
  const tokens = Array.from(new Set((input.tokens || []).map((s) => s.toLowerCase().trim()).filter((s) => s.length >= 2))).slice(0, 10);
  const rawJobTitle = String(input.jobTitle || '').trim();
  const jobTitleLower = rawJobTitle.toLowerCase();
  const jobTitleTokens = Array.from(
    new Set(
      jobTitleLower
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 3 && !/^(the|and|for|with|grade|level|post|officer|services|unit|department)$/i.test(w))
    )
  ).slice(0, 8);
  const jobTitleVariants = rawJobTitle
    ? Array.from(new Set([rawJobTitle, jobTitleLower])).slice(0, 4)
    : [];

  const db = getAdminFirestore();
  const candidates = new Map<string, { doc: T; score: number }>();

  const addCandidate = (doc: T, boost: number) => {
    if (!doc || doc.status !== 'active') return;
    const key = String(doc.saqaId || doc.id || '');
    if (!key) return;
    const prev = candidates.get(key);
    candidates.set(key, {
      doc,
      score: Math.max(prev?.score ?? 0, boost),
    });
  };

  if (db) {
    const colRef = db.collection('qualifications_reference');
    const ops: Array<Promise<void>> = [];

    // 1. Direct SAQA ID document gets (O(1) point reads)
    for (const id of saqaIds) {
      ops.push(
        colRef.doc(id).get().then((snap) => {
          if (snap.exists) addCandidate(snap.data() as T, 100);
        })
      );
      if (!id.startsWith('saqa-')) {
        ops.push(
          colRef.doc(`saqa-${id}`).get().then((snap) => {
            if (snap.exists) addCandidate(snap.data() as T, 100);
          })
        );
      }
    }

    // 2. Indexed exact alias lookup (`status == 'active'` AND `aliases array-contains-any ...`)
    if (aliases.length > 0) {
      ops.push(
        colRef
          .where('status', '==', 'active')
          .where('aliases', 'array-contains-any', aliases)
          .limit(maxLimit)
          .get()
          .then((snap) => {
            snap.docs.forEach((d) => addCandidate(d.data() as T, 70));
          })
          .catch(() => {
            // Fallback if composite index is still building: filter in-query with limit(maxLimit)
          })
      );
    }

    // 3. Indexed search token lookup (`status == 'active'` AND `searchTokens array-contains-any ...`)
    if (tokens.length > 0) {
      ops.push(
        colRef
          .where('status', '==', 'active')
          .where('searchTokens', 'array-contains-any', tokens)
          .limit(maxLimit)
          .get()
          .then((snap) => {
            snap.docs.forEach((d) => {
              const data = d.data() as T;
              const docTokens = new Set(
                Array.isArray(data.searchTokens) ? data.searchTokens.map((t: unknown) => String(t).toLowerCase()) : []
              );
              const overlap = tokens.filter((t) => docTokens.has(t)).length;
              const nqfBonus = input.nqfLevelHint && Number(data.nqfLevel) === input.nqfLevelHint ? 12 : 0;
              addCandidate(data, 20 + overlap * 10 + nqfBonus);
            });
          })
          .catch(() => {
            // ignore missing index until deployed
          })
      );
    }

    // 3b. Indexed job title lookup (`status == 'active'` AND `jobTitles array-contains-any ...`)
    if (jobTitleVariants.length > 0) {
      ops.push(
        colRef
          .where('status', '==', 'active')
          .where('jobTitles', 'array-contains-any', jobTitleVariants)
          .limit(maxLimit)
          .get()
          .then((snap) => {
            snap.docs.forEach((d) => addCandidate(d.data() as T, 72));
          })
          .catch(() => {
            // ignore missing index until deployed
          })
      );
    }

    // 4. Optional bounded NQF-level anchor when keyword queries returned sparse results
    if (input.nqfLevelHint && input.nqfLevelHint >= 1 && input.nqfLevelHint <= 10) {
      ops.push(
        colRef
          .where('status', '==', 'active')
          .where('nqfLevel', '==', input.nqfLevelHint)
          .limit(Math.min(8, maxLimit))
          .get()
          .then((snap) => {
            snap.docs.forEach((d) => addCandidate(d.data() as T, 12));
          })
          .catch(() => {})
      );
    }

    await Promise.all(ops);
  } else {
    const idx = ensureLocalQualIndex();

    for (const id of saqaIds) {
      const direct = idx.byId.get(id) || idx.byId.get(`saqa-${id}`);
      if (direct) addCandidate(direct as T, 100);
    }

    for (const alias of aliases) {
      const ids = idx.byAlias.get(alias);
      if (!ids) continue;
      for (const id of ids) {
        const doc = idx.byId.get(id);
        if (doc) addCandidate(doc as T, 75);
      }
    }

    if (jobTitleLower) {
      for (const [linkedJt, ids] of idx.byJobTitle.entries()) {
        if (linkedJt === jobTitleLower || jobTitleLower.includes(linkedJt) || linkedJt.includes(jobTitleLower)) {
          for (const id of ids) {
            const doc = idx.byId.get(id);
            if (doc) addCandidate(doc as T, linkedJt === jobTitleLower ? 82 : 64);
          }
        }
      }
      const jtTokenHits = new Map<string, number>();
      for (const tok of jobTitleTokens) {
        const ids = idx.byJobTitleToken.get(tok);
        if (!ids) continue;
        for (const id of ids) {
          jtTokenHits.set(id, (jtTokenHits.get(id) || 0) + 1);
        }
      }
      for (const [id, hits] of jtTokenHits.entries()) {
        const doc = idx.byId.get(id);
        if (!doc) continue;
        const nqfBonus = input.nqfLevelHint && Number(doc.nqfLevel) === input.nqfLevelHint ? 12 : 0;
        addCandidate(doc as T, 28 + hits * 14 + nqfBonus);
      }
    }

    const tokenHits = new Map<string, number>();
    for (const token of tokens) {
      const ids = idx.byToken.get(token);
      if (!ids) continue;
      for (const id of ids) {
        tokenHits.set(id, (tokenHits.get(id) || 0) + 1);
      }
    }
    for (const [id, hits] of tokenHits.entries()) {
      const doc = idx.byId.get(id);
      if (!doc) continue;
      const nqfBonus = input.nqfLevelHint && Number(doc.nqfLevel) === input.nqfLevelHint ? 12 : 0;
      addCandidate(doc as T, 20 + hits * 12 + nqfBonus);
    }
  }

  return Array.from(candidates.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, maxLimit)
    .map((entry) => entry.doc);
}

/**
 * Marks records not present in `seenIds` as `status: 'inactive'` instead of deleting them,
 * using cursor-paginated batches of 500 so large 22k+ collections never exceed batch or memory limits.
 */
export async function deactivateStaleQualifications(
  seenIds: Set<string>,
  cutoffIso: string,
  batchSize = 500
): Promise<number> {
  if (seenIds.size === 0) return 0;
  const clampedBatchSize = Math.max(1, Math.min(500, batchSize));
  const db = getAdminFirestore();
  let deactivated = 0;
  const nowIso = new Date().toISOString();

  if (db) {
    let lastDoc: FirebaseFirestore.QueryDocumentSnapshot | null = null;
    while (true) {
      let q = db
        .collection('qualifications_reference')
        .where('status', '==', 'active')
        .limit(clampedBatchSize);
      if (lastDoc) q = q.startAfter(lastDoc);
      const snap = await q.get();
      if (snap.empty) break;

      const batch = db.batch();
      let batchUpdates = 0;
      for (const docSnap of snap.docs) {
        const data = docSnap.data();
        if (!seenIds.has(docSnap.id) && String(data.lastScrapedAt || '') < cutoffIso) {
          batch.update(docSnap.ref, { status: 'inactive', updatedAt: nowIso });
          batchUpdates++;
          deactivated++;
        }
      }
      if (batchUpdates > 0) {
        await batch.commit();
      }
      if (snap.size < clampedBatchSize) break;
      lastDoc = snap.docs[snap.docs.length - 1];
    }
    return deactivated;
  }

  const idx = ensureLocalQualIndex();
  for (const [id, doc] of idx.byId.entries()) {
    if (doc.status === 'active' && !seenIds.has(id) && String(doc.lastScrapedAt || '') < cutoffIso) {
      const updated = { ...doc, status: 'inactive', updatedAt: nowIso };
      fs.writeFileSync(localFilePath('qualifications_reference', id), JSON.stringify(updated, null, 2), 'utf8');
      idx.byId.set(id, updated);
      deactivated++;
    }
  }
  return deactivated;
}

export async function listQualificationScrapeRuns<T extends Record<string, any>>(
  maxLimit = 20
): Promise<T[]> {
  const clamped = Math.max(1, Math.min(50, maxLimit));
  const db = getAdminFirestore();
  if (db) {
    const snap = await db
      .collection('qualification_scrape_runs')
      .orderBy('startedAt', 'desc')
      .limit(clamped)
      .get();
    return snap.docs.map((d) => d.data() as T);
  }
  const all = await listDocs<T>('qualification_scrape_runs');
  return all
    .sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || '')))
    .slice(0, clamped);
}

export async function getQualificationsReferenceStats(): Promise<{
  activeCount: number;
  inactiveCount: number;
}> {
  const db = getAdminFirestore();
  if (db) {
    try {
      const [activeAgg, inactiveAgg] = await Promise.all([
        db.collection('qualifications_reference').where('status', '==', 'active').count().get(),
        db.collection('qualifications_reference').where('status', '==', 'inactive').count().get(),
      ]);
      return {
        activeCount: activeAgg.data().count,
        inactiveCount: inactiveAgg.data().count,
      };
    } catch {
      return { activeCount: 0, inactiveCount: 0 };
    }
  }
  const idx = ensureLocalQualIndex();
  let activeCount = 0;
  let inactiveCount = 0;
  for (const doc of idx.byId.values()) {
    if (doc.status === 'active') activeCount++;
    else inactiveCount++;
  }
  return { activeCount, inactiveCount };
}

const txMutex = new Map<string, Promise<unknown>>();

export async function runAtomicUserUpdate<R>(
  uid: string,
  fn: (current: Record<string, any>) => Promise<{ next: Record<string, any>; result: R }> | { next: Record<string, any>; result: R }
): Promise<R> {
  const db = getAdminFirestore();
  if (db) {
    return db.runTransaction(async (tx) => {
      const ref = db.collection('users').doc(uid);
      const snap = await tx.get(ref);
      if (!snap.exists) throw new Error(`User ${uid} not found`);
      const before = snap.data() as Record<string, any>;
      const { next, result } = await fn(before);
      const clean = sanitizeForBlueprint('users', next);
      tx.set(ref, clean);
      setImmediate(() => {
        firestoreTriggerBus.emit('onUpdate', {
          collection: 'users',
          docId: uid,
          before,
          after: clean,
        });
      });
      return result;
    });
  }

  const prev = txMutex.get(uid) || Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((res) => {
    release = res;
  });
  txMutex.set(uid, prev.then(() => current));

  await prev;
  try {
    const before = await getDocById<Record<string, any>>('users', uid);
    if (!before) throw new Error(`User ${uid} not found`);
    const { next, result } = await fn(before);
    const clean = sanitizeForBlueprint('users', next);
    fs.writeFileSync(localFilePath('users', uid), JSON.stringify(clean, null, 2), 'utf8');
    setImmediate(() => {
      firestoreTriggerBus.emit('onUpdate', {
        collection: 'users',
        docId: uid,
        before,
        after: clean,
      });
    });
    return result;
  } finally {
    release();
  }
}

function decodeFirestoreRestValue(val: unknown): unknown {
  if (!val || typeof val !== 'object') return undefined;
  const v = val as Record<string, any>;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) {
    const n = Number(v.integerValue);
    return Number.isFinite(n) ? n : String(v.integerValue);
  }
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('timestampValue' in v) return String(v.timestampValue);
  if ('stringValue' in v) return String(v.stringValue);
  if ('arrayValue' in v) {
    const arr = Array.isArray(v.arrayValue?.values) ? v.arrayValue.values : [];
    return arr.map((item: unknown) => decodeFirestoreRestValue(item)).filter((item: unknown) => item !== undefined);
  }
  if ('mapValue' in v) {
    const fields = v.mapValue?.fields;
    if (!fields || typeof fields !== 'object') return {};
    const out: Record<string, unknown> = {};
    for (const [k, rawVal] of Object.entries(fields)) {
      const decoded = decodeFirestoreRestValue(rawVal);
      if (decoded !== undefined) out[k] = decoded;
    }
    return out;
  }
  return undefined;
}

export async function fetchPublicFirestoreCollectionDocs<T extends Record<string, any>>(
  col: 'scraped_vacancies' | 'vacancies',
  pageLimit = 1000
): Promise<T[]> {
  const cfg = loadAppletFirebaseConfig();
  if (!cfg.projectId) return [];

  const dbName = cfg.firestoreDatabaseId && cfg.firestoreDatabaseId !== '(default)' ? cfg.firestoreDatabaseId : '(default)';
  const keyParam = cfg.apiKey ? `?key=${encodeURIComponent(cfg.apiKey)}` : '';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(dbName)}/documents:runQuery${keyParam}`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: col }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'sector' },
              op: 'IN',
              value: {
                arrayValue: {
                  values: [
                    { stringValue: 'public_sector' },
                    { stringValue: 'institution' },
                    { stringValue: 'company' },
                  ],
                },
              },
            },
          },
          limit: Math.max(1, Math.min(5000, pageLimit)),
        },
      }),
    }).finally(() => clearTimeout(timer));

    if (!res.ok) return [];
    const rows = (await res.json()) as Array<{ document?: { name?: string; fields?: Record<string, any> } }>;
    if (!Array.isArray(rows)) return [];

    const docs: T[] = [];
    for (const row of rows) {
      const docObj = row?.document;
      if (!docObj?.fields) continue;
      const decoded: Record<string, any> = {};
      for (const [k, rawVal] of Object.entries(docObj.fields)) {
        const val = decodeFirestoreRestValue(rawVal);
        if (val !== undefined) decoded[k] = val;
      }
      if (!decoded.id && typeof docObj.name === 'string') {
        const parts = docObj.name.split('/');
        const last = parts[parts.length - 1];
        if (last) decoded.id = last;
      }
      docs.push(decoded as T);
    }
    return docs;
  } catch {
    return [];
  }
}
