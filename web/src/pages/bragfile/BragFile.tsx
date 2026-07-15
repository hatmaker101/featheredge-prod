import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCurrentUser } from '../../lib/auth'
import { useToast } from '../../components/ToastProvider'
import { Plus, Upload, Download, Sparkles, Wrench } from 'lucide-react'
import Modal from '../../components/ui/Modal'
import AiChat, { type ChatTurn } from '../../components/ui/AiChat'
import AiImportModal from '../../components/ui/AiImportModal'
import { aiBragGenerate, aiBragImport, type BragImportItem } from '../../lib/ai'
import { downloadCsv, csvDate } from '../../lib/csv'
import {
  addManualAccomplishment,
  getBrag,
  listVisibleBrag,
  periodOf,
  removeAccomplishment,
  type Accomplishment,
  type BragDoc,
} from '../../lib/bragfile'
import { syncManagerHierarchy } from '../../lib/org'

/**
 * Brag File — a private, per-user record of accomplishments. Tech-debt work you
 * complete lands here automatically; you can also add your own wins (Claude
 * polishes rough notes into review-ready statements and suggests measurables),
 * and ask Claude review questions against the whole file. Visibility is enforced
 * server-side: only you, your manager, and your manager's manager can read it.
 */

const fmt = (iso?: string) => (iso ? new Date(iso).toLocaleDateString() : '')

