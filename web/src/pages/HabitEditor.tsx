import { Check, Minus, Plus, X } from 'lucide-react'
import { type FormEvent, type ReactNode, useState } from 'react'
import { Badge } from '../components/HabitIcon'
import { DraftFacts } from '../components/QuickAdd'
import { TopBar } from '../components/Shell'
import { newHabit, saveHabit, sortKey } from '../db/repo'
import { WEEKDAY_SHORT, formatDay, localDay } from '../engine/date'
import type { Daypart, Habit, Kind, Measure, Schedule, ScheduleType } from '../engine/types'
import { type Model, useModel } from '../hooks/useData'
import { DAYPARTS } from '../lib/day'
import { HUES, freeHue, hueFrom, paint } from '../lib/hues'
import { ICONS, iconOf } from '../lib/icons'
import { type Draft, iconFor, parseHabitText } from '../lib/parse'
import { back, navigate, useLocation } from '../lib/router'
import { toast } from '../lib/ui'

interface Form {
  name: string
  emoji: string
  /** Empty until one is picked: then the icon suggests it. */
  color: string
  description: string
  kind: Kind
  measure: Measure
  target: string
  unit: string
  scheduleType: ScheduleType
  days: number[]
  times: number
  every: number
  daypart: Daypart | ''
  startDate: string
  reminders: string[]
  stackAfter: string
}

function toForm(h?: Partial<Habit>): Form {
  const kind = h?.kind ?? 'build'
  const measure = h?.measure ?? 'check'
  return {
    name: h?.name ?? '',
    emoji: h?.emoji ?? '',
    color: h?.color ?? '',
    description: h?.description ?? '',
    kind,
    measure,
    target: String(measure === 'check' ? (kind === 'quit' ? 0 : 1) : (h?.target ?? 10)),
    unit: h?.unit ?? '',
    scheduleType: h?.schedule?.type ?? 'daily',
    days: h?.schedule?.days ?? [1, 2, 3, 4, 5],
    times: h?.schedule?.times ?? 3,
    every: h?.schedule?.every ?? 2,
    daypart: h?.daypart ?? '',
    startDate: h?.startDate ?? formatDay(localDay()),
    reminders: h?.reminders ?? [],
    stackAfter: h?.stackAfter ?? '',
  }
}

function scheduleOf(f: Form): Schedule {
  if (f.scheduleType === 'weekdays') return { type: 'weekdays', days: [...f.days].sort((a, b) => a - b) }
  if (f.scheduleType === 'interval') return { type: 'interval', every: f.every }
  if (f.scheduleType === 'daily') return { type: 'daily' }
  return { type: f.scheduleType, times: f.times }
}

const numberOf = (s: string) => (s.trim() ? Number(s.replace(',', '.')) : Number.NaN)

const REMINDER_NOTE = __ANDROID__ ? 'They come on this phone, and on your watch.' : 'Turn reminders on in Me to get them as notifications.'

/** What the form says, as the fields of a habit. Empty ones are left out. */
function draftOf(f: Form): Draft {
  const quit = f.kind === 'quit'
  const unit = f.measure === 'duration' ? 'min' : f.measure === 'count' ? f.unit.trim() : ''
  return {
    name: f.name.trim(),
    kind: f.kind,
    measure: f.measure,
    target: f.measure === 'check' ? (quit ? 0 : 1) : numberOf(f.target),
    schedule: scheduleOf(f),
    ...(f.emoji.trim() ? { emoji: f.emoji.trim() } : {}),
    ...(f.description.trim() ? { description: f.description.trim() } : {}),
    ...(unit ? { unit } : {}),
    ...(f.daypart ? { daypart: f.daypart } : {}),
    ...(f.reminders.length ? { reminders: [...f.reminders].sort() } : {}),
    ...(f.stackAfter ? { stackAfter: f.stackAfter } : {}),
  }
}

