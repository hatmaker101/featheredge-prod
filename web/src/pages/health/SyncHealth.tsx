import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import PageHeader from '../../components/PageHeader'
import Kpi from '../../components/Kpi'
import { useAction, useSaveBlob } from '../../lib/hooks'
import { useToast } from '../../components/ToastProvider'
import {
  freshness,
  lastSync,
  computeBlobSizes,
  recentSyncErrors,
  fmtDate,
  fmtDateTime,
  useWorld,
  VULN_BLOB_LIMIT_KB,
  type SyncRun,
  type ActivityData,
} from '../../lib/crossproduct'

interface TokenInfo {
  configured?: boolean
  level?: string
  daysLeft?: number
}
type TokenStatus = Record<string, TokenInfo | undefined>

interface AppReg {
  displayName?: string
  soonestExpiry?: string
  expiredCount?: number
  expiringCount?: number
}

export default function SyncHealth() {
  const { world, loading, anyError } = useWorld()
  const status = useAction<TokenStatus>('token-status')
  const toast = useToast()
  const saveActivity = useSaveBlob<ActivityData>('activity-log.json')

  const s = status.data || {}
  const cfg = (k: string): TokenInfo => s[k] || { configured: false }
  const s1 = cfg('sentinelone')

  const sources = useMemo(() => {
    const fwH = world.firewall?.syncHistory
    const idH = world.identity?.syncHistory
    const idRoleH = world.identity?.rolesyncHistory
    const dlpH = world.dlp?.syncHistory
    const vH = world.vuln?.syncHistory
    const pH = world.patch?.syncHistory
    return [
      { name: 'Firewall — Azure NSG', last: lastSync(fwH, (x) => x.platform === 'Azure NSG') },
      { name: 'Firewall — SentinelOne', last: lastSync(fwH, (x) => x.platform === 'SentinelOne') },
      { name: 'Firewall — Zscaler', last: lastSync(fwH, (x) => x.platform === 'Zscaler') },
      { name: 'Identity — Groups', last: lastSync(idH, (x) => !x.kind) },
      { name: 'Identity — Azure Roles', last: lastSync(idRoleH, () => true) },
      { name: 'Identity — External Access', last: lastSync(idH, (x) => x.kind === 'external') },
      { name: 'Identity — App Registrations', last: lastSync(idH, (x) => x.kind === 'apps') },
      { name: 'Identity — Auth Posture', last: lastSync(idH, (x) => x.kind === 'authposture') },
      { name: 'Identity — Risk (ID Protection)', last: lastSync(idH, (x) => x.kind === 'risk') },
      { name: 'DLP — Policies', last: lastSync(dlpH, () => true) },
      { name: 'Vulnerabilities — Tanium', last: lastSync(vH, () => true) },
      { name: 'Patches — Tanium', last: lastSync(pH, () => true) },
      // TODO(parity): legacy also lists DLP — Information Protection (purview-labels),
      // GenAI — Queue and GenAI — Manual Import; those blobs are outside this port's set.
    ]
  }, [world])

  const syncErrs = useMemo(() => recentSyncErrors(world), [world])
  const blobs = useMemo(() => computeBlobSizes(world), [world])

  if (loading)
    return (
      <div className="hh-state">
        <div className="hh-spinner" />
        <span>Loading sync health…</span>
      </div>
    )

  const integ = [
    { name: 'Azure / Microsoft Graph', ok: !!(cfg('azure').configured || cfg('graph').configured) },
    { name: 'SentinelOne', ok: !!s1.configured, expiry: s1.level ? { level: s1.level, daysLeft: s1.daysLeft } : null },
    { name: 'Zscaler ZIA', ok: !!cfg('zscaler').configured },
    { name: 'Tanium (Comply)', ok: !!cfg('tanium').configured },
    { name: 'Freshservice', ok: !!cfg('freshservice').configured },
    { name: 'Vanta', ok: !!cfg('vanta').configured },
    { name: 'Teams alerts', ok: !!cfg('teams').configured },
    { name: 'Email alerts', ok: !!cfg('email').configured },
    { name: 'Claude (AI remediation)', ok: !!cfg('anthropic').configured },
  ]

  const expiringApps = ((world.identity?.apps || []) as AppReg[])
    .filter((a) => (a.expiredCount || 0) > 0 || (a.expiringCount || 0) > 0)
    .sort((a, b) => (a.soonestExpiry ? +new Date(a.soonestExpiry) : Infinity) - (b.soonestExpiry ? +new Date(b.soonestExpiry) : Infinity))
    .slice(0, 12)

  let hHealthy = 0
  let hWarn = 0
  let hError = 0
  for (const src of sources) {
    const fr = freshness(src.last?.runAt)
    if (src.last && src.last.errors) hError++
    else if (!src.last || fr.label === 'Stale') hWarn++
    else hHealthy++
  }
  if (s1.level === 'expired' || s1.level === 'critical') hError++
  else if (s1.level === 'warning') hWarn++

  const clearSyncErrors = async () => {
    if (!window.confirm('Clear the sync error log?')) return
    const draft = structuredClone(world.activity || { events: [] })
    // Match recentSyncErrors(): it counts both 'Sync error' and 'Sync incomplete…',
    // so clear both or the badge stays > 0.
    draft.events = (draft.events || []).filter(
      (e) => e.action !== 'Sync error' && !(e.action || '').startsWith('Sync incomplete'),
    )
    try {
      await saveActivity.mutateAsync(draft)
      toast('Sync error log cleared')
    } catch {
      toast('Save failed (temporary) — try again')
    }
  }

  const Row = ({ src }: { src: { name: string; last: SyncRun | null } }) => {
    const fr = freshness(src.last?.runAt)
    return (
      <tr>
        <td>{src.name}</td>
        <td style={{ fontSize: 12 }}>{src.last ? fmtDateTime(src.last.runAt) : <span style={{ color: 'var(--hh-text-light)' }}>never</span>}</td>
        <td>
          <span className={`hh-badge ${fr.cls}`}>{fr.label}</span>
        </td>
        <td style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>{src.last ? src.last.triggeredBy || '—' : '—'}</td>
        <td style={{ textAlign: 'right' }}>{src.last && src.last.errors ? <span className="hh-badge hh-badge-danger">{src.last.errors}</span> : '0'}</td>
      </tr>
    )
  }

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
        <PageHeader
          eyebrow="Cross-product"
          title="Sync Health"
          sub="Integration connectivity, data freshness, credential expiry and storage headroom."
        />
        <Link className="hh-btn" to="/admin" style={{ marginBottom: 18 }}>
          🔧 Admin / Storage
        </Link>
        <button className="hh-btn" onClick={() => status.refetch()} style={{ marginBottom: 18 }}>
          🔄 Refresh
        </button>
      </div>

      {anyError && (
        <div className="hh-state" style={{ marginBottom: 16 }}>
          <p>Some data failed to load (temporary) — showing what’s available.</p>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 14, marginBottom: 20 }}>
        <Kpi label="Healthy" value={hHealthy} accent="var(--hh-mint)" numColor="var(--hh-mint-ink)" sub="sources current" />
        <Kpi label="Warning" value={hWarn} accent="var(--hh-amber)" numColor="var(--hh-amber)" sub="stale / expiring" />
        <Kpi label="Error" value={hError} accent="var(--hh-danger-strong)" numColor="var(--hh-danger-ink)" sub="sync errors / expired" />
      </div>

      <div className="hh-grid hh-grid-2" style={{ marginBottom: 16 }}>
        <div className="hh-card">
          <div className="hh-card-header">
            <span className="hh-card-title">🔌 Integrations</span>
          </div>
          <table className="hh-table">
            <tbody>
              {integ.map((i) => {
                let extra: React.ReactNode = null
                if (i.expiry) {
                  const lv = i.expiry.level
                  const cls = lv === 'expired' || lv === 'critical' ? 'hh-badge-danger' : lv === 'warning' ? 'hh-badge-warning' : 'hh-badge-neutral'
                  extra = (
                    <span className={`hh-badge ${cls}`} style={{ marginLeft: 6 }}>
                      {lv === 'expired' ? 'token expired' : i.expiry.daysLeft != null ? 'token ' + i.expiry.daysLeft + 'd left' : lv}
                    </span>
                  )
                }
                return (
                  <tr key={i.name}>
                    <td>{i.name}</td>
                    <td style={{ textAlign: 'right' }}>
                      {i.ok ? <span className="hh-badge hh-badge-success">Configured</span> : <span className="hh-badge hh-badge-neutral">Not configured</span>}
                      {extra}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        <div className="hh-card">
          <div className="hh-card-header">
            <span className="hh-card-title">💾 Storage Headroom</span>
            <span style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>Cosmos limit 2 MB / doc</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '8px 0' }}>
            {blobs.map((b) => {
              const pct = Math.min(100, Math.round((b.kb / VULN_BLOB_LIMIT_KB) * 100))
              const col = pct > 75 ? 'var(--hh-danger,#dc2626)' : pct > 50 ? '#b45309' : 'var(--hh-primary,#2563eb)'
              return (
                <div key={b.name}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 3 }}>
                    <span className="mono">{b.name}</span>
                    <span>
                      {b.kb} KB{pct > 75 ? ' ⚠' : ''}
                    </span>
                  </div>
                  <div style={{ background: 'var(--hh-border-light,#eee)', height: 7, borderRadius: 4, overflow: 'hidden' }}>
                    <div style={{ width: `${pct}%`, height: '100%', background: col }} />
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>

      <div className="hh-card" style={{ marginBottom: 16 }}>
        <div className="hh-card-header">
          <span className="hh-card-title">📡 Data Freshness</span>
        </div>
        <table className="hh-table">
          <thead>
            <tr>
              <th>Source</th>
              <th>Last Sync</th>
              <th>Freshness</th>
              <th>By</th>
              <th style={{ textAlign: 'right' }}>Errors</th>
            </tr>
          </thead>
          <tbody>
            {sources.map((src) => (
              <Row key={src.name} src={src} />
            ))}
          </tbody>
        </table>
      </div>

      <div className="hh-card" style={{ marginBottom: 16, borderLeft: syncErrs.length ? '4px solid var(--hh-danger,#dc2626)' : undefined }}>
        <div className="hh-card-header">
          <span className="hh-card-title">🛠️ Sync Error Log</span>
          {syncErrs.length ? (
            <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
              <span className="hh-badge hh-badge-danger">{syncErrs.length}</span>
              <button className="hh-btn hh-btn-sm" onClick={clearSyncErrors}>
                Clear
              </button>
            </span>
          ) : (
            <span className="hh-badge hh-badge-success">none</span>
          )}
        </div>
        {syncErrs.length === 0 ? (
          <div style={{ fontSize: 13, color: '#15803d' }}>No sync errors logged 🎉</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="hh-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Product</th>
                  <th>Source</th>
                  <th>Error</th>
                </tr>
              </thead>
              <tbody>
                {syncErrs.slice(0, 100).map((e) => (
                  <tr key={e.id}>
                    <td style={{ whiteSpace: 'nowrap', fontSize: 12 }}>{fmtDateTime(e.ts)}</td>
                    <td>
                      <span className="hh-badge hh-badge-neutral">{e.product}</span>
                    </td>
                    <td style={{ fontSize: 12 }}>{e.entityName || '—'}</td>
                    <td style={{ fontSize: 12, color: 'var(--hh-danger,#dc2626)', wordBreak: 'break-word' }}>{e.detail || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="hh-card">
        <div className="hh-card-header">
          <span className="hh-card-title">🔑 Credential Expiry (App Registrations)</span>
        </div>
        {expiringApps.length === 0 ? (
          <div className="hh-state" style={{ padding: 20 }}>
            <span>No expired or soon-to-expire app credentials. Sync App Registrations to refresh.</span>
          </div>
        ) : (
          <table className="hh-table">
            <thead>
              <tr>
                <th>App</th>
                <th>Soonest Expiry</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {expiringApps.map((a, i) => (
                <tr key={i}>
                  <td>{a.displayName}</td>
                  <td style={{ fontSize: 12 }}>{a.soonestExpiry ? fmtDate(a.soonestExpiry) : '—'}</td>
                  <td>
                    {(a.expiredCount || 0) > 0 && <span className="hh-badge hh-badge-danger">{a.expiredCount} expired</span>}{' '}
                    {(a.expiringCount || 0) > 0 && <span className="hh-badge hh-badge-warning">{a.expiringCount} expiring &lt;30d</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  )
}
