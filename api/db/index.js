const { CosmosClient } = require('@azure/cosmos');
const { execFile } = require('child_process');
const fs   = require('fs');
const os   = require('os');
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

// Reuses fetchDirectoryRoles() (declared further below) — the exact same
// fetch that already powers the Directory Roles page and is proven to
// correctly surface Group principals for both Active and Eligible role
// assignments — instead of re-implementing the roleManagement Graph
// queries here (an earlier attempt at that silently came back empty).
async function fetchGroupRoleAssignmentsByGroup() {
  const { roles, errors } = await fetchDirectoryRoles();
  const byGroup = new Map();
  for (const role of roles) {
    for (const m of (role.members || [])) {
      if (m.type !== 'Group' || !m.id) continue;
      if (!byGroup.has(m.id)) byGroup.set(m.id, new Set());
      byGroup.get(m.id).add(m.assignmentType === 'Eligible' ? `${role.roleName} (Eligible)` : role.roleName);
    }
  }
  return { byGroup, errors };
}

async function fetchGraphGroups() {
  const token = await getGraphToken();

  // Phase 1 only: pull the group list. Members and owners are fetched
  // on-demand per group via the graph-group-members action. This keeps
  // the sync well under the 45-second SWA timeout regardless of tenant size.
  const groupsUrl = 'https://graph.microsoft.com/v1.0/groups'
    + '?$filter=' + encodeURIComponent('securityEnabled eq true')
    + '&$select=id,displayName,description,mailNickname,groupTypes,securityEnabled,membershipRule,membershipRuleProcessingState,createdDateTime'
    + '&$count=true'
    + '&$top=100';

  const rawGroups = await graphGetAllPages(token, groupsUrl);
  const errors = [];

  const groups = rawGroups.map(g => ({
    groupId: g.id,
    displayName: g.displayName || '(unnamed)',
    description: g.description || '',
    mailNickname: g.mailNickname || '',
    securityEnabled: !!g.securityEnabled,
    isM365: Array.isArray(g.groupTypes) && g.groupTypes.includes('Unified'),
    isDynamic: Array.isArray(g.groupTypes) && g.groupTypes.includes('DynamicMembership'),
    membershipRule: g.membershipRule || '',
    createdDateTime: g.createdDateTime || '',
    members: [],
    owners: [],
    membersLoaded: false
  }));

  // Role assignments (see fetchGroupRoleAssignmentsByGroup above).
  try {
    const { byGroup, errors: roleErrors } = await fetchGroupRoleAssignmentsByGroup();
    for (const g of groups) g.roleAssignments = [...(byGroup.get(g.groupId) || [])];
    for (const re of (roleErrors || [])) errors.push({ field: 'roleAssignments', error: re.error || JSON.stringify(re) });
  } catch (e) {
    errors.push({ field: 'roleAssignments', error: e.message });
  }

  // App (Enterprise app role) assignments — mirrors a group's Overview →
  // Manage → "Applications" blade. One lightweight call per group; batched
  // (not on-demand like members/owners) because the "Apps Assigned" column
  // needs this for every group up front. Batch size keeps it inside the
  // sync window for typical tenant sizes.
  const appBatchSize = 10;
  for (let i = 0; i < groups.length; i += appBatchSize) {
    const batch = groups.slice(i, i + appBatchSize);
    await Promise.all(batch.map(async (g) => {
      try {
        const raw = await graphGetAllPages(token,
          `https://graph.microsoft.com/v1.0/groups/${encodeURIComponent(g.groupId)}/appRoleAssignments?$select=resourceDisplayName&$top=999`);
        g.appAssignments = [...new Set(raw.map(a => a.resourceDisplayName).filter(Boolean))];
      } catch (e) {
        errors.push({ field: 'appRoleAssignments', groupId: g.groupId, error: e.message });
      }
    }));
  }

  return { groups, errors, syncedAt: new Date().toISOString() };
}

// Fetch members + owners for a single group — called on-demand when
// the user opens a group detail page.
async function fetchGroupMembers(groupId) {
  // Validate groupId is a well-formed GUID before embedding in URLs
  if (!groupId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(groupId)) {
    throw new Error('Invalid groupId — must be a valid GUID');
  }
  const safeGroupId = encodeURIComponent(groupId);
  const token = await getGraphToken();
  const errors = [];

  const userUrl = 'https://graph.microsoft.com/v1.0/groups/' + safeGroupId
    + '/members/microsoft.graph.user?$select=id,displayName,mail,userPrincipalName&$top=999';
  const spUrl = 'https://graph.microsoft.com/v1.0/groups/' + safeGroupId
    + '/members/microsoft.graph.servicePrincipal?$select=id,displayName,mail&$top=999';
  const deviceUrl = 'https://graph.microsoft.com/v1.0/groups/' + safeGroupId
    + '/members/microsoft.graph.device?$select=id,displayName&$top=999';
  const ownersUrl = 'https://graph.microsoft.com/v1.0/groups/' + safeGroupId
    + '/owners?$select=id,displayName,mail,userPrincipalName&$top=999';

  const [users, sps, devices, owners] = await Promise.all([
    graphGetAllPages(token, userUrl).catch(e => { errors.push({ field: 'users', error: e.message }); return []; }),
    graphGetAllPages(token, spUrl).catch(e => { errors.push({ field: 'sps', error: e.message }); return []; }),
    graphGetAllPages(token, deviceUrl).catch(e => { errors.push({ field: 'devices', error: e.message }); return []; }),
    graphGetAllPages(token, ownersUrl).catch(e => { errors.push({ field: 'owners', error: e.message }); return []; })
  ]);

  const members = [
    ...users.map(p => ({ ...normalizePrincipal(p), type: 'User' })),
    ...sps.map(p => ({ ...normalizePrincipal(p), type: 'ServicePrincipal' })),
    ...devices.map(p => ({ id: p.id, displayName: p.displayName || '(no name)', mail: '', type: 'Device', operatingSystem: '', operatingSystemVersion: '', deviceId: '', trustType: '' }))
  ];

  return {
    groupId,
    members,
    owners: owners.map(normalizePrincipal),
    memberCount: members.length,
    ownerCount: owners.length,
    membersLoaded: true,
    errors
  };
}

