// The phone's end of the link to a watch. What carries the two documents
// depends on where the app runs: the Android app hands them to the system, the
// sample passes them to a watch drawn on the page, and a browser has nothing.
import { liveQuery } from 'dexie'
import { db, getKV } from '../db/db'
import { type Day, localDay } from '../engine/date'
import { plural } from '../lib/format'
import { navigate } from '../lib/router'
import { toast } from '../lib/ui'
import { type Source, buildPlan } from './plan'
import type { Log, Plan } from './protocol'
import { SEEN, receive } from './receive'

export interface Air {
  /** Hands over the newest plan. It arrives when the watch is in reach, in place of any older one. */
  send(plan: Plan): void
  /** The newest log of every device that keeps one. */
  logs(): Promise<Log[]>
  /** Calls back when a log may have changed. */
  listen(fn: () => void): () => void
}

/** Everything a plan is made of, read in one go: a check-in and the note that it was read never come apart. */
function read(): Promise<Omit<Source, 'today'>> {
  return db.transaction('r', [db.habits, db.entries, db.moods, db.kv], async () => {
    const [habits, entries, moods, weekStart, seen] = await Promise.all([
      db.habits.where('deleted').equals(0).toArray(),
      db.entries.where('deleted').equals(0).toArray(),
      db.moods.where('deleted').equals(0).toArray(),
      getKV<number>('weekStart'),
      getKV<Record<string, number>>(SEEN),
    ])
    habits.sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : 1))
    return { habits, entries, moods, weekStart: weekStart ?? 1, seen: seen ?? {} }
  })
}

/** A check-in this old didn't just happen: the watch was out of reach. */
const LATE = 4000

export function connect(air: Air): () => void {
  let data: Omit<Source, 'today'> | undefined
  let day: Day = localDay()
  let sent = ''

  const publish = () => {
    if (!data) return
    day = localDay()
    const plan = buildPlan({ ...data, today: day })
    const text = JSON.stringify({ ...plan, made: 0 })
    if (text === sent) return
    sent = text
    air.send(plan)
  }

  const take = async () => {
    // The phone's own notifications keep a log too, but that is no news to anyone.
    const news = (await receive(await air.logs())).filter((i) => i.device.startsWith('watch'))
    if (!news.length) return
    setWatchState({ seenAt: Date.now() })
    if (news.some((i) => Date.now() - i.at > LATE)) toast(`${plural(news.length, 'change')} synced from your watch`)
  }

  const live = liveQuery(read).subscribe((next) => {
    data = next
    publish()
  })
  const newDay = () => {
    if (localDay() !== day) publish()
  }
  const timer = setInterval(newDay, 60_000)
  document.addEventListener('visibilitychange', newDay)
  const unlisten = air.listen(() => void take())
  void take()

  return () => {
    live.unsubscribe()
    clearInterval(timer)
    document.removeEventListener('visibilitychange', newDay)
    unlisten()
  }
}

// --- what the app shows about it ------------------------------------------------

export interface WatchState {
  /** This build can talk to a watch. A browser can't. */
  available: boolean
  /** The watch app is installed on a watch paired with this phone. */
  installed: boolean
  /** The watch is in reach right now. */
  connected: boolean
  name?: string
  /** When the watch last sent something. */
  seenAt?: number
}

let state: WatchState = { available: false, installed: false, connected: false }
let opener = () => navigate('/watch')
const listeners = new Set<() => void>()

export const watchState = () => state

export function setWatchState(patch: Partial<WatchState>): void {
  state = { ...state, ...patch }
  for (const l of listeners) l()
}

export function subscribeWatch(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

export const openWatch = () => opener()
/** The sample opens its drawn watch instead of the page about it. */
export const onOpenWatch = (fn: () => void) => (opener = fn)
