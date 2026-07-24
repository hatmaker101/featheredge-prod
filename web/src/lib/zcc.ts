/**
 * ZCC (Zscaler Client Connector) enrolled-device inventory + per-device
 * ZIA enabled/disabled status. Blob: zcc-devices-data.json. Own top-level
 * blob (same tier as dlp-data.json / genai-audit-queue.json) — synced
 * server-side via the zcc-device-sync action, so this module has no
 * client-side merge logic, only read/display/export helpers.
 */
import { useBlob } from './hooks'
import { downloadCsv, csvDate, type ExportScope } from './csv'

export const ZCC_BLOB = 'zcc-devices-data.json'

export interface ZccDevice {
  udid: string
  hostname: string
  user: string
  owner?: string
  detail?: string
  osVersion?: string
  agentVersion?: string
  manufacturer?: string
  policyName?: string
  registrationState?: string
  registrationTime?: string
  lastSeenTime?: string
  vpnState?: number
  /** true | false | null — null means the service-status CSV didn't match this device. */
  ziaEnabled: boolean | null
  ziaHealth?: string
  ziaLastSeen?: string
  /** True when this device's user isn't in Entra's current enabled-user set —
   *  cross-referenced server-side against the same source as the PIM companion
   *  picker. A strong signal the device should have been deregistered from ZCC. */
  offboarded?: boolean
}

export interface ZccUserRecord {
  user: string
  devices: ZccDevice[]
  /** From Entra's employeeHireDate — when they were supposed to start, distinct from
   *  when the Entra account itself was created. Lets you compare hire date against
   *  actual ZCC enrollment date to catch onboarding delays. */
  hireDate?: string
}

export interface ZccSyncEntry {
  id?: string
  runAt: string
  triggeredBy?: string
  deviceCount?: number
  userCount?: number
  csvMatched?: number
  csvUnmatched?: number
  ziaColumnFound?: boolean
  carriedForward?: number
  csvError?: string | null
}

/** An Entra user created recently with no device anywhere in ZCC yet — the
 *  known "Zscaler didn't auto-enroll this new hire" gap. */
export interface ZccNewHireCandidate {
  displayName: string
  upn: string
  mail?: string
  createdDateTime: string
  hireDate?: string
}

export interface ZccData {
  syncedAt: string | null
  /** Last run that actually got a fresh ZIA-status match from Zscaler's CSV
   *  export — distinct from `syncedAt` (device inventory) since that export
   *  is suspected rate-limited and can fail while the inventory sync still
   *  succeeds (status carried forward from the last successful match). */
  ziaRefreshedAt: string | null
  byUser: Record<string, ZccUserRecord>
  unassignedDevices: ZccDevice[]
  /** Recently-created Entra users with zero devices anywhere in ZCC. */
  notYetEnrolled: ZccNewHireCandidate[]
  syncHistory: ZccSyncEntry[]
}

export const emptyZccData = (): ZccData => ({
  syncedAt: null,
  ziaRefreshedAt: null,
  byUser: {},
  unassignedDevices: [],
  notYetEnrolled: [],
  syncHistory: [],
})

function normalizeZcc(d: ZccData | null | undefined): ZccData {
  if (!d || d.byUser === undefined) return emptyZccData()
  return {
    syncedAt: d.syncedAt || null,
    ziaRefreshedAt: d.ziaRefreshedAt || null,
    byUser: d.byUser || {},
    unassignedDevices: d.unassignedDevices || [],
    notYetEnrolled: d.notYetEnrolled || [],
    syncHistory: d.syncHistory || [],
  }
}

export function useZccData() {
  const q = useBlob<ZccData>(ZCC_BLOB)
  return { ...q, data: normalizeZcc(q.data) }
}

/* ================= display helpers ================= */

/** ZCC's udid is "<device-code>:<hash>" — the device-code segment is the suffix
 *  of the Computer Name shown in Tanium/Intune (e.g. udid "MZ01TTXY:..." <->
 *  Computer Name "HH-MZ01TTXY"). Confirmed against one real example (Jaylin
 *  Supan / HH-MZ01TTXY) — verify this prefix holds across the fleet and adjust
 *  if a device ever shows a different org prefix. */
export const COMPUTER_NAME_PREFIX = 'HH-'

export function zccComputerName(udid?: string): string {
  if (!udid) return ''
  const code = udid.split(':')[0]
  return code ? `${COMPUTER_NAME_PREFIX}${code}` : ''
}

/** `machineHostname`/`Hostname` show literally "Disabled" when a tenant privacy
 *  policy masks hostname reporting — not a data bug, just an unreliable field
 *  for some devices. Surface that distinctly rather than showing it as a real name. */
