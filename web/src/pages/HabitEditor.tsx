import { Minus, Plus, X } from 'lucide-react'
import { type FormEvent, useEffect, useState } from 'react'
import { TopBar } from '../components/Shell'
import { db, plain } from '../db/db'
import { newHabit, saveHabit } from '../db/repo'
import { WEEKDAY_SHORT, formatDay, localDay } from '../engine/date'
import type { Habit, Kind, Measure, ScheduleType } from '../engine/types'
import { useHabits, useWeekStart } from '../hooks/useData'
import { back, navigate } from '../lib/router'

const EMOJI = ['📚', '🧘', '💧', '🏃', '🏋️', '🥗', '😴', '✍️', '🎸', '🧹', '💊', '🚭', '📵', '☕', '🌿', '💻']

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

function validate(f: Form): string | null {
  if (!f.name.trim()) return 'Give the habit a name.'
  if (f.name.trim().length > 80) return 'Keep the name under 80 characters.'
  if (f.measure !== 'check' && f.kind === 'build' && !(f.target > 0)) return 'Set a daily target above zero.'
  if (f.measure !== 'check' && f.kind === 'quit' && !(f.target >= 0)) return 'Set a daily limit of zero or more.'
  if (f.scheduleType === 'weekdays' && f.days.length === 0) return 'Pick at least one day.'
  if (f.kind === 'quit' && (f.scheduleType === 'weekly' || f.scheduleType === 'monthly')) return 'Quit habits need a daily or specific-days schedule.'
  if (new Set(f.reminders).size !== f.reminders.length) return 'Each reminder needs a different time.'
  return null
}

function Stepper({ value, min, max, onChange, label }: { value: number; min: number; max: number; onChange: (n: number) => void; label: string }) {
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" className="icon-btn" onClick={() => onChange(Math.max(min, value - 1))} aria-label={`Decrease ${label}`} disabled={value <= min}>
        <Minus size={20} aria-hidden />
      </button>
      <output aria-live="polite">{value}</output>
      <button type="button" className="icon-btn" onClick={() => onChange(Math.min(max, value + 1))} aria-label={`Increase ${label}`} disabled={value >= max}>
        <Plus size={20} aria-hidden />
      </button>
    </div>
  )
}

