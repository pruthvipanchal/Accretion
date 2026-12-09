import { Check, Minus, Plus, Undo2 } from 'lucide-react'
import { addAmount, setRestDay, toggleDone } from '../db/repo'
import type { Day } from '../engine/date'
import { type DayAgg, isPeriodBased } from '../engine/evaluate'
import type { DayStatus, Habit, Streak } from '../engine/types'
import type { PeriodProgress } from '../engine/analytics'
import { Link } from '../lib/router'
import { stepFor, unitLabel } from '../lib/format'

interface Props {
  habit: Habit
  day: Day
  status: DayStatus
  agg: DayAgg | undefined
  streak: Streak
  period?: PeriodProgress
}

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1)
}

export function HabitRow({ habit, day, status, agg, streak, period }: Props) {
  const value = agg?.value ?? 0
  const quit = habit.kind === 'quit'
  const done = status === 'done'
  const meta: string[] = []

  if (streak.current > 0 && streak.unit === 'day') meta.push(quit ? `${streak.current} days clean` : `${streak.current}-day streak`)
  if (streak.current > 0 && streak.unit !== 'day') meta.push(`${streak.current}-${streak.unit} streak`)
  if (period) meta.push(`${period.hits} of ${period.required} this ${habit.schedule.type === 'monthly' ? 'month' : 'week'}`)
  if (habit.measure !== 'check' && !quit) meta.push(`${fmt(value)} of ${fmt(habit.target)} ${unitLabel(habit, habit.target)}`)
  if (quit && habit.target > 0) meta.push(`${fmt(value)} of ${fmt(habit.target)} ${unitLabel(habit, habit.target)} max`)
  if (status === 'skipped') meta.push('Rest day')

  let action
  if (status === 'skipped') {
    action = (
      <button className="slip" onClick={() => setRestDay(habit, day, false)}>
        <Undo2 size={16} aria-hidden /> Undo rest
      </button>
    )
  } else if (quit && habit.target === 0) {
    action =
      value > 0 ? (
        <button className="slip" onClick={() => addAmount(habit, day, -1)} aria-label={`Remove a slip from ${habit.name}`}>
          <Undo2 size={16} aria-hidden /> {value > 1 ? `${value} slips` : 'Slipped'}
        </button>
      ) : (
        <button className="slip" onClick={() => addAmount(habit, day, 1)}>
          Log slip
        </button>
      )
  } else if (habit.measure === 'check' || isPeriodBased(habit.schedule)) {
    action = (
      <button
        className={`check${quit ? ' check--ice' : ''}`}
        aria-pressed={done}
        aria-label={done ? `Mark ${habit.name} not done` : `Mark ${habit.name} done`}
        onClick={() => toggleDone(habit, day)}
      >
        {done ? <Check size={22} strokeWidth={3} aria-hidden /> : null}
      </button>
    )
  } else {
    const step = stepFor(habit)
    action = (
      <div className="stepper">
        <button className="icon-btn" onClick={() => addAmount(habit, day, -step)} aria-label={`Subtract ${step} from ${habit.name}`} disabled={value <= 0}>
          <Minus size={20} aria-hidden />
        </button>
        <button
          className={`check${quit ? ' check--ice' : ''}`}
          aria-pressed={quit ? value <= habit.target && value > 0 : done}
          aria-label={`Add ${step} to ${habit.name}`}
          onClick={() => addAmount(habit, day, step)}
        >
          <Plus size={22} strokeWidth={2.5} aria-hidden />
        </button>
      </div>
    )
  }

  return (
    <li className="habit">
      <span className="habit__orb" data-kind={habit.kind} data-state={status} aria-hidden />
      <Link className="habit__body" to={`/habits/${habit.id}`}>
        <span className="habit__name">
          {habit.emoji ? `${habit.emoji} ` : ''}
          {habit.name}
        </span>
        <span className="habit__meta">
          {meta.map((m, i) => (
            <span key={m} className={i === 0 && streak.current > 0 ? 'habit__streak' : undefined}>
              {m}
            </span>
          ))}
          {meta.length === 0 ? <span>{quit ? 'Stay clean today' : 'Not done yet'}</span> : null}
        </span>
      </Link>
      {action}
    </li>
  )
}
