import { callAction } from './api'

/** Claude assist (finding write-ups, remediation, exec summaries) via ?action=ai-assist. */
export async function aiAssist(task: string, context: Record<string, unknown>): Promise<string> {
  const r = await callAction<{ text?: string; skipped?: string; error?: string }>('ai-assist', {
    body: { task, context },
  })
  if (r.skipped) throw new Error('AI not configured — set ANTHROPIC_API_KEY')
  if (r.error) throw new Error(r.error)
  return r.text || ''
}

/** One chat turn. `role` is the author; `content` is the message text. */
export interface ChatTurn {
  role: 'user' | 'assistant'
  content: string
}

/**
 * Multi-turn Claude chat via ?action=ai-chat. `task` selects a server-side
 * system prompt (techdebt-summary | brag-polish | brag-review); `context`
 * is folded into that system prompt; `messages` is the running conversation
 * and MUST end with a user turn. Returns the assistant's reply text.
 */
export async function aiChat(
  task: string,
  context: Record<string, unknown>,
  messages: ChatTurn[],
): Promise<string> {
  const r = await callAction<{ text?: string; skipped?: string; error?: string }>('ai-chat', {
    body: { task, context, messages },
  })
  if (r.skipped) throw new Error('AI not configured — set ANTHROPIC_API_KEY')
  if (r.error) throw new Error(r.error)
  return r.text || ''
}

/**
 * Ask Claude for a one-shot JSON answer and parse it. Tolerates markdown
 * fences / stray prose by extracting the first `{…}` block. Throws if no
 * parseable object is found.
 */
export async function aiJson<T>(task: string, context: Record<string, unknown>): Promise<T> {
  const text = await aiAssist(task, context)
  const match = text.match(/\{[\s\S]*\}/)
  if (!match) throw new Error('AI did not return a usable answer — please try again')
  try {
    return JSON.parse(match[0]) as T
  } catch {
    throw new Error('AI did not return a usable answer — please try again')
  }
}

/** Effort estimate for a tech-debt item (hours range + rationale). */
export function aiEstimate(ctx: {
  title: string
  description?: string
  summary?: string
}): Promise<{ low: number; high: number; rationale: string }> {
  return aiJson('techdebt-estimate', ctx)
}

/** One AI-suggested subtask: a concrete deliverable + its domain + effort weight. */
export interface SubtaskSuggestion {
  title: string
  area?: string
  hours?: number
}

/** Turn a brag-file coaching conversation into a suggested entry. */
export async function aiBragGenerate(conversation: string): Promise<{ title: string; statement: string; measurables: string[] }> {
  const r = await aiJson<{ title?: string; statement?: string; measurables?: string[] }>('brag-generate', { conversation })
  return { title: r.title ?? '', statement: r.statement ?? '', measurables: Array.isArray(r.measurables) ? r.measurables : [] }
}

/** One target field for a CSV import mapping. */
export interface ImportField { key: string; label: string; description: string }

/** Ask Claude to map spreadsheet columns → target fields. Returns { fieldKey: columnName },
 *  filtered to real columns. */
export async function aiMapColumns(ctx: {
  columns: string[]
  samples: Record<string, unknown>[]
  fields: ImportField[]
}): Promise<Record<string, string>> {
  const r = await aiJson<{ mapping?: Record<string, string> }>('import-map', ctx)
  const m = r.mapping ?? {}
  const out: Record<string, string> = {}
  for (const f of ctx.fields) {
    const col = m[f.key]
    if (col && ctx.columns.includes(col)) out[f.key] = col
  }
  return out
}

/** Extract brag-file accomplishments from pasted free text. */
export interface BragImportItem { title: string; statement: string; measurables: string[] }
export async function aiBragImport(text: string): Promise<BragImportItem[]> {
  const r = await aiJson<{ items?: { title?: string; statement?: string; measurables?: string[] }[] }>('brag-import', { text })
  return (r.items ?? [])
    .filter((x) => x && x.title)
    .map((x) => ({ title: String(x.title), statement: String(x.statement ?? ''), measurables: Array.isArray(x.measurables) ? x.measurables.map(String) : [] }))
}

