// How the watch app behaves: what a click of the bezel, a tap or a long press
// does, and what the screen says. There is no drawing here, so the watch in
// the sample and the real one (the same rules in android/core) can't differ.
//
//   turn   the next habit around the ring, or the number being set
//   tap    the one thing this habit needs: log it, start its timer, save
//   hold   what is needed less often: another amount, a rest day
import { amount } from '../lib/format'
import { countOf, nextOpen } from './face'
import type { Act, Face, Moment, PlanHabit } from './protocol'

const MINUTE = 60_000
/** How long a check-in can be taken back with one tap. */
export const UNDO_MS = 5000
const LONGEST = 360

export interface Timer {
  habit: string
  /** The day its minutes count for: the one it was started on. */
  date: string
  minutes: number
  /** Milliseconds from before the last pause. */
  spent: number
  /** When the current stretch began. Absent while paused. */
  since?: number
}

export type Choice = 'set' | 'rest' | 'save' | 'resume' | 'drop' | 'slip' | 'cancel'

export interface Option {
  id: Choice
  text: string
}

export interface Wrist {
  /** What the ring is turned to: a habit's id, or the count before the first one, or the mood after the last. */
  at: string
  /** A number being set with the bezel: this habit's amount, or the mood. */
  value?: number
  /** Buttons to choose from, and the one the bezel has reached. */
  options?: Option[]
  focus?: number
  timer?: Timer
  undo?: { habit: string; acts: Act[]; until: number }
}

export const COUNT = 'count'
export const MOOD = 'mood'

export type Input = { turn: number } | { pick: string } | { choose: number } | 'tap' | 'hold' | 'back' | 'undo' | 'tick'

/** What the wrist should feel: a click, a check-in, a habit completed, or that nothing is there. */
export type Feel = 'tick' | 'log' | 'full' | 'no'

export interface Scene extends Moment {
  faces: readonly Face[]
  mood?: number
}

export interface Step {
  wrist: Wrist
  acts: Act[]
  feel?: Feel
}

/** Opens on the habit someone most likely came for. */
export function openWrist(scene: Pick<Scene, 'faces' | 'minute'>, timer?: Timer): Wrist {
  return { at: timer?.habit ?? nextOpen(scene.faces, scene.minute)?.habit.id ?? COUNT, ...(timer && { timer }) }
}

export const elapsed = (t: Timer, now: number) => Math.min(t.minutes * MINUTE, t.spent + (t.since === undefined ? 0 : Math.max(0, now - t.since)))
export const timeIsUp = (t: Timer, now: number) => elapsed(t, now) >= t.minutes * MINUTE
/** Whole minutes to log. Under half a minute was a false start. */
const minutesOf = (t: Timer, now: number) => Math.floor(elapsed(t, now) / MINUTE + 0.5)

const isPlain = (h: PlanHabit) => h.measure === 'check'
const unitOf = (h: PlanHabit, n: number) => h.unit?.[n === 1 ? 0 : 1] ?? ''

/** The last tap lands on the target instead of jumping past it. */
function stepOf({ habit, value }: Face): number {
  const left = habit.target - value
  return habit.kind === 'build' && left > 0 ? Math.min(habit.step, Math.max(left, 0.1)) : habit.step
}

type Tap = 'done' | 'clear' | 'wake' | 'add' | 'timer' | 'set' | 'ask'

function tapOf(f: Face): Tap {
  const { habit, status, value } = f
  if (status === 'skipped') return 'wake'
  // Nothing to log on a good day, so a stray tap can't record a slip.
  if (habit.kind === 'quit' && habit.target === 0) return value > 0 ? 'clear' : 'ask'
  if (isPlain(habit) || f.goal) return status === 'done' ? 'clear' : 'done'
  if (habit.kind === 'quit') return 'add'
  if (status === 'done') return 'set'
  return habit.measure === 'duration' ? 'timer' : 'add'
}

/** What a long press offers. */
function optionsOf(f: Face): Option[] {
  const { habit, status } = f
  const out: Option[] = []
  if (!isPlain(habit) && !f.goal && habit.target > 0) out.push({ id: 'set', text: 'Set amount' })
  if (habit.kind === 'build' && status !== 'done' && status !== 'skipped') out.push({ id: 'rest', text: 'Rest today' })
  return out
}

const still = ({ at, timer, undo }: Wrist): Wrist => ({ at, ...(timer && { timer }), ...(undo && { undo }) })

