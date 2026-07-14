import { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useCurrentUser } from '../../lib/auth'
import { useToast } from '../../components/ToastProvider'
import { genId } from '../../lib/util'
import AssigneePicker, { useOrgPeople } from '../../components/ui/AssigneePicker'
import KanbanBoard, { type KanbanColumn } from '../../components/ui/KanbanBoard'
import AiImportModal from '../../components/ui/AiImportModal'
import DelegationCard from './DelegationCard'
import DelegationDetailModal from './DelegationDetailModal'
import { notifyAssignment } from '../../lib/org'
import { addManualAccomplishment } from '../../lib/bragfile'
import { aiDelegationImport, type DelegationImportItem } from '../../lib/ai'
import { useTechDebt } from '../../lib/techdebt'
import {
  applyStatusChange, deleteDelegation, delegationByUrgency, delegationOverdue, needsFollowUp,
  normalizeDelegationPriority, parseLocalDate, resolveAssignee, saveDelegation, useDelegations,
  DELEGATION_STATUS_LABEL, DELEGATION_STATUS_ORDER,
  type Delegation, type DelegationLink, type DelegationStatus,
} from '../../lib/delegations'

type View = 'board' | 'person' | 'followups' | 'timeline'

const STATUS_ACCENT: Record<DelegationStatus, string> = {
  assigned: 'var(--hh-frost, #4a90d9)',
  in_progress: 'var(--hh-amber, #f59e0b)',
  blocked: 'var(--hh-danger-strong, #dc2626)',
  waiting_on_me: 'var(--hh-violet, #8b5cf6)',
  done: 'var(--hh-mint, #38a169)',
}
const now = () => new Date().toISOString()

