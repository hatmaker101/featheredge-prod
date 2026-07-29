import { useState } from 'react'
import Modal from '../../../components/ui/Modal'
import { fmtDate, hostSlaBadge } from '../../../lib/vulnerabilities'
import { useVuln } from '../vulnStore'

/** Affected-hosts modal — per-endpoint first-seen + SLA, with a copy-all button. */
export default function HostsModal({ cveId }: { cveId: string }) {
  const { data, close, toast } = useVuln()
  const v = data.vulns.find((x) => x.cveId === cveId)
  const [copied, setCopied] = useState(false)
  if (!v) return null
  // Prefer the per-host detection dates; fall back to the legacy hostname-only
  // list for CVEs stored before per-endpoint tracking.
  const hostDates = Array.isArray(v.hostDates) && v.hostDates.length ? v.hostDates : null
  const hosts = hostDates ? hostDates.map((h) => h.host) : Array.isArray(v.sampleHosts) ? v.sampleHosts : []
  const total = Math.max(v.affectedHostCount || 0, hosts.length)
  const truncated = total > hosts.length

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(hosts.join('\n'))
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      toast('Copy failed')
    }
  }

  return (
    <Modal
      title={
        <span>
          <span
            style={{
              fontFamily: 'var(--hh-font-heading)',
              fontSize: 10,
              fontWeight: 600,
              letterSpacing: 2,
              textTransform: 'uppercase',
              color: 'var(--hh-coral)',
              display: 'block',
              marginBottom: 4,
            }}
          >
            Affected hosts
          </span>
          {v.cveId}
          <span style={{ fontSize: 12, fontWeight: 400, color: 'var(--hh-text-light)', marginLeft: 8 }}>
            {Number(total).toLocaleString()} host{Number(total) === 1 ? '' : 's'} affected
            {truncated ? ` · showing ${hosts.length}` : ''}
          </span>
        </span>
      }
      onClose={close}
      actions={
        <>
          <button className="hh-btn" onClick={close}>
            Close
          </button>
          <button className="hh-btn hh-btn-primary" disabled={!hosts.length} onClick={() => void copy()}>
            {copied ? '✓ Copied!' : 'Copy all'}
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: '48vh', overflowY: 'auto' }}>
        {hostDates ? (
          hostDates.map((h) => {
            const badge = hostSlaBadge(h.firstFound, v, data.config)
            return (
              <div
                key={h.host}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 9,
                  background: 'var(--surface-2)',
                  border: '1px solid var(--hh-border-light)',
                  borderRadius: 8,
                  padding: '8px 11px',
                }}
              >
                <span className="mono" style={{ wordBreak: 'break-all', flex: 1 }}>
                  {h.host}
                </span>
                <span style={{ fontSize: 11, color: 'var(--hh-text-light)', whiteSpace: 'nowrap' }}>
                  First seen {h.firstFound ? fmtDate(h.firstFound) : '—'}
                </span>
                {badge && (
                  <span className={`hh-badge ${badge.cls}`} title={badge.title} style={{ whiteSpace: 'nowrap' }}>
                    {badge.label}
                  </span>
                )}
              </div>
            )
          })
        ) : hosts.length ? (
          hosts.map((h) => (
            <div
              key={h}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 9,
                background: 'var(--surface-2)',
                border: '1px solid var(--hh-border-light)',
                borderRadius: 8,
                padding: '8px 11px',
              }}
            >
              <span className="mono" style={{ wordBreak: 'break-all' }}>
                {h}
              </span>
            </div>
          ))
        ) : (
          <div style={{ color: 'var(--hh-text-light)', fontSize: 13 }}>No host samples available for this CVE.</div>
        )}
        {truncated && (
          <div style={{ fontSize: 11, color: 'var(--hh-mid)', marginTop: 4 }}>
            Host list is capped at {hosts.length} samples per CVE to keep syncs light; {Number(total).toLocaleString()}{' '}
            hosts are affected in total.
          </div>
        )}
      </div>
    </Modal>
  )
}
