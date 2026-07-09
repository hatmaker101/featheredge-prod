import { useState } from 'react'
import { Link } from 'react-router-dom'
import PageHeader from '../../components/PageHeader'
import {
  findChangeForFinding,
  findingSlaStatus,
  findingStatusBadge,
  groupFindingsByArea,
  platformClass,
  platformShort,
  riskClass,
  type Change,
  type Finding,
} from '../../lib/firewall'
import { useFirewall } from './firewallStore'

function SlaBadge({ f }: { f: Finding }) {
  const s = findingSlaStatus(f)
  if (s.state === 'overdue')
    return (
      <span className="hh-badge hh-badge-danger" title="Past remediation SLA" style={{ marginLeft: 4 }}>
        SLA {s.overdueDays}d over
      </span>
    )
  if (s.state === 'due-soon')
    return (
      <span className="hh-badge hh-badge-warning" title={`Due in ${s.days}d`} style={{ marginLeft: 4 }}>
        SLA {s.days}d
      </span>
    )
  return null
}

function ChangeStatusCell({ change }: { change: Change | null }) {
  if (!change) return <span style={{ color: 'var(--hh-text-light)', fontSize: 12 }}>— no CR yet</span>
  return (
    <Link to="/firewall/changes" style={{ textDecoration: 'none' }}>
      <span style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>
        {change.fsTicket ? `#${change.fsTicket}` : change.crNumber || ''} · {change.cabStatus}
      </span>
    </Link>
  )
}

