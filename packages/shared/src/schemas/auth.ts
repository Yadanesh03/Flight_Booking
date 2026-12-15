import { z } from 'zod';
import { OAUTH_PROVIDERS, PASSWORD_MAX_BYTES, PASSWORD_MIN_LENGTH, SIGNUP_OTP_LENGTH } from '../constants.js';

const byteLength = (value: string): number => new TextEncoder().encode(value).length;

/** Lowercased + trimmed, valid, <= 255 chars. */
export const emailSchema = z.string().trim().toLowerCase().max(255).pipe(z.email());

const passwordTooLong = `Password must be at most ${PASSWORD_MAX_BYTES} bytes.`;

export const registerSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: emailSchema,
  password: z
    .string()
    .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`)
    .refine((value) => byteLength(value) <= PASSWORD_MAX_BYTES, { message: passwordTooLong })
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: emailSchema,
  password: z
    .string()
    .min(1)
    .refine((value) => byteLength(value) <= PASSWORD_MAX_BYTES, { message: passwordTooLong })
});
export type LoginInput = z.infer<typeof loginSchema>;

/** POST /api/auth/register/verify. */
export const verifySignupSchema = z.object({
  email: emailSchema,
  code: z
    .string()
    .trim()
    .regex(new RegExp(`^[0-9]{${String(SIGNUP_OTP_LENGTH)}}$`), `Enter the ${SIGNUP_OTP_LENGTH}-digit code.`)
});
export type VerifySignupInput = z.infer<typeof verifySignupSchema>;

/** POST /api/auth/register/resend. */
export const resendSignupSchema = z.object({ email: emailSchema });
export type ResendSignupInput = z.infer<typeof resendSignupSchema>;

export const oauthProviderSchema = z.enum(OAUTH_PROVIDERS);

/** `?next=` after an OAuth sign-in: a same-origin path only (never `//host` or a full URL). */
export const safeNextPathSchema = z
  .string()
  .max(512)
  .regex(/^\/(?![/\\])[^\s\\]*$/, 'Must be a same-origin path.')
  .catch('/');
