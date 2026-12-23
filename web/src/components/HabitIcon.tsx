import type { ReactNode } from 'react'
import type { Habit } from '../engine/types'
import { type Hue, paint } from '../lib/hues'
import { iconOf } from '../lib/icons'

type Pictured = Pick<Habit, 'name' | 'emoji'>

/** A habit's line icon. An emoji without one is shown as it is, and no emoji at all as an initial. */
export function HabitIcon({ habit, size = 22 }: { habit: Pictured; size?: number }) {
  const known = iconOf(habit)
  if (known) return <known.Icon size={size} aria-hidden />
  return (
    <span className="glyph" style={{ fontSize: Math.round(size * (habit.emoji ? 0.92 : 0.86)) }} aria-hidden>
      {habit.emoji || [...habit.name][0]?.toUpperCase()}
    </span>
  )
}

/** The icon on a disc in the habit's colour. */
export function Badge({ habit, hue, size = 44, solid }: { habit: Pictured; hue: Hue; size?: number; solid?: boolean }) {
  return (
    <span className="disc" data-solid={solid || undefined} style={{ ...paint(hue), width: size, height: size }}>
      <HabitIcon habit={habit} size={Math.round(size * 0.5)} />
    </span>
  )
}

/** A ring that fills up around whatever it holds. The text near it says the same in words. */
export function Ring({ value, size = 46, stroke = 3.5, children }: { value: number; size?: number; stroke?: number; children?: ReactNode }) {
  const v = Math.max(0, Math.min(1, value))
  const r = (size - stroke) / 2
  return (
    <span className="ring" style={{ width: size, height: size }}>
      <svg viewBox={`0 0 ${size} ${size}`} aria-hidden>
        <circle className="ring__track" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} />
        <circle className="ring__value" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} pathLength={1} strokeDasharray={`${v} 1`} opacity={v > 0 ? 1 : 0} />
      </svg>
      {children}
    </span>
  )
}
