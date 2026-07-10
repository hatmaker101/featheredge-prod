/** Firewall domain model + helpers, ported from index.html. Blob: firewall-data.json. */
import { useBlob } from './hooks'
import { downloadCsv, csvDate, type ExportScope } from './csv'
import { genId } from './util'

export const FIREWALL_BLOB = 'firewall-data.json'

export type Compliance =
  | 'Compliant'
  | 'Non-Compliant'
  | 'Needs Review'
  | 'Exception Approved'
  | 'Stale'
  | string

export interface FirewallRule {
  id: string
  platform: string
  ruleId: string
  name?: string
  direction?: string
  protocol?: string
  source?: string
  sourcePort?: string
  destination?: string
  destPort?: string
  action?: string
  priority?: string | number
  owner?: string
  compliance?: Compliance
  justification?: string
  notes?: string
  extraNotes?: string
  createdAt?: string
  createdBy?: string
  updatedAt?: string
  updatedBy?: string
  lastModified?: string
  lastReviewedAt?: string
  lastReviewedBy?: string
  lastSyncedAt?: string
  lastSyncSource?: string
  staleSince?: string
}

export interface Finding {
  id: string
  findingId?: string
  platform?: string
  ruleId?: string
  description?: string
  risk?: string
  recommendation?: string
  status?: string
  assigned?: string
  target?: string
  resolution?: string
  resolvedAt?: string
  ticketId?: string
  ticketUrl?: string
  createdAt?: string
  createdBy?: string
  updatedAt?: string
  updatedBy?: string
}

export interface Change {
  id: string
  crNumber?: string
  platform?: string
  ruleIds?: string
  changeType?: string
  risk?: string
  description?: string
  rollback?: string
  notes?: string
  cabStatus?: string
  scheduled?: string
  completed?: string
  fsTicket?: string
  fsUrl?: string
  submittedDate?: string
  linkedFindingId?: string
  createdAt?: string
  createdBy?: string
  updatedAt?: string
  updatedBy?: string
}

export interface Review {
  id: string
  ruleInternalId?: string
  ruleId?: string
  platform?: string
  outcome?: string
  conclusion?: string
  risk?: string
  linkedFindingId?: string | null
  linkedChangeId?: string | null
  createdAt?: string
  createdBy?: string
}

export interface SyncEntry {
  platform: string
  source: string
  added: number
  updated: number
  stale: number
  runAt: string
  runBy?: string
}

export interface FirewallConfig {
  freshserviceConfigured?: boolean
  nextCrNumber?: number
  nextFindingNumber?: number
  azureSyncConfigured?: boolean
  s1SyncConfigured?: boolean
  zscalerSyncConfigured?: boolean
  fsDomain?: string
  fsGroup?: string
}

export interface FirewallData {
  rules: FirewallRule[]
  findings: Finding[]
  changes: Change[]
  reviews: Review[]
  syncHistory: SyncEntry[]
  config: FirewallConfig
}

export const emptyFirewallData = (): FirewallData => ({
  rules: [],
  findings: [],
  changes: [],
  reviews: [],
  syncHistory: [],
  config: { freshserviceConfigured: false, nextCrNumber: 1, nextFindingNumber: 1 },
})

/** Load firewall-data.json. Returns empty data on absent (null); undefined while pending/error. */
export function useFirewallData() {
  const q = useBlob<FirewallData>(FIREWALL_BLOB)
  const data = q.data === null ? emptyFirewallData() : normalize(q.data)
  return { ...q, data }
}

function normalize(d: FirewallData | undefined): FirewallData | undefined {
  if (!d) return d
  return {
    rules: d.rules || [],
    findings: d.findings || [],
    changes: d.changes || [],
    reviews: d.reviews || [],
    syncHistory: d.syncHistory || [],
    config: d.config || { freshserviceConfigured: false, nextCrNumber: 1, nextFindingNumber: 1 },
  }
}

/* ---------------- display helpers ---------------- */

export function platformShort(p?: string): string {
  if (p === 'SentinelOne') return 'S1'
  if (p === 'Azure NSG') return 'Azure'
  if (p === 'Zscaler') return 'Zscaler'
  return p || '—'
}

