// What a watch remembers: the last plan it got, and the check-ins the phone
// hasn't confirmed. Everything here survives the app being closed.
import { formatDay, localDay, localMinute } from '../engine/date'
import { type Act, type Log, type LogItem, type Moment, type Plan, VERSION } from './protocol'

export interface Memory {
  device: string
  plan: Plan | null
  items: LogItem[]
  /** The number of the last check-in. Never goes back, even when the log empties. */
  last: number
}

export const newMemory = (device: string): Memory => ({ device, plan: null, items: [], last: 0 })

export const logOf = (m: Memory): Log => ({ v: VERSION, device: m.device, items: m.items })

export const moment = (d = new Date()): Moment => ({ now: d.getTime(), date: formatDay(localDay(d)), minute: localMinute(d) })

export function write(m: Memory, acts: readonly Act[], { now, date: today, minute }: Moment = moment()): Memory {
  const items = acts.map((act, i): LogItem => {
    const date = act.date ?? today
    // Minutes that ran past midnight belong to the end of the day before.
    return { n: m.last + i + 1, at: now, ...act, date, minute: date === today ? minute : 24 * 60 - 1 }
  })
  return { ...m, items: [...m.items, ...items], last: m.last + items.length }
}

/** Takes in a plan, and lets go of the check-ins it confirms. */
export function hear(m: Memory, plan: Plan): Memory {
  const seen = plan.seen[m.device] ?? 0
  return { ...m, plan, items: m.items.filter((i) => i.n > seen), last: Math.max(m.last, seen) }
}
