// Local-first writes. Every change lands in IndexedDB immediately (the UI
// reads only from there) and is queued in the outbox for the sync engine.
// Repeated edits to one record before a sync collapse into a single outbox
// item, because last-writer-wins only ever needs the newest version.
import { type Day, formatDay, localDay, localMinute } from '../engine/date'
import type { HabitLog } from '../engine/evaluate'
import type { Entry, Habit } from '../engine/types'
import { nextHLC, uuidv7 } from './clock'
import { type EntityName, type LocalEntry, db, plain } from './db'

type Listener = () => void
const listeners = new Set<Listener>()

/** The sync engine subscribes to learn that the outbox has work. */
export function onLocalChange(fn: Listener): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function changed() {
  for (const fn of listeners) fn()
}

/** For writers outside this module (sample data) that touch the outbox. */
export const notifyLocalChange = changed

async function enqueue(entity: EntityName, id: string, op: 'upsert' | 'delete', hlc: string, data?: Habit | Entry) {
  await db.outbox.where('[entity+id]').equals([entity, id]).delete()
  await db.outbox.add({ entity, id, op, hlc, data })
}

export async function saveHabit(input: Habit): Promise<void> {
  // Callers may pass a stored record; never sync its bookkeeping fields.
  const { hlc: _h, deleted: _d, ...habit } = input as Habit & { hlc?: string; deleted?: number }
  const hlc = nextHLC()
  await db.transaction('rw', db.habits, db.outbox, async () => {
    await db.habits.put({ ...habit, hlc, deleted: 0 })
    await enqueue('habit', habit.id, 'upsert', hlc, habit)
  })
  changed()
}

export async function deleteHabit(id: string): Promise<void> {
  const hlc = nextHLC()
  await db.transaction('rw', db.habits, db.outbox, async () => {
    const h = await db.habits.get(id)
    if (h) await db.habits.put({ ...h, hlc, deleted: 1 })
    await enqueue('habit', id, 'delete', hlc)
  })
  changed()
}

/**
 * The day to archive a habit on. The archive day is the last tracked day, so
 * archiving something still open today as of today would record a miss: use
 * yesterday unless anything was logged today. Quit habits count today as
 * clean until a slip, so they keep it.
 */
export function archiveDayFor(habit: Habit, today: Day, log: HabitLog | undefined): Day {
  if (habit.kind === 'quit' || (log?.get(today)?.count ?? 0) > 0) return today
  return today - 1
}

/** Persist a new order for the given habits (first = top of Today). */
export async function reorderHabits(ordered: readonly Habit[]): Promise<void> {
  const updates = ordered.map((h, i) => ({ h, sortOrder: i + 1 })).filter(({ h, sortOrder }) => h.sortOrder !== sortOrder)
  if (!updates.length) return
  await db.transaction('rw', db.habits, db.outbox, async () => {
    for (const { h, sortOrder } of updates) {
      const { hlc: _h, deleted: _d, ...doc } = h as Habit & { hlc?: string; deleted?: number }
      const next: Habit = { ...doc, sortOrder }
      const hlc = nextHLC()
      await db.habits.put({ ...next, hlc, deleted: 0 })
      await enqueue('habit', next.id, 'upsert', hlc, next)
    }
  })
  changed()
}

export async function archiveHabit(habit: Habit, on: Day | null): Promise<void> {
  const next = { ...habit }
  if (on === null) delete next.archivedOn
  else next.archivedOn = formatDay(on)
  await saveHabit(next)
}

export function newHabit(partial: Partial<Habit> & Pick<Habit, 'name'>, sortOrder: number): Habit {
  return {
    id: uuidv7(),
    kind: 'build',
    measure: 'check',
    target: 1,
    schedule: { type: 'daily' },
    startDate: formatDay(localDay()),
    sortOrder,
    ...partial,
  }
}

async function liveEntries(habitId: string, date: string): Promise<LocalEntry[]> {
  return (await db.entries.where('[habitId+date]').equals([habitId, date]).toArray()).filter((e) => !e.deleted)
}

async function putEntry(entry: Entry): Promise<void> {
  const hlc = nextHLC()
  await db.transaction('rw', db.entries, db.outbox, async () => {
    await db.entries.put({ ...entry, hlc, deleted: 0 })
    await enqueue('entry', entry.id, 'upsert', hlc, entry)
  })
}

async function removeEntries(rows: LocalEntry[]): Promise<void> {
  if (!rows.length) return
  await db.transaction('rw', db.entries, db.outbox, async () => {
    for (const r of rows) {
      const hlc = nextHLC()
      await db.entries.put({ ...r, hlc, deleted: 1 })
      await enqueue('entry', r.id, 'delete', hlc)
    }
  })
}

