import { type Arc, at, dotsOn, split } from '../lib/dial'
import { type Hue, paint } from '../lib/hues'

/** One habit's part of the ring. */
export interface Piece {
  id: string
  name: string
  emoji?: string
  hue: Hue
  /** 0 to 1. A kept limit is full. */
  progress: number
  /** Weekly and monthly goals: a dot per time. */
  dots?: { hits: number; of: number }
  resting?: boolean
}

interface Ring {
  pieces: readonly Piece[]
  radius: number
  /** The widest a piece gets. A crowded ring is thinner. */
  stroke: number
  gap: number
  /** Everything is done: neighbours grow together. */
  closed?: boolean
  chosen?: string | null
  /** Shows the chosen piece alone, drawn as the whole ring. */
  alone?: boolean
  /** Lets the other pieces step back while one is chosen. */
  dim?: boolean
}

/** Where each piece is, for the icons that go with them. */
export const placesOn = ({ pieces, radius, stroke, gap }: Pick<Ring, 'pieces' | 'radius' | 'stroke' | 'gap'>) => split(pieces.length, radius, stroke, gap)

const WHOLE: Arc = { from: 0, to: 1, mid: 0.5 }

/** The ring itself, around (0, 0): the same on the phone and on the watch. */
export function Pieces(ring: Ring) {
  const { pieces, radius, closed, chosen, alone, dim } = ring
  const { arcs, stroke } = placesOn(ring)
  const n = pieces.length
  const dotsFor = (p: Piece, i: number) => (p.dots && !p.resting ? dotsOn(p.dots.of, arcs[i], radius, stroke) : null)
  // Finished pieces grow together, but not into a weekly goal that is still open, or a rest day.
  const solid = pieces.map((p, i) => !p.resting && (!dotsFor(p, i) || p.dots!.hits >= p.dots!.of))
  const joins = (i: number) => closed && solid[i] && solid[(i + 1) % n]
  const half = n ? 1 / n / 2 : 0

  return (
    <>
      {pieces.map((p, i) => {
        const mine = p.id === chosen
        const place = alone && mine ? WHOLE : { from: joins((i - 1 + n) % n) ? arcs[i].mid - half : arcs[i].from, to: joins(i) ? arcs[i].mid + half : arcs[i].to }
        const width = mine ? (alone ? ring.stroke : stroke * 1.28) : stroke
        const arc = (length: number, className: string) => (
          <circle className={className} r={radius} strokeWidth={width} pathLength={1} strokeDasharray={`${length} 1`} strokeDashoffset={-place.from} opacity={length > 0 ? undefined : 0} transform="rotate(-90)" />
        )
        const dots = alone && mine ? null : dotsFor(p, i)
        const span = place.to - place.from
        return (
          <g key={p.id} className="piece" data-dimmed={(chosen && !mine && dim) || undefined} data-gone={(alone && !mine) || undefined} style={paint(p.hue)}>
            {p.resting && !(alone && mine) ? (
              <circle className="piece__rest" r={radius} strokeWidth={stroke / 6} pathLength={1} strokeDasharray={`${span} 1`} strokeDashoffset={-place.from} transform="rotate(-90)" />
            ) : dots ? (
              dots.mids.map((turn, d) => {
                const [x, y] = at(turn, radius)
                return <circle key={d} className="piece__dot" cx={x} cy={y} r={mine ? dots.r * 1.2 : dots.r} data-on={d < p.dots!.hits || undefined} />
              })
            ) : (
              <>
                {arc(span, 'piece__track')}
                {arc(span * Math.min(1, p.progress), 'piece__value')}
              </>
            )}
          </g>
        )
      })}
      {closed && solid.every(Boolean) ? <circle className="dial__sweep" r={radius} strokeWidth={stroke} pathLength={1} /> : null}
    </>
  )
}
