export type SaInstitutionTypeKey =
  | 'High School'
  | 'Tertiary'
  | 'University'
  | 'Post Graduate';

export interface SaSubjectCatalogEntry {
  name: string;
  institutionType: SaInstitutionTypeKey;
  category: string;
  aliases?: string[];
}

export function normalizeInstitutionTypeKey(raw?: string): SaInstitutionTypeKey {
  const s = (raw || '').toLowerCase().trim();
  if (s.includes('high') || s.includes('school') || s.includes('matric') || s.includes('nsc')) {
    return 'High School';
  }
  if (
    s.includes('post') ||
    s.includes('honours') ||
    s.includes('hons') ||
    s.includes('master') ||
    s.includes('mba') ||
    s.includes('phd') ||
    s.includes('pgdip')
  ) {
    return 'Post Graduate';
  }
  if (s.includes('tertiary') || s.includes('college') || s.includes('tvet') || s.includes('nated') || s.includes('ncv')) {
    return 'Tertiary';
  }
  return 'University';
}

export const SA_SUBJECTS_MODULES_CATALOG: Record<SaInstitutionTypeKey, SaSubjectCatalogEntry[]> = {
  'High School': [
    // Official South African Languages
    { name: 'English Home Language', institutionType: 'High School', category: 'Languages' },
    { name: 'English First Additional Language', institutionType: 'High School', category: 'Languages' },
    { name: 'Afrikaans Home Language', institutionType: 'High School', category: 'Languages' },
    { name: 'Afrikaans First Additional Language', institutionType: 'High School', category: 'Languages' },
    { name: 'isiZulu Home Language', institutionType: 'High School', category: 'Languages' },
    { name: 'isiZulu First Additional Language', institutionType: 'High School', category: 'Languages' },
    { name: 'isiXhosa Home Language', institutionType: 'High School', category: 'Languages' },
    { name: 'isiXhosa First Additional Language', institutionType: 'High School', category: 'Languages' },
    { name: 'Sepedi Home Language', institutionType: 'High School', category: 'Languages' },
    { name: 'Sepedi First Additional Language', institutionType: 'High School', category: 'Languages' },
    { name: 'Setswana Home Language', institutionType: 'High School', category: 'Languages' },
    { name: 'Setswana First Additional Language', institutionType: 'High School', category: 'Languages' },
    { name: 'Sesotho Home Language', institutionType: 'High School', category: 'Languages' },
    { name: 'Sesotho First Additional Language', institutionType: 'High School', category: 'Languages' },
    { name: 'Xitsonga Home Language', institutionType: 'High School', category: 'Languages' },
    { name: 'Xitsonga First Additional Language', institutionType: 'High School', category: 'Languages' },
    { name: 'Siswati Home Language', institutionType: 'High School', category: 'Languages' },
    { name: 'Tshivenda Home Language', institutionType: 'High School', category: 'Languages' },
    { name: 'isiNdebele Home Language', institutionType: 'High School', category: 'Languages' },
    { name: 'South African Sign Language (SASL)', institutionType: 'High School', category: 'Languages' },
    // Mathematics & Sciences
    { name: 'Mathematics', institutionType: 'High School', category: 'Mathematics & Science', aliases: ['Maths', 'Pure Maths'] },
    { name: 'Mathematical Literacy', institutionType: 'High School', category: 'Mathematics & Science', aliases: ['Maths Lit'] },
    { name: 'Technical Mathematics', institutionType: 'High School', category: 'Mathematics & Science' },
    { name: 'Physical Sciences', institutionType: 'High School', category: 'Mathematics & Science', aliases: ['Physics', 'Chemistry'] },
    { name: 'Technical Sciences', institutionType: 'High School', category: 'Mathematics & Science' },
    { name: 'Life Sciences', institutionType: 'High School', category: 'Mathematics & Science', aliases: ['Biology'] },
    { name: 'Marine Sciences', institutionType: 'High School', category: 'Mathematics & Science' },
    // Commerce
    { name: 'Accounting', institutionType: 'High School', category: 'Commerce' },
    { name: 'Business Studies', institutionType: 'High School', category: 'Commerce' },
    { name: 'Economics', institutionType: 'High School', category: 'Commerce' },
    // Technology & Engineering
    { name: 'Information Technology (IT)', institutionType: 'High School', category: 'Technology' },
    { name: 'Computer Applications Technology (CAT)', institutionType: 'High School', category: 'Technology' },
    { name: 'Engineering Graphics and Design (EGD)', institutionType: 'High School', category: 'Technology' },
    { name: 'Civil Technology', institutionType: 'High School', category: 'Technology' },
    { name: 'Electrical Technology', institutionType: 'High School', category: 'Technology' },
    { name: 'Mechanical Technology', institutionType: 'High School', category: 'Technology' },
    // Humanities, Agriculture & Services
    { name: 'Geography', institutionType: 'High School', category: 'Humanities' },
    { name: 'History', institutionType: 'High School', category: 'Humanities' },
    { name: 'Religion Studies', institutionType: 'High School', category: 'Humanities' },
    { name: 'Life Orientation', institutionType: 'High School', category: 'Core CAPS' },
    { name: 'Agricultural Sciences', institutionType: 'High School', category: 'Agriculture' },
    { name: 'Agricultural Management Practices', institutionType: 'High School', category: 'Agriculture' },
    { name: 'Agricultural Technology', institutionType: 'High School', category: 'Agriculture' },
    { name: 'Tourism', institutionType: 'High School', category: 'Services' },
    { name: 'Hospitality Studies', institutionType: 'High School', category: 'Services' },
    { name: 'Consumer Studies', institutionType: 'High School', category: 'Services' },
    { name: 'Visual Arts', institutionType: 'High School', category: 'Arts' },
    { name: 'Dramatic Arts', institutionType: 'High School', category: 'Arts' },
    { name: 'Design', institutionType: 'High School', category: 'Arts' },
    { name: 'Music', institutionType: 'High School', category: 'Arts' },
  ],
  Tertiary: [
    // DHET TVET NATED Engineering Studies (N1–N6)
    { name: 'Engineering Mathematics (N1–N6)', institutionType: 'Tertiary', category: 'TVET Engineering' },
    { name: 'Engineering Science (N1–N4)', institutionType: 'Tertiary', category: 'TVET Engineering' },
    { name: 'Electrical Trade Theory (N1–N3)', institutionType: 'Tertiary', category: 'TVET Engineering' },
    { name: 'Electrotechnics (N4–N6)', institutionType: 'Tertiary', category: 'TVET Engineering' },
    { name: 'Industrial Electronics (N1–N6)', institutionType: 'Tertiary', category: 'TVET Engineering' },
    { name: 'Power Machines (N5–N6)', institutionType: 'Tertiary', category: 'TVET Engineering' },
    { name: 'Mechanotechnics (N4–N6)', institutionType: 'Tertiary', category: 'TVET Engineering' },
    { name: 'Strength of Materials and Structures (N5–N6)', institutionType: 'Tertiary', category: 'TVET Engineering' },
    { name: 'Fluid Mechanics (N5–N6)', institutionType: 'Tertiary', category: 'TVET Engineering' },
    { name: 'Supervisory Management (N4–N6)', institutionType: 'Tertiary', category: 'TVET Engineering' },
    { name: 'Fitting and Machining Theory (N1–N3)', institutionType: 'Tertiary', category: 'TVET Engineering' },
    { name: 'Plating and Structural Steel Drawing (N1–N4)', institutionType: 'Tertiary', category: 'TVET Engineering' },
    { name: 'Mechanical Draughting (N4–N6)', institutionType: 'Tertiary', category: 'TVET Engineering' },
    { name: 'Motor Trade Theory (N1–N3)', institutionType: 'Tertiary', category: 'TVET Engineering' },
    { name: 'Diesel Trade Theory (N2–N3)', institutionType: 'Tertiary', category: 'TVET Engineering' },
    { name: 'Fault Finding and Protective Devices (N4–N6)', institutionType: 'Tertiary', category: 'TVET Engineering' },
    { name: 'Logic Systems (N2–N6)', institutionType: 'Tertiary', category: 'TVET Engineering' },
    { name: 'Building and Structural Construction (N4–N6)', institutionType: 'Tertiary', category: 'TVET Engineering' },
    { name: 'Quantity Surveying (N4–N6)', institutionType: 'Tertiary', category: 'TVET Engineering' },
    { name: 'Instrumentation Trade Theory', institutionType: 'Tertiary', category: 'TVET Engineering' },
    // DHET TVET Business, Public & Finance (N4–N6 & NCV) & ICB
    { name: 'Financial Accounting (N4–N6 / ICB)', institutionType: 'Tertiary', category: 'TVET Business & ICB' },
    { name: 'Cost and Management Accounting (N5–N6)', institutionType: 'Tertiary', category: 'TVET Business & ICB' },
    { name: 'Computerised Financial Systems (Sage Pastel)', institutionType: 'Tertiary', category: 'TVET Business & ICB' },
    { name: 'Income Tax (N6 / ICB)', institutionType: 'Tertiary', category: 'TVET Business & ICB' },
    { name: 'Auditing and Internal Control', institutionType: 'Tertiary', category: 'TVET Business & ICB' },
    { name: 'Entrepreneurship and Business Management (N4–N6)', institutionType: 'Tertiary', category: 'TVET Business & ICB' },
    { name: 'Management Communication (N4)', institutionType: 'Tertiary', category: 'TVET Business & ICB' },
    { name: 'Office Practice (N4–N6)', institutionType: 'Tertiary', category: 'TVET Business & ICB' },
    { name: 'Information Processing (N4–N6)', institutionType: 'Tertiary', category: 'TVET Business & ICB' },
    { name: 'Public Administration (N4–N6)', institutionType: 'Tertiary', category: 'TVET Public Management' },
    { name: 'Municipal Administration (N5–N6)', institutionType: 'Tertiary', category: 'TVET Public Management' },
    { name: 'Public Finance (N5–N6)', institutionType: 'Tertiary', category: 'TVET Public Management' },
    { name: 'Public Law (N6)', institutionType: 'Tertiary', category: 'TVET Public Management' },
    { name: 'Personnel Management (N4–N6)', institutionType: 'Tertiary', category: 'TVET HR & Labour' },
    { name: 'Labour Relations (N5–N6)', institutionType: 'Tertiary', category: 'TVET HR & Labour' },
    { name: 'Personnel Training (N5–N6)', institutionType: 'Tertiary', category: 'TVET HR & Labour' },
    { name: 'Marketing Management (N4–N6)', institutionType: 'Tertiary', category: 'TVET Marketing' },
    { name: 'Sales Management (N5–N6)', institutionType: 'Tertiary', category: 'TVET Marketing' },
    { name: 'Marketing Research (N6)', institutionType: 'Tertiary', category: 'TVET Marketing' },
    { name: 'Hospitality and Catering Services', institutionType: 'Tertiary', category: 'TVET Hospitality' },
    { name: 'Educare Didactics and Child Health', institutionType: 'Tertiary', category: 'TVET Educare' },
    { name: 'Travel Office Procedures & Tourism', institutionType: 'Tertiary', category: 'TVET Tourism' },
    // QCTO, Trade & ICT College Modules
    { name: 'Systems Support & CompTIA A+ / Network+', institutionType: 'Tertiary', category: 'College ICT' },
    { name: 'End-User Computing (NQF 3)', institutionType: 'Tertiary', category: 'College ICT' },
    { name: 'Software Development Fundamentals (NQF 5)', institutionType: 'Tertiary', category: 'College ICT' },
    { name: 'Occupational Health & Safety (SAMTRAC / HIRA)', institutionType: 'Tertiary', category: 'Safety & QCTO' },
    { name: 'Supply Chain & Warehouse Operations (NQF 4–5)', institutionType: 'Tertiary', category: 'Logistics & QCTO' },
    { name: 'Freight & Fleet Logistics Management', institutionType: 'Tertiary', category: 'Logistics & QCTO' },
    { name: 'Retail Operations & POS Management', institutionType: 'Tertiary', category: 'Retail & QCTO' },
    { name: 'ICD-10 Clinical Coding & Medical Reception', institutionType: 'Tertiary', category: 'Healthcare College' },
    { name: 'Basic Pharmacist Assistant Practice (SAPC)', institutionType: 'Tertiary', category: 'Healthcare College' },
    { name: 'Fibre Optic Splicing & Working at Heights', institutionType: 'Tertiary', category: 'Trades & Telecoms' },
    { name: 'Red Seal Artisan Trade Preparation', institutionType: 'Tertiary', category: 'Trades & Telecoms' },
    // DHET NCV & Additional NATED Vocational Subjects
    { name: 'Applied Accounting (NCV Level 2–4)', institutionType: 'Tertiary', category: 'NCV Finance & Accounting' },
    { name: 'Financial Management (NCV / N4–N6)', institutionType: 'Tertiary', category: 'NCV Finance & Accounting' },
    { name: 'Economic Environment (NCV Level 2–4)', institutionType: 'Tertiary', category: 'NCV Finance & Accounting' },
    { name: 'New Venture Creation (NCV Level 2–4)', institutionType: 'Tertiary', category: 'NCV Business & Management' },
    { name: 'Engineering Fundamentals & Technology (NCV L2–L4)', institutionType: 'Tertiary', category: 'NCV Engineering' },
    { name: 'Electrical Systems and Construction (NCV L2–L4)', institutionType: 'Tertiary', category: 'NCV Engineering' },
    { name: 'Electrical Principles and Practice (NCV L2–L4)', institutionType: 'Tertiary', category: 'NCV Engineering' },
    { name: 'Workshop Practice & Engineering Fabrication (NCV)', institutionType: 'Tertiary', category: 'NCV Engineering' },
    { name: 'Automotive Repair and Maintenance (NCV L2–L4)', institutionType: 'Tertiary', category: 'NCV Engineering' },
    { name: 'Masonry, Concrete & Plumbing Construction (NCV)', institutionType: 'Tertiary', category: 'NCV Civil & Construction' },
    { name: 'Introduction to Systems Development (NCV L2–L4)', institutionType: 'Tertiary', category: 'NCV ICT' },
    { name: 'Principles of Computer Programming (NCV L3–L4)', institutionType: 'Tertiary', category: 'NCV ICT' },
    { name: 'Computer Hardware and Software (NCV L2–L4)', institutionType: 'Tertiary', category: 'NCV ICT' },
    { name: 'Office Data Processing (NCV Level 2–4)', institutionType: 'Tertiary', category: 'NCV Office Admin' },
    { name: 'Business Practice (NCV Level 2–4)', institutionType: 'Tertiary', category: 'NCV Office Admin' },
    { name: 'Freight Logistics & Transport Economics (NCV L2–L4)', institutionType: 'Tertiary', category: 'NCV Logistics' },
    { name: 'Introduction to Policing & Criminology (NCV Safety in Society)', institutionType: 'Tertiary', category: 'NCV Safety in Society' },
    { name: 'Plant & Animal Production (NCV Primary Agriculture)', institutionType: 'Tertiary', category: 'NCV Agriculture' },
    { name: 'Food Preparation & Client Services (NCV Hospitality)', institutionType: 'Tertiary', category: 'NCV Hospitality' },
    { name: 'Industrial Orientation & Trade Safety (N1–N3)', institutionType: 'Tertiary', category: 'TVET Engineering' },
    { name: 'Electrotechnology (N3)', institutionType: 'Tertiary', category: 'TVET Engineering' },
    { name: 'Industrial Instruments (N4–N6)', institutionType: 'Tertiary', category: 'TVET Engineering' },
    { name: 'Computer Practice (N4–N6)', institutionType: 'Tertiary', category: 'TVET Business & ICB' },
    { name: 'Communication & NATED Business Law (N4–N6)', institutionType: 'Tertiary', category: 'TVET Business & ICB' },
    { name: 'Sanitation, Cold Chain & Food Safety Practice', institutionType: 'Tertiary', category: 'Services & QCTO' },
  ],
  University: [
    // Commerce, Accounting, Finance & Economics
    { name: 'Financial Accounting (IFRS)', institutionType: 'University', category: 'Commerce & Accounting' },
    { name: 'Management Accounting & Finance', institutionType: 'University', category: 'Commerce & Accounting' },
    { name: 'Auditing and Assurance', institutionType: 'University', category: 'Commerce & Accounting' },
    { name: 'South African Taxation', institutionType: 'University', category: 'Commerce & Accounting' },
    { name: 'Corporate Finance', institutionType: 'University', category: 'Commerce & Accounting' },
    { name: 'Microeconomics', institutionType: 'University', category: 'Economics' },
    { name: 'Macroeconomics', institutionType: 'University', category: 'Economics' },
    { name: 'Econometrics & Quantitative Economics', institutionType: 'University', category: 'Economics' },
    { name: 'Business Statistics', institutionType: 'University', category: 'Commerce & Accounting' },
    { name: 'Supply Chain and Operations Management', institutionType: 'University', category: 'Operations' },
    { name: 'Strategic Management', institutionType: 'University', category: 'Management' },
    { name: 'Marketing Management & Consumer Behaviour', institutionType: 'University', category: 'Marketing' },
    { name: 'Human Resource Management', institutionType: 'University', category: 'HR & Psychology' },
    { name: 'Industrial and Organisational Psychology', institutionType: 'University', category: 'HR & Psychology' },
    { name: 'Employment Relations & Labour Law', institutionType: 'University', category: 'HR & Psychology' },
    // Law & Public Governance
    { name: 'Law of Contract', institutionType: 'University', category: 'Law' },
    { name: 'Constitutional Law', institutionType: 'University', category: 'Law' },
    { name: 'Commercial / Mercantile Law', institutionType: 'University', category: 'Law' },
    { name: 'South African Labour Law (LRA & BCEA)', institutionType: 'University', category: 'Law' },
    { name: 'Criminal Law and Procedure', institutionType: 'University', category: 'Law' },
    { name: 'Law of Delict', institutionType: 'University', category: 'Law' },
    { name: 'Administrative Law', institutionType: 'University', category: 'Law' },
    { name: 'Public Administration and Policy', institutionType: 'University', category: 'Public Sector' },
    { name: 'Municipal Financial Management (MFMA / PFMA)', institutionType: 'University', category: 'Public Sector' },
    // Computer Science, IT & Data
    { name: 'Data Structures and Algorithms', institutionType: 'University', category: 'Computing' },
    { name: 'Software Engineering', institutionType: 'University', category: 'Computing' },
    { name: 'Object-Oriented Programming (Java / C# / Python)', institutionType: 'University', category: 'Computing' },
    { name: 'Web & Mobile Application Development', institutionType: 'University', category: 'Computing' },
    { name: 'Database Management Systems (SQL)', institutionType: 'University', category: 'Computing' },
    { name: 'Computer Networks and Operating Systems', institutionType: 'University', category: 'Computing' },
    { name: 'Information Security & Cybersecurity', institutionType: 'University', category: 'Computing' },
    { name: 'Cloud Computing & Distributed Systems', institutionType: 'University', category: 'Computing' },
    { name: 'Data Science & Statistical Modelling', institutionType: 'University', category: 'Computing' },
    { name: 'Geographic Information Systems (GIS)', institutionType: 'University', category: 'Computing' },
    // Engineering & Built Environment
    { name: 'Engineering Mathematics & Calculus', institutionType: 'University', category: 'Engineering' },
    { name: 'Applied Mechanics & Statics', institutionType: 'University', category: 'Engineering' },
    { name: 'Thermodynamics & Heat Transfer', institutionType: 'University', category: 'Engineering' },
    { name: 'Electrical Circuits & Power Systems', institutionType: 'University', category: 'Engineering' },
    { name: 'Control Systems & Instrumentation', institutionType: 'University', category: 'Engineering' },
    { name: 'Structural Analysis and Concrete Design', institutionType: 'University', category: 'Engineering' },
    { name: 'Geotechnical Engineering & Hydrology', institutionType: 'University', category: 'Engineering' },
    { name: 'Metallurgy and Mineral Processing', institutionType: 'University', category: 'Mining & Metallurgy' },
    { name: 'Mine Planning, Ventilation & Rock Mechanics', institutionType: 'University', category: 'Mining & Metallurgy' },
    { name: 'Environmental Health & Safety Management', institutionType: 'University', category: 'SHEQ' },
    // Health Sciences & Education
    { name: 'Human Anatomy and Physiology', institutionType: 'University', category: 'Health Sciences' },
    { name: 'General Nursing Science (SANC)', institutionType: 'University', category: 'Health Sciences' },
    { name: 'Community Health & Primary Care Nursing', institutionType: 'University', category: 'Health Sciences' },
    { name: 'Pharmacology and Therapeutics', institutionType: 'University', category: 'Health Sciences' },
    { name: 'Curriculum Studies & Pedagogics', institutionType: 'University', category: 'Education' },
    { name: 'Educational Psychology', institutionType: 'University', category: 'Education' },
  ],
  'Post Graduate': [
    { name: 'Advanced Financial Accounting (CTA / IFRS)', institutionType: 'Post Graduate', category: 'CA(SA) & Finance' },
    { name: 'Advanced Auditing and Corporate Governance', institutionType: 'Post Graduate', category: 'CA(SA) & Finance' },
    { name: 'Advanced South African Taxation', institutionType: 'Post Graduate', category: 'CA(SA) & Finance' },
    { name: 'Strategic Financial Management (CIMA / CFA)', institutionType: 'Post Graduate', category: 'CA(SA) & Finance' },
    { name: 'Corporate Governance, Risk & King IV Compliance', institutionType: 'Post Graduate', category: 'Governance' },
    { name: 'Strategic Operations & P&L Leadership (MBA)', institutionType: 'Post Graduate', category: 'MBA & Leadership' },
    { name: 'Organisational Development & Change Management', institutionType: 'Post Graduate', category: 'MBA & Leadership' },
    { name: 'Psychometrics & Psychological Assessment (HPCSA)', institutionType: 'Post Graduate', category: 'Industrial Psychology' },
    { name: 'Advanced Labour Law & CCMA Dispute Resolution', institutionType: 'Post Graduate', category: 'Labour & Legal' },
    { name: 'Commercial Contract Drafting & Regulatory Law (POPIA/FICA)', institutionType: 'Post Graduate', category: 'Labour & Legal' },
    { name: 'Public Sector Financial Governance (PFMA / MFMA)', institutionType: 'Post Graduate', category: 'Public Policy' },
    { name: 'Enterprise Risk & Business Continuity Management', institutionType: 'Post Graduate', category: 'Governance' },
    { name: 'Advanced Software Architecture & Cloud Security', institutionType: 'Post Graduate', category: 'Computing Honours/MSc' },
    { name: 'Applied Machine Learning & AI Engineering', institutionType: 'Post Graduate', category: 'Computing Honours/MSc' },
    { name: 'Mine Health and Safety Act (MHSA) & GCC Governance', institutionType: 'Post Graduate', category: 'Mining & Engineering' },
    { name: 'Project and Programme Management (PMBOK / PRINCE2)', institutionType: 'Post Graduate', category: 'Project Management' },
    { name: 'Clinical Nursing Leadership & Health Systems Management', institutionType: 'Post Graduate', category: 'Health Sciences' },
    { name: 'Quantitative & Qualitative Research Methodology', institutionType: 'Post Graduate', category: 'Research' },
    { name: 'Masters Dissertation / Honours Research Project', institutionType: 'Post Graduate', category: 'Research' },
  ],
};

