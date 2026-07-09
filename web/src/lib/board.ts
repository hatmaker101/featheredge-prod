/**
 * Board Update — data model, localStorage persistence, GenAI-queue autofill, and
 * the .pptx export (native PptxGenJS bar charts). Ports index.html's board-update
 * builder (getBoardData/setBoardData/computeBoardZscaler/exportBoardPptx).
 *
 * Persistence key preserved: `fe_board_update`.
 */
import PptxGenJS from 'pptxgenjs'

export type ChartPair = [string, number]

export interface PurviewData {
  periodLabel: string
  totalActivities: string
  autoLabeled: string
  autoLabeledPct: string
  phiItems: string
  manualLabeled: string
  source: string
  chart1: ChartPair[]
  chart2: ChartPair[]
}
export interface ZscalerData {
  periodLabel: string
  promptsInspected: string
  uniqueUsers: string
  departments: string
  aiServices: string
  blocked: string
  piiFlagged: string
  serviceSplit: string
  note: string
  footnote: string
  source: string
  chart3: ChartPair[]
}
export interface BoardData {
  period: string
  subtitle: string
  preparedBy: string
  purview: PurviewData
  zscaler: ZscalerData
}

export const BOARD_KEY = 'fe_board_update'

export function defaultBoardData(): BoardData {
  return {
    period: 'May 2026',
    subtitle: 'Microsoft Purview & Zscaler — AI and DLP progress',
    preparedBy: 'Information Security',
    purview: {
      periodLabel: 'last 45 days',
      totalActivities: '46.98K',
      autoLabeled: '35.58K',
      autoLabeledPct: '76% applied automatically',
      phiItems: '3,388',
      manualLabeled: '11.4K',
      source: 'Microsoft Purview Information Protection',
      chart1: [['PHI', 3388], ['Confidential', 995], ['Public', 300], ['PII', 212], ['Personal', 143], ['Restricted', 38], ['PHI De-id', 19]],
      chart2: [['Exchange', 31104], ['Endpoint', 15475], ['SharePoint', 444], ['OneDrive', 108], ['Power BI', 93]],
    },
    zscaler: {
      periodLabel: 'May 1–28, 2026',
      promptsInspected: '16,463',
      uniqueUsers: '105',
      departments: '18',
      aiServices: '3',
      blocked: '31',
      piiFlagged: '590',
      serviceSplit: '90% Claude · 10% ChatGPT · <1% Gemini',
      note: 'Zscaler DLP testing phase 2 began May 2026, which includes 13 high-use Claude accounts. Full rollout expected by June 19th.',
      footnote: '*Harmful Content reflects auto-classification of prompts (e.g. security/exploit questions); all are reviewed.',
      source: 'Zscaler Internet Access',
      chart3: [['Source Code', 1677], ['Code Generation', 1266], ['Harmful Content*', 823], ['PII', 590], ['Corporate Finance', 263], ['Corporate Legal', 115]],
    },
  }
}

export function getBoardData(): BoardData {
  const def = defaultBoardData()
  let saved: Partial<BoardData> = {}
  try {
    saved = JSON.parse(localStorage.getItem(BOARD_KEY) || '{}') || {}
  } catch {
    saved = {}
  }
  return {
    ...def,
    ...saved,
    purview: { ...def.purview, ...(saved.purview || {}) },
    zscaler: { ...def.zscaler, ...(saved.zscaler || {}) },
  }
}

export function setBoardData(d: BoardData): void {
  try {
    localStorage.setItem(BOARD_KEY, JSON.stringify(d))
  } catch {
    /* quota / private mode — ignore */
  }
}

/** Parse a "Label: value" textarea back into ChartPair[]. */
export function parseChartText(text: string): ChartPair[] {
  return text
    .split('\n')
    .map((line): ChartPair | null => {
      const i = line.lastIndexOf(':')
      if (i < 0) return null
      const label = line.slice(0, i).trim()
      const num = parseInt(line.slice(i + 1).replace(/[^0-9-]/g, ''), 10)
      return label && !isNaN(num) ? [label, num] : null
    })
    .filter((x): x is ChartPair => x !== null)
}

/** Serialise ChartPair[] to "Label: value" lines for a textarea. */
export function chartText(arr: ChartPair[]): string {
  return (arr || []).filter((r) => Array.isArray(r)).map((r) => `${r[0]}: ${r[1]}`).join('\n')
}

/* ---------------- autofill from the GenAI queue ---------------- */

export interface GenAiRecord {
  userName?: string
  user?: string
  departmentName?: string
  department?: string
  application?: string
  app_name?: string
  promptClassification?: string
  prompt_classification?: string
  dlpEngine?: string | string[]
  dlp_engine?: string
  disposition?: { status?: string }
}
export interface GenAiBlob {
  records?: GenAiRecord[]
}

export interface BoardZscalerMetrics {
  prompts: number
  users: number
  depts: number
  services: number
  split: string
  blocked: number
  pii: number
  categoryPairs: ChartPair[]
}

