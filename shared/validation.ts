import { z } from 'zod';
import { ITEM_CATEGORIES, isSafeImageUrl } from './types.ts';

export const registerSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Full name must be at least 2 characters.')
    .max(80, 'Full name must be under 80 characters.'),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email('Enter a valid email address.')
    .max(120, 'Email address is too long.'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .max(128, 'Password must be under 128 characters.'),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address.'),
  password: z.string().min(1, 'Password is required.').max(128),
});

export const claimAdminSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Full name must be at least 2 characters.')
    .max(80, 'Full name must be under 80 characters.'),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email('Enter a valid email address.')
    .max(120, 'Email address is too long.'),
  password: z
    .string()
    .min(8, 'Administrator password must be at least 8 characters.')
    .max(128, 'Password must be under 128 characters.'),
  passcode: z.string().max(128).optional(),
});

export const createItemSchema = z.object({
  reportType: z.enum(['lost', 'found']),
  itemName: z
    .string()
    .trim()
    .min(3, 'Item title must be at least 3 characters.')
    .max(100, 'Item title must be under 100 characters.'),
  description: z
    .string()
    .trim()
    .min(10, 'Provide at least 10 characters describing visible appearance.')
    .max(1000, 'Description must be under 1000 characters.'),
  privateDetails: z
    .string()
    .trim()
    .max(600, 'Private identifying details must be under 600 characters.')
    .optional()
    .default(''),
  aiCharacteristics: z
    .array(z.string().trim().min(1).max(60))
    .max(12)
    .optional()
    .default([]),
  imageUrl: z
    .string()
    .trim()
    .nullable()
    .optional()
    .refine((val) => !val || isSafeImageUrl(val), {
      message: 'Image URL must reference an uploaded or verified asset file.',
    }),
  category: z.enum(ITEM_CATEGORIES),
  color: z
    .string()
    .trim()
    .min(2, 'Primary color is required.')
    .max(40, 'Color name is too long.'),
  location: z
    .string()
    .trim()
    .min(2, 'Campus location is required.')
    .max(120, 'Location must be under 120 characters.'),
  timestamp: z
    .string()
    .trim()
    .refine((val) => !Number.isNaN(Date.parse(val)), {
      message: 'Provide a valid date and time.',
    }),
});

export const updateItemSchema = z.object({
  itemName: z.string().trim().min(3).max(100).optional(),
  description: z.string().trim().min(10).max(1000).optional(),
  privateDetails: z.string().trim().max(600).optional(),
  category: z.enum(ITEM_CATEGORIES).optional(),
  color: z.string().trim().min(2).max(40).optional(),
  location: z.string().trim().min(2).max(120).optional(),
  timestamp: z
    .string()
    .trim()
    .refine((val) => !Number.isNaN(Date.parse(val)), {
      message: 'Provide a valid date and time.',
    })
    .optional(),
  status: z.enum(['open', 'matched', 'recovered', 'closed']).optional(),
});

export const imageDataUrlSchema = z.object({
  dataUrl: z
    .string()
    .min(32, 'Image payload is required.')
    .max(7_200_000, 'Image payload exceeds maximum allowed 5 MB size.'),
});

export const submitVerificationSchema = z.object({
  matchId: z.string().trim().min(1, 'Match ID is required.').max(64),
  answers: z
    .array(
      z
        .string()
        .trim()
        .min(2, 'Each verification question requires an answer.')
        .max(400, 'Answer must be under 400 characters.')
    )
    .min(1, 'Provide at least one verification answer.')
    .max(5),
  additionalProof: z
    .string()
    .trim()
    .max(600, 'Additional proof note must be under 600 characters.')
    .optional()
    .default(''),
});

export const approveRecoverySchema = z.object({
  verificationId: z.string().trim().min(1).max(64),
  handoverLocation: z
    .string()
    .trim()
    .min(2, 'Handover location is required.')
    .max(120),
  reviewerNotes: z.string().trim().max(600).optional().default(''),
  markRecoveredImmediately: z.boolean().optional().default(true),
});

export const rejectRecoverySchema = z.object({
  verificationId: z.string().trim().min(1).max(64),
  reviewerNotes: z
    .string()
    .trim()
    .min(5, 'Provide a brief reason for requesting more proof or rejecting.')
    .max(600),
});

export const updateRoleSchema = z.object({
  role: z.enum(['student', 'admin']),
});

export const geminiImageAnalysisSchema = z.object({
  category: z.enum(ITEM_CATEGORIES),
  primaryColor: z.string().trim().min(1).max(40),
  secondaryColors: z.array(z.string().trim().min(1).max(40)).max(5).default([]),
  characteristics: z.array(z.string().trim().min(1).max(60)).min(1).max(8),
  suggestedTitle: z.string().trim().min(3).max(90),
  publicDescription: z.string().trim().min(10).max(500),
  privacyWarnings: z.array(z.string().trim().min(1).max(160)).max(4).default([]),
});

export const geminiMatchScoreSchema = z.object({
  matchScore: z.number().min(0).max(100),
  matchReasons: z.array(z.string().trim().min(3).max(200)).min(1).max(6),
  suggestedQuestions: z.array(z.string().trim().min(8).max(200)).min(2).max(4),
});

/**
 * Redacts obvious private identifiers (emails, phone numbers, 8+ digit IDs/serials)
 * from public-facing descriptions so sensitive details are never exposed in listings.
 */
export function redactSensitiveText(input: string): string {
  return input
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email redacted]')
    .replace(/(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?)\d{3}[\s.-]?\d{4}/g, '[phone redacted]')
    .replace(/\b\d{4}[\s-]?\d{4}[\s-]?\d{2,8}\b/g, '[number redacted]')
    .replace(/\b(?:SN|S\/N|ID|ROLL)[:#\s-]*[A-Z0-9-]{5,}\b/gi, '[identifier redacted]');
}

export function formatZodError(error: z.ZodError): string {
  const first = error.issues[0];
  if (!first) return 'Invalid request payload.';
  return first.message;
}
