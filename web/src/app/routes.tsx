import { createHashRouter, Navigate, useParams } from 'react-router-dom'
import AppShell from './AppShell'
import Placeholder from '../pages/Placeholder'
import { pageElement } from '../pages/registry'
import {
  FirewallIndex,
  FirewallLayout,
  FirewallPage,
  FirewallRuleDetail,
} from '../pages/firewall/FirewallRoutes'
import { VulnIndex, VulnLayout, VulnPage } from '../pages/vulnerabilities/VulnRoutes'
import {
  IdentityGroupDetail,
  IdentityIndex,
  IdentityLayout,
  IdentityPage,
} from '../pages/identity/IdentityRoutes'
import { DlpIndex, DlpLayout, DlpPage } from '../pages/dlp/DlpRoutes'
import BoardUpdate from '../pages/board/BoardUpdate'
import AdminPanel from '../pages/admin/AdminPanel'
import { PRODUCT_BY_ID, restoredPage } from './nav'
import { FRESH_SESSION, HAS_DEEP_LINK } from './session'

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

export const router = createHashRouter([
  {
    element: <AppShell />,
    children: [
      { index: true, element: <RootRedirect /> },
      {
        path: 'firewall',
        element: <FirewallLayout />,
        children: [
          { index: true, element: <FirewallIndex /> },
          { path: 'rule-detail/:id', element: <FirewallRuleDetail /> },
          { path: ':page', element: <FirewallPage /> },
        ],
      },
      {
        path: 'vulnerabilities',
        element: <VulnLayout />,
        children: [
          { index: true, element: <VulnIndex /> },
          { path: ':page', element: <VulnPage /> },
        ],
      },
      {
        path: 'identity',
        element: <IdentityLayout />,
        children: [
          { index: true, element: <IdentityIndex /> },
          { path: 'group-detail/:groupId', element: <IdentityGroupDetail /> },
          { path: ':page', element: <IdentityPage /> },
        ],
      },
      {
        path: 'dlp',
        element: <DlpLayout />,
        children: [
          { index: true, element: <DlpIndex /> },
          { path: ':page', element: <DlpPage /> },
        ],
      },
      { path: 'board', element: <BoardUpdate /> },
      { path: 'admin', element: <AdminPanel /> },
      { path: ':product', element: <ProductIndex /> },
      { path: ':product/:page', element: <PageRoute /> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
])
