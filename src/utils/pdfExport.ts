import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import html2canvas from 'html2canvas-pro';
import { domToCanvas } from 'modern-screenshot';
import { ResumeAttachment } from '../types/resume';
import { dataUrlToUint8Array, MAX_TOTAL_PDF_PAGES } from './attachmentStorage';
import {
  A4_PAGE_WIDTH_PX,
  A4_PAGE_HEIGHT_PX,
  PAGE_TOP_CONTENT_GAP_PX,
  computeCvPageSlices,
} from './cvPagination';

export const A4_WIDTH_PX = A4_PAGE_WIDTH_PX;
export const A4_HEIGHT_PX = A4_PAGE_HEIGHT_PX;
const A4_PT_WIDTH = 595.28;
const A4_PT_HEIGHT = 841.89;

export interface ExportResumePdfOptions {
  sourceElement: HTMLElement;
  candidateName?: string;
  candidateTitle?: string;
  includeWatermark?: boolean;
  attachments?: ResumeAttachment[];
  attachmentsUnlocked?: boolean;
  maxPages?: number | null;
  autoDownload?: boolean;
  onProgress?: (currentPage: number, totalPages: number) => void;
}

export interface ExportResumePdfResult {
  blobUrl: string;
  filename: string;
  pageCount: number;
  cvPageCount: number;
  attachmentPageCount: number;
}

function isCanvasMostlyBlank(canvas: HTMLCanvasElement): boolean {
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx || canvas.width === 0 || canvas.height === 0) return true;
    const cols = 8;
    const rows = 10;
    const stepX = Math.max(1, Math.floor(canvas.width / (cols + 1)));
    const stepY = Math.max(1, Math.floor(canvas.height / (rows + 1)));
    for (let y = stepY; y < canvas.height - stepY; y += stepY) {
      for (let x = stepX; x < canvas.width - stepX; x += stepX) {
        const pixel = ctx.getImageData(x, y, 1, 1).data;
        const isNotPureWhite = pixel[3] > 10 && (pixel[0] < 248 || pixel[1] < 248 || pixel[2] < 248);
        if (isNotPureWhite) return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

async function waitForImagesAndFonts(root: HTMLElement): Promise<void> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await Promise.race([
        document.fonts.ready,
        new Promise((resolve) => setTimeout(resolve, 2500)),
      ]);
    } catch {
      // ignore font readiness failures
    }
  }

  const imgs = Array.from(root.querySelectorAll('img'));
  await Promise.all(
    imgs.map((img) => {
      if (img.complete && img.naturalWidth > 0) return Promise.resolve();
      return new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 2000);
        img.addEventListener(
          'load',
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true }
        );
        img.addEventListener(
          'error',
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true }
        );
      });
    })
  );
}

async function capturePageFrame(pageFrame: HTMLElement): Promise<HTMLCanvasElement> {
  // Read invisible border bounds declared on the resume page node so only the resume area is captured
  const rect = pageFrame.getBoundingClientRect();
  const boundWidth = Math.round(rect.width) || A4_WIDTH_PX;
  const boundHeight = Math.round(rect.height) || A4_HEIGHT_PX;

  try {
    const canvas = await Promise.race([
      domToCanvas(pageFrame, {
        width: boundWidth,
        height: boundHeight,
        scale: 2,
        backgroundColor: '#ffffff',
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('domToCanvas timeout')), 6000)
      ),
    ]);
    if (canvas && canvas.width > 0 && !isCanvasMostlyBlank(canvas)) {
      return canvas;
    }
  } catch {
    // Fall back to html2canvas-pro below
  }

  return html2canvas(pageFrame, {
    width: boundWidth,
    height: boundHeight,
    windowWidth: boundWidth,
    windowHeight: boundHeight,
    scale: 2,
    backgroundColor: '#ffffff',
    useCORS: true,
    allowTaint: true,
    logging: false,
  });
}

