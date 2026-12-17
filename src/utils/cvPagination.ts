export const A4_PAGE_WIDTH_PX = 794;
export const A4_PAGE_HEIGHT_PX = 1123;
export const CONTINUATION_HEADER_HEIGHT_PX = 96;
export const CONTINUED_BAND_HEIGHT_PX = 28;
export const PAGE_BOTTOM_MARGIN_PX = 32;
export const PAGE_TOP_CONTENT_GAP_PX = 10;

export interface ContinuedSectionBadge {
  title: string;
  leftPx: number;
  widthPx: number;
  isDarkColumn: boolean;
  accentColor?: string;
}

export interface CvPageSlice {
  pageIndex: number;
  startY: number;
  endY: number;
  contentHeight: number;
  showContinuationHeader: boolean;
  headerHeight: number;
  continuedBandHeight: number;
  topOffsetPx: number;
  continuedSections: ContinuedSectionBadge[];
}

function isDarkBackgroundCss(bg: string): boolean {
  const m = bg.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?/i);
  if (!m) return false;
  const a = m[4] !== undefined ? parseFloat(m[4]) : 1;
  if (a < 0.25) return false;
  const r = parseInt(m[1], 10);
  const g = parseInt(m[2], 10);
  const b = parseInt(m[3], 10);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum < 0.45;
}

function resolveSectionBackground(el: HTMLElement): { isDark: boolean; color?: string } {
  let curr: HTMLElement | null = el;
  while (curr) {
    const style = window.getComputedStyle(curr);
    const bg = style.backgroundColor;
    if (bg && bg !== 'transparent' && !bg.startsWith('rgba(0, 0, 0, 0)')) {
      return { isDark: isDarkBackgroundCss(bg), color: bg };
    }
    curr = curr.parentElement;
  }
  return { isDark: false };
}

/**
 * Measures rendered CV DOM inside `contentRoot` (width 794px) and produces
 * non-overlapping A4 vertical page slices, ensuring:
 * 1. No text line (`p`, `li`, `h1`-`h3`, `.group`, `[data-cv-block]`) is sliced horizontally.
 * 2. Pages >= 2 reserve top space for the Name/Surname + Job Title continuation header.
 * 3. Any `[data-cv-section]` crossing a page break reports a `(Continued)` badge positioned
 *    cleanly over its column (left sidebar, right column, or full width).
 */
