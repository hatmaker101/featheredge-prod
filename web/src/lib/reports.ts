/**
 * Reports builder — ports index.html's renderReportsPage + build*Report helpers.
 * Each builder returns an HTML string rendered via dangerouslySetInnerHTML in the
 * Reports page (a faithful 1:1 port of the legacy string-templated report body).
 *
 * Light local types only — this file must not import product libs (written
 * concurrently). Callers pass the firewall + identity blobs and the current user.
 */

/* ---------------- light local types ---------------- */

export interface RRule {
  id?: string
  ruleId?: string
  name?: string
  platform?: string
  direction?: string
  protocol?: string
  source?: string
  destination?: string
  sourcePort?: string
  destPort?: string
  action?: string
  owner?: string
  compliance?: string
  justification?: string
  notes?: string
}
export interface RFinding {
  id?: string
  findingId?: string
  platform?: string
  ruleId?: string
  description?: string
  risk?: string
  recommendation?: string
  status?: string
  createdAt?: string
  updatedAt?: string
}
export interface RChange {
  crNumber?: string
  platform?: string
  ruleIds?: string
  changeType?: string
  risk?: string
  cabStatus?: string
  fsTicket?: string
  createdAt?: string
}
export interface RReview {
  ruleInternalId?: string
  ruleId?: string
  platform?: string
  outcome?: string
  conclusion?: string
  risk?: string
  createdBy?: string
  createdAt?: string
}
export interface FData {
  rules: RRule[]
  findings: RFinding[]
  changes: RChange[]
  reviews: RReview[]
}

export interface IReview {
  createdAt?: string
  createdBy?: string
  groupId?: string
  groupName?: string
  memberName?: string
  outcome?: string
}
export interface IRoleReview {
  createdAt?: string
  createdBy?: string
  action?: string
  assignmentId?: string
  roleName?: string
  principalName?: string
  scopeLevel?: string
}
export interface IFinding {
  id?: string
  findingId?: string
  createdAt?: string
  risk?: string
  status?: string
  description?: string
}
export interface IDirRole {
  isPrivileged?: boolean
  roleName?: string
  memberCount?: number
  roleId?: string
}
export interface IData {
  reviews?: IReview[]
  roleReviews?: IRoleReview[]
  findings?: IFinding[]
  groups?: unknown[]
  roles?: unknown[]
  directoryRoles?: IDirRole[]
}

export interface ReportCtx {
  data: FData
  idData: IData
  userEmail: string
}

export interface ReportType {
  id: string
  icon: string
  title: string
  desc: string
  frameworks: string[]
  dateRange: boolean
}

/* ---------------- static config ---------------- */

export const REPORT_TYPES: ReportType[] = [
  { id: 'quarterly', icon: '📋', title: 'Quarterly Audit Package', desc: 'Full quarter review — findings, changes, MTTR, open backlog.', frameworks: ['SOC 2 CC6.6', 'CC7.2', 'CC8.1', 'HIPAA §164.308(a)(8)'], dateRange: true },
  { id: 'soc2', icon: '🔐', title: 'SOC 2 Type II Evidence', desc: 'Per-control evidence tables for CC6.1, CC6.6, CC7.2, CC8.1.', frameworks: ['SOC 2 CC6.1', 'CC6.6', 'CC7.2', 'CC8.1'], dateRange: true },
  { id: 'hipaa', icon: '🏥', title: 'HIPAA Technical Safeguards', desc: 'Access control, audit controls, and transmission security.', frameworks: ['HIPAA §164.312(a)', '§164.312(b)', '§164.312(e)'], dateRange: true },
  { id: 'inventory', icon: '📦', title: 'Firewall Rule Inventory', desc: 'Current snapshot of every rule with compliance and ownership.', frameworks: ['SOC 2 CC6.6', 'HIPAA §164.312(a)(1)'], dateRange: false },
  { id: 'identity', icon: '👥', title: 'Identity Access Review', desc: 'Group membership, Azure role assignments, and directory roles.', frameworks: ['SOC 2 CC6.1', 'HIPAA §164.312(a)(2)'], dateRange: true },
  { id: 'exceptions', icon: '⚠️', title: 'Exception & Non-Compliant Rules', desc: 'All rules with exceptions or open non-compliant findings.', frameworks: ['SOC 2 CC6.6', 'HIPAA §164.312(a)(1)'], dateRange: false },
]

export interface ReportPreview {
  summary: string
  sections: string[]
}
export const REPORT_PREVIEW: Record<string, ReportPreview> = {
  quarterly: { summary: 'A full-quarter view of firewall reviews, findings opened/resolved, change requests and MTTR.', sections: ['Executive summary', 'Review activity', 'Findings opened & resolved', 'Change requests', 'Open backlog & MTTR'] },
  soc2: { summary: 'Per-control evidence for the SOC 2 Trust Services Criteria in scope.', sections: ['CC6.1 — Logical access controls', 'CC6.6 — Network boundary protection', 'CC7.2 — Change / drift monitoring', 'CC8.1 — Change management'] },
  hipaa: { summary: 'HIPAA Technical Safeguards evidence — access control, audit controls, transmission security.', sections: ['§164.312(a) — Access control', '§164.312(b) — Audit controls', '§164.312(e) — Transmission security'] },
  inventory: { summary: 'Current snapshot of every firewall rule with compliance state and ownership.', sections: ['Rule inventory', 'Compliance breakdown', 'Ownership coverage'] },
  identity: { summary: 'Entra ID security-group membership and Azure RBAC role-assignment review.', sections: ['Security groups', 'Azure role assignments', 'Directory roles', 'External access'] },
  exceptions: { summary: 'All rules with approved exceptions or open non-compliant findings.', sections: ['Approved exceptions', 'Non-compliant rules', 'Open findings'] },
}

/* ---------------- primitive helpers ---------------- */

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export function escapeHtml(s: unknown): string {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESC[c])
}
export function fmtDate(iso?: string | null): string {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleDateString()
  } catch {
    return String(iso)
  }
}
export function quarterBounds(year: number, quarter: number) {
  const startMonth = (quarter - 1) * 3
  const start = new Date(Date.UTC(year, startMonth, 1, 0, 0, 0))
  const end = new Date(Date.UTC(year, startMonth + 3, 0, 23, 59, 59))
  return { start, end }
}
function inPeriod(iso: string | undefined, start: Date, end: Date): boolean {
  if (!iso) return false
  const d = new Date(iso)
  return d >= start && d <= end
}
function riskOrder(risk?: string): number {
  switch ((risk || '').toLowerCase()) {
    case 'critical': return 4
    case 'high': return 3
    case 'medium': return 2
    case 'low': return 1
    default: return 0
  }
}
function mttrCalc(resolved: RFinding[]): string {
  const days = resolved
    .filter((f) => f.createdAt && f.updatedAt)
    .map((f) => Math.max(0, (new Date(f.updatedAt!).getTime() - new Date(f.createdAt!).getTime()) / 864e5))
  return days.length ? (days.reduce((a, b) => a + b, 0) / days.length).toFixed(1) : '—'
}
const trunc = (s: string | undefined, n: number) => `${escapeHtml((s || '').slice(0, n))}${(s || '').length > n ? '…' : ''}`

