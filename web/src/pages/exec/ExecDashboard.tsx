import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useToast } from '../../components/ToastProvider'
import { useCurrentUser } from '../../lib/auth'
import { aiAssist } from '../../lib/ai'
import { downloadCsv, csvDate } from '../../lib/csv'
import { useExecSummary, useSaveExecSummary, splitSummary, type ExecSummary } from './execSummary'
import { useVantaRisk } from '../../lib/vanta'
import {
  computeExecPosture,
  computeRiskScores,
  computeToxicCombos,
  computeExecExposures,
  computeMttr,
  overdueFindings,
  execLevelColors,
  vulnSla,
  vulnIsOpen,
  fmtDateTime,
  num,
  SOC2_CONTROLS,
  useWorld,
  type Exposure,
  type ExpoCategory,
  type PostureSnapshot,
} from '../../lib/crossproduct'

/* ─────────────────────────── small helpers ─────────────────────────── */

/** Calendar quarter + fiscal year (FY == calendar year here). Derived, not hard-coded. */
function quarterLabel(d = new Date()): string {
  return `Q${Math.floor(d.getMonth() / 3) + 1} FY${String(d.getFullYear()).slice(2)}`
}
const monthDay = (t: number) => (isNaN(t) ? '—' : new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }))

/** "Target Sep 30" / "Overdue 12d" / "" from an ISO target date. */
function dueLabel(iso: string | null): { text: string; overdue: boolean } {
  if (!iso) return { text: '', overdue: false }
  const t = Date.parse(iso)
  if (isNaN(t)) return { text: '', overdue: false }
  const days = Math.round((t - Date.now()) / 86400000)
  if (days < 0) return { text: `Overdue ${Math.abs(days)}d`, overdue: true }
  return { text: `Target ${monthDay(t)}`, overdue: false }
}

/** README point projection. */
function coords(vals: number[], w: number, h: number, pad = 4) {
  const min = Math.min(...vals)
  const max = Math.max(...vals)
  const span = max - min || 1
  const denom = Math.max(1, vals.length - 1)
  return vals.map((v, i) => ({
    v,
    x: +((i / denom) * w).toFixed(1),
    y: +(h - pad - ((v - min) / span) * (h - pad * 2)).toFixed(1),
  }))
}

type RangeKey = '7d' | '30d' | 'qtd'
type FilterKey = 'all' | ExpoCategory

const CAT_META: Record<ExpoCategory, { label: string; fg: string; bg: string }> = {
  identity: { label: 'Identity', fg: 'var(--hh-violet-ink)', bg: 'var(--hh-violet-100)' },
  network: { label: 'Network', fg: 'var(--hh-frost-ink)', bg: 'var(--hh-frost-100)' },
  data: { label: 'Data / DLP', fg: 'var(--hh-mint-ink)', bg: 'var(--hh-mint-100)' },
  endpoint: { label: 'Endpoint', fg: 'var(--hh-coral-ink)', bg: 'var(--hh-coral-100)' },
}
const FILTERS: Array<{ key: FilterKey; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'identity', label: 'Identity' },
  { key: 'network', label: 'Network' },
  { key: 'data', label: 'Data / DLP' },
  { key: 'endpoint', label: 'Endpoint' },
]
const sevPill = (sev: string): React.CSSProperties =>
  /critical/i.test(sev)
    ? { color: 'var(--hh-danger-ink)', background: 'var(--hh-danger-bg)' }
    : { color: 'var(--hh-coral-ink)', background: 'var(--hh-coral-100)' }

/** Per-domain owners (no owner field in the data yet — fill in as the org assigns them). */
const DOMAIN_OWNERS: Record<string, string> = {}

const eyebrow: React.CSSProperties = { fontFamily: 'var(--hh-font-heading)', fontWeight: 700, textTransform: 'uppercase' }
const contentCard: React.CSSProperties = {
  background: 'var(--hh-white)',
  border: '1px solid var(--hh-border)',
  borderRadius: 14,
  padding: '22px 24px',
  display: 'flex',
  flexDirection: 'column',
}

