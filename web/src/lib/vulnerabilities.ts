/**
 * Vulnerabilities domain model + helpers, ported from index.html.
 * Blob: vulnerability-data.json (Tanium Comply CVE tracking + business-day SLA).
 */
import { useMemo } from 'react'
import { useBlob, useRecords } from './hooks'
import { downloadCsv, csvDate, type ExportScope } from './csv'

export const VULN_BLOB = 'vulnerability-data.json'

/* ---------------- types ---------------- */

export type Severity = 'Critical' | 'High' | 'Medium' | 'Low' | 'Informational'

export type VulnStatus =
  | 'Open'
  | 'In Progress'
  | 'Remediated'
  | 'Tanium Resolved - Pending'
  | 'Tanium Resolved'
  | 'Risk Accepted'
  | 'False Positive'

export interface VulnNote {
  id: string
  at: string
  by: string
  byName?: string
  text: string
}

/** Per-endpoint detection dates for a CVE (Tanium reports firstFound per host). */
export interface VulnHostDate {
  host: string
  firstFound?: string | null
  lastFound?: string | null
}

export interface Vuln {
  cveId: string
  title?: string
  severity: Severity
  cvssScore?: number | null
  affectedHostCount?: number
  sampleHosts?: string[]
  /** Per-host first/last seen; when present, SLA is computed per endpoint. */
  hostDates?: VulnHostDate[]
  products?: string[]
  link?: string
  firstDetected?: string
  createdAt?: string
  slaStart?: string
  status: VulnStatus
  manualStatus?: boolean
  autoRemediated?: boolean
  remediatedAt?: string
  reviewedAt?: string
  reviewedBy?: string
  assigned?: string
  assignedName?: string
  updatedAt?: string
  updatedBy?: string
  noteThread?: VulnNote[]
  /** Legacy single-string note, folded into noteThread on read. */
  notes?: string
  ticketId?: string | number
  ticketUrl?: string
  ticketStatus?: string
  ticketCreatedAt?: string
  /** Stamped from the CISA KEV overlay (not persisted here). */
  kev?: boolean
  kevRansomware?: boolean
  pendingSince?: string
  taniumGoneAt?: string
  /** Time-boxed exclusion/exemption. Suppresses SLA + hides from the open list until the date. */
  excludedUntil?: string
  exclusionReason?: string
  exclusionRiskScore?: string
  exclusionText?: string
  excludedAt?: string
  excludedBy?: string
}

/** True while a CVE has an active (future-dated) exclusion. */
export function isExcluded(v: Vuln): boolean {
  return !!v.excludedUntil && new Date(v.excludedUntil).getTime() > Date.now()
}

export interface TeamMember {
  name: string
  email: string
}

export interface VulnConfig {
  team: TeamMember[]
  holidays: string[]
  warnThreshold: number
  staleCloseDays?: number
}

export interface VulnSyncEntry {
  runAt: string
  total?: number
  added?: number
  errors?: number
  deferred?: boolean
}

export interface VulnHistoryPoint {
  date: string
  totalOpen?: number
  breaches?: number
  remediated?: number
  slaCompliancePct?: number
}

export interface VulnData {
  vulns: Vuln[]
  syncHistory: VulnSyncEntry[]
  history: VulnHistoryPoint[]
  config: VulnConfig
}

export const emptyVulnData = (): VulnData => ({
  vulns: [],
  syncHistory: [],
  history: [],
  config: { team: [], holidays: [], warnThreshold: 0.75 },
})

function normalize(d: VulnData | undefined): VulnData | undefined {
  if (!d) return d
  const config = d.config || ({} as Partial<VulnConfig>)
  return {
    vulns: d.vulns || [],
    syncHistory: d.syncHistory || [],
    history: d.history || [],
    config: {
      team: config.team || [],
      holidays: config.holidays || [],
      warnThreshold: config.warnThreshold == null ? 0.75 : config.warnThreshold,
      staleCloseDays: config.staleCloseDays,
    },
  }
}

/**
 * Per-CVE document id in the record store: one Cosmos item per CVE keeps each
 * item tiny, sidestepping the 2 MB single-item cap the old whole-blob hit.
 */
