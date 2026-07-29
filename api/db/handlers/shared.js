const { CosmosClient } = require('@azure/cosmos');
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

let client = null;

let container = null;

let sharedContainer = null;


function getContainers() {
  if (!client) {
    const endpoint = process.env.COSMOS_ENDPOINT;
    const key = process.env.COSMOS_KEY;
    if (!endpoint || !key) return { error: 'Cosmos DB not configured' };
    client = new CosmosClient({ endpoint, key });
  }
  const dbName = process.env.COSMOS_DATABASE || 'citizendev';
  const containerName = process.env.COSMOS_CONTAINER;
  const sharedContainerName = process.env.COSMOS_SHARED_CONTAINER;
  if (!containerName) return { error: 'COSMOS_CONTAINER not set' };
  if (!container) container = client.database(dbName).container(containerName);
  if (sharedContainerName && !sharedContainer) {
    sharedContainer = client.database(dbName).container(sharedContainerName);
  }
  return { container, sharedContainer };
}

/* ============================================================
   HTTP HELPERS — curl via execFile (works in SWA managed functions
   where Node's https/fetch crash the runtime)
   ============================================================ */


function curlGet(url, headers, maxTimeSec = 30) {
  return new Promise((resolve, reject) => {
    const args = ['-s', '-S', '-g', '--globoff', '-w', '\n%{http_code}', '--max-time', String(maxTimeSec), url];
    for (const [k, v] of Object.entries(headers)) {
      args.push('-H', k + ': ' + v);
    }
    execFile('curl', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err && !stdout) {
        reject(new Error('curl exec failed: ' + (stderr || err.message)));
        return;
      }
      const lines = (stdout || '').trim().split('\n');
      const statusLine = lines.pop();
      const statusCode = parseInt(statusLine, 10);
      if (!statusCode || isNaN(statusCode)) {
        resolve({ status: 0, body: 'curl status invalid (statusLine=' + statusLine + ', stderr=' + (stderr || '') + ')' });
        return;
      }
      resolve({ status: statusCode, body: lines.join('\n') });
    });
  });
}


function curlPostForm(url, formBody, maxTimeSec = 30) {
  return new Promise((resolve, reject) => {
    const args = [
      '-s', '-S', '-w', '\n%{http_code}',
      '--max-time', String(maxTimeSec),
      '-X', 'POST',
      '-H', 'Content-Type: application/x-www-form-urlencoded',
      '-H', 'Accept: application/json',
      '--data', formBody,
      url
    ];
    execFile('curl', args, { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      // Differentiate curl-itself failure vs HTTP error response
      if (err && !stdout) {
        reject(new Error('curl exec failed: ' + (stderr || err.message)));
        return;
      }
      const lines = (stdout || '').trim().split('\n');
      const statusLine = lines.pop();
      const statusCode = parseInt(statusLine, 10);
      // If curl returned but status is 0 / not parseable, expose stderr
      if (!statusCode || isNaN(statusCode)) {
        resolve({ status: 0, body: 'curl status invalid (statusLine=' + statusLine + ', stderr=' + (stderr || '') + ')' });
        return;
      }
      resolve({ status: statusCode, body: lines.join('\n') });
    });
  });
}


function curlPostJson(url, jsonBody, authHeader, maxTimeSec = 30) {
  return new Promise((resolve, reject) => {
    const args = [
      '-s', '-S', '-w', '\n%{http_code}',
      '--max-time', String(maxTimeSec),
      '-X', 'POST',
      '-H', 'Content-Type: application/json',
      '-H', 'Accept: application/json',
      ...(authHeader ? ['-H', 'Authorization: ' + authHeader] : []),
      '--data', jsonBody,
      url,
    ];
    execFile('curl', args, { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err && !stdout) { reject(new Error('curl exec failed: ' + (stderr || err.message))); return; }
      const lines = (stdout || '').trim().split('\n');
      const statusLine = lines.pop();
      const statusCode = parseInt(statusLine, 10);
      if (!statusCode || isNaN(statusCode)) {
        resolve({ status: 0, body: 'curl status invalid (statusLine=' + statusLine + ', stderr=' + (stderr || '') + ')' });
        return;
      }
      resolve({ status: statusCode, body: lines.join('\n') });
    });
  });
}

// POST JSON with arbitrary headers (e.g. Tanium's 'session' API-token header,
// which isn't an Authorization bearer). execFile passes args directly (no shell)
// so header/body values need no escaping.

