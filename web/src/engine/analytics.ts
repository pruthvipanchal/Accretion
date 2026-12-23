// Port of backend/internal/domain/analytics.go.
import { type Day, parseDay, weekday } from './date'
import {
  type HabitLog,
  buildLogs,
  credit,
  isArchived,
  isPeriodBased,
  lastDay,
  periodExcused,
  periodMet,
  periods,
  startOf,
  statusOn,
  streakOf,
  strength,
} from './evaluate'
import { type MoodStats, computeMood } from './mood'
import type { DayStatus, Entry, Habit, Kind, Mood, Schedule, Streak } from './types'

export interface Overall {
  rate30: number
  ratePrev30: number
  trend: number
  hasPrev: boolean
  activeHabits: number
  dueToday: number
  doneToday: number
}

export interface HeatCell {
  date: Day
  due: number
  done: number
  ratio: number
}

export interface WeekdayStat {
  weekday: number
  due: number
  done: number
  rate: number
}

export interface PeriodProgress {
  start: Day
  end: Day
  hits: number
  required: number
}

export interface HabitStats {
  id: string
  name: string
  emoji?: string
  kind: Kind
  schedule: Schedule
  today: DayStatus
  streak: Streak
  strength: number
  rate30: number
  totalDone: number
  bestWeekday: number
  worstWeekday: number
  peakHour: number
  ageDays: number
  hasReminders: boolean
  archived: boolean
  period?: PeriodProgress
}

export interface Correlation {
  a: string
  b: string
  nameA: string
  nameB: string
  days: number
  phi: number
  bGivenA: number
  bGivenNotA: number
}

export interface Analytics {
  today: Day
  overall: Overall
  heatmap: HeatCell[]
  weekdays: WeekdayStat[]
  hours: number[]
  habits: HabitStats[]
  correlations: Correlation[]
  mood: MoodStats
}

const WINDOW = 90
const MIN_CORRELATION_N = 14
const MIN_CORRELATION_PHI = 0.3
const MAX_CORRELATIONS = 6

const ratio = (done: number, due: number) => (due <= 0 ? 0 : done / due)

/** (done, due) in [from, to]: due days, or completed periods for weekly and monthly goals. */
export function rateBetween(h: Habit, log: HabitLog | undefined, from: Day, to: Day, today: Day, weekStart: number): [number, number] {
  let done = 0
  let due = 0
  if (isPeriodBased(h.schedule)) {
    for (const p of periods(h, log, today, weekStart)) {
      if (p.end < from || p.end > to || !p.complete) continue
      if (periodMet(p)) {
        done++
        due++
      } else if (!periodExcused(p)) {
        due++
      }
    }
    return [done, due]
  }
  const end = Math.min(to, lastDay(h, today))
  for (let d = Math.max(from, startOf(h)); d <= end; d++) {
    const st = statusOn(h, d, today, log)
    if (st === 'done') {
      done++
      due++
    } else if (st === 'missed' || st === 'partial') {
      due++
    }
  }
  return [done, due]
}

function weekdayExtremes(h: Habit, log: HabitLog | undefined, from: Day, today: Day): [number, number] {
  const done = new Array(7).fill(0)
  const due = new Array(7).fill(0)
  const end = Math.min(today, lastDay(h, today) + 1)
  for (let d = Math.max(from, startOf(h)); d < end; d++) {
    const st = statusOn(h, d, today, log)
    if (st === 'done') {
      done[weekday(d)]++
      due[weekday(d)]++
    } else if (st === 'missed' || st === 'partial') {
      due[weekday(d)]++
    }
  }
  let best = -1
  let worst = -1
  let bestRate = -1
  let worstRate = 2
  for (let wd = 0; wd < 7; wd++) {
    if (due[wd] < 3) continue
    const r = done[wd] / due[wd]
    if (r > bestRate) [best, bestRate] = [wd, r]
    if (r < worstRate) [worst, worstRate] = [wd, r]
  }
  return best === worst ? [best, -1] : [best, worst]
}

