import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useMemo, useState } from 'react'
import { type LocalEntry, type LocalHabit, db, getKV } from '../db/db'
import { computeAnalytics } from '../engine/analytics'
import { type Day, localDay } from '../engine/date'
import { buildLogs } from '../engine/evaluate'
import { computeProfile } from '../engine/progress'
import type { User } from '../sync/api'
import { type SyncState, sync } from '../sync/engine'

/** The local calendar day, kept current across midnight and app resumes. */
export function useToday(): Day {
  const [today, setToday] = useState(localDay)
  useEffect(() => {
    const tick = () => setToday(localDay())
    const now = new Date()
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime()
    const t = setTimeout(tick, midnight + 1000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearTimeout(t)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [today])
  return today
}

const bySort = (a: LocalHabit, b: LocalHabit) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : 1)

export function useHabits(): LocalHabit[] | undefined {
  return useLiveQuery(async () => (await db.habits.where('deleted').equals(0).toArray()).sort(bySort), [])
}

export function useEntries(): LocalEntry[] | undefined {
  return useLiveQuery(() => db.entries.where('deleted').equals(0).toArray(), [])
}

export function useKV<T>(key: string, fallback: T): T {
  const v = useLiveQuery(() => getKV<T>(key), [key])
  return v ?? fallback
}

export function useUser(): User | null {
  return useKV<User | null>('user', null)
}

export function useWeekStart(): number {
  return useKV<number>('weekStart', 1)
}

export function useSyncState(): SyncState {
  const [s, setS] = useState(sync.state)
  useEffect(() => sync.subscribe(setS), [])
  return s
}

/** Everything the screens derive from local data, memoised together. */
export function useModel() {
  const habits = useHabits()
  const entries = useEntries()
  const today = useToday()
  const weekStart = useWeekStart()
  return useMemo(() => {
    if (!habits || !entries) return null
    const active = habits.filter((h) => !h.archivedOn || h.archivedOn >= todayISO(today))
    const logs = buildLogs(entries)
    return {
      habits,
      active,
      entries,
      logs,
      today,
      weekStart,
      analytics: computeAnalytics(habits, entries, today, weekStart),
      profile: computeProfile(habits, logs, today, weekStart),
    }
  }, [habits, entries, today, weekStart])
}

function todayISO(d: Day): string {
  return new Date(d * 86_400_000).toISOString().slice(0, 10)
}

export type Model = NonNullable<ReturnType<typeof useModel>>
