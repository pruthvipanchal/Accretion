// "Explore with sample data": twelve weeks of realistic history so a new
// visitor can see streaks, insights and coaching before logging anything.
//
// The data is generated deterministically from the day and a seed, written
// straight to IndexedDB and never queued for sync. Its habit ids are kept in
// KV so "Start fresh" removes exactly the sample, plus any edits made to it,
// and leaves habits the user created themselves.
import { nextHLC } from '../db/clock'
import { type LocalEntry, type LocalHabit, db, getKV } from '../db/db'
import { notifyLocalChange, saveHabit } from '../db/repo'
import { type Day, formatDay, weekday } from '../engine/date'
import type { Entry, Habit } from '../engine/types'

export const DEMO_KEY = 'demo'

export interface DemoState {
  habitIds: string[]
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A well-formed UUIDv7 whose random bits come from the seeded generator. */
function seededUuidV7(ms: number, rand: () => number): string {
  const b = new Uint8Array(16)
  for (let i = 0; i < 16; i++) b[i] = Math.floor(rand() * 256)
  const t = BigInt(Math.max(0, Math.floor(ms)))
  for (let i = 0; i < 6; i++) b[i] = Number((t >> BigInt(8 * (5 - i))) & 0xffn)
  b[6] = 0x70 | (b[6] & 0x0f)
  b[8] = 0x80 | (b[8] & 0x3f)
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

const minutes = (h: number, m = 0) => h * 60 + m

/** Sample habits and entries, relative to `today`. Pure and deterministic. */
export function generateDemo(today: Day, seed = 1209): { habits: Habit[]; entries: Entry[] } {
  const rand = mulberry32(seed)
  const chance = (p: number) => rand() < p
  const between = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1))
  const uuid = (d: Day) => seededUuidV7(d * 86_400_000 + between(0, 86_399_999), rand)
  const habits: Habit[] = []
  const entries: Entry[] = []

  const add = (h: Omit<Habit, 'id' | 'sortOrder' | 'startDate'>, startAgo: number): Habit => {
    const start = today - startAgo
    const habit: Habit = { ...h, id: uuid(start), startDate: formatDay(start), sortOrder: habits.length + 1 }
    habits.push(habit)
    return habit
  }
  const log = (h: Habit, d: Day, value: number, extra: Omit<Partial<Entry>, 'id' | 'habitId' | 'date' | 'value'> = {}) => {
    entries.push({ id: uuid(d), habitId: h.id, date: formatDay(d), value, ...extra })
  }

  // Read: a strong evening habit on a 16-day run, still open today.
  const read = add(
    {
      name: 'Read',
      emoji: '📚',
      description: 'Ten pages before bed. Fiction counts.',
      kind: 'build',
      measure: 'count',
      target: 10,
      unit: 'pages',
      schedule: { type: 'daily' },
      reminders: ['21:30'],
    },
    83,
  )
  const readNotes = new Map<Day, string>([
    [today - 4, 'Finished Project Hail Mary. Piranesi is next.'],
    [today - 11, 'Read on the train instead of scrolling.'],
  ])
  for (let d = today - 83; d < today; d++) {
    const at = { timeOfDay: between(minutes(21), minutes(22, 50)) }
    if (d === today - 17) log(read, d, 4, at)
    else if (d > today - 17 || chance(0.86)) log(read, d, between(10, 24), { ...at, ...(readNotes.has(d) ? { note: readNotes.get(d) } : {}) })
    else if (chance(0.4)) log(read, d, between(3, 8), at)
  }

  // Meditate: early mornings, one rest day, done today.
  const meditate = add({ name: 'Meditate', emoji: '🧘', kind: 'build', measure: 'duration', target: 10, unit: 'min', schedule: { type: 'daily' } }, 69)
  const meditated = new Set<Day>()
  for (let d = today - 69; d <= today; d++) {
    const at = { timeOfDay: between(minutes(6), minutes(7, 10)) }
    if (d === today - 21) {
      log(meditate, d, 0, { skipped: true, note: 'Sick day. Resting.' })
      continue
    }
    if (d === today - 6) continue
    if (d === today || d > today - 6 || chance(0.84)) {
      log(meditate, d, d === today ? 12 : between(10, 20), { ...at, ...(d === today - 2 ? { note: 'Calmer before the team review.' } : {}) })
      meditated.add(d)
    } else if (chance(0.3)) log(meditate, d, 5, at)
  }

