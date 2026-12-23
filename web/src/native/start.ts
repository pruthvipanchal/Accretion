// Ties the page to the Android app around it.
import { liveQuery } from 'dexie'
import { db, getKV } from '../db/db'
import type { Focus } from '../lib/focus'
import { back } from '../lib/router'
import { type Air, connect, setWatchState } from '../watch/link'
import type { Log } from '../watch/protocol'
import type { Android } from './android'

export function startAndroid(android: Android): void {
  const air: Air = {
    send: (plan) => android.send(JSON.stringify(plan)),
    logs: async () => JSON.parse(android.logs()) as Log[],
    listen: (fn) => {
      window.addEventListener('accretion:log', fn)
      return () => window.removeEventListener('accretion:log', fn)
    },
  }
  connect(air)

  const readWatch = () => setWatchState({ available: true, ...JSON.parse(android.watch()) })
  window.addEventListener('accretion:watch', readWatch)
  readWatch()

  // The page sleeps in the background, so Android keeps an eye on the timer.
  liveQuery(async () => {
    const focus = await getKV<Focus>('focus')
    return focus && { ...focus, habit: await db.habits.get(focus.habitId) }
  }).subscribe((f) => {
    if (!f?.habit || f.startedAt === null) return android.ring(0, '', '')
    const { emoji, name } = f.habit
    android.ring(f.startedAt + f.goalMs - f.bankedMs, [emoji, name].filter(Boolean).join(' '), 'Time’s up')
  })

  window.accretionBack = () => {
    // Like Escape: a sheet closes the way it always does.
    const sheet = [...document.querySelectorAll('dialog[open]')].at(-1)
    if (sheet) sheet.dispatchEvent(new Event('cancel', { cancelable: true }))
    else if (location.pathname !== '/') back()
    else return false
    return true
  }
}
