import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAction, blobKey, recordsKey } from '../../lib/hooks'
import { useCurrentUser } from '../../lib/auth'
import { useToast } from '../../components/ToastProvider'
import { callAction, deleteRecord, upsertRecord } from '../../lib/api'
import { genId } from '../../lib/util'
import {
  VULN_META_ID,
  VULN_RECORD_TYPE,
  buildKevSets,
  emptyVulnData,
  fmtDate,
  noteThread,
  useVulnData,
  vulnDocId,
  vulnIsOpen,
  type KevResponse,
  type KevSets,
  type TeamMember,
  type Vuln,
  type VulnData,
  type VulnDoc,
  type VulnMeta,
} from '../../lib/vulnerabilities'
import VulnModals from './modals/VulnModals'

/** Which modal is open + its payload. */
export type VulnModal =
  | { kind: 'notes'; cveId: string }
  | { kind: 'mitigation'; cveId: string }
  | { kind: 'hosts'; cveId: string }
  | { kind: 'exclusion'; cveId: string }
  | null

interface VulnCtx {
  data: VulnData
  isPending: boolean
  isError: boolean
  userEmail: string
  userName: string
  me: TeamMember | null
  taniumConfigured: boolean
  freshserviceConfigured: boolean
  kev: KevSets | null
  kevError: string | null
  /** Apply a mutation to a cloned draft, persist it, and update the cache. */
  save: (mutator: (draft: VulnData) => void) => Promise<void>
  toast: (m: string) => void
  /* row-level mutations (persist + toast) */
  setField: (cveId: string, field: keyof Vuln, value: unknown) => Promise<void>
  setAssignee: (cveId: string, email: string) => Promise<void>
  review: (cveId: string) => Promise<void>
  addNote: (cveId: string, text: string) => Promise<void>
  clearTicket: (cveId: string) => Promise<void>
  createTicket: (cveId: string) => Promise<void>
  modal: VulnModal
  openNotes: (cveId: string) => void
  openMitigation: (cveId: string) => void
  openHosts: (cveId: string) => void
  openExclusion: (cveId: string) => void
  close: () => void
}

const Ctx = createContext<VulnCtx | null>(null)

export function useVuln(): VulnCtx {
  const c = useContext(Ctx)
  if (!c) throw new Error('useVuln must be used within VulnProvider')
  return c
}

