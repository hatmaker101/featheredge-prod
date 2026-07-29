/**
 * Cross-product aggregation helpers, ported from the legacy index.html.
 *
 * The legacy versions read module-level globals (`data`, `idData`, `dlpData`,
 * `vulnData`, `activityData`, `postureHistory`, `patchData`). Here every helper
 * is a PURE function over a {@link World} bundle the caller assembles from the
 * blobs it loaded via `useBlob`. Types are intentionally light and local — the
 * product libs are being written concurrently, so we do NOT import from them.
 */

/* ─── Shared types (generic, in a leaf module) + per-product World slices ─── */

// Generic cross-product types moved to a leaf module (no imports) so the
// product world modules can use them without a runtime cycle back through
// crossproduct. Re-exported because the dashboards import them from here.
import type {
  Finding,
  Entity,
  Vuln,
  SyncRun,
  Review,
  ActivityEvent,
  PostureSnapshot,
} from './worldTypes'
export type {
  Finding,
  Entity,
  Vuln,
  SyncRun,
  Review,
  ActivityEvent,
  PostureSnapshot,
} from './worldTypes'

// Per-product World slices are OWNED by each product (light type + raw-blob
// loader hook) under pages/<product>/<product>World.ts. crossproduct composes
// them; it no longer re-declares product shapes or hard-loads their blobs. The
// type imports are erased, so the only runtime edge is one-directional
// (crossproduct → productWorld) — no cycle.
import { useFirewallWorld, type FirewallData } from '../pages/firewall/firewallWorld'
import { useIdentityWorld, type IdentityData } from '../pages/identity/identityWorld'
import { useDlpWorld, type DlpData } from '../pages/dlp/dlpWorld'
import { useVulnWorld, type VulnData, type PatchData } from '../pages/vulnerabilities/vulnWorld'

export interface ActivityData {
  events?: ActivityEvent[]
}
export interface PostureData {
  snapshots?: PostureSnapshot[]
}

/** Everything the cross-product views read. Any field may be null (not yet loaded). */
export interface World {
  firewall: FirewallData | null
  identity: IdentityData | null
  dlp: DlpData | null
  vuln: VulnData | null
  patch: PatchData | null
  activity: ActivityData | null
  posture: PostureData | null
  taniumReports?: Record<string, number | undefined> | null
}

import { useBlob } from './hooks'

/**
 * Load every blob the cross-product views read and assemble a {@link World}.
 * Preserves the safeLoad 3-state contract PER BLOB: a transient error on one
 * blob leaves its slot null but does NOT block the others — callers render what
 * loaded. `loading` is true only while nothing has resolved yet.
 *
 * Vulnerabilities are read from the AUTHORITATIVE per-CVE record store
 * (+ vulnerability-meta), NOT the best-effort/trimmed legacy vulnerability-data
 * blob — so exec/queue/health rollups match the Vulnerabilities product.
 */
export function useWorld(): { world: World; loading: boolean; anyError: boolean } {
  // Each product owns its slice loader (pages/<product>/<product>World.ts);
  // activity + posture are cross-product blobs loaded here. The vuln hook
  // aggregates its 3 underlying queries, so `parts` below preserves the exact
  // all-pending / any-error contract over every underlying query.
  const firewall = useFirewallWorld()
  const identity = useIdentityWorld()
  const dlp = useDlpWorld()
  const vuln = useVulnWorld()
  const activity = useBlob<ActivityData>('activity-log.json')
  const posture = useBlob<PostureData>('posture-history.json')
  const parts = [firewall, identity, dlp, vuln, activity, posture]
  const world: World = {
    firewall: firewall.data,
    identity: identity.data,
    dlp: dlp.data,
    vuln: vuln.vuln,
    patch: vuln.patch,
    activity: activity.data ?? null,
    posture: posture.data ?? null,
  }
  return {
    world,
    loading: parts.every((q) => q.isPending),
    anyError: parts.some((q) => q.isError),
  }
}

const fw = (w: World) => w.firewall ?? {}
const idd = (w: World) => w.identity ?? {}
const dlpd = (w: World) => w.dlp ?? {}
const vd = (w: World) => w.vuln ?? {}
const act = (w: World) => (w.activity?.events ?? []) as ActivityEvent[]

/* ─────────────────────────── Formatting ─────────────────────────── */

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
export const num = (v: number | null | undefined): string =>
  v == null ? '0' : Number(v).toLocaleString()

/* ─────────────────────────── Compliance buckets ─────────────────────────── */

export interface Buckets {
  compliant: number
  needsReview: number
  nonCompliant: number
  stale: number
  total: number
}
export function bucketCompliance(arr: Entity[]): Buckets {
  const b: Buckets = { compliant: 0, needsReview: 0, nonCompliant: 0, stale: 0, total: 0 }
  for (const e of arr) {
    b.total++
    const c = e.compliance || 'Needs Review'
    if (c === 'Compliant') b.compliant++
    else if (c === 'Non-Compliant') b.nonCompliant++
    else if (c === 'Stale') b.stale++
    else b.needsReview++
  }
  return b
}
function lastSyncOf(hist?: SyncRun[]): string | null {
  const h = [...(hist || [])].sort((a, b) => +new Date(b.runAt) - +new Date(a.runAt))[0]
  return h ? h.runAt : null
}

/* ─────────────────────────── Vulnerability SLA ─────────────────────────── */

