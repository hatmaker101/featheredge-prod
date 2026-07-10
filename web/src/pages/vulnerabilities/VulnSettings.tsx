import { useState } from 'react'
import PageHeader from '../../components/PageHeader'
import { useAction } from '../../lib/hooks'
import { callAction } from '../../lib/api'
import { emailEq, fmtDateTime, parseHolidays } from '../../lib/vulnerabilities'
import { useVuln } from './vulnStore'

interface EntraUser {
  displayName: string
  upn: string
  mail?: string
}
interface TestResult {
  ok?: boolean
  error?: string
  distinctCves?: number
  rowCount?: number
  httpStatus?: number
  config?: { hasBaseUrl?: boolean; hasToken?: boolean; usingDefaultQuery?: boolean }
}
interface AlertResult {
  teams?: { configured?: boolean; sent?: boolean; error?: string }
  email?: { configured?: boolean; sent?: boolean; error?: string }
}

export default function VulnSettings() {
  const q = useVuln()
  const entra = useAction<{ users?: EntraUser[] }>('entra-users')
  const [holidays, setHolidays] = useState<string | null>(null)
  const [warnPct, setWarnPct] = useState<string | null>(null)
  const [teamAdd, setTeamAdd] = useState('')
  const [test, setTest] = useState<{ loading?: boolean; result?: TestResult; error?: string } | null>(null)
  const [alert, setAlert] = useState<{ loading?: boolean; result?: AlertResult; error?: string } | null>(null)

  if (q.isError)
    return (
      <div className="hh-state">
        <p>Couldn’t load vulnerability data (temporary). Your data is safe — refresh to retry.</p>
      </div>
    )
  if (q.isPending || !q.data)
    return (
      <div className="hh-state">
        <div className="hh-spinner" />
        <span>Loading vulnerability data…</span>
      </div>
    )

  const { data, save, toast } = q
  const cfg = data.config
  const team = cfg.team || []
  const last = data.syncHistory.length ? data.syncHistory[data.syncHistory.length - 1] : null
  const entraUsers = entra.data?.users ?? null
  const holText = holidays ?? (cfg.holidays || []).join('\n')
  const warnValue = warnPct ?? String(Math.round((cfg.warnThreshold || 0.75) * 100))

  const addMember = async () => {
    const m = teamAdd.match(/([^\s()<>]+@[^\s()<>]+)/)
    const email = m ? m[1].trim() : ''
    if (!email) {
      toast('Pick a directory user from the list')
      return
    }
    if (team.some((t) => emailEq(t.email, email))) {
      toast('Already on the team')
      return
    }
    const cand = (entraUsers || []).find((u) => emailEq(u.upn, email) || emailEq(u.mail, email))
    await save((d) => {
      d.config.team = d.config.team || []
      d.config.team.push({ name: (cand && cand.displayName) || email, email })
    })
    setTeamAdd('')
  }

  const removeMember = async (email: string) => {
    await save((d) => {
      d.config.team = (d.config.team || []).filter((t) => !emailEq(t.email, email))
    })
  }

  const saveSettings = async () => {
    const hol = parseHolidays(holText)
    let warn = parseFloat(warnValue)
    if (isNaN(warn)) warn = 75
    await save((d) => {
      d.config.holidays = hol
      d.config.warnThreshold = Math.min(0.99, Math.max(0.1, warn / 100))
    })
    toast(`Saved · ${hol.length} holiday(s)`)
    setHolidays(null)
    setWarnPct(null)
  }

  const clearData = async () => {
    if (!confirm('Clear ALL vulnerability data (CVEs + sync history)? Team list, holidays, and SLA settings are kept.'))
      return
    await save((d) => {
      d.vulns = []
      d.syncHistory = []
    })
    toast('Vulnerability data cleared')
  }

  const runTest = async () => {
    setTest({ loading: true })
    try {
      const r = await callAction<TestResult>('tanium-test')
      setTest({ result: r })
    } catch (e) {
      setTest({ error: (e as Error).message })
    }
  }

  const runAlert = async () => {
    setAlert({ loading: true })
    try {
      const r = await callAction<AlertResult>('test-alert')
      setAlert({ result: r })
      toast('Test alert attempted — check Teams')
    } catch (e) {
      setAlert({ error: (e as Error).message })
    }
  }

  const flag = (ok: boolean | undefined, label: string) => (
    <span className={`hh-badge ${ok ? 'hh-badge-success' : 'hh-badge-danger'}`} style={{ fontSize: 11 }}>
      {ok ? '✓' : '✗'} {label}
    </span>
  )

  return (
    <>
      <PageHeader
        eyebrow="Exposure management"
        title="Vulnerabilities — Settings"
        sub="Tanium connection, assignee team, SLA calendar, and data management."
      />

      <div className="hh-card" style={{ marginBottom: 12 }}>
        <div className="hh-card-header">
          <span className="hh-card-title">🔌 Tanium connection</span>
        </div>
        <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>
          Connection is configured server-side via Azure SWA application settings (kept out of the browser):
          <ul style={{ margin: '6px 0' }}>
            <li>
              <code>TANIUM_BASE_URL</code> — e.g. <code>https://&lt;org&gt;-api.cloud.tanium.com</code>
            </li>
            <li>
              <code>TANIUM_API_TOKEN</code> — API token, sent in the <code>session</code> header
            </li>
            <li>
              <code>TANIUM_VULN_QUERY</code> — <em>optional</em> GraphQL query override
            </li>
          </ul>
          {last
            ? `Last sync ${fmtDateTime(last.runAt)} — ${last.total ?? 0} fetched, ${last.added || 0} new${
                last.errors ? `, ⚠ ${last.errors} error(s)` : ''
              }.`
            : 'No sync recorded yet.'}
        </div>
        <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
          <button className="hh-btn" onClick={() => void runTest()} title="Run the query without saving">
            🔌 Test connection
          </button>
        </div>
        {test && (
          <div style={{ marginTop: 10 }}>
            {test.loading ? (
              <div style={{ fontSize: 13, color: 'var(--hh-text-light)' }}>⏳ Testing Tanium connection (no data is saved)…</div>
            ) : test.error ? (
              <div className="hh-card" style={{ borderLeft: '4px solid var(--hh-danger)' }}>Test failed — {test.error}</div>
            ) : test.result ? (
              <div className="hh-card" style={{ borderLeft: `4px solid ${test.result.ok ? '#16a34a' : 'var(--hh-danger)'}` }}>
                <div style={{ fontWeight: 600 }}>
                  {test.result.ok
                    ? `✓ Connection OK — ${test.result.distinctCves} distinct CVE(s) from ${test.result.rowCount} row(s).`
                    : `✗ ${test.result.error || 'Connection test failed.'}`}
                </div>
                <div style={{ marginTop: 8, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {flag(test.result.config?.hasBaseUrl, 'Base URL')}
                  {flag(test.result.config?.hasToken, 'API token')}
                  {test.result.httpStatus != null && (
                    <span
                      className={`hh-badge ${test.result.httpStatus === 200 ? 'hh-badge-success' : 'hh-badge-danger'}`}
                      style={{ fontSize: 11 }}
                    >
                      HTTP {test.result.httpStatus}
                    </span>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>

      <div className="hh-card" style={{ marginBottom: 12 }}>
        <div className="hh-card-header">
          <span className="hh-card-title">👥 Security team (assignees)</span>
        </div>
        <div style={{ fontSize: 12, color: 'var(--hh-text-light)', marginBottom: 6 }}>
          Curated from Entra — search the directory and add members. They (plus <strong>(Me)</strong>) populate the
          assignee dropdown on each vulnerability.
          {entraUsers === null ? ' Loading directory…' : ` (${entraUsers.length} directory users available)`}
        </div>
        <div style={{ marginBottom: 8, display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {team.length ? (
            team.map((t) => (
              <span
                key={t.email}
                className="hh-badge hh-badge-info"
                style={{ fontSize: 12, margin: 2, display: 'inline-flex', alignItems: 'center', gap: 4 }}
              >
                {t.name || t.email}
                <button
                  title="Remove"
                  style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'inherit', fontWeight: 700 }}
                  onClick={() => void removeMember(t.email)}
                >
                  ✕
                </button>
              </span>
            ))
          ) : (
            <span style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>
              No team members yet — add from the directory below.
            </span>
          )}
        </div>
        <datalist id="vulnEntraList">
          {(entraUsers || []).map((u) => (
            <option key={u.upn} value={`${u.displayName} (${u.upn})`} />
          ))}
        </datalist>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input
            list="vulnEntraList"
            className="hh-input"
            style={{ width: 340 }}
            placeholder="Search name or email…"
            disabled={entraUsers === null}
            value={teamAdd}
            onChange={(e) => setTeamAdd(e.target.value)}
          />
          <button className="hh-btn" onClick={() => void addMember()}>
            ➕ Add
          </button>
        </div>
      </div>

      <div className="hh-card" style={{ marginBottom: 12 }}>
        <div className="hh-card-header">
          <span className="hh-card-title">🗓️ SLA settings</span>
        </div>
        <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <div style={{ flex: 1, minWidth: 240 }}>
            <div style={{ fontSize: 12, color: 'var(--hh-text-light)', marginBottom: 6 }}>
              Holiday calendar (excluded from Critical/High business-day SLAs). One ISO date (YYYY-MM-DD) per line.
            </div>
            <textarea
              className="hh-textarea"
              style={{ minHeight: 110, fontFamily: 'monospace', fontSize: 12 }}
              placeholder={'2026-07-03\n2026-11-26'}
              value={holText}
              onChange={(e) => setHolidays(e.target.value)}
            />
          </div>
          <div style={{ minWidth: 200 }}>
            <div style={{ fontSize: 12, color: 'var(--hh-text-light)', marginBottom: 6 }}>
              Warning threshold — warn when this % of the SLA window has elapsed.
            </div>
            <input
              type="number"
              className="hh-input"
              style={{ width: 100 }}
              min={10}
              max={99}
              value={warnValue}
              onChange={(e) => setWarnPct(e.target.value)}
            />{' '}
            %
            <div style={{ marginTop: 10, fontSize: 12, color: 'var(--hh-text-light)' }}>
              SLA matrix (fixed):
              <br />
              Critical 7 bd · High 15 bd
              <br />
              Medium 30 d · Low 60 d · Info none
            </div>
          </div>
        </div>
      </div>

      <div className="hh-card" style={{ marginBottom: 12 }}>
        <div className="hh-card-header">
          <span className="hh-card-title">📣 Alert channel test</span>
        </div>
        <div style={{ fontSize: 12, color: 'var(--hh-text-light)', marginBottom: 8 }}>
          Sends a sample alert through the live Teams workflow + email path so you can confirm delivery during testing.
        </div>
        <button className="hh-btn" onClick={() => void runAlert()}>
          📣 Send test Teams/email alert
        </button>
        {alert && (
          <div style={{ marginTop: 8, fontSize: 13 }}>
            {alert.loading ? (
              <span style={{ color: 'var(--hh-text-light)' }}>⏳ Sending…</span>
            ) : alert.error ? (
              <span style={{ color: 'var(--hh-danger)' }}>Failed — {alert.error}</span>
            ) : alert.result ? (
              <div>
                <AlertLine label="Teams" o={alert.result.teams} />
                <br />
                <AlertLine label="Email" o={alert.result.email} />
              </div>
            ) : null}
          </div>
        )}
      </div>

      <div style={{ display: 'flex', gap: 8 }}>
        <button className="hh-btn hh-btn-primary" onClick={() => void saveSettings()}>
          💾 Save settings
        </button>
        <button className="hh-btn hh-btn-danger" onClick={() => void clearData()}>
          🗑️ Clear vulnerability data
        </button>
      </div>
    </>
  )
}

function AlertLine({ label, o }: { label: string; o?: { configured?: boolean; sent?: boolean; error?: string } }) {
  if (!o || !o.configured)
    return (
      <span>
        {label}: <span style={{ color: 'var(--hh-text-light)' }}>not configured</span>
      </span>
    )
  return (
    <span>
      {label}:{' '}
      {o.sent ? (
        <span style={{ color: '#15803d' }}>✓ sent</span>
      ) : (
        <span style={{ color: 'var(--hh-danger)' }}>✗ {o.error || 'failed'}</span>
      )}
    </span>
  )
}
