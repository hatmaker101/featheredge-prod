import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import { useAction, useSaveBlob } from '../../lib/hooks'
import { useCurrentUser } from '../../lib/auth'
import { useToast } from '../../components/ToastProvider'
import {
  DLP_BLOB,
  IP_BLOB,
  GQ_BLOB,
  PA_BLOB,
  emptyDlpData,
  emptyIpData,
  emptyGenAiData,
  useDlpData,
  useIpData,
  useGqData,
  usePaData,
  type DlpData,
  type IpData,
  type GenAiData,
} from '../../lib/dlp'
import { useZccData, type ZccData } from '../../lib/zcc'
import { emptyPhishingData, usePhishingData, PHISHING_BLOB, type PhishingData } from '../../lib/phishing'
import DlpModals from './modals/DlpModals'

/** Which modal is open + its payload. */
export type DlpModal =
  | { kind: 'review'; policyId: string }
  | { kind: 'finding'; editId?: string }
  | null

interface LoadState {
  isPending: boolean
  isError: boolean
}

interface DlpCtx {
  dlp: DlpData
  ip: IpData
  gq: GenAiData
  pa: GenAiData
  zcc: ZccData
  phishing: PhishingData
  dlpState: LoadState
  ipState: LoadState
  gqState: LoadState
  paState: LoadState
  zccState: LoadState
  phishingState: LoadState
  userEmail: string
  zscalerConfigured: boolean
  /** Persist a mutation against each blob's cloned draft. */
  saveDlp: (mutator: (draft: DlpData) => void) => Promise<void>
  saveIp: (mutator: (draft: IpData) => void) => Promise<void>
  saveGq: (mutator: (draft: GenAiData) => void) => Promise<void>
  savePa: (mutator: (draft: GenAiData) => void) => Promise<void>
  savePhishing: (mutator: (draft: PhishingData) => void) => Promise<void>
  toast: (m: string) => void
  modal: DlpModal
  openReview: (policyId: string) => void
  openFinding: (editId?: string) => void
  close: () => void
}

const Ctx = createContext<DlpCtx | null>(null)

export function useDlp(): DlpCtx {
  const c = useContext(Ctx)
  if (!c) throw new Error('useDlp must be used within DlpProvider')
  return c
}

