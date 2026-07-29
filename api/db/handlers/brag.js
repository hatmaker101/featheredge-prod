const { getContainers } = require('./shared');

const BRAG_PREFIX = 'brag:';

const BRAG_TYPE = 'brag';

const bragDocId = email => BRAG_PREFIX + String(email || '').trim().toLowerCase();

// Decode the SWA client-principal header → caller email (lowercased) or ''.

function callerEmail(req) {
  const hdr = req.headers['x-ms-client-principal'];
  if (!hdr) return '';
  try {
    const p = JSON.parse(Buffer.from(hdr, 'base64').toString('utf8'));
    return String(p.userDetails || '').trim().toLowerCase();
  } catch { return ''; }
}

// org-hierarchy map (email → manager email), cached briefly across warm calls.

let cachedOrgMap = null;

let cachedOrgMapAt = 0;

async function getOrgMap(context) {
  const now = Date.now();
  if (cachedOrgMap && now - cachedOrgMapAt < 300_000) return cachedOrgMap;
  const { container: c, error } = getContainers();
  if (error) return cachedOrgMap || {};
  try {
    const { resource } = await c.item('org-hierarchy', 'org-hierarchy').read();
    cachedOrgMap = (resource && resource.map) || {};
    cachedOrgMapAt = now;
  } catch (e) {
    if (e.code === 404) { cachedOrgMap = {}; cachedOrgMapAt = now; }
    // Transient error: keep any prior map but DON'T extend the cache window,
    // so the next call retries instead of pinning a stale/empty map for 5 min.
    else if (context) context.log.error('org-hierarchy read failed:', e.message);
  }
  return cachedOrgMap || {};
}

// Can `caller` view `owner`'s brag file? Owner, owner's manager, or manager's manager.

function canViewBrag(caller, owner, orgMap) {
  caller = (caller || '').toLowerCase();
  owner = (owner || '').toLowerCase();
  if (!caller || !owner) return false;
  if (caller === owner) return true;
  const mgr = (orgMap[owner] || '').toLowerCase();
  if (mgr && caller === mgr) return true;
  const mgr2 = mgr ? (orgMap[mgr] || '').toLowerCase() : '';
  if (mgr2 && caller === mgr2) return true;
  return false;
}


async function handleBragGet(context, req) {
  const caller = callerEmail(req);
  if (!caller) { context.res = { status: 401, body: JSON.stringify({ error: 'No caller identity' }) }; return; }
  const owner = String(req.query.user || caller).trim().toLowerCase();
  const orgMap = await getOrgMap(context);
  if (!canViewBrag(caller, owner, orgMap)) {
    context.res = { status: 403, body: JSON.stringify({ error: 'Not authorized to view this brag file' }) };
    return;
  }
  const { container: c, error } = getContainers();
  if (error) { context.res = { status: 500, body: JSON.stringify({ error }) }; return; }
  const readOnly = caller !== owner;
  try {
    const { resource } = await c.item(bragDocId(owner), bragDocId(owner)).read();
    context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ doc: resource || null, readOnly, owner }) };
  } catch (e) {
    if (e.code === 404) { context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ doc: null, readOnly, owner }) }; return; }
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}


async function handleBragSave(context, req) {
  const caller = callerEmail(req);
  if (!caller) { context.res = { status: 401, body: JSON.stringify({ error: 'No caller identity' }) }; return; }
  const doc = (req.body && req.body.doc) || req.body || {};
  const owner = String(doc.owner || '').trim().toLowerCase();
  if (!owner) { context.res = { status: 400, body: JSON.stringify({ error: 'doc.owner required' }) }; return; }
  if (caller !== owner) { context.res = { status: 403, body: JSON.stringify({ error: 'You may only edit your own brag file' }) }; return; }
  const { container: c, error } = getContainers();
  if (error) { context.res = { status: 500, body: JSON.stringify({ error }) }; return; }
  const toSave = { ...doc, id: bragDocId(owner), type: BRAG_TYPE, owner, updatedAt: new Date().toISOString() };
  try {
    const { resource } = await c.items.upsert(toSave);
    context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(resource) };
  } catch (e) {
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}


