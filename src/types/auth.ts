export type AuthUserRole = 'candidate' | 'employer' | 'admin';

export type JobMatchFrequency = 'every_2_days' | 'realtime' | 'daily' | 'weekly';

export type VerificationStatus =
  | 'unverified'
  | 'basic_verified'
  | 'biometric_verified'
  | 'flagged';

export interface AuthUser {
  uid: string;
  role: AuthUserRole;
  isMasterAdmin?: boolean;
  idNumber?: string;
  email?: string;
  fullName?: string;
  verificationStatus: VerificationStatus;
  creditBalance: number;
  subscriptionTier: 'none' | 'verified_annual' | 'starter' | 'growth' | 'enterprise';
  subscriptionQuota?: number;
  subscriptionStatus: 'inactive' | 'active' | 'past_due' | 'cancelled';
  verifiedProfileActive?: boolean;
  subscriptionStartedAt?: string;
  subscriptionExpiresAt?: string;
  lastPaymentAt?: string;
  lastPaymentAmountZar?: number;
  lastPaymentReference?: string;
  jobMatchFrequency?: JobMatchFrequency;
  jobMatchOptOut?: boolean;
  jobMatchUnsubscribedAt?: string;
  adOptOut?: boolean;
  reviewFlag: boolean;
  flagReason?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface AuthModalContext {
  defaultRole?: 'candidate' | 'employer';
  defaultMode?: 'login' | 'register';
  reason?: string;
}
