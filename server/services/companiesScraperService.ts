import { Type } from '@google/genai';
import { generateContentWithQuotaGuard, getSharedGeminiClient } from './geminiRateLimiter.ts';
import {
  extractSalaryIntelligence,
  extractStructuredVacancyDetails,
  inferSpecificDisciplineLabel,
  type DeducedRequirementsBundle,
} from './vacancyExtractor.ts';
import {
  applyDeducedRequirementsToExploreItem,
  attachExploreLlmDeductionsSync,
  buildExploreDeductionCacheKey,
} from './exploreTitleLlmService.ts';
import {
  buildDeterministicDeducedBundleForVacancy,
  hasStoredCompleteDeduction,
} from './vacancyHashDeductionService.ts';
import {
  convertPortalPostingsToExploreItems,
  getCachedPortalScraperSnapshot,
  hydrateScrapedVacanciesStore,
  isVacancyClosedOrExpired,
  isVacancyFeedCleared,
} from './saPortalScraperService.ts';

export interface PhalaboOffering {
  id: string;
  name: string;
  category: 'Service' | 'Product';
  price: string;
  billingCycle?: string;
  description: string;
  highlights: string[];
  url: string;
}

export interface PhalaboSolutionsCatalog {
  companyName: string;
  tagline: string;
  sourceUrl: string;
  scrapedAt: string;
  scrapeMode: 'live' | 'fallback';
  contact: {
    website: string;
    email?: string;
    phone?: string;
    location?: string;
  };
  offerings: PhalaboOffering[];
}

export interface SouthAfricanCompanyFeedItem {
  id: string;
  companyName: string;
  type: 'Hiring' | 'Training & Learnership';
  industry: string;
  province: string;
  city: string;
  workType?: 'On-site' | 'Hybrid' | 'Remote';
  employmentType?: string;
  fullJobTitle?: string;
  programmeTitle: string;
  description: string;
  eligibility: string;
  stipendOrSalary: string;
  salaryVerificationStatus?: 'Verified' | 'Estimated';
  showSalaryOnListing?: boolean;
  verifiedSalaryDisplay?: string | null;
  salaryFilterMonthlyZar?: number;
  salaryFilterBadgeLabel?: 'Verified' | 'Estimated';
  educationRequired?: string;
  minimumQualification?: string;
  experienceRequired?: string;
  skills?: string[];
  certifications?: string[];
  aptitudes?: string[];
  requirements?: string[];
  responsibilities?: string[];
  deducedRequirements?: DeducedRequirementsBundle;
  actualFunctionalRole?: string;
  roleTwistDetected?: boolean;
  applicationUrl: string;
  sourceName: string;
  updatedAt: string;
  closingDate?: string;
}

export interface SouthAfricanHiringFeedResponse {
  items: SouthAfricanCompanyFeedItem[];
  fetchedAt: string;
  scrapeMode: 'live' | 'hybrid';
  groundingUrls: string[];
}

let cachedPhalabo: { timestamp: number; data: PhalaboSolutionsCatalog } | null = null;
let cachedSaCompanies: { timestamp: number; data: SouthAfricanHiringFeedResponse } | null = null;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

export function invalidateSaCompaniesCache(): void {
  cachedSaCompanies = null;
}

