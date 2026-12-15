import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { HOLD_TTL_SECONDS, PENDING_BOOKING_STALE_SECONDS } from '@flight/shared';

/** Parses 'true'/'false' (case-insensitive, trimmed). Anything else is a config error. */
const boolFromEnv = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.enum(['true', 'false']))
  .transform((value) => value === 'true');

/** An env var that may be present-but-empty (e.g. `SERVE_STATIC_DIR=`): empty means unset. */
const optionalString = z
  .string()
  .optional()
  .transform((value) => (value === undefined || value.trim() === '' ? undefined : value.trim()));

const optionalPositiveInt = z
  .string()
  .optional()
  .transform((value, ctx) => {
    if (value === undefined || value.trim() === '') return undefined;
    const parsed = Number(value.trim());
    if (!Number.isInteger(parsed) || parsed <= 0) {
      ctx.addIssue({ code: 'custom', message: 'must be a positive integer' });
      return z.NEVER;
    }
    return parsed;
  });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(0).max(65_535).default(8080),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.string().url().startsWith('mysql://'),
  REDIS_CACHE_URL: z.string().url().default('redis://localhost:6379'),
  REDIS_COORD_URL: z.string().url().default('redis://localhost:6380'),
  ALLOWED_ORIGIN: z.string().url().default('http://localhost:5173'),
  COOKIE_SECURE: boolFromEnv.default(false),
  TRUST_PROXY: boolFromEnv.default(false),
  SERVE_STATIC_DIR: optionalString,
  HOLD_TTL_SECONDS: optionalPositiveInt,
  PENDING_BOOKING_STALE_SECONDS: optionalPositiveInt,
  SEED_ADMIN_EMAIL: optionalString,
  SEED_ADMIN_PASSWORD: optionalString,
  /** true: sign-up emails a 6-digit code and the account exists only once it is verified. Default off. */
  SIGNUP_EMAIL_VERIFICATION: boolFromEnv.default(false),
  /** HS256 key for access-token JWTs. Required in production; dev/test generate a random one per process. */
  JWT_SECRET: optionalString.refine((value) => value === undefined || value.length >= 32, {
    message: 'must be at least 32 characters'
  }),
  /** e.g. smtp://user:pass@smtp.example.com:587 or smtps://...:465. Unset => codes are written to the log. */
  SMTP_URL: optionalString,
  EMAIL_FROM: optionalString,
  /** Public origin the browser reaches the app on; OAuth redirect URIs are built from it. Defaults to ALLOWED_ORIGIN. */
  PUBLIC_BASE_URL: optionalString,
  GOOGLE_CLIENT_ID: optionalString,
  GOOGLE_CLIENT_SECRET: optionalString,
  GITHUB_CLIENT_ID: optionalString,
  GITHUB_CLIENT_SECRET: optionalString
});

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  isTest: boolean;
  isProduction: boolean;
  port: number;
  logLevel: z.infer<typeof envSchema>['LOG_LEVEL'];
  databaseUrl: string;
  redisCacheUrl: string;
  redisCoordUrl: string;
  /** Origin (scheme://host[:port], no path) that mutating requests must come from. */
  allowedOrigin: string;
  cookieSecure: boolean;
  trustProxy: boolean;
  serveStaticDir: string | undefined;
  /** Effective hold TTL. The env override is honoured only when NODE_ENV=test. */
  holdTtlSeconds: number;
  /** Effective stale-PENDING threshold. The env override is honoured only when NODE_ENV=test. */
  pendingBookingStaleSeconds: number;
  seedAdminEmail: string | undefined;
  seedAdminPassword: string | undefined;
  /** Sign-up requires an emailed one-time code (SIGNUP_EMAIL_VERIFICATION). */
  signupEmailVerification: boolean;
  jwtSecret: string;
  /** True when JWT_SECRET was not set and a random per-process key is in use (dev/test only). */
  jwtSecretEphemeral: boolean;
  smtpUrl: string | undefined;
  emailFrom: string;
  /** Origin the browser uses (no trailing slash). */
  publicBaseUrl: string;
  oauth: {
    google: { clientId: string; clientSecret: string } | undefined;
    github: { clientId: string; clientSecret: string } | undefined;
  };
}

