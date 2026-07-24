import { fmtZccDate, fmtZccEpochSeconds, ziaStatusBadge, zccComputerName, zccHostnameLabel, type ZccDevice } from '../../lib/zcc'

/** Shared per-device table — used by both the main ZCC Devices page and the Offboarded page. */
export default function ZccDeviceTable({ devices }: { devices: ZccDevice[] }) {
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
            <th title="Derived from the Client Connector UDID — matches Tanium/Intune Computer Name">Computer Name</th>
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
                </td>
                <td>{fmtZccDate(d.ziaLastSeen)}</td>
                <td>{d.osVersion || '—'}</td>
                <td>{d.agentVersion || '—'}</td>
                <td>
                  {d.registrationState || '—'}
                  {d.registrationTime && (
                    <div style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>Enrolled {fmtZccEpochSeconds(d.registrationTime)}</div>
                  )}
                </td>
                <td>
                  <code style={{ fontSize: 11 }} title={d.udid || undefined}>
                    {zccComputerName(d.udid) || '—'}
                  </code>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
