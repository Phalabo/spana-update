import type { ChatMessage, ChatOption, ResumeData } from '../types/resume';
import { isResumeCompleted } from './matchingEngine';

export interface CvSectionStatus {
  id:
    | 'personal'
    | 'contact'
    | 'languages'
    | 'education'
    | 'experience'
    | 'skills'
    | 'tools'
    | 'certifications'
    | 'registrations'
    | 'references'
    | 'summary';
  label: string;
  isSaved: boolean;
  isCore: boolean;
  summaryText?: string;
}

export interface CvProgressSummary {
  hasSavedData: boolean;
  firstName: string;
  savedSections: CvSectionStatus[];
  missingCoreSections: CvSectionStatus[];
  missingAllSections: CvSectionStatus[];
  isComplete: boolean;
}

export function analyzeCvProgress(resume?: ResumeData | null): CvProgressSummary {
  const p = resume?.personalInfo || ({} as ResumeData['personalInfo']);
  const fullName = String(p?.fullName || '').trim();
  const firstName = fullName ? fullName.split(/\s+/)[0] : '';

  const edus = Array.isArray(resume?.education) ? resume.education : [];
  const exps = Array.isArray(resume?.experience) ? resume.experience : [];
  const langs = Array.isArray(resume?.languages) ? resume.languages : [];
  const dedicatedAptitudes = Array.isArray(resume?.aptitudes) ? resume.aptitudes : [];
  const techSkills = Array.isArray(resume?.skills?.technical) ? resume.skills.technical : [];
  const softSkills = Array.isArray(resume?.skills?.soft) ? resume.skills.soft : [];
  const toolSkills = Array.isArray(resume?.skills?.tools) ? resume.skills.tools : [];
  const certTools = Array.isArray(resume?.certificationsTools) ? resume.certificationsTools : [];
  const certWorkplace = Array.isArray(resume?.certificationsWorkplace) ? resume.certificationsWorkplace : [];
  const certGeneral = Array.isArray(resume?.certificationsGeneral) ? resume.certificationsGeneral : [];
  const certLegacy = Array.isArray(resume?.certifications) ? resume.certifications : [];
  const profRegs = Array.isArray(resume?.professionalRegistrations) ? resume.professionalRegistrations : [];
  const refs = Array.isArray(resume?.characterReferences) ? resume.characterReferences : [];

  const combinedAptitudes = Array.from(new Set([...dedicatedAptitudes, ...softSkills])).filter((s) =>
    String(s || '').trim()
  );
  const combinedTools = Array.from(
    new Set([...techSkills, ...toolSkills, ...certTools])
  ).filter((s) => String(s || '').trim());
  const combinedCerts = Array.from(
    new Set([...certLegacy, ...certWorkplace, ...certGeneral])
  ).filter((s) => String(s || '').trim());
  const combinedRegs = Array.from(new Set(profRegs)).filter((s) => String(s || '').trim());
  const summary = String(resume?.summary || '').trim();

  const hasPersonal = Boolean(
    fullName ||
      String(p?.title || '').trim() ||
      String(p?.idNumber || '').trim() ||
      String(p?.drivingLicense || '').trim()
  );
  const hasContact = Boolean(
    String(p?.email || '').trim() ||
      String(p?.phone || '').trim() ||
      String(p?.city || '').trim() ||
      String(p?.location || '').trim()
  );
  const hasCompleteContact = Boolean(String(p?.email || '').trim() && String(p?.phone || '').trim());

  const sections: CvSectionStatus[] = [
    {
      id: 'personal',
      label: 'Personal Details',
      isSaved: Boolean(fullName),
      isCore: true,
      summaryText: fullName || String(p?.title || '').trim() || undefined,
    },
    {
      id: 'contact',
      label: 'Contact Details',
      isSaved: hasCompleteContact,
      isCore: true,
      summaryText: [p?.email, p?.phone].filter((x) => String(x || '').trim()).join(' · ') || undefined,
    },
    {
      id: 'languages',
      label: 'Languages',
      isSaved: langs.length > 0,
      isCore: true,
      summaryText: langs.length > 0 ? `${langs.length} saved` : undefined,
    },
    {
      id: 'education',
      label: 'Education',
      isSaved: edus.length > 0,
      isCore: true,
      summaryText: edus.length > 0 ? `${edus.length} saved` : undefined,
    },
    {
      id: 'experience',
      label: 'Work Experience',
      isSaved: exps.length > 0,
      isCore: true,
      summaryText: exps.length > 0 ? `${exps.length} saved` : undefined,
    },
    {
      id: 'skills',
      label: 'Aptitudes',
      isSaved: combinedAptitudes.length > 0,
      isCore: true,
      summaryText: combinedAptitudes.length > 0 ? `${combinedAptitudes.length} saved` : undefined,
    },
    {
      id: 'tools',
      label: 'Workplace Tools',
      isSaved: combinedTools.length > 0,
      isCore: false,
      summaryText: combinedTools.length > 0 ? `${combinedTools.length} saved` : undefined,
    },
    {
      id: 'certifications',
      label: 'Certifications',
      isSaved: combinedCerts.length > 0,
      isCore: false,
      summaryText: combinedCerts.length > 0 ? `${combinedCerts.length} saved` : undefined,
    },
    {
      id: 'registrations',
      label: 'Professional Registrations',
      isSaved: combinedRegs.length > 0,
      isCore: false,
      summaryText: combinedRegs.length > 0 ? `${combinedRegs.length} saved` : undefined,
    },
    {
      id: 'references',
      label: 'References',
      isSaved: refs.length > 0,
      isCore: false,
      summaryText: refs.length > 0 ? `${refs.length} saved` : undefined,
    },
    {
      id: 'summary',
      label: 'Career Summary',
      isSaved: Boolean(summary),
      isCore: true,
      summaryText: summary ? 'Saved' : undefined,
    },
  ];

  const savedSections = sections.filter(
    (s) => s.isSaved || (s.id === 'personal' && hasPersonal) || (s.id === 'contact' && hasContact)
  );
  const missingCoreSections = sections.filter((s) => s.isCore && !s.isSaved);
  const missingAllSections = sections.filter((s) => !s.isSaved);
  const hasSavedData = savedSections.length > 0;
  const isComplete = Boolean(resume && isResumeCompleted(resume));

  return {
    hasSavedData,
    firstName,
    savedSections,
    missingCoreSections,
    missingAllSections,
    isComplete,
  };
}

