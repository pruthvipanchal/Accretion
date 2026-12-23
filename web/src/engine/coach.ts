// Port of backend/internal/coach/rules.go: deterministic, offline insights.
import type { Analytics, HabitStats } from './analytics'
import { WEEKDAY_NAMES } from './date'
import type { Profile } from './progress'

export interface Insight {
  id: string
  kind: string
  icon: string
  title: string
  body: string
  habitId?: string
  priority: number
}

const pct = (x: number) => Math.round(x * 100)

/** A 1-5 average with one decimal, rounded the way the Go coach rounds it. */
export const rating = (x: number) => (Math.round(x * 10) / 10).toFixed(1)

export function formatHour(h: number): string {
  if (h === 0) return '12 AM'
  if (h < 12) return `${h} AM`
  if (h === 12) return '12 PM'
  return `${h - 12} PM`
}

const label = (h: HabitStats) => (h.emoji ? `${h.emoji} ${h.name}` : h.name)

export function rules(an: Analytics, profile: Profile): Insight[] {
  const out: Insight[] = []
  const active = an.habits.filter((h) => !h.archived)
  // Limits need their own words: a good "Coffee" day is one without too much
  // of it, so "days with Coffee" would say the opposite.
  const limit = new Set(an.habits.filter((h) => h.kind === 'quit').map((h) => h.id))
  if (active.length === 0) {
    return [
      {
        id: 'start',
        kind: 'getting_started',
        icon: '🌱',
        priority: 100,
        title: 'Start with one tiny habit',
        body: 'Pick something so small it feels almost silly — one push-up, one page, one minute of breathing. Accretion rewards showing up, not intensity.',
      },
    ]
  }

  const risks = active
    .filter((h) => h.today === 'pending' && h.streak.unit === 'day' && h.streak.current >= 3)
    .sort((a, b) => b.streak.current - a.streak.current)
    .slice(0, 2)
  for (const h of risks) {
    out.push({
      id: `risk-${h.id}`,
      kind: 'streak_risk',
      icon: '🔥',
      habitId: h.id,
      priority: 90 + Math.floor(Math.min(h.streak.current, 50) / 10),
      title: `Keep your ${h.streak.current}-day streak alive`,
      body: `${label(h)} is still open today. Even a two-minute version counts.`,
    })
  }

  for (const h of active) {
    const p = h.period
    if (!p || p.hits >= p.required) continue
    const left = p.end - an.today + 1
    const need = p.required - p.hits
    if (left > 0 && left <= need + 1) {
      const unit = h.schedule.type === 'monthly' ? 'this month' : 'this week'
      out.push({
        id: `period-${h.id}`,
        kind: 'period_risk',
        icon: '⏳',
        habitId: h.id,
        priority: 85,
        title: `${h.name} needs ${need} more ${unit}`,
        body: `${p.hits} of ${p.required} done with ${left} day${left === 1 ? '' : 's'} left. Block the time now so the goal doesn't slip.`,
      })
    }
  }

  let due = 0
  let done = 0
  for (const w of an.weekdays) {
    due += w.due
    done += w.done
  }
  if (due > 0) {
    const avg = done / due
    let worst = -1
    for (const w of an.weekdays) {
      if (w.due >= 6 && w.rate <= avg - 0.2 && (worst < 0 || w.rate < an.weekdays[worst].rate)) worst = w.weekday
    }
    if (worst >= 0) {
      const day = WEEKDAY_NAMES[worst]
      out.push({
        id: `weekday-${day}`,
        kind: 'weak_day',
        icon: '📅',
        priority: 60,
        title: `${day}s are your toughest day`,
        body: `You complete ${pct(an.weekdays[worst].rate)}% of habits on ${day}s versus ${pct(avg)}% overall. Plan a lighter version for ${day}s, or anchor habits to something you always do that day.`,
      })
    }
  }

  let pos = 0
  let neg = 0
  for (const c of an.correlations) {
    const limits = limit.has(c.a) || limit.has(c.b)
    if (c.phi >= 0.4 && pos === 0) {
      pos++
      out.push({
        id: `pair-${c.a}-${c.b}`,
        kind: 'pair',
        icon: '🔗',
        habitId: c.b,
        priority: 55,
        title: `${c.nameA} and ${c.nameB} rise together`,
        body: limits
          ? `On days ${c.nameA} is on track, so is ${c.nameB} ${pct(c.bGivenA)}% of the time, versus ${pct(c.bGivenNotA)}% on other days. Protect one and the other may come easier.`
          : `On days you complete ${c.nameA}, you complete ${c.nameB} ${pct(c.bGivenA)}% of the time, versus ${pct(c.bGivenNotA)}% when you don't. Stack them: do ${c.nameB} right after ${c.nameA}.`,
      })
    } else if (c.phi <= -0.4 && neg === 0) {
      neg++
      out.push({
        id: `clash-${c.a}-${c.b}`,
        kind: 'clash',
        icon: '⚖️',
        habitId: c.b,
        priority: 50,
        title: `${c.nameA} and ${c.nameB} may be competing`,
        body: limits
          ? `On days ${c.nameA} is on track, ${c.nameB} is only ${pct(c.bGivenA)}% of the time, versus ${pct(c.bGivenNotA)}% on other days. Try easing one of them for a week.`
          : `When ${c.nameA} gets done, ${c.nameB} happens only ${pct(c.bGivenA)}% of the time, versus ${pct(c.bGivenNotA)}% otherwise. Try giving them different times of day.`,
      })
    }
  }

  // How the days feel. A link between mood and a habit is a pattern in the
  // user's own ratings, so the text never claims a cause.
  const { mood } = an
  if (mood.last7Days >= 3 && mood.before7Days >= 7 && mood.before7 - mood.last7 >= 0.7) {
    // Outranks every streak nudge: a rough week is no time for pressure.
    out.push({
      id: 'mood-low',
      kind: 'mood_low',
      icon: '🫂',
      priority: 96,
      title: 'Go easy on yourself this week',
      body: `Your mood has averaged ${rating(mood.last7)} over the last 7 days, down from ${rating(mood.before7)}. Two-minute versions count, rest days protect your streaks, and talking to someone you trust can help.`,
    })
  }
  const up = mood.moodLinks.find((l) => l.lift > 0)
  if (up) {
    const quit = limit.has(up.habitId)
    out.push({
      id: `mood-up-${up.habitId}`,
      kind: 'mood_up',
      icon: '💛',
      habitId: up.habitId,
      priority: 58,
      title: quit ? `Better days when ${up.name} is on track` : `${up.name} goes with better days`,
      body: `You rate those days ${rating(up.doneAvg)} out of 5 on average, versus ${rating(up.missedAvg)} ${quit ? 'on days it slips' : 'without it'}. That's a pattern, not proof, but a good reason to protect it.`,
    })
  }
  const down = mood.moodLinks.find((l) => l.lift < 0)
  if (down) {
    const quit = limit.has(down.habitId)
    out.push({
      id: `mood-down-${down.habitId}`,
      kind: 'mood_down',
      icon: '🌧️',
      habitId: down.habitId,
      priority: 48,
      title: quit ? `Harder days when ${down.name} is on track` : `${down.name} goes with harder days`,
      body: `You rate those days ${rating(down.doneAvg)} out of 5 on average, versus ${rating(down.missedAvg)} ${quit ? 'on days it slips' : 'without it'}. ${quit ? 'Cutting back in smaller steps may feel better.' : 'A smaller version or another time of day may feel better.'}`,
    })
  }

  if (an.overall.hasPrev && Math.abs(an.overall.trend) >= 0.1) {
    if (an.overall.trend > 0) {
      out.push({
        id: 'momentum-up',
        kind: 'momentum',
        icon: '📈',
        priority: 45,
        title: 'Momentum is building',
        body: `Your completion rate rose from ${pct(an.overall.ratePrev30)}% to ${pct(an.overall.rate30)}% over the last 30 days. Keep the bar low and the streak alive.`,
      })
    } else {
      out.push({
        id: 'momentum-down',
        kind: 'momentum',
        icon: '📉',
        priority: 70,
        title: 'Consistency dipped this month',
        body: `From ${pct(an.overall.ratePrev30)}% to ${pct(an.overall.rate30)}%. Pick one keystone habit and protect it this week — never miss twice.`,
      })
    }
  }

  let timing = 0
  for (const h of active) {
    if (timing === 2 || h.peakHour < 0 || h.hasReminders) continue
    timing++
    out.push({
      id: `timing-${h.id}`,
      kind: 'timing',
      icon: '⏰',
      habitId: h.id,
      priority: 40,
      title: `${h.name} fits around ${formatHour(h.peakHour)}`,
      body: `You usually complete ${label(h)} around ${formatHour(h.peakHour)}. A reminder just before makes it automatic.`,
    })
  }

  for (const h of active) {
    if (h.ageDays >= 21 && h.rate30 >= 0 && h.rate30 < 0.4 && h.strength < 0.35) {
      out.push({
        id: `shrink-${h.id}`,
        kind: 'struggling',
        icon: '🪶',
        habitId: h.id,
        priority: 35,
        title: limit.has(h.id) ? `${h.name} needs a gentler limit` : `${h.name} needs a smaller start`,
        body: limit.has(h.id)
          ? `On track ${pct(h.rate30)}% of days this month. Set a limit you can keep most days, then tighten it a little at a time.`
          : `${pct(h.rate30)}% this month. Shrink the target or the schedule until it feels almost too easy — consistency compounds, intensity doesn't.`,
      })
    }
  }

  let best: Profile['achievements'][number] | undefined
  for (const a of profile.achievements) {
    if (a.unlocked || a.goal < 3 || a.progress / a.goal < 0.7) continue
    if (!best || a.progress / a.goal > best.progress / best.goal) best = a
  }
  if (best) {
    out.push({
      id: `milestone-${best.id}`,
      kind: 'milestone',
      icon: best.icon,
      priority: 30,
      title: `${best.goal - best.progress} to go for ${best.title}`,
      body: `${best.description}. You're at ${best.progress} of ${best.goal}.`,
    })
  }

  // An anchor has to be something you do: nothing can follow a thing you avoid.
  let strongest: HabitStats | undefined
  for (const h of active) if (h.strength >= 0.8 && !limit.has(h.id) && (!strongest || h.strength > strongest.strength)) strongest = h
  if (strongest) {
    out.push({
      id: `anchor-${strongest.id}`,
      kind: 'anchor',
      icon: '⚓',
      habitId: strongest.id,
      priority: 20,
      title: `${strongest.name} is becoming automatic`,
      body: `Strength ${pct(strongest.strength)}%. It's a great anchor: stack a new habit right after it.`,
    })
  }

  // Mood check-ins are easy to miss, so point them out once there is enough
  // history for them to be useful.
  if (mood.last30Days === 0 && active.some((h) => h.ageDays >= 14)) {
    out.push({
      id: 'mood-start',
      kind: 'mood_start',
      icon: '🙂',
      priority: 15,
      title: 'Which habits go with your good days?',
      body: 'Tap a face on Today once a day. After a couple of weeks, Insights shows which habits line up with your better days.',
    })
  }

  const open = active.filter((h) => h.today === 'pending').length
  if (open > 0) {
    out.push({
      id: 'open-today',
      kind: 'open_today',
      icon: '🪐',
      priority: 10,
      title: `${open} habit${open === 1 ? '' : 's'} still open today`,
      body: 'Every check-in is a grain of dust joining the disk. Small and consistent beats big and occasional.',
    })
  } else if (out.length === 0) {
    out.push({ id: 'all-done', kind: 'all_done', icon: '✨', priority: 10, title: 'Everything due today is done', body: 'Rest is part of the orbit. See you tomorrow.' })
  }

  // Stable sort by priority, highest first; keep the eight most important.
  return out
    .map((x, i) => [x, i] as const)
    .sort((a, b) => b[0].priority - a[0].priority || a[1] - b[1])
    .slice(0, 8)
    .map(([x]) => x)
}
