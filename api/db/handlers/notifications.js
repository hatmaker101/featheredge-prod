const { getContainers, loadStore, callClaude, feDeepLink, postTeams, graphSendMail, sendTeamsDigest, sendGraphDigest, buildEntityAlertCard, buildEntityAlertHtml } = require('./shared');
const { computePrivRoleDue, loadIdentity } = require('./identity');
const { _stripFences } = require('./vulnerabilities');

async function handleTechDebtNotify(context, req) {
  try {
    const b = req.body || {};
    const to = String(b.to || '').trim().toLowerCase();
    if (!to || !/^[^@\s]+@[^@\s]+$/.test(to)) { context.res = { status: 400, body: JSON.stringify({ error: 'valid assignee email required' }) }; return; }
    // Only notify people who are in the org directory (same source as the
    // picker) — prevents using the org mailbox to relay mail to arbitrary addresses.
    const { container: nc, error: nErr } = getContainers();
    if (nErr) { context.res = { status: 500, body: JSON.stringify({ error: nErr }) }; return; }
    const orgDoc = await loadStore(nc, 'org-hierarchy');
    if (!orgDoc || !orgDoc.names || !Object.prototype.hasOwnProperty.call(orgDoc.names, to)) {
      context.res = { status: 403, body: JSON.stringify({ error: 'recipient not in org directory' }) }; return;
    }
    const itemTitle = String(b.itemTitle || '').slice(0, 200);
    const taskTitle = String(b.taskTitle || '').slice(0, 200);
    const assignerName = String(b.assignerName || '').slice(0, 120);
    const baseUrl = process.env.FEATHEREDGE_BASE_URL || '';
    const isTask = !!taskTitle;
    const kind = String(b.itemKind || 'tech-debt item').slice(0, 40);
    const title = `📌 You’ve been assigned a ${isTask ? 'task' : kind}`;
    const lead = `${assignerName || 'Someone'} assigned you ${isTask ? `the task “${taskTitle}”` : `the ${kind} “${itemTitle}”`} in FeatherEdge.`;
    const lines = [isTask ? `Item: ${itemTitle}` : null, 'Open it in the Work Queue to pick it up.'].filter(Boolean);
    const out = { to };
    if (process.env.REVIEW_DIGEST_FROM) {
      try { out.email = await graphSendMail('🔔 ' + title, buildEntityAlertHtml(title, lead, lines, baseUrl, 'myqueue'), [to]); }
      catch (e) { out.emailError = e.message; }
    }
    if (process.env.TEAMS_WORKFLOW_URL) {
      try { out.teams = await postTeams(process.env.TEAMS_WORKFLOW_URL, buildEntityAlertCard(title, lead, [`Assignee: ${to}`, ...lines], baseUrl, 'myqueue')); }
      catch (e) { out.teamsError = e.message; }
    }
    if (!process.env.REVIEW_DIGEST_FROM && !process.env.TEAMS_WORKFLOW_URL) out.warning = 'No channel configured';
    context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sent: true, ...out }) };
  } catch (e) {
    context.log.error('techdebt-notify failed:', e.message);
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

// Notify a user they were @-mentioned in a note. Emails them (+ posts to the
// Teams channel if configured). Best-effort; only fires for org-directory
// members (same guard as assignment — stops the org mailbox relaying to
// arbitrary addresses).

async function handleMentionNotify(context, req) {
  try {
    const b = req.body || {};
    const to = String(b.to || '').trim().toLowerCase();
    if (!to || !/^[^@\s]+@[^@\s]+$/.test(to)) { context.res = { status: 400, body: JSON.stringify({ error: 'valid recipient email required' }) }; return; }
    const { container: nc, error: nErr } = getContainers();
    if (nErr) { context.res = { status: 500, body: JSON.stringify({ error: nErr }) }; return; }
    const orgDoc = await loadStore(nc, 'org-hierarchy');
    if (!orgDoc || !orgDoc.names || !Object.prototype.hasOwnProperty.call(orgDoc.names, to)) {
      context.res = { status: 403, body: JSON.stringify({ error: 'recipient not in org directory' }) }; return;
    }
    const itemTitle = String(b.itemTitle || '').slice(0, 200);
    const snippet = String(b.snippet || '').slice(0, 500);
    const byName = String(b.byName || '').slice(0, 120);
    const baseUrl = process.env.FEATHEREDGE_BASE_URL || '';
    const title = '💬 You were mentioned';
    const lead = `${byName || 'Someone'} mentioned you in a note${itemTitle ? ` on “${itemTitle}”` : ''} in FeatherEdge.`;
    const lines = [snippet ? `“${snippet}”` : null, 'Open the Work Queue to respond.'].filter(Boolean);
    const out = { to };
    if (process.env.REVIEW_DIGEST_FROM) {
      try { out.email = await graphSendMail('🔔 ' + title, buildEntityAlertHtml(title, lead, lines, baseUrl, 'myqueue'), [to]); }
      catch (e) { out.emailError = e.message; }
    }
    if (process.env.TEAMS_WORKFLOW_URL) {
      try { out.teams = await postTeams(process.env.TEAMS_WORKFLOW_URL, buildEntityAlertCard(title, lead, [`Mentioned: ${to}`, ...lines], baseUrl, 'myqueue')); }
      catch (e) { out.teamsError = e.message; }
    }
    if (!process.env.REVIEW_DIGEST_FROM && !process.env.TEAMS_WORKFLOW_URL) out.warning = 'No channel configured';
    context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sent: true, ...out }) };
  } catch (e) {
    context.log.error('mention-notify failed:', e.message);
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

/* ============================================================
   PURVIEW INFORMATION PROTECTION — published sensitivity labels.
   App-only via InformationProtectionPolicy.Read.All on the beta
   informationProtection/policy/labels endpoint. (Auto-label policy
   config + classification detail are PowerShell-only — imported
   separately into the purview-labels blob.)
   ============================================================ */

async function handleAzureRemovalReview(context, req) {
  const body = req.body || {};
  const kind = String(body.kind || '').trim();
  const command = String(body.command || '');
  if (!command) { context.res = { status: 400, body: JSON.stringify({ error: 'command required' }) }; return; }
  try {
    // We keep the (deterministic) command; the expert returns SHORT review notes
    // + a verdict only — asking it to re-emit the whole multi-line command inside
    // JSON reliably produced invalid JSON (unescaped newlines) → "unstructured".
    const prompt = `You are a senior Microsoft Azure identity-administration expert. A security team generated the Azure Cloud Shell (bash + Azure CLI) command block below to remove principals flagged during an access review (kind: ${kind || 'unknown'}).
Review it for: correct az CLI syntax + resource identifiers; correct scope/target; DESTRUCTIVE-SAFETY (irreversibility, blast radius, whether disable/soft-delete is safer than hard delete — especially for guest accounts); idempotency + error handling; and any missing confirmation or verification step.
COMMAND BLOCK:
${command}
Respond with ONLY a JSON object (no markdown, no prose outside it), keeping the values as SHORT single-line strings:
{"review":"2-6 findings as '- ' bullet points separated by \\n — what you checked, any risks, and recommended changes","verdict":"ok"|"caution"}`;
    const r = await callClaude(prompt, 800);
    if (r.skipped) { context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command, reviewed: false, review: 'Expert review off — set ANTHROPIC_API_KEY to enable.', verdict: 'unreviewed' }) }; return; }
    if (r.error) { context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command, reviewed: false, review: 'Expert review failed (' + r.error + ') — showing the generated command.', verdict: 'caution' }) }; return; }
    // Robust parse: try raw, then extract the outermost {...}.
    const text = _stripFences(r.text || '');
    let parsed = null;
    try { parsed = JSON.parse(text); } catch (e) { /* try extraction */ }
    if (!parsed) {
      const a = text.indexOf('{'), b = text.lastIndexOf('}');
      if (a >= 0 && b > a) { try { parsed = JSON.parse(text.slice(a, b + 1)); } catch (e) { /* fall through */ } }
    }
    if (parsed && (parsed.review || parsed.verdict)) {
      context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: r.model, command, reviewed: true, review: parsed.review || '', verdict: parsed.verdict || 'ok', generatedAt: new Date().toISOString() }) };
    } else {
      // Non-JSON but still a useful review — surface Claude's text as the review.
      context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: r.model, command, reviewed: true, review: (r.text || '').trim() || 'Reviewed — no issues noted.', verdict: 'caution' }) };
    }
  } catch (e) { context.res = { status: 500, body: JSON.stringify({ error: e.message }) }; }
}

