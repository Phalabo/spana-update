import {
  dedupeSynonymousRequirements,
  expandCompoundQualificationRequirements,
  getRequirementSynonymKey,
  isAdvantageousClause,
  isCompetencyOrAptitudeOverlap,
  isQualificationRequirementItem,
  MIN_REQ_NOISE_HEADING_RE,
  splitCompoundRequirementClauses,
} from './qualificationHierarchy';
import type {
  ApplyFourSectionScoreBreakdown,
  PrerequisiteQualificationTier,
  VacancyQualificationRequirements,
  VacancyStructuredSections,
} from '../types/vacancy';

export function getTierDisplayBullets(tier: PrerequisiteQualificationTier): string[] {
  if (Array.isArray(tier.displayBullets) && tier.displayBullets.length > 0) {
    return dedupeSynonymousRequirements(tier.displayBullets.map((b) => String(b || '').trim()).filter(Boolean));
  }
  const rawList = [tier.requirementText, ...(tier.additionalClauses || [])]
    .map((x) => String(x || '').trim())
    .filter(Boolean);
  if (rawList.length === 0) return [];
  return dedupeSynonymousRequirements(rawList.flatMap((item) => expandCompoundQualificationRequirements(item)));
}

export const POST_REG_EXPERIENCE_RE =
  /\bpost[-\s]?registration\b[\s\S]*\bexperience\b|\byears?\s+(?:of\s+)?post[-\s]?registration\b/i;
