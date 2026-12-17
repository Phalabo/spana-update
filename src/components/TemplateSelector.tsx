import React from 'react';
import { TemplateId, AccentColor } from '../types/resume';
import { Check, Layout } from 'lucide-react';

interface TemplateSelectorProps {
  currentTemplate: TemplateId;
  onSelectTemplate: (template: TemplateId) => void;
  currentAccent: AccentColor;
  onSelectAccent: (accent: AccentColor) => void;
  onClose: () => void;
}

export const TEMPLATES: Array<{
  id: TemplateId;
  name: string;
  category: string;
  description: string;
  swatch: string;
  features: string[];
}> = [
  {
    id: 'geometric-dark',
    name: 'Geometric Dark',
    category: 'Patterned Sidebar',
    description: 'Dark chevron-patterned left sidebar paired with muted display typography, clear rules, and language proficiency bars.',
    swatch: '#1f2124',
    features: ['Geometric sidebar', 'Certifications & Skills', 'Language bars'],
  },
  {
    id: 'minimal-editorial',
    name: 'Minimal Editorial',
    category: 'Clean Monochrome',
    description: 'Spacious white editorial typography with thin hairlines, clean right-aligned icons, and crisp two-column education.',
    swatch: '#334155',
    features: ['High readability', 'Editorial hairlines', '2-col education'],
  },
  {
    id: 'nordic-framed',
    name: 'Nordic Framed',
    category: 'Sage Scandinavian',
    description: 'Boxed minimalist header paired with a sage-green vertical contact tab, sleek skill meters, and grounded footer bar.',
    swatch: '#9bc472',
    features: ['Boxed header', 'Sage contact strip', 'Scandinavian layout'],
  },
  {
    id: 'spotlight-panel',
    name: 'Spotlight Panel',
    category: 'Contrast Block',
    description: 'Split charcoal and silver sidebar with bold yellow role banner, pill date badges, and structured reference blocks.',
    swatch: '#f4c41c',
    features: ['Role spotlight', 'Yellow date pills', 'Expertise bars'],
  },
  {
    id: 'navy-ribbon',
    name: 'Navy Ribbon',
    category: 'Executive Gold',
    description: 'Deep navy sidebar with circular gold-ringed avatar, ribbon section bars, and two-column chronological work history.',
    swatch: '#1b2131',
    features: ['Gold-ring avatar', 'Two-col timeline', 'Navy contrast'],
  },
  {
    id: 'amber-ribbon',
    name: 'Amber Ribbon',
    category: 'Charcoal & Gold',
    description: 'Diagonal amber corner ribbons, arched photo frame, vertical timeline tracks with amber icons, and 2-column skill bars.',
    swatch: '#f2a900',
    features: ['Corner ribbons', 'Timeline badges', 'Arched avatar'],
  },
  {
    id: 'framed-banner',
    name: 'Framed Banner',
    category: 'Sky Blue Grid',
    description: 'Outlined sky-blue header banner with centered circular avatar, slider-dot skill bars, and vertical rotated date strips.',
    swatch: '#3898d4',
    features: ['Framed header', 'Slider skill bars', 'Vertical date strips'],
  },
  {
    id: 'cyan-split',
    name: 'Cyan Split',
    category: 'Vertical Name Rail',
    description: 'Slate-navy sidebar with rotated vertical name typography, cyan dot skill ratings, and crisp timeline experience tracks.',
    swatch: '#00a8c6',
    features: ['Vertical name rail', 'Dot skill ratings', 'Split canvas'],
  },
  {
    id: 'blue-ribbon',
    name: 'Blue Ribbon',
    category: 'Corporate Cyan',
    description: 'Double-framed portrait above a bright blue identity ribbon, black % skill bars, and radio-circle timeline connectors.',
    swatch: '#0886c9',
    features: ['Identity ribbon', 'Percentage bars', 'Circle timeline'],
  },
];

export const TemplateSelector: React.FC<TemplateSelectorProps> = ({
  currentTemplate,
  onSelectTemplate,
  onClose,
}) => {
  const cardRefs = React.useRef<Record<string, HTMLButtonElement | null>>({});

  React.useEffect(() => {
    const el = cardRefs.current[currentTemplate];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
    }
  }, [currentTemplate]);

  return (
    <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 p-4 sm:p-6 animate-fadeIn">
      <div className="max-w-7xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Layout className="w-4 h-4 text-blue-600" />
              <span>Professional CV Templates (9)</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Centered on your active template. Clean text-first A4 layouts with optional profile image toggled off by default.
            </p>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-auto">
            <button
              type="button"
              onClick={onClose}
              className="text-[11px] font-bold px-2 sm:px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1 shadow-xs"
            >
              <span>Continue with {TEMPLATES.find((t) => t.id === currentTemplate)?.name || 'Selected'} →</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="text-[11px] font-bold px-2 sm:px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-md cursor-pointer whitespace-nowrap shrink-0"
            >
              Done
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {TEMPLATES.map((tmpl) => {
            const isSelected = currentTemplate === tmpl.id;
            return (
              <button
                key={tmpl.id}
                type="button"
                ref={(el) => {
                  cardRefs.current[tmpl.id] = el;
                }}
                onClick={() => onSelectTemplate(tmpl.id)}
                className={`text-left p-3.5 rounded-xl border transition-all flex flex-col justify-between cursor-pointer ${
                  isSelected
                    ? 'border-slate-900 dark:border-white bg-slate-50/80 dark:bg-slate-800/80 shadow-xs ring-2 ring-emerald-500/70'
                    : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-slate-900'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-3 h-3 rounded-xs shrink-0 border border-black/10"
                        style={{ backgroundColor: tmpl.swatch }}
                      />
                      <span className="text-xs font-bold text-slate-900 dark:text-white">
                        {tmpl.name}
                      </span>
                    </div>
                    {isSelected && (
                      <span className="w-4 h-4 rounded-full bg-emerald-600 text-white flex items-center justify-center">
                        <Check className="w-2.5 h-2.5" />
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold block mb-2">
                    {tmpl.category}
                  </span>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-normal line-clamp-2">
                    {tmpl.description}
                  </p>
                </div>

                <div className="flex flex-wrap gap-1 mt-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                  {tmpl.features.map((feat, fIdx) => (
                    <span key={fIdx} className="text-[10px] text-slate-500 dark:text-slate-400">
                      • {feat}
                    </span>
                  ))}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
