const { getContainers } = require('./handlers/shared');
const firewall = require('./handlers/firewall');
const dlp = require('./handlers/dlp');
const identity = require('./handlers/identity');
const vulnerabilities = require('./handlers/vulnerabilities');
const ai = require('./handlers/ai');
const notifications = require('./handlers/notifications');
const integrations = require('./handlers/integrations');
const orchestration = require('./handlers/orchestration');
const brag = require('./handlers/brag');
const { BRAG_PREFIX, BRAG_TYPE } = brag;

// Action registry: each product/handler module contributes its own action map.
// Adding or changing a server action means editing that module only — not this router.
const ACTIONS = Object.assign({}, firewall.actions, dlp.actions, identity.actions, vulnerabilities.actions, ai.actions, notifications.actions, integrations.actions, orchestration.actions, brag.actions);

module.exports = async function (context, req) {
  // Auth: accept either SSO (x-ms-client-principal) for human users,
  // OR a shared secret header (x-featheredge-cron-secret) for the
  // scheduled GitHub Actions workflow. The cron path is restricted to
  // a small set of safe actions (read-only sync triggers).
  const hasSso = !!req.headers['x-ms-client-principal'];
  const cronSecret = req.headers['x-featheredge-cron-secret'];
  const expectedCron = process.env.FEATHEREDGE_CRON_SECRET;
  const hasValidCron = expectedCron && cronSecret && cronSecret === expectedCron;

  if (!hasSso && !hasValidCron) {
    context.res = { status: 401, body: { error: 'Unauthorised' } };
    return;
  }

  // If authenticated via cron secret, restrict to scheduled-safe actions.
  // auto-sync is the only one that writes — it fetches from upstream then
  // merges into Cosmos. The raw fetch actions are also allowed for ad-hoc
  // diagnostics from a scheduled job.
  const action = req.query.action;
  if (hasValidCron && !hasSso) {
    const cronAllowedActions = new Set(['auto-sync', 'azure-nsg', 'sentinelone-firewall', 'zscaler-zia', 'zscaler-dlp', 'dlp-auto-sync', 'token-status', 'genai-ingest', 'nss-ingest', 'review-digest', 'identity-auto-sync', 'labels-auto-sync', 'tanium-sync', 'tanium-patch-sync', 'storage-check', 'graph-manager-sync', 'zcc-device-sync', 'vanta-sync']);
    if (!action || !cronAllowedActions.has(action)) {
      context.res = { status: 403, body: { error: 'Cron auth permitted only for: ' + Array.from(cronAllowedActions).join(', ') } };
      return;
    }
  }
  if (action) {
    try {
      const entry = ACTIONS[action];
      if (!entry) {
        context.res = { status: 400, body: { error: 'Unknown action: ' + action } };
        return;
      }
      if (entry.method && (req.method || 'GET').toUpperCase() !== entry.method) {
        const msg = entry.methodMsg || (action + ' requires POST');
        context.res = { status: 405, body: entry.methodStringify ? JSON.stringify({ error: msg }) : { error: msg } };
        return;
      }
      await entry.fn(context, req);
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

  // Brag files are private: reachable ONLY via the authorized brag-* actions,
  // never the generic blob/record store. Block the id space from the query AND
  // the request body (POST/PUT/PATCH take the id from body.id), any body that
  // carries type='brag', and the brag type filter.
  const effId = String(id || (req.body && req.body.id) || '').toLowerCase();
  if (effId.startsWith(BRAG_PREFIX) || (req.body && req.body.type === BRAG_TYPE)) {
    context.res = { status: 403, body: { error: 'Brag files are accessible only via brag-* actions' } };
    return;
  }
  if ((req.query.filter_field || '') === 'type' && String(req.query.filter_value || '').toLowerCase() === BRAG_TYPE) {
    context.res = { status: 403, body: { error: 'Brag files are accessible only via brag-* actions' } };
    return;
  }
  // The org-hierarchy doc is the brag authorization source — server-managed
  // only. Reads are fine (directory data), but block every client write so
  // nobody can grant themselves a manager relationship and escalate brag access.
  if (effId === 'org-hierarchy' && method !== 'GET') {
    context.res = { status: 403, body: { error: 'org-hierarchy is server-managed (use ?action=graph-manager-sync)' } };
    return;
  }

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
        // Never expose brag docs through the generic store (belt-and-suspenders
        // with the id/type guards above — covers unfiltered SELECT * scans).
        result = resources.filter(r => !(r && (r.type === BRAG_TYPE || (typeof r.id === 'string' && r.id.toLowerCase().startsWith(BRAG_PREFIX)))));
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
