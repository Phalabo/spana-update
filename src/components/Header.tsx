import { FileText, Briefcase, Building2, Settings, UserPlus } from 'lucide-react';
import { TargetJob } from '../types/resume';
import type { AuthUser } from '../types/auth';

export type AppModeType = 'build' | 'explore' | 'apply';

interface HeaderProps {
  activeTab: 'editor' | 'target' | 'templates';
  setActiveTab: (tab: 'editor' | 'target' | 'templates') => void;
  onOpenExportModal: () => void;
  onOpenTargetModal?: () => void;
  onOpenStepForm?: () => void;
  onResetDraft?: () => void;
  targetJob: TargetJob;
  atsScore: number;
  lastSavedText: string;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  showPreview?: boolean;
  onTogglePreview?: () => void;
  appMode?: AppModeType;
  onAppModeChange?: (mode: AppModeType) => void;
  onReturnToWelcome?: () => void;
  authUser?: AuthUser | null;
  onOpenAuthModal?: () => void;
  onOpenSettings?: () => void;
  onOpenAdmin?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  appMode = 'build',
  onAppModeChange,
  onReturnToWelcome,
  authUser = null,
  onOpenAuthModal,
  onOpenSettings,
}) => {
  const isLoggedIn = Boolean(authUser);
  const displayName = authUser?.fullName?.split(' ')[0] || authUser?.email?.split('@')[0] || 'Profile';

  return (
    <header className="no-print shrink-0 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 sticky top-0 z-40 transition-colors">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-1.5 flex items-center justify-between gap-2 sm:gap-3">
        {/* Zone 1: Brand Logo & Wordmark */}
        <button
          type="button"
          onClick={onReturnToWelcome}
          className="flex items-center gap-2 shrink-0 text-left cursor-pointer group"
          title="Return to Welcome page"
        >
          <img
            src="/logo.png"
            alt="spana by Phalabo"
            className="w-[34px] h-[34px] rounded-md object-contain bg-white border border-slate-200/90 dark:border-slate-700 p-0.5 shadow-2xs shrink-0 group-hover:border-emerald-500 transition-colors"
          />
          <div className="flex flex-col leading-none">
            <span className="text-lg sm:text-xl font-black tracking-tight text-slate-900 dark:text-white leading-none whitespace-nowrap">
              spana
            </span>
            <span className="text-[10px] font-bold tracking-tight text-slate-500 dark:text-slate-400 leading-tight whitespace-nowrap">
              by Phalabo
            </span>
          </div>
        </button>

        {/* Sign In (logged out) / Gears Settings Button (exclusive to logged-in users) */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => (isLoggedIn ? onOpenSettings?.() : onOpenAuthModal?.())}
            className={`h-[28px] min-w-[28px] px-2 sm:px-3 py-1.5 rounded-md border transition-colors cursor-pointer shrink-0 flex items-center justify-center gap-1 text-[11px] font-bold shadow-2xs ${
              isLoggedIn
                ? 'bg-slate-100 dark:bg-slate-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/60 text-slate-700 dark:text-slate-200 hover:text-emerald-700 dark:hover:text-emerald-300 border-slate-200 dark:border-slate-700 hover:border-emerald-300 dark:hover:border-emerald-800'
                : 'bg-slate-100 dark:bg-slate-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 text-slate-700 dark:text-slate-200 hover:text-emerald-700 dark:hover:text-emerald-300 border-slate-200 dark:border-slate-700'
            }`}
            title={
              isLoggedIn
                ? `App & Profile Settings (${authUser?.fullName || authUser?.email || displayName})`
                : 'Open a free profile to save your CV & unlock R19/year unlimited downloads'
            }
            aria-label={isLoggedIn ? 'App & Profile Settings' : 'Sign in'}
          >
            {isLoggedIn ? (
              <Settings className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <>
                <UserPlus className="w-3 h-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span className="hidden sm:inline">Sign In</span>
              </>
            )}
          </button>
        </div>

        {/* Zone 2: Navigation Tabs — Build | Explore | Apply (-25% button size) */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 overflow-x-auto no-scrollbar">
          <div className="flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 shadow-2xs">
            <button
              type="button"
              onClick={() => onAppModeChange?.('build')}
              className={`px-2 sm:px-3 py-1.5 text-[11px] font-bold rounded-md transition-all flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                appMode === 'build'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <FileText className={`w-3 h-3 ${appMode === 'build' ? 'text-white' : 'text-slate-500 dark:text-slate-400'}`} />
              <span>Build</span>
            </button>

            <button
              type="button"
              onClick={() => onAppModeChange?.('explore')}
              className={`px-2 sm:px-3 py-1.5 text-[11px] font-bold rounded-md transition-all flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                appMode === 'explore'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Building2 className={`w-3 h-3 ${appMode === 'explore' ? 'text-white' : 'text-slate-500 dark:text-slate-400'}`} />
              <span>Explore</span>
            </button>

            <button
              type="button"
              onClick={() => onAppModeChange?.('apply')}
              className={`px-2 sm:px-3 py-1.5 text-[11px] font-bold rounded-md transition-all flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                appMode === 'apply'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Briefcase className={`w-3 h-3 ${appMode === 'apply' ? 'text-white' : 'text-slate-500 dark:text-slate-400'}`} />
              <span>Apply</span>
            </button>
          </div>
        </div>
      </div>
    </header>
  );
};
