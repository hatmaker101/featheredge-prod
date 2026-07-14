/**
 * Brag File domain model + client. Brag docs are private: the backend enforces
 * that only the owner + their manager + manager's manager may read one, and
 * only the owner may write. So all access goes through the brag-* actions
 * (never the generic blob/record store). See api/db/index.js.
 */
import { callAction } from './api'
import type { TechDebtItem, WorkSession } from './techdebt'
import { genId } from './util'

export interface Accomplishment {
  id: string
  at: string
  title: string
  /** Original rough notes (for manual entries). */
  raw?: string
  /** Polished, review-ready statement. */
  polished: string
  /** Suggested/entered quantified measurables. */
  measurables?: string[]
  source: 'manual' | 'techdebt'
  techDebtItemId?: string
  sessionId?: string
  percentContributed?: number
  /** e.g. "2026-Q3", for grouping quarterly/yearly reviews. */
  period: string
  tags?: string[]
}

export interface BragDoc {
  id?: string
  owner: string
  ownerName: string
  accomplishments: Accomplishment[]
  updatedAt?: string
}

export interface BragFileMeta {
  owner: string
  ownerName: string
  updatedAt: string
  count: number
  relation: 'self' | 'report'
}

export interface BragGetResult {
  doc: BragDoc | null
  readOnly: boolean
  owner: string
}

/** e.g. "2026-Q3" for an ISO timestamp. UTC-based so bucketing is timezone-stable. */
export function periodOf(iso: string): string {
  const d = new Date(iso)
  return `${d.getUTCFullYear()}-Q${Math.floor(d.getUTCMonth() / 3) + 1}`
}

/** Get a brag file (own if `user` omitted). 403 → throws ApiError(403). */
export function getBrag(user?: string): Promise<BragGetResult> {
  return callAction<BragGetResult>('brag-get', { params: user ? { user } : {} })
}

/** Save the caller's own brag file. */
export function saveBrag(doc: BragDoc): Promise<BragDoc> {
  return callAction<BragDoc>('brag-save', { body: { doc } })
}

/** List brag files the caller may see (self + reports one/two levels down). */
export function listVisibleBrag(): Promise<{ files: BragFileMeta[] }> {
  return callAction<{ files: BragFileMeta[] }>('brag-list-visible')
}

/**
 * Merge ONE accomplishment into the caller's own brag file, server-side (etag
 * concurrency + retry). Sending a single accomplishment — not the whole doc —
 * avoids read-modify-write lost updates when adds happen close together.
 */
export function addAccomplishment(owner: string, ownerName: string, acc: Accomplishment): Promise<BragDoc> {
  return callAction<BragDoc>('brag-add-acc', { body: { owner, ownerName, accomplishment: acc } })
}

/** Remove one accomplishment by id from the caller's own brag file (server-side). */
export function removeAccomplishment(owner: string, id: string): Promise<{ removed?: number } & Partial<BragDoc>> {
  return callAction('brag-remove-acc', { body: { owner, id } })
}

/** Add a manual accomplishment to the caller's own brag file. */
export async function addManualAccomplishment(
  owner: string,
  ownerName: string,
  fields: { title: string; polished: string; raw?: string; measurables?: string[]; tags?: string[]; at?: string },
): Promise<void> {
  const at = fields.at ?? new Date().toISOString()
  await addAccomplishment(owner, ownerName, {
    id: genId(),
    at,
    title: fields.title,
    raw: fields.raw,
    polished: fields.polished,
    measurables: fields.measurables,
    tags: fields.tags,
    source: 'manual',
    period: periodOf(at),
  })
}

/**
 * Record (or update) a tech-debt contribution in the CURRENT user's own brag
 * file when they release a session. Keyed by item+session so re-releasing the
 * same session updates rather than duplicates. Called by the session owner, so
 * it always satisfies the owner-only write rule.
 */
export async function recordTechDebtContribution(
  owner: string,
  ownerName: string,
  item: Pick<TechDebtItem, 'id' | 'title'>,
  session: WorkSession,
): Promise<void> {
  const at = session.releasedAt ?? new Date().toISOString()
  const verb = session.outcome === 'completed' ? 'Completed' : 'Advanced'
  await addAccomplishment(owner, ownerName, {
    id: `td:${item.id}:${session.id}`,
    at,
    title: item.title,
    polished:
      `${verb} the tech-debt item “${item.title}” (~${Math.round(session.percentOfEstimate)}% of the estimated effort).` +
      (session.workLog ? ` ${session.workLog}` : ''),
    source: 'techdebt',
    techDebtItemId: item.id,
    sessionId: session.id,
    percentContributed: Math.round(session.percentOfEstimate),
    period: periodOf(at),
  })
}
