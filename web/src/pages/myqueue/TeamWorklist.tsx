import { useMemo, useState } from 'react'
import { Plus, CheckCircle2, Circle, Wrench, Sparkles, Trophy, Calendar, ChevronRight, ChevronDown, MessageSquare } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { useCurrentUser } from '../../lib/auth'
import { useToast } from '../../components/ToastProvider'
import Modal from '../../components/ui/Modal'
import AiChat from '../../components/ui/AiChat'
import AssigneePicker from '../../components/ui/AssigneePicker'
import { genId } from '../../lib/util'
import { downloadCsv, csvDate } from '../../lib/csv'
import { aiEstimate, aiPriority, aiProgress, aiSubtasks, aiSubtaskHours } from '../../lib/ai'
import { recordTechDebtContribution } from '../../lib/bragfile'
import { notifyAssignment, notifyTechDebtCompleted } from '../../lib/org'
import {
  computePercentComplete,
  deleteTechDebtItem,
  isOverdue,
  priorityRank,
  saveTechDebtItem,
  subtaskEffortTotal,
  subtaskHoursTotal,
  subtaskWeight,
  useTechDebt,
  HISTORY_WINDOW_MS,
  PRIORITIES,
  SUBTASK_AREAS,
  type HistoryEvent,
  type Note,
  type SubTask,
  type SubTaskArea,
  type TechDebtItem,
  type TechDebtPriority,
  type WorkSession,
} from '../../lib/techdebt'

/**
 * Tech Debt worklist. Add items (Claude can draft a summary + estimate effort in
 * hours), claim one to your queue, log what you did (Claude estimates the % of
 * the original effort you completed), then return it to the backlog or complete
 * it. Multiple people can contribute to one item; each stint is recorded and
 * the full 2-year history is viewable. Completing/advancing an item also drops
 * a contribution into the working user's Brag File.
 */

