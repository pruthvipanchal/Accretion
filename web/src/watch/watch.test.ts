/// <reference types="node" />
// The phone and a watch talking, against an in-memory IndexedDB. The watch
// here is the same logic the sample and (in Kotlin) the real app run.
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db, getKV } from '../db/db'
import { addAmount, clearLocalData, deleteHabit, newHabit, saveHabit, setMood, setRestDay, toggleDone } from '../db/repo'
import { type Day, formatDay, parseDay } from '../engine/date'
import { buildLogs, statusOn, streakOf } from '../engine/evaluate'
import type { Habit } from '../engine/types'
import { countOf, facesOn, moodOn, nextOpen } from './face'
import { type Memory, hear, logOf, moment, newMemory, write } from './memory'
import { buildPlan } from './plan'
import type { Act, Log, Plan } from './protocol'
import { SEEN, receive } from './receive'
import { COUNT, type Input, MOOD, type Scene, type Wrist, openWrist, screenOf, step } from './wrist'

const TODAY = parseDay('2026-12-23') // a Wednesday
const clock = (day: Day, hour = 10, minute = 0) => new Date(new Date(`${formatDay(day)}T00:00:00`).getTime() + (hour * 60 + minute) * 60_000)
const at = (day: Day, hour?: number, minute?: number) => moment(clock(day, hour, minute))

/** The phone's plan as it would be sent on a day. */
async function planOn(day: Day): Promise<Plan> {
  const live = async <T extends { deleted: 0 | 1 }>(rows: Promise<T[]>) => (await rows).filter((r) => !r.deleted)
  const habits = (await live(db.habits.toArray())).sort((a, b) => a.sortOrder - b.sortOrder)
  const plan = buildPlan({ habits, entries: await live(db.entries.toArray()), moods: await live(db.moods.toArray()), today: day, weekStart: 1, seen: (await getKV<Record<string, number>>(SEEN)) ?? {} })
  return JSON.parse(JSON.stringify(plan)) // what is sent is text
}

/** What the phone itself says about every habit on a day. */
async function phoneSays(day: Day) {
  const logs = buildLogs((await db.entries.toArray()).filter((e) => !e.deleted))
  const habits = (await db.habits.toArray()).filter((h) => !h.deleted)
  return new Map(habits.map((h) => [h.id, { status: statusOn(h, day, day, logs.get(h.id)), value: logs.get(h.id)?.get(day)?.value ?? 0, streak: streakOf(h, logs.get(h.id), day, 1).current }]))
}

const watchSays = (plan: Plan, logs: Log[], day: Day) => new Map(facesOn(plan, logs, day).map((f) => [f.habit.id, { status: f.status, value: f.value, streak: f.streak }]))

const habit = (name: string, rest: Partial<Habit> = {}, order = 1) => ({ ...newHabit({ name, startDate: '2026-10-01', ...rest }, order), id: `${name.toLowerCase().replaceAll(' ', '-')}` })

const KINDS: Habit[] = [
  habit('Meditate', { measure: 'duration', target: 10, unit: 'min', daypart: 'morning', emoji: '🧘' }, 1),
  habit('Run', { schedule: { type: 'weekly', times: 3 }, daypart: 'morning', emoji: '🏃' }, 2),
  habit('Read', { measure: 'count', target: 20, unit: 'pages', daypart: 'evening', emoji: '📚' }, 3),
  habit('Water', { measure: 'count', target: 8, unit: 'glasses', emoji: '💧' }, 4),
  habit('Coffee', { kind: 'quit', measure: 'count', target: 2, unit: 'cups', emoji: '☕' }, 5),
  habit('No phone in bed', { kind: 'quit', target: 0, daypart: 'evening', emoji: '📵' }, 6),
  habit('Floss', { emoji: '🦷' }, 7),
  habit('Swim', { schedule: { type: 'weekdays', days: [1, 3, 5] } }, 8),
  habit('Plants', { schedule: { type: 'interval', every: 3 } }, 9),
  habit('Call grandma', { schedule: { type: 'monthly', times: 2 } }, 10),
]

/** Repeatable randomness, so a failure can be looked at. */
function random(seed: number) {
  let s = seed
  return (n: number) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return Math.floor((s / 2 ** 32) * n)
  }
}

beforeEach(async () => {
  await clearLocalData()
})

