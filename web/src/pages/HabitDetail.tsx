import { Archive, Pencil, Undo2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Heatmap, Sparkline } from '../components/charts'
import { TopBar } from '../components/Shell'
import { archiveHabit, deleteHabit, setNote, setRestDay } from '../db/repo'
import { WEEKDAY_NAMES, formatDay, parseDay, shortLabel } from '../engine/date'
import { credit, isPeriodBased, statusOn, strengthSeries } from '../engine/evaluate'
import { formatHour } from '../engine/coach'
import { useModel } from '../hooks/useData'
import { describeSchedule, pct, streakLabel, unitLabel } from '../lib/format'
import { Link, back } from '../lib/router'

export function HabitDetail({ id }: { id: string }) {
  const model = useModel()
  const [note, setNoteText] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const habit = model?.habits.find((h) => h.id === id)
  const todayEntryNote = habit && model ? model.entries.find((e) => e.habitId === id && e.date === formatDay(model.today) && e.note)?.note ?? '' : ''

  useEffect(() => setNoteText(todayEntryNote), [todayEntryNote])

  if (!model) return null
  if (!habit) {
    return (
      <>
        <TopBar showBack />
        <h1>Habit not found</h1>
        <p className="muted" style={{ marginTop: 8 }}>
          It may have been deleted on another device.
        </p>
      </>
    )
  }

  const { today, logs, weekStart } = model
  const log = logs.get(habit.id)
  const row = model.analytics.habits.find((r) => r.id === habit.id)!
  const series = strengthSeries(habit, log, today, weekStart)
  const statusToday = statusOn(habit, today, today, log)
  const anchor = habit.stackAfter ? model.habits.find((h) => h.id === habit.stackAfter) : undefined
  const archived = row.archived

  const heat = []
  const from = Math.max(parseDay(habit.startDate), today - 26 * 7)
  for (let d = from; d <= today; d++) {
    const st = statusOn(habit, d, today, log)
    if (isPeriodBased(habit.schedule)) heat.push({ date: d, due: st === 'done' ? 1 : 0, done: st === 'done' ? 1 : 0 })
    else if (st === 'done' || st === 'missed' || st === 'partial' || st === 'pending') heat.push({ date: d, due: 1, done: credit(habit, log?.get(d)) })
    else heat.push({ date: d, due: 0, done: 0 })
  }

  const notes = model.entries
    .filter((e) => e.habitId === habit.id && e.note)
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, 12)

  return (
    <>
      <TopBar
        showBack
        right={
          <Link className="btn btn--ghost" to={`/habits/${habit.id}/edit`}>
            <Pencil size={16} aria-hidden /> Edit
          </Link>
        }
      />
      <h1 style={{ marginTop: 8 }}>
        {habit.emoji ? `${habit.emoji} ` : ''}
        {habit.name}
      </h1>
      <p className="muted" style={{ marginTop: 6 }}>
        {habit.kind === 'quit' ? (habit.target > 0 ? `At most ${habit.target} ${unitLabel(habit, habit.target)} a day` : 'Avoid entirely') : habit.measure === 'check' ? 'Done or not' : `${habit.target} ${unitLabel(habit, habit.target)} a day`}
        {', '}
        {describeSchedule(habit.schedule).toLowerCase()}
        {anchor ? `, right after ${anchor.name}` : ''}
        {archived ? ' (archived)' : ''}
      </p>
      {habit.description ? <p style={{ marginTop: 12, maxWidth: '60ch' }}>{habit.description}</p> : null}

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
          <p className="muted small" style={{ marginTop: 10 }}>
            {row.bestWeekday >= 0 ? `Strongest on ${WEEKDAY_NAMES[row.bestWeekday]}s. ` : ''}
            {row.worstWeekday >= 0 ? `Hardest on ${WEEKDAY_NAMES[row.worstWeekday]}s. ` : ''}
            {row.peakHour >= 0 ? `Usually done around ${formatHour(row.peakHour)}.` : ''}
          </p>
        ) : null}
      </section>

      {!archived ? (
        <section className="section">
          <div className="section__head">
            <h2>Today</h2>
          </div>
          <label className="field" style={{ marginTop: 0 }}>
            <span>Note for {shortLabel(today)}</span>
            <textarea className="input" value={note} onChange={(e) => setNoteText(e.target.value)} onBlur={() => note !== todayEntryNote && setNote(habit, today, note)} placeholder="How did it go?" maxLength={2000} />
          </label>
          <div className="row-actions">
            {statusToday === 'skipped' ? (
              <button className="btn" onClick={() => setRestDay(habit, today, false)}>
                <Undo2 size={16} aria-hidden /> Undo rest day
              </button>
            ) : statusToday !== 'done' && statusToday !== 'not_due' ? (
              <button className="btn" onClick={() => setRestDay(habit, today, true)}>
                Take a rest day
              </button>
            ) : null}
          </div>
          <p className="muted small" style={{ marginTop: 8 }}>
            Rest days are for illness, travel or recovery. They pause the streak instead of breaking it.
          </p>
        </section>
      ) : null}

      {notes.length ? (
        <section className="section">
          <div className="section__head">
            <h2>Notes</h2>
          </div>
          <ul className="list">
            {notes.map((e) => (
              <li key={e.id}>
                <span className="note-day">{shortLabel(parseDay(e.date))}</span>
                <p>{e.note}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="section">
        <div className="row-actions">
          <button className="btn" onClick={() => archiveHabit(habit, archived ? null : today)}>
            {archived ? <Undo2 size={16} aria-hidden /> : <Archive size={16} aria-hidden />}
            {archived ? 'Restore habit' : 'Archive habit'}
          </button>
          <button
            className="btn btn--danger"
            onClick={async () => {
              if (!confirmDelete) {
                setConfirmDelete(true)
                return
              }
              await deleteHabit(habit.id)
              back()
            }}
          >
            {confirmDelete ? 'Tap again to delete for good' : 'Delete habit'}
          </button>
        </div>
        <p className="muted small" style={{ marginTop: 8 }}>
          Archiving keeps the history and stops tracking. Deleting removes the habit from every device.
        </p>
      </section>
    </>
  )
}
