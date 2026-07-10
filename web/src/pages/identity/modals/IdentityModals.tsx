import { useIdentity } from '../identityStore'
import ReviewModal from './ReviewModal'
import FindingModal from './FindingModal'
import RoleRemovalModal from './RoleRemovalModal'
import AzureRemovalModal from './AzureRemovalModal'

/** Renders whichever identity modal is open (driven by the store's modal state). */
export default function IdentityModals() {
  const { modal } = useIdentity()
  if (!modal) return null
  switch (modal.kind) {
    case 'review':
      return <ReviewModal subject={modal.subject} id={modal.id} />
    case 'finding':
      return <FindingModal init={modal.init} />
    case 'roleRemoval':
      return <RoleRemovalModal script={modal.script} count={modal.count} />
    case 'azureRemoval':
      return <AzureRemovalModal request={modal.request} title={modal.title} />
  }
}
