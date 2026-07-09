import { Navigate, Outlet, useParams } from 'react-router-dom'
import { VulnProvider } from './vulnStore'
import { PRODUCT_BY_ID, restoredPage } from '../../app/nav'
import Placeholder from '../Placeholder'
import VulnDashboard from './VulnDashboard'
import VulnList from './VulnList'
import VulnSla from './VulnSla'
import VulnPatches from './VulnPatches'
import VulnSettings from './VulnSettings'

/** Wraps all vulnerability routes in the shared data/modal provider. */
export function VulnLayout() {
  return (
    <VulnProvider>
      <Outlet />
    </VulnProvider>
  )
}

const PAGES: Record<string, React.ReactElement> = {
  'vuln-dashboard': <VulnDashboard />,
  'vuln-list': <VulnList />,
  'vuln-sla': <VulnSla />,
  'vuln-patches': <VulnPatches />,
  'vuln-settings': <VulnSettings />,
}

/** `/vulnerabilities` → restored (or default) vulnerabilities sub-page. */
export function VulnIndex() {
  const page = restoredPage(PRODUCT_BY_ID['vulnerabilities'])
  return <Navigate to={`/vulnerabilities/${page}`} replace />
}

/** `/vulnerabilities/:page` → the ported page (or Placeholder). */
export function VulnPage() {
  const { page = '' } = useParams()
  return PAGES[page] ?? <Placeholder product="vulnerabilities" page={page} />
}
