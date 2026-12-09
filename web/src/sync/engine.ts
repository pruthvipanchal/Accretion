// The sync engine pushes the outbox and pulls remote changes in one round
// trip (POST /v1/sync), repeating until both directions are drained. It runs
// after local edits (debounced), when the tab regains focus or connectivity,
// and every minute in the background. Failures back off exponentially.
import { observeHLC, nextHLC, setClockOffset } from '../db/clock'
import { type EntityName, type LocalEntry, type LocalHabit, type OutboxItem, db, getKV, setKV } from '../db/db'
import { onLocalChange } from '../db/repo'
import type { Entry, Habit } from '../engine/types'
import { ApiError, api, isSignedIn } from './api'

interface MutationResult {
  entity: EntityName
  id: string
  status: 'applied' | 'stale' | 'rejected'
  error?: string
}

interface Change {
  entity: EntityName
  id: string
  deleted: boolean
  hlc: string
  seq: number
  data?: Habit | Entry
}

interface SyncResponse {
  results: MutationResult[]
  changes: Change[]
  cursor: number
  hasMore: boolean
  serverTime: string
}

export type SyncStatus = 'local' | 'idle' | 'syncing' | 'offline' | 'error'

export interface SyncState {
  status: SyncStatus
  pending: number
  lastSyncedAt: number | null
  message?: string
}

const BATCH = 200

class SyncEngine {
  state: SyncState = { status: 'local', pending: 0, lastSyncedAt: null }
  private listeners = new Set<(s: SyncState) => void>()
  private running = false
  private again = false
  private debounce: ReturnType<typeof setTimeout> | undefined
  private retry: ReturnType<typeof setTimeout> | undefined
  private failures = 0
  private started = false

  subscribe(fn: (s: SyncState) => void): () => void {
    this.listeners.add(fn)
    fn(this.state)
    return () => this.listeners.delete(fn)
  }

  private set(patch: Partial<SyncState>) {
    this.state = { ...this.state, ...patch }
    for (const fn of this.listeners) fn(this.state)
  }

  start() {
    if (this.started) return
    this.started = true
    onLocalChange(() => {
      void this.refreshPending()
      this.schedule(400)
    })
    window.addEventListener('online', () => this.schedule(0))
    window.addEventListener('offline', () => this.set({ status: 'offline' }))
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') this.schedule(0)
    })
    setInterval(() => this.schedule(0), 60_000)
    void this.refreshPending()
    this.schedule(0)
  }

  schedule(delay: number) {
    clearTimeout(this.debounce)
    this.debounce = setTimeout(() => void this.syncNow(), delay)
  }

  private async refreshPending() {
    this.set({ pending: await db.outbox.count() })
  }

  async syncNow(): Promise<void> {
    if (!(await isSignedIn())) {
      this.set({ status: 'local' })
      return
    }
    if (this.running) {
      this.again = true
      return
    }
    this.running = true
    this.set({ status: 'syncing', message: undefined })
    try {
      for (let round = 0; round < 50; round++) {
        const cursor = (await getKV<number>('cursor')) ?? 0
        const batch = await db.outbox.orderBy('seq').limit(BATCH).toArray()
        const res = await api<SyncResponse>('/v1/sync', {
          method: 'POST',
          body: JSON.stringify({ cursor, mutations: batch.map(({ entity, id, op, hlc, data }) => ({ entity, id, op, hlc, data })) }),
        })
        setClockOffset(Date.parse(res.serverTime) - Date.now())
        await this.apply(batch, res)
        if (!res.hasMore && batch.length < BATCH) break
      }
      this.failures = 0
      this.set({ status: navigator.onLine ? 'idle' : 'offline', lastSyncedAt: Date.now() })
    } catch (e) {
      this.failures++
      const offline = e instanceof ApiError && e.status === 0
      const signedOut = e instanceof ApiError && e.status === 401
      this.set({ status: signedOut ? 'local' : offline ? 'offline' : 'error', message: e instanceof Error ? e.message : String(e) })
      if (!signedOut) {
        clearTimeout(this.retry)
        this.retry = setTimeout(() => void this.syncNow(), Math.min(5 * 60_000, 2000 * 2 ** this.failures))
      }
    } finally {
      this.running = false
      await this.refreshPending()
      if (this.again) {
        this.again = false
        this.schedule(0)
      }
    }
  }

  private async apply(batch: OutboxItem[], res: SyncResponse) {
    await db.transaction('rw', [db.outbox, db.habits, db.entries, db.kv], async () => {
      for (let i = 0; i < batch.length; i++) {
        const item = batch[i]
        const r = res.results[i]
        if (r?.status === 'rejected' && r.error === 'clock_skew') {
          // Re-stamp with the corrected clock and try again next round.
          await db.outbox.update(item.seq!, { hlc: nextHLC() })
          continue
        }
        if (r?.status === 'rejected') console.warn('sync rejected', item.entity, item.id, r.error)
        await db.outbox.delete(item.seq!)
      }
      for (const c of res.changes) await this.applyChange(c)
      await setKV('cursor', res.cursor)
    })
  }

  private async applyChange(c: Change) {
    observeHLC(c.hlc)
    if (c.entity === 'habit') {
      const local = await db.habits.get(c.id)
      if (local && local.hlc > c.hlc) return // a newer local edit is waiting to be pushed
      if (c.deleted) {
        if (local) await db.habits.put({ ...local, hlc: c.hlc, deleted: 1 })
        return
      }
      await db.habits.put({ ...(c.data as Habit), hlc: c.hlc, deleted: 0 } satisfies LocalHabit)
      return
    }
    const local = await db.entries.get(c.id)
    if (local && local.hlc > c.hlc) return
    if (c.deleted) {
      await db.entries.put({ ...(local ?? { id: c.id, habitId: '', date: '', value: 0 }), hlc: c.hlc, deleted: 1 } satisfies LocalEntry)
      return
    }
    await db.entries.put({ ...(c.data as Entry), hlc: c.hlc, deleted: 0 } satisfies LocalEntry)
  }

  /** Forget the server cursor so the next sync pulls everything again. */
  async resetCursor() {
    await setKV('cursor', 0)
  }
}

export const sync = new SyncEngine()
