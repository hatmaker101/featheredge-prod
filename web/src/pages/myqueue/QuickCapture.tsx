import { useEffect, useRef, useState } from 'react'
import { Send, Sparkles, Loader2, Mic } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { useCurrentUser } from '../../lib/auth'
import { useOrgPeople } from '../../components/ui/AssigneePicker'
import { aiDelegationImport, aiMagpieRefine } from '../../lib/ai'
import { useDictation } from '../../lib/useDictation'
import MagpieMark from './MagpieMark'
import {
  saveDelegation, newDelegation, delegationFromImportRow, resolveAssignee, notifyDelegationsChanged, type Delegation,
} from '../../lib/delegations'

/**
 * Detached "quick capture" window for Magpie (opened via window.open from the
 * Delegations tab). A remote entry point the user can float on a second monitor
 * and jot delegations into all day. Writes straight to the shared delegation
 * store — same-origin, so auth cookies + the AI endpoint carry over.
 *
 *  · Send now  — each non-empty line becomes one card. Claude first cleans up
 *                each line (grammar/spelling, expands names to full directory
 *                names) and assigns a called-out owner, but stays light: no
 *                due/priority parsing. One line in → one card out.
 *  · Send all  — Claude parses the whole note into structured cards
 *                (assignee / due / priority), with the same cleanup + full-name
 *                expansion folded in, matched against the directory.
 *
 * Captured items land unassigned-or-as-parsed in the "Assigned" lane; the user
 * triages them on the board. No assignment emails fire from here (matches the
 * bulk-import convention) — assigning on the board is what notifies. After a
 * save it pings notifyDelegationsChanged() so a board open in another window
 * refetches (each window has its own query cache).
 */
