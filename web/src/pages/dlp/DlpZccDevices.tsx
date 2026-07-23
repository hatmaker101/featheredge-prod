import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import PageHeader from '../../components/PageHeader'
import SearchBox from '../../components/ui/SearchBox'
import ExportMenu from '../../components/ui/ExportMenu'
import { callAction } from '../../lib/api'
import { blobKey } from '../../lib/hooks'
import {
  ZCC_BLOB,
  activeZccUsers,
  exportZccDevicesCsv,
  filterZccUsers,
  fmtZccDate,
  isOffboardedUser,
  newlyEnrolledZccUsers,
  NEWLY_ENROLLED_DAYS,
  ziaCounts,
  userZiaBadge,
  type ZccUserRecord,
} from '../../lib/zcc'
import { useDlp } from './dlpStore'
import ZccDeviceTable from './ZccDeviceTable'

interface SyncPayload {
  deviceCount?: number
  userCount?: number
  unassignedCount?: number
  csv?: { matched?: number; unmatched?: number; ziaColumnFound?: boolean; carriedForward?: number; csvError?: string | null }
  ziaRefreshedAt?: string | null
  error?: string
}

/** Per-user card + device table — used for both the main list and the
 *  "Recently Enrolled" spotlight section, which share everything but an
 *  optional extra tag and border accent. */
function ZccUserCard({ r, tag, borderColor }: { r: ZccUserRecord; tag?: { cls: string; label: string }; borderColor?: string }) {
  const badge = userZiaBadge(r.devices)
  const cardStyle: React.CSSProperties = borderColor
    ? { borderLeft: `4px solid ${borderColor}` }
    : badge.cls === 'hh-badge-danger'
      ? { borderLeft: '4px solid var(--hh-danger)' }
      : r.devices.length
        ? { borderLeft: '4px solid #16a34a' }
        : {}
  return (
    <div className="hh-card" style={{ marginBottom: 12, ...cardStyle }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ fontWeight: 600, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}>
          {r.user}
          {tag && (
            <span className={`hh-badge ${tag.cls}`} style={{ fontSize: 10 }}>
              {tag.label}
            </span>
          )}
          <span className={`hh-badge ${badge.cls}`} style={{ fontSize: 10 }}>
            {badge.label}
          </span>
        </div>
        <div style={{ fontSize: 12, color: 'var(--hh-text-light)', flexShrink: 0 }}>
          {r.devices.length} device{r.devices.length !== 1 ? 's' : ''}
        </div>
      </div>
      <ZccDeviceTable devices={r.devices} />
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
  const offboardedCount = Object.values(zcc.byUser).filter(isOffboardedUser).length
  const allUsers = activeZccUsers(zcc.byUser)
  const filteredUsers = filterZccUsers(allUsers, search)
  const allDevices = [...allUsers.flatMap((r) => r.devices), ...zcc.unassignedDevices]
  const distinctDevices = new Set(allDevices.map((d) => d.udid).filter(Boolean))
  const counts = ziaCounts(allDevices)
  const newlyEnrolled = newlyEnrolledZccUsers(allUsers)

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
          {counts.notConnected > 0 && <span className="hh-badge hh-badge-warning">{counts.notConnected} enabled - no recent check-ins</span>}
          {counts.disabled > 0 && <span className="hh-badge hh-badge-danger">{counts.disabled} disabled</span>}
          {counts.unknown > 0 && <span className="hh-badge hh-badge-neutral">{counts.unknown} unknown</span>}
          {newlyEnrolled.length > 0 && (
            <span className="hh-badge hh-badge-info">
              🆕 {newlyEnrolled.length} enrolled in last {NEWLY_ENROLLED_DAYS}d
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
        {offboardedCount > 0 && (
          <span style={{ color: 'var(--hh-text-light)' }}>
            {' '}
            {offboardedCount} offboarded employee{offboardedCount !== 1 ? 's' : ''} with enrolled device(s) — see the{' '}
            <strong>Offboarded Devices</strong> page.
          </span>
        )}
      </div>

      {zcc.syncedAt && newlyEnrolled.length > 0 && (
        <>
          <div style={{ fontWeight: 600, fontSize: 14, margin: '4px 0' }}>
            🆕 Recently Enrolled{' '}
            <span style={{ fontSize: 12, color: 'var(--hh-text-light)', fontWeight: 400 }}>
              — device registered within the last {NEWLY_ENROLLED_DAYS} days. Check new hires here promptly; a device
              that never shows up is exactly the "silent auto-enrollment miss" gap this catches.
            </span>
          </div>
          {newlyEnrolled.map((r) => (
            <ZccUserCard key={'new-' + r.user} r={r} tag={{ cls: 'hh-badge-info', label: '🆕 New' }} borderColor="var(--hh-frost)" />
          ))}
          <div style={{ borderTop: '1px solid var(--hh-border)', margin: '4px 0 16px' }} />
        </>
      )}

      {!zcc.syncedAt ? (
        <div className="hh-card" style={{ marginTop: 12 }}>
          Not synced yet. Click <strong>Sync Now</strong> to pull enrolled devices and ZIA status.
        </div>
      ) : filteredUsers.length === 0 ? (
        <div className="hh-card" style={{ marginTop: 12 }}>No users match the current filter.</div>
      ) : (
        filteredUsers.map((r) => <ZccUserCard key={r.user} r={r} />)
      )}

      {zcc.syncedAt && zcc.unassignedDevices.length > 0 && (
        <div className="hh-card" style={{ marginTop: 12 }}>
          <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 4 }}>
            Unassigned devices ({zcc.unassignedDevices.length})
          </div>
          <div style={{ fontSize: 12, color: 'var(--hh-text-light)', marginBottom: 4 }}>
            Devices with no associated user (kiosks, decommissioned, or deregistered accounts).
          </div>
          <ZccDeviceTable devices={zcc.unassignedDevices} />
        </div>
      )}
    </>
  )
}