export function platformClass(p?: string): string {
  if (p === 'SentinelOne') return 'platform-s1'
  if (p === 'Azure NSG') return 'platform-azure'
  if (p === 'Zscaler') return 'platform-zscaler'
  return 'hh-badge-neutral'
}

export function complianceBadge(c?: Compliance): { cls: string; label: string } {
  switch (c) {
    case 'Compliant':
      return { cls: 'hh-badge-success', label: 'Compliant' }
    case 'Needs Review':
      return { cls: 'hh-badge-warning', label: 'Needs Review' }
    case 'Non-Compliant':
      return { cls: 'hh-badge-danger', label: 'Non-Compliant' }
    case 'Exception Approved':
      return { cls: 'hh-badge-info', label: 'Exception' }
    case 'Stale':
      return { cls: 'hh-badge-neutral', label: '⚠ Stale' }
    default:
      return { cls: 'hh-badge-neutral', label: c || '—' }
  }
}

export function findingStatusBadge(s?: string): { cls: string; label: string } {
  if (s === 'Resolved') return { cls: 'hh-badge-success', label: 'Resolved' }
  if (s === 'In Progress') return { cls: 'hh-badge-info', label: 'In Progress' }
  if (s === 'Risk Accepted') return { cls: 'hh-badge-neutral', label: 'Risk Accepted' }
  return { cls: 'hh-badge-warning', label: 'Open' }
}

export function cabStatusBadge(s?: string): { cls: string; label: string } {
  if (s === 'Approved') return { cls: 'hh-badge-success', label: 'Approved' }
  if (s === 'Completed') return { cls: 'hh-badge-info', label: 'Completed' }
  if (s === 'Rejected') return { cls: 'hh-badge-danger', label: 'Rejected' }
  return { cls: 'hh-badge-warning', label: 'Pending' }
}

export function outcomeBadgeClass(outcome?: string): string {
  switch (outcome) {
    case 'Keep As-Is':
      return 'hh-badge-success'
    case 'Modify':
    case 'Delete':
      return 'hh-badge-info'
    case 'Exception':
      return 'hh-badge-neutral'
    case 'Pending Investigation':
      return 'hh-badge-warning'
    default:
      return 'hh-badge-neutral'
  }
}

export const riskClass = (risk?: string) => `risk-${(risk || '').toLowerCase()}`

export function fmtDate(iso?: string | null): string {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleDateString()
  } catch {
    return iso
  }
}

/* ---------------- findings: linkage, grouping, SLA ---------------- */

export function findChangeForFinding(finding: Finding, changes: Change[]): Change | null {
  if (!finding) return null
  const exact = changes.find((ch) => ch.linkedFindingId === finding.id)
  if (exact) return exact
  const ruleMatches = changes.filter(
    (ch) =>
      ch.platform === finding.platform &&
      ch.ruleIds &&
      finding.ruleId &&
      ch.ruleIds.split(',').map((s) => s.trim()).includes(finding.ruleId!),
  )
  if (ruleMatches.length) {
    ruleMatches.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
    return ruleMatches[0]
  }
  return null
}

export interface FindingGroup {
  key: string
  label: string
  findings: Finding[]
  openCount: number
  topRisk: string
}

const RISK_ORDER: Record<string, number> = { Critical: 0, High: 1, Medium: 2, Low: 3 }

export function groupFindingsByArea(findings: Finding[]): FindingGroup[] {
  const m = new Map<string, FindingGroup>()
  for (const f of findings || []) {
    const key = f.ruleId ? `rule:${f.platform || ''}:${f.ruleId}` : 'ungrouped'
    const label = f.ruleId ? (f.platform ? `${f.platform} — ${f.ruleId}` : f.ruleId) : 'Ungrouped'
    if (!m.has(key)) m.set(key, { key, label, findings: [], openCount: 0, topRisk: 'Low' })
    const g = m.get(key)!
    g.findings.push(f)
    if (f.status === 'Open' || f.status === 'In Progress') g.openCount++
    if ((RISK_ORDER[f.risk || ''] ?? 9) < (RISK_ORDER[g.topRisk] ?? 9)) g.topRisk = f.risk || 'Low'
  }
  return [...m.values()].sort(
    (a, b) => b.openCount - a.openCount || b.findings.length - a.findings.length,
  )
}

