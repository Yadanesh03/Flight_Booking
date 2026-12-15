import { createHmac, timingSafeEqual } from 'node:crypto';
import { ACCESS_TOKEN_TTL_SECONDS, JWT_AUDIENCE, JWT_ISSUER, type Role } from '@flight/shared';
import { config } from '../../platform/config.js';

/**
 * Minimal HS256 JWT (RFC 7519) for access tokens. Deliberately tiny and strict rather than a general
 * JOSE library: exactly one algorithm is accepted, and the header must match byte-for-byte, so
 * `alg: none` / algorithm-confusion tokens are rejected before any parsing.
 *
 * Claims: `sub` (user id), `role`, `sid` (public session id), `iss`, `aud`, `iat`, `exp`.
 */

const b64url = (input: string | Buffer): string => Buffer.from(input).toString('base64url');

const HEADER = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
/** Tolerated clock skew for `iat` in the future. */
const MAX_FUTURE_IAT_SECONDS = 60;

export interface AccessTokenClaims {
  userId: number;
  role: Role;
  sessionId: string;
}

function signature(signingInput: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(signingInput).digest();
}

export function signAccessToken(claims: AccessTokenClaims, nowMs = Date.now(), secret = config.jwtSecret): string {
  const iat = Math.floor(nowMs / 1000);
  const payload = b64url(
    JSON.stringify({
      sub: String(claims.userId),
      role: claims.role,
      sid: claims.sessionId,
      iss: JWT_ISSUER,
      aud: JWT_AUDIENCE,
      iat,
      exp: iat + ACCESS_TOKEN_TTL_SECONDS
    })
  );
  const signingInput = `${HEADER}.${payload}`;
  return `${signingInput}.${signature(signingInput, secret).toString('base64url')}`;
}

/** Returns the claims of a valid, unexpired token, else null. Never throws. */
export function verifyAccessToken(token: string, nowMs = Date.now(), secret = config.jwtSecret): AccessTokenClaims | null {
  if (token.length > 2048) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, sig] = parts as [string, string, string];
  if (header !== HEADER) return null;

  const expected = signature(`${header}.${payload}`, secret);
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

  let body: unknown;
  try {
    body = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof body !== 'object' || body === null) return null;
  const c = body as Record<string, unknown>;
  const now = Math.floor(nowMs / 1000);
  if (c['iss'] !== JWT_ISSUER || c['aud'] !== JWT_AUDIENCE) return null;
  if (typeof c['exp'] !== 'number' || c['exp'] <= now) return null;
  if (typeof c['iat'] !== 'number' || c['iat'] > now + MAX_FUTURE_IAT_SECONDS) return null;
  if (c['role'] !== 'USER' && c['role'] !== 'ADMIN') return null;
  if (typeof c['sid'] !== 'string' || !/^[0-9a-f]{32}$/.test(c['sid'])) return null;
  if (typeof c['sub'] !== 'string' || !/^[1-9]\d{0,15}$/.test(c['sub'])) return null;
  return { userId: Number(c['sub']), role: c['role'], sessionId: c['sid'] };
}