function stripHtmlTags(html: string): string {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<(?:br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&ndash;/gi, '–')
    .replace(/&mdash;/gi, '—')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function extractInternalLinks(html: string, baseUrl: string): string[] {
  const links = new Set<string>();
  const hrefRegex = /href=["']([^"'#]+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = hrefRegex.exec(html)) !== null) {
    const raw = match[1].trim();
    if (!raw || raw.startsWith('mailto:') || raw.startsWith('tel:') || raw.startsWith('javascript:')) continue;
    try {
      const resolved = new URL(raw, baseUrl);
      if (resolved.hostname.endsWith('phalabo.co.za') && resolved.pathname !== '/') {
        if (/service|product|solution|pricing|package|about|contact|training|consult|cv|web|recruit/i.test(resolved.pathname)) {
          links.add(resolved.toString());
        }
      }
    } catch {
      // Ignore malformed hrefs
    }
  }
  return Array.from(links).slice(0, 6);
}

const FALLBACK_PHALABO_CATALOG: Omit<PhalaboSolutionsCatalog, 'scrapedAt' | 'scrapeMode'> = {
  companyName: 'Phalabo Business Solutions',
  tagline: 'South African business consulting, digital systems, company compliance & talent enablement',
  sourceUrl: 'https://www.phalabo.co.za',
  contact: {
    website: 'https://www.phalabo.co.za',
    email: 'info@phalabo.co.za',
    location: 'South Africa',
  },
  offerings: [
    {
      id: 'phalabo-company-reg',
      name: 'CIPC Company Registration & Compliance Pack',
      category: 'Service',
      price: 'R850',
      billingCycle: 'Once-off',
      description: 'End-to-end private company (Pty) Ltd registration with CIPC name reservation, MOI, and initial share certificates.',
      highlights: ['CIPC Name Reservation', 'CoR14.3 Registration Certificate', 'Share Certificate Template'],
      url: 'https://www.phalabo.co.za',
    },
    {
      id: 'phalabo-bbee-affidavit',
      name: 'B-BBEE EME Affidavit & CSD Supplier Onboarding',
      category: 'Service',
      price: 'R450',
      billingCycle: 'Once-off',
      description: 'Compliant B-BBEE Exempt Micro Enterprise documentation and Central Supplier Database (CSD) registration assistance for tenders.',
      highlights: ['CSD Profile Setup', 'SBD Forms Preparation', 'Tax Clearance PIN Alignment'],
      url: 'https://www.phalabo.co.za',
    },
    {
      id: 'phalabo-website-dev',
      name: 'SME Business Website & Domain Setup',
      category: 'Product',
      price: 'R3,500',
      billingCycle: 'Once-off',
      description: 'Mobile-responsive South African business website with .co.za domain configuration, SSL security, and business email accounts.',
      highlights: ['.co.za Domain Setup', 'Up to 5 Custom Pages', 'WhatsApp & Inquiry Integration'],
      url: 'https://www.phalabo.co.za',
    },
    {
      id: 'phalabo-branding-kit',
      name: 'Corporate Identity, Logo & Company Profile Design',
      category: 'Product',
      price: 'R1,450',
      billingCycle: 'Once-off',
      description: 'Professional logo suite, letterhead, and tender-ready corporate profile PDF tailored for South African procurement teams.',
      highlights: ['Vector Logo Files', '10-Page Company Profile PDF', 'Branded Quotation & Invoice Deck'],
      url: 'https://www.phalabo.co.za',
    },
    {
      id: 'phalabo-payroll-tax',
      name: 'Monthly SME Bookkeeping, VAT & SARS Statutory Support',
      category: 'Service',
      price: 'R1,650',
      billingCycle: 'Per month',
      description: 'Ongoing monthly bookkeeping reconciliations, EMP201/UIF submissions, and CIPC annual return filings for growing businesses.',
      highlights: ['Monthly Financial Summary', 'SARS EMP201 & VAT201 Support', 'CIPC Annual Return Reminder'],
      url: 'https://www.phalabo.co.za',
    },
    {
      id: 'phalabo-spana-cv',
      name: 'Spana Career & CV Enablement Platform',
      category: 'Product',
      price: 'R9 – R19',
      billingCycle: 'Per pass / Annual profile',
      description: 'Phalabo’s flagship candidate career builder offering ATS-friendly CV passes, clean watermark-free document packs, and verified annual profiles.',
      highlights: ['R9 Buy Now (Progress Saved Using Cookies)', 'R15 Clean Docs + Certificate Merge', 'R19/yr Candidate Profile & Unlimited Downloads'],
      url: 'https://www.phalabo.co.za',
    },
  ],
};

function heuristicParsePhalaboOfferings(combinedText: string, pageUrl: string): PhalaboOffering[] {
  const lines = combinedText
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 4 && l.length < 280);

  const discovered: PhalaboOffering[] = [];
  const priceRegex = /\b(?:R|ZAR)\s?\d[\d,\s.]*(?:\s*(?:\/|\bper\b)\s*(?:mo|month|yr|year|once[- ]?off))?/i;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const hasServiceCue =
      priceRegex.test(line) ||
      /\b(solution|service|package|registration|compliance|website|consulting|hosting|design|payroll|branding|training)\b/i.test(line);

    if (!hasServiceCue) continue;
    if (line.length > 110) continue;

    const nextLine = lines[i + 1] || '';
    const priceMatch = line.match(priceRegex) || nextLine.match(priceRegex);
    const cleanName = line.replace(priceRegex, '').replace(/[|:–-]+$/g, '').trim();
    if (cleanName.length < 6 || discovered.some((d) => d.name.toLowerCase() === cleanName.toLowerCase())) {
      continue;
    }

    discovered.push({
      id: `phalabo-live-${discovered.length + 1}`,
      name: cleanName.slice(0, 90),
      category: /\b(package|website|system|kit|platform|product|software)\b/i.test(`${cleanName} ${nextLine}`)
        ? 'Product'
        : 'Service',
      price: priceMatch ? priceMatch[0].trim() : 'Custom Quote',
      description: nextLine && nextLine.length > 20 ? nextLine.slice(0, 220) : 'Business service offered by Phalabo Business Solutions.',
      highlights: [],
      url: pageUrl,
    });

    if (discovered.length >= 12) break;
  }

  return discovered;
}

