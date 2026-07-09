import { useState } from 'react'
import PageHeader from '../../components/PageHeader'
import { fmtDate, fmtDateTime, type RiskDetection } from '../../lib/identity'
import { EYEBROW, LoadGate } from './common'
import { useIdentity } from './identityStore'

const RANK: Record<string, number> = { high: 3, medium: 2, low: 1, none: 0 }
const riskSig = (d: RiskDetection) => [d.upn, d.riskType, d.riskLevel, d.ip, d.location, d.activity].join('|')

function RiskBadge({ level }: { level?: string }) {
  const l = (level || '').toLowerCase()
  const cls = l === 'high' ? 'hh-badge-danger' : l === 'medium' ? 'hh-badge-warning' : l === 'low' ? 'hh-badge-info' : 'hh-badge-neutral'
  return <span className={`hh-badge ${cls}`}>{l || 'none'}</span>
}

interface DetGroup extends RiskDetection {
  sig: string
  count: number
  firstAt?: string
  lastAt?: string
}

export default function IdentityRisk() {
  const q = useIdentity()
  const [level, setLevel] = useState('')
  const [activeOnly, setActiveOnly] = useState(true)
  const [detSort, setDetSort] = useState<'recent' | 'risk'>('recent')
  const [expanded, setExpanded] = useState<Set<number>>(new Set())
  const [syncing, setSyncing] = useState(false)

  const gate = LoadGate()
  if (gate) return gate

  const users = q.data.riskyUsers
  const det = q.data.riskDetections
  const syncErrors = q.data.riskSyncErrors

  const runSync = async () => {
    setSyncing(true)
    q.toast('Syncing Entra ID Protection risk…')
    try {
      const p = await q.runAutoSync('risk')
      q.toast(`Identity risk synced: ${p.total} risky user(s), ${p.detections} detection(s)${p.high ? ` · ⚠ ${p.high} high` : ''}.`)
    } catch (e) {
      q.toast('Identity risk sync failed — ' + (e as Error).message)
    } finally {
      setSyncing(false)
    }
  }

  const dg = new Map<string, DetGroup>()
  for (const d of det) {
    const sig = riskSig(d)
    let g = dg.get(sig)
    if (!g) {
      g = { ...d, sig, count: 0, firstAt: d.at, lastAt: d.at }
      dg.set(sig, g)
    }
    g.count++
    if (d.at && (!g.lastAt || d.at > g.lastAt)) g.lastAt = d.at
    if (d.at && (!g.firstAt || d.at < g.firstAt)) g.firstAt = d.at
  }
  const recentCmp = (a: DetGroup, b: DetGroup) => (b.lastAt || '').localeCompare(a.lastAt || '')
  const riskCmp = (a: DetGroup, b: DetGroup) =>
    (RANK[(b.riskLevel || '').toLowerCase()] || 0) - (RANK[(a.riskLevel || '').toLowerCase()] || 0) || recentCmp(a, b)
  const detGroups = [...dg.values()].sort(detSort === 'risk' ? riskCmp : recentCmp)

  const shownUsers = users
    .filter((u) => {
      if (activeOnly && /remediated|dismissed/i.test(u.riskState || '')) return false
      if (level && (u.riskLevel || '').toLowerCase() !== level) return false
      return true
    })
    .sort(
      (a, b) =>
        (RANK[(b.riskLevel || '').toLowerCase()] || 0) - (RANK[(a.riskLevel || '').toLowerCase()] || 0) ||
        (b.updatedAt || '').localeCompare(a.updatedAt || ''),
    )
  const activeHigh = users.filter((u) => /high/i.test(u.riskLevel || '') && !/remediated|dismissed/i.test(u.riskState || '')).length

  const toggle = (i: number) =>
    setExpanded((s) => {
      const n = new Set(s)
      if (n.has(i)) n.delete(i)
      else n.add(i)
      return n
    })

  return (
    <>
      <PageHeader
        eyebrow={EYEBROW}
        title="Identity Risk"
        sub="Entra ID Protection — risky users and recent risk detections (impossible travel, leaked credentials, anonymous IP, etc.). Requires Entra ID P2 + IdentityRiskyUser.Read.All / IdentityRiskEvent.Read.All."
      />
      <div className="hh-toolbar">
        <div className="hh-toolbar-group">
          <span className={`hh-badge ${activeHigh ? 'hh-badge-danger' : 'hh-badge-neutral'}`}>{activeHigh} high-risk</span>
          <span className="hh-badge hh-badge-neutral">{users.length} risky user{users.length !== 1 ? 's' : ''}</span>
        </div>
        <div className="hh-toolbar-group">
          <button className="hh-btn hh-btn-primary" disabled={syncing} onClick={runSync}>
            {syncing ? '⏳ Syncing…' : '🔄 Sync Identity Risk'}
          </button>
          <select className="hh-select" value={level} onChange={(e) => setLevel(e.target.value)}>
            <option value="">All levels</option>
            {['high', 'medium', 'low'].map((l) => (
              <option key={l} value={l}>{l[0].toUpperCase() + l.slice(1)}</option>
            ))}
          </select>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
            <input type="checkbox" checked={activeOnly} onChange={(e) => setActiveOnly(e.target.checked)} /> Active only
          </label>
        </div>
      </div>

      {syncErrors.length > 0 && (
        <div className="hh-card" style={{ borderLeft: '4px solid var(--hh-danger)', marginBottom: 12 }}>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>⚠ Last sync error(s)</div>
          <ul style={{ margin: 0, fontSize: 12, color: 'var(--hh-danger)' }}>
            {syncErrors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </div>
      )}

      {users.length === 0 && det.length === 0 ? (
        <div className="hh-card" style={{ marginTop: 12 }}>
          No identity-risk data yet. Click <strong>Sync Identity Risk</strong>. If it reports errors, the app registration needs ID
          Protection permissions (P2) consented.
        </div>
      ) : (
        <>
          <div style={{ fontWeight: 600, margin: '12px 0 6px' }}>Risky users ({shownUsers.length})</div>
          {shownUsers.length === 0 ? (
            <div className="hh-card">None match the filter.</div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="hh-table" style={{ fontSize: 12 }}>
                <thead>
                  <tr>
                    <th>User</th>
                    <th>Risk</th>
                    <th>State</th>
                    <th>Detail</th>
                    <th>Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {shownUsers.map((u, i) => (
                    <tr key={i}>
                      <td>
                        <strong>{u.name || u.upn}</strong>
                        {u.name && u.upn && <div style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>{u.upn}</div>}
                      </td>
                      <td><RiskBadge level={u.riskLevel} /></td>
                      <td>{u.riskState || '—'}</td>
                      <td style={{ fontSize: 12 }}>{u.riskDetail && u.riskDetail !== 'none' ? u.riskDetail : '—'}</td>
                      <td style={{ fontSize: 12 }}>{u.updatedAt ? fmtDate(u.updatedAt) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '18px 0 6px', flexWrap: 'wrap', gap: 8 }}>
            <span style={{ fontWeight: 600 }}>
              Recent detections ({detGroups.length} unique{det.length !== detGroups.length ? ` · ${det.length} total` : ''})
            </span>
            <label style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>
              Sort:{' '}
              <select
                className="hh-select"
                style={{ fontSize: 12 }}
                value={detSort}
                onChange={(e) => {
                  setDetSort(e.target.value as 'recent' | 'risk')
                  setExpanded(new Set())
                }}
              >
                <option value="recent">Most recent</option>
                <option value="risk">Risk level</option>
              </select>
            </label>
          </div>
          {detGroups.length === 0 ? (
            <div className="hh-card">None.</div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="hh-table" style={{ fontSize: 12 }}>
                <thead>
                  <tr>
                    <th>User</th>
                    <th>Type</th>
                    <th>Risk</th>
                    <th>Activity</th>
                    <th>IP</th>
                    <th>Location</th>
                    <th>Detected</th>
                  </tr>
                </thead>
                <tbody>
                  {detGroups.slice(0, 200).map((g, i) => (
                    <tr key={g.sig}>
                      <td>{g.name || g.upn || '—'}</td>
                      <td style={{ fontSize: 12 }}>{g.riskType || '—'}</td>
                      <td><RiskBadge level={g.riskLevel} /></td>
                      <td style={{ fontSize: 12 }}>{g.activity || '—'}</td>
                      <td style={{ fontSize: 12 }}>{g.ip || '—'}</td>
                      <td style={{ fontSize: 12 }}>{g.location || '—'}</td>
                      <td style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                        {g.lastAt ? fmtDateTime(g.lastAt) : '—'}
                        {g.count > 1 && (
                          <>
                            <button className="hh-btn hh-btn-sm" style={{ marginLeft: 4 }} title={`Show all ${g.count} occurrences`} onClick={() => toggle(i)}>
                              ×{g.count} {expanded.has(i) ? '▾' : '▸'}
                            </button>
                            <div style={{ fontSize: 10, color: 'var(--hh-text-light)' }}>
                              {g.count} events · first {fmtDate(g.firstAt)}
                            </div>
                            {expanded.has(i) && (
                              <div style={{ marginTop: 4, maxHeight: 160, overflow: 'auto', borderLeft: '2px solid var(--hh-border-light)', paddingLeft: 6 }}>
                                {det
                                  .filter((d) => riskSig(d) === g.sig)
                                  .map((d, j) => (
                                    <div key={j}>{d.at ? fmtDateTime(d.at) : '—'}</div>
                                  ))}
                              </div>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  )
}