export const FINDING_SLA_DAYS: Record<string, number> = { Critical: 7, High: 30, Medium: 60, Low: 90 }

export interface SlaStatus {
  state: 'closed' | 'overdue' | 'due-soon' | 'ok'
  days?: number
  overdueDays?: number
}

export function findingSlaStatus(f: Finding): SlaStatus {
  const open = f.status === 'Open' || f.status === 'In Progress'
  if (!open) return { state: 'closed' }
  const sla = FINDING_SLA_DAYS[f.risk || ''] || 90
  const due = new Date(f.createdAt || Date.now()).getTime() + sla * 86400000
  const days = Math.floor((due - Date.now()) / 86400000)
  if (Date.now() > due) return { state: 'overdue', overdueDays: Math.abs(days) }
  if (days <= 3) return { state: 'due-soon', days }
  return { state: 'ok', days }
}

export function lastReviewDate(rule: FirewallRule, reviews: Review[]): string | null {
  if (rule.lastReviewedAt) return rule.lastReviewedAt
  const rel = (reviews || []).filter(
    (rv) => rv.ruleInternalId === rule.id || (rv.ruleId && rv.ruleId === rule.ruleId),
  )
  if (!rel.length) return null
  return rel.reduce((a, b) => (new Date(a.createdAt!) > new Date(b.createdAt!) ? a : b)).createdAt ?? null
}

/* ---------------- sequence numbers (mutate config) ---------------- */

export function nextCrNumber(config: FirewallConfig): string {
  const n = config.nextCrNumber || 1
  config.nextCrNumber = n + 1
  return 'CR-' + String(n).padStart(5, '0')
}

export function nextFindingId(config: FirewallConfig): string {
  const n = config.nextFindingNumber || 1
  config.nextFindingNumber = n + 1
  return 'F-' + String(n).padStart(3, '0')
}

/* ---------------- filter + sort + export ---------------- */

export interface RulesFilter {
  platform: string
  compliance: string
  search: string
  sortCol: string
  sortDir: 1 | -1
}

export const DEFAULT_RULES_FILTER: RulesFilter = {
  platform: 'all',
  compliance: 'all',
  search: '',
  sortCol: 'ruleId',
  sortDir: 1,
}

export function filterRules(rules: FirewallRule[], f: RulesFilter): FirewallRule[] {
  const out = (rules || []).filter((r) => {
    if (f.platform !== 'all' && r.platform !== f.platform) return false
    if (f.compliance !== 'all' && r.compliance !== f.compliance) return false
    if (f.search) {
      const q = f.search.toLowerCase()
      if (!JSON.stringify(r).toLowerCase().includes(q)) return false
    }
    return true
  })
  const { sortCol, sortDir } = f
  const key = (r: FirewallRule): string => {
    switch (sortCol) {
      case 'platform':
        return r.platform || ''
      case 'action':
        return r.action || ''
      case 'compliance':
        return r.compliance || ''
      case 'owner':
        return r.owner || ''
      case 'direction':
        return r.direction || ''
      default:
        return (r.ruleId || '').toLowerCase()
    }
  }
  return out.sort((a, b) => {
    const av = key(a)
    const bv = key(b)
    return av < bv ? -sortDir : av > bv ? sortDir : 0
  })
}

export function exportRulesCsv(
  scope: ExportScope,
  all: FirewallRule[],
  filtered: FirewallRule[],
  reviews: Review[],
) {
  const source = scope === 'view' ? filtered : all
  const rows = source.map((r) => {
    const lr = lastReviewDate(r, reviews)
    return [
      r.platform,
      r.ruleId,
      r.name ?? '',
      r.direction ?? '',
      r.action ?? '',
      r.source ?? '',
      r.destination ?? '',
      r.compliance || 'Needs Review',
      lr ? fmtDate(lr) : '',
    ]
  })
  downloadCsv(
    'firewall-rules-review' + (scope === 'view' ? '-filtered' : '') + '-' + csvDate() + '.csv',
    ['Platform', 'Rule ID', 'Name', 'Direction', 'Action', 'Source', 'Destination', 'Compliance', 'Last Reviewed'],
    rows,
  )
}

