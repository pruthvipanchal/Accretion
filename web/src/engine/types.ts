// Mirrors backend/internal/domain. Field names match the JSON the API syncs.

export type Kind = 'build' | 'quit'
export type Measure = 'check' | 'count' | 'duration'
export type ScheduleType = 'daily' | 'weekdays' | 'interval' | 'weekly' | 'monthly'

export interface Schedule {
  type: ScheduleType
  days?: number[] // weekdays: 0 = Sunday … 6 = Saturday
  every?: number // interval: every N days
  times?: number // weekly / monthly: N times per period
}

export interface Habit {
  id: string
  name: string
  description?: string
  emoji?: string
  color?: string
  kind: Kind
  measure: Measure
  target: number
  unit?: string
  schedule: Schedule
  startDate: string // YYYY-MM-DD
  archivedOn?: string
  reminders?: string[]
  stackAfter?: string
  sortOrder: number
}

export interface Entry {
  id: string
  habitId: string
  date: string // YYYY-MM-DD, the local day the entry counts for
  value: number
  skipped?: boolean
  note?: string
  timeOfDay?: number // minutes after local midnight, for live check-ins
}

export type DayStatus =
  | 'done'
  | 'partial'
  | 'missed'
  | 'skipped'
  | 'pending'
  | 'idle'
  | 'not_due'
  | 'outside'

export type StreakUnit = 'day' | 'week' | 'month'

export interface Streak {
  current: number
  longest: number
  unit: StreakUnit
}
