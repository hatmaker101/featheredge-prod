import { lazy } from 'react'
import type { ProductModule } from '../../app/moduleTypes'

const SyncHealth = lazy(() => import('./SyncHealth'))

const health: ProductModule = {
  id: 'health',
  label: 'Sync Health',
  icon: '🩺',
  pages: [],
  element: <SyncHealth />,
}
export default health
