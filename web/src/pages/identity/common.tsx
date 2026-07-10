import { useIdentity } from './identityStore'

export const EYEBROW = 'Identity audit'

/** Shared 3-state gate: isError BEFORE isPending. Returns null when data is ready. */
export function LoadGate() {
  const { isError, isPending, data } = useIdentity()
  if (isError)
    return (
      <div className="hh-state">
        <p>Couldn’t load identity data (temporary). Your data is safe — refresh to retry.</p>
      </div>
    )
  if (isPending || !data)
    return (
      <div className="hh-state">
        <div className="hh-spinner" />
        <span>Loading identity data…</span>
      </div>
    )
  return null
}

export function SortHeader({
  col,
  label,
  sortCol,
  sortDir,
  onSort,
  align,
}: {
  col: string
  label: string
  sortCol: string
  sortDir: 1 | -1
  onSort: (col: string) => void
  align?: 'right'
}) {
  const icon =
    sortCol !== col ? (
      <span style={{ opacity: 0.3, marginLeft: 4 }}>↕</span>
    ) : (
      <span style={{ marginLeft: 4 }}>{sortDir === 1 ? '↑' : '↓'}</span>
    )
  return (
    <th style={{ cursor: 'pointer', textAlign: align }} onClick={() => onSort(col)}>
      {label}
      {icon}
    </th>
  )
}

/** Compliance badge + review-outcome badge (approved / finding raised / removal). */
export function OutcomeBadge({ outcome }: { outcome: string }) {
  if (outcome === 'removal')
    return (
      <span className="hh-badge hh-badge-danger" title="Marked for removal">
        ⨯ Marked for Removal
      </span>
    )
  if (outcome === 'finding')
    return (
      <span className="hh-badge hh-badge-warning" title="A finding was raised from this entry">
        ⚑ Finding Raised
      </span>
    )
  if (outcome === 'approved')
    return (
      <span className="hh-badge hh-badge-success" title="Reviewed and approved">
        ✓ Approved
      </span>
    )
  return null
}

/** Review-cadence status badge for a given last-reviewed date. */
export function ReviewStatusBadge({ status }: { status: { label: string; cls: string; dueDate: string | null } }) {
  return (
    <span
      className={`hh-badge ${status.cls}`}
      title={status.dueDate ? 'Next review due ' + new Date(status.dueDate).toLocaleDateString() : 'No prior review'}
    >
      {status.label}
    </span>
  )
}
