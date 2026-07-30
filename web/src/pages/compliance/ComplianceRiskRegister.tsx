import { Fragment, useMemo, useState } from 'react'
import PageHeader from '../../components/PageHeader'
import SearchBox from '../../components/ui/SearchBox'
import { useVantaRisk, type VantaRegisterItem } from '../../lib/vanta'

const LEVEL_COLOR: Record<string, { fg: string; bg: string }> = {
  Critical: { fg: 'var(--hh-danger-ink)', bg: 'var(--hh-danger-bg)' },
  High: { fg: 'var(--hh-coral-ink)', bg: 'var(--hh-coral-100)' },
  Med: { fg: 'var(--hh-amber)', bg: 'var(--hh-warning-bg)' },
  Low: { fg: 'var(--hh-mint-ink)', bg: 'var(--hh-mint-100)' },
  'Very low': { fg: 'var(--hh-mint-ink)', bg: 'var(--hh-mint-100)' },
}
function LevelBadge({ level }: { level: string | null }) {
  const c = LEVEL_COLOR[level || ''] || { fg: 'var(--hh-mid)', bg: 'var(--surface-3)' }
  return (
    <span className="hh-badge" style={{ color: c.fg, background: c.bg }}>
      {level || 'unscored'}
    </span>
  )
}

const selStyle: React.CSSProperties = {
  fontFamily: 'var(--hh-font-body)',
  fontSize: 12,
  padding: '5px 9px',
  border: '1px solid var(--hh-border)',
  borderRadius: 8,
  background: 'var(--hh-white)',
  color: 'var(--hh-text)',
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 9.5, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', color: 'var(--hh-mid)', marginBottom: 2 }}>{label}</div>
      <div style={{ fontFamily: 'var(--hh-font-body)', fontSize: 12.5, color: 'var(--hh-text)' }}>{children}</div>
    </div>
  )
}

