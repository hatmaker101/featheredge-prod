import { useState } from 'react'
import PageHeader from '../../components/PageHeader'
import { callAction } from '../../lib/api'
import { useDlp } from './dlpStore'
import {
  dlpSeverityBadge,
  findingSlaStatus,
  fmtDate,
  groupFindingsByArea,
  type DlpFinding,
} from '../../lib/dlp'

interface TicketResult {
  id: string | number
  url?: string
  status?: string
  createdAt?: string
  error?: string
}

function SlaBadge({ f }: { f: DlpFinding }) {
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

function statusBadgeCls(s?: string): string {
  return s === 'Open' ? 'hh-badge-danger' : s === 'Resolved' ? 'hh-badge-success' : 'hh-badge-warning'
}

export default function DlpFindings() {
  const q = useDlp()
  const [view, setView] = useState<'area' | 'flat'>('area')

  if (q.dlpState.isError)
    return (
      <div className="hh-state">
        <p>Couldn’t load DLP data (temporary). Your data is safe — refresh to retry.</p>
      </div>
    )
  if (q.dlpState.isPending)
    return (
      <div className="hh-state">
        <div className="hh-spinner" />
        <span>Loading DLP data…</span>
      </div>
    )

  const findings = q.dlp.findings

  const del = async (id: string) => {
    if (!confirm('Delete this finding?')) return
    await q.saveDlp((d) => {
      d.findings = d.findings.filter((f) => f.id !== id)
    })
    q.toast('Finding deleted')
  }

  const createTicket = async (f: DlpFinding) => {
    if (f.ticketId) {
      if (f.ticketUrl) window.open(f.ticketUrl, '_blank')
      return
    }
    if (!confirm('Create a Freshservice ticket for ' + (f.findingId || 'this finding') + '?')) return
    q.toast('Creating Freshservice ticket…')
    try {
      const payload = await callAction<TicketResult>('freshservice-ticket', {
        body: {
          findingId: f.findingId,
          subject: `[DLP] ${f.findingId || ''} ${(f.description || '').slice(0, 80)}`.trim(),
          description: f.description,
          recommendation: f.recommendation,
          risk: f.risk,
          product: 'DLP',
          entity: f.policyName || '',
          requesterEmail: q.userEmail,
        },
      })
      if (payload.error) throw new Error(payload.error)
      await q.saveDlp((d) => {
        const rec = d.findings.find((x) => x.id === f.id)
        if (rec) {
          rec.ticketId = payload.id
          rec.ticketUrl = payload.url
          rec.ticketStatus = payload.status
        }
      })
      q.toast('Freshservice ticket #' + payload.id + ' created')
    } catch (e) {
      q.toast('Ticket creation failed — ' + (e as Error).message)
    }
  }

  const createAreaTicket = async (group: DlpFinding[], label: string) => {
    const target = group.filter((f) => !f.ticketId)
    if (!target.length) {
      q.toast('All findings in this area already have a ticket')
      return
    }
    if (!confirm(`Create ONE Freshservice ticket for ${target.length} finding(s) in "${label}"?`)) return
    const order = ['Critical', 'High', 'Medium', 'Low']
    const risk = order.find((r) => target.some((f) => (f.risk || '') === r)) || 'Medium'
    const description = target
      .map((f) => `• [${f.findingId || '—'}] (${f.risk || '—'}) ${(f.description || '').trim()}`)
      .join('\n')
    const recommendation = [...new Set(target.map((f) => (f.recommendation || '').trim()).filter(Boolean))].join(' ')
    q.toast('Creating area ticket…')
    try {
      const payload = await callAction<TicketResult>('freshservice-ticket', {
        body: {
          findingId: 'AREA',
          subject: `[DLP] ${label} — ${target.length} findings`,
          description,
          recommendation,
          risk,
          product: 'DLP',
          entity: label,
          requesterEmail: q.userEmail,
        },
      })
      if (payload.error) throw new Error(payload.error)
      const ids = new Set(target.map((f) => f.id))
      await q.saveDlp((d) => {
        for (const f of d.findings) {
          if (ids.has(f.id)) {
            f.ticketId = payload.id
            f.ticketUrl = payload.url
            f.ticketStatus = payload.status
          }
        }
      })
      q.toast(`Area ticket #${payload.id} created — ${target.length} findings linked`)
    } catch (e) {
      q.toast('Area ticket failed — ' + (e as Error).message)
    }
  }

  const toolbar = (
    <>
      <PageHeader eyebrow="DLP audit" title="DLP Findings" />
      <div style={{ marginBottom: 16, display: 'flex', gap: 6, alignItems: 'center' }}>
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
    </>
  )

  if (view === 'area') {
    const groups = groupFindingsByArea(findings)
    return (
      <>
        {toolbar}
        <div className="section-sub">
          Findings grouped by DLP policy — one ticket per policy. Switch to “All” to edit/delete.
        </div>
        {groups.length === 0 ? (
          <div className="hh-state">
            <span>No findings yet.</span>
          </div>
        ) : (
          groups.map((g) => {
            const riskCls =
              g.topRisk === 'Critical' || g.topRisk === 'High'
                ? 'hh-badge-danger'
                : g.topRisk === 'Medium'
                  ? 'hh-badge-warning'
                  : 'hh-badge-info'
            const untick = g.findings.filter((f) => !f.ticketId).length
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
                  {g.ticketId ? (
                    <a
                      className="hh-badge hh-badge-info"
                      href={g.ticketUrl || '#'}
                      target="_blank"
                      rel="noopener"
                      style={{ textDecoration: 'none' }}
                    >
                      🎫 #{String(g.ticketId)}
                    </a>
                  ) : (
                    <button className="hh-btn hh-btn-sm hh-btn-primary" onClick={() => createAreaTicket(g.findings, g.label)}>
                      🎫 Create area ticket ({untick})
                    </button>
                  )}
                </div>
                <table className="hh-table">
                  <tbody>
                    {[...g.findings]
                      .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
                      .map((f) => {
                        const sb = dlpSeverityBadge(f.risk)
                        return (
                          <tr key={f.id}>
                            <td className="mono" style={{ whiteSpace: 'nowrap' }}>
                              {f.findingId || '—'}
                            </td>
                            <td>
                              <span className={`hh-badge ${sb.cls}`}>{sb.label}</span>
                            </td>
                            <td>
                              <span className={`hh-badge hh-badge-neutral`}>{f.status || '—'}</span>
                              <SlaBadge f={f} />
                            </td>
                            <td style={{ fontSize: 12 }}>{(f.description || '').slice(0, 90)}</td>
                            <td style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>
                              {f.ticketId ? '🎫 #' + String(f.ticketId) : ''}
                            </td>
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

  const flat = [...findings].sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
  return (
    <>
      {toolbar}
      {flat.length === 0 ? (
        <div className="hh-state">
          <span>No findings yet.</span>
        </div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="hh-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Policy</th>
                <th>Risk</th>
                <th>Status</th>
                <th>Description</th>
                <th>Created</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {flat.map((f) => {
                const sb = dlpSeverityBadge(f.risk)
                return (
                  <tr key={f.id}>
                    <td className="mono" style={{ whiteSpace: 'nowrap' }}>
                      {f.findingId || f.id}
                    </td>
                    <td style={{ fontSize: 12 }}>{f.policyName || '—'}</td>
                    <td>
                      <span className={`hh-badge ${sb.cls}`}>{sb.label}</span>
                    </td>
                    <td>
                      <span className={`hh-badge ${statusBadgeCls(f.status)}`}>{f.status || '—'}</span>
                      <SlaBadge f={f} />
                    </td>
                    <td style={{ fontSize: 12 }}>
                      {(f.description || '').slice(0, 80)}
                      {(f.description || '').length > 80 ? '…' : ''}
                    </td>
                    <td style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{fmtDate(f.createdAt)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {f.ticketId ? (
                        <a
                          className="hh-badge hh-badge-info"
                          href={f.ticketUrl || '#'}
                          target="_blank"
                          rel="noopener"
                          title="Open Freshservice ticket"
                          style={{ textDecoration: 'none' }}
                        >
                          🎫 #{String(f.ticketId)}
                        </a>
                      ) : (
                        <button
                          className="hh-btn hh-btn-sm hh-btn-primary"
                          onClick={() => createTicket(f)}
                          title="Create Freshservice ticket"
                        >
                          🎫 Ticket
                        </button>
                      )}{' '}
                      <button className="hh-btn hh-btn-sm" onClick={() => q.openFinding(f.id)}>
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
    </>
  )
}
