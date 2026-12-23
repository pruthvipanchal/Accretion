// The one-tap follow-up for each kind of coach insight. Anything that changes
// a habit says exactly what it changes and can be undone.
import { captureDay, saveHabit, setRestDay } from '../db/repo'
import type { Insight } from '../engine/coach'
import type { Habit } from '../engine/types'
import type { Model } from '../hooks/useData'
import { viewDay } from './day'
import { amount, unitLabel } from './format'
import { timeLabel } from './parse'
import { navigate } from './router'
import { openSheet, toast } from './ui'

export interface CoachAction {
  label: string
  run: () => void | Promise<void>
}

export function actionFor(insight: Insight, model: Model): CoachAction | null {
  const { today } = model
  const habit = model.habits.find((h) => h.id === insight.habitId)
  const go = (label: string, to: string): CoachAction => ({ label, run: () => navigate(to) })
  const change = (label: string, h: Habit, patch: Partial<Habit>, said: string): CoachAction => ({
    label,
    run: async () => {
      await saveHabit({ ...h, ...patch })
      toast(said, { action: { label: 'Undo', run: () => void saveHabit(h) } })
    },
  })

  switch (insight.kind) {
    case 'getting_started':
      return { label: 'Add a habit', run: () => openSheet({ kind: 'add' }) }
    case 'mood_start':
      return { label: 'Rate today', run: () => openSheet({ kind: 'mood', day: today }) }
    case 'open_today':
      return go('Go to Today', '/')
    case 'weak_day':
    case 'momentum':
    case 'mood_up':
      return go('See the pattern', '/insights')
    case 'milestone':
      return go('See milestones', '/profile')
    case 'mood_low':
      return restToday(model)
  }
  if (!habit) return null

  switch (insight.kind) {
    case 'streak_risk':
    case 'period_risk':
      return { label: 'Log it now', run: () => openSheet({ kind: 'day', habitId: habit.id, day: today }) }
    case 'pair': {
      const pair = model.analytics.correlations.find((c) => insight.id === `pair-${c.a}-${c.b}`)
      const first = model.habits.find((h) => h.id === pair?.a)
      // Only things you do can follow each other; a limit has no moment of its own.
      if (!first || first.kind === 'quit' || habit.kind === 'quit' || habit.stackAfter === first.id || first.stackAfter === habit.id) return go('See the pattern', '/insights')
      return change(`Do it right after ${first.name}`, habit, { stackAfter: first.id }, `${habit.name} now follows ${first.name}`)
    }
    case 'timing': {
      const at = model.analytics.habits.find((r) => r.id === habit.id)!.peakHour * 60 - 15
      if (at < 0) return go('Set a reminder', `/habits/${habit.id}/edit`)
      const time = `${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}`
      return change(`Remind me at ${timeLabel(time)}`, habit, { reminders: [time] }, `Reminder set for ${timeLabel(time)}`)
    }
    case 'struggling': {
      const half = Math.max(1, Math.round(habit.target / 2))
      if (habit.kind === 'build' && habit.measure !== 'check' && half < habit.target) {
        return change(`Lower it to ${amount(half)} ${unitLabel(habit, half)}`, habit, { target: half }, `Target is now ${amount(half)} ${unitLabel(habit, half)}`)
      }
      if (habit.kind === 'build' && habit.schedule.type === 'daily') return change('Make it 3 times a week', habit, { schedule: { type: 'weekly', times: 3 } }, `${habit.name} is now 3 times a week`)
      return go(habit.kind === 'quit' ? 'Change the limit' : 'Make it smaller', `/habits/${habit.id}/edit`)
    }
    case 'clash':
    case 'mood_down':
      return go('Change when or how much', `/habits/${habit.id}/edit`)
    case 'anchor':
      return go('Stack a new habit on it', `/habits/new?after=${habit.id}`)
    default:
      return null
  }
}

/** Rests everything still open today, so a hard day costs no streaks. */
function restToday(model: Model): CoachAction | null {
  const open = model.active.map((h) => viewDay(model, h, model.today)).filter((v) => v.status === 'pending' && !v.period)
  if (!open.length) return null
  return {
    label: 'Make today a rest day',
    run: async () => {
      const undos = await Promise.all(open.map((v) => captureDay(v.habit, model.today)))
      for (const v of open) await setRestDay(v.habit, model.today, true)
      toast(`${open.length} habit${open.length === 1 ? '' : 's'} resting. Your streaks are safe`, {
        action: {
          label: 'Undo',
          run: async () => {
            for (const undo of undos) await undo()
          },
        },
      })
    },
  }
}
