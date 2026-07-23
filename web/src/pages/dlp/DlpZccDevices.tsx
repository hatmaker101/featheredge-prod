import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import PageHeader from '../../components/PageHeader'
import SearchBox from '../../components/ui/SearchBox'
import ExportMenu from '../../components/ui/ExportMenu'
import { callAction } from '../../lib/api'
import { blobKey } from '../../lib/hooks'
import {
  ZCC_BLOB,
  exportZccDevicesCsv,
  filterZccUsers,
  fmtZccDate,
  isOffboardedUser,
  ziaCounts,
  ziaStatusBadge,
  userZiaBadge,
  zccHostnameLabel,
  type ZccDevice,
} from '../../lib/zcc'
import { useDlp } from './dlpStore'

interface SyncPayload {
  deviceCount?: number
  userCount?: number
  unassignedCount?: number
  csv?: { matched?: number; unmatched?: number; ziaColumnFound?: boolean; carriedForward?: number; csvError?: string | null }
  ziaRefreshedAt?: string | null
  error?: string
}

function DeviceTable({ devices }: { devices: ZccDevice[] }) {
  return (
    <div style={{ marginTop: 10, overflowX: 'auto' }}>
      <table className="hh-table" style={{ fontSize: 12 }}>
        <thead>
          <tr>
            <th>Device</th>
            <th>ZIA Status</th>
            <th>Last Seen Connected to ZIA</th>
            <th>OS</th>
            <th>Agent Version</th>
            <th>Registration</th>
            <th title="Client Connector unique device ID">UDID</th>
          </tr>
        </thead>
        <tbody>
          {devices.map((d) => {
            const badge = ziaStatusBadge(d)
            return (
              <tr key={d.udid}>
                <td>
                  {zccHostnameLabel(d.hostname)}
                  {d.detail && <div style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>{d.detail}</div>}
                </td>
                <td>
                  <span className={`hh-badge ${badge.cls}`} style={{ fontSize: 10 }}>
                    {badge.label}
                  </span>
                  {d.ziaHealth && <div style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>{d.ziaHealth}</div>}
                </td>
                <td>{fmtZccDate(d.ziaLastSeen)}</td>
                <td>{d.osVersion || '—'}</td>
                <td>{d.agentVersion || '—'}</td>
                <td>{d.registrationState || '—'}</td>
                <td>
                  <code style={{ fontSize: 11 }}>{d.udid || '—'}</code>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export default function DlpZccDevices() {
  const q = useDlp()
  const qc = useQueryClient()
  const [search, setSearch] = useState('')
  const [syncing, setSyncing] = useState(false)

  if (q.zccState.isError)
    return (
      <div className="hh-state">
        <p>Couldn’t load ZCC device data (temporary). Refresh to retry.</p>
      </div>
    )
  if (q.zccState.isPending)
    return (
      <div className="hh-state">
        <div className="hh-spinner" />
        <span>Loading ZCC devices…</span>
      </div>
    )

  const zcc = q.zcc
  const allUsers = Object.values(zcc.byUser)
  const filteredUsers = filterZccUsers(zcc.byUser, search)
  const allDevices = [...allUsers.flatMap((r) => r.devices), ...zcc.unassignedDevices]
  const distinctDevices = new Set(allDevices.map((d) => d.udid).filter(Boolean))
  const counts = ziaCounts(allDevices)
  const offboardedCount = allUsers.filter(isOffboardedUser).length

  const sync = async () => {
    setSyncing(true)
    try {
      const payload = await callAction<SyncPayload>('zcc-device-sync')
      if (payload.error) throw new Error(payload.error)
      await qc.invalidateQueries({ queryKey: blobKey(ZCC_BLOB) })
      const base = `ZCC sync: ${payload.deviceCount ?? 0} device(s) across ${payload.userCount ?? 0} user(s)`
      if (payload.csv?.ziaColumnFound) {
        q.toast(base)
      } else {
        q.toast(
          `${base} — ⚠ ZIA status could not be refreshed this run (likely Zscaler-side rate limit); showing last known status for ${payload.csv?.carriedForward ?? 0} device(s).`,
        )
      }
    } catch (e) {
      q.toast('ZCC sync failed — ' + (e as Error).message)
    } finally {
      setSyncing(false)
    }
  }

  return (
    <>
      <PageHeader eyebrow="DLP audit" title="ZCC Devices" sub="Zscaler Client Connector enrollment and per-device ZIA status." />
      <div className="hh-toolbar">
        <div className="hh-toolbar-group">
          <span className="hh-badge hh-badge-neutral">{distinctDevices.size} enrolled device(s)</span>
          <span className="hh-badge hh-badge-success">{counts.enabled} enabled</span>
          {counts.notConnected > 0 && <span className="hh-badge hh-badge-warning">{counts.notConnected} enabled, not connected</span>}
          {counts.disabled > 0 && <span className="hh-badge hh-badge-danger">{counts.disabled} disabled</span>}
          {counts.unknown > 0 && <span className="hh-badge hh-badge-neutral">{counts.unknown} unknown</span>}
          {offboardedCount > 0 && (
            <span className="hh-badge hh-badge-danger" title="User's Entra account is disabled/removed but still has an enrolled device">
              ⚠ {offboardedCount} offboarded user{offboardedCount !== 1 ? 's' : ''} still enrolled
            </span>
          )}
        </div>
        <div className="hh-toolbar-group">
          <button className="hh-btn hh-btn-primary" disabled={syncing} onClick={sync}>
            {syncing ? '⏳ Syncing…' : '🔄 Sync Now'}
          </button>
          <ExportMenu
            viewCount={filteredUsers.length}
            allCount={allUsers.length}
            onExport={(scope) => exportZccDevicesCsv(scope, allUsers, filteredUsers)}
          />
          <SearchBox value={search} placeholder="Search user / hostname / UDID…" width={220} onSubmit={setSearch} />
        </div>
      </div>

      <div className="section-sub">
        Enrolled Client Connector devices and whether each has ZIA enabled or disabled, pulled from Zscaler's Client
        Connector Portal API. This endpoint is rate-limited on Zscaler's side — the daily cron sync already covers
        this; avoid repeated manual syncs.
        {zcc.syncedAt && <span style={{ color: 'var(--hh-text-light)' }}> Device list last synced {fmtZccDate(zcc.syncedAt)}.</span>}
        {zcc.ziaRefreshedAt && zcc.ziaRefreshedAt !== zcc.syncedAt && (
          <span style={{ color: 'var(--hh-text-light)' }}> ZIA status last refreshed {fmtZccDate(zcc.ziaRefreshedAt)} — most recent sync(s) couldn't reach the status export.</span>
        )}
      </div>

      {!zcc.syncedAt ? (
        <div className="hh-card" style={{ marginTop: 12 }}>
          Not synced yet. Click <strong>Sync Now</strong> to pull enrolled devices and ZIA status.
        </div>
      ) : filteredUsers.length === 0 ? (
        <div className="hh-card" style={{ marginTop: 12 }}>No users match the current filter.</div>
      ) : (
        filteredUsers.map((r) => {
          const badge = userZiaBadge(r.devices)
          const offboarded = isOffboardedUser(r)
          const cardStyle: React.CSSProperties =
            offboarded || badge.cls === 'hh-badge-danger'
              ? { borderLeft: '4px solid var(--hh-danger)' }
              : r.devices.length
                ? { borderLeft: '4px solid #16a34a' }
                : {}
          return (
            <div className="hh-card" key={r.user} style={cardStyle}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 8 }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}>
                    {r.user}
                    {offboarded && (
                      <span
                        className="hh-badge hh-badge-danger"
                        style={{ fontSize: 10 }}
                        title="Not in Entra's current enabled-user set — verify this device should still be enrolled"
                      >
                        ⚠ Offboarded
                      </span>
                    )}
                    <span className={`hh-badge ${badge.cls}`} style={{ fontSize: 10 }}>
                      {badge.label}
                    </span>
                  </div>
                </div>
                <div style={{ fontSize: 12, color: 'var(--hh-text-light)', flexShrink: 0 }}>
                  {r.devices.length} device{r.devices.length !== 1 ? 's' : ''}
                </div>
              </div>
              <DeviceTable devices={r.devices} />
            </div>
          )
        })
      )}

      {zcc.syncedAt && zcc.unassignedDevices.length > 0 && (
        <div className="hh-card" style={{ marginTop: 12 }}>
          <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 4 }}>
            Unassigned devices ({zcc.unassignedDevices.length})
          </div>
          <div style={{ fontSize: 12, color: 'var(--hh-text-light)', marginBottom: 4 }}>
            Devices with no associated user (kiosks, decommissioned, or deregistered accounts).
          </div>
          <DeviceTable devices={zcc.unassignedDevices} />
        </div>
      )}
    </>
  )
}
