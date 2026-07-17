import { useMemo, useState } from 'react'
import { Link2, Trophy, Check, Sparkles, Loader2, X } from 'lucide-react'
import Modal from '../../components/ui/Modal'
import AssigneePicker from '../../components/ui/AssigneePicker'
import MentionInput, { renderWithMentions } from '../../components/ui/MentionInput'
import MagpieMark from './MagpieMark'
import type { OrgPerson } from '../../lib/org'
import { aiDelegationSubtasks } from '../../lib/ai'
import { genId } from '../../lib/util'
import {
  DELEGATION_PRIORITIES, DELEGATION_STATUS_ORDER, DELEGATION_STATUS_LABEL,
  type Delegation, type DelegationLink, type DelegationPriority, type DelegationStatus, type DelegationSubtask,
} from '../../lib/delegations'

const fmtDateTime = (iso?: string) => (iso ? new Date(iso).toLocaleString() : '')
const first = (name?: string) => (name || '').split(/\s+/)[0]
const STATUS_ACCENT: Record<DelegationStatus, string> = {
  assigned: 'var(--hh-frost)', in_progress: 'var(--hh-amber)', blocked: 'var(--hh-danger)', waiting_on_me: 'var(--hh-violet)', done: 'var(--hh-mint)',
}

export default function DelegationDetailModal({
  d, people, techDebtOptions, onPatch, onStatus, onSetAssignee, onSetLink, onSetSubtasks, onAddUpdate, onLogWin, onDelete, onClose,
}: {
  d: Delegation
  people: OrgPerson[]
  techDebtOptions: { id: string; title: string }[]
  onPatch: (patch: Partial<Delegation>) => void | Promise<boolean>
  onStatus: (next: DelegationStatus) => void
  onSetAssignee: (email: string, name: string) => void
  onSetLink: (link: DelegationLink | undefined) => void
  onSetSubtasks: (update: (prev: DelegationSubtask[]) => DelegationSubtask[]) => void
  onAddUpdate: (content: string, mentions: string[]) => void
  onLogWin: (outcome: string) => void
  onDelete: () => void
  onClose: () => void
}) {
  const [title, setTitle] = useState(d.title)
  const [description, setDescription] = useState(d.description ?? '')
  const [outcome, setOutcome] = useState(d.outcome ?? '')
  const [tags, setTags] = useState((d.tags ?? []).join(', '))
  // Save-button feedback: flip to a green "Saved" once the write lands.
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle')
  // Subtask checklist (persists immediately via onSetSubtasks, like status/assignee).
  const [newSub, setNewSub] = useState('')
  const [subBusy, setSubBusy] = useState(false)
  const [subErr, setSubErr] = useState(false)
  const subDone = d.subtasks.filter((s) => s.done).length
  // Pass updater fns so concurrent edits merge on the freshest array (see mutate).
  const toggleSub = (id: string) => onSetSubtasks((prev) => prev.map((s) => (s.id === id ? { ...s, done: !s.done } : s)))
  const removeSub = (id: string) => onSetSubtasks((prev) => prev.filter((s) => s.id !== id))
  const addSub = () => { const t = newSub.trim(); if (!t) return; onSetSubtasks((prev) => [...prev, { id: genId(), title: t, done: false }]); setNewSub('') }
  const suggestSubs = async () => {
    setSubBusy(true); setSubErr(false)
    try {
      const titles = await aiDelegationSubtasks({ title: d.title, description: d.description })
      onSetSubtasks((prev) => {
        const have = new Set(prev.map((s) => s.title.toLowerCase()))
        const add = titles.filter((t) => !have.has(t.toLowerCase())).map((t) => ({ id: genId(), title: t, done: false }))
        return add.length ? [...prev, ...add] : prev
      })
    } catch { setSubErr(true) } finally { setSubBusy(false) }
  }

  // email -> display name, for resolving stored mention emails when highlighting.
  const nameByEmail = useMemo(() => new Map(people.map((p) => [p.email.toLowerCase(), p.name])), [people])

  const saveText = async () => {
    if (saveState === 'saving') return
    setSaveState('saving')
    const ok = await Promise.resolve(onPatch({
      title: title.trim() || d.title,
      description: description.trim(),
      outcome: outcome.trim() || undefined,
      tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
    }))
    if (ok === false) { setSaveState('idle'); return } // mutate reported failure — leave button neutral
    setSaveState('saved')
    setTimeout(() => setSaveState('idle'), 1800)
  }

  const lbl: React.CSSProperties = { fontSize: 12, color: 'var(--hh-text-light)', display: 'flex', alignItems: 'center', gap: 5 }

  return (
    <Modal
      title={<span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><MagpieMark size={22} alt="Magpie" /> Delegation</span>}
      onClose={onClose}
      maxWidth={720}
      actions={
        <>
          <button className="hh-btn hh-btn-danger" onClick={onDelete}>Delete</button>
          <span style={{ flex: 1 }} />
          <button className="hh-btn" onClick={onClose}>Close</button>
          <button
            className={`hh-btn ${saveState === 'saved' ? '' : 'hh-btn-primary'}`}
            onClick={saveText}
            disabled={saveState === 'saving'}
            style={saveState === 'saved'
              ? { background: 'var(--hh-mint)', color: '#fff', border: 'none', display: 'inline-flex', alignItems: 'center', gap: 6 }
              : { display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            {saveState === 'saved' ? <><Check size={14} strokeWidth={2.5} /> Saved</> : saveState === 'saving' ? 'Saving…' : 'Save changes'}
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {/* Status pills — active one filled with its status accent */}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {DELEGATION_STATUS_ORDER.map((s) => {
            const on = s === d.status
            return (
              <button
                key={s}
                onClick={() => onStatus(s)}
                style={{
                  fontFamily: 'var(--hh-font-heading)', fontSize: 12, fontWeight: 600, padding: '6px 12px', borderRadius: 8, cursor: 'pointer', transition: 'var(--hh-transition)',
                  border: on ? 'none' : '1px solid var(--hh-border)',
                  background: on ? STATUS_ACCENT[s] : 'var(--surface)',
                  color: on ? '#fff' : 'var(--hh-text-light)',
                }}
              >
                {DELEGATION_STATUS_LABEL[s]}
              </button>
            )
          })}
        </div>

        <input className="hh-input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" />
        <textarea className="hh-input" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Description / context" style={{ resize: 'vertical', fontFamily: 'inherit' }} />

        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <label style={lbl}>Assignee
            <AssigneePicker value={d.assignee} onChange={(email, name) => onSetAssignee(email, name)} style={{ width: 'auto' }} />
          </label>
          <label style={lbl}>Priority
            <select className="hh-select" style={{ width: 'auto' }} value={d.priority} onChange={(e) => onPatch({ priority: e.target.value as DelegationPriority })}>
              {DELEGATION_PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          <label style={lbl}>Due
            <input type="date" className="hh-input" style={{ width: 'auto' }} value={d.dueDate?.slice(0, 10) ?? ''} onChange={(e) => onPatch({ dueDate: e.target.value || undefined })} />
          </label>
          <label style={lbl}>Check-in
            <input type="date" className="hh-input" style={{ width: 'auto' }} value={d.checkInDate?.slice(0, 10) ?? ''} onChange={(e) => onPatch({ checkInDate: e.target.value || undefined })} />
          </label>
        </div>

        <input className="hh-input" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="Tags, comma-separated" />

        {/* Optional link to a Tech Debt item */}
        <label style={lbl}><Link2 size={13} strokeWidth={1.5} /> Linked Tech Debt
          <select
            className="hh-select"
            style={{ width: 'auto', flex: 1 }}
            value={d.link?.type === 'techdebt' ? d.link.id : ''}
            onChange={(e) => {
              const id = e.target.value
              const opt = techDebtOptions.find((o) => o.id === id)
              onSetLink(opt ? { type: 'techdebt', id: opt.id, title: opt.title, route: 'myqueue' } : undefined)
            }}
          >
            <option value="">— none —</option>
            {d.link && d.link.type !== 'techdebt' && <option value={d.link.id}>{d.link.title}</option>}
            {techDebtOptions.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}
          </select>
        </label>

        {d.status === 'done' && (
          <div style={{ background: 'var(--hh-mint-50)', border: '1px solid rgba(67,184,115,.25)', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1, color: 'var(--hh-mint-ink)' }}>Outcome</div>
            <textarea className="hh-input" rows={2} value={outcome} onChange={(e) => setOutcome(e.target.value)} placeholder="What was delivered" style={{ resize: 'vertical', fontFamily: 'inherit' }} />
            <button className="hh-btn" style={{ alignSelf: 'flex-start', background: 'var(--hh-mint)', color: '#fff', border: 'none', display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => onLogWin(outcome.trim())}><Trophy size={14} strokeWidth={1.5} /> Log as a Win</button>
          </div>
        )}

        {/* Subtasks — a simple checklist with an AI suggester */}
        <div style={{ borderTop: '1px solid var(--hh-border-light)', paddingTop: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1, color: 'var(--hh-mid)' }}>
              Subtasks{d.subtasks.length > 0 ? ` · ${subDone}/${d.subtasks.length}` : ''}
            </div>
            <span style={{ flex: 1 }} />
            <button className="hh-btn hh-btn-sm" onClick={suggestSubs} disabled={subBusy} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} title="Let Claude suggest the steps">
              {subBusy ? <Loader2 size={13} style={{ animation: 'hh-spin 0.8s linear infinite' }} /> : <Sparkles size={13} strokeWidth={1.75} />} AI Suggest
            </button>
          </div>
          {subErr && <div style={{ fontSize: 11.5, color: 'var(--hh-amber, #b45309)', marginBottom: 6 }}>Couldn’t suggest subtasks — try again.</div>}
          {d.subtasks.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginBottom: 8 }}>
              {d.subtasks.map((s) => (
                <div key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                  <input type="checkbox" checked={s.done} onChange={() => toggleSub(s.id)} style={{ cursor: 'pointer' }} />
                  <span style={{ flex: 1, textDecoration: s.done ? 'line-through' : 'none', color: s.done ? 'var(--hh-text-light)' : 'var(--hh-dark)' }}>{s.title}</span>
                  <button aria-label="Delete subtask" onClick={() => removeSub(s.id)} style={{ border: 'none', background: 'transparent', cursor: 'pointer', display: 'inline-flex', color: 'var(--hh-mid)', padding: 2 }}>
                    <X size={13} strokeWidth={2} />
                  </button>
                </div>
              ))}
            </div>
          )}
          <div style={{ display: 'flex', gap: 8 }}>
            <input className="hh-input" placeholder="Add a subtask…" value={newSub} onChange={(e) => setNewSub(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') addSub() }} />
            <button className="hh-btn hh-btn-sm" onClick={addSub} disabled={!newSub.trim()}>Add</button>
          </div>
        </div>

        {/* Update thread */}
        <div style={{ borderTop: '1px solid var(--hh-border-light)', paddingTop: 10 }}>
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1, color: 'var(--hh-mid)', marginBottom: 8 }}>Updates</div>
          <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
            <MentionInput
              people={people}
              placeholder="Log a progress note… @mention to notify someone"
              onSubmit={(content, mentions) => onAddUpdate(content, mentions)}
            />
          </div>
          {d.updates.length === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>No updates yet.</div>
          ) : (
            d.updates.map((u) => {
              const names = (u.mentions ?? []).map((e) => nameByEmail.get(e.toLowerCase())).filter((n): n is string => !!n)
              return (
                <div key={u.id} style={{ fontSize: 13, marginBottom: 8, paddingLeft: 8, borderLeft: '2px solid var(--hh-border)' }}>
                  <div style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>{first(u.byName || u.by)} · {fmtDateTime(u.at)}{u.statusAt ? ` · ${DELEGATION_STATUS_LABEL[u.statusAt]}` : ''}</div>
                  <div style={{ whiteSpace: 'pre-wrap' }}>{renderWithMentions(u.content, names)}</div>
                </div>
              )
            })
          )}
        </div>
      </div>
    </Modal>
  )
}
