import { Plus } from 'lucide-react'
import { useEffect, useMemo, useRef } from 'react'
import { DayStrip } from '../components/DayStrip'
import { Disk } from '../components/Disk'
import { HabitCard, badge } from '../components/HabitCard'
import { MoodCard, moodOn } from '../components/MoodCard'
import { addHabit } from '../components/QuickAdd'
import { Ring } from '../components/Ring'
import { SyncBadge } from '../components/Shell'
import { type Day, shortLabel } from '../engine/date'
import { isPeriodBased, startOf } from '../engine/evaluate'
import { type Model, useModel } from '../hooks/useData'
import { type DayView, byDaypart, dayTotals, isScheduled, orbitOf, viewDay } from '../lib/day'
import { describeSchedule, scheduleInline } from '../lib/format'
import { parseHabitText } from '../lib/parse'
import { Link } from '../lib/router'
import { openSheet, pickDay, toast, usePicked } from '../lib/ui'

const STARTERS = ['📚 Read 10 pages', '💧 Drink 8 glasses of water', '🧘 Meditate 10 min every morning', '🏋️ Work out 3x a week', '📵 No phone in bed'].map((t) => parseHabitText(t)!)

/** How far back the day strip reaches. */
const REACH = 84

function headline(views: DayView[], done: number, due: number, isToday: boolean): string {
  const left = due - done
  if (!due) return views.length ? 'Nothing fixed today, only flexible goals' : 'Nothing scheduled'
  if (!left) return isToday ? 'Perfect day. Everything due is done' : 'A perfect day'
  if (!isToday) return `${left} not done`
  const open = views.filter((v) => v.status === 'pending' && v.row.streak.unit === 'day' && v.row.streak.current >= 3).sort((a, b) => b.row.streak.current - a.row.streak.current)[0]
  if (open) return `${open.habit.name} keeps a ${open.row.streak.current}-day streak`
  return left === 1 ? 'One more for a perfect day' : `${left} more for a perfect day`
}

export function Today() {
  const model = useModel()
  const picked = usePicked()
  if (!model) return null
  const day = picked?.on === model.today ? picked.day : model.today
  return model.habits.length ? <DayPage model={model} day={day} /> : <Welcome model={model} />
}

function LevelLink({ model }: { model: Model }) {
  const { level } = model.profile
  return (
    <Link className="level-link" to="/profile" aria-label={`Level ${level.level}, ${level.title}`}>
      <Ring value={level.progress} size={40} stroke={3} tone="gold">
        {level.level}
      </Ring>
    </Link>
  )
}

