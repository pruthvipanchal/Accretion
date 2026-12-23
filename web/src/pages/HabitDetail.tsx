import { Archive, ChevronLeft, Pencil, Trash2, Undo2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { type Bar, Bars, ChartCard, StrengthChart } from '../components/charts'
import { HabitIcon } from '../components/HabitIcon'
import { HabitRow } from '../components/HabitRow'
import { MonthCalendar } from '../components/MonthCalendar'
import { TopBar } from '../components/Shell'
import { archiveHabit, deleteHabit } from '../db/repo'
import { formatHour, rating } from '../engine/coach'
import { type Day, MONTH_SHORT, WEEKDAY_NAMES, formatDay, monthOf, parseDay, shortLabel } from '../engine/date'
import { isPeriodBased, periods, strengthSeries } from '../engine/evaluate'
import { AUTOMATIC, forecast } from '../engine/forecast'
import type { MoodLink } from '../engine/mood'
import { weeklyRates } from '../engine/trend'
import type { Habit } from '../engine/types'
import { type Model, useModel } from '../hooks/useData'
import { viewDay } from '../lib/day'
import { capital, describeTarget, pct, scheduleInline, streakLabel } from '../lib/format'
import { paint } from '../lib/hues'
import { timeLabel } from '../lib/parse'
import { Link, back } from '../lib/router'
import { openSheet, toast } from '../lib/ui'

export function HabitDetail({ id }: { id: string }) {
  const model = useModel()
  if (!model) return null
  const habit = model.habits.find((h) => h.id === id)
  if (!habit) {
    return (
      <>
        <TopBar showBack />
        <div className="empty">
          <h2>Habit not found</h2>
          <p>It may have been deleted on another device.</p>
        </div>
      </>
    )
  }
  return <Detail model={model} habit={habit} />
}

function Detail({ model, habit }: { model: Model; habit: Habit }) {
  const { today } = model
  const view = viewDay(model, habit, today)
  const { row } = view
  const quit = habit.kind === 'quit'
  const archived = !!habit.archivedOn
  const anchor = model.habits.find((h) => h.id === habit.stackAfter)
  const facts = [describeTarget(habit), scheduleInline(habit.schedule), ...(habit.reminders ?? []).map(timeLabel), anchor ? `after ${anchor.name}` : ''].filter(Boolean)

  const archive = async () => {
    // Leave today out unless something was already logged on it.
    const last = model.logs.get(habit.id)?.has(today) ? today : today - 1
    await archiveHabit(habit, last)
    back()
    toast(`${habit.name} archived`, { action: { label: 'Undo', run: () => void archiveHabit(habit, null) } })
  }

  const unit = (n: number) => streakLabel(n, row.streak.unit).split(' ')[1]
  return (
    <div className="detail" style={paint(view.hue)}>
      <header className="cover">
        <div className="cover__bar">
          <button className="icon-btn" onClick={() => back()} aria-label="Back">
            <ChevronLeft size={28} aria-hidden />
          </button>
          <Link className="btn btn--small" to={`/habits/${habit.id}/edit`}>
            <Pencil size={16} aria-hidden /> Edit
          </Link>
        </div>
        <span className="cover__icon">
          <HabitIcon habit={habit} size={40} />
        </span>
        <h1>{habit.name}</h1>
        <p>
          {capital(facts.join(', '))}
          {archived ? '. Archived' : ''}
        </p>
        <dl>
          <div>
            <dt>Streak</dt>
            <dd>
              {row.streak.current} <small>{unit(row.streak.current)}</small>
            </dd>
          </div>
          <div>
            <dt>Best</dt>
            <dd>
              {row.streak.longest} <small>{unit(row.streak.longest)}</small>
            </dd>
          </div>
          <div>
            <dt>This month</dt>
            <dd>{row.rate30 < 0 ? '–' : pct(row.rate30)}</dd>
          </div>
          <div>
            <dt>{quit ? 'Good days' : 'Times done'}</dt>
            <dd>{row.totalDone}</dd>
          </div>
        </dl>
      </header>

      {archived ? null : (
        <ul className="rows detail__today" aria-label="Today">
          <HabitRow view={view} today={today} plain />
        </ul>
      )}
      {habit.description ? <p className="detail__why">{habit.description}</p> : null}

      <div className="columns">
        <Forecast model={model} habit={habit} archived={archived} />
        <section className="card">
          <header className="card__head">
            <h2>Calendar</h2>
          </header>
          <MonthCalendar model={model} habit={habit} />
        </section>
        <Weeks model={model} habit={habit} />
        <Patterns model={model} habit={habit} />
        <Notes model={model} habit={habit} />
      </div>

      <div className="actions actions--center">
        {archived ? (
          <button className="btn" onClick={() => archiveHabit(habit, null)}>
            <Undo2 size={16} aria-hidden /> Restore
          </button>
        ) : (
          <button className="btn" onClick={archive}>
            <Archive size={16} aria-hidden /> Archive
          </button>
        )}
        <button
          className="btn btn--danger"
          onClick={() =>
            openSheet({
              kind: 'confirm',
              title: `Delete ${habit.name}?`,
              body: 'It disappears from every device, with its whole history. To stop tracking but keep the history, archive it instead.',
              action: 'Delete habit',
              danger: true,
              run: async () => {
                await deleteHabit(habit.id)
                back()
              },
            })
          }
        >
          <Trash2 size={16} aria-hidden /> Delete
        </button>
      </div>
    </div>
  )
}

/** Strength so far, and what a chosen pace would make of it. */
function Forecast({ model, habit, archived }: { model: Model; habit: Habit; archived: boolean }) {
  const { today, weekStart } = model
  const log = model.logs.get(habit.id)
  const row = model.analytics.habits.find((r) => r.id === habit.id)!
  const pace = row.rate30 < 0 ? 0.8 : Math.round(row.rate30 * 20) / 20
  const [rate, setRate] = useState<number | null>(null)
  const chosen = rate ?? Math.max(0.05, pace)
  const past = useMemo(() => {
    const all = strengthSeries(habit, log, today, weekStart)
    const recent = all.slice(-120)
    // The series ends at the last scheduled day; carry it to today.
    return !recent.length ? [{ date: today, score: 0 }] : recent[recent.length - 1].date < today && !archived ? [...recent, { date: today, score: row.strength }] : recent
  }, [habit, log, today, weekStart, archived, row.strength])
  const ahead = useMemo(() => (archived ? [] : forecast(habit, log, today, weekStart, chosen, 730)), [habit, log, today, weekStart, chosen, archived])
  const reach = ahead.find((p) => p.score >= AUTOMATIC)?.date
  const horizon = Math.min(180, Math.max(60, reach ? reach - today + 14 : 90))
  const future = ahead.filter((p) => p.date <= today + horizon)
  const later = future[future.length - 1]
  const quit = habit.kind === 'quit'

  let verdict: string
  if (row.strength >= AUTOMATIC && chosen >= AUTOMATIC) verdict = 'It mostly runs on its own already. Keep this up and it stays that way.'
  else if (reach && reach > today) verdict = `It should run on its own from around ${dateWithYear(reach, today)}.`
  else if (later && later.score < row.strength - 0.02) verdict = `It would fade to about ${pct(later.score)} by ${dateWithYear(later.date, today)}.`
  else if (later) verdict = `It would settle near ${pct(later.score)}, so it would still take some effort.`
  else verdict = ''

  const rows = [...past, ...future.filter((p) => p.date > today)].filter((_, i, all) => i % Math.ceil(all.length / 40) === 0 || i === all.length - 1)
  return (
    <ChartCard
      title={`Strength ${pct(row.strength)}`}
      note="Grows each time you do it. At 80% it mostly runs on its own"
      table={{ head: ['Day', 'Strength'], rows: rows.map((p) => [`${shortLabel(p.date)}${p.date > today ? ' (forecast)' : ''}`, pct(p.score)]) }}
    >
      {past.length > 1 || future.length > 1 ? (
        <StrengthChart past={past} future={future} rate={chosen} caption={`Strength is ${pct(row.strength)} now. ${verdict}`} />
      ) : (
        <p className="muted">The line starts with your first check-in.</p>
      )}
      {archived ? null : (
        <div className="whatif">
          <label>
            <span>
              {quit ? 'If you stay on track' : 'If you do it'} <b>{pct(chosen)}</b> of the time
              {rate === null && row.rate30 >= 0 ? <span className="muted"> (your pace now)</span> : null}
            </span>
            <input type="range" min={5} max={100} step={5} value={Math.round(chosen * 100)} onChange={(e) => setRate(Number(e.target.value) / 100)} style={{ ['--at' as string]: `${((chosen * 100 - 5) / 95) * 100}%` }} />
          </label>
          <p aria-live="polite">{verdict}</p>
        </div>
      )}
    </ChartCard>
  )
}

const dateWithYear = (d: Day, today: Day) => {
  const year = formatDay(d).slice(0, 4)
  return `${shortLabel(d).split(' ').slice(1).join(' ')}${year === formatDay(today).slice(0, 4) ? '' : ` ${year}`}`
}

function Weeks({ model, habit }: { model: Model; habit: Habit }) {
  if (isPeriodBased(habit.schedule)) return <Periods model={model} habit={habit} />
  const weeks = weeklyRates([habit], model.logs, model.today, model.weekStart, 12)
  const bars: Bar[] = weeks.map((w) => ({
    value: w.rate < 0 ? null : w.rate,
    label: shortLabel(w.start).slice(4),
    tip: `Week of ${shortLabel(w.start).slice(4)}: ${w.due ? `${w.done} of ${w.due}` : 'nothing due yet'}${w.current ? ' so far' : ''}`,
    open: w.current,
  }))
  if (weeks.filter((w) => w.due).length < 2) return null
  return (
    <ChartCard title="Week by week" note="How often you did it" table={{ head: ['Week of', 'Done', 'Planned'], rows: weeks.map((w) => [shortLabel(w.start).slice(4), w.done, w.due]) }}>
      <Bars bars={bars} max={1} format={pct} grid={[0.5, 1]} tickEvery={3} caption={`${habit.name}, share done in the last 12 weeks`} />
    </ChartCard>
  )
}

/** For "3 times a week" goals: how many times each week or month got. */
function Periods({ model, habit }: { model: Model; habit: Habit }) {
  const monthly = habit.schedule.type === 'monthly'
  const all = periods(habit, model.logs.get(habit.id), model.today, model.weekStart).slice(-12)
  if (all.length < 2) return null
  const goal = habit.schedule.times!
  const name = (d: Day) => (monthly ? MONTH_SHORT[monthOf(d)] : shortLabel(d).slice(4))
  const bars: Bar[] = all.map((p) => ({
    value: p.hits,
    label: name(p.start),
    tip: `${monthly ? '' : 'Week of '}${name(p.start)}: ${p.hits} time${p.hits === 1 ? '' : 's'}${p.complete ? '' : ' so far'}`,
    open: !p.complete,
  }))
  return (
    <ChartCard
      title={monthly ? 'Times per month' : 'Times per week'}
      note={`The dashed line is your goal of ${goal}`}
      table={{ head: [monthly ? 'Month' : 'Week of', 'Times', 'Goal'], rows: all.map((p) => [name(p.start), p.hits, p.required]) }}
    >
      <Bars bars={bars} max={Math.max(goal, ...all.map((p) => p.hits))} goal={goal} format={String} tickEvery={monthly ? 1 : 3} caption={`${habit.name}, times in each of the last ${all.length} ${monthly ? 'months' : 'weeks'}`} />
    </ChartCard>
  )
}

function Patterns({ model, habit }: { model: Model; habit: Habit }) {
  const row = model.analytics.habits.find((r) => r.id === habit.id)!
  const { mood } = model.analytics
  const lift = mood.moodLinks.find((l) => l.habitId === habit.id)
  const energy = mood.energyLinks.find((l) => l.habitId === habit.id)
  const lines: Array<[string, string]> = []
  if (row.bestWeekday >= 0) lines.push(['Best day', `${WEEKDAY_NAMES[row.bestWeekday]}s`])
  if (row.worstWeekday >= 0) lines.push(['Hardest day', `${WEEKDAY_NAMES[row.worstWeekday]}s`])
  if (row.peakHour >= 0) lines.push(['Usually done around', formatHour(row.peakHour)])
  const compare = (l: MoodLink) => (habit.kind === 'quit' ? `${rating(l.doneAvg)} on track, ${rating(l.missedAvg)} not` : `${rating(l.doneAvg)} with it, ${rating(l.missedAvg)} without`)
  if (lift) lines.push(['Mood', compare(lift)])
  if (energy) lines.push(['Energy', compare(energy)])
  if (!lines.length) return null
  return (
    <section className="card">
      <header className="card__head">
        <h2>What we noticed</h2>
      </header>
      <dl className="pairs">
        {lines.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

function Notes({ model, habit }: { model: Model; habit: Habit }) {
  const [all, setAll] = useState(false)
  const notes = model.entries.filter((e) => e.habitId === habit.id && e.note).sort((a, b) => (a.date < b.date ? 1 : -1))
  if (!notes.length) return null
  return (
    <section className="card">
      <header className="card__head">
        <h2>Notes</h2>
      </header>
      <ul className="notes">
        {(all ? notes : notes.slice(0, 5)).map((e) => (
          <li key={e.id}>
            <button onClick={() => openSheet({ kind: 'day', habitId: habit.id, day: parseDay(e.date) })}>
              <small>{shortLabel(parseDay(e.date))}</small>
              {e.note}
            </button>
          </li>
        ))}
      </ul>
      {notes.length > 5 && !all ? (
        <button className="link" onClick={() => setAll(true)}>
          Show all {notes.length} notes
        </button>
      ) : null}
    </section>
  )
}