export const VULN_RECORD_TYPE = 'vuln'
export const VULN_META_ID = 'vulnerability-meta'
export const vulnDocId = (cveId: string) => `vuln:${cveId}`

/** Wrapper doc as stored in Cosmos: the CVE lives under `.v` so its own fields are untouched. */
export interface VulnDoc {
  id: string
  type: 'vuln'
  v: Vuln
}

/** Small metadata item (config + bounded history) — always well under the item cap. */
export interface VulnMeta {
  id: string
  config?: VulnConfig
  history?: VulnHistoryPoint[]
  syncHistory?: VulnSyncEntry[]
}

/**
 * Load vulnerabilities from the per-CVE record store + the small meta item, and
 * assemble the VulnData the pages expect. Preserves the safeLoad 3-state
 * contract across BOTH reads: transient error on either surfaces as isError
 * (never "empty"); genuine absence (null) seeds empty.
 */
export function useVulnData() {
  const recs = useRecords<VulnDoc>(VULN_RECORD_TYPE)
  const meta = useBlob<VulnMeta>(`${VULN_META_ID}.json`)

  const isError = recs.isError || meta.isError
  const isPending = recs.isPending || meta.isPending
  // Memoize so `data` keeps a stable reference across renders (was a fresh
  // object every render → churned every vuln consumer + the store's save closure).
  const data = useMemo(() => {
    const vulns = (recs.data || []).map((d) => d.v).filter(Boolean)
    const m = meta.data && meta.data !== null ? meta.data : undefined
    return normalize({
      vulns,
      config: (m?.config as VulnConfig) || ({} as VulnConfig),
      history: m?.history || [],
      syncHistory: m?.syncHistory || [],
    })
  }, [recs.data, meta.data])

  const refetch = () => {
    recs.refetch()
    meta.refetch()
  }
  return { data, isError, isPending, refetch }
}

/* ---------------- date helpers ---------------- */

export function fmtDate(iso?: string | null): string {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleDateString()
  } catch {
    return String(iso)
  }
}

export function fmtDateTime(iso?: string | null): string {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleString()
  } catch {
    return String(iso)
  }
}

/* ---------------- SLA engine (mirror of the server twin in api/db/index.js) ---------------- */

interface SlaRule {
  days: number | null
  business: boolean
}

export const VULN_SLA: Record<Severity, SlaRule> = {
  Critical: { days: 7, business: true },
  High: { days: 15, business: true },
  Medium: { days: 30, business: false },
  Low: { days: 60, business: false },
  Informational: { days: null, business: false },
}

export const VULN_SEV_ORDER: Record<string, number> = {
  Critical: 4,
  High: 3,
  Medium: 2,
  Low: 1,
  Informational: 0,
}

export const VULN_STATUSES: VulnStatus[] = [
  'Open',
  'In Progress',
  'Remediated',
  'Tanium Resolved - Pending',
  'Tanium Resolved',
  'Risk Accepted',
  'False Positive',
]

function isWeekend(d: Date): boolean {
  const g = d.getUTCDay()
  return g === 0 || g === 6
}

export function addBusinessDays(startMs: number, n: number, holidays: string[]): number {
  const hs = new Set(holidays || [])
  const d = new Date(startMs)
  let a = 0
  while (a < n) {
    d.setUTCDate(d.getUTCDate() + 1)
    if (!isWeekend(d) && !hs.has(d.toISOString().slice(0, 10))) a++
  }
  return d.getTime()
}

/**
 * Effective SLA start for a CVE. When per-host dates are present, the SLA is
 * measured per endpoint and the CVE surfaces its WORST (most-overdue) affected
 * endpoint. Since the due date is monotonic in the start, the worst endpoint is
 * simply the one with the EARLIEST firstFound among currently-ACTIVE hosts (a
 * host whose lastFound is within the stale window — tolerates Tanium's day-to-
 * day under-reporting). Falls back to all hosts if none are active, and to the
 * legacy slaStart/firstDetected for records synced before per-host tracking.
 */
