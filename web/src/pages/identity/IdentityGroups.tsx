import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import PageHeader from '../../components/PageHeader'
import SearchBox from '../../components/ui/SearchBox'
import ExportMenu from '../../components/ui/ExportMenu'
import VantaPushCard from '../../components/ui/VantaPushCard'
import { callAction } from '../../lib/api'
import {
  DEFAULT_GROUPS_FILTER,
  complianceClass,
  entityFindingCount,
  exportGroupsCsv,
  filterGroups,
  fmtDate,
  reviewStatus,
  type GroupMember,
  type GroupsFilter,
} from '../../lib/identity'
import { EYEBROW, LoadGate, OutcomeBadge, ReviewStatusBadge, SortHeader } from './common'
import { useIdentity } from './identityStore'

export default function IdentityGroups() {
  const q = useIdentity()
  const [filter, setFilter] = useState<GroupsFilter>(DEFAULT_GROUPS_FILTER)
  const [syncing, setSyncing] = useState(false)
  const [busyId, setBusyId] = useState('')

  // Restore scroll position when returning from a group's detail page (e.g.
  // via "Back to groups"), instead of landing back at the top of the list.
  // Saving on unmount was too late: by the time that cleanup ran, the
  // browser had already clamped window.scrollY down to fit the much-shorter
  // detail page replacing this one, so only ~240px ever got captured
  // regardless of how far down the list we actually were. Save explicitly
  // on click instead, before navigation starts.
  const SCROLL_KEY = 'fe-identity-groups-scrollY'
  const saveScrollForBack = () => {
    sessionStorage.setItem(SCROLL_KEY, String(window.scrollY))
  }
  useEffect(() => {
    const scroller = document.querySelector<HTMLElement>('.hh-sidebar-content')
    const saved = sessionStorage.getItem(SCROLL_KEY)
    if (saved != null) {
      sessionStorage.removeItem(SCROLL_KEY)
      const y = Number(saved)
      let attempts = 0
      const tryRestore = () => {
        window.scrollTo(0, y)
        if (scroller) scroller.scrollTop = y
        attempts++
        if (attempts < 20 && Math.abs(window.scrollY - y) > 2) setTimeout(tryRestore, 50)
      }
      tryRestore()
    }
  }, [])

  const gate = LoadGate()
  if (gate) return gate

  const all = q.data.groups
  const filtered = filterGroups(all, filter, q.data.reviews)
  const filtersActive = JSON.stringify(filter) !== JSON.stringify(DEFAULT_GROUPS_FILTER)

  const sort = (col: string) =>
    setFilter((f) => (f.sortCol === col ? { ...f, sortDir: (f.sortDir * -1) as 1 | -1 } : { ...f, sortCol: col, sortDir: 1 }))

  const runSync = async () => {
    setSyncing(true)
    q.toast('Syncing groups from Microsoft Graph…')
    try {
      const p = await q.runAutoSync('groups')
      const errCount = Number(p.errors || 0)
      const detail = Array.isArray(p.errorDetail) ? p.errorDetail : []
      q.toast(
        `Sync complete: ${p.total} groups (${p.added} new).` +
          (errCount > 0
            ? ` ⚠ ${errCount} field error(s): ${detail.map((d) => JSON.stringify(d)).join(' | ')}`
            : ' Open a group to load its members.'),
      )
    } catch (e) {
      q.toast('Graph sync failed — ' + (e as Error).message)
    } finally {
      setSyncing(false)
    }
  }

  const loadMembers = async (groupId: string) => {
    setBusyId(groupId)
    try {
      const payload = await callAction<{
        members?: GroupMember[]
        owners?: { displayName: string; mail?: string; type?: string }[]
        memberCount?: number
        ownerCount?: number
        error?: string
      }>('graph-group-members', { params: { groupId } })
      if (payload.error) throw new Error(payload.error)
      await q.save((d) => {
        const g = d.groups.find((x) => x.groupId === groupId)
        if (!g) return
        g.members = payload.members || []
        g.owners = payload.owners || []
        g.memberCount = payload.memberCount || 0
        g.ownerCount = payload.ownerCount || 0
        g.membersLoaded = true
        g.memberTypes = [...new Set(g.members.map((m) => m.type))]
      })
    } catch (e) {
      q.toast('Failed to load members: ' + (e as Error).message)
    } finally {
      setBusyId('')
    }
  }

  return (
    <>
      <PageHeader eyebrow={EYEBROW} title="Security Groups" />
      <VantaPushCard
        type="security-groups"
        description="Uploads a timestamped CSV of completed group access-review outcomes as proof of a completed access review."
        document="Access Reviews"
      />
      <div className="hh-toolbar">
        <div className="hh-toolbar-group">
          <span className="hh-badge hh-badge-neutral">{all.length} total</span>
          <span className="hh-badge hh-badge-neutral">{filtered.length} shown</span>
        </div>
        <div className="hh-toolbar-group">
          <button className="hh-btn hh-btn-primary" disabled={syncing} onClick={runSync}>
            {syncing ? '⏳ Syncing…' : '🔄 Sync Group List'}
          </button>
          <ExportMenu
            viewCount={filtered.length}
            allCount={all.length}
            onExport={(scope) => exportGroupsCsv(scope, all, filtered, q.data.reviews)}
          />
        </div>
      </div>

      {/* Per-column filters — one control per table column, so any column can be filtered independently. */}
      <div className="hh-toolbar">
        <div className="hh-toolbar-group">
          <SearchBox value={filter.search} placeholder="Filter by group name…" width={200} onSubmit={(v) => setFilter((f) => ({ ...f, search: v }))} />
          <select className="hh-select" style={{ width: 130 }} value={filter.type} onChange={(e) => setFilter((f) => ({ ...f, type: e.target.value }))}>
            <option value="">All types</option>
            <option value="security">Security</option>
            <option value="m365">M365</option>
            <option value="dynamic">Dynamic</option>
          </select>
          <select className="hh-select" style={{ width: 130 }} value={filter.contains} onChange={(e) => setFilter((f) => ({ ...f, contains: e.target.value }))}>
            <option value="">All contains</option>
            <option value="users">Users only</option>
            <option value="devices">Devices only</option>
            <option value="mixed">Mixed</option>
          </select>
          <input
            className="hh-input"
            type="number"
            min={0}
            placeholder="Min members"
            style={{ width: 100 }}
            value={filter.minMembers}
            onChange={(e) => setFilter((f) => ({ ...f, minMembers: e.target.value }))}
          />
          <input
            className="hh-input"
            type="number"
            min={0}
            placeholder="Min owners"
            style={{ width: 96 }}
            value={filter.minOwners}
            onChange={(e) => setFilter((f) => ({ ...f, minOwners: e.target.value }))}
          />
          <select className="hh-select" style={{ width: 140 }} value={filter.roleAssigned} onChange={(e) => setFilter((f) => ({ ...f, roleAssigned: e.target.value }))}>
            <option value="">Role assigned: any</option>
            <option value="yes">Role assigned: Yes</option>
            <option value="no">Role assigned: No</option>
          </select>
          <select className="hh-select" style={{ width: 140 }} value={filter.appsAssigned} onChange={(e) => setFilter((f) => ({ ...f, appsAssigned: e.target.value }))}>
            <option value="">Apps assigned: any</option>
            <option value="yes">Apps assigned: Yes</option>
            <option value="no">Apps assigned: No</option>
          </select>
          <select className="hh-select" style={{ width: 160 }} value={filter.compliance} onChange={(e) => setFilter((f) => ({ ...f, compliance: e.target.value }))}>
            <option value="">All compliance</option>
            <option value="Needs Review">Needs Review</option>
            <option value="Compliant">Compliant</option>
            <option value="Non-Compliant">Non-Compliant</option>
          </select>
          <select className="hh-select" style={{ width: 150 }} value={filter.reviewState} onChange={(e) => setFilter((f) => ({ ...f, reviewState: e.target.value }))}>
            <option value="">Last reviewed: any</option>
            <option value="never">Never reviewed</option>
            <option value="overdue">Overdue</option>
            <option value="due-soon">Due soon</option>
            <option value="current">Current</option>
          </select>
          {filtersActive && (
            <button className="hh-btn hh-btn-sm" onClick={() => setFilter(DEFAULT_GROUPS_FILTER)}>
              ✕ Clear filters
            </button>
          )}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="hh-state">
          <span>{all.length === 0 ? 'No groups synced yet — use Imports & Sync to pull from Graph.' : 'No groups match the current filters.'}</span>
        </div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="hh-table">
            <thead>
              <tr>
                <SortHeader col="displayName" label="Group Name" sortCol={filter.sortCol} sortDir={filter.sortDir} onSort={sort} />
                <th>Type</th>
                <th>Contains</th>
                <SortHeader col="memberCount" label="Members" sortCol={filter.sortCol} sortDir={filter.sortDir} onSort={sort} align="right" />
                <SortHeader col="ownerCount" label="Owners" sortCol={filter.sortCol} sortDir={filter.sortDir} onSort={sort} align="right" />
                <th>Role Assigned</th>
                <th>Apps Assigned</th>
                <SortHeader col="compliance" label="Compliance" sortCol={filter.sortCol} sortDir={filter.sortDir} onSort={sort} />
                <th>Last Reviewed</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((g) => {
                const comp = g.compliance || 'Needs Review'
                const lastReview = q.data.reviews
                  .filter((r) => r.groupId === g.groupId)
                  .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0]
                const types = g.memberTypes || []
                const hasUsers = types.includes('User') || types.includes('ServicePrincipal')
                const hasDevices = types.includes('Device')
                const gTotal = g.memberCount ?? (g.members || []).length
                const gReviewed = Math.min(Object.keys(g.memberStates || {}).length, gTotal)
                const gShowProg = gTotal > 0 && (g.membersLoaded || gReviewed > 0)
                const outcome =
                  entityFindingCount('group', g, q.data.findings) > 0 ? 'finding' : comp === 'Compliant' ? 'approved' : ''
                return (
                  <tr key={g.groupId}>
                    <td>
                      <Link to={`/identity/group-detail/${g.groupId}`} style={{ fontWeight: 500 }} onClick={saveScrollForBack}>
                        {g.displayName}
                      </Link>
                      {g.description && <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>{g.description.slice(0, 80)}</div>}
                    </td>
                    <td>
                      {g.securityEnabled && <span className="platform-pill platform-azure">Security</span>}{' '}
                      {g.isM365 && <span className="platform-pill" style={{ background: '#f0fdf4', color: '#166534' }}>M365</span>}{' '}
                      {g.isDynamic && <span className="platform-pill" style={{ background: '#fdf4ff', color: '#6b21a8' }}>Dynamic</span>}
                    </td>
                    <td>
                      {!g.membersLoaded ? (
                        <span style={{ color: 'var(--hh-text-light)', fontSize: 12 }}>—</span>
                      ) : hasUsers && hasDevices ? (
                        <span className="hh-badge hh-badge-warning">Mixed</span>
                      ) : hasDevices ? (
                        <span className="hh-badge hh-badge-info">Devices</span>
                      ) : hasUsers ? (
                        <span className="hh-badge hh-badge-neutral">Users</span>
                      ) : (
                        <span style={{ color: 'var(--hh-text-light)', fontSize: 12 }}>Empty</span>
                      )}
                    </td>
                    <td style={{ textAlign: 'right', minWidth: 84 }}>
                      {gTotal}
                      {gShowProg && (
                        <>
                          <div style={{ fontSize: 10, color: gReviewed === gTotal ? '#15803d' : 'var(--hh-text-light)' }}>
                            {gReviewed}/{gTotal} reviewed
                          </div>
                          <div style={{ height: 4, background: 'var(--hh-border-light)', borderRadius: 2, overflow: 'hidden', marginTop: 2 }}>
                            <div style={{ height: '100%', width: `${gTotal ? Math.round((gReviewed / gTotal) * 100) : 0}%`, background: gReviewed === gTotal ? '#16a34a' : '#2563eb' }} />
                          </div>
                        </>
                      )}
                    </td>
                    <td style={{ textAlign: 'right' }}>{g.ownerCount ?? (g.owners || []).length}</td>
                    <td>
                      {g.roleAssignments && g.roleAssignments.length > 0 ? (
                        <span className="hh-badge hh-badge-warning">Yes</span>
                      ) : (
                        <span className="hh-badge hh-badge-neutral">No</span>
                      )}
                    </td>
                    <td>
                      {g.appAssignments && g.appAssignments.length > 0 ? (
                        <span className="hh-badge hh-badge-warning">Yes</span>
                      ) : (
                        <span className="hh-badge hh-badge-neutral">No</span>
                      )}
                    </td>
                    <td>
                      <span className={`hh-badge ${complianceClass(comp)}`}>{comp}</span> <OutcomeBadge outcome={outcome} />
                    </td>
                    <td style={{ fontSize: 12, color: 'var(--hh-text-light)', whiteSpace: 'nowrap' }}>
                      {lastReview ? fmtDate(lastReview.createdAt) + ' ' : ''}
                      {comp !== 'Stale' && <ReviewStatusBadge status={reviewStatus(lastReview ? lastReview.createdAt : null)} />}
                    </td>
                    <td>
                      <button className="hh-btn hh-btn-sm" disabled={busyId === g.groupId} onClick={() => loadMembers(g.groupId)}>
                        {busyId === g.groupId ? '⏳' : g.membersLoaded ? '🔄' : '📥 Load Members'}
                      </button>{' '}
                      <button className="hh-btn hh-btn-sm" onClick={() => q.openReview('group', g.groupId)}>
                        Review
                      </button>{' '}
                      <Link className="hh-btn hh-btn-sm" to={`/identity/group-detail/${g.groupId}`} onClick={saveScrollForBack}>
                        Detail
                      </Link>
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
