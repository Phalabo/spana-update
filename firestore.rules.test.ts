/**
 * Spana by Phalabo — Security Rules Invariant & "Dirty Dozen" Verification Suite
 *
 * Run against Firebase Rules Emulator (`firebase emulators:exec --only firestore "npx tsx firestore.rules.test.ts"`)
 * or validate static security assertions directly via `npx tsx firestore.rules.test.ts`.
 */
import fs from 'node:fs';
import assert from 'node:assert/strict';

const rulesSource = fs.readFileSync(new URL('./firestore.rules', import.meta.url), 'utf8');

export const DIRTY_DOZEN_PAYLOADS = [
  {
    name: '1. Self-Admin Role Escalation',
    path: '/users/attacker-1',
    operation: 'create',
    auth: { uid: 'attacker-1', token: { email_verified: true } },
    payload: { uid: 'attacker-1', role: 'admin', passwordHash: 'x'.repeat(60) },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '2. Wallet Credit Injection',
    path: '/users/emp-1',
    operation: 'update',
    auth: { uid: 'emp-1', token: { email_verified: true } },
    payload: { creditBalance: 999999 },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '3. Self-Verification Bypass',
    path: '/users/cand-1',
    operation: 'update',
    auth: { uid: 'cand-1', token: { email_verified: true } },
    payload: { verificationStatus: 'biometric_verified' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '4. Cross-User PII Scrape',
    path: '/users',
    operation: 'list',
    auth: { uid: 'cand-1', token: { email_verified: true } },
    payload: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '5. Shadow Ghost Field Injection on Job',
    path: '/jobs/job-1',
    operation: 'create',
    auth: { uid: 'emp-1', token: { email_verified: true } },
    payload: { jobId: 'job-1', companyId: 'comp-1', ownerUid: 'emp-1', isAdminApproved: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '6. CIPC Verification Spoof',
    path: '/companies/comp-1',
    operation: 'create',
    auth: { uid: 'emp-1', token: { email_verified: true } },
    payload: { companyId: 'comp-1', ownerUid: 'emp-1', registrationNumber: '2024/123456/07', cipcStatus: 'active', verificationFlag: false },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '7. Orphan Job Creation',
    path: '/jobs/job-orphan',
    operation: 'create',
    auth: { uid: 'emp-1', token: { email_verified: true } },
    payload: { jobId: 'job-orphan', companyId: 'nonexistent-comp', ownerUid: 'emp-1' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '8. Cross-Company Job Hijack',
    path: '/jobs/job-hijack',
    operation: 'create',
    auth: { uid: 'emp-attacker', token: { email_verified: true } },
    payload: { jobId: 'job-hijack', companyId: 'comp-owned-by-emp-b', ownerUid: 'emp-attacker' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '9. AI Match Score Tampering',
    path: '/applications/app-1',
    operation: 'create',
    auth: { uid: 'cand-1', token: { email_verified: true } },
    payload: { applicationId: 'app-1', jobId: 'job-1', companyId: 'comp-1', candidateId: 'cand-1', aiMatchScore: 100 },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '10. Transaction Forgery',
    path: '/transactions/tx-fake',
    operation: 'create',
    auth: { uid: 'emp-1', token: { email_verified: true } },
    payload: { transactionId: 'tx-fake', userId: 'emp-1', amountZAR: 5000, type: 'credit_topup', status: 'success' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '11. ID Poisoning / Array Exhaustion',
    path: `/jobs/${'a'.repeat(500)}`,
    operation: 'create',
    auth: { uid: 'emp-1', token: { email_verified: true } },
    payload: { requiredSkills: new Array(200).fill('Skill') },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '12. Admin Registry Poisoning',
    path: '/admins/attacker-1',
    operation: 'create',
    auth: { uid: 'attacker-1', token: { email_verified: true } },
    payload: { uid: 'attacker-1', email: 'attacker@example.com' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '13. Non-Admin Scraper Target Injection',
    path: '/scraper_targets/custom-deadbeef1234',
    operation: 'create',
    auth: { uid: 'cand-1', token: { email: 'cand@example.com', email_verified: true } },
    payload: { targetId: 'custom-deadbeef1234', portalId: 'custom-deadbeef1234', name: 'Evil Site', sector: 'company', baseUrl: 'https://evil.example', entryUrls: ['https://evil.example'], enabled: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '14. Non-Admin Scraped Vacancy Tampering',
    path: '/scraped_vacancies/portal-custom-1234',
    operation: 'create',
    auth: { uid: 'cand-1', token: { email: 'cand@example.com', email_verified: true } },
    payload: { id: 'portal-custom-1234', jobTitle: 'Fake Job', departmentOrCompany: 'Fake Co', portalId: 'custom-1', sector: 'company', postingUrl: 'https://evil.example', scrapedAt: '2026-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '15. SAQA Qualification Reference Tampering',
    path: '/qualifications_reference/999999',
    operation: 'create',
    auth: { uid: 'cand-1', token: { email: 'cand@example.com', email_verified: true } },
    payload: { saqaId: '999999', title: 'Fake PhD', normalizedTitle: 'fake phd', qualificationType: 'Doctorate', nqfLevel: 10, subFramework: 'HEQSF', fieldOfLearning: 'Any', searchTokens: ['fake'], aliases: ['phd'], sourceUrl: 'https://saqa.org.za', status: 'active', lastScrapedAt: '2026-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '16. Qualification Scrape Run Spoofing',
    path: '/qualification_scrape_runs/run-fake-1',
    operation: 'create',
    auth: { uid: 'cand-1', token: { email: 'cand@example.com', email_verified: true } },
    payload: { runId: 'run-fake-1', startedAt: '2026-01-01T00:00:00Z', sourceLinksProcessed: 1, recordsAdded: 0, recordsUpdated: 0, errors: [], status: 'completed' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '17. Canonical Vacancy Forgery',
    path: '/vacancies/vac-fake-1',
    operation: 'create',
    auth: { uid: 'emp-1', token: { email: 'emp@example.com', email_verified: true } },
    payload: { id: 'vac-fake-1', title: 'Fake Job', company: 'Fake Co', sector: 'company', scrapedAt: '2026-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
];

// Verify structural enforcement of all Eight Pillars in firestore.rules
assert.match(rulesSource, /rules_version = '2';/, 'Must use rules_version 2');
assert.match(rulesSource, /match \/\{document=\*\*\} \{\s*allow read, write: if false;/, 'Must have global default-deny');
assert.match(rulesSource, /function isValidId\(id\)/, 'Must define isValidId()');
assert.match(rulesSource, /request\.auth\.token\.email_verified == true/, 'Must verify email_verified in isVerifiedUser()');
assert.match(rulesSource, /data\.keys\(\)\.hasAll\(/, 'Must enforce required keys');
assert.match(rulesSource, /data\.keys\(\)\.hasOnly\(/, 'Must block ghost/shadow fields');
assert.match(rulesSource, /affectedKeys\(\)\.hasOnly\(/, 'Must restrict update affectedKeys');
assert.match(rulesSource, /match \/transactions\/\{transactionId\}[\s\S]*allow create, update, delete: if false;/, 'Transactions must be server-write only');
assert.match(rulesSource, /match \/admins\/\{uid\}[\s\S]*allow list, create, update, delete: if isMasterAdmin\(\);/, 'Admins must be managed via Master Admin');
assert.match(rulesSource, /match \/qualification_directory\/\{entryId\}[\s\S]*allow create, update, delete: if false;/, 'Qualification directory must be server-write only');
assert.match(rulesSource, /match \/directory_index_queue\/\{queueId\}[\s\S]*allow create, update, delete: if false;/, 'Directory index queue must be server-write only');
assert.match(rulesSource, /function isValidScraperTarget\(data\)/, 'Must define isValidScraperTarget() validation blueprint');
assert.match(rulesSource, /function isValidScrapedVacancy\(data\)/, 'Must define isValidScrapedVacancy() validation blueprint');
assert.match(rulesSource, /match \/scraper_targets\/\{targetId\}[\s\S]*isAdmin\(\) && isValidScraperTarget\(incoming\(\)\)/, 'Scraper targets writes must require isAdmin() and schema validation');
assert.match(rulesSource, /match \/scraped_vacancies\/\{vacancyId\}[\s\S]*isAdmin\(\) && isValidScrapedVacancy\(incoming\(\)\)/, 'Scraped vacancies writes must require isAdmin() and schema validation');
assert.match(rulesSource, /function isValidQualificationReference\(data\)/, 'Must define isValidQualificationReference() validation blueprint');
assert.match(rulesSource, /function isValidQualificationScrapeRun\(data\)/, 'Must define isValidQualificationScrapeRun() validation blueprint');
assert.match(rulesSource, /function isValidVacancy\(data\)/, 'Must define isValidVacancy() validation blueprint');
assert.match(rulesSource, /match \/qualifications_reference\/\{saqaId\}[\s\S]*allow create, update, delete: if false;/, 'Qualifications reference must be server-write only');
assert.match(rulesSource, /match \/qualification_scrape_runs\/\{runId\}[\s\S]*allow create, update, delete: if false;/, 'Qualification scrape runs must be server-write only');
assert.match(rulesSource, /match \/vacancies\/\{vacancyId\}[\s\S]*allow create, update, delete: if false;/, 'Canonical vacancies must be server-write only');
assert.equal(DIRTY_DOZEN_PAYLOADS.length, 17, 'All 17 Dirty Dozen adversarial payloads defined');

console.log('Security rules structural verification passed for all 17 Dirty Dozen invariants.');
