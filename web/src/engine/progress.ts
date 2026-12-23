// Port of backend/internal/domain/progress.go.
import type { Day } from './date'
import {
  type HabitLog,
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
import type { Habit } from './types'

export const XP_PER_CHECKIN = 10
export const XP_STREAK_CAP = 30
export const XP_PERFECT_DAY = 25
export const XP_PERIOD_BASE = 20
export const XP_PERIOD_STEP = 5
export const XP_PERIOD_STEP_CAP = 6

export interface XP {
  total: number
  checkins: number
  streaks: number
  periods: number
  perfectDays: number
}

type Logs = Map<string, HabitLog>

export function computeXP(habits: readonly Habit[], logs: Logs, today: Day, weekStart: number): XP {
  const xp: XP = { total: 0, checkins: 0, streaks: 0, periods: 0, perfectDays: 0 }
  for (const h of habits) {
    const log = logs.get(h.id)
    const last = lastDay(h, today)
    if (isPeriodBased(h.schedule)) {
      for (let d = startOf(h); d <= last; d++) {
        if (statusOn(h, d, today, log) === 'done') xp.checkins += XP_PER_CHECKIN
      }
      let run = 0
      for (const p of periods(h, log, today, weekStart)) {
        if (periodMet(p)) {
          run++
          xp.periods += XP_PERIOD_BASE + XP_PERIOD_STEP * Math.min(run, XP_PERIOD_STEP_CAP)
        } else if (!periodExcused(p)) {
          run = 0
        }
      }
      continue
    }
    let run = 0
    for (let d = startOf(h); d <= last; d++) {
      const st = statusOn(h, d, today, log)
      if (st === 'done') {
        run++
        xp.checkins += XP_PER_CHECKIN
        xp.streaks += Math.floor(Math.min(run, XP_STREAK_CAP) / 3)
      } else if (st === 'missed' || st === 'partial') {
        run = 0
      }
    }
  }
  xp.perfectDays = XP_PERFECT_DAY * perfectDays(habits, logs, today).length
  xp.total = xp.checkins + xp.streaks + xp.periods + xp.perfectDays
  return xp
}

export function perfectDays(habits: readonly Habit[], logs: Logs, today: Day): Day[] {
  const dayBased = habits.filter((h) => !isPeriodBased(h.schedule))
  let first = today + 1
  for (const h of dayBased) first = Math.min(first, startOf(h))
  const out: Day[] = []
  for (let d = first; d <= today; d++) {
    let due = 0
    let ok = true
    for (const h of dayBased) {
      const st = statusOn(h, d, today, logs.get(h.id))
      if (st === 'done') due++
      else if (st === 'missed' || st === 'partial' || st === 'pending') {
        due++
        ok = false
        break
      }
    }
    if (ok && due >= 2) out.push(d)
  }
  return out
}

export interface Level {
  level: number
  title: string
  xp: number
  floorXp: number
  nextXp: number
  progress: number
}

export const xpForLevel = (l: number) => 50 * l * (l - 1)

export const LEVEL_TITLES: ReadonlyArray<{ from: number; title: string }> = [
  { from: 1, title: 'Newcomer' },
  { from: 3, title: 'Starter' },
  { from: 5, title: 'Regular' },
  { from: 8, title: 'Steady' },
  { from: 11, title: 'Committed' },
  { from: 15, title: 'Consistent' },
  { from: 20, title: 'Dedicated' },
  { from: 25, title: 'Expert' },
  { from: 32, title: 'Master' },
  { from: 40, title: 'Champion' },
  { from: 50, title: 'Legend' },
]

export function levelFor(xp: number): Level {
  const total = Math.max(0, xp)
  let l = 1
  while (xpForLevel(l + 1) <= total) l++
  let title = LEVEL_TITLES[0].title
  for (const t of LEVEL_TITLES) if (l >= t.from) title = t.title
  const floorXp = xpForLevel(l)
  const nextXp = xpForLevel(l + 1)
  return { level: l, title, xp: total, floorXp, nextXp, progress: (total - floorXp) / (nextXp - floorXp) }
}

export interface Stats {
  totalCheckins: number
  longestStreak: number
  activeHabits: number
  perfectDays: number
  longestPerfectRun: number
  bestStrength: number
}

export function computeStats(habits: readonly Habit[], logs: Logs, today: Day, weekStart: number): Stats {
  const s: Stats = { totalCheckins: 0, longestStreak: 0, activeHabits: 0, perfectDays: 0, longestPerfectRun: 0, bestStrength: 0 }
  for (const h of habits) {
    const log = logs.get(h.id)
    if (!isArchived(h, today)) s.activeHabits++
    const last = lastDay(h, today)
    for (let d = startOf(h); d <= last; d++) {
      if (statusOn(h, d, today, log) === 'done' && !(h.kind === 'quit' && d === today)) s.totalCheckins++
    }
    const st = streakOf(h, log, today, weekStart)
    if (st.unit === 'day') s.longestStreak = Math.max(s.longestStreak, st.longest)
    s.bestStrength = Math.max(s.bestStrength, strength(h, log, today, weekStart))
  }
  const perfect = perfectDays(habits, logs, today)
  s.perfectDays = perfect.length
  let run = 0
  perfect.forEach((d, i) => {
    run = i > 0 && perfect[i - 1] === d - 1 ? run + 1 : 1
    s.longestPerfectRun = Math.max(s.longestPerfectRun, run)
  })
  return s
}

export interface Achievement {
  id: string
  title: string
  description: string
  icon: string
  goal: number
  progress: number
  unlocked: boolean
}

const ACHIEVEMENTS: ReadonlyArray<{ id: string; title: string; description: string; icon: string; goal: number; value: (s: Stats) => number }> = [
  { id: 'first-light', title: 'First check-in', description: 'Log a habit for the first time', icon: '🌟', goal: 1, value: (s) => s.totalCheckins },
  { id: 'ignition', title: '3 days in a row', description: 'Keep any habit for 3 days', icon: '🔥', goal: 3, value: (s) => s.longestStreak },
  { id: 'full-orbit', title: '7 days in a row', description: 'Keep any habit for a week', icon: '🪐', goal: 7, value: (s) => s.longestStreak },
  { id: 'lunar-cycle', title: '30 days in a row', description: 'Keep any habit for a month', icon: '🌕', goal: 30, value: (s) => s.longestStreak },
  { id: 'perihelion', title: '100 days in a row', description: 'Keep any habit for 100 days', icon: '☀️', goal: 100, value: (s) => s.longestStreak },
  { id: 'solar-year', title: '365 days in a row', description: 'Keep any habit for a whole year', icon: '🌍', goal: 365, value: (s) => s.longestStreak },
  { id: 'constellation', title: 'Five habits', description: 'Track 5 habits at once', icon: '✨', goal: 5, value: (s) => s.activeHabits },
  { id: 'alignment', title: 'Perfect day', description: 'Do everything due in one day', icon: '🎯', goal: 1, value: (s) => s.perfectDays },
  { id: 'syzygy', title: 'Perfect week', description: 'Have 7 perfect days in a row', icon: '🌌', goal: 7, value: (s) => s.longestPerfectRun },
  { id: 'accretion-disk', title: '100 check-ins', description: 'Log habits 100 times', icon: '💫', goal: 100, value: (s) => s.totalCheckins },
  { id: 'critical-mass', title: 'Strong habit', description: 'Get one habit to 80% strength', icon: '⚛️', goal: 80, value: (s) => Math.round(s.bestStrength * 100) },
  { id: 'event-horizon', title: '1,000 check-ins', description: 'Log habits 1,000 times', icon: '🕳️', goal: 1000, value: (s) => s.totalCheckins },
]

export function computeAchievements(s: Stats): Achievement[] {
  return ACHIEVEMENTS.map((a) => {
    const v = a.value(s)
    return { id: a.id, title: a.title, description: a.description, icon: a.icon, goal: a.goal, progress: Math.min(v, a.goal), unlocked: v >= a.goal }
  })
}

export interface Profile {
  xp: XP
  level: Level
  stats: Stats
  achievements: Achievement[]
}

export function computeProfile(habits: readonly Habit[], logs: Logs, today: Day, weekStart: number): Profile {
  const xp = computeXP(habits, logs, today, weekStart)
  const stats = computeStats(habits, logs, today, weekStart)
  return { xp, level: levelFor(xp.total), stats, achievements: computeAchievements(stats) }
}
