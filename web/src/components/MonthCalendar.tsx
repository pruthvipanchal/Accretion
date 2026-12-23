import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { MONTH_SHORT, WEEKDAY_SHORT, dayOfMonth, formatDay, monthOf, monthStart, nextMonthStart, shortLabel, weekStartOf } from '../engine/date'
import { credit, startOf, statusOn } from '../engine/evaluate'
import type { DayStatus, Habit } from '../engine/types'
import type { Model } from '../hooks/useData'
import { openSheet } from '../lib/ui'

const SAY: Record<DayStatus, string> = { done: 'done', partial: 'partly done', missed: 'missed', skipped: 'rest day', pending: 'open', idle: 'not done', not_due: 'not scheduled', outside: 'not tracked' }

/** One month of a habit. Every tracked day opens its day sheet, so the past can be corrected. */
export function MonthCalendar({ model, habit }: { model: Model; habit: Habit }) {
  const { today, weekStart } = model
  const [month, setMonth] = useState(() => monthStart(today))
  const log = model.logs.get(habit.id)
  const next = nextMonthStart(month)
  const lead = month - weekStartOf(month, weekStart)
  const days = Array.from({ length: next - month }, (_, i) => month + i)
  const noted = new Set(model.entries.filter((e) => e.habitId === habit.id && e.note).map((e) => e.date))
  const quit = habit.kind === 'quit'

  return (
    <div className="calendar">
      <div className="calendar__nav">
        <button className="icon-btn" onClick={() => setMonth(monthStart(month - 1))} disabled={month <= startOf(habit)} aria-label="Previous month">
          <ChevronLeft size={22} aria-hidden />
        </button>
        <strong aria-live="polite">
          {MONTH_SHORT[monthOf(month)]} {formatDay(month).slice(0, 4)}
        </strong>
        <button className="icon-btn" onClick={() => setMonth(next)} disabled={next > today} aria-label="Next month">
          <ChevronRight size={22} aria-hidden />
        </button>
      </div>
      <div className="calendar__grid">
        {Array.from({ length: 7 }, (_, i) => (
          <span key={i} className="calendar__dow" aria-hidden>
            {WEEKDAY_SHORT[(weekStart + i) % 7]}
          </span>
        ))}
        {Array.from({ length: lead }, (_, i) => (
          <span key={`lead-${i}`} />
        ))}
        {days.map((d) => {
          const status = d > today ? 'outside' : statusOn(habit, d, today, log)
          const part = status === 'partial' || status === 'pending' ? credit(habit, log?.get(d)) : 0
          return (
            <button
              key={d}
              className="calendar__day"
              data-state={status}
              data-quit={quit || undefined}
              data-today={d === today || undefined}
              disabled={status === 'outside'}
              onClick={() => openSheet({ kind: 'day', habitId: habit.id, day: d })}
              aria-label={`${shortLabel(d)}, ${quit && status === 'missed' ? 'slipped' : SAY[status]}${noted.has(formatDay(d)) ? ', has a note' : ''}`}
              style={part ? { ['--part' as string]: `${Math.round(part * 100)}%` } : undefined}
            >
              {dayOfMonth(d)}
              {noted.has(formatDay(d)) ? <i aria-hidden /> : null}
            </button>
          )
        })}
      </div>
      <p className="muted small">Tap a day to log it, rest it or add a note.</p>
    </div>
  )
}
