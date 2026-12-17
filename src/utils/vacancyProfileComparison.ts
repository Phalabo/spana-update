import {
  extractVacancyProfileBuckets,
  DRIVER_LICENCE_RE,
  STATUTORY_REG_RE,
  type VacancyProfileContext,
} from './vacancyProfileBuckets';
import {
  detectDisciplineFamilies,
  expandEitherOrQualificationOptions,
  extractSpecificQualificationTokens,
  inferDeterministicNqfLevel,
  isDisciplineCompatible,
} from './qualificationHierarchy';
import {
  inferQualificationDeterministic,
  type InferredQualificationResult,
} from './qualificationInference';
import type { EducationItem, ResumeData } from '../types/resume';
import type {
  ApplyFourSectionScoreBreakdown,
  VacancyProfileComparisonBucket,
  VacancyProfileComparisonBucketKey,
  VacancyProfileComparisonResult,
  VacancyQualificationRequirements,
  VacancyStructuredSections,
} from '../types/vacancy';

export const VACANCY_PROFILE_BUCKET_WEIGHTS: Record<VacancyProfileComparisonBucketKey, number> = {
  qualifications: 25,
  licenses: 10,
  registrations: 10,
  experience: 25,
  otherAdvantages: 30,
};

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'into',
  'must',
  'have',
  'will',
  'your',
  'able',
  'work',
  'working',
  'years',
  'year',
  'minimum',
  'least',
  'valid',
  'relevant',
  'appropriate',
  'required',
  'advantageous',
  'preferred',
  'including',
  'such',
  'skills',
  'skill',
  'knowledge',
  'experience',
  'ability',
  'strong',
  'good',
  'excellent',
  'proven',
  'track',
  'record',
  'plus',
  'added',
  'advantage',
  'grade',
  'level',
  'nqf',
  'undergraduate',
  'postgraduate',
  'qualification',
  'qualifications',
  'certificate',
  'diploma',
  'degree',
]);

