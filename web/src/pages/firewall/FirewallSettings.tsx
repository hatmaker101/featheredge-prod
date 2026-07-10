import { useState } from 'react'
import PageHeader from '../../components/PageHeader'
import { useAction } from '../../lib/hooks'
import {
  emptyFirewallData,
  getReviewCadence,
  seedFirewallData,
  setReviewCadence,
} from '../../lib/firewall'
import { useFirewall } from './firewallStore'

interface TokenInfo {
  configured?: boolean
  level?: string
  daysLeft?: number
  expiresAt?: string
}

const CADENCES = [30, 60, 90, 180, 365]

function TokenRow({ label, info }: { label: string; info?: TokenInfo }) {
  let badge = <span className="hh-badge hh-badge-neutral">Not configured</span>
  if (info?.configured) {
    if (info.level === 'expired' || info.level === 'critical')
      badge = <span className="hh-badge hh-badge-danger">🔴 {info.daysLeft ?? 0} day(s) left</span>
    else if (info.level === 'warning')
      badge = <span className="hh-badge hh-badge-warning">🟡 {info.daysLeft} days left</span>
    else if (info.level === 'ok')
      badge = <span className="hh-badge hh-badge-success">🟢 {info.daysLeft} days left</span>
    else badge = <span className="hh-badge hh-badge-success">Configured</span>
  }
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        padding: '8px 0',
        borderBottom: '1px solid var(--hh-border-light)',
      }}
    >
      <span>
        <strong>{label}</strong>
        {info?.expiresAt ? ` — expires ${info.expiresAt}` : ''}
      </span>
      {badge}
    </div>
  )
}

