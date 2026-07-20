import { useState } from 'react'
import PageHeader from '../../components/PageHeader'
import SearchBox from '../../components/ui/SearchBox'
import ExportMenu from '../../components/ui/ExportMenu'
import VantaPushCard from '../../components/ui/VantaPushCard'
import {
  DEFAULT_APPS_FILTER,
  appRiskFlags,
  complianceClass,
  entityFindingCount,
  exportAppsCsv,
  filterApps,
  fmtDate,
  reviewStatus,
  type AppsFilter,
} from '../../lib/identity'
import { EYEBROW, LoadGate, OutcomeBadge, ReviewStatusBadge, SortHeader } from './common'
import { useIdentity } from './identityStore'

export default function IdentityApps() {
  const q = useIdentity()
  const [filter, setFilter] = useState<AppsFilter>(DEFAULT_APPS_FILTER)
  const [syncing, setSyncing] = useState(false)

  const gate = LoadGate()
  if (gate) return gate

  const apps = q.data.apps
  const filtered = filterApps(apps, filter)
  const flaggedCount = apps.filter((a) => appRiskFlags(a).length > 0).length

  const sort = (col: string) =>
    setFilter((f) => (f.sortCol === col ? { ...f, sortDir: (f.sortDir * -1) as 1 | -1 } : { ...f, sortCol: col, sortDir: 1 }))

  const runSync = async () => {
    setSyncing(true)
    q.toast('Syncing app registrations from Microsoft Graph…')
    try {
      const p = await q.runAutoSync('apps')
      q.toast(`App sync complete: ${p.total} apps (${p.added} new)`)
    } catch (e) {
      q.toast('App sync failed — ' + (e as Error).message)
    } finally {
      setSyncing(false)
    }
  }

  const flag = (appObjectId: string) => {
    const a = apps.find((x) => x.appObjectId === appObjectId)
    if (!a) return
    const flags = appRiskFlags(a).map((f) => f.label).join(', ')
    q.openFinding({
      subjectMode: 'app',
      subjectLabel: a.displayName + (a.clientId ? ' — ' + a.clientId : ''),
      appId: appObjectId,
      risk: a.expiredCount > 0 || (a.highRiskPerms || []).length ? 'High' : 'Medium',
      status: 'Open',
      description: `App registration requires review: ${a.displayName}${a.clientId ? ' (' + a.clientId + ')' : ''}.${flags ? ' Flags: ' + flags + '.' : ''}${(a.highRiskPerms || []).length ? ' Holds high-risk Graph permissions: ' + (a.highRiskPerms || []).join(', ') + '.' : ''}`,
      recommendation: `Verify business owner and least-privilege scope for ${a.displayName}. Rotate/remove expired credentials and remove unused high-risk permissions.`,
    })
  }

  return (
    <>
      <PageHeader
        eyebrow={EYEBROW}
        title="App Registrations"
        sub="Azure AD application registrations — credential expiry and over-privileged Graph permissions (SOC 2 CC6.1 / CC6.3)."
      />
      <VantaPushCard
        type="app-registrations"
        description="Uploads a timestamped CSV of completed app-registration review outcomes as audit evidence."
        document="App Registration Review"
      />
      <div className="hh-toolbar">
        <div className="hh-toolbar-group">
          <span className="hh-badge hh-badge-neutral">{apps.length} apps</span>
          {flaggedCount > 0 && <span className="hh-badge hh-badge-danger">{flaggedCount} flagged</span>}
        </div>
        <div className="hh-toolbar-group">
          <button className="hh-btn hh-btn-primary" disabled={syncing} onClick={runSync}>
            {syncing ? '⏳ Syncing…' : '🔄 Sync Apps'}
          </button>
          <ExportMenu viewCount={filtered.length} allCount={apps.length} onExport={(scope) => exportAppsCsv(scope, apps, filtered, q.data.reviews)} />
          <SearchBox value={filter.search} placeholder="Search apps…" width={200} onSubmit={(v) => setFilter((f) => ({ ...f, search: v }))} />
          <select className="hh-select" style={{ width: 150 }} value={filter.compliance} onChange={(e) => setFilter((f) => ({ ...f, compliance: e.target.value }))}>
            <option value="">All compliance</option>
            <option value="Needs Review">Needs Review</option>
            <option value="Compliant">Compliant</option>
            <option value="Non-Compliant">Non-Compliant</option>
          </select>
          <select className="hh-select" style={{ width: 150 }} value={filter.risk} onChange={(e) => setFilter((f) => ({ ...f, risk: e.target.value }))}>
            <option value="">All risk</option>
            <option value="flagged">Flagged only</option>
            <option value="expiring">Expired / expiring</option>
            <option value="overperm">Over-privileged</option>
          </select>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="hh-state">
          <span>{apps.length === 0 ? 'No app registrations synced yet — use “Sync Apps”. Requires Application.Read.All consent.' : 'No apps match the current filters.'}</span>
        </div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="hh-table">
            <thead>
              <tr>
                <SortHeader col="displayName" label="Name" sortCol={filter.sortCol} sortDir={filter.sortDir} onSort={sort} />
                <th>Client ID</th>
                <th>Audience</th>
                <th style={{ textAlign: 'right' }}>Creds</th>
                <SortHeader col="soonestExpiry" label="Soonest Expiry" sortCol={filter.sortCol} sortDir={filter.sortDir} onSort={sort} />
                <th>High-risk Perms</th>
                <th>Risk</th>
                <SortHeader col="compliance" label="Compliance" sortCol={filter.sortCol} sortDir={filter.sortDir} onSort={sort} />
                <th>Last Reviewed</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((a) => {
                const comp = a.compliance || 'Needs Review'
                const lastReview = q.data.reviews
                  .filter((r) => r.appId === a.appObjectId)
                  .sort((x, y) => new Date(y.createdAt).getTime() - new Date(x.createdAt).getTime())[0]
                const flags = appRiskFlags(a)
                const expClr = a.expiredCount > 0 ? 'var(--hh-danger)' : a.expiringCount > 0 ? '#b45309' : 'var(--hh-text-light)'
                const outcome = entityFindingCount('app', a, q.data.findings) > 0 ? 'finding' : comp === 'Compliant' ? 'approved' : ''
                return (
                  <tr key={a.appObjectId}>
                    <td style={{ fontWeight: 500 }}>{a.displayName}</td>
                    <td className="mono" style={{ fontSize: 11 }}>{a.clientId || '—'}</td>
                    <td style={{ fontSize: 12 }}>
                      {a.multiTenant ? <span className="hh-badge hh-badge-warning">Multi-tenant</span> : <span style={{ color: 'var(--hh-text-light)' }}>Single</span>}
                    </td>
                    <td style={{ textAlign: 'right', fontSize: 12 }}>{a.secretCount}🔑 / {a.certCount}📜</td>
                    <td style={{ fontSize: 12, color: expClr }}>{a.soonestExpiry ? fmtDate(a.soonestExpiry) : '—'}</td>
                    <td style={{ fontSize: 11 }}>
                      {(a.highRiskPerms || []).length ? (
                        (a.highRiskPerms || []).map((pn, i) => (
                          <span key={i} className="hh-badge hh-badge-danger" style={{ margin: 1 }}>{pn}</span>
                        ))
                      ) : (
                        <span style={{ color: 'var(--hh-text-light)' }}>—</span>
                      )}
                    </td>
                    <td>
                      {flags.length ? (
                        flags.map((f, i) => (
                          <span key={i} className={`hh-badge ${f.cls}`} style={{ margin: 1 }}>{f.label}</span>
                        ))
                      ) : (
                        <span style={{ color: 'var(--hh-text-light)', fontSize: 12 }}>—</span>
                      )}
                    </td>
                    <td>
                      <span className={`hh-badge ${complianceClass(comp)}`}>{comp}</span> <OutcomeBadge outcome={outcome} />
                    </td>
                    <td style={{ fontSize: 12, color: 'var(--hh-text-light)', whiteSpace: 'nowrap' }}>
                      {lastReview ? fmtDate(lastReview.createdAt) + ' ' : ''}
                      {comp !== 'Stale' && <ReviewStatusBadge status={reviewStatus(lastReview ? lastReview.createdAt : null)} />}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button className="hh-btn hh-btn-sm" onClick={() => q.openReview('app', a.appObjectId)}>Review</button>{' '}
                      <button className="hh-btn hh-btn-sm hh-btn-danger" onClick={() => flag(a.appObjectId)}>Flag</button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
