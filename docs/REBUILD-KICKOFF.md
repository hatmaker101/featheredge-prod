# FeatherEdge Rebuild — Phase 0 Kickoff (the "start the code switch" doc)

**Status:** starting · Created 2026-07-09
**Strategy:** see [`../MIGRATION.md`](../MIGRATION.md) (locked decisions, phases, parity inventory).
**This doc:** the concrete, follow-along steps to *begin* the React+TS+Vite switch off `index.html`
with **zero prod impact** — branch, scaffold, and a separate staging deploy. Check the boxes as you go.

---

## Guardrails (why this is safe to start now)
- Prod keeps serving today's `index.html` the **entire time**. Nothing here touches the live
  `azure-deploy.yml` (`app_location:/`, `output_location:/`, trigger `main`).
- All work lands on a **`rebuild` branch** and deploys to a **separate SWA staging environment**
  via a **new, dedicated workflow**. The prod workflow is untouched until the deliberate cutover.
- `/api` is **not** modified in Phase 0–3 (backend refactor is Phase 5). The new UI calls the same
  `/api/db` endpoints unchanged.

## Prerequisites (do these before writing code)
- [ ] **Teammate freeze on `index.html` agreed** — send [`freeze-note.md`](./freeze-note.md), fill in
      the date. This is the one true blocker: a big-bang port against a moving `index.html` is the
      top risk in `MIGRATION.md`.
- [ ] Node LTS installed (`node -v` ≥ 20). npm available.
- [ ] Confirm the staging approach below (SWA **preview environment** on the same SWA resource —
      no new Azure resource, shares the existing AAD auth registration).

---

## Step 1 — Create the `rebuild` branch
```bash
cd featheredge-prod
git checkout main && git pull
git checkout -b rebuild
```
Everything below is committed on `rebuild`. Prod (`main`) is never touched until cutover.

## Step 2 — Scaffold the Vite app into `/web`
```bash
npm create vite@latest web -- --template react-ts
cd web
npm install
```
Then core deps (from the MIGRATION.md phase-0 list):
```bash
npm install react-router-dom @tanstack/react-query
npm install xlsx pptxgenjs @microsoft/applicationinsights-web
npm install recharts            # chart lib — swap if we prefer another
npm install -D eslint prettier eslint-config-prettier
```
> **Note on libraries:** SheetJS (`xlsx`) and `pptxgenjs` were CDN `<script>` tags in `index.html`;
> they become real npm imports here. App Insights → `@microsoft/applicationinsights-web`.

## Step 3 — Dev proxy to the real API
So `npm run dev` can hit prod/staging `/api/db` without CORS. In `web/vite.config.ts`:
```ts
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': { target: 'https://<your-swa-hostname>', changeOrigin: true, secure: true },
      '/.auth': { target: 'https://<your-swa-hostname>', changeOrigin: true, secure: true },
    },
  },
})
```
Set `<your-swa-hostname>` to the live SWA (read-only calls). This lets Phase 1 build against real data.

## Step 4 — Add the staging deploy workflow (NEW file, prod untouched)
The existing `azure-deploy.yml` builds root→root and only triggers on `main`/`preview`, so it **cannot**
build `/web → dist` and won't deploy `rebuild`. Add a **separate** workflow instead:

`.github/workflows/azure-deploy-rebuild.yml`
```yaml
name: Deploy Rebuild to SWA (staging)
on:
  push:
    branches: [rebuild]
  workflow_dispatch:
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: Azure/static-web-apps-deploy@v1
        with:
          azure_static_web_apps_api_token: ${{ secrets.AZURE_STATIC_WEB_APPS_API_TOKEN }}
          repo_token: ${{ secrets.GITHUB_TOKEN }}
          action: upload
          app_location: web
          api_location: api
          output_location: dist
          deployment_environment: staging   # → a named SWA preview env, separate URL
```
- Uses the **same** SWA token → deploys a **named `staging` preview environment** on the same SWA
  resource (own URL like `https://<name>-staging.<region>.azurestaticapps.net`), so it inherits the
  AAD auth config. Prod `main` deploy is completely independent.
- Copy `staticwebapp.config.json` into `web/` (or leave build to emit it) so auth + `navigationFallback`
  apply to the SPA. **Change the fallback** from `/index.html` to the SPA entry and keep the asset
  excludes — React Router needs the SPA rewrite.

## Step 5 — First push → confirm staging is live
```bash
git add -A && git commit -m "Phase 0: scaffold Vite web app + staging deploy workflow"
git -c http.sslBackend=schannel push -u origin rebuild
```
> Push uses the schannel backend (this machine's git hits an OpenSSL CA error otherwise).

- [ ] GitHub Action `Deploy Rebuild to SWA (staging)` goes green.
- [ ] Staging URL loads the Vite starter behind AAD login.
- [ ] Prod URL still serves the current `index.html` (verify — this is the whole point).

---

## Phase 0 exit checklist — ✅ DONE 2026-07-09
- [x] Teammate `index.html` freeze **live** (2026-07-09).
- [x] `rebuild` branch exists + pushed; `/web` Vite+TS app builds (`npm run build`, 0 vulns).
- [x] Core deps installed; Prettier configured.
- [x] Dev proxy hits the real `/api` (`VITE_API_TARGET` override).
- [x] `azure-deploy-rebuild.yml` deploys `/web → dist` to the **staging** SWA env on push.
- [x] **Staging URL live behind auth; prod unchanged.**

> **Staging URL:** `https://black-tree-01bbe0c10-staging.centralus.7.azurestaticapps.net`
> (prod is the same host **without** `-staging`).
> **⚠️ Cosmetic gotcha — do NOT panic:** the SWA deploy action logs
> `Unexpected input(s) 'deployment_environment'`. The action's `action.yml` doesn't *declare* that
> input, but it's still passed to the container as `INPUT_DEPLOYMENT_ENVIRONMENT` and honored by the
> deploy engine — that's why the URL gets the `-staging` suffix and prod is untouched. The warning is
> harmless; keep the input (it's what isolates staging from production). Requires the SWA **Standard**
> plan (named environments) — confirmed working.
>
> Draft tracking PR (do-not-merge until cutover): `rebuild` → `main` #1.

## Then: Phase 1 (shared foundation — built once, see MIGRATION.md)
Design-token CSS kit → typed API client + TanStack Query (**preserve the `safeLoad` 3-state
contract**) → `useCurrentUser()` auth → shell + router (**preserve `#product/subpage` deep links +
last-page restore**) → `FEVault` intro. Then Phase 2 ports products in order:
**Firewall → Vulnerabilities+Patch → Identity → DLP → cross-product views.**

## Open decisions to confirm while Phase 0 runs
1. **Staging env name/URL** — `staging` named preview env on the existing SWA (recommended) vs. a
   brand-new SWA resource. Recommended keeps auth/config free and simple.
2. **Chart library** — `recharts` penciled in; the `dataviz` skill palette applies regardless.
3. **`rebuild` vs `preview` branch name** — using `rebuild` + a dedicated workflow avoids colliding
   with the existing `preview` trigger in `azure-deploy.yml`.