describe('a watch that was away', () => {
  it.each(Array.from({ length: 12 }, (_, i) => i + 1))('shows what the phone will show once it has caught up (conversation %i)', async (seed) => {
    const pick = random(seed)
    for (const h of KINDS) await saveHabit(h)
    for (const h of KINDS) for (let d = TODAY - 40; d <= TODAY; d++) if (pick(3)) await addAmount(h, d, 1 + pick(h.target || 1))
    let watch: Memory = hear(newMemory('w'), await planOn(TODAY))
    let day = TODAY
    for (let turn = 0; turn < 60; turn++) {
      const h = KINDS[pick(KINDS.length)]
      const acts: Act[] = [
        { do: 'add', habit: h.id, amount: 1 + pick(5) },
        { do: 'add', habit: h.id, amount: -1 - pick(3) },
        { do: 'reach', habit: h.id },
        { do: 'clear', habit: h.id },
        { do: 'rest', habit: h.id, amount: pick(2) },
      ]
      watch = write(watch, [acts[pick(acts.length)]], at(day, 9, turn))
      if (!pick(20)) day++ // midnight passes while they are apart
      if (!pick(6)) {
        // In reach for a moment, perhaps only one way.
        await receive([logOf(watch)])
        if (pick(3)) watch = hear(watch, await planOn(day))
      }
    }
    const before = watchSays(watch.plan!, [logOf(watch)], day)
    await receive([logOf(watch)])
    const phone = await phoneSays(day)
    for (const [id, face] of before) expect(face, id).toEqual(phone.get(id))
    watch = hear(watch, await planOn(day))
    expect(watch.items).toEqual([])
    expect(watchSays(watch.plan!, [logOf(watch)], day)).toEqual(before)
  })

  it('adds to what was logged on the phone meanwhile', async () => {
    const [, , , water] = KINDS
    await saveHabit(water)
    await addAmount(water, TODAY, 3)
    let watch = hear(newMemory('w'), await planOn(TODAY))
    watch = write(watch, [{ do: 'add', habit: 'water', amount: 1 }], at(TODAY))
    await addAmount(water, TODAY, 2)
    await receive([logOf(watch)])
    expect((await phoneSays(TODAY)).get('water')!.value).toBe(6)
  })

  it('keeps working for days with the last plan it got', async () => {
    for (const h of KINDS) await saveHabit(h)
    for (let d = TODAY - 10; d <= TODAY; d++) await toggleDone(KINDS[6], d)
    let watch = hear(newMemory('w'), await planOn(TODAY))
    const floss = (day: Day) => facesOn(watch.plan!, [logOf(watch)], day).find((f) => f.habit.id === 'floss')!
    expect(floss(TODAY).streak).toBe(11)
    watch = write(watch, [{ do: 'reach', habit: 'floss' }], at(TODAY + 1))
    expect(floss(TODAY + 1)).toMatchObject({ status: 'done', streak: 12 })
    expect(floss(TODAY + 2)).toMatchObject({ status: 'pending', streak: 12 })
    expect(floss(TODAY + 3)).toMatchObject({ status: 'pending', streak: 0 }) // a day was missed
    expect(facesOn(watch.plan!, [], TODAY + 1).some((f) => f.habit.id === 'swim')).toBe(false) // Thursday
    expect(facesOn(watch.plan!, [], TODAY + 2).some((f) => f.habit.id === 'swim')).toBe(true)
  })
})

