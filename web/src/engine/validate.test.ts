/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseEntry, parseHabit, parseMood } from './validate'

const file = JSON.parse(readFileSync(new URL('../../../spec/fixtures/engine.json', import.meta.url), 'utf8')) as {
  cases: { habits: unknown[]; entries: unknown[]; moods?: unknown[] }[]
}

const ID = '11111111-1111-4111-8111-111111111111'
const habit = { id: ID, name: 'Read', kind: 'build', measure: 'check', target: 1, schedule: { type: 'daily' }, startDate: '2026-12-01', sortOrder: 1 }
const entry = { id: ID, habitId: ID, date: '2026-12-01', value: 1 }
const mood = { id: ID, date: '2026-12-01', mood: 3 }

describe('documents from outside', () => {
  it('accepts everything the server writes, unchanged', () => {
    for (const c of file.cases) {
      for (const h of c.habits) expect(parseHabit(h)).toEqual(h)
      for (const e of c.entries) expect(parseEntry(e)).toEqual(e)
      for (const m of c.moods ?? []) expect(parseMood(m)).toEqual(m)
    }
  })

  // The same cases as TestValidation in backend/internal/domain.
  it.each([
    { id: 'nope' },
    { name: '' },
    { name: 'x'.repeat(81) },
    { color: 'red' },
    { emoji: '👩‍👩‍👧‍👦👩‍👩‍👧‍👦' },
    { schedule: { type: 'weekdays' } },
    { schedule: { type: 'weekdays', days: [1, 1] } },
    { schedule: { type: 'interval', every: 1 } },
    { schedule: { type: 'weekly', times: 9 } },
    { schedule: undefined },
    { kind: 'quit', schedule: { type: 'weekly', times: 2 } },
    { reminders: ['25:00'] },
    { reminders: ['07:30', '07:30'] },
    { reminders: 'daily' },
    { stackAfter: ID },
    { measure: 'count', target: 0 },
    { measure: 'count', target: '8' },
    { startDate: '1999-01-01' },
    { startDate: '2026-02-30' },
    { daypart: 'midnight' },
    { sortOrder: Number.NaN },
  ])('rejects a habit with %j', (bad) => {
    expect(parseHabit({ ...habit, ...bad })).toBeNull()
  })

  it.each([{ habitId: '' }, { date: 'yesterday' }, { value: -1 }, { value: Number.POSITIVE_INFINITY }, { note: 'x'.repeat(2001) }, { timeOfDay: 1440 }, { timeOfDay: 7.5 }])(
    'rejects an entry with %j',
    (bad) => {
      expect(parseEntry({ ...entry, ...bad })).toBeNull()
    },
  )

  it.each([{ mood: 0 }, { mood: 6 }, { mood: 2.5 }, { energy: 6 }, { date: '1999-01-01' }])('rejects a mood with %j', (bad) => {
    expect(parseMood({ ...mood, ...bad })).toBeNull()
  })

  it('tidies what it accepts, like the server does', () => {
    expect(parseHabit({ ...habit, name: '  Gym ', target: 7, unit: 'u', schedule: { type: 'weekdays', days: [5, 1, 3], every: 4 }, extra: 1 })).toEqual({
      ...habit,
      name: 'Gym',
      schedule: { type: 'weekdays', days: [1, 3, 5] },
    })
    for (const x of [null, undefined, 'x', 3, []]) expect(parseHabit(x)).toBeNull()
  })
})
