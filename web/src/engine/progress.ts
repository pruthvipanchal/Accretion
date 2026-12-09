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
  { from: 1, title: 'Stardust' },
  { from: 3, title: 'Pebble' },
  { from: 5, title: 'Planetesimal' },
  { from: 8, title: 'Protoplanet' },
  { from: 11, title: 'Moon' },
  { from: 15, title: 'Planet' },
  { from: 20, title: 'Gas Giant' },
  { from: 25, title: 'Star' },
  { from: 32, title: 'Supergiant' },
  { from: 40, title: 'Galaxy' },
  { from: 50, title: 'Supercluster' },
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
  { id: 'first-light', title: 'First Light', description: 'Complete your first check-in', icon: '🌟', goal: 1, value: (s) => s.totalCheckins },
  { id: 'ignition', title: 'Ignition', description: 'Reach a 3-day streak', icon: '🔥', goal: 3, value: (s) => s.longestStreak },
  { id: 'full-orbit', title: 'Full Orbit', description: 'Keep a 7-day streak', icon: '🪐', goal: 7, value: (s) => s.longestStreak },
  { id: 'lunar-cycle', title: 'Lunar Cycle', description: 'Keep a 30-day streak', icon: '🌕', goal: 30, value: (s) => s.longestStreak },
  { id: 'perihelion', title: 'Perihelion', description: 'Keep a 100-day streak', icon: '☀️', goal: 100, value: (s) => s.longestStreak },
  { id: 'solar-year', title: 'Solar Year', description: 'Keep a 365-day streak', icon: '🌍', goal: 365, value: (s) => s.longestStreak },
  { id: 'constellation', title: 'Constellation', description: 'Track 5 habits at once', icon: '✨', goal: 5, value: (s) => s.activeHabits },
  { id: 'alignment', title: 'Alignment', description: 'Complete every habit due in a day', icon: '🎯', goal: 1, value: (s) => s.perfectDays },
  { id: 'syzygy', title: 'Syzygy', description: 'String together 7 perfect days', icon: '🌌', goal: 7, value: (s) => s.longestPerfectRun },
  { id: 'accretion-disk', title: 'Accretion Disk', description: 'Log 100 check-ins', icon: '💫', goal: 100, value: (s) => s.totalCheckins },
  { id: 'critical-mass', title: 'Critical Mass', description: 'Reach 80% strength on a habit', icon: '⚛️', goal: 80, value: (s) => Math.round(s.bestStrength * 100) },
  { id: 'event-horizon', title: 'Event Horizon', description: 'Log 1,000 check-ins', icon: '🕳️', goal: 1000, value: (s) => s.totalCheckins },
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
