export function getClosingDateUrgencyColor(closingDate?: string): {
  bg: string;
  text: string;
  border: string;
  iconColor: string;
} {
  if (!closingDate) {
    return {
      bg: 'bg-emerald-50/90 dark:bg-emerald-950/50',
      text: 'text-emerald-700 dark:text-emerald-300',
      border: 'border-emerald-200/80 dark:border-emerald-900/80',
      iconColor: 'text-emerald-600 dark:text-emerald-400',
    };
  }
  const parsed = new Date(`${String(closingDate).slice(0, 10)}T23:59:59`);
  if (Number.isNaN(parsed.getTime())) {
    return {
      bg: 'bg-slate-50/90 dark:bg-slate-800/50',
      text: 'text-slate-700 dark:text-slate-300',
      border: 'border-slate-200/80 dark:border-slate-700/80',
      iconColor: 'text-slate-500 dark:text-slate-400',
    };
  }

  const diffMs = parsed.getTime() - Date.now();
  const diffDays = diffMs / (1000 * 3600 * 24);

  if (diffDays <= 3) {
    // Very close -> Red
    return {
      bg: 'bg-rose-50/95 dark:bg-rose-950/60',
      text: 'text-rose-700 dark:text-rose-300',
      border: 'border-rose-300/90 dark:border-rose-800/80',
      iconColor: 'text-rose-600 dark:text-rose-400',
    };
  }
  if (diffDays <= 7) {
    // Close -> Orange
    return {
      bg: 'bg-amber-50/95 dark:bg-amber-950/60',
      text: 'text-amber-700 dark:text-amber-300',
      border: 'border-amber-300/90 dark:border-amber-800/80',
      iconColor: 'text-amber-600 dark:text-amber-400',
    };
  }
  // Far -> Green
  return {
    bg: 'bg-emerald-50/90 dark:bg-emerald-950/50',
    text: 'text-emerald-700 dark:text-emerald-300',
    border: 'border-emerald-200/80 dark:border-emerald-900/80',
    iconColor: 'text-emerald-600 dark:text-emerald-400',
  };
}
