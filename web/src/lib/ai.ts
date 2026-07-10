import { callAction } from './api'

/** Claude assist (finding write-ups, remediation, exec summaries) via ?action=ai-assist. */
export async function aiAssist(task: string, context: Record<string, unknown>): Promise<string> {
  const r = await callAction<{ text?: string; skipped?: boolean; error?: string }>('ai-assist', {
    body: { task, context },
  })
  if (r.skipped) throw new Error('AI not configured — set ANTHROPIC_API_KEY')
  if (r.error) throw new Error(r.error)
  return r.text || ''
}
