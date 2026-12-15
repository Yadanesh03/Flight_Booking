import type { RequestHandler } from 'express';
import { ACCESS_TOKEN_COOKIE_NAME, DEGRADED_LOG_THROTTLE_MS, SESSION_COOKIE_NAME, type Role } from '@flight/shared';
import { clearAccessCookie, setAccessCookie } from '../cookies.js';
import { logThrottled, logger } from '../logger.js';

export interface ResolvedSession {
  userId: number;
  role: Role;
  /** Public session id (safe to show; it is not the cookie value). */
  sessionId: string;
}

/**
 * Implemented by the auth module and injected by app.ts (platform never imports modules).
 *  - `verifyAccessToken`: stateless JWT check (signature, issuer, audience, expiry). No I/O.
 *  - `resolveSession`: looks a session id up in the session store. Returns null for
 *    unknown/expired sessions and throws when the store is unavailable.
 *  - `issueAccessToken`: mints a fresh access token for a resolved session.
 */
export interface SessionAuth {
  verifyAccessToken(token: string): ResolvedSession | null;
  resolveSession(sid: string): Promise<ResolvedSession | null>;
  issueAccessToken(session: ResolvedSession): string;
}

/** 32 random bytes, base64url => exactly 43 characters. Anything else cannot be a real session id. */
const SID_FORMAT = /^[A-Za-z0-9_-]{43}$/;

export function readCookie(header: string | undefined, name: string): string | undefined {
  if (header === undefined) return undefined;
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() !== name) continue;
    const raw = part.slice(separator + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/**
 * Step 5 of the pipeline (Section 10.1): resolve the caller to `req.user`.
 *
 * 1. A valid JWT access token (`at` cookie) is trusted as-is: no session-store round trip.
 * 2. Otherwise the `sid` cookie is resolved against the session store (sliding TTL etc.) and, when
 *    valid, a fresh access token is set on the response, so the next few minutes of requests take
 *    path 1. The session is the refresh credential; the JWT is a short-lived, signed cache of it.
 *
 * Trade-off: a revoked session keeps working on its device until that device's access token
 * expires (at most ACCESS_TOKEN_TTL_SECONDS). Logging out on the device itself clears both cookies.
 *
 * If the session store (redis-coord) fails, `req.sessionUnavailable` is set instead of throwing:
 * `public`/`optional` routes continue without a user; `session`/`admin` routes answer 503
 * SERVICE_DEGRADED (Section 10.3) in `requireAuth`. Callers with a valid access token are unaffected.
 */
export function sessionMiddleware(auth: SessionAuth): RequestHandler {
  return async (req, res, next) => {
    const accessToken = readCookie(req.headers.cookie, ACCESS_TOKEN_COOKIE_NAME);
    if (accessToken !== undefined) {
      const claims = auth.verifyAccessToken(accessToken);
      if (claims !== null) {
        req.user = { id: claims.userId, role: claims.role };
        req.sessionId = claims.sessionId;
        req.log = req.log.child({ userId: claims.userId });
        next();
        return;
      }
    }

    const sid = readCookie(req.headers.cookie, SESSION_COOKIE_NAME);
    if (sid === undefined || !SID_FORMAT.test(sid)) {
      if (accessToken !== undefined) clearAccessCookie(res);
      next();
      return;
    }
    try {
      const session = await auth.resolveSession(sid);
      if (session !== null) {
        req.user = { id: session.userId, role: session.role };
        req.sessionId = session.sessionId;
        req.log = req.log.child({ userId: session.userId });
        setAccessCookie(res, auth.issueAccessToken(session));
      } else if (accessToken !== undefined) {
        clearAccessCookie(res);
      }
    } catch (error) {
      req.sessionUnavailable = true;
      logThrottled(logger, 'SESSION_STORE_UNAVAILABLE', DEGRADED_LOG_THROTTLE_MS, {
        module: 'platform',
        err: error instanceof Error ? error.message : String(error)
      });
    }
    next();
  };
}
