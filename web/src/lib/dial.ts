// The geometry of the dial, the same on the phone and on the watch: one piece
// of the ring per habit. Angles are in turns, clockwise from the top.

export interface Arc {
  from: number
  to: number
  mid: number
}

/** A ring of `n` pieces with round ends. Many pieces make a thinner ring, so none disappears. */
export function split(n: number, radius: number, stroke: number, gap: number): { arcs: Arc[]; stroke: number } {
  const around = 2 * Math.PI * radius
  const scale = Math.min(1, (0.7 * around) / Math.max(1, n) / (stroke + gap))
  const trim = ((stroke + gap) * scale) / 2 / around
  const arcs = Array.from({ length: n }, (_, i) => ({ from: i / n + trim, to: (i + 1) / n - trim, mid: (i + 0.5) / n }))
  return { arcs, stroke: stroke * scale }
}

/** Where a point sits on a circle around (0, 0). */
export const at = (turn: number, radius: number): [x: number, y: number] => [radius * Math.sin(turn * 2 * Math.PI), -radius * Math.cos(turn * 2 * Math.PI)]

/**
 * A dot per time, spread over a habit's part of the ring. Null where they
 * would be too small to count, and an arc says it better.
 */
export function dotsOn(of: number, arc: Arc, radius: number, stroke: number): { r: number; mids: number[] } | null {
  const around = 2 * Math.PI * radius
  const length = (arc.to - arc.from) * around + stroke
  const r = Math.min(stroke / 2, length / (2.5 * of - 0.5))
  if (r < stroke * 0.3) return null
  const reach = (length / 2 - r) / around
  return { r, mids: Array.from({ length: of }, (_, i) => arc.mid + (of === 1 ? 0 : reach * ((2 * i) / (of - 1) - 1))) }
}
