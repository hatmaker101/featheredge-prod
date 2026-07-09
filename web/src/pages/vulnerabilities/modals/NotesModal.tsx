import { useState } from 'react'
import Modal from '../../../components/ui/Modal'
import { fmtDateTime, noteThread } from '../../../lib/vulnerabilities'
import { useVuln } from '../vulnStore'

export default function NotesModal({ cveId }: { cveId: string }) {
  const { data, userName, addNote, close, toast } = useVuln()
  const v = data.vulns.find((x) => x.cveId === cveId)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  if (!v) return null
  const thread = noteThread(v)

  const submit = async () => {
    const t = text.trim()
    if (!t) return
    setBusy(true)
    try {
      await addNote(cveId, t)
      setText('')
    } catch {
      /* toast already shown by save */
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title={
        <span>
          💬 Notes — {v.cveId}
          {v.title && (
            <div style={{ fontSize: 12, fontWeight: 400, color: 'var(--hh-text-light)' }}>{v.title.slice(0, 120)}</div>
          )}
        </span>
      }
      onClose={close}
      actions={
        <>
          <button className="hh-btn" onClick={close}>
            Close
          </button>
          <button
            className="hh-btn hh-btn-primary"
            disabled={busy || !text.trim()}
            onClick={() => {
              void submit()
              if (!text.trim()) toast('Enter a note first')
            }}
          >
            ➕ Add note
          </button>
        </>
      }
    >
      <div style={{ maxHeight: '40vh', overflow: 'auto', marginBottom: 12 }}>
        {thread.length === 0 ? (
          <div style={{ fontSize: 13, color: 'var(--hh-text-light)' }}>No notes yet — start the thread below.</div>
        ) : (
          thread.map((n) => (
            <div
              key={n.id}
              style={{
                borderLeft: '3px solid var(--hh-border-light)',
                padding: '6px 10px',
                marginBottom: 8,
                background: 'var(--surface-3)',
                borderRadius: 4,
              }}
            >
              <div style={{ fontSize: 11, color: 'var(--hh-text-light)', marginBottom: 2 }}>
                <strong>{n.byName || n.by || 'unknown'}</strong> · {fmtDateTime(n.at)}
              </div>
              <div style={{ whiteSpace: 'pre-wrap', fontSize: 13 }}>{n.text}</div>
            </div>
          ))
        )}
      </div>
      <textarea
        className="hh-textarea"
        style={{ minHeight: 72, fontSize: 13 }}
        placeholder="Add a note…"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div style={{ fontSize: 11, color: 'var(--hh-text-light)', marginTop: 6 }}>
        Signed as <strong>{userName}</strong>
      </div>
    </Modal>
  )
}
