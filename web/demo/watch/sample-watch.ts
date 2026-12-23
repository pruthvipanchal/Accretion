// The sample's watch: the real app's logic (src/watch), with the page standing
// in for the radio between the two. Only text crosses, as in life, and only
// while they are in range.
import { parseDay } from '../../src/engine/date'
import { facesOn, moodOn } from '../../src/watch/face'
import type { Air } from '../../src/watch/link'
import { type Memory, hear, logOf, moment, newMemory, write } from '../../src/watch/memory'
import type { Log, Plan } from '../../src/watch/protocol'
import { COUNT, type Feel, type Input, type Scene, type Wrist, openWrist, step } from '../../src/watch/wrist'

const DEVICE = 'watch-sample'
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x))

/** A tick, a check-in and a finished habit, as a wrist (or a phone) can feel them. */
const FEEL: Record<Feel, number[]> = { tick: [5], log: [16], full: [18, 60, 34], no: [] }

export interface Shown {
  wrist: Wrist
  scene: Scene
  inRange: boolean
  /** Check-ins the phone hasn't confirmed. */
  waiting: number
}

class SampleWatch {
  private memory: Memory = newMemory(DEVICE)
  private wrist: Wrist = { at: COUNT }
  private inRange = true
  private opened = false

  /** The newest plan the phone has written, and the log as far as it has reached the phone. */
  private plan: string | undefined
  private phoneHas: Log[] = []
  private arrived = () => {}
  private listeners = new Set<() => void>()
  shown: Shown = this.show()

  readonly air: Air = {
    send: (plan: Plan) => {
      this.plan = JSON.stringify(plan)
      this.meet()
    },
    logs: async () => copy(this.phoneHas),
    listen: (fn) => {
      this.arrived = fn
      return () => (this.arrived = () => {})
    },
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private scene(): Scene {
    const now = moment()
    const logs = [logOf(this.memory)]
    const { plan } = this.memory
    const day = parseDay(now.date)
    return { faces: plan ? facesOn(plan, logs, day) : [], mood: plan ? moodOn(plan, logs, day) : undefined, ...now }
  }

  private show(): Shown {
    return { wrist: this.wrist, scene: this.scene(), inRange: this.inRange, waiting: this.memory.items.length }
  }

  private changed() {
    this.shown = this.show()
    for (const l of this.listeners) l()
  }

  /** Whatever either side has written gets across. */
  private meet() {
    if (!this.inRange) return
    if (this.plan) {
      this.memory = hear(this.memory, JSON.parse(this.plan))
      this.plan = undefined
    }
    const log = logOf(this.memory)
    if (log.items.length && log.items.at(-1)!.n !== this.phoneHas[0]?.items.at(-1)?.n) {
      this.phoneHas = [copy(log)]
      this.arrived()
    }
    this.changed()
  }

  /** Lifting the wrist: the app opens on what is next. */
  open() {
    if (this.opened) return
    this.opened = true
    this.wrist = openWrist(this.scene())
    this.changed()
  }

  input = (input: Input) => {
    const { wrist, acts, feel } = step(this.wrist, input, this.scene())
    if (input === 'tick' && wrist === this.wrist && !acts.length && !wrist.timer) return
    this.wrist = wrist
    this.memory = write(this.memory, acts)
    if (feel && navigator.vibrate) navigator.vibrate(FEEL[feel])
    this.changed()
    if (acts.length) this.meet()
  }

  setRange(inRange: boolean) {
    this.inRange = inRange
    this.changed()
    this.meet()
  }
}

export const watch = new SampleWatch()