function problemWith(f: Form): string | null {
  const target = numberOf(f.target)
  if (!f.name.trim()) return 'Give the habit a name.'
  if (f.measure !== 'check') {
    if (!Number.isFinite(target) || target > 100_000) return 'Set a number up to 100,000.'
    if (f.kind === 'build' && target <= 0) return 'Set a daily target above zero.'
    if (target < 0) return 'Set a daily limit of zero or more.'
  }
  if (f.scheduleType === 'weekdays' && !f.days.length) return 'Pick at least one day.'
  if (!/^\d{4}-\d\d-\d\d$/.test(f.startDate)) return 'Pick a start date.'
  if (f.reminders.some((r) => !r)) return 'Fill in the reminder times, or remove the empty ones.'
  if (new Set(f.reminders).size !== f.reminders.length) return 'Each reminder needs a different time.'
  if (new TextEncoder().encode(f.emoji.trim()).length > 32) return 'Use a single emoji as the icon.'
  return null
}

function Stepper({ value, min, max, onChange, label }: { value: number; min: number; max: number; onChange: (n: number) => void; label: string }) {
  return (
    <span className="stepper" role="group" aria-label={label}>
      <button type="button" className="round round--small" onClick={() => onChange(Math.max(min, value - 1))} aria-label={`Fewer ${label}`} disabled={value <= min}>
        <Minus size={18} aria-hidden />
      </button>
      <output aria-live="polite">{value}</output>
      <button type="button" className="round round--small" onClick={() => onChange(Math.min(max, value + 1))} aria-label={`More ${label}`} disabled={value >= max}>
        <Plus size={18} aria-hidden />
      </button>
    </span>
  )
}

/** A choice where one is always picked. */
function Choice<T extends string>({ legend, options, value, onPick, children }: { legend: string; options: ReadonlyArray<readonly [T, string]>; value: T; onPick: (v: T) => void; children?: ReactNode }) {
  return (
    <fieldset className="field">
      <legend>{legend}</legend>
      <div className="chips">
        {options.map(([v, text]) => (
          <button type="button" key={v} className="chip" aria-pressed={value === v} onClick={() => onPick(v)}>
            {text}
          </button>
        ))}
      </div>
      {children}
    </fieldset>
  )
}

export function HabitEditor({ id, text = '' }: { id?: string; text?: string }) {
  const model = useModel()
  if (!model) return null
  const existing = id ? model.habits.find((h) => h.id === id) : undefined
  if (id && !existing) {
    return (
      <>
        <TopBar showBack />
        <div className="empty">
          <h2>This habit no longer exists</h2>
        </div>
      </>
    )
  }
  return <EditorForm model={model} existing={existing} text={text} />
}

