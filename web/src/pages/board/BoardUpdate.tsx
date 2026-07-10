import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Bar,
  BarChart,
  Cell,
  LabelList,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from 'recharts'
import PageHeader from '../../components/PageHeader'
import { useBlob } from '../../lib/hooks'
import { useToast } from '../../components/ToastProvider'
import {
  applyAutofill,
  barColor,
  chartText,
  computeBoardZscaler,
  exportBoardPptx,
  getBoardData,
  parseChartText,
  setBoardData,
  type BoardData,
  type ChartPair,
  type GenAiBlob,
  type PurviewData,
  type ZscalerData,
} from '../../lib/board'

const NAVY = '#1e2130', FROST = '#2e9bd6', MINT = '#3fb68b'

/* ---------------- preview chart (recharts) ---------------- */

function BoardBarChart({ title, data, accent }: { title: string; data: ChartPair[]; accent: string }) {
  const rows = (data || []).filter((r) => Array.isArray(r) && r[0] != null).map(([label, value]) => ({ label: String(label), value: Number(value) || 0 }))
  if (!rows.length) return null
  const height = Math.max(70, rows.length * 22 + 20)
  return (
    <div style={{ padding: '2px 22px 6px' }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: '#334155', marginBottom: 5 }}>{title}</div>
      <ResponsiveContainer width="100%" height={height}>
        <BarChart layout="vertical" data={rows} margin={{ top: 0, right: 44, bottom: 0, left: 0 }} barCategoryGap={3}>
          <XAxis type="number" hide />
          <YAxis
            type="category"
            dataKey="label"
            width={100}
            tickLine={false}
            axisLine={false}
            tick={{ fontSize: 10, fill: '#475569' }}
          />
          <Bar dataKey="value" radius={[0, 3, 3, 0]} isAnimationActive={false} barSize={11}>
            {rows.map((r) => (
              <Cell key={r.label} fill={barColor(r.label, accent)} />
            ))}
            <LabelList
              dataKey="value"
              position="right"
              formatter={(v) => Number(v ?? 0).toLocaleString()}
              style={{ fontSize: 10, fontWeight: 600, fill: '#334155' }}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

function StatCard({ num, label, sub, accent }: { num: string; label: string; sub: string; accent: string }) {
  return (
    <div style={{ flex: 1, minWidth: 130, textAlign: 'center', padding: '10px 8px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8 }}>
      <div style={{ fontSize: 10, letterSpacing: 0.6, textTransform: 'uppercase', color: '#64748b' }}>{label}</div>
      <div style={{ fontSize: 30, fontWeight: 800, color: accent, lineHeight: 1.15, margin: '2px 0' }}>{num || '—'}</div>
      <div style={{ fontSize: 10, color: '#475569' }}>{sub || ''}</div>
    </div>
  )
}

function SlideHeader({ title, sub, accent }: { title: string; sub: string; accent: string }) {
  return (
    <div style={{ background: NAVY, padding: '16px 22px 12px', borderBottom: `3px solid ${accent}` }}>
      <div style={{ fontSize: 19, fontWeight: 800, color: '#fff' }}>{title}</div>
      <div style={{ fontSize: 12, color: '#cbd5e1', marginTop: 2 }}>{sub}</div>
    </div>
  )
}

const slideWrap: React.CSSProperties = { borderRadius: 10, border: '1px solid var(--hh-border-light, #e2e8f0)', marginBottom: 16, boxShadow: '0 1px 5px rgba(0,0,0,.1)', background: '#fff', overflow: 'hidden' }

function BoardPreview({ d }: { d: BoardData }) {
  const pv = d.purview
  const z = d.zscaler
  return (
    <div>
      {/* Slide 1 — title */}
      <div style={{ ...slideWrap, aspectRatio: '16/9' }}>
        <div style={{ background: NAVY, height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: '0 40px', color: '#fff' }}>
          <div style={{ fontSize: 13, letterSpacing: 3, color: FROST, fontWeight: 700 }}>BOARD OF DIRECTORS BRIEFING</div>
          <div style={{ fontSize: 34, fontWeight: 800, margin: '6px 0' }}>Data Security Program Update</div>
          <div style={{ fontSize: 15, color: '#cbd5e1' }}>{d.subtitle}</div>
          <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 26 }}>{d.period || '[reporting period]'}   •   Prepared by {d.preparedBy}</div>
        </div>
      </div>

      {/* Slide 2 — Purview */}
      <div style={slideWrap}>
        <SlideHeader title="Microsoft Purview — Information Protection" sub={`Sensitivity labeling at scale across the enterprise (${pv.periodLabel})`} accent={FROST} />
        <div style={{ display: 'flex', gap: 10, padding: '14px 22px 8px' }}>
          <StatCard num={pv.totalActivities} label="Total Label Activities" sub="across all workloads" accent={FROST} />
          <StatCard num={pv.autoLabeled} label="Auto-Labeled" sub={pv.autoLabeledPct || 'applied automatically'} accent={FROST} />
          <StatCard num={pv.phiItems} label="PHI Items Labeled" sub="HIPAA-protected data secured" accent="#dc2626" />
          <StatCard num={pv.manualLabeled} label="Manually Labeled" sub="user-labeled items" accent={FROST} />
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <div style={{ flex: 1 }}><BoardBarChart title="Labels Applied (excluding General)" data={pv.chart1} accent={FROST} /></div>
          <div style={{ flex: 1 }}><BoardBarChart title="Coverage by Workload" data={pv.chart2} accent={FROST} /></div>
        </div>
        <div style={{ fontSize: 10, color: '#64748b', fontStyle: 'italic', padding: '8px 22px' }}>Source: {pv.source} · Reporting period: {pv.periodLabel}</div>
      </div>

      {/* Slide 3 — Zscaler */}
      <div style={slideWrap}>
        <SlideHeader title="Zscaler — AI Prompt Inspection & DLP" sub={`Every AI prompt inspected, classified, and enforced at the edge (${z.periodLabel || '[period]'})`} accent={MINT} />
        <div style={{ display: 'flex', gap: 10, padding: '14px 22px 8px' }}>
          <StatCard num={z.promptsInspected} label="AI Prompts Inspected" sub="100% SSL-inspected" accent={MINT} />
          <StatCard num={z.uniqueUsers} label="Unique Users" sub={`across ${z.departments || '—'} departments`} accent={MINT} />
          <StatCard num={z.aiServices} label="AI Services in Use" sub={z.serviceSplit || ''} accent={MINT} />
        </div>
        <div style={{ padding: '2px 22px 4px', fontSize: 11, color: '#334155', lineHeight: 1.5 }}>
          <div><strong style={{ color: '#dc2626' }}>{z.blocked || '—'}</strong> prompts containing sensitive content were blocked and archived for security review.</div>
          <div><strong style={{ color: '#f47e51' }}>{z.piiFlagged || '—'}</strong> prompts flagged as PII — visible to security for risk triage and policy tuning.</div>
        </div>
        <BoardBarChart title="Top Sensitive Categories Detected" data={z.chart3} accent={MINT} />
        {z.note && <div style={{ padding: '4px 22px 0', fontSize: 10, color: '#475569' }}>{z.note}</div>}
        <div style={{ fontSize: 10, color: '#64748b', fontStyle: 'italic', padding: '8px 22px' }}>Source: {z.source} · Reporting period: {z.periodLabel || '[period]'}{z.footnote ? ' · ' + z.footnote : ''}</div>
      </div>
    </div>
  )
}

/* ---------------- form fields ---------------- */

function Field({ label, value, onChange, placeholder, multiline }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; multiline?: boolean }) {
  return (
    <div className="hh-field" style={{ marginBottom: 10 }}>
      <label className="hh-label" style={{ fontSize: 12 }}>{label}</label>
      {multiline ? (
        <textarea className="hh-textarea" style={{ minHeight: 48 }} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input className="hh-input" type="text" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      )}
    </div>
  )
}

