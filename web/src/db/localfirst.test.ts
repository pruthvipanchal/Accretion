/// <reference types="node" />
// Local-first mechanics against an in-memory IndexedDB and a fake server.
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatDay } from '../engine/date'
import { buildLogs, statusOn } from '../engine/evaluate'
import { parseHabit } from '../engine/validate'
import { createBackup, restoreBackup, toCSV } from '../lib/backup'
import { db, setKV } from './db'
import { addAmount, captureDay, clearLocalData, clearMood, deleteHabit, moveHabit, newHabit, saveHabit, setAmount, setMood, setNote, setRestDay, sortKey, toggleDone } from './repo'

const TODAY = 20_431 // 2025-12-09

async function liveEntries() {
  return (await db.entries.toArray()).filter((e) => !e.deleted)
}

async function liveMoods() {
  return (await db.moods.toArray()).filter((m) => !m.deleted)
}

beforeEach(async () => {
  await clearLocalData()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('local writes', () => {
  it('collapses repeated edits of one record into a single outbox item', async () => {
    const h = newHabit({ name: 'Read' }, 1)
    await saveHabit(h)
    await saveHabit({ ...h, name: 'Read 20 pages' })
    await saveHabit({ ...h, name: 'Read 30 pages' })
    const outbox = await db.outbox.toArray()
    expect(outbox).toHaveLength(1)
    expect((outbox[0].data as { name: string }).name).toBe('Read 30 pages')
    expect(outbox[0].data).not.toHaveProperty('hlc')
  })

  it('toggles a check habit on and off, keeping notes', async () => {
    const h = newHabit({ name: 'Meditate', startDate: formatDay(TODAY - 3) }, 1)
    await saveHabit(h)
    await toggleDone(h, TODAY - 1)
    let log = buildLogs(await liveEntries()).get(h.id)
    expect(statusOn(h, TODAY - 1, TODAY, log)).toBe('done')
    await toggleDone(h, TODAY - 1)
    log = buildLogs(await liveEntries()).get(h.id)
    expect(statusOn(h, TODAY - 1, TODAY, log)).toBe('missed')
    const tombstones = (await db.entries.toArray()).filter((e) => e.deleted)
    expect(tombstones).toHaveLength(1) // deletes sync as tombstones
  })

  it('counts quantities on one running entry and never goes negative', async () => {
    const h = newHabit({ name: 'Water', measure: 'count', target: 8, unit: 'glasses', startDate: formatDay(TODAY - 1) }, 1)
    await saveHabit(h)
    for (let i = 0; i < 3; i++) await addAmount(h, TODAY - 1, 1)
    await addAmount(h, TODAY - 1, -1)
    let rows = await liveEntries()
    expect(rows).toHaveLength(1)
    expect(rows[0].value).toBe(2)
    await addAmount(h, TODAY - 1, -5)
    rows = await liveEntries()
    expect(rows).toHaveLength(0)
  })

  it('rest days replace nothing and are removable', async () => {
    const h = newHabit({ name: 'Run', startDate: formatDay(TODAY - 5) }, 1)
    await saveHabit(h)
    await setRestDay(h, TODAY - 2, true)
    await setRestDay(h, TODAY - 2, true) // idempotent
    let log = buildLogs(await liveEntries()).get(h.id)
    expect(statusOn(h, TODAY - 2, TODAY, log)).toBe('skipped')
    await setRestDay(h, TODAY - 2, false)
    log = buildLogs(await liveEntries()).get(h.id)
    expect(statusOn(h, TODAY - 2, TODAY, log)).toBe('missed')
  })
})

describe('any-day logging', () => {
  const habit = () => newHabit({ name: 'Read', measure: 'count', target: 20, unit: 'pages', startDate: formatDay(TODAY - 30) }, 1)

  it('does not lose quick taps', async () => {
    const h = habit()
    await saveHabit(h)
    await Promise.all(Array.from({ length: 10 }, () => addAmount(h, TODAY - 1, 1)))
    const rows = await liveEntries()
    expect(rows).toHaveLength(1)
    expect(rows[0].value).toBe(10)
  })

  it('sets an exact amount, folding entries from other devices into one', async () => {
    const h = habit()
    await saveHabit(h)
    await addAmount(h, TODAY - 4, 5)
    const [first] = await liveEntries()
    await db.entries.put({ ...first, id: '33333333-3333-4333-8333-333333333333', value: 9, hlc: '0000000000001-0000-other' })
    await setAmount(h, TODAY - 4, 12)
    let rows = await liveEntries()
    expect(rows.map((r) => r.value)).toEqual([12])
    expect(rows[0].timeOfDay).toBeUndefined() // a backfill must not skew "best time"
    await setAmount(h, TODAY - 4, 0)
    rows = await liveEntries()
    expect(rows).toHaveLength(0)
  })

  it('turns a rest day into a logged day without losing its note', async () => {
    const h = habit()
    await saveHabit(h)
    await setRestDay(h, TODAY - 3, true)
    await setNote(h, TODAY - 3, '  Travelling  ')
    await setAmount(h, TODAY - 3, 20)
    const rows = await liveEntries()
    expect(rows.some((r) => r.skipped)).toBe(false)
    expect(rows.map((r) => r.note).filter(Boolean)).toEqual(['Travelling'])
    expect(statusOn(h, TODAY - 3, TODAY, buildLogs(rows).get(h.id))).toBe('done')
    await setNote(h, TODAY - 3, '')
    expect((await liveEntries()).some((r) => r.note)).toBe(false)
  })

  it('puts a day back exactly as it was', async () => {
    const h = habit()
    await saveHabit(h)
    await addAmount(h, TODAY - 2, 7)
    await setNote(h, TODAY - 2, 'Half a chapter')
    const shape = async () => (await liveEntries()).map(({ id, value, skipped, note }) => ({ id, value, skipped, note }))
    const before = await shape()
    const undo = await captureDay(h, TODAY - 2)
    await setAmount(h, TODAY - 2, 40)
    await setRestDay(h, TODAY - 2, true)
    expect(await shape()).not.toEqual(before)
    await undo()
    expect(await shape()).toEqual(before)
  })
})

describe('moods', () => {
  it('keeps one check-in per day and merges changes into it', async () => {
    await setMood(TODAY, { energy: 3 }) // energy alone is not a check-in
    expect(await liveMoods()).toHaveLength(0)
    await setMood(TODAY, { mood: 4 })
    await setMood(TODAY, { energy: 2 })
    await setMood(TODAY, { mood: 5, note: ' Good call with Sam ' })
    let [m, ...rest] = await liveMoods()
    expect(rest).toHaveLength(0)
    expect(m).toMatchObject({ date: formatDay(TODAY), mood: 5, energy: 2 })
    expect((await db.outbox.toArray()).filter((o) => o.entity === 'mood')).toHaveLength(1)
    await setMood(TODAY, { note: '', energy: 0 })
    ;[m] = await liveMoods()
    expect(m).not.toHaveProperty('note')
    expect(m).not.toHaveProperty('energy')
    await clearMood(TODAY)
    expect(await liveMoods()).toHaveLength(0)
  })

  it('settles on one record when two devices rated the same day', async () => {
    await db.moods.put({ id: '44444444-4444-4444-8444-444444444444', date: formatDay(TODAY), mood: 1, hlc: '0000000000001-0000-other', deleted: 0 })
    await db.moods.put({ id: '55555555-5555-4555-8555-555555555555', date: formatDay(TODAY), mood: 3, hlc: '0000000000002-0000-other', deleted: 0 })
    await setMood(TODAY, { mood: 4 })
    const rows = await liveMoods()
    expect(rows.map((m) => [m.id[0], m.mood])).toEqual([['5', 4]])
    expect((await db.outbox.toArray()).map((o) => `${o.op} ${o.id[0]}`).sort()).toEqual(['delete 4', 'upsert 5'])
  })
})

describe('reordering', () => {
  const names = async () => (await db.habits.toArray()).sort((a, b) => a.sortOrder - b.sortOrder).map((h) => h.name)
  const order = async () => (await db.habits.toArray()).sort((a, b) => a.sortOrder - b.sortOrder)

  it('writes only the habit that moved', async () => {
    for (const [i, name] of ['a', 'b', 'c', 'd'].entries()) await saveHabit(newHabit({ name }, i + 1))
    await db.outbox.clear()
    const id = async (name: string) => (await order()).find((h) => h.name === name)!.id
    await moveHabit(await order(), await id('d'), 1, { daypart: 'evening' })
    expect(await names()).toEqual(['a', 'd', 'b', 'c'])
    expect(await db.outbox.count()).toBe(1)
    expect((await order())[1].daypart).toBe('evening')
    await moveHabit(await order(), await id('a'), 3)
    expect(await names()).toEqual(['d', 'b', 'c', 'a'])
    await moveHabit(await order(), await id('c'), 0)
    expect(await names()).toEqual(['c', 'd', 'b', 'a'])
  })

  it('puts a new habit right after the one it follows, or at the end', () => {
    const [a, b, c] = [3, 1, 2].map((key) => newHabit({ name: `Habit ${key}` }, key))
    expect(sortKey([a, b, c], b.id)).toBe(1.5)
    expect(sortKey([a, b, c], a.id)).toBe(4)
    expect(sortKey([a, b, c])).toBe(4)
    expect(sortKey([a, b, c], 'gone')).toBe(4)
    expect(sortKey([])).toBe(1)
  })

  it('renumbers the list when two neighbours share a sort key', async () => {
    for (const name of ['a', 'b', 'c']) await saveHabit(newHabit({ name }, 1))
    const list = (await db.habits.toArray()).sort((a, b) => (a.name < b.name ? -1 : 1))
    await moveHabit(list, list[2].id, 1)
    expect(await names()).toEqual(['a', 'c', 'b'])
    expect((await order()).map((h) => h.sortOrder)).toEqual([1, 2, 3])
  })
})

describe('backups', () => {
  async function seed() {
    const h = newHabit({ name: 'Read, daily', startDate: formatDay(TODAY - 3), emoji: '📚', reminders: ['21:00'], daypart: 'evening' }, 1)
    const next = newHabit({ name: 'Stretch', startDate: formatDay(TODAY - 3), stackAfter: h.id }, 2)
    await saveHabit(h)
    await saveHabit(next)
    await toggleDone(h, TODAY - 1)
    await setNote(h, TODAY - 1, 'He said "go on"')
    await setMood(TODAY - 1, { mood: 4, energy: 3 })
    return { h, next }
  }

  it('restores everything onto an empty device, and adds nothing the second time', async () => {
    const { h } = await seed()
    const file = JSON.stringify(await createBackup())
    expect(file).not.toContain('hlc')
    await clearLocalData()
    expect(await restoreBackup(file)).toEqual({ habits: 2, entries: 1, moods: 1, known: 0, unreadable: 0 })
    expect(await db.habits.get(h.id)).toMatchObject({ name: 'Read, daily', reminders: ['21:00'], daypart: 'evening' })
    expect(await db.outbox.count()).toBe(4) // restored records sync like any other write
    expect(await restoreBackup(file)).toEqual({ habits: 0, entries: 0, moods: 0, known: 4, unreadable: 0 })
  })

  it('brings back what was deleted but never overwrites what is here', async () => {
    const { h, next } = await seed()
    const file = JSON.stringify(await createBackup())
    await saveHabit({ ...h, name: 'Read more' })
    await deleteHabit(next.id)
    await setMood(TODAY - 1, { mood: 2 })
    expect(await restoreBackup(file)).toMatchObject({ habits: 1, entries: 0, moods: 0 })
    expect((await db.habits.get(h.id))?.name).toBe('Read more')
    expect((await db.habits.get(next.id))?.deleted).toBe(0)
    expect((await liveMoods())[0].mood).toBe(2)
  })

  it('gives records new ids when moving to another account, the same ones every time', async () => {
    const { h } = await seed()
    await setKV('user', { id: 'old-account' })
    const file = JSON.stringify(await createBackup())
    await clearLocalData()
    await setKV('user', { id: 'new-account' })
    expect(await restoreBackup(file)).toMatchObject({ habits: 2, entries: 1, moods: 1 })
    const habits = await db.habits.orderBy('id').toArray()
    const [read, stretch] = ['Read, daily', 'Stretch'].map((n) => habits.find((x) => x.name === n)!)
    expect(read.id).not.toBe(h.id)
    expect(parseHabit(read)).not.toBeNull() // still a well-formed UUID
    expect(stretch.stackAfter).toBe(read.id)
    expect((await liveEntries())[0].habitId).toBe(read.id)
    expect(await restoreBackup(file)).toMatchObject({ habits: 0, entries: 0, moods: 0 })
  })

  it('refuses other files and skips records it cannot trust', async () => {
    await expect(restoreBackup('not json')).rejects.toThrow('could not be read')
    await expect(restoreBackup('{"habits":[]}')).rejects.toThrow('isn’t an Accretion backup')
    await expect(restoreBackup('{"format":"accretion-export/v9"}')).rejects.toThrow('newer version')
    const { h } = await seed()
    const file = await createBackup()
    await clearLocalData()
    const broken = {
      ...file,
      habits: [...file.habits, { ...h, id: 'nope' }, { ...h, id: h.id.replace(/^./, 'f'), schedule: { type: 'weekdays', days: [9] } }, null],
      entries: [...file.entries, { ...file.entries[0], id: '66666666-6666-4666-8666-666666666666', date: '2025-02-31' }, { ...file.entries[0], id: '77777777-7777-4777-8777-777777777777', habitId: '88888888-8888-4888-8888-888888888888' }],
      moods: [{ ...file.moods[0], mood: 11 }],
    }
    expect(await restoreBackup(JSON.stringify(broken))).toEqual({ habits: 2, entries: 1, moods: 0, known: 0, unreadable: 6 })
  })

  it('exports check-ins as CSV that survives commas and quotes', async () => {
    await seed()
    const [habits, entries, moods] = await Promise.all([db.habits.toArray(), liveEntries(), liveMoods()])
    expect(toCSV(habits, entries, moods, TODAY).split('\r\n')).toEqual([
      'date,habit,value,unit,status,time,note,mood,energy',
      `${formatDay(TODAY - 1)},"Read, daily",1,,done,,"He said ""go on""",4,3`,
      '',
    ])
  })
})

describe('sync engine', () => {
  it('pushes the outbox, applies remote changes and keeps newer local edits', async () => {
    const h = newHabit({ name: 'Journal' }, 1)
    await saveHabit(h)
    await deleteHabit('11111111-1111-4111-8111-111111111111') // tombstone for an unknown id
    await setKV('refreshToken', 'refresh-1')

    const local = await db.habits.get(h.id)
    const olderHlc = '0000000000001-0000-other'
    const remote = { id: '22222222-2222-4222-8222-222222222222', name: 'From laptop', kind: 'build', measure: 'check', target: 1, schedule: { type: 'daily' }, startDate: '2025-12-01', sortOrder: 2 }
    const mood = { id: '44444444-4444-4444-8444-444444444444', date: '2025-12-08', mood: 4 }
    const seen: string[] = []
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      seen.push(url)
      if (url.endsWith('/v1/auth/refresh')) {
        return new Response(JSON.stringify({ accessToken: 'a', expiresIn: 900, refreshToken: 'refresh-2', user: { id: 'u', email: 'a@b.co', displayName: '', timezone: 'UTC', weekStart: 1 } }))
      }
      const body = JSON.parse(String(init?.body))
      return new Response(
        JSON.stringify({
          results: body.mutations.map((m: { entity: string; id: string }) => ({ entity: m.entity, id: m.id, status: 'applied' })),
          changes: [
            // An older remote version of our habit must not clobber the local edit.
            { entity: 'habit', id: h.id, deleted: false, hlc: olderHlc, seq: 1, data: { ...h, name: 'Stale name' } },
            { entity: 'habit', id: remote.id, deleted: false, hlc: '0000000000002-0000-other', seq: 2, data: remote },
            { entity: 'mood', id: mood.id, deleted: false, hlc: '0000000000003-0000-other', seq: 3, data: mood },
            // A kind from a future server version is skipped, not misfiled.
            { entity: 'photo', id: '99999999-9999-4999-8999-999999999999', deleted: false, hlc: '0000000000004-0000-other', seq: 4, data: { id: 'x' } },
          ],
          cursor: 4,
          hasMore: false,
          serverTime: new Date().toISOString(),
        }),
      )
    })
    vi.stubGlobal('fetch', fetchMock)

    const { sync } = await import('../sync/engine')
    await sync.syncNow()

    expect(seen.some((u) => u.endsWith('/v1/sync'))).toBe(true)
    expect(await db.outbox.count()).toBe(0)
    expect((await db.habits.get(h.id))?.name).toBe(local?.name)
    expect((await db.habits.get(remote.id))?.name).toBe('From laptop')
    expect(await db.moods.get(mood.id)).toMatchObject({ mood: 4, deleted: 0 })
    expect(await db.entries.count()).toBe(0)
    expect((await db.kv.get('cursor'))?.value).toBe(4)
    expect((await db.kv.get('refreshToken'))?.value).toBe('refresh-2') // rotated and stored
  })

  it('sends the same request again when the answer to a refresh gets lost', async () => {
    await setKV('refreshToken', 'first')
    const asked: Array<{ refreshToken: string; nextToken: string }> = []
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      asked.push(JSON.parse(String(init?.body)))
      if (asked.length < 3) throw new TypeError('the connection dropped')
      return new Response(JSON.stringify({ accessToken: 'a', expiresIn: 0, refreshToken: asked.at(-1)!.nextToken, user: { id: 'u', email: 'a@b.co', displayName: '', timezone: 'UTC', weekStart: 1 } }))
    })
    const open = async () => {
      vi.resetModules() // the app starts anew: access tokens live in memory only
      const { api } = await import('../sync/api')
      await api('/v1/me').catch(() => undefined)
    }
    const kv = async (key: string) => (await db.kv.get(key))?.value

    await open()
    await open()
    expect(await kv('refreshToken')).toBe('first')
    await open()
    expect(asked[0]).toEqual({ refreshToken: 'first', nextToken: expect.stringMatching(/^[\w-]{43}$/) })
    expect(asked.slice(1, 3)).toEqual([asked[0], asked[0]])
    expect(await kv('refreshToken')).toBe(asked[0].nextToken)
    expect(await kv('refreshing')).toBeNull()

    // The next one starts from there, with a new choice.
    await open()
    const last = asked.at(-1)!
    expect(last.refreshToken).toBe(asked[0].nextToken)
    expect(last.nextToken).not.toBe(asked[0].nextToken)
  })
})
