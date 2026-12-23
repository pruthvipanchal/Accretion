// Mirrors backend/internal/domain. Field names match the JSON the API syncs.

export type Kind = 'build' | 'quit'
export type Measure = 'check' | 'count' | 'duration'
export type ScheduleType = 'daily' | 'weekdays' | 'interval' | 'weekly' | 'monthly'

export type Daypart = 'morning' | 'afternoon' | 'evening'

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
  daypart?: Daypart // groups Today; the engine ignores it
  startDate: string // YYYY-MM-DD
  archivedOn?: string
  reminders?: string[]
  stackAfter?: string
  sortOrder: number
}

/** What decides whether a day counts: all a device needs to know to work out a habit's days. */
export type Rules = Pick<Habit, 'kind' | 'target' | 'schedule' | 'startDate' | 'archivedOn'>

export interface Entry {
  id: string
  habitId: string
  date: string // YYYY-MM-DD, the local day the entry counts for
  value: number
  skipped?: boolean
  note?: string
  timeOfDay?: number // minutes after local midnight, for live check-ins
}

/** How a day felt. A client keeps one per day. */
export interface Mood {
  id: string
  date: string // YYYY-MM-DD
  mood: number // 1 rough … 5 great
  energy?: number // 1 drained … 5 charged; absent when not recorded
  note?: string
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
