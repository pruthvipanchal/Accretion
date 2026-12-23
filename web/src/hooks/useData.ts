import { useLiveQuery } from 'dexie-react-hooks'
import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { type LocalEntry, type LocalHabit, type LocalMood, db, getKV } from '../db/db'
import { computeAnalytics } from '../engine/analytics'
import { type Day, formatDay, localDay } from '../engine/date'
import { buildLogs } from '../engine/evaluate'
import { computeProfile } from '../engine/progress'
import { assignHues } from '../lib/hues'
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

export function useMoods(): LocalMood[] | undefined {
  return useLiveQuery(() => db.moods.where('deleted').equals(0).toArray(), [])
}

export function useKV<T>(key: string, fallback: T): T {
  const v = useLiveQuery(() => getKV<T>(key), [key])
  return v ?? fallback
}

const NOBODY: { user: User | null; ended: User | null } = { user: null, ended: null }

function useAccount() {
  return (
    useLiveQuery(async () => {
      const [user = null, ended] = await Promise.all([getKV<User | null>('user'), getKV<boolean>('sessionExpired')])
      return ended ? { user: null, ended: user } : { user, ended: null }
    }, []) ?? NOBODY
  )
}

/** Who is signed in. */
export const useUser = () => useAccount().user
/** Whose session ended here. Their habits are still on this device. */
export const useEndedSession = () => useAccount().ended

export function useWeekStart(): number {
  return useKV<number>('weekStart', 1)
}

export function useSyncState(): SyncState {
  const [s, setS] = useState(sync.state)
  useEffect(() => sync.subscribe(setS), [])
  return s
}

/** Everything the screens derive from local data. App.tsx computes it once and shares it. */
export function useLiveModel() {
  const habits = useHabits()
  const entries = useEntries()
  const moods = useMoods()
  const today = useToday()
  const weekStart = useWeekStart()
  return useMemo(() => {
    if (!habits || !entries || !moods) return null
    // Archiving takes a habit off the lists at once, though that day still counts.
    const active = habits.filter((h) => !h.archivedOn || h.archivedOn > formatDay(today))
    const logs = buildLogs(entries)
    return {
      habits,
      active,
      entries,
      moods,
      logs,
      today,
      weekStart,
      hues: assignHues(habits),
      analytics: computeAnalytics(habits, entries, moods, today, weekStart),
      profile: computeProfile(habits, logs, today, weekStart),
    }
  }, [habits, entries, moods, today, weekStart])
}

export type Model = NonNullable<ReturnType<typeof useLiveModel>>

export const ModelContext = createContext<Model | null>(null)

export const useModel = () => useContext(ModelContext)

/** The time, refreshed often enough to show seconds. Pass false to stop. */
export function useNow(ticking: boolean): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!ticking) return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [ticking])
  return now
}
