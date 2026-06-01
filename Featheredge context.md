# Featheredge — Claude Code Handoff

## What This Is
Featheredge is an internal security audit dashboard for **Hummingbird Healthcare**.
It is an **Azure Static Web App (SWA)** with a single HTML frontend and a single Azure Function backend.
All data is persisted in **Azure Cosmos DB** via blob-style JSON documents.
The app is deployed automatically from the `main` branch via GitHub Actions.

---

## Stack

| Layer | Detail |
|---|---|
| Frontend | Single file — `index.html` (vanilla JS, no framework, no build step) |
| Backend | Single Azure Function — `api/db/index.js` (Node.js) |
| Storage | Azure Cosmos DB — blob JSON documents via a REST proxy in the function |
| Auth | Azure Static Web Apps built-in AAD SSO — `x-ms-client-principal` header |
| Hosting | Azure Static Web Apps — auto-deploys from `main` on push |
| APIs | Microsoft Graph, Azure ARM, SentinelOne, Zscaler ZIA |

---

## Repository Structure

```
featheredge-prod/
├── index.html                  # Entire frontend — all JS, CSS, HTML in one file
├── staticwebapp.config.json    # SWA routing + auth rules
└── api/
    └── db/
        └── index.js            # Single Azure Function — all backend logic
```

---

## Environment Variables (set in Azure SWA App Settings)

| Variable | Purpose |
|---|---|
| `AZURE_TENANT_ID` | Entra ID tenant |
| `AZURE_CLIENT_ID` | App registration client ID |
| `AZURE_CLIENT_SECRET` | App registration secret |
| `AZURE_NSG_SUBSCRIPTIONS` | Comma-separated subscription GUIDs (reused for ARM role sync) |
| `COSMOS_ENDPOINT` | Cosmos DB endpoint URL |
| `COSMOS_KEY` | Cosmos DB primary key |
| `FEATHEREDGE_CRON_SECRET` | Secret header for automated sync (pinned, not yet active) |
| `S1_API_URL` | SentinelOne API base URL |
| `S1_API_TOKEN` | SentinelOne API token |
| `ZSCALER_CLIENT_ID` | ZIdentity OAuth2 client ID |
| `ZSCALER_CLIENT_SECRET` | ZIdentity OAuth2 client secret |
| `ZSCALER_VANITY_DOMAIN` | ZIdentity vanity domain (e.g. `hummingbird`) |
| `ZSCALER_CLOUD` | ZIA cloud hostname (e.g. `zscalertwo.net`) — confirmed `zscalertwo.net` for this tenant |

---

## App Structure — Products

The app has a top nav with two active product areas:

### 1. Firewall Audit (`currentProduct = 'firewall'`)
- **Data doc:** `firewall-data.json` in Cosmos
- **Sources:** Azure NSG rules, SentinelOne firewall rules, Zscaler ZIA rules (stub)
- **Sidebar pages:** Dashboard, Rules, Review History, Findings, Change Requests, Reports, Imports & Sync, Settings
- **Workflow:** Sync rules → Review each rule (Compliant / Non-Compliant / Needs Review) → Raise findings → Create change requests → Generate quarterly audit report
- **Key functions:** `showPage()`, `renderRulesPage()`, `mergeRules()`, `syncNsgRules()`, `syncS1Rules()`

### 2. Identity Audit (`currentProduct = 'identity'`)
- **Data docs:** `identity-data.json` + `identity-roles-members.json` in Cosmos
- **Sources:** Microsoft Graph (security groups, directory roles), Azure ARM (RBAC role assignments)
- **Sidebar pages:** Dashboard, Security Groups, Azure Roles, Review History, Findings, Imports & Sync, Settings
- **Workflow:** Sync groups/roles → Load members per group → Review membership → Approve / Flag / Investigate per member → Raise findings
- **Key functions:** `showIdPage()`, `renderIdGroupsPage()`, `renderIdRolesPage()`, `syncGraphGroupsInline()`, `syncAzureRoles()`

---

## Data Model — Identity

```js
idData = {
  groups: [],          // Entra ID security groups — members stripped before Cosmos save
  roles: [],           // Azure ARM role assignments (with resolved UPNs)
  directoryRoles: [],  // Entra ID directory roles — members stored in identity-roles-members.json
  roleReviews: [],     // Per-assignment/member review log
  reviews: [],         // Group review records
  findings: [],        // Audit findings (shared across groups + roles)
  syncHistory: [],     // Group sync log
  rolesyncHistory: [], // Role sync log
  config: { nextFindingNumber: 1 }
}
```

**Important:** `groups[].members`, `groups[].owners`, and `directoryRoles[].members` are stripped before saving to Cosmos to avoid the 2MB document limit. Group members are fetched live from Graph per group on demand. Directory role members are saved separately to `identity-roles-members.json` and merged back into memory on load.

---

## Backend — Key Patterns

### Auth
Every request is either:
- A logged-in user with `x-ms-client-principal` header (set by SWA AAD)
- A cron job with `x-featheredge-cron-secret` header

The function checks both and returns 401 if neither is valid.

