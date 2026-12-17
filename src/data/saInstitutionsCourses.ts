import type { SaInstitutionTypeKey } from './saSubjectsModules';

export type SaDirectoryCategory =
  | 'school'
  | 'college'
  | 'university'
  | 'college_course'
  | 'certification';

export interface SaDirectoryCatalogEntry {
  name: string;
  category: SaDirectoryCategory;
  subCategory: string;
  province?: string;
  streams?: string[];
  aliases?: string[];
}

export const SA_NSC_ENDORSEMENTS = [
  "Admission to a Bachelor's Degree",
  'Admission to a Diploma',
  'Admission to a Higher Certificate',
  'National Senior Certificate (NSC Pass)',
  'Senior Certificate / NATED',
] as const;

export const SA_TERTIARY_NCV_LEVELS = [
  'NCV Level 1',
  'NCV Level 2',
  'NCV Level 3',
  'NCV Level 4',
] as const;

export const SA_TERTIARY_NATED_LEVELS = [
  'N1',
  'N2',
  'N3',
  'N4',
  'N5',
  'N6',
  'National Diploma (N6)',
] as const;

export const SA_TERTIARY_TYPES = [
  'NCV',
  'NATED',
  'Higher Certificate',
  'National Diploma',
  'QCTO / Occupational',
  'Trade / Short Course',
] as const;

export const SA_TERTIARY_GENERAL_LEVELS = [
  'Higher Certificate (NQF 5)',
  'National Certificate (NQF 5)',
  'National Diploma / Diploma (NQF 6)',
  'Advanced Certificate (NQF 6)',
  'Occupational Certificate (QCTO)',
  'Artisan / Red Seal Trade Certificate',
  'Short Course / Skills Programme',
] as const;

export const SA_TERTIARY_HIGHEST_LEVELS = [
  ...SA_TERTIARY_NATED_LEVELS,
  ...SA_TERTIARY_NCV_LEVELS,
  ...SA_TERTIARY_GENERAL_LEVELS,
] as const;

export const SA_NCV_FUNDAMENTAL_SUBJECTS = [
  'English Home / First Additional Language',
  'Mathematics / Mathematical Literacy',
  'Life Orientation',
] as const;

export const SA_UNIVERSITY_QUALIFICATION_LEVELS = [
  'Higher Certificate (NQF 5)',
  'National Diploma / Diploma (NQF 6)',
  'Advanced Certificate (NQF 6)',
  'Advanced Diploma (NQF 7)',
  'Bachelor of Technology / BTech (NQF 7)',
  "Bachelor's Degree / BCom / BSc / BA (NQF 7)",
  "Professional Bachelor's Degree / BEng / LLB (NQF 8)",
] as const;

export const SA_UNIVERSITY_SEMESTERS = [
  '1st Year · Semester 1',
  '1st Year · Semester 2',
  '2nd Year · Semester 1 (Semester 3)',
  '2nd Year · Semester 2 (Semester 4)',
  '3rd Year · Semester 1 (Semester 5)',
  '3rd Year · Semester 2 (Semester 6)',
  '4th Year · Semester 1 (Semester 7)',
  '4th Year · Semester 2 (Semester 8)',
] as const;

export const SA_POSTGRADUATE_PROGRAMME_LEVELS = [
  'Honours Degree (NQF 8)',
  'Postgraduate Diploma / PGDip (NQF 8)',
  'CTA / SAICA Accountancy Honours (NQF 8)',
  "Master's Degree / MCom / MSc / MA (NQF 9)",
  'Master of Business Administration (MBA · NQF 9)',
  'Doctorate / PhD (NQF 10)',
] as const;

export const SA_UNIVERSITY_ALL_LEVELS = [
  ...SA_UNIVERSITY_QUALIFICATION_LEVELS,
  ...SA_POSTGRADUATE_PROGRAMME_LEVELS,
] as const;

export const SA_POSTGRADUATE_SEMESTERS = [
  'Honours / PGDip · Semester 1',
  'Honours / PGDip · Semester 2',
  'CTA / Board Prep · Block 1–2',
  "Master's Year 1 · Coursework Semester 1",
  "Master's Year 1 · Coursework Semester 2",
  "Master's Year 2 · Dissertation / Thesis",
  'Doctoral (PhD) · Proposal Stage',
  'Doctoral (PhD) · Research & Thesis Stage',
] as const;