/** Takes the timer away and puts its minutes in the log. */
function finish(w: Wrist, scene: Scene): Step {
  const { timer, undo: _, ...wrist } = w
  const minutes = timer ? minutesOf(timer, scene.now) : 0
  if (!timer || !minutes) return { wrist, acts: [] }
  const { habit, date } = timer
  const act = (amount: number): Act => ({ do: 'add', habit, amount, ...(date !== scene.date && { date }) })
  const face = scene.faces.find((f) => f.habit.id === habit)
  return {
    wrist: { ...wrist, undo: { habit, acts: [act(-minutes)], until: scene.now + UNDO_MS } },
    acts: [act(minutes)],
    feel: face && face.value + minutes >= face.habit.target ? 'full' : 'log',
  }
}

/** Logs an amount, and remembers how to take it back. */
function add(w: Wrist, f: Face, by: number, now: number): Step {
  const { undo: _, ...wrist } = still(w)
  if (!by) return { wrist, acts: [] }
  const habit = f.habit.id
  const reached = f.habit.kind === 'build' && f.value < f.habit.target && f.value + by >= f.habit.target
  return {
    wrist: { ...wrist, undo: { habit, acts: [{ do: 'add', habit, amount: -by }], until: now + UNDO_MS } },
    acts: [{ do: 'add', habit, amount: by }],
    feel: reached ? 'full' : 'log',
  }
}

function tap(w: Wrist, scene: Scene): Step {
  const { faces, now } = scene
  const stay: Step = { wrist: w, acts: [] }
  if (w.at === COUNT) {
    const next = nextOpen(faces, scene.minute)
    return next ? { wrist: { ...still(w), at: next.habit.id }, acts: [], feel: 'tick' } : stay
  }
  if (w.at === MOOD) {
    if (w.value === undefined) return { wrist: { ...still(w), value: scene.mood ?? 4 }, acts: [], feel: 'tick' }
    return { wrist: still(w), acts: w.value === scene.mood ? [] : [{ do: 'mood', amount: w.value }], feel: 'log' }
  }
  const f = faces.find((x) => x.habit.id === w.at)
  if (!f) return stay
  const habit = f.habit.id
  if (w.value !== undefined) return add(w, f, Math.round((w.value - f.value) * 1000) / 1000, now)
  if (w.timer?.habit === habit) {
    // Pausing, or coming back to a paused timer, asks what to do with it.
    const { since: _, ...timer } = { ...w.timer, spent: elapsed(w.timer, now) }
    const minutes = minutesOf(timer, now)
    const options: Option[] = [{ id: 'resume', text: 'Go on' }, minutes ? { id: 'save', text: `Save ${minutes} min` } : { id: 'drop', text: 'Stop' }]
    return { wrist: { ...still(w), timer, options, focus: 0 }, acts: [], feel: 'tick' }
  }
  switch (tapOf(f)) {
    case 'done':
      return { wrist: still(w), acts: [{ do: 'reach', habit }], feel: 'full' }
    case 'clear':
      return { wrist: still(w), acts: [{ do: 'clear', habit }], feel: 'log' }
    case 'wake':
      return { wrist: still(w), acts: [{ do: 'rest', habit, amount: 0 }], feel: 'log' }
    case 'add':
      return add(w, f, stepOf(f), now)
    case 'set':
      return { wrist: { ...still(w), value: f.value }, acts: [], feel: 'tick' }
    case 'ask':
      return {
        wrist: {
          ...still(w),
          options: [
            { id: 'cancel', text: 'Still on track' },
            { id: 'slip', text: 'Log a slip' },
          ],
          focus: 0,
        },
        acts: [],
        feel: 'tick',
      }
    case 'timer': {
      // One timer at a time: another one that is under way gets logged first.
      const before = finish(w, scene)
      const minutes = Math.min(LONGEST, Math.max(1, Math.round(f.habit.target - f.value)))
      return { wrist: { at: habit, timer: { habit, date: scene.date, minutes, spent: 0, since: now } }, acts: before.acts, feel: 'log' }
    }
  }
}

