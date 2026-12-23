// The sheets and messages any page can open through lib/ui.
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { onLocalChange } from '../db/repo'
import type { Model } from '../hooks/useData'
import { closeSheet, dismissToast, openSheet, toast, useSheet, useToast } from '../lib/ui'
import { DaySheet } from './DaySheet'
import { FocusSheet } from './FocusSheet'
import { Ring } from './HabitIcon'
import { MoodSheet } from './MoodCard'
import { QuickAdd } from './QuickAdd'
import { Sheet } from './Sheet'

export function SheetHost() {
  const sheet = useSheet()
  if (!sheet) return null
  switch (sheet.kind) {
    case 'add':
      return <QuickAdd key="add" text={sheet.text} onClose={closeSheet} />
    case 'day':
      return <DaySheet key={`day-${sheet.habitId}-${sheet.day}`} habitId={sheet.habitId} day={sheet.day} onClose={closeSheet} />
    case 'mood':
      return <MoodSheet key={`mood-${sheet.day}`} day={sheet.day} onClose={closeSheet} />
    case 'focus':
      return <FocusSheet key={`focus-${sheet.habitId}`} habitId={sheet.habitId} onClose={closeSheet} />
    case 'level':
      return <LevelSheet key="level" level={sheet.level} title={sheet.title} />
    case 'confirm':
      return (
        <Sheet key="confirm" title={sheet.title} onClose={closeSheet}>
          <p className="muted">{sheet.body}</p>
          <div className="actions actions--stack">
            <button
              className={`btn ${sheet.danger ? 'btn--danger-solid' : 'btn--primary'}`}
              onClick={() => {
                closeSheet()
                void sheet.run()
              }}
            >
              {sheet.action}
            </button>
            <button className="btn btn--quiet" data-autofocus onClick={closeSheet}>
              Cancel
            </button>
          </div>
        </Sheet>
      )
  }
}

/** Short messages, stacked under any that stay (the children). */
export function ToastHost({ children }: { children?: ReactNode }) {
  const t = useToast()
  return (
    <div className="toasts" role="status">
      {children}
      {t ? (
        <div className="toast" key={t.id}>
          <span>{t.text}</span>
          {t.action ? (
            <button
              onClick={() => {
                dismissToast(t.id)
                t.action!.run()
              }}
            >
              {t.action.label}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

/** A ring that fills once around the new level. */
function LevelSheet({ level, title }: { level: number; title: string }) {
  const [full, setFull] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setFull(true), 200)
    return () => clearTimeout(t)
  }, [])
  return (
    <Sheet title={`Level ${level}`} bare onClose={closeSheet}>
      <div className="level-up" data-full={full || undefined}>
        <Ring value={full ? 1 : 0} size={190} stroke={14}>
          <b>{level}</b>
        </Ring>
        <p>You reached level {level}</p>
        <h3>{title}</h3>
        <button className="btn btn--primary" data-autofocus onClick={closeSheet}>
          Keep going
        </button>
      </div>
    </Sheet>
  )
}

/** Marks new levels and milestones, but only for something just done here, not for data that synced in. */
export function useCelebrations(model: Model | null) {
  const seen = useRef<{ level: number; unlocked: Set<string> } | null>(null)
  const touched = useRef(0)
  useEffect(() => onLocalChange(() => (touched.current = Date.now())), [])
  useEffect(() => {
    if (!model) return
    // Habits and check-ins arrive in separate steps when a lot changes at
    // once, so let the data settle before judging it.
    const t = setTimeout(() => {
      const { level, achievements } = model.profile
      const unlocked = achievements.filter((a) => a.unlocked)
      const before = seen.current
      seen.current = { level: Math.max(level.level, before?.level ?? 0), unlocked: new Set([...(before?.unlocked ?? []), ...unlocked.map((a) => a.id)]) }
      if (!before || Date.now() - touched.current > 2000) return
      const fresh = unlocked.filter((a) => !before.unlocked.has(a.id))
      if (level.level === before.level + 1) openSheet({ kind: 'level', level: level.level, title: level.title })
      // More than a couple at once is a restored backup, not an achievement.
      else if (fresh.length === 1 || fresh.length === 2) toast(`Milestone reached: ${fresh.at(-1)!.title}`)
    }, 400)
    return () => clearTimeout(t)
  }, [model])
}
