import { ResumeData, DeducedCandidateProfile } from './resume';

export type CandidateEducationLevel = 'High School' | 'Tertiary' | 'University' | 'Post Graduate';

export type CandidateProvince = 
  | 'Eastern Cape'
  | 'Free State'
  | 'Gauteng'
  | 'KwaZulu-Natal'
  | 'Limpopo'
  | 'Mpumalanga'
  | 'Northern Cape'
  | 'North West'
  | 'Western Cape'
  | 'Remote';

export interface CandidateCard {
  id: string;
  candidateCode: string;
  role: string;
  experienceYears: number;
  experienceLevel: 'Entry (1-2 yrs)' | 'Mid (3-5 yrs)' | 'Senior (6+ yrs)' | 'Lead / Executive';
  educationLevel: CandidateEducationLevel;
  highestQualification: string;
  institution: string;
  city: string;
  province: CandidateProvince;
  drivingLicense: string;
  skills: string[];
  summary: string;
  status: 'Actively Looking' | 'Open to Offers' | 'Immediate Start';
  idVerified: boolean;
  
  // Sensitive Information (HIDDEN until approved)
  fullName: string;
  email: string;
  phone: string;
  whatsapp: string;
  idNumberMasked: string;
  fullCv: ResumeData;
  aiDeducedProfile?: DeducedCandidateProfile;
  
  // Recruitment Workflow state
  requestStatus: 'none' | 'pending' | 'approved' | 'declined';
  requestDetails?: {
    company: string;
    position: string;
    message?: string;
    requestedAt: string;
    approvedAt?: string;
  };
}

export interface CandidateFilters {
  searchQuery: string;
  province: string;
  educationLevel: string;
  drivingLicense: string;
  experienceLevel: string;
  selectedSkill: string;
  selectedSkills?: string[];
  selectedAptitudes?: string[];
  availabilityStatus?: string;
  idVerifiedOnly?: boolean;
}

export interface RecruiterProfile {
  id: string;
  recruiterCode: string;
  cipcNumberMasked: string;
  cipcVerified: boolean;
  companyName: string;
  recruiterName: string;
  email: string;
  phone: string;
  roleFocus: string;
  industry?: string;
  services?: string[];
  website?: string;
  companySize?: string;
  registrationType?: string;
  verificationDocRef?: string;
  province: CandidateProvince;
  city: string;
  summary: string;
  createdAt?: string;
  updatedAt?: string;
}

export type CompanyProfile = RecruiterProfile;

export interface CompanyVacancy {
  id: string;
  companyId: string;
  companyName: string;
  title: string;
  city: string;
  province: string;
  industry: string;
  workType: 'On-site' | 'Remote' | 'Hybrid';
  employmentType: 'Full-time' | 'Part-time' | 'Contract' | 'Permanent' | 'Learnership / Internship';
  jobLevel: string;
  salaryRange: string;
  experienceRequired: string;
  educationRequired: string;
  licenseRequired?: string;
  skills: string[];
  description: string;
  responsibilities: string[];
  requirements: string[];
  contactEmail?: string;
  applicationUrl?: string;
  closingDate?: string;
  applicationCount?: number;
  atsStage?: string;
  createdAt: string;
}

export interface CompanyAdvert {
  id: string;
  companyId?: string;
  companyName: string;
  headline: string;
  offeringType?: 'Service' | 'Product' | 'Service & Product';
  serviceCategory: string;
  priceOrOffer?: string;
  targetAudience: 'Job Seekers' | 'Companies' | 'Both';
  description: string;
  offerOrCta: string;
  targetRoles: string[];
  targetSkills: string[];
  targetProvince: string;
  websiteOrLink?: string;
  contactEmail?: string;
  contactPhone?: string;
  receiptId: string;
  paid: boolean;
  isCatalogListing?: boolean;
  closingDate?: string;
  durationDays?: number;
  createdAt: string;
}
