import { QueryClient } from '@tanstack/react-query'
import { ApiError } from './api'

/**
 * Shared QueryClient. Retry policy encodes the safeLoad contract: transient
 * failures (any ApiError — a genuine 404 never throws, it resolves to `null`)
 * are retried a few times so a cold-start/throttle blip self-heals instead of
 * surfacing as "no data". Non-ApiError bugs are not retried.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 5 * 60_000,
      // Auto-refresh so open sessions pick up others' changes / new sync data
      // without a manual reload:
      //  · on focus  — refetch stale queries when the tab regains focus (cheap,
      //                gated by staleTime so it never spams).
      //  · on reconnect — refetch after the network comes back.
      //  · every 60s — background poll, but only while the tab is VISIBLE
      //                (refetchIntervalInBackground:false) so a hidden tab
      //                doesn't keep hitting the Azure Functions backend.
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
      refetchInterval: 60_000,
      refetchIntervalInBackground: false,
      retry: (failureCount, error) => error instanceof ApiError && failureCount < 3,
      retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 8000),
    },
    mutations: {
      retry: (failureCount, error) => error instanceof ApiError && failureCount < 2,
    },
  },
})
