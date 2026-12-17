import React, { useState, useEffect } from 'react';
import {
  X,
  Loader2,
  LogIn,
  AlertCircle,
  BookmarkCheck,
  Download,
  Check,
} from 'lucide-react';
import type { AuthModalContext, AuthUser } from '../types/auth';
import { signInWithGoogle } from '../lib/firebase';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAuthSuccess: (user: AuthUser, token: string) => void;
  context?: AuthModalContext | null;
  defaultSaId?: string;
  defaultFullName?: string;
  defaultEmail?: string;
  onReturnToWelcome?: () => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  onAuthSuccess,
  context,
  defaultFullName = '',
  onReturnToWelcome,
}) => {
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setErrorMsg(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleGoogleSignIn = async () => {
    setErrorMsg(null);
    setIsSubmitting(true);

    try {
      const { firebaseUser, idToken } = await signInWithGoogle();
      const res = await fetch('/api/v1/auth/firebase', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idToken,
          fullName: firebaseUser.displayName || defaultFullName.trim() || undefined,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.user || !data?.token) {
        throw new Error(data?.error || 'Could not complete Google sign-in right now.');
      }

      onAuthSuccess(data.user as AuthUser, String(data.token));
      onClose();
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (msg.includes('popup-closed-by-user')) {
        setErrorMsg('Sign-in popup was closed. Click below whenever you are ready.');
      } else {
        setErrorMsg(msg || 'Could not sign in with Google right now.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-[90] flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-xs animate-fadeIn"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="spana-auth-title"
    >
      <div
        className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <LogIn className="w-4 h-4" />
            </div>
            <div>
              <h2
                id="spana-auth-title"
                className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white tracking-tight"
              >
                Open Your Spana Profile
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Save your CV across devices &amp; unlock the R19/year option
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto text-xs">
          {context?.reason && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200 text-[11px] leading-relaxed flex items-start gap-2">
              <BookmarkCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <span>{context.reason}</span>
            </div>
          )}

          {/* Profile Benefits (concise & clean) */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2">
            <p className="text-[11px] font-bold text-slate-800 dark:text-slate-200">
              Why open a free profile?
            </p>
            <ul className="space-y-1.5 text-[11px] text-slate-600 dark:text-slate-300">
              <li className="flex items-start gap-2">
                <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <span>Access your CV &amp; chosen template from any phone or computer</span>
              </li>
              <li className="flex items-start gap-2">
                <Download className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <span>Unlock the <strong>R19/year</strong> Candidate Profile for unlimited watermark-free PDF downloads</span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <span>Receive new matched job notifications directly in your email inbox</span>
              </li>
            </ul>
          </div>

          {errorMsg && (
            <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[11px] font-semibold flex items-start gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={isSubmitting}
            className="w-full px-2 sm:px-3 py-1.5 rounded-md bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-60 text-slate-900 dark:text-white border border-slate-300 dark:border-slate-600 font-bold text-[11px] flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Connecting with Google...</span>
              </>
            ) : (
              <>
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                  />
                </svg>
                <span>Continue with Google</span>
              </>
            )}
          </button>

          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            <span>R9 &amp; R15 downloads remain cookie-based (no login needed).</span>
            {onReturnToWelcome && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onReturnToWelcome();
                }}
                className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer shrink-0"
              >
                Welcome
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
