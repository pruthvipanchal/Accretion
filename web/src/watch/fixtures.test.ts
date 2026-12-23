/// <reference types="node" />
// Records what the phone sends and what the watch makes of it in
// spec/fixtures/watch.json. The Android apps replay the same file, so the two
// can't disagree. After a change that is meant: make fixtures.
import 'fake-indexeddb/auto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { sample } from '../../demo/sample'
import { db, getKV } from '../db/db'
import { addAmount, clearLocalData, newHabit, saveHabit, setMood } from '../db/repo'
import { type Day, formatDay, parseDay } from '../engine/date'
import type { Entry, Habit, Mood } from '../engine/types'
import { dotsOn, split } from '../lib/dial'
import { countOf, facesOn, moodOn, nextOpen } from './face'
import { type Memory, hear, logOf, newMemory, write } from './memory'
import { buildPlan } from './plan'
import type { Act, Log, LogItem, Moment, Plan } from './protocol'
import { SEEN, receive } from './receive'
import { type Input, type Scene, type Wrist, lineOf, openWrist, screenOf, step } from './wrist'

const FILE = new URL('../../../spec/fixtures/watch.json', import.meta.url)
const PLAN = new URL('../../../spec/fixtures/plan.json', import.meta.url)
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

/** Each side of noon and of five o'clock, where the part of the day changes. */
const MINUTES = [719, 720, 1019, 1020]

/** What a device shows for a day. */
function shows(plan: Plan, logs: Log[], day: Day) {
  const faces = facesOn(plan, logs, day)
  return {
    faces: faces.map((f) => ({ id: f.habit.id, status: f.status, value: f.value, progress: f.progress, goal: f.goal, over: f.over, streak: f.streak, streakUnit: f.streakUnit, line: lineOf(f) })),
    mood: moodOn(plan, logs, day),
    count: countOf(faces),
    next: MINUTES.map((minute) => nextOpen(faces, minute)?.habit.id ?? null),
  }
}

/** Rest days, and the part of the day, on the watch's own habits. */
function restDays() {
  const today = parseDay('2026-12-23')
  const [meditate, run, read] = HABITS
  const entry = (h: Habit, day: Day, more: Partial<Entry>) => ({ id: `${h.id}-${day}`, habitId: h.id, date: formatDay(day), value: 0, skipped: false, note: '', loggedMinute: 600, version: '', deleted: 0, ...more }) as Entry
  const entries = [
    // Three runs a week: a full week, then one run and a rest day. Another excuses the week.
    ...[-9, -8, -7, -2].map((d) => entry(run, today + d, { value: 1 })),
    entry(run, today - 1, { skipped: true }),
    ...[-3, -2, -1].map((d) => entry(read, today + d, { value: 20 })),
    entry(read, today, { skipped: true }),
  ]
  const plan = copy(buildPlan({ habits: HABITS, entries, moods: [], today, weekStart: 1, seen: {} }, MADE))
  const item = (n: number, h: Habit, act: Partial<Act>) => ({ n, at: MADE + n, date: '2026-12-23', minute: 600, habit: h.id, ...act }) as LogItem
  const items = [item(1, read, { do: 'add', amount: 5 }), item(2, meditate, { do: 'rest', amount: 1 }), item(3, meditate, { do: 'add', amount: -1 }), item(4, run, { do: 'rest', amount: 1 }), item(5, run, { do: 'reach' })]
  const expect = [0, 1, 2, 3, 4, 5].map((n) => ({ n, logs: [{ v: 1, device: 'a', items: items.slice(0, n) }] }))
  return expect.map(({ n, logs }) => ({ name: `rest days, ${n} read`, plan, logs, expect: [[0, 0], [1, 0], [1, 6]].map(([read, d]) => ({ day: formatDay(today + d), read, ...shows(plan, logs.slice(0, read), today + d) })) }))
}

function days() {
  const pick = random(7)
  return engine.cases
    .filter((c) => c.habits.length)
    .map((c) => {
      const today = parseDay(c.today)
      const plan = copy(buildPlan({ habits: [...c.habits].sort((a, b) => a.sortOrder - b.sortOrder), entries: c.entries, moods: c.moods ?? [], today, weekStart: c.weekStart, seen: { b: 2 } }, MADE))
      // On the day itself, then after some days on its own with two logs to read.
      const items = (n: number) =>
        Array.from({ length: n }, (_, i) => {
          const habit = c.habits[pick(c.habits.length)].id
          const acts = [{ do: 'add', amount: 1 + pick(9) }, { do: 'add', amount: -1 - pick(4) }, { do: 'reach' }, { do: 'reach', amount: 3 }, { do: 'clear' }, { do: 'rest', amount: pick(2) }, { do: 'mood', amount: 1 + pick(5) }] as const
          return { n: i + 1, at: MADE + pick(500_000_000), date: formatDay(today + pick(4)), minute: pick(1440), habit, ...acts[pick(acts.length)] }
        })
      const logs: Log[] = [{ v: 1, device: 'a', items: items(16) }, { v: 1, device: 'b', items: items(8) }]
      // How many logs are read, and on which day.
      const expect = [[0, 0], [2, 1], [2, 3], [2, 9]].map(([read, n]) => ({ day: formatDay(today + n), read, ...shows(plan, logs.slice(0, read), today + n) }))
      return { name: c.name, plan, logs, expect }
    })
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
  { name: 'Practice guitar', measure: 'duration', target: 25, unit: 'min', daypart: 'afternoon', emoji: '🎸' },
].map((h, i) => ({ ...newHabit({ startDate: '2026-11-02', ...(h as Partial<Habit> & { name: string }) }, i + 1), id: `h${i + 1}` }))

