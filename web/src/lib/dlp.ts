/**
 * DLP Audit domain model + helpers, ported from index.html.
 * Blobs: dlp-data.json (policies/findings/reviews/sync), purview-labels.json
 * (sensitivity labels + Purview import), genai-audit-queue.json (primary GenAI
 * queue), genai-manual-import.json (XLSX manual import). GenAI-first layout.
 */
import { useBlob } from './hooks'
import { downloadCsv, csvDate, type ExportScope } from './csv'

export const DLP_BLOB = 'dlp-data.json'
export const IP_BLOB = 'purview-labels.json'
export const GQ_BLOB = 'genai-audit-queue.json'
export const PA_BLOB = 'genai-manual-import.json'

/* ================= dlp-data.json ================= */

export type DlpCompliance = 'Compliant' | 'Needs Review' | 'Exception Approved' | 'Stale' | string

export interface DlpPolicy {
  id: string
  ruleId?: string
  name: string
  dlpEngines?: string
  cloudApps?: string
  action?: string
  severity?: string
  state?: string
  notes?: string
  compliance?: DlpCompliance
  justification?: string
  extraNotes?: string
  pendingRemoval?: boolean
  lastSyncedAt?: string
  staleSince?: string
  lastReviewedAt?: string
  lastReviewedBy?: string
  createdAt?: string
  createdBy?: string
  updatedAt?: string
  updatedBy?: string
}

export interface DlpFinding {
  id: string
  findingId?: string
  policyId?: string
  policyName?: string
  risk?: string
  status?: string
  description?: string
  recommendation?: string
  ticketId?: string | number
  ticketUrl?: string
  ticketStatus?: string
  resolvedAt?: string
  createdAt?: string
  createdBy?: string
  updatedAt?: string
  updatedBy?: string
}

export interface DlpReview {
  id: string
  policyId?: string
  policyName?: string
  outcome?: string
  conclusion?: string
  notes?: string
  createdAt?: string
  createdBy?: string
}

export interface DlpSyncEntry {
  id?: string
  source?: string
  runAt: string
  added?: number
  updated?: number
  stale?: number
  triggeredBy?: string
  errors?: number
}

export interface DlpConfig {
  nextFindingNumber?: number
}

export interface DlpData {
  policies: DlpPolicy[]
  findings: DlpFinding[]
  reviews: DlpReview[]
  syncHistory: DlpSyncEntry[]
  config: DlpConfig
}

export const emptyDlpData = (): DlpData => ({
  policies: [],
  findings: [],
  reviews: [],
  syncHistory: [],
  config: { nextFindingNumber: 1 },
})

function normalizeDlp(d: DlpData | null | undefined): DlpData {
  if (!d || d.policies === undefined) return emptyDlpData()
  return {
    policies: d.policies || [],
    findings: d.findings || [],
    reviews: d.reviews || [],
    syncHistory: d.syncHistory || [],
    config: d.config || { nextFindingNumber: 1 },
  }
}

export function useDlpData() {
  const q = useBlob<DlpData>(DLP_BLOB)
  return { ...q, data: normalizeDlp(q.data) }
}

/* ================= purview-labels.json ================= */

export interface SensitivityLabel {
  name: string
  sensitivity?: number | null
  description?: string
  tooltip?: string
  parent?: string
  color?: string
  isActive?: boolean
}

export interface IpImported {
  labels?: unknown
  labelPolicies?: unknown
  autoLabelPolicies?: unknown
  autoLabelRules?: unknown
  importedAt?: string
  importedBy?: string
}

export interface IpData {
  labels: SensitivityLabel[]
  imported: IpImported | null
  syncHistory: { runAt: string }[]
}

export const emptyIpData = (): IpData => ({ labels: [], imported: null, syncHistory: [] })

function normalizeIp(d: IpData | null | undefined): IpData {
  if (!d || d.labels === undefined) return emptyIpData()
  return { labels: d.labels || [], imported: d.imported || null, syncHistory: d.syncHistory || [] }
}

export function useIpData() {
  const q = useBlob<IpData>(IP_BLOB)
  return { ...q, data: normalizeIp(q.data) }
}