export const VULN_SLA: Record<string, { days: number | null; business: boolean }> = {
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
export const VULN_SEV_META: Record<string, { fill: string; ink: string; bg: string }> = {
  Critical: { fill: 'var(--hh-danger-strong)', ink: 'var(--hh-danger-ink)', bg: 'var(--hh-danger-bg)' },
  High: { fill: 'var(--hh-coral)', ink: 'var(--hh-coral-ink)', bg: 'var(--hh-warning-bg)' },
  Medium: { fill: 'var(--hh-amber)', ink: 'var(--hh-amber)', bg: 'var(--hh-amber-bg)' },
  Low: { fill: 'var(--hh-mint)', ink: 'var(--hh-mint-ink)', bg: 'var(--hh-mint-100)' },
}
export function vulnSevMeta(sev?: string) {
  return VULN_SEV_META[sev || ''] || { fill: 'var(--hh-mid)', ink: 'var(--hh-mid)', bg: 'var(--surface-3)' }
}
export function vulnIsOpen(v: Vuln): boolean {
  return v.status === 'Open' || v.status === 'In Progress'
}
function weekend(d: Date) {
  const g = d.getUTCDay()
  return g === 0 || g === 6
}
function addBusinessDays(startMs: number, n: number, holidays: string[]): number {
  const hs = new Set(holidays || [])
  const d = new Date(startMs)
  let a = 0
  while (a < n) {
    d.setUTCDate(d.getUTCDate() + 1)
    if (!weekend(d) && !hs.has(d.toISOString().slice(0, 10))) a++
  }
  return d.getTime()
}
// Per-endpoint SLA: when a CVE carries per-host firstFound, it's measured per
// endpoint and the CVE surfaces its WORST (most-overdue) host. Due is monotonic
// in the start, so the worst host = the earliest firstFound among currently-
// ACTIVE hosts (lastFound within the stale window; tolerates under-reporting).
// Falls back to all hosts if none active, and to slaStart/firstDetected for
// records synced before per-host tracking. (Server twin: handlers/vulnerabilities.js.)
function activeHostStartMs(v: Vuln, config: VulnData['config'], nowMs: number): number | null {
  const hd = (v.hostDates || []).filter((h) => h && h.firstFound)
  if (!hd.length) return null
  const staleMs = (config?.staleCloseDays ?? 3) * 86400000
  const active = hd.filter((h) => h.lastFound && nowMs - (Date.parse(h.lastFound) || 0) <= staleMs)
  const pool = active.length ? active : hd
  let min: number | null = null
  for (const h of pool) {
    const t = Date.parse(h.firstFound || '')
    if (!isNaN(t) && (min == null || t < min)) min = t
  }
  return min
}
function vulnSlaStartMs(v: Vuln, config: VulnData['config'], nowMs: number): number {
  const h = activeHostStartMs(v, config, nowMs)
  return h != null ? h : Date.parse(v.slaStart || v.firstDetected || v.createdAt || '') || nowMs
}
function vulnSlaDue(v: Vuln, config: VulnData['config']): number | null {
  const sla = VULN_SLA[v.severity || ''] || VULN_SLA.Low
  if (sla.days == null) return null
  const start = vulnSlaStartMs(v, config, Date.now())
  return sla.business ? addBusinessDays(start, sla.days, config?.holidays || []) : start + sla.days * 86400000
}
export interface VulnSlaState {
  state: 'closed' | 'none' | 'breach' | 'warning' | 'ok'
  days?: number
  due?: number
}
export function vulnSla(v: Vuln, config?: VulnData['config']): VulnSlaState {
  if (
    v.status === 'Remediated' ||
    v.status === 'Risk Accepted' ||
    v.status === 'False Positive' ||
    v.status === 'Tanium Resolved' ||
    v.status === 'Tanium Resolved - Pending'
  )
    return { state: 'closed' }
  const due = vulnSlaDue(v, config)
  if (due == null) return { state: 'none' }
  const now = Date.now()
  const days = Math.ceil((due - now) / 86400000)
  if (now > due) return { state: 'breach', days: Math.abs(days), due }
  const start = vulnSlaStartMs(v, config, now)
  const warn = config?.warnThreshold || 0.75
  if (due > start && now - start >= (due - start) * warn) return { state: 'warning', days, due }
  return { state: 'ok', days, due }
}

/** SLA state for a SINGLE endpoint (its own firstFound). Mirror of vulnSla, per host. */
export function vulnHostSla(firstFound: string | null | undefined, v: Vuln, config?: VulnData['config']): VulnSlaState {
  if (
    v.status === 'Remediated' ||
    v.status === 'Risk Accepted' ||
    v.status === 'False Positive' ||
    v.status === 'Tanium Resolved' ||
    v.status === 'Tanium Resolved - Pending'
  )
    return { state: 'closed' }
  const sla = VULN_SLA[v.severity || ''] || VULN_SLA.Low
  if (sla.days == null) return { state: 'none' }
  const start = Date.parse(firstFound || '') || Date.now()
  const due = sla.business ? addBusinessDays(start, sla.days, config?.holidays || []) : start + sla.days * 86400000
  const now = Date.now()
  const days = Math.ceil((due - now) / 86400000)
  if (now > due) return { state: 'breach', days: Math.abs(days), due }
  const warn = config?.warnThreshold || 0.75
  if (due > start && now - start >= (due - start) * warn) return { state: 'warning', days, due }
  return { state: 'ok', days, due }
}

/* ─────────────────────────── Finding SLA + MTTR ─────────────────────────── */

export const FINDING_SLA_DAYS: Record<string, number> = { Critical: 7, High: 30, Medium: 60, Low: 90 }
export interface FindingSlaState {
  state: 'closed' | 'overdue' | 'due-soon' | 'ok'
  overdueDays?: number
  days?: number
  dueDate?: string
}
export function findingSlaStatus(f: Finding): FindingSlaState {
  const open = f.status === 'Open' || f.status === 'In Progress'
  if (!open) return { state: 'closed' }
  const sla = FINDING_SLA_DAYS[f.risk || ''] || 90
  const due = new Date(f.createdAt || '').getTime() + sla * 86400000
  const days = Math.floor((due - Date.now()) / 86400000)
  if (Date.now() > due) return { state: 'overdue', overdueDays: Math.abs(days), dueDate: new Date(due).toISOString() }
  if (days <= 3) return { state: 'due-soon', days, dueDate: new Date(due).toISOString() }
  return { state: 'ok', days, dueDate: new Date(due).toISOString() }
}
export function allFindingsFlat(w: World): Array<Finding & { product: string }> {
  return [
    ...(fw(w).findings || []).map((f) => ({ ...f, product: 'Firewall' })),
    ...(idd(w).findings || []).map((f) => ({ ...f, product: 'Identity' })),
    ...(dlpd(w).findings || []).map((f) => ({ ...f, product: 'DLP' })),
  ]
}
export function computeMttr(w: World): { avgDays: number | null; count: number } {
  const resolved = allFindingsFlat(w).filter((f) => f.status === 'Resolved')
  let totalDays = 0
  let n = 0
  for (const f of resolved) {
    const end = f.resolvedAt || f.updatedAt
    if (!f.createdAt || !end) continue
    const d = (+new Date(end) - +new Date(f.createdAt)) / 86400000
    if (d >= 0) {
      totalDays += d
      n++
    }
  }
  return { avgDays: n ? Math.round(totalDays / n) : null, count: n }
}
export function overdueFindings(w: World): Array<Finding & { product: string }> {
  return allFindingsFlat(w).filter((f) => findingSlaStatus(f).state === 'overdue')
}

/* ─────────────────────────── Review cadence ─────────────────────────── */

export const REVIEW_CADENCE_DEFAULT = 90
export const REVIEW_DUE_SOON_DAYS = 14
export const PRIV_ROLE_CADENCE_DEFAULT = 30

export function getReviewCadence(): number {
  const v = parseInt(localStorage.getItem('fe_review_cadence') || '', 10)
  return v && v > 0 ? v : REVIEW_CADENCE_DEFAULT
}
export function setReviewCadence(n: number | string): void {
  const v = parseInt(String(n), 10)
  if (!v || v < 1) return
  localStorage.setItem('fe_review_cadence', String(v))
}
export function getPrivRoleCadence(): number {
  const v = parseInt(localStorage.getItem('fe_privrole_cadence') || '', 10)
  return v && v > 0 ? v : PRIV_ROLE_CADENCE_DEFAULT
}

export interface ReviewState {
  state: 'never' | 'overdue' | 'due-soon' | 'current'
  label: string
  cls: string
  overdueDays: number | null
  dueDate: string | null
}
export function reviewStatus(lastReviewedAt?: string | null, cadenceDays?: number): ReviewState {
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
    return {
      state: 'due-soon',
      label: `Due ${daysToDue}d`,
      cls: 'hh-badge-warning',
      overdueDays: 0,
      dueDate: new Date(due).toISOString(),
    }
  return { state: 'current', label: 'Current', cls: 'hh-badge-success', overdueDays: 0, dueDate: new Date(due).toISOString() }
}
function lastReviewDate(
  entity: Record<string, unknown>,
  reviews: Review[] | undefined,
  matchFn: (r: Review) => boolean,
): string | null {
  if (typeof entity.lastReviewedAt === 'string') return entity.lastReviewedAt
  const rel = (reviews || []).filter(matchFn)
  if (!rel.length) return null
  return rel.reduce((a, b) => (new Date(a.createdAt || 0) > new Date(b.createdAt || 0) ? a : b)).createdAt || null
}

export interface ReviewDueItem {
  product: string
  type: string
  name: string
  lastReviewedAt: string | null
  state: ReviewState['state']
  overdueDays: number | null
  privileged?: boolean
}
export interface ReviewsDue {
  items: ReviewDueItem[]
  overdue: ReviewDueItem[]
  dueSoon: ReviewDueItem[]
  current: number
  total: number
}
export function getReviewsDue(w: World): ReviewsDue {
  const items: ReviewDueItem[] = []
  const add = (
    product: string,
    type: string,
    name: string | undefined,
    lastReviewedAt: string | null,
    cadenceDays?: number,
    extra?: Partial<ReviewDueItem>,
  ) => {
    const s = reviewStatus(lastReviewedAt, cadenceDays)
    items.push({ product, type, name: name || '—', lastReviewedAt, state: s.state, overdueDays: s.overdueDays, ...(extra || {}) })
  }
  const F = fw(w)
  const I = idd(w)
  const D = dlpd(w)
  for (const r of (F.rules || []) as Array<Record<string, unknown>>) {
    if (r.compliance === 'Stale') continue
    add(
      'Firewall',
      'Rule',
      (r.name as string) || (r.ruleId as string),
      lastReviewDate(r, F.reviews, (rv: Review) => rv.ruleInternalId === r.id || (!!rv.ruleId && rv.ruleId === r.ruleId)),
    )
  }
  for (const g of (I.groups || []) as Array<Record<string, unknown>>) {
    if (g.compliance === 'Stale') continue
    add('Identity', 'Group', g.displayName as string, lastReviewDate(g, I.reviews, (rv: Review) => rv.groupId === g.groupId))
  }
  for (const ra of (I.roles || []) as Array<Record<string, unknown>>) {
    if (ra.compliance === 'Stale') continue
    add('Identity', 'Role', `${ra.principalName} — ${ra.roleName}`, (ra.lastReviewedAt as string) || null)
  }
  for (const a of (I.externalAccounts || []) as Array<Record<string, unknown>>) {
    if (a.compliance === 'Stale') continue
    add('Identity', 'Guest', a.displayName as string, lastReviewDate(a, I.reviews, (rv: Review) => rv.accountId === a.accountId))
  }
  for (const a of (I.apps || []) as Array<Record<string, unknown>>) {
    if (a.compliance === 'Stale') continue
    add('Identity', 'App', a.displayName as string, lastReviewDate(a, I.reviews, (rv: Review) => rv.appId === a.appObjectId))
  }
  for (const p of (D.policies || []) as Array<Record<string, unknown>>) {
    if (p.compliance === 'Stale') continue
    add('DLP', 'Policy', p.name as string, lastReviewDate(p, D.reviews, (rv: Review) => rv.policyId === (p.policyId || p.ruleId)))
  }
  const privCad = getPrivRoleCadence()
  for (const dr of (I.directoryRoles || []) as Array<Record<string, unknown>>) {
    const cad = dr.isPrivileged ? privCad : getReviewCadence()
    add(
      'Identity',
      dr.isPrivileged ? 'Privileged Role' : 'Directory Role',
      dr.roleName as string,
      (dr.lastReviewedAt as string) || null,
      cad,
      { privileged: !!dr.isPrivileged },
    )
  }
  const overdue = items.filter((i) => i.state === 'overdue' || i.state === 'never')
  const dueSoon = items.filter((i) => i.state === 'due-soon')
  const current = items.filter((i) => i.state === 'current')
  return { items, overdue, dueSoon, current: current.length, total: items.length }
}

/* ─────────────────────────── Drift / sync errors ─────────────────────────── */

export function recentDrift(w: World, sinceMs?: number): ActivityEvent[] {
  const cut = sinceMs ? Date.now() - sinceMs : 0
  return act(w).filter((e) => (e.action || '').startsWith('Drift') && (!cut || +new Date(e.ts) >= cut))
}
export function recentSyncErrors(w: World, sinceMs?: number): ActivityEvent[] {
  const cut = sinceMs ? Date.now() - sinceMs : 0
  return act(w)
    .filter(
      (e) =>
        (e.action === 'Sync error' || (e.action || '').startsWith('Sync incomplete')) &&
        (!cut || +new Date(e.ts) >= cut),
    )
    .sort((a, b) => +new Date(b.ts) - +new Date(a.ts))
}

/* ─────────────────────────── Exec posture ─────────────────────────── */

export interface ExecProduct {
  key: string
  name: string
  buckets: Buckets
  openFindings: number
  lastSync: string | null
}
export interface ExecPosture {
  products: ExecProduct[]
  totalEntities: number
  compliant: number
  compliancePct: number
  openFindings: number
  findingsByRisk: Record<string, number>
  due: ReviewsDue
  driftHigh: number
}
export function computeExecPosture(w: World): ExecPosture {
  const V = vd(w)
  const raw = [
    {
      key: 'firewall',
      name: 'Firewall',
      entities: (fw(w).rules || []) as Entity[],
      findings: (fw(w).findings || []) as Finding[],
      lastSync: lastSyncOf(fw(w).syncHistory),
    },
    {
      key: 'identity',
      name: 'Identity',
      entities: [
        ...((idd(w).groups || []) as Entity[]),
        ...((idd(w).roles || []) as Entity[]),
        ...((idd(w).externalAccounts || []) as Entity[]),
        ...((idd(w).apps || []) as Entity[]),
      ],
      findings: (idd(w).findings || []) as Finding[],
      lastSync: lastSyncOf(idd(w).syncHistory),
    },
    {
      key: 'dlp',
      name: 'DLP',
      entities: (dlpd(w).policies || []) as Entity[],
      findings: (dlpd(w).findings || []) as Finding[],
      lastSync: lastSyncOf(dlpd(w).syncHistory),
    },
    {
      key: 'vulnerabilities',
      name: 'Vulnerabilities',
      entities: (V.vulns || []).map((v) => ({
        compliance:
          v.status === 'Remediated' ||
          v.status === 'Risk Accepted' ||
          v.status === 'False Positive' ||
          v.status === 'Tanium Resolved' ||
          v.status === 'Tanium Resolved - Pending'
            ? 'Compliant'
            : vulnSla(v, V.config).state === 'breach'
              ? 'Non-Compliant'
              : 'Needs Review',
      })) as Entity[],
      findings: (V.vulns || []).filter(vulnIsOpen).map((v) => ({ status: 'Open', risk: v.severity })) as Finding[],
      lastSync: lastSyncOf(V.syncHistory),
    },
  ]
  const products: ExecProduct[] = raw.map((p) => ({
    key: p.key,
    name: p.name,
    lastSync: p.lastSync,
    buckets: bucketCompliance(p.entities),
    openFindings: (p.findings || []).filter((f) => f.status === 'Open' || f.status === 'In Progress').length,
  }))

  const allFindings = [...(fw(w).findings || []), ...(idd(w).findings || []), ...(dlpd(w).findings || [])]
  const openFindings = allFindings.filter((f) => f.status === 'Open' || f.status === 'In Progress')
  const findingsByRisk: Record<string, number> = { Critical: 0, High: 0, Medium: 0, Low: 0 }
  for (const f of openFindings) {
    const r = f.risk || 'Low'
    if (findingsByRisk[r] != null) findingsByRisk[r]++
  }
  const totalEntities = products.reduce((s, p) => s + p.buckets.total, 0)
  const compliant = products.reduce((s, p) => s + p.buckets.compliant, 0)
  const due = getReviewsDue(w)
  const driftHigh = recentDrift(w, 7 * 86400000).filter((e) => /high|critical/i.test(e.severity || '')).length
  return {
    products,
    totalEntities,
    compliant,
    compliancePct: totalEntities ? Math.round((compliant / totalEntities) * 100) : 0,
    openFindings: openFindings.length,
    findingsByRisk,
    due,
    driftHigh,
  }
}

/* ─────────────────────────── Risk scoring ─────────────────────────── */

function openFindingsByRiskFor(findings?: Finding[]) {
  const o = { critical: 0, high: 0, medium: 0 }
  for (const f of findings || []) {
    if (!(f.status === 'Open' || f.status === 'In Progress')) continue
    const r = (f.risk || '').toLowerCase()
    if (r === 'critical') o.critical++
    else if (r === 'high') o.high++
    else if (r === 'medium') o.medium++
  }
  return o
}
export interface RiskLevel {
  label: string
  cls: string
  color: string
}
export function riskLevel(score: number): RiskLevel {
  return score >= 75
    ? { label: 'Critical', cls: 'hh-badge-danger', color: 'var(--hh-danger,#dc2626)' }
    : score >= 50
      ? { label: 'High', cls: 'hh-badge-danger', color: '#ea580c' }
      : score >= 25
        ? { label: 'Moderate', cls: 'hh-badge-warning', color: '#b45309' }
        : { label: 'Low', cls: 'hh-badge-success', color: '#15803d' }
}
export interface RiskScores {
  products: Array<{ key: string; name: string; score: number; total: number; level: RiskLevel }>
  org: number
  orgLevel: RiskLevel
}
export function computeRiskScores(w: World): RiskScores {
  const posture = computeExecPosture(w)
  const V = vd(w)
  const findingsByProduct: Record<string, ReturnType<typeof openFindingsByRiskFor>> = {
    Firewall: openFindingsByRiskFor(fw(w).findings),
    Identity: openFindingsByRiskFor(idd(w).findings),
    DLP: openFindingsByRiskFor(dlpd(w).findings),
    Vulnerabilities: openFindingsByRiskFor(
      (V.vulns || []).filter(vulnIsOpen).map((v) => ({ status: 'Open', risk: v.severity }) as Finding),
    ),
  }
  const products = posture.products.map((pr) => {
    const t = pr.buckets.total || 1
    const of = findingsByProduct[pr.name] || { critical: 0, high: 0, medium: 0 }
    let s = 0
    s += (pr.buckets.nonCompliant / t) * 55
    s += (pr.buckets.stale / t) * 15
    s += (pr.buckets.needsReview / t) * 10
    s += Math.min(30, of.critical * 15 + of.high * 7 + of.medium * 2)
    const overdueP = posture.due.overdue.filter((i) => i.product === pr.name).length
    s += Math.min(15, (overdueP / t) * 15)
    const score = Math.min(100, Math.round(s))
    return { key: pr.key, name: pr.name, score, total: pr.buckets.total, level: riskLevel(score) }
  })
  const totalE = products.reduce((a, p) => a + p.total, 0) || 1
  const org = Math.round(products.reduce((a, p) => a + p.score * p.total, 0) / totalE)
  return { products, org, orgLevel: riskLevel(org) }
}

/* ─────────────────────────── Toxic combinations ─────────────────────────── */

const EXT_DORMANT_DAYS = 90
const emailKey = (s?: string) => (s || '').trim().toLowerCase()
export interface Combo {
  id: string
  severity: string
  slug: string
  route: string
  title: string
  detail: string
}
export function computeToxicCombos(w: World): Combo[] {
  const combos: Combo[] = []
  const I = idd(w) as Record<string, Array<Record<string, unknown>>>
  const apps = I.apps || []
  const roles = I.roles || []
  const guests = I.externalAccounts || []
  const members = I.memberAccounts || []
  const idx = new Map<string, { type: string; acct: Record<string, unknown> }>()
  for (const a of members) {
    const k = emailKey((a.mail as string) || (a.userPrincipalName as string))
    if (k) idx.set(k, { type: 'Member', acct: a })
  }
  for (const a of guests) {
    const k = emailKey((a.mail as string) || (a.userPrincipalName as string))
    if (k && !idx.has(k)) idx.set(k, { type: 'Guest', acct: a })
  }
  for (const app of apps) {
    const highRisk = (app.highRiskPerms as string[]) || []
    const expired = (app.expiredCount as number) || 0
    const expiring = (app.expiringCount as number) || 0
    if (highRisk.length && (expired > 0 || expiring > 0)) {
      const credTxt = [expired ? expired + ' expired' : '', expiring ? expiring + ' expiring' : '']
        .filter(Boolean)
        .join(' / ')
      combos.push({
        id: 'app-cred:' + app.appObjectId,
        severity: 'critical',
        slug: 'identity',
        route: 'identity/id-apps',
        title: 'Over-privileged app with aging credentials',
        detail: `${app.displayName}: ${highRisk.join(', ')} · ${credTxt} cred(s)`,
      })
    }
  }
  const privRe = /owner|admin|contributor|user access administrator|global/i
  for (const r of roles) {
    if (r.compliance === 'Stale') continue
    const priv = privRe.test((r.roleName as string) || '')
    const k = emailKey(r.principalEmail as string)
    const match = k ? idx.get(k) : null
    if (match && match.type === 'Guest') {
      combos.push({
        id: 'guest-role:' + r.assignmentId,
        severity: priv ? 'high' : 'medium',
        slug: 'identity',
        route: 'identity/id-roles',
        title: priv ? 'Guest holds a privileged Azure role' : 'Guest holds an Azure role',
        detail: `${r.principalName} (guest) → ${r.roleName}`,
      })
    }
    if (priv && match) {
      const acct = match.acct
      if (acct.accountEnabled === false)
        combos.push({
          id: 'disabled-priv:' + r.assignmentId,
          severity: 'critical',
          slug: 'identity',
          route: 'identity/id-roles',
          title: 'Disabled account still holds a privileged role',
          detail: `${r.principalName} → ${r.roleName} (account disabled)`,
        })
      else if (acct.dormantDays != null && (acct.dormantDays as number) > EXT_DORMANT_DAYS)
        combos.push({
          id: 'dormant-priv:' + r.assignmentId,
          severity: 'high',
          slug: 'identity',
          route: 'identity/id-roles',
          title: 'Privileged role held by a dormant account',
          detail: `${r.principalName} → ${r.roleName} (dormant ${acct.dormantDays}d)`,
        })
    }
  }
  const order: Record<string, number> = { critical: 0, high: 1, medium: 2, info: 3 }
  combos.sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9))
  return combos
}

