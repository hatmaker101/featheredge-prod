const { CosmosClient } = require('@azure/cosmos');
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

module.exports = async function (context, req) {
  if (!req.headers['x-ms-client-principal']) {
    context.res = { status: 401, body: { error: 'Unauthorised' } };
    return;
  }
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
