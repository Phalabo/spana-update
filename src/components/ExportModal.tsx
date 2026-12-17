import React, { useState } from 'react';
import { X, Download, FileText, Code2, Copy, Check, Printer } from 'lucide-react';
import { ResumeData, TargetJob, TemplateId } from '../types/resume';
import { sortExperienceDescending, sortEducationDescending } from '../utils/resumeSorting';
import { splitEditableNames } from '../utils/avatarUtils';

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  resume: ResumeData;
  targetJob: TargetJob;
  template: TemplateId;
  onDownloadPdf?: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  onClose,
  resume,
  targetJob: _targetJob,
  template: _template,
  onDownloadPdf,
}) => {
  const [copiedText, setCopiedText] = useState(false);

  if (!isOpen) return null;

  // Generate plain text / markdown ATS-ready version
  const generateAtsPlainText = () => {
    const pInfo = resume?.personalInfo || ({} as any);
    const exps = sortExperienceDescending(Array.isArray(resume?.experience) ? resume.experience : []);
    const edus = sortEducationDescending(Array.isArray(resume?.education) ? resume.education : []);
    const skills = resume?.skills || { technical: [], tools: [], soft: [] };
    const techSkills = Array.isArray(skills.technical) ? skills.technical : [];
    const toolSkills = Array.isArray(skills.tools) ? skills.tools : [];
    const softSkills = Array.isArray(skills.soft) ? skills.soft : [];
    const certs = Array.isArray(resume?.certifications) ? resume.certifications : [];

    const { firstName, surname } = splitEditableNames(pInfo.fullName);
    const middleNames = typeof pInfo.middleNames === 'string' ? pInfo.middleNames.trim() : '';
    const maidenName = typeof pInfo.maidenName === 'string' ? pInfo.maidenName.trim() : '';
    const personalDetails: string[] = [];
    if (middleNames || maidenName) {
      const givenNames = [firstName, middleNames].filter(Boolean).join(' ');
      if (givenNames) personalDetails.push(`${middleNames ? 'Names' : 'Name'}: ${givenNames}`);
      if (maidenName) personalDetails.push(`Maiden: ${maidenName}`);
      if (surname) personalDetails.push(`Surname: ${surname}`);
    }
    if (pInfo.idNumber) personalDetails.push(`ID: ${pInfo.idNumber}`);
    if (pInfo.maritalStatus) personalDetails.push(`Marital Status: ${pInfo.maritalStatus}`);
    if (pInfo.drivingLicense) personalDetails.push(`Driver's License: ${pInfo.drivingLicense}`);

    return `${(pInfo.fullName || '').toUpperCase()}
${pInfo.title || ''}
Email: ${pInfo.email || ''} | Phone: ${pInfo.phone || ''} | Location: ${pInfo.location || ''}${pInfo.whatsapp || pInfo.github ? `\nWhatsApp: ${pInfo.whatsapp || pInfo.github}` : ''}${pInfo.website ? ` | Website: ${pInfo.website}` : ''}${personalDetails.length > 0 ? `\n${personalDetails.join(' | ')}` : ''}

========================================
PROFESSIONAL SUMMARY
========================================
${resume?.summary || ''}

========================================
WORK EXPERIENCE
========================================
${exps
  .map(
    (exp) => `${exp.role || ''} - ${exp.company || ''} (${exp.location || ''})
${exp.startDate || ''} - ${exp.isCurrent ? 'Present' : (exp.endDate || '')}
${(exp.highlights || []).map((h) => `• ${h}`).join('\n')}
`
  )
  .join('\n')}

========================================
EDUCATION
========================================
${edus
  .map(
    (edu) => `${edu.degree || ''} in ${edu.field || ''}
${edu.institution || ''} - Graduated: ${edu.graduationDate || ''}${edu.honors ? ` (${edu.honors})` : ''}`
  )
  .join('\n\n')}

========================================
SKILLS & COMPETENCIES
========================================
Technical Skills: ${techSkills.join(', ')}
Tools & Cloud: ${toolSkills.join(', ')}
Leadership & Soft Skills: ${softSkills.join(', ')}

========================================
CERTIFICATIONS
========================================
${certs.join('\n')}
`;
  };

  const handlePrintPdf = () => {
    if (onDownloadPdf) {
      onDownloadPdf();
      return;
    }
    onClose();
    setTimeout(() => {
      document.body.setAttribute('data-resume-print-active', 'true');
      window.print();
    }, 200);
  };

  const handleCopyPlainText = () => {
    const text = generateAtsPlainText();
    navigator.clipboard.writeText(text);
    setCopiedText(true);
    setTimeout(() => setCopiedText(false), 2000);
  };

  const handleDownloadJson = () => {
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(resume, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    const rawName = resume?.personalInfo?.fullName || 'my';
    const cleanName = rawName.toLowerCase().replace(/\s+/g, '_');
    downloadAnchor.setAttribute('download', `${cleanName}_resume.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-fadeIn">
      <div 
        className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 w-full max-w-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <Download className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Export & Download CV
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Choose your desired format for applications and archives
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content Body */}
        <div className="p-6 space-y-4">
          {/* Option 1: PDF Export (Primary) */}
          <div className="p-4 rounded-xl border-2 border-slate-900 dark:border-slate-100 bg-slate-50/50 dark:bg-slate-800/40 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Printer className="w-4 h-4 text-slate-900 dark:text-white" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Download High-Resolution PDF
                </h3>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Direct multi-page A4 PDF conversion isolated cleanly from browser UI with automatic page breaks.
              </p>
            </div>
            <button
              onClick={handlePrintPdf}
              className="px-2 sm:px-3 py-1.5 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 text-[11px] font-bold rounded-md shadow-sm transition-colors whitespace-nowrap shrink-0 flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3 h-3" />
              <span>Download PDF</span>
            </button>
          </div>

          {/* Option 2: Plain Text ATS format */}
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-850 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Copy Plain Text (ATS-Optimized)
                </h3>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Unformatted, clean markdown text formatted for pasting into online application portals (Workday, Greenhouse, Lever).
              </p>
            </div>
            <button
              onClick={handleCopyPlainText}
              className="px-2 sm:px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-white text-[11px] font-bold rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center gap-1 cursor-pointer"
            >
              {copiedText ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
              <span>{copiedText ? 'Copied to Clipboard!' : 'Copy Plain Text'}</span>
            </button>
          </div>

          {/* Option 3: Download JSON */}
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-850 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Code2 className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Export Resume Data (JSON)
                </h3>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Full structured data backup to safely save on your disk or transfer to other devices.
              </p>
            </div>
            <button
              onClick={handleDownloadJson}
              className="px-2 sm:px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-white text-[11px] font-bold rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3 h-3" />
              <span>Download JSON</span>
            </button>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 flex justify-end bg-slate-50 dark:bg-slate-900">
          <button
            onClick={onClose}
            className="px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
