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
| `zia-incidents-probe` | Legacy GenAI endpoint probe (superseded by `zinsights-probe`) |
| `genai-ingest` | Trigger GenAI queue ingest — POST/poll to ZINSIGHTS endpoint (cron-allowed) |
| `zinsights-probe` | Test Bearer auth on `api.zsapi.net/private/` endpoint; returns field names from sample row |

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
| **GenAI Prompt Audit Queue** | **Blocked on auth — one step from live** | UI built, ingest skeleton wired. One blocker: ZINSIGHTS Reader role needed on OAuth2 client. See §GenAI below. |
| **Claude sanctioned in ZIA** | Pending | User is adding Sanctioned status to Claude in ZIA Cloud App Control. Will lower priority score on future records. |

---

## GenAI Prompt Audit Queue

Full implementation plan: `zscaler-genai-audit-plan.md` (in repo root).

### UI — built and deployed

Two sidebar pages under **DLP Audit → GenAI Audit**:

| Page | Sidebar label | Cosmos doc | Status |
|---|---|---|---|
| 🤖 GenAI Queue | `dlp-genai-queue` | `genai-audit-queue.json` | Built — shows empty state + Sync Now button. Will populate once auth is resolved. |
| 📂 Manual Import | `dlp-manual-import` | `genai-manual-import.json` | **Live and working** — XLSX upload from Zscaler console, prompt stripped client-side via SheetJS. |

Both pages share `renderGenAiQueueTable()` which normalises both OneAPI camelCase and XLSX snake_case field names.

---

### Confirmed endpoint (2026-06-02)

- **Submit:** `POST https://api.zsapi.net/private/zia/zsapi/v1/transactionData/webRequest`
- **Body:** `{ startTime: <ms>, endTime: <ms>, pageSize: "1000", prompt: { matchType: "NOT_NULL", value: "yes" } }`
- **Auth in browser:** `Authorization: Bearer` — OAuth2 Bearer, not session cookies
- **Response:** `{ statusId: "...", status: "EXECUTING" }` — async job
- **Poll:** `GET https://api.zsapi.net/private/zia/zsapi/v1/transactionData/webRequest?statusId=<id>`
- **Completed poll:** `{ transactionData: { transactions: [...] }, taskInfo: { status: "COMPLETE" } }`
- **Note:** `/private/` path — not a documented public endpoint; may change without notice

---

### Data model — `genai-audit-queue.json` (OneAPI camelCase)

```json
{
  "statusId": "string — unique key + deep-link anchor",
  "logTimestamp": 0,
  "userName": "string",
  "departmentName": "string",
  "locationName": "string",
  "urlDomain": "string",
  "urlCategory": "string",
  "appClass": "string",
  "application": "string",
  "applicationStatus": "APPSTATUS_SANCTIONED|APPSTATUS_UNSANCTIONED",
  "promptClassification": "string",
  "riskIndex": 0,
  "dlpEngine": [],
  "dlpDictionaries": [],
  "isSslDecrypted": true,
  "prompt_present": true,
  "priority_score": 0,
  "disposition": { "status": "new|reviewed|flagged|escalated", "by": "", "at": "", "note": "" }
}
```

`urlPath` excluded per guardrail (contains conversation IDs). `prompt` stripped as first transform.

---

### Current blocker — ZINSIGHTS Reader role

Probe result 2026-06-02: `401 unauthorized` when using OAuth2 client credentials on the `/private/` endpoint. The browser sends a user-level Bearer token; our machine-to-machine client credentials token is rejected.

**Fix:** Assign **ZINSIGHTS Reader** role to the `Featheredge-Firewall-Reader` OAuth2 client in ZIdentity (ZIA admin task, ~2 min). Then re-run the probe:
```javascript
fetch('/api/db?action=zinsights-probe').then(r => r.json()).then(console.log)
```
`verdict: "bearer_accepted"` → hit Sync Now on the GenAI Queue page.

If the role assignment doesn't fix the 401 (meaning `/private/` is session-only regardless of role), fall back to the Manual Import path which is already live.

---

### PHI acceptance gate

After first real sync: inspect `genai-audit-queue.json` in Cosmos **and** the rendered DOM — zero prompt content, zero `urlPath`. Feature is not done until this passes.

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

*Last updated 2026-06-02 — GenAI queue UI live (two DLP sidebar pages). Ingest skeleton wired to confirmed endpoint. One remaining blocker: ZINSIGHTS Reader role on OAuth2 client. Manual Import path already working.*
