import { Bars, Heatmap, weekdayLabels } from '../components/charts'
import { TopBar } from '../components/Shell'
import { WEEKDAY_SHORT } from '../engine/date'
import { useModel } from '../hooks/useData'
import { pct } from '../lib/format'
import { Link } from '../lib/router'

const HOUR_LABELS = Array.from({ length: 24 }, (_, h) => (h === 0 ? '12a' : h < 12 ? `${h}a` : h === 12 ? '12p' : `${h - 12}p`))

export function Insights() {
  const model = useModel()
  if (!model) return null
  const { analytics: an, profile, weekStart } = model

  if (!model.habits.length) {
    return (
      <>
        <TopBar title="Insights" />
        <section className="empty">
          <h2>Patterns appear after a few days</h2>
          <p>Log a habit for a week and this page will show your strongest days, your natural rhythm and which habits pull each other along.</p>
          <div className="row-actions">
            <Link className="btn btn--primary" to="/habits/new">
              Create a habit
            </Link>
          </div>
        </section>
      </>
    )
  }

  const order = Array.from({ length: 7 }, (_, i) => (weekStart + i) % 7)
  const weekdayRates = order.map((d) => an.weekdays[d].rate)
  const hasWeekdays = an.weekdays.some((w) => w.due > 0)
  const hasHours = an.hours.some((h) => h > 0)
  const trend = an.overall.hasPrev ? Math.round(an.overall.trend * 100) : null
  const names = new Map(model.habits.map((h) => [h.id, h]))
  const archived = new Set(model.habits.filter((h) => h.archivedOn).map((h) => h.id))

  return (
    <>
      <TopBar title="Insights" />

      <dl className="figures">
        <div className="figure">
          <dt>Last 30 days</dt>
          <dd>{pct(an.overall.rate30)}</dd>
        </div>
        <div className="figure">
          <dt>Versus the 30 before</dt>
          <dd>
            {trend === null ? '—' : `${trend > 0 ? '+' : ''}${trend}`}
            {trend === null ? null : <small>pts</small>}
          </dd>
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
      </dl>

      <section className="section">
        <div className="section__head">
          <h2>Consistency</h2>
          <p>Share of scheduled habits done each day</p>
        </div>
        <Heatmap data={an.heatmap} weekStart={weekStart} weeks={26} label="Daily completion over the last six months" />
      </section>

      {hasWeekdays ? (
        <section className="section">
          <div className="section__head">
            <h2>By day of the week</h2>
            <p>Last 90 days</p>
          </div>
          <Bars values={weekdayRates} labels={weekdayLabels(weekStart)} max={1} format={(v) => pct(v)} caption="Completion rate by day of the week" />
        </section>
      ) : null}

      {hasHours ? (
        <section className="section">
          <div className="section__head">
            <h2>Time of day</h2>
            <p>When you check in, last 90 days</p>
          </div>
          <Bars values={an.hours} labels={HOUR_LABELS} tickEvery={3} format={(v) => `${v} check-in${v === 1 ? '' : 's'}`} caption="Check-ins by hour of the day" />
        </section>
      ) : null}

      <section className="section">
        <div className="section__head">
          <h2>Habits that move together</h2>
        </div>
        {an.correlations.length ? (
          <ul className="list">
            {an.correlations.map((c) => (
              <li key={`${c.a}-${c.b}`}>
                <strong>
                  {names.get(c.a)?.emoji} {c.nameA} {c.phi > 0 ? 'lifts' : 'crowds out'} {names.get(c.b)?.emoji} {c.nameB}
                </strong>
                <p className="muted small">
                  On days with {c.nameA}, {c.nameB} happens {pct(c.bGivenA)} of the time, versus {pct(c.bGivenNotA)} without it. Based on {c.days} days.
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">Links between habits show up after about two weeks of tracking at least two daily habits.</p>
        )}
      </section>

      <section className="section">
        <div className="section__head">
          <h2>Every habit</h2>
          <p>Strength and last 30 days</p>
        </div>
        <ul className="list">
          {an.habits
            .filter((r) => !archived.has(r.id))
            .sort((a, b) => b.strength - a.strength)
            .map((r) => (
              <li key={r.id}>
                <Link to={`/habits/${r.id}`} style={{ textDecoration: 'none', display: 'grid', gridTemplateColumns: '1fr auto', gap: 12 }}>
                  <span>
                    <strong>
                      {r.emoji ? `${r.emoji} ` : ''}
                      {r.name}
                    </strong>
                    <span className="muted small" style={{ display: 'block' }}>
                      {r.rate30 < 0 ? 'Not enough history yet' : `${pct(r.rate30)} in the last 30 days`}
                      {r.worstWeekday >= 0 ? `, weakest on ${WEEKDAY_SHORT[r.worstWeekday]}` : ''}
                    </span>
                  </span>
                  <span style={{ fontFamily: 'var(--font-display)', fontSize: 'var(--step-2)', fontWeight: 700 }}>{pct(r.strength)}</span>
                </Link>
              </li>
            ))}
        </ul>
      </section>
    </>
  )
}
