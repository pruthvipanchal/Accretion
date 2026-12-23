// Type-to-add: turns "Read 20 pages every weekday at 9pm" into a habit.
// Each rule cuts what it understood out of the text; what is left over is
// the name. Runs on the device, so it works offline. English only.
import { formatTime } from './format'
import type { Daypart, Habit, Kind, Measure, Schedule } from '../engine/types'

export interface Draft {
  name: string
  emoji?: string
  kind: Kind
  measure: Measure
  target: number
  unit?: string
  schedule: Schedule
  daypart?: Daypart
  reminders?: string[]
  stackAfter?: string
  description?: string
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, hundred: 100,
  once: 1, twice: 2, thrice: 3, second: 2, other: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, tenth: 10,
}
const NUM = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?k?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty)`

function num(s: string): number {
  const t = s.toLowerCase().replaceAll(',', '')
  if (t in NUMBER_WORDS) return NUMBER_WORDS[t]
  return t.endsWith('k') ? Number(t.slice(0, -1)) * 1000 : Number.parseFloat(t)
}

/** Units that describe an amount, so "Read 20 pages" is named "Read". */
const UNITS =
  'pages?|chapters?|words?|lines?|lessons?|problems?|exercises?|cards?|flashcards?|glass(?:es)?|cups?|bottles?|lit(?:er|re)s?|l|ml|oz|ounces?|gallons?|steps?|km|kms|kilomet(?:er|re)s?|miles?|mi|met(?:er|re)s?|laps?|reps?|sets?|push-?\\s?ups?|pull-?\\s?ups?|sit-?\\s?ups?|squats?|burpees?|lunges?|crunches|servings?|portions?|pieces?|grams?|g|kg|calories|kcal|commits?|songs?|scales|poses?|breaths?|pomodoros?|sessions?|rounds?|games?|puzzles?'

const DAY = '(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?s?'
const DAY_KEYS = ['su', 'mo', 'tu', 'we', 'th', 'fr', 'sa']
const dayIndex = (s: string) => DAY_KEYS.indexOf(s.trim().slice(0, 2).toLowerCase())

const DAYPART_OF: Record<string, Daypart> = { morning: 'morning', afternoon: 'afternoon', evening: 'evening', night: 'evening' }

/** Words that stay in the name but still say when the habit happens. */
const HINTS: Array<[RegExp, Daypart]> = [
  [/\b(morning|breakfast|wak(?:e|ing)|sunrise|get(?:ting)? up)\b/i, 'morning'],
  [/\b(bed|bedtime|dinner|supper|evening|night|sunset|after work)\b/i, 'evening'],
  [/\b(lunch|midday|afternoon)\b/i, 'afternoon'],
]

const ICONS: Array<[RegExp, string]> = [
  [/\b(water|hydrat\w*|glass(es)?)\b/i, '💧'],
  [/\b(phone|screens?|social media|instagram|tiktok|scroll\w*)\b/i, '📵'],
  [/\b(smok\w*|cigarettes?|vap\w*|nicotine)\b/i, '🚭'],
  [/\b(alcohol|beers?|wine|drinking)\b/i, '🍷'],
  [/\b(coffees?|caffeine|espresso)\b/i, '☕'],
  [/\btea\b/i, '🍵'],
  [/\b(sugar|sweets?|candy|desserts?|chocolate|snack\w*|junk)\b/i, '🍬'],
  [/\b(read\w*|books?|novel|chapters?)\b/i, '📚'],
  [/\b(meditat\w*|mindful\w*|breath\w*)\b/i, '🧘'],
  [/\b(yoga|stretch\w*|mobility|pilates)\b/i, '🤸'],
  [/\b(runs?|running|jog\w*|marathon)\b/i, '🏃'],
  [/\b(walks?|walking|steps|hik\w*)\b/i, '🚶'],
  [/\b(gym|work ?outs?|lift\w*|weights|strength|push-?\s?ups?|pull-?\s?ups?|squats?|exercis\w*|train\w*|plank)\b/i, '🏋️'],
  [/\b(cycl\w*|bik\w*)\b/i, '🚴'],
  [/\b(swim\w*|laps)\b/i, '🏊'],
  [/\b(sleep\w*|bed|bedtime|nap)\b/i, '😴'],
  [/\b(wake|sunrise|sunlight|sunscreen)\b/i, '🌅'],
  [/\b(journal\w*|writ\w*|diary|blog)\b/i, '✍️'],
  [/\b(grat\w*|pray\w*|thank\w*)\b/i, '🙏'],
  [/\b(guitar|bass|ukulele)\b/i, '🎸'],
  [/\b(piano|keyboard|scales)\b/i, '🎹'],
  [/\b(music|sing\w*|songs?)\b/i, '🎵'],
  [/\b(draw\w*|paint\w*|sketch\w*|art)\b/i, '🎨'],
  [/\b(cod(e|ing)|program\w*|commits?|leetcode)\b/i, '💻'],
  [/\b(spanish|french|german|japanese|hindi|english|language|vocab\w*|duolingo)\b/i, '🗣️'],
  [/\b(stud(y|ying)|learn\w*|lessons?|homework|revis\w*|flashcards?)\b/i, '🎓'],
  [/\b(clean\w*|tid(y|ying)|declutter|dishes|laundry|vacuum)\b/i, '🧹'],
  [/\b(vitamins?|pills?|medic\w*|meds|supplements?)\b/i, '💊'],
  [/\b(floss|brush|teeth)\b/i, '🪥'],
  [/\b(skin ?care|moisturi\w*)\b/i, '🧴'],
  [/\b(call|phone|text|mom|mum|dad|parents|friends?|family)\b/i, '📞'],
  [/\b(dogs?|puppy)\b/i, '🐕'],
  [/\b(plants?|garden\w*)\b/i, '🌿'],
  [/\b(cook\w*|meals?|breakfast|lunch|dinner)\b/i, '🍳'],
  [/\b(vegetables?|veg|veggies|salads?|greens)\b/i, '🥗'],
  [/\b(fruits?|apples?)\b/i, '🍎'],
  [/\b(sav(e|ing)|budget\w*|money|spend\w*|expenses)\b/i, '💰'],
  [/\b(plan\w*|review|to-?do|inbox)\b/i, '🗒️'],
  [/\b(outside|nature|park)\b/i, '🌳'],
]

export const iconFor = (name: string) => ICONS.find(([re]) => re.test(name))?.[1]

const EMOJI = /\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})*(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})*)*/u

const re = (source: string) => new RegExp(source, 'i')

/** What is still unexplained. */
class Rest {
  text: string
  constructor(text: string) {
    this.text = text
  }

  /** Cuts out the first match and returns it. */
  take(pattern: RegExp): RegExpMatchArray | null {
    const m = this.text.match(pattern)
    if (m) this.text = `${this.text.slice(0, m.index)} ${this.text.slice(m.index! + m[0].length)}`.replace(/\s+/g, ' ').trim()
    return m
  }
}

export function parseHabitText(input: string, habits: readonly Habit[] = []): Draft | null {
  const rest = new Rest(input.replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim())
  const emoji = rest.take(EMOJI)?.[0]
  rest.take(/^(?:please |remind me to |i(?:'d like| want| need| would like| have) to |i(?:'ll| will| should) |try to |add )+/i)

  // Limits come first: "no more than 2 a day" must not read as "no …".
  const limit = takeLimit(rest)
  const when = takeSchedule(rest)
  const time = takeTimes(rest)
  let amount = limit?.amount ?? takeAmount(rest)
  const total = (amount?.value ?? 1) * (when.perDay ?? 1)
  if (total > 100_000 || (total <= 0 && !limit)) amount = null // out of the app's range

  const anchor = takeStack(rest, habits)
  let name = tidy(rest.text)
  const quit = !!limit || (!amount && /^(?:no|never|stop|quit|avoid|don'?t|do not|without|cut out|give up)\b|[\s-]free$/i.test(name))

  // "Max 2 coffees" counts coffees.
  if (limit && !limit.name && !limit.amount.unit && !limit.amount.minutes && /^[a-z-]+[^s]s$/i.test(name)) limit.amount.unit = name.toLowerCase()
  if (amount?.unit && !limit) name = nameWithUnit(name, amount.unit)
  if (limit) name = limit.name || (name ? `Limit ${lowerFirst(name)}` : amount?.unit ? `Limit ${amount.unit}` : '')
  if (!name) return null
  name = [...name[0].toUpperCase(), ...name.slice(1)].slice(0, 80).join('').trim()

  // What was said counts most, then the times, then what the habit is near.
  const said = when.daypart ?? time.daypart
  const near = anchor?.daypart ?? HINTS.find(([hint]) => hint.test(name))?.[1]
  const reminders = time.at.map((t) => t(said ?? near)).filter((t, i, all) => all.indexOf(t) === i).sort()
  const parts = new Set(reminders.map((t) => (t < '12:00' ? 'morning' : t < '17:00' ? 'afternoon' : 'evening') satisfies Daypart))
  const daypart = said ?? (parts.size === 1 ? [...parts][0] : near)

  const draft: Draft = { name, kind: quit ? 'quit' : 'build', measure: 'check', target: quit ? 0 : 1, schedule: when.schedule ?? { type: 'daily' } }
  const icon = emoji ?? iconFor(name) ?? (amount?.unit && iconFor(amount.unit))
  if (icon) draft.emoji = icon
  if (amount) {
    draft.measure = amount.minutes ? 'duration' : 'count'
    draft.target = total
    if (amount.minutes) draft.unit = 'min'
    else if (amount.unit && amount.unit.toLowerCase() !== name.toLowerCase()) draft.unit = amount.unit
  } else if ((when.perDay ?? 1) > 1 && !quit) {
    draft.measure = 'count'
    draft.target = when.perDay!
    draft.unit = 'times'
  }
  // A limit is kept or broken day by day, so "3 times a week" can't apply.
  if (quit && (draft.schedule.type === 'weekly' || draft.schedule.type === 'monthly')) draft.schedule = { type: 'daily' }
  if (daypart) draft.daypart = daypart
  if (reminders.length) draft.reminders = reminders.slice(0, 6)
  if (anchor) draft.stackAfter = anchor.id
  return draft
}

interface Amount {
  value: number
  unit?: string
  minutes?: boolean
}

const MINUTES = 'min(?:ute)?s?'
const HOURS = 'h(?:(?:ou)?rs?)?'

function takeMinutes(rest: Rest, before = String.raw`(?:for\s+)?`): number | null {
  let m = rest.take(re(String.raw`${before}\b(\d+)\s*${HOURS}\s*(?:and\s+)?(\d{1,2})\s*(?:m|${MINUTES})?\b`))
  if (m) return Number(m[1]) * 60 + Number(m[2])
  m = rest.take(re(String.raw`${before}\bhalf(?: an?)?[\s-]?hour\b`))
  if (m) return 30
  m = rest.take(re(String.raw`${before}\b(${NUM}|an?)[\s-]*(${HOURS}|${MINUTES})\b`))
  if (m) return (/^an?$/i.test(m[1]) ? 1 : num(m[1])) * (/^h/i.test(m[2]) ? 60 : 1)
  // "20m" is minutes, "400m" is a distance.
  m = rest.text.match(re(String.raw`${before}\b(\d+)m\b`))
  if (m && Number(m[1]) <= 120) {
    rest.take(re(String.raw`${before}\b(\d+)m\b`))
    return Number(m[1])
  }
  return null
}

function takeAmount(rest: Rest): Amount | null {
  const minutes = takeMinutes(rest)
  if (minutes) return { value: minutes, minutes: true }
  const known = rest.take(re(String.raw`\b(${NUM})[\s-]*(${UNITS})\b(?:\s+of\b)?`))
  if (known) return { value: num(known[1]), unit: known[2].toLowerCase() }
  // Any other noun stays in the name: "Send 3 thank-you notes".
  const other = rest.text.match(re(String.raw`\b(${NUM})\s+(?=[a-z])(?!(?:x|times?|days?|weeks?|months?|am|pm|and|or|to|in|on|at|for|every|each|a|the|things? i)\b)`))
  if (other && num(other[1]) > 0) {
    rest.text = `${rest.text.slice(0, other.index)}${rest.text.slice(other.index! + other[0].length)}`
    return { value: num(other[1]) }
  }
  return null
}

function takeLimit(rest: Rest): { amount: Amount; name?: string } | null {
  const words = String.raw`\b(?:no more than|not more than|at most|max(?:imum)?(?: of)?|less than|fewer than|under|up to|only)\s+`
  const named = rest.text.match(re(String.raw`\blimit\s+(.+?)\s+to\s+(?=${NUM}|an?\b|half\b)`))
  const lead = named ? String.raw`\blimit\s+.+?\s+to\s+` : words
  const minutes = takeMinutes(rest, lead)
  const name = named ? `Limit ${named[1]}` : undefined
  if (minutes) {
    rest.take(/^of\b/i)
    return { amount: { value: minutes, minutes: true }, name }
  }
  const known = rest.take(re(String.raw`${lead}(${NUM})[\s-]*(${UNITS})\b(?:\s+of\b)?`))
  if (known) return { amount: { value: num(known[1]), unit: known[2].toLowerCase() }, name }
  const other = rest.take(re(String.raw`${lead}(${NUM})\b(?!\s*(?:am|pm|:))(?:\s*(?:x|times?)\b)?`))
  return other ? { amount: { value: num(other[1]) }, name } : null
}

interface When {
  schedule?: Schedule
  daypart?: Daypart
  perDay?: number
}

/** End of a phrase, so "Weekly review" keeps its name but "Call mom weekly" loses the word. */
const ENDS = String.raw`(?=\s*(?:$|[,.;]|(?:at|for|in|on|and|after|before|@)\b))`

function takeSchedule(rest: Rest): When {
  const out: When = {}

  const part = rest.take(/\b(every|each|in the|during the|at)\s+(morning|afternoon|evening|night)s?\b/i) ?? rest.take(/\b()(morning|afternoon|evening|night)s\b/i)
  if (part) {
    out.daypart = DAYPART_OF[part[2].toLowerCase()]
    if (/^(every|each)$/i.test(part[1])) out.schedule = { type: 'daily' }
  }

  const per = String.raw`(?:a|an|per|each|every|\/)`
  const perDay = rest.take(re(String.raw`\b(?:(${NUM})\s*(?:x|×|times?)|(twice|thrice))\s*(?:${per}\s*day|daily)\b`))
  if (perDay) {
    out.perDay = num(perDay[1] ?? perDay[2])
    out.schedule = { type: 'daily' }
  }

  const often = rest.take(re(String.raw`\b(?:(${NUM})\s*(?:x|×|times?|days?|nights?|mornings?|evenings?)|(once|twice|thrice))\s*(?:${per}\s*(week|month)|(week|month)ly)\b`))
  if (often) {
    const type = (often[3] ?? often[4]).toLowerCase() === 'week' ? 'weekly' : 'monthly'
    out.schedule = { type, times: Math.max(1, Math.min(type === 'weekly' ? 7 : 31, Math.round(num(often[1] ?? often[2])))) }
    return out
  }

  const every = rest.take(re(String.raw`\b(?:every|each)\s+(other|second|third|fourth|fifth|sixth|seventh|tenth|\d+(?:st|nd|rd|th)?|two|three|four|five|six|seven|eight|nine|ten)\s+(day|week)s?\b`)) ?? rest.take(/\b(?:on\s+)?alternate (day|week)s\b/i)
  if (every) {
    const n = every[2] ? (Number.parseInt(every[1], 10) || num(every[1])) : 2
    const days = n * ((every[2] ?? every[1]).toLowerCase() === 'week' ? 7 : 1)
    out.schedule = days < 2 ? { type: 'daily' } : { type: 'interval', every: Math.min(365, days) }
    return out
  }
  if (rest.take(/\bfortnightly\b/i)) return { ...out, schedule: { type: 'interval', every: 14 } }

  if (rest.take(/\b(?:(?:every|each|on|during)\s+)?(?:the\s+)?(?:week ?days|work ?days)\b|\b(?:every|each)\s+(?:week ?day|work ?day)\b/i)) return { ...out, schedule: { type: 'weekdays', days: [1, 2, 3, 4, 5] } }
  if (rest.take(/\b(?:(?:every|each|on|at)\s+)?(?:the\s+)?weekends\b|\b(?:every|each|on the|at the)\s+weekend\b/i)) return { ...out, schedule: { type: 'weekdays', days: [0, 6] } }

  const days = takeDays(rest)
  if (days) return { ...out, schedule: { type: 'weekdays', days } }

  if (rest.take(/(?:\b(?:every(?: single)?|each|a|per)|\/)\s*day\b|\beveryday\b/i)) out.schedule = { type: 'daily' }
  else if (rest.take(re(String.raw`\bdaily${ENDS}`))) out.schedule = { type: 'daily' }
  else if (rest.take(/(?:\b(?:every|each|a|per)|\/)\s*week\b/i) ?? rest.take(re(String.raw`\bweekly${ENDS}`)) ?? rest.text.match(/^weekly\b/i)) out.schedule = { type: 'weekly', times: 1 }
  else if (rest.take(/(?:\b(?:every|each|a|per)|\/)\s*month\b/i) ?? rest.take(re(String.raw`\bmonthly${ENDS}`)) ?? rest.text.match(/^monthly\b/i)) out.schedule = { type: 'monthly', times: 1 }
  return out
}

function takeDays(rest: Rest): number[] | null {
  const short = rest.take(/\b(?:on\s+)?(mwf|tth|tuth)\b/i)
  if (short) return short[1].toLowerCase() === 'mwf' ? [1, 3, 5] : [2, 4]
  const join = String.raw`\s*(?:,\s*and\b|,|\/|&|\+|\band\b|-|–|\bto\b|\bthrough\b)\s*`
  const m = rest.text.match(re(String.raw`\b(every\s+|each\s+|on\s+)?(${DAY}(?:${join}${DAY})*)\b`))
  if (!m) return null
  const range = m[2].match(re(String.raw`^(${DAY})\s*(?:-|–|to|through)\s*(${DAY})$`))
  const names = m[2].match(re(DAY)) ? [...m[2].matchAll(new RegExp(String.raw`\b${DAY}\b`, 'gi'))].map((x) => x[0]) : []
  // One bare day name could be part of the name ("Sunday roast", "get some sun").
  const atEnd = m.index! + m[0].length === rest.text.length && /day$/i.test(m[2])
  if (!m[1] && names.length < 2 && !/days$/i.test(m[2]) && !atEnd) return null
  rest.text = `${rest.text.slice(0, m.index)} ${rest.text.slice(m.index! + m[0].length)}`.replace(/\s+/g, ' ').trim()
  if (range) {
    const [from, to] = [dayIndex(range[1]), dayIndex(range[2])]
    return Array.from({ length: ((to - from + 7) % 7) + 1 }, (_, i) => (from + i) % 7).sort((a, b) => a - b)
  }
  return [...new Set(names.map(dayIndex))].sort((a, b) => a - b)
}

/** Reads clock times. An hour without am/pm is settled once the daypart is known. */
function takeTimes(rest: Rest): { at: Array<(part?: Daypart) => string>; daypart?: Daypart } {
  const exact = String.raw`noon|midday|midnight|\d{1,2}:\d{2}\s*(?:[ap]\.?m\.?)?|\d{1,2}\s*[ap]\.?m\.?`
  const bare = String.raw`\d{1,2}(?=\s*(?:$|[,.;]|(?:for|in|on|and|after|before|every|each)\b))`
  const m = rest.take(re(String.raw`(?:\bat|@)\s*((?:${exact}|${bare})(?:\s*(?:,|and|&)\s*(?:at\s+)?(?:${exact}))*)(?![\w:])`))
  if (!m) return { at: [] }
  const at = [...m[1].matchAll(new RegExp(String.raw`(noon|midday)|(midnight)|(\d{1,2})(?::(\d{2}))?\s*(?:([ap])\.?m)?`, 'gi'))].map((t) => (part?: Daypart) => {
    if (t[1]) return '12:00'
    if (t[2]) return '00:00'
    let hour = Number(t[3])
    const half = t[5]?.toLowerCase()
    if (half) hour = (hour % 12) + (half === 'p' ? 12 : 0)
    else if (!t[4] && hour <= 12) {
      const pm = part === 'evening' || part === 'afternoon' || (!part && (hour < 6 || hour === 12))
      if (pm && hour < 12) hour += 12
    }
    return `${String(Math.min(23, hour)).padStart(2, '0')}:${t[4] && Number(t[4]) < 60 ? t[4] : '00'}`
  })
  return { at }
}

const FILLER = new Set(['my', 'the', 'a', 'an', 'i', 'of', 'to', 'and', 'for', 'in', 'on', 'do', 'have', 'finish', 'daily'])
const significant = (s: string) => (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !FILLER.has(w))
const sameWord = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b.slice(0, -1)) || b.startsWith(a.slice(0, -1))))

/** "after coffee" stacks on an existing habit; without one it stays in the name. */
function takeStack(rest: Rest, habits: readonly Habit[]): Habit | undefined {
  const lead = rest.text.match(/^(?:right )?after\s+([^,]+),\s*(.+)$/i)
  const tail = rest.text.match(/^(.*?)[,\s]+(?:right )?after\s+(.+)$/i)
  const m = lead ? { what: lead[2], anchor: lead[1] } : tail ? { what: tail[1], anchor: tail[2] } : null
  if (!m) return undefined
  const words = significant(m.anchor)
  const anchor = words.length ? habits.find((h) => {
    const name = significant(h.name)
    const [few, many] = words.length <= name.length ? [words, name] : [name, words]
    return few.length > 0 && few.every((w) => many.some((x) => sameWord(w, x)))
  }) : undefined
  if (anchor) rest.text = m.what
  else if (lead) rest.text = `${m.what} after ${m.anchor}`
  return anchor
}

function tidy(s: string): string {
  let out = s
  let before
  do {
    before = out
    out = out
      .replace(/^(?:(?:and|or|for|of|to|then)\b|[\s,.;:&–-])+/i, '')
      .replace(/(?:\s+(?:and|or|for|of|to|then|the)|[\s,.;:&–-])+$/i, '')
      .replace(/\s+([,.;:])/g, '$1')
  } while (out !== before)
  return out
}

const lowerFirst = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s)

/** "50 push-ups" and "Take 2 pills" need their unit back to make sense as a name. */
function nameWithUnit(name: string, unit: string): string {
  if (!name || /^(do|complete|get|get in|hit)$/i.test(name)) return unit
  if (/^drink$/i.test(name) && /^(glass|cup|bottle|lit|l$|ml|oz|ounce|gallon)/i.test(unit)) return `${name} water`
  if (/^(take|eat|have|play|learn|solve|finish|make|practi[cs]e|hold)$/i.test(name)) return `${name} ${unit}`
  return name
}

/** "21:00" as "9:00 PM". */
export function timeLabel(t: string): string {
  const [h, m] = t.split(':').map(Number)
  return formatTime(h * 60 + m)
}
