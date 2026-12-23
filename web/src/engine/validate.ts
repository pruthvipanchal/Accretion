// Checks documents that come from outside the app, such as a backup file.
// Same limits as Normalize and Validate in backend/internal/domain, so
// anything accepted here will also sync.
import { parseDay } from './date'
import type { Daypart, Entry, Habit, Mood, Schedule } from './types'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

type Raw = Record<string, unknown>

/** Thrown inside a parser and caught at its edge, so each check stays one line. */
class Invalid extends Error {}

function check(ok: unknown): asserts ok {
  if (!ok) throw new Invalid()
}

function guard<T>(parse: (x: Raw) => T): (x: unknown) => T | null {
  return (x) => {
    if (typeof x !== 'object' || x === null || Array.isArray(x)) return null
    try {
      return parse(x as Raw)
    } catch (e) {
      if (e instanceof Invalid) return null
      throw e
    }
  }
}

function id(v: unknown): string {
  check(typeof v === 'string')
  const s = v.trim().toLowerCase()
  check(UUID.test(s))
  return s
}

function text(v: unknown, max: number): string {
  if (v === undefined || v === null) return ''
  check(typeof v === 'string')
  const s = v.trim()
  check([...s].length <= max)
  return s
}

function number(v: unknown, min: number, max: number): number {
  check(typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max)
  return v
}

function whole(v: unknown, min: number, max: number): number {
  const n = number(v, min, max)
  check(Number.isInteger(n))
  return n
}

function date(v: unknown): string {
  check(typeof v === 'string' && v >= '2000-01-01' && v <= '2100-12-31')
  try {
    parseDay(v)
  } catch {
    throw new Invalid()
  }
  return v
}

function oneOf<T extends string>(v: unknown, ...options: T[]): T {
  check(options.includes(v as T))
  return v as T
}

function schedule(v: unknown): Schedule {
  check(typeof v === 'object' && v !== null)
  const s = v as Raw
  const type = oneOf(s.type, 'daily', 'weekdays', 'interval', 'weekly', 'monthly')
  if (type === 'weekdays') {
    check(Array.isArray(s.days) && s.days.length > 0)
    const days = s.days.map((d) => whole(d, 0, 6)).sort((a, b) => a - b)
    check(new Set(days).size === days.length)
    return { type, days }
  }
  if (type === 'interval') return { type, every: whole(s.every, 2, 365) }
  if (type === 'weekly') return { type, times: whole(s.times, 1, 7) }
  if (type === 'monthly') return { type, times: whole(s.times, 1, 31) }
  return { type }
}

/** Leaves out keys whose value is empty, the way the server's JSON does. */
function compact<T extends object>(doc: T): T {
  return Object.fromEntries(Object.entries(doc).filter(([, v]) => v !== undefined && v !== '' && v !== false && !(Array.isArray(v) && !v.length))) as T
}

export const parseHabit = guard((x): Habit => {
  const kind = oneOf(x.kind ?? 'build', 'build', 'quit')
  const measure = oneOf(x.measure ?? 'check', 'check', 'count', 'duration')
  const name = text(x.name, 80)
  check(name)
  const plan = schedule(x.schedule)
  check(kind === 'build' || (plan.type !== 'weekly' && plan.type !== 'monthly'))
  const target = measure === 'check' ? (kind === 'build' ? 1 : 0) : number(x.target, 0, 100_000)
  check(kind === 'quit' || target > 0)
  const color = text(x.color, 7)
  check(!color || /^#[0-9a-f]{6}$/i.test(color))
  const emoji = text(x.emoji, 32)
  check(new TextEncoder().encode(emoji).length <= 32)
  const reminders = (x.reminders ?? []) as unknown[]
  check(Array.isArray(reminders) && reminders.length <= 6 && new Set(reminders).size === reminders.length)
  for (const r of reminders) check(typeof r === 'string' && TIME.test(r))
  const self = id(x.id)
  const stackAfter = x.stackAfter ? id(x.stackAfter) : ''
  check(stackAfter !== self)
  return compact({
    id: self,
    name,
    description: text(x.description, 500),
    emoji,
    color,
    kind,
    measure,
    target,
    unit: measure === 'check' ? '' : text(x.unit, 24),
    schedule: plan,
    daypart: x.daypart ? oneOf<Daypart>(x.daypart, 'morning', 'afternoon', 'evening') : undefined,
    startDate: date(x.startDate),
    archivedOn: x.archivedOn ? date(x.archivedOn) : undefined,
    reminders: reminders as string[],
    stackAfter,
    sortOrder: number(x.sortOrder ?? 0, -Number.MAX_VALUE, Number.MAX_VALUE),
  })
})

export const parseEntry = guard((x): Entry => {
  const at = x.timeOfDay ?? undefined
  return compact({
    id: id(x.id),
    habitId: id(x.habitId),
    date: date(x.date),
    value: number(x.value, 0, 1_000_000),
    skipped: x.skipped === true,
    note: text(x.note, 2000),
    timeOfDay: at === undefined ? undefined : whole(at, 0, 1439),
  })
})

export const parseMood = guard((x): Mood =>
  compact({
    id: id(x.id),
    date: date(x.date),
    mood: whole(x.mood, 1, 5),
    energy: x.energy ? whole(x.energy, 1, 5) : undefined,
    note: text(x.note, 2000),
  }),
)
