import type { ExportScope } from '../../lib/csv'

/**
 * CSV export dropdown — ports the legacy exportMenu(view/all) pattern.
 * Picking an option fires onExport(scope) and resets the select.
 */
export default function ExportMenu({
  viewCount,
  allCount,
  onExport,
  label = '📤 Export CSV…',
}: {
  viewCount: number
  allCount: number
  onExport: (scope: ExportScope) => void
  label?: string
}) {
  return (
    <select
      className="hh-select"
      title="Export to CSV"
      style={{ width: 'auto' }}
      value=""
      onChange={(e) => {
        const v = e.target.value as ExportScope | ''
        if (v) onExport(v)
        e.currentTarget.selectedIndex = 0
      }}
    >
      <option value="">{label}</option>
      <option value="view">Current view ({viewCount})</option>
      <option value="all">All data ({allCount})</option>
    </select>
  )
}
