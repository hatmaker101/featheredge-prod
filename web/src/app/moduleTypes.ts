/**
 * Per-product "module manifest" contract. Each product folder exports a
 * ProductModule (pages/<product>/module.tsx); app/modules.ts collects them and
 * the shell (nav.ts, routes.tsx, registry.tsx) is DERIVED from that list instead
 * of hardcoding every product. Adding/renaming a page touches only its module.
 */
import type { ReactElement } from 'react'
import type { RouteObject } from 'react-router-dom'

export interface SubPage {
  id: string
  label: string
}

export interface ProductModule {
  id: string
  label: string
  /** Emoji icon shown on the top tab (matches legacy). */
  icon: string
  /** localStorage key that restores the last sub-page. Omitted for single-page products. */
  restoreKey?: string
  /** Sub-pages (left sidebar). Empty for single-page products (exec, reports, etc.). */
  pages: SubPage[]
  /**
   * Heavy products (own provider + route subtree): returns the FULL route node
   * mounted under the shell — `path`, layout `element`, and `children` (lazy inside).
   * Set EITHER this OR `element`, never both.
   */
  route?: () => RouteObject
  /**
   * Generic single-page products: the lazy element rendered by the generic
   * ProductIndex/PageRoute path. Set EITHER this OR `route`, never both.
   */
  element?: ReactElement
}
