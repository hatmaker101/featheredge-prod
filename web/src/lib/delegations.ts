/**
 * Delegations domain model + per-record store. A delegation is work a manager
 * hands to a team member and follows to completion. Each is one Cosmos doc
 * `{ id: 'delegation:<id>', type: 'delegation', item }` (generic record store —
 * see api.listRecords/upsertRecord/deleteRecord); the update thread is embedded
 * on the doc (like tech-debt notes/history). Ported from Command Center's
 * Delegations feature — see docs/DELEGATION_HANDOFF.md.
 */
import { useEffect } from 'react'
import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import { deleteRecord, upsertRecord } from './api'
import { recordsKey, useBlob, useRecords, useSaveBlob } from './hooks'
import { genId } from './util'

export const DELEGATION_TYPE = 'delegation'
export const delegationDocId = (id: string) => `delegation:${id}`

/** `waiting_on_me` = the ball is back in the delegator's court (decision/review/
 *  unblock). It's the state generic todo boards miss — keep it. */
export type DelegationStatus = 'assigned' | 'in_progress' | 'blocked' | 'waiting_on_me' | 'done'
export const DELEGATION_STATUS_ORDER: DelegationStatus[] = ['assigned', 'in_progress', 'blocked', 'waiting_on_me', 'done']
export const DELEGATION_STATUS_LABEL: Record<DelegationStatus, string> = {
  assigned: 'Assigned', in_progress: 'In Progress', blocked: 'Blocked', waiting_on_me: 'Waiting on Me', done: 'Done',
}
export const DELEGATION_STATUS_BADGE: Record<DelegationStatus, string> = {
  assigned: 'hh-badge-info', in_progress: 'hh-badge-warning', blocked: 'hh-badge-danger', waiting_on_me: 'hh-badge-warning', done: 'hh-badge-success',
}

export type DelegationPriority = 'urgent' | 'high' | 'medium' | 'low' | 'none'
export const DELEGATION_PRIORITIES: DelegationPriority[] = ['urgent', 'high', 'medium', 'low', 'none']
export const delegationPriorityRank: Record<DelegationPriority, number> = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 }
export const DELEGATION_PRIORITY_BADGE: Record<DelegationPriority, string> = {
  urgent: 'hh-badge-danger', high: 'hh-badge-warning', medium: 'hh-badge-info', low: 'hh-badge-neutral', none: 'hh-badge-neutral',
}

export interface DelegationUpdate {
  id: string
  at: string
  by: string
  byName: string
  content: string
  statusAt?: DelegationStatus
  /** Emails of people @-mentioned in this note (resolved at write time). Drives
   *  highlighting in the thread + the mention notification. */
  mentions?: string[]
}
export interface DelegationLink { type: 'techdebt' | 'finding'; id: string; title: string; route: string }

/** A lightweight checklist step on a delegation (simpler than tech-debt
 *  subtasks — no effort weighting, just a title + done). */
export interface DelegationSubtask { id: string; title: string; done: boolean }

export interface Delegation {
  id: string
  title: string
  description?: string
  assignee?: string      // email (from the org picker)
  assigneeName?: string
  /** When/by whom the current assignee was set — drives the bell's assignment
   *  notice (and lets it skip a self-assignment + name the real assigner). */
  assignedAt?: string
  assignedBy?: string
  assignedByName?: string
  status: DelegationStatus
  priority: DelegationPriority
  dueDate?: string       // YYYY-MM-DD
  checkInDate?: string   // next follow-up / nudge date
  tags: string[]
  subtasks: DelegationSubtask[]
  outcome?: string       // filled on close
  link?: DelegationLink  // optional origin (Tech Debt item / finding)
  sortOrder: number
  /** When the card last entered its current status — drives card aging. */
  stageSince?: string
  completedAt?: string   // set when status → done, cleared when moved back
  updates: DelegationUpdate[]
  createdBy: string
  createdByName: string
  createdAt: string
  updatedAt: string
}

export interface DelegationDoc { id: string; type: string; item: Delegation }

