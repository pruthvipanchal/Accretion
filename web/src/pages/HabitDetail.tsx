import { Archive, ArchiveRestore, Check, Moon, Pencil, Trash2, Undo2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Heatmap, Sparkline } from '../components/charts'
import { HabitAction, fmt } from '../components/HabitRow'
import { TopBar } from '../components/Shell'
import { type LocalHabit, plain } from '../db/db'
import { archiveDayFor, archiveHabit, deleteHabit, saveHabit, setNote, setRestDay } from '../db/repo'
import { WEEKDAY_NAMES, formatDay, parseDay, shortLabel } from '../engine/date'
import { credit, isPeriodBased, statusOn, strengthSeries } from '../engine/evaluate'
import { formatHour } from '../engine/coach'
import type { DayStatus, Habit } from '../engine/types'
import { type Model, useModel } from '../hooks/useData'
import { confirmDialog } from '../lib/dialog'
import { describeSchedule, pct, streakLabel, unitLabel } from '../lib/format'
import { Link, back } from '../lib/router'
import { toast } from '../lib/toast'

export function HabitDetail({ id }: { id: string }) {
  const model = useModel()
  if (!model) return null
  const habit = model.habits.find((h) => h.id === id)
  if (!habit) {
    return (
      <>
        <TopBar showBack />
        <h1 className="page-title">Habit not found</h1>
        <p className="muted">It may have been deleted on another device.</p>
        <div className="row-actions">
          <Link className="btn" to="/">
            Back to today
          </Link>
        </div>
      </>
    )
  }
  return <DetailView key={habit.id} model={model} habit={habit} />
}

function todayText(habit: Habit, status: DayStatus, value: number, period?: { hits: number; required: number }): string {
  const unit = unitLabel(habit, habit.target)
  if (status === 'skipped') return 'Rest day. Your streak is paused, not broken.'
  if (status === 'not_due') return 'Not scheduled today'
  if (habit.kind === 'quit') {
    if (status === 'missed') return habit.target > 0 ? `${fmt(value)} ${unit}: over today’s limit` : 'Slipped today. Tomorrow is a fresh start.'
    return habit.target > 0 ? `${fmt(value)} of ${fmt(habit.target)} ${unit} so far` : 'Clean so far today'
  }
  if (period && isPeriodBased(habit.schedule)) {
    const span = habit.schedule.type === 'monthly' ? 'this month' : 'this week'
    return status === 'done' ? `Done today · ${period.hits} of ${period.required} ${span}` : `${period.hits} of ${period.required} ${span}`
  }
  if (habit.measure !== 'check') return `${fmt(value)} of ${fmt(habit.target)} ${unit}${status === 'done' ? ' · done' : ''}`
  return status === 'done' ? 'Done. Nice work.' : 'Not done yet'
}

