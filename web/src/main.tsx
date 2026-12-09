import '@fontsource-variable/big-shoulders-display'
import '@fontsource/atkinson-hyperlegible-next/400'
import '@fontsource/atkinson-hyperlegible-next/600'
import '@fontsource/atkinson-hyperlegible-next/700'
import './styles.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { initInstall } from './lib/install'
import { probeServer } from './lib/server'
import { initTheme } from './lib/theme'
import { toast } from './lib/toast'
import { sync } from './sync/engine'

initTheme()
initInstall()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

sync.start()

// Learn whether this deployment has a server (a static-only host has none).
// A sleeping free-tier server can take a minute to wake; this request is
// also what wakes it, so the first sign-in is quicker.
void probeServer().then((state) => {
  if (state === 'unknown') window.addEventListener('online', () => void probeServer(), { once: true })
})

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').then((reg) => {
      const offer = (worker: ServiceWorker) =>
        toast('A new version of Accretion is ready', {
          action: { label: 'Reload', run: () => worker.postMessage({ type: 'SKIP_WAITING' }) },
          duration: Infinity,
        })
      if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting)
      reg.addEventListener('updatefound', () => {
        const next = reg.installing
        next?.addEventListener('statechange', () => {
          if (next.state === 'installed' && navigator.serviceWorker.controller) offer(next)
        })
      })
    })
    let reloading = false
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!reloading) {
        reloading = true
        location.reload()
      }
    })
  })
}
