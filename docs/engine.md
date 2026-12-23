# Engine rules

The habit engine lives in `backend/internal/domain` (Go) and `web/src/engine` (TypeScript), the coach's rules in `backend/internal/coach` and `web/src/engine/coach.ts`. Both sides must produce identical results for the golden fixtures `spec/fixtures/engine.json` and `spec/fixtures/coach.json`.

## Days

A day is a civil date stored as days since 1970-01-01. The client decides which day "today" is in the user's local timezone; the engine never converts timezones. Weekdays are numbered 0 (Sunday) to 6 (Saturday). Weeks start on Monday or Sunday per user.

## Day status

| Status | Meaning |
|---|---|
| `done` | build: day value ≥ target. quit: day value ≤ limit (for today: clean so far) |
| `partial` | build, past day, some progress below target |
| `missed` | due and not done, or limit exceeded |
| `skipped` | an intentional rest day |
| `pending` | due today and not done yet |
| `idle` | flexible (N per period) habit with no activity that day |
| `not_due` | the schedule doesn't include this day |
| `outside` | before the start date, after archiving, or in the future |

Several entries on one day are summed, which is how counted habits are logged one glass at a time.

## Streaks

- **Day-based schedules** count consecutive due days that are `done`. `missed` and `partial` reset the run; `skipped`, `not_due` and today's `pending` slot are neutral.
- **Weekly and monthly goals** count consecutive periods that met the goal. A period is neutral when it is still running, when the habit started partway through it, or when rest days cover the shortfall (hits + rest days ≥ required).

## Strength

Strength is an exponential moving average of completions, between 0 and 1. A daily habit's strength halves after 13 consecutive misses; rarer habits get proportionally longer half-lives:

```
frequency f   = expected completions per day (daily 1, 3×/week 3/7, every 4 days 1/4 …)
half-life     = 13 / √f days
day-based:    after each due day,    s = s·m + credit·(1 − m),  m = 0.5^((1/f) / half-life)
period-based: after each period,     s = s·m + met·(1 − m),     m = 0.5^(period days / half-life)
```

`credit` is partial for quantities (5 of 10 pages is 0.5). Rest days and today's open slot don't move the score.

## XP and levels

XP is derived from history (integer arithmetic only, so both engines agree exactly):

| Event | XP |
|---|---|
| Completed day | 10 |
| Streak bonus on that day | ⌊min(run, 30) / 3⌋, up to +10 |
| Weekly or monthly goal met | 20 + 5 × min(consecutive periods, 6) |
| Perfect day (at least two habits due, all done) | 25 |

Reaching level *L* takes 50·L·(L−1) XP. Titles: Stardust (1), Pebble (3), Planetesimal (5), Protoplanet (8), Moon (11), Planet (15), Gas Giant (20), Star (25), Supergiant (32), Galaxy (40), Supercluster (50).

## Analytics

All windows exclude today, which is still in progress.

- **Completion rate**: done ÷ due over the last 30 days, compared with the 30 before.
- **Weekday profile**: completion by weekday over 90 days.
- **Time of day**: hour histogram of live check-ins (backfilled entries carry no time).
- **Correlations**: for each pair of day-based habits, the phi coefficient over days both were due, with at least 14 shared days and |φ| ≥ 0.3. Reported with P(B | A) and P(B | not A).

## Mood

A check-in rates a day from 1 (rough) to 5 (great), with an optional energy rating from 1 to 5 and a note. A client keeps one per day. If two offline devices each make one, the day counts as their average, so the result doesn't depend on which synced first. Unlike the other windows, mood averages include today: a rating is complete the moment it is made.

A habit is linked to mood (and separately to energy) by comparing days it was done with days it wasn't, over the last 90 days without today. All of these must hold:

- at least 6 rated days on each side,
- a gap of at least 0.3 points,
- a gap of at least twice its standard error, so noise in a handful of days isn't reported as a pattern.

Rest days and days the habit wasn't due count on neither side. The coach words a link as a pattern, never as a cause, and only averages reach the AI coach: what someone writes in a mood note stays out of the prompt.

## Limits

A quit habit is `done` on a day its limit was kept, so "done" means the opposite of doing it. Anything written for people has to say it that way round: "on track" and "slips", not "done" and "missed". The coach fixtures cover both wordings.

## Forecast (web only)

The forecast runs the strength recurrence forwards. Kept a share *r* of the time, each future due day (or period) applies `s = s·m + r·(1 − m)`, starting from today's strength, with an open slot today as the first step. At *r* = 1 it is exactly what the engine will report once those days have happened, which a test checks. A habit counts as automatic at 80%.

## Changing a rule

1. Change the Go engine and its hand-written tests.
2. `make fixtures` regenerates both files in `spec/fixtures`.
3. `cd web && npm test` shows exactly where the TypeScript port disagrees. Port the change until it passes.
