import { createHash, randomBytes } from 'node:crypto';
import {
  SESSION_ABSOLUTE_MAX_SECONDS,
  SESSION_IDLE_TTL_SECONDS,
  SESSION_TOKEN_BYTES,
  SESSION_TOUCH_INTERVAL_SECONDS,
  SESSIONS_LIST_MAX,
  type Role,
  type SessionDto
} from '@flight/shared';
import { AppError } from '../../platform/errors.js';
import { moduleLogger } from '../../platform/logger.js';
import { coordGuard, coordRedis } from '../../platform/redis.js';

const log = moduleLogger('auth');

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

/** Stored under a hash of the session id so a Redis dump never contains usable cookies. */
const keyForHash = (hash: string): string => `auth:sess:${hash}`;
/** Set of the session hashes a user has, for "where am I signed in" and "sign out other devices". */
const userSessionsKey = (userId: number): string => `auth:usersess:${userId}`;

/**
 * Public session id: the first 128 bits of sha256(sid). Safe to put in a JWT or show in the UI:
 * it cannot be turned back into the cookie, and it is not the full Redis key either.
 */
const publicIdOf = (hash: string): string => hash.slice(0, 32);

export interface SessionMeta {
  /** password | signup | google | github */
  method?: string;
  userAgent?: string | undefined;
  ip?: string | undefined;
}

interface SessionRecord {
  userId: number;
  role: Role;
  createdAt: number;
  lastSeenAt: number;
  method?: string;
  ua?: string;
  ip?: string;
}

function isSessionRecord(value: unknown): value is SessionRecord {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v['userId'] === 'number' &&
    (v['role'] === 'USER' || v['role'] === 'ADMIN') &&
    typeof v['createdAt'] === 'number' &&
    typeof v['lastSeenAt'] === 'number'
  );
}

function parseRecord(raw: string | null): SessionRecord | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return isSessionRecord(value) ? value : null;
  } catch {
    return null;
  }
}

export interface ResolvedSessionInfo {
  userId: number;
  role: Role;
  sessionId: string;
}

