import React, { useState, useRef } from 'react';
import { 
  X, 
  Upload, 
  FileText, 
  Check, 
  Plus, 
  FileCheck, 
  RefreshCw,
  Layers,
  Wand2,
} from 'lucide-react';
import { TargetJob, OptimizationAudit, ResumeData } from '../types/resume';
import { parseApiResponseJson } from '../utils/safeFetchJson';

interface JobAdvertModalProps {
  isOpen: boolean;
  onClose: () => void;
  targetJob: TargetJob;
  onUpdateTargetJob: (job: TargetJob) => void;
  audit: OptimizationAudit;
  resume: ResumeData;
  onUpdateResume: (resume: ResumeData) => void;
  onAdvertExtractedAndStructured?: (extractedJob: TargetJob, suggestedSummary?: string) => void;
}

export const JobAdvertModal: React.FC<JobAdvertModalProps> = ({
  isOpen,
  onClose,
  targetJob,
  onUpdateTargetJob,
  audit,
  resume,
  onUpdateResume,
  onAdvertExtractedAndStructured,
}) => {
  const [activeMode, setActiveMode] = useState<'upload' | 'paste' | 'overview'>('upload');
  const [selectedFile, setSelectedFile] = useState<{
    file: File;
    name: string;
    size: string;
    base64?: string;
    mimeType: string;
  } | null>(null);
  const [pastedText, setPastedText] = useState<string>(targetJob.description || '');
  const [isExtracting, setIsExtracting] = useState<boolean>(false);
  const [extractedData, setExtractedData] = useState<any | null>(
    targetJob.keyRequirements ? targetJob : null
  );
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const sizeFormatted = (file.size / 1024).toFixed(1) + ' KB';
    const reader = new FileReader();

    if (file.type.startsWith('image/') || file.type.includes('pdf')) {
      reader.onload = () => {
        setSelectedFile({
          file,
          name: file.name,
          size: sizeFormatted,
          base64: reader.result as string,
          mimeType: file.type || 'application/pdf',
        });
      };
      reader.readAsDataURL(file);
    } else {
      // Text or docx
      reader.onload = () => {
        const textContent = reader.result as string;
        setSelectedFile({
          file,
          name: file.name,
          size: sizeFormatted,
          mimeType: file.type || 'text/plain',
        });
        setPastedText(textContent);
      };
      reader.readAsText(file);
    }
  };

  const handleExtractAdvert = async () => {
    if (!selectedFile && !pastedText.trim()) {
      showToast('Please upload a job advert file or paste the advert text.');
      return;
    }

    setIsExtracting(true);
    try {
      const payload: any = {
        advertText: pastedText.trim(),
        fileName: selectedFile?.name,
      };

      if (selectedFile?.base64) {
        payload.fileBase64 = selectedFile.base64;
        payload.mimeType = selectedFile.mimeType;
      }

      const res = await fetch('/api/gemini/extract-job-advert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await parseApiResponseJson<any>(res, 'Extraction failed');
      setExtractedData(data);

      const updatedJob: TargetJob = {
        title: data.title || targetJob.title,
        company: data.company || targetJob.company,
        industry: data.industry || 'Technology',
        experienceLevel: data.experienceLevel || 'Senior',
        description: data.description || pastedText || targetJob.description,
        extractedKeywords: data.extractedKeywords || [],
        keyRequirements: data.keyRequirements || [],
        structuringPlan: data.structuringPlan || [],
        sourceFileName: selectedFile?.name,
      };

      onUpdateTargetJob(updatedJob);
      setActiveMode('overview');
      showToast(`Extracted requirements for ${updatedJob.title}!`);

      if (onAdvertExtractedAndStructured) {
        onAdvertExtractedAndStructured(updatedJob, data.suggestedSummary);
      }
    } catch (err: any) {
      showToast(err?.message || 'Could not extract advert right now. Please try again.');
    } finally {
      setIsExtracting(false);
    }
  };

  const handleApplyBlueprintToCv = () => {
    if (!extractedData) return;

    // 1. Update summary with the tailored advert summary
    let newSummary = resume?.summary || '';
    if (extractedData.suggestedSummary) {
      newSummary = extractedData.suggestedSummary;
    }

    // 2. Add missing keywords to skills safely
    const currentTechnical = Array.isArray(resume?.skills?.technical) ? resume.skills.technical : [];
    const existingSkills = new Set(currentTechnical.map(s => String(s).toLowerCase()));
    const newKeywordsToAdd = (extractedData.extractedKeywords || [])
      .filter((kw: string) => !existingSkills.has(String(kw).toLowerCase()))
      .slice(0, 6);

    const updatedTechnical = [...currentTechnical, ...newKeywordsToAdd];

    onUpdateResume({
      ...resume,
      summary: newSummary,
      skills: {
        ...(resume?.skills || { technical: [], tools: [], soft: [] }),
        technical: updatedTechnical,
      },
    });

    showToast('CV successfully structured to best fit this job advert!');
  };

  const handleAddKeywordToSkills = (kw: string) => {
    const currentTechnical = Array.isArray(resume?.skills?.technical) ? resume.skills.technical : [];
    if (!currentTechnical.some(s => String(s).toLowerCase() === String(kw).toLowerCase())) {
      onUpdateResume({
        ...resume,
        skills: {
          ...(resume?.skills || { technical: [], tools: [], soft: [] }),
          technical: [...currentTechnical, kw],
        },
      });
      showToast(`Added "${kw}" to technical skills!`);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-fadeIn">
      <div 
        className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <Upload className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Job Advert Analyzer & CV Structuring Blueprint
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Upload or paste a job advert to automatically extract requirements and align your CV
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Mode Selector Tabs */}
        <div className="px-6 pt-3 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2">
          <button
            onClick={() => setActiveMode('upload')}
            className={`px-2 sm:px-3 py-1.5 text-[11px] font-bold border-b-2 transition-colors cursor-pointer ${
              activeMode === 'upload'
                ? 'border-slate-900 dark:border-white text-slate-900 dark:text-white'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            Upload Advert File
          </button>
          <button
            onClick={() => setActiveMode('paste')}
            className={`px-2 sm:px-3 py-1.5 text-[11px] font-bold border-b-2 transition-colors cursor-pointer ${
              activeMode === 'paste'
                ? 'border-slate-900 dark:border-white text-slate-900 dark:text-white'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            Paste Advert Text
          </button>
          {extractedData && (
            <button
              onClick={() => setActiveMode('overview')}
              className={`px-2 sm:px-3 py-1.5 text-[11px] font-bold border-b-2 transition-colors flex items-center gap-1 cursor-pointer ${
                activeMode === 'overview'
                  ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <FileText className="w-3 h-3" />
              <span>Extracted Blueprint</span>
            </button>
          )}
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {toastMessage && (
            <div className="p-3 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 rounded-xl text-xs text-emerald-800 dark:text-emerald-200 font-medium flex items-center gap-2 animate-fadeIn">
              <Check className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{toastMessage}</span>
            </div>
          )}

          {/* Mode 1: File Upload */}
          {activeMode === 'upload' && (
            <div className="space-y-4">
              <div
                onClick={() => fileInputRef.current?.click()}
                className="border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-blue-500 dark:hover:border-blue-400 rounded-2xl p-8 flex flex-col items-center justify-center text-center cursor-pointer transition-all bg-slate-50/50 dark:bg-slate-800/30 group"
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.txt,.docx,image/*"
                  onChange={handleFileChange}
                  className="hidden"
                />

                <div className="w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-950/80 text-blue-600 dark:text-blue-400 flex items-center justify-center mb-3 group-hover:scale-110 transition-transform">
                  <Upload className="w-6 h-6" />
                </div>

                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  Drop your job advert here, or <span className="text-blue-600 dark:text-blue-400">browse files</span>
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md">
                  Supports PDF job descriptions, screenshot images (PNG, JPG), or text docs.
                </p>

                {selectedFile && (
                  <div className="mt-4 p-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl flex items-center gap-3 text-xs shadow-xs">
                    <FileCheck className="w-5 h-5 text-emerald-600 shrink-0" />
                    <div className="text-left">
                      <p className="font-bold text-slate-900 dark:text-white truncate max-w-xs">{selectedFile.name}</p>
                      <p className="text-slate-500">{selectedFile.size}</p>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex justify-end">
                <button
                  onClick={handleExtractAdvert}
                  disabled={!selectedFile || isExtracting}
                  className="px-2 sm:px-3 py-1.5 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 rounded-md text-[11px] font-bold transition-all flex items-center gap-1 disabled:opacity-50 shadow-sm cursor-pointer"
                >
                  {isExtracting ? (
                    <>
                      <RefreshCw className="w-3 h-3 animate-spin" />
                      <span>Extracting Advert & Formulating Blueprint...</span>
                    </>
                  ) : (
                    <>
                      <FileText className="w-3 h-3" />
                      <span>Extract Advert & Structure CV</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Mode 2: Paste Advert Text */}
          {activeMode === 'paste' && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Paste Full Job Advert / Description
                </label>
                <textarea
                  rows={8}
                  value={pastedText}
                  onChange={(e) => setPastedText(e.target.value)}
                  placeholder="Paste the job posting, responsibilities, and requirements here..."
                  className="w-full text-xs font-mono px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-white"
                />
              </div>

              <div className="flex justify-end">
                <button
                  onClick={handleExtractAdvert}
                  disabled={!pastedText.trim() || isExtracting}
                  className="px-2 sm:px-3 py-1.5 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 rounded-md text-[11px] font-bold transition-all flex items-center gap-1 disabled:opacity-50 shadow-sm cursor-pointer"
                >
                  {isExtracting ? (
                    <>
                      <RefreshCw className="w-3 h-3 animate-spin" />
                      <span>Analyzing Job Requirements...</span>
                    </>
                  ) : (
                    <>
                      <FileText className="w-3 h-3" />
                      <span>Extract & Structure CV</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Mode 3: Extracted Blueprint & CV Structuring Strategy */}
          {activeMode === 'overview' && extractedData && (
            <div className="space-y-6">
              {/* Header Box: Extracted Role and Company */}
              <div className="p-4 rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/50 dark:bg-blue-950/30 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded bg-blue-100 dark:bg-blue-900 text-blue-800 dark:text-blue-200">
                      Target Role Identified
                    </span>
                    <span className="text-xs text-slate-500 font-medium">
                      ATS Score: <strong className="text-slate-900 dark:text-white tabular-nums">{audit.score}%</strong>
                    </span>
                  </div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white mt-1">
                    {extractedData.title}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    Company: <strong className="text-slate-800 dark:text-slate-100">{extractedData.company}</strong> · Seniority: {extractedData.experienceLevel || 'Senior'}
                  </p>
                </div>

                <button
                  onClick={handleApplyBlueprintToCv}
                  className="px-2 sm:px-3 py-1.5 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 text-[11px] font-bold rounded-md transition-all shadow-sm flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <Wand2 className="w-3 h-3" />
                  <span>Apply Blueprint to CV</span>
                </button>
              </div>

              {/* Structuring Blueprint Recommendations */}
              {extractedData.structuringPlan && extractedData.structuringPlan.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs uppercase font-bold tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-purple-600" />
                    <span>How to Structure Your CV for this Advert</span>
                  </h4>
                  <div className="grid grid-cols-1 gap-2">
                    {extractedData.structuringPlan.map((plan: string, idx: number) => (
                      <div
                        key={idx}
                        className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-850 text-xs text-slate-800 dark:text-slate-200 flex items-start gap-2.5"
                      >
                        <span className="w-5 h-5 rounded-full bg-purple-50 dark:bg-purple-950/80 text-purple-700 dark:text-purple-300 font-bold text-[10px] flex items-center justify-center shrink-0 mt-0.5">
                          {idx + 1}
                        </span>
                        <span className="leading-relaxed">{plan}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Extracted Must-Have Requirements */}
              {extractedData.keyRequirements && extractedData.keyRequirements.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs uppercase font-bold tracking-wider text-slate-500 dark:text-slate-400">
                    Key Must-Have Requirements
                  </h4>
                  <ul className="list-disc ml-5 space-y-1 text-xs text-slate-700 dark:text-slate-300 leading-normal">
                    {extractedData.keyRequirements.map((req: string, idx: number) => (
                      <li key={idx}>{req}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* High-Yield ATS Keywords extracted from Advert */}
              {extractedData.extractedKeywords && extractedData.extractedKeywords.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs uppercase font-bold tracking-wider text-slate-500 dark:text-slate-400">
                      Extracted ATS Keywords
                    </h4>
                    <span className="text-[11px] text-slate-400">Click any keyword to add to resume skills</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {extractedData.extractedKeywords.map((kw: string, idx: number) => {
                      const currentTech = Array.isArray(resume?.skills?.technical) ? resume.skills.technical : [];
                      const isPresent = currentTech.some(
                        (s) => String(s).toLowerCase() === String(kw).toLowerCase()
                      );
                      return (
                        <button
                          key={idx}
                          onClick={() => handleAddKeywordToSkills(kw)}
                          className={`text-xs px-2.5 py-1 rounded-md font-medium transition-colors flex items-center gap-1.5 ${
                            isPresent
                              ? 'bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                              : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          {isPresent ? (
                            <Check className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <Plus className="w-3 h-3 text-slate-500" />
                          )}
                          <span>{kw}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-900">
          <span className="text-xs text-slate-500">
            {targetJob.title ? `Current Target: ${targetJob.title} @ ${targetJob.company}` : 'No advert uploaded'}
          </span>
          <button
            onClick={onClose}
            className="px-2 sm:px-3 py-1.5 text-[11px] font-bold text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 rounded-md transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