function DayPage({ model, day }: { model: Model; day: Day }) {
  const { today } = model
  const isToday = day === today
  // Everything tracked on that day, including habits archived since.
  const views = useMemo(() => model.habits.map((h) => viewDay(model, h, day)), [model, day])
  const scheduled = views.filter(isScheduled)
  const resting = views.filter((v) => v.status === 'not_due' && !v.row.archived)
  const totals = dayTotals(model, day)
  const orbits = useMemo(() => scheduled.slice(0, 8).map(orbitOf), [views])
  const groups = byDaypart(scheduled, (v) => v.habit)
  const names = new Map(model.habits.map((h) => [h.id, h.name]))
  const first = Math.min(...model.habits.map(startOf))
  const days = Math.max(7, Math.min(REACH, today - first + 1))
  const perfect = totals.due > 0 && totals.done === totals.due

  // The last check-in often happens down the list, out of sight of the disk.
  const before = useRef({ day, perfect })
  useEffect(() => {
    if (isToday && perfect && before.current.day === day && !before.current.perfect && window.scrollY > 200) {
      toast('That makes it a perfect day', { icon: '✨', action: { label: 'See it', run: () => window.scrollTo({ top: 0, behavior: 'smooth' }) } })
    }
    before.current = { day, perfect }
  }, [day, isToday, perfect])

  return (
    <div className="today">
      <div className="today__side">
        <header className="topbar">
          <div>
            <h1 className="topbar__title">{isToday ? 'Today' : shortLabel(day)}</h1>
            {isToday ? <SyncBadge /> : null}
          </div>
          <span className="topbar__right">
            {isToday ? null : (
              <button className="btn btn--small" onClick={() => pickDay(today, today)}>
                Back to today
              </button>
            )}
            <LevelLink model={model} />
          </span>
        </header>

        <section className="hero" data-perfect={perfect || undefined} aria-label="Progress">
          <Disk orbits={orbits} level={model.profile.level.level} perfect={perfect} />
          <div className="hero__text">
            <p className="hero__count">
              {totals.done}
              <small> of {totals.due}</small>
            </p>
            <p>{headline(scheduled, totals.done, totals.due, isToday)}</p>
          </div>
        </section>

        <DayStrip today={today} days={days} selected={day} onSelect={(d) => pickDay(d, today)} totals={(d) => dayTotals(model, d)} />
        <MoodCard key={day} day={day} today={today} mood={moodOn(model.moods, day)} />
      </div>

      <div className="today__main">
        {groups.map((g) => {
          const fixed = g.items.filter((v) => !isPeriodBased(v.habit.schedule))
          return (
            <section key={g.id} className="group">
              {groups.length > 1 || g.id ? (
                <h2 className="group__head">
                  {g.label}
                  {fixed.length ? (
                    <span>
                      {fixed.filter((v) => v.status === 'done').length} of {fixed.length}
                    </span>
                  ) : null}
                </h2>
              ) : null}
              <ul className="habits">
                {g.items.map((v) => (
                  <HabitCard key={v.habit.id} view={v} today={today} anchor={v.habit.stackAfter ? names.get(v.habit.stackAfter) : undefined} />
                ))}
              </ul>
            </section>
          )
        })}
        {scheduled.length ? null : (
          <div className="empty">
            <h2>{isToday ? 'A free day' : 'Nothing was scheduled'}</h2>
            <p>{isToday ? 'None of your habits are due today. Rest is part of the orbit.' : 'None of your habits were due on this day.'}</p>
          </div>
        )}

        {resting.length ? (
          <section className="group">
            <h2 className="group__head">Not scheduled {isToday ? 'today' : 'this day'}</h2>
            <ul className="resting">
              {resting.map((v) => (
                <li key={v.habit.id}>
                  <Link to={`/habits/${v.habit.id}`}>
                    <span aria-hidden>{badge(v.habit)}</span> {v.habit.name}
                    <span className="muted small">{describeSchedule(v.habit.schedule)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {isToday ? (
          <div className="today__foot">
            <button className="btn btn--ghost" onClick={() => openSheet({ kind: 'add' })}>
              <Plus size={18} aria-hidden /> New habit
            </button>
            <Link className="btn btn--ghost" to="/habits">
              Arrange
            </Link>
          </div>
        ) : null}
      </div>
    </div>
  )
}

function Welcome({ model }: { model: Model }) {
  return (
    <>
      <header className="topbar">
        <div>
          <h1 className="topbar__title">Today</h1>
          <SyncBadge />
        </div>
        <span className="topbar__right">
          <LevelLink model={model} />
        </span>
      </header>
      <section className="hero">
        <Disk orbits={[]} level={1} />
        <div className="hero__text">
          <p>Every habit becomes an orbit. Small days add up to something massive.</p>
        </div>
      </section>
      <section className="empty">
        <h2>Start with one</h2>
        <p>Pick something small enough to do on your worst day.</p>
        <ul className="starters">
          {STARTERS.map((s) => (
            <li key={s.name}>
              <button onClick={() => addHabit(model.habits, s)}>
                <Ring value={s.kind === 'quit' ? 1 : 0.25} tone={s.kind === 'quit' ? 'ice' : 'amber'}>
                  {badge(s)}
                </Ring>
                <span>
                  <strong>{s.name}</strong>
                  <span className="muted small">{s.measure === 'check' ? describeSchedule(s.schedule) : `${s.target} ${s.unit}, ${scheduleInline(s.schedule)}`}</span>
                </span>
                <Plus size={22} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
        <div className="row-actions">
          <button className="btn btn--primary btn--block" onClick={() => openSheet({ kind: 'add' })}>
            Write your own
          </button>
        </div>
      </section>
    </>
  )
}
