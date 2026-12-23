import { ArrowUpDown, Plus } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AllDone, Dial, type DialPiece } from '../components/Dial'
import { Badge, HabitIcon } from '../components/HabitIcon'
import { HabitRow } from '../components/HabitRow'
import { MoodCard, moodOn } from '../components/MoodCard'
import { addHabit } from '../components/QuickAdd'
import { StatusPill, TopBar } from '../components/Shell'
import { WeekStrip } from '../components/WeekStrip'
import { type Day, weekStartOf } from '../engine/date'
import { startOf } from '../engine/evaluate'
import { type Model, useModel } from '../hooks/useData'
import { type DayView, byDaypart, dayTotals, hasAmount, isScheduled, statusLine, viewDay } from '../lib/day'
import { amount, describeSchedule, longDay, scheduleInline } from '../lib/format'
import { freeHue, paint } from '../lib/hues'
import { tapOf } from '../lib/log'
import { parseHabitText } from '../lib/parse'
import { Link } from '../lib/router'
import { openSheet, pickDay, toast, usePicked } from '../lib/ui'

const STARTERS = ['💧 Drink 8 glasses of water', '📚 Read 10 pages', '🧘 Meditate 10 min every morning', '🏋️ Work out 3x a week', '🚶 Walk 20 min', '📵 No phone in bed'].map((t) => parseHabitText(t)!)

/** How many weeks back the strip goes. */
const WEEKS = 12

export function Today() {
  const model = useModel()
  const picked = usePicked()
  if (!model) return null
  const day = picked?.on === model.today ? picked.day : model.today
  return model.habits.length ? <DayPage model={model} day={day} /> : <Welcome model={model} />
}

const pieceOf = (v: DayView, today: Day): DialPiece => ({
  id: v.habit.id,
  name: v.habit.name,
  emoji: v.habit.emoji,
  hue: v.hue,
  progress: v.progress,
  dots: v.period ? { hits: v.period.hits, of: v.period.required } : undefined,
  resting: v.status === 'skipped',
  says: statusLine(v, today),
})