function curlPostJsonHeaders(url, jsonBody, headers, maxTimeSec = 30) {
  return new Promise((resolve, reject) => {
    const args = ['-s', '-S', '-w', '\n%{http_code}', '--max-time', String(maxTimeSec), '-X', 'POST', '--data', jsonBody];
    const h = { 'Content-Type': 'application/json', 'Accept': 'application/json', ...(headers || {}) };
    for (const [k, v] of Object.entries(h)) { args.push('-H', k + ': ' + v); }
    args.push(url);
    execFile('curl', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err && !stdout) { reject(new Error('curl exec failed: ' + (stderr || err.message))); return; }
      const lines = (stdout || '').trim().split('\n');
      const statusLine = lines.pop();
      const statusCode = parseInt(statusLine, 10);
      if (!statusCode || isNaN(statusCode)) { resolve({ status: 0, body: 'curl status invalid (stderr=' + (stderr || '') + ')' }); return; }
      resolve({ status: statusCode, body: lines.join('\n') });
    });
  });
}

// Multipart file upload — used for posting evidence CSVs to Vanta documents.

function curlUploadFile(url, filePath, mimeType, authHeader, maxTimeSec = 30) {
  return new Promise((resolve, reject) => {
    const args = [
      '-s', '-S', '-w', '\n%{http_code}',
      '--max-time', String(maxTimeSec),
      '-X', 'POST',
      '-H', 'Authorization: ' + authHeader,
      '-F', `file=@${filePath};type=${mimeType}`,
      url,
    ];
    execFile('curl', args, { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err && !stdout) { reject(new Error('curl exec failed: ' + (stderr || err.message))); return; }
      const lines = (stdout || '').trim().split('\n');
      const statusLine = lines.pop();
      const statusCode = parseInt(statusLine, 10);
      if (!statusCode || isNaN(statusCode)) {
        resolve({ status: 0, body: 'curl status invalid (statusLine=' + statusLine + ', stderr=' + (stderr || '') + ')' });
        return;
      }
      resolve({ status: statusCode, body: lines.join('\n') });
    });
  });
}

/* ============================================================
   AZURE AD TOKEN — service principal client credentials flow.
   Uses AZURE_TENANT_ID / AZURE_CLIENT_ID / AZURE_CLIENT_SECRET
   from SWA Application Settings. Token is cached across warm
   invocations to avoid re-issuing on every request.
   ============================================================ */


let cachedToken = null;

let cachedTokenExpiry = 0;


async function getArmToken() {
  const now = Date.now();
  if (cachedToken && now < cachedTokenExpiry - 60_000) return cachedToken;

  const tenantId = process.env.AZURE_TENANT_ID;
  const clientId = process.env.AZURE_CLIENT_ID;
  const clientSecret = process.env.AZURE_CLIENT_SECRET;
  if (!tenantId || !clientId || !clientSecret) {
    throw new Error('Service principal not configured (AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_CLIENT_SECRET)');
  }

  const url = `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`;
  const form =
    'grant_type=client_credentials' +
    '&client_id=' + encodeURIComponent(clientId) +
    '&client_secret=' + encodeURIComponent(clientSecret) +
    '&scope=' + encodeURIComponent('https://management.azure.com/.default');

  const res = await curlPostForm(url, form);
  if (res.status !== 200) {
    throw new Error('Token request failed: HTTP ' + res.status + ' ' + res.body.slice(0, 300));
  }
  let parsed;
  try { parsed = JSON.parse(res.body); }
  catch (e) { throw new Error('Token response was not JSON'); }
  if (!parsed.access_token) throw new Error('No access_token in response');

  cachedToken = parsed.access_token;
  cachedTokenExpiry = now + (parsed.expires_in || 3600) * 1000;
  return cachedToken;
}

/* ============================================================
   MICROSOFT GRAPH TOKEN — same service principal, different scope.
   Requires the app registration to have Group.Read.All and
   GroupMember.Read.All on Microsoft Graph (application permissions,
   admin-consented).
   ============================================================ */


let cachedGraphToken = null;

let cachedGraphTokenExpiry = 0;


