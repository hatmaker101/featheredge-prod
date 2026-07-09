import { createContext, useCallback, useContext, useRef, useState } from 'react'

/** Global toast — ports the legacy showToast (bottom-right, auto-hides ~2.8s). */
const ToastContext = createContext<(msg: string) => void>(() => {})

export function useToast() {
  return useContext(ToastContext)
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [msg, setMsg] = useState('')
  const [show, setShow] = useState(false)
  const timer = useRef<number | null>(null)

  const toast = useCallback((m: string) => {
    setMsg(m)
    setShow(true)
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setShow(false), 2800)
  }, [])

  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div className={`hh-toast${show ? ' show' : ''}`}>{msg}</div>
    </ToastContext.Provider>
  )
}