export const SA_SCHOOLS_DIRECTORY: SaDirectoryCatalogEntry[] = [
  // Gauteng Primary, Secondary & High Schools
  { name: 'Pretoria Boys High School', category: 'school', subCategory: 'Public High School', province: 'Gauteng' },
  { name: 'Pretoria High School for Girls', category: 'school', subCategory: 'Public High School', province: 'Gauteng' },
  { name: 'Afrikaanse Hoër Seunskool (Affies)', category: 'school', subCategory: 'Public High School', province: 'Gauteng' },
  { name: 'Afrikaanse Hoër Meisieskool', category: 'school', subCategory: 'Public High School', province: 'Gauteng' },
  { name: 'Hoërskool Waterkloof', category: 'school', subCategory: 'Public High School', province: 'Gauteng' },
  { name: 'Hoërskool Menlopark', category: 'school', subCategory: 'Public High School', province: 'Gauteng' },
  { name: 'Hoërskool Garsfontein', category: 'school', subCategory: 'Public High School', province: 'Gauteng' },
  { name: 'King Edward VII School (KES)', category: 'school', subCategory: 'Public High School', province: 'Gauteng' },
  { name: 'Jeppe High School for Boys', category: 'school', subCategory: 'Public High School', province: 'Gauteng' },
  { name: 'Jeppe High School for Girls', category: 'school', subCategory: 'Public High School', province: 'Gauteng' },
  { name: 'Parktown Boys High School', category: 'school', subCategory: 'Public High School', province: 'Gauteng' },
  { name: 'Parktown High School for Girls', category: 'school', subCategory: 'Public High School', province: 'Gauteng' },
  { name: 'Greenside High School', category: 'school', subCategory: 'Public High School', province: 'Gauteng' },
  { name: 'Northcliff High School', category: 'school', subCategory: 'Public High School', province: 'Gauteng' },
  { name: 'Rand Park High School', category: 'school', subCategory: 'Public High School', province: 'Gauteng' },
  { name: 'Fourways High School', category: 'school', subCategory: 'Public High School', province: 'Gauteng' },
  { name: 'Bryanston High School', category: 'school', subCategory: 'Public High School', province: 'Gauteng' },
  { name: 'Sandown High School', category: 'school', subCategory: 'Public High School', province: 'Gauteng' },
  { name: 'Alexandra Secondary School', category: 'school', subCategory: 'Public Secondary School', province: 'Gauteng' },
  { name: 'Morris Isaacson High School', category: 'school', subCategory: 'Public High School', province: 'Gauteng', aliases: ['Soweto'] },
  { name: 'Orlando High School', category: 'school', subCategory: 'Public High School', province: 'Gauteng', aliases: ['Soweto'] },
  { name: 'Naledi High School', category: 'school', subCategory: 'Public High School', province: 'Gauteng' },
  { name: 'Fidelitas Comprehensive Secondary School', category: 'school', subCategory: 'Public Secondary School', province: 'Gauteng' },
  { name: 'Soshanguve Technical High School', category: 'school', subCategory: 'Technical High School', province: 'Gauteng' },
  { name: 'Hoërskool Die Burger', category: 'school', subCategory: 'Public High School', province: 'Gauteng' },
  { name: 'Benoni High School', category: 'school', subCategory: 'Public High School', province: 'Gauteng' },
  { name: 'Boksburg High School', category: 'school', subCategory: 'Public High School', province: 'Gauteng' },
  { name: 'Krugersdorp High School', category: 'school', subCategory: 'Public High School', province: 'Gauteng' },
  { name: 'St John’s College Johannesburg', category: 'school', subCategory: 'Independent High School', province: 'Gauteng' },
  { name: 'Roedean School (SA)', category: 'school', subCategory: 'Independent High School', province: 'Gauteng' },
  { name: 'St Stithians College', category: 'school', subCategory: 'Independent Combined School', province: 'Gauteng' },
  { name: 'Crawford International Sandton', category: 'school', subCategory: 'Independent High School', province: 'Gauteng' },
  { name: 'Curro Midrand High School', category: 'school', subCategory: 'Independent High School', province: 'Gauteng' },
  { name: 'Curro Aurora', category: 'school', subCategory: 'Independent Combined School', province: 'Gauteng' },
  { name: 'Bonaero Park Primary School', category: 'school', subCategory: 'Public Primary School', province: 'Gauteng' },
  { name: 'Laerskool Menlopark', category: 'school', subCategory: 'Public Primary School', province: 'Gauteng' },
  { name: 'Parkview Senior Primary School', category: 'school', subCategory: 'Public Primary School', province: 'Gauteng' },
  // Western Cape
  { name: 'Rondebosch Boys High School', category: 'school', subCategory: 'Public High School', province: 'Western Cape' },
  { name: 'Westerford High School', category: 'school', subCategory: 'Public High School', province: 'Western Cape' },
  { name: 'Wynberg Boys High School', category: 'school', subCategory: 'Public High School', province: 'Western Cape' },
  { name: 'Wynberg Girls High School', category: 'school', subCategory: 'Public High School', province: 'Western Cape' },
  { name: 'South African College High School (SACS)', category: 'school', subCategory: 'Public High School', province: 'Western Cape' },
  { name: 'Rustenburg Girls High School', category: 'school', subCategory: 'Public High School', province: 'Western Cape' },
  { name: 'Bishops Diocesan College', category: 'school', subCategory: 'Independent High School', province: 'Western Cape' },
  { name: 'Paul Roos Gymnasium', category: 'school', subCategory: 'Public High School', province: 'Western Cape' },
  { name: 'Bloemhof Girls High School', category: 'school', subCategory: 'Public High School', province: 'Western Cape' },
  { name: 'Hoërskool DF Malan', category: 'school', subCategory: 'Public High School', province: 'Western Cape' },
  { name: 'Hoërskool Durbanville', category: 'school', subCategory: 'Public High School', province: 'Western Cape' },
  { name: 'Khayelitsha Centre of Science & Technology (COSAT)', category: 'school', subCategory: 'STEM Secondary School', province: 'Western Cape' },
  { name: 'Langa High School', category: 'school', subCategory: 'Public High School', province: 'Western Cape' },
  { name: 'Mondale High School', category: 'school', subCategory: 'Public High School', province: 'Western Cape' },
  { name: 'Spine Road High School', category: 'school', subCategory: 'Public High School', province: 'Western Cape' },
  { name: 'Paarl Boys High School', category: 'school', subCategory: 'Public High School', province: 'Western Cape' },
  { name: 'Outeniqua High School (George)', category: 'school', subCategory: 'Public High School', province: 'Western Cape' },
  { name: 'Grove Primary School', category: 'school', subCategory: 'Public Primary School', province: 'Western Cape' },
  // KwaZulu-Natal
  { name: 'Durban High School (DHS)', category: 'school', subCategory: 'Public High School', province: 'KwaZulu-Natal' },
  { name: 'Durban Girls High School', category: 'school', subCategory: 'Public High School', province: 'KwaZulu-Natal' },
  { name: 'Glenwood High School', category: 'school', subCategory: 'Public High School', province: 'KwaZulu-Natal' },
  { name: 'Westville Boys High School', category: 'school', subCategory: 'Public High School', province: 'KwaZulu-Natal' },
  { name: 'Westville Girls High School', category: 'school', subCategory: 'Public High School', province: 'KwaZulu-Natal' },
  { name: 'Northwood School', category: 'school', subCategory: 'Public High School', province: 'KwaZulu-Natal' },
  { name: 'Maritzburg College', category: 'school', subCategory: 'Public High School', province: 'KwaZulu-Natal' },
  { name: 'Pietermaritzburg Girls High School', category: 'school', subCategory: 'Public High School', province: 'KwaZulu-Natal' },
  { name: 'Hilton College', category: 'school', subCategory: 'Independent High School', province: 'KwaZulu-Natal' },
  { name: 'Michaelhouse', category: 'school', subCategory: 'Independent High School', province: 'KwaZulu-Natal' },
  { name: 'Umlazi Commercial High School', category: 'school', subCategory: 'Public High School', province: 'KwaZulu-Natal' },
  { name: 'Menzi High School', category: 'school', subCategory: 'Public High School', province: 'KwaZulu-Natal' },
  { name: 'Empangeni High School', category: 'school', subCategory: 'Public High School', province: 'KwaZulu-Natal' },
  { name: 'Chelsea Preparatory School', category: 'school', subCategory: 'Public Primary School', province: 'KwaZulu-Natal' },
  // Eastern Cape
  { name: 'Grey High School (Gqeberha)', category: 'school', subCategory: 'Public High School', province: 'Eastern Cape' },
  { name: 'Collegiate Girls High School', category: 'school', subCategory: 'Public High School', province: 'Eastern Cape' },
  { name: 'Selborne College (East London)', category: 'school', subCategory: 'Public High School', province: 'Eastern Cape' },
  { name: 'Clarendon High School for Girls', category: 'school', subCategory: 'Public High School', province: 'Eastern Cape' },
  { name: 'Hudson Park High School', category: 'school', subCategory: 'Public High School', province: 'Eastern Cape' },
  { name: 'Pearson High School', category: 'school', subCategory: 'Public High School', province: 'Eastern Cape' },
  { name: 'Queen’s College Boys High School', category: 'school', subCategory: 'Public High School', province: 'Eastern Cape' },
  { name: 'St John’s College Mthatha', category: 'school', subCategory: 'Public High School', province: 'Eastern Cape' },
  { name: 'Dale College Boys High School', category: 'school', subCategory: 'Public High School', province: 'Eastern Cape' },
  // Free State
  { name: 'Grey College (Bloemfontein)', category: 'school', subCategory: 'Public High School', province: 'Free State' },
  { name: 'Eunice High School', category: 'school', subCategory: 'Public High School', province: 'Free State' },
  { name: 'St Andrew’s School (Bloemfontein)', category: 'school', subCategory: 'Public High School', province: 'Free State' },
  { name: 'Hoërskool Jim Fouché', category: 'school', subCategory: 'Public High School', province: 'Free State' },
  { name: 'Welkom Gimnasium', category: 'school', subCategory: 'Public High School', province: 'Free State' },
  { name: 'Lereko Secondary School', category: 'school', subCategory: 'Public Secondary School', province: 'Free State' },
  // Limpopo
  { name: 'Capricorn High School (Polokwane)', category: 'school', subCategory: 'Public High School', province: 'Limpopo' },
  { name: 'Pietersburg High School', category: 'school', subCategory: 'Public High School', province: 'Limpopo' },
  { name: 'Hoërskool Pietersburg', category: 'school', subCategory: 'Public High School', province: 'Limpopo' },
  { name: 'Mbilwi Secondary School', category: 'school', subCategory: 'Public Secondary School', province: 'Limpopo' },
  { name: 'Thengwe High School', category: 'school', subCategory: 'Public High School', province: 'Limpopo' },
  { name: 'Tshivhase Secondary School', category: 'school', subCategory: 'Public Secondary School', province: 'Limpopo' },
  { name: 'Dendron Secondary School', category: 'school', subCategory: 'Public Secondary School', province: 'Limpopo' },
  { name: 'Hoërskool Ben Vorster (Tzaneen)', category: 'school', subCategory: 'Public High School', province: 'Limpopo' },
  { name: 'St Brendan’s Catholic School', category: 'school', subCategory: 'Independent High School', province: 'Limpopo' },
  // Mpumalanga
  { name: 'Hoërskool Nelspruit', category: 'school', subCategory: 'Public High School', province: 'Mpumalanga' },
  { name: 'Lowveld High School', category: 'school', subCategory: 'Public High School', province: 'Mpumalanga' },
  { name: 'Hoërskool Middelburg', category: 'school', subCategory: 'Public High School', province: 'Mpumalanga' },
  { name: 'Hoërskool Generaal Hertzog (Witbank)', category: 'school', subCategory: 'Public High School', province: 'Mpumalanga' },
  { name: 'Hoërskool Secunda', category: 'school', subCategory: 'Public High School', province: 'Mpumalanga' },
  { name: 'Mthimkhulu Secondary School', category: 'school', subCategory: 'Public Secondary School', province: 'Mpumalanga' },
  // North West
  { name: 'Potchefstroom Boys High School', category: 'school', subCategory: 'Public High School', province: 'North West' },
  { name: 'Potchefstroom Girls High School', category: 'school', subCategory: 'Public High School', province: 'North West' },
  { name: 'Hoërskool Rustenburg', category: 'school', subCategory: 'Public High School', province: 'North West' },
  { name: 'Grenswag Hoërskool', category: 'school', subCategory: 'Public High School', province: 'North West' },
  { name: 'Mafikeng High School', category: 'school', subCategory: 'Public High School', province: 'North West' },
  { name: 'Klerksdorp High School', category: 'school', subCategory: 'Public High School', province: 'North West' },
  // Northern Cape
  { name: 'Kimberley Boys High School', category: 'school', subCategory: 'Public High School', province: 'Northern Cape' },
  { name: 'Kimberley Girls High School', category: 'school', subCategory: 'Public High School', province: 'Northern Cape' },
  { name: 'Hoërskool Noord-Kaap', category: 'school', subCategory: 'Public High School', province: 'Northern Cape' },
  { name: 'Hoërskool Upington', category: 'school', subCategory: 'Public High School', province: 'Northern Cape' },
];