export function searchLocalSaSubjects(
  institutionLevel: string | undefined,
  query: string,
  existingSubjects: string[] = [],
  limit = 10
): SaSubjectCatalogEntry[] {
  const key = normalizeInstitutionTypeKey(institutionLevel);
  const pool = SA_SUBJECTS_MODULES_CATALOG[key] || SA_SUBJECTS_MODULES_CATALOG.University;
  const existingLower = new Set(existingSubjects.map((s) => s.toLowerCase().trim()));
  const qLower = (query || '').trim().toLowerCase();

  const available = pool.filter((entry) => !existingLower.has(entry.name.toLowerCase()));
  if (!qLower) {
    return available.slice(0, limit);
  }

  const tokens = qLower.split(/\s+/).filter(Boolean);
  const scored: Array<{ entry: SaSubjectCatalogEntry; rank: number }> = [];

  for (const entry of available) {
    const nameLower = entry.name.toLowerCase();
    const catLower = entry.category.toLowerCase();
    const aliasJoined = (entry.aliases || []).join(' ').toLowerCase();
    const combined = `${nameLower} ${catLower} ${aliasJoined}`;

    let rank = 0;
    if (nameLower.startsWith(qLower)) rank += 100;
    else if (nameLower.includes(qLower)) rank += 75;
    else if (aliasJoined.includes(qLower)) rank += 65;
    else if (catLower.includes(qLower)) rank += 35;

    if (tokens.length > 0 && tokens.every((t) => combined.includes(t))) {
      rank += 40;
    } else if (tokens.some((t) => t.length >= 2 && combined.includes(t))) {
      rank += 20;
    }

    if (rank > 0) {
      scored.push({ entry, rank });
    }
  }

  scored.sort((a, b) => b.rank - a.rank || a.entry.name.localeCompare(b.entry.name));
  return scored.slice(0, limit).map((s) => s.entry);
}
