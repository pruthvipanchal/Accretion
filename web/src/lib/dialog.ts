// Promise-based confirmation dialog, rendered by <DialogHost /> with the
// native <dialog> element (focus trapping, Escape and inert background come
// from the browser).
import { useSyncExternalStore } from 'react'

export interface ConfirmOptions {
  title: string
  body?: string
  confirmLabel: string
  cancelLabel?: string
  /** Destructive: the confirm button is red and Cancel gets initial focus. */
  danger?: boolean
}

export interface PendingDialog extends ConfirmOptions {
  resolve: (ok: boolean) => void
}

let pending: PendingDialog | null = null
const listeners = new Set<() => void>()

function emit() {
  for (const fn of listeners) fn()
}

export function confirmDialog(opts: ConfirmOptions): Promise<boolean> {
  pending?.resolve(false)
  return new Promise((resolve) => {
    pending = { ...opts, resolve }
    emit()
  })
}

export function settleDialog(ok: boolean): void {
  const p = pending
  pending = null
  emit()
  p?.resolve(ok)
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export function useDialog(): PendingDialog | null {
  return useSyncExternalStore(subscribe, () => pending)
}
