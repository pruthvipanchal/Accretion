// Light, dark, or whatever the device uses. Kept in localStorage rather than
// the database so public/theme.js can read it before the first paint.
import { useSyncExternalStore } from 'react'
import { android } from '../native/android'

export type Theme = 'auto' | 'light' | 'dark'

const KEY = 'accretion:theme'
const PAGE = { light: '#ffffff', dark: '#000000' }
const listeners = new Set<() => void>()
const dark = () => window.matchMedia('(prefers-color-scheme: dark)')

function read(): Theme {
  const mode = document.documentElement.dataset.mode
  return mode === 'light' || mode === 'dark' ? mode : 'auto'
}

export function setTheme(theme: Theme): void {
  if (theme === 'auto') delete document.documentElement.dataset.mode
  else document.documentElement.dataset.mode = theme
  try {
    if (theme === 'auto') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, theme)
  } catch {
    // Storage is blocked: the choice lasts until the page closes.
  }
  paintBrowser()
  for (const l of listeners) l()
}

/** Matches the browser's own bars to the page. index.html has one tag per scheme. */
export function paintBrowser(): void {
  const theme = read()
  android?.bars(theme === 'auto' ? dark().matches : theme === 'dark')
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const own = meta.media.includes('light') ? 'light' : 'dark'
    meta.content = PAGE[theme === 'auto' ? own : theme]
  }
}

export function useTheme(): Theme {
  return useSyncExternalStore((l) => {
    listeners.add(l)
    return () => listeners.delete(l)
  }, read)
}