/* ---------------- shared report fragments ---------------- */

function reportHeader(title: string, subtitle: string, year: number | null, quarter: number | null, now: Date, frameworks: string[], userEmail: string): string {
  const { start, end } = quarter ? quarterBounds(year!, quarter) : { start: null as Date | null, end: null as Date | null }
  return `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:20px;padding-bottom:16px;border-bottom:2px solid var(--hh-frost);">
      <div>
        <h1>${escapeHtml(title)}</h1>
        <div class="fe-report-meta">
          ${subtitle}<br>
          ${start ? `Period: ${fmtDate(start.toISOString())} to ${fmtDate(end!.toISOString())}<br>` : ''}
          Generated: ${fmtDate(now.toISOString())} by ${escapeHtml(userEmail || '—')}
        </div>
        <div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap;">
          ${frameworks.map((f) => `<span class="fe-report-framework-badge" style="font-size:11px;padding:2px 8px;">${f}</span>`).join('')}
        </div>
      </div>
      <div style="text-align:right;font-size:11px;color:var(--hh-text-light);">
        Hummingbird Healthcare<br>FeatherEdge Security Audit Suite<br>Internal &amp; Confidential
      </div>
    </div>`
}

function reportAttestation(now: Date, scope: string, userEmail: string): string {
  return `
    <div class="fe-report-attestation">
      <strong>Attestation</strong><br>
      I, ${escapeHtml(userEmail || '_______________')}, attest that the records in this
      report were generated from the FeatherEdge audit log on ${fmtDate(now.toISOString())} and
      accurately represent ${scope} to the best of my knowledge. Source records are retained in
      the FeatherEdge application and supporting integrations (Azure ARM, SentinelOne, Zscaler ZIA, FreshService).
      <br><br>
      Signature: _________________________________ &nbsp; Date: _________________
    </div>`
}

function controlBlock(id: string, title: string, description: string, contentHtml: string): string {
  return `
    <div class="fe-report-control">
      <div class="fe-report-control-header">
        <span class="fe-report-control-id">${id}</span>
        <span class="fe-report-control-title">${title}</span>
      </div>
      <div class="fe-report-control"><p>${description}</p>${contentHtml}</div>
    </div>`
}

function complianceBreakdownTable(rules: RRule[]): string {
  const counts: Record<string, number> = { Compliant: 0, 'Exception Approved': 0, 'Needs Review': 0, 'Non-Compliant': 0 }
  for (const r of rules) {
    const k = r.compliance || 'Needs Review'
    if (counts[k] !== undefined) counts[k]++
    else counts['Needs Review']++
  }
  const total = rules.length
  const pct = (n: number) => (total ? Math.round((n / total) * 100) + '%' : '—')
  return `<table class="hh-table">
    <thead><tr><th>Status</th><th style="text-align:right;">Count</th><th style="text-align:right;">%</th></tr></thead>
    <tbody>
      <tr><td>✅ Compliant</td><td style="text-align:right;">${counts['Compliant']}</td><td style="text-align:right;">${pct(counts['Compliant'])}</td></tr>
      <tr><td>⚠️ Exception Approved</td><td style="text-align:right;">${counts['Exception Approved']}</td><td style="text-align:right;">${pct(counts['Exception Approved'])}</td></tr>
      <tr><td>🔍 Needs Review</td><td style="text-align:right;">${counts['Needs Review']}</td><td style="text-align:right;">${pct(counts['Needs Review'])}</td></tr>
      <tr><td>❌ Non-Compliant</td><td style="text-align:right;">${counts['Non-Compliant']}</td><td style="text-align:right;">${pct(counts['Non-Compliant'])}</td></tr>
      <tr style="font-weight:600;"><td>Total</td><td style="text-align:right;">${total}</td><td style="text-align:right;">100%</td></tr>
    </tbody>
  </table>`
}

/* ---------------- 1. Quarterly Audit Package ---------------- */

