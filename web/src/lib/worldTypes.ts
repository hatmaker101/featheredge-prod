/**
 * Generic cross-product types shared by the per-product World slices
 * (pages/<product>/<product>World.ts) AND the aggregation helpers in
 * crossproduct.ts. This is a LEAF module — it imports nothing, so product
 * world modules can import these without a runtime cycle back through
 * crossproduct. (Moved out of crossproduct.ts in the modularization Phase 2b.)
 */

export interface Finding {
  findingId?: string
  id?: string
  status?: string
  risk?: string
  description?: string
  assigned?: string
  createdAt?: string
  resolvedAt?: string
  updatedAt?: string
  createdBy?: string
  ticketId?: string | number
  ticketUrl?: string
  ticketStatus?: string
  platform?: string
  ruleId?: string
  policyId?: string
  [k: string]: unknown
}

export interface Entity {
  compliance?: string
  [k: string]: unknown
}

/** Per-endpoint detection dates for a CVE (Tanium reports firstFound per host). */
export interface HostDate {
  host: string
  firstFound?: string | null
  lastFound?: string | null
}

export interface Vuln {
  cveId: string
  title?: string
  severity?: string
  status?: string
  assigned?: string
  assignedName?: string
  slaStart?: string
  firstDetected?: string
  createdAt?: string
  /** Per-host first/last seen; when present, SLA is computed per endpoint. */
  hostDates?: HostDate[]
  ticketId?: string | number
  ticketUrl?: string
  ticketStatus?: string
  [k: string]: unknown
}

export interface SyncRun {
  runAt: string
  triggeredBy?: string
  platform?: string
  kind?: string
  source?: string
  total?: number
  added?: number
  updated?: number
  errors?: number
}

export interface Review {
  createdAt?: string
  createdBy?: string
  [k: string]: unknown
}

export interface ActivityEvent {
  id: string
  ts: string
  actor?: string
  product?: string
  action?: string
  severity?: string
  entityType?: string
  entityId?: string
  entityName?: string
  detail?: string
}

export interface PostureSnapshot {
  date: string
  totalEntities?: number
  compliancePct?: number
  openFindings?: number
  overdue?: number
  riskScore?: number
}
