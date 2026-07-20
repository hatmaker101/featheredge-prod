import { useState } from 'react'
import { useToast } from '../ToastProvider'

/**
 * Reusable "Push Evidence to Vanta" card. Drop one into any audit section that
 * has a completed review cycle worth filing as evidence.
 *
 * The heavy lifting is server-side: `GET /api/db?action=vanta-push&type=<type>`
 * builds a timestamped CSV of that section's review outcomes and uploads it to
 * the matching Vanta document. Each `type` must be wired in the backend
 * `VANTA_DOCS` map + a CSV generator (api/db/index.js). If the document ID for
 * a type isn't configured yet, the backend returns a clear 503 and we surface
 * it here — so an un-provisioned section degrades gracefully instead of lying.
 *
 * Direct fetch (not the callAction helper) so we can read the JSON error body
 * the backend returns on a non-200 (e.g. not-configured / Vanta rejection).
 */
export default function VantaPushCard({
  type,
  title = '🏅 Push Evidence to Vanta',
  description,
  document,
}: {
  /** vanta-push type — must match a key in the backend VANTA_DOCS map. */
  type: string
  /** Card heading. Defaults to the standard label. */
  title?: string
  /** One-line explanation of what evidence gets pushed. */
  description: React.ReactNode
  /** Human name of the target Vanta document (rendered bold in the default copy). */
  document?: string
}) {
  const toast = useToast()
  const [state, setState] = useState<{ busy: boolean; ok?: boolean; msg: string }>({ busy: false, msg: '' })

  const push = async () => {
    setState({ busy: true, msg: '' })
    toast('Pushing evidence to Vanta…')
    try {
      const res = await fetch(`/api/db?action=vanta-push&type=${encodeURIComponent(type)}`)
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean
        filename?: string
        error?: string
        vantaStatus?: number
        vantaResponse?: { message?: string }
      }
      if (res.ok && data.success) {
        setState({ busy: false, ok: true, msg: `✓ Uploaded ${data.filename} to Vanta` })
        toast(`Evidence pushed to Vanta — ${data.filename}`)
      } else {
        const msg = data.vantaResponse?.message || data.error || `Vanta returned ${data.vantaStatus ?? res.status}`
        setState({ busy: false, ok: false, msg: '✕ ' + msg })
        toast('Vanta push failed — ' + msg)
      }
    } catch (e) {
      setState({ busy: false, ok: false, msg: '✕ ' + (e as Error).message })
      toast('Vanta push error — ' + (e as Error).message)
    }
  }

  return (
    <div className="hh-card" style={{ marginBottom: 20, borderLeft: '4px solid var(--hh-primary, #2563eb)' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontWeight: 600, fontSize: 14 }}>{title}</div>
          <div style={{ fontSize: 12, color: 'var(--hh-text-light)', marginTop: 2, maxWidth: 640 }}>
            {description}
            {document && (
              <>
                {' '}Target document: <strong>{document}</strong>.
              </>
            )}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
          {state.msg && (
            <span style={{ fontSize: 13, color: state.ok ? 'var(--hh-success, #16a34a)' : 'var(--hh-danger)' }}>{state.msg}</span>
          )}
          <button className="hh-btn hh-btn-primary" disabled={state.busy} onClick={push}>
            {state.busy ? '⏳ Pushing…' : '📤 Push to Vanta'}
          </button>
        </div>
      </div>
    </div>
  )
}