async function getGraphToken() {
  const now = Date.now();
  if (cachedGraphToken && now < cachedGraphTokenExpiry - 60_000) return cachedGraphToken;

  const tenantId = process.env.AZURE_TENANT_ID;
  const clientId = process.env.AZURE_CLIENT_ID;
  const clientSecret = process.env.AZURE_CLIENT_SECRET;
  if (!tenantId || !clientId || !clientSecret) {
    throw new Error('Service principal not configured (AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_CLIENT_SECRET)');
  }

  const url = `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`;
  const form =
    'grant_type=client_credentials' +
    '&client_id=' + encodeURIComponent(clientId) +
    '&client_secret=' + encodeURIComponent(clientSecret) +
    '&scope=' + encodeURIComponent('https://graph.microsoft.com/.default');

  const res = await curlPostForm(url, form);
  if (res.status !== 200) {
    throw new Error('Graph token request failed: HTTP ' + res.status + ' ' + res.body.slice(0, 300));
  }
  let parsed;
  try { parsed = JSON.parse(res.body); }
  catch (e) { throw new Error('Graph token response was not JSON'); }
  if (!parsed.access_token) throw new Error('No access_token in Graph response');

  cachedGraphToken = parsed.access_token;
  cachedGraphTokenExpiry = now + (parsed.expires_in || 3600) * 1000;
  return cachedGraphToken;
}

/* ============================================================
   GRAPH GROUPS SYNC — fetch all security groups with owners
   and members via Microsoft Graph API.

   Required app registration permissions (application, admin-consented):
     Group.Read.All
     GroupMember.Read.All
     User.Read.All (to resolve member displayNames)

   Returns groups[], each with:
     groupId, displayName, description, mailNickname,
     groupTypes, securityEnabled, membershipRuleDescription,
     owners[], members[]
   ============================================================ */


const _sleep = ms => new Promise(r => setTimeout(r, ms));

// GET with bounded retry for transient failures — Graph throttling (429),
// gateway/5xx (500/502/503/504), and curl timeout/network (status 0). These are
// the conditions that previously caused a single hiccup to abort a whole list
// call and return partial data. Non-transient statuses (401/403/400/404) return
// immediately so the caller can throw a meaningful error.

async function curlGetRetry(url, headers, maxTimeSec = 40, attempts = 4) {
  let res;
  for (let i = 0; i < attempts; i++) {
    try { res = await curlGet(url, headers, maxTimeSec); }
    catch (e) { res = { status: 0, body: 'curl error: ' + (e && e.message || e) }; }
    const transient = res.status === 0 || res.status === 429 || res.status === 500 || res.status === 502 || res.status === 503 || res.status === 504;
    if (!transient || i === attempts - 1) return res;
    // Exponential backoff with jitter (0.5s, 1s, 2s, …, capped at 8s).
    await _sleep(Math.min(8000, 500 * Math.pow(2, i)) + Math.floor(Math.random() * 250));
  }
  return res;
}


async function graphGetAllPages(token, url) {
  const results = [];
  let nextUrl = url;
  let pages = 0;
  const maxPages = 200;
  while (nextUrl && pages < maxPages) {
    const res = await curlGetRetry(nextUrl, {
      'Authorization': 'Bearer ' + token,
      'Accept': 'application/json',
      'ConsistencyLevel': 'eventual'
    }, 40);
    if (res.status === 401) throw new Error('Graph 401 — token invalid or app permissions not consented');
    if (res.status === 403) throw new Error('Graph 403 — app lacks required permissions (Group.Read.All, GroupMember.Read.All, User.Read.All)');
    if (res.status !== 200) throw new Error(`Graph ${res.status}: ${res.body.slice(0, 300)}`);
    let payload;
    try { payload = JSON.parse(res.body); }
    catch (e) { throw new Error('Graph response not JSON'); }
    const value = payload.value || [];
    results.push(...value);
    nextUrl = payload['@odata.nextLink'] || null;
    pages++;
  }
  // Don't silently truncate: if there's still a nextLink, the result is partial.
  // Throwing here routes the run through the caller's incomplete-sync handling.
  if (nextUrl) throw new Error('Graph pagination exceeded ' + maxPages + ' pages — result truncated, treating as incomplete');
  return results;
}


function normalizePrincipal(p) {
  const type = p['@odata.type'] || '';
  let kind;
  if (type.includes('servicePrincipal')) kind = 'ServicePrincipal';
  else if (type.includes('device'))      kind = 'Device';
  else if (type.includes('group'))       kind = 'Group';
  else                                   kind = 'User';

  return {
    id: p.id,
    displayName: p.displayName || '(no name)',
    mail: p.mail || p.userPrincipalName || '',
    type: kind,
    // Device-specific fields (empty for users/SPs)
    operatingSystem: p.operatingSystem || '',
    operatingSystemVersion: p.operatingSystemVersion || '',
    deviceId: p.deviceId || '',
    trustType: p.trustType || ''
  };
}