export function HabitEditor({ id }: { id?: string }) {
  const habits = useHabits()
  const weekStart = useWeekStart()
  const [existing, setExisting] = useState<Habit | null | undefined>(id ? undefined : null)
  const [form, setForm] = useState<Form>(() => toForm())
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!id) return
    void db.habits.get(id).then((h) => {
      const doc = h && !h.deleted ? (plain(h) as Habit) : null
      setExisting(doc)
      if (doc) setForm(toForm(doc))
    })
  }, [id])

  if (existing === undefined) return null
  if (id && existing === null) {
    return (
      <>
        <TopBar showBack />
        <p className="muted">This habit no longer exists.</p>
      </>
    )
  }

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }))
  const quit = form.kind === 'quit'
  const weekdayOrder = Array.from({ length: 7 }, (_, i) => (weekStart + i) % 7)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const problem = validate(form)
    if (problem) {
      setError(problem)
      return
    }
    const schedule =
      form.scheduleType === 'weekdays'
        ? { type: form.scheduleType, days: [...form.days].sort() }
        : form.scheduleType === 'interval'
          ? { type: form.scheduleType, every: form.every }
          : form.scheduleType === 'weekly' || form.scheduleType === 'monthly'
            ? { type: form.scheduleType, times: form.times }
            : { type: form.scheduleType }
    const fields: Partial<Habit> & Pick<Habit, 'name'> = {
      name: form.name.trim(),
      emoji: form.emoji.trim() || undefined,
      description: form.description.trim() || undefined,
      kind: form.kind,
      measure: form.measure,
      target: form.measure === 'check' ? (quit ? 0 : 1) : Number(form.target),
      unit: form.measure === 'count' ? form.unit.trim() || undefined : form.measure === 'duration' ? 'min' : undefined,
      schedule,
      startDate: form.startDate,
      reminders: form.reminders.length ? [...form.reminders].sort() : undefined,
      stackAfter: form.stackAfter || undefined,
    }
    const maxOrder = Math.max(0, ...(habits ?? []).map((h) => h.sortOrder))
    const habit: Habit = existing ? { ...existing, ...fields } : newHabit(fields, maxOrder + 1)
    for (const k of Object.keys(habit) as (keyof Habit)[]) if (habit[k] === undefined) delete habit[k]
    await saveHabit(habit)
    navigate(`/habits/${habit.id}`, { replace: true })
  }

  return (
    <>
      <TopBar showBack right={<span className="topbar__title">{existing ? 'Edit habit' : 'New habit'}</span>} />
      <form onSubmit={submit} noValidate>
        <fieldset className="field">
          <legend>What kind of habit?</legend>
          <div className="segmented">
            <button type="button" className="chip" aria-pressed={!quit} onClick={() => setForm((f) => ({ ...f, kind: 'build', target: f.measure === 'check' ? 1 : Math.max(1, f.target) }))}>
              Build a habit
            </button>
            <button
              type="button"
              className="chip chip--ice"
              aria-pressed={quit}
              onClick={() =>
                setForm((f) => ({
                  ...f,
                  kind: 'quit',
                  target: f.measure === 'check' ? 0 : f.target,
                  scheduleType: f.scheduleType === 'weekly' || f.scheduleType === 'monthly' ? 'daily' : f.scheduleType,
                }))
              }
            >
              Quit or limit
            </button>
          </div>
        </fieldset>

        <label className="field">
          <span>Name</span>
          <input className="input" value={form.name} onChange={(e) => set('name', e.target.value)} placeholder={quit ? 'No sugar after dinner' : 'Read before bed'} maxLength={80} autoFocus={!existing} required />
        </label>

        <fieldset className="field">
          <legend>Icon</legend>
          <div className="segmented">
            {EMOJI.map((em) => (
              <button type="button" key={em} className="chip" aria-pressed={form.emoji === em} onClick={() => set('emoji', form.emoji === em ? '' : em)} aria-label={`Use ${em}`}>
                {em}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="field">
          <legend>How do you track it?</legend>
          <div className="segmented">
            {(
              [
                ['check', quit ? 'Avoid it entirely' : 'Done or not'],
                ['count', quit ? 'Daily limit' : 'Count'],
                ['duration', 'Minutes'],
              ] as const
            ).map(([m, text]) => (
              <button type="button" key={m} className="chip" aria-pressed={form.measure === m} onClick={() => setForm((f) => ({ ...f, measure: m, target: m === 'check' ? (quit ? 0 : 1) : f.target > 1 ? f.target : quit ? 2 : 10 }))}>
                {text}
              </button>
            ))}
          </div>
        </fieldset>

        {form.measure !== 'check' ? (
          <div style={{ display: 'grid', gridTemplateColumns: form.measure === 'count' ? '1fr 1fr' : '1fr', gap: 12 }}>
            <label className="field">
              <span>{quit ? 'At most, per day' : 'Daily target'}</span>
              <input className="input" type="number" inputMode="decimal" min={quit ? 0 : 1} step="any" value={form.target} onChange={(e) => set('target', Number(e.target.value))} />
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
            <div className="segmented" style={{ marginTop: 6 }}>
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
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <Stepper value={form.times} min={1} max={form.scheduleType === 'weekly' ? 7 : 31} onChange={(n) => set('times', n)} label="times" />
              <small>times a {form.scheduleType === 'weekly' ? 'week' : 'month'}, on any days</small>
            </div>
          ) : null}
          {form.scheduleType === 'interval' ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <small>Every</small>
              <Stepper value={form.every} min={2} max={365} onChange={(n) => set('every', n)} label="days between" />
              <small>days</small>
            </div>
          ) : null}
        </fieldset>

        <fieldset className="field">
          <legend>Reminders</legend>
          <small>Reminders arrive as notifications when you're signed in and have turned them on in You.</small>
          {form.reminders.map((r, i) => (
            <div key={i} style={{ display: 'flex', gap: 8 }}>
              <input className="input" type="time" value={r} onChange={(e) => set('reminders', form.reminders.map((x, j) => (j === i ? e.target.value : x)))} aria-label={`Reminder ${i + 1}`} />
              <button type="button" className="icon-btn" onClick={() => set('reminders', form.reminders.filter((_, j) => j !== i))} aria-label={`Remove reminder ${i + 1}`}>
                <X size={20} aria-hidden />
              </button>
            </div>
          ))}
          {form.reminders.length < 6 ? (
            <div>
              <button type="button" className="btn btn--ghost" onClick={() => set('reminders', [...form.reminders, form.reminders.length ? '20:00' : '08:00'])}>
                <Plus size={18} aria-hidden /> Add a reminder
              </button>
            </div>
          ) : null}
        </fieldset>

        {(habits ?? []).filter((h) => h.id !== existing?.id).length ? (
          <label className="field">
            <span>Stack it after another habit</span>
            <small>Habit stacking: "After I finish my coffee, I will journal."</small>
            <select className="input" value={form.stackAfter} onChange={(e) => set('stackAfter', e.target.value)}>
              <option value="">No anchor</option>
              {(habits ?? [])
                .filter((h) => h.id !== existing?.id)
                .map((h) => (
                  <option key={h.id} value={h.id}>
                    After {h.name}
                  </option>
                ))}
            </select>
          </label>
        ) : null}

        <label className="field">
          <span>Start date</span>
          <input className="input" type="date" value={form.startDate} onChange={(e) => set('startDate', e.target.value)} />
        </label>

        <label className="field">
          <span>Why it matters (optional)</span>
          <textarea className="input" value={form.description} onChange={(e) => set('description', e.target.value)} maxLength={500} placeholder="I want to fall asleep without my phone." />
        </label>

        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}

        <div className="row-actions">
          <button type="submit" className="btn btn--primary btn--block">
            {existing ? 'Save changes' : 'Create habit'}
          </button>
          <button type="button" className="btn btn--ghost btn--block" onClick={() => back()}>
            Cancel
          </button>
        </div>
      </form>
    </>
  )
}
