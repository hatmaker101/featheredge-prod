/**
 * The executive posture summary — a single shared, persisted narrative that AI
 * can draft and a human can edit. Stored server-side (not per-user) so the
 * dashboard and the Board Brief render the SAME text and everyone sees the
 * reviewed/edited copy. Persisted via the generic blob CRUD — no backend change.
 */
import { useBlob, useSaveBlob } from '../../lib/hooks'

export interface ExecSummary {
  text: string
  updatedAt: string
  updatedBy: string
  /** 'ai' = last written by Regenerate; 'edited' = last written by a human. */
  source: 'ai' | 'edited'
}

export const EXEC_SUMMARY_BLOB = 'exec-summary.json'

export function useExecSummary() {
  return useBlob<ExecSummary>(EXEC_SUMMARY_BLOB)
}
export function useSaveExecSummary() {
  return useSaveBlob<ExecSummary>(EXEC_SUMMARY_BLOB)
}

/** Split a summary into a headline (its first sentence) + body (the rest). */
export function splitSummary(text: string | null | undefined): { headline: string; body: string } {
  const t = (text || '').trim()
  if (!t) return { headline: '', body: '' }
  const headline = t.match(/^[\s\S]*?[.!?](\s|$)/)?.[0]?.trim() || t.slice(0, 140)
  const body = t.slice(headline.length).trim()
  return { headline, body }
}
