import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Request, Response, NextFunction } from 'express';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { findOneDoc, getDocById, setDocRecord, updateDocRecord } from '../db/firestoreStore.ts';
import { JwtSessionPayload, UserDoc, UserRole } from '../types/ats.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');

const BCRYPT_ROUNDS = 12;
const AUTH_COOKIE_NAME = 'spana_auth_token';
const RUNTIME_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  return process.env.JWT_SECRET?.trim() || RUNTIME_SESSION_SECRET;
}

function getFirebaseClientConfig(): { projectId?: string; apiKey?: string } {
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

const AUTH_ADMIN_APP_NAME = 'spana-firebase-auth';

function ensureFirebaseAuthApp() {
  const cfg = getFirebaseClientConfig();
  if (!cfg.projectId) return null;
  const existing = getApps().find((a) => a.name === AUTH_ADMIN_APP_NAME);
  const authApp = existing
    ? getApp(AUTH_ADMIN_APP_NAME)
    : initializeApp({ projectId: cfg.projectId }, AUTH_ADMIN_APP_NAME);
  return getAdminAuth(authApp);
}

export const MASTER_ADMIN_EMAIL = 'f.masingi@gmail.com';

export function isMasterAdminUser(user?: Pick<UserDoc, 'email' | 'isMasterAdmin'> | null): boolean {
  if (!user) return false;
  return Boolean(
    user.isMasterAdmin || (user.email && user.email.trim().toLowerCase() === MASTER_ADMIN_EMAIL)
  );
}

export async function verifyFirebaseIdToken(idToken: string): Promise<{
  uid: string;
  email?: string;
  emailVerified: boolean;
  fullName?: string;
}> {
  const cleanToken = String(idToken || '').trim();
  if (!cleanToken) {
    throw new Error('Firebase ID token is required.');
  }

  const cfg = getFirebaseClientConfig();

  // Primary verification: firebase-admin verifyIdToken (fetches public JWKS, no private key needed)
  try {
    const adminAuth = ensureFirebaseAuthApp();
    if (adminAuth) {
      const decoded = await adminAuth.verifyIdToken(cleanToken);
      return {
        uid: decoded.uid,
        email: decoded.email?.toLowerCase(),
        emailVerified: Boolean(decoded.email_verified),
        fullName: typeof decoded.name === 'string' ? decoded.name : undefined,
      };
    }
  } catch (adminErr) {
    // Fall through to Firebase Auth REST accounts:lookup if JWKS fetch or app check needs API lookup
    if (!cfg.apiKey) {
      throw new Error((adminErr as Error).message || 'Invalid Firebase ID token.');
    }
  }

  // Fallback verification: Identity Toolkit accounts:lookup using public web apiKey in firebase-applet-config.json
  if (cfg.apiKey) {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(cfg.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: cleanToken }),
        signal: AbortSignal.timeout(10000),
      }
    );
    const data: any = await res.json().catch(() => ({}));
    const fbUser = Array.isArray(data?.users) ? data.users[0] : null;
    if (res.ok && fbUser?.localId) {
      return {
        uid: String(fbUser.localId),
        email: fbUser.email ? String(fbUser.email).toLowerCase() : undefined,
        emailVerified: Boolean(fbUser.emailVerified),
        fullName: fbUser.displayName ? String(fbUser.displayName) : undefined,
      };
    }
  }

  throw new Error('Could not verify Firebase login session. Please sign in again.');
}

async function syncAdminMarkerIfNeeded(user: UserDoc): Promise<UserDoc> {
  const isMaster = Boolean(
    user.email && user.email.trim().toLowerCase() === MASTER_ADMIN_EMAIL
  );
  if (isMaster) {
    const now = new Date().toISOString();
    await setDocRecord('admins', user.uid, {
      uid: user.uid,
      email: MASTER_ADMIN_EMAIL,
      isMasterAdmin: true,
      createdAt: user.createdAt || now,
    });
    if (user.role !== 'admin' || !user.isMasterAdmin) {
      const updated = await updateDocRecord<UserDoc>('users', user.uid, {
        role: 'admin',
        isMasterAdmin: true,
        updatedAt: now,
      });
      if (updated) return updated;
    }
    return { ...user, role: 'admin', isMasterAdmin: true };
  }

  const adminMarker = await getDocById<{ uid: string; email?: string }>('admins', user.uid);
  if (adminMarker && user.role !== 'admin') {
    const updated = await updateDocRecord<UserDoc>('users', user.uid, {
      role: 'admin',
      updatedAt: new Date().toISOString(),
    });
    if (updated) return updated;
  }
  return user;
}

