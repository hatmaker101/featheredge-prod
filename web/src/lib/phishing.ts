/**
 * Phishing simulation results — manually imported from Check Point Harmony Email &
 * Collaboration's console export (no live API: Check Point's published REST API has
 * no phishing-simulation endpoint, only threat-detection/incident data). Blob:
 * phishing-sim-data.json, wired into dlpStore.tsx as a 6th blob alongside the
 * existing manual-import pair (pa/savePa) since it's the same shape of feature:
 * client-parsed file upload, client-mutated Cosmos blob, no server-side sync.
 */
import { useBlob } from './hooks'
import { downloadCsv, csvDate, type ExportScope } from './csv'

export const PHISHING_BLOB = 'phishing-sim-data.json'

export type PhishingStatus = 'Read' | 'Reported' | 'Unread' | 'Deleted' | 'Phished'
export type PhishingInteraction = 'Clicked' | 'Replied' | ''

export interface PhishingRecord {
  /** Hash of email|campaign|date — dedupes re-imports of the same campaign export. */
  id: string
  name: string
  email: string
  title?: string
  department?: string
  /** "Phishing Simulation" column — the campaign name/theme. */
  campaign: string
  /** "Date" column, kept as the raw string from the export. */
  campaignDate?: string
  status: PhishingStatus
  interaction: PhishingInteraction
  importedAt: string
  importedBy: string
}

export interface PhishingSyncEntry {
  id: string
  /** Source file name. */
  source: string
  runAt: string
  added: number
  updated: number
  skipped: number
  importedBy: string
}

export interface PhishingData {
  records: PhishingRecord[]
  syncHistory: PhishingSyncEntry[]
}

export const emptyPhishingData = (): PhishingData => ({ records: [], syncHistory: [] })

function normalizePhishingData(d: PhishingData | null | undefined): PhishingData {
  if (!d || d.records === undefined) return emptyPhishingData()
  return { records: d.records || [], syncHistory: d.syncHistory || [] }
}

export function usePhishingData() {
  const q = useBlob<PhishingData>(PHISHING_BLOB)
  return { ...q, data: normalizePhishingData(q.data) }
}

/** campaignDate comes in as raw ISO 8601 UTC (e.g. "2026-07-20T18:49:49Z") straight
 *  from Check Point's export — render it in the viewer's local time/format. */
export function fmtPhishingDate(iso?: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (isNaN(d.getTime())) return iso
  return d.toLocaleString()
}

/** Deterministic string hash for the dedup id — same idea as lib/dlp.ts's paHashId,
 *  kept local rather than imported to keep this file domain-independent (matches zcc.ts). */
export function phishingHashId(s: string): string {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0
  return Math.abs(h).toString(36).padStart(10, '0')
}

/* ================= severity ================= */

export type PhishingSeverity = 'phished' | 'clicked' | 'replied' | 'read' | 'no-engagement' | 'reported'

/** Worst-first severity order — lower is worse. Confirmed with the user:
 *  Phished > Clicked > Replied > Read > Unread/Deleted > Reported. */
const SEVERITY_ORDER: Record<PhishingSeverity, number> = {
  phished: 0,
  clicked: 1,
  replied: 2,
  read: 3,
  'no-engagement': 4,
  reported: 5,
}

export function phishingSeverity(r: Pick<PhishingRecord, 'status' | 'interaction'>): PhishingSeverity {
  if (r.status === 'Phished') return 'phished'
  if (r.interaction === 'Clicked') return 'clicked'
  if (r.interaction === 'Replied') return 'replied'
  if (r.status === 'Read') return 'read'
  if (r.status === 'Reported') return 'reported'
  return 'no-engagement' // Unread / Deleted
}

const SEVERITY_BADGE: Record<PhishingSeverity, { cls: string; label: string }> = {
  phished: { cls: 'hh-badge-danger', label: '⨯ Phished' },
  clicked: { cls: 'hh-badge-danger', label: '⚠ Clicked Link' },
  replied: { cls: 'hh-badge-warning', label: '⚠ Replied' },
  read: { cls: 'hh-badge-warning', label: 'Read' },
  'no-engagement': { cls: 'hh-badge-neutral', label: 'No Engagement' },
  reported: { cls: 'hh-badge-success', label: '✓ Reported' },
}

export function phishingSeverityBadge(r: Pick<PhishingRecord, 'status' | 'interaction'>): { cls: string; label: string } {
  return SEVERITY_BADGE[phishingSeverity(r)]
}

export interface PhishingCounts {
  phished: number
  clicked: number
  replied: number
  read: number
  noEngagement: number
  reported: number
}

export function phishingCounts(records: PhishingRecord[]): PhishingCounts {
  const c: PhishingCounts = { phished: 0, clicked: 0, replied: 0, read: 0, noEngagement: 0, reported: 0 }
  for (const r of records) {
    const sev = phishingSeverity(r)
    if (sev === 'phished') c.phished++
    else if (sev === 'clicked') c.clicked++
    else if (sev === 'replied') c.replied++
    else if (sev === 'read') c.read++
    else if (sev === 'reported') c.reported++
    else c.noEngagement++
  }
  return c
}

/* ================= filtering ================= */

export function filterPhishingByStatus(records: PhishingRecord[], severity: PhishingSeverity | null): PhishingRecord[] {
  if (!severity) return records
  return records.filter((r) => phishingSeverity(r) === severity)
}

export function filterPhishingRecords(records: PhishingRecord[], search: string): PhishingRecord[] {
  const all = [...records].sort((a, b) => {
    const sevDiff = SEVERITY_ORDER[phishingSeverity(a)] - SEVERITY_ORDER[phishingSeverity(b)]
    return sevDiff !== 0 ? sevDiff : (b.campaignDate || '').localeCompare(a.campaignDate || '')
  })
  const q = search.trim().toLowerCase()
  if (!q) return all
  return all.filter(
    (r) =>
      r.name.toLowerCase().includes(q) ||
      r.email.toLowerCase().includes(q) ||
      (r.department || '').toLowerCase().includes(q) ||
      (r.title || '').toLowerCase().includes(q) ||
      r.campaign.toLowerCase().includes(q),
  )
}

/* ================= CSV export ================= */

export function exportPhishingCsv(scope: ExportScope, all: PhishingRecord[], filtered: PhishingRecord[]) {
  const source = scope === 'view' ? filtered : all
  const rows = source.map((r) => [
    r.name,
    r.email,
    r.department || '',
    r.title || '',
    r.campaign,
    r.campaignDate || '',
    r.status,
    r.interaction || '',
  ])
  downloadCsv(
    'phishing-simulation' + (scope === 'view' ? '-filtered' : '') + '-' + csvDate() + '.csv',
    ['Name', 'Email', 'Department', 'Title', 'Campaign', 'Date', 'Status', 'Interaction'],
    rows,
  )
}
