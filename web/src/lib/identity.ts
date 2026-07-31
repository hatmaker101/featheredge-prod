/**
 * Identity domain model + helpers, ported from index.html (idData).
 * Two blobs: identity-data.json (main) and identity-roles-members.json
 * (directory-role members, kept separate to stay under the Cosmos 2MB limit).
 */
import { useMemo } from 'react'
import { useBlob } from './hooks'
import { downloadCsv, csvDate, type ExportScope } from './csv'

export const ID_BLOB = 'identity-data.json'
export const ID_MEMBERS_BLOB = 'identity-roles-members.json'
// The four largest/growing collections live in their own blobs so identity-data
// stays well under the 2 MB Cosmos item cap. Field name → blob name.
export const ID_SHARD_BLOBS = {
  riskDetections: 'identity-riskdetections.json',
  roles: 'identity-arm-roles.json',
  memberAccounts: 'identity-member-accounts.json',
  apps: 'identity-apps.json',
} as const

/* ---------------- types ---------------- */

export interface GroupMember {
  id: string
  displayName: string
  mail?: string
  upn?: string
  type: string
}
export interface GroupOwner {
  displayName: string
  mail?: string
  type?: string
}
export interface Group {
  groupId: string
  displayName: string
  description?: string
  mailNickname?: string
  securityEnabled?: boolean
  isM365?: boolean
  isDynamic?: boolean
  membershipRule?: string
  createdDateTime?: string
  lastSyncedAt?: string
  members?: GroupMember[]
  owners?: GroupOwner[]
  memberCount?: number
  ownerCount?: number
  membersLoaded?: boolean
  memberTypes?: string[]
  memberStates?: Record<string, string>
  compliance?: string
  lastReviewedAt?: string
  lastReviewedBy?: string
  roleAssignments?: string[]
  appAssignments?: string[]
}

export interface RoleAssignment {
  assignmentId: string
  principalName: string
  principalType: string
  principalEmail?: string
  principalId?: string
  roleName: string
  scope?: string
  scopeLevel?: string
  resourceGroup?: string
  subscriptionId?: string
  compliance?: string
  lastReviewedAt?: string
  lastReviewedBy?: string
  pendingRemoval?: boolean
  removalMarkedAt?: string
  removalMarkedBy?: string
}

export interface DirRoleMember {
  id: string
  displayName?: string
  upn?: string
  type: string
  assignmentType?: string
  via?: string
}
export interface DirRoleChanges {
  added: string[]
  removed: string[]
  at: string
}
export interface DirectoryRole {
  roleId: string
  roleName: string
  description?: string
  isPrivileged?: boolean
  memberCount?: number
  members?: DirRoleMember[]
  memberStates?: Record<string, string>
  compliance?: string
  lastReviewedAt?: string
  lastReviewedBy?: string
  changes?: DirRoleChanges | null
}

export interface RoleReview {
  id: string
  assignmentId?: string
  roleName?: string
  principalName?: string
  memberId?: string
  memberName?: string
  memberUpn?: string
  action?: string
  createdAt: string
  createdBy?: string
}

export interface Review {
  id: string
  groupId?: string
  groupName?: string
  accountId?: string
  appId?: string
  subjectType?: string
  outcome?: string
  conclusion?: string
  notes?: string
  memberCount?: number
  createdAt: string
  createdBy?: string
}

export interface Finding {
  id: string
  findingId?: string
  groupId?: string
  groupName?: string
  assignmentId?: string
  accountId?: string
  appId?: string
  memberId?: string
  subjectType?: string
  risk?: string
  status?: string
  description?: string
  recommendation?: string
  ticketId?: string
  ticketUrl?: string
  createdAt: string
  createdBy?: string
  updatedAt?: string
  updatedBy?: string
  resolvedAt?: string
}

export interface ExternalAccount {
  accountId: string
  displayName: string
  mail?: string
  userPrincipalName?: string
  companyName?: string
  externalUserState?: string
  accountEnabled?: boolean
  createdDateTime?: string
  lastSignIn?: string
  dormantDays?: number
  compliance?: string
  lastReviewedAt?: string
  lastReviewedBy?: string
  pendingRemoval?: boolean
}

export interface AppRegistration {
  appObjectId: string
  displayName: string
  clientId?: string
  multiTenant?: boolean
  secretCount: number
  certCount: number
  soonestExpiry?: string
  expiredCount: number
  expiringCount: number
  highRiskPerms?: string[]
  compliance?: string
  lastReviewedAt?: string
  lastReviewedBy?: string
}

export interface CaPolicy {
  displayName: string
  state?: string
  requiresMfa?: boolean
  blocks?: boolean
  includesAllUsers?: boolean
  includesAllApps?: boolean
}
export interface MfaNotRegistered {
  name?: string
  upn?: string
  isAdmin?: boolean
}
export interface MfaSummary {
  total: number
  mfaRegistered: number
  mfaCapable: number
  ssprRegistered: number
  adminsNotMfa: number
  notRegistered?: MfaNotRegistered[]
  syncedAt?: string
}
export interface MemberAccount {
  displayName: string
  userPrincipalName?: string
  mail?: string
  department?: string
  accountEnabled?: boolean
  lastSignIn?: string
  dormantDays?: number
  createdDateTime?: string
}

