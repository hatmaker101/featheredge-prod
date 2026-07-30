/**
 * The single product registry. Each product's manifest lives in its own folder
 * (pages/<product>/module.tsx); this file is the ONE place that lists them, in
 * top-tab order. nav.ts, routes.tsx, and pages/registry.tsx all derive from MODULES.
 * Adding a product = create its folder + add one import line here.
 */
import type { ProductModule } from './moduleTypes'
import exec from '../pages/exec/module'
import myqueue from '../pages/myqueue/module'
import firewall from '../pages/firewall/module'
import identity from '../pages/identity/module'
import dlp from '../pages/dlp/module'
import compliance from '../pages/compliance/module'
import vulnerabilities from '../pages/vulnerabilities/module'
import reports from '../pages/reports/module'
import health from '../pages/health/module'
import activity from '../pages/activity/module'

export const MODULES: ProductModule[] = [
  exec,
  myqueue,
  firewall,
  identity,
  dlp,
  compliance,
  vulnerabilities,
  reports,
  health,
  activity,
]