export function computeBoardZscaler(records: GenAiRecord[]): BoardZscalerMetrics {
  const n = records.map((r) => ({
    user: r.userName || r.user || '',
    dept: r.departmentName || r.department || '',
    app: r.application || r.app_name || '',
    cls: r.promptClassification || r.prompt_classification || '',
    dlp: Array.isArray(r.dlpEngine) ? r.dlpEngine.join(',') : r.dlpEngine || r.dlp_engine || '',
    status: (r.disposition && r.disposition.status) || '',
  }))
  const uniq = (arr: string[]) => new Set(arr.filter(Boolean)).size
  const apps: Record<string, number> = {}
  n.forEach((x) => { if (x.app) apps[x.app] = (apps[x.app] || 0) + 1 })
  const total = n.length || 1
  const split = Object.entries(apps)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([k, v]) => { const pct = Math.round((v / total) * 100); return `${pct < 1 ? '<1' : pct}% ${k}` })
    .join(' · ')
  const cats: Record<string, number> = {}
  n.forEach((x) => { if (x.cls) cats[x.cls] = (cats[x.cls] || 0) + 1 })
  const categoryPairs = Object.entries(cats).sort((a, b) => b[1] - a[1]).slice(0, 6) as ChartPair[]
  return {
    prompts: n.length,
    users: uniq(n.map((x) => x.user)),
    depts: uniq(n.map((x) => x.dept)),
    services: Object.keys(apps).length,
    split,
    blocked: n.filter((x) => x.status === 'flagged' || x.status === 'escalated').length,
    pii: n.filter((x) => /pii|personal/i.test(x.cls) || /pii/i.test(x.dlp)).length,
    categoryPairs,
  }
}

/** Merge computed Zscaler metrics into board data (returns a new object). */
export function applyAutofill(d: BoardData, m: BoardZscalerMetrics): BoardData {
  const z: ZscalerData = {
    ...d.zscaler,
    promptsInspected: String(m.prompts),
    uniqueUsers: String(m.users),
    departments: String(m.depts),
    aiServices: String(m.services),
    blocked: String(m.blocked),
    piiFlagged: String(m.pii),
  }
  if (m.split) z.serviceSplit = m.split
  if (m.categoryPairs && m.categoryPairs.length) z.chart3 = m.categoryPairs
  return { ...d, zscaler: z }
}

/* ---------------- preview colour helper ---------------- */

/** Per-bar colour: PHI/Harmful red, PII coral, else accent — matches the legacy boardChart. */
export function barColor(label: string, accent: string): string {
  if (/phi\b|harmful/i.test(label)) return '#dc2626'
  if (/pii/i.test(label)) return '#f47e51'
  return accent
}

/* ---------------- .pptx export ---------------- */

// pptxgenjs types are loose around addText rich-text + chart opts; keep local casts minimal.
type Slide = ReturnType<PptxGenJS['addSlide']>

