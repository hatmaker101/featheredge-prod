import { useFirewall } from '../firewallStore'
import RuleModal from './RuleModal'
import ReviewModal from './ReviewModal'
import FindingModal from './FindingModal'
import ChangeModal from './ChangeModal'
import PasteModal from './PasteModal'

/** Renders whichever firewall modal is open (driven by the store's modal state). */
export default function FirewallModals() {
  const { modal } = useFirewall()
  if (!modal) return null
  switch (modal.kind) {
    case 'rule':
      return <RuleModal editId={modal.editId} />
    case 'review':
      return <ReviewModal ruleId={modal.ruleId} />
    case 'finding':
      return <FindingModal editId={modal.editId} />
    case 'change':
      return (
        <ChangeModal
          editId={modal.editId}
          sourceFindingIds={modal.sourceFindingIds}
          prefill={modal.prefill}
          title={modal.title}
        />
      )
    case 'paste':
      return <PasteModal platform={modal.platform} />
  }
}
