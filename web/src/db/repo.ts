// Local-first writes. Every change lands in IndexedDB immediately (the UI
// reads only from there) and is queued in the outbox for the sync engine.
// Repeated edits to one record before a sync collapse into a single outbox
// item, because last-writer-wins only ever needs the newest version.
import type { Table } from 'dexie'
import { type Day, formatDay, localDay, localMinute } from '../engine/date'
import type { Entry, Habit, Mood } from '../engine/types'
import { nextHLC, uuidv7 } from './clock'
import { type Docs, type EntityName, type LocalEntry, type SyncMeta, db, plain, tableOf } from './db'

type Listener = () => void
const listeners = new Set<Listener>()

/** The sync engine subscribes to learn that the outbox has work. */
export function onLocalChange(fn: Listener): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/**
 * Runs a read-modify-write as one transaction. IndexedDB queues transactions
 * on the same stores, so two quick taps can't both start from the old value.
 */
async function write<T>(fn: () => Promise<T>, more: Table[] = []): Promise<T> {
  // Dexie follows native awaits only when the function it is given is async itself.
  const out = await db.transaction('rw', [db.habits, db.entries, db.moods, db.outbox, ...more], async () => fn())
  for (const l of listeners) l()
  return out
}

async function enqueue(entity: EntityName, id: string, op: 'upsert' | 'delete', hlc: string, data?: Docs[EntityName]) {
  await db.outbox.where('[entity+id]').equals([entity, id]).delete()
  await db.outbox.add({ entity, id, op, hlc, data })
}

async function put<E extends EntityName>(entity: E, input: Docs[E]): Promise<void> {
  // Callers may pass a stored record; never sync its bookkeeping fields.
  const doc = plain(input as Docs[E] & SyncMeta) as unknown as Docs[E]
  const hlc = nextHLC()
  await tableOf(entity).put({ ...doc, hlc, deleted: 0 })
  await enqueue(entity, doc.id, 'upsert', hlc, doc)
}

async function remove(entity: EntityName, id: string): Promise<void> {
  const hlc = nextHLC()
  const table = tableOf(entity)
  const row = await table.get(id)
  if (row) await table.put({ ...row, hlc, deleted: 1 })
  await enqueue(entity, id, 'delete', hlc)
}

const newestFirst = (a: SyncMeta, b: SyncMeta) => (a.hlc < b.hlc ? 1 : -1)

// --- habits -------------------------------------------------------------------

export function saveHabit(habit: Habit): Promise<void> {
  return write(() => put('habit', habit))
}

