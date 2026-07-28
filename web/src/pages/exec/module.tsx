import { lazy } from 'react'
import type { ProductModule } from '../../app/moduleTypes'

const ExecDashboard = lazy(() => import('./ExecDashboard'))

const exec: ProductModule = {
  id: 'exec',
  label: 'Executive Dashboard',
  icon: '📈',
  pages: [],
  element: <ExecDashboard />,
}
export default exec
