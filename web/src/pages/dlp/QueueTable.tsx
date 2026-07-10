import SearchBox from '../../components/ui/SearchBox'
import {
  appStatusBadge,
  classBadge,
  filterQueue,
  queueApps,
  queueDepts,
  recApp,
  recAppStatus,
  recClass,
  recDept,
  recDlpEngine,
  recTime,
  recUser,
  type GenAiRecord,
  type QueueFilter,
} from '../../lib/dlp'

/** Shared GenAI queue table — used by the primary queue + manual import pages. */
export default function QueueTable({
  records,
  filter,
  setFilter,
  onDisposition,
}: {
  records: GenAiRecord[]
  filter: QueueFilter
  setFilter: (f: QueueFilter) => void
  onDisposition: (id: string, status: string) => void
}) {
  const depts = queueDepts(records)
  const apps = queueApps(records)
  const recs = filterQueue(records, filter)

  const setSort = (col: string) => {
    setFilter({
      ...filter,
      sortCol: col,
      sortDir: filter.sortCol === col && filter.sortDir === 'desc' ? 'asc' : 'desc',
    })
  }
  const sortIcon = (col: string) =>
    filter.sortCol !== col ? <span style={{ opacity: 0.3 }}>⇅</span> : filter.sortDir === 'asc' ? '↑' : '↓'

  return (
    <>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14, alignItems: 'center' }}>
        <SearchBox
          value={filter.q}
          placeholder="Search…"
          width={190}
          onSubmit={(v) => setFilter({ ...filter, q: v })}
        />
        <select
          className="hh-select"
          style={{ width: 150 }}
          value={filter.dept}
          onChange={(e) => setFilter({ ...filter, dept: e.target.value })}
        >
          <option value="">All Depts</option>
          {depts.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
        <select
          className="hh-select"
          style={{ width: 150 }}
          value={filter.app}
          onChange={(e) => setFilter({ ...filter, app: e.target.value })}
        >
          <option value="">All Apps</option>
          {apps.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
        <select
          className="hh-select"
          style={{ width: 140 }}
          value={filter.disposition}
          onChange={(e) => setFilter({ ...filter, disposition: e.target.value })}
        >
          <option value="">All Dispositions</option>
          <option value="new">New</option>
          <option value="reviewed">Reviewed</option>
          <option value="flagged">Flagged</option>
          <option value="escalated">Escalated</option>
        </select>
        <select
          className="hh-select"
          style={{ width: 130 }}
          value={filter.dlpHit}
          onChange={(e) => setFilter({ ...filter, dlpHit: e.target.value })}
        >
          <option value="">All DLP</option>
          <option value="yes">DLP Hit Only</option>
          <option value="no">No DLP Hit</option>
        </select>
        <span style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>
          {recs.length} of {records.length}
        </span>
      </div>

      {recs.length === 0 ? (
        <div style={{ textAlign: 'center', padding: 40, color: 'var(--hh-text-light)' }}>
          No records match your filters.
        </div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="hh-table">
            <thead>
              <tr>
                <th style={{ cursor: 'pointer' }} onClick={() => setSort('priority_score')}>
                  Priority {sortIcon('priority_score')}
                </th>
                <th>Time</th>
                <th>User</th>
                <th>Dept</th>
                <th>App</th>
                <th>Classification</th>
                <th>DLP Engine</th>
                <th>Disposition</th>
              </tr>
            </thead>
            <tbody>
              {recs.map((r) => {
                const cls = classBadge(recClass(r))
                const asb = appStatusBadge(recAppStatus(r))
                const dlpEng = recDlpEngine(r)
                const pri = r.priority_score || 0
                return (
                  <tr key={r.id}>
                    <td
                      style={{
                        fontWeight: 600,
                        color: pri >= 100 ? 'var(--hh-danger)' : pri >= 50 ? 'var(--hh-amber)' : 'var(--hh-text)',
                      }}
                    >
                      {pri}
                    </td>
                    <td style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{recTime(r)}</td>
                    <td style={{ fontSize: 13 }}>{recUser(r)}</td>
                    <td style={{ fontSize: 13 }}>{recDept(r)}</td>
                    <td style={{ fontSize: 13 }}>
                      {recApp(r)} <span className={`hh-badge ${asb.cls}`}>{asb.label}</span>
                    </td>
                    <td>
                      {cls ? (
                        <span className={`hh-badge ${cls.cls}`}>{cls.label}</span>
                      ) : (
                        <span className="hh-badge hh-badge-neutral">—</span>
                      )}
                    </td>
                    <td style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>{dlpEng || '—'}</td>
                    <td>
                      <select
                        className="hh-select"
                        style={{ fontSize: 12, padding: '3px 6px' }}
                        value={r.disposition?.status || 'new'}
                        onChange={(e) => onDisposition(r.id, e.target.value)}
                      >
                        <option value="new">New</option>
                        <option value="reviewed">Reviewed</option>
                        <option value="flagged">Flagged</option>
                        <option value="escalated">Escalated</option>
                      </select>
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
