import PageHeader from '../../components/PageHeader'
import { useVantaRisk, type VantaFramework } from '../../lib/vanta'

const pctColor = (pct: number | null) =>
  pct == null ? 'var(--hh-mid)' : pct >= 90 ? 'var(--hh-mint-ink)' : pct >= 70 ? 'var(--hh-amber)' : 'var(--hh-danger-ink)'

const STATUS_META: Record<string, { label: string; fg: string; bg: string }> = {
  passing: { label: 'Passing', fg: 'var(--hh-mint-ink)', bg: 'var(--hh-mint-100)' },
  failing: { label: 'Needs attention', fg: 'var(--hh-danger-ink)', bg: 'var(--hh-danger-bg)' },
  'in-progress': { label: 'In progress', fg: 'var(--hh-amber)', bg: 'var(--hh-warning-bg)' },
  'no-tests': { label: 'No tests', fg: 'var(--hh-mid)', bg: 'var(--surface-2)' },
  unknown: { label: 'Unknown', fg: 'var(--hh-mid)', bg: 'var(--surface-2)' },
}
function StatusBadge({ status }: { status?: string }) {
  const m = STATUS_META[status || 'unknown'] || STATUS_META.unknown
  return (
    <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 10.5, fontWeight: 600, color: m.fg, background: m.bg, padding: '2px 8px', borderRadius: 999, whiteSpace: 'nowrap' }}>{m.label}</span>
  )
}

function Stat({ label, pct, detail }: { label: string; pct: number | null; detail: string }) {
  return (
    <div style={{ flex: '1 1 160px', minWidth: 150 }}>
      <div style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 10, fontWeight: 700, letterSpacing: 1.2, textTransform: 'uppercase', color: 'var(--hh-mid)', marginBottom: 4 }}>{label}</div>
      <div style={{ fontFamily: 'var(--hh-font-accent)', fontSize: 30, fontWeight: 700, lineHeight: 1, color: pctColor(pct) }}>{pct == null ? '—' : `${pct}%`}</div>
      <div style={{ height: 6, borderRadius: 999, background: 'var(--hh-track)', marginTop: 8 }}>
        <div style={{ height: '100%', width: `${pct ?? 0}%`, background: pctColor(pct), borderRadius: 999 }} />
      </div>
      <div style={{ fontFamily: 'var(--hh-font-body)', fontSize: 11, color: 'var(--hh-text-light)', marginTop: 6 }}>{detail}</div>
    </div>
  )
}

function FrameworkCard({ f }: { f: VantaFramework }) {
  const controls = f.controlList || []
  const sc = f.controlStatusCounts || {}
  return (
    <div className="hh-card" style={{ padding: '20px 22px' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0, fontFamily: 'var(--hh-font-accent)', fontSize: 20, fontWeight: 700, color: 'var(--hh-navy)' }}>{f.name}</h2>
        {f.shorthand && <span style={{ fontFamily: 'var(--hh-font-body)', fontSize: 12, color: 'var(--hh-mid)' }}>{f.shorthand}</span>}
      </div>
      <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', marginBottom: controls.length ? 18 : 0 }}>
        <Stat label="Controls complete" pct={f.controls.pct} detail={`${f.controls.completed} of ${f.controls.total} controls`} />
        <Stat label="Tests passing" pct={f.tests.pct} detail={`${f.tests.passing} of ${f.tests.total} tests`} />
        <div style={{ flex: '1 1 160px', minWidth: 150 }}>
          <div style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 10, fontWeight: 700, letterSpacing: 1.2, textTransform: 'uppercase', color: 'var(--hh-mid)', marginBottom: 4 }}>Documents</div>
          <div style={{ fontFamily: 'var(--hh-font-accent)', fontSize: 30, fontWeight: 700, lineHeight: 1, color: 'var(--hh-navy)' }}>{f.documents.passing}/{f.documents.total}</div>
          <div style={{ fontFamily: 'var(--hh-font-body)', fontSize: 11, color: 'var(--hh-text-light)', marginTop: 14 }}>passing / total</div>
        </div>
      </div>
      {controls.length > 0 && (
        <details>
          <summary style={{ cursor: 'pointer', fontFamily: 'var(--hh-font-heading)', fontSize: 12, fontWeight: 600, color: 'var(--hh-frost-ink)' }}>
            {controls.length} controls
            {sc.passing ? ` · ${sc.passing} passing` : ''}
            {sc.failing ? ` · ${sc.failing} need attention` : ''}
          </summary>
          <div style={{ overflowX: 'auto', marginTop: 10 }}>
            <table className="hh-table">
              <thead>
                <tr>
                  <th>Control</th>
                  <th>Status</th>
                  <th>Tests</th>
                  <th>Domains</th>
                  <th>Owner</th>
                </tr>
              </thead>
              <tbody>
                {controls.map((c) => (
                  <tr key={c.id}>
                    <td>{c.name}</td>
                    <td><StatusBadge status={c.status} /></td>
                    <td style={{ color: 'var(--hh-text-light)', whiteSpace: 'nowrap' }}>{c.testsTotal ? `${c.testsPassing}/${c.testsTotal}` : '—'}</td>
                    <td style={{ color: 'var(--hh-text-light)' }}>{(c.domains || []).join(', ')}</td>
                    <td style={{ color: 'var(--hh-text-light)' }}>{c.owner || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  )
}

/** Framework Compliance — per-framework control/test posture from Vanta (HIPAA, SOC 2). */
export default function ComplianceFrameworks() {
  const { data: vanta } = useVantaRisk()
  const frameworks = vanta?.frameworks || []
  return (
    <>
      <PageHeader eyebrow="Compliance" title="Framework Compliance" sub="Control coverage and test posture for the frameworks we attest to — sourced from Vanta." />
      {!frameworks.length ? (
        <div className="hh-card" style={{ padding: 22, color: 'var(--hh-text-light)' }}>
          No framework data yet — run the Vanta sync (nightly, or <span className="mono">?action=vanta-sync</span>) to populate HIPAA and SOC 2 compliance.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          {frameworks.map((f) => (
            <FrameworkCard key={f.id} f={f} />
          ))}
          {vanta?.fetchedAt && (
            <div style={{ fontFamily: 'var(--hh-font-body)', fontSize: 11, color: 'var(--hh-mid)' }}>
              From Vanta · synced {new Date(vanta.fetchedAt).toLocaleString()}
            </div>
          )}
        </div>
      )}
    </>
  )
}
