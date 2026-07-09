# FeatherEdge — Migration to a React app

**Status:** planned (not started) · Drafted 2026-07-08 · Ready to start

Moving off the single-file `index.html` (~11k lines) to a proper React + TypeScript app,
componentized with a real build step. The backend (`api/db`) is reused unchanged at first.

> **Port target:** the design rework is **complete** (all top-level views + all 6 products +
> the Board Update builder are on the unified Hummingbird board design, as of 2026-07-08). The
> React rebuild reproduces this **reworked** UI — the current `index.html` and the
> `design/*-preview.html` mockups are the visual source of truth, **not** the pre-rework pages.
> Design being finalized is the natural point to lock the old app for a **teammate feature freeze**.

## Locked decisions
| Decision | Choice |
|---|---|
| Front-end stack | **React + TypeScript + Vite** |
| Hosting | **Stay on Azure SWA** (Vite build + existing `/api` Functions + Azure AD auth) |
| Backend scope (now) | **Front-end rebuild only**; `api/db` untouched. Backend refactor is **Phase 5** (planned, not deferred-and-forgotten) |
| Migration style | **Big-bang to parity, then one cutover** (de-risked with a staging SWA + `/legacy` fallback) |
| Styling (default, revisitable) | **Plain CSS design tokens** — port the existing `hh-`/`fe-` system to match the brand exactly (no Tailwind/MUI dependency). Revisit if we want a component library. |

## Target repo layout (monorepo)
```
/web        React+TS+Vite app     → SWA app_location: web, output_location: dist
/api        Azure Functions       → unchanged now; refactored in Phase 5
/shared     shared TS types       → added in Phase 5 (used by web + api)
/legacy     archived index.html   → kept at /legacy as a fallback for a grace period
staticwebapp.config.json          → keep (auth + routes)
```
Current deploy (`.github/workflows/azure-deploy.yml`): `app_location:/`, `api_location:api`, `output_location:/`.
**Cutover = one workflow change:** `app_location: web`, `output_location: dist` (api_location stays `api`).

## Phases
### Phase 0 — Scaffold & parallel infra (zero prod impact)
- `npm create vite@latest web -- --template react-ts`; ESLint/Prettier, path aliases, env handling.
- Deploy the new app to a **SWA preview/staging environment** on a `rebuild` branch — testable URL, prod keeps serving `index.html`.
- Core deps: `react-router-dom`, `@tanstack/react-query`, `xlsx`, `pptxgenjs`, `@microsoft/applicationinsights-web`, a chart lib.

### Phase 1 — Shared foundation (built once; every page reuses)
1. **Design system** — port the `hh-`/`fe-` tokens (blue→green gradient, palette, dark mode) to CSS vars + a small kit: Button, Card, Table, Toolbar, Badge, Modal, Toast, SearchBox, ExportMenu, StatCard. Preserve `fe_dark` behavior.
2. **Typed API client + TanStack Query** — one client over `/api/db?blob=…` and `?action=…`. **Preserve the `safeLoad` 3-state contract** (data / absent-404 / transient-error) — map transient → query error, never "empty", so the refresh-wipes-data bug can't return.
3. **Auth** — `useCurrentUser()` over `/.auth/me`; `staticwebapp.config.json` unchanged.
4. **Shell + routing** — header + product tabs + sub-pages via React Router. **Preserve deep-link URLs** (`#product/subpage` from Teams/email alerts) and last-page restore (`fe_product`/`fe_page`/…): add redirects so existing links keep working.
5. **Vault intro** — port `FEVault` as a mount-time component (keep runtime ring/canvas split + once-per-session `fe_vault_seen`).

### Phase 2 — Port products to parity (bulk of the work)
Order (hardens the shared kit early → hardest last): **Firewall → Vulnerabilities + Patch → Identity → DLP → cross-product views (Exec, Work Queue, Activity, Sync Health, Reports, Board Update)**.
Reuse the shared table/toolbar with the `_xFiltered()` + `exportXCsv(view|all)` + submit-search patterns. See the parity inventory below.

### Phase 3 — Parity, QA, cutover
- Work the **parity inventory** (below) as the acceptance checklist.
- QA staging vs prod: deep links, dark mode, XLSX/PPTX exports, cron-written data renders.
- **Cutover:** flip the workflow to build `web`; keep `index.html` at `/legacy`; keep a one-commit revert ready.

### Phase 5 — Backend adjustments (LATER, but on the roadmap)
- Split `api/db/index.js` (~4,800 lines) into per-integration modules: graph / arm / sentinelone / zscaler / tanium / freshservice / vanta / storage / alerts + typed action routing.
- **TypeScript + `/shared` types** shared with `web`.
- Revisit the **`execFile('curl')` workaround** (a SWA managed-Functions runtime constraint) — test if the current runtime allows `fetch`, or if a standalone Functions/Container App removes the need.
- **Cosmos data model** — single-blob-per-product just hit the 2 MB item cap (vuln fix). Move large datasets (vuln/identity) to per-record documents/containers.
- **Tests** for merge/sync logic (ties into `docs`/consistency backlog).

## Big-bang risks & mitigations
- **Moving target (biggest):** a teammate also pushes to `index.html`; it keeps changing during the rebuild. → **Agree a feature freeze on the old app**, or log every old-app change to re-port. Decide before starting.
- **Long no-ship stretch:** demo the staging SWA per-product as pages land.
- **Cutover safety:** staging env + `/legacy` fallback + instant revert.