export function DlpProvider({ children }: { children: React.ReactNode }) {
  const dlpQ = useDlpData()
  const ipQ = useIpData()
  const gqQ = useGqData()
  const paQ = usePaData()
  const zccQ = useZccData()
  const phishingQ = usePhishingData()

  const saveDlpBlob = useSaveBlob<DlpData>(DLP_BLOB)
  const saveIpBlob = useSaveBlob<IpData>(IP_BLOB)
  const saveGqBlob = useSaveBlob<GenAiData>(GQ_BLOB)
  const savePaBlob = useSaveBlob<GenAiData>(PA_BLOB)
  const savePhishingBlob = useSaveBlob<PhishingData>(PHISHING_BLOB)

  const { data: user } = useCurrentUser()
  const toast = useToast()
  const status = useAction<Record<string, { configured?: boolean }>>('token-status')
  const [modal, setModal] = useState<DlpModal>(null)

  const userEmail = user?.email ?? 'local-user'

  // Never save while a blob is still loading or in a transient error: the
  // normalizers collapse those states to empty, so an unguarded save would
  // persist an EMPTY blob over real data (safeLoad contract).
  const saveDlp = useCallback(
    async (mutator: (draft: DlpData) => void) => {
      if (dlpQ.isPending || dlpQ.isError) {
        toast('Still loading — not saved. Try again in a moment.')
        throw new Error('not-loaded')
      }
      const draft = structuredClone(dlpQ.data ?? emptyDlpData())
      mutator(draft)
      try {
        await saveDlpBlob.mutateAsync(draft)
      } catch {
        toast('Save failed (temporary) — your changes were not persisted. Try again.')
        throw new Error('save-failed')
      }
    },
    [dlpQ.data, dlpQ.isPending, dlpQ.isError, saveDlpBlob, toast],
  )

  const saveIp = useCallback(
    async (mutator: (draft: IpData) => void) => {
      if (ipQ.isPending || ipQ.isError) {
        toast('Still loading — not saved. Try again in a moment.')
        throw new Error('not-loaded')
      }
      const draft = structuredClone(ipQ.data ?? emptyIpData())
      mutator(draft)
      try {
        await saveIpBlob.mutateAsync(draft)
      } catch {
        toast('Save failed (temporary) — try again.')
        throw new Error('save-failed')
      }
    },
    [ipQ.data, ipQ.isPending, ipQ.isError, saveIpBlob, toast],
  )

  const saveGq = useCallback(
    async (mutator: (draft: GenAiData) => void) => {
      if (gqQ.isPending || gqQ.isError) {
        toast('Still loading — not saved. Try again in a moment.')
        throw new Error('not-loaded')
      }
      const draft = structuredClone(gqQ.data ?? emptyGenAiData())
      mutator(draft)
      try {
        await saveGqBlob.mutateAsync(draft)
      } catch {
        toast('Save failed (temporary) — try again.')
        throw new Error('save-failed')
      }
    },
    [gqQ.data, gqQ.isPending, gqQ.isError, saveGqBlob, toast],
  )

  const savePa = useCallback(
    async (mutator: (draft: GenAiData) => void) => {
      if (paQ.isPending || paQ.isError) {
        toast('Still loading — not saved. Try again in a moment.')
        throw new Error('not-loaded')
      }
      const draft = structuredClone(paQ.data ?? emptyGenAiData())
      mutator(draft)
      try {
        await savePaBlob.mutateAsync(draft)
      } catch {
        toast('Save failed (temporary) — try again.')
        throw new Error('save-failed')
      }
    },
    [paQ.data, paQ.isPending, paQ.isError, savePaBlob, toast],
  )

  const savePhishing = useCallback(
    async (mutator: (draft: PhishingData) => void) => {
      if (phishingQ.isPending || phishingQ.isError) {
        toast('Still loading — not saved. Try again in a moment.')
        throw new Error('not-loaded')
      }
      const draft = structuredClone(phishingQ.data ?? emptyPhishingData())
      mutator(draft)
      try {
        await savePhishingBlob.mutateAsync(draft)
      } catch {
        toast('Save failed (temporary) — try again.')
        throw new Error('save-failed')
      }
    },
    [phishingQ.data, phishingQ.isPending, phishingQ.isError, savePhishingBlob, toast],
  )

  const value = useMemo<DlpCtx>(
    () => ({
      dlp: dlpQ.data,
      ip: ipQ.data,
      gq: gqQ.data,
      pa: paQ.data,
      zcc: zccQ.data,
      phishing: phishingQ.data,
      dlpState: { isPending: dlpQ.isPending, isError: dlpQ.isError },
      ipState: { isPending: ipQ.isPending, isError: ipQ.isError },
      gqState: { isPending: gqQ.isPending, isError: gqQ.isError },
      paState: { isPending: paQ.isPending, isError: paQ.isError },
      zccState: { isPending: zccQ.isPending, isError: zccQ.isError },
      phishingState: { isPending: phishingQ.isPending, isError: phishingQ.isError },
      userEmail,
      zscalerConfigured: !!status.data?.zscaler?.configured,
      saveDlp,
      saveIp,
      saveGq,
      savePa,
      savePhishing,
      toast,
      modal,
      openReview: (policyId) => setModal({ kind: 'review', policyId }),
      openFinding: (editId) => setModal({ kind: 'finding', editId }),
      close: () => setModal(null),
    }),
    [
      dlpQ.data,
      dlpQ.isPending,
      dlpQ.isError,
      ipQ.data,
      ipQ.isPending,
      ipQ.isError,
      gqQ.data,
      gqQ.isPending,
      gqQ.isError,
      paQ.data,
      paQ.isPending,
      paQ.isError,
      zccQ.data,
      zccQ.isPending,
      zccQ.isError,
      phishingQ.data,
      phishingQ.isPending,
      phishingQ.isError,
      userEmail,
      status.data,
      saveDlp,
      saveIp,
      saveGq,
      savePa,
      savePhishing,
      toast,
      modal,
    ],
  )

  return (
    <Ctx.Provider value={value}>
      {children}
      <DlpModals />
    </Ctx.Provider>
  )
}
