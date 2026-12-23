// Opening a database written by v0.1 must keep its data and leave the client
// ready to pull record types v0.1 didn't know.
import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { expect, it } from 'vitest'

it('upgrades a v0.1 database', async () => {
  const old = new Dexie('accretion')
  old.version(1).stores({
    habits: 'id, deleted',
    entries: 'id, habitId, date, [habitId+date], deleted',
    outbox: '++seq, [entity+id]',
    kv: 'key',
  })
  await old.table('habits').put({ id: 'h1', name: 'Read', hlc: '1', deleted: 0 })
  await old.table('entries').bulkPut([
    { id: 'e1', habitId: 'h1', date: '2026-12-01', value: 1, hlc: '1', deleted: 0 },
    { id: 'm1', date: '2026-12-01', mood: 4, hlc: '1', deleted: 0 }, // a mood v0.1 filed as an entry
  ])
  await old.table('outbox').add({ entity: 'habit', id: 'h1', op: 'upsert', hlc: '1' })
  await old.table('kv').bulkPut([
    { key: 'cursor', value: 42 },
    { key: 'weekStart', value: 0 },
  ])
  old.close()

  const { db, getKV } = await import('./db')
  expect((await db.habits.toArray()).map((h) => h.id)).toEqual(['h1'])
  expect((await db.entries.toArray()).map((e) => e.id)).toEqual(['e1'])
  expect(await db.moods.count()).toBe(0)
  expect(await db.outbox.count()).toBe(1)
  expect(await getKV('cursor')).toBeUndefined() // the next sync starts from the beginning
  expect(await getKV('weekStart')).toBe(0)
})
