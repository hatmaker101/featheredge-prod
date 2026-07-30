import { useRef, useState } from 'react'
import PageHeader from '../../components/PageHeader'
import SearchBox from '../../components/ui/SearchBox'
import ExportMenu from '../../components/ui/ExportMenu'
import { parseCsv } from '../../lib/csv'
import {
  exportPhishingCsv,
  filterPhishingByStatus,
  filterPhishingRecords,
  fmtPhishingDate,
  phishingCounts,
  phishingHashId,
  phishingSeverity,
  phishingSeverityBadge,
  type PhishingInteraction,
  type PhishingRecord,
  type PhishingSeverity,
  type PhishingStatus,
} from '../../lib/phishing'
import { useDlp } from './dlpStore'

type PhishingTab = 'dashboard' | 'import'

const s = (v: unknown): string => (v == null ? '' : String(v)).trim()

function readTextFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = (e) => resolve(String(e.target?.result ?? ''))
    reader.onerror = () => reject(new Error('Failed to read file'))
    reader.readAsText(file)
  })
}

interface ParsedRow {
  name: string
  email: string
  title: string
  department: string
  campaign: string
  campaignDate: string
  status: string
  interaction: string
}

// The export has no single "Date" column — the timestamp lives in whichever of
// these is populated for that row's status (Unread rows have none, left blank).
// Checked worst-first; in practice exactly one of these is ever non-empty per row,
// including Clicked/Replied rows (those have no time column of their own — the
// timestamp shows up under "Phishing Read Time" since reading precedes both).
const DATE_COLUMNS = ['Phishing Phished Time', 'Phishing Reported Time', 'Phishing Deleted Time', 'Phishing Read Time']

function toParsedRows(text: string): ParsedRow[] {
  const { header, rows } = parseCsv(text)
  const idx = (name: string) => header.indexOf(name)
  const iName = idx('Name')
  const iEmail = idx('Email')
  const iTitle = idx('Title')
  const iDept = idx('Department')
  const iDateCols = DATE_COLUMNS.map(idx)
  const iCampaign = idx('Phishing Simulation')
  const iStatus = idx('Phishing Simulation Status')
  const iInteraction = idx('Phishing Interaction')
  return rows.map((row) => ({
    name: s(row[iName]),
    email: s(row[iEmail]),
    title: s(row[iTitle]),
    department: s(row[iDept]),
    campaign: s(row[iCampaign]),
    campaignDate: iDateCols.map((i) => s(row[i])).find((v) => v) || '',
    status: s(row[iStatus]),
    interaction: s(row[iInteraction]),
  }))
}

interface Preview {
  fileName: string
  total: number
  toImport: number
  users: number
  highRisk: number
}

/** Clickable severity-count badge — same dim/outline/toggle pattern as ZCC's ZiaFilterBadge. */
function PhishingFilterBadge({
  cls,
  label,
  active,
  dim,
  onClick,
}: {
  cls: string
  label: string
  active: boolean
  dim: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className={`hh-badge ${cls}`}
      onClick={onClick}
      title={active ? 'Click to clear this filter' : 'Click to show only these records'}
      style={{
        cursor: 'pointer',
        border: 'none',
        font: 'inherit',
        opacity: dim ? 0.5 : 1,
        outline: active ? '2px solid currentColor' : 'none',
        outlineOffset: 1,
      }}
    >
      {label}
    </button>
  )
}

const SEVERITY_META: { key: PhishingSeverity; cls: string; label: (n: number) => string }[] = [
  { key: 'phished', cls: 'hh-badge-danger', label: (n) => `${n} phished` },
  { key: 'clicked', cls: 'hh-badge-danger', label: (n) => `${n} clicked link` },
  { key: 'replied', cls: 'hh-badge-warning', label: (n) => `${n} replied` },
  { key: 'read', cls: 'hh-badge-warning', label: (n) => `${n} read` },
  { key: 'no-engagement', cls: 'hh-badge-neutral', label: (n) => `${n} no engagement` },
  { key: 'reported', cls: 'hh-badge-success', label: (n) => `${n} reported` },
]

