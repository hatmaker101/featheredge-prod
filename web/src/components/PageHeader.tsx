/** Board page header (eyebrow + title + optional subtitle) — ports fwHeader. */
export default function PageHeader({
  eyebrow,
  title,
  sub,
}: {
  eyebrow: string
  title: string
  sub?: string
}) {
  return (
    <div style={{ marginBottom: 18 }}>
      <div
        style={{
          fontFamily: 'var(--hh-font-heading)',
          fontSize: 10,
          fontWeight: 600,
          letterSpacing: 2,
          textTransform: 'uppercase',
          color: 'var(--hh-coral)',
          marginBottom: 5,
        }}
      >
        {eyebrow}
      </div>
      <h1
        style={{
          margin: 0,
          fontFamily: 'var(--hh-font-accent)',
          fontSize: 28,
          fontWeight: 700,
          color: 'var(--hh-dark)',
          lineHeight: 1.1,
          overflowWrap: 'anywhere',
        }}
      >
        {title}
      </h1>
      {sub && (
        <p
          style={{
            margin: '6px 0 0',
            fontFamily: 'var(--hh-font-body)',
            fontSize: 12.5,
            color: 'var(--hh-text-light)',
            maxWidth: 820,
          }}
        >
          {sub}
        </p>
      )}
    </div>
  )
}
