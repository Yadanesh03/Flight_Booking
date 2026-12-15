import type { CookieOptions, Response } from 'express';
import { ACCESS_TOKEN_COOKIE_NAME, ACCESS_TOKEN_TTL_SECONDS, SESSION_ABSOLUTE_MAX_SECONDS, SESSION_COOKIE_NAME } from '@flight/shared';
import { config } from './config.js';

/**
 * Both auth cookies are `HttpOnly; SameSite=Lax; Path=/` (+ `Secure` when COOKIE_SECURE=true), so
 * page scripts can never read them and cross-site POSTs never carry them (with the Origin check this
 * is the CSRF defence, Section 10.1).
 */
function baseOptions(): CookieOptions {
  return { httpOnly: true, sameSite: 'lax', path: '/', secure: config.cookieSecure };
}

/** The session id: the long-lived refresh credential (Section 11.4). */
export function setSessionCookie(res: Response, sid: string): void {
  res.cookie(SESSION_COOKIE_NAME, sid, { ...baseOptions(), maxAge: SESSION_ABSOLUTE_MAX_SECONDS * 1000 });
}

/** The short-lived JWT access token. */
export function setAccessCookie(res: Response, token: string): void {
  res.cookie(ACCESS_TOKEN_COOKIE_NAME, token, { ...baseOptions(), maxAge: ACCESS_TOKEN_TTL_SECONDS * 1000 });
}

export function clearAccessCookie(res: Response): void {
  res.clearCookie(ACCESS_TOKEN_COOKIE_NAME, baseOptions());
}

export function clearAuthCookies(res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, baseOptions());
  clearAccessCookie(res);
}
