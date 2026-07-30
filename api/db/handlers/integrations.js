const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { getContainers, curlGet, curlGetRetry, curlPostJson, curlUploadFile, escapeHtml, loadStore } = require('./shared');
const { generateFirewallCsv } = require('./firewall');
const { loadIdentity, generateAzureRolesCsv, generateSecurityGroupsCsv, generateExternalAccessCsv, generateAppRegistrationsCsv } = require('./identity');
const { generateDlpPoliciesCsv } = require('./dlp');
const { loadVulnStore, generateVulnerabilitiesCsv } = require('./vulnerabilities');

function fsCurlPostJson(url, jsonBody, basicAuthHeader, maxTimeSec = 30) {
  return new Promise((resolve, reject) => {
    const args = [
      '-s', '-S', '-w', '\n%{http_code}',
      '--max-time', String(maxTimeSec),
      '-X', 'POST',
      '-H', 'Content-Type: application/json',
      '-H', 'Accept: application/json',
      '-H', 'Authorization: ' + basicAuthHeader,
      '--data', jsonBody,
      url
    ];
    execFile('curl', args, { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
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

// Map our Risk strings to FreshService's risk enum
// FreshService: 1=Low, 2=Medium, 3=High, 4=Very High

function fsRiskCode(risk) {
  switch ((risk || '').toLowerCase()) {
    case 'low': return 1;
    case 'medium': return 2;
    case 'high': return 3;
    case 'critical': return 4;
    default: return 1;
  }
}

// FreshService impact enum: 1=Low, 2=Medium, 3=High
// Default to Medium since firewall changes typically touch shared infrastructure

function fsImpactCode(risk) {
  switch ((risk || '').toLowerCase()) {
    case 'low': return 1;
    case 'medium': return 2;
    case 'high': return 3;
    case 'critical': return 3;
    default: return 2;
  }
}

// FreshService priority enum: 1=Low, 2=Medium, 3=High, 4=Urgent

function fsPriorityCode(risk) {
  switch ((risk || '').toLowerCase()) {
    case 'low': return 1;
    case 'medium': return 2;
    case 'high': return 3;
    case 'critical': return 4;
    default: return 2;
  }
}


async function handleFreshServiceSubmit(context, req) {
  const domain = process.env.FRESHSERVICE_DOMAIN;
  const apiKey = process.env.FRESHSERVICE_API_KEY;
  if (!domain || !apiKey) {
    context.res = { status: 500, body: { error: 'FreshService not configured (FRESHSERVICE_DOMAIN, FRESHSERVICE_API_KEY required)' } };
    return;
  }

  const cr = req.body || {};
  if (!cr.ruleIds || !cr.changeType) {
    context.res = { status: 400, body: { error: 'ruleIds and changeType are required in the request body' } };
    return;
  }

  // Build the description payload — combines the user-entered description with
  // rollback plan and notes, so the change manager has everything in one view.
  const descriptionParts = [];
  descriptionParts.push(`<p><strong>FeatherEdge CR:</strong> ${cr.crNumber || '(unassigned)'}</p>`);
  descriptionParts.push(`<p><strong>Platform:</strong> ${cr.platform || 'Unknown'}</p>`);
  descriptionParts.push(`<p><strong>Affected Rule(s):</strong> ${cr.ruleIds}</p>`);
  descriptionParts.push(`<p><strong>Change Type:</strong> ${cr.changeType}</p>`);
  if (cr.description) descriptionParts.push(`<p><strong>Description / Scope:</strong><br>${escapeHtml(cr.description).replace(/\n/g, '<br>')}</p>`);
  if (cr.rollback)    descriptionParts.push(`<p><strong>Rollback Plan:</strong><br>${escapeHtml(cr.rollback).replace(/\n/g, '<br>')}</p>`);
  if (cr.notes)       descriptionParts.push(`<p><strong>Notes:</strong><br>${escapeHtml(cr.notes).replace(/\n/g, '<br>')}</p>`);
  descriptionParts.push(`<p><em>Submitted from FeatherEdge audit app.</em></p>`);
  const description = descriptionParts.join('\n');

  let subject = `[FeatherEdge ${cr.crNumber || ''}] ${cr.changeType} on ${cr.platform || 'firewall'} — ${cr.ruleIds}`.trim();
  // FreshService subject is capped at 255 chars
  if (subject.length > 255) subject = subject.slice(0, 252) + '...';

  // --- Required-field handling --------------------------------------------

  // 1) Planned dates: if user provided a scheduled date use it, otherwise
  //    default to 7 days from now at 09:00 UTC, 4-hour window (ends 13:00).
  let plannedStart, plannedEnd;
  if (cr.scheduled) {
    try {
      const startDate = new Date(cr.scheduled + 'T09:00:00Z');
      if (!isNaN(startDate.getTime())) {
        plannedStart = startDate;
        plannedEnd = new Date(startDate.getTime() + 4 * 60 * 60 * 1000);
      }
    } catch (e) { /* fall through to default */ }
  }
  if (!plannedStart) {
    plannedStart = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    plannedStart.setUTCHours(9, 0, 0, 0);
    plannedEnd = new Date(plannedStart.getTime() + 4 * 60 * 60 * 1000);
  }

  // 2) group_id: HH-tenant requires a positive integer. Sourced from env.
  const groupIdRaw = process.env.FRESHSERVICE_GROUP_ID;
  const groupId = groupIdRaw ? parseInt(groupIdRaw, 10) : null;

  // 3) lf_impacted_service: HH custom field, asset ID of an IT Service in CMDB.
  //    Mapped per-platform so the right service shows on the ticket.
  function resolveImpactedService(platform) {
    const p = (platform || '').toLowerCase();
    if (p.includes('azure') && process.env.FRESHSERVICE_IMPACTED_AZURE) return parseInt(process.env.FRESHSERVICE_IMPACTED_AZURE, 10);
    if (p.includes('sentinel') && process.env.FRESHSERVICE_IMPACTED_SENTINELONE) return parseInt(process.env.FRESHSERVICE_IMPACTED_SENTINELONE, 10);
    if (p.includes('zscaler') && process.env.FRESHSERVICE_IMPACTED_ZSCALER) return parseInt(process.env.FRESHSERVICE_IMPACTED_ZSCALER, 10);
    if (process.env.FRESHSERVICE_IMPACTED_DEFAULT) return parseInt(process.env.FRESHSERVICE_IMPACTED_DEFAULT, 10);
    return null;
  }
  const impactedService = resolveImpactedService(cr.platform);

  // FreshService /api/v2/changes payload
  const change = {
    subject,
    description,
    status: 1,                                   // Open
    priority: fsPriorityCode(cr.risk),
    risk: fsRiskCode(cr.risk),
    impact: fsImpactCode(cr.risk),
    change_type: 2, // Standard — per policy default
    planned_start_date: plannedStart.toISOString(),
    planned_end_date: plannedEnd.toISOString()
  };
  if (groupId && !isNaN(groupId)) change.group_id = groupId;

  // 4) Custom fields: lf_impacted_service (mapped per-platform) and
  //    communication_needed (yes/no string). FreshService accumulates
  //    all tenant-required custom fields under change.custom_fields.
  const customFields = {};
  if (impactedService && !isNaN(impactedService)) {
    customFields.lf_impacted_service = impactedService;
  }
  customFields.communication_needed = process.env.FRESHSERVICE_COMMUNICATION_NEEDED || 'No';
  // effort_grading: tenant requires one of:
  //   'Major (40 - 100 Hours)' | 'Minor (< 40 Hours)' | 'Project (> 100 Hours)'
  // Firewall changes are almost always Minor.
  customFields.effort_grading = process.env.FRESHSERVICE_EFFORT_GRADING || 'Minor (< 40 Hours)';
  // risk_category: tenant field, observed null on existing changes (optional).
  // Skipped unless explicitly set via env, since we don't know the valid values.
  if (process.env.FRESHSERVICE_RISK_CATEGORY) {
    customFields.risk_category = process.env.FRESHSERVICE_RISK_CATEGORY;
  }
  if (Object.keys(customFields).length) change.custom_fields = customFields;

  // Requester email: required by HH tenant. Priority order:
  //   1. cr.requesterEmail sent by the frontend (the logged-in user)
  //   2. FRESHSERVICE_REQUESTER_EMAIL env var (fallback for shared/headless use)
  //   3. Omit — FreshService will reject the request and tell us
  const requesterEmail = cr.requesterEmail || process.env.FRESHSERVICE_REQUESTER_EMAIL;
  if (requesterEmail) change.email = requesterEmail;

  const payload = { change };

  const url = `https://${domain}/api/v2/changes`;
  const basicAuth = 'Basic ' + Buffer.from(apiKey + ':X').toString('base64');

  try {
    const res = await fsCurlPostJson(url, JSON.stringify(payload), basicAuth);
    if (res.status === 401) throw new Error(`FreshService 401 — API key rejected. Body: ${(res.body || '').slice(0, 300)}`);
    if (res.status === 403) throw new Error(`FreshService 403 — service agent lacks Change Create permission. Body: ${(res.body || '').slice(0, 300)}`);
    if (res.status === 429) throw new Error(`FreshService 429 — rate limit hit. Retry-After: ${res.body.slice(0, 100)}`);
    if (res.status < 200 || res.status >= 300) {
      // Surface the full body for debugging — FreshService is verbose with field-level errors
      const bodyPreview = res.body ? res.body.slice(0, 1500) : '(empty body)';
      throw new Error(`FreshService ${res.status}: ${bodyPreview}`);
    }
    let parsed;
    try { parsed = JSON.parse(res.body); }
    catch (e) { throw new Error('FreshService response not JSON: ' + (res.body || '').slice(0, 200)); }

    const created = parsed.change || parsed;
    const ticketUrl = `https://${domain}/a/changes/${created.id || ''}`;
    context.res = {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: {
        id: created.id,
        displayId: created.display_id || created.id,
        url: ticketUrl,
        subject: created.subject,
        status: created.status,
        createdAt: created.created_at || new Date().toISOString()
      }
    };
  } catch (e) {
    context.log.error('FreshService submit failed:', e.message);
    context.res = { status: 500, body: { error: 'FreshService submit failed: ' + e.message } };
  }
}

// Create a FreshService incident ticket from an audit finding (remediation loop).
// Body: { findingId, findingLabel, subject, description, risk, product, entity, entityLabel, dueDate, members, requesterEmail, ccEmails, assigneeEmail, assigneeFallbackEmail }
// assigneeEmail is looked up against FreshService agents and set as the ticket's responder (Agent field);
// if no agent matches, assigneeFallbackEmail is tried instead; ticket stays unassigned if neither matches.
// findingLabel/entityLabel override the "Finding"/"Subject" header labels (default when omitted).
// FreshService priority enum: 1=Low, 2=Medium, 3=High, 4=Urgent.

async function handleFreshServiceTicket(context, req) {
  const domain = process.env.FRESHSERVICE_DOMAIN;
  const apiKey = process.env.FRESHSERVICE_API_KEY;
  if (!domain || !apiKey) {
    context.res = { status: 500, body: { error: 'FreshService not configured (FRESHSERVICE_DOMAIN, FRESHSERVICE_API_KEY required)' } };
    return;
  }
  const f = req.body || {};
  const requesterEmail = f.requesterEmail || process.env.FRESHSERVICE_REQUESTER_EMAIL;
  if (!requesterEmail) {
    context.res = { status: 400, body: { error: 'requesterEmail required (or set FRESHSERVICE_REQUESTER_EMAIL)' } };
    return;
  }
  // KEV-exploited vulns are urgent regardless of base severity.
  const priority = (f.kev && f.kev.requiredAction) ? 4 : (fsRiskCode(f.risk) >= 4 ? 4 : (fsRiskCode(f.risk) || 1));
  const subject = (f.subject || `${f.product || 'Audit'} finding ${f.findingId || ''}`).slice(0, 240);
  const descParts = [];
  if (f.entity) descParts.push(`<b>${escapeHtml(f.entityLabel || 'Subject')}:</b> ${escapeHtml(f.entity)}`);
  if (f.findingId) descParts.push(`<b>${escapeHtml(f.findingLabel || 'Finding')}:</b> ${escapeHtml(f.findingId)}`);
  if (f.product) descParts.push(`<b>Product:</b> ${escapeHtml(f.product)}`);
  if (f.risk) descParts.push(`<b>Risk:</b> ${escapeHtml(f.risk)}`);
  if (f.description) descParts.push(`<br>${escapeHtml(f.description).replace(/\n/g, '<br>')}`);
  if (f.kev && f.kev.requiredAction) descParts.push(`<br><b>⚠ CISA KEV — actively exploited${f.kev.ransomware && String(f.kev.ransomware).toLowerCase() === 'known' ? ' (known ransomware use)' : ''}.</b> Required action: ${escapeHtml(String(f.kev.requiredAction))}${f.kev.dueDate ? ` (due ${escapeHtml(String(f.kev.dueDate))})` : ''}`);
  if (f.dueDate) descParts.push(`<br><b>Due date:</b> ${escapeHtml(String(f.dueDate))}`);
  if (Array.isArray(f.members) && f.members.length) {
    descParts.push(`<br><b>Members:</b><br>${f.members.map(m => escapeHtml(String(m))).join('<br>')}`);
  }
  if (f.recommendation) descParts.push(`<br><b>Recommended remediation:</b><br>${escapeHtml(f.recommendation).replace(/\n/g, '<br>')}`);
  if (Array.isArray(f.mitigationRefs) && f.mitigationRefs.length) {
    descParts.push(`<br><b>Remediation references:</b><br>${f.mitigationRefs.map(r => `${escapeHtml(String(r.type || 'ref'))}: <a href="${escapeHtml(String(r.url))}">${escapeHtml(String(r.url))}</a>`).join('<br>')}`);
  }
  if (Array.isArray(f.products) && f.products.length) descParts.push(`<br><b>Detected product(s):</b> ${f.products.map(p => escapeHtml(String(p))).join(', ')}`);
  if (f.reference) descParts.push(`<br><b>Reference:</b> <a href="${escapeHtml(String(f.reference))}">${escapeHtml(String(f.reference))}</a>`);
  if (Array.isArray(f.hosts) && f.hosts.length) {
    const total = f.hostsTotal || f.hosts.length;
    const label = total > f.hosts.length ? `showing ${f.hosts.length} of ${total}` : String(total);
    descParts.push(`<br><b>Affected endpoints (${label}):</b><br>${f.hosts.map(h => escapeHtml(String(h))).join('<br>')}`);
  }
  if (Array.isArray(f.notes) && f.notes.length) {
    descParts.push(`<br><b>Notes:</b><br>${f.notes.map(n => `<i>${escapeHtml(String(n.by || 'unknown'))} · ${escapeHtml(String(n.at || ''))}</i>: ${escapeHtml(String(n.text || ''))}`).join('<br>')}`);
  }
  descParts.push('<br><br><i>Raised from FeatherEdge security audit.</i>');

  const ticket = {
    subject,
    description: descParts.join('<br>'),
    email: requesterEmail,
    priority,
    status: 2, // Open
    tags: ['featheredge', 'security-finding']
  };
  const groupIdRaw = process.env.FRESHSERVICE_GROUP_ID;
  if (groupIdRaw && parseInt(groupIdRaw, 10)) ticket.group_id = parseInt(groupIdRaw, 10);
  if (Array.isArray(f.ccEmails) && f.ccEmails.length) ticket.cc_emails = f.ccEmails;

  const basicAuth = 'Basic ' + Buffer.from(apiKey + ':X').toString('base64');
  const lookupAgentId = async (email) => {
    if (!email) return null;
    try {
      const agentRes = await curlGet(
        `https://${domain}/api/v2/agents?email=${encodeURIComponent(email)}`,
        { Authorization: basicAuth, Accept: 'application/json' },
        20
      );
      if (agentRes.status >= 200 && agentRes.status < 300) {
        const agent = (JSON.parse(agentRes.body).agents || [])[0];
        return (agent && agent.id) || null;
      }
      context.log.warn(`FreshService agent lookup for ${email} failed (${agentRes.status}): ${(agentRes.body || '').slice(0, 200)}`);
    } catch (e) {
      context.log.warn('FreshService agent lookup failed: ' + e.message);
    }
    return null;
  };
  if (f.assigneeEmail || f.assigneeFallbackEmail) {
    const agentId = (await lookupAgentId(f.assigneeEmail)) || (await lookupAgentId(f.assigneeFallbackEmail));
    if (agentId) ticket.responder_id = agentId;
    else context.log.warn(`FreshService: no agent found for ${f.assigneeEmail || '(none)'} or fallback ${f.assigneeFallbackEmail || '(none)'}, leaving ticket unassigned`);
  }

  const url = `https://${domain}/api/v2/tickets`;
  try {
    const res = await fsCurlPostJson(url, JSON.stringify(ticket), basicAuth);
    if (res.status === 401) throw new Error(`FreshService 401 — API key rejected. Body: ${(res.body || '').slice(0, 300)}`);
    if (res.status === 403) throw new Error(`FreshService 403 — agent lacks Ticket Create permission. Body: ${(res.body || '').slice(0, 300)}`);
    if (res.status < 200 || res.status >= 300) throw new Error(`FreshService ${res.status}: ${(res.body || '(empty)').slice(0, 1200)}`);
    let parsed;
    try { parsed = JSON.parse(res.body); }
    catch (e) { throw new Error('FreshService response not JSON: ' + (res.body || '').slice(0, 200)); }
    const created = parsed.ticket || parsed;
    context.res = {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: {
        id: created.id,
        displayId: created.id,
        url: `https://${domain}/a/tickets/${created.id || ''}`,
        status: created.status,
        createdAt: created.created_at || new Date().toISOString()
      }
    };
  } catch (e) {
    context.log.error('FreshService ticket failed:', e.message);
    context.res = { status: 500, body: { error: 'FreshService ticket failed: ' + e.message } };
  }
}

// Lightweight HTML escape — keeps user-entered text safe in the rich-text description

async function handleFsTicketStatus(context, req) {
  const domain = process.env.FRESHSERVICE_DOMAIN, apiKey = process.env.FRESHSERVICE_API_KEY;
  if (!domain || !apiKey) { context.res = { status: 500, body: JSON.stringify({ error: 'FreshService not configured' }) }; return; }
  const id = String(req.query.id || '').replace(/[^0-9]/g, '');
  if (!id) { context.res = { status: 400, body: JSON.stringify({ error: 'id required' }) }; return; }
  try {
    const basic = 'Basic ' + Buffer.from(apiKey + ':X').toString('base64');
    const res = await curlGet(`https://${domain}/api/v2/tickets/${id}`, { 'Authorization': basic, 'Accept': 'application/json' }, 30);
    if (res.status === 404) { context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, deleted: true }) }; return; }
    if (res.status < 200 || res.status >= 300) throw new Error('FreshService ' + res.status + ': ' + (res.body || '').slice(0, 200));
    const t = (JSON.parse(res.body).ticket) || {};
    const map = { 2: 'Open', 3: 'Pending', 4: 'Resolved', 5: 'Closed' };
    context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, status: t.status, statusLabel: map[t.status] || String(t.status || ''), closed: t.status >= 4 }) };
  } catch (e) { context.res = { status: 500, body: JSON.stringify({ error: e.message }) }; }
}


