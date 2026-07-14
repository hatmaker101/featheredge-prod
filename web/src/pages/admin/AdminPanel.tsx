import { useCallback, useEffect, useState } from 'react'
import PageHeader from '../../components/PageHeader'
import { useToast } from '../../components/ToastProvider'
import { callAction, listRecords, loadBlob } from '../../lib/api'

/**
 * Admin / maintenance panel — storage sizes + one-click migrations, all via the
 * app's authenticated fetch (no browser console needed). Reached at /admin.
 */

const CAP_KB = 2048 // Cosmos per-item limit

const BLOBS: string[] = [
  'firewall-data.json',
  'identity-data.json',
  'identity-roles-members.json',
  'identity-riskdetections.json',
  'identity-arm-roles.json',
  'identity-member-accounts.json',
  'identity-apps.json',
  'dlp-data.json',
  'purview-labels.json',
  'genai-audit-queue.json',
  'genai-manual-import.json',
  'vulnerability-data.json',
  'vulnerability-meta.json',
  'patch-data.json',
  'activity-log.json',
  'posture-history.json',
]

interface Row {
  name: string
  kb: number | null
  detail: string
}

function sizeKb(o: unknown): number {
  return +(new Blob([JSON.stringify(o ?? null)]).size / 1024).toFixed(1)
}

function topCounts(o: unknown): string {
  if (!o || typeof o !== 'object') return ''
  const entries = Object.entries(o as Record<string, unknown>)
    .filter(([, v]) => Array.isArray(v) && (v as unknown[]).length)
    .map(([k, v]) => `${k}:${(v as unknown[]).length}`)
    .sort()
  return entries.join('  ')
}

export default function AdminPanel() {
  const toast = useToast()
  const [rows, setRows] = useState<Row[]>([])
  const [vulnRecords, setVulnRecords] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState('')

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const out: Row[] = []
      for (const b of BLOBS) {
        try {
          const d = await loadBlob<unknown>(b)
          out.push(d === null ? { name: b, kb: null, detail: 'absent' } : { name: b, kb: sizeKb(d), detail: topCounts(d) })
        } catch {
          out.push({ name: b, kb: null, detail: 'error' })
        }
      }
      setRows(out)
      try {
        const recs = await listRecords<unknown>('vuln')
        setVulnRecords(recs.length)
      } catch {
        setVulnRecords(null)
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const runMigration = async (action: string, label: string) => {
    setBusy(action)
    toast(`Running ${label}…`)
    try {
      const r = await callAction<Record<string, unknown>>(action)
      toast(`${label} done`)
      console.log(label, r)
      await refresh()
    } catch (e) {
      toast(`${label} failed — ${(e as Error).message}`)
    } finally {
      setBusy('')
    }
  }

  return (
    <>
      <PageHeader eyebrow="Admin" title="Maintenance & Storage" sub="Cosmos item sizes and one-click data migrations." />

      <div className="hh-card" style={{ marginBottom: 20 }}>
        <div className="hh-card-header">
          <span className="hh-card-title">🔧 Migrations</span>
          <button className="hh-btn hh-btn-sm" onClick={() => void refresh()} disabled={loading}>
            {loading ? 'Refreshing…' : '↻ Refresh sizes'}
          </button>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="hh-btn hh-btn-primary" onClick={() => runMigration('vuln-migrate', 'Vulnerability migration')} disabled={!!busy}>
            {busy === 'vuln-migrate' ? '…' : 'Run vulnerability migration'}
          </button>
          <button className="hh-btn hh-btn-primary" onClick={() => runMigration('identity-migrate', 'Identity migration')} disabled={!!busy}>
            {busy === 'identity-migrate' ? '…' : 'Run identity migration'}
          </button>
          <button className="hh-btn hh-btn-primary" onClick={() => runMigration('techdebt-migrate', 'Tech Debt migration')} disabled={!!busy}>
            {busy === 'techdebt-migrate' ? '…' : 'Run Tech Debt migration'}
          </button>
        </div>
        <p style={{ fontSize: 12, color: 'var(--hh-text-light)', marginTop: 10 }}>
          Migrations are non-destructive and idempotent — they split the large monolith blobs into per-record / per-collection stores. Results are also logged to the browser console.
        </p>
      </div>

      <div className="hh-card" style={{ padding: 0 }}>
        <div className="hh-card-header" style={{ padding: '16px 20px 0' }}>
          <span className="hh-card-title">💾 Blob sizes (2 MB item cap)</span>
          <span style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>
            vuln per-CVE records: {vulnRecords ?? '—'}
          </span>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="hh-table">
            <thead>
              <tr>
                <th>Blob</th>
                <th>Size</th>
                <th>Headroom</th>
                <th>Contents</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const pct = r.kb != null ? Math.min(100, Math.round((r.kb / CAP_KB) * 100)) : 0
                const color = pct >= 90 ? 'var(--hh-danger-strong)' : pct >= 70 ? 'var(--hh-amber)' : 'var(--hh-mint)'
                return (
                  <tr key={r.name}>
                    <td className="mono">{r.name}</td>
                    <td>{r.kb == null ? <span style={{ color: 'var(--hh-text-light)' }}>{r.detail === 'error' ? 'error' : 'absent'}</span> : `${r.kb} KB`}</td>
                    <td style={{ minWidth: 140 }}>
                      {r.kb != null && (
                        <div style={{ height: 7, borderRadius: 999, background: 'var(--hh-track)' }}>
                          <div style={{ height: '100%', width: `${pct}%`, background: color, borderRadius: 999 }} />
                        </div>
                      )}
                    </td>
                    <td style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>{r.kb != null ? r.detail : ''}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </>
  )
}