function canvasToPngUint8Array(canvas: HTMLCanvasElement): Uint8Array {
  const dataUrl = canvas.toDataURL('image/png');
  return dataUrlToUint8Array(dataUrl);
}

async function normalizeImageToPngOrJpg(
  dataUrl: string,
  mimeType: string
): Promise<{ bytes: Uint8Array; kind: 'png' | 'jpg' }> {
  const lower = (mimeType || '').toLowerCase();
  if (lower.includes('jpeg') || lower.includes('jpg')) {
    return { bytes: dataUrlToUint8Array(dataUrl), kind: 'jpg' };
  }
  if (lower.includes('png')) {
    return { bytes: dataUrlToUint8Array(dataUrl), kind: 'png' };
  }

  // Convert WEBP or other image formats to PNG using an offscreen canvas
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not decode image attachment'));
    image.src = dataUrl;
  });

  const c = document.createElement('canvas');
  c.width = img.naturalWidth || 1200;
  c.height = img.naturalHeight || 1600;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0);
  }
  return { bytes: dataUrlToUint8Array(c.toDataURL('image/png')), kind: 'png' };
}

export async function exportResumeToPdf({
  sourceElement,
  candidateName,
  candidateTitle,
  includeWatermark = true,
  attachments = [],
  attachmentsUnlocked = false,
  maxPages,
  autoDownload = true,
  onProgress,
}: ExportResumePdfOptions): Promise<ExportResumePdfResult> {
  const pageCap = maxPages === null ? Number.POSITIVE_INFINITY : (maxPages ?? MAX_TOTAL_PDF_PAGES);
  // Force light mode in isolated staging container so dark theme never bleeds into PDF
  const stagingRoot = document.createElement('div');
  stagingRoot.className = 'light';
  stagingRoot.setAttribute('aria-hidden', 'true');
  stagingRoot.style.position = 'fixed';
  stagingRoot.style.left = '-20000px';
  stagingRoot.style.top = '0';
  stagingRoot.style.width = `${A4_WIDTH_PX}px`;
  stagingRoot.style.background = '#ffffff';
  stagingRoot.style.color = '#111827';
  stagingRoot.style.colorScheme = 'light';
  stagingRoot.style.opacity = '1';
  stagingRoot.style.zIndex = '-1';
  stagingRoot.style.pointerEvents = 'none';

  const clonedSource = sourceElement.cloneNode(true) as HTMLElement;
  const resolvedName = (candidateName || clonedSource.getAttribute('data-cv-name') || '').trim();
  const resolvedTitle = (candidateTitle || clonedSource.getAttribute('data-cv-title') || '').trim();
  clonedSource.removeAttribute('id');
  clonedSource.className = 'w-[794px] bg-white text-slate-900';
  clonedSource.style.position = 'relative';
  clonedSource.style.left = '0';
  clonedSource.style.top = '0';
  clonedSource.style.width = `${A4_WIDTH_PX}px`;
  clonedSource.style.opacity = '1';
  clonedSource.style.transform = 'none';
  clonedSource.style.colorScheme = 'light';

  // Remove editor-only interactive controls and contentEditable attributes
  clonedSource.querySelectorAll('.no-print').forEach((node) => node.remove());
  clonedSource.querySelectorAll('[contenteditable]').forEach((node) => {
    node.removeAttribute('contenteditable');
  });

  stagingRoot.appendChild(clonedSource);
  document.body.appendChild(stagingRoot);

  try {
    await waitForImagesAndFonts(clonedSource);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

    const maxSliceCount = Number.isFinite(pageCap) ? Math.max(1, pageCap) : 20;
    const pageSlices = computeCvPageSlices(clonedSource, maxSliceCount);
    const cvPageCount = pageSlices.length;

    const templateRoot = clonedSource.firstElementChild as HTMLElement | null;
    const totalPagedHeight = Math.max(
      A4_HEIGHT_PX,
      pageSlices[pageSlices.length - 1]?.endY || A4_HEIGHT_PX
    );
    clonedSource.style.minHeight = `${totalPagedHeight}px`;
    if (templateRoot) {
      templateRoot.style.minHeight = `${totalPagedHeight}px`;
    }

    const resolvedTemplate = (clonedSource.getAttribute('data-cv-template') || '').trim();
    const backdropSource = document.getElementById('spana-pdf-page-backdrop');
    const headerSource = document.getElementById('spana-pdf-continuation-header');
    const footerSource = document.getElementById('spana-pdf-footer-overlay');

    const pdfDoc = await PDFDocument.create();

    for (let pageIdx = 0; pageIdx < cvPageCount; pageIdx++) {
      const slice = pageSlices[pageIdx];
      onProgress?.(pageIdx + 1, cvPageCount);

      const pageFrame = document.createElement('div');
      pageFrame.setAttribute('data-cv-page-bounds', String(pageIdx + 1));
      pageFrame.setAttribute('data-cv-start-x', '0');
      pageFrame.setAttribute('data-cv-end-x', String(A4_WIDTH_PX));
      pageFrame.setAttribute('data-cv-start-y', String(slice.startY));
      pageFrame.setAttribute('data-cv-end-y', String(slice.endY));
      pageFrame.style.boxSizing = 'border-box';
      pageFrame.style.border = '1px solid transparent';
      pageFrame.style.position = 'relative';
      pageFrame.style.width = `${A4_WIDTH_PX}px`;
      pageFrame.style.height = `${A4_HEIGHT_PX}px`;
      pageFrame.style.overflow = 'hidden';
      pageFrame.style.background = '#ffffff';
      pageFrame.style.color = '#111827';
      pageFrame.style.display = 'flex';
      pageFrame.style.flexDirection = 'column';

      // Seamless full-height column backdrop layer matching the active CV template
      if (backdropSource?.firstElementChild) {
        const clonedBackdrop = backdropSource.firstElementChild.cloneNode(true) as HTMLElement;
        pageFrame.appendChild(clonedBackdrop);
      }

      if (slice.showContinuationHeader) {
        if (headerSource?.firstElementChild) {
          const clonedHeader = headerSource.firstElementChild.cloneNode(true) as HTMLElement;
          pageFrame.appendChild(clonedHeader);
        } else {
          const headerBar = document.createElement('div');
          headerBar.style.width = '100%';
          headerBar.style.height = `${slice.headerHeight}px`;
          headerBar.style.flexShrink = '0';
          headerBar.style.padding = '0 32px';
          headerBar.style.background = '#0f172a';
          headerBar.style.color = '#ffffff';
          headerBar.style.borderBottom = '1px solid #334155';
          headerBar.style.display = 'flex';
          headerBar.style.alignItems = 'center';
          headerBar.style.justifyContent = 'space-between';
          headerBar.style.gap = '16px';
          headerBar.style.boxSizing = 'border-box';
          headerBar.style.position = 'relative';
          headerBar.style.zIndex = '10';

          const leftMeta = document.createElement('div');
          leftMeta.style.display = 'flex';
          leftMeta.style.alignItems = 'center';
          leftMeta.style.gap = '10px';
          leftMeta.style.minWidth = '0';
          leftMeta.style.overflow = 'hidden';
          leftMeta.style.whiteSpace = 'nowrap';

          if (resolvedTitle) {
            const titleSpan = document.createElement('span');
            titleSpan.textContent = resolvedTitle.toUpperCase();
            titleSpan.style.fontSize = '10.5px';
            titleSpan.style.fontWeight = '600';
            titleSpan.style.letterSpacing = '0.14em';
            titleSpan.style.color = '#cbd5e1';
            leftMeta.appendChild(titleSpan);
          }
          if (resolvedTitle && resolvedName) {
            const sepSpan = document.createElement('span');
            sepSpan.textContent = '·';
            sepSpan.style.color = '#64748b';
            sepSpan.style.fontSize = '12px';
            leftMeta.appendChild(sepSpan);
          }
          if (resolvedName) {
            const nameSpan = document.createElement('span');
            nameSpan.textContent = resolvedName.toUpperCase();
            nameSpan.style.fontSize = '12px';
            nameSpan.style.fontWeight = '900';
            nameSpan.style.letterSpacing = '0.06em';
            nameSpan.style.color = '#ffffff';
            leftMeta.appendChild(nameSpan);
          }

          const rightLabel = document.createElement('span');
          rightLabel.textContent = 'CURRICULUM VITAE';
          rightLabel.style.fontSize = '9.5px';
          rightLabel.style.fontWeight = '600';
          rightLabel.style.letterSpacing = '0.16em';
          rightLabel.style.color = '#94a3b8';
          rightLabel.style.flexShrink = '0';

          headerBar.appendChild(leftMeta);
          headerBar.appendChild(rightLabel);
          pageFrame.appendChild(headerBar);
        }

        if (slice.continuedSections.length > 0) {
          const continuedBand = document.createElement('div');
          continuedBand.style.position = 'relative';
          continuedBand.style.zIndex = '10';
          continuedBand.style.width = `${A4_WIDTH_PX}px`;
          continuedBand.style.height = `${slice.continuedBandHeight}px`;
          continuedBand.style.flexShrink = '0';
          continuedBand.style.background = 'transparent';

          for (const sec of slice.continuedSections) {
            const badgeEl = document.createElement('div');
            badgeEl.style.position = 'absolute';
            badgeEl.style.top = '0';
            badgeEl.style.bottom = '0';
            badgeEl.style.left = `${sec.leftPx}px`;
            badgeEl.style.width = `${sec.widthPx}px`;
            badgeEl.style.display = 'flex';
            badgeEl.style.alignItems = 'flex-end';
            badgeEl.style.padding = '0 8px 4px 8px';
            badgeEl.style.fontSize = '11px';
            badgeEl.style.fontWeight = '800';
            badgeEl.style.letterSpacing = '0.06em';
            badgeEl.style.boxSizing = 'border-box';
            badgeEl.style.overflow = 'hidden';
            badgeEl.style.whiteSpace = 'nowrap';
            badgeEl.style.background = 'transparent';
            badgeEl.style.color = sec.isDarkColumn
              ? 'rgba(255,255,255,0.95)'
              : resolvedTemplate === 'framed-banner'
              ? '#3898d4'
              : resolvedTemplate === 'navy-ribbon'
              ? '#1b2131'
              : resolvedTemplate === 'nordic-framed'
              ? '#3a3e37'
              : '#0f172a';

            if (resolvedTemplate === 'navy-ribbon' && !sec.isDarkColumn) {
              const bar = document.createElement('span');
              bar.style.width = '8px';
              bar.style.height = '14px';
              bar.style.background = '#f2c21a';
              bar.style.marginRight = '8px';
              bar.style.flexShrink = '0';
              bar.style.display = 'inline-block';
              badgeEl.appendChild(bar);
            }

            const textSpan = document.createElement('span');
            textSpan.textContent = `${sec.title.toUpperCase()} (CONTINUED)`;
            badgeEl.appendChild(textSpan);
            continuedBand.appendChild(badgeEl);
          }
          pageFrame.appendChild(continuedBand);
        }
      }

      const sliceViewport = document.createElement('div');
      sliceViewport.style.position = 'relative';
      sliceViewport.style.zIndex = '10';
      sliceViewport.style.width = '100%';
      sliceViewport.style.height = `${slice.contentHeight}px`;
      sliceViewport.style.marginTop = slice.showContinuationHeader ? `${PAGE_TOP_CONTENT_GAP_PX}px` : '0';
      sliceViewport.style.overflow = 'hidden';
      sliceViewport.style.flexShrink = '0';

      const sliceInner = clonedSource.cloneNode(true) as HTMLElement;
      sliceInner.style.position = 'relative';
      sliceInner.style.left = '0';
      sliceInner.style.top = slice.startY > 0 ? `${-slice.startY}px` : '0';
      sliceInner.style.width = `${A4_WIDTH_PX}px`;
      sliceInner.style.minHeight = `${totalPagedHeight}px`;
      sliceViewport.appendChild(sliceInner);
      pageFrame.appendChild(sliceViewport);

      if (footerSource?.firstElementChild) {
        const clonedFooter = footerSource.firstElementChild.cloneNode(true) as HTMLElement;
        pageFrame.appendChild(clonedFooter);
      }

      stagingRoot.innerHTML = '';
      stagingRoot.appendChild(pageFrame);

      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

      const canvas = await capturePageFrame(pageFrame);
      const pngBytes = canvasToPngUint8Array(canvas);
      const pngImage = await pdfDoc.embedPng(pngBytes);

      const page = pdfDoc.addPage([A4_PT_WIDTH, A4_PT_HEIGHT]);
      page.drawImage(pngImage, {
        x: 0,
        y: 0,
        width: A4_PT_WIDTH,
        height: A4_PT_HEIGHT,
      });
    }

    // Merge attached SA ID & Certificates when unlocked (unlimited on R19, capped otherwise)
    let attachmentPageCount = 0;
    if (attachmentsUnlocked && attachments.length > 0 && pdfDoc.getPageCount() < pageCap) {
      const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
      const regularFont = await pdfDoc.embedFont(StandardFonts.Helvetica);

      for (const att of attachments) {
        if (pdfDoc.getPageCount() >= pageCap) break;

        const isPdf = att.mimeType === 'application/pdf' || att.fileName.toLowerCase().endsWith('.pdf');
        if (isPdf) {
          try {
            const attachedBytes = dataUrlToUint8Array(att.dataUrl);
            const srcPdf = await PDFDocument.load(attachedBytes, { ignoreEncryption: true });
            const indices = Number.isFinite(pageCap)
              ? srcPdf.getPageIndices().slice(0, Math.max(0, pageCap - pdfDoc.getPageCount()))
              : srcPdf.getPageIndices();
            if (indices.length > 0) {
              const copiedPages = await pdfDoc.copyPages(srcPdf, indices);
              for (const copied of copiedPages) {
                pdfDoc.addPage(copied);
                attachmentPageCount += 1;
              }
            }
          } catch {
            // Skip unreadable PDF attachments safely
          }
        } else {
          try {
            const { bytes, kind } = await normalizeImageToPngOrJpg(att.dataUrl, att.mimeType);
            const embeddedImg = kind === 'jpg' ? await pdfDoc.embedJpg(bytes) : await pdfDoc.embedPng(bytes);
            const page = pdfDoc.addPage([A4_PT_WIDTH, A4_PT_HEIGHT]);

            const margin = 36;
            const headerSpace = 28;
            const maxW = A4_PT_WIDTH - margin * 2;
            const maxH = A4_PT_HEIGHT - margin * 2 - headerSpace;

            const scale = Math.min(maxW / embeddedImg.width, maxH / embeddedImg.height);
            const drawW = embeddedImg.width * scale;
            const drawH = embeddedImg.height * scale;
            const drawX = (A4_PT_WIDTH - drawW) / 2;
            const drawY = margin + (maxH - drawH) / 2;

            const badge = att.category === 'id' ? 'SA ID COPY' : 'CERTIFICATE / RECORD';
            page.drawText(`${badge}: ${(att.title || att.fileName).slice(0, 64)}`, {
              x: margin,
              y: A4_PT_HEIGHT - margin - 4,
              size: 9,
              font: boldFont,
              color: rgb(0.2, 0.25, 0.33),
            });
            page.drawText('Attached via spana.co.za', {
              x: A4_PT_WIDTH - margin - 105,
              y: A4_PT_HEIGHT - margin - 4,
              size: 8,
              font: regularFont,
              color: rgb(0.45, 0.5, 0.58),
            });

            page.drawImage(embeddedImg, {
              x: drawX,
              y: drawY,
              width: drawW,
              height: drawH,
            });
            attachmentPageCount += 1;
          } catch {
            // Skip unreadable image attachments safely
          }
        }
      }
    }

    // Apply watermark & page numbering strictly AFTER total page count is finalized:
    // - Never draw page numbers if totalPages === 1!
    // - Only draw "Drafted with spana.co.za" on CV pages when includeWatermark is true.
    const totalPages = pdfDoc.getPageCount();
    const footerFont = await pdfDoc.embedFont(StandardFonts.Courier);
    const pages = pdfDoc.getPages();

    for (let i = 0; i < pages.length; i++) {
      const page = pages[i];
      const { width } = page.getSize();
      const isCvPage = i < cvPageCount;

      let footerText = '';
      if (isCvPage && includeWatermark) {
        footerText = totalPages > 1
          ? `Drafted with spana.co.za | Page ${i + 1} of ${totalPages}`
          : 'Drafted with spana.co.za';
      } else if (totalPages > 1) {
        footerText = `Page ${i + 1} of ${totalPages}`;
      }

      if (footerText) {
        const fontSize = 8.5;
        const textWidth = footerFont.widthOfTextAtSize(footerText, fontSize);
        const padX = 5;
        const boxW = textWidth + padX * 2;
        const boxH = 14;
        const boxX = width - 20 - boxW;
        const boxY = 10;

        page.drawRectangle({
          x: boxX,
          y: boxY,
          width: boxW,
          height: boxH,
          color: rgb(1, 1, 1),
          opacity: 0.88,
        });

        page.drawText(footerText, {
          x: boxX + padX,
          y: boxY + 4,
          size: fontSize,
          font: footerFont,
          color: rgb(0.32, 0.38, 0.46),
        });
      }
    }

    const pdfBytes = await pdfDoc.save();
    const pdfBlob = new Blob([pdfBytes.slice().buffer], { type: 'application/pdf' });
    const blobUrl = URL.createObjectURL(pdfBlob);

    const baseName = (candidateName || '')
      .trim()
      .replace(/[^a-zA-Z0-9\s_-]/g, '')
      .replace(/\s+/g, '_');
    const filename = `${baseName || 'Spana'}_CV.pdf`;

    if (autoDownload) {
      const anchor = document.createElement('a');
      anchor.href = blobUrl;
      anchor.download = filename;
      anchor.rel = 'noopener';
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    }

    return {
      blobUrl,
      filename,
      pageCount: totalPages,
      cvPageCount,
      attachmentPageCount,
    };
  } finally {
    stagingRoot.remove();
  }
}

