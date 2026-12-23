// The one tap that logs a habit, wherever it is offered: a row, the dial, the
// habit's page. What it does follows from the habit, so it is worked out once.
import { addAmount, captureDay, setRestDay, toggleDone } from '../db/repo'
import type { Day } from '../engine/date'
import { isPeriodBased } from '../engine/evaluate'
import type { Habit } from '../engine/types'
import { type DayView, stepOf } from './day'
import { amount, unitLabel } from './format'
import { buzz, openSheet, toast } from './ui'

export interface Tap {
  kind: 'check' | 'undo' | 'add' | 'timer' | 'open' | 'rest'
  /** On a wide button: "Add 5 pages". */
  text: string
  /** For a screen reader, with the habit's name. */
  label: string
  /** On a small round button: "+5". */
  short?: string
  run: () => void
}

export function tapOf(v: DayView, today: Day): Tap {
  const { habit, day, status, value } = v
  const { name } = habit
  const quit = habit.kind === 'quit'
  const open = () => openSheet({ kind: 'day', habitId: habit.id, day })
  if (status === 'skipped') return { kind: 'rest', text: 'End rest day', label: `End the rest day for ${name}`, run: () => void setRestDay(habit, day, false) }
  // Nothing to log on a good day, so a stray tap can't record a slip.
  if (quit && habit.target === 0) return { kind: 'open', text: value > 0 ? 'Change' : 'I slipped', label: `${name}: ${value > 0 ? 'slipped' : 'on track'}. Open`, run: open }
  if (habit.measure === 'check' || isPeriodBased(habit.schedule)) {
    const done = status === 'done'
    return {
      kind: done ? 'undo' : 'check',
      text: done ? 'Undo' : 'Mark done',
      label: done ? `Mark ${name} not done` : `Mark ${name} done`,
      run: () => {
        buzz(done ? 6 : 14)
        void toggleDone(habit, day)
      },
    }
  }
  if (status === 'done' && !quit) return { kind: 'open', text: 'Change', label: `${name} is done. Change the amount`, run: open }
  if (habit.measure === 'duration' && !quit && day === today) return { kind: 'timer', text: 'Start timer', label: `Start a timer for ${name}`, run: () => openSheet({ kind: 'focus', habitId: habit.id }) }
  const step = stepOf(v)
  return {
    kind: 'add',
    text: `Add ${amount(step)} ${unitLabel(habit, step)}`,
    label: `Add ${amount(step)} ${unitLabel(habit, step)} to ${name}`,
    short: `+${amount(step)}`,
    run: () => {
      buzz(value + step >= habit.target && !quit ? 14 : 6)
      void addAmount(habit, day, step)
    },
  }
}

/** Logs a slip on something being avoided, with a way back. */
export async function logSlip(habit: Habit, day: Day): Promise<void> {
  const undo = await captureDay(habit, day)
  await addAmount(habit, day, 1)
  toast('Slip logged. One day doesn’t undo the rest', { action: { label: 'Undo', run: undo } })
}
