import { useState } from 'react'
import Modal from '../../../components/ui/Modal'
import { useAction } from '../../../lib/hooks'
import { callAction } from '../../../lib/api'
import { fmtDateTime } from '../../../lib/vulnerabilities'
import { useVuln } from '../vulnStore'

interface MitRef {
  url: string
}
interface Mitigation {
  kev?: { exploited?: boolean; ransomware?: string; requiredAction?: string; dueDate?: string }
  kevCatalog?: { error?: string; count?: number; catalogVersion?: string; fetchedAt?: string }
  nvd?: { cvss?: { score?: number; severity?: string }; cwes?: string[]; description?: string }
  nvdError?: string
  summary?: { text?: string; model?: string; skipped?: boolean; error?: string }
  references?: { patch?: MitRef[]; vendor?: MitRef[]; mitigation?: MitRef[]; other?: MitRef[]; exploit?: MitRef[] }
}

interface ScriptState {
  phase?: 'draft' | 'review'
  script?: string
  model?: string
  reviewed?: boolean
  verdict?: string
  review?: string
  skipped?: boolean
  error?: string
}

function RefList({ title, arr }: { title: string; arr?: MitRef[] }) {
  if (!arr || !arr.length) return null
  return (
    <div style={{ marginTop: 8 }}>
      <div style={{ fontSize: 12, fontWeight: 600 }}>
        {title} ({arr.length})
      </div>
      {arr.slice(0, 15).map((r) => (
        <div key={r.url} style={{ fontSize: 12, wordBreak: 'break-all' }}>
          <a href={r.url} target="_blank" rel="noreferrer">
            {r.url}
          </a>
        </div>
      ))}
    </div>
  )
}

