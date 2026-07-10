import { Link } from 'react-router-dom'
import PageHeader from '../../components/PageHeader'
import Kpi from '../../components/Kpi'
import { useDlp } from './dlpStore'
import {
  dlpComplianceBadge,
  recApp,
  recAppStatus,
  recClass,
  type GenAiRecord,
} from '../../lib/dlp'

const BoardHead = ({ label, btn, to }: { label: string; btn: string; to: string }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '2px 0 10px' }}>
    <span style={{ fontFamily: 'var(--hh-font-accent)', fontSize: 16, fontWeight: 700, color: 'var(--hh-dark)' }}>
      {label}
    </span>
    <Link className="hh-btn hh-btn-sm" to={to}>
      {btn}
    </Link>
  </div>
)

export default function DlpDashboard() {
  const q = useDlp()

  if (q.dlpState.isError)
    return (
      <div className="hh-state">
        <p>Couldn’t load DLP data (temporary). Your data is safe — refresh to retry.</p>
      </div>
    )
  if (q.dlpState.isPending)
    return (
      <div className="hh-state">
        <div className="hh-spinner" />
        <span>Loading DLP data…</span>
      </div>
    )

  const { policies, findings, reviews } = q.dlp
  const total = policies.length
  const needsReview = policies.filter((p) => p.compliance === 'Needs Review').length
  const blocking = policies.filter((p) => p.action === 'Block' || p.action === 'Quarantine').length
  const aiCoverage = policies.filter((p) => p.cloudApps && p.cloudApps.trim()).length
  const openFindings = findings.filter((f) => f.status === 'Open' || f.status === 'In Progress').length
  const stale = policies.filter((p) => p.compliance === 'Stale').length
  const recentReviews = [...reviews]
    .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
    .slice(0, 5)

  // GenAI prompt-audit band — metadata only (queue + manual import).
  const grecs: GenAiRecord[] = [...q.gq.records, ...q.pa.records]
  const gg = grecs.map((r) => ({
    app: recApp(r),
    cls: recClass(r).toLowerCase(),
    disp: r.disposition?.status || '',
    appStatus: recAppStatus(r).toLowerCase(),
    pri: Number(r.priority_score || 0),
  }))
  const gAudited = gg.length
  const gFlagged = gg.filter((x) => x.disp === 'flagged' || x.disp === 'escalated').length
  const gHigh = gg.filter((x) => x.pri >= 70 || /phi|pii/.test(x.cls)).length
  const gUnsanct = new Set(gg.filter((x) => x.appStatus.includes('unsanctioned')).map((x) => x.app).filter(Boolean))
    .size

  return (
    <>
      <PageHeader
        eyebrow="DLP audit"
        title="Dashboard"
        sub="Zscaler AI/DLP prompt-audit queue and Web DLP policy governance."
      />

      <BoardHead label="🤖 GenAI prompt audit" btn="View queue →" to="/dlp/dlp-genai-queue" />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 14, marginBottom: 20 }}>
        <Kpi
          label="Prompts audited"
          value={gAudited.toLocaleString()}
          accent="var(--hh-frost)"
          sub="Queue + manual import (metadata only)"
        />
        <Kpi
          label="Flagged / escalated"
          value={gFlagged.toLocaleString()}
          accent="var(--hh-danger-strong)"
          numColor="var(--hh-danger-ink)"
          sub="Need follow-up"
        />
        <Kpi
          label="High priority"
          value={gHigh.toLocaleString()}
          accent="var(--hh-coral)"
          numColor="var(--hh-coral-ink)"
          sub="PHI/PII or high score"
        />
        <Kpi
          label="Unsanctioned apps"
          value={gUnsanct.toLocaleString()}
          accent="var(--hh-violet)"
          numColor="var(--hh-violet-ink)"
          sub="Distinct AI services"
        />
      </div>

      <BoardHead label="🛡️ Web DLP policies" btn="View policies →" to="/dlp/dlp-policies" />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 14, marginBottom: 20 }}>
        <Kpi label="Total policies" value={total} accent="var(--hh-frost)" sub={`${aiCoverage} AI/GenAI app rules`} />
        <Kpi
          label="Needs review"
          value={needsReview}
          accent="var(--hh-amber)"
          numColor="var(--hh-amber)"
          sub={`${total ? Math.round((needsReview / total) * 100) : 0}% of policies`}
        />
        <Kpi
          label="Block / Quarantine"
          value={blocking}
          accent="var(--hh-coral)"
          numColor="var(--hh-coral-ink)"
          sub="Enforcing rules"
        />
        <Kpi
          label="Open findings"
          value={openFindings}
          accent="var(--hh-danger-strong)"
          numColor="var(--hh-danger-ink)"
          sub={`${stale} stale policies`}
        />
      </div>

      <div className="hh-grid hh-grid-2" style={{ marginBottom: 20 }}>
        <div className="hh-card">
          <div className="hh-card-header">
            <span className="hh-card-title">Coverage</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>AI / GenAI Cloud App Rules</span>
              <strong>
                {aiCoverage} / {total}
              </strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>Block / Quarantine Rules</span>
              <strong>{blocking}</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>Stale (removed from ZIA)</span>
              <strong>{stale}</strong>
            </div>
          </div>
        </div>
        <div className="hh-card">
          <div className="hh-card-header">
            <span className="hh-card-title">Recent Reviews</span>
            <Link className="hh-btn hh-btn-sm" to="/dlp/dlp-reviews">
              View all →
            </Link>
          </div>
          {recentReviews.length === 0 ? (
            <div style={{ fontSize: 13, color: 'var(--hh-text-light)' }}>No reviews yet.</div>
          ) : (
            recentReviews.map((r) => {
              const badge = dlpComplianceBadge(r.outcome)
              return (
                <div
                  key={r.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '6px 0',
                    borderBottom: '1px solid var(--hh-border-light)',
                    fontSize: 13,
                  }}
                >
                  <span>{r.policyName || '—'}</span>
                  <span className={`hh-badge ${badge.cls}`}>{badge.label}</span>
                </div>
              )
            })
          )}
        </div>
      </div>

      {total === 0 && (
        <div className="hh-card" style={{ textAlign: 'center', padding: 32 }}>
          <p style={{ fontSize: 14, color: 'var(--hh-text-light)' }}>
            No DLP policies yet. Go to <Link to="/dlp/dlp-sync">Imports &amp; Sync</Link> to pull policies from Zscaler
            ZIA.
          </p>
        </div>
      )}
    </>
  )
}
