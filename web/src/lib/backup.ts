// Backups: everything as one JSON file that restores on any device, and
// check-ins as CSV for spreadsheets. Same JSON shape as GET /v1/export.
import { db, getKV, plain } from '../db/db'
import { addMissing } from '../db/repo'
import { type Day, formatDay } from '../engine/date'
import { buildLogs, statusOn } from '../engine/evaluate'
import type { Entry, Habit, Mood } from '../engine/types'
import { parseEntry, parseHabit, parseMood } from '../engine/validate'
import { android } from '../native/android'

const FORMAT = 'accretion-export/v1'

interface Backup {
  format: string
  exportedAt: string
  user?: { id: string }
  habits: Habit[]
  entries: Entry[]
  moods: Mood[]
}

export async function createBackup(now = new Date()): Promise<Backup> {
  const live = async <T extends { hlc: string; deleted: 0 | 1 }>(rows: Promise<T[]>) => (await rows).map(plain)
  const user = await getKV<{ id: string }>('user')
  return {
    format: FORMAT,
    exportedAt: now.toISOString(),
    ...(user ? { user: { id: user.id } } : {}),
    habits: (await live(db.habits.where('deleted').equals(0).toArray())) as Habit[],
    entries: (await live(db.entries.where('deleted').equals(0).toArray())) as Entry[],
    moods: (await live(db.moods.where('deleted').equals(0).toArray())) as Mood[],
  }
}

export interface RestoreResult {
  habits: number
  entries: number
  moods: number
  /** Records in the file that were already on this device. */
  known: number
  /** Records in the file that couldn't be read. */
  unreadable: number
}

/** Adds what the backup has and this device doesn't. Never overwrites what is here. */
export async function restoreBackup(json: string): Promise<RestoreResult> {
  let file: Partial<Backup>
  try {
    file = JSON.parse(json)
  } catch {
    throw new Error('That file isn’t a backup: it could not be read as JSON.')
  }
  if (typeof file !== 'object' || file === null || !String(file.format).startsWith('accretion-export/')) {
    throw new Error('That file isn’t an Accretion backup.')
  }
  if (file.format !== FORMAT) throw new Error('That backup was made by a newer version of Accretion. Update the app and try again.')

  let unreadable = 0
  const read = <T>(list: unknown, parse: (x: unknown) => T | null): T[] => {
    if (!Array.isArray(list)) return []
    const out = list.map(parse).filter((x) => x !== null)
    unreadable += list.length - out.length
    return out
  }
  let habits = read(file.habits, parseHabit)
  let entries = read(file.entries, parseEntry)
  let moods = read(file.moods, parseMood)

  // Ids belong to the account that created them, and the server refuses them
  // from anyone else. Moving to another account gives each record a new id,
  // derived from the old one so that restoring twice still adds nothing twice.
  const me = await getKV<{ id: string }>('user')
  if (me && file.user?.id && file.user.id !== me.id) {
    const move = (id: string) => derivedId(`${me.id}:${id}`)
    habits = habits.map((h) => ({ ...h, id: move(h.id), ...(h.stackAfter ? { stackAfter: move(h.stackAfter) } : {}) }))
    entries = entries.map((e) => ({ ...e, id: move(e.id), habitId: move(e.habitId) }))
    moods = moods.map((m) => ({ ...m, id: move(m.id) }))
  }

  // An entry needs its habit, either in the file or already here.
  const ids = new Set([...habits.map((h) => h.id), ...((await db.habits.toCollection().primaryKeys()) as string[])])
  const orphans = entries.filter((e) => !ids.has(e.habitId)).length
  entries = entries.filter((e) => ids.has(e.habitId))
  // One mood per day: a day that is already rated here keeps its rating.
  const rated = new Set((await db.moods.where('deleted').equals(0).toArray()).map((m) => m.date))
  const newMoods = moods.filter((m) => !rated.has(m.date))

  const added = await addMissing({ habits, entries, moods: newMoods })
  const total = habits.length + entries.length + moods.length
  return { ...added, known: total - added.habits - added.entries - added.moods, unreadable: unreadable + orphans }
}

/** A stable UUID (version 8) for a seed, using the cyrb128 hash. Not for security. */
export function derivedId(seed: string): string {
  let [a, b, c, d] = [1779033703, 3144134277, 1013904242, 2773480762]
  for (let i = 0; i < seed.length; i++) {
    const k = seed.charCodeAt(i)
    a = b ^ Math.imul(a ^ k, 597399067)
    b = c ^ Math.imul(b ^ k, 2869860233)
    c = d ^ Math.imul(c ^ k, 951274213)
    d = a ^ Math.imul(d ^ k, 2716044179)
  }
  a = Math.imul(c ^ (a >>> 18), 597399067)
  b = Math.imul(d ^ (b >>> 22), 2869860233)
  c = Math.imul(a ^ (c >>> 17), 951274213)
  d = Math.imul(b ^ (d >>> 19), 2716044179)
  a ^= b ^ c ^ d
  const hex = [a, b ^ a, c ^ a, d ^ a].map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('')
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20)}`
}

const cell = (v: string | number) => (/[",\n\r]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : String(v))

const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

/** One row per habit and day with anything logged, oldest first. */
export function toCSV(habits: readonly Habit[], entries: readonly Entry[], moods: readonly Mood[], today: Day): string {
  const logs = buildLogs(entries)
  const mood = new Map(moods.map((m) => [m.date, m]))
  const extras = new Map<string, { notes: string[]; at?: number }>()
  for (const e of entries) {
    const key = `${e.habitId} ${e.date}`
    const x = extras.get(key) ?? { notes: [] }
    if (e.note) x.notes.push(e.note)
    if (e.timeOfDay !== undefined) x.at = Math.max(x.at ?? 0, e.timeOfDay)
    extras.set(key, x)
  }
  const rows = habits.flatMap((h) =>
    [...(logs.get(h.id) ?? [])].map(([day, agg]) => {
      const date = formatDay(day)
      const x = extras.get(`${h.id} ${date}`)!
      const m = mood.get(date)
      return [date, h.name, agg.value, h.measure === 'check' ? '' : (h.unit ?? ''), statusOn(h, day, today, logs.get(h.id)).replace('_', ' '), x.at === undefined ? '' : clock(x.at), x.notes.join(' / '), m?.mood ?? '', m?.energy ?? '']
    }),
  )
  rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  return [['date', 'habit', 'value', 'unit', 'status', 'time', 'note', 'mood', 'energy'], ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'
}

/** Hands a file to the person: the browser's own download, or Android's question where to put it. */
export function download(name: string, type: string, content: string): void {
  if (android) return android.save(name, type, content)
  const url = URL.createObjectURL(new Blob([content], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export const backupName = (day: Day, ext: string) => `accretion-${formatDay(day)}.${ext}`

