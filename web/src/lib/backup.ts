// Backups: every habit and check-in on this device as one JSON file, and the
// way back in. With no server this is also how data moves between devices.
import { db, getKV } from '../db/db'
import { importRecords } from '../db/repo'
import { parseDay } from '../engine/date'
import type { Entry, Habit, Schedule } from '../engine/types'
import { DEMO_KEY, type DemoState } from './demo'

export const EXPORT_FORMAT = 'accretion-export/v1'

export interface Backup {
  format: typeof EXPORT_FORMAT
  exportedAt: string
  habits: Habit[]
  entries: Entry[]
}

/** Everything on this device except sample data. */
export async function buildBackup(now = new Date()): Promise<Backup> {
  const demo = new Set((await getKV<DemoState>(DEMO_KEY))?.habitIds ?? [])
  const habits = (await db.habits.toArray()).filter((h) => !h.deleted && !demo.has(h.id)).map(({ hlc: _h, deleted: _d, ...h }) => h)
  const entries = (await db.entries.toArray()).filter((e) => !e.deleted && !demo.has(e.habitId)).map(({ hlc: _h, deleted: _d, ...e }) => e)
  return { format: EXPORT_FORMAT, exportedAt: now.toISOString(), habits, entries }
}

export async function downloadBackup(): Promise<number> {
  const backup = await buildBackup()
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `accretion-backup-${backup.exportedAt.slice(0, 10)}.json`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  return backup.habits.length
}

// The same rules the server applies (backend/internal/domain), so restored
// records always sync.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/
const COLOR = /^#[0-9a-fA-F]{6}$/

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isInt = (v: unknown): v is number => Number.isInteger(v)
const runes = (s: string) => [...s].length
const optStr = (v: unknown, max: number) => v === undefined || (typeof v === 'string' && runes(v) <= max)

function isDay(v: unknown): v is string {
  if (typeof v !== 'string' || v < '2000-01-01' || v > '2100-12-31') return false
  try {
    parseDay(v)
    return true
  } catch {
    return false
  }
}

function id(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const s = v.trim().toLowerCase()
  return UUID.test(s) ? s : null
}

function schedule(v: unknown): Schedule | null {
  if (!isObj(v)) return null
  switch (v.type) {
    case 'daily':
      return { type: 'daily' }
    case 'weekdays': {
      const days = v.days
      if (!Array.isArray(days) || !days.length || days.length > 7) return null
      if (!days.every((d) => isInt(d) && d >= 0 && d <= 6) || new Set(days).size !== days.length) return null
      return { type: 'weekdays', days: days as number[] }
    }
    case 'interval':
      return isInt(v.every) && v.every >= 2 && v.every <= 365 ? { type: 'interval', every: v.every } : null
    case 'weekly':
      return isInt(v.times) && v.times >= 1 && v.times <= 7 ? { type: 'weekly', times: v.times } : null
    case 'monthly':
      return isInt(v.times) && v.times >= 1 && v.times <= 31 ? { type: 'monthly', times: v.times } : null
  }
  return null
}