function ChartField({ label, help, pairs, onChange, refreshKey }: { label: string; help?: string; pairs: ChartPair[]; onChange: (v: ChartPair[]) => void; refreshKey: number }) {
  return (
    <div className="hh-field" style={{ marginBottom: 10 }}>
      <label className="hh-label" style={{ fontSize: 12 }}>{label}</label>
      {help && <div style={{ fontSize: 11, color: 'var(--hh-text-light)', marginBottom: 4 }}>{help}</div>}
      {/* uncontrolled so partial "Label:" edits don't fight the user; remounts (via key) when autofill replaces the pairs */}
      <textarea
        key={refreshKey}
        className="hh-textarea"
        style={{ minHeight: Math.max(60, pairs.length * 20) }}
        defaultValue={chartText(pairs)}
        placeholder="Label: value (one per line)"
        onChange={(e) => onChange(parseChartText(e.target.value))}
      />
    </div>
  )
}

/* ---------------- page ---------------- */

export default function BoardUpdate() {
  const toast = useToast()
  const [d, setD] = useState<BoardData>(() => getBoardData())
  const [busy, setBusy] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0) // bumped on autofill to remount uncontrolled chart textareas

  // GenAI queue blobs (for auto-fill). Absent (null) is fine — autofill reports "no records".
  const gq = useBlob<GenAiBlob>('genai-audit-queue.json')
  const pa = useBlob<GenAiBlob>('genai-manual-import.json')

  const update = (next: BoardData) => {
    setD(next)
    setBoardData(next)
  }
  const setTop = (key: 'period' | 'subtitle' | 'preparedBy', v: string) => update({ ...d, [key]: v })
  const setPv = (key: keyof PurviewData, v: string) => update({ ...d, purview: { ...d.purview, [key]: v } })
  const setPvChart = (key: 'chart1' | 'chart2', v: ChartPair[]) => update({ ...d, purview: { ...d.purview, [key]: v } })
  const setZ = (key: keyof ZscalerData, v: string) => update({ ...d, zscaler: { ...d.zscaler, [key]: v } })
  const setZChart = (v: ChartPair[]) => update({ ...d, zscaler: { ...d.zscaler, chart3: v } })

  const autofill = () => {
    const records = [...(gq.data?.records || []), ...(pa.data?.records || [])]
    const m = computeBoardZscaler(records)
    update(applyAutofill(d, m))
    setRefreshKey((k) => k + 1)
    toast(
      m.prompts
        ? `Auto-filled Zscaler metrics from ${m.prompts} AI prompt records. Verify against the official Zscaler report; enter Purview figures manually.`
        : 'No Zscaler queue records found yet — sync the GenAI queue or import, then auto-fill. Enter Purview figures manually.',
    )
  }

  const exportPptx = async () => {
    setBusy(true)
    try {
      await exportBoardPptx(d)
      toast('Board deck exported (.pptx)')
    } catch (e) {
      toast('Export failed: ' + (e instanceof Error ? e.message : String(e)))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Executive dashboard"
        title="Board Update"
        sub="The data-security board briefing — Title · Microsoft Purview · Zscaler. Zscaler/AI figures auto-derive from FeatherEdge’s GenAI queue; Purview volumes and chart figures come from the Purview report. Saved to this browser."
      />
      <div className="hh-toolbar" style={{ marginTop: 4 }}>
        <div className="hh-toolbar-group">
          <Link className="hh-btn" to="/reports">← Reports</Link>
        </div>
        <div className="hh-toolbar-group" style={{ marginLeft: 'auto' }}>
          <button className="hh-btn" onClick={autofill}>🔄 Auto-fill from data</button>
          <button className="hh-btn" onClick={() => window.print()}>🖨️ Print</button>
          <button className="hh-btn hh-btn-primary" disabled={busy} onClick={exportPptx}>⬇ Export .pptx</button>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(320px,380px) 1fr', gap: 24, alignItems: 'start' }}>
        <div>
          <div className="hh-card" style={{ marginBottom: 14 }}>
            <div className="hh-card-header"><span className="hh-card-title">Cover</span></div>
            <Field label="Reporting period" value={d.period} placeholder="e.g. May 2026" onChange={(v) => setTop('period', v)} />
            <Field label="Subtitle" value={d.subtitle} placeholder="Microsoft Purview & Zscaler — AI and DLP progress" onChange={(v) => setTop('subtitle', v)} />
            <Field label="Prepared by" value={d.preparedBy} placeholder="Information Security" onChange={(v) => setTop('preparedBy', v)} />
          </div>

          <div className="hh-card" style={{ marginBottom: 14 }}>
            <div className="hh-card-header"><span className="hh-card-title">📘 Microsoft Purview</span></div>
            <p style={{ fontSize: 11, color: 'var(--hh-text-light)', margin: '-4px 0 10px' }}>From the Purview Information Protection report (activity volumes aren’t tracked in-app).</p>
            <Field label="Total label activities" value={d.purview.totalActivities} placeholder="e.g. 46.98K" onChange={(v) => setPv('totalActivities', v)} />
            <Field label="Auto-labeled" value={d.purview.autoLabeled} placeholder="e.g. 35.58K" onChange={(v) => setPv('autoLabeled', v)} />
            <Field label="Auto-labeled sub-text" value={d.purview.autoLabeledPct} placeholder="e.g. 76% applied automatically" onChange={(v) => setPv('autoLabeledPct', v)} />
            <Field label="PHI items labeled" value={d.purview.phiItems} placeholder="e.g. 3,388" onChange={(v) => setPv('phiItems', v)} />
            <Field label="Manually labeled" value={d.purview.manualLabeled} placeholder="e.g. 11.4K" onChange={(v) => setPv('manualLabeled', v)} />
            <Field label="Reporting period label" value={d.purview.periodLabel} placeholder="e.g. last 45 days" onChange={(v) => setPv('periodLabel', v)} />
            <ChartField label="Chart — Labels applied (excluding General)" help="From the Purview report chart. One “Label: value” per line." pairs={d.purview.chart1} refreshKey={refreshKey} onChange={(v) => setPvChart('chart1', v)} />
            <ChartField label="Chart — Coverage by workload" help="One “Workload: count” per line." pairs={d.purview.chart2} refreshKey={refreshKey} onChange={(v) => setPvChart('chart2', v)} />
          </div>

          <div className="hh-card">
            <div className="hh-card-header"><span className="hh-card-title">🤖 Zscaler — AI & DLP</span></div>
            <p style={{ fontSize: 11, color: 'var(--hh-text-light)', margin: '-4px 0 10px' }}>Auto-fill derives these from the GenAI queue; override with official Zscaler report figures as needed.</p>
            <Field label="AI prompts inspected" value={d.zscaler.promptsInspected} placeholder="e.g. 16,463" onChange={(v) => setZ('promptsInspected', v)} />
            <Field label="Unique users" value={d.zscaler.uniqueUsers} placeholder="e.g. 105" onChange={(v) => setZ('uniqueUsers', v)} />
            <Field label="Departments" value={d.zscaler.departments} placeholder="e.g. 18" onChange={(v) => setZ('departments', v)} />
            <Field label="AI services in use" value={d.zscaler.aiServices} placeholder="e.g. 3" onChange={(v) => setZ('aiServices', v)} />
            <Field label="AI service split" value={d.zscaler.serviceSplit} placeholder="e.g. 90% Claude · 10% ChatGPT · <1% Gemini" onChange={(v) => setZ('serviceSplit', v)} />
            <Field label="Prompts blocked" value={d.zscaler.blocked} placeholder="e.g. 31" onChange={(v) => setZ('blocked', v)} />
            <Field label="Prompts flagged as PII" value={d.zscaler.piiFlagged} placeholder="e.g. 590" onChange={(v) => setZ('piiFlagged', v)} />
            <ChartField label="Chart — Top sensitive categories detected" help="Auto-filled from the GenAI queue; edit as needed. One “Category: count” per line." pairs={d.zscaler.chart3} refreshKey={refreshKey} onChange={setZChart} />
            <Field label="Reporting period label" value={d.zscaler.periodLabel} placeholder="e.g. May 1–28, 2026" onChange={(v) => setZ('periodLabel', v)} />
            <Field label="Status / rollout note" value={d.zscaler.note} placeholder="e.g. Phase 2 testing began May 2026…" multiline onChange={(v) => setZ('note', v)} />
            <Field label="Chart footnote" value={d.zscaler.footnote} placeholder="e.g. *Harmful Content reflects auto-classification…" multiline onChange={(v) => setZ('footnote', v)} />
          </div>
        </div>

        <div>
          <BoardPreview d={d} />
        </div>
      </div>
    </>
  )
}
