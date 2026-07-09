/**
 * Registry of ported pages for the GENERIC product routes, keyed by
 * `product/page`. Products with their own route subtree + provider (e.g.
 * firewall) are wired directly in routes.tsx and are not listed here.
 * Routes render the registered component, or Placeholder if not yet ported.
 */
import type { ReactElement } from 'react'

const REGISTRY: Record<string, ReactElement> = {}

export function pageElement(product: string, page?: string): ReactElement | null {
  const key = page ? `${product}/${page}` : product
  return REGISTRY[key] ?? null
}