export const SA_COLLEGES_DIRECTORY: SaDirectoryCatalogEntry[] = [
  // Public TVET Colleges across all 9 provinces (DHET)
  { name: 'Central Johannesburg TVET College (CJC)', category: 'college', subCategory: 'Public TVET College', province: 'Gauteng' },
  { name: 'Ekurhuleni East TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Gauteng' },
  { name: 'Ekurhuleni West TVET College (EWC)', category: 'college', subCategory: 'Public TVET College', province: 'Gauteng' },
  { name: 'Sedibeng TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Gauteng' },
  { name: 'South West Gauteng TVET College (SWGC)', category: 'college', subCategory: 'Public TVET College', province: 'Gauteng' },
  { name: 'Tshwane North TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Gauteng' },
  { name: 'Tshwane South TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Gauteng' },
  { name: 'Western College TVET (Westcol)', category: 'college', subCategory: 'Public TVET College', province: 'Gauteng' },
  { name: 'Boland TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Western Cape' },
  { name: 'College of Cape Town TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Western Cape' },
  { name: 'False Bay TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Western Cape' },
  { name: 'Northlink TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Western Cape' },
  { name: 'South Cape TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Western Cape' },
  { name: 'West Coast TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Western Cape' },
  { name: 'Coastal KZN TVET College', category: 'college', subCategory: 'Public TVET College', province: 'KwaZulu-Natal' },
  { name: 'Elangeni TVET College', category: 'college', subCategory: 'Public TVET College', province: 'KwaZulu-Natal' },
  { name: 'Esayidi TVET College', category: 'college', subCategory: 'Public TVET College', province: 'KwaZulu-Natal' },
  { name: 'Majuba TVET College', category: 'college', subCategory: 'Public TVET College', province: 'KwaZulu-Natal' },
  { name: 'Mnambithi TVET College', category: 'college', subCategory: 'Public TVET College', province: 'KwaZulu-Natal' },
  { name: 'Mthashana TVET College', category: 'college', subCategory: 'Public TVET College', province: 'KwaZulu-Natal' },
  { name: 'Thekwini TVET College', category: 'college', subCategory: 'Public TVET College', province: 'KwaZulu-Natal' },
  { name: 'uMfolozi TVET College', category: 'college', subCategory: 'Public TVET College', province: 'KwaZulu-Natal' },
  { name: 'uMgungundlovu TVET College', category: 'college', subCategory: 'Public TVET College', province: 'KwaZulu-Natal' },
  { name: 'Buffalo City TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Eastern Cape' },
  { name: 'Eastcape Midlands TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Eastern Cape' },
  { name: 'Ikhala TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Eastern Cape' },
  { name: 'Ingwe TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Eastern Cape' },
  { name: 'King Hintsa TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Eastern Cape' },
  { name: 'King Sabata Dalindyebo TVET College (KSD)', category: 'college', subCategory: 'Public TVET College', province: 'Eastern Cape' },
  { name: 'Lovedale TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Eastern Cape' },
  { name: 'Port Elizabeth TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Eastern Cape' },
  { name: 'Flavius Mareka TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Free State' },
  { name: 'Goldfields TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Free State' },
  { name: 'Maluti TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Free State' },
  { name: 'Motheo TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Free State' },
  { name: 'Capricorn TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Limpopo' },
  { name: 'Lephalale TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Limpopo' },
  { name: 'Letaba TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Limpopo' },
  { name: 'Mopani South East TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Limpopo' },
  { name: 'Sekhukhune TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Limpopo' },
  { name: 'Vhembe TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Limpopo' },
  { name: 'Waterberg TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Limpopo' },
  { name: 'Ehlanzeni TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Mpumalanga' },
  { name: 'Gert Sibande TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Mpumalanga' },
  { name: 'Nkangala TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Mpumalanga' },
  { name: 'ORBIT TVET College', category: 'college', subCategory: 'Public TVET College', province: 'North West' },
  { name: 'Taletso TVET College', category: 'college', subCategory: 'Public TVET College', province: 'North West' },
  { name: 'Vuselela TVET College', category: 'college', subCategory: 'Public TVET College', province: 'North West' },
  { name: 'Northern Cape Rural TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Northern Cape' },
  { name: 'Northern Cape Urban TVET College', category: 'college', subCategory: 'Public TVET College', province: 'Northern Cape' },
  // Registered Private Colleges & Technical Institutes
  { name: 'Boston City Campus & Business College', category: 'college', subCategory: 'Private College (DHET)', province: 'National' },
  { name: 'IIE Rosebank College', category: 'college', subCategory: 'Private College (DHET)', province: 'National' },
  { name: 'Damelin College', category: 'college', subCategory: 'Private College', province: 'National' },
  { name: 'Richfield Graduate Institute of Technology', category: 'college', subCategory: 'Private Technical College', province: 'National' },
  { name: 'CTU Training Solutions', category: 'college', subCategory: 'Private Technical College', province: 'National' },
  { name: 'Berea Technical College', category: 'college', subCategory: 'Private Technical College', province: 'KwaZulu-Natal' },
  { name: 'Oxbridge Academy', category: 'college', subCategory: 'Private Distance College', province: 'National' },
  { name: 'Intec College', category: 'college', subCategory: 'Private Distance College', province: 'National' },
  { name: 'SpecCon Holdings / Training Academy', category: 'college', subCategory: 'QCTO / SETA Technical Provider', province: 'National' },
  { name: 'Sol-Tech Beroepsopleidingskollege', category: 'college', subCategory: 'Private Technical College', province: 'Gauteng' },
  { name: 'NOSA Training Academy', category: 'college', subCategory: 'Registered OHS Technical Institute', province: 'National' },
  { name: 'Netcare Education (Nursing College)', category: 'college', subCategory: 'SANC Private Nursing College', province: 'National' },
  { name: 'Mediclinic Learning Centre', category: 'college', subCategory: 'SANC Private Nursing College', province: 'National' },
  { name: 'Life Healthcare College of Learning', category: 'college', subCategory: 'SANC Private Nursing College', province: 'National' },
  { name: 'Belgian Campus iTversity', category: 'college', subCategory: 'Private ICT Technical Institute', province: 'Gauteng' },
  { name: 'WeThinkCode_', category: 'college', subCategory: 'QCTO Software Engineering Academy', province: 'National' },
  { name: 'False Bay College — Westlake Technical Campus', category: 'college', subCategory: 'Public Technical Campus', province: 'Western Cape' },
];

