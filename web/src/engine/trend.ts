// Completion week by week, for trend charts. Client only.
import { rateBetween } from './analytics'
import { type Day, weekStartOf } from './date'
import type { HabitLog } from './evaluate'
import type { Habit } from './types'

export interface WeekRate {
  start: Day
  end: Day
  done: number
  due: number
  rate: number // -1 when nothing was due
  current: boolean // still running, so today is left out
}

/** The last `count` weeks, oldest first. Weekly and monthly goals count in the week their period ends. */
export function weeklyRates(habits: readonly Habit[], logs: Map<string, HabitLog>, today: Day, weekStart: number, count: number): WeekRate[] {
  const thisWeek = weekStartOf(today, weekStart)
  return Array.from({ length: count }, (_, i) => {
    const start = thisWeek - 7 * (count - 1 - i)
    const end = start + 6
    let done = 0
    let due = 0
    for (const h of habits) {
      const [d, n] = rateBetween(h, logs.get(h.id), start, Math.min(end, today - 1), today, weekStart)
      done += d
      due += n
    }
    return { start, end, done, due, rate: due ? done / due : -1, current: start === thisWeek }
  })
}
