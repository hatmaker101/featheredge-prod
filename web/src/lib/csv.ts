/** CSV export — ports the legacy downloadCsv (quote-escaped, client-side download). */
export function downloadCsv(filename: string, header: string[], rows: (string | number | null | undefined)[][]) {
  if (!rows.length) return false
  const esc = (v: unknown) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'
  const lines = [header.map(esc).join(',')].concat(rows.map((r) => r.map(esc).join(',')))
  const blob = new Blob([lines.join('\n')], { type: 'text/csv' })
  const url = URL.createObjectURL(blob)
  const el = document.createElement('a')
  el.href = url
  el.download = filename
  el.click()
  URL.revokeObjectURL(url)
  return true
}

/** yyyy-mm-dd stamp for export filenames. */
export const csvDate = () => new Date().toISOString().slice(0, 10)

/** view = current filtered list; all = the full dataset. */
export type ExportScope = 'view' | 'all'

/** CSV import — quote-aware line/file parser, ported from the backend's
 *  api/db/handlers/dlp.js (originally written for the ZCC service-status CSV).
 *  No dependency (e.g. papaparse) needed for a plain CSV like this. */
export function parseCsvLine(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let q = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (q) {
      if (c === '"') {
        if (line[i + 1] === '"') {
          cur += '"'
          i++
        } else q = false
      } else cur += c
    } else if (c === '"') q = true
    else if (c === ',') {
      out.push(cur)
      cur = ''
    } else cur += c
  }
  out.push(cur)
  return out
}

export function parseCsv(text: string): { header: string[]; rows: string[][] } {
  const lines = (text || '').replace(/\r\n/g, '\n').split('\n').filter((l) => l.length)
  if (!lines.length) return { header: [], rows: [] }
  return { header: parseCsvLine(lines[0]), rows: lines.slice(1).map(parseCsvLine) }
}