export default function QuickCapture() {
  const qc = useQueryClient()
  const { data: user, isPending: userPending } = useCurrentUser()
  const { data: people = [] } = useOrgPeople()
  const me = user?.email ?? 'local-user'
  const myName = user?.name ?? me

  const [text, setText] = useState('')
  const [busy, setBusy] = useState<false | 'now' | 'ai'>(false)
  const [msg, setMsg] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null)
  const [recent, setRecent] = useState<string[]>([])
  const taRef = useRef<HTMLTextAreaElement>(null)

  // Speech-to-text: each finalized phrase is appended to the note (spoken
  // dictation has no line breaks, so it pairs naturally with "Send all (AI)").
  const dictate = useDictation((phrase) => setText((t) => (t.trim() ? t.trimEnd() + ' ' : '') + phrase))

  useEffect(() => {
    document.title = 'Magpie — Quick Capture'
    // Swap this window's favicon to the magpie logo (the pop-out is its own
    // document, so it starts with the app's default icon until we override it).
    const link = (document.querySelector("link[rel~='icon']") as HTMLLinkElement | null)
      ?? document.head.appendChild(Object.assign(document.createElement('link'), { rel: 'icon' }))
    const prevHref = link.getAttribute('href')
    const prevType = link.getAttribute('type')
    link.type = 'image/png'
    link.href = '/assets/magpie-logo.png'
    taRef.current?.focus()
    return () => { // restore if this component unmounts within a shared document
      if (prevHref) { link.href = prevHref; prevType ? (link.type = prevType) : link.removeAttribute('type') }
    }
  }, [])

  const logRecent = (titles: string[]) => setRecent((r) => [...titles, ...r].slice(0, 15))

  // Save a batch sequentially, tracking how many committed. Returns the count
  // saved and the titles NOT saved, so the caller can avoid re-creating the
  // committed ones on retry (partial-failure safety).
  const saveBatch = async (cards: Delegation[]): Promise<{ saved: number; unsaved: string[] }> => {
    for (let i = 0; i < cards.length; i++) {
      try { await saveDelegation(qc, cards[i]) }
      catch { return { saved: i, unsaved: cards.slice(i).map((c) => c.title) } }
    }
    return { saved: cards.length, unsaved: [] }
  }

  // Send now — Claude cleans up each line (grammar/spelling + full names) and
  // assigns a called-out owner, then one card per line. Light: no due/priority.
  const sendNow = async () => {
    const t = text.trim()
    if (!t || busy || userPending) return
    setBusy('now'); setMsg(null)
    let items
    try { items = await aiMagpieRefine(t, people.map((p) => p.name)) }
    catch { setMsg({ tone: 'warn', text: 'Couldn’t clean up — try again' }); setBusy(false); return }
    if (!items.length) { setMsg({ tone: 'warn', text: 'Nothing to add — try again' }); setBusy(false); return }
    try {
      const cards = items.map((it, i) => {
        const who = resolveAssignee(it.assignee, people)
        return newDelegation(me, myName, {
          title: it.title, sortOrder: Date.now() + i,
          assignee: who.email, assigneeName: who.email ? who.name : undefined,
        })
      })
      const { saved, unsaved } = await saveBatch(cards)
      if (saved) { logRecent(cards.slice(0, saved).map((c) => c.title)); notifyDelegationsChanged() }
      setText(unsaved.join('\n')) // keep only what didn't save → retry won't duplicate
      setMsg(unsaved.length
        ? { tone: 'warn', text: `Added ${saved} — ${unsaved.length} didn’t save, left in the box to retry` }
        : { tone: 'ok', text: `Added ${saved} to Magpie` })
      taRef.current?.focus()
    } finally { setBusy(false) }
  }

  // Send all — Claude structures the whole note, then we save the cards.
  const sendAll = async () => {
    const t = text.trim()
    if (!t || busy || userPending) return
    setBusy('ai'); setMsg(null)
    let rows
    try { rows = await aiDelegationImport(t, people.map((p) => p.name)) }
    catch { setMsg({ tone: 'warn', text: 'Couldn’t parse — try again or use “Send now”' }); setBusy(false); return }
    if (!rows.length) { setMsg({ tone: 'warn', text: 'Claude found no items — try “Send now”' }); setBusy(false); return }
    try {
      const cards = rows.map((r, i) => delegationFromImportRow(r, people, me, myName, Date.now() + i))
      const { saved, unsaved } = await saveBatch(cards)
      if (saved) { logRecent(cards.slice(0, saved).map((c) => c.title)); notifyDelegationsChanged() }
      setText(unsaved.join('\n')) // titles of unsaved rows kept for a manual retry
      setMsg(unsaved.length
        ? { tone: 'warn', text: `Claude added ${saved} — ${unsaved.length} didn’t save, titles left in the box` }
        : { tone: 'ok', text: `Claude added ${saved} to Magpie` })
      taRef.current?.focus()
    } finally { setBusy(false) }
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); if (e.shiftKey) sendAll(); else sendNow() }
  }

  const disabled = !!busy || userPending || !text.trim()

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', background: 'var(--surface-2, var(--surface))', padding: 16, gap: 12, boxSizing: 'border-box' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <MagpieMark size={48} alt="Magpie" style={{ flex: '0 0 auto' }} />
        <div>
          <div style={{ fontFamily: 'var(--hh-font-accent)', fontSize: 16, fontWeight: 700, color: 'var(--hh-dark)', lineHeight: 1.1 }}>Quick Capture</div>
          <div style={{ fontSize: 11, color: 'var(--hh-mid)' }}>Jot delegations — they land in Magpie</div>
        </div>
      </div>

      <div style={{ flex: 1, position: 'relative', display: 'flex', flexDirection: 'column', minHeight: 180 }}>
        <textarea
          ref={taRef}
          className="hh-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={'One per line, or a long note — or tap the mic and talk.\n\ne.g.\nRotate the vendor API keys\nAsk Priya to document the on-call runbook by Friday (high)\nHave Sam tune the SIEM alerts, check in next week'}
          style={{ flex: 1, minHeight: 0, resize: 'none', fontFamily: 'var(--hh-font-body)', fontSize: 13, lineHeight: 1.5, paddingRight: dictate.supported ? 44 : undefined }}
        />
        {dictate.supported && (
          <button
            type="button"
            onClick={dictate.toggle}
            aria-pressed={dictate.listening}
            title={dictate.listening ? 'Stop dictation' : 'Dictate — talk to text'}
            style={{
              position: 'absolute', top: 8, right: 8, width: 32, height: 32, padding: 0,
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: 999, cursor: 'pointer',
              border: `1px solid ${dictate.listening ? 'var(--hh-danger-strong, #dc2626)' : 'var(--hh-border)'}`,
              background: dictate.listening ? 'var(--hh-danger-bg, #fee2e2)' : 'var(--surface)',
              color: dictate.listening ? 'var(--hh-danger-strong, #dc2626)' : 'var(--hh-mid)',
            }}
          >
            <Mic size={16} strokeWidth={1.75} />
          </button>
        )}
      </div>

      {dictate.listening && (
        <div style={{ fontSize: 11, color: 'var(--hh-mid)', display: 'flex', alignItems: 'baseline', gap: 6 }}>
          <span style={{ flex: '0 0 auto', width: 8, height: 8, borderRadius: 999, background: 'var(--hh-danger-strong, #dc2626)', alignSelf: 'center' }} />
          <span style={{ flex: '0 0 auto' }}>Listening…</span>
          {dictate.interim && <em style={{ opacity: 0.75, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{dictate.interim}</em>}
        </div>
      )}

      {msg && (
        <div style={{ fontSize: 12, fontWeight: 600, color: msg.tone === 'ok' ? 'var(--hh-mint-ink, #276749)' : 'var(--hh-amber, #b45309)' }}>{msg.text}</div>
      )}

      <div style={{ display: 'flex', gap: 8 }}>
        <button className="hh-btn hh-btn-primary" style={{ flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }} onClick={sendNow} disabled={disabled} title="Claude cleans up each line (grammar, full names) and assigns a called-out owner — one card per line">
          {busy === 'now' ? <Loader2 size={14} style={{ animation: 'hh-spin 0.8s linear infinite' }} /> : <Send size={14} strokeWidth={1.75} />} Send now
        </button>
        <button className="hh-btn" style={{ flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }} onClick={sendAll} disabled={disabled} title="Claude splits the note into structured items">
          {busy === 'ai' ? <Loader2 size={14} style={{ animation: 'hh-spin 0.8s linear infinite' }} /> : <Sparkles size={14} strokeWidth={1.75} />} Send all (AI)
        </button>
      </div>
      <div style={{ fontSize: 10.5, color: 'var(--hh-mid)', textAlign: 'center' }}>⌘/Ctrl+Enter to send · ⇧ for AI</div>

      {recent.length > 0 && (
        <div style={{ borderTop: '1px solid var(--hh-border)', paddingTop: 10 }}>
          <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1, color: 'var(--hh-mid)', marginBottom: 6 }}>Added this session</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 140, overflowY: 'auto' }}>
            {recent.map((title, i) => (
              <div key={i} style={{ fontSize: 12, color: 'var(--hh-text, var(--hh-dark))', display: 'flex', gap: 6, alignItems: 'baseline' }}>
                <span style={{ color: 'var(--hh-mint, #38a169)' }}>✓</span>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
