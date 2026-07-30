import { Fragment, useMemo, useState } from 'react'
import PageHeader from '../../components/PageHeader'
import Kpi from '../../components/Kpi'
import { useVantaRisk, type VantaRegisterItem } from '../../lib/vanta'

/* Vanta residual/inherent levels, best → worst, for ordered display. */
const DIST_ORDER = ['Very low', 'Low', 'Med', 'High', 'Critical'] as const

/* Five-band risk ramp (green → amber → red) — distinct per level so the matrix,
 * legend and bars actually differentiate Very low/Low and High/Critical (the app's
 * execLevelColors only has 3 bands). Token-based (dark-mode safe); Very low uses a
 * lighter mint fill. Unknown/unscored → neutral grey. */
const LEVEL_RAMP: Record<string, { fill: string; ink: string; bg: string; bd: string }> = {
  'Very low': { fill: 'rgba(67,184,115,0.45)', ink: 'var(--hh-mint-ink)', bg: 'rgba(67,184,115,0.10)', bd: 'rgba(67,184,115,0.30)' },
  Low: { fill: 'var(--hh-mint)', ink: 'var(--hh-mint-ink)', bg: 'var(--hh-mint-100)', bd: 'rgba(67,184,115,0.30)' },
  Med: { fill: 'var(--hh-amber)', ink: 'var(--hh-amber)', bg: 'var(--hh-warning-bg)', bd: 'rgba(183,121,31,0.30)' },
  High: { fill: 'var(--hh-coral)', ink: 'var(--hh-coral-ink)', bg: 'var(--hh-coral-100)', bd: 'var(--hh-coral-200)' },
  Critical: { fill: 'var(--hh-danger-strong)', ink: 'var(--hh-danger-ink)', bg: 'var(--hh-danger-bg)', bd: 'var(--hh-danger-bd)' },
}
function elc(vLevel: string) {
  return LEVEL_RAMP[vLevel] || { fill: 'var(--hh-mid)', ink: 'var(--hh-mid)', bg: 'var(--surface-2)', bd: 'var(--hh-border)' }
}
/* Same bucketing as the server (_vantaScoreLevel) so the matrix cell color matches the register. */
function scoreLevel(s: number): string {
  return s <= 4 ? 'Very low' : s <= 9 ? 'Low' : s <= 12 ? 'Med' : s <= 16 ? 'High' : 'Critical'
}

function LevelBadge({ level }: { level: string | null }) {
  const c = elc(level || 'Low')
  return (
    <span className="hh-badge" style={{ color: c.ink, background: c.bg, whiteSpace: 'nowrap' }}>
      {level || 'unscored'}
    </span>
  )
}

const cardTitle: React.CSSProperties = { margin: '0 0 14px', fontFamily: 'var(--hh-font-accent)', fontSize: 16, fontWeight: 700, color: 'var(--hh-navy)' }
const eyebrowSm: React.CSSProperties = { fontFamily: 'var(--hh-font-heading)', fontSize: 10, fontWeight: 700, letterSpacing: 1.2, textTransform: 'uppercase', color: 'var(--hh-mid)' }

/** Count bar row: label · track+fill (magnitude) · count (direct label, in ink). */
function BarRow({ label, count, max, color }: { label: React.ReactNode; count: number; max: number; color: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      <div style={{ flex: '0 0 88px', fontFamily: 'var(--hh-font-body)', fontSize: 12, color: 'var(--hh-text)' }}>{label}</div>
      <div style={{ flex: 1, height: 10, borderRadius: 999, background: 'var(--hh-track)', overflow: 'hidden' }}>
        <div style={{ height: '100%', width: `${max ? (count / max) * 100 : 0}%`, background: color, borderRadius: 999 }} />
      </div>
      <div style={{ flex: '0 0 32px', textAlign: 'right', fontFamily: 'var(--hh-font-accent)', fontWeight: 700, fontSize: 14, color: 'var(--hh-navy)' }}>{count}</div>
    </div>
  )
}

