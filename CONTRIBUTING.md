# Contributing to FeatherEdge

FeatherEdge is organized so each **section** (product) can be worked on
independently. This guide shows where things live and how to add or change a
section without touching other people's code. For the full rationale see
[`docs/modularization-plan.md`](docs/modularization-plan.md).

## Architecture at a glance

- **Frontend** — React + TS + Vite under `web/`. Each product owns a folder
  `web/src/pages/<product>/` (its pages, store/provider, modals, routes, and
  its cross-product `<product>World.ts` slice) plus a data lib
  `web/src/lib/<product>.ts`. Products are wired to the shell by a small
  **manifest** `web/src/pages/<product>/module.tsx`, collected in
  `web/src/app/modules.ts`.
- **Backend** — a single Azure Function `api/db` whose logic is split by product
  into `api/db/handlers/<product>.js`. `api/db/index.js` is a thin router that
  merges each handler's `actions` map; it also serves the generic blob/record
  CRUD used by every product.
- **Shared platform core** (touch with care — high blast radius): `api/db/index.js`,
  `api/db/handlers/shared.js`, `web/src/lib/{api,hooks,auth,crossproduct,worldTypes}.ts`,
  `web/src/app/`, `web/src/components/`. Changes here are owned by the
  maintainers (see [`.github/CODEOWNERS`](.github/CODEOWNERS)).

## Section isolation rule

A file in `web/src/pages/<X>/` must **not** import from a sibling product folder
`web/src/pages/<Y>/`. Share code by putting it in `web/src/lib` or
`web/src/components` instead. This is enforced by:

```bash
cd web && npm run lint:boundaries
```

which fails CI on any cross-product page import. The only sanctioned exceptions
(aggregator pages) are the allow-list in
`web/scripts/check-page-boundaries.mjs`; adding to it requires maintainer sign-off.

## Recipes

### Add a sub-page to an existing product
(Applies to the multi-page products — dlp, firewall, identity, vulnerabilities —
which have a `*Routes.tsx` with a `PAGES` map. Single-page products have no
sub-pages.)
1. Add the page component in `web/src/pages/<product>/`.
2. Register it in that product's `*Routes.tsx` `PAGES` map and add its
   `{ id, label }` to the `pages` array in `web/src/pages/<product>/module.tsx`.
That's it — the tab, sidebar entry, route, and last-page restore all derive from
the manifest. **No central file to edit.**

### Add a server action to an existing product
1. Implement the handler in `api/db/handlers/<product>.js`.
2. Add it to that module's exported `actions` map:
   `'<action-name>': { fn: myHandler, method: 'POST' }`
   (`method` adds the 405 guard; omit it for GET actions). The router merges the
   map automatically — no edit to `index.js`'s dispatch.
3. If a **scheduled job** must call it, add the action name to the
   `cronAllowedActions` Set in `api/db/index.js` (cron gating is a deliberate,
   audited allow-list — it is NOT a per-action flag).

### Add a whole new product
1. Create `web/src/pages/<product>/` with your pages, store, `module.tsx`
   manifest (heavy products provide a lazy `route()`; single-page products a
   lazy `element`), and (if it feeds the dashboards) a `<product>World.ts`.
2. In `web/src/app/modules.ts`, import your `module.tsx` and add it to the
   `MODULES` array (position = tab order).
3. If it has a backend: create `api/db/handlers/<product>.js` exporting an
   `actions` map, then in `api/db/index.js` both `require` it and add
   `<product>.actions` to the `Object.assign(...)` that builds the `ACTIONS`
   table.
4. Add ownership lines to `.github/CODEOWNERS`.

## Before you push
```bash
cd web
npx tsc -b            # types
npm run build         # production build (also validates code-splitting)
npm run lint:boundaries
```
Backend: from `api/`, `npm install` then
`node -e "require('./db/index.js')"` should load without error (catches broken
handler wiring). Remove `api/node_modules` before committing — it's not tracked.

## Deferred / conventions
- **Path aliases** (`@/…`) are intentionally **not** adopted yet — existing code
  uses relative imports. The boundary checker already understands `@/pages/*`
  if/when aliases are introduced. See `docs/modularization-plan.md` §9.
