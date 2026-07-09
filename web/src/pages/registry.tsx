/**
 * Registry of ported pages, keyed by `product/page` (single-page products use
 * just `product`). Routes render the registered component, or Placeholder if a
 * page hasn't been ported yet. Phase 2 adds entries here as products land.
 */
import type { ReactElement } from 'react'
import FirewallDashboard from './firewall/FirewallDashboard'
import FirewallRules from './firewall/FirewallRules'

const REGISTRY: Record<string, ReactElement> = {
  'firewall/dashboard': <FirewallDashboard />,
  'firewall/rules': <FirewallRules />,
}

export function pageElement(product: string, page?: string): ReactElement | null {
  const key = page ? `${product}/${page}` : product
  return REGISTRY[key] ?? null
}