export default function Delegations() {
  const { items, isPending, isError } = useDelegations()
  const { items: techDebt } = useTechDebt()
  const { data: people = [] } = useOrgPeople()
  const qc = useQueryClient()
  const { data: user } = useCurrentUser()
  const toast = useToast()
  const me = user?.email ?? 'local-user'
  const meLower = me.toLowerCase()
  const myName = user?.name ?? me

  const [view, setView] = useState<View>('board')
  const [viewing, setViewing] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [qaTitle, setQaTitle] = useState('')
  const [qaAssignee, setQaAssignee] = useState('')
  const [qaAssigneeName, setQaAssigneeName] = useState('')
  const [qaDue, setQaDue] = useState('')

  const techDebtOptions = useMemo(() => techDebt.map((t) => ({ id: t.id, title: t.title })), [techDebt])
  const active = viewing ? items.find((d) => d.id === viewing) ?? null : null

  const notify = (email?: string, title?: string) => {
    if (email && email.toLowerCase() !== meLower) notifyAssignment({ to: email, itemTitle: title ?? '', assignerName: myName, itemKind: 'delegation' }).catch(() => {})
  }

  // Apply a mutator to one delegation and persist (optimistic). Returns success.
  const mutate = async (id: string, fn: (d: Delegation) => void): Promise<boolean> => {
    const cur = items.find((d) => d.id === id)
    if (!cur) return false
    const next = structuredClone(cur)
    fn(next)
    next.updatedAt = now()
    try { await saveDelegation(qc, next); return true }
    catch { toast('Save failed (temporary) — try again'); return false }
  }

  const create = async () => {
    const title = qaTitle.trim()
    if (!title) { toast('Add a title'); return }
    const d: Delegation = {
      id: genId(), title,
      assignee: qaAssignee || undefined, assigneeName: qaAssignee ? qaAssigneeName : undefined,
      status: 'assigned', priority: 'medium',
      dueDate: qaDue || undefined,
      tags: [], sortOrder: Date.now(),
      updates: [], createdBy: me, createdByName: myName, createdAt: now(), updatedAt: now(),
    }
    try {
      await saveDelegation(qc, d)
      setQaTitle(''); setQaAssignee(''); setQaAssigneeName(''); setQaDue('')
      toast('Delegated')
      notify(d.assignee, d.title)
    } catch { toast('Save failed (temporary) — try again') }
  }

  const move = (id: string, to: DelegationStatus) => mutate(id, (d) => applyStatusChange(d, to, me, myName))
  const patch = (id: string, p: Partial<Delegation>) => mutate(id, (d) => Object.assign(d, p))
  const setAssignee = async (id: string, email: string, name: string) => {
    const ok = await mutate(id, (d) => { d.assignee = email || undefined; d.assigneeName = email ? name : undefined })
    if (ok && email) notify(email, items.find((d) => d.id === id)?.title)
  }
  const setLink = (id: string, link: DelegationLink | undefined) => mutate(id, (d) => { d.link = link })
  const addUpdate = (id: string, content: string) =>
    mutate(id, (d) => d.updates.unshift({ id: genId(), at: now(), by: me, byName: myName, content, statusAt: d.status }))
  const remove = (id: string) => {
    if (!confirm('Delete this delegation and its updates?')) return
    deleteDelegation(qc, id).then(() => setViewing(null)).catch(() => toast('Delete failed — try again'))
  }
  const logWin = async (d: Delegation, outcomeText?: string) => {
    const text = (outcomeText ?? d.outcome ?? '').trim()
    try {
      // Persist the just-typed outcome too, so it isn't lost.
      if (text && text !== (d.outcome ?? '').trim()) await mutate(d.id, (x) => { x.outcome = text })
      await addManualAccomplishment(me, myName, {
        title: d.title,
        polished: text || `Completed the delegation “${d.title}”.`,
        measurables: [],
      })
      qc.invalidateQueries({ queryKey: ['brag', meLower] })
      toast('Logged to your Brag File 🏆')
    } catch { toast('Couldn’t log the win — try again') }
  }

  // Bulk-create delegations from AI-extracted rows (no per-item notify on import).
  const importDelegations = async (rows: DelegationImportItem[]): Promise<number> => {
    let n = 0
    for (const r of rows) {
      const who = resolveAssignee(r.assignee, people)
      const d: Delegation = {
        id: genId(), title: r.title, description: r.description || '',
        assignee: who.email, assigneeName: who.email ? who.name : undefined,
        status: 'assigned', priority: normalizeDelegationPriority(r.priority),
        dueDate: r.dueDate || undefined, checkInDate: r.checkInDate || undefined,
        tags: r.tags ?? [], sortOrder: Date.now() + n,
        updates: [], createdBy: me, createdByName: myName, createdAt: now(), updatedAt: now(),
      }
      await saveDelegation(qc, d)
      n++
    }
    return n
  }

  if (isError) return <div className="hh-state"><p>Couldn’t load delegations (temporary). Refresh to retry.</p></div>

  const columns: KanbanColumn<DelegationStatus>[] = DELEGATION_STATUS_ORDER.map((s) => ({ id: s, label: DELEGATION_STATUS_LABEL[s], accent: STATUS_ACCENT[s] }))
  const card = (d: Delegation, showStatus?: boolean) => <DelegationCard d={d} showStatus={showStatus} onOpen={() => setViewing(d.id)} />

  const viewBtn = (v: View, label: string) => (
    <button className={`hh-btn hh-btn-sm ${view === v ? 'hh-btn-primary' : ''}`} onClick={() => setView(v)}>{label}</button>
  )

  return (
    <div>
      {/* Quick-add */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
        <input className="hh-input" style={{ flex: '2 1 240px', minWidth: 180 }} placeholder="Delegate something…" value={qaTitle} onChange={(e) => setQaTitle(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') create() }} />
        <AssigneePicker value={qaAssignee} onChange={(email, name) => { setQaAssignee(email); setQaAssigneeName(name) }} style={{ width: 'auto' }} />
        <input type="date" className="hh-input" style={{ width: 'auto' }} value={qaDue} onChange={(e) => setQaDue(e.target.value)} />
        <button className="hh-btn hh-btn-primary" onClick={create} disabled={!qaTitle.trim()}>Delegate</button>
        <button className="hh-btn" onClick={() => setImporting(true)}>⬆ Import</button>
      </div>

      {/* View switcher */}
      <div style={{ display: 'inline-flex', gap: 3, padding: 3, background: 'var(--surface-3)', borderRadius: 8, marginBottom: 14 }}>
        {viewBtn('board', '▤ Board')}
        {viewBtn('person', '👥 By Person')}
        {viewBtn('followups', '🔔 Follow-ups')}
        {viewBtn('timeline', '📅 Timeline')}
      </div>

      {isPending ? (
        <div className="hh-state"><div className="hh-spinner" /><span>Loading delegations…</span></div>
      ) : items.length === 0 ? (
        <div className="hh-card"><div className="hh-state"><div style={{ fontSize: 40, marginBottom: 8 }}>📋</div><p>No delegations yet. Delegate something above.</p></div></div>
      ) : view === 'board' ? (
        <KanbanBoard
          columns={columns}
          items={items}
          columnOf={(d) => d.status}
          onMove={(id, to) => move(id, to)}
          renderCard={(d) => card(d)}
        />
      ) : view === 'person' ? (
        <ByPerson items={items} card={card} />
      ) : view === 'followups' ? (
        <Section items={items.filter(needsFollowUp).sort(delegationByUrgency)} empty="Nothing needs a follow-up — check-ins are current." card={card} />
      ) : (
        <Timeline items={items} card={card} />
      )}

      {importing && (
        <AiImportModal<DelegationImportItem>
          title="Import delegations"
          help="Paste a list, an email, or meeting notes — Claude will turn it into delegations. Assignees are matched to your directory by name or email."
          placeholder={'e.g.\n- Ask Priya to rotate the vendor API keys by Friday (high)\n- Have Sam document the on-call runbook, check in next week\n- Delegate the SIEM alert tuning to jordan@…'}
          extract={aiDelegationImport}
          previewRow={(r) => {
            const who = resolveAssignee(r.assignee, people)
            return (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 13 }}>
                <span className="hh-badge hh-badge-neutral">{normalizeDelegationPriority(r.priority)}</span>
                <strong>{r.title}</strong>
                {r.assignee && <span style={{ fontSize: 11, color: who.email ? 'var(--hh-text-light)' : 'var(--hh-amber)' }}>👤 {who.name ?? r.assignee}{who.email ? '' : ' (unmatched → unassigned)'}</span>}
                {r.dueDate && <span style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>📅 {r.dueDate}</span>}
              </div>
            )
          }}
          onImport={importDelegations}
          onClose={() => setImporting(false)}
        />
      )}

      {active && (
        <DelegationDetailModal
          d={active}
          techDebtOptions={techDebtOptions}
          onPatch={(p) => patch(active.id, p)}
          onStatus={(s) => move(active.id, s)}
          onSetAssignee={(email, name) => setAssignee(active.id, email, name)}
          onSetLink={(link) => setLink(active.id, link)}
          onAddUpdate={(c) => addUpdate(active.id, c)}
          onLogWin={(outcomeText) => logWin(active, outcomeText)}
          onDelete={() => remove(active.id)}
          onClose={() => setViewing(null)}
        />
      )}
    </div>
  )
}

function Section({ items, empty, card }: { items: Delegation[]; empty: string; card: (d: Delegation, showStatus?: boolean) => React.ReactNode }) {
  if (items.length === 0) return <div style={{ fontSize: 13, color: 'var(--hh-text-light)' }}>{empty}</div>
  return <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 10 }}>{items.map((d) => <div key={d.id}>{card(d, true)}</div>)}</div>
}

