import { useEffect, useRef, useState } from 'react'
import { aiChat, type ChatTurn } from '../../lib/ai'
export type { ChatTurn } from '../../lib/ai'

/**
 * Reusable multi-turn Claude chat panel. Drives the ?action=ai-chat backend:
 * `task` selects the server-side system prompt, `context` is folded into it,
 * and the running message thread is sent each turn. Optional `onAccept` adds a
 * "Use this" button under each assistant reply so a caller can lift the text
 * into a field (e.g. a tech-debt summary or a polished accomplishment).
 */
export default function AiChat({
  task,
  context,
  placeholder = 'Type your notes or a follow-up…',
  intro,
  seed,
  onAccept,
  acceptLabel = 'Use this',
  onMessages,
  height = 260,
}: {
  task: string
  context: Record<string, unknown>
  placeholder?: string
  /** Assistant opening line shown at the top (not sent to the model). */
  intro?: string
  /** Prefill the input box. */
  seed?: string
  onAccept?: (text: string) => void
  acceptLabel?: string
  /** Called with the full running transcript whenever it changes (for callers
   *  that generate structured fields from the whole conversation). */
  onMessages?: (messages: ChatTurn[]) => void
  height?: number
}) {
  const [messages, setMessages] = useState<ChatTurn[]>([])
  const [input, setInput] = useState(seed ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const scrollRef = useRef<HTMLDivElement>(null)

  // Report the transcript upward without re-running on every parent re-render.
  const onMessagesRef = useRef(onMessages)
  onMessagesRef.current = onMessages
  useEffect(() => { onMessagesRef.current?.(messages) }, [messages])

  // Scroll to the newest turn AFTER React commits the new message to the DOM.
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight
  }, [messages, busy])

  const send = async () => {
    const text = input.trim()
    if (!text || busy) return
    setError('')
    const next: ChatTurn[] = [...messages, { role: 'user', content: text }]
    setMessages(next)
    setInput('')
    setBusy(true)
    try {
      const reply = await aiChat(task, context, next)
      setMessages([...next, { role: 'assistant', content: reply }])
    } catch (e) {
      // Roll the failed user turn back so they can retry it.
      setMessages(messages)
      setInput(text)
      setError(e instanceof Error ? e.message : 'AI request failed')
    } finally {
      setBusy(false)
    }
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      send()
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div
        ref={scrollRef}
        style={{
          height,
          overflowY: 'auto',
          border: '1px solid var(--hh-border)',
          borderRadius: 8,
          padding: 10,
          background: 'var(--hh-bg, #fff)',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        {intro && messages.length === 0 && (
          <div style={{ fontSize: 13, color: 'var(--hh-text-light)' }}>{intro}</div>
        )}
        {messages.map((m, i) => (
          <div
            key={i}
            style={{
              alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start',
              maxWidth: '88%',
            }}
          >
            <div
              style={{
                fontSize: 10,
                letterSpacing: 1,
                textTransform: 'uppercase',
                color: 'var(--hh-mid)',
                marginBottom: 2,
                textAlign: m.role === 'user' ? 'right' : 'left',
              }}
            >
              {m.role === 'user' ? 'You' : '🤖 Claude'}
            </div>
            <div
              style={{
                whiteSpace: 'pre-wrap',
                fontSize: 13,
                lineHeight: 1.45,
                padding: '8px 10px',
                borderRadius: 8,
                background: m.role === 'user' ? 'var(--hh-accent-soft, #eef2ff)' : 'var(--hh-panel, #f6f7f9)',
              }}
            >
              {m.content}
            </div>
            {m.role === 'assistant' && onAccept && (
              <button
                className="hh-btn hh-btn-sm"
                style={{ marginTop: 4 }}
                onClick={() => onAccept(m.content)}
              >
                {acceptLabel}
              </button>
            )}
          </div>
        ))}
        {busy && <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>⏳ Claude is thinking…</div>}
      </div>

      {error && <div style={{ fontSize: 12, color: 'var(--hh-danger, #c0392b)' }}>{error}</div>}

      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          rows={2}
          disabled={busy}
          style={{ flex: 1, resize: 'vertical', fontFamily: 'inherit', fontSize: 13, padding: 8 }}
        />
        <button className="hh-btn" onClick={send} disabled={busy || !input.trim()}>
          {busy ? '…' : 'Send'}
        </button>
      </div>
      <div style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>
        Cmd/Ctrl + Enter to send · AI-drafted — review before saving.
      </div>
    </div>
  )
}
