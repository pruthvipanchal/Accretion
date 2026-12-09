import { Bell, Minus, Plus, X } from 'lucide-react'
import { type FormEvent, useEffect, useState } from 'react'
import { TopBar } from '../components/Shell'
import { db, plain } from '../db/db'
import { newHabit, saveHabit } from '../db/repo'
import { WEEKDAY_SHORT, formatDay, localDay } from '../engine/date'
import type { Habit, Kind, Measure, Schedule, ScheduleType } from '../engine/types'
import { useHabits, useServer, useUser, useWeekStart } from '../hooks/useData'
import { describeSchedule, formatTime } from '../lib/format'
import { back } from '../lib/router'
import { STARTERS, type Starter } from '../lib/starters'
import { toast } from '../lib/toast'

const EMOJI = ['📚', '🧘', '💧', '🏃', '🏋️', '🚶', '🥗', '😴', '✍️', '🎸', '🧹', '💊', '🦷', '🌿', '💻', '🙏', '📵', '🚭', '☕', '💰']

interface Form {
  name: string
  emoji: string
  description: string
  kind: Kind
  measure: Measure
  target: number
  unit: string
  scheduleType: ScheduleType
  days: number[]
  times: number
  every: number
  startDate: string
  reminders: string[]
  stackAfter: string
}

function toForm(h?: Habit): Form {
  return {
    name: h?.name ?? '',
    emoji: h?.emoji ?? '',
    description: h?.description ?? '',
    kind: h?.kind ?? 'build',
    measure: h?.measure ?? 'check',
    target: h?.measure && h.measure !== 'check' ? h.target : h?.kind === 'quit' ? 0 : 1,
    unit: h?.unit ?? '',
    scheduleType: h?.schedule.type ?? 'daily',
    days: h?.schedule.days ?? [1, 2, 3, 4, 5],
    times: h?.schedule.times ?? 3,
    every: h?.schedule.every ?? 2,
    startDate: h?.startDate ?? formatDay(localDay()),
    reminders: h?.reminders ?? [],
    stackAfter: h?.stackAfter ?? '',
  }
}

function scheduleOf(f: Form): Schedule {
  switch (f.scheduleType) {
    case 'weekdays':
      return { type: 'weekdays', days: [...f.days].sort((a, b) => a - b) }
    case 'interval':
      return { type: 'interval', every: f.every }
    case 'weekly':
    case 'monthly':
      return { type: f.scheduleType, times: f.times }
    default:
      return { type: 'daily' }
  }
}

/** "10 pages · Every day", in the words the rest of the app uses. */
function summaryOf(f: Form): string {
  const quit = f.kind === 'quit'
  let target: string
  if (f.measure === 'check') target = quit ? 'Avoid entirely' : 'Done or not'
  else {
    const n = Number.isFinite(f.target) ? f.target : 0
    const unit = f.measure === 'duration' ? 'min' : f.unit.trim() || (n === 1 ? 'time' : 'times')
    target = quit ? `At most ${n} ${unit} a day` : `${n} ${unit}${f.scheduleType === 'weekly' || f.scheduleType === 'monthly' ? ' each time' : ''}`
  }
  const days = f.scheduleType === 'weekdays' && f.days.length === 0 ? 'Pick some days' : describeSchedule(scheduleOf(f))
  return `${target} · ${days}`
}

function validate(f: Form): string | null {
  if (!f.name.trim()) return 'Give the habit a name.'
  if (f.name.trim().length > 80) return 'Keep the name under 80 characters.'
  if (f.measure !== 'check' && f.kind === 'build' && !(f.target > 0)) return 'Set a target above zero.'
  if (f.measure !== 'check' && f.kind === 'quit' && !(f.target >= 0)) return 'Set a daily limit of zero or more.'
  if (f.target > 100_000) return 'That target is a little too ambitious. Keep it under 100,000.'
  if (f.scheduleType === 'weekdays' && f.days.length === 0) return 'Pick at least one day.'
  if (f.kind === 'quit' && (f.scheduleType === 'weekly' || f.scheduleType === 'monthly')) return 'Quit habits need a daily or specific-days schedule.'
  if (new Set(f.reminders).size !== f.reminders.length) return 'Each reminder needs a different time.'
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.startDate)) return 'Pick a start date.'
  return null
}

/** The last character the user typed, as one emoji (or letter). */
function lastGrapheme(s: string): string {
  const t = s.trim()
  if (!t) return ''
  const parts = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(t), (x) => x.segment) : Array.from(t)
  const g = parts[parts.length - 1] ?? ''
  return new TextEncoder().encode(g).length <= 32 ? g : ''
}

