import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import dns from 'dns/promises';
import net from 'net';
import { createHash } from 'crypto';
import * as cheerio from 'cheerio';
import {
  cleanPlainTextPreserveLines,
  decodeHtmlEntities,
  extractSalaryIntelligence,
  extractStructuredVacancyDetails,
  hasExplicitSoftwareItSignal,
  inferHolisticSuitableQualifications,
  inferSpecificDisciplineLabel,
} from './vacancyExtractor.ts';
import {
  buildCanonicalVacancyHash,
  deduplicateIngestedVacancies,
  normalizeCanonicalVacancyUrl,
} from './backendMatchingEngine.ts';
import { extractVacancyMatchParametersDeterministic } from './occupationalProfileService.ts';
import { normalizeDirectJobApplicationUrl } from '../../src/utils/directJobUrl.ts';
import {
  batchUpsertDocs,
  clearCollection,
  deleteDocRecord,
  fetchPublicFirestoreCollectionDocs,
  listDocs,
  setDocRecord,
} from '../db/firestoreStore.ts';
import type {
  DeducedAcademicQualification,
  DeducedRequirementsBundle,
} from './vacancyExtractor.ts';
import {
  attachExploreLlmDeductionsSync,
  deduceExploreBatchWithLlm,
} from './exploreTitleLlmService.ts';
import {
  buildCanonicalVacancyText,
  buildDeterministicDeducedBundleForVacancy,
  computeVacancyTextHash,
  extractVacancyRequirementsWithHashCache,
  hasStoredCompleteDeduction,
} from './vacancyHashDeductionService.ts';
import type {
  VacancyAnalysis,
  VacancyExtractedParameters,
  VacancyQualificationRequirements,
} from '../../src/types/vacancy.ts';
import {
  analyzeVacancyOnce,
  clearVacancyAnalysisMemoryCache,
  computeVacancyAnalysisHash,
} from './vacancyAnalysisService.ts';
import { resolveVacancyQualificationRequirements } from './qualificationResolverService.ts';
import {
  dedupeSynonymousRequirements,
  excludeCompetenciesAndAptitudesFromRequirements,
  splitCompoundRequirementClauses,
} from '../../src/utils/qualificationHierarchy.ts';

export type PortalSector = 'public_sector' | 'institution' | 'company';

export interface SaPortalTarget {
  portalId: string;
  name: string;
  sector: PortalSector;
  baseUrl: string;
  entryUrls: string[];
  allowedHosts: string[];
  departmentPatterns: RegExp[];
  paginationPatterns: RegExp[];
  postingPatterns: RegExp[];
  defaultProvince: string;
  defaultOrg: string;
  industry: string;
  minDelayMs: number;
  maxJitterMs: number;
  isCustom?: boolean;
  enabled?: boolean;
  addedBy?: string;
  createdAt?: string;
}

export interface CustomScraperTargetDoc {
  targetId: string;
  portalId: string;
  name: string;
  sector: PortalSector;
  baseUrl: string;
  entryUrls: string[];
  allowedHosts?: string[];
  defaultProvince: string;
  defaultOrg?: string;
  industry: string;
  enabled?: boolean;
  deleted?: boolean;
  isBuiltinOverride?: boolean;
  addedBy?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ScrapedPortalPosting {
  id: string;
  jobTitle: string;
  departmentOrCompany: string;
  portalId: string;
  portalName: string;
  sector: PortalSector;
  location: string;
  province: string;
  industry: string;
  requiredQualifications: string[];
  duties: string[];
  closingDate: string;
  closingDateRaw: string;
  salary: string;
  referenceNumber: string;
  postingUrl: string;
  sourceUrl?: string;
  originalText?: string;
  originalTextSource?: 'source_url' | 'listing_page' | 'table_row';
  sourceScrapedAt?: string;
  discoveredFromUrl: string;
  scrapedAt: string;
  description: string;
  experienceRequired: string;
  educationRequired: string;
  minimumQualification?: string;
  licenseRequired?: string;
  department?: string;
  institution?: string;
  directorate?: string;
  numberOfPosts?: string | number;
  employmentType?:
    | 'Full-time'
    | 'Contract'
    | 'Permanent'
    | 'Sessional'
    | 'Temporary'
    | 'Fixed-term'
    | 'Part-time'
    | 'Learnership / Internship'
    | 'Not specified';
  advantageousRequirements?: string[];
  notes?: string[];
  enquiries?: string;
  contradictions?: string[];
  skills: string[];
  qualificationsUnclear: boolean;
  analysis?: VacancyAnalysis;
  textHash?: string;
  extractionMethod?: 'local_rules' | 'llm';
  mandatoryQualifications?: string[];
  preferredSkills?: string[];
  deducedRequirements?: DeducedRequirementsBundle;
  extractedParameters?: VacancyExtractedParameters;
  qualificationRequirements?: VacancyQualificationRequirements;
  deductionSummary?: string;
  deducedAt?: string;
}

export interface PortalCrawlSummary {
  portalId: string;
  portalName: string;
  sector: PortalSector;
  listingPagesVisited: number;
  uniquePostingUrlsFound: number;
  postingsExtracted: number;
  errors: string[];
}

export interface MultiPortalScrapeSnapshot {
  fetchedAt: string;
  postings: ScrapedPortalPosting[];
  summaries: PortalCrawlSummary[];
  deducedCount?: number;
  newlyScrapedCount?: number;
}

const DEFAULT_CRAWLER_UA = 'SpanaSAJobCrawler/1.0 (+https://spana.co.za; polite-indexer)';
export const MAX_VACANCIES_PER_PAGE = 100;
const SNAPSHOT_FILE = path.resolve(process.cwd(), '.data', 'sa-portal-scrape-cache.json');
const CONTROL_STATE_FILE = path.resolve(process.cwd(), '.data', 'scraper-control-state.json');
const DEFAULT_INDEPENDENT_VACANCIES_FILE = path.resolve(process.cwd(), 'data', 'vacancies.json');
const DEFAULT_INDEPENDENT_TARGETS_FILE = path.resolve(process.cwd(), 'data', 'scraper-targets.json');

export function getIndependentVacanciesFilePath(): string {
  return process.env.SPANA_VACANCIES_FILE
    ? path.resolve(process.env.SPANA_VACANCIES_FILE)
    : DEFAULT_INDEPENDENT_VACANCIES_FILE;
}

export function getIndependentTargetsFilePath(): string {
  return process.env.SPANA_TARGETS_FILE
    ? path.resolve(process.env.SPANA_TARGETS_FILE)
    : DEFAULT_INDEPENDENT_TARGETS_FILE;
}

interface IndependentVacanciesFileShape {
  version: number;
  updatedAt: string;
  vacanciesClearedAt: string | null;
  vacancies: ScrapedPortalPosting[];
}

function writeFileAtomic(filePath: string, content: string): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, content, 'utf-8');
  fs.renameSync(tmpPath, filePath);
}

export function readIndependentVacanciesFile(customPath?: string): IndependentVacanciesFileShape {
  const filePath = customPath || getIndependentVacanciesFilePath();
  try {
    if (!fs.existsSync(filePath)) {
      return {
        version: 1,
        updatedAt: new Date(0).toISOString(),
        vacanciesClearedAt: null,
        vacancies: [],
      };
    }
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    if (Array.isArray(raw)) {
      return {
        version: 1,
        updatedAt: new Date().toISOString(),
        vacanciesClearedAt: null,
        vacancies: raw.filter((v) => v && typeof v === 'object' && v.id && v.postingUrl),
      };
    }
    const list = Array.isArray(raw?.vacancies)
      ? raw.vacancies
      : Array.isArray(raw?.postings)
      ? raw.postings
      : [];
    return {
      version: Number(raw?.version) || 1,
      updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
      vacanciesClearedAt:
        typeof raw?.vacanciesClearedAt === 'string' ? raw.vacanciesClearedAt : null,
      vacancies: list.filter((v: any) => v && typeof v === 'object' && v.id && (v.postingUrl || v.sourceUrl)),
    };
  } catch {
    return {
      version: 1,
      updatedAt: new Date(0).toISOString(),
      vacanciesClearedAt: null,
      vacancies: [],
    };
  }
}

export function writeIndependentVacanciesFile(
  vacancies: ScrapedPortalPosting[],
  opts?: { clearedAt?: string | null; customPath?: string }
): void {
  const filePath = opts?.customPath || getIndependentVacanciesFilePath();
  try {
    const payload: IndependentVacanciesFileShape = {
      version: 1,
      updatedAt: new Date().toISOString(),
      vacanciesClearedAt: opts?.clearedAt !== undefined ? opts.clearedAt : null,
      vacancies,
    };
    writeFileAtomic(filePath, JSON.stringify(payload));
  } catch {
    // Non-blocking independent file write
  }
}

function readIndependentTargetsFile(): CustomScraperTargetDoc[] {
  const filePath = getIndependentTargetsFilePath();
  try {
    if (!fs.existsSync(filePath)) return [];
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    const list = Array.isArray(raw) ? raw : Array.isArray(raw?.targets) ? raw.targets : [];
    return list.filter((t: any) => t && typeof t === 'object' && t.portalId && t.baseUrl);
  } catch {
    return [];
  }
}

function writeIndependentTargetsFile(targets: CustomScraperTargetDoc[]): void {
  const filePath = getIndependentTargetsFilePath();
  try {
    writeFileAtomic(
      filePath,
      JSON.stringify(
        {
          version: 1,
          updatedAt: new Date().toISOString(),
          targets,
        },
        null,
        2
      )
    );
  } catch {
    // Non-blocking targets persistence
  }
}

export function isVacancyFeedCleared(): boolean {
  try {
    const fileState = readIndependentVacanciesFile();
    if (fileState.vacancies.length > 0 && !fileState.vacanciesClearedAt) {
      return false;
    }
    if (fileState.vacanciesClearedAt && fileState.vacancies.length === 0) {
      return true;
    }
    if (!fs.existsSync(CONTROL_STATE_FILE)) return false;
    const raw = JSON.parse(fs.readFileSync(CONTROL_STATE_FILE, 'utf-8'));
    return Boolean(raw?.vacanciesClearedAt);
  } catch {
    return false;
  }
}

export function setVacancyFeedCleared(cleared: boolean): void {
  try {
    fs.mkdirSync(path.dirname(CONTROL_STATE_FILE), { recursive: true });
    fs.writeFileSync(
      CONTROL_STATE_FILE,
      JSON.stringify(
        {
          vacanciesClearedAt: cleared ? new Date().toISOString() : null,
          manualOnlyMode: true,
        },
        null,
        2
      ),
      'utf-8'
    );
  } catch {
    // Non-blocking control state write
  }
}

const TRACKING_QUERY_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'fbclid',
  'gclid',
  'mc_cid',
  'mc_eid',
  'ref',
]);

const DEFAULT_DEPARTMENT_PATTERNS: RegExp[] = [
  /department/i,
  /dept/i,
  /circular/i,
  /category/i,
  /ministry/i,
  /province/i,
  /division/i,
  /faculty/i,
  /business-unit/i,
];

const DEFAULT_PAGINATION_PATTERNS: RegExp[] = [
  /[?&](?:page|p|pg|paged|start|startRow|from|offset|cursor|after|pageNumber|currentPage|pagenum|pageNo|pageIndex|firstResult|page_no|pgno)=[a-z0-9_-]+/i,
  /\/(?:p|page|pages)\/\d+/i,
  /\/page-\d+/i,
];