export function computeCvPageSlices(
  contentRoot: HTMLElement | null,
  maxPages = 20
): CvPageSlice[] {
  if (!contentRoot) {
    return [
      {
        pageIndex: 0,
        startY: 0,
        endY: A4_PAGE_HEIGHT_PX,
        contentHeight: A4_PAGE_HEIGHT_PX,
        showContinuationHeader: false,
        headerHeight: 0,
        continuedBandHeight: 0,
        topOffsetPx: 0,
        continuedSections: [],
      },
    ];
  }

  const rootRect = contentRoot.getBoundingClientRect();
  const rootTop = rootRect.top;
  const rootLeft = rootRect.left;
  const totalHeight = Math.max(A4_PAGE_HEIGHT_PX, contentRoot.scrollHeight);

  // Measure atomic leaf lines/headings/cards that should never be cut horizontally
  const lineEls = Array.from(
    contentRoot.querySelectorAll<HTMLElement>('h1, h2, h3, p, li, [data-cv-block]')
  );
  const leafBoxes = lineEls
    .map((el) => {
      const r = el.getBoundingClientRect();
      if (r.height <= 0 || r.height > 280) return null;
      const top = r.top - rootTop;
      const bottom = r.bottom - rootTop;
      const isHeading = el.tagName === 'H1' || el.tagName === 'H2' || el.tagName === 'H3';
      return { top, bottom, height: r.height, isHeading };
    })
    .filter((b): b is { top: number; bottom: number; height: number; isHeading: boolean } => b !== null);

  // Measure major titled CV sections for "(Continued)" tracking
  const sectionEls = Array.from(contentRoot.querySelectorAll<HTMLElement>('[data-cv-section]'));
  const sectionBoxes = sectionEls
    .map((el) => {
      const title = (el.getAttribute('data-cv-section') || '').trim();
      if (!title) return null;
      const r = el.getBoundingClientRect();
      if (r.height <= 12 || r.width <= 12) return null;
      const { isDark } = resolveSectionBackground(el);
      return {
        title,
        top: r.top - rootTop,
        bottom: r.bottom - rootTop,
        leftPx: Math.max(0, Math.round(r.left - rootLeft)),
        widthPx: Math.min(A4_PAGE_WIDTH_PX, Math.round(r.width)),
        isDarkColumn: isDark,
      };
    })
    .filter(
      (
        b
      ): b is {
        title: string;
        top: number;
        bottom: number;
        leftPx: number;
        widthPx: number;
        isDarkColumn: boolean;
      } => b !== null
    );

  // If content fits comfortably inside a single A4 page, return single slice immediately
  const deepestBottom = leafBoxes.reduce((max, b) => Math.max(max, b.bottom), 0);
  if (totalHeight <= A4_PAGE_HEIGHT_PX + 12 && deepestBottom <= A4_PAGE_HEIGHT_PX - 6) {
    return [
      {
        pageIndex: 0,
        startY: 0,
        endY: A4_PAGE_HEIGHT_PX,
        contentHeight: A4_PAGE_HEIGHT_PX,
        showContinuationHeader: false,
        headerHeight: 0,
        continuedBandHeight: 0,
        topOffsetPx: 0,
        continuedSections: [],
      },
    ];
  }

  const slices: CvPageSlice[] = [];
  let cursorY = 0;

  for (let pageIndex = 0; pageIndex < maxPages; pageIndex++) {
    const showContinuationHeader = pageIndex > 0;
    const headerHeight = showContinuationHeader ? CONTINUATION_HEADER_HEIGHT_PX : 0;

    // Identify sections that genuinely started on an earlier page and still continue below `cursorY`
    const continuedSections: ContinuedSectionBadge[] = showContinuationHeader
      ? sectionBoxes
          .filter((sec) => sec.top < cursorY - 14 && sec.bottom > cursorY + 14)
          .map((sec) => ({
            title: sec.title,
            leftPx: sec.leftPx,
            widthPx: sec.widthPx,
            isDarkColumn: sec.isDarkColumn,
          }))
      : [];

    // Deduplicate badges that occupy the same horizontal band (keep the lowest / active one)
    const dedupedContinued: ContinuedSectionBadge[] = [];
    for (const badge of continuedSections) {
      const existingIdx = dedupedContinued.findIndex(
        (b) => Math.abs(b.leftPx - badge.leftPx) < 40 && Math.abs(b.widthPx - badge.widthPx) < 60
      );
      if (existingIdx >= 0) {
        dedupedContinued[existingIdx] = badge;
      } else {
        dedupedContinued.push(badge);
      }
    }

    const continuedBandHeight = dedupedContinued.length > 0 ? CONTINUED_BAND_HEIGHT_PX : 0;
    const topOffsetPx =
      headerHeight + continuedBandHeight + (showContinuationHeader ? PAGE_TOP_CONTENT_GAP_PX : 0);
    const availableBodyHeight = A4_PAGE_HEIGHT_PX - topOffsetPx - PAGE_BOTTOM_MARGIN_PX;

    const remainingHeight = Math.max(deepestBottom, totalHeight) - cursorY;
    if (remainingHeight <= availableBodyHeight + 16) {
      const endY = Math.min(totalHeight, cursorY + availableBodyHeight);
      slices.push({
        pageIndex,
        startY: cursorY,
        endY: Math.max(cursorY + 1, endY),
        contentHeight: Math.max(1, endY - cursorY),
        showContinuationHeader,
        headerHeight,
        continuedBandHeight,
        topOffsetPx,
        continuedSections: dedupedContinued,
      });
      break;
    }

    const idealCutY = cursorY + availableBodyHeight;
    let safeCutY = idealCutY;

    // Pull cut line cleanly above any leaf box or orphan heading straddling `idealCutY`
    for (const box of leafBoxes) {
      if (box.top <= cursorY + 20) continue;
      if (box.top < safeCutY && box.bottom > safeCutY) {
        safeCutY = Math.min(safeCutY, box.top - 3);
      } else if (box.isHeading && box.top >= safeCutY - 36 && box.top < safeCutY) {
        safeCutY = Math.min(safeCutY, box.top - 4);
      }
    }

    // Also ensure sections starting near the bottom aren't stranded with only their heading
    for (const sec of sectionBoxes) {
      if (sec.top > cursorY + 40 && sec.top > safeCutY - 44 && sec.top < safeCutY) {
        safeCutY = Math.min(safeCutY, sec.top - 4);
      }
    }

    // Guarantee forward progress even on oversized unbreakable elements
    if (safeCutY - cursorY < Math.max(240, availableBodyHeight * 0.45)) {
      safeCutY = idealCutY;
    }

    slices.push({
      pageIndex,
      startY: cursorY,
      endY: safeCutY,
      contentHeight: Math.max(1, safeCutY - cursorY),
      showContinuationHeader,
      headerHeight,
      continuedBandHeight,
      topOffsetPx,
      continuedSections: dedupedContinued,
    });

    cursorY = safeCutY;
    if (cursorY >= Math.max(deepestBottom, totalHeight) - 8) {
      break;
    }
  }

  return slices.length > 0
    ? slices
    : [
        {
          pageIndex: 0,
          startY: 0,
          endY: A4_PAGE_HEIGHT_PX,
          contentHeight: A4_PAGE_HEIGHT_PX,
          showContinuationHeader: false,
          headerHeight: 0,
          continuedBandHeight: 0,
          topOffsetPx: 0,
          continuedSections: [],
        },
      ];
}