const HOVER_CSS = `
.exec-shell a { color: inherit; text-decoration: none; }
.exec-domain-row { transition: background 0.2s ease; }
.exec-domain-row:hover { background: rgba(102,199,241,0.06); }
.exec-chip { transition: all 0.2s ease; }
.exec-chip:hover { border-color: var(--hh-frost) !important; color: var(--hh-frost-ink) !important; }
.exec-expo-card { transition: all 0.2s ease; }
.exec-expo-card:hover { background: var(--hh-frost-50); border-color: var(--hh-border-blue) !important; }
.exec-btn-secondary { transition: all 0.2s ease; }
.exec-btn-secondary:hover { background: var(--hh-bg); }
.exec-btn-primary { transition: opacity 0.2s ease; }
.exec-btn-primary:hover { opacity: 0.88; }
.exec-regen { transition: all 0.2s ease; }
.exec-regen:hover { border-color: var(--hh-frost); color: var(--hh-frost-ink); }
.exec-pt { fill: transparent; stroke: transparent; stroke-width: 2; cursor: pointer; transition: all 0.15s ease; }
.exec-pt:hover { fill: var(--hh-white); stroke: var(--pt-color); }
`

/* ─────────────────────────── component ─────────────────────────── */

export default function ExecDashboard() {
  const { world, loading, anyError } = useWorld()
  const navigate = useNavigate()
  const toast = useToast()

  const { data: user } = useCurrentUser()
  const summaryQ = useExecSummary()
  const saveSummary = useSaveExecSummary()
  const summary = summaryQ.data ?? null
  const vanta = useVantaRisk().data ?? null

  const [range, setRange] = useState<RangeKey>('30d')
  const [filter, setFilter] = useState<FilterKey>('all')
  const [expanded, setExpanded] = useState(false)
  const [aiBusy, setAiBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')

  // presentation config (not user state)
  const showTrend = true
  const showAssurance = true
  const exposureLimit = 4

  const p = useMemo(() => computeExecPosture(world), [world])
  const risk = useMemo(() => computeRiskScores(world), [world])
  const mttr = useMemo(() => computeMttr(world), [world])
  const overdueF = useMemo(() => overdueFindings(world), [world])
  const exposures = useMemo(() => computeExecExposures(world), [world])
  const snaps: PostureSnapshot[] = world.posture?.snapshots || []

  // Auto-draft the posture summary once when absent, then leave it alone (it
  // persists incl. edits until someone clicks Regenerate). MUST sit above the
  // early return so the hook order stays stable across renders. The guards wait
  // for world + summary to settle, so it never drafts from empty data or
  // overwrites an existing/edited summary. `generateSummary` is defined below;
  // it's only invoked inside the (post-render) effect callback, so the forward
  // reference is safe.
  const autoGenRef = useRef(false)
  useEffect(() => {
    if (autoGenRef.current || loading || summaryQ.isPending || summary || aiBusy) return
    autoGenRef.current = true
    void generateSummary(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, summaryQ.isPending, summary, aiBusy])

  if (loading)
    return (
      <div className="hh-state">
        <div className="hh-spinner" />
        <span>Loading executive dashboard…</span>
      </div>
    )

  // Org risk from Vanta's residual-risk register when available; else computed.
  const orgLabel = vanta?.orgRisk.level ?? risk.orgLevel.label
  const orgScore = vanta?.orgRisk.index ?? risk.org
  const oc = execLevelColors(orgLabel)
  const orgFrac = (Math.max(0, Math.min(100, orgScore)) / 100).toFixed(3)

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

  /* ── trend series from posture snapshots ── */
  const rangeN = range === '7d' ? 7 : range === '30d' ? 30 : snaps.length
  const rangeSnaps = snaps.slice(-Math.max(2, rangeN))
  const rangeLabel = range === '7d' ? 'Last 7 days' : range === '30d' ? 'Last 30 days' : `Quarter to date (${snaps.length} days)`
  const startMonth = rangeSnaps.length ? monthDay(new Date(rangeSnaps[0].date).getTime()) : ''

  type TrendDef = { key: keyof PostureSnapshot; label: string; color: string; fill: string; unit: string; goodDown: boolean; note: string }
  const trendDefs: TrendDef[] = [
    { key: 'riskScore', label: 'Org risk score', color: 'var(--hh-frost)', fill: 'rgba(102,199,241,0.14)', unit: ' of 100', goodDown: true, note: 'Lower is better. Organizational residual-risk index.' },
    { key: 'compliancePct', label: 'Compliance', color: 'var(--hh-mint)', fill: 'rgba(67,184,115,0.14)', unit: '% compliant', goodDown: false, note: 'Share of governed items in a compliant state.' },
    { key: 'openFindings', label: 'Open findings', color: 'var(--hh-coral)', fill: 'rgba(244,126,81,0.14)', unit: ' open', goodDown: true, note: 'All unresolved findings across the four domains.' },
  ]

  // Org-risk delta over the current range (for the rail level pill).
  const orgSeries = rangeSnaps.map((s) => Number(s.riskScore) || 0)
  const orgDelta = orgSeries.length >= 2 ? orgSeries[orgSeries.length - 1] - orgSeries[0] : 0
  const levelPill =
    orgSeries.length >= 2 && orgDelta !== 0
      ? `${orgLabel} · ${orgDelta < 0 ? '↓' : '↑'}${Math.abs(orgDelta)}${startMonth ? ' since ' + startMonth : ''}`
      : `${orgLabel} risk`

  /* ── by-domain rows (join risk + posture) ── */
  const domainRows = risk.products.map((pr) => {
    const post = p.products.find((x) => x.key === pr.key)
    const cc = execLevelColors(pr.level.label)
    return {
      key: pr.key,
      name: pr.name,
      score: pr.score,
      level: pr.level.label,
      color: cc.ink,
      owner: DOMAIN_OWNERS[pr.key] || '',
      findings: post?.openFindings ?? 0,
      overdue: p.due.overdue.filter((i) => i.product === pr.name).length,
    }
  })

  const hipaaFw = vanta?.frameworks?.find((f) => f.id === 'hipaa')
  const soc2Fw = vanta?.frameworks?.find((f) => f.id === 'soc2')
  const complianceKpi =
    vanta?.frameworks && vanta.frameworks.length
      ? {
          label: 'Framework compliance',
          sub: 'HIPAA · SOC 2 controls · via Vanta',
          value: `${hipaaFw ? (hipaaFw.controls.pct ?? '—') + '%' : '—'} · ${soc2Fw ? (soc2Fw.controls.pct ?? '—') + '%' : '—'}`,
          color: 'var(--hh-mint-ink)',
          route: 'compliance/comp-frameworks',
        }
      : {
          label: 'Compliance',
          sub: vanta ? `${vanta.compliance.passing}/${vanta.compliance.total} Vanta tests passing` : `of ${num(p.totalEntities)} governed items`,
          value: `${vanta?.compliance.pct ?? p.compliancePct}%`,
          color: 'var(--hh-mint-ink)',
          route: vanta ? 'compliance/comp-frameworks' : '',
        }
  const kpis = [
    complianceKpi,
    { label: 'Open findings', sub: `${overdueF.length} past SLA`, value: num(p.openFindings), color: 'var(--hh-navy)', route: '' },
    { label: 'Reviews overdue', sub: `across ${p.products.length} domains`, value: num(p.due.overdue.length), color: 'var(--hh-coral-ink)', route: '' },
    { label: 'Mean time to remediate', sub: mttr.count ? `${mttr.count} resolved` : 'no resolved findings yet', value: mttr.avgDays != null ? `${mttr.avgDays}d` : '—', color: 'var(--hh-violet-ink)', route: '' },
  ]

  const assurance = [
    { label: 'SOC 2 controls covered', value: `${covered} / ${SOC2_CONTROLS.length}`, fg: 'var(--hh-coral-ink)', bg: 'var(--hh-coral-100)', route: '' },
    { label: 'Data sources fresh', value: `${freshCount} / ${freshSources.length}`, fg: 'var(--hh-mint-ink)', bg: 'var(--hh-mint-100)', route: 'health' },
    { label: 'High-risk drift (7d)', value: num(p.driftHigh), fg: 'var(--hh-violet-ink)', bg: 'var(--hh-violet-100)', route: 'activity' },
  ]

  /* ── exposures ── */
  const counts: Record<string, number> = { all: exposures.length }
  for (const c of FILTERS) if (c.key !== 'all') counts[c.key] = exposures.filter((e) => e.category === c.key).length
  const filtered = filter === 'all' ? exposures : exposures.filter((e) => e.category === filter)
  const visible = expanded ? filtered : filtered.slice(0, exposureLimit)
  const hidden = filtered.length - visible.length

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

  const generateSummary = async (silent = false) => {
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
      const text = (await aiAssist('exec-summary', ctx)).trim()
      if (!text) {
        if (!silent) toast('AI returned an empty summary — nothing saved')
        return
      }
      await saveSummary.mutateAsync({ text, updatedAt: new Date().toISOString(), updatedBy: user?.name || 'AI draft', source: 'ai' } satisfies ExecSummary)
      setEditing(false)
    } catch (e) {
      if (!silent) toast('AI summary failed — ' + (e as Error).message)
    } finally {
      setAiBusy(false)
    }
  }

  const startEdit = () => {
    if (summaryQ.isPending) return // wait for the initial load so we don't edit against a stale/empty draft
    setDraft(summary?.text || '')
    setEditing(true)
  }
  const saveEdit = async () => {
    if (saveSummary.isPending) return
    const text = draft.trim()
    if (!text) {
      toast('Summary cannot be empty')
      return
    }
    try {
      await saveSummary.mutateAsync({ text, updatedAt: new Date().toISOString(), updatedBy: user?.name || 'Unknown', source: 'edited' } satisfies ExecSummary)
      setEditing(false)
    } catch (e) {
      toast('Save failed — ' + (e as Error).message)
    }
  }

  // Narrative split: headline = first sentence, body = the rest.
  const { headline, body } = splitSummary(summary?.text)
  const aiHeadline = summary ? headline : summaryQ.isPending ? 'Loading posture summary…' : 'Posture summary not generated yet.'
  const aiBody = summary
    ? body
    : summaryQ.isPending
      ? ''
      : 'Generate a plain-English summary of current posture — org risk, compliance, findings, critical exposures and vulnerabilities. Requires ANTHROPIC_API_KEY. You can also write or edit it by hand.'

  const railGroup: React.CSSProperties = { display: 'flex', flexDirection: 'column' }
  const divider = <div style={{ height: 1, background: 'var(--hh-border-light)' }} />

  return (
    <>
      <style>{HOVER_CSS}</style>
      {anyError && (
        <div className="hh-state" style={{ marginBottom: 16 }}>
          <p>Some data failed to load (temporary) — showing what’s available.</p>
        </div>
      )}

      <div
        className="exec-shell"
        style={{
          maxWidth: 1400,
          margin: '0 auto',
          background: 'var(--hh-bg)',
          border: '1px solid var(--hh-border)',
          borderRadius: 16,
          boxShadow: 'var(--hh-panel)',
          overflow: 'hidden',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'stretch',
        }}
      >
        {/* ── Risk rail ── */}
        <div
          style={{
            flex: '1 1 260px',
            maxWidth: 340,
            alignSelf: 'flex-start',
            background: 'var(--hh-white)',
            borderRight: '1px solid var(--hh-border)',
            borderBottom: '1px solid var(--hh-border)',
            borderRadius: '0 0 14px 0',
            padding: '28px 26px',
            display: 'flex',
            flexDirection: 'column',
            gap: 26,
          }}
        >
          {/* dial */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 }}>
            <div style={{ ...eyebrow, fontSize: 10, letterSpacing: 2, color: 'var(--hh-frost-ink)', alignSelf: 'flex-start' }}>Organizational risk</div>
            <div
              style={{
                position: 'relative',
                width: 146,
                height: 146,
                borderRadius: '50%',
                background: `conic-gradient(${oc.fill} 0turn ${orgFrac}turn, var(--hh-track) ${orgFrac}turn 1turn)`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <div style={{ width: 116, height: 116, borderRadius: '50%', background: 'var(--hh-white)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
                <span style={{ fontFamily: 'var(--hh-font-accent)', fontSize: 46, fontWeight: 700, color: oc.fill, lineHeight: 1 }}>{orgScore}</span>
                <span style={{ ...eyebrow, fontWeight: 600, fontSize: 9, letterSpacing: 1.5, color: 'var(--hh-mid)', marginTop: 2 }}>of 100</span>
              </div>
            </div>
            <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 12, fontWeight: 600, color: oc.ink, background: oc.bg, border: `1px solid ${oc.bd}`, padding: '5px 14px', borderRadius: 999 }}>{levelPill}</span>
            {vanta && (
              <span style={{ fontFamily: 'var(--hh-font-body)', fontSize: 10.5, color: 'var(--hh-mid)', textAlign: 'center', lineHeight: 1.45 }}>
                {vanta.orgRisk.critical} Critical · {vanta.orgRisk.high} High of {vanta.orgRisk.total} residual risks
                <br />
                <span style={{ fontSize: 9.5, letterSpacing: 0.5 }}>via Vanta risk register</span>
              </span>
            )}
          </div>

          {divider}

          {/* by domain */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 15, padding: '0 6px', margin: '0 -6px' }}>
            <div style={{ ...eyebrow, fontSize: 10, letterSpacing: 1.5, color: 'var(--hh-mid)' }}>By domain</div>
            {domainRows.map((d) => (
              <div key={d.key} className="exec-domain-row" onClick={() => navigate('/' + d.key)} style={{ display: 'flex', flexDirection: 'column', gap: 5, cursor: 'pointer', padding: '4px 6px', margin: '-4px -6px', borderRadius: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                  <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 12.5, fontWeight: 600, color: 'var(--hh-text)' }}>{d.name}</span>
                  <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 11, fontWeight: 600, color: d.color }}>{d.score} · {d.level}</span>
                </div>
                <div style={{ height: 7, borderRadius: 999, background: 'var(--hh-track)', overflow: 'hidden' }}>
                  <div style={{ height: '100%', borderRadius: 999, width: `${Math.max(0, Math.min(100, d.score))}%`, background: d.color }} />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontFamily: 'var(--hh-font-body)', fontSize: 10.5, color: 'var(--hh-mid)' }}>
                  <span>{d.owner}</span>
                  <span>{d.findings} findings · {d.overdue} overdue</span>
                </div>
              </div>
            ))}
          </div>

          {divider}

          {/* KPI list */}
          <div style={railGroup}>
            {kpis.map((k, i) => (
              <div
                key={i}
                onClick={k.route ? () => navigate('/' + k.route) : undefined}
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '11px 0', borderBottom: '1px solid var(--hh-border-light)', cursor: k.route ? 'pointer' : 'default' }}
              >
                <div style={{ display: 'flex', flexDirection: 'column' }}>
                  <span style={{ fontFamily: 'var(--hh-font-body)', fontSize: 12, color: 'var(--hh-text-light)' }}>{k.label}</span>
                  <span style={{ fontFamily: 'var(--hh-font-body)', fontSize: 10.5, color: 'var(--hh-mid)' }}>{k.sub}</span>
                </div>
                <span style={{ fontFamily: 'var(--hh-font-accent)', fontSize: 20, fontWeight: 700, color: k.color, whiteSpace: 'nowrap' }}>{k.value}</span>
              </div>
            ))}
            {showAssurance && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 9, paddingTop: 20 }}>
                <div style={{ ...eyebrow, fontSize: 10, letterSpacing: 1.5, color: 'var(--hh-mid)' }}>Assurance</div>
                {assurance.map((a, i) => (
                  <div
                    key={i}
                    onClick={a.route ? () => navigate('/' + a.route) : undefined}
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, cursor: a.route ? 'pointer' : 'default' }}
                  >
                    <span style={{ fontFamily: 'var(--hh-font-body)', fontSize: 11.5, color: 'var(--hh-text-light)' }}>{a.label}</span>
                    <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 11, fontWeight: 600, padding: '2px 9px', borderRadius: 999, whiteSpace: 'nowrap', color: a.fg, background: a.bg }}>{a.value}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* ── Main column ── */}
        <div style={{ flex: '1 1 420px', minWidth: 0, padding: '28px 32px 36px', display: 'flex', flexDirection: 'column', gap: 20 }}>
          {/* header */}
          <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 20, flexWrap: 'wrap' }}>
            <div>
              <div style={{ ...eyebrow, fontSize: 10, letterSpacing: 2, color: 'var(--hh-frost-ink)', marginBottom: 5 }}>Security posture · {quarterLabel()}</div>
              <h1 style={{ margin: 0, fontFamily: 'var(--hh-font-accent)', fontSize: 28, fontWeight: 700, color: 'var(--hh-navy)', lineHeight: 1.1 }}>Executive Dashboard</h1>
              <p style={{ margin: '6px 0 0', fontFamily: 'var(--hh-font-body)', fontSize: 12, color: 'var(--hh-text-light)' }}>Cross-product posture for leadership and auditors · generated {fmtDateTime(new Date().toISOString())}</p>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              {(['7d', '30d', 'qtd'] as RangeKey[]).map((r) => {
                const on = r === range
                return (
                  <div
                    key={r}
                    className="exec-chip"
                    onClick={() => setRange(r)}
                    style={{
                      padding: '7px 13px',
                      borderRadius: 999,
                      fontFamily: 'var(--hh-font-heading)',
                      fontSize: 11.5,
                      fontWeight: 600,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                      border: `1px solid ${on ? 'var(--hh-frost)' : 'var(--hh-border)'}`,
                      background: on ? 'var(--hh-frost-100)' : 'var(--hh-white)',
                      color: on ? 'var(--hh-frost-ink)' : 'var(--hh-text-light)',
                    }}
                  >
                    {r === 'qtd' ? 'QTD' : r}
                  </div>
                )
              })}
              <div style={{ width: 1, height: 26, background: 'var(--hh-border)', margin: '0 2px' }} />
              <button className="exec-btn-secondary" onClick={exportCsv} style={{ padding: '7px 14px', borderRadius: 8, fontFamily: 'var(--hh-font-heading)', fontSize: 11.5, fontWeight: 500, color: 'var(--hh-text)', border: '1px solid var(--hh-border)', background: 'var(--hh-white)', cursor: 'pointer' }}>
                Export CSV
              </button>
              <button
                className="exec-btn-primary"
                onClick={() => navigate('/exec/brief')}
                style={{ padding: '7px 14px', borderRadius: 8, fontFamily: 'var(--hh-font-heading)', fontSize: 11.5, fontWeight: 600, color: '#fff', border: 'none', background: 'var(--hh-gradient)', boxShadow: '0 4px 14px rgba(102,199,241,0.35)', cursor: 'pointer' }}
              >
                Board brief
              </button>
            </div>
          </div>

          {/* narrative */}
          <div style={{ ...contentCard, border: '1px solid var(--hh-border-blue)', gap: 11 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ ...eyebrow, fontSize: 9.5, letterSpacing: 2, color: 'var(--hh-violet-ink)', whiteSpace: 'nowrap' }}>Posture summary</span>
              <span style={{ flex: 1, minWidth: 24, height: 1, background: 'var(--hh-border-light)' }} />
              {summary &&
                !editing &&
                (summary.source === 'edited' ? (
                  <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 10.5, fontWeight: 600, color: 'var(--hh-mint-ink)', background: 'var(--hh-mint-100)', padding: '3px 9px', borderRadius: 999, whiteSpace: 'nowrap' }}>✓ Edited by {summary.updatedBy}</span>
                ) : (
                  <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 10.5, fontWeight: 600, color: 'var(--hh-violet-ink)', background: 'var(--hh-violet-100)', padding: '3px 9px', borderRadius: 999, whiteSpace: 'nowrap' }}>✦ AI-drafted</span>
                ))}
              {editing ? (
                <>
                  <span className="exec-regen" onClick={saveEdit} style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 10.5, fontWeight: 600, color: '#fff', background: 'var(--hh-gradient)', padding: '3px 12px', borderRadius: 999, cursor: saveSummary.isPending ? 'default' : 'pointer', whiteSpace: 'nowrap', opacity: saveSummary.isPending ? 0.6 : 1 }}>
                    {saveSummary.isPending ? '⏳ Saving…' : '✓ Save'}
                  </span>
                  <span className="exec-regen" onClick={() => setEditing(false)} style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 10.5, fontWeight: 500, color: 'var(--hh-text-light)', border: '1px solid var(--hh-border)', padding: '3px 10px', borderRadius: 999, cursor: 'pointer', whiteSpace: 'nowrap' }}>Cancel</span>
                </>
              ) : (
                <>
                  <span className="exec-regen" onClick={startEdit} style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 10.5, fontWeight: 500, color: 'var(--hh-text-light)', border: '1px solid var(--hh-border)', padding: '3px 10px', borderRadius: 999, cursor: 'pointer', whiteSpace: 'nowrap' }}>✎ Edit</span>
                  <span className="exec-regen" onClick={() => generateSummary()} style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 10.5, fontWeight: 500, color: 'var(--hh-text-light)', border: '1px solid var(--hh-border)', padding: '3px 10px', borderRadius: 999, cursor: aiBusy ? 'default' : 'pointer', whiteSpace: 'nowrap', opacity: aiBusy ? 0.6 : 1 }}>
                    {aiBusy ? '⏳ Generating…' : summary ? '↻ Regenerate' : '✦ Generate'}
                  </span>
                </>
              )}
            </div>
            {editing ? (
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                rows={6}
                placeholder="Write the posture summary. The first sentence becomes the headline; the rest is the body."
                style={{ width: '100%', boxSizing: 'border-box', fontFamily: 'var(--hh-font-body)', fontSize: 14, lineHeight: 1.6, color: 'var(--hh-text)', background: 'var(--hh-white)', border: '1px solid var(--hh-border-blue)', borderRadius: 8, padding: '12px 14px', resize: 'vertical' }}
              />
            ) : (
              <>
                <h2 style={{ margin: 0, fontFamily: 'var(--hh-font-accent)', fontSize: 22, fontWeight: 700, color: 'var(--hh-navy)', lineHeight: 1.3 }}>{aiHeadline}</h2>
                {aiBody && <p style={{ margin: 0, fontFamily: 'var(--hh-font-body)', fontSize: 14, lineHeight: 1.65, color: 'var(--hh-text)', maxWidth: 900 }}>{aiBody}</p>}
              </>
            )}
            <span style={{ fontFamily: 'var(--hh-font-body)', fontSize: 11, color: 'var(--hh-mid)' }}>
              {summary
                ? `${summary.source === 'edited' ? 'Edited' : 'AI-drafted'} · ${fmtDateTime(summary.updatedAt)} · verify before external use`
                : 'AI-drafted from current posture data · verify before external use'}
            </span>
          </div>

          {/* critical exposures */}
          <div style={{ ...contentCard, gap: 15 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h3 style={{ margin: 0, fontFamily: 'var(--hh-font-accent)', fontSize: 18, fontWeight: 700, color: 'var(--hh-navy)' }}>Critical exposures</h3>
              <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 11.5, fontWeight: 600, color: 'var(--hh-danger-ink)', background: 'var(--hh-danger-bg)', border: '1px solid var(--hh-danger-bd)', padding: '2px 10px', borderRadius: 999 }}>{exposures.length} open</span>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', minWidth: 0, marginLeft: 'auto' }}>
                {FILTERS.map((c) => {
                  const on = c.key === filter
                  return (
                    <div
                      key={c.key}
                      className="exec-chip"
                      onClick={() => {
                        setFilter(c.key)
                        setExpanded(false)
                      }}
                      style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 11px', borderRadius: 999, fontFamily: 'var(--hh-font-heading)', fontSize: 11, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap', border: `1px solid ${on ? 'var(--hh-frost)' : 'var(--hh-border)'}`, background: on ? 'var(--hh-frost-100)' : 'var(--hh-white)', color: on ? 'var(--hh-frost-ink)' : 'var(--hh-text-light)' }}
                    >
                      <span>{c.label}</span>
                      <span style={{ fontSize: 9.5, padding: '1px 6px', borderRadius: 999, background: on ? 'var(--hh-frost)' : 'var(--hh-track)', color: on ? '#fff' : 'var(--hh-mid)' }}>{counts[c.key] || 0}</span>
                    </div>
                  )
                })}
              </div>
            </div>

            {filtered.length === 0 ? (
              <div style={{ padding: 22, textAlign: 'center', fontFamily: 'var(--hh-font-body)', fontSize: 13, color: 'var(--hh-mint-ink)' }}>No exposures in this category.</div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 11 }}>
                {visible.map((e: Exposure, i) => {
                  const cat = CAT_META[e.category]
                  const due = dueLabel(e.targetDate)
                  return (
                    <div key={i} className="exec-expo-card" onClick={() => navigate('/' + e.route)} style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '15px 16px', borderRadius: 10, border: '1px solid var(--hh-border-light)', background: 'var(--hh-white)', cursor: 'pointer' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <span style={{ ...sevPill(e.severity), fontFamily: 'var(--hh-font-heading)', fontSize: 9.5, fontWeight: 700, letterSpacing: 0.5, padding: '3px 9px', borderRadius: 999, whiteSpace: 'nowrap' }}>{e.severity}</span>
                        <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 9.5, fontWeight: 600, padding: '3px 8px', borderRadius: 6, whiteSpace: 'nowrap', color: cat.fg, background: cat.bg }}>{cat.label}</span>
                      </div>
                      <div style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 13.5, fontWeight: 600, color: 'var(--hh-navy)', lineHeight: 1.35 }}>{e.title}</div>
                      <div style={{ fontFamily: 'var(--hh-font-body)', fontSize: 12, color: 'var(--hh-text-light)', lineHeight: 1.55 }}>{e.detail}</div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 2, paddingTop: 9, borderTop: '1px solid var(--hh-border-light)' }}>
                        <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 11, fontWeight: 600, color: 'var(--hh-text)' }}>{e.owner}</span>
                        {due.text && <span style={{ fontFamily: 'var(--hh-font-body)', fontSize: 11, color: due.overdue ? 'var(--hh-danger-ink)' : 'var(--hh-coral-ink)' }}>{due.text}</span>}
                        <span style={{ flex: 1 }} />
                        <span style={{ fontFamily: 'var(--hh-font-body)', fontSize: 10.5, color: 'var(--hh-mid)' }}>→ /{e.route}</span>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            {(hidden > 0 || expanded) && filtered.length > exposureLimit && (
              <div onClick={() => setExpanded((v) => !v)} style={{ textAlign: 'center', padding: 10, fontFamily: 'var(--hh-font-heading)', fontSize: 11.5, fontWeight: 600, color: 'var(--hh-frost-ink)', cursor: 'pointer', borderRadius: 10, border: '1px dashed var(--hh-border-blue)' }}>
                {hidden > 0 ? `Show ${hidden} more ↓` : 'Show less ↑'}
              </div>
            )}
          </div>

          {/* trend */}
          {showTrend && (
            <div style={{ ...contentCard, gap: 16 }}>
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <h3 style={{ margin: 0, fontFamily: 'var(--hh-font-accent)', fontSize: 18, fontWeight: 700, color: 'var(--hh-navy)' }}>Trend</h3>
                <span style={{ fontFamily: 'var(--hh-font-body)', fontSize: 11.5, color: 'var(--hh-mid)' }}>{rangeLabel} · daily snapshots · hover a point for its date and value</span>
              </div>
              {rangeSnaps.length < 2 ? (
                <div style={{ fontFamily: 'var(--hh-font-body)', fontSize: 12, color: 'var(--hh-text-light)' }}>No history yet — a snapshot is recorded once per day.</div>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 26 }}>
                  {trendDefs.map((t) => {
                    const vals = rangeSnaps.map((s) => Number(s[t.key]) || 0)
                    const cs = coords(vals, 180, 56)
                    const line = cs.map((c) => `${c.x},${c.y}`).join(' ')
                    const lo = Math.min(...vals)
                    const hi = Math.max(...vals)
                    const d = vals[vals.length - 1] - vals[0]
                    const good = t.goodDown ? d < 0 : d > 0
                    const deltaColor = d === 0 ? 'var(--hh-mid)' : good ? 'var(--hh-mint-ink)' : 'var(--hh-danger-ink)'
                    const deltaTxt = (d > 0 ? '↑' : d < 0 ? '↓' : '·') + Math.abs(d)
                    return (
                      <div key={String(t.key)} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
                          <span style={{ ...eyebrow, fontSize: 10, letterSpacing: 1.2, color: 'var(--hh-mid)' }}>{t.label}</span>
                          <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 11.5, fontWeight: 600, color: deltaColor }}>{deltaTxt}</span>
                        </div>
                        <svg viewBox="0 0 180 56" style={{ width: '100%', height: 'auto', display: 'block', overflow: 'visible' }}>
                          <polyline points={`0,56 ${line} 180,56`} fill={t.fill} stroke="none" />
                          <polyline points={line} fill="none" stroke={t.color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
                          {cs.map((c, i) => (
                            <circle key={i} className="exec-pt" cx={c.x} cy={c.y} r={4.5} style={{ ['--pt-color' as string]: t.color } as React.CSSProperties}>
                              <title>{`${monthDay(new Date(rangeSnaps[i].date).getTime())}: ${c.v}${t.unit}`}</title>
                            </circle>
                          ))}
                        </svg>
                        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                          <span style={{ fontFamily: 'var(--hh-font-accent)', fontSize: 22, fontWeight: 700, color: 'var(--hh-navy)' }}>{vals[vals.length - 1]}</span>
                          <span style={{ fontFamily: 'var(--hh-font-body)', fontSize: 10.5, color: 'var(--hh-mid)' }}>Range {lo}–{hi} · {vals.length} snapshots</span>
                        </div>
                        <span style={{ fontFamily: 'var(--hh-font-body)', fontSize: 11, color: 'var(--hh-text-light)', lineHeight: 1.5 }}>{t.note}</span>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          <div style={{ fontFamily: 'var(--hh-font-body)', fontSize: 10.5, color: 'var(--hh-mid)', paddingTop: 4 }}>Confidential: do not share or distribute without express authorization from Hummingbird Healthcare</div>
        </div>
      </div>
    </>
  )
}
