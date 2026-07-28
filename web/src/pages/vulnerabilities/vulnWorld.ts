import { useBlob, useRecords } from '../../lib/hooks'
import type { SyncRun, Vuln } from '../../lib/worldTypes'

/**
 * Vulnerability + patch cross-product "World" slices — the light,
 * dashboard-facing shapes. Owned by the vulnerabilities product;
 * crossproduct.ts composes them. Distinct from lib/vulnerabilities.ts /
 * lib/patch.ts used by the Vulnerabilities pages.
 */
export interface VulnData {
  vulns?: Vuln[]
  config?: { holidays?: string[]; warnThreshold?: number; staleCloseDays?: number }
  syncHistory?: SyncRun[]
  history?: Array<Record<string, number | string>>
}
export interface PatchData {
  patches?: Array<{ severity?: string; affectedHostCount?: number; [k: string]: unknown }>
  syncHistory?: SyncRun[]
}

/**
 * Loads the vuln + patch World slices. Vulnerabilities are read from the
 * AUTHORITATIVE per-CVE record store (+ vulnerability-meta), NOT the
 * best-effort/trimmed legacy vulnerability-data blob — so exec/queue/health
 * rollups match the Vulnerabilities product. patch-data.json is co-loaded
 * here. `isPending`/`isError` aggregate the 3 underlying queries so that
 * useWorld's every-pending / any-error contract is preserved exactly.
 */
export function useVulnWorld() {
  const vulnRecs = useRecords<{ id: string; type: string; v: Vuln }>('vuln')
  const vulnMeta = useBlob<{ config?: VulnData['config']; history?: VulnData['history']; syncHistory?: SyncRun[] }>(
    'vulnerability-meta.json',
  )
  const patch = useBlob<PatchData>('patch-data.json')
  const vuln: VulnData | null =
    vulnRecs.data || vulnMeta.data
      ? {
          vulns: (vulnRecs.data || []).map((d) => d.v).filter(Boolean),
          config: vulnMeta.data?.config,
          history: vulnMeta.data?.history,
          syncHistory: vulnMeta.data?.syncHistory,
        }
      : null
  const parts = [vulnRecs, vulnMeta, patch]
  return {
    vuln,
    patch: patch.data ?? null,
    isPending: parts.every((q) => q.isPending),
    isError: parts.some((q) => q.isError),
  }
}