export default function BragFile({ embedded = false }: { embedded?: boolean } = {}) {
  const { data: user } = useCurrentUser()
  const me = (user?.email ?? 'local-user').toLowerCase()
  const myName = user?.name ?? me
  const qc = useQueryClient()
  const toast = useToast()

  const [tab, setTab] = useState<'mine' | 'team'>('mine')
  const [viewing, setViewing] = useState<string | null>(null) // owner email being viewed (team)
  const [adding, setAdding] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const [importing, setImporting] = useState(false)

  const mine = useQuery({ queryKey: ['brag', me], queryFn: () => getBrag(), enabled: !!user })
  const team = useQuery({ queryKey: ['brag-list'], queryFn: listVisibleBrag, enabled: tab === 'team' && !!user })
  const viewed = useQuery({ queryKey: ['brag', viewing], queryFn: () => getBrag(viewing!), enabled: !!viewing })

  const refreshMine = () => qc.invalidateQueries({ queryKey: ['brag', me] })

  const deleteAcc = async (id: string) => {
    if (!confirm('Remove this accomplishment?')) return
    try {
      await removeAccomplishment(me, id)
      refreshMine()
    } catch {
      toast('Couldn’t remove — try again')
    }
  }

  const header = (
    <div style={{ marginBottom: 4 }}>
      <div style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 10, fontWeight: 600, letterSpacing: 2, textTransform: 'uppercase', color: 'var(--hh-coral)', marginBottom: 5 }}>Accomplishments</div>
      <h1 style={{ margin: 0, fontFamily: 'var(--hh-font-accent)', fontSize: 28, fontWeight: 700, color: 'var(--hh-dark)', lineHeight: 1.1 }}>🏆 Brag File</h1>
    </div>
  )
  const tabBar = (
    <div style={{ display: 'inline-flex', gap: 3, padding: 3, background: 'var(--surface-3)', borderRadius: 8, margin: '14px 0 16px' }}>
      <button className={`hh-btn hh-btn-sm ${tab === 'mine' ? 'hh-btn-primary' : ''}`} onClick={() => { setTab('mine'); setViewing(null) }}>My File</button>
      <button className={`hh-btn hh-btn-sm ${tab === 'team' ? 'hh-btn-primary' : ''}`} onClick={() => setTab('team')}>My Team</button>
    </div>
  )

  return (
    <>
      {!embedded && header}
      {tabBar}
      {tab === 'mine' ? (
        <MyFile
          q={mine}
          me={me}
          onAdd={() => setAdding(true)}
          onReview={() => setReviewing(true)}
          onImport={() => setImporting(true)}
          onDelete={deleteAcc}
          readOnly={false}
        />
      ) : viewing ? (
        <div>
          <button className="hh-btn hh-btn-sm" style={{ marginBottom: 12 }} onClick={() => setViewing(null)}>← Back to team</button>
          <MyFile q={viewed} me={me} readOnly />
        </div>
      ) : (
        <TeamList q={team} me={me} onOpen={(o) => setViewing(o)} onSync={async () => {
          try { const r = await syncManagerHierarchy(); toast(`Org chart synced — ${r.withManager}/${r.total} users`); team.refetch() }
          catch { toast('Org sync failed — check Graph permissions') }
        }} />
      )}

      {adding && (
        <AddModal
          me={me}
          myName={myName}
          onClose={() => setAdding(false)}
          onSaved={() => { setAdding(false); refreshMine() }}
        />
      )}
      {importing && (
        <AiImportModal<BragImportItem>
          title="Import accomplishments"
          help="Paste a list / old review doc / notes for Claude to polish into accomplishments, or upload a CSV/XLSX and Claude maps the columns. Added to your Brag File; edit any afterward."
          placeholder={'e.g.\n- Led the identity access review, cleaned up ~40 stale guest accounts\n- Cut the nightly sync from 2h to 20m\n- Ran the Q3 phishing simulation and the follow-up training'}
          extract={aiBragImport}
          previewRow={(it) => (
            <div>
              <strong style={{ fontSize: 13 }}>{it.title}</strong>
              <div style={{ fontSize: 12, color: 'var(--hh-text-light)', marginTop: 2 }}>{it.statement}</div>
              {it.measurables.length > 0 && <div style={{ fontSize: 11, color: 'var(--hh-text-light)', marginTop: 2 }}>📊 {it.measurables.join(' · ')}</div>}
            </div>
          )}
          onImport={async (rows) => {
            let n = 0
            for (const it of rows) {
              await addManualAccomplishment(me, myName, { title: it.title, polished: it.statement || it.title, measurables: it.measurables })
              n++
            }
            refreshMine()
            return n
          }}
          csvFields={[
            { key: 'title', label: 'Title', description: 'Short accomplishment title' },
            { key: 'statement', label: 'Statement', description: 'The accomplishment text / description' },
            { key: 'measurables', label: 'Measurables', description: 'Metrics, comma/semicolon-separated' },
          ]}
          fromCsvRow={(get) => {
            const title = get('title')
            if (!title) return null
            return { title, statement: get('statement') || title, measurables: get('measurables').split(/[;,]/).map((s) => s.trim()).filter(Boolean) }
          }}
          onClose={() => setImporting(false)}
        />
      )}
      {reviewing && mine.data?.doc && (
        <Modal title="Prep for your review" onClose={() => setReviewing(false)} maxWidth={720} actions={<button className="hh-btn" onClick={() => setReviewing(false)}>Close</button>}>
          <div style={{ fontSize: 13, color: 'var(--hh-text-light)', marginBottom: 10 }}>
            Ask review questions against your accomplishments — e.g. “What was my most important accomplishment this year?” or “Summarize my Q3 impact.”
          </div>
          <AiChat
            task="brag-review"
            context={{ accomplishments: mine.data.doc.accomplishments }}
            placeholder="Ask a review question…"
            intro="I’ve got your brag file. Ask me anything you need for your review."
            height={340}
          />
        </Modal>
      )}
    </>
  )
}

