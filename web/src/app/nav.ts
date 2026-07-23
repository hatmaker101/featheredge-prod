/**
 * Navigation model — the single source of truth for products (top tabs) and
 * their sub-pages, ported from index.html. Tab order and labels match the
 * legacy app exactly. Phase 2 pages register against these ids.
 */

export interface SubPage {
  id: string
  label: string
}

export interface Product {
  id: string
  label: string
  /** Emoji icon shown on the top tab (matches legacy). */
  icon: string
  /** localStorage key that restores the last sub-page (legacy behavior). Omitted for single-page products. */
  restoreKey?: string
  /** Sub-pages (left sidebar). Empty for single-page products (exec, reports, etc.). */
  pages: SubPage[]
}

export const PRODUCTS: Product[] = [
  { id: 'exec', label: 'Executive Dashboard', icon: '📈', pages: [] },
  { id: 'myqueue', label: 'Work Queue', icon: '🗂️', pages: [] },
  {
    id: 'firewall',
    label: 'Firewall Audit',
    icon: '🛡️',
    restoreKey: 'fe_page',
    pages: [
      { id: 'dashboard', label: '📊 Dashboard' },
      { id: 'rules', label: '🛡️ Firewall Rules' },
      { id: 'findings', label: '🔍 Findings' },
      { id: 'changes', label: '📝 Change Requests' },
      { id: 'reviews', label: '📚 Review History' },
      { id: 'imports', label: '📥 Imports & Sync' },
      { id: 'settings', label: '⚙️ Settings' },
    ],
  },
  {
    id: 'identity',
    label: 'Identity Audit',
    icon: '👥',
    restoreKey: 'fe_idpage',
    pages: [
      { id: 'id-dashboard', label: '📊 Dashboard' },
      { id: 'id-groups', label: '👥 Security Groups' },
      { id: 'id-roles', label: '🔑 Azure Roles' },
      { id: 'id-pim-devices', label: '💻 PIM Device Assignments' },
      { id: 'id-external', label: '🌐 External Access' },
      { id: 'id-apps', label: '🔑 App Registrations' },
      { id: 'id-authposture', label: '🔐 Auth Posture' },
      { id: 'id-risk', label: '🚨 Identity Risk' },
      { id: 'id-reviews', label: '📚 Review History' },
      { id: 'id-findings', label: '🔍 Findings' },
      { id: 'id-sync', label: '📥 Imports & Sync' },
    ],
  },
  {
    id: 'dlp',
    label: 'DLP Audit',
    icon: '🔒',
    restoreKey: 'fe_dlppage',
    pages: [
      { id: 'dlp-dashboard', label: '📊 Dashboard' },
      { id: 'dlp-policies', label: '🔒 DLP Policies' },
      { id: 'dlp-zcc-devices', label: '💻 ZCC Devices' },
      { id: 'dlp-zcc-offboarded', label: '🚪 Offboarded Devices' },
      { id: 'dlp-infoprotection', label: '🏷️ Information Protection' },
      { id: 'dlp-findings', label: '🔍 Findings' },
      { id: 'dlp-reviews', label: '📚 Review History' },
      { id: 'dlp-sync', label: '📥 Imports & Sync' },
      { id: 'dlp-genai-queue', label: '🤖 GenAI Queue' },
      { id: 'dlp-manual-import', label: '📂 Manual Import' },
      { id: 'dlp-settings', label: '⚙️ Settings' },
    ],
  },
  {
    id: 'vulnerabilities',
    label: 'Vulnerabilities',
    icon: '🛠️',
    restoreKey: 'fe_vulnpage',
    pages: [
      { id: 'vuln-dashboard', label: '📊 Dashboard' },
      { id: 'vuln-list', label: '🛠️ Vulnerabilities' },
      { id: 'vuln-sla', label: '⏱️ SLA Tracking' },
      { id: 'vuln-patches', label: '🩹 Patch Compliance' },
      { id: 'vuln-settings', label: '⚙️ Settings' },
    ],
  },
  { id: 'reports', label: 'Reports', icon: '📄', pages: [] },
  { id: 'health', label: 'Sync Health', icon: '🩺', pages: [] },
  { id: 'activity', label: 'Activity Log', icon: '📜', pages: [] },
]

export const PRODUCT_BY_ID: Record<string, Product> = Object.fromEntries(
  PRODUCTS.map((p) => [p.id, p]),
)

/** Default (first) sub-page id for a product, or null for single-page products. */
export function defaultPage(product: Product): string | null {
  return product.pages[0]?.id ?? null
}

/** Last visited sub-page for a product from its restore key, falling back to the default. */
export function restoredPage(product: Product): string | null {
  const def = defaultPage(product)
  if (!product.restoreKey || !def) return def
  const saved = localStorage.getItem(product.restoreKey)
  return saved && product.pages.some((p) => p.id === saved) ? saved : def
}
