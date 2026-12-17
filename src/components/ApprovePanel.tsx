import React, { useState } from 'react';
import {
  AlertCircle,
  Check,
  Layout,
  Pencil,
} from 'lucide-react';
import { ResumeData, ResumeAttachment, TemplateId, AccentColor } from '../types/resume';
import { TEMPLATES } from './TemplateSelector';
import { ResumePreview } from './ResumePreview';
import { computeCvCompleteness } from '../utils/matchingEngine';
import { auditResumeFieldIntegrity } from '../utils/cvFieldIntegrity';
import { SpanaReactionAvatar } from './SpanaReactionAvatar';

interface ApprovePanelProps {
  resume: ResumeData;
  onUpdateResume: (updated: ResumeData) => void;
  template: TemplateId;
  onSelectTemplate: (tmpl: TemplateId) => void;
  accentColor: AccentColor;
  onSelectAccent: (color: AccentColor) => void;
  onOpenTemplateGallery: () => void;
  onEditStep: (step: number) => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onOpenExportModal: () => void;
  onOpenPrintView: () => void;
  watermarkRemoved: boolean;
  isGeneratingPdf: boolean;
  attachments: ResumeAttachment[];
  attachmentPageCount: number;
  attachmentsUnlocked: boolean;
  onOpenAttachmentsModal: () => void;
  onPageCountChange: (count: number) => void;
  onGoToApply: () => void;
  hasPdfPass?: boolean;
  onRequestPdfDownload?: () => void;
}

const ACCENT_SWATCHES: Array<{ color: AccentColor; label: string }> = [
  { color: '#1e3a8a', label: 'Royal Navy' },
  { color: '#0f172a', label: 'Slate Black' },
];

