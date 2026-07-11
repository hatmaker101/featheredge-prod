import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { blobKey } from '../../lib/hooks'
import { callAction, saveBlob } from '../../lib/api'
import { useCurrentUser } from '../../lib/auth'
import { useToast } from '../../components/ToastProvider'
import {
  ID_BLOB,
  ID_MEMBERS_BLOB,
  ID_SHARD_BLOBS,
  emptyIdentityData,
  splitForSave,
  useIdentityData,
  type IdentityData,
} from '../../lib/identity'
import IdentityModals from './modals/IdentityModals'
import type { RemovalRequest } from '../../lib/azureRemoval'

/** Finding-modal init — mirrors the many legacy entry points. */
export interface FindingInit {
  editId?: string
  groupId?: string
  /** Read-only subject label (role/guest/app modes) or group-name override. */
  subjectLabel?: string
  subjectMode?: 'group' | 'role' | 'guest' | 'app'
  risk?: string
  status?: string
  description?: string
  recommendation?: string
  assignmentId?: string
  accountId?: string
  appId?: string
  dirMemberId?: string
  groupMemberId?: string
}

export type IdentityModal =
  | { kind: 'review'; subject: 'group' | 'guest' | 'app'; id: string }
  | { kind: 'finding'; init: FindingInit }
  | { kind: 'roleRemoval'; script: string; count: number }
  | { kind: 'azureRemoval'; request: RemovalRequest; title: string }
  | null

interface IdentityCtx {
  data: IdentityData
  isPending: boolean
  isError: boolean
  userEmail: string
  /** Clone → mutate → persist both blobs → refresh cache with the full draft. */
  save: (mutator: (draft: IdentityData) => void) => Promise<void>
  /** Refetch both identity blobs (after a server-side auto-sync). */
  reload: () => Promise<void>
  /** Run the server-side identity-auto-sync for one area, then reload. */
  runAutoSync: (which: string) => Promise<Record<string, unknown>>
  toast: (m: string) => void
  modal: IdentityModal
  openReview: (subject: 'group' | 'guest' | 'app', id: string) => void
  openFinding: (init?: FindingInit) => void
  openRoleRemoval: (script: string, count: number) => void
  openAzureRemoval: (request: RemovalRequest, title: string) => void
  close: () => void
}

const Ctx = createContext<IdentityCtx | null>(null)

export function useIdentity(): IdentityCtx {
  const c = useContext(Ctx)
  if (!c) throw new Error('useIdentity must be used within IdentityProvider')
  return c
}

export function IdentityProvider({ children }: { children: React.ReactNode }) {
  const q = useIdentityData()
  const qc = useQueryClient()
  const { data: user } = useCurrentUser()
  const toast = useToast()
  const [modal, setModal] = useState<IdentityModal>(null)

  const data = q.data ?? emptyIdentityData()
  const userEmail = user?.email ?? 'local-user'

  const save = useCallback(
    async (mutator: (draft: IdentityData) => void) => {
      const prev: IdentityData = q.data ?? emptyIdentityData()
      const draft: IdentityData = structuredClone(prev)
      mutator(draft)
      const next = splitForSave(draft)
      const prevSplit = splitForSave(prev)
      const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

      // Optimistic cache update → the UI reflects the change immediately instead
      // of waiting on the network round-trips.
      const shardPayload = {
        [ID_SHARD_BLOBS.riskDetections]: { riskDetections: next.shards.riskDetections },
        [ID_SHARD_BLOBS.roles]: { roles: next.shards.roles },
        [ID_SHARD_BLOBS.memberAccounts]: { memberAccounts: next.shards.memberAccounts },
        [ID_SHARD_BLOBS.apps]: { apps: next.shards.apps },
      }
      qc.setQueryData(blobKey(ID_BLOB), draft)
      qc.setQueryData(blobKey(ID_MEMBERS_BLOB), next.membersMap)
      for (const [b, payload] of Object.entries(shardPayload)) qc.setQueryData(blobKey(b), payload)

      // Persist ONLY the blobs whose slice actually changed, in parallel. A guest
      // flag/review/mark only touches the main blob → one small write, not six.
      const writes: Promise<void>[] = []
      if (!eq(prevSplit.main, next.main)) writes.push(saveBlob(ID_BLOB, next.main))
      if (!eq(prevSplit.membersMap, next.membersMap)) writes.push(saveBlob(ID_MEMBERS_BLOB, next.membersMap))
      for (const s of Object.values(ID_SHARD_BLOBS)) {
        const field = s === ID_SHARD_BLOBS.riskDetections ? 'riskDetections' : s === ID_SHARD_BLOBS.roles ? 'roles' : s === ID_SHARD_BLOBS.memberAccounts ? 'memberAccounts' : 'apps'
        if (!eq((prevSplit.shards as unknown as Record<string, unknown>)[field], (next.shards as unknown as Record<string, unknown>)[field]))
          writes.push(saveBlob(s, shardPayload[s]))
      }
      try {
        await Promise.all(writes)
      } catch {
        toast('Save failed (temporary) — refreshing from the server.')
        // Roll the optimistic caches back to server truth.
        for (const b of [ID_BLOB, ID_MEMBERS_BLOB, ...Object.values(ID_SHARD_BLOBS)]) {
          void qc.invalidateQueries({ queryKey: blobKey(b) })
        }
        throw new Error('save-failed')
      }
    },
    [q.data, qc, toast],
  )

  const reload = useCallback(async () => {
    await Promise.all(
      [ID_BLOB, ID_MEMBERS_BLOB, ...Object.values(ID_SHARD_BLOBS)].map((b) =>
        qc.invalidateQueries({ queryKey: blobKey(b) }),
      ),
    )
  }, [qc])

  const runAutoSync = useCallback(
    async (which: string) => {
      const payload = await callAction<Record<string, unknown>>('identity-auto-sync', {
        params: { which },
      })
      if (payload.error) throw new Error(String(payload.error))
      await reload()
      return payload
    },
    [reload],
  )

  const value = useMemo<IdentityCtx>(
    () => ({
      data,
      isPending: q.isPending,
      isError: q.isError,
      userEmail,
      save,
      reload,
      runAutoSync,
      toast,
      modal,
      openReview: (subject, id) => setModal({ kind: 'review', subject, id }),
      openFinding: (init) => setModal({ kind: 'finding', init: init ?? {} }),
      openRoleRemoval: (script, count) => setModal({ kind: 'roleRemoval', script, count }),
      openAzureRemoval: (request, title) => setModal({ kind: 'azureRemoval', request, title }),
      close: () => setModal(null),
    }),
    [data, q.isPending, q.isError, userEmail, save, reload, runAutoSync, toast, modal],
  )

  return (
    <Ctx.Provider value={value}>
      {children}
      <IdentityModals />
    </Ctx.Provider>
  )
}
