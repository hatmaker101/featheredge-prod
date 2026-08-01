# Plan — Email Security (Check Point Harmony Email & Collaboration) ingestion

> **Status:** PLAN / prep only — not started. To be built tomorrow / next week.
> **Goal:** Ingest email-security event data from **Check Point Harmony Email &
> Collaboration (HEC, formerly Avanan)** and surface it in FeatherEdge — the last
> data source for the exec dashboard's cross-product posture.
> **Author:** Wesley Hatmaker (w/ Claude Code), 2026-07-31

## 1. Data source & API (confirmed)

Check Point's email security product is **Harmony Email & Collaboration**. Its
public API ("SmartAPI") is reached through the Infinity Portal.

- **Auth:** Client ID + Client Secret (Infinity Portal → API Keys, service =
  *Email & Collaboration*) exchanged for a **Bearer access token** at the
  Infinity Portal gateway. Default host `https://cloudinfra-gw.portal.checkpoint.com`
  (region-dependent — confirm the tenant's region host). Mirrors our other
  token-cached integrations (`getVantaToken`, `getZiaToken`).
- **Events:** `POST /v1.0/event/query` — query security events, filtered by time
  range, polled on an interval (initial backfill window + incremental interval).
  Per-event GET is `/event/{eventId}`. Requests carry `Authorization: Bearer …`
  and an `x-av-req-id` UUID header.
- **Event fields (for normalization):** `eventId`, `type` (phishing / spam /
  malicious_url / malware / shadow_it / dlp …), `severity` (Lowest / Low /
  Medium / High / Critical), `confidenceIndicator`, `state`, `saas`
  (google_mail / office365 …), `senderAddress`, recipient/subject entity info,
  `description`, `eventCreated` (timestamp), `entityId`.

Docs: [HEC API Reference](https://sc1.checkpoint.com/documents/Harmony_Email_and_Collaboration_API_Reference/CP_Harmony_Email_Collaboration_API_Reference_Guide.pdf) ·
[API Authentication](https://sc1.checkpoint.com/documents/Harmony_Email_and_Collaboration_API_Reference/Topics-Common-for-HEC/API-Authentication.htm) ·
[Managing Security Events](https://sc1.checkpoint.com/documents/Harmony_Email_and_Collaboration_API_Reference/Topics-HEC-Avanan-API-Reference-Guide/Managing-Security-Events/Event-API.htm) ·
[Elastic integration](https://www.elastic.co/docs/reference/integrations/checkpoint_email) ·
[Datadog integration](https://docs.datadoghq.com/integrations/checkpoint-harmony-email-and-collaboration/)

**Secrets to provision** (SWA app settings, matching the `VANTA_*`/`TANIUM_*`
pattern): `CHECKPOINT_HEC_CLIENT_ID`, `CHECKPOINT_HEC_CLIENT_SECRET`, and
`CHECKPOINT_HEC_REGION` (or a full `CHECKPOINT_HEC_BASE_URL`) if not the default.

## 2. The volume problem (design driver)

Email-security events are **high-volume** (every phish/spam/DLP hit), unlike the
finite firewall-rule / risk-scenario sets. So we do **NOT** store every event in
one blob (Cosmos 2 MB item cap — the same wall that forced the vuln per-CVE
sharding and the identity shards). Plan:

- Pull **incrementally** by time window (watermark = last `eventCreated` synced),
  **dedupe by `eventId`**.
- Store **aggregates + a bounded recent sample**, not the full stream:
  `email-security-data.json` = `{ summary, recent, syncHistory, watermark }` where
  `summary` = counts by type / severity / state / saas + a daily trend series,
  and `recent` = the last ~200 high-signal events (Critical/High, or unresolved)
  for the drill-in. If full-event history is needed later, use a per-record store
  (like vulnerabilities) with retention — decide in Phase 1 from real volume.

## 3. Where it fits in FeatherEdge

Mirror the existing product sections (DLP / Firewall / Vulnerabilities), which
the modularization made cheap to add:

**Backend** — `api/db/handlers/emailsecurity.js` (new handler module):
- `getHecToken()` (cached, like `getVantaToken`), `fetchHecEvents(sinceMs)`
  (paginated `POST /v1.0/event/query`), `normalizeHecEvent(e)`, and a
  `mergeEmailSecurity(store, incoming, …)` that updates aggregates + recent
  sample + watermark.
- Action `email-security-sync` (cron-allowed), registered in the handler's
  `actions` map; add to `cronAllowedActions` in `index.js` and a `call
  "email-security-sync"` line in `featheredge-daily-sync.yml`.
- **Apply the Vanta lessons up front:** use `curlGetRetry` (retry 429/5xx), keep
  the call count bounded, and a two-phase-safe write (persist what you have; a
  later page failing shouldn't discard earlier pages).

**Frontend** — `web/src/pages/emailsecurity/` via the module manifest:
- `module.tsx` (label "Email Security", icon ✉️/🛡️), `EmailSecurityRoutes.tsx`,
  a store (`emailSecurityStore` / `lib/emailsecurity.ts` with `useBlob`), and
  pages: **Dashboard** (KPIs + by-type / by-severity charts + trend), **Events**
  (recent high-signal events table, filterable), **Findings/Reviews** +
  **Imports & Sync** (with a Sync-now button + run/error log, reusing the
  `ComplianceSyncBar` pattern we just built). One line in `app/modules.ts`.

**Exec dashboard feed** — `web/src/lib/crossproduct.ts`:
- Add email-security to `useWorld()` (load `email-security-data.json`), give it a
  world slice (`pages/emailsecurity/emailSecurityWorld.ts`), and surface it as:
  a **domain** in the per-domain risk rail / posture, and **exposures** (open
  Critical/High email threats → `computeExecExposures`, new category **`email`**
  or fold into `data`). Optionally a KPI (e.g. "email threats blocked (7d)").

## 4. Phased build (each reviewed + preview → PR → prod, per the house workflow)

1. **Phase 0 — Probe (read-only).** `email-security-probe` action: auth, then a
   small `POST /v1.0/event/query` for a recent window; return counts by
   type/severity/state + field samples + volume/day. Deploy to preview, run it,
   size the volume → confirm storage model (aggregates+sample vs per-record) and
   which event types/severities matter. *(This is the "probe-first" pattern that
   saved us on Tanium and Vanta.)*
2. **Phase 1 — Backend sync + blob** (incremental, deduped, retry-resilient) +
   cron + daily-sync workflow entry.
3. **Phase 2 — Email Security section UI** (Dashboard + Events + Sync bar).
4. **Phase 3 — Exec dashboard feed** (posture domain + exposures + KPI).

## 5. Open questions (resolve before Phase 1)

1. **Which events matter for the dashboard?** All types, or focus on
   phishing/malware/malicious_url (exclude spam/shadow_it noise)? Which
   severities roll into exec exposures (Critical/High only)?
2. **Retention / volume:** how many events/day? Drives aggregates-only vs a
   per-record store with a retention window.
3. **Region / base URL** for the tenant (default `cloudinfra-gw.portal…` or a
   regional host?).
4. **Exec taxonomy:** new exposure category **`email`** (adds a chip + tile) vs
   fold email threats into the existing **`data`** category.
5. **Secrets:** provision `CHECKPOINT_HEC_CLIENT_ID/SECRET` (+ region) in the SWA
   env (both prod and the preview environment, since they share app settings).
6. **Section vs exec-only:** full "Email Security" product section (recommended,
   matches the others) vs just feeding the exec dashboard.

## 6. Effort estimate

Small–medium per phase. Phase 0 (probe) ~½ day; Phase 1 (sync) ~1 day; Phase 2
(UI) ~1–1.5 days; Phase 3 (exec feed) ~½ day. Nothing here is novel — it reuses
the handler/module/sync-bar/exec-feed patterns already in the codebase.
