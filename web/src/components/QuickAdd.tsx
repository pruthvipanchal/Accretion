import { ArrowUpLeft, Ban, Bell, CalendarDays, CornerDownRight, SlidersHorizontal, Sun, Target } from 'lucide-react'
import { type FormEvent, useMemo, useState } from 'react'
import { deleteHabit, newHabit, saveHabit, sortKey } from '../db/repo'
import type { Habit } from '../engine/types'
import { type Model, useModel } from '../hooks/useData'
import { DAYPARTS } from '../lib/day'
import { describeSchedule, describeTarget } from '../lib/format'
import { freeHue } from '../lib/hues'
import { type Draft, parseHabitText, timeLabel } from '../lib/parse'
import { navigate } from '../lib/router'
import { buzz, closeSheet, toast } from '../lib/ui'
import { Badge } from './HabitIcon'
import { Sheet } from './Sheet'

const EXAMPLES = ['Read 20 pages every weekday at 9pm', 'Gym 3x a week', 'Meditate 10 min every morning', 'No phone in bed', 'Max 2 coffees a day', 'Call mom every Sunday']

/** Saves a new habit in a colour of its own and offers a way back. */
export async function addHabit(model: Model, draft: Draft): Promise<void> {
  const color = freeHue(draft, model.active.map((h) => model.hues.get(h.id)!)).hex
  const habit = newHabit({ ...draft, color }, sortKey(model.habits, draft.stackAfter))
  await saveHabit(habit)
  buzz()
  toast(`${habit.name} added`, { action: { label: 'Undo', run: () => void deleteHabit(habit.id) } })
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
        <li>
          <Ban size={14} aria-hidden /> Quit or limit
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
    await addHabit(model, draft)
  }

  return (
    <Sheet title="New habit" subtitle="Write it the way you would say it" onClose={onClose}>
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
              <Badge habit={draft} hue={freeHue(draft, model ? model.active.map((h) => model.hues.get(h.id)!) : [])} size={56} solid />
              <div>
                <strong>{draft.name}</strong>
                <DraftFacts draft={draft} habits={habits} />
              </div>
            </div>
          ) : (
            <ul className="examples">
              {EXAMPLES.map((x) => (
                <li key={x}>
                  <button type="button" onClick={() => setText(x)}>
                    {x}
                    <ArrowUpLeft size={18} aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="actions actions--stack">
          <button className="btn btn--primary" type="submit" disabled={!draft}>
            Add habit
          </button>
          <button
            className="btn btn--quiet"
            type="button"
            onClick={() => {
              closeSheet()
              navigate(`/habits/new${text.trim() ? `?q=${encodeURIComponent(text.trim())}` : ''}`)
            }}
          >
            <SlidersHorizontal size={16} aria-hidden /> {draft ? 'Change the details' : 'Fill in a form instead'}
          </button>
        </div>
      </form>
    </Sheet>
  )
}