export const SA_UNIVERSITIES_DIRECTORY: SaDirectoryCatalogEntry[] = [
  // Public Traditional Universities
  { name: 'University of Cape Town (UCT)', category: 'university', subCategory: 'Public University', province: 'Western Cape', aliases: ['UCT'] },
  { name: 'University of the Witwatersrand (Wits)', category: 'university', subCategory: 'Public University', province: 'Gauteng', aliases: ['Wits'] },
  { name: 'University of Pretoria (UP)', category: 'university', subCategory: 'Public University', province: 'Gauteng', aliases: ['UP', 'Tuks'] },
  { name: 'University of Johannesburg (UJ)', category: 'university', subCategory: 'Public Comprehensive University', province: 'Gauteng', aliases: ['UJ'] },
  { name: 'Stellenbosch University (SU)', category: 'university', subCategory: 'Public University', province: 'Western Cape', aliases: ['Maties'] },
  { name: 'University of South Africa (UNISA)', category: 'university', subCategory: 'Public Distance University', province: 'National', aliases: ['UNISA'] },
  { name: 'University of KwaZulu-Natal (UKZN)', category: 'university', subCategory: 'Public University', province: 'KwaZulu-Natal', aliases: ['UKZN'] },
  { name: 'North-West University (NWU)', category: 'university', subCategory: 'Public University', province: 'North West', aliases: ['NWU'] },
  { name: 'University of the Western Cape (UWC)', category: 'university', subCategory: 'Public University', province: 'Western Cape', aliases: ['UWC'] },
  { name: 'University of the Free State (UFS)', category: 'university', subCategory: 'Public University', province: 'Free State', aliases: ['UFS', 'Kovsies'] },
  { name: 'Rhodes University', category: 'university', subCategory: 'Public University', province: 'Eastern Cape' },
  { name: 'Nelson Mandela University (NMU)', category: 'university', subCategory: 'Public Comprehensive University', province: 'Eastern Cape', aliases: ['NMU'] },
  { name: 'University of Limpopo (UL)', category: 'university', subCategory: 'Public University', province: 'Limpopo', aliases: ['UL', 'Turfloop'] },
  { name: 'University of Venda (UNIVEN)', category: 'university', subCategory: 'Public University', province: 'Limpopo', aliases: ['UNIVEN'] },
  { name: 'University of Fort Hare (UFH)', category: 'university', subCategory: 'Public University', province: 'Eastern Cape', aliases: ['UFH'] },
  { name: 'Walter Sisulu University (WSU)', category: 'university', subCategory: 'Public Comprehensive University', province: 'Eastern Cape', aliases: ['WSU'] },
  { name: 'University of Zululand (UNIZULU)', category: 'university', subCategory: 'Public Comprehensive University', province: 'KwaZulu-Natal', aliases: ['UNIZULU'] },
  { name: 'University of Mpumalanga (UMP)', category: 'university', subCategory: 'Public University', province: 'Mpumalanga', aliases: ['UMP'] },
  { name: 'Sol Plaatje University (SPU)', category: 'university', subCategory: 'Public University', province: 'Northern Cape', aliases: ['SPU'] },
  { name: 'Sefako Makgatho Health Sciences University (SMU)', category: 'university', subCategory: 'Public Health University', province: 'Gauteng', aliases: ['SMU', 'Medunsa'] },
  // Public Universities of Technology (UoTs)
  { name: 'Tshwane University of Technology (TUT)', category: 'university', subCategory: 'University of Technology', province: 'Gauteng', aliases: ['TUT'] },
  { name: 'Cape Peninsula University of Technology (CPUT)', category: 'university', subCategory: 'University of Technology', province: 'Western Cape', aliases: ['CPUT'] },
  { name: 'Durban University of Technology (DUT)', category: 'university', subCategory: 'University of Technology', province: 'KwaZulu-Natal', aliases: ['DUT'] },
  { name: 'Vaal University of Technology (VUT)', category: 'university', subCategory: 'University of Technology', province: 'Gauteng', aliases: ['VUT'] },
  { name: 'Central University of Technology (CUT)', category: 'university', subCategory: 'University of Technology', province: 'Free State', aliases: ['CUT'] },
  { name: 'Mangosuthu University of Technology (MUT)', category: 'university', subCategory: 'University of Technology', province: 'KwaZulu-Natal', aliases: ['MUT'] },
  // Registered Private Higher Education Institutions (CHE/DHET)
  { name: 'The IIE Varsity College', category: 'university', subCategory: 'Registered Private Higher Education', province: 'National', aliases: ['IIE'] },
  { name: 'IIE MSA (Monash South Africa)', category: 'university', subCategory: 'Registered Private Higher Education', province: 'Gauteng' },
  { name: 'MANCOSA', category: 'university', subCategory: 'Registered Private Higher Education', province: 'National' },
  { name: 'Regenesys Business School', category: 'university', subCategory: 'Registered Private Business School', province: 'Gauteng' },
  { name: 'Regent Business School', category: 'university', subCategory: 'Registered Private Business School', province: 'National' },
  { name: 'STADIO Higher Education', category: 'university', subCategory: 'Registered Private Higher Education', province: 'National' },
  { name: 'Milpark Education', category: 'university', subCategory: 'Registered Private Higher Education', province: 'National' },
  { name: 'Gordon Institute of Business Science (GIBS · UP)', category: 'university', subCategory: 'Graduate Business School', province: 'Gauteng', aliases: ['GIBS'] },
  { name: 'UCT Graduate School of Business (GSB)', category: 'university', subCategory: 'Graduate Business School', province: 'Western Cape' },
  { name: 'Wits Business School (WBS)', category: 'university', subCategory: 'Graduate Business School', province: 'Gauteng' },
  { name: 'Henley Business School Africa', category: 'university', subCategory: 'Graduate Business School', province: 'Gauteng' },
  { name: 'Cornerstone Institute', category: 'university', subCategory: 'Registered Private Higher Education', province: 'Western Cape' },
  { name: 'AFDA (The School for the Creative Economy)', category: 'university', subCategory: 'Registered Private Higher Education', province: 'National' },
  { name: 'Eduvos (formerly Pearson Institute)', category: 'university', subCategory: 'Registered Private Higher Education', province: 'National' },
  { name: 'Da Vinci Institute for Technology Management', category: 'university', subCategory: 'Registered Private Higher Education', province: 'Gauteng' },
];