export function VulnProvider({ children }: { children: React.ReactNode }) {
  const q = useVulnData()
  const qc = useQueryClient()
  const { data: user } = useCurrentUser()
  const toast = useToast()
  const status = useAction<Record<string, { configured?: boolean }>>('token-status')
  // CISA KEV overlay — fetched once; stamps kev/kevRansomware on vulns for badges/tiles.
  const kevQuery = useAction<KevResponse>('cisa-kev')
  const [modal, setModal] = useState<VulnModal>(null)

  const data = q.data ?? emptyVulnData()
  const userEmail = user?.email ?? 'local-user'
  const userName = user?.name ?? userEmail
  const me = useMemo<TeamMember | null>(
    () => (userEmail ? { name: userName, email: userEmail } : null),
    [userEmail, userName],
  )
  const kev = useMemo(() => buildKevSets(kevQuery.data), [kevQuery.data])

  // Per-record write path: diff the mutated draft against current state and
  // upsert only changed/new CVE docs (each its own tiny Cosmos item — no 2 MB
  // cap), delete removed ones, and persist the small meta item when config/
  // history changed. Keeps the whole-VulnData mutator API the pages already use.
  const save = useCallback(
    async (mutator: (draft: VulnData) => void) => {
      const prev: VulnData = q.data ?? emptyVulnData()
      const draft: VulnData = structuredClone(prev)
      mutator(draft)
      try {
        const prevByCve = new Map(prev.vulns.filter((v) => v.cveId).map((v) => [v.cveId, v]))
        const draftCves = new Set(draft.vulns.map((v) => v.cveId))
        // Only the CVEs this save actually changed/removed (empty cveId skipped —
        // it can't have a stable doc id).
        const changed = draft.vulns.filter(
          (v) => v.cveId && JSON.stringify(prevByCve.get(v.cveId)) !== JSON.stringify(v),
        )
        const removed = prev.vulns.filter((v) => v.cveId && !draftCves.has(v.cveId)).map((v) => v.cveId)
        for (const v of changed) await upsertRecord<VulnDoc>({ id: vulnDocId(v.cveId), type: 'vuln', v })
        for (const cve of removed) await deleteRecord(vulnDocId(cve))
        const metaChanged =
          JSON.stringify([prev.config, prev.history, prev.syncHistory]) !==
          JSON.stringify([draft.config, draft.history, draft.syncHistory])
        const meta: VulnMeta = {
          id: VULN_META_ID,
          config: draft.config,
          history: draft.history,
          syncHistory: draft.syncHistory,
        }
        if (metaChanged) await upsertRecord<VulnMeta>(meta)
        // Patch ONLY changed/removed docs into the live cache (functional updater)
        // so a concurrent save to a different CVE isn't reverted by a stale snapshot.
        qc.setQueryData<VulnDoc[]>(recordsKey(VULN_RECORD_TYPE), (old) => {
          const map = new Map((old || []).map((d) => [d.id, d]))
          for (const v of changed) map.set(vulnDocId(v.cveId), { id: vulnDocId(v.cveId), type: 'vuln', v })
          for (const cve of removed) map.delete(vulnDocId(cve))
          return [...map.values()]
        })
        if (metaChanged) qc.setQueryData(blobKey(`${VULN_META_ID}.json`), meta)
      } catch {
        toast('Save failed (temporary) — your changes were not persisted. Try again.')
        throw new Error('save-failed')
      }
    },
    [q.data, qc, toast],
  )

  const setField = useCallback(
    async (cveId: string, field: keyof Vuln, value: unknown) => {
      const now = new Date().toISOString()
      await save((d) => {
        const v = d.vulns.find((x) => x.cveId === cveId)
        if (!v) return
        ;(v as unknown as Record<string, unknown>)[field as string] = value
        v.updatedAt = now
        v.updatedBy = userEmail
        if (field === 'status') {
          v.manualStatus = true
          if (value === 'Remediated' && !v.remediatedAt) v.remediatedAt = now
        }
      })
    },
    [save, userEmail],
  )

  const setAssignee = useCallback(
    async (cveId: string, email: string) => {
      const src =
        me && me.email.toLowerCase() === email.toLowerCase()
          ? me
          : (data.config.team || []).find((t) => t.email.toLowerCase() === email.toLowerCase())
      const now = new Date().toISOString()
      await save((d) => {
        const v = d.vulns.find((x) => x.cveId === cveId)
        if (!v) return
        v.assigned = email || ''
        v.assignedName = email ? (src && src.name) || email : ''
        v.updatedAt = now
        v.updatedBy = userEmail
      })
    },
    [save, userEmail, me, data.config.team],
  )

  const review = useCallback(
    async (cveId: string) => {
      const now = new Date().toISOString()
      await save((d) => {
        const v = d.vulns.find((x) => x.cveId === cveId)
        if (!v) return
        v.reviewedAt = now
        v.reviewedBy = userEmail
      })
      toast('Reviewed ' + cveId)
    },
    [save, userEmail, toast],
  )

  // TODO(parity): legacy reloadVuln()s before appending so concurrent notes from
  // other users aren't clobbered; here we clone the current query cache instead.
  const addNote = useCallback(
    async (cveId: string, text: string) => {
      const now = new Date().toISOString()
      await save((d) => {
        const v = d.vulns.find((x) => x.cveId === cveId)
        if (!v) return
        v.noteThread = noteThread(v)
        delete v.notes
        v.noteThread.push({ id: genId(), at: now, by: userEmail, byName: userName, text })
        v.updatedAt = now
      })
    },
    [save, userEmail, userName],
  )

  const clearTicket = useCallback(
    async (cveId: string) => {
      await save((d) => {
        const v = d.vulns.find((x) => x.cveId === cveId)
        if (!v) return
        delete v.ticketId
        delete v.ticketUrl
        delete v.ticketStatus
        delete v.ticketCreatedAt
        v.updatedAt = new Date().toISOString()
      })
      toast('Ticket link cleared for ' + cveId)
    },
    [save, toast],
  )

  // Create a Freshservice ticket for a CVE, auto-attaching mitigation research
  // (best-effort) and the note thread, then persist the returned ticket refs.
  const createTicket = useCallback(
    async (cveId: string) => {
      const v = data.vulns.find((x) => x.cveId === cveId)
      if (!v) return
      if (v.ticketId) {
        if (v.ticketUrl) window.open(v.ticketUrl, '_blank')
        return
      }
      toast('Creating Freshservice ticket…')
      try {
        const notes = noteThread(v).map((n) => ({ by: n.byName || n.by || 'unknown', at: fmtDate(n.at), text: n.text }))
        // Pull mitigation research (best-effort) to enrich the ticket.
        let mit:
          | {
              summary?: { text?: string }
              kev?: { exploited?: boolean; requiredAction?: string; dueDate?: string; ransomware?: string }
              references?: Record<string, { url: string }[]>
            }
          | undefined
        try {
          mit = await callAction('vuln-mitigation', { params: { cve: cveId } })
        } catch {
          /* best-effort */
        }
        const aiRemediation = mit?.summary?.text || ''
        const kev = mit?.kev?.exploited ? mit.kev : null
        const mitRefs: { type: string; url: string }[] = []
        if (mit?.references)
          for (const t of ['patch', 'vendor', 'mitigation'])
            for (const r of (mit.references[t] || []).slice(0, 8)) mitRefs.push({ type: t, url: r.url })
        const payload = await callAction<{ id: string | number; url?: string; status?: string; createdAt?: string; error?: string }>(
          'freshservice-ticket',
          {
            body: {
              findingId: cveId,
              subject: `[Vulnerability] ${cveId} ${(v.title || '').slice(0, 80)}`.trim(),
              description: `${cveId} — ${v.title || ''}\nSeverity: ${v.severity}${
                v.cvssScore != null ? ' (CVSS ' + v.cvssScore + ')' : ''
              }\nFirst detected: ${fmtDate(v.firstDetected)}`,
              recommendation: aiRemediation || 'Remediate per Tanium Comply guidance and the org vulnerability SLA.',
              kev: kev ? { requiredAction: kev.requiredAction, dueDate: kev.dueDate, ransomware: kev.ransomware } : null,
              mitigationRefs: mitRefs,
              reference: v.link || '',
              products: v.products || [],
              hosts: v.sampleHosts || [],
              hostsTotal: v.affectedHostCount,
              notes,
              risk: v.severity,
              product: 'Vulnerabilities',
              entity: cveId,
              requesterEmail: userEmail,
            },
          },
        )
        if (payload.error) throw new Error(payload.error)
        await save((d) => {
          const t = d.vulns.find((x) => x.cveId === cveId)
          if (!t) return
          t.ticketId = payload.id
          t.ticketUrl = payload.url
          t.ticketStatus = payload.status
          t.ticketCreatedAt = payload.createdAt
          if (vulnIsOpen(t) && t.status === 'Open') t.status = 'In Progress'
        })
        toast('Ticket #' + payload.id + ' created')
      } catch (e) {
        toast('Ticket creation failed — ' + (e as Error).message)
      }
    },
    [data.vulns, save, toast, userEmail],
  )

  const value = useMemo<VulnCtx>(
    () => ({
      data,
      isPending: q.isPending,
      isError: q.isError,
      userEmail,
      userName,
      me,
      taniumConfigured: !!status.data?.tanium?.configured,
      freshserviceConfigured: !!status.data?.freshservice?.configured,
      kev,
      kevError: kevQuery.isError ? 'CISA KEV overlay unavailable' : null,
      save,
      toast,
      setField,
      setAssignee,
      review,
      addNote,
      clearTicket,
      createTicket,
      modal,
      openNotes: (cveId) => setModal({ kind: 'notes', cveId }),
      openMitigation: (cveId) => setModal({ kind: 'mitigation', cveId }),
      openHosts: (cveId) => setModal({ kind: 'hosts', cveId }),
      openExclusion: (cveId) => setModal({ kind: 'exclusion', cveId }),
      close: () => setModal(null),
    }),
    [
      data,
      q.isPending,
      q.isError,
      userEmail,
      userName,
      me,
      status.data,
      kev,
      kevQuery.isError,
      save,
      toast,
      setField,
      setAssignee,
      review,
      addNote,
      clearTicket,
      createTicket,
      modal,
    ],
  )

  return (
    <Ctx.Provider value={value}>
      {children}
      <VulnModals />
    </Ctx.Provider>
  )
}
