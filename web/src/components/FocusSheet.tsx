import { Check, Pause, Play, Timer } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { addAmount } from '../db/repo'
import type { Habit } from '../engine/types'
import { useKV, useModel, useNow } from '../hooks/useData'
import { chime, primeChime } from '../lib/chime'
import { viewDay } from '../lib/day'
import { at } from '../lib/dial'
import { type Focus, cancelFocus, clockText, elapsedMs, extendFocus, finishFocus, minutesOf, pauseFocus, reachedGoal, resumeFocus, startFocus } from '../lib/focus'
import { paint } from '../lib/hues'
import { buzz, openSheet, toast } from '../lib/ui'
import { Badge } from './HabitIcon'
import { Sheet } from './Sheet'

export const useFocus = () => useKV<Focus | null>('focus', null)

async function logFocus(habit: Habit) {
  const minutes = await finishFocus(habit)
  toast(minutes ? `${minutes} min logged for ${habit.name}` : 'Under a minute, so nothing was logged')
}

/** Sixty ticks and a ring that fills: the bezel of a diving watch. */
function Clock({ done, children }: { done: number; children: ReactNode }) {
  return (
    <div className="clock">
      <svg viewBox="-150 -150 300 300" aria-hidden>
        {Array.from({ length: 60 }, (_, i) => {
          const [x1, y1] = at(i / 60, 144)
          const [x2, y2] = at(i / 60, i % 5 ? 137 : 132)
          return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} data-on={i / 60 < done || undefined} data-hour={i % 5 ? undefined : ''} />
        })}
        <circle className="ring__track" r={114} strokeWidth={14} />
        <circle className="ring__value" r={114} strokeWidth={14} pathLength={1} strokeDasharray={`${Math.min(1, done)} 1`} opacity={done > 0 ? 1 : 0} transform="rotate(-90)" />
      </svg>
      <div className="clock__middle">{children}</div>
    </div>
  )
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
  if (!model || !habit) return null

  if (focus && !mine) {
    const other = model.habits.find((h) => h.id === focus.habitId)
    return (
      <Sheet title="A timer is already running" subtitle={other?.name} onClose={onClose}>
        <div className="actions actions--stack">
          <button className="btn btn--primary" onClick={async () => (other ? await logFocus(other) : await cancelFocus())}>
            Finish it and set up {habit.name}
          </button>
          <button className="btn btn--quiet" onClick={onClose}>
            Leave it running
          </button>
        </div>
      </Sheet>
    )
  }

  const reached = !!mine && reachedGoal(mine, now)
  const hue = model.hues.get(habit.id)!
  return (
    <Sheet title={habit.name} subtitle={mine ? (reached ? 'Time’s up' : mine.startedAt ? 'Timer running' : 'Paused') : 'Set a timer'} icon={<Badge habit={habit} hue={hue} size={48} />} onClose={onClose}>
      <div className="focus" style={paint(hue)}>
        {mine ? (
          <>
            <Clock done={elapsedMs(mine, now) / mine.goalMs}>
              <p className="clock__time" role="timer">
                {clockText(reached ? elapsedMs(mine, now) : mine.goalMs - elapsedMs(mine, now))}
              </p>
              <small>{reached ? `${minutesOf(mine, now)} minutes done` : `${minutesOf(mine, now)} of ${Math.round(mine.goalMs / 60000)} min`}</small>
            </Clock>
            <div className="actions actions--center">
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
                className="btn btn--hue"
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
              className="link"
              onClick={() => {
                onClose()
                void cancelFocus()
              }}
            >
              Stop without logging
            </button>
          </>
        ) : (
          <>
            <Clock done={0}>
              <div className="clock__set">
                <button className="round round--small" onClick={() => setMinutes((m) => Math.max(1, m - (m > 10 ? 5 : 1)))} aria-label="Shorter">
                  −
                </button>
                <output>
                  {minutes}
                  <small>min</small>
                </output>
                <button className="round round--small" onClick={() => setMinutes((m) => Math.min(360, m + (m >= 10 ? 5 : 1)))} aria-label="Longer">
                  +
                </button>
              </div>
            </Clock>
            <div className="actions actions--center">
              <button
                className="btn btn--hue btn--wide"
                data-autofocus
                onClick={() => {
                  primeChime()
                  void startFocus(habit, minutes)
                }}
              >
                <Play size={18} fill="currentColor" aria-hidden /> Start
              </button>
            </div>
            <button
              className="link"
              onClick={async () => {
                onClose()
                await addAmount(habit, model.today, minutes)
                toast(`${minutes} min logged for ${habit.name}`)
              }}
            >
              Already did it? Log {minutes} min
            </button>
            <p className="muted small center">You can lock the phone while it runs.</p>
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
    <div className="focusbar" style={paint(model!.hues.get(habit.id)!)}>
      <i style={{ width: `${Math.min(1, elapsedMs(focus, now) / focus.goalMs) * 100}%` }} aria-hidden />
      <button className="focusbar__open" onClick={() => openSheet({ kind: 'focus', habitId: habit.id })}>
        <Timer size={20} aria-hidden />
        <span>{habit.name}</span>
        <b>{reached ? 'Done' : clockText(focus.goalMs - elapsedMs(focus, now))}</b>
      </button>
      {reached ? (
        <button className="btn btn--small" onClick={() => logFocus(habit)}>
          Log {minutesOf(focus, now)} min
        </button>
      ) : (
        <button className="icon-btn" onClick={() => (focus.startedAt ? pauseFocus() : resumeFocus())} aria-label={focus.startedAt ? 'Pause the timer' : 'Resume the timer'}>
          {focus.startedAt ? <Pause size={22} aria-hidden /> : <Play size={22} aria-hidden />}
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
