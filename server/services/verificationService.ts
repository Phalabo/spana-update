import crypto from 'node:crypto';
import {
  getDocById,
  updateDocRecord,
} from '../db/firestoreStore.ts';
import {
  CertificateCategory,
  CertificateRecord,
  UserDoc,
} from '../types/ats.ts';

export function isVerifiedAnnualSubscriptionActive(user: UserDoc | null | undefined): boolean {
  if (!user) return false;
  if (user.subscriptionTier !== 'verified_annual' || user.subscriptionStatus !== 'active') return false;
  if (user.subscriptionExpiresAt && new Date(user.subscriptionExpiresAt).getTime() <= Date.now()) {
    return false;
  }
  return true;
}

/**
 * Saves a candidate certificate under their Spana Profile (no external verification required).
 */
export async function verifyAndSaveCandidateCertificate(params: {
  userId: string;
  title: string;
  issuer: string;
  certificateNumber?: string;
  issuedYear?: string;
  category?: CertificateCategory;
  fileName?: string;
  mimeType?: string;
}): Promise<{ certificate: CertificateRecord; user: UserDoc }> {
  const user = await getDocById<UserDoc>('users', params.userId);
  if (!user) throw new Error('Candidate account not found.');

  const cleanTitle = String(params.title || '').trim();
  const cleanIssuer = String(params.issuer || '').trim();
  if (cleanTitle.length < 3 || cleanIssuer.length < 2) {
    throw new Error('Certificate title and issuing institution/SETA are required.');
  }

  const now = new Date().toISOString();
  const certNumber = params.certificateNumber ? String(params.certificateNumber).trim() : undefined;

  const certificate: CertificateRecord = {
    certificateId: `cert-${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
    title: cleanTitle.slice(0, 140),
    issuer: cleanIssuer.slice(0, 120),
    certificateNumber: certNumber?.slice(0, 60),
    issuedYear: params.issuedYear ? String(params.issuedYear).trim().slice(0, 10) : undefined,
    category: params.category || 'Other',
    fileName: params.fileName ? String(params.fileName).trim().slice(0, 140) : undefined,
    mimeType: params.mimeType ? String(params.mimeType).trim().slice(0, 60) : undefined,
    verificationStatus: 'verified',
    verificationNote: `Saved under your Spana Profile (${cleanIssuer}).`,
    createdAt: now,
  };

  const existing = Array.isArray(user.certificates) ? user.certificates : [];
  const nextCertificates = [certificate, ...existing].slice(0, 25);

  const updatedUser = await updateDocRecord<UserDoc>('users', user.uid, {
    certificates: nextCertificates,
    updatedAt: now,
  });

  return { certificate, user: updatedUser || { ...user, certificates: nextCertificates } };
}
