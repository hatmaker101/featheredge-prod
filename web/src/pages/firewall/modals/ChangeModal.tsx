import { useState } from 'react'
import Modal from '../../../components/ui/Modal'
import { useFirewall } from '../firewallStore'
import { genId } from '../../../lib/util'
import { callAction } from '../../../lib/api'
import { nextCrNumber, type Change } from '../../../lib/firewall'

export default function ChangeModal({
  editId,
  sourceFindingIds,
  prefill,
  title,
}: {
  editId?: string
  sourceFindingIds?: string[]
  prefill?: Partial<Change>
  title?: string
}) {
  const { data, save, close, toast, userEmail, freshserviceConfigured } = useFirewall()
  const existing = editId ? data.changes.find((c) => c.id === editId) : undefined
  const base = existing ?? prefill ?? {}
  const [f, setF] = useState({
    platform: base.platform || 'Azure NSG',
    ruleIds: base.ruleIds || '',
    changeType: base.changeType || 'Modification',
    risk: base.risk || 'Low',
    scheduled: base.scheduled || '',
    cabStatus: base.cabStatus || 'Pending',
    description: base.description || '',
    rollback: base.rollback || '',
    notes: base.notes || '',
    fsTicket: base.fsTicket || '',
    completed: base.completed || '',
  })
  const set = (k: keyof typeof f, v: string) => setF((p) => ({ ...p, [k]: v }))

  const persist = async (): Promise<string | undefined> => {
    if (!f.ruleIds.trim()) {
      toast('Rule ID(s) are required')
      return undefined
    }
    const now = new Date().toISOString()
    const fields = {
      platform: f.platform,
      ruleIds: f.ruleIds.trim(),
      changeType: f.changeType,
      risk: f.risk,
      scheduled: f.scheduled,
      cabStatus: f.cabStatus,
      description: f.description.trim(),
      rollback: f.rollback.trim(),
      notes: f.notes.trim(),
      fsTicket: f.fsTicket.trim(),
      completed: f.completed,
      updatedAt: now,
      updatedBy: userEmail,
    }
    let savedId = editId
    await save((d) => {
      if (editId) {
        const ch = d.changes.find((x) => x.id === editId)
        if (ch) Object.assign(ch, fields)
      } else {
        const ch: Change = {
          id: genId(),
          crNumber: nextCrNumber(d.config),
          submittedDate: now,
          ...fields,
          createdAt: now,
          createdBy: userEmail,
        }
        const src = (sourceFindingIds || []).filter(Boolean)
        if (src.length) ch.linkedFindingId = src.length === 1 ? src[0] : src.join(',')
        d.changes.push(ch)
        savedId = ch.id
        for (const sid of src) {
          const finding = d.findings.find((x) => x.id === sid)
          if (finding && finding.status === 'Open') {
            finding.status = 'In Progress'
            finding.updatedAt = now
            finding.updatedBy = userEmail
          }
        }
      }
    })
    return savedId
  }

  const onSave = async () => {
    const id = await persist()
    if (!id) return
    toast(editId ? 'Change request updated' : (sourceFindingIds?.length ? 'Change created + Finding linked' : 'Change request created'))
    close()
  }

  const submitToFreshService = async () => {
    if (!editId || !existing) {
      toast('Save the change request first, then submit')
      return
    }
    if (existing.fsTicket && !confirm('This CR already has ticket #' + existing.fsTicket + '. Submit again?')) return
    toast('Submitting to FreshService...')
    try {
      const result = await callAction<{ displayId?: number; id?: number; url?: string; createdAt?: string }>(
        'freshservice',
        {
          body: {
            crNumber: existing.crNumber,
            platform: f.platform,
            ruleIds: f.ruleIds,
            changeType: f.changeType,
            risk: f.risk,
            scheduled: f.scheduled,
            description: f.description,
            rollback: f.rollback,
            notes: f.notes,
            requesterEmail: userEmail,
          },
        },
      )
      const ticketId = result.displayId || result.id
      if (!ticketId) {
        toast('Submitted but no ticket ID returned')
        return
      }
      await save((d) => {
        const ch = d.changes.find((x) => x.id === editId)
        if (ch) {
          ch.fsTicket = String(ticketId)
          ch.fsUrl = result.url || ''
          ch.cabStatus = 'Pending'
          ch.submittedDate = result.createdAt || new Date().toISOString()
          ch.updatedAt = new Date().toISOString()
          ch.updatedBy = userEmail
        }
      })
      set('fsTicket', String(ticketId))
      toast('Submitted! Ticket #' + ticketId)
    } catch (e) {
      toast('FreshService submit failed: ' + (e as Error).message)
    }
  }

  return (
    <Modal
      title={title || (editId ? 'Edit Change Request — ' + (existing?.crNumber || '') : 'Create Change Request')}
      onClose={close}
      actions={
        <>
          <button className="hh-btn" onClick={close}>
            Cancel
          </button>
          {freshserviceConfigured && editId && (
            <button className="hh-btn" onClick={submitToFreshService}>
              📤 Submit to FreshService
            </button>
          )}
          <button className="hh-btn hh-btn-primary" onClick={onSave}>
            Save Change Request
          </button>
        </>
      }
    >
      <div className="grid-form">
        <div className="hh-field">
          <label className="hh-label">Affected Platform *</label>
          <select className="hh-select" value={f.platform} onChange={(e) => set('platform', e.target.value)}>
            <option>SentinelOne</option>
            <option>Azure NSG</option>
            <option>Zscaler</option>
          </select>
        </div>
        <div className="hh-field">
          <label className="hh-label">Rule ID(s) *</label>
          <input className="hh-input" value={f.ruleIds} onChange={(e) => set('ruleIds', e.target.value)} placeholder="e.g., NSG-017" />
        </div>
        <div className="hh-field">
          <label className="hh-label">Change Type *</label>
          <select className="hh-select" value={f.changeType} onChange={(e) => set('changeType', e.target.value)}>
            <option>Addition</option>
            <option>Modification</option>
            <option>Deletion</option>
          </select>
        </div>
        <div className="hh-field">
          <label className="hh-label">Risk Level</label>
          <select className="hh-select" value={f.risk} onChange={(e) => set('risk', e.target.value)}>
            <option>Low</option>
            <option>Medium</option>
            <option>High</option>
            <option>Critical</option>
          </select>
        </div>
        <div className="hh-field">
          <label className="hh-label">Scheduled Date</label>
          <input className="hh-input" type="date" value={f.scheduled} onChange={(e) => set('scheduled', e.target.value)} />
        </div>
        <div className="hh-field">
          <label className="hh-label">CAB Status</label>
          <select className="hh-select" value={f.cabStatus} onChange={(e) => set('cabStatus', e.target.value)}>
            <option>Pending</option>
            <option>Approved</option>
            <option>Rejected</option>
            <option>Completed</option>
          </select>
        </div>
        <div className="hh-field full">
          <label className="hh-label">Description / Scope of Change</label>
          <textarea className="hh-textarea" value={f.description} onChange={(e) => set('description', e.target.value)} placeholder="What is changing and why?" />
        </div>
        <div className="hh-field full">
          <label className="hh-label">Rollback Plan</label>
          <textarea className="hh-textarea" value={f.rollback} onChange={(e) => set('rollback', e.target.value)} placeholder="How will this be reverted if needed?" />
        </div>
        <div className="hh-field full">
          <label className="hh-label">Notes</label>
          <textarea className="hh-textarea" value={f.notes} onChange={(e) => set('notes', e.target.value)} />
        </div>
        <div className="hh-field">
          <label className="hh-label">FreshService Ticket #</label>
          <input className="hh-input" value={f.fsTicket} onChange={(e) => set('fsTicket', e.target.value)} placeholder="Auto-populated after submit" />
        </div>
        <div className="hh-field">
          <label className="hh-label">Completed Date</label>
          <input className="hh-input" type="date" value={f.completed} onChange={(e) => set('completed', e.target.value)} />
        </div>
      </div>
    </Modal>
  )
}
