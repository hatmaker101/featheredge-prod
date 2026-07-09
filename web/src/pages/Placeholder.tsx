import { PRODUCT_BY_ID } from '../app/nav'

/**
 * Temporary content for routes whose real page hasn't been ported yet.
 * Phase 2 replaces these per-product. Keeps the shell navigable so we can
 * demo routing/deep-links on staging before the pages land.
 */
export default function Placeholder({ product, page }: { product: string; page?: string }) {
  const p = PRODUCT_BY_ID[product]
  const sub = page ? p?.pages.find((x) => x.id === page) : null
  const title = sub?.label ?? p?.label ?? product
  return (
    <div className="hh-card">
      <div className="hh-card-header">
        <span className="hh-card-title">{title}</span>
        <span className="hh-badge hh-badge-neutral">Phase 2 — not yet ported</span>
      </div>
      <p style={{ color: 'var(--hh-text-light)', margin: 0 }}>
        This page is part of the parity port. The shell, routing, deep links, and last-page restore
        are live; the page content is ported in Phase 2.
      </p>
      <p style={{ color: 'var(--hh-text-light)', fontSize: 12, marginBottom: 0 }}>
        route: <code>#{product}{page ? `/${page}` : ''}</code>
      </p>
    </div>
  )
}
