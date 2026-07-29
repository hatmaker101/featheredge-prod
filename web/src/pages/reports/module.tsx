import { lazy } from 'react'
import type { ProductModule } from '../../app/moduleTypes'

const Reports = lazy(() => import('./Reports'))

const reports: ProductModule = {
  id: 'reports',
  label: 'Reports',
  icon: '📄',
  pages: [],
  element: <Reports />,
}
export default reports
