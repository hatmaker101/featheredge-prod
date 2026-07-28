# FeatherEdge Modularization Plan

> **Status:** Design / RFC — not yet implemented.
> **Author:** Wesley Hatmaker (w/ Claude Code)  ·  **Date:** 2026-07-27
> **Goal:** Let multiple developers own and work on different sections (products) of
> FeatherEdge in parallel without stepping on each other or breaking unrelated sections.

---

## 1. Objective & principles

As the team grows, we want each **section** (Firewall, DLP, Identity, Vulnerabilities, Exec,
Work Queue, etc.) to be a self-contained unit a developer can build, change, and ship without
editing files owned by other sections. Concretely:

- **Section-local changes stay section-local.** Adding a page, a sync action, or a data field
  to DLP should touch only `pages/dlp/` and `api/db/handlers/dlp.js` — never a shared registry.
- **Shared "platform" code is a small, stable, explicitly-owned core** (transport, hooks, UI
  primitives). Changes there are rare, reviewed, and understood to have blast radius.
- **Isolation is enforced, not just encouraged** — tooling prevents accidental cross-section
  coupling so the structure doesn't erode.

**Non-goals (explicitly out of scope for now):**
- Splitting the backend into multiple Azure Functions (keeps one `db` function; see §4).
- Extracting sections into separate npm packages / a monorepo.
- Rewriting the data model, auth, or the Cosmos storage strategy.
- Any user-facing behavior change. This is a pure structural refactor.

---

## 2. Where we are today

The frontend is **already ~80% modular**. The four heavy products
(firewall, dlp, identity, vulnerabilities) each own a folder following a consistent convention:

| Piece | Example (DLP) |
|---|---|
| Routes module | `pages/dlp/DlpRoutes.tsx` (+ local `PAGES` sub-page table) |
| Context store | `pages/dlp/dlpStore.tsx` (`useDlp()`, `save(mutator)` write path) |
| Page components | `pages/dlp/Dlp*.tsx` |
| Modals | `pages/dlp/modals/DlpModals.tsx` |
| Data lib + blob keys | `lib/dlp.ts`, `lib/zcc.ts` |

Route-level **code-splitting is already done** (`routes.tsx` + `registry.tsx` lazy-load every
product), and products **don't import each other's folders** — the only cross-folder imports are
two sanctioned aggregators (`exec/ExecDashboard` → `vulnerabilities/VulnTrends`,
`myqueue/WorkQueue` → `bragfile/BragFile`).

### The actual convergence points (ranked by pain)

| # | File | Why everyone touches it | Edit frequency |
|---|------|-------------------------|----------------|
| 1 | **`api/db/index.js`** — 6,547-line single Azure Function; one `if (action === …)` chain (`index.js:6149–6439`) dispatches ~60 per-product actions | Every backend change for **any** product lands here | **High** |
| 2 | **`web/src/app/nav.ts`** — `PRODUCTS` array (`nav.ts:23–94`) is the sole source of truth for every tab **and** every sub-page id/label | Every page add/rename edits this one array | **High** |
| 3 | **`web/src/lib/crossproduct.ts`** — `useWorld()` (`:160–195`) hard-loads every product's blob by literal key and **re-declares** each product's data types (`:94–146`) | Any new product or data-shape change must be mirrored here | Medium |
| 4 | **`web/src/lib/api.ts`** (21 importers) + **`lib/hooks.ts`** (18) — the transport + data-fetch core | Rarely edited, but a regression silently corrupts **all** products' data | Low edits / **huge** blast radius |
| 5 | **`web/src/pages/registry.tsx`** + **`web/src/app/routes.tsx`** — central route maps | Only when adding a *whole new* product | Low |
| 6 | UI primitives: `components/PageHeader` (37 importers), `ui/Modal` (19), `ToastProvider` (15) | Visual/API change ripples to many call sites | Low |

