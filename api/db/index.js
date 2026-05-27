const { CosmosClient } = require('@azure/cosmos');
const { DefaultAzureCredential } = require('@azure/identity');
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
   AZURE NSG SYNC — uses SWA managed identity to read NSG rules
   across one or more subscriptions listed in
   AZURE_NSG_SUBSCRIPTIONS (comma-separated GUIDs).
   ============================================================ */

let cachedToken = null;
let cachedTokenExpiry = 0;

async function getArmToken() {
  const now = Date.now();
  if (cachedToken && now < cachedTokenExpiry - 60_000) return cachedToken;
  const cred = new DefaultAzureCredential();
  const t = await cred.getToken('https://management.azure.com/.default');
  cachedToken = t.token;
  cachedTokenExpiry = t.expiresOnTimestamp;
  return cachedToken;
}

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
      // Uncomment to also include Azure's built-in default rules:
      // ...(props.defaultSecurityRules || [])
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
