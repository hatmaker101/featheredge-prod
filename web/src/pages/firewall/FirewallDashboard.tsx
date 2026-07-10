import { Link } from 'react-router-dom'
import PageHeader from '../../components/PageHeader'
import Kpi from '../../components/Kpi'
import { platformShort, platformClass } from '../../lib/firewall'
import type { Change } from '../../lib/firewall'
import { useFirewall } from './firewallStore'

const boardCard = (inner: React.ReactNode) => (
  <div
    style={{
      background: 'var(--surface)',
      border: '1px solid var(--hh-border)',
      borderRadius: 14,
      boxShadow: 'var(--hh-shadow-sm)',
      padding: '18px 20px',
    }}
  >
    {inner}
  </div>
)

const PanelTitle = ({ children }: { children: React.ReactNode }) => (
  <div
    style={{
      fontFamily: 'var(--hh-font-accent)',
      fontSize: 16,
      fontWeight: 700,
      color: 'var(--hh-dark)',
      marginBottom: 14,
    }}
  >
    {children}
  </div>
)

const MiniStat = ({ label, value, color }: { label: string; value: number; color: string }) => (
  <div>
    <div
      style={{
        fontFamily: 'var(--hh-font-heading)',
        fontSize: 10,
        fontWeight: 600,
        letterSpacing: 1,
        textTransform: 'uppercase',
        color: 'var(--hh-mid)',
      }}
    >
      {label}
    </div>
    <div
      style={{
        fontFamily: 'var(--hh-font-accent)',
        fontSize: 24,
        fontWeight: 700,
        color,
        lineHeight: 1.1,
        marginTop: 3,
      }}
    >
      {value}
    </div>
  </div>
)

