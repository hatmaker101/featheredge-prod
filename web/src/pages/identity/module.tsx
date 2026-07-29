import { lazy, type ComponentType } from 'react'
import type { ProductModule } from '../../app/moduleTypes'

// Lazy chunk: the identity product (and its heavy deps) loads on demand.
type Mod = Record<string, ComponentType<unknown>>
const lz = (loader: () => Promise<Mod>, key: string) =>
  lazy(() => loader().then((m) => ({ default: m[key] })))
const IR = () => import('./IdentityRoutes')
const IdentityLayout = lz(IR, 'IdentityLayout')
const IdentityIndex = lz(IR, 'IdentityIndex')
const IdentityPage = lz(IR, 'IdentityPage')
const IdentityGroupDetail = lz(IR, 'IdentityGroupDetail')

const identity: ProductModule = {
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
  route: () => ({
    path: 'identity',
    element: <IdentityLayout />,
    children: [
      { index: true, element: <IdentityIndex /> },
      { path: 'group-detail/:groupId', element: <IdentityGroupDetail /> },
      { path: ':page', element: <IdentityPage /> },
    ],
  }),
}
export default identity
