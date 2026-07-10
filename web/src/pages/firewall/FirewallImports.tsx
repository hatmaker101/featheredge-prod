import { useState } from 'react'
import PageHeader from '../../components/PageHeader'
import { callAction } from '../../lib/api'
import { fmtDate, mergeRules, normalizeRules, parseImport } from '../../lib/firewall'
import { useFirewall } from './firewallStore'

type Tab = 'azure' | 'sentinelone' | 'zscaler' | 'history'

interface Source {
  id: Tab
  label: string
  platform: string
  action: string
  configKey: 'azureSyncConfigured' | 's1SyncConfigured' | 'zscalerSyncConfigured'
  arrayKeys: string[]
}

const SOURCES: Source[] = [
  { id: 'azure', label: 'Azure NSG', platform: 'Azure NSG', action: 'azure-nsg', configKey: 'azureSyncConfigured', arrayKeys: ['rules', 'value'] },
  { id: 'sentinelone', label: 'SentinelOne', platform: 'SentinelOne', action: 'sentinelone-firewall', configKey: 's1SyncConfigured', arrayKeys: ['data', 'rules'] },
  { id: 'zscaler', label: 'Zscaler (ZIA)', platform: 'Zscaler', action: 'zscaler-zia', configKey: 'zscalerSyncConfigured', arrayKeys: ['list', 'rules'] },
]

