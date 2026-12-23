import { Bell, Check, CornerDownRight, Flame, Play, Plus, Snowflake, Undo2 } from 'lucide-react'
import { type Day, localMinute } from '../engine/date'
import { isPeriodBased } from '../engine/evaluate'
import type { Habit } from '../engine/types'
import { addAmount, captureDay, setRestDay, toggleDone } from '../db/repo'
import type { DayView } from '../lib/day'
import { amount, stepFor, unitLabel } from '../lib/format'
import { timeLabel } from '../lib/parse'
import { buzz, openSheet, toast } from '../lib/ui'
import { Ring } from './Ring'

export const badge = (h: Pick<Habit, 'name' | 'emoji'>) => h.emoji || <b>{h.name.charAt(0).toUpperCase()}</b>

/** Logs a slip on something being avoided, with a way back. */
export async function logSlip(habit: Habit, day: Day): Promise<void> {
  const undo = await captureDay(habit, day)
  await addAmount(habit, day, 1)
  toast('Slip logged. One day doesn’t undo the rest.', { action: { label: 'Undo', run: undo } })
}

/** The one-tap control on the right of a card. */
function Action({ view, today }: { view: DayView; today: Day }) {
  const { habit, day, status, value } = view
  const quit = habit.kind === 'quit'
  const done = status === 'done'
  const details = () => openSheet({ kind: 'day', habitId: habit.id, day })

  if (status === 'skipped') {
    return (
      <button className="pill" onClick={() => setRestDay(habit, day, false)} aria-label={`Undo the rest day for ${habit.name}`}>
        <Undo2 size={16} aria-hidden /> Resting
      </button>
    )
  }
  if (quit && habit.target === 0) {
    return value > 0 ? (
      <button className="pill pill--ember" onClick={details}>
        {value === 1 ? 'Slipped' : `${amount(value)} slips`}
      </button>
    ) : (
      <button className="pill pill--ice" onClick={() => logSlip(habit, day)} aria-label={`Log a slip for ${habit.name}`}>
        Slip?
      </button>
    )
  }
  if (habit.measure === 'check' || isPeriodBased(habit.schedule)) {
    return (
      <button
        className="check"
        aria-pressed={done}
        aria-label={done ? `Mark ${habit.name} not done` : `Mark ${habit.name} done`}
        onClick={() => {
          buzz(done ? 6 : 14)
          void toggleDone(habit, day)
        }}
      >
        <Check size={24} strokeWidth={3} aria-hidden />
      </button>
    )
  }
  if (done && !quit) {
    return (
      <button className="check" aria-pressed="true" aria-label={`${habit.name} is done. Change the amount`} onClick={details}>
        <Check size={24} strokeWidth={3} aria-hidden />
      </button>
    )
  }
  // The last tap lands on the target instead of jumping past it.
  const step = quit ? 1 : Math.min(stepFor(habit), Math.max(habit.target - value, 0.1))
  return (
    <span className="habit__buttons">
      {habit.measure === 'duration' && !quit && day === today ? (
        <button className="add" onClick={() => openSheet({ kind: 'focus', habitId: habit.id })} aria-label={`Start a timer for ${habit.name}`}>
          <Play size={20} aria-hidden />
        </button>
      ) : null}
      <button
        className={`add${quit ? ' add--ice' : ''}`}
        aria-label={`Add ${amount(step)} ${unitLabel(habit, step)} to ${habit.name}`}
        onClick={() => {
          buzz(value + step >= habit.target && !quit ? 14 : 6)
          void addAmount(habit, day, step)
        }}
      >
        {step === 1 ? <Plus size={24} strokeWidth={2.5} aria-hidden /> : <b>+{amount(step)}</b>}
      </button>
    </span>
  )
}

export function HabitCard({ view, today, anchor, title }: { view: DayView; today: Day; anchor?: string; title?: string }) {
  const { habit, day, status, value, row, period, progress, tone } = view
  const quit = habit.kind === 'quit'
  const { streak } = row
  const nextReminder = day === today && status === 'pending' ? habit.reminders?.find((r) => minutesOf(r) >= localMinute()) : undefined

  let plan: string
  if (status === 'skipped') plan = 'Rest day, streak safe'
  else if (period) plan = `${period.hits} of ${period.required} this ${habit.schedule.type === 'monthly' ? 'month' : 'week'}`
  else if (habit.measure !== 'check' && (habit.target > 0 || !quit)) plan = `${amount(value)} of ${amount(habit.target)} ${unitLabel(habit, habit.target)}${quit ? ' used' : ''}`
  else if (quit) plan = value > 0 ? 'Slipped' : 'Clean so far'
  else plan = status === 'done' ? 'Done' : day === today ? 'Not done yet' : 'Not logged'

  return (
    <li className="habit" data-kind={habit.kind} data-state={status}>
      <button className="habit__open" onClick={() => openSheet({ kind: 'day', habitId: habit.id, day })} aria-haspopup="dialog">
        <Ring value={progress} tone={tone}>
          {badge(habit)}
        </Ring>
        <span className="habit__text">
          <span className="habit__name">{title ?? habit.name}</span>
          <span className="habit__meta">
            <span>{plan}</span>
            {streak.current > 1 ? (
              <span className={quit ? 'streak streak--ice' : 'streak'}>
                {quit ? <Snowflake size={13} aria-hidden /> : <Flame size={13} aria-hidden />}
                {streak.current}
                <span className="sr-only">
                  {' '}
                  {streak.unit} streak
                </span>
                {streak.unit === 'day' ? '' : ` ${streak.unit}s`}
              </span>
            ) : null}
            {nextReminder ? (
              <span className="with-icon">
                <Bell size={12} aria-hidden /> {timeLabel(nextReminder)}
              </span>
            ) : anchor && status === 'pending' ? (
              <span className="with-icon">
                <CornerDownRight size={12} aria-hidden /> after {anchor}
              </span>
            ) : null}
          </span>
        </span>
      </button>
      <Action view={view} today={today} />
    </li>
  )
}

const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3))
