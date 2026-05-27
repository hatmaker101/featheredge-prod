const { CosmosClient } = require('@azure/cosmos');
const { execFile } = require('child_process');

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
    const args = ['-s', '-w', '\n%{http_code}', '--max-time', String(maxTimeSec), url];
    for (const [k, v] of Object.entries(headers)) {
      args.push('-H', k + ': ' + v);
    }
    execFile('curl', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err && !stdout) { reject(new Error('curl: ' + (stderr || err.message))); return; }
      const lines = (stdout || '').trim().split('\n');
      const statusCode = parseInt(lines.pop(), 10);
      resolve({ status: statusCode || 500, body: lines.join('\n') });
    });
  });
}

function curlPostForm(url, formBody, maxTimeSec = 30) {
  return new Promise((resolve, reject) => {
    const args = [
      '-s', '-w', '\n%{http_code}',
      '--max-time', String(maxTimeSec),
      '-X', 'POST',
      '-H', 'Content-Type: application/x-www-form-urlencoded',
      '--data', formBody,
      url
    ];
    execFile('curl', args, { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err && !stdout) { reject(new Error('curl: ' + (stderr || err.message))); return; }
      const lines = (stdout || '').trim().split('\n');
      const statusCode = parseInt(lines.pop(), 10);
      resolve({ status: statusCode || 500, body: lines.join('\n') });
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
   AZURE NSG SYNC — list rules across each subscription in
   AZURE_NSG_SUBSCRIPTIONS (comma-separated GUIDs)
   ============================================================ */

async function listNsgRulesForSubscription(subId, token) {
  const apiVersion = '2023-09-01';
  const url = `https://management.azure.com/subscriptions/${subId}/providers/Microsoft.Network/networkSecurityGroups?api-version=${apiVersion}`;
  const res = await curlGet(url, { 'Authorization': 'Bearer ' + token });
  if (res.status !== 200) throw new Error(`ARM ${res.status}: ${res.body.slice(0, 300)}`);
  const payload = JSON.parse(res.body);
  const nsgs = payload.value || [];
  const rules = [];
  for (const nsg of nsgs) {
    const nsgName = nsg.name;
    const rg = (nsg.id.split('/resourceGroups/')[1] || '').split('/')[0];
    const props = nsg.properties || {};
    const allRules = [
      ...(props.securityRules || [])
    ];
    for (const r of allRules) {
      const p = r.properties || {};
      const sourcePrefixes = Array.isArray(p.sourceAddressPrefixes) && p.sourceAddressPrefixes.length
        ? p.sourceAddressPrefixes.join(', ')
        : (p.sourceAddressPrefix || 'Any');
      const destPrefixes = Array.isArray(p.destinationAddressPrefixes) && p.destinationAddressPrefixes.length
        ? p.destinationAddressPrefixes.join(', ')
        : (p.destinationAddressPrefix || 'Any');
      const sourcePorts = Array.isArray(p.sourcePortRanges) && p.sourcePortRanges.length
        ? p.sourcePortRanges.join(', ')
        : (p.sourcePortRange || '');
      const destPorts = Array.isArray(p.destinationPortRanges) && p.destinationPortRanges.length
        ? p.destinationPortRanges.join(', ')
        : (p.destinationPortRange || '');
      rules.push({
        ruleId: r.name,
        name: nsgName,
        notes: r.name,
        direction: p.direction || 'Any',
        protocol: p.protocol || 'Any',
        source: sourcePrefixes,
        destination: destPrefixes,
        sourcePort: sourcePorts,
        destPort: destPorts,
        action: p.access || 'Allow',
        priority: p.priority || '',
        _subscriptionId: subId,
        _resourceGroup: rg,
        _nsg: nsgName
      });
    }
  }
  return rules;
}

async function handleAzureNsgSync(context) {
  const subsEnv = process.env.AZURE_NSG_SUBSCRIPTIONS || '';
  const subs = subsEnv.split(',').map(s => s.trim()).filter(Boolean);
  if (!subs.length) {
    context.res = { status: 500, body: { error: 'AZURE_NSG_SUBSCRIPTIONS not configured' } };
    return;
  }
  let token;
  try {
    token = await getArmToken();
  } catch (e) {
    context.res = { status: 500, body: { error: 'Failed to get ARM token: ' + e.message } };
    return;
  }
  const allRules = [];
  const errors = [];
  for (const subId of subs) {
    try {
      const rules = await listNsgRulesForSubscription(subId, token);
      allRules.push(...rules);
    } catch (e) {
      errors.push({ subscription: subId, error: e.message });
      context.log.warn('NSG fetch failed for ' + subId + ': ' + e.message);
    }
  }
  context.res = {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
    body: { rules: allRules, errors, syncedAt: new Date().toISOString() }
  };
}

/* ============================================================
   SENTINELONE FIREWALL SYNC — pulls Firewall Control rules
   tenant-wide using a Service User API token.

   Required env vars:
     SENTINELONE_HOST       e.g. usea1-partners.sentinelone.net
     SENTINELONE_API_TOKEN  Service User ApiToken value
     SENTINELONE_EXPIRES_AT (optional) ISO date string for in-app warning

   S1 firewall-control rules require accountIds parameter; we discover
   accounts via /accounts first, then fetch rules per-account.

   S1 returns "typed" objects for host/port/application fields, in the
   shape { type: 'any'|'fqdn'|'ip'|'cidr'|'app'|..., values: [...] }.
   The flattener below converts these into human-readable strings.
   ============================================================ */

// Flatten a typed-value field. S1 shape: { type, values: [] }
function s1Flatten(field, fallback) {
  if (!field || typeof field !== 'object') {
    // Not a typed object — handle raw values too (some endpoints return arrays directly)
    if (field == null || field === '') return fallback || 'Any';
    if (Array.isArray(field)) return field.length ? field.join(', ') : (fallback || 'Any');
    return String(field);
  }
  const type = field.type;
  const values = Array.isArray(field.values) ? field.values : [];
  if (type === 'any' || type === 'all') return 'Any';
  if (values.length === 0) return type ? `(${type})` : (fallback || 'Any');
  // Tag with the type so users can see whether it's an FQDN vs IP vs CIDR
  const joined = values.join(', ');
  return type ? `${joined} [${type}]` : joined;
}

function s1NormalizeRule(r) {
  const direction = (r.direction || 'any').toLowerCase();
  const protocol = (r.protocol || 'Any').toString();

  // S1 uses local/remote terminology. Map to source/dest based on direction:
  //  - inbound:  remote → source,      local → destination
  //  - outbound: local  → source,      remote → destination
  //  - any:      remote → source,      local → destination  (best-effort default)
  let source, destination, sourcePort, destPort;
  if (direction === 'outbound') {
    source = s1Flatten(r.localHost);
    destination = s1Flatten(r.remoteHost);
    sourcePort = s1Flatten(r.localPort);
    destPort = s1Flatten(r.remotePort);
  } else {
    // inbound or any
    source = s1Flatten(r.remoteHost);
    destination = s1Flatten(r.localHost);
    sourcePort = s1Flatten(r.remotePort);
    destPort = s1Flatten(r.localPort);
  }

  // Application-based rules: if the rule targets specific application(s),
  // surface that as part of the notes/source description.
  const app = r.application;
  let appNote = '';
  if (app && typeof app === 'object' && app.type && app.type !== 'any' && Array.isArray(app.values) && app.values.length) {
    appNote = `App: ${app.values.join(', ')} [${app.type}]`;
  }

  // Status — S1 uses "Enabled"/"Disabled" strings
  const enabled = r.status === 'Enabled' || r.status === 'enabled' || r.enabled === true;

  // Notes assembly: description + app note + location restrictions
  const noteParts = [];
  if (r.description && r.description.trim()) noteParts.push(r.description.trim());
  if (appNote) noteParts.push(appNote);
  if (r.location && r.location.type && r.location.type !== 'all' && Array.isArray(r.location.values) && r.location.values.length) {
    noteParts.push(`Locations: ${r.location.values.join(', ')}`);
  }
  if (!enabled) noteParts.push('⚠ DISABLED in S1');

  return {
    ruleId: String(r.id || r.ruleId || r.name),
    name: r.name || '(unnamed)',
    notes: noteParts.join(' | '),
    direction: direction === 'any' ? 'Any' : (direction.charAt(0).toUpperCase() + direction.slice(1)),
    protocol: protocol.toUpperCase() === 'NULL' ? 'Any' : protocol.toUpperCase(),
    source,
    destination,
    sourcePort,
    destPort,
    action: (r.action === 'Block' || r.action === 'block' || r.action === 'Deny') ? 'Deny' : 'Allow',
    priority: r.order || '',
    owner: r.creator || '',
    justification: r.description || '',
    _scope: r.scope || '',
    _scopeId: r.scopeId || '',
    _osTypes: Array.isArray(r.osTypes) ? r.osTypes.join(',') : (r.osType || ''),
    _enabled: enabled,
    _status: r.status || (enabled ? 'Enabled' : 'Disabled'),
    _tags: Array.isArray(r.tagNames) && r.tagNames.length ? r.tagNames.join(', ') : ''
  };
}

async function fetchSentinelOneAccountIds(host, token) {
  const url = `https://${host}/web/api/v2.1/accounts?limit=100`;
  const res = await curlGet(url, { 'Authorization': 'ApiToken ' + token });
  if (res.status === 401) throw new Error('S1 401 on /accounts — token invalid or expired');
  if (res.status === 403) throw new Error('S1 403 on /accounts — token lacks account-read scope');
  if (res.status !== 200) throw new Error(`S1 /accounts ${res.status}: ${res.body.slice(0, 300)}`);
  let payload;
  try { payload = JSON.parse(res.body); }
  catch (e) { throw new Error('S1 /accounts response not JSON'); }
  const accounts = (payload.data || []).filter(a => a.state !== 'deleted');
  return accounts.map(a => ({ id: String(a.id), name: a.name }));
}

async function fetchSentinelOneFirewallRules(host, token) {
  // S1 firewall-control rules live at Account scope (or below). The endpoint
  // returns 0 unless we explicitly tell it which scope. Discover all accounts
  // the token can see, then query firewall-control for each.
  const accounts = await fetchSentinelOneAccountIds(host, token);
  if (!accounts.length) {
    throw new Error('No accounts visible to this token — check Service User scope');
  }

  const baseUrl = `https://${host}/web/api/v2.1/firewall-control`;
  const headers = { 'Authorization': 'ApiToken ' + token };
  const rules = [];
  const perAccountSummary = [];

  for (const acct of accounts) {
    let cursor = null;
    let page = 0;
    const maxPages = 50;
    let acctCount = 0;

    while (page < maxPages) {
      const url = baseUrl +
        '?limit=100' +
        '&accountIds=' + encodeURIComponent(acct.id) +
        (cursor ? '&cursor=' + encodeURIComponent(cursor) : '');
      const res = await curlGet(url, headers);
      if (res.status === 401) throw new Error('S1 401 — token invalid or expired');
      if (res.status === 403) throw new Error('S1 403 — token lacks firewall-control scope');
      if (res.status !== 200) throw new Error(`S1 ${res.status} on account ${acct.name}: ${res.body.slice(0, 300)}`);
      let payload;
      try { payload = JSON.parse(res.body); }
      catch (e) { throw new Error('S1 response not JSON'); }
      const data = payload.data || [];
      for (const r of data) {
        // Stamp the source account so we can show it in the UI / audit log
        r._sourceAccountId = acct.id;
        r._sourceAccountName = acct.name;
        rules.push(r);
      }
      acctCount += data.length;
      cursor = (payload.pagination && payload.pagination.nextCursor) || null;
      if (!cursor) break;
      page++;
    }
    perAccountSummary.push(`${acct.name}: ${acctCount}`);
  }

  // Stash the summary so the response body can show what we queried (useful for debugging)
  const normalized = rules.map(s1NormalizeRule);
  normalized._summary = perAccountSummary;
  return normalized;
}

async function handleSentinelOneSync(context) {
  const host = process.env.SENTINELONE_HOST;
  const token = process.env.SENTINELONE_API_TOKEN;
  if (!host || !token) {
    context.res = { status: 500, body: { error: 'SentinelOne not configured (SENTINELONE_HOST, SENTINELONE_API_TOKEN required)' } };
    return;
  }
  try {
    const rules = await fetchSentinelOneFirewallRules(host, token);
    const summary = rules._summary || [];
    // Strip the non-enumerable summary so it doesn't pollute the array shape
    const cleanRules = Array.from(rules);
    context.res = {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: { rules: cleanRules, errors: [], summary, syncedAt: new Date().toISOString() }
    };
  } catch (e) {
    context.log.error('S1 sync failed:', e.message);
    context.res = { status: 500, body: { error: 'SentinelOne fetch failed: ' + e.message } };
  }
}

/* ============================================================
   TOKEN STATUS — surfaces SentinelOne token expiration to the UI.
   Returns days remaining and an alert level. No secrets returned.
   ============================================================ */

function handleTokenStatus(context) {
  const out = { sentinelone: null, azure: null };

  // SentinelOne
  const s1Configured = !!(process.env.SENTINELONE_HOST && process.env.SENTINELONE_API_TOKEN);
  if (s1Configured) {
    const expiresAt = process.env.SENTINELONE_EXPIRES_AT;
    if (expiresAt) {
      const exp = new Date(expiresAt);
      const now = new Date();
      const daysLeft = Math.floor((exp - now) / (1000 * 60 * 60 * 24));
      let level = 'ok';
      if (daysLeft < 0) level = 'expired';
      else if (daysLeft <= 7) level = 'critical';
      else if (daysLeft <= 30) level = 'warning';
      out.sentinelone = { configured: true, expiresAt, daysLeft, level };
    } else {
      out.sentinelone = { configured: true, expiresAt: null, daysLeft: null, level: 'unknown' };
    }
  } else {
    out.sentinelone = { configured: false };
  }

  // Azure (service principal secret expiration is harder to inspect — track separately if you want)
  out.azure = { configured: !!(process.env.AZURE_TENANT_ID && process.env.AZURE_CLIENT_ID && process.env.AZURE_CLIENT_SECRET) };

  context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: out };
}

/* ============================================================
   MAIN HANDLER
   ============================================================ */

module.exports = async function (context, req) {
  if (!req.headers['x-ms-client-principal']) {
    context.res = { status: 401, body: { error: 'Unauthorised' } };
    return;
  }

  // --- Action routing (non-Cosmos endpoints) ---
  const action = req.query.action;
  if (action) {
    try {
      if (action === 'azure-nsg') {
        await handleAzureNsgSync(context);
        return;
      }
      if (action === 'sentinelone-firewall') {
        await handleSentinelOneSync(context);
        return;
      }
      if (action === 'token-status') {
        handleTokenStatus(context);
        return;
      }
      context.res = { status: 400, body: { error: 'Unknown action: ' + action } };
      return;
    } catch (e) {
      context.log.error('Action ' + action + ' failed:', e.message);
      context.res = { status: 500, body: { error: e.message } };
      return;
    }
  }

  // --- Cosmos DB blob storage (existing behavior) ---
  const { container: c, sharedContainer: sc, error } = getContainers();
  if (error) { context.res = { status: 500, body: { error } }; return; }

  const method = (req.method || 'GET').toUpperCase();
  const isShared = req.query.shared === 'true';
  const target = isShared ? sc : c;
  if (isShared && !target) {
    context.res = { status: 500, body: { error: 'Shared storage not configured' } };
    return;
  }
  const id = req.query.id || req.query.blob?.replace(/\.json$/, '') || '';

  try {
    let result;
    if (method === 'GET') {
      if (id) {
        try {
          const { resource } = await target.item(id, id).read();
          if (!resource) { context.res = { status: 404, body: { error: 'Not found' } }; return; }
          result = resource;
        } catch (e) {
          if (e.code === 404) { context.res = { status: 404, body: { error: 'Not found' } }; return; }
          throw e;
        }
      } else {
        const filterField = req.query.filter_field;
        const filterValue = req.query.filter_value;
        let querySpec;
        if (filterField && filterValue) {
          querySpec = { query: 'SELECT * FROM c WHERE c[@field] = @value', parameters: [{ name: '@field', value: filterField }, { name: '@value', value: filterValue }] };
        } else {
          querySpec = { query: 'SELECT * FROM c' };
        }
        const { resources } = await target.items.query(querySpec).fetchAll();
        result = resources;
      }
    } else if (method === 'POST') {
      const body = req.body || {};
      if (!body.id) body.id = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
      const { resource } = await target.items.create(body);
      result = resource;
    } else if (method === 'PUT') {
      if (!id && !req.body?.id) { context.res = { status: 400, body: { error: 'id required' } }; return; }
      const body = req.body || {};
      if (id) body.id = id;
      const { resource } = await target.items.upsert(body);
      result = resource;
    } else if (method === 'PATCH') {
      if (!id) { context.res = { status: 400, body: { error: 'id required' } }; return; }
      let existing = {};
      try {
        const { resource } = await target.item(id, id).read();
        if (resource) existing = resource;
      } catch (e) { if (e.code !== 404) throw e; }
      const merged = { ...existing, ...req.body, id };
      const { resource } = await target.items.upsert(merged);
      result = resource;
    } else if (method === 'DELETE') {
      if (!id) { context.res = { status: 400, body: { error: 'id required' } }; return; }
      try {
        await target.item(id, id).delete();
        result = { deleted: true, id };
      } catch (e) {
        if (e.code === 404) { context.res = { status: 404, body: { error: 'Not found' } }; return; }
        throw e;
      }
    } else {
      context.res = { status: 405, body: { error: 'Method not allowed' } };
      return;
    }
    context.res = { status: method === 'POST' ? 201 : 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(result) };
  } catch (e) {
    context.log.error('Cosmos DB error:', e.message);
    context.res = { status: e.code || 500, body: JSON.stringify({ error: e.message }) };
  }
};
