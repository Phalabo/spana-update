/**
 * Structured extractor focused on South African job requirements, qualifications,
 * eligibility, certifications, licences, and skills from raw ATS/job-board HTML or text.
 * If real qualifications or requirements are missing/unclear in the source posting,
 * explicitly flags `qualificationsUnclear: true` and `educationRequired: 'Unclear'`
 * so the matching engine marks the match as inaccurate rather than guessing.
 */
import {
  distillToConciseBullet,
  extractHeadingRequirementSentences,
  extractVacancyStructuredSections,
  PARSE_ADVANTAGEOUS_HEADING_RE,
  PARSE_EXIT_HEADING_RE,
  PARSE_REQUIREMENT_HEADING_RE,
  splitCandidateClauses,
  splitParagraphIntoSentences,
  stripPostAndSalaryGrades,
  stripUnmatchedParentheses,
  type VacancyStructuredSections,
} from '../../src/utils/qualificationHierarchy.ts';

export interface DeducedAcademicQualification {
  qualification_name: string;
  concise_label?: string;
  nqf_level: string;
  priority: 'Essential' | 'Advantageous';
  confidence: 'high' | 'medium' | 'low';
  deduction_rationale: string;
  offering_institutions?: string[];
  matched_institution?: string;
  qualification_url?: string | null;
  institution_url_verified?: boolean;
  covers_combined_requirements?: boolean;
  alternative_pathway?: string;
}

export interface ExploreGuidedSteps {
  step1: {
    verbatimTitle: string;
    actualJobTitle: string;
    alternativePhrasings: string[];
    rationale: string;
  };
  step2: {
    confirmedProfessionalTitle: string;
    confirmationStatus:
      | 'Confirmed by Job Details'
      | 'Refined Using Job Details'
      | 'Title-Led (Limited Body Detail)';
    experienceLevelTag: string;
    experienceLevelDetail: string;
    formattedAnswer: string;
    rationale: string;
  };
  step3: {
    educationLevel: string;
    nqfLevel: string;
    formattedAnswer: string;
    rationale: string;
  };
  step4: {
    decidedQualifications: string[];
    rationale: string;
    matchedInstitutions?: Array<{
      qualification: string;
      institution: string;
      qualificationUrl: string | null;
    }>;
  };
}

export interface DeducedRequirementsBundle {
  fullJobTitle?: string;
  minimumQualification?: string;
  alternativePhrasings?: string[];
  titleImpliedRole?: string;
  deductionConfirmationStatus?:
    | 'Confirmed by Job Details'
    | 'Refined Using Job Details'
    | 'Title-Led (Limited Body Detail)';
  weighingRationale?: string;
  matchConfidence?: 'high' | 'medium' | 'low';
  confidenceScore?: number;
  deductionSource?: 'llm' | 'deterministic';
  saInstitutionUrlsAttempted?: boolean;
  guidedSteps?: ExploreGuidedSteps;
  actualFunctionalRole: string;
  roleTwistDetected: boolean;
  academic: DeducedAcademicQualification[];
  professionalRegistrations: string[];
  experienceLevel: string;
  domainCompetencies: string[];
  skillsRequired?: string[];
  certificationsAndTraining?: string[];
  aptitudes?: string[];
  structuredSections?: VacancyStructuredSections;
}

export interface SalaryIntelligence {
  salaryVerificationStatus: 'Verified' | 'Estimated';
  showSalaryOnListing: boolean;
  verifiedSalaryDisplay: string | null;
  salaryFilterMonthlyZar: number;
  salaryFilterBadgeLabel: 'Verified' | 'Estimated';
}

export interface ExtractedVacancyDetails {
  educationRequired: string;
  minimumQualification?: string;
  experienceRequired: string;
  licenseRequired?: string;
  requirements: string[];
  responsibilities: string[];
  skills: string[];
  qualificationsUnclear: boolean;
  unclearReason?: string;
  deducedRequirements?: DeducedRequirementsBundle;
  structuredSections?: VacancyStructuredSections;
}

export function decodeHtmlEntities(input: string): string {
  let out = String(input || '');
  for (let pass = 0; pass < 2; pass++) {
    const next = out
      .replace(/&#(\d+);/g, (_m, dec) => {
        const code = parseInt(dec, 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : '';
      })
      .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
        const code = parseInt(hex, 16);
        return Number.isFinite(code) ? String.fromCodePoint(code) : '';
      })
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&apos;|&rsquo;|&lsquo;/gi, "'")
      .replace(/&ldquo;|&rdquo;/gi, '"')
      .replace(/&ndash;|&mdash;/gi, '–')
      .replace(/&hellip;/gi, '...')
      .replace(/&bull;|&middot;/gi, '•');
    if (next === out) break;
    out = next;
  }
  return out;
}

export function cleanPlainTextPreserveLines(htmlOrText: string): string {
  if (!htmlOrText) return '';
  const decoded = decodeHtmlEntities(htmlOrText);
  return decoded
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<img[^>]*>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h1|h2|h3|h4|h5|h6|tr|section|article)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/(^|\n|[.?!:;])\s*([•▪►])\s*/g, '$1\n• ')
    .replace(/([^\n])\s+([•▪►])\s+/g, '$1\n• ')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const REQUIREMENT_SECTION_HEADING_RE = PARSE_REQUIREMENT_HEADING_RE;

const ADVANTAGEOUS_SECTION_HEADING_RE = PARSE_ADVANTAGEOUS_HEADING_RE;

