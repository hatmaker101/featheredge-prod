import { useBlob } from '../../lib/hooks'
import type { Entity, Finding, Review, SyncRun } from '../../lib/worldTypes'

/**
 * DLP's cross-product "World" slice — the light, dashboard-facing shape.
 * Owned by the DLP product; crossproduct.ts composes it. Distinct from the
 * richer DlpData in lib/dlp.ts used by the DLP pages.
 */
export interface DlpData {
  policies?: Entity[]
  findings?: Finding[]
  reviews?: Review[]
  syncHistory?: SyncRun[]
}

/** Raw-blob loader for the DLP World slice (null when unloaded — not normalized). */
export function useDlpWorld() {
  const q = useBlob<DlpData>('dlp-data.json')
  return { data: q.data ?? null, isPending: q.isPending, isError: q.isError }
}
