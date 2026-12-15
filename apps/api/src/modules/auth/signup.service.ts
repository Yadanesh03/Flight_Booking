import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcrypt';
import {
  BCRYPT_COST,
  SIGNUP_OTP_LENGTH,
  SIGNUP_OTP_MAX_ATTEMPTS,
  SIGNUP_OTP_MAX_SENDS,
  SIGNUP_OTP_RESEND_COOLDOWN_SECONDS,
  SIGNUP_OTP_TTL_SECONDS,
  type RegisterInput,
  type SignupPendingDto,
  type VerifySignupInput
} from '@flight/shared';
import { config } from '../../platform/config.js';
import { db } from '../../platform/db.js';
import { AppError } from '../../platform/errors.js';
import { moduleLogger } from '../../platform/logger.js';
import { mailer, mailerDelivers } from '../../platform/mailer.js';
import { coordGuard, coordRedis } from '../../platform/redis.js';
import { authService, type AuthResult } from './auth.service.js';
import { sessionService, type SessionMeta } from './session.service.js';
import { usersRepository } from './users.repository.js';

const log = moduleLogger('auth');

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');
const pendingKey = (email: string): string => `auth:signup:${sha256(email)}`;
/** The code is stored hashed (bound to the email) so a Redis dump does not show it directly. */
const codeHash = (email: string, code: string): string => sha256(`${email}:${code}`);
/** Returns the new attempt count, or -1 when the pending sign-up no longer exists. */
const COUNT_ATTEMPT_SCRIPT = "if redis.call('EXISTS', KEYS[1]) == 0 then return -1 end return redis.call('HINCRBY', KEYS[1], 'attempts', 1)";

function newCode(): string {
  return String(randomInt(0, 10 ** SIGNUP_OTP_LENGTH)).padStart(SIGNUP_OTP_LENGTH, '0');
}

/**
 * Pending sign-up, a redis-coord HASH `auth:signup:<sha256(email)>` (TTL = SIGNUP_OTP_TTL_SECONDS):
 * name, passwordHash, codeHash, attempts, sends, lastSentAt, expiresAt. The user row is only created
 * once the emailed code is verified, so an unverified address never becomes an account.
 */
interface PendingSignup {
  name: string;
  passwordHash: string;
  codeHash: string;
  attempts: number;
  sends: number;
  lastSentAt: number;
  expiresAt: number;
}

