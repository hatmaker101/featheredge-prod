#!/usr/bin/env node
/**
 * Import-boundary guard for section isolation (modularization plan §6).
 *
 * Rule: a file in `src/pages/<X>/` may NOT import from a *sibling* product
 * folder `src/pages/<Y>/` (X !== Y). This keeps each product/section
 * independently workable — one team's change to their folder can't reach into
 * another's. Importing from shared layers (`src/lib`, `src/components`,
 * `src/app`) is always allowed; importing within your own product folder is
 * allowed. Files directly under `src/pages/` (the routing shell: registry.tsx,
 * Placeholder.tsx) are shared and exempt.
 *
 * A small allow-list covers the sanctioned aggregator pages that intentionally
 * compose other products (Exec dashboard, Work Queue). Add to it only with a
 * deliberate review — every entry is a coupling point.
 *
 * Run: `npm run lint:boundaries` (also run in CI on every PR, see
 * .github/workflows/ci.yml). Exits 1 on any violation. No dependencies — pure
 * Node, walks the tree and regex-scans import/export-from/dynamic-import
 * specifiers.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src')
const PAGES = join(SRC, 'pages')

/** Sanctioned cross-product imports: `${importer} -> ${target}` (product ids). */
const ALLOW = new Set([
  'exec->vulnerabilities', // Exec dashboard embeds VulnTrends
  'myqueue->bragfile', // Work Queue embeds the Brag File tab
])

const toPosix = (p) => p.split('\\').join('/')

/** All .ts/.tsx files under a dir. */
function walk(dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...walk(p))
    else if (/\.(ts|tsx)$/.test(name)) out.push(p)
  }
  return out
}

/** The product folder a pages/ file belongs to, or null if it's a shell file directly under pages/. */
function productOf(absFile) {
  const rel = toPosix(relative(PAGES, absFile)) // e.g. "dlp/DlpDashboard.tsx" or "registry.tsx"
  const parts = rel.split('/')
  return parts.length > 1 ? parts[0] : null
}

/** Extract every module specifier from `from '...'`, `import '...'`, and `import('...')`. */
function specifiers(code) {
  const out = []
  // Negative lookbehind so a member call like `arr.from('x')` or an identifier
  // ending in "import" isn't mistaken for a module specifier.
  const re = /(?<![.\w])(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g
  let m
  while ((m = re.exec(code))) out.push(m[1])
  return out
}

/** Resolve a specifier to the product folder it targets under pages/, or null. Handles relative + `@/` alias. */
function targetProduct(spec, fromDir) {
  let abs
  if (spec.startsWith('.')) abs = resolve(fromDir, spec)
  else if (spec.startsWith('@/')) abs = resolve(SRC, spec.slice(2))
  else return null // bare import (node_modules) — not ours
  const relToPages = toPosix(relative(PAGES, abs))
  if (relToPages.startsWith('..')) return null // outside pages/
  const parts = relToPages.split('/')
  return parts.length > 1 ? parts[0] : null // product folder, or null for a pages/ root file
}

const violations = []
for (const file of walk(PAGES)) {
  const importer = productOf(file)
  if (!importer) continue // shell file directly under pages/
  const code = readFileSync(file, 'utf8')
  for (const spec of specifiers(code)) {
    const target = targetProduct(spec, dirname(file))
    if (!target || target === importer) continue
    if (ALLOW.has(`${importer}->${target}`)) continue
    violations.push({ file: toPosix(relative(SRC, file)), importer, target, spec })
  }
}

if (violations.length) {
  console.error(`\n✖ Section-boundary violations (${violations.length}) — a product folder must not import a sibling product folder:\n`)
  for (const v of violations) {
    console.error(`  src/${v.file}`)
    console.error(`    pages/${v.importer}  →  pages/${v.target}   ('${v.spec}')`)
  }
  console.error(`\nFix: move the shared code into src/lib or src/components, or (if this is a deliberate aggregator) add`)
  console.error(`'${violations[0].importer}->${violations[0].target}' to the ALLOW set in web/scripts/check-page-boundaries.mjs with reviewer sign-off.\n`)
  process.exit(1)
}

console.log('✓ Section boundaries OK — no cross-product page imports outside the allow-list.')
