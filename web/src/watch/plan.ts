// The phone's side of the plan: everything a watch needs to show today and the
// days after it, and nothing more.
import { type Day, formatDay, monthStart, weekStartOf } from '../engine/date'
import { buildLogs, isPeriodBased, startOf, streakOf } from '../engine/evaluate'
import type { Entry, Habit, Mood } from '../engine/types'
import { byDaypart } from '../lib/day'
import { stepFor, unitLabel } from '../lib/format'
import { assignHues } from '../lib/hues'
import { iconOf } from '../lib/icons'
import { type Plan, type PlanDay, VERSION } from './protocol'

export interface Source {
  habits: readonly Habit[]
  entries: readonly Entry[]
  moods: readonly Mood[]
  today: Day
  weekStart: number
  seen: Record<string, number>
}

/** One click of the bezel: a round number, about a fifth of what a tap adds. */
const fineFor = (step: number) => [1000, 500, 250, 100, 50, 25, 10, 5].find((f) => f <= step / 4) ?? 1

export function buildPlan({ habits, entries, moods, today, weekStart, seen }: Source, made = Date.now()): Plan {
  const logs = buildLogs(entries)
  const hues = assignHues(habits)
  // From yesterday, in case the two clocks disagree about midnight.
  const since = today - 1
  const live = habits.filter((h) => !h.archivedOn || h.archivedOn >= formatDay(since))

  return {
    v: VERSION,
    made,
    weekStart,
    habits: byDaypart(live, (h) => h)
      .flatMap((g) => g.items)
      .map((h) => {
        const log = logs.get(h.id)
        const from = !isPeriodBased(h.schedule) ? since : h.schedule.type === 'monthly' ? monthStart(since) : weekStartOf(since, weekStart)
        const days: Record<string, PlanDay> = {}
        for (const [day, agg] of [...(log ?? [])].sort(([a], [b]) => a - b)) {
          if (day >= from && (agg.value || agg.skipped)) days[formatDay(day)] = { value: agg.value, ...(agg.skipped ? { rest: true as const } : {}) }
        }
        const step = stepFor(h)
        return {
          id: h.id,
          name: h.name,
          icon: iconOf(h)?.id,
          emoji: h.emoji,
          color: hues.get(h.id)!.bright,
          kind: h.kind,
          measure: h.measure,
          target: h.target,
          unit: h.measure === 'check' ? undefined : ([unitLabel(h, 1), unitLabel(h, 2)] as [string, string]),
          step,
          fine: fineFor(step),
          schedule: h.schedule,
          daypart: h.daypart,
          startDate: h.startDate,
          archivedOn: h.archivedOn,
          reminders: h.reminders?.length ? h.reminders : undefined,
          from: formatDay(from),
          run: startOf(h) < from ? streakOf(h, log, today, weekStart, { to: from - 1 }).current : 0,
          days,
        }
      }),
    moods: Object.fromEntries(moods.filter((m) => m.date >= formatDay(since)).map((m) => [m.date, m.mood])),
    seen,
  }
}
