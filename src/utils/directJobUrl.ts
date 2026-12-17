const JOB_ID_QUERY_PARAMS = [
  'gh_jid',
  'job_id',
  'jobid',
  'jid',
  'vacancy_id',
  'vacancyid',
  'posting_id',
  'postingid',
  'post_id',
  'postid',
  'circular',
  'circular_id',
  'requisition_id',
  'requisitionid',
  'ashby_jid',
  'lever_id',
  'offer_id',
];

const GENERIC_LIST_PATHS = new Set([
  '',
  '/',
  '/jobs',
  '/job',
  '/jobs/entry-level',
  '/jobs/results',
  '/jobs/search',
  '/jobs/all',
  '/careers',
  '/careers.html',
  '/careers/index.html',
  '/pages/careers.aspx',
  '/careers/pages/careers.aspx',
  '/vacancy-circular',
  '/newsroom/psvc',
  '/vacancies',
  '/vacancies.aspx',
  '/open-positions',
  '/current-vacancies',
  '/opportunities',
  '/work-with-us',
  '/join-us',
  '/about/careers',
  '/en/careers',
  '/za/careers',
]);

const GENERIC_PORTAL_HOSTS = [
  'sayouth.mobi',
  'harambee.co.za',
  'yes4youth.co.za',
  'govpage.co.za',
];