// ---- AI-drafted Tanium remediation script ------------------------------------
// We own the Tanium package boilerplate (deterministic + correct) and let Claude
// fill ONLY the remediation body, so the preamble/exit-code contract is never
// AI-guessed. The result is a DRAFT for a human engineer to review + pilot-test.

async function handleEntityAlert(context, req) {
  try {
    const b = req.body || {};
    const title = (b.title || 'FeatherEdge alert').slice(0, 120);
    const lead = (b.lead || '').slice(0, 300);
    const lines = Array.isArray(b.lines) ? b.lines.map(String).slice(0, 50) : [];
    if (!lines.length && !lead) { context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sent: false, reason: 'empty' }) }; return; }
    const baseUrl = process.env.FEATHEREDGE_BASE_URL || '';
    const out = {};
    if (process.env.TEAMS_WORKFLOW_URL) { try { out.teams = await postTeams(process.env.TEAMS_WORKFLOW_URL, buildEntityAlertCard(title, lead, lines, baseUrl)); } catch (e) { out.teamsError = e.message; } }
    if (process.env.REVIEW_DIGEST_FROM && process.env.REVIEW_DIGEST_TO) { try { out.email = await graphSendMail('🔔 ' + title, buildEntityAlertHtml(title, lead, lines, baseUrl)); } catch (e) { out.emailError = e.message; } }
    if (!process.env.TEAMS_WORKFLOW_URL && !process.env.REVIEW_DIGEST_FROM) out.warning = 'No channel configured';
    context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sent: true, ...out }) };
  } catch (e) {
    context.log.error('entity-alert failed:', e.message);
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

async function handleReviewDigest(context, req) {
  try {
    const { container, error } = getContainers();
    if (error) { context.res = { status: 500, body: JSON.stringify({ error }) }; return; }
    const idData = await loadIdentity(container);
    const { overdue, comingDue, cadence } = computePrivRoleDue(idData || {});
    const force = req.query.test === '1';
    if (!overdue.length && !comingDue.length && !force) {
      context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sent: false, reason: 'nothing due', overdue: 0, comingDue: 0, cadence }) };
      return;
    }
    const baseUrl = process.env.FEATHEREDGE_BASE_URL || '';
    const out = { overdue: overdue.length, comingDue: comingDue.length, cadence };
    if (process.env.TEAMS_WORKFLOW_URL) {
      try { out.teams = await sendTeamsDigest(process.env.TEAMS_WORKFLOW_URL, overdue, comingDue, baseUrl); }
      catch (e) { out.teamsError = e.message; }
    }
    if (process.env.REVIEW_DIGEST_FROM && process.env.REVIEW_DIGEST_TO) {
      try { out.email = await sendGraphDigest(overdue, comingDue, baseUrl); }
      catch (e) { out.emailError = e.message; }
    }
    if (!process.env.TEAMS_WORKFLOW_URL && !process.env.REVIEW_DIGEST_FROM) out.warning = 'No channel configured (set TEAMS_WORKFLOW_URL and/or REVIEW_DIGEST_FROM + REVIEW_DIGEST_TO)';
    context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sent: true, ...out }) };
  } catch (e) {
    context.log.error('review-digest failed:', e.message);
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

// Celebrate a completed tech-debt item in the team channel — names of everyone
// who worked on it + a congrats. No percentages/breakdown, by request.

async function handleTechDebtCompleted(context, req) {
  try {
    const b = req.body || {};
    const title = String(b.title || '').slice(0, 200);
    if (!title) { context.res = { status: 400, body: JSON.stringify({ error: 'title required' }) }; return; }
    const contributors = [...new Set((Array.isArray(b.contributors) ? b.contributors : []).map(s => String(s).trim()).filter(Boolean))].slice(0, 50);
    const baseUrl = process.env.FEATHEREDGE_BASE_URL || '';
    const who = contributors.length ? contributors.join(', ') : 'the team';
    const heading = '🎉 Tech debt completed';
    const lead = `“${title}” is done — nice work!`;
    const thanks = `Thanks to ${who} for getting this across the line. 🙌`;
    const out = {};
    if (process.env.TEAMS_WORKFLOW_URL) {
      const card = {
        type: 'AdaptiveCard', $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', version: '1.4',
        body: [
          { type: 'TextBlock', size: 'Large', weight: 'Bolder', color: 'Good', text: heading },
          { type: 'TextBlock', wrap: true, text: lead },
          { type: 'TextBlock', wrap: true, text: thanks },
        ],
      };
      if (baseUrl) card.actions = [{ type: 'Action.OpenUrl', title: 'Open Work Queue', url: feDeepLink(baseUrl, 'myqueue') }];
      try { out.teams = await postTeams(process.env.TEAMS_WORKFLOW_URL, { type: 'message', attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', content: card }] }); }
      catch (e) { out.teamsError = e.message; }
    }
    if (process.env.REVIEW_DIGEST_FROM && process.env.REVIEW_DIGEST_TO) {
      try { out.email = await graphSendMail('🎉 ' + heading, buildEntityAlertHtml(heading, lead, [thanks], baseUrl, 'myqueue')); }
      catch (e) { out.emailError = e.message; }
    }
    if (!process.env.TEAMS_WORKFLOW_URL && !process.env.REVIEW_DIGEST_FROM) out.warning = 'No channel configured';
    context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sent: true, ...out }) };
  } catch (e) {
    context.log.error('techdebt-completed failed:', e.message);
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

/* ============================================================
   SERVER-SIDE IDENTITY AUTO-SYNC — fetch + merge + persist for the
   daily cron, mirroring the client merges. Fires new-addition alerts
   (new guests, new privileged role members) with no user present.
   One action per entity (?which=) so the cron can stagger them.
   ============================================================ */

async function handleTestAlert(context) {
  const baseUrl = process.env.FEATHEREDGE_BASE_URL || '';
  const route = 'vulnerabilities/vuln-sla';
  const title = '✅ FeatherEdge test alert';
  const lead = 'This is a test of the FeatherEdge alert channel — no action needed.';
  const lines = ['If you received this in Teams, the workflow URL is configured correctly.', 'Click “Review now” to confirm deep-links land on the right page.'];
  const result = { teams: {}, email: {} };
  if (process.env.TEAMS_WORKFLOW_URL) {
    try { await postTeams(process.env.TEAMS_WORKFLOW_URL, buildEntityAlertCard(title, lead, lines, baseUrl, route)); result.teams = { configured: true, sent: true }; }
    catch (e) { result.teams = { configured: true, error: e.message }; }
  } else result.teams = { configured: false };
  if (process.env.REVIEW_DIGEST_FROM && process.env.REVIEW_DIGEST_TO) {
    try { await graphSendMail('🔔 ' + title, buildEntityAlertHtml(title, lead, lines, baseUrl, route)); result.email = { configured: true, sent: true }; }
    catch (e) { result.email = { configured: true, error: e.message }; }
  } else result.email = { configured: false };
  context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(result) };
}

// Append cron-detected drift to the activity-log blob so the in-app Activity
// Log + notification bell reflect overnight changes too.

module.exports = { handleTechDebtNotify, handleMentionNotify, handleAzureRemovalReview, handleEntityAlert, handleReviewDigest, handleTechDebtCompleted, handleTestAlert,
  actions: {
    'azure-removal-review': { fn: handleAzureRemovalReview, method: 'POST', methodStringify: true },
    'test-alert': { fn: handleTestAlert },
    'review-digest': { fn: handleReviewDigest },
    'entity-alert': { fn: handleEntityAlert },
    'techdebt-notify': { fn: handleTechDebtNotify, method: 'POST' },
    'mention-notify': { fn: handleMentionNotify, method: 'POST' },
    'techdebt-completed': { fn: handleTechDebtCompleted, method: 'POST' }
  } };
