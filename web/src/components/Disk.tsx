// The accretion disk: one tilted orbit per habit on the chosen day. A done
// habit's orbit ignites, hotter the longer its streak, and sheds grains that
// spiral into the core, which grows with the user's level and brightens as
// the day fills up. It always sits on a dark sky, so its colours are fixed.
import { useEffect, useRef } from 'react'
import type { DayStatus, Habit, Streak } from '../engine/types'
import { reducedMotion } from '../lib/ui'

export interface Orbit {
  habit: Pick<Habit, 'id' | 'kind'>
  status: DayStatus
  progress: number // 0..1
  streak: Streak
}

const W = 400
const H = 200
const CX = W / 2
const CY = H / 2
const TILT = 0.38
const GRAINS = 46

const DUST = '#7d8aa6'
const AMBER = '#f2a33a'
const GOLD = '#ffd166'
const CORONA = '#fff3d6'
const ICE = '#5ab0e8'
const EMBER = '#e4572e'

function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

/** Small seeded generator (mulberry32), so an orbit looks the same every time. */
function random(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function colorFor(o: Orbit): string {
  if (o.habit.kind === 'quit') return o.status === 'missed' ? EMBER : ICE
  if (o.streak.current >= 30) return CORONA
  if (o.streak.current >= 7) return GOLD
  return AMBER
}

interface Grain {
  angle: number
  spread: number
  size: number
  light: number
}

interface Live {
  id: string
  color: string
  target: number
  shown: number
  /** 1 at the moment the orbit completes, fading to 0. */
  flash: number
  grains: Grain[]
  falling: Array<{ angle: number; at: number; speed: number }>
}

const glows = new Map<string, HTMLCanvasElement>()

/** A soft dot in one colour, drawn once and reused for every grain. */
function glow(color: string): HTMLCanvasElement {
  let dot = glows.get(color)
  if (!dot) {
    dot = document.createElement('canvas')
    dot.width = dot.height = 32
    const g = dot.getContext('2d')!
    const fill = g.createRadialGradient(16, 16, 0, 16, 16, 16)
    fill.addColorStop(0, color)
    fill.addColorStop(0.22, color)
    fill.addColorStop(0.5, `${color}38`)
    fill.addColorStop(1, `${color}00`)
    g.fillStyle = fill
    g.fillRect(0, 0, 32, 32)
    glows.set(color, dot)
  }
  return dot
}

export function Disk({ orbits, level, perfect = false }: { orbits: Orbit[]; level: number; perfect?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const scene = useRef({ live: [] as Live[], core: 0, heat: 0, heatTarget: 0, shock: -1, perfect: false, started: false, poke: () => {} })

  // Hand new data to the running animation instead of restarting it.
  useEffect(() => {
    const s = scene.current
    s.live = orbits.map((o) => {
      const old = s.live.find((l) => l.id === o.habit.id)
      const target = Math.max(0, Math.min(1, o.progress))
      const rand = random(hash(o.habit.id))
      const grains = old?.grains ?? Array.from({ length: GRAINS }, () => ({ angle: rand() * Math.PI * 2, spread: (rand() + rand() + rand() - 1.5) * 9, size: 2.4 + rand() * 3.4, light: 0.45 + rand() * 0.55 }))
      const falling = old?.falling ?? Array.from({ length: 4 }, (_, i) => ({ angle: rand() * Math.PI * 2, at: i / 4 + rand() * 0.2, speed: 0.1 + rand() * 0.06 }))
      const flash = old && target >= 1 && old.target < 1 ? 1 : (old?.flash ?? 0)
      return { id: o.habit.id, color: colorFor(o), target, shown: old?.shown ?? (s.started ? 0 : target * 0.4), flash, grains, falling }
    })
    s.core = 17 + Math.min(level, 40) * 0.5
    s.heatTarget = orbits.length ? orbits.reduce((sum, o) => sum + Math.min(1, o.progress), 0) / orbits.length : 0
    if (s.started && perfect && !s.perfect) s.shock = 0
    s.perfect = perfect
    s.started = true
    s.poke()
  }, [orbits, level, perfect])

  useEffect(() => {
    const el = canvas.current!
    const g = el.getContext('2d')
    if (!g) return
    const s = scene.current
    const still = reducedMotion()
    let raf = 0
    let last = 0
    let clock = 0
    let visible = true

    const resize = () => {
      const scale = Math.min(window.devicePixelRatio || 1, 2)
      const box = el.getBoundingClientRect()
      if (!box.width) return
      el.width = Math.round(box.width * scale)
      el.height = Math.round(box.height * scale)
      if (still || !raf) draw(0)
    }

    const draw = (dt: number) => {
      const n = s.live.length
      g.setTransform(el.width / W, 0, 0, el.height / H, 0, 0)
      g.clearRect(0, 0, W, H)
      s.heat += (s.heatTarget - s.heat) * (still ? 1 : 1 - Math.exp(-dt * 3))

      const radius = (i: number) => (n === 1 ? 138 : 74 + (i * 114) / (n - 1))
      const half = (front: boolean) => {
        s.live.forEach((l, i) => {
          const rx = radius(i)
          const ry = rx * TILT
          const [from, to] = front ? [0, Math.PI] : [Math.PI, Math.PI * 2]
          g.globalCompositeOperation = 'source-over'
          g.lineCap = 'round'
          g.globalAlpha = 0.3
          g.strokeStyle = DUST
          g.lineWidth = 1.2
          g.beginPath()
          g.ellipse(CX, CY, rx, ry, 0, from, to)
          g.stroke()

          g.globalCompositeOperation = 'lighter'
          const end = l.shown * Math.PI * 2
          if (end > from) {
            const stop = Math.min(to, end)
            g.strokeStyle = l.color
            for (const [width, alpha] of [
              [9 + l.flash * 10, 0.16 + l.flash * 0.3],
              [2.6, 0.95],
            ]) {
              g.lineWidth = width
              g.globalAlpha = alpha
              g.beginPath()
              g.ellipse(CX, CY, rx, ry, 0, from, stop)
              g.stroke()
            }
          }

          // Inner orbits turn faster, as they do around anything heavy.
          const turn = clock * 0.42 * Math.pow(74 / rx, 1.5)
          const lit = glow(l.color)
          const dust = glow(DUST)
          l.grains.forEach((p, k) => {
            const a = (p.angle + turn) % (Math.PI * 2)
            if (a < Math.PI !== front) return
            const on = k < l.shown * GRAINS
            const r = rx + p.spread * (1 + l.flash * 0.8)
            // The side turning towards us is a little brighter.
            const beam = 1 - 0.3 * Math.cos(a)
            g.globalAlpha = Math.min(1, p.light * beam * (on ? 0.9 : 0.3))
            const size = p.size * (on ? 1.35 : 0.9) * (1 + l.flash * 0.6)
            g.drawImage(on ? lit : dust, CX + r * Math.cos(a) - size, CY + r * TILT * Math.sin(a) - size, size * 2, size * 2)
          })

          // Matter falling in: every check-in feeds the core.
          if (l.shown > 0.02 && !still) {
            for (const f of l.falling) {
              const t = f.at
              const r = rx + (s.core * 0.7 - rx) * t * t
              const a = (f.angle + turn + t * t * 5) % (Math.PI * 2)
              if (a < Math.PI !== front) continue
              g.globalAlpha = Math.sin(Math.PI * t) * 0.85 * l.shown
              const size = 3.2 * (1 - t * 0.4)
              g.drawImage(lit, CX + r * Math.cos(a) - size, CY + r * TILT * Math.sin(a) - size, size * 2, size * 2)
            }
          }
        })
      }

      for (const l of s.live) {
        l.shown += (l.target - l.shown) * (still ? 1 : 1 - Math.exp(-dt * 4))
        if (Math.abs(l.target - l.shown) < 0.002) l.shown = l.target
        l.flash = still ? 0 : Math.max(0, l.flash - dt * 1.1)
        for (const f of l.falling) {
          f.at += dt * f.speed
          if (f.at > 1) {
            f.at -= 1
            f.angle = (f.angle + 2.4) % (Math.PI * 2)
          }
        }
      }

      half(false)

      g.globalCompositeOperation = 'lighter'
      const breathe = 1 + Math.sin(clock * 0.9) * 0.03
      const halo = s.core * (3 + s.heat * 1.6) * breathe
      const aura = g.createRadialGradient(CX, CY, 0, CX, CY, halo)
      aura.addColorStop(0, `rgba(255, 209, 102, ${0.28 + s.heat * 0.34})`)
      aura.addColorStop(0.45, `rgba(242, 163, 58, ${0.08 + s.heat * 0.14})`)
      aura.addColorStop(1, 'rgba(242, 163, 58, 0)')
      g.globalAlpha = 1
      g.fillStyle = aura
      g.beginPath()
      g.arc(CX, CY, halo, 0, Math.PI * 2)
      g.fill()

      g.globalCompositeOperation = 'source-over'
      const body = g.createRadialGradient(CX - s.core * 0.3, CY - s.core * 0.35, s.core * 0.1, CX, CY, s.core)
      body.addColorStop(0, CORONA)
      body.addColorStop(0.5, GOLD)
      body.addColorStop(1, s.heat > 0.02 ? AMBER : '#c98534')
      g.fillStyle = body
      g.beginPath()
      g.arc(CX, CY, s.core, 0, Math.PI * 2)
      g.fill()

      half(true)

      if (s.shock >= 0) {
        const t = s.shock
        g.globalCompositeOperation = 'lighter'
        for (const lag of [0, 0.14]) {
          const u = t - lag
          if (u <= 0 || u >= 1) continue
          const r = s.core + u * 210
          g.globalAlpha = (1 - u) * 0.75
          g.strokeStyle = lag ? AMBER : CORONA
          g.lineWidth = 7 * (1 - u) + 0.6
          g.beginPath()
          g.ellipse(CX, CY, r, r * TILT, 0, 0, Math.PI * 2)
          g.stroke()
        }
        s.shock = t > 1.2 || still ? -1 : t + dt * 0.75
      }
      g.globalAlpha = 1
    }

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame)
      // The drift is slow, so 30 frames a second is plenty until something ignites.
      const busy = s.shock >= 0 || s.live.some((l) => l.flash > 0 || l.shown !== l.target)
      const dt = (now - last) / 1000
      if (dt < (busy ? 0.012 : 0.031)) return
      last = now
      const step = Math.min(dt, 0.1)
      clock += step
      draw(step)
    }

    const run = () => {
      const on = visible && !document.hidden && !still
      if (on && !raf) {
        last = performance.now()
        raf = requestAnimationFrame(frame)
      } else if (!on && raf) {
        cancelAnimationFrame(raf)
        raf = 0
      }
      if (still) draw(0)
    }
    s.poke = () => {
      if (!raf) draw(still ? 0 : 0.5)
    }

    const seen = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting
      run()
    })
    seen.observe(el)
    const sized = new ResizeObserver(resize)
    sized.observe(el)
    document.addEventListener('visibilitychange', run)
    resize()
    run()
    return () => {
      cancelAnimationFrame(raf)
      raf = 0
      s.poke = () => {}
      seen.disconnect()
      sized.disconnect()
      document.removeEventListener('visibilitychange', run)
    }
  }, [])

  return <canvas ref={canvas} className="disk" aria-hidden="true" />
}