export function normalizeDirectJobApplicationUrl(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  const host = parsed.hostname.toLowerCase();
  if (!host || !host.includes('.')) return null;

  const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
  const lowerPath = pathname.toLowerCase();

  // Explicit job-ID query params (e.g. Elastic Greenhouse embeds: /jobs?gh_jid=8365322)
  const hasExplicitJobIdQuery = JOB_ID_QUERY_PARAMS.some((key) => {
    const val = parsed.searchParams.get(key);
    return Boolean(val && val.trim().length >= 2);
  });

  // 1. Known direct ATS & job-post URL patterns
  if (/^(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io$/i.test(host)) {
    return /^\/[^/]+\/jobs\/\d+/i.test(pathname) || hasExplicitJobIdQuery ? parsed.toString() : null;
  }

  if (host.endsWith('.recruitee.com')) {
    return /^\/o\/[^/]+/i.test(pathname) ? parsed.toString() : null;
  }

  if (host === 'jobs.smartrecruiters.com') {
    return /^\/[^/]+\/[^/]{4,}/i.test(pathname) ? parsed.toString() : null;
  }

  if (host === 'apply.workable.com') {
    return /^\/(?:[^/]+\/)?j\/[a-z0-9]+/i.test(pathname) ? parsed.toString() : null;
  }

  if (host === 'jobs.lever.co') {
    return /^\/[^/]+\/[a-f0-9-]{8,}/i.test(pathname) ? parsed.toString() : null;
  }

  if (host === 'jobs.ashbyhq.com') {
    return /^\/[^/]+\/[a-f0-9-]{8,}/i.test(pathname) ? parsed.toString() : null;
  }

  if (host.endsWith('.breezy.hr')) {
    return /^\/p\/[^/]+/i.test(pathname) ? parsed.toString() : null;
  }

  if (host === 'jobicy.com' || host === 'www.jobicy.com') {
    return /^\/jobs\/\d+/i.test(pathname) ? parsed.toString() : null;
  }

  if (host === 'remotive.com' || host === 'www.remotive.com') {
    return /^\/remote-jobs\/[^/]+\/[^/]+-\d+/i.test(pathname) ? parsed.toString() : null;
  }

  if (host === 'remoteok.com' || host === 'www.remoteok.com') {
    return /^\/remote-jobs\/[^/]+/i.test(pathname) ? parsed.toString() : null;
  }

  if (host === 'reliefweb.int' || host === 'www.reliefweb.int') {
    return /^\/job\/\d+\/[^/]+/i.test(pathname) ? parsed.toString() : null;
  }

  // SA National (DPSA) & Provincial Public-Sector e-Recruitment Individual Posting URLs
  if (host === 'dpsa.gov.za' || host.endsWith('.dpsa.gov.za')) {
    if (hasExplicitJobIdQuery) return parsed.toString();
    if (/^\/vacancy-circular\/[^/]+\/[^/]+/i.test(pathname) || /\.(?:pdf)$/i.test(pathname)) {
      return parsed.toString();
    }
    if (/^\/(?:vacancy|post|posts)\/[^/]+/i.test(pathname)) {
      return parsed.toString();
    }
    return null;
  }

  if (host.endsWith('.gov.za') || host.endsWith('.erecruit.co')) {
    if (hasExplicitJobIdQuery) return parsed.toString();
    const idParam = parsed.searchParams.get('id');
    if (idParam && idParam.trim().length >= 2) return parsed.toString();
    if (/\/(?:vacancy|vacancies|post|posts|job|jobs\/view|jobs\/detail|circular)\/[^/]+/i.test(pathname)) {
      return !GENERIC_LIST_PATHS.has(lowerPath) ? parsed.toString() : null;
    }
  }

  // 2. Reject known generic/directory portals that do not expose stable direct-apply links
  if (GENERIC_PORTAL_HOSTS.some((blocked) => host === blocked || host.endsWith(`.${blocked}`))) {
    return null;
  }

  if (host === 'jobjack.co.za' || host === 'www.jobjack.co.za') {
    return /^\/job\/[^/]+/i.test(pathname) ? parsed.toString() : null;
  }

  if (host === 'pnet.co.za' || host === 'www.pnet.co.za') {
    return /--\d+\.html$/i.test(pathname) || /^\/job\/\d+/i.test(pathname) ? parsed.toString() : null;
  }

  if (host === 'careers24.com' || host === 'www.careers24.com') {
    return /^\/jobs\/(?:view|detail)\//i.test(pathname) || /\/\d{5,}\/?$/i.test(pathname)
      ? parsed.toString()
      : null;
  }

  if (host === 'careerjunction.co.za' || host === 'www.careerjunction.co.za') {
    return /^\/jobs\/\d+/i.test(pathname) || /-\d{5,}$/i.test(pathname) ? parsed.toString() : null;
  }

  if (host === 'jobmail.co.za' || host === 'www.jobmail.co.za') {
    return /\/\d{5,}/i.test(pathname) ? parsed.toString() : null;
  }

  if (host === 'offerzen.com' || host === 'www.offerzen.com') {
    return null;
  }

  // 3. Reject root homepages and generic careers/jobs listing paths (unless carrying an explicit job ID param)
  if (GENERIC_LIST_PATHS.has(lowerPath) && !hasExplicitJobIdQuery) {
    return null;
  }

  // Reject search/filter/category paths without an explicit job ID
  if (
    !hasExplicitJobIdQuery &&
    (/\/(?:search|results|category|categories|location|locations|province)\b/i.test(lowerPath) ||
      parsed.searchParams.has('keywords') ||
      parsed.searchParams.has('q') ||
      parsed.searchParams.has('search'))
  ) {
    return null;
  }

  if (hasExplicitJobIdQuery) {
    return parsed.toString();
  }

  // Require at least 2 meaningful path segments or a segment containing an ID/slug (avoid /careers/foo-overview style guesses)
  const segments = pathname.split('/').filter(Boolean);
  if (segments.length >= 2) {
    return parsed.toString();
  }

  return null;
}

export function isDirectJobApplicationUrl(rawUrl?: string | null): boolean {
  return normalizeDirectJobApplicationUrl(rawUrl) !== null;
}

const COMPANY_LEGAL_NOISE = new Set([
  'pty',
  'ltd',
  'limited',
  'inc',
  'incorporated',
  'corp',
  'corporation',
  'soc',
  'npc',
  'rf',
  'llc',
  'plc',
  'gmbh',
  'holdings',
  'holding',
  'group',
  'south',
  'africa',
  'sa',
  'co',
  'za',
  'the',
  'and',
  'of',
  'for',
]);

const GENERIC_COMPANY_DESCRIPTORS = new Set([
  'bank',
  'company',
  'services',
  'service',
  'solutions',
  'solution',
  'systems',
  'system',
  'digital',
  'tech',
  'technology',
  'technologies',
  'software',
  'consulting',
  'consultants',
  'partners',
  'capital',
  'finance',
  'financial',
  'insurance',
  'assurance',
  'health',
  'healthcare',
  'medical',
  'pharma',
  'retail',
  'stores',
  'foods',
  'food',
  'energy',
  'power',
  'mining',
  'resources',
  'logistics',
  'transport',
  'freight',
  'engineering',
  'construction',
  'security',
  'management',
  'international',
  'global',
  'national',
  'regional',
  'local',
  'public',
  'private',
  'city',
  'town',
  'metro',
  'municipality',
  'department',
  'ministry',
  'council',
  'board',
  'agency',
  'authority',
  'institute',
  'academy',
  'college',
  'university',
  'school',
  'hospital',
  'clinic',
  'centre',
  'center',
  'network',
  'media',
  'communications',
  'telecom',
  'telecoms',
  'mobile',
  'labs',
  'studio',
  'works',
  'care',
  'jobs',
  'careers',
  'vacancies',
  'recruit',
  'recruitment',
  'talent',
  'staffing',
  'human',
  'people',
  'work',
  'first',
  'united',
  'new',
  'royal',
  'express',
  'trust',
  'fund',
  'foundation',
  'project',
  'projects',
  'enterprise',
  'enterprises',
  'industries',
  'industrial',
  'manufacturing',
  'trading',
]);

const GENERIC_HOST_LABELS = new Set([
  'www',
  'co',
  'za',
  'com',
  'org',
  'net',
  'gov',
  'ac',
  'edu',
  'io',
  'uk',
  'us',
  'eu',
  'info',
  'biz',
  'careers',
  'career',
  'vacancies',
  'vacancy',
  'jobs',
  'job',
  'apply',
  'recruit',
  'recruitment',
  'talent',
  'hr',
  'portal',
  'app',
  'myworkdayjobs',
  'recruitee',
  'breezy',
  'greenhouse',
  'boards',
  'jobboards',
  'smartrecruiters',
  'workable',
  'lever',
  'ashbyhq',
  'wd1',
  'wd3',
  'wd5',
]);

export function isVerifiedEmployerLink(
  company?: string | null,
  applicationUrl?: string | null
): boolean {
  if (!company || !applicationUrl) return false;
  let parsed: URL;
  try {
    parsed = new URL(applicationUrl.trim());
  } catch {
    return false;
  }

  const hostLabels = parsed.hostname
    .toLowerCase()
    .split('.')
    .map((l) => l.replace(/[^a-z0-9]/g, ''))
    .filter((l) => l.length >= 2 && !GENERIC_HOST_LABELS.has(l));

  if (hostLabels.length === 0) return false;

  const rawCompanyTokens = company
    .replace(/\([^)]*\)/g, ' ')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

  const preAcronymTokens = rawCompanyTokens.filter(
    (t) => !['pty', 'ltd', 'limited', 'inc', 'corp', 'soc', 'npc', 'rf', 'co', 'the', 'and', 'of'].includes(t)
  );
  const acronym =
    preAcronymTokens.length >= 3
      ? preAcronymTokens.map((t) => t[0]).join('')
      : '';

  const coreTokens = rawCompanyTokens.filter((t) => !COMPANY_LEGAL_NOISE.has(t));
  const joinedSlug = coreTokens.join('');
  const brandTokens = coreTokens.filter(
    (t) => t.length >= 3 && !GENERIC_COMPANY_DESCRIPTORS.has(t)
  );

  for (const label of hostLabels) {
    if (joinedSlug.length >= 3 && (label === joinedSlug || (joinedSlug.length >= 4 && (label.includes(joinedSlug) || joinedSlug.includes(label)) && label.length >= 4))) {
      return true;
    }
    if (acronym.length >= 3 && label === acronym) {
      return true;
    }
    for (const token of brandTokens) {
      if (label === token) return true;
      if (token.length >= 5 && label.includes(token)) return true;
    }
  }

  return false;
}