export default function FirewallFindings() {
  const { data, openFinding, openChange, save, toast } = useFirewall()
  const [view, setView] = useState<'area' | 'flat'>('area')
  const findings = data.findings

  const del = async (id: string) => {
    if (!confirm('Delete this finding?')) return
    await save((d) => {
      d.findings = d.findings.filter((f) => f.id !== id)
    })
    toast('Finding deleted')
  }

  const crFromFinding = (f: Finding) => {
    openChange({
      sourceFindingIds: [f.id],
      title: `Create Change Request — from Finding ${f.findingId || ''}`,
      prefill: {
        platform: f.platform || 'Azure NSG',
        ruleIds: f.ruleId || '',
        changeType: f.recommendation && /delete/i.test(f.recommendation) ? 'Deletion' : 'Modification',
        risk: f.risk || 'Low',
        description:
          `From Finding ${f.findingId || ''}: ${f.description || ''}` +
          (f.recommendation ? `\n\nRecommended action: ${f.recommendation}` : ''),
      },
    })
  }

  const areaCr = (findingsInArea: Finding[], label: string) => {
    const order = ['Critical', 'High', 'Medium', 'Low']
    openChange({
      sourceFindingIds: findingsInArea.map((f) => f.id),
      title: `Create Change Request — ${label} (${findingsInArea.length} findings)`,
      prefill: {
        platform: findingsInArea[0]?.platform || 'Azure NSG',
        ruleIds: [...new Set(findingsInArea.map((f) => f.ruleId).filter(Boolean))].join(', '),
        changeType: 'Modification',
        risk: order.find((r) => findingsInArea.some((f) => f.risk === r)) || 'Low',
        description:
          `Area: ${label} — ${findingsInArea.length} finding(s)\n\n` +
          findingsInArea
            .map((f) => `• [${f.findingId || ''}] ${(f.description || '').trim()}${f.recommendation ? `\n  → ${f.recommendation.trim()}` : ''}`)
            .join('\n'),
      },
    })
  }

  const toolbar = (
    <>
      <PageHeader
        eyebrow="Firewall audit"
        title="Audit Findings"
        sub="Issues identified during firewall reviews and audits."
      />
      <div className="hh-toolbar">
        <div className="hh-toolbar-group">
          <button className={`hh-btn hh-btn-sm ${view === 'area' ? 'hh-btn-primary' : ''}`} onClick={() => setView('area')}>
            By rule
          </button>
          <button className={`hh-btn hh-btn-sm ${view === 'flat' ? 'hh-btn-primary' : ''}`} onClick={() => setView('flat')}>
            All
          </button>
        </div>
        <div className="hh-toolbar-group">
          <button className="hh-btn hh-btn-primary" onClick={() => openFinding()}>
            + Add Finding
          </button>
        </div>
      </div>
    </>
  )

  if (view === 'area') {
    const groups = groupFindingsByArea(findings)
    return (
      <>
        {toolbar}
        <div className="section-sub">
          Findings grouped by rule — create one Change Request per rule. Switch to “All” to edit/delete.
        </div>
        {groups.length === 0 ? (
          <div className="hh-card">
            <div className="hh-state">
              <span>No findings yet.</span>
            </div>
          </div>
        ) : (
          groups.map((g) => {
            const riskCls =
              g.topRisk === 'Critical' || g.topRisk === 'High'
                ? 'hh-badge-danger'
                : g.topRisk === 'Medium'
                  ? 'hh-badge-warning'
                  : 'hh-badge-info'
            const linked = g.findings.map((f) => findChangeForFinding(f, data.changes)).find(Boolean)
            return (
              <div key={g.key} className="hh-card" style={{ marginBottom: 12 }}>
                <div className="hh-card-header">
                  <span className="hh-card-title">
                    {g.label} <span className={`hh-badge ${riskCls}`}>{g.topRisk}</span>{' '}
                    <span className="hh-badge hh-badge-neutral">
                      {g.findings.length} finding{g.findings.length !== 1 ? 's' : ''}
                      {g.openCount ? ` · ${g.openCount} open` : ''}
                    </span>
                  </span>
                  {linked ? (
                    <Link className="hh-badge hh-badge-info" to="/firewall/changes" style={{ textDecoration: 'none' }}>
                      📝 {linked.crNumber || linked.id}
                    </Link>
                  ) : (
                    <button className="hh-btn hh-btn-sm hh-btn-primary" onClick={() => areaCr(g.findings, g.label)}>
                      📝 Create CR for area
                    </button>
                  )}
                </div>
                <table className="hh-table">
                  <tbody>
                    {[...g.findings]
                      .sort((a, b) => new Date(b.createdAt!).getTime() - new Date(a.createdAt!).getTime())
                      .map((f) => {
                        const sb = findingStatusBadge(f.status)
                        return (
                          <tr key={f.id}>
                            <td className="mono" style={{ whiteSpace: 'nowrap' }}>
                              {f.findingId || '—'}
                            </td>
                            <td>
                              <span className={`hh-badge ${riskClass(f.risk)}`}>{f.risk || '—'}</span>
                            </td>
                            <td>
                              <span className={`hh-badge ${sb.cls}`}>{sb.label}</span>
                              <SlaBadge f={f} />
                            </td>
                            <td style={{ fontSize: 12 }}>{(f.description || '').slice(0, 90)}</td>
                          </tr>
                        )
                      })}
                  </tbody>
                </table>
              </div>
            )
          })
        )}
      </>
    )
  }

  return (
    <>
      {toolbar}
      <div className="hh-card" style={{ padding: 0 }}>
        {findings.length === 0 ? (
          <div className="hh-state">
            <div style={{ fontSize: 40, marginBottom: 8 }}>📋</div>
            <p>No findings yet.</p>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="hh-table">
              <thead>
                <tr>
                  <th>Finding ID</th>
                  <th>Platform</th>
                  <th>Rule ID</th>
                  <th>Description</th>
                  <th>Risk</th>
                  <th>Status</th>
                  <th>CR Status</th>
                  <th>Assigned</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {findings.map((f) => {
                  const linkedChange = findChangeForFinding(f, data.changes)
                  const sb = findingStatusBadge(f.status)
                  return (
                    <tr key={f.id}>
                      <td className="mono">{f.findingId || ''}</td>
                      <td>
                        <span className={`platform-pill ${platformClass(f.platform)}`}>{platformShort(f.platform)}</span>
                      </td>
                      <td className="mono">{f.ruleId || '—'}</td>
                      <td>
                        <span className="truncate" title={f.description || ''}>
                          {(f.description || '').slice(0, 80)}
                          {(f.description || '').length > 80 ? '…' : ''}
                        </span>
                      </td>
                      <td>
                        <span className={`hh-badge ${riskClass(f.risk)}`}>{f.risk || '—'}</span>
                      </td>
                      <td>
                        <span className={`hh-badge ${sb.cls}`}>{sb.label}</span>
                        <SlaBadge f={f} />
                      </td>
                      <td>
                        <ChangeStatusCell change={linkedChange} />
                      </td>
                      <td>{f.assigned || '—'}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {!linkedChange && (
                          <button className="hh-btn hh-btn-sm hh-btn-primary" onClick={() => crFromFinding(f)} title="Create change request">
                            + CR
                          </button>
                        )}{' '}
                        <button className="hh-btn hh-btn-sm" onClick={() => openFinding(f.id)}>
                          Edit
                        </button>{' '}
                        <button className="hh-btn hh-btn-sm hh-btn-danger" onClick={() => del(f.id)}>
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
