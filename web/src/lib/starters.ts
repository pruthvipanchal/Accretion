// Ready-made habits for onboarding and the "New habit" screen. Each one is a
// small, specific version of a common goal: easy to start on a bad day.
import type { Habit } from '../engine/types'

export interface Starter {
  id: string
  /** Chip text, e.g. "Read 10 pages". */
  label: string
  habit: Partial<Habit> & Pick<Habit, 'name'>
}

export const STARTERS: readonly Starter[] = [
  { id: 'read', label: 'Read 10 pages', habit: { name: 'Read', emoji: '📚', measure: 'count', target: 10, unit: 'pages' } },
  { id: 'water', label: 'Drink 8 glasses of water', habit: { name: 'Drink water', emoji: '💧', measure: 'count', target: 8, unit: 'glasses' } },
  { id: 'meditate', label: 'Meditate 10 min', habit: { name: 'Meditate', emoji: '🧘', measure: 'duration', target: 10, unit: 'min' } },
  { id: 'workout', label: 'Work out 3× a week', habit: { name: 'Work out', emoji: '🏋️', schedule: { type: 'weekly', times: 3 } } },
  { id: 'walk', label: 'Walk 20 min', habit: { name: 'Go for a walk', emoji: '🚶', measure: 'duration', target: 20, unit: 'min' } },
  { id: 'journal', label: 'Journal', habit: { name: 'Journal', emoji: '✍️' } },
  { id: 'sleep', label: 'In bed by 11', habit: { name: 'In bed by 11', emoji: '😴' } },
  { id: 'phone', label: 'No phone in bed', habit: { name: 'No phone in bed', emoji: '📵', kind: 'quit', target: 0 } },
  { id: 'stretch', label: 'Stretch 5 min', habit: { name: 'Stretch', emoji: '🤸', measure: 'duration', target: 5, unit: 'min' } },
  { id: 'veggies', label: 'Eat vegetables', habit: { name: 'Eat vegetables', emoji: '🥦' } },
  { id: 'coffee', label: 'Max 2 coffees', habit: { name: 'Limit coffee', emoji: '☕', kind: 'quit', measure: 'count', target: 2, unit: 'cups' } },
  { id: 'sugar', label: 'No sugary drinks', habit: { name: 'No sugary drinks', emoji: '🥤', kind: 'quit', target: 0 } },
]

/** The handful shown on the first-run screen. */
export const FIRST_RUN_STARTERS = ['read', 'water', 'meditate', 'workout', 'walk', 'journal', 'sleep', 'phone'].map((id) => STARTERS.find((s) => s.id === id)!)
