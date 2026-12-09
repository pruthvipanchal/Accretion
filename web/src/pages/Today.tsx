import { Plus } from 'lucide-react'
import { useState } from 'react'
import { Disk, type Orbit } from '../components/Disk'
import { HabitRow } from '../components/HabitRow'
import { SyncBadge } from '../components/Shell'
import { WeekStrip } from '../components/WeekStrip'
import { newHabit, saveHabit } from '../db/repo'
import { type Day, shortLabel } from '../engine/date'
import { credit, isPeriodBased, statusOn } from '../engine/evaluate'
import type { Habit } from '../engine/types'
import { type Model, useModel } from '../hooks/useData'
import { Link } from '../lib/router'

const TEMPLATES: Array<Partial<Habit> & Pick<Habit, 'name'>> = [
  { name: 'Read 10 pages', emoji: '📚', measure: 'count', target: 10, unit: 'pages' },
  { name: 'Drink water', emoji: '💧', measure: 'count', target: 8, unit: 'glasses' },
  { name: 'Meditate', emoji: '🧘', measure: 'duration', target: 10, unit: 'min' },
  { name: 'Work out', emoji: '🏋️', schedule: { type: 'weekly', times: 3 } },
  { name: 'No phone in bed', emoji: '📵', kind: 'quit', target: 0 },
]

function dayRatio(model: Model, d: Day): { ratio: number; due: number } {
  let due = 0
  let done = 0
  for (const h of model.active) {
    if (isPeriodBased(h.schedule)) continue
    const st = statusOn(h, d, model.today, model.logs.get(h.id))
    if (st === 'done' || st === 'missed' || st === 'partial' || st === 'pending') {
      due++
      done += credit(h, model.logs.get(h.id)?.get(d))
    }
  }
  return { ratio: due ? done / due : 0, due }
}

export function Today() {
  const model = useModel()
  const [picked, setPicked] = useState<Day | null>(null)
  if (!model) return null
  const { today, logs, analytics, profile } = model
  const day = picked !== null && picked <= today ? picked : today
  const rows = new Map(analytics.habits.map((r) => [r.id, r]))

  const scheduled: Habit[] = []
  const unscheduled: Habit[] = []
  for (const h of model.active) {
    const st = statusOn(h, day, today, logs.get(h.id))
    if (st === 'not_due' || st === 'outside') unscheduled.push(h)
    else scheduled.push(h)
  }

  const orbits: Orbit[] = scheduled.slice(0, 8).map((h) => {
    const log = logs.get(h.id)
    const status = statusOn(h, day, today, log)
    const row = rows.get(h.id)!
    let progress = status === 'done' ? 1 : status === 'partial' || status === 'pending' ? credit(h, log?.get(day)) : 0
    if (h.kind === 'quit') progress = status === 'done' || status === 'missed' ? 1 : 0
    if (isPeriodBased(h.schedule) && row.period && day === today) progress = Math.min(1, row.period.hits / row.period.required)
    return { habit: h, status, progress, streak: row.streak }
  })

  const counted = scheduled.filter((h) => !isPeriodBased(h.schedule))
  const done = counted.filter((h) => statusOn(h, day, today, logs.get(h.id)) === 'done').length
  const isToday = day === today

  return (
    <>
      <header className="topbar">
        <SyncBadge />
        <Link className="level-link" to="/profile">
          Level {profile.level.level}
          <strong>{profile.level.title}</strong>
        </Link>
      </header>

      <div className="today-head">
        <h1>{isToday ? 'Today' : shortLabel(day)}</h1>
        {model.active.length ? (
          <Link className="btn" to="/habits/new">
            <Plus size={18} aria-hidden /> New habit
          </Link>
        ) : null}
      </div>

      <Disk orbits={orbits} level={profile.level.level} />
      {model.active.length ? (
        <div className="disk__caption">
          <div className="disk__count">
            {done} of {counted.length}
          </div>
          <p className="muted">{isToday ? 'done today' : `done on ${shortLabel(day)}`}</p>
        </div>
      ) : null}

      {model.active.length ? (
        <WeekStrip today={today} selected={day} onSelect={setPicked} ratioFor={(d) => dayRatio(model, d)} />
      ) : null}

      {model.active.length === 0 ? (
        <section className="empty">
          <h2>Your disk is empty</h2>
          <p>Every habit becomes an orbit. Start with something small enough to do on your worst day. Tap a starter to add it, or create your own.</p>
          <div className="templates">
            {TEMPLATES.map((t, i) => (
              <button key={t.name} className="chip" onClick={() => saveHabit(newHabit(t, i + 1))}>
                {t.emoji} {t.name}
              </button>
            ))}
          </div>
          <div className="row-actions">
            <Link className="btn btn--primary" to="/habits/new">
              Create a habit
            </Link>
          </div>
        </section>
      ) : (
        <ul className="habits" aria-label={isToday ? 'Habits for today' : `Habits for ${shortLabel(day)}`}>
          {scheduled.map((h) => {
            const log = logs.get(h.id)
            const row = rows.get(h.id)!
            return (
              <HabitRow
                key={h.id}
                habit={h}
                day={day}
                status={statusOn(h, day, today, log)}
                agg={log?.get(day)}
                streak={row.streak}
                period={isPeriodBased(h.schedule) ? row.period : undefined}
              />
            )
          })}
        </ul>
      )}

      {unscheduled.length ? (
        <section className="section">
          <div className="section__head">
            <h3>Not scheduled {isToday ? 'today' : 'this day'}</h3>
          </div>
          <ul className="list">
            {unscheduled.map((h) => (
              <li key={h.id}>
                <Link to={`/habits/${h.id}`} className="muted" style={{ textDecoration: 'none' }}>
                  {h.emoji ? `${h.emoji} ` : ''}
                  {h.name}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

    </>
  )
}
