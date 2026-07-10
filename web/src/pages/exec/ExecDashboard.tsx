import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useToast } from '../../components/ToastProvider'
import { aiAssist } from '../../lib/ai'
import { downloadCsv, csvDate } from '../../lib/csv'
import {
  computeExecPosture,
  computeRiskScores,
  computeToxicCombos,
  computeExecExposures,
  computeMttr,
  overdueFindings,
  buildActivityFeed,
  execLevelColors,
  vulnSla,
  vulnIsOpen,
  fmtDateTime,
  fmtDate,
  num,
  SOC2_CONTROLS,
  useWorld,
  type Exposure,
  type ExpoCategory,
  type PostureSnapshot,
} from '../../lib/crossproduct'
import VulnTrends from '../vulnerabilities/VulnTrends'
import type { VulnHistoryPoint } from '../../lib/vulnerabilities'

/* ─── shared bits ─── */
const eyebrow: React.CSSProperties = { fontFamily: 'var(--hh-font-heading)', fontWeight: 600, textTransform: 'uppercase' }
const riskColor: Record<string, string> = { Critical: 'var(--hh-danger,#dc2626)', High: '#ea580c', Medium: '#b45309', Low: 'var(--hh-text-light,#888)' }

const EXPO_CATS: Array<{ key: 'all' | ExpoCategory; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'app', label: 'App access' },
  { key: 'identity', label: 'Identity' },
  { key: 'data', label: 'Data / DLP' },
  { key: 'network', label: 'Network' },
]
const EXPO_TAG: Record<ExpoCategory, { label: string; style: React.CSSProperties }> = {
  app: { label: 'App access', style: { background: 'var(--hh-violet-100)', color: 'var(--hh-violet-ink)' } },
  identity: { label: 'Identity', style: { background: 'var(--hh-frost-100)', color: 'var(--hh-frost-ink)' } },
  data: { label: 'Data / DLP', style: { background: 'var(--hh-mint-100)', color: 'var(--hh-mint-ink)' } },
  network: { label: 'Network', style: { background: 'var(--hh-warning-bg)', color: 'var(--hh-coral-ink)' } },
}
const expoSevStyle = (sev: string): React.CSSProperties =>
  /critical/i.test(sev)
    ? { color: 'var(--hh-danger-ink)', background: 'var(--hh-danger-bg)', border: '1px solid var(--hh-danger-bd)' }
    : { color: 'var(--hh-coral-ink)', background: 'var(--hh-coral-100)', border: '1px solid var(--hh-coral-200)' }

const cardStyle: React.CSSProperties = {
  background: 'var(--hh-white)',
  border: '1px solid var(--hh-border)',
  borderRadius: 16,
  boxShadow: 'var(--hh-panel)',
  padding: '22px 24px',
}

function TrendBars({ snaps, field }: { snaps: PostureSnapshot[]; field: keyof PostureSnapshot }) {
  if (!snaps.length) return <span style={{ color: 'var(--hh-text-light)', fontSize: 12 }}>No history yet — a snapshot is recorded once per day.</span>
  const recent = snaps.slice(-30)
  const vals = recent.map((sn) => Number(sn[field]) || 0)
  const max = Math.max(1, ...vals)
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 48 }}>
      {recent.map((sn, i) => {
        const v = Number(sn[field]) || 0
        const h = Math.round((v / max) * 44) + 2
        return <div key={i} title={`${sn.date}: ${v}`} style={{ flex: 1, minWidth: 3, height: h, background: 'var(--hh-primary,#2563eb)', opacity: 0.75, borderRadius: 2 }} />
      })}
    </div>
  )
}