export async function scrapePhalaboSolutions(forceRefresh = false): Promise<PhalaboSolutionsCatalog> {
  if (!forceRefresh && cachedPhalabo && Date.now() - cachedPhalabo.timestamp < CACHE_TTL_MS) {
    return cachedPhalabo.data;
  }

  const targetUrls = ['https://www.phalabo.co.za'];
  const fetchedTexts: Array<{ url: string; text: string }> = [];

  try {
    const rootRes = await fetch('https://www.phalabo.co.za', {
      signal: AbortSignal.timeout(9000),
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; SpanaCatalogBot/1.0; +https://www.phalabo.co.za)',
        Accept: 'text/html,application/xhtml+xml',
      },
    });

    if (rootRes.ok) {
      const rootHtml = await rootRes.text();
      const rootText = stripHtmlTags(rootHtml);
      if (rootText.length > 80) {
        fetchedTexts.push({ url: 'https://www.phalabo.co.za', text: rootText.slice(0, 12000) });
      }
      const subLinks = extractInternalLinks(rootHtml, 'https://www.phalabo.co.za');
      targetUrls.push(...subLinks);

      if (subLinks.length > 0) {
        const subResults = await Promise.allSettled(
          subLinks.map((u) =>
            fetch(u, {
              signal: AbortSignal.timeout(7000),
              headers: {
                'User-Agent': 'Mozilla/5.0 (compatible; SpanaCatalogBot/1.0)',
                Accept: 'text/html,application/xhtml+xml',
              },
            }).then(async (r) => (r.ok ? { url: u, text: stripHtmlTags(await r.text()).slice(0, 8000) } : null))
          )
        );
        for (const r of subResults) {
          if (r.status === 'fulfilled' && r.value && r.value.text.length > 80) {
            fetchedTexts.push(r.value);
          }
        }
      }
    }
  } catch {
    // External HTTP blocked or timeout — gracefully fall back below
  }

  const combinedText = fetchedTexts.map((p) => `--- PAGE: ${p.url} ---\n${p.text}`).join('\n\n').slice(0, 28000);

  if (combinedText.length > 150) {
    // Try AI structured extraction via Gemini first if key configured
    const ai = getSharedGeminiClient();
    if (ai) {
      try {
        const { response } = await generateContentWithQuotaGuard({
          ai,
          models: ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
          isBackground: true,
          buildRequest: () => ({
            contents: `Extract ALL services, products, solutions, and their ZAR pricing from the scraped website text of www.phalabo.co.za below. Only extract facts grounded in the text; if pricing is not stated for an item, put "Request Quote".\n\n${combinedText}`,
            config: {
              systemInstruction: 'You are a precise data extraction engine returning structured JSON for Phalabo Business Solutions.',
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  tagline: { type: Type.STRING },
                  email: { type: Type.STRING },
                  phone: { type: Type.STRING },
                  location: { type: Type.STRING },
                  offerings: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        name: { type: Type.STRING },
                        category: { type: Type.STRING },
                        price: { type: Type.STRING },
                        billingCycle: { type: Type.STRING },
                        description: { type: Type.STRING },
                        highlights: { type: Type.ARRAY, items: { type: Type.STRING } },
                        url: { type: Type.STRING },
                      },
                      required: ['name', 'category', 'price', 'description'],
                    },
                  },
                },
                required: ['offerings'],
              },
            },
          }),
        });
        if (!response) throw new Error('Quota paused');

        const parsed = JSON.parse((response.text || '{}').trim());
        if (Array.isArray(parsed.offerings) && parsed.offerings.length > 0) {
          const offerings: PhalaboOffering[] = parsed.offerings.map((o: any, idx: number) => ({
            id: `phalabo-ai-${idx + 1}`,
            name: String(o.name || 'Phalabo Service').trim(),
            category: /product/i.test(String(o.category)) ? 'Product' : 'Service',
            price: String(o.price || 'Request Quote').trim(),
            billingCycle: o.billingCycle ? String(o.billingCycle).trim() : undefined,
            description: String(o.description || '').trim(),
            highlights: Array.isArray(o.highlights) ? o.highlights.map(String).slice(0, 4) : [],
            url: String(o.url || 'https://www.phalabo.co.za'),
          }));

          const catalog: PhalaboSolutionsCatalog = {
            companyName: 'Phalabo Business Solutions',
            tagline: String(parsed.tagline || FALLBACK_PHALABO_CATALOG.tagline),
            sourceUrl: 'https://www.phalabo.co.za',
            scrapedAt: new Date().toISOString(),
            scrapeMode: 'live',
            contact: {
              website: 'https://www.phalabo.co.za',
              email: parsed.email || FALLBACK_PHALABO_CATALOG.contact.email,
              phone: parsed.phone || undefined,
              location: parsed.location || 'South Africa',
            },
            offerings,
          };
          cachedPhalabo = { timestamp: Date.now(), data: catalog };
          return catalog;
        }
      } catch {
        // Fall through to deterministic heuristic parse
      }
    }

    const heuristicItems = heuristicParsePhalaboOfferings(combinedText, 'https://www.phalabo.co.za');
    if (heuristicItems.length >= 2) {
      const catalog: PhalaboSolutionsCatalog = {
        ...FALLBACK_PHALABO_CATALOG,
        offerings: heuristicItems,
        scrapedAt: new Date().toISOString(),
        scrapeMode: 'live',
      };
      cachedPhalabo = { timestamp: Date.now(), data: catalog };
      return catalog;
    }
  }

  const fallbackResult: PhalaboSolutionsCatalog = {
    ...FALLBACK_PHALABO_CATALOG,
    scrapedAt: new Date().toISOString(),
    scrapeMode: 'fallback',
  };
  cachedPhalabo = { timestamp: Date.now(), data: fallbackResult };
  return fallbackResult;
}

