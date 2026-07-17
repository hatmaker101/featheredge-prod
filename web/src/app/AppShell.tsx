import { Suspense, useEffect } from 'react'
import { Link, Outlet, useLocation } from 'react-router-dom'
import { PRODUCTS, PRODUCT_BY_ID, restoredPage } from './nav'
import { useCurrentUser } from '../lib/auth'
import { useDarkMode } from '../lib/theme'
import FEVault from './FEVault'
import ErrorBoundary from '../components/ErrorBoundary'
import NotificationBell from '../components/ui/NotificationBell'

/** Fallback shown while a lazily-loaded route chunk downloads. */
function PageLoading() {
  return (
    <div className="hh-state">
      <div className="hh-spinner" />
      <span>Loading…</span>
    </div>
  )
}

/** Where a top tab points: single-page products go to `/id`, multi-page to their restored sub-page. */
function tabTarget(productId: string): string {
  const p = PRODUCT_BY_ID[productId]
  const page = p ? restoredPage(p) : null
  return page ? `/${productId}/${page}` : `/${productId}`
}

export default function AppShell() {
  const { pathname } = useLocation()
  const [, product, page] = pathname.split('/')
  const activeProduct = PRODUCT_BY_ID[product]
  const [dark, toggleDark] = useDarkMode()
  const { data: user } = useCurrentUser()

  // Persist last-page restore state (fe_product + the product's restore key),
  // matching the legacy showProduct/showPage behavior.
  useEffect(() => {
    if (!activeProduct) return
    localStorage.setItem('fe_product', activeProduct.id)
    // Only persist real sidebar pages (skip drill-ins like rule-detail).
    if (activeProduct.restoreKey && page && activeProduct.pages.some((p) => p.id === page)) {
      localStorage.setItem(activeProduct.restoreKey, page)
    }
  }, [activeProduct, page])

  const hasSidebar = !!activeProduct && activeProduct.pages.length > 0

  return (
    <>
      <FEVault />
      <header className="hh-header">
        <div className="hh-header-left">
          <img className="hh-header-logo" src="/featheredge-logo.png" alt="Hummingbird" />
          <span className="hh-header-title">FeatherEdge</span>
        </div>
        <div className="hh-header-right">
          <NotificationBell />
          <button
            className="hh-header-darktoggle"
            onClick={toggleDark}
            title={dark ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-label="Toggle dark mode"
          >
            {dark ? '☀️' : '🌙'}
          </button>
          <span>{user?.name ?? ''}</span>
        </div>
      </header>

      <nav className="fe-toptabs">
        {PRODUCTS.map((p) => (
          <Link
            key={p.id}
            to={tabTarget(p.id)}
            className={`fe-toptab${p.id === product ? ' active' : ''}`}
          >
            {p.icon} {p.label}
          </Link>
        ))}
      </nav>

      {hasSidebar ? (
        <div className="hh-layout-sidebar">
          <nav className="hh-sidebar">
            <div className="hh-sidebar-section">
              <div className="hh-sidebar-label">{activeProduct.label}</div>
              {activeProduct.pages.map((sp) => (
                <Link
                  key={sp.id}
                  to={`/${activeProduct.id}/${sp.id}`}
                  className={`hh-sidebar-link${sp.id === page ? ' active' : ''}`}
                >
                  {sp.label}
                </Link>
              ))}
            </div>
          </nav>
          <main className="hh-sidebar-content">
            <ErrorBoundary key={pathname}>
              <Suspense fallback={<PageLoading />}>
                <Outlet />
              </Suspense>
            </ErrorBoundary>
          </main>
        </div>
      ) : (
        <main className="hh-layout-single hh-sidebar-content">
          <ErrorBoundary key={pathname}>
            <Suspense fallback={<PageLoading />}>
              <Outlet />
            </Suspense>
          </ErrorBoundary>
        </main>
      )}
    </>
  )
}
