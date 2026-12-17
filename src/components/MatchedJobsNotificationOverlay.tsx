import React, { useEffect, useRef, useState } from 'react';
import {
  Mail,
  X,
  Briefcase,
  Calendar,
  MapPin,
  Banknote,
  CheckCircle2,
  Loader2,
  ExternalLink,
  Bell,
  XCircle,
} from 'lucide-react';
import type { JobVacancy } from '../types/vacancy';
import { formatSalaryBullets } from '../utils/salaryFilter';

function formatClosingDate(closingDate?: string): string {
  if (!closingDate) return 'Open';
  const parsed = new Date(`${closingDate.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return closingDate;
  return parsed.toLocaleDateString('en-ZA', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function isAbortError(err: any): boolean {
  return Boolean(
    err &&
      (err.name === 'AbortError' ||
        err.code === 'ABORT_ERR' ||
        /abort|cancelled/i.test(String(err.message || '')))
  );
}

interface MatchedJobsNotificationOverlayProps {
  userEmail?: string;
  missedOfflineMatches: JobVacancy[];
  lastOnlineAt: string | null;
  onDismissMissed: (jobs: JobVacancy[]) => void;
  onViewMissedInApply: (jobs: JobVacancy[]) => void;
  onEmailMissedMatches: (jobs: JobVacancy[], signal?: AbortSignal) => Promise<void>;
  autoSendMatches: JobVacancy[];
  onAutoSendNow: (jobs: JobVacancy[], signal?: AbortSignal) => Promise<void>;
  onCancelAutoSend: (jobs: JobVacancy[]) => void;
}

export const MatchedJobsNotificationOverlay: React.FC<MatchedJobsNotificationOverlayProps> = ({
  userEmail,
  missedOfflineMatches,
  lastOnlineAt,
  onDismissMissed,
  onViewMissedInApply,
  onEmailMissedMatches,
  autoSendMatches,
  onAutoSendNow,
  onCancelAutoSend,
}) => {
  const [secondsLeft, setSecondsLeft] = useState<number>(5);
  const [isSendingAuto, setIsSendingAuto] = useState<boolean>(false);
  const [autoSendDoneMsg, setAutoSendDoneMsg] = useState<string | null>(null);
  const [autoSendCancelledMsg, setAutoSendCancelledMsg] = useState<string | null>(null);
  const [autoSendError, setAutoSendError] = useState<string | null>(null);
  const [isSendingMissed, setIsSendingMissed] = useState<boolean>(false);
  const [missedEmailNotice, setMissedEmailNotice] = useState<string | null>(null);
  const [missedDoneToast, setMissedDoneToast] = useState<string | null>(null);
  const [missedCancelledNotice, setMissedCancelledNotice] = useState<string | null>(null);
  const [selectedMissedIds, setSelectedMissedIds] = useState<Set<string>>(
    () => new Set(missedOfflineMatches.map((j) => j.id))
  );
  const cancelledRef = useRef<boolean>(false);
  const triggeredAutoSendRef = useRef<boolean>(false);
  const autoAbortRef = useRef<AbortController | null>(null);
  const missedAbortRef = useRef<AbortController | null>(null);
  const autoCancelledTimerRef = useRef<number | null>(null);
  const missedCancelledTimerRef = useRef<number | null>(null);

  const missedIdsKey = missedOfflineMatches.map((j) => j.id).join(',');
  useEffect(() => {
    setSelectedMissedIds(new Set(missedOfflineMatches.map((j) => j.id)));
  }, [missedIdsKey]);

  useEffect(() => {
    return () => {
      autoAbortRef.current?.abort();
      missedAbortRef.current?.abort();
      if (autoCancelledTimerRef.current) window.clearTimeout(autoCancelledTimerRef.current);
      if (missedCancelledTimerRef.current) window.clearTimeout(missedCancelledTimerRef.current);
    };
  }, []);

  const selectedMissedJobs = missedOfflineMatches.filter((j) => selectedMissedIds.has(j.id));
  const allMissedSelected =
    missedOfflineMatches.length > 0 && selectedMissedJobs.length === missedOfflineMatches.length;

  const toggleMissedSelection = (jobId: string) => {
    setSelectedMissedIds((prev) => {
      const next = new Set(prev);
      if (next.has(jobId)) {
        next.delete(jobId);
      } else {
        next.add(jobId);
      }
      return next;
    });
  };

  const toggleSelectAllMissed = () => {
    if (allMissedSelected) {
      setSelectedMissedIds(new Set());
    } else {
      setSelectedMissedIds(new Set(missedOfflineMatches.map((j) => j.id)));
    }
  };

  const autoKey = autoSendMatches.map((m) => m.id).join(',');

  useEffect(() => {
    if (autoSendMatches.length === 0) {
      setSecondsLeft(5);
      setIsSendingAuto(false);
      setAutoSendError(null);
      cancelledRef.current = false;
      triggeredAutoSendRef.current = false;
      return;
    }

    setSecondsLeft(5);
    setAutoSendDoneMsg(null);
    setAutoSendCancelledMsg(null);
    setAutoSendError(null);
    cancelledRef.current = false;
    triggeredAutoSendRef.current = false;

    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => window.clearInterval(timer);
  }, [autoKey, autoSendMatches.length]);

  useEffect(() => {
    if (
      autoSendMatches.length === 0 ||
      secondsLeft > 0 ||
      cancelledRef.current ||
      triggeredAutoSendRef.current
    ) {
      return;
    }

    triggeredAutoSendRef.current = true;
    setIsSendingAuto(true);
    setAutoSendError(null);
    const controller = new AbortController();
    autoAbortRef.current = controller;

    onAutoSendNow(autoSendMatches, controller.signal)
      .then(() => {
        if (!cancelledRef.current && !controller.signal.aborted) {
          setAutoSendDoneMsg(
            `Sent ${autoSendMatches.length} matched job${autoSendMatches.length === 1 ? '' : 's'} to ${userEmail || 'your email'}`
          );
          window.setTimeout(() => {
            setAutoSendDoneMsg(null);
          }, 4000);
        }
      })
      .catch((err: any) => {
        if (cancelledRef.current || controller.signal.aborted || isAbortError(err)) {
          return;
        }
        setAutoSendError(err?.message || 'Could not send matched job email.');
      })
      .finally(() => {
        if (autoAbortRef.current === controller) {
          autoAbortRef.current = null;
        }
        setIsSendingAuto(false);
      });
  }, [secondsLeft, autoSendMatches, onAutoSendNow, userEmail]);

  const handleManualSendNow = async () => {
    cancelledRef.current = false;
    triggeredAutoSendRef.current = true;
    setAutoSendCancelledMsg(null);
    setIsSendingAuto(true);
    setAutoSendError(null);
    const controller = new AbortController();
    autoAbortRef.current = controller;
    try {
      await onAutoSendNow(autoSendMatches, controller.signal);
      if (!cancelledRef.current && !controller.signal.aborted) {
        setAutoSendDoneMsg(`Sent to ${userEmail || 'your email'}`);
        window.setTimeout(() => setAutoSendDoneMsg(null), 4000);
      }
    } catch (err: any) {
      if (!cancelledRef.current && !controller.signal.aborted && !isAbortError(err)) {
        setAutoSendError(err?.message || 'Could not send matched job email.');
      }
    } finally {
      if (autoAbortRef.current === controller) {
        autoAbortRef.current = null;
      }
      setIsSendingAuto(false);
    }
  };

  const handleCancelAuto = () => {
    const wasInFlight = isSendingAuto;
    cancelledRef.current = true;
    triggeredAutoSendRef.current = true;
    autoAbortRef.current?.abort();
    autoAbortRef.current = null;
    setIsSendingAuto(false);
    setAutoSendDoneMsg(null);
    setAutoSendError(null);
    const cancelText = wasInFlight
      ? 'Job match email sending was cancelled.'
      : 'Job match sending was cancelled.';
    setAutoSendCancelledMsg(cancelText);
    if (autoCancelledTimerRef.current) window.clearTimeout(autoCancelledTimerRef.current);
    autoCancelledTimerRef.current = window.setTimeout(() => {
      setAutoSendCancelledMsg(null);
    }, 5000);
    onCancelAutoSend(autoSendMatches);
  };

  const handleSendMissedByEmail = async () => {
    if (selectedMissedJobs.length === 0) {
      setMissedEmailNotice('Select at least one job to send to your email.');
      return;
    }
    setIsSendingMissed(true);
    setMissedEmailNotice(null);
    setMissedCancelledNotice(null);
    const controller = new AbortController();
    missedAbortRef.current = controller;
    try {
      const sentCount = selectedMissedJobs.length;
      await onEmailMissedMatches(selectedMissedJobs, controller.signal);
      if (!controller.signal.aborted) {
        const confirmation = `Sent ${sentCount} selected open match${sentCount === 1 ? '' : 'es'} to ${userEmail || 'your email'}.`;
        setMissedEmailNotice(confirmation);
        setMissedDoneToast(confirmation);
        window.setTimeout(() => setMissedDoneToast(null), 4500);
      }
    } catch (err: any) {
      if (controller.signal.aborted || isAbortError(err)) {
        setMissedCancelledNotice('Job match sending was cancelled.');
        setMissedEmailNotice('Job match sending was cancelled.');
      } else {
        setMissedEmailNotice(err?.message || 'Could not send email summary.');
      }
    } finally {
      if (missedAbortRef.current === controller) {
        missedAbortRef.current = null;
      }
      setIsSendingMissed(false);
    }
  };

  const handleCancelMissedSend = () => {
    missedAbortRef.current?.abort();
    missedAbortRef.current = null;
    setIsSendingMissed(false);
    setMissedCancelledNotice('Job match sending was cancelled.');
    setMissedEmailNotice('Job match sending was cancelled.');
    if (missedCancelledTimerRef.current) window.clearTimeout(missedCancelledTimerRef.current);
    missedCancelledTimerRef.current = window.setTimeout(() => {
      setMissedCancelledNotice(null);
    }, 5000);
  };

  return (
    <>
      {/* 1. Missed While Offline Modal (Shown on login with open matched jobs only) */}
      {missedOfflineMatches.length > 0 && (
        <div
          className="no-print fixed inset-0 z-[58] flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-xs animate-fadeIn"
          role="dialog"
          aria-modal="true"
          aria-labelledby="missed-offline-jobs-title"
        >
          <div
            className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[88vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <Bell className="w-4 h-4" />
                </div>
                <div>
                  <h2
                    id="missed-offline-jobs-title"
                    className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white tracking-tight"
                  >
                    {missedOfflineMatches.length} Matched Job{missedOfflineMatches.length === 1 ? '' : 's'} Missed While Offline
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {lastOnlineAt
                      ? `New open vacancies since ${new Date(lastOnlineAt).toLocaleDateString('en-ZA', { day: 'numeric', month: 'short' })} — still open to apply`
                      : 'Showing matched vacancies that have not closed yet'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  if (isSendingMissed) handleCancelMissedSend();
                  onDismissMissed(missedOfflineMatches);
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/40 flex items-center justify-between gap-2 text-xs">
              <label className="inline-flex items-center gap-2 font-bold text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={allMissedSelected}
                  onChange={toggleSelectAllMissed}
                  className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                />
                <span>{allMissedSelected ? 'Deselect all' : 'Select all'}</span>
              </label>
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                {selectedMissedJobs.length} of {missedOfflineMatches.length} selected for email
              </span>
            </div>

            <div className="p-4 overflow-y-auto space-y-2.5 text-xs">
              {missedOfflineMatches.map((job) => {
                const isSelected = selectedMissedIds.has(job.id);
                return (
                  <div
                    key={job.id}
                    onClick={() => toggleMissedSelection(job.id)}
                    className={`p-3 rounded-xl border transition-colors cursor-pointer space-y-1.5 ${
                      isSelected
                        ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50/50 dark:bg-emerald-950/25'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 opacity-80'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleMissedSelection(job.id)}
                          onClick={(e) => e.stopPropagation()}
                          aria-label={`Select ${job.title}`}
                          className="mt-0.5 w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer shrink-0"
                        />
                        <div className="min-w-0">
                          <h3 className="font-bold text-slate-900 dark:text-white text-xs sm:text-sm truncate">
                            {job.title}
                          </h3>
                          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                            {job.company}
                          </p>
                        </div>
                      </div>
                      <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 text-[10px] font-bold">
                        <Calendar className="w-3 h-3" />
                        <span>Closes {formatClosingDate(job.closingDate)}</span>
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pl-6 text-[11px] text-slate-500 dark:text-slate-400">
                      {(job.city || job.province) && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3 h-3" />
                          <span>{[job.city, job.province].filter(Boolean).join(', ')}</span>
                        </span>
                      )}
                      {job.showSalaryOnListing !== false && (job.verifiedSalaryDisplay || job.salaryRange) && (
                        <span className="inline-flex items-center gap-1">
                          <Banknote className="w-3 h-3 shrink-0" />
                          <span className="whitespace-pre-line">{formatSalaryBullets(job.verifiedSalaryDisplay || job.salaryRange)}</span>
                        </span>
                      )}
                      {job.matchBreakdown?.score ? (
                        <span className="font-bold text-emerald-700 dark:text-emerald-400">
                          {job.matchBreakdown.score}% match
                        </span>
                      ) : null}
                    </div>

                    {job.applicationUrl && (
                      <div className="pt-0.5 pl-6">
                        <a
                          href={job.applicationUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-700 dark:text-sky-400 hover:underline"
                        >
                          <span>Open Application Link</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    )}
                  </div>
                );
              })}

              {missedEmailNotice && (
                <div
                  className={`p-2.5 rounded-xl border text-[11px] font-semibold flex items-center gap-1.5 ${
                    missedCancelledNotice
                      ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200'
                      : 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                  }`}
                >
                  {missedCancelledNotice && <XCircle className="w-3.5 h-3.5 shrink-0" />}
                  <span>{missedEmailNotice}</span>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2">
              {isSendingMissed ? (
                <button
                  type="button"
                  onClick={handleCancelMissedSend}
                  className="px-2 sm:px-3 py-1.5 rounded-md border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 hover:bg-amber-100 dark:hover:bg-amber-950 text-amber-800 dark:text-amber-200 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                >
                  <XCircle className="w-3 h-3" />
                  <span>Cancel Sending</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleSendMissedByEmail}
                  disabled={selectedMissedJobs.length === 0}
                  className="px-2 sm:px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Mail className="w-3 h-3 text-emerald-600" />
                  <span>
                    {`Send Selected (${selectedMissedJobs.length}) by Email`}
                  </span>
                </button>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (isSendingMissed) handleCancelMissedSend();
                    onDismissMissed(missedOfflineMatches);
                  }}
                  className="px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Dismiss
                </button>
                <button
                  type="button"
                  onClick={() => onViewMissedInApply(missedOfflineMatches)}
                  className="flex-1 sm:flex-none px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center justify-center gap-1 shadow-sm cursor-pointer"
                >
                  <Briefcase className="w-3 h-3" />
                  <span>View in Apply</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {missedDoneToast && missedOfflineMatches.length === 0 && (
        <div
          className="no-print fixed bottom-5 left-5 z-[62] bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border-2 border-emerald-500/80 px-4 py-3 flex items-center gap-2.5 text-xs font-bold text-emerald-700 dark:text-emerald-300 animate-fadeIn"
          role="status"
          aria-live="polite"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{missedDoneToast}</span>
        </div>
      )}

      {/* 2. 5-Second Auto-Send Popup when new matched jobs arrive in active browser session */}
      {(autoSendMatches.length > 0 || autoSendDoneMsg || autoSendCancelledMsg) && (
        <div
          className={`no-print fixed bottom-5 right-5 z-[62] w-[calc(100vw-2.5rem)] max-w-sm bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border-2 overflow-hidden animate-fadeIn ${
            autoSendCancelledMsg && autoSendMatches.length === 0
              ? 'border-amber-500/80'
              : 'border-emerald-500/80'
          }`}
          role="status"
          aria-live="polite"
        >
          {autoSendCancelledMsg && autoSendMatches.length === 0 ? (
            <div className="p-4 flex items-center justify-between gap-2.5 text-xs font-bold text-amber-700 dark:text-amber-300">
              <div className="flex items-center gap-2">
                <XCircle className="w-4 h-4 shrink-0" />
                <span>{autoSendCancelledMsg}</span>
              </div>
              <button
                type="button"
                onClick={() => setAutoSendCancelledMsg(null)}
                className="p-1 rounded-lg text-amber-600/80 hover:text-amber-800 dark:text-amber-300/80 dark:hover:text-amber-200 cursor-pointer"
                aria-label="Dismiss cancelled notice"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : autoSendDoneMsg && autoSendMatches.length === 0 ? (
            <div className="p-4 flex items-center gap-2.5 text-xs font-bold text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{autoSendDoneMsg}</span>
            </div>
          ) : (
            <>
              {/* 5-second countdown bar */}
              {!isSendingAuto && (
                <div className="h-1 w-full bg-slate-100 dark:bg-slate-800">
                  <div
                    className="h-full bg-emerald-600 transition-all duration-1000 ease-linear"
                    style={{ width: `${Math.max(0, (secondsLeft / 5) * 100)}%` }}
                  />
                </div>
              )}

              <div className="p-4 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                      <Mail className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="font-extrabold text-slate-900 dark:text-white leading-tight">
                        {autoSendMatches.length} New Matched Job{autoSendMatches.length === 1 ? '' : 's'}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {isSendingAuto
                          ? 'Sending to your email...'
                          : `Sending to ${userEmail || 'your email'} in ${secondsLeft}s`}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleCancelAuto}
                    className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                    aria-label="Cancel notification"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <ul className="space-y-1 text-[11px] text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/60 rounded-xl p-2.5 border border-slate-200 dark:border-slate-700">
                  {autoSendMatches.slice(0, 3).map((job) => (
                    <li key={job.id} className="flex items-center justify-between gap-2 truncate">
                      <span className="font-semibold truncate">{job.title}</span>
                      <span className="text-[10px] text-emerald-700 dark:text-emerald-400 shrink-0">
                        {formatClosingDate(job.closingDate)}
                      </span>
                    </li>
                  ))}
                  {autoSendMatches.length > 3 && (
                    <li className="text-[10px] text-slate-500">
                      +{autoSendMatches.length - 3} more open match{autoSendMatches.length - 3 === 1 ? '' : 'es'}
                    </li>
                  )}
                </ul>

                {autoSendError && (
                  <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                    {autoSendError}
                  </p>
                )}

                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={handleCancelAuto}
                    className="flex-1 px-2 sm:px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-bold cursor-pointer"
                  >
                    {isSendingAuto ? 'Cancel Send' : `Cancel (${secondsLeft}s)`}
                  </button>
                  <button
                    type="button"
                    onClick={handleManualSendNow}
                    disabled={isSendingAuto}
                    className="flex-1 px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                  >
                    {isSendingAuto ? (
                      <>
                        <Loader2 className="w-3 h-3 animate-spin" />
                        <span>Sending...</span>
                      </>
                    ) : (
                      <span>Send Now</span>
                    )}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
};
