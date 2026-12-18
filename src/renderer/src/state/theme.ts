import { useCallback, useSyncExternalStore } from 'react'

export type Theme = 'dark' | 'light'

const STORAGE_KEY = 'agent-cockpit.theme'
const listeners = new Set<() => void>()

/** The stored choice. Anything but 'light' (nothing stored, a bad value, storage unavailable) is dark. */
export function readTheme(): Theme {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme
}

/** Held in memory so the choice holds, and the hook follows it, even when the storage cannot be written. */
let current: Theme = readTheme()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function store(theme: Theme): void {
  current = theme
  try {
    localStorage.setItem(STORAGE_KEY, theme)
  } catch {
    // Storage is unavailable: the choice holds until the page is closed.
  }
  applyTheme(theme)
  for (const listener of listeners) listener()
}

/** The current theme and a setter that applies and stores it; every user of the hook sees the change. */
export function useTheme(): { theme: Theme; setTheme: (theme: Theme) => void } {
  const theme = useSyncExternalStore(subscribe, () => current)
  const setTheme = useCallback((next: Theme) => store(next), [])
  return { theme, setTheme }
}
