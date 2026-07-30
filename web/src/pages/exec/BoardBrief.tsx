import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  computeExecPosture,
  computeRiskScores,
  computeMttr,
  overdueFindings,
  computeExecExposures,
  execLevelColors,
  num,
  SOC2_CONTROLS,
  useWorld,
  type Exposure,
  type ExpoCategory,
  type PostureSnapshot,
} from '../../lib/crossproduct'
import { useExecSummary, splitSummary } from './execSummary'
import { useVantaRisk } from '../../lib/vanta'

/* ─── helpers (kept local so BoardBrief stays self-contained) ─── */
function quarterLabel(d = new Date()): string {
  return `Q${Math.floor(d.getMonth() / 3) + 1} FY${String(d.getFullYear()).slice(2)}`
}
const monthDay = (t: number) => (isNaN(t) ? '—' : new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }))
function dueLabel(iso: string | null): string {
  if (!iso) return ''
  const t = Date.parse(iso)
  if (isNaN(t)) return ''
  const days = Math.round((t - Date.now()) / 86400000)
  return days < 0 ? `Overdue ${Math.abs(days)}d` : `Target ${monthDay(t)}`
}
function sparkPoints(vals: number[], w: number, h: number, pad = 3): string {
  const min = Math.min(...vals)
  const max = Math.max(...vals)
  const span = max - min || 1
  const denom = Math.max(1, vals.length - 1)
  return vals.map((v, i) => `${+((i / denom) * w).toFixed(1)},${+(h - pad - ((v - min) / span) * (h - pad * 2)).toFixed(1)}`).join(' ')
}
const CAT_LABEL: Record<ExpoCategory, string> = { identity: 'Identity', network: 'Network', data: 'Data / DLP', endpoint: 'Endpoint' }
const DOMAIN_OWNERS: Record<string, string> = {}

const eyebrow = (color: string, size = 9, ls = 2): React.CSSProperties => ({
  fontFamily: 'var(--hh-font-heading)',
  fontSize: size,
  fontWeight: 700,
  letterSpacing: ls,
  textTransform: 'uppercase',
  color,
})

const PRINT_CSS = `
@media print {
  @page { size: Letter portrait; margin: 0; }
  html, body { background: #fff !important; }
  /* Hide the app shell chrome so the brief prints as exactly two pages. */
  .hh-header, .fe-toptabs { display: none !important; }
  .bb-actions { display: none !important; }
  .bb-scroll { padding: 0 !important; background: #fff !important; }
  .bb-page { box-shadow: none !important; margin: 0 !important; }
  .bb-page:last-child { page-break-after: auto; }
}
.bb-page { page-break-after: always; break-after: page; }
`

