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
  exportNewHireCandidatesCsv,
  exportZccDevicesCsv,
  filterNewHireCandidates,
  filterZccUsers,
  filterZccUsersByStatus,
  fmtZccDate,
  newlyEnrolledZccUsers,
  NEWLY_ENROLLED_DAYS,
  offboardedZccUsers,
  ziaCounts,
  userZiaBadge,
  zccComputerName,
  type ZccUserRecord,
  type ZiaStatusKind,
} from '../../lib/zcc'
import { useDlp } from './dlpStore'
import ZccDeviceTable from './ZccDeviceTable'

type ZccTab = 'active' | 'new-enrolled' | 'not-enrolled' | 'offboarded'

interface SyncPayload {
  deviceCount?: number
  userCount?: number
  unassignedCount?: number
  csv?: { matched?: number; unmatched?: number; ziaColumnFound?: boolean; carriedForward?: number; csvError?: string | null }
  ziaRefreshedAt?: string | null
  error?: string
}

/** Clickable status-count badge — toggles a filter on click, dims when a
 *  different filter is active, outlines itself when it's the active one. */
function ZiaFilterBadge({
  cls,
  label,
  active,
  dim,
  onClick,
}: {
  cls: string
  label: string
  active: boolean
  dim: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className={`hh-badge ${cls}`}
      onClick={onClick}
      title={active ? 'Click to clear this filter' : 'Click to show only these devices'}
      style={{
        cursor: 'pointer',
        border: 'none',
        font: 'inherit',
        opacity: dim ? 0.5 : 1,
        outline: active ? '2px solid currentColor' : 'none',
        outlineOffset: 1,
      }}
    >
      {label}
    </button>
  )
}

/** Copyable computer-name chip — click to copy, brief checkmark feedback,
 *  raw UDID available on hover for anyone who needs to look it up in Zscaler. */
function ComputerNameChip({ udid }: { udid: string }) {
  const { toast } = useDlp()
  const [copied, setCopied] = useState(false)
  const name = zccComputerName(udid)
  if (!name) return null
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(name)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      toast('Copy failed')
    }
  }
  return (
    <button
      type="button"
      onClick={() => void copy()}
      title={`UDID: ${udid} — click to copy Computer Name`}
      className="hh-badge hh-badge-neutral"
      style={{ cursor: 'pointer', border: 'none', font: 'inherit', display: 'inline-flex', alignItems: 'center', gap: 4 }}
    >
      <code>{name}</code>
      <span>{copied ? '✓' : '📋'}</span>
    </button>
  )
}

