import { useState } from 'react'
import Modal from '../../../components/ui/Modal'
import { genId } from '../../../lib/util'
import { fmtDate } from '../../../lib/identity'
import { useIdentity } from '../identityStore'

function complianceFor(outcome: string): string {
  return outcome === 'All Members Appropriate'
    ? 'Compliant'
    : outcome === 'Issues Found — Finding Raised'
      ? 'Non-Compliant'
      : 'Needs Review'
}

export default function ReviewModal({ subject, id }: { subject: 'group' | 'guest' | 'app'; id: string }) {
  const { data, save, close, toast, userEmail } = useIdentity()
  const [outcome, setOutcome] = useState('All Members Appropriate')
  const [conclusion, setConclusion] = useState('')
  const [notes, setNotes] = useState('')

  const group = subject === 'group' ? data.groups.find((g) => g.groupId === id) : undefined
  const guest = subject === 'guest' ? data.externalAccounts.find((a) => a.accountId === id) : undefined
  const app = subject === 'app' ? data.apps.find((a) => a.appObjectId === id) : undefined
  const target = group || guest || app
  if (!target) return null

  const titlePrefix = subject === 'group' ? 'Review Group:' : subject === 'guest' ? 'Review Guest:' : 'Review App:'
  const name =
    subject === 'guest' && guest
      ? guest.displayName + (guest.mail ? ' (' + guest.mail + ')' : '')
      : (target as { displayName: string }).displayName
  const countLabel =
    subject === 'group' ? 'Members at time of review:' : subject === 'guest' ? 'Last sign-in:' : 'Credentials / high-risk perms:'
  const countValue =
    subject === 'group'
      ? String((group?.members || []).length)
      : subject === 'guest'
        ? guest?.lastSignIn
          ? fmtDate(guest.lastSignIn)
          : 'never'
        : `${(app?.secretCount || 0) + (app?.certCount || 0)} / ${(app?.highRiskPerms || []).length}`

  const onSave = async () => {
    if (!conclusion.trim()) {
      toast('Please enter a conclusion')
      return
    }
    const now = new Date().toISOString()
    await save((d) => {
      if (subject === 'app') {
        const a = d.apps.find((x) => x.appObjectId === id)
        if (!a) return
        d.reviews.push({ id: genId(), appId: id, subjectType: 'app', groupName: a.displayName, outcome, conclusion: conclusion.trim(), notes: notes.trim(), createdAt: now, createdBy: userEmail })
        a.compliance = complianceFor(outcome)
        a.lastReviewedAt = now
        a.lastReviewedBy = userEmail
      } else if (subject === 'guest') {
        const a = d.externalAccounts.find((x) => x.accountId === id)
        if (!a) return
        d.reviews.push({ id: genId(), accountId: id, subjectType: 'external', groupName: a.displayName, outcome, conclusion: conclusion.trim(), notes: notes.trim(), createdAt: now, createdBy: userEmail })
        a.compliance = complianceFor(outcome)
        a.lastReviewedAt = now
        a.lastReviewedBy = userEmail
      } else {
        const g = d.groups.find((x) => x.groupId === id)
        if (!g) return
        d.reviews.push({
          id: genId(),
          groupId: id,
          groupName: g.displayName,
          outcome,
          conclusion: conclusion.trim(),
          notes: notes.trim(),
          memberCount: (g.members || []).length,
          createdAt: now,
          createdBy: userEmail,
        })
        g.compliance = complianceFor(outcome)
        g.lastReviewedAt = now
        g.lastReviewedBy = userEmail
      }
    })
    toast('Review saved')
    close()
  }

  return (
    <Modal
      title={
        <>
          {titlePrefix} {name}
        </>
      }
      onClose={close}
      actions={
        <>
          <button className="hh-btn" onClick={close}>
            Cancel
          </button>
          <button className="hh-btn hh-btn-primary" onClick={onSave}>
            Save Review
          </button>
        </>
      }
    >
      <p style={{ fontSize: 13, color: 'var(--hh-text-light)', marginBottom: 16 }}>
        {countLabel} <strong>{countValue}</strong>
      </p>
      <div className="hh-field">
        <label className="hh-label">Outcome *</label>
        <select className="hh-select" value={outcome} onChange={(e) => setOutcome(e.target.value)}>
          <option value="All Members Appropriate">All Members Appropriate</option>
          <option value="Issues Found — Finding Raised">Issues Found — Finding Raised</option>
          <option value="Pending Investigation">Pending Investigation</option>
          <option value="Access Removed">Access Removed</option>
        </select>
      </div>
      <div className="hh-field">
        <label className="hh-label">Conclusion *</label>
        <textarea
          className="hh-textarea"
          value={conclusion}
          onChange={(e) => setConclusion(e.target.value)}
          placeholder="Summarise the review — who was checked, what was verified, any actions taken"
        />
      </div>
      <div className="hh-field">
        <label className="hh-label">Internal Notes</label>
        <input className="hh-input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
      </div>
    </Modal>
  )
}
