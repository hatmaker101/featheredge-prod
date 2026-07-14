/**
 * Delegations domain model + per-record store. A delegation is work a manager
 * hands to a team member and follows to completion. Each is one Cosmos doc
 * `{ id: 'delegation:<id>', type: 'delegation', item }` (generic record store —
 * see api.listRecords/upsertRecord/deleteRecord); the update thread is embedded
 * on the doc (like tech-debt notes/history). Ported from Command Center's
 * Delegations feature — see docs/DELEGATION_HANDOFF.md.
 */
import { type QueryClient } from '@tanstack/react-query'
import { deleteRecord, upsertRecord } from './api'
import { recordsKey, useRecords } from './hooks'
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
}
export interface DelegationLink { type: 'techdebt' | 'finding'; id: string; title: string; route: string }

export interface Delegation {
  id: string
  title: string
  description?: string
  assignee?: string      // email (from the org picker)
  assigneeName?: string
  status: DelegationStatus
  priority: DelegationPriority
  dueDate?: string       // YYYY-MM-DD
  checkInDate?: string   // next follow-up / nudge date
  tags: string[]
  outcome?: string       // filled on close
  link?: DelegationLink  // optional origin (Tech Debt item / finding)
  sortOrder: number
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
    status,
    priority: (raw.priority && DELEGATION_PRIORITIES.includes(raw.priority) ? raw.priority : 'medium') as DelegationPriority,
    dueDate: raw.dueDate,
    checkInDate: raw.checkInDate,
    tags: raw.tags ?? [],
    outcome: raw.outcome,
    link: raw.link,
    sortOrder: raw.sortOrder ?? 0,
    completedAt: raw.completedAt,
    updates: raw.updates ?? [],
    createdBy: raw.createdBy ?? 'unknown',
    createdByName: raw.createdByName ?? raw.createdBy ?? 'Unknown',
    createdAt: raw.createdAt ?? now,
    updatedAt: raw.updatedAt ?? raw.createdAt ?? now,
  }
}

export function useDelegations(): { items: Delegation[]; isPending: boolean; isError: boolean } {
  const recs = useRecords<DelegationDoc>(DELEGATION_TYPE)
  const items = (recs.data ?? []).map((d) => normalizeDelegation(d.item))
  return { items, isPending: recs.isPending, isError: recs.isError }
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