function peakHour(hours: number[] | undefined): number {
  if (!hours) return -1
  let best = -1
  let count = 0
  hours.forEach((n, h) => {
    if (n > count) [best, count] = [h, n]
  })
  return count < 3 ? -1 : best
}

function correlations(habits: readonly Habit[], logs: Map<string, HabitLog>, from: Day, today: Day): Correlation[] {
  const series: { h: Habit; days: Map<Day, boolean> }[] = []
  for (const h of habits) {
    if (isPeriodBased(h.schedule) || isArchived(h, today)) continue
    const days = new Map<Day, boolean>()
    for (let d = Math.max(from, startOf(h)); d < today; d++) {
      const st = statusOn(h, d, today, logs.get(h.id))
      if (st === 'done') days.set(d, true)
      else if (st === 'missed' || st === 'partial') days.set(d, false)
    }
    series.push({ h, days })
  }
  const out: Correlation[] = []
  for (let i = 0; i < series.length; i++) {
    for (let j = i + 1; j < series.length; j++) {
      let n11 = 0
      let n10 = 0
      let n01 = 0
      let n00 = 0
      for (const [d, a] of series[i].days) {
        const b = series[j].days.get(d)
        if (b === undefined) continue
        if (a && b) n11++
        else if (a) n10++
        else if (b) n01++
        else n00++
      }
      const n = n11 + n10 + n01 + n00
      if (n < MIN_CORRELATION_N) continue
      const den = Math.sqrt((n11 + n10) * (n01 + n00) * (n11 + n01) * (n10 + n00))
      if (den === 0) continue
      const phi = (n11 * n00 - n10 * n01) / den
      if (Math.abs(phi) < MIN_CORRELATION_PHI) continue
      out.push({
        a: series[i].h.id,
        b: series[j].h.id,
        nameA: series[i].h.name,
        nameB: series[j].h.name,
        days: n,
        phi,
        bGivenA: ratio(n11, n11 + n10),
        bGivenNotA: ratio(n01, n01 + n00),
      })
    }
  }
  out.sort((x, y) => {
    const ax = Math.abs(x.phi)
    const ay = Math.abs(y.phi)
    if (ax !== ay) return ay - ax
    if (x.a !== y.a) return x.a < y.a ? -1 : 1
    return x.b < y.b ? -1 : x.b > y.b ? 1 : 0
  })
  return out.slice(0, MAX_CORRELATIONS)
}

