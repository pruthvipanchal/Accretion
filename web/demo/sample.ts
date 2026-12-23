// Made-up data for the demo page and the screenshots: four months of a
// plausible person's habits. The same day always gives the same data.
import { type Day, formatDay, weekday } from '../src/engine/date'
import type { Entry, Habit, Mood } from '../src/engine/types'

const DAYS = 126

/** Small seeded generator (mulberry32), so every visit looks alike. */
function dice(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface Sample {
  habits: Habit[]
  entries: Entry[]
  moods: Mood[]
}

export function sample(today: Day): Sample {
  const roll = dice(20)
  let count = 0
  const id = () => `00000000-0000-4000-8000-${String(++count).padStart(12, '0')}`
  const start = today - DAYS + 1

  const habits: Habit[] = []
  const add = (h: Omit<Habit, 'id' | 'sortOrder' | 'startDate'> & { startDate?: string }): Habit => {
    const habit = { id: id(), startDate: formatDay(start), ...h, sortOrder: habits.length + 1 }
    habits.push(habit)
    return habit
  }
  const daily = { type: 'daily' } as const
  const meditate = add({ name: 'Meditate', emoji: '🧘', kind: 'build', measure: 'duration', target: 10, unit: 'min', schedule: daily, daypart: 'morning', reminders: ['07:15'], description: 'A calm start makes the rest of the day easier.' })
  const run = add({ name: 'Go for a run', emoji: '🏃', kind: 'build', measure: 'check', target: 1, schedule: { type: 'weekly', times: 3 }, daypart: 'morning' })
  const spanish = add({ name: 'Practice Spanish', emoji: '🗣️', kind: 'build', measure: 'duration', target: 15, unit: 'min', schedule: { type: 'weekdays', days: [1, 2, 3, 4, 5] }, daypart: 'afternoon', description: 'Order dinner in Mexico City without switching to English.' })
  const read = add({ name: 'Read before bed', emoji: '📚', kind: 'build', measure: 'count', target: 20, unit: 'pages', schedule: daily, daypart: 'evening', reminders: ['21:30'] })
  const phone = add({ name: 'No phone in bed', emoji: '📵', kind: 'quit', measure: 'check', target: 0, schedule: daily, daypart: 'evening' })
  const water = add({ name: 'Drink water', emoji: '💧', kind: 'build', measure: 'count', target: 8, unit: 'glasses', schedule: daily })
  const coffee = add({ name: 'Coffee', emoji: '☕', kind: 'quit', measure: 'count', target: 2, unit: 'cups', schedule: daily })
  const guitar = add({ name: 'Play guitar', emoji: '🎸', kind: 'build', measure: 'check', target: 1, schedule: { type: 'interval', every: 2 }, archivedOn: formatDay(today - 30) })
  read.stackAfter = phone.id

  const entries: Entry[] = []
  const log = (h: Habit, day: Day, value: number, hour: number, more: Partial<Entry> = {}) => {
    const timeOfDay = Math.min(1439, Math.max(0, Math.round((hour + (roll() - 0.5) * 1.3) * 60)))
    entries.push({ id: id(), habitId: h.id, date: formatDay(day), value, ...(more.skipped ? {} : { timeOfDay }), ...more })
  }

  const moods: Mood[] = []
  const words = new Map<number, string>([
    [2, 'Slept eight hours. Everything felt lighter.'],
    [9, 'Long day, but the run helped.'],
    [16, 'Finished the book!'],
    [31, 'First full conversation in Spanish.'],
  ])
  const sick = (back: number) => back === 47 || back === 48

  for (let day = start; day < today; day++) {
    const back = today - day
    const wd = weekday(day)
    const weekend = wd === 0 || wd === 6
    const habit = 1 - Math.exp(-(day - start) / 38) // how settled things are by now
    if (sick(back)) {
      for (const h of [meditate, read, ...(weekend ? [] : [spanish])]) log(h, day, 0, 9, { skipped: true, ...(h === meditate && back === 48 ? { note: 'Down with a cold' } : {}) })
      log(water, day, 5, 13)
      moods.push({ id: id(), date: formatDay(day), mood: 2, energy: 1 })
      continue
    }

    const calm = roll() < 0.52 + 0.42 * habit - (weekend ? 0.1 : 0) || back < 13
    if (calm) log(meditate, day, roll() < 0.25 ? 15 : 10, 7.3)

    const ran = [2, 4, 6].includes(wd) ? roll() < 0.62 + 0.3 * habit : roll() < 0.08
    if (ran) log(run, day, 1, weekend ? 9.5 : 7.8, back === 9 ? { note: 'Rain the whole way, still went' } : {})

    if (!weekend && roll() < (wd === 5 ? 0.42 : 0.9) * (0.72 + 0.28 * habit)) log(spanish, day, roll() < 0.8 ? 15 : 25, 13)
    else if (!weekend && roll() < 0.4) log(spanish, day, 5, 13)

    const phoneFree = roll() < 0.6 + 0.32 * habit
    if (!phoneFree) log(phone, day, 1, 23)
    const reads = roll() < (phoneFree ? 0.9 : 0.34)
    if (reads) log(read, day, 20 + Math.floor(roll() * 3) * 5, 21.9)
    else if (roll() < 0.4) log(read, day, 5 + Math.floor(roll() * 2) * 5, 22.4)

    const glasses = Math.min(10, Math.round(5.4 + 2.5 * habit + (ran ? 1 : 0) + (roll() - 0.5) * 3.4))
    log(water, day, glasses, 16)

    const cups = roll() < 0.12 ? 3 : roll() < 0.6 ? 2 : 1
    log(coffee, day, cups, 9.2)
    if (back > 30 && (day - start) % 2 === 0 && roll() < 0.4) log(guitar, day, 1, 18.5)

    if (roll() < 0.9) {
      const lift = 2.45 + (ran ? 0.85 : 0) + (calm ? 0.5 : 0) + (phoneFree ? 0.35 : -0.25) + (weekend ? 0.3 : 0) + (cups > 2 ? -0.5 : 0) + (roll() - 0.5) * 1.7
      const energy = 2.3 + (ran ? 0.8 : 0) + (phoneFree ? 0.75 : 0) + (glasses >= 8 ? 0.45 : 0) + (roll() - 0.5) * 1.9
      const rate = (x: number) => Math.min(5, Math.max(1, Math.round(x)))
      const note = words.get(back)
      moods.push({ id: id(), date: formatDay(day), mood: rate(note ? Math.max(lift, 3.6) : lift), energy: rate(energy), ...(note ? { note } : {}) })
    }
  }

  // Today is half done, so there is something to tap.
  log(meditate, today, 10, 7.3)
  log(water, today, 5, 14)
  log(coffee, today, 1, 9)
  return { habits, entries, moods }
}
