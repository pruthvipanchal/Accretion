/// <reference types="node" />
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../db/db'
import { clearLocalData, newHabit, saveHabit, toggleDone } from '../db/repo'
import { computeAnalytics } from '../engine/analytics'
import { rules } from '../engine/coach'
import { dayFromParts, parseDay, weekday } from '../engine/date'
import { buildLogs, isPeriodBased, statusOn, streakOf } from '../engine/evaluate'
import { computeProfile } from '../engine/progress'
import { DEMO_KEY, clearDemo, generateDemo, loadDemo } from './demo'

const WEDNESDAY = dayFromParts(2026, 12, 9)
const SUNDAY = dayFromParts(2026, 12, 13)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe('generateDemo', () => {
  it('is deterministic for a day and seed', () => {
    expect(generateDemo(WEDNESDAY)).toEqual(generateDemo(WEDNESDAY))
    expect(generateDemo(WEDNESDAY, 1).entries).not.toEqual(generateDemo(WEDNESDAY, 2).entries)
  })

  it('produces documents the server accepts', () => {
    const { habits, entries } = generateDemo(WEDNESDAY)
    const ids = new Set(habits.map((h) => h.id))
    expect(ids.size).toBe(habits.length)
    for (const h of habits) {
      expect(h.id).toMatch(UUID)
      expect(h.name.length).toBeGreaterThan(0)
      expect(new TextEncoder().encode(h.emoji ?? '').length).toBeLessThanOrEqual(32)
      if (h.kind === 'build') expect(h.target).toBeGreaterThan(0)
      else expect(isPeriodBased(h.schedule)).toBe(false)
      expect(parseDay(h.startDate)).toBeLessThan(WEDNESDAY)
      if (h.stackAfter) expect(ids.has(h.stackAfter) && h.stackAfter !== h.id).toBe(true)
    }
    const entryIds = new Set<string>()
    for (const e of entries) {
      expect(e.id).toMatch(UUID)
      expect(entryIds.has(e.id)).toBe(false)
      entryIds.add(e.id)
      const h = habits.find((x) => x.id === e.habitId)!
      expect(h).toBeDefined()
      expect(parseDay(e.date)).toBeGreaterThanOrEqual(parseDay(h.startDate))
      expect(parseDay(e.date)).toBeLessThanOrEqual(WEDNESDAY)
      expect(e.value).toBeGreaterThanOrEqual(0)
      if (e.timeOfDay !== undefined) expect(e.timeOfDay).toBeLessThan(24 * 60)
    }
  })

  it('tells a story worth exploring', () => {
    const { habits, entries } = generateDemo(WEDNESDAY)
    const logs = buildLogs(entries)
    const by = (name: string) => habits.find((h) => h.name === name)!
    const today = (name: string) => statusOn(by(name), WEDNESDAY, WEDNESDAY, logs.get(by(name).id))

    expect(today('Read')).toBe('pending')
    expect(streakOf(by('Read'), logs.get(by('Read').id), WEDNESDAY, 1).current).toBe(16)
    expect(today('Meditate')).toBe('done')
    expect(today('Drink water')).toBe('pending')
    expect(today('No phone in bed')).toBe('done')
    expect(today('Journal')).toBe('done')

    const daily = habits.filter((h) => !isPeriodBased(h.schedule))
    const done = daily.filter((h) => statusOn(h, WEDNESDAY, WEDNESDAY, logs.get(h.id)) === 'done')
    expect(`${done.length} of ${daily.length}`).toBe('3 of 5')

    const analytics = computeAnalytics(habits, entries, WEDNESDAY, 1)
    const profile = computeProfile(habits, logs, WEDNESDAY, 1)
    expect(analytics.correlations.length).toBeGreaterThan(0)
    expect(profile.level.level).toBeGreaterThanOrEqual(5)
    expect(profile.achievements.filter((a) => a.unlocked).length).toBeGreaterThanOrEqual(5)
    const kinds = rules(analytics, profile).map((i) => i.kind)
    expect(kinds).toContain('streak_risk')
    expect(kinds).toContain('pair')
  })

  it('works on any weekday', () => {
    const { habits, entries } = generateDemo(SUNDAY)
    expect(weekday(SUNDAY)).toBe(0)
    const logs = buildLogs(entries)
    const journal = habits.find((h) => h.name === 'Journal')!
    expect(statusOn(journal, SUNDAY, SUNDAY, logs.get(journal.id))).toBe('not_due')
  })
})

describe('loadDemo and clearDemo', () => {
  beforeEach(async () => {
    await clearLocalData()
  })

  it('never queues sample data for sync', async () => {
    await loadDemo(WEDNESDAY)
    expect(await db.habits.count()).toBe(6)
    expect(await db.entries.count()).toBeGreaterThan(200)
    expect(await db.outbox.count()).toBe(0)
  })

  it('removes the sample and edits to it, keeping the user’s own habits', async () => {
    await loadDemo(WEDNESDAY)
    const sample = await db.habits.toArray()
    const meditate = sample.find((h) => h.name === 'Meditate')!
    // An edit to sample data while exploring, and a habit of the user's own.
    await toggleDone(sample.find((h) => h.name === 'Read')!, WEDNESDAY)
    const mine = newHabit({ name: 'Floss', stackAfter: meditate.id }, 7)
    await saveHabit(mine)
    expect(await db.outbox.count()).toBe(2)

    await clearDemo()

    const left = await db.habits.toArray()
    expect(left.map((h) => h.name)).toEqual(['Floss'])
    expect(left[0].stackAfter).toBeUndefined()
    expect(await db.entries.count()).toBe(0)
    const outbox = await db.outbox.toArray()
    expect(outbox).toHaveLength(1)
    expect(outbox[0]).toMatchObject({ entity: 'habit', id: mine.id, op: 'upsert' })
    expect(outbox[0].data).not.toHaveProperty('stackAfter')
    expect(await db.kv.get(DEMO_KEY)).toBeUndefined()
  })
})
