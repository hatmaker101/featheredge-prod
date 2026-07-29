/**
 * Navigation model — products (top tabs) and their sub-pages. This is now
 * DERIVED from the per-product manifests in app/modules.ts; each product owns its
 * own nav metadata in pages/<product>/module.tsx. Tab order = MODULES order.
 * The exports (Product, PRODUCTS, PRODUCT_BY_ID, defaultPage, restoredPage) keep
 * the same shapes/behavior so consumers (AppShell, routes.tsx, per-product
 * *Routes.tsx) are unaffected.
 */
import type { SubPage } from './moduleTypes'
import { MODULES } from './modules'

export type { SubPage }

export interface Product {
  id: string
  label: string
  /** Emoji icon shown on the top tab (matches legacy). */
  icon: string
  /** localStorage key that restores the last sub-page (legacy behavior). Omitted for single-page products. */
  restoreKey?: string
  /** Sub-pages (left sidebar). Empty for single-page products (exec, reports, etc.). */
  pages: SubPage[]
}

export const PRODUCTS: Product[] = MODULES.map((m) => ({
  id: m.id,
  label: m.label,
  icon: m.icon,
  restoreKey: m.restoreKey,
  pages: m.pages,
}))

export const PRODUCT_BY_ID: Record<string, Product> = Object.fromEntries(
  PRODUCTS.map((p) => [p.id, p]),
)

/** Default (first) sub-page id for a product, or null for single-page products. */
export function defaultPage(product: Product): string | null {
  return product.pages[0]?.id ?? null
}

/** Last visited sub-page for a product from its restore key, falling back to the default. */
export function restoredPage(product: Product): string | null {
  const def = defaultPage(product)
  if (!product.restoreKey || !def) return def
  const saved = localStorage.getItem(product.restoreKey)
  return saved && product.pages.some((p) => p.id === saved) ? saved : def
}
