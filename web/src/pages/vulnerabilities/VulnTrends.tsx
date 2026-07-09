import { useState } from 'react'
import { fmtDate, type VulnHistoryPoint } from '../../lib/vulnerabilities'

const RANGES: [string, string, number][] = [
  ['current', 'Current', 3],
  ['week', 'Week', 7],
  ['month', 'Month', 31],
  ['quarter', 'Quarter', 92],
  ['year', 'Year', 366],
]
const RANGE_KEY = 'fe_vuln_trend_range'

interface Series {
  key: keyof VulnHistoryPoint
  label: string
  color: string
  goodDown: boolean
}
const SERIES: Series[] = [
  { key: 'totalOpen', label: 'Open', color: '#2563eb', goodDown: true },
  { key: 'breaches', label: 'SLA breaches', color: '#dc2626', goodDown: true },
  { key: 'remediated', label: 'Remediated', color: '#0891b2', goodDown: false },
]

function rangeDays(r: string): number {
  return RANGES.find((x) => x[0] === r)?.[2] ?? 31
}

function num(p: VulnHistoryPoint, k: keyof VulnHistoryPoint): number {
  const v = p[k]
  return typeof v === 'number' ? v : 0
}

/** Multi-line SVG chart over daily snapshots (shared count axis). */
function LineChart({ points }: { points: VulnHistoryPoint[] }) {
  if (!points || points.length < 2)
    return <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>Not enough data points to plot yet.</div>
  const W = 640
  const H = 190
  const padL = 34
  const padR = 12
  const padT = 10
  const padB = 24
  const innerW = W - padL - padR
  const innerH = H - padT - padB
  const n = points.length
  let max = 1
  for (const p of points) for (const s of SERIES) max = Math.max(max, num(p, s.key))
  const xat = (i: number) => padL + (n === 1 ? innerW / 2 : i * (innerW / (n - 1)))
  const yat = (v: number) => padT + innerH - (v / max) * innerH
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
      {[0, max / 2, max].map((g) => (
        <g key={g}>
          <line x1={padL} y1={yat(g)} x2={W - padR} y2={yat(g)} stroke="var(--hh-border-light)" strokeWidth={1} />
          <text x={padL - 5} y={yat(g) + 3} textAnchor="end" fontSize={9} fill="var(--hh-text-light)">
            {Math.round(g)}
          </text>
        </g>
      ))}
      {SERIES.map((s) => (
        <polyline
          key={s.key}
          fill="none"
          stroke={s.color}
          strokeWidth={2}
          points={points.map((p, i) => `${xat(i).toFixed(1)},${yat(num(p, s.key)).toFixed(1)}`).join(' ')}
        />
      ))}
      <text x={padL} y={H - 7} fontSize={9} fill="var(--hh-text-light)">
        {fmtDate(points[0].date)}
      </text>
      <text x={W - padR} y={H - 7} textAnchor="end" fontSize={9} fill="var(--hh-text-light)">
        {fmtDate(points[n - 1].date)}
      </text>
    </svg>
  )
}

export default function VulnTrends({ history }: { history: VulnHistoryPoint[] }) {
  const [range, setRange] = useState<string>(() => {
    const saved = localStorage.getItem(RANGE_KEY)
    return saved && RANGES.some((r) => r[0] === saved) ? saved : 'month'
  })
  const all = history || []

  if (all.length < 2)
    return (
      <div className="hh-card" style={{ marginTop: 16 }}>
        <div style={{ fontFamily: 'var(--hh-font-accent)', fontSize: 18, fontWeight: 700, marginBottom: 4 }}>
          📈 Vulnerability Trends
        </div>
        <div style={{ fontSize: 13, color: 'var(--hh-text-light)' }}>
          Building history — a snapshot is recorded on each daily sync (retained for one year). Trends appear once there
          are at least two.
        </div>
      </div>
    )

  const cutoff = new Date(Date.now() - rangeDays(range) * 86400000).toISOString().slice(0, 10)
  let hist = all.filter((s) => s.date >= cutoff)
  if (hist.length < 2) hist = all.slice(-2)
  let pts = hist
  const MAX = 60
  if (pts.length > MAX) {
    const b = Math.ceil(pts.length / MAX)
    const o: VulnHistoryPoint[] = []
    for (let i = 0; i < pts.length; i += b) o.push(pts[Math.min(pts.length - 1, i + b - 1)])
    pts = o
  }
  const first = hist[0]
  const last = hist[hist.length - 1]
  const delta = (a: number, b: number) => {
    const d = b - a
    return d === 0 ? '±0' : d > 0 ? '+' + d : '' + d
  }
  const arrow = (a: number, b: number, goodDown: boolean) => {
    const d = b - a
    if (d === 0) return <span style={{ color: 'var(--hh-text-light)' }}>→</span>
    const good = goodDown ? d < 0 : d > 0
    return <span style={{ color: good ? '#15803d' : 'var(--hh-danger)' }}>{d < 0 ? '▼' : '▲'}</span>
  }

  return (
    <div className="hh-card" style={{ marginTop: 16 }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 8,
          marginBottom: 10,
        }}
      >
        <span style={{ fontFamily: 'var(--hh-font-accent)', fontSize: 18, fontWeight: 700 }}>
          📈 Vulnerability Trends
        </span>
        <span style={{ display: 'flex', gap: 4 }}>
          {RANGES.map(([k, lbl]) => (
            <button
              key={k}
              className={`hh-btn hh-btn-sm ${range === k ? 'hh-btn-primary' : ''}`}
              onClick={() => {
                setRange(k)
                try {
                  localStorage.setItem(RANGE_KEY, k)
                } catch {
                  /* ignore */
                }
              }}
            >
              {lbl}
            </button>
          ))}
        </span>
      </div>
      <div style={{ fontSize: 11, color: 'var(--hh-text-light)', marginBottom: 8 }}>
        {hist.length} snapshot{hist.length !== 1 ? 's' : ''} · {fmtDate(first.date)} → {fmtDate(last.date)} · SLA
        compliance now <strong>{last.slaCompliancePct != null ? last.slaCompliancePct : 100}%</strong>{' '}
        {arrow(first.slaCompliancePct || 0, last.slaCompliancePct || 0, false)}
      </div>
      <LineChart points={pts} />
      <div style={{ marginTop: 8 }}>
        {SERIES.map((s) => (
          <span
            key={s.key}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 5, marginRight: 16, fontSize: 12 }}
          >
            <span style={{ width: 14, height: 3, background: s.color, display: 'inline-block', borderRadius: 2 }} />
            {s.label}: <strong>{num(last, s.key)}</strong> {arrow(num(first, s.key), num(last, s.key), s.goodDown)}{' '}
            {delta(num(first, s.key), num(last, s.key))}
          </span>
        ))}
      </div>
    </div>
  )
}