function choose(w: Wrist, index: number, scene: Scene): Step {
  const f = scene.faces.find((x) => x.habit.id === w.at)
  const option = w.options?.[index]
  if (!f || !option) return { wrist: still(w), acts: [] }
  const habit = f.habit.id
  switch (option.id) {
    case 'set':
      return { wrist: { ...still(w), value: f.value }, acts: [], feel: 'tick' }
    case 'rest':
      return { wrist: still(w), acts: [{ do: 'rest', habit, amount: 1 }], feel: 'log' }
    case 'slip':
      return { wrist: still(w), acts: [{ do: 'add', habit, amount: 1 }], feel: 'log' }
    case 'save':
      return finish(still(w), scene)
    case 'resume':
      return { wrist: { at: w.at, timer: { ...w.timer!, since: scene.now } }, acts: [], feel: 'tick' }
    case 'drop':
      return { wrist: { at: w.at }, acts: [], feel: 'tick' }
    case 'cancel':
      return { wrist: still(w), acts: [], feel: 'tick' }
  }
}

function turn(w: Wrist, by: number, { faces }: Scene): Step {
  const dir = Math.sign(by)
  if (w.options) {
    const focus = Math.min(w.options.length - 1, Math.max(0, (w.focus ?? 0) + by))
    return { wrist: { ...w, focus }, acts: [], feel: focus === w.focus ? 'no' : 'tick' }
  }
  if (w.value !== undefined) {
    const f = faces.find((x) => x.habit.id === w.at)
    // From an odd amount the first click goes to the next round one.
    const fine = f?.habit.fine ?? 1
    const to = f ? Math.max(0, (dir > 0 ? Math.floor(w.value / fine + 1e-9) : Math.ceil(w.value / fine - 1e-9)) * fine + by * fine) : Math.min(5, Math.max(1, w.value + by))
    return { wrist: { ...w, value: to }, acts: [], feel: to === w.value ? 'no' : 'tick' }
  }
  const places = [COUNT, ...faces.map((f) => f.habit.id), MOOD]
  const from = Math.max(0, places.indexOf(w.at))
  const { undo: _, ...wrist } = still(w)
  return { wrist: { ...wrist, at: places[(((from + by) % places.length) + places.length) % places.length] }, acts: [], feel: 'tick' }
}

/** One thing the wearer did (or a moment passing), and what comes of it. */
export function step(w: Wrist, input: Input, scene: Scene): Step {
  const { faces, now } = scene
  const quiet = (wrist: Wrist, feel?: Feel): Step => ({ wrist, acts: [], ...(feel && { feel }) })

  if (w.timer?.since !== undefined && timeIsUp(w.timer, now)) {
    // Time is up: show it, unless a number is just being set somewhere else.
    // Whatever was pressed in that same moment gives way.
    return finish(w.options || w.value !== undefined ? w : { ...still(w), at: w.timer.habit }, scene)
  }
  if (typeof input === 'object') {
    if ('turn' in input) return input.turn ? turn(w, input.turn, scene) : quiet(w)
    if ('choose' in input) return choose(w, input.choose, scene)
    if (w.options || w.value !== undefined) return quiet(w)
    const { undo: _, ...wrist } = still(w)
    return quiet({ ...wrist, at: input.pick === w.at || !faces.some((f) => f.habit.id === input.pick) ? COUNT : input.pick }, 'tick')
  }
  switch (input) {
    case 'tap':
      return w.options ? choose(w, w.focus ?? 0, scene) : tap(w, scene)
    case 'hold': {
      const f = faces.find((x) => x.habit.id === w.at)
      // In the middle of something there is nothing to choose from, so it was a slow tap.
      if (!f || w.options || w.value !== undefined || w.timer?.habit === w.at) return step(w, 'tap', scene)
      const options = optionsOf(f)
      return options.length ? quiet({ ...still(w), options, focus: 0 }, 'tick') : quiet(w, 'no')
    }
    case 'back':
      return quiet(w.options || w.value !== undefined ? still(w) : { ...still(w), at: COUNT })
    case 'undo':
      return w.undo ? { wrist: { at: w.undo.habit, ...(w.timer && { timer: w.timer }) }, acts: w.undo.acts, feel: 'log' } : quiet(w)
    case 'tick': {
      if (w.undo && now >= w.undo.until) {
        const { undo: _, ...rest } = w
        return quiet(rest)
      }
      return quiet(w)
    }
  }
}

