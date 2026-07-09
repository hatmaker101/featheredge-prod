/**
 * Typed client over the FeatherEdge backend (`/api/db`), reused UNCHANGED
 * from the legacy app. Two surfaces:
 *   - blobs   : `?blob=<name>`      GET (load) / PUT (save)
 *   - actions : `?action=<name>`    GET or POST proxy endpoints
 *
 * ─────────────────────────────────────────────────────────────────────────
 * THE safeLoad 3-STATE CONTRACT — DO NOT WEAKEN.
 * A transient backend failure (Function cold-start, Cosmos throttling, a
 * network blip) must NEVER be mistaken for "no data yet" — that mistake is
 * what blanked out (and, for firewall, overwrote) persisted data in the old
 * app. The db function returns HTTP 404 ONLY when a blob genuinely does not
 * exist; every other non-OK status is transient. We encode three outcomes:
 *   • value  → data loaded
 *   • null   → genuinely absent (safe to seed / first run)
 *   • throw  → transient failure (ApiError) — callers KEEP prior state,
 *              must NOT save, and should retry.
 * With TanStack Query this maps cleanly: query data = value | null (absent);
 * a thrown ApiError puts the query in the `error` state and triggers retry.
 * So `data === null` ⇒ absent, `isError` ⇒ transient. Never treat a query
 * error as "empty".
 * ─────────────────────────────────────────────────────────────────────────
 */

export class ApiError extends Error {
  readonly status: number
  constructor(status: number, message?: string) {
    super(message ?? `HTTP ${status}`)
    this.name = 'ApiError'
    this.status = status
  }
}

const DB = '/api/db'

/**
 * Load a blob. Returns the parsed value, or `null` when genuinely absent (404).
 * Throws {@link ApiError} on any other non-OK status (transient — do not treat
 * as empty). This is the strict half of the legacy `loadBlobStrict`.
 */
export async function loadBlob<T>(blob: string): Promise<T | null> {
  const res = await fetch(`${DB}?blob=${encodeURIComponent(blob)}`)
  if (res.status === 404) return null // genuinely absent
  if (!res.ok) throw new ApiError(res.status) // transient → callers keep state
  return (await res.json()) as T
}

/** Persist a blob (PUT). Throws {@link ApiError} on failure so a failed save is never silent. */
export async function saveBlob<T>(blob: string, data: T): Promise<void> {
  const res = await fetch(`${DB}?blob=${encodeURIComponent(blob)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  if (!res.ok) throw new ApiError(res.status, `Save failed: HTTP ${res.status}`)
}

/**
 * Per-record document store (for large datasets that would blow the 2 MB
 * single-item Cosmos cap, e.g. vulnerabilities). Each record is its own Cosmos
 * item `{ id, type, ... }`; the backend's generic handler already supports
 * query-by-type, upsert-by-id, and delete-by-id.
 */
export async function listRecords<T>(type: string): Promise<T[]> {
  const res = await fetch(`${DB}?filter_field=type&filter_value=${encodeURIComponent(type)}`)
  if (!res.ok) throw new ApiError(res.status)
  return (await res.json()) as T[]
}

export async function upsertRecord<T extends { id: string }>(doc: T): Promise<void> {
  const res = await fetch(`${DB}?id=${encodeURIComponent(doc.id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(doc),
  })
  if (!res.ok) throw new ApiError(res.status, `Save failed: HTTP ${res.status}`)
}

export async function deleteRecord(id: string): Promise<void> {
  const res = await fetch(`${DB}?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
  if (!res.ok && res.status !== 404) throw new ApiError(res.status, `Delete failed: HTTP ${res.status}`)
}

export interface ActionOptions {
  /** Query params appended to `?action=<name>` (already-encoded values are re-encoded safely). */
  params?: Record<string, string | number | boolean | undefined>
  /** Request body — JSON-encoded; presence implies POST unless `method` is set. */
  body?: unknown
  method?: 'GET' | 'POST'
  signal?: AbortSignal
}

function buildActionUrl(action: string, params?: ActionOptions['params']): string {
  const qs = new URLSearchParams({ action })
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined) qs.set(k, String(v))
    }
  }
  return `${DB}?${qs.toString()}`
}

/**
 * Call a `?action=` proxy endpoint (token-status, azure-nsg, ai-assist, …).
 * Throws {@link ApiError} on non-OK — actions are RPC-style, so any failure is
 * an error (there is no "absent" state for actions). Parses JSON by default.
 */
export async function callAction<T>(action: string, opts: ActionOptions = {}): Promise<T> {
  const method = opts.method ?? (opts.body !== undefined ? 'POST' : 'GET')
  const res = await fetch(buildActionUrl(action, opts.params), {
    method,
    headers: opts.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    signal: opts.signal,
  })
  if (!res.ok) throw new ApiError(res.status)
  return (await res.json()) as T
}