function DayPage({ model, day }: { model: Model; day: Day }) {
  const { today, weekStart } = model
  const isToday = day === today
  // Everything tracked on that day, including habits archived since.
  const views = useMemo(() => model.habits.map((h) => viewDay(model, h, day)), [model, day])
  const groups = byDaypart(views.filter(isScheduled), (v) => v.habit)
  const resting = views.filter((v) => v.status === 'not_due' && !v.row.archived)
  const totals = dayTotals(model, day)
  const closed = totals.due > 0 && totals.done === totals.due
  const names = new Map(model.habits.map((h) => [h.id, h.name]))
  const first = Math.min(...model.habits.map(startOf))
  const weeks = Math.max(1, Math.min(WEEKS, (weekStartOf(today, weekStart) - weekStartOf(first, weekStart)) / 7 + 1))

  // The last check-in often happens down the list, out of sight of the ring.
  const before = useRef({ day, closed })
  useEffect(() => {
    if (isToday && closed && before.current.day === day && !before.current.closed && window.scrollY > 200) {
      toast('All done for today', { action: { label: 'See it', run: () => window.scrollTo({ top: 0, behavior: 'smooth' }) } })
    }
    before.current = { day, closed }
  }, [day, isToday, closed])

  return (
    <div className="today">
      <div className="today__side">
        <TopBar
          title={isToday ? 'Today' : longDay(day).replace(/ \w+$/, '')}
          note={isToday ? longDay(day) : longDay(day).split(' ')[2]}
          right={
            isToday ? (
              <StatusPill />
            ) : (
              <button className="btn btn--small" onClick={() => pickDay(today, today)}>
                Back to today
              </button>
            )
          }
        />
        <WeekStrip today={today} weeks={weeks} weekStart={weekStart} chosen={day} onChoose={(d) => pickDay(d, today)} totals={(d) => dayTotals(model, d)} />
        <DayDial key={day} views={groups.flatMap((g) => g.items)} today={today} totals={totals} closed={closed} />
      </div>

      <div className="today__main">
        {groups.map((g) => (
          <section key={g.id} className="group">
            {groups.length > 1 || g.id ? <h2>{g.label}</h2> : null}
            <ul className="rows">
              {g.items.map((v) => (
                <HabitRow key={v.habit.id} view={v} today={today} after={v.habit.stackAfter ? names.get(v.habit.stackAfter) : undefined} />
              ))}
            </ul>
          </section>
        ))}
        {groups.length ? null : (
          <div className="empty">
            <h2>{isToday ? 'A free day' : 'Nothing was scheduled'}</h2>
            <p>{isToday ? 'None of your habits are due today.' : 'None of your habits were due on this day.'}</p>
          </div>
        )}
        <MoodCard key={day} day={day} today={today} mood={moodOn(model.moods, day)} />

        {resting.length ? (
          <section className="group">
            <h2>{isToday ? 'Not today' : 'Not on this day'}</h2>
            <ul className="quiet">
              {resting.map((v) => (
                <li key={v.habit.id}>
                  <Link to={`/habits/${v.habit.id}`} style={paint(v.hue)}>
                    <HabitIcon habit={v.habit} size={20} />
                    <span>{v.habit.name}</span>
                    <small>{describeSchedule(v.habit.schedule)}</small>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {isToday ? (
          <div className="actions actions--center">
            <button className="btn" onClick={() => openSheet({ kind: 'add' })}>
              <Plus size={19} aria-hidden /> New habit
            </button>
            <Link className="btn" to="/habits">
              <ArrowUpDown size={17} aria-hidden /> Arrange
            </Link>
          </div>
        ) : null}
      </div>
    </div>
  )
}

function DayDial({ views, today, totals, closed }: { views: DayView[]; today: Day; totals: { done: number; due: number }; closed: boolean }) {
  const [chosen, choose] = useState<string | null>(null)
  const view = views.find((v) => v.habit.id === chosen)

  // The habit in the middle steps back once it is left alone.
  useEffect(() => {
    if (!chosen) return
    const t = setTimeout(() => choose(null), 12_000)
    return () => clearTimeout(t)
  }, [chosen, view?.value, view?.status])

  return (
    <Dial pieces={views.map((v) => pieceOf(v, today))} closed={closed && !view} chosen={view ? chosen : null} onChoose={choose} label={totals.due ? `${totals.done} of ${totals.due} done` : 'Nothing fixed on this day'}>
      {view ? (
        <Chosen view={view} today={today} />
      ) : closed ? (
        <AllDone />
      ) : totals.due ? (
        <>
          <p className="dial__count">
            {totals.done}
            <small>/{totals.due}</small>
          </p>
          <span className="dial__caption">{views[0].day === today ? 'done today' : 'done'}</span>
        </>
      ) : (
        <>
          <p className="dial__word">Free day</p>
          <span className="dial__caption">{views.length ? 'Only weekly goals' : 'Nothing due'}</span>
        </>
      )}
    </Dial>
  )
}

/** One habit in the middle of the ring, with the button that logs it. */
function Chosen({ view, today }: { view: DayView; today: Day }) {
  const { habit, value, period } = view
  const tap = tapOf(view, today)
  const numbers = period ? [period.hits, period.required] : hasAmount(habit) ? [value, habit.target] : null
  return (
    <div className="dial__habit" style={paint(view.hue)}>
      <span className="dial__name">{habit.name}</span>
      {numbers ? (
        <p className="dial__count" data-long={amount(numbers[0]).length + amount(numbers[1]).length > 4 || undefined}>
          {amount(numbers[0])}
          <small>/{amount(numbers[1])}</small>
        </p>
      ) : (
        <p className="dial__word">{statusLine(view, today).replace(' yet', '')}</p>
      )}
      <button className="btn btn--hue btn--small" onClick={tap.run} aria-label={tap.label}>
        {tap.text}
      </button>
    </div>
  )
}

function Welcome({ model }: { model: Model }) {
  return (
    <div className="today">
      <div className="today__side">
        <TopBar title="Today" note={longDay(model.today)} right={<StatusPill />} />
        <Dial pieces={[]} label="No habits yet">
          <button className="dial__add" onClick={() => openSheet({ kind: 'add' })}>
            <Plus size={40} strokeWidth={2.4} aria-hidden />
            Add a habit
          </button>
        </Dial>
      </div>
      <div className="today__main">
        <section className="group">
          <h2 className="welcome__title">Pick one to start</h2>
          <p className="muted">Choose something small. Each habit becomes a piece of the ring, and doing it fills the piece in.</p>
          <ul className="tiles">
            {STARTERS.map((s) => {
              const hue = freeHue(s, [])
              return (
                <li key={s.name}>
                  <button style={paint(hue)} onClick={() => addHabit(model, s)}>
                    <Badge habit={s} hue={hue} solid />
                    <strong>{s.name}</strong>
                    <span>{s.measure === 'check' ? describeSchedule(s.schedule) : `${s.target} ${s.unit}, ${scheduleInline(s.schedule)}`}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      </div>
    </div>
  )
}
