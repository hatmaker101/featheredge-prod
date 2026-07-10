import { useState } from 'react'
import { Link } from 'react-router-dom'
import PageHeader from '../../components/PageHeader'
import { useBlob } from '../../lib/hooks'
import { useCurrentUser } from '../../lib/auth'
import { useToast } from '../../components/ToastProvider'
import {
  REPORT_TYPES,
  REPORT_PREVIEW,
  buildReport,
  type FData,
  type IData,
} from '../../lib/reports'
import './reports.css'

const now0 = new Date()
const YEARS: number[] = []
for (let y = now0.getFullYear() - 2; y <= now0.getFullYear() + 1; y++) YEARS.push(y)

type Format = 'pdf' | 'pptx' | 'csv'

function fwColor(fw: string): [string, string] {
  if (/HIPAA|§164/i.test(fw)) return ['var(--hh-mint-100)', 'var(--hh-mint-ink)']
  if (/SOC 2|CC\d/i.test(fw)) return ['var(--hh-violet-100)', 'var(--hh-violet-ink)']
  return ['var(--hh-frost-100)', 'var(--hh-frost-ink)']
}

function printReport() {
  document.body.classList.add('fe-printing')
  setTimeout(() => {
    window.print()
    setTimeout(() => document.body.classList.remove('fe-printing'), 500)
  }, 50)
}

