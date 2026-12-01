import type { BookingDto, BookingRequestInput } from '@flight/shared';
import { ApiError, request } from '../api/client';

/**
 * Idempotent pay (Section 18.4).
 *
 * One "attempt" = one idempotency key + the exact body sent with it, stored in sessionStorage under
 * `checkout:<flightId>`. The key is reused for network retries, BOOKING_IN_PROGRESS waits and after a
 * page refresh, and cleared on CONFIRMED or any terminal failure so the next attempt gets a fresh key.
 */
export interface StoredAttempt {
  key: string;
  body: BookingRequestInput;
}

const storageKey = (flightId: number): string => `checkout:${flightId}`;

export function loadAttempt(flightId: number): StoredAttempt | null {
  try {
    const raw = sessionStorage.getItem(storageKey(flightId));
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null && 'key' in parsed && 'body' in parsed) return parsed as StoredAttempt;
  } catch {
    // Storage unavailable or corrupt: behave as if there is no attempt.
  }
  return null;
}

function saveAttempt(flightId: number, attempt: StoredAttempt): void {
  try {
    sessionStorage.setItem(storageKey(flightId), JSON.stringify(attempt));
  } catch {
    // Without storage the key still covers in-page retries; only refresh-resume is lost.
  }
}

export function clearAttempt(flightId: number): void {
  try {
    sessionStorage.removeItem(storageKey(flightId));
  } catch {
    // ignore
  }
}

/** Stable JSON so "same body" comparison ignores key order. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * Returns the attempt to send: the stored one if its body is identical (a retry / resume), otherwise
 * a new key. DECISION: an edited body starts a new attempt instead of reusing the old key, which the
 * server would reject with IDEMPOTENCY_KEY_REUSED; the server's hold and seat checks still prevent a
 * double booking if the previous attempt had in fact succeeded.
 */
export function beginAttempt(flightId: number, body: BookingRequestInput): StoredAttempt {
  const stored = loadAttempt(flightId);
  if (stored !== null && canonical(stored.body) === canonical(body)) return stored;
  const attempt = { key: crypto.randomUUID(), body };
  saveAttempt(flightId, attempt);
  return attempt;
}

/** Network retries: up to 3, after 1 s, 2 s, 4 s. */
const NETWORK_RETRY_DELAYS_MS = [1000, 2000, 4000];
/**
 * DECISION: cap BOOKING_IN_PROGRESS waits so a booking stuck PENDING cannot spin forever; the server
 * turns a stale PENDING booking into BOOKING_ABANDONED well within this budget.
 */
const MAX_IN_PROGRESS_WAITS = 90;
/** Client-side timeout per request; a little above the server's 15 s request timeout. */
const PAY_REQUEST_TIMEOUT_MS = 20_000;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export type PayProgress = 'sending' | 'retrying' | 'processing';

/**
 * Sends the attempt until a definitive answer. Resolves with the CONFIRMED booking; rejects with the
 * final ApiError. Terminal outcomes clear the stored attempt; a request that never got an answer keeps it.
 */
export async function submitAttempt(
  flightId: number,
  attempt: StoredAttempt,
  onProgress: (state: PayProgress) => void
): Promise<BookingDto> {
  let networkRetries = 0;
  let inProgressWaits = 0;
  onProgress('sending');
  for (;;) {
    try {
      const { data } = await request<BookingDto>('/api/bookings', {
        method: 'POST',
        body: attempt.body,
        headers: { 'Idempotency-Key': attempt.key },
        timeoutMs: PAY_REQUEST_TIMEOUT_MS
      });
      clearAttempt(flightId);
      return data;
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (error.isNetworkError && networkRetries < NETWORK_RETRY_DELAYS_MS.length) {
        onProgress('retrying');
        await sleep(NETWORK_RETRY_DELAYS_MS[networkRetries] ?? 4000);
        networkRetries++;
        continue;
      }
      if (error.code === 'BOOKING_IN_PROGRESS' && inProgressWaits < MAX_IN_PROGRESS_WAITS) {
        onProgress('processing');
        await sleep(Math.max(1, error.retryAfter ?? 2) * 1000);
        inProgressWaits++;
        continue;
      }
      // Not processed by the server (no answer, rate limited, logged out): keep the key for a later retry.
      const undecided = error.isNetworkError || error.status === 429 || error.status === 401 || error.code === 'BOOKING_IN_PROGRESS';
      if (!undecided) clearAttempt(flightId);
      throw error;
    }
  }
}
