/**
 * Tech Debt domain model + per-record store access. Each item is one Cosmos
 * doc `{ id: 'techdebt:<itemId>', type: 'techdebt', item }` (see api.listRecords /
 * upsertRecord), so 2-year work history per item never approaches the 2 MB
 * single-item cap. On first load the legacy `team-worklist.json` blob is
 * migrated into records once (?action=techdebt-migrate).
 */
import { useEffect, useRef } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { callAction, deleteRecord, upsertRecord } from './api'
import { recordsKey, useBlob, useRecords } from './hooks'

export const TECHDEBT_TYPE = 'techdebt'
export const LEGACY_BLOB = 'team-worklist.json'
export const techDebtDocId = (id: string) => `techdebt:${id}`

/** Default history window shown in the UI. Data is retained indefinitely (≥ 2y). */
export const HISTORY_WINDOW_MS = 2 * 365 * 24 * 60 * 60 * 1000

export type TechDebtStatus = 'Open' | 'In Progress' | 'Done'

export type TechDebtPriority = 'Critical' | 'High' | 'Medium' | 'Low'
export const PRIORITIES: TechDebtPriority[] = ['Critical', 'High', 'Medium', 'Low']
/** Sort rank (lower = more urgent), for ordering the Debt list. */
export const priorityRank: Record<TechDebtPriority, number> = { Critical: 0, High: 1, Medium: 2, Low: 3 }
/** True when an open item's due date is in the past. */
export const isOverdue = (it: TechDebtItem): boolean =>
  !!it.dueDate && it.status !== 'Done' && new Date(it.dueDate).getTime() < Date.now()

export interface Note {
  id: string
  at: string
  by: string
  byName: string
  text: string
}

/** One person's stint working an item. `percentOfEstimate` is that stint's share
 *  of the ORIGINAL total effort (incremental, not cumulative). `startPercent` is
 *  the item's % complete when the stint was claimed, used to credit the stint's
 *  incremental contribution on subtask-driven items. */
export interface WorkSession {
  id: string
  by: string
  byName: string
  claimedAt: string
  releasedAt?: string
  workLog: string
  percentOfEstimate: number
  startPercent?: number
  aiRationale?: string
  outcome: 'in-progress' | 'returned' | 'completed'
}

/** Security domain a subtask touches, for cross-domain context at a glance. */
export type SubTaskArea = 'Firewall' | 'Identity' | 'DLP' | 'Vulnerabilities' | 'Other'
export const SUBTASK_AREAS: SubTaskArea[] = ['Firewall', 'Identity', 'DLP', 'Vulnerabilities', 'Other']

/** A concrete, independently-completable piece of a debt item. `hours` is the
 *  AI-estimated effort weight; item % complete = completed effort / total effort.
 *  Each subtask can be claimed and completed independently by any user. */
export interface SubTask {
  id: string
  title: string
  area?: SubTaskArea
  hours?: number
  /** Optional pre-assigned owner (email, from the org picker). */
  assignee?: string
  assigneeName?: string
  /** Who has actively picked up this subtask (cleared on complete/release). */
  claimedBy?: string
  claimedByName?: string
  claimedAt?: string
  /** Work log captured when the subtask was completed. */
  workLog?: string
  /** Free-form notes threaded on this individual subtask (see item-level notes). */
  notes?: Note[]
  done: boolean
  doneBy?: string
  doneByName?: string
  doneAt?: string
}

export interface HistoryEvent {
  id: string
  at: string
  by: string
  byName: string
  kind: 'created' | 'claimed' | 'returned' | 'completed' | 'reopened' | 'note' | 'estimated'
  detail?: string
}

export interface TechDebtItem {
  id: string
  title: string
  description?: string
  summary?: string
  estimateLow?: number
  estimateHigh?: number
  estimateRationale?: string
  priority: TechDebtPriority
  priorityRationale?: string
  dueDate?: string
  /** Item-level owner (email) — who should do it. Distinct from claimedBy. */
  assignee?: string
  assigneeName?: string
  status: TechDebtStatus
  claimedBy?: string
  claimedByName?: string
  claimedAt?: string
  /** Cumulative completion 0–100. Derived from subtasks (effort-weighted) when
   *  the item has any, else summed from work-session estimates. */
  percentComplete: number
  subtasks: SubTask[]
  sessions: WorkSession[]
  notes: Note[]
  history: HistoryEvent[]
  createdBy: string
  createdByName: string
  createdAt: string
  closedAt?: string
}

export interface TechDebtDoc {
  id: string
  type: string
  item: TechDebtItem
}

interface LegacyItem extends Partial<TechDebtItem> {
  id: string
  title: string
}