const RESPONSIBILITY_SECTION_HEADING_RE =
  /^(?:key\s+|main\s+|primary\s+|core\s+|role\s+)?(?:responsibilities|duties|what\s+you(?:'ll|\s+will)\s+do|day[- ]to[- ]day|your\s+(?:mission|role|impact|day)|key\s+deliverables|key\s+performance\s+areas|kpas?|accountabilities|job\s+purpose|overview|about\s+the\s+(?:role|job|position))\s*:?$/i;

const OTHER_SECTION_HEADING_RE = PARSE_EXIT_HEADING_RE;

const GENERIC_PLACEHOLDER_RE =
  /^(?:open the official|click apply|check (?:role|qualifications|official)|apply directly|view complete|review (?:full|the complete)|south africa eligible|valid south african work authorization)/i;

const SANC_ENTITY_RE =
  /\bsanc\b|\bsouth\s+african?\s+nursing\s+council\b|\b(?:government\s+notice|gn|reg(?:ulation)?)\s*\.?\s*r?425\b|\br\.?425\b/i;

const HPCSA_ENTITY_RE =
  /\bhpcsa\b|\bhealth\s+professions\s+council(?:\s+of\s+south\s+africa)?\b/i;

const SAPC_ENTITY_RE =
  /\bsapc\b|\bsouth\s+african?\s+pharmacy\s+council\b/i;

const ECSA_ENTITY_RE =
  /\becsa\b|\bpr\.?\s*eng\b|\bpr\.?\s*tech(?:\s*eng)?\b|\bengineering\s+council(?:\s+of\s+south\s+africa)?\b/i;

const SACE_ENTITY_RE =
  /\bsace\b|\bsouth\s+african?\s+council\s+for\s+educators\b/i;

const PSIRA_ENTITY_RE =
  /\bpsira\b|\bprivate\s+security\s+industry\s+regulatory\s+authority\b/i;

const LPC_ENTITY_RE =
  /\badmitted\s+attorney\b|\blpc\b|\blegal\s+practice\s+council\b/i;

const QUALIFICATION_EVIDENCE_RE =
  /\b(matric|grade\s*1[0-2]|nsc|senior certificate|abet|nqf\s*(?:level\s*)?[1-9]|nated|n[1-6]\b|ncv(?:\s*level)?\s*[2-4]|higher certificate|national diploma|ndip|diploma|bachelor|bcom|b\.?com|bsc|b\.?sc|beng|b\.?eng|btech|ba\b|llb|honours|hons|masters|mba|msc|mcom|phd|doctorate|pgdip|ca\s*\(sa\)|saica|cima|acca|icb|psira|private\s+security\s+industry\s+regulatory\s+authority|prdp|code\s*(?:8|10|14|b|eb|c1|ec)|driver'?s?\s*licen[cs]e|samtrac|comsoc|ohsa|hira|first aid|firefighting|red seal|trade test|artisan|wireman|sanc|south\s+african?\s+nursing\s+council|government\s+notice\s*r?425|r\.?425|nursing\s+management|health\s+service\s+management|hpcsa|health\s+professions\s+council|sapc|south\s+african?\s+pharmacy\s+council|ecsa|engineering\s+council|sace|pr\.?\s*eng|sacpcmp|lpc|legal\s+practice\s+council|admitted\s+attorney|sacap|fais|re5|re1|comptia|a\+|network\+|aws|azure|ccna|cissp|icd-10|sage|pastel|sap|ms\s*excel|microsoft\s*(?:office|excel|365)|certified|certification|accredited|degreed|degree|tertiary|qualification|qualified|registered\s+(?:nurse|pharmacist|accountant|engineer|electrician|with)|after\s+registration|proven\s+(?:track\s+record|experience)|hands[- ]on\s+experience|years?\s+(?:of\s+)?(?:[a-z]+\s+){0,4}experience|proficiency\s+in|fluency\s+in|experience\s+(?:in|with|using))\b/i;

const SKILL_TERM_CATALOG: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\btypescript\b/i, label: 'TypeScript' },
  { pattern: /\bjavascript\b/i, label: 'JavaScript' },
  { pattern: /\breact(?:\.js)?\b/i, label: 'React' },
  { pattern: /\bnode\.?js\b/i, label: 'Node.js' },
  { pattern: /\bpython\b/i, label: 'Python' },
  { pattern: /\bjava\b/i, label: 'Java' },
  { pattern: /\bc#|dotnet|\.net\b/i, label: 'C# / .NET' },
  { pattern: /\bgolang|\bgo\b/i, label: 'Go' },
  { pattern: /\bsql|postgresql|mysql|mssql\b/i, label: 'SQL' },
  { pattern: /\baws|amazon web services\b/i, label: 'AWS' },
  { pattern: /\bazure\b/i, label: 'Microsoft Azure' },
  { pattern: /\bgcp|google cloud\b/i, label: 'Google Cloud' },
  { pattern: /\bdocker|kubernetes\b/i, label: 'Docker & Kubernetes' },
  { pattern: /\bgraphql|rest(?:ful)?\s*apis?\b|\bweb\s*apis?\b/i, label: 'APIs' },
  { pattern: /\bci\/?cd|devops\b/i, label: 'CI/CD' },
  { pattern: /\bcyber\s*security|infosec|soc\b/i, label: 'Cybersecurity' },
  { pattern: /\bcomptia|a\+|network\+|helpdesk|service\s*desk|active directory\b/i, label: 'IT Support & Networking' },
  { pattern: /\bmicrosoft\s*excel|\bexcel\b/i, label: 'Microsoft Excel' },
  { pattern: /\bmicrosoft\s*word|\bms\s*word\b/i, label: 'Microsoft Word' },
  { pattern: /\bmicrosoft\s*(?:office|365)|ms\s*office\b/i, label: 'Microsoft 365' },
  { pattern: /\brecords?\s*management\b|\bfiling(?:\s+system)?\b|\bfile\s*plan\b|\bregistry(?:\s+services|\s+operations|\s+system|\s+clerk|\s+office)?\b/i, label: 'Records & Filing Management' },
  { pattern: /\bsage\b|\bpastel\b/i, label: 'Sage Pastel' },
  { pattern: /\bsap\b/i, label: 'SAP' },
  { pattern: /\bifrs|gaap\b/i, label: 'IFRS Accounting' },
  { pattern: /\bbookkeep|reconcil|creditors|debtors|general ledger\b/i, label: 'Bookkeeping & Reconciliations' },
  { pattern: /\bvat\s*201|sars|taxation|\btax\b/i, label: 'SARS & VAT Compliance' },
  { pattern: /\bpayroll\b/i, label: 'Payroll Administration' },
  { pattern: /\b(?:internal|external)?\s*audit(?:ing)?\b/i, label: 'Auditing' },
  { pattern: /\bfinancial\s*(?:reporting|analysis|modeling|management)\b/i, label: 'Financial Reporting' },
  { pattern: /\baml\b|\bkyc\b|\bfica\b|\bpopia\b|\bcompliance\b/i, label: 'Regulatory & POPIA Compliance' },
  { pattern: /\bfais\b|\bre5\b|\bre1\b|underwriting|claims\b/i, label: 'Insurance & FAIS' },
  { pattern: /\brisk\s*management\b/i, label: 'Risk Management' },
  { pattern: /\bsamtrac|comsoc|ohsa|hira|sheq|health\s*(?:&|and)\s*safety\b/i, label: 'OHSA / SHEQ Safety' },
  { pattern: /\bfirst\s*aid|firefighting\b/i, label: 'First Aid & Emergency Safety' },
  { pattern: /\bpsira|\bcctv\b|security\s*guard(?:ing)?|security\s*patrol\b/i, label: 'PSIRA Security Operations' },
  { pattern: /\bforklift|reach truck|pallet jack\b/i, label: 'Forklift & Warehouse Equipment' },
  { pattern: /\bwarehouse|inventory|stock\s*(?:take|control|counting)|despatch|dispatch\b/i, label: 'Inventory & Warehouse Control' },
  { pattern: /\blogistics|supply\s*chain|fleet|procurement\b/i, label: 'Logistics & Supply Chain' },
  { pattern: /\bprdp|code\s*(?:8|10|14)|driver'?s?\s*licen[cs]e\b/i, label: 'Licensed Commercial Driving' },
  { pattern: /\bpos\b|\btill\b|cashier|cash handling|merchandising|planogram\b/i, label: 'Retail POS & Merchandising' },
  { pattern: /\bcustomer\s*(?:service|support|care|experience)|cx\b|call\s*centre\b/i, label: 'Customer Service' },
  { pattern: /\bb2b|sales|business development|account management|crm|salesforce|hubspot\b/i, label: 'Sales & Account Management' },
  { pattern: /\bred\s*seal|trade\s*test|millwright|electrician|boilermaker|welding|fitting|plumber\b/i, label: 'Artisan & Trade Practice' },
  { pattern: /\bfibre|splicing|otdr|working at heights\b/i, label: 'Fibre & Working at Heights' },
  { pattern: /\b(nursing\s+management|health\s+service\s+management|nursing\s+administration|clinical\s+governance|unit\s+management)\b/i, label: 'Nursing & Health Service Management' },
  { pattern: /\bsanc\b|\bsouth\s+african?\s+nursing\s+council\b|\bgovernment\s+notice\s*r?425\b|\br\.?425\b|\bhpcsa\b|\bhealth\s+professions\s+council\b|\bsapc\b|\bicd-10\b|\bnursing\b|\bclinical\b|\bpatient\s*care\b|\btriage\b|\bprofessional\s+nurse\b/i, label: 'Healthcare & Clinical Care' },
  { pattern: /\bproject\s*management|agile|scrum|jira|stakeholder\b/i, label: 'Project Management' },
  { pattern: /\bautocad\b/i, label: 'AutoCAD' },
  { pattern: /\bcivil\s*3d\b/i, label: 'Civil 3D' },
  { pattern: /\brevit\b|\bbim\b/i, label: 'Revit / BIM' },
  { pattern: /\bgis\b|\barcgis\b|\bqgis\b/i, label: 'GIS Mapping' },
  { pattern: /\broad\s*design|highway\s*design|pavement|stormwater|sanral\b/i, label: 'Road & Civil Infrastructure' },
  { pattern: /\bstructural\s*(?:design|engineering|analysis)\b/i, label: 'Structural Engineering' },
  { pattern: /\bquantity\s*survey|boq\b|bill\s+of\s+quantities|tendering|cost\s+estimat/i, label: 'Quantity Surveying & Estimating' },
  { pattern: /\bscada\b|\bplc\b|\binstrumentation\b|\bswitchgear\b/i, label: 'PLC / SCADA & Electrical Control' },
  { pattern: /\bsolidworks|cad\b|engineering\s*drawing/i, label: 'CAD & Technical Drawing' },
  { pattern: /\bmining|ventilation|rock\s*mechanics|blasting|opencast|underground\b/i, label: 'Mining Operations' },
  { pattern: /\blaboratory|iso\s*17025|quality\s*(?:assurance|control)|qa\/qc\b/i, label: 'Quality Assurance & Testing' },
  { pattern: /\brecruitment|onboarding|ccma|bcea|lra\b|employee\s*relations|hris\b/i, label: 'HR & Labour Relations' },
  { pattern: /\bdrafting\s*contracts|litigation|conveyancing|legal\s*research\b/i, label: 'Legal Drafting & Compliance' },
  { pattern: /\bseo\b|\bgoogle\s*ads\b|\bsocial\s*media(?!\s*(?:check|checks|vetting|screening|verification|background|profile\s+check))\b|\bcontent\s*marketing\b|\bcopywriting\b/i, label: 'Digital Marketing' },
  { pattern: /\bdata\s*(?:analysis|analytics|entry|captur)|power\s*bi|tableau\b/i, label: 'Data Analysis & Reporting' },
  { pattern: /\bcommunication|report writing|team leadership|problem solving\b/i, label: 'Communication & Reporting' },
];

function extractLicenseRequirement(text: string): string | undefined {
  const s = text || '';
  const matches: string[] = [];
  if (/\bcode\s*14\b/i.test(s)) matches.push('Code 14 Heavy Vehicle Licence');
  else if (/\bcode\s*10\b/i.test(s)) matches.push('Code 10 Licence');
  else if (/\bcode\s*(?:8|b|eb)\b|\bvalid\s+(?:sa\s+)?driver'?s?\s*licen[cs]e\b/i.test(s)) {
    matches.push('Valid Driver’s Licence (Code 8/B)');
  }
  if (/\bprdp\b|\bpdp\b/i.test(s)) matches.push('Valid PrDP');
  if (matches.length === 0) return undefined;
  return Array.from(new Set(matches)).join(' + ');
}

const EXPLICIT_SOFTWARE_IT_RE =
  /\b(?:software\s*(?:developer|engineer|architect|testing|qa|development|engineering)?|computer\s*science|information\s*technology|informatics|data\s*(?:science|scientist|engineer|analytics)|cyber\s*security|cybersecurity|infosec|cloud\s*(?:engineer|architect|computing|infrastructure|platform|security)|devops|full[\s-]?stack|front[\s-]?end\s*(?:developer|engineer)|back[\s-]?end\s*(?:developer|engineer)|web\s*develop(?:er|ment)|application\s*developer|programmer|coding|systems?\s*(?:developer|administrator|analyst|engineer)|network\s*(?:engineer|administrator|technician)|helpdesk|service\s*desk|\bict\b|it\s+(?:support|systems?|technician|administrator|manager|specialist|analyst|infrastructure|helpdesk|director|officer|coordinator|audit|governance|project|intern|graduate|operations)|(?:diploma|degree|certificate|bsc|btech|ndip|higher\s*certificate)\s+in\s+it)\b/i;

const UPPERCASE_IT_STAND_ALONE_RE =
  /(?<!\b(?:DO|IN|ON|AT|TO|OF|IS|AS|BY|OR|IF|AN|MY|BE|WE|SO|NO|GO|ME|HE|US|UP|GET|PUT|SET|RUN|USE|HAS|HAD|WAS|ARE|CAN|MAY|TRY|SEE|LET|SAY|FOR|THE|AND|BUT|NOT|YOU|ALL|ANY|ONE|OUR|WHO|HOW|WHY|NEW|OLD|WAY|OWN|TOP|BIG|END|ADD|PAY|FIX|FIT|WIN|HIT|ACT|DID|GOT|MAKE|TAKE|GIVE|KEEP|FIND|WORK|KNOW|NEED|WANT|FEEL|SHOW|TELL|CALL|TURN|MOVE|LIVE|HELP|PLAY|HOLD|BRING|WRITE|WITH|FROM|THAT|THIS|WHAT|WHEN|WHERE|WHICH|INTO|UPON|ABOUT|THROUGH)\s)\bIT\b(?!\s+(?:IS|WAS|WERE|WILL|WOULD|CAN|COULD|HAS|HAVE|HAD|MUST|SHOULD|MAY|MIGHT|DOES|DID|GETS|MAKES|TAKES|NEEDS|MEANS|HELPS|ALLOWS|ENABLES|REQUIRES|PROVIDES|WORKS|SEEMS|LOOKS|FEELS|GOES|COMES|HAPPENS|TO|FOR|IN|ON|AT|BY|AS|OF|THAT|WITH|FROM|ALL|NOT|SO|UP|OUT|INTO|OVER)\b)/;

export function hasExplicitSoftwareItSignal(rawText: string): boolean {
  const s = String(rawText || '').trim();
  if (!s) return false;
  if (EXPLICIT_SOFTWARE_IT_RE.test(s)) return true;
  // Only inspect uppercase standalone "IT" on mixed-case text so all-caps headings ("DO IT NOW") never false-positive
  const letters = s.replace(/[^A-Za-z]/g, '');
  const hasLowercase = /[a-z]/.test(letters);
  if (hasLowercase && UPPERCASE_IT_STAND_ALONE_RE.test(s)) return true;
  return false;
}

const DOMAIN_DISCIPLINE_HINTS: Array<{ pattern?: RegExp; check?: (text: string) => boolean; field: string }> = [
  { pattern: /\b(civil|structural|quantity\s*survey|construction|town\s*planning)\b/i, field: 'Civil Engineering / Construction' },
  { pattern: /\b(electrical|electronic|wireman|power\s*systems|substation)\b/i, field: 'Electrical Engineering' },
  { pattern: /\b(mechanical|fitter|turner|millwright|boilermaker|diesel\s*mechanic)\b/i, field: 'Mechanical Engineering' },
  { pattern: /\b(chemical|metallurg|process\s*control|plant\s*operator|water\s*treatment)\b/i, field: 'Chemical / Process Operations' },
  { pattern: /\b(mining|geology|geotech|mineral|mine\s*surveyor|blasting)\b/i, field: 'Mining & Geology' },
  { pattern: /\b(horticultur|agricult|agronom|forestry|plant\s*science|animal\s*science)\b/i, field: 'Agriculture & Horticulture' },
  { pattern: /\b(dentist\w*|dental\s+surg\w*|dental\s+therap\w*|oral\s+hygien\w*|oral\s+health|\bbds\b|\bbchd\b|\bbdt\b|\bboh\b|orthodont\w*|maxillofacial|periodont\w*|prosthodont\w*)\b/i, field: 'Dental Science / Dentistry' },
  { pattern: /\b(medical\s+specialist|medical\s+officer|medical\s+practitioner|mbchb|mmed|clinical\s+associate|bcmp|surgeon|paediatric\w*|anaesthet\w*|psychiat\w*|obstetric\w*|internal\s+medicine)\b/i, field: 'Medicine / Clinical Health Sciences' },
  { pattern: /\b(nursing\s+management|health\s+service\s+management|nursing\s+administration|health\s+services?\s+administration)\b/i, field: 'Nursing Management / Health Service Management' },
  { pattern: /\b(nursing|nurse|sanc|south\s+african?\s+nursing\s+council|government\s+notice\s*r?425|r\.?425|midwife|enrolled\s*nurse|professional\s*nurse|b\.?\s*cur)\b/i, field: 'Nursing Science' },
  { pattern: /\b(pharmac|sapc)\b/i, field: 'Pharmacy' },
  { pattern: /\b(occupational\s*therap|podiat|physiotherap|radiograph|speech\s*therap|audiolog|dietiti|optometr|health\s*science|hpcsa)\b/i, field: 'Allied Health Sciences (HPCSA)' },
  { pattern: /\b(accounting|accountant|audit|tax|bookkeep|payroll|emp201|irp5|ca\(sa\)|saica|saipa|icb|financial\s*management)\b/i, field: 'Accounting / Finance' },
  { pattern: /\b(banking|private\s*banking|commercial\s*banking|investment\s*banking|corporate\s*(?:&|and)\s*investment|wealth\s*management|insurance|asset\s*management|underwriting|actuarial|fais|client\s*solutions)\b/i, field: 'Banking & Financial Services' },
  { pattern: /\b(human\s*resources|\bhr\b|labour\s*relations|industrial\s*psychology|talent\s*acquisition)\b/i, field: 'Human Resources Management' },
  { pattern: /\b(supply\s*chain|logistics|procurement|warehouse|fleet)\b/i, field: 'Supply Chain & Logistics' },
  { pattern: /\b(llb|attorney|legal\s+practition|conveyanc|paralegal|law\s+degree)\b/i, field: 'Law (LLB / Legal Studies)' },
  { pattern: /\b(teaching|teacher|educat|lecturer|sace|pgce|curriculum)\b/i, field: 'Education / Teaching' },
  { pattern: /\b(marketing|digital\s*marketing|brand|public\s*relations|communications)\b/i, field: 'Marketing / Communications' },
  { pattern: /\b(safety|sheq|ohs|samtrac|environmental\s*health)\b/i, field: 'Occupational Health & Safety (SHEQ)' },
  { pattern: /\b(public\s*administration|office\s*management|office\s*admin|admin\s*clerk|administrative|secretarial|reception)\b/i, field: 'Public / Office Administration' },
  { pattern: /\b(retail|hospitality|tourism|culinary|merchandis|store\s*manager|cashier|customer\s*(?:service|care))\b/i, field: 'Retail, Sales & Hospitality' },
  { pattern: /\b(business\s*(?:&|and)\s*commercial|business\s*management|commercial|business\s*development|commerce|bcom)\b/i, field: 'Business & Commercial Management' },
  { check: (text) => hasExplicitSoftwareItSignal(text), field: 'Information Technology / Computer Science' },
];

export function inferSpecificDisciplineLabel(text: string, priorityTitle?: string): string | null {
  if (priorityTitle && priorityTitle.trim()) {
    for (const entry of DOMAIN_DISCIPLINE_HINTS) {
      if (entry.check ? entry.check(priorityTitle) : entry.pattern?.test(priorityTitle)) {
        return entry.field;
      }
    }
  }
  const source = text || '';
  for (const entry of DOMAIN_DISCIPLINE_HINTS) {
    if (entry.check ? entry.check(source) : entry.pattern?.test(source)) {
      return entry.field;
    }
  }
  return null;
}

function cleanMatchedFieldPhrase(rawField: string): string {
  return stripUnmatchedParentheses(String(rawField || ''))
    .replace(/\b(?:qualification\s+(?:registered|accredited)\s+with\b.*|(?:registered|accredited)\s+with\b.*|in\s+terms\s+of\s+government\s+notice\b.*|as\s+a\s+(?:professional|registered|enrolled)\s+nurse\b.*|from\s+a\s+recogni[sz]ed\b.*|or\s+equivalent\b.*|or\s+related\b.*|with\s+\d+.*|plus\s+.*)$/i, '')
    .replace(/[^A-Za-z0-9&/,+\s()-]/g, ' ')
    .replace(/\s*\/\s*/g, ' / ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeQuestionRequirementLine(rawLine: string): string {
  let cleaned = String(rawLine || '')
    .replace(/^[\s•\-*·▪►]+/, '')
    .replace(/^\d+[.)]\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';

  const isQuestion =
    /^(?:do\s+you|have\s+you|are\s+you|can\s+you|did\s+you)\b/i.test(cleaned) || cleaned.endsWith('?');
  if (!isQuestion) return cleaned;

  cleaned = cleaned.replace(/\?+$/g, '').trim();
  if (/^are\s+you\s+(?:currently\s+)?registered\s+(?:with|as)\b/i.test(cleaned)) {
    cleaned = cleaned.replace(/^are\s+you\s+(?:currently\s+)?/i, '');
  } else if (/^do\s+you\s+hold\b/i.test(cleaned)) {
    cleaned = cleaned.replace(/^do\s+you\s+hold\s+(?:a|an|the)?\s*/i, '');
  } else if (/^have\s+you\s+(?:obtained|completed|got|acquired)\b/i.test(cleaned)) {
    cleaned = cleaned.replace(/^have\s+you\s+(?:obtained|completed|got|acquired)\s+(?:a|an|the)?\s*/i, '');
  } else if (/^do\s+you\s+(?:have|possess)\b/i.test(cleaned)) {
    cleaned = cleaned.replace(/^do\s+you\s+(?:have|possess)\s+(?:a|an|the)?\s*/i, '');
  } else if (/^(?:can\s+you|are\s+you\s+able\s+to)\b/i.test(cleaned)) {
    cleaned = cleaned.replace(/^(?:can\s+you|are\s+you\s+able\s+to)\s+/i, '');
  }

  cleaned = cleaned.trim();
  if (cleaned.length > 1) {
    cleaned = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  }
  return cleaned;
}

const STATUTORY_ONLY_CLAUSE_RE =
  /^(?:psira\s+registration|sanc\s+(?:nursing\s+)?registration|sapc\s+registration|hpcsa\s+registration|ecsa\s+registration|sacpcmp\s+registration|lpc\s+admitted\s+attorney|samtrac\s*\/\s*ohs|icb\s+qualification|fais\s+re5\s*\/\s*re1|comptia\s+a\+\/n\+|icd-10\s+coding|valid\s+(?:driver'?s?|prdp).*)$/i;

export function splitCompoundEducationRequirements(eduText: string): string[] {
  const parts = String(eduText || '')
    .split(/\s+\+\s+|;+/)
    .map((p) => p.trim())
    .filter((p) => Boolean(p) && !STATUTORY_ONLY_CLAUSE_RE.test(p));
  return Array.from(new Set(parts));
}

function extractSingleEducationToken(
  segmentText: string,
  _titleHint = '',
  fallbackField?: string | null
): { token: string; isPostSchool: boolean } | null {
  const s = stripPostAndSalaryGrades(String(segmentText || '')).replace(/\s+/g, ' ').trim();
  if (!s) return null;

  const isExperienceOnlySegment =
    /\b\d+\+?\s*years?(?:\s+of)?(?:\s+[a-z-]+){0,6}\s+experience\b/i.test(s) &&
    !/\b(diploma|degree|bachelor|honours|masters|phd|doctorate|pgdip|higher\s+certificate|national\s+certificate|ncv|n[1-6]\b|red\s+seal|trade\s+test|matric|grade\s*1[0-2]|government\s+notice\s*r?425|r\.?425)\b/i.test(
      s
    );
  if (isExperienceOnlySegment) return null;

  const inferredField = inferSpecificDisciplineLabel(s, '') || fallbackField || null;
  const hasR425 = /\b(?:government\s+notice|gn|reg(?:ulation)?)\s*\.?\s*r?425\b|\br\.?425\b/i.test(s);

  if (/\b(ca\s*\(sa\)|chartered accountant)\b/i.test(s)) {
    return { token: 'Chartered Accountant CA(SA)', isPostSchool: true };
  }
  if (/\b(phd|doctorate)\b/i.test(s)) {
    const m = s.match(/\b(?:phd|doctorate)\s+(?:degree\s+)?in\s+([A-Za-z0-9&,/\s-]{3,70}?)(?:[.,;\n?)]|\bor\b|\bwith\b|$)/i);
    const f = cleanMatchedFieldPhrase(m?.[1] || '');
    return {
      token: f ? `Doctorate in ${f}` : inferredField ? `Doctorate in ${inferredField}` : 'Doctorate (NQF 10)',
      isPostSchool: true,
    };
  }
  if (/\b(masters|master'?s|mba|msc|mcom|m\.?eng)\b/i.test(s)) {
    const m = s.match(/\b(?:master(?:'s)?|msc|mcom|m\.?eng)\s+(?:degree\s+)?in\s+([A-Za-z0-9&,/\s-]{3,70}?)(?:[.,;\n?)]|\bor\b|\bwith\b|$)/i);
    const f = cleanMatchedFieldPhrase(m?.[1] || '');
    return {
      token: f ? `Master's Degree in ${f}` : inferredField ? `Master's Degree in ${inferredField}` : "Master's Degree (NQF 9)",
      isPostSchool: true,
    };
  }
  if (/\bhonours\b|\bpgdip\b|\bpostgraduate\s+diploma\b/i.test(s)) {
    const m = s.match(/\b(?:honours|pgdip|postgraduate\s+diploma)\s+(?:degree\s+)?in\s+([A-Za-z0-9&,/\s-]{3,70}?)(?:[.,;\n?)]|\bor\b|\bwith\b|$)/i);
    const f = cleanMatchedFieldPhrase(m?.[1] || '');
    return {
      token: f
        ? `Honours / Postgraduate Diploma in ${f}`
        : inferredField
        ? `Honours / Postgraduate Diploma in ${inferredField}`
        : 'Honours / Postgraduate Diploma (NQF 8)',
      isPostSchool: true,
    };
  }

  // Handle "diploma/degree" or "diploma or degree" (accepts NQF 6 Diploma OR NQF 7 Degree) BEFORE standalone degree
  if (
    /\b(?:national\s+)?diploma\s*(?:\/|\bor\b)\s*(?:bachelor(?:'s)?\s+)?degree\b|\b(?:bachelor(?:'s)?\s+)?degree\s*(?:\/|\bor\b)\s*(?:national\s+)?diploma\b/i.test(
      s
    )
  ) {
    const ddMatch = s.match(
      /\b(?:(?:national\s+)?diploma\s*(?:\/|\bor\b)\s*(?:bachelor(?:'s)?\s+)?degree|(?:bachelor(?:'s)?\s+)?degree\s*(?:\/|\bor\b)\s*(?:national\s+)?diploma)\s+(?:in\s+)?([A-Za-z0-9&,/\s-]{3,85}?)(?:\s+(?:as\s+a\s+|qualification\b|registered\s+with\b|accredited\s+with\b|in\s+terms\s+of\b|from\s+a\b|with\s+\d|plus\s+)|[.,;\n?)]|$)/i
    );
    let f = cleanMatchedFieldPhrase(ddMatch?.[1] || '');
    if (!f && inferredField) f = inferredField;
    if (hasR425 && (!f || /^nursing$/i.test(f))) {
      return { token: 'Diploma / Degree in Nursing (R425)', isPostSchool: true };
    }
    const r425Suffix = hasR425 && !/r425/i.test(f) ? ' (R425)' : '';
    return {
      token: f ? `Diploma / Degree in ${f}${r425Suffix}` : `Diploma / Degree (NQF 6–7)${r425Suffix}`,
      isPostSchool: true,
    };
  }

  if (/\b(advanced diploma|adv\s*dip|btech|b\.?tech)\b/i.test(s)) {
    const advMatch = s.match(/\b(?:advanced\s+diploma|b\.?tech)\s+(?:degree\s+)?in\s+([A-Za-z0-9&,/\s-]{3,70}?)(?:[.,;\n?)]|\bor\b|\bwith\b|$)/i);
    const f = cleanMatchedFieldPhrase(advMatch?.[1] || '');
    return {
      token: f
        ? `Advanced Diploma / BTech in ${f}`
        : inferredField
        ? `Advanced Diploma / BTech in ${inferredField}`
        : 'Advanced Diploma / BTech (NQF 7)',
      isPostSchool: true,
    };
  }

  if (/\b(bachelor|b\.?sc|b\.?com|b\.?eng|llb|university degree|undergraduate degree|3[- ]year degree|\bdegree\b)\b/i.test(s)) {
    const fieldMatch = s.match(/\b(?:bachelor(?:'s)?|b\.?sc|b\.?com|b\.?eng|llb|degree)\s+(?:of\s+[A-Za-z]+\s+)?in\s+([A-Za-z0-9&,/\s-]{3,140}?)(?:\s+(?:as\s+a\s+|qualification\b|registered\s+with\b|accredited\s+with\b|in\s+terms\s+of\b)|[.;\n?)]|\bplus\b|\bwith\b|$)/i);
    const f = cleanMatchedFieldPhrase(fieldMatch?.[1] || '');
    if (f) {
      return { token: `Bachelor's Degree in ${f}${hasR425 ? ' (R425)' : ''}`, isPostSchool: true };
    }
    if (/\bllb\b/i.test(s)) return { token: 'LLB Bachelor of Laws', isPostSchool: true };
    if (/\bb\.?com\b/i.test(s)) {
      return { token: inferredField ? `BCom in ${inferredField}` : 'Bachelor of Commerce (BCom)', isPostSchool: true };
    }
    if (/\bb\.?eng\b/i.test(s)) {
      return { token: inferredField ? `BEng in ${inferredField}` : 'Bachelor of Engineering (BEng)', isPostSchool: true };
    }
    if (/\bb\.?sc\b/i.test(s)) {
      return { token: inferredField ? `BSc in ${inferredField}` : 'Bachelor of Science (BSc)', isPostSchool: true };
    }
    return {
      token: inferredField ? `Bachelor's Degree in ${inferredField}` : "Bachelor's Degree (NQF 7)",
      isPostSchool: true,
    };
  }

  if (/\b(national diploma|ndip|n4\s*[-–]\s*n6|nated|red seal|trade test|diploma)\b/i.test(s)) {
    const dipMatch = s.match(/\b(?:national\s+)?diploma\s+in\s+([A-Za-z0-9&,/\s-]{3,140}?)(?:\s+(?:as\s+a\s+|qualification\b|registered\s+with\b|accredited\s+with\b|in\s+terms\s+of\b)|[.;\n?)]|\bplus\b|\bwith\b|$)/i);
    const f = cleanMatchedFieldPhrase(dipMatch?.[1] || '');
    if (/\bred seal|trade test\b/i.test(s)) {
      const tradeRole = inferredField;
      return {
        token: tradeRole ? `Red Seal Trade Test (${tradeRole})` : 'Red Seal Artisan Trade Test',
        isPostSchool: true,
      };
    }
    if (/\bn4|n5|n6|nated\b/i.test(s)) {
      return {
        token: inferredField ? `NATED N4–N6 / National Diploma in ${inferredField}` : 'TVET NATED N4–N6 Certificate',
        isPostSchool: true,
      };
    }
    if (f) {
      return { token: `National Diploma in ${f}${hasR425 ? ' (R425)' : ''}`, isPostSchool: true };
    }
    return {
      token: inferredField ? `National Diploma in ${inferredField}${hasR425 ? ' (R425)' : ''}` : 'National Diploma (NQF 6)',
      isPostSchool: true,
    };
  }

  if (
    /\b(?:undergraduate\s+(?:(?:\([^)]*\)\s+)?qualification|diploma|degree)|nqf\s*(?:level\s*)?[678]\b)/i.test(s)
  ) {
    const uqMatch = s.match(
      /\b(?:qualification|diploma|degree)\s+in\s+([A-Za-z0-9&,/\s-]{3,160}?)(?:\s+(?:or\s+equivalent|as\s+recogni[sz]ed|registered\s+with|accredited\s+with|in\s+terms\s+of)|[.;\n?)]|$)/i
    );
    const f = cleanMatchedFieldPhrase(uqMatch?.[1] || '') || inferredField;
    if (/\bnqf\s*(?:level\s*)?8\b/i.test(s)) {
      return {
        token: f ? `Postgraduate Qualification in ${f} (NQF 8)` : 'Postgraduate Qualification (NQF 8)',
        isPostSchool: true,
      };
    }
    if (/\bnqf\s*(?:level\s*)?7\b/i.test(s)) {
      return {
        token: f ? `Bachelor's Degree / Qualification in ${f} (NQF 7)` : 'Undergraduate Degree / Qualification (NQF 7)',
        isPostSchool: true,
      };
    }
    return {
      token: f
        ? `National Diploma / Undergraduate Qualification in ${f} (NQF 6)`
        : 'Undergraduate Qualification (NQF 6)',
      isPostSchool: true,
    };
  }

  if (hasR425) {
    return { token: 'Diploma / Degree in Nursing (R425)', isPostSchool: true };
  }

  if (/\bhigher certificate\b/i.test(s)) {
    const hcMatch = s.match(/\bhigher\s+certificate\s+in\s+([A-Za-z0-9&,/\s-]{3,65}?)(?:[.,;\n?)]|\bor\b|\bwith\b|$)/i);
    const f = cleanMatchedFieldPhrase(hcMatch?.[1] || '');
    return {
      token: f
        ? `Higher Certificate in ${f}`
        : inferredField
        ? `Higher Certificate in ${inferredField}`
        : 'Higher Certificate (NQF 5)',
      isPostSchool: true,
    };
  }

  if (
    /\b(ncv(?:\s*level)?\s*4|n[123]\b|nqf\s*(?:level\s*)?[345]\b|accredited\s+certificate|further\s+education\s+certificate|national\s+certificate|certificate\s+in\s+(?!service\b|fitness\b|good\s+standing\b|compliance\b|evaluation\b|matric\b)[a-z])/i.test(
      s
    ) &&
    !/\b(matric|senior|grade\s*12|clearance|police|medical|birth|marriage|ssl|digital|security|cookie|evaluation|saqa|academic|degree|death|tax)\s+certificate\b/i.test(
      s
    )
  ) {
    const cMatch = s.match(/\bcertificate\s+in\s+([A-Za-z0-9&,/\s-]{3,65}?)(?:[.,;\n?)]|\bor\b|\bwith\b|$)/i);
    const f = cleanMatchedFieldPhrase(cMatch?.[1] || '');
    return {
      token: f ? `Certificate in ${f}` : inferredField ? `Accredited Certificate in ${inferredField}` : 'Accredited Certificate (NQF 4–5)',
      isPostSchool: true,
    };
  }

  if (/\b(matric|grade\s*12|nsc|senior certificate)\b/i.test(s)) {
    return { token: 'Matric / Grade 12 (NSC)', isPostSchool: false };
  }
  if (/\b(grade\s*10|grade\s*11|abet)\b/i.test(s)) {
    return { token: 'Grade 10–11 / ABET', isPostSchool: false };
  }
  return null;
}

function summarizeEducationFromText(sourceText: string, requirementLines: string[], _titleHint = ''): string | null {
  const requirementScope = requirementLines.length > 0 ? requirementLines.join(' ; ') : sourceText;
  const combined = requirementScope.replace(/\s+/g, ' ');
  const inferredField = inferSpecificDisciplineLabel(combined, '');

  // Evaluate each distinct requirement segment so compound qualifications are parsed without title guessing
  const candidateSegments = (
    requirementLines.length > 0
      ? requirementLines
      : splitParagraphIntoSentences(sourceText).filter((s) => s.length >= 12)
  ).slice(0, 20);

  const segmentResults: Array<{ token: string; isPostSchool: boolean }> = [];
  for (const seg of candidateSegments) {
    const parsed = extractSingleEducationToken(seg, '', inferredField);
    if (!parsed) continue;
    const normNew = parsed.token.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!segmentResults.some((existing) => existing.token.toLowerCase().replace(/[^a-z0-9]/g, '') === normNew)) {
      segmentResults.push(parsed);
    }
  }

  let tokens: string[] = [];
  if (segmentResults.length > 0) {
    const hasPostSchool = segmentResults.some((r) => r.isPostSchool);
    const filtered = hasPostSchool ? segmentResults.filter((r) => r.isPostSchool) : segmentResults;
    tokens = filtered.map((r) => r.token);
  } else {
    const fallbackSingle = extractSingleEducationToken(combined, '', inferredField);
    if (fallbackSingle) tokens = [fallbackSingle.token];
  }

  // Append mandatory regulatory/specialist registrations ONLY when explicitly stated in the requirement text
  const extras: string[] = [];
  if (PSIRA_ENTITY_RE.test(combined)) extras.push('PSIRA Registration');
  if (SANC_ENTITY_RE.test(combined)) extras.push('SANC Registration');
  if (SAPC_ENTITY_RE.test(combined)) extras.push('SAPC Registration');
  if (HPCSA_ENTITY_RE.test(combined)) extras.push('HPCSA Registration');
  if (ECSA_ENTITY_RE.test(combined)) extras.push('ECSA Registration');
  if (/\bsacpcmp\b/i.test(combined)) extras.push('SACPCMP Registration');
  if (LPC_ENTITY_RE.test(combined)) extras.push('LPC Admitted Attorney');
  if (SACE_ENTITY_RE.test(combined)) extras.push('SACE Registration');
  if (/\bsamtrac|comsoc\b/i.test(combined)) extras.push('SAMTRAC / OHS');
  if (/\bicb\b/i.test(combined)) extras.push('ICB Qualification');
  if (/\bfais|re5|re1\b/i.test(combined)) extras.push('FAIS RE5 / RE1');
  if (/\bcomptia|a\+|network\+\b/i.test(combined)) extras.push('CompTIA A+/N+');
  if (/\bicd-10\b/i.test(combined)) extras.push('ICD-10 Coding');

  if (tokens.length === 0 && extras.length === 0) {
    return null;
  }

  return Array.from(new Set([...tokens, ...extras])).join(' + ');
}

function summarizeExperienceFromText(text: string): string | null {
  const wordNumMap: Record<string, string> = {
    one: '1', two: '2', three: '3', four: '4', five: '5',
    six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
  };
  const s = stripPostAndSalaryGrades(text || '')
    .replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten)\s*\(\s*(\d{1,2})\s*\)\s*(years?|yrs?)/gi, '$2 $3')
    .replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten)\s+(years?|yrs?)\b/gi, (_m, w, u) => `${wordNumMap[w.toLowerCase()] || w} ${u}`)
    .replace(/\s+/g, ' ');
  const rangeMatch = s.match(/(\d+\s*(?:[-–]|to)\s*\d+\+?(?:\s*[-–]\s*|\s+)years?(?:\s+of)?(?:\s+(?:relevant|related|appropriate|recognizable|practical|hands-on|post-qualification|post-registration))?\s*(?:work\s+)?experience(?:\s+in\s+[A-Za-z][A-Za-z\s/&]{2,32}?)?(?:\s+after\s+registration\b)?)/i);
  if (rangeMatch) return rangeMatch[1].trim();
  const plusMatch = s.match(/((?:at\s+least|minimum(?:\s+of)?|\+)?\s*\d+\+?(?:\s*[-–]\s*|\s+)years?(?:'|\s+of)?(?:\s+[a-z-]+){0,6}\s+(?:experience|track\s+record)(?:\s+(?:in|working\s+in|managing)\s+[A-Za-z][A-Za-z\s/&]{2,32}?)?(?:\s+after\s+registration\b)?)/i);
  if (plusMatch) {
    const raw = plusMatch[1].trim();
    const yrNum = raw.match(/\d+/);
    const hasPostReg = /\bafter\s+registration\b/i.test(s) && yrNum;
    const domainAfterIn = raw.match(/\bexperience\s+(?:in|working\s+in|managing)\s+([A-Za-z][A-Za-z\s/&]{2,28}?)(?:\s+after\b|$)/i)?.[1]?.trim();
    if (hasPostReg && yrNum) {
      return domainAfterIn
        ? `Minimum ${yrNum[0]} years ${domainAfterIn} experience (post-registration)`
        : `Minimum ${yrNum[0]} years relevant experience (post-registration)`;
    }
    return distillToConciseBullet(raw, 'experience') || raw;
  }
  if (/\b(no\s+(?:prior\s+)?experience\s+(?:required|needed)|entry[- ]level|learnership|internship|graduate\s+programme)\b/i.test(s)) {
    return '0–1 years (Entry-level / Learnership)';
  }
  // Scan prose sentences for non-numeric track record / prior experience cues
  const clauses = splitCandidateClauses(s);
  const trackClause = clauses.find((c) =>
    /\b(proven\s+(?:track\s+record|experience)|track\s+record\s+(?:in|of)|prior\s+(?:experience|exposure)|experience\s+(?:in|with|working|managing|supervising))\b/i.test(c)
  );
  if (trackClause) {
    return distillToConciseBullet(trackClause, 'experience');
  }
  return null;
}

export function extractStructuredVacancyDetails(params: {
  title?: string;
  descriptionHtmlOrText?: string;
  requirementsHtmlOrText?: string;
  responsibilitiesHtmlOrText?: string;
  extraTags?: string[];
}): ExtractedVacancyDetails {
  const title = cleanPlainTextPreserveLines(params.title || '');
  const descPlain = cleanPlainTextPreserveLines(params.descriptionHtmlOrText || '');
  const reqExplicitPlain = cleanPlainTextPreserveLines(params.requirementsHtmlOrText || '');
  const respExplicitPlain = cleanPlainTextPreserveLines(params.responsibilitiesHtmlOrText || '');

  const requirementLines: string[] = [];
  const responsibilityLines: string[] = [];

  const pushUnique = (target: string[], line: string, maxLen = 20, isRequirement = false) => {
    const baseClean = isRequirement
      ? normalizeQuestionRequirementLine(line)
      : line
          .replace(/^[\s•\-*·▪►]+/, '')
          .replace(/^\d+[.)]\s*/, '')
          .replace(/\s+/g, ' ')
          .trim();
    if (baseClean.length < 10 || baseClean.length > 280) return;
    if (GENERIC_PLACEHOLDER_RE.test(baseClean)) return;
    if (
      REQUIREMENT_SECTION_HEADING_RE.test(baseClean) ||
      ADVANTAGEOUS_SECTION_HEADING_RE.test(baseClean) ||
      RESPONSIBILITY_SECTION_HEADING_RE.test(baseClean) ||
      OTHER_SECTION_HEADING_RE.test(baseClean)
    ) {
      return;
    }
    const lower = baseClean.toLowerCase();
    if (!target.some((t) => t.toLowerCase() === lower) && target.length < maxLen) {
      target.push(baseClean);
    }
  };

  // 1. Parse explicit requirements block sentence by sentence
  if (reqExplicitPlain) {
    const explicitHeadingParsed = extractHeadingRequirementSentences(reqExplicitPlain);
    if (explicitHeadingParsed.requirementSentences.length > 0) {
      for (const sent of explicitHeadingParsed.requirementSentences) {
        pushUnique(requirementLines, sent, 20, true);
      }
    } else {
      for (const rawLine of reqExplicitPlain.split('\n')) {
        const line = rawLine.trim();
        if (!line || ADVANTAGEOUS_SECTION_HEADING_RE.test(line)) continue;
        for (const sent of splitParagraphIntoSentences(line)) {
          pushUnique(requirementLines, sent, 20, true);
        }
      }
    }
  }

  // 2. Parse explicit responsibilities block if provided
  if (respExplicitPlain) {
    for (const rawLine of respExplicitPlain.split('\n')) {
      const line = rawLine.trim();
      if (!line) continue;
      if (REQUIREMENT_SECTION_HEADING_RE.test(line)) break;
      pushUnique(responsibilityLines, line, 8, false);
    }
  }

  // 3. Extract sentence-by-sentence requirements under Minimum Requirements / Prerequisites / Must Have etc.
  const descHeadingParsed = extractHeadingRequirementSentences(descPlain);
  for (const sent of descHeadingParsed.requirementSentences) {
    pushUnique(requirementLines, sent, 20, true);
  }

  // 4. Scan main description with section state machine for responsibilities and any unheaded explicit requirement sentences
  let mode: 'none' | 'req' | 'adv' | 'resp' | 'other' = 'none';
  for (const rawLine of descPlain.split('\n')) {
    const trimmed = rawLine.replace(/^[\s•\-*·▪►]+/, '').trim();
    if (!trimmed) continue;

    // Inline heading like "Requirements: Grade 12 and 2 years..."
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx > 2 && colonIdx < 56) {
      const possibleHeading = trimmed.slice(0, colonIdx).trim();
      const restAfterColon = trimmed.slice(colonIdx + 1).trim();
      if (ADVANTAGEOUS_SECTION_HEADING_RE.test(possibleHeading)) {
        mode = 'adv';
        continue;
      }
      if (REQUIREMENT_SECTION_HEADING_RE.test(possibleHeading)) {
        mode = 'req';
        if (restAfterColon.length >= 10) {
          for (const sent of splitParagraphIntoSentences(restAfterColon)) {
            pushUnique(requirementLines, sent, 20, true);
          }
        }
        continue;
      }
      if (RESPONSIBILITY_SECTION_HEADING_RE.test(possibleHeading)) {
        mode = 'resp';
        if (restAfterColon.length >= 10) pushUnique(responsibilityLines, restAfterColon, 8, false);
        continue;
      }
      if (OTHER_SECTION_HEADING_RE.test(possibleHeading)) {
        mode = 'other';
        continue;
      }
    }

    if (ADVANTAGEOUS_SECTION_HEADING_RE.test(trimmed)) {
      mode = 'adv';
      continue;
    }
    if (REQUIREMENT_SECTION_HEADING_RE.test(trimmed)) {
      mode = 'req';
      continue;
    }
    if (RESPONSIBILITY_SECTION_HEADING_RE.test(trimmed)) {
      mode = 'resp';
      continue;
    }
    if (OTHER_SECTION_HEADING_RE.test(trimmed)) {
      mode = 'other';
      continue;
    }

    if (mode === 'req') {
      for (const sent of splitParagraphIntoSentences(trimmed)) {
        pushUnique(requirementLines, sent, 20, true);
      }
    } else if (mode === 'resp') {
      pushUnique(responsibilityLines, trimmed, 8, false);
    } else if (mode === 'none') {
      // Unheaded paragraphs/bullets: split sentences separately and keep only clear requirement statements
      for (const sent of splitParagraphIntoSentences(trimmed)) {
        if (QUALIFICATION_EVIDENCE_RE.test(sent)) {
          pushUnique(requirementLines, sent, 20, true);
        } else if (/^[\s•\-*·▪►]/.test(rawLine) && sent.length >= 20) {
          pushUnique(responsibilityLines, sent, 8, false);
        }
      }
    }
  }

  // Sentence scan fallback inside full text if requirementLines is still empty
  const fullCorpus = `${reqExplicitPlain}\n${descPlain}`.trim();
  if (requirementLines.length === 0 && fullCorpus) {
    const sentences = splitParagraphIntoSentences(fullCorpus)
      .filter((s) => s.length >= 14 && s.length <= 280);
    for (const sent of sentences) {
      if (QUALIFICATION_EVIDENCE_RE.test(sent)) {
        pushUnique(requirementLines, sent, 20, true);
      }
    }
  }

  const stripVettingBoilerplateForSkills = (s: string) =>
    s
      .replace(/\b(?:criminal\s+record|social\s+media|credit|financial\s+stability|security|background|pre-employment|character|reference)\s+(?:check|checks|vetting|screening|verification)\b/gi, ' ')
      .replace(/\bsocial\s+media\s+profile\s+check\b/gi, ' ');
  const requirementTextForSkills = stripVettingBoilerplateForSkills(requirementLines.join(' '));
  const combinedSkillSearchText = stripVettingBoilerplateForSkills(`${requirementTextForSkills} ${descPlain}`);

  // Extract skills prioritizing terms mentioned directly in requirements & qualifications first
  const skillsFromRequirements: string[] = [];
  const skillsFromContext: string[] = [];

  for (const entry of SKILL_TERM_CATALOG) {
    if (entry.pattern.test(requirementTextForSkills)) {
      skillsFromRequirements.push(entry.label);
    } else if (entry.pattern.test(combinedSkillSearchText)) {
      skillsFromContext.push(entry.label);
    }
  }

  const mergedSkills = Array.from(
    new Set([
      ...skillsFromRequirements,
      ...skillsFromContext,
      ...(params.extraTags || []).map((t) => cleanPlainTextPreserveLines(t)).filter((t) => t.length >= 2 && t.length <= 40),
    ])
  ).slice(0, 8);

  const reqSearchText = requirementLines.length > 0 ? requirementLines.join('\n') : fullCorpus;
  const inferredEdu = summarizeEducationFromText(fullCorpus, requirementLines, '');
  const inferredExp = summarizeExperienceFromText(reqSearchText) || summarizeExperienceFromText(fullCorpus);
  const licenseRequired = extractLicenseRequirement(reqSearchText);

  const hasConcreteQualifications = Boolean(
    inferredEdu ||
      inferredExp ||
      licenseRequired ||
      requirementLines.some((line) => QUALIFICATION_EVIDENCE_RE.test(line)) ||
      requirementLines.length >= 1
  );

  const hasEnoughBody = fullCorpus.replace(/\s+/g, ' ').trim().length >= 40 || requirementLines.length >= 1;
  const qualificationsUnclear = !hasEnoughBody || !hasConcreteQualifications;

  const unclearReason = qualificationsUnclear
    ? !hasEnoughBody
      ? 'Source job posting does not expose job requirements or qualification details.'
      : 'Qualifications and minimum requirements are unclear or unspecified in the source posting.'
    : undefined;

  const conciseMinimumQual = qualificationsUnclear
    ? undefined
    : inferredEdu || licenseRequired || undefined;

  const finalRequirements =
    requirementLines.length > 0
      ? requirementLines
      : ['Qualifications and specific job requirements are unclear in the source posting. Open the official link to verify.'];
  const finalEducationRequired = qualificationsUnclear
    ? 'Unclear'
    : conciseMinimumQual || requirementLines[0] || 'Unclear';
  const finalExperienceRequired = inferredExp || (qualificationsUnclear ? 'Unclear' : 'Not explicitly stated');
  const structuredSections = extractVacancyStructuredSections({
    title,
    originalText: fullCorpus,
    description: descPlain,
    requirements: requirementLines,
    responsibilities: responsibilityLines,
    skills: mergedSkills,
    minimumQualification: conciseMinimumQual,
    educationRequired: finalEducationRequired,
    experienceRequired: finalExperienceRequired,
    licenseRequired,
  });

  return {
    educationRequired: finalEducationRequired,
    ...(conciseMinimumQual ? { minimumQualification: conciseMinimumQual } : {}),
    experienceRequired: finalExperienceRequired,
    licenseRequired,
    requirements: finalRequirements,
    responsibilities: responsibilityLines,
    skills: mergedSkills,
    qualificationsUnclear,
    unclearReason,
    structuredSections,
  };
}