export interface RiskyUser {
  name?: string
  upn: string
  riskLevel?: string
  riskState?: string
  riskDetail?: string
  updatedAt?: string
}
export interface RiskDetection {
  name?: string
  upn?: string
  riskType?: string
  riskLevel?: string
  activity?: string
  ip?: string
  location?: string
  at?: string
}

export interface PimDevice {
  deviceId?: string
  displayName: string
  trustType?: string
  isCompliant?: boolean
  isManaged?: boolean
  operatingSystem?: string
  operatingSystemVersion?: string
  approximateLastSignInDateTime?: string
  accountEnabled?: boolean
  source?: string
  model?: string
  manufacturer?: string
}
export interface PimUserRecord {
  devices: PimDevice[]
  error?: string
  companionUpn?: string
  companionResolved?: boolean
}
export interface PimDevices {
  syncedAt: string
  byUser: Record<string, PimUserRecord>
}

export interface SyncEntry {
  runAt: string
  triggeredBy?: string
  kind?: string
  total?: number
  added?: number
  updated?: number
  errors?: number
}

export interface IdentityConfig {
  nextFindingNumber: number
}

export interface IdentityData {
  groups: Group[]
  roles: RoleAssignment[]
  directoryRoles: DirectoryRole[]
  roleReviews: RoleReview[]
  reviews: Review[]
  findings: Finding[]
  externalAccounts: ExternalAccount[]
  apps: AppRegistration[]
  caPolicies: CaPolicy[]
  mfaSummary: MfaSummary | null
  memberAccounts: MemberAccount[]
  riskyUsers: RiskyUser[]
  riskDetections: RiskDetection[]
  riskSyncErrors: string[]
  pimDevices: PimDevices | null
  pimDeviceAliases: Record<string, string>
  syncHistory: SyncEntry[]
  rolesyncHistory: SyncEntry[]
  config: IdentityConfig
}

export type MembersMap = Record<string, DirRoleMember[]>

export const emptyIdentityData = (): IdentityData => ({
  groups: [],
  roles: [],
  directoryRoles: [],
  roleReviews: [],
  reviews: [],
  findings: [],
  externalAccounts: [],
  apps: [],
  caPolicies: [],
  mfaSummary: null,
  memberAccounts: [],
  riskyUsers: [],
  riskDetections: [],
  riskSyncErrors: [],
  pimDevices: null,
  pimDeviceAliases: {},
  syncHistory: [],
  rolesyncHistory: [],
  config: { nextFindingNumber: 1 },
})

function normalize(d: IdentityData): IdentityData {
  const e = emptyIdentityData()
  return {
    groups: d.groups || e.groups,
    roles: d.roles || e.roles,
    directoryRoles: d.directoryRoles || e.directoryRoles,
    roleReviews: d.roleReviews || e.roleReviews,
    reviews: d.reviews || e.reviews,
    findings: d.findings || e.findings,
    externalAccounts: d.externalAccounts || e.externalAccounts,
    apps: d.apps || e.apps,
    caPolicies: d.caPolicies || e.caPolicies,
    mfaSummary: d.mfaSummary ?? null,
    memberAccounts: d.memberAccounts || e.memberAccounts,
    riskyUsers: d.riskyUsers || e.riskyUsers,
    riskDetections: d.riskDetections || e.riskDetections,
    riskSyncErrors: d.riskSyncErrors || e.riskSyncErrors,
    pimDevices: d.pimDevices ?? null,
    pimDeviceAliases: d.pimDeviceAliases || {},
    syncHistory: d.syncHistory || e.syncHistory,
    rolesyncHistory: d.rolesyncHistory || e.rolesyncHistory,
    config: d.config || e.config,
  }
}

/**
 * Load identity-data.json + identity-roles-members.json and merge role members
 * back into directoryRoles. Preserves safeLoad 3-state on the MAIN blob:
 * data===undefined while pending, isError on transient failure, null → absent.
 */
