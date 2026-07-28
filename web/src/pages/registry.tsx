/**
 * Element resolver for the GENERIC product routes (single-page products keyed by
 * product id). The elements come from each product's manifest (module.element);
 * products with their own route subtree + provider (firewall, vulnerabilities,
 * identity, dlp) contribute a `route` instead and are wired via routes.tsx.
 * Elements are lazy inside the manifests, so heavy deps (recharts, xlsx) load on
 * demand behind the shell's Suspense.
 */
import { type ReactElement } from 'react'
import { MODULES } from '../app/modules'

const REGISTRY: Record<string, ReactElement> = Object.fromEntries(
  MODULES.filter((m) => m.element).map((m) => [m.id, m.element as ReactElement]),
)

export function pageElement(product: string, page?: string): ReactElement | null {
  const key = page ? `${product}/${page}` : product
  return REGISTRY[key] ?? null
}