export default function MitigationModal({ cveId }: { cveId: string }) {
  const { data, close, addNote, toast } = useVuln()
  const q = useAction<Mitigation>('vuln-mitigation', { params: { cve: cveId } })
  const [script, setScript] = useState<ScriptState | null>(null)

  const d = q.data
  const v = data.vulns.find((x) => x.cveId === cveId)

  const addToNotes = async () => {
    if (!d) return
    const parts: string[] = []
    if (d.summary?.text) parts.push('Recommended remediation:\n' + d.summary.text)
    if (d.kev?.exploited && d.kev.requiredAction)
      parts.push('CISA required action: ' + d.kev.requiredAction + (d.kev.dueDate ? ' (due ' + d.kev.dueDate + ')' : ''))
    const patch = d.references?.patch || []
    if (patch.length) parts.push('Patch refs:\n' + patch.slice(0, 5).map((r) => r.url).join('\n'))
    const text = parts.join('\n\n')
    if (!text) {
      toast('Nothing to add')
      return
    }
    await addNote(cveId, text)
    toast('Added mitigation notes to ' + cveId)
  }

  // Two-phase AI remediation: draft (highest model) → independent expert review.
  const genScript = async () => {
    const product = v && v.products ? v.products.join(', ') : ''
    setScript({ phase: 'draft' })
    let draft: { script?: string; model?: string; skipped?: string; error?: string }
    try {
      draft = await callAction('vuln-remediation-script', { params: { cve: cveId, product } })
    } catch (e) {
      setScript({ error: (e as Error).message })
      return
    }
    if (draft.skipped) {
      setScript({ skipped: true })
      return
    }
    if (draft.error) {
      setScript({ error: draft.error })
      return
    }
    setScript({ phase: 'review', script: draft.script, model: draft.model })
    try {
      const rev = await callAction<ScriptState>('vuln-script-review', {
        body: { cve: cveId, product, script: draft.script },
      })
      setScript(rev)
    } catch (e) {
      setScript({
        script: draft.script,
        model: draft.model,
        reviewed: false,
        verdict: 'caution',
        review: 'Expert review unavailable — showing the first-pass draft (' + (e as Error).message + ').',
      })
    }
  }

  const kev = d?.kev
  const cat = d?.kevCatalog
  const nvd = d?.nvd
  const s = d?.summary

  return (
    <Modal title={<span>🔎 Mitigation — {cveId}</span>} onClose={close} maxWidth={720} actions={<button className="hh-btn" onClick={close}>Close</button>}>
      {q.isError ? (
        <div style={{ color: 'var(--hh-danger)' }}>Lookup failed — refresh to retry.</div>
      ) : q.isPending || !d ? (
        <div style={{ color: 'var(--hh-text-light)' }}>⏳ Looking up NVD + CISA KEV…</div>
      ) : (
        <>
          {kev?.exploited ? (
            <div
              style={{
                padding: '8px 10px',
                background: 'var(--hh-danger-bg)',
                border: '1px solid var(--hh-danger-bd)',
                borderRadius: 6,
                fontSize: 13,
              }}
            >
              <strong>
                🚨 In CISA KEV — actively exploited
                {kev.ransomware && kev.ransomware.toLowerCase() === 'known' ? ' · known ransomware use' : ''}.
              </strong>
              {kev.requiredAction && (
                <div style={{ marginTop: 4 }}>
                  <strong>Required action:</strong> {kev.requiredAction}
                </div>
              )}
              {kev.dueDate && (
                <div>
                  <strong>Due:</strong> {kev.dueDate}
                </div>
              )}
            </div>
          ) : (
            <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>
              Not in the CISA Known-Exploited-Vulnerabilities catalog.
            </div>
          )}

          {cat && (
            <div style={{ marginTop: 4, fontSize: 11, color: cat.error && !cat.count ? 'var(--hh-danger)' : 'var(--hh-text-light)' }}>
              {cat.error && !cat.count
                ? `⚠️ CISA KEV catalog unavailable — ${cat.error}.`
                : `✔ Checked against CISA KEV — ${cat.count ? Number(cat.count).toLocaleString() : '—'} entries${
                    cat.catalogVersion ? ` · v${cat.catalogVersion}` : ''
                  }${cat.fetchedAt ? ` · loaded ${fmtDateTime(cat.fetchedAt)}` : ''}`}
            </div>
          )}

          {nvd ? (
            <div style={{ marginTop: 10, fontSize: 13 }}>
              {nvd.cvss && (
                <span className="hh-badge hh-badge-neutral">
                  CVSS {nvd.cvss.score ?? '—'} {nvd.cvss.severity || ''}
                </span>
              )}{' '}
              {(nvd.cwes || []).map((w) => (
                <span key={w} className="hh-badge hh-badge-neutral" style={{ fontSize: 10 }}>
                  {w}
                </span>
              ))}
              {nvd.description && (
                <div style={{ marginTop: 6, color: 'var(--hh-text-light)' }}>{nvd.description}</div>
              )}
            </div>
          ) : (
            <div style={{ marginTop: 10, fontSize: 12, color: 'var(--hh-danger)' }}>
              NVD lookup unavailable{d.nvdError ? ' — ' + d.nvdError : ''}.
            </div>
          )}

          {s &&
            (s.text ? (
              <div style={{ marginTop: 12, padding: 10, background: 'var(--surface-3)', borderRadius: 6 }}>
                <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                  🤖 Recommended remediation{' '}
                  <span style={{ fontWeight: 400, color: 'var(--hh-text-light)' }}>({s.model || 'AI'})</span>
                </div>
                <div style={{ whiteSpace: 'pre-wrap', fontSize: 13 }}>{s.text}</div>
                <button className="hh-btn hh-btn-sm" style={{ marginTop: 8 }} onClick={() => void addToNotes()}>
                  ➕ Add to notes
                </button>
              </div>
            ) : s.skipped ? (
              <div style={{ marginTop: 10, fontSize: 12, color: 'var(--hh-text-light)' }}>
                AI summary off — set <code>ANTHROPIC_API_KEY</code> to enable.
              </div>
            ) : (
              <div style={{ marginTop: 10, fontSize: 12, color: 'var(--hh-danger)' }}>
                AI summary failed — {s.error || 'unknown'}.
              </div>
            ))}

          <RefList title="🩹 Patches" arr={d.references?.patch} />
          <RefList title="🏢 Vendor advisories" arr={d.references?.vendor} />
          <RefList title="🛡️ Mitigations" arr={d.references?.mitigation} />
          <RefList title="🔗 Other references" arr={d.references?.other} />
          <RefList title="💥 Exploits" arr={d.references?.exploit} />

          <ScriptBlock state={script} onGen={genScript} cveId={cveId} toast={toast} />
        </>
      )}
    </Modal>
  )
}

