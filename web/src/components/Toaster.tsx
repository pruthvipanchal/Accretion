import { X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { type ToastItem, dismissToast, useToasts } from '../lib/toast'

function Toast({ item }: { item: ToastItem }) {
  // Hovering or focusing a toast pauses its timer, so there is always time
  // to reach the Undo button (WCAG 2.2.1).
  const [paused, setPaused] = useState(false)
  useEffect(() => {
    if (paused || !Number.isFinite(item.duration)) return
    const timer = setTimeout(() => dismissToast(item.id), item.duration)
    return () => clearTimeout(timer)
  }, [paused, item])

  return (
    <div className="toast" onPointerEnter={() => setPaused(true)} onPointerLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
      <span className="toast__message">{item.message}</span>
      {item.action ? (
        <button
          className="toast__action"
          onClick={() => {
            dismissToast(item.id)
            void item.action!.run()
          }}
        >
          {item.action.label}
        </button>
      ) : null}
      <button className="toast__close" onClick={() => dismissToast(item.id)} aria-label="Dismiss">
        <X size={16} aria-hidden />
      </button>
    </div>
  )
}

export function Toaster() {
  const items = useToasts()
  return (
    <div className="toaster" role="status" aria-live="polite">
      {items.map((item) => (
        <Toast key={item.id} item={item} />
      ))}
    </div>
  )
}
