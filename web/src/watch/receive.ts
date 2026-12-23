// The phone's side of the logs: each check-in made elsewhere goes into the
// database once, however often it arrives.
import { db, getKV, setKV } from '../db/db'
import { together } from '../db/repo'
import { type Day, parseDay } from '../engine/date'
import { type Log, type LogItem, unread } from './protocol'

export const SEEN = 'watch:seen'

function dayOf(date: string): Day | null {
  try {
    return parseDay(date)
  } catch {
    return null
  }
}

/** Applies what is new in the logs, and returns those check-ins. */
export async function receive(logs: readonly Log[]): Promise<Array<LogItem & { device: string }>> {
  // Nothing here yet, or signed out: leave them on the watch until there is.
  if (!(await db.habits.count())) return []
  if (!unread(logs, (await getKV<Record<string, number>>(SEEN)) ?? {}).length) return []
  return together(async (change) => {
    const seen = { ...(await getKV<Record<string, number>>(SEEN)) }
    const items = unread(logs, seen)
    const applied: typeof items = []
    for (const i of items) {
      const day = dayOf(i.date)
      const habit = i.habit ? await db.habits.get(i.habit) : undefined
      const at = { timeOfDay: i.minute }
      if (day === null) continue
      if (i.do === 'mood') {
        if (i.amount && i.amount >= 1 && i.amount <= 5) await change.mood(day, { mood: Math.round(i.amount) })
      } else if (!habit || habit.deleted) continue // deleted on the phone while the watch was away
      else if (i.do === 'add' && i.amount) await change.add(habit, day, i.amount, at)
      else if (i.do === 'reach') await change.reach(habit, day, i.amount ?? habit.target, at)
      else if (i.do === 'clear') await change.clear(habit, day)
      else if (i.do === 'rest') await change.rest(habit, day, !!i.amount)
      applied.push(i)
    }
    for (const l of logs) for (const i of l.items) seen[l.device] = Math.max(seen[l.device] ?? 0, i.n)
    await setKV(SEEN, seen)
    return applied
  })
}