describe('each check-in counts once', () => {
  it('however often the log arrives', async () => {
    const [, , , water] = KINDS
    await saveHabit(water)
    let watch = hear(newMemory('w'), await planOn(TODAY))
    watch = write(watch, [{ do: 'add', habit: 'water', amount: 1 }], at(TODAY))
    await Promise.all([receive([logOf(watch)]), receive([logOf(watch)]), receive([logOf(watch)])])
    watch = write(watch, [{ do: 'add', habit: 'water', amount: 2 }], at(TODAY, 11))
    expect(await receive([logOf(watch)])).toHaveLength(1)
    expect(await receive([logOf(watch)])).toHaveLength(0)
    expect((await phoneSays(TODAY)).get('water')!.value).toBe(3)
  })

  it('even when the phone stops halfway', async () => {
    const [, , , water] = KINDS
    await saveHabit(water)
    const watch = write(hear(newMemory('w'), await planOn(TODAY)), [{ do: 'add', habit: 'water', amount: 1 }, { do: 'add', habit: 'water', amount: 4 }], at(TODAY))
    const put = vi.spyOn(db.kv, 'put').mockImplementationOnce(() => {
      throw new Error('killed')
    })
    await expect(receive([logOf(watch)])).rejects.toThrow('killed')
    put.mockRestore()
    expect((await phoneSays(TODAY)).get('water')!.value).toBe(0) // nothing was half done
    await receive([logOf(watch)])
    expect((await phoneSays(TODAY)).get('water')!.value).toBe(5)
  })

  it('from every device that keeps a log', async () => {
    const [, , , water] = KINDS
    await saveHabit(water)
    const plan = await planOn(TODAY)
    const watch = write(hear(newMemory('w'), plan), [{ do: 'add', habit: 'water', amount: 1 }], at(TODAY))
    const phone = write(newMemory('reminders'), [{ do: 'reach', habit: 'water' }], at(TODAY, 12))
    const logs = [logOf(watch), logOf(phone)]
    expect(watchSays(plan, logs, TODAY).get('water')!.value).toBe(8)
    await receive(logs)
    expect((await phoneSays(TODAY)).get('water')!.value).toBe(8)
    expect((await planOn(TODAY)).seen).toEqual({ w: 1, reminders: 1 })
  })

  it('and a reinstalled watch starts its own count', async () => {
    const [, , , water] = KINDS
    await saveHabit(water)
    await receive([logOf(write(newMemory('old'), Array(5).fill({ do: 'add', habit: 'water', amount: 1 }), at(TODAY)))])
    await receive([logOf(write(newMemory('new'), [{ do: 'add', habit: 'water', amount: 1 }], at(TODAY)))])
    expect((await phoneSays(TODAY)).get('water')!.value).toBe(6)
    // A memory put back from an older copy doesn't reuse numbers the phone has read.
    const back = write(hear(newMemory('old'), await planOn(TODAY)), [{ do: 'add', habit: 'water', amount: 1 }], at(TODAY))
    expect(back.items[0].n).toBe(6)
  })
})

describe('the phone reading a log', () => {
  it('stamps check-ins with the time on the watch, not the time they arrive', async () => {
    await saveHabit(KINDS[6])
    await receive([logOf(write(newMemory('w'), [{ do: 'reach', habit: 'floss' }], at(TODAY, 7, 30)))])
    expect(await db.entries.toArray()).toMatchObject([{ date: '2026-12-23', value: 1, timeOfDay: 450 }])
    expect(await db.outbox.where('[entity+id]').equals(['entry', (await db.entries.toArray())[0].id]).count()).toBe(1) // and on to the server
  })

  it('leaves the log on the watch while there are no habits here', async () => {
    const log = logOf(write(newMemory('w'), [{ do: 'reach', habit: 'floss' }], at(TODAY)))
    expect(await receive([log])).toHaveLength(0)
    expect(await getKV(SEEN)).toBeUndefined()
    await saveHabit(KINDS[6])
    expect(await receive([log])).toHaveLength(1)
  })

  it('passes over what it can’t use, without holding up the rest', async () => {
    await saveHabit(KINDS[6])
    await saveHabit(KINDS[3])
    await deleteHabit('water')
    const log = write(newMemory('w'), [{ do: 'add', habit: 'water', amount: 1 }, { do: 'reach', habit: 'gone' }, { do: 'mood', amount: 9 }, { do: 'reach', habit: 'floss', date: 'soon' }, { do: 'reach', habit: 'floss' }], at(TODAY))
    await receive([logOf(log)])
    expect((await db.entries.toArray()).map((e) => e.habitId)).toEqual(['floss'])
    expect(await db.moods.count()).toBe(0)
    expect(await getKV(SEEN)).toEqual({ w: 5 })
  })

  it('takes a mood, and keeps the energy and note given on the phone', async () => {
    await saveHabit(KINDS[6])
    await setMood(TODAY, { mood: 2, energy: 4, note: 'Long day' })
    let watch = hear(newMemory('w'), await planOn(TODAY))
    expect(moodOn(watch.plan!, [], TODAY)).toBe(2)
    watch = write(watch, [{ do: 'mood', amount: 5 }], at(TODAY))
    expect(moodOn(watch.plan!, [logOf(watch)], TODAY)).toBe(5)
    await receive([logOf(watch)])
    expect((await db.moods.toArray()).filter((m) => !m.deleted)).toMatchObject([{ mood: 5, energy: 4, note: 'Long day' }])
  })
})