async function handleGraphGroupsSync(context) {
  try {
    const result = await fetchGraphGroups();
    context.res = {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(result)
    };
  } catch (e) {
    context.log.error('Graph groups sync failed:', e.message);
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

// Fetch all external (guest / B2B) user accounts for the External Access audit.
// Pulls profile fields plus signInActivity (last sign-in) so dormant guests can
// be flagged. signInActivity requires AuditLog.Read.All consent + Entra ID P1; if
// that permission is missing Graph 403s the whole query, so we retry without it.
async function fetchGraphGuests() {
  const token = await getGraphToken();

  const baseSelect = 'id,displayName,mail,userPrincipalName,accountEnabled,createdDateTime,externalUserState,externalUserStateChangeDateTime,companyName,creationType';
  const filter = '$filter=' + encodeURIComponent("userType eq 'Guest'");
  const withSignIn = 'https://graph.microsoft.com/v1.0/users?' + filter
    + '&$select=' + baseSelect + ',signInActivity'
    + '&$count=true&$top=100';

  const errors = [];
  let raw;
  try {
    raw = await graphGetAllPages(token, withSignIn);
  } catch (e) {
    // Most likely AuditLog.Read.All not consented — fall back to profile-only.
    errors.push({ field: 'signInActivity', error: e.message });
    const profileOnly = 'https://graph.microsoft.com/v1.0/users?' + filter
      + '&$select=' + baseSelect
      + '&$count=true&$top=100';
    raw = await graphGetAllPages(token, profileOnly);
  }

  const now = Date.now();
  const accounts = raw.map(u => {
    const lastSignIn = (u.signInActivity && u.signInActivity.lastSignInDateTime) || '';
    let dormantDays = null;
    if (lastSignIn) {
      const t = new Date(lastSignIn).getTime();
      if (!isNaN(t)) dormantDays = Math.floor((now - t) / 86400000);
    }
    return {
      accountId: u.id,
      displayName: u.displayName || '(no name)',
      mail: u.mail || u.userPrincipalName || '',
      userPrincipalName: u.userPrincipalName || '',
      accountEnabled: u.accountEnabled !== false,
      createdDateTime: u.createdDateTime || '',
      externalUserState: u.externalUserState || '',
      externalUserStateChangeDateTime: u.externalUserStateChangeDateTime || '',
      companyName: u.companyName || '',
      creationType: u.creationType || '',
      lastSignIn,
      dormantDays
    };
  });

  return { accounts, errors, syncedAt: new Date().toISOString() };
}

async function handleGraphGuestsSync(context) {
  try {
    const result = await fetchGraphGuests();
    context.res = {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(result)
    };
  } catch (e) {
    context.log.error('Graph guests sync failed:', e.message);
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

// Known high-privilege Microsoft Graph application permissions (app role GUIDs).
// Used to flag over-permissioned app registrations during the audit.
const GRAPH_APP_ID = '00000003-0000-0000-c000-000000000000';
const HIGH_RISK_APP_ROLES = {
  '19dbc75e-c2e2-444c-a770-ec69d8559fc7': 'Directory.ReadWrite.All',
  '9e3f62cf-ca93-4989-b6ce-bf83c28f9fe8': 'RoleManagement.ReadWrite.Directory',
  '1bfefb4e-e0b5-418b-a88f-73c46d2cc8e9': 'Application.ReadWrite.All',
  '06b708a9-e830-4db3-a914-8e69da51d44f': 'AppRoleAssignment.ReadWrite.All',
  '741f803b-c850-494e-b5df-cde7c675a1ca': 'User.ReadWrite.All',
  'e2a3a72e-5f79-4c64-b1b1-878b674786c9': 'Mail.ReadWrite',
  '810c84a8-4a9e-49e6-bf7d-12d183f40d01': 'Mail.Read',
  '62a82d76-70ea-41e2-9197-370581804d09': 'Group.ReadWrite.All',
  'b633e1c5-b582-4048-a93e-9f11b44c7e96': 'Mail.Send',
  '01d4889c-1287-42c6-ac1f-5d1e02578ef6': 'Files.Read.All',
  '75359482-378d-4052-8f01-80520e7db3cd': 'Files.ReadWrite.All'
};

// Map an application's requiredResourceAccess to flagged high-risk Graph permissions.
function appHighRiskPerms(app) {
  const flagged = [];
  let total = 0;
  for (const rra of (app.requiredResourceAccess || [])) {
    const isGraph = rra.resourceAppId === GRAPH_APP_ID;
    for (const ra of (rra.resourceAccess || [])) {
      total++;
      if (isGraph && ra.type === 'Role' && HIGH_RISK_APP_ROLES[ra.id]) flagged.push(HIGH_RISK_APP_ROLES[ra.id]);
    }
  }
  return { flagged, total };
}

// Normalise an application object: surface credential expiry + permission risk.
function normalizeApp(a) {
  const now = Date.now();
  const creds = [...(a.passwordCredentials || []).map(c => ({ ...c, kind: 'secret' })), ...(a.keyCredentials || []).map(c => ({ ...c, kind: 'cert' }))];
  let soonestExpiry = null, expiredCount = 0, expiringCount = 0;
  for (const c of creds) {
    if (!c.endDateTime) continue;
    const end = new Date(c.endDateTime).getTime();
    if (isNaN(end)) continue;
    if (!soonestExpiry || end < new Date(soonestExpiry).getTime()) soonestExpiry = c.endDateTime;
    if (end < now) expiredCount++;
    else if (end < now + 30 * 86400000) expiringCount++;
  }
  const perms = appHighRiskPerms(a);
  return {
    appObjectId: a.id,
    clientId: a.appId || '',
    displayName: a.displayName || '(unnamed)',
    createdDateTime: a.createdDateTime || '',
    signInAudience: a.signInAudience || '',
    multiTenant: /multitenant|AzureADMultipleOrgs|AzureADandPersonalMicrosoftAccount/i.test(a.signInAudience || ''),
    secretCount: (a.passwordCredentials || []).length,
    certCount: (a.keyCredentials || []).length,
    soonestExpiry,
    expiredCount,
    expiringCount,
    highRiskPerms: perms.flagged,
    permissionCount: perms.total
  };
}

async function fetchAppRegistrations() {
  const token = await getGraphToken();
  const url = 'https://graph.microsoft.com/v1.0/applications'
    + '?$select=id,appId,displayName,createdDateTime,signInAudience,passwordCredentials,keyCredentials,requiredResourceAccess'
    + '&$top=100';
  const raw = await graphGetAllPages(token, url);
  return { apps: raw.map(normalizeApp), errors: [], syncedAt: new Date().toISOString() };
}

async function handleAppRegistrationsSync(context) {
  try {
    const result = await fetchAppRegistrations();
    context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(result) };
  } catch (e) {
    context.log.error('App registrations sync failed:', e.message);
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

/* ============================================================
   ENTRA AUTH POSTURE — Conditional Access, MFA registration,
   dormant internal (member) accounts.
   ============================================================ */
function normalizeCaPolicy(p) {
  const grant = p.grantControls || {};
  const built = grant.builtInControls || [];
  const conditions = p.conditions || {};
  const apps = (conditions.applications && conditions.applications.includeApplications) || [];
  const users = (conditions.users && conditions.users.includeUsers) || [];
  return {
    policyId: p.id,
    displayName: p.displayName || '(unnamed)',
    state: p.state || '',
    requiresMfa: built.includes('mfa'),
    requiresCompliantDevice: built.includes('compliantDevice') || built.includes('domainJoinedDevice'),
    blocks: built.includes('block'),
    includesAllApps: apps.includes('All'),
    includesAllUsers: users.includes('All'),
    modifiedDateTime: p.modifiedDateTime || p.createdDateTime || ''
  };
}
async function fetchConditionalAccess() {
  const token = await getGraphToken();
  const url = 'https://graph.microsoft.com/v1.0/identity/conditionalAccess/policies'
    + '?$select=id,displayName,state,conditions,grantControls,createdDateTime,modifiedDateTime';
  const raw = await graphGetAllPages(token, url);
  return { policies: raw.map(normalizeCaPolicy), errors: [], syncedAt: new Date().toISOString() };
}
async function handleConditionalAccessSync(context) {
  try {
    const result = await fetchConditionalAccess();
    context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(result) };
  } catch (e) {
    context.log.error('Conditional Access sync failed:', e.message);
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

async function fetchMfaRegistration() {
  const token = await getGraphToken();
  const url = 'https://graph.microsoft.com/v1.0/reports/authenticationMethods/userRegistrationDetails'
    + '?$select=id,userPrincipalName,userDisplayName,isMfaRegistered,isMfaCapable,isSsprRegistered,isAdmin&$top=500';
  const raw = await graphGetAllPages(token, url);
  let total = 0, mfaRegistered = 0, mfaCapable = 0, ssprRegistered = 0, adminsNotMfa = 0;
  const notRegistered = [];
  for (const u of raw) {
    total++;
    if (u.isMfaRegistered) mfaRegistered++;
    else if (notRegistered.length < 200) notRegistered.push({ upn: u.userPrincipalName, name: u.userDisplayName, isAdmin: !!u.isAdmin });
    if (u.isMfaCapable) mfaCapable++;
    if (u.isSsprRegistered) ssprRegistered++;
    if (u.isAdmin && !u.isMfaRegistered) adminsNotMfa++;
  }
  return { summary: { total, mfaRegistered, mfaCapable, ssprRegistered, adminsNotMfa, notRegistered }, syncedAt: new Date().toISOString() };
}
async function handleMfaRegistrationSync(context) {
  try {
    const result = await fetchMfaRegistration();
    context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(result) };
  } catch (e) {
    context.log.error('MFA registration sync failed:', e.message);
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

async function fetchMemberAccounts() {
  const token = await getGraphToken();
  const baseSelect = 'id,displayName,mail,userPrincipalName,accountEnabled,createdDateTime,jobTitle,department';
  const filter = '$filter=' + encodeURIComponent("userType eq 'Member'");
  const withSignIn = 'https://graph.microsoft.com/v1.0/users?' + filter + '&$select=' + baseSelect + ',signInActivity&$count=true&$top=200';
  const errors = [];
  let raw;
  try {
    raw = await graphGetAllPages(token, withSignIn);
  } catch (e) {
    errors.push({ field: 'signInActivity', error: e.message });
    raw = await graphGetAllPages(token, 'https://graph.microsoft.com/v1.0/users?' + filter + '&$select=' + baseSelect + '&$count=true&$top=200');
  }
  const now = Date.now();
  const accounts = raw.map(u => {
    const lastSignIn = (u.signInActivity && u.signInActivity.lastSignInDateTime) || '';
    let dormantDays = null;
    if (lastSignIn) { const t = new Date(lastSignIn).getTime(); if (!isNaN(t)) dormantDays = Math.floor((now - t) / 86400000); }
    return {
      accountId: u.id, displayName: u.displayName || '(no name)', mail: u.mail || u.userPrincipalName || '',
      userPrincipalName: u.userPrincipalName || '', accountEnabled: u.accountEnabled !== false,
      createdDateTime: u.createdDateTime || '', jobTitle: u.jobTitle || '', department: u.department || '',
      lastSignIn, dormantDays
    };
  });
  return { accounts, errors, syncedAt: new Date().toISOString() };
}
async function handleMemberAccountsSync(context) {
  try {
    const result = await fetchMemberAccounts();
    context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(result) };
  } catch (e) {
    context.log.error('Member accounts sync failed:', e.message);
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

/* ============================================================
   MANAGER HIERARCHY SYNC — each member user's manager, via
   Graph $expand=manager. Used to authorize brag-file visibility
   (owner + manager + manager's manager). Uses the existing
   User.Read.All app permission. Returns a compact email→manager-
   email map that the frontend persists as the org-hierarchy blob;
   the backend reads that blob to gate brag access.
   ============================================================ */
// Scope the manager-hierarchy sync to specific Entra groups (Security, IT, …)
// rather than the whole tenant. MANAGER_SYNC_GROUP_IDS is a comma-separated
// list of group Object IDs (GUIDs); brag visibility only needs the teams that
// actually use the Brag File. A member's DIRECT manager always resolves (it
// comes from $expand=manager regardless of the manager's own group membership);
// the manager's-manager level only resolves if that person is also in a synced
// group — acceptable while the feature is scoped to these teams.
async function fetchManagerHierarchy() {
  const groupIds = (process.env.MANAGER_SYNC_GROUP_IDS || '')
    .split(',').map(s => s.trim()).filter(Boolean);
  if (!groupIds.length) {
    throw new Error('MANAGER_SYNC_GROUP_IDS not configured — set one or more Entra group Object IDs (comma-separated)');
  }
  const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const token = await getGraphToken();
  const norm = s => (s || '').trim().toLowerCase();
  const map = {};    // employee email → manager email
  const names = {};  // email → displayName (for UI)
  const errors = [];
  const seen = new Set();  // dedupe members shared across groups
  let total = 0;
  let withManager = 0;
  for (const gid of groupIds) {
    if (!GUID_RE.test(gid)) { errors.push({ groupId: gid, error: 'invalid GUID — skipped' }); continue; }
    // No $count here: combining $count with $expand on the member cast endpoint
    // trips Graph's advanced-query restriction (400, or $expand silently dropped).
    const url = 'https://graph.microsoft.com/v1.0/groups/' + encodeURIComponent(gid) +
      '/members/microsoft.graph.user?$select=id,displayName,userPrincipalName,mail' +
      '&$expand=' + encodeURIComponent('manager($select=id,displayName,userPrincipalName,mail)') +
      '&$top=100';
    let raw;
    try { raw = await graphGetAllPages(token, url); }
    catch (e) { errors.push({ groupId: gid, error: e.message }); continue; }
    for (const u of raw) {
      const email = norm(u.mail || u.userPrincipalName);
      if (!email || seen.has(email)) continue;
      seen.add(email);
      total++;
      if (u.displayName) names[email] = u.displayName;
      const mgr = u.manager;
      const mgrEmail = mgr ? norm(mgr.mail || mgr.userPrincipalName) : '';
      if (mgrEmail) {
        map[email] = mgrEmail;
        withManager++;
        if (mgr.displayName && !names[mgrEmail]) names[mgrEmail] = mgr.displayName;
      }
    }
  }
  // The org map is the SOLE server-side brag-authz source, so this sync is
  // all-or-nothing: never overwrite a good map with a partial/empty one, which
  // would silently revoke visibility. Throwing here → handleManagerSync 500s and
  // does NOT upsert, so the previously-synced map is preserved (fail-safe).
  //   - any group failing to fetch (transient throttle, 404, page-truncation) →
  //     the result is missing that group's members;
  //   - zero manager relationships (e.g. $expand silently dropped, or an empty/
  //     misconfigured group) → the map can't grant any manager/skip-level read.
  if (errors.length) {
    throw new Error('Manager sync incomplete — not overwriting org map; group errors: ' + JSON.stringify(errors));
  }
  if (!withManager) {
    throw new Error('Manager sync produced no manager relationships (' + total + ' members) — not overwriting org map');
  }
  return { map, names, total, withManager, groupIds, errors, syncedAt: new Date().toISOString() };
}
async function handleManagerSync(context) {
  try {
    const result = await fetchManagerHierarchy();
    // Persist SERVER-SIDE and block generic writes to this id: the org map is
    // the brag authorization source, so a client-writable copy would let a
    // caller grant itself manager rights and read others' brag files.
    const { container: c, error } = getContainers();
    if (error) { context.res = { status: 500, body: JSON.stringify({ error }) }; return; }
    await c.items.upsert({ id: 'org-hierarchy', ...result });
    cachedOrgMap = result.map;
    cachedOrgMapAt = Date.now();
    context.res = {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ total: result.total, withManager: result.withManager, groups: result.groupIds.length, errors: result.errors, syncedAt: result.syncedAt }),
    };
  } catch (e) {
    context.log.error('Manager hierarchy sync failed:', e.message);
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

// People list for assignee pickers — derived from the (Security-group-scoped)
// org-hierarchy names map. Read-only directory data; any SSO user may list it.
async function handleOrgPeople(context) {
  try {
    const { container: c, error } = getContainers();
    if (error) { context.res = { status: 500, body: JSON.stringify({ error }) }; return; }
    const doc = await loadStore(c, 'org-hierarchy');
    const names = (doc && doc.names) || {};
    const people = Object.entries(names)
      .map(([email, name]) => ({ email, name: name || email }))
      .sort((a, b) => a.name.localeCompare(b.name));
    context.res = {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ people, syncedAt: (doc && doc.syncedAt) || null }),
    };
  } catch (e) {
    context.log.error('org-people failed:', e.message);
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

// Notify a user they've been assigned a tech-debt item or task. Emails the
// assignee directly (+ posts to the Teams channel if configured). Best-effort:
// a failed channel never blocks the assignment save on the client.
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
function normalizeLabel(l) {
  return {
    labelId: l.id,
    name: l.name || '(unnamed)',
    description: l.description || '',
    tooltip: l.tooltip || '',
    sensitivity: l.sensitivity != null ? l.sensitivity : null,
    color: l.color || '',
    isActive: l.isActive !== false,
    parent: (l.parent && (l.parent.name || l.parent.id)) || ''
  };
}
async function fetchSensitivityLabels() {
  const token = await getGraphToken();
  // beta endpoint; app-only returns published org labels
  const url = 'https://graph.microsoft.com/beta/informationProtection/policy/labels';
  const raw = await graphGetAllPages(token, url);
  const labels = raw.map(normalizeLabel).sort((a, b) => (a.sensitivity ?? 999) - (b.sensitivity ?? 999));
  return { labels, errors: [], syncedAt: new Date().toISOString() };
}
async function handleSensitivityLabelsSync(context) {
  try {
    const result = await fetchSensitivityLabels();
    context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(result) };
  } catch (e) {
    context.log.error('Sensitivity labels sync failed:', e.message);
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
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

let cachedZiaToken = null;
let cachedZiaTokenExpiry = 0;

async function getZiaToken() {
  const now = Date.now();
  if (cachedZiaToken && now < cachedZiaTokenExpiry - 60_000) return cachedZiaToken;

  const clientId = process.env.ZSCALER_CLIENT_ID;
  const clientSecret = process.env.ZSCALER_CLIENT_SECRET;
  const vanity = process.env.ZSCALER_VANITY_DOMAIN;
  if (!clientId || !clientSecret || !vanity) {
    throw new Error('ZIA OneAPI not configured (ZSCALER_CLIENT_ID, ZSCALER_CLIENT_SECRET, ZSCALER_VANITY_DOMAIN required)');
  }

  const tokenUrl = `https://${vanity}.zslogin.net/oauth2/v1/token`;
  const form =
    'grant_type=client_credentials' +
    '&client_id=' + encodeURIComponent(clientId) +
    '&client_secret=' + encodeURIComponent(clientSecret) +
    '&audience=' + encodeURIComponent('https://api.zscaler.com');

  const res = await curlPostForm(tokenUrl, form);
  if (res.status !== 200) {
    const bodyPreview = res.body ? res.body.slice(0, 500) : '(empty body)';
    throw new Error(`ZIA token request failed: HTTP ${res.status} URL=${tokenUrl} body=${bodyPreview}`);
  }
  let parsed;
  try { parsed = JSON.parse(res.body); }
  catch (e) { throw new Error('ZIA token response not JSON'); }
  if (!parsed.access_token) throw new Error('No access_token in ZIA response');

  cachedZiaToken = parsed.access_token;
  cachedZiaTokenExpiry = now + (parsed.expires_in || 3600) * 1000;
  return cachedZiaToken;
}

// ZIA returns rule fields as objects with id/name OR arrays of such objects.
// Flatten to "name1, name2" for display.
function ziaFlatten(field, fallback) {
  if (field == null || field === '') return fallback || 'Any';
  if (Array.isArray(field)) {
    if (!field.length) return fallback || 'Any';
    return field.map(v => (v && typeof v === 'object') ? (v.name || v.id || String(v)) : String(v)).join(', ');
  }
  if (typeof field === 'object') return field.name || field.id || (fallback || 'Any');
  return String(field);
}


function ziaNormalizeRule(r) {
  // ZIA firewall rules use src/dst IP terminology, plus various reference lists
  // for users, groups, locations, departments, network services, URL categories, etc.

  // Source side: srcIps, srcIpGroups, srcIpv6Groups
  const sourceParts = [];
  if (r.srcIps && r.srcIps.length) sourceParts.push(...r.srcIps);
  if (r.srcIpGroups && r.srcIpGroups.length) sourceParts.push(...r.srcIpGroups.map(g => g.name || g.id));
  if (r.srcIpv6Groups && r.srcIpv6Groups.length) sourceParts.push(...r.srcIpv6Groups.map(g => g.name || g.id));
  const source = sourceParts.length ? sourceParts.join(', ') : 'Any';

  // Destination side: destAddresses, destIpCategories, destCountries, destIpGroups
  const destParts = [];
  if (r.destAddresses && r.destAddresses.length) destParts.push(...r.destAddresses);
  if (r.destIpGroups && r.destIpGroups.length) destParts.push(...r.destIpGroups.map(g => g.name || g.id));
  if (r.destIpv6Groups && r.destIpv6Groups.length) destParts.push(...r.destIpv6Groups.map(g => g.name || g.id));
  if (r.destCountries && r.destCountries.length) destParts.push(...r.destCountries.map(c => 'Country:' + c));
  if (r.destIpCategories && r.destIpCategories.length) destParts.push(...r.destIpCategories.map(c => 'Cat:' + c));
  const destination = destParts.length ? destParts.join(', ') : 'Any';

  // Network services (e.g., HTTP, HTTPS, SSH) — these encode protocol+port pairs
  const services = [];
  if (r.nwServices && r.nwServices.length) services.push(...r.nwServices.map(s => s.name || s.id));
  if (r.nwServiceGroups && r.nwServiceGroups.length) services.push(...r.nwServiceGroups.map(g => g.name || g.id));
  if (r.nwApplications && r.nwApplications.length) services.push(...r.nwApplications.map(a => 'App:' + a));
  const destPort = services.length ? services.join(', ') : 'Any';

  // Build notes from scoping data: users, groups, departments, locations, time windows
  const noteParts = [];
  if (r.description && r.description.trim()) noteParts.push(r.description.trim());
  if (r.locations && r.locations.length) noteParts.push('Locations: ' + r.locations.map(l => l.name || l.id).join(', '));
  if (r.locationGroups && r.locationGroups.length) noteParts.push('LocGroups: ' + r.locationGroups.map(l => l.name || l.id).join(', '));
  if (r.users && r.users.length) noteParts.push('Users: ' + r.users.map(u => u.name || u.id).join(', '));
  if (r.groups && r.groups.length) noteParts.push('Groups: ' + r.groups.map(g => g.name || g.id).join(', '));
  if (r.departments && r.departments.length) noteParts.push('Depts: ' + r.departments.map(d => d.name || d.id).join(', '));
  if (r.timeWindows && r.timeWindows.length) noteParts.push('TimeWin: ' + r.timeWindows.map(t => t.name || t.id).join(', '));
  if (r.labels && r.labels.length) noteParts.push('Labels: ' + r.labels.map(l => l.name || l.id).join(', '));
  if (r.state && r.state !== 'ENABLED') noteParts.push('⚠ ' + r.state);

  // Action mapping — ZIA uses ALLOW, BLOCK_DROP, BLOCK_RESET, BLOCK_ICMP, BYPASS, etc.
  const rawAction = (r.action || '').toUpperCase();
  let action = 'Allow';
  if (rawAction.startsWith('BLOCK')) action = 'Deny';
  else if (rawAction === 'BYPASS') action = 'Allow';

  return {
    ruleId: String(r.id || r.name),
    name: r.name || '(unnamed)',
    notes: noteParts.join(' | '),
    direction: 'Outbound', // ZIA Cloud Firewall is outbound by nature (user → internet/private)
    protocol: 'Any', // Protocol is encoded in nwServices, not a separate field
    source,
    destination,
    sourcePort: 'Any',
    destPort,
    action,
    priority: r.order || r.rank || '',
    owner: r.lastModifiedBy && r.lastModifiedBy.name ? r.lastModifiedBy.name : '',
    justification: r.description || '',
    _state: r.state || '',
    _ruleAction: r.action || '',
    _rank: r.rank,
    _accessControl: r.accessControl || ''
  };
}

async function fetchZiaRules() {
  const token = await getZiaToken();
  const url = 'https://api.zsapi.net/zia/api/v1/firewallFilteringRules';
  const res = await curlGet(url, { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' });
  if (res.status === 401) throw new Error(`ZIA 401 — token rejected. Body: ${(res.body || '').slice(0, 300)}`);
  if (res.status === 403) throw new Error(`ZIA 403 — API client lacks Firewall read permission. Body: ${(res.body || '').slice(0, 300)}`);
  if (res.status !== 200) {
    const bodyPreview = res.body ? res.body.slice(0, 500) : '(empty body)';
    throw new Error(`ZIA ${res.status}: ${bodyPreview}`);
  }
  let payload;
  try { payload = JSON.parse(res.body); }
  catch (e) { throw new Error('ZIA response not JSON: ' + (res.body || '').slice(0, 200)); }
  const rawRules = Array.isArray(payload) ? payload : (payload.list || payload.rules || payload.data || []);
  return { rules: rawRules.map(ziaNormalizeRule), errors: [] };
}

async function handleZscalerZiaSync(context) {
  try {
    const { rules, errors } = await fetchZiaRules();
    context.res = {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: { rules, errors, syncedAt: new Date().toISOString() }
    };
  } catch (e) {
    context.log.error('ZIA sync failed:', e.message);
    context.res = { status: 500, body: { error: 'ZIA fetch failed: ' + e.message } };
  }
}

/* ============================================================
   ZSCALER ZIA DLP SYNC — pulls Web DLP Rules via ZIA OneAPI.
   Reuses the same OAuth2 token as the ZIA firewall sync.

   Required env vars (same as ZIA firewall):
     ZSCALER_CLIENT_ID, ZSCALER_CLIENT_SECRET, ZSCALER_VANITY_DOMAIN

   API: GET https://api.zsapi.net/zia/api/v1/webDlpRules
   ============================================================ */

function dlpNormalizeRule(r) {
  const state = (r.state || 'ENABLED').toUpperCase();
  const rawAction = (r.action || '').toUpperCase();
  let action = 'Allow';
  if (rawAction === 'BLOCK') action = 'Block';
  else if (rawAction === 'QUARANTINE') action = 'Quarantine';
  else if (rawAction === 'COACH') action = 'Coach';

  const rawSev = (r.severity || '').replace(/^RULE_SEVERITY_/i, '');
  const severity = rawSev ? (rawSev.charAt(0).toUpperCase() + rawSev.slice(1).toLowerCase()) : 'Info';

  const dlpEngines = Array.isArray(r.dlpEngines) && r.dlpEngines.length
    ? r.dlpEngines.map(e => e.name || e.id).join(', ')
    : 'Any';

  const fileTypes = Array.isArray(r.fileTypes) && r.fileTypes.length
    ? r.fileTypes.join(', ')
    : '';

  const cloudApps = Array.isArray(r.cloudApplications) && r.cloudApplications.length
    ? r.cloudApplications.join(', ')
    : '';

  const protocols = Array.isArray(r.protocols) && r.protocols.length
    ? r.protocols.map(p => p.replace(/_RULE$/i, '')).join(', ')
    : 'Any';

  const noteParts = [];
  if (r.description && r.description.trim()) noteParts.push(r.description.trim());
  if (r.users && r.users.length) noteParts.push('Users: ' + r.users.map(u => u.name || u.id).join(', '));
  if (r.groups && r.groups.length) noteParts.push('Groups: ' + r.groups.map(g => g.name || g.id).join(', '));
  if (r.departments && r.departments.length) noteParts.push('Depts: ' + r.departments.map(d => d.name || d.id).join(', '));
  if (r.locations && r.locations.length) noteParts.push('Locations: ' + r.locations.map(l => l.name || l.id).join(', '));
  if (r.timeWindows && r.timeWindows.length) noteParts.push('TimeWin: ' + r.timeWindows.map(t => t.name || t.id).join(', '));
  if (r.withoutContentInspection) noteParts.push('No content inspection');
  if (r.matchOnly) noteParts.push('Match only');
  if (state !== 'ENABLED') noteParts.push('⚠ ' + state);

  return {
    ruleId: String(r.id || r.name),
    name: r.name || '(unnamed)',
    action,
    severity,
    state,
    dlpEngines,
    fileTypes,
    cloudApps,
    protocols,
    notes: noteParts.join(' | '),
    priority: r.order || r.rank || '',
    owner: r.lastModifiedBy && r.lastModifiedBy.name ? r.lastModifiedBy.name : '',
    _withoutContentInspection: !!r.withoutContentInspection,
    _matchOnly: !!r.matchOnly,
    _notificationTemplate: r.notificationTemplate ? (r.notificationTemplate.name || '') : '',
    _auditor: r.auditor ? (r.auditor.name || '') : ''
  };
}

async function fetchZiaDlpRules() {
  const token = await getZiaToken();
  const url = 'https://api.zsapi.net/zia/api/v1/webDlpRules';
  const res = await curlGet(url, { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' });
  if (res.status === 401) throw new Error(`ZIA DLP 401 — token rejected. Body: ${(res.body || '').slice(0, 300)}`);
  if (res.status === 403) throw new Error(`ZIA DLP 403 — API client lacks DLP read permission. Body: ${(res.body || '').slice(0, 300)}`);
  if (res.status !== 200) throw new Error(`ZIA DLP ${res.status}: ${(res.body || '').slice(0, 500)}`);
  let payload;
  try { payload = JSON.parse(res.body); }
  catch (e) { throw new Error('ZIA DLP response not JSON: ' + (res.body || '').slice(0, 200)); }
  const rawRules = Array.isArray(payload) ? payload : (payload.list || payload.rules || payload.data || []);
  return { rules: rawRules.map(dlpNormalizeRule), errors: [] };
}

async function handleZscalerDlpSync(context) {
  try {
    const { rules, errors } = await fetchZiaDlpRules();
    context.res = {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: { rules, errors, syncedAt: new Date().toISOString() }
    };
  } catch (e) {
    context.log.error('ZIA DLP sync failed:', e.message);
    context.res = { status: 500, body: { error: 'ZIA DLP fetch failed: ' + e.message } };
  }
}

/* ============================================================
   ZCC DEVICES PROBE — inspect real field/column names before building
   the real sync. ZCC calls reuse the same OneAPI token as ZIA (confirmed
   via zscaler-sdk-go source — ZCC requests route through the identical
   api.zsapi.net base, just under /zcc/... instead of /zia/...).
   SSO-only — intentionally NOT in cronAllowedActions.
   ============================================================ */
async function handleZccDevicesProbe(context, req) {
  try {
    const token = await getZiaToken();
    const base = 'https://api.zsapi.net/zcc/papi/public/v1';

    // Pagination is undocumented — try the plausible param conventions and
    // report status + count for each so a human can see which one the
    // tenant actually honors.
    const pagingCandidates = [
      { label: 'no-params',     url: `${base}/getDevices` },
      { label: 'page+pageSize', url: `${base}/getDevices?page=1&pageSize=5` },
      { label: 'pageSize-only', url: `${base}/getDevices?pageSize=5` },
    ];
    const pagingResults = [];
    let sampleDevices = null;
    for (const c of pagingCandidates) {
      const res = await curlGet(c.url, { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' }, 15);
      let parsed = null;
      try { parsed = JSON.parse(res.body); } catch (e) { /* leave null */ }
      const arr = Array.isArray(parsed) ? parsed : (parsed && (parsed.devices || parsed.list || parsed.data)) || null;
      pagingResults.push({
        label: c.label,
        status: res.status,
        count: arr ? arr.length : null,
        shapeKeys: parsed && !Array.isArray(parsed) ? Object.keys(parsed) : null,
        bodyPreview: !parsed ? (res.body || '').slice(0, 300) : undefined
      });
      if (!sampleDevices && arr && arr.length) sampleDevices = arr;
    }
    const sampleRow = sampleDevices ? sampleDevices[0] : null;

    // CSV export — Accept: text/csv got a 406 (content-negotiation reject,
    // not an auth/permission failure — Zscaler's own Go SDK never sets a
    // custom Accept for this call). Try no override, then application/json,
    // stopping at the first 200. Capped at 2 attempts — this endpoint is
    // suspected rate-limited, so we don't want to brute-force Accept values.
    const csvHeaderCandidates = [
      { label: 'no-accept-override', headers: { 'Authorization': 'Bearer ' + token } },
      { label: 'accept-application-json', headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' } },
    ];
    const csvAttempts = [];
    let csvRes = null;
    for (const c of csvHeaderCandidates) {
      const res = await curlGet(`${base}/downloadServiceStatus`, c.headers, 30);
      csvAttempts.push({ label: c.label, status: res.status, bodyPreview: res.status !== 200 ? (res.body || '').slice(0, 300) : undefined });
      if (res.status === 200) { csvRes = res; break; }
    }
    const csvLines = csvRes ? (csvRes.body || '').split('\n').filter(Boolean).slice(0, 3) : [];
    const redact = (line) => line
      .replace(/[\w.+-]+@[\w.-]+/g, (m) => m[0] + '***@' + m.split('@')[1])
      .replace(/([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}/g, 'xx:xx:xx:xx:xx:xx');
    const csvPreview = csvLines.map((l, i) => (i === 0 ? l : redact(l)));

    context.res = {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: {
        getDevices: { pagingResults, sampleFieldNames: sampleRow ? Object.keys(sampleRow) : null, sampleRow },
        downloadServiceStatus: { attempts: csvAttempts, previewLines: csvPreview },
        probedAt: new Date().toISOString()
      }
    };
  } catch (e) {
    context.log.error('ZCC devices probe failed:', e.message);
    context.res = { status: 500, body: { error: e.message } };
  }
}

/* ============================================================
   ZCC DEVICE SYNC — pulls Client Connector enrolled devices + per-device
   ZIA enabled/disabled status, merges by UDID, persists to a dedicated
   zcc-devices-data blob (own top-level blob, same tier as dlp-data /
   genai-audit-queue — device counts here are the same order of magnitude,
   no need for per-record Cosmos docs).

   Confirmed via zcc-devices-probe against the real tenant (2026-07-22):
     GET /zcc/papi/public/v1/getDevices?page=N&pageSize=N — offset paging,
       pageSize is honored, no envelope (bare array).
     GET /zcc/papi/public/v1/downloadServiceStatus — CSV, NO Accept header
       override (Accept: text/csv gets a 406). Real header confirmed:
       User,UDID,ZIA Enabled,ZIA Health,Last Seen Connected to ZIA,
       ZDX Enabled,ZDX Health,Last Seen Connected to ZDX,ZDX Version,
       ZDP Enabled,ZDP Health,Last Seen Connected to ZDP,ZDP Version,
       Keep Alive Timestamp,Device type,Device Hardware Fingerprint,
       Zscaler Client Connector Version,Registration State,Hostname,
       DC Location Method
     Note: `machineHostname`/`Hostname` show literally "Disabled" when a
     tenant privacy policy masks hostname reporting — not a bug, just means
     hostname can't be relied on as a display field for every device.
   ============================================================ */
const ZCC_BLOB = 'zcc-devices-data';

// Lenient CSV parser — respects quoted fields (Zscaler quotes every field,
// including empty ones, per the real header captured above).
function parseCsvLine(line) {
  const out = []; let cur = ''; let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}
function parseCsv(text) {
  const lines = (text || '').replace(/\r\n/g, '\n').split('\n').filter(l => l.length);
  if (!lines.length) return { header: [], rows: [] };
  return { header: parseCsvLine(lines[0]), rows: lines.slice(1).map(parseCsvLine) };
}
function findCol(header, regex) { return header.findIndex(h => regex.test(String(h || '').trim())); }

async function fetchZccPage(token, url) {
  const res = await curlGet(url, { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' }, 20);
  if (res.status === 401) throw new Error('ZCC 401 — token rejected. Body: ' + (res.body || '').slice(0, 300));
  if (res.status === 403) throw new Error('ZCC 403 — API client lacks ZCC read scope. Body: ' + (res.body || '').slice(0, 300));
  if (res.status !== 200) throw new Error(`ZCC ${res.status}: ${(res.body || '').slice(0, 500)}`);
  let payload;
  try { payload = JSON.parse(res.body); }
  catch (e) { throw new Error('ZCC response not JSON: ' + (res.body || '').slice(0, 200)); }
  return Array.isArray(payload) ? payload : (payload.devices || payload.list || payload.data || []);
}

async function fetchAllZccDevices(token) {
  const base = 'https://api.zsapi.net/zcc/papi/public/v1/getDevices';
  const seen = new Map();
  const pageSize = 500;
  for (let page = 1; page <= 50; page++) {
    const rows = await fetchZccPage(token, `${base}?page=${page}&pageSize=${pageSize}`);
    if (!rows.length) break;
    for (const r of rows) {
      const key = r.udid || `${(r.user || '').toLowerCase()}|${(r.machineHostname || '').toLowerCase()}`;
      if (!seen.has(key)) seen.set(key, r);
    }
    if (rows.length < pageSize) break;
  }
  return [...seen.values()];
}

async function fetchZccServiceStatusCsv(token) {
  // Confirmed: no Accept override works; Accept: text/csv gets a 406.
  const res = await curlGet('https://api.zsapi.net/zcc/papi/public/v1/downloadServiceStatus',
    { 'Authorization': 'Bearer ' + token }, 45);
  if (res.status !== 200) throw new Error(`ZCC CSV export ${res.status}: ${(res.body || '').slice(0, 300)}`);
  return res.body || '';
}

function zccNormalizeDevice(r) {
  return {
    udid: r.udid || '',
    hostname: r.machineHostname || '',
    user: r.user || '',
    owner: r.owner || '',
    detail: r.detail || '',
    osVersion: r.osVersion || '',
    agentVersion: r.agentVersion || '',
    manufacturer: r.manufacturer || '',
    policyName: r.policyName || '',
    registrationState: r.registrationState || '',
    registrationTime: r.registrationTime || r.registration_time || '',
    lastSeenTime: r.lastSeenTime || r.last_seen_time || '',
    vpnState: r.vpnState,
    ziaEnabled: null,     // true | false | null (unknown — CSV merge failed/no match)
    ziaHealth: '',        // e.g. 'Active' | 'Inactive'
    ziaLastSeen: '',      // e.g. '2026-07-22 19:36:43 GMT'
    offboarded: false,    // overwritten below once cross-referenced against Entra
  };
}

// Regex-based header matching, not exact strings — durability hedge in case
// Zscaler adjusts wording later. Confirmed against the real header (see
// comment above): User, UDID, ZIA Enabled, ZIA Health,
// Last Seen Connected to ZIA, Hostname, Registration State.
function zccMergeCsvStatus(devices, csvText) {
  const { header, rows } = parseCsv(csvText);
  if (!header.length) return { matched: 0, unmatched: devices.length, ziaColumnFound: false };
  const udidCol   = findCol(header, /udid/i);
  const userCol   = findCol(header, /^user$/i);
  const hostCol   = findCol(header, /hostname/i);
  const ziaCol    = findCol(header, /zia.*enable/i);
  const healthCol = findCol(header, /zia.*health/i);
  const lastSeenCol = findCol(header, /last seen connected to zia/i);
  if (ziaCol === -1) return { matched: 0, unmatched: devices.length, ziaColumnFound: false };

  const byUdid = new Map(), byUserHost = new Map();
  for (const d of devices) {
    if (d.udid) byUdid.set(d.udid, d);
    byUserHost.set(`${d.user.toLowerCase()}|${d.hostname.toLowerCase()}`, d);
  }
  const toBool = (v) => {
    const s = String(v || '').trim().toLowerCase();
    if (s === 'true') return true;
    if (s === 'false') return false;
    return null;
  };
  let matched = 0;
  for (const row of rows) {
    let dev = udidCol !== -1 ? byUdid.get(row[udidCol]) : null;
    if (!dev && userCol !== -1 && hostCol !== -1) dev = byUserHost.get(`${(row[userCol] || '').toLowerCase()}|${(row[hostCol] || '').toLowerCase()}`);
    if (dev) {
      dev.ziaEnabled = toBool(row[ziaCol]);
      dev.ziaHealth = healthCol !== -1 ? (row[healthCol] || '') : '';
      dev.ziaLastSeen = lastSeenCol !== -1 ? (row[lastSeenCol] || '') : '';
      matched++;
    }
  }
  return { matched, unmatched: devices.length - matched, ziaColumnFound: true };
}

async function handleZccDeviceSync(context, req) {
  const triggeredBy = req.headers['x-ms-client-principal'] ? 'sso-user' : 'scheduled-sync';
  const { container: target, error } = getContainers();
  if (error) { context.res = { status: 500, body: { error } }; return; }
  try {
    const now = new Date().toISOString();
    let store = await loadStore(target, ZCC_BLOB);
    if (!store) store = { id: ZCC_BLOB, syncHistory: [], notYetEnrolled: [] };

    // downloadServiceStatus is suspected rate-limited on Zscaler's side (seen: 3
    // successful pulls, then a 4th within ~18h came back empty). A failed/empty
    // fetch this run should NOT visibly regress every device to "Unknown" — carry
    // forward each device's last known ZIA status (by UDID) as the starting point;
    // a fresh CSV match below overwrites it per-device when this run succeeds.
    const prevZiaByUdid = new Map();
    for (const r of Object.values(store.byUser || {})) for (const d of r.devices || []) if (d.udid) prevZiaByUdid.set(d.udid, d);
    for (const d of store.unassignedDevices || []) if (d.udid) prevZiaByUdid.set(d.udid, d);
    // Same carry-forward idea for hire date (by user key, not device — hire date is a
    // person attribute, and doesn't change once set, so this only matters on a Graph failure).
    const prevHireDateByUser = new Map();
    for (const [key, rec] of Object.entries(store.byUser || {})) if (rec.hireDate) prevHireDateByUser.set(key, rec.hireDate);

    const token = await getZiaToken();
    const rawDevices = await fetchAllZccDevices(token);
    const devices = rawDevices.map(zccNormalizeDevice);
    for (const d of devices) {
      const prev = d.udid && prevZiaByUdid.get(d.udid);
      if (prev && prev.ziaEnabled !== null) {
        d.ziaEnabled = prev.ziaEnabled; d.ziaHealth = prev.ziaHealth; d.ziaLastSeen = prev.ziaLastSeen;
      }
    }

    let csvStats = { matched: 0, unmatched: devices.length, ziaColumnFound: false };
    let csvError = null;
    try { csvStats = zccMergeCsvStatus(devices, await fetchZccServiceStatusCsv(token)); }
    catch (e) { csvError = e.message; context.log.error('ZCC CSV export failed (device list still synced, prior ZIA status carried forward):', e.message); }
    // Devices with a known status (fresh or carried forward) minus this run's fresh
    // matches = still relying on a carried-forward value from a previous sync.
    const carriedForward = devices.filter(d => d.ziaEnabled !== null).length - csvStats.matched;

    // Entra cross-reference — two things, one Graph pull. Reuses the same
    // enabled-directory-users source as the PIM companion picker rather than a
    // fresh Graph query. Entra's Users API isn't rate-limited like the ZCC CSV
    // export, but on any failure we still carry prior results forward rather
    // than silently dropping the signal.
    //   1. Offboarding: a user whose device is still enrolled in ZCC after their
    //      Entra account is disabled/removed is exactly the gap this flag exists
    //      to catch.
    //   2. New-hire enrollment gap: an Entra account created within the last
    //      NEW_HIRE_WINDOW_DAYS with NO device anywhere in ZCC (not just this
    //      user's own devices — the full fleet) means Zscaler never
    //      auto-enrolled them — the exact known gap this list exists to catch,
    //      before it silently ages out of anyone's attention.
    const NEW_HIRE_WINDOW_DAYS = 14;
    let candidates = null;
    try { candidates = await fetchCompanionCandidates(); }
    catch (e) { context.log.error('ZCC Entra cross-reference failed (offboarded flags + new-hire list carried forward):', e.message); }

    let hireDateByUser = new Map();
    if (candidates) {
      const enabledSet = new Set();
      for (const c of candidates) {
        if (c.upn) enabledSet.add(c.upn.toLowerCase());
        if (c.mail) enabledSet.add(c.mail.toLowerCase());
        if (c.hireDate) {
          if (c.upn) hireDateByUser.set(c.upn.toLowerCase(), c.hireDate);
          if (c.mail) hireDateByUser.set(c.mail.toLowerCase(), c.hireDate);
        }
      }
      for (const d of devices) d.offboarded = !!d.user && !enabledSet.has(d.user.toLowerCase());

      const deviceUserSet = new Set(devices.map(d => (d.user || '').toLowerCase()).filter(Boolean));
      const cutoff = Date.now() - NEW_HIRE_WINDOW_DAYS * 86400000;
      store.notYetEnrolled = candidates
        .filter(c => {
          const created = Date.parse(c.createdDateTime || '');
          if (!created || created < cutoff) return false;
          const upn = (c.upn || '').toLowerCase(), mail = (c.mail || '').toLowerCase();
          return !(upn && deviceUserSet.has(upn)) && !(mail && deviceUserSet.has(mail));
        })
        .map(c => ({ displayName: c.displayName, upn: c.upn, mail: c.mail, createdDateTime: c.createdDateTime, hireDate: c.hireDate || '' }));
    } else {
      for (const d of devices) { const prev = d.udid && prevZiaByUdid.get(d.udid); d.offboarded = prev ? !!prev.offboarded : false; }
      // store.notYetEnrolled intentionally left untouched — carried forward from the prior sync.
    }

    const byUser = {}; const unassigned = [];
    for (const d of devices) {
      if (!d.user) { unassigned.push(d); continue; }
      const key = d.user.toLowerCase();
      if (!byUser[key]) byUser[key] = { user: d.user, devices: [], hireDate: hireDateByUser.get(key) || prevHireDateByUser.get(key) || '' };
      byUser[key].devices.push(d);
    }

    store.id = ZCC_BLOB;
    store.syncedAt = now;
    if (csvStats.matched > 0) store.ziaRefreshedAt = now;
    store.byUser = byUser;
    store.unassignedDevices = unassigned;
    store.syncHistory = store.syncHistory || [];
    store.syncHistory.push({
      id: genId(), runAt: now, triggeredBy,
      deviceCount: devices.length, userCount: Object.keys(byUser).length,
      csvMatched: csvStats.matched, csvUnmatched: csvStats.unmatched, ziaColumnFound: csvStats.ziaColumnFound,
      carriedForward, csvError
    });

    let persisted = false, persistError = null;
    try { await target.items.upsert(store); persisted = true; }
    catch (e) { persistError = e.message; context.log.error('ZCC persist failed:', e.message); }

    context.res = {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: {
        deviceCount: devices.length, userCount: Object.keys(byUser).length, unassignedCount: unassigned.length,
        csv: { ...csvStats, carriedForward, csvError }, persisted, persistError, syncedAt: now,
        ziaRefreshedAt: store.ziaRefreshedAt || null
      }
    };
  } catch (e) {
    context.log.error('ZCC device sync failed:', e.message);
    context.res = { status: 500, body: { error: 'ZCC sync failed: ' + e.message } };
  }
}

/* DLP auto-sync — fetch + merge + persist to separate dlp-data blob */
const DLP_BLOB = 'dlp-data';

/* ============================================================
   NSS HTTP FEED RECEIVER
   Zscaler NSS posts JSON batches to /api/db?action=nss-ingest.
   Auth: x-featheredge-cron-secret header (same secret as cron).
   The NSS feed template excludes prompt and full urlPath.
   We still strip defensively before any persistence.
   ============================================================ */
async function handleNssIngest(context, req) {
  const { container: target, error } = getContainers();
  if (error) { context.res = { status: 500, body: JSON.stringify({ error }) }; return; }

  try {
    const now = new Date().toISOString();

    // Parse body — NSS sends either a JSON array or an object keyed by recordid.
    // Empty body = Zscaler connectivity test probe — return 200 immediately so the
    // test passes. No auth required for an empty body since nothing is written.
    let raw = req.body;
    if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch (e) { raw = null; } }
    if (!raw || (Array.isArray(raw) && raw.length === 0) || (typeof raw === 'string' && raw.trim() === '')) {
      context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ok: true, accepted: 0 }) };
      return;
    }

    // Normalise to array of records.
    // NSS default template wraps each record in {"sourcetype":"zscalernss-web","event":{...}}
    // Unwrap if present, then handle both array and bare-object shapes.
    let rows = [];
    const unwrap = r => (r && typeof r === 'object' && r.event) ? r.event : r;
    if (Array.isArray(raw)) {
      rows = raw.map(unwrap);
    } else if (typeof raw === 'object' && raw.event) {
      rows = [raw.event]; // single wrapped record
    } else if (typeof raw === 'object') {
      rows = [raw]; // already flat
    }

    if (!rows.length) { context.res = { status: 200, body: JSON.stringify({ accepted: 0 }) }; return; }

    let store = await loadStore(target, GENAI_QUEUE_BLOB);
    if (!store) store = { id: GENAI_QUEUE_BLOB, records: [], syncHistory: [] };
    store.records     = store.records     || [];
    store.syncHistory = store.syncHistory || [];

    let added = 0, updated = 0, skipped = 0;

    for (const row of rows) {
      // Belt-and-suspenders: skip anything that slipped through the feed filter
      const action = String(row.action || '').toLowerCase();
      if (action && action.includes('block')) { skipped++; continue; }

      // event_id is the recordid in the default NSS template
      const recordid = String(row.event_id || row.recordid || row.id || '');
      if (!recordid) { skipped++; continue; }

      // Defensively drop prompt and url (full path) even if they slip into the feed
      const safeRow = Object.assign({}, row);
      delete safeRow.prompt;
      delete safeRow.url;

      // epochtime is seconds; fall back to parsing the datetime string
      const ts = safeRow.epochtime
        ? Number(safeRow.epochtime) * 1000
        : (safeRow.datetime ? new Date(safeRow.datetime).getTime() : 0);

      // Field name mapping: NSS default template JSON keys → our schema
      // hostname = domain only (ehost), pagerisk = risk score, dlpengine/dlpdictionaries as-is
      const record = {
        id:                   recordid,
        statusId:             recordid,
        logTimestamp:         ts,
        userName:             String(safeRow.user              || ''),
        departmentName:       String(safeRow.department        || ''),
        locationName:         String(safeRow.location          || ''),
        urlDomain:            String(safeRow.hostname          || ''),
        urlCategory:          String(safeRow.urlcategory       || ''),
        appClass:             String(safeRow.appclass          || ''),
        application:          String(safeRow.appname           || ''),
        applicationStatus:    String(safeRow.app_status        || ''),
        action:               String(safeRow.action            || ''),
        bytesSent:            Number(safeRow.requestsize)      || 0,
        bytesReceived:        Number(safeRow.responsesize)     || 0,
        bytesTotal:           Number(safeRow.transactionsize)  || 0,
        dlpEngine:            safeRow.dlpengine      ? String(safeRow.dlpengine).split(',').map(s => s.trim()).filter(Boolean)      : [],
        dlpDictionaries:      safeRow.dlpdictionaries ? String(safeRow.dlpdictionaries).split(',').map(s => s.trim()).filter(Boolean) : [],
        riskScore:            Number(safeRow.pagerisk)         || 0,
        riskIndex:            Number(safeRow.pagerisk)         || 0,
        threatCategory:       String(safeRow.threatcategory    || ''),
        threatName:           String(safeRow.threatname        || ''),
        promptClassification: String(safeRow.promptclassification || ''),
        isSslDecrypted:       true,
        prompt_present:       true,
        ingestSource:         'nss-http-feed',
        lastSyncedAt:         now,
      };
      record.priority_score = gqComputePriority(record);

      const idx = store.records.findIndex(r => r.id === recordid);
      if (idx >= 0) {
        record.disposition = store.records[idx].disposition;
        record.createdAt   = store.records[idx].createdAt || now;
        store.records[idx] = record;
        updated++;
      } else {
        record.disposition = { status: 'new', by: '', at: '', note: '' };
        record.createdAt   = now;
        store.records.push(record);
        added++;
      }
    }

    store.syncHistory.push({ id: genId(), runAt: now, added, updated, skipped, total: rows.length, triggeredBy: 'nss-http-feed' });
    store.id = GENAI_QUEUE_BLOB;
    await target.items.upsert(store);

    context.res = {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accepted: added + updated, added, updated, skipped, total: rows.length }),
    };
  } catch (e) {
    context.res = { status: 500, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: e.message }) };
  }
}

/* ============================================================
   GENAI INGEST — Zscaler OneAPI ZINSIGHTS
   Pulls allowed GenAI prompt-present transactions and upserts
   metadata to genai-audit-queue blob. Prompt / urlPath stripped
   at ingest; never persisted or logged.

   Requires: ZINSIGHTS Reader role on the OAuth2 client.

   ZINSIGHTS_LIST_URL: set once the list/search XHR is captured
   from Web Insights console with GenAI filter applied (see §7
   of zscaler-genai-audit-plan.md). Leave null to get a clear
   503 with instructions rather than a silent failure.
   ============================================================ */
const GENAI_QUEUE_BLOB = 'genai-audit-queue';
const ZINSIGHTS_ENDPOINT = 'https://api.zsapi.net/private/zia/zsapi/v1/transactionData/webRequest';

function gqComputePriority(row) {
  let score = 0;
  // DLP engine hit — healthcare/PHI engines score highest
  const engines = (Array.isArray(row.dlpEngine) ? row.dlpEngine : []).map(e => String(e).toLowerCase());
  if (engines.length) {
    if (engines.some(e => e.includes('phi') || e.includes('healthcare') || e.includes('hipaa'))) score += 100;
    else score += 60;
  }
  // DLP dictionaries — each dict is a signal
  const dicts = Array.isArray(row.dlpDictionaries) ? row.dlpDictionaries : [];
  score += Math.min(dicts.length * 10, 50);
  // Unsanctioned app
  if (String(row.applicationStatus || '').toUpperCase().includes('UNSANCTIONED')) score += 30;
  // Prompt classification of interest
  const cls = String(row.promptClassification || '').toLowerCase();
  if (cls && cls !== 'none' && cls !== '') score += 20;
  // Risk signals
  score += Math.min(row.riskIndex || 0, 10) * 2;
  score += Math.min(Math.floor((row.riskScore || 0) / 10), 10);
  // No SSL decryption = coverage gap, flag distinctly
  if (row.isSslDecrypted === false) score += 15;
  return score;
}

async function handleGenAiIngest(context, req) {
  const { container: target, error } = getContainers();
  if (error) { context.res = { status: 500, body: JSON.stringify({ error }) }; return; }

  try {
    const token = await getZiaToken();
    const triggeredBy = req.headers['x-ms-client-principal'] ? 'sso-user' : 'scheduled-sync';

    // Incremental: pull since last sync, or last 24h on first run
    let store = await loadStore(target, GENAI_QUEUE_BLOB);
    if (!store) store = { id: GENAI_QUEUE_BLOB, records: [], syncHistory: [] };
    store.records = store.records || [];
    store.syncHistory = store.syncHistory || [];

    const lastRun = store.syncHistory.length
      ? store.syncHistory[store.syncHistory.length - 1].runAt
      : null;
    const endMs = Date.now();
    const startMs = lastRun ? new Date(lastRun).getTime() : endMs - 24 * 60 * 60 * 1000;

    // Step 1 — submit async job. pageSize matches what the console sends.
    const submitBody = JSON.stringify({
      startTime: startMs,
      endTime: endMs,
      pageSize: '1000',
      prompt: { matchType: 'NOT_NULL', value: 'yes' },
    });
    const submitRes = await curlPostJson(ZINSIGHTS_ENDPOINT, submitBody, 'Bearer ' + token, 15);
    if (submitRes.status !== 200) throw new Error(`Submit ${submitRes.status}: ${submitRes.body.slice(0, 300)}`);
    const submitParsed = JSON.parse(submitRes.body);
    const statusId = submitParsed.statusId;
    if (!statusId) throw new Error('No statusId in submit response: ' + submitRes.body.slice(0, 200));

    // Step 2 — poll until COMPLETE (max 6 × 5s = 30s, leaving headroom inside the 45s limit)
    const pollUrl = `${ZINSIGHTS_ENDPOINT}?statusId=${statusId}`;
    let pollResult = null;
    for (let i = 0; i < 6; i++) {
      await new Promise(r => setTimeout(r, 5000));
      const pollRes = await curlGet(pollUrl, { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' }, 10);
      if (pollRes.status !== 200) throw new Error(`Poll ${pollRes.status}: ${pollRes.body.slice(0, 200)}`);
      const p = JSON.parse(pollRes.body);
      if (p.taskInfo && p.taskInfo.status === 'COMPLETE') { pollResult = p; break; }
    }
    if (!pollResult) throw new Error('Poll timed out — job still EXECUTING after 30s');

    const allRows = (pollResult.transactionData && pollResult.transactionData.transactions) || [];

    let added = 0, updated = 0;
    const now = new Date().toISOString();

    for (const row of allRows) {
      // Skip blocked transactions — allowed traffic audit only
      const action = String(row.action || row.policyAction || '').toLowerCase();
      if (action && action.includes('block')) continue;

      const statusId = row.statusId || row.statusid || row.status_id || row.id;
      if (!statusId) continue;

      // Project to safe schema — prompt and urlPath are intentionally excluded
      const record = {
        id: String(statusId),
        statusId: String(statusId),
        logTimestamp: row.logTimestamp || row.timestamp || 0,
        eventTimestamp: row.eventTimestamp || 0,
        userName: row.userName || row.user || '',
        departmentName: row.departmentName || row.department || '',
        locationName: row.locationName || row.location || '',
        // urlPath excluded per guardrail — domain only
        urlDomain: row.urlDomain || (row.url ? String(row.url).split('/')[2] || '' : ''),
        urlCategory: row.urlCategory || '',
        appClass: row.appClass || row.cloudApplicationClass || '',
        application: row.application || row.cloudApplication || '',
        applicationStatus: row.applicationStatus || '',
        applicationActivity: row.applicationActivity || '',
        promptClassification: row.promptClassification || '',
        riskIndex: Number(row.riskIndex) || 0,
        riskScore: Number(row.riskScore) || 0,
        bytesSent: Number(row.bytesSent || row.sentBytes) || 0,
        bytesReceived: Number(row.bytesReceived || row.receivedBytes) || 0,
        bytesTotal: Number(row.bytesTotal || row.totalBytes) || 0,
        dlpEngine: Array.isArray(row.dlpEngine) ? row.dlpEngine : (row.dlpEngine ? [String(row.dlpEngine)] : []),
        dlpDictionaries: Array.isArray(row.dlpDictionaries) ? row.dlpDictionaries : (row.dlpDictionaries ? [String(row.dlpDictionaries)] : []),
        threatCategory: row.threatCategory || '',
        threatName: row.threatName || '',
        isSslDecrypted: row.isSslDecrypted !== undefined ? Boolean(row.isSslDecrypted) : true,
        urlFilteringPolicyName: row.urlFilteringPolicyName || '',
        action: row.action || row.policyAction || '',
        prompt_present: true,
        lastSyncedAt: now,
      };
      record.priority_score = gqComputePriority(record);

      const idx = store.records.findIndex(r => r.id === record.id);
      if (idx >= 0) {
        record.disposition = store.records[idx].disposition;
        record.createdAt = store.records[idx].createdAt || now;
        store.records[idx] = record;
        updated++;
      } else {
        record.disposition = { status: 'new', by: '', at: '', note: '' };
        record.createdAt = now;
        store.records.push(record);
        added++;
      }
    }

    store.syncHistory.push({ id: genId(), runAt: now, added, updated, total: allRows.length, triggeredBy });
    store.id = GENAI_QUEUE_BLOB;
    await target.items.upsert(store);

    context.res = {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ added, updated, total: allRows.length, syncedAt: now }),
    };
  } catch (e) {
    context.res = { status: 500, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: e.message }) };
  }
}

/* ZINSIGHTS endpoint discovery probe — tries plausible OneAPI paths with
   Bearer token to find the list/search endpoint and its response shape.
   Reports 200s and any non-404 responses (403 RBA_LIMITED confirms the
   path exists but needs the ZINSIGHTS Reader role on the OAuth client). */
async function handleZinsightsProbe(context, req) {
  // Phase 1: test Bearer token auth on the confirmed /private/ path via POST submit.
  // The retrieve URL (GET ?statusId=...) is known — we need to confirm:
  //   a) Bearer token accepted on api.zsapi.net/private/... (vs session-cookie-only)
  //   b) The submit POST returns a statusId we can then poll
  // Phase 2: if submit succeeds, poll once to see the response shape (without storing anything).
  try {
    const token = await getZiaToken();
    const endpoint = 'https://api.zsapi.net/private/zia/zsapi/v1/transactionData/webRequest';
    const endMs = Date.now();
    const startMs = endMs - 60 * 60 * 1000; // 1h window, small

    // Step 1 — submit job with Bearer token
    const submitBody = JSON.stringify({
      startTime: startMs,
      endTime: endMs,
      pageSize: '5',
      prompt: { matchType: 'NOT_NULL', value: 'yes' },
    });
    const submitRes = await curlPostJson(endpoint, submitBody, 'Bearer ' + token, 15);
    let submitParsed = null;
    try { submitParsed = JSON.parse(submitRes.body); } catch (e) { /* raw */ }

    if (submitRes.status !== 200 || !submitParsed || !submitParsed.statusId) {
      context.res = {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          verdict: (submitRes.status === 401 || submitRes.status === 403)
            ? 'bearer_rejected — needs ZINSIGHTS Reader role or /private/ path session-cookie-only'
            : 'submit_failed',
          submitStatus: submitRes.status,
          submitBody: submitParsed || submitRes.body.slice(0, 500),
          probedAt: new Date().toISOString(),
        }),
      };
      return;
    }

    // Step 2 — poll once (up to 20s) to see the row shape, then DISCARD everything
    const statusId = submitParsed.statusId;
    const pollUrl = `${endpoint}?statusId=${statusId}`;
    let pollResult = null;
    for (let i = 0; i < 4; i++) {
      await new Promise(r => setTimeout(r, 5000));
      const pollRes = await curlGet(pollUrl, { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' }, 10);
      let p = null;
      try { p = JSON.parse(pollRes.body); } catch (e) { /* raw */ }
      if (p && p.taskInfo && p.taskInfo.status === 'COMPLETE') { pollResult = p; break; }
    }

    // Return field names only from sample rows — never log or return actual values
    const sampleRow = pollResult && pollResult.transactionData && pollResult.transactionData.transactions
      ? pollResult.transactionData.transactions[0]
      : null;
    const fieldNames = sampleRow ? Object.keys(sampleRow) : null;

    context.res = {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        verdict: pollResult ? 'bearer_accepted' : 'submit_ok_poll_timeout',
        statusId,
        rowCount: pollResult ? (pollResult.transactionData.transactions || []).length : null,
        fieldNames, // field names only — no values, no prompt content
        taskInfo: pollResult ? pollResult.taskInfo : null,
        probedAt: new Date().toISOString(),
      }),
    };
  } catch (e) {
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

/* ZINSIGHTS GraphQL probe — fetches tokens with each candidate ZINSIGHTS scope
   variant, then tries the introspection query against the confirmed live endpoints.
   Tells us both which scope format ZIdentity accepts AND which GraphQL URL responds. */
async function handleZinsightsGraphqlProbe(context, req) {
  try {
    const clientId     = process.env.ZSCALER_CLIENT_ID;
    const clientSecret = process.env.ZSCALER_CLIENT_SECRET;
    const vanity       = process.env.ZSCALER_VANITY_DOMAIN;
    if (!clientId || !clientSecret || !vanity) throw new Error('Zscaler creds not configured');

    const tokenUrl = `https://${vanity}.zslogin.net/oauth2/v1/token`;
    const introspection = JSON.stringify({
      query: '{ __schema { queryType { fields { name description } } } }'
    });

    // Try each scope variant — ZIdentity may require any of these formats.
    // Also include no-scope baseline to show before/after comparison.
    const scopeVariants = [
      '',                          // baseline (current behaviour — no scope)
      'ZINSIGHTS_Reader',
      'ZINSIGHTS Reader',
      'Role:ZINSIGHTS Reader',
      'zinsights_reader',
      'zinsights',
      'ZINSIGHTS',
    ];

    // GraphQL endpoints confirmed non-404 in previous probe
    const graphqlUrls = [
      'https://api.zsapi.net/graphql',
      'https://api.zsapi.net/zinsights/graphql',
      'https://api.zsapi.net/zinsights/v1/graphql',
      'https://api.zsapi.net/private/zia/zsapi/v1/graphql',
    ];

    // First: decode the baseline (no-scope) token to see what claims/scopes it carries.
    // JWT payload is the middle base64url segment.
    const baseForm = 'grant_type=client_credentials'
      + '&client_id='     + encodeURIComponent(clientId)
      + '&client_secret=' + encodeURIComponent(clientSecret)
      + '&audience='      + encodeURIComponent('https://api.zscaler.com');
    const baseRes = await curlPostForm(tokenUrl, baseForm);
    let baseToken = null, tokenClaims = null;
    if (baseRes.status === 200) {
      try {
        baseToken = JSON.parse(baseRes.body).access_token;
        const parts = baseToken.split('.');
        if (parts.length === 3) {
          const payload = Buffer.from(parts[1], 'base64url').toString('utf8');
          tokenClaims = JSON.parse(payload);
        }
      } catch (e) { tokenClaims = { parseError: e.message }; }
    }

    const results = [];
    for (const scope of scopeVariants) {
      const form = 'grant_type=client_credentials'
        + '&client_id='     + encodeURIComponent(clientId)
        + '&client_secret=' + encodeURIComponent(clientSecret)
        + '&audience='      + encodeURIComponent('https://api.zscaler.com')
        + (scope ? '&scope=' + encodeURIComponent(scope) : '');

      const tokRes = await curlPostForm(tokenUrl, form);
      if (tokRes.status !== 200) {
        results.push({ scope, tokenStatus: tokRes.status, note: 'token request failed — scope likely invalid' });
        continue;
      }
      let tok;
      try { tok = JSON.parse(tokRes.body).access_token; } catch (e) { continue; }

      // Try introspection against each live GraphQL URL with this token
      for (const url of graphqlUrls) {
        const res = await curlPostJson(url, introspection, 'Bearer ' + tok, 10);
        let body = null;
        try { body = JSON.parse(res.body); } catch (e) { body = res.body.slice(0, 400); }
        if (res.status !== 401) {
          results.push({ scope: scope || '(none)', url, status: res.status, body });
        }
      }
    }

    const hits = results.filter(r => r.status === 200);
    context.res = {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        verdict: hits.length ? 'graphql_found' : 'all_401_try_adding_scope_in_zidentity',
        hits,
        nonFourOhFours: results,
        // JWT claims from baseline token — look at 'scp', 'scope', or 'roles' fields
        // to find the exact scope identifiers ZIdentity is issuing
        tokenClaims,
        probedAt: new Date().toISOString(),
      }),
    };
  } catch (e) {
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

function mergeDlpPoliciesServer(store, incoming, sourceLabel, triggeredBy) {
  const now = new Date().toISOString();
  incoming = (incoming || []).filter(r => r && r.ruleId);
  const incomingIds = new Set(incoming.map(r => r.ruleId));
  let added = 0, updated = 0, stale = 0;

  for (const inc of incoming) {
    const existing = (store.policies || []).find(p => p.ruleId === inc.ruleId);
    if (existing) {
      existing.name = inc.name ?? existing.name;
      existing.action = inc.action ?? existing.action;
      existing.severity = inc.severity ?? existing.severity;
      existing.state = inc.state ?? existing.state;
      existing.dlpEngines = inc.dlpEngines ?? existing.dlpEngines;
      existing.fileTypes = inc.fileTypes ?? existing.fileTypes;
      existing.cloudApps = inc.cloudApps ?? existing.cloudApps;
      existing.protocols = inc.protocols ?? existing.protocols;
      existing.notes = inc.notes ?? existing.notes;
      existing.priority = inc.priority ?? existing.priority;
      if (existing.compliance === 'Stale') existing.compliance = 'Needs Review';
      existing.lastSyncedAt = now;
      existing.lastSyncSource = sourceLabel;
      existing.updatedAt = now;
      existing.updatedBy = triggeredBy;
      updated++;
    } else {
      store.policies.push({
        id: genId(),
        ruleId: inc.ruleId,
        name: inc.name || '',
        action: inc.action || 'Allow',
        severity: inc.severity || 'Info',
        state: inc.state || 'ENABLED',
        dlpEngines: inc.dlpEngines || '',
        fileTypes: inc.fileTypes || '',
        cloudApps: inc.cloudApps || '',
        protocols: inc.protocols || 'Any',
        notes: inc.notes || '',
        priority: inc.priority || '',
        owner: inc.owner || '',
        compliance: 'Needs Review',
        justification: '',
        extraNotes: '',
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

  for (const p of (store.policies || [])) {
    if (!incomingIds.has(p.ruleId) && p.compliance !== 'Stale') {
      p.compliance = 'Stale';
      p.staleSince = now;
      stale++;
    }
  }

  store.syncHistory = store.syncHistory || [];
  store.syncHistory.push({ id: genId(), source: sourceLabel, runAt: now, added, updated, stale, triggeredBy });
  return { added, updated, stale };
}

async function handleDlpAutoSync(context, req) {
  const triggeredBy = req.headers['x-ms-client-principal'] ? 'sso-user' : 'scheduled-sync';
  const { container: target, error } = getContainers();
  if (error) { context.res = { status: 500, body: { error } }; return; }

  let store = await loadStore(target, DLP_BLOB);
  if (!store) {
    store = { id: DLP_BLOB, policies: [], findings: [], reviews: [], syncHistory: [], config: { nextFindingNumber: 1 } };
  }
  store.policies = store.policies || [];
  store.syncHistory = store.syncHistory || [];

  let fetchResult;
  try {
    fetchResult = await fetchZiaDlpRules();
  } catch (e) {
    context.log.error('DLP auto-sync failed:', e.message);
    context.res = { status: 500, body: { error: 'DLP fetch failed: ' + e.message } };
    return;
  }

  const counts = mergeDlpPoliciesServer(store, fetchResult.rules, 'API: Zscaler ZIA DLP (scheduled)', triggeredBy);
  store.id = DLP_BLOB;
  let persisted = false;
  let persistError = null;
  try {
    await target.items.upsert(store);
    persisted = true;
  } catch (e) {
    persistError = e.message;
    context.log.error('DLP persist failed:', e.message);
  }

  context.res = {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
    body: {
      fetched: fetchResult.rules.length,
      added: counts.added,
      updated: counts.updated,
      stale: counts.stale,
      upstreamErrors: fetchResult.errors,
      persisted,
      persistError,
      syncedAt: new Date().toISOString()
    }
  };
}

/* ============================================================
   FRESHSERVICE CHANGE REQUEST SUBMIT — creates a Change in
   FreshService via POST /api/v2/changes. Basic Auth with API key.

   Required env vars:
     FRESHSERVICE_DOMAIN   e.g. hummingbird.freshservice.com
     FRESHSERVICE_API_KEY  Agent API key (recommend a dedicated
                           service agent, not a person's key)

   POST body (req.body) expected from front-end:
   {
     crNumber, platform, ruleIds, changeType, risk, scheduled,
     description, rollback, notes
   }
   These come straight from the change request modal.
   ============================================================ */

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

const FW_BLOB = 'firewall-data.json';

// Each source descriptor: how to fetch it, what platform string to
// match against in the stored data, and a human label for sync history.
const SYNC_SOURCES = {
  'azure': {
    platform: 'Azure NSG',
    fetch: fetchAzureNsgRules,
    source: 'API: Azure REST (scheduled)'
  },
  'sentinelone': {
    platform: 'SentinelOne',
    fetch: fetchS1Rules,
    source: 'API: SentinelOne (scheduled)'
  },
  'zscaler': {
    platform: 'Zscaler',
    fetch: fetchZiaRules,
    source: 'API: Zscaler ZIA (scheduled)'
  }
};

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

async function fetchRoleAssignmentsForSubscription(subId, token) {
  const apiVersion = '2022-04-01';
  // Fetch all role assignments, expand principal details
  const url = `https://management.azure.com/subscriptions/${encodeURIComponent(subId)}/providers/Microsoft.Authorization/roleAssignments?api-version=${apiVersion}&%24expand=principalWithDetails`;
  const res = await curlGet(url, { 'Authorization': 'Bearer ' + token });
  if (res.status !== 200) throw new Error(`ARM ${res.status}: ${res.body.slice(0, 300)}`);
  let payload;
  try { payload = JSON.parse(res.body); } catch (e) { throw new Error('ARM response not JSON'); }
  return payload.value || [];
}

async function fetchRoleDefinitionsForSubscription(subId, token) {
  const apiVersion = '2022-04-01';
  const url = `https://management.azure.com/subscriptions/${encodeURIComponent(subId)}/providers/Microsoft.Authorization/roleDefinitions?api-version=${apiVersion}`;
  const res = await curlGet(url, { 'Authorization': 'Bearer ' + token });
  if (res.status !== 200) return {};
  let payload;
  try { payload = JSON.parse(res.body); } catch (e) { return {}; }
  const map = {};
  for (const rd of (payload.value || [])) {
    map[rd.name] = (rd.properties || {}).roleName || rd.name;
  }
  return map;
}

function parseRoleScope(scope, subId) {
  // scope: /subscriptions/{sub} | /subscriptions/{sub}/resourceGroups/{rg} | /subscriptions/{sub}/resourceGroups/{rg}/providers/...
  const parts = scope.split('/').filter(Boolean);
  if (parts.length === 2) return { scopeLevel: 'Subscription', resourceGroup: null, resource: null };
  if (parts.length === 4) return { scopeLevel: 'Resource Group', resourceGroup: parts[3], resource: null };
  if (parts.length >= 6) return { scopeLevel: 'Resource', resourceGroup: parts[3], resource: parts.slice(4).join('/') };
  return { scopeLevel: 'Unknown', resourceGroup: null, resource: null };
}

function normalisePrincipalType(t) {
  if (!t) return 'Unknown';
  if (t === 'User') return 'User';
  if (t === 'Group') return 'Group';
  if (t === 'ServicePrincipal') return 'Service Principal';
  return t;
}

async function fetchAzureRoles() {
  const subsEnv = process.env.AZURE_NSG_SUBSCRIPTIONS || '';
  const subs = subsEnv.split(',').map(s => s.trim()).filter(Boolean);
  if (!subs.length) throw new Error('AZURE_NSG_SUBSCRIPTIONS not configured');
  const armToken = await getArmToken();
  const allAssignments = [];
  const errors = [];

  for (const subId of subs) {
    try {
      const [assignments, roleMap] = await Promise.all([
        fetchRoleAssignmentsForSubscription(subId, armToken),
        fetchRoleDefinitionsForSubscription(subId, armToken)
      ]);

      for (const a of assignments) {
        const props = a.properties || {};
        const roleDefId = (props.roleDefinitionId || '').split('/').pop();
        const principal = props.expandedProperties?.principal || {};
        const { scopeLevel, resourceGroup, resource } = parseRoleScope(props.scope || '', subId);

        allAssignments.push({
          assignmentId: a.name || a.id,
          principalId: props.principalId || '',
          principalName: principal.displayName || props.principalId || 'Unknown',
          principalType: normalisePrincipalType(principal.type || props.principalType),
          principalEmail: principal.email || '',  // may be empty — resolved below via Graph
          roleId: roleDefId,
          roleName: roleMap[roleDefId] || roleDefId || 'Unknown Role',
          scope: props.scope || '',
          scopeLevel,
          resourceGroup: resourceGroup || '',
          resource: resource || '',
          subscriptionId: subId,
          createdOn: props.createdOn || null,
          condition: props.condition || null
        });
      }
    } catch (e) {
      errors.push({ subscription: subId, error: e.message });
    }
  }

  // Resolve UPNs for User-type principals via Graph.
  // ARM's expandedProperties.principal.email is often blank for users.
  try {
    const graphToken = await getGraphToken();
    const userIds = [...new Set(
      allAssignments
        .filter(a => a.principalType === 'User' && a.principalId && !a.principalEmail)
        .map(a => a.principalId)
    )];
    // Fetch in batches of 10 in parallel
    const upnMap = {};
    const batchSize = 10;
    for (let i = 0; i < userIds.length; i += batchSize) {
      const batch = userIds.slice(i, i + batchSize);
      await Promise.all(batch.map(async uid => {
        try {
          const res = await curlGet(
            `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(uid)}?%24select=id%2CdisplayName%2CuserPrincipalName%2Cmail`,
            { 'Authorization': 'Bearer ' + graphToken, 'Accept': 'application/json' },
            15
          );
          if (res.status === 200) {
            const u = JSON.parse(res.body);
            upnMap[uid] = { displayName: u.displayName || '', upn: u.userPrincipalName || u.mail || '' };
          }
        } catch (_) { /* individual lookup failure is non-fatal */ }
      }));
    }
    // Patch assignments with resolved UPNs
    for (const a of allAssignments) {
      if (a.principalType === 'User' && upnMap[a.principalId]) {
        const u = upnMap[a.principalId];
        if (!a.principalEmail && u.upn) a.principalEmail = u.upn;
        if (a.principalName === a.principalId && u.displayName) a.principalName = u.displayName;
      }
    }
  } catch (e) {
    errors.push({ subscription: 'upn-resolution', error: e.message });
  }

  return { assignments: allAssignments, errors };
}

/* ============================================================
   ENTRA ID DIRECTORY ROLES — Global Admin, Privileged Role Admin,
   Security Admin, etc. These are NOT Azure ARM roles; they live in
   the Entra ID (AAD) directory and are only accessible via Graph.

   Required Graph app permissions (already needed for group sync):
     RoleManagement.Read.Directory   ← new requirement
     User.Read.All (already consented)

   We fetch all activated directory roles + their members, then
   filter to the privileged / security-relevant subset so the list
   stays manageable. Full list is also available if needed.
   ============================================================ */

// Roles we always want to surface regardless of other filters
const PRIVILEGED_ROLE_IDS = new Set([
  '62e90394-69f5-4237-9190-012177145e10', // Global Administrator
  'e8611ab8-c189-46e8-94e1-60213ab1f814', // Privileged Role Administrator
  '7be44c8a-adaf-4e2a-84d6-ab2649e08a13', // Privileged Authentication Administrator
  '194ae4cb-b126-40b2-bd5b-6091b380977d', // Security Administrator
  'f28a1f50-f6e7-4571-818b-6a12f2af6b6c', // SharePoint Administrator
  '29232cdf-9323-42fd-ade2-1d097af3e4de', // Exchange Administrator
  '9b895d92-2cd3-44c7-9d02-a6ac2d5ea5c3', // Application Administrator
  '158c047a-c907-4556-b7ef-446551a6b5f7', // Cloud Application Administrator
  'b0f54661-2d74-4c50-afa3-1ec803f12efe', // Billing Administrator
  '4a5d8f65-41da-4de4-8968-e035b65339cf', // Azure AD Joined Device Local Administrator
  '5d6b6bb7-de71-4623-b4af-96380a352509', // Security Reader
  '17315797-102d-40b4-93e0-432062caca18', // Compliance Administrator
  '9f06204d-73c1-4d4c-880a-6edb90606fd8', // Azure Information Protection Administrator
  '7495fdc4-34c4-4d15-a289-98788ce399fd', // Azure DevOps Administrator
  '0526716b-113d-4c15-b2c8-68e3c22b9f80', // Authentication Administrator
  'be2f45a1-457d-42af-a067-6ec1fa63bc45', // External Identity Provider Administrator
  '44367163-eba1-44c3-98af-f5787879f96a', // CRM Service Administrator (Dynamics)
  'f70938a0-fc10-4177-9e90-2178f8765737', // Search Administrator
  '966707d0-3269-4727-9be2-8c3a10f19b9d', // Password Administrator
  '88d8e3e3-8f55-4a1e-953a-9b9898b8876b', // Directory Readers
  'fe930be7-5e62-47db-91af-98c3a49a38b1', // User Administrator
  '729827e3-9c14-49f7-bb1b-9608f156bbb8', // Helpdesk Administrator
]);

// Directory role assignments via the unified role-management / PIM APIs.
// /directoryRoles/{id}/members only returns active, directly-assigned principals
// — it misses PIM-eligible assignments and members granted via a role-assignable
// group. roleAssignmentScheduleInstances (active: permanent + PIM-activated) and
// roleEligibilityScheduleInstances (eligible) give the complete picture; group
// principals are expanded to their effective users. Needs RoleManagement.Read.Directory.
async function fetchDirectoryRoles() {
  const token = await getGraphToken();
  const errors = [];
  // roleManagement/directory/roleAssignments rejects expanding more than one
  // navigation property per query ("Only one property can be expanded in a
  // single query") even though the schedule-instance endpoints allow it.
  // Expand only `principal` everywhere and resolve role names from a
  // one-time roleDefinitions fetch instead of $expand=roleDefinition.
  const exp = '$expand=principal';
  // NOTE: assignmentType exists on roleAssignmentScheduleInstance but NOT on
  // roleEligibilityScheduleInstance — selecting it on eligibility 400s the call.
  // Graph silently drops $expand'd nav properties when $select is used
  // without also naming them there — principal must be in $select too, or
  // every instance comes back with principal undefined (no error, just
  // empty — this is what was breaking group-held role detection).
  const selAssign = '$select=id,principalId,roleDefinitionId,assignmentType,memberType,startDateTime,endDateTime,principal';
  const selElig = '$select=id,principalId,roleDefinitionId,memberType,startDateTime,endDateTime,principal';

  async function listInstances(label, url) {
    try { return await graphGetAllPages(token, url); }
    catch (e) { errors.push({ role: label, error: e.message }); return null; }
  }

  const roleDefsById = new Map();
  try {
    const defs = await graphGetAllPages(token,
      'https://graph.microsoft.com/v1.0/roleManagement/directory/roleDefinitions?$select=id,displayName,description,templateId');
    for (const d of defs) roleDefsById.set(d.id, d);
  } catch (e) {
    errors.push({ role: 'role definitions', error: e.message });
  }

  // Active assignments — the classic roleAssignments endpoint is the COMPLETE
  // list of currently-active directory role assignments (permanent + PIM-active).
  // roleAssignmentScheduleInstances can omit permanent non-PIM assignments (e.g.
  // a permanently-assigned Global Administrator), so classic is the source of
  // truth; schedule instances only enrich the Permanent vs Activated label.
  const classic = await listInstances('active assignments',
    'https://graph.microsoft.com/v1.0/roleManagement/directory/roleAssignments?$select=id,principalId,roleDefinitionId,directoryScopeId,principal&' + exp) || [];
  const sched = await listInstances('active schedule instances',
    'https://graph.microsoft.com/v1.0/roleManagement/directory/roleAssignmentScheduleInstances?' + selAssign + '&' + exp) || [];
  const schedType = new Map();
  for (const s of sched) schedType.set((s.principalId || '') + '|' + (s.roleDefinitionId || ''), s.assignmentType);
  const classicKeys = new Set(classic.map(a => (a.principalId || '') + '|' + (a.roleDefinitionId || '')));
  const active = classic.map(a => ({ ...a, assignmentType: schedType.get((a.principalId || '') + '|' + (a.roleDefinitionId || '')) || 'Assigned' }));
  // Include any schedule instances not represented in classic (rare edge cases)
  for (const s of sched) {
    if (!classicKeys.has((s.principalId || '') + '|' + (s.roleDefinitionId || ''))) active.push(s);
  }
  // Eligible assignments (PIM — the users who must activate)
  let eligible = await listInstances('eligible assignments',
    'https://graph.microsoft.com/v1.0/roleManagement/directory/roleEligibilityScheduleInstances?' + selElig + '&' + exp);
  if (eligible === null) eligible = [];

  const roleMap = new Map();   // roleDefinitionId -> role record
  const groupCache = new Map(); // groupId -> [users]

  async function expandGroup(groupId, groupName) {
    if (groupCache.has(groupId)) return groupCache.get(groupId);
    let users = [];
    try {
      users = await graphGetAllPages(token,
        `https://graph.microsoft.com/v1.0/groups/${encodeURIComponent(groupId)}/transitiveMembers/microsoft.graph.user?$select=id,displayName,userPrincipalName,mail`);
    } catch (e) {
      const stale = /404|ResourceNotFound|does not exist/i.test(e.message || '');
      errors.push({ role: 'group expand', error: `Group "${groupName || groupId}" (${groupId}) ${stale ? 'not found — likely deleted; this role assignment is stale and should be cleaned up' : 'could not be expanded: ' + e.message}` });
    }
    groupCache.set(groupId, users);
    return users;
  }
  function principalKind(p) {
    const t = ((p && p['@odata.type']) || '').toLowerCase();
    return t.includes('serviceprincipal') ? 'Service Principal' : t.includes('group') ? 'Group' : 'User';
  }
  function ensureRole(defId, def) {
    if (!roleMap.has(defId)) {
      const tmpl = (def && def.templateId) || defId;
      roleMap.set(defId, {
        roleId: defId, roleTemplateId: tmpl,
        roleName: (def && def.displayName) || defId,
        description: (def && def.description) || '',
        isPrivileged: (def && def.isPrivileged) || PRIVILEGED_ROLE_IDS.has(tmpl),
        members: new Map()
      });
    }
    return roleMap.get(defId);
  }
  async function ingest(inst, eligibleFlag) {
    const defId = inst.roleDefinitionId;
    const def = (defId && roleDefsById.get(defId)) || {};
    if (!defId) return;
    const role = ensureRole(defId, def);
    const p = inst.principal || {};
    const baseType = eligibleFlag ? 'Eligible' : (inst.assignmentType === 'Activated' ? 'Activated' : 'Permanent');
    const add = (u, via, type) => {
      const key = (u.id || u.userPrincipalName || u.displayName) + '|' + baseType + '|' + via;
      if (!role.members.has(key)) {
        role.members.set(key, { id: u.id || '', displayName: u.displayName || '', upn: u.userPrincipalName || u.mail || '', type, assignmentType: baseType, via });
      }
    };
    // Expand only when the principal object itself is a group. memberType
    // ('Direct'/'Group'/'Inherited') describes HOW the role is held, not WHAT
    // the principal is — keying on it wrongly treats group-inherited *users* as
    // groups and 404s on /groups/{userId}.
    const isGroup = principalKind(p) === 'Group';
    if (isGroup && p.id) {
      const groupName = p.displayName || 'group';
      add({ id: p.id, displayName: groupName }, 'Direct', 'Group');                  // the group itself
      for (const u of await expandGroup(p.id, groupName)) add(u, groupName, 'User'); // effective users
    } else {
      // Direct principal (user/SP). memberType 'Group'/'Inherited' tells us it
      // actually came via a group/inheritance even though the row is per-user.
      const via = inst.memberType === 'Group' ? 'Group (inherited)' : inst.memberType === 'Inherited' ? 'Inherited' : 'Direct';
      add(p, via, principalKind(p));
    }
  }

  for (const inst of (active || [])) await ingest(inst, false);
  for (const inst of (eligible || [])) await ingest(inst, true);

  const roles = [...roleMap.values()].map(r => {
    const members = [...r.members.values()];
    return { roleId: r.roleId, roleTemplateId: r.roleTemplateId, roleName: r.roleName, description: r.description, isPrivileged: r.isPrivileged, memberCount: members.length, members };
  }).sort((a, b) => (b.isPrivileged ? 1 : 0) - (a.isPrivileged ? 1 : 0) || a.roleName.localeCompare(b.roleName));

  return { roles, errors };
}

// ARM role assignments only. Split from directory roles so each fetch gets
// its own request budget — a slow directory-roles call no longer truncates
// assignment pagination (which produced phantom "Stale" assignments).
async function handleAzureRolesSync(context) {
  try {
    const { assignments, errors } = await fetchAzureRoles();
    context.res = {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assignments, errors: errors || [], syncedAt: new Date().toISOString() })
    };
  } catch (e) {
    context.log.error('Azure role assignments sync failed:', e.message);
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

// Entra directory roles only (Global Admin, Privileged Role Admin, etc.).
async function handleDirectoryRolesSync(context) {
  try {
    const { roles, errors } = await fetchDirectoryRoles();
    context.res = {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ directoryRoles: roles, errors: errors || [], syncedAt: new Date().toISOString() })
    };
  } catch (e) {
    context.log.error('Directory roles sync failed:', e.message);
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

// PIM device assignments — for the users the client identifies as PIM-eligible
// members of privileged directory roles, pull their Entra-registered/owned device
// objects. The directory device object carries exactly the attributes a
// Conditional Access "filter for devices" rule keys on (deviceId, trustType,
// isCompliant, isManaged, model, etc.), so this feeds the CA policy that limits
// PIM/Azure-portal access to managed company devices. Uses the directory device
// read the app already has — no Intune (DeviceManagement*) permission needed.
//
// Privileged roles are held by dedicated *admin* accounts that own no devices;
// the devices belong to the person's normal account. Admin accounts live on the
// tenant's initial *.onmicrosoft.com domain (and may carry a ".admin" suffix),
// while the normal account lives on the primary verified domain (e.g.
// wesley.hatmaker@contoso.onmicrosoft.com -> wesley.hatmaker@contoso.com). So we
// strip any admin suffix AND swap to the primary domain, then pull devices from
// the derived companion account and label their source.
//
// Body: { users: [{ id, displayName, upn }] }  (id = admin user object id / GUID)
// Returns: { assignments: [{ userId, displayName, upn, companionUpn, companionResolved, devices:[...], error? }], errors, syncedAt }
const PIM_DEVICE_SELECT = '$select=id,deviceId,displayName,operatingSystem,operatingSystemVersion,trustType,isCompliant,isManaged,accountEnabled,approximateLastSignInDateTime,manufacturer,model,enrollmentProfileName';

// The tenant's primary (default, non-initial) verified domain — the domain the
// normal device-owning accounts use. Discovered from Graph /organization so it
// isn't hardcoded; overridable via PIM_COMPANION_DOMAIN. Cached per process.
let _pimPrimaryDomain;
async function getPrimaryDomain(token) {
  if (_pimPrimaryDomain !== undefined) return _pimPrimaryDomain;
  if (process.env.PIM_COMPANION_DOMAIN) { _pimPrimaryDomain = process.env.PIM_COMPANION_DOMAIN.toLowerCase(); return _pimPrimaryDomain; }
  try {
    const orgs = await graphGetAllPages(token, 'https://graph.microsoft.com/v1.0/organization?$select=verifiedDomains');
    const domains = ((orgs[0] && orgs[0].verifiedDomains) || []).map(d => ({ name: (d.name || '').toLowerCase(), isDefault: d.isDefault, isInitial: d.isInitial }));
    const nonInitial = domains.filter(d => d.name && !d.isInitial);
    const pick = nonInitial.find(d => d.isDefault) || nonInitial[0] || domains.find(d => d.isDefault) || domains[0];
    _pimPrimaryDomain = pick ? pick.name : '';
  } catch (e) { _pimPrimaryDomain = ''; }
  return _pimPrimaryDomain;
}

// Map an admin UPN to its companion normal-account UPN: strip a trailing admin
// token from the local part (".admin"/"-admin"/"_admin") and swap to the
// primary domain. Returns '' when the result equals the admin UPN (i.e. it's
// already the normal account) or the UPN is malformed.
function deriveCompanionUpn(adminUpn, primaryDomain) {
  const at = (adminUpn || '').lastIndexOf('@');
  if (at < 1) return '';
  let local = adminUpn.slice(0, at);
  const adminDomain = adminUpn.slice(at + 1);
  const m = local.match(/^(.+?)[._-]admin$/i);
  if (m) local = m[1];
  const companion = local + '@' + (primaryDomain || adminDomain);
  return companion.toLowerCase() === adminUpn.toLowerCase() ? '' : companion;
}

async function fetchUserDevices(token, userId) {
  const safe = encodeURIComponent(userId);
  // The cast segment (/microsoft.graph.device) lets us $select device-specific
  // props off the registeredDevices/ownedDevices directoryObject navigation.
  const regUrl = 'https://graph.microsoft.com/v1.0/users/' + safe + '/registeredDevices/microsoft.graph.device?' + PIM_DEVICE_SELECT + '&$top=100';
  const ownUrl = 'https://graph.microsoft.com/v1.0/users/' + safe + '/ownedDevices/microsoft.graph.device?' + PIM_DEVICE_SELECT + '&$top=100';
  const [registered, owned] = await Promise.all([
    graphGetAllPages(token, regUrl),
    graphGetAllPages(token, ownUrl)
  ]);
  const byId = new Map();
  const merge = (list, isOwned) => {
    for (const d of (list || [])) {
      const key = d.id || d.deviceId || d.displayName;
      if (!key) continue;
      const prev = byId.get(key);
      byId.set(key, {
        id: d.id || '',
        deviceId: d.deviceId || '',          // Entra device id — the CA filter key
        displayName: d.displayName || '(unnamed device)',
        operatingSystem: d.operatingSystem || '',
        operatingSystemVersion: d.operatingSystemVersion || '',
        trustType: d.trustType || '',        // AzureAd | ServerAd (Hybrid) | Workplace (BYOD)
        isCompliant: d.isCompliant === true,
        isManaged: d.isManaged === true,
        accountEnabled: d.accountEnabled !== false,
        approximateLastSignInDateTime: d.approximateLastSignInDateTime || '',
        manufacturer: d.manufacturer || '',
        model: d.model || '',
        enrollmentProfileName: d.enrollmentProfileName || '',
        registered: isOwned ? (prev ? prev.registered : false) : true,
        owned: isOwned ? true : (prev ? prev.owned : false)
      });
    }
  };
  merge(registered, false);
  merge(owned, true);
  return [...byId.values()].sort((a, b) => a.displayName.localeCompare(b.displayName));
}

async function handlePimDeviceAssignments(context, req) {
  try {
    const rawUsers = ((req.body && req.body.users) || []).filter(u => u && u.id).slice(0, 200);
    const token = await getGraphToken();
    const primaryDomain = await getPrimaryDomain(token);
    const errors = [];
    const assignments = [];
    // Bounded concurrency keeps ~N*2 Graph calls inside the SWA request budget.
    const POOL = 6;
    let idx = 0;
    async function worker() {
      while (idx < rawUsers.length) {
        const u = rawUsers[idx++];
        const rec = { userId: u.id, displayName: u.displayName || '', upn: u.upn || '', companionUpn: '', companionResolved: false, devices: [] };
        const byId = new Map();
        const collect = (list, source) => {
          for (const d of (list || [])) { if (d.id && !byId.has(d.id)) byId.set(d.id, { ...d, source }); }
        };
        // 1) the admin account's own devices (usually none, but check)
        try { collect(await fetchUserDevices(token, u.id), 'admin'); }
        catch (e) { rec.error = e.message; errors.push({ user: u.upn || u.displayName || u.id, error: e.message }); }
        // 2) the companion normal account (where the devices actually live).
        // An explicit per-user override (from the UI mapping editor) wins over
        // the derived UPN — needed when the admin account uses a nickname/short
        // form that can't be derived (e.g. zak.slovak.admin -> zakarey.slovak).
        const override = (u.companionOverride || '').trim();
        const companion = override || deriveCompanionUpn(u.upn, primaryDomain);
        if (companion && companion.toLowerCase() !== (u.upn || '').toLowerCase()) {
          rec.companionUpn = companion;
          try {
            collect(await fetchUserDevices(token, companion), 'companion');
            rec.companionResolved = true;
          } catch (e) {
            // 404 = companion account doesn't exist under the assumed convention;
            // record softly rather than failing the user.
            const notFound = /404|ResourceNotFound|does not exist|Request_ResourceNotFound/i.test(e.message || '');
            if (!notFound) errors.push({ user: companion, error: e.message });
          }
        }
        rec.devices = [...byId.values()].sort((a, b) => a.displayName.localeCompare(b.displayName));
        assignments.push(rec);
      }
    }
    await Promise.all(Array.from({ length: Math.min(POOL, rawUsers.length || 1) }, worker));
    context.res = {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assignments, errors, syncedAt: new Date().toISOString() })
    };
  } catch (e) {
    context.log.error('PIM device assignments sync failed:', e.message);
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

// Candidate normal accounts for the manual companion-account picker — enabled
// users NOT on the *.onmicrosoft.com initial domain (i.e. the real
// device-owning accounts, excluding the admin accounts themselves).
async function fetchCompanionCandidates() {
  const token = await getGraphToken();
  const raw = await graphGetAllPages(token,
    'https://graph.microsoft.com/v1.0/users?$select=id,displayName,userPrincipalName,mail,accountEnabled,createdDateTime,employeeHireDate&$top=999');
  return (raw || [])
    .filter(u => u.accountEnabled !== false && u.userPrincipalName && !/\.onmicrosoft\.com$/i.test(u.userPrincipalName))
    .map(u => ({ id: u.id, displayName: u.displayName || '', upn: u.userPrincipalName, mail: u.mail || '', createdDateTime: u.createdDateTime || '', hireDate: u.employeeHireDate || '' }))
    .sort((a, b) => (a.displayName || a.upn).localeCompare(b.displayName || b.upn));
}

async function handleCompanionCandidates(context) {
  try {
    const users = await fetchCompanionCandidates();
    context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ users }) };
  } catch (e) {
    context.log.error('Companion candidates fetch failed:', e.message);
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

/* ============================================================
   TANIUM COMPLY — vulnerability sync (aggregated per CVE)
   Pulls from the Tanium API Gateway (GraphQL). Configurable so the
   query can match a given tenant's Comply schema without code changes:
     TANIUM_BASE_URL    e.g. https://acme-api.cloud.tanium.com
     TANIUM_API_TOKEN   API token (token- prefix), sent in the 'session' header
     TANIUM_VULN_QUERY  optional GraphQL query override (default below)
   Stored in the 'vulnerability-data' Cosmos blob, one record per CVE.
   ============================================================ */

// Default query — endpoint-centric (Tanium Comply): CVEs are nested under each
// endpoint's compliance.cveFindings. Tanium has no CVE-led root, so we pull per
// endpoint and aggregate per CVE in fetchTaniumVulnerabilities (the flattener
// attaches each endpoint's hostname to every finding). $after enables cursor
// pagination over the endpoints connection. Overridable via TANIUM_VULN_QUERY.
const TANIUM_DEFAULT_VULN_QUERY = `query CvesByEndpoint($first: Int = 100, $after: Cursor) {
  endpoints(first: $first, after: $after) {
    edges {
      node {
        id
        name
        compliance {
          cveFindings {
            cveId
            title:     summary
            severity:  severityV3
            cvssScore: cvssScoreV3
            product:   detectedProduct
            firstFound
            lastFound
            nistLink
          }
        }
      }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

// SLA matrix per the security policy. business=true → skip weekends + holidays.
// Cap on affected hostnames retained per CVE (UI shows 10; tickets list all
// stored). Bounded to protect the ~2MB Cosmos blob.
// Sample hostnames stored per CVE/patch. Only the first 10 are ever displayed
// (list/dashboard/CSV all slice(0,10)); tickets carry the true total separately
// as affectedHostCount. Kept small so the vulnerability-data / patch-data blobs
// stay well under the 2 MB Cosmos item limit (200 was ~95% dead weight and
// pushed vulnerability-data to ~1.8 MB). affectedHostCount preserves the count.
const VULN_MAX_HOSTS = 25;
const TANIUM_SLA = {
  Critical: { days: 7, business: true },
  High: { days: 15, business: true },
  Medium: { days: 30, business: false },
  Low: { days: 60, business: false },
  Informational: { days: null, business: false }
};

function taniumNormalizeSeverity(s, cvss) {
  const t = String(s == null ? '' : s).toLowerCase();
  if (t.includes('crit')) return 'Critical';
  if (t.includes('high') || t.includes('important')) return 'High';   // MS: Important ≈ High
  if (t.includes('med') || t.includes('moderate')) return 'Medium';   // MS: Moderate ≈ Medium
  if (t.includes('low')) return 'Low';
  if (t.includes('info') || t.includes('none')) return 'Informational';
  const n = parseFloat(cvss != null ? cvss : s);
  if (!isNaN(n)) { if (n >= 9) return 'Critical'; if (n >= 7) return 'High'; if (n >= 4) return 'Medium'; if (n > 0) return 'Low'; }
  return 'Informational';
}

// Walk a GraphQL response and return the most-populated array of objects found
// (handles {data:{vulnerabilities:{edges:[{node}]}}}, {…:{nodes:[]}}, plain []).
function taniumExtractRows(payload) {
  const root = (payload && payload.data) || payload || {};
  let best = [];
  const visit = (v, depth) => {
    if (!v || depth > 6) return;
    if (Array.isArray(v)) {
      const objs = v.map(x => (x && x.node) ? x.node : x).filter(x => x && typeof x === 'object');
      if (objs.length > best.length) best = objs;
      for (const x of v) visit(x, depth + 1);
      return;
    }
    if (typeof v === 'object') for (const k of Object.keys(v)) visit(v[k], depth + 1);
  };
  visit(root, 0);
  return best;
}

// Flatten the endpoint-centric Comply response into one row per (endpoint, CVE),
// attaching the endpoint hostname to each finding so per-CVE aggregation can
// count affected hosts. Falls back to the generic extractor for other shapes.
function taniumFlattenComply(payload) {
  const root = (payload && payload.data) || payload || {};
  const rows = [];
  // Find an "endpoints"-like connection whose nodes carry compliance.cveFindings.
  const tryNode = node => {
    if (!node || typeof node !== 'object') return false;
    const comp = node.compliance || node;
    const findings = comp && (comp.cveFindings || comp.findings || comp.vulnerabilities);
    if (!Array.isArray(findings)) return false;
    const host = node.name || node.hostname || node.computerName || node.id || '';
    for (const f of findings) { if (f && typeof f === 'object') rows.push({ ...f, host }); }
    return true;
  };
  const visit = (v, d) => {
    if (!v || d > 8) return;
    if (Array.isArray(v)) { for (const x of v) visit((x && x.node) ? x.node : x, d + 1); return; }
    if (typeof v === 'object') { if (!tryNode(v)) for (const k of Object.keys(v)) visit(v[k], d + 1); }
  };
  visit(root, 0);
  // Fallback: response wasn't endpoint-nested — use the generic row extractor.
  return rows.length ? rows : taniumExtractRows(payload);
}

// Find a Relay pageInfo object anywhere in the response (for cursor pagination).
function taniumFindPageInfo(payload) {
  let found = null;
  const visit = (v, d) => {
    if (!v || d > 8 || found) return;
    if (Array.isArray(v)) { for (const x of v) visit(x, d + 1); return; }
    if (typeof v === 'object') {
      if (v.pageInfo && (v.pageInfo.endCursor !== undefined || v.pageInfo.hasNextPage !== undefined)) { found = v.pageInfo; return; }
      for (const k of Object.keys(v)) visit(v[k], d + 1);
    }
  };
  visit((payload && payload.data) || payload, 0);
  return found;
}

function normalizeTaniumVuln(row) {
  const g = (...keys) => { for (const k of keys) if (row[k] != null && row[k] !== '') return row[k]; return undefined; };
  const cveId = String(g('cveId', 'cve', 'cveID', 'name', 'id', 'uniqueId') || '').trim();
  const cvssScore = g('cvssScore', 'cvss', 'cvssV3Score', 'cvssScoreV3', 'baseScore', 'score');
  const hosts = g('affectedCount', 'affectedHostCount', 'computerCount', 'endpointCount', 'count');
  const sample = g('affectedHosts', 'hosts', 'computers', 'endpoints');
  const host = g('host', 'hostname', 'computerName', 'endpointName'); // per-(endpoint,CVE) row
  const prodRaw = g('product', 'affectedProducts', 'affectedProduct', 'detectedProduct', 'productName', 'application', 'applicationName', 'softwareName', 'sourceName', 'source');
  const products = Array.isArray(prodRaw)
    ? prodRaw.map(p => (typeof p === 'string' ? p : (p && (p.name || p.product || p.title || p.displayName)) || '')).filter(Boolean).slice(0, 25)
    : (prodRaw ? [String(prodRaw)] : []);
  return {
    cveId,
    title: String(g('title', 'summary', 'name', 'description', 'synopsis') || cveId || '').slice(0, 300),
    severity: taniumNormalizeSeverity(g('severity', 'severityV3', 'risk', 'severityLevel'), cvssScore),
    cvssScore: cvssScore != null ? Number(cvssScore) : null,
    affectedHostCount: hosts != null ? (parseInt(hosts, 10) || 0) : (host ? 1 : (Array.isArray(sample) ? sample.length : 0)),
    sampleHosts: host ? [String(host)] : (Array.isArray(sample) ? sample.slice(0, VULN_MAX_HOSTS).map(h => (typeof h === 'string' ? h : (h && (h.name || h.hostname || h.computerName || h.id)) || '')).filter(Boolean) : []),
    products,
    firstDetected: g('firstFound', 'firstSeen', 'firstDetected', 'detectedAt', 'created'),
    lastSeen: g('lastFound', 'lastSeen', 'lastDetected', 'updated'),
    link: g('nistLink', 'referenceUrl', 'link', 'url') || ''
  };
}

function taniumEndpoint() {
  const base = (process.env.TANIUM_BASE_URL || '').replace(/\/+$/, '');
  return /graphql$/.test(base) ? base : base + '/plugin/products/gateway/graphql';
}
function _aggregateTaniumRow(byCve, r) {
  const v = normalizeTaniumVuln(r);
  if (!v.cveId) return;
  const ex = byCve.get(v.cveId);
  if (ex) {
    ex.affectedHostCount += v.affectedHostCount || 0;
    ex.sampleHosts = [...new Set([...ex.sampleHosts, ...v.sampleHosts])].slice(0, VULN_MAX_HOSTS);
    ex.products = [...new Set([...(ex.products || []), ...(v.products || [])])].slice(0, 25);
    if (v.firstDetected && (!ex.firstDetected || v.firstDetected < ex.firstDetected)) ex.firstDetected = v.firstDetected;
    if (v.lastSeen && (!ex.lastSeen || v.lastSeen > ex.lastSeen)) ex.lastSeen = v.lastSeen;
    if (v.cvssScore != null && (ex.cvssScore == null || v.cvssScore > ex.cvssScore)) { ex.cvssScore = v.cvssScore; ex.severity = v.severity; }
    if (!ex.link && v.link) ex.link = v.link;
  } else byCve.set(v.cveId, v);
}

async function fetchTaniumVulnerabilities() {
  const base = (process.env.TANIUM_BASE_URL || '').replace(/\/+$/, '');
  const token = process.env.TANIUM_API_TOKEN;
  if (!base || !token) throw new Error('Tanium not configured — set TANIUM_BASE_URL and TANIUM_API_TOKEN');
  const url = taniumEndpoint();
  const query = process.env.TANIUM_VULN_QUERY || TANIUM_DEFAULT_VULN_QUERY;
  const PAGE = parseInt(process.env.TANIUM_PAGE_SIZE || '1000', 10);
  // Only follow cursors if the query actually declares $after — otherwise the
  // `after` arg is ignored by Tanium and we'd re-fetch page 1 forever (or error
  // on an undeclared variable). A query without $after is read as a single page.
  const supportsAfter = /\$after\b/.test(query);
  const errors = [];
  const byCve = new Map();
  let after = null, pages = 0; const maxPages = 50;
  while (pages < maxPages) {
    const variables = { first: PAGE };
    if (after && supportsAfter) variables.after = after;
    const res = await curlPostJsonHeaders(url, JSON.stringify({ query, variables }), { 'session': token }, 90);
    if (res.status !== 200) throw new Error('Tanium ' + res.status + ': ' + (res.body || '').slice(0, 300));
    let payload;
    try { payload = JSON.parse(res.body); } catch (e) { throw new Error('Tanium response not JSON'); }
    if (payload.errors && payload.errors.length) { for (const e of payload.errors) errors.push({ error: e.message || JSON.stringify(e) }); break; }
    for (const r of taniumFlattenComply(payload)) _aggregateTaniumRow(byCve, r);
    pages++;
    const pi = taniumFindPageInfo(payload);
    if (supportsAfter && pi && pi.hasNextPage && pi.endCursor) { after = pi.endCursor; continue; }
    // More endpoints exist but we can't page (no $after) — surface it so the
    // merge stays in safe additive mode (won't auto-remediate CVEs that may
    // live on endpoints we didn't fetch).
    if (pi && pi.hasNextPage) errors.push({ error: `Only the first page of endpoints was read (${pages * PAGE} max) — the query has no $after, so the rest of the fleet was not pulled. Add $after/after: to paginate.` });
    break;
  }
  if (pages >= maxPages) errors.push({ error: `Pagination cap reached (${maxPages} pages) — raise TANIUM_PAGE_SIZE or narrow the query` });
  return { vulns: [...byCve.values()], errors };
}

// --- SLA math (server twin of the client engine; shares config from the blob) ---
function _vulnIsWeekend(d) { const g = d.getUTCDay(); return g === 0 || g === 6; }
function vulnAddBusinessDays(startMs, n, holidays) {
  const hs = new Set(holidays || []);
  const d = new Date(startMs); let added = 0;
  while (added < n) { d.setUTCDate(d.getUTCDate() + 1); if (!_vulnIsWeekend(d) && !hs.has(d.toISOString().slice(0, 10))) added++; }
  return d.getTime();
}
function vulnSlaDueMs(v, config) {
  const sla = TANIUM_SLA[v.severity] || TANIUM_SLA.Low;
  if (sla.days == null) return null;
  const start = Date.parse(v.slaStart || v.firstDetected || v.createdAt) || Date.now();
  return sla.business ? vulnAddBusinessDays(start, sla.days, (config && config.holidays) || []) : start + sla.days * 86400000;
}
function vulnSlaState(v, config) {
  if (v.status === 'Remediated' || v.status === 'Risk Accepted' || v.status === 'False Positive' || v.status === 'Tanium Resolved' || v.status === 'Tanium Resolved - Pending') return { state: 'closed' };
  const due = vulnSlaDueMs(v, config);
  if (due == null) return { state: 'none' };
  const now = Date.now();
  if (now > due) return { state: 'breach', due };
  const start = Date.parse(v.slaStart || v.firstDetected || v.createdAt) || now;
  const warnPct = (config && config.warnThreshold) || 0.75;
  if (due > start && (now - start) >= (due - start) * warnPct) return { state: 'warning', due };
  return { state: 'ok', due };
}

// Merge incoming CVEs into the store, preserving tracking fields. Uses the same
// partial-fetch tolerance as the identity syncs: on an incomplete run we never
// drop CVEs or auto-resolve them.
function mergeTaniumVulns(store, incoming, errors, now, triggeredBy) {
  const fetchErrors = errors || [];
  const prev = store.vulns || [];
  const prevCount = prev.length;
  // Tanium is the source of truth. A CVE missing from a (complete) sync drops out
  // of the LIVE set immediately — status → "Tanium Resolved - Pending" (not Open,
  // so the active count changes on that sync) — and then sits in limbo for
  // `staleCloseDays` (default 3) before it's fully closed to "Tanium Resolved".
  // The pending window absorbs the fetch's day-to-day variance (it under-reports a
  // different subset each day with NO errors, e.g. 157 one day / 1160 the next): a
  // CVE that reappears inside the window snaps back to Open; only a genuinely-gone
  // one survives to close. Exception: a CVE with an open ticket stays pending (does
  // not auto-close) until its ticket closes — syncTicketStatuses finalizes it.
  // `incomplete` (errors or empty) skips the whole pass so a broken fetch can't
  // sweep the live set into pending.
  const incomplete = fetchErrors.length > 0 || (prevCount > 0 && incoming.length === 0);
  const staleCloseDays = (store.config && store.config.staleCloseDays) || 3;
  const staleCutoffMs = Date.parse(now) - staleCloseDays * 86400000;
  const PENDING = 'Tanium Resolved - Pending';
  const byId = new Map(prev.map(v => [v.cveId, v]));
  const incIds = new Set(incoming.map(v => v.cveId));
  let added = 0, updated = 0, remediated = 0, pending = 0, pendingTicket = 0;
  for (const inc of incoming) {
    const ex = byId.get(inc.cveId);
    if (ex) {
      ex.title = inc.title || ex.title;
      ex.severity = inc.severity || ex.severity;
      ex.cvssScore = inc.cvssScore != null ? inc.cvssScore : ex.cvssScore;
      ex.affectedHostCount = inc.affectedHostCount;
      ex.sampleHosts = inc.sampleHosts && inc.sampleHosts.length ? inc.sampleHosts : ex.sampleHosts;
      if (inc.products && inc.products.length) ex.products = inc.products;
      if (inc.link) ex.link = inc.link;
      if (inc.firstDetected && !ex.firstDetected) ex.firstDetected = inc.firstDetected;
      ex.lastSeen = inc.lastSeen || now;
      ex.lastSyncedAt = now;
      // Back in Tanium: a pending CVE snaps straight back to live; clear the legacy
      // gone flag; reopen only auto-closed CVEs (never override a human's manual close).
      if (ex.taniumGone) { delete ex.taniumGone; delete ex.taniumGoneAt; }
      if (ex.status === PENDING) { ex.status = 'Open'; ex.reopenedAt = now; delete ex.pendingSince; delete ex.autoResolved; }
      else if ((ex.status === 'Tanium Resolved' && ex.autoResolved) || (ex.status === 'Remediated' && ex.autoRemediated && !ex.manualStatus)) {
        ex.status = 'Open'; ex.reopenedAt = now; delete ex.autoResolved; delete ex.autoRemediated;
      }
      updated++;
    } else {
      byId.set(inc.cveId, {
        ...inc, status: 'Open', assigned: '', notes: '',
        slaStart: inc.firstDetected || now, firstDetected: inc.firstDetected || now,
        lastSeen: inc.lastSeen || now, createdAt: now, lastSyncedAt: now
      });
      added++;
    }
  }
  // CVEs no longer reported by Tanium — only on a complete run. A live CVE drops
  // to PENDING now (leaves the active count immediately); a CVE already pending is
  // fully closed once it has sat pending for the grace window — unless it still has
  // an open ticket, in which case it waits for the ticket (syncTicketStatuses).
  if (!incomplete) {
    const CLOSED = new Set(['Remediated', 'Risk Accepted', 'False Positive', 'Tanium Resolved']);
    for (const v of byId.values()) {
      if (incIds.has(v.cveId) || CLOSED.has(v.status)) continue;
      if (v.status === PENDING) {
        if (v.ticketId) { pendingTicket++; continue; }        // hold until the ticket closes
        const sinceMs = Date.parse(v.pendingSince || v.taniumGoneAt || now) || Date.parse(now);
        if (sinceMs <= staleCutoffMs) { v.status = 'Tanium Resolved'; v.taniumResolvedAt = now; v.autoResolved = true; delete v.pendingSince; remediated++; }
        else pending++;
      } else {
        // Live and gone from Tanium — move to limbo immediately.
        v.status = PENDING; v.pendingSince = now; delete v.taniumGone; delete v.taniumGoneAt;
        pending++; if (v.ticketId) pendingTicket++;
      }
    }
  }
  store.vulns = [...byId.values()];
  // Compact stored sample-host lists to the cap — trims historical CVEs (incl.
  // auto-remediated ones not in this run) that were saved with the old 200-host
  // cap, so the blob shrinks toward its steady-state size on the next sync.
  for (const v of store.vulns) {
    if (Array.isArray(v.sampleHosts) && v.sampleHosts.length > VULN_MAX_HOSTS) v.sampleHosts = v.sampleHosts.slice(0, VULN_MAX_HOSTS);
  }
  store.syncHistory = store.syncHistory || [];
  store.syncHistory.push({ id: now + '-vuln', runAt: now, triggeredBy: triggeredBy || 'cron', total: incoming.length, added, updated, remediated, pending, pendingTicket, errors: fetchErrors.length, deferred: incomplete || undefined });
  if (store.syncHistory.length > 500) store.syncHistory = store.syncHistory.slice(-500);
  return { added, updated, remediated, pending, pendingTicket, incomplete };
}

// Record one daily snapshot of vulnerability posture for trend tracking. Keyed
// by UTC date so re-syncs on the same day update (not duplicate) the point.
function recordVulnSnapshot(store, now) {
  const cfg = store.config || {};
  const vulns = store.vulns || [];
  const open = vulns.filter(v => v.status === 'Open' || v.status === 'In Progress');
  const bySev = s => open.filter(v => v.severity === s).length;
  const breaches = open.filter(v => vulnSlaState(v, cfg).state === 'breach').length;
  const warnings = open.filter(v => vulnSlaState(v, cfg).state === 'warning').length;
  const totalOpen = open.length;
  const snap = {
    date: now.slice(0, 10),
    totalOpen, critical: bySev('Critical'), high: bySev('High'), medium: bySev('Medium'), low: bySev('Low'),
    breaches, warnings,
    remediated: vulns.filter(v => v.status === 'Remediated' || v.status === 'Tanium Resolved').length,
    slaCompliancePct: totalOpen ? Math.round(((totalOpen - breaches) / totalOpen) * 100) : 100
  };
  store.history = store.history || [];
  const last = store.history[store.history.length - 1];
  if (last && last.date === snap.date) store.history[store.history.length - 1] = snap;
  else store.history.push(snap);
  if (store.history.length > 365) store.history = store.history.slice(-365);
}

// New SLA breaches/warnings since last sync (dedup via *AlertedAt stamps).
function computeVulnSlaAlerts(store, now) {
  const config = store.config || {};
  const breaches = [], warnings = [];
  for (const v of (store.vulns || [])) {
    // Active exclusion suppresses SLA alerts until the date.
    if (v.excludedUntil && new Date(v.excludedUntil).getTime() > Date.now()) continue;
    const s = vulnSlaState(v, config);
    if (s.state === 'breach') {
      if (!v.breachAlertedAt) { v.breachAlertedAt = now; breaches.push({ cveId: v.cveId, severity: v.severity, affectedHostCount: v.affectedHostCount, overdue: 'SLA breached', assigned: v.assigned }); }
    } else if (s.state === 'warning') {
      if (!v.warnAlertedAt && !v.breachAlertedAt) { v.warnAlertedAt = now; warnings.push({ cveId: v.cveId, severity: v.severity, dueStr: new Date(s.due).toISOString().slice(0, 10), assigned: v.assigned }); }
    } else {
      // back in OK/closed → clear stamps so a future re-breach re-alerts
      if (v.breachAlertedAt) v.breachAlertedAt = null;
      if (v.warnAlertedAt) v.warnAlertedAt = null;
    }
  }
  return { breaches, warnings };
}

/* ============================================================
   VULN PER-RECORD STORAGE (fixes the 2 MB single-item Cosmos cap)
   Each CVE is its own item `{ id:'vuln:<cveId>', type:'vuln', v:{...} }`;
   product config/history live in a small `vulnerability-meta` item.
   Dual-write keeps a trimmed legacy `vulnerability-data` blob alive (best
   effort) so the current prod app keeps working until cutover.
   ============================================================ */
const VULN_RECORD_TYPE = 'vuln';
const VULN_META_ID = 'vulnerability-meta';
const vulnDocId = (cveId) => 'vuln:' + cveId;

// Upsert many items with bounded concurrency — sequential awaits blow the
// ~45s SWA function timeout once there are a few hundred CVEs.
async function upsertMany(container, docs, concurrency = 25) {
  for (let i = 0; i < docs.length; i += concurrency) {
    await Promise.all(docs.slice(i, i + concurrency).map((d) => container.items.upsert(d)));
  }
}

// Load the working `store` shape from per-record docs + meta. Falls back to the
// legacy whole blob on first run (so an un-migrated tenant self-adopts on the
// next sync — reading an oversized item is fine; only writing it fails).
async function loadVulnStore(container) {
  const q = { query: 'SELECT * FROM c WHERE c.type = @t', parameters: [{ name: '@t', value: VULN_RECORD_TYPE }] };
  const { resources: docs } = await container.items.query(q).fetchAll();
  const meta = await loadStore(container, VULN_META_ID);
  if ((docs && docs.length) || meta) {
    return {
      vulns: (docs || []).map(d => d.v).filter(Boolean),
      config: (meta && meta.config) || {},
      history: (meta && meta.history) || [],
      syncHistory: (meta && meta.syncHistory) || [],
    };
  }
  const legacy = await loadStore(container, 'vulnerability-data');
  if (legacy) return { vulns: legacy.vulns || [], config: legacy.config || {}, history: legacy.history || [], syncHistory: legacy.syncHistory || [] };
  return { vulns: [], config: {}, history: [], syncHistory: [] };
}

// Persist the store: per-CVE docs + meta (authoritative), plus a best-effort
// trimmed legacy blob (sample hosts stripped so it fits under the item cap).
// The /legacy fallback blob keeps only a small, capped subset — enough for the
// old app to show the important items, small enough to stay well under the 2 MB
// cap + the 1.5 MB storage alert. Per-CVE records are authoritative.
const LEGACY_VULN_CAP = 200;
function buildLegacyVulnBlob(store) {
  const sev = { Critical: 4, High: 3, Medium: 2, Low: 1 };
  const now = Date.now();
  const open = (store.vulns || []).filter(
    (v) => (v.status === 'Open' || v.status === 'In Progress') && !(v.excludedUntil && new Date(v.excludedUntil).getTime() > now),
  );
  open.sort((a, b) => (sev[b.severity] || 0) - (sev[a.severity] || 0) || (b.affectedHostCount || 0) - (a.affectedHostCount || 0));
  const capped = open.slice(0, LEGACY_VULN_CAP).map((v) => { const { sampleHosts, ...rest } = v; return rest; });
  return {
    id: 'vulnerability-data',
    vulns: capped,
    config: store.config || {},
    history: store.history || [],
    syncHistory: (store.syncHistory || []).slice(-100),
    _legacyCapped: `Capped fallback (top ${LEGACY_VULN_CAP} open). Full data lives in per-CVE records (vuln:*) + vulnerability-meta.`,
  };
}

async function persistVulnStore(container, store) {
  await upsertMany(
    container,
    store.vulns.filter((v) => v && v.cveId).map((v) => ({ id: vulnDocId(v.cveId), type: VULN_RECORD_TYPE, v })),
  );
  await container.items.upsert({ id: VULN_META_ID, type: 'vuln-meta', config: store.config || {}, history: store.history || [], syncHistory: store.syncHistory || [] });
  try {
    await container.items.upsert(buildLegacyVulnBlob(store));
  } catch (e) {
    // Best-effort only — the per-record docs above are authoritative.
  }
}

// One-time (idempotent, non-destructive) migration: split the legacy
// `vulnerability-data` blob into per-CVE docs + a meta item. Leaves the legacy
// blob in place. SSO-only.
async function handleVulnMigrate(context) {
  const { container, error } = getContainers();
  if (error) { context.res = { status: 500, body: JSON.stringify({ error }) }; return; }
  try {
    const legacy = await loadStore(container, 'vulnerability-data');
    if (!legacy || !Array.isArray(legacy.vulns)) {
      context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ migrated: 0, note: 'no legacy vulnerability-data blob found' }) };
      return;
    }
    const docs = legacy.vulns.filter((v) => v && v.cveId).map((v) => ({ id: vulnDocId(v.cveId), type: VULN_RECORD_TYPE, v }));
    await upsertMany(container, docs);
    await container.items.upsert({ id: VULN_META_ID, type: 'vuln-meta', config: legacy.config || {}, history: legacy.history || [], syncHistory: legacy.syncHistory || [] });
    // Shrink the oversized legacy blob to the small capped fallback right now
    // (otherwise it sits at ~2 MB and trips the 1.5 MB storage alert every sync).
    const before = new Blob([JSON.stringify(legacy)]).size;
    await container.items.upsert(buildLegacyVulnBlob(legacy));
    context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ migrated: docs.length, meta: true, legacyBlobKB: Math.round(before / 1024), legacyCappedTo: LEGACY_VULN_CAP, note: 'per-CVE docs + meta written; legacy vulnerability-data shrunk to the capped fallback' }) };
  } catch (e) {
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

// Migrate the legacy team-worklist.json blob into per-record techdebt docs
// (one Cosmos item per item, so 2-year history can't blow the 2 MB item cap).
// Idempotent: only seeds items that don't already have a record.
async function handleTechDebtMigrate(context) {
  const { container, error } = getContainers();
  if (error) { context.res = { status: 500, body: JSON.stringify({ error }) }; return; }
  try {
    const legacy = await loadStore(container, 'team-worklist');
    const items = (legacy && Array.isArray(legacy.items)) ? legacy.items : [];
    const existing = await container.items.query({ query: 'SELECT c.id FROM c WHERE c.type = @t', parameters: [{ name: '@t', value: 'techdebt' }] }).fetchAll();
    const have = new Set((existing.resources || []).map(r => r.id));
    const docs = items
      .filter(it => it && it.id)
      .map(it => ({ id: 'techdebt:' + it.id, type: 'techdebt', item: it }))
      .filter(d => !have.has(d.id));
    await upsertMany(container, docs);
    // Drain the legacy blob so per-record deletions stick (the client falls back
    // to this blob only while it's non-empty) and we never re-migrate ghosts.
    if (items.length) await container.items.upsert({ id: 'team-worklist', items: [], migratedAt: new Date().toISOString() });
    context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ migrated: docs.length, legacyItems: items.length }) };
  } catch (e) {
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

async function handleTaniumSync(context, req) {
  const { container, error } = getContainers();
  if (error) { context.res = { status: 500, body: JSON.stringify({ error }) }; return; }
  try {
    const triggeredBy = req.headers['x-ms-client-principal'] ? 'sso-user' : 'cron';
    const store = await loadVulnStore(container);
    store.vulns = store.vulns || []; store.syncHistory = store.syncHistory || []; store.config = store.config || {}; store.history = store.history || [];
    const { vulns: incoming, errors } = await fetchTaniumVulnerabilities();
    const now = new Date().toISOString();
    const r = mergeTaniumVulns(store, incoming, errors, now, triggeredBy);
    try { enrichVulnsWithKev(store.vulns, await getCisaKev()); r.kevExploited = (store.vulns || []).filter(v => v.kev && (v.status === 'Open' || v.status === 'In Progress')).length; } catch (e) {}
    const alerts = computeVulnSlaAlerts(store, now);
    recordVulnSnapshot(store, now);
    try {
      const todaySnap = (store.history || [])[(store.history || []).length - 1];
      const cel = (!r.incomplete && todaySnap) ? maybeCelebrateVulnDrop(store, now, todaySnap.totalOpen) : null;
      if (cel) { r.celebrated = cel.dropPct; await _sendCelebrationAlert(cel); }
    } catch (e) {}
    if (alerts.breaches.length) {
      await _sendEntityAlert(`${alerts.breaches.length} vulnerability SLA breach(es)`,
        'Open vulnerabilities past their remediation SLA:',
        alerts.breaches.slice(0, 25).map(v => `${v.cveId} · ${v.severity} · ${v.affectedHostCount} host(s)${v.assigned ? ' · ' + v.assigned : ' · unassigned'}`),
        'vulnerabilities/vuln-sla');
    }
    if (alerts.warnings.length) {
      await _sendEntityAlert(`${alerts.warnings.length} vulnerability SLA warning(s)`,
        'Open vulnerabilities approaching their remediation SLA:',
        alerts.warnings.slice(0, 25).map(v => `${v.cveId} · ${v.severity} · due ${v.dueStr}${v.assigned ? ' · ' + v.assigned : ''}`),
        'vulnerabilities/vuln-sla');
    }
    if (r.incomplete) await logSyncIncompleteServer(container, 'Vulnerabilities', `Tanium vulns (got ${incoming.length} of ~${store.vulns.length})`, errors && errors.length ? errors : [{ error: 'Result count dropped — treated as truncated' }]);
    await persistVulnStore(container, store);
    context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fetched: incoming.length, ...r, breaches: alerts.breaches.length, warnings: alerts.warnings.length, errors: (errors || []).length, syncedAt: now }) };
  } catch (e) {
    context.log.error('tanium-sync failed:', e.message);
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

// Dry-run connection test — runs the configured query but persists NOTHING.
// Returns diagnostics + a couple of raw and normalized rows so the query/token
// can be validated and fields mapped from the UI. Never echoes the token.
async function handleTaniumTest(context) {
  const base = (process.env.TANIUM_BASE_URL || '').replace(/\/+$/, '');
  const token = process.env.TANIUM_API_TOKEN;
  const config = { hasBaseUrl: !!base, hasToken: !!token, usingDefaultQuery: !process.env.TANIUM_VULN_QUERY };
  const send = obj => { context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj) }; };
  try {
    if (!base || !token) { send({ ok: false, config, error: 'Set TANIUM_BASE_URL and TANIUM_API_TOKEN in the app settings first.' }); return; }
    const url = taniumEndpoint();
    const query = process.env.TANIUM_VULN_QUERY || TANIUM_DEFAULT_VULN_QUERY;
    // Small first page for a fast test.
    const res = await curlPostJsonHeaders(url, JSON.stringify({ query, variables: { first: 50 } }), { 'session': token }, 60);
    let payload = null, parseError = null;
    try { payload = JSON.parse(res.body); } catch (e) { parseError = 'Tanium response was not JSON'; }
    const graphqlErrors = (payload && payload.errors) ? payload.errors.map(e => e.message || JSON.stringify(e)) : [];
    const rows = payload ? taniumFlattenComply(payload) : [];
    const cves = new Set();
    for (const r of rows) { const c = normalizeTaniumVuln(r).cveId; if (c) cves.add(c); }
    const pi = payload ? taniumFindPageInfo(payload) : null;
    send({
      ok: res.status === 200 && graphqlErrors.length === 0 && rows.length > 0 && cves.size > 0,
      config, endpoint: url, httpStatus: res.status, parseError, graphqlErrors,
      rowCount: rows.length, distinctCves: cves.size,
      hasNextPage: pi ? !!pi.hasNextPage : undefined,
      sampleRaw: rows.slice(0, 2),
      normalizedSample: rows.slice(0, 2).map(normalizeTaniumVuln),
      bodySnippet: (!payload && res.body) ? String(res.body).slice(0, 600) : undefined
    });
  } catch (e) { send({ ok: false, config, error: e.message }); }
}

/* ============================================================
   VULNERABILITY MITIGATION LOOKUP — per-CVE remediation guidance from
   NVD (NIST) + CISA KEV, with an optional Claude-synthesized summary.
     NVD_API_KEY        optional — raises NVD rate limit (header 'apiKey')
     ANTHROPIC_API_KEY  optional — enables the AI remediation summary
     VULN_AI_MODEL      optional — default claude-haiku-4-5-20251001
   ============================================================ */
let _cisaKevCache = null, _cisaKevAt = 0;
// Health of the last KEV fetch — surfaced so an empty catalog (egress blocked /
// feed down) is distinguishable from "genuinely nothing exploited".
let _cisaKevMeta = { count: 0, fetchedAt: null, error: 'not fetched yet' };
function getCisaKevMeta() { return _cisaKevMeta; }
function _kevRansom(entry) { return !!entry && (entry.knownRansomwareCampaignUse || '').trim().toLowerCase() === 'known'; }
// Stamp each CVE with its CISA KEV (actively-exploited) status. No-op on an empty
// catalog (failed fetch) so we never clear real flags. Returns changed count.
function enrichVulnsWithKev(vulns, kevMap) {
  if (!kevMap || !Object.keys(kevMap).length) return 0;
  let changed = 0;
  for (const v of (vulns || [])) {
    const e = kevMap[(v.cveId || '').toUpperCase()];
    const kev = !!e;
    if (v.kev !== kev) changed++;
    v.kev = kev;
    v.kevRansomware = kev ? _kevRansom(e) : false;
  }
  return changed;
}
// Compact KEV feed for the client overlay: just the exploited CVE ids (+ which are
// ransomware-linked) so the triage list can badge cards before the next sync.
async function handleCisaKev(context) {
  const map = await getCisaKev();
  const ids = Object.keys(map);
  context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids, ransomware: ids.filter(id => _kevRansom(map[id])), meta: getCisaKevMeta() }) };
}
async function getCisaKev() {
  if (_cisaKevCache && (Date.now() - _cisaKevAt) < 6 * 3600 * 1000) return _cisaKevCache;
  try {
    const res = await curlGetRetry('https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json', { 'Accept': 'application/json' }, 60);
    if (res.status === 200) {
      const j = JSON.parse(res.body); const map = {};
      for (const v of (j.vulnerabilities || [])) map[(v.cveID || '').toUpperCase()] = v;
      _cisaKevCache = map; _cisaKevAt = Date.now();
      _cisaKevMeta = { count: Object.keys(map).length, catalogVersion: j.catalogVersion || null, dateReleased: j.dateReleased || null, fetchedAt: new Date(_cisaKevAt).toISOString(), error: null };
    } else {
      _cisaKevMeta = { count: _cisaKevMeta.count, catalogVersion: _cisaKevMeta.catalogVersion, fetchedAt: _cisaKevMeta.fetchedAt, error: 'HTTP ' + res.status, checkedAt: new Date().toISOString() };
    }
  } catch (e) {
    _cisaKevMeta = { count: _cisaKevMeta.count, catalogVersion: _cisaKevMeta.catalogVersion, fetchedAt: _cisaKevMeta.fetchedAt, error: e.message, checkedAt: new Date().toISOString() };
  }
  return _cisaKevCache || {};
}
async function fetchNvdCve(cve) {
  const headers = { 'Accept': 'application/json' };
  if (process.env.NVD_API_KEY) headers['apiKey'] = process.env.NVD_API_KEY;
  const res = await curlGetRetry('https://services.nvd.nist.gov/rest/json/cves/2.0?cveId=' + encodeURIComponent(cve), headers, 40);
  if (res.status !== 200) throw new Error('NVD ' + res.status + ': ' + (res.body || '').slice(0, 200));
  const j = JSON.parse(res.body);
  const item = (j.vulnerabilities || [])[0];
  if (!item || !item.cve) return null;
  const c = item.cve;
  const desc = (c.descriptions || []).find(d => d.lang === 'en');
  const m = c.metrics || {};
  const metric = ((m.cvssMetricV31 || m.cvssMetricV30 || m.cvssMetricV2) || [])[0];
  const cvss = metric && metric.cvssData;
  const cwes = [];
  for (const w of (c.weaknesses || [])) for (const d of (w.description || [])) if (d.value && d.value !== 'NVD-CWE-Other' && d.value !== 'NVD-CWE-noinfo') cwes.push(d.value);
  return {
    cveId: c.id, published: c.published, lastModified: c.lastModified,
    description: desc ? desc.value : '',
    cvss: cvss ? { score: cvss.baseScore, severity: cvss.baseSeverity || (metric && metric.baseSeverity) || '', vector: cvss.vectorString || '' } : null,
    cwes: [...new Set(cwes)],
    references: (c.references || []).map(r => ({ url: r.url, tags: r.tags || [] }))
  };
}
function categorizeRefs(refs) {
  const cat = { patch: [], vendor: [], mitigation: [], exploit: [], other: [] };
  for (const r of (refs || [])) {
    const t = (r.tags || []).map(x => String(x).toLowerCase());
    if (t.includes('patch')) cat.patch.push(r);
    else if (t.includes('mitigation')) cat.mitigation.push(r);
    else if (t.includes('vendor advisory')) cat.vendor.push(r);
    else if (t.includes('exploit')) cat.exploit.push(r);
    else cat.other.push(r);
  }
  return cat;
}
// Shared Claude call. Returns { model, text } | { error } | { skipped }.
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
async function claudeRemediationSummary(cve, nvd, kev) {
  const refLines = ((nvd && nvd.references) || []).slice(0, 15).map(r => `- ${r.url} [${(r.tags || []).join(', ')}]`).join('\n');
  return callClaude(`You are a security remediation assistant. Using only the data below, give concise, actionable remediation steps for ${cve} — specific patch versions, configuration changes, or workarounds where possible. Respond as 4-6 short bullet points, no preamble.

Description: ${(nvd && nvd.description) || 'n/a'}
CVSS: ${(nvd && nvd.cvss) ? `${nvd.cvss.severity} ${nvd.cvss.score} (${nvd.cvss.vector})` : 'n/a'}
CWE: ${((nvd && nvd.cwes) || []).join(', ') || 'n/a'}
CISA required action: ${(kev && kev.requiredAction) || 'not in CISA KEV'}${kev && kev.dueDate ? ` (due ${kev.dueDate})` : ''}
References:
${refLines || 'none'}`, 700);
}

// Generic AI assist — powers exec summary, finding remediation, and finding/
// review write-ups. Body: { task, context:{…} }. Prompts are built server-side.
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
async function handleVulnMitigation(context, req) {
  const cve = (req.query.cve || '').trim();
  if (!/^CVE-\d{4}-\d+$/i.test(cve)) { context.res = { status: 400, body: JSON.stringify({ error: 'Valid cve query param required' }) }; return; }
  try {
    const [nvdRes, kevMap] = await Promise.all([fetchNvdCve(cve).catch(e => ({ _error: e.message })), getCisaKev()]);
    const nvdErr = nvdRes && nvdRes._error;
    const nvd = nvdErr ? null : nvdRes;
    const kev = kevMap[cve.toUpperCase()] || null;
    const summary = (req.query.ai !== '0') ? await claudeRemediationSummary(cve, nvd, kev) : null;
    context.res = {
      status: 200, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cve,
        nvd: nvd ? { description: nvd.description, cvss: nvd.cvss, cwes: nvd.cwes, published: nvd.published, lastModified: nvd.lastModified } : null,
        nvdError: nvdErr || null,
        references: categorizeRefs(nvd ? nvd.references : []),
        kev: kev ? { exploited: true, requiredAction: kev.requiredAction, dueDate: kev.dueDate, dateAdded: kev.dateAdded, ransomware: kev.knownRansomwareCampaignUse, shortDescription: kev.shortDescription } : { exploited: false },
        kevCatalog: getCisaKevMeta(),
        summary
      })
    };
  } catch (e) { context.res = { status: 500, body: JSON.stringify({ error: e.message }) }; }
}

// ---- CVE exclusion assessment -------------------------------------------------
// Given the team's exclusion reason + NVD/CISA-KEV context, Claude assesses the
// residual risk of a time-boxed Tanium exemption and drafts a paste-ready
// justification. POST { cve, reason, product }.
async function handleVulnExclusion(context, req) {
  const body = req.body || {};
  const cve = (body.cve || '').trim();
  const reason = (body.reason || '').trim();
  const product = (body.product || '').trim();
  if (!/^CVE-\d{4}-\d+$/i.test(cve)) { context.res = { status: 400, body: JSON.stringify({ error: 'Valid cve required' }) }; return; }
  if (!reason) { context.res = { status: 400, body: JSON.stringify({ error: 'A brief exclusion reason is required' }) }; return; }
  try {
    const [nvdRes, kevMap] = await Promise.all([fetchNvdCve(cve).catch(e => ({ _error: e.message })), getCisaKev()]);
    const nvd = nvdRes && nvdRes._error ? null : nvdRes;
    const kev = kevMap[cve.toUpperCase()] || null;
    const references = categorizeRefs(nvd ? nvd.references : []);
    const ctx = {
      cve, product,
      cvss: nvd ? nvd.cvss : null,
      description: nvd ? nvd.description : '',
      cwes: nvd ? nvd.cwes : [],
      kevExploited: !!kev,
      kevRansomware: kev ? kev.knownRansomwareCampaignUse : '',
      reason,
    };
    const prompt = `You are a vulnerability risk analyst at a healthcare company. The team wants to grant a TIME-BOXED exclusion (exemption) for ${cve} in Tanium Comply. Their stated reason: "${reason}".
Using ONLY the data below, assess the RESIDUAL risk of granting this exclusion, and write a concise, paste-ready justification for the Tanium exemption record. If the CVE is CISA-KEV (known exploited) or high CVSS and the reason does not clearly remove exposure, rate the risk higher and say why.
DATA: ${JSON.stringify(ctx)}
Respond with ONLY minified JSON, no markdown, no preamble:
{"riskScore":"Low|Medium|High|Critical","rationale":"2-3 sentences on the residual risk given the reason and the CVE context","exemptionText":"3-6 sentence paste-ready exemption justification referencing the reason plus relevant vendor/NVD/KEV context"}`;
    const r = await callClaude(prompt, 900);
    if (r.skipped) { context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ skipped: r.skipped, error: 'AI not configured — set ANTHROPIC_API_KEY', references }) }; return; }
    if (r.error) { context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: r.error, references }) }; return; }
    let parsed = null;
    try { parsed = JSON.parse(_stripFences(r.text || '')); } catch (e) { /* unstructured */ }
    if (!parsed || !parsed.exemptionText) {
      context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'AI returned unstructured output — review manually', raw: r.text || '', references }) };
      return;
    }
    context.res = {
      status: 200, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cve, model: r.model, riskScore: parsed.riskScore || 'Medium', rationale: parsed.rationale || '', exemptionText: parsed.exemptionText, kev: !!kev, cvss: nvd ? nvd.cvss : null, references, generatedAt: new Date().toISOString() })
    };
  } catch (e) { context.res = { status: 500, body: JSON.stringify({ error: e.message }) }; }
}

// ---- Azure removal command — Microsoft Azure expert review -------------------
// We build the Cloud Shell command deterministically on the client (correct
// az/Graph shapes per flagged principal); this runs an independent Azure
// identity-admin expert review that can annotate/correct it and flag risk.
// POST { kind, command }.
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
function taniumPsWrap(cve, body) {
  const safeCve = String(cve).replace(/[^A-Za-z0-9-]/g, '');
  return `<#
  Tanium remediation package - ${safeCve}
  DRAFT generated by FeatherEdge (AI-assisted). REVIEW and TEST on a pilot group
  before broad deployment. Runs as SYSTEM from the Tanium Client Downloads dir.

  Deploy: upload this file to the package as  remediate-${safeCve}.ps1 , then set the
  package command line to:
    powershell.exe -ExecutionPolicy Bypass -NoProfile -File remediate-${safeCve}.ps1
  Exit codes: 0 = success/already-compliant, non-zero = failure (Tanium marks the row failed).
#>
$ErrorActionPreference = 'Stop'
$ProgressPreference    = 'SilentlyContinue'
$CVE = '${safeCve}'
function Log($m) { Write-Host ('[{0}] [{1}] {2}' -f (Get-Date -Format s), $CVE, $m) }

try {
  Log 'Starting remediation'
  # ================= AI-generated remediation body — REVIEW BEFORE USE =================
${body}
  # ================= end AI-generated body =================
  Log 'Remediation completed'
  exit 0
} catch {
  Log ('ERROR: ' + $_.Exception.Message)
  exit 1
}`;
}
// Highest-capability model for the remediation script (drafting + expert review),
// independent of the cheaper VULN_AI_MODEL used for summaries. Overridable.
function vulnScriptModel() { return process.env.VULN_SCRIPT_MODEL || 'claude-opus-4-8'; }
function _stripFences(t) { return (t || '').replace(/^\s*```[a-z]*\s*/i, '').replace(/```\s*$/, '').replace(/\s+$/, ''); }
function _parseJsonLoose(t) {
  if (!t) return null;
  try { return JSON.parse(t); } catch (e) {}
  const m = t.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch (e) {} }
  return null;
}
async function claudeTaniumScriptBody(cve, nvd, kev, product) {
  const refLines = ((nvd && nvd.references) || []).slice(0, 15).map(r => `- ${r.url} [${(r.tags || []).join(', ')}]`).join('\n');
  const r = await callClaude(`You are a senior Windows endpoint-remediation engineer. Write the BODY of a PowerShell remediation for ${cve} that will be deployed via Tanium and run as SYSTEM.

Output ONLY PowerShell statements for the body — do NOT include any preamble, param block, try/catch, execution-policy line, or exit statement (the caller wraps those). Indent each line with two spaces.

Hard requirements:
- Idempotent and check-before-change: detect the current state first; if already remediated, Log a message and do nothing.
- Prefer the official vendor fix (specific KB/patch/version or the documented registry/config mitigation from the references). If the correct fix cannot be determined from the data, DO NOT invent one — emit a clearly-commented "# TODO: manual review - <reason>" and leave the system unchanged.
- No destructive actions (no mass file/registry deletion, no disabling security controls, no data loss). No downloading from untrusted/unofficial URLs. Comment any download with its official source.
- Verify the change and Log the outcome. Use the Log function (already defined) for all output. Throw on genuine failure so the wrapper can exit 1.
- Keep it focused on this CVE only.

CVE: ${cve}
Affected product(s): ${product || 'unknown'}
Description: ${(nvd && nvd.description) || 'n/a'}
CVSS: ${(nvd && nvd.cvss) ? `${nvd.cvss.severity} ${nvd.cvss.score}` : 'n/a'}
CWE: ${((nvd && nvd.cwes) || []).join(', ') || 'n/a'}
CISA required action: ${(kev && kev.requiredAction) || 'not in CISA KEV'}
References:
${refLines || 'none'}`, 1500, vulnScriptModel());
  return r;
}
// Independent expert pass: a Tanium-packaging + PowerShell expert reviews the drafted
// script and returns a corrected body + a short review note + verdict.
async function claudeTaniumScriptReview(cve, fullScript, nvd, kev, product) {
  return callClaude(`You are BOTH a Tanium packaging expert and a senior Windows PowerShell engineer. Independently review the script below, which will be deployed as a Tanium package and run as SYSTEM on Windows endpoints to remediate ${cve}, and produce a corrected, deployment-ready version.

The package launches it as SYSTEM with: powershell.exe -ExecutionPolicy Bypass -NoProfile -File <name>.ps1

Review rigorously for:
- Tanium package conventions: no interactive prompts, works under -NoProfile (no dependence on a PS profile, user profile, or HKCU), works from the Tanium Client Downloads dir as SYSTEM, all output via the Log function, correct exit semantics (0 = success/already-compliant; throw on real failure so the wrapper exits non-zero).
- PowerShell correctness: valid syntax, idempotent, check-before-change, robust error handling, no reliance on modules that may be absent on a stock endpoint.
- Safety: no destructive actions, never disables security controls, downloads only from official vendor sources (flag any URL), least-impact change. If the fix is wrong, unverifiable, or not derivable from the guidance, REPLACE it with a commented "# TODO: manual review - <reason>" and make no change.
- Correctness vs the CVE: does it actually address ${cve}?

Return ONLY a JSON object (no prose, no code fences):
{"body":"<corrected remediation BODY ONLY — the statements between 'Log \\'Starting remediation\\'' and 'Log \\'Remediation completed\\''; two-space indented; NO preamble/param/try-catch/exit>","review":"<2-5 '- ' bullet points: what you checked, what you changed, and any residual risk>","verdict":"ok"|"caution"}

CVE: ${cve}
Affected product(s): ${product || 'unknown'}
CISA required action: ${(kev && kev.requiredAction) || 'not in CISA KEV'}
NVD description: ${(nvd && nvd.description) || 'n/a'}

Script under review:
${fullScript}`, 2200, vulnScriptModel());
}
// Phase 1 (GET): draft the script with the highest model.
async function handleVulnRemediationScript(context, req) {
  const cve = (req.query.cve || '').trim();
  const product = (req.query.product || '').trim();
  if (!/^CVE-\d{4}-\d+$/i.test(cve)) { context.res = { status: 400, body: JSON.stringify({ error: 'Valid cve query param required' }) }; return; }
  try {
    const [nvdRes, kevMap] = await Promise.all([fetchNvdCve(cve).catch(e => ({ _error: e.message })), getCisaKev()]);
    const nvd = (nvdRes && nvdRes._error) ? null : nvdRes;
    const kev = kevMap[cve.toUpperCase()] || null;
    const r = await claudeTaniumScriptBody(cve, nvd, kev, product);
    if (r.skipped) { context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cve, skipped: r.skipped }) }; return; }
    if (r.error) { context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cve, error: r.error }) }; return; }
    context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cve, model: r.model, script: taniumPsWrap(cve, _stripFences(r.text)), phase: 'draft', generatedAt: new Date().toISOString() }) };
  } catch (e) { context.res = { status: 500, body: JSON.stringify({ error: e.message }) }; }
}
// Phase 2 (POST { cve, product, script }): independent Tanium+PowerShell expert review.
// Split from phase 1 so each request stays under the SWA function time limit.
async function handleVulnScriptReview(context, req) {
  const body = req.body || {};
  const cve = (body.cve || '').trim();
  const product = (body.product || '').trim();
  const draft = String(body.script || '');
  if (!/^CVE-\d{4}-\d+$/i.test(cve)) { context.res = { status: 400, body: JSON.stringify({ error: 'Valid cve required' }) }; return; }
  if (!draft) { context.res = { status: 400, body: JSON.stringify({ error: 'script required' }) }; return; }
  try {
    const [nvdRes, kevMap] = await Promise.all([fetchNvdCve(cve).catch(e => ({ _error: e.message })), getCisaKev()]);
    const nvd = (nvdRes && nvdRes._error) ? null : nvdRes;
    const kev = kevMap[cve.toUpperCase()] || null;
    const r = await claudeTaniumScriptReview(cve, draft, nvd, kev, product);
    if (r.skipped) { context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cve, script: draft, reviewed: false, review: 'Expert review off — set ANTHROPIC_API_KEY to enable.', verdict: 'unreviewed' }) }; return; }
    if (r.error) { context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cve, script: draft, reviewed: false, review: 'Expert review failed (' + r.error + ') — showing the first-pass draft.', verdict: 'caution' }) }; return; }
    const parsed = _parseJsonLoose(r.text);
    if (parsed && parsed.body) {
      context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cve, model: r.model, script: taniumPsWrap(cve, _stripFences(parsed.body)), reviewed: true, review: parsed.review || '', verdict: parsed.verdict || 'ok', generatedAt: new Date().toISOString() }) };
    } else {
      context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cve, model: r.model, script: draft, reviewed: false, review: 'Expert review returned unstructured output — showing the first-pass draft. Review manually before use.', verdict: 'caution' }) };
    }
  } catch (e) { context.res = { status: 500, body: JSON.stringify({ error: e.message }) }; }
}

/* ============================================================
   TANIUM PATCH COMPLIANCE — missing/applicable patches per endpoint,
   aggregated per patch. Mirrors the vuln pattern: configurable query
   (TANIUM_PATCH_QUERY), tolerant normalizer, cursor pagination.
   Stored in the 'patch-data' Cosmos blob.
   ============================================================ */
// Patch applicability comes from a Tanium sensor reading (columns/values), scoped
// to a computer group ($cg). Set the group via TANIUM_PATCH_CG (or TANIUM_PATCH_VARS
// JSON, e.g. {"cg":"All Computers"}). The flattener zips columns→rows per endpoint.
const TANIUM_DEFAULT_PATCH_QUERY = `query PatchApplicability($cg: String!, $first: Int = 500, $after: Cursor) {
  endpoints(filter: {memberOf: {name: $cg}}, first: $first, after: $after) {
    edges {
      node {
        computerID
        name
        sensorReadings(sensors: [{name: "Patch - Patch List Applicability"}]) {
          columns { name values }
        }
      }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

// Base GraphQL variables for the patch query — the computer group ($cg) plus any
// extras. TANIUM_PATCH_CG sets cg; TANIUM_PATCH_VARS (JSON) can set/override more.
function _taniumPatchVars() {
  let v = {};
  try { v = JSON.parse(process.env.TANIUM_PATCH_VARS || '{}'); } catch (e) { v = {}; }
  if (process.env.TANIUM_PATCH_CG && v.cg == null) v.cg = process.env.TANIUM_PATCH_CG;
  return v;
}
function normalizeTaniumPatch(row) {
  const g = (...keys) => { for (const k of keys) if (row[k] != null && row[k] !== '') return row[k]; return undefined; };
  const title = String(g('title', 'Title', 'name', 'summary', 'bulletinTitle', 'Patch List Name', 'Patch Name', 'Patch') || '').slice(0, 300);
  const patchId = String(g('patchId', 'KB Articles', 'kbArticles', 'kbArticle', 'KB Article', 'bulletinId', 'Bulletin ID', 'id', 'name') || title || '').trim();
  const host = g('host', 'hostname', 'computerName', 'endpointName', 'name');
  const cveRaw = g('cveIds', 'cves', 'cveId', 'CVE IDs', 'CVE', 'CVEs');
  const cves = Array.isArray(cveRaw) ? cveRaw.map(String) : (cveRaw ? String(cveRaw).split(/[,;\s]+/).filter(x => /^cve-/i.test(x)) : []);
  return {
    patchId,
    title: title || patchId,
    severity: taniumNormalizeSeverity(g('severity', 'Severity', 'severityLevel', 'classification'), null),
    classification: String(g('classification', 'Classification', 'category', 'type', 'msrcSeverity', 'Category') || ''),
    status: String(g('status', 'Install Status', 'state', 'patchStatus', 'Status', 'Applicability', 'Applicable', 'State') || '').trim(),
    releaseDate: g('releaseDate', 'Release Date', 'releasedDate', 'datePublished', 'published', 'Released'),
    product: String(g('product', 'Product', 'OS Type') || ''),
    host: host ? String(host) : '',
    cves
  };
}

// Flatten endpoint-centric patch responses to one row per (endpoint, patch),
// attaching the hostname. Falls back to the generic extractor otherwise.
function taniumFlattenPatches(payload) {
  const root = (payload && payload.data) || payload || {};
  const rows = [];
  const asList = a => Array.isArray(a) ? a : (a && Array.isArray(a.edges) ? a.edges.map(e => (e && e.node) ? e.node : e) : null);
  const tryNode = n => {
    if (!n || typeof n !== 'object') return false;
    const host = n.name || n.hostname || n.computerName || n.computerID || n.id || '';
    // Sensor-reading shape: node.sensorReadings(.columns[{name,values[]}]) — zip
    // the parallel value arrays into one row per patch, keyed by column name.
    const sr = n.sensorReadings;
    const srObj = Array.isArray(sr) ? sr[0] : sr;
    const cols = srObj && Array.isArray(srObj.columns) ? srObj.columns : null;
    if (cols) {
      const nRows = cols.reduce((m, c) => Math.max(m, (c.values || []).length), 0);
      for (let i = 0; i < nRows; i++) { const row = { host, computerID: n.computerID }; for (const col of cols) row[col.name] = (col.values || [])[i]; rows.push(row); }
      return true;
    }
    // Object-array shape: node.patches / applicablePatches / etc.
    const list = asList(n.patches || n.patchStatus || n.patchListItems || n.missingPatches);
    if (!Array.isArray(list)) return false;
    for (const p of list) { if (p && typeof p === 'object') rows.push({ ...p, host }); }
    return true;
  };
  const visit = (v, d) => {
    if (!v || d > 8) return;
    if (Array.isArray(v)) { for (const x of v) visit((x && x.node) ? x.node : x, d + 1); return; }
    if (typeof v === 'object') { if (!tryNode(v)) for (const k of Object.keys(v)) visit(v[k], d + 1); }
  };
  visit(root, 0);
  return rows.length ? rows : taniumExtractRows(payload);
}

async function fetchTaniumPatches() {
  const base = (process.env.TANIUM_BASE_URL || '').replace(/\/+$/, '');
  const token = process.env.TANIUM_API_TOKEN;
  if (!base || !token) throw new Error('Tanium not configured — set TANIUM_BASE_URL and TANIUM_API_TOKEN');
  const url = taniumEndpoint();
  const query = process.env.TANIUM_PATCH_QUERY || TANIUM_DEFAULT_PATCH_QUERY;
  const PAGE = parseInt(process.env.TANIUM_PAGE_SIZE || '1000', 10);
  const supportsFirst = /\$first\b/.test(query), supportsAfter = /\$after\b/.test(query);
  const baseVars = _taniumPatchVars();
  const errors = [];
  const byId = new Map();
  let after = null, pages = 0; const maxPages = 50;
  while (pages < maxPages) {
    const variables = { ...baseVars };
    if (supportsFirst) variables.first = PAGE;
    if (after && supportsAfter) variables.after = after;
    const res = await curlPostJsonHeaders(url, JSON.stringify({ query, variables }), { 'session': token }, 90);
    if (res.status !== 200) throw new Error('Tanium ' + res.status + ': ' + (res.body || '').slice(0, 300));
    let payload;
    try { payload = JSON.parse(res.body); } catch (e) { throw new Error('Tanium response not JSON'); }
    if (payload.errors && payload.errors.length) { for (const e of payload.errors) errors.push({ error: e.message || JSON.stringify(e) }); break; }
    for (const r of taniumFlattenPatches(payload)) {
      const p = normalizeTaniumPatch(r);
      if (!p.patchId) continue;
      // Compliance = gaps only: skip already-installed and not-applicable rows
      // (override with TANIUM_PATCH_INCLUDE_ALL=1 to keep everything).
      const st = (p.status || '').toLowerCase();
      if (!process.env.TANIUM_PATCH_INCLUDE_ALL && (st === 'installed' || st.includes('not applicable'))) continue;
      const ex = byId.get(p.patchId);
      if (ex) {
        if (p.host) { ex.affectedHostCount++; if (!ex.sampleHosts.includes(p.host) && ex.sampleHosts.length < VULN_MAX_HOSTS) ex.sampleHosts.push(p.host); }
        if (p.cves.length) ex.cves = [...new Set([...ex.cves, ...p.cves])].slice(0, 50);
        if (!ex.releaseDate && p.releaseDate) ex.releaseDate = p.releaseDate;
        if (!ex.product && p.product) ex.product = p.product;
        if ((!ex.severity || ex.severity === 'Informational') && p.severity) ex.severity = p.severity;
      } else {
        byId.set(p.patchId, { patchId: p.patchId, title: p.title, severity: p.severity, classification: p.classification, status: p.status, releaseDate: p.releaseDate, product: p.product, cves: p.cves, affectedHostCount: p.host ? 1 : 0, sampleHosts: p.host ? [p.host] : [] });
      }
    }
    pages++;
    const pi = taniumFindPageInfo(payload);
    if (supportsAfter && pi && pi.hasNextPage && pi.endCursor) { after = pi.endCursor; continue; }
    if (pi && pi.hasNextPage) errors.push({ error: `Only the first page of endpoints was read — the query has no $after, so the rest of the fleet was not pulled. Add $after/after: to paginate.` });
    break;
  }
  if (pages >= maxPages) errors.push({ error: `Pagination cap reached (${maxPages} pages).` });
  return { patches: [...byId.values()], errors };
}

// Patch data is inventory (no per-item review state to preserve), so a clean
// run replaces wholesale; an incomplete run keeps prior data (no wipe).
function mergeTaniumPatches(store, incoming, errors, now, triggeredBy) {
  const fetchErrors = errors || [];
  const prevCount = (store.patches || []).length;
  const incomplete = fetchErrors.length > 0 || (prevCount > 0 && incoming.length < Math.ceil(prevCount * 0.8));
  if (!incomplete) store.patches = incoming.map(p => ({ ...p, lastSyncedAt: now }));
  store.syncHistory = store.syncHistory || [];
  store.syncHistory.push({ id: now + '-patch', runAt: now, triggeredBy: triggeredBy || 'cron', total: incoming.length, errors: fetchErrors.length, deferred: incomplete || undefined });
  if (store.syncHistory.length > 500) store.syncHistory = store.syncHistory.slice(-500);
  return { total: incoming.length, incomplete };
}

async function handleTaniumPatchSync(context, req) {
  const { container, error } = getContainers();
  if (error) { context.res = { status: 500, body: JSON.stringify({ error }) }; return; }
  try {
    const triggeredBy = req.headers['x-ms-client-principal'] ? 'sso-user' : 'cron';
    let store = await loadStore(container, 'patch-data');
    if (!store) store = { id: 'patch-data' };
    store.id = 'patch-data'; store.patches = store.patches || []; store.syncHistory = store.syncHistory || [];
    const { patches, errors } = await fetchTaniumPatches();
    const now = new Date().toISOString();
    const r = mergeTaniumPatches(store, patches, errors, now, triggeredBy);
    if (r.incomplete) await logSyncIncompleteServer(container, 'Patches', `Tanium patches (got ${patches.length} of ~${store.patches.length})`, errors && errors.length ? errors : [{ error: 'Result count dropped — treated as truncated' }]);
    await container.items.upsert(store);
    context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fetched: patches.length, ...r, errors: (errors || []).length, syncedAt: now }) };
  } catch (e) { context.log.error('tanium-patch-sync failed:', e.message); context.res = { status: 500, body: JSON.stringify({ error: e.message }) }; }
}

async function handleTaniumPatchTest(context) {
  const base = (process.env.TANIUM_BASE_URL || '').replace(/\/+$/, '');
  const token = process.env.TANIUM_API_TOKEN;
  const config = { hasBaseUrl: !!base, hasToken: !!token, usingDefaultQuery: !process.env.TANIUM_PATCH_QUERY };
  const send = obj => { context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj) }; };
  try {
    if (!base || !token) { send({ ok: false, config, error: 'Set TANIUM_BASE_URL and TANIUM_API_TOKEN in app settings first.' }); return; }
    const url = taniumEndpoint();
    const query = process.env.TANIUM_PATCH_QUERY || TANIUM_DEFAULT_PATCH_QUERY;
    const vars = _taniumPatchVars(); if (/\$first\b/.test(query)) vars.first = 50;
    const res = await curlPostJsonHeaders(url, JSON.stringify({ query, variables: vars }), { 'session': token }, 60);
    let payload = null, parseError = null;
    try { payload = JSON.parse(res.body); } catch (e) { parseError = 'Tanium response was not JSON'; }
    const graphqlErrors = (payload && payload.errors) ? payload.errors.map(e => e.message || JSON.stringify(e)) : [];
    const rows = payload ? taniumFlattenPatches(payload) : [];
    const ids = new Set();
    for (const r of rows) { const p = normalizeTaniumPatch(r).patchId; if (p) ids.add(p); }
    const pi = payload ? taniumFindPageInfo(payload) : null;
    send({
      ok: res.status === 200 && graphqlErrors.length === 0 && rows.length > 0 && ids.size > 0,
      config, endpoint: url, httpStatus: res.status, parseError, graphqlErrors,
      rowCount: rows.length, distinctPatches: ids.size, hasNextPage: pi ? !!pi.hasNextPage : undefined,
      sampleRaw: rows.slice(0, 2), normalizedSample: rows.slice(0, 2).map(normalizeTaniumPatch),
      bodySnippet: (!payload && res.body) ? String(res.body).slice(0, 600) : undefined
    });
  } catch (e) { send({ ok: false, config, error: e.message }); }
}

// Pure merge — mirrors the client's mergeRules() in index.html.
// Mutates store in place; returns counts.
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
function computePrivRoleDue(idData) {
  const cadence = parseInt(process.env.PRIV_REVIEW_CADENCE_DAYS, 10) || 30;
  const soonWin = parseInt(process.env.PRIV_REVIEW_DUESOON_DAYS, 10) || 7;
  const now = Date.now();
  const overdue = [], comingDue = [];
  for (const r of ((idData && idData.directoryRoles) || [])) {
    if (!r.isPrivileged) continue;
    if (!r.lastReviewedAt) { overdue.push({ name: r.roleName, label: 'never reviewed' }); continue; }
    const due = new Date(r.lastReviewedAt).getTime() + cadence * 86400000;
    const days = Math.floor((due - now) / 86400000);
    if (now > due) overdue.push({ name: r.roleName, label: `overdue ${Math.abs(days)}d` });
    else if (days <= soonWin) comingDue.push({ name: r.roleName, label: `due in ${days}d` });
  }
  return { overdue, comingDue, cadence };
}
// Deep-link into the SPA — the app reads location.hash on load and navigates to
// the matching "product/sub-page" (see the hash handling + navigateTo in index.html).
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
function buildPrivAlertCard(additions, actor, baseUrl) {
  const lines = additions.map(a => `• ${a.member} → ${a.role}${a.via && a.via !== 'Direct' ? ` (via ${a.via})` : ''}`).join('\n');
  const card = {
    type: 'AdaptiveCard', $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', version: '1.4',
    body: [
      { type: 'TextBlock', size: 'Large', weight: 'Bolder', color: 'Attention', text: '🚨 New privileged role assignment' },
      { type: 'TextBlock', wrap: true, text: `${additions.length} member(s) newly added to privileged Entra directory role(s)${actor ? ' (detected by ' + actor + ')' : ''}:` },
      { type: 'TextBlock', wrap: true, text: lines }
    ]
  };
  if (baseUrl) card.actions = [{ type: 'Action.OpenUrl', title: 'Review now', url: feDeepLink(baseUrl, 'identity/id-roles') }];
  return { type: 'message', attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', content: card }] };
}
function buildPrivAlertHtml(additions, actor, baseUrl) {
  const li = additions.map(a => `<li><strong>${escapeHtml(a.member)}</strong> → ${escapeHtml(a.role)}${a.via && a.via !== 'Direct' ? ` <em>(via ${escapeHtml(a.via)})</em>` : ''}</li>`).join('');
  return `<div style="font-family:Segoe UI,Arial,sans-serif;">
    <h2 style="color:#b91c1c;">🚨 New privileged role assignment</h2>
    <p>${additions.length} member(s) newly added to privileged Entra directory role(s)${actor ? ' (detected by ' + escapeHtml(actor) + ')' : ''}:</p>
    <ul>${li}</ul>
    ${baseUrl ? `<p><a href="${escapeHtml(feDeepLink(baseUrl, 'identity/id-roles'))}">Review now in FeatherEdge → Azure Roles</a></p>` : ''}
    <hr><p style="font-size:12px;color:#888;">Automated alert from FeatherEdge.</p>
  </div>`;
}
async function handlePrivRoleAlert(context, req) {
  try {
    const additions = ((req.body && req.body.additions) || []).filter(a => a && a.role && a.member).slice(0, 50);
    if (!additions.length) { context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sent: false, reason: 'no additions' }) }; return; }
    const actor = (req.body && req.body.actor) || '';
    const baseUrl = process.env.FEATHEREDGE_BASE_URL || '';
    const out = { count: additions.length };
    if (process.env.TEAMS_WORKFLOW_URL) {
      try { out.teams = await postTeams(process.env.TEAMS_WORKFLOW_URL, buildPrivAlertCard(additions, actor, baseUrl)); } catch (e) { out.teamsError = e.message; }
    }
    if (process.env.REVIEW_DIGEST_FROM && process.env.REVIEW_DIGEST_TO) {
      try { out.email = await graphSendMail(`🚨 FeatherEdge: ${additions.length} new privileged role assignment(s)`, buildPrivAlertHtml(additions, actor, baseUrl)); } catch (e) { out.emailError = e.message; }
    }
    if (!process.env.TEAMS_WORKFLOW_URL && !process.env.REVIEW_DIGEST_FROM) out.warning = 'No channel configured';
    context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sent: true, ...out }) };
  } catch (e) {
    context.log.error('priv-role-alert failed:', e.message);
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

// Generic alert — title + lead + bullet lines → Teams card + email. Used for
// new external guests and reusable for other event-driven alerts.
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
const PRIV_DORMANT = 90;

async function _sendEntityAlert(title, lead, lines, route) {
  const baseUrl = process.env.FEATHEREDGE_BASE_URL || '';
  try { if (process.env.TEAMS_WORKFLOW_URL) await postTeams(process.env.TEAMS_WORKFLOW_URL, buildEntityAlertCard(title, lead, lines, baseUrl, route)); } catch (e) { /* non-fatal */ }
  try { if (process.env.REVIEW_DIGEST_FROM && process.env.REVIEW_DIGEST_TO) await graphSendMail('🔔 ' + title, buildEntityAlertHtml(title, lead, lines, baseUrl, route)); } catch (e) { /* non-fatal */ }
}

// Celebrate a meaningful (>=10%) day-over-day drop in OPEN vulnerabilities.
// Compares the current open count to the most recent prior-DAY posture snapshot;
// fires at most once per day (store.lastCelebratedDate). Returns the drop details
// or null. Caller guards on a complete run so a partial fetch can't fake a drop.
const VULN_CELEBRATE_PCT = 10;
function maybeCelebrateVulnDrop(store, now, curOpen) {
  const today = now.slice(0, 10);
  const hist = store.history || [];
  let prev = null;
  for (let i = hist.length - 1; i >= 0; i--) { if (hist[i].date !== today) { prev = hist[i]; break; } }
  if (!prev) return null;
  const prevOpen = prev.totalOpen || 0;
  if (prevOpen <= 0 || curOpen >= prevOpen) return null;
  const dropPct = Math.round(((prevOpen - curOpen) / prevOpen) * 100);
  if (dropPct < VULN_CELEBRATE_PCT) return null;
  if (store.lastCelebratedDate === today) return null; // once per day
  store.lastCelebratedDate = today;
  return { prevOpen, curOpen, dropPct, prevDate: prev.date };
}
async function _sendCelebrationAlert(c) {
  const fewer = (c.prevOpen - c.curOpen);
  await _sendEntityAlert(
    `🎉 Open vulnerabilities down ${c.dropPct}%`,
    `Nice work — open vulnerabilities dropped from ${c.prevOpen.toLocaleString()} to ${c.curOpen.toLocaleString()} (−${c.dropPct}%) since ${c.prevDate}.`,
    [`${fewer.toLocaleString()} fewer open vulnerabilities.`, `Now tracking ${c.curOpen.toLocaleString()} open.`, 'Thanks to everyone driving remediation. 🙌'],
    'vulnerabilities/vuln-dashboard');
}

// Fire a sample alert through the real Teams + email path and report per-channel
// success/failure (unlike _sendEntityAlert, errors are surfaced). Testing aid.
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

async function autoSyncGuests(store, now, container) {
  const { accounts: incoming, errors } = await fetchGraphGuests();
  const fetchErrors = errors || [];
  const had = store.externalAccounts.length;
  const incomplete = fetchErrors.length > 0 || (had > 0 && incoming.length < Math.ceil(had * 0.8));
  const prevSnap = store.externalAccounts.map(a => ({ accountId: a.accountId, accountEnabled: a.accountEnabled }));
  const newGuests = []; let added = 0, updated = 0;
  const ids = new Set(incoming.map(a => a.accountId));
  for (const inc of incoming) {
    const ex = store.externalAccounts.find(a => a.accountId === inc.accountId);
    if (ex) {
      const prevEnabled = ex.accountEnabled, prevDormant = ex.dormantDays, wasReviewed = ex.compliance === 'Compliant';
      Object.assign(ex, { displayName: inc.displayName, mail: inc.mail, userPrincipalName: inc.userPrincipalName, accountEnabled: inc.accountEnabled, createdDateTime: inc.createdDateTime, externalUserState: inc.externalUserState, externalUserStateChangeDateTime: inc.externalUserStateChangeDateTime, companyName: inc.companyName, creationType: inc.creationType, lastSignIn: inc.lastSignIn, dormantDays: inc.dormantDays, lastSyncedAt: now });
      if (ex.compliance === 'Stale') ex.compliance = 'Needs Review';
      if (wasReviewed) {
        const nd = prevEnabled !== false && inc.accountEnabled === false;
        const ndo = (prevDormant == null || prevDormant <= PRIV_DORMANT) && inc.dormantDays != null && inc.dormantDays > PRIV_DORMANT;
        if (nd || ndo) { ex.compliance = 'Needs Review'; ex.autoRevertedAt = now; }
      }
      updated++;
    } else { store.externalAccounts.push({ ...inc, compliance: 'Needs Review', lastSyncedAt: now, createdAt: now }); added++; newGuests.push(inc); }
  }
  if (!incomplete) for (const a of store.externalAccounts) if (!ids.has(a.accountId) && a.compliance !== 'Stale') { a.compliance = 'Stale'; a.staleSince = now; }
  if (incomplete) await logSyncIncompleteServer(container, 'Identity', `Guest accounts (got ${incoming.length} of ~${had})`, fetchErrors.length ? fetchErrors : [{ error: `Guest count dropped ${had}→${incoming.length}` }]);
  store.syncHistory.push({ id: now + '-g', runAt: now, triggeredBy: 'cron', kind: 'external', total: incoming.length, added, updated, errors: fetchErrors.length, deferred: incomplete || undefined });
  // Drift → activity log (added/removed + enable/disable changes)
  const gDrift = diffServer(prevSnap, incoming, a => a.accountId, a => a.displayName || a.mail || a.accountId, k => k === 'removed' ? 'warning' : 'info');
  const prevEnabledMap = new Map(prevSnap.map(p => [p.accountId, p.accountEnabled]));
  for (const inc of incoming) { if (prevEnabledMap.has(inc.accountId) && prevEnabledMap.get(inc.accountId) !== inc.accountEnabled) gDrift.push({ kind: 'modified', name: inc.displayName || inc.accountId, severity: 'medium', detail: 'Enabled: ' + (prevEnabledMap.get(inc.accountId) === false ? 'false' : 'true') + ' → ' + (inc.accountEnabled === false ? 'false' : 'true') }); }
  await recordDriftServer(container, 'Identity', 'Guest', gDrift);
  let alerted = false;
  if (newGuests.length && had && !incomplete) {
    await _sendEntityAlert(`${newGuests.length} new external guest account(s)`, 'New B2B guest account(s) appeared on the daily sync — review external access.', newGuests.slice(0, 50).map(g => `${g.displayName} (${g.mail || g.userPrincipalName || '—'})${g.companyName ? ' · ' + g.companyName : ''}`), 'identity/id-external');
    alerted = true;
  }
  return { total: incoming.length, added, updated, newGuests: newGuests.length, alerted };
}

async function autoSyncGroups(store, now, container) {
  const { groups: incoming, errors } = await fetchGraphGroups();
  const fetchErrors = errors || [];
  const prevCount = store.groups.length;
  const incomplete = fetchErrors.length > 0 || (prevCount > 0 && incoming.length < Math.ceil(prevCount * 0.8));
  const prevSnap = store.groups.map(g => ({ groupId: g.groupId, displayName: g.displayName }));
  let added = 0, updated = 0; const ids = new Set(incoming.map(g => g.groupId));
  for (const inc of incoming) {
    const ex = store.groups.find(g => g.groupId === inc.groupId);
    if (ex) {
      Object.assign(ex, {
        displayName: inc.displayName, description: inc.description, mailNickname: inc.mailNickname,
        securityEnabled: inc.securityEnabled, isM365: inc.isM365, isDynamic: inc.isDynamic,
        membershipRule: inc.membershipRule, lastSyncedAt: now,
        roleAssignments: inc.roleAssignments !== undefined ? inc.roleAssignments : ex.roleAssignments,
        appAssignments: inc.appAssignments !== undefined ? inc.appAssignments : ex.appAssignments,
      });
      if (ex.compliance === 'Stale') ex.compliance = 'Needs Review';
      updated++;
    }
    else { store.groups.push({ ...inc, compliance: 'Needs Review', lastSyncedAt: now, createdAt: now }); added++; }
  }
  if (!incomplete) for (const g of store.groups) if (!ids.has(g.groupId) && g.compliance !== 'Stale') { g.compliance = 'Stale'; g.staleSince = now; }
  if (incomplete) await logSyncIncompleteServer(container, 'Identity', `Security groups (got ${incoming.length} of ~${prevCount})`, fetchErrors.length ? fetchErrors : [{ error: `Group count dropped ${prevCount}→${incoming.length}` }]);

  store.syncHistory.push({ id: now + '-grp', runAt: now, triggeredBy: 'cron', total: incoming.length, added, updated, errors: fetchErrors.length, deferred: incomplete || undefined });
  await recordDriftServer(container, 'Identity', 'Group', diffServer(prevSnap, incoming, g => g.groupId, g => g.displayName || g.groupId));
  return { total: incoming.length, added, updated, errors: fetchErrors.length, errorDetail: fetchErrors.slice(0, 5) };
}

async function autoSyncArmRoles(store, now, container) {
  const { assignments: incoming, errors } = await fetchAzureRoles();
  if (!incoming.length && store.roles.length) return { skipped: '0 returned — kept existing', total: 0 };
  const fetchErrors = errors || [];
  const prevCount = store.roles.length;
  const incomplete = fetchErrors.length > 0 || (prevCount > 0 && incoming.length < Math.ceil(prevCount * 0.8));
  const prevSnap = store.roles.map(r => ({ assignmentId: r.assignmentId, principalName: r.principalName, roleName: r.roleName }));
  let added = 0, updated = 0; const ids = new Set(incoming.map(a => a.assignmentId));
  for (const inc of incoming) {
    const ex = store.roles.find(r => r.assignmentId === inc.assignmentId);
    if (ex) { Object.assign(ex, { principalName: inc.principalName, principalEmail: inc.principalEmail, principalType: inc.principalType, principalId: inc.principalId, roleName: inc.roleName, roleId: inc.roleId, scope: inc.scope, scopeLevel: inc.scopeLevel, resourceGroup: inc.resourceGroup, resource: inc.resource, subscriptionId: inc.subscriptionId, lastSyncedAt: now }); if (ex.compliance === 'Stale') ex.compliance = 'Needs Review'; updated++; }
    else { store.roles.push({ ...inc, compliance: 'Needs Review', lastSyncedAt: now, createdAt: now }); added++; }
  }
  // Defer Stale-marking on an incomplete run so transiently-missing assignments
  // don't flap to Stale and back.
  if (!incomplete) for (const r of store.roles) if (!ids.has(r.assignmentId) && r.compliance !== 'Stale') { r.compliance = 'Stale'; r.staleSince = now; }
  if (incomplete) await logSyncIncompleteServer(container, 'Identity', `Azure RBAC roles (got ${incoming.length} of ~${prevCount})`, fetchErrors.length ? fetchErrors : [{ error: `Assignment count dropped ${prevCount}→${incoming.length}` }]);
  store.rolesyncHistory.push({ id: now + '-arm', runAt: now, triggeredBy: 'cron', kind: 'arm', armTotal: incoming.length, armAdded: added, armUpdated: updated, errors: fetchErrors.length, deferred: incomplete || undefined });
  const _priv = r => /owner|admin|contributor|user access administrator|global/i.test(String((r && r.roleName) || ''));
  await recordDriftServer(container, 'Identity', 'Role', diffServer(prevSnap, incoming, a => a.assignmentId, a => `${a.principalName} → ${a.roleName}`, (k, e) => k === 'added' ? (_priv(e) ? 'high' : 'info') : 'info'));
  return { total: incoming.length, added, updated };
}

async function autoSyncDirRoles(store, now, container) {
  const { roles: incoming, errors } = await fetchDirectoryRoles();
  const membersMap = (await loadStore(container, 'identity-roles-members')) || {};
  const prevRoles = store.directoryRoles || [];
  const prevByTmpl = new Map(prevRoles.map(r => [r.roleTemplateId || r.roleId, r]));
  const incTmpls = new Set(incoming.map(inc => inc.roleTemplateId || inc.roleId));
  const membersOf = r => (r && r.roleId && Array.isArray(membersMap[r.roleId])) ? membersMap[r.roleId] : ((r && r.members) || []);

  // A run is "incomplete" if any Graph call/page/group-expansion failed, or if
  // the role count cratered vs the prior snapshot (catches silent truncation
  // that didn't surface as an error). On an incomplete run we DEFER all
  // destructive work — no removals, no review-state resets, no alerts, and the
  // members snapshot/baseline is preserved exactly — so a transiently-missing
  // role/member is never recorded as removed (which is what made it look "added"
  // on the next clean sync and fired false alerts).
  const fetchErrors = errors || [];
  const prevCount = prevRoles.length;
  const suspectTruncation = prevCount > 0 && incoming.length < Math.ceil(prevCount * 0.8);
  const deferDestructive = fetchErrors.length > 0 || suspectTruncation;

  const privAdditions = []; let dxAdded = 0, dxRemoved = 0; const drift = [];
  const merged = [];

  for (const inc of incoming) {
    const prev = prevByTmpl.get(inc.roleTemplateId || inc.roleId);
    // Existing role on a deferred run: refresh only safe metadata, keep the
    // prior members + review state + baseline untouched.
    if (deferDestructive && prev && Object.keys(prev).length) {
      merged.push({ ...prev, roleName: inc.roleName, description: inc.description, isPrivileged: inc.isPrivileged, members: membersOf(prev), lastSyncedAt: now });
      continue;
    }
    // Clean run (full diff) OR a brand-new role (hadPrior=false → no diff/alert).
    const prevObj = prev || {};
    const prevMembers = membersOf(prevObj);
    const hadPrior = Object.keys(prevObj).length > 0 && prevMembers.length > 0;
    const prevIds = new Set(prevMembers.map(m => m.id));
    const incIds = new Set((inc.members || []).map(m => m.id));
    const addedM = (inc.members || []).filter(m => !prevIds.has(m.id));
    const removedM = prevMembers.filter(m => !incIds.has(m.id));
    let changes = prevObj.changes || null;
    if (hadPrior && (addedM.length || removedM.length)) {
      changes = { at: now, added: addedM.map(m => m.displayName || m.upn || m.id), removed: removedM.map(m => m.displayName || m.upn || m.id) };
      dxAdded += addedM.length; dxRemoved += removedM.length;
      for (const m of addedM) drift.push({ kind: 'added', name: `${inc.roleName}: ${m.displayName || m.upn || m.id}`, severity: inc.isPrivileged ? 'high' : 'info' });
      for (const m of removedM) drift.push({ kind: 'removed', name: `${inc.roleName}: ${m.displayName || m.upn || m.id}`, severity: inc.isPrivileged ? 'medium' : 'info' });
      if (inc.isPrivileged) for (const m of addedM) privAdditions.push({ role: inc.roleName, member: m.displayName || m.upn || m.id, via: m.via || 'Direct' });
    }
    let compliance = prevObj.compliance || 'Needs Review';
    if (hadPrior && (addedM.length || removedM.length) && inc.isPrivileged && compliance === 'Compliant') compliance = 'Needs Review';
    merged.push({ ...inc, compliance, lastReviewedAt: prevObj.lastReviewedAt, lastReviewedBy: prevObj.lastReviewedBy, memberStates: prevObj.memberStates || {}, changes, createdAt: prevObj.createdAt || now, lastSyncedAt: now });
  }

  // On a deferred run, retain prior roles that are missing from this run (a real
  // removal will drop them on the next clean run). On a clean run, a genuinely
  // removed role legitimately disappears here.
  if (deferDestructive) {
    for (const prev of prevRoles) {
      if (!incTmpls.has(prev.roleTemplateId || prev.roleId)) merged.push({ ...prev, members: membersOf(prev), lastSyncedAt: prev.lastSyncedAt || now });
    }
  }

  store.directoryRoles = merged;
  // Persist members to the separate blob; strip from identity-data to stay under 2MB
  const newMembersMap = { id: 'identity-roles-members' };
  for (const r of store.directoryRoles) { if (r.members && r.members.length) newMembersMap[r.roleId] = r.members; }
  for (const r of store.directoryRoles) { r.memberCount = r.memberCount ?? (r.members || []).length; delete r.members; }
  await container.items.upsert(newMembersMap);
  store.rolesyncHistory.push({ id: now + '-dir', runAt: now, triggeredBy: 'cron', kind: 'directory', dirRolesTotal: incoming.length, errors: fetchErrors.length, deferred: deferDestructive || undefined });
  await recordDriftServer(container, 'Identity', 'Directory Role', drift);
  if (deferDestructive) {
    await logSyncIncompleteServer(container, 'Identity', `Directory roles (got ${incoming.length} of ~${prevCount})`,
      fetchErrors.length ? fetchErrors : [{ error: `Role count dropped ${prevCount}→${incoming.length} — treated as truncated` }]);
  }
  if (!deferDestructive && privAdditions.length) {
    const baseUrl = process.env.FEATHEREDGE_BASE_URL || '';
    try { if (process.env.TEAMS_WORKFLOW_URL) await postTeams(process.env.TEAMS_WORKFLOW_URL, buildPrivAlertCard(privAdditions, 'daily sync', baseUrl)); } catch (e) {}
    try { if (process.env.REVIEW_DIGEST_FROM && process.env.REVIEW_DIGEST_TO) await graphSendMail(`🚨 FeatherEdge: ${privAdditions.length} new privileged role assignment(s)`, buildPrivAlertHtml(privAdditions, 'daily sync', baseUrl)); } catch (e) {}
  }
  return { dirRolesTotal: incoming.length, added: dxAdded, removed: dxRemoved, privAdditions: privAdditions.length, deferred: deferDestructive };
}

async function autoSyncApps(store, now, container) {
  const { apps: incoming, errors } = await fetchAppRegistrations();
  store.apps = store.apps || [];
  const fetchErrors = errors || [];
  const prevCount = store.apps.length;
  const incomplete = fetchErrors.length > 0 || (prevCount > 0 && incoming.length < Math.ceil(prevCount * 0.8));
  const prevSnap = store.apps.map(a => ({ appObjectId: a.appObjectId, displayName: a.displayName }));
  let added = 0, updated = 0; const ids = new Set(incoming.map(a => a.appObjectId));
  for (const inc of incoming) {
    const ex = store.apps.find(a => a.appObjectId === inc.appObjectId);
    if (ex) { Object.assign(ex, inc, { compliance: ex.compliance === 'Stale' ? 'Needs Review' : ex.compliance, lastSyncedAt: now }); updated++; }
    else { store.apps.push({ ...inc, compliance: 'Needs Review', lastSyncedAt: now, createdAt: now }); added++; }
  }
  if (!incomplete) for (const a of store.apps) if (!ids.has(a.appObjectId) && a.compliance !== 'Stale') { a.compliance = 'Stale'; a.staleSince = now; }
  if (incomplete) await logSyncIncompleteServer(container, 'Identity', `App registrations (got ${incoming.length} of ~${prevCount})`, fetchErrors.length ? fetchErrors : [{ error: `App count dropped ${prevCount}→${incoming.length}` }]);
  store.syncHistory.push({ id: now + '-apps', runAt: now, triggeredBy: 'cron', kind: 'apps', total: incoming.length, added, updated, errors: fetchErrors.length, deferred: incomplete || undefined });
  await recordDriftServer(container, 'Identity', 'App', diffServer(prevSnap, incoming, a => a.appObjectId, a => a.displayName, (k, e) => k === 'added' ? ((e.highRiskPerms && e.highRiskPerms.length) ? 'high' : 'medium') : 'info'));
  return { total: incoming.length, added, updated };
}

async function autoSyncAuthPosture(store, now) {
  const errs = []; let ca = 0, mfaTotal = 0, mem = 0;
  try { const c = await fetchConditionalAccess(); store.caPolicies = c.policies || []; ca = store.caPolicies.length; } catch (e) { errs.push('CA: ' + e.message); }
  try { const m = await fetchMfaRegistration(); store.mfaSummary = { ...m.summary, syncedAt: now }; mfaTotal = store.mfaSummary.total || 0; } catch (e) { errs.push('MFA: ' + e.message); }
  try { const mm = await fetchMemberAccounts(); store.memberAccounts = mm.accounts || []; mem = store.memberAccounts.length; } catch (e) { errs.push('Members: ' + e.message); }
  store.syncHistory.push({ id: now + '-auth', runAt: now, triggeredBy: 'cron', kind: 'authposture', total: ca + mem, added: 0, updated: 0, errors: errs.length });
  return { caPolicies: ca, mfaUsers: mfaTotal, members: mem, errors: errs };
}

// Entra ID Protection — risky users + recent risk detections. Needs P2 +
// IdentityRiskyUser.Read.All / IdentityRiskEvent.Read.All (403s until granted).
async function fetchIdentityRisk() {
  const token = await getGraphToken();
  const errors = [];
  const get = async (field, url) => { try { return await graphGetAllPages(token, url); } catch (e) { errors.push({ field, error: e.message }); return null; } };
  const rawUsers = await get('riskyUsers', 'https://graph.microsoft.com/v1.0/identityProtection/riskyUsers?$select=id,userPrincipalName,userDisplayName,riskLevel,riskState,riskDetail,riskLastUpdatedDateTime&$top=500');
  const rawDet = await get('riskDetections', 'https://graph.microsoft.com/v1.0/identityProtection/riskDetections?$select=id,userPrincipalName,userDisplayName,riskEventType,riskLevel,riskState,activity,ipAddress,detectedDateTime,location&$top=200');
  const loc = l => l ? [l.city, l.state, l.countryOrRegion].filter(Boolean).join(', ') : '';
  const riskyUsers = (rawUsers || []).map(u => ({ id: u.id, upn: u.userPrincipalName || '', name: u.userDisplayName || '', riskLevel: u.riskLevel || 'none', riskState: u.riskState || '', riskDetail: u.riskDetail || '', updatedAt: u.riskLastUpdatedDateTime || '' }));
  const riskDetections = (rawDet || []).map(d => ({ id: d.id, upn: d.userPrincipalName || '', name: d.userDisplayName || '', riskType: d.riskEventType || d.riskType || '', riskLevel: d.riskLevel || 'none', riskState: d.riskState || '', activity: d.activity || '', ip: d.ipAddress || '', at: d.detectedDateTime || '', location: loc(d.location) }))
    .sort((a, b) => (b.at || '').localeCompare(a.at || ''));
  return { riskyUsers, riskDetections, rawUsers, rawDet, errors };
}
async function autoSyncIdentityRisk(store, now, container) {
  const { riskyUsers, riskDetections, rawUsers, rawDet, errors } = await fetchIdentityRisk();
  // Only replace a list if its fetch succeeded (don't wipe on a 403/transient).
  if (rawUsers !== null) store.riskyUsers = riskyUsers;
  if (rawDet !== null) store.riskDetections = riskDetections;
  store.riskSyncErrors = (errors || []).map(e => (e.field ? e.field + ': ' : '') + e.error);
  store.syncHistory.push({ id: now + '-risk', runAt: now, triggeredBy: 'cron', kind: 'risk', total: (store.riskyUsers || []).length, errors: (errors || []).length });
  const active = (store.riskyUsers || []).filter(u => !/remediated|dismissed/i.test(u.riskState));
  const high = active.filter(u => /high/i.test(u.riskLevel));
  if (high.length) await _sendEntityAlert(`${high.length} high-risk user(s) in Entra ID Protection`,
    'Users flagged high-risk by Entra ID Protection — review sign-in risk:',
    high.slice(0, 25).map(u => `${u.name || u.upn} — ${u.riskLevel}/${u.riskState}${u.riskDetail && u.riskDetail !== 'none' ? ' (' + u.riskDetail + ')' : ''}`),
    'identity/id-risk');
  if ((errors || []).length) await logSyncIncompleteServer(container, 'Identity', 'Identity risk (ID Protection)', errors);
  return { total: (store.riskyUsers || []).length, detections: (store.riskDetections || []).length, high: high.length, errors: (errors || []).length };
}

/* ============================================================
   IDENTITY SHARDED STORAGE — keep identity-data under the 2 MB item cap
   by storing the four largest/growing collections in their own blobs.
   loadIdentity() reassembles the full store; persistIdentity() writes the
   shards + a trimmed identity-data. Any reader needing the full store uses
   loadIdentity. Self-adopts: reads fall back to the monolith copy until a
   sync/save has written the shards.
   ============================================================ */
const IDENTITY_SHARDS = [
  { blob: 'identity-riskdetections', field: 'riskDetections' },
  { blob: 'identity-arm-roles', field: 'roles' },
  { blob: 'identity-member-accounts', field: 'memberAccounts' },
  { blob: 'identity-apps', field: 'apps' },
];

async function loadIdentity(container) {
  const base = (await loadStore(container, 'identity-data')) || { id: 'identity-data' };
  for (const s of IDENTITY_SHARDS) {
    const shard = await loadStore(container, s.blob);
    const shardArr = shard && Array.isArray(shard[s.field]) ? shard[s.field] : null;
    const monoArr = Array.isArray(base[s.field]) ? base[s.field] : null;
    // Prefer the shard, but NEVER let an empty shard shadow a populated monolith
    // (protects against a bad/partial write; self-adopts before migration).
    if (shardArr && (shardArr.length || !(monoArr && monoArr.length))) base[s.field] = shardArr;
  }
  return base;
}

async function persistIdentity(container, store) {
  for (const s of IDENTITY_SHARDS) {
    await container.items.upsert({ id: s.blob, [s.field]: store[s.field] || [] });
  }
  const trimmed = { ...store, id: 'identity-data' };
  for (const s of IDENTITY_SHARDS) delete trimmed[s.field];
  await container.items.upsert(trimmed);
}

// Non-destructive, idempotent split of the identity-data monolith into the
// shard blobs. Leaves identity-data intact (it trims on the next sync/save).
async function handleIdentityMigrate(context) {
  const { container, error } = getContainers();
  if (error) { context.res = { status: 500, body: JSON.stringify({ error }) }; return; }
  try {
    // Use loadIdentity (not raw loadStore) so we split from the FULL current
    // state — recovering from the monolith if a shard is empty, and never
    // overwriting a populated shard with empty.
    const base = await loadIdentity(container);
    const counts = {};
    for (const s of IDENTITY_SHARDS) {
      await container.items.upsert({ id: s.blob, [s.field]: base[s.field] || [] });
      counts[s.field] = (base[s.field] || []).length;
    }
    context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ migrated: counts, note: 'shards written from full current state (recovering + non-destructive)' }) };
  } catch (e) {
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

async function handleIdentityAutoSync(context, req) {
  const which = (req.query.which || '').toLowerCase();
  const { container, error } = getContainers();
  if (error) { context.res = { status: 500, body: JSON.stringify({ error }) }; return; }
  try {
    const store = await loadIdentity(container);
    store.id = 'identity-data';
    for (const k of ['groups', 'roles', 'directoryRoles', 'externalAccounts', 'apps', 'caPolicies', 'memberAccounts', 'riskyUsers', 'riskDetections', 'syncHistory', 'rolesyncHistory', 'reviews', 'roleReviews', 'findings']) store[k] = store[k] || [];
    const now = new Date().toISOString();
    let result;
    if (which === 'guests') result = await autoSyncGuests(store, now, container);
    else if (which === 'groups') result = await autoSyncGroups(store, now, container);
    else if (which === 'roles') result = await autoSyncArmRoles(store, now, container);
    else if (which === 'dirroles') result = await autoSyncDirRoles(store, now, container);
    else if (which === 'apps') result = await autoSyncApps(store, now, container);
    else if (which === 'authposture') result = await autoSyncAuthPosture(store, now);
    else if (which === 'risk') result = await autoSyncIdentityRisk(store, now, container);
    else { context.res = { status: 400, body: JSON.stringify({ error: 'unknown which (guests|groups|roles|dirroles|apps|authposture|risk)' }) }; return; }
    // Cap syncHistory so the doc stays small
    if (store.syncHistory.length > 500) store.syncHistory = store.syncHistory.slice(-500);
    if (store.rolesyncHistory.length > 500) store.rolesyncHistory = store.rolesyncHistory.slice(-500);
    await persistIdentity(container, store);
    context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ which, ...result }) };
  } catch (e) {
    context.log.error('identity-auto-sync (' + which + ') failed:', e.message);
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

async function handleLabelsAutoSync(context) {
  const { container, error } = getContainers();
  if (error) { context.res = { status: 500, body: JSON.stringify({ error }) }; return; }
  try {
    const { labels } = await fetchSensitivityLabels();
    const now = new Date().toISOString();
    const store = (await loadStore(container, 'purview-labels')) || { id: 'purview-labels', labels: [], imported: null, syncHistory: [] };
    store.id = 'purview-labels';
    store.labels = labels;
    store.syncHistory = store.syncHistory || [];
    store.syncHistory.push({ id: now, runAt: now, triggeredBy: 'cron', total: labels.length });
    await container.items.upsert(store);
    context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ total: labels.length }) };
  } catch (e) {
    context.log.error('labels-auto-sync failed:', e.message);
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

async function handleAutoSync(context, req) {
  const sourceParam = (req.query.source || 'all').toLowerCase();
  const triggeredBy = req.headers['x-ms-client-principal']
    ? 'sso-user'
    : 'scheduled-sync';

  // Determine which sources to run
  let sourcesToRun;
  if (sourceParam === 'all') {
    sourcesToRun = Object.keys(SYNC_SOURCES);
  } else if (SYNC_SOURCES[sourceParam]) {
    sourcesToRun = [sourceParam];
  } else {
    context.res = { status: 400, body: { error: 'Unknown source: ' + sourceParam + '. Valid: ' + Object.keys(SYNC_SOURCES).join(', ') + ', all' } };
    return;
  }

  // Cosmos handle
  const { container: target, error } = getContainers();
  if (error) { context.res = { status: 500, body: { error } }; return; }

  // Load current store
  const id = FW_BLOB.replace(/\.json$/, '');
  let store = await loadStore(target, id);
  if (!store) {
    // No store yet — initialize an empty one (the frontend will see this on next load)
    store = { id, rules: [], findings: [], changes: [], reviews: [], syncHistory: [], config: { nextCrNumber: 1 } };
  }
  store.rules = store.rules || [];
  store.syncHistory = store.syncHistory || [];

  const summary = { runAt: new Date().toISOString(), results: [] };

  for (const key of sourcesToRun) {
    const desc = SYNC_SOURCES[key];
    try {
      const { rules: fetchedRules, errors } = await desc.fetch();
      const counts = mergeRulesServer(store, desc.platform, fetchedRules, desc.source, triggeredBy);
      summary.results.push({
        source: key,
        platform: desc.platform,
        ok: true,
        fetched: fetchedRules.length,
        added: counts.added,
        updated: counts.updated,
        stale: counts.stale,
        upstreamErrors: errors
      });
    } catch (e) {
      summary.results.push({
        source: key,
        platform: desc.platform,
        ok: false,
        error: e.message
      });
      context.log.error('auto-sync ' + key + ' failed:', e.message);
    }
  }

  // Persist only if at least one source succeeded (avoid blanking history on total outage)
  const anySuccess = summary.results.some(r => r.ok);
  if (anySuccess) {
    store.id = id;
    try {
      await target.items.upsert(store);
      summary.persisted = true;
    } catch (e) {
      summary.persisted = false;
      summary.persistError = e.message;
      context.log.error('auto-sync persist failed:', e.message);
    }
  } else {
    summary.persisted = false;
    summary.persistError = 'No source succeeded; skipped write';
  }

  // Return 200 even on partial failures; caller inspects results[]
  context.res = {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
    body: summary
  };
}

/* ============================================================
   TOKEN STATUS — surfaces SentinelOne token expiration to the UI.
   Returns days remaining and an alert level. No secrets returned.
   ============================================================ */

// Read a Freshservice ticket's current status (for bi-directional status sync).
// Returns { id, status, statusLabel, closed } or { deleted:true } on 404.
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

  // Microsoft Graph uses the same Azure app registration credentials.
  out.graph = { configured: out.azure.configured };

  // Vanta — OAuth2 client credentials for evidence push.
  out.vanta = { configured: !!(process.env.VANTA_CLIENT_ID && process.env.VANTA_CLIENT_SECRET) };

  // Zscaler ZIA — OAuth2 client credentials. Secrets don't auto-expire short-term,
  // but ZIdentity admins can set expiration policies. Surface configuration only.
  out.zscaler = { configured: !!(process.env.ZSCALER_CLIENT_ID && process.env.ZSCALER_CLIENT_SECRET && process.env.ZSCALER_VANITY_DOMAIN && process.env.ZSCALER_CLOUD) };

  // FreshService — API key auth; the key inherits whatever permissions the
  // owning agent has. No auto-expiry tracking here.
  out.freshservice = { configured: !!(process.env.FRESHSERVICE_DOMAIN && process.env.FRESHSERVICE_API_KEY) };

  // Tanium Comply (vulnerabilities) — API-token auth against the Gateway.
  out.tanium = { configured: !!(process.env.TANIUM_BASE_URL && process.env.TANIUM_API_TOKEN) };
  // Alert channels.
  out.teams = { configured: !!process.env.TEAMS_WORKFLOW_URL };
  out.email = { configured: !!(process.env.REVIEW_DIGEST_FROM && process.env.REVIEW_DIGEST_TO) };
  // Mitigation-research helpers (optional; NVD/CISA work keyless).
  out.anthropic = { configured: !!process.env.ANTHROPIC_API_KEY };
  out.nvd = { configured: !!process.env.NVD_API_KEY };

  context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: out };
}

// Daily storage-headroom guard — sizes every Cosmos doc and alerts (Teams/email)
// when any crosses 1.5 MB (75% of the 2 MB limit). Cron-allowlisted.
async function handleStorageCheck(context) {
  const { container, error } = getContainers();
  if (error) { context.res = { status: 500, body: JSON.stringify({ error }) }; return; }
  const ids = ['firewall-data', 'identity-data', 'identity-roles-members', 'identity-riskdetections', 'identity-arm-roles', 'identity-member-accounts', 'identity-apps', 'dlp-data', 'vulnerability-data', 'vulnerability-meta', 'patch-data', 'purview-labels', 'genai-audit-queue', 'genai-manual-import', 'activity-log', 'posture-history'];
  const THRESHOLD_KB = 1536; // 1.5 MB
  const sizes = [];
  for (const id of ids) {
    try { const doc = await loadStore(container, id); if (doc) sizes.push({ id, kb: Math.round(JSON.stringify(doc).length / 1024) }); }
    catch (e) { /* skip unreadable */ }
  }
  const over = sizes.filter(s => s.kb >= THRESHOLD_KB).sort((a, b) => b.kb - a.kb);
  if (over.length) {
    await _sendEntityAlert(`${over.length} storage blob(s) near the 2 MB limit`,
      'Cosmos documents at/over 1.5 MB — shard or archive before they hit 2 MB (saves will start failing):',
      over.map(s => `${s.id} — ${s.kb} KB (${Math.round(s.kb / 2048 * 100)}% of limit)`),
      'health');
  }
  context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sizes, over: over.length, thresholdKb: THRESHOLD_KB }) };
}

