/// <reference types="node" />
// Records what the phone sends and what the watch makes of it in
// spec/fixtures/watch.json. The Android apps replay the same file, so the two
// can't disagree. After a change that is meant: make fixtures.
import 'fake-indexeddb/auto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { db, getKV } from '../db/db'
import { addAmount, clearLocalData, newHabit, saveHabit, setMood } from '../db/repo'
import { type Day, formatDay, parseDay } from '../engine/date'
import type { Entry, Habit, Mood } from '../engine/types'
import { dotsOn, split } from '../lib/dial'
import { countOf, facesOn, moodOn, nextOpen } from './face'
import { type Memory, hear, logOf, newMemory, write } from './memory'
import { buildPlan } from './plan'
import type { Log, Moment, Plan } from './protocol'
import { SEEN, receive } from './receive'
import { type Input, type Scene, type Wrist, lineOf, openWrist, screenOf, step } from './wrist'

const FILE = new URL('../../../spec/fixtures/watch.json', import.meta.url)
const engine = JSON.parse(readFileSync(new URL('../../../spec/fixtures/engine.json', import.meta.url), 'utf8')) as {
  cases: Array<{ name: string; today: string; weekStart: number; habits: Habit[]; entries: Entry[]; moods?: Mood[] }>
}

const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x))
const MADE = Date.UTC(2026, 11, 23, 9)

/** Repeatable randomness. */
function random(seed: number) {
  let s = seed
  return (n: number) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return Math.floor((s / 2 ** 32) * n)
  }
}

/** What a device shows for a day. */
function shows(plan: Plan, logs: Log[], day: Day, minute: number) {
  const faces = facesOn(plan, logs, day)
  return {
    faces: faces.map((f) => ({ id: f.habit.id, status: f.status, value: f.value, progress: f.progress, goal: f.goal, over: f.over, streak: f.streak, streakUnit: f.streakUnit, line: lineOf(f) })),
    mood: moodOn(plan, logs, day),
    count: countOf(faces),
    next: nextOpen(faces, minute)?.habit.id,
  }
}

function days() {
  const pick = random(7)
  return engine.cases
    .filter((c) => c.habits.length)
    .flatMap((c) => {
      const today = parseDay(c.today)
      const plan = copy(buildPlan({ habits: [...c.habits].sort((a, b) => a.sortOrder - b.sortOrder), entries: c.entries, moods: c.moods ?? [], today, weekStart: c.weekStart, seen: { b: 2 } }, MADE))
      // On the day itself, then after some days on its own with two logs to read.
      const items = (n: number) =>
        Array.from({ length: n }, (_, i) => {
          const habit = c.habits[pick(c.habits.length)].id
          const acts = [{ do: 'add', amount: 1 + pick(9) }, { do: 'add', amount: -1 - pick(4) }, { do: 'reach' }, { do: 'reach', amount: 3 }, { do: 'clear' }, { do: 'rest', amount: pick(2) }, { do: 'mood', amount: 1 + pick(5) }] as const
          return { n: i + 1, at: MADE + pick(500_000_000), date: formatDay(today + pick(6)), minute: pick(1440), habit, ...acts[pick(acts.length)] }
        })
      const logs: Log[] = [{ v: 1, device: 'a', items: items(9) }, { v: 1, device: 'b', items: items(5) }]
      return [
        { name: c.name, plan, logs: [], day: c.today, minute: 600 },
        { name: `${c.name}, later`, plan, logs, day: formatDay(today + pick(6)), minute: pick(1440) },
      ]
    })
    .map((c) => ({ ...c, expect: shows(c.plan, c.logs, parseDay(c.day), c.minute) }))
}

const HABITS: Habit[] = [
  { name: 'Meditate', measure: 'duration', target: 10, unit: 'min', daypart: 'morning', emoji: '🧘', reminders: ['07:15'] },
  { name: 'Go for a run', schedule: { type: 'weekly', times: 3 }, daypart: 'morning', emoji: '🏃' },
  { name: 'Read before bed', measure: 'count', target: 20, unit: 'pages', daypart: 'evening', emoji: '📚' },
  { name: 'No phone in bed', kind: 'quit', target: 0, daypart: 'evening', emoji: '📵' },
  { name: 'Drink water', measure: 'count', target: 2.5, unit: 'litres', emoji: '💧' },
  { name: 'Walk', measure: 'count', target: 8000, unit: 'steps', emoji: '🚶' },
  { name: 'Coffee', kind: 'quit', measure: 'count', target: 2, unit: 'cups', emoji: '☕' },
  { name: 'Floss', emoji: '🥷' },
].map((h, i) => ({ ...newHabit({ startDate: '2026-11-02', ...(h as Partial<Habit> & { name: string }) }, i + 1), id: `h${i + 1}` }))

