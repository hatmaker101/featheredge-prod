import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import PageHeader from '../../components/PageHeader'
import { callAction } from '../../lib/api'
import { blobKey } from '../../lib/hooks'
import { useDlp } from './dlpStore'
import { DLP_BLOB, fmtDateTime, mergeDlpPolicies, type DlpPolicy } from '../../lib/dlp'

interface DlpSyncPayload {
  rules?: DlpPolicy[]
  errors?: unknown[]
  error?: string
}
interface AutoSyncPayload {
  fetched?: number
  added?: number
  updated?: number
  stale?: number
  error?: string
}

export default function DlpSync() {
  const q = useDlp()
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [statusText, setStatusText] = useState('')

  if (q.dlpState.isError)
    return (
      <div className="hh-state">
        <p>Couldn’t load DLP data (temporary). Your data is safe — refresh to retry.</p>
      </div>
    )
  if (q.dlpState.isPending)
    return (
      <div className="hh-state">
        <div className="hh-spinner" />
        <span>Loading DLP data…</span>
      </div>
    )

  const history = [...q.dlp.syncHistory].sort((a, b) => new Date(b.runAt).getTime() - new Date(a.runAt).getTime())

  const syncNow = async () => {
    setBusy(true)
    setStatusText('Syncing…')
    q.toast('Syncing DLP policies from Zscaler ZIA…')
    try {
      const payload = await callAction<DlpSyncPayload>('zscaler-dlp')
      if (payload.error) throw new Error(payload.error)
      const incoming = payload.rules || []
      if (!incoming.length) {
        q.toast('Sync returned no DLP policies')
        return
      }
      let res = { added: 0, updated: 0, stale: 0 }
      await q.saveDlp((d) => {
        res = mergeDlpPolicies(d, incoming, q.userEmail)
      })
      q.toast(`DLP sync: ${incoming.length} policies (${res.added} new, ${res.updated} updated, ${res.stale} stale)`)
    } catch (e) {
      q.toast('DLP sync failed — ' + (e as Error).message)
      setStatusText('Error: ' + (e as Error).message)
    } finally {
      setBusy(false)
      setStatusText('')
    }
  }

  const autoSync = async () => {
    setBusy(true)
    q.toast('Running server-side DLP auto-sync…')
    try {
      const payload = await callAction<AutoSyncPayload>('dlp-auto-sync')
      if (payload.error) throw new Error(payload.error)
      q.toast(
        `Auto-sync: ${payload.fetched} fetched, +${payload.added} new, ~${payload.updated} updated, ${payload.stale} stale`,
      )
      await qc.invalidateQueries({ queryKey: blobKey(DLP_BLOB) })
    } catch (e) {
      q.toast('DLP auto-sync failed — ' + (e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="DLP audit"
        title="Imports & Sync"
        sub="Pull DLP policies from Zscaler ZIA Web DLP, sync Purview labels, and manage the GenAI queue."
      />

      <div className="hh-card" style={{ marginBottom: 24 }}>
        <div className="hh-card-header">
          <span className="hh-card-title">🔌 Zscaler ZIA DLP Sync</span>
        </div>
        <p style={{ fontSize: 13, color: 'var(--hh-text-light)', marginBottom: 16 }}>
          Fetches Web DLP rules via <code>/api/db?action=zscaler-dlp</code>. Reuses ZIA OneAPI credentials
          (<code>ZSCALER_CLIENT_ID</code>, <code>ZSCALER_CLIENT_SECRET</code>, <code>ZSCALER_VANITY_DOMAIN</code>). API
          client requires <strong>DLP read</strong> scope.
        </p>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button className="hh-btn hh-btn-primary" onClick={syncNow} disabled={busy}>
            🔄 Sync Now
          </button>
          <button className="hh-btn" onClick={autoSync} disabled={busy}>
            ☁️ Server Auto-Sync
          </button>
          <span style={{ fontSize: 13, color: 'var(--hh-text-light)' }}>{statusText}</span>
        </div>
        <p style={{ fontSize: 11, color: 'var(--hh-text-light)', marginTop: 8 }}>
          <em>Sync Now</em> fetches and merges into browser state (manual). <em>Server Auto-Sync</em> runs the full
          fetch + merge + persist server-side (same as the scheduled cron).
        </p>
      </div>

      <div className="hh-card">
        <div className="hh-card-header">
          <span className="hh-card-title">Sync History</span>
        </div>
        {history.length === 0 ? (
          <div className="hh-state" style={{ padding: 24 }}>
            <span>No syncs yet.</span>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="hh-table">
              <thead>
                <tr>
                  <th>Date &amp; Time</th>
                  <th>Source</th>
                  <th style={{ textAlign: 'right' }}>Added</th>
                  <th style={{ textAlign: 'right' }}>Updated</th>
                  <th style={{ textAlign: 'right' }}>Stale</th>
                  <th>By</th>
                </tr>
              </thead>
              <tbody>
                {history.map((s, i) => (
                  <tr key={s.id || i}>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(s.runAt)}</td>
                    <td style={{ fontSize: 12 }}>{s.source || '—'}</td>
                    <td style={{ textAlign: 'right' }}>{s.added ?? '—'}</td>
                    <td style={{ textAlign: 'right' }}>{s.updated ?? '—'}</td>
                    <td style={{ textAlign: 'right' }}>{s.stale ?? '—'}</td>
                    <td style={{ fontSize: 12 }}>{s.triggeredBy || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  )
}