/** Per-user card + device table — used across all four tabs. */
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
        <div>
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
          {r.hireDate && <div style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>Hired {fmtZccDate(r.hireDate)}</div>}
          {r.devices.length > 0 && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
              {r.devices.map((d) => (
                <ComputerNameChip key={d.udid} udid={d.udid} />
              ))}
            </div>
          )}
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
  const [tab, setTab] = useState<ZccTab>('active')
  const [activeSearch, setActiveSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<ZiaStatusKind | null>(null)
  const [newEnrolledSearch, setNewEnrolledSearch] = useState('')
  const [notEnrolledSearch, setNotEnrolledSearch] = useState('')
  const [offboardedSearch, setOffboardedSearch] = useState('')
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
  const activeUsers = activeZccUsers(zcc.byUser)
  const activeFiltered = filterZccUsers(filterZccUsersByStatus(activeUsers, statusFilter), activeSearch)
  const allDevices = [...activeUsers.flatMap((r) => r.devices), ...zcc.unassignedDevices]
  const distinctDevices = new Set(allDevices.map((d) => d.udid).filter(Boolean))
  const counts = ziaCounts(allDevices)

  const newlyEnrolled = newlyEnrolledZccUsers(activeUsers)
  const newlyEnrolledFiltered = filterZccUsers(newlyEnrolled, newEnrolledSearch)

  const notYetEnrolled = zcc.notYetEnrolled
  const notYetEnrolledFiltered = filterNewHireCandidates(notYetEnrolled, notEnrolledSearch)

  const offboardedUsers = offboardedZccUsers(zcc.byUser)
  const offboardedFiltered = filterZccUsers(offboardedUsers, offboardedSearch)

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
        <div className="hh-toolbar-group" />
        <div className="hh-toolbar-group">
          <button className="hh-btn hh-btn-primary" disabled={syncing} onClick={sync}>
            {syncing ? '⏳ Syncing…' : '🔄 Sync Now'}
          </button>
        </div>
      </div>

      <div className="section-sub">
        Enrolled Client Connector devices, whether each has ZIA enabled or disabled, and known enrollment gaps —
        pulled from Zscaler's Client Connector Portal API and cross-referenced against Entra. The service-status
        export is rate-limited on Zscaler's side — the daily cron sync already covers this; avoid repeated manual
        syncs.
        {zcc.syncedAt && <span style={{ color: 'var(--hh-text-light)' }}> Device list last synced {fmtZccDate(zcc.syncedAt)}.</span>}
        {zcc.ziaRefreshedAt && zcc.ziaRefreshedAt !== zcc.syncedAt && (
          <span style={{ color: 'var(--hh-text-light)' }}> ZIA status last refreshed {fmtZccDate(zcc.ziaRefreshedAt)} — most recent sync(s) couldn't reach the status export.</span>
        )}
      </div>

      <div className="hh-tabs">
        <button className={`hh-tab ${tab === 'active' ? 'active' : ''}`} onClick={() => setTab('active')}>
          Active Devices
        </button>
        <button className={`hh-tab ${tab === 'new-enrolled' ? 'active' : ''}`} onClick={() => setTab('new-enrolled')}>
          Recently Enrolled ({newlyEnrolled.length})
        </button>
        <button className={`hh-tab ${tab === 'not-enrolled' ? 'active' : ''}`} onClick={() => setTab('not-enrolled')}>
          New Hires Not Yet Enrolled ({notYetEnrolled.length})
        </button>
        <button className={`hh-tab ${tab === 'offboarded' ? 'active' : ''}`} onClick={() => setTab('offboarded')}>
          Offboarded ({offboardedUsers.length})
        </button>
      </div>

      {tab === 'active' && (
        <>
          <div className="hh-toolbar">
            <div className="hh-toolbar-group">
              <button
                type="button"
                className="hh-badge hh-badge-neutral"
                onClick={() => setStatusFilter(null)}
                title="Show all devices"
                style={{ cursor: 'pointer', border: 'none', font: 'inherit' }}
              >
                {distinctDevices.size} enrolled device(s)
              </button>
              <ZiaFilterBadge
                cls="hh-badge-success"
                label={`${counts.enabled} enabled`}
                active={statusFilter === 'enabled'}
                dim={statusFilter !== null && statusFilter !== 'enabled'}
                onClick={() => setStatusFilter(statusFilter === 'enabled' ? null : 'enabled')}
              />
              {counts.notConnected > 0 && (
                <ZiaFilterBadge
                  cls="hh-badge-warning"
                  label={`${counts.notConnected} enabled - no recent check-ins`}
                  active={statusFilter === 'not-connected'}
                  dim={statusFilter !== null && statusFilter !== 'not-connected'}
                  onClick={() => setStatusFilter(statusFilter === 'not-connected' ? null : 'not-connected')}
                />
              )}
              {counts.disabled > 0 && (
                <ZiaFilterBadge
                  cls="hh-badge-danger"
                  label={`${counts.disabled} disabled`}
                  active={statusFilter === 'disabled'}
                  dim={statusFilter !== null && statusFilter !== 'disabled'}
                  onClick={() => setStatusFilter(statusFilter === 'disabled' ? null : 'disabled')}
                />
              )}
              {counts.unknown > 0 && (
                <ZiaFilterBadge
                  cls="hh-badge-neutral"
                  label={`${counts.unknown} unknown`}
                  active={statusFilter === 'unknown'}
                  dim={statusFilter !== null && statusFilter !== 'unknown'}
                  onClick={() => setStatusFilter(statusFilter === 'unknown' ? null : 'unknown')}
                />
              )}
            </div>
            <div className="hh-toolbar-group">
              <ExportMenu
                viewCount={activeFiltered.length}
                allCount={activeUsers.length}
                onExport={(scope) => exportZccDevicesCsv(scope, activeUsers, activeFiltered)}
              />
              <SearchBox value={activeSearch} placeholder="Search user / hostname / UDID…" width={220} onSubmit={setActiveSearch} />
            </div>
          </div>

          {!zcc.syncedAt ? (
            <div className="hh-card" style={{ marginTop: 12 }}>
              Not synced yet. Click <strong>Sync Now</strong> to pull enrolled devices and ZIA status.
            </div>
          ) : activeFiltered.length === 0 ? (
            <div className="hh-card" style={{ marginTop: 12 }}>No users match the current filter.</div>
          ) : (
            activeFiltered.map((r) => <ZccUserCard key={r.user} r={r} />)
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
      )}

      {tab === 'new-enrolled' && (
        <>
          <div className="hh-toolbar">
            <div className="hh-toolbar-group">
              <span className="hh-badge hh-badge-info">
                🆕 {newlyEnrolled.length} user(s) enrolled in last {NEWLY_ENROLLED_DAYS}d
              </span>
            </div>
            <div className="hh-toolbar-group">
              <ExportMenu
                viewCount={newlyEnrolledFiltered.length}
                allCount={newlyEnrolled.length}
                onExport={(scope) => exportZccDevicesCsv(scope, newlyEnrolled, newlyEnrolledFiltered)}
              />
              <SearchBox value={newEnrolledSearch} placeholder="Search user / hostname / UDID…" width={220} onSubmit={setNewEnrolledSearch} />
            </div>
          </div>
          <div className="section-sub">
            Devices registered within the last {NEWLY_ENROLLED_DAYS} days, most recent first. Sorted out of the main
            list so new enrollments stay visible until they "graduate" into the regular fleet.
          </div>
          {!zcc.syncedAt ? (
            <div className="hh-card" style={{ marginTop: 12 }}>Not synced yet.</div>
          ) : newlyEnrolledFiltered.length === 0 ? (
            <div className="hh-card" style={{ marginTop: 12 }}>No devices enrolled in the last {NEWLY_ENROLLED_DAYS} days.</div>
          ) : (
            newlyEnrolledFiltered.map((r) => <ZccUserCard key={r.user} r={r} borderColor="var(--hh-frost)" />)
          )}
        </>
      )}

      {tab === 'not-enrolled' && (
        <>
          <div className="hh-toolbar">
            <div className="hh-toolbar-group">
              <span className="hh-badge hh-badge-danger">
                ⚠ {notYetEnrolled.length} new hire(s) without an enrolled device
              </span>
            </div>
            <div className="hh-toolbar-group">
              <ExportMenu
                viewCount={notYetEnrolledFiltered.length}
                allCount={notYetEnrolled.length}
                onExport={(scope) => exportNewHireCandidatesCsv(scope, notYetEnrolled, notYetEnrolledFiltered)}
              />
              <SearchBox value={notEnrolledSearch} placeholder="Search name / email…" width={220} onSubmit={setNotEnrolledSearch} />
            </div>
          </div>
          <div className="section-sub">
            Entra accounts created within the last {NEWLY_ENROLLED_DAYS} days that have no device anywhere in ZCC —
            the known gap where Zscaler doesn't always auto-enroll a new hire. Chase these down before they age out
            of this window.
          </div>
          {!zcc.syncedAt ? (
            <div className="hh-card" style={{ marginTop: 12 }}>Not synced yet.</div>
          ) : notYetEnrolledFiltered.length === 0 ? (
            <div className="hh-card" style={{ marginTop: 12 }}>
              No recently-created Entra accounts are missing a ZCC device. 🎉
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="hh-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>UPN</th>
                    <th>Email</th>
                    <th title="From Entra's employeeHireDate — when they were supposed to start">Hire Date</th>
                    <th>Entra Created</th>
                  </tr>
                </thead>
                <tbody>
                  {notYetEnrolledFiltered.map((c) => (
                    <tr key={c.upn}>
                      <td>{c.displayName || '—'}</td>
                      <td>{c.upn}</td>
                      <td>{c.mail || '—'}</td>
                      <td>{fmtZccDate(c.hireDate)}</td>
                      <td>{fmtZccDate(c.createdDateTime)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {tab === 'offboarded' && (
        <>
          <div className="hh-toolbar">
            <div className="hh-toolbar-group">
              <span className="hh-badge hh-badge-danger">{offboardedUsers.length} offboarded user(s) still enrolled</span>
            </div>
            <div className="hh-toolbar-group">
              <ExportMenu
                viewCount={offboardedFiltered.length}
                allCount={offboardedUsers.length}
                onExport={(scope) => exportZccDevicesCsv(scope, offboardedUsers, offboardedFiltered)}
              />
              <SearchBox value={offboardedSearch} placeholder="Search user / hostname / UDID…" width={220} onSubmit={setOffboardedSearch} />
            </div>
          </div>
          <div className="section-sub">
            Users whose Entra account is no longer enabled, but who still have an enrolled Client Connector device —
            cross-referenced against Entra's currently-enabled directory users. These should typically be
            deregistered from Client Connector as part of offboarding cleanup.
          </div>
          {!zcc.syncedAt ? (
            <div className="hh-card" style={{ marginTop: 12 }}>Not synced yet.</div>
          ) : offboardedFiltered.length === 0 ? (
            <div className="hh-card" style={{ marginTop: 12 }}>
              No offboarded employees currently have an enrolled ZCC device. 🎉
            </div>
          ) : (
            offboardedFiltered.map((r) => <ZccUserCard key={r.user} r={r} />)
          )}
        </>
      )}
    </>
  )
}
