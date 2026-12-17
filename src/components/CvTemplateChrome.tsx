import React from 'react';
import { ResumeData, TemplateId } from '../types/resume';
import { splitFirstAndLastName } from '../utils/avatarUtils';
import { Phone, Mail, MapPin } from 'lucide-react';
import {
  A4_PAGE_HEIGHT_PX,
  A4_PAGE_WIDTH_PX,
  CONTINUATION_HEADER_HEIGHT_PX,
  CONTINUED_BAND_HEIGHT_PX,
  ContinuedSectionBadge,
} from '../utils/cvPagination';

const GEOMETRIC_PATTERN_SVG = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='48' height='48' viewBox='0 0 48 48'%3E%3Cg fill='none' stroke='%23ffffff' stroke-opacity='0.09' stroke-width='1.1'%3E%3Cpath d='M0 12 L12 0 L24 12 L12 24 Z M24 12 L36 0 L48 12 L36 24 Z M0 36 L12 24 L24 36 L12 48 Z M24 36 L36 24 L48 36 L36 48 Z'/%3E%3Cpath d='M6 12 L12 6 L18 12 L12 18 Z M30 12 L36 6 L42 12 L36 18 Z M6 36 L12 30 L18 36 L12 42 Z M30 36 L36 30 L42 36 L36 42 Z'/%3E%3C/g%3E%3C/svg%3E")`;

