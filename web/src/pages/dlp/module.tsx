import { lazy, type ComponentType } from 'react'
import type { ProductModule } from '../../app/moduleTypes'

// Lazy chunk: the DLP product (and its heavy deps) loads on demand.
type Mod = Record<string, ComponentType<unknown>>
const lz = (loader: () => Promise<Mod>, key: string) =>
  lazy(() => loader().then((m) => ({ default: m[key] })))
const DR = () => import('./DlpRoutes')
const DlpLayout = lz(DR, 'DlpLayout')
const DlpIndex = lz(DR, 'DlpIndex')
const DlpPage = lz(DR, 'DlpPage')

const dlp: ProductModule = {
  id: 'dlp',
  label: 'DLP Audit',
  icon: '🔒',
  restoreKey: 'fe_dlppage',
  pages: [
    { id: 'dlp-dashboard', label: '📊 Dashboard' },
    { id: 'dlp-policies', label: '🔒 DLP Policies' },
    { id: 'dlp-zcc-devices', label: '💻 ZCC Devices' },
    { id: 'dlp-phishing', label: '🎣 Phishing Simulation' },
    { id: 'dlp-infoprotection', label: '🏷️ Information Protection' },
    { id: 'dlp-findings', label: '🔍 Findings' },
    { id: 'dlp-reviews', label: '📚 Review History' },
    { id: 'dlp-sync', label: '📥 Imports & Sync' },
    { id: 'dlp-genai-queue', label: '🤖 GenAI Queue' },
    { id: 'dlp-manual-import', label: '📂 Manual Import' },
    { id: 'dlp-settings', label: '⚙️ Settings' },
  ],
  route: () => ({
    path: 'dlp',
    element: <DlpLayout />,
    children: [
      { index: true, element: <DlpIndex /> },
      { path: ':page', element: <DlpPage /> },
    ],
  }),
}
export default dlp
