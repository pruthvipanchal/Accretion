import { describe, expect, it } from 'vitest'
import type { Habit } from '../engine/types'
import { parseHabit } from '../engine/validate'
import { newHabit } from '../db/repo'
import { type Draft, parseHabitText } from './parse'

const daily = { type: 'daily' as const }
const check = { kind: 'build' as const, measure: 'check' as const, target: 1 }
const quit = { kind: 'quit' as const, measure: 'check' as const, target: 0 }
const count = (target: number, unit?: string) => ({ kind: 'build' as const, measure: 'count' as const, target, ...(unit ? { unit } : {}) })
const minutes = (target: number) => ({ kind: 'build' as const, measure: 'duration' as const, target, unit: 'min' })
const on = (...days: number[]) => ({ type: 'weekdays' as const, days })
const weekly = (times: number) => ({ type: 'weekly' as const, times })

const CASES: Array<[string, Draft]> = [
  // The basics
  ['Meditate', { name: 'Meditate', emoji: '🧘', ...check, schedule: daily }],
  ['  floss   daily ', { name: 'Floss', emoji: '🪥', ...check, schedule: daily }],
  ['Read 20 pages every weekday at 9pm', { name: 'Read', emoji: '📚', ...count(20, 'pages'), schedule: on(1, 2, 3, 4, 5), daypart: 'evening', reminders: ['21:00'] }],
  ['Drink 8 glasses of water a day', { name: 'Drink water', emoji: '💧', ...count(8, 'glasses'), schedule: daily }],
  ['drink 8 glasses', { name: 'Drink water', emoji: '💧', ...count(8, 'glasses'), schedule: daily }],
  ['Meditate for 10 minutes every morning', { name: 'Meditate', emoji: '🧘', ...minutes(10), schedule: daily, daypart: 'morning' }],
  ['🎻 Practice violin 30 min', { name: 'Practice violin', emoji: '🎻', ...minutes(30), schedule: daily }],
  // Amounts
  ['Walk 10,000 steps', { name: 'Walk', emoji: '🚶', ...count(10000, 'steps'), schedule: daily }],
  ['10k steps', { name: 'Steps', emoji: '🚶', ...count(10000), schedule: daily }],
  ['50 push-ups', { name: 'Push-ups', emoji: '🏋️', ...count(50), schedule: daily }],
  ['do fifty push ups', { name: 'Push ups', emoji: '🏋️', ...count(50), schedule: daily }],
  ['Take 2 pills at 8am and 8pm', { name: 'Take pills', emoji: '💊', ...count(2), schedule: daily, reminders: ['08:00', '20:00'] }],
  ['Eat 5 fruits and vegetables', { name: 'Eat fruits and vegetables', emoji: '🥗', ...count(5), schedule: daily }],
  ['Study Spanish for an hour', { name: 'Study Spanish', emoji: '🗣️', ...minutes(60), schedule: daily }],
  ['Guitar half an hour', { name: 'Guitar', emoji: '🎸', ...minutes(30), schedule: daily }],
  ['Deep work 1h30', { name: 'Deep work', ...minutes(90), schedule: daily }],
  ['Deep work 1.5 hours on weekdays', { name: 'Deep work', ...minutes(90), schedule: on(1, 2, 3, 4, 5) }],
  ['20-minute walk after lunch', { name: 'Walk after lunch', emoji: '🚶', ...minutes(20), schedule: daily, daypart: 'afternoon' }],
  ['Swim 400m', { name: 'Swim 400m', emoji: '🏊', ...check, schedule: daily }],
  ['Run 5k', { name: 'Run 5k', emoji: '🏃', ...check, schedule: daily }],
  ['Brush teeth twice a day', { name: 'Brush teeth', emoji: '🪥', ...count(2, 'times'), schedule: daily }],
  ['Stretch 5 minutes 3 times a day', { name: 'Stretch', emoji: '🤸', ...minutes(15), schedule: daily }],
  // Schedules
  ['Gym 3x a week', { name: 'Gym', emoji: '🏋️', ...check, schedule: weekly(3) }],
  ['Run 5 km 3 times per week', { name: 'Run', emoji: '🏃', ...count(5, 'km'), schedule: weekly(3) }],
  ['gym four days a week', { name: 'Gym', emoji: '🏋️', ...check, schedule: weekly(4) }],
  ['Call mom every Sunday', { name: 'Call mom', emoji: '📞', ...check, schedule: on(0) }],
  ['Call mom weekly', { name: 'Call mom', emoji: '📞', ...check, schedule: weekly(1) }],
  ['Weekly review', { name: 'Weekly review', emoji: '🗒️', ...check, schedule: weekly(1) }],
  ['Weekly review on Fridays at 4', { name: 'Weekly review', emoji: '🗒️', ...check, schedule: on(5), daypart: 'afternoon', reminders: ['16:00'] }],
  ['Yoga mon, wed and fri', { name: 'Yoga', emoji: '🤸', ...check, schedule: on(1, 3, 5) }],
  ['Yoga MWF at 7', { name: 'Yoga', emoji: '🤸', ...check, schedule: on(1, 3, 5), daypart: 'morning', reminders: ['07:00'] }],
  ['Journal monday to thursday', { name: 'Journal', emoji: '✍️', ...check, schedule: on(1, 2, 3, 4) }],
  ['Night shift stretch fri-mon', { name: 'Night shift stretch', emoji: '🤸', ...check, schedule: on(0, 1, 5, 6), daypart: 'evening' }],
  ['Long hike on weekends', { name: 'Long hike', emoji: '🚶', ...check, schedule: on(0, 6) }],
  ['Water the plants every other day', { name: 'Water the plants', emoji: '💧', ...check, schedule: { type: 'interval', every: 2 } }],
  ['Change sheets every 2 weeks', { name: 'Change sheets', ...check, schedule: { type: 'interval', every: 14 } }],
  ['Fast every 3rd day', { name: 'Fast', ...check, schedule: { type: 'interval', every: 3 } }],
  ['Budget twice a month', { name: 'Budget', emoji: '💰', ...check, schedule: { type: 'monthly', times: 2 } }],
  ['Sunday roast', { name: 'Sunday roast', ...check, schedule: daily }],
  ['Get some sun', { name: 'Get some sun', ...check, schedule: daily }],
  ['Check in with Sam', { name: 'Check in with Sam', ...check, schedule: daily }],
  // Times
  ['Read before bed at 10', { name: 'Read before bed', emoji: '📚', ...check, schedule: daily, daypart: 'evening', reminders: ['22:00'] }],
  ['Vitamins at 07:30', { name: 'Vitamins', emoji: '💊', ...check, schedule: daily, daypart: 'morning', reminders: ['07:30'] }],
  ['Walk at noon', { name: 'Walk', emoji: '🚶', ...check, schedule: daily, daypart: 'afternoon', reminders: ['12:00'] }],
  ['Remind me to stretch at 3 p.m. every day', { name: 'Stretch', emoji: '🤸', ...check, schedule: daily, daypart: 'afternoon', reminders: ['15:00'] }],
  // Quitting and limits
  ['No smoking', { name: 'No smoking', emoji: '🚭', ...quit, schedule: daily }],
  ['no alcohol on weekdays', { name: 'No alcohol', emoji: '🍷', ...quit, schedule: on(1, 2, 3, 4, 5) }],
  ["Don't check phone in bed", { name: "Don't check phone in bed", emoji: '📵', ...quit, schedule: daily, daypart: 'evening' }],
  ['Max 2 coffees a day', { name: 'Limit coffees', emoji: '☕', kind: 'quit', measure: 'count', target: 2, unit: 'coffees', schedule: daily }],
  ['no more than 3 snacks between meals', { name: 'Limit snacks between meals', emoji: '🍬', kind: 'quit', measure: 'count', target: 3, schedule: daily }],
  ['Limit coffee to 2 cups', { name: 'Limit coffee', emoji: '☕', kind: 'quit', measure: 'count', target: 2, unit: 'cups', schedule: daily }],
  ['no more than 30 minutes of social media', { name: 'Limit social media', emoji: '📵', kind: 'quit', measure: 'duration', target: 30, unit: 'min', schedule: daily }],
  ['Screen time under 2 hours', { name: 'Limit screen time', emoji: '📵', kind: 'quit', measure: 'duration', target: 120, unit: 'min', schedule: daily }],
  ['No sugar 5 days a week', { name: 'No sugar', emoji: '🍬', ...quit, schedule: daily }],
]

