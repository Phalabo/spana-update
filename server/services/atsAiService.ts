import { Type } from '@google/genai';
import mammoth from 'mammoth';
import {
  extractWorkExperienceMetrics,
  normalizeWorkExperiencePeriod,
} from '../../src/utils/cvMatchParameters.ts';
import { ParsedResumeData } from '../types/ats.ts';
import { generateContentWithQuotaGuard, requireSharedGeminiClient } from './geminiRateLimiter.ts';

export const ATS_RESUME_PARSER_SYSTEM_INSTRUCTION = `You are a deterministic South African ATS Resume Parser for Spana by Phalabo.
Extract structured candidate data accurately from uploaded PDF or DOCX CVs without fabricating credentials, dates, or employers.
Normalize South African qualifications (e.g., Matric / NSC, NQF levels, TVET N1-N6, BCom, BSc, Red Seal Trade Test) and preserve exact skills, work history, education, and contact info.`;

export const ATS_SCORING_SYSTEM_INSTRUCTION = `You are an objective South African ATS Candidate Evaluator for Spana by Phalabo.
Evaluate a parsed candidate profile strictly against the target job's title, description, and requiredSkills.
Return:
1. aiMatchScore: normalized integer between 0 and 100 using the rubric:
   - 0-39: Missing core mandatory qualifications or critical required skills
   - 40-64: Partial skill overlap or adjacent experience; requires upskilling
   - 65-84: Strong fit matching most requiredSkills and relevant role seniority
   - 85-100: Exceptional match meeting all core requiredSkills, domain experience, and measurable impact
2. aiMatchReasoning: concise 2-4 sentence ranking justification citing concrete evidence from workHistory, education, and skills (never invent skills not present in the resume).
3. matchedSkills: array of requiredSkills demonstrated in the candidate's CV.
4. missingSkills: array of requiredSkills absent from the candidate's CV.`;

export function buildAtsScoringPrompt(params: {
  jobTitle: string;
  jobDescription: string;
  requiredSkills: string[];
  resumeParsedData: ParsedResumeData;
}): string {
  return `JOB SPECIFICATION:
Title: ${params.jobTitle}
Required Skills: ${JSON.stringify(params.requiredSkills)}
Description:
${params.jobDescription}

PARSED CANDIDATE RESUME JSON:
${JSON.stringify(params.resumeParsedData, null, 2)}

TASK:
Evaluate the candidate strictly against the job specification and requiredSkills. Produce a normalized aiMatchScore (0-100) and a concise, evidence-based aiMatchReasoning justification for the employer ranking dashboard.`;
}

/**
 * Extract raw text from a DOCX buffer using mammoth, or pass PDF bytes directly to Gemini multimodal input.
 */
