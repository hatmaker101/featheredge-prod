/**
 * TanStack Query hooks over the typed api client. These preserve the
 * safeLoad 3-state contract at the React layer:
 *   const q = useBlob<FirewallData>('firewall-data')
 *   q.isPending           → loading
 *   q.isError             → TRANSIENT failure — keep showing last data, DON'T seed/save
 *   q.data === null       → genuinely absent (first run — safe to seed)
 *   q.data (value)        → loaded
 */
import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query'
import { callAction, listRecords, loadBlob, saveBlob, type ActionOptions } from './api'

export const blobKey = (blob: string) => ['blob', blob] as const
export const recordsKey = (type: string) => ['records', type] as const

/** Load all per-record documents of a given `type` (see api.listRecords). */
export function useRecords<T>(type: string, enabled = true): UseQueryResult<T[]> {
  return useQuery({
    queryKey: recordsKey(type),
    queryFn: () => listRecords<T>(type),
    enabled,
  })
}
export const actionKey = (action: string, params?: ActionOptions['params']) =>
  ['action', action, params ?? null] as const

/** Load a blob. `data` is `value | null`; `null` means genuinely absent (404). */
export function useBlob<T>(blob: string, enabled = true): UseQueryResult<T | null> {
  return useQuery({
    queryKey: blobKey(blob),
    queryFn: () => loadBlob<T>(blob),
    enabled,
  })
}

/**
 * Save a blob and refresh its cached query. Callers should only save when they
 * hold real data — never in response to a transient load error (see api.ts).
 */
export function useSaveBlob<T>(blob: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: T) => saveBlob<T>(blob, data),
    onSuccess: (_res, data) => {
      qc.setQueryData(blobKey(blob), data)
    },
  })
}

/** Call a `?action=` endpoint as a query (for read-style actions like token-status). */
export function useAction<T>(
  action: string,
  opts: ActionOptions = {},
  enabled = true,
): UseQueryResult<T> {
  return useQuery({
    queryKey: actionKey(action, opts.params),
    queryFn: ({ signal }) => callAction<T>(action, { ...opts, signal }),
    enabled,
  })
}

/** Call a `?action=` endpoint as a mutation (for write-style actions like ai-assist, sync). */
export function useActionMutation<TResult, TVars = void>(
  action: string,
  build?: (vars: TVars) => ActionOptions,
) {
  return useMutation({
    mutationFn: (vars: TVars) => callAction<TResult>(action, build ? build(vars) : {}),
  })
}