The two big structural blockers to independent teams are **the API monolith (#1)** and the
**central `nav.ts` + `crossproduct.ts` (#2, #3)**.

---

## 3. Target architecture — the "module manifest" pattern

Each section exposes a single **manifest** that declares everything the shell/platform needs to
wire it up. The central files stop hardcoding products and instead *assemble* from the manifests.
Adding or changing a section becomes: **edit your folder + (at most) add one line to a module
list.**

### 3a. Frontend manifest

Each product folder gains `pages/<product>/module.tsx`:

```ts
// pages/dlp/module.tsx
import type { ProductModule } from '../../app/moduleTypes'

export default {
  id: 'dlp',
  label: 'DLP Audit',
  icon: '🔒',
  restoreKey: 'fe_dlppage',
  pages: [
    { id: 'dlp-dashboard', label: '📊 Dashboard' },
    // …the current nav.ts entries for DLP, moved here verbatim
  ],
  // Route subtree for this product (lazy — same code-splitting as today).
  routes: () => import('./DlpRoutes'),
  // Optional: what this product contributes to the cross-product World (§3c).
  world: () => import('./dlpWorld'),
} satisfies ProductModule
```

A single **assembler** collects them:

```ts
// app/modules.ts  — the ONLY file that lists products (one import line each)
import dlp from '../pages/dlp/module'
import firewall from '../pages/firewall/module'
// …
export const MODULES: ProductModule[] = [exec, myqueue, firewall, identity, dlp, vulnerabilities, reports, health, activity]
```

- `nav.ts`'s `PRODUCTS` becomes `MODULES.map(toProduct)` — the array is **derived**, not
  authored. Tab order = array order in `modules.ts`.
- `routes.tsx` builds its route tree by iterating `MODULES` (heavy products contribute a lazy
  subtree via `routes`; single-page products fall back to the generic `ProductIndex`/`PageRoute`
  path, which still works unchanged).
- `registry.tsx` is absorbed into the same iteration.

> **Optional stretch:** replace `modules.ts` with Vite `import.meta.glob('../pages/*/module.tsx')`
> for **zero-edit** registration. Trade-off: implicit ordering and harder-to-follow wiring. Recommend
> we keep the explicit one-line list for now and revisit glob later.

### 3b. Result for a developer

| Task | Files touched today | Files touched after |
|------|---------------------|---------------------|
| Add a sub-page to DLP | `nav.ts` + `pages/dlp/*` | `pages/dlp/module.tsx` + `pages/dlp/*` |
| Add a new product | `nav.ts` + `registry.tsx` + `routes.tsx` + `crossproduct.ts` | new `pages/x/` folder + 1 line in `modules.ts` |
| Add a DLP sync action | `api/db/index.js` (shared) | `api/db/handlers/dlp.js` (section-owned) |

### 3c. Cross-product `World` — invert the dependency

Today `crossproduct.ts` pulls every product's blob and re-types its shape (a duplication that
must be kept in sync by hand). Invert it: each product owns a small **world contributor** in its
own folder:

```ts
// pages/dlp/dlpWorld.ts
export const dlpWorld = {
  key: 'dlp',
  load: () => useBlob<DlpData>(DLP_BLOB),   // uses the product's OWN type from lib/dlp.ts
}
```

`useWorld()` becomes a loop over `MODULES` that have a `world` contributor, assembling the
`World` bundle. The `World` type is composed from each product's exported slice type — **no more
hand-mirrored type copies**. (Vulnerabilities keeps its special per-CVE-record + meta assembly;
it just lives in `pages/vulnerabilities/vulnWorld.ts` instead of inline in `crossproduct.ts`.)

The pure aggregation helpers in `crossproduct.ts` (the `fw`/`idd`/`dlpd` selectors and rollups)
stay as shared read-only utilities — they're fine; it's only the *loading + typing* that couples.

### 3d. Backend manifest (see §4)

Each product gets `api/db/handlers/<product>.js` exporting an **action map**; a thin router in
`index.js` merges them.

---

## 4. Phase 1 — Backend split (highest value, lowest risk)

**Keep exactly one Azure Function** (`api/db`, route `db`) — no deployment, binding, or auth
change. Only the *internal* structure changes.

Today `index.js` is: shared helpers → ~60 `handleXxx()` functions → the entrypoint
(`:6122`) → a giant `if (action === …)` chain (`:6149–6439`, ending `Unknown action`) → the
generic blob/record **CRUD** path (`:6452+`).

**Split along two clean seams already present in the file:**

1. **Per-product handler modules** — move each product's `handleXxx()` functions + their action
   wiring into `api/db/handlers/`:
   - `handlers/firewall.js` → `azure-nsg`, `sentinelone-firewall`, `auto-sync`(fw parts)…
   - `handlers/dlp.js` → `zscaler-zia`, `zscaler-dlp`, `dlp-auto-sync`, `zcc-device-sync`, `genai-ingest`, `nss-ingest`, `vanta-*`…
   - `handlers/identity.js` → `azure-roles`, `azure-directory-roles`, `pim-device-assignments`, `graph-*`, `entra-users`…
   - `handlers/vulnerabilities.js` → `tanium-sync`, `tanium-patch-sync`, `vuln-migrate`, `cisa-kev`, `vuln-exclusion`, `vuln-script-review`…
   - `handlers/platform.js` → `ai-assist`, `ai-chat`, `*-notify`, `brag-*`, `freshservice*`, `token-status`, `storage-check`, `review-digest`…

   Each exports an action map:
   ```js
   // handlers/dlp.js
   module.exports = {
     actions: {
       'zscaler-zia':   { fn: handleZscalerZiaSync, cron: true },
       'zscaler-dlp':   { fn: handleZscalerDlpSync,  cron: true },
       'zcc-device-sync': { fn: handleZccDeviceSync, cron: true, method: 'POST' },
       // …
     },
   }
   ```
   `cron: true` replaces the hand-maintained `cronAllowedActions` set (`index.js:6143`);
   `method: 'POST'` replaces the inline 405 guards.

2. **`index.js` becomes a thin router + shared core:**
   ```js
   const handlers = [require('./handlers/firewall'), require('./handlers/dlp'), /* … */]
   const ACTIONS = Object.assign({}, ...handlers.map(h => h.actions))

   module.exports = async function (context, req) {
     // …auth (unchanged)…
     const action = req.query.action
     if (action) {
       const entry = ACTIONS[action]
       if (!entry) { context.res = { status: 400, body: { error: 'Unknown action: ' + action } }; return }
       if (hasValidCron && !hasSso && !entry.cron) { /* 403 */ }
       if (entry.method && req.method.toUpperCase() !== entry.method) { /* 405 */ }
       return entry.fn(context, req)
     }
     // …the generic blob/record CRUD path stays here (shared core)…
   }
   ```

**Shared backend core stays in `index.js` (or `handlers/_shared.js`):** the Cosmos client, blob
get/put/delete, the per-record (`filter_field=type`) path, auth, and any helper used by 2+
products. This is the analogue of `lib/api.ts` on the client — small, stable, platform-owned.

**Why this is low-risk:** it's a mechanical move (cut/paste functions, replace the `if` chain
with a table lookup). Behavior is identical; the action names, request/response shapes, cron
allow-list, and method guards are all preserved. Verifiable by diffing the action table against
the current chain.

