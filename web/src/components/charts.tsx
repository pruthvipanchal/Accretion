// Charts share one set of rules: a validated ramp per theme, thin marks with
// 2px gaps and rounded ends, tooltips that work by hover, touch and arrow
// keys, and a table behind every picture.
import { ChartColumn, Table2 } from 'lucide-react'
import { type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from 'react'
import { type Day, MONTH_SHORT, WEEKDAY_SHORT, dayOfMonth, monthOf, shortLabel, weekStartOf } from '../engine/date'
import { AUTOMATIC } from '../engine/forecast'
import type { ScorePoint } from '../engine/evaluate'
import { pct } from '../lib/format'

export interface TableData {
  head: string[]
  rows: Array<Array<string | number>>
}

/** A titled card holding a chart, with its numbers one tap away. */
export function ChartCard({ title, note, table, children }: { title: string; note?: ReactNode; table?: TableData; children: ReactNode }) {
  const [asTable, setAsTable] = useState(false)
  return (
    <section className="card chart-card">
      <header className="card__head">
        <div>
          <h2>{title}</h2>
          {note ? <p>{note}</p> : null}
        </div>
        {table ? (
          <button className="icon-btn" aria-pressed={asTable} onClick={() => setAsTable(!asTable)} aria-label={asTable ? `Show ${title} as a chart` : `Show ${title} as a table`}>
            {asTable ? <ChartColumn size={18} aria-hidden /> : <Table2 size={18} aria-hidden />}
          </button>
        ) : null}
      </header>
      {asTable && table ? (
        <div className="table-scroll" tabIndex={0} role="region" aria-label={title}>
          <table>
            <thead>
              <tr>
                {table.head.map((h) => (
                  <th key={h} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => (j ? <td key={j}>{c}</td> : <th key={j} scope="row">{c}</th>))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        children
      )}
    </section>
  )
}

/** Charts draw in real pixels, so lines stay crisp and text keeps its size. */
function useWidth(): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current!
    const measure = () => setWidth(el.clientWidth)
    measure()
    const seen = new ResizeObserver(measure)
    seen.observe(el)
    return () => seen.disconnect()
  }, [])
  return [ref, width]
}

/** Picks one mark by pointer or arrow keys. `find` maps a pixel position to an index. */
function useScrub(count: number, find: (x: number, y: number) => number, row = 1) {
  const [at, setAt] = useState<number | null>(null)
  const point = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const i = find(e.clientX - box.left, e.clientY - box.top)
    setAt(i >= 0 && i < count ? i : null)
  }
  const props = {
    tabIndex: 0,
    onPointerDown: point,
    onPointerMove: point,
    onPointerLeave: (e: PointerEvent) => e.pointerType === 'mouse' && setAt(null),
    onBlur: () => setAt(null),
    onKeyDown: (e: KeyboardEvent) => {
      const step = { ArrowLeft: -row, ArrowRight: row, ArrowUp: -1, ArrowDown: 1 }[e.key]
      if (e.key === 'Escape') setAt(null)
      else if (e.key === 'Home') setAt(0)
      else if (e.key === 'End') setAt(count - 1)
      else if (step !== undefined) setAt((i) => Math.max(0, Math.min(count - 1, i === null ? (step < 0 ? count - 1 : 0) : i + step)))
      else return
      e.preventDefault()
    },
  }
  return [at === null || at >= count ? null : at, props] as const
}

function Tip({ x, y, children }: { x: number; y: number; children: string }) {
  const half = children.length * 3.6 + 14
  return (
    <div className="tip" role="status" style={{ left: `clamp(${half}px, ${x}px, calc(100% - ${half}px))`, top: y }}>
      {children}
    </div>
  )
}

export function heatColor(ratio: number, due: number): string {
  if (due === 0) return 'var(--heat-none)'
  if (ratio <= 0) return 'var(--heat-0)'
  if (ratio <= 0.2) return 'var(--heat-1)'
  if (ratio <= 0.4) return 'var(--heat-2)'
  if (ratio <= 0.6) return 'var(--heat-3)'
  if (ratio < 1) return 'var(--heat-4)'
  return 'var(--heat-5)'
}

export interface HeatDatum {
  date: Day
  due: number
  done: number
}

const tenth = (n: number) => Math.round(n * 10) / 10