/* ---------------- import normalize + merge ---------------- */

function pick(obj: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '') return obj[k]
    const lk = Object.keys(obj).find((kk) => kk.toLowerCase() === k.toLowerCase())
    if (lk && obj[lk] !== undefined && obj[lk] !== null && obj[lk] !== '') return obj[lk]
  }
  return undefined
}

interface NormalizedRule {
  ruleId: string
  name: string
  notes: string
  direction: string
  protocol: string
  source: string
  destination: string
  sourcePort: string
  destPort: string
  action: string
  priority: string
  owner: string
  justification: string
}

const flatten = (v: unknown): string => (Array.isArray(v) ? v.join(', ') : v == null ? '' : String(v))

function normalizeOne(r: Record<string, unknown>, platform: string): NormalizedRule {
  const props = (r.properties as Record<string, unknown>) || r
  let ruleId =
    pick(r, ['Rule ID', 'ruleId', 'rule_id', 'id']) ??
    (platform === 'Azure NSG'
      ? pick(r, ['name', 'Name'])
      : pick(r, ['name', 'Name', 'rule name', 'Rule Name']))
  if (typeof ruleId === 'string' && ruleId.includes('/')) {
    const parts = ruleId.split('/')
    ruleId = parts[parts.length - 1]
  }
  const name = pick(r, ['Rule Name', 'rule name', 'NSG Name', 'nsg_name', 'displayName', 'Name']) ?? ruleId
  const notes = pick(r, ['Notes', 'notes', 'description', 'Description'])
  const direction = pick(props, ['direction', 'Direction']) ?? pick(r, ['direction', 'Direction']) ?? 'Any'
  const protocol = pick(props, ['protocol', 'Protocol']) ?? pick(r, ['protocol', 'Protocol']) ?? 'Any'
  const source =
    pick(props, ['sourceAddressPrefix', 'sourceAddressPrefixes', 'source']) ??
    pick(r, ['Source', 'source', 'Source IPs', 'sourceIps']) ??
    'Any'
  const destination =
    pick(props, ['destinationAddressPrefix', 'destinationAddressPrefixes', 'destination']) ??
    pick(r, ['Destination', 'destination', 'Destination IPs', 'destinationIps', 'Destination Countries']) ??
    'Any'
  const sourcePort =
    pick(props, ['sourcePortRange', 'sourcePortRanges']) ?? pick(r, ['Source Port', 'sourcePort', 'source_port']) ?? ''
  const destPort =
    pick(props, ['destinationPortRange', 'destinationPortRanges']) ??
    pick(r, ['Destination Port', 'destPort', 'dest_port', 'destinationPort', 'Services']) ??
    ''
  const action = pick(props, ['access', 'Action']) ?? pick(r, ['Action', 'action', 'State']) ?? 'Allow'
  const priority = pick(props, ['priority', 'Priority']) ?? pick(r, ['Priority', 'priority', 'Order']) ?? ''
  const owner = pick(r, ['Rule Owner', 'owner', 'rule_owner', 'assignee']) ?? ''
  const justification = pick(r, ['Business Justification', 'justification', 'business_justification']) ?? ''
  return {
    ruleId: flatten(ruleId).trim(),
    name: flatten(name).trim(),
    notes: flatten(notes).trim(),
    direction: flatten(direction),
    protocol: flatten(protocol),
    source: flatten(source),
    destination: flatten(destination),
    sourcePort: flatten(sourcePort),
    destPort: flatten(destPort),
    action: flatten(action),
    priority: flatten(priority),
    owner: flatten(owner),
    justification: flatten(justification),
  }
}

export function normalizeRules(rows: unknown, platform: string): NormalizedRule[] {
  if (!Array.isArray(rows)) return []
  return rows.map((r) => normalizeOne(r as Record<string, unknown>, platform)).filter((r) => r.ruleId)
}