/* ─────────────────────────── Critical exposures ─────────────────────────── */

export type ExpoCategory = 'endpoint' | 'identity' | 'data' | 'network'
export interface Exposure {
  severity: string
  category: ExpoCategory
  title: string
  detail: string
  route: string
  /** Accountable owner. Joined from finding.assigned / vuln assignee; 'Unassigned' when unknown. */
  owner: string
  /** Remediation target (ISO) — finding/vuln SLA due, or now + severity SLA for synthesized combos. Null if none. */
  targetDate: string | null
}
/** Calendar-day SLA per severity, used to synthesize a target date for toxic-combo exposures (which carry none). */
const COMBO_SLA_DAYS: Record<string, number> = { Critical: 7, High: 15, Medium: 30, Low: 60 }
function expoSevLabel(sev?: string): string {
  return /critical/i.test(sev || '')
    ? 'Critical'
    : /high/i.test(sev || '')
      ? 'High'
      : /medium/i.test(sev || '')
        ? 'Medium'
        : /low/i.test(sev || '')
          ? 'Low'
          : sev || 'Medium'
}
export function computeExecExposures(w: World): Exposure[] {
  const out: Exposure[] = []
  const now = Date.now()
  let combos: Combo[] = []
  try {
    combos = computeToxicCombos(w)
  } catch {
    /* tolerate */
  }
  for (const co of combos) {
    const sev = expoSevLabel(co.severity)
    out.push({
      severity: sev,
      category: 'identity', // app-credential combos are an identity/access concern (no separate "app access" lane)
      title: co.title,
      detail: co.detail,
      route: co.route || 'identity/id-roles',
      // Toxic combos carry no assignee — surface as unowned and give a severity-based target.
      owner: 'Unassigned',
      targetDate: new Date(now + (COMBO_SLA_DAYS[sev] ?? 30) * 86400000).toISOString(),
    })
  }
  const isOpen = (f: Finding) => f.status === 'Open' || f.status === 'In Progress'
  for (const f of fw(w).findings || []) {
    if (!isOpen(f)) continue
    out.push({
      severity: expoSevLabel(f.risk),
      category: 'network',
      title: f.description || 'Firewall finding ' + (f.findingId || ''),
      detail: [f.platform, f.ruleId, f.findingId].filter(Boolean).join(' · ') || 'Firewall',
      route: 'firewall/findings',
      owner: f.assigned || 'Unassigned',
      targetDate: findingSlaStatus(f).dueDate ?? null,
    })
  }
  for (const f of dlpd(w).findings || []) {
    if (!isOpen(f)) continue
    out.push({
      severity: expoSevLabel(f.risk),
      category: 'data',
      title: f.description || 'DLP finding ' + (f.findingId || ''),
      detail: [f.platform, f.policyId, f.findingId].filter(Boolean).join(' · ') || 'DLP',
      route: 'dlp/dlp-findings',
      owner: f.assigned || 'Unassigned',
      targetDate: findingSlaStatus(f).dueDate ?? null,
    })
  }
  // Vulnerability exposures — top open Critical/High CVEs. owner = assignee,
  // targetDate = the per-endpoint SLA due (from the per-host first-seen model).
  const V = vd(w)
  const critHigh = (V.vulns || [])
    .filter(vulnIsOpen)
    .filter((v) => /critical|high/i.test(v.severity || ''))
  const vrank = (v: Vuln) => {
    const va = v as { cvssScore?: number; affectedHostCount?: number }
    return (/critical/i.test(v.severity || '') ? 0 : 1) * 1e6 - (va.affectedHostCount || 0)
  }
  critHigh.sort((a, b) => vrank(a) - vrank(b))
  for (const v of critHigh.slice(0, 6)) {
    const va = v as { cvssScore?: number; affectedHostCount?: number; kev?: boolean; assignedName?: string }
    const sla = vulnSla(v, V.config)
    out.push({
      severity: expoSevLabel(v.severity),
      category: 'endpoint',
      title: `${v.cveId}${v.title ? ' — ' + v.title : ''}`.slice(0, 120),
      detail:
        [
          va.cvssScore != null ? 'CVSS ' + va.cvssScore : '',
          (va.affectedHostCount || 0) + ' host' + ((va.affectedHostCount || 0) === 1 ? '' : 's') + ' affected',
          va.kev ? 'exploited in the wild' : '',
        ]
          .filter(Boolean)
          .join(' · ') || 'Vulnerability',
      route: 'vulnerabilities',
      owner: va.assignedName || v.assigned || 'Security Ops',
      targetDate: sla.due != null ? new Date(sla.due).toISOString() : null,
    })
  }
  const ord: Record<string, number> = { Critical: 0, High: 1, Medium: 2, Low: 3 }
  out.sort((a, b) => (ord[a.severity] ?? 9) - (ord[b.severity] ?? 9))
  return out
}
export function execLevelColors(label?: string): { fill: string; ink: string; bg: string; bd: string } {
  const l = (label || '').toLowerCase()
  if (l === 'low') return { fill: 'var(--hh-mint)', ink: 'var(--hh-mint-ink)', bg: 'var(--hh-mint-100)', bd: 'rgba(67,184,115,0.30)' }
  if (l === 'moderate') return { fill: 'var(--hh-coral)', ink: 'var(--hh-coral-ink)', bg: 'var(--hh-warning-bg)', bd: 'var(--hh-coral-200)' }
  return { fill: 'var(--hh-danger-strong)', ink: 'var(--hh-danger-ink)', bg: 'var(--hh-danger-bg)', bd: 'var(--hh-danger-bd)' }
}

