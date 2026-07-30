import { useMemo, useState } from 'react'
import PageHeader from '../../components/PageHeader'
import { useVantaRisk, type VantaRegisterItem } from '../../lib/vanta'

const LEVEL_COLOR: Record<string, { fg: string; bg: string }> = {
  Critical: { fg: 'var(--hh-danger-ink)', bg: 'var(--hh-danger-bg)' },
  High: { fg: 'var(--hh-coral-ink)', bg: 'var(--hh-coral-100)' },
  Med: { fg: 'var(--hh-amber)', bg: 'var(--hh-warning-bg)' },
  Low: { fg: 'var(--hh-mint-ink)', bg: 'var(--hh-mint-100)' },
  'Very low': { fg: 'var(--hh-mint-ink)', bg: 'var(--hh-mint-100)' },
}
function LevelBadge({ level }: { level: string | null }) {
  const c = LEVEL_COLOR[level || ''] || { fg: 'var(--hh-mid)', bg: 'var(--surface-3)' }
  return (
    <span className="hh-badge" style={{ color: c.fg, background: c.bg }}>
      {level || 'unscored'}
    </span>
  )
}

const selStyle: React.CSSProperties = {
  fontFamily: 'var(--hh-font-body)',
  fontSize: 12,
  padding: '5px 9px',
  border: '1px solid var(--hh-border)',
  borderRadius: 8,
  background: 'var(--hh-white)',
  color: 'var(--hh-text)',
}

/** Risk Register — the full Vanta risk register with residual/inherent scoring, filterable + sortable. */
export default function ComplianceRiskRegister() {
  const { data: vanta } = useVantaRisk()
  const register: VantaRegisterItem[] = vanta?.register || []
  const [level, setLevel] = useState('all')
  const [treatment, setTreatment] = useState('all')
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc')

  const levels = useMemo(() => [...new Set(register.map((r) => r.residualLevel || 'unscored'))], [register])
  const treatments = useMemo(() => [...new Set(register.map((r) => r.treatment || '—'))], [register])

  const rows = useMemo(() => {
    let out = register
    if (level !== 'all') out = out.filter((r) => (r.residualLevel || 'unscored') === level)
    if (treatment !== 'all') out = out.filter((r) => (r.treatment || '—') === treatment)
    return [...out].sort((a, b) => {
      const d = (b.residualScore ?? -1) - (a.residualScore ?? -1)
      return sortDir === 'desc' ? d : -d
    })
  }, [register, level, treatment, sortDir])

  return (
    <>
      <PageHeader eyebrow="Compliance" title="Risk Register" sub="The organization's risk register with inherent and residual scoring — sourced from Vanta." />
      {!register.length ? (
        <div className="hh-card" style={{ padding: 22, color: 'var(--hh-text-light)' }}>
          No risk register yet — run the Vanta sync (nightly, or <span className="mono">?action=vanta-sync</span>) to populate.
        </div>
      ) : (
        <div className="hh-card" style={{ padding: '16px 18px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
            <span style={{ fontFamily: 'var(--hh-font-body)', fontSize: 13, color: 'var(--hh-text-light)' }}>
              {rows.length} of {register.length} risks
            </span>
            <span style={{ flex: 1 }} />
            <label style={{ fontFamily: 'var(--hh-font-body)', fontSize: 12, color: 'var(--hh-mid)' }}>
              Residual level{' '}
              <select value={level} onChange={(e) => setLevel(e.target.value)} style={selStyle}>
                <option value="all">All</option>
                {levels.map((l) => (
                  <option key={l} value={l}>{l}</option>
                ))}
              </select>
            </label>
            <label style={{ fontFamily: 'var(--hh-font-body)', fontSize: 12, color: 'var(--hh-mid)' }}>
              Treatment{' '}
              <select value={treatment} onChange={(e) => setTreatment(e.target.value)} style={selStyle}>
                <option value="all">All</option>
                {treatments.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </label>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table className="hh-table">
              <thead>
                <tr>
                  <th>Risk</th>
                  <th>Residual</th>
                  <th
                    onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
                    style={{ cursor: 'pointer', whiteSpace: 'nowrap' }}
                    title="Sort by residual score"
                  >
                    Residual score {sortDir === 'desc' ? '↓' : '↑'}
                  </th>
                  <th>Inherent</th>
                  <th>Treatment</th>
                  <th>Owner</th>
                  <th>Review</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.riskId}>
                    <td>
                      <span className="mono" style={{ color: 'var(--hh-mid)', fontSize: 11 }}>{r.riskId}</span>
                      <div style={{ fontSize: 12.5 }}>{r.title}</div>
                    </td>
                    <td><LevelBadge level={r.residualLevel} /></td>
                    <td style={{ fontFamily: 'var(--hh-font-accent)', fontWeight: 700 }}>{r.residualScore ?? '—'}</td>
                    <td style={{ color: 'var(--hh-text-light)' }}>{r.inherentScore ?? '—'} <span style={{ color: 'var(--hh-mid)', fontSize: 11 }}>{r.inherentLevel || ''}</span></td>
                    <td style={{ color: 'var(--hh-text-light)' }}>{r.treatment || '—'}</td>
                    <td style={{ color: 'var(--hh-text-light)' }}>{r.owner || '—'}</td>
                    <td style={{ color: 'var(--hh-text-light)', fontSize: 11 }}>{r.reviewStatus || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  )
}