const CURATED_SA_HIRING_AND_TRAINING: SouthAfricanCompanyFeedItem[] = [
  {
    id: 'sa-feed-yes4youth',
    companyName: 'YES4Youth (Youth Employment Service)',
    type: 'Training & Learnership',
    industry: 'Youth Placements & Work Readiness',
    province: 'National (All 9 Provinces)',
    city: 'Johannesburg / National',
    programmeTitle: '12-Month Funded Workplace Experience Programme',
    description: 'Connects unemployed South African youth aged 18–34 with corporate sponsors for 12 months of paid work experience across retail, banking, logistics, and digital.',
    eligibility: 'SA Citizen aged 18–34 · Valid SA ID · Matric / TVET',
    stipendOrSalary: 'R4,800 – R7,500 / month stipend',
    applicationUrl: 'https://www.yes4youth.co.za',
    sourceName: 'YES4Youth Portal',
    updatedAt: 'Active Now',
  },
  {
    id: 'sa-feed-sayouth',
    companyName: 'SA Youth / Harambee Youth Employment Accelerator',
    type: 'Training & Learnership',
    industry: 'BPO, Retail & Entry-Level Placements',
    province: 'National (All 9 Provinces)',
    city: 'Cape Town / Durban / Johannesburg',
    programmeTitle: 'Zero-Data Entry-Level Work & Work-Readiness Training',
    description: 'Zero-rated portal connecting young work seekers to retail cashiers, call centre agents, warehousing, and SETA learnership opportunities nationwide.',
    eligibility: 'South Africans aged 18–35 · Grade 10 to Matric',
    stipendOrSalary: 'R5,000 – R9,500 / month',
    applicationUrl: 'https://sayouth.mobi',
    sourceName: 'SA Youth',
    updatedAt: 'Active Now',
  },
  {
    id: 'sa-feed-shoprite',
    companyName: 'Shoprite Holdings (Checkers / Usave / Shoprite)',
    type: 'Hiring',
    industry: 'Retail & Supply Chain',
    province: 'Gauteng, Western Cape, KZN & National',
    city: 'Brackenfell / Centurion / Nationwide',
    programmeTitle: 'Store Till Operators, Packers, Bakers & Retail Learnerships',
    description: 'Ongoing store-level hiring for frontline cashiers, perishable clerks, warehouse pickers, and funded Youth Employment Service (YES) store trainees.',
    eligibility: 'Grade 10–12 / Matric · South African ID',
    stipendOrSalary: 'R5,600 – R8,400 / month',
    applicationUrl: 'https://www.shopriteholdings.co.za/careers.html',
    sourceName: 'Shoprite Careers',
    updatedAt: 'Hiring Now',
  },
  {
    id: 'sa-feed-click',
    companyName: 'Clicks Group South Africa',
    type: 'Training & Learnership',
    industry: 'Pharmacy & Health Retail',
    province: 'Western Cape, Gauteng, KZN & Eastern Cape',
    city: 'Cape Town / Johannesburg / Durban',
    programmeTitle: 'HWSETA Learner Basic Pharmacist Assistant & Store Trainee Intake',
    description: 'Accredited pharmacy assistant training and retail customer advisor roles across Clicks retail stores and United Pharmaceutical Distributors.',
    eligibility: 'Matric (Grade 12) with Maths or Maths Lit & Physical/Life Science',
    stipendOrSalary: 'R5,500 – R8,800 / month',
    applicationUrl: 'https://www.clicksgroup.co.za/careers',
    sourceName: 'Clicks Careers',
    updatedAt: 'Active Now',
  },
  {
    id: 'sa-feed-dpsa',
    companyName: 'South African Public Service (DPSA National & Provincial)',
    type: 'Hiring',
    industry: 'Public Service & Administration',
    province: 'National (All 9 Provinces)',
    city: 'Pretoria & Provincial Capitals',
    programmeTitle: 'Salary Level 2–6 General Workers, Porters & Registry Clerks + Public Internships',
    description: 'Weekly official Public Service Vacancy Circular featuring permanent entry-level government administration, hospital support, and graduate internships.',
    eligibility: 'Grade 10 to Matric / National Diploma · Z83 Application Form',
    stipendOrSalary: 'R12,600 – R21,200 / month (DPSA Scales)',
    applicationUrl: 'https://www.dpsa.gov.za/vacancy-circular/',
    sourceName: 'DPSA Circular',
    updatedAt: 'Updated Weekly',
  },
  {
    id: 'sa-feed-capitec',
    companyName: 'Capitec Bank South Africa',
    type: 'Hiring',
    industry: 'Banking & Financial Services',
    province: 'Gauteng, Western Cape, KZN, Limpopo & National',
    city: 'Stellenbosch / Nationwide Branches',
    programmeTitle: 'Service Consultants, ATM Assistants & Branch Bank Learnerships',
    description: 'Frontline client-facing service consultant roles across South African malls and branches—no prior banking degree required with full paid academy training.',
    eligibility: 'Grade 12 / Matric · Clear credit & criminal record',
    stipendOrSalary: 'R9,500 – R14,500 / month',
    applicationUrl: 'https://www.capitecbank.co.za/careers/',
    sourceName: 'Capitec Careers',
    updatedAt: 'Hiring Now',
  },
  {
    id: 'sa-feed-mtn-youth',
    companyName: 'MTN SA Foundation & MICT SETA Partners',
    type: 'Training & Learnership',
    industry: 'Tech & Telecoms',
    province: 'Gauteng, Western Cape & KZN',
    city: 'Fairland / Cape Town / Durban',
    programmeTitle: 'Digital Skills, Cloud & Fibre Technician Youth Training',
    description: 'Hands-on ICT support, fibre installation, and cloud engineering readiness training linked to MICT SETA partner placements.',
    eligibility: 'Matric / TVET NCV Level 4 / N+ or A+ interest',
    stipendOrSalary: 'R5,800 – R8,500 / month stipend',
    applicationUrl: 'https://www.mict.org.za',
    sourceName: 'MICT SETA',
    updatedAt: 'Active Now',
  },
  {
    id: 'sa-feed-transnet',
    companyName: 'Transnet SOC Ltd (Apprenticeship & YPT Intake)',
    type: 'Training & Learnership',
    industry: 'Logistics, Rail & Engineering Trades',
    province: 'KZN, Gauteng, Eastern Cape & Western Cape',
    city: 'Durban / Johannesburg / Gqeberha / Saldanha',
    programmeTitle: 'Artisan Apprenticeships (Electrical, Diesel Fitter, Welder) & Trainee Train Assistants',
    description: 'Structured technical apprenticeships at Transnet Engineering depots and port logistics training centres.',
    eligibility: 'N2/N3 Engineering or Grade 12 with Maths & Physical Science',
    stipendOrSalary: 'R6,500 – R10,500 / month allowance',
    applicationUrl: 'https://www.transnet.net/Careers/Pages/Careers.aspx',
    sourceName: 'Transnet Careers',
    updatedAt: 'Active Now',
  },
  {
    id: 'sa-feed-webhelp',
    companyName: 'Concentrix / Webhelp South Africa',
    type: 'Hiring',
    industry: 'BPO & Global Customer Service',
    province: 'Western Cape, KZN & Gauteng',
    city: 'Cape Town / Durban / Johannesburg',
    programmeTitle: 'Entry-Level Customer Experience Advisors (Paid Training)',
    description: 'High-volume hiring for English-speaking customer service and tech support advisors with transport support and full paid induction.',
    eligibility: 'Grade 12 / Matric or NQF 4 · Clear English speech',
    stipendOrSalary: 'R8,500 – R13,500 / month',
    applicationUrl: 'https://jobs.concentrix.com',
    sourceName: 'Concentrix SA',
    updatedAt: 'Hiring Now',
  },
  {
    id: 'sa-feed-picknpay',
    companyName: 'Pick n Pay & Boxer Superstores',
    type: 'Hiring',
    industry: 'Retail & FMCG Distribution',
    province: 'National (All 9 Provinces)',
    city: 'Johannesburg / Polokwane / East London / Cape Town',
    programmeTitle: 'Trainee Store Managers, Cashiers, Bakery Hands & DC Pickers',
    description: 'Continuous branch and distribution centre recruitment including W&RSETA retail operations learnerships across Boxer and Pick n Pay.',
    eligibility: 'Grade 10–12 / Matric',
    stipendOrSalary: 'R5,500 – R8,500 / month',
    applicationUrl: 'https://www.pnp.co.za/careers',
    sourceName: 'Pick n Pay Careers',
    updatedAt: 'Hiring Now',
  },
  {
    id: 'sa-feed-mersema',
    companyName: 'MERSETA & ArcelorMittal / Automotive Artisans SA',
    type: 'Training & Learnership',
    industry: 'Manufacturing & Artisan Trades',
    province: 'Gauteng, Eastern Cape & Mpumalanga',
    city: 'Vanderbijlpark / Gqeberha / Witbank',
    programmeTitle: 'Accredited Millwright, Boilermaker & Motor Mechanic Learnerships',
    description: 'Industry-funded trade test preparation pathways across automotive plants and heavy fabrication workshops.',
    eligibility: 'N2+ Technical Certificate or Technical Matric',
    stipendOrSalary: 'R6,000 – R9,200 / month',
    applicationUrl: 'https://www.merseta.org.za',
    sourceName: 'MERSETA Portal',
    updatedAt: 'Active Now',
  },
  {
    id: 'sa-feed-fnb',
    companyName: 'FirstRand / FNB Youth & Learnership Programmes',
    type: 'Training & Learnership',
    industry: 'Banking & Digital Finance',
    province: 'Gauteng, Western Cape & KZN',
    city: 'Johannesburg / Cape Town / Umhlanga',
    programmeTitle: 'BANKSETA Learnerships & Entry-Level Client Service Roles',
    description: 'Annual youth banking learnerships and entry-level digital support pathways preparing candidates for permanent banking careers.',
    eligibility: 'SA Youth · Matric or BCom/IT Diploma',
    stipendOrSalary: 'R6,500 – R11,000 / month',
    applicationUrl: 'https://www.fnb.co.za/careers/',
    sourceName: 'FNB Careers',
    updatedAt: 'Active Now',
  },
];

