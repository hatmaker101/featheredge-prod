import { Link } from 'react-router-dom'
import PageHeader from '../../components/PageHeader'
import Kpi from '../../components/Kpi'
import { fmtDate, riskBadgeClass } from '../../lib/identity'
import { EYEBROW, LoadGate } from './common'
import { useIdentity } from './identityStore'

function ProgressCard({
  title,
  reviewed,
  total,
  btn,
  to,
}: {
  title: string
  reviewed: number
  total: number
  btn: string
  to: string
}) {
  return (
    <div
      style={{
        background: 'var(--surface)',
        border: '1px solid var(--hh-border)',
        borderRadius: 14,
        boxShadow: 'var(--hh-shadow-sm)',
        padding: '18px 20px',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 10 }}>
        <span style={{ fontFamily: 'var(--hh-font-accent)', fontSize: 16, fontWeight: 700, color: 'var(--hh-dark)' }}>
          {title}
        </span>
        <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 12, fontWeight: 600, color: 'var(--hh-text-light)' }}>
          {reviewed}/{total} reviewed
        </span>
      </div>
      <div style={{ height: 8, borderRadius: 999, background: 'var(--hh-track)', marginBottom: 14 }}>
        <div
          style={{
            height: '100%',
            width: `${total ? Math.round((reviewed / total) * 100) : 0}%`,
            background: 'var(--hh-mint)',
            borderRadius: 999,
          }}
        />
      </div>
      <Link className="hh-btn hh-btn-sm hh-btn-primary" to={to}>
        {btn}
      </Link>
    </div>
  )
}

export default function IdentityDashboard() {
  const q = useIdentity()
  const gate = LoadGate()
  if (gate) return gate

  const { groups, roles, findings, reviews, syncHistory } = q.data
  const totalGroups = groups.length
  const needsReview = groups.filter((g) => g.compliance === 'Needs Review' || !g.compliance).length
  const compliant = groups.filter((g) => g.compliance === 'Compliant').length
  const openFindings = findings.filter((f) => f.status === 'Open' || f.status === 'In Progress').length
  const totalRoles = roles.length
  const rolesNeedReview = roles.filter((r) => r.compliance === 'Needs Review' || !r.compliance).length
  const gReviewed = totalGroups - needsReview
  const rReviewed = totalRoles - rolesNeedReview
  const lastSync = syncHistory.length
    ? [...syncHistory].sort((a, b) => new Date(b.runAt).getTime() - new Date(a.runAt).getTime())[0]
    : null

  const recentReviews = [...reviews].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).slice(0, 5)
  const openList = findings.filter((f) => f.status !== 'Resolved' && f.status !== 'Risk Accepted').slice(0, 5)

  return (
    <>
      <PageHeader
        eyebrow={EYEBROW}
        title="Dashboard"
        sub="Entra ID security-group membership and Azure RBAC role-assignment review — SOC 2 CC6.2 / CC6.3."
      />

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 14, marginBottom: 20 }}>
        <Kpi label="Total groups" value={totalGroups} accent="var(--hh-frost)" sub={`${totalRoles} Azure role assignments`} />
        <Kpi
          label="Groups need review"
          value={needsReview}
          accent="var(--hh-amber)"
          numColor="var(--hh-amber)"
          sub={`${totalGroups ? Math.round((needsReview / totalGroups) * 100) : 0}% of groups`}
        />
        <Kpi label="Compliant groups" value={compliant} accent="var(--hh-mint)" numColor="var(--hh-mint-ink)" sub="Reviewed & approved" />
        <Kpi label="Open findings" value={openFindings} accent="var(--hh-danger-strong)" numColor="var(--hh-danger-ink)" sub="Across identity" />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, marginBottom: 16 }}>
        <ProgressCard title="Security groups" reviewed={gReviewed} total={totalGroups} btn="👥 Review groups" to="/identity/id-groups" />
        <ProgressCard title="Azure roles" reviewed={rReviewed} total={totalRoles} btn="🔑 Review Azure roles" to="/identity/id-roles" />
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 20 }}>
        <Link className="hh-btn hh-btn-sm" to="/identity/id-external">🌐 External access</Link>
        <Link className="hh-btn hh-btn-sm" to="/identity/id-apps">🔑 App registrations</Link>
        <Link className="hh-btn hh-btn-sm" to="/identity/id-risk">⚠️ Identity risk</Link>
        <Link className="hh-btn hh-btn-sm" to="/identity/id-authposture">🛡️ Auth posture</Link>
      </div>

      <div className="hh-grid hh-grid-2">
        <div className="hh-card">
          <div className="hh-card-header">
            <span className="hh-card-title">Recent Reviews</span>
            <Link className="hh-btn hh-btn-sm" to="/identity/id-reviews">View all →</Link>
          </div>
          {recentReviews.length === 0 ? (
            <div className="hh-state" style={{ padding: 24 }}>
              <span>No reviews yet</span>
            </div>
          ) : (
            recentReviews.map((r) => (
              <div key={r.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--hh-border-light)' }}>
                <div style={{ fontSize: 13, fontWeight: 500 }}>{r.groupName || '—'}</div>
                <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>
                  {fmtDate(r.createdAt)} · {r.outcome || '—'} · {r.createdBy || '—'}
                </div>
              </div>
            ))
          )}
        </div>
        <div className="hh-card">
          <div className="hh-card-header">
            <span className="hh-card-title">Open Findings</span>
            <Link className="hh-btn hh-btn-sm" to="/identity/id-findings">View all →</Link>
          </div>
          {openList.length === 0 ? (
            <div className="hh-state" style={{ padding: 24 }}>
              <span>No open findings</span>
            </div>
          ) : (
            openList.map((f) => (
              <div
                key={f.id}
                style={{ padding: '8px 0', borderBottom: '1px solid var(--hh-border-light)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
              >
                <div>
                  <div style={{ fontSize: 13, fontWeight: 500 }}>
                    {f.findingId || '—'}: {(f.description || '').slice(0, 60)}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>
                    {f.groupName || '—'} · {fmtDate(f.createdAt)}
                  </div>
                </div>
                <span className={`hh-badge ${riskBadgeClass(f.risk)}`}>{f.risk || '—'}</span>
              </div>
            ))
          )}
        </div>
      </div>

      {lastSync && (
        <div style={{ marginTop: 16, fontSize: 12, color: 'var(--hh-text-light)' }}>
          Last sync: {fmtDate(lastSync.runAt)} · {lastSync.added || 0} added, {lastSync.updated || 0} updated · by{' '}
          {lastSync.triggeredBy || '—'}
        </div>
      )}
    </>
  )
}
