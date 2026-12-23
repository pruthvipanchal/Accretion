import { useLayoutEffect, useRef } from 'react'
import { type Day, MONTH_SHORT, WEEKDAY_SHORT, dayOfMonth, monthOf, weekday } from '../engine/date'
import { Ring } from './Ring'

/** Every recent day with how full it was. Scrolls sideways; tap one to look at it or log it. */
export function DayStrip({ today, days, selected, onSelect, totals }: { today: Day; days: number; selected: Day; onSelect: (d: Day) => void; totals: (d: Day) => { done: number; due: number; ratio: number } }) {
  const strip = useRef<HTMLDivElement>(null)

  // Bring the chosen day into view: at first, when it changes, and when the
  // phone is turned and the days get wider or narrower.
  const show = () => {
    const box = strip.current
    const chosen = box?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (!box || !chosen) return
    const left = chosen.offsetLeft
    if (left < box.scrollLeft || left + chosen.offsetWidth > box.scrollLeft + box.clientWidth) box.scrollLeft = left - box.clientWidth + chosen.offsetWidth
  }
  useLayoutEffect(show, [selected, days])
  useLayoutEffect(() => {
    const sized = new ResizeObserver(show)
    sized.observe(strip.current!)
    return () => sized.disconnect()
  }, [])

  return (
    <div className="strip" ref={strip} role="group" aria-label="Choose a day">
      {Array.from({ length: days }, (_, i) => today - days + 1 + i).map((d) => {
        const t = totals(d)
        const [month, name] = [MONTH_SHORT[monthOf(d)], WEEKDAY_SHORT[weekday(d)]]
        const first = dayOfMonth(d) === 1
        const top = d === today ? 'Today' : first ? month : name
        // Starts with the words on the button, so voice control can find it.
        const label = `${top} ${dayOfMonth(d)} ${top === month ? name : month}, ${t.due ? `${t.done} of ${t.due} done` : 'nothing scheduled'}`
        return (
          <button key={d} aria-pressed={d === selected} onClick={() => onSelect(d)} aria-label={label}>
            <span className="strip__top">{top}</span>{' '}
            <Ring value={t.ratio} size={36} stroke={3} tone={t.ratio >= 1 ? 'gold' : 'amber'}>
              {dayOfMonth(d)}
            </Ring>
          </button>
        )
      })}
    </div>
  )
}
