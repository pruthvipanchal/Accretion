import { Check } from 'lucide-react'
import { type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { at } from '../lib/dial'
import { formatTime } from '../lib/format'
import { hueOnWatch, paint } from '../lib/hues'
import { countOf } from '../watch/face'
import type { Face as HabitFace } from '../watch/protocol'
import { COUNT, type Input, type Scene, type Wrist, screenOf } from '../watch/wrist'
import { Face } from './Faces'
import { HabitIcon } from './HabitIcon'
import { type Piece, Pieces, placesOn } from './Pieces'

// The screen of a Galaxy Watch8 Classic is 438 pixels across, at two to a dp.
const BOX = 219
const RADIUS = 100
const STROKE = 10
const GAP = 5
const ICONS = 78
/** Clicks in a full turn of the real bezel. */
const CLICKS = 24
const HOLD_MS = 480

const pieceOf = (f: HabitFace, progress?: number): Piece => ({
  id: f.habit.id,
  name: f.habit.name,
  emoji: f.habit.emoji,
  hue: hueOnWatch(f.habit.color),
  progress: progress ?? f.progress,
  dots: f.goal,
  resting: f.status === 'skipped',
})

/** What the watch app shows, from the same rules the real one runs. */
export function WatchFace({ wrist, scene, onInput }: { wrist: Wrist; scene: Scene; onInput?: (input: Input) => void }) {
  const { faces } = scene
  const s = screenOf(wrist, scene)
  const chosen = faces.find((f) => f.habit.id === wrist.at)
  // Setting a number and timing take the whole ring.
  const alone = !!chosen && s.progress !== undefined
  const pieces = faces.map((f) => pieceOf(f, alone && f === chosen ? s.progress : undefined))
  const { arcs } = placesOn({ pieces, radius: RADIUS, stroke: STROKE, gap: GAP })
  const crowded = pieces.length > 14
  const { done, due } = countOf(faces)

  const held = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const press = {
    onPointerDown: () => {
      held.current = false
      timer.current = setTimeout(() => {
        held.current = true
        onInput?.('hold')
      }, HOLD_MS)
    },
    onPointerUp: () => clearTimeout(timer.current),
    onPointerCancel: () => clearTimeout(timer.current),
    onPointerLeave: () => clearTimeout(timer.current),
    onContextMenu: (e: { preventDefault(): void }) => e.preventDefault(),
    onClick: () => {
      if (!held.current) onInput?.('tap')
      held.current = false
    },
  }
  const Middle = onInput ? 'button' : 'div'

  return (
    <div className="wface" data-alone={alone || undefined} data-options={!!s.options || undefined} style={chosen ? paint(hueOnWatch(chosen.habit.color)) : undefined}>
      <svg viewBox={`${-BOX / 2} ${-BOX / 2} ${BOX} ${BOX}`} aria-hidden>
        {pieces.length ? null : <circle className="dial__empty" r={RADIUS} strokeWidth={STROKE} />}
        <Pieces pieces={pieces} radius={RADIUS} stroke={STROKE} gap={GAP} closed={due > 0 && done === due && !chosen} chosen={chosen?.habit.id} alone={alone} />
      </svg>
      <div className="wface__icons" data-crowded={crowded || undefined}>
        {pieces.map((p, i) => {
          const [x, y] = at(arcs[i].mid, ICONS)
          const style = { ...paint(p.hue), left: `${50 + (x / BOX) * 100}%`, top: `${50 + (y / BOX) * 100}%` }
          const icon = <HabitIcon habit={p} />
          const low = Math.abs(arcs[i].mid - 0.5) < 0.09 || undefined // where Undo appears
          return onInput ? (
            <button key={p.id} aria-label={p.name} aria-pressed={p.id === wrist.at} data-low={low} style={style} onClick={() => onInput({ pick: p.id })}>
              {icon}
            </button>
          ) : (
            <span key={p.id} aria-hidden data-chosen={p.id === wrist.at || undefined} style={style}>
              {icon}
            </span>
          )
        })}
      </div>
      <Middle className="wface__middle" key={wrist.at} {...(onInput ? press : {})}>
        {s.title || wrist.at === COUNT ? <span className="wface__title">{s.title ?? formatTime(scene.minute)}</span> : null}
        {s.mood === undefined ? null : (
          <span className="wface__mood" data-rated={s.mood > 0 || undefined}>
            <Face mood={s.mood || 4} size={64} />
          </span>
        )}
        {s.allDone ? <Check className="wface__check" strokeWidth={3.2} aria-hidden /> : null}
        {s.big ? (
          <span className="wface__big" data-long={(s.big + (s.small ?? '')).length > 6 || undefined}>
            {s.big}
            {s.small ? <small>{s.small}</small> : null}
          </span>
        ) : null}
        {s.word ? <span className="wface__word">{s.word}</span> : null}
        {s.hint ? <span className="wface__hint">{s.hint}</span> : null}
      </Middle>
      {s.options ? (
        <div className="wface__options">
          {s.options.map((o, i) => (
            <button key={o.text} data-focus={o.focus || undefined} onClick={() => onInput?.({ choose: i })}>
              {o.text}
            </button>
          ))}
        </div>
      ) : null}
      {s.undo && onInput ? (
        <button className="wface__undo" onClick={() => onInput('undo')}>
          Undo
        </button>
      ) : null}
    </div>
  )
}

/** Dragging around the watch turns the bezel, a click at a time. */
function useBezel(onTurn?: (by: number) => void) {
  const box = useRef<HTMLDivElement>(null)
  const drag = useRef<{ last: number; carry: number } | null>(null)
  const [angle, setAngle] = useState(0)
  const turned = useRef(onTurn)
  turned.current = onTurn
  const click = 360 / CLICKS

  const where = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect()
    const x = e.clientX - r.left - r.width / 2
    const y = e.clientY - r.top - r.height / 2
    return { deg: (Math.atan2(y, x) * 180) / Math.PI, out: Math.hypot(x, y) / (r.width / 2) }
  }

  useEffect(() => {
    const el = box.current
    if (!el || !turned.current) return
    let carry = 0
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      carry += e.deltaY || e.deltaX
      const by = Math.trunc(carry / 40)
      if (!by) return
      carry -= by * 40
      setAngle((a) => a + by * click)
      turned.current?.(by)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [click])

  const events = onTurn && {
    onPointerDown: (e: PointerEvent) => {
      const { deg, out } = where(e)
      if (out < 0.74) return // on the screen, not on the bezel
      drag.current = { last: deg, carry: 0 }
      box.current!.setPointerCapture(e.pointerId)
    },
    onPointerMove: (e: PointerEvent) => {
      const d = drag.current
      if (!d) return
      const { deg } = where(e)
      const by = ((deg - d.last + 540) % 360) - 180
      d.last = deg
      d.carry += by
      setAngle((a) => a + by)
      const clicks = Math.trunc(d.carry / click)
      if (!clicks) return
      d.carry -= clicks * click
      turned.current?.(clicks)
    },
    onPointerUp: () => {
      drag.current = null
      setAngle((a) => Math.round(a / click) * click)
    },
    onPointerCancel: () => (drag.current = null),
    onKeyDown: (e: KeyboardEvent) => {
      const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
      if (!by) return
      e.preventDefault()
      setAngle((a) => a + by * click)
      turned.current?.(by)
    },
  }
  return { box, angle, events }
}

/** A Galaxy Watch8 Classic, drawn around whatever its screen shows. */
export function Wristwatch({ onTurn, label, style, children }: { onTurn?: (by: number) => void; label: string; style?: CSSProperties; children: ReactNode }) {
  const { box, angle, events } = useBezel(onTurn)
  return (
    <div className="wristwatch" data-turns={onTurn ? '' : undefined} ref={box} role="group" aria-label={label} style={style} {...events}>
      <svg viewBox="0 0 340 340" aria-hidden>
        <defs>
          <linearGradient id="w-case" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#6a6e74" />
            <stop offset=".45" stopColor="#2b2d30" />
            <stop offset="1" stopColor="#17181a" />
          </linearGradient>
          <linearGradient id="w-bezel" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#4c4f54" />
            <stop offset=".5" stopColor="#1c1d1f" />
            <stop offset="1" stopColor="#3a3c40" />
          </linearGradient>
          <linearGradient id="w-strap" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#1b1c1e" />
            <stop offset=".5" stopColor="#2e3033" />
            <stop offset="1" stopColor="#141517" />
          </linearGradient>
        </defs>
        <path d="M78 30 92 -90h156l14 120zM78 310l14 120h156l14-120z" fill="url(#w-strap)" />
        <rect x="333" y="98" width="10" height="36" rx="4.5" fill="#44474c" />
        <rect x="334" y="152" width="8" height="36" rx="4" fill="#33353a" />
        <rect x="333" y="206" width="10" height="36" rx="4.5" fill="#44474c" />
        <rect x="4" y="4" width="332" height="332" rx="104" fill="url(#w-case)" />
        <circle cx="170" cy="170" r="156" fill="url(#w-bezel)" />
        <circle cx="170" cy="170" r="156" fill="none" stroke="#ffffff" strokeOpacity=".14" />
        <g className="wristwatch__bezel" style={{ transform: `rotate(${angle}deg)` }}>
          {Array.from({ length: 60 }, (_, i) => {
            const [x1, y1] = at(i / 60, i % 5 ? 143.5 : 142)
            const [x2, y2] = at(i / 60, 152)
            return i ? <line key={i} x1={170 + x1} y1={170 + y1} x2={170 + x2} y2={170 + y2} stroke={i % 5 ? '#6b6e73' : '#d6d8db'} strokeWidth={i % 5 ? 1.2 : 2.2} /> : <path key={i} d="M163 19.5h14l-7 10z" fill="#f2f3f4" />
          })}
        </g>
        <circle cx="170" cy="170" r="138" fill="#000" />
      </svg>
      <div className="wristwatch__screen">{children}</div>
    </div>
  )
}

