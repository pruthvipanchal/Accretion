import { ChartNoAxesColumn, Check, Minus, Moon, Play, Plus, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { addAmount, setAmount, setNote, setRestDay, toggleDone } from '../db/repo'
import { type Day, formatDay } from '../engine/date'
import { isPeriodBased } from '../engine/evaluate'
import { useModel } from '../hooks/useData'
import { useNote } from '../hooks/useNote'
import { viewDay } from '../lib/day'
import { amount, capital, describeTarget, relativeDay, scheduleInline, stepFor, unitLabel } from '../lib/format'
import { navigate } from '../lib/router'
import { buzz, closeSheet, openSheet } from '../lib/ui'
import { badge } from './HabitCard'
import { Ring } from './Ring'
import { Sheet } from './Sheet'

/** Everything about one habit on one day: exact amount, rest, note, timer. */
export function DaySheet({ habitId, day, onClose }: { habitId: string; day: Day; onClose: () => void }) {
  const model = useModel()
  const habit = model?.habits.find((h) => h.id === habitId)
  const saved = model?.entries.find((e) => e.habitId === habitId && e.date === formatDay(day) && e.note)?.note ?? ''
  const [note, typeNote] = useNote(saved, (text) => habit && void setNote(habit, day, text))
  if (!model || !habit) return null

  const view = viewDay(model, habit, day)
  const { status, value } = view
  const quit = habit.kind === 'quit'
  const quantity = habit.measure !== 'check' && !isPeriodBased(habit.schedule)
  const slips = quit && habit.target === 0
  const step = quit ? 1 : stepFor(habit)
  const outside = status === 'outside'

  return (
    <Sheet
      title={habit.name}
      subtitle={`${capital(relativeDay(day, model.today))}, ${[describeTarget(habit).replace(/^A/, 'a'), scheduleInline(habit.schedule)].filter(Boolean).join(', ')}`}
      onClose={onClose}
    >
      {outside ? (
        <p className="muted">This day is outside the habit’s start and end dates, so there is nothing to log.</p>
      ) : (
        <>
          <div className="day-main">
            <Ring value={view.progress} tone={view.tone} size={112} stroke={8}>
              <span className="day-main__badge">{badge(habit)}</span>
            </Ring>
            {quantity || slips ? (
              <div className="day-main__amount">
                <button className="round" onClick={() => addAmount(habit, day, -step)} disabled={value <= 0} aria-label={slips ? 'Remove a slip' : `Take away ${step}`}>
                  <Minus size={24} aria-hidden />
                </button>
                <AmountInput key={`${day}`} value={value} label={slips ? 'Slips' : `${capital(unitLabel(habit, 2))} logged`} onSet={(n) => setAmount(habit, day, n)} />
                <button className="round" onClick={() => addAmount(habit, day, step)} aria-label={slips ? 'Add a slip' : `Add ${step}`}>
                  <Plus size={24} aria-hidden />
                </button>
              </div>
            ) : (
              <button
                className={`btn ${status === 'done' ? '' : 'btn--primary'}`}
                onClick={() => {
                  buzz()
                  void toggleDone(habit, day)
                }}
              >
                {status === 'done' ? <Undo2 size={18} aria-hidden /> : <Check size={18} aria-hidden />}
                {status === 'done' ? 'Not done after all' : 'Mark done'}
              </button>
            )}
            {quantity ? (
              <p className="muted small">
                {quit ? `At most ${amount(habit.target)}` : `Target ${amount(habit.target)}`} {unitLabel(habit, habit.target)}
              </p>
            ) : slips ? (
              <p className="muted small">{value ? 'Every day starts clean again.' : 'Clean. Log a slip only if it happened.'}</p>
            ) : null}
          </div>

          <div className="day-actions">
            {quantity && !quit && value < habit.target ? (
              <button className="btn" onClick={() => setAmount(habit, day, habit.target)}>
                <Check size={18} aria-hidden /> Whole target
              </button>
            ) : null}
            {habit.measure === 'duration' && !quit && day === model.today ? (
              <button className="btn" onClick={() => openSheet({ kind: 'focus', habitId })}>
                <Play size={18} aria-hidden /> Start a timer
              </button>
            ) : null}
            {status === 'skipped' ? (
              <button className="btn" onClick={() => setRestDay(habit, day, false)}>
                <Undo2 size={18} aria-hidden /> Undo rest day
              </button>
            ) : status !== 'done' && status !== 'not_due' ? (
              <button className="btn" onClick={() => setRestDay(habit, day, true)}>
                <Moon size={18} aria-hidden /> Rest day
              </button>
            ) : null}
          </div>
          {status === 'skipped' ? <p className="muted small">Rest days are for illness, travel or recovery. They pause a streak instead of breaking it.</p> : null}

          <label className="field">
            <span>Note</span>
            <textarea className="input" value={note} onChange={(e) => typeNote(e.target.value)} placeholder="How did it go?" maxLength={2000} />
          </label>
        </>
      )}
      <div className="row-actions">
        <button
          className="btn btn--block"
          onClick={() => {
            closeSheet()
            navigate(`/habits/${habit.id}`)
          }}
        >
          <ChartNoAxesColumn size={18} aria-hidden /> History, calendar and forecast
        </button>
      </div>
    </Sheet>
  )
}

/** A number you can type over. It saves when you leave the field or press Enter. */
function AmountInput({ value, label, onSet }: { value: number; label: string; onSet: (n: number) => void }) {
  const [text, setText] = useState<string | null>(null)
  const commit = () => {
    const n = Number((text ?? '').replace(',', '.'))
    if (text !== null && text.trim() && Number.isFinite(n) && n >= 0 && n !== value) onSet(Math.min(n, 1_000_000))
    setText(null)
  }
  return (
    <label className="amount">
      <input
        inputMode="decimal"
        value={text ?? String(Math.round(value * 10) / 10)}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
      />
      <span>{label}</span>
    </label>
  )
}