export async function loginOrCreateFirebaseCandidate(params: {
  idToken: string;
  fullName?: string;
}): Promise<{ user: UserDoc; token: string }> {
  const fb = await verifyFirebaseIdToken(params.idToken);
  const now = new Date().toISOString();
  const isMasterEmail = Boolean(fb.email && fb.email.toLowerCase() === MASTER_ADMIN_EMAIL && fb.emailVerified);

  let user = await getDocById<UserDoc>('users', fb.uid);
  if (!user && fb.email) {
    user = await findOneDoc<UserDoc>('users', 'email', fb.email);
  }

  if (!user) {
    const uid = fb.uid.replace(/[^a-zA-Z0-9_-]/g, '_');
    user = {
      uid,
      role: isMasterEmail ? 'admin' : 'candidate',
      isMasterAdmin: isMasterEmail,
      email: fb.email,
      fullName: params.fullName?.trim() || fb.fullName || undefined,
      passwordHash: 'firebase_google_oauth_account',
      verificationStatus: 'unverified',
      verifiedProfileActive: false,
      creditBalance: 0,
      subscriptionTier: 'none',
      subscriptionQuota: 0,
      subscriptionStatus: 'inactive',
      jobMatchFrequency: 'every_2_days',
      jobMatchOptOut: false,
      adOptOut: false,
      certificates: [],
      reviewFlag: false,
      flagReason: '',
      createdAt: now,
      updatedAt: now,
    };
    await setDocRecord('users', uid, user);
  } else {
    const nextName = params.fullName?.trim() || fb.fullName || user.fullName;
    const nextEmail = fb.email || user.email;
    const nextRole: UserRole = isMasterEmail ? 'admin' : user.role;
    const nextMaster = isMasterEmail ? true : Boolean(user.isMasterAdmin);
    if (
      nextName !== user.fullName ||
      nextEmail !== user.email ||
      nextRole !== user.role ||
      nextMaster !== Boolean(user.isMasterAdmin) ||
      !user.jobMatchFrequency
    ) {
      const updated = await updateDocRecord<UserDoc>('users', user.uid, {
        fullName: nextName,
        email: nextEmail,
        role: nextRole,
        isMasterAdmin: nextMaster,
        jobMatchFrequency: user.jobMatchFrequency || 'every_2_days',
        jobMatchOptOut: Boolean(user.jobMatchOptOut),
        adOptOut: Boolean(user.adOptOut),
        updatedAt: now,
      });
      if (updated) user = updated;
    }
  }

  if (isMasterEmail || user.role === 'admin') {
    user = await syncAdminMarkerIfNeeded(user);
  }

  const token = signSessionToken(user);
  return { user, token };
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function signSessionToken(user: UserDoc): string {
  const payload: JwtSessionPayload = {
    uid: user.uid,
    role: user.role,
    identifier: user.email || user.idNumber || user.uid,
  };
  return jwt.sign(payload, getSessionSecret(), {
    algorithm: 'HS256',
    expiresIn: '7d',
    issuer: 'spana-by-phalabo',
  });
}

export function verifySessionToken(token: string): JwtSessionPayload {
  return jwt.verify(token, getSessionSecret(), {
    algorithms: ['HS256'],
    issuer: 'spana-by-phalabo',
  }) as JwtSessionPayload;
}

export function sanitizePublicUser(user: UserDoc): Omit<UserDoc, 'passwordHash'> {
  const { passwordHash: _omit, ...rest } = user;
  const master = isMasterAdminUser(user);
  return {
    ...rest,
    role: master ? 'admin' : rest.role,
    isMasterAdmin: master,
    jobMatchFrequency: rest.jobMatchFrequency || 'every_2_days',
    jobMatchOptOut: Boolean(rest.jobMatchOptOut),
    jobMatchUnsubscribedAt: rest.jobMatchUnsubscribedAt,
    adOptOut: Boolean(rest.adOptOut),
  };
}

export function setAuthSessionCookie(res: Response, token: string): void {
  const isHttps = Boolean(
    res.req?.secure ||
      res.req?.headers?.['x-forwarded-proto'] === 'https' ||
      process.env.NODE_ENV === 'production'
  );
  res.cookie(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: isHttps ? 'none' : 'lax',
    secure: isHttps,
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/',
  });
}

export function clearAuthSessionCookie(res: Response): void {
  const isHttps = Boolean(
    res.req?.secure ||
      res.req?.headers?.['x-forwarded-proto'] === 'https' ||
      process.env.NODE_ENV === 'production'
  );
  res.clearCookie(AUTH_COOKIE_NAME, { path: '/', sameSite: isHttps ? 'none' : 'lax', secure: isHttps });
  res.clearCookie(AUTH_COOKIE_NAME, { path: '/' });
}

export interface AuthenticatedRequest extends Request {
  authUser?: UserDoc;
  jwtPayload?: JwtSessionPayload;
}

export async function resolveUserFromRequest(req: Request): Promise<UserDoc | null> {
  const authHeader = req.headers.authorization;
  const bearerToken =
    authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const cookieToken = req.cookies?.[AUTH_COOKIE_NAME] || null;
  const token = bearerToken || cookieToken;
  if (!token) return null;

  // Try session cookie/JWT first
  try {
    const decoded = verifySessionToken(token);
    let user = await getDocById<UserDoc>('users', decoded.uid);
    if (user && (user.role === 'candidate' || user.role === 'admin')) {
      if (isMasterAdminUser(user) && user.role !== 'admin') {
        user = await syncAdminMarkerIfNeeded(user);
      }
      return user;
    }
  } catch {
    // Not a local session JWT — check if bearer token is a Firebase ID token
  }

  if (bearerToken) {
    try {
      const { user } = await loginOrCreateFirebaseCandidate({ idToken: bearerToken });
      return user;
    } catch {
      return null;
    }
  }

  return null;
}

export async function authenticateJwt(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const user = await resolveUserFromRequest(req);
    if (!user) {
      return res.status(401).json({ error: 'Please sign in with your Firebase profile to continue.' });
    }
    req.authUser = user;
    req.jwtPayload = {
      uid: user.uid,
      role: user.role,
      identifier: user.email || user.uid,
    };
    return next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired authentication session.' });
  }
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.authUser) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    const effectiveRole: UserRole = isMasterAdminUser(req.authUser) ? 'admin' : req.authUser.role;
    if (!allowedRoles.includes(effectiveRole)) {
      return res.status(403).json({
        error: `Forbidden. Requires one of roles: ${allowedRoles.join(', ')}.`,
      });
    }
    return next();
  };
}

export function requireMasterAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!req.authUser) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  if (!isMasterAdminUser(req.authUser)) {
    return res.status(403).json({
      error: 'Forbidden. Only the Master Admin can manage administrator privileges.',
    });
  }
  return next();
}
