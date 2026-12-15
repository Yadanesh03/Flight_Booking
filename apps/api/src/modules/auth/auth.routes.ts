import { Router } from 'express';
import { rateLimit } from '../../platform/middleware/rateLimit.js';
import { requireAuth } from '../../platform/middleware/requireAuth.js';
import { authController } from './auth.controller.js';

/** Route table for Section 10.2 (+ email verification, sessions, OAuth). Paths are absolute so the request log shows the full route pattern. */
export function authRouter(): Router {
  const router = Router();
  router.post('/api/auth/register', requireAuth('public'), rateLimit('auth_register'), authController.register);
  router.post('/api/auth/register/verify', requireAuth('public'), rateLimit('auth_verify'), authController.verifyRegistration);
  router.post('/api/auth/register/resend', requireAuth('public'), rateLimit('auth_verify'), authController.resendCode);
  router.post('/api/auth/login', requireAuth('public'), rateLimit('auth_login'), authController.login);
  router.post('/api/auth/logout', requireAuth('session'), authController.logout);
  router.get('/api/auth/me', requireAuth('session'), rateLimit('read'), authController.me);

  router.get('/api/auth/sessions', requireAuth('session'), rateLimit('read'), authController.listSessions);
  router.post('/api/auth/sessions/revoke-others', requireAuth('session'), rateLimit('account'), authController.revokeOtherSessions);
  router.delete('/api/auth/sessions/:sessionId', requireAuth('session'), rateLimit('account'), authController.revokeSession);

  router.get('/api/auth/oauth/providers', requireAuth('public'), rateLimit('read'), authController.oauthProviders);
  router.get('/api/auth/oauth/:provider/start', requireAuth('public'), rateLimit('auth_oauth'), authController.oauthStart);
  router.get('/api/auth/oauth/:provider/callback', requireAuth('public'), rateLimit('auth_oauth'), authController.oauthCallback);
  return router;
}
