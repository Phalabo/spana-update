import React, { useEffect, useState, useCallback, useRef } from 'react';
import { Keyboard, ArrowRight } from 'lucide-react';

interface ActiveMirrorState {
  value: string;
  label: string;
  placeholder: string;
  isTyping: boolean;
  hideTemplateLabel?: boolean;
}

interface NextFieldTarget {
  element: HTMLElement;
  label: string;
}

const IGNORED_INPUT_TYPES = new Set([
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'file',
  'range',
  'color',
  'hidden',
  'image',
  'password',
]);

function isSupportedTextEntryElement(el: EventTarget | null): el is HTMLInputElement | HTMLTextAreaElement | HTMLElement {
  if (!el || !(el instanceof HTMLElement)) return false;
  if (el.tagName === 'TEXTAREA') {
    const ta = el as HTMLTextAreaElement;
    return !ta.readOnly && !ta.disabled;
  }
  if (el.tagName === 'INPUT') {
    const inp = el as HTMLInputElement;
    const t = (inp.type || 'text').toLowerCase();
    return !IGNORED_INPUT_TYPES.has(t) && !inp.readOnly && !inp.disabled;
  }
  if (el.isContentEditable) {
    return true;
  }
  return false;
}

function isElementVisible(el: HTMLElement): boolean {
  if (el.classList.contains('sr-only')) return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function getFieldLabel(el: HTMLElement): string {
  const ariaLabel = el.getAttribute('aria-label');
  if (ariaLabel && ariaLabel.trim()) return ariaLabel.trim();

  if (el.id) {
    try {
      const explicitLabel = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (explicitLabel?.textContent?.trim()) {
        return explicitLabel.textContent.replace(/\*/g, '').trim();
      }
    } catch {
      // ignore selector escape errors
    }
  }

  // Look inside closest wrapper for a preceding <label>
  let parent = el.parentElement;
  for (let depth = 0; depth < 3 && parent; depth += 1) {
    const labelEl = parent.querySelector('label');
    if (labelEl?.textContent?.trim()) {
      return labelEl.textContent.replace(/\*/g, '').trim();
    }
    parent = parent.parentElement;
  }

  const placeholder = el.getAttribute('placeholder');
  if (placeholder && placeholder.trim()) {
    return placeholder.replace(/^e\.g\.\s*/i, '').slice(0, 32);
  }

  return 'Next Field';
}

function findNextEditableField(currentEl: HTMLElement): NextFieldTarget | null {
  const scope: ParentNode =
    currentEl.closest('form, [role="dialog"], section[aria-label], main') || document.body;

  const candidates = Array.from(scope.querySelectorAll('input, textarea')).filter(
    (node): node is HTMLElement => isSupportedTextEntryElement(node) && isElementVisible(node as HTMLElement)
  );

  const idx = candidates.indexOf(currentEl);
  if (idx === -1 || idx + 1 >= candidates.length) {
    return null;
  }

  const nextEl = candidates[idx + 1];
  return {
    element: nextEl,
    label: getFieldLabel(nextEl),
  };
}

function readElementText(el: HTMLElement): string {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    return el.value || '';
  }
  if (el.isContentEditable) {
    return el.innerText || el.textContent || '';
  }
  return '';
}

interface TypingMirrorBubbleProps {
  activeTemplateLabel?: string;
}

