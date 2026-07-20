import { useState } from 'react'
import PageHeader from '../../components/PageHeader'
import SearchBox from '../../components/ui/SearchBox'
import ExportMenu from '../../components/ui/ExportMenu'
import { genId } from '../../lib/util'
import {
  DEFAULT_ROLES_FILTER,
  buildRoleRemovalScript,
  complianceClass,
  entityFindingCount,
  exportDirectoryRolesCsv,
  exportRolesCsv,
  filterRoles,
  fmtDate,
  getPrivRoleCadence,
  reviewStatus,
  setPrivRoleCadence,
  type DirectoryRole,
  type DirRoleMember,
  type RoleAssignment,
  type RolesFilter,
} from '../../lib/identity'
import { AzureRemovalButton, EYEBROW, LoadGate, OutcomeBadge, ReviewStatusBadge, SortHeader } from './common'
import { useIdentity } from './identityStore'

export default function IdentityRoles() {
  const q = useIdentity()
  const [filter, setFilter] = useState<RolesFilter>(DEFAULT_ROLES_FILTER)
  const [cadence, setCadence] = useState(getPrivRoleCadence())
  const [busy, setBusy] = useState('')
  const [vanta, setVanta] = useState<{ busy: boolean; ok?: boolean; msg: string }>({ busy: false, msg: '' })

  const gate = LoadGate()
  if (gate) return gate

  const { roles, directoryRoles, roleReviews, findings } = q.data
  const filtered = filterRoles(roles, filter)
  const scopeLevels = [...new Set(roles.map((r) => r.scopeLevel).filter(Boolean))].sort() as string[]
  const principalTypes = [...new Set(roles.map((r) => r.principalType).filter(Boolean))].sort() as string[]
  const markedCount = roles.filter((r) => r.pendingRemoval).length

  const sort = (col: string) =>
    setFilter((f) => (f.sortCol === col ? { ...f, sortDir: (f.sortDir * -1) as 1 | -1 } : { ...f, sortCol: col, sortDir: 1 }))

  const runSync = async (which: string, label: string, setName: string) => {
    setBusy(setName)
    q.toast(`Syncing ${label}…`)
    try {
      const p = await q.runAutoSync(which)
      if (which === 'roles') q.toast(p.skipped ? 'Assignment sync: ' + p.skipped : `Assignments synced: ${p.total} (${p.added} new, ${p.updated} updated)`)
      else {
        if (p.privAdditions) q.toast(`⚠ ${p.privAdditions} new privileged role member(s) — alert sent`)
        q.toast(`Directory roles synced: ${p.dirRolesTotal}.`)
      }
    } catch (e) {
      q.toast(`${label} sync failed — ` + (e as Error).message)
    } finally {
      setBusy('')
    }
  }

  /* ---- Vanta evidence push ----
     GET /api/db?action=vanta-push&type=azure-roles → server builds a timestamped
     CSV of privileged-role review outcomes and uploads it to the "Privileged
     Access Review" Vanta document. Direct fetch (not callAction) so we can read
     the JSON error body the backend returns on non-200 (e.g. not-configured). */
  const pushToVanta = async () => {
    setVanta({ busy: true, msg: '' })
    q.toast('Pushing privileged-role evidence to Vanta…')
    try {
      const res = await fetch('/api/db?action=vanta-push&type=azure-roles')
      const data = await res.json().catch(() => ({} as Record<string, unknown>))
      if (res.ok && data.success) {
        setVanta({ busy: false, ok: true, msg: `✓ Uploaded ${data.filename} to Vanta` })
        q.toast(`Evidence pushed to Vanta — ${data.filename}`)
      } else {
        const msg = (data.vantaResponse as { message?: string })?.message || (data.error as string) || `Vanta returned ${data.vantaStatus ?? res.status}`
        setVanta({ busy: false, ok: false, msg: '✕ ' + msg })
        q.toast('Vanta push failed — ' + msg)
      }
    } catch (e) {
      setVanta({ busy: false, ok: false, msg: '✕ ' + (e as Error).message })
      q.toast('Vanta push error — ' + (e as Error).message)
    }
  }

  /* ---- ARM assignment actions ---- */
  const approveArm = async (r: RoleAssignment) => {
    await q.save((d) => {
      const x = d.roles.find((a) => a.assignmentId === r.assignmentId)
      if (!x) return
      const now = new Date().toISOString()
      x.compliance = 'Compliant'
      x.lastReviewedAt = now
      x.lastReviewedBy = q.userEmail
      d.roleReviews.push({ id: genId(), assignmentId: r.assignmentId, principalName: r.principalName, roleName: r.roleName, action: 'Approved', createdAt: now, createdBy: q.userEmail })
    })
    q.toast(`Approved: ${r.principalName} — ${r.roleName}`)
  }
  const flagArm = (r: RoleAssignment) =>
    q.openFinding({
      subjectMode: 'role',
      subjectLabel: `Azure Role — ${r.roleName} (${r.principalName})`,
      assignmentId: r.assignmentId,
      risk: r.roleName.includes('Owner') || r.roleName.includes('Contributor') ? 'High' : 'Medium',
      status: 'Open',
      description: `Role assignment requires review: ${r.principalName} (${r.principalType}) holds the "${r.roleName}" role at ${r.scopeLevel} scope${r.resourceGroup ? ` (resource group: ${r.resourceGroup})` : ''}.`,
      recommendation: 'Verify that this role assignment is still required and that least-privilege principles have been applied. Remove or downscope if no longer justified.',
    })
  const toggleRemoval = async (r: RoleAssignment) => {
    await q.save((d) => {
      const x = d.roles.find((a) => a.assignmentId === r.assignmentId)
      if (!x) return
      const now = new Date().toISOString()
      x.pendingRemoval = !x.pendingRemoval
      if (x.pendingRemoval) {
        x.removalMarkedAt = now
        x.removalMarkedBy = q.userEmail
        x.compliance = 'Non-Compliant'
        x.lastReviewedAt = now
        x.lastReviewedBy = q.userEmail
        d.roleReviews.push({ id: genId(), assignmentId: r.assignmentId, principalName: r.principalName, roleName: r.roleName, action: 'Marked for Removal', createdAt: now, createdBy: q.userEmail })
      } else {
        x.removalMarkedAt = undefined
        x.removalMarkedBy = undefined
      }
    })
    q.toast(r.pendingRemoval ? 'Removal mark cleared' : `Marked for removal: ${r.principalName}`)
  }
  const removalScript = () => {
    const marked = roles.filter((r) => r.pendingRemoval)
    if (!marked.length) {
      q.toast('No assignments marked for removal')
      return
    }
    q.openRoleRemoval(buildRoleRemovalScript(marked, q.userEmail), marked.length)
  }

  /* ---- directory role actions ---- */
  const approveDirRole = async (role: DirectoryRole) => {
    await q.save((d) => {
      const r = d.directoryRoles.find((x) => x.roleId === role.roleId)
      if (!r) return
      const now = new Date().toISOString()
      r.compliance = 'Compliant'
      r.lastReviewedAt = now
      r.lastReviewedBy = q.userEmail
      r.changes = null
      d.roleReviews.push({ id: genId(), assignmentId: role.roleId, roleName: r.roleName, action: 'Approved — Directory Role', createdAt: now, createdBy: q.userEmail })
    })
    q.toast(`Approved: ${role.roleName} (${role.memberCount} members)`)
  }
  const flagDirRole = (role: DirectoryRole) =>
    q.openFinding({
      subjectMode: 'role',
      subjectLabel: `Directory Role — ${role.roleName}`,
      assignmentId: role.roleId,
      risk: role.isPrivileged ? 'High' : 'Medium',
      status: 'Open',
      description: `Directory role "${role.roleName}" has ${role.memberCount} member(s) and requires review. ${(role.members || []).map((m) => m.displayName + (m.upn ? ` (${m.upn})` : '')).join(', ')}`,
      recommendation: 'Verify all members are authorised to hold this role. Remove any accounts that no longer require it. Confirm break-glass accounts are appropriately secured.',
    })
  const approveDirMember = async (role: DirectoryRole, m: DirRoleMember) => {
    let full = false
    await q.save((d) => {
      const r = d.directoryRoles.find((x) => x.roleId === role.roleId)
      if (!r) return
      const now = new Date().toISOString()
      r.memberStates = r.memberStates || {}
      r.memberStates[m.id] = 'approved'
      d.roleReviews.push({ id: genId(), assignmentId: role.roleId, roleName: r.roleName, memberId: m.id, memberName: m.displayName, memberUpn: m.upn, action: 'Member Approved', createdAt: now, createdBy: q.userEmail })
      const allApproved = (r.members || []).length > 0 && (r.members || []).every((x) => r.memberStates![x.id] === 'approved')
      if (allApproved) {
        r.compliance = 'Compliant'
        r.lastReviewedAt = now
        r.lastReviewedBy = q.userEmail
        r.changes = null
        full = true
      }
    })
    q.toast(full ? `✓ ${m.displayName} — role fully reviewed` : `✓ Approved: ${m.displayName}`)
  }
  const removeDirMember = async (role: DirectoryRole, m: DirRoleMember) => {
    const now = new Date().toISOString()
    await q.save((d) => {
      const r = d.directoryRoles.find((x) => x.roleId === role.roleId)
      if (!r) return
      r.memberStates = r.memberStates || {}
      r.memberStates[m.id] = 'remove'
      d.roleReviews.push({ id: genId(), assignmentId: role.roleId, roleName: r.roleName, memberId: m.id, memberName: m.displayName, memberUpn: m.upn, action: 'Flagged for Removal', createdAt: now, createdBy: q.userEmail })
      d.findings.push({
        id: genId(),
        findingId: (() => {
          const n = d.config.nextFindingNumber || 1
          d.config.nextFindingNumber = n + 1
          return 'IDF-' + String(n).padStart(4, '0')
        })(),
        createdAt: now,
        createdBy: q.userEmail,
        groupId: '',
        groupName: `Directory Role — ${r.roleName}`,
        assignmentId: role.roleId,
        memberId: m.id,
        risk: r.isPrivileged ? 'High' : 'Medium',
        status: 'Open',
        description: `${m.displayName} (${m.upn || m.id}) is assigned the "${r.roleName}" directory role and has been flagged for removal.`,
        recommendation: `Remove ${m.displayName} from the "${r.roleName}" role in Entra ID. Verify no business justification exists for this assignment.`,
        updatedAt: now,
        updatedBy: q.userEmail,
      })
    })
    q.toast(`✕ Flagged for removal: ${m.displayName} — finding raised`)
  }
  const investigateDirMember = (role: DirectoryRole, m: DirRoleMember) =>
    q.openFinding({
      subjectMode: 'role',
      subjectLabel: `Directory Role — ${role.roleName} · ${m.displayName}`,
      assignmentId: role.roleId,
      dirMemberId: m.id,
      risk: role.isPrivileged ? 'High' : 'Medium',
      status: 'Open',
      description: `Investigating: ${m.displayName}${m.upn ? ` (${m.upn})` : ''} holds the "${role.roleName}" directory role. Assignment requires justification and review.`,
      recommendation: `Obtain documented business justification for ${m.displayName}'s assignment to "${role.roleName}". Verify the assignment is time-bound where possible and follows least-privilege principles.`,
    })

  const DirRoleCard = ({ role }: { role: DirectoryRole }) => {
    const comp = role.compliance || 'Needs Review'
    const lastRev = roleReviews
      .filter((v) => v.assignmentId === role.roleId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0]
    const members = role.members || []
    const membersLoaded = Array.isArray(role.members)
    const memberStates = role.memberStates || {}
    const fullyApproved = comp === 'Compliant' || (membersLoaded && members.length > 0 && members.every((m) => memberStates[m.id] === 'approved'))
    const cardStyle: React.CSSProperties = fullyApproved
      ? { background: 'rgba(22,163,74,0.09)', borderLeft: '4px solid #16a34a' }
      : role.isPrivileged
        ? { borderLeft: '3px solid var(--hh-danger)' }
        : {}
    return (
      <div className="hh-card" style={{ marginBottom: 12, ...cardStyle }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 8 }}>
          <div>
            <div style={{ fontWeight: 600, fontSize: 14 }}>
              {role.roleName}
              {role.isPrivileged && <span className="hh-badge hh-badge-danger" style={{ fontSize: 10, marginLeft: 6 }}>Privileged</span>}
              {fullyApproved && <span className="hh-badge hh-badge-success" style={{ fontSize: 10, marginLeft: 6 }}>✓ Reviewed</span>}
            </div>
            {role.description && <div style={{ fontSize: 12, color: 'var(--hh-text-light)', marginTop: 2 }}>{role.description.slice(0, 120)}</div>}
          </div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0 }}>
            <span className={`hh-badge ${complianceClass(comp)}`}>{comp}</span>
            <ReviewStatusBadge status={reviewStatus(role.lastReviewedAt || null, role.isPrivileged ? cadence : undefined)} />
            {lastRev && <span style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>Reviewed {fmtDate(lastRev.createdAt)}</span>}
            <button className="hh-btn hh-btn-sm" onClick={() => approveDirRole(role)}>✓ Approve All</button>
            <button className="hh-btn hh-btn-sm" style={{ background: 'var(--hh-danger)', color: '#fff' }} onClick={() => flagDirRole(role)}>⚑ Flag Role</button>
          </div>
        </div>
        {role.changes && (role.changes.added.length || role.changes.removed.length) ? (
          <div style={{ marginTop: 8, padding: '8px 10px', background: 'rgba(245,158,11,0.10)', border: '1px solid #f59e0b', borderRadius: 6, fontSize: 12 }}>
            <strong>⚠ Membership changed since last sync</strong> ({fmtDate(role.changes.at)})
            {role.changes.added.length > 0 && <div style={{ color: '#b45309' }}>+ Added: {role.changes.added.join(', ')}</div>}
            {role.changes.removed.length > 0 && <div style={{ color: 'var(--hh-text-light)' }}>− Removed: {role.changes.removed.join(', ')}</div>}
          </div>
        ) : null}
        {!membersLoaded ? (
          <div style={{ marginTop: 8, fontSize: 12, color: 'var(--hh-text-light)' }}>Member list not loaded — run Sync Directory Roles to populate.</div>
        ) : members.length === 0 ? (
          <div style={{ marginTop: 8, fontSize: 12, color: 'var(--hh-text-light)' }}>No members</div>
        ) : (
          <div style={{ marginTop: 10, overflowX: 'auto' }}>
            <table className="hh-table" style={{ fontSize: 12 }}>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>UPN / Identity</th>
                  <th>Type</th>
                  <th>Assignment</th>
                  <th>Via</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {members.map((m) => {
                  const mstate = memberStates[m.id] || 'none'
                  const tint: React.CSSProperties = mstate === 'remove' ? { background: 'rgba(220,38,38,0.04)' } : mstate === 'finding' ? { background: 'rgba(245,158,11,0.06)' } : {}
                  return (
                    <tr key={m.id} style={tint}>
                      <td style={{ fontWeight: 500 }}>
                        {m.displayName || '—'}{' '}
                        {mstate === 'approved' && <span className="hh-badge hh-badge-success" style={{ fontSize: 10 }}>Approved</span>}
                        {mstate === 'remove' && <span className="hh-badge hh-badge-danger" style={{ fontSize: 10 }}>Remove</span>}
                        {mstate === 'finding' && <span className="hh-badge hh-badge-warning" style={{ fontSize: 10 }}>⚑ Finding Raised</span>}
                      </td>
                      <td style={{ color: 'var(--hh-text-light)' }}>{m.upn || '—'}</td>
                      <td>{m.type === 'User' ? '👤' : m.type === 'Group' ? '👥' : '⚙️'} {m.type}</td>
                      <td>
                        {m.assignmentType === 'Eligible' ? (
                          <span className="hh-badge hh-badge-warning" style={{ fontSize: 10 }}>Eligible (PIM)</span>
                        ) : m.assignmentType === 'Activated' ? (
                          <span className="hh-badge hh-badge-info" style={{ fontSize: 10 }}>Activated</span>
                        ) : (
                          <span className="hh-badge hh-badge-neutral" style={{ fontSize: 10 }}>Permanent</span>
                        )}
                      </td>
                      <td style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>{m.via || 'Direct'}</td>
                      <td style={{ whiteSpace: 'nowrap', display: 'flex', gap: 4 }}>
                        <button className="hh-btn hh-btn-sm" style={{ fontSize: 11, padding: '2px 8px' }} onClick={() => approveDirMember(role, m)}>✓</button>
                        <button className="hh-btn hh-btn-sm" style={{ fontSize: 11, padding: '2px 8px', background: '#fef3c7', color: '#92400e' }} onClick={() => removeDirMember(role, m)}>✕ Remove</button>
                        <button className="hh-btn hh-btn-sm" style={{ fontSize: 11, padding: '2px 8px' }} onClick={() => investigateDirMember(role, m)}>🔍</button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    )
  }

  const privileged = directoryRoles.filter((r) => r.isPrivileged).sort((a, b) => (b.memberCount || 0) - (a.memberCount || 0))
  const other = directoryRoles.filter((r) => !r.isPrivileged).sort((a, b) => a.roleName.localeCompare(b.roleName))

  return (
    <>
      <PageHeader eyebrow={EYEBROW} title="Azure Roles" />
      <div className="hh-toolbar">
        <div className="hh-toolbar-group">
          <span className="hh-badge hh-badge-neutral">{roles.length} ARM assignments</span>
          {directoryRoles.length > 0 && (
            <span className="hh-badge hh-badge-danger">{directoryRoles.filter((r) => r.isPrivileged).length} privileged dir roles</span>
          )}
        </div>
        <div className="hh-toolbar-group">
          <button className="hh-btn hh-btn-primary" disabled={busy === 'arm'} onClick={() => runSync('roles', 'Azure role assignments', 'arm')}>
            {busy === 'arm' ? '⏳ Syncing…' : '🔄 Sync Assignments'}
          </button>
          <button className="hh-btn" disabled={busy === 'dir'} onClick={() => runSync('dirroles', 'Entra directory roles', 'dir')}>
            {busy === 'dir' ? '⏳ Syncing…' : '🔄 Sync Directory Roles'}
          </button>
          <ExportMenu label="📤 Assignments…" viewCount={filtered.length} allCount={roles.length} onExport={(scope) => exportRolesCsv(scope, roles, filtered)} />
          <button className="hh-btn" title="Export directory role members as CSV" onClick={() => exportDirectoryRolesCsv(directoryRoles)}>📤 Dir roles</button>
          {markedCount > 0 && (
            <button className="hh-btn" style={{ background: '#b45309', color: '#fff' }} onClick={removalScript}>🧾 Removal Script ({markedCount})</button>
          )}
          <AzureRemovalButton
            request={{
              kind: 'arm-roles',
              items: roles
                .filter((r) => r.pendingRemoval)
                .map((r) => ({ id: r.assignmentId, label: r.principalName, detail: r.roleName })),
            }}
            title="Delete marked Azure role assignment(s)"
            label="Azure command"
          />
          <AzureRemovalButton
            request={{
              kind: 'dir-role-members',
              items: directoryRoles.flatMap((dr) =>
                (dr.members || [])
                  .filter((m) => (dr.memberStates || {})[m.id] === 'remove')
                  .map((m) => ({ id: m.id, roleId: dr.roleId, label: m.displayName || m.upn || m.id, detail: dr.roleName })),
              ),
            }}
            title="Remove flagged directory-role member(s)"
            label="Dir-role removal"
          />
          <SearchBox value={filter.search} placeholder="Search roles…" width={200} onSubmit={(v) => setFilter((f) => ({ ...f, search: v }))} />
          <select className="hh-select" style={{ width: 150 }} value={filter.compliance} onChange={(e) => setFilter((f) => ({ ...f, compliance: e.target.value }))}>
            <option value="">All compliance</option>
            <option value="Needs Review">Needs Review</option>
            <option value="Compliant">Compliant</option>
            <option value="Non-Compliant">Non-Compliant</option>
          </select>
          <select className="hh-select" style={{ width: 150 }} value={filter.scopeLevel} onChange={(e) => setFilter((f) => ({ ...f, scopeLevel: e.target.value }))}>
            <option value="">All scopes</option>
            {scopeLevels.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <select className="hh-select" style={{ width: 150 }} value={filter.principalType} onChange={(e) => setFilter((f) => ({ ...f, principalType: e.target.value }))}>
            <option value="">All principal types</option>
            {principalTypes.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="hh-card" style={{ marginBottom: 20, borderLeft: '4px solid var(--hh-primary, #2563eb)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontWeight: 600, fontSize: 14 }}>🏅 Push Evidence to Vanta</div>
            <div style={{ fontSize: 12, color: 'var(--hh-text-light)', marginTop: 2, maxWidth: 620 }}>
              Uploads a timestamped CSV of privileged-role review outcomes to the <strong>Privileged Access Review</strong>{' '}
              document in Vanta. Run this after completing a review cycle to file the audit evidence.
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
            {vanta.msg && (
              <span style={{ fontSize: 13, color: vanta.ok ? 'var(--hh-success, #16a34a)' : 'var(--hh-danger)' }}>{vanta.msg}</span>
            )}
            <button className="hh-btn hh-btn-primary" disabled={vanta.busy} onClick={pushToVanta}>
              {vanta.busy ? '⏳ Pushing…' : '📤 Push to Vanta'}
            </button>
          </div>
        </div>
      </div>

      {directoryRoles.length > 0 && (
        <div style={{ marginBottom: 24 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--hh-danger)', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            ⚠️ Privileged Directory Roles ({privileged.length})
            <span style={{ fontSize: 11, fontWeight: 400, color: 'var(--hh-text-light)' }}>Global Admin, Security Admin, and other high-privilege Entra ID roles</span>
            <span style={{ fontSize: 11, fontWeight: 400, color: 'var(--hh-text-light)', marginLeft: 'auto' }}>
              Review every
              <input
                type="number"
                min={1}
                value={cadence}
                className="hh-input"
                style={{ width: 56, display: 'inline-block', padding: '2px 4px', margin: '0 2px' }}
                onChange={(e) => {
                  setPrivRoleCadence(e.target.value)
                  setCadence(getPrivRoleCadence())
                }}
              />{' '}
              days
            </span>
          </div>
          {privileged.map((r) => <DirRoleCard key={r.roleId} role={r} />)}
          {other.length > 0 && (
            <details style={{ marginTop: 16 }}>
              <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 500, color: 'var(--hh-text-light)', padding: '4px 0' }}>
                Other Directory Roles ({other.length})
              </summary>
              <div style={{ marginTop: 10 }}>{other.map((r) => <DirRoleCard key={r.roleId} role={r} />)}</div>
            </details>
          )}
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--hh-dark)', margin: '10px 0' }}>Azure ARM Role Assignments ({roles.length})</div>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="hh-state">
          <span>{roles.length === 0 ? 'No ARM role assignments synced yet — click Sync Assignments to pull from Azure.' : 'No assignments match the current filters.'}</span>
        </div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="hh-table">
            <thead>
              <tr>
                <SortHeader col="principalName" label="Principal" sortCol={filter.sortCol} sortDir={filter.sortDir} onSort={sort} />
                <SortHeader col="principalType" label="Type" sortCol={filter.sortCol} sortDir={filter.sortDir} onSort={sort} />
                <SortHeader col="roleName" label="Role" sortCol={filter.sortCol} sortDir={filter.sortDir} onSort={sort} />
                <SortHeader col="scopeLevel" label="Scope" sortCol={filter.sortCol} sortDir={filter.sortDir} onSort={sort} />
                <SortHeader col="resourceGroup" label="Resource Group" sortCol={filter.sortCol} sortDir={filter.sortDir} onSort={sort} />
                <SortHeader col="compliance" label="Compliance" sortCol={filter.sortCol} sortDir={filter.sortDir} onSort={sort} />
                <th>Last Reviewed</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => {
                const comp = r.compliance || 'Needs Review'
                const lastRev = roleReviews
                  .filter((v) => v.assignmentId === r.assignmentId)
                  .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0]
                const typeIcon = r.principalType === 'User' ? '👤' : r.principalType === 'Group' ? '👥' : r.principalType === 'Service Principal' ? '⚙️' : '❓'
                const outcome = r.pendingRemoval
                  ? 'removal'
                  : entityFindingCount('role', r, findings) > 0
                    ? 'finding'
                    : comp === 'Compliant'
                      ? 'approved'
                      : ''
                return (
                  <tr key={r.assignmentId} style={comp === 'Compliant' ? { background: 'rgba(22,163,74,0.06)' } : {}}>
                    <td>
                      <strong>{r.principalName}</strong>
                      {r.principalEmail && <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>{r.principalEmail}</div>}
                    </td>
                    <td>{typeIcon} {r.principalType}</td>
                    <td><strong>{r.roleName}</strong></td>
                    <td>
                      {r.scopeLevel === 'Subscription' ? (
                        <span className="platform-pill platform-azure">Sub</span>
                      ) : r.scopeLevel === 'Resource Group' ? (
                        <span className="platform-pill" style={{ background: '#f0fdf4', color: '#166534' }}>RG</span>
                      ) : (
                        <span className="platform-pill" style={{ background: '#fdf4ff', color: '#6b21a8' }}>Resource</span>
                      )}
                    </td>
                    <td style={{ fontSize: 12 }}>{r.resourceGroup || '—'}</td>
                    <td>
                      <span className={`hh-badge ${complianceClass(comp)}`}>{comp}</span> <OutcomeBadge outcome={outcome} />
                    </td>
                    <td style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>{lastRev ? fmtDate(lastRev.createdAt) : '—'}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button className="hh-btn hh-btn-sm" onClick={() => approveArm(r)}>✓ Approve</button>{' '}
                      <button className="hh-btn hh-btn-sm" style={{ background: 'var(--hh-danger)', color: '#fff' }} onClick={() => flagArm(r)}>⚑ Flag</button>{' '}
                      <button className="hh-btn hh-btn-sm" style={r.pendingRemoval ? { background: '#b45309', color: '#fff' } : {}} onClick={() => toggleRemoval(r)}>
                        {r.pendingRemoval ? '✓ Marked' : '⨯ Remove'}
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
