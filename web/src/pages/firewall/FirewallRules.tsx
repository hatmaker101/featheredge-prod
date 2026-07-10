import { useState } from 'react'
import { Link } from 'react-router-dom'
import PageHeader from '../../components/PageHeader'
import SearchBox from '../../components/ui/SearchBox'
import ExportMenu from '../../components/ui/ExportMenu'
import {
  filterRules,
  platformShort,
  platformClass,
  complianceBadge,
  lastReviewDate,
  fmtDate,
  exportRulesCsv,
  DEFAULT_RULES_FILTER,
  type RulesFilter,
} from '../../lib/firewall'
import { useFirewall } from './firewallStore'

const SORTABLE: Record<string, boolean> = {
  platform: true,
  ruleId: true,
  direction: true,
  action: true,
  compliance: true,
  owner: true,
}

function SortHeader({
  col,
  label,
  filter,
  onSort,
}: {
  col: string
  label: string
  filter: RulesFilter
  onSort: (col: string) => void
}) {
  const icon =
    filter.sortCol !== col ? (
      <span style={{ opacity: 0.3, marginLeft: 4 }}>↕</span>
    ) : (
      <span style={{ marginLeft: 4 }}>{filter.sortDir === 1 ? '↑' : '↓'}</span>
    )
  return (
    <th style={{ cursor: 'pointer' }} onClick={() => onSort(col)}>
      {label}
      {icon}
    </th>
  )
}

export default function FirewallRules() {
  const q = useFirewall()
  const [filter, setFilter] = useState<RulesFilter>(DEFAULT_RULES_FILTER)

  const sort = (col: string) => {
    if (!SORTABLE[col]) return
    setFilter((f) =>
      f.sortCol === col
        ? { ...f, sortDir: (f.sortDir * -1) as 1 | -1 }
        : { ...f, sortCol: col, sortDir: 1 },
    )
  }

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

  const all = q.data.rules
  const reviews = q.data.reviews
  const filtered = filterRules(all, filter)

  return (
    <>
      <PageHeader
        eyebrow="Firewall audit"
        title="Firewall Rules"
        sub="All rules across SentinelOne, Azure NSG, and Zscaler. Use filters to narrow the list."
      />

      <div className="hh-toolbar">
        <div className="hh-toolbar-group">
          <SearchBox
            value={filter.search}
            placeholder="Search rules..."
            width={240}
            onSubmit={(v) => setFilter((f) => ({ ...f, search: v }))}
          />
          <select
            className="hh-select"
            style={{ width: 160 }}
            value={filter.platform}
            onChange={(e) => setFilter((f) => ({ ...f, platform: e.target.value }))}
          >
            <option value="all">All Platforms</option>
            <option value="SentinelOne">SentinelOne</option>
            <option value="Azure NSG">Azure NSG</option>
            <option value="Zscaler">Zscaler</option>
          </select>
          <select
            className="hh-select"
            style={{ width: 180 }}
            value={filter.compliance}
            onChange={(e) => setFilter((f) => ({ ...f, compliance: e.target.value }))}
          >
            <option value="all">All Compliance States</option>
            <option value="Needs Review">Needs Review</option>
            <option value="Compliant">Compliant</option>
            <option value="Non-Compliant">Non-Compliant</option>
            <option value="Exception Approved">Exception Approved</option>
            <option value="Stale">Stale</option>
          </select>
        </div>
        <div className="hh-toolbar-group">
          <ExportMenu
            viewCount={filtered.length}
            allCount={all.length}
            onExport={(scope) => exportRulesCsv(scope, all, filtered, reviews)}
          />
          <button className="hh-btn hh-btn-primary" onClick={() => q.openRule()}>
            + Add Rule
          </button>
        </div>
      </div>

      <div className="hh-card" style={{ padding: 0 }}>
        {filtered.length === 0 ? (
          <div className="hh-state">
            <div style={{ fontSize: 40, marginBottom: 8 }}>🔍</div>
            <p>No rules match your filters.</p>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="hh-table">
              <thead>
                <tr>
                  <SortHeader col="platform" label="Platform" filter={filter} onSort={sort} />
                  <SortHeader col="ruleId" label="Rule ID" filter={filter} onSort={sort} />
                  <th>Name / Notes</th>
                  <SortHeader col="direction" label="Direction" filter={filter} onSort={sort} />
                  <th>Proto</th>
                  <th>Source → Destination</th>
                  <SortHeader col="action" label="Action" filter={filter} onSort={sort} />
                  <SortHeader col="compliance" label="Compliance" filter={filter} onSort={sort} />
                  <th>Review Status</th>
                  <SortHeader col="owner" label="Owner" filter={filter} onSort={sort} />
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => {
                  const badge = complianceBadge(r.compliance)
                  const lr = lastReviewDate(r, reviews)
                  return (
                    <tr key={r.id}>
                      <td>
                        <span className={`platform-pill ${platformClass(r.platform)}`}>
                          {platformShort(r.platform)}
                        </span>
                      </td>
                      <td className="mono">
                        <Link to={`/firewall/rule-detail/${r.id}`}>{r.ruleId}</Link>
                      </td>
                      <td>
                        <strong>{r.name || ''}</strong>
                        {r.notes && (
                          <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>{r.notes}</div>
                        )}
                      </td>
                      <td>{r.direction || 'Any'}</td>
                      <td>{r.protocol || 'Any'}</td>
                      <td>
                        <span
                          className="truncate mono"
                          title={`${r.source || ''} → ${r.destination || ''}`}
                        >
                          {(r.source || 'Any').slice(0, 40)}
                          {(r.source || '').length > 40 ? '…' : ''} →{' '}
                          {(r.destination || 'Any').slice(0, 40)}
                          {(r.destination || '').length > 40 ? '…' : ''}
                        </span>
                        {r.destPort && r.destPort !== 'Any' && (
                          <div
                            className="mono"
                            style={{ fontSize: 11, color: 'var(--hh-text-light)' }}
                          >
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
                        <span className={`hh-badge ${badge.cls}`}>{badge.label}</span>
                      </td>
                      <td>
                        {lr ? (
                          <span style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>
                            {fmtDate(lr)}
                          </span>
                        ) : (
                          <span style={{ color: 'var(--hh-text-light)', fontSize: 12 }}>
                            — never reviewed
                          </span>
                        )}
                      </td>
                      <td>{r.owner || '—'}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <button className="hh-btn hh-btn-sm" onClick={() => q.openReview(r.id)}>
                          Review
                        </button>{' '}
                        <button className="hh-btn hh-btn-sm" onClick={() => q.openRule(r.id)}>
                          Edit
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  )
}
