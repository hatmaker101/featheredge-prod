import { useCallback, useEffect, useState } from 'react'
import { useCurrentUser } from './auth'
import { useDelegations } from './delegations'

/**
 * Per-user notification inbox for Magpie, derived from the delegation data the
 * app already loads. Two kinds:
 *   · mention    — an update whose `mentions` includes me (and I didn't write it)
 *   · assignment — a delegation assigned to me that I didn't create
 * No new server store: both live on the delegation docs; only the "seen"
 * watermark is local.
 *
 * Read state is a per-user timestamp in localStorage, so it's shared across
 * tabs of the same browser (a `storage` event + a same-tab custom event keep
 * every open tab's badge in sync). Cross-device read state isn't tracked here —
 * email/Teams already cover that; the bell is an in-app convenience.
 */
export interface MentionNotice {
  id: string   // stable key: update id for mentions, `assign:<delId>` for assignments
  kind: 'mention' | 'assignment'
  delegationId: string
  delegationTitle: string
  byName: string
  at: string   // ISO timestamp of the note / assignment
  content?: string // note snippet (mentions only)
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
      // Assignment: assigned to me by SOMEONE ELSE (assignedBy is the actual
      // assigner — skips self-assignment and names the right person).
      if (d.assignedAt && d.assignee?.toLowerCase() === me && d.assignedBy && d.assignedBy.toLowerCase() !== me) {
        mentions.push({ id: `assign:${d.id}`, kind: 'assignment', delegationId: d.id, delegationTitle: d.title, byName: d.assignedByName || d.assignedBy, at: d.assignedAt })
      }
      // Mentions: any note that @s me, that I didn't write.
      for (const u of d.updates) {
        if ((u.by ?? '').toLowerCase() === me) continue // I wrote it — not a notification
        if ((u.mentions ?? []).some((e) => e.toLowerCase() === me)) {
          mentions.push({ id: u.id, kind: 'mention', delegationId: d.id, delegationTitle: d.title, byName: u.byName || u.by, at: u.at, content: u.content })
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

// ---- Per-user card @-mention dismissal ----
// The board's red @-chip is dismissed PER USER (not on the shared record) so one
// person clearing it doesn't hide the flag for others also mentioned on the same
// card. Stored as { [delegationId]: clearedAtMs } in localStorage, keyed by user.
const clearedKey = (email: string) => `fe-card-mentions-cleared:${email.toLowerCase()}`
const CLEARED_EVENT = 'fe-card-mentions-cleared-changed'
const readCleared = (email: string): Record<string, number> => {
  try { return JSON.parse(localStorage.getItem(clearedKey(email)) || '{}') } catch { return {} }
}

export function useClearedCardMentions(): { clearedAt: (id: string) => number; clear: (id: string) => void } {
  const { data: user } = useCurrentUser()
  const me = (user?.email ?? '').toLowerCase()
  const [map, setMap] = useState<Record<string, number>>(() => (me ? readCleared(me) : {}))

  useEffect(() => {
    if (!me) return
    const refresh = () => setMap(readCleared(me))
    refresh()
    window.addEventListener('storage', refresh)
    window.addEventListener(CLEARED_EVENT, refresh)
    return () => { window.removeEventListener('storage', refresh); window.removeEventListener(CLEARED_EVENT, refresh) }
  }, [me])

  const clear = useCallback((id: string) => {
    if (!me) return
    const next = { ...readCleared(me), [id]: Date.now() }
    try { localStorage.setItem(clearedKey(me), JSON.stringify(next)) } catch { /* private mode */ }
    setMap(next)
    window.dispatchEvent(new Event(CLEARED_EVENT))
  }, [me])

  return { clearedAt: (id: string) => map[id] ?? 0, clear }
}
