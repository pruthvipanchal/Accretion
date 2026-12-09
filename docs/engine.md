# Engine rules

The habit engine lives in `backend/internal/domain` (Go) and `web/src/engine` (TypeScript). Both must produce identical results for the golden fixtures in `spec/fixtures/engine.json`.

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

## Changing a rule

1. Change the Go engine and its hand-written tests.
2. `make fixtures` regenerates `spec/fixtures/engine.json`.
3. `cd web && npm test` shows exactly where the TypeScript port disagrees. Port the change until it passes.