export function zccHostnameLabel(hostname?: string): string {
  if (!hostname) return '—'
  if (hostname.trim().toLowerCase() === 'disabled') return 'Hidden by policy'
  return hostname
}

export type ZiaStatusKind = 'enabled' | 'not-connected' | 'disabled' | 'unknown'

/** Worst-first severity order — lower is worse. Shared by the per-device badge,
 *  the per-user summary badge, and the page-level counts, so all three always agree. */
const ZIA_SEVERITY_ORDER: Record<ZiaStatusKind, number> = { disabled: 0, 'not-connected': 1, unknown: 2, enabled: 3 }

export function ziaStatusKind(d: Pick<ZccDevice, 'ziaEnabled' | 'ziaHealth'>): ZiaStatusKind {
  if (d.ziaEnabled === true) return (d.ziaHealth || '').toLowerCase() === 'active' ? 'enabled' : 'not-connected'
  if (d.ziaEnabled === false) return 'disabled'
  return 'unknown'
}

const ZIA_STATUS_BADGE: Record<ZiaStatusKind, { cls: string; label: string }> = {
  enabled: { cls: 'hh-badge-success', label: '✓ Enabled' },
  'not-connected': { cls: 'hh-badge-warning', label: '⚠ Enabled - No Recent Check-Ins' },
  disabled: { cls: 'hh-badge-danger', label: '⨯ Disabled' },
  unknown: { cls: 'hh-badge-neutral', label: 'Unknown' },
}

export function ziaStatusBadge(d: Pick<ZccDevice, 'ziaEnabled' | 'ziaHealth'>): { cls: string; label: string } {
  return ZIA_STATUS_BADGE[ziaStatusKind(d)]
}

/** Worst status across a user's devices — shown next to their UPN so a mixed
 *  fleet (e.g. one disabled device) still surfaces as attention-worthy at a glance. */
export function userZiaBadge(devices: ZccDevice[]): { cls: string; label: string } {
  if (!devices.length) return { cls: 'hh-badge-neutral', label: 'No devices' }
  let worst = devices[0]
  for (const d of devices) {
    if (ZIA_SEVERITY_ORDER[ziaStatusKind(d)] < ZIA_SEVERITY_ORDER[ziaStatusKind(worst)]) worst = d
  }
  return ziaStatusBadge(worst)
}

export interface ZiaCounts {
  enabled: number
  notConnected: number
  disabled: number
  unknown: number
}

export function ziaCounts(devices: ZccDevice[]): ZiaCounts {
  const c: ZiaCounts = { enabled: 0, notConnected: 0, disabled: 0, unknown: 0 }
  for (const d of devices) {
    const kind = ziaStatusKind(d)
    if (kind === 'enabled') c.enabled++
    else if (kind === 'not-connected') c.notConnected++
    else if (kind === 'disabled') c.disabled++
    else c.unknown++
  }
  return c
}

export function fmtZccDate(iso?: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (isNaN(d.getTime())) return iso
  return d.toLocaleString()
}

/** `registrationTime`/`lastSeenTime` from ZCC's getDevices are Unix epoch
 *  SECONDS as a numeric string (confirmed against the real tenant) — NOT an
 *  ISO date string like `ziaLastSeen`, so they need their own parser rather
 *  than going through `fmtZccDate`. */
export function parseZccEpochSeconds(v?: string): number | null {
  if (!v) return null
  const n = parseInt(v, 10)
  return Number.isFinite(n) && n > 0 ? n * 1000 : null
}

export function fmtZccEpochSeconds(v?: string): string {
  const ms = parseZccEpochSeconds(v)
  return ms == null ? '—' : new Date(ms).toLocaleDateString()
}

/* ================= filtering ================= */

export function isOffboardedUser(r: ZccUserRecord): boolean {
  return r.devices.some((d) => d.offboarded)
}

/** Active (non-offboarded) users, sorted alphabetically — the main ZCC Devices page's list. */
export function activeZccUsers(byUser: Record<string, ZccUserRecord>): ZccUserRecord[] {
  return Object.values(byUser).filter((r) => !isOffboardedUser(r))
}

/** Offboarded users, sorted alphabetically — the Offboarded Devices page's list. */
export function offboardedZccUsers(byUser: Record<string, ZccUserRecord>): ZccUserRecord[] {
  return Object.values(byUser).filter(isOffboardedUser)
}

/** Narrows both the user list AND each user's devices down to a single ZIA status —
 *  clicking a toolbar count (e.g. "12 enabled") drills into exactly those devices,
 *  not just the users who happen to have one matching device among several. */
