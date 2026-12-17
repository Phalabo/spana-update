import React from 'react';
import { ShieldCheck } from 'lucide-react';
import { SpanaReactionAvatar } from './SpanaReactionAvatar';
import {
  dedupeSynonymousRequirements,
  expandCompoundQualificationRequirements,
  getRequirementSynonymKey,
  isAdvantageousClause,
  isCompetencyOrAptitudeOverlap,
  isQualificationRequirementItem,
  MIN_REQ_NOISE_HEADING_RE,
  splitCompoundRequirementClauses,
} from '../utils/qualificationHierarchy';
import {
  getTierDisplayBullets,
  hasCompactCardMissingCoreRequirements,
} from '../utils/vacancyProfileBuckets';
import {
  inferQualificationDeterministic,
  readCachedLlmInference,
  requestLlmQualificationInference,
  type InferredQualificationResult,
} from '../utils/qualificationInference';
import type {
  ApplyFourSectionScoreBreakdown,
  VacancyQualificationRequirements,
  VacancyStructuredSections,
} from '../types/vacancy';

interface VacancyFourSectionsBlockProps {
  sections: VacancyStructuredSections;
  scoreBreakdown?: ApplyFourSectionScoreBreakdown;
  qualificationRequirements?: VacancyQualificationRequirements;
  advantageousRequirements?: string[];
  extraCompetencies?: string[];
  extraAptitudes?: string[];
  extraSkills?: string[];
  detailed?: boolean;
  hidePrerequisites?: boolean;
  vacancyContext?: {
    jobTitle: string;
    licence?: string;
    experience?: string;
    registrations?: string;
    employer?: string;
  };
}

const POST_REG_EXPERIENCE_RE =
  /\bpost[-\s]?registration\b[\s\S]*\bexperience\b|\byears?\s+(?:of\s+)?post[-\s]?registration\b/i;