/* ─────────────────────────── SOC 2 coverage ─────────────────────────── */

export interface Soc2Control {
  id: string
  name: string
  slug: string
  covers: (w: World) => boolean
}
export const SOC2_CONTROLS: Soc2Control[] = [
  { id: 'CC6.1', name: 'Logical access controls', slug: 'identity', covers: (w) => (idd(w).roles || []).length > 0 },
  {
    id: 'CC6.2',
    name: 'Access provisioning & external access',
    slug: 'identity',
    covers: (w) => (idd(w).externalAccounts || []).length > 0 || (idd(w).groups || []).length > 0,
  },
  {
    id: 'CC6.3',
    name: 'Least privilege / privileged access',
    slug: 'identity',
    covers: (w) => (idd(w).roles || []).some((r) => /owner|admin|contributor/i.test((r as { roleName?: string }).roleName || '')),
  },
  { id: 'CC6.6', name: 'Network boundary protection', slug: 'firewall', covers: (w) => (fw(w).rules || []).length > 0 },
  { id: 'CC6.7', name: 'Data loss prevention', slug: 'dlp', covers: (w) => (dlpd(w).policies || []).length > 0 },
  {
    id: 'CC7.2',
    name: 'Change / drift monitoring',
    slug: 'activity',
    covers: (w) => act(w).some((e) => (e.action || '').startsWith('Drift')),
  },
]

