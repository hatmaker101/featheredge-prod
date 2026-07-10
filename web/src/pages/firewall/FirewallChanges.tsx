import PageHeader from '../../components/PageHeader'
import { cabStatusBadge, fmtDate, platformClass, platformShort, riskClass } from '../../lib/firewall'
import { useFirewall } from './firewallStore'

export default function FirewallChanges() {
  const { data, openChange, save, toast, freshserviceConfigured } = useFirewall()
  const changes = data.changes

  const del = async (id: string) => {
    if (!confirm('Delete this change request?')) return
    await save((d) => {
      d.changes = d.changes.filter((c) => c.id !== id)
    })
    toast('Change request deleted')
  }

  return (
    <>
      <PageHeader
        eyebrow="Firewall audit"
        title="Change Requests"
        sub="FreshService change tickets tied to firewall rule modifications."
      />
      <div className="hh-toolbar">
        <div className="hh-toolbar-group">
          <span style={{ fontSize: 13, color: 'var(--hh-text-light)' }}>
            {freshserviceConfigured
              ? '✅ FreshService connected — change requests can be submitted directly'
              : '⚠️ FreshService not configured — see Settings to set up the proxy'}
          </span>
        </div>
        <div className="hh-toolbar-group">
          <button className="hh-btn hh-btn-primary" onClick={() => openChange()}>
            + New Change Request
          </button>
        </div>
      </div>

      <div className="hh-card" style={{ padding: 0 }}>
        {changes.length === 0 ? (
          <div className="hh-state">
            <div style={{ fontSize: 40, marginBottom: 8 }}>📝</div>
            <p>No change requests yet.</p>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="hh-table">
              <thead>
                <tr>
                  <th>CR #</th>
                  <th>Platform</th>
                  <th>Rule(s)</th>
                  <th>Type</th>
                  <th>Risk</th>
                  <th>CAB Status</th>
                  <th>Ticket #</th>
                  <th>Scheduled</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {changes.map((ch) => {
                  const cb = cabStatusBadge(ch.cabStatus)
                  return (
                    <tr key={ch.id}>
                      <td className="mono">{ch.crNumber || '—'}</td>
                      <td>
                        <span className={`platform-pill ${platformClass(ch.platform)}`}>
                          {platformShort(ch.platform)}
                        </span>
                      </td>
                      <td className="mono">{ch.ruleIds || '—'}</td>
                      <td>{ch.changeType || '—'}</td>
                      <td>
                        <span className={`hh-badge ${riskClass(ch.risk)}`}>{ch.risk || '—'}</span>
                      </td>
                      <td>
                        <span className={`hh-badge ${cb.cls}`}>{cb.label}</span>
                      </td>
                      <td className="mono">
                        {ch.fsUrl ? (
                          <a href={ch.fsUrl} target="_blank" rel="noopener noreferrer">
                            {ch.fsTicket || '—'}
                          </a>
                        ) : (
                          ch.fsTicket || '—'
                        )}
                      </td>
                      <td>{fmtDate(ch.scheduled)}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <button className="hh-btn hh-btn-sm" onClick={() => openChange({ editId: ch.id })}>
                          View / Edit
                        </button>{' '}
                        <button className="hh-btn hh-btn-sm hh-btn-danger" onClick={() => del(ch.id)}>
                          Delete
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  )
}
