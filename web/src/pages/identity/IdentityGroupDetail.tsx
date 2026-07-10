import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { callAction } from '../../lib/api'
import { genId } from '../../lib/util'
import {
  complianceClass,
  fmtDate,
  nextIdFindingNumber,
  riskBadgeClass,
  type GroupMember,
} from '../../lib/identity'
import { LoadGate } from './common'
import { useIdentity } from './identityStore'

function statePill(state?: string) {
  if (state === 'approved') return <span className="hh-badge hh-badge-success" style={{ fontSize: 10 }}>Approved</span>
  if (state === 'remove') return <span className="hh-badge hh-badge-danger" style={{ fontSize: 10 }}>Remove</span>
  if (state === 'finding') return <span className="hh-badge hh-badge-warning" style={{ fontSize: 10 }}>⚑ Finding Raised</span>
  return null
}
function rowTint(state?: string): React.CSSProperties {
  if (state === 'remove') return { background: 'rgba(220,38,38,0.04)' }
  if (state === 'finding') return { background: 'rgba(245,158,11,0.06)' }
  if (state === 'approved') return { background: 'rgba(22,163,74,0.05)' }
  return {}
}

export default function IdentityGroupDetail() {
  const q = useIdentity()
  const { groupId = '' } = useParams()
  const [loading, setLoading] = useState(false)
  const [ticketing, setTicketing] = useState(false)

  const gate = LoadGate()
  if (gate) return gate

  const g = q.data.groups.find((x) => x.groupId === groupId)
  if (!g)
    return (
      <div className="hh-state">
        <span>Group not found</span>
      </div>
    )

  const groupReviews = q.data.reviews
    .filter((r) => r.groupId === g.groupId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
  const groupFindings = q.data.findings.filter((f) => f.groupId === g.groupId)
  const comp = g.compliance || 'Needs Review'
  const ms = g.memberStates || {}

  const loadMembers = async () => {
    setLoading(true)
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
        const gg = d.groups.find((x) => x.groupId === groupId)
        if (!gg) return
        gg.members = payload.members || []
        gg.owners = payload.owners || []
        gg.memberCount = payload.memberCount || 0
        gg.ownerCount = payload.ownerCount || 0
        gg.membersLoaded = true
        gg.memberTypes = [...new Set(gg.members.map((m) => m.type))]
      })
    } catch (e) {
      q.toast('Failed to load members: ' + (e as Error).message)
    } finally {
      setLoading(false)
    }
  }

  // Push a FreshService ticket for this group with its full member roster
  // (display name + UPN). Requires members to be loaded first.
  const pushTicket = async () => {
    const members = g.members || []
    if (!members.length) {
      q.toast('Load members first, then push the ticket')
      return
    }
    setTicketing(true)
    q.toast('Creating FreshService ticket…')
    try {
      const roster = members
        .map((m) => `- ${m.displayName || '(no name)'}  <${m.upn || m.mail || m.id}>${m.type ? ' [' + m.type + ']' : ''}`)
        .join('\n')
      const owners = (g.owners || []).map((o) => `- ${o.displayName}${o.mail ? ' <' + o.mail + '>' : ''}`).join('\n')
      const description =
        `Security group review: ${g.displayName}\n` +
        `Type: ${[g.securityEnabled ? 'Security' : '', g.isM365 ? 'M365' : ''].filter(Boolean).join(' / ') || '—'}\n` +
        `Members: ${members.length} · Owners: ${(g.owners || []).length} · Compliance: ${g.compliance || 'Needs Review'}\n\n` +
        `Owners:\n${owners || '(none)'}\n\n` +
        `Members (display name / UPN):\n${roster}`
      const payload = await callAction<{ id?: string | number; url?: string; error?: string }>('freshservice-ticket', {
        body: {
          findingId: g.groupId,
          subject: `[Security Group] ${g.displayName} — access review`,
          description,
          recommendation: 'Review group membership; remove any accounts without a current business justification.',
          risk: 'Medium',
          product: 'Identity',
          entity: g.displayName,
          requesterEmail: q.userEmail,
        },
      })
      if (payload.error) throw new Error(payload.error)
      await q.save((d) => {
        const gg = d.groups.find((x) => x.groupId === groupId)
        if (gg) {
          ;(gg as unknown as { ticketId?: unknown; ticketUrl?: unknown }).ticketId = payload.id
          ;(gg as unknown as { ticketId?: unknown; ticketUrl?: unknown }).ticketUrl = payload.url
        }
      })
      q.toast('FreshService ticket #' + payload.id + ' created')
    } catch (e) {
      q.toast('Ticket failed — ' + (e as Error).message)
    } finally {
      setTicketing(false)
    }
  }

  const approveMember = async (m: GroupMember) => {
    await q.save((d) => {
      const gg = d.groups.find((x) => x.groupId === groupId)
      if (!gg) return
      gg.memberStates = gg.memberStates || {}
      gg.memberStates[m.id] = 'approved'
      d.reviews.push({
        id: genId(),
        groupId,
        groupName: gg.displayName,
        outcome: 'Member Approved',
        conclusion: `Member approved: ${m.displayName}`,
        notes: `Individual member approval — ${m.displayName} (${m.id})`,
        memberCount: (gg.members || []).length,
        createdAt: new Date().toISOString(),
        createdBy: q.userEmail,
      })
    })
    q.toast(`${m.displayName} approved`)
  }

  const removeMember = async (m: GroupMember) => {
    const now = new Date().toISOString()
    await q.save((d) => {
      const gg = d.groups.find((x) => x.groupId === groupId)
      if (!gg) return
      gg.memberStates = gg.memberStates || {}
      gg.memberStates[m.id] = 'remove'
      gg.compliance = 'Non-Compliant'
      d.findings.push({
        id: genId(),
        findingId: nextIdFindingNumber(d.config),
        createdAt: now,
        createdBy: q.userEmail,
        groupId,
        groupName: gg.displayName,
        memberId: m.id,
        risk: 'Medium',
        status: 'Open',
        description: `${m.displayName} (${m.id}) is a member of group "${gg.displayName}" and has been flagged for removal.`,
        recommendation: `Remove ${m.displayName} from "${gg.displayName}" in Entra ID after verifying no business justification exists.`,
        updatedAt: now,
        updatedBy: q.userEmail,
      })
    })
    q.toast(`✕ Flagged for removal: ${m.displayName} — finding raised`)
  }

  const flagMember = (m: GroupMember) => {
    const isDevice = m.type === 'Device'
    q.openFinding({
      subjectMode: 'group',
      groupId,
      groupMemberId: m.id,
      risk: 'Medium',
      status: 'Open',
      description: isDevice
        ? `Device with unexpected or unreviewed group membership: ${m.displayName} in group "${g.displayName}". Device membership requires verification that this device should have the access rights conferred by this group.`
        : `Inappropriate or unverified group member: ${m.displayName}${m.mail ? ' (' + m.mail + ')' : ''} in group "${g.displayName}". Member access requires review and justification.`,
      recommendation: isDevice
        ? `Verify that ${m.displayName} is a managed, compliant device that requires membership in "${g.displayName}". Remove from group if access is not required or device is unmanaged.`
        : `Verify business justification for ${m.displayName}'s membership. Remove from group if access is no longer required.`,
    })
  }

  const allMembers = g.members || []
  const users = allMembers.filter((m) => m.type === 'User' || m.type === 'ServicePrincipal' || m.type === 'Group')
  const devices = allMembers.filter((m) => m.type === 'Device')

  const MemberRow = ({ m, showEmail }: { m: GroupMember; showEmail: boolean }) => (
    <tr style={rowTint(ms[m.id])}>
      <td style={{ fontWeight: 500 }}>
        {m.displayName} {statePill(ms[m.id])}
      </td>
      {showEmail && <td style={{ fontSize: 12 }}>{m.mail || '—'}</td>}
      {showEmail && (
        <td>
          <span className="hh-badge hh-badge-neutral" style={{ fontSize: 10 }}>{m.type}</span>
        </td>
      )}
      <td style={{ whiteSpace: 'nowrap', display: 'flex', gap: 4 }}>
        <button className="hh-btn hh-btn-sm hh-btn-success" onClick={() => approveMember(m)}>✓ Approve</button>
        <button className="hh-btn hh-btn-sm hh-btn-danger" onClick={() => flagMember(m)}>⚑ Flag</button>
        <button className="hh-btn hh-btn-sm" style={{ background: '#fef3c7', color: '#92400e' }} onClick={() => removeMember(m)}>✕ Remove</button>
      </td>
    </tr>
  )

  return (
    <>
      <Link className="hh-btn hh-btn-sm" to="/identity/id-groups" style={{ marginBottom: 16, display: 'inline-block' }}>
        ← Back to groups
      </Link>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12, marginBottom: 20 }}>
        <div>
          <div style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 10, fontWeight: 600, letterSpacing: 2, textTransform: 'uppercase', color: 'var(--hh-coral)', marginBottom: 5 }}>
            Security group
          </div>
          <h1 style={{ margin: 0, fontFamily: 'var(--hh-font-accent)', fontSize: 26, fontWeight: 700, color: 'var(--hh-dark)', lineHeight: 1.15, overflowWrap: 'anywhere' }}>
            {g.displayName}
          </h1>
          <div style={{ fontFamily: 'var(--hh-font-body)', fontSize: 12.5, color: 'var(--hh-text-light)', marginTop: 5 }}>
            {g.description || 'No description'}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span className={`hh-badge ${complianceClass(comp)}`}>{comp}</span>
          <button className="hh-btn hh-btn-primary" onClick={() => q.openReview('group', g.groupId)}>📋 Review Group</button>
          <button className="hh-btn" onClick={() => q.openFinding({ subjectMode: 'group', groupId: g.groupId })}>🔍 Raise Finding</button>
          <button className="hh-btn" disabled={ticketing} onClick={pushTicket} title="Create a FreshService ticket with the full member roster">
            {ticketing ? '⏳…' : '📤 FreshService'}
          </button>
          {(() => {
            const flagged = (g.members || []).filter((m) => (g.memberStates || {})[m.id] === 'remove')
            return flagged.length ? (
              <button
                className="hh-btn"
                style={{ background: '#b45309', color: '#fff' }}
                title="Generate an expert-reviewed Azure Cloud Shell command to remove the flagged members"
                onClick={() =>
                  q.openAzureRemoval(
                    {
                      kind: 'group-members',
                      groupId: g.groupId,
                      groupName: g.displayName,
                      items: flagged.map((m) => ({ id: m.id, label: m.displayName, detail: m.upn || m.mail })),
                    },
                    `Remove ${flagged.length} member(s) from “${g.displayName}”`,
                  )
                }
              >
                ☁️ Azure removal ({flagged.length})
              </button>
            ) : null
          })()}
        </div>
      </div>

      <div className="hh-grid hh-grid-4" style={{ marginBottom: 24 }}>
        <div className="hh-card stat-card stat-frost">
          <div className="stat-label">Members</div>
          <div className="stat-value">{g.membersLoaded ? (g.members || []).length : (g.memberCount ?? '—')}</div>
          {!g.membersLoaded && <div className="stat-sub">not loaded</div>}
        </div>
        <div className="hh-card stat-card stat-violet">
          <div className="stat-label">Owners</div>
          <div className="stat-value">{g.membersLoaded ? (g.owners || []).length : (g.ownerCount ?? '—')}</div>
        </div>
        <div className="hh-card stat-card stat-mint">
          <div className="stat-label">Reviews</div>
          <div className="stat-value">{groupReviews.length}</div>
        </div>
        <div className="hh-card stat-card stat-warning">
          <div className="stat-label">Findings</div>
          <div className="stat-value">{groupFindings.filter((f) => f.status !== 'Resolved').length} open</div>
        </div>
      </div>

      <div className="hh-grid hh-grid-2" style={{ marginBottom: 24 }}>
        <div className="hh-card">
          <div className="hh-card-header">
            <span className="hh-card-title">Owners ({(g.owners || []).length})</span>
          </div>
          {(g.owners || []).length === 0 ? (
            <div style={{ fontSize: 13, color: 'var(--hh-text-light)', padding: '8px 0' }}>No owners — this is a finding risk.</div>
          ) : (
            <table className="hh-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Type</th>
                </tr>
              </thead>
              <tbody>
                {(g.owners || []).map((o, i) => (
                  <tr key={i}>
                    <td style={{ fontWeight: 500 }}>{o.displayName}</td>
                    <td style={{ fontSize: 12 }}>{o.mail || '—'}</td>
                    <td>
                      <span className="hh-badge hh-badge-neutral" style={{ fontSize: 10 }}>{o.type || 'User'}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="hh-card">
          <div className="hh-card-header">
            <span className="hh-card-title">Group Info</span>
          </div>
          <table className="hh-table">
            <tbody>
              <tr><td style={{ color: 'var(--hh-text-light)', width: 140 }}>Group ID</td><td className="mono" style={{ fontSize: 11 }}>{g.groupId}</td></tr>
              <tr><td style={{ color: 'var(--hh-text-light)' }}>Mail Nickname</td><td>{g.mailNickname || '—'}</td></tr>
              <tr><td style={{ color: 'var(--hh-text-light)' }}>Security Enabled</td><td>{g.securityEnabled ? '✅ Yes' : 'No'}</td></tr>
              <tr><td style={{ color: 'var(--hh-text-light)' }}>M365 Group</td><td>{g.isM365 ? 'Yes' : 'No'}</td></tr>
              <tr><td style={{ color: 'var(--hh-text-light)' }}>Membership</td><td>{g.isDynamic ? 'Dynamic' : 'Assigned'}</td></tr>
              {g.isDynamic && g.membershipRule && (
                <tr><td style={{ color: 'var(--hh-text-light)' }}>Rule</td><td className="mono" style={{ fontSize: 11 }}>{g.membershipRule.slice(0, 120)}</td></tr>
              )}
              <tr><td style={{ color: 'var(--hh-text-light)' }}>Created</td><td>{g.createdDateTime ? fmtDate(g.createdDateTime) : '—'}</td></tr>
              <tr><td style={{ color: 'var(--hh-text-light)' }}>Last Synced</td><td>{g.lastSyncedAt ? fmtDate(g.lastSyncedAt) : '—'}</td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="hh-card" style={{ marginBottom: 24 }}>
        {!g.membersLoaded ? (
          <>
            <div className="hh-card-header">
              <span className="hh-card-title">Members</span>
            </div>
            <div style={{ padding: '16px 0', display: 'flex', alignItems: 'center', gap: 12 }}>
              <button className="hh-btn hh-btn-primary" disabled={loading} onClick={loadMembers}>
                {loading ? '⏳ Loading…' : '📥 Load Members & Owners'}
              </button>
              <span style={{ fontSize: 13, color: 'var(--hh-text-light)' }}>Members are loaded on demand — click to fetch from Graph.</span>
            </div>
          </>
        ) : (
          <>
            <div className="hh-card-header">
              <span className="hh-card-title">Members ({allMembers.length})</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>
                  {users.length} user/SP · {devices.length} device{devices.length !== 1 ? 's' : ''}
                </span>
                <button className="hh-btn hh-btn-sm" disabled={loading} onClick={loadMembers}>🔄 Refresh</button>
              </div>
            </div>
            {allMembers.length === 0 && <div style={{ fontSize: 13, color: 'var(--hh-text-light)', padding: '8px 0' }}>No members.</div>}
            {users.length > 0 && (
              <>
                <div style={{ fontSize: 12, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--hh-text-light)', margin: '12px 0 6px' }}>
                  👤 Users & Service Principals ({users.length})
                </div>
                <div style={{ overflowX: 'auto' }}>
                  <table className="hh-table">
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>Email / UPN</th>
                        <th>Type</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>{users.map((m) => <MemberRow key={m.id} m={m} showEmail />)}</tbody>
                  </table>
                </div>
              </>
            )}
            {devices.length > 0 && (
              <>
                <div style={{ fontSize: 12, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--hh-text-light)', margin: '16px 0 6px' }}>
                  💻 Devices ({devices.length})
                </div>
                <div style={{ overflowX: 'auto' }}>
                  <table className="hh-table">
                    <thead>
                      <tr>
                        <th>Device Name</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>{devices.map((m) => <MemberRow key={m.id} m={m} showEmail={false} />)}</tbody>
                  </table>
                </div>
              </>
            )}
          </>
        )}
      </div>

      <div className="hh-card" style={{ marginBottom: 24 }}>
        <div className="hh-card-header">
          <span className="hh-card-title">Review History ({groupReviews.length})</span>
        </div>
        {groupReviews.length === 0 ? (
          <div style={{ fontSize: 13, color: 'var(--hh-text-light)', padding: '8px 0' }}>No reviews yet.</div>
        ) : (
          <div className="review-timeline">
            {groupReviews.map((rv) => (
              <div className="review-entry" key={rv.id}>
                <div className="review-meta">
                  {fmtDate(rv.createdAt)} · {rv.createdBy || '—'} · <strong>{rv.outcome || '—'}</strong>
                </div>
                <div className="review-conclusion">{rv.conclusion || '—'}</div>
                {rv.notes && <div style={{ fontSize: 12, color: 'var(--hh-text-light)', marginTop: 2 }}>{rv.notes}</div>}
              </div>
            ))}
          </div>
        )}
      </div>

      {groupFindings.length > 0 && (
        <div className="hh-card">
          <div className="hh-card-header">
            <span className="hh-card-title">Findings ({groupFindings.length})</span>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table className="hh-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Risk</th>
                  <th>Status</th>
                  <th>Description</th>
                  <th>Opened</th>
                </tr>
              </thead>
              <tbody>
                {groupFindings.map((f) => (
                  <tr key={f.id}>
                    <td className="mono">{f.findingId || '—'}</td>
                    <td>
                      <span className={`hh-badge ${riskBadgeClass(f.risk)}`}>{f.risk || '—'}</span>
                    </td>
                    <td>
                      <span className="hh-badge hh-badge-neutral">{f.status || '—'}</span>
                    </td>
                    <td>{(f.description || '').slice(0, 100)}</td>
                    <td style={{ fontSize: 12 }}>{fmtDate(f.createdAt)}</td>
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