/* ─────────────────────────── Work Queue ─────────────────────────── */

export interface QueueItem {
  kind: 'Finding' | 'Vulnerability'
  product: string
  id: string | null
  label: string
  sev: string
  status?: string
  assigned: string
  slaState: string
  slaDays: number | null
  due: string
  ticketId?: string | number
  ticketUrl?: string
  ticketStatus?: string
  route: string
}
const mqSlaRank = (s: string) =>
  s === 'breach' || s === 'overdue' ? 0 : s === 'warning' || s === 'due-soon' ? 1 : s === 'ok' ? 2 : 3
export function buildMyQueue(w: World): QueueItem[] {
  const items: QueueItem[] = []
  const pushF = (arr: Finding[] | undefined, product: string, route: string) =>
    (arr || []).forEach((f) => {
      if (!(f.status === 'Open' || f.status === 'In Progress')) return
      const s = findingSlaStatus(f)
      items.push({
        kind: 'Finding',
        product,
        id: f.findingId || f.id || null,
        label: (f.findingId ? f.findingId + ' — ' : '') + (f.description || '').slice(0, 90),
        sev: f.risk || 'Low',
        status: f.status,
        assigned: f.assigned || '',
        slaState: s.state,
        slaDays: s.overdueDays != null ? s.overdueDays : (s.days ?? null),
        due: s.dueDate || '',
        ticketId: f.ticketId,
        ticketUrl: f.ticketUrl,
        ticketStatus: f.ticketStatus,
        route,
      })
    })
  pushF(fw(w).findings, 'Firewall', 'firewall/findings')
  pushF(idd(w).findings, 'Identity', 'identity/id-findings')
  pushF(dlpd(w).findings, 'DLP', 'dlp/dlp-findings')
  const V = vd(w)
  for (const v of V.vulns || []) {
    if (!vulnIsOpen(v)) continue
    const s = vulnSla(v, V.config)
    items.push({
      kind: 'Vulnerability',
      product: 'Vulnerabilities',
      id: v.cveId,
      label: v.cveId + (v.title ? ' — ' + v.title.slice(0, 80) : ''),
      sev: v.severity || 'Low',
      status: v.status,
      assigned: v.assigned || '',
      slaState: s.state,
      slaDays: s.days ?? null,
      due: s.due ? new Date(s.due).toISOString() : '',
      ticketId: v.ticketId,
      ticketUrl: v.ticketUrl,
      ticketStatus: v.ticketStatus,
      route: 'vulnerabilities/vuln-list',
    })
  }
  return items.sort(
    (a, b) => mqSlaRank(a.slaState) - mqSlaRank(b.slaState) || (VULN_SEV_ORDER[b.sev] || 0) - (VULN_SEV_ORDER[a.sev] || 0),
  )
}
export const MQ_PRODUCT_TINT: Record<string, string> = {
  Firewall: 'background:var(--hh-frost-100);color:var(--hh-frost-ink);',
  Identity: 'background:var(--hh-violet-100);color:var(--hh-violet-ink);',
  DLP: 'background:var(--hh-mint-100);color:var(--hh-mint-ink);',
  Vulnerabilities: 'background:var(--hh-warning-bg);color:var(--hh-coral-ink);',
}
export function mqWhy(it: QueueItem, me: string): string {
  const mine = (it.assigned || '').toLowerCase() === me
  if (it.slaState === 'breach' || it.slaState === 'overdue')
    return mine
      ? 'Assigned to you and past its SLA — needs attention now.'
      : !it.assigned
        ? 'Unassigned and already past its SLA — pick it up.'
        : 'Past its SLA — needs attention now.'
  if (it.slaState === 'warning' || it.slaState === 'due-soon')
    return (it.slaDays != null ? `Due in ${it.slaDays} day(s)` : 'Due soon') + (mine ? ' · assigned to you.' : '.')
  if (mine) return 'Assigned to you.'
  return 'In the open cross-product queue, ordered by SLA urgency.'
}
export function mqKey(it: QueueItem): string {
  return it.kind + '|' + (it.id || it.label)
}