export const IP_EXPORT_SCRIPT = `# Security & Compliance PowerShell — run after: Connect-IPPSSession
$out = [ordered]@{
  exportedAt        = (Get-Date).ToString("o")
  labels            = Get-Label | Select Name,DisplayName,Priority,Disabled,ParentLabelDisplayName,EncryptionEnabled
  labelPolicies     = Get-LabelPolicy | Select Name,Enabled,Mode,Labels
  autoLabelPolicies = Get-AutoSensitivityLabelPolicy | Select Name,Mode,ApplySensitivityLabel,Enabled,Workload
  autoLabelRules    = Get-AutoSensitivityLabelRule | Select Name,Policy,Disabled
}
$out | ConvertTo-Json -Depth 6 | Out-File purview-export.json
# then upload purview-export.json on this page`

/* ================= genai queue + manual import ================= */

export interface Disposition {
  status: string
  by?: string
  at?: string
  note?: string
}

/** Fields exist in both OneAPI camelCase (queue) and XLSX snake_case (manual). */
export interface GenAiRecord {
  id: string
  record_id?: string
  disposition: Disposition
  priority_score?: number
  // camelCase (primary queue)
  userName?: string
  departmentName?: string
  application?: string
  applicationStatus?: string
  promptClassification?: string
  dlpEngine?: string | string[]
  logTimestamp?: string
  // snake_case (manual import)
  user?: string
  department?: string
  app_name?: string
  app_class?: string
  app_status?: string
  prompt_classification?: string
  dlp_engine?: string
  dlp_dictionaries?: string
  logged_time?: string
  location?: string
  url_category?: string
  action?: string
  risk_index?: number
  sent_bytes?: number
  received_bytes?: number
  total_bytes?: number
  severity?: string
  other_dlp_rules?: string
  prompt_present?: boolean
  importedAt?: string
  importedBy?: string
}

export interface GenAiData {
  records: GenAiRecord[]
  syncHistory: GenAiSyncEntry[]
  config: Record<string, unknown>
}

export interface GenAiSyncEntry {
  id?: string
  source?: string
  runAt: string
  added?: number
  updated?: number
  skipped?: number
  importedBy?: string
}

export const emptyGenAiData = (): GenAiData => ({ records: [], syncHistory: [], config: {} })

function normalizeGenAi(d: GenAiData | null | undefined): GenAiData {
  if (!d || d.records === undefined) return emptyGenAiData()
  return { records: d.records || [], syncHistory: d.syncHistory || [], config: d.config || {} }
}

export function useGqData() {
  const q = useBlob<GenAiData>(GQ_BLOB)
  return { ...q, data: normalizeGenAi(q.data) }
}

export function usePaData() {
  const q = useBlob<GenAiData>(PA_BLOB)
  return { ...q, data: normalizeGenAi(q.data) }
}

/* ================= display helpers ================= */

export function fmtDate(iso?: string | null): string {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleDateString()
  } catch {
    return iso
  }
}

export function fmtDateTime(iso?: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (isNaN(d.getTime())) return '—'
  return d.toLocaleString()
}

export function dlpComplianceBadge(c?: string): { cls: string; label: string } {
  if (c === 'Compliant') return { cls: 'hh-badge-success', label: 'Compliant' }
  if (c === 'Needs Review') return { cls: 'hh-badge-warning', label: 'Needs Review' }
  if (c === 'Exception Approved') return { cls: 'hh-badge-info', label: 'Exception' }
  if (c === 'Stale') return { cls: 'hh-badge-neutral', label: '⚠ Stale' }
  return { cls: 'hh-badge-neutral', label: c || '—' }
}

export function dlpActionBadge(a?: string): { cls: string; label: string } {
  if (a === 'Block') return { cls: 'hh-badge-danger', label: 'Block' }
  if (a === 'Quarantine') return { cls: 'hh-badge-warning', label: 'Quarantine' }
  if (a === 'Coach') return { cls: 'hh-badge-info', label: 'Coach' }
  return { cls: 'hh-badge-neutral', label: 'Allow' }
}

const SEVERITY_MAP: Record<string, string> = {
  Critical: 'hh-badge-danger',
  High: 'hh-badge-danger',
  Medium: 'hh-badge-warning',
  Low: 'hh-badge-info',
  Info: 'hh-badge-neutral',
}
export function dlpSeverityBadge(s?: string): { cls: string; label: string } {
  return { cls: SEVERITY_MAP[s || ''] || 'hh-badge-neutral', label: s || '—' }
}

export function dispositionBadge(s?: string): { cls: string; label: string } {
  const map: Record<string, string> = {
    new: 'hh-badge-warning',
    reviewed: 'hh-badge-success',
    flagged: 'hh-badge-danger',
    escalated: 'hh-badge-danger',
  }
  return { cls: map[s || ''] || 'hh-badge-neutral', label: s || 'new' }
}

