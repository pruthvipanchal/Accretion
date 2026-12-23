import type { ReactNode } from 'react'

export type Tone = 'amber' | 'gold' | 'ice' | 'ember' | 'nebula'

/** A progress ring around whatever it holds. The text beside it says the same in words. */
export function Ring({ value, tone = 'amber', size = 52, stroke = 4, children }: { value: number; tone?: Tone; size?: number; stroke?: number; children?: ReactNode }) {
  const v = Math.max(0, Math.min(1, value))
  const r = (size - stroke) / 2
  return (
    <span className="ring" data-tone={tone} data-full={v >= 1 || undefined} style={{ width: size, height: size }} aria-hidden>
      <svg viewBox={`0 0 ${size} ${size}`}>
        <circle className="ring__track" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} />
        <circle className="ring__value" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - v} opacity={v > 0 ? 1 : 0} />
      </svg>
      <span className="ring__inner">{children}</span>
    </span>
  )
}
