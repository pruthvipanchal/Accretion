// A Day is a civil date stored as days since 1970-01-01, exactly like the
// Go engine's domain.Date. No timezones are involved once a Day exists.
export type Day = number

const MS_PER_DAY = 86_400_000
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

export function dayFromParts(year: number, month: number, day: number): Day {
  return Math.floor(Date.UTC(year, month - 1, day) / MS_PER_DAY)
}

export function parseDay(s: string): Day {
  const m = DATE_RE.exec(s)
  if (!m) throw new Error(`invalid date ${s}`)
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const day = dayFromParts(y, mo, d)
  if (formatDay(day) !== s) throw new Error(`invalid date ${s}`)
  return day
}

export function formatDay(d: Day): string {
  return new Date(d * MS_PER_DAY).toISOString().slice(0, 10)
}

/** 0 = Sunday … 6 = Saturday, like Date.getDay() and Go's time.Weekday. */
export function weekday(d: Day): number {
  return (((d % 7) + 7 + 4) % 7)
}

export function weekStartOf(d: Day, weekStart: number): Day {
  return d - ((weekday(d) - weekStart + 7) % 7)
}

export function monthStart(d: Day): Day {
  const t = new Date(d * MS_PER_DAY)
  return dayFromParts(t.getUTCFullYear(), t.getUTCMonth() + 1, 1)
}

export function nextMonthStart(d: Day): Day {
  const t = new Date(d * MS_PER_DAY)
  return dayFromParts(t.getUTCFullYear(), t.getUTCMonth() + 2, 1)
}

/** The user's local calendar day for an instant. */
export function localDay(now: Date = new Date()): Day {
  return dayFromParts(now.getFullYear(), now.getMonth() + 1, now.getDate())
}

/** Minutes since local midnight. */
export function localMinute(now: Date = new Date()): number {
  return now.getHours() * 60 + now.getMinutes()
}

export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Wed 9 Dec" */
export function shortLabel(d: Day): string {
  const t = new Date(d * MS_PER_DAY)
  return `${WEEKDAY_SHORT[t.getUTCDay()]} ${t.getUTCDate()} ${MONTH_SHORT[t.getUTCMonth()]}`
}

export function dayOfMonth(d: Day): number {
  return new Date(d * MS_PER_DAY).getUTCDate()
}

export function monthOf(d: Day): number {
  return new Date(d * MS_PER_DAY).getUTCMonth()
}
