import { useState } from 'react'
import PageHeader from '../../components/PageHeader'
import SearchBox from '../../components/ui/SearchBox'
import ExportMenu from '../../components/ui/ExportMenu'
import { callAction } from '../../lib/api'
import {
  exportPimDevicesCsv,
  fmtDate,
  getPimEligibleUsers,
  pimTrustLabel,
  type PimDevice,
  type PimDevices,
} from '../../lib/identity'
import { EYEBROW, LoadGate } from './common'
import { useIdentity } from './identityStore'

interface Candidate {
  id: string
  displayName: string
  upn: string
  mail?: string
}

export default function IdentityPimDevices() {
  const q = useIdentity()
  const [search, setSearch] = useState('')
  const [riskOnly, setRiskOnly] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [showMap, setShowMap] = useState(false)
  const [candidates, setCandidates] = useState<Candidate[] | null>(null)
  const [draft, setDraft] = useState<Record<string, string>>({})

  const gate = LoadGate()
  if (gate) return gate

  const users = getPimEligibleUsers(q.data.directoryRoles)
  const pim = q.data.pimDevices
  const byUser = (pim && pim.byUser) || {}
  const aliases = q.data.pimDeviceAliases || {}
  const haveRoles = q.data.directoryRoles.length > 0
  const getAlias = (upn: string) => aliases[(upn || '').toLowerCase()] || ''

  const filteredUsers = users.filter((u) => {
    if (riskOnly && byUser[u.id] && (byUser[u.id].devices || []).length) return false
    const s = search.trim().toLowerCase()
    if (!s) return true
    return [u.displayName, u.upn, ...u.roles.map((r) => r.roleName)].join(' ').toLowerCase().includes(s)
  })

  const synced = users.filter((u) => byUser[u.id])
  const atRisk = synced.filter((u) => !((byUser[u.id] || {}).devices || []).length)
  const distinctDevices = new Set<string>()
  for (const u of synced) for (const d of (byUser[u.id] || {}).devices || []) if (d.deviceId) distinctDevices.add(d.deviceId)

  const runSync = async () => {
    if (!users.length) {
      q.toast('No PIM-eligible privileged users found — run Sync Directory Roles on the Azure Roles page first.')
      return
    }
    setSyncing(true)
    q.toast(`Pulling device assignments for ${users.length} PIM-eligible user(s)…`)
    try {
      const result = await callAction<{
        syncedAt?: string
        assignments?: { userId: string; devices?: PimDevice[]; error?: string; companionUpn?: string; companionResolved?: boolean }[]
        errors?: unknown[]
        error?: string
      }>('pim-device-assignments', {
        body: {
          users: users.map((u) => ({ id: u.id, displayName: u.displayName, upn: u.upn, companionOverride: getAlias(u.upn) })),
        },
      })
      if (result.error) throw new Error(result.error)
      const next: PimDevices = { syncedAt: result.syncedAt || new Date().toISOString(), byUser: {} }
      for (const a of result.assignments || [])
        next.byUser[a.userId] = {
          devices: a.devices || [],
          error: a.error || '',
          companionUpn: a.companionUpn || '',
          companionResolved: !!a.companionResolved,
        }
      await q.save((d) => {
        d.pimDevices = next
      })
      const risk = users.filter((u) => !(next.byUser[u.id]?.devices || []).length).length
      q.toast(`Device assignments synced for ${users.length} user(s)${risk ? ` · ⚠ ${risk} with no device assigned` : ''}.`)
    } catch (e) {
      q.toast('PIM device sync failed — ' + (e as Error).message)
    } finally {
      setSyncing(false)
    }
  }

  const openMap = async () => {
    setDraft({ ...aliases })
    setShowMap(true)
    if (candidates === null) {
      try {
        const r = await callAction<{ users?: Candidate[]; error?: string }>('pim-companion-candidates')
        if (r.error) throw new Error(r.error)
        setCandidates(r.users || [])
      } catch (e) {
        setCandidates([])
        q.toast('Could not load directory accounts — ' + (e as Error).message)
      }
    }
  }

  const setCompanionDraft = (adminUpn: string, value: string) => {
    const key = adminUpn.toLowerCase()
    const m = value.match(/([^\s()<>]+@[^\s()<>]+)/)
    const upn = m ? m[1].trim() : ''
    const match = upn && (candidates || []).find((c) => c.upn.toLowerCase() === upn.toLowerCase())
    setDraft((prev) => {
      const next = { ...prev }
      if (match) next[key] = match.upn
      else delete next[key]
      return next
    })
  }
  const clearCompanionDraft = (adminUpn: string) =>
    setDraft((prev) => {
      const next = { ...prev }
      delete next[adminUpn.toLowerCase()]
      return next
    })
  const saveMap = async () => {
    await q.save((d) => {
      d.pimDeviceAliases = { ...draft }
    })
    setShowMap(false)
    q.toast(`Saved ${Object.keys(draft).length} account mapping(s) — re-syncing…`)
    await runSync()
  }

  return (
    <>
      <PageHeader eyebrow={EYEBROW} title="PIM Device Assignments" />
      <div className="hh-toolbar">
        <div className="hh-toolbar-group">
          <span className="hh-badge hh-badge-neutral">
            {users.length} PIM-eligible privileged user{users.length !== 1 ? 's' : ''}
          </span>
          {pim && <span className={`hh-badge ${atRisk.length ? 'hh-badge-danger' : 'hh-badge-success'}`}>{atRisk.length} with no device assigned</span>}
        </div>
        <div className="hh-toolbar-group">
          <button className="hh-btn hh-btn-primary" disabled={syncing} onClick={runSync}>
            {syncing ? '⏳ Syncing…' : '🔄 Sync Device Assignments'}
          </button>
          <ExportMenu viewCount={filteredUsers.length} allCount={users.length} onExport={() => exportPimDevicesCsv(filteredUsers, pim)} />
          <button className="hh-btn" title="Manually map admin accounts whose normal account can't be auto-derived" onClick={() => (showMap ? setShowMap(false) : openMap())}>
            🔗 Account Mappings ({Object.keys(aliases).length})
          </button>
          <SearchBox value={search} placeholder="Search user / role…" width={200} onSubmit={setSearch} />
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
            <input type="checkbox" checked={riskOnly} onChange={(e) => setRiskOnly(e.target.checked)} /> Only at-risk
          </label>
        </div>
      </div>

      <div className="section-sub">
        PIM-eligible members of privileged Entra directory roles and the devices registered/owned in Entra by each — for scoping a
        Conditional Access policy that limits PIM activation to assigned devices. Users with <strong>no device assigned</strong> are
        flagged; copy a device's <strong>Device ID</strong> into a CA <em>filter for devices</em> rule. Permanent/standing
        assignments are intentionally excluded.
        {pim && (
          <span style={{ color: 'var(--hh-text-light)' }}>
            {' '}
            Last synced {fmtDate(pim.syncedAt)} · {distinctDevices.size} distinct device(s).
          </span>
        )}
      </div>

      {showMap && (
        <div className="hh-card" style={{ marginTop: 12 }}>
          <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 4 }}>🔗 Account Mappings</div>
          <div style={{ fontSize: 12, color: 'var(--hh-text-light)', marginBottom: 8 }}>
            Only needed for admin accounts whose normal (device-owning) account can't be auto-derived. Pick the person's normal
            account; leave blank to keep automatic resolution.
            {candidates === null ? ' Loading directory accounts…' : ` (${candidates.length} accounts available)`}
          </div>
          <datalist id="pimCandidates">
            {(candidates || []).map((c) => (
              <option key={c.id} value={`${c.displayName} (${c.upn})`} />
            ))}
          </datalist>
          <div style={{ overflowX: 'auto' }}>
            <table className="hh-table" style={{ fontSize: 12 }}>
              <thead>
                <tr>
                  <th>Admin account</th>
                  <th>Maps to (normal account)</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {users
                  .filter((u) => !search.trim() || [u.displayName, u.upn].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
                  .map((u) => {
                    const cur = draft[u.upn.toLowerCase()] || ''
                    const cand = cur ? (candidates || []).find((c) => c.upn.toLowerCase() === cur.toLowerCase()) : null
                    const inputVal = cand ? `${cand.displayName} (${cand.upn})` : cur
                    return (
                      <tr key={u.id}>
                        <td>
                          {u.displayName || u.upn}
                          <div style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>{u.upn}</div>
                        </td>
                        <td>
                          <input
                            list="pimCandidates"
                            className="hh-input"
                            style={{ width: 340 }}
                            defaultValue={inputVal}
                            placeholder="auto-derive (leave blank)"
                            disabled={candidates === null}
                            onChange={(e) => setCompanionDraft(u.upn, e.target.value)}
                          />
                        </td>
                        <td>
                          {cur && (
                            <button className="hh-btn hh-btn-sm" title="Clear mapping" onClick={() => clearCompanionDraft(u.upn)}>
                              ✕
                            </button>
                          )}
                        </td>
                      </tr>
                    )
                  })}
              </tbody>
            </table>
          </div>
          <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
            <button className="hh-btn hh-btn-primary" onClick={saveMap}>💾 Save & Re-sync</button>
            <button className="hh-btn" onClick={() => setShowMap(false)}>Cancel</button>
          </div>
        </div>
      )}

      {!haveRoles ? (
        <div className="hh-card" style={{ marginTop: 12 }}>
          No directory roles synced yet. Go to <strong>Azure Roles → Sync Directory Roles</strong> first, then return here to pull
          device assignments.
        </div>
      ) : users.length === 0 ? (
        <div className="hh-card" style={{ marginTop: 12 }}>
          No PIM-eligible members found in privileged directory roles. (Only Eligible/Activated assignments are listed — permanent
          assignments are excluded.)
        </div>
      ) : (
        <>
          {!pim && (
            <div className="hh-card" style={{ marginTop: 12 }}>
              {users.length} PIM-eligible privileged user(s) identified. Click <strong>Sync Device Assignments</strong> to pull their
              registered/owned devices.
            </div>
          )}
          {filteredUsers.length === 0 && pim ? (
            <div className="hh-card" style={{ marginTop: 12 }}>No users match the current filter.</div>
          ) : (
            filteredUsers.map((u) => {
              const rec = byUser[u.id]
              const devices = (rec && rec.devices) || []
              const notSynced = !rec
              const hasDevice = devices.length > 0
              const risk = !!rec && !hasDevice
              const companionUpn = (rec && rec.companionUpn) || ''
              const companionResolved = rec && rec.companionResolved
              const aliased = !!getAlias(u.upn)
              const cardStyle: React.CSSProperties = risk
                ? { borderLeft: '4px solid var(--hh-danger)' }
                : hasDevice
                  ? { borderLeft: '4px solid #16a34a' }
                  : {}
              return (
                <div className="hh-card" key={u.id} style={{ marginBottom: 12, ...cardStyle }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 8 }}>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>
                        {u.displayName || u.upn}
                        {risk && <span className="hh-badge hh-badge-danger" style={{ fontSize: 10, marginLeft: 6 }}>⚠ No device assigned</span>}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>{u.upn}</div>
                      {companionUpn && (
                        <div style={{ fontSize: 11, color: 'var(--hh-text-light)', marginTop: 2 }}>
                          {companionResolved ? '🔗 Devices from companion account ' : '⚠ Companion account not found: '}
                          <code>{companionUpn}</code>
                          {aliased && <span className="hh-badge hh-badge-info" style={{ fontSize: 10, marginLeft: 4 }}>manual mapping</span>}
                        </div>
                      )}
                      <div style={{ marginTop: 6, display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                        {u.roles.map((r, i) => (
                          <span key={i} className={`hh-badge ${r.assignmentType === 'Activated' ? 'hh-badge-warning' : 'hh-badge-info'}`} style={{ fontSize: 10 }} title={`${r.assignmentType} PIM assignment`}>
                            {r.roleName}
                          </span>
                        ))}
                      </div>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--hh-text-light)', flexShrink: 0 }}>
                      {devices.length} device{devices.length !== 1 ? 's' : ''}
                    </div>
                  </div>
                  {risk && (
                    <div style={{ marginTop: 8, padding: '8px 10px', background: 'rgba(220,38,38,0.08)', border: '1px solid var(--hh-danger)', borderRadius: 6, fontSize: 12 }}>
                      No device assigned — enforcing a device-based CA policy would lock this user out of PIM activation. Resolve
                      before scoping them in.
                    </div>
                  )}
                  {devices.length === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--hh-text-light)', marginTop: 8 }}>
                      {notSynced
                        ? 'Not synced yet — run Sync Device Assignments.'
                        : companionUpn && !companionResolved
                          ? `No companion account found (tried ${companionUpn}) and the admin account owns no devices.`
                          : 'No registered or owned devices found.'}
                    </div>
                  ) : (
                    <div style={{ marginTop: 10, overflowX: 'auto' }}>
                      <table className="hh-table" style={{ fontSize: 12 }}>
                        <thead>
                          <tr>
                            <th>Device</th>
                            <th>Join Type</th>
                            <th>Compliant</th>
                            <th>Managed</th>
                            <th>OS</th>
                            <th>Last Sign-In</th>
                            <th title="Entra device ID — use in a CA filter for devices rule">Device ID</th>
                          </tr>
                        </thead>
                        <tbody>
                          {devices.map((d, i) => (
                            <tr key={i}>
                              <td>
                                {d.displayName}
                                {d.accountEnabled === false && <span className="hh-badge hh-badge-neutral" style={{ fontSize: 10, marginLeft: 4 }}>disabled</span>}
                                {d.source === 'admin' && <span className="hh-badge hh-badge-neutral" style={{ fontSize: 10, marginLeft: 4 }} title="Registered to the admin account itself">admin acct</span>}
                                {d.model && <div style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>{[d.manufacturer, d.model].filter(Boolean).join(' ')}</div>}
                              </td>
                              <td>
                                {d.trustType === 'Workplace' ? (
                                  <span className="hh-badge hh-badge-warning" style={{ fontSize: 10 }}>{pimTrustLabel(d.trustType)}</span>
                                ) : (
                                  pimTrustLabel(d.trustType)
                                )}
                              </td>
                              <td>
                                {d.isCompliant ? (
                                  <span className="hh-badge hh-badge-success" style={{ fontSize: 10 }}>Yes</span>
                                ) : (
                                  <span className="hh-badge hh-badge-danger" style={{ fontSize: 10 }}>No</span>
                                )}
                              </td>
                              <td>{d.isManaged ? 'Yes' : 'No'}</td>
                              <td>
                                {d.operatingSystem || '—'}
                                {d.operatingSystemVersion ? ' ' + d.operatingSystemVersion : ''}
                              </td>
                              <td>{d.approximateLastSignInDateTime ? fmtDate(d.approximateLastSignInDateTime) : '—'}</td>
                              <td>
                                <code style={{ fontSize: 11 }}>{d.deviceId || '—'}</code>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )
            })
          )}
        </>
      )}
    </>
  )
}