export function classBadge(c?: string): { cls: string; label: string } | null {
  if (!c || c.toLowerCase() === 'none') return null
  const low = c.toLowerCase()
  if (low.includes('phi') || low.includes('pii')) return { cls: 'hh-badge-danger', label: c }
  return { cls: 'hh-badge-warning', label: c }
}

export function appStatusBadge(s?: string): { cls: string; label: string } {
  const low = (s || '').toLowerCase()
  if (low.includes('unsanctioned')) return { cls: 'hh-badge-danger', label: s || '' }
  if (low.includes('sanctioned')) return { cls: 'hh-badge-success', label: s || '' }
  return { cls: 'hh-badge-neutral', label: s || '—' }
}

/* ================= review cadence + status ================= */

const CADENCE_KEY = 'fe_review_cadence'
const REVIEW_CADENCE_DEFAULT = 90
const REVIEW_DUE_SOON_DAYS = 14

export function getReviewCadence(): number {
  const v = parseInt(localStorage.getItem(CADENCE_KEY) || '', 10)
  return v && v > 0 ? v : REVIEW_CADENCE_DEFAULT
}
export function setReviewCadence(days: number) {
  if (!days || days < 1) return
  localStorage.setItem(CADENCE_KEY, String(days))
}

export interface ReviewStatus {
  state: 'never' | 'overdue' | 'due-soon' | 'current'
  label: string
  cls: string
  overdueDays: number | null
  dueDate: string | null
}

export function reviewStatus(lastReviewedAt?: string | null, cadenceDays?: number): ReviewStatus {
  const cadence = cadenceDays || getReviewCadence()
  const dueSoonWin = Math.min(REVIEW_DUE_SOON_DAYS, Math.max(3, Math.round(cadence * 0.25)))
  if (!lastReviewedAt)
    return { state: 'never', label: 'Never reviewed', cls: 'hh-badge-danger', overdueDays: null, dueDate: null }
  const last = new Date(lastReviewedAt).getTime()
  if (isNaN(last))
    return { state: 'never', label: 'Never reviewed', cls: 'hh-badge-danger', overdueDays: null, dueDate: null }
  const due = last + cadence * 86400000
  const now = Date.now()
  const daysToDue = Math.floor((due - now) / 86400000)
  if (now > due)
    return {
      state: 'overdue',
      label: `Overdue ${Math.abs(daysToDue)}d`,
      cls: 'hh-badge-danger',
      overdueDays: Math.abs(daysToDue),
      dueDate: new Date(due).toISOString(),
    }
  if (daysToDue <= dueSoonWin)
    return { state: 'due-soon', label: `Due ${daysToDue}d`, cls: 'hh-badge-warning', overdueDays: 0, dueDate: new Date(due).toISOString() }
  return { state: 'current', label: 'Current', cls: 'hh-badge-success', overdueDays: 0, dueDate: new Date(due).toISOString() }
}

/* ================= finding SLA ================= */

export const FINDING_SLA_DAYS: Record<string, number> = { Critical: 7, High: 30, Medium: 60, Low: 90 }

export interface SlaStatus {
  state: 'closed' | 'overdue' | 'due-soon' | 'ok'
  days?: number
  overdueDays?: number
}

export function findingSlaStatus(f: DlpFinding): SlaStatus {
  const open = f.status === 'Open' || f.status === 'In Progress'
  if (!open) return { state: 'closed' }
  const sla = FINDING_SLA_DAYS[f.risk || ''] || 90
  const due = new Date(f.createdAt || Date.now()).getTime() + sla * 86400000
  const days = Math.floor((due - Date.now()) / 86400000)
  if (Date.now() > due) return { state: 'overdue', overdueDays: Math.abs(days) }
  if (days <= 3) return { state: 'due-soon', days }
  return { state: 'ok', days }
}

/* ================= findings grouped by area (policy) ================= */

export interface FindingGroup {
  key: string
  label: string
  findings: DlpFinding[]
  openCount: number
  topRisk: string
  ticketId: string | number | null
  ticketUrl: string | null
}

const RISK_ORDER: Record<string, number> = { Critical: 0, High: 1, Medium: 2, Low: 3 }

