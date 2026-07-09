import { useDlp } from '../dlpStore'
import ReviewModal from './ReviewModal'
import FindingModal from './FindingModal'

/** Renders whichever DLP modal is open (driven by the store's modal state). */
export default function DlpModals() {
  const { modal } = useDlp()
  if (!modal) return null
  switch (modal.kind) {
    case 'review':
      return <ReviewModal policyId={modal.policyId} />
    case 'finding':
      return <FindingModal editId={modal.editId} />
  }
}
