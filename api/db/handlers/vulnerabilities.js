const path = require('path');
const { getContainers, curlPostJsonHeaders, curlGetRetry, loadStore, callClaude, _sendEntityAlert, logSyncIncompleteServer, csvEsc } = require('./shared');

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
    // Per-(endpoint,CVE) row → one host's own first/last seen. Tanium's firstFound
    // is per-endpoint; keep it here so SLA can be measured per endpoint instead of
    // collapsing to the fleet-earliest date.
    hostDates: host
      ? [{ host: String(host), firstFound: g('firstFound', 'firstSeen', 'firstDetected', 'detectedAt', 'created') || null, lastFound: g('lastFound', 'lastSeen', 'lastDetected', 'updated') || null }]
      : [],
    link: g('nistLink', 'referenceUrl', 'link', 'url') || ''
  };
}

// Merge per-host detection dates: dedupe by host (firstFound = earliest ever,
// lastFound = latest), cap to VULN_MAX_HOSTS keeping the most-recently-seen.
function _mergeHostDates(list) {
  const byHost = new Map();
  for (const h of (list || [])) {
    if (!h || !h.host) continue;
    const ex = byHost.get(h.host);
    if (!ex) { byHost.set(h.host, { host: h.host, firstFound: h.firstFound || null, lastFound: h.lastFound || null }); continue; }
    if (h.firstFound && (!ex.firstFound || h.firstFound < ex.firstFound)) ex.firstFound = h.firstFound;
    if (h.lastFound && (!ex.lastFound || h.lastFound > ex.lastFound)) ex.lastFound = h.lastFound;
  }
  const arr = [...byHost.values()];
  // Keep the most-recently-seen hosts under the cap; fall back to firstFound so a
  // host with a real firstFound but no lastFound isn't evicted ahead of stale ones.
  arr.sort((a, b) => String(b.lastFound || b.firstFound || '').localeCompare(String(a.lastFound || a.firstFound || '')));
  return arr.slice(0, VULN_MAX_HOSTS);
}

// CVE-level first/last seen derived from its per-host dates (earliest / latest).
function _deriveDates(hostDates) {
  let first = null, last = null;
  for (const h of (hostDates || [])) {
    if (h.firstFound && (!first || h.firstFound < first)) first = h.firstFound;
    if (h.lastFound && (!last || h.lastFound > last)) last = h.lastFound;
  }
  return { first, last };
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
    ex.hostDates = _mergeHostDates([...(ex.hostDates || []), ...(v.hostDates || [])]);
    // sampleHosts follows the per-host list when we have one; else union of raw samples.
    ex.sampleHosts = ex.hostDates.length ? ex.hostDates.map(h => h.host) : [...new Set([...ex.sampleHosts, ...v.sampleHosts])].slice(0, VULN_MAX_HOSTS);
    ex.products = [...new Set([...(ex.products || []), ...(v.products || [])])].slice(0, 25);
    const d = _deriveDates(ex.hostDates);
    if (d.first) ex.firstDetected = d.first; else if (v.firstDetected && (!ex.firstDetected || v.firstDetected < ex.firstDetected)) ex.firstDetected = v.firstDetected;
    if (d.last) ex.lastSeen = d.last; else if (v.lastSeen && (!ex.lastSeen || v.lastSeen > ex.lastSeen)) ex.lastSeen = v.lastSeen;
    if (v.cvssScore != null && (ex.cvssScore == null || v.cvssScore > ex.cvssScore)) { ex.cvssScore = v.cvssScore; ex.severity = v.severity; }
    if (!ex.link && v.link) ex.link = v.link;
  } else {
    v.hostDates = _mergeHostDates(v.hostDates || []);
    if (v.hostDates.length) {
      v.sampleHosts = v.hostDates.map(h => h.host);
      const d = _deriveDates(v.hostDates);
      if (d.first) v.firstDetected = d.first;
      if (d.last) v.lastSeen = d.last;
    }
    byCve.set(v.cveId, v);
  }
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

