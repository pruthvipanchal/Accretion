import { type Day, WEEKDAY_NAMES, WEEKDAY_SHORT, dayOfMonth, monthOf, weekday } from '../engine/date'
import type { Habit, Schedule, StreakUnit } from '../engine/types'

const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** "Wednesday 9 December". The UI is English, so dates are too. */
export function longDate(d: Day): string {
  return `${WEEKDAY_NAMES[weekday(d)]} ${dayOfMonth(d)} ${MONTH_LONG[monthOf(d)]}`
}

export function describeSchedule(s: Schedule): string {
  switch (s.type) {
    case 'daily':
      return 'Every day'
    case 'weekdays': {
      const days = [...(s.days ?? [])].sort()
      if (days.join() === '1,2,3,4,5') return 'Weekdays'
      if (days.join() === '0,6') return 'Weekends'
      return days.map((d) => WEEKDAY_SHORT[d]).join(', ')
    }
    case 'interval':
      return `Every ${s.every} days`
    case 'weekly':
      return `${s.times}× a week`
    case 'monthly':
      return `${s.times}× a month`
  }
}

export function unitLabel(h: Habit, n: number): string {
  if (h.measure === 'duration') return 'min'
  if (h.unit) return h.unit
  return n === 1 ? 'time' : 'times'
}

export function streakLabel(n: number, unit: StreakUnit): string {
  return `${n} ${unit}${n === 1 ? '' : 's'}`
}

export const pct = (x: number) => `${Math.round(x * 100)}%`

export function stepFor(h: Habit): number {
  if (h.measure === 'duration') return h.target >= 30 ? 5 : 1
  return 1
}

export function formatTime(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  const suffix = h < 12 ? 'AM' : 'PM'
  const hh = h % 12 === 0 ? 12 : h % 12
  return `${hh}:${String(m).padStart(2, '0')} ${suffix}`
}

export function relativeTime(ts: number): string {
  const s = Math.round((Date.now() - ts) / 1000)
  if (s < 45) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return `${Math.round(s / 86400)} d ago`
}
