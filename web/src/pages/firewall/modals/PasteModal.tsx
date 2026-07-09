import { useState } from 'react'
import Modal from '../../../components/ui/Modal'
import { useFirewall } from '../firewallStore'
import { mergeRules, normalizeRules, parseImport } from '../../../lib/firewall'

export default function PasteModal({ platform }: { platform: string }) {
  const { save, close, toast, userEmail } = useFirewall()
  const [text, setText] = useState('')

  const onSubmit = async () => {
    const rows = parseImport(text)
    const incoming = normalizeRules(rows, platform)
    if (!incoming.length) {
      toast('No rules parsed — check the format')
      return
    }
    let result = { added: 0, updated: 0, stale: 0 }
    await save((d) => {
      result = mergeRules(d, platform, incoming, 'Paste import', userEmail)
    })
    toast(`${platform}: +${result.added}, ~${result.updated}, ${result.stale} stale`)
    close()
  }

  return (
    <Modal
      title={`Paste Data — ${platform}`}
      onClose={close}
      actions={
        <>
          <button className="hh-btn" onClick={close}>
            Cancel
          </button>
          <button className="hh-btn hh-btn-primary" onClick={onSubmit}>
            Parse & Merge
          </button>
        </>
      }
    >
      <p style={{ fontSize: 13, color: 'var(--hh-text-light)', marginBottom: 12 }}>
        Paste JSON or CSV. The parser auto-detects format and tries common field-name aliases.
      </p>
      <div className="hh-field">
        <textarea
          className="hh-textarea"
          value={text}
          onChange={(e) => setText(e.target.value)}
          style={{ minHeight: 240, fontFamily: "'SF Mono', Monaco, Consolas, monospace", fontSize: 12 }}
          placeholder='Paste JSON array, JSON object with "value"/"rules"/"data" key, or CSV with header row…'
        />
      </div>
    </Modal>
  )
}