function normalizeStatedClosingDate(rawDate?: unknown, fallbackText?: string): string | undefined {
  const candidates: string[] = [];
  if (typeof rawDate === 'string' && rawDate.trim()) {
    candidates.push(rawDate.trim());
  }
  if (fallbackText) {
    const match = fallbackText.match(
      /(?:closing\s+date|closes\s+on|closes|application\s+deadline|deadline)[:\s-]+(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}\s+[A-Za-z]{3,12}\s+\d{4}|[A-Za-z]{3,12}\s+\d{1,2},?\s+\d{4})/i
    );
    if (match?.[1]) {
      candidates.push(match[1].trim());
    }
  }

  for (const cand of candidates) {
    if (/^(open|ongoing|continuous|rolling|tba|tbd|n\/a|none|not\s+stated|unknown)$/i.test(cand)) {
      continue;
    }
    const isoMatch = cand.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (isoMatch) {
      const yyyy = isoMatch[1];
      const mm = isoMatch[2].padStart(2, '0');
      const dd = isoMatch[3].padStart(2, '0');
      const parsed = new Date(`${yyyy}-${mm}-${dd}T12:00:00Z`);
      if (!Number.isNaN(parsed.getTime())) {
        return `${yyyy}-${mm}-${dd}`;
      }
    }
    const parsed = new Date(cand);
    if (!Number.isNaN(parsed.getTime()) && parsed.getUTCFullYear() >= 2024) {
      return parsed.toISOString().slice(0, 10);
    }
  }

  return undefined;
}