export default function FirewallSettings() {
  const { data, save, toast, freshserviceConfigured } = useFirewall()
  const status = useAction<Record<string, TokenInfo>>('token-status')
  const cfg = data.config
  const [cadence, setCadence] = useState(getReviewCadence())
  const [clearSection, setClearSection] = useState('')

  const saveSources = async (patch: Partial<typeof cfg>) => {
    await save((d) => {
      Object.assign(d.config, patch)
    })
    toast('Source settings saved')
  }

  const clear = async () => {
    if (!clearSection) return
    const label =
      clearSection === 'rules' ? 'all firewall rules' : `${clearSection} rules`
    if (!confirm(`Delete ${label}? Findings, change requests and reviews are kept.`)) return
    let removed = 0
    await save((d) => {
      const before = d.rules.length
      d.rules = clearSection === 'rules' ? [] : d.rules.filter((r) => r.platform !== clearSection)
      removed = before - d.rules.length
    })
    toast(`Cleared ${removed} rule(s)`)
    setClearSection('')
  }

  const wipe = async () => {
    if (!confirm('Permanently delete ALL rules, findings, change requests, reviews, and sync history?')) return
    if (!confirm('Really wipe everything? Click OK to confirm.')) return
    await save((d) => {
      const empty = emptyFirewallData()
      d.rules = empty.rules
      d.findings = empty.findings
      d.changes = empty.changes
      d.reviews = empty.reviews
      d.syncHistory = empty.syncHistory
      d.config = {
        freshserviceConfigured: cfg.freshserviceConfigured || false,
        azureSyncConfigured: cfg.azureSyncConfigured || false,
        s1SyncConfigured: cfg.s1SyncConfigured || false,
        zscalerSyncConfigured: cfg.zscalerSyncConfigured || false,
        nextCrNumber: 1,
        nextFindingNumber: 1,
      }
    })
    toast('All data wiped')
  }

  const reset = async () => {
    if (!confirm('This will erase ALL data and restore seed data from the original Excel file. Continue?')) return
    await save((d) => {
      const seed = seedFirewallData()
      d.rules = seed.rules
      d.findings = seed.findings
      d.changes = seed.changes
      d.reviews = seed.reviews
      d.syncHistory = seed.syncHistory
      d.config = seed.config
    })
    toast('Data reset to seed')
  }

  const summary = [
    ['Rules', data.rules.length],
    ['Findings', data.findings.length],
    ['Changes', data.changes.length],
    ['Reviews', data.reviews.length],
  ] as const

  return (
    <>
      <PageHeader
        eyebrow="Firewall audit"
        title="Settings"
        sub="Integrations, API tokens, review cadence, and data management."
      />

      <div className="hh-card" style={{ marginBottom: 20 }}>
        <div className="hh-card-header">
          <span className="hh-card-title">🔑 API Token Status</span>
        </div>
        {status.isPending ? (
          <div style={{ fontSize: 14, color: 'var(--hh-text-light)' }}>Loading token status…</div>
        ) : status.isError ? (
          <div style={{ fontSize: 14, color: 'var(--hh-text-light)' }}>
            Unable to load token status (proxy may not be deployed yet).
          </div>
        ) : (
          <>
            <TokenRow label="Azure Service Principal" info={status.data?.azure} />
            <TokenRow label="SentinelOne Service User" info={status.data?.sentinelone} />
            <TokenRow label="Zscaler ZIA OneAPI" info={status.data?.zscaler} />
            <TokenRow label="FreshService" info={status.data?.freshservice} />
          </>
        )}
      </div>

      <div className="hh-card" style={{ marginBottom: 20 }}>
        <div className="hh-card-header">
          <span className="hh-card-title">🔌 Source Integrations</span>
        </div>
        <p style={{ fontSize: 14, color: 'var(--hh-text-light)', marginBottom: 16 }}>
          Toggle these on <strong>only after</strong> IT has provisioned the corresponding proxy action in{' '}
          <code>/api/db</code>. With a toggle off, Imports & Sync falls back to file upload and paste.
        </p>
        {(
          [
            ['azureSyncConfigured', 'Azure NSG sync enabled', 'azure-nsg'],
            ['s1SyncConfigured', 'SentinelOne sync enabled', 'sentinelone-firewall'],
            ['zscalerSyncConfigured', 'Zscaler ZIA sync enabled', 'zscaler-zia'],
          ] as const
        ).map(([key, label, action]) => (
          <div className="hh-field" key={key}>
            <label className="hh-label" style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 'normal' }}>
              <input type="checkbox" checked={!!cfg[key]} onChange={(e) => saveSources({ [key]: e.target.checked })} />
              <strong>{label}</strong> — proxy: <code>/api/db?action={action}</code>
            </label>
          </div>
        ))}
      </div>

      <div className="hh-card" style={{ marginBottom: 20 }}>
        <div className="hh-card-header">
          <span className="hh-card-title">📤 FreshService Integration</span>
        </div>
        <p style={{ fontSize: 14, color: 'var(--hh-text-light)' }}>
          {freshserviceConfigured
            ? '✅ Connected. Change requests submitted from this app create FreshService Changes directly.'
            : '⚠️ Not yet configured. Once FRESHSERVICE_DOMAIN and FRESHSERVICE_API_KEY are set in the SWA app settings, this activates. Until then, CRs are saved locally and the ticket number can be added manually.'}
        </p>
      </div>

      <div className="hh-card" style={{ marginBottom: 20 }}>
        <div className="hh-card-header">
          <span className="hh-card-title">🗓️ Review Cadence</span>
        </div>
        <p style={{ fontSize: 14, color: 'var(--hh-text-light)', marginBottom: 12 }}>
          How often firewall rules should be re-reviewed — drives the “overdue for review” flags across the app.
        </p>
        <select
          className="hh-select"
          style={{ width: 220 }}
          value={cadence}
          onChange={(e) => {
            const d = parseInt(e.target.value, 10)
            setReviewCadence(d)
            setCadence(d)
            toast(`Review cadence set to ${d} days`)
          }}
        >
          {CADENCES.map((d) => (
            <option key={d} value={d}>
              Every {d} days
            </option>
          ))}
        </select>
      </div>

      <div className="hh-card" style={{ marginBottom: 20 }}>
        <div className="hh-card-header">
          <span className="hh-card-title">📊 Data Summary</span>
        </div>
        <div className="hh-grid hh-grid-4">
          {summary.map(([label, n]) => (
            <div key={label}>
              <div className="stat-label">{label}</div>
              <div className="stat-value" style={{ fontSize: 24 }}>
                {n}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="hh-card">
        <div className="hh-card-header">
          <span className="hh-card-title">⚠️ Danger Zone</span>
        </div>
        <div style={{ marginBottom: 16 }}>
          <p style={{ fontSize: 14, color: 'var(--hh-text-light)', marginBottom: 6 }}>
            <strong>Clear a specific section</strong> — removes only those rules; findings, change requests and reviews
            are kept.
          </p>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <select className="hh-select" style={{ width: 220 }} value={clearSection} onChange={(e) => setClearSection(e.target.value)}>
              <option value="">— Select section —</option>
              <option value="rules">All Firewall Rules</option>
              <option value="Azure NSG">Azure NSG rules</option>
              <option value="SentinelOne">SentinelOne rules</option>
              <option value="Zscaler">Zscaler rules</option>
            </select>
            <button className="hh-btn hh-btn-danger" onClick={clear}>
              🗑️ Delete section
            </button>
          </div>
        </div>
        <div style={{ marginBottom: 16, paddingTop: 12, borderTop: '1px solid var(--hh-border-light)' }}>
          <p style={{ fontSize: 14, color: 'var(--hh-text-light)', marginBottom: 8 }}>
            <strong>Wipe All Data</strong> — removes every rule, finding, change request, review, and sync history entry.
          </p>
          <button className="hh-btn hh-btn-danger" onClick={wipe}>
            🗑️ Wipe All Data
          </button>
        </div>
        <div style={{ paddingTop: 12, borderTop: '1px solid var(--hh-border-light)' }}>
          <p style={{ fontSize: 14, color: 'var(--hh-text-light)', marginBottom: 8 }}>
            <strong>Reset to Seed Data</strong> — restores the original 20 rules and 1 finding. Demo/testing only.
          </p>
          <button className="hh-btn" onClick={reset}>
            ↺ Reset to Seed Data
          </button>
        </div>
      </div>
    </>
  )
}