/** What the middle of the watch says. */
export interface Screen {
  title?: string
  /** A number, and what it is out of: "5" and "/8". */
  big?: string
  small?: string
  /** Instead of a number. */
  word?: string
  hint?: string
  options?: Array<{ text: string; focus: boolean }>
  undo?: true
  /** A mood to draw, 1 to 5, or 0 for one not rated yet. */
  mood?: number
  /** The day is done. */
  allDone?: true
  /** How much of the chosen piece to draw, while its number is being set or its timer runs. */
  progress?: number
}

export const MOOD_WORDS = ['', 'Rough', 'Low', 'Okay', 'Good', 'Great']

function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000))
  const two = (n: number) => String(n).padStart(2, '0')
  const h = Math.floor(s / 3600)
  return h ? `${h}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`
}

/** "Tap to add 1 glass", or just the number where the unit wouldn't fit. */
function addHint(f: Face): string {
  const by = stepOf(f)
  const much = `Tap to add ${amount(by)}`
  const full = `${much} ${unitOf(f.habit, by)}`
  return full.length <= 19 ? full : much
}

export function screenOf(w: Wrist, { faces, mood, now }: Scene): Screen {
  if (w.at === MOOD) {
    if (w.value !== undefined) return { title: 'Turn to choose', mood: w.value, word: MOOD_WORDS[w.value], hint: 'Tap to save' }
    return mood ? { title: 'Today', mood, word: MOOD_WORDS[mood], hint: 'Tap to change' } : { title: 'How is today going?', mood: 0, hint: 'Tap to rate' }
  }
  const f = faces.find((x) => x.habit.id === w.at)
  if (!f) {
    const { done, due } = countOf(faces)
    if (!faces.length) return { word: 'Free day', hint: 'Nothing due' }
    if (!due) return { word: 'Free day', hint: 'Only weekly goals' }
    if (done === due) return { allDone: true, word: 'All done' }
    return { big: String(done), small: `/${due}`, hint: 'done today' }
  }

  const { habit, value, goal, over } = f
  const title = habit.name
  const undo = w.undo?.habit === habit.id && now < w.undo.until ? ({ undo: true } as const) : {}
  const timer = w.timer?.habit === habit.id ? w.timer : undefined
  if (timer) {
    const left = { big: clock(timer.minutes * MINUTE - elapsed(timer, now)), progress: elapsed(timer, now) / (timer.minutes * MINUTE) }
    if (w.options) return { title: 'Paused', ...left, options: w.options.map((o, i) => ({ text: o.text, focus: i === w.focus })) }
    return { title, ...left, hint: timer.since === undefined ? 'Paused. Tap to go on' : 'Tap to pause' }
  }
  if (w.options) return { title, options: w.options.map((o, i) => ({ text: o.text, focus: i === w.focus })) }
  if (w.value !== undefined) {
    const progress = habit.kind === 'quit' ? (w.value > habit.target ? 0 : 1) : Math.min(1, w.value / habit.target)
    return { title: 'Turn to change', big: amount(w.value), small: `/${amount(habit.target)}`, hint: 'Tap to save', progress }
  }

  const act = tapOf(f)
  if (act === 'wake') return { title, word: 'Rest day', hint: 'Tap to end it' }
  if (act === 'ask') return { title, word: 'On track', hint: 'Tap if you slipped' }
  if (goal) return { title, big: String(goal.hits), small: `/${goal.of}`, hint: act === 'clear' ? 'Tap to undo' : 'Tap when done' }
  if (act === 'clear') return { title, word: over ? 'Slipped' : 'Done', hint: 'Tap to undo' }
  if (act === 'done') return { title, word: 'Not done', hint: 'Tap when done' }
  const hint = act === 'add' ? addHint(f) : act === 'timer' ? 'Tap to start' : 'Tap to change'
  return { title, big: amount(value), small: `/${amount(habit.target)}`, hint, ...undo }
}

/** One line for a tile, a notification or a screen reader: "5 of 8 glasses". */
export function lineOf(f: Face): string {
  const { habit, status, value, goal, over } = f
  if (status === 'skipped') return 'Rest day'
  if (goal) return `${goal.hits} of ${goal.of} this ${habit.schedule.type === 'monthly' ? 'month' : 'week'}`
  if (!isPlain(habit) && habit.target > 0) return `${amount(value)} of ${amount(habit.target)} ${unitOf(habit, habit.target)}`
  if (habit.kind === 'quit') return over ? 'Slipped' : 'On track'
  return status === 'done' ? 'Done' : 'Not done yet'
}
