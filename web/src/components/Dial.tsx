import { Check } from 'lucide-react'
import { type KeyboardEvent, type ReactNode, useRef } from 'react'
import { at } from '../lib/dial'
import { paint } from '../lib/hues'
import { HabitIcon } from './HabitIcon'
import { type Piece, Pieces, placesOn } from './Pieces'

/** A piece, and what a screen reader says after its name. */
export type DialPiece = Piece & { says: string }

const BOX = 340
const RADIUS = 119
const STROKE = 18
const GAP = 9
const ICONS = 152

/**
 * The day as one ring with a piece per habit. Tapping a piece brings the habit
 * to the middle, exactly as turning the bezel does on the watch. When
 * everything is done the gaps close and it becomes one whole ring.
 */
export function Dial({ pieces, closed, chosen = null, onChoose, children, label }: { pieces: DialPiece[]; closed?: boolean; chosen?: string | null; onChoose?: (id: string | null) => void; children?: ReactNode; label: string }) {
  const box = useRef<HTMLDivElement>(null)
  const { arcs } = placesOn({ pieces, radius: RADIUS, stroke: STROKE, gap: GAP })
  const crowded = pieces.length > 14
  const chosenAt = pieces.findIndex((p) => p.id === chosen)

  const turn = (e: KeyboardEvent) => {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
    if (e.key === 'Escape') onChoose?.(null)
    if (!by) return
    e.preventDefault()
    const from = pieces.findIndex((p) => p.id === (document.activeElement as HTMLElement).dataset.piece)
    const next = pieces[(from + by + pieces.length) % pieces.length]
    box.current?.querySelector<HTMLElement>(`[data-piece="${CSS.escape(next.id)}"]`)?.focus()
    onChoose?.(next.id)
  }

  return (
    <div className="dial" ref={box} data-closed={closed || undefined} role="group" aria-label={label}>
      <svg viewBox={`${-BOX / 2} ${-BOX / 2} ${BOX} ${BOX}`} aria-hidden>
        <g className="dial__ticks">
          {Array.from({ length: 60 }, (_, i) => {
            const [x1, y1] = at(i / 60, 95)
            const [x2, y2] = at(i / 60, i % 5 ? 91.5 : 87.5)
            return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} data-hour={i % 5 ? undefined : ''} />
          })}
        </g>
        {pieces.length ? null : <circle className="dial__empty" r={RADIUS} strokeWidth={STROKE} pathLength={60} />}
        <Pieces pieces={pieces} radius={RADIUS} stroke={STROKE} gap={GAP} closed={closed} chosen={chosen} dim />
      </svg>
      {onChoose && pieces.length <= 24 ? (
        <div className="dial__icons" role="toolbar" aria-label="Habits on the ring" onKeyDown={turn} data-crowded={crowded || undefined}>
          {pieces.map((p, i) => {
            const [x, y] = at(arcs[i].mid, ICONS)
            return (
              <button
                key={p.id}
                data-piece={p.id}
                tabIndex={i === Math.max(0, chosenAt) ? 0 : -1}
                aria-pressed={p.id === chosen}
                aria-label={`${p.name}, ${p.says}`}
                onClick={() => onChoose(p.id === chosen ? null : p.id)}
                style={{ ...paint(p.hue), left: `${50 + (x / BOX) * 100}%`, top: `${50 + (y / BOX) * 100}%` }}
              >
                <HabitIcon habit={p} size={crowded ? 17 : 22} />
              </button>
            )
          })}
        </div>
      ) : null}
      <div className="dial__middle">{children}</div>
    </div>
  )
}

/** What the middle of a finished ring says. */
export const AllDone = () => (
  <>
    <Check className="dial__check" size={62} strokeWidth={3.2} aria-hidden />
    <span className="dial__caption">All done</span>
  </>
)