export function deleteHabit(id: string): Promise<void> {
  return write(() => remove('habit', id))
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

/** The sort key of a new habit: right after the one it follows, or at the end. */
export function sortKey(habits: readonly Habit[], after?: string): number {
  const keys = habits.map((h) => h.sortOrder)
  const anchor = habits.find((h) => h.id === after)?.sortOrder
  const next = anchor === undefined ? Infinity : Math.min(...keys.filter((k) => k > anchor))
  return next === Infinity ? Math.max(0, ...keys) + 1 : (anchor! + next) / 2
}

/**
 * Moves a habit to `index` in `order` by giving it a sort key between its new
 * neighbours. Only that habit is written, so two devices rearranging different
 * habits don't undo each other.
 */
export function moveHabit(order: readonly Habit[], id: string, index: number, patch: Partial<Pick<Habit, 'daypart'>> = {}): Promise<void> {
  const moved = order.find((h) => h.id === id)
  if (!moved) return Promise.resolve()
  const rest = order.filter((h) => h.id !== id)
  const before = rest[index - 1]?.sortOrder
  const after = rest[index]?.sortOrder
  const key = before === undefined ? (after ?? 1) - 1 : after === undefined ? before + 1 : (before + after) / 2
  const fits = (before === undefined || key > before) && (after === undefined || key < after)
  return write(async () => {
    if (fits) {
      await put('habit', { ...moved, ...patch, sortOrder: key })
      return
    }
    // No room left between the neighbours: number the whole list afresh.
    const next = [...rest.slice(0, index), { ...moved, ...patch }, ...rest.slice(index)]
    for (const [i, h] of next.entries()) await put('habit', { ...h, sortOrder: i + 1 })
  })
}

// --- entries ------------------------------------------------------------------

async function liveEntries(habitId: string, day: Day): Promise<LocalEntry[]> {
  const rows = await db.entries.where('[habitId+date]').equals([habitId, formatDay(day)]).toArray()
  return rows.filter((e) => !e.deleted).sort(newestFirst)
}

/** Only live check-ins carry a time of day; backfills would skew insights. */
type Stamp = Pick<Entry, 'timeOfDay'>
const stamp = (day: Day): Stamp => (day === localDay() ? { timeOfDay: localMinute() } : {})

const fresh = (habit: Habit, day: Day, rest: Partial<Entry>): Entry => ({ id: uuidv7(), habitId: habit.id, date: formatDay(day), value: 0, ...rest })

/** Takes a row's value (or rest mark) away, but keeps the note written on it. */
async function empty(row: LocalEntry): Promise<void> {
  if (!row.note) return remove('entry', row.id)
  const { skipped: _s, ...doc } = plain(row)
  await put('entry', { ...doc, value: 0 })
}

const total = (rows: LocalEntry[]) => rows.reduce((s, r) => s + (r.skipped ? 0 : r.value), 0)

// The changes a day can go through. Each needs a transaction around it.
const change = {
  /**
   * Adds an amount, or takes it away. The device keeps one running entry per
   * habit and day; entries from other devices sum in, and give way when this
   * one has nothing left to take.
   */
  async add(habit: Habit, day: Day, delta: number, at: Stamp = stamp(day)): Promise<void> {
    const rows = await liveEntries(habit.id, day)
    if (delta < 0) {
      let left = -delta
      for (const r of rows) {
        if (r.skipped || r.value <= 0 || left <= 0) continue
        if (r.value > left) await put('entry', { ...plain(r), value: r.value - left })
        else await empty(r)
        left -= r.value
      }
      return
    }
    for (const r of rows) if (r.skipped) await empty(r)
    const mine = rows.find((r) => !r.skipped)
    await put('entry', mine ? { ...plain(mine), value: mine.value + delta, ...at } : fresh(habit, day, { value: delta, ...at }))
  },

  /** Brings a day up to an amount. A day that is there already stays as it is. */
  async reach(habit: Habit, day: Day, amount: number, at: Stamp = stamp(day)): Promise<void> {
    const value = total(await liveEntries(habit.id, day))
    if (value < amount) await change.add(habit, day, amount - value, at)
  },

  /** Back to an empty day. */
  async clear(habit: Habit, day: Day): Promise<void> {
    for (const r of await liveEntries(habit.id, day)) await empty(r)
  },

  /** Marks or clears an intentional rest day. Rest days protect streaks. */
  async rest(habit: Habit, day: Day, on: boolean): Promise<void> {
    const skips = (await liveEntries(habit.id, day)).filter((r) => r.skipped)
    if (on && !skips.length) await put('entry', fresh(habit, day, { skipped: true }))
    if (!on) for (const r of skips) await empty(r)
  },

  /** Records how a day felt. Fields left out of `patch` keep their value. */
  async mood(day: Day, patch: Partial<Pick<Mood, 'mood' | 'energy' | 'note'>>): Promise<void> {
    const date = formatDay(day)
    const [keep, ...others] = (await db.moods.where('date').equals(date).toArray()).filter((m) => !m.deleted).sort(newestFirst)
    const next = { id: uuidv7(), date, ...(keep ? plain(keep) : {}), ...patch }
    if (next.mood === undefined) return // energy or a note alone is not a check-in
    if (!next.energy) delete next.energy
    if (!next.note?.trim()) delete next.note
    // Two devices may each have rated the day offline: settle on one record.
    for (const m of others) await remove('mood', m.id)
    await put('mood', next as Mood)
  },
}

export type Change = typeof change

/**
 * Several changes in one step, with room to note something in `kv` beside
 * them: either all of it happens or none of it does.
 */
export const together = <T>(fn: (c: Change) => Promise<T>): Promise<T> => write(() => fn(change), [db.kv])

/** Toggle a yes/no habit (or one flexible-goal hit) for a day. */
export function toggleDone(habit: Habit, day: Day): Promise<void> {
  return write(async () => {
    const target = habit.target || 1
    const value = total(await liveEntries(habit.id, day))
    if (value >= target) await change.clear(habit, day)
    else await change.reach(habit, day, target)
  })
}

export const addAmount = (habit: Habit, day: Day, delta: number): Promise<void> => write(() => change.add(habit, day, delta))

/** Make a day's total exactly `value`, folding every device's entries into one. */
export function setAmount(habit: Habit, day: Day, value: number): Promise<void> {
  return write(async () => {
    const rows = await liveEntries(habit.id, day)
    const [keep, ...others] = rows.filter((r) => !r.skipped)
    const before = rows.reduce((s, r) => s + r.value, 0)
    for (const r of others) await empty(r)
    if (value > 0) for (const r of rows.filter((r) => r.skipped)) await empty(r)
    if (value <= 0) {
      if (keep) await empty(keep)
      return
    }
    await put('entry', { ...(keep ? plain(keep) : fresh(habit, day, {})), value, ...(value > before ? stamp(day) : {}) })
  })
}

export const setRestDay = (habit: Habit, day: Day, rest: boolean): Promise<void> => write(() => change.rest(habit, day, rest))

/** Attach a note to a day, creating a zero-value entry when needed. */
export function setNote(habit: Habit, day: Day, note: string): Promise<void> {
  return write(async () => {
    const rows = await liveEntries(habit.id, day)
    const text = note.trim()
    // The day has one note: write it on the row that has one, else the newest.
    const row = rows.find((r) => r.note) ?? rows[0]
    if (!row) {
      if (text) await put('entry', fresh(habit, day, { note: text }))
      return
    }
    const { note: _n, ...doc } = plain(row)
    if (!text && !doc.value && !doc.skipped) await remove('entry', row.id)
    else await put('entry', text ? { ...doc, note: text } : doc)
  })
}

/** Remembers a habit's day; the returned function puts it back as it was. */
export async function captureDay(habit: Habit, day: Day): Promise<() => Promise<void>> {
  const before = await liveEntries(habit.id, day)
  return () =>
    write(async () => {
      const kept = new Set(before.map((r) => r.id))
      for (const r of await liveEntries(habit.id, day)) if (!kept.has(r.id)) await remove('entry', r.id)
      for (const r of before) await put('entry', plain(r))
    })
}

// --- moods --------------------------------------------------------------------

export const setMood = (day: Day, patch: Partial<Pick<Mood, 'mood' | 'energy' | 'note'>>): Promise<void> => write(() => change.mood(day, patch))

export function clearMood(day: Day): Promise<void> {
  return write(async () => {
    for (const m of await db.moods.where('date').equals(formatDay(day)).toArray()) if (!m.deleted) await remove('mood', m.id)
  })
}

// --- everything ---------------------------------------------------------------

/** Adds documents that aren't here (or were deleted), as fresh writes. Used by backup restore. */
export function addMissing(docs: { habits: Habit[]; entries: Entry[]; moods: Mood[] }): Promise<{ habits: number; entries: number; moods: number }> {
  return write(async () => {
    const add = async <E extends EntityName>(entity: E, list: Docs[E][]) => {
      const table = tableOf(entity)
      const here = await table.bulkGet(list.map((d) => d.id))
      const missing = list.filter((_, i) => !here[i] || here[i].deleted)
      const rows = missing.map((doc) => ({ ...doc, hlc: nextHLC(), deleted: 0 as const }))
      await table.bulkPut(rows)
      await db.outbox.where('[entity+id]').anyOf(missing.map((d) => [entity, d.id])).delete()
      await db.outbox.bulkAdd(rows.map((r, i) => ({ entity, id: r.id, op: 'upsert' as const, hlc: r.hlc, data: missing[i] })))
      return missing.length
    }
    // Habits first: the server only accepts entries for habits it has.
    return { habits: await add('habit', docs.habits), entries: await add('entry', docs.entries), moods: await add('mood', docs.moods) }
  })
}

/** Wipe local data (used on sign-out). The device id is kept. */
export async function clearLocalData(): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
    await Promise.all(db.tables.map((t) => t.clear()))
  })
  for (const l of listeners) l()
}