/** Parse a pasted/uploaded JSON or CSV blob into an array of row objects. */
export function parseImport(text: string): unknown[] {
  const t = text.trim()
  if (!t) return []
  try {
    const j = JSON.parse(t)
    if (Array.isArray(j)) return j
    if (j && typeof j === 'object') {
      const o = j as Record<string, unknown>
      for (const k of ['value', 'rules', 'data', 'list']) if (Array.isArray(o[k])) return o[k] as unknown[]
      return [j]
    }
  } catch {
    // fall through to CSV
  }
  const lines = t.split(/\r?\n/).filter((l) => l.trim())
  if (lines.length < 2) return []
  const header = splitCsv(lines[0])
  return lines.slice(1).map((line) => {
    const cells = splitCsv(line)
    const row: Record<string, string> = {}
    header.forEach((h, i) => (row[h.trim()] = (cells[i] ?? '').trim()))
    return row
  })
}

function splitCsv(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let q = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (q) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"'
        i++
      } else if (c === '"') q = false
      else cur += c
    } else if (c === '"') q = true
    else if (c === ',') {
      out.push(cur)
      cur = ''
    } else cur += c
  }
  out.push(cur)
  return out
}

/** Merge normalized rules into data (mutates). Preserves human decisions; flags missing as Stale. */
export function mergeRules(
  data: FirewallData,
  platform: string,
  incoming: NormalizedRule[],
  source: string,
  userEmail: string,
): { added: number; updated: number; stale: number } {
  const now = new Date().toISOString()
  incoming = incoming.filter((r) => r && r.ruleId)
  const incomingIds = new Set(incoming.map((r) => r.ruleId))
  let added = 0
  let updated = 0
  let stale = 0

  for (const inc of incoming) {
    const existing = data.rules.find((r) => r.platform === platform && r.ruleId === inc.ruleId)
    if (existing) {
      existing.name = inc.name ?? existing.name
      existing.notes = inc.notes ?? existing.notes
      existing.direction = inc.direction ?? existing.direction
      existing.protocol = inc.protocol ?? existing.protocol
      existing.source = inc.source ?? existing.source
      existing.destination = inc.destination ?? existing.destination
      existing.sourcePort = inc.sourcePort ?? existing.sourcePort
      existing.destPort = inc.destPort ?? existing.destPort
      existing.action = inc.action ?? existing.action
      existing.priority = inc.priority ?? existing.priority
      if (existing.compliance === 'Stale') existing.compliance = 'Needs Review'
      existing.lastSyncedAt = now
      existing.lastSyncSource = source
      existing.updatedAt = now
      existing.updatedBy = userEmail
      updated++
    } else {
      data.rules.push({
        id: genId(),
        platform,
        ruleId: inc.ruleId,
        name: inc.name || '',
        notes: inc.notes || '',
        direction: inc.direction || 'Any',
        protocol: inc.protocol || 'Any',
        source: inc.source || 'Any',
        destination: inc.destination || 'Any',
        sourcePort: inc.sourcePort || '',
        destPort: inc.destPort || '',
        action: inc.action || 'Allow',
        priority: inc.priority || '',
        owner: inc.owner || '',
        compliance: 'Needs Review',
        justification: inc.justification || '',
        extraNotes: '',
        lastSyncedAt: now,
        lastSyncSource: source,
        createdAt: now,
        createdBy: userEmail,
        updatedAt: now,
        updatedBy: userEmail,
      })
      added++
    }
  }

  for (const r of data.rules) {
    if (r.platform === platform && !incomingIds.has(r.ruleId)) {
      if (r.compliance !== 'Stale') {
        r.compliance = 'Stale'
        r.staleSince = now
        stale++
      }
    }
  }

  data.syncHistory.push({ platform, source, added, updated, stale, runAt: now, runBy: userEmail })
  return { added, updated, stale }
}

/* ---------------- review cadence ---------------- */

const CADENCE_KEY = 'fe_review_cadence'
export function getReviewCadence(): number {
  return parseInt(localStorage.getItem(CADENCE_KEY) || '90', 10)
}
export function setReviewCadence(days: number) {
  localStorage.setItem(CADENCE_KEY, String(days))
}

/* ---------------- seed data (reset-to-seed) ---------------- */