export function computeAnalytics(habits: readonly Habit[], entries: readonly Entry[], moods: readonly Mood[], today: Day, weekStart: number): Analytics {
  const logs = buildLogs(entries)
  const overall: Overall = { rate30: 0, ratePrev30: 0, trend: 0, hasPrev: false, activeHabits: 0, dueToday: 0, doneToday: 0 }
  let done30 = 0
  let due30 = 0
  let donePrev = 0
  let duePrev = 0
  for (const h of habits) {
    const log = logs.get(h.id)
    if (!isArchived(h, today)) {
      overall.activeHabits++
      const st = statusOn(h, today, today, log)
      if (st === 'done') {
        overall.dueToday++
        overall.doneToday++
      } else if (st === 'pending') {
        overall.dueToday++
      }
    }
    const [d1, n1] = rateBetween(h, log, today - 30, today - 1, today, weekStart)
    const [d2, n2] = rateBetween(h, log, today - 60, today - 31, today, weekStart)
    done30 += d1
    due30 += n1
    donePrev += d2
    duePrev += n2
  }
  overall.rate30 = ratio(done30, due30)
  overall.ratePrev30 = ratio(donePrev, duePrev)
  overall.hasPrev = duePrev > 0
  if (overall.hasPrev && due30 > 0) overall.trend = overall.rate30 - overall.ratePrev30

  let first = today + 1
  for (const h of habits) first = Math.min(first, startOf(h))
  const heatmap: HeatCell[] = []
  for (let d = Math.max(first, today - 364); d <= today; d++) {
    const cell: HeatCell = { date: d, due: 0, done: 0, ratio: 0 }
    for (const h of habits) {
      const log = logs.get(h.id)
      const st = statusOn(h, d, today, log)
      if (isPeriodBased(h.schedule)) {
        if (st === 'done') {
          cell.due++
          cell.done++
        }
      } else if (st === 'done' || st === 'missed' || st === 'partial' || st === 'pending') {
        cell.due++
        cell.done += credit(h, log?.get(d))
      }
    }
    cell.ratio = ratio(cell.done, cell.due)
    heatmap.push(cell)
  }

  const windowStart = today - WINDOW
  const weekdays: WeekdayStat[] = Array.from({ length: 7 }, (_, i) => ({ weekday: i, due: 0, done: 0, rate: 0 }))
  for (const h of habits) {
    if (isPeriodBased(h.schedule)) continue
    const log = logs.get(h.id)
    for (let d = Math.max(windowStart, startOf(h)); d < today; d++) {
      const st = statusOn(h, d, today, log)
      if (st === 'done') {
        weekdays[weekday(d)].due++
        weekdays[weekday(d)].done++
      } else if (st === 'missed' || st === 'partial') {
        weekdays[weekday(d)].due++
      }
    }
  }
  for (const w of weekdays) w.rate = ratio(w.done, w.due)

  const hours = new Array(24).fill(0)
  const habitHours = new Map<string, number[]>()
  const byId = new Map(habits.map((h) => [h.id, h]))
  for (const e of entries) {
    const h = byId.get(e.habitId)
    if (!h || h.kind !== 'build' || e.timeOfDay === undefined || e.timeOfDay === null || e.skipped || e.value <= 0) continue
    const d = parseDay(e.date)
    if (d < windowStart || d > today) continue
    const hour = Math.floor(e.timeOfDay / 60)
    hours[hour]++
    let hh = habitHours.get(e.habitId)
    if (!hh) {
      hh = new Array(24).fill(0)
      habitHours.set(e.habitId, hh)
    }
    hh[hour]++
  }

  const rows: HabitStats[] = habits.map((h) => {
    const log = logs.get(h.id)
    const [done, due] = rateBetween(h, log, today - 30, today - 1, today, weekStart)
    let totalDone = 0
    const last = lastDay(h, today)
    for (let d = startOf(h); d <= last; d++) {
      if (statusOn(h, d, today, log) === 'done' && !(h.kind === 'quit' && d === today)) totalDone++
    }
    const row: HabitStats = {
      id: h.id,
      name: h.name,
      emoji: h.emoji,
      kind: h.kind,
      schedule: h.schedule,
      today: statusOn(h, today, today, log),
      streak: streakOf(h, log, today, weekStart),
      strength: strength(h, log, today, weekStart),
      rate30: due > 0 ? done / due : -1,
      totalDone,
      bestWeekday: -1,
      worstWeekday: -1,
      peakHour: peakHour(habitHours.get(h.id)),
      ageDays: Math.max(0, today - startOf(h)),
      hasReminders: (h.reminders ?? []).length > 0,
      archived: isArchived(h, today),
    }
    if (isPeriodBased(h.schedule)) {
      const ps = periods(h, log, today, weekStart)
      if (ps.length) {
        const p = ps[ps.length - 1]
        row.period = { start: p.start, end: p.end, hits: p.hits, required: p.required }
      }
    } else {
      ;[row.bestWeekday, row.worstWeekday] = weekdayExtremes(h, log, windowStart, today)
    }
    return row
  })

  return {
    today,
    overall,
    heatmap,
    weekdays,
    hours,
    habits: rows,
    correlations: correlations(habits, logs, windowStart, today),
    mood: computeMood(habits, logs, moods, today),
  }
}
