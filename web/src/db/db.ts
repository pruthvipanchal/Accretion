import Dexie, { type Table } from 'dexie'
import type { Entry, Habit } from '../engine/types'

/** Sync bookkeeping stored alongside every record. */
export interface SyncMeta {
  hlc: string
  deleted: 0 | 1 // IndexedDB cannot index booleans
}

export type LocalHabit = Habit & SyncMeta
export type LocalEntry = Entry & SyncMeta

export type EntityName = 'habit' | 'entry'

export interface OutboxItem {
  seq?: number
  entity: EntityName
  id: string
  op: 'upsert' | 'delete'
  hlc: string
  data?: Habit | Entry
}

export interface KV {
  key: string
  value: unknown
}

class AccretionDB extends Dexie {
  habits!: Table<LocalHabit, string>
  entries!: Table<LocalEntry, string>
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
  }
}

export const db = new AccretionDB()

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
