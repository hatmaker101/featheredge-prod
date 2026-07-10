/** KPI tile with colored top accent — ports the firewall _fwKpi helper. */
export default function Kpi({
  label,
  value,
  accent,
  sub,
  numColor,
}: {
  label: string
  value: React.ReactNode
  accent: string
  sub?: React.ReactNode
  numColor?: string
}) {
  return (
    <div
      style={{
        background: 'var(--surface)',
        border: '1px solid var(--hh-border)',
        borderTop: `3px solid ${accent}`,
        borderRadius: 12,
        padding: '16px 18px',
        boxShadow: 'var(--hh-shadow-sm)',
      }}
    >
      <div
        style={{
          fontFamily: 'var(--hh-font-heading)',
          fontSize: 10,
          fontWeight: 600,
          letterSpacing: 1.5,
          textTransform: 'uppercase',
          color: 'var(--hh-mid)',
        }}
      >
        {label}
      </div>
      <div
        style={{
          fontFamily: 'var(--hh-font-accent)',
          fontSize: 30,
          fontWeight: 700,
          color: numColor || 'var(--hh-dark)',
          lineHeight: 1.1,
          marginTop: 6,
        }}
      >
        {value}
      </div>
      {sub != null && (
        <div
          style={{
            fontFamily: 'var(--hh-font-body)',
            fontSize: 12,
            color: 'var(--hh-text-light)',
            marginTop: 3,
          }}
        >
          {sub}
        </div>
      )}
    </div>
  )
}