/** Someone using the watch app for a while, in and out of the phone's range, past midnight. */
async function session(seed: number) {
  const pick = random(seed)
  await clearLocalData()
  const today = parseDay('2026-12-23')
  for (const h of HABITS) await saveHabit(h)
  for (const h of HABITS) for (let d = today - 12; d < today; d++) if (pick(4)) await addAmount(h, d, h.kind === 'quit' ? pick(3) : h.target)
  if (pick(2)) await setMood(today, { mood: 3 })
  const live = async <T extends { deleted: 0 | 1 }>(rows: Promise<T[]>) => (await rows).filter((r) => !r.deleted)
  const plan = async (day: Day) =>
    copy(buildPlan({ habits: (await live(db.habits.toArray())).sort((a, b) => a.sortOrder - b.sortOrder), entries: await live(db.entries.toArray()), moods: await live(db.moods.toArray()), today: day, weekStart: 1, seen: (await getKV<Record<string, number>>(SEEN)) ?? {} }, MADE))

  let day = today
  let minute = [430, 850, 1270][pick(3)]
  let now = MADE
  let memory: Memory = hear(newMemory('w'), await plan(day))
  const moment = (): Moment => ({ now, date: formatDay(day), minute: Math.floor(minute) })
  const scene = (): Scene => ({ faces: facesOn(memory.plan!, [logOf(memory)], day), mood: moodOn(memory.plan!, [logOf(memory)], day), ...moment() })
  let wrist: Wrist = openWrist(scene())
  const start = { plan: memory.plan, ...moment(), at: wrist.at, screen: screenOf(wrist, scene()) }

  const steps = []
  for (let i = 0; i < 90; i++) {
    const wait = [0.4, 1, 3, 7, 40, 200, 900][pick(i % 30 === 29 ? 7 : 5)]
    now += wait * 1000
    minute += wait / 60
    if (i === 60) minute = 1439.5
    if (minute >= 1440) {
      minute -= 1440
      day++
    }
    const inputs: Input[] = ['tap', 'tap', 'tap', 'tap', { turn: 1 }, { turn: 1 }, { turn: -1 }, { turn: 3 }, { turn: 2 + pick(9) }, 'hold', 'hold', 'back', 'undo', 'tick', 'tick', { choose: pick(3) }, { pick: `h${1 + pick(8)}` }]
    const input = inputs[pick(inputs.length)]
    const met = !pick(7)
    if (met) {
      if (!pick(3)) await addAmount(HABITS[4], day, 1) // something happens on the phone too
      await receive([logOf(memory)])
      memory = hear(memory, await plan(day))
    }
    const out = step(wrist, input, scene())
    const before = memory.last
    wrist = out.wrist
    memory = write(memory, out.acts, moment())
    const wrote = memory.items.filter((item) => item.n > before)
    steps.push({ ...(met && { plan: memory.plan }), ...moment(), input, feel: out.feel, at: wrist.at, ...(wrote.length && { wrote }), waiting: memory.items.length, screen: screenOf(wrist, scene()) })
  }
  return { name: `session ${seed}`, start, steps, log: logOf(memory), last: memory.last }
}

/** Where the pieces of a ring go. */
const rings = () =>
  [1, 2, 5, 7, 12, 17, 24].map((n) => {
    const { arcs, stroke } = split(n, 100, 10, 5)
    return { n, radius: 100, stroke: 10, gap: 5, arcs, drawn: stroke, dots: [1, 2, 3, 5, 7].map((of) => ({ of, on: dotsOn(of, arcs[0], 100, stroke) })) }
  })

it('matches spec/fixtures/watch.json', async () => {
  const file = {
    version: 1,
    note: 'Generated by web/src/watch/fixtures.test.ts. The phone app (TypeScript) and the Android apps (Kotlin) must both agree with it.',
    days: days(),
    sessions: [await session(1), await session(2), await session(3), await session(4)],
    rings: rings(),
  }
  // One case to a line: compact, and a change still shows up as a small diff.
  const lines = (list: unknown[]) => `[\n${list.map((x) => `    ${JSON.stringify(x)}`).join(',\n')}\n  ]`
  const text = `{\n  "version": ${file.version},\n  "note": ${JSON.stringify(file.note)},\n  "days": ${lines(file.days)},\n  "sessions": ${lines(file.sessions)},\n  "rings": ${lines(file.rings)}\n}\n`
  if (process.env.UPDATE_FIXTURES) writeFileSync(FILE, text)
  expect(existsSync(FILE), 'run make fixtures').toBe(true)
  expect(copy(file)).toEqual(JSON.parse(readFileSync(FILE, 'utf8')))
})