function activeHostStartMs(v: Vuln, config: VulnConfig, nowMs: number): number | null {
  const hd = (v.hostDates || []).filter((h) => h && h.firstFound)
  if (!hd.length) return null
  const staleMs = (config.staleCloseDays || 3) * 86400000
  const active = hd.filter((h) => h.lastFound && nowMs - (Date.parse(h.lastFound) || 0) <= staleMs)
  const pool = active.length ? active : hd
  let min: number | null = null
  for (const h of pool) {
    const t = Date.parse(h.firstFound || '')
    if (!isNaN(t) && (min == null || t < min)) min = t
  }
  return min
}
function slaStartMs(v: Vuln, config: VulnConfig, nowMs: number): number {
  const h = activeHostStartMs(v, config, nowMs)
  return h != null ? h : Date.parse(v.slaStart || v.firstDetected || v.createdAt || '') || nowMs
}

export function vulnSlaDue(v: Vuln, config: VulnConfig): number | null {
  const sla = VULN_SLA[v.severity] || VULN_SLA.Low
  if (sla.days == null) return null
  const start = slaStartMs(v, config, Date.now())
  return sla.business
    ? addBusinessDays(start, sla.days, config.holidays || [])
    : start + sla.days * 86400000
}

export type SlaState = 'closed' | 'none' | 'breach' | 'warning' | 'ok'

export interface SlaStatus {
  state: SlaState
  days?: number
  due?: number
}

const CLOSED_STATUSES = new Set<string>([
  'Remediated',
  'Risk Accepted',
  'False Positive',
  'Tanium Resolved',
  'Tanium Resolved - Pending',
])

export function vulnSla(v: Vuln, config: VulnConfig): SlaStatus {
  // An active exclusion suppresses the SLA clock everywhere (filters, exec, alerts).
  if (isExcluded(v)) return { state: 'closed' }
  if (CLOSED_STATUSES.has(v.status)) return { state: 'closed' }
  const due = vulnSlaDue(v, config)
  if (due == null) return { state: 'none' }
  const now = Date.now()
  const days = Math.ceil((due - now) / 86400000)
  if (now > due) return { state: 'breach', days: Math.abs(days), due }
  const start = slaStartMs(v, config, now)
  const warn = config.warnThreshold || 0.75
  if (due > start && now - start >= (due - start) * warn) return { state: 'warning', days, due }
  return { state: 'ok', days, due }
}

/**
 * SLA state for a SINGLE endpoint, from its own firstFound. Used by the
 * affected-hosts view to badge each host. Mirrors vulnSla's math but keyed on
 * one host's start rather than the worst-active rollup.
 */
export function vulnHostSla(firstFound: string | null | undefined, v: Vuln, config: VulnConfig): SlaStatus {
  if (isExcluded(v)) return { state: 'closed' }
  if (CLOSED_STATUSES.has(v.status)) return { state: 'closed' }
  const sla = VULN_SLA[v.severity] || VULN_SLA.Low
  if (sla.days == null) return { state: 'none' }
  const start = Date.parse(firstFound || '') || Date.now()
  const due = sla.business ? addBusinessDays(start, sla.days, config.holidays || []) : start + sla.days * 86400000
  const now = Date.now()
  const days = Math.ceil((due - now) / 86400000)
  if (now > due) return { state: 'breach', days: Math.abs(days), due }
  const warn = config.warnThreshold || 0.75
  if (due > start && now - start >= (due - start) * warn) return { state: 'warning', days, due }
  return { state: 'ok', days, due }
}

export function vulnIsOpen(v: Vuln): boolean {
  return v.status === 'Open' || v.status === 'In Progress'
}

/* ---------------- badges + display meta ---------------- */

export function sevBadgeClass(sev?: Severity | string): string {
  if (sev === 'Critical' || sev === 'High') return 'hh-badge-danger'
  if (sev === 'Medium') return 'hh-badge-warning'
  if (sev === 'Low') return 'hh-badge-info'
  return 'hh-badge-neutral'
}

export interface SlaBadge {
  cls: string
  label: string
  title: string
}