export default function Reports() {
  const fw = useBlob<FData>('firewall-data.json')
  const id = useBlob<IData>('identity-data.json')
  const user = useCurrentUser()
  const toast = useToast()

  const [reportType, setReportType] = useState('quarterly')
  const [year, setYear] = useState(now0.getFullYear())
  const [quarter, setQuarter] = useState(Math.floor(now0.getMonth() / 3) + 1)
  const [format, setFormat] = useState<Format>('pdf')

  // safeLoad 3-state — check isError before isPending. Identity feeds SOC2/HIPAA/
  // Identity reports, so a transient identity error must NOT silently render as
  // "no identity data" on a compliance document — treat it as an error too.
  if (fw.isError || id.isError)
    return (
      <div className="hh-state">
        <p>Couldn’t load report data (temporary). Your data is safe — refresh to retry.</p>
      </div>
    )
  if (fw.isPending || id.isPending)
    return (
      <div className="hh-state">
        <div className="hh-spinner" />
        <span>Loading report data…</span>
      </div>
    )

  const data: FData = {
    rules: fw.data?.rules || [],
    findings: fw.data?.findings || [],
    changes: fw.data?.changes || [],
    reviews: fw.data?.reviews || [],
  }
  const idData: IData = id.data || {}
  const userEmail = user.data?.email || ''

  const rt = REPORT_TYPES.find((r) => r.id === reportType) || REPORT_TYPES[0]
  const needsDateRange = rt.dateRange !== false

  // Cheap to rebuild — this page has no free-text inputs, only select changes.
  const reportHtml = buildReport(reportType, year, quarter, new Date(), { data, idData, userEmail })

  const generate = () => {
    if (format === 'pdf') setTimeout(printReport, 80)
    else if (format === 'pptx') toast('PPTX export is available from the Board Update pack (Exec Dashboard).')
    else if (format === 'csv') toast('CSV export is available via Export on each product page.')
  }

  const pv = REPORT_PREVIEW[reportType] || { summary: rt.desc, sections: [] }
  const period = needsDateRange ? `${year} · Q${quarter}` : 'Current-state snapshot'

  return (
    <>
      <div className="fe-no-print">
        <PageHeader
          eyebrow="Compliance"
          title="Reports"
          sub="Build SOC 2 / HIPAA evidence and board materials — preview, then export to PDF, PPTX or CSV."
        />

        {/* One-click packs */}
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 18 }}>
          <button className="hh-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '10px 14px', borderRadius: 10 }} onClick={() => setReportType('quarterly')}>📋 Quarterly audit</button>
          <button className="hh-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '10px 14px', borderRadius: 10 }} onClick={() => setReportType('soc2')}>🔐 SOC 2 attestation</button>
          <button className="hh-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '10px 14px', borderRadius: 10 }} onClick={() => setReportType('identity')}>👥 Access review</button>
          <Link className="hh-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '10px 14px', borderRadius: 10 }} to="/board">📊 Board update</Link>
        </div>

        <div className="fe-reports-grid" style={{ display: 'grid', gridTemplateColumns: '1.1fr 1fr', gap: 16, alignItems: 'start', marginBottom: 18 }}>
          <div className="hh-card">
            <div className="hh-card-header"><span className="hh-card-title">Report type</span></div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 18 }}>
              {REPORT_TYPES.map((t) => (
                <button
                  key={t.id}
                  className={`fe-report-type-card${t.id === reportType ? ' active' : ''}`}
                  onClick={() => setReportType(t.id)}
                >
                  <div className="fe-report-type-card-title">{t.icon} {t.title}</div>
                  <div className="fe-report-type-card-desc">{t.desc}</div>
                  <div className="fe-report-type-card-badges">
                    {t.frameworks.map((f) => (
                      <span key={f} className="fe-report-framework-badge">{f}</span>
                    ))}
                  </div>
                </button>
              ))}
            </div>

            <div className="hh-card-header" style={{ borderTop: '1px solid var(--hh-border-light)', paddingTop: 14 }}>
              <span className="hh-card-title">Parameters</span>
            </div>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
              {needsDateRange ? (
                <div>
                  <label className="hh-label">Period</label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <select className="hh-select" style={{ width: 130 }} value={quarter} onChange={(e) => setQuarter(Number(e.target.value))}>
                      <option value={1}>Q1 (Jan–Mar)</option>
                      <option value={2}>Q2 (Apr–Jun)</option>
                      <option value={3}>Q3 (Jul–Sep)</option>
                      <option value={4}>Q4 (Oct–Dec)</option>
                    </select>
                    <select className="hh-select" style={{ width: 100 }} value={year} onChange={(e) => setYear(Number(e.target.value))}>
                      {YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
                    </select>
                  </div>
                </div>
              ) : (
                <div style={{ fontSize: 13, color: 'var(--hh-text-light)', alignSelf: 'flex-end', paddingBottom: 8 }}>
                  Current-state snapshot — no period.
                </div>
              )}
              <div>
                <label className="hh-label">Format</label>
                <select className="hh-select" style={{ width: 100 }} value={format} onChange={(e) => setFormat(e.target.value as Format)}>
                  <option value="pdf">PDF</option>
                  <option value="pptx">PPTX</option>
                  <option value="csv">CSV</option>
                </select>
              </div>
              <button className="hh-btn hh-btn-primary" onClick={generate}>Generate report</button>
            </div>
          </div>

          <div>
            <div className="hh-card-header" style={{ padding: '0 2px 10px' }}><span className="hh-card-title">Preview</span></div>
            <div style={{ background: 'var(--surface-2)', border: '1px solid var(--hh-border)', borderRadius: 14, padding: 20 }}>
              <div style={{ background: 'var(--hh-white)', border: '1px solid var(--hh-border)', borderRadius: 8, boxShadow: 'var(--hh-shadow-sm)', padding: '22px 24px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
                  <img src="assets/featheredge-logo.png" alt="" onError={(e) => ((e.target as HTMLImageElement).style.display = 'none')} style={{ height: 20, width: 'auto' }} />
                  <span style={{ fontFamily: 'var(--hh-font-accent)', fontSize: 15, fontWeight: 700, color: 'var(--hh-dark)' }}>FeatherEdge</span>
                </div>
                <div style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 10, fontWeight: 600, letterSpacing: 2, textTransform: 'uppercase', color: 'var(--hh-coral)' }}>Compliance evidence</div>
                <h2 style={{ margin: '4px 0 8px', fontFamily: 'var(--hh-font-accent)', fontSize: 22, fontWeight: 700, color: 'var(--hh-dark)', lineHeight: 1.2 }}>{rt.title}</h2>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
                  {rt.frameworks.map((f) => {
                    const [bg, ink] = fwColor(f)
                    return <span key={f} style={{ background: bg, color: ink, fontFamily: 'var(--hh-font-heading)', fontSize: 10, fontWeight: 600, padding: '2px 8px', borderRadius: 6 }}>{f}</span>
                  })}
                </div>
                <div style={{ fontFamily: 'var(--hh-font-body)', fontSize: 12, color: 'var(--hh-text-light)' }}>{period} · generated by {userEmail || '—'}</div>
                <p style={{ fontFamily: 'var(--hh-font-body)', fontSize: 13, color: 'var(--hh-text)', margin: '12px 0', lineHeight: 1.5 }}>{pv.summary}</p>
                {pv.sections.length > 0 && (
                  <>
                    <div style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 11, fontWeight: 600, letterSpacing: 1, textTransform: 'uppercase', color: 'var(--hh-mid)', marginBottom: 6 }}>Contents</div>
                    <ol style={{ margin: 0, paddingLeft: 20, fontFamily: 'var(--hh-font-body)', fontSize: 13, color: 'var(--hh-text)', lineHeight: 1.7 }}>
                      {pv.sections.map((s) => <li key={s}>{s}</li>)}
                    </ol>
                  </>
                )}
                <div style={{ marginTop: 16, borderTop: '2px solid var(--hh-frost)', paddingTop: 8, fontFamily: 'var(--hh-font-body)', fontSize: 10, color: 'var(--hh-mid)' }}>
                  Confidential — Hummingbird Healthcare · generated from the FeatherEdge audit workflow.
                </div>
              </div>
            </div>
            <div className="hh-card" style={{ marginTop: 16 }}>
              <div className="hh-card-header"><span className="hh-card-title">Recent reports</span></div>
              <div style={{ fontSize: 13, color: 'var(--hh-text-light)' }}>Generated reports aren’t tracked yet — generate one and use Print / Save as PDF.</div>
            </div>
          </div>
        </div>

        <div className="hh-card" style={{ marginBottom: 8 }}>
          <div className="hh-card-header">
            <span className="hh-card-title">🗓️ Scheduled Reports</span>
            <button className="hh-btn hh-btn-sm" disabled title="Automated scheduling is coming soon" style={{ opacity: 0.55, cursor: 'not-allowed' }}>+ New schedule</button>
          </div>
          <div className="hh-state" style={{ padding: 20 }}>
            <span>No scheduled reports yet. Automated recurring delivery is coming soon — for now, generate and print/save on demand above.</span>
          </div>
        </div>
      </div>

      {/* The full report body — dangerouslySetInnerHTML mirrors the legacy string-templated report. Data is app-owned + escapeHtml'd in reports.ts. */}
      <div className="fe-report" dangerouslySetInnerHTML={{ __html: reportHtml }} />
    </>
  )
}
