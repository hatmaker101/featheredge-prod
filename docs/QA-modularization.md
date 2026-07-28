# QA Checklist — Modularization Branch

Sign-off checklist for the `modularization` branch before merging to `main`.
The refactor is **behavior-preserving**, so QA = "confirm everything still works
exactly as prod." Focus is heaviest on the three areas the refactor touched:
**routing/navigation**, the **cross-product dashboards** (inverted `useWorld`),
and **backend action dispatch** (the new handler router).

> Automated pre-checks already green on this branch: full build, backend
> module-graph load, section-boundary check, and a 24/24 Playwright route smoke.
> This checklist is the **human/functional** pass on top of that.

## How to run QA

```bash
cd web
npm ci          # first time only
npm run dev     # http://localhost:5173  — vite proxies /api + /.auth to the LIVE SWA
```
The dev server proxies `/api/db` and `/.auth/me` to the live environment, so
you're testing the modularized frontend against **real data**. Log in as usual.

- Prefer **read-only** verification where possible. When testing a write/sync
  action, use a low-risk record and note it below.
- If anything differs from prod, note the route + steps in the "Issues" section.

Legend: `[ ]` not checked · `[x]` pass · `[!]` issue (describe below)

---

## 1. Shell, navigation & deep links  *(most affected by Phase 2a)*

- [ ] App loads; vault intro plays on first load of the session.
- [ ] All top tabs render in the correct order: **Executive Dashboard, Work Queue, Firewall Audit, Identity Audit, DLP Audit, Vulnerabilities, Reports, Sync Health, Activity Log**.
- [ ] Correct emoji icon on each tab.
- [ ] Clicking each tab navigates and highlights the active tab.
- [ ] Multi-page products show the left sidebar with the right sub-pages; single-page products (Exec, Work Queue, Reports, Sync Health, Activity) show no sidebar.
- [ ] **Last-page restore:** open a sub-page (e.g. DLP → Policies), switch tabs, come back — it returns to Policies. Reload the app — it restores the last product + sub-page.
- [ ] **Legacy deep link:** paste `http://localhost:5173/#firewall/rules` (no leading slash) — resolves to Firewall → Rules.
- [ ] Direct hash links work: `#/identity/id-roles`, `#/dlp/dlp-zcc-devices`, `#/vulnerabilities/vuln-sla`.
- [ ] Dark-mode toggle, notification bell, and the user name in the header all work.
- [ ] `#/admin` loads the Admin panel; `#/board` loads the Board Update builder.
- [ ] Detached Magpie quick-capture window opens (Work Queue → quick capture) as a shell-less window.

## 2. Firewall Audit

- [ ] Dashboard, **Firewall Rules**, Findings, Change Requests, Review History, Imports & Sync, Settings all load with data.
- [ ] Rule drill-in (`rule-detail/:id`) opens from the rules table and back-nav works.
- [ ] Search + export (CSV/XLSX) on the rules list.
- [ ] A finding can be opened/edited (modal); ticket link works.
- [ ] **Imports & Sync:** an NSG / SentinelOne sync runs and reports counts (or use the test path).

## 3. Identity Audit

- [ ] Dashboard, Security Groups, **Azure Roles**, PIM Device Assignments, External Access, App Registrations, Auth Posture, Identity Risk, Review History, Findings, Imports & Sync all load.
- [ ] Group drill-in (`group-detail/:groupId`) opens and back-nav works.
- [ ] Azure Roles + Directory Roles show data (ARM + directory).
- [ ] PIM Device Assignments page populates (POST action).
- [ ] Removal / Cloud Shell command generation works where present.
- [ ] An identity sync (roles / groups / manager-sync) runs and reports counts.

## 4. DLP Audit

- [ ] Dashboard, DLP Policies, **ZCC Devices**, Information Protection, Findings, Review History, Imports & Sync, GenAI Queue, Manual Import, Settings all load.
- [ ] ZCC Devices table populates.
- [ ] A Zscaler ZIA / DLP sync runs and reports counts.
- [ ] GenAI queue ingest + Manual Import flows work.
- [ ] Purview / Information Protection labels render.

## 5. Vulnerabilities

- [ ] Dashboard, Vulnerabilities list, SLA Tracking, Patch Compliance, Settings all load.
- [ ] Per-CVE detail: notes, assignee picker, sortable columns.
- [ ] A Tanium vuln sync and a Tanium patch sync run and report counts.
- [ ] CISA KEV enrichment + NVD/Claude mitigation research populate.
- [ ] CVE exclusion + remediation-script review flows work.

## 6. Cross-product dashboards  *(most affected by Phase 2b — the inverted `useWorld`)*

Verify each renders **the same rollups as prod** (compare a couple of numbers):
- [ ] **Executive Dashboard:** posture tiles, risk scores, toxic combos, exposures, SOC2 controls, embedded Vuln trends chart.
- [ ] **Work Queue:** Triage lanes, Tech Debt, Brag tab, Magpie board — items aggregate across products; @-mentions + bell counts.
- [ ] **Sync Health:** last-sync freshness per source, blob-size / storage alerts.
- [ ] **Activity Log:** cross-product activity feed + drift + sync-error rows.
- [ ] Findings/vuln counts on the dashboards **match** the per-product pages (this is the key `useWorld` equivalence check).

## 7. Backend action dispatch  *(most affected by Phase 1 — the new router)*

Spot-check a few actions across products (a sync from §2–§5 covers most). Confirm:
- [ ] At least one **GET** action per product returns data.
- [ ] At least one **POST**-guarded action works (e.g. save a finding, run PIM assignments) — and a GET to a POST-only action is rejected (405), if easy to observe.
- [ ] **AI assist / chat** (exec summary or finding draft) returns a response.
- [ ] **FreshService** ticket create + status sync works.
- [ ] **Vanta push** (evidence) works from an audit section.
- [ ] **Brag file**: save + manager-chain visibility behaves as before.
- [ ] Notifications: a Teams/email digest or test-alert fires.
- [ ] **Scheduled sync** (if observable): confirm the nightly `featheredge-daily-sync` still authorizes via the cron allow-list (or trigger the workflow manually).

## 8. Regression watch-items specific to this refactor

- [ ] No console errors on any page (open DevTools while clicking through).
- [ ] Network tab shows the **same `/api/db` blob keys / actions** as prod (no new or missing calls).
- [ ] Lazy chunks load on demand (Network tab shows `FirewallRoutes`, `DlpRoutes`, etc. fetched only when you open that product).
- [ ] No duplicate/double data fetches (token caches, org-map — watch for repeated identical calls).

---

## Sign-off

| Area | Checked by | Date | Result |
|------|-----------|------|--------|
| 1. Shell / nav / deep links | | | |
| 2. Firewall | | | |
| 3. Identity | | | |
| 4. DLP | | | |
| 5. Vulnerabilities | | | |
| 6. Cross-product dashboards | | | |
| 7. Backend actions | | | |
| 8. Refactor regressions | | | |

## Issues found

> Route/section · steps to reproduce · expected (prod) vs actual · severity

1.
