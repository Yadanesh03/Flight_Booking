import { ERROR_MESSAGES, isErrorCode, type ErrorCode } from '@flight/shared';

/**
 * Parsed error model (Section 17). `code` is `NETWORK_ERROR` when the request never produced an HTTP
 * response (offline, DNS, aborted by timeout): the client cannot know whether the server acted on it.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode | 'NETWORK_ERROR';
  readonly details: Record<string, unknown> | undefined;
  /** Seconds, from the `Retry-After` header. */
  readonly retryAfter: number | undefined;
  readonly requestId: string | undefined;

  constructor(init: {
    status: number;
    code: ErrorCode | 'NETWORK_ERROR';
    message: string;
    details?: Record<string, unknown>;
    retryAfter?: number;
    requestId?: string;
  }) {
    super(init.message);
    this.name = 'ApiError';
    this.status = init.status;
    this.code = init.code;
    this.details = init.details;
    this.retryAfter = init.retryAfter;
    this.requestId = init.requestId;
  }

  get isNetworkError(): boolean {
    return this.code === 'NETWORK_ERROR';
  }

  /** `details.seatIds` from seat conflicts, if present. */
  get seatIds(): number[] {
    const ids = this.details?.['seatIds'];
    return Array.isArray(ids) ? ids.filter((id): id is number => typeof id === 'number') : [];
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** Abort and fail with NETWORK_ERROR after this many ms. */
  timeoutMs?: number;
}

export interface ApiResponse<T> {
  status: number;
  data: T;
  headers: Headers;
}

function parseRetryAfter(value: string | null): number | undefined {
  if (value === null) return undefined;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}

function toApiError(status: number, body: unknown, headers: Headers): ApiError {
  const retryAfter = parseRetryAfter(headers.get('Retry-After'));
  if (typeof body === 'object' && body !== null && 'error' in body) {
    const { error, requestId } = body as { error: unknown; requestId?: unknown };
    if (typeof error === 'object' && error !== null) {
      const { code, message, details } = error as { code?: unknown; message?: unknown; details?: unknown };
      if (isErrorCode(code)) {
        return new ApiError({
          status,
          code,
          message: typeof message === 'string' ? message : ERROR_MESSAGES[code],
          ...(typeof details === 'object' && details !== null ? { details: details as Record<string, unknown> } : {}),
          ...(retryAfter === undefined ? {} : { retryAfter }),
          ...(typeof requestId === 'string' ? { requestId } : {})
        });
      }
    }
  }
  // Non-JSON error (e.g. a proxy's 502 page): map to the closest generic code.
  const code: ErrorCode = status === 503 || status === 502 || status === 504 ? 'SERVICE_UNAVAILABLE' : 'INTERNAL_ERROR';
  return new ApiError({ status, code, message: ERROR_MESSAGES[code], ...(retryAfter === undefined ? {} : { retryAfter }) });
}

/**
 * JSON fetch wrapper (Section 18.1). Same-origin only; cookies ride along via `credentials: 'same-origin'`.
 * Resolves with the parsed body on 2xx, rejects with `ApiError` otherwise.
 */
export async function request<T>(path: string, options: RequestOptions = {}): Promise<ApiResponse<T>> {
  const controller = new AbortController();
  const onAbort = (): void => controller.abort();
  options.signal?.addEventListener('abort', onAbort);
  const timer = options.timeoutMs === undefined ? undefined : setTimeout(onAbort, options.timeoutMs);

  let response: Response;
  try {
    response = await fetch(path, {
      method: options.method ?? 'GET',
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...options.headers
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      signal: controller.signal
    });
  } catch {
    throw new ApiError({ status: 0, code: 'NETWORK_ERROR', message: 'Network error. Check your connection.' });
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    options.signal?.removeEventListener('abort', onAbort);
  }

  let body: unknown = undefined;
  if (response.status !== 204) {
    const text = await response.text().catch(() => '');
    if (text !== '') {
      try {
        body = JSON.parse(text);
      } catch {
        body = undefined;
      }
    }
  }
  if (!response.ok) throw toApiError(response.status, body, response.headers);
  return { status: response.status, data: body as T, headers: response.headers };
}

export async function api<T>(path: string, options?: RequestOptions): Promise<T> {
  return (await request<T>(path, options)).data;
}