function EditorForm({ model, existing, text }: { model: Model; existing?: Habit; text: string }) {
  const { query } = useLocation()
  const [form, setForm] = useState<Form>(() => {
    const after = model.active.find((h) => h.id === query.get('after'))
    return toForm(existing ?? { daypart: after?.daypart, stackAfter: after?.id, ...parseHabitText(text, model.active) })
  })
  const [error, setError] = useState<string | null>(null)
  const set = (patch: Partial<Form>) => {
    setForm((f) => ({ ...f, ...patch }))
    setError(null)
  }
  const quit = form.kind === 'quit'
  const week = Array.from({ length: 7 }, (_, i) => (model.weekStart + i) % 7)
  const others = model.active.filter((h) => h.id !== existing?.id)
  const draft = draftOf(form)
  const suggested = form.emoji ? undefined : iconFor(form.name)
  const emoji = draft.emoji ?? suggested
  const hue = form.color ? hueFrom(form.color) : existing ? model.hues.get(existing.id)! : freeHue({ emoji }, model.active.map((h) => model.hues.get(h.id)!))
  const picked = iconOf({ emoji })

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const problem = problemWith(form)
    if (problem) {
      setError(problem)
      return
    }
    const fields = { ...draft, ...(emoji ? { emoji } : {}), color: hue.hex, startDate: form.startDate }
    // Rebuild from the form, so a field that was emptied is gone from the habit too.
    const habit: Habit = existing
      ? { id: existing.id, sortOrder: existing.sortOrder, ...(existing.archivedOn ? { archivedOn: existing.archivedOn } : {}), ...fields }
      : newHabit(fields, sortKey(model.habits, fields.stackAfter))
    await saveHabit(habit)
    if (existing) back()
    else navigate('/', { replace: true })
    toast(existing ? 'Changes saved' : `${habit.name} added`)
  }

  return (
    <>
      <TopBar showBack title={existing ? 'Edit habit' : 'New habit'} />
      <form onSubmit={submit} noValidate className="editor" style={paint(hue)}>
        <div className="preview">
          <Badge habit={{ name: draft.name || '?', emoji }} hue={hue} size={64} solid />
          <div>
            <strong>{draft.name || 'Your habit'}</strong>
            <DraftFacts draft={{ ...draft, target: Number.isFinite(draft.target) ? draft.target : 0 }} habits={model.habits} />
          </div>
        </div>

        <div className="card">
          <label className="field">
            <span>Name</span>
            <input className="input" value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder={quit ? 'No sugar after dinner' : 'Read before bed'} maxLength={80} />
          </label>
          <Choice
            legend="What do you want to do?"
            options={[['build', 'Do it more'], ['quit', 'Quit or limit it']]}
            value={form.kind}
            onPick={(kind) => set({ kind, ...(kind === 'quit' && (form.scheduleType === 'weekly' || form.scheduleType === 'monthly') ? { scheduleType: 'daily' as const } : {}) })}
          />
          <fieldset className="field">
            <legend>Icon</legend>
            <div className="icons">
              {ICONS.map(({ id, Icon, emoji: [stored], label }) => (
                <button type="button" key={id} aria-pressed={picked?.id === id} onClick={() => set({ emoji: stored })} aria-label={label} title={label}>
                  <Icon size={23} aria-hidden />
                </button>
              ))}
            </div>
            <label className="inline icons__own">
              <span>Or any emoji</span>
              <input className="input" value={picked ? '' : form.emoji} onChange={(e) => set({ emoji: e.target.value })} placeholder="🦄" maxLength={16} />
            </label>
          </fieldset>
          <fieldset className="field">
            <legend>Color</legend>
            <div className="swatches">
              {HUES.map((h) => (
                <button type="button" key={h.id} style={paint(h)} aria-pressed={hue.id === h.id} onClick={() => set({ color: h.hex })} aria-label={h.name} title={h.name}>
                  <Check size={20} strokeWidth={3} aria-hidden />
                </button>
              ))}
            </div>
          </fieldset>
        </div>

        <div className="card">
          <Choice
            legend="How do you measure it?"
            options={[['check', quit ? 'Avoid it completely' : 'Done or not'], ['count', quit ? 'A daily limit' : 'A number'], ['duration', 'Minutes']]}
            value={form.measure}
            onPick={(measure) => set({ measure, ...(form.measure === 'check' && measure !== 'check' ? { target: quit ? '2' : '10' } : {}) })}
          >
            {form.measure === 'check' ? null : (
              <div className="pair">
                <label className="field">
                  <span>{quit ? 'At most, per day' : 'Daily target'}</span>
                  <input className="input" inputMode="decimal" value={form.target} onChange={(e) => set({ target: e.target.value })} />
                </label>
                {form.measure === 'count' ? (
                  <label className="field">
                    <span>Unit</span>
                    <input className="input" value={form.unit} onChange={(e) => set({ unit: e.target.value })} placeholder={quit ? 'cups' : 'pages'} maxLength={24} />
                  </label>
                ) : null}
              </div>
            )}
          </Choice>
          <Choice
            legend="How often?"
            options={(
              [
                ['daily', 'Every day'],
                ['weekdays', 'Specific days'],
                ['weekly', 'Times a week'],
                ['monthly', 'Times a month'],
                ['interval', 'Every few days'],
              ] as const
            ).filter(([t]) => !quit || (t !== 'weekly' && t !== 'monthly'))}
            value={form.scheduleType}
            onPick={(scheduleType) => set({ scheduleType, ...(scheduleType === 'weekly' ? { times: Math.min(7, form.times) } : {}) })}
          >
            {form.scheduleType === 'weekdays' ? (
              <div className="weekdays">
                {week.map((d) => (
                  <button type="button" key={d} aria-pressed={form.days.includes(d)} onClick={() => set({ days: form.days.includes(d) ? form.days.filter((x) => x !== d) : [...form.days, d] })}>
                    {WEEKDAY_SHORT[d]}
                  </button>
                ))}
              </div>
            ) : null}
            {form.scheduleType === 'weekly' || form.scheduleType === 'monthly' ? (
              <p className="inline">
                <Stepper value={form.times} min={1} max={form.scheduleType === 'weekly' ? 7 : 31} onChange={(times) => set({ times })} label="times" />
                {form.times === 1 ? 'time' : 'times'} a {form.scheduleType === 'weekly' ? 'week' : 'month'}, on any days
              </p>
            ) : null}
            {form.scheduleType === 'interval' ? (
              <p className="inline">
                Every
                <Stepper value={form.every} min={2} max={365} onChange={(every) => set({ every })} label="days between" />
                days
              </p>
            ) : null}
          </Choice>
        </div>

        <div className="card">
          <Choice legend="Part of the day" options={DAYPARTS.map((p) => [p.id, p.label] as const)} value={form.daypart} onPick={(daypart) => set({ daypart })} />
          <fieldset className="field">
            <legend>Reminders</legend>
            {form.reminders.map((r, i) => (
              <div key={i} className="inline">
                <input className="input" type="time" value={r} onChange={(e) => set({ reminders: form.reminders.map((x, j) => (j === i ? e.target.value : x)) })} aria-label={`Reminder ${i + 1}`} />
                <button type="button" className="icon-btn" onClick={() => set({ reminders: form.reminders.filter((_, j) => j !== i) })} aria-label={`Remove reminder ${i + 1}`}>
                  <X size={20} aria-hidden />
                </button>
              </div>
            ))}
            {form.reminders.length < 6 ? (
              <button type="button" className="btn btn--small" onClick={() => set({ reminders: [...form.reminders, ['08:00', '20:00', '12:00', '17:00', '10:00', '21:30'].find((t) => !form.reminders.includes(t))!] })}>
                <Plus size={16} aria-hidden /> Add a reminder
              </button>
            ) : null}
            <small>{REMINDER_NOTE}</small>
          </fieldset>
          {others.length ? (
            <label className="field">
              <span>Do it right after</span>
              <select className="input" value={form.stackAfter} onChange={(e) => set({ stackAfter: e.target.value, daypart: form.daypart || (others.find((h) => h.id === e.target.value)?.daypart ?? '') })}>
                <option value="">Nothing in particular</option>
                {others.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                  </option>
                ))}
              </select>
              <small>Habits stick faster when they follow one you already have.</small>
            </label>
          ) : null}
        </div>

        <div className="card">
          <label className="field">
            <span>Why it matters to you</span>
            <textarea className="input" value={form.description} onChange={(e) => set({ description: e.target.value })} maxLength={500} placeholder="I want to fall asleep without my phone." />
          </label>
          <label className="field">
            <span>Start date</span>
            <input className="input" type="date" value={form.startDate} onChange={(e) => set({ startDate: e.target.value })} />
          </label>
        </div>

        <div className="editor__save">
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
          <button type="submit" className="btn btn--hue">
            {existing ? 'Save changes' : 'Add habit'}
          </button>
        </div>
      </form>
    </>
  )
}
