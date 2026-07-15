/** Initials avatar — a token-colored circle. `?` (grey) when there's no name. */
export default function Avatar({ name, size = 20 }: { name?: string; size?: number }) {
  const label = initials(name)
  const unknown = label === '?'
  return (
    <span
      style={{
        width: size, height: size, borderRadius: '50%', flexShrink: 0,
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        fontFamily: 'var(--hh-font-heading)', fontWeight: 700, fontSize: Math.round(size * 0.42),
        background: unknown ? 'var(--surface-3)' : 'var(--hh-gradient-mark)',
        color: unknown ? 'var(--hh-mid)' : '#fff',
      }}
    >
      {label}
    </span>
  )
}

export function initials(name?: string): string {
  const s = (name || '').trim()
  if (!s) return '?'
  if (s.includes('@')) return s.slice(0, 2).toUpperCase()
  const parts = s.split(/\s+/)
  const two = ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase()
  return two || s.slice(0, 2).toUpperCase()
}
