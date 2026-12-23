import { describe, expect, it } from 'vitest'
import type { Habit, Schedule } from '../engine/types'
import { describeSchedule, describeTarget, scheduleInline, stepFor, unitLabel } from './format'

describe('stepFor', () => {
  it.each([
    ['duration', 5, 1],
    ['duration', 10, 5],
    ['duration', 15, 5],
    ['duration', 30, 15],
    ['duration', 45, 15],
    ['duration', 60, 30],
    ['count', 1, 1],
    ['count', 8, 1],
    ['count', 12, 1],
    ['count', 15, 5],
    ['count', 20, 5],
    ['count', 100, 25],
    ['count', 10_000, 2500],
  ] as const)('%s of %d steps by %d', (measure, target, step) => {
    expect(stepFor({ measure, target })).toBe(step)
  })

  it('never takes many taps', () => {
    const taps = (measure: Habit['measure'], target: number) => Math.ceil(target / stepFor({ measure, target }))
    for (let target = 1; target <= 20_000; target++) expect(taps('count', target)).toBeLessThanOrEqual(14)
    for (let target = 1; target <= 240; target++) expect(taps('duration', target)).toBeLessThanOrEqual(9)
  })
})

describe('describing habits', () => {
  it.each<[Schedule, string, string]>([
    [{ type: 'daily' }, 'Every day', 'every day'],
    [{ type: 'weekdays', days: [1, 2, 3, 4, 5] }, 'Weekdays', 'weekdays'],
    [{ type: 'weekdays', days: [1] }, 'Mondays', 'Mondays'],
    [{ type: 'interval', every: 2 }, 'Every other day', 'every other day'],
    [{ type: 'weekly', times: 3 }, '3 times a week', '3 times a week'],
    [{ type: 'weekly', times: 1 }, 'Once a week', 'once a week'],
  ])('%j', (schedule, title, inline) => {
    expect(describeSchedule(schedule)).toBe(title)
    expect(scheduleInline(schedule)).toBe(inline)
  })

  it.each([
    ['glasses', 'glass'],
    ['pages', 'page'],
    ['cups', 'cup'],
    ['poses', 'pose'],
    ['stories', 'story'],
    ['smoothies', 'smoothie'],
    ['dishes', 'dish'],
    ['glass', 'glass'],
    ['km', 'km'],
    [undefined, 'time'],
  ])('1 of %s is a %s', (unit, one) => {
    expect(unitLabel({ measure: 'count', unit }, 1)).toBe(one)
    expect(unitLabel({ measure: 'count', unit }, 2)).toBe(unit ?? 'times')
  })

  it('says what a limit allows', () => {
    const limit = (target: number, measure: Habit['measure'] = 'count') => describeTarget({ kind: 'quit', measure, target, unit: 'cups' } as Habit)
    expect(limit(2)).toBe('At most 2 cups')
    expect(limit(1)).toBe('At most 1 cup')
    expect(limit(0, 'check')).toBe('Avoid entirely')
  })
})