function escapeHtml(s) {
  if (s == null) return '';
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

/* ============================================================
   AUTO-SYNC — server-side fetch + merge + persist. Designed to
   be invoked by a scheduled GitHub Actions cron, but works from
   SSO too. Replicates the same merge logic the frontend uses:
   match by (platform, ruleId); update technical fields on match
   while preserving owner/justification/compliance; add unmatched
   as Needs Review; flag missing as Stale.

   Body: ?action=auto-sync&source=azure|sentinelone|zscaler|all
   ============================================================ */


function genId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/* ============================================================
   AZURE RBAC — role assignment sync
   Uses the existing ARM service principal (management.azure.com scope).
   Pulls all role assignments per subscription, resolves role definition
   names, and normalises principal display names/types via ARM.

   Required env vars (reuses existing):
     AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_CLIENT_SECRET
     AZURE_NSG_SUBSCRIPTIONS  (reuses same comma-separated subscription list)

   Required ARM RBAC on the app registration / managed identity:
     Reader on each subscription (already needed for NSG sync)
   ============================================================ */


async function callClaude(prompt, maxTokens, modelOverride) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return { skipped: 'ANTHROPIC_API_KEY not set' };
  const model = modelOverride || process.env.VULN_AI_MODEL || 'claude-haiku-4-5-20251001';
  try {
    const res = await curlPostJsonHeaders('https://api.anthropic.com/v1/messages', JSON.stringify({ model, max_tokens: maxTokens || 700, messages: [{ role: 'user', content: prompt }] }), { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, 60);
    if (res.status !== 200) return { error: 'Claude ' + res.status + ': ' + (res.body || '').slice(0, 200) };
    const j = JSON.parse(res.body);
    return { model, text: (j.content || []).map(b => b.text || '').join('\n').trim() };
  } catch (e) { return { error: e.message }; }
}
// Multi-turn Claude call. `messages` is an array of {role:'user'|'assistant', content}.
// `system` is the system prompt string. Returns { model, text } | { error } | { skipped }.

async function callClaudeChat(system, messages, maxTokens, modelOverride) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return { skipped: 'ANTHROPIC_API_KEY not set' };
  const model = modelOverride || process.env.VULN_AI_MODEL || 'claude-haiku-4-5-20251001';
  const payload = { model, max_tokens: maxTokens || 800, messages };
  if (system) payload.system = system;
  try {
    const res = await curlPostJsonHeaders('https://api.anthropic.com/v1/messages', JSON.stringify(payload), { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, 60);
    if (res.status !== 200) return { error: 'Claude ' + res.status + ': ' + (res.body || '').slice(0, 200) };
    const j = JSON.parse(res.body);
    return { model, text: (j.content || []).map(b => b.text || '').join('\n').trim() };
  } catch (e) { return { error: e.message }; }
}

async function loadStore(target, id) {
  try {
    const { resource } = await target.item(id, id).read();
    return resource || null;
  } catch (e) {
    if (e.code === 404) return null;
    throw e;
  }
}

/* ============================================================
   REVIEW DIGEST — scheduled external alert (Teams + email) for
   privileged directory roles due / coming due. Cron-triggered.
   Cadence is env-driven (server can't read the UI's localStorage).
   ============================================================ */

function feDeepLink(baseUrl, route) { if (!baseUrl) return ''; const b = baseUrl.replace(/\/+$/, ''); return route ? `${b}#${route}` : b; }

function buildDigestCard(overdue, comingDue, baseUrl) {
  const body = [
    { type: 'TextBlock', size: 'Large', weight: 'Bolder', text: '🔔 Privileged Access Reviews' },
    { type: 'TextBlock', isSubtle: true, wrap: true, text: `${overdue.length} overdue · ${comingDue.length} coming due` }
  ];
  if (overdue.length) {
    body.push({ type: 'TextBlock', weight: 'Bolder', color: 'Attention', spacing: 'Medium', text: `⚠ Overdue (${overdue.length})` });
    body.push({ type: 'TextBlock', wrap: true, text: overdue.map(o => `• ${o.name} — ${o.label}`).join('\n') });
  }
  if (comingDue.length) {
    body.push({ type: 'TextBlock', weight: 'Bolder', color: 'Warning', spacing: 'Medium', text: `🕒 Coming due (${comingDue.length})` });
    body.push({ type: 'TextBlock', wrap: true, text: comingDue.map(o => `• ${o.name} — ${o.label}`).join('\n') });
  }
  const card = { type: 'AdaptiveCard', $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', version: '1.4', body };
  if (baseUrl) card.actions = [{ type: 'Action.OpenUrl', title: 'Open review', url: feDeepLink(baseUrl, 'identity/id-roles') }];
  return { type: 'message', attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', content: card }] };
}

function buildDigestHtml(overdue, comingDue, baseUrl) {
  const li = arr => arr.map(o => `<li>${escapeHtml(o.name)} — ${escapeHtml(o.label)}</li>`).join('');
  return `<div style="font-family:Segoe UI,Arial,sans-serif;">
    <h2>🔔 FeatherEdge — Privileged Access Reviews</h2>
    <p>${overdue.length} overdue · ${comingDue.length} coming due.</p>
    ${overdue.length ? `<h3 style="color:#b91c1c;">Overdue (${overdue.length})</h3><ul>${li(overdue)}</ul>` : ''}
    ${comingDue.length ? `<h3 style="color:#b45309;">Coming due (${comingDue.length})</h3><ul>${li(comingDue)}</ul>` : ''}
    ${baseUrl ? `<p><a href="${escapeHtml(feDeepLink(baseUrl, 'identity/id-roles'))}">Open FeatherEdge → Azure Roles</a></p>` : ''}
    <hr><p style="font-size:12px;color:#888;">Automated weekly digest from FeatherEdge.</p>
  </div>`;
}
// Generic senders, shared by the weekly digest and the urgent priv-role alert.

async function postTeams(url, payload) {
  const res = await curlPostJson(url, JSON.stringify(payload), '', 15);
  if (res.status < 200 || res.status >= 300) throw new Error(`Teams webhook ${res.status}: ${(res.body || '').slice(0, 200)}`);
  return { sent: true };
}

async function graphSendMail(subject, html, toOverride) {
  const from = process.env.REVIEW_DIGEST_FROM;
  const to = (Array.isArray(toOverride) && toOverride.length)
    ? toOverride.map(s => String(s).trim()).filter(Boolean)
    : (process.env.REVIEW_DIGEST_TO || '').split(/[;,]/).map(s => s.trim()).filter(Boolean);
  if (!from || !to.length) return { skipped: 'REVIEW_DIGEST_FROM/TO not set' };
  const token = await getGraphToken();
  const message = {
    message: { subject, body: { contentType: 'HTML', content: html }, toRecipients: to.map(a => ({ emailAddress: { address: a } })) },
    saveToSentItems: false
  };
  const res = await curlPostJson(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(from)}/sendMail`, JSON.stringify(message), 'Bearer ' + token, 20);
  if (res.status < 200 || res.status >= 300) throw new Error(`Graph sendMail ${res.status}: ${(res.body || '').slice(0, 300)}`);
  return { sent: true, recipients: to.length };
}

async function sendTeamsDigest(url, overdue, comingDue, baseUrl) {
  return postTeams(url, buildDigestCard(overdue, comingDue, baseUrl));
}

async function sendGraphDigest(overdue, comingDue, baseUrl) {
  return graphSendMail(`FeatherEdge: ${overdue.length} privileged role review(s) overdue, ${comingDue.length} coming due`, buildDigestHtml(overdue, comingDue, baseUrl));
}

// --- Urgent: a new member was added to a privileged role between syncs ---

function buildEntityAlertCard(title, lead, lines, baseUrl, route) {
  const body = [
    { type: 'TextBlock', size: 'Large', weight: 'Bolder', color: 'Attention', text: title },
    { type: 'TextBlock', wrap: true, text: lead }
  ];
  if (lines && lines.length) body.push({ type: 'TextBlock', wrap: true, text: lines.map(l => '• ' + l).join('\n') });
  const card = { type: 'AdaptiveCard', $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', version: '1.4', body };
  if (baseUrl) card.actions = [{ type: 'Action.OpenUrl', title: 'Review now', url: feDeepLink(baseUrl, route) }];
  return { type: 'message', attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', content: card }] };
}

function buildEntityAlertHtml(title, lead, lines, baseUrl, route) {
  return `<div style="font-family:Segoe UI,Arial,sans-serif;"><h2 style="color:#b91c1c;">${escapeHtml(title)}</h2><p>${escapeHtml(lead)}</p>${lines && lines.length ? `<ul>${lines.map(l => '<li>' + escapeHtml(l) + '</li>').join('')}</ul>` : ''}${baseUrl ? `<p><a href="${escapeHtml(feDeepLink(baseUrl, route))}">Open FeatherEdge</a></p>` : ''}<hr><p style="font-size:12px;color:#888;">Automated alert from FeatherEdge.</p></div>`;
}

async function _sendEntityAlert(title, lead, lines, route) {
  const baseUrl = process.env.FEATHEREDGE_BASE_URL || '';
  try { if (process.env.TEAMS_WORKFLOW_URL) await postTeams(process.env.TEAMS_WORKFLOW_URL, buildEntityAlertCard(title, lead, lines, baseUrl, route)); } catch (e) { /* non-fatal */ }
  try { if (process.env.REVIEW_DIGEST_FROM && process.env.REVIEW_DIGEST_TO) await graphSendMail('🔔 ' + title, buildEntityAlertHtml(title, lead, lines, baseUrl, route)); } catch (e) { /* non-fatal */ }
}

// Celebrate a meaningful (>=10%) day-over-day drop in OPEN vulnerabilities.
// Compares the current open count to the most recent prior-DAY posture snapshot;
// fires at most once per day (store.lastCelebratedDate). Returns the drop details
// or null. Caller guards on a complete run so a partial fetch can't fake a drop.

async function recordDriftServer(container, product, entityType, events) {
  if (!events || !events.length) return;
  try {
    const log = (await loadStore(container, 'activity-log')) || { id: 'activity-log', events: [] };
    log.id = 'activity-log'; log.events = log.events || [];
    const now = new Date().toISOString();
    let i = 0;
    for (const e of events) {
      const verb = e.kind === 'added' ? 'added' : e.kind === 'removed' ? 'removed' : 'changed';
      log.events.push({ id: now + '-' + (i++) + Math.random().toString(36).slice(2, 6), ts: now, actor: 'cron', product, action: `Drift — ${entityType} ${verb}`, severity: e.severity || 'info', entityType, entityId: '', entityName: e.name || '—', detail: e.detail || '' });
    }
    if (log.events.length > 2000) log.events = log.events.slice(-2000);
    await container.items.upsert(log);
  } catch (e) { /* non-fatal */ }
}
// Record an incomplete-sync notice to the activity log so a deferred run is
// observable (and so the UI can surface why removals/alerts were held back).

async function logSyncIncompleteServer(container, product, label, errors) {
  try {
    const log = (await loadStore(container, 'activity-log')) || { id: 'activity-log', events: [] };
    log.id = 'activity-log'; log.events = log.events || [];
    const now = new Date().toISOString();
    log.events.push({
      id: now + '-' + Math.random().toString(36).slice(2, 7), ts: now, actor: 'cron', product,
      action: 'Sync incomplete — destructive changes deferred', severity: 'medium', entityType: 'Sync', entityId: '', entityName: label,
      detail: (errors || []).slice(0, 5).map(e => (e && e.error) ? e.error : String(e)).join(' | ')
    });
    if (log.events.length > 2000) log.events = log.events.slice(-2000);
    await container.items.upsert(log);
  } catch (e) { /* non-fatal */ }
}

// Added/removed diff by key (server twin of the client detectDrift).

function diffServer(prevList, incList, keyFn, nameFn, sevFn) {
  const events = [];
  const pm = new Map((prevList || []).map(e => [keyFn(e), e]));
  const im = new Map((incList || []).map(e => [keyFn(e), e]));
  for (const [k, inc] of im) if (!pm.has(k)) events.push({ kind: 'added', name: nameFn(inc), severity: sevFn ? sevFn('added', inc) : 'info' });
  for (const [k, ex] of pm) if (!im.has(k)) events.push({ kind: 'removed', name: nameFn(ex), severity: sevFn ? sevFn('removed', ex) : 'warning' });
  return events;
}


function csvEsc(val) {
  if (val == null) return '';
  const s = String(val);
  return (s.includes(',') || s.includes('"') || s.includes('\n'))
    ? '"' + s.replace(/"/g, '""') + '"'
    : s;
}


module.exports = { getContainers, curlGet, curlPostForm, curlPostJson, curlPostJsonHeaders, curlUploadFile, getArmToken, getGraphToken, _sleep, curlGetRetry, graphGetAllPages, normalizePrincipal, escapeHtml, genId, loadStore, callClaude, callClaudeChat, feDeepLink, buildDigestCard, buildDigestHtml, postTeams, graphSendMail, sendTeamsDigest, sendGraphDigest, buildEntityAlertCard, buildEntityAlertHtml, _sendEntityAlert, recordDriftServer, logSyncIncompleteServer, diffServer, csvEsc };
