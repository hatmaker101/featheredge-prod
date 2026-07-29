const path = require('path');
const { getContainers, curlGet, curlPostForm, curlPostJson, genId, loadStore, csvEsc } = require('./shared');
const { fetchCompanionCandidates } = require('./identity');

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


module.exports = { getZiaToken, ziaFlatten, ziaNormalizeRule, fetchZiaRules, handleZscalerZiaSync, dlpNormalizeRule, fetchZiaDlpRules, handleZscalerDlpSync, handleZccDevicesProbe, ZCC_BLOB, parseCsvLine, parseCsv, findCol, fetchZccPage, fetchAllZccDevices, fetchZccServiceStatusCsv, zccNormalizeDevice, zccMergeCsvStatus, handleZccDeviceSync, DLP_BLOB, handleNssIngest, GENAI_QUEUE_BLOB, ZINSIGHTS_ENDPOINT, gqComputePriority, handleGenAiIngest, handleZinsightsProbe, handleZinsightsGraphqlProbe, mergeDlpPoliciesServer, handleDlpAutoSync, handleZiaIncidentsProbe, generateDlpPoliciesCsv,
  actions: {
    'zscaler-zia': { fn: handleZscalerZiaSync },
    'zscaler-dlp': { fn: handleZscalerDlpSync },
    'dlp-auto-sync': { fn: handleDlpAutoSync },
    'zcc-devices-probe': { fn: handleZccDevicesProbe },
    'zcc-device-sync': { fn: handleZccDeviceSync },
    'zia-incidents-probe': { fn: handleZiaIncidentsProbe },
    'genai-ingest': { fn: handleGenAiIngest },
    'nss-ingest': { fn: handleNssIngest },
    'zinsights-probe': { fn: handleZinsightsProbe },
    'zinsights-graphql-probe': { fn: handleZinsightsGraphqlProbe }
  } };
