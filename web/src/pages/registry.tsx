/**
 * Registry of ported pages for the GENERIC product routes, keyed by
 * `product/page` (single-page products keyed by just `product`). Products with
 * their own route subtree + provider (firewall, vulnerabilities, identity, dlp)
 * are wired directly in routes.tsx. All entries are lazy so these views (and
 * their heavy deps — recharts, xlsx) load on demand behind the shell's Suspense.
 */
import { lazy, type ReactElement } from 'react'

const ExecDashboard = lazy(() => import('./exec/ExecDashboard'))
const WorkQueue = lazy(() => import('./myqueue/WorkQueue'))
const ActivityLog = lazy(() => import('./activity/ActivityLog'))
const SyncHealth = lazy(() => import('./health/SyncHealth'))
const Reports = lazy(() => import('./reports/Reports'))
const BragFile = lazy(() => import('./bragfile/BragFile'))

const REGISTRY: Record<string, ReactElement> = {
  exec: <ExecDashboard />,
  myqueue: <WorkQueue />,
  activity: <ActivityLog />,
  health: <SyncHealth />,
  reports: <Reports />,
  bragfile: <BragFile />,
}

export function pageElement(product: string, page?: string): ReactElement | null {
  const key = page ? `${product}/${page}` : product
  return REGISTRY[key] ?? null
}
