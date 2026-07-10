import PageHeader from '../../components/PageHeader'
import { useDlp } from './dlpStore'
import { dlpComplianceBadge, fmtDate } from '../../lib/dlp'

export default function DlpReviews() {
  const q = useDlp()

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

  const reviews = [...q.dlp.reviews].sort(
    (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime(),
  )

  return (
    <>
      <PageHeader eyebrow="DLP audit" title="Review History" sub={`${reviews.length} review(s) on record.`} />
      {reviews.length === 0 ? (
        <div className="hh-state">
          <span>No reviews yet. Use the Policies page to review and mark policies.</span>
        </div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="hh-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Policy</th>
                <th>Outcome</th>
                <th>Reviewer</th>
              </tr>
            </thead>
            <tbody>
              {reviews.map((r) => {
                const badge = dlpComplianceBadge(r.outcome)
                return (
                  <tr key={r.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(r.createdAt)}</td>
                    <td>{r.policyName || '—'}</td>
                    <td>
                      <span className={`hh-badge ${badge.cls}`}>{badge.label}</span>
                    </td>
                    <td style={{ fontSize: 12 }}>{r.createdBy || '—'}</td>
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
