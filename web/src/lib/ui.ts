// What floats above the pages: one sheet at a time, one short message, and
// the day being looked at on Today.
import { useSyncExternalStore } from 'react'
import type { Day } from '../engine/date'

export type SheetState =
  | { kind: 'add'; text?: string }
  | { kind: 'day'; habitId: string; day: Day }
  | { kind: 'mood'; day: Day }
  | { kind: 'focus'; habitId: string }
  | { kind: 'level'; level: number; title: string }
  | { kind: 'confirm'; title: string; body: string; action: string; danger?: boolean; run: () => void | Promise<void> }

export interface Toast {
  id: number
  text: string
  icon?: string
  action?: { label: string; run: () => void }
}

interface UI {
  sheet: SheetState | null
  toast: Toast | null
  /** The day picked on Today, and the day it was picked on. */
  picked: { day: Day; on: Day } | null
}

let state: UI = { sheet: null, toast: null, picked: null }
const listeners = new Set<() => void>()

function set(patch: Partial<UI>) {
  state = { ...state, ...patch }
  for (const l of listeners) l()
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

export const useSheet = () => useSyncExternalStore(subscribe, () => state.sheet)
export const useToast = () => useSyncExternalStore(subscribe, () => state.toast)
export const usePicked = () => useSyncExternalStore(subscribe, () => state.picked)

export const openSheet = (sheet: SheetState) => set({ sheet })
export const closeSheet = () => set({ sheet: null })
export const pickDay = (day: Day, on: Day) => set({ picked: day === on ? null : { day, on } })

let nextId = 1
let timer: ReturnType<typeof setTimeout> | undefined

/** Shows a message for a few seconds, longer when it offers an action. */
export function toast(text: string, extra: Pick<Toast, 'icon' | 'action'> = {}): void {
  clearTimeout(timer)
  const id = nextId++
  set({ toast: { id, text, ...extra } })
  timer = setTimeout(() => dismissToast(id), extra.action ? 8000 : 4000)
}

export function dismissToast(id: number): void {
  if (state.toast?.id === id) set({ toast: null })
}

/** A tick you can feel, on phones that support it. */
export function buzz(pattern: number | number[] = 12): void {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(pattern)
}

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