function parsePending(raw: Record<string, string>): PendingSignup | null {
  const { name, passwordHash, codeHash: hash } = raw;
  if (name === undefined || passwordHash === undefined || hash === undefined) return null;
  return {
    name,
    passwordHash,
    codeHash: hash,
    attempts: Number(raw['attempts'] ?? 0),
    sends: Number(raw['sends'] ?? 1),
    lastSentAt: Number(raw['lastSentAt'] ?? 0),
    expiresAt: Number(raw['expiresAt'] ?? 0)
  };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

async function sendCode(email: string, name: string, code: string): Promise<void> {
  const minutes = Math.round(SIGNUP_OTP_TTL_SECONDS / 60);
  await mailer.send({
    to: email,
    subject: `${code} is your AeroNest verification code`,
    text: `Hi ${name},\n\nYour AeroNest verification code is ${code}. It expires in ${minutes} minutes.\n\nIf you did not try to create an account, you can ignore this email.`,
    html: `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;padding:24px">
<h2 style="color:#0c4a6e;margin:0 0 16px">Verify your email</h2>
<p>Hi ${escapeHtml(name)},</p>
<p>Use this code to finish creating your AeroNest account:</p>
<p style="font-size:32px;letter-spacing:8px;font-weight:700;background:#f0f9ff;border-radius:12px;padding:16px;text-align:center;color:#0369a1">${code}</p>
<p style="color:#64748b;font-size:14px">It expires in ${minutes} minutes. If you did not try to create an account, you can ignore this email.</p>
</div>`
  });
}

function pendingDto(email: string, pending: Pick<PendingSignup, 'expiresAt' | 'lastSentAt'>, code: string): SignupPendingDto {
  const dto: SignupPendingDto = {
    email,
    expiresAt: new Date(pending.expiresAt).toISOString(),
    resendAvailableAt: new Date(pending.lastSentAt + SIGNUP_OTP_RESEND_COOLDOWN_SECONDS * 1000).toISOString()
  };
  // DECISION: with no SMTP server configured outside production, the code is returned so the flow
  // can be completed locally (the UI shows it in a dev-only hint). Never in production.
  if (!mailerDelivers() && !config.isProduction) dto.devCode = code;
  return dto;
}

function cooldownLeftSeconds(pending: PendingSignup, now: number): number {
  return Math.ceil((pending.lastSentAt + SIGNUP_OTP_RESEND_COOLDOWN_SECONDS * 1000 - now) / 1000);
}

async function loadPending(email: string): Promise<PendingSignup | null> {
  return parsePending(await coordGuard(() => coordRedis.hgetall(pendingKey(email))));
}

/** Stores the pending sign-up with a fresh code and emails it. Undoes the store if sending fails. */
async function issueCode(email: string, name: string, passwordHash: string, sends: number): Promise<SignupPendingDto> {
  const code = newCode();
  const now = Date.now();
  const pending: PendingSignup = {
    name,
    passwordHash,
    codeHash: codeHash(email, code),
    attempts: 0,
    sends,
    lastSentAt: now,
    expiresAt: now + SIGNUP_OTP_TTL_SECONDS * 1000
  };
  const key = pendingKey(email);
  await coordGuard(() =>
    coordRedis
      .multi()
      .del(key)
      .hset(key, { ...pending })
      .expire(key, SIGNUP_OTP_TTL_SECONDS)
      .exec()
  );
  try {
    await sendCode(email, name, code);
  } catch (error) {
    await coordGuard(() => coordRedis.del(key));
    log.error({ event: 'EMAIL_SEND_FAILED', err: error instanceof Error ? error.message : String(error) }, 'EMAIL_SEND_FAILED');
    throw new AppError('SERVICE_UNAVAILABLE', { message: 'We could not send the verification email. Please try again.' });
  }
  log.info({ event: 'AUTH_SIGNUP_CODE_SENT', emailHash: sha256(email).slice(0, 12), sends }, 'AUTH_SIGNUP_CODE_SENT');
  return pendingDto(email, pending, code);
}

export const signupService = {
  /**
   * POST /api/auth/register. With SIGNUP_EMAIL_VERIFICATION off (the default) the account is created
   * and signed in at once. With it on: validates, rejects a taken email, hashes the password and
   * emails a one-time code; submitting again (e.g. to fix a typo in the name) replaces the pending
   * sign-up, subject to the resend cooldown and the per-sign-up send cap.
   */
  async start(input: RegisterInput, meta: SessionMeta = {}): Promise<{ created: AuthResult } | { pending: SignupPendingDto }> {
    const { email } = input;
    if (!config.signupEmailVerification) {
      const user = await authService.createUser({ name: input.name, email, password: input.password });
      const sid = await sessionService.create(user.id, user.role, { ...meta, method: 'signup' });
      log.info({ event: 'AUTH_REGISTER', userId: user.id }, 'AUTH_REGISTER');
      return { created: { user, sid } };
    }
    if ((await usersRepository.findByEmail(db, email)) !== undefined) throw new AppError('EMAIL_TAKEN');

    const existing = await loadPending(email);
    if (existing !== null) {
      const wait = cooldownLeftSeconds(existing, Date.now());
      if (wait > 0) throw new AppError('VERIFICATION_RESEND_TOO_SOON', { retryAfterSeconds: wait });
      if (existing.sends >= SIGNUP_OTP_MAX_SENDS) {
        throw new AppError('VERIFICATION_RESEND_TOO_SOON', {
          message: 'Too many codes were requested for this email. Please try again later.',
          retryAfterSeconds: Math.max(1, Math.ceil((existing.expiresAt - Date.now()) / 1000))
        });
      }
    }
    const passwordHash = await bcrypt.hash(input.password, BCRYPT_COST);
    return { pending: await issueCode(email, input.name, passwordHash, (existing?.sends ?? 0) + 1) };
  },

  /** POST /api/auth/register/resend: a new code for an existing pending sign-up. */
  async resend(email: string): Promise<SignupPendingDto> {
    const pending = await loadPending(email);
    if (pending === null) throw new AppError('VERIFICATION_EXPIRED');
    const wait = cooldownLeftSeconds(pending, Date.now());
    if (wait > 0) throw new AppError('VERIFICATION_RESEND_TOO_SOON', { retryAfterSeconds: wait });
    if (pending.sends >= SIGNUP_OTP_MAX_SENDS) {
      throw new AppError('VERIFICATION_RESEND_TOO_SOON', {
        message: 'Too many codes were requested for this email. Please try again later.',
        retryAfterSeconds: Math.max(1, Math.ceil((pending.expiresAt - Date.now()) / 1000))
      });
    }
    return issueCode(email, pending.name, pending.passwordHash, pending.sends + 1);
  },

  /**
   * POST /api/auth/register/verify. Every attempt is counted atomically (HINCRBY) before the code
   * is compared, so parallel guesses cannot exceed SIGNUP_OTP_MAX_ATTEMPTS. The pending record is
   * deleted by exactly one successful caller (DEL returns 1), which then creates the user.
   */
  async verify(input: VerifySignupInput, meta: SessionMeta = {}): Promise<AuthResult> {
    const { email, code } = input;
    const key = pendingKey(email);
    const pending = await loadPending(email);
    if (pending === null) throw new AppError('VERIFICATION_EXPIRED');

    // Atomic "increment only if it still exists": a bare HINCRBY would recreate a just-discarded
    // sign-up (without a TTL) and hand a parallel guesser an extra attempt.
    const attempt = Number(await coordGuard(() => coordRedis.eval(COUNT_ATTEMPT_SCRIPT, 1, key)));
    if (attempt < 0) throw new AppError('VERIFICATION_EXPIRED');
    if (attempt > SIGNUP_OTP_MAX_ATTEMPTS) {
      await coordGuard(() => coordRedis.del(key));
      throw new AppError('VERIFICATION_EXPIRED', { message: 'Too many incorrect codes. Please sign up again.' });
    }

    const expected = Buffer.from(pending.codeHash, 'hex');
    const given = Buffer.from(codeHash(email, code), 'hex');
    if (!timingSafeEqual(expected, given)) {
      const attemptsRemaining = SIGNUP_OTP_MAX_ATTEMPTS - attempt;
      if (attemptsRemaining <= 0) {
        await coordGuard(() => coordRedis.del(key));
        throw new AppError('VERIFICATION_EXPIRED', { message: 'Too many incorrect codes. Please sign up again.' });
      }
      throw new AppError('VERIFICATION_CODE_INVALID', {
        message: `That code is not correct. ${attemptsRemaining} attempt${attemptsRemaining === 1 ? '' : 's'} left.`,
        details: { attemptsRemaining }
      });
    }

    const claimed = await coordGuard(() => coordRedis.del(key));
    if (claimed !== 1) throw new AppError('VERIFICATION_EXPIRED');

    const user = await authService.createUser({ name: pending.name, email, passwordHash: pending.passwordHash });
    const sid = await sessionService.create(user.id, user.role, { ...meta, method: 'signup' });
    log.info({ event: 'AUTH_REGISTER', userId: user.id }, 'AUTH_REGISTER');
    return { user, sid };
  }
};
