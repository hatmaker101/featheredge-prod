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
| APIs | Microsoft Graph, Azure ARM, SentinelOne, Zscaler ZIA / ZCC |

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
| `zcc-devices-probe` | SSO-only — inspect real ZCC field/CSV names against the live tenant before trusting the sync's parsing |
| `zcc-device-sync` | Zscaler Client Connector enrolled devices + per-device ZIA enabled/disabled sync (cron-allowed) |
| `zia-incidents-probe` | Legacy GenAI endpoint probe (superseded by `zinsights-probe`) |
| `genai-ingest` | Trigger GenAI queue ingest — POST/poll to ZINSIGHTS endpoint (cron-allowed) |
| `zinsights-probe` | Test Bearer auth on `api.zsapi.net/private/` endpoint; returns field names from sample row |
| `zinsights-graphql-probe` | Tests GraphQL introspection across candidate ZINSIGHTS endpoints; also decodes JWT claims |
| `nss-ingest` | NSS HTTP feed receiver — accepts Zscaler batch POSTs, strips prompt, upserts to genai-audit-queue (cron-allowed) |
| `vanta-probe` | Lists all Vanta documents with IDs, titles, categories (uses `parsed.results.data`) |
| `vanta-push` | Generates review CSV and uploads to matching Vanta document (`&type=firewall\|azure-roles\|security-groups`) |

### curl helpers
| Helper | Auth | Use |
|---|---|---|
| `curlGet(url, headers, maxTimeSec)` | Caller-supplied headers | All GET requests |
| `curlPostForm(url, formBody, maxTimeSec)` | None (form-encoded) | OAuth2 token requests |
| `curlPostJson(url, jsonBody, authHeader, maxTimeSec)` | Caller-supplied `Authorization` header (skipped if empty) | JSON POSTs with Bearer or Basic auth |
| `curlUploadFile(url, filePath, mimeType, authHeader, maxTimeSec)` | Caller-supplied `Authorization` header | Multipart file upload (Vanta evidence) |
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
| Automated cron sync | Unblocked | SWA route now anonymous — cron secret auth handled by the function. Was previously blocked by 302 redirect. |
| Zscaler ZIA DLP import | Next to build | Stub exists in backend. Need to build full DLP policy sync + audit workflow in frontend |
| Azure Roles refinement | Partially done | Per-member approve/remove/investigate done. May need further UX polish |
| `RoleManagement.Read.Directory` | Pending consent | Permission needs adding to app registration for directory roles to work |
| `Device.Read.All` | Pending consent | Needed for device display names in group membership |
| **GenAI automated ingest** | **Paused — all paths blocked** | UI live. Three ingest paths exhausted. See §GenAI below. XLSX manual import is the active production path. |
| **Claude sanctioned in ZIA** | Pending | User adding Sanctioned status in ZIA Cloud App Control. Lowers priority score on future records. |
| **Vanta evidence push** | **Live ✓** | One-click evidence upload from Firewall and Identity review cycles into Vanta documents. See §Vanta below. |
| **ZCC device inventory + ZIA status** | **Live ✓** | DLP Audit → ZCC Devices. Confirmed via `zcc-devices-probe` against the real tenant (2026-07-22): ZCC reuses the existing ZIA OneAPI token (no new creds); `getDevices` is JSON offset-paginated; `downloadServiceStatus` is CSV and needs no `Accept` override (`text/csv` gets a 406). Synced daily via `zcc-device-sync`; own top-level Cosmos blob (`zcc-devices-data`). |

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

### Ingest paths investigated (2026-06-02 / 2026-06-04) — all blocked

**Path 1 — OneAPI Bearer token pull (`genai-ingest` action)**
- Endpoint confirmed: `POST https://api.zsapi.net/private/zia/zsapi/v1/transactionData/webRequest`
- Auth in browser: Bearer token ✓ — our OAuth2 client credentials token: `401 unauthorized`
- ZINSIGHTS Reader role IS assigned in ZIdentity. All scope variants rejected 400.
- Conclusion: `/private/` path requires user-session Bearer token, not client credentials.

**Path 2 — NSS HTTP feed → Azure SWA (direct)**
- NSS Server required to create feed (field uneditable). Generates `.crt`/`.key` client cert.
- SWA cannot validate mTLS client certs. Result: 408 on both custom domain and default URL.

