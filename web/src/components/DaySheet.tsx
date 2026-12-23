import { CalendarDays, Check, ChevronRight, Minus, Moon, Play, Plus, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { addAmount, setAmount, setNote, setRestDay } from '../db/repo'
import { type Day, formatDay } from '../engine/date'
import { useModel } from '../hooks/useData'
import { useNote } from '../hooks/useNote'
import { hasAmount, statusLine, viewDay } from '../lib/day'
import { amount, capital, longDay, relativeDay, stepFor, unitLabel } from '../lib/format'
import { paint } from '../lib/hues'
import { logSlip, tapOf } from '../lib/log'
import { navigate } from '../lib/router'
import { closeSheet, openSheet } from '../lib/ui'
import { Badge, Ring } from './HabitIcon'
import { Sheet } from './Sheet'

/** Everything about one habit on one day: exact amount, rest, note, timer. */
export function DaySheet({ habitId, day, onClose }: { habitId: string; day: Day; onClose: () => void }) {
  const model = useModel()
  const habit = model?.habits.find((h) => h.id === habitId)
  const saved = model?.entries.find((e) => e.habitId === habitId && e.date === formatDay(day) && e.note)?.note ?? ''
  const [note, typeNote] = useNote(saved, (text) => habit && void setNote(habit, day, text))
  if (!model || !habit) return null

  const view = viewDay(model, habit, day)
  const { status, value, hue } = view
  const quit = habit.kind === 'quit'
  const slips = quit && habit.target === 0
  const counted = hasAmount(habit) || slips
  const step = quit ? 1 : stepFor(habit)
  const tap = tapOf(view, model.today)
  const timed = habit.measure === 'duration' && !quit && day === model.today && status !== 'done'

  return (
    <Sheet title={habit.name} subtitle={day >= model.today - 1 ? capital(relativeDay(day, model.today)) : longDay(day)} icon={<Badge habit={habit} hue={hue} size={48} />} onClose={onClose}>
      <div className="day" style={paint(hue)}>
        {status === 'outside' ? (
          <p className="muted">This day is outside the habit’s start and end dates, so there is nothing to log.</p>
        ) : (
          <>
            {counted ? (
              <div className="day__amount">
                <button className="round" onClick={() => addAmount(habit, day, -step)} disabled={value <= 0} aria-label={slips ? 'Remove a slip' : `Take away ${step}`}>
                  <Minus size={26} aria-hidden />
                </button>
                <Ring value={view.progress} size={156} stroke={11}>
                  <AmountInput key={day} value={value} label={slips ? 'Slips' : `${capital(unitLabel(habit, 2))} logged`} note={slips ? (value === 1 ? 'slip' : 'slips') : `of ${amount(habit.target)} ${unitLabel(habit, habit.target)}`} onSet={(n) => setAmount(habit, day, n)} />
                </Ring>
                <button className="round" onClick={() => (slips ? logSlip(habit, day) : addAmount(habit, day, step))} aria-label={slips ? 'Add a slip' : `Add ${step}`}>
                  <Plus size={26} aria-hidden />
                </button>
              </div>
            ) : (
              <button className="day__check" data-done={status === 'done' || undefined} onClick={tap.run} aria-label={tap.label}>
                <Ring value={status === 'done' ? 1 : view.period ? view.progress : 0} size={156} stroke={11}>
                  {status === 'done' ? <Check size={62} strokeWidth={3} aria-hidden /> : <span>Tap when done</span>}
                </Ring>
              </button>
            )}
            {hasAmount(habit) && !view.over && status !== 'skipped' ? null : (
              <p className="day__says" data-over={view.over || undefined}>
                {statusLine(view, model.today)}
              </p>
            )}

            <div className="actions actions--center">
              {timed ? (
                <button className="btn" onClick={() => openSheet({ kind: 'focus', habitId })}>
                  <Play size={17} aria-hidden /> Timer
                </button>
              ) : null}
              {counted && !quit && value < habit.target ? (
                <button className="btn" onClick={() => setAmount(habit, day, habit.target)}>
                  <Check size={18} aria-hidden /> All of it
                </button>
              ) : null}
              {status === 'skipped' ? (
                <button className="btn" onClick={() => setRestDay(habit, day, false)}>
                  <Undo2 size={18} aria-hidden /> End rest day
                </button>
              ) : status !== 'done' && status !== 'not_due' ? (
                <button className="btn" onClick={() => setRestDay(habit, day, true)}>
                  <Moon size={17} aria-hidden /> Rest day
                </button>
              ) : null}
            </div>
            {status === 'skipped' ? <p className="muted small center">For illness, travel or recovery. A rest day keeps your streak.</p> : null}

            <label className="field">
              <span>Note</span>
              <textarea className="input" value={note} onChange={(e) => typeNote(e.target.value)} placeholder="How did it go?" maxLength={2000} />
            </label>
          </>
        )}
        <button
          className="more"
          onClick={() => {
            closeSheet()
            navigate(`/habits/${habit.id}`)
          }}
        >
          <CalendarDays size={20} aria-hidden /> Calendar and history <ChevronRight size={20} aria-hidden />
        </button>
      </div>
    </Sheet>
  )
}

/** A number you can type over. It saves when you leave the field or press Enter. */
function AmountInput({ value, label, note, onSet }: { value: number; label: string; note: string; onSet: (n: number) => void }) {
  const [text, setText] = useState<string | null>(null)
  const shown = text ?? String(Math.round(value * 10) / 10)
  const commit = () => {
    const n = Number((text ?? '').replace(',', '.'))
    if (text !== null && text.trim() && Number.isFinite(n) && n >= 0 && n !== value) onSet(Math.min(n, 1_000_000))
    setText(null)
  }
  return (
    <label className="amount">
      <span className="sr-only">{label}</span>
      <input
        inputMode="decimal"
        value={shown}
        data-long={shown.length > 3 || undefined}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
      />
      <small>{note}</small>
    </label>
  )
}
