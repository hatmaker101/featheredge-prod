const { curlGet, getArmToken, genId, csvEsc } = require('./shared');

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

// Pure fetch: returns { rules, errors } or throws. No context coupling so
// auto-sync can reuse without duplicating logic.

async function fetchAzureNsgRules() {
  const subsEnv = process.env.AZURE_NSG_SUBSCRIPTIONS || '';
  const subs = subsEnv.split(',').map(s => s.trim()).filter(Boolean);
  if (!subs.length) throw new Error('AZURE_NSG_SUBSCRIPTIONS not configured');
  const token = await getArmToken();
  const allRules = [];
  const errors = [];
  for (const subId of subs) {
    try {
      const rules = await listNsgRulesForSubscription(subId, token);
      allRules.push(...rules);
    } catch (e) {
      errors.push({ subscription: subId, error: e.message });
    }
  }
  return { rules: allRules, errors };
}


async function handleAzureNsgSync(context) {
  try {
    const { rules, errors } = await fetchAzureNsgRules();
    context.res = {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: { rules, errors, syncedAt: new Date().toISOString() }
    };
  } catch (e) {
    context.log.error('Azure NSG sync failed:', e.message);
    context.res = { status: 500, body: { error: e.message } };
  }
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


async function fetchS1Rules() {
  const host = process.env.SENTINELONE_HOST;
  const token = process.env.SENTINELONE_API_TOKEN;
  if (!host || !token) throw new Error('SentinelOne not configured');
  const rules = await fetchSentinelOneFirewallRules(host, token);
  return { rules: Array.from(rules), errors: [] };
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
   ZSCALER ZIA SYNC — pulls Cloud Firewall Filtering Rules via
   OneAPI OAuth2 client credentials.

   Required env vars:
     ZSCALER_CLIENT_ID       OAuth2 client ID from ZIdentity
     ZSCALER_CLIENT_SECRET   OAuth2 client secret from ZIdentity
     ZSCALER_VANITY_DOMAIN   ZIdentity vanity domain (e.g. "hummingbird")
     ZSCALER_CLOUD           ZIA cloud (e.g. "zscalertwo.net")

   Auth: POST to https://<vanity>.zslogin.net/oauth2/v1/token
   API:  GET  https://api.<cloud>/zia/api/v1/firewallFilteringRules
   ============================================================ */


const FW_BLOB = 'firewall-data.json';

// Each source descriptor: how to fetch it, what platform string to
// match against in the stored data, and a human label for sync history.

function mergeRulesServer(store, platform, incoming, sourceLabel, triggeredBy) {
  const now = new Date().toISOString();
  incoming = (incoming || []).filter(r => r && r.ruleId);
  const incomingIds = new Set(incoming.map(r => r.ruleId));

  let added = 0, updated = 0, stale = 0;

  for (const inc of incoming) {
    const existing = store.rules.find(r => r.platform === platform && r.ruleId === inc.ruleId);
    if (existing) {
      existing.name = inc.name ?? existing.name;
      existing.notes = inc.notes ?? existing.notes;
      existing.direction = inc.direction ?? existing.direction;
      existing.protocol = inc.protocol ?? existing.protocol;
      existing.source = inc.source ?? existing.source;
      existing.destination = inc.destination ?? existing.destination;
      existing.sourcePort = inc.sourcePort ?? existing.sourcePort;
      existing.destPort = inc.destPort ?? existing.destPort;
      existing.action = inc.action ?? existing.action;
      existing.priority = inc.priority ?? existing.priority;
      if (existing.compliance === 'Stale') existing.compliance = 'Needs Review';
      existing.lastSyncedAt = now;
      existing.lastSyncSource = sourceLabel;
      existing.updatedAt = now;
      existing.updatedBy = triggeredBy;
      updated++;
    } else {
      store.rules.push({
        id: genId(),
        platform,
        ruleId: inc.ruleId,
        name: inc.name || '',
        notes: inc.notes || '',
        direction: inc.direction || 'Any',
        protocol: inc.protocol || 'Any',
        source: inc.source || 'Any',
        destination: inc.destination || 'Any',
        sourcePort: inc.sourcePort || '',
        destPort: inc.destPort || '',
        action: inc.action || 'Allow',
        priority: inc.priority || '',
        owner: inc.owner || '',
        compliance: 'Needs Review',
        justification: inc.justification || '',
        extraNotes: '',
        productArea: 'firewall',
        lastSyncedAt: now,
        lastSyncSource: sourceLabel,
        createdAt: now,
        createdBy: triggeredBy,
        updatedAt: now,
        updatedBy: triggeredBy
      });
      added++;
    }
  }

  for (const r of store.rules) {
    if (r.platform === platform && !incomingIds.has(r.ruleId)) {
      if (r.compliance !== 'Stale') {
        r.compliance = 'Stale';
        r.staleSince = now;
        stale++;
      }
    }
  }

  store.syncHistory = store.syncHistory || [];
  store.syncHistory.push({
    id: genId(),
    platform,
    source: sourceLabel,
    runAt: now,
    added, updated, stale,
    triggeredBy
  });

  return { added, updated, stale };
}


function generateFirewallCsv(data) {
  const date = new Date().toISOString().slice(0, 10);
  const rules   = data.rules   || [];
  const reviews = data.reviews || [];
  const reviewMap = {};
  reviews.forEach(r => { reviewMap[r.ruleId] = r; });

  const header = ['Review Date','Rule ID','Platform','Rule Name','Direction','Action','Compliance','Last Reviewed By','Last Reviewed At','Justification'];
  const rows = rules.map(r => {
    const rev = reviewMap[r.ruleId] || {};
    // The rule is stamped with lastReviewedBy/At on sign-off; the Review object
    // only carries createdBy/At. Prefer the rule stamp, fall back to the review.
    return [date, r.ruleId, r.platform, r.name, r.direction, r.action, r.compliance,
            r.lastReviewedBy || rev.createdBy || r.updatedBy || '', r.lastReviewedAt || rev.createdAt || r.updatedAt || '',
            r.justification || ''].map(csvEsc).join(',');
  });
  return [header.join(','), ...rows].join('\n');
}


module.exports = { listNsgRulesForSubscription, fetchAzureNsgRules, handleAzureNsgSync, s1Flatten, s1NormalizeRule, fetchSentinelOneAccountIds, fetchSentinelOneFirewallRules, fetchS1Rules, handleSentinelOneSync, FW_BLOB, mergeRulesServer, generateFirewallCsv,
  actions: {
    'azure-nsg': { fn: handleAzureNsgSync },
    'sentinelone-firewall': { fn: handleSentinelOneSync }
  } };