function DetailView({ model, habit }: { model: Model; habit: LocalHabit }) {
  const { today, logs, weekStart } = model
  const todayNote = model.entries.find((e) => e.habitId === habit.id && e.date === formatDay(today) && e.note)?.note ?? ''
  const [note, setNoteText] = useState(todayNote)
  const [noteSaved, setNoteSaved] = useState(false)

  useEffect(() => setNoteText(todayNote), [todayNote])
  useEffect(() => {
    if (!noteSaved) return
    const t = setTimeout(() => setNoteSaved(false), 2000)
    return () => clearTimeout(t)
  }, [noteSaved])

  const log = logs.get(habit.id)
  const row = model.analytics.habits.find((r) => r.id === habit.id)!
  const series = strengthSeries(habit, log, today, weekStart)
  const statusToday = statusOn(habit, today, today, log)
  const anchor = habit.stackAfter ? model.habits.find((h) => h.id === habit.stackAfter) : undefined
  const archived = !!habit.archivedOn
  const snapshot = () => plain(habit) as Habit

  const heat = []
  const from = Math.max(parseDay(habit.startDate), today - 26 * 7)
  for (let d = from; d <= today; d++) {
    const st = statusOn(habit, d, today, log)
    if (isPeriodBased(habit.schedule))
      heat.push({
        date: d,
        due: st === 'done' ? 1 : 0,
        done: st === 'done' ? 1 : 0,
      })
    else if (st === 'done' || st === 'missed' || st === 'partial' || st === 'pending') heat.push({ date: d, due: 1, done: credit(habit, log?.get(d)) })
    else heat.push({ date: d, due: 0, done: 0 })
  }

  const notes = model.entries
    .filter((e) => e.habitId === habit.id && e.note)
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, 12)

  const archive = async () => {
    const before = snapshot()
    await archiveHabit(before, archiveDayFor(before, today, log))
    toast(`Archived ${habit.name}. It’s off Today; its history is kept.`, {
      action: { label: 'Undo', run: () => saveHabit(before) },
    })
  }
  const restore = async () => {
    const before = snapshot()
    await archiveHabit(before, null)
    toast(`${habit.name} is back on Today`, {
      action: { label: 'Undo', run: () => saveHabit(before) },
    })
  }
  const remove = async () => {
    const ok = await confirmDialog({
      title: `Delete “${habit.name}”?`,
      body: 'This removes the habit and its history from all your devices. To keep the history, archive it instead.',
      confirmLabel: 'Delete habit',
      danger: true,
    })
    if (!ok) return
    const before = snapshot()
    back('/') // leave first, so this page never renders "not found"
    await deleteHabit(habit.id)
    toast(`Deleted ${habit.name}`, {
      action: { label: 'Undo', run: () => saveHabit(before) },
    })
  }
  const rest = async (on: boolean) => {
    await setRestDay(habit, today, on)
    if (on)
      toast('Rest day taken. Your streak is safe.', {
        action: { label: 'Undo', run: () => setRestDay(habit, today, false) },
      })
  }

  const showToday = !archived && statusToday !== 'outside'

  return (
    <>
      <TopBar
        showBack
        right={
          <Link className="btn btn--ghost btn--small" to={`/habits/${habit.id}/edit`}>
            <Pencil size={16} aria-hidden /> Edit
          </Link>
        }
      />
      <div className="detail-head">
        {habit.emoji ? (
          <span className="detail-head__emoji" aria-hidden>
            {habit.emoji}
          </span>
        ) : null}
        <div>
          <h1>{habit.name}</h1>
          <p className="muted">
            {habit.kind === 'quit'
              ? habit.target > 0
                ? `At most ${habit.target} ${unitLabel(habit, habit.target)} a day`
                : 'Avoid entirely'
              : habit.measure === 'check'
                ? 'Done or not'
                : `${habit.target} ${unitLabel(habit, habit.target)}`}
            {' · '}
            {describeSchedule(habit.schedule)}
            {anchor ? ` · after ${anchor.emoji ? `${anchor.emoji} ` : ''}${anchor.name}` : ''}
          </p>
        </div>
      </div>
      {habit.description ? <p className="detail-why">{habit.description}</p> : null}

      {archived ? (
        <div className="banner banner--quiet" role="note">
          <Archive size={18} aria-hidden />
          <p>
            <strong>Archived.</strong> It’s hidden from Today and its history is kept.
          </p>
          <button className="btn btn--small" onClick={restore}>
            <ArchiveRestore size={16} aria-hidden /> Restore
          </button>
        </div>
      ) : null}

      {showToday ? (
        <section className="today-card" data-state={statusToday} aria-label="Today">
          <div>
            <span className="eyebrow">Today</span>
            <p className="today-card__status">{todayText(habit, statusToday, log?.get(today)?.value ?? 0, row.period)}</p>
          </div>
          {statusToday === 'not_due' ? null : <HabitAction habit={habit} day={today} status={statusToday} agg={log?.get(today)} size="l" />}
        </section>
      ) : null}

      <dl className="figures">
        <div className="figure">
          <dt>{habit.kind === 'quit' ? 'Clean streak' : 'Current streak'}</dt>
          <dd>
            {row.streak.current}
            <small>{streakLabel(row.streak.current, row.streak.unit).split(' ')[1]}</small>
          </dd>
        </div>
        <div className="figure">
          <dt>Best streak</dt>
          <dd>
            {row.streak.longest}
            <small>{streakLabel(row.streak.longest, row.streak.unit).split(' ')[1]}</small>
          </dd>
        </div>
        <div className="figure">
          <dt>Strength</dt>
          <dd>{pct(row.strength)}</dd>
        </div>
        <div className="figure">
          <dt>Last 30 days</dt>
          <dd>{row.rate30 < 0 ? '—' : pct(row.rate30)}</dd>
        </div>
      </dl>
      <div className="temperature" role="img" aria-label={`Habit strength ${pct(row.strength)}`}>
        <span style={{ width: pct(row.strength) }} />
      </div>

      {series.length > 1 ? (
        <section className="section">
          <div className="section__head">
            <h2>Strength</h2>
            <p>Grows with consistency, fades slowly when you miss</p>
          </div>
          <Sparkline points={series.slice(-120)} label={`Strength over time, now ${pct(row.strength)}`} />
        </section>
      ) : null}

      <section className="section">
        <div className="section__head">
          <h2>History</h2>
          <p>{row.totalDone} completed</p>
        </div>
        <Heatmap data={heat} weekStart={weekStart} label={`${habit.name} completion over the last six months`} />
        {row.bestWeekday >= 0 || row.peakHour >= 0 ? (
          <p className="muted small pattern">
            {row.bestWeekday >= 0 ? `Strongest on ${WEEKDAY_NAMES[row.bestWeekday]}s. ` : ''}
            {row.worstWeekday >= 0 ? `Hardest on ${WEEKDAY_NAMES[row.worstWeekday]}s. ` : ''}
            {row.peakHour >= 0 ? `Usually done around ${formatHour(row.peakHour)}.` : ''}
          </p>
        ) : null}
      </section>

      {showToday ? (
        <section className="section">
          <div className="section__head">
            <h2>Note</h2>
            <p aria-live="polite">{noteSaved ? 'Saved' : shortLabel(today)}</p>
          </div>
          <label className="field field--flush">
            <span className="sr-only">Note for {shortLabel(today)}</span>
            <textarea
              className="input"
              value={note}
              onChange={(e) => setNoteText(e.target.value)}
              onBlur={async () => {
                if (note.trim() === todayNote.trim()) return
                await setNote(habit, today, note)
                setNoteSaved(true)
              }}
              placeholder="How did it go? Notes show up in the list below."
              maxLength={2000}
            />
          </label>
          <div className="row-actions row-actions--tight">
            {statusToday === 'skipped' ? (
              <button className="btn btn--small" onClick={() => rest(false)}>
                <Undo2 size={16} aria-hidden /> Undo rest day
              </button>
            ) : statusToday !== 'done' && statusToday !== 'not_due' ? (
              <button className="btn btn--small" onClick={() => rest(true)}>
                <Moon size={16} aria-hidden /> Take a rest day
              </button>
            ) : null}
          </div>
          {statusToday !== 'done' && statusToday !== 'not_due' ? <p className="muted small hint">For illness, travel or recovery. A rest day pauses the streak instead of breaking it.</p> : null}
        </section>
      ) : null}

      {notes.length ? (
        <section className="section">
          <div className="section__head">
            <h2>Notes</h2>
          </div>
          <ul className="list notes">
            {notes.map((e) => (
              <li key={e.id}>
                <span className="note-day">
                  {shortLabel(parseDay(e.date))}
                  {e.value > 0 && !e.skipped ? <Check size={14} aria-label="done" className="note-day__done" /> : null}
                </span>
                <p>{e.note}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="section danger-zone">
        <div className="row-actions row-actions--tight">
          {archived ? (
            <button className="btn" onClick={restore}>
              <ArchiveRestore size={16} aria-hidden /> Restore habit
            </button>
          ) : (
            <button className="btn" onClick={archive}>
              <Archive size={16} aria-hidden /> Archive habit
            </button>
          )}
          <button className="btn btn--danger" onClick={remove}>
            <Trash2 size={16} aria-hidden /> Delete habit
          </button>
        </div>
        <p className="muted small hint">Archiving keeps the history and hides the habit from Today. Deleting removes it from every device.</p>
      </section>
    </>
  )
}