export function groupFindingsByArea(findings: DlpFinding[]): FindingGroup[] {
  const m = new Map<string, FindingGroup>()
  for (const f of findings || []) {
    const key = f.policyId ? `policy:${f.policyId}` : `area:${f.policyName || 'ungrouped'}`
    const label = f.policyName || 'Ungrouped'
    if (!m.has(key))
      m.set(key, { key, label, findings: [], openCount: 0, topRisk: 'Low', ticketId: null, ticketUrl: null })
    const g = m.get(key)!
    g.findings.push(f)
    if (f.status === 'Open' || f.status === 'In Progress') g.openCount++
    if ((RISK_ORDER[f.risk || ''] ?? 9) < (RISK_ORDER[g.topRisk] ?? 9)) g.topRisk = f.risk || 'Low'
    if (f.ticketId && !g.ticketId) {
      g.ticketId = f.ticketId
      g.ticketUrl = f.ticketUrl || null
    }
  }
  return [...m.values()].sort((a, b) => b.openCount - a.openCount || b.findings.length - a.findings.length)
}

/* ================= sequence numbers ================= */

export function nextDlpFindingNumber(config: DlpConfig): string {
  const n = config.nextFindingNumber || 1
  config.nextFindingNumber = n + 1
  return 'DLPF-' + String(n).padStart(4, '0')
}

/* ================= policy filter + CSV ================= */

export interface PoliciesFilter {
  compliance: string
  action: string
  search: string
}

export const DEFAULT_POLICIES_FILTER: PoliciesFilter = { compliance: '', action: '', search: '' }

export function filterPolicies(policies: DlpPolicy[], f: PoliciesFilter): DlpPolicy[] {
  let out = policies || []
  if (f.compliance) out = out.filter((p) => p.compliance === f.compliance)
  if (f.action) out = out.filter((p) => p.action === f.action)
  if (f.search) {
    const q = f.search.toLowerCase()
    out = out.filter(
      (p) =>
        (p.name || '').toLowerCase().includes(q) ||
        (p.dlpEngines || '').toLowerCase().includes(q) ||
        (p.cloudApps || '').toLowerCase().includes(q) ||
        (p.notes || '').toLowerCase().includes(q),
    )
  }
  return out
}

export function exportDlpPoliciesCsv(scope: ExportScope, all: DlpPolicy[], filtered: DlpPolicy[]) {
  const source = scope === 'view' ? filtered : all
  const rows = source.map((p) => [
    p.name,
    p.dlpEngines ?? '',
    p.cloudApps ?? '',
    p.action ?? '',
    p.severity ?? '',
    p.state ?? '',
    p.compliance || 'Needs Review',
    p.lastReviewedAt ? fmtDate(p.lastReviewedAt) : '',
  ])
  downloadCsv(
    'dlp-policies-review' + (scope === 'view' ? '-filtered' : '') + '-' + csvDate() + '.csv',
    ['Policy', 'Engines', 'Cloud Apps', 'Action', 'Severity', 'State', 'Compliance', 'Last Reviewed'],
    rows,
  )
}

/* ================= Zscaler DLP sync merge (browser) ================= */

export interface DlpMergeResult {
  added: number
  updated: number
  stale: number
}

export function mergeDlpPolicies(
  data: DlpData,
  incoming: DlpPolicy[],
  userEmail: string,
): DlpMergeResult {
  const now = new Date().toISOString()
  // Drop rows with no ruleId — otherwise they'd match a stored policy whose
  // ruleId is also undefined (wrong-target update) and pollute the stale set.
  incoming = incoming.filter((r) => r.ruleId)
  const incomingIds = new Set(incoming.map((r) => r.ruleId))
  let added = 0
  let updated = 0
  let stale = 0
  for (const inc of incoming) {
    const existing = data.policies.find((p) => p.ruleId === inc.ruleId)
    if (existing) {
      Object.assign(existing, inc, {
        compliance: existing.compliance === 'Stale' ? 'Needs Review' : existing.compliance,
        lastSyncedAt: now,
        updatedAt: now,
        updatedBy: userEmail,
      })
      updated++
    } else {
      data.policies.push({
        ...inc,
        id: genId(),
        compliance: 'Needs Review',
        justification: '',
        extraNotes: '',
        lastSyncedAt: now,
        createdAt: now,
        createdBy: userEmail,
        updatedAt: now,
        updatedBy: userEmail,
      })
      added++
    }
  }
  for (const p of data.policies) {
    if (!incomingIds.has(p.ruleId) && p.compliance !== 'Stale') {
      p.compliance = 'Stale'
      p.staleSince = now
      stale++
    }
  }
  data.syncHistory.push({
    id: genId(),
    source: 'API: Zscaler ZIA DLP',
    runAt: now,
    added,
    updated,
    stale,
    triggeredBy: userEmail,
  })
  return { added, updated, stale }
}