export function exportBoardPptx(d: BoardData): Promise<string> {
  const pptx = new PptxGenJS()
  pptx.defineLayout({ name: 'HHWIDE', width: 13.333, height: 7.5 })
  pptx.layout = 'HHWIDE'
  const NAVY = '1E2130', FROST = '2E9BD6', MINT = '3FB68B', SLATE = '64748B', WHITE = 'FFFFFF', LIGHT = 'CBD5E1'

  const header = (s: Slide, title: string, sub: string, accent: string) => {
    s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 13.333, h: 1.2, fill: { color: NAVY } })
    s.addShape(pptx.ShapeType.rect, { x: 0, y: 1.2, w: 13.333, h: 0.06, fill: { color: accent } })
    s.addText(title, { x: 0.7, y: 0.22, w: 12, h: 0.55, fontSize: 24, bold: true, color: WHITE })
    s.addText(sub, { x: 0.7, y: 0.78, w: 12, h: 0.35, fontSize: 13, color: LIGHT })
  }

  const statRow = (s: Slide, stats: Array<[string, string, string, string?]>, accent: string) => {
    const n = stats.length, gap = 0.3, margin = 0.7, totalW = 13.333 - 2 * margin, w = (totalW - (n - 1) * gap) / n, y = 1.55
    stats.forEach((st, i) => {
      const x = margin + i * (w + gap)
      s.addShape(pptx.ShapeType.roundRect, { x, y, w, h: 1.6, fill: { color: 'F8FAFC' }, line: { color: 'E2E8F0', width: 1 }, rectRadius: 0.08 })
      s.addText((st[1] || '').toUpperCase(), { x, y: y + 0.14, w, h: 0.3, fontSize: 10, color: SLATE, align: 'center', charSpacing: 1 })
      s.addText(String(st[0] || '—'), { x, y: y + 0.44, w, h: 0.65, fontSize: 28, bold: true, color: st[3] || accent, align: 'center' })
      s.addText(st[2] || '', { x, y: y + 1.14, w, h: 0.4, fontSize: 9, color: '475569', align: 'center', valign: 'top' })
    })
  }

  const barChart = (s: Slide, title: string, data: ChartPair[], color: string, x: number, y: number, w: number, h: number) => {
    const rows = (data || []).filter((r) => Array.isArray(r) && r[0] != null)
    if (!rows.length) return
    s.addText(title, { x, y: y - 0.32, w, h: 0.3, fontSize: 11, bold: true, color: '334155' })
    s.addChart(
      pptx.ChartType.bar,
      [{ name: title, labels: rows.map((r) => String(r[0])), values: rows.map((r) => Number(r[1]) || 0) }],
      {
        x, y, w, h, barDir: 'bar', chartColors: [color], showLegend: false, showTitle: false,
        showValue: true, dataLabelColor: '334155', dataLabelFontSize: 7, dataLabelPosition: 'outEnd',
        catAxisLabelFontSize: 8, catAxisLabelColor: '475569', valAxisHidden: true, catAxisOrientation: 'maxMin' as 'minMax', barGapWidthPct: 40,
      },
    )
  }

  // Slide 1 — title
  let s = pptx.addSlide()
  s.background = { color: NAVY }
  s.addText('BOARD OF DIRECTORS BRIEFING', { x: 0.7, y: 2.0, w: 12, h: 0.4, fontSize: 16, color: FROST, bold: true, charSpacing: 3 })
  s.addText('Data Security Program Update', { x: 0.7, y: 2.5, w: 12, h: 1.0, fontSize: 40, color: WHITE, bold: true })
  s.addText(d.subtitle || '', { x: 0.7, y: 3.7, w: 12, h: 0.6, fontSize: 18, color: LIGHT })
  s.addText(`${d.period || ''}   •   Prepared by ${d.preparedBy || 'Information Security'}`, { x: 0.7, y: 6.4, w: 12, h: 0.4, fontSize: 12, color: '94A3B8' })

  // Slide 2 — Purview
  const pv = d.purview
  s = pptx.addSlide()
  s.background = { color: WHITE }
  header(s, 'Microsoft Purview — Information Protection', 'Sensitivity labeling at scale across the enterprise', FROST)
  statRow(s, [
    [pv.totalActivities, 'Total Label Activities', 'across all workloads'],
    [pv.autoLabeled, 'Auto-Labeled', pv.autoLabeledPct || 'applied automatically'],
    [pv.phiItems, 'PHI Items Labeled', 'HIPAA-protected data secured', 'DC2626'],
    [pv.manualLabeled, 'Manually Labeled', 'user-labeled items'],
  ], FROST)
  barChart(s, 'Labels Applied (excluding General)', pv.chart1, FROST, 0.7, 4.05, 6.0, 2.7)
  barChart(s, 'Coverage by Workload', pv.chart2, FROST, 7.0, 4.05, 5.6, 2.7)
  s.addText(`Source: ${pv.source} · Reporting period: ${pv.periodLabel}`, { x: 0.7, y: 7.05, w: 12, h: 0.3, fontSize: 9, color: SLATE, italic: true })

  // Slide 3 — Zscaler
  const z = d.zscaler
  s = pptx.addSlide()
  s.background = { color: WHITE }
  header(s, 'Zscaler — AI Prompt Inspection & DLP', 'Every AI prompt inspected, classified, and enforced at the edge', MINT)
  statRow(s, [
    [z.promptsInspected, 'AI Prompts Inspected', '100% SSL-inspected'],
    [z.uniqueUsers, 'Unique Users', `across ${z.departments || '—'} departments`],
    [z.aiServices, 'AI Services in Use', z.serviceSplit || ''],
  ], MINT)
  s.addText(
    [
      { text: `${z.blocked || '—'}  `, options: { bold: true, color: 'DC2626', fontSize: 18 } },
      { text: 'prompts containing sensitive content were blocked and archived for security review.', options: { fontSize: 12, color: SLATE } },
    ],
    { x: 0.7, y: 3.5, w: 12, h: 0.4 },
  )
  s.addText(
    [
      { text: `${z.piiFlagged || '—'}  `, options: { bold: true, color: 'F47E51', fontSize: 18 } },
      { text: 'prompts flagged as PII — visible to security for risk triage and policy tuning.', options: { fontSize: 12, color: SLATE } },
    ],
    { x: 0.7, y: 3.95, w: 12, h: 0.4 },
  )
  barChart(s, 'Top Sensitive Categories Detected', z.chart3, MINT, 0.7, 4.9, 7.3, 1.85)
  if (z.note) s.addText(z.note, { x: 8.2, y: 4.9, w: 4.4, h: 1.8, fontSize: 11, color: '475569', valign: 'top' })
  s.addText(`Source: ${z.source} · Reporting period: ${z.periodLabel || ''}${z.footnote ? ' · ' + z.footnote : ''}`, { x: 0.7, y: 7.05, w: 12, h: 0.3, fontSize: 9, color: SLATE, italic: true })

  const fname = `HH_Board_Update_DataSecurity_${(d.period || new Date().toISOString().slice(0, 10)).replace(/[^\w]+/g, '_')}.pptx`
  return pptx.writeFile({ fileName: fname }).then(() => fname)
}
