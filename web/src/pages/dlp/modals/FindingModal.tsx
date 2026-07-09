import { useState } from 'react'
import Modal from '../../../components/ui/Modal'
import { useDlp } from '../dlpStore'
import { genId, nextDlpFindingNumber, type DlpFinding } from '../../../lib/dlp'
import { aiAssist } from '../../../lib/ai'

export default function FindingModal({ editId }: { editId?: string }) {
  const { dlp, saveDlp, close, toast, userEmail } = useDlp()
  const existing = editId ? dlp.findings.find((x) => x.id === editId) : undefined
  const [policyId, setPolicyId] = useState(existing?.policyId || '')
  const [risk, setRisk] = useState(existing?.risk || 'Medium')
  const [status, setStatus] = useState(existing?.status || 'Open')
  const [description, setDescription] = useState(existing?.description || '')
  const [recommendation, setRecommendation] = useState(existing?.recommendation || '')

  const draft = async () => {
    if (!description.trim()) {
      toast('Type a brief note in Description first, then Draft')
      return
    }
    toast('🤖 Drafting finding…')
    try {
      const text = await aiAssist('finding-writeup', { product: 'DLP', risk, observation: description.trim() })
      setDescription(text)
      toast('Draft inserted — review before saving')
    } catch (e) {
      toast('AI draft failed — ' + (e as Error).message)
    }
  }

  const suggestRemediation = async () => {
    if (!description.trim()) {
      toast('Add a Description first')
      return
    }
    toast('🤖 Suggesting remediation…')
    try {
      const text = await aiAssist('remediation', { product: 'DLP', risk, description: description.trim() })
      setRecommendation(text)
      toast('Remediation suggested — review before saving')
    } catch (e) {
      toast('AI failed — ' + (e as Error).message)
    }
  }

  const onSave = async () => {
    if (!description.trim()) {
      toast('Description is required')
      return
    }
    const now = new Date().toISOString()
    await saveDlp((d) => {
      const policy = policyId ? d.policies.find((p) => p.id === policyId) : null
      let rec: DlpFinding | undefined
      if (editId) {
        rec = d.findings.find((x) => x.id === editId)
        if (rec)
          Object.assign(rec, {
            policyId: policyId || rec.policyId,
            policyName: policy ? policy.name : rec.policyName,
            risk,
            status,
            description: description.trim(),
            recommendation: recommendation.trim(),
            updatedAt: now,
            updatedBy: userEmail,
          })
      } else {
        rec = {
          id: genId(),
          findingId: nextDlpFindingNumber(d.config),
          policyId,
          policyName: policy ? policy.name : '',
          risk,
          status,
          description: description.trim(),
          recommendation: recommendation.trim(),
          createdAt: now,
          createdBy: userEmail,
          updatedAt: now,
          updatedBy: userEmail,
        }
        d.findings.push(rec)
      }
      if (rec) {
        if (rec.status === 'Resolved' && !rec.resolvedAt) rec.resolvedAt = now
        else if (rec.status !== 'Resolved') delete rec.resolvedAt
      }
    })
    toast(editId ? 'Finding updated' : 'Finding raised')
    close()
  }

  return (
    <Modal
      title="DLP Audit Finding"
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
        <label className="hh-label">Policy</label>
        <select className="hh-select" value={policyId} onChange={(e) => setPolicyId(e.target.value)}>
          <option value="">— Select policy —</option>
          {dlp.policies.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>
      <div className="grid-form">
        <div className="hh-field">
          <label className="hh-label">Risk</label>
          <select className="hh-select" value={risk} onChange={(e) => setRisk(e.target.value)}>
            <option>Critical</option>
            <option>High</option>
            <option>Medium</option>
            <option>Low</option>
          </select>
        </div>
        <div className="hh-field">
          <label className="hh-label">Status</label>
          <select className="hh-select" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option>Open</option>
            <option>In Progress</option>
            <option>Resolved</option>
            <option>Risk Accepted</option>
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
        <div style={{ marginTop: 4, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className="hh-btn hh-btn-sm" onClick={draft} title="Draft a finding from your note (needs ANTHROPIC_API_KEY)">
            🤖 Draft
          </button>
          <button type="button" className="hh-btn hh-btn-sm" onClick={suggestRemediation} title="Suggest remediation">
            🤖 Suggest remediation
          </button>
        </div>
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
