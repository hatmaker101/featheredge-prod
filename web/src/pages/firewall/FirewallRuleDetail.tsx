import { Link, useNavigate, useParams } from 'react-router-dom'
import PageHeader from '../../components/PageHeader'
import {
  cabStatusBadge,
  complianceBadge,
  fmtDate,
  platformClass,
  platformShort,
  riskClass,
} from '../../lib/firewall'
import { useFirewall } from './firewallStore'

const cell = { color: 'var(--hh-text-light)', padding: '4px 8px 4px 0' } as const

export default function FirewallRuleDetail() {
  const { id = '' } = useParams()
  const { data, openReview, openRule, save, toast } = useFirewall()
  const navigate = useNavigate()
  const r = data.rules.find((x) => x.id === id)

  if (!r) return <div className="hh-state">Rule not found.</div>

  const reviews = data.reviews
    .filter((rv) => rv.ruleInternalId === r.id)
    .sort((a, b) => new Date(b.createdAt!).getTime() - new Date(a.createdAt!).getTime())
  const findings = data.findings.filter((f) => f.ruleId === r.ruleId)
  const changes = data.changes.filter((ch) => (ch.ruleIds || '').includes(r.ruleId))
  const badge = complianceBadge(r.compliance)

  const del = async () => {
    if (!confirm('Delete this rule? Reviews and findings linked to it will remain in history.')) return
    await save((d) => {
      d.rules = d.rules.filter((x) => x.id !== id)
    })
    toast('Rule deleted')
    navigate('/firewall/rules')
  }

  return (
    <>
      <Link className="hh-btn" to="/firewall/rules" style={{ marginBottom: 14, display: 'inline-flex' }}>
        ← Back to rules
      </Link>
      <PageHeader eyebrow="Firewall rule" title={r.ruleId + (r.name ? ' — ' + r.name : '')} />
      <div style={{ marginTop: -10, marginBottom: 18 }}>
        <span className={`platform-pill ${platformClass(r.platform)}`}>{platformShort(r.platform)}</span>{' '}
        <span className={`hh-badge ${badge.cls}`}>{badge.label}</span>
        {r.notes && <span style={{ marginLeft: 6 }}>{r.notes}</span>}
      </div>

      <div className="hh-grid hh-grid-2" style={{ marginBottom: 24 }}>
        <div className="hh-card">
          <div className="hh-card-header">
            <span className="hh-card-title">Rule Configuration</span>
          </div>
          <table style={{ width: '100%', fontSize: 14 }}>
            <tbody>
              <tr>
                <td style={{ ...cell, width: 130 }}>Direction</td>
                <td>{r.direction || 'Any'}</td>
              </tr>
              <tr>
                <td style={cell}>Protocol</td>
                <td>{r.protocol || 'Any'}</td>
              </tr>
              <tr>
                <td style={cell}>Source</td>
                <td className="mono" style={{ wordBreak: 'break-all' }}>
                  {r.source || 'Any'}
                </td>
              </tr>
              {r.sourcePort && (
                <tr>
                  <td style={cell}>Source Port</td>
                  <td className="mono">{r.sourcePort}</td>
                </tr>
              )}
              <tr>
                <td style={cell}>Destination</td>
                <td className="mono" style={{ wordBreak: 'break-all' }}>
                  {r.destination || 'Any'}
                </td>
              </tr>
              {r.destPort && (
                <tr>
                  <td style={cell}>Dest Port</td>
                  <td className="mono">{r.destPort}</td>
                </tr>
              )}
              <tr>
                <td style={cell}>Action</td>
                <td>
                  <span className={`hh-badge ${r.action === 'Allow' ? 'hh-badge-info' : 'hh-badge-danger'}`}>
                    {r.action}
                  </span>
                </td>
              </tr>
              {r.priority && (
                <tr>
                  <td style={cell}>Priority</td>
                  <td>{String(r.priority)}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="hh-card">
          <div className="hh-card-header">
            <span className="hh-card-title">Ownership & Justification</span>
          </div>
          <table style={{ width: '100%', fontSize: 14 }}>
            <tbody>
              <tr>
                <td style={{ ...cell, width: 130 }}>Owner</td>
                <td>{r.owner || '—'}</td>
              </tr>
              <tr>
                <td style={cell}>Created</td>
                <td>{fmtDate(r.createdAt)}</td>
              </tr>
              <tr>
                <td style={cell}>Last Modified</td>
                <td>{fmtDate(r.updatedAt || r.lastModified)}</td>
              </tr>
              <tr>
                <td style={{ ...cell, verticalAlign: 'top' }}>Justification</td>
                <td>{r.justification || '—'}</td>
              </tr>
              {r.extraNotes && (
                <tr>
                  <td style={{ ...cell, verticalAlign: 'top' }}>Notes</td>
                  <td>{r.extraNotes}</td>
                </tr>
              )}
            </tbody>
          </table>
          <div style={{ marginTop: 16, display: 'flex', gap: 8 }}>
            <button className="hh-btn hh-btn-primary" onClick={() => openReview(r.id)}>
              Start Review
            </button>
            <button className="hh-btn" onClick={() => openRule(r.id)}>
              Edit Rule
            </button>
            <button className="hh-btn hh-btn-danger" onClick={del}>
              Delete
            </button>
          </div>
        </div>
      </div>

      <div className="hh-card" style={{ marginBottom: 24 }}>
        <div className="hh-card-header">
          <span className="hh-card-title">📚 Review History ({reviews.length})</span>
        </div>
        {reviews.length === 0 ? (
          <div style={{ color: 'var(--hh-text-light)', fontSize: 14 }}>No reviews yet for this rule.</div>
        ) : (
          reviews.map((rv) => (
            <div key={rv.id} style={{ padding: '10px 0', borderBottom: '1px solid var(--hh-border-light)' }}>
              <div style={{ fontSize: 13 }}>
                <strong>{rv.outcome}</strong> · {rv.createdBy || '—'} · {fmtDate(rv.createdAt)}
                {rv.risk && <span className={`hh-badge ${riskClass(rv.risk)}`} style={{ marginLeft: 6 }}>{rv.risk}</span>}
              </div>
              <div style={{ fontSize: 13, color: 'var(--hh-text-light)', marginTop: 4 }}>{rv.conclusion}</div>
            </div>
          ))
        )}
      </div>

      <div className="hh-grid hh-grid-2">
        <div className="hh-card">
          <div className="hh-card-header">
            <span className="hh-card-title">🔍 Related Findings ({findings.length})</span>
          </div>
          {findings.length === 0 ? (
            <div style={{ color: 'var(--hh-text-light)', fontSize: 14 }}>No findings linked to this rule.</div>
          ) : (
            findings.map((f) => (
              <div key={f.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--hh-border-light)' }}>
                <strong>{f.findingId || ''}</strong>{' '}
                <span className={`hh-badge ${riskClass(f.risk)}`}>{f.risk}</span>
                <div style={{ fontSize: 13, color: 'var(--hh-text-light)', marginTop: 2 }}>{f.description}</div>
              </div>
            ))
          )}
        </div>
        <div className="hh-card">
          <div className="hh-card-header">
            <span className="hh-card-title">📝 Related Change Requests ({changes.length})</span>
          </div>
          {changes.length === 0 ? (
            <div style={{ color: 'var(--hh-text-light)', fontSize: 14 }}>No change requests linked to this rule.</div>
          ) : (
            changes.map((ch) => {
              const cb = cabStatusBadge(ch.cabStatus)
              return (
                <div key={ch.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--hh-border-light)' }}>
                  <strong>{ch.crNumber || ch.id}</strong> <span className={`hh-badge ${cb.cls}`}>{cb.label}</span>
                  <div style={{ fontSize: 13, color: 'var(--hh-text-light)', marginTop: 2 }}>
                    {ch.changeType} — {ch.description || ''}
                  </div>
                </div>
              )
            })
          )}
        </div>
      </div>
    </>
  )
}
