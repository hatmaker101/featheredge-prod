import { useRef, useState } from 'react'
import * as XLSX from 'xlsx'
import { useDlp } from './dlpStore'
import QueueTable from './QueueTable'
import {
  DEFAULT_QUEUE_FILTER,
  paHashId,
  paPriorityScore,
  type GenAiRecord,
  type QueueFilter,
} from '../../lib/dlp'

type Row = Record<string, unknown>

interface Preview {
  fileName: string
  total: number
  toImport: number
  dlpHits: number
  users: number
}

const s = (v: unknown): string => (v == null ? '' : String(v))

function parseXlsx(file: File): Promise<Row[]> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = (e) => {
      try {
        const wb = XLSX.read(new Uint8Array(e.target!.result as ArrayBuffer), { type: 'array' })
        const ws = wb.Sheets[wb.SheetNames[0]]
        resolve(XLSX.utils.sheet_to_json<Row>(ws, { defval: '' }))
      } catch (err) {
        reject(err as Error)
      }
    }
    reader.onerror = () => reject(new Error('Failed to read file'))
    reader.readAsArrayBuffer(file)
  })
}

const hasPrompt = (r: Row) => {
  const p = s(r['Prompt']).trim().toLowerCase()
  return p !== '' && p !== 'none'
}

export default function DlpManualImport() {
  const q = useDlp()
  const [filter, setFilter] = useState<QueueFilter>(DEFAULT_QUEUE_FILTER)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  if (q.paState.isError)
    return (
      <div className="hh-state">
        <p>Couldn’t load manual-import data (temporary). Refresh to retry.</p>
      </div>
    )
  if (q.paState.isPending)
    return (
      <div className="hh-state">
        <div className="hh-spinner" />
        <span>Loading…</span>
      </div>
    )

  const recs = q.pa.records
  const history = [...q.pa.syncHistory].reverse().slice(0, 8)

  const onPreview = async () => {
    const file = fileRef.current?.files?.[0]
    if (!file) return
    setError('')
    setPreview(null)
    try {
      const rows = await parseXlsx(file)
      const withPrompt = rows.filter(hasPrompt)
      const allowed = withPrompt.filter((r) => s(r['Policy Action']).trim() === 'Allowed')
      const dlpHits = allowed.filter((r) => {
        const e = s(r['DLP Engine']).toLowerCase()
        return e !== '' && e !== 'none'
      })
      const users = new Set(allowed.map((r) => s(r['User'])).filter(Boolean))
      setPreview({ fileName: file.name, total: rows.length, toImport: allowed.length, dlpHits: dlpHits.length, users: users.size })
    } catch (e) {
      setError('Failed to parse file: ' + (e as Error).message)
    }
  }

  const doImport = async () => {
    const file = fileRef.current?.files?.[0]
    if (!file) return
    setBusy(true)
    try {
      const rows = await parseXlsx(file)
      const now = new Date().toISOString()
      const byUser = q.userEmail
      let added = 0
      let updated = 0
      let skipped = 0
      await q.savePa((d) => {
        for (const row of rows) {
          if (!hasPrompt(row)) {
            skipped++
            continue
          }
          if (s(row['Policy Action']).trim() !== 'Allowed') {
            skipped++
            continue
          }
          const id = paHashId([s(row['Logged Time']), s(row['User']), s(row['URL'])].join('|'))
          const rec: GenAiRecord = {
            id,
            record_id: id,
            disposition: { status: 'new', by: '', at: '', note: '' },
            logged_time: s(row['Logged Time']),
            user: s(row['User']),
            department: s(row['Department']),
            location: s(row['Location']),
            app_name: s(row['Cloud Application']),
            app_class: s(row['Cloud Application Class']),
            app_status: s(row['Application Status']),
            url_category: s(row['URL Category']),
            action: s(row['Policy Action']),
            risk_index: parseInt(s(row['Risk Index'])) || 0,
            sent_bytes: parseInt(s(row['Sent Bytes'])) || 0,
            received_bytes: parseInt(s(row['Received Bytes'])) || 0,
            total_bytes: parseInt(s(row['Total Bytes'])) || 0,
            dlp_engine: s(row['DLP Engine']),
            dlp_dictionaries: s(row['DLP Dictionaries']),
            severity: s(row['Severity']),
            prompt_classification: s(row['Prompt Classification']),
            other_dlp_rules: s(row['Other DLP Rules']),
            prompt_present: true,
          }
          rec.priority_score = paPriorityScore(rec)
          const idx = d.records.findIndex((r) => r.id === id)
          if (idx >= 0) {
            rec.disposition = d.records[idx].disposition
            rec.importedAt = d.records[idx].importedAt
            rec.importedBy = d.records[idx].importedBy
            d.records[idx] = rec
            updated++
          } else {
            rec.importedAt = now
            rec.importedBy = byUser
            d.records.push(rec)
            added++
          }
        }
        d.syncHistory.push({ id: paHashId(now + file.name), source: file.name, runAt: now, added, updated, skipped, importedBy: byUser })
      })
      q.toast(`Imported: ${added} new, ${updated} updated, ${skipped} skipped`)
      setPreview(null)
      if (fileRef.current) fileRef.current.value = ''
    } catch (e) {
      q.toast('Import failed: ' + (e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const setDisposition = (id: string, status: string) => {
    q.savePa((d) => {
      const rec = d.records.find((r) => r.id === id)
      if (!rec) return
      rec.disposition = { ...rec.disposition, status, by: q.userEmail, at: new Date().toISOString() }
    })
      .then(() => q.toast('Disposition saved'))
      .catch(() => {})
  }

  const stat = (n: number | string, label: string, color?: string) => (
    <div style={{ textAlign: 'center' }}>
      <div style={{ fontSize: 24, fontWeight: 700, color }}>{n}</div>
      <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>{label}</div>
    </div>
  )

  return (
    <div style={{ padding: 8 }}>
      <h2 style={{ fontFamily: 'var(--hh-font-accent)', fontSize: 20, margin: '0 0 6px' }}>📂 Manual Import</h2>
      <p style={{ color: 'var(--hh-text-light)', fontSize: 14, margin: '0 0 20px' }}>
        Backup ingest via XLSX export from the Zscaler admin console. The{' '}
        <strong>Prompt column is stripped in your browser</strong> — no content is ever sent to the server.
      </p>

      <div
        className="hh-card"
        style={{ border: '2px dashed var(--hh-border)', textAlign: 'center', padding: '28px 20px', marginBottom: 16 }}
      >
        <div style={{ fontSize: 28, marginBottom: 8 }}>📂</div>
        <div style={{ fontSize: 13, color: 'var(--hh-text-light)', marginBottom: 14 }}>
          Export from Zscaler: Analytics → Web Insights → filter Prompt is not null → Export XLSX
        </div>
        <input ref={fileRef} type="file" accept=".xlsx,.xls" style={{ display: 'none' }} onChange={onPreview} />
        <button className="hh-btn hh-btn-primary" onClick={() => fileRef.current?.click()}>
          Choose XLSX File
        </button>
      </div>

      {error && <div style={{ color: 'var(--hh-danger)', fontSize: 13 }}>{error}</div>}
      {preview && (
        <>
          <div className="hh-card">
            <div style={{ fontWeight: 600, marginBottom: 12 }}>File Preview — {preview.fileName}</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(140px,1fr))', gap: 12 }}>
              {stat(preview.total, 'Total rows')}
              {stat(preview.toImport, 'To import', 'var(--hh-frost-ink)')}
              {stat(preview.dlpHits, 'DLP hits', 'var(--hh-amber)')}
              {stat(preview.users, 'Unique users')}
            </div>
            <div style={{ marginTop: 12, fontSize: 12, color: 'var(--hh-text-light)' }}>
              Prompt column will be stripped. Only metadata will be stored.
            </div>
          </div>
          {preview.toImport > 0 && (
            <div style={{ marginTop: 12 }}>
              <div
                style={{
                  background: 'var(--hh-warning-bg)',
                  border: '1px solid var(--hh-amber-bd)',
                  borderRadius: 6,
                  padding: '10px 14px',
                  fontSize: 12,
                  marginBottom: 12,
                }}
              >
                ⚠️ <strong>PHI check:</strong> verify no prompt content appears in the queue after importing.
              </div>
              <button className="hh-btn hh-btn-primary" onClick={doImport} disabled={busy}>
                Import Records
              </button>
            </div>
          )}
        </>
      )}

      {history.length > 0 && (
        <div style={{ marginTop: 24 }}>
          <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>Import History</div>
          <table className="hh-table">
            <thead>
              <tr>
                <th>File</th>
                <th>When</th>
                <th>Added</th>
                <th>Updated</th>
                <th>Skipped</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h, i) => (
                <tr key={h.id || i}>
                  <td style={{ fontSize: 12 }}>{h.source || ''}</td>
                  <td style={{ fontSize: 12 }}>{(h.runAt || '').slice(0, 16).replace('T', ' ')}</td>
                  <td>{h.added || 0}</td>
                  <td>{h.updated || 0}</td>
                  <td>{h.skipped || 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {recs.length > 0 && (
        <div style={{ marginTop: 32 }}>
          <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 12 }}>
            Imported Records <span style={{ fontWeight: 400, color: 'var(--hh-text-light)' }}>({recs.length})</span>
          </div>
          <QueueTable records={recs} filter={filter} setFilter={setFilter} onDisposition={setDisposition} />
        </div>
      )}
    </div>
  )
}
