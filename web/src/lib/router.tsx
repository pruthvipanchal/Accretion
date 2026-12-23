// A deliberately tiny History-API router: the app has a handful of screens
// and no need for loaders, so a short file beats a dependency. The demo build
// runs inside a page it doesn't own, so there it keeps its own history.
import { type AnchorHTMLAttributes, type MouseEvent, useSyncExternalStore } from 'react'

const EVENT = 'accretion:navigate'

let stack = ['/'] // demo only
const here = () => (__DEMO__ ? stack[stack.length - 1] : location.pathname + location.search)

function subscribe(cb: () => void) {
  window.addEventListener('popstate', cb)
  window.addEventListener(EVENT, cb)
  return () => {
    window.removeEventListener('popstate', cb)
    window.removeEventListener(EVENT, cb)
  }
}

export function useLocation(): { path: string; query: URLSearchParams } {
  const href = useSyncExternalStore(subscribe, here)
  const url = new URL(href, 'http://app')
  return { path: url.pathname, query: url.searchParams }
}

export function navigate(to: string, opts: { replace?: boolean } = {}) {
  if (__DEMO__) stack = [...(opts.replace ? stack.slice(0, -1) : stack), to]
  else if (opts.replace) history.replaceState(history.state, '', to)
  else history.pushState({ inside: true }, '', to)
  window.dispatchEvent(new Event(EVENT))
  window.scrollTo({ top: 0 })
}

/** Goes back within the app; opened straight on a page, it goes to `fallback`. */
export function back(fallback = '/') {
  if (__DEMO__) {
    stack = stack.length > 1 ? stack.slice(0, -1) : [fallback]
    window.dispatchEvent(new Event(EVENT))
    window.scrollTo({ top: 0 })
  } else if (history.state?.inside) history.back()
  else navigate(fallback, { replace: true })
}

/** Match "/habits/:id" against a path; returns params or null. */
export function match(pattern: string, path: string): Record<string, string> | null {
  const p = pattern.split('/').filter(Boolean)
  const s = path.split('/').filter(Boolean)
  if (p.length !== s.length) return null
  const params: Record<string, string> = {}
  for (let i = 0; i < p.length; i++) {
    if (p[i].startsWith(':')) params[p[i].slice(1)] = decodeURIComponent(s[i])
    else if (p[i] !== s[i]) return null
  }
  return params
}

export function Link({ to, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) {
  const handle = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e)
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    navigate(to)
  }
  return <a href={__DEMO__ ? '#' : to} onClick={handle} {...rest} />
}
