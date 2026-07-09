import { useAction } from './lib/hooks'
import { useDarkMode } from './lib/theme'

/**
 * Phase 1 foundation smoke-test. Not a real page — it proves the design
 * tokens, dark mode, and the typed API client + TanStack Query layer all work
 * end-to-end on staging. Replaced by the app shell + router next.
 */

interface TokenStatus {
  [integration: string]: unknown
}

function ApiProbe() {
  // token-status is a safe read-only action present in the legacy backend.
  const q = useAction<TokenStatus>('token-status')

  let body: React.ReactNode
  if (q.isPending) body = <span className="hh-badge hh-badge-info">Loading…</span>
  else if (q.isError)
    // Transient failure surfaces as an error — never as "empty" (safeLoad contract).
    body = <span className="hh-badge hh-badge-danger">Transient error — retrying</span>
  else
    body = (
      <pre style={{ margin: 0, fontSize: 12, overflow: 'auto', color: 'var(--hh-text)' }}>
        {JSON.stringify(q.data, null, 2)}
      </pre>
    )

  return (
    <div className="hh-card" style={{ marginTop: 20 }}>
      <div className="hh-card-header">
        <span className="hh-card-title">API client probe — /api/db?action=token-status</span>
        <button className="hh-btn hh-btn-sm" onClick={() => q.refetch()}>
          Refetch
        </button>
      </div>
      {body}
    </div>
  )
}

export default function App() {
  const [dark, toggleDark] = useDarkMode()

  return (
    <div style={{ maxWidth: 880, margin: '0 auto', padding: '40px 24px' }}>
      <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <h1
          style={{
            margin: 0,
            fontSize: 26,
            background: 'var(--hh-gradient-mark)',
            WebkitBackgroundClip: 'text',
            WebkitTextFillColor: 'transparent',
          }}
        >
          FeatherEdge — React rebuild
        </h1>
        <button className="hh-btn" onClick={toggleDark}>
          {dark ? '☀️ Light' : '🌙 Dark'}
        </button>
      </header>
      <p style={{ color: 'var(--hh-text-light)' }}>
        Phase 1 foundation: design tokens + typed API client wired. Everything below renders from the
        ported <code>hh-</code> token system.
      </p>

      <div className="hh-card" style={{ marginTop: 12 }}>
        <div className="hh-card-header">
          <span className="hh-card-title">Kit smoke-test</span>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
          <button className="hh-btn hh-btn-primary">Primary</button>
          <button className="hh-btn hh-btn-success">Success</button>
          <button className="hh-btn hh-btn-danger">Danger</button>
          <button className="hh-btn">Default</button>
          <button className="hh-btn hh-btn-sm">Small</button>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <span className="hh-badge hh-badge-success">Success</span>
          <span className="hh-badge hh-badge-warning">Warning</span>
          <span className="hh-badge hh-badge-danger">Danger</span>
          <span className="hh-badge hh-badge-info">Info</span>
          <span className="hh-badge hh-badge-neutral">Neutral</span>
        </div>
      </div>

      <ApiProbe />
    </div>
  )
}
