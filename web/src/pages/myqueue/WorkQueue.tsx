import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import TeamWorklist from './TeamWorklist'
import Delegations from './Delegations'
import BragFile from '../bragfile/BragFile'
import { useQueryClient } from '@tanstack/react-query'
import { recordsKey, useSaveBlob } from '../../lib/hooks'
import { upsertRecord } from '../../lib/api'
import { useCurrentUser } from '../../lib/auth'
import { useToast } from '../../components/ToastProvider'
import {
  buildMyQueue,
  mqKey,
  mqWhy,
  fmtDate,
  vulnSevMeta,
  MQ_PRODUCT_TINT,
  useWorld,
  type QueueItem,
  type World,
} from '../../lib/crossproduct'

type Scope = 'smart' | 'mine' | 'all'

const tint = (s: string): React.CSSProperties => {
  const out: Record<string, string> = {}
  s.split(';').forEach((d) => {
    const [k, v] = d.split(':')
    if (k && v) out[k.trim() === 'background' ? 'background' : 'color'] = v.trim()
  })
  return out
}
const ProductChip = ({ p }: { p: string }) => (
  <span
    style={{
      ...tint(MQ_PRODUCT_TINT[p] || 'background:var(--surface-3);color:var(--hh-text-light);'),
      fontFamily: 'var(--hh-font-heading)',
      fontSize: 10,
      fontWeight: 600,
      padding: '3px 9px',
      borderRadius: 6,
      whiteSpace: 'nowrap',
    }}
  >
    {p}
  </span>
)
const SevBadge = ({ sev }: { sev: string }) => {
  const cls = sev === 'Critical' || sev === 'High' ? 'hh-badge-danger' : sev === 'Medium' ? 'hh-badge-warning' : sev === 'Low' ? 'hh-badge-info' : 'hh-badge-neutral'
  return <span className={`hh-badge ${cls}`}>{sev || '—'}</span>
}
const SlaBadge = ({ it }: { it: QueueItem }) => {
  const s = it.slaState
  if (s === 'breach' || s === 'overdue')
    return <span className="hh-badge hh-badge-danger">{it.slaDays != null ? 'SLA ' + it.slaDays + 'd over' : 'Breach'}</span>
  if (s === 'warning' || s === 'due-soon')
    return <span className="hh-badge hh-badge-warning">{it.slaDays != null ? 'Due in ' + it.slaDays + 'd' : 'Due soon'}</span>
  if (s === 'ok') return <span className="hh-badge hh-badge-success">{it.slaDays != null ? it.slaDays + 'd left' : 'OK'}</span>
  return <span className="hh-badge hh-badge-neutral">—</span>
}
const StatusChip = ({ s }: { s?: string }) => (
  <span
    style={{
      ...(s === 'In Progress'
        ? { background: 'var(--hh-warning-bg)', color: 'var(--hh-coral-ink)' }
        : { background: 'var(--hh-frost-100)', color: 'var(--hh-frost-ink)' }),
      fontFamily: 'var(--hh-font-heading)',
      fontSize: 10,
      fontWeight: 600,
      padding: '3px 9px',
      borderRadius: 6,
      whiteSpace: 'nowrap',
    }}
  >
    {s || '—'}
  </span>
)

const BLOB_BY_PRODUCT: Record<string, string> = {
  Firewall: 'firewall-data.json',
  Identity: 'identity-data.json',
  DLP: 'dlp-data.json',
  Vulnerabilities: 'vulnerability-data.json',
}