describe('type-to-add', () => {
  it.each(CASES)('%s', (text, want) => {
    const got = parseHabitText(text)
    expect(got).toEqual(want)
    // Whatever it understands has to be a habit the server accepts.
    expect(parseHabit(newHabit(got!, 1))).not.toBeNull()
  })

  it('stacks on a habit that exists, and otherwise keeps the words', () => {
    const coffee: Habit = newHabit({ name: 'Morning coffee ☕' }, 1)
    const habits = [newHabit({ name: 'Gym' }, 0), coffee]
    expect(parseHabitText('Journal for 5 min after coffee', habits)).toMatchObject({ name: 'Journal', target: 5, stackAfter: coffee.id })
    expect(parseHabitText('After my morning coffee, journal', habits)).toMatchObject({ name: 'Journal', stackAfter: coffee.id })
    expect(parseHabitText('After dinner, walk', habits)).toMatchObject({ name: 'Walk after dinner', daypart: 'evening' })
    expect(parseHabitText('Journal after coffee')).toEqual({ name: 'Journal after coffee', emoji: '☕', ...check, schedule: daily })
  })

  it('puts a stacked habit in the same part of the day', () => {
    const habits = [newHabit({ name: 'Meditate', daypart: 'morning' }, 0)]
    expect(parseHabitText('Stretch 10 min after meditate', habits)).toMatchObject({ name: 'Stretch', daypart: 'morning', stackAfter: habits[0].id })
    expect(parseHabitText('Stretch after meditate at 7', habits)).toMatchObject({ daypart: 'morning', reminders: ['07:00'] })
    expect(parseHabitText('Stretch after meditate at 9pm', habits)).toMatchObject({ daypart: 'evening', reminders: ['21:00'] })
    expect(parseHabitText('Stretch every evening after meditate', habits)).toMatchObject({ daypart: 'evening' })
  })

  it('believes a clock time over a hint in the name', () => {
    expect(parseHabitText('Read in bed at 7am')).toMatchObject({ daypart: 'morning', reminders: ['07:00'] })
    expect(parseHabitText('Read in bed at 9')).toMatchObject({ daypart: 'evening', reminders: ['21:00'] })
  })

  it('needs something to call the habit', () => {
    for (const text of ['', '   ', 'every day', 'at 9pm', '💧', ', and']) expect(parseHabitText(text)).toBeNull()
  })

  it('never throws and never makes an invalid habit, whatever is typed', () => {
    const words = 'no max limit to 0 1 9 99999999 12:75 25:00 am pm x times a day week every other 3rd mon-fri sun at @ after coffee , - of pages min h 1h99 half an hour 👩‍👩‍👧‍👦 ∞ "'.split(' ')
    let seed = 7
    const pick = () => words[(seed = (seed * 16807) % 2147483647) % words.length]
    for (let i = 0; i < 4000; i++) {
      const text = Array.from({ length: 1 + (i % 9) }, pick).join(' ')
      const draft = parseHabitText(text)
      if (draft) expect(parseHabit(newHabit(draft, 1)), text).not.toBeNull()
    }
  })
})