export function slaBadge(v: Vuln, config: VulnConfig): SlaBadge | null {
  if (isExcluded(v))
    return {
      cls: 'hh-badge-neutral',
      label: `Excluded → ${fmtDate(v.excludedUntil)}`,
      title: v.exclusionReason ? `Excluded: ${v.exclusionReason}` : 'Time-boxed exclusion',
    }
  const s = vulnSla(v, config)
  const dueTxt = s.due != null ? fmtDate(new Date(s.due).toISOString()) : ''
  if (s.state === 'breach')
    return { cls: 'hh-badge-danger', label: `SLA ${s.days}d over`, title: `Past remediation SLA (due ${dueTxt})` }
  if (s.state === 'warning')
    return { cls: 'hh-badge-warning', label: `SLA ${s.days}d left`, title: `Approaching SLA (due ${dueTxt})` }
  if (s.state === 'ok')
    return { cls: 'hh-badge-success', label: `SLA ${s.days}d`, title: `Within SLA (due ${dueTxt})` }
  if (s.state === 'none') return { cls: 'hh-badge-neutral', label: 'No SLA', title: 'No SLA for this severity' }
  return null
}

/** Per-endpoint SLA badge for the affected-hosts view. */
export function hostSlaBadge(firstFound: string | null | undefined, v: Vuln, config: VulnConfig): SlaBadge | null {
  if (!firstFound) return null // no per-host date → no SLA badge (avoids a false "just seen now")
  const s = vulnHostSla(firstFound, v, config)
  const dueTxt = s.due != null ? fmtDate(new Date(s.due).toISOString()) : ''
  if (s.state === 'breach')
    return { cls: 'hh-badge-danger', label: `SLA ${s.days}d over`, title: `Past remediation SLA on this host (due ${dueTxt})` }
  if (s.state === 'warning')
    return { cls: 'hh-badge-warning', label: `SLA ${s.days}d left`, title: `Approaching SLA on this host (due ${dueTxt})` }
  if (s.state === 'ok')
    return { cls: 'hh-badge-success', label: `SLA ${s.days}d`, title: `Within SLA on this host (due ${dueTxt})` }
  return null
}

export interface SevMeta {
  fill: string
  ink: string
  bg: string
}

const SEV_META: Record<string, SevMeta> = {
  Critical: { fill: 'var(--hh-danger-strong)', ink: 'var(--hh-danger-ink)', bg: 'var(--hh-danger-bg)' },
  High: { fill: 'var(--hh-coral)', ink: 'var(--hh-coral-ink)', bg: 'var(--hh-warning-bg)' },
  Medium: { fill: 'var(--hh-amber)', ink: 'var(--hh-amber)', bg: 'var(--hh-amber-bg)' },
  Low: { fill: 'var(--hh-mint)', ink: 'var(--hh-mint-ink)', bg: 'var(--hh-mint-100)' },
}

export function sevMeta(sev?: string): SevMeta {
  return SEV_META[sev || ''] || { fill: 'var(--hh-mid)', ink: 'var(--hh-mid)', bg: 'var(--surface-3)' }
}

export function cvssColor(score?: number | null): string {
  if (score == null) return 'var(--hh-mid)'
  if (score >= 9) return 'var(--hh-danger-ink)'
  if (score >= 7) return 'var(--hh-coral-ink)'
  if (score >= 4) return 'var(--hh-amber)'
  return 'var(--hh-mint-ink)'
}

export const VULN_STATUS_CHIP: Record<string, string> = {
  Open: 'background:var(--hh-frost-100);color:var(--hh-frost-ink);',
  'In Progress': 'background:var(--hh-warning-bg);color:var(--hh-coral-ink);',
  Remediated: 'background:var(--hh-mint-100);color:var(--hh-mint-ink);',
  'Tanium Resolved - Pending': 'background:var(--hh-amber-bg);color:var(--hh-amber);',
  'Tanium Resolved': 'background:var(--hh-mint-100);color:var(--hh-mint-ink);',
  'Risk Accepted': 'background:var(--hh-violet-100);color:var(--hh-violet-ink);',
  'False Positive': 'background:var(--surface-3);color:var(--hh-text-light);',
}

/** "Tanium Resolved - Pending" limbo label: awaiting-ticket, or a close countdown. */
export function pendingLabel(v: Vuln, config: VulnConfig): string {
  if (v.ticketId) return 'awaiting ticket'
  const days = config.staleCloseDays || 3
  const since = Date.parse(v.pendingSince || v.taniumGoneAt || '') || Date.now()
  const left = Math.ceil((since + days * 86400000 - Date.now()) / 86400000)
  return left <= 0 ? 'closing next sync' : `closes in ${left}d`
}