## Prep before starting
1. ✅ Stack/host/scope/style decided (above).
2. ✅ Design rework complete (2026-07-08) — the reworked UI is the frozen port target.
3. ☐ Teammate freeze/coordination agreed. ← **next action** (design is done, so lock the old app now).
4. ✅ Parity inventory generated (below).
5. ☐ Phase 0 scaffold on a `rebuild` branch.

---

# Parity feature inventory (acceptance checklist)
Generated from `index.html` on 2026-07-08. Every item must reach parity before cutover.

## Products (top tabs) → sub-pages (routes to preserve)
- **firewall** (`mainLayout`): dashboard, rules (+ rule-detail), findings, changes, reviews, imports, settings
- **identity** (`identityLayout`): id-dashboard, id-groups (+ id-group-detail), id-external, id-apps, id-roles, id-authposture, id-risk, id-pim-devices, id-findings, id-reviews, id-sync, id-settings
- **dlp** (`dlpLayout`): dlp-dashboard, dlp-policies, dlp-infoprotection, dlp-findings, dlp-reviews, dlp-genai-queue, dlp-manual-import, dlp-sync, dlp-settings
- **vulnerabilities** (`vulnerabilitiesLayout`): vuln-dashboard, vuln-list, vuln-sla, vuln-patches, vuln-settings
- **exec** (`execLayout`): Executive Dashboard ("operational cockpit" rework — risk rail + Critical Exposures + Posture table + stacked detail; the old Customize/reorder system was **dropped**, so `fe_exec_layout` is dead — do not port) + Board Update builder/PPTX (now includes the 2 Purview charts + Zscaler category chart, native PPTX bar charts)
- **reports** (`reportsLayout`): report generation (attestations, quarterly, etc.)
- **myqueue** (`myQueueLayout`): cross-product Work Queue
- **activity** (`activityLayout`): Activity Log
- **health** (`healthLayout`): Sync Health

## Backend API surface — REUSED AS-IS (`/api/db?...`)
Blob CRUD: `?blob=<name>` (GET/PUT). Actions (`?action=`):
`token-status`, `azure-nsg`, `sentinelone-firewall`, `zscaler-zia`, `zscaler-dlp`, `dlp-auto-sync`,
`graph-groups`, `graph-group-members`, `graph-guests`, `identity-auto-sync`, `entra-users`,
`pim-companion-candidates`, `pim-device-assignments`, `labels-auto-sync`,
`tanium-sync`, `tanium-test`, `tanium-patch-sync`, `tanium-patch-test`, `vuln-mitigation`,
`freshservice`, `freshservice-ticket`, `fs-ticket-status`, `vanta-push`, `genai-ingest`,
`ai-assist`, `review-digest`, `test-alert`.
The new front-end just needs a typed client over these — **no backend change required for Phase 1–3.**

## Storage blobs (Cosmos)
`firewall-data`, `identity-data`, `identity-roles-members`, `dlp-data`, `purview-labels`,
`vulnerability-data`, `patch-data`, `genai-audit-queue`, `genai-manual-import`,
`activity-log`, `posture-history`.

## Exports to reproduce
CSV: firewall rules, vuln, patch, activity, groups, ARM roles, directory roles, apps, external accounts, DLP policies, PIM devices, exec. Full-data dumps: identity, DLP, manual import, firewall (`exportData`). PPTX: Board Update (`exportBoardPptx`). All CSV list exports use the **view/all `exportMenu`** pattern.

## Sync flows (buttons → actions)
`syncAzureNSG`, `syncSentinelOne`, `syncZscalerZIA`, `syncZscalerDlp`, `syncGraphGroups(+Inline)`,
`syncGraphGuests(+Inline)`, `syncAppRegistrations`, `syncAzureRoleAssignments`, `syncDirectoryRoles`,
`syncAuthPosture`, `syncIdentityRisk`, `syncPimDeviceAssignments`, `syncSensitivityLabels`,
`syncVulnerabilities`, `syncPatches`, `syncGenAiQueue`, `syncTicketStatuses`.
(Also server-side cron: `.github/workflows/featheredge-daily-sync.yml`, `…-review-digest.yml` — unaffected by the front-end rewrite.)

## Cross-cutting features (must carry over)
- **Dark mode** (`fe_dark`), toast system, modal system.
- **Deep links** `#product/subpage` (external Teams/email alerts) + last-page restore (`fe_product`, `fe_page`, `fe_idpage`, `fe_dlppage`, `fe_vulnpage`).
- **Vault intro** (`fe_vault_seen`, once per session) — see `assets/featherede-hero.jpg`.
- **Notifications** bell + panel (`fe_notif_seen`).
- **Shared list UX:** submit-search + `exportMenu` view/all + `_xFiltered()`/`exportXCsv(scope)` per page.
- **Load-race repaint** (`refreshIfViewing`) and **`safeLoad` 3-state** semantics — re-implement as query patterns.
- **Threaded notes, Entra assignees, sortable columns, mitigation research** (vuln); **review cadence** (`fe_privrole_cadence`, `fe_review_cadence`); **risk scoring / toxic combos**; **Freshservice ticketing** (bi-directional status); **AI-assist** (exec summary, finding drafts, remediation).
- **Libraries:** SheetJS (XLSX) and PptxGenJS → npm packages (were CDN); App Insights → `@microsoft/applicationinsights-web`.

## localStorage / sessionStorage keys to preserve or migrate
`fe_dark`, `fe_product`, `fe_page`, `fe_idpage`, `fe_dlppage`, `fe_vulnpage`, `fe_vuln_trend_range`,
`fe_privrole_cadence`, `fe_review_cadence`, `fe_notif_seen`, `fe_board_update`,
`fe_vault_seen` (session). (`fe_exec_layout` is **dead** post-rework — exec Customize/reorder dropped; skip it.)