interface Move {
  /** Seconds since the last one. */
  wait: number
  input: Input
  /** The watch and the phone's app find each other first. */
  met?: boolean
}

/** Someone using the watch app for a while. */
async function session(name: string, seed: number, start: number, move: (i: number, wrist: Wrist) => Move | undefined) {
  const pick = random(seed)
  await clearLocalData()
  const today = parseDay('2026-12-23')
  for (const h of HABITS) await saveHabit(h)
  for (const h of HABITS) for (let d = today - 12; d < today; d++) if (pick(4)) await addAmount(h, d, h.kind === 'quit' ? pick(3) : h.target)
  await addAmount(HABITS[4], today, 0.46)
  if (pick(2)) await setMood(today, { mood: 3 })
  const live = async <T extends { deleted: 0 | 1 }>(rows: Promise<T[]>) => (await rows).filter((r) => !r.deleted)
  const plan = async (day: Day) =>
    copy(buildPlan({ habits: (await live(db.habits.toArray())).sort((a, b) => a.sortOrder - b.sortOrder), entries: await live(db.entries.toArray()), moods: await live(db.moods.toArray()), today: day, weekStart: 1, seen: (await getKV<Record<string, number>>(SEEN)) ?? {} }, MADE))

  let now = MADE
  let memory: Memory = hear(newMemory('w'), await plan(today))
  const moment = (): Moment => {
    const minute = start + Math.floor((now - MADE) / 60_000)
    return { now, date: formatDay(today + Math.floor(minute / 1440)), minute: minute % 1440 }
  }
  const scene = (): Scene => {
    const m = moment()
    return { faces: facesOn(memory.plan!, [logOf(memory)], parseDay(m.date)), mood: moodOn(memory.plan!, [logOf(memory)], parseDay(m.date)), ...m }
  }
  let wrist: Wrist = openWrist(scene())
  const first = { plan: memory.plan, ...moment(), at: wrist.at, screen: screenOf(wrist, scene()) }

  const steps = []
  for (let i = 0, next = move(0, wrist); next; next = move(++i, wrist)) {
    const { wait, input, met } = next
    now += wait * 1000
    if (met) {
      const day = parseDay(moment().date)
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
  return { name, start: first, steps, log: logOf(memory), last: memory.last }
}

/** Anything, in any order, in and out of the phone's range, into the next day. */
function anything(seed: number) {
  const pick = random(seed)
  return session(`anything ${seed}`, seed, [430, 850, 1270][pick(3)], (i, { timer }) => {
    if (i === 90) return
    // With a timer going, minutes pass, and not by the whole minute.
    const wait = i === 60 ? 11 * 3600 : timer ? [1, 20, 35, 100, 250][pick(5)] : [0.4, 1, 3, 7, 40][pick(5)]
    const inputs: Input[] = timer
      ? ['tap', 'tap', 'tick', 'tick', 'back', 'undo', { choose: pick(2) }, { turn: 1 }]
      : ['tap', 'tap', 'tap', 'tap', { turn: 1 }, { turn: 1 }, { turn: -1 }, { turn: 3 }, { turn: 2 + pick(9) }, 'hold', 'hold', 'back', 'undo', 'tick', 'tick', { choose: pick(3) }, { pick: HABITS[pick(HABITS.length)].id }]
    return { wait, input: inputs[pick(inputs.length)], met: !pick(7) }
  })
}

const at = (name: string): Input => ({ pick: HABITS.find((h) => h.name === name)!.id })

/** What random play hardly ever reaches. At ten in the morning the watch opens on Meditate. */
const SCRIPTS: Array<[name: string, start: number, moves: Array<[wait: number, input: Input]>]> = [
  ['a timer that runs past midnight', 1435, [[1, at('Practice guitar')], [1, 'tap'], [200, 'tick'], [220, 'tick'], [30, 'tap'], [2, { choose: 1 }], [2, 'undo'], [2, 'tap'], [1600, 'tick'], [1, 'tick']]],
  ['one timer at a time', 600, [[1, 'tap'], [250, 'back'], [1, at('Practice guitar')], [1, 'tap'], [29, 'tap'], [1, { turn: 1 }], [1, 'tap'], [1, 'tap'], [32, 'tap'], [1, 'back'], [1, 'tap'], [1, 'tap']]],
  ['time is up while a number is being set', 600, [[1, 'tap'], [590, at('Read before bed')], [1, 'hold'], [1, 'tap'], [1, { turn: 3 }], [20, { turn: 1 }], [1, { turn: 1 }], [1, 'tap'], [1, at('Meditate')], [1, 'undo'], [1, 'tap'], [4, 'hold']]],
  ['time is up on its own habit, while paused or not', 600, [[1, 'tap'], [60, 'tap'], [900, 'tick'], [1, 'tap'], [540, 'hold'], [1, 'tap'], [1, { turn: -2 }], [1, { turn: -50 }], [9, 'tap'], [1, 'tap']]],
  ['time is up on another habit', 600, [[1, 'tap'], [300, at('Floss')], [310, 'tap'], [1, 'tap'], [1, { turn: -2 }], [1, { turn: -5 }], [9, 'tick']]],
  ['logging and undoing with a timer going', 600, [[1, 'tap'], [5, at('Read before bed')], [1, 'tap'], [1, 'undo'], [1, 'tap'], [6, 'tick'], [1, 'undo'], [1, at('Meditate')], [40, 'tap'], [1, { turn: 1 }], [1, 'tap']]],
  ['odd amounts', 600, [[1, at('Drink water')], [1, 'tap'], [1, 'tap'], [1, 'tap'], [1, 'tap'], [1, { turn: -1 }], [1, { turn: 2 }], [1, { turn: -30 }], [1, { turn: 1 }], [1, { turn: 25 }], [1, 'tap'], [1, 'undo'], [1, 'undo'], [1, at('Walk')], [1, 'hold'], [1, 'tap'], [1, { turn: 3 }], [1, 'tap'], [1, 'tap']]],
  ['a rest day and back', 600, [[1, at('Read before bed')], [1, 'tap'], [1, 'hold'], [1, { turn: 1 }], [1, { turn: 1 }], [1, 'tap'], [1, 'hold'], [1, 'tap'], [1, 'tap'], [1, at('No phone in bed')], [1, 'tap'], [1, { turn: 1 }], [1, 'tap'], [1, 'tap'], [1, 'hold'], [1, 'back'], [1, 'back'], [1, 'tap']]],
  ['the day’s mood', 600, [[1, 'back'], [1, { turn: -1 }], [1, 'tap'], [1, { turn: -9 }], [1, { turn: -1 }], [1, { turn: 1 }], [1, 'tap'], [1, 'tap'], [1, { turn: 9 }], [1, 'back'], [1, 'tap'], [1, 'tap'], [1, { turn: 1 }]]],
]

const scripted = ([name, start, moves]: (typeof SCRIPTS)[number]) => session(name, 3, start, (i) => moves[i] && { wait: moves[i][0], input: moves[i][1] })

/** Where the pieces of a ring go. */
const rings = () =>
  [1, 2, 5, 7, 12, 17, 24].map((n) => {
    const { arcs, stroke } = split(n, 100, 10, 5)
    return { n, radius: 100, stroke: 10, gap: 5, arcs, drawn: stroke, dots: [1, 2, 3, 5, 7].map((of) => ({ of, on: dotsOn(of, arcs[0], 100, stroke) })) }
  })

it('matches spec/fixtures/watch.json', async () => {
  const sessions = []
  for (const seed of [1, 2, 3, 4]) sessions.push(await anything(seed))
  for (const script of SCRIPTS) sessions.push(await scripted(script))
  const file = {
    version: 1,
    note: 'Generated by web/src/watch/fixtures.test.ts. The phone app (TypeScript) and the Android apps (Kotlin) must both agree with it.',
    days: [...days(), ...restDays()],
    sessions,
    rings: rings(),
  }
  // One case to a line: compact, and a change still shows up as a small diff.
  const lines = (list: unknown[]) => `[\n${list.map((x) => `    ${JSON.stringify(x)}`).join(',\n')}\n  ]`
  const text = `{\n  "version": ${file.version},\n  "note": ${JSON.stringify(file.note)},\n  "days": ${lines(file.days)},\n  "sessions": ${lines(file.sessions)},\n  "rings": ${lines(file.rings)}\n}\n`
  if (process.env.UPDATE_FIXTURES) writeFileSync(FILE, text)
  expect(existsSync(FILE), 'run make fixtures').toBe(true)
  expect(copy(file)).toEqual(JSON.parse(readFileSync(FILE, 'utf8')))
})

it('matches spec/fixtures/plan.json', () => {
  // The sample's habits, on a Wednesday: what the Android apps' own tests and pictures show.
  const today = parseDay('2025-10-15')
  const plan = buildPlan({ ...sample(today), today, weekStart: 1, seen: {} }, 1)
  if (process.env.UPDATE_FIXTURES) writeFileSync(PLAN, `${JSON.stringify(plan, null, 1)}\n`)
  expect(copy(plan)).toEqual(JSON.parse(readFileSync(PLAN, 'utf8')))
})
