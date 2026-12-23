import Dexie, { type Table } from 'dexie'
import type { Entry, Habit, Mood } from '../engine/types'

/** Sync bookkeeping stored alongside every record. */
export interface SyncMeta {
  hlc: string
  deleted: 0 | 1 // IndexedDB cannot index booleans
}

export type LocalHabit = Habit & SyncMeta
export type LocalEntry = Entry & SyncMeta
export type LocalMood = Mood & SyncMeta

/** Every synced document type, keyed by its name on the wire. */
export interface Docs {
  habit: Habit
  entry: Entry
  mood: Mood
}

export type EntityName = keyof Docs

export interface OutboxItem {
  seq?: number
  entity: EntityName
  id: string
  op: 'upsert' | 'delete'
  hlc: string
  data?: Docs[EntityName]
}

export interface KV {
  key: string
  value: unknown
}

class AccretionDB extends Dexie {
  habits!: Table<LocalHabit, string>
  entries!: Table<LocalEntry, string>
  moods!: Table<LocalMood, string>
  outbox!: Table<OutboxItem, number>
  kv!: Table<KV, string>

  constructor() {
    super('accretion')
    this.version(1).stores({
      habits: 'id, deleted',
      entries: 'id, habitId, date, [habitId+date], deleted',
      outbox: '++seq, [entity+id]',
      kv: 'key',
    })
    this.version(2)
      .stores({ moods: 'id, date, deleted' })
      .upgrade(async (tx) => {
        // Version 1 filed every change it didn't recognise under entries. If
        // another device already syncs moods, clear those strays and pull
        // everything again so the check-ins land in the right place.
        await tx
          .table<LocalEntry>('entries')
          .filter((e) => !e.habitId && !e.deleted)
          .delete()
        await tx.table('kv').delete('cursor')
      })
  }
}

export const db = new AccretionDB()

export function tableOf<E extends EntityName>(entity: E): Table<Docs[E] & SyncMeta, string> {
  const tables = { habit: db.habits, entry: db.entries, mood: db.moods }
  return tables[entity] as unknown as Table<Docs[E] & SyncMeta, string>
}

export async function getKV<T>(key: string): Promise<T | undefined> {
  return (await db.kv.get(key))?.value as T | undefined
}

export async function setKV(key: string, value: unknown): Promise<void> {
  await db.kv.put({ key, value })
}

/** Strip sync metadata to get the plain document. */
export function plain<T extends SyncMeta>(r: T): Omit<T, 'hlc' | 'deleted'> {
  const { hlc: _h, deleted: _d, ...doc } = r
  return doc
}
