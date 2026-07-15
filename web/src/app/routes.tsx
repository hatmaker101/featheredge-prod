import { lazy, Suspense } from 'react'
import { createHashRouter, Navigate, useParams } from 'react-router-dom'
import AppShell from './AppShell'
import Placeholder from '../pages/Placeholder'
import { pageElement } from '../pages/registry'
import { PRODUCT_BY_ID, restoredPage } from './nav'
import { FRESH_SESSION, HAS_DEEP_LINK } from './session'

/**
 * Lazy route chunks: each product + the heavy single-page views load on demand
 * (recharts/pptxgenjs/xlsx no longer ship in the initial bundle). A Suspense
 * boundary around the shell's Outlet shows a spinner while a chunk downloads.
 */
type Mod = Record<string, React.ComponentType<unknown>>
const lz = (loader: () => Promise<Mod>, key: string) =>
  lazy(() => loader().then((m) => ({ default: m[key] })))

const FW = () => import('../pages/firewall/FirewallRoutes')
const FirewallLayout = lz(FW, 'FirewallLayout')
const FirewallIndex = lz(FW, 'FirewallIndex')
const FirewallPage = lz(FW, 'FirewallPage')
const FirewallRuleDetail = lz(FW, 'FirewallRuleDetail')
const VR = () => import('../pages/vulnerabilities/VulnRoutes')
const VulnLayout = lz(VR, 'VulnLayout')
const VulnIndex = lz(VR, 'VulnIndex')
const VulnPage = lz(VR, 'VulnPage')
const IR = () => import('../pages/identity/IdentityRoutes')
const IdentityLayout = lz(IR, 'IdentityLayout')
const IdentityIndex = lz(IR, 'IdentityIndex')
const IdentityPage = lz(IR, 'IdentityPage')
const IdentityGroupDetail = lz(IR, 'IdentityGroupDetail')
const DR = () => import('../pages/dlp/DlpRoutes')
const DlpLayout = lz(DR, 'DlpLayout')
const DlpIndex = lz(DR, 'DlpIndex')
const DlpPage = lz(DR, 'DlpPage')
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
