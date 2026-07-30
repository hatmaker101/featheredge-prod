import { lazy, type ComponentType } from 'react'
import type { ProductModule } from '../../app/moduleTypes'

// Lazy chunk: the Compliance section (Vanta-fed frameworks + risk register).
type Mod = Record<string, ComponentType<unknown>>
const lz = (loader: () => Promise<Mod>, key: string) =>
  lazy(() => loader().then((m) => ({ default: m[key] })))
const CR = () => import('./ComplianceRoutes')
const ComplianceLayout = lz(CR, 'ComplianceLayout')
const ComplianceIndex = lz(CR, 'ComplianceIndex')
const CompliancePage = lz(CR, 'CompliancePage')

const compliance: ProductModule = {
  id: 'compliance',
  label: 'Compliance',
  icon: '📋',
  restoreKey: 'fe_comppage',
  pages: [
    { id: 'comp-risk-dashboard', label: '📊 Risk Dashboard' },
    { id: 'comp-risk', label: '🗂️ Risk Register' },
    { id: 'comp-frameworks', label: '🛡️ Framework Compliance' },
  ],
  route: () => ({
    path: 'compliance',
    element: <ComplianceLayout />,
    children: [
      { index: true, element: <ComplianceIndex /> },
      { path: ':page', element: <CompliancePage /> },
    ],
  }),
}
export default compliance
