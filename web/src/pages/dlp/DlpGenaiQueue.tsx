import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { callAction } from '../../lib/api'
import { blobKey } from '../../lib/hooks'
import { useDlp } from './dlpStore'
import QueueTable from './QueueTable'
import { DEFAULT_QUEUE_FILTER, GQ_BLOB, type QueueFilter } from '../../lib/dlp'

interface IngestPayload {
  added?: number
  updated?: number
  error?: string
}

export default function DlpGenaiQueue() {
  const q = useDlp()
  const qc = useQueryClient()
  const [filter, setFilter] = useState<QueueFilter>(DEFAULT_QUEUE_FILTER)
  const [busy, setBusy] = useState(false)

  if (q.gqState.isError)
    return (
      <div className="hh-state">
        <p>Couldn’t load the GenAI queue (temporary). Refresh to retry.</p>
      </div>
    )
  if (q.gqState.isPending)
    return (
      <div className="hh-state">
        <div className="hh-spinner" />
        <span>Loading GenAI queue…</span>
      </div>
    )

  const recs = q.gq.records
  const lastSync = q.gq.syncHistory.length ? q.gq.syncHistory[q.gq.syncHistory.length - 1] : null

  const sync = async () => {
    setBusy(true)
    try {
      const payload = await callAction<IngestPayload>('genai-ingest')
      if (payload.error) throw new Error(payload.error)
      await qc.invalidateQueries({ queryKey: blobKey(GQ_BLOB) })
      q.toast(`Synced: ${payload.added ?? 0} new, ${payload.updated ?? 0} updated`)
    } catch (e) {
      q.toast('Sync error: ' + (e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const setDisposition = (id: string, status: string) => {
    q.saveGq((d) => {
      const rec = d.records.find((r) => r.id === id)
      if (!rec) return
      rec.disposition = { ...rec.disposition, status, by: q.userEmail, at: new Date().toISOString() }
    })
      .then(() => q.toast('Disposition saved'))
      .catch(() => {})
  }

  const header = (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 10,
        marginBottom: 20,
      }}
    >
      <div>
        <h2 style={{ fontFamily: 'var(--hh-font-accent)', fontSize: 20, margin: '0 0 2px' }}>🤖 GenAI Queue</h2>
        {lastSync ? (
          <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>
            Last synced {lastSync.runAt.slice(0, 16).replace('T', ' ')} — {lastSync.added} added, {lastSync.updated}{' '}
            updated
          </div>
        ) : (
          <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>Never synced</div>
        )}
      </div>
      <button className="hh-btn hh-btn-primary" onClick={sync} disabled={busy}>
        ↻ Sync Now
      </button>
    </div>
  )

  if (!recs.length) {
    return (
      <div style={{ padding: 8 }}>
        {header}
        <div className="hh-card" style={{ marginBottom: 16 }}>
          <div style={{ fontWeight: 600, marginBottom: 10 }}>Setup required — ZINSIGHTS Reader role</div>
          <ol style={{ fontSize: 13, color: 'var(--hh-text-light)', lineHeight: 1.9, margin: 0, paddingLeft: 20 }}>
            <li>
              Assign the <strong>ZINSIGHTS Reader</strong> role to the FeatherEdge OAuth2 client in ZIdentity
            </li>
            <li>Capture the list/search XHR from Zscaler Web Insights (GenAI filter applied) — see §7 of the plan</li>
            <li>
              Set <code>ZINSIGHTS_LIST_URL</code> in <code>api/db/index.js</code>
            </li>
            <li>
              Hit <strong>Sync Now</strong> — records will populate here
            </li>
          </ol>
        </div>
        <div className="hh-card">
          <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>
            In the meantime use <strong>Manual Import</strong> in this sidebar to load records from a Zscaler XLSX
            export.
          </div>
        </div>
      </div>
    )
  }

  return (
    <div style={{ padding: 8 }}>
      {header}
      <QueueTable records={recs} filter={filter} setFilter={setFilter} onDisposition={setDisposition} />
    </div>
  )
}
