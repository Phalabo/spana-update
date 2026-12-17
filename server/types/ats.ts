export type UserRole = 'candidate' | 'admin';

export type JobMatchFrequency = 'every_2_days' | 'realtime' | 'daily' | 'weekly';

export type VerificationStatus =
  | 'unverified'
  | 'basic_verified'
  | 'biometric_verified'
  | 'flagged';

export type SubscriptionTier = 'none' | 'verified_annual';
export type SubscriptionStatus = 'inactive' | 'active' | 'past_due' | 'cancelled' | 'expired';

export type TransactionType =
  | 'cv_basic'
  | 'cv_clean_docs'
  | 'verified_profile_annual'
  | 'ad_strip'
  | 'ad_strip_bid';
export type TransactionStatus = 'pending' | 'success' | 'failed' | 'refunded';

export type CertificateCategory =
  | 'Matric / NSC'
  | 'SETA Learnership'
  | 'University / TVET'
  | 'Professional Licence'
  | 'Other';

export interface CertificateRecord {
  certificateId: string;
  title: string;
  issuer: string;
  certificateNumber?: string;
  issuedYear?: string;
  category: CertificateCategory;
  fileName?: string;
  mimeType?: string;
  verificationStatus: 'pending_subscription' | 'verified' | 'flagged';
  verificationNote?: string;
  verifiedAt?: string;
  createdAt: string;
}

export interface SavedCandidateProgress {
  resume: Record<string, unknown>;
  targetJob?: Record<string, unknown>;
  template: string;
  accentColor: string;
  currentFormStep?: number;
  updatedAt: string;
}

export interface UserInterestsProfile {
  categories: string[];
  keywords: string[];
  provinces: string[];
  updatedAt: string;
}

export interface UserDoc {
  uid: string;
  role: UserRole;
  isMasterAdmin?: boolean;
  idNumber?: string;
  email?: string;
  passwordHash: string;
  fullName?: string;
  verificationStatus: VerificationStatus;
  verifiedProfileActive?: boolean;
  creditBalance: number;
  subscriptionTier: SubscriptionTier;
  subscriptionInterval?: 'annual';
  subscriptionQuota?: number;
  subscriptionStatus: SubscriptionStatus;
  subscriptionStartedAt?: string;
  subscriptionExpiresAt?: string;
  lastPaymentAt?: string;
  lastPaymentAmountZar?: number;
  lastPaymentReference?: string;
  renewalRemindersSent?: string[];
  certificates?: CertificateRecord[];
  savedProgress?: SavedCandidateProgress;
  reviewFlag: boolean;
  flagReason?: string;
  lastOnlineAt?: string;
  jobMatchFrequency?: JobMatchFrequency;
  jobMatchOptOut?: boolean;
  jobMatchUnsubscribedAt?: string;
  adOptOut?: boolean;
  interestsProfile?: UserInterestsProfile;
  lastAutoMatchedEmailAt?: string;
  notifiedVacancyIds?: string[];
  dismissedVacancyIds?: string[];
  sentVacancyCanonicalKeys?: string[];
  matchedJobsSentHistory?: Array<{ vacancyId: string; sentAt: string; canonicalKey?: string }>;
  matchedJobsEmailSendTimestamps?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface AdvertisementDoc {
  adId: string;
  companyId?: string;
  ownerUid: string;
  companyName: string;
  placement: 'explore' | 'apply' | 'both';
  headline: string;
  body: string;
  ctaText: string;
  targetUrl: string;
  targetCategories: string[];
  targetProvinces: string[];
  targetKeywords?: string[];
  durationDays: number;
  slotPosition?: number;
  priceZar: number;
  frequentUsersSnapshot: number;
  startsAt?: string;
  endsAt?: string;
  lastPaidAt?: string;
  renewalRemindersSent?: string[];
  impressions: number;
  status: 'pending_payment' | 'active' | 'queued_replacement' | 'expired' | 'paused';
  paystackReference?: string;
  bidCount?: number;
  currentHighestBidZar?: number;
  highestBidId?: string;
  leadingBidderUid?: string;
  leadingBidderCompanyId?: string;
  leadingBidderCompanyName?: string;
  replacementLockedAdId?: string;
  replacesAdId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdBidDoc {
  bidId: string;
  targetAdId: string;
  targetAdOwnerUid: string;
  bidderUid: string;
  bidderCompanyId?: string;
  bidderCompanyName: string;
  bidderEmail?: string;
  isCurrentOwnerDefense: boolean;
  amountZar: number;
  chargedAmountZar: number;
  durationDays: number;
  placement: 'explore' | 'apply' | 'both';
  slotPosition: number;
  headline: string;
  body: string;
  ctaText: string;
  targetUrl: string;
  targetCategories: string[];
  targetProvinces: string[];
  targetKeywords?: string[];
  status: 'pending_payment' | 'leading' | 'outbid' | 'activated' | 'refund_pending' | 'cancelled';
  paystackReference?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ParsedResumeData {
  contactInfo: {
    fullName: string;
    email: string;
    phone: string;
    location: string;
    idNumber?: string;
  };
  summary: string;
  skills: string[];
  workHistory: Array<{
    company: string;
    role: string;
    startDate: string;
    endDate: string;
    highlights: string[];
  }>;
  education: Array<{
    institution: string;
    qualification: string;
    year: string;
  }>;
  certifications: string[];
  totalYearsExperience: number;
}

export interface TransactionDoc {
  transactionId: string;
  userId: string;
  amountZAR: number;
  type: TransactionType;
  paystackReference: string;
  status: TransactionStatus;
  planLabel?: string;
  paidAt?: string;
  expiresAt?: string;
  renewable?: boolean;
  metadata?: Record<string, unknown>;
  timestamp: string;
}

export interface VerificationLogDoc {
  verificationId: string;
  userId?: string;
  provider: 'smile_id' | 'certificate_registry';
  tier: 'basic_lookup' | 'certificate_verification';
  externalJobId?: string;
  status: 'pending' | 'verified' | 'failed' | 'flagged';
  flagged: boolean;
  summary: string;
  createdAt: string;
  updatedAt?: string;
}

export interface NotificationLogDoc {
  logId: string;
  recipientEmail: string;
  template: string;
  subject: string;
  relatedCollection?: string;
  relatedId?: string;
  status: 'sent' | 'queued' | 'failed';
  createdAt: string;
}

export interface AtsJobDoc {
  jobId: string;
  companyId: string;
  ownerUid: string;
  title: string;
  description: string;
  requiredSkills: string[];
  niceToHaveSkills?: string[];
  experienceRequired?: string;
  educationRequired?: string;
  workType?: 'Hybrid' | 'On-site' | 'Remote';
  city?: string;
  province?: string;
  industry?: string;
  salaryRange?: string;
  closingDate?: string;
  isFeatured: boolean;
  status: 'open' | 'closed' | 'paused';
  companyName?: string;
  companyCipcStatus?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AtsApplicationDoc {
  applicationId: string;
  jobId: string;
  companyId: string;
  candidateId: string;
  jobTitle?: string;
  companyName?: string;
  companyCipcStatus?: string;
  resumeParsedData: ParsedResumeData | Record<string, unknown>;
  aiMatchScore: number;
  aiMatchReasoning: string;
  status: 'applied' | 'shortlisted' | 'rejected' | 'hired';
  biometricCheckStatus?: 'not_required' | 'pending' | 'passed' | 'failed' | 'flagged';
  createdAt: string;
  updatedAt?: string;
}

export interface JwtSessionPayload {
  uid: string;
  role: UserRole;
  identifier: string;
  iat?: number;
  exp?: number;
}
