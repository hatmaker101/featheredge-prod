import { useState } from 'react'
import Modal from '../../../components/ui/Modal'
import { useFirewall } from '../firewallStore'
import { genId } from '../../../lib/util'
import { nextFindingId, type Finding } from '../../../lib/firewall'
import { aiAssist } from '../../../lib/ai'

const blank = {
  platform: 'Azure NSG',
  ruleId: '',
  description: '',
  risk: 'Medium',
  status: 'Open',
  recommendation: '',
  assigned: '',
  target: '',
  resolution: '',
}

export default function FindingModal({ editId }: { editId?: string }) {
  const { data, save, close, toast, userEmail } = useFirewall()
  const existing = editId ? data.findings.find((x) => x.id === editId) : undefined
  const [f, setF] = useState({
    ...blank,
    ...(existing
      ? {
          platform: existing.platform || 'Azure NSG',
          ruleId: existing.ruleId || '',
          description: existing.description || '',
          risk: existing.risk || 'Medium',
          status: existing.status || 'Open',
          recommendation: existing.recommendation || '',
          assigned: existing.assigned || '',
          target: existing.target || '',
          resolution: existing.resolution || '',
        }
      : {}),
  })
  const set = (k: keyof typeof f, v: string) => setF((p) => ({ ...p, [k]: v }))

  const draft = async () => {
    if (!f.description.trim()) {
      toast('Type a brief note in Description first, then Draft')
      return
    }
    toast('🤖 Drafting finding…')
    try {
      const text = await aiAssist('finding-writeup', {
        product: 'Firewall',
        risk: f.risk,
        observation: f.description.trim(),
      })
      set('description', text)
      toast('Draft inserted — review before saving')
    } catch (e) {
      toast('AI draft failed — ' + (e as Error).message)
    }
  }

  const suggestRemediation = async () => {
    if (!f.description.trim()) {
      toast('Add a Description first')
      return
    }
    toast('🤖 Suggesting remediation…')
    try {
      const text = await aiAssist('remediation', {
        product: 'Firewall',
        risk: f.risk,
        description: f.description.trim(),
      })
      set('recommendation', text)
      toast('Remediation suggested — review before saving')
    } catch (e) {
      toast('AI failed — ' + (e as Error).message)
    }
  }

  const onSave = async () => {
    if (!f.description.trim()) {
      toast('Description is required')
      return
    }
    const now = new Date().toISOString()
    const fields: Partial<Finding> = {
      platform: f.platform,
      ruleId: f.ruleId.trim(),
      description: f.description.trim(),
      risk: f.risk,
      status: f.status,
      recommendation: f.recommendation.trim(),
      assigned: f.assigned.trim(),
      target: f.target,
      resolution: f.resolution.trim(),
      updatedAt: now,
      updatedBy: userEmail,
    }
    await save((d) => {
      let rec: Finding | undefined
      if (editId) {
        rec = d.findings.find((x) => x.id === editId)
        if (rec) Object.assign(rec, fields)
      } else {
        rec = { id: genId(), findingId: nextFindingId(d.config), ...fields, createdAt: now, createdBy: userEmail }
        d.findings.push(rec)
      }
      if (rec) {
        if (rec.status === 'Resolved' && !rec.resolvedAt) rec.resolvedAt = now
        else if (rec.status !== 'Resolved') delete rec.resolvedAt
      }
    })
    toast(editId ? 'Finding updated' : 'Finding added')
    close()
  }

  return (
    <Modal
      title={editId ? 'Edit Finding' : 'Add Finding'}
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
      <div className="grid-form">
        <div className="hh-field">
          <label className="hh-label">Platform</label>
          <select className="hh-select" value={f.platform} onChange={(e) => set('platform', e.target.value)}>
            <option>SentinelOne</option>
            <option>Azure NSG</option>
            <option>Zscaler</option>
          </select>
        </div>
        <div className="hh-field">
          <label className="hh-label">Related Rule ID</label>
          <input className="hh-input" value={f.ruleId} onChange={(e) => set('ruleId', e.target.value)} placeholder="Optional" />
        </div>
        <div className="hh-field full">
          <label className="hh-label">Description *</label>
          <textarea className="hh-textarea" value={f.description} onChange={(e) => set('description', e.target.value)} />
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
          <label className="hh-label">Risk Level *</label>
          <select className="hh-select" value={f.risk} onChange={(e) => set('risk', e.target.value)}>
            <option>Critical</option>
            <option>High</option>
            <option>Medium</option>
            <option>Low</option>
          </select>
        </div>
        <div className="hh-field">
          <label className="hh-label">Status</label>
          <select className="hh-select" value={f.status} onChange={(e) => set('status', e.target.value)}>
            <option>Open</option>
            <option>In Progress</option>
            <option>Resolved</option>
            <option>Risk Accepted</option>
          </select>
        </div>
        <div className="hh-field">
          <label className="hh-label">Recommendation</label>
          <input className="hh-input" value={f.recommendation} onChange={(e) => set('recommendation', e.target.value)} placeholder="e.g., Delete, Restrict source" />
        </div>
        <div className="hh-field">
          <label className="hh-label">Assigned To</label>
          <input className="hh-input" value={f.assigned} onChange={(e) => set('assigned', e.target.value)} />
        </div>
        <div className="hh-field">
          <label className="hh-label">Target Date</label>
          <input className="hh-input" type="date" value={f.target} onChange={(e) => set('target', e.target.value)} />
        </div>
        <div className="hh-field full">
          <label className="hh-label">Resolution Notes</label>
          <textarea className="hh-textarea" value={f.resolution} onChange={(e) => set('resolution', e.target.value)} />
        </div>
      </div>
    </Modal>
  )
}