export function buildSavedProgressGreeting(
  resume: ResumeData,
  opts?: { source?: 'cookie' | 'account' }
): ChatMessage {
  const analysis = analyzeCvProgress(resume);
  const ts = Date.now();
  const savedNames = analysis.savedSections.map((s) => s.label);
  const savedPreview =
    savedNames.length > 5
      ? `${savedNames.slice(0, 5).join(', ')} (+${savedNames.length - 5} more)`
      : savedNames.join(', ');

  const missingNames = analysis.missingCoreSections.map((s) => s.label);
  const missingPreview =
    missingNames.length > 4
      ? `${missingNames.slice(0, 4).join(', ')} (+${missingNames.length - 4} more)`
      : missingNames.join(', ');

  const sourceHint = opts?.source === 'account' ? ' from your account' : '';
  const namePart = analysis.firstName ? `, ${analysis.firstName}` : '';

  let text: string;
  if (analysis.missingCoreSections.length > 0) {
    text = `Welcome back${namePart}! I found your saved CV progress${sourceHint} (${savedPreview}). You still have missing sections (${missingPreview}) — would you like to fill in the missing sections or edit a section?`;
  } else {
    text = `Welcome back${namePart}! Your saved CV${sourceHint} is already filled in (${savedPreview}). Would you like to edit a certain section, review it in the Form, or Preview & Download?`;
  }

  const options: ChatOption[] = [];
  if (analysis.missingCoreSections.length > 0) {
    options.push({
      id: `opt-wb-fill-${ts}`,
      label: 'Fill Missing Sections',
      action: 'custom',
      value: 'Please help me fill in the missing sections of my CV.',
    });
  }
  options.push({
    id: `opt-wb-edit-${ts}`,
    label: 'Edit a Section',
    action: 'custom',
    value: 'I want to edit a specific section of my CV.',
  });
  options.push({
    id: `opt-wb-form-${ts}`,
    label: 'Use Form',
    action: 'open_form',
    value: 'Open Form',
  });
  if (analysis.isComplete) {
    options.push({
      id: `opt-wb-preview-${ts}`,
      label: 'Preview & Download',
      action: 'open_preview',
      value: 'Open Preview',
    });
  }

  return {
    id: `msg-welcome-back-${ts}`,
    sender: 'assistant',
    text,
    timestamp: ts,
    questionCode: 'Q_WELCOME_BACK',
    options,
  };
}
