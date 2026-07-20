import { useState } from 'react'
import PageHeader from '../../components/PageHeader'
import { fmtDateTime } from '../../lib/identity'
import { EYEBROW, LoadGate } from './common'
import { useIdentity } from './identityStore'

export default function IdentitySync() {
  const q = useIdentity()
  const [busy, setBusy] = useState('')

  const gate = LoadGate()
  if (gate) return gate

  const history = [...q.data.syncHistory].sort((a, b) => new Date(b.runAt).getTime() - new Date(a.runAt).getTime())

  const runSync = async (which: string, label: string) => {
    setBusy(which)
    q.toast(`Syncing ${label}…`)
    try {
      const p = await q.runAutoSync(which)
      if (which === 'groups') q.toast(`Sync complete: ${p.total} groups (${p.added} new). Open any group to load its members.`)
      else {
        if (p.newGuests) q.toast(`⚠ ${p.newGuests} new guest account(s) — alert sent`)
        q.toast(`Guest sync complete: ${p.total} accounts (${p.added} new).`)
      }
    } catch (e) {
      q.toast(`${label} sync failed — ` + (e as Error).message)
    } finally {
      setBusy('')
    }
  }

  return (
    <>
      <PageHeader
        eyebrow={EYEBROW}
        title="Imports & Sync"
        sub="Pull group membership, roles, guests and app registrations from Microsoft Graph / Azure ARM."
      />

      <div className="hh-card" style={{ marginBottom: 24 }}>
        <div className="hh-card-header">
          <span className="hh-card-title">📡 Graph API Sync</span>
        </div>
        <p style={{ fontSize: 13, color: 'var(--hh-text-light)', marginBottom: 16 }}>
          Fetches all Entra ID groups with owners and members via <code>/api/db?action=graph-groups</code>. Requires{' '}
          <strong>Group.Read.All</strong>, <strong>GroupMember.Read.All</strong>, and <strong>User.Read.All</strong> application
          permissions admin-consented on the app registration.
        </p>
        <button className="hh-btn hh-btn-primary" disabled={busy === 'groups'} onClick={() => runSync('groups', 'groups from Microsoft Graph')}>
          {busy === 'groups' ? '⏳ Syncing…' : '🔄 Sync Now'}
        </button>
      </div>

      <div className="hh-card" style={{ marginBottom: 24 }}>
        <div className="hh-card-header">
          <span className="hh-card-title">🌐 External Access Sync</span>
        </div>
        <p style={{ fontSize: 13, color: 'var(--hh-text-light)', marginBottom: 16 }}>
          Fetches all Azure AD B2B guest accounts via <code>/api/db?action=graph-guests</code>, including last sign-in for dormancy
          flagging. Requires <strong>User.Read.All</strong> and <strong>AuditLog.Read.All</strong> (sign-in activity also needs Entra
          ID P1). Without AuditLog.Read.All, guests still sync but without last sign-in.
        </p>
        <button className="hh-btn hh-btn-primary" disabled={busy === 'guests'} onClick={() => runSync('guests', 'guest accounts from Microsoft Graph')}>
          {busy === 'guests' ? '⏳ Syncing…' : '🔄 Sync Guests'}
        </button>
      </div>

      <div className="hh-card">
        <div className="hh-card-header">
          <span className="hh-card-title">Sync History</span>
        </div>
        {history.length === 0 ? (
          <div className="hh-state" style={{ padding: 24 }}>
            <span>No syncs yet.</span>
          </div>
        ) : (
          <table className="hh-table">
            <thead>
              <tr>
                <th>Date &amp; Time</th>
                <th>Source</th>
                <th>Triggered By</th>
                <th>Records</th>
                <th>Added</th>
                <th>Updated</th>
              </tr>
            </thead>
            <tbody>
              {history.map((s, i) => (
                <tr key={i}>
                  <td style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(s.runAt)}</td>
                  <td>{s.kind === 'external' ? 'Guests' : 'Groups'}</td>
                  <td>{s.triggeredBy || '—'}</td>
                  <td style={{ textAlign: 'right' }}>{s.total ?? '—'}</td>
                  <td style={{ textAlign: 'right' }}>{s.added ?? '—'}</td>
                  <td style={{ textAlign: 'right' }}>{s.updated ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Vanta Evidence push (parity complete): each audit section now carries its
          own <VantaPushCard> next to its review workflow — azure-roles on the Roles
          page, security-groups on Groups, external-access on External, app-registrations
          on Apps, firewall on Firewall Review History, dlp-policies on DLP Policies,
          vulnerabilities on the Vuln list. */}
    </>
  )
}
