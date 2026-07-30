import { useQueryClient } from '@tanstack/react-query'
import { useToast } from '../../components/ToastProvider'
import { useActionMutation, blobKey } from '../../lib/hooks'
import { useVantaRisk } from '../../lib/vanta'

/** "3m ago" / "2h ago" / "5d ago" / "just now" from an ISO timestamp. */
function ago(iso?: string): string {
  if (!iso) return 'never'
  const ms = Date.now() - new Date(iso).getTime()
  if (isNaN(ms)) return 'never'
  const s = Math.floor(ms / 1000)
  if (s < 60) return 'just now'
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  return `${Math.floor(h / 24)}d ago`
}

function when(iso: string): string {
  const d = new Date(iso)
  return isNaN(d.getTime()) ? iso : d.toLocaleString()
}

/**
 * Sync bar for the Compliance section — shows last-synced time + status and a
 * "Sync now" button that triggers the vanta-sync action, with a collapsible run
 * history (incl. Vanta 429 / errors). Appears above both compliance views.
 */
export default function ComplianceSyncBar() {
  const toast = useToast()
  const qc = useQueryClient()
  const { data: vanta } = useVantaRisk()
  const sync = useActionMutation('vanta-sync')

  const history = vanta?.syncHistory || []
  const last = history[0]
  const lastErr = last?.controlEnrichError || last?.error || (sync.error as Error | null)?.message || null

  const pill =
    last == null
      ? { label: 'Not synced yet', fg: 'var(--hh-mid)', bg: 'var(--surface-2)' }
      : last.ok
        ? { label: 'Synced', fg: 'var(--hh-mint-ink)', bg: 'var(--hh-mint-100)' }
        : { label: 'Last sync had errors', fg: 'var(--hh-danger-ink)', bg: 'var(--hh-danger-bg)' }

  const runSync = () => {
    if (sync.isPending) return
    sync.mutate(undefined, {
      onSuccess: () => toast('Vanta sync complete'),
      onError: (e) => toast('Sync failed — ' + (e as Error).message),
      onSettled: () => qc.invalidateQueries({ queryKey: blobKey('vanta-risk.json') }),
    })
  }

  return (
    <div className="hh-card" style={{ padding: '12px 18px', marginBottom: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', flex: 1, minWidth: 0 }}>
          <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 12.5, fontWeight: 600, color: 'var(--hh-text)' }}>
            Vanta compliance
          </span>
          <span style={{ fontFamily: 'var(--hh-font-body)', fontSize: 12, color: 'var(--hh-text-light)' }}>
            · last synced {ago(vanta?.fetchedAt)}
          </span>
          <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 10.5, fontWeight: 600, color: pill.fg, background: pill.bg, padding: '2px 9px', borderRadius: 999, whiteSpace: 'nowrap' }}>
            {pill.label}
          </span>
        </div>
        <button className="hh-btn hh-btn-primary" onClick={runSync} disabled={sync.isPending} style={{ whiteSpace: 'nowrap' }}>
          {sync.isPending ? 'Syncing… (up to ~2 min)' : '↻ Sync now'}
        </button>
      </div>

      {lastErr && (
        <div style={{ fontFamily: 'var(--hh-font-body)', fontSize: 11.5, color: 'var(--hh-danger-ink)' }}>
          {sync.isPending ? '' : `Last error: ${lastErr}`}
        </div>
      )}

      {history.length > 0 && (
        <details>
          <summary style={{ cursor: 'pointer', fontFamily: 'var(--hh-font-heading)', fontSize: 11, fontWeight: 600, color: 'var(--hh-frost-ink)' }}>
            Sync history ({history.length})
          </summary>
          <div style={{ overflowX: 'auto', marginTop: 8 }}>
            <table className="hh-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Trigger</th>
                  <th>Result</th>
                  <th>Controls</th>
                  <th>Duration</th>
                  <th>Error</th>
                </tr>
              </thead>
              <tbody>
                {history.map((h, i) => (
                  <tr key={h.at + i}>
                    <td style={{ whiteSpace: 'nowrap' }}>{when(h.at)}</td>
                    <td style={{ color: 'var(--hh-text-light)' }}>{h.triggeredBy || '—'}</td>
                    <td style={{ color: h.ok ? 'var(--hh-mint-ink)' : 'var(--hh-danger-ink)', fontWeight: 600 }}>{h.ok ? 'OK' : 'Failed'}</td>
                    <td style={{ color: 'var(--hh-text-light)', whiteSpace: 'nowrap' }}>
                      {h.controlsEnriched != null && h.uniqueControls != null ? `${h.controlsEnriched}/${h.uniqueControls}` : '—'}
                    </td>
                    <td style={{ color: 'var(--hh-text-light)', whiteSpace: 'nowrap' }}>{h.durationMs != null ? `${(h.durationMs / 1000).toFixed(1)}s` : '—'}</td>
                    <td style={{ color: 'var(--hh-danger-ink)', fontSize: 11 }}>{h.controlEnrichError || h.error || ''}</td>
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
