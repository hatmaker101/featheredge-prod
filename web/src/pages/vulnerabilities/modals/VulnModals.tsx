import { useVuln } from '../vulnStore'
import NotesModal from './NotesModal'
import MitigationModal from './MitigationModal'
import HostsModal from './HostsModal'
import ExclusionModal from './ExclusionModal'

/** Renders whichever vulnerability modal is open (driven by the store's modal state). */
export default function VulnModals() {
  const { modal } = useVuln()
  if (!modal) return null
  switch (modal.kind) {
    case 'notes':
      return <NotesModal cveId={modal.cveId} />
    case 'mitigation':
      return <MitigationModal cveId={modal.cveId} />
    case 'hosts':
      return <HostsModal cveId={modal.cveId} />
    case 'exclusion':
      return <ExclusionModal cveId={modal.cveId} />
  }
}
