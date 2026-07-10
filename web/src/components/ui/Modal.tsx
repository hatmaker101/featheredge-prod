import { useEffect } from 'react'

/** Generic modal — overlay + panel + title + actions footer. Ports .hh-modal. Esc closes. */
export default function Modal({
  title,
  onClose,
  children,
  actions,
  maxWidth = 640,
}: {
  title: React.ReactNode
  onClose: () => void
  children: React.ReactNode
  actions: React.ReactNode
  maxWidth?: number
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="hh-modal-overlay" onClick={onClose}>
      <div className="hh-modal" style={{ maxWidth }} onClick={(e) => e.stopPropagation()}>
        <div className="hh-modal-title">{title}</div>
        {children}
        <div className="hh-modal-actions">{actions}</div>
      </div>
    </div>
  )
}
