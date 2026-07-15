import { useRef, useState, type ReactNode } from 'react'
import * as XLSX from 'xlsx'
import Modal from './Modal'
import { useToast } from '../ToastProvider'
import { aiMapColumns, type ImportField } from '../../lib/ai'

type Mode = 'paste' | 'csv'
type Row = Record<string, unknown>

function parseSheet(file: File): Promise<{ columns: string[]; rows: Row[] }> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = (e) => {
      try {
        const wb = XLSX.read(new Uint8Array(e.target!.result as ArrayBuffer), { type: 'array', cellDates: true })
        const ws = wb.Sheets[wb.SheetNames[0]]
        const rows = XLSX.utils.sheet_to_json<Row>(ws, { defval: '' })
        const header = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1 })[0] as string[] | undefined
        const columns = rows.length ? Object.keys(rows[0]) : (header ?? [])
        resolve({ columns, rows })
      } catch (err) {
        reject(err as Error)
      }
    }
    r.onerror = () => reject(new Error('Failed to read file'))
    r.readAsArrayBuffer(file)
  })
}

/**
 * Paste free text → Claude extracts rows, OR upload a CSV/XLSX → Claude auto-maps
 * columns to the target fields (editable) → build. Both converge to a reviewed
 * preview → import. `csvFields`/`fromCsvRow` enable the CSV mode.
 */
export default function AiImportModal<T>({
  title, help, placeholder, extract, previewRow, onImport, onClose, csvFields, fromCsvRow,
}: {
  title: string
  help: string
  placeholder: string
  extract: (text: string) => Promise<T[]>
  previewRow: (item: T, i: number) => ReactNode
  onImport: (items: T[]) => Promise<number>
  onClose: () => void
  csvFields?: ImportField[]
  fromCsvRow?: (get: (fieldKey: string) => string) => T | null
}) {
  const toast = useToast()
  const csvEnabled = !!(csvFields && fromCsvRow)
  const [mode, setMode] = useState<Mode>('paste')
  const [text, setText] = useState('')
  const [items, setItems] = useState<T[] | null>(null)
  const [busy, setBusy] = useState(false)
  // CSV state
  const [fileName, setFileName] = useState('')
  const [columns, setColumns] = useState<string[]>([])
  const [rows, setRows] = useState<Row[]>([])
  const [mapping, setMapping] = useState<Record<string, string>>({})
  const fileRef = useRef<HTMLInputElement>(null)

  const resetBuilt = () => setItems(null)

  const doExtract = async () => {
    if (!text.trim()) { toast('Paste something first'); return }
    setBusy(true)
    try {
      const r = await extract(text.trim())
      setItems(r)
      if (!r.length) toast('Nothing recognized — add more detail and try again')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Extraction failed')
    } finally { setBusy(false) }
  }

  const onFile = async (file: File) => {
    setBusy(true); setItems(null)
    try {
      const parsed = await parseSheet(file)
      setColumns(parsed.columns); setRows(parsed.rows); setFileName(file.name)
      if (!parsed.rows.length) { toast('That file has no rows'); return }
      try { setMapping(await aiMapColumns({ columns: parsed.columns, samples: parsed.rows.slice(0, 3), fields: csvFields! })) }
      catch { setMapping({}); toast('Auto-map failed — set the columns manually') }
    } catch (e) {
      toast('Couldn’t read that file: ' + (e as Error).message)
    } finally { setBusy(false) }
  }

  const build = () => {
    const out: T[] = []
    for (const row of rows) {
      const item = fromCsvRow!((key) => String(row[mapping[key] ?? ''] ?? '').trim())
      if (item) out.push(item)
    }
    setItems(out)
    if (!out.length) toast('No rows matched — check the column mapping')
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
    } finally { setBusy(false) }
  }

  // Footer primary action depends on where we are.
  const primary = items && items.length > 0
    ? <button className="hh-btn hh-btn-primary" onClick={doImport} disabled={busy}>{busy ? 'Importing…' : `Import ${items.length}`}</button>
    : mode === 'paste'
      ? <button className="hh-btn hh-btn-primary" onClick={doExtract} disabled={busy || !text.trim()}>{busy ? '⏳ Reading…' : '🤖 Extract'}</button>
      : columns.length > 0
        ? <button className="hh-btn hh-btn-primary" onClick={build} disabled={busy}>Build {rows.length} row{rows.length === 1 ? '' : 's'}</button>
        : null

  const tab = (m: Mode, label: string) => (
    <button
      className={`hh-btn hh-btn-sm ${mode === m ? 'hh-btn-primary' : ''}`}
      onClick={() => { setMode(m); resetBuilt() }}
    >{label}</button>
  )

  return (
    <Modal
      title={title}
      onClose={onClose}
      maxWidth={680}
      actions={<><button className="hh-btn" onClick={onClose} disabled={busy}>Cancel</button>{primary}</>}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {csvEnabled && (
          <div style={{ display: 'inline-flex', gap: 3, padding: 3, background: 'var(--surface-3)', borderRadius: 8, alignSelf: 'flex-start' }}>
            {tab('paste', 'Paste text')}
            {tab('csv', 'Upload CSV / XLSX')}
          </div>
        )}
        <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>{help}</div>

        {mode === 'paste' ? (
          <textarea
            className="hh-input"
            rows={7}
            placeholder={placeholder}
            value={text}
            onChange={(e) => { setText(e.target.value); if (items) setItems(null) }}
            style={{ resize: 'vertical', fontFamily: 'inherit' }}
            autoFocus
          />
        ) : (
          <div>
            <input ref={fileRef} type="file" accept=".csv,.xlsx,.xls" style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void onFile(f) }} />
            <button className="hh-btn" onClick={() => fileRef.current?.click()} disabled={busy}>📂 {fileName ? `Re-choose (${fileName})` : 'Choose CSV / XLSX'}</button>
            {columns.length > 0 && (
              <div style={{ marginTop: 12 }}>
                <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1, color: 'var(--hh-mid)', marginBottom: 8 }}>
                  Column mapping <span style={{ fontWeight: 400, textTransform: 'none', letterSpacing: 0, color: 'var(--hh-text-light)' }}>· {rows.length} rows · 🤖 auto-matched, adjust as needed</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {csvFields!.map((f) => (
                    <div key={f.key} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                      <span style={{ width: 150, flexShrink: 0 }} title={f.description}>{f.label}</span>
                      <select className="hh-select" style={{ flex: 1 }} value={mapping[f.key] ?? ''} onChange={(e) => { setMapping((m) => ({ ...m, [f.key]: e.target.value })); resetBuilt() }}>
                        <option value="">— skip —</option>
                        {columns.map((c) => <option key={c} value={c}>{c}</option>)}
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {items && items.length > 0 && (
          <div style={{ borderTop: '1px solid var(--hh-border-light)', paddingTop: 10 }}>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1, color: 'var(--hh-mid)', marginBottom: 8 }}>{items.length} found — review, then Import</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 280, overflowY: 'auto' }}>
              {items.map((it, i) => <div key={i} className="hh-card" style={{ padding: '8px 10px' }}>{previewRow(it, i)}</div>)}
            </div>
            <div style={{ fontSize: 11, color: 'var(--hh-text-light)', marginTop: 8 }}>Review before importing.</div>
          </div>
        )}
      </div>
    </Modal>
  )
}