/**
 * Prints an isolated resume-only PDF blob inside a hidden iframe so the browser
 * prints ONLY the CV pages and never the surrounding web application chrome.
 */
export async function printPdfBlobInHiddenIframe(blobUrl: string): Promise<boolean> {
  if (typeof document === 'undefined') return false;
  return new Promise((resolve) => {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '1px';
    iframe.style.height = '1px';
    iframe.style.opacity = '0.01';
    iframe.style.border = '0';
    iframe.style.pointerEvents = 'none';
    iframe.setAttribute('aria-hidden', 'true');

    let settled = false;
    const cleanup = () => {
      window.setTimeout(() => {
        iframe.remove();
      }, 60000);
    };

    const timeoutId = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        iframe.remove();
        resolve(false);
      }
    }, 3500);

    iframe.onload = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      try {
        const win = iframe.contentWindow;
        if (!win) {
          iframe.remove();
          resolve(false);
          return;
        }
        win.focus();
        win.print();
        cleanup();
        resolve(true);
      } catch {
        iframe.remove();
        resolve(false);
      }
    };

    iframe.onerror = () => {
      if (!settled) {
        settled = true;
        window.clearTimeout(timeoutId);
        iframe.remove();
        resolve(false);
      }
    };

    iframe.src = blobUrl;
    document.body.appendChild(iframe);
  });
}
