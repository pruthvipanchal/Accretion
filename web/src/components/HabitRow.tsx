import { Check, Minus, Plus, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { addAmount, setRestDay, toggleDone } from '../db/repo'
import type { Day } from '../engine/date'
import { type DayAgg, isPeriodBased } from '../engine/evaluate'
import type { DayStatus, Habit, Streak } from '../engine/types'
import type { PeriodProgress } from '../engine/analytics'
import { haptic } from '../lib/haptics'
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

export function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1)
}

/** The control that logs a habit for a day: a check, a stepper or a slip button. */
export function HabitAction({ habit, day, status, agg, size = 'm' }: { habit: Habit; day: Day; status: DayStatus; agg: DayAgg | undefined; size?: 'm' | 'l' }) {
  const [pop, setPop] = useState(false)
  const value = agg?.value ?? 0
  const quit = habit.kind === 'quit'
  const done = status === 'done'
  const celebrate = () => {
    haptic()
    setPop(true)
  }
  const popProps = { 'data-pop': pop || undefined, onAnimationEnd: () => setPop(false) }

  if (status === 'skipped') {
    return (
      <button className="slip" onClick={() => setRestDay(habit, day, false)}>
        <Undo2 size={16} aria-hidden /> Undo rest
      </button>
    )
  }
  if (quit && habit.target === 0) {
    return value > 0 ? (
      <button className="slip slip--slipped" onClick={() => addAmount(habit, day, -1)} aria-label={`Remove a slip from ${habit.name}`}>
        <Undo2 size={16} aria-hidden /> {value > 1 ? `${value} slips` : 'Slipped'}
      </button>
    ) : (
      <button
        className="slip"
        onClick={() => {
          haptic([10, 40, 10])
          void addAmount(habit, day, 1)
        }}
      >
        Log slip
      </button>
    )
  }
  if (habit.measure === 'check' || isPeriodBased(habit.schedule)) {
    return (
      <button
        className={`check${quit ? ' check--ice' : ''}${size === 'l' ? ' check--l' : ''}`}
        aria-pressed={done}
        aria-label={done ? `Mark ${habit.name} not done` : `Mark ${habit.name} done`}
        onClick={() => {
          if (!done) celebrate()
          void toggleDone(habit, day)
        }}
        {...popProps}
      >
        {done ? <Check size={size === 'l' ? 28 : 22} strokeWidth={3} aria-hidden /> : null}
      </button>
    )
  }
  const step = stepFor(habit)
  const unit = unitLabel(habit, step)
  return (
    <div className="stepper">
      <button className="icon-btn icon-btn--soft" onClick={() => addAmount(habit, day, -step)} aria-label={`Subtract ${step} ${unit} from ${habit.name}`} disabled={value <= 0}>
        <Minus size={20} aria-hidden />
      </button>
      <button
        className={`check${quit ? ' check--ice' : ''}${size === 'l' ? ' check--l' : ''}`}
        aria-pressed={quit ? value <= habit.target && value > 0 : done}
        aria-label={`Add ${step} ${unit} to ${habit.name}`}
        onClick={() => {
          if (!quit && !done && value + step >= habit.target) celebrate()
          else haptic(8)
          void addAmount(habit, day, step)
        }}
        {...popProps}
      >
        {done && !quit ? <Check size={size === 'l' ? 28 : 22} strokeWidth={3} aria-hidden /> : <Plus size={22} strokeWidth={2.5} aria-hidden />}
      </button>
    </div>
  )
}

export function HabitRow({ habit, day, status, agg, streak, period }: Props) {
  const value = agg?.value ?? 0
  const quit = habit.kind === 'quit'
  const meta: string[] = []

  if (streak.current > 0 && streak.unit === 'day') meta.push(quit ? `${streak.current} days clean` : `${streak.current}-day streak`)
  if (streak.current > 0 && streak.unit !== 'day') meta.push(`${streak.current}-${streak.unit} streak`)
  if (period) meta.push(`${period.hits} of ${period.required} this ${habit.schedule.type === 'monthly' ? 'month' : 'week'}`)
  if (habit.measure !== 'check' && !quit) meta.push(`${fmt(value)} of ${fmt(habit.target)} ${unitLabel(habit, habit.target)}`)
  if (quit && habit.target > 0) meta.push(`${fmt(value)} of ${fmt(habit.target)} ${unitLabel(habit, habit.target)} max`)
  if (status === 'skipped') meta.push('Rest day')

  const progress = habit.measure !== 'check' && !quit && habit.target > 0 ? Math.min(1, value / habit.target) : null

  return (
    <li className="habit" data-state={status} data-kind={habit.kind}>
      <span className="habit__orb" data-kind={habit.kind} data-state={status} aria-hidden />
      <Link className="habit__body" to={`/habits/${habit.id}`}>
        <span className="habit__name">
          {habit.emoji ? <span className="habit__emoji">{habit.emoji}</span> : null}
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
        {progress !== null && status !== 'done' && progress > 0 ? (
          <span className="habit__progress" aria-hidden>
            <span style={{ width: `${progress * 100}%` }} />
          </span>
        ) : null}
      </Link>
      <HabitAction habit={habit} day={day} status={status} agg={agg} />
    </li>
  )
}