/* ================= GenAI queue filter/sort + field readers ================= */

export interface QueueFilter {
  dept: string
  app: string
  disposition: string
  dlpHit: string
  q: string
  sortCol: string
  sortDir: 'asc' | 'desc'
}

export const DEFAULT_QUEUE_FILTER: QueueFilter = {
  dept: '',
  app: '',
  disposition: '',
  dlpHit: '',
  q: '',
  sortCol: 'priority_score',
  sortDir: 'desc',
}

/** Normalized read of a record's fields (camelCase queue OR snake_case manual). */
export function recUser(r: GenAiRecord): string {
  return r.userName || r.user || ''
}
export function recDept(r: GenAiRecord): string {
  return r.departmentName || r.department || ''
}
export function recApp(r: GenAiRecord): string {
  return r.application || r.app_name || ''
}
export function recAppStatus(r: GenAiRecord): string {
  return r.applicationStatus || r.app_status || ''
}
export function recClass(r: GenAiRecord): string {
  return r.promptClassification || r.prompt_classification || ''
}
export function recDlpEngine(r: GenAiRecord): string {
  const e = r.dlpEngine
  return Array.isArray(e) ? e.join(', ') : e || r.dlp_engine || ''
}
export function recTime(r: GenAiRecord): string {
  if (r.logTimestamp)
    return new Date(r.logTimestamp).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  return (r.logged_time || '').split(' ').slice(0, 4).join(' ')
}
function hasDlpHit(r: GenAiRecord): boolean {
  const e = recDlpEngine(r).toLowerCase()
  return !!e && e !== 'none'
}

export function filterQueue(records: GenAiRecord[], f: QueueFilter): GenAiRecord[] {
  let recs = (records || []).filter((r) => {
    if (f.dept && recDept(r) !== f.dept) return false
    if (f.app && recApp(r) !== f.app) return false
    if (f.disposition && r.disposition?.status !== f.disposition) return false
    if (f.dlpHit === 'yes' && !hasDlpHit(r)) return false
    if (f.dlpHit === 'no' && hasDlpHit(r)) return false
    if (f.q) {
      const q = f.q.toLowerCase()
      if (
        !recUser(r).toLowerCase().includes(q) &&
        !recApp(r).toLowerCase().includes(q) &&
        !recDept(r).toLowerCase().includes(q) &&
        !recClass(r).toLowerCase().includes(q)
      )
        return false
    }
    return true
  })
  const dir = f.sortDir === 'asc' ? 1 : -1
  const col = f.sortCol
  recs = [...recs].sort((a, b) => {
    const ar = a as unknown as Record<string, unknown>
    const br = b as unknown as Record<string, unknown>
    const av = ar[col] ?? 0
    const bv = br[col] ?? 0
    if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir
    return String(av).localeCompare(String(bv)) * dir
  })
  return recs
}

export function queueDepts(records: GenAiRecord[]): string[] {
  return [...new Set(records.map((r) => recDept(r)).filter(Boolean))].sort()
}
export function queueApps(records: GenAiRecord[]): string[] {
  return [...new Set(records.map((r) => recApp(r)).filter(Boolean))].sort()
}

/* ================= manual XLSX import helpers ================= */

export function paHashId(s: string): string {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0
  return Math.abs(h).toString(36).padStart(10, '0')
}

export function paPriorityScore(r: GenAiRecord): number {
  let score = 0
  const cls = (r.prompt_classification || '').toLowerCase()
  if (cls && cls !== 'none') {
    if (cls.includes('phi') || cls.includes('pii')) score += 100
    else score += 50
  }
  const eng = (r.dlp_engine || '').toLowerCase()
  if (eng && eng !== 'none') score += 60
  if ((r.app_status || '').toLowerCase().includes('unsanctioned')) score += 30
  const dicts = (r.dlp_dictionaries || '').split(',').filter((d) => d.trim() && d.trim().toLowerCase() !== 'none')
  score += dicts.length * 10
  score += Math.min(r.risk_index || 0, 10) * 2
  return score
}

/* ================= genId (ported from util for local id churn) ================= */
export function genId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
}