---

## 5. Phase 2 — Frontend self-registration

Implements §3a–§3c:

1. Add `app/moduleTypes.ts` (`ProductModule` interface) and `app/modules.ts` (the list).
2. Add `pages/<product>/module.tsx` for each product — **move** its `nav.ts` entries in verbatim.
3. Rewrite `nav.ts` to derive `PRODUCTS`/`PRODUCT_BY_ID` from `MODULES` (keep the same exported
   names + helpers `defaultPage`/`restoredPage` so nothing downstream changes).
4. Rewrite `routes.tsx` + fold in `registry.tsx` to build routes from `MODULES`. Preserve the
   special static routes (`quick-magpie`, `board`, `admin`, legacy-hash normalization, scroll
   restoration) exactly.
5. Move each product's `useWorld` slice into `pages/<product>/<product>World.ts`; rewrite
   `useWorld()` to assemble from contributors; compose the `World` type from product slice types.

**Risk:** medium — `nav.ts`, `routes.tsx`, and `crossproduct.ts` are high-fan-in. Mitigate by
keeping **all existing exported symbols and their signatures identical** (pure internal
refactor), and by verifying via the Playwright recipe (§7) that every tab, sub-page, deep link,
and the exec/queue/health dashboards render the same data.

---

## 6. Phase 3 — Guardrails (make it stay modular)

