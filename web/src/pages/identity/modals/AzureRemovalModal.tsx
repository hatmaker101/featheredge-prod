import { useEffect, useState } from 'react'
import Modal from '../../../components/ui/Modal'
import { callAction } from '../../../lib/api'
import { buildRemovalCommand, type RemovalRequest } from '../../../lib/azureRemoval'
import { useIdentity } from '../identityStore'

interface ReviewResult {
  command?: string
  review?: string
  verdict?: string
  reviewed?: boolean
  error?: string
}

export default function AzureRemovalModal({ request, title }: { request: RemovalRequest; title: string }) {
  const { close, toast } = useIdentity()
  const generated = buildRemovalCommand(request)
  const [command, setCommand] = useState(generated)
  const [phase, setPhase] = useState<'reviewing' | 'done'>('reviewing')
  const [review, setReview] = useState('')
  const [verdict, setVerdict] = useState('')
  const [reviewed, setReviewed] = useState(false)

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const r = await callAction<ReviewResult>('azure-removal-review', {
          body: { kind: request.kind, command: generated },
        })
        if (!alive) return
        if (r.command) setCommand(r.command)
        setReview(r.review || (r.error ? 'Expert review failed — showing the generated command.' : ''))
        setVerdict(r.verdict || (r.error ? 'caution' : ''))
        setReviewed(!!r.reviewed)
      } catch (e) {
        if (!alive) return
        setReview('Expert review unavailable — showing the generated command (' + (e as Error).message + ').')
        setVerdict('caution')
      } finally {
        if (alive) setPhase('done')
      }
    })()
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const copy = () => {
    navigator.clipboard?.writeText(command)
    toast('Command copied — paste into Azure Cloud Shell')
  }

  const verdictBadge =
    verdict === 'caution' ? (
      <span className="hh-badge hh-badge-warning" style={{ fontSize: 10 }}>⚠ caution</span>
    ) : verdict === 'ok' ? (
      <span className="hh-badge hh-badge-success" style={{ fontSize: 10 }}>✓ ok</span>
    ) : null

  return (
    <Modal
      title={title}
      onClose={close}
      maxWidth={780}
      actions={
        <>
          <button className="hh-btn" onClick={close}>
            Close
          </button>
          <button className="hh-btn hh-btn-primary" onClick={copy}>
            📋 Copy command
          </button>
        </>
      }
    >
      <p style={{ fontSize: 13, color: 'var(--hh-text-light)', marginTop: 0 }}>
        {request.items.length} principal(s) flagged for removal. Paste this into <strong>Azure Cloud Shell (Bash)</strong>{' '}
        to complete the task. It’s independently reviewed by a Microsoft Azure identity-admin expert before you run it.
      </p>

      {phase === 'reviewing' ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '10px 12px',
            background: 'var(--hh-frost-50)',
            border: '1px solid var(--hh-border-blue)',
            borderRadius: 8,
            fontSize: 13,
            marginBottom: 10,
          }}
        >
          <div className="hh-spinner" style={{ width: 18, height: 18, marginBottom: 0, borderWidth: 2 }} />
          <span>🤖 Microsoft Azure expert is reviewing the command…</span>
        </div>
      ) : (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            marginBottom: 8,
            flexWrap: 'wrap',
          }}
        >
          <span style={{ fontSize: 12, fontWeight: 600 }}>
            ☁️ Azure Cloud Shell command{' '}
            {reviewed ? (
              <span className="hh-badge hh-badge-success" style={{ fontSize: 10 }}>expert-reviewed</span>
            ) : (
              <span className="hh-badge hh-badge-warning" style={{ fontSize: 10 }}>unreviewed</span>
            )}{' '}
            {verdictBadge}
          </span>
        </div>
      )}

      {review && (
        <div
          style={{
            padding: '8px 10px',
            background: 'var(--surface-3)',
            border: '1px solid var(--hh-border-light)',
            borderRadius: 6,
            fontSize: 12,
            marginBottom: 8,
          }}
        >
          <div style={{ fontWeight: 600, marginBottom: 3 }}>🔍 Expert review</div>
          <div style={{ whiteSpace: 'pre-wrap', color: 'var(--hh-text-light)' }}>{review}</div>
        </div>
      )}

      <div
        style={{
          padding: '8px 10px',
          background: 'rgba(220,38,38,0.08)',
          border: '1px solid var(--hh-danger-bd)',
          borderRadius: 6,
          fontSize: 12,
          marginBottom: 8,
        }}
      >
        ⚠️ <strong>Destructive + tenant-level.</strong> Review every line and verify the targets before running in
        Cloud Shell.
      </div>

      <pre
        style={{
          maxHeight: 'min(420px,50vh)',
          overflow: 'auto',
          background: '#0f1117',
          color: '#e2e8f0',
          padding: 12,
          borderRadius: 8,
          fontSize: 12,
          lineHeight: 1.5,
          whiteSpace: 'pre',
          fontFamily: "'JetBrains Mono','SFMono-Regular',Consolas,monospace",
        }}
      >
        {command}
      </pre>
    </Modal>
  )
}
