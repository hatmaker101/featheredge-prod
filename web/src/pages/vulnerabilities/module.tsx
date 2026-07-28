import { lazy, type ComponentType } from 'react'
import type { ProductModule } from '../../app/moduleTypes'

// Lazy chunk: the vulnerabilities product (and its heavy deps) loads on demand.
type Mod = Record<string, ComponentType<unknown>>
const lz = (loader: () => Promise<Mod>, key: string) =>
  lazy(() => loader().then((m) => ({ default: m[key] })))
const VR = () => import('./VulnRoutes')
const VulnLayout = lz(VR, 'VulnLayout')
const VulnIndex = lz(VR, 'VulnIndex')
const VulnPage = lz(VR, 'VulnPage')

const vulnerabilities: ProductModule = {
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
  route: () => ({
    path: 'vulnerabilities',
    element: <VulnLayout />,
    children: [
      { index: true, element: <VulnIndex /> },
      { path: ':page', element: <VulnPage /> },
    ],
  }),
}
export default vulnerabilities
