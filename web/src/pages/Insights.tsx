import { TrendingDown, TrendingUp } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Face, ENERGY_LABELS, MOOD_LABELS } from '../components/Faces'
import { type Bar, Bars, ChartCard, Heatmap, RatingChart } from '../components/charts'
import { badge } from '../components/HabitCard'
import { TopBar } from '../components/Shell'
import { formatHour, rating } from '../engine/coach'
import { WEEKDAY_NAMES, WEEKDAY_SHORT, shortLabel } from '../engine/date'
import { MIN_MOOD_DAYS, type MoodLink } from '../engine/mood'
import { weeklyRates } from '../engine/trend'
import { type Model, useModel } from '../hooks/useData'
import { pct } from '../lib/format'
import { Link } from '../lib/router'
import { openSheet } from '../lib/ui'

const signed = (n: number, digits = 0) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(digits)}`

export function Insights() {
  const model = useModel()
  if (!model) return null
  if (!model.habits.length) {
    return (
      <>
        <TopBar title="Insights" />
        <div className="empty">
          <h2>Patterns appear after a few days</h2>
          <p>Log a habit for a week and this page will show your strongest days, your natural rhythm and which habits pull each other along.</p>
          <div className="row-actions">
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
      <TopBar title="Insights" />
      <dl className="figures">
        <div className="figure">
          <dt>Last 30 days</dt>
          <dd>{pct(an.overall.rate30)}</dd>
          {trend === null ? null : (
            <dd className="figure__trend" data-down={trend < 0 || undefined}>
              {trend < 0 ? <TrendingDown size={14} aria-hidden /> : <TrendingUp size={14} aria-hidden />}
              {signed(trend)} points
            </dd>
          )}
        </div>
        <div className="figure">
          <dt>Perfect days</dt>
          <dd>{profile.stats.perfectDays}</dd>
        </div>
        <div className="figure">
          <dt>Best streak</dt>
          <dd>
            {profile.stats.longestStreak}
            <small>days</small>
          </dd>
        </div>
        <div className="figure">
          <dt>Mood, 30 days</dt>
          <dd className="figure__mood">
            {an.mood.last30Days ? (
              <>
                {rating(an.mood.last30)}
                <Face mood={Math.round(an.mood.last30)} size={26} />
              </>
            ) : (
              '–'
            )}
          </dd>
        </div>
      </dl>

      <div className="columns">
        {weeks.filter((w) => w.due).length > 1 ? (
          <ChartCard
            title="Week by week"
            note="Share of scheduled habits you kept"
            table={{ head: ['Week of', 'Kept', 'Due', 'Share'], rows: weeks.map((w) => [shortLabel(w.start).slice(4), w.done, w.due, w.rate < 0 ? '–' : pct(w.rate)]) }}
          >
            <Bars bars={weekBars} max={1} format={pct} grid={[0.5, 1]} tickEvery={3} caption="Completion for each of the last 12 weeks" />
          </ChartCard>
        ) : null}

        <ChartCard
          title="Every day"
          note="How much of each day’s schedule you did"
          table={{ head: ['Day', 'Done', 'Due'], rows: recent.map((d) => [shortLabel(d.date), Math.round(d.done * 10) / 10, d.due]) }}
        >
          <Heatmap data={an.heatmap} weekStart={weekStart} />
        </ChartCard>

        <Mood model={model} />

        {an.weekdays.some((w) => w.due > 0) ? (
          <ChartCard title="Days of the week" note="Last 90 days" table={{ head: ['Day', 'Kept', 'Due', 'Share'], rows: order.map((w) => [WEEKDAY_NAMES[w.weekday], Math.round(w.done), w.due, pct(w.rate)]) }}>
            <Bars
              bars={order.map((w) => ({ value: w.due ? w.rate : null, label: WEEKDAY_SHORT[w.weekday], tip: `${WEEKDAY_NAMES[w.weekday]}s: ${pct(w.rate)} of ${w.due}` }))}
              max={1}
              format={pct}
              caption="Completion by day of the week"
            />
          </ChartCard>
        ) : null}

        {an.hours.some((h) => h > 0) ? (
          <ChartCard
            title="Time of day"
            note="When you check in, last 90 days"
            table={{ head: ['Hour', 'Check-ins'], rows: an.hours.map((n, h) => [formatHour(h), n] as [string, number]).filter(([, n]) => n) }}
          >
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
              <h2>Habits that move together</h2>
              <p>From the days both were due</p>
            </div>
          </header>
          {an.correlations.length ? (
            <ul className="pairs-list">
              {an.correlations.slice(0, 6).map((c) => (
                <li key={`${c.a}-${c.b}`}>
                  <strong>
                    {c.nameA} {c.phi > 0 ? 'and' : 'versus'} {c.nameB}
                  </strong>
                  <Versus on={c.bGivenA} off={c.bGivenNotA} a={c.nameA} b={c.nameB} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">Links between habits show up after about two weeks of tracking at least two daily habits.</p>
          )}
        </section>

        <section className="card">
          <header className="card__head">
            <div>
              <h2>Every habit</h2>
              <p>Strength now, and the last 30 days</p>
            </div>
          </header>
          <ul className="strengths">
            {model.active
              .map((h) => an.habits.find((r) => r.id === h.id)!)
              .sort((a, b) => b.strength - a.strength)
              .map((r) => (
                <li key={r.id}>
                  <Link to={`/habits/${r.id}`}>
                    <span className="strengths__name">
                      <span aria-hidden>{badge(r)}</span> {r.name}
                    </span>
                    <b>{pct(r.strength)}</b>
                    <span className="meter" data-kind={r.kind}>
                      <i style={{ width: pct(r.strength) }} />
                    </span>
                    <span className="muted small">
                      {r.rate30 < 0 ? 'Too new to tell' : `${pct(r.rate30)} in 30 days`}
                      {r.worstWeekday >= 0 ? `, hardest on ${WEEKDAY_NAMES[r.worstWeekday]}s` : ''}
                    </span>
                  </Link>
                </li>
              ))}
          </ul>
        </section>
      </div>
    </>
  )
}

/** How often habit b is kept, on days a was kept and on days it wasn't. */
function Versus({ on, off, a, b }: { on: number; off: number; a: string; b: string }) {
  return (
    <>
      <p className="muted small">How often you keep “{b}”</p>
      <div className="versus">
        <span>With “{a}”</span>
        <span className="meter" aria-hidden>
          <i style={{ width: pct(on) }} />
        </span>
        <b>{pct(on)}</b>
        <span>Without</span>
        <span className="meter meter--quiet" aria-hidden>
          <i style={{ width: pct(off) }} />
        </span>
        <b>{pct(off)}</b>
      </div>
    </>
  )
}

function Mood({ model }: { model: Model }) {
  const [show, setShow] = useState<'mood' | 'energy'>('mood')
  const { mood } = model.analytics
  if (mood.days.length < 3) {
    return (
      <Prompt title="Mood" action="Rate today" onAction={() => openSheet({ kind: 'mood', day: model.today })}>
        Rate a few days and this shows which habits go with your better ones. It takes one tap a day.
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
      note="Each dot is a day, the line is the 7-day average"
      table={{ head: ['Day', 'Mood', 'Energy'], rows: [...mood.days].reverse().map((d) => [shortLabel(d.date), rating(d.mood), d.energy ? rating(d.energy) : '–']) }}
    >
      <div className="segmented" role="group" aria-label="Show">
        <button className="chip" aria-pressed={!energy} onClick={() => setShow('mood')}>
          Mood
        </button>
        <button className="chip" aria-pressed={energy} onClick={() => setShow('energy')}>
          Energy
        </button>
      </div>
      {points.length > 2 ? (
        <RatingChart key={show} points={points} from={Math.max(mood.days[0].date, model.today - 90)} to={model.today} words={words} caption={`${energy ? 'Energy' : 'Mood'} over the last 90 days`} />
      ) : (
        <p className="muted">Add energy to a few check-ins to see it here.</p>
      )}
      <h3 className="lifts__title">{energy ? 'Energy on days you keep' : 'Mood on days you keep'}</h3>
      {links.length ? <Lifts links={links} limits={limits} /> : <p className="muted small">Nothing clear yet. A link needs at least {MIN_MOOD_DAYS} rated days with a habit and {MIN_MOOD_DAYS} without it.</p>}
      {links.length ? <p className="muted small">These are patterns in your own ratings, not proof that one causes the other.</p> : null}
    </ChartCard>
  )
}

/** How far a rating moves on days with each habit: right is better, left is worse. */
function Lifts({ links, limits }: { links: MoodLink[]; limits: ReadonlySet<string> }) {
  const span = Math.max(1, ...links.map((l) => Math.abs(l.lift)))
  return (
    <ul className="lifts">
      {links.map((l) => (
        <li key={l.habitId}>
          <Link to={`/habits/${l.habitId}`}>
            <span className="lifts__name">
              <span aria-hidden>{badge(l)}</span> {l.name}
            </span>
            <b>{signed(l.lift, 1)}</b>
            <span className="lifts__bar" aria-hidden>
              <i data-down={l.lift < 0 || undefined} style={{ [l.lift < 0 ? 'right' : 'left']: '50%', width: `${(Math.abs(l.lift) / span) * 50}%` }} />
            </span>
            <span className="muted small">
              {limits.has(l.habitId)
                ? `${rating(l.doneAvg)} over ${l.doneDays} days on track, ${rating(l.missedAvg)} over ${l.missedDays} when it slipped`
                : `${rating(l.doneAvg)} over ${l.doneDays} days with it, ${rating(l.missedAvg)} over ${l.missedDays} without`}
            </span>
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
      <div className="row-actions">
        <button className="btn" onClick={onAction}>
          {action}
        </button>
      </div>
    </section>
  )
}
