// Charts follow the dataviz rules: one validated single-hue ramp for
// magnitude, thin marks with 2px surface gaps, 4px rounded data ends,
// hover tooltips on every mark, and a table alternative for screen readers.
import { type PointerEvent, type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from 'react'
import { type Day, MONTH_SHORT, WEEKDAY_SHORT, monthOf, shortLabel, weekStartOf } from '../engine/date'
import { heatColor } from './WeekStrip'

interface Tip {
  x: number // 0..1 of plot width
  y: number // 0..1 of plot height
  text: string
}

function Tooltip({ tip }: { tip: Tip | null }) {
  if (!tip) return null
  return (
    <div className="tooltip" style={{ left: `${tip.x * 100}%`, top: `${tip.y * 100}%` }} role="status">
      {tip.text}
    </div>
  )
}

/**
 * The rendered width of a chart's box, so charts draw at 1:1 scale: text
 * stays 11px and bars keep their proportions on any screen.
 */
function useWidth(fallback: number): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(fallback)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([entry]) => {
      const w = Math.round(entry.contentRect.width)
      if (w > 0) setWidth(Math.max(240, w))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width]
}

export interface HeatDatum {
  date: Day
  due: number
  done: number
}

/** Calendar heatmap: weeks as columns, weekdays as rows. */
export function Heatmap({ data, weekStart, weeks: maxWeeks = 26, label }: { data: HeatDatum[]; weekStart: number; weeks?: number; label: string }) {
  const [tip, setTip] = useState<Tip | null>(null)
  if (!data.length) return null
  const byDay = new Map(data.map((d) => [d.date, d]))
  const last = data[data.length - 1].date
  // Show the tracked span (at least 12 weeks) rather than months of empty cells.
  const span = Math.ceil((weekStartOf(last, weekStart) - weekStartOf(data[0].date, weekStart)) / 7) + 1
  const weeks = Math.min(maxWeeks, Math.max(12, span))
  const first = weekStartOf(last, weekStart) - (weeks - 1) * 7
  const cell = 13
  const gap = 2
  const top = 16
  const left = 26
  const width = left + weeks * (cell + gap) + 18
  const height = top + 7 * (cell + gap)
  const rows = Array.from({ length: 7 }, (_, i) => (weekStart + i) % 7)
  const months: ReactNode[] = []
  const cells: ReactNode[] = []
  for (let w = 0; w < weeks; w++) {
    const weekFirst = first + w * 7
    if (w === 0 || monthOf(weekFirst) !== monthOf(weekFirst - 7)) {
      months.push(
        <text key={`m${w}`} x={left + w * (cell + gap)} y={11} fontSize={10} fill="var(--muted)">
          {MONTH_SHORT[monthOf(weekFirst)]}
        </text>,
      )
    }
    for (let r = 0; r < 7; r++) {
      const d = weekFirst + r
      if (d > last) continue
      const v = byDay.get(d)
      const due = v?.due ?? 0
      const done = v?.done ?? 0
      const ratio = due ? done / due : 0
      const x = left + w * (cell + gap)
      const y = top + r * (cell + gap)
      const text = due ? `${shortLabel(d)}: ${Math.round(done * 10) / 10} of ${due} done` : `${shortLabel(d)}: nothing due`
      cells.push(
        <rect
          key={d}
          x={x}
          y={y}
          width={cell}
          height={cell}
          rx={3}
          fill={heatColor(ratio, due)}
          onPointerEnter={() => setTip({ x: (x + cell / 2) / width, y: y / height, text })}
          onPointerLeave={() => setTip(null)}
        />,
      )
    }
  }
  return (
    <figure className="chart" style={{ margin: 0 }}>
      <div className="heatmap">
        <div style={{ position: 'relative', minWidth: width }}>
          <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} style={{ maxWidth: Math.round(width * 1.35) }}>
            {months}
            {[1, 3, 5].map((r) => (
              <text key={r} x={0} y={top + r * (cell + gap) + 10} fontSize={10} fill="var(--muted)">
                {WEEKDAY_SHORT[rows[r]].slice(0, 2)}
              </text>
            ))}
            {cells}
          </svg>
          <Tooltip tip={tip} />
        </div>
      </div>
      <div className="legend" aria-hidden>
        Less
        {['var(--heat-0)', 'var(--heat-1)', 'var(--heat-2)', 'var(--heat-3)', 'var(--heat-4)', 'var(--heat-5)'].map((c) => (
          <i key={c} style={{ background: c }} />
        ))}
        More
      </div>
    </figure>
  )
}

