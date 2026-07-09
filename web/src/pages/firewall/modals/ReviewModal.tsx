import { useState } from 'react'
import Modal from '../../../components/ui/Modal'
import { useFirewall } from '../firewallStore'
import { genId } from '../../../lib/util'
import {
  nextCrNumber,
  nextFindingId,
  platformClass,
  platformShort,
  type Review,
} from '../../../lib/firewall'

export default function ReviewModal({ ruleId }: { ruleId: string }) {
  const { data, save, close, toast, userEmail } = useFirewall()
  const rule = data.rules.find((r) => r.id === ruleId)
  const [outcome, setOutcome] = useState('Keep As-Is')
  const [conclusion, setConclusion] = useState('')
  const [risk, setRisk] = useState('Low')
  const [createFinding, setCreateFinding] = useState(false)
  const [createCR, setCreateCR] = useState(false)

  if (!rule) return null

  const onSave = async () => {
    if (!conclusion.trim()) {
      toast('Conclusion/justification is required')
      return
    }
    const now = new Date().toISOString()
    let note = 'Review saved'
    await save((d) => {
      const r = d.rules.find((x) => x.id === ruleId)
      if (!r) return
      const review: Review = {
        id: genId(),
        ruleInternalId: ruleId,
        ruleId: r.ruleId,
        platform: r.platform,
        outcome,
        conclusion: conclusion.trim(),
        risk,
        createdAt: now,
        createdBy: userEmail,
        linkedFindingId: null,
        linkedChangeId: null,
      }
      if (createFinding) {
        const fid = nextFindingId(d.config)
        d.findings.push({
          id: genId(),
          findingId: fid,
          platform: r.platform,
          ruleId: r.ruleId,
          description: `From review (${outcome}): ${conclusion.trim()}`,
          risk,
          recommendation: outcome,
          status: 'Open',
          createdAt: now,
          createdBy: userEmail,
        })
        review.linkedFindingId = fid
      }
      if (createCR && (outcome === 'Modify' || outcome === 'Delete')) {
        const cr = nextCrNumber(d.config)
        d.changes.push({
          id: genId(),
          crNumber: cr,
          platform: r.platform,
          ruleIds: r.ruleId,
          changeType: outcome === 'Modify' ? 'Modification' : 'Deletion',
          risk,
          description: `From review of ${r.ruleId}: ${conclusion.trim()}`,
          rollback: '',
          notes: `Auto-generated from review ${review.id}`,
          cabStatus: 'Pending',
          scheduled: '',
          completed: '',
          fsTicket: '',
          submittedDate: now,
          createdAt: now,
          createdBy: userEmail,
        })
        review.linkedChangeId = cr
      }
      if (outcome === 'Keep As-Is') r.compliance = 'Compliant'
      else if (outcome === 'Exception') r.compliance = 'Exception Approved'
      else if (outcome === 'Modify' || outcome === 'Delete') r.compliance = 'Non-Compliant'
      r.lastReviewedAt = now
      r.lastReviewedBy = userEmail
      r.updatedAt = now
      r.updatedBy = userEmail
      d.reviews.push(review)
      note =
        'Review saved' +
        (review.linkedFindingId ? ' + finding created' : '') +
        (review.linkedChangeId ? ' + CR created' : '')
    })
    toast(note)
    close()
  }

  return (
    <Modal
      title="Review Firewall Rule"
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
      <div
        style={{
          background: 'var(--hh-bg)',
          padding: 12,
          borderRadius: 'var(--hh-radius)',
          marginBottom: 16,
          fontSize: 13,
        }}
      >
        <strong>{rule.ruleId}</strong> · {rule.name || ''}
        <br />
        <span className={`platform-pill ${platformClass(rule.platform)}`}>{platformShort(rule.platform)}</span>
        <span className="mono" style={{ marginLeft: 8 }}>
          {rule.direction || 'Any'} · {rule.protocol || 'Any'} · {(rule.source || 'Any').slice(0, 40)} →{' '}
          {(rule.destination || 'Any').slice(0, 40)}
        </span>
        <br />
        <span style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>
          {rule.justification || 'No justification on file'}
        </span>
      </div>
      <div className="hh-field">
        <label className="hh-label">Review Outcome *</label>
        <select className="hh-select" value={outcome} onChange={(e) => setOutcome(e.target.value)}>
          <option value="Keep As-Is">Keep As-Is (compliant)</option>
          <option value="Modify">Modify (create CR)</option>
          <option value="Delete">Delete (create CR)</option>
          <option value="Exception">Approve Exception</option>
          <option value="Pending Investigation">Pending Investigation</option>
        </select>
      </div>
      <div className="hh-field">
        <label className="hh-label">Conclusion / Justification *</label>
        <textarea
          className="hh-textarea"
          value={conclusion}
          onChange={(e) => setConclusion(e.target.value)}
          placeholder="Document the reasoning, evidence gathered, who was consulted, etc."
        />
      </div>
      <div className="hh-field">
        <label className="hh-label">Risk Level</label>
        <select className="hh-select" value={risk} onChange={(e) => setRisk(e.target.value)}>
          <option>Low</option>
          <option>Medium</option>
          <option>High</option>
          <option>Critical</option>
        </select>
      </div>
      <div className="hh-field">
        <label className="hh-label" style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 'normal' }}>
          <input type="checkbox" checked={createFinding} onChange={(e) => setCreateFinding(e.target.checked)} /> Also
          create a Finding entry
        </label>
      </div>
      <div className="hh-field">
        <label className="hh-label" style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 'normal' }}>
          <input type="checkbox" checked={createCR} onChange={(e) => setCreateCR(e.target.checked)} /> Create a linked
          Change Request (Modify/Delete)
        </label>
      </div>
    </Modal>
  )
}
