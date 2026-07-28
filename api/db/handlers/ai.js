const { callClaude, callClaudeChat } = require('./shared');

function _aiPrompt(task, ctx) {
  ctx = ctx || {};
  const j = v => (v == null ? 'n/a' : (typeof v === 'string' ? v : JSON.stringify(v)));
  switch (task) {
    case 'exec-summary':
      return `You are a security posture analyst writing for a healthcare company's leadership/board. Using only the metrics below, write a brief executive summary: one short paragraph, then 3-5 bullet points highlighting the top risks, what's improving, and the most important next actions. Be specific with the numbers. No preamble, no markdown headers.

Data:
${j(ctx)}`;
    case 'remediation':
      return `You are a security remediation assistant. Given this ${j(ctx.product)} finding, give concise, actionable remediation steps (specific configuration/least-privilege/policy changes where possible). Respond as 3-6 short bullet points, no preamble.

Entity: ${j(ctx.entity)}
Risk: ${j(ctx.risk)}
Finding: ${j(ctx.description)}
Context: ${j(ctx.detail)}`;
    case 'finding-writeup':
      return `You are a SOC 2 auditor. Draft a concise, professional audit finding description (2-4 sentences) for the issue below — state the observation, the risk/impact, and keep it factual. No preamble, no title.

Product: ${j(ctx.product)}
Entity: ${j(ctx.entity)}
Risk level: ${j(ctx.risk)}
Observation / notes: ${j(ctx.observation)}`;
    case 'review-conclusion':
      return `You are a security reviewer. Draft a brief (1-3 sentence) review conclusion note for the access/configuration review below — state what was reviewed and the outcome/justification. No preamble.

Item: ${j(ctx.entity)}
Outcome: ${j(ctx.outcome)}
Details: ${j(ctx.detail)}`;
    case 'techdebt-estimate':
      return `You are an engineering lead estimating effort for a technical-debt work item. Using only the item below, estimate the hands-on effort to complete it as a range in hours. Respond with ONLY a JSON object — no prose, no markdown fences — in exactly this shape: {"low": <number>, "high": <number>, "rationale": "<one or two sentences>"}. Use whole or half-hour numbers and ensure low <= high.

Title: ${j(ctx.title)}
Description: ${j(ctx.description)}
Summary: ${j(ctx.summary)}`;
    case 'techdebt-subtasks':
      return `You are an engineering lead breaking a technical-debt work item into concrete, independently-completable subtasks. For each subtask give: a short imperative title; the primary security domain it touches (EXACTLY one of: Firewall, Identity, DLP, Vulnerabilities, Other); and a hands-on effort estimate in hours (whole or half numbers) reflecting its real difficulty — a from-scratch build should score much higher than a small change to something that already exists. Produce 2-8 subtasks. Respond with ONLY a JSON object — no prose, no markdown fences — in exactly this shape: {"subtasks":[{"title":"<text>","area":"<domain>","hours":<number>}]}.

Title: ${j(ctx.title)}
Description: ${j(ctx.description)}
Summary: ${j(ctx.summary)}`;
    case 'import-map':
      return `You are mapping spreadsheet columns to a target schema for a data import. Using the column names and the sample rows, pick which column best fills each target field. Respond with ONLY a JSON object — no prose, no markdown fences — {"mapping":{"<fieldKey>":"<exact column name from the list, or empty string if none fits>"}}. Use only column names from the provided list; leave a field empty when nothing matches. Never invent columns.

Target fields: ${j(ctx.fields)}
Columns: ${j(ctx.columns)}
Sample rows: ${j(ctx.samples)}`;
    case 'brag-import':
      return `Extract every distinct accomplishment from the text below into brag-file entries (the text may be a list, an email, notes, or a review doc). Respond with ONLY a JSON object — no prose, no markdown fences — {"items":[{"title":"<= 8 words","statement":"<1-3 sentence first-person, past-tense, results-oriented>","measurables":["<short metric>"]}]}. One entry per distinct accomplishment. Where a number is implied but not stated, use a bracketed placeholder like "[N]% faster" rather than inventing one. Ground everything ONLY in the text.

Text:
${j(ctx.text)}`;
    case 'magpie-refine':
      return `Clean up a quick-capture note for a task board. Treat EACH non-empty line of the note as exactly one task — never split a line into multiple tasks or merge lines together, and keep the same number and order of tasks as there are non-empty lines. For each line: fix grammar, spelling, and punctuation while preserving the original meaning and intent; expand any person's name to their full name from the roster when there is a clear match (e.g. "Wes" -> "Wesley Hatmaker"); and if the line explicitly calls out a person to own or do the task, set that person's full name (from the roster) as the assignee. Respond with ONLY a JSON object — no prose, no markdown fences — {"items":[{"title":"<cleaned task text>","assignee":"<full name from the roster, else empty>"}]}. Ground everything ONLY in the note.

Roster: ${j(ctx.people)}
Note:
${j(ctx.text)}`;
    case 'delegation-subtasks':
      return `Break the delegated task below into a short, practical checklist of the concrete steps needed to finish it. Keep it simple: 3-6 short imperative items, no numbering, no sub-steps, no preamble. Respond with ONLY a JSON object — no prose, no markdown fences — {"subtasks":["<step>", ...]}. Ground everything in the task.

Title: ${j(ctx.title)}
Description: ${j(ctx.description)}`;
    case 'delegation-import':
      return `Extract every distinct delegated task from the text below (a list, an email, meeting notes, etc.). Fix grammar, spelling, and punctuation in each task while preserving the original meaning, and expand any person's name to their full name from the roster when there is a clear match (e.g. "Wes" -> "Wesley Hatmaker") — including in the assignee. Respond with ONLY a JSON object — no prose, no markdown fences — {"items":[{"title":"<short>","assignee":"<full name from the roster (or email) exactly matching a roster entry, else empty>","priority":"<urgent|high|medium|low|none>","dueDate":"<YYYY-MM-DD or empty>","checkInDate":"<YYYY-MM-DD or empty>","description":"<optional short context>","tags":["<optional>"]}]}. Default priority to "medium" when unclear. Only include a date the text actually specifies. Ground everything ONLY in the text.

Roster: ${j(ctx.people)}
Text:
${j(ctx.text)}`;
    case 'brag-generate':
      return `From the conversation below between an employee and a coach, produce a single brag-file entry. Respond with ONLY a JSON object — no prose, no markdown fences — in exactly this shape: {"title":"<= 8 words","statement":"<2-4 sentence first-person, past-tense, results-oriented accomplishment>","measurables":["<short metric>", ...]}. Use up to 4 measurables; where a number is implied but not stated in the conversation, use a bracketed placeholder like "[N]% faster" rather than inventing a value. Ground everything ONLY in what the conversation says.

Conversation:
${j(ctx.conversation)}`;
    case 'techdebt-priority':
      return `You are a security engineering lead triaging a technical-debt work item for a healthcare company. Based on the item below, assign a priority reflecting security/operational RISK and urgency — weigh exposure, blast radius, and how overdue the fix is. Respond with ONLY a JSON object — no prose, no markdown fences — in exactly this shape: {"priority":"<Critical|High|Medium|Low>","rationale":"<one sentence>"}.

Title: ${j(ctx.title)}
Description: ${j(ctx.description)}
Summary: ${j(ctx.summary)}
Subtask areas touched: ${j(ctx.areas)}`;
    case 'techdebt-subtask-hours':
      return `You are an engineering lead estimating effort for the subtasks of a technical-debt work item. Using the item context and the list of subtask titles below, estimate hands-on hours for EACH subtask (whole or half numbers) reflecting its real difficulty — building something from scratch should score much higher than a small change to something that already exists. Respond with ONLY a JSON object — no prose, no markdown fences — in exactly this shape: {"hours":[{"title":"<verbatim subtask title>","hours":<number>}]}. Include every subtask exactly once, echoing its title verbatim.

Item title: ${j(ctx.title)}
Description: ${j(ctx.description)}
Summary: ${j(ctx.summary)}
Subtasks: ${j(ctx.subtasks)}`;
    case 'techdebt-progress':
      return `You are an engineering lead assessing how much of a technical-debt item was completed in one work session. The item's original full-effort estimate is ${j(ctx.estimateLow)}-${j(ctx.estimateHigh)} hours, and ${j(ctx.priorPercent)}% of the total was already completed by earlier sessions. Given the work log below, estimate what percentage of the ORIGINAL TOTAL effort THIS session completed (0-100, incremental — not cumulative). Respond with ONLY a JSON object — no prose, no markdown fences: {"percent": <number>, "rationale": "<one sentence>"}.

Item: ${j(ctx.title)}
Work completed this session: ${j(ctx.workLog)}`;
    default:
      return null;
  }
}

