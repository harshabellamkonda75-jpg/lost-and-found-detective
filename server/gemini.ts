import { GoogleGenAI, Type, GenerateContentResponse } from '@google/genai';
import { ITEM_CATEGORIES, type ImageAnalysisResult } from '../shared/types.ts';
import {
  geminiImageAnalysisSchema,
  geminiMatchScoreSchema,
  redactSensitiveText,
} from '../shared/validation.ts';
import type { AllowedImageMime } from './uploads.ts';

export const GEMINI_MODEL = 'gemini-4-hydrogen';

export class AiServiceError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode: number, code: string) {
    super(message);
    this.name = 'AiServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key && key.length > 0 && key !== 'MY_GEMINI_API_KEY');
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new AiServiceError(
      'Gemini AI analysis is currently unavailable because GEMINI_API_KEY is not configured in Settings > Secrets. Enter the visible details manually to submit your report.',
      503,
      'AI_NOT_CONFIGURED'
    );
  }

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function classifyGeminiError(err: unknown): { error: AiServiceError; retryable: boolean } {
  if (err instanceof AiServiceError) {
    return { error: err, retryable: false };
  }

  const rawStatus =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : 0;
  const rawMessage = err instanceof Error ? err.message : '';

  if (rawStatus === 400 || rawStatus === 401 || rawStatus === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(rawMessage)) {
    return {
      error: new AiServiceError(
        'The Gemini API rejected the server credential. Verify GEMINI_API_KEY in Settings > Secrets.',
        502,
        'AI_AUTH_ERROR'
      ),
      retryable: false,
    };
  }

  if (rawStatus === 429 || /RESOURCE_EXHAUSTED/i.test(rawMessage)) {
    return {
      error: new AiServiceError(
        'Gemini AI quota or rate limit was reached. Please wait briefly or review your key quota in Settings > Secrets.',
        429,
        'AI_RATE_LIMITED'
      ),
      retryable: false,
    };
  }

  if (rawStatus === 404 || /NOT_FOUND/i.test(rawMessage)) {
    return {
      error: new AiServiceError(
        'The configured Gemini model could not be reached. Please try again later.',
        502,
        'AI_MODEL_UNAVAILABLE'
      ),
      retryable: false,
    };
  }

  const retryable = rawStatus >= 500 || rawStatus === 0 || /timeout|network|ECONNRESET|fetch failed/i.test(rawMessage);
  return {
    error: new AiServiceError(
      'Gemini AI encountered a temporary error while processing this request. Please retry or continue manually.',
      502,
      'AI_UPSTREAM_ERROR'
    ),
    retryable,
  };
}

async function withBackoffRetry<T>(operation: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastError: AiServiceError | null = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await operation();
    } catch (err) {
      const { error, retryable } = classifyGeminiError(err);
      lastError = error;
      if (!retryable || attempt === maxAttempts) {
        throw error;
      }
      const delayMs = 250 * 2 ** (attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError ?? new AiServiceError('Gemini AI request failed.', 502, 'AI_UPSTREAM_ERROR');
}

function parseJsonStrict(rawText: string | undefined): unknown {
  if (!rawText || !rawText.trim()) {
    throw new AiServiceError('Gemini returned an empty response.', 502, 'AI_EMPTY_RESPONSE');
  }
  try {
    return JSON.parse(rawText.trim());
  } catch {
    throw new AiServiceError('Gemini returned malformed structured output.', 502, 'AI_INVALID_JSON');
  }
}

export async function analyzeItemPhoto(
  base64Data: string,
  mimeType: AllowedImageMime
): Promise<ImageAnalysisResult> {
  const ai = getGeminiClient();

  const prompt = [
    'Inspect this lost-or-found personal item photograph for a campus recovery catalog.',
    `Choose category strictly from: ${ITEM_CATEGORIES.join(', ')}.`,
    'Identify primary color, optional secondary colors, 2-6 general visible physical characteristics (shape, material, closure, surface wear), a concise public title, and a neutral 1-2 sentence public description.',
    'PRIVACY REQUIREMENT: Never transcribe names, student ID numbers, credit card numbers, license plates, email addresses, phone numbers, QR text, addresses, or exact serial numbers into the public fields. If any personal identifier is visible in the photo, add a short note to privacyWarnings advising the user to obscure it.',
  ].join(' ');

  const response: GenerateContentResponse = await withBackoffRetry(() =>
    ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType,
              data: base64Data,
            },
          },
          { text: prompt },
        ],
      },
      config: {
        systemInstruction:
          'You are a careful institutional lost-and-found cataloguing assistant. Produce concise, factual, privacy-safe JSON descriptions. Never guess unseen contents.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          required: [
            'category',
            'primaryColor',
            'secondaryColors',
            'characteristics',
            'suggestedTitle',
            'publicDescription',
            'privacyWarnings',
          ],
          properties: {
            category: {
              type: Type.STRING,
              enum: [...ITEM_CATEGORIES],
            },
            primaryColor: { type: Type.STRING },
            secondaryColors: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            characteristics: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            suggestedTitle: { type: Type.STRING },
            publicDescription: { type: Type.STRING },
            privacyWarnings: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
        },
      },
    })
  );

  const parsed = geminiImageAnalysisSchema.safeParse(parseJsonStrict(response.text));
  if (!parsed.success) {
    throw new AiServiceError(
      'Gemini photo analysis output did not pass schema validation. Please fill in fields manually.',
      502,
      'AI_SCHEMA_INVALID'
    );
  }

  return {
    category: parsed.data.category,
    primaryColor: parsed.data.primaryColor,
    secondaryColors: parsed.data.secondaryColors,
    characteristics: parsed.data.characteristics.map((c) => redactSensitiveText(c)),
    suggestedTitle: redactSensitiveText(parsed.data.suggestedTitle),
    publicDescription: redactSensitiveText(parsed.data.publicDescription),
    privacyWarnings: parsed.data.privacyWarnings,
    model: GEMINI_MODEL,
  };
}

