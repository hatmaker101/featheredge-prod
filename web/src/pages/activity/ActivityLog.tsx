import { useMemo, useState } from 'react'
import PageHeader from '../../components/PageHeader'
import { downloadCsv, csvDate } from '../../lib/csv'
import { useToast } from '../../components/ToastProvider'
import {
  buildActivityFeed,
  getReviewsDue,
  getReviewCadence,
  setReviewCadence,
  fmtDateTime,
  useWorld,
  MQ_PRODUCT_TINT,
  type ActivityRow,
} from '../../lib/crossproduct'

const SEV_CLASS: Record<string, string> = {
  critical: 'hh-badge-danger',
  high: 'hh-badge-danger',
  medium: 'hh-badge-warning',
  warning: 'hh-badge-warning',
  info: 'hh-badge-neutral',
}
const SevBadge = ({ sev }: { sev: string }) => (
  <span className={`hh-badge ${SEV_CLASS[(sev || '').toLowerCase()] || 'hh-badge-neutral'}`}>{sev || 'info'}</span>
)
const ProductChip = ({ p }: { p: string }) => (
  <span
    style={{
      ...tintStyle(MQ_PRODUCT_TINT[p] || 'background:var(--surface-3);color:var(--hh-text-light);'),
      fontFamily: 'var(--hh-font-heading)',
      fontSize: 10,
      fontWeight: 600,
      padding: '3px 9px',
      borderRadius: 6,
      whiteSpace: 'nowrap',
    }}
  >
    {p}
  </span>
)
/** Parse the legacy inline `background:x;color:y;` tint string into a style object. */
function tintStyle(s: string): React.CSSProperties {
  const out: Record<string, string> = {}
  s.split(';').forEach((decl) => {
    const [k, v] = decl.split(':')
    if (k && v) out[k.trim() === 'background' ? 'background' : 'color'] = v.trim()
  })
  return out
}

const PRODUCTS = ['', 'Firewall', 'Identity', 'DLP', 'Vulnerabilities', 'Platform']

