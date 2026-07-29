import { lazy } from 'react'
import type { ProductModule } from '../../app/moduleTypes'

// Lazy chunks: the exec dashboard and its printable Board Brief load on demand.
const ExecDashboard = lazy(() => import('./ExecDashboard'))
const BoardBrief = lazy(() => import('./BoardBrief'))

const exec: ProductModule = {
  id: 'exec',
  label: 'Executive Dashboard',
  icon: '📈',
  pages: [], // single tab, no sidebar — /exec/brief is a button target, not a sub-page
  // Route subtree (no layout element → react-router renders <Outlet/>): the
  // dashboard at /exec and the Board Brief at /exec/brief. Adding this route
  // touches only the exec folder — the module-manifest payoff.
  route: () => ({
    path: 'exec',
    children: [
      { index: true, element: <ExecDashboard /> },
      { path: 'brief', element: <BoardBrief /> },
    ],
  }),
}
export default exec