function oauthClient(id: string | undefined, secret: string | undefined): { clientId: string; clientSecret: string } | undefined {
  return id !== undefined && secret !== undefined ? { clientId: id, clientSecret: secret } : undefined;
}

/**
 * Validates the environment. Throws a readable error listing every problem; `config` (below) turns
 * that into a process exit at startup so a bad config never boots.
 */
export function loadConfig(env: NodeJS.ProcessEnv): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`);
    throw new Error(`Invalid environment configuration:\n${problems.join('\n')}`);
  }
  const e = parsed.data;
  const isTest = e.NODE_ENV === 'test';
  if (e.NODE_ENV === 'production' && e.JWT_SECRET === undefined) {
    throw new Error('Invalid environment configuration:\n  - JWT_SECRET: required in production (at least 32 characters)');
  }
  // DECISION: allowedOrigin is normalised to `URL.origin` so a trailing slash or path in the env value
  // cannot make the Origin comparison in the CSRF check silently never match.
  const allowedOrigin = new URL(e.ALLOWED_ORIGIN).origin;
  return {
    nodeEnv: e.NODE_ENV,
    isTest,
    isProduction: e.NODE_ENV === 'production',
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    databaseUrl: e.DATABASE_URL,
    redisCacheUrl: e.REDIS_CACHE_URL,
    redisCoordUrl: e.REDIS_COORD_URL,
    allowedOrigin,
    cookieSecure: e.COOKIE_SECURE,
    trustProxy: e.TRUST_PROXY,
    serveStaticDir: e.SERVE_STATIC_DIR,
    holdTtlSeconds: isTest ? (e.HOLD_TTL_SECONDS ?? HOLD_TTL_SECONDS) : HOLD_TTL_SECONDS,
    pendingBookingStaleSeconds: isTest
      ? (e.PENDING_BOOKING_STALE_SECONDS ?? PENDING_BOOKING_STALE_SECONDS)
      : PENDING_BOOKING_STALE_SECONDS,
    seedAdminEmail: e.SEED_ADMIN_EMAIL,
    seedAdminPassword: e.SEED_ADMIN_PASSWORD,
    signupEmailVerification: e.SIGNUP_EMAIL_VERIFICATION,
    // DECISION: without JWT_SECRET (dev/test) a random key is generated per process. A restart then
    // invalidates every access token, which is harmless: the `sid` session silently mints a new one.
    jwtSecret: e.JWT_SECRET ?? randomBytes(32).toString('base64url'),
    jwtSecretEphemeral: e.JWT_SECRET === undefined,
    smtpUrl: e.SMTP_URL,
    emailFrom: e.EMAIL_FROM ?? 'AeroNest <no-reply@aeronest.local>',
    publicBaseUrl: new URL(e.PUBLIC_BASE_URL ?? e.ALLOWED_ORIGIN).origin,
    oauth: {
      google: oauthClient(e.GOOGLE_CLIENT_ID, e.GOOGLE_CLIENT_SECRET),
      github: oauthClient(e.GITHUB_CLIENT_ID, e.GITHUB_CLIENT_SECRET)
    }
  };
}

/** Dev convenience: load the repo-root `.env` if present. Real environment variables always win. */
function loadDotEnv(): void {
  for (const candidate of [resolve(process.cwd(), '.env'), resolve(process.cwd(), '../../.env')]) {
    if (existsSync(candidate)) {
      process.loadEnvFile(candidate);
      return;
    }
  }
}

function loadOrExit(): AppConfig {
  if (process.env['NODE_ENV'] !== 'test') loadDotEnv();
  try {
    return loadConfig(process.env);
  } catch (error) {
    // Logger is not available yet (it depends on config), so write directly.
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

export const config: AppConfig = loadOrExit();