1. **`CODEOWNERS`** mapping each section to its owner(s):
   ```
   /web/src/pages/dlp/            @dlp-owner
   /api/db/handlers/dlp.js        @dlp-owner
   /web/src/lib/api.ts            @platform-owners   # core — review required
   /api/db/index.js               @platform-owners
   ```
2. **Import-boundary lint rule** — forbid `pages/X` importing from `pages/Y` (allow-list the two
   sanctioned aggregators). Enforced via oxlint / `no-restricted-imports`, failing CI. This is
   what stops the isolation from eroding over time.
3. **Path aliases** (optional but recommended): `@lib`, `@components`, `@app` in `tsconfig` +
   `vite.config.ts`, so moving a section's folder doesn't churn dozens of `../../` relative paths
   and cross-section imports are visually obvious in review.
4. **`CONTRIBUTING.md` — "How to add/change a section"**: a short recipe (create folder → add
   `module.tsx` → add handler → one line in `modules.ts`) so new devs follow the pattern.

---

## 7. Rollout — dedicated refactor branch

Per decision (2026-07-27), do the whole refactor on a **dedicated branch**, then a single cutover.

- Branch off `main`: `git checkout -b modularization`.
- Land it in reviewable phase-sized commits (Phase 1 backend, Phase 2a nav/routes, Phase 2b
  world, Phase 3 guardrails) so review is tractable even though the merge is one event.
- **Concurrency risk (the reason a branch was flagged):** teammates are actively editing exactly
  the hottest files (`index.js`, `nav.ts`). To keep the final merge sane:
  - Do **Phase 1** and **Phase 2** as **back-to-back, short-lived** efforts — don't let the branch
    live for weeks against a moving `index.js`.
  - Rebase the branch on `main` frequently.
  - Freeze/coordinate large in-flight `index.js` and `nav.ts` work for the cutover window, or
    land Phase 1 first and separately (it's independently shippable) to shrink the conflict window.
- **Verification before cutover** (per the project's Playwright verify recipe): stub `/api/db` +
  `/.auth/me`, drive every `#/product/page` route in headless Chromium, and assert the exec /
  work-queue / sync-health dashboards produce identical rollups pre/post. Backend: replay each
  action name against the new router and confirm same dispatch + cron/method guards.

---

## 8. Effort & sequencing

| Phase | What | Rel. effort | Independently shippable? |
|-------|------|-------------|--------------------------|
| 1 | Backend router + `handlers/*` split | Medium (mechanical, large diff) | ✅ Yes — do first |
| 2a | `module.tsx` manifests + derive `nav`/`routes`/`registry` | Medium | ✅ Yes |
| 2b | Invert `useWorld` cross-product loading/typing | Small–Medium | ✅ Yes (after 2a) |
| 3 | CODEOWNERS + boundary lint + aliases + CONTRIBUTING | Small | ✅ Yes anytime |

**Recommended order:** Phase 1 → Phase 3 (guardrails, cheap, immediate value) → Phase 2a → 2b.
Phase 1 alone removes the single worst hotspot and can ship without touching the frontend.

---

## 9. Open questions for the team

1. **Backend granularity:** one handler file per product, or finer (e.g. split identity's
   Graph fetchers from its sync orchestration)? Recommend per-product to start.
2. **Manifest registration:** explicit `modules.ts` list (recommended) vs. `import.meta.glob`
   auto-discovery?
3. **Path aliases:** adopt now (cleaner, but a repo-wide import churn) or defer?
4. **Ownership map:** who owns each section for `CODEOWNERS`?
5. **Cutover coordination:** which in-flight branches touch `index.js` / `nav.ts`, and can we
   sequence around them (or land Phase 1 standalone first)?
