// The accretion disk: one inclined orbit per habit scheduled on the chosen
// day. A completed habit's orbit ignites, hotter the longer its streak, and
// sheds dust grains along its arc. The central body grows with the user's
// level. Rings are drawn twice so their near side passes in front of the
// core, giving the disk depth without any 3D transforms.
import type { DayStatus, Habit, Streak } from '../engine/types'

export interface Orbit {
  habit: Habit
  status: DayStatus
  progress: number // 0..1
  streak: Streak
}

const W = 400
const H = 196
const CX = W / 2
const CY = H / 2
const TILT = 0.4

function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

function colorFor(o: Orbit): string {
  if (o.habit.kind === 'quit') return o.status === 'missed' ? 'var(--ember)' : 'var(--ice)'
  if (o.streak.current >= 30) return 'var(--orbit-3)'
  if (o.streak.current >= 7) return 'var(--orbit-2)'
  return 'var(--orbit-1)'
}

/** Faint orbits waiting to be claimed, for an empty disk. */
function GhostRings() {
  return (
    <g>
      {[78, 112, 146].map((rx) => (
        <ellipse key={rx} cx={CX} cy={CY} rx={rx} ry={rx * TILT} fill="none" stroke="var(--dust)" strokeOpacity={0.4} strokeWidth={1.25} strokeDasharray="2 7" strokeLinecap="round" />
      ))}
    </g>
  )
}

function Rings({ orbits, front }: { orbits: Orbit[]; front?: boolean }) {
  const n = orbits.length
  return (
    <g clipPath={front ? 'url(#disk-front)' : undefined}>
      {orbits.map((o, i) => {
        const rx = n === 1 ? 140 : 72 + i * (118 / (n - 1))
        const ry = rx * TILT
        const lit = o.progress > 0
        const color = colorFor(o)
        const grains = lit ? Math.round(4 + Math.min(o.streak.current, 30) / 2) : 0
        const seed = hash(o.habit.id)
        return (
          <g key={o.habit.id}>
            <ellipse cx={CX} cy={CY} rx={rx} ry={ry} fill="none" stroke="var(--dust)" strokeOpacity={0.35} strokeWidth={1.5} />
            <ellipse
              className="disk__ring"
              cx={CX}
              cy={CY}
              rx={rx}
              ry={ry}
              fill="none"
              stroke={color}
              strokeWidth={3.5}
              strokeLinecap="round"
              pathLength={100}
              strokeDasharray="100 100"
              strokeDashoffset={100 - Math.max(0, Math.min(1, o.progress)) * 100}
              opacity={lit ? 1 : 0}
            />
            {Array.from({ length: grains }, (_, g) => {
              const t = ((seed >>> (g % 24)) % 1000) / 1000
              const a = (g / grains + t * 0.08) * Math.PI * 2 * o.progress
              const jitter = (((seed >>> ((g * 3) % 29)) % 100) / 100 - 0.5) * 8
              return <circle key={g} cx={CX + (rx + jitter) * Math.cos(a)} cy={CY + (ry + jitter * TILT) * Math.sin(a)} r={g % 3 === 0 ? 1.8 : 1.1} fill={color} opacity={0.75} />
            })}
          </g>
        )
      })}
    </g>
  )
}

export function Disk({ orbits, level }: { orbits: Orbit[]; level: number }) {
  const core = 14 + Math.min(level, 40) * 0.55
  return (
    <div className="disk" aria-hidden="true">
      <svg viewBox={`0 0 ${W} ${H}`} role="presentation">
        <defs>
          <radialGradient id="core-heat">
            <stop offset="0%" stopColor="var(--corona)" />
            <stop offset="45%" stopColor="var(--gold)" />
            <stop offset="100%" stopColor="var(--amber)" />
          </radialGradient>
          <radialGradient id="core-glow">
            <stop offset="0%" stopColor="var(--gold)" stopOpacity={0.35} />
            <stop offset="100%" stopColor="var(--gold)" stopOpacity={0} />
          </radialGradient>
          <clipPath id="disk-front">
            <rect x={0} y={CY} width={W} height={H - CY} />
          </clipPath>
        </defs>
        {orbits.length ? <Rings orbits={orbits} /> : <GhostRings />}
        <circle cx={CX} cy={CY} r={core * 3} fill="url(#core-glow)" />
        <circle className="disk__core" cx={CX} cy={CY} r={core} fill="url(#core-heat)" />
        <Rings orbits={orbits} front />
      </svg>
    </div>
  )
}
