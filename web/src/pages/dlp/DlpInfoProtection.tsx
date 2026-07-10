import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import PageHeader from '../../components/PageHeader'
import { callAction } from '../../lib/api'
import { blobKey } from '../../lib/hooks'
import { useDlp } from './dlpStore'
import { IP_BLOB, IP_EXPORT_SCRIPT, fmtDateTime, type IpImported } from '../../lib/dlp'

interface LabelSyncPayload {
  total?: number
  error?: string
}

function cnt(v: unknown): number {
  return Array.isArray(v) ? v.length : v ? 1 : 0
}

function ImportSummary({ imp }: { imp: IpImported }) {
  const rows: [string, number][] = [
    ['Labels', cnt(imp.labels)],
    ['Label policies', cnt(imp.labelPolicies)],
    ['Auto-label policies', cnt(imp.autoLabelPolicies)],
    ['Auto-label rules', cnt(imp.autoLabelRules)],
  ]
  const alp = imp.autoLabelPolicies
  return (
    <>
      <table className="hh-table">
        <tbody>
          {rows.map((r) => (
            <tr key={r[0]}>
              <td>{r[0]}</td>
              <td style={{ textAlign: 'right' }}>{r[1]}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {Array.isArray(alp) && alp.length > 0 && (
        <>
          <div style={{ marginTop: 10, fontWeight: 600, fontSize: 12 }}>Auto-labeling policies</div>
          <table className="hh-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Mode</th>
                <th>Label</th>
                <th>Enabled</th>
              </tr>
            </thead>
            <tbody>
              {(alp as Record<string, unknown>[]).map((p, i) => (
                <tr key={i}>
                  <td>{String(p.Name || p.name || '—')}</td>
                  <td>{String(p.Mode || p.mode || '—')}</td>
                  <td>{String(p.ApplySensitivityLabel || p.applySensitivityLabel || '—')}</td>
                  <td>{p.Enabled ?? p.enabled ? 'Yes' : 'No'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  )
}

export default function DlpInfoProtection() {
  const q = useDlp()
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)

  if (q.ipState.isError)
    return (
      <div className="hh-state">
        <p>Couldn’t load Information Protection data (temporary). Refresh to retry.</p>
      </div>
    )
  if (q.ipState.isPending)
    return (
      <div className="hh-state">
        <div className="hh-spinner" />
        <span>Loading…</span>
      </div>
    )

  const labels = q.ip.labels
  const imp = q.ip.imported
  const lastSync = q.ip.syncHistory.length ? q.ip.syncHistory[q.ip.syncHistory.length - 1] : null

  const syncLabels = async () => {
    setBusy(true)
    q.toast('Syncing sensitivity labels from Microsoft Graph…')
    try {
      const payload = await callAction<LabelSyncPayload>('labels-auto-sync')
      if (payload.error) throw new Error(payload.error)
      await qc.invalidateQueries({ queryKey: blobKey(IP_BLOB) })
      q.toast(`Synced ${payload.total ?? labels.length} sensitivity labels`)
    } catch (e) {
      q.toast('Label sync failed — ' + (e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const onImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const parsed = JSON.parse(await file.text()) as Record<string, unknown>
      await q.saveIp((d) => {
        d.imported = {
          labels: parsed.labels,
          labelPolicies: parsed.labelPolicies,
          autoLabelPolicies: parsed.autoLabelPolicies,
          autoLabelRules: parsed.autoLabelRules,
          importedAt: new Date().toISOString(),
          importedBy: q.userEmail,
        }
      })
      q.toast('Purview export imported')
    } catch {
      q.toast('Import failed — invalid JSON')
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="DLP audit"
        title="Information Protection"
        sub={`Microsoft Purview sensitivity labels (published taxonomy via Graph). Requires InformationProtectionPolicy.Read.All admin consent.${lastSync ? ' · Last sync ' + fmtDateTime(lastSync.runAt) : ''}`}
      />

      <div className="hh-toolbar">
        <div className="hh-toolbar-group">
          <span className="hh-badge hh-badge-neutral">{labels.length} labels</span>
        </div>
        <div className="hh-toolbar-group">
          <button className="hh-btn hh-btn-primary" onClick={syncLabels} disabled={busy}>
            🔄 Sync Labels
          </button>
        </div>
      </div>

      {labels.length === 0 ? (
        <div className="hh-state">
          <span>No labels synced yet — click Sync Labels. (Only published labels are returned by the API.)</span>
        </div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="hh-table">
            <thead>
              <tr>
                <th style={{ textAlign: 'right' }}>Order</th>
                <th>Name</th>
                <th>Description</th>
                <th>Parent</th>
                <th>Active</th>
              </tr>
            </thead>
            <tbody>
              {labels.map((l, i) => (
                <tr key={i}>
                  <td style={{ textAlign: 'right' }}>{l.sensitivity != null ? l.sensitivity : '—'}</td>
                  <td style={{ fontWeight: 500 }}>
                    {l.color && (
                      <span
                        style={{
                          display: 'inline-block',
                          width: 10,
                          height: 10,
                          borderRadius: 2,
                          background: l.color,
                          marginRight: 6,
                          verticalAlign: 'middle',
                        }}
                      />
                    )}
                    {l.name}
                  </td>
                  <td style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>
                    {(l.description || l.tooltip || '').slice(0, 110)}
                  </td>
                  <td style={{ fontSize: 12 }}>{l.parent || '—'}</td>
                  <td>
                    {l.isActive ? (
                      <span className="hh-badge hh-badge-success">Active</span>
                    ) : (
                      <span className="hh-badge hh-badge-neutral">Inactive</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="hh-card" style={{ marginTop: 20 }}>
        <div className="hh-card-header">
          <span className="hh-card-title">📂 Import label policies & auto-labeling</span>
        </div>
        <p style={{ fontSize: 13, color: 'var(--hh-text-light)' }}>
          Auto-labeling policies, label-publishing policies and classification detail aren't available to app-only
          Graph. Export them from Security &amp; Compliance PowerShell and upload the JSON here.
        </p>
        <details style={{ marginBottom: 12 }}>
          <summary style={{ cursor: 'pointer', fontSize: 12, fontWeight: 600 }}>Show export script</summary>
          <pre
            style={{
              fontSize: 11,
              background: 'var(--hh-surface)',
              padding: 10,
              borderRadius: 6,
              overflow: 'auto',
              whiteSpace: 'pre-wrap',
            }}
          >
            {IP_EXPORT_SCRIPT}
          </pre>
        </details>
        <input type="file" accept=".json" onChange={onImport} style={{ fontSize: 13 }} />
        {imp && (
          <div style={{ marginTop: 12, fontSize: 13 }}>
            <div style={{ color: 'var(--hh-text-light)', marginBottom: 6 }}>
              Imported {imp.importedAt ? fmtDateTime(imp.importedAt) : ''} by {imp.importedBy || '—'}
            </div>
            <ImportSummary imp={imp} />
          </div>
        )}
      </div>
    </>
  )
}
