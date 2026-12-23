// What a habit looks like on one day, shared by the dial, the list, the week
// strip, the day sheet and what is sent to a watch. One rule everywhere: a
// full piece is a kept habit, whether it is something to do or to avoid.
import type { HabitStats, PeriodProgress } from '../engine/analytics'
import type { Day } from '../engine/date'
import { credit, isPeriodBased, statusOn } from '../engine/evaluate'
import type { DayStatus, Daypart, Habit } from '../engine/types'
import type { Model } from '../hooks/useData'
import { amount, stepFor, unitLabel } from './format'
import { type Hue, hue } from './hues'

export interface DayView {
  habit: Habit
  day: Day
  status: DayStatus
  value: number
  row: HabitStats
  /** For "3 times a week" goals: the week or month this day is in, while it runs. */
  period?: PeriodProgress
  /** How much of the piece is filled, 0 to 1. */
  progress: number
  /** A limit that was passed. */
  over: boolean
  hue: Hue
}

export function viewDay(model: Model, habit: Habit, day: Day): DayView {
  const log = model.logs.get(habit.id)
  const status = statusOn(habit, day, model.today, log)
  const value = log?.get(day)?.value ?? 0
  const row = model.analytics.habits.find((r) => r.id === habit.id)!
  const period = isPeriodBased(habit.schedule) && row.period && day >= row.period.start && day <= row.period.end ? row.period : undefined
  const progress = status === 'skipped' ? 0 : period ? Math.min(1, period.hits / period.required) : credit(habit, log?.get(day))
  return { habit, day, status, value, row, period, progress, over: habit.kind === 'quit' && value > habit.target, hue: hueOf(model, habit.id) }
}

export const hueOf = (model: Pick<Model, 'hues'>, id: string): Hue => model.hues.get(id) ?? hue('slate')

export const isScheduled = (v: DayView) => v.status !== 'not_due' && v.status !== 'outside'

/** Has a daily number to reach or stay under, rather than a plain yes or no. */
export const hasAmount = (h: Habit) => h.measure !== 'check' && !isPeriodBased(h.schedule) && (h.kind === 'build' || h.target > 0)

/** What one tap adds. The last tap lands on the target instead of jumping past it. */
export function stepOf({ habit, value }: Pick<DayView, 'habit' | 'value'>): number {
  if (habit.kind === 'quit') return 1
  const left = habit.target - value
  return left > 0 ? Math.min(stepFor(habit), Math.max(left, 0.1)) : stepFor(habit)
}

/** The line under a habit's name: "5 of 8 glasses", "1 of 3 this week", "Done". */
export function statusLine({ habit, day, status, value, period, over }: DayView, today: Day): string {
  const quit = habit.kind === 'quit'
  if (status === 'skipped') return 'Rest day'
  if (period) return `${period.hits} of ${period.required} this ${habit.schedule.type === 'monthly' ? 'month' : 'week'}`
  if (hasAmount(habit)) {
    const unit = unitLabel(habit, habit.target)
    if (over) return `${amount(value)} ${unitLabel(habit, value)}, over your limit of ${amount(habit.target)}`
    return `${amount(value)} of ${amount(habit.target)} ${unit}${quit ? ' used' : ''}`
  }
  if (quit) return over ? 'Slipped' : 'On track'
  return status === 'done' ? 'Done' : day === today ? 'Not done yet' : 'Not done'
}

/** How much of a day's schedule was done. Weekly and monthly goals have no fixed day, so they stay out. */
export function dayTotals(model: Pick<Model, 'habits' | 'logs' | 'today'>, day: Day): { done: number; due: number; ratio: number } {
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