/** Weeks as columns, weekdays as rows, newest on the right. Shows as many weeks as fit. */
export function Heatmap({ data, weekStart, most = 26 }: { data: HeatDatum[]; weekStart: number; most?: number }) {
  const [ref, width] = useWidth()
  const gap = 3
  const top = 18
  const left = 28
  const step = Math.min(21, Math.max(16, Math.floor((width - left + gap) / most)))
  const cell = step - gap
  const last = data.length ? data[data.length - 1].date : 0
  const weeks = Math.min(most, Math.max(1, Math.floor((width - left + gap) / step)))
  const first = weekStartOf(last, weekStart) - (weeks - 1) * 7
  const count = last - first + 1
  const [at, scrub] = useScrub(
    count,
    (x, y) => {
      const c = Math.floor((x - left) / step)
      const r = Math.floor((y - top) / step)
      return c < 0 || c >= weeks || r < 0 || r > 6 ? -1 : c * 7 + r
    },
    7,
  )
  const byDay = new Map(data.map((d) => [d.date, d]))
  const w = left + weeks * step - gap
  const h = top + 7 * step - gap
  const chosen = at === null ? null : byDay.get(first + at)
  return (
    <figure className="chart">
      <div ref={ref}>
        {width ? (
          <div style={{ position: 'relative', width: w }}>
            <svg width={w} height={h} role="img" aria-label={`Daily completion over the last ${weeks} weeks`} {...scrub}>
              {Array.from({ length: weeks }, (_, c) => first + c * 7)
                .filter((d, c) => c === 0 || monthOf(d) !== monthOf(d - 7))
                .map((d, i, all) =>
                  // A month with only a sliver showing would run into the next label.
                  all[i + 1] !== undefined && all[i + 1] - d < 21 ? null : (
                    <text key={d} x={left + ((d - first) / 7) * step} y={11}>
                      {MONTH_SHORT[monthOf(d)]}
                    </text>
                  ),
                )}
              {[0, 2, 4, 6].map((r) => (
                <text key={r} x={0} y={top + r * step + 11}>
                  {WEEKDAY_SHORT[(weekStart + r) % 7]}
                </text>
              ))}
              {Array.from({ length: count }, (_, i) => {
                const v = byDay.get(first + i)
                return <rect key={i} x={left + Math.floor(i / 7) * step} y={top + (i % 7) * step} width={cell} height={cell} rx={3.5} fill={heatColor(v?.due ? v.done / v.due : 0, v?.due ?? 0)} className={i === at ? 'is-on' : undefined} />
              })}
            </svg>
            {at !== null ? (
              <Tip x={left + Math.floor(at / 7) * step + cell / 2} y={top + (at % 7) * step}>
                {`${shortLabel(first + at)}: ${chosen?.due ? `${tenth(chosen.done)} of ${chosen.due} done` : 'nothing due'}`}
              </Tip>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className="legend" aria-hidden>
        Less
        {[0, 1, 2, 3, 4, 5].map((n) => (
          <i key={n} style={{ background: `var(--heat-${n})` }} />
        ))}
        More
      </div>
    </figure>
  )
}

export interface Bar {
  /** null when there is nothing to show, which is not the same as zero. */
  value: number | null
  label: string
  tip: string
  /** Still counting: drawn lighter. */
  open?: boolean
}

/** Upright bars for one series. The highest gets its value written on it. */
export function Bars({
  bars,
  max,
  format,
  caption,
  tickEvery = 1,
  height = 150,
  grid,
  goal,
}: {
  bars: Bar[]
  max?: number
  format: (v: number) => string
  caption: string
  tickEvery?: number
  height?: number
  /** Values with a line and a label on the left. */
  grid?: number[]
  /** A dashed line to reach. */
  goal?: number
}) {
  const [ref, width] = useWidth()
  const left = grid ? 36 : 0
  const base = height - 22
  const top = 20
  const slot = (width - left) / bars.length
  const [at, scrub] = useScrub(bars.length, (x) => Math.floor((x - left) / slot))
  const peak = max ?? Math.max(1, ...bars.map((b) => b.value ?? 0))
  const y = (v: number) => base - ((base - top) * Math.min(v, peak)) / peak
  const thick = Math.min(24, Math.max(3, slot - Math.max(2, slot * 0.3)))
  const best = bars.reduce((hi, b, i) => ((b.value ?? 0) > (bars[hi]?.value ?? 0) && !b.open ? i : hi), -1)
  return (
    <figure className="chart" ref={ref} style={{ height }}>
      {width ? (
        <>
          <svg width={width} height={height} role="img" aria-label={caption} {...scrub}>
            {grid?.map((g) => (
              <g key={g}>
                <line x1={left} x2={width} y1={y(g)} y2={y(g)} className="grid" />
                <text x={0} y={y(g) + 4}>
                  {format(g)}
                </text>
              </g>
            ))}
            {goal ? <line x1={left} x2={width} y1={y(goal)} y2={y(goal)} className="goal" /> : null}
            <line x1={left} x2={width} y1={base + 0.5} y2={base + 0.5} className="axis" />
            {bars.map((b, i) => {
              const tall = b.value ? Math.max(3, base - y(b.value)) : 0
              const x = left + i * slot + (slot - thick) / 2
              const r = Math.min(4, tall, thick / 2)
              return (
                <g key={i}>
                  {tall ? <path d={`M${x},${base} v${-(tall - r)} q0,${-r} ${r},${-r} h${thick - 2 * r} q${r},0 ${r},${r} v${tall - r} z`} className={`bar${b.open ? ' bar--open' : ''}${i === at ? ' is-on' : ''}`} /> : null}
                  {b.value === 0 ? <circle cx={x + thick / 2} cy={base - 3} r={1.5} className="bar" /> : null}
                  {i === best && at === null && !grid?.includes(b.value!) ? (
                    <text x={x + thick / 2} y={base - tall - 6} textAnchor="middle" className="direct">
                      {format(b.value!)}
                    </text>
                  ) : null}
                  {(bars.length - 1 - i) % tickEvery === 0 ? (
                    <text x={within(left + i * slot + slot / 2, b.label, width)} y={height - 5} textAnchor="middle">
                      {b.label}
                    </text>
                  ) : null}
                </g>
              )
            })}
          </svg>
          {at !== null ? (
            <Tip x={left + at * slot + slot / 2} y={bars[at].value ? y(bars[at].value!) : base}>
              {bars[at].tip}
            </Tip>
          ) : null}
        </>
      ) : null}
    </figure>
  )
}

/** Keeps a centred label inside the chart. */
const within = (x: number, label: string, width: number) => Math.max(label.length * 3.1, Math.min(width - label.length * 3.1, x))

const line = (points: ReadonlyArray<readonly [number, number]>) => points.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')

/** First of each month between two days, thinned so the labels don't touch. */
function monthTicks(from: Day, to: Day, x: (d: Day) => number): Day[] {
  const all = Array.from({ length: to - from + 1 }, (_, i) => from + i).filter((d) => dayOfMonth(d) === 1)
  const out: Day[] = []
  for (const d of all) if (!out.length || x(d) - x(out[out.length - 1]) >= 40) out.push(d)
  return out
}

/** Strength so far as a solid line and where it is heading as a dashed one. */
export function StrengthChart({ past, future, rate, caption }: { past: ScorePoint[]; future: ScorePoint[]; rate: number; caption: string }) {
  const [ref, width] = useWidth()
  const height = 190
  const left = 36
  const right = 10
  const top = 14
  const base = height - 24
  const today = past[past.length - 1].date
  const points = [...past, ...future.filter((p) => p.date > today)]
  const from = past[0].date
  const to = Math.max(points[points.length - 1].date, from + 14)
  const x = (d: Day) => left + ((d - from) / (to - from)) * (width - left - right)
  const y = (s: number) => base - s * (base - top)
  const [at, scrub] = useScrub(points.length, (px) => {
    const day = from + ((px - left) / (width - left - right)) * (to - from)
    let best = 0
    points.forEach((p, i) => {
      if (Math.abs(p.date - day) < Math.abs(points[best].date - day)) best = i
    })
    return best
  })
  const now = past[past.length - 1]
  const solid = line(past.map((p) => [x(p.date), y(p.score)]))
  const ahead = line([now, ...future.filter((p) => p.date > today)].map((p) => [x(p.date), y(p.score)]))
  const chosen = at === null ? null : points[at]
  // The goal's label goes where the curve leaves room for it.
  const goal = y(AUTOMATIC)
  const [near, far, above, below] = [left + 4, width - right - 84, goal - 5, goal + 14]
  const spots = [[near, above], [far, above], [far, below], [near, below]]
  const free = ([sx, sy]: number[]) => !points.some((p) => x(p.date) > sx - 3 && x(p.date) < sx + 87 && y(p.score) > sy - 15 && y(p.score) < sy + 4)
  const [labelX, labelY] = spots.find(free) ?? spots[0]
  return (
    <figure className="chart" ref={ref} style={{ height }}>
      {width ? (
        <>
          <svg width={width} height={height} role="img" aria-label={caption} {...scrub}>
            {[0.5, 1].map((g) => (
              <g key={g}>
                <line x1={left} x2={width - right} y1={y(g)} y2={y(g)} className="grid" />
                <text x={0} y={y(g) + 4}>
                  {pct(g)}
                </text>
              </g>
            ))}
            <line x1={left} x2={width - right} y1={base + 0.5} y2={base + 0.5} className="axis" />
            <line x1={left} x2={width - right} y1={goal} y2={goal} className="goal" />
            {monthTicks(from, to, x).map((d) => (
              <text key={d} x={Math.min(x(d), width - 14)} y={height - 6} textAnchor="middle">
                {MONTH_SHORT[monthOf(d)]}
              </text>
            ))}
            <path d={`${solid} L${x(now.date)},${base} L${x(from)},${base} Z`} className="wash" />
            <path d={solid} className="line" />
            {future.length > 1 ? <path d={ahead} className="line line--ahead" /> : null}
            <text x={labelX} y={labelY} className="goal__label">
              Automatic, {pct(AUTOMATIC)}
            </text>
            {chosen ? <line x1={x(chosen.date)} x2={x(chosen.date)} y1={top} y2={base} className="cross" /> : null}
            <circle cx={x((chosen ?? now).date)} cy={y((chosen ?? now).score)} r={5} className="dot" />
          </svg>
          {chosen ? (
            <Tip x={x(chosen.date)} y={y(chosen.score)}>
              {chosen.date > today ? `${shortLabel(chosen.date)}: ${pct(chosen.score)} if kept ${pct(rate)} of the time` : `${shortLabel(chosen.date)}: ${pct(chosen.score)}`}
            </Tip>
          ) : null}
        </>
      ) : null}
    </figure>
  )
}

/** Ratings from 1 to 5: a dot per day and a 7-day average through them. */
export function RatingChart({ points, from, to, words, caption }: { points: Array<{ date: Day; value: number }>; from: Day; to: Day; words: string[]; caption: string }) {
  const [ref, width] = useWidth()
  const height = 170
  const left = 46
  const right = 8
  const top = 10
  const base = height - 24
  const x = (d: Day) => left + ((d - from) / Math.max(1, to - from)) * (width - left - right)
  const y = (v: number) => base - 8 - ((v - 1) / 4) * (base - top - 14)
  const [at, scrub] = useScrub(points.length, (px) => {
    const day = from + ((px - left) / (width - left - right)) * (to - from)
    let best = 0
    points.forEach((p, i) => {
      if (Math.abs(p.date - day) < Math.abs(points[best].date - day)) best = i
    })
    return best
  })
  const smooth = points.map((p) => {
    const near = points.filter((q) => q.date > p.date - 7 && q.date <= p.date)
    return { date: p.date, value: near.reduce((s, q) => s + q.value, 0) / near.length }
  })
  // Break the line where a week or more has no check-ins.
  const runs: Array<typeof smooth> = []
  for (const p of smooth) {
    const run = runs[runs.length - 1]
    if (run && p.date - run[run.length - 1].date < 7) run.push(p)
    else runs.push([p])
  }
  const chosen = at === null ? null : points[at]
  return (
    <figure className="chart" ref={ref} style={{ height }}>
      {width ? (
        <>
          <svg width={width} height={height} role="img" aria-label={caption} {...scrub}>
            {[1, 3, 5].map((v) => (
              <g key={v}>
                <line x1={left} x2={width - right} y1={y(v)} y2={y(v)} className="grid" />
                <text x={0} y={y(v) + 4}>
                  {words[v]}
                </text>
              </g>
            ))}
            {monthTicks(from, to, x).map((d) => (
              <text key={d} x={Math.min(x(d), width - 14)} y={height - 5} textAnchor="middle">
                {MONTH_SHORT[monthOf(d)]}
              </text>
            ))}
            {points.map((p) => (
              <circle key={p.date} cx={x(p.date)} cy={y(p.value)} r={2.5} className="speck" />
            ))}
            {runs.map((r) => (
              <path key={r[0].date} d={line(r.map((p) => [x(p.date), y(p.value)]))} className="line line--nebula" />
            ))}
            {chosen ? (
              <>
                <line x1={x(chosen.date)} x2={x(chosen.date)} y1={top} y2={base} className="cross" />
                <circle cx={x(chosen.date)} cy={y(chosen.value)} r={5} className="dot dot--nebula" />
              </>
            ) : null}
          </svg>
          {chosen ? (
            <Tip x={x(chosen.date)} y={y(chosen.value)}>
              {`${shortLabel(chosen.date)}: ${words[Math.round(chosen.value)].toLowerCase()} (${tenth(chosen.value)})`}
            </Tip>
          ) : null}
        </>
      ) : null}
    </figure>
  )
}
