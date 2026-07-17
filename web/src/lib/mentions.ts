import { useCallback, useEffect, useState } from 'react'
import { useCurrentUser } from './auth'
import { useDelegations } from './delegations'

/**
 * Per-user @-mention inbox, derived from the delegation data the app already
 * loads — a mention is any update whose `mentions` includes the current user
 * (and that they didn't author). No new server store: the mentions live on the
 * delegation docs; only the "seen" watermark is local.
 *
 * Read state is a per-user timestamp in localStorage, so it's shared across
 * tabs of the same browser (a `storage` event + a same-tab custom event keep
 * every open tab's badge in sync). Cross-device read state isn't tracked here —
 * email/Teams already cover that; the bell is an in-app convenience.
 */
export interface MentionNotice {
  updateId: string
  delegationId: string
  delegationTitle: string
  byName: string
  at: string // ISO timestamp of the note
  content: string
}

const seenKey = (email: string) => `fe-mentions-seen:${email.toLowerCase()}`
const SEEN_EVENT = 'fe-mentions-seen-changed'
const getSeen = (email: string): number => {
  try { const v = localStorage.getItem(seenKey(email)); return v ? Date.parse(v) : 0 } catch { return 0 }
}

export function useMyMentions(): { mentions: MentionNotice[]; unread: number; markAllSeen: () => void } {
  const { items } = useDelegations()
  const { data: user } = useCurrentUser()
  const me = (user?.email ?? '').toLowerCase()
  const [seenAt, setSeenAt] = useState(() => (me ? getSeen(me) : 0))

  // Re-read the watermark when it changes here (custom event) or in another
  // tab (storage event), so opening the bell anywhere clears the badge everywhere.
  useEffect(() => {
    if (!me) return
    const refresh = () => setSeenAt(getSeen(me))
    refresh()
    window.addEventListener('storage', refresh)
    window.addEventListener(SEEN_EVENT, refresh)
    return () => { window.removeEventListener('storage', refresh); window.removeEventListener(SEEN_EVENT, refresh) }
  }, [me])

  const mentions: MentionNotice[] = []
  if (me) {
    for (const d of items) {
      for (const u of d.updates) {
        if ((u.by ?? '').toLowerCase() === me) continue // I wrote it — not a notification
        if ((u.mentions ?? []).some((e) => e.toLowerCase() === me)) {
          mentions.push({ updateId: u.id, delegationId: d.id, delegationTitle: d.title, byName: u.byName || u.by, at: u.at, content: u.content })
        }
      }
    }
    mentions.sort((a, b) => b.at.localeCompare(a.at))
  }
  const unread = mentions.reduce((n, m) => n + (Date.parse(m.at) > seenAt ? 1 : 0), 0)
  const newestAt = mentions.reduce((mx, m) => { const t = Date.parse(m.at); return t > mx ? t : mx }, 0)

  const markAllSeen = useCallback(() => {
    if (!me) return
    // Clear every mention we currently know about, even if the author's clock
    // is ahead of ours — a plain `now` watermark would leave a future-stamped
    // mention permanently unread. Future mentions (at > mark) still count.
    const mark = Math.max(Date.now(), newestAt)
    try { localStorage.setItem(seenKey(me), new Date(mark).toISOString()) } catch { /* private mode → badge just won't persist */ }
    setSeenAt(mark)
    window.dispatchEvent(new Event(SEEN_EVENT))
  }, [me, newestAt])

  return { mentions, unread, markAllSeen }
}
