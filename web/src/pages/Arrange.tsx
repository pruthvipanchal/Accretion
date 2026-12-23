import { ArrowDown, ArrowUp, GripVertical, Undo2 } from 'lucide-react'
import { type PointerEvent, useEffect, useRef, useState } from 'react'
import { HabitIcon } from '../components/HabitIcon'
import { TopBar } from '../components/Shell'
import { archiveHabit, moveHabit } from '../db/repo'
import type { Daypart, Habit } from '../engine/types'
import { useModel } from '../hooks/useData'
import { DAYPARTS, hueOf } from '../lib/day'
import { describeSchedule } from '../lib/format'
import { paint } from '../lib/hues'
import { Link } from '../lib/router'
import { buzz, openSheet } from '../lib/ui'

type Row = { part: Daypart | ''; label: string } | { habit: Habit }

interface Drag {
  id: string
  from: number
  to: number
  dy: number
  height: number
}

/** Puts a habit at `to` in the list with its headings, which also decides its time of day. */
function drop(rows: Row[], from: number, to: number) {
  const moved = rows[from]
  if (!('habit' in moved) || to === from) return
  const rest = rows.filter((_, i) => i !== from)
  let part: Daypart | '' = ''
  let index = 0
  const group: Habit[] = []
  rest.forEach((r, i) => {
    if (i < to) {
      if ('part' in r) {
        part = r.part
        index = 0
      } else index++
    }
  })
  for (const r of rest) if ('habit' in r && (r.habit.daypart ?? '') === part) group.push(r.habit)
  void moveHabit([...group, moved.habit], moved.habit.id, index, { daypart: part || undefined })
}

export function Arrange() {
  const model = useModel()
  const list = useRef<HTMLUListElement>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const grab = useRef<{ y: number; scroll: number; centers: number[]; at: number } | null>(null)

  const habits = model?.active ?? []
  const rows: Row[] = DAYPARTS.flatMap((p) => [{ part: p.id, label: p.label }, ...habits.filter((h) => (h.daypart ?? '') === p.id).map((habit) => ({ habit }))])

  const follow = () => {
    const g = grab.current
    if (!g) return
    const dy = g.at - g.y + window.scrollY - g.scroll
    setDrag((d) => {
      if (!d) return d
      const center = g.centers[d.from] + dy
      const above = g.centers.filter((c, i) => i !== d.from && c < center).length
      return { ...d, dy, to: Math.max(1, above) }
    })
  }

  // Scroll along when the finger nears the top or bottom.
  useEffect(() => {
    if (!drag) return
    const t = setInterval(() => {
      const y = grab.current?.at ?? 0
      const by = y < 90 ? -10 : y > window.innerHeight - 130 ? 10 : 0
      if (by) {
        window.scrollBy(0, by)
        follow()
      }
    }, 16)
    return () => clearInterval(t)
  }, [!!drag])

  if (!model) return null

  const start = (e: PointerEvent<HTMLElement>, from: number, id: string) => {
    if (!e.isPrimary || e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const boxes = [...list.current!.children].map((c) => c.getBoundingClientRect())
    grab.current = { y: e.clientY, at: e.clientY, scroll: window.scrollY, centers: boxes.map((b) => b.top + b.height / 2) }
    setDrag({ id, from, to: from, dy: 0, height: boxes[from].height + 8 })
    buzz(8)
  }
  const move = (e: PointerEvent) => {
    if (!grab.current) return
    grab.current.at = e.clientY
    follow()
  }
  const end = (e: PointerEvent) => {
    if (!grab.current || !drag) return
    grab.current = null
    if (e.type === 'pointerup') drop(rows, drag.from, drag.to)
    setDrag(null)
  }
  const shift = (i: number) => {
    if (!drag) return undefined
    if (i === drag.from) return { translate: `0 ${drag.dy}px` }
    if (drag.to > drag.from && i > drag.from && i <= drag.to) return { translate: `0 ${-drag.height}px` }
    if (drag.to < drag.from && i >= drag.to && i < drag.from) return { translate: `0 ${drag.height}px` }
    return undefined
  }

  const archived = model.habits.filter((h) => h.archivedOn && !habits.includes(h))
  return (
    <>
      <TopBar showBack title="Arrange" />
      <p className="intro">Drag habits into the order you do them. The ring and your watch follow it.</p>
      {habits.length ? (
        <ul className="arrange" ref={list} data-dragging={drag ? '' : undefined}>
          {rows.map((r, i) =>
            'habit' in r ? (
              <li key={r.habit.id} className="arrange__habit" data-held={drag?.id === r.habit.id || undefined} style={shift(i)}>
                <button className="arrange__grip" onPointerDown={(e) => start(e, i, r.habit.id)} onPointerMove={move} onPointerUp={end} onPointerCancel={end} aria-hidden tabIndex={-1}>
                  <GripVertical size={20} />
                </button>
                <Link to={`/habits/${r.habit.id}`} style={paint(hueOf(model, r.habit.id))}>
                  <HabitIcon habit={r.habit} />
                  <span>
                    {r.habit.name}
                    <small>{describeSchedule(r.habit.schedule)}</small>
                  </span>
                </Link>
                <button className="icon-btn" onClick={() => drop(rows, i, i - 1)} disabled={i <= 1} aria-label={`Move ${r.habit.name} up`}>
                  <ArrowUp size={18} aria-hidden />
                </button>
                <button className="icon-btn" onClick={() => drop(rows, i, i + 1)} disabled={i === rows.length - 1} aria-label={`Move ${r.habit.name} down`}>
                  <ArrowDown size={18} aria-hidden />
                </button>
              </li>
            ) : (
              <li key={`part-${r.part}`} className="arrange__part" style={shift(i)}>
                {r.label}
              </li>
            ),
          )}
        </ul>
      ) : (
        <div className="empty">
          <h2>No active habits</h2>
          <div className="actions actions--center">
            <button className="btn btn--primary" onClick={() => openSheet({ kind: 'add' })}>
              Add a habit
            </button>
          </div>
        </div>
      )}
      {archived.length ? (
        <section className="group">
          <h2>Archived</h2>
          <ul className="quiet">
            {archived.map((h) => (
              <li key={h.id}>
                <Link to={`/habits/${h.id}`} style={paint(hueOf(model, h.id))}>
                  <HabitIcon habit={h} size={20} />
                  <span>{h.name}</span>
                </Link>
                <button className="btn btn--small" onClick={() => archiveHabit(h, null)} aria-label={`Restore ${h.name}`}>
                  <Undo2 size={15} aria-hidden /> Restore
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  )
}