export const SA_COLLEGE_COURSES: SaDirectoryCatalogEntry[] = [
  {
    name: 'Engineering Studies (NATED Report 191)',
    category: 'college_course',
    subCategory: 'NATED Engineering (N1–N6)',
    streams: [
      'Electrical Engineering (Heavy Current)',
      'Electrical Engineering (Light Current / Electronics)',
      'Mechanical Engineering',
      'Civil Engineering & Building Construction',
      'Chemical Engineering & Water Care',
      'Millwright & Instrumentation',
      'Fitting and Machining',
      'Motor / Diesel Mechanics',
      'Boilermaking & Welding',
    ],
  },
  {
    name: 'Engineering & Related Design (NCV)',
    category: 'college_course',
    subCategory: 'NCV Level 2–4',
    streams: [
      'Fitting and Turning',
      'Automotive Repair and Maintenance',
      'Welding & Fabrication',
      'Engineering Fabrication & Sheetmetal',
    ],
  },
  {
    name: 'Electrical Infrastructure Construction (NCV)',
    category: 'college_course',
    subCategory: 'NCV Level 2–4',
    streams: [
      'Electrical Light Current',
      'Electrical Heavy Current & Reticulation',
      'Instrumentation & Control',
    ],
  },
  {
    name: 'Civil Engineering and Building Construction (NCV)',
    category: 'college_course',
    subCategory: 'NCV Level 2–4',
    streams: [
      'Masonry & Concrete Construction',
      'Plumbing',
      'Carpentry & Joinery',
      'Civil Road & Water Services',
    ],
  },
  {
    name: 'Business Management (NATED)',
    category: 'college_course',
    subCategory: 'NATED Business (N4–N6)',
    streams: [
      'General Business Management',
      'Entrepreneurship & Small Business',
      'Retail & Operations Management',
      'Supply Chain & Procurement',
    ],
  },
  {
    name: 'Financial Management (NATED / ICB)',
    category: 'college_course',
    subCategory: 'NATED Business (N4–N6)',
    streams: [
      'Financial Accounting & Bookkeeping',
      'Cost & Management Accounting',
      'Payroll & SARS Tax Administration',
      'Public Sector Financial Management',
    ],
  },
  {
    name: 'Human Resource Management (NATED)',
    category: 'college_course',
    subCategory: 'NATED Business (N4–N6)',
    streams: [
      'Personnel & Talent Administration',
      'Labour Relations & Employment Law',
      'Training & Skills Development (SDF)',
    ],
  },
  {
    name: 'Public Management (NATED)',
    category: 'college_course',
    subCategory: 'NATED Public Sector (N4–N6)',
    streams: [
      'Municipal & Local Government Administration',
      'National & Provincial Public Policy',
      'Public Finance & PFMA Compliance',
    ],
  },
  {
    name: 'Marketing Management (NATED)',
    category: 'college_course',
    subCategory: 'NATED Business (N4–N6)',
    streams: [
      'Digital Marketing & Brand Strategy',
      'Sales & Key Account Management',
      'Market Research & Consumer Communications',
    ],
  },
  {
    name: 'Management Assistant / Office Administration (NATED / NCV)',
    category: 'college_course',
    subCategory: 'NATED / NCV Business',
    streams: [
      'Executive & Office Administration',
      'Legal Secretary & Paralegal Support',
      'Medical Secretary & Practice Administration',
    ],
  },
  {
    name: 'Information Technology and Computer Science (NCV / QCTO)',
    category: 'college_course',
    subCategory: 'ICT College Programme',
    streams: [
      'Systems Support & Technical Repair',
      'Software & Web Development',
      'Networking & Cybersecurity',
      'Data Capturing & End-User Computing',
    ],
  },
  {
    name: 'Finance, Economics and Accounting (NCV)',
    category: 'college_course',
    subCategory: 'NCV Level 2–4',
    streams: [
      'Accounting & Pastel / Payroll',
      'Banking & Financial Services',
      'Public Finance',
    ],
  },
  {
    name: 'Transport and Logistics (NCV / QCTO)',
    category: 'college_course',
    subCategory: 'Logistics & Supply Chain',
    streams: [
      'Supply Chain & Warehouse Operations',
      'Freight, Fleet & Dispatch Logistics',
      'Clearing & Forwarding',
    ],
  },
  {
    name: 'Hospitality and Catering Services (NATED / NCV)',
    category: 'college_course',
    subCategory: 'Hospitality & Tourism',
    streams: [
      'Culinary Arts & Professional Cookery',
      'Food & Beverage / Hotel Operations',
      'Events & Accommodation Management',
    ],
  },
  {
    name: 'Tourism Management (NATED / NCV)',
    category: 'college_course',
    subCategory: 'Hospitality & Tourism',
    streams: [
      'Travel Office Operations (Galileo/Amadeus)',
      'Ecotourism & Tour Guiding',
      'Destination & Hospitality Management',
    ],
  },
  {
    name: 'Educare / Early Childhood Development (NATED / NCV)',
    category: 'college_course',
    subCategory: 'Education & Care',
    streams: [
      'Early Childhood Development (ECD · Birth–4 yrs)',
      'Daycare & Pre-Primary Administration',
    ],
  },
  {
    name: 'Safety in Society (NCV)',
    category: 'college_course',
    subCategory: 'Policing, Security & Law',
    streams: [
      'Policing & Criminal Justice',
      'Private Security & Risk Control',
      'Correctional & Community Safety',
    ],
  },
  {
    name: 'Primary Agriculture (NCV / AgriSETA)',
    category: 'college_course',
    subCategory: 'Agriculture & Farming',
    streams: [
      'Plant Production & Agronomy',
      'Animal Production & Livestock',
      'Agri-Business & Farm Mechanics',
    ],
  },
  {
    name: 'Occupational Health, Safety & Environmental Management (SHEQ)',
    category: 'college_course',
    subCategory: 'QCTO / SAMTRAC',
    streams: [
      'Mining & Industrial Safety (MHSA)',
      'Construction Health & Safety (SACPCMP)',
      'Corporate OHS & Environmental Compliance',
    ],
  },
  {
    name: 'Basic & Enrolled Nursing Auxiliary (SANC)',
    category: 'college_course',
    subCategory: 'Health Sciences College',
    streams: [
      'Higher Certificate in Nursing (SANC R.169)',
      'Community & Clinic Care',
    ],
  },
  {
    name: 'Pharmacist Assistant (Basic / Post-Basic · SAPC)',
    category: 'college_course',
    subCategory: 'Health Sciences College',
    streams: [
      'Retail Community Pharmacy',
      'Institutional / Hospital Pharmacy',
    ],
  },
];

