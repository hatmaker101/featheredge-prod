import { useEffect, useRef, useState } from 'react'

/**
 * Submit-based search box (Enter or 🔍 applies; ✕ clears) — ports the legacy
 * searchBox helper that replaced laggy per-keystroke filtering. `value` is the
 * applied filter; typing is local until submit.
 */
export default function SearchBox({
  value,
  onSubmit,
  placeholder = 'Search…',
  width = 200,
}: {
  value: string
  onSubmit: (v: string) => void
  placeholder?: string
  width?: number
}) {
  const [draft, setDraft] = useState(value)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => setDraft(value), [value])

  return (
    <>
      <input
        ref={ref}
        type="text"
        className="hh-input"
        placeholder={placeholder}
        style={{ width }}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onSubmit(draft)
        }}
      />
      <button className="hh-btn" title="Search" onClick={() => onSubmit(draft)}>
        🔍
      </button>
      {value && (
        <button
          className="hh-btn"
          title="Clear"
          onClick={() => {
            setDraft('')
            onSubmit('')
          }}
        >
          ✕
        </button>
      )}
    </>
  )
}
