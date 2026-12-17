import assert from 'node:assert/strict';
import {
  buildCanonicalQualificationRecord,
  inferNqfLevelFromType,
  parseQualificationRecordsFromResponse,
  populateSouthAfricanAliases,
  runQualificationReferenceScrape,
} from '../qualificationReferenceScraperService.ts';
import {
  extractQuerySignalsFromLines,
  extractRawQualificationLines,
  normalizeCandidateQualificationsWithReference,
  resolveVacancyQualificationRequirements,
} from '../qualificationResolverService.ts';
import {
  batchUpsertDocs,
  clearCollection,
  deactivateStaleQualifications,
  getDocById,
  queryQualificationsReference,
} from '../../db/firestoreStore.ts';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildCandidateStructuredSections,
  dedupeSynonymousRequirements,
  evaluateApplyPrerequisitesAndScore,
  expandCompoundQualificationRequirements,
  expandEitherOrQualificationOptions,
  extractRegistrationsAndLicences,
  extractVacancyStructuredSections,
  isDisciplineCompatible,
  splitCompoundRequirementClauses,
} from '../../../src/utils/qualificationHierarchy.ts';
import {
  extractVacancyProfileBuckets,
  hasCompactCardMissingCoreRequirements,
} from '../../../src/utils/vacancyProfileBuckets.ts';
import {
  DRIVING_LICENSE_OPTIONS,
  extractCandidateMatchParameters,
  formatShortDrivingLicense,
} from '../../../src/utils/cvMatchParameters.ts';
import { formatSalaryBullets } from '../../../src/utils/salaryFilter.ts';
import {
  buildVacancyDeductionSummary,
  cleanVacancyTitle,
  convertExploreFeedItemToJobVacancy,
  formatClosingDateLabel,
} from '../../../src/utils/vacancyDeductionSummary.ts';
import { computeHybridMatchBreakdown, scoreVacancyForResume } from '../../../src/utils/matchingEngine.ts';
import {
  buildDeterministicQualificationDeduction,
  convertPortalPostingsToExploreItems,
  convertPortalPostingsToVacancies,
  crawlSinglePortal,
  getCachedPortalScraperSnapshot,
  getIndependentVacanciesFilePath,
  isVacancyClosedOrExpired,
  MAX_VACANCIES_PER_PAGE,
  PoliteDomainRateLimiter,
  pullIndependentVacanciesFile,
  readIndependentVacanciesFile,
  writeIndependentVacanciesFile,
  type SaPortalTarget,
} from '../saPortalScraperService.ts';
import { checkSequentialHardGateFast, evaluateSequentialMatch } from '../backendMatchingEngine.ts';
import { extractSalaryIntelligence, extractStructuredVacancyDetails } from '../vacancyExtractor.ts';
import { buildDeterministicDeducedBundleForVacancy } from '../vacancyHashDeductionService.ts';
import { analyzeVacancyOnce } from '../vacancyAnalysisService.ts';
import type { ResumeData } from '../../../src/types/resume.ts';
import type { JobVacancy } from '../../../src/types/vacancy.ts';

