/**
 * Dark-mode handling — ports the legacy `fe_dark` localStorage key and the
 * `body.dark` class toggle so the design tokens flip correctly.
 */
import { useCallback, useSyncExternalStore } from 'react'

const KEY = 'fe_dark'

function isDark(): boolean {
  return localStorage.getItem(KEY) === '1'
}

/** Apply the persisted preference to <body> — call once at startup (main.tsx). */
export function applyStoredTheme(): void {
  document.body.classList.toggle('dark', isDark())
}

const listeners = new Set<() => void>()
function emit() {
  listeners.forEach((l) => l())
}

/** React hook: [dark, toggle]. Persists to fe_dark and toggles body.dark. */
export function useDarkMode(): [boolean, () => void] {
  const dark = useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    isDark,
    () => false,
  )
  const toggle = useCallback(() => {
    const next = !isDark()
    localStorage.setItem(KEY, next ? '1' : '0')
    document.body.classList.toggle('dark', next)
    emit()
  }, [])
  return [dark, toggle]
}