function ByPerson({ items, card }: { items: Delegation[]; card: (d: Delegation, showStatus?: boolean) => React.ReactNode }) {
  const groups = useMemo(() => {
    // Key by assignee EMAIL (not display name) so distinct people never merge.
    const m = new Map<string, { name: string; list: Delegation[] }>()
    for (const d of items) {
      const key = d.assignee || '__unassigned__'
      const name = d.assigneeName || d.assignee || 'Unassigned'
      const g = m.get(key) ?? { name, list: [] }
      g.list.push(d); m.set(key, g)
    }
    return [...m.values()].sort((a, b) => (a.name === 'Unassigned' ? 1 : b.name === 'Unassigned' ? -1 : a.name.localeCompare(b.name)))
  }, [items])
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {groups.map(({ name: person, list }, gi) => {
        const overdue = list.filter(delegationOverdue).length
        return (
          <div key={gi}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '0 0 8px' }}>
              <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 12, fontWeight: 700, color: 'var(--hh-dark)' }}>{person}</span>
              <span className="hh-badge hh-badge-neutral">{list.length}</span>
              {overdue > 0 && <span className="hh-badge hh-badge-danger">{overdue} overdue</span>}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 10 }}>
              {list.slice().sort(delegationByUrgency).map((d) => <div key={d.id}>{card(d, true)}</div>)}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function Timeline({ items, card }: { items: Delegation[]; card: (d: Delegation, showStatus?: boolean) => React.ReactNode }) {
  const buckets = useMemo(() => {
    const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0)
    const endOfToday = new Date(); endOfToday.setHours(23, 59, 59, 999)
    const endOfWeek = new Date(endOfToday); endOfWeek.setDate(endOfWeek.getDate() + (7 - endOfWeek.getDay()))
    const b: Record<string, Delegation[]> = { Overdue: [], Today: [], 'This week': [], Later: [], 'No date': [] }
    for (const d of items) {
      if (d.status === 'done') continue
      const t = parseLocalDate(d.dueDate)
      if (t == null) { b['No date'].push(d); continue }
      if (t < startOfToday.getTime()) b.Overdue.push(d)
      else if (t <= endOfToday.getTime()) b.Today.push(d)
      else if (t <= endOfWeek.getTime()) b['This week'].push(d)
      else b.Later.push(d)
    }
    return b
  }, [items])
  const order = ['Overdue', 'Today', 'This week', 'Later', 'No date']
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {order.filter((k) => buckets[k].length).map((k) => (
        <div key={k}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '0 0 8px' }}>
            <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 12, fontWeight: 700, color: k === 'Overdue' ? 'var(--hh-danger-strong)' : 'var(--hh-dark)' }}>{k}</span>
            <span className="hh-badge hh-badge-neutral">{buckets[k].length}</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 10 }}>
            {buckets[k].slice().sort(delegationByUrgency).map((d) => <div key={d.id}>{card(d, true)}</div>)}
          </div>
        </div>
      ))}
    </div>
  )
}
