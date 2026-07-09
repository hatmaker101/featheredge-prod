import { useState } from 'react'
import Modal from '../../../components/ui/Modal'
import { useDlp } from '../dlpStore'
import { genId, type DlpReview } from '../../../lib/dlp'

export default function ReviewModal({ policyId }: { policyId: string }) {
  const { dlp, saveDlp, close, toast, userEmail } = useDlp()
  const policy = dlp.policies.find((p) => p.id === policyId)
  const [outcome, setOutcome] = useState('Compliant')
  const [conclusion, setConclusion] = useState('')
  const [notes, setNotes] = useState('')

  if (!policy) return null

  const onSave = async () => {
    if (!conclusion.trim()) {
      toast('Please enter a conclusion')
      return
    }
    const now = new Date().toISOString()
    await saveDlp((d) => {
      const p = d.policies.find((x) => x.id === policyId)
      if (!p) return
      const review: DlpReview = {
        id: genId(),
        policyId: p.ruleId || p.id,
        policyName: p.name,
        outcome,
        conclusion: conclusion.trim(),
        notes: notes.trim(),
        createdAt: now,
        createdBy: userEmail,
      }
      d.reviews.push(review)
      p.compliance =
        outcome === 'Compliant' ? 'Compliant' : outcome === 'Exception Approved' ? 'Exception Approved' : 'Needs Review'
      p.lastReviewedAt = now
      p.lastReviewedBy = userEmail
      p.updatedAt = now
    })
    toast('Review saved')
    close()
  }

  return (
    <Modal
      title={
        <>
          Review DLP Policy: <span>{policy.name}</span>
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
      <div className="hh-field">
        <label className="hh-label">Outcome *</label>
        <select className="hh-select" value={outcome} onChange={(e) => setOutcome(e.target.value)}>
          <option value="Compliant">Compliant — appropriate as configured</option>
          <option value="Exception Approved">Exception Approved</option>
          <option value="Issues Found — Finding Raised">Issues Found — Finding Raised</option>
          <option value="Needs Review">Needs further review</option>
        </select>
      </div>
      <div className="hh-field">
        <label className="hh-label">Conclusion *</label>
        <textarea
          className="hh-textarea"
          value={conclusion}
          onChange={(e) => setConclusion(e.target.value)}
          placeholder="Summarise the review — what was verified and any action taken"
        />
      </div>
      <div className="hh-field">
        <label className="hh-label">Internal Notes</label>
        <input className="hh-input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
      </div>
    </Modal>
  )
}