/** AI-drafted Tanium remediation script (a reviewable DRAFT — never auto-run). */
function ScriptBlock({
  state,
  onGen,
  cveId,
  toast,
}: {
  state: ScriptState | null
  onGen: () => void | Promise<void>
  cveId: string
  toast: (m: string) => void
}) {
  const hr = <div style={{ height: 1, background: 'var(--hh-border-light)', margin: '14px 0' }} />
  if (!state)
    return (
      <>
        {hr}
        <button className="hh-btn hh-btn-sm hh-btn-primary" onClick={() => void onGen()}>
          🛠️ Generate Tanium remediation script
        </button>
        <div style={{ fontSize: 11, color: 'var(--hh-text-light)', marginTop: 5 }}>
          Drafts a PowerShell fix with the highest Claude model, then runs an independent Tanium + PowerShell expert
          review. Needs <code>ANTHROPIC_API_KEY</code>.
        </div>
      </>
    )
  if (state.phase === 'draft')
    return (
      <>
        {hr}
        <div style={{ fontSize: 13, color: 'var(--hh-text-light)' }}>⏳ Drafting remediation with the highest model…</div>
      </>
    )
  if (state.phase === 'review')
    return (
      <>
        {hr}
        <div style={{ fontSize: 13, color: 'var(--hh-text-light)' }}>🔍 Independent Tanium + PowerShell expert review…</div>
      </>
    )
  if (state.skipped)
    return (
      <>
        {hr}
        <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>
          Script generation off — set <code>ANTHROPIC_API_KEY</code> to enable.
        </div>
      </>
    )
  if (state.error)
    return (
      <>
        {hr}
        <div style={{ fontSize: 12, color: 'var(--hh-danger)' }}>Script generation failed — {state.error}</div>
        <button className="hh-btn hh-btn-sm" onClick={() => void onGen()}>
          Retry
        </button>
      </>
    )

  const copy = async () => {
    if (!state.script) return
    try {
      await navigator.clipboard.writeText(state.script)
      toast('Script copied')
    } catch {
      toast('Copy failed')
    }
  }
  const download = () => {
    if (!state.script) return
    const url = URL.createObjectURL(new Blob([state.script], { type: 'text/plain' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'remediate-' + cveId.replace(/[^A-Za-z0-9-]/g, '') + '.ps1'
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <>
      {hr}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 12, fontWeight: 600 }}>
          🛠️ Tanium remediation script{' '}
          {state.reviewed ? (
            <span className="hh-badge hh-badge-success" style={{ fontSize: 10 }}>
              expert-reviewed
            </span>
          ) : (
            <span className="hh-badge hh-badge-warning" style={{ fontSize: 10 }}>
              unreviewed draft
            </span>
          )}{' '}
          <span style={{ fontWeight: 400, color: 'var(--hh-text-light)' }}>({state.model || 'AI'})</span>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button className="hh-btn hh-btn-sm" onClick={() => void copy()}>
            📋 Copy
          </button>
          <button className="hh-btn hh-btn-sm" onClick={download}>
            ⬇️ .ps1
          </button>
          <button className="hh-btn hh-btn-sm" title="Regenerate" onClick={() => void onGen()}>
            ↻
          </button>
        </div>
      </div>
      {state.review && (
        <div
          style={{
            marginTop: 8,
            padding: '8px 10px',
            background: 'var(--surface-3)',
            border: '1px solid var(--hh-border-light)',
            borderRadius: 6,
            fontSize: 12,
          }}
        >
          <div style={{ fontWeight: 600, marginBottom: 3 }}>
            🔍 Expert review{' '}
            {state.verdict === 'caution' ? (
              <span className="hh-badge hh-badge-warning" style={{ fontSize: 10 }}>
                ⚠ caution
              </span>
            ) : state.verdict === 'ok' ? (
              <span className="hh-badge hh-badge-success" style={{ fontSize: 10 }}>
                ✓ ok
              </span>
            ) : null}
          </div>
          <div style={{ whiteSpace: 'pre-wrap', color: 'var(--hh-text-light)' }}>{state.review}</div>
        </div>
      )}
      <div
        style={{
          marginTop: 8,
          padding: '8px 10px',
          background: 'var(--hh-danger-bg)',
          border: '1px solid var(--hh-danger-bd)',
          borderRadius: 6,
          fontSize: 12,
        }}
      >
        ⚠️ <strong>AI-drafted — review every line and test on a pilot group first.</strong> It runs as SYSTEM on
        endpoints. Treat as a starting point, not a validated fix.
      </div>
      <pre
        style={{
          marginTop: 8,
          maxHeight: 'min(620px,58vh)',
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
        {state.script}
      </pre>
      <div style={{ marginTop: 8, fontSize: 11.5, color: 'var(--hh-text-light)', lineHeight: 1.5 }}>
        <strong>Deploy in Tanium:</strong> download the <code>.ps1</code> → create a Package and{' '}
        <strong>upload the file</strong> → set the package command line to{' '}
        <code>
          powershell.exe -ExecutionPolicy Bypass -NoProfile -File remediate-
          {cveId.replace(/[^A-Za-z0-9-]/g, '')}.ps1
        </code>{' '}
        (also shown at the top of the script) → target a small <strong>pilot group</strong>, verify, then roll out.
        The next Tanium scan clears the CVE and FeatherEdge moves it to <em>Tanium Resolved – Pending</em> → closed.
      </div>
    </>
  )
}