function normalizeText(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTokens(raw: string): string[] {
  return normalizeText(raw)
    .split(' ')
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

function hasTokenOverlap(requirement: string, candidateCorpus: string): boolean {
  const normReq = normalizeText(requirement);
  const normCorpus = normalizeText(candidateCorpus);
  if (!normReq || !normCorpus) return false;
  if (normCorpus.includes(normReq)) return true;

  const reqTokens = extractTokens(requirement);
  if (reqTokens.length === 0) return false;
  const corpusWords = new Set(normCorpus.split(' '));
  let hits = 0;
  for (const tok of reqTokens) {
    if (corpusWords.has(tok) || (tok.length >= 4 && normCorpus.includes(tok))) {
      hits++;
    }
  }
  const threshold = reqTokens.length === 1 ? 1 : Math.max(1, Math.ceil(reqTokens.length * 0.45));
  return hits >= threshold;
}

function getQualOrderFromText(text: string): number {
  const low = String(text || '').toLowerCase();
  const nqf = inferDeterministicNqfLevel(low);
  if (/\b(phd|doctorate|doctoral|\bd\.?\s*phil\b|\bdba\b)\b/.test(low) || nqf >= 10) return 8;
  if (/\b(master'?s(?:\s+degree)?|\bmsc\b|\bmcom\b|\bmba\b|\bmeng\b|\bm\.?\s*tech\b|\bmmed\b|\bllm\b)\b/.test(low) || nqf === 9) return 7;
  if (/\b(honours|b\.?\s*hons|cta\b|ca\s*\(\s*sa\s*\)|chartered\s+accountant)\b/.test(low)) return 6;
  if (/\b(postgraduate\s+(?:diploma|certificate)|post[\s-]?graduate|pgdip|pgce|mbchb|bds|bchd)\b/.test(low) || nqf === 8) return 5;
  if (/\b(advanced\s+diploma|adv\s*dip|bachelor(?:'?s)?|\bbcom\b|\bbsc\b|\bbeng\b|\bbtech\b|\bba\b|\bllb\b|\bbcur\b|\bbadmin\b)\b/.test(low) || nqf === 7) return 4;
  if ((/\b(national\s+diploma|ndip|post[\s-]?basic\s+diploma|n5|n6|red\s*seal|artisan|trade\s*test|\bdiploma\b|r\.?\s*425)\b/.test(low) && !/\b(postgraduate|advanced\s+diploma|pgdip)\b/.test(low)) || nqf === 6) return 3;
  if ((/\b(higher\s*certificate|ncv\s*(?:level\s*)?4|nated\s*n4|\bn4\b|qcto|occupational\s+certificate)\b/.test(low) && !/\b(grade\s*12|matric|nsc|n3\b)\b/.test(low)) || nqf === 5) return 2;
  if (/\b(grade\s*12|matric|nsc|national\s+senior\s+certificate|senior\s+certificate|n3)\b/.test(low) || nqf === 4) return 1;
  return 0;
}

function getDrivingLicenceRank(text: string): number {
  const low = String(text || '').toLowerCase();
  if (/\b(code\s*14|ec1?|heavy\s+articulated)\b/.test(low)) return 4;
  if (/\b(code\s*10|c1|heavy\s+motor)\b/.test(low)) return 3;
  if (/\b(code\s*8|\beb\b|\bcode\s*b\b|light\s+motor|driver'?s?\s*licen[cs]e|driving\s*licen[cs]e|valid\s+licen[cs]e)\b/.test(low)) return 2;
  if (/\b(code\s*a|motorcycle|learner'?s)\b/.test(low)) return 1;
  return 0;
}

function formatEducationLabel(edu: EducationItem): string {
  const levelLower = String(edu.level || '').toLowerCase();
  const isEnrolled = edu.enrollmentStatus === 'enrolled';
  if (levelLower.includes('high school') || levelLower === 'school') {
    const base = String(
      edu.highestLevelObtained ||
        edu.degree ||
        edu.course ||
        edu.qualificationLevel ||
        'Grade 12'
    ).trim();
    return isEnrolled ? `${base} (In Progress)` : base;
  }
  const baseDeg = String(
    edu.degree || edu.course || edu.qualificationLevel || edu.level || ''
  ).trim();
  const spec = String(edu.major || edu.field || edu.stream || '').trim();
  let label =
    baseDeg && spec && !baseDeg.toLowerCase().includes(spec.toLowerCase())
      ? `${baseDeg} in ${spec}`
      : baseDeg || spec;
  if (!label && edu.institution) label = edu.institution;
  if (isEnrolled && label) label = `${label} (In Progress)`;
  return label;
}

function parseExperienceYearValue(rawDate?: string, isCurrent?: boolean): number | null {
  if (isCurrent) {
    const now = new Date();
    return now.getFullYear() + now.getMonth() / 12;
  }
  const str = String(rawDate || '').trim();
  if (!str) return null;
  if (/present|current|now/i.test(str)) {
    const now = new Date();
    return now.getFullYear() + now.getMonth() / 12;
  }
  const yearMatch = str.match(/\b(19\d{2}|20\d{2})\b/);
  if (!yearMatch) return null;
  const year = Number(yearMatch[1]);
  const monthNames = [
    'jan', 'feb', 'mar', 'apr', 'may', 'jun',
    'jul', 'aug', 'sep', 'oct', 'nov', 'dec',
  ];
  const low = str.toLowerCase();
  let monthIdx = 5;
  for (let i = 0; i < monthNames.length; i++) {
    if (low.includes(monthNames[i])) {
      monthIdx = i;
      break;
    }
  }
  return year + monthIdx / 12;
}

function computeCandidateYears(resume?: ResumeData | null): number {
  if (!resume) return 0;
  const explicit = resume.aiDeducedProfile?.experienceYears;
  let total = 0;
  for (const exp of resume.experience || []) {
    const start = parseExperienceYearValue(exp.startDate, false);
    const end = parseExperienceYearValue(exp.endDate, exp.isCurrent);
    if (start !== null && end !== null && end >= start) {
      total += Math.max(0.25, end - start);
    }
  }
  const rounded = Math.round(total * 10) / 10;
  if (rounded > 0) return Math.round(rounded);
  return typeof explicit === 'number' && explicit > 0 ? Math.round(explicit) : 0;
}

function extractRequiredYears(text: string): number | null {
  const m = String(text || '').match(
    /\b(?:minimum\s+(?:of\s+)?|at\s+least\s+)?(\d+)\s*\+?\s*(?:-\s*\d+\s*)?years?\b/i
  );
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 && n <= 35 ? n : null;
}

export interface EvaluateVacancyProfileComparisonParams {
  sections: VacancyStructuredSections;
  scoreBreakdown?: ApplyFourSectionScoreBreakdown;
  qualificationRequirements?: VacancyQualificationRequirements;
  advantageousRequirements?: string[];
  extraCompetencies?: string[];
  extraAptitudes?: string[];
  extraSkills?: string[];
  vacancyContext?: VacancyProfileContext;
  candidateResume?: ResumeData | null;
  inferredQualificationOverride?: InferredQualificationResult | null;
}

export function evaluateVacancyProfileComparison({
  sections,
  scoreBreakdown,
  qualificationRequirements,
  advantageousRequirements = [],
  extraCompetencies = [],
  extraAptitudes = [],
  extraSkills = [],
  vacancyContext,
  candidateResume,
  inferredQualificationOverride,
}: EvaluateVacancyProfileComparisonParams): VacancyProfileComparisonResult {
  const extracted = extractVacancyProfileBuckets({
    sections,
    scoreBreakdown,
    qualificationRequirements,
    advantageousRequirements,
    extraCompetencies,
    extraAptitudes,
    extraSkills,
    vacancyContext,
  });

  const {
    statedQualifications,
    qualificationGroups,
    extractedLicenses,
    extractedRegistrations,
    experienceBullets,
    otherAdvantages,
    isQualificationsEmpty,
    inferJobTitle,
    inferLicence,
    inferExperience,
    inferRegistrations,
    inferEmployer,
  } = extracted;

  const effectiveInferredQualification =
    inferredQualificationOverride ||
    (isQualificationsEmpty && inferJobTitle
      ? inferQualificationDeterministic({
          jobTitle: inferJobTitle,
          licence: inferLicence,
          experience: inferExperience,
          registrations: inferRegistrations,
          employer: inferEmployer,
        })
      : null);

  const hasResume = Boolean(candidateResume);

  // ------------------------------------------------------------------
  // 1. Qualifications (25%)
  // ------------------------------------------------------------------
  const reqQuals =
    statedQualifications.length > 0
      ? statedQualifications.slice(0, 8)
      : effectiveInferredQualification
      ? [effectiveInferredQualification.inferredText]
      : [];

  const completedEdus = (candidateResume?.education || []).filter(
    (e) => e.enrollmentStatus !== 'enrolled'
  );
  const enrolledEdus = (candidateResume?.education || []).filter(
    (e) => e.enrollmentStatus === 'enrolled'
  );
  const candQualRecords: Array<{ label: string; corpus: string; order: number; completed: boolean }> = [];

  for (const edu of [...completedEdus, ...enrolledEdus]) {
    const label = formatEducationLabel(edu);
    if (!label) continue;
    const corpus = [
      edu.level,
      edu.tertiaryType,
      edu.qualificationLevel,
      edu.degree,
      edu.course,
      edu.stream,
      edu.major,
      edu.field,
      edu.highestLevelObtained,
      edu.honors,
      ...(Array.isArray(edu.subjects) ? edu.subjects : []),
    ]
      .filter(Boolean)
      .join(' ');
    candQualRecords.push({
      label,
      corpus,
      order: getQualOrderFromText(corpus),
      completed: edu.enrollmentStatus !== 'enrolled',
    });
  }

  for (const cert of candidateResume?.certificationsWorkplace || []) {
    if (/\b(red\s*seal|trade\s*test|r\.?\s*425|nursing\s+management|post[\s-]?basic)\b/i.test(cert)) {
      candQualRecords.push({
        label: cert,
        corpus: cert,
        order: getQualOrderFromText(cert) || 3,
        completed: true,
      });
    }
  }

  if (candQualRecords.length === 0 && candidateResume?.aiDeducedProfile?.qualificationLevel) {
    const deducedTitle = candidateResume.aiDeducedProfile.specialization
      ? `${candidateResume.aiDeducedProfile.qualificationLevel} in ${candidateResume.aiDeducedProfile.specialization}`
      : candidateResume.aiDeducedProfile.qualificationLevel;
    candQualRecords.push({
      label: deducedTitle,
      corpus: deducedTitle,
      order: getQualOrderFromText(deducedTitle),
      completed: true,
    });
  }

  const candQualLabels = Array.from(new Set(candQualRecords.map((r) => r.label))).slice(0, 4);
  const completedQuals = candQualRecords.filter((r) => r.completed);

  const groupsToScore =
    qualificationGroups.length > 0
      ? qualificationGroups
      : effectiveInferredQualification
      ? [{ options: [effectiveInferredQualification.inferredText] }]
      : [];
  const qualTotal = groupsToScore.length;

  let qualMatched = 0;
  if (hasResume) {
    for (const group of groupsToScore) {
      const cascadeHit =
        group.tierKey &&
        scoreBreakdown?.prerequisiteCascade?.some(
          (t) => t.stated && t.key === group.tierKey && (t.status === 'met' || t.status === 'auto_met')
        );
      if (cascadeHit) {
        qualMatched++;
        continue;
      }
      const alternatives = Array.from(
        new Set(group.options.flatMap((opt) => expandEitherOrQualificationOptions(opt)))
      );
      const isMet = alternatives.some((alt) => {
        const reqOrder = getQualOrderFromText(alt);
        const reqFams = detectDisciplineFamilies(alt);
        const reqSpecific = extractSpecificQualificationTokens(alt);
        return completedQuals.some((cand) => {
          if (reqOrder > 0 && cand.order < reqOrder) return false;
          if (reqOrder === 1 && reqFams.length === 0 && reqSpecific.length === 0 && cand.order >= 1) {
            return true;
          }
          if (reqFams.length > 0) {
            return isDisciplineCompatible(alt, cand.corpus).matched;
          }
          if (reqSpecific.length === 0) {
            return true;
          }
          return isDisciplineCompatible(alt, cand.corpus).matched || hasTokenOverlap(alt, cand.corpus);
        });
      });
      if (isMet) qualMatched++;
    }
  }

  // ------------------------------------------------------------------
  // 2. Licenses (10%)
  // ------------------------------------------------------------------
  const reqLicenses = extractedLicenses.slice(0, 4);
  const rawDriving = String(candidateResume?.personalInfo?.drivingLicense || '').trim();
  const hasDriving =
    Boolean(rawDriving) && !/^(none|not\s+applicable|not\s+specified|n\/a)$/i.test(rawDriving);
  const candLicensePool = Array.from(
    new Set(
      [
        ...(hasDriving ? [rawDriving] : []),
        ...(candidateResume?.certificationsWorkplace || []),
        ...(candidateResume?.certificationsTools || []),
        ...(candidateResume?.certificationsGeneral || []),
        ...(candidateResume?.certifications || []),
        ...(candidateResume?.professionalRegistrations || []),
        ...(candidateResume?.certificationsAndRegistrations || []),
      ]
        .map((s) => String(s || '').trim())
        .filter(
          (s) =>
            Boolean(s) &&
            (s === rawDriving ||
              DRIVER_LICENCE_RE.test(s) ||
              /\b(forklift|crane|rigging|reach\s*truck|firearm|skipper|pilot)\b/i.test(s))
        )
    )
  );
  const candLicCorpus = candLicensePool.join(' | ');
  const candMaxDrivingRank = candLicensePool.reduce(
    (max, item) => Math.max(max, getDrivingLicenceRank(item)),
    0
  );

  let licMatched = 0;
  if (hasResume) {
    for (const reqLic of reqLicenses) {
      const mcHit = scoreBreakdown?.mandatoryRequirementChecks?.some(
        (mc) =>
          mc.met &&
          (normalizeText(mc.requirement) === normalizeText(reqLic) ||
            normalizeText(mc.requirement).includes(normalizeText(reqLic)))
      );
      if (mcHit) {
        licMatched++;
        continue;
      }
      const reqRank = getDrivingLicenceRank(reqLic);
      if (reqRank > 0 || DRIVER_LICENCE_RE.test(reqLic)) {
        const needsPrdp = /\b(prdp|pdp|public\s+driving)\b/i.test(reqLic);
        const hasPrdp = !needsPrdp || /\b(prdp|pdp|public\s+driving)\b/i.test(candLicCorpus);
        if (hasPrdp && candMaxDrivingRank >= Math.max(1, reqRank)) {
          licMatched++;
          continue;
        }
      }
      if (hasTokenOverlap(reqLic, candLicCorpus)) {
        licMatched++;
      }
    }
  }

  // ------------------------------------------------------------------
  // 3. Registrations (10%)
  // ------------------------------------------------------------------
  const reqRegs = extractedRegistrations.slice(0, 4);
  const candRegPool = Array.from(
    new Set(
      [
        ...(candidateResume?.professionalRegistrations || []),
        ...(candidateResume?.certificationsAndRegistrations || []).filter(
          (s) => !DRIVER_LICENCE_RE.test(s)
        ),
        ...(candidateResume?.certificationsWorkplace || []).filter((s) =>
          STATUTORY_REG_RE.test(s)
        ),
        ...(candidateResume?.certificationsGeneral || []).filter((s) =>
          STATUTORY_REG_RE.test(s)
        ),
        ...(candidateResume?.certifications || []).filter((s) => STATUTORY_REG_RE.test(s)),
        ...(candidateResume?.aiDeducedProfile?.professionalRegistrations || []),
      ]
        .map((s) => String(s || '').trim())
        .filter(Boolean)
    )
  );
  const candRegCorpus = candRegPool.join(' | ');

  let regMatched = 0;
  if (hasResume) {
    for (const reqReg of reqRegs) {
      const mcHit = scoreBreakdown?.mandatoryRequirementChecks?.some(
        (mc) =>
          mc.met &&
          (normalizeText(mc.requirement) === normalizeText(reqReg) ||
            normalizeText(mc.requirement).includes(normalizeText(reqReg)))
      );
      if (mcHit) {
        regMatched++;
        continue;
      }
      const bodies = ['sanc', 'hpcsa', 'sapc', 'psira', 'ecsa', 'saica', 'saipa', 'sace', 'lpc', 'sacnasp', 'sacssp', 'plato'];
      const reqLow = reqReg.toLowerCase();
      const candLow = candRegCorpus.toLowerCase();
      const bodyMatch = bodies.some((b) => new RegExp(`\\b${b}\\b`, 'i').test(reqLow) && new RegExp(`\\b${b}\\b`, 'i').test(candLow));
      if (bodyMatch || hasTokenOverlap(reqReg, candRegCorpus)) {
        regMatched++;
      }
    }
  }

  // ------------------------------------------------------------------
  // 4. Experience (25%)
  // ------------------------------------------------------------------
  const reqExps = experienceBullets.slice(0, 4);
  const candYears = computeCandidateYears(candidateResume);
  const candExpItems: string[] = [];
  if (candYears > 0) {
    candExpItems.push(`${candYears} ${candYears === 1 ? 'year' : 'years'} total experience`);
  }
  for (const exp of (candidateResume?.experience || []).slice(0, 3)) {
    const role = String(exp.role || '').trim();
    const company = String(exp.company || '').trim();
    if (!role && !company) continue;
    candExpItems.push(role && company ? `${role} (${company})` : role || company);
  }
  const candExpCorpus = [
    candidateResume?.personalInfo?.title || '',
    ...(candidateResume?.experience || []).map(
      (e) => `${e.role || ''} ${e.company || ''} ${(e.highlights || []).join(' ')}`
    ),
    ...(candidateResume?.skills?.technical || []),
    ...(candidateResume?.skills?.tools || []),
  ]
    .filter(Boolean)
    .join(' | ');

  let expMatched = 0;
  if (hasResume) {
    for (const reqExp of reqExps) {
      const reqYears = extractRequiredYears(reqExp);
      if (reqYears !== null) {
        if (candYears >= reqYears) {
          expMatched++;
        }
        continue;
      }
      if (hasTokenOverlap(reqExp, candExpCorpus)) {
        expMatched++;
      }
    }
  }

  // ------------------------------------------------------------------
  // 5. Other Advantages (30%)
  // ------------------------------------------------------------------
  const reqAdvantages = otherAdvantages.slice(0, 5);
  const candLicSet = new Set(candLicensePool.map((s) => s.toLowerCase()));
  const candRegSet = new Set(candRegPool.map((s) => s.toLowerCase()));

  const candAdvantagePool = Array.from(
    new Set(
      [
        ...(candidateResume?.skills?.tools || []),
        ...(candidateResume?.skills?.technical || []),
        ...(candidateResume?.certificationsTools || []),
        ...(candidateResume?.aptitudes || []),
        ...(candidateResume?.skills?.soft || []),
        ...(candidateResume?.certificationsGeneral || []),
        ...(candidateResume?.certifications || []),
      ]
        .map((s) => String(s || '').trim())
        .filter(
          (s) =>
            Boolean(s) &&
            !candLicSet.has(s.toLowerCase()) &&
            !candRegSet.has(s.toLowerCase())
        )
    )
  );
  const candAdvCorpus = [
    ...candAdvantagePool,
    candExpCorpus,
    candidateResume?.summary || '',
  ]
    .filter(Boolean)
    .join(' | ');

  const matchedBreakdownSet = new Set(
    [
      ...(scoreBreakdown?.roleSpecificCompetencies?.matchedItems || []),
      ...(scoreBreakdown?.cultureAddValues?.matchedItems || []),
    ].map((s) => normalizeText(s))
  );

  let advMatched = 0;
  if (hasResume) {
    for (const reqAdv of reqAdvantages) {
      if (
        matchedBreakdownSet.has(normalizeText(reqAdv)) ||
        hasTokenOverlap(reqAdv, candAdvCorpus)
      ) {
        advMatched++;
      }
    }
  }

  const sortedCandAdv = [...candAdvantagePool].sort((a, b) => {
    const aHits = reqAdvantages.some((r) => hasTokenOverlap(r, a) || hasTokenOverlap(a, r)) ? 0 : 1;
    const bHits = reqAdvantages.some((r) => hasTokenOverlap(r, b) || hasTokenOverlap(b, r)) ? 0 : 1;
    return aHits - bHits;
  });

  const buildBucket = (
    key: VacancyProfileComparisonBucketKey,
    title: string,
    requiredItems: string[],
    candidateItems: string[],
    matchedCount: number,
    totalCount: number,
    extra?: { isInferredQualification?: boolean; inferredFinePrint?: string }
  ): VacancyProfileComparisonBucket => {
    const weight = VACANCY_PROFILE_BUCKET_WEIGHTS[key];
    const earnedPct =
      totalCount > 0 ? Math.round((matchedCount / totalCount) * weight) : weight;
    const scoreLabel =
      totalCount > 0
        ? `Score: ${matchedCount}/${totalCount} = ${earnedPct}%`
        : `Score: Auto = ${weight}%`;
    return {
      key,
      title,
      weight,
      requiredItems,
      candidateItems,
      matchedCount,
      totalCount,
      earnedPct,
      scoreLabel,
      ...extra,
    };
  };

  const buckets: VacancyProfileComparisonBucket[] = [
    buildBucket(
      'qualifications',
      'Qualifications',
      reqQuals,
      candQualLabels,
      qualMatched,
      qualTotal,
      {
        isInferredQualification: statedQualifications.length === 0 && Boolean(effectiveInferredQualification),
        inferredFinePrint: effectiveInferredQualification?.finePrint?.replace(/^spana\s+/i, ''),
      }
    ),
    buildBucket('licenses', 'Licenses', reqLicenses, candLicensePool.slice(0, 4), licMatched, reqLicenses.length),
    buildBucket('registrations', 'Registrations', reqRegs, candRegPool.slice(0, 4), regMatched, reqRegs.length),
    buildBucket('experience', 'Experience', reqExps, candExpItems.slice(0, 4), expMatched, reqExps.length),
    buildBucket('otherAdvantages', 'Other Advantages', reqAdvantages, sortedCandAdv.slice(0, 5), advMatched, reqAdvantages.length),
  ];

  const rawTotalScore = Math.max(
    0,
    Math.min(
      100,
      buckets.reduce((sum, b) => sum + b.earnedPct, 0)
    )
  );
  const prerequisitesPassed = scoreBreakdown ? scoreBreakdown.prerequisitesPassed : true;
  const totalScore = prerequisitesPassed ? rawTotalScore : 0;

  const bucketScores: Record<VacancyProfileComparisonBucketKey, number> = {
    qualifications: buckets[0].earnedPct,
    licenses: buckets[1].earnedPct,
    registrations: buckets[2].earnedPct,
    experience: buckets[3].earnedPct,
    otherAdvantages: buckets[4].earnedPct,
  };

  const tooltipSummary = buckets
    .map((b) => `${b.title} ${b.earnedPct}/${b.weight}`)
    .join(' · ');

  return {
    buckets,
    rawTotalScore,
    totalScore,
    prerequisitesPassed,
    tooltipSummary,
    bucketScores,
  };
}
