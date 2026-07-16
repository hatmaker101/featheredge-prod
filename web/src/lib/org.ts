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

/** One assignable person (from the org-hierarchy names map, Security-scoped). */
export interface OrgPerson {
  email: string
  name: string
}

/** List assignable people for assignee pickers. Read-only directory data. */
export async function listOrgPeople(): Promise<OrgPerson[]> {
  const r = await callAction<{ people?: OrgPerson[] }>('org-people')
  return r.people ?? []
}

/** Notify an assignee (email + Teams) that a tech-debt item/task is theirs.
 *  Best-effort — callers should not let a failure block the assignment save. */
export async function notifyAssignment(input: {
  to: string
  itemTitle: string
  taskTitle?: string
  assignerName?: string
  /** Noun used in the message copy, e.g. 'tech-debt item' (default) or 'delegation'. */
  itemKind?: string
}): Promise<void> {
  await callAction('techdebt-notify', { body: input })
}

/** Notify a user they were @-mentioned in a note (email + Teams). Best-effort —
 *  callers should not let a failure block the note save. `to` must be an org
 *  member (server-enforced, same as assignment notifications). */
export async function notifyMention(input: {
  to: string
  byName?: string
  itemTitle: string
  snippet: string
}): Promise<void> {
  await callAction('mention-notify', { body: input })
}

/** Post a congrats to the team channel when a tech-debt item is completed —
 *  names of everyone who worked on it, no percentages. Best-effort. */
export async function notifyTechDebtCompleted(input: {
  title: string
  contributors: string[]
}): Promise<void> {
  await callAction('techdebt-completed', { body: input })
}
