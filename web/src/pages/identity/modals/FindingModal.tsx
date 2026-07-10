import { useState } from 'react'
import Modal from '../../../components/ui/Modal'
import { genId } from '../../../lib/util'
import { nextIdFindingNumber, type Finding } from '../../../lib/identity'
import { useIdentity, type FindingInit } from '../identityStore'

export default function FindingModal({ init }: { init: FindingInit }) {
  const { data, save, close, toast, userEmail } = useIdentity()
  const existing = init.editId ? data.findings.find((f) => f.id === init.editId) : undefined
  // On edit, the edit entry point supplies no subjectMode/linkage — derive both
  // from the existing record so a non-group finding isn't stripped to "Ungrouped".
  const mode =
    init.subjectMode ??
    (existing?.assignmentId
      ? 'role'
      : existing?.accountId
        ? 'guest'
        : existing?.appId
          ? 'app'
          : 'group')

  const [groupId, setGroupId] = useState(init.groupId || existing?.groupId || '')
  const [risk, setRisk] = useState(init.risk || existing?.risk || 'Medium')
  const [status, setStatus] = useState(init.status || existing?.status || 'Open')
  const [description, setDescription] = useState(init.description || existing?.description || '')
  const [recommendation, setRecommendation] = useState(init.recommendation || existing?.recommendation || '')

  const label = mode === 'group' ? 'Group' : mode === 'role' ? 'Role / Assignment' : mode === 'guest' ? 'Guest Account' : 'App Registration'

  const onSave = async () => {
    if (!description.trim()) {
      toast('Description required')
      return
    }
    const now = new Date().toISOString()
    // Preserve linkage from the existing record on edit (init has none there).
    const assignmentId = init.assignmentId || existing?.assignmentId || ''
    const accountId = init.accountId || existing?.accountId || ''
    const appId = init.appId || existing?.appId || ''
    // memberState re-stamping only on creation (init provides these); on edit the
    // state is already set and existing.memberId is preserved by Object.assign.
    const dirMemberId = init.dirMemberId || ''
    const groupMemberId = init.groupMemberId || ''
    const g = data.groups.find((x) => x.groupId === groupId)
    const groupName =
      mode === 'group' ? (g ? g.displayName : groupId) : init.subjectLabel || existing?.groupName || ''

    await save((d) => {
      const fields: Partial<Finding> = {
        groupId,
        groupName,
        assignmentId: assignmentId || undefined,
        accountId: accountId || undefined,
        appId: appId || undefined,
        subjectType: accountId ? 'external' : appId ? 'app' : undefined,
        risk,
        status,
        description: description.trim(),
        recommendation: recommendation.trim(),
        updatedAt: now,
        updatedBy: userEmail,
      }
      let ref: Finding | undefined
      if (init.editId) {
        ref = d.findings.find((x) => x.id === init.editId)
        if (ref) Object.assign(ref, fields)
      } else {
        ref = { id: genId(), findingId: nextIdFindingNumber(d.config), createdAt: now, createdBy: userEmail, ...fields } as Finding
        d.findings.push(ref)
      }

      if (assignmentId) {
        const ra = d.roles.find((x) => x.assignmentId === assignmentId)
        if (ra) {
          ra.compliance = 'Non-Compliant'
          ra.lastReviewedAt = now
          ra.lastReviewedBy = userEmail
        }
      }
      if (accountId) {
        const a = d.externalAccounts.find((x) => x.accountId === accountId)
        if (a) {
          a.compliance = 'Non-Compliant'
          a.lastReviewedAt = now
          a.lastReviewedBy = userEmail
        }
      }
      if (appId) {
        const a = d.apps.find((x) => x.appObjectId === appId)
        if (a) {
          a.compliance = 'Non-Compliant'
          a.lastReviewedAt = now
          a.lastReviewedBy = userEmail
        }
      }
      if (dirMemberId && assignmentId) {
        const dr = d.directoryRoles.find((x) => x.roleId === assignmentId)
        if (dr) {
          dr.memberStates = dr.memberStates || {}
          dr.memberStates[dirMemberId] = 'finding'
          dr.compliance = 'Non-Compliant'
          dr.lastReviewedAt = now
          dr.lastReviewedBy = userEmail
        }
        if (ref) ref.memberId = dirMemberId
      }
      if (groupMemberId && groupId && !assignmentId && !accountId && !appId) {
        const gg = d.groups.find((x) => x.groupId === groupId)
        if (gg) {
          gg.memberStates = gg.memberStates || {}
          gg.memberStates[groupMemberId] = 'finding'
          gg.compliance = 'Non-Compliant'
        }
        if (ref) ref.memberId = groupMemberId
      }
      if (ref) {
        if (ref.status === 'Resolved' && !ref.resolvedAt) ref.resolvedAt = now
        else if (ref.status !== 'Resolved') delete ref.resolvedAt
      }
    })
    toast(init.editId ? 'Finding updated' : 'Finding raised')
    close()
  }

  return (
    <Modal
      title="Identity Audit Finding"
      onClose={close}
      actions={
        <>
          <button className="hh-btn" onClick={close}>
            Cancel
          </button>
          <button className="hh-btn hh-btn-primary" onClick={onSave}>
            Save Finding
          </button>
        </>
      }
    >
      <div className="hh-field">
        <label className="hh-label">{label}</label>
        {mode === 'group' ? (
          <select className="hh-select" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
            <option value="">— Select group —</option>
            {data.groups.map((grp) => (
              <option key={grp.groupId} value={grp.groupId}>
                {grp.displayName}
              </option>
            ))}
          </select>
        ) : (
          <div style={{ padding: '7px 10px', background: 'var(--surface-3)', border: '1px solid var(--hh-border)', borderRadius: 6, fontSize: 13, color: 'var(--hh-dark)' }}>
            {init.subjectLabel || existing?.groupName}
          </div>
        )}
      </div>
      <div className="grid-form">
        <div className="hh-field">
          <label className="hh-label">Risk</label>
          <select className="hh-select" value={risk} onChange={(e) => setRisk(e.target.value)}>
            <option value="Critical">Critical</option>
            <option value="High">High</option>
            <option value="Medium">Medium</option>
            <option value="Low">Low</option>
          </select>
        </div>
        <div className="hh-field">
          <label className="hh-label">Status</label>
          <select className="hh-select" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="Open">Open</option>
            <option value="In Progress">In Progress</option>
            <option value="Resolved">Resolved</option>
            <option value="Risk Accepted">Risk Accepted</option>
          </select>
        </div>
      </div>
      <div className="hh-field">
        <label className="hh-label">Description *</label>
        <textarea
          className="hh-textarea"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Describe the finding — what is the issue and why it matters"
        />
      </div>
      <div className="hh-field">
        <label className="hh-label">Recommendation</label>
        <textarea
          className="hh-textarea"
          value={recommendation}
          onChange={(e) => setRecommendation(e.target.value)}
          placeholder="Recommended remediation action"
        />
      </div>
    </Modal>
  )
}