let cachedVantaToken = null;

let cachedVantaTokenExpiry = 0;


async function getVantaToken() {
  const now = Date.now();
  if (cachedVantaToken && now < cachedVantaTokenExpiry - 60_000) return cachedVantaToken;

  const clientId     = process.env.VANTA_CLIENT_ID;
  const clientSecret = process.env.VANTA_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error('VANTA_CLIENT_ID and VANTA_CLIENT_SECRET are required');

  // Credentials are passed in the JSON body — no Authorization header on the token request.
  const body = JSON.stringify({
    grant_type:    'client_credentials',
    client_id:     clientId,
    client_secret: clientSecret,
    scope:         'vanta-api.all:read vanta-api.documents:upload',
  });
  const res = await curlPostJson('https://api.vanta.com/oauth/token', body, '', 15);
  if (res.status !== 200) throw new Error(`Vanta token request failed: HTTP ${res.status} — ${res.body.slice(0, 300)}`);
  let parsed;
  try { parsed = JSON.parse(res.body); } catch (e) { throw new Error('Vanta token response not JSON'); }
  if (!parsed.access_token) throw new Error('No access_token in Vanta token response');

  cachedVantaToken = parsed.access_token;
  cachedVantaTokenExpiry = now + (parsed.expires_in || 3600) * 1000;
  return cachedVantaToken;
}