export const sessionService = {
  /** Creates a session and returns the raw session id (only ever sent to the client as a cookie). */
  async create(userId: number, role: Role, meta: SessionMeta = {}): Promise<string> {
    const sid = randomBytes(SESSION_TOKEN_BYTES).toString('base64url');
    const hash = sha256(sid);
    const now = Date.now();
    const record: SessionRecord = { userId, role, createdAt: now, lastSeenAt: now };
    if (meta.method !== undefined) record.method = meta.method;
    if (meta.userAgent !== undefined) record.ua = meta.userAgent.slice(0, 200);
    if (meta.ip !== undefined) record.ip = meta.ip.slice(0, 64);
    await coordGuard(() =>
      coordRedis
        .multi()
        .set(keyForHash(hash), JSON.stringify(record), 'EX', SESSION_IDLE_TTL_SECONDS)
        .sadd(userSessionsKey(userId), hash)
        // The index lives as long as the longest possible session; dead members are pruned on read.
        .expire(userSessionsKey(userId), SESSION_ABSOLUTE_MAX_SECONDS)
        .exec()
    );
    return sid;
  },

  /** Public id for a raw session id (used to mark the current session after login). */
  publicId(sid: string): string {
    return publicIdOf(sha256(sid));
  },

  /**
   * Resolves a session id to its user (pipeline step 5). Returns null when unknown, malformed or past
   * the absolute lifetime. Throws when redis-coord is unavailable (caller reports SERVICE_DEGRADED).
   * Refreshes the sliding TTL at most every SESSION_TOUCH_INTERVAL_SECONDS.
   */
  async resolve(sid: string): Promise<ResolvedSessionInfo | null> {
    const hash = sha256(sid);
    const key = keyForHash(hash);
    const raw = await coordRedis.get(key);
    if (raw === null) return null;

    const record = parseRecord(raw);
    if (record === null) {
      await coordRedis.del(key);
      return null;
    }

    const now = Date.now();
    const ageSeconds = (now - record.createdAt) / 1000;
    if (ageSeconds >= SESSION_ABSOLUTE_MAX_SECONDS) {
      await coordRedis.del(key);
      return null;
    }

    if ((now - record.lastSeenAt) / 1000 >= SESSION_TOUCH_INTERVAL_SECONDS) {
      const ttl = Math.max(1, Math.min(SESSION_IDLE_TTL_SECONDS, Math.ceil(SESSION_ABSOLUTE_MAX_SECONDS - ageSeconds)));
      try {
        // XX: only if it still exists, so a touch can never resurrect a session that was just logged out.
        await coordRedis.set(key, JSON.stringify({ ...record, lastSeenAt: now }), 'EX', ttl, 'XX');
      } catch (error) {
        // The session itself is valid; a failed refresh only shortens its sliding window.
        log.warn({ err: error instanceof Error ? error.message : String(error) }, 'session touch failed');
      }
    }
    return { userId: record.userId, role: record.role, sessionId: publicIdOf(hash) };
  },

  async delete(sid: string, userId?: number): Promise<void> {
    const hash = sha256(sid);
    await coordGuard(async () => {
      const tx = coordRedis.multi().del(keyForHash(hash));
      if (userId !== undefined) tx.srem(userSessionsKey(userId), hash);
      await tx.exec();
    });
  },

  /** The user's live sessions, most recently used first. Members whose session expired are pruned. */
  async list(userId: number, currentSessionId: string | undefined): Promise<SessionDto[]> {
    const indexKey = userSessionsKey(userId);
    const hashes = await coordGuard(() => coordRedis.smembers(indexKey));
    if (hashes.length === 0) return [];
    const raws = await coordGuard(() => coordRedis.mget(hashes.map(keyForHash)));
    const sessions: SessionDto[] = [];
    const dead: string[] = [];
    hashes.forEach((hash, i) => {
      const record = parseRecord(raws[i] ?? null);
      if (record === null || record.userId !== userId) {
        dead.push(hash);
        return;
      }
      const id = publicIdOf(hash);
      sessions.push({
        id,
        current: id === currentSessionId,
        createdAt: new Date(record.createdAt).toISOString(),
        lastSeenAt: new Date(record.lastSeenAt).toISOString(),
        method: record.method ?? 'password',
        userAgent: record.ua ?? null,
        ip: record.ip ?? null
      });
    });
    if (dead.length > 0) await coordGuard(() => coordRedis.srem(indexKey, ...dead));
    return sessions.sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt)).slice(0, SESSIONS_LIST_MAX);
  },

  /** Revokes one of the user's sessions by public id. Unknown (or someone else's) => SESSION_NOT_FOUND. */
  async revoke(userId: number, publicId: string): Promise<void> {
    const indexKey = userSessionsKey(userId);
    const hashes = await coordGuard(() => coordRedis.smembers(indexKey));
    const hash = hashes.find((h) => publicIdOf(h) === publicId);
    if (hash === undefined) throw new AppError('SESSION_NOT_FOUND');
    await coordGuard(() => coordRedis.multi().del(keyForHash(hash)).srem(indexKey, hash).exec());
    log.info({ event: 'AUTH_SESSION_REVOKED', userId }, 'AUTH_SESSION_REVOKED');
  },

  /** Revokes every session of the user except `keepSessionId`. Returns how many were revoked. */
  async revokeOthers(userId: number, keepSessionId: string | undefined): Promise<number> {
    const indexKey = userSessionsKey(userId);
    const hashes = await coordGuard(() => coordRedis.smembers(indexKey));
    const doomed = hashes.filter((h) => publicIdOf(h) !== keepSessionId);
    if (doomed.length === 0) return 0;
    const existing = await coordGuard(() => coordRedis.exists(...doomed.map(keyForHash)));
    await coordGuard(() => coordRedis.multi().del(...doomed.map(keyForHash)).srem(indexKey, ...doomed).exec());
    log.info({ event: 'AUTH_SESSIONS_REVOKED', userId, count: existing }, 'AUTH_SESSIONS_REVOKED');
    return existing;
  }
};