interface LegacyDelegation extends Partial<Delegation> { id: string; title: string }

/** Fill defaults for older/loosely-shaped records. */
export function normalizeDelegation(raw: LegacyDelegation): Delegation {
  const status = (raw.status && DELEGATION_STATUS_ORDER.includes(raw.status) ? raw.status : 'assigned') as DelegationStatus
  const now = new Date().toISOString()
  return {
    id: raw.id,
    title: raw.title,
    description: raw.description ?? '',
    assignee: raw.assignee,
    assigneeName: raw.assigneeName,
    assignedAt: raw.assignedAt, // left unset for legacy records → no retroactive assignment badge
    assignedBy: raw.assignedBy,
    assignedByName: raw.assignedByName,
    status,
    priority: (raw.priority && DELEGATION_PRIORITIES.includes(raw.priority) ? raw.priority : 'medium') as DelegationPriority,
    dueDate: raw.dueDate,
    checkInDate: raw.checkInDate,
    tags: raw.tags ?? [],
    subtasks: raw.subtasks ?? [],
    outcome: raw.outcome,
    link: raw.link,
    // Legacy cards get a createdAt-derived order so they're distinct (avoids
    // all-0 collisions that would make drag-reorder among them a no-op).
    sortOrder: raw.sortOrder ?? (raw.createdAt ? new Date(raw.createdAt).getTime() : Date.now()),
    stageSince: raw.stageSince ?? raw.updatedAt ?? raw.createdAt ?? now,
    completedAt: raw.completedAt,
    updates: raw.updates ?? [],
    createdBy: raw.createdBy ?? 'unknown',
    createdByName: raw.createdByName ?? raw.createdBy ?? 'Unknown',
    createdAt: raw.createdAt ?? now,
    updatedAt: raw.updatedAt ?? raw.createdAt ?? now,
  }
}

export function useDelegations(): { items: Delegation[]; isPending: boolean; isError: boolean } {
  const qc = useQueryClient()
  const recs = useRecords<DelegationDoc>(DELEGATION_TYPE)
  // Refresh when another window (e.g. the detached quick-capture pop-out) writes
  // a delegation — each browser window has its own query cache, so a cross-window
  // save is otherwise invisible here until a full reload.
  useEffect(() => onDelegationsChanged(() => qc.invalidateQueries({ queryKey: recordsKey(DELEGATION_TYPE) })), [qc])
  const items = (recs.data ?? []).map((d) => normalizeDelegation(d.item))
  return { items, isPending: recs.isPending, isError: recs.isError }
}

// ---- Factories (single source of truth for a new card's default shape) ----

/** A new delegation with sane defaults; `partial` overrides any field. Used by
 *  every create path (board quick-add, inline column add, imports, quick-capture)
 *  so a new required field is only added in one place. */
export function newDelegation(me: string, myName: string, partial: Partial<Delegation> & { title: string }): Delegation {
  const t = new Date().toISOString()
  return {
    id: genId(), status: 'assigned', priority: 'medium', tags: [], subtasks: [],
    sortOrder: Date.now(), stageSince: t, updates: [],
    // Stamp assignment metadata when the card is born already assigned
    // (delegated on creation) so it surfaces in that person's bell, attributed
    // to the creator as the assigner.
    ...(partial.assignee ? { assignedAt: t, assignedBy: me, assignedByName: myName } : {}),
    createdBy: me, createdByName: myName, createdAt: t, updatedAt: t,
    ...partial,
  }
}

/** Map one AI/CSV import row → a Delegation, resolving the assignee against the
 *  directory. Structural `row` type so this stays free of an ai.ts import. */
export function delegationFromImportRow(
  row: { title: string; assignee?: string; priority?: string; dueDate?: string; checkInDate?: string; description?: string; tags?: string[] },
  people: { email: string; name: string }[], me: string, myName: string, sortOrder: number,
): Delegation {
  const who = resolveAssignee(row.assignee, people)
  return newDelegation(me, myName, {
    title: row.title, description: row.description || '',
    assignee: who.email, assigneeName: who.email ? who.name : undefined,
    priority: normalizeDelegationPriority(row.priority),
    dueDate: row.dueDate || undefined, checkInDate: row.checkInDate || undefined,
    tags: row.tags ?? [], sortOrder,
  })
}