/* ---------- One person's file (own = editable, report = read-only) ---------- */
function MyFile({
  q,
  me,
  onAdd,
  onReview,
  onImport,
  onDelete,
  readOnly,
}: {
  q: { data?: { doc: BragDoc | null; readOnly: boolean; owner: string }; isPending: boolean; isError: boolean }
  me: string
  onAdd?: () => void
  onReview?: () => void
  onImport?: () => void
  onDelete?: (id: string) => void
  readOnly: boolean
}) {
  const doc = q.data?.doc

  // Group by period, newest first. (Hooks must run before any early return.)
  const groups = useMemo(() => {
    const list0 = doc?.accomplishments ?? []
    const m = new Map<string, Accomplishment[]>()
    for (const a of [...list0].sort((x, y) => y.at.localeCompare(x.at))) {
      const list = m.get(a.period) ?? []
      list.push(a)
      m.set(a.period, list)
    }
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]))
  }, [doc])

  if (q.isPending) return <div className="hh-state"><div className="hh-spinner" /><span>Loading brag file…</span></div>
  if (q.isError) return <div className="hh-state"><p>Couldn’t load this brag file (you may not have access, or it’s a temporary error).</p></div>

  const owner = q.data?.owner ?? me
  const editable = !readOnly && !q.data?.readOnly
  const accs = doc?.accomplishments ?? []

  const exportCsv = () => {
    downloadCsv(
      `brag-${owner.split('@')[0]}-${csvDate()}.csv`,
      ['Period', 'Date', 'Title', 'Accomplishment', 'Measurables', 'Source', '% contributed'],
      accs.map((a) => [a.period, fmt(a.at), a.title, a.polished, (a.measurables ?? []).join('; '), a.source, a.percentContributed ?? '']),
    )
  }

  const curPeriod = periodOf(new Date().toISOString())
  const nThisPeriod = accs.filter((a) => a.period === curPeriod).length
  const nMeasurable = accs.filter((a) => (a.measurables ?? []).length > 0).length
  const nTechDebt = accs.filter((a) => a.source === 'techdebt').length
  const stat = (n: number, label: string, color: string) => (
    <div style={{ textAlign: 'center' }}>
      <div style={{ fontFamily: 'var(--hh-font-accent)', fontSize: 30, fontWeight: 700, color }}>{n}</div>
      <div style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>{label}</div>
    </div>
  )
  const divider = <span style={{ width: 1, alignSelf: 'stretch', background: 'var(--hh-border-blue)' }} />
  const iconBtn: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6 }

  return (
    <div>
      {/* Review-readiness banner (own file) */}
      {editable && (
        <div style={{ display: 'flex', gap: 22, alignItems: 'center', flexWrap: 'wrap', background: 'linear-gradient(120deg, var(--hh-violet-50), var(--hh-frost-50))', border: '1px solid var(--hh-border-blue)', borderRadius: 14, padding: '18px 22px', marginBottom: 16 }}>
          {stat(nThisPeriod, 'this period', 'var(--hh-violet-ink)')}
          {divider}
          {stat(nMeasurable, 'with measurables', 'var(--hh-frost-ink)')}
          {divider}
          {stat(nTechDebt, 'from Tech Debt', 'var(--hh-mint-ink)')}
          <span style={{ flex: 1, minWidth: 12 }} />
          <div>
            <div style={{ fontFamily: 'var(--hh-font-accent)', fontSize: 15, fontWeight: 700, color: 'var(--hh-dark)' }}>Ready for your review?</div>
            <button className="hh-btn" style={{ ...iconBtn, marginTop: 8, background: 'var(--hh-violet)', color: '#fff', border: 'none', boxShadow: '0 3px 12px rgba(95,96,171,.3)' }} onClick={onReview} disabled={accs.length === 0}>
              <Sparkles size={14} strokeWidth={1.5} /> Prep for review
            </button>
          </div>
        </div>
      )}

      {/* Action bar */}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
        {editable && <button className="hh-btn hh-btn-primary" style={iconBtn} onClick={onAdd}><Plus size={14} strokeWidth={1.5} /> Add accomplishment</button>}
        {editable && <button className="hh-btn" style={iconBtn} onClick={onImport}><Upload size={14} strokeWidth={1.5} /> Import</button>}
        <button className="hh-btn" style={iconBtn} onClick={exportCsv} disabled={accs.length === 0}><Download size={14} strokeWidth={1.5} /> Export CSV</button>
        {readOnly && <span className="hh-badge hh-badge-info">Read-only</span>}
        <span style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>{accs.length} accomplishment{accs.length === 1 ? '' : 's'}</span>
      </div>

      {accs.length === 0 ? (
        <div className="hh-card"><div className="hh-state"><div style={{ fontSize: 40, marginBottom: 8 }}>🏆</div><p>Nothing here yet. {editable ? 'Add a win, or complete tech-debt items to populate this automatically.' : ''}</p></div></div>
      ) : (
        groups.map(([period, list]) => (
          <div key={period} style={{ marginBottom: 18 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
              <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 13, fontWeight: 700, color: 'var(--hh-dark)' }}>{period}</span>
              <span className="hh-badge hh-badge-neutral">{list.length}</span>
              <span style={{ flex: 1, height: 1, background: 'var(--hh-border)' }} />
            </div>
            {list.map((a) => (
              <div key={a.id} className="hh-card" style={{ marginBottom: 10, padding: '17px 20px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start' }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: 14.5, color: 'var(--hh-dark)' }}>{a.title}</strong>
                      {a.source === 'techdebt'
                        ? <span className="hh-badge hh-badge-neutral" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Wrench size={11} strokeWidth={1.5} /> Tech Debt</span>
                        : <span className="hh-badge hh-badge-info">Manual</span>}
                      {a.percentContributed != null && <span style={{ fontSize: 11, color: 'var(--hh-text-light)' }}>{a.percentContributed}% contributed</span>}
                    </div>
                    <div style={{ fontSize: 13, lineHeight: 1.55, marginTop: 5, color: 'var(--hh-text)' }}>{a.polished}</div>
                    {(a.measurables ?? []).length > 0 && (
                      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 8 }}>
                        {(a.measurables ?? []).map((m, i) => (
                          <span key={i} className="hh-badge" style={{ background: 'var(--hh-mint-100)', color: 'var(--hh-mint-ink)', fontSize: 11, fontWeight: 600 }}>{m}</span>
                        ))}
                      </div>
                    )}
                    <div style={{ fontSize: 11, color: 'var(--hh-mid)', marginTop: 8 }}>{fmt(a.at)}</div>
                  </div>
                  {editable && doc && onDelete && (
                    <button className="hh-btn hh-btn-sm hh-btn-danger" onClick={() => onDelete(a.id)}>Remove</button>
                  )}
                </div>
              </div>
            ))}
          </div>
        ))
      )}
    </div>
  )
}

