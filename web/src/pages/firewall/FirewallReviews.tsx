import { Link } from 'react-router-dom'
import PageHeader from '../../components/PageHeader'
import VantaPushCard from '../../components/ui/VantaPushCard'
import { fmtDate, outcomeBadgeClass, platformClass, platformShort, riskClass } from '../../lib/firewall'
import { useFirewall } from './firewallStore'

export default function FirewallReviews() {
  const { data } = useFirewall()
  const sorted = [...data.reviews].sort(
    (a, b) => new Date(b.createdAt!).getTime() - new Date(a.createdAt!).getTime(),
  )

  return (
    <>
      <PageHeader
        eyebrow="Firewall audit"
        title="Review History"
        sub="Complete history of firewall rule reviews — every conclusion, justification, and decision."
      />
      <VantaPushCard
        type="firewall"
        description="Uploads a timestamped CSV of every firewall rule with its compliance state and last review as audit evidence."
        document="Annual Firewall Review"
      />
      {sorted.length === 0 ? (
        <div className="hh-card">
          <div className="hh-state">
            <div style={{ fontSize: 40, marginBottom: 8 }}>📚</div>
            <p>No reviews recorded yet. Go to Firewall Rules → click “Review” on any rule to start.</p>
          </div>
        </div>
      ) : (
        <div className="hh-card" style={{ padding: 0 }}>
          <div style={{ overflowX: 'auto' }}>
            <table className="hh-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Reviewer</th>
                  <th>Rule</th>
                  <th>Platform</th>
                  <th>Outcome</th>
                  <th>Risk</th>
                  <th>Conclusion</th>
                  <th>Links</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((rv) => {
                  const rule = data.rules.find((r) => r.id === rv.ruleInternalId)
                  return (
                    <tr key={rv.id}>
                      <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(rv.createdAt)}</td>
                      <td>{rv.createdBy || '—'}</td>
                      <td className="mono">
                        {rule ? (
                          <Link to={`/firewall/rule-detail/${rule.id}`}>{rv.ruleId}</Link>
                        ) : (
                          rv.ruleId
                        )}
                      </td>
                      <td>
                        <span className={`platform-pill ${platformClass(rv.platform)}`}>
                          {platformShort(rv.platform)}
                        </span>
                      </td>
                      <td>
                        <span className={`hh-badge ${outcomeBadgeClass(rv.outcome)}`}>{rv.outcome}</span>
                      </td>
                      <td>
                        <span className={`hh-badge ${riskClass(rv.risk)}`}>{rv.risk || '—'}</span>
                      </td>
                      <td>
                        <span className="truncate" title={rv.conclusion || ''}>
                          {(rv.conclusion || '').slice(0, 100)}
                          {(rv.conclusion || '').length > 100 ? '…' : ''}
                        </span>
                      </td>
                      <td style={{ whiteSpace: 'nowrap', fontSize: 12 }}>
                        {rv.linkedFindingId && <>🔍 {rv.linkedFindingId}<br /></>}
                        {rv.linkedChangeId && <>📝 {rv.linkedChangeId}</>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  )
}
