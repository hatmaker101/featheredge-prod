import { useMemo, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import Kpi from '../../components/Kpi'
import VantaPushCard from '../../components/ui/VantaPushCard'
import { blobKey, recordsKey } from '../../lib/hooks'
import { callAction } from '../../lib/api'
import {
  DEFAULT_VULN_FILTER,
  VULN_META_ID,
  VULN_RECORD_TYPE,
  cvssColor,
  exportVulnCsv,
  fmtDate,
  filterVulns,
  noteCount,
  pendingLabel,
  sevMeta,
  slaBadge,
  urgencyCmp,
  vulnIsOpen,
  vulnSla,
  withKev,
  type Severity,
  type Vuln,
  type VulnFilter,
} from '../../lib/vulnerabilities'
import { useVuln } from './vulnStore'
import { ExcludeButton } from './VulnControls'
import { StatusSelect, AssigneeSelect } from './VulnControls'
import './vuln.css'

const PAGE_SIZE = 60
const SEV_ORDER: Severity[] = ['Critical', 'High', 'Medium', 'Low', 'Informational']

export default function VulnList() {
  const q = useVuln()
  const qc = useQueryClient()
  const loc = useLocation()
  const initialFilter = (loc.state as { filter?: Partial<VulnFilter> } | null)?.filter
  const [filter, setFilter] = useState<VulnFilter>({ ...DEFAULT_VULN_FILTER, ...initialFilter })
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [search, setSearch] = useState(filter.search)
  const [syncing, setSyncing] = useState(false)

  const patch = (p: Partial<VulnFilter>) => {
    setFilter((f) => ({ ...f, ...p }))
    setLimit(PAGE_SIZE)
  }

  const data = q.data
  const kev = q.kev
  const config = data?.config

  const rows = useMemo(() => {
    if (!data) return []
    // Triage exposes only an Overdue (breach) toggle — normalize any other sla state.
    const f = { ...filter, sla: filter.sla === 'breach' ? 'breach' : '' }
    return filterVulns(data, f, kev)
  }, [data, filter, kev])

  if (q.isError)
    return (
      <div className="hh-state">
        <p>Couldn’t load vulnerability data (temporary). Your data is safe — refresh to retry.</p>
      </div>
    )
  if (q.isPending || !data || !config)
    return (
      <div className="hh-state">
        <div className="hh-spinner" />
        <span>Loading vulnerability data…</span>
      </div>
    )

  const allVulns = data.vulns.map((v) => withKev(v, kev))
  const open = allVulns.filter(vulnIsOpen)
  const tiles = {
    open: open.length,
    critical: open.filter((v) => v.severity === 'Critical').length,
    exploited: open.filter((v) => v.kev).length,
    overdue: open.filter((v) => vulnSla(v, config).state === 'breach').length,
    unassigned: open.filter((v) => !v.assigned).length,
  }
  const uniqueCves = new Set(data.vulns.map((v) => v.cveId)).size

  const groups = SEV_ORDER.map((sev) => ({
    sev,
    items: rows.filter((v) => v.severity === sev).sort((a, b) => urgencyCmp(a, b, config)),
  })).filter((g) => g.items.length)
  const fullCount: Record<string, number> = {}
  groups.forEach((g) => (fullCount[g.sev] = g.items.length))
  const ordered = groups.flatMap((g) => g.items)
  const visible = ordered.slice(0, limit)
  const remaining = ordered.length - visible.length
  const visGroups = SEV_ORDER.map((sev) => ({ sev, items: visible.filter((v) => v.severity === sev) })).filter(
    (g) => g.items.length,
  )

  const sync = async () => {
    setSyncing(true)
    q.toast('Syncing Tanium vulnerabilities…')
    try {
      const r = await callAction<Record<string, number | boolean>>('tanium-sync')
      await qc.invalidateQueries({ queryKey: recordsKey(VULN_RECORD_TYPE) })
      await qc.invalidateQueries({ queryKey: blobKey(`${VULN_META_ID}.json`) })
      const parts = [`${r.fetched} fetched`]
      if (r.added) parts.push(`${r.added} new`)
      if (r.remediated) parts.push(`${r.remediated} Tanium-resolved`)
      if (r.kevExploited) parts.push(`🚨 ${r.kevExploited} exploited (KEV)`)
      if (r.breaches) parts.push(`⚠ ${r.breaches} breach`)
      q.toast('Vulnerabilities synced: ' + parts.join(', ') + (r.deferred ? ' (partial — deferred)' : ''))
    } catch (e) {
      q.toast('Tanium sync failed — ' + (e as Error).message)
    } finally {
      setSyncing(false)
    }
  }

  const pill = (label: string, on: boolean, onClick: () => void, danger?: boolean) => (
    <button
      className="fe-vuln-pill"
      onClick={onClick}
      style={{
        borderColor: on ? (danger ? 'var(--hh-danger-bd)' : 'var(--hh-frost)') : 'var(--hh-border)',
        background: on ? (danger ? 'var(--hh-danger-bg)' : 'var(--hh-frost-100)') : 'var(--surface)',
        color: on ? (danger ? 'var(--hh-danger-ink)' : 'var(--hh-frost-ink)') : 'var(--hh-text-light)',
      }}
    >
      {label}
    </button>
  )

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <div
            style={{
              fontFamily: 'var(--hh-font-heading)',
              fontSize: 10,
              fontWeight: 600,
              letterSpacing: 2,
              textTransform: 'uppercase',
              color: 'var(--hh-coral)',
              marginBottom: 5,
            }}
          >
            Exposure management
          </div>
          <h1 style={{ margin: 0, fontFamily: 'var(--hh-font-accent)', fontSize: 28, fontWeight: 700, color: 'var(--hh-dark)' }}>
            Vulnerability triage
          </h1>
          <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--hh-text-light)' }}>
            {uniqueCves.toLocaleString()} unique CVE{uniqueCves === 1 ? '' : 's'} · {rows.length.toLocaleString()} shown
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            className="hh-btn"
            onClick={() => exportVulnCsv('all', data.vulns, rows, data)}
            title="Export all CVEs to CSV"
          >
            ⬇️ Export CSV
          </button>
          <button className="hh-btn hh-btn-primary" disabled={syncing} onClick={() => void sync()}>
            {syncing ? '⏳ Syncing…' : '🔄 Sync Tanium'}
          </button>
        </div>
      </div>

      <div className="fe-vuln-tiles">
        <Kpi label="Total open" value={tiles.open.toLocaleString()} accent="var(--hh-frost)" />
        <Kpi label="Critical" value={tiles.critical.toLocaleString()} accent="var(--hh-danger-strong)" numColor="var(--hh-danger-ink)" />
        <Kpi label="🚨 Exploited (KEV)" value={tiles.exploited.toLocaleString()} accent="var(--hh-danger-strong)" numColor="var(--hh-danger-ink)" />
        <Kpi label="SLA overdue" value={tiles.overdue.toLocaleString()} accent="var(--hh-coral)" numColor="var(--hh-coral-ink)" />
        <Kpi label="Unassigned" value={tiles.unassigned.toLocaleString()} accent="var(--hh-violet)" numColor="var(--hh-violet-ink)" />
      </div>

      <VantaPushCard
        type="vulnerabilities"
        description="Uploads a timestamped CSV of tracked CVEs with severity, status, assignee and review state as audit evidence."
        document="Vulnerability Management Review"
      />

      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <input
          type="search"
          className="hh-input"
          value={search}
          placeholder="Search all CVEs by ID, title, or product…"
          style={{ flex: 1, minWidth: 220, maxWidth: 460 }}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') patch({ search: search.trim() })
          }}
        />
        <button className="hh-btn" onClick={() => patch({ search: search.trim() })}>
          🔍 Search
        </button>
        {filter.search && (
          <>
            <button
              className="hh-btn"
              onClick={() => {
                setSearch('')
                patch({ search: '' })
              }}
            >
              ✕ Clear
            </button>
            <span style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>
              {rows.length.toLocaleString()} match{rows.length === 1 ? '' : 'es'} for “{filter.search}”
            </span>
          </>
        )}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {pill('All', !filter.severity, () => patch({ severity: '' }))}
          {(['Critical', 'High', 'Medium', 'Low'] as const).map((s) =>
            pill(s, filter.severity === s, () => patch({ severity: s })),
          )}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {pill('Open + In Progress', filter.status === 'open', () => patch({ status: 'open' }))}
          {pill('Resolved', filter.status === 'resolved', () => patch({ status: 'resolved' }))}
          {pill('🚫 Excluded', filter.status === 'excluded', () => patch({ status: 'excluded' }))}
          {pill('All', filter.status === '', () => patch({ status: '' }))}
          <span style={{ width: 1, height: 20, background: 'var(--hh-border)' }} />
          {pill('Overdue only', filter.sla === 'breach', () => patch({ sla: filter.sla === 'breach' ? '' : 'breach' }), true)}
          {pill('🚨 Exploited (KEV)', !!filter.kev, () => patch({ kev: !filter.kev }), true)}
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
        {data.vulns.length === 0 ? (
          <div className="hh-card" style={{ textAlign: 'center', color: 'var(--hh-text-light)' }}>
            No vulnerability data yet. Click <strong>Sync Tanium</strong> (requires the Tanium connection in Settings).
          </div>
        ) : !groups.length ? (
          <div className="hh-card" style={{ textAlign: 'center', color: 'var(--hh-text-light)' }}>
            No vulnerabilities match these filters.
          </div>
        ) : (
          <>
            {visGroups.map((g) => {
              const m = sevMeta(g.sev)
              return (
                <div key={g.sev} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                    <span style={{ width: 10, height: 10, borderRadius: '50%', background: m.fill }} />
                    <span style={{ fontFamily: 'var(--hh-font-accent)', fontSize: 16, fontWeight: 700, color: 'var(--hh-dark)' }}>
                      {g.sev}
                    </span>
                    <span
                      style={{
                        fontFamily: 'var(--hh-font-heading)',
                        fontSize: 11,
                        fontWeight: 600,
                        padding: '2px 9px',
                        borderRadius: 999,
                        background: m.bg,
                        color: m.ink,
                      }}
                    >
                      {fullCount[g.sev].toLocaleString()} open
                    </span>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {g.items.map((v) => (
                      <VulnCard key={v.cveId} v={v} />
                    ))}
                  </div>
                </div>
              )
            })}
            {remaining > 0 && (
              <div
                onClick={() => setLimit((l) => l + PAGE_SIZE)}
                style={{
                  textAlign: 'center',
                  padding: 11,
                  fontFamily: 'var(--hh-font-heading)',
                  fontSize: 12,
                  fontWeight: 600,
                  color: 'var(--hh-frost-ink)',
                  cursor: 'pointer',
                  borderRadius: 10,
                  border: '1px dashed var(--hh-border-blue)',
                }}
              >
                Show {Math.min(PAGE_SIZE, remaining)} more · {remaining.toLocaleString()} not shown
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

function VulnCard({ v }: { v: Vuln }) {
  const { data, openNotes, openMitigation, openHosts, review, createTicket, clearTicket } = useVuln()
  const meta = sevMeta(v.severity)
  const prods = v.products || []
  const nc = noteCount(v)
  const badge = slaBadge(v, data.config)

  return (
    <div className="fe-vuln-card" style={{ contentVisibility: 'auto', containIntrinsicSize: '0 104px' }}>
      <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 4, background: meta.fill }} />
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 9, flexWrap: 'wrap' }}>
          <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 13, fontWeight: 600, color: 'var(--hh-frost-ink)' }}>
            {v.cveId}
          </span>
          {v.link && (
            <a href={v.link} target="_blank" rel="noreferrer" title="Reference" style={{ color: 'var(--hh-frost-ink)' }}>
              ↗
            </a>
          )}
          <ExcludeButton v={v} />
          {v.kev && (
            <span
              title={`In the CISA Known Exploited Vulnerabilities catalog — actively exploited in the wild${
                v.kevRansomware ? ' · known ransomware campaign use' : ''
              }`}
              style={{
                fontFamily: 'var(--hh-font-heading)',
                fontSize: 10,
                fontWeight: 700,
                letterSpacing: 0.4,
                padding: '2px 8px',
                borderRadius: 6,
                background: 'var(--hh-danger-bg)',
                color: 'var(--hh-danger-ink)',
                border: '1px solid var(--hh-danger-bd)',
              }}
            >
              🚨 KEV{v.kevRansomware ? ' · ransomware' : ''}
            </span>
          )}
          {v.cvssScore != null && (
            <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 12, fontWeight: 600, color: cvssColor(v.cvssScore) }}>
              CVSS {v.cvssScore}
            </span>
          )}
          {badge && (
            <span
              className={`hh-badge ${badge.cls}`}
              title={badge.title}
              style={{ fontSize: 10.5 }}
            >
              {badge.label}
            </span>
          )}
          {v.status === 'Tanium Resolved - Pending' && (
            <span
              title="No longer reported by Tanium — dropped from the active count; pending final closure"
              style={{
                fontFamily: 'var(--hh-font-heading)',
                fontSize: 10,
                fontWeight: 600,
                padding: '2px 8px',
                borderRadius: 6,
                background: 'var(--hh-amber-bg)',
                color: 'var(--hh-amber)',
              }}
            >
              ⏳ Tanium-resolved · {pendingLabel(v, data.config)}
            </span>
          )}
        </div>
        {v.title && (
          <div
            style={{
              fontSize: 12.5,
              color: 'var(--hh-text)',
              lineHeight: 1.45,
              maxWidth: 640,
              display: '-webkit-box',
              WebkitLineClamp: 2,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
            }}
          >
            {v.title}
          </div>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {prods.length > 0 && (
            <span
              style={{
                fontSize: 11,
                color: 'var(--hh-text-light)',
                background: 'var(--surface-3)',
                borderRadius: 6,
                padding: '3px 8px',
              }}
            >
              {prods.slice(0, 2).join(', ')}
              {prods.length > 2 ? ' +' + (prods.length - 2) : ''}
            </span>
          )}
          <button
            onClick={() => openHosts(v.cveId)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              fontFamily: 'var(--hh-font-heading)',
              fontSize: 11,
              fontWeight: 600,
              color: 'var(--hh-frost-ink)',
              background: 'var(--hh-frost-100)',
              border: 'none',
              borderRadius: 6,
              padding: '3px 8px',
              cursor: 'pointer',
            }}
          >
            🖥️ {Number(v.affectedHostCount || 0).toLocaleString()} host{Number(v.affectedHostCount) === 1 ? '' : 's'}
          </button>
          <span style={{ fontSize: 11, color: 'var(--hh-mid)' }}>Detected {v.firstDetected ? fmtDate(v.firstDetected) : '—'}</span>
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 8, flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <StatusSelect v={v} chip />
          <AssigneeSelect v={v} />
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <button className="hh-btn hh-btn-sm" title="Notes" onClick={() => openNotes(v.cveId)}>
            💬 {nc}
          </button>
          {v.ticketId ? (
            <>
              <a className="hh-badge hh-badge-info" href={v.ticketUrl || '#'} target="_blank" rel="noreferrer" title="Freshservice ticket">
                🎫 #{String(v.ticketId)}
              </a>
              <button className="hh-btn hh-btn-sm" title="Clear ticket link (does not delete in Freshservice)" onClick={() => void clearTicket(v.cveId)}>
                ✕
              </button>
            </>
          ) : (
            <button className="hh-btn hh-btn-sm" title="Create ticket" onClick={() => void createTicket(v.cveId)}>
              🎫 Ticket
            </button>
          )}
          <button className="hh-btn hh-btn-sm" title="Mark reviewed" onClick={() => void review(v.cveId)}>
            ✓
          </button>
          <button className="hh-btn hh-btn-sm" title="Mitigation research (NVD + CISA KEV)" onClick={() => openMitigation(v.cveId)}>
            🔎
          </button>
        </div>
      </div>
    </div>
  )
}