### HTTP calls
All outbound HTTP is done via `curlGet()` — a wrapper around `child_process.execFile('curl', ...)` because the Azure Function environment doesn't have `fetch`. Always includes `--globoff` flag to handle encoded URLs.

### Token caching
`getArmToken()` and `getGraphToken()` both cache tokens in module-level variables with expiry checks to avoid re-fetching on every request.

### Pagination
`graphGetAllPages(token, url)` handles `@odata.nextLink` pagination for all Graph calls.

### Actions (GET `?action=xxx`)
| Action | What it does |
|---|---|
| `azure-nsg` | Fetch NSG rules across all subscriptions |
| `graph-groups` | Fetch Entra ID security groups (list only, no members) |
| `graph-group-members` | Fetch members + owners for a single group (`&groupId=xxx`) |
| `azure-roles` | Fetch ARM role assignments (with UPN resolution) + Entra directory roles |
| `auto-sync` | Server-side full sync (pinned — auth issue TBD) |
| `sentinelone-firewall` | SentinelOne firewall rules (stub) |
| `zscaler-zia` | Zscaler ZIA firewall rules sync |
| `zscaler-dlp` | Zscaler ZIA DLP rules sync |
| `zia-incidents-probe` | Diagnostic probe — currently sweeping for GenAI ingest path (see pinned work) |

### curl helpers
| Helper | Auth | Use |
|---|---|---|
| `curlGet(url, headers, maxTimeSec)` | Caller-supplied headers | All GET requests |
| `curlPostForm(url, formBody, maxTimeSec)` | None (form-encoded) | OAuth2 token requests |
| `curlPostJson(url, jsonBody, authHeader, maxTimeSec)` | Caller-supplied `Authorization` header | JSON POSTs with Bearer or Basic auth |
| `fsCurlPostJson(url, jsonBody, basicAuthHeader, maxTimeSec)` | Basic auth | FreshService only |

### Blob storage (GET/PUT `?blob=xxx.json`)
Documents are stored as JSON blobs in Cosmos. GET reads, PUT writes. The function handles both.

---

## Graph API — Known Quirks

- `$expand=members,owners` on `/groups` — Graph only allows one `$expand` at a time (returns 400 otherwise)
- `@odata.type` must NOT be in `$select` on member endpoints — Graph returns it automatically and including it causes a 400
- `/groups/{id}/members` with `$filter` silently drops expanded members — use typed sub-endpoints: `/members/microsoft.graph.user`, `/members/microsoft.graph.servicePrincipal`, `/members/microsoft.graph.device`
- `/directoryRoles` only returns activated roles — Global Admin is always there, others appear after first use
- UPNs are not reliably returned by ARM's `expandedProperties.principal.email` — resolve separately via Graph `/users/{id}`

---

## App Registration Permissions Required

### Microsoft Graph (Application)
- `Group.Read.All`
- `GroupMember.Read.All`
- `User.Read.All`
- `RoleManagement.Read.Directory` ← needed for directory roles (Global Admin etc.)
- `Device.Read.All` ← needed for device display names in groups

### Azure ARM
- `Reader` on each subscription in `AZURE_NSG_SUBSCRIPTIONS`

---

## UI Patterns

- **No framework** — all rendering is template literal strings injected via `innerHTML`
- **Modal system** — `openModal(id)` adds `.active` class, `closeModal(id)` removes it. Always use these — never set `style.display` directly on modals
- **Toast notifications** — `showToast(message)`
- **Page routing** — `showPage(page, params)` for firewall, `showIdPage(page, params)` for identity. Both save current page to `localStorage` for persistence across refreshes
- **Sort pattern** — each table has a `xxxFilter` object with `sortCol` and `sortDir` fields. Sort icons via `xxxSortIcon(col)` helper
- **Escape all user/API data** — always run through `escapeHtml()` before injecting into innerHTML

---

## What's Been Pinned / In Progress

| Item | Status | Notes |
|---|---|---|
| Automated cron sync | Pinned | Skeleton exists. Auth issue: SWA returns 302 before function runs. Clean solution is function key or Timer Trigger — not yet implemented |
| Zscaler ZIA DLP import | Next to build | Stub exists in backend. Need to build full DLP policy sync + audit workflow in frontend |
| Azure Roles refinement | Partially done | Per-member approve/remove/investigate done. May need further UX polish |
| `RoleManagement.Read.Directory` | Pending consent | Permission needs adding to app registration for directory roles to work |
| `Device.Read.All` | Pending consent | Needed for device display names in group membership |
| **GenAI Prompt Audit Queue** | **Pinned — blocked on ingest path** | See full plan in `zscaler-genai-audit-plan.md`. Blocked on data access — see investigation findings below |

---

## GenAI Prompt Audit Queue

**Objective:** Extend Featheredge to ingest Zscaler GenAI prompt **metadata** (never content) into a prioritized manual-review queue for the security team, with deep-links back to Zscaler for reading the actual prompt under existing controls.

Work is pinned pending resolution of the ingest auth blocker (see §Blocker below).

---

### Hard guardrails — non-negotiable