export default function BoardBrief() {
  const { world, loading } = useWorld()
  const navigate = useNavigate()
  const summaryQ = useExecSummary()
  const summary = summaryQ.data ?? null
  const savedNarrative = summary ? splitSummary(summary.text) : null
  const vanta = useVantaRisk().data ?? null

  const p = useMemo(() => computeExecPosture(world), [world])
  const risk = useMemo(() => computeRiskScores(world), [world])
  const mttr = useMemo(() => computeMttr(world), [world])
  const overdueF = useMemo(() => overdueFindings(world), [world])
  const exposures = useMemo(() => computeExecExposures(world).slice(0, 6), [world])
  const snaps: PostureSnapshot[] = world.posture?.snapshots || []

  if (loading || summaryQ.isPending)
    return (
      <div className="hh-state">
        <div className="hh-spinner" />
        <span>Preparing board brief…</span>
      </div>
    )

  // Org risk + compliance from Vanta when available; else computed.
  const orgLabel = vanta?.orgRisk.level ?? risk.orgLevel.label
  const orgScore = vanta?.orgRisk.index ?? risk.org
  const compliancePct = vanta?.compliance.pct ?? p.compliancePct
  const hipaaFw = vanta?.frameworks?.find((f) => f.id === 'hipaa')
  const soc2Fw = vanta?.frameworks?.find((f) => f.id === 'soc2')
  const hasFw = !!(vanta?.frameworks && vanta.frameworks.length)
  const oc = execLevelColors(orgLabel)
  const covered = SOC2_CONTROLS.filter((c) => {
    try {
      return c.covers(world)
    } catch {
      return false
    }
  }).length
  const freshSources = [
    { h: world.firewall?.syncHistory, m: (x: { platform?: string }) => x.platform === 'Azure NSG' },
    { h: world.identity?.syncHistory, m: (x: { kind?: string }) => !x.kind },
    { h: world.dlp?.syncHistory, m: () => true },
    { h: world.vuln?.syncHistory, m: () => true },
  ]
  const freshCount = freshSources.filter((src) => {
    const arr = (src.h || []).filter(src.m as (s: unknown) => boolean).sort((a, b) => +new Date(b.runAt) - +new Date(a.runAt))
    const last = arr[0]
    return !!last && (Date.now() - new Date(last.runAt).getTime()) / 3600000 < 24
  }).length

  const orgSeries = snaps.map((s) => Number(s.riskScore) || 0)
  const qoq = orgSeries.length >= 2 ? orgSeries[orgSeries.length - 1] - orgSeries[0] : 0

  const domains = risk.products.map((pr) => {
    const post = p.products.find((x) => x.key === pr.key)
    const b = post?.buckets
    const total = b?.total || 0
    return {
      name: pr.name,
      owner: DOMAIN_OWNERS[pr.key] || '',
      score: pr.score,
      level: pr.level.label,
      color: execLevelColors(pr.level.label).ink,
      items: num(total),
      findings: post?.openFindings ?? 0,
      overdue: p.due.overdue.filter((i) => i.product === pr.name).length,
      compliance: total ? Math.round(((b?.compliant || 0) / total) * 100) : 0,
    }
  })

  const kpis = [
    { label: hasFw ? 'Compliance (HIPAA · SOC 2)' : 'Compliance', value: hasFw ? `${hipaaFw?.controls.pct ?? '—'}% · ${soc2Fw?.controls.pct ?? '—'}%` : `${compliancePct}%`, sub: hasFw ? 'controls complete · via Vanta' : vanta ? `${vanta.compliance.passing}/${vanta.compliance.total} Vanta tests` : `of ${num(p.totalEntities)} governed items`, color: 'var(--hh-mint-ink)' },
    { label: 'Open findings', value: num(p.openFindings), sub: `${overdueF.length} past SLA`, color: 'var(--hh-navy)' },
    { label: 'Reviews overdue', value: num(p.due.overdue.length), sub: `across ${p.products.length} domains`, color: 'var(--hh-coral-ink)' },
    { label: 'Time to remediate', value: mttr.avgDays != null ? `${mttr.avgDays}d` : '—', sub: mttr.count ? `${mttr.count} resolved` : '—', color: 'var(--hh-violet-ink)' },
  ]

  const trendDefs = [
    { key: 'riskScore' as const, label: 'Org risk score', color: 'var(--hh-frost)', fill: 'rgba(102,199,241,0.14)', unit: '', goodDown: true },
    { key: 'compliancePct' as const, label: 'Compliance', color: 'var(--hh-mint)', fill: 'rgba(67,184,115,0.14)', unit: '%', goodDown: false },
    { key: 'openFindings' as const, label: 'Open findings', color: 'var(--hh-coral)', fill: 'rgba(244,126,81,0.14)', unit: '', goodDown: true },
  ]

  const assurance = [
    { label: 'SOC 2 controls covered', value: `${covered} / ${SOC2_CONTROLS.length}`, fg: 'var(--hh-coral-ink)', bg: 'var(--hh-coral-100)' },
    { label: 'Data sources fresh (24h)', value: `${freshCount} / ${freshSources.length}`, fg: 'var(--hh-mint-ink)', bg: 'var(--hh-mint-100)' },
    { label: 'Findings past SLA', value: num(overdueF.length), fg: 'var(--hh-danger-ink)', bg: 'var(--hh-danger-bg)' },
    { label: 'High-risk drift (7d)', value: num(p.driftHigh), fg: 'var(--hh-violet-ink)', bg: 'var(--hh-violet-100)' },
  ]
  const asks = [
    { n: '1', title: 'Accept the current remediation targets', detail: 'The critical exposures below carry named owners and dated targets; endorse the plan.' },
    { n: '2', title: 'Approve time-bound privileged access', detail: 'Move standing administrator roles to just-in-time eligibility to retire the largest identity risk.' },
    { n: '3', title: 'Note the SOC 2 evidence gap', detail: `${SOC2_CONTROLS.length - covered} control(s) await evidence before the next audit window.` },
  ]

  const page: React.CSSProperties = {
    width: '8.5in',
    minHeight: '11in',
    background: 'var(--hh-white)',
    display: 'flex',
    flexDirection: 'column',
    color: 'var(--hh-text)',
    fontFamily: 'var(--hh-font-body)',
    boxShadow: 'var(--hh-panel)',
    overflow: 'hidden',
  }
  const bar = <div style={{ height: 6, background: 'var(--hh-gradient)' }} />
  const body: React.CSSProperties = { flex: 1, padding: '0.62in 0.72in 0.5in', display: 'flex', flexDirection: 'column', gap: 20, minHeight: 0 }
  const foot = (n: number) => (
    <div style={{ marginTop: 'auto', display: 'flex', justifyContent: 'space-between', gap: 16, paddingTop: 12, borderTop: '1px solid var(--hh-border-light)', fontSize: 8.5, color: 'var(--hh-mid)' }}>
      <span>Confidential: do not share or distribute without express authorization from Hummingbird Healthcare</span>
      <span>Page {n} of 2</span>
    </div>
  )
  const th: React.CSSProperties = { ...eyebrow('var(--hh-mid)', 8.5, 1.2), fontWeight: 700, paddingBottom: 7, borderBottom: '1.5px solid var(--hh-border)' }

  return (
    <div className="bb-scroll" style={{ background: 'var(--hh-bg)', padding: '20px 16px 48px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 20 }}>
      <style>{PRINT_CSS}</style>

      {/* action bar (hidden in print) */}
      <div className="bb-actions" style={{ width: '8.5in', maxWidth: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <button onClick={() => navigate('/exec')} style={{ padding: '7px 14px', borderRadius: 8, fontFamily: 'var(--hh-font-heading)', fontSize: 12, fontWeight: 500, color: 'var(--hh-text)', border: '1px solid var(--hh-border)', background: 'var(--hh-white)', cursor: 'pointer' }}>
          ← Back to dashboard
        </button>
        <button onClick={() => window.print()} style={{ padding: '7px 16px', borderRadius: 8, fontFamily: 'var(--hh-font-heading)', fontSize: 12, fontWeight: 600, color: '#fff', border: 'none', background: 'var(--hh-gradient)', boxShadow: '0 4px 14px rgba(102,199,241,0.35)', cursor: 'pointer' }}>
          Print / Export PDF
        </button>
      </div>

      {/* ── Page 1 — the numbers ── */}
      <section className="bb-page" style={page}>
        {bar}
        <div style={body}>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 24 }}>
            <div>
              <div style={eyebrow('var(--hh-frost-ink)')}>Security posture · {quarterLabel()} · Audit committee</div>
              <h1 style={{ margin: '6px 0 0', fontFamily: 'var(--hh-font-accent)', fontSize: 27, fontWeight: 700, color: 'var(--hh-navy)', lineHeight: 1.15 }}>Security Board Brief</h1>
              <p style={{ margin: '5px 0 0', fontSize: 10.5, color: 'var(--hh-text-light)' }}>FeatherEdge · prepared {monthDay(Date.now())} · Security Operations</p>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div style={eyebrow('var(--hh-mid)', 8.5, 1.5)}>Organizational risk</div>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, justifyContent: 'flex-end' }}>
                <span style={{ fontFamily: 'var(--hh-font-accent)', fontSize: 38, fontWeight: 700, color: oc.ink, lineHeight: 1.05 }}>{orgScore}</span>
                {qoq !== 0 && <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 11, fontWeight: 600, color: qoq < 0 ? 'var(--hh-mint-ink)' : 'var(--hh-danger-ink)' }}>{qoq < 0 ? '↓' : '↑'}{Math.abs(qoq)} QoQ</span>}
              </div>
              <div style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 9.5, fontWeight: 600, color: oc.ink }}>{orgLabel} · of 100</div>
            </div>
          </div>

          <div style={{ background: 'var(--hh-frost-50)', borderLeft: '4px solid var(--hh-frost)', padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 8 }}>
            {savedNarrative ? (
              <>
                <h2 style={{ margin: 0, fontFamily: 'var(--hh-font-accent)', fontSize: 17, fontWeight: 700, color: 'var(--hh-navy)', lineHeight: 1.3 }}>{savedNarrative.headline}</h2>
                {savedNarrative.body && <p style={{ margin: 0, fontSize: 11.5, lineHeight: 1.6 }}>{savedNarrative.body}</p>}
              </>
            ) : (
              <>
                <h2 style={{ margin: 0, fontFamily: 'var(--hh-font-accent)', fontSize: 17, fontWeight: 700, color: 'var(--hh-navy)', lineHeight: 1.3 }}>
                  {orgLabel} organizational risk at {orgScore} of 100{qoq !== 0 ? `, ${qoq < 0 ? 'down' : 'up'} ${Math.abs(qoq)} over the window.` : '.'}
                </h2>
                <p style={{ margin: 0, fontSize: 11.5, lineHeight: 1.6 }}>
                  Compliance holds at {compliancePct}% across {num(p.totalEntities)} governed items, with {num(p.openFindings)} open findings ({overdueF.length} past SLA) and {num(p.due.overdue.length)} reviews overdue. Mean time to remediate is {mttr.avgDays != null ? `${mttr.avgDays} days` : 'not yet measured'}.
                </p>
                <p style={{ margin: 0, fontSize: 11.5, lineHeight: 1.6 }}>
                  {exposures.length} exposure{exposures.length === 1 ? '' : 's'} require board awareness — each is listed on the next page with a named owner and a target date.
                </p>
              </>
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 1, background: 'var(--hh-border)', border: '1px solid var(--hh-border)' }}>
            {kpis.map((k, i) => (
              <div key={i} style={{ background: 'var(--hh-white)', padding: '12px 14px' }}>
                <div style={eyebrow('var(--hh-mid)', 8, 1.2)}>{k.label}</div>
                <div style={{ fontFamily: 'var(--hh-font-accent)', fontSize: 24, fontWeight: 700, lineHeight: 1.15, color: k.color }}>{k.value}</div>
                <div style={{ fontSize: 9.5, color: 'var(--hh-text-light)' }}>{k.sub}</div>
              </div>
            ))}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
            <div style={eyebrow('var(--hh-mid)')}>Posture by domain</div>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th style={{ ...th, textAlign: 'left' }}>Domain · owner</th>
                  <th style={{ ...th, textAlign: 'center' }}>Risk</th>
                  <th style={{ ...th, textAlign: 'right' }}>Items</th>
                  <th style={{ ...th, textAlign: 'right' }}>Findings</th>
                  <th style={{ ...th, textAlign: 'right', color: 'var(--hh-danger-ink)' }}>Overdue</th>
                  <th style={{ ...th, textAlign: 'right', color: 'var(--hh-mint-ink)' }}>Compliant</th>
                </tr>
              </thead>
              <tbody>
                {domains.map((d) => (
                  <tr key={d.name}>
                    <td style={{ padding: '9px 8px 9px 0', borderBottom: '1px solid var(--hh-border-light)' }}>
                      <div style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 11.5, fontWeight: 600, color: 'var(--hh-navy)' }}>{d.name}</div>
                      <div style={{ fontSize: 9.5, color: 'var(--hh-mid)' }}>{d.owner || '—'}</div>
                    </td>
                    <td style={{ padding: '9px 8px', borderBottom: '1px solid var(--hh-border-light)', textAlign: 'center', fontFamily: 'var(--hh-font-heading)', fontSize: 11.5, fontWeight: 600, color: d.color }}>{d.score} · {d.level}</td>
                    <td style={{ padding: '9px 8px', borderBottom: '1px solid var(--hh-border-light)', textAlign: 'right', fontSize: 11 }}>{d.items}</td>
                    <td style={{ padding: '9px 8px', borderBottom: '1px solid var(--hh-border-light)', textAlign: 'right', fontSize: 11, fontWeight: 600 }}>{d.findings}</td>
                    <td style={{ padding: '9px 8px', borderBottom: '1px solid var(--hh-border-light)', textAlign: 'right', fontSize: 11, fontWeight: 600, color: d.overdue > 4 ? 'var(--hh-danger-ink)' : 'var(--hh-text-light)' }}>{d.overdue}</td>
                    <td style={{ padding: '9px 0 9px 8px', borderBottom: '1px solid var(--hh-border-light)', textAlign: 'right', fontSize: 11, fontWeight: 600, color: 'var(--hh-mint-ink)' }}>{d.compliance}%</td>
                  </tr>
                ))}
                <tr>
                  <td style={{ padding: '9px 8px 0 0', ...eyebrow('var(--hh-mid)', 9.5, 1), fontWeight: 700 }}>Enterprise</td>
                  <td style={{ padding: '9px 8px 0', textAlign: 'center', fontFamily: 'var(--hh-font-heading)', fontSize: 11.5, fontWeight: 700, color: oc.ink }}>{orgScore} · {orgLabel}</td>
                  <td style={{ padding: '9px 8px 0', textAlign: 'right', fontSize: 11, fontWeight: 700 }}>{num(p.totalEntities)}</td>
                  <td style={{ padding: '9px 8px 0', textAlign: 'right', fontSize: 11, fontWeight: 700 }}>{num(p.openFindings)}</td>
                  <td style={{ padding: '9px 8px 0', textAlign: 'right', fontSize: 11, fontWeight: 700, color: 'var(--hh-danger-ink)' }}>{num(p.due.overdue.length)}</td>
                  <td style={{ padding: '9px 0 0 8px', textAlign: 'right', fontSize: 11, fontWeight: 700, color: 'var(--hh-mint-ink)' }}>{compliancePct}%</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={eyebrow('var(--hh-mid)')}>Posture over time</div>
            {snaps.length < 2 ? (
              <div style={{ fontSize: 10.5, color: 'var(--hh-text-light)' }}>No history yet — a snapshot is recorded once per day.</div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 22 }}>
                {trendDefs.map((t) => {
                  const vals = snaps.map((s) => Number(s[t.key]) || 0)
                  const line = sparkPoints(vals, 180, 46)
                  const lo = Math.min(...vals)
                  const hi = Math.max(...vals)
                  const d = vals[vals.length - 1] - vals[0]
                  const good = t.goodDown ? d < 0 : d > 0
                  return (
                    <div key={t.key} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
                        <span style={eyebrow('var(--hh-mid)', 8.5, 1.1)}>{t.label}</span>
                        <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 10, fontWeight: 600, color: d === 0 ? 'var(--hh-mid)' : good ? 'var(--hh-mint-ink)' : 'var(--hh-danger-ink)' }}>{(d > 0 ? '↑' : d < 0 ? '↓' : '·') + Math.abs(d)}</span>
                      </div>
                      <svg viewBox="0 0 180 46" style={{ width: '100%', height: 'auto', display: 'block' }}>
                        <polyline points={`0,46 ${line} 180,46`} fill={t.fill} stroke="none" />
                        <polyline points={line} fill="none" stroke={t.color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                      <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                        <span style={{ fontFamily: 'var(--hh-font-accent)', fontSize: 17, fontWeight: 700, color: 'var(--hh-navy)' }}>{vals[vals.length - 1]}{t.unit}</span>
                        <span style={{ fontSize: 9, color: 'var(--hh-mid)' }}>{lo}–{hi}</span>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {foot(1)}
        </div>
      </section>

      {/* ── Page 2 — the asks ── */}
      <section className="bb-page" style={page}>
        {bar}
        <div style={body}>
          <div>
            <div style={eyebrow('var(--hh-coral)')}>What requires board awareness</div>
            <h2 style={{ margin: '5px 0 0', fontFamily: 'var(--hh-font-accent)', fontSize: 20, fontWeight: 700, color: 'var(--hh-navy)', lineHeight: 1.2 }}>
              {exposures.length} open exposure{exposures.length === 1 ? '' : 's'}, every one owned.
            </h2>
            <p style={{ margin: '6px 0 0', fontSize: 11, color: 'var(--hh-text-light)', lineHeight: 1.55 }}>Ranked by severity, each with an accountable owner and a target date.</p>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
            {exposures.length === 0 ? (
              <div style={{ fontSize: 11, color: 'var(--hh-mint-ink)' }}>No open critical or high exposures. </div>
            ) : (
              exposures.map((e: Exposure, i) => {
                const crit = /critical/i.test(e.severity)
                return (
                  <div key={i} style={{ display: 'grid', gridTemplateColumns: '78px 1fr 116px', gap: 14, alignItems: 'start', padding: '11px 13px', border: '1px solid var(--hh-border-light)', borderLeft: `3px solid ${crit ? 'var(--hh-danger-strong)' : 'var(--hh-coral)'}`, breakInside: 'avoid' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 8.5, fontWeight: 700, letterSpacing: 0.4, padding: '2px 7px', borderRadius: 999, textAlign: 'center', color: crit ? 'var(--hh-danger-ink)' : 'var(--hh-coral-ink)', background: crit ? 'var(--hh-danger-bg)' : 'var(--hh-coral-100)' }}>{e.severity}</span>
                      <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 8.5, fontWeight: 600, color: 'var(--hh-mid)', textAlign: 'center' }}>{CAT_LABEL[e.category]}</span>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
                      <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 11.5, fontWeight: 600, color: 'var(--hh-navy)', lineHeight: 1.35 }}>{e.title}</span>
                      <span style={{ fontSize: 10, color: 'var(--hh-text-light)', lineHeight: 1.5 }}>{e.detail}</span>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 10, fontWeight: 600, color: 'var(--hh-text)' }}>{e.owner}</div>
                      <div style={{ fontSize: 10, color: 'var(--hh-coral-ink)' }}>{dueLabel(e.targetDate)}</div>
                    </div>
                  </div>
                )
              })
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 22 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
              <div style={eyebrow('var(--hh-mid)')}>Assurance</div>
              {assurance.map((a, i) => (
                <div key={i} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingBottom: 7, borderBottom: '1px solid var(--hh-border-light)' }}>
                  <span style={{ fontSize: 11 }}>{a.label}</span>
                  <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 10, fontWeight: 600, padding: '2px 9px', borderRadius: 999, whiteSpace: 'nowrap', color: a.fg, background: a.bg }}>{a.value}</span>
                </div>
              ))}
              <p style={{ margin: '2px 0 0', fontSize: 9.5, color: 'var(--hh-mid)', lineHeight: 1.5 }}>SOC 2 gaps are typically documentation, not control failures — controls awaiting evidence export.</p>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
              <div style={eyebrow('var(--hh-mid)')}>What we are asking of the board</div>
              {asks.map((k) => (
                <div key={k.n} style={{ display: 'flex', gap: 9, alignItems: 'baseline' }}>
                  <span style={{ fontFamily: 'var(--hh-font-accent)', fontSize: 14, fontWeight: 700, color: 'var(--hh-frost)', lineHeight: 1.2 }}>{k.n}</span>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 11, fontWeight: 600, color: 'var(--hh-navy)' }}>{k.title}</span>
                    <span style={{ fontSize: 10, color: 'var(--hh-text-light)', lineHeight: 1.5 }}>{k.detail}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div style={{ background: 'var(--hh-bg)', border: '1px solid var(--hh-border)', padding: '13px 16px' }}>
            <div style={{ ...eyebrow('var(--hh-mid)'), marginBottom: 5 }}>Next quarter</div>
            <p style={{ margin: 0, fontSize: 11, lineHeight: 1.6 }}>
              Privileged access moves toward time-bound eligibility, retiring standing-administrator exposure at its source. Firewall change review becomes a gate on the deployment pipeline rather than a monthly audit. Every exposure that survives its target date is a decision made, not one missed.
            </p>
          </div>

          {foot(2)}
        </div>
      </section>
    </div>
  )
}
