import { Navigate, Outlet, useParams } from 'react-router-dom'
import { DlpProvider } from './dlpStore'
import { PRODUCT_BY_ID, restoredPage } from '../../app/nav'
import Placeholder from '../Placeholder'
import DlpDashboard from './DlpDashboard'
import DlpPolicies from './DlpPolicies'
import DlpZccDevices from './DlpZccDevices'
import DlpPhishingSimulation from './DlpPhishingSimulation'
import DlpInfoProtection from './DlpInfoProtection'
import DlpFindings from './DlpFindings'
import DlpReviews from './DlpReviews'
import DlpSync from './DlpSync'
import DlpGenaiQueue from './DlpGenaiQueue'
import DlpManualImport from './DlpManualImport'
import DlpSettings from './DlpSettings'

/** Wraps all DLP routes in the shared data/modal provider. */
export function DlpLayout() {
  return (
    <DlpProvider>
      <Outlet />
    </DlpProvider>
  )
}

const PAGES: Record<string, React.ReactElement> = {
  'dlp-dashboard': <DlpDashboard />,
  'dlp-policies': <DlpPolicies />,
  'dlp-zcc-devices': <DlpZccDevices />,
  'dlp-phishing': <DlpPhishingSimulation />,
  'dlp-infoprotection': <DlpInfoProtection />,
  'dlp-findings': <DlpFindings />,
  'dlp-reviews': <DlpReviews />,
  'dlp-sync': <DlpSync />,
  'dlp-genai-queue': <DlpGenaiQueue />,
  'dlp-manual-import': <DlpManualImport />,
  'dlp-settings': <DlpSettings />,
}

/** `/dlp` → restored (or default) DLP sub-page. */
export function DlpIndex() {
  const page = restoredPage(PRODUCT_BY_ID['dlp'])
  return <Navigate to={`/dlp/${page}`} replace />
}

/** `/dlp/:page` → the ported page (or Placeholder). */
export function DlpPage() {
  const { page = '' } = useParams()
  return PAGES[page] ?? <Placeholder product="dlp" page={page} />
}
