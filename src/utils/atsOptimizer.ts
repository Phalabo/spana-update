import { ResumeData, TargetJob, OptimizationAudit, OptimizationTip } from '../types/resume';

const POWER_ACTION_VERBS = [
  'spearheaded', 'orchestrated', 'architected', 'engineered', 'championed',
  'accelerated', 'transformed', 'formulated', 'streamlined', 'pioneered',
  'executed', 'mentored', 'scaled', 'optimized', 'instituted', 'delivered',
  'decreased', 'boosted', 'generated', 'cultivated', 'automated', 'revamped'
];

const PASSIVE_OR_WEAK_PHRASES = [
  'responsible for', 'assisted with', 'worked on', 'helped to', 'duties included',
  'participated in', 'tasked with', 'handled daily'
];

/**
 * Extracts key technical terms and domain keywords from job description
 */
export function extractKeywordsFromText(text: string): string[] {
  if (!text) return [];
  
  const commonStopWords = new Set([
    'and', 'the', 'for', 'with', 'our', 'that', 'this', 'from', 'you', 'will',
    'have', 'are', 'your', 'about', 'team', 'work', 'experience', 'years',
    'looking', 'role', 'company', 'position', 'across', 'every', 'other',
    'strong', 'building', 'deep', 'modern', 'using'
  ]);

  // Extract capitalized multi-word phrases and common tech keywords
  const words = text
    .replace(/[^\w\s\-\+\#\.\/]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 2);

  const candidates = new Set<string>();

  // Look for tech patterns (e.g., C++, Node.js, CI/CD, React, AWS, GCP, Python)
  const techRegex = /\b(React|Next\.js|TypeScript|JavaScript|Node\.js|Python|Go|Golang|Java|C\+\+|Rust|Docker|Kubernetes|AWS|GCP|Azure|GraphQL|REST|PostgreSQL|Postgres|MySQL|Redis|Kafka|CI\/CD|Terraform|Microservices|Distributed Systems|System Design|Machine Learning|AI|LLM|SQL|NoSQL|Linux|Git|Figma|Product Management|Agile|Scrum|DevOps)\b/gi;
  
  let match;
  while ((match = techRegex.exec(text)) !== null) {
    // Canonicalize capital letters
    candidates.add(match[0].trim());
  }

  // Also extract notable capitalized or frequent noun tokens
  words.forEach(w => {
    const clean = w.trim();
    if (clean.length > 3 && !commonStopWords.has(clean.toLowerCase())) {
      if (/^[A-Z][a-zA-Z0-9\+\#\.]+$/.test(clean)) {
        candidates.add(clean);
      }
    }
  });

  return Array.from(candidates).slice(0, 15);
}

/**
 * Evaluates the resume against target job criteria and returns actionable optimization tips
 */
export function runAtsAudit(resume: ResumeData, targetJob: TargetJob): OptimizationAudit {
  if (!resume) {
    return {
      score: 50,
      keywordScore: 50,
      impactScore: 50,
      verbScore: 50,
      matchedKeywords: [],
      missingKeywords: [],
      tips: []
    };
  }

  const pInfo = resume.personalInfo || {} as any;
  const exps = Array.isArray(resume.experience) ? resume.experience : [];
  const edus = Array.isArray(resume.education) ? resume.education : [];
  const skills = resume.skills || { technical: [], tools: [], soft: [] };
  const techSkills = Array.isArray(skills.technical) ? skills.technical : [];
  const toolSkills = Array.isArray(skills.tools) ? skills.tools : [];
  const softSkills = Array.isArray(skills.soft) ? skills.soft : [];
  const projects = Array.isArray(resume.projects) ? resume.projects : [];
  const certs = Array.isArray(resume.certifications) ? resume.certifications : [];

  const languages = Array.isArray(resume.languages) ? resume.languages : [];

  const allResumeText = [
    pInfo.fullName || '',
    pInfo.title || '',
    pInfo.drivingLicense || '',
    resume.summary || '',
    ...exps.flatMap(e => [
      e?.company || '',
      e?.role || '',
      e?.location || '',
      e?.referenceName || '',
      e?.referencePosition || '',
      e?.reference || '',
      ...(Array.isArray(e?.highlights) ? e.highlights : [])
    ]),
    ...edus.map(ed => `${ed?.level || ''} ${ed?.degree || ''} ${ed?.field || ''} ${(Array.isArray(ed?.subjects) ? ed.subjects.join(' ') : '')} ${ed?.honors || ''} ${ed?.institution || ''}`),
    ...techSkills,
    ...toolSkills,
    ...softSkills,
    ...projects.flatMap(p => [p?.title || '', p?.description || '', ...(Array.isArray(p?.highlights) ? p.highlights : [])]),
    ...certs,
    ...languages.map((l: any) => (typeof l === 'string' ? l : `${l?.language || ''} ${l?.proficiency || ''}`))
  ].join(' ').toLowerCase();

  // 1. Target Job Keyword Analysis
  const targetExtracted = Array.isArray(targetJob?.extractedKeywords) ? targetJob.extractedKeywords : [];
  const targetKeywords = targetExtracted.length > 0 
    ? targetExtracted 
    : extractKeywordsFromText(targetJob?.description || targetJob?.title || '');

  const matchedKeywords: string[] = [];
  const missingKeywords: string[] = [];

  targetKeywords.forEach(kw => {
    if (!kw || typeof kw !== 'string') return;
    const kwLower = kw.toLowerCase();
    if (allResumeText.includes(kwLower)) {
      matchedKeywords.push(kw);
    } else {
      missingKeywords.push(kw);
    }
  });

  const keywordScore = targetKeywords.length > 0
    ? Math.round((matchedKeywords.length / targetKeywords.length) * 100)
    : 85;

  // 2. Quantified Impact & Metrics Analysis
  // Checks for digits, %, $, k, ms, x multiplier
  const metricRegex = /\b(\d+[\.,]?\d*|\$\d+|\d+[%kKmMxX]|\b\d+\s*(users|customers|requests|seconds|ms|hours|days|percent|growth|cost|revenue))\b/i;
  
  let totalBullets = 0;
  let metricBullets = 0;
  let weakPhraseBullets: string[] = [];

  exps.forEach(exp => {
    const highlights = Array.isArray(exp?.highlights) ? exp.highlights : [];
    highlights.forEach(h => {
      if (!h || typeof h !== 'string') return;
      totalBullets++;
      if (metricRegex.test(h)) {
        metricBullets++;
      }
      const lower = h.toLowerCase();
      PASSIVE_OR_WEAK_PHRASES.forEach(weak => {
        if (lower.includes(weak)) {
          weakPhraseBullets.push(weak);
        }
      });
    });
  });

  const impactRatio = totalBullets > 0 ? (metricBullets / totalBullets) : 0;
  const impactScore = Math.min(100, Math.round(impactRatio * 115));

  // 3. Action Verb Scoring
  let powerVerbCount = 0;
  exps.forEach(exp => {
    const highlights = Array.isArray(exp?.highlights) ? exp.highlights : [];
    highlights.forEach(h => {
      if (!h || typeof h !== 'string') return;
      const firstWord = h.trim().split(/\s+/)[0]?.toLowerCase();
      if (firstWord && POWER_ACTION_VERBS.includes(firstWord)) {
        powerVerbCount++;
      }
    });
  });

  const verbRatio = totalBullets > 0 ? (powerVerbCount / totalBullets) : 0;
  const verbScore = Math.min(100, Math.round(verbRatio * 110 + 20));

  // Calculate Overall Weighted ATS & Tailoring Score
  const overallScore = Math.round(
    (keywordScore * 0.45) + (impactScore * 0.30) + (verbScore * 0.25)
  );

  // 4. Generate High-Yield Optimization Tips
  const tips: OptimizationTip[] = [];

  // Tip: Missing critical keywords from the target job
  if (missingKeywords.length > 0) {
    tips.push({
      id: 'tip-missing-keywords',
      type: 'keyword',
      severity: missingKeywords.length > 3 ? 'high' : 'medium',
      title: `Inject ${missingKeywords.length} Missing Target Job Keywords`,
      suggestion: `Your target job specifies "${missingKeywords.slice(0, 3).join(', ')}". Adding these into your Technical Skills and recent Experience highlights will boost your ATS parsing rank.`,
      actionLabel: `Add ${missingKeywords[0]} to Skills`,
      fieldTarget: 'skills'
    });
  }

  // Tip: Quantified metrics
  if (impactRatio < 0.6) {
    tips.push({
      id: 'tip-add-metrics',
      type: 'metric',
      severity: 'high',
      title: 'Strengthen Results with Concrete Metrics (STAR Method)',
      suggestion: `${Math.round((1 - impactRatio) * 100)}% of your bullet points lack quantified impact. Add percentage growth, latency cuts, revenue, or team scale to demonstrate real business outcomes.`,
      actionLabel: 'AI Quantify Bullets',
      fieldTarget: 'experience'
    });
  }

  // Tip: Weak/passive verbs
  if (weakPhraseBullets.length > 0) {
    tips.push({
      id: 'tip-replace-passive-verbs',
      type: 'verb',
      severity: 'medium',
      title: 'Replace Passive Responsibilities with Power Action Verbs',
      suggestion: `Detected passive phrasing ("${weakPhraseBullets[0]}"). Replace with executive verbs like "Spearheaded", "Engineered", or "Orchestrated".`,
      actionLabel: 'Enhance Action Verbs',
      fieldTarget: 'experience'
    });
  }

  // Tip: Summary tailoring
  const summaryLower = (resume.summary || '').toLowerCase();
  const targetTitleLower = (targetJob?.title || '').toLowerCase();
  if (targetTitleLower && targetTitleLower.split(' ')[0] && !summaryLower.includes(targetTitleLower.split(' ')[0])) {
    tips.push({
      id: 'tip-tailor-summary',
      type: 'summary',
      severity: 'medium',
      title: `Align Executive Summary to "${targetJob.title}"`,
      suggestion: `Opening your summary with an explicit alignment to "${targetJob.title}" immediately captures the hiring manager's attention within the first 6-second scan.`,
      actionLabel: 'AI Tailor Summary',
      fieldTarget: 'summary'
    });
  }

  // Tip: ATS formatting check
  if (!pInfo.email || !pInfo.phone || !pInfo.location) {
    tips.push({
      id: 'tip-complete-contact',
      type: 'formatting',
      severity: 'high',
      title: 'Complete Header Contact Details for Recruiter Reachout',
      suggestion: 'Ensure your email, phone, and city/state are present in your header so recruiters and ATS auto-parsers can index your profile.',
      fieldTarget: 'personalInfo'
    });
  }

  return {
    score: Math.max(35, Math.min(99, overallScore)),
    keywordScore,
    impactScore,
    verbScore,
    matchedKeywords,
    missingKeywords,
    tips
  };
}