export const ApprovePanel: React.FC<ApprovePanelProps> = ({
  resume,
  onUpdateResume,
  template,
  onSelectTemplate,
  accentColor,
  onSelectAccent,
  onOpenTemplateGallery,
  onEditStep,
  isFullscreen,
  onToggleFullscreen,
  onOpenExportModal,
  onOpenPrintView,
  watermarkRemoved,
  isGeneratingPdf,
  attachments,
  attachmentPageCount,
  attachmentsUnlocked,
  onOpenAttachmentsModal,
  onPageCountChange,
  hasPdfPass = false,
  onRequestPdfDownload,
}) => {
  const [summaryCollapsed, setSummaryCollapsed] = useState(true);

  const completeness = computeCvCompleteness(resume);
  const integrityReport = React.useMemo(() => auditResumeFieldIntegrity(resume), [resume]);
  const pInfo = resume.personalInfo || ({} as ResumeData['personalInfo']);
  const edus = Array.isArray(resume.education) ? resume.education : [];
  const exps = Array.isArray(resume.experience) ? resume.experience : [];
  const refs = Array.isArray(resume.characterReferences) ? resume.characterReferences : [];
  const langs = Array.isArray(resume.languages) ? resume.languages : [];
  const skillCount = Array.from(
    new Set([...(resume.skills?.technical || []), ...(resume.skills?.soft || [])])
  ).length;
  const toolCount = Array.from(
    new Set([
      ...(resume.certificationsTools || []),
      ...(resume.skills?.tools || []),
      ...(resume.certificationsWorkplace || []),
      ...(resume.certificationsGeneral || []),
      ...(resume.certifications || []),
    ])
  ).length;

  const regCount = Array.isArray(resume.professionalRegistrations) ? resume.professionalRegistrations.length : 0;

  const summaryRows = [
    {
      step: 1,
      title: 'Personal Details',
      detail: pInfo.fullName?.trim()
        ? `${pInfo.fullName.trim()}${langs.length > 0 ? ` · ${langs.length} language${langs.length === 1 ? '' : 's'}` : ''}`
        : 'Missing name and surname',
      ready: Boolean(pInfo.fullName?.trim()),
    },
    {
      step: 2,
      title: 'Contact Information',
      detail:
        [pInfo.phone?.trim(), pInfo.email?.trim(), pInfo.city?.trim() || pInfo.location?.trim()]
          .filter(Boolean)
          .join(' · ') || 'Missing phone & email',
      ready: Boolean(pInfo.phone?.trim() && pInfo.email?.trim()),
    },
    {
      step: 3,
      title: 'Education',
      detail:
        edus.length > 0
          ? `${edus[0].degree || edus[0].qualificationLevel || edus[0].level || 'Qualification'} — ${edus[0].institution}${edus.length > 1 ? ` (+${edus.length - 1})` : ''}`
          : 'Optional · Add qualification (+15 bonus pts)',
      ready: edus.length > 0,
    },
    {
      step: 4,
      title: 'Work Experience',
      detail:
        exps.length > 0
          ? `${exps.length} role${exps.length === 1 ? '' : 's'} added`
          : 'Optional · Add work experience (+15 bonus pts)',
      ready: exps.length > 0,
    },
    {
      step: 5,
      title: 'Tools & Credentials',
      detail: `${toolCount} cert/tool${toolCount === 1 ? '' : 's'}${regCount > 0 ? ` · ${regCount} reg` : ''} · ${skillCount} aptitude${skillCount === 1 ? '' : 's'}`,
      ready: toolCount > 0 || regCount > 0 || skillCount > 0,
    },
    {
      step: 6,
      title: 'References & Summary',
      detail: resume.summary?.trim()
        ? `${refs.length} ref${refs.length === 1 ? '' : 's'} · ${resume.summary.trim().split(/\s+/).filter(Boolean).length} word summary`
        : `${refs.length} ref${refs.length === 1 ? '' : 's'} · Summary missing`,
      ready: Boolean(resume.summary?.trim()),
    },
  ];

  const activeTmpl = TEMPLATES.find((t) => t.id === template) || TEMPLATES[0];

  return (
    <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden bg-slate-100 dark:bg-slate-950 animate-fadeIn">
      {/* Desktop Controls Sidebar / Mobile Collapsible Panel */}
      <div className={`no-print shrink-0 bg-white dark:bg-slate-900 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 p-3 sm:p-4 lg:w-[420px] xl:w-[440px] lg:overflow-y-auto lg:h-full shadow-2xs z-20 ${
        summaryCollapsed ? 'hidden lg:block' : 'block'
      }`}>
        <div className="space-y-3.5">
          {integrityReport.issues.length > 0 && (
            <div className="bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 rounded-xl p-3 text-xs text-amber-950 dark:text-amber-100">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2 min-w-0">
                  <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <span className="font-semibold text-[11px] leading-snug">
                    {integrityReport.issues[0].fieldLabel}: {integrityReport.issues[0].message}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onEditStep(integrityReport.issues[0].step)}
                  className="px-2 py-0.5 rounded bg-amber-600 hover:bg-amber-700 text-white text-[10.5px] font-bold shrink-0 cursor-pointer"
                >
                  Fix
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center gap-3">
            <SpanaReactionAvatar
              state={completeness.score >= 60 ? 'approve' : 'saved'}
              size="md"
            />
            <div className="min-w-0">
              <span className="text-xs font-black tabular-nums text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                {completeness.score}% complete
                {completeness.bonusPoints > 0 ? ` · +${completeness.bonusPoints} bonus pts` : ''}
              </span>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                Review your sections, customize template & accent color.
              </p>
            </div>
          </div>

          {/* Quick Template Switcher */}
          <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                Template
              </span>
              <button
                type="button"
                onClick={onOpenTemplateGallery}
                className="text-[11px] font-bold text-emerald-600 hover:text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1 cursor-pointer"
              >
                <Layout className="w-3 h-3" />
                <span>Gallery</span>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {TEMPLATES.map((tmpl) => {
                const isSelected = template === tmpl.id;
                return (
                  <button
                    key={tmpl.id}
                    type="button"
                    onClick={() => onSelectTemplate(tmpl.id)}
                    className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold flex items-center gap-2 cursor-pointer transition-all truncate ${
                      isSelected
                        ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white shadow-2xs'
                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-400'
                    }`}
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-xs shrink-0 border border-black/15"
                      style={{ backgroundColor: tmpl.swatch }}
                    />
                    <span className="truncate">{tmpl.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Accent Swatches */}
          <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
            <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
              Accent Color
            </span>
            <div className="flex items-center gap-1.5">
              {ACCENT_SWATCHES.map((sw) => {
                const active = accentColor === sw.color;
                return (
                  <button
                    key={sw.color}
                    type="button"
                    onClick={() => onSelectAccent(sw.color)}
                    title={`Accent: ${sw.label}`}
                    aria-label={`Set accent color to ${sw.label}`}
                    className={`w-4 h-4 rounded-full border transition-transform cursor-pointer ${
                      active
                        ? 'ring-2 ring-offset-1 ring-slate-900 dark:ring-white scale-110 border-white'
                        : 'border-black/15 hover:scale-105'
                    }`}
                    style={{ backgroundColor: sw.color }}
                  />
                );
              })}
            </div>
          </div>

          {/* 5-Step Summary List */}
          <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
            <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300 block mb-1">
              CV Sections Checklist
            </span>
            <div className="space-y-1.5">
              {summaryRows.map((row) => (
                <button
                  key={row.step}
                  type="button"
                  onClick={() => onEditStep(row.step)}
                  className="w-full text-left p-2 rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/50 hover:border-emerald-500 dark:hover:border-emerald-500 transition-colors cursor-pointer group flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-4 h-4 rounded text-[10px] font-extrabold flex items-center justify-center shrink-0 tabular-nums ${
                        row.ready
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {row.ready ? <Check className="w-2.5 h-2.5" /> : row.step}
                    </span>
                    <div className="min-w-0 truncate">
                      <p className="text-[11px] font-bold text-slate-900 dark:text-white truncate">
                        {row.title}
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                        {row.detail}
                      </p>
                    </div>
                  </div>
                  <Pencil className="w-3 h-3 text-slate-400 group-hover:text-emerald-600 shrink-0" />
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Live Formatted Preview Canvas on the right */}
      <section
        aria-label="Final Preview"
        className={
          isFullscreen
            ? 'fixed inset-0 z-50 bg-slate-100 dark:bg-slate-950 flex flex-col overflow-hidden animate-fadeIn'
            : 'flex-1 min-h-0 flex flex-col overflow-hidden bg-slate-100 dark:bg-slate-950'
        }
      >
        <ResumePreview
          resume={resume}
          onUpdateResume={onUpdateResume}
          template={template}
          onSelectTemplate={onSelectTemplate}
          onOpenTemplateGallery={onOpenTemplateGallery}
          accentColor={accentColor}
          onSelectAccent={onSelectAccent}
          isFullscreen={isFullscreen}
          onToggleFullscreen={onToggleFullscreen}
          onOpenExportModal={onOpenExportModal}
          hideWatermark={watermarkRemoved}
          isGeneratingPdf={isGeneratingPdf}
          attachments={attachments}
          attachmentCount={attachments.length}
          attachmentPageCount={attachmentPageCount}
          attachmentsUnlocked={attachmentsUnlocked}
          onOpenAttachmentsModal={onOpenAttachmentsModal}
          onOpenPrintView={onOpenPrintView}
          isEditFieldsOpen={!summaryCollapsed}
          onToggleEditFields={() => setSummaryCollapsed((prev) => !prev)}
          onPageCountChange={onPageCountChange}
          hasPdfPass={hasPdfPass}
          onRequestPdfDownload={onRequestPdfDownload}
          isPreviewTab
        />
      </section>
    </div>
  );
};
