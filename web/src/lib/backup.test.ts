import { describe, expect, it } from 'vitest'
import type { Entry, Habit } from '../engine/types'
import { BackupError, EXPORT_FORMAT, parseBackup, readEntry, readHabit } from './backup'
import { generateDemo } from './demo'

const H = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'
const H2 = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c'
const E = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a6a'

const habit: Habit = {
  id: H,
  name: 'Read',
  emoji: '📚',
  kind: 'build',
  measure: 'count',
  target: 10,
  unit: 'pages',
  schedule: { type: 'weekdays', days: [1, 3, 5] },
  startDate: '2026-11-01',
  reminders: ['08:00', '21:30'],
  sortOrder: 1,
}
const entry: Entry = { id: E, habitId: H, date: '2026-12-01', value: 12, note: 'Great chapter', timeOfDay: 1260 }

const file = (habits: unknown[], entries: unknown[]) => JSON.stringify({ format: EXPORT_FORMAT, exportedAt: '2026-12-09T10:00:00.000Z', habits, entries })

describe('backups', () => {
  it('round-trips records unchanged', () => {
    const out = parseBackup(file([habit], [entry]))
    expect(out).toEqual({ habits: [habit], entries: [entry], skipped: 0 })
  })

  it('round-trips a realistic data set', () => {
    const demo = generateDemo(20_431)
    const out = parseBackup(file(demo.habits, demo.entries))
    expect(out.skipped).toBe(0)
    expect(out.habits).toEqual(demo.habits)
    expect(out.entries).toHaveLength(demo.entries.length)
  })

  it('rejects files that are not backups', () => {
    expect(() => parseBackup('not json')).toThrow(BackupError)
    expect(() => parseBackup('{"habits":[],"entries":[]}')).toThrow(BackupError)
    expect(() => parseBackup(file([], []))).toThrow('no habits')
  })

  it('leaves out damaged records and entries of unknown habits', () => {
    const out = parseBackup(
      file(
        [habit, { ...habit, id: 'nope' }, { ...habit, id: H2, kind: 'quit', schedule: { type: 'weekly', times: 3 } }],
        [entry, { ...entry, id: H2, habitId: H2 }, { ...entry, id: H2, date: '2026-02-30' }],
      ),
    )
    expect(out.habits).toEqual([habit])
    expect(out.entries).toEqual([entry])
    expect(out.skipped).toBe(4)
  })

  it('accepts entries for habits already on the device', () => {
    const out = parseBackup(file([], [entry]), new Set([H]))
    expect(out.entries).toEqual([entry])
  })

  it('applies the server rules', () => {
    expect(readHabit({ ...habit, id: H.toUpperCase(), name: '  Read  ' })).toMatchObject({ id: H, name: 'Read' })
    expect(readHabit({ ...habit, name: '' })).toBeNull()
    expect(readHabit({ ...habit, name: 'x'.repeat(81) })).toBeNull()
    expect(readHabit({ ...habit, target: 0 })).toBeNull()
    expect(readHabit({ ...habit, kind: 'quit', measure: 'check', target: 0, schedule: { type: 'daily' } })).not.toBeNull()
    expect(readHabit({ ...habit, reminders: ['08:00', '08:00'] })).toBeNull()
    expect(readHabit({ ...habit, reminders: ['8:00'] })).toBeNull()
    expect(readHabit({ ...habit, stackAfter: H })).toBeNull()
    expect(readHabit({ ...habit, schedule: { type: 'interval', every: 1 } })).toBeNull()
    expect(readHabit({ ...habit, emoji: '🙂'.repeat(9) })).toBeNull()
    expect(readHabit({ ...habit, startDate: '1999-12-31' })).toBeNull()
    expect(readEntry({ ...entry, value: -1 })).toBeNull()
    expect(readEntry({ ...entry, timeOfDay: 1440 })).toBeNull()
    expect(readEntry({ ...entry, skipped: 'yes' })).toBeNull()
  })
})