export const DRIVER_LICENCE_RE =
  /\b(driver'?s?\s*licen[cs]e|driving\s*licen[cs]e|code\s*(?:8|10|14|a|b|eb|c|c1|ec|ec1)\b|prdp|pdp|driving\s*permit)\b/i;
export const STATUTORY_REG_RE =
  /\b(registration|registered\s+with|sanc|hpcsa|eisa|plato|sace|sabinet|saica|saipa|ecsa|sacnasp|sacssp|sapc|lpc|psira)\b/i;
export const EXPERIENCE_CLAUSE_RE =
  /\b(\d+\s*\+?\s*years?(?:\s+or\s+more)?\s+(?:of\s+)?(?:relevant\s+|practical\s+|appropriate\s+|post[-\s]?registration\s+)?[\w\s/-]{0,40}experience|minimum\s+(?:of\s+)?\d+\s+years?|at\s+least\s+\d+\s+years?|proven\s+track\s+record)\b/i;

export interface VacancyProfileContext {
  jobTitle: string;
  licence?: string;
  experience?: string;
  registrations?: string;
  employer?: string;
}

export interface VacancyProfileBucketsInput {
  sections: VacancyStructuredSections;
  scoreBreakdown?: ApplyFourSectionScoreBreakdown;
  qualificationRequirements?: VacancyQualificationRequirements;
  advantageousRequirements?: string[];
  extraCompetencies?: string[];
  extraAptitudes?: string[];
  extraSkills?: string[];
  vacancyContext?: VacancyProfileContext;
}

export interface QualificationOptionGroup {
  tierKey?: string;
  options: string[];
}

export interface VacancyProfileBuckets {
  cascade: PrerequisiteQualificationTier[];
  statedTiers: PrerequisiteQualificationTier[];
  extraIsolatedQuals: string[];
  statedQualifications: string[];
  qualificationGroups: QualificationOptionGroup[];
  extractedLicenses: string[];
  extractedRegistrations: string[];
  experienceBullets: string[];
  otherMandatoryItems: Array<{ label: string; met?: boolean; evidence?: string }>;
  dedupedAdvantageous: string[];
  workplaceTools: string[];
  aptitudesAndValues: string[];
  otherAdvantages: string[];
  isQualificationsEmpty: boolean;
  inferJobTitle: string;
  inferLicence: string;
  inferExperience: string;
  inferRegistrations: string;
  inferEmployer: string;
}

export function extractVacancyProfileBuckets({
  sections,
  scoreBreakdown,
  qualificationRequirements,
  advantageousRequirements = [],
  extraCompetencies = [],
  extraAptitudes = [],
  extraSkills = [],
  vacancyContext,
}: VacancyProfileBucketsInput): VacancyProfileBuckets {
  const cascade =
    scoreBreakdown?.prerequisiteCascade && scoreBreakdown.prerequisiteCascade.length > 0
      ? scoreBreakdown.prerequisiteCascade
      : sections.prerequisites.qualificationLevels;

  const seenSynonymKeys = new Set<string>();
  const registerUniqueItem = (rawLabel: string): string | null => {
    const clean = String(rawLabel || '').trim();
    if (!clean || MIN_REQ_NOISE_HEADING_RE.test(clean)) return null;
    const synKey = getRequirementSynonymKey(clean);
    if (!synKey || seenSynonymKeys.has(synKey)) return null;
    seenSynonymKeys.add(synKey);
    return clean;
  };

  const rawStated = cascade.filter((t) => t.stated && t.requirementText);
  const statedTiers = rawStated.filter((t) => {
    const clean = String(t.requirementText || '').trim();
    const synKey = getRequirementSynonymKey(clean);
    if (!synKey || seenSynonymKeys.has(synKey)) return false;
    seenSynonymKeys.add(synKey);
    for (const db of getTierDisplayBullets(t)) {
      const dbKey = getRequirementSynonymKey(db);
      if (dbKey) seenSynonymKeys.add(dbKey);
    }
    return true;
  });

  const tierTextNorms = Array.from(
    new Set(
      statedTiers.flatMap((t) => [
        String(t.requirementText || '').toLowerCase().replace(/[^a-z0-9]/g, ''),
        ...getTierDisplayBullets(t).map((b) => b.toLowerCase().replace(/[^a-z0-9]/g, '')),
      ])
    )
  ).filter(Boolean);
  const crossRefCompetencies = Array.from(
    new Set(
      [...(sections.roleSpecificCompetencies?.items || []), ...extraCompetencies, ...extraSkills]
        .map((s) => String(s || '').trim())
        .filter(Boolean)
    )
  );
  const crossRefAptitudes = Array.from(
    new Set(
      [...(sections.cultureAddAndValues?.items || []), ...extraAptitudes]
        .map((s) => String(s || '').trim())
        .filter(Boolean)
    )
  );
  const crossRefSkills = extraSkills.map((s) => String(s || '').trim()).filter(Boolean);

  const mandatoryChecks = scoreBreakdown?.mandatoryRequirementChecks || [];
  const rawMandatoryList =
    sections.prerequisites.mandatoryRequirements && sections.prerequisites.mandatoryRequirements.length > 0
      ? sections.prerequisites.mandatoryRequirements
      : [
          ...sections.prerequisites.registrationsAndLicences,
          ...(sections.prerequisites.mandatoryExperienceSummary
            ? [sections.prerequisites.mandatoryExperienceSummary]
            : []),
        ];

  const extraIsolatedQuals: string[] = [];
  const pushExtraIsolatedQual = (label: string) => {
    for (const expanded of expandCompoundQualificationRequirements(label)) {
      const clean = String(expanded || '').trim();
      if (!clean || MIN_REQ_NOISE_HEADING_RE.test(clean) || isAdvantageousClause(clean)) continue;
      const norm = clean.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (!norm || tierTextNorms.some((tn) => tn === norm || tn.includes(norm) || norm.includes(tn))) continue;
      if (isCompetencyOrAptitudeOverlap(clean, crossRefCompetencies, crossRefAptitudes, crossRefSkills)) continue;
      const unique = registerUniqueItem(clean);
      if (unique) {
        extraIsolatedQuals.push(unique);
      }
    }
  };
  for (const iq of sections.prerequisites.isolatedQualifications || []) {
    pushExtraIsolatedQual(iq);
  }

  const collectedAdvantageous: string[] = [
    ...advantageousRequirements,
    ...(sections.advantageousItems || []),
  ];
  const mandatoryItemsToRender: Array<{ label: string; met?: boolean; evidence?: string }> = [];

  const processRequirementCandidate = (
    rawReq: string,
    meta?: { met?: boolean; evidence?: string }
  ) => {
    const clauses = splitCompoundRequirementClauses(rawReq);
    for (const clause of clauses) {
      const clean = String(clause || '').trim();
      if (!clean || MIN_REQ_NOISE_HEADING_RE.test(clean)) continue;

      if (isAdvantageousClause(clean)) {
        collectedAdvantageous.push(clean);
        continue;
      }

      const norm = clean.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (tierTextNorms.some((tn) => tn === norm)) continue;

      const isDriverOrLit =
        DRIVER_LICENCE_RE.test(clean) || /\bcomputer\s+literacy\b/i.test(clean);
      if (
        !isDriverOrLit &&
        isCompetencyOrAptitudeOverlap(clean, crossRefCompetencies, crossRefAptitudes, crossRefSkills)
      ) {
        continue;
      }

      if (isQualificationRequirementItem(clean)) {
        pushExtraIsolatedQual(clean);
        continue;
      }

      const unique = registerUniqueItem(clean);
      if (unique) {
        mandatoryItemsToRender.push({
          label: unique,
          met: meta?.met,
          evidence: meta?.evidence,
        });
      }
    }
  };

  if (mandatoryChecks.length > 0) {
    for (const mc of mandatoryChecks) {
      processRequirementCandidate(mc.requirement, { met: mc.met, evidence: mc.evidence });
    }
  } else {
    for (const reqLabel of rawMandatoryList) {
      processRequirementCandidate(reqLabel);
    }
  }

  const extractedLicenses: string[] = [];
  const extractedRegistrations: string[] = [];
  const experienceBullets: string[] = [];
  const otherMandatoryItems: Array<{ label: string; met?: boolean; evidence?: string }> = [];

  for (const item of mandatoryItemsToRender) {
    const text = String(item.label || '').trim();
    if (!text) continue;
    if (DRIVER_LICENCE_RE.test(text)) {
      extractedLicenses.push(text);
    } else if (POST_REG_EXPERIENCE_RE.test(text)) {
      experienceBullets.push(text);
    } else if (STATUTORY_REG_RE.test(text)) {
      extractedRegistrations.push(text);
    } else if (EXPERIENCE_CLAUSE_RE.test(text)) {
      experienceBullets.push(text);
    } else {
      otherMandatoryItems.push(item);
    }
  }

  const rawTrack = sections.relevantExperience.trackRecord || [];
  for (const item of rawTrack) {
    for (const clause of splitCompoundRequirementClauses(item)) {
      const clean = String(clause || '').trim();
      if (!clean) continue;
      if (isAdvantageousClause(clean)) {
        collectedAdvantageous.push(clean);
        continue;
      }
      const unique = registerUniqueItem(clean);
      if (unique) {
        experienceBullets.push(unique);
      }
    }
  }
  if (
    experienceBullets.length === 0 &&
    sections.relevantExperience.stated &&
    sections.relevantExperience.summary &&
    !isAdvantageousClause(sections.relevantExperience.summary)
  ) {
    const unique = registerUniqueItem(sections.relevantExperience.summary);
    if (unique) {
      experienceBullets.push(unique);
    }
  }

  // Fallback context fills for Licenses / Registrations / Experience if omitted from structured lists
  if (extractedLicenses.length === 0 && vacancyContext?.licence?.trim()) {
    const cleanLic = vacancyContext.licence.trim();
    if (!/^(none|not\s+specified|not\s+applicable|n\/a)$/i.test(cleanLic)) {
      extractedLicenses.push(cleanLic);
    }
  }
  if (extractedRegistrations.length === 0 && vacancyContext?.registrations?.trim()) {
    for (const part of vacancyContext.registrations.split(/;|,|\n/)) {
      const cleanReg = part.trim();
      if (cleanReg && !/^(none|not\s+specified|not\s+applicable|n\/a)$/i.test(cleanReg)) {
        extractedRegistrations.push(cleanReg);
      }
    }
  }
  if (experienceBullets.length === 0 && vacancyContext?.experience?.trim()) {
    const cleanExp = vacancyContext.experience.trim();
    if (!/^(none|not\s+specified|not\s+applicable|n\/a)$/i.test(cleanExp)) {
      experienceBullets.push(cleanExp);
    }
  }

  const dedupedAdvantageous = dedupeSynonymousRequirements(
    collectedAdvantageous
      .flatMap((a) => splitCompoundRequirementClauses(a))
      .map((a) => String(a || '').trim())
      .filter((a) => Boolean(a) && !MIN_REQ_NOISE_HEADING_RE.test(a))
  );

  const isQualificationsEmpty =
    statedTiers.length === 0 &&
    extraIsolatedQuals.length === 0 &&
    !(
      qualificationRequirements &&
      qualificationRequirements.minimumNqfLevel > 0 &&
      qualificationRequirements.matchedQualifications.length > 0
    );

  const fallbackMatchedQualLabels =
    qualificationRequirements &&
    qualificationRequirements.minimumNqfLevel > 0 &&
    qualificationRequirements.matchedQualifications.length > 0 &&
    statedTiers.length === 0 &&
    extraIsolatedQuals.length === 0
      ? qualificationRequirements.matchedQualifications
          .slice(0, 3)
          .map((q) => `${q.title} (SAQA ${q.saqaId}, NQF ${q.nqfLevel})`)
      : [];

  const statedQualifications = dedupeSynonymousRequirements([
    ...statedTiers.flatMap((t) => getTierDisplayBullets(t)),
    ...extraIsolatedQuals,
    ...fallbackMatchedQualLabels,
  ]);

  const qualificationGroups: QualificationOptionGroup[] = [];
  for (const t of statedTiers) {
    if (Array.isArray(t.requiredOptionGroups) && t.requiredOptionGroups.length > 0) {
      for (const grp of t.requiredOptionGroups) {
        if (grp.length > 0) {
          qualificationGroups.push({ tierKey: t.key, options: grp });
        }
      }
    } else {
      const bullets = getTierDisplayBullets(t);
      if (bullets.length > 0) {
        qualificationGroups.push({ tierKey: t.key, options: bullets });
      }
    }
  }
  for (const iq of extraIsolatedQuals) {
    qualificationGroups.push({ options: [iq] });
  }
  if (fallbackMatchedQualLabels.length > 0) {
    qualificationGroups.push({ options: fallbackMatchedQualLabels });
  }

  const workplaceTools = dedupeSynonymousRequirements(crossRefCompetencies);
  const aptitudesAndValues = dedupeSynonymousRequirements(crossRefAptitudes);
  const otherAdvantages = dedupeSynonymousRequirements([
    ...dedupedAdvantageous,
    ...workplaceTools,
    ...aptitudesAndValues,
    ...otherMandatoryItems.map((i) => i.label),
  ]);

  const inferJobTitle = String(vacancyContext?.jobTitle || '').trim();
  const inferLicence = extractedLicenses.join('; ') || String(vacancyContext?.licence || '').trim();
  const inferExperience =
    experienceBullets.join('; ') || String(vacancyContext?.experience || '').trim();
  const inferRegistrations =
    extractedRegistrations.join('; ') || String(vacancyContext?.registrations || '').trim();
  const inferEmployer = String(vacancyContext?.employer || '').trim();

  return {
    cascade,
    statedTiers,
    extraIsolatedQuals,
    statedQualifications,
    qualificationGroups,
    extractedLicenses,
    extractedRegistrations,
    experienceBullets,
    otherMandatoryItems,
    dedupedAdvantageous,
    workplaceTools,
    aptitudesAndValues,
    otherAdvantages,
    isQualificationsEmpty,
    inferJobTitle,
    inferLicence,
    inferExperience,
    inferRegistrations,
    inferEmployer,
  };
}

export function hasCompactCardMissingCoreRequirements(buckets: {
  experienceBullets: unknown[];
  extractedLicenses: unknown[];
  otherMandatoryItems: unknown[];
}): boolean {
  return (
    buckets.experienceBullets.length === 0 &&
    buckets.extractedLicenses.length === 0 &&
    buckets.otherMandatoryItems.length === 0
  );
}