/** Fill defaults for items from the legacy blob or older records. */
export function normalizeItem(raw: LegacyItem): TechDebtItem {
  const status = (raw.status as TechDebtStatus) || 'Open'
  return {
    id: raw.id,
    title: raw.title,
    description: raw.description ?? '',
    summary: raw.summary ?? '',
    estimateLow: raw.estimateLow,
    estimateHigh: raw.estimateHigh,
    estimateRationale: raw.estimateRationale,
    priority: (raw.priority && PRIORITIES.includes(raw.priority) ? raw.priority : 'Medium') as TechDebtPriority,
    priorityRationale: raw.priorityRationale,
    dueDate: raw.dueDate,
    assignee: raw.assignee,
    assigneeName: raw.assigneeName,
    status,
    claimedBy: raw.claimedBy,
    claimedByName: raw.claimedByName,
    claimedAt: raw.claimedAt,
    percentComplete: raw.percentComplete ?? (status === 'Done' ? 100 : 0),
    subtasks: raw.subtasks ?? [],
    sessions: raw.sessions ?? [],
    notes: raw.notes ?? [],
    history: raw.history ?? [],
    createdBy: raw.createdBy ?? 'unknown',
    createdByName: raw.createdByName ?? raw.createdBy ?? 'Unknown',
    createdAt: raw.createdAt ?? new Date().toISOString(),
    closedAt: raw.closedAt,
  }
}

/** Effort weight of a subtask (AI-estimated hours; unestimated ones count as 1). */
export const subtaskWeight = (s: SubTask): number => (Number(s.hours) > 0 ? Number(s.hours) : 1)

/** Sum of a subtask list's effort weights, for %-completion math (0 if empty).
 *  Unestimated subtasks count as 1 here so they still move the bar. */
export const subtaskEffortTotal = (subs: SubTask[]): number =>
  subs.reduce((n, s) => n + subtaskWeight(s), 0)

/** Sum of ACTUAL estimated hours only (ignores unestimated subtasks), for the
 *  user-facing hours estimate — so the weight-of-1 default never shows as hours. */
export const subtaskHoursTotal = (subs: SubTask[]): number =>
  subs.reduce((n, s) => n + (Number(s.hours) > 0 ? Number(s.hours) : 0), 0)

/**
 * % complete. When the item has subtasks, it's effort-weighted completion
 * (Σ done weights / Σ all weights) — so a hard subtask counts more than a
 * trivial one. Otherwise it's the summed work-session contributions. Done → 100.
 */
export function computePercentComplete(item: TechDebtItem): number {
  if (item.status === 'Done') return 100
  const subs = item.subtasks ?? []
  if (subs.length) {
    const total = subtaskEffortTotal(subs)
    if (total <= 0) return 0
    const done = subs.reduce((n, s) => n + (s.done ? subtaskWeight(s) : 0), 0)
    return Math.max(0, Math.min(100, Math.round((done / total) * 100)))
  }
  const sum = item.sessions.reduce((n, s) => n + (Number(s.percentOfEstimate) || 0), 0)
  return Math.max(0, Math.min(100, Math.round(sum)))
}

/**
 * Load tech-debt items from the per-record store, with a one-time migration from
 * the legacy blob. Returns normalized items + the 3-state flags.
 */
export function useTechDebt(): { items: TechDebtItem[]; isPending: boolean; isError: boolean } {
  const qc = useQueryClient()
  const recs = useRecords<TechDebtDoc>(TECHDEBT_TYPE)
  const legacy = useBlob<{ items?: LegacyItem[] }>(LEGACY_BLOB)
  const migrating = useRef(false)

  const recItems = (recs.data ?? []).map((d) => normalizeItem(d.item))
  const legacyItems = (legacy.data?.items ?? []).map(normalizeItem)

  // First run: records loaded + empty, legacy blob has items → migrate once.
  useEffect(() => {
    if (migrating.current) return
    if (recs.isSuccess && recItems.length === 0 && legacy.isSuccess && legacyItems.length > 0) {
      migrating.current = true
      callAction('techdebt-migrate')
        .then(() => qc.invalidateQueries({ queryKey: recordsKey(TECHDEBT_TYPE) }))
        .catch(() => {
          migrating.current = false
        })
    }
  }, [recs.isSuccess, legacy.isSuccess, recItems.length, legacyItems.length, qc])

  // Until the migration lands, show the legacy items so nothing looks lost.
  const items = recItems.length > 0 ? recItems : legacyItems
  return { items, isPending: recs.isPending, isError: recs.isError }
}

/**
 * Persist one item as its own record. Patches the records cache OPTIMISTICALLY
 * first, so rapid successive edits build on each other rather than racing off a
 * stale render snapshot; on failure it invalidates to resync to server truth and
 * rethrows so the caller can surface the error.
 */
export async function saveTechDebtItem(qc: QueryClient, item: TechDebtItem): Promise<void> {
  const doc: TechDebtDoc = { id: techDebtDocId(item.id), type: TECHDEBT_TYPE, item }
  qc.setQueryData<TechDebtDoc[]>(recordsKey(TECHDEBT_TYPE), (old) => {
    const arr = old ? [...old] : []
    const i = arr.findIndex((d) => d.id === doc.id)
    if (i >= 0) arr[i] = doc
    else arr.unshift(doc)
    return arr
  })
  try {
    await upsertRecord<TechDebtDoc>(doc)
  } catch (e) {
    qc.invalidateQueries({ queryKey: recordsKey(TECHDEBT_TYPE) })
    throw e
  }
}

export async function deleteTechDebtItem(qc: QueryClient, id: string): Promise<void> {
  await deleteRecord(techDebtDocId(id))
  qc.setQueryData<TechDebtDoc[]>(recordsKey(TECHDEBT_TYPE), (old) =>
    (old ?? []).filter((d) => d.id !== techDebtDocId(id)),
  )
}