export default function ActivityLog() {
  const { world, loading, anyError } = useWorld()
  const toast = useToast()
  const [product, setProduct] = useState('')
  const [action, setAction] = useState('')
  const [search, setSearch] = useState('')
  const [limit, setLimit] = useState(250)
  const [cadence, setCadence] = useState(() => getReviewCadence())

  const allRows = useMemo(() => buildActivityFeed(world), [world])
  const due = useMemo(() => getReviewsDue(world), [world, cadence])
  const actions = useMemo(() => [...new Set(allRows.map((r) => r.action))].sort(), [allRows])

  const filtered = useMemo(() => {
    let rows = allRows
    if (product) rows = rows.filter((r) => r.product === product)
    if (action) rows = rows.filter((r) => r.action === action)
    if (search) {
      const s = search.toLowerCase()
      rows = rows.filter((r) => [r.actor, r.product, r.action, r.entity, r.detail].join(' ').toLowerCase().includes(s))
    }
    return rows
  }, [allRows, product, action, search])

  if (loading)
    return (
      <div className="hh-state">
        <div className="hh-spinner" />
        <span>Loading activity…</span>
      </div>
    )

  const total = allRows.length
  const shown = filtered.slice(0, limit)

  const exportCsv = (scope: 'view' | 'all') => {
    const rows: ActivityRow[] = scope === 'view' ? filtered : allRows
    const ok = downloadCsv(
      `feather-activity${scope === 'view' ? '-filtered' : ''}-${csvDate()}.csv`,
      ['Time', 'Actor', 'Product', 'Action', 'Severity', 'Entity', 'Detail'],
      rows.map((r) => [r.ts, r.actor, r.product, r.action, r.severity, r.entity, r.detail]),
    )
    toast(ok ? `Exported ${rows.length} event(s)` : 'Nothing to export')
  }

  const topOverdue = [...due.overdue].sort((a, b) => (b.overdueDays || 99999) - (a.overdueDays || 99999)).slice(0, 8)

  return (
    <>
      <PageHeader
        eyebrow="Cross-product"
        title="Activity Log"
        sub="Append-only audit trail of every review, finding, change request and sync across all products — SOC 2 evidence of control operation."
      />
      {anyError && (
        <div className="hh-state" style={{ marginBottom: 16 }}>
          <p>Some data failed to load (temporary) — showing what’s available. Refresh to retry.</p>
        </div>
      )}

      <div className="hh-card" style={{ marginBottom: 16 }}>
        <div className="hh-card-header">
          <span className="hh-card-title">🔁 Re-attestation</span>
          <span style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>
            Review cadence
            <input
              type="number"
              min={1}
              value={cadence}
              className="hh-input"
              style={{ width: 64, display: 'inline-block', margin: '0 4px' }}
              onChange={(e) => {
                const v = e.target.value
                setCadence(Number(v))
                setReviewCadence(v)
              }}
            />
            days
          </span>
        </div>
        <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', fontSize: 13, alignItems: 'baseline' }}>
          <div>
            <strong style={{ color: 'var(--hh-danger)', fontSize: 20 }}>{due.overdue.length}</strong> overdue / never
            reviewed
          </div>
          <div>
            <strong style={{ color: '#b45309', fontSize: 20 }}>{due.dueSoon.length}</strong> due soon
          </div>
          <div>
            <strong style={{ fontSize: 20 }}>{due.current}</strong> current
          </div>
          <div style={{ color: 'var(--hh-text-light)' }}>of {due.total} reviewable items</div>
        </div>
        {topOverdue.length > 0 && (
          <div style={{ marginTop: 12, borderTop: '1px solid var(--hh-border-light)', paddingTop: 10 }}>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>Top overdue</div>
            {topOverdue.map((i, n) => (
              <div key={n} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '3px 0' }}>
                <span>
                  <span className="hh-badge hh-badge-neutral">{i.product}</span> {i.type}: {i.name}
                </span>
                <span style={{ color: 'var(--hh-danger)' }}>
                  {i.state === 'never' ? 'never reviewed' : 'overdue ' + i.overdueDays + 'd'}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
        {PRODUCTS.map((p) => {
          const on = product === p
          return (
            <button
              key={p || 'all'}
              onClick={() => setProduct(p)}
              style={{
                fontFamily: 'var(--hh-font-heading)',
                fontSize: 12,
                fontWeight: 600,
                padding: '6px 13px',
                borderRadius: 999,
                cursor: 'pointer',
                transition: '.18s ease',
                border: `1px solid ${on ? 'var(--hh-frost)' : 'var(--hh-border)'}`,
                background: on ? 'var(--hh-frost-100)' : 'var(--surface)',
                color: on ? 'var(--hh-frost-ink)' : 'var(--hh-text-light)',
              }}
            >
              {p || 'All'}
            </button>
          )
        })}
      </div>

      <div className="hh-toolbar">
        <div className="hh-toolbar-group">
          <span className="hh-badge hh-badge-neutral">{total} events</span>
          {filtered.length !== total && <span className="hh-badge hh-badge-info">{filtered.length} match</span>}
        </div>
        <div className="hh-toolbar-group">
          <button className="hh-btn hh-btn-sm" onClick={() => exportCsv('view')}>
            Export view
          </button>
          <button className="hh-btn hh-btn-sm" onClick={() => exportCsv('all')}>
            Export all
          </button>
          <input
            className="hh-input"
            style={{ width: 200 }}
            placeholder="Search…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            className="hh-select"
            style={{ width: 160 }}
            value={action}
            onChange={(e) => setAction(e.target.value)}
          >
            <option value="">All actions</option>
            {actions.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </div>
      </div>

      {shown.length === 0 ? (
        <div className="hh-state">
          <span>No activity recorded yet.</span>
        </div>
      ) : (
        <>
          <div style={{ overflowX: 'auto' }}>
            <table className="hh-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Actor</th>
                  <th>Product</th>
                  <th>Action</th>
                  <th>Severity</th>
                  <th>Entity</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r, i) => (
                  <tr key={i}>
                    <td style={{ whiteSpace: 'nowrap', fontSize: 12 }}>{fmtDateTime(r.ts)}</td>
                    <td style={{ fontSize: 12 }}>{r.actor}</td>
                    <td>
                      <ProductChip p={r.product} />
                    </td>
                    <td style={{ fontSize: 13 }}>{r.action}</td>
                    <td>
                      <SevBadge sev={r.severity} />
                    </td>
                    <td style={{ fontSize: 12 }}>{String(r.entity)}</td>
                    <td style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>{String(r.detail || '').slice(0, 160)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {filtered.length > shown.length && (
            <div style={{ textAlign: 'center', marginTop: 16 }}>
              <button className="hh-btn" onClick={() => setLimit((l) => l + 250)}>
                Show more ({filtered.length - shown.length} more)
              </button>
            </div>
          )}
        </>
      )}
    </>
  )
}
