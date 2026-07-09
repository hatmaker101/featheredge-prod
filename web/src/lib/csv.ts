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