async function handleAiAssist(context, req) {
  const body = req.body || {};
  const prompt = _aiPrompt(body.task, body.context);
  if (!prompt) { context.res = { status: 400, body: JSON.stringify({ error: 'Unknown or missing task' }) }; return; }
  const maxTokens = (body.task === 'brag-import' || body.task === 'delegation-import' || body.task === 'magpie-refine') ? 2000
    : (body.task === 'exec-summary' || body.task === 'techdebt-subtasks' || body.task === 'techdebt-subtask-hours') ? 900
    : 600;
  const r = await callClaude(prompt, maxTokens);
  context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(r) };
}
// Multi-turn chat system prompts, keyed by task. Powers ?action=ai-chat — the
// back-and-forth used for tech-debt summaries, brag-file polishing, and review Q&A.

function _aiChatSystem(task, ctx) {
  ctx = ctx || {};
  const j = v => (v == null ? 'n/a' : (typeof v === 'string' ? v : JSON.stringify(v)));
  switch (task) {
    case 'techdebt-summary':
      return `You are helping an engineer write a clear, concise summary for a technical-debt work item so any teammate could pick it up cold. Keep summaries to 2-4 sentences: what the debt is, why it matters, and what "done" looks like. When the user gives rough notes, produce a tightened summary; when they ask for changes, revise it. Reply with just the summary text unless the user asks you a direct question.

Item title: ${j(ctx.title)}
Current description: ${j(ctx.description)}`;
    case 'brag-polish':
      return `You help an employee turn rough notes or stream-of-consciousness into a single polished, professional accomplishment statement for a performance review or brag document. Write in first person, past tense, results-oriented, as one short paragraph (2-4 sentences). Lead with impact. Where the notes imply scale or outcomes, SUGGEST concrete measurables the employee could quantify (e.g. "~[N] hours saved", "[N] systems", "[X]% reduction") — but never invent specific numbers; leave them as bracketed placeholders for the employee to fill in. When asked to revise, revise. Reply with just the polished statement unless the user asks you a direct question.`;
    case 'brag-interview':
      return `You are a supportive coach helping an employee capture a work accomplishment for their performance review / brag file. Through a brief back-and-forth, draw out: what they did, the scope/scale, the impact or outcome, and any measurable results. Ask ONE focused follow-up question at a time when it would sharpen the entry; once you have enough detail, say so and give a one-line recap. Keep replies short and encouraging. Never invent specific numbers — if a metric is implied but unknown, ask them for it.`;
    case 'brag-review':
      return `You are helping an employee prepare for a performance review using their accomplishments ("brag file"), provided below as JSON. Answer their questions — including standard review prompts like "what was your most important accomplishment this year?" — grounded ONLY in the provided accomplishments. Be specific, reference the relevant items, and group by theme where useful. If the file lacks evidence for a question, say so plainly rather than inventing. Be concise and professional.

Brag file (accomplishments): ${j(ctx.accomplishments)}`;
    default:
      return null;
  }
}

async function handleAiChat(context, req) {
  const body = req.body || {};
  const system = _aiChatSystem(body.task, body.context);
  if (!system) { context.res = { status: 400, body: JSON.stringify({ error: 'Unknown or missing chat task' }) }; return; }
  const messages = Array.isArray(body.messages)
    ? body.messages.filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    : [];
  if (!messages.length || messages[messages.length - 1].role !== 'user') {
    context.res = { status: 400, body: JSON.stringify({ error: 'messages must be a non-empty array ending with a user turn' }) };
    return;
  }
  // Bound the conversation so an authenticated caller can't drive an unbounded
  // (cost-bearing) LLM request through the proxy.
  if (messages.length > 40 || messages.reduce((n, m) => n + m.content.length, 0) > 60000) {
    context.res = { status: 400, body: JSON.stringify({ error: 'Conversation too long' }) };
    return;
  }
  const r = await callClaudeChat(system, messages, 900);
  context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(r) };
}

module.exports = { _aiPrompt, handleAiAssist, _aiChatSystem, handleAiChat,
  actions: {
    'ai-assist': { fn: handleAiAssist, method: 'POST' },
    'ai-chat': { fn: handleAiChat, method: 'POST' }
  } };
