// What a watch shows for a day, worked out from the last plan and whatever was
// logged since. It needs no answer from the phone, so it is right offline, and
// after midnight too.
import { type Day, formatDay, parseDay } from '../engine/date'
import { type HabitLog, credit, isPeriodBased, periods, statusOn, streakOf } from '../engine/evaluate'
import type { Daypart } from '../engine/types'
import { type Face, type Log, type LogItem, type Plan, type PlanHabit, after, unread } from './protocol'

function faceOf(habit: PlanHabit, items: LogItem[], day: Day, weekStart: number): Face {
  const days = { ...habit.days }
  for (const i of items) days[i.date] = after(days[i.date] ?? { value: 0 }, i, habit.target)
  const log: HabitLog = new Map(Object.entries(days).map(([date, d]) => [parseDay(date), { value: d.value, skipped: !!d.rest, count: 1 }]))

  const status = statusOn(habit, day, day, log)
  const value = log.get(day)?.value ?? 0
  const period = isPeriodBased(habit.schedule) ? periods(habit, log, day, weekStart).at(-1) : undefined
  const goal = period && { hits: period.hits, of: period.required }
  const { current, unit } = streakOf(habit, log, day, weekStart, { from: parseDay(habit.from), run: habit.run })
  return {
    habit,
    status,
    value,
    progress: status === 'skipped' ? 0 : goal ? Math.min(1, goal.hits / goal.of) : credit(habit, log.get(day)),
    ...(goal && { goal }),
    over: habit.kind === 'quit' && value > habit.target,
    streak: current,
    streakUnit: unit,
  }
}

/** Every habit that has a place on the ring that day. */
export function facesOn(plan: Plan, logs: readonly Log[], day: Day): Face[] {
  const items = unread(logs, plan.seen)
  return plan.habits
    .map((h) => faceOf(h, items.filter((i) => i.habit === h.id), day, plan.weekStart))
    .filter((f) => f.status !== 'not_due' && f.status !== 'outside')
}

export function moodOn(plan: Plan, logs: readonly Log[], day: Day): number | undefined {
  const date = formatDay(day)
  const last = unread(logs, plan.seen).findLast((i) => i.do === 'mood' && i.date === date)
  return last?.amount ?? plan.moods[date]
}

/** The count in the middle of the ring. Weekly and monthly goals have no fixed day, so they stay out. */
export function countOf(faces: readonly Face[]): { done: number; due: number } {
  const fixed = faces.filter((f) => !f.goal && f.status !== 'skipped')
  return { done: fixed.filter((f) => f.status === 'done').length, due: fixed.length }
}

const partAt = (minute: number): Daypart => (minute < 12 * 60 ? 'morning' : minute < 17 * 60 ? 'afternoon' : 'evening')

/**
 * The habit someone most likely wants next: still open, and for this part of
 * the day. Then the ones for any time, those left from earlier, those for
 * later, and last the goals that don't have to be today.
 */
export function nextOpen(faces: readonly Face[], minute: number): Face | undefined {
  const parts: Array<Daypart | undefined> = ['morning', 'afternoon', 'evening']
  const now = parts.indexOf(partAt(minute))
  const order = [parts[now], undefined, ...parts.slice(0, now), ...parts.slice(now + 1)]
  const rank = (f: Face) => (f.goal ? order.length : 0) + order.indexOf(f.habit.daypart)
  return faces.filter((f) => f.status === 'pending' && !(f.goal && f.goal.hits >= f.goal.of)).reduce<Face | undefined>((best, f) => (best && rank(best) <= rank(f) ? best : f), undefined)
}
