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
}

export interface ZccUserRecord {
  user: string
  devices: ZccDevice[]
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
}

export interface ZccData {
  syncedAt: string | null
  byUser: Record<string, ZccUserRecord>
  unassignedDevices: ZccDevice[]
  syncHistory: ZccSyncEntry[]
}

export const emptyZccData = (): ZccData => ({
  syncedAt: null,
  byUser: {},
  unassignedDevices: [],
  syncHistory: [],
})

function normalizeZcc(d: ZccData | null | undefined): ZccData {
  if (!d || d.byUser === undefined) return emptyZccData()
  return {
    syncedAt: d.syncedAt || null,
    byUser: d.byUser || {},
    unassignedDevices: d.unassignedDevices || [],
    syncHistory: d.syncHistory || [],
  }
}

export function useZccData() {
  const q = useBlob<ZccData>(ZCC_BLOB)
  return { ...q, data: normalizeZcc(q.data) }
}

/* ================= display helpers ================= */

/** `machineHostname`/`Hostname` show literally "Disabled" when a tenant privacy
 *  policy masks hostname reporting — not a data bug, just an unreliable field
 *  for some devices. Surface that distinctly rather than showing it as a real name. */
export function zccHostnameLabel(hostname?: string): string {
  if (!hostname) return '—'
  if (hostname.trim().toLowerCase() === 'disabled') return 'Hidden by policy'
  return hostname
}

export function ziaStatusBadge(d: Pick<ZccDevice, 'ziaEnabled' | 'ziaHealth'>): { cls: string; label: string } {
  if (d.ziaEnabled === true) {
    if ((d.ziaHealth || '').toLowerCase() === 'active') return { cls: 'hh-badge-success', label: '✓ Enabled' }
    return { cls: 'hh-badge-warning', label: '⚠ Enabled, not connected' }
  }
  if (d.ziaEnabled === false) return { cls: 'hh-badge-danger', label: '⨯ Disabled' }
  return { cls: 'hh-badge-neutral', label: 'Unknown' }
}

export function fmtZccDate(iso?: string): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (isNaN(d.getTime())) return iso
  return d.toLocaleString()
}

/* ================= filtering ================= */

export function filterZccUsers(byUser: Record<string, ZccUserRecord>, search: string): ZccUserRecord[] {
  const all = Object.values(byUser).sort((a, b) => a.user.localeCompare(b.user))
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

/* ================= CSV export ================= */

export function exportZccDevicesCsv(scope: ExportScope, all: ZccUserRecord[], filtered: ZccUserRecord[]) {
  const source = scope === 'view' ? filtered : all
  const rows: (string | number)[][] = []
  for (const r of source) {
    for (const d of r.devices) {
      rows.push([
        r.user,
        zccHostnameLabel(d.hostname),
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
    ['User', 'Hostname', 'OS', 'Agent Version', 'Registration', 'ZIA Status', 'ZIA Health', 'ZIA Last Seen', 'UDID'],
    rows,
  )
}
