import { useState } from 'react'
import { useBlob, useSaveBlob } from '../../lib/hooks'
import { useCurrentUser } from '../../lib/auth'
import { useToast } from '../../components/ToastProvider'
import { genId } from '../../lib/util'

/**
 * Shared team worklist — a backlog every logged-in user sees. Add items, claim
 * one while you work it, log notes/progress, then return it to the queue or
 * close it out. Persists to the shared team-worklist.json blob.
 */

interface Note {
  id: string
  at: string
  by: string
  byName: string
  text: string
}
interface Item {
  id: string
  title: string
  description?: string
  status: 'Open' | 'In Progress' | 'Done'
  claimedBy?: string
  claimedByName?: string
  claimedAt?: string
  notes: Note[]
  createdBy: string
  createdByName: string
  createdAt: string
  closedAt?: string
}
interface Worklist {
  items: Item[]
}

const BLOB = 'team-worklist.json'
const STATUS_BADGE: Record<string, string> = {
  Open: 'hh-badge-info',
  'In Progress': 'hh-badge-warning',
  Done: 'hh-badge-success',
}
const fmt = (iso?: string) => (iso ? new Date(iso).toLocaleString() : '')
const first = (name: string) => name.split(/\s+/)[0]

export default function TeamWorklist() {
  const q = useBlob<Worklist>(BLOB)
  const saveBlob = useSaveBlob<Worklist>(BLOB)
  const { data: user } = useCurrentUser()
  const toast = useToast()
  const me = user?.email ?? 'local-user'
  const myName = user?.name ?? me

  const [title, setTitle] = useState('')
  const [desc, setDesc] = useState('')
  const [expanded, setExpanded] = useState<string | null>(null)
  const [noteDraft, setNoteDraft] = useState<Record<string, string>>({})
  const [filter, setFilter] = useState<'active' | 'mine' | 'all'>('active')

  const items = q.data?.items ?? []

  // Guard: never persist over real data while a load is pending or errored.
  const save = async (mutate: (d: Worklist) => void) => {
    if (q.isPending || q.isError) {
      toast('Still loading — try again in a moment')
      return
    }
    const draft: Worklist = structuredClone(q.data ?? { items: [] })
    if (!draft.items) draft.items = []
    mutate(draft)
    try {
      await saveBlob.mutateAsync(draft)
    } catch {
      toast('Save failed (temporary) — try again')
    }
  }

  const add = async () => {
    if (!title.trim()) {
      toast('Give the item a title')
      return
    }
    const now = new Date().toISOString()
    await save((d) =>
      d.items.unshift({
        id: genId(),
        title: title.trim(),
        description: desc.trim(),
        status: 'Open',
        notes: [],
        createdBy: me,
        createdByName: myName,
        createdAt: now,
      }),
    )
    setTitle('')
    setDesc('')
    toast('Added to the team worklist')
  }

  const claim = (id: string) =>
    save((d) => {
      const it = d.items.find((x) => x.id === id)
      if (!it) return
      it.status = 'In Progress'
      it.claimedBy = me
      it.claimedByName = myName
      it.claimedAt = new Date().toISOString()
    })

  const requeue = (id: string) =>
    save((d) => {
      const it = d.items.find((x) => x.id === id)
      if (!it) return
      it.status = 'Open'
      it.claimedBy = undefined
      it.claimedByName = undefined
      it.claimedAt = undefined
    })

  const close = (id: string) =>
    save((d) => {
      const it = d.items.find((x) => x.id === id)
      if (!it) return
      it.status = 'Done'
      it.closedAt = new Date().toISOString()
    })

  const reopen = (id: string) =>
    save((d) => {
      const it = d.items.find((x) => x.id === id)
      if (!it) return
      it.status = it.claimedBy ? 'In Progress' : 'Open'
      it.closedAt = undefined
    })

  const addNote = async (id: string) => {
    const text = (noteDraft[id] || '').trim()
    if (!text) return
    await save((d) => {
      const it = d.items.find((x) => x.id === id)
      if (!it) return
      it.notes = it.notes || []
      it.notes.push({ id: genId(), at: new Date().toISOString(), by: me, byName: myName, text })
    })
    setNoteDraft((p) => ({ ...p, [id]: '' }))
  }

  const del = (id: string) =>
    save((d) => {
      d.items = d.items.filter((x) => x.id !== id)
    })

  if (q.isError)
    return (
      <div className="hh-state">
        <p>Couldn’t load the team worklist (temporary). Refresh to retry.</p>
      </div>
    )

  const shown = items.filter((it) => {
    if (filter === 'active') return it.status !== 'Done'
    if (filter === 'mine') return it.claimedBy === me && it.status !== 'Done'
    return true
  })
  const openCount = items.filter((i) => i.status === 'Open').length
  const wipCount = items.filter((i) => i.status === 'In Progress').length

  return (
    <div>
      <div className="hh-card" style={{ marginBottom: 16 }}>
        <div className="hh-card-header">
          <span className="hh-card-title">👥 Add to the team worklist</span>
          <span style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>
            {openCount} open · {wipCount} in progress
          </span>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <input
            className="hh-input"
            style={{ flex: '1 1 220px' }}
            placeholder="What needs doing? (title)"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void add()
            }}
          />
          <input
            className="hh-input"
            style={{ flex: '2 1 300px' }}
            placeholder="Optional detail / context"
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
          />
          <button className="hh-btn hh-btn-primary" onClick={add}>
            + Add
          </button>
        </div>
      </div>

      <div className="hh-toolbar-group" style={{ marginBottom: 12 }}>
        {(['active', 'mine', 'all'] as const).map((f) => (
          <button
            key={f}
            className={`hh-btn hh-btn-sm ${filter === f ? 'hh-btn-primary' : ''}`}
            onClick={() => setFilter(f)}
          >
            {f === 'active' ? 'Active' : f === 'mine' ? 'Mine' : 'All'}
          </button>
        ))}
      </div>

      {q.isPending ? (
        <div className="hh-state">
          <div className="hh-spinner" />
          <span>Loading team worklist…</span>
        </div>
      ) : shown.length === 0 ? (
        <div className="hh-card">
          <div className="hh-state">
            <div style={{ fontSize: 40, marginBottom: 8 }}>🗒️</div>
            <p>No items{filter !== 'all' ? ' in this view' : ''}. Add something the team needs to circle back on.</p>
          </div>
        </div>
      ) : (
        shown.map((it) => {
          const open = expanded === it.id
          const mine = it.claimedBy === me
          return (
            <div key={it.id} className="hh-card" style={{ marginBottom: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span className={`hh-badge ${STATUS_BADGE[it.status]}`}>{it.status}</span>
                    <strong>{it.title}</strong>
                    {it.claimedByName && it.status !== 'Done' && (
                      <span style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>
                        · {mine ? 'you' : first(it.claimedByName)} working it
                      </span>
                    )}
                    {it.notes.length > 0 && (
                      <span style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>💬 {it.notes.length}</span>
                    )}
                  </div>
                  {it.description && (
                    <div style={{ fontSize: 13, color: 'var(--hh-text-light)', marginTop: 3 }}>{it.description}</div>
                  )}
                  <div style={{ fontSize: 11, color: 'var(--hh-text-light)', marginTop: 3 }}>
                    added by {first(it.createdByName)} · {fmt(it.createdAt)}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                  {it.status === 'Open' && (
                    <button className="hh-btn hh-btn-sm hh-btn-primary" onClick={() => claim(it.id)}>
                      Claim
                    </button>
                  )}
                  {it.status === 'In Progress' && (
                    <>
                      <button className="hh-btn hh-btn-sm" onClick={() => requeue(it.id)}>
                        ↩ Return
                      </button>
                      <button className="hh-btn hh-btn-sm hh-btn-success" onClick={() => close(it.id)}>
                        ✓ Close
                      </button>
                    </>
                  )}
                  {it.status === 'Done' && (
                    <button className="hh-btn hh-btn-sm" onClick={() => reopen(it.id)}>
                      ↺ Reopen
                    </button>
                  )}
                  <button className="hh-btn hh-btn-sm" onClick={() => setExpanded(open ? null : it.id)}>
                    {open ? 'Hide' : 'Notes'}
                  </button>
                </div>
              </div>
              {open && (
                <div style={{ marginTop: 12, borderTop: '1px solid var(--hh-border-light)', paddingTop: 12 }}>
                  {(it.notes || []).map((n) => (
                    <div key={n.id} style={{ fontSize: 13, marginBottom: 6 }}>
                      <span style={{ color: 'var(--hh-text-light)', fontSize: 11 }}>
                        {first(n.byName || n.by)} · {fmt(n.at)}
                      </span>
                      <div>{n.text}</div>
                    </div>
                  ))}
                  <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                    <input
                      className="hh-input"
                      placeholder="Add a progress note…"
                      value={noteDraft[it.id] || ''}
                      onChange={(e) => setNoteDraft((p) => ({ ...p, [it.id]: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void addNote(it.id)
                      }}
                    />
                    <button className="hh-btn hh-btn-sm" onClick={() => addNote(it.id)}>
                      Add note
                    </button>
                    <button
                      className="hh-btn hh-btn-sm hh-btn-danger"
                      onClick={() => {
                        if (confirm('Delete this worklist item?')) del(it.id)
                      }}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              )}
            </div>
          )
        })
      )}
    </div>
  )
}
