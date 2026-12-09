// A tiny toast queue: short confirmations, with an optional action such as
// Undo. Rendered by <Toaster />; announced politely to screen readers.
import { useSyncExternalStore } from 'react'

export interface ToastAction {
  label: string
  run: () => unknown
}

export interface ToastItem {
  id: number
  message: string
  action?: ToastAction
  /** Milliseconds before it hides; Infinity keeps it until dismissed. */
  duration: number
}

let items: ToastItem[] = []
let seq = 0
const listeners = new Set<() => void>()

function emit() {
  for (const fn of listeners) fn()
}

export function toast(message: string, opts: { action?: ToastAction; duration?: number } = {}): number {
  const id = ++seq
  const duration = opts.duration ?? (opts.action ? 6000 : 3500)
  // At most three at once; the oldest makes room.
  items = [...items.slice(-2), { id, message, action: opts.action, duration }]
  emit()
  return id
}

export function dismissToast(id: number): void {
  if (!items.some((t) => t.id === id)) return
  items = items.filter((t) => t.id !== id)
  emit()
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export function useToasts(): ToastItem[] {
  return useSyncExternalStore(subscribe, () => items)
}
