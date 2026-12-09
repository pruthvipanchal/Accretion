import { CalendarCheck, Flame, Plus, Sparkles, SlidersHorizontal, TrendingUp } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Burst } from '../components/Burst'
import { Disk, type Orbit } from '../components/Disk'
import { HabitRow } from '../components/HabitRow'
import { SyncBadge } from '../components/Shell'
import { WeekStrip } from '../components/WeekStrip'
import { newHabit, saveHabit } from '../db/repo'
import { type Day, WEEKDAY_NAMES, shortLabel, weekday } from '../engine/date'
import { credit, isPeriodBased, statusOn } from '../engine/evaluate'
import type { Habit } from '../engine/types'
import { type Model, useDemo, useModel, useUser } from '../hooks/useData'
import { clearDemo, loadDemo } from '../lib/demo'
import { confirmDialog } from '../lib/dialog'
import { longDate } from '../lib/format'
import { haptic } from '../lib/haptics'
import { Link } from '../lib/router'
import { FIRST_RUN_STARTERS } from '../lib/starters'
import { toast } from '../lib/toast'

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

function dayTitle(day: Day, today: Day): string {
  if (day === today) return 'Today'
  if (day === today - 1) return 'Yesterday'
  return WEEKDAY_NAMES[weekday(day)]
}

export function Today() {
  const model = useModel()
  if (!model) return null
  return <TodayView model={model} />
}

