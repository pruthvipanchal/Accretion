import { ArrowDownRight, ArrowUpRight, Check } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Face, ENERGY_LABELS, MOOD_LABELS } from '../components/Faces'
import { type Bar, Bars, ChartCard, Heatmap, RatingChart } from '../components/charts'
import { HabitIcon } from '../components/HabitIcon'
import { TopBar } from '../components/Shell'
import { formatHour, rating } from '../engine/coach'
import { WEEKDAY_NAMES, WEEKDAY_SHORT, shortLabel, weekday } from '../engine/date'
import { MIN_MOOD_DAYS, type MoodLink } from '../engine/mood'
import { weeklyRates } from '../engine/trend'
import { type Model, useModel } from '../hooks/useData'
import { hueOf, statusLine, viewDay } from '../lib/day'
import { pct, plural } from '../lib/format'
import { paint } from '../lib/hues'
import { Link } from '../lib/router'
import { openSheet } from '../lib/ui'

const signed = (n: number, digits = 0) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(digits)}`

export function Progress() {
  const model = useModel()
  if (!model) return null
  if (!model.habits.length) {
    return (
      <>
        <TopBar title="Progress" />
        <div className="empty">
          <h2>Your progress shows up here</h2>
          <p>After a few days you will see how each week went, your best days, and which habits help each other.</p>
          <div className="actions actions--center">
            <button className="btn btn--primary" onClick={() => openSheet({ kind: 'add' })}>
              Add a habit
            </button>
          </div>
        </div>
      </>
    )
  }

  const { analytics: an, profile, weekStart, today } = model
  const trend = an.overall.hasPrev ? Math.round(an.overall.trend * 100) : null
  const weeks = weeklyRates(model.habits, model.logs, today, weekStart, 12)
  const weekBars: Bar[] = weeks.map((w) => ({
    value: w.rate < 0 ? null : w.rate,
    label: shortLabel(w.start).slice(4),
    tip: `Week of ${shortLabel(w.start).slice(4)}: ${w.due ? `${pct(w.rate)}, ${w.done} of ${w.due}` : 'nothing due yet'}${w.current ? ' so far' : ''}`,
    open: w.current,
  }))
  const order = Array.from({ length: 7 }, (_, i) => an.weekdays[(weekStart + i) % 7])
  const recent = an.heatmap.slice(-30).reverse()

  return (
    <>
      <TopBar title="Progress" />
      <section className="lead">
        <p className="lead__number">{pct(an.overall.rate30)}</p>
        <p>of what you planned, done in the last 30 days</p>
        {trend === null ? null : (
          <p className="lead__trend" data-down={trend < 0 || undefined}>
            {trend < 0 ? <ArrowDownRight size={20} aria-hidden /> : <ArrowUpRight size={20} aria-hidden />}
            {trend === 0 ? 'Same as the month before' : `${plural(Math.abs(trend), 'point')} ${trend > 0 ? 'better' : 'lower'} than the month before`}
          </p>
        )}
      </section>

      <div className="columns">
        <LastWeek model={model} />

        <dl className="figures">
          <div>
            <dt>Perfect days</dt>
            <dd>{profile.stats.perfectDays}</dd>
          </div>
          <div>
            <dt>Best streak</dt>
            <dd>
              {profile.stats.longestStreak} <small>days</small>
            </dd>
          </div>
          <div>
            <dt>Mood</dt>
            <dd className="figures__mood">
              {an.mood.last30Days ? (
                <>
                  {rating(an.mood.last30)} <Face mood={Math.round(an.mood.last30)} size={26} />
                </>
              ) : (
                '–'
              )}
            </dd>
          </div>
        </dl>

        {weeks.filter((w) => w.due).length > 1 ? (
          <ChartCard title="Week by week" note="How much of each week’s plan you did" table={{ head: ['Week of', 'Done', 'Planned', 'Share'], rows: weeks.map((w) => [shortLabel(w.start).slice(4), w.done, w.due, w.rate < 0 ? '–' : pct(w.rate)]) }}>
            <Bars bars={weekBars} max={1} format={pct} grid={[0.5, 1]} tickEvery={3} caption="Share done in each of the last 12 weeks" />
          </ChartCard>
        ) : null}

        <ChartCard title="Day by day" note="A solid square is a perfect day" table={{ head: ['Day', 'Done', 'Planned'], rows: recent.map((d) => [shortLabel(d.date), Math.round(d.done * 10) / 10, d.due]) }}>
          <Heatmap data={an.heatmap} weekStart={weekStart} />
        </ChartCard>

        <Mood model={model} />

        <section className="card">
          <header className="card__head">
            <div>
              <h2>How strong each habit is</h2>
              <p>At 80% a habit mostly runs on its own</p>
            </div>
          </header>
          <ul className="strengths">
            {model.active
              .map((h) => an.habits.find((r) => r.id === h.id)!)
              .sort((a, b) => b.strength - a.strength)
              .map((r) => (
                <li key={r.id}>
                  <Link to={`/habits/${r.id}`} style={paint(hueOf(model, r.id))}>
                    <HabitIcon habit={r} size={21} />
                    <span className="strengths__name">{r.name}</span>
                    <b>{pct(r.strength)}</b>
                    <span className="meter">
                      <i style={{ width: pct(r.strength) }} />
                    </span>
                    <small>
                      {r.rate30 < 0 ? 'Too new to tell' : `Done ${pct(r.rate30)} of the time this month`}
                      {r.worstWeekday >= 0 ? `, hardest on ${WEEKDAY_NAMES[r.worstWeekday]}s` : ''}
                    </small>
                  </Link>
                </li>
              ))}
          </ul>
        </section>

        {an.weekdays.some((w) => w.due > 0) ? (
          <ChartCard title="Your best days of the week" note="Last 90 days" table={{ head: ['Day', 'Done', 'Planned', 'Share'], rows: order.map((w) => [WEEKDAY_NAMES[w.weekday], Math.round(w.done), w.due, pct(w.rate)]) }}>
            <Bars
              bars={order.map((w) => ({ value: w.due ? w.rate : null, label: WEEKDAY_SHORT[w.weekday], tip: `${WEEKDAY_NAMES[w.weekday]}s: ${pct(w.rate)} of ${w.due}` }))}
              max={1}
              format={pct}
              caption="Share done by day of the week"
            />
          </ChartCard>
        ) : null}

        {an.hours.some((h) => h > 0) ? (
          <ChartCard title="When you get things done" note="Check-ins by hour, last 90 days" table={{ head: ['Hour', 'Check-ins'], rows: an.hours.map((n, h) => [formatHour(h), n] as [string, number]).filter(([, n]) => n) }}>
            <Bars
              bars={an.hours.map((n, h) => ({ value: n || null, label: h % 6 === 0 ? formatHour(h) : '', tip: `${formatHour(h)}: ${n} check-in${n === 1 ? '' : 's'}` }))}
              format={String}
              caption="Check-ins by hour of the day"
            />
          </ChartCard>
        ) : null}

        <section className="card">
          <header className="card__head">
            <div>
              <h2>Habits that go together</h2>
              <p>How doing one changes the other</p>
            </div>
          </header>
          {an.correlations.length ? (
            <ul className="links">
              {an.correlations.slice(0, 6).map((c) => (
                <li key={`${c.a}-${c.b}`} style={paint(hueOf(model, c.b))}>
                  <strong>{c.nameB}</strong>
                  <Versus on={c.bGivenA} off={c.bGivenNotA} a={c.nameA} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">This needs about two weeks with at least two daily habits.</p>
          )}
        </section>
      </div>
    </>
  )
}

/** The last seven days of every habit, one row each, in the habit's own colour. */
function LastWeek({ model }: { model: Model }) {
  const { today } = model
  const days = Array.from({ length: 7 }, (_, i) => today - 6 + i)
  return (
    <section className="card seven">
      <header className="card__head">
        <h2>Last 7 days</h2>
      </header>
      <div className="seven__grid" role="table" aria-label="Last 7 days">
        <div role="row" className="seven__days">
          <span role="columnheader">
            <span className="sr-only">Habit</span>
          </span>
          {days.map((d) => (
            <span key={d} role="columnheader" aria-label={d === today ? 'Today' : WEEKDAY_NAMES[weekday(d)]} data-today={d === today || undefined}>
              {WEEKDAY_NAMES[weekday(d)][0]}
            </span>
          ))}
        </div>
        {model.active.map((h) => (
          <div role="row" key={h.id} style={paint(hueOf(model, h.id))}>
            <span role="rowheader">
              <Link to={`/habits/${h.id}`}>
                <HabitIcon habit={h} size={20} />
                <span>{h.name}</span>
              </Link>
            </span>
            {days.map((d) => {
              const v = viewDay(model, h, d)
              const part = v.status === 'partial' || v.status === 'pending' ? v.progress * (v.period ? 0 : 1) : 0
              return (
                <span role="cell" key={d} aria-label={v.status === 'not_due' || v.status === 'outside' ? 'Not planned' : v.period && v.status !== 'done' ? 'Not done' : statusLine(v, today)}>
                  <i data-state={v.status} style={part ? { ['--part' as string]: `${part * 360}deg` } : undefined} data-part={part ? '' : undefined}>
                    {v.status === 'done' ? <Check size={14} strokeWidth={3.4} aria-hidden /> : null}
                  </i>
                </span>
              )
            })}
          </div>
        ))}
      </div>
    </section>
  )
}

/** How often a habit is kept, on days another was kept and on days it wasn't. */
function Versus({ on, off, a }: { on: number; off: number; a: string }) {
  return (
    <div className="versus">
      <span>With {a}</span>
      <span className="meter" aria-hidden>
        <i style={{ width: pct(on) }} />
      </span>
      <b>{pct(on)}</b>
      <span>Without it</span>
      <span className="meter meter--quiet" aria-hidden>
        <i style={{ width: pct(off) }} />
      </span>
      <b>{pct(off)}</b>
    </div>
  )
}

function Mood({ model }: { model: Model }) {
  const [show, setShow] = useState<'mood' | 'energy'>('mood')
  const { mood } = model.analytics
  if (mood.days.length < 3) {
    return (
      <Prompt title="Mood" action="Rate today" onAction={() => openSheet({ kind: 'mood', day: model.today })}>
        Rate a few days to see which habits go with your better ones. It takes one tap a day.
      </Prompt>
    )
  }
  const energy = show === 'energy'
  const limits = new Set(model.habits.filter((h) => h.kind === 'quit').map((h) => h.id))
  const words = energy ? ENERGY_LABELS : MOOD_LABELS
  const points = mood.days.map((d) => ({ date: d.date, value: energy ? d.energy : d.mood })).filter((p) => p.value > 0)
  const links = (energy ? mood.energyLinks : mood.moodLinks).slice(0, 6)
  return (
    <ChartCard
      title={energy ? 'Energy' : 'Mood'}
      note="Each dot is a day. The line is the 7-day average"
      table={{ head: ['Day', 'Mood', 'Energy'], rows: [...mood.days].reverse().map((d) => [shortLabel(d.date), rating(d.mood), d.energy ? rating(d.energy) : '–']) }}
    >
      <div className="switch" role="group" aria-label="Show">
        <button aria-pressed={!energy} onClick={() => setShow('mood')}>
          Mood
        </button>
        <button aria-pressed={energy} onClick={() => setShow('energy')}>
          Energy
        </button>
      </div>
      {points.length > 2 ? (
        <RatingChart key={show} points={points} from={Math.max(mood.days[0].date, model.today - 90)} to={model.today} words={words} caption={`${energy ? 'Energy' : 'Mood'} over the last 90 days`} />
      ) : (
        <p className="muted">Add energy to a few check-ins to see it here.</p>
      )}
      <h3 className="lifts__title">{energy ? 'Energy on days with each habit' : 'Mood on days with each habit'}</h3>
      {links.length ? <Lifts model={model} links={links} limits={limits} /> : <p className="muted small">Nothing clear yet. A link needs at least {MIN_MOOD_DAYS} rated days with a habit and {MIN_MOOD_DAYS} without it.</p>}
      {links.length ? <p className="muted small">These are patterns in your own ratings, not proof that one causes the other.</p> : null}
    </ChartCard>
  )
}

/** How far a rating moves on days with each habit: right is better, left is worse. */
function Lifts({ model, links, limits }: { model: Model; links: MoodLink[]; limits: ReadonlySet<string> }) {
  const span = Math.max(1, ...links.map((l) => Math.abs(l.lift)))
  return (
    <ul className="lifts">
      {links.map((l) => (
        <li key={l.habitId}>
          <Link to={`/habits/${l.habitId}`} style={paint(hueOf(model, l.habitId))}>
            <HabitIcon habit={l} size={21} />
            <span className="lifts__name">{l.name}</span>
            <b>{signed(l.lift, 1)}</b>
            <span className="lifts__bar" aria-hidden>
              <i data-down={l.lift < 0 || undefined} style={{ [l.lift < 0 ? 'right' : 'left']: '50%', width: `${(Math.abs(l.lift) / span) * 50}%` }} />
            </span>
            <small>
              {limits.has(l.habitId)
                ? `${rating(l.doneAvg)} over ${l.doneDays} days on track, ${rating(l.missedAvg)} over ${l.missedDays} when it slipped`
                : `${rating(l.doneAvg)} over ${l.doneDays} days with it, ${rating(l.missedAvg)} over ${l.missedDays} without`}
            </small>
          </Link>
        </li>
      ))}
    </ul>
  )
}

function Prompt({ title, action, onAction, children }: { title: string; action: string; onAction: () => void; children: ReactNode }) {
  return (
    <section className="card">
      <header className="card__head">
        <h2>{title}</h2>
      </header>
      <p className="muted">{children}</p>
      <div className="actions">
        <button className="btn" onClick={onAction}>
          {action}
        </button>
      </div>
    </section>
  )
}
