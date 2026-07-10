import { useState } from 'react'
import PageHeader from '../../components/PageHeader'
import { findingSlaStatus, fmtDate, riskBadgeClass, type Finding } from '../../lib/identity'
import { EYEBROW, LoadGate } from './common'
import { useIdentity } from './identityStore'

function SlaBadge({ f }: { f: Finding }) {
  const s = findingSlaStatus(f)
  if (s.state === 'overdue')
    return <span className="hh-badge hh-badge-danger" title="Past remediation SLA"> SLA {s.overdueDays}d over</span>
  if (s.state === 'due-soon')
    return <span className="hh-badge hh-badge-warning" title={`Due in ${s.days}d`}> SLA {s.days}d</span>
  return null
}

/** Group findings by their subject area (role / group / app / guest). */
function groupByArea(findings: Finding[]) {
  const m = new Map<string, { label: string; findings: Finding[] }>()
  for (const f of findings) {
    let key: string
    let label: string
    if (f.assignmentId) {
      key = 'role:' + f.assignmentId
      label = f.groupName || 'Role assignment'
    } else if (f.appId) {
      key = 'app:' + f.appId
      label = f.groupName || 'App registration'
    } else if (f.accountId) {
      key = 'guest:' + f.accountId
      label = f.groupName || 'Guest account'
    } else if (f.groupId) {
      key = 'group:' + f.groupId
      label = f.groupName || 'Security group'
    } else {
      key = 'ungrouped'
      label = 'Ungrouped'
    }
    if (!m.has(key)) m.set(key, { label, findings: [] })
    m.get(key)!.findings.push(f)
  }
  return [...m.values()].sort((a, b) => b.findings.length - a.findings.length)
}

export default function IdentityFindings() {
  const q = useIdentity()
  const [view, setView] = useState<'area' | 'flat'>('area')

  const gate = LoadGate()
  if (gate) return gate

  const sorted = [...q.data.findings].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())

  const del = async (id: string) => {
    if (!confirm('Delete this finding?')) return
    await q.save((d) => {
      d.findings = d.findings.filter((f) => f.id !== id)
    })
    q.toast('Finding deleted')
  }

  const areas = groupByArea(sorted)

  return (
    <>
      <PageHeader eyebrow={EYEBROW} title="Findings" />
      <div className="hh-toolbar">
        <div className="hh-toolbar-group" style={{ marginLeft: 'auto' }}>
          <button className={`hh-btn hh-btn-sm ${view === 'area' ? 'hh-btn-primary' : ''}`} onClick={() => setView('area')}>
            By area
          </button>
          <button className={`hh-btn hh-btn-sm ${view === 'flat' ? 'hh-btn-primary' : ''}`} onClick={() => setView('flat')}>
            All
          </button>
          <button className="hh-btn hh-btn-primary" onClick={() => q.openFinding()}>
            + New Finding
          </button>
        </div>
      </div>

      {view === 'area' ? (
        <>
          <div className="section-sub">
            Findings grouped by area (role, group, app, guest). Switch to “All” to edit/delete individual findings.
          </div>
          {areas.length === 0 ? (
            <div className="hh-state">
              <span>No findings yet.</span>
            </div>
          ) : (
            areas.map((area) => {
              const open = area.findings.filter((f) => f.status === 'Open' || f.status === 'In Progress').length
              return (
                <div className="hh-card" key={area.label} style={{ marginBottom: 12 }}>
                  <div className="hh-card-header">
                    <span className="hh-card-title">{area.label}</span>
                    <span className="hh-badge hh-badge-neutral">
                      {area.findings.length} finding{area.findings.length !== 1 ? 's' : ''} · {open} open
                    </span>
                  </div>
                  <div style={{ overflowX: 'auto' }}>
                    <table className="hh-table">
                      <thead>
                        <tr>
                          <th>Finding ID</th>
                          <th>Risk</th>
                          <th>Status</th>
                          <th>Description</th>
                          <th>Opened</th>
                        </tr>
                      </thead>
                      <tbody>
                        {area.findings.map((f) => (
                          <tr key={f.id}>
                            <td className="mono">{f.findingId || '—'}</td>
                            <td>
                              <span className={`hh-badge ${riskBadgeClass(f.risk)}`}>{f.risk || '—'}</span>
                            </td>
                            <td>
                              <span className="hh-badge hh-badge-neutral">{f.status || '—'}</span>
                              <SlaBadge f={f} />
                            </td>
                            <td>{(f.description || '').slice(0, 100)}</td>
                            <td style={{ fontSize: 12 }}>{fmtDate(f.createdAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )
            })
          )}
        </>
      ) : sorted.length === 0 ? (
        <div className="hh-state">
          <span>No findings yet.</span>
        </div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="hh-table">
            <thead>
              <tr>
                <th>Finding ID</th>
                <th>Group</th>
                <th>Risk</th>
                <th>Status</th>
                <th>Description</th>
                <th>Opened</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((f) => (
                <tr key={f.id}>
                  <td className="mono">{f.findingId || '—'}</td>
                  <td>{f.groupName || '—'}</td>
                  <td>
                    <span className={`hh-badge ${riskBadgeClass(f.risk)}`}>{f.risk || '—'}</span>
                  </td>
                  <td>
                    <span className="hh-badge hh-badge-neutral">{f.status || '—'}</span>
                    <SlaBadge f={f} />
                  </td>
                  <td>{(f.description || '').slice(0, 100)}</td>
                  <td style={{ fontSize: 12 }}>{fmtDate(f.createdAt)}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="hh-btn hh-btn-sm" onClick={() => q.openFinding({ editId: f.id })}>
                      Edit
                    </button>{' '}
                    <button className="hh-btn hh-btn-sm hh-btn-danger" onClick={() => del(f.id)}>
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
