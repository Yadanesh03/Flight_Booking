import type { Request, RequestHandler, Response } from 'express';
import {
  OAUTH_STATE_TTL_SECONDS,
  SESSION_COOKIE_NAME,
  loginSchema,
  oauthProviderSchema,
  registerSchema,
  resendSignupSchema,
  safeNextPathSchema,
  verifySignupSchema,
  type UserDto
} from '@flight/shared';
import { z } from 'zod';
import { config } from '../../platform/config.js';
import { clearAuthCookies, setAccessCookie, setSessionCookie } from '../../platform/cookies.js';
import { AppError } from '../../platform/errors.js';
import { readCookie } from '../../platform/middleware/session.js';
import { requireUser } from '../../platform/requestContext.js';
import { signAccessToken } from './accessToken.js';
import { authService } from './auth.service.js';
import { oauthService } from './oauth.service.js';
import { sessionService, type SessionMeta } from './session.service.js';
import { signupService } from './signup.service.js';

const OAUTH_STATE_COOKIE = 'oauth_state';
const OAUTH_COOKIE_PATH = '/api/auth/oauth';

function currentSid(req: Request): string | undefined {
  return readCookie(req.headers.cookie, SESSION_COOKIE_NAME);
}

function sessionMeta(req: Request): SessionMeta {
  return { userAgent: req.get('user-agent'), ip: req.ip };
}

/** Sets the session cookie (refresh credential) and a matching access token for the new session. */
function establishSession(res: Response, user: UserDto, sid: string): void {
  setSessionCookie(res, sid);
  setAccessCookie(res, signAccessToken({ userId: user.id, role: user.role, sessionId: sessionService.publicId(sid) }));
}

/**
 * POST /api/auth/register: creates the account and signs in (201), or, with email verification
 * enabled, emails a code (202) and the account is created by /register/verify.
 */
const register: RequestHandler = async (req, res) => {
  const input = registerSchema.parse(req.body);
  const result = await signupService.start(input, sessionMeta(req));
  if ('pending' in result) {
    res.status(202).json(result.pending);
    return;
  }
  establishSession(res, result.created.user, result.created.sid);
  res.status(201).json({ user: result.created.user });
};

/** POST /api/auth/register/verify: step 2, checks the code, creates the account and signs in (201). */
const verifyRegistration: RequestHandler = async (req, res) => {
  const input = verifySignupSchema.parse(req.body);
  const { user, sid } = await signupService.verify(input, sessionMeta(req));
  establishSession(res, user, sid);
  res.status(201).json({ user });
};

const resendCode: RequestHandler = async (req, res) => {
  const { email } = resendSignupSchema.parse(req.body);
  res.status(202).json(await signupService.resend(email));
};

const login: RequestHandler = async (req, res) => {
  const input = loginSchema.parse(req.body);
  const { user, sid } = await authService.login(input, currentSid(req), sessionMeta(req));
  establishSession(res, user, sid);
  res.status(200).json({ user });
};

const logout: RequestHandler = async (req, res) => {
  const { id } = requireUser(req);
  await authService.logout(currentSid(req), id);
  clearAuthCookies(res);
  res.status(204).end();
};

const me: RequestHandler = async (req, res) => {
  const { id } = requireUser(req);
  try {
    const user = await authService.me(id, currentSid(req));
    res.json({ user });
  } catch (error) {
    // The session pointed at a user that no longer exists; the service already deleted it.
    clearAuthCookies(res);
    throw error;
  }
};

/** GET /api/auth/sessions: where this account is signed in. */
const listSessions: RequestHandler = async (req, res) => {
  const { id } = requireUser(req);
  res.json({ sessions: await sessionService.list(id, req.sessionId) });
};

const sessionIdParam = z.object({ sessionId: z.string().regex(/^[0-9a-f]{32}$/, 'Invalid session id.') });

/** DELETE /api/auth/sessions/:sessionId: sign one device out. Revoking the current one logs out here too. */
const revokeSession: RequestHandler = async (req, res) => {
  const { id } = requireUser(req);
  const { sessionId } = sessionIdParam.parse(req.params);
  await sessionService.revoke(id, sessionId);
  if (sessionId === req.sessionId) clearAuthCookies(res);
  res.status(204).end();
};

/** POST /api/auth/sessions/revoke-others: sign out everywhere except this device. */
const revokeOtherSessions: RequestHandler = async (req, res) => {
  const { id } = requireUser(req);
  res.json({ revoked: await sessionService.revokeOthers(id, req.sessionId) });
};

const oauthProviders: RequestHandler = (_req, res) => {
  res.json({ providers: oauthService.enabledProviders() });
};

function oauthCookieOptions() {
  return { httpOnly: true, sameSite: 'lax' as const, secure: config.cookieSecure, path: OAUTH_COOKIE_PATH };
}

function redirectToLoginWithError(res: Response, error: unknown): void {
  const code = error instanceof AppError ? error.code : 'OAUTH_FAILED';
  const params = new URLSearchParams({ oauthError: code });
  if (error instanceof AppError && error.code === 'OAUTH_FAILED') params.set('message', error.message);
  res.redirect(302, `${config.publicBaseUrl}/login?${params.toString()}`);
}

/** GET /api/auth/oauth/:provider/start?next=/path: redirects the browser to the provider. */
const oauthStart: RequestHandler = async (req, res) => {
  try {
    const provider = oauthProviderSchema.parse(req.params['provider']);
    const next = safeNextPathSchema.parse(typeof req.query['next'] === 'string' ? req.query['next'] : '/');
    const { url, state } = await oauthService.start(provider, next);
    res.cookie(OAUTH_STATE_COOKIE, state, { ...oauthCookieOptions(), maxAge: OAUTH_STATE_TTL_SECONDS * 1000 });
    res.redirect(302, url);
  } catch (error) {
    if (error instanceof AppError || error instanceof z.ZodError) {
      redirectToLoginWithError(res, error instanceof AppError ? error : new AppError('OAUTH_PROVIDER_DISABLED'));
      return;
    }
    throw error;
  }
};

/** GET /api/auth/oauth/:provider/callback: the provider sends the browser back here. */
const oauthCallback: RequestHandler = async (req, res) => {
  res.clearCookie(OAUTH_STATE_COOKIE, oauthCookieOptions());
  const str = (value: unknown): string | undefined => (typeof value === 'string' && value.length <= 2048 ? value : undefined);
  try {
    const provider = oauthProviderSchema.parse(req.params['provider']);
    const result = await oauthService.callback(
      provider,
      { code: str(req.query['code']), state: str(req.query['state']), error: str(req.query['error']) },
      readCookie(req.headers.cookie, OAUTH_STATE_COOKIE),
      currentSid(req),
      sessionMeta(req)
    );
    establishSession(res, result.user, result.sid);
    res.redirect(302, `${config.publicBaseUrl}${result.next}`);
  } catch (error) {
    if (error instanceof AppError || error instanceof z.ZodError) {
      redirectToLoginWithError(res, error instanceof AppError ? error : new AppError('OAUTH_FAILED'));
      return;
    }
    throw error;
  }
};

export const authController = {
  register,
  verifyRegistration,
  resendCode,
  login,
  logout,
  me,
  listSessions,
  revokeSession,
  revokeOtherSessions,
  oauthProviders,
  oauthStart,
  oauthCallback
};
