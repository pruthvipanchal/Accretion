import { Check, Pause, Play, Timer } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useKV, useModel, useNow } from '../hooks/useData'
import type { Habit } from '../engine/types'
import { viewDay } from '../lib/day'
import { chime, primeChime } from '../lib/chime'
import { type Focus, cancelFocus, clockText, elapsedMs, extendFocus, finishFocus, minutesOf, pauseFocus, reachedGoal, resumeFocus, startFocus } from '../lib/focus'
import { buzz, openSheet, toast } from '../lib/ui'
import { Disk } from './Disk'
import { Sheet } from './Sheet'

export const useFocus = () => useKV<Focus | null>('focus', null)

async function logFocus(habit: Habit) {
  const minutes = await finishFocus(habit)
  toast(minutes ? `${minutes} min logged for ${habit.name}` : 'Under a minute, so nothing was logged', minutes ? { icon: '✨' } : {})
}

export function FocusSheet({ habitId, onClose }: { habitId: string; onClose: () => void }) {
  const model = useModel()
  const focus = useFocus()
  const habit = model?.habits.find((h) => h.id === habitId)
  const mine = focus?.habitId === habitId ? focus : null
  const now = useNow(!!mine?.startedAt)
  const left = model && habit ? Math.max(1, Math.round(habit.target - viewDay(model, habit, model.today).value)) : 1
  const [minutes, setMinutes] = useState(left)
  useAwake(!!mine?.startedAt)

  const done = mine ? elapsedMs(mine, now) / mine.goalMs : 0
  // Step the disk once per percent, not four times a second.
  const step = Math.round(done * 100) / 100
  const orbits = useMemo(() => (habit ? [{ habit, status: 'pending' as const, progress: step, streak: { current: Math.round(step * 30), longest: 0, unit: 'day' as const } }] : []), [habit, step])
  if (!model || !habit) return null

  if (focus && !mine) {
    const other = model.habits.find((h) => h.id === focus.habitId)
    return (
      <Sheet title="A timer is already running" subtitle={other?.name} onClose={onClose}>
        <div className="row-actions">
          <button className="btn btn--primary btn--block" onClick={async () => (other ? await logFocus(other) : await cancelFocus())}>
            Finish it and set up {habit.name}
          </button>
          <button className="btn btn--ghost btn--block" onClick={onClose}>
            Leave it running
          </button>
        </div>
      </Sheet>
    )
  }

  const reached = !!mine && reachedGoal(mine, now)
  return (
    <Sheet title={habit.name} subtitle={mine ? (reached ? 'Time’s up' : mine.startedAt ? 'Focus session' : 'Paused') : 'Focus timer'} onClose={onClose}>
      <div className="focus">
        <div className="hero hero--focus">
          <Disk orbits={orbits} level={Math.round(step * 40)} perfect={reached} />
        </div>
        {mine ? (
          <>
            <p className="focus__clock" role="timer">
              {clockText(reached ? elapsedMs(mine, now) : mine.goalMs - elapsedMs(mine, now))}
            </p>
            <p className="muted small">{reached ? `${minutesOf(mine, now)} minutes done` : `${minutesOf(mine, now)} of ${Math.round(mine.goalMs / 60000)} min`}</p>
            <div className="row-actions row-actions--center">
              {reached ? (
                <button className="btn" onClick={() => extendFocus()}>
                  Keep going
                </button>
              ) : mine.startedAt ? (
                <button className="btn" onClick={() => pauseFocus()}>
                  <Pause size={18} aria-hidden /> Pause
                </button>
              ) : (
                <button className="btn" onClick={() => resumeFocus()}>
                  <Play size={18} aria-hidden /> Resume
                </button>
              )}
              <button
                className="btn btn--primary"
                onClick={async () => {
                  buzz(14)
                  onClose()
                  await logFocus(habit)
                }}
              >
                <Check size={18} aria-hidden /> Finish and log
              </button>
            </div>
            <button
              className="link muted small"
              onClick={() => {
                onClose()
                void cancelFocus()
              }}
            >
              Discard this session
            </button>
          </>
        ) : (
          <>
            <div className="day-main__amount">
              <button className="round" onClick={() => setMinutes((m) => Math.max(1, m - (m > 10 ? 5 : 1)))} aria-label="Shorter">
                −
              </button>
              <output className="amount">
                <b>{minutes}</b>
                <span>minutes</span>
              </output>
              <button className="round" onClick={() => setMinutes((m) => Math.min(360, m + (m >= 10 ? 5 : 1)))} aria-label="Longer">
                +
              </button>
            </div>
            <div className="row-actions row-actions--center">
              <button
                className="btn btn--primary"
                data-autofocus
                onClick={() => {
                  primeChime()
                  void startFocus(habit, minutes)
                }}
              >
                <Play size={18} aria-hidden /> Start
              </button>
            </div>
            <p className="muted small">You can lock your phone or leave the app. When time’s up, one tap logs the minutes.</p>
          </>
        )}
      </div>
    </Sheet>
  )
}

/** A running timer, visible from every page. */
export function FocusBar() {
  const model = useModel()
  const focus = useFocus()
  const now = useNow(!!focus?.startedAt)
  const reached = !!focus && reachedGoal(focus, now)

  useEffect(() => {
    // Only for a session that ends while watching, not one that ended long ago.
    if (!reached || !focus?.startedAt || Date.now() - focus.startedAt - (focus.goalMs - focus.bankedMs) > 5000) return
    chime()
    buzz([120, 80, 120])
  }, [reached, focus])

  const habit = model?.habits.find((h) => h.id === focus?.habitId)
  if (!focus || !habit) return null
  return (
    <div className="focusbar">
      <button className="focusbar__open" onClick={() => openSheet({ kind: 'focus', habitId: habit.id })}>
        <Timer size={18} aria-hidden />
        <span className="focusbar__name">{habit.name}</span>
        <b>{reached ? 'Done' : clockText(focus.goalMs - elapsedMs(focus, now))}</b>
      </button>
      {reached ? (
        <button className="btn btn--primary btn--small" onClick={() => logFocus(habit)}>
          Log {minutesOf(focus, now)} min
        </button>
      ) : (
        <button className="icon-btn" onClick={() => (focus.startedAt ? pauseFocus() : resumeFocus())} aria-label={focus.startedAt ? 'Pause the timer' : 'Resume the timer'}>
          {focus.startedAt ? <Pause size={20} aria-hidden /> : <Play size={20} aria-hidden />}
        </button>
      )}
    </div>
  )
}

/** Keeps the screen on while a session is on screen. */
function useAwake(on: boolean) {
  useEffect(() => {
    if (!on || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | undefined
    let over = false
    const hold = async () => {
      if (document.hidden) return
      try {
        lock = await navigator.wakeLock.request('screen')
        if (over) await lock.release()
      } catch {
        // Low battery or not allowed: the timer doesn't depend on it.
      }
    }
    void hold()
    document.addEventListener('visibilitychange', hold) // the browser drops it when hidden
    return () => {
      over = true
      document.removeEventListener('visibilitychange', hold)
      void lock?.release()
    }
  }, [on])
}