async function handleBragListVisible(context, req) {
  const caller = callerEmail(req);
  if (!caller) { context.res = { status: 401, body: JSON.stringify({ error: 'No caller identity' }) }; return; }
  const orgMap = await getOrgMap(context);
  const { container: c, error } = getContainers();
  if (error) { context.res = { status: 500, body: JSON.stringify({ error }) }; return; }
  try {
    const { resources } = await c.items.query({
      query: 'SELECT c.owner, c.ownerName, c.updatedAt, c.accomplishments FROM c WHERE c.type = @t',
      parameters: [{ name: '@t', value: BRAG_TYPE }],
    }).fetchAll();
    const files = resources
      .filter(d => canViewBrag(caller, d.owner, orgMap))
      .map(d => ({
        owner: d.owner,
        ownerName: d.ownerName || d.owner,
        updatedAt: d.updatedAt || '',
        count: Array.isArray(d.accomplishments) ? d.accomplishments.length : 0,
        relation: d.owner === caller ? 'self' : 'report',
      }));
    context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ files }) };
  } catch (e) {
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

// Merge a single accomplishment into the caller's own brag file, server-side,
// with etag optimistic concurrency + retry. Sending one accomplishment (not the
// whole doc) makes concurrent appends safe — no lost updates from read-modify-
// write races. Keyed by accomplishment id, so re-sends update rather than dupe.

async function handleBragAddAcc(context, req) {
  const caller = callerEmail(req);
  if (!caller) { context.res = { status: 401, body: JSON.stringify({ error: 'No caller identity' }) }; return; }
  const body = req.body || {};
  const owner = String(body.owner || caller).trim().toLowerCase();
  if (caller !== owner) { context.res = { status: 403, body: JSON.stringify({ error: 'You may only edit your own brag file' }) }; return; }
  const acc = body.accomplishment;
  if (!acc || !acc.id) { context.res = { status: 400, body: JSON.stringify({ error: 'accomplishment (with id) required' }) }; return; }
  const ownerName = body.ownerName || owner;
  const { container: c, error } = getContainers();
  if (error) { context.res = { status: 500, body: JSON.stringify({ error }) }; return; }
  const docId = bragDocId(owner);
  for (let attempt = 0; attempt < 4; attempt++) {
    let existing = null, etag = null;
    try { const r = await c.item(docId, docId).read(); existing = r.resource; etag = existing && existing._etag; }
    catch (e) { if (e.code !== 404) { context.res = { status: 500, body: JSON.stringify({ error: e.message }) }; return; } }
    const base = existing || { id: docId, type: BRAG_TYPE, owner, ownerName, accomplishments: [] };
    base.id = docId; base.type = BRAG_TYPE; base.owner = owner; base.ownerName = ownerName;
    base.accomplishments = Array.isArray(base.accomplishments) ? base.accomplishments : [];
    const i = base.accomplishments.findIndex(a => a.id === acc.id);
    if (i >= 0) base.accomplishments[i] = { ...base.accomplishments[i], ...acc };
    else base.accomplishments.unshift(acc);
    base.updatedAt = new Date().toISOString();
    try {
      const opts = etag ? { accessCondition: { type: 'IfMatch', condition: etag } } : { accessCondition: { type: 'IfNoneMatch', condition: '*' } };
      const { resource } = await c.items.upsert(base, opts);
      context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(resource) };
      return;
    } catch (e) {
      if (e.code === 412) continue; // concurrent writer — re-read and retry
      context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
      return;
    }
  }
  context.res = { status: 409, body: JSON.stringify({ error: 'Concurrent update conflict — try again' }) };
}

// Remove one accomplishment by id from the caller's own brag file (etag + retry).

async function handleBragRemoveAcc(context, req) {
  const caller = callerEmail(req);
  if (!caller) { context.res = { status: 401, body: JSON.stringify({ error: 'No caller identity' }) }; return; }
  const body = req.body || {};
  const owner = String(body.owner || caller).trim().toLowerCase();
  if (caller !== owner) { context.res = { status: 403, body: JSON.stringify({ error: 'You may only edit your own brag file' }) }; return; }
  const accId = body.id;
  if (!accId) { context.res = { status: 400, body: JSON.stringify({ error: 'id required' }) }; return; }
  const { container: c, error } = getContainers();
  if (error) { context.res = { status: 500, body: JSON.stringify({ error }) }; return; }
  const docId = bragDocId(owner);
  for (let attempt = 0; attempt < 4; attempt++) {
    let existing = null, etag = null;
    try { const r = await c.item(docId, docId).read(); existing = r.resource; etag = existing && existing._etag; }
    catch (e) { if (e.code === 404) { context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ removed: 0 }) }; return; } context.res = { status: 500, body: JSON.stringify({ error: e.message }) }; return; }
    existing.accomplishments = (existing.accomplishments || []).filter(a => a.id !== accId);
    existing.updatedAt = new Date().toISOString();
    try {
      const { resource } = await c.items.upsert(existing, { accessCondition: { type: 'IfMatch', condition: etag } });
      context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(resource) };
      return;
    } catch (e) {
      if (e.code === 412) continue;
      context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
      return;
    }
  }
  context.res = { status: 409, body: JSON.stringify({ error: 'Concurrent update conflict — try again' }) };
}

/* ============================================================
   MAIN HANDLER
   ============================================================ */


function primeOrgMap(map) { cachedOrgMap = map; cachedOrgMapAt = Date.now(); }


module.exports = { BRAG_PREFIX, BRAG_TYPE, bragDocId, callerEmail, getOrgMap, canViewBrag, handleBragGet, handleBragSave, handleBragListVisible, handleBragAddAcc, handleBragRemoveAcc, primeOrgMap,
  actions: {
    'brag-get': { fn: handleBragGet },
    'brag-save': { fn: handleBragSave, method: 'POST' },
    'brag-add-acc': { fn: handleBragAddAcc, method: 'POST' },
    'brag-remove-acc': { fn: handleBragRemoveAcc, method: 'POST' },
    'brag-list-visible': { fn: handleBragListVisible }
  } };
