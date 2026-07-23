# Incident: Deploy pipeline outage (2026-07-23)

**Duration:** Triggered by a routine ZCC Devices feature deploy; took several hours and ~10 fix
attempts to resolve.
**Impact:** Entire app inaccessible (blank white page on any hard refresh) — not just the page
being worked on at the time.
**Status:** Resolved.

## What happened

While shipping incremental improvements to the ZCC Devices dashboard, a deploy left the app
unable to load at all. This turned out to be **three separate, pre-existing infrastructure
bugs**, stacked on top of each other — none of them caused by the feature code itself. That
deploy just happened to be the one that finally triggered a hard-refresh, which is what exposed
problems that had likely been latent for a while.

## Root causes, in the order they were found

### 1. The deploy pipeline never actually built the app

`azure-deploy.yml` had no explicit build step — it relied entirely on Azure Static Web Apps'
automatic build detection to run `vite build` internally. That auto-detection was silently
failing (the GitHub Actions job still reported "success"), so the **raw, unbuilt source
`index.html`** — containing `<script src="/src/main.tsx">`, Vite's dev-server-only entry point —
was being deployed as-is. `/src/main.tsx` doesn't exist as a servable file in production, which
is exactly what the browser kept trying and failing to load.

**Fix:** added explicit `npm ci` + `npm run build` steps to the workflow.

### 2. That real build then failed on a genuine, previously-hidden bug

Once the build actually ran (for what may have been the first time in a while), `tsc` caught a
real type error: `fmtZccDate()` only accepted `string | undefined`, but was being called with
fields typed `string | null` (`zcc.syncedAt`, `zcc.ziaRefreshedAt`, `rateLimit.nextSlotFreeAt`).
This bug predated the ZCC rate-limit feature specifically — it just had never been caught because
the build never ran for real in CI.

**Fix:** widened the function's type signature to `string | null | undefined`.

### 3. The deploy action was misconfigured for a pre-built app

Even with the build now succeeding, the deploy was *still* uploading the raw source folder
instead of the compiled output. Per Microsoft's documented pattern, when telling the deploy
action to skip its own build (`skip_app_build: true`), `app_location` must point directly at the
build output folder itself (`web/dist`), with `output_location` left as an empty string. Ours had
`app_location: web` (the source folder) with `output_location: dist` — correct *only* when
Azure's own build handles combining those two paths, not when skipping that build ourselves.
This mismatch silently uploaded the wrong directory even after fix #1 was in place.

**Fix:** corrected `app_location: web/dist`, `output_location: ""` in both `azure-deploy.yml` and
`azure-deploy-rebuild.yml`.

### Side discovery (not itself the fix, but worth knowing)

`staticwebapp.config.json` had been sitting at the repo root, left over from before this app's
migration to a `web/` subfolder structure. The actually-used copy is `web/public/staticwebapp.config.json`.
Every edit made to the root copy during diagnosis had zero effect on the deployed app. The stale
root copy has been deleted so this can't cause confusion again.

## Why this took so long to pin down

- The symptom (blank page, "Failed to load module script... MIME type application/octet-stream")
  was consistent with several unrelated root causes — CDN staleness, a missing file, a wrong
  config file, and a misconfigured deploy parameter all produce similar-looking failures, and
  each needed different evidence to rule in or out.
- Local build tooling was broken (corporate network TLS interception plus a Windows-locked
  `node_modules` folder), so every hypothesis had to be verified through a live production deploy
  cycle rather than a fast local check — each round cost several minutes plus manual browser
  inspection relayed back and forth.
- The bugs were **sequential, not parallel** — bug #2 was only discoverable once bug #1 was
  fixed, and bug #3 was only discoverable once #1 and #2 were both in place. There was no way to
  find them all at once.
- `skip_app_build`'s parameter semantics are a known source of confusion — several public GitHub
  issues and Microsoft Q&A threads describe teams hitting this exact misconfiguration
  (`app_location`/`output_location` meaning something different depending on whether
  `skip_app_build` is set).

## What's better now than before

Beyond fixing the outage, the deploy pipeline is more robust than it was originally:

- The build runs explicitly and deterministically in CI (`actions/setup-node` + `npm ci` +
  `npm run build`) instead of depending on Azure's auto-detection.
- The real `staticwebapp.config.json` is now the only copy in the repo, and includes explicit
  `mimeTypes` and static-asset auth-exclusion routes that weren't there before.
- A real TypeScript null-handling bug was fixed as a byproduct of the build finally running for
  real — worth treating as a signal to periodically confirm CI is actually type-checking, not just
  reporting green.

## Files changed

- `.github/workflows/azure-deploy.yml`
- `.github/workflows/azure-deploy-rebuild.yml`
- `web/public/staticwebapp.config.json` (real config — fixed)
- `staticwebapp.config.json` (stale repo-root copy — deleted)
- `web/src/lib/zcc.ts` (`fmtZccDate` null-handling fix)