export const GENERIC_COLLEGE_STREAMS = [
  'General / Core Stream',
  'Electrical Engineering (Heavy Current)',
  'Electrical Engineering (Light Current)',
  'Mechanical Engineering',
  'Civil Engineering',
  'Financial Accounting & Bookkeeping',
  'Business & Operations Management',
  'Human Resources & Labour Relations',
  'Public Sector & Municipal Administration',
  'Software & Systems Support',
  'Supply Chain & Logistics',
  'Occupational Health & Safety (SHEQ)',
] as const;

export type CertificationSectionGroup = 'tools' | 'workplace' | 'general';

export const SA_CERTIFICATIONS_TRAINING_DIRECTORY: Array<
  SaDirectoryCatalogEntry & { certGroup: CertificationSectionGroup }
> = [
  // Workplace Tools (Microsoft Word, ERP, CRS, JDE, etc.)
  { name: 'Microsoft Word', category: 'certification', subCategory: 'Workplace Tools · Office', certGroup: 'tools', aliases: ['ms word', 'word processing'] },
  { name: 'Microsoft Excel (Intermediate / Advanced)', category: 'certification', subCategory: 'Workplace Tools · Office', certGroup: 'tools', aliases: ['ms excel', 'spreadsheets', 'pivot tables'] },
  { name: 'Microsoft PowerPoint', category: 'certification', subCategory: 'Workplace Tools · Office', certGroup: 'tools' },
  { name: 'Microsoft Outlook & Office 365', category: 'certification', subCategory: 'Workplace Tools · Office', certGroup: 'tools' },
  { name: 'Microsoft Teams & SharePoint', category: 'certification', subCategory: 'Workplace Tools · Office', certGroup: 'tools' },
  { name: 'Microsoft Access', category: 'certification', subCategory: 'Workplace Tools · Office', certGroup: 'tools' },
  { name: 'SAP ERP / S/4HANA', category: 'certification', subCategory: 'Workplace Tools · ERP', certGroup: 'tools', aliases: ['erp', 'sap mm', 'sap fico', 'sap sd', 'sap hr'] },
  { name: 'Oracle JD Edwards (JDE)', category: 'certification', subCategory: 'Workplace Tools · ERP', certGroup: 'tools', aliases: ['jde', 'jd edwards', 'oracle erp'] },
  { name: 'CRS (Central Reservation System · Amadeus / Galileo)', category: 'certification', subCategory: 'Workplace Tools · Travel & Hospitality', certGroup: 'tools', aliases: ['crs', 'amadeus', 'galileo', 'sabre'] },
  { name: 'Sage Pastel Accounting & Partner', category: 'certification', subCategory: 'Workplace Tools · Finance', certGroup: 'tools', aliases: ['pastel', 'sage 50'] },
  { name: 'Sage VIP Payroll & HR', category: 'certification', subCategory: 'Workplace Tools · Payroll', certGroup: 'tools', aliases: ['vip payroll', 'sage 300 people'] },
  { name: 'SYSPRO ERP', category: 'certification', subCategory: 'Workplace Tools · Manufacturing ERP', certGroup: 'tools', aliases: ['syspro'] },
  { name: 'Power BI & Data Analytics', category: 'certification', subCategory: 'Workplace Tools · Analytics', certGroup: 'tools' },
  { name: 'AutoCAD / SolidWorks CAD', category: 'certification', subCategory: 'Workplace Tools · Engineering', certGroup: 'tools' },
  { name: 'Salesforce / HubSpot CRM', category: 'certification', subCategory: 'Workplace Tools · CRM', certGroup: 'tools' },
  { name: 'Xero / QuickBooks Online', category: 'certification', subCategory: 'Workplace Tools · Cloud Accounting', certGroup: 'tools' },
  { name: 'POS Till & Inventory Scanner Systems', category: 'certification', subCategory: 'Workplace Tools · Retail', certGroup: 'tools' },
  { name: 'Google Workspace (Docs, Sheets, Drive)', category: 'certification', subCategory: 'Workplace Tools · Office', certGroup: 'tools' },

  // Workplace Certificates (HIRA, First Aid Level 1, Basic Fire Fighting, etc.)
  { name: 'HIRA (Hazard Identification & Risk Assessment)', category: 'certification', subCategory: 'Workplace Certificates · SHEQ', certGroup: 'workplace', aliases: ['risk assessment', 'sheq'] },
  { name: 'First Aid Level 1 (DoEL Approved)', category: 'certification', subCategory: 'Workplace Certificates · Emergency', certGroup: 'workplace', aliases: ['first aid', 'level 1'] },
  { name: 'First Aid Level 2 / Level 3 (DoEL Approved)', category: 'certification', subCategory: 'Workplace Certificates · Emergency', certGroup: 'workplace' },
  { name: 'Basic Fire Fighting & Emergency Evacuation', category: 'certification', subCategory: 'Workplace Certificates · Safety', certGroup: 'workplace', aliases: ['fire fighting', 'fire marshal'] },
  { name: 'SHE Representative (OHSA Section 17) Certificate', category: 'certification', subCategory: 'Workplace Certificates · Safety', certGroup: 'workplace', aliases: ['she rep'] },
  { name: 'SAMTRAC (NOSA Safety Management Training Course)', category: 'certification', subCategory: 'Workplace Certificates · SHEQ', certGroup: 'workplace' },
  { name: 'COMSOC Level 1 & 2 (Mining Safety Officer Certificate)', category: 'certification', subCategory: 'Workplace Certificates · Mining Safety', certGroup: 'workplace' },
  { name: 'Working at Heights & Fall Arrest (SAQA US 229998)', category: 'certification', subCategory: 'Workplace Certificates · Safety', certGroup: 'workplace' },
  { name: 'Confined Space Entry & Gas Testing Certificate', category: 'certification', subCategory: 'Workplace Certificates · Safety', certGroup: 'workplace' },
  { name: 'Lockout / Tagout (LOTO) & Zero Energy Isolation', category: 'certification', subCategory: 'Workplace Certificates · Plant Safety', certGroup: 'workplace' },
  { name: 'Forklift Operator Certificate (Counterbalance / Reach · TETA)', category: 'certification', subCategory: 'Workplace Certificates · Fleet', certGroup: 'workplace' },
  { name: 'Overhead Crane & Rigging / Banksman Certificate', category: 'certification', subCategory: 'Workplace Certificates · Lifting', certGroup: 'workplace' },
  { name: 'Food Safety & HACCP Hygiene Certificate (Services SETA)', category: 'certification', subCategory: 'Workplace Certificates · Food Safety', certGroup: 'workplace' },
  { name: 'Incident & Root Cause Investigation (RCAT)', category: 'certification', subCategory: 'Workplace Certificates · SHEQ', certGroup: 'workplace' },
  { name: 'Dangerous Goods Handling (TETA Hazchem)', category: 'certification', subCategory: 'Workplace Certificates · Logistics', certGroup: 'workplace' },

  // General Certification (Trades, Statutory Registrations, ICT, Finance, Healthcare, Law)
  { name: 'Red Seal Artisan Trade Test Certificate (NAMB / merSETA)', category: 'certification', subCategory: 'Artisan & Engineering', certGroup: 'general' },
  { name: 'Electrician Wireman’s Licence (DoEL / Three-Phase)', category: 'certification', subCategory: 'Artisan & Engineering', certGroup: 'general' },
  { name: 'Millwright Red Seal Trade Certificate', category: 'certification', subCategory: 'Artisan & Engineering', certGroup: 'general' },
  { name: 'Fitter and Turner Red Seal Certificate', category: 'certification', subCategory: 'Artisan & Engineering', certGroup: 'general' },
  { name: 'Boilermaker / Welder Red Seal Certificate', category: 'certification', subCategory: 'Artisan & Engineering', certGroup: 'general' },
  { name: 'Diesel / Motor Mechanic Red Seal Certificate', category: 'certification', subCategory: 'Artisan & Engineering', certGroup: 'general' },
  { name: 'ECSA Professional Registration (PrEng / PrTech Eng / Candidate)', category: 'certification', subCategory: 'Engineering Statutory', certGroup: 'general' },
  { name: 'GCC (Government Certificate of Competency — Factories / Mines)', category: 'certification', subCategory: 'Engineering Statutory', certGroup: 'general' },
  { name: 'SACPCMP Construction Health & Safety Officer (CHSO)', category: 'certification', subCategory: 'Construction Statutory', certGroup: 'general' },
  { name: 'Fibre Optic Splicing & OTDR Testing Certificate', category: 'certification', subCategory: 'Telecoms & Technical', certGroup: 'general' },
  { name: 'Professional Driving Permit (PrDP · Goods / Passengers)', category: 'certification', subCategory: 'Logistics & Fleet', certGroup: 'general' },
  { name: 'PSIRA Grades E–A Security Officer Registration', category: 'certification', subCategory: 'Security Statutory', certGroup: 'general' },
  { name: 'Firearm Competency Certificate (SAPS / Business Purposes)', category: 'certification', subCategory: 'Security Statutory', certGroup: 'general' },
  { name: 'SAICA Chartered Accountant CA(SA) Registration', category: 'certification', subCategory: 'Finance Statutory', certGroup: 'general' },
  { name: 'SAIPA Professional Accountant (SA) Registration', category: 'certification', subCategory: 'Finance Statutory', certGroup: 'general' },
  { name: 'SAIT Registered Tax Practitioner (SARS)', category: 'certification', subCategory: 'Finance Statutory', certGroup: 'general' },
  { name: 'CIMA / CGMA Chartered Management Accountant', category: 'certification', subCategory: 'Finance & Accounting', certGroup: 'general' },
  { name: 'ICB Bookkeeping & Financial Accounting Certificate', category: 'certification', subCategory: 'Finance & Accounting', certGroup: 'general' },
  { name: 'RE5 / RE1 Regulatory Examination (FSCA · FAIS)', category: 'certification', subCategory: 'Banking & Insurance', certGroup: 'general' },
  { name: 'MFMA Municipal Minimum Competency (National Treasury)', category: 'certification', subCategory: 'Public Finance', certGroup: 'general' },
  { name: 'SANC Annual Practising Certificate (South African Nursing Council)', category: 'certification', subCategory: 'Healthcare Statutory', certGroup: 'general' },
  { name: 'HPCSA Practitioner Registration Certificate', category: 'certification', subCategory: 'Healthcare Statutory', certGroup: 'general' },
  { name: 'SAPC Pharmacy / Pharmacist Assistant Registration', category: 'certification', subCategory: 'Healthcare Statutory', certGroup: 'general' },
  { name: 'ICD-10 Clinical Coding & Medical Billing Certificate (HWSETA)', category: 'certification', subCategory: 'Healthcare Admin', certGroup: 'general' },
  { name: 'BLS / ACLS / PALS Emergency Medical Life Support', category: 'certification', subCategory: 'Healthcare Clinical', certGroup: 'general' },
  { name: 'SACE Educator Registration Certificate', category: 'certification', subCategory: 'Education Statutory', certGroup: 'general' },
  { name: 'OD ETDP Assessor & Moderator Registration (ETDP SETA)', category: 'certification', subCategory: 'Training & HR', certGroup: 'general' },
  { name: 'SABPP HR Practitioner Registration & Skills Development Facilitator (SDF)', category: 'certification', subCategory: 'HR Statutory', certGroup: 'general' },
  { name: 'LPC Legal Practice Council Admitted Attorney / Advocate', category: 'certification', subCategory: 'Legal Statutory', certGroup: 'general' },
  { name: 'POPIA Information Officer & FICA Compliance Certification', category: 'certification', subCategory: 'Compliance & Governance', certGroup: 'general' },
  { name: 'Practical Labour Law Short Course (CCMA / LRA / BCEA)', category: 'certification', subCategory: 'HR & Legal', certGroup: 'general' },
  { name: 'CompTIA A+ & Network+ Certification', category: 'certification', subCategory: 'ICT & Networking', certGroup: 'general' },
  { name: 'CompTIA Security+ / Cybersecurity Fundamentals', category: 'certification', subCategory: 'ICT & Cybersecurity', certGroup: 'general' },
  { name: 'Microsoft Azure Fundamentals (AZ-900) / Administrator (AZ-104)', category: 'certification', subCategory: 'Cloud Computing', certGroup: 'general' },
  { name: 'AWS Certified Cloud Practitioner / Solutions Architect', category: 'certification', subCategory: 'Cloud Computing', certGroup: 'general' },
  { name: 'Google IT Support Professional Certificate', category: 'certification', subCategory: 'ICT & Support', certGroup: 'general' },
  { name: 'PMP / PRINCE2 Foundation & Practitioner', category: 'certification', subCategory: 'Project Management', certGroup: 'general' },
  { name: 'W&RSETA POS Till Operations & Merchandising Certificate', category: 'certification', subCategory: 'Retail Training', certGroup: 'general' },
];

