import { useBlob } from '../../lib/hooks'
import type { Entity, Finding, Review, SyncRun } from '../../lib/worldTypes'

/**
 * Identity's cross-product "World" slice — the light, dashboard-facing shape.
 * Owned by the identity product; crossproduct.ts composes it. Distinct from
 * the richer IdentityData in lib/identity.ts used by the Identity pages.
 */
export interface IdentityData {
  groups?: Entity[]
  roles?: Array<Record<string, unknown>>
  directoryRoles?: Array<Record<string, unknown>>
  externalAccounts?: Array<Record<string, unknown>>
  memberAccounts?: Array<Record<string, unknown>>
  apps?: Array<Record<string, unknown>>
  findings?: Finding[]
  reviews?: Review[]
  syncHistory?: SyncRun[]
  rolesyncHistory?: SyncRun[]
}

/** Raw-blob loader for the identity World slice (null when unloaded — not normalized). */
export function useIdentityWorld() {
  const q = useBlob<IdentityData>('identity-data.json')
  return { data: q.data ?? null, isPending: q.isPending, isError: q.isError }
}
