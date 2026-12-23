import { type Day, MONTH_NAMES, WEEKDAY_NAMES, WEEKDAY_SHORT, dayOfMonth, monthOf, shortLabel, weekday } from '../engine/date'
import type { Habit, Schedule, StreakUnit } from '../engine/types'

export function describeSchedule(s: Schedule): string {
  switch (s.type) {
    case 'daily':
      return 'Every day'
    case 'weekdays': {
      const days = [...(s.days ?? [])].sort((a, b) => a - b)
      if (days.length === 7) return 'Every day'
      if (days.join() === '1,2,3,4,5') return 'Weekdays'
      if (days.join() === '0,6') return 'Weekends'
      if (days.length === 1) return `${WEEKDAY_NAMES[days[0]]}s`
      return days.map((d) => WEEKDAY_SHORT[d]).join(', ')
    }
    case 'interval':
      if (s.every === 2) return 'Every other day'
      return s.every! % 7 === 0 ? (s.every === 7 ? 'Every 7 days' : `Every ${s.every! / 7} weeks`) : `Every ${s.every} days`
    case 'weekly':
      return `${times(s.times!)} a week`
    case 'monthly':
      return `${times(s.times!)} a month`
  }
}

/** The schedule inside a sentence. Day names keep their capitals. */
export const scheduleInline = (s: Schedule) => describeSchedule(s).replace(/^(Every|Once|Twice|Weekdays|Weekends)\b/, (w) => w.toLowerCase())

const times = (n: number) => (n === 1 ? 'Once' : n === 2 ? 'Twice' : `${n} times`)

/** "glasses" to "glass", "pages" to "page". Units that aren't plural stay as typed. */
function singular(unit: string): string {
  if (/(mov|cook|smooth|calor|brown|vegg)ies$/i.test(unit)) return unit.slice(0, -1)
  if (/[^aeiou]ies$/i.test(unit)) return `${unit.slice(0, -3)}y`
  if (/(ss|sh|ch|x|zz)es$/i.test(unit)) return unit.slice(0, -2)
  return /[^s]s$/i.test(unit) ? unit.slice(0, -1) : unit
}

export function unitLabel(h: Pick<Habit, 'measure' | 'unit'>, n: number): string {
  if (h.measure === 'duration') return 'min'
  const unit = h.unit || 'times'
  return n === 1 ? singular(unit) : unit
}

export function streakLabel(n: number, unit: StreakUnit): string {
  return `${n} ${unit}${n === 1 ? '' : 's'}`
}

export const pct = (x: number) => `${Math.round(x * 100)}%`

/** At most one decimal, with separators: 8, 2.5, 10,000. */
export const amount = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 1 })

/** "20 pages", "at most 2 cups", "avoid entirely", or nothing for a plain yes/no habit. */
export function describeTarget(h: Pick<Habit, 'kind' | 'measure' | 'target' | 'unit'>): string {
  if (h.measure === 'check') return h.kind === 'quit' ? 'Avoid entirely' : ''
  const much = `${amount(h.target)} ${unitLabel(h, h.target)}`
  return h.kind === 'quit' ? (h.target > 0 ? `At most ${much}` : 'Avoid entirely') : much
}

const MINUTES = [60, 30, 15, 10, 5]
const COUNTS = [5000, 2500, 1000, 500, 250, 100, 50, 25, 10, 5]

/**
 * What one tap on "+" adds: a round number that reaches the target in a few
 * taps. Small counts go one by one, since they tend to be glasses or sets.
 */
export function stepFor(h: Pick<Habit, 'target' | 'measure'>): number {
  const [steps, taps] = h.measure === 'duration' ? [MINUTES, 2] : [COUNTS, 3]
  return steps.find((s) => s <= h.target / taps) ?? 1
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

/** "today", "yesterday", or "Mon 21 Dec" */
export const relativeDay = (d: Day, today: Day) => (d === today ? 'today' : d === today - 1 ? 'yesterday' : shortLabel(d))

/** "Wednesday 23 December" */
export const longDay = (d: Day) => `${WEEKDAY_NAMES[weekday(d)]} ${dayOfMonth(d)} ${MONTH_NAMES[monthOf(d)]}`

export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** "1 change", "1,204 check-ins". */
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