const MEASURE_HELP: Record<Kind, Record<Measure, string>> = {
  build: {
    check: 'Tap once when it’s done.',
    count: 'Count toward a target, like pages or glasses.',
    duration: 'Add minutes toward a target.',
  },
  quit: {
    check: 'Every day without it counts. Log a slip if it happens.',
    count: 'Stay at or under a daily limit, like cups of coffee.',
    duration: 'Stay at or under a daily time limit, like minutes of social media.',
  },
}

const SCHEDULE_HELP: Record<ScheduleType, string> = {
  daily: 'Due every day.',
  weekdays: 'Due only on the days you pick.',
  weekly: 'Any days you like. The streak counts in weeks.',
  monthly: 'Any days you like. The streak counts in months.',
  interval: 'Due every few days, counting from the start date.',
}

function Stepper({ value, min, max, onChange, label }: { value: number; min: number; max: number; onChange: (n: number) => void; label: string }) {
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" className="icon-btn icon-btn--soft" onClick={() => onChange(Math.max(min, value - 1))} aria-label={`Decrease ${label}`} disabled={value <= min}>
        <Minus size={20} aria-hidden />
      </button>
      <output aria-live="polite">{value}</output>
      <button type="button" className="icon-btn icon-btn--soft" onClick={() => onChange(Math.min(max, value + 1))} aria-label={`Increase ${label}`} disabled={value >= max}>
        <Plus size={20} aria-hidden />
      </button>
    </div>
  )
}

