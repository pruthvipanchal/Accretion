// How a phone and a watch stay in step.
//
// Neither can count on reaching the other, so nothing here is a request with
// an answer. Each side keeps one document, and the link between them (Android's
// Data Layer, or the page itself in the sample) delivers the newest version
// whenever it can:
//
//   plan  phone → watch   the habits, their recent days, and how far the phone
//                         has read each device's log
//   log   watch → phone   the check-ins that no plan has confirmed yet
//
// Any device shows the plan with the unconfirmed check-ins on top. The phone
// writes a check-in down together with its number, so one that arrives twice
// counts once, and the watch keeps it until a plan says it was read, so one
// that doesn't arrive isn't lost. The phone's own reminders ("Done") write a
// log too, and are read the same way.
//
// The Android apps have the same rules in Kotlin (android/core). Both sides
// are tested against spec/fixtures/watch.json.
import type { DayStatus, Habit, StreakUnit } from '../engine/types'

/** A watch app that is older than the plan it gets asks for an update instead of guessing. */
export const VERSION = 1

export interface PlanDay {
  value: number
  rest?: true
}

export interface PlanHabit extends Pick<Habit, 'id' | 'name' | 'kind' | 'measure' | 'target' | 'schedule' | 'daypart' | 'startDate' | 'archivedOn' | 'reminders'> {
  /** The line icon to draw, by its Lucide name. A habit without one is drawn as its emoji. */
  icon?: string
  emoji?: string
  /** The habit's colour on black. */
  color: string
  /** What the amount counts, after 1 and after any other number: ["glass", "glasses"]. */
  unit?: [one: string, many: string]
  /** What one tap adds, and what one click of the bezel changes. */
  step: number
  fine: number
  /** The first day in `days`: far enough back to cover a goal's whole week or month. */
  from: string
  /** How long the streak was when that day began. */
  run: number
  days: Record<string, PlanDay>
}

export interface Plan {
  v: number
  /** When it was made, in milliseconds. */
  made: number
  weekStart: number
  /** In the order of the ring. */
  habits: PlanHabit[]
  /** Recent days' moods, 1 to 5. */
  moods: Record<string, number>
  /** The last number read from each device's log. */
  seen: Record<string, number>
}

/** A point in time as the wearer sees it. */
export interface Moment {
  /** Milliseconds. */
  now: number
  date: string
  /** Minutes since midnight. */
  minute: number
}

/** One thing someone did on a device. */
export interface Act {
  /**
   * add: an amount more, or less when negative.
   * reach: at least an amount; without one, whatever the target is.
   * clear: nothing done after all.
   * rest: 1 makes it a rest day, 0 ends that.
   * mood: how the day feels, 1 to 5.
   */
  do: 'add' | 'reach' | 'clear' | 'rest' | 'mood'
  habit?: string
  amount?: number
  /** The day it counts for, when that isn't the day it is logged on. */
  date?: string
}

/** An act with when it happened. Numbers count up from 1 on each device. */
export interface LogItem extends Act {
  n: number
  /** Milliseconds, only to put two devices' logs in order. */
  at: number
  /** The day it counts for, and the minute of that day it was logged. */
  date: string
  minute: number
}

export interface Log {
  v: number
  /** "watch-" or "phone-" and something made up when the app is installed, so a reinstalled one starts afresh. */
  device: string
  items: LogItem[]
}

/** The check-ins a plan doesn't include yet, oldest first, and where each was made. */
export function unread(logs: readonly Log[], seen: Readonly<Record<string, number>>): Array<LogItem & { device: string }> {
  return logs.flatMap(({ device, items }) => items.filter((i) => i.n > (seen[device] ?? 0)).map((i) => ({ ...i, device }))).sort((a, b) => a.at - b.at || a.n - b.n)
}

/** What an act does to a day. The phone's database does the same in db/repo.ts. */
export function after(day: PlanDay, act: Act, target: number): PlanDay {
  const { value } = day
  const amount = act.amount ?? target
  switch (act.do) {
    case 'add':
      return amount > 0 ? { value: value + amount } : { ...day, value: Math.max(0, value + amount) }
    case 'reach':
      return value < amount ? { value: amount } : day
    case 'clear':
      return { value: 0 }
    case 'rest':
      return amount ? { ...day, rest: true } : { value }
    default:
      return day
  }
}

/** A habit on one day, as a watch works it out. */
export interface Face {
  habit: PlanHabit
  status: DayStatus
  value: number
  /** How much of its piece of the ring is filled, 0 to 1. */
  progress: number
  /** For "3 times a week" goals: how often it was done this week or month. */
  goal?: { hits: number; of: number }
  /** A limit that was passed. */
  over: boolean
  streak: number
  streakUnit: StreakUnit
}
