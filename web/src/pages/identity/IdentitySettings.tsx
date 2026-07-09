import { useState } from 'react'
import PageHeader from '../../components/PageHeader'
import { callAction } from '../../lib/api'
import { emptyIdentityData, type IdentityData } from '../../lib/identity'
import { EYEBROW, LoadGate } from './common'
import { useIdentity } from './identityStore'

const PERMS: [string, string, string][] = [
  ['Group.Read.All', 'Application', 'List all groups'],
  ['GroupMember.Read.All', 'Application', 'Read group members'],
  ['User.Read.All', 'Application', 'Resolve member names, email & guest accounts'],
  ['AuditLog.Read.All', 'Application', 'Guest last sign-in (External Access dormancy) — needs Entra ID P1'],
  ['Application.Read.All', 'Application', 'App registration credential & permission audit'],
  ['Policy.Read.All', 'Application', 'Conditional Access policy posture'],
  ['RoleManagement.Read.Directory', 'Application', 'Directory role assignments incl. PIM-eligible & group-based'],
  ['Mail.Send', 'Application', 'Email review digests (optional — only if email alerts enabled)'],
]

const CLEAR_SECTIONS: Record<string, { label: string; apply: (d: IdentityData) => void }> = {
  groups: { label: 'Security Groups', apply: (d) => { d.groups = [] } },
  roles: { label: 'Azure Role Assignments', apply: (d) => { d.roles = [] } },
  directoryRoles: { label: 'Directory Roles', apply: (d) => { d.directoryRoles = [] } },
  externalAccounts: { label: 'External Access (guests)', apply: (d) => { d.externalAccounts = [] } },
  apps: { label: 'App Registrations', apply: (d) => { d.apps = [] } },
  authposture: { label: 'Auth Posture', apply: (d) => { d.caPolicies = []; d.mfaSummary = null; d.memberAccounts = [] } },
}

export default function IdentitySettings() {
  const q = useIdentity()
  const [section, setSection] = useState('')
  const [digestStatus, setDigestStatus] = useState('')
  const [digestBusy, setDigestBusy] = useState(false)

  const gate = LoadGate()
  if (gate) return gate

  const clearSection = async () => {
    const s = CLEAR_SECTIONS[section]
    if (!s) {
      q.toast('Pick a section to delete')
      return
    }
    if (!confirm(`Delete all ${s.label} data? Findings and review history are kept.`)) return
    await q.save((d) => s.apply(d))
    q.toast(`${s.label} data cleared`)
    setSection('')
  }

  const clearAll = async () => {
    if (!confirm('Clear ALL Identity Audit data (every section)?')) return
    await q.save((d) => {
      Object.assign(d, emptyIdentityData())
    })
    q.toast('Identity data cleared')
  }

  const sendTestDigest = async () => {
    setDigestBusy(true)
    setDigestStatus('Sending…')
    try {
      const p = await callAction<{
        overdue?: number
        comingDue?: number
        teams?: boolean
        teamsError?: string
        email?: boolean
        emailError?: string
        warning?: string
        error?: string
      }>('review-digest', { params: { test: 1 } })
      if (p.error) throw new Error(p.error)
      const parts = [`${p.overdue ?? 0} overdue, ${p.comingDue ?? 0} coming due`]
      if (p.teams) parts.push('Teams ✓')
      else if (p.teamsError) parts.push('Teams ✗ ' + p.teamsError)
      if (p.email) parts.push('Email ✓')
      else if (p.emailError) parts.push('Email ✗ ' + p.emailError)
      if (p.warning) parts.push(p.warning)
      setDigestStatus(parts.join(' · '))
      q.toast('Test digest sent')
    } catch (e) {
      setDigestStatus('Error: ' + (e as Error).message)
      q.toast('Test digest failed — ' + (e as Error).message)
    } finally {
      setDigestBusy(false)
    }
  }

  return (
    <>
      <PageHeader eyebrow={EYEBROW} title="Settings" sub="Graph / ARM permission status and review cadence." />

      <div className="hh-card" style={{ maxWidth: 560 }}>
        <div className="hh-card-header">
          <span className="hh-card-title">App Registration Requirements</span>
        </div>
        <p style={{ fontSize: 13, color: 'var(--hh-text-light)', marginBottom: 12 }}>
          The same service principal used for Azure NSG sync needs these additional Graph permissions:
        </p>
        <table className="hh-table">
          <thead>
            <tr>
              <th>Permission</th>
              <th>Type</th>
              <th>Purpose</th>
            </tr>
          </thead>
          <tbody>
            {PERMS.map(([p, t, purpose]) => (
              <tr key={p}>
                <td className="mono">{p}</td>
                <td>{t}</td>
                <td>{purpose}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p style={{ fontSize: 12, color: 'var(--hh-text-light)', marginTop: 12 }}>
          All require admin consent. Grant via Azure Portal → App Registrations → API Permissions → Grant admin consent.
          AuditLog.Read.All is optional — without it guests still sync, but without last sign-in data.
        </p>

        <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--hh-border-light)' }}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Clear a specific section</div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <select className="hh-select" style={{ width: 240 }} value={section} onChange={(e) => setSection(e.target.value)}>
              <option value="">— Select section —</option>
              {Object.entries(CLEAR_SECTIONS).map(([k, v]) => (
                <option key={k} value={k}>{v.label}</option>
              ))}
            </select>
            <button className="hh-btn hh-btn-danger" onClick={clearSection}>🗑️ Delete section</button>
          </div>
          <p style={{ fontSize: 12, color: 'var(--hh-text-light)', marginTop: 6 }}>
            Removes that section's synced inventory only. Findings and review history are kept.
          </p>
        </div>

        <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--hh-border-light)' }}>
          <button className="hh-btn hh-btn-danger" onClick={clearAll}>🗑️ Clear ALL Identity Data</button>
        </div>
      </div>

      <div className="hh-card" style={{ maxWidth: 560, marginTop: 20 }}>
        <div className="hh-card-header">
          <span className="hh-card-title">🔔 Review-Due Alerts (Teams + Email)</span>
        </div>
        <p style={{ fontSize: 13, color: 'var(--hh-text-light)', marginBottom: 10 }}>
          A weekly digest of privileged directory roles due / coming due is sent server-side via the <code>review-digest</code>{' '}
          action (GitHub Actions cron). Configure in SWA app settings:
        </p>
        <table className="hh-table">
          <thead>
            <tr>
              <th>App setting</th>
              <th>Purpose</th>
            </tr>
          </thead>
          <tbody>
            <tr><td className="mono">TEAMS_WORKFLOW_URL</td><td>Power Automate "Workflows" webhook (Post card to channel)</td></tr>
            <tr><td className="mono">REVIEW_DIGEST_FROM</td><td>Sender mailbox for email (needs Mail.Send)</td></tr>
            <tr><td className="mono">REVIEW_DIGEST_TO</td><td>Recipient(s), comma-separated</td></tr>
            <tr><td className="mono">PRIV_REVIEW_CADENCE_DAYS</td><td>Server cadence, default 30 — keep in sync with the UI setting</td></tr>
          </tbody>
        </table>
        <div style={{ marginTop: 14, display: 'flex', gap: 8, alignItems: 'center' }}>
          <button className="hh-btn hh-btn-primary" disabled={digestBusy} onClick={sendTestDigest}>✉️ Send Test Digest</button>
          <span style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>{digestStatus}</span>
        </div>
      </div>
    </>
  )
}