/* ---------------- notes ---------------- */

export function noteThread(v: Vuln): VulnNote[] {
  if (Array.isArray(v.noteThread)) return v.noteThread
  if (v.notes)
    return [
      {
        id: 'legacy',
        at: v.updatedAt || v.createdAt || new Date().toISOString(),
        by: v.updatedBy || '',
        byName: v.updatedBy || 'legacy note',
        text: v.notes,
      },
    ]
  return []
}

export function noteCount(v: Vuln): number {
  return noteThread(v).length
}

/* ---------------- team / assignee ---------------- */

export function emailEq(a?: string, b?: string): boolean {
  return (a || '').toLowerCase() === (b || '').toLowerCase()
}

export function assigneeLabel(email: string | undefined, data: VulnData, me?: TeamMember | null): string {
  if (!email) return ''
  const v = (data.vulns || []).find((x) => emailEq(x.assigned, email) && x.assignedName)
  if (v) return v.assignedName!
  if (me && emailEq(me.email, email)) return me.name
  const m = (data.config.team || []).find((t) => emailEq(t.email, email))
  return m ? m.name || m.email : email
}

/* ---------------- KEV overlay ---------------- */

export interface KevSets {
  ids: Set<string>
  ransom: Set<string>
}

export interface KevResponse {
  ids?: string[]
  ransomware?: string[]
  meta?: unknown
}

export function buildKevSets(r?: KevResponse | null): KevSets | null {
  if (!r || !Array.isArray(r.ids)) return null
  return {
    ids: new Set(r.ids.map((x) => x.toUpperCase())),
    ransom: new Set((r.ransomware || []).map((x) => x.toUpperCase())),
  }
}

/** Return a copy of the vuln with kev/kevRansomware stamped from the KEV overlay. */
export function withKev(v: Vuln, kev: KevSets | null): Vuln {
  if (!kev) return v
  const id = (v.cveId || '').toUpperCase()
  const k = kev.ids.has(id)
  return { ...v, kev: k, kevRansomware: k && kev.ransom.has(id) }
}

/* ---------------- filter + sort ---------------- */

export interface VulnFilter {
  search: string
  severity: string
  status: string
  sla: string
  assignee: string
  kev?: boolean
}

export const DEFAULT_VULN_FILTER: VulnFilter = {
  search: '',
  severity: '',
  status: 'open',
  sla: '',
  assignee: '',
}

export interface VulnSort {
  col: string
  dir: 1 | -1
}

export const DEFAULT_VULN_SORT: VulnSort = { col: 'sla', dir: 1 }

function sortVal(v: Vuln, col: string, config: VulnConfig, data: VulnData): number | string {
  switch (col) {
    case 'cveId':
      return (v.cveId || '').toLowerCase()
    case 'severity':
      return VULN_SEV_ORDER[v.severity] || 0
    case 'cvssScore':
      return v.cvssScore != null ? v.cvssScore : -1
    case 'affectedHostCount':
      return v.affectedHostCount || 0
    case 'firstDetected':
      return Date.parse(v.firstDetected || '') || 0
    case 'status':
      return v.status || ''
    case 'products':
      return ((v.products || []).join(', ') || '~').toLowerCase()
    case 'assigned':
      return (assigneeLabel(v.assigned, data) || '~').toLowerCase()
    case 'notes':
      return noteCount(v)
    case 'sla': {
      const s = vulnSla(v, config)
      return s.due != null ? s.due : s.state === 'closed' ? 9e15 : 8e15
    }
    default:
      return 0
  }
}

