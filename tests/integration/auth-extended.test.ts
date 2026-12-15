import { createHash } from 'node:crypto';
import type { Express } from 'express';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCESS_TOKEN_TTL_SECONDS, SIGNUP_OTP_MAX_ATTEMPTS, SIGNUP_OTP_RESEND_COOLDOWN_SECONDS } from '@flight/shared';
import { signAccessToken } from '../../apps/api/src/modules/auth/accessToken.js';
import { config } from '../../apps/api/src/platform/config.js';
import { lastOutboxEmail } from '../../apps/api/src/platform/mailer.js';
import { coordRedis } from '../../apps/api/src/platform/redis.js';
import { scalar } from './helpers/fixtures.js';
import { ORIGIN, client, resetState, startTestApp, stopTestApp, withRedisDown } from './helpers/testApp.js';

let app: Express;

beforeAll(async () => {
  app = await startTestApp();
});
afterAll(stopTestApp);
beforeEach(resetState);

const valid = { name: 'Asha Rao', email: 'asha@example.com', password: 'correct horse battery' };
const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');
const pendingKey = (email: string): string => `auth:signup:${sha256(email)}`;

function cookieFrom(setCookie: unknown, name: string): string | undefined {
  const all = Array.isArray(setCookie) ? (setCookie as string[]) : [];
  return all.find((c) => c.startsWith(`${name}=`));
}
function cookieValue(setCookie: unknown, name: string): string {
  const cookie = cookieFrom(setCookie, name);
  const value = cookie?.split(';')[0]?.slice(name.length + 1);
  if (value === undefined || value === '') throw new Error(`no ${name} cookie in ${JSON.stringify(setCookie)}`);
  return value;
}

const wrongCode = (code: string): string => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

describe('sign-up without email verification (the default)', () => {
  it('creates the account at once and signs in (sid + JWT cookies)', async () => {
    const c = client(app);
    const res = await c.post('/api/auth/register').send(valid);
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ email: 'asha@example.com', role: 'USER' });
    expect(cookieFrom(res.headers['set-cookie'], 'sid')).toBeDefined();
    expect(cookieFrom(res.headers['set-cookie'], 'at')).toBeDefined();
    expect(lastOutboxEmail(valid.email)).toBeUndefined();
    expect((await c.get('/api/auth/me')).body.user.email).toBe('asha@example.com');
    const dup = await client(app).post('/api/auth/register').send(valid);
    expect(dup.status).toBe(409);
  });
});