/** Risk Register — the full Vanta risk register: searchable, filterable, sortable, with a per-row detail. */
export default function ComplianceRiskRegister() {
  const { data: vanta } = useVantaRisk()
  const register: VantaRegisterItem[] = vanta?.register || []
  const [query, setQuery] = useState('')
  const [level, setLevel] = useState('all')
  const [treatment, setTreatment] = useState('all')
  const [review, setReview] = useState('all')
  const [owner, setOwner] = useState('all')
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc')
  const [open, setOpen] = useState<Set<string>>(new Set())

  const levels = useMemo(() => [...new Set(register.map((r) => r.residualLevel || 'unscored'))], [register])
  const treatments = useMemo(() => [...new Set(register.map((r) => r.treatment || '—'))], [register])
  const reviews = useMemo(() => [...new Set(register.map((r) => r.reviewStatus || '—'))], [register])
  const owners = useMemo(() => [...new Set(register.map((r) => r.owner || '—'))].sort(), [register])

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    let out = register
    if (q) out = out.filter((r) => (r.riskId || '').toLowerCase().includes(q) || (r.title || '').toLowerCase().includes(q))
    if (level !== 'all') out = out.filter((r) => (r.residualLevel || 'unscored') === level)
    if (treatment !== 'all') out = out.filter((r) => (r.treatment || '—') === treatment)
    if (review !== 'all') out = out.filter((r) => (r.reviewStatus || '—') === review)
    if (owner !== 'all') out = out.filter((r) => (r.owner || '—') === owner)
    return [...out].sort((a, b) => {
      const d = (b.residualScore ?? -1) - (a.residualScore ?? -1)
      return sortDir === 'desc' ? d : -d
    })
  }, [register, query, level, treatment, review, owner, sortDir])

  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  return (
    <>
      <PageHeader eyebrow="Compliance" title="Risk Register" sub="The organization's risk register with inherent and residual scoring — sourced from Vanta. Click a row for detail." />
      {!register.length ? (
        <div className="hh-card" style={{ padding: 22, color: 'var(--hh-text-light)' }}>
          No risk register yet — run the Vanta sync (the Sync now button above, nightly, or <span className="mono">?action=vanta-sync</span>) to populate.
        </div>
      ) : (
        <div className="hh-card" style={{ padding: '16px 18px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
            <SearchBox value={query} onSubmit={setQuery} placeholder="Search risk id or title…" width={220} />
            <span style={{ fontFamily: 'var(--hh-font-body)', fontSize: 13, color: 'var(--hh-text-light)' }}>{rows.length} of {register.length}</span>
            <span style={{ flex: 1 }} />
            <label style={{ fontFamily: 'var(--hh-font-body)', fontSize: 12, color: 'var(--hh-mid)' }}>
              Level{' '}
              <select value={level} onChange={(e) => setLevel(e.target.value)} style={selStyle}>
                <option value="all">All</option>
                {levels.map((l) => <option key={l} value={l}>{l}</option>)}
              </select>
            </label>
            <label style={{ fontFamily: 'var(--hh-font-body)', fontSize: 12, color: 'var(--hh-mid)' }}>
              Treatment{' '}
              <select value={treatment} onChange={(e) => setTreatment(e.target.value)} style={selStyle}>
                <option value="all">All</option>
                {treatments.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
            <label style={{ fontFamily: 'var(--hh-font-body)', fontSize: 12, color: 'var(--hh-mid)' }}>
              Review{' '}
              <select value={review} onChange={(e) => setReview(e.target.value)} style={selStyle}>
                <option value="all">All</option>
                {reviews.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </label>
            <label style={{ fontFamily: 'var(--hh-font-body)', fontSize: 12, color: 'var(--hh-mid)' }}>
              Owner{' '}
              <select value={owner} onChange={(e) => setOwner(e.target.value)} style={selStyle}>
                <option value="all">All</option>
                {owners.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            </label>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table className="hh-table">
              <thead>
                <tr>
                  <th style={{ width: 22 }} />
                  <th>Risk</th>
                  <th>Residual</th>
                  <th
                    onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
                    style={{ cursor: 'pointer', whiteSpace: 'nowrap' }}
                    title="Sort by residual score"
                  >
                    Residual score {sortDir === 'desc' ? '↓' : '↑'}
                  </th>
                  <th>Inherent</th>
                  <th>Treatment</th>
                  <th>Owner</th>
                  <th>Review</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const isOpen = open.has(r.riskId)
                  return (
                    <Fragment key={r.riskId}>
                      <tr onClick={() => toggle(r.riskId)} style={{ cursor: 'pointer' }}>
                        <td style={{ color: 'var(--hh-mid)', textAlign: 'center' }}>{isOpen ? '▾' : '▸'}</td>
                        <td>
                          <span className="mono" style={{ color: 'var(--hh-mid)', fontSize: 11 }}>{r.riskId}</span>
                          <div style={{ fontSize: 12.5 }}>{r.title}</div>
                        </td>
                        <td><LevelBadge level={r.residualLevel} /></td>
                        <td style={{ fontFamily: 'var(--hh-font-accent)', fontWeight: 700 }}>{r.residualScore ?? '—'}</td>
                        <td style={{ color: 'var(--hh-text-light)' }}>{r.inherentScore ?? '—'} <span style={{ color: 'var(--hh-mid)', fontSize: 11 }}>{r.inherentLevel || ''}</span></td>
                        <td style={{ color: 'var(--hh-text-light)' }}>{r.treatment || '—'}</td>
                        <td style={{ color: 'var(--hh-text-light)' }}>{r.owner || '—'}</td>
                        <td style={{ color: 'var(--hh-text-light)', fontSize: 11 }}>{r.reviewStatus || '—'}</td>
                      </tr>
                      {isOpen && (
                        <tr>
                          <td />
                          <td colSpan={7} style={{ background: 'var(--surface-2)' }}>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 14, padding: '8px 2px 10px' }}>
                              <Field label="Inherent (L × I)">{r.likelihood ?? '—'} × {r.impact ?? '—'} = <strong>{r.inherentScore ?? '—'}</strong> <LevelBadge level={r.inherentLevel} /></Field>
                              <Field label="Residual (L × I)">{r.residualLikelihood ?? '—'} × {r.residualImpact ?? '—'} = <strong>{r.residualScore ?? '—'}</strong> <LevelBadge level={r.residualLevel} /></Field>
                              <Field label="Treatment">{r.treatment || '—'}</Field>
                              <Field label="Owner">{r.owner || '—'}</Field>
                              <Field label="Review status">{r.reviewStatus || '—'}</Field>
                              <Field label="Type">{r.type || '—'}</Field>
                              <Field label="Categories">{(r.categories && r.categories.length) ? r.categories.join(', ') : '—'}</Field>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  )
}