const STATUS_BADGE: Record<string, string> = {
  Open: 'hh-badge-info',
  'In Progress': 'hh-badge-warning',
  Done: 'hh-badge-success',
}
const fmt = (iso?: string) => (iso ? new Date(iso).toLocaleString() : '')
const first = (name: string) => name.split(/\s+/)[0]
const now = () => new Date().toISOString()
const estLabel = (it: TechDebtItem) => {
  if (it.estimateLow == null || it.estimateHigh == null) return ''
  return it.estimateLow === it.estimateHigh ? `${it.estimateLow}h` : `${it.estimateLow}–${it.estimateHigh}h`
}
const AREA_BADGE: Record<SubTaskArea, string> = {
  Firewall: 'hh-badge-info',
  Identity: 'hh-badge-warning',
  DLP: 'hh-badge-neutral',
  Vulnerabilities: 'hh-badge-danger',
  Other: 'hh-badge-neutral',
}
const subDone = (it: TechDebtItem) => (it.subtasks ?? []).filter((s) => s.done).length
const quarterOf = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-Q${Math.floor(d.getMonth() / 3) + 1}` }
const HISTORY_DOT: Record<string, string> = {
  created: 'var(--hh-mid)', estimated: 'var(--hh-violet)', claimed: 'var(--hh-frost)',
  completed: 'var(--hh-mint)', reopened: 'var(--hh-amber)', returned: 'var(--hh-coral)', note: 'var(--hh-mid)',
}
/** Remaining estimated hours for an item (mid-estimate × unfinished fraction). */
const hoursLeft = (it: TechDebtItem): number => {
  if (it.status === 'Done' || it.estimateLow == null || it.estimateHigh == null) return 0
  const mid = (it.estimateLow + it.estimateHigh) / 2
  return mid * (1 - Math.min(100, Math.max(0, it.percentComplete)) / 100)
}

/** Distinct display names of everyone who worked an item (sessions + task completers). */
const contributorNames = (it: TechDebtItem): string[] => {
  const names = new Set<string>()
  for (const s of it.sessions) if (s.byName) names.add(s.byName)
  for (const s of it.subtasks ?? []) if (s.done && s.doneByName) names.add(s.doneByName)
  return [...names]
}

const PRIORITY_BADGE: Record<TechDebtPriority, string> = {
  Critical: 'hh-badge-danger',
  High: 'hh-badge-warning',
  Medium: 'hh-badge-info',
  Low: 'hh-badge-neutral',
}
const fmtDay = (iso?: string) => (iso ? new Date(iso).toLocaleDateString() : '')

/** Derive a subtasked item's status + % from its subtasks. No-op for itemless. */
function applySubtaskStatus(it: TechDebtItem) {
  const subs = it.subtasks ?? []
  if (!subs.length) return
  const allDone = subs.every((s) => s.done)
  const active = subs.some((s) => s.claimedBy || s.done)
  it.status = allDone ? 'Done' : active ? 'In Progress' : 'Open'
  it.closedAt = allDone ? (it.closedAt ?? now()) : undefined
  it.percentComplete = computePercentComplete(it)
  // Subtasked items are claimed per-task; clear any stale item-level claim.
  it.claimedBy = undefined; it.claimedByName = undefined; it.claimedAt = undefined
}

function Bar({ pct }: { pct: number }) {
  return (
    <div style={{ height: 6, borderRadius: 4, background: 'var(--hh-border-light)', overflow: 'hidden', minWidth: 80 }}>
      <div style={{ width: `${Math.max(0, Math.min(100, pct))}%`, height: '100%', background: pct >= 100 ? 'var(--hh-mint, #38a169)' : 'var(--hh-frost, #4a90d9)' }} />
    </div>
  )
}

export default function TeamWorklist() {
  const { items, isPending, isError } = useTechDebt()
  const qc = useQueryClient()
  const { data: user } = useCurrentUser()
  const toast = useToast()
  const me = user?.email ?? 'local-user'
  // Assignee emails come from the org picker (lowercased); compare case-insensitively.
  const meLower = me.toLowerCase()
  const myName = user?.name ?? me

  const [search, setSearch] = useState('')
  const [mineOnly, setMineOnly] = useState(false)
  const [showCompleted, setShowCompleted] = useState(false)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [working, setWorking] = useState<TechDebtItem | null>(null)

  // Apply a mutator to one item and persist its record. Returns whether the save
  // succeeded. % complete is set by the workflow that changes session progress
  // (release); other mutations (claim/note/reopen) leave it untouched.
  const mutate = async (id: string, fn: (it: TechDebtItem) => void): Promise<boolean> => {
    const cur = items.find((x) => x.id === id)
    if (!cur) return false
    const next = structuredClone(cur)
    fn(next)
    try {
      await saveTechDebtItem(qc, next)
      return true
    } catch {
      toast('Save failed (temporary) — try again')
      return false
    }
  }
  const hist = (it: TechDebtItem, kind: HistoryEvent['kind'], detail?: string) =>
    it.history.push({ id: genId(), at: now(), by: me, byName: myName, kind, detail })

  const claim = (id: string) =>
    mutate(id, (it) => {
      it.status = 'In Progress'
      it.claimedBy = me
      it.claimedByName = myName
      it.claimedAt = now()
      it.sessions.push({ id: genId(), by: me, byName: myName, claimedAt: now(), workLog: '', percentOfEstimate: 0, startPercent: computePercentComplete(it), outcome: 'in-progress' })
      hist(it, 'claimed')
    })

  // ---- Per-subtask workflow: anyone can pick up (claim) an individual task,
  // then log work to complete just that task. The item's status + % derive from
  // its subtasks (applySubtaskStatus); the item auto-completes when all are done.
  const claimSubtask = (id: string, subId: string) =>
    mutate(id, (it) => {
      const st = it.subtasks.find((s) => s.id === subId)
      if (!st || st.done || st.claimedBy) return
      st.claimedBy = me; st.claimedByName = myName; st.claimedAt = now()
      applySubtaskStatus(it)
      hist(it, 'claimed', st.title)
    })

  const releaseSubtask = (id: string, subId: string) =>
    mutate(id, (it) => {
      const st = it.subtasks.find((s) => s.id === subId)
      if (!st || st.claimedBy !== me) return
      st.claimedBy = undefined; st.claimedByName = undefined; st.claimedAt = undefined
      applySubtaskStatus(it)
      hist(it, 'returned', st.title)
    })

  const reopenSubtask = (id: string, subId: string) =>
    mutate(id, (it) => {
      const st = it.subtasks.find((s) => s.id === subId)
      if (!st || !st.done) return
      st.done = false; st.doneBy = undefined; st.doneByName = undefined; st.doneAt = undefined; st.workLog = undefined
      applySubtaskStatus(it)
      hist(it, 'reopened', st.title)
    })

  // Complete just this subtask: mark done, record the work log, credit the user
  // a session worth this subtask's share of total effort (→ their Brag File).
  const completeSubtask = async (id: string, subId: string, workLog: string): Promise<boolean> => {
    let released: WorkSession | null = null
    let stTitle = ''
    let completed: { title: string; contributors: string[] } | null = null
    const ok = await mutate(id, (it) => {
      const st = it.subtasks.find((s) => s.id === subId)
      if (!st || st.done) return
      stTitle = st.title
      const total = subtaskEffortTotal(it.subtasks)
      const share = total > 0 ? Math.round((subtaskWeight(st) / total) * 100) : 0
      const claimedAt = st.claimedAt ?? now()
      st.done = true; st.doneBy = me; st.doneByName = myName; st.doneAt = now(); st.workLog = workLog
      st.claimedBy = undefined; st.claimedByName = undefined; st.claimedAt = undefined
      const session: WorkSession = { id: genId(), by: me, byName: myName, claimedAt, releasedAt: now(), workLog, percentOfEstimate: share, outcome: 'completed' }
      it.sessions.push(session)
      released = structuredClone(session)
      applySubtaskStatus(it)
      hist(it, 'completed', st.title)
      // Completing the LAST task finishes the item — celebrate in the channel.
      if (it.status === 'Done') completed = { title: it.title, contributors: contributorNames(it) }
    })
    if (!ok) return false // save failed — keep the modal + work log so they can retry
    if (completed) notifyTechDebtCompleted(completed).catch(() => {})
    if (released) {
      try {
        await recordTechDebtContribution(me, myName, { id, title: items.find((x) => x.id === id)?.title ?? '' }, released, stTitle)
        qc.invalidateQueries({ queryKey: ['brag', me.toLowerCase()] })
      } catch {
        toast('Saved. (Couldn’t update your Brag File just now.)')
      }
    }
    return true
  }

  const reopen = (id: string) =>
    mutate(id, (it) => {
      it.status = it.claimedBy ? 'In Progress' : 'Open'
      it.closedAt = undefined
      hist(it, 'reopened')
    })

  const addNote = (id: string, text: string) =>
    mutate(id, (it) => {
      it.notes.push({ id: genId(), at: now(), by: me, byName: myName, text })
      hist(it, 'note')
    })

  const addSubtaskNote = (id: string, subId: string, text: string) =>
    mutate(id, (it) => {
      const st = it.subtasks.find((s) => s.id === subId)
      if (!st) return
      ;(st.notes ??= []).push({ id: genId(), at: now(), by: me, byName: myName, text })
      hist(it, 'note', `on task “${st.title}”`)
    })

  const del = (id: string) => deleteTechDebtItem(qc, id).catch(() => toast('Delete failed — try again'))

  // Release the current stint: log work, record the AI %, set outcome, then
  // add the contribution to the working user's own brag file.
  const release = async (item: TechDebtItem, workLog: string, percent: number, rationale: string, outcome: 'returned' | 'completed') => {
    let released: WorkSession | null = null
    let completed: { title: string; contributors: string[] } | null = null
    const ok = await mutate(item.id, (it) => {
      // Only ever edit MY own in-progress session; synthesize one if missing
      // (e.g. a legacy/migrated item that predates the session model) so we
      // never overwrite or misattribute someone else's session.
      let open = [...it.sessions].reverse().find((s) => s.outcome === 'in-progress' && s.by === me)
      if (!open) {
        open = { id: genId(), by: me, byName: myName, claimedAt: it.claimedAt ?? now(), workLog: '', percentOfEstimate: 0, startPercent: computePercentComplete(it), outcome: 'in-progress' }
        it.sessions.push(open)
      }
      const hasSubs = (it.subtasks?.length ?? 0) > 0
      // Completing auto-checks any still-open subtasks so the checklist matches
      // the Done state (and credits the finisher for wrapping them up).
      if (outcome === 'completed' && hasSubs) {
        for (const s of it.subtasks) {
          if (!s.done) { s.done = true; s.doneBy = me; s.doneByName = myName; s.doneAt = now() }
        }
      }
      open.workLog = workLog
      // Subtask-driven items credit the stint with the % it advanced the checklist
      // (now − at-claim); others use the AI/manual per-session estimate.
      open.percentOfEstimate = hasSubs ? Math.max(0, computePercentComplete(it) - (open.startPercent ?? 0)) : percent
      open.aiRationale = hasSubs ? '' : rationale
      open.releasedAt = now()
      open.outcome = outcome
      released = structuredClone(open)
      it.claimedBy = undefined
      it.claimedByName = undefined
      it.claimedAt = undefined
      if (outcome === 'completed') {
        it.status = 'Done'
        it.closedAt = now()
        hist(it, 'completed', `${Math.round(open.percentOfEstimate)}% this session`)
        completed = { title: it.title, contributors: contributorNames(it) }
      } else {
        it.status = 'Open'
        hist(it, 'returned', `${Math.round(open.percentOfEstimate)}% this session`)
      }
      it.percentComplete = computePercentComplete(it)
    })
    if (!ok) return // save failed — keep the modal + work log so they can retry
    if (completed) notifyTechDebtCompleted(completed).catch(() => {})
    if (released) {
      try {
        await recordTechDebtContribution(me, myName, { id: item.id, title: item.title }, released)
        // Brag page keys its query on the lowercased email — match it so the
        // auto-added contribution shows without a manual refresh.
        qc.invalidateQueries({ queryKey: ['brag', me.toLowerCase()] })
      } catch {
        // Brag write is best-effort — the item change already saved.
        toast('Saved. (Couldn’t update your Brag File just now.)')
      }
    }
    setWorking(null)
  }

  const create = async (fields: { title: string; description: string; summary: string; estLow?: number; estHigh?: number; estRationale?: string; priority: TechDebtPriority; priorityRationale?: string; dueDate?: string; assignee?: string; assigneeName?: string; subtasks?: SubTask[] }) => {
    const subtasks = fields.subtasks ?? []
    // With subtasks, the item estimate IS the sum of their real hours (a more
    // defensible number than estimating the whole blob at once). Only counts
    // subtasks that were actually estimated — unestimated ones don't fabricate hours.
    const subHours = subtaskHoursTotal(subtasks)
    const subTotal = subtasks.length && subHours > 0 ? Math.round(subHours) : undefined
    const item: TechDebtItem = {
      id: genId(),
      title: fields.title,
      description: fields.description,
      summary: fields.summary,
      estimateLow: subTotal ?? fields.estLow,
      estimateHigh: subTotal ?? fields.estHigh,
      estimateRationale: subtasks.length ? 'Sum of subtask estimates' : fields.estRationale,
      priority: fields.priority,
      priorityRationale: fields.priorityRationale,
      dueDate: fields.dueDate,
      assignee: fields.assignee,
      assigneeName: fields.assigneeName,
      status: 'Open',
      percentComplete: 0,
      subtasks,
      sessions: [],
      notes: [],
      history: [{ id: genId(), at: now(), by: me, byName: myName, kind: 'created' }],
      createdBy: me,
      createdByName: myName,
      createdAt: now(),
    }
    const eLow = item.estimateLow, eHigh = item.estimateHigh
    if (eLow != null) item.history.push({ id: genId(), at: now(), by: me, byName: myName, kind: 'estimated', detail: eLow === eHigh ? `${eLow}h` : `${eLow}–${eHigh}h` })
    try {
      await saveTechDebtItem(qc, item)
      setAdding(false)
      toast('Added to Tech Debt')
      // Notify anyone assigned at creation (item owner + per-task assignees).
      if (item.assignee && item.assignee.toLowerCase() !== meLower) notify(item.assignee, item.title)
      for (const s of subtasks) if (s.assignee && s.assignee.toLowerCase() !== meLower) notify(s.assignee, item.title, s.title)
    } catch {
      toast('Save failed (temporary) — try again')
    }
  }

  // Best-effort assignment notification (Teams + email to the assignee).
  const notify = (to?: string, itemTitle?: string, taskTitle?: string) => {
    if (!to) return
    notifyAssignment({ to, itemTitle: itemTitle ?? '', taskTitle, assignerName: myName }).catch(() => {})
  }

  const setItemAssignee = async (id: string, email: string, name: string) => {
    const ok = await mutate(id, (it) => { it.assignee = email || undefined; it.assigneeName = email ? name : undefined })
    if (ok && email && email.toLowerCase() !== meLower) notify(email, items.find((x) => x.id === id)?.title)
  }
  const setItemPriority = (id: string, priority: TechDebtPriority) => mutate(id, (it) => { it.priority = priority })
  const setItemDue = (id: string, dueDate: string) => mutate(id, (it) => { it.dueDate = dueDate || undefined })
  const setSubAssignee = async (id: string, subId: string, email: string, name: string) => {
    const ok = await mutate(id, (it) => {
      const st = it.subtasks.find((s) => s.id === subId)
      if (st) { st.assignee = email || undefined; st.assigneeName = email ? name : undefined }
    })
    if (ok && email && email.toLowerCase() !== meLower) {
      const it = items.find((x) => x.id === id)
      notify(email, it?.title, it?.subtasks.find((s) => s.id === subId)?.title)
    }
  }

  // Append tasks to an existing item. Converting an itemless item switches it to
  // subtask-driven progress; close any open item-level stint so it isn't orphaned,
  // and set the estimate to the summed task hours (matching create()).
  const addSubtasks = async (id: string, newSubs: SubTask[]): Promise<boolean> => {
    const ok = await mutate(id, (it) => {
      if ((it.subtasks?.length ?? 0) === 0) {
        for (const s of it.sessions) if (s.outcome === 'in-progress') { s.outcome = 'returned'; s.releasedAt = now() }
      }
      it.subtasks = [...(it.subtasks ?? []), ...newSubs]
      const hrs = subtaskHoursTotal(it.subtasks)
      if (hrs > 0) { it.estimateLow = Math.round(hrs); it.estimateHigh = Math.round(hrs); it.estimateRationale = 'Sum of subtask estimates' }
      applySubtaskStatus(it)
      hist(it, 'note', `Added ${newSubs.length} task${newSubs.length === 1 ? '' : 's'}`)
    })
    if (ok) {
      const it = items.find((x) => x.id === id)
      for (const s of newSubs) if (s.assignee && s.assignee.toLowerCase() !== meLower) notify(s.assignee, it?.title, s.title)
    }
    return ok
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return items.filter((it) => {
      if (mineOnly && it.claimedBy !== me && it.createdBy !== me && it.assignee?.toLowerCase() !== meLower && !(it.subtasks ?? []).some((s) => s.claimedBy === me || s.assignee?.toLowerCase() === meLower)) return false
      if (!q) return true
      return it.title.toLowerCase().includes(q) || (it.description ?? '').toLowerCase().includes(q) || (it.summary ?? '').toLowerCase().includes(q)
    })
  }, [items, search, mineOnly, me])

  // Debt ranked by priority, then soonest due, then oldest — most urgent first.
  const byUrgency = (a: TechDebtItem, b: TechDebtItem) =>
    priorityRank[a.priority] - priorityRank[b.priority] ||
    (a.dueDate ? Date.parse(a.dueDate) : Infinity) - (b.dueDate ? Date.parse(b.dueDate) : Infinity) ||
    a.createdAt.localeCompare(b.createdAt)
  const debt = filtered.filter((i) => i.status === 'Open').sort(byUrgency)
  const assigned = filtered.filter((i) => i.status === 'In Progress').sort(byUrgency)
  const completed = filtered.filter((i) => i.status === 'Done')

  const exportCsv = () =>
    downloadCsv(
      `tech-debt-${csvDate()}.csv`,
      ['Title', 'Priority', 'Due', 'Owner', 'Status', '% complete', 'Estimate (h)', 'Subtasks', 'Claimed by', 'Sessions', 'Created by', 'Created', 'Closed'],
      filtered.map((i) => [
        i.title,
        i.priority,
        i.dueDate ? fmtDay(i.dueDate) : '',
        i.assigneeName ?? i.assignee ?? '',
        i.status,
        i.percentComplete,
        estLabel(i),
        i.subtasks.length ? `${subDone(i)}/${i.subtasks.length}` : '',
        i.claimedByName ?? '',
        i.sessions.length,
        i.createdByName,
        fmt(i.createdAt),
        fmt(i.closedAt),
      ]),
    )

  if (isError)
    return (
      <div className="hh-state">
        <p>Couldn’t load Tech Debt (temporary). Refresh to retry.</p>
      </div>
    )

  const card = (it: TechDebtItem) => {
    const open = expanded === it.id
    const mine = it.claimedBy === me
    const hasSubs = it.subtasks.length > 0
    return (
      <div key={it.id} className="hh-card" style={{ marginBottom: 10 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
          <button
            onClick={() => setExpanded(open ? null : it.id)}
            aria-label={open ? 'Collapse' : 'Expand'}
            title={open ? 'Collapse' : 'Expand'}
            style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--hh-mid)', padding: 0, marginTop: 1, display: 'flex', flexShrink: 0 }}
          >
            {open ? <ChevronDown size={18} strokeWidth={1.5} /> : <ChevronRight size={18} strokeWidth={1.5} />}
          </button>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className={`hh-badge ${PRIORITY_BADGE[it.priority]}`}>{it.priority}</span>
              <span className={`hh-badge ${STATUS_BADGE[it.status]}`}>{it.status}</span>
              <strong>{it.title}</strong>
              {estLabel(it) && <span style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>⏱ {estLabel(it)}</span>}
              {it.dueDate && <span style={{ fontSize: 11, fontWeight: isOverdue(it) ? 700 : 400, color: isOverdue(it) ? 'var(--hh-danger-strong)' : 'var(--hh-text-light)' }}>📅 {fmtDay(it.dueDate)}{isOverdue(it) ? ' · overdue' : ''}</span>}
              {it.assigneeName && <span style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>👤 {first(it.assigneeName)}</span>}
              {it.claimedByName && it.status === 'In Progress' && (
                <span style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>· {mine ? 'you' : first(it.claimedByName)} working it</span>
              )}
              {it.subtasks.length > 0 && <span style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>🗒 {subDone(it)}/{it.subtasks.length}</span>}
              {it.notes.length > 0 && <span style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>💬 {it.notes.length}</span>}
            </div>
            {it.summary && <div style={{ fontSize: 13, marginTop: 4 }}>{it.summary}</div>}
            {it.description && <div style={{ fontSize: 13, color: 'var(--hh-text-light)', marginTop: 3 }}>{it.description}</div>}
            {(it.percentComplete > 0 || it.sessions.length > 0 || it.subtasks.length > 0) && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6 }}>
                <Bar pct={it.percentComplete} />
                <span style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>{it.percentComplete}% complete</span>
                {it.subtasks.length > 0 && <span style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>· {subDone(it)}/{it.subtasks.length} subtasks</span>}
                {it.sessions.length > 0 && <span style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>· {it.sessions.length} session{it.sessions.length === 1 ? '' : 's'}</span>}
              </div>
            )}
            <div style={{ fontSize: 11, color: 'var(--hh-text-light)', marginTop: 4 }}>added by {first(it.createdByName)} · {fmt(it.createdAt)}</div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {/* Item-level claim/log/reopen apply only to itemless items; subtasked
                items are claimed & completed per-task inside Details. */}
            {!hasSubs && it.status === 'Open' && (
              <button className="hh-btn hh-btn-sm hh-btn-primary" onClick={() => claim(it.id)}>Claim</button>
            )}
            {!hasSubs && it.status === 'In Progress' && mine && (
              <button className="hh-btn hh-btn-sm hh-btn-primary" onClick={() => setWorking(it)}>Log work…</button>
            )}
            {!hasSubs && it.status === 'Done' && (
              <button className="hh-btn hh-btn-sm" onClick={() => reopen(it.id)}>↺ Reopen</button>
            )}
          </div>
        </div>
        {open && (
          <DetailPanel
            item={it}
            me={me}
            onAddNote={(t) => addNote(it.id, t)}
            onAddSubtaskNote={(subId, t) => addSubtaskNote(it.id, subId, t)}
            onClaimSubtask={(subId) => claimSubtask(it.id, subId)}
            onReleaseSubtask={(subId) => releaseSubtask(it.id, subId)}
            onCompleteSubtask={(subId, log) => completeSubtask(it.id, subId, log)} // returns Promise<boolean>
            onReopenSubtask={(subId) => reopenSubtask(it.id, subId)}
            onSetItemAssignee={(email, name) => setItemAssignee(it.id, email, name)}
            onSetItemPriority={(p) => setItemPriority(it.id, p)}
            onSetItemDue={(d) => setItemDue(it.id, d)}
            onSetSubAssignee={(subId, email, name) => setSubAssignee(it.id, subId, email, name)}
            onAddSubtasks={(subs) => addSubtasks(it.id, subs)}
            onDelete={() => { if (confirm('Delete this item and its history?')) del(it.id) }}
          />
        )}
      </div>
    )
  }

  const section = (label: string, list: TechDebtItem[], emptyHint?: string) => (
    <div style={{ marginBottom: 18 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '4px 0 10px' }}>
        <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 11, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', color: 'var(--hh-mid)' }}>{label}</span>
        <span className="hh-badge hh-badge-neutral">{list.length}</span>
        <span style={{ flex: 1, height: 1, background: 'var(--hh-border)' }} />
      </div>
      {list.length === 0 ? (
        <div style={{ fontSize: 12, color: 'var(--hh-text-light)', padding: '2px 0 8px' }}>{emptyHint ?? 'Nothing here.'}</div>
      ) : (
        list.map(card)
      )}
    </div>
  )

  return (
    <div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
        <button className="hh-btn hh-btn-primary" onClick={() => setAdding(true)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Plus size={14} strokeWidth={1.5} /> New item</button>
        <input className="hh-input" style={{ flex: '1 1 220px', minWidth: 160 }} placeholder="Search tech debt…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
          <input type="checkbox" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} /> Mine only
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
          <input type="checkbox" checked={showCompleted} onChange={(e) => setShowCompleted(e.target.checked)} /> Show completed
        </label>
        <button className="hh-btn" onClick={exportCsv} disabled={filtered.length === 0}>Export CSV</button>
      </div>

      {!isPending && items.length > 0 && (() => {
        const openN = items.filter((i) => i.status === 'Open').length
        const inProg = items.filter((i) => i.status === 'In Progress').length
        const critHigh = items.filter((i) => i.status !== 'Done' && (i.priority === 'Critical' || i.priority === 'High')).length
        const hrsLeft = Math.round(items.reduce((n, i) => n + hoursLeft(i), 0))
        const curQ = quarterOf(now())
        const doneQ = items.filter((i) => i.status === 'Done' && i.closedAt && quarterOf(i.closedAt) === curQ).length
        const kpi = (label: string, value: number, color: string, accent?: string) => (
          <div className="hh-card" style={{ padding: '13px 15px', borderLeft: accent ? `3px solid ${accent}` : undefined }}>
            <div style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 10, fontWeight: 600, letterSpacing: 1, textTransform: 'uppercase', color: 'var(--hh-mid)' }}>{label}</div>
            <div style={{ fontFamily: 'var(--hh-font-accent)', fontSize: 26, fontWeight: 700, color, marginTop: 2 }}>{value}</div>
          </div>
        )
        return (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12, marginBottom: 16 }}>
            {kpi('Open', openN, 'var(--hh-dark)')}
            {kpi('Critical / high', critHigh, 'var(--hh-danger-ink)', 'var(--hh-danger)')}
            {kpi('In progress', inProg, 'var(--hh-frost-ink)')}
            {kpi('Est. hrs left', hrsLeft, 'var(--hh-dark)')}
            {kpi('Done this Q', doneQ, 'var(--hh-mint-ink)')}
          </div>
        )
      })()}

      {isPending ? (
        <div className="hh-state">
          <div className="hh-spinner" />
          <span>Loading tech debt…</span>
        </div>
      ) : (
        <>
          {section('Debt', debt, 'No open debt — nice.')}
          {section('Assigned', assigned, 'Nobody is actively working an item.')}
          {showCompleted && section('Completed', completed, 'No completed items yet.')}
        </>
      )}

      {adding && <NewItemModal onClose={() => setAdding(false)} onCreate={create} />}
      {working && <WorkModal item={working} onClose={() => setWorking(null)} onRelease={release} />}
    </div>
  )
}

/* ---------- Detail / history panel ---------- */
function DetailPanel({ item, me, onAddNote, onAddSubtaskNote, onClaimSubtask, onReleaseSubtask, onCompleteSubtask, onReopenSubtask, onSetItemAssignee, onSetItemPriority, onSetItemDue, onSetSubAssignee, onAddSubtasks, onDelete }: { item: TechDebtItem; me: string; onAddNote: (t: string) => void; onAddSubtaskNote: (subId: string, t: string) => void; onClaimSubtask: (subId: string) => void; onReleaseSubtask: (subId: string) => void; onCompleteSubtask: (subId: string, workLog: string) => Promise<boolean>; onReopenSubtask: (subId: string) => void; onSetItemAssignee: (email: string, name: string) => void; onSetItemPriority: (p: TechDebtPriority) => void; onSetItemDue: (d: string) => void; onSetSubAssignee: (subId: string, email: string, name: string) => void; onAddSubtasks: (subs: SubTask[]) => Promise<boolean>; onDelete: () => void }) {
  const [note, setNote] = useState('')
  const [allHistory, setAllHistory] = useState(false)
  const [completing, setCompleting] = useState<SubTask | null>(null)
  const [addingTasks, setAddingTasks] = useState(false)
  const cutoff = Date.now() - HISTORY_WINDOW_MS
  const events = [...item.history].sort((a, b) => b.at.localeCompare(a.at)).filter((e) => allHistory || new Date(e.at).getTime() >= cutoff)

  const pill: React.CSSProperties = { background: 'var(--surface)', border: '1px solid var(--hh-border)', borderRadius: 8, padding: '6px 11px', display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--hh-text-light)' }
  const sectionLabel: React.CSSProperties = { fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1, color: 'var(--hh-mid)' }
  const aiLine: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--hh-text-light)' }

  return (
    <div style={{ marginTop: 12, background: 'var(--hh-frost-50)', border: '1px solid var(--hh-border-blue)', borderRadius: 12, padding: '16px 20px' }}>
      {/* Editable meta bar */}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
        <label style={pill}>Priority
          <select className="hh-select" style={{ width: 'auto' }} value={item.priority} onChange={(e) => onSetItemPriority(e.target.value as TechDebtPriority)}>
            {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
        <label style={pill}><Calendar size={13} strokeWidth={1.5} /> Due
          <input type="date" className="hh-input" style={{ width: 'auto' }} value={item.dueDate ? item.dueDate.slice(0, 10) : ''} onChange={(e) => onSetItemDue(e.target.value)} />
        </label>
        <label style={pill}>Owner
          <AssigneePicker value={item.assignee} onChange={(email, name) => onSetItemAssignee(email, name)} style={{ width: 'auto' }} />
        </label>
        <span style={{ flex: 1 }} />
        <span style={{ fontSize: 11, color: 'var(--hh-mid)' }}>added by {first(item.createdByName)} · {fmt(item.createdAt)}</span>
      </div>
      {(item.priorityRationale || item.estimateRationale) && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3, marginBottom: 12 }}>
          {item.priorityRationale && <div style={aiLine}><Sparkles size={12} strokeWidth={1.5} style={{ color: 'var(--hh-violet)' }} /> Priority: {item.priorityRationale}</div>}
          {item.estimateRationale && <div style={aiLine}><Sparkles size={12} strokeWidth={1.5} style={{ color: 'var(--hh-violet)' }} /> Estimate: {item.estimateRationale}</div>}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr', gap: 24 }}>
        {/* LEFT — tasks, sessions, notes */}
        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <span style={sectionLabel}>{item.subtasks.length > 0 ? `Tasks — ${subDone(item)}/${item.subtasks.length} · ${item.percentComplete}% effort-weighted` : 'Tasks'}</span>
            <span style={{ flex: 1 }} />
            <button className="hh-btn hh-btn-sm" onClick={() => setAddingTasks(true)} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Plus size={13} strokeWidth={1.5} /> Add task{item.subtasks.length === 0 ? 's' : ''}</button>
          </div>
          {item.subtasks.length === 0 && (
            <div style={{ fontSize: 12, color: 'var(--hh-text-light)', marginBottom: 6 }}>No tasks — this whole item is the unit of work. Add tasks to split it into effort-weighted pieces people can claim individually.</div>
          )}
          {item.subtasks.map((s) => {
            const mineSub = s.claimedBy === me
            const Icon = s.done ? CheckCircle2 : s.claimedBy ? Wrench : Circle
            const iconColor = s.done ? 'var(--hh-mint)' : s.claimedBy ? 'var(--hh-frost)' : 'var(--hh-border)'
            return (
              <div key={s.id} style={{ marginBottom: 6, background: 'var(--surface)', border: `1px solid ${s.claimedBy && !s.done ? 'var(--hh-frost-200)' : 'var(--hh-border-light)'}`, borderRadius: 9, padding: '8px 12px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <Icon size={15} strokeWidth={1.5} style={{ color: iconColor, flexShrink: 0 }} />
                <span style={{ minWidth: 0, flex: 1 }}>
                  <span style={{ textDecoration: s.done ? 'line-through' : 'none', color: s.done ? 'var(--hh-text-light)' : 'var(--hh-text)' }}>{s.title}</span>
                  {s.area && <span className={`hh-badge ${AREA_BADGE[s.area]}`} style={{ marginLeft: 6 }}>{s.area}</span>}
                  {s.hours != null && s.hours > 0 && <span style={{ fontSize: 11, color: 'var(--hh-text-light)', marginLeft: 6 }}>~{s.hours}h</span>}
                  {(s.assigneeName || s.assignee) && <span style={{ fontSize: 11, color: 'var(--hh-text-light)', marginLeft: 6 }}>· 👤 {first(s.assigneeName || s.assignee || '')}</span>}
                  {s.done
                    ? s.doneByName && <span style={{ fontSize: 11, color: 'var(--hh-text-light)', marginLeft: 6 }}>· ✓ {first(s.doneByName)}</span>
                    : s.claimedBy && <span style={{ fontSize: 11, color: 'var(--hh-text-light)', marginLeft: 6 }}>· {mineSub ? 'you working it' : `${first(s.claimedByName || s.claimedBy)} working it`}</span>}
                </span>
                <span style={{ display: 'flex', gap: 4, flexShrink: 0, alignItems: 'center' }}>
                  {!s.done && <AssigneePicker value={s.assignee} onChange={(email, name) => onSetSubAssignee(s.id, email, name)} style={{ maxWidth: 130, fontSize: 12 }} />}
                  {s.done ? (
                    <button className="hh-btn hh-btn-sm" onClick={() => onReopenSubtask(s.id)}>↺</button>
                  ) : s.claimedBy ? (
                    mineSub && (
                      <>
                        <button className="hh-btn hh-btn-sm hh-btn-success" onClick={() => setCompleting(s)}>Log work ✓</button>
                        <button className="hh-btn hh-btn-sm" onClick={() => onReleaseSubtask(s.id)}>Release</button>
                      </>
                    )
                  ) : (
                    <button className="hh-btn hh-btn-sm hh-btn-primary" onClick={() => onClaimSubtask(s.id)}>Claim</button>
                  )}
                </span>
                </div>
                <SubtaskNotes notes={s.notes ?? []} onAdd={(t) => onAddSubtaskNote(s.id, t)} />
              </div>
            )
          })}

          {item.sessions.length > 0 && (
            <div style={{ marginTop: 14 }}>
              <div style={{ ...sectionLabel, marginBottom: 6 }}>Work sessions</div>
              {item.sessions.map((s) => (
                <div key={s.id} style={{ fontSize: 13, marginBottom: 6, paddingLeft: 10, borderLeft: `2px solid ${s.outcome === 'in-progress' ? 'var(--hh-frost)' : 'var(--hh-border)'}` }}>
                  <div style={{ color: 'var(--hh-text-light)', fontSize: 11 }}>
                    {first(s.byName || s.by)} · {fmt(s.claimedAt)}{s.releasedAt ? ` → ${fmt(s.releasedAt)}` : ' · in progress'} · {s.outcome} · {Math.round(s.percentOfEstimate)}% of estimate
                  </div>
                  {s.workLog && <div>{s.workLog}</div>}
                  {s.aiRationale && <div style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>🤖 {s.aiRationale}</div>}
                </div>
              ))}
            </div>
          )}

          <div style={{ marginTop: 14 }}>
            <div style={{ ...sectionLabel, marginBottom: 6 }}>Notes</div>
            {item.notes.map((n) => (
              <div key={n.id} style={{ fontSize: 13, marginBottom: 6 }}>
                <span style={{ color: 'var(--hh-text-light)', fontSize: 11 }}>{first(n.byName || n.by)} · {fmt(n.at)}</span>
                <div>{n.text}</div>
              </div>
            ))}
            <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
              <input className="hh-input" placeholder="Add a note…" value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && note.trim()) { onAddNote(note.trim()); setNote('') } }} />
              <button className="hh-btn hh-btn-sm" onClick={() => { if (note.trim()) { onAddNote(note.trim()); setNote('') } }}>Add note</button>
            </div>
          </div>
        </div>

        {/* RIGHT — Brag callout + history timeline + delete */}
        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', gap: 8, background: 'var(--hh-mint-50)', borderLeft: '4px solid var(--hh-mint)', borderRadius: 8, padding: '10px 12px', fontSize: 12, color: 'var(--hh-mint-ink)', marginBottom: 14 }}>
            <Trophy size={15} strokeWidth={1.5} style={{ flexShrink: 0 }} /> Completing your claimed task logs to your Brag File, weighted by effort finished.
          </div>
          <div style={{ ...sectionLabel, marginBottom: 8 }}>History{!allHistory ? ' · last 2 years' : ''}</div>
          <div style={{ borderLeft: '1px solid var(--hh-border)', paddingLeft: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {events.map((e) => (
              <div key={e.id} style={{ position: 'relative', fontSize: 12, color: 'var(--hh-text-light)' }}>
                <span style={{ position: 'absolute', left: -17, top: 4, width: 8, height: 8, borderRadius: 999, background: HISTORY_DOT[e.kind] ?? 'var(--hh-mid)' }} />
                <span style={{ color: 'var(--hh-text)' }}>{first(e.byName || e.by)}</span> {e.kind}{e.detail ? ` · ${e.detail}` : ''}
                <div style={{ fontSize: 11, color: 'var(--hh-mid)' }}>{fmt(e.at)}</div>
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12 }}>
            {item.history.some((e) => new Date(e.at).getTime() < cutoff) ? (
              <button className="hh-btn hh-btn-sm" onClick={() => setAllHistory((v) => !v)}>{allHistory ? 'Show recent only' : 'Show full history'}</button>
            ) : <span />}
            <button className="hh-btn hh-btn-sm hh-btn-danger" onClick={onDelete}>Delete</button>
          </div>
        </div>
      </div>

      {addingTasks && (
        <AddSubtaskModal item={item} onClose={() => setAddingTasks(false)} onAdd={onAddSubtasks} />
      )}
      {completing && (
        <SubtaskWorkModal
          sub={completing}
          onClose={() => setCompleting(null)}
          onComplete={(log) => onCompleteSubtask(completing.id, log)}
        />
      )}
    </div>
  )
}

/* ---------- Per-subtask notes (threaded, collapsible under each task) ---------- */
function SubtaskNotes({ notes, onAdd }: { notes: Note[]; onAdd: (text: string) => void }) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const submit = () => { const t = draft.trim(); if (t) { onAdd(t); setDraft('') } }
  return (
    <div style={{ marginTop: 6, paddingLeft: 23 }}>
      <button
        onClick={() => setOpen((o) => !o)}
        style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: 0, fontSize: 11, color: 'var(--hh-text-light)', display: 'inline-flex', alignItems: 'center', gap: 4 }}
      >
        <MessageSquare size={11} strokeWidth={1.5} /> {notes.length ? `${notes.length} note${notes.length === 1 ? '' : 's'}` : 'Add note'} {open ? '▾' : '▸'}
      </button>
      {open && (
        <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {notes.map((n) => (
            <div key={n.id} style={{ fontSize: 12 }}>
              <span style={{ color: 'var(--hh-text-light)', fontSize: 10.5 }}>{first(n.byName || n.by)} · {fmt(n.at)}</span>
              <div>{n.text}</div>
            </div>
          ))}
          <div style={{ display: 'flex', gap: 6 }}>
            <input className="hh-input" style={{ fontSize: 12 }} placeholder="Add a note to this task…" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') submit() }} />
            <button className="hh-btn hh-btn-sm" onClick={submit}>Add</button>
          </div>
        </div>
      )}
    </div>
  )
}

/* ---------- Shared subtask editor (rows + AI suggest + estimate hours) ---------- */
function SubtaskEditor({ subtasks, setSubtasks, aiCtx }: { subtasks: SubTask[]; setSubtasks: React.Dispatch<React.SetStateAction<SubTask[]>>; aiCtx: { title: string; description?: string; summary?: string } }) {
  const toast = useToast()
  const [subBusy, setSubBusy] = useState(false)
  const [hoursBusy, setHoursBusy] = useState(false)
  const cleanSubs = subtasks.map((s) => ({ ...s, title: s.title.trim() })).filter((s) => s.title)
  const subTotal = Math.round(subtaskHoursTotal(cleanSubs))

  const suggestSubtasks = async () => {
    if (!aiCtx.title.trim()) { toast('Add a title first'); return }
    setSubBusy(true)
    try {
      const s = await aiSubtasks({ title: aiCtx.title.trim(), description: aiCtx.description, summary: aiCtx.summary })
      if (!s.length) { toast('No subtasks suggested — add them manually'); return }
      setSubtasks((list) => [
        ...list,
        ...s.map((x) => ({
          id: genId(),
          title: x.title,
          area: (SUBTASK_AREAS as string[]).includes(x.area ?? '') ? (x.area as SubTaskArea) : 'Other',
          hours: Number(x.hours) > 0 ? Number(x.hours) : undefined,
          done: false,
        })),
      ])
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Suggestion failed')
    } finally {
      setSubBusy(false)
    }
  }

  const estimateHours = async () => {
    const titles = subtasks.map((s) => s.title.trim()).filter(Boolean)
    if (!titles.length) { toast('Add subtasks first'); return }
    setHoursBusy(true)
    try {
      const map = await aiSubtaskHours({ title: aiCtx.title.trim(), description: aiCtx.description, summary: aiCtx.summary, subtasks: titles })
      setSubtasks((list) => list.map((s) => (map[s.title.trim()] != null ? { ...s, hours: map[s.title.trim()] } : s)))
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Estimate failed')
    } finally {
      setHoursBusy(false)
    }
  }

  const patchSub = (id: string, patch: Partial<SubTask>) => setSubtasks((list) => list.map((s) => (s.id === id ? { ...s, ...patch } : s)))
  const addSub = () => setSubtasks((list) => [...list, { id: genId(), title: '', area: 'Other', done: false }])
  const removeSub = (id: string) => setSubtasks((list) => list.filter((s) => s.id !== id))

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1, color: 'var(--hh-mid)' }}>Tasks</span>
        {cleanSubs.length > 0 && <span style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>{cleanSubs.length}{subTotal > 0 ? ` · ~${subTotal}h total` : ''}</span>}
        <span style={{ flex: 1 }} />
        {cleanSubs.length > 0 && <button className="hh-btn hh-btn-sm" onClick={estimateHours} disabled={hoursBusy}>{hoursBusy ? '⏳ Estimating…' : '🤖 Estimate hours'}</button>}
        <button className="hh-btn hh-btn-sm" onClick={suggestSubtasks} disabled={subBusy}>{subBusy ? '⏳ Thinking…' : '🤖 Suggest tasks'}</button>
        <button className="hh-btn hh-btn-sm" onClick={addSub}>+ Task</button>
      </div>
      {subtasks.length === 0 ? (
        <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>
          Break the work into deliverables (e.g. “finish remote engineer VDI configs” → firewall cleanup, CA policy, Zscaler profile). Claude can suggest them with per-task effort; % complete is then weighted by effort.
        </div>
      ) : (
        subtasks.map((s) => (
          <div key={s.id} style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 6 }}>
            <input className="hh-input" style={{ flex: '2 1 200px', minWidth: 140 }} placeholder="Task" value={s.title} onChange={(e) => patchSub(s.id, { title: e.target.value })} />
            <select className="hh-select" style={{ width: 'auto' }} value={s.area ?? 'Other'} onChange={(e) => patchSub(s.id, { area: e.target.value as SubTaskArea })}>
              {SUBTASK_AREAS.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
            <input className="hh-input" style={{ width: 64 }} type="number" min={0} step={0.5} placeholder="h" value={s.hours ?? ''} onChange={(e) => patchSub(s.id, { hours: e.target.value === '' ? undefined : Math.max(0, Number(e.target.value) || 0) })} />
            <AssigneePicker value={s.assignee} onChange={(email, name) => patchSub(s.id, { assignee: email || undefined, assigneeName: email ? name : undefined })} style={{ flex: '1 1 120px', minWidth: 100 }} />
            <button className="hh-btn hh-btn-sm hh-btn-danger" onClick={() => removeSub(s.id)}>✕</button>
          </div>
        ))
      )}
    </div>
  )
}

/* ---------- Add-tasks-to-existing-item modal ---------- */
function AddSubtaskModal({ item, onClose, onAdd }: { item: TechDebtItem; onClose: () => void; onAdd: (subs: SubTask[]) => Promise<boolean> }) {
  const toast = useToast()
  const [subtasks, setSubtasks] = useState<SubTask[]>([{ id: genId(), title: '', area: 'Other', done: false }])
  const [busy, setBusy] = useState(false)
  const cleanSubs = subtasks.map((s) => ({ ...s, title: s.title.trim() })).filter((s) => s.title)
  const submit = async () => {
    if (!cleanSubs.length) { toast('Add at least one task'); return }
    setBusy(true)
    const ok = await onAdd(cleanSubs)
    setBusy(false)
    if (ok) onClose() // on failure keep the draft so they can retry
  }
  return (
    <Modal
      title={`Add tasks — ${item.title}`}
      onClose={onClose}
      maxWidth={680}
      actions={
        <>
          <button className="hh-btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="hh-btn hh-btn-primary" onClick={submit} disabled={busy || !cleanSubs.length}>{busy ? 'Adding…' : `Add ${cleanSubs.length || ''} task${cleanSubs.length === 1 ? '' : 's'}`}</button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {item.subtasks.length === 0 && (
          <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>
            Adding tasks switches this item to effort-weighted progress (% = completed effort ÷ total). Its estimate becomes the sum of task hours.
          </div>
        )}
        <SubtaskEditor subtasks={subtasks} setSubtasks={setSubtasks} aiCtx={{ title: item.title, description: item.description, summary: item.summary }} />
      </div>
    </Modal>
  )
}

/* ---------- New item modal (AI summary + subtasks + estimate) ---------- */
function NewItemModal({ onClose, onCreate }: { onClose: () => void; onCreate: (f: { title: string; description: string; summary: string; estLow?: number; estHigh?: number; estRationale?: string; priority: TechDebtPriority; priorityRationale?: string; dueDate?: string; assignee?: string; assigneeName?: string; subtasks?: SubTask[] }) => void }) {
  const toast = useToast()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [summary, setSummary] = useState('')
  const [assist, setAssist] = useState(false)
  const [est, setEst] = useState<{ low: number; high: number; rationale: string } | null>(null)
  const [estBusy, setEstBusy] = useState(false)
  const [subtasks, setSubtasks] = useState<SubTask[]>([])
  const [priority, setPriority] = useState<TechDebtPriority>('Medium')
  const [prioRationale, setPrioRationale] = useState<string | undefined>()
  const [prioBusy, setPrioBusy] = useState(false)
  const [dueDate, setDueDate] = useState('')
  const [assignee, setAssignee] = useState('')
  const [assigneeName, setAssigneeName] = useState('')

  const suggestPriority = async () => {
    if (!title.trim()) { toast('Add a title first'); return }
    setPrioBusy(true)
    try {
      const r = await aiPriority({ title: title.trim(), description, summary, areas: [...new Set(subtasks.map((s) => s.area).filter(Boolean) as string[])] })
      if (PRIORITIES.includes(r.priority as TechDebtPriority)) { setPriority(r.priority as TechDebtPriority); setPrioRationale(r.rationale) }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Priority suggestion failed')
    } finally {
      setPrioBusy(false)
    }
  }

  const estimate = async () => {
    if (!title.trim()) { toast('Add a title first'); return }
    setEstBusy(true)
    try {
      setEst(await aiEstimate({ title: title.trim(), description, summary }))
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Estimate failed')
    } finally {
      setEstBusy(false)
    }
  }

  const cleanSubs = subtasks.map((s) => ({ ...s, title: s.title.trim() })).filter((s) => s.title)
  const subTotal = Math.round(subtaskHoursTotal(cleanSubs))

  return (
    <Modal
      title="Add tech-debt item"
      onClose={onClose}
      maxWidth={680}
      actions={
        <>
          <button className="hh-btn" onClick={onClose}>Cancel</button>
          <button
            className="hh-btn hh-btn-primary"
            disabled={!title.trim()}
            onClick={() => onCreate({ title: title.trim(), description: description.trim(), summary: summary.trim(), estLow: est?.low, estHigh: est?.high, estRationale: est?.rationale, priority, priorityRationale: prioRationale, dueDate: dueDate || undefined, assignee: assignee || undefined, assigneeName: assignee ? assigneeName : undefined, subtasks: cleanSubs })}
          >
            Add
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <input className="hh-input" placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
        <textarea className="hh-input" rows={2} placeholder="Description / context" value={description} onChange={(e) => setDescription(e.target.value)} style={{ resize: 'vertical', fontFamily: 'inherit' }} />
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input className="hh-input" style={{ flex: 1 }} placeholder="Summary (what/why/done)" value={summary} onChange={(e) => setSummary(e.target.value)} />
            <button className="hh-btn hh-btn-sm" onClick={() => setAssist((v) => !v)}>{assist ? 'Hide AI' : '🤖 Draft summary'}</button>
          </div>
          {assist && (
            <div style={{ marginTop: 8 }}>
              <AiChat
                task="techdebt-summary"
                context={{ title, description }}
                placeholder="Paste rough notes; Claude will tighten them into a summary…"
                intro="Give me the rough idea and I’ll draft a crisp summary any teammate could pick up."
                onAccept={(t) => setSummary(t)}
                acceptLabel="Use as summary"
                height={200}
              />
            </div>
          )}
        </div>

        {/* Priority / due / owner */}
        <div style={{ borderTop: '1px solid var(--hh-border-light)', paddingTop: 10, display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <label style={{ fontSize: 12, color: 'var(--hh-text-light)', display: 'flex', alignItems: 'center', gap: 5 }}>
            Priority
            <select className="hh-select" style={{ width: 'auto' }} value={priority} onChange={(e) => { setPriority(e.target.value as TechDebtPriority); setPrioRationale(undefined) }}>
              {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          <button className="hh-btn hh-btn-sm" onClick={suggestPriority} disabled={prioBusy}>{prioBusy ? '⏳' : '🤖 Suggest'}</button>
          <label style={{ fontSize: 12, color: 'var(--hh-text-light)', display: 'flex', alignItems: 'center', gap: 5 }}>
            Due
            <input type="date" className="hh-input" style={{ width: 'auto' }} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </label>
          <label style={{ fontSize: 12, color: 'var(--hh-text-light)', display: 'flex', alignItems: 'center', gap: 5 }}>
            Owner
            <AssigneePicker value={assignee} onChange={(email, name) => { setAssignee(email); setAssigneeName(name) }} style={{ width: 'auto' }} />
          </label>
        </div>
        {prioRationale && <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>🤖 Priority: {prioRationale}</div>}

        {/* Subtasks — break the item into concrete, effort-weighted deliverables */}
        <div style={{ borderTop: '1px solid var(--hh-border-light)', paddingTop: 10 }}>
          <SubtaskEditor subtasks={subtasks} setSubtasks={setSubtasks} aiCtx={{ title, description, summary }} />
        </div>

        {cleanSubs.length > 0 ? (
          subTotal > 0 ? (
            <div style={{ fontSize: 13 }}>⏱ Estimate: <strong>{subTotal}h</strong> <span style={{ color: 'var(--hh-text-light)' }}>(sum of subtasks)</span></div>
          ) : (
            <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>Add hours per subtask for an effort estimate (progress still weights by them).</div>
          )
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button className="hh-btn hh-btn-sm" onClick={estimate} disabled={estBusy}>{estBusy ? '⏳ Estimating…' : '🤖 Estimate effort'}</button>
            {est && <span style={{ fontSize: 13 }}>⏱ {est.low}–{est.high}h — <span style={{ color: 'var(--hh-text-light)' }}>{est.rationale}</span></span>}
          </div>
        )}
      </div>
    </Modal>
  )
}

/* ---------- Per-subtask complete modal ---------- */
function SubtaskWorkModal({ sub, onClose, onComplete }: { sub: SubTask; onClose: () => void; onComplete: (workLog: string) => Promise<boolean> }) {
  const [log, setLog] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    setBusy(true)
    const ok = await onComplete(log.trim())
    setBusy(false)
    if (ok) onClose() // on failure keep the modal + work log so they can retry
  }
  return (
    <Modal
      title={`Complete task — ${sub.title}`}
      onClose={onClose}
      maxWidth={520}
      actions={
        <>
          <button className="hh-btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="hh-btn hh-btn-success" onClick={submit} disabled={busy}>{busy ? '⏳ Saving…' : '✓ Complete task'}</button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <textarea className="hh-input" rows={3} placeholder="What did you get done? (optional)" value={log} onChange={(e) => setLog(e.target.value)} style={{ resize: 'vertical', fontFamily: 'inherit' }} autoFocus />
        <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>
          Completes only this task and credits it to your Brag File. When every task is done, the item is marked complete automatically.
        </div>
      </div>
    </Modal>
  )
}

/* ---------- Work / release modal ---------- */
function WorkModal({ item, onClose, onRelease }: { item: TechDebtItem; onClose: () => void; onRelease: (item: TechDebtItem, workLog: string, percent: number, rationale: string, outcome: 'returned' | 'completed') => void }) {
  const toast = useToast()
  const [workLog, setWorkLog] = useState('')
  const [percent, setPercent] = useState(0)
  const [rationale, setRationale] = useState('')
  const [busy, setBusy] = useState(false)

  const estimate = async () => {
    if (!workLog.trim()) { toast('Describe what you did first'); return }
    setBusy(true)
    try {
      const r = await aiProgress({ title: item.title, workLog: workLog.trim(), estimateLow: item.estimateLow, estimateHigh: item.estimateHigh, priorPercent: item.percentComplete })
      setPercent(Math.max(0, Math.min(100, Math.round(r.percent))))
      setRationale(r.rationale)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Estimate failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title={`Log work — ${item.title}`}
      onClose={onClose}
      maxWidth={620}
      actions={
        <>
          <button className="hh-btn" onClick={onClose}>Cancel</button>
          <button className="hh-btn" onClick={() => onRelease(item, workLog.trim(), percent, rationale, 'returned')}>↩ Return to backlog</button>
          <button className="hh-btn hh-btn-success" onClick={() => onRelease(item, workLog.trim(), percent, rationale, 'completed')}>✓ Mark complete</button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>
          Estimate: {estLabel(item) || 'none'} · already {item.percentComplete}% complete
        </div>
        <textarea className="hh-input" rows={4} placeholder="What did you get done this session?" value={workLog} onChange={(e) => setWorkLog(e.target.value)} style={{ resize: 'vertical', fontFamily: 'inherit' }} autoFocus />
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button className="hh-btn hh-btn-sm" onClick={estimate} disabled={busy}>{busy ? '⏳ Estimating…' : '🤖 Estimate % done'}</button>
          <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
            This session:
            <input type="number" className="hh-input" style={{ width: 72 }} min={0} max={100} value={percent} onChange={(e) => setPercent(Math.max(0, Math.min(100, Number(e.target.value) || 0)))} />%
          </label>
        </div>
        {rationale && <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>🤖 {rationale}</div>}
        <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>
          Returning keeps your progress on the item; completing marks it 100% done. Either way this stint is saved to your Brag File.
        </div>
      </div>
    </Modal>
  )
}