describe('sign-up with email verification (OTP, SIGNUP_EMAIL_VERIFICATION=true)', () => {
  beforeAll(() => {
    config.signupEmailVerification = true;
  });
  afterAll(() => {
    config.signupEmailVerification = false;
  });

  it('emails a 6-digit code and creates NO account until the code is verified', async () => {
    const res = await client(app).post('/api/auth/register').send(valid);
    expect(res.status).toBe(202);
    expect(res.body.email).toBe('asha@example.com');
    expect(res.body.devCode).toMatch(/^\d{6}$/);
    expect(Date.parse(res.body.expiresAt)).toBeGreaterThan(Date.now());
    expect(Date.parse(res.body.resendAvailableAt)).toBeGreaterThan(Date.now());
    expect(cookieFrom(res.headers['set-cookie'], 'sid')).toBeUndefined();

    const email = lastOutboxEmail('asha@example.com');
    expect(email?.text).toContain(res.body.devCode);
    expect(email?.subject).toContain(res.body.devCode);

    expect(await scalar(sql`SELECT COUNT(*) FROM users`)).toBe(0);
    // The pending sign-up never stores the code or the password in clear.
    const stored = await coordRedis.hgetall(pendingKey('asha@example.com'));
    expect(JSON.stringify(stored)).not.toContain(res.body.devCode);
    expect(JSON.stringify(stored)).not.toContain(valid.password);
    expect(stored['passwordHash']).toMatch(/^\$2[aby]\$12\$/);
  });

  it('verifying the code creates the account, signs in (sid + JWT cookies) and is single-use', async () => {
    const c = client(app);
    const started = await c.post('/api/auth/register').send(valid);
    const verified = await c.post('/api/auth/register/verify').send({ email: valid.email, code: started.body.devCode });
    expect(verified.status).toBe(201);
    expect(verified.body.user).toMatchObject({ email: 'asha@example.com', name: 'Asha Rao', role: 'USER' });
    expect(cookieFrom(verified.headers['set-cookie'], 'sid')).toContain('HttpOnly');
    const at = cookieFrom(verified.headers['set-cookie'], 'at');
    expect(at).toContain('HttpOnly');
    expect(at).toContain('SameSite=Lax');
    expect(at).toContain(`Max-Age=${ACCESS_TOKEN_TTL_SECONDS}`);

    const me = await c.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.user).toMatchObject({ email: 'asha@example.com', hasPassword: true, linkedProviders: [] });
    expect(await coordRedis.exists(pendingKey(valid.email))).toBe(0);

    const replay = await client(app).post('/api/auth/register/verify').send({ email: valid.email, code: started.body.devCode });
    expect(replay.status).toBe(410);
    expect(replay.body.error.code).toBe('VERIFICATION_EXPIRED');
  });

  it(`counts wrong codes and discards the sign-up after ${SIGNUP_OTP_MAX_ATTEMPTS} of them`, async () => {
    const started = await client(app).post('/api/auth/register').send(valid);
    const bad = wrongCode(started.body.devCode as string);
    for (let i = 1; i < SIGNUP_OTP_MAX_ATTEMPTS; i += 1) {
      const res = await client(app).post('/api/auth/register/verify').send({ email: valid.email, code: bad });
      expect(res.status, `attempt ${i}`).toBe(400);
      expect(res.body.error.code).toBe('VERIFICATION_CODE_INVALID');
      expect(res.body.error.details.attemptsRemaining).toBe(SIGNUP_OTP_MAX_ATTEMPTS - i);
    }
    const last = await client(app).post('/api/auth/register/verify').send({ email: valid.email, code: bad });
    expect(last.status).toBe(410);
    // Even the right code is useless now.
    const right = await client(app).post('/api/auth/register/verify').send({ email: valid.email, code: started.body.devCode });
    expect(right.status).toBe(410);
    expect(await scalar(sql`SELECT COUNT(*) FROM users`)).toBe(0);
  });

  it('parallel guesses cannot exceed the attempt limit', async () => {
    const started = await client(app).post('/api/auth/register').send(valid);
    const bad = wrongCode(started.body.devCode as string);
    const results = await Promise.all(
      Array.from({ length: 12 }, () => client(app).post('/api/auth/register/verify').send({ email: valid.email, code: bad }))
    );
    expect(results.filter((r) => r.status === 400)).toHaveLength(SIGNUP_OTP_MAX_ATTEMPTS - 1);
    expect(results.filter((r) => r.status === 410)).toHaveLength(12 - (SIGNUP_OTP_MAX_ATTEMPTS - 1));
  });

  it('enforces the resend cooldown, then issues a new code that replaces the old one', async () => {
    const started = await client(app).post('/api/auth/register').send(valid);
    const tooSoon = await client(app).post('/api/auth/register/resend').send({ email: valid.email });
    expect(tooSoon.status).toBe(429);
    expect(tooSoon.body.error.code).toBe('VERIFICATION_RESEND_TOO_SOON');
    expect(Number(tooSoon.headers['retry-after'])).toBeGreaterThan(0);
    expect(Number(tooSoon.headers['retry-after'])).toBeLessThanOrEqual(SIGNUP_OTP_RESEND_COOLDOWN_SECONDS);

    await coordRedis.hset(pendingKey(valid.email), 'lastSentAt', Date.now() - SIGNUP_OTP_RESEND_COOLDOWN_SECONDS * 1000 - 1000);
    let resent = await client(app).post('/api/auth/register/resend').send({ email: valid.email });
    // A fresh random code can (1 in 10^6) equal the old one; resend again if so.
    if (resent.body.devCode === started.body.devCode) {
      await coordRedis.hset(pendingKey(valid.email), 'lastSentAt', 0);
      resent = await client(app).post('/api/auth/register/resend').send({ email: valid.email });
    }
    expect(resent.status).toBe(202);
    expect(lastOutboxEmail(valid.email)?.text).toContain(resent.body.devCode);

    const old = await client(app).post('/api/auth/register/verify').send({ email: valid.email, code: started.body.devCode });
    expect(old.status).toBe(400);
    const ok = await client(app).post('/api/auth/register/verify').send({ email: valid.email, code: resent.body.devCode });
    expect(ok.status).toBe(201);
  });

  it('rejects a taken email up front, and unknown/expired sign-ups with 410', async () => {
    const c = client(app);
    const started = await c.post('/api/auth/register').send(valid);
    await c.post('/api/auth/register/verify').send({ email: valid.email, code: started.body.devCode });
    const again = await client(app).post('/api/auth/register').send({ ...valid, email: 'ASHA@example.com' });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('EMAIL_TAKEN');

    const unknown = await client(app).post('/api/auth/register/verify').send({ email: 'ghost@example.com', code: '123456' });
    expect(unknown.status).toBe(410);
    const resendUnknown = await client(app).post('/api/auth/register/resend').send({ email: 'ghost@example.com' });
    expect(resendUnknown.status).toBe(410);
  });

  it('validates the code format', async () => {
    for (const code of ['12345', '1234567', 'abcdef', '']) {
      const res = await client(app).post('/api/auth/register/verify').send({ email: valid.email, code });
      expect(res.status, code).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });
});

