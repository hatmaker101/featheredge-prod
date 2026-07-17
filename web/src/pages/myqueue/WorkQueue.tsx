import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Inbox, Wrench, Feather, Trophy, AlertTriangle, X } from 'lucide-react'
import TeamWorklist from './TeamWorklist'
import Delegations from './Delegations'
import BragFile from '../bragfile/BragFile'
import Avatar from '../../components/ui/Avatar'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { recordsKey, useSaveBlob } from '../../lib/hooks'
import { upsertRecord } from '../../lib/api'
import { useCurrentUser } from '../../lib/auth'
import { useToast } from '../../components/ToastProvider'
import { useTechDebt } from '../../lib/techdebt'
import { useDelegations, delegationOverdue } from '../../lib/delegations'
import { getBrag, periodOf } from '../../lib/bragfile'
import {
  buildMyQueue,
  mqKey,
  mqWhy,
  fmtDate,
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

// Triage lanes — urgency first, each item in exactly one lane.
const LANES = [
  { key: 'Breaching', color: 'var(--hh-danger)', ink: 'var(--hh-danger-ink)' },
  { key: 'Due soon', color: 'var(--hh-coral)', ink: 'var(--hh-coral-ink)' },
  { key: 'On track', color: 'var(--hh-mint)', ink: 'var(--hh-mint-ink)' },
  { key: 'Unassigned', color: 'var(--hh-mid)', ink: 'var(--hh-mid)' },
] as const
const laneOf = (it: QueueItem): string => {
  if (it.slaState === 'breach' || it.slaState === 'overdue') return 'Breaching'
  if (it.slaState === 'warning' || it.slaState === 'due-soon') return 'Due soon'
  if (!it.assigned) return 'Unassigned'
  return 'On track'
}
const slaDelta = (it: QueueItem): string => {
  const d = it.slaDays
  if (it.slaState === 'breach' || it.slaState === 'overdue') return d != null ? `${d}d over` : 'Breach'
  if (it.slaState === 'warning' || it.slaState === 'due-soon') return d != null ? `Due ${d}d` : 'Due soon'
  if (it.slaState === 'ok') return d != null ? `${d}d left` : 'OK'
  return ''
}

export default function WorkQueue() {
  const { world, loading, anyError } = useWorld()
  const { data: user } = useCurrentUser()
  const toast = useToast()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [tab, setTab] = useState<'queue' | 'worklist' | 'delegations' | 'brag'>(() => (searchParams.get('open') ? 'delegations' : 'queue'))
  // Bell deep-link (?open=<delegationId>) lands on the Magpie tab; Delegations
  // reads the same param to open the card.
  useEffect(() => { if (searchParams.get('open')) setTab('delegations') }, [searchParams])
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

  // Tab-bar count pills (cached hooks; shared with the tab views).
  const { items: tdItems } = useTechDebt()
  const { items: delItems } = useDelegations()
  const bragQ = useQuery({ queryKey: ['brag', me], queryFn: () => getBrag(), enabled: !!user })
  const tabBreaching = useMemo(() => items.filter((i) => i.slaState === 'breach' || i.slaState === 'overdue').length, [items])
  const tdOpen = tdItems.filter((i) => i.status !== 'Done').length
  const delOverdue = delItems.filter(delegationOverdue).length
  const delOpen = delItems.filter((d) => d.status !== 'done').length
  const curPeriod = periodOf(new Date().toISOString())
  const bragNew = (bragQ.data?.doc?.accomplishments ?? []).filter((a) => a.period === curPeriod).length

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

  const tabPill = (n: number, label: string, bg: string, fg: string) => (
    <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: bg, color: fg }}>{n} {label}</span>
  )
  const wqTab = (id: typeof tab, icon: React.ReactNode, label: string, pill: React.ReactNode) => {
    const on = tab === id
    return (
      <button
        onClick={() => setTab(id)}
        style={{
          display: 'flex', alignItems: 'center', gap: 9, padding: '9px 15px', borderRadius: 9, border: 'none', cursor: 'pointer',
          fontFamily: 'var(--hh-font-heading)', fontSize: 14, fontWeight: 600, transition: 'var(--hh-transition)',
          background: on ? 'var(--hh-frost-50)' : 'transparent',
          color: on ? 'var(--hh-frost-ink)' : 'var(--hh-text-light)',
          boxShadow: on ? 'inset 0 -2px 0 var(--hh-frost)' : 'none',
        }}
      >
        {icon} {label} {pill}
      </button>
    )
  }
  const tabBar = (
    <div style={{ display: 'inline-flex', gap: 6, padding: 6, background: 'var(--surface)', border: '1px solid var(--hh-border)', borderRadius: 14, boxShadow: 'var(--hh-shadow-sm)', marginBottom: 16, flexWrap: 'wrap' }}>
      {wqTab('queue', <Inbox size={16} strokeWidth={1.5} />, 'Triage', tabBreaching > 0 ? tabPill(tabBreaching, 'breaching', 'var(--hh-danger-bg)', 'var(--hh-danger-ink)') : items.length > 0 ? tabPill(items.length, 'open', 'var(--surface-3)', 'var(--hh-mid)') : null)}
      {wqTab('worklist', <Wrench size={16} strokeWidth={1.5} />, 'Tech Debt', tdOpen > 0 ? tabPill(tdOpen, 'open', 'var(--surface-3)', 'var(--hh-mid)') : null)}
      {wqTab('delegations', <Feather size={16} strokeWidth={1.5} />, 'Magpie', delOverdue > 0 ? tabPill(delOverdue, 'overdue', 'var(--hh-coral-100)', 'var(--hh-coral-ink)') : delOpen > 0 ? tabPill(delOpen, 'open', 'var(--surface-3)', 'var(--hh-mid)') : null)}
      {wqTab('brag', <Trophy size={16} strokeWidth={1.5} />, 'Brag File', bragNew > 0 ? tabPill(bragNew, 'new', 'var(--hh-mint-100)', 'var(--hh-mint-ink)') : null)}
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

  const selected = sel ? shown.find((i) => mqKey(i) === sel) ?? null : null
  // Plain computation (NOT a hook) — this runs after conditional early returns.
  const laneItems: Record<string, QueueItem[]> = { Breaching: [], 'Due soon': [], 'On track': [], Unassigned: [] }
  for (const it of shown) laneItems[laneOf(it)].push(it)

  // Locate + mutate ONE queue item's underlying record inside its blob, then save.
  const mutateItem = async (it: QueueItem, mutate: (rec: Record<string, unknown>) => void, okMsg: string) => {
    const blob = BLOB_BY_PRODUCT[it.product]
    const src = it.product === 'Firewall' ? world.firewall : it.product === 'Identity' ? world.identity : it.product === 'DLP' ? world.dlp : world.vuln
    if (!src || !blob) { toast('Data not loaded — try again'); return }
    const draft = structuredClone(src) as Record<string, Array<Record<string, unknown>>>
    let rec: Record<string, unknown> | undefined
    if (it.kind === 'Vulnerability') rec = (draft.vulns || []).find((v) => v.cveId === it.id)
    else rec = (draft.findings || []).find((f) => (f.findingId || f.id) === it.id)
    if (!rec) { toast('Item not found — refresh'); return }
    mutate(rec)
    try {
      if (it.kind === 'Vulnerability') {
        await upsertRecord({ id: `vuln:${rec.cveId as string}`, type: 'vuln', v: rec })
        await qc.invalidateQueries({ queryKey: recordsKey('vuln') })
      } else {
        await saverFor(it.product).mutateAsync(draft as never)
      }
      toast(okMsg)
    } catch {
      toast('Save failed (temporary) — try again')
    }
  }

  const assignItem = (it: QueueItem) => {
    if (!me) { toast('No signed-in user'); return }
    void mutateItem(it, (rec) => { rec.assigned = me; rec.updatedAt = new Date().toISOString(); if (it.kind === 'Vulnerability') rec.assignedName = user?.name || me }, 'Assigned to you')
  }
  const resolveItem = (it: QueueItem) => {
    const now = new Date().toISOString()
    void mutateItem(it, (rec) => {
      if (it.kind === 'Vulnerability') { rec.status = 'Remediated'; rec.manualStatus = true; rec.remediatedAt = now }
      else { rec.status = 'Resolved'; rec.resolvedAt = now }
      rec.updatedAt = now
    }, 'Marked resolved')
    setSel(null)
  }
  // Assign every breaching item to me. Batch per blob-product so concurrent
  // saves to the same blob don't clobber each other; vulns are independent upserts.
  const assignAllBreaching = async () => {
    if (!me) { toast('No signed-in user'); return }
    const targets = shown.filter((i) => (i.slaState === 'breach' || i.slaState === 'overdue') && (i.assigned || '').toLowerCase() !== me)
    if (!targets.length) return
    const now = new Date().toISOString()
    for (const it of targets.filter((t) => t.kind === 'Vulnerability')) assignItem(it)
    for (const product of ['Firewall', 'Identity', 'DLP'] as const) {
      const its = targets.filter((t) => t.product === product)
      if (!its.length) continue
      const src = product === 'Firewall' ? world.firewall : product === 'Identity' ? world.identity : world.dlp
      if (!src) continue
      const draft = structuredClone(src) as Record<string, Array<Record<string, unknown>>>
      let changed = 0
      for (const it of its) {
        const rec = (draft.findings || []).find((f) => (f.findingId || f.id) === it.id)
        if (rec) { rec.assigned = me; rec.updatedAt = now; changed++ }
      }
      if (changed) { try { await saverFor(product).mutateAsync(draft as never) } catch { toast('Save failed (temporary) — try again') } }
    }
    toast('Assigned breaching items to you')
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
        <>
          {laneItems.Breaching.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, background: 'var(--hh-gradient)', borderRadius: 14, padding: '15px 20px', color: '#fff', boxShadow: '0 4px 16px rgba(102,199,241,.28)', marginBottom: 16 }}>
              <AlertTriangle size={22} strokeWidth={1.5} style={{ flexShrink: 0 }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontFamily: 'var(--hh-font-accent)', fontSize: 17, fontWeight: 700 }}>{laneItems.Breaching.length} item{laneItems.Breaching.length === 1 ? '' : 's'} breaching SLA</div>
                <div style={{ fontSize: 13, opacity: 0.92 }}>Past due across your products — assign and act now.</div>
              </div>
              <button className="hh-btn" style={{ background: '#fff', color: 'var(--hh-frost-ink)', border: 'none', flexShrink: 0 }} onClick={assignAllBreaching}>Assign all to me</button>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 14, alignItems: 'start' }}>
            {LANES.map((lane) => {
              const list = laneItems[lane.key]
              return (
                <div key={lane.key}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '0 2px 8px' }}>
                    <span style={{ width: 9, height: 9, borderRadius: 999, background: lane.color }} />
                    <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 12, fontWeight: 700, color: 'var(--hh-dark)' }}>{lane.key}</span>
                    <span style={{ flex: 1 }} />
                    <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: lane.color, color: '#fff' }}>{list.length}</span>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {list.length === 0 ? (
                      <div style={{ fontSize: 12, color: 'var(--hh-text-light)', textAlign: 'center', padding: '12px 0' }}>—</div>
                    ) : list.map((it) => (
                      <div
                        key={mqKey(it)}
                        onClick={() => setSel(mqKey(it))}
                        style={{ background: 'var(--surface)', border: '1px solid var(--hh-border)', borderTop: `3px solid ${lane.color}`, borderRadius: 10, padding: 12, boxShadow: 'var(--hh-shadow-sm)', cursor: 'pointer', transition: 'var(--hh-transition)' }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 6 }}>
                          <ProductChip p={it.product} />
                          <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 10, fontWeight: 700, color: lane.ink }}>{slaDelta(it)}</span>
                        </div>
                        <div style={{ fontFamily: 'var(--hh-font-body)', fontSize: 12.5, color: 'var(--hh-dark)', lineHeight: 1.4, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{it.label}</div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8 }}>
                          {it.assigned ? (
                            <>
                              <Avatar name={it.assigned} size={16} />
                              <span style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>{it.assigned.split('@')[0]}</span>
                            </>
                          ) : (
                            <button
                              onClick={(e) => { e.stopPropagation(); assignItem(it) }}
                              style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 11, fontWeight: 600, color: 'var(--hh-frost-ink)', background: 'transparent', border: '1px dashed var(--hh-border)', borderRadius: 6, padding: '3px 8px', cursor: 'pointer' }}
                            >+ Assign to me</button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}

      {selected && createPortal(
        <>
          <div onClick={() => setSel(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(30,40,55,.42)', backdropFilter: 'blur(1.5px)', zIndex: 210 }} />
          <div style={{ position: 'fixed', top: 0, right: 0, bottom: 0, width: 'clamp(400px, 25vw, 640px)', maxWidth: '92vw', background: 'var(--surface)', borderLeft: '1px solid var(--hh-border)', boxShadow: '-16px 0 40px rgba(30,40,55,.28)', padding: '24px 22px', zIndex: 211, overflowY: 'auto' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
              <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 10, fontWeight: 600, letterSpacing: 2, textTransform: 'uppercase', color: 'var(--hh-coral)' }}>Detail</span>
              <button onClick={() => setSel(null)} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--hh-mid)', display: 'flex' }}><X size={18} strokeWidth={1.5} /></button>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
              <ProductChip p={selected.product} />
              <SevBadge sev={selected.sev} />
              <SlaBadge it={selected} />
              <StatusChip s={selected.status} />
            </div>
            <h2 style={{ margin: '0 0 16px', fontFamily: 'var(--hh-font-accent)', fontSize: 18, fontWeight: 700, color: 'var(--hh-dark)', lineHeight: 1.3, overflowWrap: 'anywhere' }}>{selected.label}</h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 16 }}>
              {fact('Assignee', selected.assigned || <span style={{ color: 'var(--hh-mid)', fontStyle: 'italic' }}>— Unassigned —</span>)}
              {fact('SLA due', selected.due ? fmtDate(selected.due) : <span style={{ color: 'var(--hh-mid)' }}>—</span>)}
              {fact('Ticket', selected.ticketId ? (
                <a href={selected.ticketUrl || '#'} target="_blank" rel="noreferrer" style={{ color: 'var(--hh-frost-ink)' }}>🎫 #{String(selected.ticketId)}{selected.ticketStatus ? ' · ' + selected.ticketStatus : ''}</a>
              ) : <span style={{ color: 'var(--hh-mid)' }}>—</span>)}
              {fact('Type', selected.kind)}
            </div>
            <div style={{ background: 'var(--hh-frost-50)', borderLeft: '4px solid var(--hh-frost)', borderRadius: 8, padding: '11px 13px', fontFamily: 'var(--hh-font-body)', fontSize: 13, color: 'var(--hh-frost-ink)', marginBottom: 18 }}>{mqWhy(selected, me)}</div>
            <button className="hh-btn hh-btn-primary" style={{ width: '100%', marginBottom: 8 }} onClick={() => navigate('/' + selected.route)}>Open in {selected.product} →</button>
            {(selected.assigned || '').toLowerCase() !== me && <button className="hh-btn" style={{ width: '100%', marginBottom: 8 }} onClick={() => assignItem(selected)}>Assign to me</button>}
            <button className="hh-btn" style={{ width: '100%', color: 'var(--hh-mint-ink)' }} onClick={() => resolveItem(selected)}>Mark resolved</button>
          </div>
        </>,
        document.body,
      )}
    </>
  )
}
