import { lazy, Suspense } from 'react'
import { createHashRouter, Navigate, useParams } from 'react-router-dom'
import AppShell from './AppShell'
import Placeholder from '../pages/Placeholder'
import { pageElement } from '../pages/registry'
import { PRODUCT_BY_ID, restoredPage } from './nav'
import { MODULES } from './modules'
import { FRESH_SESSION, HAS_DEEP_LINK } from './session'

/**
 * Route chunks are lazy per product: each heavy product contributes its own
 * route subtree from its manifest (pages/<product>/module.tsx), and the generic
 * single-page views resolve via pageElement() — both lazy, so recharts/pptxgenjs/
 * xlsx stay out of the initial bundle. A Suspense boundary around the shell's
 * Outlet shows a spinner while a chunk downloads.
 */
const BoardUpdate = lazy(() => import('../pages/board/BoardUpdate'))
const AdminPanel = lazy(() => import('../pages/admin/AdminPanel'))
const QuickCapture = lazy(() => import('../pages/myqueue/QuickCapture'))

/**
 * Routing. HashRouter (`#/product/page`) preserves the legacy `#product/subpage`
 * deep links used by Teams/email alerts — see normalizeLegacyHash() which adds
 * the leading slash so `#firewall/rules` still resolves. Root and product-index
 * routes reproduce the legacy last-page restore (fe_product + per-product keys).
 */

/**
 * `/` → on a fresh session with no deep link, land on the Executive Dashboard
 * (behind the vault intro), matching the legacy behavior. Otherwise restore the
 * last product + its last sub-page (fallback firewall).
 */
function RootRedirect() {
  if (FRESH_SESSION && !HAS_DEEP_LINK) return <Navigate to="/exec" replace />
  const saved = localStorage.getItem('fe_product') || 'firewall'
  const product = PRODUCT_BY_ID[saved] ? saved : 'firewall'
  const page = restoredPage(PRODUCT_BY_ID[product])
  return <Navigate to={page ? `/${product}/${page}` : `/${product}`} replace />
}

/** `/:product` → redirect multi-page products to their restored sub-page; render single-page products. */
function ProductIndex() {
  const { product = '' } = useParams()
  const p = PRODUCT_BY_ID[product]
  if (!p) return <Navigate to="/" replace />
  const page = restoredPage(p)
  if (page) return <Navigate to={`/${product}/${page}`} replace />
  return pageElement(product) ?? <Placeholder product={product} />
}

/** `/:product/:page` → the ported page, or Placeholder until Phase 2 ports it. */
function PageRoute() {
  const { product = '', page = '' } = useParams()
  const p = PRODUCT_BY_ID[product]
  if (!p) return <Navigate to="/" replace />
  if (!p.pages.some((sp) => sp.id === page)) return <Navigate to={`/${product}`} replace />
  return pageElement(product, page) ?? <Placeholder product={product} page={page} />
}

/** Rewrite a legacy `#product/subpage` (no leading slash) to `#/product/subpage`. */
export function normalizeLegacyHash() {
  const h = window.location.hash
  if (h.length > 1 && h[1] !== '/') {
    window.location.hash = '#/' + h.slice(1)
  }
}

// MUST run before createHashRouter reads the initial location, so legacy
// deep links (`#firewall/rules`) resolve on first load.
normalizeLegacyHash()

// Take scroll restoration away from the browser entirely. With HashRouter,
// clicking a Link back to an already-visited hash pushes a *new* history
// entry — the browser has no memory of a prior scroll position for it and
// defaults to the top, which fights any page-level restore (e.g. Security
// Groups "Back to groups") happening in the same tick. Pages that need
// scroll restoration handle it themselves via sessionStorage.
if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual'

// Heavy products contribute their own route subtree from their manifest. Placed
// before the `:product`/`:product/:page` catch-all so their static paths win.
const productRoutes = MODULES.filter((m) => m.route).map((m) => m.route!())

export const router = createHashRouter([
  // Shell-less route for the detached Magpie quick-capture window (window.open).
  // Static segment outranks `:product`, so it never resolves as a product page.
  {
    path: 'quick-magpie',
    element: <Suspense fallback={<div className="hh-state"><div className="hh-spinner" /></div>}><QuickCapture /></Suspense>,
  },
  {
    element: <AppShell />,
    children: [
      { index: true, element: <RootRedirect /> },
      ...productRoutes,
      { path: 'board', element: <BoardUpdate /> },
      { path: 'admin', element: <AdminPanel /> },
      { path: ':product', element: <ProductIndex /> },
      { path: ':product/:page', element: <PageRoute /> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
])
