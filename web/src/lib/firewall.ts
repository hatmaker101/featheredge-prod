/** Firewall domain model + helpers, ported from index.html. Blob: firewall-data.json. */
import { useBlob } from './hooks'
import { downloadCsv, csvDate, type ExportScope } from './csv'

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
  owner?: string
  compliance?: Compliance
  justification?: string
  notes?: string
  createdAt?: string
  lastModified?: string
  lastReviewedAt?: string
}

export interface Finding {
  id: string
  status?: string
  risk?: string
  [k: string]: unknown
}

export interface Change {
  id: string
  cabStatus?: string
  [k: string]: unknown
}

export interface Review {
  id: string
  ruleInternalId?: string
  ruleId?: string
  outcome?: string
  createdAt?: string
  createdBy?: string
  [k: string]: unknown
}

export interface FirewallData {
  rules: FirewallRule[]
  findings: Finding[]
  changes: Change[]
  reviews: Review[]
  syncHistory?: unknown[]
  config?: Record<string, unknown>
}

const EMPTY: FirewallData = { rules: [], findings: [], changes: [], reviews: [] }

/** Load firewall-data.json. Returns EMPTY on absent (null) so pages render a clean empty state. */
export function useFirewallData() {
  const q = useBlob<FirewallData>(FIREWALL_BLOB)
  return { ...q, data: q.data ?? (q.data === null ? EMPTY : undefined) }
}

export function platformShort(p: string): string {
  if (p === 'SentinelOne') return 'S1'
  if (p === 'Azure NSG') return 'Azure'
  if (p === 'Zscaler') return 'Zscaler'
  return p
}

export function platformClass(p: string): string {
  if (p === 'SentinelOne') return 'platform-s1'
  if (p === 'Azure NSG') return 'platform-azure'
  if (p === 'Zscaler') return 'platform-zscaler'
  return 'hh-badge-neutral'
}

/** Compliance → { badge class, label } for the shared hh-badge. */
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

/** Filter + sort rules — shared by the table render and the "current view" export. */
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

/** Latest review date for a rule, or null — ports lastReviewDate. */
export function lastReviewDate(rule: FirewallRule, reviews: Review[]): string | null {
  if (rule.lastReviewedAt) return rule.lastReviewedAt
  const rel = (reviews || []).filter(
    (rv) => rv.ruleInternalId === rule.id || (rv.ruleId && rv.ruleId === rule.ruleId),
  )
  if (!rel.length) return null
  return rel.reduce((a, b) => (new Date(a.createdAt!) > new Date(b.createdAt!) ? a : b)).createdAt ?? null
}

export function fmtDate(iso?: string | null): string {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleDateString()
  } catch {
    return iso
  }
}

/** CSV export for firewall rules (view = filtered, all = full), matching legacy columns. */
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
