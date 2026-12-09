// Theme preference. "system" follows the OS. An inline script in index.html
// resolves the theme before first paint (no flash); this module keeps
// <html data-theme> and the browser's theme-color in step afterwards.
import { useSyncExternalStore } from 'react'

export type ThemePref = 'system' | 'light' | 'dark'
export type Theme = 'light' | 'dark'

const KEY = 'accretion:theme'
/** Page backgrounds, mirrored in styles.css and index.html. */
export const THEME_COLORS: Record<Theme, string> = { dark: '#111a2b', light: '#f8f4ec' }

const listeners = new Set<() => void>()
const media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: light)') : null

function read(): ThemePref {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'light' || v === 'dark' ? v : 'system'
  } catch {
    return 'system'
  }
}

let pref: ThemePref = typeof window === 'undefined' ? 'system' : read()

export function resolveTheme(p: ThemePref = pref): Theme {
  if (p !== 'system') return p
  return media?.matches ? 'light' : 'dark'
}

function apply() {
  const theme = resolveTheme()
  document.documentElement.dataset.theme = theme
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLORS[theme])
}

function emit() {
  for (const fn of listeners) fn()
}

export function setThemePref(p: ThemePref): void {
  pref = p
  try {
    if (p === 'system') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, p)
  } catch {
    // Private browsing: the choice lasts for this visit only.
  }
  apply()
  emit()
}

export function initTheme(): void {
  apply()
  media?.addEventListener('change', () => {
    if (pref !== 'system') return
    apply()
    emit()
  })
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export function useThemePref(): ThemePref {
  return useSyncExternalStore(subscribe, () => pref)
}
