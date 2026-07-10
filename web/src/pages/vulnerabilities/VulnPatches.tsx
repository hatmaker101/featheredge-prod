import { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import PageHeader from '../../components/PageHeader'
import SearchBox from '../../components/ui/SearchBox'
import ExportMenu from '../../components/ui/ExportMenu'
import { blobKey } from '../../lib/hooks'
import { callAction } from '../../lib/api'
import {
  DEFAULT_PATCH_FILTER,
  PATCH_BLOB,
  exportPatchCsv,
  filterPatches,
  usePatchData,
  type PatchFilter,
} from '../../lib/patch'
import { fmtDate, fmtDateTime, sevBadgeClass } from '../../lib/vulnerabilities'
import { useVuln } from './vulnStore'

function SortHeader({
  label,
  col,
  filter,
  onSort,
}: {
  label: string
  col: string
  filter: PatchFilter
  onSort: (c: string) => void
}) {
  const arrow = filter.sort === col ? (filter.dir === 1 ? ' ▲' : ' ▼') : ''
  return (
    <th style={{ cursor: 'pointer', userSelect: 'none' }} onClick={() => onSort(col)}>
      {label}
      {arrow}
    </th>
  )
}

export default function VulnPatches() {
  const { toast } = useVuln()
  const q = usePatchData()
  const qc = useQueryClient()
  const [filter, setFilter] = useState<PatchFilter>(DEFAULT_PATCH_FILTER)
  const [syncing, setSyncing] = useState(false)

  const data = q.data
  const rows = useMemo(() => (data ? filterPatches(data, filter) : []), [data, filter])

  if (q.isError)
    return (
      <div className="hh-state">
        <p>Couldn’t load patch data (temporary). Your data is safe — refresh to retry.</p>
      </div>
    )
  if (q.isPending || !data)
    return (
      <div className="hh-state">
        <div className="hh-spinner" />
        <span>Loading patch data…</span>
      </div>
    )

  const all = data.patches
  const last = data.syncHistory.length ? data.syncHistory[data.syncHistory.length - 1] : null

  const sort = (col: string) =>
    setFilter((f) =>
      f.sort === col
        ? { ...f, dir: (f.dir * -1) as 1 | -1 }
        : { ...f, sort: col, dir: col === 'title' || col === 'status' ? 1 : -1 },
    )

  const sync = async () => {
    setSyncing(true)
    toast('Syncing Tanium patch compliance…')
    try {
      const r = await callAction<Record<string, number | boolean>>('tanium-patch-sync')
      await qc.invalidateQueries({ queryKey: blobKey(PATCH_BLOB) })
      toast(`Patches synced: ${r.fetched} patch(es)${r.errors ? ` · ${r.errors} error(s)` : ''}${r.deferred ? ' (partial)' : ''}.`)
    } catch (e) {
      toast('Patch sync failed — ' + (e as Error).message)
    } finally {
      setSyncing(false)
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Exposure management"
        title="Patch Compliance"
        sub={`Missing/applicable patches from Tanium, aggregated per patch with the number of endpoints missing it. ${
          last
            ? `Last synced ${fmtDateTime(last.runAt)}${last.errors ? ` · ⚠ ${last.errors} error(s)` : ''}${
                last.deferred ? ' · partial (kept prior)' : ''
              }.`
            : 'Not synced yet.'
        }`}
      />

      <div className="hh-toolbar">
        <div className="hh-toolbar-group">
          <span className="hh-badge hh-badge-neutral">{all.length} missing patch(es)</span>
        </div>
        <div className="hh-toolbar-group">
          <button className="hh-btn hh-btn-primary" disabled={syncing} onClick={() => void sync()}>
            {syncing ? '⏳ Syncing…' : '🔄 Sync Patches'}
          </button>
          <ExportMenu viewCount={rows.length} allCount={all.length} onExport={(scope) => exportPatchCsv(scope, all, rows)} />
          <SearchBox
            value={filter.search}
            placeholder="Search patch / KB / CVE…"
            width={200}
            onSubmit={(v) => setFilter((f) => ({ ...f, search: v }))}
          />
          <select
            className="hh-select"
            style={{ width: 160 }}
            value={filter.severity}
            onChange={(e) => setFilter((f) => ({ ...f, severity: e.target.value }))}
          >
            <option value="">All severities</option>
            {['Critical', 'High', 'Medium', 'Low', 'Informational'].map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
        </div>
      </div>

      {all.length === 0 ? (
        <div className="hh-card">
          No patch data yet. Click <strong>Sync Patches</strong> (needs <code>TANIUM_PATCH_QUERY</code>/connection).
        </div>
      ) : rows.length === 0 ? (
        <div className="hh-card">No patches match the filter.</div>
      ) : (
        <div className="hh-card" style={{ padding: 0 }}>
          <div style={{ overflowX: 'auto' }}>
            <table className="hh-table" style={{ fontSize: 12 }}>
              <thead>
                <tr>
                  <SortHeader label="Patch" col="title" filter={filter} onSort={sort} />
                  <SortHeader label="Severity" col="severity" filter={filter} onSort={sort} />
                  <th>Classification</th>
                  <SortHeader label="Status" col="status" filter={filter} onSort={sort} />
                  <SortHeader label="Missing on" col="affectedHostCount" filter={filter} onSort={sort} />
                  <th>Hosts</th>
                  <SortHeader label="Released" col="releaseDate" filter={filter} onSort={sort} />
                  <th>CVEs</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.patchId}>
                    <td>
                      <strong>{p.patchId || ''}</strong>
                      {p.title && p.title !== p.patchId && (
                        <div style={{ color: 'var(--hh-text-light)', maxWidth: 300 }}>{p.title.slice(0, 120)}</div>
                      )}
                      {p.product && <div style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>{p.product}</div>}
                    </td>
                    <td>
                      <span className={`hh-badge ${sevBadgeClass(p.severity)}`}>{p.severity || '—'}</span>
                    </td>
                    <td>{p.classification || '—'}</td>
                    <td>{p.status || '—'}</td>
                    <td>{p.affectedHostCount || 0}</td>
                    <td style={{ fontSize: 11, color: 'var(--hh-text-light)', maxWidth: 240, wordBreak: 'break-word' }}>
                      {(p.sampleHosts || []).length
                        ? (p.sampleHosts || []).slice(0, 10).join(', ') +
                          ((p.affectedHostCount || 0) > Math.min(10, (p.sampleHosts || []).length) ? ' …' : '')
                        : '—'}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>{p.releaseDate ? fmtDate(p.releaseDate) : '—'}</td>
                    <td style={{ fontSize: 11 }}>
                      {(p.cves || []).slice(0, 4).join(', ')}
                      {(p.cves || []).length > 4 ? ` +${(p.cves || []).length - 4}` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  )
}
