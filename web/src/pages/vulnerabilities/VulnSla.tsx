import PageHeader from '../../components/PageHeader'
import { vulnIsOpen, vulnSla, type Vuln } from '../../lib/vulnerabilities'
import { useVuln } from './vulnStore'
import VulnTable from './VulnTable'
import './vuln.css'

export default function VulnSla() {
  const q = useVuln()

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

  const config = q.data.config
  const open = q.data.vulns.filter(vulnIsOpen)
  const daysOf = (v: Vuln) => vulnSla(v, config).days || 0
  const breach = open
    .filter((v) => vulnSla(v, config).state === 'breach')
    .sort((a, b) => daysOf(b) - daysOf(a))
  const warn = open
    .filter((v) => vulnSla(v, config).state === 'warning')
    .sort((a, b) => daysOf(a) - daysOf(b))
  const warnPct = Math.round((config.warnThreshold || 0.75) * 100)

  return (
    <>
      <PageHeader
        eyebrow="Exposure management"
        title="SLA Tracking"
        sub={`Critical 7 / High 15 business days (weekends + US holidays excluded); Medium 30 / Low 60 calendar days; Informational has no SLA. Warning fires at ${warnPct}% of the window elapsed.`}
      />

      <div className="hh-toolbar">
        <div className="hh-toolbar-group">
          <span className={`hh-badge ${breach.length ? 'hh-badge-danger' : 'hh-badge-success'}`}>
            {breach.length} breach
          </span>
          <span className={`hh-badge ${warn.length ? 'hh-badge-warning' : 'hh-badge-neutral'}`}>
            {warn.length} warning
          </span>
        </div>
      </div>

      <div style={{ fontWeight: 600, margin: '12px 0 6px', color: 'var(--hh-danger)' }}>
        Breached SLA ({breach.length})
      </div>
      <VulnTable rows={breach} />

      <div style={{ fontWeight: 600, margin: '18px 0 6px', color: 'var(--hh-amber)' }}>
        Approaching SLA ({warn.length})
      </div>
      <VulnTable rows={warn} />
    </>
  )
}
