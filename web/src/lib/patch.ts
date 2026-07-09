/**
 * Tanium Patch Compliance domain model + helpers, ported from index.html.
 * Blob: patch-data.json. Mostly read-only (populated by the tanium-patch-sync action).
 */
import { useBlob } from './hooks'
import { downloadCsv, csvDate, type ExportScope } from './csv'
import { fmtDate } from './vulnerabilities'

export const PATCH_BLOB = 'patch-data.json'

export interface Patch {
  patchId: string
  title?: string
  product?: string
  severity?: string
  classification?: string
  status?: string
  affectedHostCount?: number
  sampleHosts?: string[]
  releaseDate?: string
  cves?: string[]
}

export interface PatchSyncEntry {
  runAt: string
  errors?: number
  deferred?: boolean
}

export interface PatchData {
  patches: Patch[]
  syncHistory: PatchSyncEntry[]
  config: Record<string, unknown>
}

export const emptyPatchData = (): PatchData => ({ patches: [], syncHistory: [], config: {} })

function normalize(d: PatchData | undefined): PatchData | undefined {
  if (!d) return d
  return { patches: d.patches || [], syncHistory: d.syncHistory || [], config: d.config || {} }
}

/** Load patch-data.json. Returns empty on absent (null); undefined while pending/error. */
export function usePatchData() {
  const q = useBlob<PatchData>(PATCH_BLOB)
  const data = q.data === null ? emptyPatchData() : normalize(q.data)
  return { ...q, data }
}

export interface PatchFilter {
  search: string
  severity: string
  sort: string
  dir: 1 | -1
}

export const DEFAULT_PATCH_FILTER: PatchFilter = {
  search: '',
  severity: '',
  sort: 'affectedHostCount',
  dir: -1,
}

const SEV_RANK: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1, informational: 0 }

function patchVal(p: Patch, col: string): number | string {
  if (col === 'severity') return SEV_RANK[(p.severity || '').toLowerCase()] || 0
  if (col === 'affectedHostCount') return p.affectedHostCount || 0
  if (col === 'releaseDate') return Date.parse(p.releaseDate || '') || 0
  const v = (p as unknown as Record<string, unknown>)[col]
  return (v == null ? '' : String(v)).toLowerCase()
}

export function filterPatches(data: PatchData, f: PatchFilter): Patch[] {
  const s = (f.search || '').toLowerCase()
  return (data.patches || [])
    .filter((p) => {
      if (f.severity && p.severity !== f.severity) return false
      if (s && !`${p.patchId} ${p.title} ${(p.cves || []).join(' ')}`.toLowerCase().includes(s)) return false
      return true
    })
    .sort((a, b) => {
      const av = patchVal(a, f.sort)
      const bv = patchVal(b, f.sort)
      return av < bv ? -f.dir : av > bv ? f.dir : 0
    })
}

export function exportPatchCsv(scope: ExportScope, all: Patch[], filtered: Patch[]) {
  const source = scope === 'view' ? filtered : all
  const rows = source.map((p) => [
    p.patchId,
    p.title ?? '',
    p.product || '',
    p.severity ?? '',
    p.classification ?? '',
    p.status ?? '',
    p.affectedHostCount ?? 0,
    (p.sampleHosts || []).slice(0, 10).join('; ') +
      ((p.affectedHostCount || 0) > Math.min(10, (p.sampleHosts || []).length) ? ' …' : ''),
    p.releaseDate ? fmtDate(p.releaseDate) : '',
    (p.cves || []).join('; '),
  ])
  downloadCsv(
    'patch-compliance' + (scope === 'view' ? '-filtered' : '') + '-' + csvDate() + '.csv',
    ['Patch', 'Title', 'Product', 'Severity', 'Classification', 'Status', 'Missing Hosts', 'Host List', 'Release Date', 'CVEs'],
    rows,
  )
}
