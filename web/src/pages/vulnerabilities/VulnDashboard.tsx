import { useNavigate } from 'react-router-dom'
import PageHeader from '../../components/PageHeader'
import Kpi from '../../components/Kpi'
import {
  VULN_SEV_ORDER,
  assigneeLabel,
  fmtDateTime,
  sevBadgeClass,
  slaBadge,
  vulnIsOpen,
  vulnSla,
  withKev,
  type Vuln,
  type VulnFilter,
} from '../../lib/vulnerabilities'
import { useVuln } from './vulnStore'
import VulnTrends from './VulnTrends'
import './vuln.css'

export default function VulnDashboard() {
  const q = useVuln()
  const nav = useNavigate()

  if (q.isError)
    return (
      <div className="hh-state">
        <p>Couldn’t load vulnerability data (temporary). Your data is safe — refresh to retry.</p>
      </div>
    )
  if (q.isPending || !q.data)
    return (
      <div className="hh-state">
        <div className="hh-spinner" />
        <span>Loading vulnerability data…</span>
      </div>
    )

  const { data, kev } = q
  const config = data.config
  const vulns = data.vulns.map((v) => withKev(v, kev))
  const open = vulns.filter(vulnIsOpen)
  const bySev = (sev: string) => open.filter((v) => v.severity === sev).length
  const breaches = open.filter((v) => vulnSla(v, config).state === 'breach')
  const warnings = open.filter((v) => vulnSla(v, config).state === 'warning')
  const kevOpen = open.filter((v) => v.kev)
  const remediated = vulns.filter((v) => v.status === 'Remediated' || v.status === 'Tanium Resolved').length
  const unassigned = open.filter((v) => !v.assigned).length
  const last = data.syncHistory.length ? data.syncHistory[data.syncHistory.length - 1] : null
  const topBreaches = [...breaches]
    .sort(
      (a, b) =>
        (VULN_SEV_ORDER[b.severity] || 0) - (VULN_SEV_ORDER[a.severity] || 0) ||
        (vulnSla(b, config).days || 0) - (vulnSla(a, config).days || 0),
    )
    .slice(0, 10)

  const goList = (patch: Partial<VulnFilter>) => nav('/vulnerabilities/vuln-list', { state: { filter: patch } })

  const tile = (
    label: string,
    value: number,
    accent: string,
    numColor: string | undefined,
    onClick?: () => void,
  ) => (
    <div onClick={onClick} style={onClick ? { cursor: 'pointer' } : undefined}>
      <Kpi label={label} value={value} accent={accent} numColor={numColor} />
    </div>
  )

  return (
    <>
      <PageHeader
        eyebrow="Exposure management"
        title="Vulnerabilities"
        sub={`Tanium Comply vulnerability posture, remediation tracking, and SLA enforcement (Critical 7 / High 15 business days; Medium 30 / Low 60 calendar days). ${
          last ? `Last synced ${fmtDateTime(last.runAt)}${last.deferred ? ' · ⚠ last run partial' : ''}.` : 'Not synced yet.'
        }`}
      />

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5,1fr)', gap: 14, marginBottom: 16 }}>
        {tile('🚨 Exploited (KEV)', kevOpen.length, 'var(--hh-danger-strong)', 'var(--hh-danger-ink)', () =>
          goList({ kev: true, status: 'open' }),
        )}
        {tile('SLA Breaches', breaches.length, 'var(--hh-danger-strong)', 'var(--hh-danger-ink)', () =>
          goList({ sla: 'breach', status: 'open' }),
        )}
        {tile('SLA Warnings', warnings.length, 'var(--hh-amber)', 'var(--hh-amber)', () =>
          nav('/vulnerabilities/vuln-sla'),
        )}
        {tile('Open Vulnerabilities', open.length, 'var(--hh-frost)', undefined, () => goList({ status: 'open' }))}
        {tile('Remediated', remediated, 'var(--hh-mint)', 'var(--hh-mint-ink)', undefined)}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 14, marginBottom: 16 }}>
        {tile('Critical (open)', bySev('Critical'), 'var(--hh-danger-strong)', 'var(--hh-danger-ink)', undefined)}
        {tile('High (open)', bySev('High'), 'var(--hh-coral)', 'var(--hh-coral-ink)', undefined)}
        {tile('Medium (open)', bySev('Medium'), 'var(--hh-amber)', undefined, undefined)}
        {tile('Unassigned (open)', unassigned, 'var(--hh-violet)', 'var(--hh-violet-ink)', undefined)}
      </div>

      <div className="hh-card">
        <div className="hh-card-header">
          <span className="hh-card-title">🔴 Top SLA breaches</span>
          <button className="hh-btn hh-btn-sm" onClick={() => nav('/vulnerabilities/vuln-sla')}>
            View SLA tracking →
          </button>
        </div>
        {topBreaches.length === 0 ? (
          <div style={{ fontSize: 13, color: 'var(--hh-text-light)' }}>No SLA breaches. 🎉</div>
        ) : (
          <table className="hh-table" style={{ fontSize: 12 }}>
            <thead>
              <tr>
                <th>CVE</th>
                <th>Severity</th>
                <th>Hosts</th>
                <th>SLA</th>
                <th>Assignee</th>
              </tr>
            </thead>
            <tbody>
              {topBreaches.map((v: Vuln) => {
                const badge = slaBadge(v, config)
                return (
                  <tr key={v.cveId}>
                    <td>
                      <strong>{v.cveId}</strong>
                    </td>
                    <td>
                      <span className={`hh-badge ${sevBadgeClass(v.severity)}`}>{v.severity}</span>
                    </td>
                    <td>{v.affectedHostCount}</td>
                    <td>{badge && <span className={`hh-badge ${badge.cls}`}>{badge.label}</span>}</td>
                    <td>{assigneeLabel(v.assigned, data, q.me) || '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      <VulnTrends history={data.history} />
    </>
  )
}
