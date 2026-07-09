/**
 * Registry of ported pages for the GENERIC product routes, keyed by
 * `product/page` (single-page products keyed by just `product`). Products
 * with their own route subtree + provider (firewall, vulnerabilities,
 * identity, dlp) are wired directly in routes.tsx and are not listed here.
 * Routes render the registered component, or Placeholder if not yet ported.
 */
import type { ReactElement } from 'react'
import ExecDashboard from './exec/ExecDashboard'
import WorkQueue from './myqueue/WorkQueue'
import ActivityLog from './activity/ActivityLog'
import SyncHealth from './health/SyncHealth'
import Reports from './reports/Reports'

const REGISTRY: Record<string, ReactElement> = {
  exec: <ExecDashboard />,
  myqueue: <WorkQueue />,
  activity: <ActivityLog />,
  health: <SyncHealth />,
  reports: <Reports />,
}

export function pageElement(product: string, page?: string): ReactElement | null {
  const key = page ? `${product}/${page}` : product
  return REGISTRY[key] ?? null
}