export function useIdentityData() {
  const main = useBlob<IdentityData>(ID_BLOB)
  const members = useBlob<MembersMap>(ID_MEMBERS_BLOB)
  // The four big/growing collections live in their own blobs (2 MB-cap fix).
  const risk = useBlob<{ riskDetections?: RiskDetection[] }>(ID_SHARD_BLOBS.riskDetections)
  const armRoles = useBlob<{ roles?: RoleAssignment[] }>(ID_SHARD_BLOBS.roles)
  const memberAcc = useBlob<{ memberAccounts?: MemberAccount[] }>(ID_SHARD_BLOBS.memberAccounts)
  const appsB = useBlob<{ apps?: AppRegistration[] }>(ID_SHARD_BLOBS.apps)
  const data = useMemo<IdentityData | undefined>(() => {
    if (main.data === undefined) return undefined
    const d = main.data === null ? emptyIdentityData() : normalize(main.data)
    const map = members.data && typeof members.data === 'object' ? members.data : null
    if (map && Object.keys(map).length) {
      for (const role of d.directoryRoles) if (map[role.roleId]) role.members = map[role.roleId]
    }
    // Shard-with-fallback, but NEVER let an empty shard shadow a populated
    // monolith copy (self-adopts before migration; guards against a bad write).
    const useShard = (shardArr?: unknown[], monoArr?: unknown[]) =>
      Array.isArray(shardArr) && (shardArr.length > 0 || !(Array.isArray(monoArr) && monoArr.length))
    if (useShard(risk.data?.riskDetections, d.riskDetections)) d.riskDetections = risk.data!.riskDetections!
    if (useShard(armRoles.data?.roles, d.roles)) d.roles = armRoles.data!.roles!
    if (useShard(memberAcc.data?.memberAccounts, d.memberAccounts)) d.memberAccounts = memberAcc.data!.memberAccounts!
    if (useShard(appsB.data?.apps, d.apps)) d.apps = appsB.data!.apps!
    return d
  }, [main.data, members.data, risk.data, armRoles.data, memberAcc.data, appsB.data])
  // Fold every blob into the gate: save() rewrites all of them, so rendering/
  // saving while any is pending or errored could persist empty over good data.
  return {
    data,
    isPending:
      main.isPending ||
      members.isPending ||
      risk.isPending ||
      armRoles.isPending ||
      memberAcc.isPending ||
      appsB.isPending,
    isError:
      main.isError || members.isError || risk.isError || armRoles.isError || memberAcc.isError || appsB.isError,
  }
}

export interface IdentityShards {
  riskDetections: RiskDetection[]
  roles: RoleAssignment[]
  memberAccounts: MemberAccount[]
  apps: AppRegistration[]
}

/**
 * Split the full in-memory draft into its persisted blobs: the trimmed main
 * blob, the role-members map, and the four sharded collections. The sharded
 * collections are REMOVED from main so identity-data stays under the 2 MB cap.
 */
export function splitForSave(draft: IdentityData): {
  main: IdentityData
  membersMap: MembersMap
  shards: IdentityShards
} {
  const membersMap: MembersMap = {}
  for (const r of draft.directoryRoles || []) {
    if (r.members && r.members.length) membersMap[r.roleId] = r.members
  }
  const shards: IdentityShards = {
    riskDetections: draft.riskDetections || [],
    roles: draft.roles || [],
    memberAccounts: draft.memberAccounts || [],
    apps: draft.apps || [],
  }
  const full: IdentityData = {
    ...draft,
    groups: (draft.groups || []).map((g) => {
      const { members: _m, owners: _o, ...rest } = g
      return rest as Group
    }),
    directoryRoles: (draft.directoryRoles || []).map((r) => {
      const { members, ...rest } = r
      return { ...rest, memberCount: r.memberCount ?? (members || []).length } as DirectoryRole
    }),
  }
  // Strip the sharded collections out of the main blob.
  const { riskDetections: _rd, roles: _ro, memberAccounts: _ma, apps: _ap, ...mainRest } = full
  return { main: mainRest as IdentityData, membersMap, shards }
}

export function nextIdFindingNumber(config: IdentityConfig): string {
  const n = config.nextFindingNumber || 1
  config.nextFindingNumber = n + 1
  return 'IDF-' + String(n).padStart(4, '0')
}

/* ---------------- display helpers ---------------- */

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

export function complianceClass(c?: string): string {
  return c === 'Compliant'
    ? 'hh-badge-success'
    : c === 'Non-Compliant'
      ? 'hh-badge-danger'
      : c === 'Stale'
        ? 'hh-badge-neutral'
        : 'hh-badge-warning'
}
export function riskBadgeClass(risk?: string): string {
  return risk === 'Critical' ? 'hh-badge-danger' : risk === 'High' ? 'hh-badge-warning' : 'hh-badge-info'
}

/* ---------------- cadence + review status ---------------- */

export const REVIEW_CADENCE_DEFAULT = 90
export const REVIEW_DUE_SOON_DAYS = 14
export const PRIV_ROLE_CADENCE_DEFAULT = 30

export function getPrivRoleCadence(): number {
  const v = parseInt(localStorage.getItem('fe_privrole_cadence') || '', 10)
  return v && v > 0 ? v : PRIV_ROLE_CADENCE_DEFAULT
}
export function setPrivRoleCadence(n: number | string) {
  const v = parseInt(String(n), 10)
  if (!v || v < 1) return
  localStorage.setItem('fe_privrole_cadence', String(v))
}
export function getReviewCadence(): number {
  const v = parseInt(localStorage.getItem('fe_review_cadence') || '', 10)
  return v && v > 0 ? v : REVIEW_CADENCE_DEFAULT
}
export function setReviewCadence(n: number | string) {
  const v = parseInt(String(n), 10)
  if (!v || v < 1) return
  localStorage.setItem('fe_review_cadence', String(v))
}