/* ─────────────────────────── Activity feed ─────────────────────────── */

export interface ActivityRow {
  ts: string
  actor: string
  product: string
  action: string
  severity: string
  entity: string
  detail: string
}
function activitySyncDetail(s: SyncRun): string {
  const parts: string[] = []
  if (s.total != null) parts.push(s.total + ' records')
  if (s.added) parts.push(s.added + ' added')
  if (s.updated) parts.push(s.updated + ' updated')
  if (s.errors) parts.push(s.errors + ' errors')
  return parts.join(', ')
}
export function buildActivityFeed(w: World): ActivityRow[] {
  const rows: ActivityRow[] = []
  const push = (
    ts: string | undefined,
    actor: string | undefined,
    product: string,
    action: string,
    severity: string | undefined,
    entity: string | undefined,
    detail: string | undefined,
  ) => {
    if (!ts) return
    rows.push({
      ts,
      actor: actor || '—',
      product,
      action,
      severity: severity || 'info',
      entity: entity || '—',
      detail: detail || '',
    })
  }
  for (const e of act(w))
    push(e.ts, e.actor, e.product || '—', e.action || 'event', e.severity, e.entityName || e.entityId, e.detail)
  const F = fw(w) as Record<string, Array<Record<string, string>>>
  for (const r of F.reviews || []) push(r.createdAt, r.createdBy, 'Firewall', 'Review', 'info', r.ruleId || r.platform, r.outcome || r.conclusion)
  for (const f of F.findings || []) push(f.createdAt, f.createdBy, 'Firewall', 'Finding raised', f.risk, f.findingId, (f.description || '').slice(0, 140))
  for (const ch of F.changes || []) push(ch.createdAt, ch.createdBy, 'Firewall', 'Change request', 'info', ch.crNumber || ch.id, ch.description || ch.summary)
  for (const s of (fw(w).syncHistory || []) as SyncRun[]) push(s.runAt, s.triggeredBy, 'Firewall', 'Sync', 'info', s.source || s.platform, activitySyncDetail(s))
  const I = idd(w) as Record<string, Array<Record<string, string>>>
  for (const r of I.reviews || []) push(r.createdAt, r.createdBy, 'Identity', 'Review', 'info', r.groupName, r.outcome)
  for (const f of I.findings || []) push(f.createdAt, f.createdBy, 'Identity', 'Finding raised', f.risk, f.findingId, (f.description || '').slice(0, 140))
  for (const s of (idd(w).syncHistory || []) as SyncRun[])
    push(
      s.runAt,
      s.triggeredBy,
      'Identity',
      'Sync',
      'info',
      s.kind === 'external' ? 'Guests' : s.kind === 'apps' ? 'App Registrations' : s.kind === 'authposture' ? 'Auth Posture' : 'Groups',
      activitySyncDetail(s),
    )
  const D = dlpd(w) as Record<string, Array<Record<string, string>>>
  for (const r of D.reviews || []) push(r.createdAt, r.createdBy, 'DLP', 'Review', 'info', r.policyName, r.outcome)
  for (const f of D.findings || []) push(f.createdAt, f.createdBy, 'DLP', 'Finding raised', f.risk, f.findingId, (f.description || '').slice(0, 140))
  for (const s of (dlpd(w).syncHistory || []) as SyncRun[]) push(s.runAt, s.triggeredBy, 'DLP', 'Sync', 'info', 'Policies', activitySyncDetail(s))
  rows.sort((a, b) => +new Date(b.ts) - +new Date(a.ts))
  return rows
}

