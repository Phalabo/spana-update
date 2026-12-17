import React, { useState, useRef } from 'react';
import {
  X,
  FilePlus2,
  IdCard,
  Award,
  Trash2,
  Lock,
  ArrowRight,
  FileText,
  Image as ImageIcon,
  ArrowUp,
  ArrowDown,
  AlertCircle,
  CheckCircle2,
  Loader2,
} from 'lucide-react';
import { ResumeAttachment } from '../types/resume';
import {
  MAX_TOTAL_PDF_PAGES,
  detectAttachmentPageCount,
  readFileAsDataUrl,
} from '../utils/attachmentStorage';

interface AttachmentsModalProps {
  isOpen: boolean;
  onClose: () => void;
  attachments: ResumeAttachment[];
  onChangeAttachments: (next: ResumeAttachment[]) => void;
  cvPageCount: number;
  attachmentsUnlocked: boolean;
  hasBasicPass: boolean;
  maxPages?: number | null;
  onRequireUpgrade: () => void;
}

export const AttachmentsModal: React.FC<AttachmentsModalProps> = ({
  isOpen,
  onClose,
  attachments,
  onChangeAttachments,
  cvPageCount,
  attachmentsUnlocked,
  hasBasicPass,
  maxPages = MAX_TOTAL_PDF_PAGES,
  onRequireUpgrade,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<'id' | 'certificate'>('id');
  const [isUploading, setIsUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const isUnlimitedPages = maxPages === null;
  const effectivePageLimit = maxPages ?? MAX_TOTAL_PDF_PAGES;
  const attachmentPages = attachments.reduce((sum, item) => sum + Math.max(1, item.pageCount || 1), 0);
  const totalCombinedPages = cvPageCount + attachmentPages;
  const remainingPageSlots = isUnlimitedPages ? null : Math.max(0, effectivePageLimit - totalCombinedPages);

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    setErrorMsg(null);
    setIsUploading(true);

    try {
      const nextList = [...attachments];
      let runningPages = cvPageCount + nextList.reduce((sum, item) => sum + Math.max(1, item.pageCount || 1), 0);

      for (const file of files) {
        const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
        const isImage = /^image\/(jpeg|jpg|png|webp)$/i.test(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name);

        if (!isPdf && !isImage) {
          setErrorMsg(`"${file.name}" is not supported. Upload PDF, JPG, PNG, or WEBP files.`);
          continue;
        }

        if (file.size > 15 * 1024 * 1024) {
          setErrorMsg(`"${file.name}" exceeds the 15MB per-file limit.`);
          continue;
        }

        const dataUrl = await readFileAsDataUrl(file);
        const pageCount = await detectAttachmentPageCount(file, dataUrl);

        if (!isUnlimitedPages && runningPages + pageCount > effectivePageLimit) {
          setErrorMsg(
            `Adding "${file.name}" (${pageCount} ${pageCount === 1 ? 'page' : 'pages'}) would exceed the ${effectivePageLimit}-page combined PDF limit (${runningPages}/${effectivePageLimit} pages used).`
          );
          continue;
        }

        const cleanTitle = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
        const item: ResumeAttachment = {
          id: `att-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`,
          category: selectedCategory,
          title: cleanTitle || (selectedCategory === 'id' ? 'SA ID Copy' : 'Certificate'),
          fileName: file.name,
          mimeType: isPdf ? 'application/pdf' : file.type || 'image/jpeg',
          dataUrl,
          pageCount,
          addedAt: new Date().toISOString(),
        };

        nextList.push(item);
        runningPages += pageCount;
      }

      onChangeAttachments(nextList);
    } catch {
      setErrorMsg('Could not read one of the selected files. Please try again.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleRemove = (id: string) => {
    onChangeAttachments(attachments.filter((item) => item.id !== id));
    setErrorMsg(null);
  };

  const handleMove = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= attachments.length) return;
    const copy = [...attachments];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    onChangeAttachments(copy);
  };

  const handleTitleChange = (id: string, title: string) => {
    onChangeAttachments(
      attachments.map((item) => (item.id === id ? { ...item, title } : item))
    );
  };

  const handleCategoryToggle = (id: string) => {
    onChangeAttachments(
      attachments.map((item) =>
        item.id === id
          ? { ...item, category: item.category === 'id' ? 'certificate' : 'id' }
          : item
      )
    );
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-xs animate-fadeIn"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <FilePlus2 className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white tracking-tight">
                ID Copy &amp; Certificates Pack
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {isUnlimitedPages
                  ? 'Append your certified ID & certificates behind your CV (unlimited pages unlocked)'
                  : `Append your certified ID & certificates behind your CV (up to ${effectivePageLimit} pages on R15, unlimited on R19)`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {/* Lock / Tier Status Banner */}
          {!attachmentsUnlocked ? (
            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>
                    {hasBasicPass
                      ? 'Upgrade for R6 to merge ID & Certificates'
                      : 'R15 Plan Required to Include ID & Certificates'}
                  </span>
                </p>
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  Stage your documents here now, then unlock the R15 Clean Docs pack (up to 20 pages) or the R19/yr Candidate Profile for unlimited pages and unlimited downloads.
                </p>
              </div>
              <button
                type="button"
                onClick={onRequireUpgrade}
                className="px-2 sm:px-3 py-1.5 rounded-md bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-[11px] whitespace-nowrap shrink-0 flex items-center justify-center gap-1 cursor-pointer"
              >
                <ArrowRight className="w-3 h-3" />
                <span>{hasBasicPass ? 'Upgrade · R6' : 'Unlock · R15'}</span>
              </button>
            </div>
          ) : (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 flex items-center gap-2 text-emerald-800 dark:text-emerald-300 font-semibold">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>ID &amp; Certificates PDF merge is unlocked! Attached documents will merge cleanly behind your CV.</span>
            </div>
          )}

          {/* Page Budget Meter */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2">
            <div className="flex items-center justify-between text-[11px] font-bold">
              <span className="text-slate-700 dark:text-slate-200">
                {isUnlimitedPages
                  ? `Combined PDF Pages: ${cvPageCount} CV + ${attachmentPages} Docs = ${totalCombinedPages} pages`
                  : `Combined PDF Pages: ${cvPageCount} CV + ${attachmentPages} Docs = ${totalCombinedPages} / ${effectivePageLimit} pages`}
              </span>
              <span
                className={
                  isUnlimitedPages || (remainingPageSlots ?? 0) > 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                }
              >
                {isUnlimitedPages ? 'Unlimited pages' : `${remainingPageSlots} left`}
              </span>
            </div>
            {!isUnlimitedPages && (
              <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                <div
                  className={`h-full transition-all duration-200 ${
                    totalCombinedPages >= effectivePageLimit ? 'bg-amber-500' : 'bg-emerald-500'
                  }`}
                  style={{ width: `${Math.min(100, Math.round((totalCombinedPages / effectivePageLimit) * 100))}%` }}
                />
              </div>
            )}
          </div>

          {/* Upload Controls */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedCategory('id')}
                className={`flex-1 py-1.5 px-2 sm:px-3 rounded-md border text-[11px] font-bold flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                  selectedCategory === 'id'
                    ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                <IdCard className="w-3 h-3" />
                <span>SA ID / Passport Copy</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedCategory('certificate')}
                className={`flex-1 py-1.5 px-2 sm:px-3 rounded-md border text-[11px] font-bold flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                  selectedCategory === 'certificate'
                    ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                <Award className="w-3 h-3" />
                <span>Certificate / Licence</span>
              </button>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,application/pdf,image/jpeg,image/png,image/webp"
              multiple
              onChange={handleFilesSelected}
              className="hidden"
            />

            <button
              type="button"
              disabled={isUploading || (!isUnlimitedPages && (remainingPageSlots ?? 0) <= 0)}
              onClick={() => fileInputRef.current?.click()}
              className="w-full py-4 px-4 rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-emerald-500 dark:hover:border-emerald-500 bg-slate-50/70 dark:bg-slate-800/40 text-slate-700 dark:text-slate-200 flex flex-col items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isUploading ? (
                <>
                  <Loader2 className="w-5 h-5 text-emerald-600 animate-spin" />
                  <span className="font-bold">Reading pages &amp; preparing document...</span>
                </>
              ) : (
                <>
                  <FilePlus2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                  <span className="font-bold">
                    Upload {selectedCategory === 'id' ? 'SA ID Copy' : 'Certificate / Academic Record'} (PDF or Photo)
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Supports PDF, JPG, PNG, WEBP · Multi-page PDFs supported
                  </span>
                </>
              )}
            </button>
          </div>

          {errorMsg && (
            <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[11px] font-semibold flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Attached Files List */}
          {attachments.length > 0 && (
            <div className="space-y-2">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Attached Documents ({attachments.length})
              </p>
              <div className="space-y-2">
                {attachments.map((item, idx) => {
                  const isPdf = item.mimeType === 'application/pdf';
                  return (
                    <div
                      key={item.id}
                      className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/60 flex items-center gap-2.5"
                    >
                      <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0 overflow-hidden">
                        {isPdf ? (
                          <FileText className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                        ) : (
                          <ImageIcon className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                        )}
                      </div>

                      <div className="flex-1 min-w-0 space-y-1">
                        <input
                          type="text"
                          value={item.title}
                          onChange={(e) => handleTitleChange(item.id, e.target.value)}
                          className="w-full px-2 py-[1px] text-xs font-bold bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
                        />
                        <div className="flex items-center gap-2 text-[10.5px] text-slate-500 dark:text-slate-400">
                          <button
                            type="button"
                            onClick={() => handleCategoryToggle(item.id)}
                            className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold cursor-pointer"
                            title="Switch between ID Copy and Certificate"
                          >
                            {item.category === 'id' ? 'ID Copy' : 'Certificate'}
                          </button>
                          <span>
                            {item.pageCount} {item.pageCount === 1 ? 'page' : 'pages'}
                          </span>
                          <span className="truncate">{item.fileName}</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMove(idx, -1)}
                          className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-30 cursor-pointer"
                          title="Move up"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === attachments.length - 1}
                          onClick={() => handleMove(idx, 1)}
                          className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-30 cursor-pointer"
                          title="Move down"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemove(item.id)}
                          className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                          title="Remove document"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="space-y-0.5">
            <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
              {attachments.length === 0
                ? 'No supporting documents added yet'
                : `${attachments.length} file${attachments.length === 1 ? '' : 's'} (${attachmentPages} ${attachmentPages === 1 ? 'page' : 'pages'}) ready`}
            </span>
            <span className="block text-[10px] text-slate-500 dark:text-slate-400">
              POPIA: Uploaded ID &amp; certificate files stay on your device strictly to merge your PDF pack.
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-2 sm:px-3 py-1.5 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-bold cursor-pointer self-end sm:self-auto shrink-0"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
