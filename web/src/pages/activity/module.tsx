import { lazy } from 'react'
import type { ProductModule } from '../../app/moduleTypes'

const ActivityLog = lazy(() => import('./ActivityLog'))

const activity: ProductModule = {
  id: 'activity',
  label: 'Activity Log',
  icon: '📜',
  pages: [],
  element: <ActivityLog />,
}
export default activity