export async function parseResumeDocument(params: {
  buffer?: Buffer;
  base64Data?: string;
  mimeType: string;
  plainTextFallback?: string;
}): Promise<ParsedResumeData> {
  const mime = (params.mimeType || '').toLowerCase();
  const isDocx =
    mime.includes('wordprocessingml') ||
    mime.includes('msword') ||
    mime.endsWith('docx');
  const isPdf = mime.includes('pdf');

  let extractedText = params.plainTextFallback || '';
  const buffer =
    params.buffer ||
    (params.base64Data ? Buffer.from(params.base64Data.replace(/^data:[^;]+;base64,/, ''), 'base64') : undefined);

  if (isDocx && buffer) {
    const docxResult = await mammoth.extractRawText({ buffer });
    extractedText = docxResult.value || extractedText;
  }

  const contents =
    isPdf && buffer
      ? {
          parts: [
            {
              inlineData: {
                mimeType: 'application/pdf',
                data: buffer.toString('base64'),
              },
            },
            {
              text: 'Parse this South African CV / resume PDF into the structured JSON schema.',
            },
          ],
        }
      : `Parse the following CV / resume text into the structured JSON schema:\n\n${extractedText.slice(0, 40000)}`;

  const { response, rateLimited } = await generateContentWithQuotaGuard({
    ai: requireSharedGeminiClient(),
    models: ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
    isBackground: false,
    buildRequest: () => ({
      contents,
      config: {
        systemInstruction: ATS_RESUME_PARSER_SYSTEM_INSTRUCTION,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            contactInfo: {
              type: Type.OBJECT,
              properties: {
                fullName: { type: Type.STRING },
                email: { type: Type.STRING },
                phone: { type: Type.STRING },
                location: { type: Type.STRING },
                idNumber: { type: Type.STRING },
              },
              required: ['fullName', 'email', 'phone', 'location'],
            },
            summary: { type: Type.STRING },
            skills: { type: Type.ARRAY, items: { type: Type.STRING } },
            workHistory: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  company: { type: Type.STRING },
                  role: { type: Type.STRING },
                  startDate: { type: Type.STRING },
                  endDate: { type: Type.STRING },
                  highlights: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: ['company', 'role', 'startDate', 'endDate', 'highlights'],
              },
            },
            education: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  institution: { type: Type.STRING },
                  qualification: { type: Type.STRING },
                  year: { type: Type.STRING },
                },
                required: ['institution', 'qualification', 'year'],
              },
            },
            certifications: { type: Type.ARRAY, items: { type: Type.STRING } },
            totalYearsExperience: { type: Type.NUMBER },
          },
          required: [
            'contactInfo',
            'summary',
            'skills',
            'workHistory',
            'education',
            'certifications',
            'totalYearsExperience',
          ],
        },
      },
    }),
  });
  if (!response) {
    throw new Error(rateLimited ? 'CV parsing AI is temporarily busy. Please try again shortly.' : 'Could not parse CV document.');
  }

  const rawJson = (response.text ?? '{}').trim();
  const parsed = JSON.parse(rawJson) as ParsedResumeData;
  if (Array.isArray(parsed.workHistory)) {
    parsed.workHistory = parsed.workHistory.map((item) => {
      const period = normalizeWorkExperiencePeriod({
        startDate: item?.startDate,
        endDate: item?.endDate,
      });
      return {
        ...item,
        startDate: period.startDate,
        endDate: period.endDate,
      };
    });
    if (!parsed.totalYearsExperience || parsed.totalYearsExperience <= 0) {
      const metrics = extractWorkExperienceMetrics(
        parsed.workHistory.map((w, idx) => ({
          id: `ats-${idx}`,
          company: w.company,
          role: w.role,
          location: '',
          startDate: w.startDate,
          endDate: w.endDate,
          isCurrent: w.endDate === 'Present',
          highlights: Array.isArray(w.highlights) ? w.highlights : [],
        }))
      );
      if (metrics.totalYears > 0) {
        parsed.totalYearsExperience = metrics.totalYears;
      }
    }
  }
  return parsed;
}

export interface AtsScoreOutput {
  aiMatchScore: number;
  aiMatchReasoning: string;
  matchedSkills: string[];
  missingSkills: string[];
}

export async function scoreCandidateAgainstJob(params: {
  jobTitle: string;
  jobDescription: string;
  requiredSkills: string[];
  resumeParsedData: ParsedResumeData;
}): Promise<AtsScoreOutput> {
  const prompt = buildAtsScoringPrompt(params);

  const { response, rateLimited } = await generateContentWithQuotaGuard({
    ai: requireSharedGeminiClient(),
    models: ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
    isBackground: false,
    buildRequest: () => ({
      contents: prompt,
      config: {
        systemInstruction: ATS_SCORING_SYSTEM_INSTRUCTION,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            aiMatchScore: {
              type: Type.INTEGER,
              description: 'Normalized candidate-to-job match score from 0 to 100.',
            },
            aiMatchReasoning: {
              type: Type.STRING,
              description: 'Concise 2-4 sentence evidence-backed ranking justification.',
            },
            matchedSkills: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            missingSkills: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
          required: ['aiMatchScore', 'aiMatchReasoning', 'matchedSkills', 'missingSkills'],
        },
      },
    }),
  });
  if (!response) {
    throw new Error(rateLimited ? 'ATS scoring AI is temporarily busy. Please try again shortly.' : 'Could not score candidate against job.');
  }

  const parsed = JSON.parse((response.text ?? '{}').trim()) as AtsScoreOutput;
  return {
    aiMatchScore: Math.max(0, Math.min(100, Math.round(Number(parsed.aiMatchScore || 0)))),
    aiMatchReasoning: String(parsed.aiMatchReasoning || '').slice(0, 2000),
    matchedSkills: Array.isArray(parsed.matchedSkills) ? parsed.matchedSkills : [],
    missingSkills: Array.isArray(parsed.missingSkills) ? parsed.missingSkills : [],
  };
}
