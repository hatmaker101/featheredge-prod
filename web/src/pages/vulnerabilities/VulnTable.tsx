import {
  fmtDate,
  sevBadgeClass,
  slaBadge,
  noteCount,
  withKev,
  type Vuln,
} from '../../lib/vulnerabilities'
import { useVuln } from './vulnStore'
import { StatusSelect, AssigneeSelect, ExcludeButton } from './VulnControls'

/** CVE table (used on the SLA page). Rows are pre-filtered/sorted by the caller. */
export default function VulnTable({ rows }: { rows: Vuln[] }) {
  const { data, kev, openNotes, openMitigation, openHosts, review, createTicket, clearTicket } = useVuln()
  if (!rows.length) return <div className="hh-card">None.</div>

  return (
    <div style={{ overflowX: 'auto' }}>
      <table className="hh-table" style={{ fontSize: 12 }}>
        <thead>
          <tr>
            <th>CVE</th>
            <th>Product</th>
            <th>Severity</th>
            <th>CVSS</th>
            <th>Hosts</th>
            <th>First Detected</th>
            <th>SLA</th>
            <th>Status</th>
            <th>Assignee</th>
            <th>Notes</th>
            <th>Ticket</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((raw) => {
            const v = withKev(raw, kev)
            const prods = v.products || []
            const badge = slaBadge(v, data.config)
            const nc = noteCount(v)
            return (
              <tr key={v.cveId}>
                <td>
                  <strong>{v.cveId}</strong>
                  {v.link && (
                    <a href={v.link} target="_blank" rel="noreferrer" title="Reference (e.g. NIST NVD)">
                      {' '}
                      ↗
                    </a>
                  )}
                  {v.title && (
                    <div style={{ color: 'var(--hh-text-light)', maxWidth: 280 }}>{v.title.slice(0, 100)}</div>
                  )}
                  <div style={{ marginTop: 4 }}>
                    <ExcludeButton v={v} />
                  </div>
                </td>
                <td style={{ maxWidth: 180 }}>
                  {prods.length ? (
                    <>
                      {prods.slice(0, 3).join(', ')}
                      {prods.length > 3 && <span style={{ color: 'var(--hh-text-light)' }}> +{prods.length - 3}</span>}
                    </>
                  ) : (
                    <span style={{ color: 'var(--hh-text-light)' }}>—</span>
                  )}
                </td>
                <td>
                  <span className={`hh-badge ${sevBadgeClass(v.severity)}`}>{v.severity || '—'}</span>
                </td>
                <td>{v.cvssScore != null ? v.cvssScore : '—'}</td>
                <td>
                  <button className="hh-btn hh-btn-sm" onClick={() => openHosts(v.cveId)}>
                    {Number(v.affectedHostCount || 0).toLocaleString()}
                  </button>
                </td>
                <td>{fmtDate(v.firstDetected)}</td>
                <td>{badge && <span className={`hh-badge ${badge.cls}`} title={badge.title}>{badge.label}</span>}</td>
                <td>
                  <StatusSelect v={v} />
                </td>
                <td>
                  <AssigneeSelect v={v} />
                </td>
                <td>
                  <button className="hh-btn hh-btn-sm" title="View / add notes" onClick={() => openNotes(v.cveId)}>
                    💬 {nc}
                  </button>
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {v.ticketId ? (
                    <>
                      <a className="hh-badge hh-badge-info" href={v.ticketUrl || '#'} target="_blank" rel="noreferrer">
                        🎫 #{String(v.ticketId)}
                      </a>{' '}
                      <button
                        className="hh-btn hh-btn-sm"
                        title="Clear ticket link (testing only — does not delete in Freshservice)"
                        onClick={() => void clearTicket(v.cveId)}
                      >
                        ✕
                      </button>
                    </>
                  ) : (
                    <button className="hh-btn hh-btn-sm" onClick={() => void createTicket(v.cveId)}>
                      🎫 Ticket
                    </button>
                  )}
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button className="hh-btn hh-btn-sm" title="Mark reviewed" onClick={() => void review(v.cveId)}>
                    ✓
                  </button>{' '}
                  <button
                    className="hh-btn hh-btn-sm"
                    title="Mitigation research (NVD + CISA KEV)"
                    onClick={() => openMitigation(v.cveId)}
                  >
                    🔎
                  </button>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