export function searchLocalDirectoryCatalog(
  entries: SaDirectoryCatalogEntry[],
  query: string,
  exclude: string[] = [],
  limit = 10
): SaDirectoryCatalogEntry[] {
  const excludeLower = new Set(exclude.map((e) => e.toLowerCase().trim()));
  const qLower = (query || '').trim().toLowerCase();
  const available = entries.filter((e) => !excludeLower.has(e.name.toLowerCase().trim()));

  if (!qLower) return available.slice(0, limit);

  const tokens = qLower.split(/\s+/).filter(Boolean);
  const scored: Array<{ entry: SaDirectoryCatalogEntry; rank: number }> = [];

  for (const entry of available) {
    const nameLower = entry.name.toLowerCase();
    const subLower = entry.subCategory.toLowerCase();
    const provLower = (entry.province || '').toLowerCase();
    const aliasLower = (entry.aliases || []).join(' ').toLowerCase();
    const combined = `${nameLower} ${subLower} ${provLower} ${aliasLower}`;

    let rank = 0;
    if (nameLower.startsWith(qLower)) rank += 120;
    else if (nameLower.includes(qLower)) rank += 85;
    else if (aliasLower.includes(qLower)) rank += 75;
    else if (subLower.includes(qLower) || provLower.includes(qLower)) rank += 45;

    if (tokens.length > 0 && tokens.every((t) => combined.includes(t))) {
      rank += 40;
    } else if (tokens.some((t) => t.length >= 2 && combined.includes(t))) {
      rank += 18;
    }

    if (rank > 0) scored.push({ entry, rank });
  }

  scored.sort((a, b) => b.rank - a.rank || a.entry.name.localeCompare(b.entry.name));
  return scored.slice(0, limit).map((s) => s.entry);
}