// ---- Cross-window change bus (BroadcastChannel) ----
// Lets a write in one window nudge boards open in other windows to refetch.
const MAGPIE_CHANNEL = 'magpie-delegations'
export function notifyDelegationsChanged(): void {
  try { const ch = new BroadcastChannel(MAGPIE_CHANNEL); ch.postMessage('changed'); ch.close() } catch { /* unsupported → no-op */ }
}
export function onDelegationsChanged(cb: () => void): () => void {
  try {
    const ch = new BroadcastChannel(MAGPIE_CHANNEL)
    ch.onmessage = () => cb()
    return () => ch.close()
  } catch { return () => {} }
}

/** Persist one delegation, patching the records cache optimistically first
 *  (mirrors saveTechDebtItem). On failure, resync to server truth + rethrow. */
export async function saveDelegation(qc: QueryClient, item: Delegation): Promise<void> {
  const doc: DelegationDoc = { id: delegationDocId(item.id), type: DELEGATION_TYPE, item }
  qc.setQueryData<DelegationDoc[]>(recordsKey(DELEGATION_TYPE), (old) => {
    const arr = old ? [...old] : []
    const i = arr.findIndex((d) => d.id === doc.id)
    if (i >= 0) arr[i] = doc
    else arr.unshift(doc)
    return arr
  })
  try {
    await upsertRecord<DelegationDoc>(doc)
  } catch (e) {
    qc.invalidateQueries({ queryKey: recordsKey(DELEGATION_TYPE) })
    throw e
  }
}

export async function deleteDelegation(qc: QueryClient, id: string): Promise<void> {
  await deleteRecord(delegationDocId(id))
  qc.setQueryData<DelegationDoc[]>(recordsKey(DELEGATION_TYPE), (old) =>
    (old ?? []).filter((d) => d.id !== delegationDocId(id)),
  )
}

// ---- Derived helpers ----

/** Parse a YYYY-MM-DD (date-only) string as LOCAL midnight. Avoids the UTC shift
 *  that would make a due-today item read overdue / a check-in fire a day early. */
export function parseLocalDate(s?: string): number | null {
  if (!s) return null
  const [y, m, d] = s.slice(0, 10).split('-').map(Number)
  if (!y || !m || !d) return null
  return new Date(y, m - 1, d).getTime()
}
const startOfToday = (): number => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime() }
const endOfToday = (): number => { const d = new Date(); d.setHours(23, 59, 59, 999); return d.getTime() }

/** Overdue = open and the due date is before today (due *today* is not overdue). */
export const delegationOverdue = (d: Delegation): boolean => {
  const t = parseLocalDate(d.dueDate)
  return t != null && d.status !== 'done' && t < startOfToday()
}

/** Needs a follow-up: open, and check-in has arrived (today or past) OR it's overdue. */
export const needsFollowUp = (d: Delegation): boolean => {
  if (d.status === 'done') return false
  if (delegationOverdue(d)) return true
  const t = parseLocalDate(d.checkInDate)
  return t != null && t <= endOfToday()
}

/** Resolve an imported assignee string (name or email) against the org people
 *  list → { email, name }. Email match wins, then exact name; a raw email is
 *  kept as-is; an unmatched name resolves to nothing (import unassigned). */
export function resolveAssignee(raw: string | undefined, people: { email: string; name: string }[]): { email?: string; name?: string } {
  const s = (raw ?? '').trim()
  if (!s) return {}
  const lower = s.toLowerCase()
  const byEmail = people.find((p) => p.email.toLowerCase() === lower)
  if (byEmail) return { email: byEmail.email, name: byEmail.name }
  const byName = people.find((p) => p.name.toLowerCase() === lower)
  if (byName) return { email: byName.email, name: byName.name }
  if (/^[^@\s]+@[^@\s]+$/.test(s)) return { email: lower, name: s }
  return {}
}

