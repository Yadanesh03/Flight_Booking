import { createHash, randomBytes } from 'node:crypto';
import { OAUTH_HTTP_TIMEOUT_MS, OAUTH_PROVIDERS, OAUTH_STATE_TTL_SECONDS, type OAuthProvider, type UserDto } from '@flight/shared';
import { config } from '../../platform/config.js';
import { db } from '../../platform/db.js';
import { AppError, isDuplicateKey } from '../../platform/errors.js';
import { moduleLogger } from '../../platform/logger.js';
import { coordGuard, coordRedis } from '../../platform/redis.js';
import { toUserDto, authService, type AuthResult } from './auth.service.js';
import { sessionService, type SessionMeta } from './session.service.js';
import { usersRepository } from './users.repository.js';

/**
 * OAuth 2.0 sign-in: authorization code flow with PKCE (RFC 7636, S256) and a `state` value that is
 * both stored server-side (single use, 10 min) and bound to the browser with a short-lived cookie,
 * so a callback URL cannot be replayed or planted in someone else's browser (login CSRF).
 *
 * Accounts: an identity already linked signs in to its user. Otherwise a provider-VERIFIED email
 * that matches an existing account links to it; else a new account is created with no password.
 */

const log = moduleLogger('auth');

interface ProviderSpec {
  authorizeUrl: string;
  tokenUrl: string;
  scope: string;
  /** Fetches the identity with the access token. */
  profile(accessToken: string): Promise<ProviderProfile>;
}

interface ProviderProfile {
  providerUserId: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
}

async function getJson(url: string, accessToken: string): Promise<unknown> {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json', 'User-Agent': 'aeronest-oauth' },
    signal: AbortSignal.timeout(OAUTH_HTTP_TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res.json();
}

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
const asString = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null);

const PROVIDERS: Record<OAuthProvider, ProviderSpec> = {
  google: {
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: 'openid email profile',
    async profile(accessToken) {
      const info = asRecord(await getJson('https://openidconnect.googleapis.com/v1/userinfo', accessToken));
      return {
        providerUserId: asString(info['sub']) ?? '',
        email: asString(info['email']),
        emailVerified: info['email_verified'] === true,
        name: asString(info['name'])
      };
    }
  },
  github: {
    authorizeUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    scope: 'read:user user:email',
    async profile(accessToken) {
      const user = asRecord(await getJson('https://api.github.com/user', accessToken));
      const emails = await getJson('https://api.github.com/user/emails', accessToken);
      const primary = (Array.isArray(emails) ? emails : []).map(asRecord).find((e) => e['primary'] === true && e['verified'] === true);
      const id = user['id'];
      return {
        providerUserId: typeof id === 'number' || typeof id === 'string' ? String(id) : '',
        email: asString(primary?.['email']),
        emailVerified: primary !== undefined,
        name: asString(user['name']) ?? asString(user['login'])
      };
    }
  }
};

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');
const stateKey = (state: string): string => `auth:oauth:${sha256(state)}`;

function clientFor(provider: OAuthProvider): { clientId: string; clientSecret: string } {
  const client = config.oauth[provider];
  if (client === undefined) throw new AppError('OAUTH_PROVIDER_DISABLED');
  return client;
}

export function redirectUri(provider: OAuthProvider): string {
  return `${config.publicBaseUrl}/api/auth/oauth/${provider}/callback`;
}

interface StoredState {
  provider: OAuthProvider;
  verifier: string;
  next: string;
}

async function exchangeCode(provider: OAuthProvider, code: string, verifier: string): Promise<string> {
  const { clientId, clientSecret } = clientFor(provider);
  const res = await fetch(PROVIDERS[provider].tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri(provider),
      client_id: clientId,
      client_secret: clientSecret,
      code_verifier: verifier
    }),
    signal: AbortSignal.timeout(OAUTH_HTTP_TIMEOUT_MS)
  });
  const body = asRecord(await res.json().catch(() => ({})));
  const token = asString(body['access_token']);
  if (!res.ok || token === null) throw new Error(`token endpoint answered ${res.status} ${asString(body['error']) ?? ''}`.trim());
  return token;
}