// Effective SLA start. With per-host dates, SLA is measured per endpoint and the
// CVE surfaces its WORST (most-overdue) host; since due is monotonic in start,
// that's the earliest firstFound among currently-ACTIVE hosts (lastFound within
// staleCloseDays — tolerates Tanium's day-to-day under-reporting). Falls back to
// all hosts if none active, then to slaStart/firstDetected for legacy records.
function _activeHostStartMs(v, config, nowMs) {
  const hd = (Array.isArray(v.hostDates) ? v.hostDates : []).filter(h => h && h.firstFound);
  if (!hd.length) return null;
  const staleMs = ((config && config.staleCloseDays) || 3) * 86400000;
  const active = hd.filter(h => h.lastFound && (nowMs - (Date.parse(h.lastFound) || 0)) <= staleMs);
  const pool = active.length ? active : hd;
  let min = null;
  for (const h of pool) { const t = Date.parse(h.firstFound); if (!isNaN(t) && (min == null || t < min)) min = t; }
  return min;
}
function _vulnSlaStartMs(v, config, nowMs) {
  const h = _activeHostStartMs(v, config, nowMs);
  return h != null ? h : (Date.parse(v.slaStart || v.firstDetected || v.createdAt) || nowMs);
}

function vulnSlaDueMs(v, config) {
  const sla = TANIUM_SLA[v.severity] || TANIUM_SLA.Low;
  if (sla.days == null) return null;
  const start = _vulnSlaStartMs(v, config, Date.now());
  return sla.business ? vulnAddBusinessDays(start, sla.days, (config && config.holidays) || []) : start + sla.days * 86400000;
}