const DEFAULT_POSTING_PATTERNS: RegExp[] = [
  /\/vacancy(?:\/|\b)/i,
  /\/vacancies\/[^/?#]+/i,
  /\/job(?:s)?\/(?:view|detail|\d+|[^/?#]{4,})/i,
  /\/(?:job-openings?|positions?|recruitment|opportunities|apply)\/[^/?#]+/i,
  /\/viewjob\.aspx/i,
  /\/jobdetail\.aspx/i,
  /\/post(?:ing)?s?\/[^/?#]+/i,
  /\/(?:requisition|opening|opportunity|bursary|learnership|internship|apprenticeship)s?\/[^/?#]+/i,
  /[?&](?:job_?id|vacancy_?id|posting_?id|post_?id|requisition_?id|job|id|u)=[a-z0-9_\-+/=]{2,}/i,
  /\/careers?\/(?!page\/|p\/|category\/|tag\/|department\/|about|contact|faq|privacy|terms)[^/?#]{5,}(?:\/[^/?#]+)?/i,
  /\/o\/[^/?#]+/i,
  /\b(?:vacancy|circular|advert|post|job|career|internship|learnership|bursary)\b[^?#]*\.pdf(?:[?#].*)?$/i,
];

export const SA_PORTAL_TARGETS: SaPortalTarget[] = [
  // National Central Public Hub + All 9 Provincial e-Recruitment Portals
  {
    portalId: 'dpsa',
    name: 'DPSA Public Service Vacancy Circular Hub',
    sector: 'public_sector',
    baseUrl: 'https://www.dpsa.gov.za',
    entryUrls: [
      'https://www.dpsa.gov.za/vacancy-circular/',
      'https://www.dpsa.gov.za/newsroom/psvc/',
    ],
    allowedHosts: ['www.dpsa.gov.za', 'dpsa.gov.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: [
      /\/vacancy-circular\/[^/?#]+\/.+/i,
      /\/vacancy[^/?#]*\/\d+/i,
      /circular[-_ ]?\d+.*\.(?:pdf|html?)$/i,
      /[?&](?:circular|vacancy_?id|post_?id|id)=[a-z0-9_-]+/i,
    ],
    defaultProvince: 'National',
    defaultOrg: 'Department of Public Service and Administration',
    industry: 'Public Service & Government',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'limpopo',
    name: 'Limpopo Provincial Government e-Recruitment',
    sector: 'public_sector',
    baseUrl: 'https://erecruitment.limpopo.gov.za',
    entryUrls: ['https://erecruitment.limpopo.gov.za/', 'https://erecruitment.limpopo.gov.za/vacancies'],
    allowedHosts: ['erecruitment.limpopo.gov.za', 'www.limpopo.gov.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Limpopo',
    defaultOrg: 'Limpopo Provincial Government',
    industry: 'Public Service & Government',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'eastern_cape',
    name: 'Eastern Cape Provincial e-Recruitment',
    sector: 'public_sector',
    baseUrl: 'https://erecruitment.ecotp.gov.za',
    entryUrls: ['https://erecruitment.ecotp.gov.za/', 'https://erecruitment.ecotp.gov.za/vacancies'],
    allowedHosts: ['erecruitment.ecotp.gov.za', 'www.ecprov.gov.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Eastern Cape',
    defaultOrg: 'Eastern Cape Provincial Government',
    industry: 'Public Service & Government',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'gauteng',
    name: 'Gauteng Provincial Government Jobs Portal',
    sector: 'public_sector',
    baseUrl: 'https://jobs.gauteng.gov.za',
    entryUrls: [
      'https://jobs.gauteng.gov.za/Public/Jobs.aspx',
      'https://jobs.gauteng.gov.za/Public/Default.aspx',
    ],
    allowedHosts: ['jobs.gauteng.gov.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: [
      ...DEFAULT_POSTING_PATTERNS,
      /\/ViewJob\.aspx/i,
      /[?&]u=[a-zA-Z0-9+/=]{8,}/i,
    ],
    defaultProvince: 'Gauteng',
    defaultOrg: 'Gauteng Provincial Government',
    industry: 'Public Service & Government',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'western_cape',
    name: 'Western Cape Government e-Recruitment',
    sector: 'public_sector',
    baseUrl: 'https://westerncapegov.erecruit.co',
    entryUrls: ['https://westerncapegov.erecruit.co/candidateapp/Jobs/Browse'],
    allowedHosts: ['westerncapegov.erecruit.co'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Western Cape',
    defaultOrg: 'Western Cape Government',
    industry: 'Public Service & Government',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'kwazulu_natal',
    name: 'KwaZulu-Natal Provincial e-Recruitment',
    sector: 'public_sector',
    baseUrl: 'https://www.kznonline.gov.za',
    entryUrls: ['https://www.kznonline.gov.za/index.php/vacancies'],
    allowedHosts: ['www.kznonline.gov.za', 'kznonline.gov.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'KwaZulu-Natal',
    defaultOrg: 'KwaZulu-Natal Provincial Government',
    industry: 'Public Service & Government',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'free_state',
    name: 'Free State Provincial Vacancies',
    sector: 'public_sector',
    baseUrl: 'https://erecruitment.fs.gov.za',
    entryUrls: ['https://erecruitment.fs.gov.za/'],
    allowedHosts: ['erecruitment.fs.gov.za', 'www.freestateonline.fs.gov.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Free State',
    defaultOrg: 'Free State Provincial Government',
    industry: 'Public Service & Government',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'mpumalanga',
    name: 'Mpumalanga Provincial Vacancies',
    sector: 'public_sector',
    baseUrl: 'https://erecruitment.mp.gov.za',
    entryUrls: ['https://erecruitment.mp.gov.za/'],
    allowedHosts: ['erecruitment.mp.gov.za', 'www.mpumalanga.gov.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Mpumalanga',
    defaultOrg: 'Mpumalanga Provincial Government',
    industry: 'Public Service & Government',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'north_west',
    name: 'North West Provincial e-Recruitment',
    sector: 'public_sector',
    baseUrl: 'https://erecruitment.nwpg.gov.za',
    entryUrls: ['https://erecruitment.nwpg.gov.za/'],
    allowedHosts: ['erecruitment.nwpg.gov.za', 'www.nwpg.gov.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'North West',
    defaultOrg: 'North West Provincial Government',
    industry: 'Public Service & Government',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'northern_cape',
    name: 'Northern Cape Provincial Vacancies',
    sector: 'public_sector',
    baseUrl: 'https://erecruitment.ncpg.gov.za',
    entryUrls: ['https://erecruitment.ncpg.gov.za/'],
    allowedHosts: ['erecruitment.ncpg.gov.za', 'www.northern-cape.gov.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Northern Cape',
    defaultOrg: 'Northern Cape Provincial Government',
    industry: 'Public Service & Government',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },

  // Public Institutions, SOEs & Universities (Same 2-Phase Method)
  {
    portalId: 'transnet',
    name: 'Transnet SOC Ltd Careers Portal',
    sector: 'institution',
    baseUrl: 'https://www.transnet.net',
    entryUrls: ['https://www.transnet.net/Careers/Pages/Vacancies.aspx'],
    allowedHosts: ['www.transnet.net', 'jobs.transnet.net'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Gauteng',
    defaultOrg: 'Transnet SOC Ltd',
    industry: 'Logistics & Transport',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'eskom',
    name: 'Eskom Recruitment Portal',
    sector: 'institution',
    baseUrl: 'https://secapps.eskom.co.za',
    entryUrls: ['https://secapps.eskom.co.za/sites/Recruitment/Pages/default.aspx'],
    allowedHosts: ['secapps.eskom.co.za', 'www.eskom.co.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Gauteng',
    defaultOrg: 'Eskom Holdings SOC Ltd',
    industry: 'Mining, Trade & Industrial',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'csir',
    name: 'CSIR Careers Hub',
    sector: 'institution',
    baseUrl: 'https://www.csir.co.za',
    entryUrls: ['https://www.csir.co.za/careers'],
    allowedHosts: ['www.csir.co.za', 'csir.co.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Gauteng',
    defaultOrg: 'CSIR South Africa',
    industry: 'Tech & Telecoms',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'uct',
    name: 'University of Cape Town Vacancies',
    sector: 'institution',
    baseUrl: 'https://uct.ac.za',
    entryUrls: ['https://uct.ac.za/jobs-uct/current-vacancies'],
    allowedHosts: ['uct.ac.za', 'www.uct.ac.za', 'jobs.uct.ac.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Western Cape',
    defaultOrg: 'University of Cape Town',
    industry: 'Education & Training',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },

  // Private SA Companies (Same 2-Phase Traversal Method)
  {
    portalId: 'shoprite',
    name: 'Shoprite Holdings Careers',
    sector: 'company',
    baseUrl: 'https://www.shopriteholdings.co.za',
    entryUrls: ['https://www.shopriteholdings.co.za/careers.html'],
    allowedHosts: ['www.shopriteholdings.co.za', 'careers.shoprite.co.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Western Cape',
    defaultOrg: 'Shoprite Holdings',
    industry: 'Retail & Hospitality',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'capitec',
    name: 'Capitec Bank Careers',
    sector: 'company',
    baseUrl: 'https://www.capitecbank.co.za',
    entryUrls: ['https://www.capitecbank.co.za/about-us/careers/'],
    allowedHosts: ['www.capitecbank.co.za', 'careers.capitecbank.co.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Western Cape',
    defaultOrg: 'Capitec Bank',
    industry: 'Banking & Finance',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'clicks',
    name: 'Clicks Group Careers',
    sector: 'company',
    baseUrl: 'https://www.clicksgroup.co.za',
    entryUrls: ['https://www.clicksgroup.co.za/careers/'],
    allowedHosts: ['www.clicksgroup.co.za', 'careers.clicksgroup.co.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Western Cape',
    defaultOrg: 'Clicks Group',
    industry: 'Retail & Hospitality',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'picknpay',
    name: 'Pick n Pay Careers Portal',
    sector: 'company',
    baseUrl: 'https://www.pnp.co.za',
    entryUrls: ['https://www.pnp.co.za/careers'],
    allowedHosts: ['www.pnp.co.za', 'careers.pnp.co.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Western Cape',
    defaultOrg: 'Pick n Pay',
    industry: 'Retail & Hospitality',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },

  // Expanded SA Metro Municipalities & National Public Entities
  {
    portalId: 'city_of_johannesburg',
    name: 'City of Johannesburg Vacancies',
    sector: 'public_sector',
    baseUrl: 'https://www.joburg.org.za',
    entryUrls: ['https://www.joburg.org.za/work_/Pages/Work%20in%20Joburg/Vacancies/Vacancies.aspx'],
    allowedHosts: ['www.joburg.org.za', 'joburg.org.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Gauteng',
    defaultOrg: 'City of Johannesburg',
    industry: 'Public Service & Government',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'city_of_cape_town',
    name: 'City of Cape Town Careers Portal',
    sector: 'public_sector',
    baseUrl: 'https://www.capetown.gov.za',
    entryUrls: ['https://www.capetown.gov.za/work%20and%20business/jobs-and-careers'],
    allowedHosts: ['www.capetown.gov.za', 'web1.capetown.gov.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Western Cape',
    defaultOrg: 'City of Cape Town',
    industry: 'Public Service & Government',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'city_of_tshwane',
    name: 'City of Tshwane Recruitment',
    sector: 'public_sector',
    baseUrl: 'https://www.tshwane.gov.za',
    entryUrls: ['https://www.tshwane.gov.za/?page_id=2956'],
    allowedHosts: ['www.tshwane.gov.za', 'tshwane.gov.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Gauteng',
    defaultOrg: 'City of Tshwane',
    industry: 'Public Service & Government',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'ethekwini',
    name: 'eThekwini Municipality Vacancies',
    sector: 'public_sector',
    baseUrl: 'https://www.durban.gov.za',
    entryUrls: ['https://www.durban.gov.za/pages/government/vacancies'],
    allowedHosts: ['www.durban.gov.za', 'durban.gov.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'KwaZulu-Natal',
    defaultOrg: 'eThekwini Municipality',
    industry: 'Public Service & Government',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'sars',
    name: 'South African Revenue Service (SARS) Careers',
    sector: 'public_sector',
    baseUrl: 'https://www.sars.gov.za',
    entryUrls: ['https://www.sars.gov.za/careers/'],
    allowedHosts: ['www.sars.gov.za', 'sars.gov.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Gauteng',
    defaultOrg: 'South African Revenue Service',
    industry: 'Banking & Finance',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'sanral',
    name: 'SANRAL Roads Agency Vacancies',
    sector: 'institution',
    baseUrl: 'https://www.nra.co.za',
    entryUrls: ['https://www.nra.co.za/vacancies/'],
    allowedHosts: ['www.nra.co.za', 'nra.co.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Gauteng',
    defaultOrg: 'SANRAL',
    industry: 'Construction & Civil',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },

  // Expanded SA Universities & SETAs
  {
    portalId: 'wits',
    name: 'University of the Witwatersrand (Wits) Jobs',
    sector: 'institution',
    baseUrl: 'https://www.wits.ac.za',
    entryUrls: ['https://www.wits.ac.za/vacancies/'],
    allowedHosts: ['www.wits.ac.za', 'wits.ac.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Gauteng',
    defaultOrg: 'University of the Witwatersrand',
    industry: 'Education & Training',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'up_ac_za',
    name: 'University of Pretoria Careers',
    sector: 'institution',
    baseUrl: 'https://www.up.ac.za',
    entryUrls: ['https://www.up.ac.za/careers-at-up'],
    allowedHosts: ['www.up.ac.za', 'up.ac.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Gauteng',
    defaultOrg: 'University of Pretoria',
    industry: 'Education & Training',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'uj_ac_za',
    name: 'University of Johannesburg Careers',
    sector: 'institution',
    baseUrl: 'https://www.uj.ac.za',
    entryUrls: ['https://www.uj.ac.za/about/careers/'],
    allowedHosts: ['www.uj.ac.za', 'uj.ac.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Gauteng',
    defaultOrg: 'University of Johannesburg',
    industry: 'Education & Training',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'unisa',
    name: 'UNISA Vacancies & Academic Appointments',
    sector: 'institution',
    baseUrl: 'https://www.unisa.ac.za',
    entryUrls: ['https://www.unisa.ac.za/sites/corporate/default/About/Service-departments/HR/Vacancies'],
    allowedHosts: ['www.unisa.ac.za', 'unisa.ac.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Gauteng',
    defaultOrg: 'UNISA',
    industry: 'Education & Training',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'tut',
    name: 'Tshwane University of Technology Vacancies',
    sector: 'institution',
    baseUrl: 'https://www.tut.ac.za',
    entryUrls: ['https://www.tut.ac.za/vacancies'],
    allowedHosts: ['www.tut.ac.za', 'tut.ac.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Gauteng',
    defaultOrg: 'Tshwane University of Technology',
    industry: 'Education & Training',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'ukzn',
    name: 'University of KwaZulu-Natal Careers',
    sector: 'institution',
    baseUrl: 'https://ukzn.ac.za',
    entryUrls: ['https://ukzn.ac.za/vacancies/'],
    allowedHosts: ['ukzn.ac.za', 'www.ukzn.ac.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'KwaZulu-Natal',
    defaultOrg: 'University of KwaZulu-Natal',
    industry: 'Education & Training',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'mict_seta',
    name: 'MICT SETA Careers & Programmes',
    sector: 'institution',
    baseUrl: 'https://www.mict.org.za',
    entryUrls: ['https://www.mict.org.za/vacancies/'],
    allowedHosts: ['www.mict.org.za', 'mict.org.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Gauteng',
    defaultOrg: 'MICT SETA',
    industry: 'Tech & Telecoms',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'merseta',
    name: 'MERSETA Vacancies & Apprenticeships',
    sector: 'institution',
    baseUrl: 'https://www.merseta.org.za',
    entryUrls: ['https://www.merseta.org.za/vacancies/'],
    allowedHosts: ['www.merseta.org.za', 'merseta.org.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Gauteng',
    defaultOrg: 'MERSETA',
    industry: 'Mining, Trade & Industrial',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },

  // Expanded Private SA Corporates (Retail, Banking, Mining, Telecoms, Healthcare)
  {
    portalId: 'woolworths_sa',
    name: 'Woolworths Holdings Careers',
    sector: 'company',
    baseUrl: 'https://www.woolworthsholdings.co.za',
    entryUrls: ['https://www.woolworthsholdings.co.za/careers/'],
    allowedHosts: ['www.woolworthsholdings.co.za', 'jobs.woolworths.co.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Western Cape',
    defaultOrg: 'Woolworths Holdings',
    industry: 'Retail & Hospitality',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'pepkor',
    name: 'Pepkor Holdings & PEP Careers',
    sector: 'company',
    baseUrl: 'https://www.pepkor.co.za',
    entryUrls: ['https://www.pepkor.co.za/careers/'],
    allowedHosts: ['www.pepkor.co.za', 'careers.pepkor.co.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Western Cape',
    defaultOrg: 'Pepkor Holdings',
    industry: 'Retail & Hospitality',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'mrprice',
    name: 'Mr Price Group Careers',
    sector: 'company',
    baseUrl: 'https://www.mrpricegroup.com',
    entryUrls: ['https://www.mrpricegroup.com/careers/'],
    allowedHosts: ['www.mrpricegroup.com', 'careers.mrpricegroup.com'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'KwaZulu-Natal',
    defaultOrg: 'Mr Price Group',
    industry: 'Retail & Hospitality',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'standard_bank',
    name: 'Standard Bank South Africa Careers',
    sector: 'company',
    baseUrl: 'https://www.standardbank.com',
    entryUrls: ['https://www.standardbank.com/sbg/standard-bank-group/careers'],
    allowedHosts: ['www.standardbank.com', 'careers.standardbank.com'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Gauteng',
    defaultOrg: 'Standard Bank Group',
    industry: 'Banking & Finance',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'fnb_sa',
    name: 'FirstRand / FNB Careers Portal',
    sector: 'company',
    baseUrl: 'https://www.fnb.co.za',
    entryUrls: ['https://www.fnb.co.za/careers/'],
    allowedHosts: ['www.fnb.co.za', 'careers.firstrand.co.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Gauteng',
    defaultOrg: 'FNB South Africa',
    industry: 'Banking & Finance',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'nedbank',
    name: 'Nedbank Careers Hub',
    sector: 'company',
    baseUrl: 'https://www.nedbank.co.za',
    entryUrls: ['https://www.nedbank.co.za/content/nedbank/desktop/gt/en/careers.html'],
    allowedHosts: ['www.nedbank.co.za', 'jobs.nedbank.co.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Gauteng',
    defaultOrg: 'Nedbank Group',
    industry: 'Banking & Finance',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'vodacom_sa',
    name: 'Vodacom South Africa Careers',
    sector: 'company',
    baseUrl: 'https://www.vodacom.com',
    entryUrls: ['https://www.vodacom.com/careers.php'],
    allowedHosts: ['www.vodacom.com', 'jobs.vodafone.com'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Gauteng',
    defaultOrg: 'Vodacom South Africa',
    industry: 'Tech & Telecoms',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'mtn_sa',
    name: 'MTN South Africa Careers',
    sector: 'company',
    baseUrl: 'https://www.mtn.co.za',
    entryUrls: ['https://www.mtn.co.za/home/careers/'],
    allowedHosts: ['www.mtn.co.za', 'mtn.co.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Gauteng',
    defaultOrg: 'MTN South Africa',
    industry: 'Tech & Telecoms',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'sasol',
    name: 'Sasol Energy & Chemical Careers',
    sector: 'company',
    baseUrl: 'https://www.sasol.com',
    entryUrls: ['https://www.sasol.com/careers'],
    allowedHosts: ['www.sasol.com', 'jobs.sasol.com'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Mpumalanga',
    defaultOrg: 'Sasol Ltd',
    industry: 'Mining, Trade & Industrial',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'sibanye_stillwater',
    name: 'Sibanye-Stillwater Mining Careers',
    sector: 'company',
    baseUrl: 'https://www.sibanyestillwater.com',
    entryUrls: ['https://www.sibanyestillwater.com/careers/'],
    allowedHosts: ['www.sibanyestillwater.com', 'sibanyestillwater.com'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'North West',
    defaultOrg: 'Sibanye-Stillwater',
    industry: 'Mining, Trade & Industrial',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'netcare',
    name: 'Netcare Hospital & Healthcare Careers',
    sector: 'company',
    baseUrl: 'https://www.netcare.co.za',
    entryUrls: ['https://www.netcare.co.za/Netcare-Careers'],
    allowedHosts: ['www.netcare.co.za', 'netcare.co.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Gauteng',
    defaultOrg: 'Netcare Group',
    industry: 'Healthcare',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
  {
    portalId: 'mediclinic',
    name: 'Mediclinic Southern Africa Careers',
    sector: 'company',
    baseUrl: 'https://www.mediclinic.co.za',
    entryUrls: ['https://www.mediclinic.co.za/en/corporate/careers.html'],
    allowedHosts: ['www.mediclinic.co.za', 'jobs.mediclinic.co.za'],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: 'Western Cape',
    defaultOrg: 'Mediclinic Southern Africa',
    industry: 'Healthcare',
    minDelayMs: 1400,
    maxJitterMs: 600,
  },
];

// ---------------------------------------------------------------------------
// SSRF Public URL Policy + Canonicalization
// ---------------------------------------------------------------------------

function isPrivateOrBlockedIp(ip: string): boolean {
  const clean = ip.replace(/^::ffff:/i, '');
  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }
  if (net.isIPv6(clean)) {
    const lower = clean.toLowerCase();
    if (
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('fe80:') ||
      lower.startsWith('fc') ||
      lower.startsWith('fd')
    ) {
      return true;
    }
    return false;
  }
  return true;
}

export async function isSafePublicHttpUrl(
  rawUrl: string,
  allowPrivateForTest = false
): Promise<boolean> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return false;
  }

  const host = parsed.hostname.toLowerCase();
  if (!host) return false;
  if (allowPrivateForTest) return true;

  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return false;
  }

  if (net.isIP(host)) {
    return !isPrivateOrBlockedIp(host);
  }

  try {
    const records = await dns.lookup(host, { all: true });
    for (const r of records) {
      if (isPrivateOrBlockedIp(r.address)) return false;
    }
  } catch {
    // Allow fetch to fail cleanly on unresolvable hostnames
    return true;
  }

  return true;
}

export function canonicalizePortalUrl(rawUrl: string, baseUrl: string): string | null {
  const cleaned = String(rawUrl || '').trim();
  if (
    !cleaned ||
    cleaned.startsWith('#') ||
    /^mailto:/i.test(cleaned) ||
    /^tel:/i.test(cleaned) ||
    /^javascript:/i.test(cleaned)
  ) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(cleaned, baseUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;

  const keptParams: Array<[string, string]> = [];
  parsed.searchParams.forEach((value, key) => {
    if (!TRACKING_QUERY_PARAMS.has(key.toLowerCase()) && value !== '') {
      keptParams.push([key, value]);
    }
  });
  keptParams.sort((a, b) => a[0].toLowerCase().localeCompare(b[0].toLowerCase()));

  parsed.hash = '';
  parsed.search = '';
  for (const [k, v] of keptParams) {
    parsed.searchParams.append(k, v);
  }

  const cleanPath = parsed.pathname.replace(/\/{2,}/g, '/');
  parsed.pathname = cleanPath.length > 1 ? cleanPath.replace(/\/+$/, '') : cleanPath || '/';
  return parsed.toString();
}

// ---------------------------------------------------------------------------
// Polite Per-Domain Rate Limiter + robots.txt
// ---------------------------------------------------------------------------

interface RobotsRuleSet {
  disallow: string[];
  allow: string[];
  crawlDelayMs?: number;
}

function parseRobotsTxt(raw: string, uaLower: string): RobotsRuleSet {
  const lines = raw.split(/\r?\n/);
  const result: RobotsRuleSet = { disallow: [], allow: [] };
  let activeForUs = false;

  for (const line of lines) {
    const stripped = line.replace(/#.*$/, '').trim();
    if (!stripped) continue;
    const colon = stripped.indexOf(':');
    if (colon <= 0) continue;
    const key = stripped.slice(0, colon).trim().toLowerCase();
    const val = stripped.slice(colon + 1).trim();

    if (key === 'user-agent') {
      const agent = val.toLowerCase();
      activeForUs = agent === '*' || uaLower.includes(agent);
      continue;
    }

    if (!activeForUs) continue;
    if (key === 'disallow' && val) result.disallow.push(val);
    else if (key === 'allow' && val) result.allow.push(val);
    else if (key === 'crawl-delay') {
      const sec = Number(val);
      if (Number.isFinite(sec) && sec > 0) {
        result.crawlDelayMs = Math.min(sec * 1000, 10000);
      }
    }
  }
  return result;
}

export class PoliteDomainRateLimiter {
  private readonly lastFetchAt = new Map<string, number>();
  private readonly domainQueues = new Map<string, Promise<unknown>>();
  private readonly robotsCache = new Map<string, RobotsRuleSet | null>();
  private readonly timeoutMs: number;
  private readonly respectRobots: boolean;
  public readonly allowPrivateForTest: boolean;

  constructor(opts?: {
    timeoutMs?: number;
    respectRobots?: boolean;
    allowPrivateForTest?: boolean;
  }) {
    this.timeoutMs = opts?.timeoutMs ?? 7500;
    this.respectRobots = opts?.respectRobots ?? true;
    this.allowPrivateForTest = opts?.allowPrivateForTest ?? false;
  }

  private async getRobots(origin: string): Promise<RobotsRuleSet | null> {
    if (!this.respectRobots) return null;
    if (this.robotsCache.has(origin)) {
      return this.robotsCache.get(origin) ?? null;
    }

    const robotsUrl = `${origin}/robots.txt`;
    let ruleSet: RobotsRuleSet | null = null;
    try {
      if (await isSafePublicHttpUrl(robotsUrl, this.allowPrivateForTest)) {
        const res = await fetch(robotsUrl, {
          signal: AbortSignal.timeout(Math.min(4000, this.timeoutMs)),
          headers: { 'User-Agent': DEFAULT_CRAWLER_UA },
        });
        if (res.ok) {
          const text = await res.text();
          ruleSet = parseRobotsTxt(text.slice(0, 128_000), DEFAULT_CRAWLER_UA.toLowerCase());
        }
      }
    } catch {
      ruleSet = null;
    }
    this.robotsCache.set(origin, ruleSet);
    return ruleSet;
  }

  private isAllowedByRobots(pathname: string, rules: RobotsRuleSet | null): boolean {
    if (!rules) return true;
    let bestAllow = -1;
    let bestDisallow = -1;
    for (const a of rules.allow) {
      if (pathname.startsWith(a) && a.length > bestAllow) bestAllow = a.length;
    }
    for (const d of rules.disallow) {
      if (pathname.startsWith(d) && d.length > bestDisallow) bestDisallow = d.length;
    }
    if (bestDisallow === -1) return true;
    return bestAllow >= bestDisallow;
  }

  async fetchPolite(
    targetUrl: string,
    minDelayMs: number,
    maxJitterMs: number
  ): Promise<{
    status: number;
    finalUrl: string;
    contentType: string;
    body: string;
    rawBuffer?: Buffer;
  }> {
    const safe = await isSafePublicHttpUrl(targetUrl, this.allowPrivateForTest);
    if (!safe) {
      throw new Error(`Blocked unsafe or non-public URL: ${targetUrl}`);
    }

    const parsed = new URL(targetUrl);
    const host = parsed.hostname.toLowerCase();
    const origin = parsed.origin;

    const prevChain = this.domainQueues.get(host) ?? Promise.resolve();
    const runTask = prevChain.then(async () => {
      const rules = await this.getRobots(origin);
      if (!this.isAllowedByRobots(parsed.pathname, rules)) {
        throw new Error(`Blocked by robots.txt: ${targetUrl}`);
      }

      const effectiveMin = Math.max(minDelayMs, rules?.crawlDelayMs ?? 0);
      const jitter = maxJitterMs > 0 ? Math.floor(Math.random() * maxJitterMs) : 0;
      const waitWindow = effectiveMin + jitter;
      const last = this.lastFetchAt.get(host);
      if (last !== undefined) {
        const elapsed = Date.now() - last;
        if (elapsed < waitWindow) {
          await new Promise((resolve) => setTimeout(resolve, waitWindow - elapsed));
        }
      }

      let attempt = 0;
      while (true) {
        this.lastFetchAt.set(host, Date.now());
        const res = await fetch(targetUrl, {
          redirect: 'follow',
          signal: AbortSignal.timeout(this.timeoutMs),
          headers: {
            'User-Agent': DEFAULT_CRAWLER_UA,
            Accept: 'text/html,application/xhtml+xml,application/pdf,application/json;q=0.9,*/*;q=0.8',
            'Accept-Language': 'en-ZA,en;q=0.9',
          },
        });

        const finalSafe = await isSafePublicHttpUrl(res.url || targetUrl, this.allowPrivateForTest);
        if (!finalSafe) {
          throw new Error(`Redirected to unsafe target: ${res.url}`);
        }

        if ((res.status === 429 || res.status === 503) && attempt < 2) {
          const retryRaw = Number(res.headers.get('retry-after') || '');
          const backoffMs =
            Number.isFinite(retryRaw) && retryRaw > 0
              ? Math.min(retryRaw * 1000, 10_000)
              : (attempt + 1) * 2000;
          await new Promise((resolve) => setTimeout(resolve, backoffMs));
          attempt += 1;
          continue;
        }

        if (!res.ok) {
          throw new Error(`HTTP ${res.status} on ${targetUrl}`);
        }

        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        const rawArr = await res.arrayBuffer();
        const rawBuf = Buffer.from(rawArr);
        const boundedBuf = rawBuf.length > 2_500_000 ? rawBuf.subarray(0, 2_500_000) : rawBuf;
        const isPdf = contentType.includes('application/pdf') || /\.pdf(?:[?#].*)?$/i.test(res.url || targetUrl);
        const body = isPdf ? '' : boundedBuf.toString('utf-8').slice(0, 1_500_000);
        return {
          status: res.status,
          finalUrl: res.url || targetUrl,
          contentType,
          body,
          rawBuffer: isPdf ? boundedBuf : undefined,
        };
      }
    });

    this.domainQueues.set(
      host,
      runTask.catch(() => undefined)
    );
    return runTask;
  }
}

// ---------------------------------------------------------------------------
// HTML Link & Structured Field Extractors
// ---------------------------------------------------------------------------

interface ExtractedHtmlLink {
  href: string;
  text: string;
  rel: string;
  cls: string;
  ariaLabel?: string;
  title?: string;
}

const MONTH_INDEX: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

const PROVINCE_MATCHERS: Array<{ province: string; re: RegExp }> = [
  { province: 'Limpopo', re: /\b(?:limpopo|polokwane|thohoyandou|tzaneen|mokopane|lephalale|makhado|giyani|sekhukhune|mopani|capricorn|vhembe|waterberg)\b/i },
  { province: 'Eastern Cape', re: /\b(?:eastern\s+cape|bhisho|bisho|gqeberha|port\s+elizabeth|east\s+london|mthatha|makhanda|komani)\b/i },
  { province: 'Gauteng', re: /\b(?:gauteng|johannesburg|pretoria|tshwane|centurion|midrand|sandton|soweto|ekurhuleni|kempton\s+park)\b/i },
  { province: 'Western Cape', re: /\b(?:western\s+cape|cape\s+town|stellenbosch|george|paarl|worcester|bellville)\b/i },
  { province: 'KwaZulu-Natal', re: /\b(?:kwazulu[-\s]?natal|durban|pietermaritzburg|richards\s+bay|newcastle)\b/i },
  { province: 'Free State', re: /\b(?:free\s+state|bloemfontein|welkom|kroonstad)\b/i },
  { province: 'Mpumalanga', re: /\b(?:mpumalanga|mbombela|nelspruit|emalahleni|witbank)\b/i },
  { province: 'North West', re: /\b(?:north\s+west|mahikeng|rustenburg|klerksdorp)\b/i },
  { province: 'Northern Cape', re: /\b(?:northern\s+cape|kimberley|upington)\b/i },
];

function extractLinksFromHtml(html: string): ExtractedHtmlLink[] {
  const links: ExtractedHtmlLink[] = [];
  const headLinkRe = /<link\b([^>]*\brel\s*=\s*(?:"next"|'next'|next)[^>]*)>/gi;
  let headMatch: RegExpExecArray | null;
  while ((headMatch = headLinkRe.exec(html)) !== null) {
    const attrsRaw = headMatch[1] || '';
    const hrefMatch = attrsRaw.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const rawHeadHref = (hrefMatch?.[1] || hrefMatch?.[2] || hrefMatch?.[3] || '').trim();
    const href = rawHeadHref ? decodeHtmlEntities(rawHeadHref).trim() : '';
    if (href) {
      links.push({ href, text: 'next', rel: 'next', cls: '' });
    }
  }
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = anchorRe.exec(html)) !== null) {
    const attrsRaw = match[1] || '';
    const innerRaw = match[2] || '';
    const hrefMatch = attrsRaw.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const rawHref = (hrefMatch?.[1] || hrefMatch?.[2] || hrefMatch?.[3] || '').trim();
    const href = rawHref ? decodeHtmlEntities(rawHref).trim() : '';
    if (!href) continue;

    const relMatch = attrsRaw.match(/\brel\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const clsMatch = attrsRaw.match(/\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const ariaMatch = attrsRaw.match(/\baria-label\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const titleMatch = attrsRaw.match(/\btitle\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    links.push({
      href,
      text: cleanPlainTextPreserveLines(innerRaw).replace(/\s+/g, ' ').trim(),
      rel: (relMatch?.[1] || relMatch?.[2] || '').toLowerCase(),
      cls: (clsMatch?.[1] || clsMatch?.[2] || '').toLowerCase(),
      ariaLabel: (ariaMatch?.[1] || ariaMatch?.[2] || '').toLowerCase(),
      title: (titleMatch?.[1] || titleMatch?.[2] || '').toLowerCase(),
    });
  }
  return links;
}

function extractJsonLdJobPosting(html: string): Record<string, any> | null {
  const scriptRe = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = scriptRe.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim());
      const queue: any[] = Array.isArray(parsed) ? [...parsed] : [parsed];
      while (queue.length > 0) {
        const node = queue.shift();
        if (!node || typeof node !== 'object') continue;
        if (Array.isArray(node['@graph'])) queue.push(...node['@graph']);
        const typ = node['@type'];
        if (
          (typeof typ === 'string' && typ.toLowerCase() === 'jobposting') ||
          (Array.isArray(typ) && typ.some((t) => String(t).toLowerCase() === 'jobposting'))
        ) {
          return node;
        }
      }
    } catch {
      // Ignore invalid JSON-LD blocks
    }
  }
  return null;
}

function normalizeSaClosingDate(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  const iso = s.match(/\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  }
  const dmy = s.match(/\b(\d{1,2})[-/](\d{1,2})[-/](20\d{2})\b/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  const named = s.match(/\b(\d{1,2})\s+([A-Za-z]{3,9})\s+(20\d{2})\b/i);
  if (named) {
    const m = MONTH_INDEX[named[2].toLowerCase()];
    if (m) {
      return `${named[3]}-${m}-${named[1].padStart(2, '0')}`;
    }
  }
  return '';
}

function inferProvinceFromText(text: string, fallback: string): string {
  for (const entry of PROVINCE_MATCHERS) {
    if (entry.re.test(text)) return entry.province;
  }
  return fallback || 'South Africa';
}

function matchInlineLabel(linesText: string, re: RegExp): string {
  const m = linesText.match(re);
  return m?.[1]?.trim() || '';
}

export function cleanSpanaTitleSpacing(rawTitle: string): string {
  return String(rawTitle || '')
    .replace(/\b(GRADE|LEVEL|TIER|CODE|POST|CLASS)(\d+)\b/gi, '$1 $2')
    .replace(/(\d)(?!(?:st|nd|rd|th)\b)([A-Za-z]{3,})/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanSpanaGrammar(rawText: string): string {
  return String(rawText || '')
    .replace(/\bno\s+experienced\s+required\b/gi, 'No experience required')
    .replace(/\bno\s+experience\s+are\s+required\b/gi, 'No experience required')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractSpanaMetadataFromText(params: {
  plainText: string;
  jobTitle: string;
  departmentOrCompany: string;
  location: string;
  requiredQualifications: string[];
  duties: string[];
  closingDate?: string;
  jsonLdEmploymentType?: string;
}): {
  department?: string;
  institution?: string;
  directorate?: string;
  numberOfPosts?: string;
  employmentType: ScrapedPortalPosting['employmentType'];
  advantageousRequirements: string[];
  minimumRequirements: string[];
  notes: string[];
  enquiries?: string;
  contradictions: string[];
} {
  const { plainText, jobTitle, departmentOrCompany, location, requiredQualifications, duties, jsonLdEmploymentType } = params;
  const fullText = `${plainText}\n${requiredQualifications.join('\n')}\n${duties.join('\n')}`;

  const explicitDept = matchInlineLabel(plainText, /^(?:department|dept)\s*[:\-]\s*(.+)$/im);
  const explicitInst = matchInlineLabel(
    plainText,
    /^(?:institution|hospital|facility|centre|center|clinic|complex)\s*[:\-]\s*(.+)$/im
  );
  const looksLikeHospitalOrFacility = /\b(hospital|clinic|chc|community\s+health\s+centre|medical\s+centre|complex|district\s+health)\b/i;

  let department = explicitDept || undefined;
  let institution = explicitInst || undefined;
  if (!department && /department\s+of\s+health/i.test(plainText)) {
    department = 'Department of Health';
  }
  if (!institution && looksLikeHospitalOrFacility.test(departmentOrCompany)) {
    institution = departmentOrCompany;
    if (!department && /health/i.test(`${fullText} ${departmentOrCompany}`)) {
      department = 'Department of Health';
    }
  } else if (!institution && location && looksLikeHospitalOrFacility.test(location)) {
    institution = location.split(',')[0].trim();
  }
  if (!department && departmentOrCompany && !looksLikeHospitalOrFacility.test(departmentOrCompany)) {
    department = departmentOrCompany;
  }

  const directorate = matchInlineLabel(plainText, /^directorate\s*[:\-]\s*(.+)$/im) || undefined;
  const postsRaw =
    matchInlineLabel(plainText, /^(?:number\s+of\s+posts?|no\.?\s*of\s+posts?|posts?)\s*[:\-]\s*(\d+)/im) ||
    matchInlineLabel(plainText, /\b(\d+)\s+posts?\b/i) ||
    matchInlineLabel(plainText, /\b(\d+)\s+(?:permanent|contract|temporary|fixed[- ]?term|sessional)?\s*positions?\b/i);
  const numberOfPosts = postsRaw ? postsRaw.replace(/[^\d]/g, '') || undefined : undefined;

  // Employment Type: default to 'Not specified' unless explicitly stated in metadata/title/label; never infer Learnership/Internship from general body prose
  const explicitEmpLabel = matchInlineLabel(
    plainText,
    /^(?:employment\s+type|appointment\s+type|nature\s+of\s+appointment|contract\s+type|tenure)\s*[:\-]\s*(.+)$/im
  );
  const explicitEmpSource = `${jsonLdEmploymentType || ''} ${explicitEmpLabel}`.trim();
  const empSource = `${explicitEmpSource} ${plainText.slice(0, 2200)}`.trim();
  let employmentType: ScrapedPortalPosting['employmentType'] = 'Not specified';
  if (/\bsessional\b/i.test(explicitEmpSource || empSource)) {
    employmentType = 'Sessional';
  } else if (/\bfixed[-\s]?term\b/i.test(explicitEmpSource || empSource)) {
    employmentType = 'Fixed-term';
  } else if (/\btemporary\b/i.test(explicitEmpSource || empSource)) {
    employmentType = 'Temporary';
  } else if (/\bcontract\b/i.test(explicitEmpSource) || (/^\s*contract\b/i.test(explicitEmpLabel) && !/\bpermanent\b/i.test(explicitEmpSource))) {
    employmentType = 'Contract';
  } else if (
    /\b(?:intern(?:ship)?|learnership|apprenticeship|graduate\s+(?:programme|program|trainee))\b/i.test(jobTitle) ||
    /\b(?:intern(?:ship)?|learnership|apprenticeship)\b/i.test(explicitEmpSource)
  ) {
    employmentType = 'Learnership / Internship';
  } else if (/\bpart[-\s]?time\b/i.test(explicitEmpSource || empSource)) {
    employmentType = 'Part-time';
  } else if (/\bpermanent\b/i.test(explicitEmpSource || empSource)) {
    employmentType = 'Permanent';
  } else if (/\bfull[-\s]?time\b/i.test(explicitEmpSource || empSource)) {
    employmentType = 'Full-time';
  }

  const advantageousRe = /\b(added\s+advantage|will\s+be\s+an\s+advantage|would\s+be\s+an\s+advantage|advantageous|desirable|preferred|beneficial|nice\s+to\s+have)\b/i;
  const splitCleanedReqs = requiredQualifications
    .flatMap((r) => splitCompoundRequirementClauses(r))
    .map((r) => cleanSpanaGrammar(r))
    .filter(Boolean);
  const cleanedReqs = dedupeSynonymousRequirements(splitCleanedReqs);
  const advantageousRequirements: string[] = [];
  const minimumRequirements: string[] = [];
  for (const r of cleanedReqs) {
    if (advantageousRe.test(r)) {
      advantageousRequirements.push(r);
    } else {
      minimumRequirements.push(r);
    }
  }

  // Pull explicit notes (Employment Equity, Z83 application instructions, closing warnings)
  const notes: string[] = [];
  const seenNote = new Set<string>();
  for (const rawLine of plainText.split('\n')) {
    const line = cleanSpanaGrammar(rawLine);
    if (line.length < 16 || line.length > 280) continue;
    if (
      /\b(employment\s+equity|equal\s+opportunity|people\s+with\s+disabilities|designated\s+groups|z83|applications\s+must\s+be\s+submitted|quote\s+(?:the\s+)?reference|late\s+applications|correspondence\s+will\s+be\s+limited|no\s+faxed|certified\s+copies)\b/i.test(
        line
      )
    ) {
      const key = line.toLowerCase();
      if (!seenNote.has(key)) {
        seenNote.add(key);
        notes.push(line);
      }
      if (notes.length >= 6) break;
    }
  }

  const inlineEnquiries = matchInlineLabel(
    plainText,
    /^(?:enquiries|inquiries|contact\s+person)\s*[:\-]\s*(.+)$/im
  );
  const contactBlockMatch = !inlineEnquiries
    ? plainText.match(
        /Contact\s+Person\s*\n(?:Name\s*[:\-]?\s*\n?([^\n]+)\s*\n)?(?:Surname\s*[:\-]?\s*\n?([^\n]+)\s*\n)?(?:Contact\s+(?:Number|No\.?|Tel(?:ephone)?)\s*[:\-]?\s*\n?([^\n]+))?/i
      )
    : null;
  const formattedContactBlock = contactBlockMatch
    ? [
        [contactBlockMatch[1]?.trim(), contactBlockMatch[2]?.trim()].filter(Boolean).join(' '),
        contactBlockMatch[3]?.trim(),
      ]
        .filter(Boolean)
        .join(' — ')
    : '';
  const enquiries = inlineEnquiries || formattedContactBlock || undefined;

  // Detect internal contradictions in the source advert
  const contradictions: string[] = [];
  const dutiesCorpus = duties.join(' ');
  if (/\badult\s+icu\b/i.test(jobTitle) && /\b(paediatric|pediatric|neonatal)\b/i.test(dutiesCorpus) && !/\badult\b/i.test(dutiesCorpus)) {
    contradictions.push('Title states Adult ICU while stated duties reference Paediatric/Neonatal care.');
  } else if (/\b(paediatric|pediatric|neonatal)\b/i.test(jobTitle) && /\badult\s+icu\b/i.test(dutiesCorpus) && !/\b(paediatric|pediatric|neonatal)\b/i.test(dutiesCorpus)) {
    contradictions.push('Title states Paediatric/Neonatal while stated duties reference Adult care.');
  }
  if (
    /\b(medical\s+specialist|medical\s+officer|dentist|chief\s+executive|director|head\s+of\s+department)\b/i.test(jobTitle) &&
    /\bgrade\s*12|matric\b/i.test(minimumRequirements.join(' ')) &&
    !/\b(degree|mbchb|mmed|bds|bchd|diploma|masters|honours|doctorate|undergraduate|pgdip|btech|nqf\s*(?:level\s*)?[5-9]|nqf\s*10|higher\s+certificate|national\s+certificate)\b/i.test(
      minimumRequirements.join(' ')
    )
  ) {
    contradictions.push('Senior/clinical post lists only Grade 12/Matric without specifying the expected tertiary or professional qualification.');
  }

  return {
    ...(department ? { department } : {}),
    ...(institution ? { institution } : {}),
    ...(directorate ? { directorate } : {}),
    ...(numberOfPosts ? { numberOfPosts } : {}),
    employmentType,
    advantageousRequirements,
    minimumRequirements: minimumRequirements.length > 0 ? minimumRequirements : cleanedReqs,
    notes,
    ...(enquiries ? { enquiries } : {}),
    contradictions,
  };
}

export function isGenericOrPortalTitle(rawTitle: string): boolean {
  const t = String(rawTitle || '').trim().toLowerCase();
  if (!t || t.length < 3) return true;
  return (
    t === 'gpg professional job centre' ||
    t === 'official erecruitment portal' ||
    t === 'ecpa online vacancy application guide' ||
    t === 'banking unusual' ||
    t === 'radware page' ||
    t === 'why join us' ||
    t === 'latest' ||
    t === 'search jobs' ||
    t === 'transnet' ||
    t === 'popular pages' ||
    t === 'public / corporate vacancy' ||
    t === 'vacancies' ||
    t === 'vacancy' ||
    t === 'careers' ||
    t === 'jobs' ||
    t === 'home' ||
    t === 'media centre' ||
    t === 'contact information' ||
    t === 'current roles' ||
    t === 'open roles' ||
    t === 'graduate bursary' ||
    t === 'graduate bursaries' ||
    t === 'bursaries' ||
    t === 'latest jobs' ||
    t === 'view all jobs' ||
    t.includes('sanral: building south africa through better roads') ||
    t.includes('step into greatness with a career at nedbank') ||
    t.includes('application-form') ||
    t.includes('application form for employment') ||
    t.includes('quick links') ||
    t.includes('divisional brochures') ||
    t.includes('personal, family and business banking') ||
    t.includes('careers – mr price') ||
    t.includes('mtn south africa') ||
    t.includes('jobs and careers | mediclinic') ||
    (t.endsWith('careers') && !t.includes('officer') && !t.includes('specialist') && !t.includes('manager') && !t.includes('lead')) ||
    [
      'marketing and communications',
      'finance and value management',
      'compliance',
      'risk',
      'legal',
      'technology',
      'internal audit',
      'personal and private banking',
      'business and commercial banking',
      'pick n pay online shopping',
    ].includes(t) ||
    ((t.startsWith('college of ') || t.startsWith('faculty of ')) &&
      !t.includes('dean') &&
      !t.includes('lecturer') &&
      !t.includes('professor') &&
      !t.includes('officer') &&
      !t.includes('head')) ||
    /^(?:atomic physics|volcanology|astronomy|petrology|meiosis|predictive modeling|xenobotany|meteorite|fungicide|insulator|semiconductor|hydrogen fuel|game theory|diamond research|agricultural economics|groundwater flow|food safety|electrical insulation|drilling engineering|physical activity|educational assessment|physical chemistry)/i.test(t)
  );
}

const CLOSED_VACANCY_STATUS_RE =
  /^(?:closed|expired|filled|cancelled|canceled|archived)$/i;
const CLOSED_VACANCY_TEXT_RE =
  /\b(?:vacancy\s+(?:is\s+)?closed|applications?\s+(?:are\s+)?closed|this\s+(?:position|post|vacancy)\s+(?:has\s+)?(?:been\s+)?(?:closed|filled)|position\s+filled|no\s+longer\s+accepting\s+applications|closing\s+date\s+(?:has\s+)?passed|advert\s+expired)\b/i;
const CLOSED_TITLE_PREFIX_RE = /^(?:\[?\s*closed\s*\]?|closed\s*[-:|])\s+/i;

export function getTodaySastIsoDate(now: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Johannesburg',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export function isVacancyClosedOrExpired(
  posting: {
    status?: string;
    jobTitle?: string;
    title?: string;
    closingDate?: string;
    closingDateRaw?: string;
    description?: string;
    analysis?: { closing_date?: string | null };
  },
  todayIso: string = getTodaySastIsoDate()
): boolean {
  if (!posting || typeof posting !== 'object') return false;
  const statusStr = String(posting.status || '').trim();
  if (statusStr && CLOSED_VACANCY_STATUS_RE.test(statusStr)) {
    return true;
  }

  const titleStr = String(posting.jobTitle || posting.title || '').trim();
  if (CLOSED_TITLE_PREFIX_RE.test(titleStr) || /\(\s*closed\s*\)/i.test(titleStr)) {
    return true;
  }

  const rawClosing = String(posting.closingDateRaw || posting.closingDate || '').trim();
  if (rawClosing && /^(?:closed|expired|filled)$/i.test(rawClosing)) {
    return true;
  }
  if (rawClosing && CLOSED_VACANCY_TEXT_RE.test(rawClosing)) {
    return true;
  }

  const descSnippet = String(posting.description || '').slice(0, 500);
  if (CLOSED_VACANCY_TEXT_RE.test(`${titleStr} ${descSnippet}`)) {
    return true;
  }

  const dateCandidates = [
    posting.analysis?.closing_date,
    posting.closingDate,
    posting.closingDateRaw,
  ];
  for (const cand of dateCandidates) {
    const raw = String(cand || '').trim();
    if (!raw || /^(open|ongoing|continuous|rolling|tba|tbd|n\/a|none|not\s+stated|unknown|see\s+portal)$/i.test(raw)) {
      continue;
    }
    const normalized = normalizeSaClosingDate(raw);
    if (normalized && /^\d{4}-\d{2}-\d{2}$/.test(normalized) && normalized < todayIso) {
      return true;
    }
  }
  return false;
}

export function isInvalidNavigationPage(posting: {
  jobTitle?: string;
  description?: string;
  postingUrl?: string;
  departmentOrCompany?: string;
}): boolean {
  const title = String(posting.jobTitle || '').trim().toLowerCase();
  const desc = String(posting.description || '').trim().toLowerCase();
  const url = String(posting.postingUrl || '').trim().toLowerCase();

  if (isGenericOrPortalTitle(title)) {
    return true;
  }

  const invalidExactTitles = [
    'public / corporate vacancy',
    'vacancies',
    'vacancy',
    'tenders',
    'quotations',
    "faq's",
    'faqs',
    'quick links',
    'home',
    'contact',
    'login',
    'register',
    'careers',
    'jobs',
    'media centre',
    'contact information',
    'mobility account',
    'i-traffic',
    'toll tariffs',
    'sanralpages',
    'sanral',
    'sanral: building south africa through better roads',
    'gpg professional job centre',
    'official erecruitment portal',
    'ecpa online vacancy application guide',
    'banking unusual',
    'radware page',
    'easy & efficient personal, family and business banking',
    'divisional brochures',
    'mtn south africa',
    'why join us',
    'latest',
    'search jobs',
    'transnet',
    'popular pages',
    'step into greatness with a career at nedbank',
    'pick n pay online shopping',
    'current roles',
    'open roles',
    'all jobs',
    'view all jobs',
    'browse jobs',
    'featured jobs',
    'available jobs',
    'apply now',
  ];

  if (
    invalidExactTitles.includes(title) ||
    invalidExactTitles.some((it) => title === it || (title.startsWith(it) && title.length < it.length + 15))
  ) {
    return true;
  }

  // Leaked menu / table headers into description
  if (
    desc.includes('available jobs position department location package closing action') ||
    desc.includes('home • jobs • all jobs • by departments') ||
    (desc.includes('quick links') && desc.includes('toll tariffs')) ||
    desc.includes('i-traffic')
  ) {
    return true;
  }

  try {
    const parsed = new URL(url);
    const pathname = parsed.pathname.replace(/\/+$/, '').toLowerCase();
    const hasSpecificJobParam =
      parsed.searchParams.has('u') ||
      parsed.searchParams.has('job_id') ||
      parsed.searchParams.has('id') ||
      parsed.searchParams.has('vacancy_id') ||
      parsed.searchParams.has('posting_id');

    if (
      pathname === '' ||
      pathname === '/' ||
      pathname === '/public/jobs.aspx' ||
      pathname === '/public/default.aspx' ||
      pathname === '/vacancies' ||
      pathname === '/careers' ||
      pathname === '/jobs' ||
      pathname === '/tenders' ||
      pathname === '/quotations' ||
      pathname === '/contact' ||
      pathname === '/login' ||
      pathname === '/register' ||
      pathname === '/index.aspx' ||
      pathname === '/default.aspx' ||
      pathname === '/candidateapp/jobs/browse' ||
      pathname === '/home/careers' ||
      pathname.endsWith('/careers.html') ||
      pathname.endsWith('/careers.php') ||
      pathname.endsWith('/current-vacancies') ||
      pathname.endsWith('/vacancies/') ||
      pathname.endsWith('/careers/')
    ) {
      if (!hasSpecificJobParam) {
        return true;
      }
    }

    if (pathname.includes('/cdn-cgi/content')) {
      return true;
    }
  } catch {
    return true;
  }

  return false;
}

function extractPdfTextTokensFromContentStream(streamText: string): string {
  const pieces: string[] = [];
  const btRegex = /BT\b([\s\S]*?)\bET/g;
  let btMatch: RegExpExecArray | null;
  while ((btMatch = btRegex.exec(streamText)) !== null) {
    const block = btMatch[1];
    const litRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
    let litMatch: RegExpExecArray | null;
    const lineTokens: string[] = [];
    while ((litMatch = litRegex.exec(block)) !== null) {
      const decoded = litMatch[1]
        .replace(/\\n/g, '\n')
        .replace(/\\r/g, '')
        .replace(/\\t/g, ' ')
        .replace(/\\([()\\])/g, '$1');
      if (/[A-Za-z0-9]/.test(decoded)) {
        lineTokens.push(decoded);
      }
    }
    if (lineTokens.length > 0) {
      pieces.push(lineTokens.join(' ').replace(/[ \t]{2,}/g, ' ').trim());
    }
  }
  return pieces.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function extractTextFromPdfBuffer(buf: Buffer): string {
  if (!buf || buf.length === 0) return '';
  try {
    const latin = buf.toString('latin1');
    const chunks: string[] = [];
    const streamRegex = /<<([\s\S]*?)>>\s*stream\r?\n([\s\S]*?)endstream/g;
    let match: RegExpExecArray | null;
    let scannedStreams = 0;

    while ((match = streamRegex.exec(latin)) !== null && scannedStreams < 120) {
      scannedStreams++;
      const dict = match[1] || '';
      const rawStream = match[2] || '';
      if (!rawStream) continue;

      let decodedStream = rawStream;
      if (/FlateDecode/i.test(dict)) {
        try {
          const rawBytes = Buffer.from(rawStream, 'latin1');
          const inflated = zlib.inflateSync(rawBytes);
          decodedStream = inflated.toString('latin1');
        } catch {
          continue;
        }
      }

      const txt = extractPdfTextTokensFromContentStream(decodedStream);
      if (txt && txt.length >= 10) {
        chunks.push(txt);
      }
    }

    if (chunks.length > 0) {
      return chunks.join('\n\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 48_000);
    }
    const fallbackDirect = extractPdfTextTokensFromContentStream(latin);
    return fallbackDirect.slice(0, 48_000);
  } catch {
    return '';
  }
}

function stripBoilerplateChromeFromHtml(html: string): string {
  return String(html || '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<header\b[^>]*>[\s\S]*?<\/header>/gi, ' ')
    .replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/gi, ' ')
    .replace(
      /<(div|section|aside)\b[^>]*(?:class|id)=["'][^"']*(?:cookie|consent|navbar|breadcrumb|sidebar|mobile[-_]?menu|nav[-_]?overlay|site[-_]?top|top[-_]?nav|site[-_]?footer|page[-_]?footer|global[-_]?footer|main[-_]?footer|social-share|share-buttons|related-jobs|similar-jobs)[^"']*["'][^>]*>[\s\S]*?<\/\1>/gi,
      ' '
    );
}

function extractBalancedTagInnerHtml(
  html: string,
  openRegex: RegExp,
  tagName: 'div' | 'main' | 'article'
): string | null {
  const openMatch = openRegex.exec(html);
  if (!openMatch || openMatch.index === undefined) return null;
  const contentStart = openMatch.index + openMatch[0].length;
  const tagRe = new RegExp(`<(\\/)?${tagName}\\b[^>]*>`, 'gi');
  tagRe.lastIndex = contentStart;
  let depth = 1;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(html)) !== null) {
    if (m[1]) {
      depth--;
      if (depth === 0) {
        return html.slice(contentStart, m.index);
      }
    } else if (!/\/>\s*$/.test(m[0])) {
      depth++;
    }
  }
  return null;
}

export function extractCleanVacancyOriginalTextFromHtml(
  html: string,
  jsonLd?: Record<string, any> | null
): string {
  const stripped = stripBoilerplateChromeFromHtml(html);

  // Extract structured JSON-LD JobPosting text if present (crucial for SPA / JS-heavy ATS pages)
  let jsonLdText = '';
  if (jsonLd && typeof jsonLd === 'object') {
    const orgName =
      jsonLd.hiringOrganization && typeof jsonLd.hiringOrganization === 'object'
        ? cleanPlainTextPreserveLines(String(jsonLd.hiringOrganization.name || ''))
        : '';
    const locObj = Array.isArray(jsonLd.jobLocation) ? jsonLd.jobLocation[0] : jsonLd.jobLocation;
    const locText =
      locObj && typeof locObj === 'object' && locObj.address
        ? [locObj.address.addressLocality, locObj.address.addressRegion, locObj.address.addressCountry]
            .filter(Boolean)
            .map((s) => String(s).trim())
            .join(', ')
        : '';
    const ldParts = [
      jsonLd.title ? cleanPlainTextPreserveLines(String(jsonLd.title)) : '',
      orgName ? `Employer: ${orgName}` : '',
      locText ? `Location: ${locText}` : '',
      jsonLd.employmentType ? `Employment Type: ${cleanPlainTextPreserveLines(String(jsonLd.employmentType))}` : '',
      jsonLd.validThrough ? `Closing Date: ${cleanPlainTextPreserveLines(String(jsonLd.validThrough))}` : '',
      typeof jsonLd.description === 'string' ? cleanPlainTextPreserveLines(jsonLd.description) : '',
      typeof jsonLd.responsibilities === 'string'
        ? `Responsibilities:\n${cleanPlainTextPreserveLines(jsonLd.responsibilities)}`
        : '',
      typeof jsonLd.qualifications === 'string'
        ? `Qualifications:\n${cleanPlainTextPreserveLines(jsonLd.qualifications)}`
        : '',
      typeof jsonLd.educationRequirements === 'string'
        ? `Education:\n${cleanPlainTextPreserveLines(jsonLd.educationRequirements)}`
        : '',
      typeof jsonLd.experienceRequirements === 'string'
        ? `Experience:\n${cleanPlainTextPreserveLines(jsonLd.experienceRequirements)}`
        : '',
    ]
      .map((s) => s.trim())
      .filter(Boolean);
    jsonLdText = ldParts.join('\n\n').trim();
  }

  // Extract full balanced main/article/job-detail containers without lazy nested-div truncation
  const containerDefs: Array<{ re: RegExp; tag: 'div' | 'main' | 'article' }> = [
    {
      re: /<div\b[^>]*(?:id|class)=["'][^"']*(?:divJobDetails|job[-_]?details?|vacancy[-_]?details?|job[-_]?description|posting[-_]?body|vacancy[-_]?content|career[-_]?detail)[^"']*["'][^>]*>/i,
      tag: 'div',
    },
    { re: /<main\b[^>]*>/i, tag: 'main' },
    { re: /<article\b[^>]*>/i, tag: 'article' },
    {
      re: /<div\b[^>]*(?:role=["']main["']|(?:id|class)=["'][^"']*(?:main[-_]?content|entry[-_]?content|page[-_]?content|content[-_]?area)[^"']*["'])[^>]*>/i,
      tag: 'div',
    },
  ];

  let bestDomText = '';
  for (const def of containerDefs) {
    const inner = extractBalancedTagInnerHtml(stripped, def.re, def.tag);
    if (inner) {
      const cleaned = cleanPlainTextPreserveLines(inner);
      if (cleaned.length >= 200 && cleaned.length > bestDomText.length) {
        bestDomText = cleaned;
      }
    }
  }

  const withoutTopHeader = stripped.replace(/<header\b[^>]*>[\s\S]*?<\/header>/i, ' ');
  const bodyMatch = withoutTopHeader.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  const bodyClean = cleanPlainTextPreserveLines(bodyMatch?.[1] || withoutTopHeader);
  if (
    bodyClean.length > bestDomText.length &&
    (bestDomText.length < 300 ||
      bodyClean.length <= bestDomText.length * 3 ||
      bestDomText.length < bodyClean.length * 0.75)
  ) {
    bestDomText = bodyClean;
  }

  // If JSON-LD provides substantially richer advert text (common on SPA ATS sites), prefer/combine it
  if (jsonLdText && jsonLdText.length > Math.max(220, bestDomText.length * 0.9)) {
    return jsonLdText.slice(0, 75_000);
  }
  if (bestDomText && jsonLdText && !bestDomText.toLowerCase().includes(jsonLdText.slice(0, 60).toLowerCase())) {
    return `${bestDomText}\n\n${jsonLdText}`.trim().slice(0, 75_000);
  }
  return (bestDomText || jsonLdText || cleanPlainTextPreserveLines(html)).trim().slice(0, 75_000);
}

export function extractStructuredPostingFromHtml(params: {
  html: string;
  postingUrl: string;
  discoveredFromUrl: string;
  portal: SaPortalTarget;
  tableFallback?: ScrapedPortalPosting;
}): ScrapedPortalPosting {
  const { html, postingUrl, discoveredFromUrl, portal, tableFallback } = params;
  const jsonLd = extractJsonLdJobPosting(html);
  const plainText = extractCleanVacancyOriginalTextFromHtml(html, jsonLd);

  const aspDescMatch = html.match(
    /id=["'][^"']*(?:lblDesc|lblJobTitle|lblPosition|job_title)[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
  );
  const aspDeptMatch = html.match(
    /id=["'][^"']*(?:lblDepartmentName|lblDept|lblEmployer)[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
  );
  const aspRefMatch = html.match(
    /id=["'][^"']*(?:lblRefNo|lblReference)[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
  );
  const aspPkgMatch = html.match(
    /id=["'][^"']*(?:lblPackage|lblSalary)[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
  );
  const aspReqMatch = html.match(
    /id=["'][^"']*(?:lblRequirements|lblQualification)[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
  );
  const aspDutiesMatch = html.match(
    /id=["'][^"']*(?:lblDuties|lblResponsibilities)[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
  );

  const h1Match = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  const titleTagMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);

  const parsedTitleTag = titleTagMatch?.[1]
    ? cleanPlainTextPreserveLines(titleTagMatch[1]).split('|')[0].split(' - ')[0].trim()
    : '';
  const validTitleTag = parsedTitleTag && !isGenericOrPortalTitle(parsedTitleTag) ? parsedTitleTag : '';

  const rawJobTitle =
    (aspDescMatch?.[1] ? cleanPlainTextPreserveLines(aspDescMatch[1]).replace(/\s+/g, ' ').trim() : '') ||
    (jsonLd?.title ? cleanPlainTextPreserveLines(String(jsonLd.title)) : '') ||
    matchInlineLabel(plainText, /^(?:post|job\s*title|position|role)\s*[:\-]\s*(.+)$/im) ||
    (h1Match?.[1] && !isGenericOrPortalTitle(h1Match[1])
      ? cleanPlainTextPreserveLines(h1Match[1]).replace(/\s+/g, ' ').trim()
      : '') ||
    validTitleTag ||
    tableFallback?.jobTitle ||
    'Public / Corporate Vacancy';
  const jobTitle = cleanSpanaTitleSpacing(rawJobTitle);

  const orgFromLd =
    jsonLd?.hiringOrganization && typeof jsonLd.hiringOrganization === 'object'
      ? cleanPlainTextPreserveLines(String(jsonLd.hiringOrganization.name || ''))
      : '';

  const departmentOrCompany =
    (aspDeptMatch?.[1] ? cleanPlainTextPreserveLines(aspDeptMatch[1]).replace(/\s+/g, ' ').trim() : '') ||
    orgFromLd ||
    matchInlineLabel(
      plainText,
      /^(?:department|ministry|institution|employer|company|organisation|organization)\s*[:\-]\s*(.+)$/im
    ) ||
    tableFallback?.departmentOrCompany ||
    portal.defaultOrg ||
    portal.name;

  let location = '';
  const ldLoc = Array.isArray(jsonLd?.jobLocation) ? jsonLd?.jobLocation[0] : jsonLd?.jobLocation;
  if (ldLoc && typeof ldLoc === 'object' && ldLoc.address) {
    location = [ldLoc.address.addressLocality, ldLoc.address.addressRegion]
      .filter(Boolean)
      .map((s) => String(s).trim())
      .join(', ');
  }
  if (!location) {
    location =
      matchInlineLabel(
        plainText,
        /^(?:centre|center|location|work\s*station|duty\s*station|office)\s*[:\-]\s*(.+)$/im
      ) ||
      tableFallback?.location ||
      portal.defaultProvince ||
      'South Africa';
  }

  const province = inferProvinceFromText(`${location} ${plainText}`, portal.defaultProvince);

  const closingDateRaw =
    (jsonLd?.validThrough ? String(jsonLd.validThrough).trim() : '') ||
    matchInlineLabel(
      plainText,
      /^(?:closing\s*date|application\s*deadline|close\s*date|closing)\s*[:\-]\s*(.+)$/im
    ) ||
    tableFallback?.closingDateRaw ||
    tableFallback?.closingDate ||
    '';
  const closingDate = normalizeSaClosingDate(closingDateRaw) || tableFallback?.closingDate || '';

  const salaryRaw =
    (aspPkgMatch?.[1] ? cleanPlainTextPreserveLines(aspPkgMatch[1]).replace(/\s+/g, ' ').trim() : '') ||
    matchInlineLabel(plainText, /^(?:salary|remuneration|stipend|package)\s*[:\-]\s*(.+)$/im) ||
    (jsonLd?.baseSalary?.value?.minValue
      ? `R${jsonLd.baseSalary.value.minValue}${
          jsonLd.baseSalary.value.maxValue ? ` - R${jsonLd.baseSalary.value.maxValue}` : ''
        }`
      : '') ||
    tableFallback?.salary ||
    '';

  const referenceNumber =
    (aspRefMatch?.[1] ? cleanPlainTextPreserveLines(aspRefMatch[1]).replace(/\s+/g, ' ').trim() : '') ||
    matchInlineLabel(
      plainText,
      /^(?:ref(?:erence)?\s*(?:no|number|#)?|circular\s*ref)\s*[:\-]\s*(.+)$/im
    ) ||
    tableFallback?.referenceNumber ||
    '';

  const parsedReqText = aspReqMatch?.[1] ? cleanPlainTextPreserveLines(aspReqMatch[1]) : '';
  const parsedDutiesText = aspDutiesMatch?.[1] ? cleanPlainTextPreserveLines(aspDutiesMatch[1]) : '';

  const ldQualifications = [
    parsedReqText,
    jsonLd?.qualifications,
    jsonLd?.educationRequirements,
    jsonLd?.experienceRequirements,
  ]
    .filter((v) => typeof v === 'string' && v.trim())
    .map((v) => cleanPlainTextPreserveLines(String(v)))
    .join('\n');

  const ldResponsibilities =
    parsedDutiesText ||
    (typeof jsonLd?.responsibilities === 'string'
      ? cleanPlainTextPreserveLines(jsonLd.responsibilities)
      : typeof jsonLd?.description === 'string'
      ? cleanPlainTextPreserveLines(jsonLd.description)
      : '');

  const ext = extractStructuredVacancyDetails({
    title: jobTitle,
    descriptionHtmlOrText: ldResponsibilities ? `${plainText}\n${ldResponsibilities}` : plainText,
    requirementsHtmlOrText: ldQualifications,
    extraTags: [],
  });

  const salIntel = extractSalaryIntelligence({
    rawSalary: salaryRaw,
    plainDesc: plainText,
    title: jobTitle,
    industry: portal.industry,
    city: location,
    actualFunctionalRole: ext.deducedRequirements?.actualFunctionalRole,
  });

  const idHash = createHash('sha256').update(postingUrl.toLowerCase()).digest('hex').slice(0, 12);

  const duties = (
    ext.responsibilities.length > 0
      ? ext.responsibilities
      : parsedDutiesText
      ? [parsedDutiesText.slice(0, 300)]
      : tableFallback?.duties?.length
      ? tableFallback.duties
      : ['View complete duties and KPA schedule on the official portal posting.']
  ).map((d) => cleanSpanaGrammar(d));

  const rawRequiredQualifications =
    ext.requirements.length > 0
      ? ext.requirements
      : parsedReqText
      ? [parsedReqText.slice(0, 300)]
      : tableFallback?.requiredQualifications?.length
      ? tableFallback.requiredQualifications
      : [];

  const spanaMeta = extractSpanaMetadataFromText({
    plainText,
    jobTitle,
    departmentOrCompany,
    location,
    requiredQualifications: rawRequiredQualifications,
    duties,
    closingDate,
    jsonLdEmploymentType: jsonLd?.employmentType ? String(jsonLd.employmentType) : undefined,
  });

  const requiredQualifications = spanaMeta.minimumRequirements;
  const employerLower = departmentOrCompany.trim().toLowerCase();

  const cleanTableFallbackSkills = (Array.isArray(tableFallback?.skills) ? tableFallback.skills : []).filter(
    (s) =>
      typeof s === 'string' &&
      s.trim().length <= 60 &&
      !/[.!?]\s+\S/.test(s) &&
      !PORTAL_NON_SKILL_TAG_RE.test(s.trim()) &&
      (!employerLower || s.trim().toLowerCase() !== employerLower) &&
      !(tableFallback?.originalTextSource === 'table_row' && /^healthcare\s*&\s*clinical\s*care$/i.test(s.trim()))
  );

  const cleanExtSkills = ext.skills.filter(
    (s) =>
      typeof s === 'string' &&
      s.trim().length >= 2 &&
      !PORTAL_NON_SKILL_TAG_RE.test(s.trim()) &&
      (!employerLower || s.trim().toLowerCase() !== employerLower)
  );

  const effectiveNumberOfPosts = spanaMeta.numberOfPosts || tableFallback?.numberOfPosts;

  return {
    id: `portal-${portal.portalId}-${idHash}`,
    jobTitle,
    departmentOrCompany,
    ...(spanaMeta.department ? { department: spanaMeta.department } : {}),
    ...(spanaMeta.institution ? { institution: spanaMeta.institution } : {}),
    ...(spanaMeta.directorate ? { directorate: spanaMeta.directorate } : {}),
    ...(effectiveNumberOfPosts ? { numberOfPosts: effectiveNumberOfPosts } : {}),
    employmentType:
      spanaMeta.employmentType && spanaMeta.employmentType !== 'Not specified'
        ? spanaMeta.employmentType
        : tableFallback?.employmentType || 'Not specified',
    ...(spanaMeta.advantageousRequirements.length > 0
      ? { advantageousRequirements: spanaMeta.advantageousRequirements }
      : {}),
    ...(spanaMeta.notes.length > 0 ? { notes: spanaMeta.notes } : {}),
    ...(spanaMeta.enquiries ? { enquiries: spanaMeta.enquiries } : {}),
    ...(spanaMeta.contradictions.length > 0 ? { contradictions: spanaMeta.contradictions } : {}),
    portalId: portal.portalId,
    portalName: portal.name,
    sector: portal.sector,
    location,
    province,
    industry: portal.industry,
    requiredQualifications,
    duties,
    closingDate,
    closingDateRaw,
    salary: salIntel.showSalaryOnListing ? salIntel.verifiedSalaryDisplay || salaryRaw : salaryRaw,
    referenceNumber,
    postingUrl,
    sourceUrl: postingUrl,
    originalText: plainText,
    originalTextSource: 'source_url',
    sourceScrapedAt: new Date().toISOString(),
    discoveredFromUrl,
    scrapedAt: new Date().toISOString(),
    description: plainText.replace(/\s+/g, ' ').trim().slice(0, 480) || `${jobTitle} at ${departmentOrCompany}, ${location}.`,
    experienceRequired: ext.experienceRequired || tableFallback?.experienceRequired || '',
    educationRequired: ext.educationRequired || tableFallback?.educationRequired || '',
    licenseRequired: ext.licenseRequired || tableFallback?.licenseRequired,
    skills: cleanExtSkills.length > 0 ? cleanExtSkills : cleanTableFallbackSkills,
    qualificationsUnclear: ext.qualificationsUnclear,
  };
}

export function extractVacanciesFromHtmlTable(
  html: string,
  pageUrl: string,
  portal: SaPortalTarget
): ScrapedPortalPosting[] {
  const postings: ScrapedPortalPosting[] = [];
  const tableRegex = /<table\b[^>]*>([\s\S]*?)<\/table>/gi;
  let tMatch: RegExpExecArray | null;

  while ((tMatch = tableRegex.exec(html)) !== null) {
    const tableContent = tMatch[1];
    if (
      !/Position|Job\s*Title|Role|Post\b/i.test(tableContent) ||
      !/Department|Location|Hospital|Centre|Package|Salary/i.test(tableContent)
    ) {
      continue;
    }

    const theadMatch =
      tableContent.match(/<thead\b[^>]*>([\s\S]*?)<\/thead>/i) ||
      tableContent.match(/<tr\b[^>]*>([\s\S]*?)<\/tr>/i);
    if (!theadMatch) continue;

    const colMap = {
      position: -1,
      department: -1,
      location: -1,
      package: -1,
      closing: -1,
      action: -1,
    };
    const thRegex = /<th\b[^>]*>([\s\S]*?)<\/th>/gi;
    let thMatch: RegExpExecArray | null;
    let colIdx = 0;
    while ((thMatch = thRegex.exec(theadMatch[1])) !== null) {
      const hText = cleanPlainTextPreserveLines(thMatch[1]).toLowerCase();
      if (/position|job\s*title|role|post\b/i.test(hText)) colMap.position = colIdx;
      else if (/department|dept|ministry|employer/i.test(hText)) colMap.department = colIdx;
      else if (/location|centre|hospital|facility|city/i.test(hText)) colMap.location = colIdx;
      else if (/package|salary|remuneration|stipend/i.test(hText)) colMap.package = colIdx;
      else if (/closing|deadline/i.test(hText)) colMap.closing = colIdx;
      else if (/action|view|apply|link/i.test(hText)) colMap.action = colIdx;
      colIdx++;
    }

    if (colMap.position === -1) continue;

    const tbodyMatch = tableContent.match(/<tbody\b[^>]*>([\s\S]*?)<\/tbody>/i);
    const bodyHtml = tbodyMatch ? tbodyMatch[1] : tableContent;

    const trRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
    let trMatch: RegExpExecArray | null;

    while ((trMatch = trRegex.exec(bodyHtml)) !== null) {
      const row = trMatch[1];
      if (/<th\b/i.test(row)) continue;

      const tdRegex = /<td\b[^>]*>([\s\S]*?)<\/td>/gi;
      let tdMatch: RegExpExecArray | null;
      const cells: string[] = [];
      while ((tdMatch = tdRegex.exec(row)) !== null) {
        cells.push(tdMatch[1]);
      }
      if (cells.length < 3) continue;

      const rawPos = cells[colMap.position !== -1 ? colMap.position : 0] || '';
      const jobTitle = cleanSpanaTitleSpacing(cleanPlainTextPreserveLines(rawPos).replace(/\s+/g, ' ').trim());
      if (!jobTitle || jobTitle.length < 3 || isGenericOrPortalTitle(jobTitle)) continue;

      const deptRaw = colMap.department !== -1 ? cells[colMap.department] : '';
      const departmentOrCompany =
        cleanPlainTextPreserveLines(deptRaw || '').replace(/\s+/g, ' ').trim() ||
        portal.defaultOrg ||
        portal.name;

      const locRaw = colMap.location !== -1 ? cells[colMap.location] : '';
      const location =
        cleanPlainTextPreserveLines(locRaw || '').replace(/\s+/g, ' ').trim() ||
        portal.defaultProvince ||
        'Gauteng';

      const pkgRaw = colMap.package !== -1 ? cells[colMap.package] : '';
      const salaryRaw = cleanPlainTextPreserveLines(pkgRaw || '').replace(/\s+/g, ' ').trim();

      const closingRaw = colMap.closing !== -1 ? cells[colMap.closing] : '';
      const closingDate = normalizeSaClosingDate(cleanPlainTextPreserveLines(closingRaw || '').trim());

      const actionCell = (colMap.action !== -1 ? cells[colMap.action] : '') || row;
      const linkMatch =
        actionCell.match(/href=["']([^"']+)["']/i) ||
        rawPos.match(/href=["']([^"']+)["']/i) ||
        row.match(/href=["']([^"']+)["']/i) ||
        actionCell.match(/data-href=["']([^"']+)["']/i) ||
        row.match(/(?:window\.open|location\.href\s*=)\s*\(?\s*["']([^"']+)["']/i);
      let postingUrl = pageUrl;
      if (linkMatch) {
        try {
          postingUrl = new URL(decodeHtmlEntities(linkMatch[1]).trim(), pageUrl).toString();
        } catch {
          postingUrl = pageUrl;
        }
      }

      const province = inferProvinceFromText(`${location} ${portal.defaultProvince}`, portal.defaultProvince);

      const ext = extractStructuredVacancyDetails({
        title: jobTitle,
        descriptionHtmlOrText: `${jobTitle} at ${departmentOrCompany}, located at ${location}. Remuneration package: ${salaryRaw}. Closing date: ${closingDate}. Apply through official portal.`,
        requirementsHtmlOrText: '',
        extraTags: [],
      });

      const salIntel = extractSalaryIntelligence({
        rawSalary: salaryRaw,
        plainDesc: `${jobTitle} ${salaryRaw}`,
        title: jobTitle,
        industry: portal.industry,
        city: location,
      });

      const hashKey =
        postingUrl !== pageUrl ? postingUrl.toLowerCase() : `${postingUrl}-${jobTitle}`.toLowerCase();
      const idHash = createHash('sha256')
        .update(hashKey)
        .digest('hex')
        .slice(0, 12);

      postings.push({
        id: `portal-${portal.portalId}-${idHash}`,
        jobTitle,
        departmentOrCompany,
        portalId: portal.portalId,
        portalName: portal.name,
        sector: portal.sector,
        location,
        province,
        industry: portal.industry,
        requiredQualifications:
          ext.requirements.length > 0 ? ext.requirements : [`See official ${portal.name} posting for full requirements`],
        duties: [
          `Key responsibilities for ${jobTitle} at ${departmentOrCompany} (${location}). View official portal posting for full KPA schedule.`,
        ],
        closingDate,
        closingDateRaw: cleanPlainTextPreserveLines(closingRaw || '').trim(),
        salary: salIntel.showSalaryOnListing ? salIntel.verifiedSalaryDisplay || salaryRaw : salaryRaw,
        referenceNumber: '',
        postingUrl,
        sourceUrl: postingUrl,
        originalText: cleanPlainTextPreserveLines(row) || `${jobTitle}\nEmployer: ${departmentOrCompany}\nLocation: ${location}\nRemuneration: ${salaryRaw}\nClosing Date: ${closingDate}`,
        originalTextSource: 'table_row',
        discoveredFromUrl: pageUrl,
        scrapedAt: new Date().toISOString(),
        description: `${jobTitle} at ${departmentOrCompany}, ${location}. Remuneration: ${salaryRaw || 'Public scale'}. Closing date: ${closingDate || 'See portal'}.`,
        experienceRequired: ext.experienceRequired || 'See posting',
        educationRequired: ext.educationRequired || 'See posting',
        licenseRequired: ext.licenseRequired,
        employmentType: 'Not specified',
        skills: ext.skills.filter(
          (s) =>
            !PORTAL_NON_SKILL_TAG_RE.test(s.trim()) &&
            s.trim().toLowerCase() !== departmentOrCompany.trim().toLowerCase()
        ),
        qualificationsUnclear: ext.qualificationsUnclear,
      });
    }
  }

  // Also extract structured listing cards (e.g. erecruitment.limpopo.gov.za .job-card grid)
  if (/class=["'][^"']*\bjob-card\b/i.test(html)) {
    try {
      const $ = cheerio.load(html);
      $('.job-card').each((_, el) => {
        const card = $(el);
        const rawTitle = card.find('.job-title').text().replace(/\s+/g, ' ').trim();
        const jobTitle = cleanSpanaTitleSpacing(rawTitle);
        if (!jobTitle || jobTitle.length < 3 || isGenericOrPortalTitle(jobTitle)) return;

        const href =
          card.find('a.btn-more[href], a[href*="job.php"], a[href]').first().attr('href') || '';
        let postingUrl = pageUrl;
        if (href) {
          try {
            postingUrl = new URL(href, pageUrl).toString();
          } catch {
            postingUrl = pageUrl;
          }
        }

        const deptLines = card
          .find('.job-dept-line')
          .map((__, dEl) => $(dEl).text().replace(/\s+/g, ' ').trim())
          .get();
        let location = '';
        let numberOfPosts: string | undefined;
        let employmentType: ScrapedPortalPosting['employmentType'] = 'Not specified';
        let officeCode = '';
        for (const dl of deptLines) {
          const locMatch = dl.match(/^Location\s*[:\-]\s*(.+)$/i);
          if (locMatch?.[1]) {
            location = locMatch[1].trim();
            continue;
          }
          const postMatch = dl.match(/\b(\d+)\s+(?:(Permanent|Contract|Temporary|Fixed[- ]?term|Sessional)\s+)?positions?\b/i);
          if (postMatch) {
            numberOfPosts = postMatch[1];
            const empWord = (postMatch[2] || '').toLowerCase();
            if (empWord === 'permanent') employmentType = 'Permanent';
            else if (empWord === 'contract') employmentType = 'Contract';
            else if (empWord === 'temporary') employmentType = 'Temporary';
            else if (empWord === 'sessional') employmentType = 'Sessional';
            else if (empWord.startsWith('fixed')) employmentType = 'Fixed-term';
          }
          const officeMatch = dl.match(/\bin\s+the\s+([A-Z0-9_-]{2,20})\b/i);
          if (officeMatch?.[1]) {
            officeCode = officeMatch[1].toUpperCase();
          }
        }

        let salaryRaw = '';
        let referenceNumber = '';
        let closingRaw = '';
        let salaryLevel = '';
        card.find('.job-info-row').each((__, rowEl) => {
          const label = $(rowEl).find('strong').text().replace(/[:\s]+/g, ' ').trim().toLowerCase();
          const val = $(rowEl).find('span').text().replace(/\s+/g, ' ').trim();
          if (!val) return;
          if (label.startsWith('salary level')) salaryLevel = val;
          else if (label.startsWith('salary')) salaryRaw = val;
          else if (label.startsWith('reference')) referenceNumber = val;
          else if (label.startsWith('closing')) closingRaw = val;
        });

        const officeOrgMap: Record<string, string> = {
          AGRIC: 'Limpopo Department of Agriculture and Rural Development',
          AGRI: 'Limpopo Department of Agriculture and Rural Development',
          HEALTH: 'Limpopo Department of Health',
          COGHSTA: 'Limpopo Department of Co-operative Governance, Human Settlements & Traditional Affairs',
          PWRI: 'Limpopo Department of Public Works, Roads and Infrastructure',
          SAC: 'Limpopo Department of Sport, Arts and Culture',
          LPT: 'Limpopo Provincial Treasury',
          OTP: 'Limpopo Office of the Premier',
          LEDET: 'Limpopo Department of Economic Development, Environment and Tourism',
          DOE: 'Limpopo Department of Education',
          DOT: 'Limpopo Department of Transport and Community Safety',
          DSD: 'Limpopo Department of Social Development',
        };

        const departmentOrCompany =
          officeOrgMap[officeCode] ||
          portal.defaultOrg ||
          portal.name;
        const resolvedLocation = location || portal.defaultProvince || 'Limpopo';
        const province = inferProvinceFromText(
          `${resolvedLocation} ${portal.defaultProvince}`,
          portal.defaultProvince || 'Limpopo'
        );
        const closingDate = normalizeSaClosingDate(closingRaw);

        const salIntel = extractSalaryIntelligence({
          rawSalary: salaryRaw,
          plainDesc: `${jobTitle} ${salaryRaw} ${salaryLevel ? `Salary Level ${salaryLevel}` : ''}`,
          title: jobTitle,
          industry: portal.industry,
          city: resolvedLocation,
        });

        const hashKey =
          postingUrl !== pageUrl ? postingUrl.toLowerCase() : `${postingUrl}-${jobTitle}-${referenceNumber}`.toLowerCase();
        const idHash = createHash('sha256').update(hashKey).digest('hex').slice(0, 12);

        postings.push({
          id: `portal-${portal.portalId}-${idHash}`,
          jobTitle,
          departmentOrCompany,
          ...(numberOfPosts ? { numberOfPosts } : {}),
          employmentType,
          portalId: portal.portalId,
          portalName: portal.name,
          sector: portal.sector,
          location: resolvedLocation,
          province,
          industry: portal.industry,
          requiredQualifications: [`See official ${portal.name} posting for full requirements`],
          duties: [
            `Key responsibilities for ${jobTitle} at ${departmentOrCompany} (${resolvedLocation}). View official portal posting for full KPA schedule.`,
          ],
          closingDate,
          closingDateRaw: closingRaw,
          salary: salIntel.showSalaryOnListing ? salIntel.verifiedSalaryDisplay || salaryRaw : salaryRaw,
          referenceNumber,
          postingUrl,
          sourceUrl: postingUrl,
          originalText: `${jobTitle}\nEmployer: ${departmentOrCompany}\nLocation: ${resolvedLocation}${referenceNumber ? `\nReference No: ${referenceNumber}` : ''}${salaryRaw ? `\nSalary: ${salaryRaw}` : ''}${closingRaw ? `\nClosing Date: ${closingRaw}` : ''}`,
          originalTextSource: 'table_row',
          discoveredFromUrl: pageUrl,
          scrapedAt: new Date().toISOString(),
          description: `${jobTitle} at ${departmentOrCompany}, ${resolvedLocation}. Remuneration: ${salaryRaw || 'Public scale'}. Closing date: ${closingDate || 'See portal'}.`,
          experienceRequired: 'See posting',
          educationRequired: 'See posting',
          skills: [],
          qualificationsUnclear: true,
        });
      });
    } catch {
      // Non-blocking card parser fallback
    }
  }

  return postings;
}

// ---------------------------------------------------------------------------
// Two-Phase Portal Crawler
// ---------------------------------------------------------------------------

function sameAllowedHost(targetUrl: string, allowedHosts: string[]): boolean {
  try {
    const host = new URL(targetUrl).hostname.toLowerCase();
    return allowedHosts.some((h) => {
      const lower = h.toLowerCase();
      return host === lower || host.endsWith(`.${lower}`);
    });
  } catch {
    return false;
  }
}

export async function crawlSinglePortal(
  portal: SaPortalTarget,
  limiter: PoliteDomainRateLimiter,
  opts?: {
    maxListingPages?: number;
    maxPostings?: number;
  }
): Promise<{ summary: PortalCrawlSummary; postings: ScrapedPortalPosting[] }> {
  const maxListingPages =
    typeof opts?.maxListingPages === 'number' && opts.maxListingPages > 0
      ? opts.maxListingPages
      : 1000;
  const maxPostings =
    typeof opts?.maxPostings === 'number' && opts.maxPostings > 0
      ? opts.maxPostings
      : Number.POSITIVE_INFINITY;

  const summary: PortalCrawlSummary = {
    portalId: portal.portalId,
    portalName: portal.name,
    sector: portal.sector,
    listingPagesVisited: 0,
    uniquePostingUrlsFound: 0,
    postingsExtracted: 0,
    errors: [],
  };

  const PAGINATION_QUERY_KEYS = new Set([
    'page',
    'p',
    'pg',
    'paged',
    'start',
    'startrow',
    'from',
    'offset',
    'cursor',
    'after',
    'pagenumber',
    'currentpage',
    'pagenum',
    'pageno',
    'pageindex',
    'firstresult',
    'page_no',
    'pgno',
  ]);
  const entryPathFilterRules: Array<{ pathname: string; filters: Array<[string, string]> }> = [];

  const visitedListings = new Set<string>();
  const listingQueue: string[] = [];
  const fetchedEntryHtmls: Array<{ url: string; html: string }> = [];
  for (const entry of portal.entryUrls) {
    const canonical = canonicalizePortalUrl(entry, portal.baseUrl);
    if (canonical && !listingQueue.includes(canonical)) {
      listingQueue.push(canonical);
      try {
        const ep = new URL(canonical);
        const filters: Array<[string, string]> = [];
        ep.searchParams.forEach((v, k) => {
          if (!PAGINATION_QUERY_KEYS.has(k.toLowerCase()) && v.trim()) {
            filters.push([k.toLowerCase(), v.trim().toLowerCase()]);
          }
        });
        if (ep.pathname !== '/' && filters.length > 0) {
          entryPathFilterRules.push({ pathname: ep.pathname.toLowerCase(), filters });
        }
      } catch {
        // Ignore malformed entry URL
      }
    }
  }

  const matchesScopedEntryFilter = (parsedCand: URL): boolean => {
    if (entryPathFilterRules.length === 0) return true;
    const candPath = parsedCand.pathname.toLowerCase();
    const matchingPathRules = entryPathFilterRules.filter((r) => r.pathname === candPath);
    if (matchingPathRules.length === 0) {
      // When every entry URL is explicitly scoped to a non-root filtered listing path (e.g. /browse?office=AGRI),
      // do not wander off to unfiltered sidebar department/browse paths.
      return entryPathFilterRules.length < portal.entryUrls.length;
    }
    return matchingPathRules.some((rule) =>
      rule.filters.every(([k, expectedVal]) => {
        let actual: string | null = null;
        parsedCand.searchParams.forEach((pv, pk) => {
          if (pk.toLowerCase() === k) actual = pv.trim().toLowerCase();
        });
        return actual === expectedVal;
      })
    );
  };

  // canonical posting URL -> first listing URL where found
  const discoveredPostings = new Map<string, string>();
  const tablePostingsByUrl = new Map<string, ScrapedPortalPosting>();

  // Phase 1: Traverse all department listings and pagination links
  while (listingQueue.length > 0 && visitedListings.size < maxListingPages) {
    const listUrl = listingQueue.shift()!;
    if (visitedListings.has(listUrl)) continue;
    visitedListings.add(listUrl);
    summary.listingPagesVisited += 1;

    try {
      const res = await limiter.fetchPolite(listUrl, portal.minDelayMs, portal.maxJitterMs);
      if (!res.contentType.includes('html') && !/<a\b/i.test(res.body)) {
        continue;
      }

      if (fetchedEntryHtmls.length < 3) {
        fetchedEntryHtmls.push({ url: res.finalUrl, html: res.body });
      }

      let discoveredOnThisPage = 0;

      // Extract structured vacancies from HTML tables (e.g. Gauteng Jobs.aspx, DPSA tables, provincial lists)
      const tableVacancies = extractVacanciesFromHtmlTable(res.body, res.finalUrl, portal).slice(
        0,
        MAX_VACANCIES_PER_PAGE
      );
      for (const tv of tableVacancies) {
        if (discoveredOnThisPage >= MAX_VACANCIES_PER_PAGE) break;
        if (!discoveredPostings.has(tv.postingUrl)) {
          discoveredPostings.set(tv.postingUrl, listUrl);
          tablePostingsByUrl.set(tv.postingUrl, tv);
          discoveredOnThisPage += 1;
        }
      }

      const links = extractLinksFromHtml(res.body);
      for (const link of links) {
        const cand = canonicalizePortalUrl(link.href, res.finalUrl);
        if (!cand || !sameAllowedHost(cand, portal.allowedHosts)) continue;

        const parsedCand = new URL(cand);
        const pathQ = `${parsedCand.pathname}${parsedCand.search}`;

        const isPosting = portal.postingPatterns.some((re) => re.test(pathQ));
        const isNavigationMenuPath = /\/(?:tenders|quotations|faq|faqs|contact|login|register|media-centre|quick-links|privacy|terms)\b/i.test(pathQ);
        if (isPosting && !isNavigationMenuPath) {
          if (discoveredOnThisPage < MAX_VACANCIES_PER_PAGE && !discoveredPostings.has(cand)) {
            discoveredPostings.set(cand, listUrl);
            discoveredOnThisPage += 1;
          }
          continue;
        }

        const isPagination =
          link.rel.includes('next') ||
          link.cls.includes('page') ||
          link.cls.includes('next') ||
          Boolean(link.ariaLabel && /\bnext\b|\bpage\s*\d+|\bload\s*more\b/i.test(link.ariaLabel)) ||
          Boolean(link.title && /\bnext\b|\bpage\s*\d+|\bload\s*more\b/i.test(link.title)) ||
          portal.paginationPatterns.some((re) => re.test(pathQ)) ||
          /^(?:next|next\s*page|load\s*more|show\s*more|older(?:\s*posts)?|more\s*jobs|\d+|>>|>|»|›|→)$/i.test(link.text);

        const isDepartment =
          portal.departmentPatterns.some((re) => re.test(pathQ)) ||
          /(?:department|circular|vacancies|province|faculty|division)/i.test(link.text);

        if (
          (isPagination || isDepartment) &&
          matchesScopedEntryFilter(parsedCand) &&
          !visitedListings.has(cand) &&
          !listingQueue.includes(cand)
        ) {
          listingQueue.push(cand);
        }
      }
    } catch (err: any) {
      summary.errors.push(`Listing fetch error (${listUrl}): ${err?.message || 'Failed'}`);
    }
  }

  // If a custom target URL itself is a direct single job advert page and no child posting links were discovered, scrape it directly
  if (discoveredPostings.size === 0 && fetchedEntryHtmls.length > 0) {
    for (const entry of fetchedEntryHtmls) {
      const hasJobPostingSchema = Boolean(extractJsonLdJobPosting(entry.html));
      const plainEntry = cleanPlainTextPreserveLines(entry.html);
      const looksLikeDirectVacancy =
        hasJobPostingSchema ||
        (/\b(minimum\s+requirements?|requirements?|qualifications?|duties|responsibilities|closing\s+date)\b/i.test(plainEntry) &&
          plainEntry.length >= 250);
      if (looksLikeDirectVacancy && !discoveredPostings.has(entry.url)) {
        discoveredPostings.set(entry.url, entry.url);
      }
    }
  }

  summary.uniquePostingUrlsFound = discoveredPostings.size;

  // Phase 2: Scrape all discovered posting source links across paginated pages
  const postings: ScrapedPortalPosting[] = [];
  const visitedDetailUrls = new Set<string>();
  const detailVisitLimit = Number.isFinite(maxPostings)
    ? Math.min(maxPostings, discoveredPostings.size)
    : discoveredPostings.size;
  const entries = Array.from(discoveredPostings.entries()).slice(0, detailVisitLimit);

  for (const [postingUrl, discoveredFromUrl] of entries) {
    visitedDetailUrls.add(postingUrl);
    const tableFallback = tablePostingsByUrl.get(postingUrl);
    try {
      if (tableFallback && postingUrl === discoveredFromUrl) {
        if (!isInvalidNavigationPage(tableFallback)) {
          postings.push({
            ...tableFallback,
            originalTextSource: 'listing_page',
          });
        }
        continue;
      }

      const res = await limiter.fetchPolite(postingUrl, portal.minDelayMs, portal.maxJitterMs);
      if (/\.pdf(?:[?#].*)?$/i.test(postingUrl) || res.contentType.includes('application/pdf')) {
        const idHash = createHash('sha256').update(postingUrl.toLowerCase()).digest('hex').slice(0, 12);
        const fileName = path.basename(new URL(res.finalUrl).pathname) || 'Circular.pdf';
        const pdfText = res.rawBuffer ? extractTextFromPdfBuffer(res.rawBuffer) : '';
        const pdfExt = pdfText
          ? extractStructuredVacancyDetails({
              title: tableFallback?.jobTitle || fileName,
              descriptionHtmlOrText: pdfText,
              requirementsHtmlOrText: '',
              extraTags: [],
            })
          : null;
        postings.push({
          id: `portal-${portal.portalId}-${idHash}`,
          jobTitle: cleanSpanaTitleSpacing(tableFallback?.jobTitle || `Official Vacancy Circular (${fileName})`),
          departmentOrCompany: tableFallback?.departmentOrCompany || portal.defaultOrg || portal.name,
          portalId: portal.portalId,
          portalName: portal.name,
          sector: portal.sector,
          location: tableFallback?.location || portal.defaultProvince || 'South Africa',
          province: tableFallback?.province || portal.defaultProvince || 'South Africa',
          industry: portal.industry,
          requiredQualifications:
            pdfExt?.requirements?.length
              ? pdfExt.requirements.map((r) => cleanSpanaGrammar(r))
              : tableFallback?.requiredQualifications?.length
              ? tableFallback.requiredQualifications
              : ['See official PDF circular for required qualifications.'],
          duties:
            pdfExt?.responsibilities?.length
              ? pdfExt.responsibilities.map((d) => cleanSpanaGrammar(d))
              : tableFallback?.duties?.length
              ? tableFallback.duties
              : ['See official PDF circular for key duties and responsibilities.'],
          closingDate: tableFallback?.closingDate || '',
          closingDateRaw: tableFallback?.closingDateRaw || '',
          salary: tableFallback?.salary || '',
          referenceNumber: tableFallback?.referenceNumber || '',
          postingUrl: res.finalUrl,
          sourceUrl: res.finalUrl,
          originalText:
            pdfText ||
            tableFallback?.originalText ||
            `Official PDF Vacancy Circular (${fileName}) published on ${portal.name}\nSource: ${res.finalUrl}`,
          originalTextSource: 'source_url',
          sourceScrapedAt: new Date().toISOString(),
          discoveredFromUrl,
          scrapedAt: new Date().toISOString(),
          description:
            (pdfText ? pdfText.replace(/\s+/g, ' ').trim().slice(0, 480) : '') ||
            `Official public-sector vacancy circular published on ${portal.name}.`,
          experienceRequired: pdfExt?.experienceRequired || tableFallback?.experienceRequired || 'See official circular',
          educationRequired: pdfExt?.educationRequired || tableFallback?.educationRequired || 'See official circular',
          licenseRequired: pdfExt?.licenseRequired || tableFallback?.licenseRequired,
          skills: (
            pdfExt?.skills?.length
              ? pdfExt.skills
              : tableFallback?.skills?.length
              ? tableFallback.skills
              : []
          ).filter((s) => !PORTAL_NON_SKILL_TAG_RE.test(s.trim())),
          qualificationsUnclear: pdfExt ? pdfExt.qualificationsUnclear : true,
        });
        continue;
      }

      const extracted = extractStructuredPostingFromHtml({
        html: res.body,
        postingUrl: res.finalUrl,
        discoveredFromUrl,
        portal,
        tableFallback,
      });

      if (isInvalidNavigationPage(extracted)) {
        if (tableFallback && !isInvalidNavigationPage(tableFallback)) {
          postings.push(tableFallback);
        }
        continue;
      }
      postings.push(extracted);
    } catch (err: any) {
      if (tableFallback && !isInvalidNavigationPage(tableFallback)) {
        postings.push(tableFallback);
      } else {
        summary.errors.push(`Detail fetch error (${postingUrl}): ${err?.message || 'Failed'}`);
      }
    }
  }

  // Preserve all remaining table vacancies that were not fetched in detail as individual structured cards
  for (const [tableUrl, tablePosting] of tablePostingsByUrl.entries()) {
    if (!visitedDetailUrls.has(tableUrl) && !isInvalidNavigationPage(tablePosting)) {
      postings.push(tablePosting);
    }
  }

  // Fallback for custom admin-added direct vacancy links where the entry URL itself IS a posting
  if (postings.length === 0 && fetchedEntryHtmls.length > 0 && portal.isCustom) {
    for (const entry of fetchedEntryHtmls) {
      const candidate = extractStructuredPostingFromHtml({
        html: entry.html,
        postingUrl: entry.url,
        discoveredFromUrl: entry.url,
        portal,
      });
      const textLen = (candidate.originalText || candidate.description || '').trim().length;
      const isValidTitle =
        !isGenericOrPortalTitle(candidate.jobTitle) &&
        candidate.jobTitle !== 'Public / Corporate Vacancy';
      // Allow manual single-page links even when URL looks root-like if it actually contains job text
      if (textLen >= 40 && isValidTitle && !/^(?:login|sign in|404|not found|access denied)/i.test(candidate.jobTitle)) {
        postings.push(candidate);
        summary.uniquePostingUrlsFound = Math.max(summary.uniquePostingUrlsFound, postings.length);
      }
    }
  }

  summary.postingsExtracted = postings.length;
  return { summary, postings };
}

// ---------------------------------------------------------------------------
// Qualifications Deduction + Storage for Scraped Vacancies
// ---------------------------------------------------------------------------

function inferSaNqfSummaryForPosting(posting: ScrapedPortalPosting): {
  educationLevel: string;
  nqfLevel: string;
  qualificationName: string;
  minimumQualification: string;
  institutions: Array<{ name: string; url: string }>;
  experienceTag: string;
} {
  const sourceBody = posting.originalText || posting.description || '';
  const reqQualsText = Array.isArray(posting.requiredQualifications)
    ? posting.requiredQualifications.join(' ')
    : '';
  // Pure-parse mode: inspect ONLY stated requirement/body text, never jobTitle or industry
  const combined = `${posting.educationRequired || ''} ${reqQualsText} ${sourceBody}`.toLowerCase();
  const rawDiscipline = inferSpecificDisciplineLabel(`${reqQualsText} ${sourceBody}`, '');
  const discipline =
    rawDiscipline &&
    !/\bmulti[- ]?sector\b/i.test(rawDiscipline) &&
    !/\b(?:administration|business)\s*&\s*operations\b/i.test(rawDiscipline)
      ? rawDiscipline
      : '';

  let educationLevel = 'Not stated';
  let nqfLevel = '';
  let qualificationName = '';
  let minimumQualification = '';
  let institutions: Array<{ name: string; url: string }> = [];

  if (/\b(honours|masters|mba|phd|doctorate|ca\s*\(sa\)|postgrad|pgdip)\b/i.test(combined)) {
    educationLevel = 'Honours / Postgraduate Degree';
    nqfLevel = 'NQF Level 8–9';
    qualificationName = discipline
      ? `Honours / Postgraduate Degree in ${discipline}`
      : 'Honours / Postgraduate Degree';
    minimumQualification = qualificationName;
    institutions = [
      { name: 'University of Cape Town (UCT)', url: 'https://www.uct.ac.za' },
      { name: 'University of the Witwatersrand (Wits)', url: 'https://www.wits.ac.za' },
      { name: 'University of Pretoria (UP)', url: 'https://www.up.ac.za' },
    ];
  } else if (
    /\b(?:national\s+)?diploma\s*(?:\/|\bor\b)\s*(?:bachelor(?:'s)?\s+)?degree\b|\b(?:bachelor(?:'s)?\s+)?degree\s*(?:\/|\bor\b)\s*(?:national\s+)?diploma\b/i.test(
      combined
    )
  ) {
    educationLevel = "Diploma / Bachelor's Degree";
    nqfLevel = 'NQF Level 6–7';
    const sancSuffix = /\b(sanc|south\s+african?\s+nursing\s+council|r\.?425|government\s+notice\s*r?425)\b/i.test(
      combined
    )
      ? ' + SANC Registration'
      : '';
    qualificationName = discipline
      ? `Diploma / Degree in ${discipline}${sancSuffix}`
      : `Diploma / Degree${sancSuffix}`;
    minimumQualification = qualificationName;
    institutions = [
      { name: 'UNISA', url: 'https://www.unisa.ac.za' },
      { name: 'Tshwane University of Technology (TUT)', url: 'https://www.tut.ac.za' },
      { name: 'University of Pretoria (UP)', url: 'https://www.up.ac.za' },
    ];
  } else if (/\b(bachelor|bcom|b\.com|bsc|b\.sc|beng|b\.eng|llb|btech|degree)\b/i.test(combined)) {
    educationLevel = "Bachelor's Degree";
    nqfLevel = 'NQF Level 7';
    qualificationName = discipline ? `Bachelor's Degree in ${discipline}` : "Bachelor's Degree";
    minimumQualification = qualificationName;
    institutions = [
      { name: 'UNISA', url: 'https://www.unisa.ac.za' },
      { name: 'University of Johannesburg (UJ)', url: 'https://www.uj.ac.za' },
      { name: 'University of Pretoria (UP)', url: 'https://www.up.ac.za' },
    ];
  } else if (/\b(red seal|trade test)\b/i.test(combined)) {
    educationLevel = 'Trade Test / Red Seal & N2–N3';
    nqfLevel = 'NQF Level 4–6';
    qualificationName = 'Red Seal Artisan Trade Test';
    minimumQualification = qualificationName;
    institutions = [
      { name: 'QCTO / INDLELA', url: 'https://www.qcto.org.za' },
      { name: 'Ekurhuleni East TVET College', url: 'https://www.eec.edu.za' },
      { name: 'False Bay TVET College', url: 'https://www.falsebaycollege.co.za' },
    ];
  } else if (/\b(national diploma|ndip|diploma)\b/i.test(combined)) {
    educationLevel = 'National Diploma';
    nqfLevel = 'NQF Level 6';
    const sancSuffix = /\b(sanc|south\s+african?\s+nursing\s+council)\b/i.test(combined)
      ? ' + SANC Registration'
      : '';
    qualificationName = discipline
      ? `National Diploma in ${discipline}${sancSuffix}`
      : `National Diploma${sancSuffix}`;
    minimumQualification = qualificationName;
  } else if (/\b(higher certificate|nated|n[4-6]\b|ncv|tvet)\b/i.test(combined)) {
    educationLevel = 'Higher Certificate / NATED N4–N6';
    nqfLevel = 'NQF Level 5';
    qualificationName = discipline
      ? `Higher Certificate / NATED N4–N6 in ${discipline}`
      : 'Higher Certificate / NATED N4–N6';
    minimumQualification = qualificationName;
    institutions = [
      { name: 'Tshwane North TVET College', url: 'https://www.tnc.edu.za' },
      { name: 'False Bay TVET College', url: 'https://www.falsebaycollege.co.za' },
      { name: 'UNISA', url: 'https://www.unisa.ac.za' },
    ];
  } else if (/\b(matric|grade\s*12|nsc|senior certificate)\b/i.test(combined)) {
    educationLevel = 'Matric (Grade 12 / NSC)';
    nqfLevel = 'NQF Level 4';
    qualificationName = 'Matric / Grade 12 (NSC)';
    minimumQualification = 'Matric / Grade 12 (NSC)';
    institutions = [
      { name: 'Department of Basic Education (NSC)', url: 'https://www.education.gov.za' },
      { name: 'Tshwane North TVET College', url: 'https://www.tnc.edu.za' },
    ];
  } else if (/\b(grade\s*10|grade\s*11|abet)\b/i.test(combined)) {
    educationLevel = 'Grade 10–11 / ABET Level 4';
    nqfLevel = 'NQF Level 1–3';
    qualificationName = 'Grade 10–11 / ABET Level 4';
    minimumQualification = 'Grade 10–11 / ABET Level 4';
    institutions = [{ name: 'DHET Adult Education & TVET', url: 'https://www.dhet.gov.za' }];
  }

  let experienceTag = '';
  if (/\b(no prior|no experience|0[-–]1\s*year)\b/i.test(combined)) {
    experienceTag = 'Entry-Level';
  } else if (/\b(1[-–]2\s*year|1\+\s*year|2\+\s*year)\b/i.test(combined)) {
    experienceTag = 'Junior';
  } else if (/\b(5\+\s*year|4\+\s*year)\b/i.test(combined)) {
    experienceTag = 'Senior';
  } else if (/\b(8\s*(?:\+|years?)|after\s+registration)\b/i.test(combined)) {
    experienceTag = 'Management / Lead';
  }

  return {
    educationLevel,
    nqfLevel,
    qualificationName,
    minimumQualification,
    institutions,
    experienceTag,
  };
}

export function buildDeterministicQualificationDeduction(
  posting: ScrapedPortalPosting
): DeducedRequirementsBundle {
  const inferred = inferSaNqfSummaryForPosting(posting);
  const fullJobTitle = String(posting.jobTitle || 'Public / Corporate Vacancy').trim();
  const safeReqQuals = Array.isArray(posting.requiredQualifications) ? posting.requiredQualifications : [];
  const employerLower = String(posting.departmentOrCompany || '').trim().toLowerCase();
  const safeSkills = (Array.isArray(posting.skills) ? posting.skills : []).filter((s) => {
    const clean = String(s || '').trim();
    if (!clean || clean.length < 2 || clean.length > 60) return false;
    if (PORTAL_NON_SKILL_TAG_RE.test(clean)) return false;
    if (employerLower && clean.toLowerCase() === employerLower) return false;
    return true;
  });
  const safeDuties = Array.isArray(posting.duties) ? posting.duties : [];
  const sourceBody = String(posting.originalText || posting.description || '').trim();
  const regCorpus = `${safeReqQuals.join(' ')} ${sourceBody}`;

  const registrations: string[] = [];
  if (/\bpsira\b|\bprivate\s+security\s+industry\s+regulatory\s+authority\b/i.test(regCorpus)) {
    registrations.push('PSIRA Registration');
  }
  const hasExplicitSancRequirement =
    /\bsanc\b|\bsouth\s+african?\s+nursing\s+council\b|\b(?:government\s+notice|gn|reg(?:ulation)?)\s*\.?\s*r?425\b|\br\.?425\b/i.test(
      regCorpus
    );
  if (hasExplicitSancRequirement) {
    registrations.push('SANC Nursing Registration');
  }
  if (/\bsaica\b|\bca\s*\(sa\)/i.test(regCorpus)) registrations.push('SAICA CA(SA)');
  if (/\becsa\b|\bengineering\s+council(?:\s+of\s+south\s+africa)?\b/i.test(regCorpus)) {
    registrations.push('ECSA Registration');
  }
  if (/\bsapc\b|\bsouth\s+african?\s+pharmacy\s+council\b/i.test(regCorpus)) {
    registrations.push('SAPC Registration');
  }
  if (/\bhpcsa\b|\bhealth\s+professions\s+council(?:\s+of\s+south\s+africa)?\b/i.test(regCorpus)) {
    registrations.push('HPCSA Registration');
  }

  const certs: string[] = [];
  if (posting.licenseRequired) certs.push(posting.licenseRequired);
  if (/\bz83\b/i.test(regCorpus)) certs.push('Signed Z83 Public Service Form');
  if (/\bsamtrac|comsoc\b/i.test(regCorpus)) certs.push('SAMTRAC / COMSOC');
  if (/\bfais|re5\b/i.test(regCorpus)) certs.push('FAIS RE5 Regulatory Exam');

  const explicitCleanEdu =
    posting.educationRequired &&
    !/^(see official|unclear|relevant qualification|diploma|degree|national diploma in public service)|multi[- ]?sector/i.test(
      posting.educationRequired.trim()
    )
      ? posting.educationRequired.trim()
      : '';
  const resolvedMinQual = explicitCleanEdu || inferred.minimumQualification;

  const academic: DeducedAcademicQualification[] = resolvedMinQual
    ? [
        {
          qualification_name: resolvedMinQual,
          concise_label: resolvedMinQual,
          nqf_level: inferred.nqfLevel,
          priority: 'Essential',
          confidence: 'high',
          deduction_rationale: `Parsed directly from stated qualification requirements: ${resolvedMinQual}.`,
          matched_institution: inferred.institutions[0]?.name || 'UNISA',
          offering_institutions: inferred.institutions.map((i) => i.name),
          covers_combined_requirements: true,
        },
      ]
    : [];

  const cleanExp =
    posting.experienceRequired && !/^see official|^unclear$|^not explicitly stated$/i.test(posting.experienceRequired)
      ? posting.experienceRequired
      : '';
  const step2Formatted = cleanExp ? `${cleanExp} ${fullJobTitle}`.trim() : fullJobTitle;
  const step3Formatted = `${step2Formatted} ${inferred.educationLevel}`.replace(/\s+/g, ' ').trim();
  const combinedRationale = resolvedMinQual
    ? `Parsed ${resolvedMinQual}${inferred.nqfLevel ? ` (${inferred.nqfLevel})` : ''} from ${posting.portalName} vacancy details without inference.`
    : `Parsed from ${posting.portalName} vacancy details without inference.`;

  return {
    fullJobTitle,
    minimumQualification: resolvedMinQual,
    titleImpliedRole: fullJobTitle,
    alternativePhrasings: [],
    deductionConfirmationStatus: 'Confirmed by Job Details',
    weighingRationale: combinedRationale,
    matchConfidence: resolvedMinQual ? 'high' : 'low',
    confidenceScore: 95,
    deductionSource: 'deterministic',
    actualFunctionalRole: fullJobTitle,
    roleTwistDetected: false,
    experienceLevel: cleanExp,
    academic,
    professionalRegistrations: registrations,
    domainCompetencies: safeSkills.slice(0, 5),
    skillsRequired: safeSkills.slice(0, 6),
    certificationsAndTraining: certs,
    aptitudes: [],
    guidedSteps: {
      step1: {
        verbatimTitle: fullJobTitle,
        actualJobTitle: fullJobTitle,
        alternativePhrasings: [],
        rationale: `Extracted full title from ${posting.portalName}.`,
      },
      step2: {
        confirmedProfessionalTitle: fullJobTitle,
        confirmationStatus: 'Confirmed by Job Details',
        experienceLevelTag: inferred.experienceTag || 'Not specified',
        experienceLevelDetail: cleanExp || 'Not explicitly stated',
        formattedAnswer: step2Formatted,
        rationale: cleanExp ? `Parsed experience: ${cleanExp}.` : 'Experience not explicitly stated.',
      },
      step3: {
        educationLevel: inferred.educationLevel,
        nqfLevel: inferred.nqfLevel || 'N/A',
        formattedAnswer: step3Formatted,
        rationale: combinedRationale,
      },
      step4: {
        decidedQualifications: academic.map((a) => a.qualification_name),
        rationale: combinedRationale,
        matchedInstitutions: academic.map((a) => ({
          qualification: a.qualification_name,
          institution: a.matched_institution || 'UNISA',
          qualificationUrl: inferred.institutions[0]?.url || null,
        })),
      },
    },
  };
}

function buildDeductionSummaryLine(posting: ScrapedPortalPosting, bundle: DeducedRequirementsBundle): string {
  const primary = bundle.academic?.[0];
  const parts = [
    primary?.concise_label || primary?.qualification_name || posting.educationRequired,
    primary?.nqf_level,
    bundle.experienceLevel,
    posting.licenseRequired,
  ]
    .map((s) => String(s || '').trim())
    .filter(Boolean);
  return Array.from(new Set(parts)).join(' · ').slice(0, 320);
}

export async function deduceQualificationsForScrapedPostings(
  postings: ScrapedPortalPosting[],
  opts?: { useLlmDeduction?: boolean; allowPrivateForTest?: boolean }
): Promise<ScrapedPortalPosting[]> {
  if (postings.length === 0) return [];

  // Pre-pass: ensure EVERY posting with an http/https source URL has full source-link page text before deducing particulars
  const needsSourceHydrationIndices: number[] = [];
  for (let i = 0; i < postings.length; i++) {
    const p = postings[i];
    const srcUrl = String(p.sourceUrl || p.postingUrl || '').trim();
    const isSourceScraped = p.originalTextSource === 'source_url' && (p.originalText || '').trim().length >= 180;
    if (!isSourceScraped && /^https?:\/\//i.test(srcUrl)) {
      needsSourceHydrationIndices.push(i);
    }
  }
  const sourceEnrichedPostings = [...postings];
  if (needsSourceHydrationIndices.length > 0) {
    const sourceLimiter = new PoliteDomainRateLimiter({
      timeoutMs: opts?.allowPrivateForTest ? 4000 : 8500,
      respectRobots: false,
      allowPrivateForTest: opts?.allowPrivateForTest ?? false,
    });
    const HYDRATE_CONCURRENCY = 5;
    for (let s = 0; s < needsSourceHydrationIndices.length; s += HYDRATE_CONCURRENCY) {
      const batch = needsSourceHydrationIndices.slice(s, s + HYDRATE_CONCURRENCY);
      await Promise.all(
        batch.map(async (idx) => {
          const p = sourceEnrichedPostings[idx];
          const targetUrl = String(p.sourceUrl || p.postingUrl || '').trim();
          try {
            const res = await sourceLimiter.fetchPolite(targetUrl, 400, 200);
            if (/\.pdf(?:[?#].*)?$/i.test(res.finalUrl || targetUrl) || res.contentType.includes('application/pdf')) {
              const pdfText = res.rawBuffer ? extractTextFromPdfBuffer(res.rawBuffer) : '';
              if (!isPoorOrErrorScrapedText(pdfText)) {
                const pdfExt = extractStructuredVacancyDetails({
                  title: p.jobTitle,
                  descriptionHtmlOrText: pdfText,
                  requirementsHtmlOrText: '',
                  extraTags: [],
                });
                sourceEnrichedPostings[idx] = {
                  ...p,
                  sourceUrl: res.finalUrl || targetUrl,
                  originalText: pdfText,
                  originalTextSource: 'source_url',
                  sourceScrapedAt: new Date().toISOString(),
                  description: pdfText.replace(/\s+/g, ' ').trim().slice(0, 480) || p.description,
                  requiredQualifications: pdfExt.requirements.length > 0 ? pdfExt.requirements : p.requiredQualifications,
                  duties: pdfExt.responsibilities.length > 0 ? pdfExt.responsibilities : p.duties,
                  experienceRequired: pdfExt.experienceRequired || p.experienceRequired,
                  educationRequired: pdfExt.educationRequired || p.educationRequired,
                  licenseRequired: pdfExt.licenseRequired || p.licenseRequired,
                  skills: pdfExt.skills,
                  qualificationsUnclear: pdfExt.qualificationsUnclear,
                  analysis: undefined,
                  deducedRequirements: undefined,
                  minimumQualification: undefined,
                  deductionSummary: undefined,
                  textHash: undefined,
                  mandatoryQualifications: undefined,
                  preferredSkills: undefined,
                  extractedParameters: undefined,
                  deducedAt: undefined,
                };
              }
            } else {
              const syntheticPortal: SaPortalTarget = {
                portalId: p.portalId || 'custom',
                name: p.portalName || p.departmentOrCompany,
                sector: p.sector || 'company',
                baseUrl: new URL(res.finalUrl || targetUrl).origin,
                entryUrls: [targetUrl],
                allowedHosts: [new URL(res.finalUrl || targetUrl).hostname],
                departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
                paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
                postingPatterns: DEFAULT_POSTING_PATTERNS,
                defaultProvince: p.province || 'National',
                defaultOrg: p.departmentOrCompany || p.portalName,
                industry: p.industry && !/multi[- ]?sector/i.test(p.industry) ? p.industry : 'General',
                minDelayMs: 400,
                maxJitterMs: 200,
                isCustom: true,
                enabled: true,
              };
              const extracted = extractStructuredPostingFromHtml({
                html: res.body,
                postingUrl: res.finalUrl || targetUrl,
                discoveredFromUrl: p.discoveredFromUrl || targetUrl,
                portal: syntheticPortal,
                tableFallback: p,
              });
              if (!isPoorOrErrorScrapedText(extracted.originalText || '')) {
                sourceEnrichedPostings[idx] = {
                  ...p,
                  ...extracted,
                  id: p.id,
                  postingUrl: p.postingUrl,
                  sourceUrl: res.finalUrl || targetUrl,
                  originalText: extracted.originalText,
                  originalTextSource: 'source_url',
                  sourceScrapedAt: new Date().toISOString(),
                  analysis: undefined,
                  deducedRequirements: undefined,
                  minimumQualification: undefined,
                  deductionSummary: undefined,
                  textHash: undefined,
                  mandatoryQualifications: undefined,
                  preferredSkills: undefined,
                  extractedParameters: undefined,
                  deducedAt: undefined,
                };
              }
            }
          } catch {
            // Keep existing posting fields if source link is temporarily unreachable
          }
        })
      );
    }
  }

  const allowLlm = false;
  const now = new Date().toISOString();
  const hashResolvedByIndex = new Map<
    number,
    {
      textHash: string;
      extractionMethod?: 'local_rules' | 'llm';
      mandatoryQualifications?: string[];
      preferredSkills?: string[];
      educationRequired?: string;
      experienceRequired?: string;
      licenseRequired?: string;
      bundle?: DeducedRequirementsBundle;
    }
  >();
  const fallbackIndices: number[] = [];

  const CONCURRENCY = 5;
  const llmBlockedForBatch = true;

  for (let start = 0; start < sourceEnrichedPostings.length; start += CONCURRENCY) {
    const slice = sourceEnrichedPostings.slice(start, start + CONCURRENCY);
    await Promise.all(
      slice.map(async (posting, offset) => {
        const i = start + offset;
        const sourceTextForDeduction = posting.originalText || posting.description;
        const vacancyText = buildCanonicalVacancyText({
          title: posting.jobTitle,
          originalText: sourceTextForDeduction,
          description: posting.description,
          requiredQualifications: posting.requiredQualifications,
          duties: posting.duties,
          educationRequired: posting.educationRequired,
          experienceRequired: posting.experienceRequired,
          qualificationsUnclear: posting.qualificationsUnclear,
        });

        if (!vacancyText) {
          fallbackIndices.push(i);
          return;
        }

        const { textHash } = computeVacancyTextHash(vacancyText);
        try {
          const hashRes = await extractVacancyRequirementsWithHashCache({
            vacancyText,
            title: posting.jobTitle,
            company: posting.departmentOrCompany,
            isBackground: true,
            skipLlmOnAmbiguous: llmBlockedForBatch,
          });
          hashResolvedByIndex.set(i, {
            textHash: hashRes.textHash,
            extractionMethod: hashRes.extractionMethod,
            mandatoryQualifications: hashRes.mandatoryQualifications,
            preferredSkills: hashRes.preferredSkills,
            educationRequired: hashRes.educationRequired,
            experienceRequired: hashRes.experienceRequired,
            licenseRequired: hashRes.licenseRequired,
            bundle: hashRes.deducedRequirements,
          });
        } catch {
          hashResolvedByIndex.set(i, { textHash });
          fallbackIndices.push(i);
        }
      })
    );
  }

  // Fallback Explore-level LLM/deterministic path only for postings not resolved via hash/clarity gate
  const fallbackMap = new Map<number, DeducedRequirementsBundle>();
  if (fallbackIndices.length > 0) {
    const evalItems = fallbackIndices.map((idx) => {
      const p = sourceEnrichedPostings[idx];
      return {
        id: p.id,
        title: p.jobTitle,
        fullJobTitle: p.jobTitle,
        company: p.departmentOrCompany,
        companyName: p.departmentOrCompany,
        industry: p.industry,
        city: p.location,
        province: p.province,
        originalText: p.originalText,
        description: p.originalText || p.description,
        educationRequired: p.educationRequired,
        experienceRequired: p.experienceRequired,
        requirements: p.requiredQualifications,
        responsibilities: p.duties,
        skills: p.skills,
        deducedRequirements: p.deducedRequirements,
      };
    });

    let syncedItems = await attachExploreLlmDeductionsSync(evalItems);
    const hasGeminiKey = Boolean(
      process.env.GEMINI_API_KEY?.trim() && process.env.GEMINI_API_KEY.trim() !== 'MY_GEMINI_API_KEY'
    );
    if (!llmBlockedForBatch && allowLlm && hasGeminiKey) {
      const missingLlm = syncedItems
        .filter((item) => item.deducedRequirements?.deductionSource !== 'llm')
        .slice(0, 6);
      if (missingLlm.length > 0) {
        await deduceExploreBatchWithLlm(missingLlm, true).catch(() => undefined);
        syncedItems = await attachExploreLlmDeductionsSync(syncedItems);
      }
    }

    fallbackIndices.forEach((origIdx, pos) => {
      const candidateBundle = syncedItems[pos]?.deducedRequirements;
      const hasMultiSector = /\bmulti[- ]?sector\b/i.test(
        String(candidateBundle?.minimumQualification || candidateBundle?.academic?.[0]?.qualification_name || '')
      );
      const bundle =
        candidateBundle && !hasMultiSector
          ? candidateBundle
          : buildDeterministicQualificationDeduction(sourceEnrichedPostings[origIdx]);
      fallbackMap.set(origIdx, bundle);
    });
  }

  // STEP 2: Run once-per-vacancy analysis (JSON schema + deterministic fallback) on originalText + sourceUrl
  const step2Analyses = new Map<number, VacancyAnalysis>();
  for (let start = 0; start < sourceEnrichedPostings.length; start += CONCURRENCY) {
    const slice = sourceEnrichedPostings.slice(start, start + CONCURRENCY);
    await Promise.all(
      slice.map(async (p, offset) => {
        const i = start + offset;
        const rawText =
          p.originalText ||
          `${p.jobTitle}\n${p.departmentOrCompany}\n${p.description}\n${p.requiredQualifications.join('\n')}`;
        const srcUrl = p.sourceUrl || p.postingUrl;
        const expectedHash = computeVacancyAnalysisHash(srcUrl, rawText);
        if (
          p.analysis &&
          p.analysis.textHash === expectedHash &&
          Array.isArray(p.analysis.requirements)
        ) {
          step2Analyses.set(i, p.analysis);
          return;
        }
        try {
          const analysis = await analyzeVacancyOnce({
            originalText: rawText,
            sourceUrl: srcUrl,
            fallbackTitle: p.jobTitle,
            fallbackEmployer: p.departmentOrCompany,
            fallbackLocation: p.location || p.province,
            fallbackClosingDate: p.closingDate || undefined,
          });
          step2Analyses.set(i, analysis);
        } catch {
          // Non-fatal Step 2 fallback handled downstream
        }
      })
    );
  }

  // STEP 2B: Resolve canonical SAQA/NQF qualificationRequirements via indexed top-15 Firebase lookup + hybrid Gemini
  const hybridQualRequirements = new Map<number, VacancyQualificationRequirements>();
  for (let start = 0; start < sourceEnrichedPostings.length; start += CONCURRENCY) {
    const slice = sourceEnrichedPostings.slice(start, start + CONCURRENCY);
    await Promise.all(
      slice.map(async (p, offset) => {
        const i = start + offset;
        if (
          p.qualificationRequirements &&
          Array.isArray(p.qualificationRequirements.matchedQualifications) &&
          p.qualificationRequirements.resolvedAt &&
          p.qualificationRequirements.discrepancyFlagged !== undefined
        ) {
          hybridQualRequirements.set(i, p.qualificationRequirements);
          return;
        }
        try {
          const resolvedQuals = await resolveVacancyQualificationRequirements(
            {
              title: step2Analyses.get(i)?.job_title || p.jobTitle,
              originalText: p.originalText || p.description,
              description: p.description,
              requirements: p.requiredQualifications,
              educationRequired: hashResolvedByIndex.get(i)?.educationRequired || p.educationRequired,
              minimumQualification: p.minimumQualification,
            },
            { allowLlm: !llmBlockedForBatch }
          );
          hybridQualRequirements.set(i, resolvedQuals);
        } catch {
          // Non-fatal fallback
        }
      })
    );
  }

  // Guarantee EVERY scraped vacancy has analysis + deducedRequirements + qualificationRequirements + extractedParameters stored
  return sourceEnrichedPostings.map((posting, idx) => {
    const step2Analysis = step2Analyses.get(idx) || posting.analysis;
    const resolved = hashResolvedByIndex.get(idx);
    const candidateBundle: DeducedRequirementsBundle =
      resolved?.bundle ||
      fallbackMap.get(idx) ||
      buildDeterministicQualificationDeduction(posting);

    const candidateShape = {
      ...posting,
      title: step2Analysis?.job_title || posting.jobTitle,
      company: step2Analysis?.employer || posting.departmentOrCompany,
      city: step2Analysis?.location || posting.location,
      originalText: posting.originalText,
      requirements:
        resolved?.mandatoryQualifications?.length
          ? resolved.mandatoryQualifications
          : posting.requiredQualifications,
      responsibilities: posting.duties,
      educationRequired:
        resolved?.educationRequired && !/^see official|^unclear$/i.test(resolved.educationRequired)
          ? resolved.educationRequired
          : posting.educationRequired,
      skills: Array.from(new Set([...(posting.skills || []), ...(resolved?.preferredSkills || [])])),
      deducedRequirements: candidateBundle,
    };

    let finalBundle: DeducedRequirementsBundle = candidateBundle;
    let resolvedMinQual =
      candidateBundle.minimumQualification ||
      candidateBundle.academic?.[0]?.concise_label ||
      candidateBundle.academic?.[0]?.qualification_name ||
      '';
    let builtFallbackSkills: string[] = [];

    if (!hasStoredCompleteDeduction(candidateShape)) {
      const built = buildDeterministicDeducedBundleForVacancy(candidateShape);
      finalBundle = built.deducedRequirements;
      resolvedMinQual = built.minimumQualification;
      builtFallbackSkills = built.skills;
    } else if (!finalBundle.minimumQualification && resolvedMinQual) {
      finalBundle = { ...finalBundle, minimumQualification: resolvedMinQual };
    }

    const rawStatedQual = step2Analysis?.requirements?.find(
      (r) => r.source === 'stated' && r.type === 'qualification'
    )?.text;
    const conciseStatedQual =
      rawStatedQual &&
      rawStatedQual.length <= 90 &&
      !/[.!?]\s+\S/.test(rawStatedQual) &&
      !STALE_GENERIC_MIN_QUAL_RE.test(rawStatedQual) &&
      step2Analysis?.modelUsed !== 'deterministic_fallback'
        ? rawStatedQual
        : undefined;

    const resolvedQualReqs = hybridQualRequirements.get(idx) || posting.qualificationRequirements;
    const isDiscrepancyFlagged = false;
    const inferredPrimaryQual = '';

    const baseMergedEducation =
      conciseStatedQual ||
      (resolvedMinQual && !STALE_GENERIC_MIN_QUAL_RE.test(resolvedMinQual)
        ? resolvedMinQual
        : resolved?.educationRequired && !/^see official|^unclear$/i.test(resolved.educationRequired)
        ? resolved.educationRequired
        : posting.educationRequired && !/^see official|^unclear$/i.test(posting.educationRequired)
        ? posting.educationRequired
        : finalBundle.academic?.[0]?.qualification_name || posting.educationRequired);

    const mergedEducation = baseMergedEducation;

    const rawStep2Exp = step2Analysis?.requirements?.find((r) => r.type === 'experience')?.text;
    const conciseStep2Exp =
      rawStep2Exp &&
      rawStep2Exp.length <= 65 &&
      step2Analysis?.modelUsed !== 'deterministic_fallback'
        ? rawStep2Exp
        : undefined;

    const mergedExperience =
      conciseStep2Exp ||
      (resolved?.experienceRequired &&
      !/^see official|^unclear$|^experience criteria in requirements$/i.test(resolved.experienceRequired)
        ? resolved.experienceRequired
        : posting.experienceRequired &&
          !/^see official|^unclear$|^experience criteria in requirements$/i.test(posting.experienceRequired)
        ? posting.experienceRequired
        : finalBundle.experienceLevel || posting.experienceRequired);

    const analysisSkills = (step2Analysis?.requirements || [])
      .filter((r) => r.type === 'skill')
      .map((r) => r.text);

    const finalTitle = cleanSpanaTitleSpacing(step2Analysis?.job_title || posting.jobTitle);
    const finalEmployer = step2Analysis?.employer || posting.departmentOrCompany;
    const finalLocation = step2Analysis?.location || posting.location;
    const finalClosing = step2Analysis?.closing_date || posting.closingDate;
    const finalEmployerLower = String(finalEmployer || '').trim().toLowerCase();

    const sanitizedExistingSkills = (Array.isArray(posting.skills) ? posting.skills : []).filter(
      (s) =>
        typeof s === 'string' &&
        s.trim().length <= 60 &&
        !/[.!?]\s+\S/.test(s) &&
        !PORTAL_NON_SKILL_TAG_RE.test(s.trim()) &&
        (!finalEmployerLower || s.trim().toLowerCase() !== finalEmployerLower) &&
        !(
          /^digital marketing$/i.test(s.trim()) &&
          /\bsocial\s+media\s+check/i.test(posting.originalText || posting.description || '') &&
          !/\b(digital\s+marketing|seo|google\s+ads|content\s+marketing|copywriting)\b/i.test(
            posting.originalText || posting.description || ''
          )
        )
    );
    const mergedSkills = Array.from(
      new Set([
        ...analysisSkills,
        ...sanitizedExistingSkills,
        ...(resolved?.preferredSkills || []),
        ...(Array.isArray(finalBundle.skillsRequired) ? finalBundle.skillsRequired : []),
        ...builtFallbackSkills,
      ])
    )
      .filter(
        (s) =>
          typeof s === 'string' &&
          s.trim().length >= 2 &&
          s.trim().length <= 60 &&
          !/[.!?]\s+\S/.test(s) &&
          !PORTAL_NON_SKILL_TAG_RE.test(s.trim()) &&
          (!finalEmployerLower || s.trim().toLowerCase() !== finalEmployerLower) &&
          !(
            /^digital marketing$/i.test(s.trim()) &&
            /\bsocial\s+media\s+check/i.test(posting.originalText || posting.description || '') &&
            !/\b(digital\s+marketing|seo|google\s+ads|content\s+marketing|copywriting)\b/i.test(
              posting.originalText || posting.description || ''
            )
          )
      )
      .slice(0, 12);

    const enrichedPosting: ScrapedPortalPosting = {
      ...posting,
      jobTitle: finalTitle,
      departmentOrCompany: finalEmployer,
      location: finalLocation,
      closingDate: finalClosing,
      sourceUrl: posting.sourceUrl || posting.postingUrl,
      originalText: posting.originalText || posting.description,
      originalTextSource: posting.originalTextSource,
      sourceScrapedAt: posting.sourceScrapedAt,
      analysis: step2Analysis,
      textHash: step2Analysis?.textHash || resolved?.textHash || posting.textHash,
      extractionMethod: 'local_rules',
      mandatoryQualifications:
        step2Analysis?.requirements?.filter((r) => r.source === 'stated' && r.priority === 'must_have').map((r) => r.text) ||
        resolved?.mandatoryQualifications ||
        posting.mandatoryQualifications,
      preferredSkills: mergedSkills.slice(0, 8),
      minimumQualification: mergedEducation,
      educationRequired: mergedEducation,
      experienceRequired: mergedExperience,
      licenseRequired:
        step2Analysis?.requirements?.find((r) => r.type === 'licence')?.text ||
        resolved?.licenseRequired ||
        posting.licenseRequired,
      skills: mergedSkills,
      qualificationsUnclear: posting.qualificationsUnclear,
      deducedRequirements: finalBundle,
      qualificationRequirements: resolvedQualReqs,
      deductionSummary: buildDeductionSummaryLine(posting, finalBundle),
      deducedAt: posting.deducedAt || now,
    };

    const tempVacancyShape = {
      id: enrichedPosting.id,
      title: enrichedPosting.jobTitle,
      company: enrichedPosting.departmentOrCompany,
      city: enrichedPosting.location,
      province: enrichedPosting.province,
      industry: enrichedPosting.industry,
      minimumQualification: enrichedPosting.minimumQualification,
      educationRequired: enrichedPosting.educationRequired,
      experienceRequired: enrichedPosting.experienceRequired,
      licenseRequired: enrichedPosting.licenseRequired,
      skills: enrichedPosting.skills,
      description: enrichedPosting.description,
      requirements:
        enrichedPosting.mandatoryQualifications?.length
          ? enrichedPosting.mandatoryQualifications
          : enrichedPosting.requiredQualifications,
      responsibilities: enrichedPosting.duties,
      qualificationsUnclear: enrichedPosting.qualificationsUnclear,
      deducedRequirements: finalBundle,
      qualificationRequirements: enrichedPosting.qualificationRequirements,
      actualFunctionalRole: finalBundle.actualFunctionalRole,
    };

    enrichedPosting.extractedParameters = extractVacancyMatchParametersDeterministic(tempVacancyShape);
    return enrichedPosting;
  });
}

// ---------------------------------------------------------------------------
// Cache, Persistent Store & Admin Custom Scrape Target Management
// ---------------------------------------------------------------------------

let memorySnapshot: { timestamp: number; data: MultiPortalScrapeSnapshot } | null = null;
let storeHydrated = false;

function readSnapshotFromDisk(): { timestamp: number; data: MultiPortalScrapeSnapshot } | null {
  try {
    if (fs.existsSync(SNAPSHOT_FILE)) {
      const raw = JSON.parse(fs.readFileSync(SNAPSHOT_FILE, 'utf-8'));
      if (raw?.data?.fetchedAt && Array.isArray(raw?.data?.postings) && raw.data.postings.length > 0) {
        const ts = Date.parse(raw.data.fetchedAt);
        return {
          timestamp: Number.isFinite(ts) ? ts : Date.now(),
          data: raw.data as MultiPortalScrapeSnapshot,
        };
      }
    }
    const fileState = readIndependentVacanciesFile();
    if (fileState.vacancies.length > 0 && !fileState.vacanciesClearedAt) {
      const ts = Date.parse(fileState.updatedAt);
      return {
        timestamp: Number.isFinite(ts) ? ts : Date.now(),
        data: {
          fetchedAt: fileState.updatedAt || new Date().toISOString(),
          postings: fileState.vacancies,
          summaries: [],
          deducedCount: fileState.vacancies.filter((p) => Boolean(p.deducedRequirements)).length,
        },
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writeSnapshotToDisk(snapshot: MultiPortalScrapeSnapshot): void {
  try {
    fs.mkdirSync(path.dirname(SNAPSHOT_FILE), { recursive: true });
    fs.writeFileSync(SNAPSHOT_FILE, JSON.stringify({ data: snapshot }, null, 2), 'utf-8');
  } catch {
    // Non-blocking cache persistence
  }
}

function buildTargetFromCustomDoc(doc: CustomScraperTargetDoc): SaPortalTarget {
  return {
    portalId: doc.portalId,
    name: doc.name,
    sector: doc.sector,
    baseUrl: doc.baseUrl,
    entryUrls: Array.isArray(doc.entryUrls) && doc.entryUrls.length > 0 ? doc.entryUrls : [doc.baseUrl],
    allowedHosts:
      Array.isArray(doc.allowedHosts) && doc.allowedHosts.length > 0
        ? doc.allowedHosts
        : [new URL(doc.baseUrl).hostname],
    departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
    paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
    postingPatterns: DEFAULT_POSTING_PATTERNS,
    defaultProvince: doc.defaultProvince || 'National',
    defaultOrg: doc.defaultOrg || doc.name,
    industry: doc.industry && !/multi[- ]?sector/i.test(doc.industry) ? doc.industry : 'General',
    minDelayMs: 600,
    maxJitterMs: 250,
    isCustom: true,
    enabled: doc.enabled !== false,
    addedBy: doc.addedBy,
    createdAt: doc.createdAt,
  };
}

export async function listCustomScraperTargets(): Promise<CustomScraperTargetDoc[]> {
  try {
    const localDocs = await listDocs<CustomScraperTargetDoc>('scraper_targets');
    const fileDocs = readIndependentTargetsFile();
    const byId = new Map<string, CustomScraperTargetDoc>();
    for (const d of fileDocs) {
      if (d?.portalId) byId.set(d.portalId, d);
    }
    for (const d of localDocs) {
      if (!d?.portalId) continue;
      const existing = byId.get(d.portalId);
      const dUpdated = d.updatedAt ? Date.parse(d.updatedAt) : 0;
      const eUpdated = existing?.updatedAt ? Date.parse(existing.updatedAt) : 0;
      if (!existing || dUpdated >= eUpdated) {
        byId.set(d.portalId, d);
      }
    }
    const merged = Array.from(byId.values());
    if (merged.length > 0 && localDocs.length === 0) {
      void batchUpsertDocs(
        'scraper_targets',
        merged.map((t) => ({ id: t.portalId, data: t })),
        200
      ).catch(() => undefined);
    }
    return merged.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  } catch {
    return readIndependentTargetsFile();
  }
}

export async function listAllScraperTargets(): Promise<
  Array<{
    portalId: string;
    name: string;
    sector: PortalSector;
    baseUrl: string;
    entryUrls: string[];
    defaultProvince: string;
    industry: string;
    isCustom: boolean;
    enabled: boolean;
    addedBy?: string;
    createdAt?: string;
    lastSummary?: PortalCrawlSummary;
  }>
> {
  // Manual-admin-links-only mode: return ONLY admin-configured links stored in scraper_targets
  const customDocs = await listCustomScraperTargets();
  const snap = getCachedPortalScraperSnapshot();
  const summaryMap = new Map((snap.summaries || []).map((s) => [s.portalId, s]));

  const result: any[] = [];
  for (const d of customDocs) {
    if (d.deleted || d.enabled === false) continue;
    result.push({
      portalId: d.portalId,
      name: d.name,
      sector: d.sector,
      baseUrl: d.baseUrl,
      entryUrls: d.entryUrls || [d.baseUrl],
      defaultProvince: d.defaultProvince || 'National',
      industry: d.industry && !/multi[- ]?sector/i.test(d.industry) ? d.industry : 'General',
      isCustom: true,
      enabled: true,
      addedBy: d.addedBy,
      createdAt: d.createdAt,
      lastSummary: summaryMap.get(d.portalId),
    });
  }

  return result;
}

export async function addCustomScraperTarget(input: {
  url: string;
  name?: string;
  sector?: PortalSector;
  defaultProvince?: string;
  industry?: string;
  addedBy?: string;
  allowPrivateForTest?: boolean;
}): Promise<CustomScraperTargetDoc> {
  const rawUrl = String(input.url || '').trim();
  if (!rawUrl) {
    throw new Error('A valid public https:// or http:// site or vacancy link is required.');
  }

  const safe = await isSafePublicHttpUrl(rawUrl, Boolean(input.allowPrivateForTest));
  if (!safe) {
    throw new Error('URL must be a valid public internet http/https link.');
  }

  const canonical = canonicalizePortalUrl(rawUrl, rawUrl);
  if (!canonical) {
    throw new Error('Unable to parse URL cleanly.');
  }

  const parsed = new URL(canonical);
  const host = parsed.hostname.toLowerCase();
  const bareHost = host.replace(/^www\./, '');
  const allowedHosts = Array.from(new Set([host, bareHost, `www.${bareHost}`]));
  const urlHash = createHash('sha256').update(canonical.toLowerCase()).digest('hex').slice(0, 12);
  const targetId = `custom-${urlHash}`;
  const cleanName =
    String(input.name || '').trim() ||
    bareHost
      .split('.')[0]
      .replace(/[-_]/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase()) + ' Careers';

  const sector: PortalSector =
    input.sector === 'public_sector' || input.sector === 'institution' || input.sector === 'company'
      ? input.sector
      : /\.gov\.za$/i.test(host)
      ? 'public_sector'
      : /\.ac\.za$|seta/i.test(host)
      ? 'institution'
      : 'company';

  const now = new Date().toISOString();
  const doc: CustomScraperTargetDoc = {
    targetId,
    portalId: targetId,
    name: cleanName.slice(0, 160),
    sector,
    baseUrl: parsed.origin,
    entryUrls: [canonical],
    allowedHosts,
    defaultProvince: String(input.defaultProvince || 'National').trim() || 'National',
    defaultOrg: cleanName.slice(0, 160),
    industry: String(input.industry || 'General').trim() || 'General',
    enabled: true,
    addedBy: String(input.addedBy || 'admin').slice(0, 128),
    createdAt: now,
    updatedAt: now,
  };

  setVacancyFeedCleared(false);
  await setDocRecord('scraper_targets', targetId, doc);
  const allTargets = await listCustomScraperTargets();
  writeIndependentTargetsFile(allTargets);
  return doc;
}

export async function updateScraperTarget(portalId: string, input: {
  name?: string;
  url?: string;
  entryUrls?: string[];
  sector?: PortalSector;
  defaultProvince?: string;
  industry?: string;
  enabled?: boolean;
}): Promise<CustomScraperTargetDoc> {
  const cleanId = String(portalId || '').trim();
  if (!cleanId) throw new Error('Portal ID is required.');

  const builtin = SA_PORTAL_TARGETS.find((t) => t.portalId === cleanId);
  const existingDocs = await listCustomScraperTargets();
  const existing = existingDocs.find((d) => d.portalId === cleanId);

  let baseUrl = existing?.baseUrl || builtin?.baseUrl || '';
  let entryUrls = existing?.entryUrls || builtin?.entryUrls || [baseUrl];
  let allowedHosts = existing?.allowedHosts || builtin?.allowedHosts || [];

  if (input.url) {
    const rawUrl = String(input.url).trim();
    const safe = await isSafePublicHttpUrl(rawUrl, true);
    if (!safe) throw new Error('URL must be a valid public internet http/https link.');
    const canonical = canonicalizePortalUrl(rawUrl, rawUrl) || rawUrl;
    const parsed = new URL(canonical);
    baseUrl = parsed.origin;
    entryUrls = Array.isArray(input.entryUrls) && input.entryUrls.length > 0
      ? input.entryUrls
      : [canonical];
    const host = parsed.hostname.toLowerCase();
    const bareHost = host.replace(/^www\./, '');
    allowedHosts = Array.from(new Set([host, bareHost, `www.${bareHost}`]));
  } else if (Array.isArray(input.entryUrls) && input.entryUrls.length > 0) {
    entryUrls = input.entryUrls.map((u) => String(u).trim()).filter(Boolean);
  }

  const name = String(input.name || existing?.name || builtin?.name || '').trim();
  const sector = input.sector || existing?.sector || builtin?.sector || 'company';
  const defaultProvince = String(input.defaultProvince || existing?.defaultProvince || builtin?.defaultProvince || 'National').trim();
  const industry = String(input.industry || existing?.industry || builtin?.industry || 'General').trim();
  const now = new Date().toISOString();

  const doc: CustomScraperTargetDoc = {
    targetId: cleanId,
    portalId: cleanId,
    name: name || (builtin ? builtin.name : cleanId),
    sector,
    baseUrl,
    entryUrls,
    allowedHosts,
    defaultProvince,
    defaultOrg: existing?.defaultOrg || name || builtin?.defaultOrg,
    industry,
    enabled: input.enabled !== false,
    deleted: false,
    isBuiltinOverride: Boolean(builtin),
    updatedAt: now,
    createdAt: existing?.createdAt || now,
    addedBy: existing?.addedBy || 'admin',
  };

  setVacancyFeedCleared(false);
  await setDocRecord('scraper_targets', cleanId, doc);
  const allTargets = await listCustomScraperTargets();
  writeIndependentTargetsFile(allTargets);
  return doc;
}

export async function removeScraperTarget(portalId: string): Promise<boolean> {
  const cleanId = String(portalId || '').trim();
  if (!cleanId) return false;
  const builtin = SA_PORTAL_TARGETS.find((t) => t.portalId === cleanId);
  if (builtin) {
    const now = new Date().toISOString();
    const doc: CustomScraperTargetDoc = {
      targetId: cleanId,
      portalId: cleanId,
      name: builtin.name,
      sector: builtin.sector,
      baseUrl: builtin.baseUrl,
      entryUrls: builtin.entryUrls,
      defaultProvince: builtin.defaultProvince,
      industry: builtin.industry,
      enabled: false,
      deleted: true,
      isBuiltinOverride: true,
      updatedAt: now,
    };
    await setDocRecord('scraper_targets', cleanId, doc);
    const allTargets = await listCustomScraperTargets();
    writeIndependentTargetsFile(allTargets);
    return true;
  }
  const deletedLocal = await deleteDocRecord('scraper_targets', cleanId);
  const remainingFile = readIndependentTargetsFile().filter((t) => t.portalId !== cleanId);
  writeIndependentTargetsFile(remainingFile);
  return deletedLocal || remainingFile.length >= 0;
}

function sanitizeScrapedPostingDeduction(p: ScrapedPortalPosting): {
  posting: ScrapedPortalPosting;
  healed: boolean;
} {
  const hasValidDeduction = hasStoredCompleteDeduction(p);
  const expIsGeneric =
    /^Experience criteria in requirements$/i.test(String(p.experienceRequired || '').trim()) &&
    /\d+\+?(?:\s*[-–]\s*|\s+)years?(?:\s+of)?(?:\s+[a-z-]+){0,3}\s+experience/i.test(
      String(p.originalText || p.description || '')
    );
  const rawSkills = Array.isArray(p.skills) ? p.skills : [];
  const bundleSkills = Array.isArray(p.deducedRequirements?.skillsRequired)
    ? p.deducedRequirements.skillsRequired
    : [];
  const srcCorpus = String(p.originalText || p.description || '');
  const hasBogusSkill = [...rawSkills, ...bundleSkills].some((s) => {
    const clean = String(s || '').trim();
    return (
      clean.length > 60 ||
      /[.!?]\s+\S/.test(clean) ||
      (/^digital marketing$/i.test(clean) &&
        /\bsocial\s+media\s+check/i.test(srcCorpus) &&
        !/\b(digital\s+marketing|seo|google\s+ads|content\s+marketing|copywriting)\b/i.test(srcCorpus))
    );
  });

  const isLegacyLlmOrDeduced =
    p.extractionMethod === 'llm' ||
    p.deducedRequirements?.deductionSource === 'llm' ||
    !String(p.deducedRequirements?.weighingRationale || '').includes('without inference');

  if (
    hasValidDeduction &&
    p.extractedParameters &&
    !expIsGeneric &&
    !hasBogusSkill &&
    !isLegacyLlmOrDeduced
  ) {
    return { posting: p, healed: false };
  }

  const rawEvidence = `${p.jobTitle} ${p.industry} ${srcCorpus} ${(p.requiredQualifications || []).join(' ')}`;
  const isStaleFalseIt =
    /information technology\s*\/\s*computer science/i.test(
      `${p.minimumQualification || ''} ${p.educationRequired || ''} ${p.deducedRequirements?.minimumQualification || ''}`
    ) &&
    !hasExplicitSoftwareItSignal(rawEvidence);

  const shouldResetDeduction = isLegacyLlmOrDeduced || isStaleFalseIt || !hasValidDeduction || expIsGeneric || hasBogusSkill;
  const freshExtracted =
    srcCorpus.trim().length >= 80
      ? extractStructuredVacancyDetails({
          title: p.jobTitle,
          descriptionHtmlOrText: srcCorpus,
          requirementsHtmlOrText: Array.isArray(p.requiredQualifications) ? p.requiredQualifications.join('\n') : '',
        })
      : null;

  const cleanedExistingSkills = rawSkills.filter((s) => {
    const clean = String(s || '').trim();
    if (!clean || clean.length > 60 || /[.!?]\s+\S/.test(clean)) return false;
    if (
      /^digital marketing$/i.test(clean) &&
      /\bsocial\s+media\s+check/i.test(srcCorpus) &&
      !/\b(digital\s+marketing|seo|google\s+ads|content\s+marketing|copywriting)\b/i.test(srcCorpus)
    ) {
      return false;
    }
    return true;
  });

  const sanitizedPosting: ScrapedPortalPosting = shouldResetDeduction
    ? {
        ...p,
        minimumQualification: undefined,
        educationRequired: isStaleFalseIt
          ? ''
          : freshExtracted?.educationRequired && !STALE_GENERIC_MIN_QUAL_RE.test(freshExtracted.educationRequired)
          ? freshExtracted.educationRequired
          : p.educationRequired,
        experienceRequired:
          freshExtracted?.experienceRequired &&
          !/^experience criteria in requirements$/i.test(freshExtracted.experienceRequired)
            ? freshExtracted.experienceRequired
            : p.experienceRequired,
        skills: Array.from(new Set([...(freshExtracted?.skills || []), ...cleanedExistingSkills])).slice(0, 10),
        deducedRequirements: undefined,
        deductionSummary: undefined,
        extractedParameters: undefined,
      }
    : p;

  const built = buildDeterministicDeducedBundleForVacancy({
    ...sanitizedPosting,
    title: sanitizedPosting.jobTitle,
    company: sanitizedPosting.departmentOrCompany,
    city: sanitizedPosting.location,
    requirements:
      freshExtracted?.requirements && freshExtracted.requirements.length > 0 && p.originalTextSource === 'source_url'
        ? freshExtracted.requirements
        : sanitizedPosting.requiredQualifications,
    responsibilities: sanitizedPosting.duties,
  });

  const bundle = built.deducedRequirements;
  const minQual =
    built.minimumQualification ||
    bundle.minimumQualification ||
    bundle.academic?.[0]?.concise_label ||
    bundle.academic?.[0]?.qualification_name ||
    sanitizedPosting.educationRequired;

  const filteredSkillsList = Array.from(
    new Set([
      ...(freshExtracted?.skills || []),
      ...built.skills,
      ...(bundle.skillsRequired || []),
      ...cleanedExistingSkills,
    ])
  )
    .filter((s) => typeof s === 'string' && s.trim().length >= 2 && s.trim().length <= 60 && !/[.!?]\s+\S/.test(s) && !PORTAL_NON_SKILL_TAG_RE.test(s.trim()))
    .slice(0, 10);

  const crossRefRequiredQuals = excludeCompetenciesAndAptitudesFromRequirements(
    Array.isArray(sanitizedPosting.requiredQualifications) ? sanitizedPosting.requiredQualifications : [],
    [
      ...filteredSkillsList,
      ...(bundle.domainCompetencies || []),
      ...(bundle.skillsRequired || []),
      ...(bundle.structuredSections?.roleSpecificCompetencies?.items || []),
      ...(sanitizedPosting.extractedParameters?.skillsRequired?.hardAndTechnical || []),
      ...(sanitizedPosting.extractedParameters?.skillsRequired?.toolsAndSoftware || []),
      ...(sanitizedPosting.extractedParameters?.skillsRequired?.regulatoryKnowledge || []),
    ],
    [
      ...(bundle.aptitudes || []),
      ...(bundle.structuredSections?.cultureAddAndValues?.items || []),
      ...(sanitizedPosting.extractedParameters?.skillsRequired?.softAndBehavioral || []),
    ],
    [
      ...filteredSkillsList,
      ...((sanitizedPosting as Record<string, any>).requiredSkills || []),
      ...(sanitizedPosting.preferredSkills || []),
      ...((sanitizedPosting as Record<string, any>).niceToHaveSkills || []),
    ]
  );

  const enriched: ScrapedPortalPosting = {
    ...sanitizedPosting,
    requiredQualifications: crossRefRequiredQuals,
    minimumQualification: minQual,
    educationRequired:
      !isStaleFalseIt &&
      sanitizedPosting.educationRequired &&
      !STALE_GENERIC_MIN_QUAL_RE.test(sanitizedPosting.educationRequired)
        ? sanitizedPosting.educationRequired
        : minQual,
    experienceRequired:
      sanitizedPosting.experienceRequired &&
      !/^experience criteria in requirements$/i.test(sanitizedPosting.experienceRequired)
        ? sanitizedPosting.experienceRequired
        : bundle.experienceLevel || sanitizedPosting.experienceRequired,
    skills: filteredSkillsList,
    deducedRequirements: bundle,
    deductionSummary: buildDeductionSummaryLine(sanitizedPosting, bundle),
    deducedAt: new Date().toISOString(),
  };
  enriched.extractedParameters = extractVacancyMatchParametersDeterministic({
    ...enriched,
    title: enriched.jobTitle,
    company: enriched.departmentOrCompany,
    city: enriched.location,
    requirements: enriched.requiredQualifications,
    responsibilities: enriched.duties,
  });

  return {
    posting: enriched,
    healed: shouldResetDeduction,
  };
}

export async function purgeClosedVacanciesFromFirestore(): Promise<{
  deletedScrapedIds: string[];
  deletedVacancyIds: string[];
  deletedJobIds: string[];
}> {
  const deletedScrapedIds: string[] = [];
  const deletedVacancyIds: string[] = [];
  const deletedJobIds: string[] = [];
  const todayIso = getTodaySastIsoDate();

  try {
    // Only employer-posted internal jobs auto-close; scraped vacancies remain persisted until removed.
    const jobDocs = await listDocs<Record<string, any>>('jobs').catch(() => []);
    const deleteTasks: Promise<unknown>[] = [];
    for (const j of jobDocs) {
      const jid = String(j?.jobId || j?.id || '').trim();
      if (jid && isVacancyClosedOrExpired(j, todayIso)) {
        deletedJobIds.push(jid);
        deleteTasks.push(deleteDocRecord('jobs', jid).catch(() => undefined));
      }
    }
    if (deleteTasks.length > 0) {
      await Promise.allSettled(deleteTasks);
    }
  } catch {
    // Non-blocking purge
  }

  return { deletedScrapedIds, deletedVacancyIds, deletedJobIds };
}

export async function hydrateScrapedVacanciesStore(): Promise<ScrapedPortalPosting[]> {
  if (isVacancyFeedCleared()) {
    storeHydrated = true;
    memorySnapshot = {
      timestamp: Date.now(),
      data: {
        fetchedAt: new Date(0).toISOString(),
        postings: [],
        summaries: [],
        deducedCount: 0,
      },
    };
    return [];
  }
  if (storeHydrated && memorySnapshot) {
    const validOnly = memorySnapshot.data.postings.filter(
      (p) => p && !isInvalidNavigationPage(p)
    );
    if (validOnly.length !== memorySnapshot.data.postings.length) {
      memorySnapshot.data.postings = validOnly;
      memorySnapshot.data.deducedCount = validOnly.filter((p) => Boolean(p.deducedRequirements)).length;
      writeSnapshotToDisk(memorySnapshot.data);
      writeIndependentVacanciesFile(validOnly);
    }
    return validOnly;
  }
  storeHydrated = true;
  try {
    const fileState = readIndependentVacanciesFile();
    const stored = await listDocs<ScrapedPortalPosting>('scraped_vacancies');
    const disk = readSnapshotFromDisk();

    // Order prioritizes independent file first (preserving manual edits across restarts/updates),
    // followed by stored .data docs and snapshot cache.
    let combined = [
      ...fileState.vacancies,
      ...stored,
      ...(disk?.data.postings || []),
    ].filter((p) => p && !isInvalidNavigationPage(p));

    if (stored.length === 0 && fileState.vacancies.length === 0) {
      const remoteDocs = await fetchPublicFirestoreCollectionDocs<ScrapedPortalPosting>('scraped_vacancies', 2500).catch(
        () => []
      );
      if (remoteDocs.length > 0) {
        const validRemote = remoteDocs.filter(
          (p) => p && !isInvalidNavigationPage(p)
        );
        if (validRemote.length > 0) {
          combined = [...combined, ...validRemote];
        }
      }
    }
    if (combined.length > 0) {
      const seenUrl = new Set<string>();
      const seenId = new Set<string>();
      const unique: ScrapedPortalPosting[] = [];
      for (const p of combined) {
        if (!p?.id || !(p?.postingUrl || p?.sourceUrl) || isInvalidNavigationPage(p)) continue;
        const norm = normalizeCanonicalVacancyUrl(p.postingUrl || p.sourceUrl || '') || String(p.postingUrl || p.sourceUrl || '').toLowerCase();
        if (seenId.has(p.id) || (norm && seenUrl.has(norm))) continue;
        seenId.add(p.id);
        if (norm) seenUrl.add(norm);
        unique.push(p);
      }
      const healedPostings: ScrapedPortalPosting[] = [];
      const ensured = unique.map((p) => {
        const res = sanitizeScrapedPostingDeduction(p);
        if (res.healed) {
          healedPostings.push(res.posting);
        }
        return res.posting;
      });

      // Backfill ephemeral .data/ats-firestore store after app update when it lacks entries from data/vacancies.json
      const storedIds = new Set(stored.map((s) => s.id));
      const missingForLocalStore = ensured.filter((p) => !storedIds.has(p.id));
      const toPersistLocally = [...missingForLocalStore, ...healedPostings];
      if (toPersistLocally.length > 0) {
        void batchUpsertDocs(
          'scraped_vacancies',
          toPersistLocally.map((hp) => ({ id: hp.id, data: hp })),
          500
        ).catch(() => undefined);
      }

      if (ensured.length !== fileState.vacancies.length || healedPostings.length > 0 || fileState.vacancies.length === 0) {
        writeIndependentVacanciesFile(ensured);
      }

      const fetchedAt =
        disk?.data.fetchedAt ||
        fileState.updatedAt ||
        ensured[0]?.scrapedAt ||
        new Date().toISOString();
      memorySnapshot = {
        timestamp: Date.now(),
        data: {
          fetchedAt,
          postings: ensured,
          summaries: disk?.data.summaries || [],
          deducedCount: ensured.length,
        },
      };
      writeSnapshotToDisk(memorySnapshot.data);
      const needsSourceRescrape = ensured.some(
        (p) =>
          (p.sourceUrl || p.postingUrl) &&
          /^https?:\/\//i.test(String(p.sourceUrl || p.postingUrl)) &&
          (p.originalTextSource !== 'source_url' || (p.originalText || '').trim().length < 180)
      );
      if (needsSourceRescrape && !sourceRescrapeTriggeredOnBoot) {
        sourceRescrapeTriggeredOnBoot = true;
        setTimeout(() => {
          void rescrapeAllVacancySourceLinks({ force: false, useLlmAnalysis: true }).catch(() => undefined);
        }, 1500);
      }
      return ensured;
    }
  } catch {
    // Non-fatal hydration fallback
  }
  return [];
}

export async function pullIndependentVacanciesFile(customPath?: string): Promise<{
  filePath: string;
  updatedAt: string;
  vacancies: ScrapedPortalPosting[];
}> {
  const targetPath = customPath || getIndependentVacanciesFilePath();
  const fileState = readIndependentVacanciesFile(targetPath);

  if (fileState.vacanciesClearedAt && fileState.vacancies.length === 0) {
    setVacancyFeedCleared(true);
    storeHydrated = true;
    memorySnapshot = {
      timestamp: Date.now(),
      data: {
        fetchedAt: new Date(0).toISOString(),
        postings: [],
        summaries: [],
        deducedCount: 0,
      },
    };
    writeSnapshotToDisk(memorySnapshot.data);
    return {
      filePath: path.relative(process.cwd(), targetPath) || 'data/vacancies.json',
      updatedAt: fileState.updatedAt,
      vacancies: [],
    };
  }

  setVacancyFeedCleared(false);
  const seenIds = new Set<string>();
  const seenUrls = new Set<string>();
  const pulled: ScrapedPortalPosting[] = [];
  for (const raw of fileState.vacancies) {
    if (!raw?.id || !(raw?.postingUrl || raw?.sourceUrl) || isInvalidNavigationPage(raw)) continue;
    const norm = normalizeCanonicalVacancyUrl(raw.postingUrl || raw.sourceUrl || '') || String(raw.postingUrl || raw.sourceUrl || '').toLowerCase();
    if (seenIds.has(raw.id) || (norm && seenUrls.has(norm))) continue;
    seenIds.add(raw.id);
    if (norm) seenUrls.add(norm);
    pulled.push(sanitizeScrapedPostingDeduction(raw).posting);
  }

  // Sync local .data store to match the pulled file cleanly
  await clearCollection('scraped_vacancies').catch(() => 0);
  if (pulled.length > 0) {
    await batchUpsertDocs(
      'scraped_vacancies',
      pulled.map((p) => ({ id: p.id, data: p })),
      500
    ).catch(() => undefined);
  }

  const fetchedAt = fileState.updatedAt || pulled[0]?.scrapedAt || new Date().toISOString();
  storeHydrated = true;
  memorySnapshot = {
    timestamp: Date.now(),
    data: {
      fetchedAt,
      postings: pulled,
      summaries: memorySnapshot?.data?.summaries || [],
      deducedCount: pulled.filter((p) => Boolean(p.deducedRequirements)).length,
    },
  };
  writeSnapshotToDisk(memorySnapshot.data);

  return {
    filePath: path.relative(process.cwd(), targetPath) || 'data/vacancies.json',
    updatedAt: fetchedAt,
    vacancies: pulled,
  };
}

let sourceRescrapeTriggeredOnBoot = false;
let sourceRescrapeCacheInvalidator: (() => void) | null = null;
const inflightSingleSourceRescrapes = new Map<string, Promise<ScrapedPortalPosting | null>>();
let activeBatchSourceRescrape: Promise<{
  total: number;
  updatedCount: number;
  unchangedCount: number;
  failedCount: number;
  results: Array<{ id: string; sourceUrl: string; status: 'updated' | 'unchanged' | 'failed'; reason?: string }>;
}> | null = null;

export function registerSourceRescrapeCacheInvalidator(fn: () => void): void {
  sourceRescrapeCacheInvalidator = fn;
}

function isPoorOrErrorScrapedText(text: string): boolean {
  const clean = String(text || '').trim();
  if (clean.length < 40) return true;
  if (/^(?:404|not found|access denied|forbidden|page not found|just a moment|checking your browser)/i.test(clean)) {
    return true;
  }
  return false;
}

async function scrapeSingleVacancyFromSourceLink(
  posting: ScrapedPortalPosting,
  limiter: PoliteDomainRateLimiter,
  opts?: { useLlmAnalysis?: boolean }
): Promise<{
  posting: ScrapedPortalPosting;
  status: 'updated' | 'unchanged' | 'failed';
  reason?: string;
}> {
  const targetUrl = String(posting.sourceUrl || posting.postingUrl || '').trim();
  if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
    return { posting, status: 'failed', reason: 'Missing valid http/https source link' };
  }

  try {
    const res = await limiter.fetchPolite(targetUrl, 700, 300);
    let updatedBase: ScrapedPortalPosting | null = null;

    if (/\.pdf(?:[?#].*)?$/i.test(res.finalUrl || targetUrl) || res.contentType.includes('application/pdf')) {
      const pdfText = res.rawBuffer ? extractTextFromPdfBuffer(res.rawBuffer) : '';
      if (isPoorOrErrorScrapedText(pdfText)) {
        return { posting, status: 'failed', reason: 'PDF source link yielded insufficient readable text' };
      }
      const pdfExt = extractStructuredVacancyDetails({
        title: posting.jobTitle,
        descriptionHtmlOrText: pdfText,
        requirementsHtmlOrText: '',
        extraTags: [],
      });
      updatedBase = {
        ...posting,
        sourceUrl: res.finalUrl || targetUrl,
        originalText: pdfText,
        originalTextSource: 'source_url',
        sourceScrapedAt: new Date().toISOString(),
        description: pdfText.replace(/\s+/g, ' ').trim().slice(0, 480) || posting.description,
        requiredQualifications: pdfExt.requirements.length > 0 ? pdfExt.requirements : posting.requiredQualifications,
        duties: pdfExt.responsibilities.length > 0 ? pdfExt.responsibilities : posting.duties,
        experienceRequired: pdfExt.experienceRequired || posting.experienceRequired,
        educationRequired: pdfExt.educationRequired || posting.educationRequired,
        licenseRequired: pdfExt.licenseRequired || posting.licenseRequired,
        skills: pdfExt.skills,
        qualificationsUnclear: pdfExt.qualificationsUnclear,
        analysis: undefined,
        deducedRequirements: undefined,
        minimumQualification: undefined,
        deductionSummary: undefined,
        textHash: undefined,
        mandatoryQualifications: undefined,
        preferredSkills: undefined,
        extractedParameters: undefined,
        deducedAt: undefined,
      };
    } else {
      const syntheticPortal: SaPortalTarget = {
        portalId: posting.portalId || 'custom',
        name: posting.portalName || posting.departmentOrCompany,
        sector: posting.sector || 'company',
        baseUrl: new URL(res.finalUrl || targetUrl).origin,
        entryUrls: [targetUrl],
        allowedHosts: [new URL(res.finalUrl || targetUrl).hostname],
        departmentPatterns: DEFAULT_DEPARTMENT_PATTERNS,
        paginationPatterns: DEFAULT_PAGINATION_PATTERNS,
        postingPatterns: DEFAULT_POSTING_PATTERNS,
        defaultProvince: posting.province || 'National',
        defaultOrg: posting.departmentOrCompany || posting.portalName,
        industry: posting.industry && !/multi[- ]?sector/i.test(posting.industry) ? posting.industry : 'General',
        minDelayMs: 700,
        maxJitterMs: 300,
        isCustom: true,
        enabled: true,
      };

      const extracted = extractStructuredPostingFromHtml({
        html: res.body,
        postingUrl: res.finalUrl || targetUrl,
        discoveredFromUrl: posting.discoveredFromUrl || targetUrl,
        portal: syntheticPortal,
        tableFallback: posting,
      });

      if (isPoorOrErrorScrapedText(extracted.originalText || '')) {
        return { posting, status: 'failed', reason: 'Source page yielded insufficient vacancy text' };
      }

      updatedBase = {
        ...posting,
        jobTitle:
          extracted.jobTitle && !isGenericOrPortalTitle(extracted.jobTitle) && extracted.jobTitle !== 'Public / Corporate Vacancy'
            ? extracted.jobTitle
            : posting.jobTitle,
        departmentOrCompany: extracted.departmentOrCompany || posting.departmentOrCompany,
        location: extracted.location || posting.location,
        province: extracted.province || posting.province,
        requiredQualifications:
          extracted.requiredQualifications.length > 0
            ? extracted.requiredQualifications
            : posting.requiredQualifications,
        duties:
          extracted.duties.length > 0 && !/view complete duties/i.test(extracted.duties[0] || '')
            ? extracted.duties
            : posting.duties,
        closingDate: extracted.closingDate || posting.closingDate,
        closingDateRaw: extracted.closingDateRaw || posting.closingDateRaw,
        salary: extracted.salary || posting.salary,
        referenceNumber: extracted.referenceNumber || posting.referenceNumber,
        sourceUrl: res.finalUrl || targetUrl,
        originalText: extracted.originalText,
        originalTextSource: 'source_url',
        sourceScrapedAt: new Date().toISOString(),
        description: extracted.description || posting.description,
        experienceRequired: extracted.experienceRequired || posting.experienceRequired,
        educationRequired: extracted.educationRequired || posting.educationRequired,
        licenseRequired: extracted.licenseRequired || posting.licenseRequired,
        skills: extracted.skills,
        qualificationsUnclear: extracted.qualificationsUnclear,
        // Reset stale deduced fields so deduceQualificationsForScrapedPostings re-evaluates purely from extracted source text
        deducedRequirements: undefined,
        minimumQualification: undefined,
        deductionSummary: undefined,
        textHash: undefined,
        mandatoryQualifications: undefined,
        preferredSkills: undefined,
        extractedParameters: undefined,
        deducedAt: undefined,
        analysis:
          posting.analysis?.textHash ===
          computeVacancyAnalysisHash(res.finalUrl || targetUrl, extracted.originalText || '')
            ? posting.analysis
            : undefined,
      };
    }

    const [enriched] = await deduceQualificationsForScrapedPostings([updatedBase], {
      useLlmDeduction: false,
      allowPrivateForTest: limiter.allowPrivateForTest,
    });
    return {
      posting: enriched || updatedBase,
      status: 'updated',
    };
  } catch (err: any) {
    return {
      posting,
      status: 'failed',
      reason: err?.message || 'Failed to fetch source link',
    };
  }
}

export async function rescrapeSingleVacancyById(
  id: string,
  opts?: { force?: boolean; allowPrivateForTest?: boolean; useLlmAnalysis?: boolean }
): Promise<ScrapedPortalPosting | null> {
  const cleanId = String(id || '').replace(/^(?:portal-explore-|apply-)/, '').trim();
  if (!cleanId) return null;

  const existingPromise = inflightSingleSourceRescrapes.get(cleanId);
  if (existingPromise) return existingPromise;

  const task = (async () => {
    await hydrateScrapedVacanciesStore();
    let target = memorySnapshot?.data?.postings?.find((p) => p.id === cleanId) || null;
    if (!target) {
      const stored = await listDocs<ScrapedPortalPosting>('scraped_vacancies');
      target = stored.find((p) => p.id === cleanId) || null;
    }
    if (!target) return null;
    if (!opts?.force && target.originalTextSource === 'source_url' && (target.originalText || '').trim().length >= 80) {
      return target;
    }

    const limiter = new PoliteDomainRateLimiter({
      timeoutMs: opts?.allowPrivateForTest ? 4000 : 8500,
      respectRobots: false,
      allowPrivateForTest: opts?.allowPrivateForTest ?? false,
    });
    const res = await scrapeSingleVacancyFromSourceLink(target, limiter, {
      useLlmAnalysis: false,
    });
    if (res.status === 'updated') {
      await setDocRecord('scraped_vacancies', res.posting.id, res.posting).catch(() => undefined);
      if (memorySnapshot?.data?.postings) {
        memorySnapshot.data.postings = memorySnapshot.data.postings.map((p) =>
          p.id === res.posting.id ? res.posting : p
        );
        memorySnapshot.data.deducedCount = memorySnapshot.data.postings.filter((p) => Boolean(p.deducedRequirements)).length;
        writeSnapshotToDisk(memorySnapshot.data);
        writeIndependentVacanciesFile(memorySnapshot.data.postings);
      }
      sourceRescrapeCacheInvalidator?.();
      return res.posting;
    }
    return target;
  })().finally(() => {
    inflightSingleSourceRescrapes.delete(cleanId);
  });

  inflightSingleSourceRescrapes.set(cleanId, task);
  return task;
}

export async function rescrapeAllVacancySourceLinks(opts?: {
  vacancyIds?: string[];
  force?: boolean;
  allowPrivateForTest?: boolean;
  useLlmAnalysis?: boolean;
}): Promise<{
  total: number;
  updatedCount: number;
  unchangedCount: number;
  failedCount: number;
  results: Array<{ id: string; sourceUrl: string; status: 'updated' | 'unchanged' | 'failed'; reason?: string }>;
}> {
  if (activeBatchSourceRescrape && !opts?.vacancyIds?.length) {
    return activeBatchSourceRescrape;
  }

  const runBatch = (async () => {
    await hydrateScrapedVacanciesStore();
    const storedDocs = await listDocs<ScrapedPortalPosting>('scraped_vacancies');
    const snapshotPostings = memorySnapshot?.data?.postings || [];
    const byId = new Map<string, ScrapedPortalPosting>();
    for (const p of [...storedDocs, ...snapshotPostings]) {
      if (p?.id && !isInvalidNavigationPage(p)) {
        byId.set(p.id, p);
      }
    }

    const wantedIds = opts?.vacancyIds?.length
      ? new Set(opts.vacancyIds.map((s) => s.replace(/^(?:portal-explore-|apply-)/, '').trim()))
      : null;

    const allPostings = Array.from(byId.values());
    const limiter = new PoliteDomainRateLimiter({
      timeoutMs: opts?.allowPrivateForTest ? 4000 : 8500,
      respectRobots: false,
      allowPrivateForTest: opts?.allowPrivateForTest ?? false,
    });

    const results: Array<{
      id: string;
      sourceUrl: string;
      status: 'updated' | 'unchanged' | 'failed';
      reason?: string;
    }> = [];
    let updatedCount = 0;
    let unchangedCount = 0;
    let failedCount = 0;
    const updatedMap = new Map<string, ScrapedPortalPosting>();

    const targets = allPostings.filter((p) => !wantedIds || wantedIds.has(p.id));
    const batchSize = 5;
    for (let i = 0; i < targets.length; i += batchSize) {
      const chunk = targets.slice(i, i + batchSize);
      const chunkRes = await Promise.all(
        chunk.map(async (p) => {
          const srcUrl = String(p.sourceUrl || p.postingUrl || '');
          if (
            !opts?.force &&
            p.originalTextSource === 'source_url' &&
            p.sourceScrapedAt &&
            (p.originalText || '').trim().length >= 180 &&
            hasStoredCompleteDeduction(p)
          ) {
            return {
              id: p.id,
              sourceUrl: srcUrl,
              status: 'unchanged' as const,
              posting: p,
            };
          }
          const scraped = await scrapeSingleVacancyFromSourceLink(p, limiter, {
            useLlmAnalysis: false,
          });
          return {
            id: p.id,
            sourceUrl: scraped.posting.sourceUrl || srcUrl,
            status: scraped.status,
            reason: scraped.reason,
            posting: scraped.posting,
          };
        })
      );

      for (const item of chunkRes) {
        results.push({
          id: item.id,
          sourceUrl: item.sourceUrl,
          status: item.status,
          ...(item.reason ? { reason: item.reason } : {}),
        });
        if (item.status === 'updated') {
          updatedCount++;
          updatedMap.set(item.id, item.posting);
          await setDocRecord('scraped_vacancies', item.id, item.posting).catch(() => undefined);
        } else if (item.status === 'unchanged') {
          unchangedCount++;
        } else {
          failedCount++;
        }
      }
    }

    if (updatedMap.size > 0) {
      const mergedPostings = allPostings.map((p) => updatedMap.get(p.id) || p);
      memorySnapshot = {
        timestamp: Date.now(),
        data: {
          fetchedAt: memorySnapshot?.data?.fetchedAt || new Date().toISOString(),
          postings: mergedPostings,
          summaries: memorySnapshot?.data?.summaries || [],
          deducedCount: mergedPostings.filter((p) => Boolean(p.deducedRequirements)).length,
        },
      };
      writeSnapshotToDisk(memorySnapshot.data);
      writeIndependentVacanciesFile(mergedPostings);
      sourceRescrapeCacheInvalidator?.();
    }

    return {
      total: targets.length,
      updatedCount,
      unchangedCount,
      failedCount,
      results,
    };
  })().finally(() => {
    if (!opts?.vacancyIds?.length) {
      activeBatchSourceRescrape = null;
    }
  });

  if (!opts?.vacancyIds?.length) {
    activeBatchSourceRescrape = runBatch;
  }
  return runBatch;
}

export async function applyDeductionToScrapedVacancy(
  match: { id?: string; title?: string; company?: string; url?: string },
  bundle: DeducedRequirementsBundle,
  meta?: {
    textHash?: string;
    extractionMethod?: 'local_rules' | 'llm';
    mandatoryQualifications?: string[];
    preferredSkills?: string[];
  }
): Promise<boolean> {
  const cleanId = String(match.id || '')
    .replace(/^(?:apply-|portal-explore-)/, '')
    .trim();
  const normUrl = match.url ? normalizeCanonicalVacancyUrl(match.url) : '';
  const targetTcHash =
    match.title && match.company ? buildCanonicalVacancyHash(match.title, match.company) : '';
  const minQual =
    bundle.minimumQualification ||
    bundle.academic?.[0]?.concise_label ||
    bundle.academic?.[0]?.qualification_name ||
    '';
  const mergedSkills = Array.from(
    new Set([
      ...(Array.isArray(bundle.skillsRequired) ? bundle.skillsRequired : []),
      ...(Array.isArray(meta?.preferredSkills) ? meta.preferredSkills : []),
    ])
  )
    .filter(Boolean)
    .slice(0, 10);

  let updatedAny = false;
  const nowIso = new Date().toISOString();

  const matchesPosting = (p: ScrapedPortalPosting): boolean => {
    if (!p) return false;
    if (cleanId && p.id === cleanId) return true;
    if (normUrl && p.postingUrl && normalizeCanonicalVacancyUrl(p.postingUrl) === normUrl) return true;
    if (targetTcHash && buildCanonicalVacancyHash(p.jobTitle, p.departmentOrCompany) === targetTcHash) {
      return true;
    }
    return false;
  };

  if (memorySnapshot?.data?.postings?.length) {
    let memChanged = false;
    memorySnapshot.data.postings = memorySnapshot.data.postings.map((p) => {
      if (!matchesPosting(p)) return p;
      memChanged = true;
      updatedAny = true;
      return {
        ...p,
        ...(meta?.textHash ? { textHash: meta.textHash } : {}),
        ...(meta?.extractionMethod ? { extractionMethod: meta.extractionMethod } : {}),
        ...(meta?.mandatoryQualifications ? { mandatoryQualifications: meta.mandatoryQualifications } : {}),
        ...(meta?.preferredSkills ? { preferredSkills: meta.preferredSkills } : {}),
        ...(minQual ? { educationRequired: minQual } : {}),
        ...(mergedSkills.length > 0 ? { skills: mergedSkills } : {}),
        deducedRequirements: bundle,
        deductionSummary: buildDeductionSummaryLine(p, bundle),
        deducedAt: nowIso,
      };
    });
    if (memChanged) {
      memorySnapshot.data.deducedCount = memorySnapshot.data.postings.filter((p) =>
        Boolean(p.deducedRequirements)
      ).length;
      writeSnapshotToDisk(memorySnapshot.data);
      writeIndependentVacanciesFile(memorySnapshot.data.postings);
    }
  }

  try {
    const stored = await listDocs<ScrapedPortalPosting>('scraped_vacancies');
    for (const p of stored) {
      if (!matchesPosting(p)) continue;
      updatedAny = true;
      await setDocRecord('scraped_vacancies', p.id, {
        ...p,
        ...(meta?.textHash ? { textHash: meta.textHash } : {}),
        ...(meta?.extractionMethod ? { extractionMethod: meta.extractionMethod } : {}),
        ...(meta?.mandatoryQualifications ? { mandatoryQualifications: meta.mandatoryQualifications } : {}),
        ...(meta?.preferredSkills ? { preferredSkills: meta.preferredSkills } : {}),
        ...(minQual ? { educationRequired: minQual } : {}),
        ...(mergedSkills.length > 0 ? { skills: mergedSkills } : {}),
        deducedRequirements: bundle,
        deductionSummary: buildDeductionSummaryLine(p, bundle),
        deducedAt: nowIso,
      });
    }
  } catch {
    // Non-fatal store update
  }

  return updatedAny;
}

export function getConfiguredPortalTargets() {
  return [];
}

export function clearScrapedVacanciesMemoryCache(): void {
  memorySnapshot = null;
  storeHydrated = false;
  clearVacancyAnalysisMemoryCache();
  try {
    if (fs.existsSync(SNAPSHOT_FILE)) {
      fs.unlinkSync(SNAPSHOT_FILE);
    }
  } catch {
    // ignore
  }
}

export function getCachedPortalScraperSnapshot(): MultiPortalScrapeSnapshot {
  if (isVacancyFeedCleared()) {
    return {
      fetchedAt: new Date(0).toISOString(),
      postings: [],
      summaries: [],
      deducedCount: 0,
    };
  }
  if (memorySnapshot) {
    return memorySnapshot.data;
  }
  const disk = readSnapshotFromDisk();
  if (disk) {
    memorySnapshot = disk;
    return disk.data;
  }
  return {
    fetchedAt: new Date(0).toISOString(),
    postings: [],
    summaries: [],
    deducedCount: 0,
  };
}

export async function clearAllScrapedVacancies(): Promise<number> {
  const previousCount = memorySnapshot?.data?.postings?.length || 0;
  const nowIso = new Date().toISOString();
  setVacancyFeedCleared(true);
  storeHydrated = true;
  clearVacancyAnalysisMemoryCache();
  memorySnapshot = {
    timestamp: Date.now(),
    data: {
      fetchedAt: new Date(0).toISOString(),
      postings: [],
      summaries: [],
      deducedCount: 0,
    },
  };
  writeSnapshotToDisk(memorySnapshot.data);
  writeIndependentVacanciesFile([], { clearedAt: nowIso });

  let deletedCount = 0;
  try {
    deletedCount = await clearCollection('scraped_vacancies');
    await Promise.allSettled([
      clearCollection('vacancy_text_deductions'),
      clearCollection('explore_title_deductions'),
      clearCollection('vacancy_analyses'),
      clearCollection('requirement_matches'),
    ]);
  } catch {
    // Non-blocking firestore clear
  }
  return Math.max(previousCount, deletedCount);
}

export async function deleteScrapedVacancy(id: string): Promise<boolean> {
  const cleanId = String(id || '').trim();
  if (!cleanId) return false;

  await hydrateScrapedVacanciesStore();
  let found = false;
  if (memorySnapshot?.data?.postings) {
    const initialLen = memorySnapshot.data.postings.length;
    memorySnapshot.data.postings = memorySnapshot.data.postings.filter((p) => p.id !== cleanId);
    if (memorySnapshot.data.postings.length < initialLen) {
      found = true;
      memorySnapshot.data.deducedCount = memorySnapshot.data.postings.filter((p) => Boolean(p.deducedRequirements)).length;
      writeSnapshotToDisk(memorySnapshot.data);
      writeIndependentVacanciesFile(memorySnapshot.data.postings);
    }
  } else {
    const fileState = readIndependentVacanciesFile();
    const filtered = fileState.vacancies.filter((p) => p.id !== cleanId);
    if (filtered.length < fileState.vacancies.length) {
      found = true;
      writeIndependentVacanciesFile(filtered);
    }
  }

  try {
    const deleted = await deleteDocRecord('scraped_vacancies', cleanId);
    if (deleted) found = true;
  } catch {
    // Non-blocking
  }

  return found;
}

export async function updateScrapedVacancy(id: string, updates: Partial<ScrapedPortalPosting>): Promise<ScrapedPortalPosting | null> {
  const cleanId = String(id || '').trim();
  if (!cleanId) return null;

  await hydrateScrapedVacanciesStore();
  let updatedDoc: ScrapedPortalPosting | null = null;

  if (memorySnapshot?.data?.postings) {
    memorySnapshot.data.postings = memorySnapshot.data.postings.map((p) => {
      if (p.id !== cleanId) return p;
      const minQual = updates.minimumQualification || updates.educationRequired || p.minimumQualification || p.educationRequired;
      const deductionSummary = updates.deductionSummary || (minQual ? `Minimum Qualification: ${minQual}` : p.deductionSummary);
      const next: ScrapedPortalPosting = {
        ...p,
        ...updates,
        minimumQualification: minQual,
        educationRequired: updates.educationRequired || minQual,
        deductionSummary,
      };
      if (next.analysis && (updates.jobTitle || updates.departmentOrCompany || updates.closingDate !== undefined || updates.location)) {
        next.analysis = {
          ...next.analysis,
          ...(updates.jobTitle ? { job_title: updates.jobTitle } : {}),
          ...(updates.departmentOrCompany ? { employer: updates.departmentOrCompany } : {}),
          ...(updates.closingDate !== undefined ? { closing_date: updates.closingDate || undefined } : {}),
          ...(updates.location ? { location: updates.location } : {}),
        };
      }
      if (next.deducedRequirements) {
        next.deducedRequirements = {
          ...next.deducedRequirements,
          minimumQualification: minQual,
        };
      }
      updatedDoc = next;
      return next;
    });

    if (updatedDoc) {
      memorySnapshot.data.deducedCount = memorySnapshot.data.postings.filter((p) => Boolean(p.deducedRequirements)).length;
      writeSnapshotToDisk(memorySnapshot.data);
      writeIndependentVacanciesFile(memorySnapshot.data.postings);
    }
  }

  if (updatedDoc) {
    try {
      await setDocRecord('scraped_vacancies', cleanId, updatedDoc);
    } catch {
      // Non-blocking
    }
  }

  return updatedDoc;
}

export async function runMultiPortalScrape(opts?: {
  portalIds?: string[];
  sectors?: PortalSector[];
  customOnly?: boolean;
  maxListingPages?: number;
  maxPostingsPerPortal?: number;
  customTargets?: SaPortalTarget[];
  allowPrivateForTest?: boolean;
  respectRobots?: boolean;
  skipDiskWrite?: boolean;
  useLlmDeduction?: boolean;
  mergeWithExisting?: boolean;
}): Promise<MultiPortalScrapeSnapshot> {
  if (!opts?.skipDiskWrite) {
    setVacancyFeedCleared(false);
  }
  let sourceTargets: SaPortalTarget[];
  if (opts?.customTargets) {
    sourceTargets = opts.customTargets;
  } else {
    // Manual-admin-links-only mode: scrape ONLY admin-saved links in scraper_targets
    const savedCustomDocs = await listCustomScraperTargets();
    sourceTargets = savedCustomDocs
      .filter((d) => d.enabled !== false && !d.deleted)
      .map((d) => buildTargetFromCustomDoc(d));
  }

  const wantedIds = new Set((opts?.portalIds || []).map((id) => id.trim().toLowerCase()).filter(Boolean));
  const wantedSectors = new Set(opts?.sectors || []);

  const targets = sourceTargets.filter((t) => {
    if (wantedIds.size > 0 && !wantedIds.has(t.portalId.toLowerCase())) return false;
    if (wantedSectors.size > 0 && !wantedSectors.has(t.sector)) return false;
    return true;
  });

  const limiter = new PoliteDomainRateLimiter({
    timeoutMs: opts?.allowPrivateForTest ? 4000 : 7500,
    respectRobots: opts?.respectRobots ?? true,
    allowPrivateForTest: opts?.allowPrivateForTest ?? false,
  });

  // Polite concurrency cap: distinct domains in parallel; each domain stays strictly sequential
  const summaries: PortalCrawlSummary[] = [];
  const rawPostings: ScrapedPortalPosting[] = [];
  const batchSize = 6;

  for (let i = 0; i < targets.length; i += batchSize) {
    const batch = targets.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map((portal) =>
        crawlSinglePortal(portal, limiter, {
          maxListingPages: opts?.maxListingPages ?? 1000,
          maxPostings: opts?.maxPostingsPerPortal,
        })
      )
    );
    for (const res of results) {
      summaries.push(res.summary);
      rawPostings.push(...res.postings);
    }
  }

  // Deduplicate aggressively by normalized URL & canonical title+company hash
  const urlSeen = new Set<string>();
  const urlDeduped: ScrapedPortalPosting[] = [];
  for (const p of rawPostings) {
    const normUrl = normalizeCanonicalVacancyUrl(p.postingUrl) || p.postingUrl.toLowerCase();
    if (urlSeen.has(normUrl)) continue;
    urlSeen.add(normUrl);
    urlDeduped.push(p);
  }

  const { unique: dedupedRaw } = deduplicateIngestedVacancies(
    urlDeduped.map((p) => ({
      ...p,
      title: p.jobTitle,
      company: p.departmentOrCompany,
      applicationUrl: p.postingUrl,
    }))
  );

  const cleanedNewPostings: ScrapedPortalPosting[] = dedupedRaw.map(
    ({ title: _t, company: _c, applicationUrl: _u, ...rest }) => rest
  );

  // Deduce qualifications for every scraped vacancy and persist without dropping past-date listings
  const deducedNewPostings = await deduceQualificationsForScrapedPostings(cleanedNewPostings, {
    useLlmDeduction: opts?.useLlmDeduction,
    allowPrivateForTest: opts?.allowPrivateForTest,
  });

  if (!opts?.skipDiskWrite && deducedNewPostings.length > 0) {
    await Promise.allSettled([
      ...deducedNewPostings.map((p) => setDocRecord('scraped_vacancies', p.id, p)),
      batchUpsertDocs(
        'vacancies',
        deducedNewPostings.map((p) => ({
          id: p.id,
          data: {
            id: p.id,
            title: p.analysis?.job_title || p.jobTitle,
            company: p.analysis?.employer || p.departmentOrCompany,
            sector: p.sector,
            portalId: p.portalId,
            closingDate: p.closingDate || p.analysis?.closing_date || '',
            postingUrl: p.sourceUrl || p.postingUrl,
            scrapedAt: p.scrapedAt,
            ...(p.qualificationRequirements ? { qualificationRequirements: p.qualificationRequirements } : {}),
            updatedAt: new Date().toISOString(),
          },
        })),
        500
      ),
    ]);
  }

  // Merge newly deduced postings with existing stored postings so targeted crawls enrich the pool
  let combinedPostings = deducedNewPostings;
  if (!opts?.skipDiskWrite && opts?.mergeWithExisting !== false) {
    const existingStored = await hydrateScrapedVacanciesStore();
    const freshByUrl = new Set(
      deducedNewPostings.map((p) => normalizeCanonicalVacancyUrl(p.postingUrl) || p.postingUrl.toLowerCase())
    );
    const keptExisting = existingStored.filter((p) => {
      const norm = normalizeCanonicalVacancyUrl(p.postingUrl) || p.postingUrl.toLowerCase();
      return !freshByUrl.has(norm);
    });
    const mergedRaw = deduplicateIngestedVacancies(
      [...deducedNewPostings, ...keptExisting].map((p) => ({
        ...p,
        title: p.jobTitle,
        company: p.departmentOrCompany,
        applicationUrl: p.postingUrl,
      }))
    );
    combinedPostings = mergedRaw.unique.map(({ title: _t, company: _c, applicationUrl: _u, ...rest }) => rest);
  }

  const snapshot: MultiPortalScrapeSnapshot = {
    fetchedAt: new Date().toISOString(),
    postings: combinedPostings,
    summaries,
    deducedCount: combinedPostings.filter((p) => Boolean(p.deducedRequirements)).length,
    newlyScrapedCount: deducedNewPostings.length,
  };

  if (!opts?.skipDiskWrite && (combinedPostings.length > 0 || summaries.length > 0)) {
    memorySnapshot = { timestamp: Date.now(), data: snapshot };
    writeSnapshotToDisk(snapshot);
    writeIndependentVacanciesFile(combinedPostings);
  }

  return snapshot;
}

const STALE_GENERIC_MIN_QUAL_RE = /^(?:see posting|unclear|relevant qualification|diploma|degree|national diploma|national diploma in public service & government|honours \/ postgraduate qualification in public service & government|.*multi[- ]?sector.*)$/i;
const PORTAL_NON_SKILL_TAG_RE = /^(?:gauteng|western cape|kwazulu-natal|eastern cape|limpopo|mpumalanga|free state|north west|northern cape|south africa|public service & government|tech & telecoms|banking & finance|retail & hospitality|multi[- ]?sector|general|employer|department|institution|directorate|hospital|province|centre|center|public administration|public service)$/i;

function resolveCleanPortalMinQual(p: ScrapedPortalPosting): string {
  const candidates = [
    p.deducedRequirements?.minimumQualification,
    p.deducedRequirements?.academic?.[0]?.concise_label,
    p.deducedRequirements?.academic?.[0]?.qualification_name,
    p.educationRequired,
  ]
    .map((s) => String(s || '').trim())
    .filter((s) => Boolean(s) && !STALE_GENERIC_MIN_QUAL_RE.test(s));
  if (candidates.length > 0) return candidates[0];
  return inferSaNqfSummaryForPosting(p).minimumQualification;
}

export function convertPortalPostingsToVacancies(postings: ScrapedPortalPosting[]) {
  return postings
    .filter((p) => !isInvalidNavigationPage(p))
    .map((p) => {
      const directUrl = p.sourceUrl || normalizeDirectJobApplicationUrl(p.postingUrl) || p.postingUrl;
      const cleanMinQual = resolveCleanPortalMinQual(p);
      const employerName = String(p.analysis?.employer || p.departmentOrCompany || '').trim();
      const employerLower = employerName.toLowerCase();
      const cleanSkills = (Array.isArray(p.skills) ? p.skills : []).filter(
        (s) =>
          typeof s === 'string' &&
          s.trim() &&
          !PORTAL_NON_SKILL_TAG_RE.test(s.trim()) &&
          (!employerLower || s.trim().toLowerCase() !== employerLower)
      );
      const rawReqs = (Array.isArray(p.requiredQualifications) ? p.requiredQualifications : [])
        .flatMap((r) => splitCompoundRequirementClauses(r))
        .map((r) => cleanSpanaGrammar(r));
      const dedupedReqs = dedupeSynonymousRequirements(rawReqs);
      const item: Record<string, any> = {
        id: p.id,
        title: cleanSpanaTitleSpacing(p.analysis?.job_title || p.jobTitle),
        company: employerName,
        recruiterName: `${employerName} Recruitment`,
        recruiterRole: p.portalName,
        recruiterEmail: '',
        city: p.analysis?.location || p.location || p.province,
        province: p.province || 'South Africa',
        industry: p.industry,
        workType: 'On-site' as const,
        employmentType: p.employmentType || (p.sector === 'public_sector' ? 'Not specified' : 'Full-time'),
        ...(p.referenceNumber ? { referenceNumber: p.referenceNumber } : {}),
        ...(p.department ? { department: p.department } : {}),
        ...(p.institution ? { institution: p.institution } : {}),
        ...(p.directorate ? { directorate: p.directorate } : {}),
        ...(p.numberOfPosts ? { numberOfPosts: p.numberOfPosts } : {}),
        ...(p.advantageousRequirements?.length ? { advantageousRequirements: p.advantageousRequirements } : {}),
        ...(p.notes?.length ? { notes: p.notes } : {}),
        ...(p.enquiries ? { enquiries: p.enquiries } : {}),
        ...(p.contradictions?.length ? { contradictions: p.contradictions } : {}),
        jobLevel: p.analysis?.seniority || ('Intermediate & Skilled' as const),
        salaryRange: p.salary || '',
        experienceRequired: p.experienceRequired || 'See posting',
        educationRequired: cleanMinQual,
        minimumQualification: cleanMinQual,
        licenseRequired: p.licenseRequired,
        skills: cleanSkills,
        description: p.description,
        responsibilities: (Array.isArray(p.duties) ? p.duties : []).map((d) => cleanSpanaGrammar(d)),
        requirements: dedupedReqs,
        postedDate: 'Recent',
        closingDate: p.analysis?.closing_date || p.closingDate || undefined,
        urgentHire: false,
        applicationUrl: directUrl,
        sourceUrl: directUrl,
        originalText: p.originalText || p.description,
        originalTextSource: p.originalTextSource,
        sourceScrapedAt: p.sourceScrapedAt,
        analysis: p.analysis,
        sourceChannel: p.portalName,
        isSouthAfrican: true,
        isExternal: true,
        qualificationsUnclear: p.qualificationsUnclear,
        deducedRequirements: p.deducedRequirements
          ? {
              ...p.deducedRequirements,
              minimumQualification:
                p.deducedRequirements.minimumQualification &&
                !STALE_GENERIC_MIN_QUAL_RE.test(p.deducedRequirements.minimumQualification.trim())
                  ? p.deducedRequirements.minimumQualification
                  : cleanMinQual,
            }
          : undefined,
        actualFunctionalRole: p.deducedRequirements?.actualFunctionalRole || p.analysis?.job_title || p.jobTitle,
        roleTwistDetected: Boolean(p.deducedRequirements?.roleTwistDetected),
        ...(p.qualificationRequirements ? { qualificationRequirements: p.qualificationRequirements } : {}),
        _group: p.sector === 'public_sector' ? 'government' : p.sector,
      };
      item.extractedParameters =
        p.extractedParameters || extractVacancyMatchParametersDeterministic(item as any);
      return item;
    });
}

export function convertPortalPostingsToExploreItems(postings: ScrapedPortalPosting[]) {
  return postings
    .filter((p) => !isInvalidNavigationPage(p))
    .map((p) => {
      const minQual = resolveCleanPortalMinQual(p);
      const employerName = String(p.analysis?.employer || p.departmentOrCompany || '').trim();
      const employerLower = employerName.toLowerCase();
      const cleanSkills = (Array.isArray(p.skills) ? p.skills : []).filter(
        (s) =>
          typeof s === 'string' &&
          s.trim() &&
          !PORTAL_NON_SKILL_TAG_RE.test(s.trim()) &&
          (!employerLower || s.trim().toLowerCase() !== employerLower)
      );
      const sourceUrl = p.sourceUrl || p.postingUrl;
      const cleanTitle = cleanSpanaTitleSpacing(p.analysis?.job_title || p.jobTitle);
      return {
        id: `portal-explore-${p.id}`,
        companyName: employerName,
        type: 'Hiring' as const,
        industry: p.industry,
        province: p.province || 'South Africa',
        city: p.analysis?.location || p.location || p.province || 'South Africa',
        workType: 'On-site' as const,
        employmentType: p.employmentType || (p.sector === 'public_sector' ? 'Not specified' : 'Full-time'),
        ...(p.referenceNumber ? { referenceNumber: p.referenceNumber } : {}),
        ...(p.department ? { department: p.department } : {}),
        ...(p.institution ? { institution: p.institution } : {}),
        ...(p.directorate ? { directorate: p.directorate } : {}),
        ...(p.numberOfPosts ? { numberOfPosts: p.numberOfPosts } : {}),
        ...(p.advantageousRequirements?.length ? { advantageousRequirements: p.advantageousRequirements } : {}),
        ...(p.notes?.length ? { notes: p.notes } : {}),
        ...(p.enquiries ? { enquiries: p.enquiries } : {}),
        ...(p.contradictions?.length ? { contradictions: p.contradictions } : {}),
        fullJobTitle: cleanTitle,
        programmeTitle: cleanTitle,
        description: p.description,
        eligibility:
          minQual || p.requiredQualifications[0] || p.educationRequired || 'See official portal posting',
        minimumQualification: minQual,
        educationRequired: minQual || p.educationRequired,
        experienceRequired: p.experienceRequired,
        licenseRequired: p.licenseRequired,
        skills: cleanSkills,
        requirements: dedupeSynonymousRequirements(
          (Array.isArray(p.requiredQualifications) ? p.requiredQualifications : [])
            .flatMap((r) => splitCompoundRequirementClauses(r))
            .map((r) => cleanSpanaGrammar(r))
        ),
        responsibilities: (Array.isArray(p.duties) ? p.duties : []).map((d) => cleanSpanaGrammar(d)),
        stipendOrSalary: p.salary || '',
        applicationUrl: sourceUrl,
        sourceUrl,
        originalText: p.originalText || p.description,
        originalTextSource: p.originalTextSource,
        sourceScrapedAt: p.sourceScrapedAt,
        analysis: p.analysis,
        sourceName: p.portalName,
        updatedAt: 'Manual Scrape',
        closingDate: p.analysis?.closing_date || p.closingDate || undefined,
        deducedRequirements: p.deducedRequirements
          ? {
              ...p.deducedRequirements,
              minimumQualification:
                p.deducedRequirements.minimumQualification &&
                !STALE_GENERIC_MIN_QUAL_RE.test(p.deducedRequirements.minimumQualification.trim())
                  ? p.deducedRequirements.minimumQualification
                  : minQual,
            }
          : undefined,
        actualFunctionalRole: p.deducedRequirements?.actualFunctionalRole || p.analysis?.job_title || p.jobTitle,
        roleTwistDetected: Boolean(p.deducedRequirements?.roleTwistDetected),
        ...(p.qualificationRequirements ? { qualificationRequirements: p.qualificationRequirements } : {}),
      };
    });
}

export async function scrapePublicSectorAndCompanyPortals(
  forceRefresh = false
): Promise<ScrapedPortalPosting[]> {
  if (!forceRefresh && isVacancyFeedCleared()) {
    return [];
  }
  if (!forceRefresh) {
    const hydrated = await hydrateScrapedVacanciesStore();
    if (hydrated.length > 0) {
      return hydrated;
    }
    const cached = getCachedPortalScraperSnapshot();
    return cached.postings;
  }
  const snap = await runMultiPortalScrape({
    maxListingPages: 1000,
    useLlmDeduction: false,
  });
  return snap.postings;
}

export async function syncScraperStateFromFirestore(input: {
  targets?: Array<Record<string, any>>;
  vacancies?: Array<Record<string, any>>;
  allowPrivateForTest?: boolean;
}): Promise<{
  targets: any[];
  vacancies: ScrapedPortalPosting[];
  missingTargetsForFirestore: CustomScraperTargetDoc[];
  missingVacanciesForFirestore: ScrapedPortalPosting[];
}> {
  const localTargets = await listCustomScraperTargets();
  const localTargetMap = new Map<string, CustomScraperTargetDoc>();
  for (const t of localTargets) {
    if (t?.portalId) localTargetMap.set(t.portalId, t);
  }

  const incomingTargets = Array.isArray(input.targets) ? input.targets : [];
  const firestoreTargetIds = new Set<string>();
  for (const raw of incomingTargets) {
    const portalId = String(raw?.portalId || raw?.targetId || '').trim();
    const baseUrl = String(raw?.baseUrl || raw?.entryUrls?.[0] || '').trim();
    if (!portalId || !baseUrl) continue;
    firestoreTargetIds.add(portalId);

    const sector: PortalSector =
      raw?.sector === 'public_sector' || raw?.sector === 'institution' || raw?.sector === 'company'
        ? raw.sector
        : 'company';
    const doc: CustomScraperTargetDoc = {
      targetId: portalId,
      portalId,
      name: String(raw?.name || baseUrl).trim().slice(0, 160),
      sector,
      baseUrl,
      entryUrls:
        Array.isArray(raw?.entryUrls) && raw.entryUrls.length > 0
          ? raw.entryUrls.map((u: unknown) => String(u).trim()).filter(Boolean)
          : [baseUrl],
      allowedHosts: Array.isArray(raw?.allowedHosts)
        ? raw.allowedHosts.map((h: unknown) => String(h).trim()).filter(Boolean)
        : undefined,
      defaultProvince: String(raw?.defaultProvince || 'National').trim() || 'National',
      defaultOrg: typeof raw?.defaultOrg === 'string' ? raw.defaultOrg : undefined,
      industry: String(raw?.industry && !/multi[- ]?sector/i.test(String(raw.industry)) ? raw.industry : 'General').trim() || 'General',
      enabled: raw?.enabled !== false,
      deleted: Boolean(raw?.deleted),
      isBuiltinOverride: Boolean(raw?.isBuiltinOverride),
      addedBy: typeof raw?.addedBy === 'string' ? raw.addedBy : 'admin',
      createdAt:
        typeof raw?.createdAtIso === 'string'
          ? raw.createdAtIso
          : typeof raw?.createdAt === 'string'
          ? raw.createdAt
          : new Date().toISOString(),
      updatedAt:
        typeof raw?.updatedAtIso === 'string'
          ? raw.updatedAtIso
          : typeof raw?.updatedAt === 'string'
          ? raw.updatedAt
          : new Date().toISOString(),
    };

    const existingLocal = localTargetMap.get(portalId);
    const localUpdatedMs = existingLocal?.updatedAt ? Date.parse(existingLocal.updatedAt) : 0;
    const remoteUpdatedMs = doc.updatedAt ? Date.parse(doc.updatedAt) : 0;
    if (!existingLocal || remoteUpdatedMs >= localUpdatedMs) {
      await setDocRecord('scraper_targets', portalId, doc);
    }
  }

  const missingTargetsForFirestore = localTargets.filter(
    (t) => t?.portalId && !firestoreTargetIds.has(t.portalId) && !t.deleted
  );

  // Sync vacancies bidirectionally
  const localVacancies = await hydrateScrapedVacanciesStore();
  const localVacMap = new Map<string, ScrapedPortalPosting>();
  for (const v of localVacancies) {
    if (v?.id) localVacMap.set(v.id, v);
  }

  const incomingVacancies = Array.isArray(input.vacancies) ? input.vacancies : [];
  const firestoreVacIds = new Set<string>();
  if (incomingVacancies.length > 0) {
    setVacancyFeedCleared(false);
    for (const raw of incomingVacancies) {
      const id = String(raw?.id || '').trim();
      const postingUrl = String(raw?.postingUrl || raw?.sourceUrl || '').trim();
      if (!id || !postingUrl) continue;
      const posting = raw as ScrapedPortalPosting;
      if (isInvalidNavigationPage(posting)) {
        continue;
      }
      firestoreVacIds.add(id);

      const existing = localVacMap.get(id);
      const existingHasSource =
        existing?.originalTextSource === 'source_url' && (existing.originalText || '').trim().length >= 180;
      const incomingHasSource =
        posting.originalTextSource === 'source_url' && (posting.originalText || '').trim().length >= 180;
      if (
        !existing ||
        (incomingHasSource && !existingHasSource) ||
        Date.parse(String(raw?.updatedAt || raw?.scrapedAt || '')) >=
          Date.parse(String(existing?.sourceScrapedAt || existing?.scrapedAt || ''))
      ) {
        localVacMap.set(id, posting);
        await setDocRecord('scraped_vacancies', id, posting).catch(() => undefined);
      }
    }
  }

  // Ensure every merged vacancy has clean qualification deductions immediately and schedule background source refresh
  const initialMerged = Array.from(localVacMap.values()).filter((p) => !isInvalidNavigationPage(p));
  const updatedForFirestoreMap = new Map<string, ScrapedPortalPosting>();

  const needsSourceScrapeList = initialMerged.filter((p) => {
    const src = String(p.sourceUrl || p.postingUrl || '').trim();
    return Boolean(src) && /^https?:\/\//i.test(src) && (p.originalTextSource !== 'source_url' || (p.originalText || '').trim().length < 180);
  });

  if (needsSourceScrapeList.length > 0) {
    const remainingIds = needsSourceScrapeList.map((p) => p.id);
    setTimeout(() => {
      void rescrapeAllVacancySourceLinks({ vacancyIds: remainingIds, force: false, useLlmAnalysis: false }).catch(
        () => undefined
      );
    }, 250);
  }

  const mergedVacancies = Array.from(localVacMap.values())
    .filter((p) => !isInvalidNavigationPage(p))
    .map((p) => {
      const healedRes = sanitizeScrapedPostingDeduction(p);
      if (healedRes.healed) {
        updatedForFirestoreMap.set(healedRes.posting.id, healedRes.posting);
        void setDocRecord('scraped_vacancies', healedRes.posting.id, healedRes.posting).catch(() => undefined);
      }
      return healedRes.posting;
    });

  const missingOrUpdatedMap = new Map<string, ScrapedPortalPosting>();
  for (const v of localVacancies) {
    if (v?.id && !firestoreVacIds.has(v.id) && !isInvalidNavigationPage(v)) {
      missingOrUpdatedMap.set(v.id, mergedVacancies.find((m) => m.id === v.id) || v);
    }
  }
  for (const [id, updatedVac] of updatedForFirestoreMap.entries()) {
    missingOrUpdatedMap.set(id, updatedVac);
  }
  const missingVacanciesForFirestore = Array.from(missingOrUpdatedMap.values());

  if (mergedVacancies.length > 0) {
    const fetchedAt =
      mergedVacancies[0]?.sourceScrapedAt ||
      mergedVacancies[0]?.scrapedAt ||
      new Date().toISOString();
    memorySnapshot = {
      timestamp: Date.now(),
      data: {
        fetchedAt,
        postings: mergedVacancies,
        summaries: memorySnapshot?.data?.summaries || [],
        deducedCount: mergedVacancies.filter((p) => Boolean(p.deducedRequirements)).length,
      },
    };
    writeSnapshotToDisk(memorySnapshot.data);
    writeIndependentVacanciesFile(mergedVacancies);
  }

  const allTargets = await listAllScraperTargets();
  const syncedCustomTargets = await listCustomScraperTargets();
  if (syncedCustomTargets.length > 0) {
    writeIndependentTargetsFile(syncedCustomTargets);
  }
  return {
    targets: allTargets,
    vacancies: mergedVacancies,
    missingTargetsForFirestore,
    missingVacanciesForFirestore,
  };
}

