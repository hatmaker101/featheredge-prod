import { useState } from 'react'
import PageHeader from '../../components/PageHeader'
import { caPolicyFlags, fmtDate, memberRiskFlags } from '../../lib/identity'
import { EYEBROW, LoadGate } from './common'
import { useIdentity } from './identityStore'

export default function IdentityAuthPosture() {
  const q = useIdentity()
  const [flaggedOnly, setFlaggedOnly] = useState(true)
  const [syncing, setSyncing] = useState(false)

  const gate = LoadGate()
  if (gate) return gate

  const ca = q.data.caPolicies
  const mfa = q.data.mfaSummary
  const members = q.data.memberAccounts
  const caEnabled = ca.filter((p) => p.state === 'enabled').length
  const caDisabled = ca.filter((p) => p.state === 'disabled').length
  const caReport = ca.filter((p) => /reporting/i.test(p.state || '')).length
  const flaggedMembers = members.filter((m) => memberRiskFlags(m).length > 0)
  const memberRows = (flaggedOnly ? flaggedMembers : members).slice(0, 300)
  const mfaPct = mfa && mfa.total ? Math.round((mfa.mfaRegistered / mfa.total) * 100) : 0

  const runSync = async () => {
    setSyncing(true)
    q.toast('Syncing Conditional Access, MFA registration and member accounts…')
    try {
      const p = await q.runAutoSync('authposture')
      const errs = (p.errors as string[]) || []
      q.toast(errs.length ? 'Auth posture synced with issues: ' + errs.join(' | ') : 'Auth posture synced')
    } catch (e) {
      q.toast('Auth posture sync failed — ' + (e as Error).message)
    } finally {
      setSyncing(false)
    }
  }

  return (
    <>
      <PageHeader
        eyebrow={EYEBROW}
        title="Auth Posture"
        sub="Conditional Access, MFA registration and dormant internal accounts — SOC 2 CC6.1 access controls."
      />
      <div className="hh-toolbar">
        <div className="hh-toolbar-group" style={{ marginLeft: 'auto' }}>
          <button className="hh-btn hh-btn-primary" disabled={syncing} onClick={runSync}>
            {syncing ? '⏳ Syncing…' : '🔄 Sync Auth Posture'}
          </button>
        </div>
      </div>

      <div className="hh-card" style={{ marginBottom: 16 }}>
        <div className="hh-card-header">
          <span className="hh-card-title">🛡️ Conditional Access Policies</span>
          {ca.length > 0 && (
            <span>
              <span className="hh-badge hh-badge-success">{caEnabled} on</span>{' '}
              <span className="hh-badge hh-badge-warning">{caReport} report-only</span>{' '}
              <span className="hh-badge hh-badge-danger">{caDisabled} off</span>
            </span>
          )}
        </div>
        {ca.length === 0 ? (
          <div className="hh-state" style={{ padding: 20 }}>
            <span>No policies synced — requires Policy.Read.All consent.</span>
          </div>
        ) : (
          <table className="hh-table">
            <thead>
              <tr>
                <th>Policy</th>
                <th>State</th>
                <th>Requires MFA</th>
                <th>Scope</th>
                <th>Flags</th>
              </tr>
            </thead>
            <tbody>
              {ca.map((p, i) => {
                const flags = caPolicyFlags(p)
                return (
                  <tr key={i}>
                    <td style={{ fontWeight: 500 }}>{p.displayName}</td>
                    <td>
                      {p.state === 'enabled' ? (
                        <span className="hh-badge hh-badge-success">On</span>
                      ) : p.state === 'disabled' ? (
                        <span className="hh-badge hh-badge-danger">Off</span>
                      ) : (
                        <span className="hh-badge hh-badge-warning">Report-only</span>
                      )}
                    </td>
                    <td>
                      {p.requiresMfa ? (
                        <span className="hh-badge hh-badge-success">Yes</span>
                      ) : p.blocks ? (
                        <span className="hh-badge hh-badge-neutral">Block</span>
                      ) : (
                        <span className="hh-badge hh-badge-neutral">No</span>
                      )}
                    </td>
                    <td style={{ fontSize: 12 }}>
                      {p.includesAllUsers ? 'All users' : 'Scoped'} · {p.includesAllApps ? 'All apps' : 'Scoped'}
                    </td>
                    <td>
                      {flags.length ? (
                        flags.map((f, j) => (
                          <span key={j} className={`hh-badge ${f.cls}`} style={{ margin: 1 }}>{f.label}</span>
                        ))
                      ) : (
                        <span style={{ color: 'var(--hh-text-light)', fontSize: 12 }}>—</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="hh-card" style={{ marginBottom: 16 }}>
        <div className="hh-card-header">
          <span className="hh-card-title">🔐 MFA Registration</span>
        </div>
        {!mfa ? (
          <div className="hh-state" style={{ padding: 20 }}>
            <span>No MFA data — requires AuditLog.Read.All consent + Entra ID P1.</span>
          </div>
        ) : (
          <>
            <div className="hh-grid hh-grid-4" style={{ marginBottom: 12 }}>
              <div className={`hh-card stat-card ${mfaPct >= 95 ? 'stat-mint' : 'stat-warning'}`}>
                <div className="stat-label">MFA Registered</div>
                <div className="stat-value">{mfaPct}%</div>
                <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>{mfa.mfaRegistered}/{mfa.total}</div>
              </div>
              <div className="hh-card stat-card stat-frost">
                <div className="stat-label">MFA Capable</div>
                <div className="stat-value">{mfa.mfaCapable}</div>
              </div>
              <div className="hh-card stat-card stat-frost">
                <div className="stat-label">SSPR Registered</div>
                <div className="stat-value">{mfa.ssprRegistered}</div>
              </div>
              <div className={`hh-card stat-card ${mfa.adminsNotMfa > 0 ? 'stat-danger' : 'stat-mint'}`}>
                <div className="stat-label">Admins w/o MFA</div>
                <div className="stat-value">{mfa.adminsNotMfa}</div>
              </div>
            </div>
            {(mfa.notRegistered || []).length ? (
              <details>
                <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
                  {(mfa.notRegistered || []).length} users without MFA registered
                </summary>
                <div style={{ maxHeight: 240, overflow: 'auto', marginTop: 8 }}>
                  {(mfa.notRegistered || []).map((u, i) => (
                    <div key={i} style={{ fontSize: 12, padding: '3px 0', borderBottom: '1px solid var(--hh-border-light)' }}>
                      {u.isAdmin && <span className="hh-badge hh-badge-danger" style={{ marginRight: 4 }}>Admin</span>}
                      {u.name || u.upn || ''} <span style={{ color: 'var(--hh-text-light)' }}>{u.upn || ''}</span>
                    </div>
                  ))}
                </div>
              </details>
            ) : (
              <div style={{ fontSize: 13, color: '#15803d' }}>All users have MFA registered 🎉</div>
            )}
          </>
        )}
      </div>

      <div className="hh-card">
        <div className="hh-card-header">
          <span className="hh-card-title">
            👤 Internal Accounts{' '}
            {members.length > 0 && (
              <>
                <span className="hh-badge hh-badge-neutral">{members.length}</span>{' '}
                {flaggedMembers.length > 0 && <span className="hh-badge hh-badge-danger">{flaggedMembers.length} flagged</span>}
              </>
            )}
          </span>
          <label style={{ fontSize: 12, cursor: 'pointer' }}>
            <input type="checkbox" checked={flaggedOnly} onChange={(e) => setFlaggedOnly(e.target.checked)} /> Flagged only
          </label>
        </div>
        {members.length === 0 ? (
          <div className="hh-state" style={{ padding: 20 }}>
            <span>No member accounts synced yet.</span>
          </div>
        ) : (
          <>
            <table className="hh-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>UPN</th>
                  <th>Dept</th>
                  <th>Enabled</th>
                  <th>Last Sign-in</th>
                  <th>Risk</th>
                </tr>
              </thead>
              <tbody>
                {memberRows.map((a, i) => {
                  const flags = memberRiskFlags(a)
                  return (
                    <tr key={i}>
                      <td style={{ fontWeight: 500 }}>{a.displayName}</td>
                      <td style={{ fontSize: 12 }}>{a.userPrincipalName || a.mail || '—'}</td>
                      <td style={{ fontSize: 12 }}>{a.department || '—'}</td>
                      <td>{a.accountEnabled === false ? <span className="hh-badge hh-badge-neutral">Disabled</span> : <span className="hh-badge hh-badge-success">Enabled</span>}</td>
                      <td style={{ fontSize: 12 }}>
                        {a.lastSignIn ? (
                          <>
                            {fmtDate(a.lastSignIn)}
                            {a.dormantDays != null && <span style={{ color: 'var(--hh-text-light)', fontSize: 11 }}> ({a.dormantDays}d)</span>}
                          </>
                        ) : (
                          <span style={{ color: 'var(--hh-text-light)' }}>Never</span>
                        )}
                      </td>
                      <td>
                        {flags.length ? (
                          flags.map((f, j) => (
                            <span key={j} className={`hh-badge ${f.cls}`} style={{ margin: 1 }}>{f.label}</span>
                          ))
                        ) : (
                          <span style={{ color: 'var(--hh-text-light)', fontSize: 12 }}>—</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {(flaggedOnly ? flaggedMembers : members).length > memberRows.length && (
              <div style={{ fontSize: 12, color: 'var(--hh-text-light)', marginTop: 8 }}>Showing first {memberRows.length}.</div>
            )}
          </>
        )}
      </div>
    </>
  )
}
