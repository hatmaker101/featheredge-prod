const { getContainers, loadStore, postTeams, graphSendMail, _sendEntityAlert, recordDriftServer, logSyncIncompleteServer, diffServer } = require('./shared');
const { fetchAzureNsgRules, fetchS1Rules, FW_BLOB, mergeRulesServer } = require('./firewall');
const { fetchGraphGroups, fetchGraphGuests, fetchAppRegistrations, fetchConditionalAccess, fetchMfaRegistration, fetchMemberAccounts, fetchSensitivityLabels, fetchAzureRoles, fetchDirectoryRoles, buildPrivAlertCard, buildPrivAlertHtml, fetchIdentityRisk, loadIdentity, persistIdentity, PRIV_DORMANT } = require('./identity');
const { fetchZiaRules } = require('./dlp');
const { upsertMany } = require('./vulnerabilities');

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


module.exports = { SYNC_SOURCES, handleTechDebtMigrate, autoSyncGuests, autoSyncGroups, autoSyncArmRoles, autoSyncDirRoles, autoSyncApps, autoSyncAuthPosture, autoSyncIdentityRisk, handleIdentityAutoSync, handleLabelsAutoSync, handleAutoSync, handleTokenStatus, handleStorageCheck,
  actions: {
    'auto-sync': { fn: handleAutoSync },
    'identity-auto-sync': { fn: handleIdentityAutoSync },
    'labels-auto-sync': { fn: handleLabelsAutoSync },
    'storage-check': { fn: handleStorageCheck },
    'token-status': { fn: handleTokenStatus },
    'techdebt-migrate': { fn: handleTechDebtMigrate }
  } };
