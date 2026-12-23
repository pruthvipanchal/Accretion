import { X } from 'lucide-react'
import { type PointerEvent, type ReactNode, useLayoutEffect, useRef } from 'react'
import { reducedMotion } from '../lib/ui'

/**
 * A panel that slides up from the bottom of a phone and sits in the middle of
 * a wide screen. It is a native modal <dialog>, so focus stays inside, Escape
 * and Android's back gesture close it, and the page behind is inert.
 */
export function Sheet({ title, subtitle, icon, onClose, children, bare }: { title: string; subtitle?: ReactNode; icon?: ReactNode; onClose: () => void; children: ReactNode; bare?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  const leaving = useRef(false)
  const drag = useRef<number | null>(null)

  // A layout effect, because focus only returns to what opened the sheet if the
  // dialog is closed while it is still on the page.
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    // Keep the sheet above an on-screen keyboard that covers the page (iOS).
    const view = window.visualViewport
    const fit = () => view && dialog.style.setProperty('--keyboard', `${Math.max(0, window.innerHeight - view.height - view.offsetTop)}px`)
    view?.addEventListener('resize', fit)
    fit()
    return () => {
      view?.removeEventListener('resize', fit)
      dialog.close()
    }
  }, [])

  const close = () => {
    if (leaving.current) return
    leaving.current = true
    // Fields save when they lose focus, which the back gesture doesn't cause.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    ref.current!.dataset.leaving = ''
    setTimeout(onClose, reducedMotion() ? 0 : 180)
  }

  // Pull the header down to dismiss.
  const down = (e: PointerEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest('button') || !e.isPrimary) return
    drag.current = e.clientY
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const move = (e: PointerEvent) => {
    if (drag.current === null) return
    ref.current!.style.translate = `0 ${Math.max(0, e.clientY - drag.current)}px`
  }
  const up = (e: PointerEvent) => {
    if (drag.current === null) return
    const pulled = e.clientY - drag.current
    drag.current = null
    if (e.type === 'pointerup' && pulled > 90) close()
    else ref.current!.style.translate = ''
  }

  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="sheet__panel">
        <header className="sheet__head" data-bare={bare || undefined} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          {icon}
          <div className={bare ? 'sr-only' : undefined}>
            <h2>{title}</h2>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
          <button className="icon-btn" onClick={close} aria-label="Close">
            <X size={22} aria-hidden />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}
