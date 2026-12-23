// Port of backend/internal/domain/mood.go: mood trends, and which habits
// line up with better or worse days.
import { type Day, parseDay } from './date'
import { type HabitLog, isArchived, startOf, statusOn } from './evaluate'
import type { Habit, Mood } from './types'

export interface MoodDay {
  date: Day
  mood: number
  energy: number // 0 when not recorded
}

/** Compares a rating on days a habit was done with days it wasn't. */
export interface MoodLink {
  habitId: string
  name: string
  emoji?: string
  doneDays: number
  missedDays: number
  doneAvg: number
  missedAvg: number
  lift: number // doneAvg - missedAvg
}

export interface MoodStats {
  days: MoodDay[] // days with a check-in, last 90 days, oldest first
  last7: number // average mood; 0 when there were no check-ins
  before7: number // the 30 days before those 7
  last30: number
  last7Days: number
  before7Days: number
  last30Days: number
  moodLinks: MoodLink[]
  energyLinks: MoodLink[]
}

const WINDOW = 90
/** Days needed on each side of a comparison. */
export const MIN_MOOD_DAYS = 6
/** The smallest gap worth mentioning on a 1-5 scale. */
const MIN_MOOD_LIFT = 0.3

export function computeMood(habits: readonly Habit[], logs: Map<string, HabitLog>, moods: readonly Mood[], today: Day): MoodStats {
  // Two offline devices may each have rated the same day: the day is their average.
  const byDay = new Map<Day, { mood: number; moodN: number; energy: number; energyN: number }>()
  for (const m of moods) {
    const day = parseDay(m.date)
    const t = byDay.get(day) ?? { mood: 0, moodN: 0, energy: 0, energyN: 0 }
    t.mood += m.mood
    t.moodN++
    if (m.energy) {
      t.energy += m.energy
      t.energyN++
    }
    byDay.set(day, t)
  }
  const mood = new Map<Day, number>()
  const energy = new Map<Day, number>()
  for (const [d, t] of byDay) {
    mood.set(d, t.mood / t.moodN)
    if (t.energyN > 0) energy.set(d, t.energy / t.energyN)
  }

  const from = today - WINDOW
  const days: MoodDay[] = []
  for (let d = from; d <= today; d++) {
    const m = mood.get(d)
    if (m !== undefined) days.push({ date: d, mood: m, energy: energy.get(d) ?? 0 })
  }
  const [last7, last7Days] = meanBetween(mood, today - 6, today)
  const [before7, before7Days] = meanBetween(mood, today - 36, today - 7)
  const [last30, last30Days] = meanBetween(mood, today - 29, today)
  return {
    days,
    last7,
    before7,
    last30,
    last7Days,
    before7Days,
    last30Days,
    moodLinks: links(habits, logs, mood, from, today),
    energyLinks: links(habits, logs, energy, from, today),
  }
}

function meanBetween(v: Map<Day, number>, from: Day, to: Day): [number, number] {
  let sum = 0
  let n = 0
  for (let d = from; d <= to; d++) {
    const x = v.get(d)
    if (x === undefined) continue
    sum += x
    n++
  }
  return [n ? sum / n : 0, n]
}

/**
 * Keeps the habits whose done and not-done days are rated clearly
 * differently: enough days on both sides, a gap worth mentioning, and a gap
 * of at least twice its standard error, so that noise in a handful of days
 * is not reported as a pattern. Today is excluded because it is still open.
 */
function links(habits: readonly Habit[], logs: Map<string, HabitLog>, rating: Map<Day, number>, from: Day, today: Day): MoodLink[] {
  const out: MoodLink[] = []
  for (const h of habits) {
    if (isArchived(h, today)) continue
    const log = logs.get(h.id)
    const done = new Sample()
    const missed = new Sample()
    for (let d = Math.max(from, startOf(h)); d < today; d++) {
      const r = rating.get(d)
      if (r === undefined) continue
      const st = statusOn(h, d, today, log)
      if (st === 'done') done.add(r)
      else if (st === 'missed' || st === 'partial' || st === 'idle') missed.add(r)
    }
    if (done.n < MIN_MOOD_DAYS || missed.n < MIN_MOOD_DAYS) continue
    const lift = done.mean - missed.mean
    const noise = done.variance / done.n + missed.variance / missed.n
    if (Math.abs(lift) < MIN_MOOD_LIFT || lift * lift < 4 * noise) continue
    out.push({ habitId: h.id, name: h.name, emoji: h.emoji, doneDays: done.n, missedDays: missed.n, doneAvg: done.mean, missedAvg: missed.mean, lift })
  }
  return out.sort((a, b) => {
    const [x, y] = [Math.abs(a.lift), Math.abs(b.lift)]
    if (x !== y) return y - x
    return a.habitId < b.habitId ? -1 : a.habitId > b.habitId ? 1 : 0
  })
}

class Sample {
  n = 0
  private sum = 0
  private squares = 0

  add(x: number) {
    this.n++
    this.sum += x
    this.squares += x * x
  }

  get mean() {
    return this.sum / this.n
  }

  get variance() {
    return Math.max(0, (this.squares - (this.sum * this.sum) / this.n) / (this.n - 1))
  }
}
