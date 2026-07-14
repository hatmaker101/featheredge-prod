import { useEffect, useRef } from 'react'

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
  // Only a genuine backdrop click closes: the press AND release must both land on
  // the overlay itself. Otherwise dragging a text selection from inside the panel
  // out onto the backdrop (mousedown in an input, mouseup on the overlay) fires a
  // click whose target is the overlay and would wrongly close the modal.
  const downOnOverlay = useRef(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      className="hh-modal-overlay"
      onMouseDown={(e) => { downOnOverlay.current = e.target === e.currentTarget }}
      onClick={(e) => { if (e.target === e.currentTarget && downOnOverlay.current) onClose() }}
    >
      <div className="hh-modal" style={{ maxWidth }}>
        <div className="hh-modal-title">{title}</div>
        {children}
        <div className="hh-modal-actions">{actions}</div>
      </div>
    </div>
  )
}
