import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Upload, ExternalLink } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { useCurrentUser } from '../../lib/auth'
import { useToast } from '../../components/ToastProvider'
import { genId } from '../../lib/util'
import AssigneePicker, { useOrgPeople } from '../../components/ui/AssigneePicker'
import KanbanBoard, { type KanbanColumn } from '../../components/ui/KanbanBoard'
import AiImportModal from '../../components/ui/AiImportModal'
import Modal from '../../components/ui/Modal'
import DelegationCard from './DelegationCard'
import DelegationDetailModal from './DelegationDetailModal'
import MagpieMark from './MagpieMark'
import { notifyAssignment, notifyMention } from '../../lib/org'
import { addManualAccomplishment } from '../../lib/bragfile'
import { aiDelegationImport, type DelegationImportItem } from '../../lib/ai'
import { useTechDebt } from '../../lib/techdebt'
import { useClearedCardMentions } from '../../lib/mentions'
import { recordsKey } from '../../lib/hooks'
import {
  applyStatusChange, deleteDelegation, delegationByUrgency, delegationDocId, delegationFromImportRow, delegationOverdue,
  needsFollowUp, newDelegation, normalizeDelegation, normalizeDelegationPriority, orderBetween, parseLocalDate, resolveAssignee, saveDelegation,
  useDelegations, useMagpieConfig, DELEGATION_TYPE,
  DELEGATION_PRIORITIES, DELEGATION_STATUS_LABEL, DELEGATION_STATUS_ORDER,
  type Delegation, type DelegationDoc, type DelegationLink, type DelegationStatus, type DelegationSubtask, type MagpieConfig,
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

  const { config: cfg, save: saveCfg } = useMagpieConfig()
  const { clearedAt: mentionsClearedAt, clear: clearCardMentions } = useClearedCardMentions()

  const [view, setView] = useState<View>('board')
  const [viewing, setViewing] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [qaTitle, setQaTitle] = useState('')
  const [qaAssignee, setQaAssignee] = useState('')
  const [qaAssigneeName, setQaAssigneeName] = useState('')
  const [qaDue, setQaDue] = useState('')
  // Board filters (apply to all views).
  const [search, setSearch] = useState('')
  const [mineFilter, setMineFilter] = useState(false)
  const [fAssignee, setFAssignee] = useState('')
  const [fPriority, setFPriority] = useState('')
  const [fTag, setFTag] = useState('')

  const techDebtOptions = useMemo(() => techDebt.map((t) => ({ id: t.id, title: t.title })), [techDebt])
  const active = viewing ? items.find((d) => d.id === viewing) ?? null : null

  // Open a specific card when deep-linked from the mention bell (?open=<id>),
  // then strip the param so it doesn't re-open after the user closes the modal.
  // Wait for the list to load before acting; once loaded, always clear the param
  // (even if the id is gone — e.g. the delegation was deleted) so it can't get
  // stuck pinning the Magpie tab on every visit.
  const [searchParams, setSearchParams] = useSearchParams()
  useEffect(() => {
    const openId = searchParams.get('open')
    if (!openId || isPending) return
    if (items.some((d) => d.id === openId)) setViewing(openId)
    setSearchParams((p) => { p.delete('open'); return p }, { replace: true })
  }, [searchParams, items, isPending, setSearchParams])

  // Distinct assignees + tags present, for the filter dropdowns.
  const presentAssignees = useMemo(() => {
    const m = new Map<string, string>()
    for (const d of items) if (d.assignee) m.set(d.assignee, d.assigneeName || d.assignee)
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [items])
  const presentTags = useMemo(() => [...new Set(items.flatMap((d) => d.tags))].sort(), [items])
  // Resolve mention emails → display names for the card-level @-mention chip.
  const nameByEmail = useMemo(() => new Map(people.map((p) => [p.email.toLowerCase(), p.name])), [people])
  // Distinct people @-mentioned across a card's thread (newest first), ignoring
  // notes older than the card's "mentions cleared" mark so a handled flag stays down.
  const mentionedNamesFor = (d: Delegation): string[] => {
    const clr = mentionsClearedAt(d.id) // per-user dismissal (localStorage), not shared record state
    const seen = new Set<string>()
    const out: string[] = []
    for (const u of d.updates) {
      if (clr && Date.parse(u.at) <= clr) continue
      for (const e of u.mentions ?? []) {
        const key = e.toLowerCase()
        if (!seen.has(key)) { seen.add(key); out.push(nameByEmail.get(key) ?? e) }
      }
    }
    return out
  }

  const filtered = useMemo(() => items.filter((d) => {
    if (mineFilter && d.assignee?.toLowerCase() !== meLower && d.createdBy.toLowerCase() !== meLower) return false
    if (fAssignee && d.assignee !== fAssignee) return false
    if (fPriority && d.priority !== fPriority) return false
    if (fTag && !d.tags.includes(fTag)) return false
    const q = search.trim().toLowerCase()
    if (q && !(d.title.toLowerCase().includes(q) || (d.description ?? '').toLowerCase().includes(q))) return false
    return true
  }), [items, mineFilter, fAssignee, fPriority, fTag, search, meLower])

  // Open the detached quick-capture window (same-origin → shares auth + AI endpoint).
  // Re-clicking focuses the existing window rather than spawning duplicates.
  const popOut = () => {
    const url = window.location.href.split('#')[0] + '#/quick-magpie'
    const w = window.open(url, 'magpie-quick-capture', 'width=380,height=580,menubar=no,toolbar=no,location=no,status=no')
    if (w) w.focus()
    else toast('Pop-out blocked — allow pop-ups for this site to use quick capture')
  }

  const notify = (email?: string, title?: string) => {
    if (email && email.toLowerCase() !== meLower) notifyAssignment({ to: email, itemTitle: title ?? '', assignerName: myName, itemKind: 'delegation' }).catch(() => {})
  }

  // Apply a mutator to one delegation and persist (optimistic). Returns success.
  const mutate = async (id: string, fn: (d: Delegation) => void): Promise<boolean> => {
    // Read the freshest copy from the query cache (not the render-time `items`
    // closure) so back-to-back edits — e.g. checking several subtasks quickly, or
    // an AI-suggest that lands after a manual add — don't clobber each other.
    const doc = qc.getQueryData<DelegationDoc[]>(recordsKey(DELEGATION_TYPE))?.find((x) => x.id === delegationDocId(id))
    const cur = doc ? normalizeDelegation(doc.item) : items.find((d) => d.id === id)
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
    const d = newDelegation(me, myName, {
      title,
      assignee: qaAssignee || undefined, assigneeName: qaAssignee ? qaAssigneeName : undefined,
      dueDate: qaDue || undefined,
    })
    try {
      await saveDelegation(qc, d)
      setQaTitle(''); setQaAssignee(''); setQaAssigneeName(''); setQaDue('')
      toast('Delegated')
      notify(d.assignee, d.title)
    } catch { toast('Save failed (temporary) — try again') }
  }

  // Board drop: change status if the column changed, and reorder via a fractional
  // sortOrder between the card's new neighbors (only the moved card is written).
  const move = (id: string, to: DelegationStatus, orderedIds: string[]) => mutate(id, (d) => {
    if (d.status !== to) applyStatusChange(d, to, me, myName)
    const pos = orderedIds.indexOf(id)
    const prev = pos > 0 ? items.find((x) => x.id === orderedIds[pos - 1])?.sortOrder : undefined
    const next = pos < orderedIds.length - 1 ? items.find((x) => x.id === orderedIds[pos + 1])?.sortOrder : undefined
    d.sortOrder = orderBetween(prev, next)
  })

  // Status change from the detail modal (no reorder).
  const setStatus = (id: string, to: DelegationStatus) => mutate(id, (d) => applyStatusChange(d, to, me, myName))

  // Inline "+ Add" in a board column.
  const addInColumn = async (status: DelegationStatus, title: string) => {
    const t = title.trim()
    if (!t) return
    await saveDelegation(qc, newDelegation(me, myName, { title: t, status }))
  }

  const patch = (id: string, p: Partial<Delegation>) => mutate(id, (d) => Object.assign(d, p))
  const setAssignee = async (id: string, email: string, name: string) => {
    const ok = await mutate(id, (d) => {
      const changed = (d.assignee ?? '').toLowerCase() !== (email ?? '').toLowerCase()
      d.assignee = email || undefined
      d.assigneeName = email ? name : undefined
      // Stamp assigner + time only on a real (re)assignment → drives the bell,
      // attributed to me (the actor), and lets the bell skip a self-assignment.
      if (email && changed) { d.assignedAt = now(); d.assignedBy = me; d.assignedByName = myName }
      if (!email) { d.assignedAt = undefined; d.assignedBy = undefined; d.assignedByName = undefined }
    })
    if (ok && email) notify(email, items.find((d) => d.id === id)?.title)
  }
  const setLink = (id: string, link: DelegationLink | undefined) => mutate(id, (d) => { d.link = link })
  // Updater form so concurrent subtask edits merge on the freshest array (see mutate).
  const setSubtasks = (id: string, update: (prev: DelegationSubtask[]) => DelegationSubtask[]) => mutate(id, (d) => { d.subtasks = update(d.subtasks) })
  const addUpdate = async (id: string, content: string, mentions: string[]) => {
    const ok = await mutate(id, (d) => d.updates.unshift({
      id: genId(), at: now(), by: me, byName: myName, content, statusAt: d.status,
      mentions: mentions.length ? mentions : undefined,
    }))
    // Ping anyone @-mentioned (skip self) — best-effort, like assignment notifications.
    if (ok && mentions.length) {
      const title = items.find((d) => d.id === id)?.title ?? ''
      for (const email of mentions) {
        if (email.toLowerCase() !== meLower) {
          notifyMention({ to: email, byName: myName, itemTitle: title, snippet: content }).catch(() => {})
        }
      }
      // Notifications are best-effort (channel may be unconfigured) — state the
      // fact (they were @mentioned), not a delivery guarantee.
      const named = mentions.filter((e) => e.toLowerCase() !== meLower).length
      if (named) toast(`Noted — @mentioned ${named} ${named === 1 ? 'person' : 'people'}`)
    }
  }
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
      await saveDelegation(qc, delegationFromImportRow(r, people, me, myName, Date.now() + n))
      n++
    }
    return n
  }

  if (isError) return <div className="hh-state"><p>Couldn’t load delegations (temporary). Refresh to retry.</p></div>

  const columns: KanbanColumn<DelegationStatus>[] = DELEGATION_STATUS_ORDER.map((s) => ({
    id: s, label: DELEGATION_STATUS_LABEL[s], accent: STATUS_ACCENT[s],
    ...(s === 'waiting_on_me' ? { tint: { bg: 'var(--hh-violet-50)', border: 'var(--hh-violet)', ink: 'var(--hh-violet-ink)', caption: "The ball's back in your court — decide, review, or unblock." } } : {}),
  }))
  const card = (d: Delegation, showStatus?: boolean) => <DelegationCard d={d} showStatus={showStatus} cfg={cfg} mentionedNames={mentionedNamesFor(d)} onClearMentions={() => clearCardMentions(d.id)} onOpen={() => setViewing(d.id)} onLogWin={() => logWin(d)} />

  const viewBtn = (v: View, label: string) => (
    <button className={`hh-btn hh-btn-sm ${view === v ? 'hh-btn-primary' : ''}`} onClick={() => setView(v)}>{label}</button>
  )

  return (
    <div>
      {/* Brand header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 11, marginBottom: 14 }}>
        <MagpieMark size={38} alt="Magpie" />
        <div>
          <div style={{ fontFamily: 'var(--hh-font-accent)', fontSize: 19, fontWeight: 700, color: 'var(--hh-dark)', lineHeight: 1.05 }}>Magpie</div>
          <div style={{ fontSize: 12, color: 'var(--hh-mid)' }}>Delegate work and follow it to done</div>
        </div>
      </div>

      {/* Quick-add */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
        <input className="hh-input" style={{ flex: '2 1 240px', minWidth: 180 }} placeholder="Delegate something…" value={qaTitle} onChange={(e) => setQaTitle(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') create() }} />
        <AssigneePicker value={qaAssignee} onChange={(email, name) => { setQaAssignee(email); setQaAssigneeName(name) }} style={{ width: 'auto' }} />
        <input type="date" className="hh-input" style={{ width: 'auto' }} value={qaDue} onChange={(e) => setQaDue(e.target.value)} />
        <button className="hh-btn hh-btn-primary" onClick={create} disabled={!qaTitle.trim()}>Delegate</button>
        <button className="hh-btn" onClick={() => setImporting(true)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Upload size={14} strokeWidth={1.5} /> Import</button>
        <button className="hh-btn" onClick={popOut} title="Pop out a floating quick-capture window you can leave open anywhere" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><ExternalLink size={14} strokeWidth={1.5} /> Pop out</button>
      </div>

      {/* View switcher + filters */}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
        <div style={{ display: 'inline-flex', gap: 3, padding: 3, background: 'var(--surface-3)', borderRadius: 8 }}>
          {viewBtn('board', '▤ Board')}
          {viewBtn('person', '👥 By Person')}
          {viewBtn('followups', '🔔 Follow-ups')}
          {viewBtn('timeline', '📅 Timeline')}
        </div>
        <span style={{ flex: 1 }} />
        <input className="hh-input" style={{ width: 160 }} placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
          <input type="checkbox" checked={mineFilter} onChange={(e) => setMineFilter(e.target.checked)} /> Mine
        </label>
        <select className="hh-select" style={{ width: 'auto' }} value={fAssignee} onChange={(e) => setFAssignee(e.target.value)}>
          <option value="">Anyone</option>
          {presentAssignees.map(([email, name]) => <option key={email} value={email}>{name}</option>)}
        </select>
        <select className="hh-select" style={{ width: 'auto' }} value={fPriority} onChange={(e) => setFPriority(e.target.value)}>
          <option value="">Any priority</option>
          {DELEGATION_PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
        {presentTags.length > 0 && (
          <select className="hh-select" style={{ width: 'auto' }} value={fTag} onChange={(e) => setFTag(e.target.value)}>
            <option value="">Any tag</option>
            {presentTags.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        )}
        <button className="hh-btn hh-btn-sm" onClick={() => setSettingsOpen(true)} title="Board settings (WIP limits, aging)">⚙</button>
      </div>

      {isPending ? (
        <div className="hh-state"><div className="hh-spinner" /><span>Loading Magpie…</span></div>
      ) : items.length === 0 ? (
        <div className="hh-card"><div className="hh-state"><MagpieMark size={160} style={{ marginBottom: 10 }} /><p>Nothing in Magpie yet. Delegate something above.</p></div></div>
      ) : view === 'board' ? (
        <KanbanBoard
          columns={columns}
          items={filtered}
          columnOf={(d) => d.status}
          orderOf={(d) => d.sortOrder}
          onMove={move}
          renderCard={(d) => card(d)}
          columnMeta={(colId, its) => {
            const limit = cfg.wip[colId]
            const over = limit != null && its.length > limit
            return <span className={`hh-badge ${over ? 'hh-badge-danger' : 'hh-badge-neutral'}`}>{its.length}{limit != null ? `/${limit}` : ''}</span>
          }}
          renderColumnFooter={(colId) => <ColumnAdd onAdd={(t) => addInColumn(colId, t)} />}
        />
      ) : view === 'person' ? (
        <ByPerson items={filtered} card={card} />
      ) : view === 'followups' ? (
        <Section items={filtered.filter(needsFollowUp).sort(delegationByUrgency)} empty="Nothing needs a follow-up — check-ins are current." card={card} />
      ) : (
        <Timeline items={filtered} card={card} />
      )}

      {importing && (
        <AiImportModal<DelegationImportItem>
          title="Import delegations"
          help="Paste a list / email / notes for Claude to structure, or upload a CSV/XLSX and Claude maps the columns. Assignees are matched to your directory by name or email."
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
          csvFields={[
            { key: 'title', label: 'Title', description: 'Short delegation title' },
            { key: 'assignee', label: 'Assignee', description: 'Name or email of the person' },
            { key: 'priority', label: 'Priority', description: 'urgent / high / medium / low / none' },
            { key: 'dueDate', label: 'Due date', description: 'Hard deadline' },
            { key: 'checkInDate', label: 'Check-in date', description: 'Next follow-up date' },
            { key: 'description', label: 'Description', description: 'Extra context' },
            { key: 'tags', label: 'Tags', description: 'Comma/semicolon-separated tags' },
          ]}
          fromCsvRow={(get) => {
            const title = get('title')
            if (!title) return null
            const toISO = (v: string) => { if (!v) return undefined; const d = new Date(v); return isNaN(+d) ? undefined : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
            return {
              title,
              assignee: get('assignee') || undefined,
              priority: get('priority') || undefined,
              dueDate: toISO(get('dueDate')),
              checkInDate: toISO(get('checkInDate')),
              description: get('description') || undefined,
              tags: get('tags').split(/[;,]/).map((t) => t.trim()).filter(Boolean),
            }
          }}
          onClose={() => setImporting(false)}
        />
      )}

      {active && (
        <DelegationDetailModal
          d={active}
          people={people}
          techDebtOptions={techDebtOptions}
          onPatch={(p) => patch(active.id, p)}
          onStatus={(s) => setStatus(active.id, s)}
          onSetAssignee={(email, name) => setAssignee(active.id, email, name)}
          onSetLink={(link) => setLink(active.id, link)}
          onSetSubtasks={(s) => setSubtasks(active.id, s)}
          onAddUpdate={(c, m) => addUpdate(active.id, c, m)}
          onLogWin={(outcomeText) => logWin(active, outcomeText)}
          onDelete={() => remove(active.id)}
          onClose={() => setViewing(null)}
        />
      )}

      {settingsOpen && (
        <MagpieSettingsModal cfg={cfg} onSave={saveCfg} onClose={() => setSettingsOpen(false)} />
      )}
    </div>
  )
}

/** Per-column inline "+ Add" — reveals a title input; Enter creates the card. */
function ColumnAdd({ onAdd }: { onAdd: (title: string) => void }) {
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const submit = () => { const t = title.trim(); if (t) { onAdd(t); setTitle('') } }
  if (!open) return <button className="hh-btn hh-btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setOpen(true)}>+ Add</button>
  return (
    <input
      className="hh-input"
      style={{ fontSize: 13 }}
      placeholder="Card title, Enter to add"
      value={title}
      autoFocus
      onChange={(e) => setTitle(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') { setOpen(false); setTitle('') } }}
      onBlur={() => { submit(); setOpen(false) }}
    />
  )
}

function MagpieSettingsModal({ cfg, onSave, onClose }: { cfg: MagpieConfig; onSave: (c: MagpieConfig) => Promise<void>; onClose: () => void }) {
  const [wip, setWip] = useState<Partial<Record<DelegationStatus, number>>>({ ...cfg.wip })
  const [amber, setAmber] = useState(cfg.ageAmberDays)
  const [red, setRed] = useState(cfg.ageRedDays)
  const [busy, setBusy] = useState(false)
  const setLimit = (s: DelegationStatus, v: string) => setWip((w) => { const n = { ...w }; const num = Number(v); if (v === '' || !(num > 0)) delete n[s]; else n[s] = Math.floor(num); return n })
  const save = async () => { setBusy(true); try { await onSave({ wip, ageAmberDays: amber, ageRedDays: Math.max(red, amber) }); onClose() } finally { setBusy(false) } }
  return (
    <Modal
      title="Magpie board settings"
      onClose={onClose}
      maxWidth={480}
      actions={<><button className="hh-btn" onClick={onClose} disabled={busy}>Cancel</button><button className="hh-btn hh-btn-primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></>}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1, color: 'var(--hh-mid)' }}>WIP limits (blank = unlimited)</div>
        {DELEGATION_STATUS_ORDER.map((s) => (
          <label key={s} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <span style={{ flex: 1 }}>{DELEGATION_STATUS_LABEL[s]}</span>
            <input type="number" min={0} className="hh-input" style={{ width: 80 }} value={wip[s] ?? ''} onChange={(e) => setLimit(s, e.target.value)} />
          </label>
        ))}
        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1, color: 'var(--hh-mid)', marginTop: 6 }}>Card aging (days in status)</div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
          <span style={{ flex: 1 }}>Amber after</span>
          <input type="number" min={1} className="hh-input" style={{ width: 80 }} value={amber} onChange={(e) => setAmber(Math.max(1, Number(e.target.value) || 1))} />
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
          <span style={{ flex: 1 }}>Red after</span>
          <input type="number" min={1} className="hh-input" style={{ width: 80 }} value={red} onChange={(e) => setRed(Math.max(1, Number(e.target.value) || 1))} />
        </label>
      </div>
    </Modal>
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