export function filterZccUsersByStatus(users: ZccUserRecord[], status: ZiaStatusKind | null): ZccUserRecord[] {
  if (!status) return users
  return users
    .map((r) => ({ ...r, devices: r.devices.filter((d) => ziaStatusKind(d) === status) }))
    .filter((r) => r.devices.length > 0)
}

/** Enrollment window (days) used to flag newly-registered devices — catches the
 *  known gap where a new hire's device didn't get auto-enrolled promptly. */
export const NEWLY_ENROLLED_DAYS = 14

export function isNewlyEnrolled(d: ZccDevice): boolean {
  const ms = parseZccEpochSeconds(d.registrationTime)
  if (ms == null) return false
  return Date.now() - ms <= NEWLY_ENROLLED_DAYS * 86400000
}

export function hasNewlyEnrolledDevice(r: ZccUserRecord): boolean {
  return r.devices.some(isNewlyEnrolled)
}

/** Users with at least one device enrolled within the last NEWLY_ENROLLED_DAYS,
 *  sorted most-recent-first — surfaced as its own section on the main page
 *  (not a separate page) so new hires stay visible until they "graduate" into
 *  the regular alphabetical list. */
export function newlyEnrolledZccUsers(users: ZccUserRecord[]): ZccUserRecord[] {
  const latestRegistration = (r: ZccUserRecord) =>
    Math.max(...r.devices.map((d) => parseZccEpochSeconds(d.registrationTime) ?? 0))
  return users.filter(hasNewlyEnrolledDevice).sort((a, b) => latestRegistration(b) - latestRegistration(a))
}

export function filterZccUsers(users: ZccUserRecord[], search: string): ZccUserRecord[] {
  const all = [...users].sort((a, b) => a.user.localeCompare(b.user))
  const q = search.trim().toLowerCase()
  if (!q) return all
  return all.filter(
    (r) =>
      r.user.toLowerCase().includes(q) ||
      r.devices.some(
        (d) => d.hostname.toLowerCase().includes(q) || d.udid.toLowerCase().includes(q) || (d.detail || '').toLowerCase().includes(q),
      ),
  )
}

export function filterNewHireCandidates(list: ZccNewHireCandidate[], search: string): ZccNewHireCandidate[] {
  const all = [...list].sort((a, b) => new Date(b.createdDateTime).getTime() - new Date(a.createdDateTime).getTime())
  const q = search.trim().toLowerCase()
  if (!q) return all
  return all.filter(
    (c) => c.displayName.toLowerCase().includes(q) || c.upn.toLowerCase().includes(q) || (c.mail || '').toLowerCase().includes(q),
  )
}

/* ================= CSV export ================= */

export function exportZccDevicesCsv(scope: ExportScope, all: ZccUserRecord[], filtered: ZccUserRecord[]) {
  const source = scope === 'view' ? filtered : all
  const rows: (string | number)[][] = []
  for (const r of source) {
    for (const d of r.devices) {
      rows.push([
        r.user,
        fmtZccDate(r.hireDate),
        zccComputerName(d.udid),
        d.offboarded ? 'Yes' : 'No',
        zccHostnameLabel(d.hostname),
        fmtZccEpochSeconds(d.registrationTime),
        d.osVersion || '',
        d.agentVersion || '',
        d.registrationState || '',
        d.ziaEnabled === true ? 'Enabled' : d.ziaEnabled === false ? 'Disabled' : 'Unknown',
        d.ziaHealth || '',
        d.ziaLastSeen || '',
        d.udid,
      ])
    }
  }
  downloadCsv(
    'zcc-devices' + (scope === 'view' ? '-filtered' : '') + '-' + csvDate() + '.csv',
    ['User', 'Hire Date', 'Computer Name', 'Offboarded', 'Hostname', 'ZCC Enrolled', 'OS', 'Agent Version', 'Registration', 'ZIA Status', 'ZIA Health', 'ZIA Last Seen', 'UDID'],
    rows,
  )
}

export function exportNewHireCandidatesCsv(scope: ExportScope, all: ZccNewHireCandidate[], filtered: ZccNewHireCandidate[]) {
  const source = scope === 'view' ? filtered : all
  const rows = source.map((c) => [c.displayName, c.upn, c.mail || '', fmtZccDate(c.hireDate), fmtZccDate(c.createdDateTime)])
  downloadCsv(
    'zcc-not-yet-enrolled' + (scope === 'view' ? '-filtered' : '') + '-' + csvDate() + '.csv',
    ['Name', 'UPN', 'Email', 'Hire Date', 'Entra Created'],
    rows,
  )
}