export function HabitEditor({ id }: { id?: string }) {
  const habits = useHabits()
  const weekStart = useWeekStart()
  // Reminders are push notifications from the server; a static-only copy has none.
  const server = useServer()
  const user = useUser()
  const [existing, setExisting] = useState<Habit | null | undefined>(id ? undefined : null)
  const [form, setForm] = useState<Form>(() => toForm())
  const [more, setMore] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!id) return
    void db.habits.get(id).then((h) => {
      const doc = h && !h.deleted ? (plain(h) as Habit) : null
      setExisting(doc)
      if (doc) {
        setForm(toForm(doc))
        setMore(!!(doc.reminders?.length || doc.stackAfter || doc.description))
      }
    })
  }, [id])

  if (existing === undefined) return null
  if (id && existing === null) {
    return (
      <>
        <TopBar showBack />
        <h1 className="page-title">Habit not found</h1>
        <p className="muted">It may have been deleted on another device.</p>
      </>
    )
  }

  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((f) => ({ ...f, [k]: v }))
    setError(null)
  }
  const quit = form.kind === 'quit'
  const weekdayOrder = Array.from({ length: 7 }, (_, i) => (weekStart + i) % 7)
  const others = (habits ?? []).filter((h) => h.id !== existing?.id && !h.archivedOn)
  const canRemind = server !== 'absent' || !!user || form.reminders.length > 0
  const activeStarter = STARTERS.find((s) => s.habit.name === form.name && (s.habit.emoji ?? '') === form.emoji)
  const finePointer = typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches

  const applyStarter = (s: Starter) => {
    setForm((f) => ({
      ...toForm(newHabit(s.habit, 0)),
      startDate: f.startDate,
      reminders: f.reminders,
      stackAfter: f.stackAfter,
      description: f.description,
    }))
    setError(null)
  }

  const setKind = (kind: Kind) =>
    setForm((f) => ({
      ...f,
      kind,
      target: f.measure === 'check' ? (kind === 'quit' ? 0 : 1) : kind === 'build' ? Math.max(1, f.target) : f.target,
      scheduleType: kind === 'quit' && (f.scheduleType === 'weekly' || f.scheduleType === 'monthly') ? 'daily' : f.scheduleType,
    }))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const problem = validate(form)
    if (problem) {
      setError(problem)
      return
    }
    const fields: Partial<Habit> & Pick<Habit, 'name'> = {
      name: form.name.trim(),
      emoji: form.emoji.trim() || undefined,
      description: form.description.trim() || undefined,
      kind: form.kind,
      measure: form.measure,
      target: form.measure === 'check' ? (quit ? 0 : 1) : Number(form.target),
      unit: form.measure === 'count' ? form.unit.trim() || undefined : form.measure === 'duration' ? 'min' : undefined,
      schedule: scheduleOf(form),
      startDate: form.startDate,
      reminders: form.reminders.length ? [...form.reminders].sort() : undefined,
      stackAfter: form.stackAfter || undefined,
    }
    const maxOrder = Math.max(0, ...(habits ?? []).map((h) => h.sortOrder))
    const habit: Habit = existing ? { ...existing, ...fields } : newHabit(fields, maxOrder + 1)
    for (const k of Object.keys(habit) as (keyof Habit)[]) if (habit[k] === undefined) delete habit[k]
    await saveHabit(habit)
    if (existing) {
      toast('Changes saved')
      back(`/habits/${habit.id}`)
    } else {
      toast(`Added ${habit.emoji ? `${habit.emoji} ` : ''}${habit.name}`)
      back('/')
    }
  }

  return (
    <>
      <TopBar showBack right={<span className="topbar__label">{existing ? 'Edit habit' : 'New habit'}</span>} />

      {!existing ? (
        <section className="ideas" aria-labelledby="ideas-title">
          <h2 id="ideas-title" className="eyebrow">
            Start from an idea
          </h2>
          <div className="ideas__row">
            {STARTERS.map((s) => (
              <button key={s.id} type="button" className="chip chip--starter" aria-pressed={activeStarter?.id === s.id} onClick={() => applyStarter(s)}>
                <span aria-hidden>{s.habit.emoji}</span> {s.label}
              </button>
            ))}
          </div>
        </section>
      ) : null}

      <div className="preview" data-kind={form.kind} aria-live="polite">
        <span className="preview__icon" aria-hidden>
          {form.emoji || (quit ? '🚫' : '✨')}
        </span>
        <span className="preview__text">
          <strong>{form.name.trim() || (quit ? 'Something to quit or limit' : 'Your new habit')}</strong>
          <span>
            {summaryOf(form)}
            {form.reminders.length ? ` · ${form.reminders.length === 1 ? `Reminder at ${formatTime(toMinutes(form.reminders[0]))}` : `${form.reminders.length} reminders`}` : ''}
          </span>
        </span>
      </div>

      <form onSubmit={submit} noValidate className="editor">
        <fieldset className="field">
          <legend>What kind of habit?</legend>
          <div className="segmented segmented--even">
            <button type="button" className="chip" aria-pressed={!quit} onClick={() => setKind('build')}>
              Build a habit
            </button>
            <button type="button" className="chip chip--ice" aria-pressed={quit} onClick={() => setKind('quit')}>
              Quit or limit
            </button>
          </div>
        </fieldset>

        <label className="field">
          <span>Name</span>
          <input
            className="input"
            value={form.name}
            onChange={(e) => set('name', e.target.value)}
            placeholder={quit ? 'No sugar after dinner' : 'Read before bed'}
            maxLength={80}
            autoFocus={!existing && finePointer}
            enterKeyHint="done"
            required
          />
        </label>

        <fieldset className="field">
          <legend>Icon</legend>
          <div className="emoji-grid">
            {EMOJI.map((em) => (
              <button type="button" key={em} className="chip chip--emoji" aria-pressed={form.emoji === em} onClick={() => set('emoji', form.emoji === em ? '' : em)} aria-label={`Use ${em}`}>
                {em}
              </button>
            ))}
            <input
              className="input input--emoji"
              value={form.emoji && !EMOJI.includes(form.emoji) ? form.emoji : ''}
              onChange={(e) => set('emoji', lastGrapheme(e.target.value))}
              placeholder="Any"
              aria-label="Or type any emoji"
              data-filled={!!form.emoji && !EMOJI.includes(form.emoji)}
            />
          </div>
        </fieldset>

        <fieldset className="field">
          <legend>How do you track it?</legend>
          <div className="segmented segmented--even">
            {(
              [
                ['check', quit ? 'Avoid it' : 'Done or not'],
                ['count', quit ? 'Daily limit' : 'Count'],
                ['duration', 'Minutes'],
              ] as const
            ).map(([m, text]) => (
              <button
                type="button"
                key={m}
                className={`chip${quit ? ' chip--ice' : ''}`}
                aria-pressed={form.measure === m}
                onClick={() =>
                  setForm((f) => ({
                    ...f,
                    measure: m,
                    target: m === 'check' ? (quit ? 0 : 1) : f.target > 1 ? f.target : quit ? 2 : 10,
                  }))
                }
              >
                {text}
              </button>
            ))}
          </div>
          <small>{MEASURE_HELP[form.kind][form.measure]}</small>
        </fieldset>

        {form.measure !== 'check' ? (
          <div className={`field-row${form.measure === 'count' ? ' field-row--2' : ''}`}>
            <label className="field">
              <span>{quit ? 'At most, per day' : form.scheduleType === 'weekly' || form.scheduleType === 'monthly' ? 'Target each time' : 'Daily target'}</span>
              <div className="input-affix">
                <input
                  className="input"
                  type="number"
                  inputMode="decimal"
                  min={quit ? 0 : 1}
                  step="any"
                  value={Number.isNaN(form.target) ? '' : form.target}
                  onChange={(e) => set('target', e.target.value === '' ? Number.NaN : Number(e.target.value))}
                />
                {form.measure === 'duration' ? <span aria-hidden>min</span> : null}
              </div>
            </label>
            {form.measure === 'count' ? (
              <label className="field">
                <span>Unit</span>
                <input className="input" value={form.unit} onChange={(e) => set('unit', e.target.value)} placeholder={quit ? 'cups' : 'pages'} maxLength={24} />
              </label>
            ) : null}
          </div>
        ) : null}

        <fieldset className="field">
          <legend>How often?</legend>
          <div className="segmented">
            {(
              [
                ['daily', 'Every day'],
                ['weekdays', 'Specific days'],
                ['weekly', 'Times a week'],
                ['monthly', 'Times a month'],
                ['interval', 'Every few days'],
              ] as const
            )
              .filter(([t]) => !quit || (t !== 'weekly' && t !== 'monthly'))
              .map(([t, text]) => (
                <button type="button" key={t} className="chip" aria-pressed={form.scheduleType === t} onClick={() => set('scheduleType', t)}>
                  {text}
                </button>
              ))}
          </div>
          {form.scheduleType === 'weekdays' ? (
            <div className="weekday-picker" role="group" aria-label="Days">
              {weekdayOrder.map((d) => {
                const on = form.days.includes(d)
                return (
                  <button type="button" key={d} className="chip" aria-pressed={on} onClick={() => set('days', on ? form.days.filter((x) => x !== d) : [...form.days, d])}>
                    {WEEKDAY_SHORT[d]}
                  </button>
                )
              })}
            </div>
          ) : null}
          {form.scheduleType === 'weekly' || form.scheduleType === 'monthly' ? (
            <div className="inline-control">
              <Stepper value={form.times} min={1} max={form.scheduleType === 'weekly' ? 7 : 31} onChange={(n) => set('times', n)} label="times" />
              <span>times a {form.scheduleType === 'weekly' ? 'week' : 'month'}</span>
            </div>
          ) : null}
          {form.scheduleType === 'interval' ? (
            <div className="inline-control">
              <span>Every</span>
              <Stepper value={form.every} min={2} max={365} onChange={(n) => set('every', n)} label="days between" />
              <span>days</span>
            </div>
          ) : null}
          <small>{SCHEDULE_HELP[form.scheduleType]}</small>
        </fieldset>

        <details className="more" open={more} onToggle={(e) => setMore(e.currentTarget.open)}>
          <summary>
            More options
            <span className="muted small">{canRemind ? 'Reminders, habit stacking, start date, notes' : 'Habit stacking, start date, notes'}</span>
          </summary>

          {canRemind ? (
            <fieldset className="field">
              <legend>Reminders</legend>
              {form.reminders.map((r, i) => (
                <div key={i} className="reminder">
                  <Bell size={18} aria-hidden />
                  <input
                    className="input"
                    type="time"
                    value={r}
                    onChange={(e) =>
                      set(
                        'reminders',
                        form.reminders.map((x, j) => (j === i ? e.target.value : x)),
                      )
                    }
                    aria-label={`Reminder ${i + 1}`}
                  />
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() =>
                      set(
                        'reminders',
                        form.reminders.filter((_, j) => j !== i),
                      )
                    }
                    aria-label={`Remove reminder ${i + 1}`}
                  >
                    <X size={20} aria-hidden />
                  </button>
                </div>
              ))}
              {form.reminders.length < 6 ? (
                <div>
                  <button type="button" className="btn btn--ghost btn--small" onClick={() => set('reminders', [...form.reminders, form.reminders.length ? '20:00' : '08:00'])}>
                    <Plus size={16} aria-hidden /> Add a reminder
                  </button>
                </div>
              ) : null}
              <small>Reminders arrive as notifications once you’re signed in and have turned them on under You.</small>
            </fieldset>
          ) : null}

          {others.length ? (
            <label className="field">
              <span>Stack it after another habit</span>
              <select className="input" value={form.stackAfter} onChange={(e) => set('stackAfter', e.target.value)}>
                <option value="">No anchor</option>
                {others.map((h) => (
                  <option key={h.id} value={h.id}>
                    After {h.emoji ? `${h.emoji} ` : ''}
                    {h.name}
                  </option>
                ))}
              </select>
              <small>Habit stacking: “After I meditate, I journal.” An existing routine is the best reminder.</small>
            </label>
          ) : null}

          <label className="field">
            <span>Start date</span>
            <input className="input" type="date" value={form.startDate} onChange={(e) => set('startDate', e.target.value)} />
            <small>Days before this don’t count against you.</small>
          </label>

          <label className="field">
            <span>Why it matters</span>
            <textarea
              className="input"
              value={form.description}
              onChange={(e) => set('description', e.target.value)}
              maxLength={500}
              placeholder={quit ? 'I want to fall asleep without my phone.' : 'I want to finish a book a month.'}
            />
          </label>
        </details>

        <div className="form-actions">
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="form-actions__buttons">
            <button type="button" className="btn btn--ghost" onClick={() => back()}>
              Cancel
            </button>
            <button type="submit" className="btn btn--primary">
              {existing ? 'Save changes' : 'Create habit'}
            </button>
          </div>
        </div>
      </form>
    </>
  )
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}
