import { Component, type ErrorInfo, type ReactNode } from 'react'

/**
 * Top-level error boundary — turns an otherwise-blank-white-screen render crash
 * into a readable error (message + stack) so failures are diagnosable in prod
 * instead of silently white-screening.
 */
interface State {
  error: Error | null
  info: string
}

export default class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null, info: '' }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // eslint-disable-next-line no-console
    console.error('App crashed:', error, info)
    this.setState({ info: info.componentStack || '' })
  }

  render() {
    const { error, info } = this.state
    if (!error) return this.props.children
    return (
      <div style={{ maxWidth: 820, margin: '40px auto', padding: 24, fontFamily: 'system-ui, sans-serif' }}>
        <h1 style={{ fontSize: 20, color: '#b02a2a', marginBottom: 8 }}>Something went wrong</h1>
        <p style={{ color: '#555', fontSize: 14 }}>
          The app hit an unexpected error while rendering. Details below (also in the browser console):
        </p>
        <pre
          style={{
            background: '#1e2130',
            color: '#f0a07f',
            padding: 16,
            borderRadius: 8,
            overflow: 'auto',
            fontSize: 12,
            whiteSpace: 'pre-wrap',
          }}
        >
          {String(error.stack || error.message)}
          {info ? '\n\nComponent stack:' + info : ''}
        </pre>
        <button
          onClick={() => location.reload()}
          style={{
            marginTop: 12,
            padding: '8px 16px',
            borderRadius: 8,
            border: '1px solid #ccc',
            cursor: 'pointer',
          }}
        >
          Reload
        </button>
      </div>
    )
  }
}
