import {
  DELEGATION_PRIORITY_BADGE, DELEGATION_STATUS_BADGE, DELEGATION_STATUS_LABEL,
  agingTier, daysInStage, delegationOverdue, type Delegation, type MagpieConfig,
} from '../../lib/delegations'

const fmtDay = (iso?: string) => (iso ? new Date(iso).toLocaleDateString() : '')
const first = (name?: string) => (name || '').split(/\s+/)[0]

/** The delegation card — used by every view (board + by-person + follow-ups + timeline). */
export default function DelegationCard({ d, onOpen, showStatus, cfg }: { d: Delegation; onOpen: () => void; showStatus?: boolean; cfg?: MagpieConfig }) {
  const overdue = delegationOverdue(d)
  const ageDays = cfg && d.status !== 'done' ? daysInStage(d) : 0
  const ageTier = cfg ? agingTier(d, cfg) : 'none'
  const ageColor = ageTier === 'red' ? 'var(--hh-danger-strong)' : ageTier === 'amber' ? 'var(--hh-amber)' : 'var(--hh-text-light)'
  return (
    <div
      className="hh-card"
      onClick={onOpen}
      style={{ padding: '10px 12px', cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 6 }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        {d.priority !== 'none' && <span className={`hh-badge ${DELEGATION_PRIORITY_BADGE[d.priority]}`}>{d.priority}</span>}
        {showStatus && <span className={`hh-badge ${DELEGATION_STATUS_BADGE[d.status]}`}>{DELEGATION_STATUS_LABEL[d.status]}</span>}
        <strong style={{ fontSize: 13, lineHeight: 1.3 }}>{d.title}</strong>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 11, color: 'var(--hh-text-light)' }}>
        {d.assigneeName && <span>👤 {first(d.assigneeName)}</span>}
        {d.dueDate && <span style={{ color: overdue ? 'var(--hh-danger-strong)' : undefined, fontWeight: overdue ? 700 : 400 }}>📅 {fmtDay(d.dueDate)}{overdue ? ' · overdue' : ''}</span>}
        {d.checkInDate && <span>🔔 {fmtDay(d.checkInDate)}</span>}
        {ageDays >= 1 && <span style={{ color: ageColor, fontWeight: ageTier === 'none' ? 400 : 700 }}>⏳ {ageDays}d</span>}
        {d.updates.length > 0 && <span>💬 {d.updates.length}</span>}
        {d.link && <span>🔗 {d.link.title}</span>}
      </div>
      {d.tags.length > 0 && (
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {d.tags.map((t) => <span key={t} className="hh-badge hh-badge-neutral" style={{ fontSize: 10 }}>{t}</span>)}
        </div>
      )}
    </div>
  )
}