/* ─────────────────────────── Freshness / storage ─────────────────────────── */

export function freshness(iso?: string | null): { label: string; cls: string } {
  if (!iso) return { label: 'Never', cls: 'hh-badge-danger' }
  const ageH = (Date.now() - new Date(iso).getTime()) / 3600000
  if (ageH < 24) return { label: 'Fresh', cls: 'hh-badge-success' }
  if (ageH < 24 * 7) return { label: 'Aging', cls: 'hh-badge-warning' }
  return { label: 'Stale', cls: 'hh-badge-danger' }
}
export function lastSync(hist: SyncRun[] | undefined, match: (s: SyncRun) => boolean): SyncRun | null {
  const arr = (hist || []).filter(match).sort((a, b) => +new Date(b.runAt) - +new Date(a.runAt))
  return arr[0] || null
}
export const VULN_BLOB_LIMIT_KB = 2048
function blobSizeKb(obj: unknown): number {
  try {
    return Math.round((JSON.stringify(obj || {}).length / 1024) * 10) / 10
  } catch {
    return 0
  }
}
export function computeBlobSizes(w: World): Array<{ name: string; kb: number }> {
  const I = idd(w) as Record<string, unknown>
  const roleMembers: Record<string, unknown> = {}
  for (const r of (idd(w).directoryRoles || []) as Array<Record<string, unknown>>)
    if (r.members && (r.members as unknown[]).length) roleMembers[r.roleId as string] = r.members
  const idStored = {
    ...I,
    groups: ((idd(w).groups || []) as Array<Record<string, unknown>>).map((g) => {
      const { members, owners, ...rest } = g
      void members
      void owners
      return rest
    }),
    directoryRoles: ((idd(w).directoryRoles || []) as Array<Record<string, unknown>>).map((r) => {
      const { members, ...rest } = r
      void members
      return rest
    }),
  }
  return [
    { name: 'firewall-data', kb: blobSizeKb(w.firewall) },
    { name: 'identity-data', kb: blobSizeKb(idStored) },
    { name: 'identity-roles-members', kb: blobSizeKb(roleMembers) },
    { name: 'dlp-data', kb: blobSizeKb(w.dlp) },
    { name: 'vulnerability-data', kb: blobSizeKb(w.vuln) },
    { name: 'patch-data', kb: blobSizeKb(w.patch) },
    { name: 'activity-log', kb: blobSizeKb(w.activity) },
    { name: 'posture-history', kb: blobSizeKb(w.posture) },
  ]
}
