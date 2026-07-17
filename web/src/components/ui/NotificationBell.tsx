import { useEffect, useRef, useState } from 'react'
import { Bell, AtSign, UserPlus } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useMyMentions, type MentionNotice } from '../../lib/mentions'

// The document's own title (from index.html), captured once so the unread
// prefix doesn't clobber the branded "FeatherEdge — Hummingbird Healthcare".
// Strip any leftover "(N) " prefix in case of an HMR/StrictMode re-import.
const BASE_TITLE = (typeof document !== 'undefined' ? document.title : 'FeatherEdge').replace(/^\(\d+\)\s*/, '') || 'FeatherEdge'

/** Short relative time, e.g. "just now", "3h ago", "2d ago". */
function relTime(iso: string): string {
  const t = Date.parse(iso)
  if (isNaN(t)) return ''
  const s = Math.max(0, (Date.now() - t) / 1000)
  if (s < 60) return 'just now'
  const m = Math.floor(s / 60); if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60); if (h < 24) return `${h}h ago`
  const d = Math.floor(h / 24); if (d < 7) return `${d}d ago`
  return new Date(iso).toLocaleDateString()
}

/**
 * Header @-mention bell. Shows a red unread count, and mirrors that count into
 * the browser tab title — "(3) FeatherEdge" — so a mention is visible even from
 * another tab. Opening the dropdown marks everything seen; clicking an item
 * deep-links to the delegation card (Magpie tab, card open).
 */
export default function NotificationBell() {
  const { mentions, unread, markAllSeen } = useMyMentions()
  const [open, setOpen] = useState(false)
  const navigate = useNavigate()
  const wrapRef = useRef<HTMLDivElement>(null)

  // Reflect unread count in the tab title (restore the base title on unmount).
  useEffect(() => {
    document.title = unread > 0 ? `(${unread}) ${BASE_TITLE}` : BASE_TITLE
    return () => { document.title = BASE_TITLE }
  }, [unread])

  // Close on outside click / Escape.
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  // Mark everything seen while the dropdown is open — including mentions that
  // arrive mid-view, so the badge doesn't relight over an open list. The
  // skew-proof watermark drives unread to 0, so this settles (no loop).
  useEffect(() => { if (open && unread > 0) markAllSeen() }, [open, unread, markAllSeen])

  const toggle = () => setOpen((o) => !o)
  const go = (m: MentionNotice) => { setOpen(false); navigate(`/myqueue?open=${encodeURIComponent(m.delegationId)}`) }

  return (
    <div ref={wrapRef} style={{ position: 'relative', display: 'inline-flex' }}>
      <button
        className="hh-header-darktoggle"
        onClick={toggle}
        title={unread > 0 ? `${unread} unread @mention${unread === 1 ? '' : 's'}` : 'Mentions'}
        aria-label={unread > 0 ? `${unread} unread mentions` : 'Mentions'}
        style={{ position: 'relative' }}
      >
        <Bell size={16} strokeWidth={1.75} />
        {unread > 0 && (
          <span
            style={{
              position: 'absolute', top: -3, right: -3, minWidth: 16, height: 16, padding: '0 4px', boxSizing: 'border-box',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              background: 'var(--hh-danger-strong, #dc2626)', color: '#fff', fontSize: 10, fontWeight: 700,
              borderRadius: 999, lineHeight: 1,
            }}
          >
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div
          role="menu"
          style={{
            position: 'absolute', top: 'calc(100% + 8px)', right: 0, zIndex: 60, width: 320, maxHeight: 380, overflowY: 'auto',
            background: 'var(--surface)', border: '1px solid var(--hh-border)', borderRadius: 12,
            boxShadow: 'var(--hh-shadow, 0 12px 32px rgba(0,0,0,.16))',
          }}
        >
          <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--hh-border-light, var(--hh-border))', display: 'flex', alignItems: 'center', gap: 6 }}>
            <Bell size={14} strokeWidth={2} style={{ color: 'var(--hh-danger-ink)' }} />
            <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 13, fontWeight: 700, color: 'var(--hh-dark)' }}>Notifications</span>
          </div>
          {mentions.length === 0 ? (
            <div style={{ padding: '18px 12px', fontSize: 12.5, color: 'var(--hh-text-light)', textAlign: 'center' }}>
              Nothing yet. Mentions and tasks assigned to you show up here.
            </div>
          ) : (
            mentions.slice(0, 20).map((m) => (
              <button
                key={m.id}
                onClick={() => go(m)}
                style={{
                  display: 'block', width: '100%', textAlign: 'left', padding: '9px 12px', border: 'none', cursor: 'pointer',
                  background: 'transparent', borderBottom: '1px solid var(--hh-border-light, var(--hh-border))',
                }}
                onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--surface-3, #f6f7f9)')}
                onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
              >
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: m.kind === 'assignment' ? 'var(--hh-frost-ink)' : 'var(--hh-danger-ink)' }}>
                  {m.kind === 'assignment' ? <UserPlus size={11} strokeWidth={2} /> : <AtSign size={11} strokeWidth={2} />}
                  {m.kind === 'assignment' ? 'Assigned' : 'Mention'}
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--hh-dark)', marginTop: 1 }}>
                  {m.kind === 'assignment'
                    ? <><strong>{m.byName}</strong> assigned you <strong>{m.delegationTitle}</strong></>
                    : <><strong>{m.byName}</strong> mentioned you on <strong>{m.delegationTitle}</strong></>}
                </div>
                {m.content && <div style={{ fontSize: 11.5, color: 'var(--hh-text-light)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.content}</div>}
                <div style={{ fontSize: 10.5, color: 'var(--hh-mid)', marginTop: 2 }}>{relTime(m.at)}</div>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  )
}