export default function DlpPhishingSimulation() {
  const q = useDlp()
  const [tab, setTab] = useState<PhishingTab>('dashboard')
  const [search, setSearch] = useState('')
  const [severityFilter, setSeverityFilter] = useState<PhishingSeverity | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [cleaning, setCleaning] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  if (q.phishingState.isError)
    return (
      <div className="hh-state">
        <p>Couldn’t load phishing simulation data (temporary). Refresh to retry.</p>
      </div>
    )
  if (q.phishingState.isPending)
    return (
      <div className="hh-state">
        <div className="hh-spinner" />
        <span>Loading phishing simulation data…</span>
      </div>
    )

  const records = q.phishing.records
  const history = [...q.phishing.syncHistory].reverse().slice(0, 8)
  const counts = phishingCounts(records)
  const countFor: Record<PhishingSeverity, number> = {
    phished: counts.phished,
    clicked: counts.clicked,
    replied: counts.replied,
    read: counts.read,
    'no-engagement': counts.noEngagement,
    reported: counts.reported,
  }
  const searched = filterPhishingRecords(records, search)
  const filtered = filterPhishingByStatus(searched, severityFilter)
  // Pre-fix imports always had a blank Date, even for statuses that should have one
  // (Read/Reported/Deleted/Phished). A blank Date is only legitimate for Unread.
  const staleRecords = records.filter((r) => !r.campaignDate && r.status !== 'Unread')

  const removeStaleRecords = async () => {
    setCleaning(true)
    try {
      const ids = new Set(staleRecords.map((r) => r.id))
      await q.savePhishing((d) => {
        d.records = d.records.filter((r) => !ids.has(r.id))
      })
      q.toast(`Removed ${ids.size} stale blank-date record(s)`)
    } catch (e) {
      q.toast('Cleanup failed: ' + (e as Error).message)
    } finally {
      setCleaning(false)
    }
  }

  const onPreview = async () => {
    const file = fileRef.current?.files?.[0]
    if (!file) return
    setError('')
    setPreview(null)
    try {
      const parsed = toParsedRows(await readTextFile(file))
      const withEmail = parsed.filter((r) => r.email)
      const users = new Set(withEmail.map((r) => r.email.toLowerCase()))
      const highRisk = withEmail.filter((r) => {
        const sev = phishingSeverity({ status: r.status as PhishingStatus, interaction: r.interaction as PhishingInteraction })
        return sev === 'phished' || sev === 'clicked'
      })
      setPreview({ fileName: file.name, total: parsed.length, toImport: withEmail.length, users: users.size, highRisk: highRisk.length })
    } catch (e) {
      setError('Failed to parse file: ' + (e as Error).message)
    }
  }

  const doImport = async () => {
    const file = fileRef.current?.files?.[0]
    if (!file) return
    setBusy(true)
    try {
      const parsed = toParsedRows(await readTextFile(file))
      const now = new Date().toISOString()
      const byUser = q.userEmail
      let added = 0
      let updated = 0
      let skipped = 0
      await q.savePhishing((d) => {
        for (const row of parsed) {
          if (!row.email) {
            skipped++
            continue
          }
          const id = phishingHashId([row.email.toLowerCase(), row.campaign, row.campaignDate].join('|'))
          const rec: PhishingRecord = {
            id,
            name: row.name,
            email: row.email,
            title: row.title,
            department: row.department,
            campaign: row.campaign,
            campaignDate: row.campaignDate,
            status: (row.status || 'Unread') as PhishingStatus,
            interaction: (row.interaction || '') as PhishingInteraction,
            importedAt: now,
            importedBy: byUser,
          }
          const idx = d.records.findIndex((r) => r.id === id)
          if (idx >= 0) {
            rec.importedAt = d.records[idx].importedAt
            rec.importedBy = d.records[idx].importedBy
            d.records[idx] = rec
            updated++
          } else {
            d.records.push(rec)
            added++
          }
        }
        d.syncHistory.push({ id: phishingHashId(now + file.name), source: file.name, runAt: now, added, updated, skipped, importedBy: byUser })
      })
      q.toast(`Imported: ${added} new, ${updated} updated, ${skipped} skipped`)
      setPreview(null)
      if (fileRef.current) fileRef.current.value = ''
      setTab('dashboard')
    } catch (e) {
      q.toast('Import failed: ' + (e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const stat = (n: number | string, label: string, color?: string) => (
    <div style={{ textAlign: 'center' }}>
      <div style={{ fontSize: 24, fontWeight: 700, color }}>{n}</div>
      <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>{label}</div>
    </div>
  )

  return (
    <>
      <PageHeader
        eyebrow="DLP audit"
        title="Phishing Simulation"
        sub="Per-user results from Check Point Harmony Email & Collaboration's simulated phishing campaigns."
      />

      <div className="hh-tabs">
        <button className={`hh-tab ${tab === 'dashboard' ? 'active' : ''}`} onClick={() => setTab('dashboard')}>
          Dashboard
        </button>
        <button className={`hh-tab ${tab === 'import' ? 'active' : ''}`} onClick={() => setTab('import')}>
          Import
        </button>
      </div>

      {tab === 'dashboard' && (
        <>
          {staleRecords.length > 0 && (
            <div
              className="hh-card"
              style={{
                background: 'var(--hh-warning-bg)',
                border: '1px solid var(--hh-amber-bd)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 8,
                marginBottom: 12,
              }}
            >
              <span style={{ fontSize: 13 }}>
                ⚠ {staleRecords.length} stale blank-date record(s) from before the Date-column fix — safe to remove
                now that re-imported data has correct dates.
              </span>
              <button className="hh-btn hh-btn-primary" disabled={cleaning} onClick={removeStaleRecords}>
                {cleaning ? 'Removing…' : 'Remove stale records'}
              </button>
            </div>
          )}
          <div className="hh-toolbar">
            <div className="hh-toolbar-group">
              <button
                type="button"
                className="hh-badge hh-badge-neutral"
                onClick={() => setSeverityFilter(null)}
                title="Show all records"
                style={{ cursor: 'pointer', border: 'none', font: 'inherit' }}
              >
                {records.length} record(s)
              </button>
              {SEVERITY_META.filter((m) => countFor[m.key] > 0).map((m) => (
                <PhishingFilterBadge
                  key={m.key}
                  cls={m.cls}
                  label={m.label(countFor[m.key])}
                  active={severityFilter === m.key}
                  dim={severityFilter !== null && severityFilter !== m.key}
                  onClick={() => setSeverityFilter(severityFilter === m.key ? null : m.key)}
                />
              ))}
            </div>
            <div className="hh-toolbar-group">
              <ExportMenu
                viewCount={filtered.length}
                allCount={records.length}
                onExport={(scope) => exportPhishingCsv(scope, records, filtered)}
              />
              <SearchBox value={search} placeholder="Search name / email / department / campaign…" width={260} onSubmit={setSearch} />
            </div>
          </div>

          {records.length === 0 ? (
            <div className="hh-card" style={{ marginTop: 12 }}>
              No phishing simulation data yet. Switch to the <strong>Import</strong> tab to upload a campaign export.
            </div>
          ) : filtered.length === 0 ? (
            <div className="hh-card" style={{ marginTop: 12 }}>No records match the current filter.</div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="hh-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Email</th>
                    <th>Department</th>
                    <th>Title</th>
                    <th>Campaign</th>
                    <th>Date</th>
                    <th>Status</th>
                    <th>Interaction</th>
                    <th>Severity</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((r) => {
                    const badge = phishingSeverityBadge(r)
                    return (
                      <tr key={r.id}>
                        <td>{r.name || '—'}</td>
                        <td>{r.email}</td>
                        <td>{r.department || '—'}</td>
                        <td>{r.title || '—'}</td>
                        <td>{r.campaign || '—'}</td>
                        <td>{fmtPhishingDate(r.campaignDate)}</td>
                        <td>{r.status}</td>
                        <td>{r.interaction || '—'}</td>
                        <td>
                          <span className={`hh-badge ${badge.cls}`} style={{ fontSize: 10 }}>
                            {badge.label}
                          </span>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {tab === 'import' && (
        <div style={{ padding: 8 }}>
          <p style={{ color: 'var(--hh-text-light)', fontSize: 14, margin: '0 0 20px' }}>
            Export from Check Point Harmony's phishing simulation results page as CSV. Each export represents one
            campaign/period — re-uploading a file adds to history and updates matching records rather than
            replacing them.
          </p>

          <div
            className="hh-card"
            style={{ border: '2px dashed var(--hh-border)', textAlign: 'center', padding: '28px 20px', marginBottom: 16 }}
          >
            <div style={{ fontSize: 28, marginBottom: 8 }}>🎣</div>
            <div style={{ fontSize: 13, color: 'var(--hh-text-light)', marginBottom: 14 }}>
              Columns expected: Name, Email, Title, Department, Phishing Simulation, Phishing Simulation Status,
              Phishing Interaction, Phishing Read Time, Phishing Deleted Time, Phishing Reported Time, Phishing
              Phished Time
            </div>
            <input ref={fileRef} type="file" accept=".csv" style={{ display: 'none' }} onChange={onPreview} />
            <button className="hh-btn hh-btn-primary" onClick={() => fileRef.current?.click()}>
              Choose CSV File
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
                  {stat(preview.users, 'Unique users')}
                  {stat(preview.highRisk, 'Phished / clicked', 'var(--hh-danger)')}
                </div>
              </div>
              {preview.toImport > 0 && (
                <div style={{ marginTop: 12 }}>
                  <button className="hh-btn hh-btn-primary" onClick={doImport} disabled={busy}>
                    {busy ? 'Importing…' : 'Import Records'}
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
        </div>
      )}
    </>
  )
}