async function signedIn(): Promise<{ c: ReturnType<typeof client>; sid: string; at: string; userId: number }> {
  const c = client(app);
  const created = await c.post('/api/auth/register').send(valid);
  return {
    c,
    sid: cookieValue(created.headers['set-cookie'], 'sid'),
    at: cookieValue(created.headers['set-cookie'], 'at'),
    userId: created.body.user.id as number
  };
}

function bareGet(path: string, cookie: string) {
  return client(app, ORIGIN).get(path).set('Cookie', cookie);
}

describe('JWT access tokens', () => {
  it('a valid access token alone authenticates, without touching the session store', async () => {
    const { at } = await signedIn();
    const res = await withRedisDown('coord', () => bareGet('/api/auth/me', `at=${at}`));
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(valid.email);
  });

  it('with only the session cookie, the session store is consulted and a new access token is issued', async () => {
    const { sid } = await signedIn();
    const res = await bareGet('/api/auth/me', `sid=${sid}`);
    expect(res.status).toBe(200);
    expect(cookieFrom(res.headers['set-cookie'], 'at')).toContain(`Max-Age=${ACCESS_TOKEN_TTL_SECONDS}`);
    // ...and that path still needs redis-coord.
    const down = await withRedisDown('coord', () => bareGet('/api/auth/me', `sid=${sid}`));
    expect(down.status).toBe(503);
  });

  it('rejects tampered, unsigned, foreign-key and expired tokens', async () => {
    const { at, userId } = await signedIn();
    const [header, payload] = at.split('.') as [string, string, string];
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Record<string, unknown>;
    const forged = Buffer.from(JSON.stringify({ ...claims, role: 'ADMIN' })).toString('base64url');
    const none = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const sessionId = claims['sid'] as string;

    const bad = [
      `${header}.${forged}.${at.split('.')[2]}`, // payload changed, old signature
      `${none}.${payload}.`, // alg=none
      signAccessToken({ userId, role: 'USER', sessionId }, Date.now(), 'some-other-secret-0123456789abcdef0123'),
      signAccessToken({ userId, role: 'USER', sessionId }, Date.now() - (ACCESS_TOKEN_TTL_SECONDS + 5) * 1000), // expired
      'garbage'
    ];
    for (const token of bad) {
      const res = await bareGet('/api/auth/me', `at=${token}`);
      expect(res.status, token).toBe(401);
      // An invalid access token cookie is cleared.
      expect(cookieFrom(res.headers['set-cookie'], 'at')).toMatch(/^at=;/);
    }
  });

  it('logout clears both cookies', async () => {
    const { c } = await signedIn();
    const out = await c.post('/api/auth/logout');
    expect(out.status).toBe(204);
    expect(cookieFrom(out.headers['set-cookie'], 'sid')).toMatch(/^sid=;/);
    expect(cookieFrom(out.headers['set-cookie'], 'at')).toMatch(/^at=;/);
    expect((await c.get('/api/auth/me')).status).toBe(401);
  });
});