async function runTests() {
  console.log('Running Hybrid SAQA/NQF Qualification Reference Engine verification suite...');

  // 1. NQF Inference & SA Shorthand Alias Population
  assert.equal(inferNqfLevelFromType('National Senior Certificate', 'Matric'), 4);
  assert.equal(inferNqfLevelFromType('Higher Certificate', 'Higher Certificate in IT'), 5);
  assert.equal(inferNqfLevelFromType('National Diploma', 'NDip Accounting'), 6);
  assert.equal(inferNqfLevelFromType('Bachelor of Technology', 'BTech Electrical'), 7);
  assert.equal(inferNqfLevelFromType('Honours Degree', 'BCom Honours'), 8);
  assert.equal(inferNqfLevelFromType("Master's Degree", 'MBA'), 9);
  assert.equal(inferNqfLevelFromType('Doctoral Degree', 'PhD'), 10);

  const matricAliases = populateSouthAfricanAliases('National Senior Certificate', 'National Senior Certificate', 4);
  assert.ok(matricAliases.includes('matric'));
  assert.ok(matricAliases.includes('grade 12'));
  assert.ok(matricAliases.includes('nsc'));

  const ndipAliases = populateSouthAfricanAliases('National Diploma: Accounting', 'National Diploma', 6);
  assert.ok(ndipAliases.includes('ndip'));
  assert.ok(ndipAliases.includes('n.dip'));

  const natedAliases = populateSouthAfricanAliases('National Certificate: N3 Engineering Studies', 'NATED Certificate', 4);
  assert.ok(natedAliases.includes('n3'));
  assert.ok(natedAliases.includes('nated'));
  assert.ok(natedAliases.includes('report 191'));

  // 2. HTML / JSON Parsing from scraped pages
  const mockHtml = `
    <table>
      <tr><th>SAQA ID</th><th>Qualification Title</th><th>NQF Level</th></tr>
      <tr><td>91761</td><td>Occupational Certificate: Electrician (Red Seal)</td><td>NQF Level 4</td></tr>
      <tr><td>101420</td><td>Bachelor of Nursing (BCur R425)</td><td>7</td></tr>
    </table>
    <a href="/search?page=2">Next</a>
  `;
  const parsedHtml = parseQualificationRecordsFromResponse(mockHtml, 'text/html', 'https://regqs.saqa.org.za/list');
  assert.equal(parsedHtml.records.length, 2);
  assert.equal(parsedHtml.records[0].saqaId, '91761');
  assert.equal(parsedHtml.nextLinks[0], 'https://regqs.saqa.org.za/search?page=2');

  // 3. Batch-500 upserts & soft deactivation (inactive rather than delete) + run metrics
  await clearCollection('qualifications_reference');
  await clearCollection('qualification_scrape_runs');

  const staleRecord = buildCanonicalQualificationRecord(
    {
      saqaId: '888888',
      title: 'Deprecated Legacy Certificate in Filing',
      nqfLevel: 3,
      sourceUrl: 'https://regqs.saqa.org.za/',
    },
    '2025-01-01T00:00:00.000Z'
  );
  await batchUpsertDocs('qualifications_reference', [{ id: staleRecord.saqaId, data: staleRecord }], 500);

  const runLog = await runQualificationReferenceScrape({
    triggeredBy: 'test_suite',
    skipRemoteFetch: true,
    deactivateMissing: true,
  });
  assert.equal(runLog.status, 'completed');
  assert.ok(runLog.recordsAdded >= 40, 'Should upsert canonical baseline records');
  assert.equal(runLog.recordsDeactivated, 1, 'Deprecated unseen record must be marked inactive rather than deleted');

  const afterDeactivate = await getDocById<any>('qualifications_reference', '888888');
  assert.ok(afterDeactivate, 'Deprecated record must still exist in Firestore');
  assert.equal(afterDeactivate.status, 'inactive', 'Deprecated record must be inactive');

  // Confirm bounded query excludes inactive records & returns <= 15 results
  const queried = await queryQualificationsReference<any>({
    aliases: ['r425', 'matric'],
    tokens: ['nursing', 'accounting'],
    limit: 15,
  });
  assert.ok(queried.length > 0 && queried.length <= 15);
  assert.ok(queried.every((d) => d.status === 'active'));

  // Verify cursor deactivation function directly on > 500 check
  const activeBefore = await getDocById<any>('qualifications_reference', '49647');
  assert.equal(activeBefore?.status, 'active');
  const zeroDeact = await deactivateStaleQualifications(new Set(['49647']), '2020-01-01T00:00:00.000Z', 500);
  assert.equal(zeroDeact, 0);

  // 4. Raw line extraction (no emails/salaries) + Hybrid Resolver (deterministic + generic fallback_llm)
  const nursingText = `
    POST: OPERATIONAL MANAGER NURSING (PN-B3)
    • Do you have a grade 12 Basic qualification accredited with the South Africa Nursing Council in terms of Government Notice 425, i.e., a diploma/degree in Nursing as a professional nurse?
    • Do you have a minimum of 8 years of appropriate and recognizable experience in Nursing after registration as a Professional Nurse with the South African Nursing Council?
    • Do you have a Diploma/Degree in Nursing Management/ Health Service Management qualification registered with the South African Nursing Council?
    ENQUIRIES: Ms. M.A. Ngobeni - ngobeni.mixo@gauteng.gov.za
    SALARY: R645 720 per annum
  `;
  const rawLines = extractRawQualificationLines({ originalText: nursingText, title: 'Operational Manager Nursing' });
  assert.ok(rawLines.length >= 2);
  assert.ok(rawLines.every((l) => !l.includes('@gauteng.gov.za')), 'Must ignore email lines');

  const resolvedNursing = await resolveVacancyQualificationRequirements(
    { originalText: nursingText, title: 'Operational Manager Nursing' },
    { allowLlm: false }
  );
  assert.ok(resolvedNursing.minimumNqfLevel >= 4 && resolvedNursing.minimumNqfLevel <= 6);
  assert.ok(resolvedNursing.matchedQualifications.length >= 1, 'Should resolve SANC R425 / Nursing SAQA records');
  assert.equal(resolvedNursing.resolutionMethod, 'deterministic');

  const genericVacancy = await resolveVacancyQualificationRequirements(
    {
      title: 'Administrator',
      originalText: 'Minimum requirement: Any NQF Level 6 qualification or relevant 3-year tertiary qualification.',
    },
    { allowLlm: false }
  );
  assert.equal(genericVacancy.minimumNqfLevel, 6);
  assert.equal(genericVacancy.resolutionMethod, 'deterministic');
  assert.equal(genericVacancy.matchedQualifications.length, 0);

  // 5. Candidate CV normalization + Matching Scoring (Full 30/30 vs Partial ~18/30 = 60% vs Fail 0)
  const candidateDegreeResume: ResumeData = {
    personalInfo: {
      fullName: 'Thabo Mokoena',
      email: 'thabo@example.com',
      phone: '0821234567',
      location: 'Pretoria',
      title: 'Financial Accountant',
    },
    summary: 'Completed BCom Accounting with 4 years accounting experience.',
    experience: [
      {
        id: 'exp-1',
        role: 'Accountant',
        company: 'FinCorp SA',
        location: 'Pretoria',
        startDate: '2021-01',
        endDate: '2025-01',
        isCurrent: false,
        highlights: ['Managed general ledger, reconciliations, VAT, and financial reporting'],
      },
    ],
    education: [
      {
        id: 'edu-1',
        institution: 'University of Pretoria',
        degree: 'Bachelor of Commerce (BCom) Accounting',
        field: 'Accounting',
        graduationDate: '2020-12',
        enrollmentStatus: 'completed',
      },
    ],
    skills: { technical: ['Financial Reporting', 'VAT', 'Excel'], soft: ['Accuracy'], tools: ['SAP'] },
    projects: [],
    certifications: [],
    languages: [{ language: 'English', proficiency: 'Fluent' }],
  };

  const normalizedCand = await normalizeCandidateQualificationsWithReference(candidateDegreeResume);
  assert.ok(normalizedCand.length === 1);
  assert.equal(normalizedCand[0].nqfLevel, 7);
  assert.equal(normalizedCand[0].saqaId, '72887');

  const accountingVacancy: JobVacancy = {
    id: 'vac-acc-1',
    title: 'Senior Accountant',
    company: 'Dept of Treasury',
    recruiterName: 'Treasury HR',
    recruiterRole: 'HR',
    recruiterEmail: '',
    city: 'Pretoria',
    province: 'Gauteng',
    industry: 'Finance',
    workType: 'On-site',
    employmentType: 'Permanent',
    jobLevel: 'Senior',
    salaryRange: 'R450,000 p.a.',
    experienceRequired: '3 years',
    educationRequired: 'BCom Accounting (NQF 7) or equivalent',
    description: 'Requires BCom Accounting (NQF 7) or equivalent',
    responsibilities: ['Financial reporting'],
    requirements: ['BCom Accounting (NQF 7) or equivalent'],
    skills: ['Financial Reporting', 'Excel'],
    postedDate: 'Recent',
    qualificationRequirements: {
      matchedQualifications: [
        {
          saqaId: '72887',
          title: 'Bachelor of Commerce (BCom) in Accounting / Financial Management',
          nqfLevel: 7,
          qualificationType: "Bachelor's Degree",
          fieldOfLearning: 'Business, Commerce and Management Studies',
          matchConfidence: 0.95,
          matchType: 'exact',
        },
      ],
      minimumNqfLevel: 7,
      preferredNqfLevel: null,
      acceptsEquivalent: true,
      experienceAlternativeAllowed: true,
      resolutionMethod: 'deterministic',
      rawRequirementLines: ['BCom Accounting (NQF 7) or equivalent'],
      explanation: 'SAQA 72887 required (min NQF 7).',
      resolvedAt: new Date().toISOString(),
    },
  };

  // Full match: candidate has BCom Accounting (NQF 7)
  const fullScoreResult = evaluateApplyPrerequisitesAndScore({
    resume: {
      ...candidateDegreeResume,
      aiDeducedProfile: {
        qualificationLevel: 'Bachelor of Commerce (BCom) Accounting',
        nqfLevel: 7,
        formalTier: 4,
        specialization: 'Accounting',
        experienceLevel: 'Intermediate & Skilled',
        experienceYears: 4,
        deducedSkills: ['Financial Reporting', 'Excel'],
        confidence: 'high',
        normalizedQualifications: normalizedCand,
      },
    },
    vacancy: accountingVacancy,
    candidateYears: 4,
  });
  assert.equal(fullScoreResult.prerequisitesPassed, true);
  assert.equal(fullScoreResult.formalQualificationsCompliance.score, 30, 'Full NQF + SAQA match should score 30/30');

  // Partial match: candidate has National Diploma Accounting (NQF 6) vs min NQF 7 with acceptsEquivalent=true -> ~18/30 (60%)
  const ndipResume: ResumeData = {
    ...candidateDegreeResume,
    education: [
      {
        id: 'edu-ndip',
        institution: 'TUT',
        degree: 'National Diploma: Accounting',
        field: 'Accounting',
        graduationDate: '2020-12',
        enrollmentStatus: 'completed',
      },
    ],
  };
  const partialScoreResult = evaluateApplyPrerequisitesAndScore({
    resume: ndipResume,
    vacancy: accountingVacancy,
    candidateYears: 4,
  });
  assert.equal(partialScoreResult.prerequisitesPassed, true, 'NQF -1 with equivalent pathway should pass gate');
  assert.equal(partialScoreResult.formalQualificationsCompliance.score, 18, 'NQF -1 equivalent pathway must award 18/30 (60%)');

  // Gate fail: candidate only has Grade 12 (NQF 4) for NQF 7 Accounting role
  const matricOnlyResume: ResumeData = {
    ...candidateDegreeResume,
    education: [
      {
        id: 'edu-matric',
        institution: 'High School',
        degree: 'National Senior Certificate (Grade 12)',
        field: 'General',
        graduationDate: '2018-12',
        enrollmentStatus: 'completed',
      },
    ],
  };
  const failScoreResult = evaluateApplyPrerequisitesAndScore({
    resume: matricOnlyResume,
    vacancy: accountingVacancy,
    candidateYears: 4,
  });
  assert.equal(failScoreResult.prerequisitesPassed, false);
  assert.equal(failScoreResult.formalQualificationsCompliance.score, 0);

  // 6. Prerequisite Sub-Layer: Level Met -> Compare Actual Vacancy Qualification vs User's Qualification
  const eduDiplomaVacancy: JobVacancy = {
    ...accountingVacancy,
    id: 'vac-edu-dip',
    title: 'Education Administrator',
    industry: 'Education',
    educationRequired: 'National Diploma in Education',
    description: 'Minimum requirement: National Diploma in Education.',
    requirements: ['National Diploma in Education'],
    skills: ['Curriculum Support', 'Record Keeping'],
    qualificationRequirements: undefined,
  };

  const officeAdminResume: ResumeData = {
    ...candidateDegreeResume,
    education: [
      {
        id: 'edu-oa',
        institution: 'TVET College',
        degree: 'National Diploma in Office Administration',
        field: 'Office Administration',
        graduationDate: '2021-12',
        enrollmentStatus: 'completed',
      },
    ],
  };

  const eduMismatchResult = evaluateApplyPrerequisitesAndScore({
    resume: officeAdminResume,
    vacancy: eduDiplomaVacancy,
    candidateYears: 4,
  });
  assert.equal(eduMismatchResult.prerequisitesPassed, false, 'Diploma in Office Admin must NOT meet Diploma in Education prerequisite');
  assert.equal(eduMismatchResult.totalScore, 0);
  const eduDiplomaTier = eduMismatchResult.prerequisiteCascade.find((t) => t.key === 'diploma');
  assert.equal(eduDiplomaTier?.status, 'not_met');
  assert.equal(eduDiplomaTier?.qualificationComparison?.levelMet, true, 'Diploma level IS met even though qualification field mismatched');
  assert.equal(eduDiplomaTier?.qualificationComparison?.matchType, 'mismatch');
  assert.equal(eduDiplomaTier?.qualificationComparison?.passed, false);
  assert.ok(eduDiplomaTier?.qualificationComparison?.candidateQualification?.includes('Office Administration'));

  // Relevant qualification in Education (BEd) must pass Diploma in Education prerequisite
  const bedResume: ResumeData = {
    ...candidateDegreeResume,
    education: [
      {
        id: 'edu-bed',
        institution: 'UNISA',
        degree: 'Bachelor of Education (BEd)',
        field: 'Education',
        graduationDate: '2021-12',
        enrollmentStatus: 'completed',
      },
    ],
  };
  const eduPassResult = evaluateApplyPrerequisitesAndScore({
    resume: bedResume,
    vacancy: eduDiplomaVacancy,
    candidateYears: 4,
  });
  assert.equal(eduPassResult.prerequisitesPassed, true, 'Bachelor of Education must meet Diploma in Education prerequisite');
  const eduPassTier = eduPassResult.prerequisiteCascade.find((t) => t.key === 'diploma');
  assert.equal(eduPassTier?.qualificationComparison?.levelMet, true);
  assert.equal(eduPassTier?.qualificationComparison?.passed, true);
  assert.equal(eduPassTier?.qualificationComparison?.matchType, 'exact');

  // Unlisted specific discipline ("Diploma in Horticulture") must reject unrelated Diploma in Office Admin
  const hortiVacancy: JobVacancy = {
    ...eduDiplomaVacancy,
    id: 'vac-horti',
    title: 'Parks Technician',
    educationRequired: 'National Diploma in Horticulture',
    description: 'Requires National Diploma in Horticulture.',
    requirements: ['National Diploma in Horticulture'],
    qualificationRequirements: undefined,
  };
  const hortiMismatchResult = evaluateApplyPrerequisitesAndScore({
    resume: officeAdminResume,
    vacancy: hortiVacancy,
    candidateYears: 4,
  });
  assert.equal(hortiMismatchResult.prerequisitesPassed, false, 'Diploma in Office Admin must NOT match Diploma in Horticulture');
  const hortiTier = hortiMismatchResult.prerequisiteCascade.find((t) => t.key === 'diploma');
  assert.equal(hortiTier?.qualificationComparison?.levelMet, true);
  assert.equal(hortiTier?.qualificationComparison?.matchType, 'mismatch');

  // Broad SAQA organizing field ("Business, Commerce and Management Studies") must NOT allow Public Admin to pass Accounting
  const accDipMismatch = evaluateApplyPrerequisitesAndScore({
    resume: officeAdminResume,
    vacancy: accountingVacancy,
    candidateYears: 4,
  });
  assert.equal(accDipMismatch.prerequisitesPassed, false, 'Diploma in Office Admin must NOT meet BCom Accounting even though both share Business/Commerce field');

  // Verify extractQuerySignalsFromLines stays bounded <= 10 tokens/aliases for Firestore array-contains-any cap
  const bigSignals = extractQuerySignalsFromLines(
    ['Matric Grade 12 NSC NCV N3 N4 N5 N6 NDip BTech BCom BSc BCur LLB PGDip PGCE Honours MBA PhD Red Seal'],
    'Test'
  );
  assert.ok(bigSignals.aliases.length <= 10);
  assert.ok(bigSignals.tokens.length <= 10);

  // 7. Strict Parse System (Inference and Deduction Turned Off)
  const ceoLowTierResolved = await resolveVacancyQualificationRequirements(
    {
      title: 'Chief Executive Officer',
      originalText: 'POST: Chief Executive Officer. Minimum requirement: Grade 12 / Matric.',
      educationRequired: 'Grade 12',
      requirements: ['Minimum requirement: Grade 12'],
    },
    { allowLlm: false }
  );
  assert.equal(ceoLowTierResolved.discrepancyFlagged, false, 'Inference/deduction is turned off');
  assert.equal(ceoLowTierResolved.industryStandardInferred, false);

  const adminClerkResolved = await resolveVacancyQualificationRequirements(
    {
      title: 'Administration Clerk',
      originalText: 'Minimum requirement: Grade 12 / Matric certificate.',
      requirements: ['Grade 12 / Matric certificate'],
    },
    { allowLlm: false }
  );
  assert.equal(adminClerkResolved.discrepancyFlagged, false);
  assert.equal(adminClerkResolved.industryStandardInferred, false);

  // 8. Dentistry / Clinical HPCSA-only (No SANC default) + jobTitles indexed lookup
  const dentistByJobTitle = await queryQualificationsReference<any>({
    jobTitle: 'Dentist Grade 1',
    limit: 10,
  });
  assert.ok(
    dentistByJobTitle.some((q) => q.saqaId === '74210' || /dental|dentistry/i.test(q.title)),
    'Job-title indexed lookup must retrieve BDS/BChD Dentistry record'
  );

  const dentistResolved = await resolveVacancyQualificationRequirements(
    {
      title: 'Dentist Grade 1',
      originalText:
        'POST: DENTIST GRADE 1\nDepartment of Health\nInstitution: Chris Hani Baragwanath Academic Hospital\nRequirements: Bachelor of Dental Surgery (BDS / BChD) degree that allows registration with the HPCSA as a Dentist. Current registration with HPCSA.',
    },
    { allowLlm: false }
  );
  assert.ok(dentistResolved.minimumNqfLevel >= 8, 'Dentist requires NQF >= 8');
  assert.ok(
    dentistResolved.matchedQualifications.some((m) => /dentist|dental\s+surgery/i.test(m.title)),
    'Dentist post must match BDS/BChD records'
  );

  const dentistDeduction = buildDeterministicQualificationDeduction({
    id: 'test-dentist-1',
    jobTitle: 'Dentist Grade 1',
    departmentOrCompany: 'Chris Hani Baragwanath Academic Hospital',
    portalId: 'test',
    portalName: 'Test Portal',
    sector: 'public_sector',
    location: 'Johannesburg',
    province: 'Gauteng',
    industry: 'Healthcare',
    requiredQualifications: [
      'BDS or BChD degree in Dental Surgery allowing registration with HPCSA as a Dentist',
      'No experienced required',
    ],
    duties: ['Provide clinical dental care and oral surgery to hospital patients'],
    closingDate: '2027-03-15',
    closingDateRaw: '15 March 2027',
    salary: 'R895 000 per annum',
    referenceNumber: 'CHBAH-DEN-01',
    postingUrl: 'https://example.gov.za/jobs/dentist',
    discoveredFromUrl: 'https://example.gov.za/jobs',
    scrapedAt: new Date().toISOString(),
    description: 'Dentist Grade 1 at Chris Hani Baragwanath Academic Hospital',
    experienceRequired: 'No experience required',
    educationRequired: 'Bachelor of Dental Surgery (BDS / BChD)',
    skills: ['Dental Surgery', 'Employer', 'Chris Hani Baragwanath Academic Hospital'],
    qualificationsUnclear: false,
  });
  assert.ok(
    dentistDeduction.professionalRegistrations.includes('HPCSA Registration'),
    'Dentist must require HPCSA Registration'
  );
  assert.ok(
    !dentistDeduction.professionalRegistrations.some((r) => /sanc|nursing/i.test(r)),
    'Dentist must NEVER default to SANC Nursing Registration'
  );
  assert.ok(
    !dentistDeduction.skillsRequired?.some((s) => /^employer$/i.test(s) || /baragwanath/i.test(s)),
    'Skills must never contain Employer or institution name'
  );

  // 9. Apply 50% match threshold & Spana formatting/dedupe/truncation rules
  const dentistResume: ResumeData = {
    ...candidateDegreeResume,
    personalInfo: { ...candidateDegreeResume.personalInfo, title: 'Dentist', drivingLicense: 'Code B' },
    summary: 'Registered Dentist with BDS degree and HPCSA independent practice registration.',
    experience: [
      {
        id: 'exp-den',
        role: 'Dentist',
        company: 'Provincial Clinic',
        location: 'Johannesburg',
        startDate: '2022-01',
        endDate: '2025-01',
        isCurrent: false,
        highlights: ['Performed clinical dental examinations, extractions, and restorations'],
      },
    ],
    education: [
      {
        id: 'edu-bds',
        institution: 'University of the Witwatersrand',
        degree: 'Bachelor of Dental Surgery (BDS)',
        field: 'Dentistry',
        graduationDate: '2021-12',
        enrollmentStatus: 'completed',
      },
    ],
    certifications: ['HPCSA Registration'],
    skills: { technical: ['Clinical Dentistry', 'Oral Surgery'], soft: ['Patient Care'], tools: [] },
  };
  const dentistVacancy: JobVacancy = {
    ...accountingVacancy,
    id: 'vac-dentist-1',
    title: cleanVacancyTitle('DENTIST GRADE 1INTENSIVE CARE'),
    company: 'Chris Hani Baragwanath Academic Hospital',
    industry: 'Healthcare',
    educationRequired: 'Bachelor of Dental Surgery (BDS)',
    minimumQualification: 'Bachelor of Dental Surgery (BDS)',
    description: 'Dentist Grade 1 requiring BDS degree and HPCSA registration.',
    requirements: [
      'BDS degree allowing registration with HPCSA',
      'Valid South African drivers licence',
      'Valid drivers license',
    ],
    skills: ['Clinical Dentistry', 'Employer', 'Chris Hani Baragwanath Academic Hospital'],
    qualificationRequirements: dentistResolved,
  };
  assert.equal(cleanVacancyTitle('GRADE 1INTENSIVE'), 'GRADE 1 INTENSIVE');

  const dentistMatch = scoreVacancyForResume(dentistResume, dentistVacancy);
  assert.ok(dentistMatch.score >= 50, `Expected Dentist match >= 50%, got ${dentistMatch.score}`);
  assert.equal(dentistMatch.isMatch, true);

  // R425 + balanced parenthesis + driver's licence dedupe + Employer exclusion in structured sections
  const nurseR425Sections = extractVacancyStructuredSections({
    title: cleanVacancyTitle('PROFESSIONAL NURSE GRADE 1INTENSIVE'),
    company: 'Chris Hani Baragwanath Academic Hospital',
    requirements: [
      'Grade 12 with basic R425 qualification (i.e. diploma/degree in nursing) allowing registration with SANC',
      'Valid South African drivers licence',
      'Valid drivers license',
    ],
    skills: ['Patient Care', 'Employer', 'Chris Hani Baragwanath Academic Hospital'],
    description: 'Nursing duties in ICU.',
  });
  const statedQualTiers = nurseR425Sections.prerequisites.qualificationLevels.filter((t) => t.stated);
  assert.ok(
    !statedQualTiers.some((t) => t.key === 'high_school'),
    'Composite R425 clause must not duplicate under High School / Matric tier'
  );
  for (const tier of statedQualTiers) {
    const text = String(tier.requirementText || '');
    const opens = (text.match(/\(/g) || []).length;
    const closes = (text.match(/\)/g) || []).length;
    assert.equal(opens, closes, `Balanced parentheses required in tier bullet: ${text}`);
  }
  const driverReqs = nurseR425Sections.prerequisites.mandatoryRequirements.filter((m) =>
    /driver/i.test(m)
  );
  assert.equal(driverReqs.length, 1, 'South African drivers licence variants must be deduplicated');

  const cardSummary = buildVacancyDeductionSummary({
    title: 'Dentist Grade 1',
    company: 'Chris Hani Baragwanath Academic Hospital',
    skills: ['Clinical Dentistry', 'Employer', 'Chris Hani Baragwanath Academic Hospital'],
    requirements: ['BDS degree'],
  });
  assert.ok(
    !cardSummary.skills.some((s) => /^employer$/i.test(s) || /baragwanath/i.test(s)),
    'Card summary skills must exclude Employer and exact employer name'
  );

  // Closing date format "DD Mon YYYY" (e.g. 15 Mar 2027, 15 Dec 2026)
  assert.match(formatClosingDateLabel('2027-03-15'), /^15 Mar 2027/);
  assert.match(formatClosingDateLabel('2026-12-15'), /^15 Dec 2026/);

  // 10. Pure Exact-Text Heading & Sentence-by-Sentence Parsing (Zero Inference/Deduction)
  const paragraphVacancyText = `
    POST: SOCIAL WORKER GRADE 1
    DEPARTMENT OF SOCIAL DEVELOPMENT

    Minimum Requirements:
    Grade 12 with a Bachelor's degree in Social Work. Current registration with SACSSP as a Social Worker is mandatory. Candidates must hold a valid Code EB driver's licence.
    Prerequisites:
    At least 2 years post-registration social work experience in statutory child protection.
    Must Have:
    Proficiency in English and isiZulu. Clear criminal record.

    Advantageous:
    Experience with foster care court reports will be an added advantage.

    Duties:
    Render statutory social work services to children and families.
  `;

  const socialWorkerSections = extractVacancyStructuredSections({
    title: 'Social Worker Grade 1',
    industry: 'Social Services',
    originalText: paragraphVacancyText,
    description: paragraphVacancyText,
  });

  // Verify every sentence under Minimum Requirements / Prerequisites / Must Have is parsed separately
  assert.ok(
    socialWorkerSections.prerequisites.mandatoryRequirements.length >= 4,
    `Expected >= 4 parsed sentences, got ${socialWorkerSections.prerequisites.mandatoryRequirements.length}`
  );
  const allMandatoryJoined = socialWorkerSections.prerequisites.mandatoryRequirements.join(' | ');
  assert.ok(/social work/i.test(allMandatoryJoined), 'Must parse Bachelor degree in Social Work');
  assert.ok(/sacssp/i.test(allMandatoryJoined), 'Must parse SACSSP registration');
  assert.ok(/driver/i.test(allMandatoryJoined), 'Must parse driver licence requirement');
  assert.ok(/2\+?\s*years.*social work/i.test(allMandatoryJoined), 'Must parse experience sentence with context');
  assert.ok(
    !/foster care court reports/i.test(allMandatoryJoined),
    'Advantageous item must NOT leak into mandatory requirements'
  );
  assert.ok(
    !/\b(llb|law studies|legal studies|bcom law|ba law)\b/i.test(
      JSON.stringify(socialWorkerSections)
    ),
    'Social Worker vacancy must NEVER infer LLB or Law qualifications'
  );
  // Ensure "Grade 12 with a Bachelor's degree..." strips leading "Grade 12 with a" for Bachelor's tier
  const bachelorTier = socialWorkerSections.prerequisites.qualificationLevels.find(
    (t) => t.key === 'degree'
  );
  assert.ok(bachelorTier?.stated, 'Degree tier should be stated');
  assert.ok(
    !/^grade\s*12\s+with\s+a\b/i.test(bachelorTier?.requirementText || ''),
    `Bachelor tier should strip leading "Grade 12 with a", got "${bachelorTier?.requirementText}"`
  );
  assert.ok(
    !socialWorkerSections.prerequisites.qualificationLevels.some((t) => t.key === 'high_school' && t.stated),
    'Composite Grade 12 + Bachelor Social Work must not repeat under High School tier'
  );
  for (const tier of socialWorkerSections.prerequisites.qualificationLevels) {
    assert.equal(tier.acceptedEquivalents?.length || 0, 0, 'No synthetic acceptedEquivalents allowed');
  }

  // Backend structured details & hash deduction bundle must also parse sentences strictly with zero inference
  const extractedSw = extractStructuredVacancyDetails({
    title: 'Social Worker Grade 1',
    descriptionHtmlOrText: paragraphVacancyText,
  });
  assert.ok(
    extractedSw.requirements.length >= 4,
    `Backend extractor must split requirement sentences separately, got ${extractedSw.requirements.length}: ${JSON.stringify(extractedSw.requirements)}`
  );
  assert.ok(
    !extractedSw.requirements.some((r) => /foster care/i.test(r)),
    'Backend extractor must exclude Advantageous items from mandatory requirements'
  );
  assert.ok(
    (extractedSw.structuredSections?.prerequisites.mandatoryRequirements.length || 0) >= 4,
    'Structured sections inside backend extractor must keep split requirement sentences'
  );

  const deterministicResult = buildDeterministicDeducedBundleForVacancy({
    id: 'test-sw-pure-parse',
    title: 'Social Worker Grade 1',
    company: 'Dept of Social Development',
    industry: 'Social Services',
    description: paragraphVacancyText,
  });
  const deterministicBundle = deterministicResult.deducedRequirements;
  assert.equal(deterministicBundle.deductionSource, 'deterministic');
  assert.ok(
    !deterministicBundle.academic.some((a) => /\b(llb|law)\b/i.test(a.qualification_name)),
    'Deterministic bundle for Social Worker must never infer Law/LLB'
  );

  // Sparse vacancy with NO stated experience/qualification must NOT fabricate any
  const sparseText = 'POST: GENERAL ASSISTANT\nDuties: Assist with general office filing and tea preparation.';
  const sparseResult = buildDeterministicDeducedBundleForVacancy({
    id: 'test-sparse-pure',
    title: 'General Assistant',
    company: 'Municipality',
    industry: 'Government',
    description: sparseText,
  });
  const sparseBundle = sparseResult.deducedRequirements;
  assert.equal(sparseBundle.academic.length, 0, 'Sparse vacancy without stated qualification must NOT fabricate academic items');
  assert.equal(sparseBundle.experienceLevel, '', 'Sparse vacancy without stated experience must NOT guess 1-3 years');
  assert.equal(sparseBundle.professionalRegistrations.length, 0, 'Sparse vacancy must NOT infer registrations');

  const sparseAnalysis = await analyzeVacancyOnce({
    sourceUrl: 'https://example.gov.za/jobs/general-assistant',
    fallbackTitle: 'General Assistant',
    fallbackEmployer: 'Municipality',
    originalText: sparseText,
  });
  assert.equal(sparseAnalysis.modelUsed, 'pure_parse_v1');
  assert.equal(sparseAnalysis.requirements.length, 0, 'Sparse posting with no requirements block must return 0 parsed requirements');

  // 9. Aptitudes & Competencies & Technical Skills Alignment + Multi-Role Relevant Experience Matching
  const multiExpResume: ResumeData = {
    personalInfo: {
      fullName: 'Naledi Khumalo',
      email: 'naledi@example.co.za',
      phone: '0835551234',
      location: 'Johannesburg, Gauteng',
      title: 'Social Worker',
    },
    summary: 'Registered Social Worker with extensive community psychosocial support and case management experience.',
    experience: [
      {
        id: 'exp-1',
        role: 'Data Capturer',
        company: 'Metro Admin',
        startDate: '2024-01',
        endDate: '2025-12',
        isCurrent: false,
        highlights: ['Maintained client intake records and monthly reporting'],
      },
      {
        id: 'exp-2',
        role: 'Community Facilitator',
        company: 'Hope Outreach NGO',
        startDate: '2022-06',
        endDate: '2023-12',
        isCurrent: false,
        highlights: ['Coordinated family preservation workshops'],
      },
      {
        id: 'exp-3',
        role: 'Auxiliary Social Worker',
        company: 'Department of Social Development',
        startDate: '2021-01',
        endDate: '2023-12',
        isCurrent: false,
        highlights: [
          'Conducted statutory child protection investigations and court reports',
          'Managed psychosocial casework and family counselling caseloads',
        ],
      },
    ],
    education: [
      {
        id: 'edu-sw-1',
        level: 'University',
        institution: 'University of Johannesburg',
        qualificationLevel: "Bachelor's Degree",
        degree: 'Bachelor of Social Work (BSW)',
        field: 'Social Work',
        graduationDate: '2020-12',
        enrollmentStatus: 'completed',
      },
    ],
    skills: {
      technical: ['Statutory Case Management', 'Psychosocial Assessments'],
      soft: [],
      tools: ['MS Excel'],
    },
    aptitudes: ['Empathy', 'Conflict Resolution', 'Ethical Integrity'],
    certifications: ['SACSSP Registration'],
    certificationsTools: ['Statutory Case Management', 'SACSSP Registration'],
    projects: [],
    languages: [{ language: 'English', proficiency: 'Fluent' }, { language: 'isiZulu', proficiency: 'Native' }],
  };

  const candParams = extractCandidateMatchParameters(multiExpResume);
  assert.ok(candParams.skills.aptitudes.includes('Empathy'), 'extractCandidateMatchParameters must read resume.aptitudes');
  assert.ok(
    candParams.skills.strengths.includes('Statutory Case Management'),
    'extractCandidateMatchParameters must expose Competencies & Technical Skills in strengths'
  );
  // Overlapping 2021-01..2023-12 (36m) + 2022-06..2023-12 (overlaps) + 2024-01..2025-12 (24m) = 60 months = 5 yrs (not inflated!)
  assert.equal(candParams.workExperience.totalYears, 5, 'Overlapping experience intervals must merge accurately to 5 years');

  const structuredCand = buildCandidateStructuredSections(multiExpResume);
  assert.equal(structuredCand.relevantExperience.totalYears, 5, 'buildCandidateStructuredSections must use month-accurate merged years');
  assert.ok(
    structuredCand.relevantExperience.roles.some((r) => /Department of Social Development/i.test(r)),
    'Structured candidate roles must include company names'
  );
  assert.ok(
    structuredCand.relevantExperience.trackRecord.some((h) => /statutory child protection/i.test(h)),
    'Structured track record must retain all highlights across multiple roles'
  );
  assert.ok(
    structuredCand.cultureAddAndValues.items.includes('Empathy'),
    'Structured aptitudes section must read dedicated resume.aptitudes'
  );

  const swVacancy: JobVacancy = {
    id: 'vac-sw-exp-test',
    title: 'Social Worker Grade 1',
    company: 'Dept of Social Development',
    recruiterName: 'HR',
    recruiterRole: 'HR',
    recruiterEmail: '',
    city: 'Johannesburg',
    province: 'Gauteng',
    industry: 'Social Services',
    workType: 'On-site',
    employmentType: 'Permanent',
    jobLevel: 'Intermediate',
    salaryRange: '',
    experienceRequired: '4+ years relevant experience in Statutory Case Management',
    educationRequired: 'Bachelor of Social Work and SACSSP Registration',
    description:
      'Minimum Requirements:\nBachelor of Social Work and registration with SACSSP.\n4+ years relevant experience in Statutory Case Management and psychosocial assessments.\nEmpathy and ethical integrity.',
    requirements: [
      'Bachelor of Social Work and registration with SACSSP',
      '4+ years relevant experience in Statutory Case Management and psychosocial assessments',
    ],
    skills: ['Statutory Case Management', 'Psychosocial Assessments'],
    responsibilities: ['Manage statutory child protection cases and psychosocial assessments'],
    postedDate: 'Recent',
  };

  const swApplyBreakdown = evaluateApplyPrerequisitesAndScore({
    resume: multiExpResume,
    vacancy: swVacancy,
  });
  assert.equal(swApplyBreakdown.prerequisitesPassed, true);
  assert.ok(
    swApplyBreakdown.relevantExperienceTrackRecord.score >= 22,
    `Candidate with 5 yrs & matching role/company/highlights must score >= 22/25 on Relevant Experience, got ${swApplyBreakdown.relevantExperienceTrackRecord.score} (${swApplyBreakdown.relevantExperienceTrackRecord.reason})`
  );
  assert.ok(
    swApplyBreakdown.roleSpecificCompetencies.score >= 25,
    `Competencies & Technical Skills from form/CV must score strongly, got ${swApplyBreakdown.roleSpecificCompetencies.score}`
  );
  assert.ok(
    swApplyBreakdown.cultureAddValues.score >= 12,
    `Dedicated resume.aptitudes must align with Aptitudes & Values scoring, got ${swApplyBreakdown.cultureAddValues.score}`
  );

  const swHybrid = computeHybridMatchBreakdown(multiExpResume, swVacancy);
  assert.ok(swHybrid.experienceScore >= 90, `Hybrid experience score must reflect experience years & highlights, got ${swHybrid.experienceScore}`);
  assert.ok(swHybrid.hybridScore >= 75, `Hybrid total score must be strong for matched SW candidate, got ${swHybrid.hybridScore}`);

  // 10. Multi-Page Crawler Verification (> 15 vacancies across 3 paginated pages, uncapped)
  const testServer = http.createServer((req, res) => {
    const urlPath = String(req.url || '/');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    const renderListingPage = (pageNum: number, nextLinkTag: string) => {
      const startIdx = (pageNum - 1) * 8 + 1;
      const items = Array.from({ length: 8 }, (_, i) => {
        const idx = startIdx + i;
        return `<li><a href="/jobs/view/${100 + idx}">Vacancy Role ${idx}</a></li>`;
      }).join('');
      return `<html><head>${nextLinkTag}</head><body><ul>${items}</ul>${
        pageNum === 1
          ? '<a href="/vacancies?page=2" aria-label="Next page">Next</a>'
          : pageNum === 2
          ? '<a href="/vacancies?page=3" title="Next">2</a>'
          : ''
      }</body></html>`;
    };

    if (urlPath === '/' || urlPath === '/vacancies' || urlPath === '/vacancies?page=1') {
      res.end(renderListingPage(1, ''));
      return;
    }
    if (urlPath === '/vacancies?page=2') {
      res.end(renderListingPage(2, '<link rel="next" href="/vacancies?page=3" />'));
      return;
    }
    if (urlPath === '/vacancies?page=3') {
      res.end(renderListingPage(3, ''));
      return;
    }
    const jobMatch = urlPath.match(/\/jobs\/view\/(\d+)/);
    if (jobMatch) {
      const id = jobMatch[1];
      res.end(
        `<html><body><h1>Administrative Officer #${id}</h1><p>Minimum Requirements: Grade 12 (Matric) and computer literacy.</p><p>Duties: Office administration and record keeping.</p></body></html>`
      );
      return;
    }
    res.end('<html><body>Not Found</body></html>');
  });

  await new Promise<void>((resolve) => testServer.listen(0, '127.0.0.1', () => resolve()));
  try {
    const addr = testServer.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;
    const testPortal: SaPortalTarget = {
      portalId: 'test-paginated-portal',
      name: 'Test Paginated Portal',
      sector: 'company',
      baseUrl,
      entryUrls: [`${baseUrl}/vacancies`],
      allowedHosts: ['127.0.0.1'],
      departmentPatterns: [],
      paginationPatterns: [/[?&]page=\d+/i],
      postingPatterns: [/\/jobs\/view\/\d+/i],
      defaultProvince: 'Gauteng',
      defaultOrg: 'Test Paginated Organisation',
      industry: 'General',
      minDelayMs: 0,
      maxJitterMs: 0,
    };
    const testLimiter = new PoliteDomainRateLimiter({
      timeoutMs: 3000,
      respectRobots: false,
      allowPrivateForTest: true,
    });
    const crawlRes = await crawlSinglePortal(testPortal, testLimiter);
    assert.equal(crawlRes.summary.listingPagesVisited, 3, 'Crawler must traverse all 3 paginated listing pages');
    assert.equal(crawlRes.summary.uniquePostingUrlsFound, 24, 'Crawler must discover all 24 posting links (>15)');
    assert.equal(crawlRes.postings.length, 24, 'Crawler must scrape all 24 discovered vacancies without capping at 15');

    // Direct single-vacancy entry URL fallback when no child posting links exist
    const directPortal: SaPortalTarget = {
      ...testPortal,
      portalId: 'test-direct-advert',
      entryUrls: [`${baseUrl}/jobs/view/999`],
      isCustom: true,
    };
    const directCrawl = await crawlSinglePortal(directPortal, testLimiter);
    assert.equal(directCrawl.postings.length, 1, 'Direct single-vacancy URL must still be scraped even with no child links');
  } finally {
    await new Promise<void>((resolve) => testServer.close(() => resolve()));
  }

  // 11. Cross-reference Minimum Requirements against Competencies & Aptitudes and exclude overlaps
  const crossRefVacancyText = `
    POST: SENIOR FINANCIAL ACCOUNTANT
    Minimum Requirements:
    - BCom Degree in Accounting.
    - Registered with SAICA.
    - 3+ years experience in financial auditing.
    - Valid Code B Driver's Licence.
    - Proficiency in Microsoft Excel and Pastel Accounting.
    - Knowledge of IFRS financial reporting.
    - Team player with strong interpersonal communication skills and attention to detail.
    Duties:
    - Reconcile general ledger accounts and prepare IFRS statements.
  `;
  const crossRefSections = extractVacancyStructuredSections({
    title: 'Senior Financial Accountant',
    company: 'National Treasury',
    industry: 'Finance',
    originalText: crossRefVacancyText,
    description: crossRefVacancyText,
    skills: ['MS Excel', 'Pastel Accounting', 'IFRS Financial Reporting'],
    aptitudes: ['Team player', 'Communication skills', 'Attention to detail'],
  });
  const crossRefMandJoined = crossRefSections.prerequisites.mandatoryRequirements.join(' | ');
  assert.ok(
    crossRefSections.roleSpecificCompetencies.items.some((i) => /excel|pastel|ifrs/i.test(i)),
    'Competencies section must capture Excel, Pastel, and IFRS'
  );
  assert.ok(
    crossRefSections.cultureAddAndValues.items.some((i) => /team|communication|attention/i.test(i)),
    'Aptitudes section must capture Team player, Communication skills, and Attention to detail'
  );
  assert.ok(/saica/i.test(crossRefMandJoined), 'SAICA registration must remain in Minimum Requirements');
  assert.ok(/driver/i.test(crossRefMandJoined), 'Driver licence must remain in Minimum Requirements');
  assert.ok(/3\+?\s*years/i.test(crossRefMandJoined), '3+ years experience must remain in Minimum Requirements');
  assert.ok(
    !/\b(excel|pastel|ifrs)\b/i.test(crossRefMandJoined),
    `Competencies (Excel/Pastel/IFRS) must be excluded from Minimum Requirements, got: ${crossRefMandJoined}`
  );
  assert.ok(
    !/\b(team\s*player|interpersonal|communication|attention\s+to\s+detail)\b/i.test(crossRefMandJoined),
    `Aptitudes must be excluded from Minimum Requirements, got: ${crossRefMandJoined}`
  );

  const crossRefDetBundle = buildDeterministicDeducedBundleForVacancy({
    id: 'test-crossref-acct',
    title: 'Senior Financial Accountant',
    company: 'National Treasury',
    industry: 'Finance',
    description: crossRefVacancyText,
    skills: ['MS Excel', 'Pastel Accounting', 'IFRS Financial Reporting'],
  });
  assert.ok(
    !crossRefDetBundle.deducedRequirements?.guidedSteps?.step4?.decidedQualifications?.some((q) =>
      /\b(excel|pastel|ifrs|team\s*player|attention\s+to\s+detail)\b/i.test(q)
    ),
    'Deterministic bundle decidedQualifications must also exclude overlapping competencies and aptitudes'
  );

  // 12. Isolate Qualifications in Minimum Requirements for Prerequisite Gate & Exclude Skills / Stemmed Competencies / Aptitudes / Noise Headings
  const financeMgrVacancyText = `
    POST: FINANCE MANAGER
    Minimum Requirements:
    - Person Profile:
    - National Diploma or Bachelor's Degree in Financial Accounting.
    - Registered with SAIPA.
    - Minimum of 5 years experience in public finance.
    - Valid Code EB driver's licence.
    - Financial managerial skills and IFRS reporting.
    - Analytical thinking, teamwork, and attention to detail.
    Duties:
    - Manage municipal financial reporting and internal controls.
  `;
  const financeMgrSections = extractVacancyStructuredSections({
    title: 'Finance Manager',
    company: 'City Municipality',
    industry: 'Finance',
    originalText: financeMgrVacancyText,
    description: financeMgrVacancyText,
    skills: ['Financial Management', 'IFRS Reporting'],
    preferredSkills: ['Budget Control'],
    aptitudes: ['Analytical Thinking', 'Teamwork'],
  });

  const fmMandJoined = financeMgrSections.prerequisites.mandatoryRequirements.join(' | ');
  const fmIsolated = financeMgrSections.prerequisites.isolatedQualifications || [];
  assert.ok(
    fmIsolated.some((q) => /financial\s+accounting|national\s+diploma|bachelor/i.test(q)),
    `Isolated qualifications must capture the formal Finance qualification, got: ${JSON.stringify(fmIsolated)}`
  );
  assert.ok(
    !fmIsolated.some((q) => /driver|years|person\s+profile|financial\s+management|teamwork/i.test(q)),
    `Isolated qualifications must contain ONLY qualifications (not driver licence/years/competencies/noise), got: ${JSON.stringify(fmIsolated)}`
  );
  assert.ok(
    !/person\s+profile/i.test(fmMandJoined),
    `Minimum Requirements must drop heading noise like "Person Profile", got: ${fmMandJoined}`
  );
  assert.ok(
    !/financial\s+managerial/i.test(fmMandJoined) && !/analytical\s+thinking/i.test(fmMandJoined),
    `Minimum Requirements must exclude stemmed Competencies ("Financial managerial skills" vs "Financial Management") & Aptitudes, got: ${fmMandJoined}`
  );

  const fmBundle = buildDeterministicDeducedBundleForVacancy({
    id: 'test-fm-isolated-gate',
    title: 'Finance Manager',
    company: 'City Municipality',
    industry: 'Finance',
    description: financeMgrVacancyText,
    skills: ['Financial Management', 'IFRS Reporting'],
  });
  const fmDecided = fmBundle.deducedRequirements?.guidedSteps?.step4?.decidedQualifications || [];
  assert.ok(
    fmDecided.some((q) => /financial\s+accounting|diploma|degree/i.test(q)),
    `guidedSteps.step4.decidedQualifications must include the formal qualification, got: ${JSON.stringify(fmDecided)}`
  );
  assert.ok(
    !fmDecided.some((q) => /driver|5\s*years|person\s+profile|financial\s+managerial/i.test(q)),
    `guidedSteps.step4.decidedQualifications must isolate ONLY qualifications, got: ${JSON.stringify(fmDecided)}`
  );

  const fmVacancyObj: JobVacancy = {
    id: 'vac-fm-isolated-gate',
    title: 'Finance Manager',
    company: 'City Municipality',
    recruiterName: 'HR',
    recruiterRole: 'HR',
    recruiterEmail: '',
    city: 'Pretoria',
    province: 'Gauteng',
    industry: 'Finance',
    workType: 'On-site',
    employmentType: 'Permanent',
    jobLevel: 'Senior',
    salaryRange: '',
    educationRequired: 'National Diploma or Bachelor Degree in Financial Accounting',
    minimumQualification: 'National Diploma or Bachelor Degree in Financial Accounting',
    experienceRequired: '5+ years experience in public finance',
    licenseRequired: "Code EB Driver's Licence",
    description: financeMgrVacancyText,
    requirements: [
      'Person Profile:',
      "National Diploma or Bachelor's Degree in Financial Accounting",
      'Registered with SAIPA',
      '5+ years experience in public finance',
      "Valid Code EB Driver's Licence",
      'Financial managerial skills and IFRS reporting',
    ],
    skills: ['Financial Management', 'IFRS Reporting'],
    responsibilities: ['Manage municipal financial reporting'],
    postedDate: 'Recent',
  };

  // Candidate holds matching formal qualification (BCom Financial Accounting) but lacks driver's licence, SAIPA reg, and has only 2 yrs experience:
  // Prerequisite Gate MUST PASS because it uses ONLY isolated qualifications!
  const qualQualifiedResume: ResumeData = {
    personalInfo: {
      fullName: 'Sipho Dlamini',
      email: 'sipho@example.co.za',
      phone: '0821112222',
      location: 'Pretoria, Gauteng',
      title: 'Accountant',
      drivingLicense: 'None',
    },
    summary: 'Financial Accountant with BCom in Financial Accounting.',
    experience: [
      {
        id: 'exp-fm-1',
        role: 'Junior Accountant',
        company: 'Audit Firm',
        startDate: '2024-01',
        endDate: '2025-12',
        isCurrent: false,
        highlights: ['Prepared IFRS financial statements and budgets'],
      },
    ],
    education: [
      {
        id: 'edu-fm-1',
        level: 'University',
        institution: 'University of Pretoria',
        qualificationLevel: "Bachelor's Degree",
        degree: 'Bachelor of Commerce in Financial Accounting',
        field: 'Financial Accounting',
        graduationDate: '2023-12',
        enrollmentStatus: 'completed',
      },
    ],
    skills: {
      technical: ['Financial Management', 'IFRS Reporting', 'Budget Control'],
      soft: [],
      tools: ['MS Excel'],
    },
    aptitudes: ['Analytical Thinking', 'Teamwork'],
    certifications: [],
    projects: [],
    languages: [{ language: 'English', proficiency: 'Fluent' }],
  };

  const fmApplyPass = evaluateApplyPrerequisitesAndScore({
    resume: qualQualifiedResume,
    vacancy: fmVacancyObj,
  });
  assert.equal(
    fmApplyPass.prerequisitesPassed,
    true,
    `Prerequisite gate must PASS when isolated qualification is met even if non-qualification criteria (licence/years/SAIPA) are absent. Reason: ${fmApplyPass.failedPrerequisiteReason}`
  );

  const fmScorePass = scoreVacancyForResume(qualQualifiedResume, fmVacancyObj);
  assert.equal(fmScorePass.qualificationGateHalted, false, 'scoreVacancyForResume must not halt on non-qualification criteria');
  assert.ok(
    !fmScorePass.mandatoryRequirements?.some((m) =>
      /\b(financial\s+management|financial\s+managerial|ifrs|analytical|teamwork)\b/i.test(m.requirement)
    ),
    `MatchBreakdown.mandatoryRequirements must exclude skills, competencies, and aptitudes, got: ${JSON.stringify(fmScorePass.mandatoryRequirements)}`
  );

  const fmFastGate = checkSequentialHardGateFast(qualQualifiedResume, fmVacancyObj);
  assert.equal(
    fmFastGate.passed,
    true,
    `checkSequentialHardGateFast must pass isolated qualification gate: ${fmFastGate.failedReasons.join('; ')}`
  );

  const fmBackendSeqPass = await evaluateSequentialMatch({
    resume: qualQualifiedResume,
    vacancy: fmVacancyObj,
    useEmbeddings: false,
    useHashExtraction: false,
    allowHashLlm: false,
    persistAuditLog: false,
  });
  assert.equal(
    fmBackendSeqPass.gatePassed,
    true,
    `Backend sequential gate must PASS when isolated qualification is met (even without licence/SAIPA/5yrs). Failed reasons: ${fmBackendSeqPass.failedGateReasons.join('; ')}`
  );

  // Candidate holding mismatched field (BA Visual Arts) MUST still fail the isolated qualification gate
  const wrongFieldResume: ResumeData = {
    ...qualQualifiedResume,
    personalInfo: { ...qualQualifiedResume.personalInfo, drivingLicense: 'Code EB' },
    education: [
      {
        id: 'edu-arts-1',
        level: 'University',
        institution: 'University of Pretoria',
        qualificationLevel: "Bachelor's Degree",
        degree: 'Bachelor of Arts in Visual Arts',
        field: 'Visual Arts',
        graduationDate: '2023-12',
        enrollmentStatus: 'completed',
      },
    ],
  };
  const fmApplyFail = evaluateApplyPrerequisitesAndScore({
    resume: wrongFieldResume,
    vacancy: fmVacancyObj,
  });
  assert.equal(fmApplyFail.prerequisitesPassed, false, 'Mismatched isolated qualification field must fail Prerequisite Gate');

  // 13. Comprehensive Regression Tests: Salary Bullets, Driver's Licence Universal Matching, Either-Or Quals, Context-Aware Experience, Compound Split, Synonym Dedup, Closed Purge & 100/Page Cap
  // 13a. Salary Bullets & Hourly Rate Preservation
  const multiGradeHourly = 'Grade 1: R357.00 per hour ,Grade 2 : R406,00 per hour.Grade 3: R459,00';
  const bulletedSalary = formatSalaryBullets(multiGradeHourly);
  assert.equal(
    bulletedSalary,
    '• Grade 1: R357.00 per hour\n• Grade 2 : R406,00 per hour\n• Grade 3: R459,00',
    `Expected clean 3-line bulleted salary preserving decimals & units, got: ${JSON.stringify(bulletedSalary)}`
  );
  const brokenSalaryRepaired = formatSalaryBullets(
    '• Grade 1: R357\n• 00 per hour\n• Grade 2 : R406\n• 00 per hour\n• Grade 3: R456'
  );
  assert.ok(
    !brokenSalaryRepaired.includes('• 00'),
    `Broken decimal line must be rejoined, got: ${JSON.stringify(brokenSalaryRepaired)}`
  );
  assert.ok(
    brokenSalaryRepaired.includes('R357.00 per hour') && brokenSalaryRepaired.includes('R406.00 per hour'),
    `Repaired bullets must attach decimal & per hour unit, got: ${JSON.stringify(brokenSalaryRepaired)}`
  );

  const hourlyIntel = extractSalaryIntelligence({ rawSalary: 'Grade 1: R357.00 per hour ,Grade 2 : R406,00 per hour' });
  assert.equal(hourlyIntel.salaryVerificationStatus, 'Verified');
  assert.equal(hourlyIntel.showSalaryOnListing, true);
  assert.ok((hourlyIntel.salaryFilterMonthlyZar || 0) >= 50000);

  // 13b. Driver's Licence Labels & Universal Code Matching
  assert.ok(DRIVING_LICENSE_OPTIONS.includes('Driver’s license Code 10/C1'));
  assert.equal(formatShortDrivingLicense('Code 10/C1'), 'Driver’s license Code 10/C1');
  assert.equal(formatShortDrivingLicense('Code 8/B'), 'Driver’s license Code 8/B');

  const genericLicenceVacancy: JobVacancy = {
    ...fmVacancyObj,
    id: 'vac-generic-lic',
    title: 'Clinic Supervisor',
    educationRequired: 'Grade 12',
    minimumQualification: 'Grade 12',
    experienceRequired: '',
    licenseRequired: "Valid South African Driver's Licence",
    description: "Requirements: Grade 12. Valid South African Driver's Licence.",
    requirements: ['Grade 12', "Valid South African Driver's Licence"],
  };
  for (const lic of [
    'Driver’s license Code 10/C1',
    'Driver’s license Code 8/B',
    'Code 14/EC',
    'Driver’s license Code A',
  ]) {
    const licResume: ResumeData = {
      ...qualQualifiedResume,
      personalInfo: { ...qualQualifiedResume.personalInfo, drivingLicense: lic },
    };
    const licEval = evaluateApplyPrerequisitesAndScore({ resume: licResume, vacancy: genericLicenceVacancy });
    assert.equal(
      licEval.prerequisitesPassed,
      true,
      `Candidate with "${lic}" must satisfy generic unspecified driver's licence requirement`
    );
    const licScore = scoreVacancyForResume(licResume, genericLicenceVacancy);
    const driverMand = licScore.mandatoryRequirements?.find((m) => /driving licence/i.test(m.requirement));
    assert.equal(driverMand?.status, 'Met', `Expected Met status for "${lic}" vs generic licence`);
  }

  const code10Vacancy: JobVacancy = {
    ...genericLicenceVacancy,
    id: 'vac-code10-lic',
    licenseRequired: "Valid Code 10 Driver's Licence",
    description: "Requirements: Grade 12. Valid Code 10 Driver's Licence.",
    requirements: ['Grade 12', "Valid Code 10 Driver's Licence"],
  };
  const code8Resume: ResumeData = {
    ...qualQualifiedResume,
    personalInfo: { ...qualQualifiedResume.personalInfo, drivingLicense: 'Driver’s license Code 8/B' },
  };
  const code10Score = scoreVacancyForResume(code8Resume, code10Vacancy);
  const code10Mand = code10Score.mandatoryRequirements?.find((m) => /driving licence/i.test(m.requirement));
  assert.equal(code10Mand?.status, 'Not met', 'Code 8/B candidate must NOT satisfy explicit Code 10 vacancy requirement');

  // 13c. Either-Or Qualification Expansion & Matching
  const eitherOrExpr =
    'Diploma / Degree in Nursing (SANC R425) • Diploma / Degree in Nursing Management / Health Service Management';
  const expandedNursing = expandEitherOrQualificationOptions(eitherOrExpr);
  assert.ok(expandedNursing.includes('Diploma in Nursing (SANC R425)'));
  assert.ok(expandedNursing.includes('Degree in Nursing (SANC R425)'));
  assert.ok(expandedNursing.includes('Diploma in Nursing Management'));
  assert.ok(expandedNursing.includes('Degree in Nursing Management'));
  assert.ok(expandedNursing.includes('Diploma in Health Service Management'));
  assert.ok(expandedNursing.includes('Degree in Health Service Management'));

  const nursingEitherOrVacancy: JobVacancy = {
    ...genericLicenceVacancy,
    id: 'vac-nurse-either-or',
    title: 'Operational Manager Nursing',
    industry: 'Healthcare',
    educationRequired: eitherOrExpr,
    minimumQualification: eitherOrExpr,
    licenseRequired: undefined,
    description: `Minimum Requirements: ${eitherOrExpr}`,
    requirements: [eitherOrExpr],
  };
  const r425DiplomaResume: ResumeData = {
    ...qualQualifiedResume,
    education: [
      {
        id: 'edu-r425',
        level: 'Tertiary',
        institution: 'Nursing College',
        qualificationLevel: 'National Diploma',
        degree: 'Diploma in Nursing (SANC R425)',
        field: 'Nursing',
        graduationDate: '2018-12',
        enrollmentStatus: 'completed',
      },
    ],
  };
  const hsmDegreeResume: ResumeData = {
    ...qualQualifiedResume,
    education: [
      {
        id: 'edu-hsm',
        level: 'University',
        institution: 'UNISA',
        qualificationLevel: "Bachelor's Degree",
        degree: 'Bachelor Degree in Health Service Management',
        field: 'Health Service Management',
        graduationDate: '2020-12',
        enrollmentStatus: 'completed',
      },
    ],
  };
  assert.equal(
    evaluateApplyPrerequisitesAndScore({ resume: r425DiplomaResume, vacancy: nursingEitherOrVacancy }).prerequisitesPassed,
    true,
    'Holding Diploma in Nursing (SANC R425) must satisfy either-or nursing prerequisite'
  );
  assert.equal(
    evaluateApplyPrerequisitesAndScore({ resume: hsmDegreeResume, vacancy: nursingEitherOrVacancy }).prerequisitesPassed,
    true,
    'Holding Degree in Health Service Management must satisfy either-or nursing prerequisite'
  );

  // 13d. Context-Aware Post-Registration Experience (NOT Registration)
  const postRegSentence = '7+ years post-registration nursing experience';
  const regsFromPostReg = extractRegistrationsAndLicences(postRegSentence);
  assert.equal(
    regsFromPostReg.length,
    0,
    `"${postRegSentence}" is Experience, NOT a Registration! Got: ${JSON.stringify(regsFromPostReg)}`
  );
  const postRegSections = extractVacancyStructuredSections({
    title: 'Operational Manager Nursing',
    industry: 'Healthcare',
    description: `Minimum Requirements:\nDiploma in Nursing.\n${postRegSentence}.`,
    requirements: ['Diploma in Nursing', postRegSentence],
  });
  assert.ok(
    /7\+?\s*years/i.test(postRegSections.prerequisites.mandatoryExperienceSummary || postRegSections.relevantExperience.summary),
    'Post-registration experience sentence must populate Experience'
  );
  assert.equal(
    postRegSections.prerequisites.registrationsAndLicences.length,
    0,
    'Post-registration experience alone must not leak into Registrations'
  );

  // 13e. Compound Clause Splitting
  const splitParts = splitCompoundRequirementClauses("A valid driver's license and Computer Literacy");
  assert.equal(splitParts.length, 2, `Expected 2 split clauses, got: ${JSON.stringify(splitParts)}`);
  assert.match(splitParts[0], /driver'?s?\s*licen[cs]e/i);
  assert.match(splitParts[1], /computer\s+literacy/i);

  // 13f. Synonym Deduplication (Keep First)
  const dedupedTrade = dedupeSynonymousRequirements(['Red seal trade test', 'Trade test']);
  assert.deepEqual(dedupedTrade, ['Red seal trade test']);
  const dedupedDrivers = dedupeSynonymousRequirements([
    "Valid South African Driver's Licence",
    "A valid driver's license is essential",
  ]);
  assert.deepEqual(dedupedDrivers, ["Valid South African Driver's Licence"]);

  // 13g. Advantageous Experience Excluded from Minimum Experience Floor
  const advExpVacancy: JobVacancy = {
    ...genericLicenceVacancy,
    id: 'vac-adv-exp',
    title: 'Administrative Officer',
    licenseRequired: undefined,
    educationRequired: 'Grade 12',
    minimumQualification: 'Grade 12',
    description:
      'Minimum Requirements:\nGrade 12 (Matric).\nAdvantageous: 5 years experience in hospital management will be an added advantage.',
    requirements: ['Grade 12 (Matric)'],
  };
  const advExpSections = extractVacancyStructuredSections(advExpVacancy);
  assert.equal(
    advExpSections.relevantExperience.minYears,
    null,
    `Advantageous experience must not inflate minYears, got ${advExpSections.relevantExperience.minYears}`
  );
  assert.equal(
    advExpSections.prerequisites.mandatoryExperienceSummary || '',
    '',
    'Advantageous experience must not appear in mandatoryExperienceSummary'
  );

  // 13h. Closed Vacancy Purge & 100/Page Cap
  assert.equal(MAX_VACANCIES_PER_PAGE, 100);
  assert.equal(isVacancyClosedOrExpired({ status: 'closed', closingDate: '2099-12-31' }, '2026-06-01'), true);
  assert.equal(isVacancyClosedOrExpired({ status: 'active', closingDate: '2025-01-15' }, '2026-06-01'), true);
  assert.equal(isVacancyClosedOrExpired({ status: 'active', closingDate: '2099-12-31' }, '2026-06-01'), false);

  // 13i. Avoid Defaulting Employment Type to Learnership / Internship
  const convertedAdminVacancy = convertExploreFeedItemToJobVacancy({
    id: 'vac-no-learnership-default',
    title: 'Senior Administrative Officer',
    company: 'Department of Health',
    type: 'Training & Learnership',
    description: 'Supervise interns and manage office administration.',
  });
  assert.notEqual(
    convertedAdminVacancy.employmentType,
    'Learnership / Internship',
    'Regular role mentioning interns in prose must NOT default to Learnership / Internship'
  );

  // 13j. Compound Qualification Expansion & Operator Semantics (plus / and / or / advantageous)
  const exactSupplyChainExpr =
    'Grade 12 plus an appropriate undergraduate (NQF level 6) qualification in Purchasing Management, Supply Chain Management and Logistics Management)';
  const expandedSupplyChain = expandCompoundQualificationRequirements(exactSupplyChainExpr);
  assert.deepEqual(
    expandedSupplyChain,
    [
      'Grade 12',
      'Purchasing Management (NQF Level 6)',
      'Supply Chain Management (NQF Level 6)',
      'Logistics Management (NQF Level 6)',
    ],
    `Expected exact 4 clean bullets, got: ${JSON.stringify(expandedSupplyChain)}`
  );

  const supplyChainVacancy: JobVacancy = {
    ...genericLicenceVacancy,
    id: 'vac-scm-nqf6',
    title: 'Supply Chain Officer',
    industry: 'Supply Chain',
    licenseRequired: undefined,
    educationRequired: exactSupplyChainExpr,
    minimumQualification: exactSupplyChainExpr,
    description: `Minimum Requirements:\n${exactSupplyChainExpr}`,
    requirements: [exactSupplyChainExpr],
  };
  const scmSections = extractVacancyStructuredSections(supplyChainVacancy);
  const scmBuckets = extractVacancyProfileBuckets({ sections: scmSections });
  assert.deepEqual(
    scmBuckets.statedQualifications,
    [
      'Grade 12',
      'Purchasing Management (NQF Level 6)',
      'Supply Chain Management (NQF Level 6)',
      'Logistics Management (NQF Level 6)',
    ],
    `Expected VacancyProfileBuckets to render exact 4 bullets, got: ${JSON.stringify(scmBuckets.statedQualifications)}`
  );
  assert.equal(
    scmBuckets.qualificationGroups.length,
    2,
    `Expected 2 logical qualification groups (Grade 12 AND [Purchasing|SCM|Logistics]), got: ${JSON.stringify(scmBuckets.qualificationGroups)}`
  );

  const scmQualifiedResume: ResumeData = {
    ...qualQualifiedResume,
    education: [
      {
        id: 'edu-g12',
        level: 'High School',
        institution: 'High School',
        qualificationLevel: 'Grade 12',
        degree: 'Grade 12',
        field: 'General',
        highestLevelObtained: 'Grade 12',
        graduationDate: '2016-12',
        enrollmentStatus: 'completed',
      },
      {
        id: 'edu-scm',
        level: 'Tertiary',
        institution: 'TUT',
        qualificationLevel: 'National Diploma',
        degree: 'National Diploma in Supply Chain Management',
        field: 'Supply Chain Management',
        graduationDate: '2020-12',
        enrollmentStatus: 'completed',
      },
    ],
  };
  const grade12OnlyResume: ResumeData = {
    ...qualQualifiedResume,
    education: [scmQualifiedResume.education[0]],
  };
  const wrongDiscNqf6Resume: ResumeData = {
    ...qualQualifiedResume,
    education: [
      scmQualifiedResume.education[0],
      {
        id: 'edu-psych',
        level: 'University',
        institution: 'UP',
        qualificationLevel: "Bachelor's Degree",
        degree: 'Bachelor of Arts in Psychology',
        field: 'Psychology',
        graduationDate: '2020-12',
        enrollmentStatus: 'completed',
      },
    ],
  };

  assert.equal(
    evaluateApplyPrerequisitesAndScore({ resume: scmQualifiedResume, vacancy: supplyChainVacancy }).prerequisitesPassed,
    true,
    'Candidate with Grade 12 + National Diploma in Supply Chain Management must pass all prerequisites'
  );
  assert.equal(
    evaluateApplyPrerequisitesAndScore({ resume: grade12OnlyResume, vacancy: supplyChainVacancy }).prerequisitesPassed,
    false,
    'Candidate with ONLY Grade 12 must NOT satisfy Grade 12 plus NQF 6 qualification'
  );
  assert.equal(
    evaluateApplyPrerequisitesAndScore({ resume: wrongDiscNqf6Resume, vacancy: supplyChainVacancy }).prerequisitesPassed,
    false,
    'Candidate with wrong discipline (BA Psychology) must NOT satisfy SCM/Purchasing/Logistics NQF 6'
  );
  assert.equal(
    isDisciplineCompatible('Supply Chain Management (NQF Level 6)', 'Bachelor of Arts in Psychology').matched,
    false,
    'isDisciplineCompatible.matched must be false for unrelated discipline'
  );

  // Cumulative `and` across same tier ("Diploma A and a Post-Basic Diploma B") requires BOTH
  const dualNurseExpr = 'Diploma in Nursing (R425) and a Post-Basic Diploma in Nursing Management';
  const dualNurseVacancy: JobVacancy = {
    ...nursingEitherOrVacancy,
    id: 'vac-dual-nurse-and',
    educationRequired: dualNurseExpr,
    minimumQualification: dualNurseExpr,
    description: `Minimum Requirements:\n${dualNurseExpr}`,
    requirements: [dualNurseExpr],
  };
  assert.equal(
    evaluateApplyPrerequisitesAndScore({ resume: r425DiplomaResume, vacancy: dualNurseVacancy }).prerequisitesPassed,
    false,
    'Cumulative "and" requirement on same tier must fail when candidate holds only first diploma'
  );
  const bothNurseDiplomasResume: ResumeData = {
    ...r425DiplomaResume,
    education: [
      ...r425DiplomaResume.education,
      {
        id: 'edu-post-basic-nm',
        level: 'Tertiary',
        institution: 'University of Pretoria',
        qualificationLevel: 'National Diploma',
        degree: 'Post-Basic Diploma in Nursing Management',
        field: 'Nursing Management',
        graduationDate: '2021-12',
        enrollmentStatus: 'completed',
      },
    ],
  };
  assert.equal(
    evaluateApplyPrerequisitesAndScore({ resume: bothNurseDiplomasResume, vacancy: dualNurseVacancy }).prerequisitesPassed,
    true,
    'Cumulative "and" requirement must pass when candidate holds BOTH diplomas'
  );

  // Protected compound discipline must not split "Training and Development"
  const protectedTdExpanded = expandCompoundQualificationRequirements('National Diploma in Training and Development');
  assert.deepEqual(protectedTdExpanded, ['National Diploma in Training and Development']);

  // Disjunctive `or` ("National Diploma or Bachelor's Degree in Accounting") allows either
  const accOrExpr = "National Diploma or Bachelor's Degree in Accounting";
  const accOrVacancy: JobVacancy = {
    ...genericLicenceVacancy,
    id: 'vac-acc-or',
    licenseRequired: undefined,
    educationRequired: accOrExpr,
    minimumQualification: accOrExpr,
    description: `Minimum Requirements:\n${accOrExpr}`,
    requirements: [accOrExpr],
  };
  const accDiplomaResume: ResumeData = {
    ...qualQualifiedResume,
    education: [
      {
        id: 'edu-ndip-acc',
        level: 'Tertiary',
        institution: 'TUT',
        qualificationLevel: 'National Diploma',
        degree: 'National Diploma in Accounting',
        field: 'Accounting',
        graduationDate: '2020-12',
        enrollmentStatus: 'completed',
      },
    ],
  };
  assert.equal(
    evaluateApplyPrerequisitesAndScore({ resume: accDiplomaResume, vacancy: accOrVacancy }).prerequisitesPassed,
    true,
    'Disjunctive "or" must pass with National Diploma in Accounting'
  );

  // Inline `advantageous` clause must be routed to advantageousItems and NEVER block prerequisites
  const inlineAdvVacancy: JobVacancy = {
    ...supplyChainVacancy,
    id: 'vac-inline-adv',
    description:
      'Minimum Requirements:\nGrade 12 plus National Diploma in Supply Chain Management (SAP ERP experience will be an added advantage)',
    requirements: [
      'Grade 12 plus National Diploma in Supply Chain Management (SAP ERP experience will be an added advantage)',
    ],
  };
  const inlineAdvSections = extractVacancyStructuredSections(inlineAdvVacancy);
  const inlineAdvBuckets = extractVacancyProfileBuckets({ sections: inlineAdvSections });
  assert.ok(
    inlineAdvBuckets.dedupedAdvantageous.some((a) => /sap/i.test(a)),
    `Expected SAP advantageous note in dedupedAdvantageous, got: ${JSON.stringify(inlineAdvBuckets.dedupedAdvantageous)}`
  );
  assert.equal(
    evaluateApplyPrerequisitesAndScore({ resume: scmQualifiedResume, vacancy: inlineAdvVacancy }).prerequisitesPassed,
    true,
    'Advantageous bonus clause must never fail prerequisite gate'
  );

  // 14. Vacancy-Profile Comparison powers Apply score & scraped postings stay persistent across past closing dates
  const comparisonSupplyChainScore = scoreVacancyForResume(scmQualifiedResume, supplyChainVacancy);
  assert.ok(
    Boolean(comparisonSupplyChainScore.applyFourSections?.vacancyProfileComparison),
    'scoreVacancyForResume must attach vacancyProfileComparison'
  );
  assert.equal(
    comparisonSupplyChainScore.score,
    comparisonSupplyChainScore.applyFourSections?.vacancyProfileComparison?.totalScore,
    'Apply match score must equal Vacancy-Profile Comparison totalScore'
  );
  assert.deepEqual(
    comparisonSupplyChainScore.applyFourSections?.vacancyProfileComparison?.buckets.map((b) => b.weight),
    [25, 10, 10, 25, 30],
    'Vacancy-Profile Comparison buckets must sum to 100% (25/10/10/25/30)'
  );

  const pastScrapedPosting = {
    id: 'portal-persist-1',
    portalId: 'dpsa',
    portalName: 'DPSA',
    sector: 'public_sector' as const,
    jobTitle: 'Supply Chain Clerk',
    departmentOrCompany: 'Department of Agriculture',
    province: 'Limpopo',
    location: 'Polokwane',
    industry: 'Supply Chain & Logistics',
    salary: 'R216,417 per annum',
    experienceRequired: '1 year experience',
    educationRequired: 'Grade 12',
    requiredQualifications: ['Grade 12'],
    duties: ['Procurement administration'],
    skills: ['Supply Chain Management'],
    closingDate: '2024-01-15',
    closingDateRaw: '2024-01-15',
    referenceNumber: 'AGRI-999',
    discoveredFromUrl: 'https://erecruitment.limpopo.gov.za/browse?office=AGRI',
    qualificationsUnclear: false,
    postingUrl: 'https://erecruitment.limpopo.gov.za/jobs/999',
    sourceUrl: 'https://erecruitment.limpopo.gov.za/jobs/999',
    scrapedAt: '2026-01-01T00:00:00.000Z',
    description: 'Supply Chain Clerk at Department of Agriculture.',
    status: 'active' as const,
  };
  assert.equal(
    convertPortalPostingsToVacancies([pastScrapedPosting]).length,
    1,
    'Scraped postings must remain in Apply feed even when closing date has passed until explicitly removed'
  );
  assert.equal(
    convertPortalPostingsToExploreItems([pastScrapedPosting]).length,
    1,
    'Scraped postings must remain in Explore feed even when closing date has passed until explicitly removed'
  );

  // 15. Compact cards without Experience, Licenses, and Other Requirements show Workplace Tools & Aptitudes
  const entryLevelOnlyCardVacancy: JobVacancy = {
    id: 'vac-entry-tools-1',
    title: 'Data Capture Intern',
    company: 'Department of Agriculture',
    recruiterName: 'HR',
    recruiterRole: 'HR',
    recruiterEmail: '',
    city: 'Polokwane',
    province: 'Limpopo',
    industry: 'Administration',
    workType: 'On-site',
    employmentType: 'Learnership / Internship',
    jobLevel: 'Entry Level / Junior',
    salaryRange: 'R7 000 per month',
    experienceRequired: '',
    educationRequired: 'Grade 12 / Matric',
    description: 'Entry level data capture intern.',
    responsibilities: ['Capture agricultural records accurately into spreadsheets'],
    requirements: ['Grade 12 / Matric'],
    skills: ['Microsoft Excel', 'Data Capturing'],
    deducedRequirements: {
      minimumQualification: 'Grade 12 / Matric',
      academic: [],
      professionalRegistrations: [],
      experienceLevel: '',
      domainCompetencies: ['Microsoft Excel', 'Data Capturing'],
      skillsRequired: ['Microsoft Excel'],
      aptitudes: ['Attention to Detail', 'Teamwork'],
    },
    postedDate: 'Recent',
  };
  const entrySections = extractVacancyStructuredSections(entryLevelOnlyCardVacancy);
  const entryBuckets = extractVacancyProfileBuckets({
    sections: entrySections,
    extraSkills: entryLevelOnlyCardVacancy.skills,
    extraCompetencies: entryLevelOnlyCardVacancy.deducedRequirements?.domainCompetencies,
    extraAptitudes: entryLevelOnlyCardVacancy.deducedRequirements?.aptitudes,
  });
  assert.equal(
    hasCompactCardMissingCoreRequirements(entryBuckets),
    true,
    'Card without experience, licenses, or other requirements must trigger Workplace Tools & Aptitudes fallback'
  );
  assert.ok(
    entryBuckets.workplaceTools.some((t) => /excel|data capturing/i.test(t)),
    'Expected Workplace Tools items to populate fallback card'
  );
  assert.ok(
    entryBuckets.aptitudesAndValues.some((a) => /attention to detail|teamwork/i.test(a)),
    'Expected Aptitudes items to populate fallback card'
  );

  const cardWithExperience: JobVacancy = {
    ...entryLevelOnlyCardVacancy,
    id: 'vac-with-exp-1',
    experienceRequired: '2 years experience in data capture',
    requirements: ['Grade 12 / Matric', '2 years experience in data capture'],
  };
  const expSections = extractVacancyStructuredSections(cardWithExperience);
  const expBuckets = extractVacancyProfileBuckets({
    sections: expSections,
    extraSkills: cardWithExperience.skills,
    extraCompetencies: cardWithExperience.deducedRequirements?.domainCompetencies,
    extraAptitudes: cardWithExperience.deducedRequirements?.aptitudes,
  });
  assert.equal(
    hasCompactCardMissingCoreRequirements(expBuckets),
    false,
    'Card with experience must NOT trigger missing-core-requirements fallback'
  );

  // 16. Independent vacancies file persistence, non-expiring >24h snapshots, and Admin pull
  const defaultVacPath = getIndependentVacanciesFilePath();
  assert.ok(
    defaultVacPath.endsWith(path.join('data', 'vacancies.json')) && !defaultVacPath.includes(`${path.sep}.data${path.sep}`),
    `Independent vacancies file must live outside .data/: ${defaultVacPath}`
  );
  const prodFileCheck = readIndependentVacanciesFile();
  assert.ok(
    prodFileCheck.vacancies.length > 0,
    'App-owned data/vacancies.json must contain persisted vacancies independent of Admin'
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spana-vac-test-'));
  const tmpVacFile = path.join(tmpDir, 'vacancies.json');
  const staleTimestamp = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
  try {
    writeIndependentVacanciesFile(
      [
        {
          ...pastScrapedPosting,
          id: 'tmp-persist-vacancy-1',
          closingDate: '2027-12-15',
          closingDateRaw: '2027-12-15',
          scrapedAt: staleTimestamp,
        },
      ],
      { customPath: tmpVacFile }
    );
    // Backdate updatedAt > 24h in the temp file to prove snapshots do NOT auto-expire after 24 hours
    const writtenJson = JSON.parse(fs.readFileSync(tmpVacFile, 'utf-8'));
    writtenJson.updatedAt = staleTimestamp;
    fs.writeFileSync(tmpVacFile, JSON.stringify(writtenJson), 'utf-8');

    const readBack = readIndependentVacanciesFile(tmpVacFile);
    assert.equal(readBack.vacancies.length, 1, 'Temp independent vacancies file must round-trip cleanly');
    assert.equal(readBack.vacancies[0].id, 'tmp-persist-vacancy-1');

    const pulledTmp = await pullIndependentVacanciesFile(tmpVacFile);
    assert.equal(pulledTmp.vacancies.length, 1, 'pullIndependentVacanciesFile must load from custom file path');
    const cachedAfterStalePull = getCachedPortalScraperSnapshot();
    assert.equal(
      cachedAfterStalePull.postings.length,
      1,
      'Persisted vacancies >24h old must NOT auto-expire from getCachedPortalScraperSnapshot()'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    // Restore live server store & disk snapshot from the untouched data/vacancies.json
    await pullIndependentVacanciesFile();
  }

  console.log('All Hybrid SAQA/NQF Qualification Reference Engine tests PASSED!');
}

runTests().catch((err) => {
  console.error('Test failed:', err);
  process.exit(1);
});
