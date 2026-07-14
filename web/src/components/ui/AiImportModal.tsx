import { useState, type ReactNode } from 'react'
import Modal from './Modal'
import { useToast } from '../ToastProvider'

/**
 * Paste free text → Claude extracts structured rows → review → import. Generic
 * over the row type. `extract` calls the AI; `previewRow` renders one parsed row;
 * `onImport` persists them and returns how many were imported.
 */
export default function AiImportModal<T>({
  title, help, placeholder, extract, previewRow, onImport, onClose,
}: {
  title: string
  help: string
  placeholder: string
  extract: (text: string) => Promise<T[]>
  previewRow: (item: T, i: number) => ReactNode
  onImport: (items: T[]) => Promise<number>
  onClose: () => void
}) {
  const toast = useToast()
  const [text, setText] = useState('')
  const [items, setItems] = useState<T[] | null>(null)
  const [busy, setBusy] = useState(false)

  const doExtract = async () => {
    if (!text.trim()) { toast('Paste something first'); return }
    setBusy(true)
    try {
      const r = await extract(text.trim())
      setItems(r)
      if (!r.length) toast('Nothing recognized — add more detail and try again')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Extraction failed')
    } finally {
      setBusy(false)
    }
  }

  const doImport = async () => {
    if (!items?.length) return
    setBusy(true)
    try {
      const n = await onImport(items)
      toast(`Imported ${n}`)
      onClose()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Import failed — try again')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title={title}
      onClose={onClose}
      maxWidth={680}
      actions={
        <>
          <button className="hh-btn" onClick={onClose} disabled={busy}>Cancel</button>
          {items && items.length > 0
            ? <button className="hh-btn hh-btn-primary" onClick={doImport} disabled={busy}>{busy ? 'Importing…' : `Import ${items.length}`}</button>
            : <button className="hh-btn hh-btn-primary" onClick={doExtract} disabled={busy || !text.trim()}>{busy ? '⏳ Reading…' : '🤖 Extract'}</button>}
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>{help}</div>
        <textarea
          className="hh-input"
          rows={7}
          placeholder={placeholder}
          value={text}
          onChange={(e) => { setText(e.target.value); if (items) setItems(null) }}
          style={{ resize: 'vertical', fontFamily: 'inherit' }}
          autoFocus
        />
        {items && items.length > 0 && (
          <div style={{ borderTop: '1px solid var(--hh-border-light)', paddingTop: 10 }}>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1, color: 'var(--hh-mid)', marginBottom: 8 }}>
              {items.length} found — review, then Import
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 280, overflowY: 'auto' }}>
              {items.map((it, i) => (
                <div key={i} className="hh-card" style={{ padding: '8px 10px' }}>{previewRow(it, i)}</div>
              ))}
            </div>
            <div style={{ fontSize: 11, color: 'var(--hh-text-light)', marginTop: 8 }}>AI-extracted — review before importing.</div>
          </div>
        )}
      </div>
    </Modal>
  )
}
