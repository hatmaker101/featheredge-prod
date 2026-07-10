import { useState } from 'react'
import PageHeader from '../../components/PageHeader'
import SearchBox from '../../components/ui/SearchBox'
import ExportMenu from '../../components/ui/ExportMenu'
import {
  DEFAULT_EXT_FILTER,
  EXT_DORMANT_DAYS,
  complianceClass,
  entityFindingCount,
  exportExternalCsv,
  extRiskFlags,
  filterExternal,
  fmtDate,
  reviewStatus,
  type ExtFilter,
} from '../../lib/identity'
import { EYEBROW, LoadGate, OutcomeBadge, ReviewStatusBadge, SortHeader } from './common'
import { useIdentity } from './identityStore'

export default function IdentityExternal() {
  const q = useIdentity()
  const [filter, setFilter] = useState<ExtFilter>(DEFAULT_EXT_FILTER)
  const [syncing, setSyncing] = useState(false)

  const gate = LoadGate()
  if (gate) return gate

  const accounts = q.data.externalAccounts
  const filtered = filterExternal(accounts, filter)
  const flaggedCount = accounts.filter((a) => extRiskFlags(a).length > 0).length

  const sort = (col: string) =>
    setFilter((f) => (f.sortCol === col ? { ...f, sortDir: (f.sortDir * -1) as 1 | -1 } : { ...f, sortCol: col, sortDir: 1 }))

  const runSync = async () => {
    setSyncing(true)
    q.toast('Syncing guest accounts from Microsoft Graph…')
    try {
      const p = await q.runAutoSync('guests')
      if (p.newGuests) q.toast(`⚠ ${p.newGuests} new guest account(s) — alert sent`)
      q.toast(`Guest sync complete: ${p.total} accounts (${p.added} new).`)
    } catch (e) {
      q.toast('Guest sync failed — ' + (e as Error).message)
    } finally {
      setSyncing(false)
    }
  }

  // Explicit mark-for-removal (mirrors Azure Roles) — drives the Azure removal command.
  const toggleRemoval = async (accountId: string) => {
    const a = accounts.find((x) => x.accountId === accountId)
    if (!a) return
    const wasMarked = !!a.pendingRemoval
    const now = new Date().toISOString()
    await q.save((d) => {
      const acc = d.externalAccounts.find((x) => x.accountId === accountId)
      if (!acc) return
      acc.pendingRemoval = !acc.pendingRemoval
      acc.lastReviewedAt = now
      acc.lastReviewedBy = q.userEmail
      if (acc.pendingRemoval) acc.compliance = 'Non-Compliant'
    })
    q.toast(wasMarked ? 'Removal mark cleared' : `Marked for removal: ${a.displayName}`)
  }

  const flag = (accountId: string) => {
    const a = accounts.find((x) => x.accountId === accountId)
    if (!a) return
    const flags = extRiskFlags(a).map((f) => f.label).join(', ')
    q.openFinding({
      subjectMode: 'guest',
      subjectLabel: a.displayName + (a.mail ? ' — ' + a.mail : ''),
      accountId,
      risk: a.dormantDays != null && a.dormantDays > EXT_DORMANT_DAYS ? 'High' : 'Medium',
      status: 'Open',
      description: `External guest account requires review: ${a.displayName}${a.mail ? ' (' + a.mail + ')' : ''}${a.companyName ? ' from ' + a.companyName : ''}.${flags ? ' Flags: ' + flags + '.' : ''} Verify continued business need for external access.`,
      recommendation: `Confirm a current business sponsor and need for ${a.displayName}. If access is no longer required, remove the guest account from the tenant.`,
    })
  }

  return (
    <>
      <PageHeader
        eyebrow={EYEBROW}
        title="External Access"
        sub="Azure AD B2B guest accounts — review external access for continued business need (SOC 2 CC6.2)."
      />
      <div className="hh-toolbar">
        <div className="hh-toolbar-group">
          <span className="hh-badge hh-badge-neutral">{accounts.length} guests</span>
          {flaggedCount > 0 && <span className="hh-badge hh-badge-danger">{flaggedCount} flagged</span>}
        </div>
        <div className="hh-toolbar-group">
          <button className="hh-btn hh-btn-primary" disabled={syncing} onClick={runSync}>
            {syncing ? '⏳ Syncing…' : '🔄 Sync Guests'}
          </button>
          {(() => {
            const flaggedForRemoval = accounts.filter(
              (a) => a.pendingRemoval || (a.compliance || 'Needs Review') === 'Non-Compliant',
            )
            return flaggedForRemoval.length ? (
              <button
                className="hh-btn"
                style={{ background: '#b45309', color: '#fff' }}
                title="Expert-reviewed Azure Cloud Shell command to remove the flagged guest accounts"
                onClick={() =>
                  q.openAzureRemoval(
                    {
                      kind: 'external-guests',
                      items: flaggedForRemoval.map((a) => ({
                        id: a.accountId,
                        label: a.displayName,
                        detail: a.userPrincipalName || a.mail,
                      })),
                    },
                    `Remove ${flaggedForRemoval.length} flagged guest account(s)`,
                  )
                }
              >
                ☁️ Azure removal ({flaggedForRemoval.length})
              </button>
            ) : null
          })()}
          <ExportMenu viewCount={filtered.length} allCount={accounts.length} onExport={(scope) => exportExternalCsv(scope, accounts, filtered, q.data.reviews)} />
          <SearchBox value={filter.search} placeholder="Search guests…" width={200} onSubmit={(v) => setFilter((f) => ({ ...f, search: v }))} />
          <select className="hh-select" style={{ width: 150 }} value={filter.compliance} onChange={(e) => setFilter((f) => ({ ...f, compliance: e.target.value }))}>
            <option value="">All compliance</option>
            <option value="Needs Review">Needs Review</option>
            <option value="Compliant">Compliant</option>
            <option value="Non-Compliant">Non-Compliant</option>
          </select>
          <select className="hh-select" style={{ width: 140 }} value={filter.state} onChange={(e) => setFilter((f) => ({ ...f, state: e.target.value }))}>
            <option value="">All states</option>
            <option value="accepted">Accepted</option>
            <option value="pending">Pending invite</option>
            <option value="disabled">Disabled</option>
          </select>
          <select className="hh-select" style={{ width: 140 }} value={filter.risk} onChange={(e) => setFilter((f) => ({ ...f, risk: e.target.value }))}>
            <option value="">All risk</option>
            <option value="flagged">Flagged only</option>
            <option value="dormant">Dormant &gt;90d</option>
          </select>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="hh-state">
          <span>{accounts.length === 0 ? 'No guest accounts synced yet — use “Sync Guests” or Imports & Sync to pull from Graph.' : 'No guest accounts match the current filters.'}</span>
        </div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="hh-table">
            <thead>
              <tr>
                <SortHeader col="displayName" label="Name" sortCol={filter.sortCol} sortDir={filter.sortDir} onSort={sort} />
                <SortHeader col="mail" label="Email / UPN" sortCol={filter.sortCol} sortDir={filter.sortDir} onSort={sort} />
                <SortHeader col="companyName" label="Company" sortCol={filter.sortCol} sortDir={filter.sortDir} onSort={sort} />
                <th>Invite State</th>
                <th>Enabled</th>
                <SortHeader col="createdDateTime" label="Created" sortCol={filter.sortCol} sortDir={filter.sortDir} onSort={sort} />
                <SortHeader col="dormantDays" label="Last Sign-in" sortCol={filter.sortCol} sortDir={filter.sortDir} onSort={sort} />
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
                  .filter((r) => r.accountId === a.accountId)
                  .sort((x, y) => new Date(y.createdAt).getTime() - new Date(x.createdAt).getTime())[0]
                const flags = extRiskFlags(a)
                const state = a.externalUserState || ''
                const outcome = entityFindingCount('guest', a, q.data.findings) > 0 ? 'finding' : comp === 'Compliant' ? 'approved' : ''
                return (
                  <tr key={a.accountId}>
                    <td style={{ fontWeight: 500 }}>{a.displayName}</td>
                    <td style={{ fontSize: 12 }}>{a.mail || a.userPrincipalName || '—'}</td>
                    <td style={{ fontSize: 12 }}>{a.companyName || '—'}</td>
                    <td>
                      {!state ? (
                        <span style={{ color: 'var(--hh-text-light)', fontSize: 12 }}>—</span>
                      ) : state.toLowerCase() === 'accepted' ? (
                        <span className="hh-badge hh-badge-success">Accepted</span>
                      ) : (
                        <span className="hh-badge hh-badge-warning">{state}</span>
                      )}
                    </td>
                    <td>{a.accountEnabled === false ? <span className="hh-badge hh-badge-neutral">Disabled</span> : <span className="hh-badge hh-badge-success">Enabled</span>}</td>
                    <td style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>{a.createdDateTime ? fmtDate(a.createdDateTime) : '—'}</td>
                    <td style={{ fontSize: 12 }}>
                      {a.lastSignIn ? (
                        <>
                          {fmtDate(a.lastSignIn)}
                          {a.dormantDays != null && <span style={{ color: 'var(--hh-text-light)', fontSize: 11 }}> ({a.dormantDays}d)</span>}
                        </>
                      ) : (
                        <span style={{ color: 'var(--hh-text-light)', fontSize: 12 }}>Never</span>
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
                      <button className="hh-btn hh-btn-sm" onClick={() => q.openReview('guest', a.accountId)}>Review</button>{' '}
                      <button className="hh-btn hh-btn-sm hh-btn-danger" onClick={() => flag(a.accountId)}>⚑ Flag</button>{' '}
                      <button
                        className="hh-btn hh-btn-sm"
                        style={a.pendingRemoval ? { background: '#b45309', color: '#fff' } : {}}
                        onClick={() => toggleRemoval(a.accountId)}
                      >
                        {a.pendingRemoval ? '✓ Marked' : '⨯ Remove'}
                      </button>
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