/** Extract delegations from pasted free text. Assignee is raw (name/email) — the
 *  caller resolves it against the org directory. */
export interface DelegationImportItem {
  title: string
  assignee?: string
  priority?: string
  dueDate?: string
  checkInDate?: string
  description?: string
  tags?: string[]
}
export async function aiDelegationImport(text: string, people: string[] = []): Promise<DelegationImportItem[]> {
  const r = await aiJson<{ items?: DelegationImportItem[] }>('delegation-import', { text, people })
  return (r.items ?? [])
    .filter((x) => x && x.title)
    .map((x) => ({
      title: String(x.title),
      assignee: x.assignee ? String(x.assignee) : undefined,
      priority: x.priority ? String(x.priority) : undefined,
      dueDate: x.dueDate ? String(x.dueDate).slice(0, 10) : undefined,
      checkInDate: x.checkInDate ? String(x.checkInDate).slice(0, 10) : undefined,
      description: x.description ? String(x.description) : undefined,
      tags: Array.isArray(x.tags) ? x.tags.map(String) : undefined,
    }))
}

/** One task from the Magpie quick-capture cleanup pass: title with grammar/
 *  spelling corrected + names expanded to full directory names, plus the
 *  called-out owner (full name) if one was named. Caller resolves the assignee
 *  against the org directory. Preserves one item per input line. */
export interface MagpieRefineItem { title: string; assignee?: string }
export async function aiMagpieRefine(text: string, people: string[]): Promise<MagpieRefineItem[]> {
  const r = await aiJson<{ items?: { title?: string; assignee?: string }[] }>('magpie-refine', { text, people })
  return (r.items ?? [])
    .filter((x) => x && x.title)
    .map((x) => ({ title: String(x.title), assignee: x.assignee ? String(x.assignee) : undefined }))
}

/** Simple AI checklist for a Magpie delegation — a few concrete step titles
 *  (no effort weighting, unlike the tech-debt subtask breakdown). */
export async function aiDelegationSubtasks(ctx: { title: string; description?: string }): Promise<string[]> {
  const r = await aiJson<{ subtasks?: string[] }>('delegation-subtasks', ctx)
  return Array.isArray(r.subtasks) ? r.subtasks.map((s) => String(s)).filter(Boolean) : []
}

/** Suggest a risk-based priority for a debt item. */
export function aiPriority(ctx: {
  title: string
  description?: string
  summary?: string
  areas?: string[]
}): Promise<{ priority: string; rationale: string }> {
  return aiJson('techdebt-priority', ctx)
}

/** Break a debt item into concrete, effort-weighted subtasks (tagged by domain). */
export async function aiSubtasks(ctx: {
  title: string
  description?: string
  summary?: string
}): Promise<SubtaskSuggestion[]> {
  const r = await aiJson<{ subtasks?: SubtaskSuggestion[] }>('techdebt-subtasks', ctx)
  return Array.isArray(r.subtasks) ? r.subtasks : []
}

/** Estimate hours for each of the given subtask titles, in the item's context.
 *  Returns a title→hours map (titles echoed verbatim by the model). */
export async function aiSubtaskHours(ctx: {
  title: string
  description?: string
  summary?: string
  subtasks: string[]
}): Promise<Record<string, number>> {
  const r = await aiJson<{ hours?: { title?: string; hours?: number }[] }>('techdebt-subtask-hours', ctx)
  const out: Record<string, number> = {}
  for (const h of r.hours ?? []) {
    if (h.title && Number(h.hours) > 0) out[h.title] = Number(h.hours)
  }
  return out
}

/** Estimate what % of the ORIGINAL total effort a work session completed. */
export function aiProgress(ctx: {
  title: string
  workLog: string
  estimateLow?: number
  estimateHigh?: number
  priorPercent?: number
}): Promise<{ percent: number; rationale: string }> {
  return aiJson('techdebt-progress', ctx)
}