/* ============================================================
   ZIA INCIDENTS PROBE — raw response inspector. Hits the DLP
   incidents endpoint with a short time window and returns the
   unmodified payload so we can see field names before building
   the real normalizer. SSO-only (not in cron allowlist).

   Optional query params:
     ?action=zia-incidents-probe&hours=24   (default 24h)
     &endpoint=dlpIncidents                 (default)
   ============================================================ */

async function handleZiaIncidentsProbe(context, req) {
  // Sweep public ZIA API (api.zsapi.net) for any AI/GenAI endpoints that accept
  // Bearer tokens. Admin portal (admin.<cloud>) is session-cookie-only (confirmed 403).
  try {
    const token = await getZiaToken();
    const base = 'https://api.zsapi.net/zia/api/v1';
    const endMs = Date.now();
    const startMs = endMs - 24 * 60 * 60 * 1000;
    const t = `startTime=${startMs}&endTime=${endMs}&pageSize=5`;

    // Every plausible path for AI/GenAI transaction or insight data on the public API
    const candidates = [
      // AI Insights family
      `${base}/aiInsights`,
      `${base}/aiInsights/transactions`,
      `${base}/aiInsights/transactions?${t}`,
      `${base}/aiInsights/summary`,
      `${base}/aiInsights/summary?${t}`,
      `${base}/aiInsights/events`,
      `${base}/aiInsights/events?${t}`,
      // GenAI / Shadow AI
      `${base}/genAI`,
      `${base}/genAI/transactions`,
      `${base}/genAI/transactions?${t}`,
      `${base}/genAI/policies`,
      `${base}/genAIPolicies`,
      `${base}/genAIApplicationPolicies`,
      `${base}/shadowAI`,
      `${base}/shadowAI/transactions`,
      `${base}/shadowAI/transactions?${t}`,
      // Web / transaction logs (public API equivalents)
      `${base}/webInsights`,
      `${base}/webInsights?${t}`,
      `${base}/webLogs`,
      `${base}/webLogs/transactions`,
      `${base}/webLogs/transactions?${t}`,
      `${base}/transactionData`,
      `${base}/transactionData/webRequest`,
      // DLP-adjacent (already works for rules; check for incidents/events)
      `${base}/dlpIncidents`,
      `${base}/dlpIncidents?${t}`,
      `${base}/dlpExactDataMatch`,
      // Audit / activity logs
      `${base}/auditlogEntryReport`,
      `${base}/adminAuditLogs`,
      `${base}/adminAuditLogs?${t}`,
    ];

    const results = [];
    const seenBase = new Set();
    for (const url of candidates) {
      const urlBase = url.split('?')[0];
      if (seenBase.has(urlBase)) {
        // Only skip if a previous call to this base path already got 200
        const prev = results.find(r => r.url.split('?')[0] === urlBase);
        if (prev && prev.status === 200) continue;
      }
      const res = await curlGet(url, { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' }, 10);
      let parsed = null;
      try { parsed = JSON.parse(res.body); } catch (e) { /* raw */ }
      results.push({
        url,
        status: res.status,
        // Only include body for non-404s to keep response readable
        body: res.status !== 404 ? (parsed || res.body.slice(0, 800)) : undefined,
      });
      if (res.status === 200) seenBase.add(urlBase);
    }

    const hits = results.filter(r => r.status === 200);
    const nonFourOhFours = results.filter(r => r.status !== 404);

    context.res = {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        verdict: hits.length > 0 ? 'found_public_endpoints' : 'all_404_no_public_api',
        hits: hits.map(r => ({ url: r.url, body: r.body })),
        nonFourOhFours,
        totalProbed: results.length,
        probedAt: new Date().toISOString(),
      }),
    };
  } catch (e) {
    context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
  }
}

