import { useState } from 'react'
import PageHeader from '../../components/PageHeader'
import SearchBox from '../../components/ui/SearchBox'
import ExportMenu from '../../components/ui/ExportMenu'
import { exportZccDevicesCsv, filterZccUsers, fmtZccDate, offboardedZccUsers, userZiaBadge } from '../../lib/zcc'
import { useDlp } from './dlpStore'
import ZccDeviceTable from './ZccDeviceTable'

export default function DlpZccOffboarded() {
  const q = useDlp()
  const [search, setSearch] = useState('')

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
  const allUsers = offboardedZccUsers(zcc.byUser)
  const filteredUsers = filterZccUsers(allUsers, search)

  return (
    <>
      <PageHeader
        eyebrow="DLP audit"
        title="Offboarded Devices"
        sub="Users whose Entra account is no longer enabled, but who still have an enrolled Client Connector device."
      />
      <div className="hh-toolbar">
        <div className="hh-toolbar-group">
          <span className="hh-badge hh-badge-danger">{allUsers.length} offboarded user(s) still enrolled</span>
        </div>
        <div className="hh-toolbar-group">
          <ExportMenu
            viewCount={filteredUsers.length}
            allCount={allUsers.length}
            onExport={(scope) => exportZccDevicesCsv(scope, allUsers, filteredUsers)}
          />
          <SearchBox value={search} placeholder="Search user / hostname / UDID…" width={220} onSubmit={setSearch} />
        </div>
      </div>

      <div className="section-sub">
        Cross-referenced against Entra's currently-enabled directory users. A device listed here should typically be
        deregistered from Client Connector as part of offboarding cleanup — use the main{' '}
        <strong>ZCC Devices</strong> page's Sync Now to refresh this list.
        {zcc.syncedAt && <span style={{ color: 'var(--hh-text-light)' }}> Last synced {fmtZccDate(zcc.syncedAt)}.</span>}
      </div>

      {!zcc.syncedAt ? (
        <div className="hh-card" style={{ marginTop: 12 }}>
          Not synced yet — go to the <strong>ZCC Devices</strong> page and click <strong>Sync Now</strong>.
        </div>
      ) : allUsers.length === 0 ? (
        <div className="hh-card" style={{ marginTop: 12 }}>
          No offboarded employees currently have an enrolled ZCC device. 🎉
        </div>
      ) : filteredUsers.length === 0 ? (
        <div className="hh-card" style={{ marginTop: 12 }}>No users match the current filter.</div>
      ) : (
        filteredUsers.map((r) => {
          const badge = userZiaBadge(r.devices)
          return (
            <div className="hh-card" key={r.user} style={{ borderLeft: '4px solid var(--hh-danger)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 8 }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}>
                    {r.user}
                    <span className={`hh-badge ${badge.cls}`} style={{ fontSize: 10 }}>
                      {badge.label}
                    </span>
                  </div>
                </div>
                <div style={{ fontSize: 12, color: 'var(--hh-text-light)', flexShrink: 0 }}>
                  {r.devices.length} device{r.devices.length !== 1 ? 's' : ''}
                </div>
              </div>
              <ZccDeviceTable devices={r.devices} />
            </div>
          )
        })
      )}
    </>
  )
}
