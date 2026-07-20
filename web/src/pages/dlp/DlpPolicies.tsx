import { useState } from 'react'
import PageHeader from '../../components/PageHeader'
import SearchBox from '../../components/ui/SearchBox'
import ExportMenu from '../../components/ui/ExportMenu'
import VantaPushCard from '../../components/ui/VantaPushCard'
import { useDlp } from './dlpStore'
import {
  DEFAULT_POLICIES_FILTER,
  dlpActionBadge,
  dlpComplianceBadge,
  dlpSeverityBadge,
  exportDlpPoliciesCsv,
  fmtDate,
  filterPolicies,
  genId,
  reviewStatus,
  type DlpPolicy,
  type PoliciesFilter,
} from '../../lib/dlp'

/** Ports reviewOutcomeBadge('dlp', p): removal > finding raised > approved. */
function outcomeBadge(p: DlpPolicy, findingCount: number): { cls: string; label: string; title: string } | null {
  if (p.pendingRemoval) return { cls: 'hh-badge-danger', label: '⨯ Marked for Removal', title: 'Marked for removal' }
  if (findingCount > 0)
    return { cls: 'hh-badge-warning', label: '⚑ Finding Raised', title: 'A finding was raised from this entry' }
  if (p.compliance === 'Compliant') return { cls: 'hh-badge-success', label: '✓ Approved', title: 'Reviewed and approved' }
  return null
}

export default function DlpPolicies() {
  const q = useDlp()
  const [filter, setFilter] = useState<PoliciesFilter>(DEFAULT_POLICIES_FILTER)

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

  const all = q.dlp.policies
  const findings = q.dlp.findings
  const filtered = filterPolicies(all, filter)

  const quickReview = async (id: string, outcome: string) => {
    if (!outcome) return
    const now = new Date().toISOString()
    await q.saveDlp((d) => {
      const p = d.policies.find((x) => x.id === id)
      if (!p) return
      p.compliance = outcome
      p.updatedAt = now
      p.updatedBy = q.userEmail
      p.lastReviewedAt = now
      p.lastReviewedBy = q.userEmail
      d.reviews.push({
        id: genId(),
        policyId: p.ruleId || p.id,
        policyName: p.name,
        outcome,
        notes: '',
        createdAt: now,
        createdBy: q.userEmail,
      })
    })
    q.toast('Policy updated: ' + outcome)
  }

  const findingCountFor = (p: DlpPolicy) =>
    findings.filter((f) => f.policyId === p.id || f.policyId === p.ruleId).length

  return (
    <>
      <PageHeader eyebrow="DLP audit" title="DLP Policies" sub={`${all.length} policies from Zscaler ZIA Web DLP.`} />

      <VantaPushCard
        type="dlp-policies"
        description="Uploads a timestamped CSV of DLP policies with their compliance state and latest review outcome as audit evidence."
        document="DLP Policy Review"
      />

      <div className="hh-toolbar">
        <div className="hh-toolbar-group">
          <SearchBox
            value={filter.search}
            placeholder="Search…"
            width={220}
            onSubmit={(v) => setFilter((f) => ({ ...f, search: v }))}
          />
          <select
            className="hh-select"
            style={{ width: 160 }}
            value={filter.compliance}
            onChange={(e) => setFilter((f) => ({ ...f, compliance: e.target.value }))}
          >
            <option value="">All Status</option>
            <option value="Needs Review">Needs Review</option>
            <option value="Compliant">Compliant</option>
            <option value="Exception Approved">Exception</option>
            <option value="Stale">Stale</option>
          </select>
          <select
            className="hh-select"
            style={{ width: 130 }}
            value={filter.action}
            onChange={(e) => setFilter((f) => ({ ...f, action: e.target.value }))}
          >
            <option value="">All Actions</option>
            <option value="Allow">Allow</option>
            <option value="Block">Block</option>
            <option value="Quarantine">Quarantine</option>
            <option value="Coach">Coach</option>
          </select>
          <span style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>
            {filtered.length} of {all.length}
          </span>
        </div>
        <div className="hh-toolbar-group">
          <ExportMenu
            viewCount={filtered.length}
            allCount={all.length}
            onExport={(scope) => exportDlpPoliciesCsv(scope, all, filtered)}
          />
        </div>
      </div>

      <div className="hh-card" style={{ padding: 0 }}>
        {filtered.length === 0 ? (
          <div className="hh-state">
            <span>No policies match the current filter.</span>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="hh-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>DLP Engines</th>
                  <th>Cloud Apps (AI/GenAI)</th>
                  <th>Action</th>
                  <th>Severity</th>
                  <th>State</th>
                  <th>Status</th>
                  <th>Review</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => {
                  const cb = dlpComplianceBadge(p.compliance)
                  const ab = dlpActionBadge(p.action)
                  const sb = dlpSeverityBadge(p.severity)
                  const ob = outcomeBadge(p, findingCountFor(p))
                  const rs = p.compliance === 'Stale' ? null : reviewStatus(p.lastReviewedAt || null)
                  return (
                    <tr key={p.id}>
                      <td>
                        <div style={{ fontWeight: 500 }}>{p.name}</div>
                        {p.notes && (
                          <div style={{ fontSize: 11, color: 'var(--hh-text-light)', marginTop: 2 }}>
                            {p.notes.slice(0, 90)}
                            {p.notes.length > 90 ? '…' : ''}
                          </div>
                        )}
                      </td>
                      <td style={{ fontSize: 12 }}>{p.dlpEngines || '—'}</td>
                      <td style={{ fontSize: 12 }}>
                        {p.cloudApps ? (
                          <>
                            {p.cloudApps.slice(0, 60)}
                            {p.cloudApps.length > 60 ? '…' : ''}
                          </>
                        ) : (
                          <span style={{ color: 'var(--hh-text-light)' }}>—</span>
                        )}
                      </td>
                      <td>
                        <span className={`hh-badge ${ab.cls}`}>{ab.label}</span>
                      </td>
                      <td>
                        <span className={`hh-badge ${sb.cls}`}>{sb.label}</span>
                      </td>
                      <td>
                        <span className={`hh-badge ${p.state === 'ENABLED' ? 'hh-badge-success' : 'hh-badge-neutral'}`}>
                          {p.state || '—'}
                        </span>
                      </td>
                      <td>
                        <span className={`hh-badge ${cb.cls}`}>{cb.label}</span>{' '}
                        {ob && (
                          <span className={`hh-badge ${ob.cls}`} title={ob.title}>
                            {ob.label}
                          </span>
                        )}{' '}
                        {rs && (
                          <span
                            className={`hh-badge ${rs.cls}`}
                            title={rs.dueDate ? 'Next review due ' + fmtDate(rs.dueDate) : 'No prior review'}
                          >
                            {rs.label}
                          </span>
                        )}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <button className="hh-btn hh-btn-sm" onClick={() => q.openReview(p.id)}>
                          Review
                        </button>{' '}
                        <select
                          className="hh-select"
                          style={{ fontSize: 11, padding: '2px 4px', width: 110 }}
                          value=""
                          onChange={(e) => {
                            const v = e.target.value
                            e.currentTarget.selectedIndex = 0
                            quickReview(p.id, v)
                          }}
                        >
                          <option value="">— Quick —</option>
                          <option value="Compliant">Compliant</option>
                          <option value="Exception Approved">Exception</option>
                          <option value="Needs Review">Reset</option>
                        </select>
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