/* ============================================================
   VANTA INTEGRATION
   Pushes review evidence from FeatherEdge into existing Vanta
   documents so audit evidence collection is automated after
   each Firewall or Azure role review cycle.

   Auth: OAuth2 client credentials (VANTA_CLIENT_ID / VANTA_CLIENT_SECRET).
   Token endpoint: POST https://api.vanta.com/oauth/token (JSON body).
   IMPORTANT: Vanta allows only ONE active token per application.
   Requesting a new token revokes the previous one. The module-level
   cache prevents redundant requests on warm function invocations.

   Env vars required:
     VANTA_CLIENT_ID      OAuth2 client ID from Vanta Developer Console
     VANTA_CLIENT_SECRET  OAuth2 client secret from Vanta Developer Console
   ============================================================ */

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
function csvEsc(val) {
  if (val == null) return '';
  const s = String(val);
  return (s.includes(',') || s.includes('"') || s.includes('\n'))
    ? '"' + s.replace(/"/g, '""') + '"'
    : s;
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

function generateAzureRolesCsv(data) {
  const date = new Date().toISOString().slice(0, 10);
  const reviews = data.roleReviews || [];
  const header  = ['Review Date','Principal Name','Principal Email','Role Name','Action Taken','Reviewed By','Reviewed At'];
  // memberName/memberUpn are set for member-level reviews; role/ARM-level
  // approvals carry principalName instead — fall back so no row is nameless.
  const rows = reviews.map(r =>
    [date, r.memberName || r.principalName || '', r.memberUpn || '', r.roleName, r.action, r.createdBy, r.createdAt].map(csvEsc).join(',')
  );
  return [header.join(','), ...rows].join('\n');
}

function generateSecurityGroupsCsv(data) {
  const date = new Date().toISOString().slice(0, 10);
  // Group reviews only — the reviews[] array is shared with guest ('external')
  // and app reviews, which have their own evidence documents.
  const reviews = (data.reviews || []).filter(r => r.groupId && r.subjectType !== 'external' && r.subjectType !== 'app');
  const header  = ['Review Date','Group Name','Outcome','Conclusion','Reviewed By','Reviewed At','Notes'];
  const rows = reviews.map(r =>
    [date, r.groupName || r.groupId, r.outcome, r.conclusion, r.createdBy, r.createdAt, r.notes || ''].map(csvEsc).join(',')
  );
  return [header.join(','), ...rows].join('\n');
}

function generateExternalAccessCsv(data) {
  const date = new Date().toISOString().slice(0, 10);
  const reviews = (data.reviews || []).filter(r => r.subjectType === 'external');
  const header  = ['Review Date','Guest Account','Outcome','Conclusion','Reviewed By','Reviewed At','Notes'];
  const rows = reviews.map(r =>
    [date, r.groupName || r.accountId, r.outcome, r.conclusion, r.createdBy, r.createdAt, r.notes || ''].map(csvEsc).join(',')
  );
  return [header.join(','), ...rows].join('\n');
}

function generateAppRegistrationsCsv(data) {
  const date = new Date().toISOString().slice(0, 10);
  const reviews = (data.reviews || []).filter(r => r.subjectType === 'app');
  const header  = ['Review Date','Application','Outcome','Conclusion','Reviewed By','Reviewed At','Notes'];
  const rows = reviews.map(r =>
    [date, r.groupName || r.appId, r.outcome, r.conclusion, r.createdBy, r.createdAt, r.notes || ''].map(csvEsc).join(',')
  );
  return [header.join(','), ...rows].join('\n');
}

function generateDlpPoliciesCsv(data) {
  const date = new Date().toISOString().slice(0, 10);
  const policies = data.policies || [];
  const reviews  = data.reviews  || [];
  // Latest review per policy, so the evidence shows the current sign-off state.
  const latestByPolicy = {};
  reviews.forEach(r => {
    const prev = latestByPolicy[r.policyId];
    if (!prev || new Date(r.createdAt || 0) > new Date(prev.createdAt || 0)) latestByPolicy[r.policyId] = r;
  });
  const header = ['Review Date','Policy Name','Severity','Action','Compliance','Last Reviewed By','Last Reviewed At','Latest Outcome','Justification'];
  const rows = policies.map(p => {
    const rev = latestByPolicy[p.id] || {};
    return [date, p.name, p.severity, p.action, p.compliance,
            p.lastReviewedBy || rev.createdBy || '', p.lastReviewedAt || rev.createdAt || '',
            rev.outcome || '', p.justification || ''].map(csvEsc).join(',');
  });
  return [header.join(','), ...rows].join('\n');
}

function generateVulnerabilitiesCsv(data) {
  const date = new Date().toISOString().slice(0, 10);
  const vulns = data.vulns || [];
  const header = ['Review Date','CVE','Title','Severity','CVSS','Affected Hosts','Status','Assigned To','Reviewed By','Reviewed At','Remediated At'];
  const rows = vulns.map(v =>
    [date, v.cveId, v.title || '', v.severity, (v.cvssScore == null ? '' : v.cvssScore), (v.affectedHostCount == null ? '' : v.affectedHostCount),
     v.status, v.assignedName || v.assigned || '', v.reviewedBy || '', v.reviewedAt || '', v.remediatedAt || ''].map(csvEsc).join(',')
  );
  return [header.join(','), ...rows].join('\n');
}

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
    const cronAllowedActions = new Set(['auto-sync', 'azure-nsg', 'sentinelone-firewall', 'zscaler-zia', 'zscaler-dlp', 'dlp-auto-sync', 'token-status', 'genai-ingest', 'nss-ingest', 'review-digest', 'identity-auto-sync', 'labels-auto-sync', 'tanium-sync', 'tanium-patch-sync', 'storage-check', 'graph-manager-sync', 'zcc-device-sync']);
    if (!action || !cronAllowedActions.has(action)) {
      context.res = { status: 403, body: { error: 'Cron auth permitted only for: ' + Array.from(cronAllowedActions).join(', ') } };
      return;
    }
  }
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
      if (action === 'zscaler-zia') {
        await handleZscalerZiaSync(context);
        return;
      }
      if (action === 'zscaler-dlp') {
        await handleZscalerDlpSync(context);
        return;
      }
      if (action === 'dlp-auto-sync') {
        await handleDlpAutoSync(context, req);
        return;
      }
      if (action === 'zcc-devices-probe') {
        await handleZccDevicesProbe(context, req);
        return;
      }
      if (action === 'zcc-device-sync') {
        await handleZccDeviceSync(context, req);
        return;
      }
      if (action === 'zia-incidents-probe') {
        await handleZiaIncidentsProbe(context, req);
        return;
      }
      if (action === 'genai-ingest') {
        await handleGenAiIngest(context, req);
        return;
      }
      if (action === 'nss-ingest') {
        await handleNssIngest(context, req);
        return;
      }
      if (action === 'zinsights-probe') {
        await handleZinsightsProbe(context, req);
        return;
      }
      if (action === 'zinsights-graphql-probe') {
        await handleZinsightsGraphqlProbe(context, req);
        return;
      }
      if (action === 'vanta-probe') {
        await handleVantaProbe(context, req);
        return;
      }
      if (action === 'vanta-push') {
        await handleVantaPush(context, req);
        return;
      }
      if (action === 'auto-sync') {
        await handleAutoSync(context, req);
        return;
      }
      if (action === 'azure-roles') {
        await handleAzureRolesSync(context);
        return;
      }
      if (action === 'azure-directory-roles') {
        await handleDirectoryRolesSync(context);
        return;
      }
      if (action === 'pim-device-assignments') {
        if ((req.method || 'GET').toUpperCase() !== 'POST') {
          context.res = { status: 405, body: { error: 'pim-device-assignments action requires POST' } };
          return;
        }
        await handlePimDeviceAssignments(context, req);
        return;
      }
      if (action === 'pim-companion-candidates' || action === 'entra-users') {
        // Enabled directory users (id, displayName, upn, mail) — used by the PIM
        // companion picker and the Vulnerabilities assignee picker.
        await handleCompanionCandidates(context);
        return;
      }
      if (action === 'tanium-sync') {
        await handleTaniumSync(context, req);
        return;
      }
      if (action === 'vuln-migrate') {
        await handleVulnMigrate(context);
        return;
      }
      if (action === 'techdebt-migrate') {
        await handleTechDebtMigrate(context);
        return;
      }
      if (action === 'tanium-test') {
        await handleTaniumTest(context);
        return;
      }
      if (action === 'vuln-mitigation') {
        await handleVulnMitigation(context, req);
        return;
      }
      if (action === 'cisa-kev') {
        await handleCisaKev(context);
        return;
      }
      if (action === 'azure-removal-review') {
        if ((req.method || 'GET').toUpperCase() !== 'POST') { context.res = { status: 405, body: JSON.stringify({ error: 'azure-removal-review requires POST' }) }; return; }
        await handleAzureRemovalReview(context, req);
        return;
      }
      if (action === 'vuln-exclusion') {
        if ((req.method || 'GET').toUpperCase() !== 'POST') { context.res = { status: 405, body: JSON.stringify({ error: 'vuln-exclusion requires POST' }) }; return; }
        await handleVulnExclusion(context, req);
        return;
      }
      if (action === 'vuln-remediation-script') {
        await handleVulnRemediationScript(context, req);
        return;
      }
      if (action === 'vuln-script-review') {
        if ((req.method || 'GET').toUpperCase() !== 'POST') { context.res = { status: 405, body: JSON.stringify({ error: 'vuln-script-review requires POST' }) }; return; }
        await handleVulnScriptReview(context, req);
        return;
      }
      if (action === 'test-alert') {
        await handleTestAlert(context);
        return;
      }
      if (action === 'storage-check') {
        await handleStorageCheck(context);
        return;
      }
      if (action === 'ai-assist') {
        if ((req.method || 'GET').toUpperCase() !== 'POST') { context.res = { status: 405, body: { error: 'ai-assist requires POST' } }; return; }
        await handleAiAssist(context, req);
        return;
      }
      if (action === 'ai-chat') {
        if ((req.method || 'GET').toUpperCase() !== 'POST') { context.res = { status: 405, body: { error: 'ai-chat requires POST' } }; return; }
        await handleAiChat(context, req);
        return;
      }
      if (action === 'graph-manager-sync') {
        await handleManagerSync(context);
        return;
      }
      if (action === 'org-people') {
        await handleOrgPeople(context);
        return;
      }
      if (action === 'techdebt-notify') {
        if ((req.method || 'GET').toUpperCase() !== 'POST') { context.res = { status: 405, body: { error: 'techdebt-notify requires POST' } }; return; }
        await handleTechDebtNotify(context, req);
        return;
      }
      if (action === 'mention-notify') {
        if ((req.method || 'GET').toUpperCase() !== 'POST') { context.res = { status: 405, body: { error: 'mention-notify requires POST' } }; return; }
        await handleMentionNotify(context, req);
        return;
      }
      if (action === 'techdebt-completed') {
        if ((req.method || 'GET').toUpperCase() !== 'POST') { context.res = { status: 405, body: { error: 'techdebt-completed requires POST' } }; return; }
        await handleTechDebtCompleted(context, req);
        return;
      }
      if (action === 'brag-get') {
        await handleBragGet(context, req);
        return;
      }
      if (action === 'brag-save') {
        if ((req.method || 'GET').toUpperCase() !== 'POST') { context.res = { status: 405, body: { error: 'brag-save requires POST' } }; return; }
        await handleBragSave(context, req);
        return;
      }
      if (action === 'brag-add-acc') {
        if ((req.method || 'GET').toUpperCase() !== 'POST') { context.res = { status: 405, body: { error: 'brag-add-acc requires POST' } }; return; }
        await handleBragAddAcc(context, req);
        return;
      }
      if (action === 'brag-remove-acc') {
        if ((req.method || 'GET').toUpperCase() !== 'POST') { context.res = { status: 405, body: { error: 'brag-remove-acc requires POST' } }; return; }
        await handleBragRemoveAcc(context, req);
        return;
      }
      if (action === 'brag-list-visible') {
        await handleBragListVisible(context, req);
        return;
      }
      if (action === 'fs-ticket-status') {
        await handleFsTicketStatus(context, req);
        return;
      }
      if (action === 'tanium-patch-sync') {
        await handleTaniumPatchSync(context, req);
        return;
      }
      if (action === 'tanium-patch-test') {
        await handleTaniumPatchTest(context);
        return;
      }
      if (action === 'graph-apps') {
        await handleAppRegistrationsSync(context);
        return;
      }
      if (action === 'graph-ca-policies') {
        await handleConditionalAccessSync(context);
        return;
      }
      if (action === 'graph-mfa') {
        await handleMfaRegistrationSync(context);
        return;
      }
      if (action === 'graph-members') {
        await handleMemberAccountsSync(context);
        return;
      }
      if (action === 'graph-labels') {
        await handleSensitivityLabelsSync(context);
        return;
      }
      if (action === 'review-digest') {
        await handleReviewDigest(context, req);
        return;
      }
      if (action === 'priv-role-alert') {
        await handlePrivRoleAlert(context, req);
        return;
      }
      if (action === 'entity-alert') {
        await handleEntityAlert(context, req);
        return;
      }
      if (action === 'identity-migrate') {
        await handleIdentityMigrate(context);
        return;
      }
      if (action === 'identity-auto-sync') {
        await handleIdentityAutoSync(context, req);
        return;
      }
      if (action === 'labels-auto-sync') {
        await handleLabelsAutoSync(context);
        return;
      }
      if (action === 'graph-groups') {
        await handleGraphGroupsSync(context);
        return;
      }
      if (action === 'graph-guests') {
        await handleGraphGuestsSync(context);
        return;
      }
      if (action === 'graph-group-members') {
        const groupId = req.query.groupId;
        if (!groupId) {
          context.res = { status: 400, body: JSON.stringify({ error: 'groupId required' }) };
          return;
        }
        try {
          const result = await fetchGroupMembers(groupId);
          context.res = { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(result) };
        } catch (e) {
          context.log.error('graph-group-members failed:', e.message);
          context.res = { status: 500, body: JSON.stringify({ error: e.message }) };
        }
        return;
      }
      if (action === 'freshservice') {
        if ((req.method || 'GET').toUpperCase() !== 'POST') {
          context.res = { status: 405, body: { error: 'freshservice action requires POST' } };
          return;
        }
        await handleFreshServiceSubmit(context, req);
        return;
      }
      if (action === 'freshservice-ticket') {
        if ((req.method || 'GET').toUpperCase() !== 'POST') {
          context.res = { status: 405, body: { error: 'freshservice-ticket action requires POST' } };
          return;
        }
        await handleFreshServiceTicket(context, req);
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
