import { Calendar, Bell, Flame, MessageSquare, Link2, Trophy, AtSign, X } from 'lucide-react'
import Avatar, { initials } from '../../components/ui/Avatar'
import {
  DELEGATION_PRIORITY_BADGE, DELEGATION_STATUS_BADGE, DELEGATION_STATUS_LABEL,
  agingTier, daysInStage, delegationOverdue, type Delegation, type MagpieConfig,
} from '../../lib/delegations'

const fmtDay = (iso?: string) => (iso ? new Date(iso).toLocaleDateString() : '')
const first = (name?: string) => (name || '').split(/\s+/)[0]

/** The delegation card — used by every view (board + by-person + follow-ups + timeline).
 *  `mentionedNames` are the distinct display names @-mentioned anywhere in this
 *  card's update thread (resolved by the parent, which holds the directory);
 *  they surface as a red "@" + initials chip so a mention is visible without
 *  opening the card. */
export default function DelegationCard({ d, onOpen, showStatus, cfg, onLogWin, mentionedNames, onClearMentions }: { d: Delegation; onOpen: () => void; showStatus?: boolean; cfg?: MagpieConfig; onLogWin?: () => void; mentionedNames?: string[]; onClearMentions?: () => void }) {
  const overdue = delegationOverdue(d)
  const ageDays = cfg && d.status !== 'done' ? daysInStage(d) : 0
  const ageTier = cfg ? agingTier(d, cfg) : 'none'
  const ageColor = ageTier === 'red' ? 'var(--hh-danger-ink)' : ageTier === 'amber' ? 'var(--hh-amber)' : 'var(--hh-text-light)'
  const meta: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 3 }

  return (
    <div
      className="hh-card"
      onClick={onOpen}
      style={{ padding: '11px 12px', cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 6 }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        {d.priority !== 'none' && <span className={`hh-badge ${DELEGATION_PRIORITY_BADGE[d.priority]}`}>{d.priority}</span>}
        {showStatus && <span className={`hh-badge ${DELEGATION_STATUS_BADGE[d.status]}`}>{DELEGATION_STATUS_LABEL[d.status]}</span>}
        <strong style={{ fontSize: 12.5, lineHeight: 1.3 }}>{d.title}</strong>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 11, color: 'var(--hh-text-light)' }}>
        {d.assigneeName && <span style={meta}><Avatar name={d.assigneeName} size={15} /> {first(d.assigneeName)}</span>}
        {d.dueDate && <span style={{ ...meta, color: overdue ? 'var(--hh-danger-ink)' : undefined, fontWeight: overdue ? 700 : 400 }}><Calendar size={12} strokeWidth={1.5} /> {fmtDay(d.dueDate)}{overdue ? ' · overdue' : ''}</span>}
        {d.checkInDate && <span style={meta}><Bell size={12} strokeWidth={1.5} /> {fmtDay(d.checkInDate)}</span>}
        {ageDays >= 1 && <span style={{ ...meta, color: ageColor, fontWeight: ageTier === 'none' ? 400 : 700 }}><Flame size={12} strokeWidth={1.5} /> {ageDays}d</span>}
        {d.updates.length > 0 && <span style={meta}><MessageSquare size={12} strokeWidth={1.5} /> {d.updates.length}</span>}
        {mentionedNames && mentionedNames.length > 0 && (
          <span style={{ ...meta, color: 'var(--hh-danger-ink)', fontWeight: 700 }} title={`Mentioned: ${mentionedNames.join(', ')}`}>
            <AtSign size={12} strokeWidth={2.25} />{mentionedNames.map((n) => initials(n)).join(' ')}
            {onClearMentions && (
              <span
                role="button"
                aria-label="Clear mention flag"
                title="Mark mentions handled"
                onClick={(e) => { e.stopPropagation(); onClearMentions() }}
                style={{ display: 'inline-flex', alignItems: 'center', marginLeft: 1, opacity: 0.7 }}
              >
                <X size={11} strokeWidth={2.5} />
              </span>
            )}
          </span>
        )}
        {d.link && <span style={meta}><Link2 size={12} strokeWidth={1.5} /> {d.link.title}</span>}
      </div>
      {d.tags.length > 0 && (
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {d.tags.map((t) => <span key={t} className="hh-badge hh-badge-neutral" style={{ fontSize: 10 }}>{t}</span>)}
        </div>
      )}
      {d.status === 'done' && onLogWin && (
        <button
          onClick={(e) => { e.stopPropagation(); onLogWin() }}
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, width: '100%', marginTop: 2, padding: '6px 0', border: '1px solid rgba(67,184,115,.25)', borderRadius: 7, background: 'var(--hh-mint-50)', color: 'var(--hh-mint-ink)', fontFamily: 'var(--hh-font-heading)', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
        >
          <Trophy size={13} strokeWidth={1.5} /> Log win to Brag
        </button>
      )}
    </div>
  )
}