function TodayView({ model }: { model: Model }) {
  const demo = useDemo()
  const [picked, setPicked] = useState<Day | null>(null)
  const [burst, setBurst] = useState(0)
  const { today, logs, analytics, profile } = model
  const day = picked !== null && picked <= today ? picked : today
  const isToday = day === today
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
    if (isPeriodBased(h.schedule) && row.period && isToday) progress = Math.min(1, row.period.hits / row.period.required)
    return { habit: h, status, progress, streak: row.streak }
  })

  const counted = scheduled.filter((h) => !isPeriodBased(h.schedule))
  const done = counted.filter((h) => statusOn(h, day, today, logs.get(h.id)) === 'done').length
  const allDone = counted.length > 0 && done === counted.length

  // Celebrate the moment the last habit of today is checked off; never on
  // load, and never when switching between days.
  const last = useRef<{ day: Day; done: number } | null>(null)
  useEffect(() => {
    const prev = last.current
    last.current = { day, done }
    if (prev && prev.day === day && isToday && done > prev.done && done === counted.length && counted.length > 0) {
      setBurst((n) => n + 1)
      haptic([12, 60, 24])
      toast(counted.length > 1 ? `Perfect day. All ${counted.length} habits done ✨` : 'Done for today ✨')
    }
  }, [day, done, counted.length, isToday])

  const startFresh = async () => {
    const ok = await confirmDialog({
      title: 'Remove the sample data?',
      body: 'The sample habits and their history are removed from this device. Habits you created yourself stay.',
      confirmLabel: 'Remove sample data',
    })
    if (!ok) return
    await clearDemo()
    toast('Sample data removed. Ready for your own habits.')
  }

  return (
    <>
      <header className="topbar">
        <SyncBadge />
        <Link className="level-link" to="/profile" aria-label={`Level ${profile.level.level}, ${profile.level.title}. Open your profile`}>
          Level {profile.level.level}
          <strong>{profile.level.title}</strong>
        </Link>
      </header>

      <div className="today-head">
        <div>
          <h1>{dayTitle(day, today)}</h1>
          <p className="today-date">{isToday ? longDate(day) : `${longDate(day)} · logging a past day`}</p>
        </div>
        {model.active.length ? (
          <Link className="btn today-new" to="/habits/new">
            <Plus size={18} aria-hidden /> New habit
          </Link>
        ) : null}
      </div>

      {demo ? (
        <div className="banner" role="note">
          <Sparkles size={18} aria-hidden />
          <p>
            <strong>You’re exploring sample data.</strong> Check things off, open habits, look around.
          </p>
          <button className="btn btn--small" onClick={startFresh}>
            Start fresh
          </button>
        </div>
      ) : null}

      <div className="today-grid">
        <div className="today-grid__hero">
          <div className="disk-wrap" data-burst={burst || undefined}>
            <Disk orbits={orbits} level={profile.level.level} />
            {burst ? <Burst key={burst} /> : null}
          </div>
          {model.active.length ? (
            <>
              <div className="disk__caption" aria-live="polite">
                {counted.length === 0 ? (
                  <>
                    <div className="disk__count disk__count--small">{scheduled.length ? 'Flexible goals today' : 'Nothing due'}</div>
                    <p className="muted">{scheduled.length ? 'Weekly and monthly goals count on any day' : isToday ? 'Enjoy the day off' : `on ${shortLabel(day)}`}</p>
                  </>
                ) : allDone ? (
                  <>
                    <div className="disk__count">{counted.length > 1 ? 'Perfect day' : 'All done'}</div>
                    <p className="muted">
                      {counted.length > 1 ? `All ${counted.length} habits done` : 'Your one habit is done'}
                      {isToday ? '. See you tomorrow' : ` on ${shortLabel(day)}`}
                    </p>
                  </>
                ) : (
                  <>
                    <div className="disk__count">
                      {done} of {counted.length}
                    </div>
                    <p className="muted">{isToday ? 'done today' : `done on ${shortLabel(day)}`}</p>
                  </>
                )}
              </div>

              <WeekStrip today={today} selected={day} onSelect={setPicked} ratioFor={(d) => dayRatio(model, d)} />
            </>
          ) : null}
        </div>

        <div className="today-grid__list">
          {model.active.length === 0 ? (
            <Welcome today={today} />
          ) : (
            <>
              {scheduled.length ? (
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
              ) : null}

              {unscheduled.length ? (
                <section className="section section--quiet">
                  <div className="section__head">
                    <h2 className="h3">Not scheduled {isToday ? 'today' : 'this day'}</h2>
                  </div>
                  <ul className="quiet-list">
                    {unscheduled.map((h) => (
                      <li key={h.id}>
                        <Link to={`/habits/${h.id}`}>
                          {h.emoji ? `${h.emoji} ` : ''}
                          {h.name}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}

              <p className="manage-link">
                <Link to="/habits">
                  <SlidersHorizontal size={16} aria-hidden /> Reorder, archive or restore habits
                </Link>
              </p>
            </>
          )}
        </div>
      </div>
    </>
  )
}

function Welcome({ today }: { today: Day }) {
  const user = useUser()
  const [picked, setPicked] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))

  const addPicked = async () => {
    setBusy(true)
    const chosen = FIRST_RUN_STARTERS.filter((s) => picked.includes(s.id))
    let order = 1
    for (const s of chosen) await saveHabit(newHabit(s.habit, order++))
    haptic()
    toast(`Added ${chosen.length} habit${chosen.length === 1 ? '' : 's'}. Tap ✓ or + on a habit to log it.`)
  }

  const explore = async () => {
    setBusy(true)
    await loadDemo(today)
    window.scrollTo({ top: 0 })
    toast('Sample data loaded. Remove it anytime from the banner.')
  }

  return (
    <section className="welcome" aria-labelledby="welcome-title">
      <h2 id="welcome-title">Welcome to Accretion</h2>
      <p className="welcome__lead">Small daily actions gather into something massive. Pick a few habits to start with. Small is good: you can change them anytime.</p>

      <div className="starters" role="group" aria-label="Starter habits">
        {FIRST_RUN_STARTERS.map((s) => (
          <button key={s.id} className="chip chip--starter" aria-pressed={picked.includes(s.id)} onClick={() => toggle(s.id)}>
            <span aria-hidden>{s.habit.emoji}</span> {s.label}
          </button>
        ))}
      </div>

      <div className="row-actions">
        <button className="btn btn--primary" disabled={!picked.length || busy} onClick={addPicked}>
          {picked.length ? `Add ${picked.length} habit${picked.length === 1 ? '' : 's'}` : 'Pick a few above'}
        </button>
        <Link className="btn" to="/habits/new">
          <Plus size={18} aria-hidden /> Create your own
        </Link>
      </div>

      {!user ? (
        <p className="welcome__demo">
          Just looking around?{' '}
          <button className="link-btn" onClick={explore} disabled={busy}>
            Explore with sample data
          </button>
        </p>
      ) : null}

      <ol className="steps" aria-label="How it works">
        <li>
          <CalendarCheck size={20} aria-hidden />
          <span>
            <strong>Check in daily.</strong> Each habit is an orbit around your star. Completing it lights the orbit.
          </span>
        </li>
        <li>
          <Flame size={20} aria-hidden />
          <span>
            <strong>Build streaks.</strong> Orbits burn hotter the longer you keep going. Rest days pause a streak instead of breaking it.
          </span>
        </li>
        <li>
          <TrendingUp size={20} aria-hidden />
          <span>
            <strong>Learn from your patterns.</strong> Insights and the coach show what helps and what gets in the way.
          </span>
        </li>
      </ol>
    </section>
  )
}
