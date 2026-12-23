import './look'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { paintBrowser } from './lib/theme'
import { android } from './native/android'
import { startAndroid } from './native/start'
import { sync } from './sync/engine'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

sync.start()
paintBrowser()

if (android) {
  startAndroid(android)
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', paintBrowser)
} else if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').then((reg) => {
      const offer = (worker: ServiceWorker) => window.dispatchEvent(new CustomEvent('accretion:update', { detail: worker }))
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