function stamp(day: Day): Pick<Entry, 'timeOfDay'> {
  // Only live check-ins carry a time of day; backfills would skew insights.
  return day === localDay() ? { timeOfDay: localMinute() } : {}
}

/** Toggle a yes/no habit (or one flexible-goal hit) for a day. */
export async function toggleDone(habit: Habit, day: Day): Promise<void> {
  const date = formatDay(day)
  const rows = await liveEntries(habit.id, date)
  const value = rows.filter((r) => !r.skipped).reduce((s, r) => s + r.value, 0)
  if (value >= habit.target && habit.target > 0) {
    // Undo the check-in but keep any note written that day.
    await removeEntries(rows.filter((r) => !r.note))
    for (const r of rows.filter((r) => r.note && r.value !== 0)) await putEntry({ ...plain(r), value: 0 })
  } else {
    await removeEntries(rows.filter((r) => r.skipped))
    await putEntry({ id: uuidv7(), habitId: habit.id, date, value: habit.target > 0 ? habit.target - value : 1, ...stamp(day) })
  }
  changed()
}

/**
 * Add (or subtract) an amount for quantitative habits and slips. The device
 * keeps one running entry per habit and day; other devices' entries sum in.
 */
export async function addAmount(habit: Habit, day: Day, delta: number): Promise<void> {
  const date = formatDay(day)
  const rows = await liveEntries(habit.id, date)
  const mine = rows.filter((r) => !r.skipped).sort((a, b) => (a.hlc < b.hlc ? 1 : -1))[0]
  if (delta < 0) {
    if (!mine) return
    const value = Math.max(0, mine.value + delta)
    if (value === 0 && !mine.note) await removeEntries([mine])
    else await putEntry({ ...plain(mine), value })
  } else if (mine) {
    await putEntry({ ...plain(mine), value: mine.value + delta, ...stamp(day) })
  } else {
    await removeEntries(rows.filter((r) => r.skipped))
    await putEntry({ id: uuidv7(), habitId: habit.id, date, value: delta, ...stamp(day) })
  }
  changed()
}

/** Mark or clear an intentional rest day. Rest days protect streaks. */
export async function setRestDay(habit: Habit, day: Day, rest: boolean): Promise<void> {
  const date = formatDay(day)
  const rows = await liveEntries(habit.id, date)
  const skips = rows.filter((r) => r.skipped)
  if (rest && !skips.length) await putEntry({ id: uuidv7(), habitId: habit.id, date, value: 0, skipped: true })
  if (!rest) await removeEntries(skips)
  changed()
}

/** Attach a note to a day, creating a zero-value entry when needed. */
export async function setNote(habit: Habit, day: Day, note: string): Promise<void> {
  const date = formatDay(day)
  const rows = await liveEntries(habit.id, date)
  const target = rows.sort((a, b) => (a.hlc < b.hlc ? 1 : -1))[0]
  const text = note.trim()
  if (target) await putEntry({ ...plain(target), note: text || undefined })
  else if (text) await putEntry({ id: uuidv7(), habitId: habit.id, date, value: 0, note: text })
  changed()
}

/**
 * Write records restored from a backup file. Each one gets a fresh clock and
 * is queued for sync; importing the same file twice changes nothing more.
 */
export async function importRecords(habits: readonly Habit[], entries: readonly Entry[]): Promise<void> {
  await db.transaction('rw', db.habits, db.entries, db.outbox, async () => {
    for (const habit of habits) {
      const hlc = nextHLC()
      await db.habits.put({ ...habit, hlc, deleted: 0 })
      await enqueue('habit', habit.id, 'upsert', hlc, habit)
    }
    for (const entry of entries) {
      const hlc = nextHLC()
      await db.entries.put({ ...entry, hlc, deleted: 0 })
      await enqueue('entry', entry.id, 'upsert', hlc, entry)
    }
  })
  changed()
}

/** Wipe local data (used on sign-out). The device id is kept. */
export async function clearLocalData(): Promise<void> {
  await db.transaction('rw', [db.habits, db.entries, db.outbox, db.kv], async () => {
    // Whether this deployment has a server does not depend on who is signed in.
    const server = await db.kv.get('server')
    await Promise.all([db.habits.clear(), db.entries.clear(), db.outbox.clear(), db.kv.clear()])
    if (server) await db.kv.put(server)
  })
  changed()
}