/** Finds or creates the local user for a verified provider identity. */
async function userForIdentity(provider: OAuthProvider, profile: ProviderProfile & { email: string }): Promise<UserDto> {
  const linked = await usersRepository.findOAuthAccount(db, provider, profile.providerUserId);
  if (linked !== undefined) {
    const row = await usersRepository.findById(db, linked.userId);
    if (row !== undefined) return toUserDto(row);
  }

  const email = profile.email.trim().toLowerCase();
  let user: UserDto;
  const existing = await usersRepository.findByEmail(db, email);
  if (existing !== undefined) {
    user = toUserDto(existing);
  } else {
    try {
      const name = (profile.name ?? email.split('@')[0] ?? 'Traveller').slice(0, 100);
      user = await authService.createUser({ name, email, passwordHash: null });
    } catch (error) {
      // Lost a race with a parallel sign-up for the same email: use that account.
      if (!(error instanceof AppError && error.code === 'EMAIL_TAKEN')) throw error;
      const row = await usersRepository.findByEmail(db, email);
      if (row === undefined) throw error;
      user = toUserDto(row);
    }
  }

  try {
    await usersRepository.insertOAuthAccount(db, { userId: user.id, provider, providerUserId: profile.providerUserId, email });
  } catch (error) {
    if (!isDuplicateKey(error, 'uq_oauth_provider_subject')) throw error;
  }
  return user;
}

export const oauthService = {
  enabledProviders(): OAuthProvider[] {
    return OAUTH_PROVIDERS.filter((p) => config.oauth[p] !== undefined);
  },

  /** Builds the provider's authorization URL and stores the single-use state + PKCE verifier. */
  async start(provider: OAuthProvider, next: string): Promise<{ url: string; state: string }> {
    const { clientId } = clientFor(provider);
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const stored: StoredState = { provider, verifier, next };
    await coordGuard(() => coordRedis.set(stateKey(state), JSON.stringify(stored), 'EX', OAUTH_STATE_TTL_SECONDS));

    const url = new URL(PROVIDERS[provider].authorizeUrl);
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri(provider),
      scope: PROVIDERS[provider].scope,
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      ...(provider === 'google' ? { prompt: 'select_account' } : {})
    }).toString();
    return { url: url.toString(), state };
  },

  /**
   * Handles the redirect back from the provider. `browserState` is the value of the state cookie set
   * by `start`; it must equal the `state` query parameter.
   * Returns the signed-in user, a new session id and the path to send the browser to.
   */
  async callback(
    provider: OAuthProvider,
    query: { code: string | undefined; state: string | undefined; error: string | undefined },
    browserState: string | undefined,
    existingSid: string | undefined,
    meta: SessionMeta
  ): Promise<AuthResult & { next: string }> {
    if (query.error !== undefined) throw new AppError('OAUTH_FAILED', { message: 'Sign-in was cancelled.' });
    if (query.code === undefined || query.state === undefined || browserState !== query.state) throw new AppError('OAUTH_FAILED');

    // Single use: GETDEL, so a replayed callback finds nothing.
    const raw = await coordGuard(() => coordRedis.getdel(stateKey(query.state as string)));
    if (raw === null) throw new AppError('OAUTH_FAILED', { message: 'Sign-in took too long. Please try again.' });
    const stored = JSON.parse(raw) as StoredState;
    if (stored.provider !== provider) throw new AppError('OAUTH_FAILED');

    let profile: ProviderProfile;
    try {
      const accessToken = await exchangeCode(provider, query.code, stored.verifier);
      profile = await PROVIDERS[provider].profile(accessToken);
    } catch (error) {
      log.warn({ event: 'AUTH_OAUTH_FAILED', provider, err: error instanceof Error ? error.message : String(error) }, 'AUTH_OAUTH_FAILED');
      throw new AppError('OAUTH_FAILED');
    }
    if (profile.providerUserId === '' || profile.email === null || !profile.emailVerified) {
      throw new AppError('OAUTH_FAILED', { message: 'Your account with that provider has no verified email address.' });
    }

    const user = await userForIdentity(provider, { ...profile, email: profile.email });
    if (existingSid !== undefined) await sessionService.delete(existingSid);
    const sid = await sessionService.create(user.id, user.role, { ...meta, method: provider });
    log.info({ event: 'AUTH_LOGIN_SUCCESS', userId: user.id, method: provider }, 'AUTH_LOGIN_SUCCESS');
    return { user, sid, next: stored.next };
  }
};