const DRIVER_LICENCE_RE =
  /\b(driver'?s?\s*licen[cs]e|driving\s*licen[cs]e|code\s*(?:8|10|14|a|b|eb|c|c1|ec|ec1)\b|prdp|pdp|driving\s*permit)\b/i;
const STATUTORY_REG_RE =
  /\b(registration|registered\s+with|sanc|hpcsa|eisa|plato|sace|sabinet|saica|saipa|ecsa|sacnasp|sacssp|sapc|lpc|psira)\b/i;
const EXPERIENCE_CLAUSE_RE =
  /\b(\d+\s*\+?\s*years?(?:\s+or\s+more)?\s+(?:of\s+)?(?:relevant\s+|practical\s+|appropriate\s+|post[-\s]?registration\s+)?[\w\s/-]{0,40}experience|minimum\s+(?:of\s+)?\d+\s+years?|at\s+least\s+\d+\s+years?|proven\s+track\s+record)\b/i;

export const VacancyFourSectionsBlock: React.FC<VacancyFourSectionsBlockProps> = ({
  sections,
  scoreBreakdown,
  qualificationRequirements,
  advantageousRequirements = [],
  extraCompetencies = [],
  extraAptitudes = [],
  extraSkills = [],
  detailed = false,
  hidePrerequisites = false,
  vacancyContext,
}) => {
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
  const tiersToRender = statedTiers;

  const formalScore = scoreBreakdown?.formalQualificationsCompliance;
  const compScore = scoreBreakdown?.roleSpecificCompetencies;
  const cultureScore = scoreBreakdown?.cultureAddValues;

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

      // Preserve Computer Literacy / licence clauses even if listed in skills/tools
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

  // Classify Licenses, Registrations, Experience, Other Requirements in strict order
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
      // Context-aware disambiguation: "7+ years post-registration nursing experience" belongs to Experience, NOT Registrations
      experienceBullets.push(text);
    } else if (STATUTORY_REG_RE.test(text)) {
      extractedRegistrations.push(text);
    } else if (EXPERIENCE_CLAUSE_RE.test(text)) {
      experienceBullets.push(text);
    } else {
      otherMandatoryItems.push(item);
    }
  }

  // Append relevant non-advantageous experience trackRecord/summary not already represented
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

  const isPlaceholderContextVal = (val?: string): boolean => {
    const clean = String(val || '').trim();
    if (!clean) return true;
    return /^(unclear|none|not\s+specified|not\s+stated|not\s+explicitly\s+stated|not\s+applicable|not\s+required|n\/a|0\s*years?|no\s+(?:prior\s+)?experience(?:\s+required)?|see\s+posting|see\s+official|experience\s+criteria\s+in\s+requirements)$/i.test(
      clean
    );
  };

  if (extractedLicenses.length === 0 && !isPlaceholderContextVal(vacancyContext?.licence)) {
    extractedLicenses.push(String(vacancyContext?.licence).trim());
  }
  if (extractedRegistrations.length === 0 && !isPlaceholderContextVal(vacancyContext?.registrations)) {
    for (const part of String(vacancyContext?.registrations || '').split(/;|,|\n/)) {
      const cleanReg = part.trim();
      if (cleanReg && !isPlaceholderContextVal(cleanReg)) {
        extractedRegistrations.push(cleanReg);
      }
    }
  }
  if (experienceBullets.length === 0 && !isPlaceholderContextVal(vacancyContext?.experience)) {
    experienceBullets.push(String(vacancyContext?.experience).trim());
  }

  const workplaceToolsItems = dedupeSynonymousRequirements(
    crossRefCompetencies.filter(
      (s) =>
        Boolean(s) &&
        !MIN_REQ_NOISE_HEADING_RE.test(s) &&
        !DRIVER_LICENCE_RE.test(s) &&
        !isQualificationRequirementItem(s)
    )
  );
  const aptitudeItems = dedupeSynonymousRequirements(
    crossRefAptitudes.filter(
      (s) =>
        Boolean(s) &&
        !MIN_REQ_NOISE_HEADING_RE.test(s) &&
        !DRIVER_LICENCE_RE.test(s) &&
        !isQualificationRequirementItem(s)
    )
  );

  const missingExpLicensesAndOther = hasCompactCardMissingCoreRequirements({
    experienceBullets,
    extractedLicenses,
    otherMandatoryItems,
  });
  const showWorkplaceTools = detailed || missingExpLicensesAndOther;
  const showAptitudes = detailed || missingExpLicensesAndOther;

  const dedupedAdvantageous = dedupeSynonymousRequirements(
    collectedAdvantageous
      .flatMap((a) => splitCompoundRequirementClauses(a))
      .map((a) => String(a || '').trim())
      .filter((a) => Boolean(a) && !MIN_REQ_NOISE_HEADING_RE.test(a))
  );

  const isQualificationsEmpty =
    !hidePrerequisites &&
    statedTiers.length === 0 &&
    extraIsolatedQuals.length === 0 &&
    !(
      qualificationRequirements &&
      qualificationRequirements.minimumNqfLevel > 0 &&
      qualificationRequirements.matchedQualifications.length > 0
    );

  const inferJobTitle = String(vacancyContext?.jobTitle || '').trim();
  const inferLicence = extractedLicenses.join('; ') || String(vacancyContext?.licence || '').trim();
  const inferExperience =
    experienceBullets.join('; ') || String(vacancyContext?.experience || '').trim();
  const inferRegistrations =
    extractedRegistrations.join('; ') || String(vacancyContext?.registrations || '').trim();
  const inferEmployer = String(vacancyContext?.employer || '').trim();

  const [llmInferred, setLlmInferred] = React.useState<InferredQualificationResult | null>(() => {
    if (!isQualificationsEmpty || !inferJobTitle) return null;
    return readCachedLlmInference({
      jobTitle: inferJobTitle,
      licence: inferLicence,
      experience: inferExperience,
      registrations: inferRegistrations,
      employer: inferEmployer,
    });
  });

  React.useEffect(() => {
    if (!isQualificationsEmpty || !inferJobTitle) {
      return;
    }
    const params = {
      jobTitle: inferJobTitle,
      licence: inferLicence,
      experience: inferExperience,
      registrations: inferRegistrations,
      employer: inferEmployer,
    };
    const cached = readCachedLlmInference(params);
    if (cached) {
      setLlmInferred(cached);
      return;
    }
    let cancelled = false;
    void requestLlmQualificationInference(params).then((res) => {
      if (!cancelled && res) {
        setLlmInferred(res);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isQualificationsEmpty, inferJobTitle, inferLicence, inferExperience, inferRegistrations, inferEmployer]);

  const effectiveInferredQualification = React.useMemo(() => {
    if (!isQualificationsEmpty || !inferJobTitle) return null;
    if (llmInferred) return llmInferred;
    return inferQualificationDeterministic({
      jobTitle: inferJobTitle,
      licence: inferLicence,
      experience: inferExperience,
      registrations: inferRegistrations,
      employer: inferEmployer,
    });
  }, [
    isQualificationsEmpty,
    inferJobTitle,
    llmInferred,
    inferLicence,
    inferExperience,
    inferRegistrations,
    inferEmployer,
  ]);

  return (
    <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 space-y-2.5 text-xs">
      {/* 1. Minimum requirements */}
      {!hidePrerequisites && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>REQUIREMENTS</span>
            </span>
            {formalScore && (
              <span
                className={`text-[10.5px] font-extrabold tabular-nums px-1.5 py-0.5 rounded border ${
                  scoreBreakdown?.prerequisitesPassed === false
                    ? 'bg-rose-50 dark:bg-rose-950/60 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                    : 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                }`}
                title={formalScore.reason}
              >
                Formal &amp; Compliance: {formalScore.score}% / {formalScore.maxScore}%
                {formalScore.autoAwarded ? ' (Auto)' : ''}
              </span>
            )}
          </div>

          {qualificationRequirements && qualificationRequirements.minimumNqfLevel > 0 && (
            <div className="pt-1 pb-1 text-[11px] text-slate-600 dark:text-slate-300 space-y-0.5 border-l-2 border-blue-500/60 pl-2">
              <div className="font-semibold text-slate-800 dark:text-slate-100 tabular-nums">
                Minimum NQF Level {qualificationRequirements.minimumNqfLevel}
                {qualificationRequirements.preferredNqfLevel
                  ? ` (Preferred NQF ${qualificationRequirements.preferredNqfLevel})`
                  : ''}
                {' · '}
                <span className="text-[10.5px] font-normal text-slate-500 dark:text-slate-400">
                  {qualificationRequirements.resolutionMethod === 'deterministic'
                    ? 'SAQA Indexed Match'
                    : 'Parsed NQF Level'}
                </span>
              </div>
              {qualificationRequirements.matchedQualifications.length > 0 && (
                <div className="text-[10.5px] text-slate-600 dark:text-slate-400 leading-snug">
                  {qualificationRequirements.matchedQualifications
                    .slice(0, detailed ? 4 : 2)
                    .map((q) => `${q.title} (SAQA ${q.saqaId}, NQF ${q.nqfLevel})`)
                    .join(' · ')}
                </div>
              )}
            </div>
          )}

          <div className="space-y-2">
            {/* Strict Order: 1. Qualifications, 2. Licenses, 3. Registrations, 4. Experience, 5. Other Requirements */}

            {/* Subsection 1: QUALIFICATIONS */}
            {(tiersToRender.length > 0 || extraIsolatedQuals.length > 0 || effectiveInferredQualification) && (
              <div className="space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
                  QUALIFICATIONS
                </p>
                <ul className="list-disc ml-4 space-y-1 text-[11px] text-slate-700 dark:text-slate-300">
                  {tiersToRender.flatMap((tier) => {
                    const tierStatus = tier.status || (tier.stated ? undefined : 'auto_met');
                    const bullets = tier.stated && tier.requirementText ? getTierDisplayBullets(tier) : [];
                    if (bullets.length === 0) {
                      return (
                        <li key={tier.key} className="leading-snug">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <span className="text-slate-500 dark:text-slate-400 italic">
                                Not stated — automatically met in Apply matching
                              </span>
                            </div>
                            {tierStatus && (
                              <span className="shrink-0 text-[10px] font-bold text-slate-500">
                                {tierStatus}
                              </span>
                            )}
                          </div>
                        </li>
                      );
                    }
                    return bullets.map((bullet, bIdx) => (
                      <li key={`${tier.key}-${bIdx}`} className="leading-snug">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <span className="text-slate-700 dark:text-slate-300">
                              {bullet}
                            </span>
                          </div>
                          {tierStatus && bIdx === 0 && (
                            <span className="shrink-0 text-[10px] font-bold text-slate-500">
                              {tierStatus}
                            </span>
                          )}
                        </div>
                      </li>
                    ));
                  })}
                  {extraIsolatedQuals.map((iq, idx) => (
                    <li key={`iso-${idx}`} className="leading-snug">
                      <span className="text-slate-700 dark:text-slate-300">{iq}</span>
                    </li>
                  ))}
                  {statedTiers.length === 0 && extraIsolatedQuals.length === 0 && effectiveInferredQualification && (
                    <li className="leading-snug">
                      <span className="font-semibold text-amber-900 dark:text-amber-200">
                        {effectiveInferredQualification.inferredText}
                      </span>
                    </li>
                  )}
                </ul>
                {statedTiers.length === 0 && extraIsolatedQuals.length === 0 && effectiveInferredQualification && (
                  <div className="flex items-start gap-1.5 pt-0.5">
                    <SpanaReactionAvatar state="thinking" size="xs" className="!w-4 !h-4 mt-0.5" />
                    <p className="text-[10px] italic text-slate-500 dark:text-slate-400 leading-snug">
                      {effectiveInferredQualification.finePrint.replace(/^spana\s+/i, '')}
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* Subsection 2: LICENSES */}
            {extractedLicenses.length > 0 && (
              <div className="space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
                  LICENSES
                </p>
                <ul className="list-disc ml-4 space-y-1 text-[11px] text-slate-700 dark:text-slate-300">
                  {extractedLicenses.map((lic, idx) => (
                    <li key={`lic-${idx}`} className="leading-snug">
                      <span className="text-slate-700 dark:text-slate-300">{lic}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Subsection 3: REGISTRATIONS */}
            {extractedRegistrations.length > 0 && (
              <div className="space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
                  REGISTRATIONS
                </p>
                <ul className="list-disc ml-4 space-y-1 text-[11px] text-slate-700 dark:text-slate-300">
                  {extractedRegistrations.map((reg, idx) => (
                    <li key={`reg-${idx}`} className="leading-snug">
                      <span className="text-slate-700 dark:text-slate-300">{reg}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Subsection 4: EXPERIENCE */}
            {experienceBullets.length > 0 && (
              <div className="space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
                  EXPERIENCE
                </p>
                <ul className="list-disc ml-4 space-y-1 text-[11px] text-slate-700 dark:text-slate-300">
                  {experienceBullets.map((exp, idx) => (
                    <li key={`exp-${idx}`} className="leading-snug">
                      <span className="text-slate-700 dark:text-slate-300">{exp}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Subsection 5: OTHER REQUIREMENTS */}
            {otherMandatoryItems.length > 0 && (
              <div className="space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
                  OTHER REQUIREMENTS
                </p>
                <ul className="list-disc ml-4 space-y-1 text-[11px] text-slate-700 dark:text-slate-300">
                  {otherMandatoryItems.map((item, idx) => (
                    <li key={`other-${idx}`} className="leading-snug">
                      <span className="text-slate-700 dark:text-slate-300">{item.label}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 2. Workplace Tools */}
      {showWorkplaceTools && (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="font-bold text-blue-700 dark:text-blue-400">
              Workplace Tools
            </span>
            {compScore && (
              <span
                className="text-[10.5px] font-bold tabular-nums text-slate-700 dark:text-slate-200"
                title={compScore.reason}
              >
                {compScore.score}% / {compScore.maxScore}%
              </span>
            )}
          </div>
          {workplaceToolsItems.length > 0 ? (
            <ul className="list-disc ml-4 space-y-0.5 text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
              {workplaceToolsItems.slice(0, detailed ? 8 : 5).map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>
          ) : (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 italic">
              Not explicitly stated (Automatic 30% in Apply matching)
            </p>
          )}
        </div>
      )}

      {/* 3. Aptitudes & Values Alignment */}
      {showAptitudes && (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="font-bold text-blue-700 dark:text-blue-400">
              Aptitudes &amp; Values Alignment
            </span>
            {cultureScore && (
              <span
                className="text-[10.5px] font-bold tabular-nums text-slate-700 dark:text-slate-200"
                title={cultureScore.reason}
              >
                {cultureScore.score}% / {cultureScore.maxScore}%
              </span>
            )}
          </div>
          {aptitudeItems.length > 0 ? (
            <ul className="list-disc ml-4 space-y-0.5 text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
              {aptitudeItems.slice(0, detailed ? 6 : 4).map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>
          ) : (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 italic">
              Not explicitly stated (Automatic 15% in Apply matching)
            </p>
          )}
        </div>
      )}

      {/* 4. Advantageous (Strictly below Aptitudes) */}
      {detailed && dedupedAdvantageous.length > 0 && (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="font-bold text-slate-900 dark:text-white">
              Advantageous
            </span>
          </div>
          <ul className="list-disc ml-4 space-y-0.5 text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
            {dedupedAdvantageous.map((adv, idx) => (
              <li key={`adv-${idx}`}>{adv}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};