/** Risk Dashboard — a visual read on the Vanta risk register: matrix, distributions, treatment, top risks. */
export default function ComplianceRiskDashboard() {
  const { data: vanta } = useVantaRisk()
  const register: VantaRegisterItem[] = vanta?.register || []
  const [mode, setMode] = useState<'residual' | 'inherent'>('residual')

  const m = useMemo(() => {
    const total = register.length
    const highCrit = register.filter((r) => r.residualLevel === 'High' || r.residualLevel === 'Critical').length
    const scored = register.filter((r) => r.residualScore != null)
    const avgResidual = scored.length ? +(scored.reduce((a, r) => a + (r.residualScore || 0), 0) / scored.length).toFixed(1) : null
    const accepted = register.filter((r) => r.treatment === 'Accept').length
    const awaiting = register.filter((r) => (r.reviewStatus || '') !== 'APPROVED').length

    // Level distributions
    const dist = (key: 'residualLevel' | 'inherentLevel') => {
      const d: Record<string, number> = {}
      for (const lvl of DIST_ORDER) d[lvl] = 0
      for (const r of register) {
        const l = r[key] || null
        if (l && l in d) d[l]++
      }
      return d
    }
    const residualDist = dist('residualLevel')
    const inherentDist = dist('inherentLevel')

    // Treatment + review-status counts
    const countBy = (fn: (r: VantaRegisterItem) => string) =>
      register.reduce<Record<string, number>>((acc, r) => { const k = fn(r); acc[k] = (acc[k] || 0) + 1; return acc }, {})
    const byTreatment = countBy((r) => r.treatment || 'None')
    const byReview = countBy((r) => r.reviewStatus || 'Unknown')

    // 5×5 matrix cell counts for the selected mode
    const lk = mode === 'residual' ? 'residualLikelihood' : 'likelihood'
    const ik = mode === 'residual' ? 'residualImpact' : 'impact'
    const cells: Record<string, number> = {}
    for (const r of register) {
      const l = r[lk] as number | null | undefined
      const i = r[ik] as number | null | undefined
      if (l == null || i == null || l < 1 || l > 5 || i < 1 || i > 5) continue
      const k = `${l}:${i}`
      cells[k] = (cells[k] || 0) + 1
    }
    const top = [...register].filter((r) => r.residualScore != null).sort((a, b) => (b.residualScore || 0) - (a.residualScore || 0)).slice(0, 8)
    return { total, highCrit, avgResidual, accepted, awaiting, residualDist, inherentDist, byTreatment, byReview, cells, top }
  }, [register, mode])

  if (!register.length) {
    return (
      <>
        <PageHeader eyebrow="Compliance" title="Risk Dashboard" sub="A visual read on the organization's risk register — sourced from Vanta." />
        <div className="hh-card" style={{ padding: 22, color: 'var(--hh-text-light)' }}>
          No risk register yet — run the Vanta sync (the Sync now button above, nightly, or <span className="mono">?action=vanta-sync</span>) to populate.
        </div>
      </>
    )
  }

  const distMax = Math.max(1, ...DIST_ORDER.map((l) => m.residualDist[l]))
  const treatmentEntries = Object.entries(m.byTreatment).sort((a, b) => b[1] - a[1])
  const treatmentMax = Math.max(1, ...treatmentEntries.map(([, c]) => c))
  const reviewEntries = Object.entries(m.byReview).sort((a, b) => b[1] - a[1])

  return (
    <>
      <PageHeader eyebrow="Compliance" title="Risk Dashboard" sub="A visual read on the organization's risk register — sourced from Vanta." />

      {/* KPI row */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 14, marginBottom: 18 }}>
        <Kpi label="Total risks" value={m.total} accent="var(--hh-frost)" numColor="var(--hh-navy)" />
        <Kpi label="High / Critical (residual)" value={m.highCrit} accent="var(--hh-danger-strong)" numColor="var(--hh-danger-ink)" sub="residual level" />
        <Kpi label="Avg residual" value={m.avgResidual == null ? '—' : `${m.avgResidual}`} accent="var(--hh-violet)" numColor="var(--hh-violet-ink)" sub="of 25" />
        <Kpi label="Accepted" value={m.accepted} accent="var(--hh-amber)" numColor="var(--hh-amber)" sub="treatment = Accept" />
        <Kpi label="Awaiting review" value={m.awaiting} accent="var(--hh-coral)" numColor="var(--hh-coral-ink)" sub="not yet approved" />
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, alignItems: 'flex-start' }}>
        {/* Risk matrix (centerpiece) */}
        <div className="hh-card" style={{ padding: '18px 20px', flex: '2 1 380px', minWidth: 320 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
            <h3 style={{ ...cardTitle, margin: 0 }}>Risk matrix</h3>
            <span style={{ flex: 1 }} />
            <div style={{ display: 'inline-flex', border: '1px solid var(--hh-border)', borderRadius: 999, overflow: 'hidden' }}>
              {(['residual', 'inherent'] as const).map((mk) => (
                <button
                  key={mk}
                  onClick={() => setMode(mk)}
                  style={{
                    fontFamily: 'var(--hh-font-heading)', fontSize: 11.5, fontWeight: 600, padding: '5px 12px', border: 'none', cursor: 'pointer',
                    background: mode === mk ? 'var(--hh-frost-100)' : 'var(--hh-white)',
                    color: mode === mk ? 'var(--hh-frost-ink)' : 'var(--hh-text-light)',
                  }}
                >
                  {mk === 'residual' ? 'Residual' : 'Inherent'}
                </button>
              ))}
            </div>
          </div>
          {/* grid: a left Likelihood axis label + 5×5 cells; Impact axis below */}
          <div style={{ display: 'flex', gap: 8 }}>
            <div style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)', textAlign: 'center', ...eyebrowSm, paddingRight: 2 }}>Likelihood →</div>
            <div style={{ flex: 1 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '18px repeat(5, 1fr)', gap: 4 }}>
                {[5, 4, 3, 2, 1].map((l) => (
                  <Fragment key={`row-${l}`}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'var(--hh-font-body)', fontSize: 10, color: 'var(--hh-mid)' }}>{l}</div>
                    {[1, 2, 3, 4, 5].map((i) => {
                      const count = m.cells[`${l}:${i}`] || 0
                      const c = elc(scoreLevel(l * i))
                      return (
                        <div
                          key={`${l}:${i}`}
                          title={`Likelihood ${l} × Impact ${i} · score ${l * i} · ${count} risk${count === 1 ? '' : 's'}`}
                          style={{
                            aspectRatio: '1 / 1', borderRadius: 8, background: c.bg, border: `1px solid ${count ? c.bd : 'var(--hh-border-light)'}`,
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            fontFamily: 'var(--hh-font-accent)', fontWeight: 700, fontSize: 16,
                            color: count ? c.ink : 'var(--hh-mid)', opacity: count ? 1 : 0.5,
                          }}
                        >
                          {count || '·'}
                        </div>
                      )
                    })}
                  </Fragment>
                ))}
                {/* Impact axis numbers */}
                <div />
                {[1, 2, 3, 4, 5].map((i) => (
                  <div key={`ix-${i}`} style={{ textAlign: 'center', fontFamily: 'var(--hh-font-body)', fontSize: 10, color: 'var(--hh-mid)', marginTop: 2 }}>{i}</div>
                ))}
              </div>
              <div style={{ textAlign: 'center', ...eyebrowSm, marginTop: 4 }}>Impact →</div>
            </div>
          </div>
          {/* legend */}
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 12 }}>
            {DIST_ORDER.map((l) => {
              const c = elc(l)
              return (
                <span key={l} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontFamily: 'var(--hh-font-body)', fontSize: 11, color: 'var(--hh-text-light)' }}>
                  <span style={{ width: 11, height: 11, borderRadius: 3, background: c.bg, border: `1px solid ${c.bd}` }} /> {l}
                </span>
              )
            })}
          </div>
        </div>

        {/* Right column: residual distribution + mitigation */}
        <div style={{ flex: '1 1 300px', minWidth: 280, display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div className="hh-card" style={{ padding: '18px 20px' }}>
            <h3 style={cardTitle}>Residual level distribution</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
              {DIST_ORDER.slice().reverse().map((l) => (
                <BarRow key={l} label={<span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><LevelBadge level={l} /></span>} count={m.residualDist[l]} max={distMax} color={elc(l).fill} />
              ))}
            </div>
          </div>

          <div className="hh-card" style={{ padding: '18px 20px' }}>
            <h3 style={cardTitle}>Inherent → residual</h3>
            <p style={{ margin: '0 0 12px', fontFamily: 'var(--hh-font-body)', fontSize: 11.5, color: 'var(--hh-text-light)' }}>
              How treatment shifts the register from inherent to residual risk.
            </p>
            {(['inherentDist', 'residualDist'] as const).map((key) => {
              const d = m[key]
              const label = key === 'inherentDist' ? 'Inherent' : 'Residual'
              return (
                <div key={key} style={{ marginBottom: 10 }}>
                  <div style={{ ...eyebrowSm, marginBottom: 4 }}>{label}</div>
                  <div style={{ display: 'flex', height: 16, borderRadius: 6, overflow: 'hidden', gap: 2, background: 'var(--hh-track)' }}>
                    {DIST_ORDER.map((l) => {
                      const pct = m.total ? (d[l] / m.total) * 100 : 0
                      if (!pct) return null
                      return <div key={l} title={`${label} · ${l}: ${d[l]}`} style={{ width: `${pct}%`, background: elc(l).fill }} />
                    })}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {/* Treatment + review status + top risks */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, alignItems: 'flex-start', marginTop: 18 }}>
        <div className="hh-card" style={{ padding: '18px 20px', flex: '1 1 260px', minWidth: 240 }}>
          <h3 style={cardTitle}>By treatment</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
            {treatmentEntries.map(([t, c]) => (
              <BarRow key={t} label={t} count={c} max={treatmentMax} color="var(--hh-frost)" />
            ))}
          </div>
        </div>

        <div className="hh-card" style={{ padding: '18px 20px', flex: '1 1 260px', minWidth: 240 }}>
          <h3 style={cardTitle}>By review status</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            {reviewEntries.map(([s, c]) => (
              <div key={s} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ flex: 1, fontFamily: 'var(--hh-font-body)', fontSize: 12, color: 'var(--hh-text)' }}>{s}</span>
                <span style={{ fontFamily: 'var(--hh-font-accent)', fontWeight: 700, fontSize: 14, color: s === 'APPROVED' ? 'var(--hh-mint-ink)' : 'var(--hh-navy)' }}>{c}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="hh-card" style={{ padding: '18px 20px', flex: '2 1 360px', minWidth: 320 }}>
          <h3 style={cardTitle}>Top residual risks</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {m.top.map((r) => (
              <div key={r.riskId} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span className="mono" style={{ flex: '0 0 62px', fontSize: 11, color: 'var(--hh-mid)' }}>{r.riskId}</span>
                <span style={{ flex: 1, fontFamily: 'var(--hh-font-body)', fontSize: 12.5, color: 'var(--hh-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.title}>{r.title}</span>
                <LevelBadge level={r.residualLevel} />
                <span style={{ flex: '0 0 auto', fontFamily: 'var(--hh-font-body)', fontSize: 11, color: 'var(--hh-text-light)', whiteSpace: 'nowrap' }}>{r.treatment || '—'}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  )
}