export default function WorkQueue() {
  const { world, loading, anyError } = useWorld()
  const { data: user } = useCurrentUser()
  const toast = useToast()
  const navigate = useNavigate()
  const [tab, setTab] = useState<'queue' | 'worklist' | 'delegations' | 'brag'>('queue')
  const [scope, setScope] = useState<Scope>('smart')
  const [productFilter, setProductFilter] = useState('')
  const [slaFilter, setSlaFilter] = useState('')
  const [sel, setSel] = useState<string | null>(null)

  const qc = useQueryClient()
  const saveFirewall = useSaveBlob<World['firewall']>('firewall-data.json')
  const saveIdentity = useSaveBlob<World['identity']>('identity-data.json')
  const saveDlp = useSaveBlob<World['dlp']>('dlp-data.json')
  // Vulnerabilities are NOT a blob — they persist as per-CVE records (see below).
  const saverFor = (product: string) =>
    product === 'Firewall' ? saveFirewall : product === 'Identity' ? saveIdentity : saveDlp

  // TODO(parity): "Sync ticket statuses" — the bi-directional Freshservice sweep
  // (fs-ticket-status per ticket, auto-resolving closed tickets across all four
  // product blobs) is not ported here. Assign-to-me and mark-resolved are live.
  const me = (user?.email || '').toLowerCase()
  const items = useMemo(() => buildMyQueue(world), [world])

  const inScope = (i: QueueItem) => {
    const mine = (i.assigned || '').toLowerCase() === me
    if (scope === 'mine') return mine
    if (scope === 'all') return true
    return mine || (!i.assigned && (i.slaState === 'breach' || i.slaState === 'overdue'))
  }
  const shown = items.filter((i) => {
    if (!inScope(i)) return false
    if (productFilter && i.product !== productFilter) return false
    if (slaFilter === 'breach' && !(i.slaState === 'breach' || i.slaState === 'overdue')) return false
    if (slaFilter === 'due' && !(i.slaState === 'warning' || i.slaState === 'due-soon')) return false
    if (slaFilter === 'ok' && i.slaState !== 'ok') return false
    return true
  })

  const tabBar = (
    <div style={{ display: 'inline-flex', gap: 3, padding: 3, background: 'var(--surface-3)', borderRadius: 8, marginBottom: 16 }}>
      <button className={`hh-btn hh-btn-sm ${tab === 'queue' ? 'hh-btn-primary' : ''}`} onClick={() => setTab('queue')}>
        🗂️ Triage
      </button>
      <button className={`hh-btn hh-btn-sm ${tab === 'worklist' ? 'hh-btn-primary' : ''}`} onClick={() => setTab('worklist')}>
        🧰 Tech Debt
      </button>
      <button className={`hh-btn hh-btn-sm ${tab === 'delegations' ? 'hh-btn-primary' : ''}`} onClick={() => setTab('delegations')}>
        📋 Delegations
      </button>
      <button className={`hh-btn hh-btn-sm ${tab === 'brag' ? 'hh-btn-primary' : ''}`} onClick={() => setTab('brag')}>
        🏆 Brag
      </button>
    </div>
  )
  const titleBlock = (
    <div style={{ marginBottom: 4 }}>
      <div style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 10, fontWeight: 600, letterSpacing: 2, textTransform: 'uppercase', color: 'var(--hh-coral)', marginBottom: 5 }}>
        Cross-product triage
      </div>
      <h1 style={{ margin: 0, fontFamily: 'var(--hh-font-accent)', fontSize: 28, fontWeight: 700, color: 'var(--hh-dark)', lineHeight: 1.1 }}>
        Work Queue
      </h1>
    </div>
  )

  // Team worklist + Delegations + Brag tabs render regardless of the cross-product blobs' load state.
  if (tab === 'worklist')
    return (
      <>
        {titleBlock}
        {tabBar}
        <TeamWorklist />
      </>
    )
  if (tab === 'delegations')
    return (
      <>
        {titleBlock}
        {tabBar}
        <Delegations />
      </>
    )
  if (tab === 'brag')
    return (
      <>
        {titleBlock}
        {tabBar}
        <BragFile embedded />
      </>
    )

  if (loading)
    return (
      <>
        {titleBlock}
        {tabBar}
        <div className="hh-state">
          <div className="hh-spinner" />
          <span>Loading work queue…</span>
        </div>
      </>
    )

  const breaching = shown.filter((i) => i.slaState === 'breach' || i.slaState === 'overdue').length
  const mineCount = shown.filter((i) => (i.assigned || '').toLowerCase() === me).length
  const selected = shown.find((i) => mqKey(i) === sel) || shown[0] || null
  const selKey = selected ? mqKey(selected) : null

  // Locate + mutate a queue item's underlying record inside its blob, then save.
  const mutateSelected = async (mutate: (rec: Record<string, unknown>) => void, okMsg: string) => {
    if (!selected) return
    const blob = BLOB_BY_PRODUCT[selected.product]
    const src =
      selected.product === 'Firewall'
        ? world.firewall
        : selected.product === 'Identity'
          ? world.identity
          : selected.product === 'DLP'
            ? world.dlp
            : world.vuln
    if (!src || !blob) {
      toast('Data not loaded — try again')
      return
    }
    const draft = structuredClone(src) as Record<string, Array<Record<string, unknown>>>
    let rec: Record<string, unknown> | undefined
    if (selected.kind === 'Vulnerability') rec = (draft.vulns || []).find((v) => v.cveId === selected.id)
    else rec = (draft.findings || []).find((f) => (f.findingId || f.id) === selected.id)
    if (!rec) {
      toast('Item not found — refresh')
      return
    }
    mutate(rec)
    try {
      if (selected.kind === 'Vulnerability') {
        // Authoritative store is per-CVE records, NOT the legacy blob — upsert
        // the single doc and refresh so the Vuln product sees the change.
        await upsertRecord({ id: `vuln:${rec.cveId as string}`, type: 'vuln', v: rec })
        await qc.invalidateQueries({ queryKey: recordsKey('vuln') })
      } else {
        await saverFor(selected.product).mutateAsync(draft as never)
      }
      toast(okMsg)
    } catch {
      toast('Save failed (temporary) — try again')
    }
  }

  const assignToMe = () => {
    if (!me) {
      toast('No signed-in user')
      return
    }
    void mutateSelected((rec) => {
      rec.assigned = me
      rec.updatedAt = new Date().toISOString()
      if (selected?.kind === 'Vulnerability') rec.assignedName = user?.name || me
    }, 'Assigned to you')
  }
  const markResolved = () => {
    const now = new Date().toISOString()
    void mutateSelected((rec) => {
      if (selected?.kind === 'Vulnerability') {
        rec.status = 'Remediated'
        rec.manualStatus = true
        rec.remediatedAt = now
      } else {
        rec.status = 'Resolved'
        rec.resolvedAt = now
      }
      rec.updatedAt = now
    }, 'Marked resolved')
    setSel(null)
  }

  const seg = (val: Scope, label: string) => {
    const on = scope === val
    return (
      <button
        onClick={() => setScope(val)}
        style={{
          border: 'none',
          cursor: 'pointer',
          fontFamily: 'var(--hh-font-heading)',
          fontSize: 12,
          fontWeight: 600,
          padding: '5px 12px',
          borderRadius: 6,
          transition: '.15s ease',
          background: on ? 'var(--surface)' : 'transparent',
          color: on ? 'var(--hh-frost-ink)' : 'var(--hh-text-light)',
          boxShadow: on ? 'var(--hh-shadow-sm)' : 'none',
        }}
      >
        {label}
      </button>
    )
  }

  const fact = (label: string, val: React.ReactNode) => (
    <div style={{ background: 'var(--surface-2)', border: '1px solid var(--hh-border-light)', borderRadius: 10, padding: '11px 13px' }}>
      <div style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 10, fontWeight: 600, letterSpacing: 1, textTransform: 'uppercase', color: 'var(--hh-mid)' }}>
        {label}
      </div>
      <div style={{ fontFamily: 'var(--hh-font-body)', fontSize: 13, color: 'var(--hh-text)', marginTop: 4, wordBreak: 'break-word' }}>
        {val}
      </div>
    </div>
  )

  return (
    <>
      {tabBar}
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', marginBottom: 16 }}>
        <div>
          <div style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 10, fontWeight: 600, letterSpacing: 2, textTransform: 'uppercase', color: 'var(--hh-coral)', marginBottom: 5 }}>
            Cross-product triage
          </div>
          <h1 style={{ margin: 0, fontFamily: 'var(--hh-font-accent)', fontSize: 28, fontWeight: 700, color: 'var(--hh-dark)', lineHeight: 1.1 }}>
            Work Queue
          </h1>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ display: 'inline-flex', gap: 3, padding: 3, background: 'var(--surface-3)', borderRadius: 8 }}>
            {seg('smart', 'Smart')}
            {seg('mine', 'Mine')}
            {seg('all', 'All')}
          </div>
          <select className="hh-select" style={{ width: 'auto' }} value={productFilter} onChange={(e) => setProductFilter(e.target.value)}>
            <option value="">All products</option>
            {['Firewall', 'Identity', 'DLP', 'Vulnerabilities'].map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <select className="hh-select" style={{ width: 'auto' }} value={slaFilter} onChange={(e) => setSlaFilter(e.target.value)}>
            <option value="">Any SLA</option>
            <option value="breach">Breaching</option>
            <option value="due">Due soon</option>
            <option value="ok">On track</option>
          </select>
        </div>
      </div>

      {anyError && (
        <div className="hh-state" style={{ marginBottom: 16 }}>
          <p>Some data failed to load (temporary) — showing what’s available.</p>
        </div>
      )}

      {shown.length === 0 ? (
        <div className="hh-card">Nothing matches — {items.length ? 'adjust the filters' : 'the queue is clear 🎉'}.</div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: '440px 1fr', gap: 18, alignItems: 'start' }}>
          <div style={{ background: 'var(--surface)', border: '1px solid var(--hh-border)', borderRadius: 16, boxShadow: 'var(--hh-panel)', maxHeight: 'calc(100vh - 210px)', overflowY: 'auto' }}>
            <div style={{ position: 'sticky', top: 0, zIndex: 1, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '14px 16px', background: 'var(--surface)', borderBottom: '1px solid var(--hh-border)' }}>
              <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 12, fontWeight: 600, color: 'var(--hh-dark)' }}>
                {shown.length} open item{shown.length === 1 ? '' : 's'}
              </span>
              <span className={`hh-badge ${breaching ? 'hh-badge-danger' : 'hh-badge-neutral'}`}>{breaching} breaching</span>
              <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 11, fontWeight: 600, padding: '2px 9px', borderRadius: 999, background: 'var(--hh-violet-100)', color: 'var(--hh-violet-ink)' }}>
                {mineCount} mine
              </span>
            </div>
            {shown.map((it) => {
              const key = mqKey(it)
              const isSel = key === selKey
              const spine = vulnSevMeta(it.sev).fill
              return (
                <div
                  key={key}
                  onClick={() => setSel(key)}
                  style={{
                    position: 'relative',
                    padding: '12px 14px 12px 17px',
                    borderBottom: '1px solid var(--hh-border-light)',
                    cursor: 'pointer',
                    background: isSel ? 'var(--hh-frost-50)' : 'transparent',
                    boxShadow: isSel ? 'inset 3px 0 0 var(--hh-frost)' : undefined,
                  }}
                >
                  <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 3, background: spine }} />
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap', marginBottom: 5 }}>
                    <ProductChip p={it.product} />
                    <SlaBadge it={it} />
                    {(it.assigned || '').toLowerCase() === me && (
                      <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 10, fontWeight: 600, color: 'var(--hh-violet-ink)' }}>● mine</span>
                    )}
                  </div>
                  <div style={{ fontFamily: 'var(--hh-font-body)', fontSize: 13, color: 'var(--hh-text)', lineHeight: 1.4, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                    {it.label}
                  </div>
                </div>
              )
            })}
          </div>

          {selected && (
            <div style={{ background: 'var(--surface)', border: '1px solid var(--hh-border)', borderRadius: 16, boxShadow: 'var(--hh-panel)', padding: '26px 28px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                <ProductChip p={selected.product} />
                <SevBadge sev={selected.sev} />
                <SlaBadge it={selected} />
                <StatusChip s={selected.status} />
              </div>
              <h2 style={{ margin: '0 0 4px', fontFamily: 'var(--hh-font-accent)', fontSize: 21, fontWeight: 700, color: 'var(--hh-dark)', lineHeight: 1.25, overflowWrap: 'anywhere' }}>
                {selected.label}
              </h2>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, margin: '16px 0' }}>
                {fact('Assignee', selected.assigned || <span style={{ color: 'var(--hh-mid)', fontStyle: 'italic' }}>— Unassigned —</span>)}
                {fact('SLA due', selected.due ? fmtDate(selected.due) : <span style={{ color: 'var(--hh-mid)' }}>—</span>)}
                {fact(
                  'Ticket',
                  selected.ticketId ? (
                    <a href={selected.ticketUrl || '#'} target="_blank" rel="noreferrer" style={{ color: 'var(--hh-frost-ink)' }}>
                      🎫 #{String(selected.ticketId)}
                      {selected.ticketStatus ? ' · ' + selected.ticketStatus : ''}
                    </a>
                  ) : (
                    <span style={{ color: 'var(--hh-mid)' }}>—</span>
                  ),
                )}
                {fact('Type', selected.kind)}
              </div>
              <div style={{ background: 'var(--hh-frost-50)', border: '1px solid var(--hh-border-blue)', borderRadius: 10, padding: '11px 13px', fontFamily: 'var(--hh-font-body)', fontSize: 13, color: 'var(--hh-frost-ink)', marginBottom: 18 }}>
                {mqWhy(selected, me)}
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button className="hh-btn hh-btn-primary" onClick={() => navigate('/' + selected.route)}>
                  Open in {selected.product} →
                </button>
                {(selected.assigned || '').toLowerCase() !== me && (
                  <button className="hh-btn" onClick={assignToMe}>
                    Assign to me
                  </button>
                )}
                <button className="hh-btn" style={{ color: 'var(--hh-mint-ink)' }} onClick={markResolved}>
                  Mark resolved
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  )
}
