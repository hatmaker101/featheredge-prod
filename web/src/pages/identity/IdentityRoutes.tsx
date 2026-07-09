import { Navigate, Outlet, useParams } from 'react-router-dom'
import { IdentityProvider } from './identityStore'
import { PRODUCT_BY_ID, restoredPage } from '../../app/nav'
import Placeholder from '../Placeholder'
import './identity.css'
import IdentityDashboard from './IdentityDashboard'
import IdentityGroups from './IdentityGroups'
import IdentityGroupDetail from './IdentityGroupDetail'
import IdentityRoles from './IdentityRoles'
import IdentityPimDevices from './IdentityPimDevices'
import IdentityExternal from './IdentityExternal'
import IdentityApps from './IdentityApps'
import IdentityAuthPosture from './IdentityAuthPosture'
import IdentityRisk from './IdentityRisk'
import IdentityReviews from './IdentityReviews'
import IdentityFindings from './IdentityFindings'
import IdentitySync from './IdentitySync'
import IdentitySettings from './IdentitySettings'

/** Wraps all identity routes in the shared data/modal provider. */
export function IdentityLayout() {
  return (
    <IdentityProvider>
      <Outlet />
    </IdentityProvider>
  )
}

const PAGES: Record<string, React.ReactElement> = {
  'id-dashboard': <IdentityDashboard />,
  'id-groups': <IdentityGroups />,
  'id-roles': <IdentityRoles />,
  'id-pim-devices': <IdentityPimDevices />,
  'id-external': <IdentityExternal />,
  'id-apps': <IdentityApps />,
  'id-authposture': <IdentityAuthPosture />,
  'id-risk': <IdentityRisk />,
  'id-reviews': <IdentityReviews />,
  'id-findings': <IdentityFindings />,
  'id-sync': <IdentitySync />,
  'id-settings': <IdentitySettings />,
}

/** `/identity` → restored (or default) identity sub-page. */
export function IdentityIndex() {
  const page = restoredPage(PRODUCT_BY_ID['identity'])
  return <Navigate to={`/identity/${page}`} replace />
}

/** `/identity/:page` → the ported page (or Placeholder). */
export function IdentityPage() {
  const { page = '' } = useParams()
  return PAGES[page] ?? <Placeholder product="identity" page={page} />
}

export { IdentityGroupDetail }