export function extractSalaryIntelligence(params: {
  rawSalary?: string;
  plainDesc?: string;
  title?: string;
  industry?: string;
  city?: string;
  actualFunctionalRole?: string;
}): SalaryIntelligence {
  const raw = String(params.rawSalary || '').trim();
  const desc = String(params.plainDesc || '').trim();
  const searchSource = `${raw} ${desc}`.trim();

  // Ignore strings that already contain our synthetic "(Est. ZAR)" tag
  const cleanSearch = searchSource.replace(/\(Est\.?\s*ZAR\)/gi, '').trim();

  // 1. Check explicitly stated ZAR salary / range (including hourly & comma/dot decimals)
  const zarMatch = cleanSearch.match(
    /(?:R|ZAR)\s?(\d{1,3}(?:[,\s]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?k?)\s*(?:[-–to]+\s*(?:R|ZAR)?\s?(\d{1,3}(?:[,\s]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?k?))?(?:\s*(?:per\s*(?:hour|hr|day|week|month|annum|year)|p\.h\.|p\.m\.|p\.a\.|\/\s*(?:h(?:ou)?r|day|wk|m(?:onth)?|y(?:ear|r)?)|ctc))?/i
  );

  if (zarMatch) {
    const parseZar = (token: string) => {
      let cleaned = token.replace(/\s+/g, '').toLowerCase();
      const isK = cleaned.endsWith('k');
      if (isK) cleaned = cleaned.slice(0, -1);
      // Comma as decimal separator if followed by 1-2 digits at end (e.g. 406,00)
      if (/,\d{1,2}$/.test(cleaned) && !/\.\d{1,2}$/.test(cleaned)) {
        cleaned = cleaned.replace(',', '.');
      } else {
        cleaned = cleaned.replace(/,/g, '');
      }
      const num = parseFloat(cleaned);
      return Number.isFinite(num) ? (isK ? num * 1000 : num) : NaN;
    };
    const minRaw = parseZar(zarMatch[1]);
    const maxRaw = zarMatch[2] ? parseZar(zarMatch[2]) : null;
    const isHourly = /\b(?:per\s*h(?:ou)?r|p\.h\.|\/\s*h(?:ou)?r|hourly)\b/i.test(zarMatch[0]) ||
      /\b(?:per\s*h(?:ou)?r|p\.h\.|\/\s*h(?:ou)?r)\b/i.test(raw);
    const isDaily = /\b(?:per\s*day|p\.d\.|\/\s*day|daily)\b/i.test(zarMatch[0]);
    if (Number.isFinite(minRaw) && ((isHourly && minRaw >= 20) || (isDaily && minRaw >= 150) || minRaw >= 2500)) {
      const explicitAnnual = /\b(per\s*annum|p\.a\.|annual|yearly|\/\s*year|\/\s*yr)\b/i.test(zarMatch[0]);
      const toMonthly = (val: number) =>
        isHourly
          ? Math.round(val * 160)
          : isDaily
          ? Math.round(val * 22)
          : !explicitAnnual && val < 150000
          ? Math.round(val)
          : Math.round(val / 12);
      const monthlyMin = toMonthly(minRaw);
      const monthlyMax = maxRaw && Number.isFinite(maxRaw) ? toMonthly(maxRaw) : null;
      const midpoint = monthlyMax && monthlyMax > monthlyMin ? Math.round((monthlyMin + monthlyMax) / 2) : monthlyMin;
      const verifiedDisplay =
        raw && !/est\.?\s*zar|market|competitive|negotiable/i.test(raw)
          ? raw
          : isHourly
          ? `R${minRaw.toFixed(2)} per hour`
          : monthlyMax && monthlyMax > monthlyMin
          ? `R${monthlyMin.toLocaleString('en-ZA')} – R${monthlyMax.toLocaleString('en-ZA')} per month`
          : `R${monthlyMin.toLocaleString('en-ZA')} per month`;

      return {
        salaryVerificationStatus: 'Verified',
        showSalaryOnListing: true,
        verifiedSalaryDisplay: verifiedDisplay,
        salaryFilterMonthlyZar: midpoint,
        salaryFilterBadgeLabel: 'Verified',
      };
    }
  }

  // 2. Check explicitly stated USD/GBP/EUR salary converted for SA monthly filter
  const fxMatch = cleanSearch.match(
    /(\$|USD|€|EUR|£|GBP)\s?(\d{2,3}(?:,\d{3})*|\d+k)\s*(?:[-–to]+\s*(?:\$|USD|€|EUR|£|GBP)?\s?(\d{2,3}(?:,\d{3})*|\d+k))?/i
  );
  if (fxMatch) {
    const sym = fxMatch[1].toUpperCase();
    const rate = sym === '£' || sym === 'GBP' ? 23.2 : sym === '€' || sym === 'EUR' ? 19.6 : 18.2;
    const parseFx = (token: string) => {
      const cleaned = token.replace(/,/g, '').toLowerCase();
      return cleaned.endsWith('k') ? parseFloat(cleaned.slice(0, -1)) * 1000 : parseFloat(cleaned);
    };
    const rawMin = parseFx(fxMatch[2]);
    const rawMax = fxMatch[3] ? parseFx(fxMatch[3]) : null;
    if (Number.isFinite(rawMin) && rawMin >= 1000) {
      const annualMin = rawMin < 15000 ? rawMin * 12 : rawMin;
      const annualMax = rawMax ? (rawMax < 15000 ? rawMax * 12 : rawMax) : null;
      const monthlyMin = Math.round(((annualMin * rate) / 12) / 500) * 500;
      const monthlyMax = annualMax ? Math.round(((annualMax * rate) / 12) / 500) * 500 : monthlyMin;
      const midpoint = Math.round((monthlyMin + monthlyMax) / 2);
      const display =
        monthlyMax > monthlyMin
          ? `${fxMatch[0].trim()} (≈ R${monthlyMin.toLocaleString('en-ZA')} – R${monthlyMax.toLocaleString('en-ZA')} / month)`
          : `${fxMatch[0].trim()} (≈ R${monthlyMin.toLocaleString('en-ZA')} / month)`;

      return {
        salaryVerificationStatus: 'Verified',
        showSalaryOnListing: true,
        verifiedSalaryDisplay: display,
        salaryFilterMonthlyZar: midpoint,
        salaryFilterBadgeLabel: 'Verified',
      };
    }
  }

  // 3. No explicit salary -> Estimated strictly for backend filter indexing (NOT displayed on listing)
  const roleStr = `${params.actualFunctionalRole || params.title || ''} ${params.industry || ''}`.toLowerCase();
  const cityStr = String(params.city || '').toLowerCase();

  let baseMonthly = 24000;
  if (/\b(chief|coo|cfo|cto|ceo|vp|director|head of|executive|principal|architect)\b/i.test(roleStr)) {
    baseMonthly = 95000;
  } else if (/\b(senior|lead|manager|superintendent|actuary|chartered)\b/i.test(roleStr)) {
    baseMonthly = 54000;
  } else if (/\b(software|developer|engineer|data scientist|cloud|devops|cyber|pharmacist|attorney)\b/i.test(roleStr)) {
    baseMonthly = 44000;
  } else if (/\b(technician|artisan|electrician|millwright|nurse|accountant|specialist|analyst)\b/i.test(roleStr)) {
    baseMonthly = 28500;
  } else if (/\b(junior|associate|coordinator|graduate|admin|clerk|officer|representative)\b/i.test(roleStr)) {
    baseMonthly = 16500;
  } else if (/\b(general worker|cleaner|packer|picker|cashier|till|security|driver|learnership|intern)\b/i.test(roleStr)) {
    baseMonthly = 7200;
  }

  // Regional metro market adjustment (JHB/Sandton/Cape Town higher market baseline vs regional hubs)
  const metroFactor = /\b(sandton|johannesburg|cape town|pretoria|centurion|umhlanga|remote)\b/i.test(cityStr)
    ? 1.08
    : /\b(limpopo|polokwane|mpumalanga|northern cape|eastern cape|free state|north west)\b/i.test(cityStr)
    ? 0.92
    : 1.0;

  return {
    salaryVerificationStatus: 'Estimated',
    showSalaryOnListing: false,
    verifiedSalaryDisplay: null,
    salaryFilterMonthlyZar: Math.round((baseMonthly * metroFactor) / 100) * 100,
    salaryFilterBadgeLabel: 'Estimated',
  };
}

export interface HolisticQualificationDeductionInput {
  title: string;
  company?: string;
  industry?: string;
  description?: string;
  requirements?: string[];
  responsibilities?: string[];
  primaryEducation: string;
  employmentType?: string;
  existingRationale?: string;
}

export interface HolisticQualificationDeductionResult {
  primaryAcademic: DeducedAcademicQualification;
  supplementaryAcademic: DeducedAcademicQualification[];
  allAcademic: DeducedAcademicQualification[];
  decidedQualificationsList: string[];
  holisticRationale: string;
  combinedEducationText: string;
}

export function inferNqfAndInstitutions(
  educationText: string,
  industryHint?: string
): {
  conciseLabel: string;
  nqfLevel: string;
  institutions: Array<{ name: string; url: string }>;
} {
  const trimmedRaw = stripPostAndSalaryGrades(String(educationText || '')).replace(/\s+/g, ' ').trim();
  const hasSpecificField = /\b(?:in|of)\s+[a-z]{3,}/i.test(trimmedRaw);
  const low = `${trimmedRaw} ${industryHint || ''}`.toLowerCase();
  if (/\b(honours|masters|mba|phd|doctorate|ca\s*\(sa\)|pgdip)\b/i.test(low)) {
    return {
      conciseLabel: hasSpecificField ? trimmedRaw : 'Honours / Postgraduate Degree',
      nqfLevel: 'NQF Level 8–9',
      institutions: [
        { name: 'University of Cape Town (UCT)', url: 'https://www.uct.ac.za' },
        { name: 'University of Pretoria (UP)', url: 'https://www.up.ac.za' },
        { name: 'University of the Witwatersrand (Wits)', url: 'https://www.wits.ac.za' },
      ],
    };
  }
  if (
    /\b(?:national\s+)?diploma\s*(?:\/|\bor\b)\s*(?:bachelor(?:'s)?\s+)?degree\b|\b(?:bachelor(?:'s)?\s+)?degree\s*(?:\/|\bor\b)\s*(?:national\s+)?diploma\b/i.test(
      low
    )
  ) {
    return {
      conciseLabel: hasSpecificField ? trimmedRaw : 'Diploma / Bachelor\'s Degree',
      nqfLevel: 'NQF Level 6–7',
      institutions: [
        { name: 'UNISA', url: 'https://www.unisa.ac.za' },
        { name: 'Tshwane University of Technology (TUT)', url: 'https://www.tut.ac.za' },
        { name: 'University of Pretoria (UP)', url: 'https://www.up.ac.za' },
      ],
    };
  }
  if (/\b(bachelor|b\.?com|b\.?sc|b\.?eng|llb|btech|degree|advanced diploma)\b/i.test(low)) {
    return {
      conciseLabel: hasSpecificField ? trimmedRaw : "Bachelor's Degree / NQF 7",
      nqfLevel: 'NQF Level 7',
      institutions: [
        { name: 'UNISA', url: 'https://www.unisa.ac.za' },
        { name: 'University of Johannesburg (UJ)', url: 'https://www.uj.ac.za' },
        { name: 'University of Pretoria (UP)', url: 'https://www.up.ac.za' },
      ],
    };
  }
  if (/\b(red\s*seal|trade\s*test|artisan|wireman)\b/i.test(low)) {
    return {
      conciseLabel: trimmedRaw && trimmedRaw.length <= 65 ? trimmedRaw : 'Red Seal Trade Test',
      nqfLevel: 'NQF Level 4–6',
      institutions: [
        { name: 'QCTO / INDLELA', url: 'https://www.qcto.org.za' },
        { name: 'Ekurhuleni East TVET College', url: 'https://www.eec.edu.za' },
      ],
    };
  }
  if (/\b(national\s*diploma|ndip|diploma)\b/i.test(low)) {
    return {
      conciseLabel: hasSpecificField ? trimmedRaw : 'National Diploma',
      nqfLevel: 'NQF Level 6',
      institutions: [
        { name: 'Tshwane University of Technology (TUT)', url: 'https://www.tut.ac.za' },
        { name: 'Cape Peninsula University of Technology (CPUT)', url: 'https://www.cput.ac.za' },
        { name: 'UNISA', url: 'https://www.unisa.ac.za' },
      ],
    };
  }
  if (/\b(higher\s*certificate|nated|n[4-6]\b|ncv)\b/i.test(low)) {
    return {
      conciseLabel: hasSpecificField ? trimmedRaw : 'Higher Certificate / NATED N4–N6',
      nqfLevel: 'NQF Level 5',
      institutions: [
        { name: 'Tshwane North TVET College', url: 'https://www.tnc.edu.za' },
        { name: 'False Bay TVET College', url: 'https://www.falsebaycollege.co.za' },
      ],
    };
  }
  if (/\b(matric|grade\s*12|nsc|senior certificate)\b/i.test(low)) {
    return {
      conciseLabel: trimmedRaw && trimmedRaw.length <= 65 ? trimmedRaw : 'Matric (Grade 12 / NSC)',
      nqfLevel: 'NQF Level 4',
      institutions: [{ name: 'Department of Basic Education (NSC)', url: 'https://www.education.gov.za' }],
    };
  }
  if (/\b(grade\s*10|grade\s*11|abet)\b/i.test(low)) {
    return {
      conciseLabel: trimmedRaw && trimmedRaw.length <= 65 ? trimmedRaw : 'Grade 10–11 / ABET Level 4',
      nqfLevel: 'NQF Level 1–3',
      institutions: [{ name: 'DHET Adult Education & TVET', url: 'https://www.dhet.gov.za' }],
    };
  }
  return {
    conciseLabel: trimmedRaw || 'Accredited Qualification',
    nqfLevel: 'NQF Level 4–6',
    institutions: [{ name: 'UNISA', url: 'https://www.unisa.ac.za' }],
  };
}

/**
 * Considers the job title and the job information as a whole (full duties, role scope,
 * responsibilities, and industry context) to deduce suitable equivalent and pathway qualifications
 * in supplement of the current system, NOT as a replacement of stated minimums.
 */
export function inferHolisticSuitableQualifications(
  input: HolisticQualificationDeductionInput
): HolisticQualificationDeductionResult {
  const title = String(input.title || 'South African Vacancy').trim();
  const rawPrimary = String(input.primaryEducation || '').trim();
  const primaryMeta = inferNqfAndInstitutions(rawPrimary, input.industry);

  const primaryAcademic: DeducedAcademicQualification = {
    qualification_name: rawPrimary || 'Qualification Not Stated',
    concise_label: rawPrimary ? primaryMeta.conciseLabel : 'Not Explicitly Stated',
    nqf_level: rawPrimary ? primaryMeta.nqfLevel : 'N/A',
    priority: 'Essential',
    confidence: rawPrimary ? 'high' : 'low',
    deduction_rationale:
      input.existingRationale ||
      `Parsed directly from stated requirements for "${title}" without inference.`,
    matched_institution: primaryMeta.institutions[0]?.name || 'UNISA',
    offering_institutions: primaryMeta.institutions.map((i) => i.name),
    covers_combined_requirements: true,
  };

  const normPrim = primaryAcademic.qualification_name.toLowerCase().replace(/[^a-z0-9]/g, '');
  const supplementaryAcademic: DeducedAcademicQualification[] = [];
  const compoundParts = rawPrimary ? splitCompoundEducationRequirements(rawPrimary) : [];
  const compoundEssentialExtras: DeducedAcademicQualification[] = [];
  if (compoundParts.length >= 2) {
    for (const part of compoundParts) {
      const partNorm = part.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (partNorm === normPrim) continue;
      const partMeta = inferNqfAndInstitutions(part, input.industry);
      compoundEssentialExtras.push({
        qualification_name: part,
        concise_label: partMeta.conciseLabel,
        nqf_level: partMeta.nqfLevel,
        priority: 'Essential',
        confidence: 'high',
        deduction_rationale: `Parsed directly from stated compound requirement: ${part}.`,
        matched_institution: partMeta.institutions[0]?.name || 'UNISA',
        offering_institutions: partMeta.institutions.map((i) => i.name),
        covers_combined_requirements: false,
      });
    }
  }

  const allAcademic = [primaryAcademic, ...compoundEssentialExtras];
  const decidedQualificationsList = allAcademic.map((a) => a.qualification_name).filter(Boolean);
  const holisticRationale = rawPrimary
    ? `Parsed directly from stated qualification text for "${title}": ${primaryAcademic.qualification_name}.`
    : `No explicit qualification stated in posting text for "${title}".`;

  return {
    primaryAcademic,
    supplementaryAcademic,
    allAcademic,
    decidedQualificationsList,
    holisticRationale,
    combinedEducationText: decidedQualificationsList.join(' | '),
  };
}
