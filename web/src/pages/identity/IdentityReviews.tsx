import { Link } from 'react-router-dom'
import PageHeader from '../../components/PageHeader'
import { fmtDate } from '../../lib/identity'
import { EYEBROW, LoadGate } from './common'
import { useIdentity } from './identityStore'

export default function IdentityReviews() {
  const q = useIdentity()
  const gate = LoadGate()
  if (gate) return gate

  const sorted = [...q.data.reviews].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())

  return (
    <>
      <PageHeader eyebrow={EYEBROW} title="Review History" />
      <div className="hh-toolbar">
        <span className="hh-badge hh-badge-neutral">{sorted.length} total</span>
      </div>
      {sorted.length === 0 ? (
        <div className="hh-state">
          <span>No reviews recorded yet.</span>
        </div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="hh-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Reviewer</th>
                <th>Subject</th>
                <th>Outcome</th>
                <th>Members Reviewed</th>
                <th>Conclusion</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((rv) => (
                <tr key={rv.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(rv.createdAt)}</td>
                  <td>{rv.createdBy || '—'}</td>
                  <td>
                    {rv.subjectType === 'external' ? (
                      <Link to="/identity/id-external">🌐 {rv.groupName || '—'}</Link>
                    ) : rv.groupId ? (
                      <Link to={`/identity/group-detail/${rv.groupId}`}>{rv.groupName || '—'}</Link>
                    ) : (
                      rv.groupName || '—'
                    )}
                  </td>
                  <td>
                    <strong>{rv.outcome || '—'}</strong>
                  </td>
                  <td style={{ textAlign: 'right' }}>{rv.memberCount ?? '—'}</td>
                  <td>{(rv.conclusion || '').slice(0, 120)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