export const CvPageBackdrop: React.FC<{ template: TemplateId; isContinuation?: boolean }> = ({
  template,
}) => {
  if (template === 'geometric-dark') {
    return (
      <div
        aria-hidden="true"
        className="absolute inset-0 w-full h-full grid grid-cols-12 pointer-events-none select-none z-0"
      >
        <div
          className="col-span-4 h-full"
          style={{
            backgroundColor: '#1a1b1d',
            backgroundImage: GEOMETRIC_PATTERN_SVG,
          }}
        />
        <div className="col-span-8 h-full bg-white" />
      </div>
    );
  }

  if (template === 'amber-ribbon') {
    return (
      <div
        aria-hidden="true"
        className="absolute inset-0 w-full h-full grid grid-cols-12 pointer-events-none select-none z-0"
      >
        <div className="col-span-4 h-full bg-[#2d2e30] relative">
          <div className="absolute left-[29px] top-0 bottom-4 w-px bg-[#f2a900]/45" />
        </div>
        <div className="col-span-8 h-full bg-[#f4f4f5] relative">
          <div className="absolute left-[38px] top-0 bottom-8 w-px bg-slate-400/70" />
        </div>
      </div>
    );
  }

  if (template === 'cyan-split') {
    return (
      <div
        aria-hidden="true"
        className="absolute inset-0 w-full h-full grid grid-cols-12 pointer-events-none select-none z-0"
      >
        <div className="col-span-5 h-full bg-[#262e38]" />
        <div className="col-span-7 h-full bg-[#f4f5f6]" />
      </div>
    );
  }

  if (template === 'spotlight-panel') {
    return (
      <div
        aria-hidden="true"
        className="absolute inset-0 w-full h-full grid grid-cols-12 pointer-events-none select-none z-0"
      >
        <div className="col-span-4 h-full bg-[#e6e6e6]" />
        <div className="col-span-8 h-full bg-white" />
      </div>
    );
  }

  if (template === 'navy-ribbon') {
    return (
      <div
        aria-hidden="true"
        className="absolute inset-0 w-full h-full grid grid-cols-12 pointer-events-none select-none z-0"
      >
        <div className="col-span-4 h-full bg-[#1b2131]" />
        <div className="col-span-8 h-full bg-[#f7f7f7]" />
      </div>
    );
  }

  if (template === 'framed-banner') {
    return (
      <div
        aria-hidden="true"
        className="absolute inset-0 w-full h-full bg-white px-6 pb-6 pt-[96px] pointer-events-none select-none z-0"
      >
        <div className="grid grid-cols-12 h-full">
          <div className="col-span-5 h-full bg-[#525659]" />
          <div className="col-span-7 h-full bg-white" />
        </div>
      </div>
    );
  }

  if (template === 'minimal-editorial') {
    return (
      <div
        aria-hidden="true"
        className="absolute inset-0 w-full h-full bg-white px-10 pb-8 pt-[96px] pointer-events-none select-none z-0"
      >
        <div className="grid grid-cols-12 h-full">
          <div className="col-span-4 h-full border-r border-slate-300" />
          <div className="col-span-8 h-full" />
        </div>
      </div>
    );
  }

  if (template === 'blue-ribbon') {
    return (
      <div
        aria-hidden="true"
        className="absolute inset-0 w-full h-full grid grid-cols-12 pointer-events-none select-none z-0"
      >
        <div className="col-span-4 h-full bg-[#e5e6e7]" />
        <div className="col-span-8 h-full bg-white" />
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      className="absolute inset-0 w-full h-full bg-[#f5f6f4] pointer-events-none select-none z-0"
    />
  );
};

export const CvPageFooterOverlay: React.FC<{ template: TemplateId }> = ({ template }) => {
  if (template === 'nordic-framed') {
    return (
      <div
        aria-hidden="true"
        className="absolute bottom-0 left-0 right-0 h-4 bg-[#9bc472] pointer-events-none z-10"
      />
    );
  }

  if (template === 'blue-ribbon') {
    return (
      <div
        aria-hidden="true"
        className="absolute bottom-0 left-0 right-0 grid grid-cols-12 pointer-events-none z-10"
      >
        <div className="col-span-4 h-3 bg-[#0886c9]" />
      </div>
    );
  }

  if (template === 'amber-ribbon') {
    return (
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden="true"
        className="absolute bottom-0 right-0 w-24 h-24 pointer-events-none z-10"
      >
        <polygon points="100,0 100,100 0,100" fill="#f2a900" />
      </svg>
    );
  }

  return null;
};

export const CvContinuationHeader: React.FC<{
  template: TemplateId;
  resume: ResumeData;
}> = ({ template, resume }) => {
  const pInfo = resume?.personalInfo || ({} as ResumeData['personalInfo']);
  const fullName = (pInfo.fullName || '').trim();
  const title = (pInfo.title || '').trim();
  const { first: firstNamePart, rest: surnamePart } = splitFirstAndLastName(fullName);

  if (template === 'geometric-dark') {
    return (
      <div
        style={{ width: `${A4_PAGE_WIDTH_PX}px`, height: `${CONTINUATION_HEADER_HEIGHT_PX}px` }}
        className="grid grid-cols-12 shrink-0 overflow-hidden font-sans relative z-10"
      >
        <div className="col-span-4 bg-[#2c2d30] px-7 flex flex-col justify-center">
          <div className="text-xs font-bold uppercase tracking-[0.2em] text-[#b3a59c]">
            Curriculum Vitae
          </div>
        </div>
        <div className="col-span-8 bg-white px-9 flex flex-col justify-center">
          <div className="border-b border-[#b3a59c]/60 pb-3">
            {fullName && (
              <div className="text-[28px] font-bold tracking-tight leading-none text-[#b3a59c] truncate">
                {fullName}
              </div>
            )}
            {title && (
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-500 mt-1.5 truncate">
                {title}
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (template === 'amber-ribbon') {
    return (
      <div
        style={{ width: `${A4_PAGE_WIDTH_PX}px`, height: `${CONTINUATION_HEADER_HEIGHT_PX}px` }}
        className="grid grid-cols-12 shrink-0 overflow-hidden font-sans relative z-10"
      >
        <div className="col-span-4 bg-[#2d2e30] relative">
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
            className="absolute top-0 left-0 w-16 h-16 pointer-events-none"
          >
            <polygon points="0,0 100,0 0,100" fill="#f2a900" />
          </svg>
          <div className="absolute left-[29px] top-12 bottom-0 w-px bg-[#f2a900]/45" />
        </div>
        <div className="col-span-8 bg-[#f4f4f5] relative flex items-center">
          <div className="absolute left-[38px] top-0 bottom-0 w-px bg-slate-400/70" />
          <div className="relative w-full bg-[#e6e7e8] py-3.5 pl-14 pr-8">
            <div className="absolute left-[34px] top-3 bottom-3 w-2 rounded-full bg-[#f2a900]" />
            {fullName && (
              <div className="text-2xl font-black uppercase tracking-wide leading-tight truncate">
                <span className="text-[#2d2e30]">{firstNamePart} </span>
                <span className="text-[#f2a900]">{surnamePart}</span>
              </div>
            )}
            {title && (
              <p className="text-[11px] font-medium uppercase tracking-[0.2em] text-slate-600 mt-0.5 truncate">
                {title}
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (template === 'cyan-split') {
    return (
      <div
        style={{ width: `${A4_PAGE_WIDTH_PX}px`, height: `${CONTINUATION_HEADER_HEIGHT_PX}px` }}
        className="grid grid-cols-12 shrink-0 overflow-hidden font-sans relative z-10"
      >
        <div className="col-span-5 bg-[#262e38] px-6 flex flex-col justify-center">
          <div className="pb-2.5 border-b border-[#00a8c6]/40">
            {fullName && (
              <div className="text-[21px] font-black uppercase tracking-wide text-white leading-tight truncate">
                {fullName}
              </div>
            )}
            {title && (
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.18em] text-[#00a8c6] mt-1 truncate">
                {title}
              </p>
            )}
          </div>
        </div>
        <div className="col-span-7 bg-[#f4f5f6] px-7 flex items-center justify-end">
          <span className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-slate-400">
            Curriculum Vitae
          </span>
        </div>
      </div>
    );
  }

  if (template === 'spotlight-panel') {
    return (
      <div
        style={{ width: `${A4_PAGE_WIDTH_PX}px`, height: `${CONTINUATION_HEADER_HEIGHT_PX}px` }}
        className="grid grid-cols-12 shrink-0 overflow-hidden font-sans relative z-10"
      >
        <div className="col-span-4 bg-[#1e1e1e] px-5 flex items-center justify-center">
          <div className="bg-[#f4c41c] text-[#1e1e1e] text-[10.5px] font-extrabold uppercase tracking-[0.18em] py-1.5 px-3 text-center w-full truncate">
            {title || 'Curriculum Vitae'}
          </div>
        </div>
        <div className="col-span-8 bg-[#e4e4e4] px-8 flex flex-col justify-center">
          {fullName && (
            <div className="text-[26px] tracking-tight leading-tight truncate">
              <span className="font-black text-[#1e2430]">{firstNamePart} </span>
              <span className="font-light text-[#1e2430]">{surnamePart}</span>
            </div>
          )}
          {title && (
            <span className="inline-block mt-1.5 px-3 py-0.5 rounded-full bg-[#f4c41c] text-[9.5px] font-bold uppercase tracking-widest text-[#1e1e1e] w-fit max-w-full truncate">
              {title}
            </span>
          )}
        </div>
      </div>
    );
  }

  if (template === 'navy-ribbon') {
    return (
      <div
        style={{ width: `${A4_PAGE_WIDTH_PX}px`, height: `${CONTINUATION_HEADER_HEIGHT_PX}px` }}
        className="grid grid-cols-12 shrink-0 overflow-hidden font-sans relative z-10"
      >
        <div className="col-span-4 bg-[#1b2131] flex items-center">
          <div className="bg-[#252c40] flex items-center gap-3 py-2 pr-4 w-full">
            <span className="w-2.5 h-5 bg-[#f2c21a] shrink-0" />
            <span className="text-[10.5px] font-bold uppercase tracking-[0.18em] text-white truncate">
              Curriculum Vitae
            </span>
          </div>
        </div>
        <div className="col-span-8 bg-[#f7f7f7] flex items-center py-2.5">
          <div className="w-full h-full bg-[#e5e6e7] flex items-stretch">
            <div className="w-2.5 bg-[#f2c21a] shrink-0" />
            <div className="px-7 flex flex-col justify-center min-w-0">
              {fullName && (
                <div className="text-2xl uppercase tracking-[0.16em] leading-tight truncate">
                  <span className="font-black text-[#1b2131]">{firstNamePart} </span>
                  <span className="font-normal text-[#1b2131]">{surnamePart}</span>
                </div>
              )}
              {title && (
                <p className="text-[10.5px] uppercase tracking-[0.2em] text-slate-600 mt-1 truncate">
                  {title}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (template === 'framed-banner') {
    return (
      <div
        style={{ width: `${A4_PAGE_WIDTH_PX}px`, height: `${CONTINUATION_HEADER_HEIGHT_PX}px` }}
        className="bg-white px-6 pt-4 pb-2 shrink-0 overflow-hidden font-sans relative z-10"
      >
        <div className="h-full border-[1.5px] border-[#3898d4] px-5 py-2 flex items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            {fullName && (
              <div className="text-xl font-black uppercase text-[#3898d4] leading-tight truncate">
                {fullName}
              </div>
            )}
            {title && (
              <p className="text-[10.5px] font-bold uppercase tracking-wider text-slate-700 mt-0.5 truncate">
                {title}
              </p>
            )}
            <div className="flex items-center gap-1.5 pt-1">
              <span className="w-3.5 h-2 rounded-xs bg-[#3898d4]" />
              <span className="w-3.5 h-2 rounded-xs bg-[#3898d4]" />
              <span className="w-3.5 h-2 rounded-xs bg-[#3898d4]" />
            </div>
          </div>
          <div className="text-[10px] text-slate-700 space-y-0.5 text-right shrink-0 max-w-[230px]">
            {pInfo.phone && <p className="truncate">{pInfo.phone}</p>}
            {pInfo.email && <p className="truncate">{pInfo.email}</p>}
            {pInfo.location && <p className="truncate text-slate-500">{pInfo.location}</p>}
          </div>
        </div>
      </div>
    );
  }

  if (template === 'minimal-editorial') {
    return (
      <div
        style={{ width: `${A4_PAGE_WIDTH_PX}px`, height: `${CONTINUATION_HEADER_HEIGHT_PX}px` }}
        className="bg-white px-10 pt-5 pb-2 shrink-0 overflow-hidden font-sans relative z-10"
      >
        <div className="h-full flex items-center justify-between gap-4 pb-2.5 border-b border-slate-300">
          <div className="min-w-0">
            {fullName && (
              <div className="text-[26px] tracking-tight leading-none uppercase truncate">
                <span className="font-extrabold text-slate-900">{firstNamePart} </span>
                <span className="font-light text-slate-400">{surnamePart}</span>
              </div>
            )}
            {title && (
              <p className="text-[10.5px] font-medium uppercase tracking-[0.22em] text-slate-600 mt-1.5 truncate">
                {title}
              </p>
            )}
          </div>
          <div className="space-y-1 text-[10px] text-slate-700 text-right shrink-0">
            {pInfo.phone && (
              <div className="flex items-center justify-end gap-2">
                <span>{pInfo.phone}</span>
                <span className="w-3.5 h-3.5 bg-slate-900 text-white flex items-center justify-center rounded-[2px]">
                  <Phone className="w-2 h-2" />
                </span>
              </div>
            )}
            {pInfo.email && (
              <div className="flex items-center justify-end gap-2">
                <span className="truncate max-w-[180px]">{pInfo.email}</span>
                <span className="w-3.5 h-3.5 bg-slate-900 text-white flex items-center justify-center rounded-[2px]">
                  <Mail className="w-2 h-2" />
                </span>
              </div>
            )}
            {pInfo.location && (
              <div className="flex items-center justify-end gap-2">
                <span className="truncate max-w-[180px]">{pInfo.location}</span>
                <span className="w-3.5 h-3.5 bg-slate-900 text-white flex items-center justify-center rounded-[2px]">
                  <MapPin className="w-2 h-2" />
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (template === 'blue-ribbon') {
    return (
      <div
        style={{ width: `${A4_PAGE_WIDTH_PX}px`, height: `${CONTINUATION_HEADER_HEIGHT_PX}px` }}
        className="grid grid-cols-12 shrink-0 overflow-hidden font-sans relative z-10"
      >
        <div className="col-span-4 flex flex-col h-full">
          <div className="h-2 bg-[#0886c9] shrink-0" />
          <div className="bg-[#0886c9] px-5 py-2 text-white flex-1 flex flex-col justify-center">
            {fullName && (
              <div className="text-[20px] font-black uppercase tracking-wide leading-tight truncate">
                <span className="text-slate-950">{firstNamePart} </span>
                <span className="text-white">{surnamePart}</span>
              </div>
            )}
            {title && (
              <p className="text-[11px] text-sky-100 mt-1 flex items-center gap-2 truncate">
                <span className="truncate">{title}</span>
                <span className="h-px bg-white/70 flex-1 shrink-0 min-w-[16px]" />
              </p>
            )}
          </div>
        </div>
        <div className="col-span-8 bg-white px-7 flex items-center justify-end">
          <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">
            Curriculum Vitae
          </span>
        </div>
      </div>
    );
  }

  // nordic-framed
  return (
    <div
      style={{ width: `${A4_PAGE_WIDTH_PX}px`, height: `${CONTINUATION_HEADER_HEIGHT_PX}px` }}
      className="bg-[#f5f6f4] px-8 pt-4 pb-2 shrink-0 overflow-hidden font-sans relative z-10"
    >
      <div className="h-full border-[1.5px] border-[#454942] px-6 py-2 flex flex-col items-center justify-center text-center">
        {fullName && (
          <div className="text-[26px] uppercase tracking-[0.14em] leading-tight truncate max-w-full">
            <span className="font-bold text-[#3a3e37]">{firstNamePart} </span>
            <span className="font-light text-[#4e534a]">{surnamePart}</span>
          </div>
        )}
        {title && (
          <p className="text-[11px] uppercase tracking-[0.18em] text-[#5c6158] mt-1 truncate max-w-full">
            {title}
          </p>
        )}
      </div>
    </div>
  );
};

export const CvContinuedSectionsRow: React.FC<{
  template: TemplateId;
  continuedSections: ContinuedSectionBadge[];
}> = ({ template, continuedSections }) => {
  if (!continuedSections.length) return null;

  const getHeadingAccent = (sec: ContinuedSectionBadge) => {
    if (sec.isDarkColumn) {
      return 'text-white/95';
    }
    if (template === 'framed-banner') return 'text-[#3898d4]';
    if (template === 'navy-ribbon') return 'text-[#1b2131]';
    if (template === 'nordic-framed') return 'text-[#3a3e37]';
    return 'text-slate-900';
  };

  return (
    <div
      style={{ width: `${A4_PAGE_WIDTH_PX}px`, height: `${CONTINUED_BAND_HEIGHT_PX}px` }}
      className="relative shrink-0 z-10 bg-transparent"
    >
      {continuedSections.map((sec, sIdx) => (
        <div
          key={`${sec.title}-${sIdx}`}
          style={{ left: `${sec.leftPx}px`, width: `${sec.widthPx}px` }}
          className={`absolute top-0 bottom-0 flex items-end pb-1 px-2 text-[11px] font-extrabold uppercase tracking-wider truncate ${getHeadingAccent(sec)}`}
        >
          {template === 'navy-ribbon' && !sec.isDarkColumn && (
            <span className="w-2 h-3.5 bg-[#f2c21a] mr-2 shrink-0 inline-block" />
          )}
          <span className="truncate">{sec.title} (Continued)</span>
        </div>
      ))}
    </div>
  );
};

export const CV_PAGE_DIMENSIONS = {
  width: A4_PAGE_WIDTH_PX,
  height: A4_PAGE_HEIGHT_PX,
};
