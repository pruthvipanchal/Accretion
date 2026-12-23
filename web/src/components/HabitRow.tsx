import { Bell, Check, CornerDownRight, Flame, Moon, Play, X } from 'lucide-react'
import { type Day, localMinute } from '../engine/date'
import { type DayView, statusLine } from '../lib/day'
import { paint } from '../lib/hues'
import { tapOf } from '../lib/log'
import { timeLabel } from '../lib/parse'
import { openSheet } from '../lib/ui'
import { Badge, Ring } from './HabitIcon'

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))

/** The round button on the right. It fills as the habit gets done, and turns solid with a check. */
export function LogButton({ view, today }: { view: DayView; today: Day }) {
  const { status, progress, over } = view
  const tap = tapOf(view, today)
  const done = status === 'done'
  return (
    <button className="log" data-done={done || undefined} data-over={over || undefined} aria-label={tap.label} aria-pressed={tap.kind === 'check' || tap.kind === 'undo' ? done : undefined} onClick={tap.run}>
      <Ring value={progress}>
        {tap.kind === 'add' ? (
          <b>{tap.short}</b>
        ) : status === 'skipped' ? (
          <Moon size={19} aria-hidden />
        ) : over ? (
          <X size={21} strokeWidth={2.6} aria-hidden />
        ) : done ? (
          <Check size={23} strokeWidth={3} aria-hidden />
        ) : tap.kind === 'timer' ? (
          <Play size={17} fill="currentColor" strokeWidth={2} aria-hidden />
        ) : null}
      </Ring>
    </button>
  )
}

export function Streak({ n, unit }: { n: number; unit: string }) {
  if (n < 2) return null
  return (
    <span className="streak">
      <Flame size={14} strokeWidth={2.4} aria-hidden />
      {n}
      {unit === 'day' ? null : ` ${unit}s`}
      <span className="sr-only">{unit === 'day' ? ' day streak' : ' in a row'}</span>
    </span>
  )
}

/** `plain` is for the habit's own page, where its name and streak are already on screen. */
export function HabitRow({ view, today, after, plain }: { view: DayView; today: Day; after?: string; plain?: boolean }) {
  const { habit, day, status, row, hue, over } = view
  const next = day === today && status === 'pending' ? habit.reminders?.find((r) => minutes(r) >= localMinute()) : undefined
  return (
    <li className="row" data-state={status} style={paint(hue)}>
      <button className="row__open" onClick={() => openSheet({ kind: 'day', habitId: habit.id, day })} aria-haspopup="dialog">
        {plain ? null : <Badge habit={habit} hue={hue} />}
        <span className="row__text">
          <span className="row__name">{plain ? 'Today' : habit.name}</span>
          <span className="row__meta">
            <span data-over={over || undefined}>{statusLine(view, today)}</span>
            {plain ? null : <Streak n={row.streak.current} unit={row.streak.unit} />}
            {next ? (
              <span className="row__hint">
                <Bell size={13} aria-hidden /> {timeLabel(next)}
              </span>
            ) : after && status === 'pending' ? (
              <span className="row__hint">
                <CornerDownRight size={13} aria-hidden /> After {after}
              </span>
            ) : null}
          </span>
        </span>
      </button>
      <LogButton view={view} today={today} />
    </li>
  )
}
