import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { isApiError } from './api/client';
import { keys } from './api/endpoints';
import { showToast } from './lib/toast';

/** Set by main.tsx once the router exists, so the global 401 handler can redirect. */
let redirectToLogin: (() => void) | undefined;
export function setLoginRedirect(fn: () => void): void {
  redirectToLogin = fn;
}

/** Global error UX (Section 18.5): 401 -> login, 429 -> toast with Retry-After, 503 -> toast. */
export function handleGlobalError(error: unknown): void {
  if (!isApiError(error)) return;
  if (error.status === 401 && error.code === 'UNAUTHENTICATED') {
    queryClient.setQueryData(keys.me, null);
    redirectToLogin?.();
  } else if (error.status === 429) {
    const wait = error.retryAfter === undefined ? '' : ` Try again in ${Math.ceil(error.retryAfter)} s.`;
    showToast(`${error.message}${wait}`, 'error');
  } else if (error.status === 503) {
    showToast('Service temporarily unavailable.', 'error');
  }
}

export const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError: handleGlobalError }),
  mutationCache: new MutationCache({ onError: handleGlobalError }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: (failureCount, error) => {
        // Never retry client errors or rate limits; one retry for transient network/5xx failures.
        if (isApiError(error) && error.status >= 400 && error.status < 500) return false;
        return failureCount < 1;
      }
    },
    mutations: { retry: false }
  }
});