export function searchLocalSaInstitutions(
  institutionType: SaInstitutionTypeKey | string | undefined,
  query: string,
  limit = 10
): SaDirectoryCatalogEntry[] {
  const raw = String(institutionType || '').toLowerCase();
  const pool =
    raw.includes('high') || raw.includes('school')
      ? SA_SCHOOLS_DIRECTORY
      : raw.includes('tertiary') || raw.includes('college') || raw.includes('tvet')
      ? SA_COLLEGES_DIRECTORY
      : SA_UNIVERSITIES_DIRECTORY;
  return searchLocalDirectoryCatalog(pool, query, [], limit);
}

export function searchLocalSaCollegeCourses(query: string, limit = 10): SaDirectoryCatalogEntry[] {
  return searchLocalDirectoryCatalog(SA_COLLEGE_COURSES, query, [], limit);
}

export function getStreamsForCollegeCourse(courseName?: string): string[] {
  const clean = String(courseName || '').trim().toLowerCase();
  if (!clean) return [...GENERIC_COLLEGE_STREAMS];

  const exact = SA_COLLEGE_COURSES.find((c) => c.name.toLowerCase() === clean);
  if (exact?.streams?.length) return exact.streams;

  const partial = SA_COLLEGE_COURSES.find(
    (c) =>
      clean.includes(c.name.toLowerCase().split('(')[0].trim()) ||
      c.name.toLowerCase().includes(clean) ||
      clean.split(/\s+/).some((w) => w.length >= 5 && c.name.toLowerCase().includes(w))
  );
  if (partial?.streams?.length) return partial.streams;

  return [...GENERIC_COLLEGE_STREAMS];
}

export function searchLocalSaCertifications(
  query: string,
  existing: string[] = [],
  limit = 10,
  group?: CertificationSectionGroup
): SaDirectoryCatalogEntry[] {
  const pool = group
    ? SA_CERTIFICATIONS_TRAINING_DIRECTORY.filter((item) => item.certGroup === group)
    : SA_CERTIFICATIONS_TRAINING_DIRECTORY;
  return searchLocalDirectoryCatalog(pool, query, existing, limit);
}
