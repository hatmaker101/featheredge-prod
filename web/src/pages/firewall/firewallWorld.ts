import { useBlob } from '../../lib/hooks'
import type { Entity, Finding, Review, SyncRun } from '../../lib/worldTypes'

/**
 * Firewall's cross-product "World" slice — the light, dashboard-facing shape
 * (only the fields exec/queue/health/activity read). Owned by the firewall
 * product; crossproduct.ts composes it. Intentionally distinct from the
 * richer FirewallData in lib/firewall.ts used by the Firewall pages.
 */
export interface FirewallData {
  rules?: Entity[]
  findings?: Finding[]
  changes?: Array<Record<string, unknown>>
  reviews?: Review[]
  syncHistory?: SyncRun[]
}

/**
 * Raw-blob loader for the firewall World slice. Returns `null` when unloaded
 * (preserving the safeLoad 3-state contract) — NOT normalized to an empty
 * object like lib/firewall.ts's useFirewallData(). Do not swap for that hook.
 */
export function useFirewallWorld() {
  const q = useBlob<FirewallData>('firewall-data.json')
  return { data: q.data ?? null, isPending: q.isPending, isError: q.isError }
}
