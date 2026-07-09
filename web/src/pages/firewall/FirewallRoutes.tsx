import { Navigate, Outlet, useParams } from 'react-router-dom'
import { FirewallProvider } from './firewallStore'
import { PRODUCT_BY_ID, restoredPage } from '../../app/nav'
import Placeholder from '../Placeholder'
import FirewallDashboard from './FirewallDashboard'
import FirewallRules from './FirewallRules'
import FirewallRuleDetail from './FirewallRuleDetail'
import FirewallFindings from './FirewallFindings'
import FirewallChanges from './FirewallChanges'
import FirewallReviews from './FirewallReviews'
import FirewallImports from './FirewallImports'
import FirewallSettings from './FirewallSettings'

/** Wraps all firewall routes in the shared data/modal provider. */
export function FirewallLayout() {
  return (
    <FirewallProvider>
      <Outlet />
    </FirewallProvider>
  )
}

const PAGES: Record<string, React.ReactElement> = {
  dashboard: <FirewallDashboard />,
  rules: <FirewallRules />,
  findings: <FirewallFindings />,
  changes: <FirewallChanges />,
  reviews: <FirewallReviews />,
  imports: <FirewallImports />,
  settings: <FirewallSettings />,
}

/** `/firewall` → restored (or default) firewall sub-page. */
export function FirewallIndex() {
  const page = restoredPage(PRODUCT_BY_ID['firewall'])
  return <Navigate to={`/firewall/${page}`} replace />
}

/** `/firewall/:page` → the ported page (or Placeholder). */
export function FirewallPage() {
  const { page = '' } = useParams()
  return PAGES[page] ?? <Placeholder product="firewall" page={page} />
}

export { FirewallRuleDetail }
