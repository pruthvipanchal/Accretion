import { type Day, WEEKDAY_SHORT, dayOfMonth, weekday } from '../engine/date'
import { longDate } from '../lib/format'

export function heatColor(ratio: number, due: number): string {
  if (due === 0) return 'var(--heat-none)'
  if (ratio <= 0) return 'var(--heat-0)'
  if (ratio <= 0.2) return 'var(--heat-1)'
  if (ratio <= 0.4) return 'var(--heat-2)'
  if (ratio <= 0.6) return 'var(--heat-3)'
  if (ratio < 1) return 'var(--heat-4)'
  return 'var(--heat-5)'
}

export function WeekStrip({ today, selected, onSelect, ratioFor }: { today: Day; selected: Day; onSelect: (d: Day) => void; ratioFor: (d: Day) => { ratio: number; due: number } }) {
  const days = Array.from({ length: 7 }, (_, i) => today - 6 + i)
  return (
    <div className="weekstrip" role="group" aria-label="Choose a day to log">
      {days.map((d) => {
        const { ratio, due } = ratioFor(d)
        return (
          <button key={d} aria-pressed={d === selected} onClick={() => onSelect(d)} aria-label={`${d === today ? 'Today' : longDate(d)}, ${due ? `${Math.round(ratio * 100)}% done` : 'nothing due'}`}>
            <span className="weekstrip__dow">{d === today ? 'Today' : WEEKDAY_SHORT[weekday(d)]}</span>
            <span className="weekstrip__date">{dayOfMonth(d)}</span>
            <span className="weekstrip__dot" style={{ background: heatColor(ratio, due) }} />
          </button>
        )
      })}
    </div>
  )
}
