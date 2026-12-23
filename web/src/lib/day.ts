// What a habit looks like on one day, shared by the cards, the disk, the day
// strip and the day sheet.
import type { Orbit } from '../components/Disk'
import type { Tone } from '../components/Ring'
import type { HabitStats, PeriodProgress } from '../engine/analytics'
import type { Day } from '../engine/date'
import { credit, isPeriodBased, statusOn } from '../engine/evaluate'
import type { DayStatus, Daypart, Habit } from '../engine/types'
import type { Model } from '../hooks/useData'

export interface DayView {
  habit: Habit
  day: Day
  status: DayStatus
  value: number
  row: HabitStats
  /** For "3 times a week" goals: the week or month this day is in, while it runs. */
  period?: PeriodProgress
  progress: number // 0..1
  tone: Tone
}

export function viewDay(model: Model, habit: Habit, day: Day): DayView {
  const log = model.logs.get(habit.id)
  const status = statusOn(habit, day, model.today, log)
  const value = log?.get(day)?.value ?? 0
  const row = model.analytics.habits.find((r) => r.id === habit.id)!
  const period = isPeriodBased(habit.schedule) && row.period && day >= row.period.start && day <= row.period.end ? row.period : undefined
  let progress: number
  let tone: Tone = row.streak.current >= 7 && row.streak.unit === 'day' ? 'gold' : 'amber'
  if (habit.kind === 'quit') {
    // A limit fills up as it is used; staying clean is a full ring.
    tone = value > habit.target ? 'ember' : 'ice'
    progress = value > habit.target ? 1 : habit.target > 0 ? value / habit.target : 1
  } else if (period) progress = Math.min(1, period.hits / period.required)
  else progress = credit(habit, log?.get(day))
  return { habit, day, status, value, row, period, progress, tone }
}

export const isScheduled = (v: DayView) => v.status !== 'not_due' && v.status !== 'outside'

export function orbitOf(v: DayView): Orbit {
  const progress = v.habit.kind === 'quit' ? (v.status === 'skipped' ? 0 : 1) : v.progress
  return { habit: v.habit, status: v.status, progress, streak: v.row.streak }
}

/** How much of a day's schedule was done. Weekly and monthly goals have no fixed day, so they stay out. */
export function dayTotals(model: Model, day: Day): { done: number; due: number; ratio: number } {
  let due = 0
  let done = 0
  let part = 0
  for (const h of model.habits) {
    if (isPeriodBased(h.schedule)) continue
    const st = statusOn(h, day, model.today, model.logs.get(h.id))
    if (st === 'done' || st === 'missed' || st === 'partial' || st === 'pending') {
      due++
      if (st === 'done') done++
      part += credit(h, model.logs.get(h.id)?.get(day))
    }
  }
  return { done, due, ratio: due ? part / due : 0 }
}

export const DAYPARTS: ReadonlyArray<{ id: Daypart | ''; label: string }> = [
  { id: 'morning', label: 'Morning' },
  { id: 'afternoon', label: 'Afternoon' },
  { id: 'evening', label: 'Evening' },
  { id: '', label: 'Any time' },
]

/** Splits a list into its dayparts, leaving out empty ones. */
export function byDaypart<T>(items: readonly T[], habitOf: (x: T) => Habit): Array<{ id: Daypart | ''; label: string; items: T[] }> {
  return DAYPARTS.map((p) => ({ ...p, items: items.filter((x) => (habitOf(x).daypart ?? '') === p.id) })).filter((g) => g.items.length)
}