function enrichExploreFeedItem(item: SouthAfricanCompanyFeedItem): SouthAfricanCompanyFeedItem {
  const fullJobTitle = String(item.fullJobTitle || item.programmeTitle || '').trim();
  const isTraining = item.type === 'Training & Learnership';
  const corpus = `${fullJobTitle} ${item.description} ${item.eligibility} ${item.industry}`;
  const workType: 'On-site' | 'Hybrid' | 'Remote' =
    item.workType ||
    (/\bremote\b/i.test(`${item.province} ${item.city} ${fullJobTitle}`)
      ? 'Remote'
      : /\bhybrid\b/i.test(corpus)
      ? 'Hybrid'
      : 'On-site');
  const employmentType =
    item.employmentType ||
    (isTraining && /\b(learnership|internship|apprenticeship|graduate\s+(?:programme|program))\b/i.test(corpus)
      ? 'Learnership / Internship'
      : 'Not specified');

  const llmDeduced =
    item.deducedRequirements
      ? {
          ...item.deducedRequirements,
          fullJobTitle: item.deducedRequirements.fullJobTitle || fullJobTitle,
        }
      : undefined;

  const sal = extractSalaryIntelligence({
    rawSalary: item.stipendOrSalary,
    plainDesc: item.description,
    title: fullJobTitle,
    industry: item.industry,
    city: item.city,
    actualFunctionalRole: llmDeduced?.actualFunctionalRole,
  });

  const detExtracted = extractStructuredVacancyDetails({
    title: fullJobTitle,
    descriptionHtmlOrText: item.description,
    requirementsHtmlOrText: [item.eligibility, ...(Array.isArray(item.requirements) ? item.requirements : [])]
      .filter(Boolean)
      .join('\n'),
  });

  const explicitSkills = Array.isArray(item.skills) ? item.skills.filter(Boolean).slice(0, 6) : [];
  const combinedSkills = Array.from(
    new Set([
      ...(Array.isArray(llmDeduced?.skillsRequired) ? llmDeduced.skillsRequired : []),
      ...explicitSkills,
      ...(Array.isArray(detExtracted.skills) ? detExtracted.skills : []),
      ...(Array.isArray(llmDeduced?.domainCompetencies) ? llmDeduced.domainCompetencies : []),
    ])
  )
    .filter(Boolean)
    .slice(0, 6);

  const combinedCertifications = Array.from(
    new Set([
      ...(Array.isArray(llmDeduced?.certificationsAndTraining) ? llmDeduced.certificationsAndTraining : []),
      ...(Array.isArray(llmDeduced?.professionalRegistrations) ? llmDeduced.professionalRegistrations : []),
    ])
  )
    .filter(Boolean)
    .slice(0, 5);

  const VAGUE_MIN_QUAL_RE = /^(?:unclear|not\s+specified|relevant\s+qualification|matric\s*\/\s*relevant\s+qualification|see\s+deduced\s+requirements|see\s+official|requirements\s+specified\s+below|n\/a|none|diploma|degree)$/i;
  const candidateEdu = [
    llmDeduced?.minimumQualification,
    llmDeduced?.academic?.[0]?.concise_label,
    llmDeduced?.academic?.[0]?.qualification_name,
    item.minimumQualification,
    detExtracted.minimumQualification,
    !VAGUE_MIN_QUAL_RE.test(String(item.educationRequired || '').trim()) ? item.educationRequired : '',
    !VAGUE_MIN_QUAL_RE.test(String(detExtracted.educationRequired || '').trim()) ? detExtracted.educationRequired : '',
  ]
    .map((s) => String(s || '').trim())
    .find((s) => Boolean(s) && !VAGUE_MIN_QUAL_RE.test(s));

  const inferredDiscipline = inferSpecificDisciplineLabel(`${item.industry} ${item.description}`, fullJobTitle);
  const resolvedMinimumQualification =
    candidateEdu ||
    (isTraining
      ? inferredDiscipline
        ? `Matric (Grade 12 / NSC) — ${inferredDiscipline} Learnership / Internship`
        : 'Matric (Grade 12 / NSC)'
      : item.eligibility && !VAGUE_MIN_QUAL_RE.test(item.eligibility.trim())
      ? item.eligibility.trim()
      : '');

  const rawEnriched: SouthAfricanCompanyFeedItem = {
    ...item,
    fullJobTitle,
    workType,
    employmentType,
    minimumQualification: resolvedMinimumQualification,
    educationRequired:
      item.educationRequired && !VAGUE_MIN_QUAL_RE.test(item.educationRequired.trim())
        ? item.educationRequired
        : resolvedMinimumQualification,
    experienceRequired:
      item.experienceRequired ||
      llmDeduced?.experienceLevel ||
      (!VAGUE_MIN_QUAL_RE.test(String(detExtracted.experienceRequired || '').trim())
        ? detExtracted.experienceRequired
        : undefined),
    skills: combinedSkills,
    certifications: combinedCertifications,
    aptitudes: Array.isArray(llmDeduced?.aptitudes) ? llmDeduced.aptitudes : [],
    requirements:
      Array.isArray(item.requirements) && item.requirements.length > 0
        ? item.requirements
        : detExtracted.requirements.length > 0
        ? detExtracted.requirements
        : item.eligibility
        ? item.eligibility.split(/\s*[·•]\s*/).map((s) => s.trim()).filter(Boolean)
        : [],
    responsibilities:
      Array.isArray(item.responsibilities) && item.responsibilities.length > 0
        ? item.responsibilities
        : detExtracted.responsibilities,
    stipendOrSalary: sal.showSalaryOnListing ? sal.verifiedSalaryDisplay || item.stipendOrSalary : '',
    salaryVerificationStatus: sal.salaryVerificationStatus,
    showSalaryOnListing: sal.showSalaryOnListing,
    verifiedSalaryDisplay: sal.verifiedSalaryDisplay,
    salaryFilterMonthlyZar: sal.salaryFilterMonthlyZar,
    salaryFilterBadgeLabel: sal.salaryFilterBadgeLabel,
    deducedRequirements: llmDeduced
      ? {
          ...llmDeduced,
          minimumQualification: llmDeduced.minimumQualification || resolvedMinimumQualification,
        }
      : undefined,
    actualFunctionalRole: llmDeduced?.actualFunctionalRole,
    roleTwistDetected: llmDeduced?.roleTwistDetected,
  };

  if (hasStoredCompleteDeduction(rawEnriched)) {
    return rawEnriched;
  }
  const built = buildDeterministicDeducedBundleForVacancy(rawEnriched);
  return {
    ...rawEnriched,
    minimumQualification: built.minimumQualification,
    educationRequired: rawEnriched.educationRequired || built.educationRequired,
    skills: built.skills.length > 0 ? built.skills : rawEnriched.skills,
    deducedRequirements: built.deducedRequirements,
    actualFunctionalRole: built.actualFunctionalRole,
    roleTwistDetected: built.roleTwistDetected,
  };
}

