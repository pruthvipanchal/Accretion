// The focus timer for habits measured in minutes. It stores when it was
// started rather than counting ticks, so it survives reloads, locked screens
// and throttled background tabs.
import { db, getKV, setKV } from '../db/db'
import { addAmount } from '../db/repo'
import { type Day, formatDay, localDay, parseDay } from '../engine/date'
import type { Habit } from '../engine/types'

export interface Focus {
  habitId: string
  /** The day the minutes count for: the one it was started on. */
  day: string
  /** Where the timer stops by itself, so a forgotten one logs no more than this. */
  goalMs: number
  /** null while paused. */
  startedAt: number | null
  bankedMs: number
}

const KEY = 'focus'
const MINUTE = 60_000
/** Even "keep going" ends somewhere. */
const LONGEST = 6 * 60 * MINUTE

export function elapsedMs(f: Focus, now = Date.now()): number {
  const running = f.startedAt === null ? 0 : Math.max(0, now - f.startedAt)
  return Math.min(f.goalMs, f.bankedMs + running)
}

export const reachedGoal = (f: Focus, now = Date.now()) => elapsedMs(f, now) >= f.goalMs

/** Whole minutes to log; anything under half a minute was a false start. */
export const minutesOf = (f: Focus, now = Date.now()) => Math.round(elapsedMs(f, now) / MINUTE)

export async function startFocus(habit: Habit, minutes: number, day: Day = localDay(), now = Date.now()): Promise<void> {
  const goalMs = Math.min(LONGEST, Math.max(1, minutes) * MINUTE)
  await setKV(KEY, { habitId: habit.id, day: formatDay(day), goalMs, startedAt: now, bankedMs: 0 } satisfies Focus)
}

async function change(fn: (f: Focus) => Focus | null): Promise<Focus | null> {
  return db.transaction('rw', db.kv, async () => {
    const f = await getKV<Focus>(KEY)
    if (!f) return null
    const next = fn(f)
    if (next) await setKV(KEY, next)
    else await db.kv.delete(KEY)
    return f
  })
}

export const pauseFocus = (now = Date.now()) => change((f) => ({ ...f, bankedMs: elapsedMs(f, now), startedAt: null }))
export const resumeFocus = (now = Date.now()) => change((f) => (f.startedAt === null ? { ...f, startedAt: now } : f))
/** Past the goal: carry on from it, without counting the time since it was reached. */
export const extendFocus = (now = Date.now()) => change((f) => ({ ...f, bankedMs: elapsedMs(f, now), startedAt: now, goalMs: LONGEST }))
export const cancelFocus = () => change(() => null)

/** Stops the timer and logs its minutes. Taking the timer first means two taps can't log twice. */
export async function finishFocus(habit: Habit, now = Date.now()): Promise<number> {
  const f = await change(() => null)
  if (!f || f.habitId !== habit.id) return 0
  const minutes = minutesOf(f, now)
  if (minutes > 0) await addAmount(habit, parseDay(f.day), minutes)
  return minutes
}

export function clockText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0')
  return `${h ? `${h}:` : ''}${mm}:${String(s % 60).padStart(2, '0')}`
}