1. **Never persist or render prompt or response content.** The `prompt` field must be dropped at ingest **before** anything is written to Cosmos. No content in Cosmos, no content in the DOM, none in server logs, not even transiently.
2. Store **metadata only**. DLP dictionary names and counts are safe; matched values and prompt text are not.
3. Reviewers read the actual prompt **in Zscaler** via a deep-link from `record_id`. The app links out — it must not fetch, proxy, or display content.
4. All authenticated users are reviewers for now (security team only via existing SSO). Reviewer role gate is a planned future refinement.
5. Platform rules: all storage via `/api/db`, no `localStorage` for persistent data, no secrets in HTML.

---

### Data model — `genai-audit-queue.json`

```json
{
  "record_id": "string — correlation key + deep-link anchor",
  "datetime": "ISO8601",
  "user": "string",
  "department": "string",
  "location": "string",
  "app_name": "string",
  "app_class": "string",
  "url_category": "string",
  "action": "Allowed",
  "request_size": 0,
  "response_size": 0,
  "prompt_present": true,
  "dlp_engine_names": "string",
  "dlp_dict_names": "string",
  "dlp_dict_counts": "string",
  "severity": "string",
  "is_incident": "0|1",
  "policy": "string",
  "rule_label": "string",
  "page_risk": 0,
  "priority_score": 0,
  "disposition": { "status": "new|reviewed|flagged|escalated", "by": "", "at": "", "note": "" }
}
```

`priority_score` is computed at ingest: PHI/healthcare DLP engine hit (highest) → total `dlp_dict_counts` → `is_incident` → `severity` → `request_size`.

---

### Implementation phases (when ingest is unblocked)

| Phase | Work |
|---|---|
| 1 — Ingest | Filter `action=Allowed` + `prompt` present + GenAI app class. Strip prompt field first. Compute `priority_score`. Upsert to `genai-audit-queue.json` on `record_id`. |
| 2 — Queue UI | New tab: sortable/filterable table, default sort `priority_score` desc. "View in Zscaler" deep-link per row. |
| 3 — Disposition | Reviewer sets status (reviewed/flagged/escalated) + note, stamped with SSO identity + timestamp. CSV export. |
| 4 — Incremental refresh | Pull only records newer than last `record_id`/timestamp to stay under 45s function timeout. |

**Acceptance gate (PHI check):** after first real pull, inspect Cosmos doc and rendered DOM — zero prompt/response content anywhere. Feature is not done until this passes.

---

### Confirmed endpoint (from browser DevTools, 2026-06-01)

- **Method:** `POST https://admin.zscalertwo.net/zsapi/v1/transactionData/webRequest`
- **Request body:** `{ startTime: <ms>, endTime: <ms>, pageSize: "1000", prompt: { matchType: "NOT_NULL", value: "yes" } }`
- **Timestamps:** milliseconds (not seconds)
- **Response:** `{ statusId: "...", status: "EXECUTING" }` — async job, must poll
- **Poll:** `GET /zsapi/v1/transactionData/webRequest?timestamp=<ms>&statusId=<id>`
- **Completed poll:** `{ transactionData: { transactions: [...] }, taskInfo: { status: "COMPLETE" } }`

---

### Blocker — auth

The admin portal endpoint uses browser session cookies (`JSESSIONID`, `ZS_SESSION_CODE`, `SERVER_UID`, `TXN_CONTEXT`). OAuth2 Bearer token returns `403 — Unauthorized access to private resource`. Cannot be called from the Azure Function with existing credentials.

Public ZIA API sweep (`api.zsapi.net`) — 29 paths tried, all 404. No public Bearer-token equivalent exists. One non-404: `auditlogEntryReport` → `403 RBA_LIMITED` (needs Admin functional scope on the OAuth2 client; not the data we need anyway).

---

### Path forward — NSS → Azure Blob Storage

Configure ZIA **Nanolog Streaming Service (NSS)** to push web logs to an **Azure Blob Storage container**. The Azure Function reads new blobs, filters and strips, writes metadata to Cosmos. Everything downstream (data model, scoring, UI, disposition) is unchanged from the plan above.

**Prerequisites before building:**
1. Confirm NSS is licensed on the ZIA tenant (not all SKUs include it)
2. Identify the ZIA admin who can configure the NSS feed and confirm available log fields
3. Confirm the deep-link URL pattern for a single `record_id` in the Zscaler Web Insights console
4. Decide on Azure Storage container access pattern (SAS URL vs managed identity)

---

## Commit Convention
Always provide:
- Short imperative commit message (e.g. `Fix Graph sync timeout — use $expand instead of per-group calls`)
- Multi-line description explaining root cause, what changed, and which files

---

## How to Orient Quickly
1. Read `index.html` — the `showProduct()`, `showPage()`, and `showIdPage()` functions define all navigation
2. Read `api/db/index.js` — the bottom action router (`if (action === 'xxx')`) shows all backend entry points
3. The two data models (`data` for firewall, `idData` for identity) define what gets persisted

---

*Last updated 2026-06-01 — GenAI prompt audit queue pinned on NSS ingest blocker. Next active work: Zscaler DLP import and Azure Roles UX refinement.*