export function filterVulns(data: VulnData, filter: VulnFilter, kev: KevSets | null): Vuln[] {
  const f = filter
  const s = (f.search || '').toLowerCase()
  return (data.vulns || [])
    .map((v) => withKev(v, kev))
    .filter((v) => {
      if (f.status === 'excluded') {
        if (!isExcluded(v)) return false
      } else if (f.status === 'open') {
        // Active exclusions are suppressed from the default open view.
        if (!vulnIsOpen(v) || isExcluded(v)) return false
      } else if (f.status === 'resolved') {
        if (vulnIsOpen(v)) return false
      } else if (f.status) {
        if (v.status !== f.status) return false
      }
      if (f.severity && v.severity !== f.severity) return false
      if (f.assignee === '__unassigned__' && v.assigned) return false
      if (f.assignee && f.assignee !== '__unassigned__' && (v.assigned || '').toLowerCase() !== f.assignee.toLowerCase())
        return false
      if (f.sla && vulnSla(v, data.config).state !== f.sla) return false
      if (f.kev && !v.kev) return false
      if (s && !`${v.cveId} ${v.title || ''} ${(v.products || []).join(' ')}`.toLowerCase().includes(s)) return false
      return true
    })
}

export function sortVulns(rows: Vuln[], sort: VulnSort, data: VulnData): Vuln[] {
  const { col, dir } = sort
  return [...rows].sort((a, b) => {
    const av = sortVal(a, col, data.config, data)
    const bv = sortVal(b, col, data.config, data)
    if (av < bv) return -dir
    if (av > bv) return dir
    return (
      (VULN_SEV_ORDER[b.severity] || 0) - (VULN_SEV_ORDER[a.severity] || 0) ||
      (b.affectedHostCount || 0) - (a.affectedHostCount || 0)
    )
  })
}

/** Urgency comparator for the triage cards (KEV first, then breach/warning/ok, then CVSS). */
export function urgencyCmp(a: Vuln, b: Vuln, config: VulnConfig): number {
  if (!!a.kev !== !!b.kev) return a.kev ? -1 : 1
  const rank = (v: Vuln) => {
    const st = vulnSla(v, config).state
    return st === 'breach' ? 0 : st === 'warning' ? 1 : st === 'ok' ? 2 : 3
  }
  const ra = rank(a)
  const rb = rank(b)
  if (ra !== rb) return ra - rb
  const sa = vulnSla(a, config)
  const sb = vulnSla(b, config)
  if (ra === 0) return (sb.days || 0) - (sa.days || 0)
  if (ra === 1) return (sa.days || 0) - (sb.days || 0)
  return (b.cvssScore || 0) - (a.cvssScore || 0)
}

/* ---------------- CSV export ---------------- */

export function exportVulnCsv(scope: ExportScope, all: Vuln[], filtered: Vuln[], data: VulnData) {
  const source = scope === 'view' ? filtered : all
  const rows = source.map((v) => {
    const s = vulnSla(v, data.config)
    const hostList =
      (v.sampleHosts || []).slice(0, 10).join('; ') +
      ((v.affectedHostCount || 0) > Math.min(10, (v.sampleHosts || []).length) ? ' …' : '')
    const notes = noteThread(v)
      .map((n) => `[${n.byName || n.by} ${fmtDate(n.at)}] ${n.text}`)
      .join(' | ')
    return [
      v.cveId,
      v.title ?? '',
      (v.products || []).join('; '),
      v.severity,
      v.cvssScore != null ? v.cvssScore : '',
      v.affectedHostCount ?? 0,
      hostList,
      fmtDate(v.firstDetected),
      v.status,
      assigneeLabel(v.assigned, data),
      s.due ? fmtDate(new Date(s.due).toISOString()) : '',
      s.state,
      v.ticketId != null ? String(v.ticketId) : '',
      v.link || '',
      notes,
    ]
  })
  downloadCsv(
    'vulnerabilities' + (scope === 'view' ? '-filtered' : '') + '-' + csvDate() + '.csv',
    ['CVE', 'Title', 'Product', 'Severity', 'CVSS', 'Affected Hosts', 'Host List', 'First Detected', 'Status', 'Assignee', 'SLA Due', 'SLA State', 'Ticket', 'Reference', 'Notes'],
    rows,
  )
}

/* ---------------- settings helpers ---------------- */

export function parseHolidays(text: string): string[] {
  return [
    ...new Set(
      (text || '')
        .split(/[\s,;]+/)
        .map((s) => s.trim())
        .filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s)),
    ),
  ].sort()
}
