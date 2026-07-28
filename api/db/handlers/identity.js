const { getContainers, curlGet, getArmToken, getGraphToken, graphGetAllPages, normalizePrincipal, escapeHtml, loadStore, feDeepLink, postTeams, graphSendMail, csvEsc } = require('./shared');
const { primeOrgMap } = require('./brag');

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
    primeOrgMap(result.map);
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

const PRIV_DORMANT = 90;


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


async function handleGraphGroupMembers(context, req) {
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
}


module.exports = { fetchGroupRoleAssignmentsByGroup, fetchGraphGroups, fetchGroupMembers, handleGraphGroupsSync, fetchGraphGuests, handleGraphGuestsSync, GRAPH_APP_ID, HIGH_RISK_APP_ROLES, appHighRiskPerms, normalizeApp, fetchAppRegistrations, handleAppRegistrationsSync, normalizeCaPolicy, fetchConditionalAccess, handleConditionalAccessSync, fetchMfaRegistration, handleMfaRegistrationSync, fetchMemberAccounts, handleMemberAccountsSync, fetchManagerHierarchy, handleManagerSync, handleOrgPeople, normalizeLabel, fetchSensitivityLabels, handleSensitivityLabelsSync, fetchRoleAssignmentsForSubscription, fetchRoleDefinitionsForSubscription, parseRoleScope, normalisePrincipalType, fetchAzureRoles, PRIVILEGED_ROLE_IDS, fetchDirectoryRoles, handleAzureRolesSync, handleDirectoryRolesSync, PIM_DEVICE_SELECT, getPrimaryDomain, deriveCompanionUpn, fetchUserDevices, handlePimDeviceAssignments, fetchCompanionCandidates, handleCompanionCandidates, computePrivRoleDue, buildPrivAlertCard, buildPrivAlertHtml, handlePrivRoleAlert, fetchIdentityRisk, IDENTITY_SHARDS, loadIdentity, persistIdentity, handleIdentityMigrate, generateAzureRolesCsv, generateSecurityGroupsCsv, generateExternalAccessCsv, generateAppRegistrationsCsv, PRIV_DORMANT, handleGraphGroupMembers,
  actions: {
    'azure-roles': { fn: handleAzureRolesSync },
    'azure-directory-roles': { fn: handleDirectoryRolesSync },
    'pim-device-assignments': { fn: handlePimDeviceAssignments, method: 'POST', methodMsg: 'pim-device-assignments action requires POST' },
    'pim-companion-candidates': { fn: handleCompanionCandidates },
    'entra-users': { fn: handleCompanionCandidates },
    'graph-manager-sync': { fn: handleManagerSync },
    'org-people': { fn: handleOrgPeople },
    'graph-apps': { fn: handleAppRegistrationsSync },
    'graph-ca-policies': { fn: handleConditionalAccessSync },
    'graph-mfa': { fn: handleMfaRegistrationSync },
    'graph-members': { fn: handleMemberAccountsSync },
    'graph-labels': { fn: handleSensitivityLabelsSync },
    'priv-role-alert': { fn: handlePrivRoleAlert },
    'identity-migrate': { fn: handleIdentityMigrate },
    'graph-groups': { fn: handleGraphGroupsSync },
    'graph-guests': { fn: handleGraphGuestsSync },
    'graph-group-members': { fn: handleGraphGroupMembers }
  } };