/* ---------- Team list (reports one/two levels down) ---------- */
function TeamList({ q, me, onOpen, onSync }: { q: { data?: { files: { owner: string; ownerName: string; updatedAt: string; count: number; relation: string }[] }; isPending: boolean; isError: boolean; refetch: () => void }; me: string; onOpen: (owner: string) => void; onSync: () => void }) {
  if (q.isPending) return <div className="hh-state"><div className="hh-spinner" /><span>Loading team…</span></div>
  if (q.isError) return <div className="hh-state"><p>Couldn’t load team brag files (temporary).</p></div>
  const reports = (q.data?.files ?? []).filter((f) => f.owner !== me)
  return (
    <div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 14 }}>
        <button className="hh-btn hh-btn-sm" onClick={onSync}>↻ Sync org chart</button>
        <span style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>You can view the brag files of people who report to you (up to two levels down).</span>
      </div>
      {reports.length === 0 ? (
        <div className="hh-card"><div className="hh-state"><p>No reports’ brag files visible. If you manage people, sync the org chart above; otherwise this is expected.</p></div></div>
      ) : (
        reports.map((f) => (
          <div key={f.owner} className="hh-card" style={{ marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
            <div>
              <strong>{f.ownerName}</strong>
              <div style={{ fontSize: 12, color: 'var(--hh-text-light)' }}>{f.owner} · {f.count} accomplishment{f.count === 1 ? '' : 's'}{f.updatedAt ? ` · updated ${fmt(f.updatedAt)}` : ''}</div>
            </div>
            <button className="hh-btn hh-btn-sm" onClick={() => onOpen(f.owner)}>View</button>
          </div>
        ))
      )}
    </div>
  )
}