/* Read-only discovery probe for Vanta RISK data. Pulls the risk register
   (/v1/risk-scenarios, paginated) + a page of control tests (/v1/tests) and
   returns a summary of what's available in this tenant so we can design the
   exec-dashboard risk feed against real data. Persists nothing. The level
   buckets are a PROVISIONAL mapping of likelihood×impact — confirm vs Vanta UI. */

function _vantaScoreLevel(s) {
  if (s == null) return null;
  if (s <= 4) return 'Very low';
  if (s <= 9) return 'Low';
  if (s <= 12) return 'Med';
  if (s <= 16) return 'High';
  return 'Critical';
}
function _vantaNormScenario(sc) {
  const inh = sc.likelihood != null && sc.impact != null ? sc.likelihood * sc.impact : null;
  const rl = sc.residualLikelihood != null ? sc.residualLikelihood : sc.likelihood;
  const ri = sc.residualImpact != null ? sc.residualImpact : sc.impact;
  const res = rl != null && ri != null ? rl * ri : null;
  return {
    riskId: sc.riskId, title: sc.description,
    likelihood: sc.likelihood, impact: sc.impact, inherentScore: inh, inherentLevel: _vantaScoreLevel(inh),
    residualLikelihood: sc.residualLikelihood, residualImpact: sc.residualImpact, residualScore: res, residualLevel: _vantaScoreLevel(res),
    treatment: sc.treatment, owner: sc.owner, reviewStatus: sc.reviewStatus, type: sc.type, archived: sc.isArchived, categories: sc.categories,
  };
}