describe('session management', () => {
  async function loginAgain(userAgent: string): Promise<{ c: ReturnType<typeof client>; sid: string }> {
    const c = client(app);
    const res = await c.post('/api/auth/login').set('User-Agent', userAgent).send({ email: valid.email, password: valid.password });
    expect(res.status).toBe(200);
    return { c, sid: cookieValue(res.headers['set-cookie'], 'sid') };
  }

  it('lists the account sessions with device info, marking the current one', async () => {
    const first = await signedIn();
    await loginAgain('Mozilla/5.0 (Macintosh) Firefox/130.0');
    const res = await first.c.get('/api/auth/sessions');
    expect(res.status).toBe(200);
    expect(res.body.sessions).toHaveLength(2);
    const current = (res.body.sessions as Array<{ current: boolean; method: string; userAgent: string | null }>).filter((s) => s.current);
    expect(current).toHaveLength(1);
    expect(current[0]?.method).toBe('signup');
    expect(res.body.sessions.some((s: { userAgent: string | null; method: string }) => s.userAgent?.includes('Firefox') && s.method === 'password')).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain(first.sid);
  });

  it('revokes another session by id; that device is signed out once its access token lapses', async () => {
    const first = await signedIn();
    const second = await loginAgain('Device B');
    const list = await first.c.get('/api/auth/sessions');
    const other = (list.body.sessions as Array<{ id: string; current: boolean }>).find((s) => !s.current)!;

    const res = await first.c.delete(`/api/auth/sessions/${other.id}`);
    expect(res.status).toBe(204);
    expect((await bareGet('/api/auth/me', `sid=${second.sid}`)).status).toBe(401);
    expect((await first.c.get('/api/auth/sessions')).body.sessions).toHaveLength(1);
    expect((await first.c.delete(`/api/auth/sessions/${other.id}`)).status).toBe(404);
  });

  it('cannot revoke someone else’s session', async () => {
    const { c } = await signedIn();
    const mallory = client(app);
    await mallory.post('/api/auth/register').send({ ...valid, email: 'mallory@example.com' });
    const victimSession = ((await c.get('/api/auth/sessions')).body.sessions as Array<{ id: string }>)[0];
    const res = await mallory.delete(`/api/auth/sessions/${victimSession.id}`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('SESSION_NOT_FOUND');
    expect((await c.get('/api/auth/sessions')).body.sessions).toHaveLength(1);
  });

  it('"sign out everywhere else" keeps only the current session', async () => {
    const first = await signedIn();
    const b = await loginAgain('B');
    const cDevice = await loginAgain('C');
    const res = await first.c.post('/api/auth/sessions/revoke-others');
    expect(res.status).toBe(200);
    expect(res.body.revoked).toBe(2);
    expect((await bareGet('/api/auth/me', `sid=${b.sid}`)).status).toBe(401);
    expect((await bareGet('/api/auth/me', `sid=${cDevice.sid}`)).status).toBe(401);
    expect((await bareGet('/api/auth/me', `sid=${first.sid}`)).status).toBe(200);
  });

  it('validates the session id', async () => {
    const { c } = await signedIn();
    expect((await c.delete('/api/auth/sessions/not-an-id')).status).toBe(400);
  });
});

describe('OAuth 2.0 (Google, authorization code + PKCE)', () => {
  const profile = { sub: 'google-user-42', email: 'asha@example.com', email_verified: true, name: 'Asha From Google' };
  let tokenRequests: URLSearchParams[] = [];

  function mockGoogle(info: Record<string, unknown> = profile): void {
    tokenRequests = [];
    vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://oauth2.googleapis.com/token') {
        tokenRequests.push(init?.body instanceof URLSearchParams ? init.body : new URLSearchParams());
        return new Response(JSON.stringify({ access_token: 'google-access-token', token_type: 'Bearer' }), { status: 200 });
      }
      if (url === 'https://openidconnect.googleapis.com/v1/userinfo') {
        return new Response(JSON.stringify(info), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    });
  }
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function startFlow(c: ReturnType<typeof client>, next = '/bookings'): Promise<{ state: string; url: URL; stateCookie: string }> {
    const res = await c.get(`/api/auth/oauth/google/start?next=${encodeURIComponent(next)}`);
    expect(res.status).toBe(302);
    const url = new URL(res.headers['location']);
    return { state: url.searchParams.get('state')!, url, stateCookie: cookieFrom(res.headers['set-cookie'], 'oauth_state')! };
  }

  it('lists only configured providers', async () => {
    const res = await client(app).get('/api/auth/oauth/providers');
    expect(res.body.providers).toEqual(['google']);
  });

  it('redirects to Google with state, PKCE S256 and the callback URL, binding state to the browser', async () => {
    const { url, stateCookie } = await startFlow(client(app));
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(url.searchParams.get('client_id')).toBe('test-google-client');
    expect(url.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/auth/oauth/google/callback`);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(url.searchParams.get('scope')).toContain('email');
    expect(stateCookie).toContain('HttpOnly');
    expect(stateCookie).toContain('Path=/api/auth/oauth');
  });

  it('callback creates a password-less account, links the identity, signs in and returns to `next`', async () => {
    mockGoogle();
    const c = client(app);
    const { state, url } = await startFlow(c);
    const res = await c.get(`/api/auth/oauth/google/callback?code=auth-code-1&state=${state}`);
    expect(res.status).toBe(302);
    expect(res.headers['location']).toBe(`${ORIGIN}/bookings`);
    expect(cookieFrom(res.headers['set-cookie'], 'sid')).toBeDefined();
    expect(cookieFrom(res.headers['set-cookie'], 'at')).toBeDefined();

    // PKCE: the verifier sent to the token endpoint hashes to the challenge sent to the browser.
    const verifier = tokenRequests[0].get('code_verifier')!;
    expect(createHash('sha256').update(verifier).digest('base64url')).toBe(url.searchParams.get('code_challenge'));
    expect(tokenRequests[0].get('code')).toBe('auth-code-1');

    const me = await c.get('/api/auth/me');
    expect(me.body.user).toMatchObject({ email: 'asha@example.com', name: 'Asha From Google', hasPassword: false, linkedProviders: ['google'] });
    // No password => password login is impossible for this account.
    const pw = await client(app).post('/api/auth/login').send({ email: 'asha@example.com', password: 'anything-at-all' });
    expect(pw.status).toBe(401);

    // Signing in again with the same identity reuses the account.
    const again = client(app);
    const flow2 = await startFlow(again);
    await again.get(`/api/auth/oauth/google/callback?code=auth-code-2&state=${flow2.state}`);
    expect(await scalar(sql`SELECT COUNT(*) FROM users`)).toBe(1);
    expect(await scalar(sql`SELECT COUNT(*) FROM oauth_accounts`)).toBe(1);
  });

  it('links to an existing account with the same verified email', async () => {
    const { userId } = await signedIn();
    mockGoogle();
    const c = client(app);
    const { state } = await startFlow(c, '/');
    await c.get(`/api/auth/oauth/google/callback?code=x&state=${state}`);
    const me = await c.get('/api/auth/me');
    expect(me.body.user.id).toBe(userId);
    expect(me.body.user).toMatchObject({ hasPassword: true, linkedProviders: ['google'] });
  });

  it('refuses a callback whose state does not match the browser, or is replayed', async () => {
    mockGoogle();
    const victim = client(app);
    const attacker = client(app);
    const { state } = await startFlow(attacker);
    // Attacker's callback URL opened in the victim's browser: no matching state cookie.
    const planted = await victim.get(`/api/auth/oauth/google/callback?code=x&state=${state}`);
    expect(planted.status).toBe(302);
    expect(planted.headers['location']).toContain('/login?oauthError=OAUTH_FAILED');
    expect(cookieFrom(planted.headers['set-cookie'], 'sid')).toBeUndefined();

    const c = client(app);
    const flow = await startFlow(c);
    const first = await c.get(`/api/auth/oauth/google/callback?code=x&state=${flow.state}`);
    expect(first.headers['location']).toBe(`${ORIGIN}/bookings`);
    // Replay with the same state (cookie re-sent by hand): the state was single-use.
    const replay = await client(app).get(`/api/auth/oauth/google/callback?code=x&state=${flow.state}`).set('Cookie', `oauth_state=${flow.state}`);
    expect(replay.headers['location']).toContain('oauthError=OAUTH_FAILED');
  });

  it('refuses identities without a verified email, and provider errors', async () => {
    mockGoogle({ ...profile, email_verified: false });
    const c = client(app);
    const { state } = await startFlow(c);
    const res = await c.get(`/api/auth/oauth/google/callback?code=x&state=${state}`);
    expect(res.headers['location']).toContain('oauthError=OAUTH_FAILED');
    expect(await scalar(sql`SELECT COUNT(*) FROM users`)).toBe(0);

    const denied = client(app);
    const flow = await startFlow(denied);
    const cancelled = await denied.get(`/api/auth/oauth/google/callback?error=access_denied&state=${flow.state}`);
    expect(cancelled.headers['location']).toContain('oauthError=OAUTH_FAILED');
  });

  it('only allows same-origin `next` paths', async () => {
    for (const next of ['https://evil.example/x', '//evil.example', '/\\evil.example']) {
      mockGoogle();
      const c = client(app);
      const { state } = await startFlow(c, next);
      const res = await c.get(`/api/auth/oauth/google/callback?code=x&state=${state}`);
      expect(res.headers['location'], next).toBe(`${ORIGIN}/`);
    }
  });

  it('a provider without credentials is disabled', async () => {
    const res = await client(app).get('/api/auth/oauth/github/start');
    expect(res.status).toBe(302);
    expect(res.headers['location']).toBe(`${ORIGIN}/login?oauthError=OAUTH_PROVIDER_DISABLED`);
  });
});
