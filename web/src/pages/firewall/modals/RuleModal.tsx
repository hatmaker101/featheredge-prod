import { useState } from 'react'
import Modal from '../../../components/ui/Modal'
import { useFirewall } from '../firewallStore'
import { genId } from '../../../lib/util'
import type { FirewallRule } from '../../../lib/firewall'

const blank = {
  platform: 'SentinelOne',
  ruleId: '',
  name: '',
  notes: '',
  direction: 'Any',
  protocol: 'Any',
  source: '',
  destination: '',
  sourcePort: '',
  destPort: '',
  action: 'Allow',
  priority: '',
  owner: '',
  compliance: 'Needs Review',
  justification: '',
  extraNotes: '',
}

export default function RuleModal({ editId }: { editId?: string }) {
  const { data, save, close, toast, userEmail } = useFirewall()
  const existing = editId ? data.rules.find((r) => r.id === editId) : undefined
  const [f, setF] = useState({
    ...blank,
    ...(existing
      ? {
          platform: existing.platform,
          ruleId: existing.ruleId || '',
          name: existing.name || '',
          notes: existing.notes || '',
          direction: existing.direction || 'Any',
          protocol: existing.protocol || 'Any',
          source: existing.source || '',
          destination: existing.destination || '',
          sourcePort: existing.sourcePort || '',
          destPort: existing.destPort || '',
          action: existing.action || 'Allow',
          priority: existing.priority != null ? String(existing.priority) : '',
          owner: existing.owner || '',
          compliance: existing.compliance || 'Needs Review',
          justification: existing.justification || '',
          extraNotes: existing.extraNotes || '',
        }
      : {}),
  })
  const set = (k: keyof typeof f, v: string) => setF((p) => ({ ...p, [k]: v }))
  const azure = f.platform === 'Azure NSG'

  const onSave = async () => {
    if (!f.ruleId.trim() || !f.name.trim()) {
      toast('Rule ID and Name are required')
      return
    }
    const now = new Date().toISOString()
    const fields: Partial<FirewallRule> = {
      platform: f.platform,
      ruleId: f.ruleId.trim(),
      name: f.name.trim(),
      notes: f.notes.trim(),
      direction: f.direction,
      protocol: f.protocol,
      source: f.source.trim() || 'Any',
      destination: f.destination.trim() || 'Any',
      sourcePort: f.sourcePort.trim(),
      destPort: f.destPort.trim(),
      action: f.action,
      priority: f.priority,
      owner: f.owner.trim(),
      compliance: f.compliance,
      justification: f.justification.trim(),
      extraNotes: f.extraNotes.trim(),
      updatedAt: now,
      updatedBy: userEmail,
    }
    await save((d) => {
      if (editId) {
        const r = d.rules.find((x) => x.id === editId)
        if (r) Object.assign(r, fields)
      } else {
        d.rules.push({ id: genId(), ...fields, createdAt: now, createdBy: userEmail } as FirewallRule)
      }
    })
    toast(editId ? 'Rule updated' : 'Rule added')
    close()
  }

  return (
    <Modal
      title={editId ? 'Edit Firewall Rule' : 'Add Firewall Rule'}
      onClose={close}
      actions={
        <>
          <button className="hh-btn" onClick={close}>
            Cancel
          </button>
          <button className="hh-btn hh-btn-primary" onClick={onSave}>
            Save Rule
          </button>
        </>
      }
    >
      <div className="grid-form">
        <div className="hh-field">
          <label className="hh-label">Platform *</label>
          <select className="hh-select" value={f.platform} onChange={(e) => set('platform', e.target.value)}>
            <option value="SentinelOne">SentinelOne (Host)</option>
            <option value="Azure NSG">Azure NSG</option>
            <option value="Zscaler">Zscaler</option>
          </select>
        </div>
        <div className="hh-field">
          <label className="hh-label">Rule ID *</label>
          <input className="hh-input" value={f.ruleId} onChange={(e) => set('ruleId', e.target.value)} placeholder="e.g., S1-004, NSG-018" />
        </div>
        <div className="hh-field">
          <label className="hh-label">Rule Name / NSG Name *</label>
          <input className="hh-input" value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="Descriptive name" />
        </div>
        <div className="hh-field">
          <label className="hh-label">Notes / NSG Rule Notes</label>
          <input className="hh-input" value={f.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Optional" />
        </div>
        <div className="hh-field">
          <label className="hh-label">Direction</label>
          <select className="hh-select" value={f.direction} onChange={(e) => set('direction', e.target.value)}>
            <option>Any</option>
            <option>Inbound</option>
            <option>Outbound</option>
          </select>
        </div>
        <div className="hh-field">
          <label className="hh-label">Protocol</label>
          <select className="hh-select" value={f.protocol} onChange={(e) => set('protocol', e.target.value)}>
            <option>Any</option>
            <option>TCP</option>
            <option>UDP</option>
            <option>ICMP</option>
          </select>
        </div>
        <div className="hh-field">
          <label className="hh-label">Source</label>
          <input className="hh-input" value={f.source} onChange={(e) => set('source', e.target.value)} placeholder="IP, hostname, Any" />
        </div>
        <div className="hh-field">
          <label className="hh-label">Destination</label>
          <input className="hh-input" value={f.destination} onChange={(e) => set('destination', e.target.value)} placeholder="IP, hostname, Any" />
        </div>
        {azure && (
          <>
            <div className="hh-field">
              <label className="hh-label">Source Port</label>
              <input className="hh-input" value={f.sourcePort} onChange={(e) => set('sourcePort', e.target.value)} placeholder="Any, 80, 443" />
            </div>
            <div className="hh-field">
              <label className="hh-label">Destination Port</label>
              <input className="hh-input" value={f.destPort} onChange={(e) => set('destPort', e.target.value)} placeholder="Any, 80, 443" />
            </div>
          </>
        )}
        <div className="hh-field">
          <label className="hh-label">Action</label>
          <select className="hh-select" value={f.action} onChange={(e) => set('action', e.target.value)}>
            <option>Allow</option>
            <option>Deny</option>
          </select>
        </div>
        {azure && (
          <div className="hh-field">
            <label className="hh-label">Priority</label>
            <input className="hh-input" type="number" value={f.priority} onChange={(e) => set('priority', e.target.value)} placeholder="100-4096" />
          </div>
        )}
        <div className="hh-field">
          <label className="hh-label">Rule Owner</label>
          <input className="hh-input" value={f.owner} onChange={(e) => set('owner', e.target.value)} placeholder="Owner name" />
        </div>
        <div className="hh-field">
          <label className="hh-label">Compliance Status</label>
          <select className="hh-select" value={f.compliance} onChange={(e) => set('compliance', e.target.value)}>
            <option>Needs Review</option>
            <option>Compliant</option>
            <option>Non-Compliant</option>
            <option>Exception Approved</option>
            <option value="Stale">Stale (missing from sync)</option>
          </select>
        </div>
        <div className="hh-field full">
          <label className="hh-label">Business Justification</label>
          <textarea className="hh-textarea" value={f.justification} onChange={(e) => set('justification', e.target.value)} placeholder="Why does this rule exist?" />
        </div>
        <div className="hh-field full">
          <label className="hh-label">Additional Notes</label>
          <textarea className="hh-textarea" value={f.extraNotes} onChange={(e) => set('extraNotes', e.target.value)} placeholder="Any other context" />
        </div>
      </div>
    </Modal>
  )
}
