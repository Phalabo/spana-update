import React, { useEffect, useState } from 'react';
import {
  X,
  Settings,
  Sun,
  Moon,
  LogOut,
  User,
  Cloud,
  CheckCircle2,
  Mail,
  ShieldCheck,
  FileEdit,
  Loader2,
  Megaphone,
  Receipt,
  CalendarClock,
} from 'lucide-react';
import type { AuthUser, JobMatchFrequency } from '../types/auth';
import type { LegalModalSection } from './LegalTermsModal';
import { parseApiResponseJson, safeTryParseJson } from '../utils/safeFetchJson';
import { auth as firebaseAuth } from '../lib/firebase';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  authUser: AuthUser | null;
  authToken?: string | null;
  isDarkMode: boolean;
  onToggleDarkMode: (dark: boolean) => void;
  isAccountSynced: boolean;
  lastSavedText: string;
  onSyncNow: () => Promise<void> | void;
  onEditCvProfile: () => void;
  onOpenLegal: (section?: LegalModalSection) => void;
  onLogout: () => Promise<void> | void;
  onUserUpdated?: (user: AuthUser) => void;
  onOpenAdmin?: () => void;
}

function describeFrequency(freq: JobMatchFrequency): string {
  if (freq === 'daily') return 'daily at 08:00 AM SAST';
  if (freq === 'realtime') return 'immediately as new matches arrive';
  if (freq === 'weekly') return 'once every 7 days';
  return 'every 2 days';
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  authUser,
  authToken,
  isDarkMode,
  onToggleDarkMode,
  isAccountSynced,
  lastSavedText,
  onSyncNow,
  onEditCvProfile,
  onOpenLegal,
  onLogout,
  onUserUpdated,
  onOpenAdmin,
}) => {
  const [isSyncing, setIsSyncing] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [prefsNotice, setPrefsNotice] = useState<{ text: string; isError?: boolean } | null>(null);
  const [localFrequency, setLocalFrequency] = useState<JobMatchFrequency>(
    authUser?.jobMatchFrequency || 'every_2_days'
  );
  const [localJobOptOut, setLocalJobOptOut] = useState<boolean>(Boolean(authUser?.jobMatchOptOut));
  const [localAdOptOut, setLocalAdOptOut] = useState<boolean>(Boolean(authUser?.adOptOut));
  const [billingLoading, setBillingLoading] = useState(false);
  const [billingHistory, setBillingHistory] = useState<{
    transactions: Array<{
      transactionId: string;
      planLabel: string;
      amountZAR: number;
      paystackReference: string;
      status: string;
      paidAt: string;
      expiresAt: string | null;
      daysRemaining: number | null;
      renewalStatus: string | null;
    }>;
    plans: Array<{
      id: string;
      planTitle: string;
      priceZar: number;
      renewable: boolean;
      status: string;
      paidAt: string | null;
      expiresAt: string;
      daysRemaining: number;
      renewalStatus: string;
      remindersSent: string[];
    }>;
  } | null>(null);

  useEffect(() => {
    setLocalFrequency(authUser?.jobMatchFrequency || 'every_2_days');
    setLocalJobOptOut(Boolean(authUser?.jobMatchOptOut));
    setLocalAdOptOut(Boolean(authUser?.adOptOut));
  }, [authUser?.uid, authUser?.jobMatchFrequency, authUser?.jobMatchOptOut, authUser?.adOptOut]);

  const buildAuthHeaders = async (includeJson = false, forceFreshFirebase = false): Promise<Record<string, string>> => {
    const headers: Record<string, string> = {};
    if (includeJson) headers['Content-Type'] = 'application/json';
    let token: string | null = forceFreshFirebase ? null : authToken || null;
    if (!token && firebaseAuth.currentUser) {
      try {
        token = await firebaseAuth.currentUser.getIdToken(forceFreshFirebase);
      } catch {
        token = null;
      }
    }
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  };

  useEffect(() => {
    if (!isOpen || !authUser) return;
    setBillingLoading(true);
    setPrefsNotice(null);
    void (async () => {
      try {
        let headers = await buildAuthHeaders(false, false);
        let r = await fetch('/api/payments/history', { credentials: 'include', headers });
        if (r.status === 401 && firebaseAuth.currentUser) {
          headers = await buildAuthHeaders(false, true);
          r = await fetch('/api/payments/history', { credentials: 'include', headers });
        }
        const data = r.ok ? await safeTryParseJson<any>(r) : null;
        if (data && (Array.isArray(data.transactions) || Array.isArray(data.plans))) {
          setBillingHistory({
            transactions: Array.isArray(data.transactions) ? data.transactions : [],
            plans: Array.isArray(data.plans) ? data.plans : [],
          });
        }
      } catch {
        // ignore transient errors
      } finally {
        setBillingLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, authUser?.uid, authToken]);

  if (!isOpen || !authUser) return null;

  const jobMatchFrequency: JobMatchFrequency = localFrequency;
  const jobMatchOptOut = localJobOptOut;
  const adOptOut = localAdOptOut;

  const handleSavePreferences = async (patch: {
    jobMatchFrequency?: JobMatchFrequency;
    jobMatchOptOut?: boolean;
    adOptOut?: boolean;
  }) => {
    const prevFreq = localFrequency;
    const prevJobOptOut = localJobOptOut;
    const prevAdOptOut = localAdOptOut;

    if (patch.jobMatchFrequency !== undefined) setLocalFrequency(patch.jobMatchFrequency);
    if (patch.jobMatchOptOut !== undefined) setLocalJobOptOut(patch.jobMatchOptOut);
    if (patch.adOptOut !== undefined) setLocalAdOptOut(patch.adOptOut);

    setSavingPrefs(true);
    setPrefsNotice(null);
    try {
      let headers = await buildAuthHeaders(true, false);
      let res = await fetch('/api/v1/profile/preferences', {
        method: 'PUT',
        headers,
        credentials: 'include',
        body: JSON.stringify(patch),
      });
      if (res.status === 401 && firebaseAuth.currentUser) {
        headers = await buildAuthHeaders(true, true);
        res = await fetch('/api/v1/profile/preferences', {
          method: 'PUT',
          headers,
          credentials: 'include',
          body: JSON.stringify(patch),
        });
      }
      const data = await parseApiResponseJson<any>(res, 'Could not update preferences');
      if (data?.user) {
        onUserUpdated?.(data.user);
        setPrefsNotice({ text: 'Preferences updated.' });
      } else {
        setLocalFrequency(prevFreq);
        setLocalJobOptOut(prevJobOptOut);
        setLocalAdOptOut(prevAdOptOut);
        setPrefsNotice({ text: 'Could not update preferences.', isError: true });
      }
    } catch (err: any) {
      setLocalFrequency(prevFreq);
      setLocalJobOptOut(prevJobOptOut);
      setLocalAdOptOut(prevAdOptOut);
      setPrefsNotice({ text: err?.message || 'Could not update preferences.', isError: true });
    } finally {
      setSavingPrefs(false);
    }
  };

  const displayName = authUser.fullName?.trim() || authUser.email?.split('@')[0] || 'Candidate Profile';
  const initials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('') || 'SP';

  const hasVerifiedAnnual =
    Boolean(authUser.verifiedProfileActive) ||
    (authUser.subscriptionTier === 'verified_annual' && authUser.subscriptionStatus === 'active');

  const handleSyncClick = async () => {
    setIsSyncing(true);
    try {
      await onSyncNow();
    } finally {
      setIsSyncing(false);
    }
  };

  const handleLogoutClick = async () => {
    setIsLoggingOut(true);
    try {
      await onLogout();
      onClose();
    } finally {
      setIsLoggingOut(false);
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-xs animate-fadeIn"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="spana-settings-title"
    >
      <div
        className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0">
              <Settings className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div>
              <h2
                id="spana-settings-title"
                className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white tracking-tight"
              >
                App &amp; Profile Settings
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Manage your account, appearance &amp; preferences
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer transition-colors"
            aria-label="Close settings"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-5 overflow-y-auto text-xs">
          {/* Profile Settings Section */}
          <section className="space-y-2.5">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <User className="w-3.5 h-3.5" />
              <span>Profile Settings</span>
            </h3>

            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700/80 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white font-black text-xs flex items-center justify-center shrink-0">
                    {initials}
                  </div>
                  <div className="min-w-0">
                    <p className="font-extrabold text-slate-900 dark:text-white text-xs sm:text-sm truncate">
                      {displayName}
                    </p>
                    {authUser.email && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {authUser.email}
                      </p>
                    )}
                    <p className="text-[10.5px] font-semibold mt-0.5 flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                      <ShieldCheck className="w-3 h-3 shrink-0" />
                      <span>
                        {hasVerifiedAnnual ? 'R19/yr Verified Profile Active' : 'Standard Spana Profile'}
                      </span>
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onEditCvProfile();
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-[11px] font-bold flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
                >
                  <FileEdit className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                  <span>Edit CV</span>
                </button>
              </div>

              <div className="pt-2.5 border-t border-slate-200/80 dark:border-slate-700/70 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 min-w-0">
                  <Cloud className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="truncate">
                    {isAccountSynced ? 'Synced to cloud account' : lastSavedText}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={handleSyncClick}
                  disabled={isSyncing}
                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-[11px] font-bold flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
                >
                  {isSyncing ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-3 h-3" />
                  )}
                  <span>{isSyncing ? 'Syncing...' : 'Sync Now'}</span>
                </button>
              </div>
            </div>
          </section>

          {/* App Settings Section */}
          <section className="space-y-2.5">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Settings className="w-3.5 h-3.5" />
              <span>App Settings</span>
            </h3>

            <div className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-800/70 divide-y divide-slate-200/80 dark:divide-slate-700/70">
              {/* Dark Mode Toggle */}
              <div className="p-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-bold text-slate-900 dark:text-white text-xs">
                    Appearance
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {isDarkMode ? 'Dark mode enabled' : 'Light mode enabled'}
                  </p>
                </div>

                <div
                  role="group"
                  aria-label="Theme selection"
                  className="flex items-center p-0.5 rounded-lg bg-slate-200/80 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shrink-0"
                >
                  <button
                    type="button"
                    onClick={() => onToggleDarkMode(false)}
                    aria-pressed={!isDarkMode}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                      !isDarkMode
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Sun className="w-3.5 h-3.5 text-amber-500" />
                    <span>Light</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleDarkMode(true)}
                    aria-pressed={isDarkMode}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                      isDarkMode
                        ? 'bg-slate-800 text-white shadow-2xs border border-slate-700'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Moon className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Dark</span>
                  </button>
                </div>
              </div>

              {/* Matched Job Email Alerts & Unsubscribe */}
              <div className="p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900 dark:text-white text-xs flex items-center gap-1.5">
                      <Mail className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span>Job Match Email Alerts</span>
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {jobMatchOptOut
                        ? 'Unsubscribed — background job match emails are turned off for your account.'
                        : `Active — background job matches are refreshed and sent ${describeFrequency(jobMatchFrequency)} to ${authUser.email || 'your account email'}.`}
                    </p>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={!jobMatchOptOut}
                    disabled={savingPrefs}
                    onClick={() => void handleSavePreferences({ jobMatchOptOut: !jobMatchOptOut })}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold shrink-0 cursor-pointer transition-colors ${
                      jobMatchOptOut
                        ? 'border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                        : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    }`}
                  >
                    {jobMatchOptOut ? 'Turned Off · Turn On' : 'Subscribed · Unsubscribe'}
                  </button>
                </div>

                <select
                  aria-label="Matched job email frequency"
                  disabled={savingPrefs || jobMatchOptOut}
                  value={jobMatchFrequency}
                  onChange={(e) =>
                    void handleSavePreferences({ jobMatchFrequency: e.target.value as JobMatchFrequency })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-50 text-slate-900 dark:text-white text-xs font-semibold cursor-pointer"
                >
                  <option value="every_2_days">Every 2 days — Background match digest (Default)</option>
                  <option value="daily">Daily — Once per calendar day at 08:00 AM SAST</option>
                  <option value="realtime">As they are matched (Immediate)</option>
                  <option value="weekly">Weekly — Once every 7 days</option>
                </select>
              </div>

              {/* Advertisement Opt-Out Toggle */}
              <div className="p-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-bold text-slate-900 dark:text-white text-xs flex items-center gap-1.5">
                    <Megaphone className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>Advertisement &amp; Partner Email Preferences</span>
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    All accounts are opted in by default to relevant partner offers and ad strips. Toggle to opt out.
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={!adOptOut}
                  disabled={savingPrefs}
                  onClick={() => void handleSavePreferences({ adOptOut: !adOptOut })}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-bold shrink-0 cursor-pointer transition-colors ${
                    adOptOut
                      ? 'border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                      : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                  }`}
                >
                  {adOptOut ? 'Opted Out · Opt In' : 'Opted In · Opt Out'}
                </button>
              </div>
            </div>
            {prefsNotice && (
              <p
                className={`text-[11px] font-semibold px-1 ${
                  prefsNotice.isError
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {prefsNotice.text}
              </p>
            )}
          </section>

          {/* Admin Options Section (visible to appointed Admins & Master Admin) */}
          {(authUser.role === 'admin' || authUser.isMasterAdmin) && onOpenAdmin && (
            <section className="space-y-2.5">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Admin Options</span>
              </h3>

              <div className="p-3.5 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-bold text-slate-900 dark:text-white text-xs">
                    {authUser.isMasterAdmin ? 'Master Admin Dashboard' : 'Platform Admin Dashboard'}
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">
                    Manage platform admins, ad strips, payments, and renewals at /admin.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAdmin();
                  }}
                  className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold shrink-0 cursor-pointer transition-colors"
                >
                  Admin Options
                </button>
              </div>
            </section>
          )}

          {/* Payments & Renewal Trace Section */}
          <section className="space-y-2.5">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <CalendarClock className="w-3.5 h-3.5" />
              <span>Payments &amp; Plan Renewals</span>
            </h3>

            <div className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-800/70 p-3.5 space-y-3">
              {billingLoading ? (
                <div className="flex items-center gap-2 text-[11px] text-slate-500">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Loading payment &amp; renewal trace...</span>
                </div>
              ) : (
                <>
                  {billingHistory && billingHistory.plans.length > 0 ? (
                    <div className="space-y-2">
                      {billingHistory.plans.map((pl) => (
                        <div
                          key={pl.id}
                          className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="font-bold text-slate-900 dark:text-white text-[11.5px] truncate">
                              {pl.planTitle}
                            </p>
                            <span
                              className={`text-[10px] font-extrabold uppercase shrink-0 ${
                                pl.daysRemaining <= 0
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : pl.daysRemaining <= 30
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                              }`}
                            >
                              {pl.daysRemaining <= 0
                                ? 'Expired'
                                : `${pl.daysRemaining}d left`}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10.5px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {pl.paidAt && (
                              <span>Paid: {new Date(pl.paidAt).toLocaleDateString('en-ZA')}</span>
                            )}
                            <span>
                              {pl.renewable ? 'Renewal due:' : 'Expires:'}{' '}
                              {new Date(pl.expiresAt).toLocaleDateString('en-ZA')}
                            </span>
                          </div>
                          {pl.remindersSent.length > 0 && (
                            <p className="text-[10px] text-slate-500 dark:text-slate-400">
                              Renewal reminders sent: {pl.remindersSent.length}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      No active annual subscriptions or ad placements on this account yet.
                    </p>
                  )}

                  {billingHistory && billingHistory.transactions.length > 0 && (
                    <div className="pt-2 border-t border-slate-200/80 dark:border-slate-700/70 space-y-1.5">
                      <p className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1">
                        <Receipt className="w-3 h-3" />
                        <span>Recent Payments</span>
                      </p>
                      <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                        {billingHistory.transactions.slice(0, 6).map((tx) => (
                          <div
                            key={tx.transactionId}
                            className="flex items-center justify-between gap-2 text-[11px] text-slate-700 dark:text-slate-300"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold truncate">{tx.planLabel}</p>
                              <p className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                                {new Date(tx.paidAt).toLocaleDateString('en-ZA')} · {tx.paystackReference}
                              </p>
                            </div>
                            <div className="text-right shrink-0 font-mono tabular-nums">
                              <p className="font-bold text-slate-900 dark:text-white">R{tx.amountZAR}</p>
                              <p className="text-[9.5px] uppercase text-emerald-700 dark:text-emerald-400">
                                {tx.status}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </section>
        </div>

        {/* Footer with Legal & Log Out */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/95 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenLegal('privacy');
            }}
            className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white underline cursor-pointer"
          >
            Terms &amp; POPIA
          </button>

          <button
            type="button"
            onClick={handleLogoutClick}
            disabled={isLoggingOut}
            className="px-2 sm:px-3 py-1.5 rounded-md bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-[11px] font-bold flex items-center gap-1 shadow-xs cursor-pointer transition-colors"
          >
            {isLoggingOut ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <LogOut className="w-3 h-3" />
            )}
            <span>{isLoggingOut ? 'Logging Out...' : 'Log Out'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