export interface ReviewStatus {
  state: 'never' | 'overdue' | 'due-soon' | 'current'
  label: string
  cls: string
  dueDate: string | null
}
export function reviewStatus(lastReviewedAt?: string | null, cadenceDays?: number): ReviewStatus {
  const cadence = cadenceDays || getReviewCadence()
  const dueSoonWin = Math.min(REVIEW_DUE_SOON_DAYS, Math.max(3, Math.round(cadence * 0.25)))
  if (!lastReviewedAt) return { state: 'never', label: 'Never reviewed', cls: 'hh-badge-danger', dueDate: null }
  const last = new Date(lastReviewedAt).getTime()
  if (isNaN(last)) return { state: 'never', label: 'Never reviewed', cls: 'hh-badge-danger', dueDate: null }
  const due = last + cadence * 86400000
  const now = Date.now()
  const daysToDue = Math.floor((due - now) / 86400000)
  const dueDate = new Date(due).toISOString()
  if (now > due) return { state: 'overdue', label: `Overdue ${Math.abs(daysToDue)}d`, cls: 'hh-badge-danger', dueDate }
  if (daysToDue <= dueSoonWin) return { state: 'due-soon', label: `Due ${daysToDue}d`, cls: 'hh-badge-warning', dueDate }
  return { state: 'current', label: 'Current', cls: 'hh-badge-success', dueDate }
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

export function lastReviewDate(
  entity: { lastReviewedAt?: string },
  reviews: Review[],
  matchFn: (r: Review) => boolean,
): string | null {
  if (entity.lastReviewedAt) return entity.lastReviewedAt
  const rel = (reviews || []).filter(matchFn)
  if (!rel.length) return null
  return rel.reduce((a, b) => (new Date(a.createdAt) > new Date(b.createdAt) ? a : b)).createdAt
}

/* ---------------- auto-flag helpers ---------------- */

export const EXT_DORMANT_DAYS = 90

export interface Flag {
  label: string
  cls: string
}
export function extRiskFlags(a: ExternalAccount): Flag[] {
  const flags: Flag[] = []
  if (a.accountEnabled === false) flags.push({ label: 'Disabled', cls: 'hh-badge-neutral' })
  const state = (a.externalUserState || '').toLowerCase()
  if (state && state !== 'accepted') flags.push({ label: 'Pending invite', cls: 'hh-badge-warning' })
  if (a.dormantDays != null && a.dormantDays > EXT_DORMANT_DAYS) {
    flags.push({ label: `Dormant ${a.dormantDays}d`, cls: 'hh-badge-danger' })
  } else if (!a.lastSignIn && a.createdDateTime) {
    const ageDays = Math.floor((Date.now() - new Date(a.createdDateTime).getTime()) / 86400000)
    if (ageDays > EXT_DORMANT_DAYS) flags.push({ label: 'Never signed in', cls: 'hh-badge-danger' })
  }
  return flags
}
export function appRiskFlags(a: AppRegistration): Flag[] {
  const flags: Flag[] = []
  if (a.expiredCount > 0) flags.push({ label: `${a.expiredCount} expired cred${a.expiredCount > 1 ? 's' : ''}`, cls: 'hh-badge-danger' })
  if (a.expiringCount > 0) flags.push({ label: `${a.expiringCount} expiring <30d`, cls: 'hh-badge-warning' })
  if ((a.highRiskPerms || []).length) flags.push({ label: `${a.highRiskPerms!.length} high-risk perm${a.highRiskPerms!.length > 1 ? 's' : ''}`, cls: 'hh-badge-danger' })
  if (a.multiTenant) flags.push({ label: 'Multi-tenant', cls: 'hh-badge-warning' })
  if (a.secretCount + a.certCount === 0) flags.push({ label: 'No credentials', cls: 'hh-badge-neutral' })
  return flags
}
export function caPolicyFlags(p: CaPolicy): Flag[] {
  const f: Flag[] = []
  if (p.state === 'disabled') f.push({ label: 'Disabled', cls: 'hh-badge-danger' })
  else if (p.state && /reporting/i.test(p.state)) f.push({ label: 'Report-only', cls: 'hh-badge-warning' })
  if (p.state === 'enabled' && !p.requiresMfa && !p.blocks && p.includesAllUsers && p.includesAllApps)
    f.push({ label: 'No MFA (broad scope)', cls: 'hh-badge-warning' })
  return f
}
export function memberRiskFlags(a: MemberAccount): Flag[] {
  const f: Flag[] = []
  if (a.accountEnabled === false) f.push({ label: 'Disabled', cls: 'hh-badge-neutral' })
  if (a.dormantDays != null && a.dormantDays > EXT_DORMANT_DAYS) f.push({ label: `Dormant ${a.dormantDays}d`, cls: 'hh-badge-danger' })
  else if (!a.lastSignIn && a.createdDateTime) {
    const age = Math.floor((Date.now() - new Date(a.createdDateTime).getTime()) / 86400000)
    if (age > EXT_DORMANT_DAYS) f.push({ label: 'Never signed in', cls: 'hh-badge-danger' })
  }
  return f
}

/** Marked-for-removal > finding-raised > approved. '' when no outcome yet. */
export function entityFindingCount(
  kind: 'role' | 'group' | 'guest' | 'app',
  e: RoleAssignment | Group | ExternalAccount | AppRegistration,
  findings: Finding[],
): number {
  switch (kind) {
    case 'role':
      return findings.filter((f) => f.assignmentId && f.assignmentId === (e as RoleAssignment).assignmentId).length
    case 'group':
      return findings.filter(
        (f) => f.groupId === (e as Group).groupId && !f.assignmentId && !f.accountId && !f.appId,
      ).length
    case 'guest':
      return findings.filter((f) => f.accountId === (e as ExternalAccount).accountId).length
    case 'app':
      return findings.filter((f) => f.appId === (e as AppRegistration).appObjectId).length
    default:
      return 0
  }
}

export function pimTrustLabel(t?: string): string {
  return t === 'AzureAd'
    ? 'Entra joined'
    : t === 'ServerAd'
      ? 'Hybrid joined'
      : t === 'Workplace'
        ? 'Registered (BYOD)'
        : t || '—'
}

/** PIM-eligible/activated members of PRIVILEGED directory roles (users only). */
export interface PimEligibleUser {
  id: string
  displayName: string
  upn: string
  roles: { roleName: string; assignmentType?: string }[]
}
export function getPimEligibleUsers(directoryRoles: DirectoryRole[]): PimEligibleUser[] {
  const byUser = new Map<string, PimEligibleUser>()
  for (const role of directoryRoles || []) {
    if (!role.isPrivileged) continue
    for (const m of role.members || []) {
      if (m.type !== 'User') continue
      if (m.assignmentType !== 'Eligible' && m.assignmentType !== 'Activated') continue
      if (!m.id) continue
      if (!byUser.has(m.id))
        byUser.set(m.id, { id: m.id, displayName: m.displayName || '', upn: m.upn || '', roles: [] })
      byUser.get(m.id)!.roles.push({ roleName: role.roleName, assignmentType: m.assignmentType })
    }
  }
  return [...byUser.values()].sort((a, b) => (a.displayName || a.upn).localeCompare(b.displayName || b.upn))
}

/* ---------------- filters ---------------- */

export interface GroupsFilter {
  search: string
  compliance: string
  type: string
  contains: string
  minMembers: string
  minOwners: string
  roleAssigned: string
  appsAssigned: string
  reviewState: string
  sortCol: string
  sortDir: 1 | -1
}
export const DEFAULT_GROUPS_FILTER: GroupsFilter = {
  search: '',
  compliance: '',
  type: '',
  contains: '',
  minMembers: '',
  minOwners: '',
  roleAssigned: '',
  appsAssigned: '',
  reviewState: '',
  sortCol: 'displayName',
  sortDir: 1,
}
export function filterGroups(groups: Group[], f: GroupsFilter, reviews: Review[] = []): Group[] {
  const search = f.search.toLowerCase()
  const minMembers = f.minMembers ? Number(f.minMembers) : null
  const minOwners = f.minOwners ? Number(f.minOwners) : null
  const filtered = (groups || []).filter((g) => {
    if (search && !g.displayName.toLowerCase().includes(search) && !(g.description || '').toLowerCase().includes(search))
      return false
    if (f.compliance && (g.compliance || 'Needs Review') !== f.compliance) return false
    if (f.type === 'security' && !g.securityEnabled) return false
    if (f.type === 'm365' && !g.isM365) return false
    if (f.type === 'dynamic' && !g.isDynamic) return false
    if (f.contains && g.membersLoaded) {
      const types = g.memberTypes || []
      const hasUsers = types.includes('User') || types.includes('ServicePrincipal')
      const hasDevices = types.includes('Device')
      if (f.contains === 'users' && !(hasUsers && !hasDevices)) return false
      if (f.contains === 'devices' && !(hasDevices && !hasUsers)) return false
      if (f.contains === 'mixed' && !(hasUsers && hasDevices)) return false
    }
    if (minMembers != null && !isNaN(minMembers)) {
      const total = g.memberCount ?? (g.members || []).length
      if (total < minMembers) return false
    }
    if (minOwners != null && !isNaN(minOwners)) {
      const total = g.ownerCount ?? (g.owners || []).length
      if (total < minOwners) return false
    }
    if (f.roleAssigned) {
      const has = !!(g.roleAssignments && g.roleAssignments.length > 0)
      if (f.roleAssigned === 'yes' && !has) return false
      if (f.roleAssigned === 'no' && has) return false
    }
    if (f.appsAssigned) {
      const has = !!(g.appAssignments && g.appAssignments.length > 0)
      if (f.appsAssigned === 'yes' && !has) return false
      if (f.appsAssigned === 'no' && has) return false
    }
    if (f.reviewState) {
      const lr = lastReviewDate(g, reviews, (rv) => rv.groupId === g.groupId)
      if (reviewStatus(lr).state !== f.reviewState) return false
    }
    return true
  })
  const { sortCol, sortDir } = f
  filtered.sort((a, b) => {
    if (sortCol === 'memberCount') {
      const av = a.memberCount ?? (a.members || []).length
      const bv = b.memberCount ?? (b.members || []).length
      return (av - bv) * sortDir
    }
    if (sortCol === 'ownerCount') {
      const av = a.ownerCount ?? (a.owners || []).length
      const bv = b.ownerCount ?? (b.owners || []).length
      return (av - bv) * sortDir
    }
    let av: string
    let bv: string
    if (sortCol === 'compliance') {
      av = a.compliance || 'Needs Review'
      bv = b.compliance || 'Needs Review'
    } else {
      av = ((a as unknown as Record<string, string>)[sortCol] || '').toLowerCase()
      bv = ((b as unknown as Record<string, string>)[sortCol] || '').toLowerCase()
    }
    return av < bv ? -sortDir : av > bv ? sortDir : 0
  })
  return filtered
}

export interface RolesFilter {
  search: string
  scopeLevel: string
  principalType: string
  compliance: string
  sortCol: string
  sortDir: 1 | -1
}
export const DEFAULT_ROLES_FILTER: RolesFilter = {
  search: '',
  scopeLevel: '',
  principalType: '',
  compliance: '',
  sortCol: 'roleName',
  sortDir: 1,
}
export function filterRoles(roles: RoleAssignment[], f: RolesFilter): RoleAssignment[] {
  const search = f.search.toLowerCase()
  return (roles || [])
    .filter((r) => {
      if (f.compliance && (r.compliance || 'Needs Review') !== f.compliance) return false
      if (f.scopeLevel && r.scopeLevel !== f.scopeLevel) return false
      if (f.principalType && r.principalType !== f.principalType) return false
      if (search) {
        const blob = [r.principalName, r.principalEmail, r.roleName, r.resourceGroup, r.subscriptionId]
          .join(' ')
          .toLowerCase()
        if (!blob.includes(search)) return false
      }
      return true
    })
    .sort((a, b) => {
      const { sortCol, sortDir } = f
      let av: string
      let bv: string
      if (sortCol === 'compliance') {
        av = a.compliance || 'Needs Review'
        bv = b.compliance || 'Needs Review'
      } else {
        av = ((a as unknown as Record<string, string>)[sortCol] || '').toString().toLowerCase()
        bv = ((b as unknown as Record<string, string>)[sortCol] || '').toString().toLowerCase()
      }
      return av < bv ? -sortDir : av > bv ? sortDir : 0
    })
}

export interface ExtFilter {
  search: string
  compliance: string
  state: string
  risk: string
  sortCol: string
  sortDir: 1 | -1
}
export const DEFAULT_EXT_FILTER: ExtFilter = {
  search: '',
  compliance: '',
  state: '',
  risk: '',
  sortCol: 'displayName',
  sortDir: 1,
}
export function filterExternal(accounts: ExternalAccount[], f: ExtFilter): ExternalAccount[] {
  const search = f.search.toLowerCase()
  const filtered = (accounts || []).filter((a) => {
    if (search) {
      const blob = [a.displayName, a.mail, a.userPrincipalName, a.companyName].join(' ').toLowerCase()
      if (!blob.includes(search)) return false
    }
    if (f.compliance && (a.compliance || 'Needs Review') !== f.compliance) return false
    const state = (a.externalUserState || '').toLowerCase()
    if (f.state === 'accepted' && state !== 'accepted') return false
    if (f.state === 'pending' && state === 'accepted') return false
    if (f.state === 'disabled' && a.accountEnabled !== false) return false
    if (f.risk === 'flagged' && extRiskFlags(a).length === 0) return false
    if (f.risk === 'dormant' && !(a.dormantDays != null && a.dormantDays > EXT_DORMANT_DAYS)) return false
    return true
  })
  const { sortCol, sortDir } = f
  filtered.sort((a, b) => {
    if (sortCol === 'dormantDays') {
      const av = a.dormantDays ?? -1
      const bv = b.dormantDays ?? -1
      return (av - bv) * sortDir
    }
    let av: string
    let bv: string
    if (sortCol === 'compliance') {
      av = a.compliance || 'Needs Review'
      bv = b.compliance || 'Needs Review'
    } else {
      av = ((a as unknown as Record<string, string>)[sortCol] || '').toString().toLowerCase()
      bv = ((b as unknown as Record<string, string>)[sortCol] || '').toString().toLowerCase()
    }
    return av < bv ? -sortDir : av > bv ? sortDir : 0
  })
  return filtered
}

export interface AppsFilter {
  search: string
  compliance: string
  risk: string
  sortCol: string
  sortDir: 1 | -1
}
export const DEFAULT_APPS_FILTER: AppsFilter = {
  search: '',
  compliance: '',
  risk: '',
  sortCol: 'displayName',
  sortDir: 1,
}
export function filterApps(apps: AppRegistration[], f: AppsFilter): AppRegistration[] {
  const search = f.search.toLowerCase()
  const filtered = (apps || []).filter((a) => {
    if (search && ![a.displayName, a.clientId, (a.highRiskPerms || []).join(' ')].join(' ').toLowerCase().includes(search))
      return false
    if (f.compliance && (a.compliance || 'Needs Review') !== f.compliance) return false
    if (f.risk === 'flagged' && appRiskFlags(a).length === 0) return false
    if (f.risk === 'expiring' && !(a.expiredCount > 0 || a.expiringCount > 0)) return false
    if (f.risk === 'overperm' && !(a.highRiskPerms || []).length) return false
    return true
  })
  const { sortCol, sortDir } = f
  filtered.sort((a, b) => {
    if (sortCol === 'soonestExpiry') {
      const av = a.soonestExpiry ? new Date(a.soonestExpiry).getTime() : Infinity
      const bv = b.soonestExpiry ? new Date(b.soonestExpiry).getTime() : Infinity
      return (av - bv) * sortDir
    }
    let av: string
    let bv: string
    if (sortCol === 'compliance') {
      av = a.compliance || 'Needs Review'
      bv = b.compliance || 'Needs Review'
    } else {
      av = ((a as unknown as Record<string, string>)[sortCol] || '').toString().toLowerCase()
      bv = ((b as unknown as Record<string, string>)[sortCol] || '').toString().toLowerCase()
    }
    return av < bv ? -sortDir : av > bv ? sortDir : 0
  })
  return filtered
}

/* ---------------- CSV exports ---------------- */

export function exportGroupsCsv(scope: ExportScope, all: Group[], filtered: Group[], reviews: Review[]) {
  const source = scope === 'view' ? filtered : all
  const rows = source.map((g) => {
    const lr = lastReviewDate(g, reviews, (rv) => rv.groupId === g.groupId)
    return [
      g.displayName,
      g.securityEnabled ? 'Security' : '',
      g.isM365 ? 'M365' : '',
      g.memberCount ?? (g.members || []).length,
      g.ownerCount ?? (g.owners || []).length,
      Object.keys(g.memberStates || {}).length,
      g.roleAssignments && g.roleAssignments.length > 0 ? 'Yes' : 'No',
      g.appAssignments && g.appAssignments.length > 0 ? 'Yes' : 'No',
      g.compliance || 'Needs Review',
      lr ? fmtDate(lr) : '',
    ]
  })
  downloadCsv(
    'security-groups-review' + (scope === 'view' ? '-filtered' : '') + '-' + csvDate() + '.csv',
    ['Group', 'Security', 'M365', 'Members', 'Owners', 'Members Reviewed', 'Role Assigned', 'Apps Assigned', 'Compliance', 'Last Reviewed'],
    rows,
  )
}

export function exportRolesCsv(scope: ExportScope, all: RoleAssignment[], filtered: RoleAssignment[]) {
  const source = scope === 'view' ? filtered : all
  const rows = source.map((r) => [
    r.principalName,
    r.principalType,
    r.principalEmail ?? '',
    r.roleName,
    r.scopeLevel ?? '',
    r.resourceGroup ?? '',
    r.compliance || 'Needs Review',
    r.pendingRemoval ? 'Marked for Removal' : '',
    r.lastReviewedAt ? fmtDate(r.lastReviewedAt) : '',
  ])
  downloadCsv(
    'azure-role-assignments-review' + (scope === 'view' ? '-filtered' : '') + '-' + csvDate() + '.csv',
    ['Principal', 'Type', 'Email', 'Role', 'Scope', 'Resource Group', 'Compliance', 'Removal', 'Last Reviewed'],
    rows,
  )
}

export function exportDirectoryRolesCsv(directoryRoles: DirectoryRole[]) {
  const rows: (string | number)[][] = []
  for (const dr of directoryRoles || []) {
    const ms = dr.memberStates || {}
    const lr = dr.lastReviewedAt ? fmtDate(dr.lastReviewedAt) : ''
    const mem = dr.members || []
    if (!mem.length) {
      rows.push([dr.roleName, dr.isPrivileged ? 'Yes' : 'No', '(members not loaded)', '', '', '', '', '', dr.compliance || 'Needs Review', lr])
      continue
    }
    for (const m of mem)
      rows.push([
        dr.roleName,
        dr.isPrivileged ? 'Yes' : 'No',
        m.displayName ?? '',
        m.upn ?? '',
        m.type,
        m.assignmentType || '',
        m.via || '',
        ms[m.id] || '',
        dr.compliance || 'Needs Review',
        lr,
      ])
  }
  downloadCsv(
    'directory-roles-review-' + csvDate() + '.csv',
    ['Role', 'Privileged', 'Member', 'UPN', 'Type', 'Assignment', 'Via', 'Member State', 'Compliance', 'Last Reviewed'],
    rows,
  )
}

export function exportAppsCsv(scope: ExportScope, all: AppRegistration[], filtered: AppRegistration[], reviews: Review[]) {
  const source = scope === 'view' ? filtered : all
  const rows = source.map((a) => {
    const lr = a.lastReviewedAt
      ? fmtDate(a.lastReviewedAt)
      : (() => {
          const d = lastReviewDate(a, reviews, (rv) => rv.appId === a.appObjectId)
          return d ? fmtDate(d) : ''
        })()
    return [
      a.displayName,
      a.clientId ?? '',
      a.multiTenant ? 'Multi-tenant' : 'Single',
      a.secretCount,
      a.certCount,
      a.soonestExpiry ? fmtDate(a.soonestExpiry) : '',
      (a.highRiskPerms || []).join('; '),
      a.compliance || 'Needs Review',
      lr,
    ]
  })
  downloadCsv(
    'app-registrations-review' + (scope === 'view' ? '-filtered' : '') + '-' + csvDate() + '.csv',
    ['App', 'Client ID', 'Audience', 'Secrets', 'Certs', 'Soonest Expiry', 'High-risk Perms', 'Compliance', 'Last Reviewed'],
    rows,
  )
}

export function exportExternalCsv(scope: ExportScope, all: ExternalAccount[], filtered: ExternalAccount[], reviews: Review[]) {
  const source = scope === 'view' ? filtered : all
  const rows = source.map((a) => {
    const lastReview = (reviews || [])
      .filter((r) => r.accountId === a.accountId)
      .sort((x, y) => new Date(y.createdAt).getTime() - new Date(x.createdAt).getTime())[0]
    const flags = extRiskFlags(a).map((f) => f.label).join('; ')
    return [
      a.displayName,
      a.mail || a.userPrincipalName || '',
      a.companyName ?? '',
      a.externalUserState ?? '',
      a.accountEnabled === false ? 'Disabled' : 'Enabled',
      a.createdDateTime ? fmtDate(a.createdDateTime) : '',
      a.lastSignIn ? fmtDate(a.lastSignIn) : 'Never',
      a.dormantDays ?? '',
      flags,
      a.compliance || 'Needs Review',
      a.lastReviewedAt ? fmtDate(a.lastReviewedAt) : lastReview ? fmtDate(lastReview.createdAt) : '',
      a.lastReviewedBy || (lastReview ? lastReview.createdBy : '') || '',
    ]
  })
  downloadCsv(
    'external-access-review' + (scope === 'view' ? '-filtered' : '') + '-' + csvDate() + '.csv',
    ['Name', 'Email/UPN', 'Company', 'Invite State', 'Enabled', 'Created', 'Last Sign-in', 'Dormant Days', 'Risk Flags', 'Compliance', 'Last Reviewed', 'Reviewed By'],
    rows,
  )
}

export function exportPimDevicesCsv(users: PimEligibleUser[], pim: PimDevices | null) {
  const byUser = (pim && pim.byUser) || {}
  const rows: (string | number)[][] = []
  for (const u of users) {
    const rec = byUser[u.id] || ({} as PimUserRecord)
    const devices = rec.devices || []
    const roleList = u.roles.map((r) => `${r.roleName} (${r.assignmentType})`).join('; ')
    if (!devices.length) {
      rows.push([u.displayName, u.upn, rec.companionUpn || '', roleList, '(no devices)', '', '', '', '', '', ''])
    } else {
      for (const d of devices) {
        const deviceAcct = d.source === 'companion' ? rec.companionUpn || '' : u.upn
        rows.push([
          u.displayName,
          u.upn,
          deviceAcct,
          roleList,
          d.displayName,
          pimTrustLabel(d.trustType),
          d.isCompliant ? 'Yes' : 'No',
          d.isManaged ? 'Yes' : 'No',
          (d.operatingSystem || '') + (d.operatingSystemVersion ? ' ' + d.operatingSystemVersion : ''),
          d.approximateLastSignInDateTime ? fmtDate(d.approximateLastSignInDateTime) : '',
          d.deviceId ?? '',
        ])
      }
    }
  }
  downloadCsv(
    'pim-device-assignments-' + csvDate() + '.csv',
    ['Admin User', 'Admin UPN', 'Device Account', 'Privileged Roles (PIM)', 'Device', 'Join Type', 'Compliant', 'Managed', 'OS', 'Last Sign-In', 'Device ID (CA filter)'],
    rows,
  )
}

/* ---------------- role removal script ---------------- */

export function buildRoleRemovalScript(marked: RoleAssignment[], userEmail: string): string {
  const esc = (s: unknown) => String(s == null ? '' : s).replace(/"/g, '`"')
  const lines: string[] = []
  lines.push('# FeatherEdge — Azure role assignment removal script')
  lines.push('# Generated ' + new Date().toISOString() + ' by ' + (userEmail || 'unknown'))
  lines.push('# Review carefully, then run in Azure Cloud Shell (PowerShell, Az module).')
  lines.push('# Add  -WhatIf  to any Remove line to preview without changing anything.')
  lines.push('')
  lines.push('$ErrorActionPreference = "Stop"')
  lines.push('Write-Host "Removing ' + marked.length + ' role assignment(s)..." -ForegroundColor Cyan')
  lines.push('')
  marked.forEach((r, i) => {
    lines.push(`# ${i + 1}) ${esc(r.principalName)} (${esc(r.principalType)}) — ${esc(r.roleName)}`)
    lines.push(`#    Scope: ${esc(r.scope)}`)
    lines.push(`#    Marked by ${esc(r.removalMarkedBy || userEmail)}${r.removalMarkedAt ? ' on ' + fmtDate(r.removalMarkedAt) : ''}`)
    if (r.principalId && r.scope) {
      lines.push(`Remove-AzRoleAssignment -ObjectId "${esc(r.principalId)}" -RoleDefinitionName "${esc(r.roleName)}" -Scope "${esc(r.scope)}" -Confirm:$false`)
      lines.push(`Write-Host "Removed: ${esc(r.principalName)} / ${esc(r.roleName)}" -ForegroundColor Green`)
    } else {
      lines.push(`# WARNING missing principalId or scope — remove manually. Principal: ${esc(r.principalEmail || r.principalName)}`)
    }
    lines.push('')
  })
  return lines.join('\n')
}
