import { Navigate, Outlet, useParams } from 'react-router-dom'
import { PRODUCT_BY_ID, restoredPage } from '../../app/nav'
import Placeholder from '../Placeholder'
import ComplianceFrameworks from './ComplianceFrameworks'
import ComplianceRiskDashboard from './ComplianceRiskDashboard'
import ComplianceRiskRegister from './ComplianceRiskRegister'
import ComplianceSyncBar from './ComplianceSyncBar'

/** No provider needed — the pages read the shared vanta-risk.json blob directly.
 *  The sync bar sits above both views so "Sync now" + status show on each. */
export function ComplianceLayout() {
  return (
    <>
      <ComplianceSyncBar />
      <Outlet />
    </>
  )
}

const PAGES: Record<string, React.ReactElement> = {
  'comp-risk-dashboard': <ComplianceRiskDashboard />,
  'comp-risk': <ComplianceRiskRegister />,
  'comp-frameworks': <ComplianceFrameworks />,
}

/** `/compliance` → restored (or default) sub-page. */
export function ComplianceIndex() {
  const page = restoredPage(PRODUCT_BY_ID['compliance'])
  return <Navigate to={`/compliance/${page}`} replace />
}

/** `/compliance/:page` → the view (or Placeholder). */
export function CompliancePage() {
  const { page = '' } = useParams()
  return PAGES[page] ?? <Placeholder product="compliance" page={page} />
}
