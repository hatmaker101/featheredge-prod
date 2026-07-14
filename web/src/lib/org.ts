import { callAction } from './api'

/**
 * Manager hierarchy (email → manager email) is synced from Microsoft Graph via
 * `?action=graph-manager-sync` and persisted SERVER-SIDE (the backend reads it
 * to authorize brag-file visibility: owner + manager + manager's manager).
 * The frontend only TRIGGERS the sync — it never reads or writes the map, so
 * the authorization source can't be tampered with from the client.
 */
export interface ManagerSyncResult {
  /** total member users seen */
  total: number
  /** how many had a manager resolved */
  withManager: number
  syncedAt: string
}

/** Run the Graph manager sync (backend persists the org map). Returns a summary. */
export async function syncManagerHierarchy(): Promise<ManagerSyncResult> {
  return callAction<ManagerSyncResult>('graph-manager-sync')
}