export function seedFirewallData(): FirewallData {
  const now = new Date().toISOString()
  const stamp = <T extends object>(arr: T[]) =>
    arr.map((item) => ({ ...item, createdAt: now, createdBy: 'system-seed', updatedAt: now, updatedBy: 'system-seed' }))
  const rules: FirewallRule[] = [
    { id: genId(), platform: 'SentinelOne', ruleId: 'S1-001', name: 'Block DeepSeek', direction: 'Any', protocol: 'Any', source: 'Any', destination: 'deepseek.com, chat.deepseek.com, www.deepseek.com, api.deepseek.com, cdn.deepseek.com', action: 'Deny', owner: 'Wesley Hatmaker', compliance: 'Compliant', justification: 'Unsafe' },
    { id: genId(), platform: 'SentinelOne', ruleId: 'S1-002', name: 'Allow WFM Nice', direction: 'Any', protocol: 'Any', source: 'Any', destination: 'WFM4596512-NICEWFM.NICEINCONTACT.COM', action: 'Allow', owner: 'Wesley Hatmaker', compliance: 'Compliant', justification: 'Allow the Workforce Management Application Access to the network.' },
    { id: genId(), platform: 'SentinelOne', ruleId: 'S1-003', name: 'Allow Java Network access', direction: 'Any', protocol: 'Any', source: 'C:\\Program Files\\NICE_WFM\\jre\\bin\\javaw.exe', destination: 'Any', action: 'Allow', owner: 'Wesley Hatmaker', compliance: 'Compliant', justification: 'Allow the Workforce Management Application Access to the network.' },
    { id: genId(), platform: 'Azure NSG', ruleId: 'NSG-001', name: 'aadds-nsg', notes: 'AllowRd', direction: 'Inbound', protocol: 'TCP', source: 'VirtualNetwork', sourcePort: 'Any', destination: 'Any', destPort: '3389', action: 'Allow', compliance: 'Needs Review' },
    { id: genId(), platform: 'Azure NSG', ruleId: 'NSG-002', name: 'aadds-nsg', notes: 'AllowPSRemoting', direction: 'Inbound', protocol: 'TCP', source: 'AzureActiveDirectoryDomainServices', sourcePort: 'Any', destination: 'Any', destPort: '5986', action: 'Allow', compliance: 'Compliant' },
    { id: genId(), platform: 'Azure NSG', ruleId: 'NSG-003', name: 'aadds-nsg', notes: 'AllowCidrBlockCustom8080Inbound', direction: 'Inbound', protocol: 'Any', source: '10.1.0.8', sourcePort: 'Any', destination: 'Any', destPort: '8080', action: 'Allow', compliance: 'Needs Review' },
    { id: genId(), platform: 'Azure NSG', ruleId: 'NSG-004', name: 'CData-nsg', notes: 'AllowMyIpAddressRDPInbound', direction: 'Inbound', protocol: 'TCP', source: '135.134.230.215, 69.21.202.170', sourcePort: 'Any', destination: 'Any', destPort: '3389', action: 'Allow', compliance: 'Needs Review' },
    { id: genId(), platform: 'Azure NSG', ruleId: 'NSG-005', name: 'CData-VM-nsg', notes: 'Zscaler-DedicatedGateway', direction: 'Inbound', protocol: 'TCP', source: '159.254.84.27, 159.254.84.59', sourcePort: 'Any', destination: 'Any', destPort: '8443', action: 'Allow', compliance: 'Needs Review' },
    { id: genId(), platform: 'Azure NSG', ruleId: 'NSG-006', name: 'CData-VM-nsg', notes: 'ChaseW-HomeIP-HTTPS', direction: 'Inbound', protocol: 'TCP', source: '75.166.232.155, 75.166.226.151, 97.122.102.53', sourcePort: 'Any', destination: 'Any', destPort: '8443', action: 'Allow', compliance: 'Compliant' },
    { id: genId(), platform: 'Azure NSG', ruleId: 'NSG-007', name: 'CData-VM-nsg', notes: 'Rajan-HomeIP-HTTPS', direction: 'Inbound', protocol: 'TCP', source: '172.59.188.100 and others', sourcePort: 'Any', destination: 'Any', destPort: '8443', action: 'Allow', compliance: 'Compliant' },
    { id: genId(), platform: 'Azure NSG', ruleId: 'NSG-008', name: 'CData-VM-nsg', notes: 'Zak-ssh', direction: 'Inbound', protocol: 'Any', source: '165.225.36.202, 4.151.48.133, 107.199.199.63, 20.225.211.35', sourcePort: 'Any', destination: 'Any', destPort: '22', action: 'Allow', compliance: 'Needs Review' },
    { id: genId(), platform: 'Azure NSG', ruleId: 'NSG-009', name: 'CData-VM-nsg', notes: 'Zak-HTTP', direction: 'Inbound', protocol: 'TCP', source: '107.199.199.63', sourcePort: 'Any', destination: 'Any', destPort: '8443', action: 'Allow', compliance: 'Needs Review' },
    { id: genId(), platform: 'Azure NSG', ruleId: 'NSG-010', name: 'hummingbird-sftp-nsg', notes: 'WebAdmin_Patnode', direction: 'Inbound', protocol: 'Any', source: '135.134.230.215, 69.21.202.170', sourcePort: 'Any', destination: 'Any', destPort: '8080', action: 'Allow', compliance: 'Needs Review' },
    { id: genId(), platform: 'Azure NSG', ruleId: 'NSG-011', name: 'hummingbird-sftp-nsg', notes: 'SSH_Patnode', direction: 'Inbound', protocol: 'Any', source: '135.134.230.215, 69.21.202.170', sourcePort: 'Any', destination: 'Any', destPort: '2222', action: 'Allow', compliance: 'Needs Review' },
    { id: genId(), platform: 'Azure NSG', ruleId: 'NSG-012', name: 'hummingbird-sftp-nsg', notes: 'LetsEncrypt', direction: 'Inbound', protocol: 'TCP', source: 'Any', sourcePort: 'Any', destination: 'Any', destPort: '80', action: 'Allow', compliance: 'Needs Review' },
    { id: genId(), platform: 'Azure NSG', ruleId: 'NSG-013', name: 'hummingbird-sftp-nsg', notes: 'Michael_Whitelist_IP', direction: 'Inbound', protocol: 'Any', source: '24.152.164.81', sourcePort: 'Any', destination: 'Any', destPort: '8080', action: 'Allow', compliance: 'Needs Review' },
    { id: genId(), platform: 'Azure NSG', ruleId: 'NSG-014', name: 'nsg-cae-vnet-dev', notes: 'allow-anthropic', direction: 'Outbound', protocol: 'TCP', source: 'Any', sourcePort: 'Any', destination: 'Internet', destPort: '443', action: 'Allow', compliance: 'Compliant' },
    { id: genId(), platform: 'Azure NSG', ruleId: 'NSG-015', name: 'nsg-cae-vnet-dev', notes: 'allow-azure-dns', direction: 'Outbound', protocol: 'UDP', source: 'Any', sourcePort: 'Any', destination: '168.63.129.16', destPort: '53', action: 'Allow', compliance: 'Compliant' },
    { id: genId(), platform: 'Azure NSG', ruleId: 'NSG-016', name: 'nsg-cae-vnet-dev', notes: 'allow-pe-subnet', direction: 'Outbound', protocol: 'TCP', source: 'Any', sourcePort: 'Any', destination: '10.50.2.0/24', destPort: '443', action: 'Allow', compliance: 'Compliant' },
    { id: genId(), platform: 'Azure NSG', ruleId: 'NSG-017', name: 'nsg-cae-vnet-dev', notes: 'deny-all-outbound', direction: 'Outbound', protocol: 'Any', source: 'Any', sourcePort: 'Any', destination: 'Any', destPort: 'Any', action: 'Deny', compliance: 'Compliant' },
  ]
  const findings: Finding[] = [
    { id: genId(), findingId: 'F-006', platform: 'Azure NSG', ruleId: 'NSG-017', description: 'Auto-generated: Rule NSG-017 on Azure NSG marked as non-review. Justification: deny-all-outbound is by design.', risk: 'Low', recommendation: 'Document and close', status: 'Open' },
  ]
  return {
    rules: stamp(rules),
    findings: stamp(findings),
    changes: [],
    reviews: [],
    syncHistory: [],
    config: { freshserviceConfigured: false, nextCrNumber: 1, nextFindingNumber: 1, azureSyncConfigured: false, s1SyncConfigured: false, zscalerSyncConfigured: false },
  }
}