export default function ExecDashboard() {
  const { world, loading, anyError } = useWorld()
  const navigate = useNavigate()
  const toast = useToast()
  const [expoFilter, setExpoFilter] = useState<'all' | ExpoCategory>('all')
  const [expoExpanded, setExpoExpanded] = useState(false)
  const [aiText, setAiText] = useState<{ at: string; text: string } | null>(null)
  const [aiBusy, setAiBusy] = useState(false)

  const p = useMemo(() => computeExecPosture(world), [world])
  const risk = useMemo(() => computeRiskScores(world), [world])
  const mttr = useMemo(() => computeMttr(world), [world])
  const overdueF = useMemo(() => overdueFindings(world), [world])
  const exposures = useMemo(() => computeExecExposures(world), [world])
  const snaps = world.posture?.snapshots || []

  if (loading)
    return (
      <div className="hh-state">
        <div className="hh-spinner" />
        <span>Loading executive dashboard…</span>
      </div>
    )

  const covered = SOC2_CONTROLS.filter((ctrl) => {
    try {
      return ctrl.covers(world)
    } catch {
      return false
    }
  }).length

  const oc = execLevelColors(risk.orgLevel.label)
  const frac = (Math.max(0, Math.min(100, risk.org)) / 100).toFixed(3)

  const exportCsv = () => {
    const rows: (string | number)[][] = []
    rows.push(['Summary', 'Compliance %', p.compliancePct])
    rows.push(['Summary', 'Total items', p.totalEntities])
    rows.push(['Summary', 'Open findings', p.openFindings])
    rows.push(['Summary', 'Reviews overdue', p.due.overdue.length])
    rows.push(['Summary', 'High-risk drift (7d)', p.driftHigh])
    for (const r of ['Critical', 'High', 'Medium', 'Low']) rows.push(['Open findings by risk', r, p.findingsByRisk[r]])
    for (const pr of p.products) {
      rows.push([pr.name, 'Items', pr.buckets.total])
      rows.push([pr.name, 'Compliant', pr.buckets.compliant])
      rows.push([pr.name, 'Needs review', pr.buckets.needsReview])
      rows.push([pr.name, 'Non-compliant', pr.buckets.nonCompliant])
      rows.push([pr.name, 'Open findings', pr.openFindings])
    }
    downloadCsv(`feather-exec-summary-${csvDate()}.csv`, ['Section', 'Metric', 'Value'], rows)
    toast('Executive summary exported')
  }

  const generateSummary = async () => {
    if (aiBusy) return
    setAiBusy(true)
    try {
      let combos: ReturnType<typeof computeToxicCombos> = []
      try {
        combos = computeToxicCombos(world)
      } catch {
        /* ignore */
      }
      const openV = (world.vuln?.vulns || []).filter(vulnIsOpen)
      const ctx = {
        orgRisk: risk.org,
        riskLevel: risk.orgLevel.label,
        products: risk.products.map((pr) => ({ name: pr.name, score: pr.score, level: pr.level.label })),
        compliancePct: p.compliancePct,
        totalItems: p.totalEntities,
        openFindings: p.openFindings,
        findingsByRisk: p.findingsByRisk,
        reviewsOverdue: p.due.overdue.length,
        reviewsDueSoon: p.due.dueSoon.length,
        highRiskDrift7d: p.driftHigh,
        topExposures: combos.slice(0, 6).map((c) => ({ severity: c.severity, title: c.title, detail: c.detail })),
        vulnerabilities: { open: openV.length, slaBreaches: openV.filter((v) => vulnSla(v, world.vuln?.config).state === 'breach').length },
      }
      const text = await aiAssist('exec-summary', ctx)
      setAiText({ at: new Date().toISOString(), text })
    } catch (e) {
      toast('AI summary failed — ' + (e as Error).message)
    } finally {
      setAiBusy(false)
    }
  }

  /* ── Critical exposures ── */
  const counts: Record<string, number> = { all: exposures.length }
  EXPO_CATS.forEach((c) => {
    if (c.key !== 'all') counts[c.key] = exposures.filter((e) => e.category === c.key).length
  })
  const filteredExpo = expoFilter === 'all' ? exposures : exposures.filter((e) => e.category === expoFilter)
  const visibleExpo = expoExpanded ? filteredExpo : filteredExpo.slice(0, 6)
  const moreCount = filteredExpo.length - visibleExpo.length

  const activityRows = buildActivityFeed(world)
    .filter((r) => {
      const sv = (r.severity || '').toLowerCase()
      return sv === 'critical' || sv === 'high'
    })
    .slice(0, 8)

  const freshSources = [
    { name: 'Firewall — Azure NSG', h: world.firewall?.syncHistory, m: (x: { platform?: string }) => x.platform === 'Azure NSG' },
    { name: 'Identity — Groups', h: world.identity?.syncHistory, m: (x: { kind?: string }) => !x.kind },
    { name: 'DLP — Policies', h: world.dlp?.syncHistory, m: () => true },
    { name: 'Vulnerabilities — Tanium', h: world.vuln?.syncHistory, m: () => true },
  ]

  const patches = world.patch?.patches || []
  const bySev = (sv: string) => patches.filter((x) => x.severity === sv).length

  return (
    <>
      {anyError && (
        <div className="hh-state" style={{ marginBottom: 16 }}>
          <p>Some data failed to load (temporary) — showing what’s available.</p>
        </div>
      )}

      {/* Cockpit */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '340px 1fr',
          background: 'var(--hh-bg)',
          border: '1px solid var(--hh-border)',
          borderRadius: 16,
          overflow: 'hidden',
          boxShadow: 'var(--hh-shadow)',
        }}
      >
        {/* Risk rail */}
        <div style={{ background: 'var(--hh-white)', borderRight: '1px solid var(--hh-border)', padding: '26px 24px', display: 'flex', flexDirection: 'column', gap: 22 }}>
          <div>
            <div style={{ ...eyebrow, fontSize: 10, letterSpacing: 2, color: 'var(--hh-frost)', marginBottom: 14 }}>Organizational risk</div>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
              <div
                style={{
                  position: 'relative',
                  width: 140,
                  height: 140,
                  borderRadius: '50%',
                  background: `conic-gradient(${oc.fill} 0turn ${frac}turn, var(--hh-track) ${frac}turn 1turn)`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <div style={{ width: 110, height: 110, borderRadius: '50%', background: 'var(--hh-white)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', boxShadow: 'inset 0 0 0 1px var(--hh-border-light)' }}>
                  <span style={{ fontFamily: 'var(--hh-font-accent)', fontSize: 42, fontWeight: 700, color: oc.fill, lineHeight: 1 }}>{risk.org}</span>
                  <span style={{ ...eyebrow, fontSize: 9, letterSpacing: 1.5, color: 'var(--hh-mid)', marginTop: 2 }}>of 100</span>
                </div>
              </div>
              <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 12, fontWeight: 600, color: oc.ink, background: oc.bg, padding: '5px 14px', borderRadius: 999, border: `1px solid ${oc.bd}` }}>
                {risk.orgLevel.label} risk
              </span>
            </div>
          </div>
          <div style={{ height: 1, background: 'var(--hh-border-light)' }} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
            <div style={{ ...eyebrow, fontSize: 10, letterSpacing: 1.5, color: 'var(--hh-mid)' }}>By domain</div>
            {risk.products.map((pr) => {
              const cc = execLevelColors(pr.level.label)
              return (
                <div key={pr.key} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 12, fontWeight: 600, color: 'var(--hh-text)' }}>{pr.name}</span>
                    <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 11, fontWeight: 600, color: cc.ink }}>
                      {pr.score} · {pr.level.label}
                    </span>
                  </div>
                  <div style={{ height: 7, borderRadius: 999, background: 'var(--hh-track)' }}>
                    <div style={{ height: '100%', width: `${Math.max(0, Math.min(100, pr.score))}%`, background: cc.fill, borderRadius: 999 }} />
                  </div>
                </div>
              )
            })}
          </div>
          <div style={{ height: 1, background: 'var(--hh-border-light)' }} />
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {[
              ['Compliance', p.compliancePct + '%', 'var(--hh-danger-ink)', false],
              ['Open findings', num(p.openFindings), 'var(--hh-mint-ink)', false],
              ['Reviews overdue', num(p.due.overdue.length), 'var(--hh-coral-ink)', false],
              ['High-risk drift (7d)', num(p.driftHigh), 'var(--hh-violet-ink)', true],
            ].map(([label, val, color, last], i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '9px 0', borderBottom: last ? undefined : '1px solid var(--hh-border-light)' }}>
                <span style={{ fontFamily: 'var(--hh-font-body)', fontSize: 12, color: 'var(--hh-text-light)' }}>{label as string}</span>
                <span style={{ fontFamily: 'var(--hh-font-accent)', fontSize: 18, fontWeight: 700, color: color as string }}>{val as string}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Main column */}
        <div style={{ padding: '24px 30px 34px', display: 'flex', flexDirection: 'column', gap: 20, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 20, flexWrap: 'wrap' }}>
            <div>
              <div style={{ ...eyebrow, fontSize: 10, letterSpacing: 2, color: 'var(--hh-frost)', marginBottom: 5 }}>Security posture</div>
              <h1 style={{ margin: 0, fontFamily: 'var(--hh-font-accent)', fontSize: 28, fontWeight: 700, color: 'var(--hh-navy)', lineHeight: 1.1 }}>Executive Dashboard</h1>
              <p style={{ margin: '6px 0 0', fontFamily: 'var(--hh-font-body)', fontSize: 12, color: 'var(--hh-text-light)' }}>
                Cross-product security posture for leadership and auditors · generated {fmtDateTime(new Date().toISOString())}
              </p>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className="hh-btn" onClick={exportCsv}>
                Export
              </button>
              <button className="hh-btn" onClick={() => window.print()}>
                Print / PDF
              </button>
              {/* TODO(parity): "Board update" builder (.pptx export via PptxGenJS) is a
                  separate view/product and is out of scope for this 4-view port. */}
            </div>
          </div>

          {/* Critical exposures */}
          <div style={cardStyle}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h3 style={{ margin: 0, fontFamily: 'var(--hh-font-accent)', fontSize: 18, fontWeight: 700, color: 'var(--hh-navy)' }}>Critical exposures</h3>
              <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 12, fontWeight: 600, color: 'var(--hh-danger-ink)', background: 'var(--hh-danger-bg)', border: '1px solid var(--hh-danger-bd)', padding: '2px 10px', borderRadius: 999 }}>
                {exposures.length} open
              </span>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 15 }}>
              {EXPO_CATS.map((c) => {
                const on = c.key === expoFilter
                return (
                  <div
                    key={c.key}
                    onClick={() => {
                      setExpoFilter(c.key)
                      setExpoExpanded(false)
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 7,
                      padding: '7px 13px',
                      borderRadius: 999,
                      fontFamily: 'var(--hh-font-heading)',
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                      border: `1px solid ${on ? 'var(--hh-frost)' : 'var(--hh-border)'}`,
                      background: on ? 'var(--hh-frost-100)' : 'var(--hh-white)',
                      color: on ? 'var(--hh-frost-ink)' : 'var(--hh-text-light)',
                    }}
                  >
                    <span>{c.label}</span>
                    <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 10, fontWeight: 600, padding: '1px 6px', borderRadius: 999, background: on ? 'var(--hh-frost)' : 'var(--hh-track)', color: on ? '#fff' : 'var(--hh-mid)' }}>
                      {counts[c.key] || 0}
                    </span>
                  </div>
                )
              })}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 9, marginTop: 15 }}>
              {filteredExpo.length === 0 ? (
                <div style={{ gridColumn: '1/-1', padding: 22, textAlign: 'center', fontFamily: 'var(--hh-font-body)', fontSize: 13, color: 'var(--hh-mint-ink)' }}>No exposures in this category 🎉</div>
              ) : (
                visibleExpo.map((e: Exposure, i) => {
                  const tag = EXPO_TAG[e.category]
                  return (
                    <div
                      key={i}
                      onClick={() => navigate('/' + e.route)}
                      style={{ display: 'flex', flexDirection: 'column', gap: 7, padding: '13px 14px', borderRadius: 10, border: '1px solid var(--hh-border-light)', background: 'var(--hh-white)', cursor: 'pointer' }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <span style={{ ...expoSevStyle(e.severity), fontFamily: 'var(--hh-font-heading)', fontSize: 10, fontWeight: 600, letterSpacing: 0.5, padding: '3px 9px', borderRadius: 999, whiteSpace: 'nowrap' }}>{e.severity}</span>
                        <span style={{ ...tag.style, fontFamily: 'var(--hh-font-heading)', fontSize: 10, fontWeight: 600, padding: '3px 8px', borderRadius: 6, whiteSpace: 'nowrap' }}>{tag.label}</span>
                      </div>
                      <div style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 13, fontWeight: 600, color: 'var(--hh-navy)', lineHeight: 1.3 }}>{e.title}</div>
                      <div style={{ fontFamily: 'var(--hh-font-body)', fontSize: 11.5, color: 'var(--hh-text-light)', lineHeight: 1.5 }}>{e.detail}</div>
                    </div>
                  )
                })
              )}
            </div>
            {moreCount > 0 ? (
              <div style={{ marginTop: 9 }}>
                <div onClick={() => setExpoExpanded(true)} style={{ textAlign: 'center', padding: 10, fontFamily: 'var(--hh-font-heading)', fontSize: 12, fontWeight: 600, color: 'var(--hh-frost-ink)', cursor: 'pointer', borderRadius: 10, border: '1px dashed var(--hh-border-blue)' }}>
                  Show {moreCount} more ↓
                </div>
              </div>
            ) : expoExpanded && filteredExpo.length > 6 ? (
              <div style={{ marginTop: 9 }}>
                <div onClick={() => setExpoExpanded(false)} style={{ textAlign: 'center', padding: 9, fontFamily: 'var(--hh-font-heading)', fontSize: 12, fontWeight: 600, color: 'var(--hh-text-light)', cursor: 'pointer' }}>
                  Show less ↑
                </div>
              </div>
            ) : null}
          </div>

          {/* Posture by product */}
          <div style={cardStyle}>
            <h3 style={{ margin: '0 0 14px', fontFamily: 'var(--hh-font-accent)', fontSize: 18, fontWeight: 700, color: 'var(--hh-navy)' }}>Posture by product</h3>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--hh-border)' }}>
                  {[
                    ['Product', 'var(--hh-mid)', 'left'],
                    ['Items', 'var(--hh-mid)', 'right'],
                    ['Compliant', 'var(--hh-mint-ink)', 'right'],
                    ['Review', 'var(--hh-coral-ink)', 'right'],
                    ['Non-comp', 'var(--hh-danger-ink)', 'right'],
                    ['Findings', 'var(--hh-mid)', 'right'],
                  ].map(([label, color, align], i) => (
                    <th key={i} style={{ textAlign: align as 'left' | 'right', padding: align === 'left' ? '0 10px 9px 0' : '0 10px 9px', ...eyebrow, fontSize: 10, letterSpacing: 1.5, color: color as string }}>
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {p.products.map((pr, i) => {
                  const b = pr.buckets
                  const numCell = (v: number, color: string) => (
                    <td style={{ padding: '11px 10px', textAlign: 'right', fontFamily: 'var(--hh-font-body)', fontSize: 13, color: v ? color : 'var(--hh-mid)', fontWeight: v ? 600 : undefined }}>{num(v)}</td>
                  )
                  return (
                    <tr key={pr.key} style={{ cursor: 'pointer', borderBottom: i < p.products.length - 1 ? '1px solid var(--hh-border-light)' : undefined }} onClick={() => navigate('/' + pr.key)}>
                      <td style={{ padding: '11px 10px 11px 0', fontFamily: 'var(--hh-font-heading)', fontWeight: 600, color: 'var(--hh-navy)' }}>{pr.name}</td>
                      {numCell(b.total, 'var(--hh-text)')}
                      {numCell(b.compliant, 'var(--hh-mint-ink)')}
                      {numCell(b.needsReview, 'var(--hh-coral-ink)')}
                      {numCell(b.nonCompliant, 'var(--hh-danger-ink)')}
                      <td style={{ padding: '11px 0 11px 10px', textAlign: 'right', fontFamily: 'var(--hh-font-body)', fontSize: 13, color: pr.openFindings ? 'var(--hh-text)' : 'var(--hh-mid)' }}>{num(pr.openFindings)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Additional detail */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '26px 0 14px' }}>
        <span style={{ ...eyebrow, fontSize: 10, letterSpacing: 2, color: 'var(--hh-mid)', whiteSpace: 'nowrap' }}>Additional detail</span>
        <span style={{ flex: 1, height: 1, background: 'var(--hh-border)' }} />
      </div>

      {/* AI summary */}
      <div className="hh-card" style={{ marginBottom: 16 }}>
        <div className="hh-card-header">
          <span className="hh-card-title">🤖 AI Posture Summary</span>
          <button className="hh-btn hh-btn-sm" onClick={generateSummary} disabled={aiBusy}>
            {aiBusy ? '⏳ Generating…' : aiText ? '↻ Regenerate' : 'Generate'}
          </button>
        </div>
        {aiText ? (
          <>
            <div style={{ whiteSpace: 'pre-wrap', fontSize: 13 }}>{aiText.text}</div>
            <div style={{ fontSize: 11, color: 'var(--hh-text-light)', marginTop: 8 }}>
              Generated {fmtDateTime(aiText.at)} · AI-drafted from current posture data — verify before external/board use.
            </div>
          </>
        ) : (
          <div style={{ fontSize: 13, color: 'var(--hh-text-light)' }}>
            Generate a plain-English executive summary of current posture (org risk, compliance, findings, exposures, vulnerabilities). Needs <code>ANTHROPIC_API_KEY</code>.
          </div>
        )}
      </div>

      <div className="hh-grid hh-grid-2" style={{ marginBottom: 16 }}>
        {/* Open findings by risk */}
        <div className="hh-card">
          <div className="hh-card-header">
            <span className="hh-card-title">Open Findings by Risk</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '8px 0' }}>
            {['Critical', 'High', 'Medium', 'Low'].map((r) => {
              const n = p.findingsByRisk[r]
              const pct = p.openFindings ? Math.round((n / p.openFindings) * 100) : 0
              return (
                <div key={r}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 3 }}>
                    <span>{r}</span>
                    <strong>{n}</strong>
                  </div>
                  <div style={{ background: 'var(--hh-border-light,#eee)', height: 8, borderRadius: 4, overflow: 'hidden' }}>
                    <div style={{ width: `${pct}%`, height: '100%', background: riskColor[r] }} />
                  </div>
                </div>
              )
            })}
          </div>
          <div style={{ display: 'flex', gap: 24, borderTop: '1px solid var(--hh-border-light)', marginTop: 8, paddingTop: 10, fontSize: 13 }}>
            <div>
              <strong style={{ fontSize: 18, color: overdueF.length ? 'var(--hh-danger,#dc2626)' : 'inherit' }}>{overdueF.length}</strong> past SLA
            </div>
            <div>
              <strong style={{ fontSize: 18 }}>{mttr.avgDays != null ? mttr.avgDays + 'd' : '—'}</strong> mean time to remediate
              {mttr.count ? <span style={{ color: 'var(--hh-text-light)' }}> ({mttr.count})</span> : null}
            </div>
          </div>
        </div>

        {/* SOC 2 coverage */}
        <div className="hh-card">
          <div className="hh-card-header">
            <span className="hh-card-title">SOC 2 Control Coverage</span>
            <span className="hh-badge hh-badge-neutral">
              {covered}/{SOC2_CONTROLS.length}
            </span>
          </div>
          <table className="hh-table">
            <thead>
              <tr>
                <th>Control</th>
                <th>Area</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {SOC2_CONTROLS.map((ctrl) => {
                let ok = false
                try {
                  ok = ctrl.covers(world)
                } catch {
                  /* ignore */
                }
                return (
                  <tr key={ctrl.id} style={{ cursor: 'pointer' }} onClick={() => navigate('/' + ctrl.slug)}>
                    <td>
                      <span className="mono">{ctrl.id}</span> {ctrl.name}
                    </td>
                    <td style={{ fontSize: 12, textTransform: 'capitalize' }}>{ctrl.slug}</td>
                    <td>{ok ? <span className="hh-badge hh-badge-success">Covered</span> : <span className="hh-badge hh-badge-warning">No data</span>}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {/* Trends */}
        <div className="hh-card">
          <div className="hh-card-header">
            <span className="hh-card-title">Trends (last 30 snapshots)</span>
          </div>
          <div style={{ fontSize: 12, color: 'var(--hh-text-light)', marginBottom: 4 }}>Org risk score</div>
          <TrendBars snaps={snaps} field="riskScore" />
          <div style={{ fontSize: 12, color: 'var(--hh-text-light)', margin: '12px 0 4px' }}>Compliance %</div>
          <TrendBars snaps={snaps} field="compliancePct" />
          <div style={{ fontSize: 12, color: 'var(--hh-text-light)', margin: '12px 0 4px' }}>Open findings</div>
          <TrendBars snaps={snaps} field="openFindings" />
        </div>

        {/* Recent critical activity */}
        <div className="hh-card">
          <div className="hh-card-header">
            <span className="hh-card-title">🛎️ Recent Critical Activity</span>
            <span className="hh-badge hh-badge-neutral">{activityRows.length}</span>
          </div>
          {activityRows.length === 0 ? (
            <div style={{ fontSize: 13, color: 'var(--hh-text-light)' }}>No high or critical events recently.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {activityRows.map((r, i) => (
                <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'baseline', fontSize: 13, padding: '4px 0', borderBottom: '1px solid var(--hh-border-light)' }}>
                  <span className={`hh-badge ${/critical|high/i.test(r.severity) ? 'hh-badge-danger' : 'hh-badge-neutral'}`}>{r.severity}</span>
                  <span style={{ flex: 1 }}>
                    <strong>{r.product}</strong> · {r.action} — <span style={{ color: 'var(--hh-text-light)' }}>{r.entity}</span>
                  </span>
                  <span style={{ color: 'var(--hh-text-light)', whiteSpace: 'nowrap', fontSize: 11 }}>{fmtDate(r.ts)}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Integration freshness */}
        <div className="hh-card">
          <div className="hh-card-header">
            <span className="hh-card-title">🔌 Integration Freshness</span>
          </div>
          <table className="hh-table">
            <thead>
              <tr>
                <th>Source</th>
                <th>Last Sync</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {freshSources.map((src) => {
                const arr = (src.h || []).filter(src.m as (s: unknown) => boolean).sort((a, b) => +new Date(b.runAt) - +new Date(a.runAt))
                const last = arr[0] || null
                const ageH = last ? (Date.now() - new Date(last.runAt).getTime()) / 3600000 : Infinity
                const fr = !last ? { label: 'Never', cls: 'hh-badge-danger' } : ageH < 24 ? { label: 'Fresh', cls: 'hh-badge-success' } : ageH < 168 ? { label: 'Aging', cls: 'hh-badge-warning' } : { label: 'Stale', cls: 'hh-badge-danger' }
                return (
                  <tr key={src.name}>
                    <td>{src.name}</td>
                    <td style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>{last ? fmtDateTime(last.runAt) : '—'}</td>
                    <td>
                      <span className={`hh-badge ${fr.cls}`}>{fr.label}</span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {/* Vulnerability Trends — history from vuln-meta (range-selectable line chart). */}
        <VulnTrends history={(world.vuln?.history || []) as unknown as VulnHistoryPoint[]} />

        {/* Endpoint security (Tanium) — patch tile.
            TODO(parity): BitLocker % + AppLocker-blocks tiles need the `tanium-reports`
            blob (not in this port's blob set); only the live patch tile is shown. */}
        <div className="hh-card">
          <div className="hh-card-header">
            <span className="hh-card-title">🖥️ Endpoint Security (Tanium)</span>
          </div>
          <div className="hh-grid hh-grid-3">
            <div className="hh-card" style={{ cursor: 'pointer' }} onClick={() => navigate('/vulnerabilities')}>
              <div className="stat-label">Missing Patches</div>
              <div className="stat-value" style={{ fontSize: 30 }}>{patches.length}</div>
              <div style={{ fontSize: 12, color: 'var(--hh-text-light)', marginTop: 4 }}>
                {bySev('Critical')} critical · {bySev('High')} high
              </div>
            </div>
          </div>
          <div style={{ fontSize: 12, color: 'var(--hh-text-light)', marginTop: 8 }}>
            BitLocker and AppLocker tiles activate once their Tanium sensors are wired (tanium-reports). Patch data is live.
          </div>
        </div>
      </div>
    </>
  )
}
