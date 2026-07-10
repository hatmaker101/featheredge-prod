import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import { useAction, useSaveBlob } from '../../lib/hooks'
import { useCurrentUser } from '../../lib/auth'
import { useToast } from '../../components/ToastProvider'
import {
  FIREWALL_BLOB,
  emptyFirewallData,
  useFirewallData,
  type Change,
  type FirewallData,
} from '../../lib/firewall'
import FirewallModals from './modals/FirewallModals'

/** Which modal is open + its payload. */
export type FirewallModal =
  | { kind: 'rule'; editId?: string }
  | { kind: 'review'; ruleId: string }
  | { kind: 'finding'; editId?: string }
  | { kind: 'change'; editId?: string; sourceFindingIds?: string[]; prefill?: Partial<Change>; title?: string }
  | { kind: 'paste'; platform: string }
  | null

interface FirewallCtx {
  data: FirewallData
  isPending: boolean
  isError: boolean
  userEmail: string
  freshserviceConfigured: boolean
  azureConfigured: boolean
  /** Apply a mutation to a cloned draft, persist it, and update the cache. */
  save: (mutator: (draft: FirewallData) => void) => Promise<void>
  toast: (m: string) => void
  modal: FirewallModal
  openRule: (editId?: string) => void
  openReview: (ruleId: string) => void
  openFinding: (editId?: string) => void
  openChange: (opts?: {
    editId?: string
    sourceFindingIds?: string[]
    prefill?: Partial<Change>
    title?: string
  }) => void
  openPaste: (platform: string) => void
  close: () => void
}

const Ctx = createContext<FirewallCtx | null>(null)

export function useFirewall(): FirewallCtx {
  const c = useContext(Ctx)
  if (!c) throw new Error('useFirewall must be used within FirewallProvider')
  return c
}

function stampProductArea(d: FirewallData) {
  const stamp = (arr: Array<Record<string, unknown>>) => {
    for (const item of arr) if (item && !item.productArea) item.productArea = 'firewall'
  }
  stamp(d.rules as unknown as Record<string, unknown>[])
  stamp(d.findings as unknown as Record<string, unknown>[])
  stamp(d.changes as unknown as Record<string, unknown>[])
  stamp(d.reviews as unknown as Record<string, unknown>[])
}

export function FirewallProvider({ children }: { children: React.ReactNode }) {
  const q = useFirewallData()
  const saveBlob = useSaveBlob<FirewallData>(FIREWALL_BLOB)
  const { data: user } = useCurrentUser()
  const toast = useToast()
  const status = useAction<Record<string, { configured?: boolean }>>('token-status')
  const [modal, setModal] = useState<FirewallModal>(null)

  const data = q.data ?? emptyFirewallData()
  const userEmail = user?.email ?? 'local-user'

  const save = useCallback(
    async (mutator: (draft: FirewallData) => void) => {
      const draft: FirewallData = structuredClone(q.data ?? emptyFirewallData())
      mutator(draft)
      stampProductArea(draft)
      try {
        await saveBlob.mutateAsync(draft)
      } catch {
        toast('Save failed (temporary) — your changes were not persisted. Try again.')
        throw new Error('save-failed')
      }
    },
    [q.data, saveBlob, toast],
  )

  const value = useMemo<FirewallCtx>(
    () => ({
      data,
      isPending: q.isPending,
      isError: q.isError,
      userEmail,
      freshserviceConfigured: !!status.data?.freshservice?.configured,
      azureConfigured: !!status.data?.azure?.configured,
      save,
      toast,
      modal,
      openRule: (editId) => setModal({ kind: 'rule', editId }),
      openReview: (ruleId) => setModal({ kind: 'review', ruleId }),
      openFinding: (editId) => setModal({ kind: 'finding', editId }),
      openChange: (opts) => setModal({ kind: 'change', ...opts }),
      openPaste: (platform) => setModal({ kind: 'paste', platform }),
      close: () => setModal(null),
    }),
    [data, q.isPending, q.isError, userEmail, status.data, save, toast, modal],
  )

  return (
    <Ctx.Provider value={value}>
      {children}
      <FirewallModals />
    </Ctx.Provider>
  )
}