function buildQuarterlyReport(year: number, quarter: number, now: Date, ctx: ReportCtx): string {
  const { data, userEmail } = ctx
  const { start, end } = quarterBounds(year, quarter)
  const periodReviews = data.reviews.filter((r) => inPeriod(r.createdAt, start, end))
  const periodFindings = data.findings.filter((f) => inPeriod(f.createdAt, start, end))
  const periodChanges = data.changes.filter((ch) => inPeriod(ch.createdAt, start, end))
  const resolvedInPeriod = data.findings.filter((f) => f.status === 'Resolved' && f.updatedAt && inPeriod(f.updatedAt, start, end))
  const stillOpen = data.findings.filter((f) => f.status !== 'Resolved' && f.status !== 'Risk Accepted')

  const outcomeCounts = periodReviews.reduce<Record<string, number>>((acc, r) => { acc[r.outcome || 'Unknown'] = (acc[r.outcome || 'Unknown'] || 0) + 1; return acc }, {})
  const riskCounts = periodFindings.reduce<Record<string, number>>((acc, f) => { const k = f.risk || 'Unknown'; acc[k] = (acc[k] || 0) + 1; return acc }, {})
  const avgMttr = mttrCalc(resolvedInPeriod)

  return `
    ${reportHeader(`Firewall Audit Report — ${year} Q${quarter}`, 'Quarterly firewall rule review, findings, and change management evidence.', year, quarter, now, ['SOC 2 CC6.6', 'CC7.2', 'CC8.1', 'HIPAA §164.308(a)(8)'], userEmail)}
    <p>This report documents firewall rule review activity, audit findings, and change management
    actions during ${year} Q${quarter}. Generated from the FeatherEdge audit log and supporting
    integrations (Azure ARM, SentinelOne, Zscaler ZIA, FreshService).</p>

    <div class="fe-report-section">
      <h2>Period Summary</h2>
      <div class="fe-report-stats">
        <div class="fe-report-stat"><div class="fe-report-stat-label">Reviews Performed</div><div class="fe-report-stat-value">${periodReviews.length}</div></div>
        <div class="fe-report-stat"><div class="fe-report-stat-label">Findings Raised</div><div class="fe-report-stat-value">${periodFindings.length}</div></div>
        <div class="fe-report-stat"><div class="fe-report-stat-label">Change Requests</div><div class="fe-report-stat-value">${periodChanges.length}</div></div>
        <div class="fe-report-stat"><div class="fe-report-stat-label">Avg MTTR (days)</div><div class="fe-report-stat-value">${avgMttr}</div></div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:20px;">
        <div>
          <h3>Reviews by Outcome</h3>
          ${Object.keys(outcomeCounts).length === 0 ? '<div class="fe-report-empty">No reviews in period.</div>' : `
            <table class="hh-table"><thead><tr><th>Outcome</th><th style="text-align:right;">Count</th></tr></thead><tbody>
              ${Object.entries(outcomeCounts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td style="text-align:right;font-weight:600;">${v}</td></tr>`).join('')}
            </tbody></table>`}
        </div>
        <div>
          <h3>Findings by Risk</h3>
          ${Object.keys(riskCounts).length === 0 ? '<div class="fe-report-empty">No findings in period.</div>' : `
            <table class="hh-table"><thead><tr><th>Risk</th><th style="text-align:right;">Count</th></tr></thead><tbody>
              ${['Critical', 'High', 'Medium', 'Low', 'Unknown'].filter((r) => riskCounts[r]).map((r) => `<tr><td>${r}</td><td style="text-align:right;font-weight:600;">${riskCounts[r]}</td></tr>`).join('')}
            </tbody></table>`}
        </div>
      </div>
      <h3 style="margin-top:16px;">Rule Compliance Snapshot (All-Time)</h3>
      ${complianceBreakdownTable(data.rules)}
    </div>

    <div class="fe-report-section">
      <h2>Review Activity</h2>
      <p>All reviews performed during the period with reviewer attribution and outcome.</p>
      ${periodReviews.length === 0 ? '<div class="fe-report-empty">No reviews performed in this period.</div>' : `
        <table class="hh-table">
          <thead><tr><th>Date</th><th>Reviewer</th><th>Platform</th><th>Rule</th><th>Outcome</th><th>Risk</th><th>Conclusion</th></tr></thead>
          <tbody>
            ${[...periodReviews].sort((a, b) => new Date(a.createdAt!).getTime() - new Date(b.createdAt!).getTime()).map((rv) => `
              <tr>
                <td style="white-space:nowrap;">${fmtDate(rv.createdAt)}</td>
                <td>${escapeHtml(rv.createdBy || '—')}</td>
                <td>${escapeHtml(rv.platform || '—')}</td>
                <td class="mono">${escapeHtml(rv.ruleId || '—')}</td>
                <td><strong>${escapeHtml(rv.outcome || '—')}</strong></td>
                <td>${escapeHtml(rv.risk || '—')}</td>
                <td>${escapeHtml(rv.conclusion || '—')}</td>
              </tr>`).join('')}
          </tbody>
        </table>`}
    </div>

    <div class="fe-report-section">
      <h2>Findings Raised</h2>
      <p>${resolvedInPeriod.length} finding(s) were resolved during this period. ${stillOpen.length} remain open.</p>
      ${periodFindings.length === 0 ? '<div class="fe-report-empty">No findings raised in this period.</div>' : `
        <table class="hh-table">
          <thead><tr><th>Finding ID</th><th>Opened</th><th>Platform</th><th>Rule</th><th>Risk</th><th>Status</th><th>Description</th></tr></thead>
          <tbody>
            ${[...periodFindings].sort((a, b) => new Date(a.createdAt!).getTime() - new Date(b.createdAt!).getTime()).map((f) => `
              <tr>
                <td class="mono">${escapeHtml(f.findingId || '—')}</td>
                <td style="white-space:nowrap;">${fmtDate(f.createdAt)}</td>
                <td>${escapeHtml(f.platform || '—')}</td>
                <td class="mono">${escapeHtml(f.ruleId || '—')}</td>
                <td>${escapeHtml(f.risk || '—')}</td>
                <td>${escapeHtml(f.status || '—')}</td>
                <td>${trunc(f.description, 120)}</td>
              </tr>`).join('')}
          </tbody>
        </table>`}
    </div>

    <div class="fe-report-section">
      <h2>Change Activity</h2>
      <p>Change requests created during the period with CAB approval status and FreshService linkage.</p>
      ${periodChanges.length === 0 ? '<div class="fe-report-empty">No change requests created in this period.</div>' : `
        <table class="hh-table">
          <thead><tr><th>CR #</th><th>Date</th><th>Platform</th><th>Rule(s)</th><th>Type</th><th>Risk</th><th>CAB Status</th><th>FS Ticket</th></tr></thead>
          <tbody>
            ${[...periodChanges].sort((a, b) => new Date(a.createdAt!).getTime() - new Date(b.createdAt!).getTime()).map((ch) => `
              <tr>
                <td class="mono">${escapeHtml(ch.crNumber || '—')}</td>
                <td style="white-space:nowrap;">${fmtDate(ch.createdAt)}</td>
                <td>${escapeHtml(ch.platform || '—')}</td>
                <td class="mono">${escapeHtml(ch.ruleIds || '—')}</td>
                <td>${escapeHtml(ch.changeType || '—')}</td>
                <td>${escapeHtml(ch.risk || '—')}</td>
                <td>${escapeHtml(ch.cabStatus || '—')}</td>
                <td class="mono">${escapeHtml(ch.fsTicket || '—')}</td>
              </tr>`).join('')}
          </tbody>
        </table>`}
    </div>

    <div class="fe-report-section">
      <h2>Open Findings Carried Forward</h2>
      <p>Findings unresolved at end of period — the audit backlog entering next quarter.</p>
      ${stillOpen.length === 0 ? '<div class="fe-report-empty">No open findings.</div>' : `
        <table class="hh-table">
          <thead><tr><th>Finding ID</th><th>Age (days)</th><th>Platform</th><th>Rule</th><th>Risk</th><th>Status</th><th>Description</th></tr></thead>
          <tbody>
            ${[...stillOpen].sort((a, b) => riskOrder(b.risk) - riskOrder(a.risk)).map((f) => {
              const age = f.createdAt ? Math.floor((Date.now() - new Date(f.createdAt).getTime()) / 864e5) : '—'
              return `<tr>
                <td class="mono">${escapeHtml(f.findingId || '—')}</td>
                <td style="text-align:right;">${age}</td>
                <td>${escapeHtml(f.platform || '—')}</td>
                <td class="mono">${escapeHtml(f.ruleId || '—')}</td>
                <td>${escapeHtml(f.risk || '—')}</td>
                <td>${escapeHtml(f.status || '—')}</td>
                <td>${trunc(f.description, 120)}</td>
              </tr>`
            }).join('')}
          </tbody>
        </table>`}
    </div>

    ${reportAttestation(now, 'firewall rule review, finding management, and change control activity during the specified reporting period', userEmail)}
    <div style="margin-top:24px;font-size:11px;color:var(--hh-text-light);text-align:center;">
      End of Report · Hummingbird Healthcare · FeatherEdge ${year} Q${quarter}
    </div>`
}

/* ---------------- 2. SOC 2 Type II Evidence ---------------- */

function buildSoc2Report(year: number, quarter: number, now: Date, ctx: ReportCtx): string {
  const { data, idData, userEmail } = ctx
  const { start, end } = quarterBounds(year, quarter)
  const periodReviews = data.reviews.filter((r) => inPeriod(r.createdAt, start, end))
  const periodFindings = data.findings.filter((f) => inPeriod(f.createdAt, start, end))
  const periodChanges = data.changes.filter((ch) => inPeriod(ch.createdAt, start, end))
  const resolvedInPeriod = data.findings.filter((f) => f.status === 'Resolved' && f.updatedAt && inPeriod(f.updatedAt, start, end))
  const approvedChanges = periodChanges.filter((ch) => ch.cabStatus === 'Approved' || ch.cabStatus === 'Completed')
  const reviewedRules = new Set(data.reviews.map((r) => r.ruleInternalId))
  const totalRules = data.rules.length
  const reviewCoverage = totalRules ? Math.round((reviewedRules.size / totalRules) * 100) : 0
  const idGroupReviews = (idData.reviews || []).filter((r) => inPeriod(r.createdAt, start, end))
  const idRoleReviews = (idData.roleReviews || []).filter((r) => inPeriod(r.createdAt, start, end))
  const idApprovedRoles = idRoleReviews.filter((r) => r.action === 'Approved' || r.action === 'Approved — Directory Role')

  return `
    ${reportHeader(`SOC 2 Type II Evidence — ${year} Q${quarter}`, 'Per-control evidence for Trust Services Criteria (Security).', year, quarter, now, ['SOC 2 CC6.1', 'CC6.6', 'CC7.2', 'CC8.1'], userEmail)}
    <p>This document provides evidence of controls in operation for SOC 2 Trust Services Criteria
    (Security) during ${year} Q${quarter}. Each section maps directly to a Common Criteria
    control and presents the evidence produced by the FeatherEdge audit workflow.</p>

    <div class="fe-report-section">
      <h2>CC6.1 — Logical and Physical Access Controls</h2>
      ${controlBlock('CC6.1.1', 'Firewall Rule Compliance', 'Firewall rules restrict logical access to systems. Rules are reviewed for compliance and any exceptions are formally approved.', complianceBreakdownTable(data.rules))}
      ${controlBlock('CC6.1.2', 'Firewall Review Coverage', `${reviewedRules.size} of ${totalRules} rules (${reviewCoverage}%) have at least one review on record. Target: 100%.`,
        `<div class="fe-report-stats" style="grid-template-columns:repeat(3,1fr);">
          <div class="fe-report-stat"><div class="fe-report-stat-label">Rules Reviewed (ever)</div><div class="fe-report-stat-value">${reviewedRules.size}</div></div>
          <div class="fe-report-stat"><div class="fe-report-stat-label">Total Rules</div><div class="fe-report-stat-value">${totalRules}</div></div>
          <div class="fe-report-stat"><div class="fe-report-stat-label">Coverage</div><div class="fe-report-stat-value">${reviewCoverage}%</div></div>
        </div>`)}
      ${controlBlock('CC6.1.3', 'Identity Access Reviews — Period Activity', 'Azure role assignments and Entra directory roles were reviewed during the period to ensure least-privilege access.',
        `<table class="hh-table"><thead><tr><th>Review Type</th><th style="text-align:right;">Total</th><th style="text-align:right;">Approved</th></tr></thead>
        <tbody>
          <tr><td>Group membership reviews</td><td style="text-align:right;">${idGroupReviews.length}</td><td style="text-align:right;">${idGroupReviews.filter((r) => r.outcome === 'Member Approved' || r.outcome === 'Approved').length}</td></tr>
          <tr><td>Azure role assignment reviews</td><td style="text-align:right;">${idRoleReviews.length}</td><td style="text-align:right;">${idApprovedRoles.length}</td></tr>
        </tbody></table>`)}
    </div>

    <div class="fe-report-section">
      <h2>CC6.6 — Logical Access Restrictions — Transmission</h2>
      ${controlBlock('CC6.6.1', 'Firewall Rules Governing Transmission', 'Deny and allow rules governing inbound/outbound network traffic are reviewed and documented.',
        (() => {
          const deny = data.rules.filter((r) => r.action === 'Deny')
          const allow = data.rules.filter((r) => r.action === 'Allow')
          return `<table class="hh-table"><thead><tr><th>Action</th><th style="text-align:right;">Count</th><th style="text-align:right;">Compliant</th></tr></thead>
          <tbody>
            <tr><td>Allow</td><td style="text-align:right;">${allow.length}</td><td style="text-align:right;">${allow.filter((r) => r.compliance === 'Compliant').length}</td></tr>
            <tr><td>Deny</td><td style="text-align:right;">${deny.length}</td><td style="text-align:right;">${deny.filter((r) => r.compliance === 'Compliant').length}</td></tr>
          </tbody></table>`
        })())}
      ${controlBlock('CC6.6.2', 'Reviews Performed This Period', `${periodReviews.length} firewall rule reviews were performed during the period by the following reviewers:`,
        periodReviews.length === 0 ? '<div class="fe-report-empty">No reviews in period.</div>' : (() => {
          const byReviewer = periodReviews.reduce<Record<string, number>>((acc, r) => { acc[r.createdBy || 'Unknown'] = (acc[r.createdBy || 'Unknown'] || 0) + 1; return acc }, {})
          return `<table class="hh-table"><thead><tr><th>Reviewer</th><th style="text-align:right;">Reviews</th></tr></thead>
          <tbody>${Object.entries(byReviewer).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td style="text-align:right;">${v}</td></tr>`).join('')}</tbody></table>`
        })())}
    </div>

    <div class="fe-report-section">
      <h2>CC7.2 — System Monitoring and Anomaly Detection</h2>
      ${controlBlock('CC7.2.1', 'Audit Findings', `${periodFindings.length} finding(s) were raised during the period. ${resolvedInPeriod.length} were resolved. Avg MTTR: ${mttrCalc(resolvedInPeriod)} days.`,
        periodFindings.length === 0 ? '<div class="fe-report-empty">No findings in period.</div>' : `
        <table class="hh-table">
          <thead><tr><th>Finding ID</th><th>Date</th><th>Risk</th><th>Status</th><th>Description</th></tr></thead>
          <tbody>
            ${[...periodFindings].sort((a, b) => riskOrder(b.risk) - riskOrder(a.risk)).map((f) => `
              <tr>
                <td class="mono">${escapeHtml(f.findingId || '—')}</td>
                <td style="white-space:nowrap;">${fmtDate(f.createdAt)}</td>
                <td>${escapeHtml(f.risk || '—')}</td>
                <td>${escapeHtml(f.status || '—')}</td>
                <td>${trunc(f.description, 100)}</td>
              </tr>`).join('')}
          </tbody>
        </table>`)}
      ${controlBlock('CC7.2.2', 'Identity Findings', 'Findings raised from identity access reviews (group membership or role assignment anomalies).',
        (() => {
          const idF = (idData.findings || []).filter((f) => inPeriod(f.createdAt, start, end))
          return idF.length === 0 ? '<div class="fe-report-empty">No identity findings in period.</div>' : `
            <table class="hh-table">
              <thead><tr><th>Finding ID</th><th>Date</th><th>Risk</th><th>Status</th><th>Description</th></tr></thead>
              <tbody>
                ${idF.map((f) => `<tr>
                  <td class="mono">${escapeHtml(f.findingId || f.id || '—')}</td>
                  <td style="white-space:nowrap;">${fmtDate(f.createdAt)}</td>
                  <td>${escapeHtml(f.risk || '—')}</td>
                  <td>${escapeHtml(f.status || '—')}</td>
                  <td>${trunc(f.description, 100)}</td>
                </tr>`).join('')}
              </tbody>
            </table>`
        })())}
    </div>

    <div class="fe-report-section">
      <h2>CC8.1 — Change Management</h2>
      ${controlBlock('CC8.1.1', 'Change Requests', `${periodChanges.length} change request(s) created during the period. ${approvedChanges.length} received CAB approval or were completed.`,
        periodChanges.length === 0 ? '<div class="fe-report-empty">No changes in period.</div>' : `
        <table class="hh-table">
          <thead><tr><th>CR #</th><th>Date</th><th>Platform</th><th>Rule(s)</th><th>Type</th><th>Risk</th><th>CAB Status</th><th>FS Ticket</th></tr></thead>
          <tbody>
            ${[...periodChanges].sort((a, b) => new Date(a.createdAt!).getTime() - new Date(b.createdAt!).getTime()).map((ch) => `
              <tr>
                <td class="mono">${escapeHtml(ch.crNumber || '—')}</td>
                <td style="white-space:nowrap;">${fmtDate(ch.createdAt)}</td>
                <td>${escapeHtml(ch.platform || '—')}</td>
                <td class="mono">${escapeHtml(ch.ruleIds || '—')}</td>
                <td>${escapeHtml(ch.changeType || '—')}</td>
                <td>${escapeHtml(ch.risk || '—')}</td>
                <td>${escapeHtml(ch.cabStatus || '—')}</td>
                <td class="mono">${escapeHtml(ch.fsTicket || '—')}</td>
              </tr>`).join('')}
          </tbody>
        </table>`)}
    </div>

    ${reportAttestation(now, 'security control evidence for SOC 2 Trust Services Criteria CC6.1, CC6.6, CC7.2, and CC8.1 during the specified reporting period', userEmail)}
    <div style="margin-top:24px;font-size:11px;color:var(--hh-text-light);text-align:center;">
      End of SOC 2 Evidence Report · Hummingbird Healthcare · ${year} Q${quarter}
    </div>`
}

/* ---------------- 3. HIPAA Technical Safeguards ---------------- */

function buildHipaaReport(year: number, quarter: number, now: Date, ctx: ReportCtx): string {
  const { data, idData, userEmail } = ctx
  const { start, end } = quarterBounds(year, quarter)
  const periodReviews = data.reviews.filter((r) => inPeriod(r.createdAt, start, end))
  const periodFindings = data.findings.filter((f) => inPeriod(f.createdAt, start, end))
  const resolvedInPeriod = data.findings.filter((f) => f.status === 'Resolved' && f.updatedAt && inPeriod(f.updatedAt, start, end))
  const idRoleReviews = (idData.roleReviews || []).filter((r) => inPeriod(r.createdAt, start, end))
  const privilegedRoles = (idData.directoryRoles || []).filter((r) => r.isPrivileged)

  return `
    ${reportHeader(`HIPAA Technical Safeguards — ${year} Q${quarter}`, 'Evidence of compliance with HIPAA Security Rule Technical Safeguard requirements.', year, quarter, now, ['HIPAA §164.312(a)', '§164.312(b)', '§164.312(e)'], userEmail)}
    <p>This report documents technical safeguard controls implemented and reviewed during ${year} Q${quarter}
    in accordance with 45 CFR §164.312. It covers access controls, audit controls, and
    transmission security as they apply to systems that create, receive, maintain, or transmit
    Electronic Protected Health Information (ePHI).</p>

    <div class="fe-report-section">
      <h2>§164.312(a)(1) — Access Control</h2>
      <p><em>Implement technical policies and procedures for electronic information systems that
      maintain ePHI to allow access only to those persons or software programs that have been
      granted access rights as specified in §164.308(a)(4).</em></p>
      ${controlBlock('§164.312(a)(1)', 'Firewall Rule Compliance', 'Network access to ePHI systems is governed by firewall rules reviewed for least-privilege and documented below.', complianceBreakdownTable(data.rules))}
      ${controlBlock('§164.312(a)(2)(i)', 'Unique User Identification — Privileged Role Review', 'Privileged Entra ID directory roles with access to ePHI systems were reviewed during the period.',
        privilegedRoles.length === 0 ? '<div class="fe-report-empty">No privileged directory roles synced.</div>' : `
        <table class="hh-table">
          <thead><tr><th>Role</th><th style="text-align:right;">Members</th><th>Last Reviewed</th></tr></thead>
          <tbody>
            ${privilegedRoles.map((role) => {
              const lastReview = [...(idData.roleReviews || [])].filter((r) => r.assignmentId === role.roleId || r.roleName === role.roleName).sort((a, b) => new Date(b.createdAt!).getTime() - new Date(a.createdAt!).getTime())[0]
              return `<tr>
                <td>${escapeHtml(role.roleName || '—')}</td>
                <td style="text-align:right;">${role.memberCount || 0}</td>
                <td>${lastReview ? fmtDate(lastReview.createdAt) : '<span style="color:var(--hh-danger);">Never reviewed</span>'}</td>
              </tr>`
            }).join('')}
          </tbody>
        </table>`)}
      ${controlBlock('§164.312(a)(2)(iv)', 'Encryption / Decryption — Transmission Rules', 'Rules governing encrypted transmission to/from ePHI systems (HTTPS/TLS ports 443, 8443).',
        (() => {
          const tlsRules = data.rules.filter((r) => (r.destPort || r.sourcePort || '').toString().includes('443'))
          return tlsRules.length === 0 ? '<div class="fe-report-empty">No TLS-related rules identified.</div>' : `
            <table class="hh-table">
              <thead><tr><th>Rule ID</th><th>Name</th><th>Platform</th><th>Direction</th><th>Port(s)</th><th>Action</th><th>Compliance</th></tr></thead>
              <tbody>
                ${tlsRules.map((r) => `<tr>
                  <td class="mono">${escapeHtml(r.ruleId || '—')}</td>
                  <td>${escapeHtml(r.name || '—')}</td>
                  <td>${escapeHtml(r.platform || '—')}</td>
                  <td>${escapeHtml(r.direction || '—')}</td>
                  <td class="mono">${escapeHtml(r.destPort || r.sourcePort || '—')}</td>
                  <td>${escapeHtml(r.action || '—')}</td>
                  <td>${escapeHtml(r.compliance || '—')}</td>
                </tr>`).join('')}
              </tbody>
            </table>`
        })())}
    </div>

    <div class="fe-report-section">
      <h2>§164.312(b) — Audit Controls</h2>
      <p><em>Implement hardware, software, and/or procedural mechanisms that record and examine
      activity in information systems that contain or use ePHI.</em></p>
      ${controlBlock('§164.312(b).1', 'Review Activity Log', `${periodReviews.length} firewall rule review(s) recorded during the period with full reviewer attribution.`,
        periodReviews.length === 0 ? '<div class="fe-report-empty">No reviews in period.</div>' : `
        <table class="hh-table">
          <thead><tr><th>Date</th><th>Reviewer</th><th>Platform</th><th>Rule</th><th>Outcome</th><th>Conclusion</th></tr></thead>
          <tbody>
            ${[...periodReviews].sort((a, b) => new Date(a.createdAt!).getTime() - new Date(b.createdAt!).getTime()).map((rv) => `<tr>
              <td style="white-space:nowrap;">${fmtDate(rv.createdAt)}</td>
              <td>${escapeHtml(rv.createdBy || '—')}</td>
              <td>${escapeHtml(rv.platform || '—')}</td>
              <td class="mono">${escapeHtml(rv.ruleId || '—')}</td>
              <td><strong>${escapeHtml(rv.outcome || '—')}</strong></td>
              <td>${escapeHtml(rv.conclusion || '—')}</td>
            </tr>`).join('')}
          </tbody>
        </table>`)}
      ${controlBlock('§164.312(b).2', 'Audit Findings & Remediation', `${periodFindings.length} finding(s) raised. ${resolvedInPeriod.length} resolved. Avg MTTR: ${mttrCalc(resolvedInPeriod)} days.`,
        periodFindings.length === 0 ? '<div class="fe-report-empty">No findings in period.</div>' : `
        <table class="hh-table">
          <thead><tr><th>Finding ID</th><th>Opened</th><th>Risk</th><th>Status</th><th>Description</th><th>Recommendation</th></tr></thead>
          <tbody>
            ${[...periodFindings].sort((a, b) => riskOrder(b.risk) - riskOrder(a.risk)).map((f) => `<tr>
              <td class="mono">${escapeHtml(f.findingId || '—')}</td>
              <td style="white-space:nowrap;">${fmtDate(f.createdAt)}</td>
              <td>${escapeHtml(f.risk || '—')}</td>
              <td>${escapeHtml(f.status || '—')}</td>
              <td>${trunc(f.description, 80)}</td>
              <td>${trunc(f.recommendation, 80)}</td>
            </tr>`).join('')}
          </tbody>
        </table>`)}
      ${controlBlock('§164.312(b).3', 'Identity Access Audit', `${idRoleReviews.length} Azure role assignment / directory role review(s) recorded during the period.`,
        idRoleReviews.length === 0 ? '<div class="fe-report-empty">No identity role reviews in period.</div>' : `
        <table class="hh-table">
          <thead><tr><th>Date</th><th>Reviewer</th><th>Principal / Role</th><th>Action</th></tr></thead>
          <tbody>
            ${[...idRoleReviews].sort((a, b) => new Date(a.createdAt!).getTime() - new Date(b.createdAt!).getTime()).map((r) => `<tr>
              <td style="white-space:nowrap;">${fmtDate(r.createdAt)}</td>
              <td>${escapeHtml(r.createdBy || '—')}</td>
              <td>${escapeHtml(r.principalName || r.roleName || '—')}</td>
              <td>${escapeHtml(r.action || '—')}</td>
            </tr>`).join('')}
          </tbody>
        </table>`)}
    </div>

    <div class="fe-report-section">
      <h2>§164.312(e)(1) — Transmission Security</h2>
      <p><em>Implement technical security measures to guard against unauthorized access to ePHI
      that is being transmitted over an electronic communications network.</em></p>
      ${controlBlock('§164.312(e)(1)', 'Network Security Controls — All Rules', 'Complete firewall rule set governing transmission of ePHI across network boundaries.', complianceBreakdownTable(data.rules))}
    </div>

    ${reportAttestation(now, 'HIPAA Technical Safeguard control evidence under 45 CFR §164.312 during the specified reporting period', userEmail)}
    <div style="margin-top:24px;font-size:11px;color:var(--hh-text-light);text-align:center;">
      End of HIPAA Technical Safeguards Report · Hummingbird Healthcare · ${year} Q${quarter}
    </div>`
}

/* ---------------- 4. Firewall Rule Inventory ---------------- */

function buildInventoryReport(now: Date, ctx: ReportCtx): string {
  const { data, userEmail } = ctx
  const byPlatform: Record<string, RRule[]> = {}
  for (const r of data.rules) {
    const p = r.platform || '—'
    byPlatform[p] = byPlatform[p] || []
    byPlatform[p].push(r)
  }
  const reviewMap: Record<string, RReview> = {}
  for (const rv of data.reviews) {
    const k = rv.ruleInternalId || ''
    if (!reviewMap[k] || new Date(rv.createdAt!).getTime() > new Date(reviewMap[k].createdAt!).getTime()) reviewMap[k] = rv
  }

  return `
    ${reportHeader('Firewall Rule Inventory', 'Current-state snapshot of all firewall rules across all platforms.', null, null, now, ['SOC 2 CC6.6', 'HIPAA §164.312(a)(1)'], userEmail)}
    <p>Point-in-time inventory of every firewall rule under management. Use this report as the
    authoritative record of network access controls for audit evidence, internal review, and
    regulatory reference. Rules are grouped by platform.</p>

    <div class="fe-report-section">
      <h2>Compliance Summary</h2>
      ${complianceBreakdownTable(data.rules)}
    </div>

    ${Object.entries(byPlatform).map(([platform, rules]) => `
      <div class="fe-report-section">
        <h2>${escapeHtml(platform)} <span style="font-size:14px;font-weight:400;color:var(--hh-text-light);">(${rules.length} rules)</span></h2>
        <table class="hh-table">
          <thead><tr><th>Rule ID</th><th>Name</th><th>Dir</th><th>Proto</th><th>Source</th><th>Destination</th><th>Port</th><th>Action</th><th>Compliance</th><th>Owner</th><th>Last Review</th></tr></thead>
          <tbody>
            ${rules.map((r) => {
              const lastRev = reviewMap[r.id || '']
              return `<tr>
                <td class="mono">${escapeHtml(r.ruleId || '—')}</td>
                <td>${escapeHtml(r.name || '—')}</td>
                <td>${escapeHtml(r.direction || '—')}</td>
                <td>${escapeHtml(r.protocol || '—')}</td>
                <td style="max-width:140px;overflow:hidden;text-overflow:ellipsis;" title="${escapeHtml(r.source || '')}">${trunc(r.source || 'Any', 40)}</td>
                <td style="max-width:140px;overflow:hidden;text-overflow:ellipsis;" title="${escapeHtml(r.destination || '')}">${trunc(r.destination || 'Any', 40)}</td>
                <td class="mono">${escapeHtml(r.destPort || r.sourcePort || '—')}</td>
                <td><strong>${escapeHtml(r.action || '—')}</strong></td>
                <td>${escapeHtml(r.compliance || 'Needs Review')}</td>
                <td>${escapeHtml(r.owner || '—')}</td>
                <td style="white-space:nowrap;">${lastRev ? fmtDate(lastRev.createdAt) : '—'}</td>
              </tr>`
            }).join('')}
          </tbody>
        </table>
      </div>`).join('')}

    ${reportAttestation(now, 'the current-state firewall rule inventory as recorded in the FeatherEdge system', userEmail)}
    <div style="margin-top:24px;font-size:11px;color:var(--hh-text-light);text-align:center;">
      End of Firewall Rule Inventory · Hummingbird Healthcare · Generated ${fmtDate(now.toISOString())}
    </div>`
}

/* ---------------- 5. Identity Access Review ---------------- */

function buildIdentityReport(year: number, quarter: number, now: Date, ctx: ReportCtx): string {
  const { idData, userEmail } = ctx
  const { start, end } = quarterBounds(year, quarter)
  const periodGroupReviews = (idData.reviews || []).filter((r) => inPeriod(r.createdAt, start, end))
  const periodRoleReviews = (idData.roleReviews || []).filter((r) => inPeriod(r.createdAt, start, end))
  const periodIdFindings = (idData.findings || []).filter((f) => inPeriod(f.createdAt, start, end))
  const totalGroups = (idData.groups || []).length
  const reviewedGroups = new Set(periodGroupReviews.map((r) => r.groupId)).size
  const totalRoles = (idData.roles || []).length
  const reviewedRoles = new Set(periodRoleReviews.filter((r) => r.assignmentId).map((r) => r.assignmentId)).size
  const privilegedDirRoles = (idData.directoryRoles || []).filter((r) => r.isPrivileged)

  return `
    ${reportHeader(`Identity Access Review — ${year} Q${quarter}`, 'Group membership, Azure role assignments, and Entra directory role review evidence.', year, quarter, now, ['SOC 2 CC6.1', 'HIPAA §164.312(a)(2)'], userEmail)}
    <p>This report documents identity and access management review activity during ${year} Q${quarter}.
    It covers Azure AD group membership reviews, Azure RBAC role assignment reviews, and
    Entra ID privileged directory role reviews.</p>

    <div class="fe-report-section">
      <h2>Period Summary</h2>
      <div class="fe-report-stats">
        <div class="fe-report-stat"><div class="fe-report-stat-label">Group Reviews</div><div class="fe-report-stat-value">${periodGroupReviews.length}</div></div>
        <div class="fe-report-stat"><div class="fe-report-stat-label">Groups Touched</div><div class="fe-report-stat-value">${reviewedGroups}</div></div>
        <div class="fe-report-stat"><div class="fe-report-stat-label">Role Reviews</div><div class="fe-report-stat-value">${periodRoleReviews.length}</div></div>
        <div class="fe-report-stat"><div class="fe-report-stat-label">Findings</div><div class="fe-report-stat-value">${periodIdFindings.length}</div></div>
      </div>
    </div>

    <div class="fe-report-section">
      <h2>Group Membership Reviews</h2>
      <p>${reviewedGroups} of ${totalGroups} groups had member reviews during the period.</p>
      ${periodGroupReviews.length === 0 ? '<div class="fe-report-empty">No group reviews in period.</div>' : `
        <table class="hh-table">
          <thead><tr><th>Date</th><th>Reviewer</th><th>Group</th><th>Member</th><th>Outcome</th></tr></thead>
          <tbody>
            ${[...periodGroupReviews].sort((a, b) => new Date(a.createdAt!).getTime() - new Date(b.createdAt!).getTime()).map((r) => `<tr>
              <td style="white-space:nowrap;">${fmtDate(r.createdAt)}</td>
              <td>${escapeHtml(r.createdBy || '—')}</td>
              <td>${escapeHtml(r.groupName || r.groupId || '—')}</td>
              <td>${escapeHtml(r.memberName || '—')}</td>
              <td>${escapeHtml(r.outcome || '—')}</td>
            </tr>`).join('')}
          </tbody>
        </table>`}
    </div>

    <div class="fe-report-section">
      <h2>Azure Role Assignment Reviews</h2>
      <p>${reviewedRoles} assignment(s) reviewed of ${totalRoles} total assignments on record.</p>
      ${periodRoleReviews.filter((r) => !r.action?.includes('Directory')).length === 0 ? '<div class="fe-report-empty">No ARM role reviews in period.</div>' : `
        <table class="hh-table">
          <thead><tr><th>Date</th><th>Reviewer</th><th>Principal</th><th>Role</th><th>Scope</th><th>Action</th></tr></thead>
          <tbody>
            ${periodRoleReviews.filter((r) => !r.action?.includes('Directory')).sort((a, b) => new Date(a.createdAt!).getTime() - new Date(b.createdAt!).getTime()).map((r) => `<tr>
              <td style="white-space:nowrap;">${fmtDate(r.createdAt)}</td>
              <td>${escapeHtml(r.createdBy || '—')}</td>
              <td>${escapeHtml(r.principalName || '—')}</td>
              <td>${escapeHtml(r.roleName || '—')}</td>
              <td>${escapeHtml(r.scopeLevel || '—')}</td>
              <td>${escapeHtml(r.action || '—')}</td>
            </tr>`).join('')}
          </tbody>
        </table>`}
    </div>

    <div class="fe-report-section">
      <h2>Privileged Directory Roles</h2>
      <p>Entra ID privileged roles (Global Admin, Security Admin, etc.) — member counts and review status.</p>
      ${privilegedDirRoles.length === 0 ? '<div class="fe-report-empty">No privileged directory roles synced. Run Azure Roles sync from Identity Audit.</div>' : `
        <table class="hh-table">
          <thead><tr><th>Role</th><th style="text-align:right;">Members</th><th>Last Review</th><th>Action</th></tr></thead>
          <tbody>
            ${privilegedDirRoles.map((role) => {
              const lastReview = [...(idData.roleReviews || [])].filter((r) => r.roleName === role.roleName).sort((a, b) => new Date(b.createdAt!).getTime() - new Date(a.createdAt!).getTime())[0]
              return `<tr>
                <td>${escapeHtml(role.roleName || '—')}</td>
                <td style="text-align:right;">${role.memberCount || 0}</td>
                <td>${lastReview ? fmtDate(lastReview.createdAt) : '<span style="color:var(--hh-danger);">Never reviewed</span>'}</td>
                <td>${lastReview ? escapeHtml(lastReview.action || '—') : '—'}</td>
              </tr>`
            }).join('')}
          </tbody>
        </table>`}
    </div>

    ${periodIdFindings.length > 0 ? `
      <div class="fe-report-section">
        <h2>Identity Findings Raised</h2>
        <table class="hh-table">
          <thead><tr><th>Finding ID</th><th>Opened</th><th>Risk</th><th>Status</th><th>Description</th></tr></thead>
          <tbody>
            ${[...periodIdFindings].sort((a, b) => riskOrder(b.risk) - riskOrder(a.risk)).map((f) => `<tr>
              <td class="mono">${escapeHtml(f.findingId || f.id || '—')}</td>
              <td style="white-space:nowrap;">${fmtDate(f.createdAt)}</td>
              <td>${escapeHtml(f.risk || '—')}</td>
              <td>${escapeHtml(f.status || '—')}</td>
              <td>${trunc(f.description, 120)}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>` : ''}

    ${reportAttestation(now, 'identity access review activity including group membership reviews, Azure role assignment reviews, and Entra directory role reviews during the specified reporting period', userEmail)}
    <div style="margin-top:24px;font-size:11px;color:var(--hh-text-light);text-align:center;">
      End of Identity Access Review · Hummingbird Healthcare · ${year} Q${quarter}
    </div>`
}

/* ---------------- 6. Exception & Non-Compliant Rules ---------------- */

function buildExceptionReport(now: Date, ctx: ReportCtx): string {
  const { data, userEmail } = ctx
  const exceptions = data.rules.filter((r) => r.compliance === 'Exception Approved')
  const nonCompliant = data.rules.filter((r) => r.compliance === 'Non-Compliant')
  const needsReview = data.rules.filter((r) => !r.compliance || r.compliance === 'Needs Review')
  const openFindings = data.findings.filter((f) => f.status !== 'Resolved' && f.status !== 'Risk Accepted')
  const reviewMap: Record<string, RReview> = {}
  for (const rv of data.reviews) {
    const k = rv.ruleInternalId || ''
    if (!reviewMap[k] || new Date(rv.createdAt!).getTime() > new Date(reviewMap[k].createdAt!).getTime()) reviewMap[k] = rv
  }

  const ruleRow = (r: RRule) => {
    const lastRev = reviewMap[r.id || '']
    return `<tr>
      <td class="mono">${escapeHtml(r.ruleId || '—')}</td>
      <td>${escapeHtml(r.name || '—')}</td>
      <td>${escapeHtml(r.platform || '—')}</td>
      <td>${escapeHtml(r.action || '—')}</td>
      <td>${escapeHtml(r.owner || '—')}</td>
      <td style="max-width:200px;">${trunc(r.justification, 100)}</td>
      <td style="white-space:nowrap;">${lastRev ? fmtDate(lastRev.createdAt) : '—'}</td>
    </tr>`
  }

  return `
    ${reportHeader('Exception & Non-Compliant Rule Report', 'All rules requiring remediation or formal exception approval, plus open findings.', null, null, now, ['SOC 2 CC6.6', 'HIPAA §164.312(a)(1)'], userEmail)}
    <p>This report identifies firewall rules that are not in a Compliant state, and all open
    audit findings. Use this as the remediation backlog and exception register for audit purposes.</p>

    <div class="fe-report-section">
      <h2>Summary</h2>
      <div class="fe-report-stats">
        <div class="fe-report-stat"><div class="fe-report-stat-label">Exceptions Approved</div><div class="fe-report-stat-value">${exceptions.length}</div></div>
        <div class="fe-report-stat"><div class="fe-report-stat-label">Non-Compliant</div><div class="fe-report-stat-value" style="color:var(--hh-danger);">${nonCompliant.length}</div></div>
        <div class="fe-report-stat"><div class="fe-report-stat-label">Needs Review</div><div class="fe-report-stat-value" style="color:#d97706;">${needsReview.length}</div></div>
        <div class="fe-report-stat"><div class="fe-report-stat-label">Open Findings</div><div class="fe-report-stat-value" style="color:var(--hh-danger);">${openFindings.length}</div></div>
      </div>
    </div>

    ${exceptions.length > 0 ? `
      <div class="fe-report-section">
        <h2>Exception Approved Rules</h2>
        <p>These rules deviate from standard compliance requirements and have been formally excepted. Justification must be documented and exceptions re-reviewed periodically.</p>
        <table class="hh-table">
          <thead><tr><th>Rule ID</th><th>Name</th><th>Platform</th><th>Action</th><th>Owner</th><th>Justification</th><th>Last Review</th></tr></thead>
          <tbody>${exceptions.map(ruleRow).join('')}</tbody>
        </table>
      </div>` : ''}

    ${nonCompliant.length > 0 ? `
      <div class="fe-report-section">
        <h2>Non-Compliant Rules</h2>
        <p>These rules are marked Non-Compliant and require remediation or formal exception approval. Each should have a linked finding or change request.</p>
        <table class="hh-table">
          <thead><tr><th>Rule ID</th><th>Name</th><th>Platform</th><th>Action</th><th>Owner</th><th>Notes</th><th>Last Review</th></tr></thead>
          <tbody>${nonCompliant.map(ruleRow).join('')}</tbody>
        </table>
      </div>` : '<div class="fe-report-section"><h2>Non-Compliant Rules</h2><div class="fe-report-empty">No non-compliant rules. ✅</div></div>'}

    <div class="fe-report-section">
      <h2>Open Audit Findings</h2>
      <p>${openFindings.length} finding(s) remain unresolved. Sorted by risk level descending.</p>
      ${openFindings.length === 0 ? '<div class="fe-report-empty">No open findings. ✅</div>' : `
        <table class="hh-table">
          <thead><tr><th>Finding ID</th><th>Age (days)</th><th>Platform</th><th>Rule</th><th>Risk</th><th>Status</th><th>Description</th><th>Recommendation</th></tr></thead>
          <tbody>
            ${[...openFindings].sort((a, b) => riskOrder(b.risk) - riskOrder(a.risk)).map((f) => {
              const age = f.createdAt ? Math.floor((Date.now() - new Date(f.createdAt).getTime()) / 864e5) : '—'
              return `<tr>
                <td class="mono">${escapeHtml(f.findingId || '—')}</td>
                <td style="text-align:right;">${age}</td>
                <td>${escapeHtml(f.platform || '—')}</td>
                <td class="mono">${escapeHtml(f.ruleId || '—')}</td>
                <td>${escapeHtml(f.risk || '—')}</td>
                <td>${escapeHtml(f.status || '—')}</td>
                <td>${trunc(f.description, 100)}</td>
                <td>${trunc(f.recommendation, 80)}</td>
              </tr>`
            }).join('')}
          </tbody>
        </table>`}
    </div>

    ${needsReview.length > 0 ? `
      <div class="fe-report-section">
        <h2>Rules Awaiting Review</h2>
        <p>${needsReview.length} rule(s) have never been reviewed or are pending first review.</p>
        <table class="hh-table">
          <thead><tr><th>Rule ID</th><th>Name</th><th>Platform</th><th>Direction</th><th>Action</th><th>Source</th><th>Destination</th></tr></thead>
          <tbody>
            ${needsReview.map((r) => `<tr>
              <td class="mono">${escapeHtml(r.ruleId || '—')}</td>
              <td>${escapeHtml(r.name || '—')}</td>
              <td>${escapeHtml(r.platform || '—')}</td>
              <td>${escapeHtml(r.direction || '—')}</td>
              <td>${escapeHtml(r.action || '—')}</td>
              <td style="max-width:120px;overflow:hidden;text-overflow:ellipsis;">${escapeHtml((r.source || 'Any').slice(0, 50))}</td>
              <td style="max-width:120px;overflow:hidden;text-overflow:ellipsis;">${escapeHtml((r.destination || 'Any').slice(0, 50))}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>` : ''}

    ${reportAttestation(now, 'the exception register, non-compliant rule inventory, and open finding backlog as recorded in the FeatherEdge system', userEmail)}
    <div style="margin-top:24px;font-size:11px;color:var(--hh-text-light);text-align:center;">
      End of Exception Report · Hummingbird Healthcare · Generated ${fmtDate(now.toISOString())}
    </div>`
}

/* ---------------- dispatcher ---------------- */

export function buildReport(reportType: string, year: number, quarter: number, now: Date, ctx: ReportCtx): string {
  switch (reportType) {
    case 'quarterly': return buildQuarterlyReport(year, quarter, now, ctx)
    case 'soc2': return buildSoc2Report(year, quarter, now, ctx)
    case 'hipaa': return buildHipaaReport(year, quarter, now, ctx)
    case 'inventory': return buildInventoryReport(now, ctx)
    case 'identity': return buildIdentityReport(year, quarter, now, ctx)
    case 'exceptions': return buildExceptionReport(now, ctx)
    default: return buildQuarterlyReport(year, quarter, now, ctx)
  }
}