/** Vertical bars for a single series (weekday or hour profiles). */
export function Bars({
  values,
  labels,
  format,
  caption,
  max,
  tickEvery = 1,
}: {
  values: number[]
  labels: string[]
  format: (v: number, i: number) => string
  caption: string
  max?: number
  tickEvery?: number
}) {
  const [tip, setTip] = useState<Tip | null>(null)
  const [box, width] = useWidth(360)
  const n = values.length
  const height = 150
  const base = 124
  const top = 16
  const slot = width / n
  const bar = Math.min(28, slot - 4)
  const peak = max ?? Math.max(1, ...values)
  const hi = values.indexOf(Math.max(...values))
  return (
    <figure className="chart" style={{ margin: 0 }}>
      <div ref={box} style={{ position: 'relative' }}>
        <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={caption}>
          <line x1={0} x2={width} y1={base + 0.5} y2={base + 0.5} stroke="var(--hairline)" strokeWidth={1} />
          {values.map((v, i) => {
            const h = v > 0 ? Math.max(3, ((base - top) * v) / peak) : 0
            const x = i * slot + (slot - bar) / 2
            const r = Math.min(4, h / 2)
            // Rounded data end, square at the baseline.
            const d = `M${x},${base} V${base - h + r} Q${x},${base - h} ${x + r},${base - h} H${x + bar - r} Q${x + bar},${base - h} ${x + bar},${base - h + r} V${base} Z`
            return (
              <g key={i}>
                <rect
                  x={i * slot}
                  y={0}
                  width={slot}
                  height={base}
                  fill="transparent"
                  onPointerEnter={() => setTip({ x: (i * slot + slot / 2) / width, y: (base - h) / height, text: `${labels[i]}: ${format(v, i)}` })}
                  onPointerLeave={() => setTip(null)}
                />
                {h > 0 ? <path d={d} fill="var(--heat-3)" pointerEvents="none" /> : null}
                {i === hi && v > 0 ? (
                  <text x={x + bar / 2} y={base - h - 5} textAnchor="middle" fontSize={11} fill="var(--text)" pointerEvents="none">
                    {format(v, i)}
                  </text>
                ) : null}
                {i % tickEvery === 0 ? (
                  <text x={i * slot + slot / 2} y={height - 6} textAnchor="middle" fontSize={11} fill="var(--muted)">
                    {labels[i]}
                  </text>
                ) : null}
              </g>
            )
          })}
        </svg>
        <Tooltip tip={tip} />
      </div>
      <table className="sr-only">
        <caption>{caption}</caption>
        <tbody>
          {values.map((v, i) => (
            <tr key={i}>
              <th scope="row">{labels[i]}</th>
              <td>{format(v, i)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}

/** Strength over time: a 2px line with a 10% wash and a hover crosshair. */
export function Sparkline({ points, label }: { points: { date: Day; score: number }[]; label: string }) {
  const [hover, setHover] = useState<number | null>(null)
  const ref = useRef<SVGSVGElement>(null)
  const [box, width] = useWidth(360)
  if (points.length < 2) return null
  const height = 96
  const pad = 6
  const last = points.length - 1
  const x = (i: number) => pad + (i * (width - 2 * pad)) / last
  const y = (s: number) => height - pad - s * (height - 2 * pad)
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.score).toFixed(1)}`).join(' ')
  const area = `${line} L${x(last)},${height - pad} L${x(0)},${height - pad} Z`
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const box = ref.current!.getBoundingClientRect()
    const rel = ((e.clientX - box.left) / box.width) * width
    setHover(Math.max(0, Math.min(last, Math.round(((rel - pad) / (width - 2 * pad)) * last))))
  }
  const h = hover ?? last
  return (
    <figure className="chart" style={{ margin: 0 }}>
      <div ref={box} style={{ position: 'relative' }}>
        <svg ref={ref} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} onPointerMove={move} onPointerLeave={() => setHover(null)}>
          <line x1={0} x2={width} y1={y(0.5)} y2={y(0.5)} stroke="var(--hairline)" strokeWidth={1} />
          <path d={area} fill="var(--chart-ink)" opacity={0.12} />
          <path d={line} fill="none" stroke="var(--chart-ink)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {hover !== null ? <line x1={x(h)} x2={x(h)} y1={pad} y2={height - pad} stroke="var(--muted)" strokeWidth={1} /> : null}
          <circle cx={x(h)} cy={y(points[h].score)} r={4} fill="var(--chart-ink)" stroke="var(--bg)" strokeWidth={2} />
        </svg>
        <Tooltip tip={hover !== null ? { x: x(h) / width, y: y(points[h].score) / height, text: `${shortLabel(points[h].date)}: ${Math.round(points[h].score * 100)}%` } : null} />
      </div>
    </figure>
  )
}

export function weekdayLabels(weekStart: number): string[] {
  return Array.from({ length: 7 }, (_, i) => WEEKDAY_SHORT[(weekStart + i) % 7])
}