function vulnSlaState(v, config) {
  if (v.status === 'Remediated' || v.status === 'Risk Accepted' || v.status === 'False Positive' || v.status === 'Tanium Resolved' || v.status === 'Tanium Resolved - Pending') return { state: 'closed' };
  const due = vulnSlaDueMs(v, config);
  if (due == null) return { state: 'none' };
  const now = Date.now();
  if (now > due) return { state: 'breach', due };
  const start = _vulnSlaStartMs(v, config, now);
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
      // Union the per-host dates across syncs — never drop a host merely absent
      // from one run (Tanium under-reports subsets day-to-day; see :249). The
      // CVE's firstDetected/lastSeen are re-derived from the merged host set.
      ex.hostDates = _mergeHostDates([...(ex.hostDates || []), ...(inc.hostDates || [])]);
      if (ex.hostDates.length) {
        ex.sampleHosts = ex.hostDates.map(h => h.host);
        const d = _deriveDates(ex.hostDates);
        // First-detected is the earliest EVER seen — only ever move it earlier,
        // never forward (a legacy CVE's stored date may predate any tracked host).
        if (d.first && (!ex.firstDetected || d.first < ex.firstDetected)) ex.firstDetected = d.first;
        ex.lastSeen = d.last || inc.lastSeen || now;
      } else {
        ex.sampleHosts = inc.sampleHosts && inc.sampleHosts.length ? inc.sampleHosts : ex.sampleHosts;
        if (inc.firstDetected && !ex.firstDetected) ex.firstDetected = inc.firstDetected;
        ex.lastSeen = inc.lastSeen || now;
      }
      if (inc.products && inc.products.length) ex.products = inc.products;
      if (inc.link) ex.link = inc.link;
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
    if (Array.isArray(v.hostDates) && v.hostDates.length > VULN_MAX_HOSTS) v.hostDates = _mergeHostDates(v.hostDates);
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
    // Diagnostic for the "first seen" question: group this page's (endpoint,CVE)
    // rows by CVE and report the raw firstFound per endpoint for CVEs seen on 2+
    // endpoints. If firstFound VARIES per host, Tanium returns a per-endpoint
    // date and our per-CVE min-rollup (_aggregateTaniumRow) is what surfaces the
    // fleet-earliest; if it's IDENTICAL across every endpoint, the field itself
    // is environment/catalog-level and we need a different, endpoint-scoped field.
    const byCveHosts = new Map();
    for (const r of rows) {
      const c = normalizeTaniumVuln(r).cveId;
      if (!c) continue;
      if (!byCveHosts.has(c)) byCveHosts.set(c, []);
      byCveHosts.get(c).push({ host: r.host || '', firstFound: r.firstFound ?? null, lastFound: r.lastFound ?? null });
    }
    let identical = 0, varying = 0;
    const samples = [];
    for (const [cve, hosts] of byCveHosts) {
      if (hosts.length < 2) continue;
      const distinctFirstFound = new Set(hosts.map(h => String(h.firstFound))).size;
      if (distinctFirstFound > 1) varying++; else identical++;
      if (samples.length < 5) samples.push({ cve, endpointCount: hosts.length, distinctFirstFound, perEndpoint: hosts.slice(0, 8) });
    }
    const firstSeenDiagnostic = {
      note: 'For CVEs on 2+ endpoints in THIS sample page: distinctFirstFound>1 => Tanium firstFound is per-endpoint (our CVE-level min-rollup shows the fleet-earliest); distinctFirstFound==1 for all => firstFound is environment/catalog-level and a different field is needed.',
      multiEndpointCveCount: identical + varying,
      withVaryingFirstFound: varying,
      withIdenticalFirstFound: identical,
      samples
    };
    send({
      ok: res.status === 200 && graphqlErrors.length === 0 && rows.length > 0 && cves.size > 0,
      config, endpoint: url, httpStatus: res.status, parseError, graphqlErrors,
      rowCount: rows.length, distinctCves: cves.size,
      hasNextPage: pi ? !!pi.hasNextPage : undefined,
      sampleRaw: rows.slice(0, 2),
      normalizedSample: rows.slice(0, 2).map(normalizeTaniumVuln),
      firstSeenDiagnostic,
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


module.exports = { TANIUM_DEFAULT_VULN_QUERY, VULN_MAX_HOSTS, TANIUM_SLA, taniumNormalizeSeverity, taniumExtractRows, taniumFlattenComply, taniumFindPageInfo, normalizeTaniumVuln, taniumEndpoint, _aggregateTaniumRow, fetchTaniumVulnerabilities, _vulnIsWeekend, vulnAddBusinessDays, vulnSlaDueMs, vulnSlaState, mergeTaniumVulns, recordVulnSnapshot, computeVulnSlaAlerts, VULN_RECORD_TYPE, VULN_META_ID, vulnDocId, upsertMany, loadVulnStore, LEGACY_VULN_CAP, buildLegacyVulnBlob, persistVulnStore, handleVulnMigrate, handleTaniumSync, handleTaniumTest, getCisaKevMeta, _kevRansom, enrichVulnsWithKev, handleCisaKev, getCisaKev, fetchNvdCve, categorizeRefs, claudeRemediationSummary, handleVulnMitigation, handleVulnExclusion, taniumPsWrap, vulnScriptModel, _stripFences, _parseJsonLoose, claudeTaniumScriptBody, claudeTaniumScriptReview, handleVulnRemediationScript, handleVulnScriptReview, TANIUM_DEFAULT_PATCH_QUERY, _taniumPatchVars, normalizeTaniumPatch, taniumFlattenPatches, fetchTaniumPatches, mergeTaniumPatches, handleTaniumPatchSync, handleTaniumPatchTest, VULN_CELEBRATE_PCT, maybeCelebrateVulnDrop, _sendCelebrationAlert, generateVulnerabilitiesCsv,
  actions: {
    'tanium-sync': { fn: handleTaniumSync },
    'vuln-migrate': { fn: handleVulnMigrate },
    'tanium-test': { fn: handleTaniumTest },
    'vuln-mitigation': { fn: handleVulnMitigation },
    'cisa-kev': { fn: handleCisaKev },
    'vuln-exclusion': { fn: handleVulnExclusion, method: 'POST', methodStringify: true },
    'vuln-remediation-script': { fn: handleVulnRemediationScript },
    'vuln-script-review': { fn: handleVulnScriptReview, method: 'POST', methodStringify: true },
    'tanium-patch-sync': { fn: handleTaniumPatchSync },
    'tanium-patch-test': { fn: handleTaniumPatchTest }
  } };