**Path 3 — NSS HTTP feed → Azure APIM → SWA**
- APIM Consumption tier created (`featheredge-apim`).
- Zscaler `.cer` cert uploaded. Named value `featheredge-cron-secret` configured.
- API `NSS Ingest` created with POST operation `/ingest`, suffix `nss`.
- Policy: validates client cert by thumbprint, injects cron secret header, rewrites URL to `/api/db?action=nss-ingest`.
- NSS feed updated to `https://featheredge-apim.azure-api.net/nss/ingest`.
- Result: still 408. `httpbin.org` also 408. **Zscaler NSS HTTP feed cannot make outbound connections to any external URL regardless of destination.** Not an Azure or cert issue — Zscaler-side network/config problem.
- **Action needed:** Zscaler support ticket. Tell them NSS HTTP feed Test Connectivity returns 408 against all external URLs including httpbin.org. Ask whether Cloud NSS outbound delivery requires a firewall rule, feature flag, or additional configuration on the account.

**Path 4 — XLSX manual import**
- **Live and working today.** DLP Audit → Manual Import.
- Export from Zscaler: Analytics → Web Insights → filter Prompt is not null → Export XLSX.
- Prompt column stripped client-side via SheetJS before any data reaches the server.

### Azure infrastructure built and ready

Everything is deployed — it just needs Zscaler's outbound connectivity fixed:

| Resource | Purpose | Status |
|---|---|---|
| `handleNssIngest` in SWA function | Receives, validates, strips, upserts NSS batches | Built and deployed |
| APIM `featheredge-apim` | Validates Zscaler client cert, injects cron secret, proxies to SWA | Configured |
| APIM API `NSS Ingest` | POST `https://featheredge-apim.azure-api.net/nss/ingest` | Configured |
| `genai-audit-queue.json` Cosmos doc | Stores GenAI metadata records | Ready |
| GenAI Queue UI (DLP sidebar) | Sortable review queue with disposition | Live |

Once Zscaler support resolves outbound connectivity, point the NSS feed at `https://featheredge-apim.azure-api.net/nss/ingest` and it flows through end-to-end.

### PHI acceptance gate

After first real automated sync: inspect `genai-audit-queue.json` in Cosmos **and** the rendered DOM — zero prompt content, zero `urlPath`. Feature is not done until this passes.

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

---

## Vanta Evidence Integration

Automated evidence upload from Featheredge review cycles into Vanta compliance documents. Removes the manual step of exporting and uploading evidence after each review.

### Auth
- OAuth2 client credentials: `VANTA_CLIENT_ID` / `VANTA_CLIENT_SECRET` (set in Azure SWA app settings)
- Token endpoint: `POST https://api.vanta.com/oauth/token` (JSON body, no Authorization header)
- **One active token per app** — requesting a new token revokes the previous. Module-level cache with 60s safety margin prevents redundant requests on warm invocations.
- Base API URL: `https://api.vanta.com/v1/`

### Document mappings (stable IDs)

| Review type | Vanta document ID | Vanta document title |
|---|---|---|
| `firewall` | `annual-firewall-review` | Firewall reviewed annually |
| `azure-roles` | `698b4d03761b619ef9429b85` | Privileged Access Review |
| `security-groups` | `access-reviews` | Proof of completed access review |

### How it works
1. User completes a review cycle in Featheredge
2. Clicks **Push to Vanta** on the Imports & Sync page (Firewall or Identity)
3. Backend generates a date-stamped CSV from the relevant Cosmos document
4. Uploads via `POST https://api.vanta.com/v1/documents/{id}/uploads` (multipart)
5. Vanta returns `201 Created` — evidence appears in the document immediately

### CSV content per type
- **firewall**: All rules with Rule ID, Platform, Name, Direction, Action, Compliance, Last Reviewed By/At, Justification
- **azure-roles**: All role review actions with Principal Name/Email, Role, Action Taken, Reviewed By/At
- **security-groups**: All group reviews with Group Name, Compliance Outcome, Reviewed By/At

### UI location
- **Firewall Audit → Imports & Sync** — Vanta Evidence card at bottom of page
- **Identity Audit → Imports & Sync** — Vanta Evidence card with two buttons (roles + groups)

### Response envelope quirk
Vanta's `GET /v1/documents` response shape: `{ results: { pageInfo: {...}, data: [{...}] } }` — the array is at `parsed.results.data`, not `parsed.data` or `parsed.results` directly.

---

*Last updated 2026-07-22 — Vanta evidence push live for all three review types. NSS/APIM Zscaler-side blocked (support ticket needed). XLSX manual import is GenAI production path. ZCC device inventory + per-device ZIA status live under DLP Audit → ZCC Devices, synced daily.*