describe('the plan', () => {
  it('has what a watch draws, and stays small', async () => {
    for (const h of KINDS) await saveHabit(h)
    for (const h of KINDS) for (let d = TODAY - 80; d <= TODAY; d++) await toggleDone(h, d)
    const plan = await planOn(TODAY)
    expect(plan.habits.map((h) => h.id)).toEqual(['meditate', 'run', 'read', 'no-phone-in-bed', 'water', 'coffee', 'floss', 'swim', 'plants', 'call-grandma']) // the ring's order
    expect(plan.habits.find((h) => h.id === 'water')).toMatchObject({ icon: 'droplet', color: expect.stringMatching(/^#[0-9a-f]{6}$/), unit: ['glass', 'glasses'], step: 1, fine: 1, from: '2026-12-22', days: { '2026-12-22': { value: 8 }, '2026-12-23': { value: 8 } } })
    expect(plan.habits.find((h) => h.id === 'run')).toMatchObject({ from: '2026-12-21', run: 11 }) // full weeks since 5 October
    expect(plan.habits.find((h) => h.id === 'call-grandma')).toMatchObject({ from: '2026-12-01', run: 2 })
    expect(JSON.stringify(plan).length / KINDS.length).toBeLessThan(700)
  })

  it('drops archived and deleted habits', async () => {
    await saveHabit(KINDS[6])
    await saveHabit({ ...KINDS[3], archivedOn: '2026-12-10' })
    await saveHabit(KINDS[2])
    await deleteHabit('read')
    expect((await planOn(TODAY)).habits.map((h) => h.id)).toEqual(['floss'])
  })
})

// --- the watch app itself -------------------------------------------------------

/** A watch in someone's hand: does things to it, and says what it shows. */
class Hand {
  wrist: Wrist
  felt: string[] = []
  constructor(
    public memory: Memory,
    public now: Date,
  ) {
    this.wrist = openWrist(this.scene)
  }
  get scene(): Scene {
    const now = moment(this.now)
    const logs = [logOf(this.memory)]
    return { faces: facesOn(this.memory.plan!, logs, parseDay(now.date)), mood: moodOn(this.memory.plan!, logs, parseDay(now.date)), ...now }
  }
  do(...inputs: Input[]) {
    for (const input of inputs) {
      const { wrist, acts, feel } = step(this.wrist, input, this.scene)
      this.wrist = wrist
      this.memory = write(this.memory, acts, moment(this.now))
      if (feel) this.felt.push(feel)
    }
    return this.says
  }
  wait(seconds: number) {
    this.now = new Date(this.now.getTime() + seconds * 1000)
    return this.do('tick')
  }
  get says(): string {
    const s = screenOf(this.wrist, this.scene)
    return [s.title, s.mood === undefined ? undefined : `(${s.mood})`, s.big && s.big + (s.small ?? ''), s.word, s.hint, s.options?.map((o) => (o.focus ? `[${o.text}]` : o.text)).join(' '), s.undo && 'Undo'].filter(Boolean).join(' | ')
  }
}

async function worn(hour = 10, setUp?: () => Promise<void>) {
  for (const h of KINDS.slice(0, 7)) await saveHabit(h)
  await setUp?.()
  return new Hand(hear(newMemory('w'), await planOn(TODAY)), clock(TODAY, hour))
}

describe('the watch app', () => {
  it('opens on the habit for this part of the day, and turns through the rest', async () => {
    const w = await worn(20)
    expect(w.says).toBe('Read | 0/20 | Tap to add 5 pages')
    expect(w.do({ turn: 1 })).toBe('No phone in bed | On track | Tap if you slipped')
    expect(w.do({ turn: 1 })).toBe('Water | 0/8 | Tap to add 1 glass')
    expect(w.do({ turn: 1 })).toBe('Coffee | 0/2 | Tap to add 1 cup')
    expect(w.do({ turn: 1 })).toBe('Floss | Not done | Tap when done')
    expect(w.do({ turn: 1 })).toBe('How is today going? | (0) | Tap to rate')
    expect(w.do({ turn: 1 })).toBe('2/6 | done today') // the two limits hold so far
    expect(w.do({ turn: 1 })).toBe('Meditate | 0/10 | Tap to start')
    expect(w.do({ turn: -9 })).toBe('Meditate | 0/10 | Tap to start') // nine places, all the way round
    expect(w.do({ pick: 'floss' })).toBe('Floss | Not done | Tap when done')
    expect(w.do({ pick: 'floss' })).toBe('2/6 | done today')
    expect((await worn(8)).says).toBe('Meditate | 0/10 | Tap to start')
    expect((await worn(14)).says).toBe('Water | 0/8 | Tap to add 1 glass')
  })

  it('logs with a tap and takes it back with another', async () => {
    const w = await worn()
    w.do({ pick: 'floss' })
    expect(w.do('tap')).toBe('Floss | Done | Tap to undo')
    expect(w.felt.at(-1)).toBe('full')
    expect(w.do('tap')).toBe('Floss | Not done | Tap when done')
    w.do({ pick: 'run' })
    expect(w.says).toBe('Run | 0/3 | Tap when done')
    expect(w.do('tap')).toBe('Run | 1/3 | Tap to undo')
    w.do({ pick: 'read' })
    expect(w.do('tap')).toBe('Read | 5/20 | Tap to add 5 pages | Undo')
    expect(w.do('undo')).toBe('Read | 0/20 | Tap to add 5 pages')
    w.do('tap', 'tap', 'tap')
    expect(w.do('tap')).toBe('Read | 20/20 | Tap to change | Undo')
    expect(w.felt.at(-1)).toBe('full')
    expect(w.wait(6)).toBe('Read | 20/20 | Tap to change')
  })

  it('sets an amount with the bezel', async () => {
    const w = await worn(20)
    expect(w.do('hold')).toBe('Read | [Set amount] Rest today')
    expect(w.do('tap')).toBe('Turn to change | 0/20 | Tap to save')
    expect(w.do({ turn: 12 })).toBe('Turn to change | 12/20 | Tap to save')
    expect(w.do({ turn: -20 })).toBe('Turn to change | 0/20 | Tap to save')
    expect(w.do({ turn: 7 }, 'tap')).toBe('Read | 7/20 | Tap to add 5 pages | Undo')
    w.wait(6)
    expect(w.do('hold', 'tap', { turn: 1 }, 'back')).toBe('Read | 7/20 | Tap to add 5 pages')
    expect(w.memory.items).toMatchObject([{ do: 'add', amount: 7 }])
  })

  it('rests a day, and ends the rest', async () => {
    const w = await worn(20)
    expect(w.do('hold', { turn: 1 })).toBe('Read | Set amount [Rest today]')
    expect(w.do('tap')).toBe('Read | Rest day | Tap to end it')
    expect(w.do({ pick: 'read' })).toBe('2/5 | done today')
    expect(w.do({ pick: 'read' }, 'tap')).toBe('Read | 0/20 | Tap to add 5 pages')
  })

  it('asks before it logs a slip', async () => {
    const w = await worn()
    expect(w.do({ pick: 'no-phone-in-bed' }, 'tap')).toBe('No phone in bed | [Still on track] Log a slip')
    expect(w.do('tap')).toBe('No phone in bed | On track | Tap if you slipped')
    expect(w.do('tap', { choose: 1 })).toBe('No phone in bed | Slipped | Tap to undo')
    expect(w.do('tap')).toBe('No phone in bed | On track | Tap if you slipped')
  })

  it('times a habit, and logs the minutes by itself', async () => {
    const w = await worn(8)
    expect(w.do('tap')).toBe('Meditate | 10:00 | Tap to pause')
    expect(w.wait(150)).toBe('Meditate | 7:30 | Tap to pause')
    expect(w.do('tap')).toBe('Paused | 7:30 | [Go on] Save 3 min')
    expect(w.wait(600)).toBe('Paused | 7:30 | [Go on] Save 3 min')
    expect(w.do('back')).toBe('Meditate | 7:30 | Paused. Tap to go on')
    expect(w.do('tap', 'tap')).toBe('Meditate | 7:30 | Tap to pause')
    w.do({ turn: 1 }) // it carries on while another habit is on screen
    expect(w.wait(450)).toBe('Meditate | 10/10 | Tap to change | Undo')
    expect(w.felt.at(-1)).toBe('full')
    expect(w.do('undo')).toBe('Meditate | 0/10 | Tap to start')
  })

  it('saves part of a timer, and drops a false start', async () => {
    const w = await worn(8)
    w.do('tap')
    w.wait(20)
    expect(w.do('tap')).toBe('Paused | 9:40 | [Go on] Stop')
    expect(w.do({ choose: 1 })).toBe('Meditate | 0/10 | Tap to start')
    expect(w.memory.items).toEqual([])
    w.do('tap')
    w.wait(200)
    expect(w.do('tap', { choose: 1 })).toBe('Meditate | 3/10 | Tap to start | Undo')
    expect(w.do('tap')).toBe('Meditate | 7:00 | Tap to pause')
  })

  it('counts a timer for the day it was started on', async () => {
    const w = await worn(8)
    w.now = clock(TODAY, 23, 55)
    w.do({ pick: 'meditate' }, { pick: 'meditate' }, 'tap')
    w.wait(600)
    expect(w.memory.items).toMatchObject([{ do: 'add', amount: 10, date: '2026-12-23', minute: 1439 }])
    expect(w.says).toBe('Meditate | 0/10 | Tap to start | Undo') // a new day, empty again
    w.do('undo')
    expect(w.memory.items.at(-1)).toMatchObject({ do: 'add', amount: -10, date: '2026-12-23' })
  })

  it('doesn’t let a timer that ends disturb a number being set', async () => {
    const w = await worn(8)
    w.do('tap', { pick: 'water' }, 'hold', 'tap', { turn: 4 })
    expect(w.wait(601)).toBe('Turn to change | 4/8 | Tap to save')
    w.do('tap')
    expect(w.memory.items).toMatchObject([{ habit: 'meditate', amount: 10 }, { habit: 'water', amount: 4 }])
  })

  it('rates the day', async () => {
    const w = await worn()
    w.do({ pick: 'floss' }, { turn: 1 })
    expect(w.do('tap')).toBe('Turn to choose | (4) | Good | Tap to save')
    expect(w.do({ turn: 1 })).toBe('Turn to choose | (5) | Great | Tap to save')
    expect(w.do({ turn: 1 }, 'tap')).toBe('Today | (5) | Great | Tap to change')
    expect(w.memory.items).toMatchObject([{ do: 'mood', amount: 5 }])
  })

  it('takes a slow tap for a tap, where there is nothing to choose from', async () => {
    const w = await worn(8)
    expect(w.do('hold', 'tap', { turn: 1 }, 'hold')).toBe('Meditate | 1/10 | Tap to start | Undo')
    expect(w.do('tap', 'hold')).toBe('Paused | 9:00 | [Go on] Stop')
    expect(w.do('back', { pick: 'floss' }, { turn: 1 }, 'hold', 'hold')).toBe('Today | (4) | Good | Tap to change')
    expect(w.memory.items).toMatchObject([{ do: 'add', amount: 1 }, { do: 'mood', amount: 4 }])
  })

  it('says when the day is done, or free', async () => {
    const w = await worn(20)
    for (const f of w.scene.faces) if (f.status !== 'done') w.memory = write(w.memory, [{ do: 'reach', habit: f.habit.id }], moment(w.now))
    w.wrist = openWrist(w.scene)
    expect(w.wrist.at).toBe(COUNT)
    expect(w.says).toBe('All done')
    expect(countOf([])).toEqual({ done: 0, due: 0 })
    expect(screenOf({ at: COUNT }, { ...w.scene, faces: [] })).toEqual({ word: 'Free day', hint: 'Nothing due' })
    expect(screenOf({ at: MOOD }, { ...w.scene, faces: [] }).title).toBe('How is today going?')
  })

  it('shows rest days taken on the phone', async () => {
    const w = await worn(20, () => setRestDay(KINDS[2], TODAY, true))
    expect(w.says).toBe('Water | 0/8 | Tap to add 1 glass')
    expect(w.do({ pick: 'read' })).toBe('Read | Rest day | Tap to end it')
    expect(nextOpen(w.scene.faces, 20 * 60)!.habit.id).toBe('water')
  })
})