  // Morning run: three times a week, steady for the last month.
  const run = add({ name: 'Morning run', emoji: '🏃', kind: 'build', measure: 'check', target: 1, schedule: { type: 'weekly', times: 3 } }, 76)
  for (let d = today - 76; d < today; d++) {
    const runDay = weekday(d) === 2 || weekday(d) === 4 || weekday(d) === 6
    if (d >= today - 28 ? runDay : chance(runDay ? 0.8 : 0.08)) log(run, d, 1, { timeOfDay: between(minutes(6, 30), minutes(7, 30)) })
  }

  // Drink water: often short of the goal, three glasses so far today.
  const water = add({ name: 'Drink water', emoji: '💧', kind: 'build', measure: 'count', target: 8, unit: 'glasses', schedule: { type: 'daily' } }, 59)
  for (let d = today - 59; d < today; d++) {
    log(water, d, chance(0.68) ? between(8, 10) : between(3, 7), { timeOfDay: between(minutes(17), minutes(20, 30)) })
  }
  log(water, today, 3, { timeOfDay: minutes(10, 20) })

  // No phone in bed: a quit habit with occasional early slips.
  const phone = add({ name: 'No phone in bed', emoji: '📵', kind: 'quit', measure: 'check', target: 0, schedule: { type: 'daily' } }, 44)
  for (let d = today - 44; d < today - 12; d++) {
    if (chance(0.13)) log(phone, d, 1, { timeOfDay: between(minutes(23), minutes(23, 50)) })
  }

  // Journal: weekdays, stacked after Meditate, and much likelier on the same days.
  const journal = add(
    {
      name: 'Journal',
      emoji: '✍️',
      kind: 'build',
      measure: 'check',
      target: 1,
      schedule: { type: 'weekdays', days: [1, 2, 3, 4, 5] },
      stackAfter: meditate.id,
    },
    48,
  )
  for (let d = today - 48; d <= today; d++) {
    const wd = weekday(d)
    if (wd === 0 || wd === 6) continue
    const p = (meditated.has(d) ? 0.88 : 0.2) - (wd === 1 ? 0.3 : 0)
    if (d === today || chance(p)) log(journal, d, 1, { timeOfDay: between(minutes(7, 10), minutes(7, 40)) })
  }

  return { habits, entries }
}

export async function demoState(): Promise<DemoState | undefined> {
  return getKV<DemoState>(DEMO_KEY)
}

/** Load the sample into an empty device. Nothing is queued for sync. */
export async function loadDemo(today: Day): Promise<void> {
  const { habits, entries } = generateDemo(today)
  await db.transaction('rw', db.habits, db.entries, db.kv, async () => {
    await db.habits.bulkPut(habits.map((h): LocalHabit => ({ ...h, hlc: nextHLC(), deleted: 0 })))
    await db.entries.bulkPut(entries.map((e): LocalEntry => ({ ...e, hlc: nextHLC(), deleted: 0 })))
    await db.kv.put({ key: DEMO_KEY, value: { habitIds: habits.map((h) => h.id) } satisfies DemoState })
  })
}

/** Remove the sample and any queued edits to it. The user's own habits stay. */
export async function clearDemo(): Promise<void> {
  const state = await demoState()
  if (!state) return
  const habitIds = new Set(state.habitIds)
  await db.transaction('rw', [db.habits, db.entries, db.outbox, db.kv], async () => {
    const entryIds = new Set(await db.entries.where('habitId').anyOf(state.habitIds).primaryKeys())
    await db.outbox.filter((o) => (o.entity === 'habit' ? habitIds.has(o.id) : entryIds.has(o.id) || habitIds.has((o.data as Entry | undefined)?.habitId ?? ''))).delete()
    await db.entries.bulkDelete([...entryIds])
    await db.habits.bulkDelete(state.habitIds)
    await db.kv.delete(DEMO_KEY)
  })
  // Habits the user made while exploring may be stacked on a sample one; unhook
  // them through the normal write path so the change also syncs.
  for (const h of await db.habits.toArray()) {
    if (h.deleted || !h.stackAfter || !habitIds.has(h.stackAfter)) continue
    const { stackAfter: _gone, ...rest } = h
    await saveHabit(rest)
  }
  notifyLocalChange()
}
