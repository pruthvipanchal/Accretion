import { useLayoutEffect, useRef } from 'react'
import { type Day, MONTH_SHORT, WEEKDAY_NAMES, dayOfMonth, monthOf, weekStartOf, weekday } from '../engine/date'

/** One week at a time, each day with a bar for how much of it was done. Swipe for earlier weeks. */
export function WeekStrip({ today, weeks, weekStart, chosen, onChoose, totals }: { today: Day; weeks: number; weekStart: number; chosen: Day; onChoose: (d: Day) => void; totals: (d: Day) => { done: number; due: number; ratio: number } }) {
  const strip = useRef<HTMLDivElement>(null)
  const first = weekStartOf(today, weekStart) - (weeks - 1) * 7

  // Keep the chosen day's week in view: at first, when it changes, and when the
  // phone is turned and the weeks get wider or narrower.
  const show = () => {
    const box = strip.current
    if (box) box.scrollLeft = Math.floor((chosen - first) / 7) * box.clientWidth
  }
  useLayoutEffect(show, [chosen, first])
  const latest = useRef(show)
  latest.current = show
  useLayoutEffect(() => {
    const sized = new ResizeObserver(() => latest.current())
    sized.observe(strip.current!)
    return () => sized.disconnect()
  }, [])

  return (
    <div className="weeks" ref={strip} role="group" aria-label="Choose a day">
      {Array.from({ length: weeks }, (_, w) => (
        <div key={w} className="week">
          {Array.from({ length: 7 }, (_, i) => {
            const d = first + w * 7 + i
            const ahead = d > today
            const t = ahead ? { done: 0, due: 0, ratio: 0 } : totals(d)
            const name = WEEKDAY_NAMES[weekday(d)]
            return (
              <button
                key={d}
                aria-pressed={d === chosen}
                aria-current={d === today ? 'date' : undefined}
                disabled={ahead}
                onClick={() => onChoose(d)}
                aria-label={`${name} ${dayOfMonth(d)} ${MONTH_SHORT[monthOf(d)]}, ${ahead ? 'still to come' : t.due ? `${t.done} of ${t.due} done` : 'nothing scheduled'}`}
              >
                <span data-letter={name[0]} />
                <b>{dayOfMonth(d)}</b>
                <i data-none={!t.due || undefined}>
                  <em style={{ width: `${t.ratio * 100}%` }} />
                </i>
              </button>
            )
          })}
        </div>
      ))}
    </div>
  )
}
