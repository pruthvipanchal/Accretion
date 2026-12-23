import { Bell, CalendarDays, CornerDownRight, Repeat, SlidersHorizontal, Sun, Target } from 'lucide-react'
import { type FormEvent, useMemo, useState } from 'react'
import { deleteHabit, newHabit, saveHabit, sortKey } from '../db/repo'
import type { Habit } from '../engine/types'
import { useModel } from '../hooks/useData'
import { DAYPARTS } from '../lib/day'
import { describeSchedule, describeTarget } from '../lib/format'
import { type Draft, parseHabitText, timeLabel } from '../lib/parse'
import { navigate } from '../lib/router'
import { buzz, closeSheet, toast } from '../lib/ui'
import { badge } from './HabitCard'
import { Ring } from './Ring'
import { Sheet } from './Sheet'

const EXAMPLES = ['Read 20 pages every weekday at 9pm', 'Gym 3x a week', 'Meditate 10 min every morning', 'No phone in bed', 'Max 2 coffees a day', 'Call mom every Sunday']

/** Saves a new habit and offers a way back. */
export async function addHabit(habits: readonly Habit[], draft: Draft): Promise<void> {
  const habit = newHabit(draft, sortKey(habits, draft.stackAfter))
  await saveHabit(habit)
  buzz()
  toast(`${habit.name} added`, { icon: habit.emoji, action: { label: 'Undo', run: () => void deleteHabit(habit.id) } })
}

/** What was understood, as the chips under the preview. */
export function DraftFacts({ draft, habits }: { draft: Draft; habits: readonly Habit[] }) {
  const target = describeTarget(draft)
  const anchor = habits.find((h) => h.id === draft.stackAfter)
  return (
    <ul className="facts">
      {target ? (
        <li>
          <Target size={14} aria-hidden /> {target}
          {draft.kind === 'build' || draft.target > 0 ? ' a day' : ''}
        </li>
      ) : null}
      <li>
        <CalendarDays size={14} aria-hidden /> {describeSchedule(draft.schedule)}
      </li>
      {draft.reminders?.map((r) => (
        <li key={r}>
          <Bell size={14} aria-hidden /> {timeLabel(r)}
        </li>
      ))}
      {draft.daypart ? (
        <li>
          <Sun size={14} aria-hidden /> {DAYPARTS.find((p) => p.id === draft.daypart)!.label}
        </li>
      ) : null}
      {anchor ? (
        <li>
          <CornerDownRight size={14} aria-hidden /> After {anchor.name}
        </li>
      ) : null}
      {draft.kind === 'quit' ? (
        <li className="facts--ice">
          <Repeat size={14} aria-hidden /> Quit or limit
        </li>
      ) : null}
    </ul>
  )
}

export function QuickAdd({ text: initial = '', onClose }: { text?: string; onClose: () => void }) {
  const model = useModel()
  const habits = model?.active ?? []
  const [text, setText] = useState(initial)
  const draft = useMemo(() => parseHabitText(text, habits), [text, habits])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!draft || !model) return
    onClose()
    await addHabit(model.habits, draft)
  }

  return (
    <Sheet title="New habit" subtitle="Say it in your own words" onClose={onClose}>
      <form onSubmit={submit}>
        <input
          className="input input--big"
          data-autofocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Read 20 pages every weekday at 9pm"
          aria-label="Describe the habit"
          enterKeyHint="done"
          autoComplete="off"
          maxLength={200}
        />
        <div aria-live="polite">
          {draft ? (
            <div className="preview">
              <Ring value={draft.kind === 'quit' ? 1 : 0.7} tone={draft.kind === 'quit' ? 'ice' : 'amber'}>
                {badge(draft)}
              </Ring>
              <div>
                <strong>{draft.name}</strong>
                <DraftFacts draft={draft} habits={habits} />
              </div>
            </div>
          ) : (
            <div className="examples">
              {EXAMPLES.map((x) => (
                <button key={x} type="button" className="chip" onClick={() => setText(x)}>
                  {x}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="row-actions">
          <button className="btn btn--primary btn--block" type="submit" disabled={!draft}>
            Add habit
          </button>
          <button
            className="btn btn--ghost btn--block"
            type="button"
            onClick={() => {
              closeSheet()
              navigate(`/habits/new${text.trim() ? `?q=${encodeURIComponent(text.trim())}` : ''}`)
            }}
          >
            <SlidersHorizontal size={16} aria-hidden /> {draft ? 'Adjust the details' : 'Use the full form'}
          </button>
        </div>
      </form>
    </Sheet>
  )
}
