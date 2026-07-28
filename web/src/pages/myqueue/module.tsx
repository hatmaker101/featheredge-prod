import { lazy } from 'react'
import type { ProductModule } from '../../app/moduleTypes'

const WorkQueue = lazy(() => import('./WorkQueue'))

const myqueue: ProductModule = {
  id: 'myqueue',
  label: 'Work Queue',
  icon: '🗂️',
  pages: [],
  element: <WorkQueue />,
}
export default myqueue