export function normalizeDelegationPriority(p?: string): DelegationPriority {
  const v = (p ?? '').trim().toLowerCase()
  return (DELEGATION_PRIORITIES as string[]).includes(v) ? (v as DelegationPriority) : 'medium'
}

// ---- Kanban board config (WIP limits + aging thresholds), board-wide blob ----

export interface MagpieConfig {
  /** Per-column WIP limit; a column with no entry is unlimited. */
  wip: Partial<Record<DelegationStatus, number>>
  ageAmberDays: number
  ageRedDays: number
}
export const DEFAULT_MAGPIE_CONFIG: MagpieConfig = { wip: { in_progress: 3 }, ageAmberDays: 7, ageRedDays: 14 }
const MAGPIE_CONFIG_BLOB = 'magpie-config.json'

/** Board-wide Magpie config with defaults + a save fn. */
export function useMagpieConfig(): { config: MagpieConfig; save: (c: MagpieConfig) => Promise<void> } {
  const q = useBlob<Partial<MagpieConfig>>(MAGPIE_CONFIG_BLOB)
  const saver = useSaveBlob<MagpieConfig>(MAGPIE_CONFIG_BLOB)
  const config: MagpieConfig = {
    wip: q.data?.wip ?? DEFAULT_MAGPIE_CONFIG.wip,
    ageAmberDays: q.data?.ageAmberDays ?? DEFAULT_MAGPIE_CONFIG.ageAmberDays,
    ageRedDays: q.data?.ageRedDays ?? DEFAULT_MAGPIE_CONFIG.ageRedDays,
  }
  return { config, save: (c) => saver.mutateAsync(c).then(() => undefined) }
}

// ---- Card aging ----

/** Whole days the card has sat in its current status. */
export const daysInStage = (d: Delegation): number => {
  const t = d.stageSince ? new Date(d.stageSince).getTime() : new Date(d.createdAt).getTime()
  return Math.max(0, Math.floor((Date.now() - t) / 86_400_000))
}
export type AgingTier = 'none' | 'amber' | 'red'
export const agingTier = (d: Delegation, cfg: MagpieConfig): AgingTier => {
  if (d.status === 'done') return 'none'
  const days = daysInStage(d)
  if (days >= cfg.ageRedDays) return 'red'
  if (days >= cfg.ageAmberDays) return 'amber'
  return 'none'
}

// ---- Fractional ordering for persisted drag-reorder ----

/** A sortOrder strictly between two neighbors (or just outside when at an edge). */
export function orderBetween(prev?: number, next?: number): number {
  if (prev == null && next == null) return Date.now()
  if (prev == null) return (next as number) - 1
  if (next == null) return prev + 1
  return (prev + next) / 2
}

/** Sort: open before done, then priority, then soonest due, then newest. */
export const delegationByUrgency = (a: Delegation, b: Delegation): number =>
  Number(a.status === 'done') - Number(b.status === 'done') ||
  delegationPriorityRank[a.priority] - delegationPriorityRank[b.priority] ||
  (a.dueDate ? Date.parse(a.dueDate) : Infinity) - (b.dueDate ? Date.parse(b.dueDate) : Infinity) ||
  b.createdAt.localeCompare(a.createdAt)

/** Apply a status change: log an auto-update to the thread + toggle completedAt. */
export function applyStatusChange(d: Delegation, next: DelegationStatus, by: string, byName: string): void {
  if (d.status === next) return
  d.status = next
  d.stageSince = new Date().toISOString()
  d.completedAt = next === 'done' ? (d.completedAt ?? new Date().toISOString()) : undefined
  d.updatedAt = new Date().toISOString()
  d.updates.unshift({
    id: genId(),
    at: new Date().toISOString(),
    by, byName,
    content: `Status changed to ${DELEGATION_STATUS_LABEL[next]}`,
    statusAt: next,
  })
}