async function handleVantaRiskProbe(context, req) {
  try {
    const token = await getVantaToken();
    const hdr = { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' };
    // Risk register — paginate up to 5 pages (500 scenarios).
    const scenarios = [];
    let cursor = '', pages = 0;
    while (pages < 5) {
      const url = 'https://api.vanta.com/v1/risk-scenarios?pageSize=100' + (cursor ? '&pageCursor=' + encodeURIComponent(cursor) : '');
      const res = await curlGet(url, hdr, 20);
      if (res.status !== 200) {
        context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ok: false, stage: 'risk-scenarios', httpStatus: res.status, body: String(res.body).slice(0, 500) }) };
        return;
      }
      let parsed; try { parsed = JSON.parse(res.body); } catch { parsed = {}; }
      const data = (parsed && parsed.results && parsed.results.data) || [];
      scenarios.push(...data);
      const pi = (parsed && parsed.results && parsed.results.pageInfo) || {};
      pages++;
      if (!pi.hasNextPage || !pi.endCursor) break;
      cursor = pi.endCursor;
    }
    const active = scenarios.filter(s => !s.isArchived).map(_vantaNormScenario);
    const distBy = (key) => active.reduce((m, s) => { const k = s[key] || '—'; m[k] = (m[k] || 0) + 1; return m; }, {});
    const levelDist = (key) => active.reduce((m, s) => { const k = s[key] || 'unscored'; m[k] = (m[k] || 0) + 1; return m; }, {});
    const scored = active.filter(s => s.residualScore != null);
    const avgResidual = scored.length ? +(scored.reduce((a, s) => a + s.residualScore, 0) / scored.length).toFixed(1) : null;
    const maxResidual = scored.reduce((mx, s) => (s.residualScore > mx ? s.residualScore : mx), 0);

    // Control tests — one page, for a compliance-posture snapshot.
    let tests = null;
    try {
      const tr = await curlGet('https://api.vanta.com/v1/tests?pageSize=100', hdr, 20);
      if (tr.status === 200) {
        const tp = JSON.parse(tr.body); const td = (tp && tp.results && tp.results.data) || [];
        const byStatus = td.reduce((m, t) => { const k = t.status || t.outcome || t.latestFlipStatus || '—'; m[k] = (m[k] || 0) + 1; return m; }, {});
        tests = { sampleCount: td.length, hasNextPage: !!(tp && tp.results && tp.results.pageInfo && tp.results.pageInfo.hasNextPage), byStatus, sampleFields: td[0] ? Object.keys(td[0]) : [] };
      } else tests = { error: 'HTTP ' + tr.status };
    } catch (e) { tests = { error: e.message }; }

    context.res = {
      status: 200, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ok: true,
        note: 'Read-only probe; persists nothing. Level buckets (Very low/Low/Med/High/Critical) are a PROVISIONAL mapping of likelihood×impact (1-25) — confirm against the Vanta UI. residual* falls back to inherent when residual is unset.',
        riskScenarios: { total: scenarios.length, active: active.length, archived: scenarios.length - active.length, pagesRead: pages },
        inherentLevelDist: levelDist('inherentLevel'),
        residualLevelDist: levelDist('residualLevel'),
        byTreatment: distBy('treatment'), byReviewStatus: distBy('reviewStatus'), byType: distBy('type'),
        avgResidualScore: avgResidual, maxResidualScore: maxResidual,
        samples: active.slice(0, 8),
        tests,
      }),
    };
  } catch (e) {
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

/* Fetch every page of a Vanta list endpoint (results.data + pageInfo cursor). */
async function _vantaPageAll(path, hdr, cap = 10) {
  const out = [];
  let cursor = '', pages = 0;
  while (pages < cap) {
    const url = 'https://api.vanta.com/v1' + path + '?pageSize=100' + (cursor ? '&pageCursor=' + encodeURIComponent(cursor) : '');
    const res = await curlGetRetry(url, hdr, 30, 6); // retry 429/5xx with backoff — Vanta rate-limits hard
    if (res.status !== 200) throw new Error('Vanta ' + path + ' HTTP ' + res.status + ' — ' + String(res.body).slice(0, 200));
    let parsed; try { parsed = JSON.parse(res.body); } catch { parsed = {}; }
    out.push(...((parsed && parsed.results && parsed.results.data) || []));
    const pi = (parsed && parsed.results && parsed.results.pageInfo) || {};
    pages++;
    if (!pi.hasNextPage || !pi.endCursor) break;
    cursor = pi.endCursor;
  }
  return out;
}

// Bounded-concurrency map — used to fetch many controls' tests without firing
// hundreds of requests at once (Vanta rate limits) or serializing (timeout).
async function _mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  async function worker() {
    while (i < items.length) { const idx = i++; out[idx] = await fn(items[idx], idx); }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// Roll a control's tests into one status. Excludes DEACTIVATED / NOT_APPLICABLE.
// failing = any NEEDS_ATTENTION|INVALID; in-progress = any IN_PROGRESS; passing =
// all remaining OK; no-tests = nothing active. Returns { status, testsPassing, testsTotal }.
function _controlStatus(tests) {
  const st = t => t.status || t.outcome || t.latestFlipStatus || ''; // same accessor as the /tests rollup
  const active = (tests || []).filter(t => { const s = st(t); return s !== 'DEACTIVATED' && s !== 'NOT_APPLICABLE'; });
  const passing = active.filter(t => st(t) === 'OK').length;
  const total = active.length;
  const failing = active.some(t => { const s = st(t); return s === 'NEEDS_ATTENTION' || s === 'INVALID'; });
  // passing only when every active test is OK; anything else non-failing (IN_PROGRESS
  // or an unhandled status) is "in-progress" rather than optimistically "passing".
  const status = total === 0 ? 'no-tests' : failing ? 'failing' : passing === total ? 'passing' : 'in-progress';
  return { status, testsPassing: passing, testsTotal: total };
}

/* Daily Vanta sync: pulls the risk register + control tests, computes the
   org-risk rollup (blended worst-case-aware: level = worst material residual,
   dial index = distribution average) and compliance % from tests, persists
   vanta-risk.json, and records a daily posture snapshot (risk + compliance +
   open findings) into posture-history.json — the app's posture-trend recorder.
   Cron-enabled. Level buckets are the provisional likelihood×impact mapping. */
async function handleVantaSync(context, req) {
  const { container: target, error } = getContainers();
  if (error) { context.res = { status: 500, body: { error } }; return; }
  const startedMs = Date.now();
  const triggeredBy = req && req.headers && req.headers['x-featheredge-cron-secret'] ? 'cron' : 'manual';
  try {
    const token = await getVantaToken();
    const hdr = { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' };

    // Risk register → org-risk rollup.
    const scenarios = await _vantaPageAll('/risk-scenarios', hdr);
    const active = scenarios.filter(s => !s.isArchived).map(_vantaNormScenario);
    const counts = active.reduce((m, s) => { const k = s.residualLevel || 'unscored'; m[k] = (m[k] || 0) + 1; return m; }, {});
    const high = counts['High'] || 0, critical = counts['Critical'] || 0, med = counts['Med'] || 0;
    const level = critical > 0 ? 'Critical' : high > 0 ? 'High' : med > 0 ? 'Moderate' : 'Low';
    const scored = active.filter(s => s.residualScore != null);
    const avgResidual = scored.length ? +(scored.reduce((a, s) => a + s.residualScore, 0) / scored.length).toFixed(1) : null;
    const maxResidual = scored.reduce((mx, s) => (s.residualScore > mx ? s.residualScore : mx), 0);
    const index = scored.length ? Math.round((100 * avgResidual) / 25) : null;
    const orgRisk = { level, index, high, critical, avgResidual, maxResidual, total: active.length, counts };
    const topRisks = scored.sort((a, b) => b.residualScore - a.residualScore).slice(0, 12)
      .map(s => ({ riskId: s.riskId, title: s.title, residualScore: s.residualScore, residualLevel: s.residualLevel, treatment: s.treatment, owner: s.owner, reviewStatus: s.reviewStatus }));

    // Control tests → compliance %.
    const tests = await _vantaPageAll('/tests', hdr);
    const tStatus = t => t.status || t.outcome || t.latestFlipStatus || '';
    const passing = tests.filter(t => tStatus(t) === 'OK').length;
    const needsAttention = tests.filter(t => tStatus(t) === 'NEEDS_ATTENTION').length;
    const deactivated = tests.filter(t => tStatus(t) === 'DEACTIVATED').length;
    const totalTests = passing + needsAttention;
    const compliance = { pct: totalTests ? Math.round((100 * passing) / totalTests) : null, passing, needsAttention, deactivated, total: totalTests };

    // Per-framework compliance — Vanta returns the aggregate counts directly on
    // each framework object, so no controls->tests traversal is needed for the
    // headline numbers. Target HIPAA + SOC 2 by id (configurable).
    const wantIds = (process.env.VANTA_FRAMEWORK_IDS || 'hipaa,soc2').split(',').map(s => s.trim()).filter(Boolean);
    // PHASE 1 — cheap: framework headline numbers (straight off the framework
    // object) + the basic control list (name/domains/owner). Per-control pass/fail
    // is a slow per-control fetch, deferred to phase 2 below so it can't hold up or
    // discard the headline write.
    const frameworks = [];
    try {
    const allFrameworks = await _vantaPageAll('/frameworks', hdr);
    for (const id of wantIds) {
      const f = allFrameworks.find(x => x.id === id);
      if (!f) continue;
      const cTot = f.numControlsTotal || 0, cDone = f.numControlsCompleted || 0;
      const tTot = f.numTestsTotal || 0, tPass = f.numTestsPassing || 0;
      let controlList = [];
      try {
        const raw = await _vantaPageAll('/frameworks/' + encodeURIComponent(id) + '/controls', hdr, 20);
        controlList = raw.slice(0, 200).map(c => ({ id: c.id, name: c.name, domains: c.domains || [], owner: (c.owner && (c.owner.displayName || c.owner.emailAddress)) || '' }));
      } catch { /* tolerate — headline numbers still come from the framework object */ }
      frameworks.push({
        id, name: f.displayName || id, shorthand: f.shorthandName || '',
        controls: { completed: cDone, total: cTot, pct: cTot ? Math.round((100 * cDone) / cTot) : null },
        tests: { passing: tPass, total: tTot, pct: tTot ? Math.round((100 * tPass) / tTot) : null },
        documents: { passing: f.numDocumentsPassing || 0, total: f.numDocumentsTotal || 0 },
        controlList,
      });
    }
    } catch { /* Vanta /frameworks unavailable — still persist risk/compliance/posture below */ }

    // Full active risk register (bounded) for the Compliance section's drill-in.
    const register = active.map(s => ({
      riskId: s.riskId, title: s.title, inherentScore: s.inherentScore, inherentLevel: s.inherentLevel,
      residualScore: s.residualScore, residualLevel: s.residualLevel, likelihood: s.likelihood, impact: s.impact,
      residualLikelihood: s.residualLikelihood, residualImpact: s.residualImpact, treatment: s.treatment,
      owner: s.owner, reviewStatus: s.reviewStatus, type: s.type, categories: s.categories,
    }));

    // Preserve prior sync log across runs (newest-first, capped later).
    // Prior sync log, to carry forward. Tolerate a read failure — appending a log
    // entry must never abort an otherwise-good sync (loadStore re-throws non-404s).
    let syncHistory = [];
    try { const prevRisk = await loadStore(target, 'vanta-risk'); syncHistory = (prevRisk && prevRisk.syncHistory) || []; } catch { /* start fresh */ }

    const now = new Date().toISOString();
    const record = { id: 'vanta-risk', fetchedAt: now, scenarioCount: active.length, orgRisk, compliance, topRisks, frameworks, register, syncHistory };
    // PHASE-1 WRITE — persist headline risk/compliance/frameworks BEFORE the slow
    // per-control enrichment, so a timeout during it can't discard the headline data.
    await target.items.upsert(record);

    // Daily posture snapshot (risk + compliance + open findings), upsert-by-date.
    let openFindings = 0;
    for (const bid of ['firewall-data', 'identity-data', 'dlp-data']) {
      try {
        const s = await loadStore(target, bid);
        openFindings += ((s && s.findings) || []).filter(f => f.status === 'Open' || f.status === 'In Progress').length;
      } catch { /* tolerate a missing/failed store */ }
    }
    let hist = await loadStore(target, 'posture-history');
    if (!hist) hist = { id: 'posture-history', snapshots: [] };
    hist.snapshots = (hist.snapshots || []).filter(s => s.date !== now.slice(0, 10));
    hist.snapshots.push({ date: now.slice(0, 10), riskScore: orgRisk.index, compliancePct: compliance.pct, openFindings });
    hist.snapshots.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    if (hist.snapshots.length > 400) hist.snapshots = hist.snapshots.slice(-400);
    hist.id = 'posture-history';
    await target.items.upsert(hist);

    // PHASE 2 — enrich each framework's controls with a pass/fail status from the
    // control's tests (/v1/controls/{id}/tests). One call per control (bounded
    // concurrency), so it runs AFTER the phase-1 write: a per-control failure
    // degrades to 'unknown', and a timeout here leaves phase-1 data intact.
    // Dedupe across frameworks first — HIPAA & SOC 2 share many controls, so
    // fetch each UNIQUE control's tests once (single page, retry, concurrency 2).
    // Per-control enrichment is OPT-IN (?enrich=1 or env VANTA_ENRICH_CONTROLS=1):
    // it fires one Vanta call per unique control (hundreds), which trips Vanta's
    // rate limit. The default sync stays cheap (~6 calls: risk/tests/frameworks +
    // control lists) so it's reliable; per-control pass/fail is fetched on demand.
    const enrich = (req && req.query && (req.query.enrich === '1' || req.query.enrich === 'true')) || process.env.VANTA_ENRICH_CONTROLS === '1';
    let controlsEnriched = 0, controlEnrichError = null;
    const uniqueIds = [...new Set(frameworks.flatMap(fw => (fw.controlList || []).map(c => c.id)))];
    if (enrich) {
      const statusById = new Map();
      await _mapLimit(uniqueIds, 2, async (cid) => {
        try {
          const url = 'https://api.vanta.com/v1/controls/' + encodeURIComponent(cid) + '/tests?pageSize=100';
          const res = await curlGetRetry(url, hdr, 30, 6);
          if (res.status !== 200) throw new Error('HTTP ' + res.status + ' (' + cid + ') — ' + String(res.body).slice(0, 160));
          const ct = ((JSON.parse(res.body) || {}).results || {}).data || [];
          statusById.set(cid, _controlStatus(ct));
          controlsEnriched++;
        } catch (e) {
          if (!controlEnrichError) controlEnrichError = e.message; // surface the first failure for diagnosis
          statusById.set(cid, { status: 'unknown', testsPassing: 0, testsTotal: 0 });
        }
      });
      for (const fw of frameworks) {
        fw.controlList = (fw.controlList || []).map(c => ({ ...c, ...(statusById.get(c.id) || { status: 'unknown', testsPassing: 0, testsTotal: 0 }) }));
        fw.controlStatusCounts = fw.controlList.reduce((m, c) => { m[c.status] = (m[c.status] || 0) + 1; return m; }, {});
      }
    }
    // Record this run in the sync log (newest first, cap 50), then persist.
    syncHistory.unshift({ at: new Date().toISOString(), ok: !controlEnrichError, triggeredBy, durationMs: Date.now() - startedMs, scenarioCount: active.length, frameworks: frameworks.length, enriched: enrich, controlsEnriched, uniqueControls: uniqueIds.length, controlEnrichError: controlEnrichError || null });
    record.syncHistory = syncHistory.slice(0, 50);
    // PHASE-2 WRITE — persist the per-control statuses + sync log onto the same record.
    await target.items.upsert(record);

    context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ok: true, triggeredBy, durationMs: Date.now() - startedMs, scenarioCount: active.length, orgRisk, compliance, frameworks: frameworks.map(f => ({ id: f.id, controlsPct: f.controls.pct, testsPct: f.tests.pct, controlsEnriched: f.controlList.length })), controlsEnriched, controlEnrichError, registerCount: register.length, snapshotDate: now.slice(0, 10), openFindings }) };
  } catch (e) {
    // Best-effort: log the failed run so the Compliance UI shows it (e.g. Vanta 429).
    try {
      const prev = await loadStore(target, 'vanta-risk');
      const sh = (prev && prev.syncHistory) || [];
      sh.unshift({ at: new Date().toISOString(), ok: false, triggeredBy, durationMs: Date.now() - startedMs, error: e.message });
      await target.items.upsert({ ...(prev || {}), id: 'vanta-risk', syncHistory: sh.slice(0, 50) });
    } catch { /* best-effort — don't mask the original error */ }
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

/* Read-only discovery probe for per-FRAMEWORK compliance. Lists frameworks,
   finds the HIPAA + SOC 2 (Type 2) ones, counts their controls, and samples a
   few controls' tests — so we can see how to compute per-framework compliance
   (framework -> controls -> each control's tests) and its API-call cost.
   Persists nothing. */
async function handleVantaFrameworkProbe(context, req) {
  try {
    const token = await getVantaToken();
    const hdr = { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' };
    const frameworks = await _vantaPageAll('/frameworks', hdr);
    const frameworkSummary = frameworks.map(f => ({ id: f.id, name: f.name, keys: Object.keys(f || {}) }));
    const targets = frameworks.filter(f => /hipaa/i.test(f.name || '') || /soc\s*2/i.test(f.name || ''));

    const perFramework = [];
    const sampleControlTests = [];
    for (const f of targets.slice(0, 4)) {
      let controls = [];
      try {
        controls = await _vantaPageAll('/frameworks/' + encodeURIComponent(f.id) + '/controls', hdr, 20);
      } catch (e) {
        perFramework.push({ id: f.id, name: f.name, error: e.message });
        continue;
      }
      perFramework.push({
        id: f.id, name: f.name, controlCount: controls.length,
        sampleControl: controls[0] ? { id: controls[0].id, name: controls[0].name, keys: Object.keys(controls[0]) } : null,
      });
      if (sampleControlTests.length === 0) {
        for (const c of controls.slice(0, 3)) {
          try {
            const tests = await _vantaPageAll('/controls/' + encodeURIComponent(c.id) + '/tests', hdr, 2);
            const byStatus = tests.reduce((m, t) => { const k = t.status || '—'; m[k] = (m[k] || 0) + 1; return m; }, {});
            sampleControlTests.push({ controlId: c.id, controlName: c.name, testCount: tests.length, byStatus, testFields: tests[0] ? Object.keys(tests[0]) : [] });
          } catch (e) { sampleControlTests.push({ controlId: c.id, error: e.message }); }
        }
      }
    }
    const estApiCalls = perFramework.reduce((a, f) => a + (f.controlCount || 0), 0);
    context.res = {
      status: 200, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ok: true,
        note: 'Read-only. Per-framework compliance = aggregate each target framework\'s controls\' tests (a control passes when all its tests are OK). Confirm the target framework names below match HIPAA + SOC 2 Type 2.',
        frameworkCount: frameworks.length,
        frameworks: frameworkSummary,
        targets: targets.map(f => ({ id: f.id, name: f.name })),
        perFramework,
        sampleControlTests,
        estApiCallsPerSync: estApiCalls,
      }),
    };
  } catch (e) {
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

/* Lists Vanta documents with their IDs, names, framework associations,
   and control links. Used for discovery so we know which document IDs
   to target when uploading evidence. */

async function handleVantaProbe(context, req) {
  try {
    const token = await getVantaToken();
    const res = await curlGet(
      'https://api.vanta.com/v1/documents?pageSize=100',
      { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' },
      15
    );
    if (res.status !== 200) {
      context.res = { status: res.status, body: res.body.slice(0, 500) };
      return;
    }
    let parsed;
    try { parsed = JSON.parse(res.body); } catch (e) { parsed = { raw: res.body.slice(0, 1000) }; }

    const arr = parsed?.results?.data || [];
    const docs = arr.map(d => ({
      id:          d.id,
      title:       d.title,
      category:    d.category,
      uploadStatus: d.uploadStatus,
      url:         d.url,
    }));
    context.res = {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ total: docs.length, docs }),
    };
  } catch (e) {
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

/* ============================================================
   VANTA EVIDENCE PUSH
   Generates a CSV summary of a completed review cycle and uploads
   it to the matching Vanta document as audit evidence. Called from
   the "Push to Vanta" button on Firewall and Identity review pages.

   Vanta document IDs (set once, stable):
     firewall       → annual-firewall-review
     azure-roles    → 698b4d03761b619ef9429b85  (Privileged Access Review)
     security-groups → TODO: set once document ID is confirmed in Vanta
   ============================================================ */


const VANTA_DOCS = {
  'firewall':          'annual-firewall-review',
  'azure-roles':       '698b4d03761b619ef9429b85',   // Privileged Access Review
  'security-groups':   'access-reviews',              // Proof of completed access review
  'external-access':   '',                            // set VANTA_DOC_EXTERNAL_ACCESS
  'app-registrations': '',                            // set VANTA_DOC_APP_REGISTRATIONS
  'dlp-policies':      '',                            // set VANTA_DOC_DLP_POLICIES
  'vulnerabilities':   '',                            // set VANTA_DOC_VULNERABILITIES
};

/* Resolve a type's Vanta document ID. An env override —
   VANTA_DOC_<TYPE> with hyphens as underscores, e.g. VANTA_DOC_DLP_POLICIES —
   wins over the baked-in map so prod can wire real document IDs without a code
   change (discover IDs via the vanta-probe action). Returns '' when neither is
   set; the caller then returns a clean "not configured" 503. */

function vantaDocId(type) {
  const env = process.env['VANTA_DOC_' + type.toUpperCase().replace(/-/g, '_')];
  return env || VANTA_DOCS[type] || '';
}

// Escapes a value for CSV — wraps in quotes if it contains commas, quotes, or newlines.

async function handleVantaPush(context, req) {
  const type  = (req.query.type || '').toLowerCase();
  const docId = vantaDocId(type);

  if (!type || !(type in VANTA_DOCS)) {
    context.res = { status: 400, body: JSON.stringify({ error: `type must be one of: ${Object.keys(VANTA_DOCS).join(', ')}` }) };
    return;
  }
  if (!docId) {
    context.res = { status: 503, body: JSON.stringify({ error: `Vanta document for '${type}' not configured yet — set VANTA_DOC_${type.toUpperCase().replace(/-/g, '_')} (or the VANTA_DOCS entry). Discover document IDs via the vanta-probe action.` }) };
    return;
  }

  const { container: target, error } = getContainers();
  if (error) { context.res = { status: 500, body: JSON.stringify({ error }) }; return; }

  try {
    const token = await getVantaToken();
    const date  = new Date().toISOString().slice(0, 10);
    let csvContent, filename;

    if (type === 'firewall') {
      csvContent = generateFirewallCsv((await loadStore(target, 'firewall-data')) || {});
      filename   = `firewall-review-${date}.csv`;
    } else if (type === 'azure-roles') {
      csvContent = generateAzureRolesCsv((await loadIdentity(target)) || {});
      filename   = `azure-roles-review-${date}.csv`;
    } else if (type === 'security-groups') {
      csvContent = generateSecurityGroupsCsv((await loadIdentity(target)) || {});
      filename   = `security-groups-review-${date}.csv`;
    } else if (type === 'external-access') {
      csvContent = generateExternalAccessCsv((await loadIdentity(target)) || {});
      filename   = `external-access-review-${date}.csv`;
    } else if (type === 'app-registrations') {
      csvContent = generateAppRegistrationsCsv((await loadIdentity(target)) || {});
      filename   = `app-registrations-review-${date}.csv`;
    } else if (type === 'dlp-policies') {
      csvContent = generateDlpPoliciesCsv((await loadStore(target, 'dlp-data')) || {});
      filename   = `dlp-policies-review-${date}.csv`;
    } else if (type === 'vulnerabilities') {
      csvContent = generateVulnerabilitiesCsv((await loadVulnStore(target)) || {});
      filename   = `vulnerabilities-review-${date}.csv`;
    } else {
      // Unreachable: type validity is already checked against VANTA_DOCS above.
      context.res = { status: 400, body: JSON.stringify({ error: `Unsupported type: ${type}` }) };
      return;
    }

    // Write to temp file so curl can upload it as multipart
    const tmpPath = path.join(os.tmpdir(), filename);
    fs.writeFileSync(tmpPath, csvContent, 'utf8');

    let vantaStatus, vantaBody;
    try {
      const res = await curlUploadFile(
        `https://api.vanta.com/v1/documents/${docId}/uploads`,
        tmpPath, 'text/csv', 'Bearer ' + token, 30
      );
      vantaStatus = res.status;
      try { vantaBody = JSON.parse(res.body); } catch (e) { vantaBody = res.body.slice(0, 400); }
    } finally {
      try { fs.unlinkSync(tmpPath); } catch (e) {}
    }

    const success = vantaStatus === 200 || vantaStatus === 201;
    context.res = {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ success, vantaStatus, vantaResponse: vantaBody, filename, documentId: docId }),
    };
  } catch (e) {
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

/* ============================================================
   BRAG FILE — personal accomplishment records with SERVER-SIDE
   visibility enforcement. A brag doc is a Cosmos item with
   id `brag:<owner-email>` and type 'brag'. Only the owner, the
   owner's manager, and the manager's manager may READ it; only
   the owner may WRITE it. The generic blob/record handler blocks
   the `brag:` id space and the 'brag' type, so these brag-* actions
   are the ONLY access path.
   ============================================================ */

module.exports = { fsCurlPostJson, fsRiskCode, fsImpactCode, fsPriorityCode, handleFreshServiceSubmit, handleFreshServiceTicket, handleFsTicketStatus, getVantaToken, handleVantaProbe, handleVantaRiskProbe, handleVantaFrameworkProbe, handleVantaSync, VANTA_DOCS, vantaDocId, handleVantaPush,
  actions: {
    'vanta-probe': { fn: handleVantaProbe },
    'vanta-risk-probe': { fn: handleVantaRiskProbe },
    'vanta-framework-probe': { fn: handleVantaFrameworkProbe },
    'vanta-sync': { fn: handleVantaSync },
    'vanta-push': { fn: handleVantaPush },
    'freshservice': { fn: handleFreshServiceSubmit, method: 'POST', methodMsg: 'freshservice action requires POST' },
    'freshservice-ticket': { fn: handleFreshServiceTicket, method: 'POST', methodMsg: 'freshservice-ticket action requires POST' },
    'fs-ticket-status': { fn: handleFsTicketStatus }
  } };