export interface MatchCandidateInput {
  itemName: string;
  category: string;
  color: string;
  location: string;
  timestamp: string;
  description: string;
  aiCharacteristics: string[];
  image?: { base64: string; mimeType: AllowedImageMime } | null;
}

export interface ScoredPairOutput {
  matchScore: number;
  matchReasons: string[];
  suggestedQuestions: string[];
}

export async function scoreCandidatePairWithGemini(
  lost: MatchCandidateInput,
  found: MatchCandidateInput
): Promise<ScoredPairOutput> {
  const ai = getGeminiClient();

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

  if (lost.image) {
    parts.push({ text: 'Image 1: Lost item reference photo provided by reporter.' });
    parts.push({ inlineData: { mimeType: lost.image.mimeType, data: lost.image.base64 } });
  }
  if (found.image) {
    parts.push({ text: 'Image 2: Found item catalog photo turned in to campus desk.' });
    parts.push({ inlineData: { mimeType: found.image.mimeType, data: found.image.base64 } });
  }

  parts.push({
    text: JSON.stringify({
      instruction:
        'Evaluate whether the LOST report and FOUND report describe the same physical object. Compare visual cues (if images attached), category, color, description similarity, campus location proximity, and chronological order (normally lost at or before found time). Return matchScore as an integer 0 to 100 representing potential match likelihood (NOT proof of ownership). Provide 2-5 concise, evidence-based matchReasons without exposing private identifiers. Provide 3 non-leading ownership verification questions a genuine owner could answer without revealing the answer.',
      lostReport: {
        title: lost.itemName,
        category: lost.category,
        color: lost.color,
        location: lost.location,
        timestamp: lost.timestamp,
        publicDescription: lost.description,
        characteristics: lost.aiCharacteristics,
      },
      foundReport: {
        title: found.itemName,
        category: found.category,
        color: found.color,
        location: found.location,
        timestamp: found.timestamp,
        publicDescription: found.description,
        characteristics: found.aiCharacteristics,
      },
    }),
  });

  const response: GenerateContentResponse = await withBackoffRetry(() =>
    ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: { parts },
      config: {
        systemInstruction:
          'You are an impartial campus lost-and-found analyst. Scores indicate potential overlap only and never prove ownership. Keep all reasons objective and concise, and phrase verification questions neutrally without hinting at hidden characteristics.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          required: ['matchScore', 'matchReasons', 'suggestedQuestions'],
          properties: {
            matchScore: { type: Type.INTEGER },
            matchReasons: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            suggestedQuestions: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
        },
      },
    })
  );

  const parsed = geminiMatchScoreSchema.safeParse(parseJsonStrict(response.text));
  if (!parsed.success) {
    throw new AiServiceError('Gemini match score failed validation.', 502, 'AI_SCHEMA_INVALID');
  }

  return {
    matchScore: Math.round(parsed.data.matchScore),
    matchReasons: parsed.data.matchReasons.map((r) => redactSensitiveText(r)),
    suggestedQuestions: parsed.data.suggestedQuestions.map((q) => redactSensitiveText(q)),
  };
}