export default function FirewallImports() {
  const { data, save, toast, userEmail, openPaste } = useFirewall()
  const [tab, setTab] = useState<Tab>('azure')
  const cfg = data.config

  const lastSync = (platform: string) => {
    const entries = data.syncHistory
      .filter((s) => s.platform === platform)
      .sort((a, b) => new Date(b.runAt).getTime() - new Date(a.runAt).getTime())
    return entries[0] || null
  }

  const runSync = async (src: Source) => {
    if (!cfg[src.configKey]) {
      toast(`${src.label} sync not enabled`)
      return
    }
    toast(`Syncing from ${src.label}...`)
    try {
      const payload = await callAction<Record<string, unknown>>(src.action)
      let rows: unknown = payload
      for (const k of src.arrayKeys) if (Array.isArray(payload[k])) rows = payload[k]
      const incoming = normalizeRules(rows, src.platform)
      if (!incoming.length) {
        toast('Sync returned no rules')
        return
      }
      let res = { added: 0, updated: 0, stale: 0 }
      await save((d) => {
        res = mergeRules(d, src.platform, incoming, `API: ${src.label}`, userEmail)
      })
      toast(`${src.label} synced: +${res.added}, ~${res.updated}, ${res.stale} stale`)
    } catch {
      toast(`${src.label} sync failed — see console`)
    }
  }

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>, src: Source) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const text = await file.text()
    const incoming = normalizeRules(parseImport(text), src.platform)
    if (!incoming.length) {
      toast('No rules parsed from file — check the format')
      return
    }
    let res = { added: 0, updated: 0, stale: 0 }
    await save((d) => {
      res = mergeRules(d, src.platform, incoming, `File: ${file.name}`, userEmail)
    })
    toast(`${src.label}: +${res.added}, ~${res.updated}, ${res.stale} stale`)
  }

  const renderSyncStatus = (platform: string) => {
    const s = lastSync(platform)
    if (!s) return <span style={{ color: 'var(--hh-text-light)', fontSize: 12 }}>Never synced</span>
    return (
      <span style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>
        Last: {fmtDate(s.runAt)} · {s.added} added, {s.updated} updated, {s.stale} stale
      </span>
    )
  }

  return (
    <>
      <PageHeader
        eyebrow="Firewall audit"
        title="Imports & Sync"
        sub="Bring firewall rules in from each source. File uploads and paste work today. API sync requires the corresponding proxy to be enabled by IT (see Settings)."
      />

      <div className="hh-card" style={{ marginBottom: 20, background: 'var(--hh-warning-bg)', borderColor: 'var(--hh-amber-bd)' }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
          <div style={{ fontSize: 24 }}>ℹ️</div>
          <div style={{ fontSize: 13 }}>
            <strong>How merge works:</strong> Imports match on <code>Platform + Rule ID</code>. Matching rules are{' '}
            <strong>updated</strong> (preserving review history, owner, justification, and compliance state). New rules
            are <strong>added</strong> as <em>Needs Review</em>. Existing rules absent from the import are flagged{' '}
            <strong>Stale</strong>.
          </div>
        </div>
      </div>

      <div className="hh-tabs">
        {SOURCES.map((s) => (
          <button key={s.id} className={`hh-tab ${tab === s.id ? 'active' : ''}`} onClick={() => setTab(s.id)}>
            {s.label}
          </button>
        ))}
        <button className={`hh-tab ${tab === 'history' ? 'active' : ''}`} onClick={() => setTab('history')}>
          Sync History
        </button>
      </div>

      {SOURCES.filter((s) => s.id === tab).map((s) => {
        const enabled = !!cfg[s.configKey]
        return (
          <div key={s.id} className="hh-grid hh-grid-2">
            <div className="hh-card">
              <div className="hh-card-header">
                <span className="hh-card-title">🔌 {s.label} API Sync</span>
                <span>
                  {enabled ? (
                    <span className="hh-badge hh-badge-success">Enabled</span>
                  ) : (
                    <span className="hh-badge hh-badge-warning">Not configured</span>
                  )}
                </span>
              </div>
              <p style={{ fontSize: 13, color: 'var(--hh-text-light)', marginBottom: 12 }}>
                Proxy endpoint: <code>/api/db?action={s.action}</code>
              </p>
              <div style={{ marginBottom: 12 }}>{renderSyncStatus(s.platform)}</div>
              <button className="hh-btn hh-btn-primary" onClick={() => runSync(s)} disabled={!enabled}>
                {enabled ? '🔄 Sync Now' : '🔌 Awaiting IT setup'}
              </button>
              {!enabled && (
                <div style={{ fontSize: 12, color: 'var(--hh-text-light)', marginTop: 8 }}>
                  Enable this source in Settings once IT has provisioned the <code>{s.action}</code> action and
                  credentials.
                </div>
              )}
            </div>

            <div className="hh-card">
              <div className="hh-card-header">
                <span className="hh-card-title">📄 File / Paste Import ({s.label})</span>
              </div>
              <p style={{ fontSize: 13, color: 'var(--hh-text-light)', marginBottom: 12 }}>
                Upload the API JSON export or a CSV with a header row, or paste it directly. The parser auto-detects
                format and maps common field aliases.
              </p>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <label className="hh-btn hh-btn-primary" style={{ margin: 0 }}>
                  📤 Upload File
                  <input
                    type="file"
                    accept=".json,.csv,.txt"
                    onChange={(e) => onFile(e, s)}
                    style={{ display: 'none' }}
                  />
                </label>
                <button className="hh-btn" onClick={() => openPaste(s.platform)}>
                  📋 Paste Data
                </button>
              </div>
            </div>
          </div>
        )
      })}

      {tab === 'history' && (
        <div className="hh-card" style={{ padding: 0 }}>
          {data.syncHistory.length === 0 ? (
            <div className="hh-state">
              <div style={{ fontSize: 40, marginBottom: 8 }}>🕒</div>
              <p>No imports or syncs yet.</p>
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="hh-table">
                <thead>
                  <tr>
                    <th>Date & Time</th>
                    <th>Platform</th>
                    <th>Source</th>
                    <th>Added</th>
                    <th>Updated</th>
                    <th>Stale</th>
                    <th>Triggered By</th>
                  </tr>
                </thead>
                <tbody>
                  {[...data.syncHistory]
                    .sort((a, b) => new Date(b.runAt).getTime() - new Date(a.runAt).getTime())
                    .map((s, i) => (
                      <tr key={i}>
                        <td style={{ whiteSpace: 'nowrap' }}>{new Date(s.runAt).toLocaleString()}</td>
                        <td>{s.platform}</td>
                        <td>{s.source}</td>
                        <td>{s.added}</td>
                        <td>{s.updated}</td>
                        <td>{s.stale}</td>
                        <td>{s.runBy || '—'}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </>
  )
}
