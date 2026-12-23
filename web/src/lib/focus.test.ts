import 'fake-indexeddb/auto'
import { beforeEach, expect, it } from 'vitest'
import { db, getKV } from '../db/db'
import { clearLocalData, newHabit, saveHabit } from '../db/repo'
import { formatDay, localDay } from '../engine/date'
import { type Focus, cancelFocus, clockText, elapsedMs, extendFocus, finishFocus, minutesOf, pauseFocus, reachedGoal, resumeFocus, startFocus } from './focus'

const MIN = 60_000
const T0 = 1_800_000_000_000
const habit = newHabit({ name: 'Meditate', measure: 'duration', target: 10, unit: 'min' }, 1)
const current = async () => (await getKV<Focus>('focus'))!
const logged = async () => (await db.entries.toArray()).filter((e) => !e.deleted).map((e) => [e.date, e.value])

beforeEach(async () => {
  await clearLocalData()
  await saveHabit(habit)
})

it('counts only the time it was running', async () => {
  await startFocus(habit, 10, localDay(), T0)
  await pauseFocus(T0 + 3 * MIN)
  expect(elapsedMs(await current(), T0 + 60 * MIN)).toBe(3 * MIN)
  await resumeFocus(T0 + 60 * MIN)
  await resumeFocus(T0 + 61 * MIN) // a second tap changes nothing
  expect(elapsedMs(await current(), T0 + 62 * MIN)).toBe(5 * MIN)
  expect(await finishFocus(habit, T0 + 62 * MIN + 29_000)).toBe(5)
  expect(await logged()).toEqual([[formatDay(localDay()), 5]])
  expect(await getKV('focus')).toBeUndefined()
})

it('stops at the goal, so a forgotten timer logs no more than planned', async () => {
  await startFocus(habit, 10, localDay(), T0)
  const later = T0 + 9 * 60 * MIN
  expect(reachedGoal(await current(), later)).toBe(true)
  expect(minutesOf(await current(), later)).toBe(10)
  await extendFocus(later) // "keep going" doesn't count the nine hours
  expect(minutesOf(await current(), later + 5 * MIN)).toBe(15)
  expect(await finishFocus(habit, later + 5 * MIN)).toBe(15)
})

it('logs to the day it started, once, even across midnight and double taps', async () => {
  const day = localDay() - 1
  await startFocus(habit, 30, day, T0)
  const both = await Promise.all([finishFocus(habit, T0 + 20 * MIN), finishFocus(habit, T0 + 20 * MIN)])
  expect(both.sort((a, b) => a - b)).toEqual([0, 20])
  expect(await logged()).toEqual([[formatDay(day), 20]])
})

it('logs nothing for a false start or a cancelled timer', async () => {
  await startFocus(habit, 10, localDay(), T0)
  expect(await finishFocus(habit, T0 + 20_000)).toBe(0)
  await startFocus(habit, 10, localDay(), T0)
  await cancelFocus()
  expect(await finishFocus(habit, T0 + 5 * MIN)).toBe(0)
  expect(await logged()).toEqual([])
})

it('never runs backwards when the clock is changed', async () => {
  await startFocus(habit, 10, localDay(), T0)
  expect(elapsedMs(await current(), T0 - 5 * MIN)).toBe(0)
})

it('writes clocks the way people read them', () => {
  expect([0, 9_999, 65_000, 600_000, 3_725_000].map(clockText)).toEqual(['0:00', '0:09', '1:05', '10:00', '1:02:05'])
})
