import { lazy, type ComponentType } from 'react'
import type { ProductModule } from '../../app/moduleTypes'

// Lazy chunk: the firewall product (and its heavy deps) loads on demand.
type Mod = Record<string, ComponentType<unknown>>
const lz = (loader: () => Promise<Mod>, key: string) =>
  lazy(() => loader().then((m) => ({ default: m[key] })))
const FW = () => import('./FirewallRoutes')
const FirewallLayout = lz(FW, 'FirewallLayout')
const FirewallIndex = lz(FW, 'FirewallIndex')
const FirewallPage = lz(FW, 'FirewallPage')
const FirewallRuleDetail = lz(FW, 'FirewallRuleDetail')

const firewall: ProductModule = {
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
  route: () => ({
    path: 'firewall',
    element: <FirewallLayout />,
    children: [
      { index: true, element: <FirewallIndex /> },
      { path: 'rule-detail/:id', element: <FirewallRuleDetail /> },
      { path: ':page', element: <FirewallPage /> },
    ],
  }),
}
export default firewall
