// Looks ahead with the same strength recurrence evaluate.ts uses looking
// back, so "if you never miss" is exactly what the engine will report once
// those days have happened. Client only: nothing here is synced.
import type { Day } from './date'
import { type HabitLog, type ScorePoint, frequency, isDue, isPeriodBased, periodMet, periods, startOf, statusOn, strength } from './evaluate'
import type { Habit } from './types'

/** The strength at which a habit counts as automatic (the coach uses it too). */
export const AUTOMATIC = 0.8

const halfLife = (h: Habit) => 13 / Math.sqrt(frequency(h.schedule))

/**
 * Projects strength over the next `horizon` days if the habit is kept `rate`
 * (0..1) of the time. Starts from the habit's current strength; an open slot
 * today, or a weekly or monthly goal still running, is the first step.
 */
export function forecast(h: Habit, log: HabitLog | undefined, today: Day, weekStart: number, rate: number, horizon: number): ScorePoint[] {
  let score = strength(h, log, today, weekStart)
  const out: ScorePoint[] = [{ date: today, score }]
  const step = (date: Day, m: number) => {
    score = score * m + rate * (1 - m)
    out.push({ date, score })
  }
  const end = today + horizon
  if (isPeriodBased(h.schedule)) {
    // Evaluate with "today" at the horizon to get every period up to it.
    const met = periods(h, log, today, weekStart).at(-1)
    for (const p of periods(h, undefined, end, weekStart)) {
      if (p.end < today || p.end > end || p.partial) continue
      if (met && p.start === met.start && periodMet(met)) continue // already counted
      step(p.end, Math.pow(0.5, (p.end - p.start + 1) / halfLife(h)))
    }
    return out
  }
  const m = Math.pow(0.5, 1 / frequency(h.schedule) / halfLife(h))
  const first = statusOn(h, today, today, log) === 'pending' ? today : today + 1
  for (let d = Math.max(first, startOf(h)); d <= end; d++) if (isDue(h.schedule, d, startOf(h))) step(d, m)
  return out
}

/** The first day the habit reaches `goal` with no misses, or null if it already has or won't within two years. */
export function dayReaching(h: Habit, log: HabitLog | undefined, today: Day, weekStart: number, goal = AUTOMATIC): Day | null {
  const points = forecast(h, log, today, weekStart, 1, 730)
  if (points[0].score >= goal) return null
  return points.find((p) => p.score >= goal)?.date ?? null
}