export const TypingMirrorBubble: React.FC<TypingMirrorBubbleProps> = ({ activeTemplateLabel }) => {
  const [mirror, setMirror] = useState<ActiveMirrorState | null>(null);
  const [nextField, setNextField] = useState<NextFieldTarget | null>(null);
  const [topOffset, setTopOffset] = useState<number>(6);
  const [bottomOffset, setBottomOffset] = useState<number>(12);
  const activeElementRef = useRef<HTMLElement | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);

  const syncFromElement = useCallback((el: HTMLElement, markTyping: boolean) => {
    const rawVal = readElementText(el);
    const label = getFieldLabel(el);
    const placeholder =
      el.getAttribute('data-mirror-placeholder') ||
      el.getAttribute('placeholder') ||
      'Start typing...';
    const isSearchField =
      el.getAttribute('type') === 'search' ||
      el.getAttribute('data-mirror-mode') === 'search' ||
      label.trim().toLowerCase() === 'search';

    setMirror({
      value: rawVal,
      label,
      placeholder,
      isTyping: markTyping,
      hideTemplateLabel: isSearchField,
    });
    setNextField(findNextEditableField(el));

    if (markTyping) {
      if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = window.setTimeout(() => {
        setMirror((prev) => (prev ? { ...prev, isTyping: false } : null));
      }, 900);
    }
  }, []);

  useEffect(() => {
    const updateViewportOffsets = () => {
      const vv = window.visualViewport;
      const offsetTop = vv ? Math.max(0, vv.offsetTop) : 0;
      const keyboardBottomInset = vv
        ? Math.max(0, window.innerHeight - (vv.height + vv.offsetTop))
        : 0;
      setTopOffset(Math.round(offsetTop + 6));
      setBottomOffset(Math.round(keyboardBottomInset + 10));
    };

    const handleFocusIn = (e: FocusEvent) => {
      if (!isSupportedTextEntryElement(e.target)) {
        activeElementRef.current = null;
        setMirror(null);
        setNextField(null);
        return;
      }
      activeElementRef.current = e.target;
      updateViewportOffsets();
      syncFromElement(e.target, false);
    };

    const handleInput = (e: Event) => {
      const target = e.target;
      if (!isSupportedTextEntryElement(target)) return;
      activeElementRef.current = target;
      updateViewportOffsets();
      syncFromElement(target, true);
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        activeElementRef.current = null;
        setMirror(null);
        setNextField(null);
        return;
      }
      const el = activeElementRef.current;
      if (el && document.activeElement === el) {
        updateViewportOffsets();
        syncFromElement(el, true);
      }
    };

    const handleFocusOut = () => {
      window.setTimeout(() => {
        const currentActive = document.activeElement;
        if (!isSupportedTextEntryElement(currentActive)) {
          activeElementRef.current = null;
          setMirror(null);
          setNextField(null);
        }
      }, 60);
    };

    document.addEventListener('focusin', handleFocusIn, true);
    document.addEventListener('input', handleInput, true);
    document.addEventListener('keyup', handleKeyUp, true);
    document.addEventListener('focusout', handleFocusOut, true);

    const vv = window.visualViewport;
    if (vv) {
      vv.addEventListener('resize', updateViewportOffsets);
      vv.addEventListener('scroll', updateViewportOffsets);
    }

    return () => {
      document.removeEventListener('focusin', handleFocusIn, true);
      document.removeEventListener('input', handleInput, true);
      document.removeEventListener('keyup', handleKeyUp, true);
      document.removeEventListener('focusout', handleFocusOut, true);
      if (vv) {
        vv.removeEventListener('resize', updateViewportOffsets);
        vv.removeEventListener('scroll', updateViewportOffsets);
      }
      if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
    };
  }, [syncFromElement]);

  if (!mirror) return null;

  const displayText =
    mirror.value.length > 600 ? `…${mirror.value.slice(-599)}` : mirror.value;

  const handleJumpToNextField = () => {
    if (!nextField?.element) return;
    const targetEl = nextField.element;
    targetEl.focus({ preventScroll: false });
    targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  return (
    <>
      {/* Top-Center Live Typing Preview Popup (scrollable, selectable, pointer controllable) */}
      <div
        aria-live="polite"
        style={{ top: `${topOffset}px` }}
        className="no-print fixed left-1/2 -translate-x-1/2 z-[100] pointer-events-auto w-auto max-w-[min(92vw,440px)] min-w-[240px] animate-fadeIn"
      >
        <div className="relative overflow-hidden rounded-2xl bg-slate-900/95 dark:bg-slate-950/95 backdrop-blur-md text-white border border-slate-700/90 shadow-lg px-3.5 py-2">
          {/* Field Label & Active Template Indicator */}
          <div className="flex items-center justify-between gap-2 mb-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <Keyboard className="w-3 h-3 text-slate-300 shrink-0" />
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-200 truncate">
                {mirror.label}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {activeTemplateLabel && !mirror.hideTemplateLabel && (
                <span className="text-[9.5px] font-semibold text-slate-300 bg-slate-800 px-1.5 py-0.5 rounded border border-slate-700">
                  {activeTemplateLabel}
                </span>
              )}
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 transition-transform ${
                  mirror.isTyping ? 'bg-blue-400 scale-125' : 'bg-slate-500'
                }`}
              />
            </div>
          </div>

          {/* Scrollable & Selectable Preview Body */}
          <div
            onClick={() => activeElementRef.current?.focus()}
            className="rounded-xl bg-slate-800/80 border border-slate-700/80 px-2.5 py-1.5 max-h-36 overflow-y-auto cursor-text select-text"
          >
            <div className="text-xs sm:text-sm font-medium text-white whitespace-pre-wrap break-words leading-snug select-text">
              {displayText ? (
                <>
                  <span>{displayText}</span>
                  <span
                    aria-hidden="true"
                    className="inline-block align-text-bottom w-[2px] h-3.5 bg-slate-300 ml-0.5 animate-pulse rounded-full"
                  />
                </>
              ) : (
                <span className="text-slate-400 italic font-normal text-xs">
                  {mirror.placeholder}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Floating Next Field Jump Pill */}
      {nextField && (
        <div
          style={{ bottom: `${bottomOffset}px` }}
          className="no-print fixed left-1/2 -translate-x-1/2 z-[100] max-w-[92vw] animate-fadeIn"
        >
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleJumpToNextField}
            className="h-8 px-3 rounded-full bg-slate-900/95 dark:bg-slate-950/95 text-white border border-slate-700 shadow-lg flex items-center gap-1.5 text-[11px] font-bold hover:bg-slate-800 active:scale-95 transition-all cursor-pointer"
          >
            <span className="text-slate-300 uppercase tracking-wider text-[10px] shrink-0">Next</span>
            <span className="max-w-[190px] truncate text-white">{nextField.label}</span>
            <span className="w-4 h-4 rounded-full bg-slate-700 text-white flex items-center justify-center shrink-0">
              <ArrowRight className="w-2.5 h-2.5" />
            </span>
          </button>
        </div>
      )}
    </>
  );
};