export function applyDeductionToCachedSaCompanies(
  cacheKey: string,
  bundle: DeducedRequirementsBundle,
  sourceItem?: Record<string, any>
): void {
  if (!cachedSaCompanies?.data?.items) return;
  const sourceId = sourceItem?.id ? String(sourceItem.id).replace(/^apply-/, '') : '';
  cachedSaCompanies.data.items = cachedSaCompanies.data.items.map((item) => {
    const itemId = String(item.id || '').replace(/^apply-/, '');
    if (
      (sourceId && itemId === sourceId) ||
      buildExploreDeductionCacheKey(item) === cacheKey
    ) {
      return applyDeducedRequirementsToExploreItem(item, bundle);
    }
    return item;
  });
}

export async function fetchSouthAfricanHiringAndTraining(
  _forceRefresh = false
): Promise<SouthAfricanHiringFeedResponse> {
  if (isVacancyFeedCleared()) {
    cachedSaCompanies = null;
    return {
      items: [],
      fetchedAt: new Date().toISOString(),
      scrapeMode: 'hybrid',
      groundingUrls: [],
    };
  }

  const hydrated = await hydrateScrapedVacanciesStore();
  const portalSnap = getCachedPortalScraperSnapshot();
  const postings = hydrated.length > 0 ? hydrated : portalSnap.postings;
  const portalExploreItems = convertPortalPostingsToExploreItems(postings);

  const payload: SouthAfricanHiringFeedResponse = {
    items: portalExploreItems,
    fetchedAt: portalSnap.fetchedAt || new Date().toISOString(),
    scrapeMode: 'live',
    groundingUrls: [],
  };

  cachedSaCompanies = { timestamp: Date.now(), data: payload };
  return payload;
}
