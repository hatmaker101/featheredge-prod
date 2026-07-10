import { csvDate } from '../../../lib/csv'
import Modal from '../../../components/ui/Modal'
import { useIdentity } from '../identityStore'

export default function RoleRemovalModal({ script, count }: { script: string; count: number }) {
  const { close, toast } = useIdentity()

  const copy = () => {
    navigator.clipboard
      .writeText(script)
      .then(() => toast('Script copied'))
      .catch(() => toast('Copy failed — select and copy manually'))
  }
  const download = () => {
    const blob = new Blob([script], { type: 'text/plain' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'remove-role-assignments-' + csvDate() + '.ps1'
    a.click()
    URL.revokeObjectURL(url)
    toast('Script downloaded')
  }

  return (
    <Modal
      title={<>Removal Script — {count} assignment(s)</>}
      maxWidth={760}
      onClose={close}
      actions={
        <>
          <button className="hh-btn" onClick={close}>
            Close
          </button>
          <button className="hh-btn" onClick={copy}>
            📋 Copy
          </button>
          <button className="hh-btn hh-btn-primary" onClick={download}>
            ⬇ Download .ps1
          </button>
        </>
      }
    >
      <p style={{ fontSize: 12, color: 'var(--hh-text-light)', marginBottom: 10 }}>
        Controlled write: FeatherEdge never modifies Azure directly. Review this script, then run it in{' '}
        <strong>Azure Cloud Shell (PowerShell)</strong>. Add <code>-WhatIf</code> to any line to preview first.
      </p>
      <pre
        style={{ fontSize: 11, background: 'var(--surface-3)', padding: 12, borderRadius: 6, maxHeight: 340, overflow: 'auto', whiteSpace: 'pre-wrap' }}
      >
        {script}
      </pre>
    </Modal>
  )
}