export function readHabit(v: unknown): Habit | null {
  if (!isObj(v)) return null
  const hid = id(v.id)
  const name = typeof v.name === 'string' ? v.name.trim() : ''
  const sched = schedule(v.schedule)
  if (!hid || !sched || runes(name) < 1 || runes(name) > 80) return null
  if (v.kind !== 'build' && v.kind !== 'quit') return null
  if (v.measure !== 'check' && v.measure !== 'count' && v.measure !== 'duration') return null
  if (!isNum(v.target) || v.target < 0 || v.target > 100000 || (v.kind === 'build' && v.target <= 0)) return null
  if (v.kind === 'quit' && (sched.type === 'weekly' || sched.type === 'monthly')) return null
  if (!isDay(v.startDate) || (v.archivedOn !== undefined && !isDay(v.archivedOn))) return null
  if (!optStr(v.description, 500) || !optStr(v.unit, 24)) return null
  if (v.emoji !== undefined && (typeof v.emoji !== 'string' || new TextEncoder().encode(v.emoji).length > 32)) return null
  if (v.color !== undefined && (typeof v.color !== 'string' || !COLOR.test(v.color))) return null
  if (!isNum(v.sortOrder)) return null
  const reminders = v.reminders
  if (reminders !== undefined) {
    if (!Array.isArray(reminders) || reminders.length > 6) return null
    if (!reminders.every((r) => typeof r === 'string' && HHMM.test(r)) || new Set(reminders).size !== reminders.length) return null
  }
  const stack = v.stackAfter === undefined || v.stackAfter === '' ? undefined : id(v.stackAfter)
  if (stack === null || stack === hid) return null
  const habit: Habit = { id: hid, name, kind: v.kind, measure: v.measure, target: v.target, schedule: sched, startDate: v.startDate, sortOrder: v.sortOrder }
  if (typeof v.description === 'string' && v.description.trim()) habit.description = v.description.trim()
  if (typeof v.emoji === 'string' && v.emoji) habit.emoji = v.emoji
  if (typeof v.color === 'string') habit.color = v.color
  if (typeof v.unit === 'string' && v.unit.trim()) habit.unit = v.unit.trim()
  if (typeof v.archivedOn === 'string') habit.archivedOn = v.archivedOn
  if (Array.isArray(reminders) && reminders.length) habit.reminders = reminders as string[]
  if (stack) habit.stackAfter = stack
  return habit
}

export function readEntry(v: unknown): Entry | null {
  if (!isObj(v)) return null
  const eid = id(v.id)
  const habitId = id(v.habitId)
  if (!eid || !habitId || !isDay(v.date) || !isNum(v.value) || v.value < 0 || v.value > 1_000_000) return null
  if (!optStr(v.note, 2000)) return null
  if (v.skipped !== undefined && typeof v.skipped !== 'boolean') return null
  if (v.timeOfDay !== undefined && !(isInt(v.timeOfDay) && v.timeOfDay >= 0 && v.timeOfDay <= 1439)) return null
  const entry: Entry = { id: eid, habitId, date: v.date, value: v.value }
  if (v.skipped) entry.skipped = true
  if (typeof v.note === 'string' && v.note.trim()) entry.note = v.note.trim()
  if (isInt(v.timeOfDay)) entry.timeOfDay = v.timeOfDay
  return entry
}

export interface ImportResult {
  habits: number
  entries: number
  /** Records left out because they were damaged or belong to no habit. */
  skipped: number
}

export class BackupError extends Error {}

/** Check a backup file's text and turn it into records, without writing. */
export function parseBackup(text: string, knownHabitIds: ReadonlySet<string> = new Set()): { habits: Habit[]; entries: Entry[]; skipped: number } {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new BackupError('That file is not an Accretion backup.')
  }
  if (!isObj(data) || data.format !== EXPORT_FORMAT || !Array.isArray(data.habits) || !Array.isArray(data.entries)) {
    throw new BackupError('That file is not an Accretion backup.')
  }
  const habits = data.habits.map(readHabit).filter((h): h is Habit => h !== null)
  const ids = new Set([...knownHabitIds, ...habits.map((h) => h.id)])
  const entries = data.entries.map(readEntry).filter((e): e is Entry => e !== null && ids.has(e.habitId))
  const skipped = data.habits.length - habits.length + (data.entries.length - entries.length)
  if (!habits.length && !entries.length) throw new BackupError('That backup has no habits in it.')
  return { habits, entries, skipped }
}

/** Restore a backup file into this device (and the account, once synced). */
export async function importBackup(file: Blob): Promise<ImportResult> {
  const known = new Set((await db.habits.toArray()).filter((h) => !h.deleted).map((h) => h.id))
  const { habits, entries, skipped } = parseBackup(await file.text(), known)
  await importRecords(habits, entries)
  return { habits: habits.length, entries: entries.length, skipped }
}
