/// <reference types="node" />
// Local-first mechanics against an in-memory IndexedDB and a fake server.
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatDay } from '../engine/date'
import { buildLogs, statusOn } from '../engine/evaluate'
import { db, setKV } from './db'
import { addAmount, clearLocalData, deleteHabit, newHabit, saveHabit, setRestDay, toggleDone } from './repo'

const TODAY = 20_431 // 2025-12-09

async function liveEntries() {
  return (await db.entries.toArray()).filter((e) => !e.deleted)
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

describe('sync engine', () => {
  it('pushes the outbox, applies remote changes and keeps newer local edits', async () => {
    const h = newHabit({ name: 'Journal' }, 1)
    await saveHabit(h)
    await deleteHabit('11111111-1111-4111-8111-111111111111') // tombstone for an unknown id
    await setKV('refreshToken', 'refresh-1')

    const local = await db.habits.get(h.id)
    const olderHlc = '0000000000001-0000-other'
    const remote = { id: '22222222-2222-4222-8222-222222222222', name: 'From laptop', kind: 'build', measure: 'check', target: 1, schedule: { type: 'daily' }, startDate: '2025-12-01', sortOrder: 2 }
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
          ],
          cursor: 2,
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
    expect((await db.kv.get('cursor'))?.value).toBe(2)
    expect((await db.kv.get('refreshToken'))?.value).toBe('refresh-2') // rotated and stored
  })
})