/* ---------- Add accomplishment (AI polish + measurables) ---------- */
function AddModal({ me, myName, onClose, onSaved }: { me: string; myName: string; onClose: () => void; onSaved: () => void }) {
  const toast = useToast()
  const [title, setTitle] = useState('')
  const [polished, setPolished] = useState('')
  const [measurables, setMeasurables] = useState('')
  const [transcript, setTranscript] = useState<ChatTurn[]>([])
  const [generating, setGenerating] = useState(false)
  const [saving, setSaving] = useState(false)

  const hasChat = transcript.some((m) => m.role === 'assistant')
  const fmtTranscript = () => transcript.map((m) => `${m.role === 'user' ? 'Me' : 'Coach'}: ${m.content}`).join('\n\n')

  // Turn the whole coaching conversation into a suggested title/statement/measurables.
  const generate = async () => {
    if (!hasChat) { toast('Chat with the coach first, then generate'); return }
    setGenerating(true)
    try {
      const r = await aiBragGenerate(fmtTranscript())
      if (r.title) setTitle(r.title)
      if (r.statement) setPolished(r.statement)
      if (r.measurables.length) setMeasurables(r.measurables.join(', '))
      toast('Draft generated — review and edit below')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Generate failed')
    } finally {
      setGenerating(false)
    }
  }

  const save = async () => {
    if (!title.trim() || !polished.trim()) { toast('Add a title and a statement'); return }
    setSaving(true)
    try {
      await addManualAccomplishment(me, myName, {
        title: title.trim(),
        polished: polished.trim(),
        raw: fmtTranscript() || undefined,
        measurables: measurables.split(',').map((s) => s.trim()).filter(Boolean),
      })
      onSaved()
    } catch {
      toast('Save failed — try again')
      setSaving(false)
    }
  }

  return (
    <Modal
      title="Add accomplishment"
      onClose={onClose}
      maxWidth={720}
      actions={
        <>
          <button className="hh-btn" onClick={onClose}>Cancel</button>
          <button className="hh-btn hh-btn-primary" disabled={saving || !title.trim() || !polished.trim()} onClick={save}>{saving ? 'Saving…' : 'Save'}</button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {/* Lead with a coaching chat; generate the entry from the whole exchange. */}
        <div>
          <div style={{ fontSize: 12, color: 'var(--hh-text-light)', marginBottom: 4 }}>
            Talk it through with the coach — what you did, the impact, any numbers. Then generate a draft title &amp; statement from the conversation (you can edit everything, or just type your own below).
          </div>
          <AiChat
            task="brag-interview"
            context={{}}
            placeholder="Tell me what you accomplished…"
            intro="Let’s capture a win. What did you get done, and why did it matter?"
            onMessages={setTranscript}
            height={240}
          />
          <div style={{ marginTop: 8 }}>
            <button className="hh-btn hh-btn-primary" onClick={generate} disabled={generating || !hasChat} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Sparkles size={14} strokeWidth={1.5} /> {generating ? 'Generating…' : 'Generate title & statement from chat'}
            </button>
          </div>
        </div>

        <div style={{ borderTop: '1px solid var(--hh-border-light)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1, color: 'var(--hh-mid)' }}>Entry (edit freely)</div>
          <input className="hh-input" placeholder="Short title (e.g. “Cut identity sync time”)" value={title} onChange={(e) => setTitle(e.target.value)} />
          <textarea className="hh-input" rows={3} placeholder="Polished statement" value={polished} onChange={(e) => setPolished(e.target.value)} style={{ resize: 'vertical', fontFamily: 'inherit' }} />
          <input className="hh-input" placeholder="Measurables, comma-separated (e.g. 40% faster, 12 systems)" value={measurables} onChange={(e) => setMeasurables(e.target.value)} />
        </div>
      </div>
    </Modal>
  )
}
