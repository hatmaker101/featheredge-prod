import { useEffect, useState } from 'react'
import Modal from '../../../components/ui/Modal'
import { callAction } from '../../../lib/api'
import { fmtDate, isExcluded } from '../../../lib/vulnerabilities'
import { useVuln } from '../vulnStore'

interface Assessment {
  riskScore?: string
  rationale?: string
  exemptionText?: string
  references?: Record<string, { url: string }[]>
  error?: string
  skipped?: string
}

function defaultUntil(): string {
  const d = new Date()
  d.setDate(d.getDate() + 90)
  return d.toISOString().slice(0, 10)
}

const riskCls = (r?: string) =>
  r === 'Critical' || r === 'High' ? 'hh-badge-danger' : r === 'Medium' ? 'hh-badge-warning' : 'hh-badge-info'

// The backend does these in sequence; we surface them so the user sees what
// Claude is doing rather than a bare spinner.
const ASSESS_STEPS = [
  '🔎 Fetching CVE details from NVD…',
  '🛡️ Checking the CISA KEV (known-exploited) catalog…',
  '🤖 Claude is weighing your reason against the CVE to score residual risk…',
  '📝 Drafting the paste-ready Tanium exemption text…',
]

export default function ExclusionModal({ cveId }: { cveId: string }) {
  const { data, save, close, toast, userEmail } = useVuln()
  const v = data.vulns.find((x) => x.cveId === cveId)
  const [until, setUntil] = useState(v?.excludedUntil?.slice(0, 10) || defaultUntil())
  const [reason, setReason] = useState(v?.exclusionReason || '')
  const [assessing, setAssessing] = useState(false)
  const [step, setStep] = useState(0)
  const [a, setA] = useState<Assessment | null>(
    v?.exclusionText ? { riskScore: v.exclusionRiskScore, exemptionText: v.exclusionText } : null,
  )

  // Advance the status message while the (single) request runs so the user sees
  // what's happening. The last step holds until the response lands.
  useEffect(() => {
    if (!assessing) return
    setStep(0)
    const iv = window.setInterval(
      () => setStep((s) => Math.min(s + 1, ASSESS_STEPS.length - 1)),
      2600,
    )
    return () => window.clearInterval(iv)
  }, [assessing])

  if (!v) return null
  const active = isExcluded(v)

  const assess = async () => {
    if (!reason.trim()) {
      toast('Add a brief reason first (e.g. “HTTP/2 not used in our environment”)')
      return
    }
    setAssessing(true)
    try {
      const res = await callAction<Assessment>('vuln-exclusion', {
        body: { cve: cveId, reason: reason.trim(), product: (v.products || []).join(', ') },
      })
      setA(res)
      if (res.error) toast('Assessment issue — ' + res.error)
      else if (res.skipped) toast('AI not configured — set ANTHROPIC_API_KEY')
      else toast('Assessment ready — review, then Save exclusion')
    } catch (e) {
      toast('Assessment failed — ' + (e as Error).message)
    } finally {
      setAssessing(false)
    }
  }

  const saveExclusion = async () => {
    if (!reason.trim()) {
      toast('A brief reason is required')
      return
    }
    const now = new Date().toISOString()
    await save((d) => {
      const t = d.vulns.find((x) => x.cveId === cveId)
      if (!t) return
      t.excludedUntil = new Date(until).toISOString()
      t.exclusionReason = reason.trim()
      t.exclusionRiskScore = a?.riskScore || t.exclusionRiskScore
      t.exclusionText = a?.exemptionText || t.exclusionText
      t.excludedAt = now
      t.excludedBy = userEmail
      t.updatedAt = now
      t.updatedBy = userEmail
    })
    toast(`Excluded ${cveId} until ${fmtDate(new Date(until).toISOString())}`)
    close()
  }

  const removeExclusion = async () => {
    await save((d) => {
      const t = d.vulns.find((x) => x.cveId === cveId)
      if (!t) return
      delete t.excludedUntil
      t.updatedAt = new Date().toISOString()
      t.updatedBy = userEmail
    })
    toast('Exclusion removed')
    close()
  }

  const copy = () => {
    if (a?.exemptionText) {
      navigator.clipboard?.writeText(a.exemptionText)
      toast('Exemption text copied — paste into the Tanium exemption')
    }
  }

  return (
    <Modal
      title={`Exclude ${cveId}`}
      onClose={close}
      actions={
        <>
          <button className="hh-btn" onClick={close}>
            Cancel
          </button>
          {active && (
            <button className="hh-btn hh-btn-danger" onClick={removeExclusion}>
              Remove exclusion
            </button>
          )}
          <button className="hh-btn hh-btn-primary" onClick={saveExclusion}>
            Save exclusion
          </button>
        </>
      }
    >
      <p style={{ fontSize: 13, color: 'var(--hh-text-light)', marginTop: 0 }}>
        Time-box this CVE out of the active queue and SLA. Give a brief reason; Claude checks the CVE against
        NVD/CISA-KEV and vendor references, returns a residual-risk score, and drafts a paste-ready justification for
        the Tanium exemption.
      </p>
      <div className="grid-form">
        <div className="hh-field">
          <label className="hh-label">Exclude until *</label>
          <input className="hh-input" type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
        </div>
        <div className="hh-field">
          <label className="hh-label">Current severity</label>
          <div style={{ padding: '8px 0' }}>{v.severity}{v.kev ? ' · 🚨 KEV' : ''}</div>
        </div>
      </div>
      <div className="hh-field">
        <label className="hh-label">Reason for exclusion *</label>
        <textarea
          className="hh-textarea"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. HTTP/2 is not enabled in our environment; affected feature not installed; compensating control X in place"
        />
        <div style={{ marginTop: 6 }}>
          <button className="hh-btn hh-btn-sm" onClick={assess} disabled={assessing}>
            {assessing ? '🤖 Working…' : a ? '🤖 Re-assess' : '🤖 Assess risk & draft exemption'}
          </button>
        </div>
        {assessing && (
          <div
            style={{
              marginTop: 10,
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '10px 12px',
              background: 'var(--hh-frost-50)',
              border: '1px solid var(--hh-border-blue)',
              borderRadius: 8,
              fontSize: 13,
            }}
          >
            <div className="hh-spinner" style={{ width: 18, height: 18, marginBottom: 0, borderWidth: 2 }} />
            <div style={{ minWidth: 0 }}>
              <div style={{ color: 'var(--hh-text)' }}>{ASSESS_STEPS[step]}</div>
              <div style={{ fontSize: 11, color: 'var(--hh-text-light)', marginTop: 2 }}>
                Step {step + 1} of {ASSESS_STEPS.length} · this usually takes ~10–20s
              </div>
            </div>
          </div>
        )}
      </div>

      {a && !a.error && !a.skipped && (
        <div
          style={{
            marginTop: 4,
            padding: 12,
            background: 'var(--surface-3)',
            border: '1px solid var(--hh-border)',
            borderRadius: 8,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
            <strong style={{ fontSize: 13 }}>Residual risk</strong>
            {a.riskScore && <span className={`hh-badge ${riskCls(a.riskScore)}`}>{a.riskScore}</span>}
          </div>
          {a.rationale && (
            <div style={{ fontSize: 12, color: 'var(--hh-text-light)', marginBottom: 8 }}>{a.rationale}</div>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong style={{ fontSize: 13 }}>Tanium exemption text</strong>
            <button className="hh-btn hh-btn-sm" onClick={copy}>
              📋 Copy
            </button>
          </div>
          <pre
            style={{
              whiteSpace: 'pre-wrap',
              fontSize: 12,
              marginTop: 6,
              marginBottom: 0,
              color: 'var(--hh-text)',
              fontFamily: 'inherit',
            }}
          >
            {a.exemptionText}
          </pre>
        </div>
      )}
      {a?.error && <div style={{ fontSize: 12, color: 'var(--hh-danger-ink)' }}>Assessment: {a.error}</div>}
    </Modal>
  )
}
