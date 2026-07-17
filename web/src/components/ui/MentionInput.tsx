import { useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { X } from 'lucide-react'
import type { OrgPerson } from '../../lib/org'

/**
 * A note input with Teams/Outlook-style @-mentions. Type "@" to open a filtered
 * directory picker; choosing someone inserts "@Full Name " and records their
 * email. On submit it hands back the text plus the list of mentioned emails so
 * the caller can highlight + notify. Presentational — owns only its own draft.
 *
 * Enter submits (menu closed); Shift+Enter inserts a newline. While the menu is
 * open, ↑/↓ move, Enter/Tab pick, Esc closes.
 */
export default function MentionInput({
  people, onSubmit, placeholder, buttonLabel = 'Add',
}: {
  people: OrgPerson[]
  onSubmit: (text: string, mentions: string[]) => void
  placeholder?: string
  buttonLabel?: string
}) {
  const [text, setText] = useState('')
  // email -> name for everyone picked via the menu this draft.
  const [picked, setPicked] = useState<Record<string, string>>({})
  const [menu, setMenu] = useState<{ query: string; start: number } | null>(null)
  const [hi, setHi] = useState(0)
  const ref = useRef<HTMLTextAreaElement>(null)

  // The @-token immediately left of the caret (letters/dot/space-free run after
  // an "@" that starts a word), or null when the caret isn't in a mention.
  const detect = (val: string, caret: number) => {
    const upto = val.slice(0, caret)
    const at = upto.lastIndexOf('@')
    if (at < 0) return null
    if (at > 0 && /\S/.test(upto[at - 1]) && !/[(\s]/.test(upto[at - 1])) return null // must start a word
    const frag = upto.slice(at + 1)
    if (/[\n]/.test(frag) || frag.length > 40) return null
    return { query: frag, start: at }
  }

  const matches = useMemo(() => {
    if (!menu) return []
    const q = menu.query.trim().toLowerCase()
    const pool = q
      ? people.filter((p) => p.name.toLowerCase().includes(q) || p.email.toLowerCase().includes(q))
      : people
    return pool.slice(0, 6)
  }, [menu, people])

  const onChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value
    setText(val)
    const m = detect(val, e.target.selectionStart ?? val.length)
    setMenu(m); setHi(0)
  }

  const pick = (p: OrgPerson) => {
    if (!menu) return
    const before = text.slice(0, menu.start)
    const after = text.slice((ref.current?.selectionStart ?? text.length))
    const inserted = `@${p.name} `
    const next = before + inserted + after
    const caret = before.length + inserted.length
    // flushSync commits the new value to the DOM synchronously, so the caret we
    // set right after lands correctly and isn't clobbered by the next keystroke
    // (an async caret-restore races typing done immediately after picking).
    flushSync(() => {
      setText(next)
      setPicked((m) => ({ ...m, [p.email]: p.name }))
      setMenu(null)
    })
    const el = ref.current
    if (el) { el.focus(); el.setSelectionRange(caret, caret) }
  }

  // Remove an inserted mention: strip its "@Name" token(s) from the text and
  // drop it from `picked`, so the wrong person isn't kept/pinged.
  const removeMention = (name: string) => {
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const next = text.replace(new RegExp(`@${esc}(?![\\p{L}\\p{N}])\\s?`, 'giu'), '')
    setText(next)
    setPicked((m) => {
      const n = { ...m }
      for (const [email, nm] of Object.entries(n)) if (nm.toLowerCase() === name.toLowerCase()) delete n[email]
      return n
    })
    ref.current?.focus()
  }

  // Mentions currently live in the draft — shown as removable chips.
  const activePresent = mentionNames(text, Object.values(picked))
  const activeChips = Object.entries(picked).filter(([, name]) => activePresent.has(name.toLowerCase()))

  const submit = () => {
    const t = text.trim()
    if (!t) return
    // Keep only mentions whose "@Name" survives as a whole token in the final
    // text. Longest-first + trailing boundary (via mentionNames) so a shorter
    // picked name that's a prefix of a surviving one — "Zak" inside "@Zak
    // Slovak" — isn't falsely kept and its owner isn't wrongly notified.
    const present = mentionNames(t, Object.values(picked))
    const mentions = Object.entries(picked)
      .filter(([, name]) => present.has(name.toLowerCase()))
      .map(([email]) => email)
    onSubmit(t, mentions)
    setText(''); setPicked({}); setMenu(null)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (menu && matches.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => (h + 1) % matches.length); return }
      if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => (h - 1 + matches.length) % matches.length); return }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(matches[hi]); return }
      if (e.key === 'Escape') { e.preventDefault(); setMenu(null); return }
    }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() }
  }

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 4 }}>
      {activeChips.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {activeChips.map(([email, name]) => (
            <span key={email} style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 11, fontWeight: 600, background: 'var(--hh-violet-50, #f3f0ff)', color: 'var(--hh-violet-ink, #6d28d9)', borderRadius: 999, padding: '2px 4px 2px 8px' }}>
              @{name}
              <button type="button" aria-label={`Remove ${name}`} title={`Remove ${name}`} onClick={() => removeMention(name)} style={{ border: 'none', background: 'transparent', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', color: 'inherit', padding: 0 }}>
                <X size={11} strokeWidth={2.5} />
              </button>
            </span>
          ))}
        </div>
      )}
      <div style={{ position: 'relative' }}>
      <textarea
        ref={ref}
        className="hh-input"
        rows={1}
        placeholder={placeholder}
        value={text}
        onChange={onChange}
        onKeyDown={onKeyDown}
        onBlur={() => setTimeout(() => setMenu(null), 120)}
        style={{ resize: 'vertical', fontFamily: 'inherit', minHeight: 36, paddingRight: 52, width: '100%', boxSizing: 'border-box' }}
      />
      {menu && matches.length > 0 && (
        <div
          role="listbox"
          style={{
            position: 'absolute', left: 0, bottom: 'calc(100% + 4px)', zIndex: 30, minWidth: 220, maxWidth: 300,
            background: 'var(--surface)', border: '1px solid var(--hh-border)', borderRadius: 10,
            boxShadow: 'var(--hh-shadow, 0 8px 24px rgba(0,0,0,.12))', overflow: 'hidden',
          }}
        >
          {matches.map((p, i) => (
            <button
              key={p.email}
              type="button"
              role="option"
              aria-selected={i === hi}
              onMouseDown={(e) => { e.preventDefault(); pick(p) }}
              onMouseEnter={() => setHi(i)}
              style={{
                display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 1, width: '100%',
                padding: '6px 10px', border: 'none', cursor: 'pointer', textAlign: 'left',
                background: i === hi ? 'var(--hh-violet-50, #f3f0ff)' : 'transparent',
              }}
            >
              <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--hh-dark)' }}>{p.name}</span>
              <span style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>{p.email}</span>
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        className="hh-btn hh-btn-sm"
        onClick={submit}
        style={{ position: 'absolute', right: 6, bottom: 6 }}
      >
        {buttonLabel}
      </button>
      </div>
    </div>
  )
}

/** Compile a matcher for "@Name" tokens over the given display names. Longest
 *  name first so "Zak Slovak" wins over a bare "Zak"; a trailing letter/number
 *  lookahead stops "@Sam" matching inside "@Sample". Returns null when there's
 *  nothing to match. Shared by the highlighter and the submit-time survivor
 *  filter so both agree on what counts as a mention. */
function mentionRegex(names: string[]): RegExp | null {
  const uniq = [...new Set(names.filter(Boolean))]
  if (!uniq.length) return null
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`@(${uniq.sort((a, b) => b.length - a.length).map(esc).join('|')})(?![\\p{L}\\p{N}])`, 'giu')
}

/** The set of display names (lowercased) that actually appear as "@Name" tokens
 *  in `content`. Used to drop picked mentions the user deleted before sending. */
export function mentionNames(content: string, names: string[]): Set<string> {
  const re = mentionRegex(names)
  const found = new Set<string>()
  if (!re) return found
  let m: RegExpExecArray | null
  while ((m = re.exec(content)) !== null) found.add(m[1].toLowerCase())
  return found
}

/** Render note text with @-mentions highlighted. `names` are the display names
 *  to highlight (resolved from the update's stored mention emails). */
export function renderWithMentions(content: string, names: string[]): React.ReactNode {
  const re = mentionRegex(names)
  if (!re) return content
  const out: React.ReactNode[] = []
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(content)) !== null) {
    if (m.index > last) out.push(content.slice(last, m.index))
    out.push(
      <span
        key={m.index}
        style={{ background: 'var(--hh-violet-50, #f3f0ff)', color: 'var(--hh-violet-ink, #6d28d9)', borderRadius: 5, padding: '0 4px', fontWeight: 600 }}
      >
        @{m[1]}
      </span>,
    )
    last = m.index + m[0].length
  }
  if (last < content.length) out.push(content.slice(last))
  return out
}
