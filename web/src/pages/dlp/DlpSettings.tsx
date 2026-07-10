import { useState } from 'react'
import PageHeader from '../../components/PageHeader'
import { useDlp } from './dlpStore'
import { emptyDlpData, getReviewCadence, setReviewCadence } from '../../lib/dlp'

const CADENCES = [30, 60, 90, 180, 365]

export default function DlpSettings() {
  const q = useDlp()
  const [clearSection, setClearSection] = useState('')
  const [cadence, setCadence] = useState(getReviewCadence())

  const clear = async () => {
    if (clearSection === 'policies') {
      if (!confirm('Delete all DLP Policies? Findings and review history are kept.')) return
      await q.saveDlp((d) => {
        d.policies = []
      })
      q.toast('DLP Policies cleared')
    } else if (clearSection === 'labels') {
      if (!confirm('Delete all Sensitivity Label / Information Protection data?')) return
      await q.saveIp((d) => {
        d.labels = []
        d.imported = null
        d.syncHistory = []
      })
      q.toast('Sensitivity Labels cleared')
    } else {
      q.toast('Pick a section to delete')
      return
    }
    setClearSection('')
  }

  const clearAll = async () => {
    if (!confirm('Clear ALL DLP Audit data?')) return
    await q.saveDlp((d) => {
      const empty = emptyDlpData()
      d.policies = empty.policies
      d.findings = empty.findings
      d.reviews = empty.reviews
      d.syncHistory = empty.syncHistory
      d.config = empty.config
    })
    q.toast('DLP data cleared')
  }

  // Gate the destructive actions on load state — never let a delete run against
  // empty (pending/error) data (safeLoad contract).
  if (q.dlpState.isError)
    return (
      <div className="hh-state">
        <p>Couldn’t load DLP data (temporary). Your data is safe — refresh to retry.</p>
      </div>
    )
  if (q.dlpState.isPending)
    return (
      <div className="hh-state">
        <div className="hh-spinner" />
        <span>Loading DLP data…</span>
      </div>
    )

  return (
    <>
      <PageHeader eyebrow="DLP audit" title="Settings" sub="Integration status and review cadence." />

      <div className="hh-card" style={{ maxWidth: 560, marginBottom: 20 }}>
        <div className="hh-card-header">
          <span className="hh-card-title">ZIA API Requirements</span>
        </div>
        <p style={{ fontSize: 13, color: 'var(--hh-text-light)', marginBottom: 12 }}>
          Uses the same ZIA OneAPI credentials as the Firewall sync
          {q.zscalerConfigured ? ' (configured)' : ''}. The API client additionally needs:
        </p>
        <table className="hh-table">
          <thead>
            <tr>
              <th>Permission</th>
              <th>Purpose</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="mono">DLP Read</td>
              <td>
                Read Web DLP rules via <code>/zia/api/v1/webDlpRules</code>
              </td>
            </tr>
          </tbody>
        </table>
        <p style={{ fontSize: 12, color: 'var(--hh-text-light)', marginTop: 12 }}>
          Grant via ZIdentity → API Clients → the client used for ZIA sync → add <code>dlp.rule.read</code> scope.
        </p>

        <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--hh-border-light)' }}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Clear a specific section</div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <select
              className="hh-select"
              style={{ width: 240 }}
              value={clearSection}
              onChange={(e) => setClearSection(e.target.value)}
            >
              <option value="">— Select section —</option>
              <option value="policies">DLP Policies</option>
              <option value="labels">Sensitivity Labels (Information Protection)</option>
            </select>
            <button className="hh-btn hh-btn-danger" onClick={clear}>
              🗑️ Delete section
            </button>
          </div>
          <p style={{ fontSize: 12, color: 'var(--hh-text-light)', marginTop: 6 }}>
            Removes that section's synced inventory only. Findings and review history are kept.
          </p>
        </div>

        <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--hh-border-light)' }}>
          <button className="hh-btn hh-btn-danger" onClick={clearAll}>
            🗑️ Clear ALL DLP Data
          </button>
        </div>
      </div>

      <div className="hh-card" style={{ maxWidth: 560 }}>
        <div className="hh-card-header">
          <span className="hh-card-title">🗓️ Review Cadence</span>
        </div>
        <p style={{ fontSize: 14, color: 'var(--hh-text-light)', marginBottom: 12 }}>
          How often policies should be re-reviewed — drives the “overdue for review” flags across the app.
        </p>
        <select
          className="hh-select"
          style={{ width: 220 }}
          value={cadence}
          onChange={(e) => {
            const d = parseInt(e.target.value, 10)
            setReviewCadence(d)
            setCadence(d)
            q.toast(`Review cadence set to ${d} days`)
          }}
        >
          {CADENCES.map((d) => (
            <option key={d} value={d}>
              Every {d} days
            </option>
          ))}
        </select>
      </div>
    </>
  )
}