export default function FirewallDashboard() {
  const q = useFirewall()

  if (q.isError)
    return (
      <div className="hh-state">
        <p>Couldn’t load firewall data (temporary). Your data is safe — refresh to retry.</p>
      </div>
    )
  if (q.isPending || !q.data)
    return (
      <div className="hh-state">
        <div className="hh-spinner" />
        <span>Loading firewall data…</span>
      </div>
    )

  const { rules, findings, changes, reviews } = q.data
  const total = rules.length
  const needsReview = rules.filter((r) => r.compliance === 'Needs Review').length
  const compliant = rules.filter((r) => r.compliance === 'Compliant').length
  const openFindings = findings.filter((f) => f.status === 'Open' || f.status === 'In Progress').length
  const critFindings = findings.filter(
    (f) => (f.risk === 'Critical' || f.risk === 'High') && f.status !== 'Resolved' && f.status !== 'Risk Accepted',
  ).length

  const byPlatform = rules.reduce<Record<string, number>>((acc, r) => {
    acc[r.platform] = (acc[r.platform] || 0) + 1
    return acc
  }, {})
  const plats: [string, string, number][] = [
    ['SentinelOne', 'var(--hh-violet)', byPlatform['SentinelOne'] || 0],
    ['Azure NSG', 'var(--hh-frost)', byPlatform['Azure NSG'] || 0],
    ['Zscaler', 'var(--hh-amber)', byPlatform['Zscaler'] || 0],
  ]
  const maxP = Math.max(1, ...plats.map((p) => p[2]))
  const cabCount = (s: string) => changes.filter((c: Change) => c.cabStatus === s).length
  const now = new Date()
  const thisMonthReviews = reviews.filter((r) => {
    if (!r.createdAt) return false
    const d = new Date(r.createdAt)
    return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear()
  }).length

  const reviewQueue = rules.filter((r) => r.compliance === 'Needs Review').slice(0, 20)

  return (
    <>
      <PageHeader
        eyebrow="Firewall audit"
        title="Dashboard"
        sub="Firewall rule posture across SentinelOne, Azure NSG, and Zscaler."
      />

      <div
        style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 14, marginBottom: 20 }}
      >
        <Kpi
          label="Total rules"
          value={total}
          accent="var(--hh-frost)"
          sub={`${byPlatform['SentinelOne'] || 0} S1 · ${byPlatform['Azure NSG'] || 0} NSG · ${byPlatform['Zscaler'] || 0} Zscaler`}
        />
        <Kpi
          label="Needs review"
          value={needsReview}
          accent="var(--hh-amber)"
          numColor="var(--hh-amber)"
          sub={`${total > 0 ? Math.round((needsReview / total) * 100) : 0}% of all rules`}
        />
        <Kpi
          label="Compliant"
          value={compliant}
          accent="var(--hh-mint)"
          numColor="var(--hh-mint-ink)"
          sub="Reviewed & approved"
        />
        <Kpi
          label="Open findings"
          value={openFindings}
          accent="var(--hh-danger-strong)"
          numColor="var(--hh-danger-ink)"
          sub={`${critFindings} critical/high`}
        />
      </div>

      <div
        style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr 1fr', gap: 14, marginBottom: 20 }}
      >
        {boardCard(
          <>
            <PanelTitle>Rules by platform</PanelTitle>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
              {plats.map(([name, color, n]) => (
                <div key={name}>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontFamily: 'var(--hh-font-heading)',
                      fontSize: 12,
                      fontWeight: 600,
                      marginBottom: 4,
                    }}
                  >
                    <span style={{ color: 'var(--hh-text)' }}>{platformShort(name)}</span>
                    <span style={{ color: 'var(--hh-text-light)' }}>{n}</span>
                  </div>
                  <div style={{ height: 7, borderRadius: 999, background: 'var(--hh-track)' }}>
                    <div
                      style={{
                        height: '100%',
                        width: `${Math.round((n / maxP) * 100)}%`,
                        background: color,
                        borderRadius: 999,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </>,
        )}
        {boardCard(
          <>
            <PanelTitle>Change requests</PanelTitle>
            <div style={{ display: 'flex', gap: 22 }}>
              <MiniStat label="Pending" value={cabCount('Pending')} color="var(--hh-amber)" />
              <MiniStat label="Approved" value={cabCount('Approved')} color="var(--hh-frost-ink)" />
              <MiniStat label="Completed" value={cabCount('Completed')} color="var(--hh-mint-ink)" />
            </div>
            <div style={{ marginTop: 16 }}>
              <Link className="hh-btn hh-btn-sm" to="/firewall/changes">
                View all →
              </Link>
            </div>
          </>,
        )}
        {boardCard(
          <>
            <PanelTitle>Review activity</PanelTitle>
            <div style={{ display: 'flex', gap: 22 }}>
              <MiniStat label="Total" value={reviews.length} color="var(--hh-violet-ink)" />
              <MiniStat label="This month" value={thisMonthReviews} color="var(--hh-frost-ink)" />
            </div>
            <div style={{ marginTop: 16 }}>
              <Link className="hh-btn hh-btn-sm" to="/firewall/reviews">
                View history →
              </Link>
            </div>
          </>,
        )}
      </div>

      <div className="hh-card">
        <div className="hh-card-header">
          <span className="hh-card-title">🛡️ Rules Awaiting Review ({needsReview})</span>
          <Link className="hh-btn hh-btn-sm" to="/firewall/rules">
            View all rules
          </Link>
        </div>
        {reviewQueue.length === 0 ? (
          <div className="hh-state" style={{ padding: '40px 20px' }}>
            <div style={{ fontSize: 40, marginBottom: 8 }}>✅</div>
            <p>All rules have been reviewed. Great work.</p>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="hh-table">
              <thead>
                <tr>
                  <th>Platform</th>
                  <th>Rule ID</th>
                  <th>Name / Notes</th>
                  <th>Direction</th>
                  <th>Source → Destination</th>
                  <th>Action</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {reviewQueue.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <span className={`platform-pill ${platformClass(r.platform)}`}>
                        {platformShort(r.platform)}
                      </span>
                    </td>
                    <td className="mono">{r.ruleId}</td>
                    <td>
                      <strong>{r.name || ''}</strong>
                      {r.notes && (
                        <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>{r.notes}</div>
                      )}
                    </td>
                    <td>{r.direction || 'Any'}</td>
                    <td>
                      <span
                        className="truncate mono"
                        title={`${r.source || ''} → ${r.destination || ''}`}
                      >
                        {r.source || 'Any'} → {r.destination || 'Any'}
                      </span>
                      {r.destPort && r.destPort !== 'Any' && (
                        <div className="mono" style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>
                          port: {r.destPort}
                        </div>
                      )}
                    </td>
                    <td>
                      <span
                        className={`hh-badge ${r.action === 'Allow' ? 'hh-badge-info' : 'hh-badge-danger'}`}
                      >
                        {r.action}
                      </span>
                    </td>
                    <td>
                      <button className="hh-btn hh-btn-sm hh-btn-primary" onClick={() => q.openReview(r.id)}>
                        Review
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  )
}
