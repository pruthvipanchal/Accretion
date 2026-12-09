package domain

import "math"

// DayAgg is the aggregate of all entries for one habit on one day.
type DayAgg struct {
	Value   float64 `json:"value"`
	Skipped bool    `json:"skipped"`
	Count   int     `json:"count"`
}

// HabitLog maps a day to the aggregated entries for one habit.
type HabitLog map[Date]DayAgg

// BuildLogs groups entries by habit and day.
func BuildLogs(entries []Entry) map[string]HabitLog {
	logs := map[string]HabitLog{}
	for _, e := range entries {
		l := logs[e.HabitID]
		if l == nil {
			l = HabitLog{}
			logs[e.HabitID] = l
		}
		a := l[e.Date]
		a.Value += e.Value
		a.Skipped = a.Skipped || e.Skipped
		a.Count++
		l[e.Date] = a
	}
	return logs
}

// DayStatus is the outcome of a habit on one day.
type DayStatus string

const (
	StatusDone    DayStatus = "done"    // target met (build) or limit respected (quit)
	StatusPartial DayStatus = "partial" // some progress on a past day, below target
	StatusMissed  DayStatus = "missed"  // due and not done (or limit exceeded)
	StatusSkipped DayStatus = "skipped" // intentional rest day: neutral for streaks
	StatusPending DayStatus = "pending" // due today and not done yet
	StatusIdle    DayStatus = "idle"    // flexible (N per period) habit with no activity that day
	StatusNotDue  DayStatus = "not_due" // day-based schedule does not include this day
	StatusOutside DayStatus = "outside" // before start, after archive, or in the future
)

// StatusOn evaluates habit h on day d given the habit's log.
func (h Habit) StatusOn(d, today Date, log HabitLog) DayStatus {
	if d < h.StartDate || d > h.LastDay(today) {
		return StatusOutside
	}
	agg := log[d]
	if h.Schedule.PeriodBased() {
		switch {
		case agg.Value >= h.Target:
			return StatusDone
		case agg.Skipped:
			return StatusSkipped
		case d == today:
			return StatusPending
		default:
			return StatusIdle
		}
	}
	if !h.Schedule.IsDue(d, h.StartDate) {
		return StatusNotDue
	}
	if h.Kind == KindQuit {
		if agg.Value <= h.Target {
			return StatusDone // for today this means "clean so far"
		}
		if agg.Skipped {
			return StatusSkipped
		}
		return StatusMissed
	}
	switch {
	case agg.Value >= h.Target:
		return StatusDone
	case agg.Skipped:
		return StatusSkipped
	case d == today:
		return StatusPending
	case agg.Value > 0:
		return StatusPartial
	default:
		return StatusMissed
	}
}

// Credit is the 0..1 completion value of a day, with partial credit for
// quantitative build habits.
func (h Habit) Credit(agg DayAgg) float64 {
	if h.Kind == KindQuit {
		if agg.Value <= h.Target {
			return 1
		}
		return 0
	}
	if h.Target <= 0 {
		return 1
	}
	return math.Min(1, agg.Value/h.Target)
}

// StreakUnit is the unit a streak is counted in.
type StreakUnit string

const (
	UnitDay   StreakUnit = "day"
	UnitWeek  StreakUnit = "week"
	UnitMonth StreakUnit = "month"
)

// Streak holds current and best runs of successful days or periods.
type Streak struct {
	Current int        `json:"current"`
	Longest int        `json:"longest"`
	Unit    StreakUnit `json:"unit"`
}

// Period is one evaluation window of a weekly or monthly habit.
type Period struct {
	Start    Date `json:"start"`
	End      Date `json:"end"` // inclusive
	Hits     int  `json:"hits"`
	Skips    int  `json:"skips"`
	Required int  `json:"required"`
	// Complete is true once the period has fully elapsed.
	Complete bool `json:"complete"`
	// Partial is true for the first period when the habit started mid-period.
	Partial bool `json:"partial"`
}

// Met reports whether the period's goal was reached.
func (p Period) Met() bool { return p.Hits >= p.Required }

// Excused reports whether an unmet period should be neutral: still running,
// started part-way through, or covered by rest days.
func (p Period) Excused() bool {
	return !p.Complete || p.Partial || p.Hits+p.Skips >= p.Required
}

// Periods splits a weekly or monthly habit's life into evaluation windows.
func (h Habit) Periods(log HabitLog, today Date, weekStart int) []Period {
	if !h.Schedule.PeriodBased() {
		return nil
	}
	last := h.LastDay(today)
	if last < h.StartDate {
		return nil
	}
	var out []Period
	start := h.periodStart(h.StartDate, weekStart)
	for start <= last {
		next := h.nextPeriodStart(start)
		p := Period{
			Start:    start,
			End:      next - 1,
			Required: h.Schedule.Times,
			// A period cut short by archiving never counts as a failure.
			Complete: next-1 < today && next-1 <= last,
			Partial:  start < h.StartDate,
		}
		from, to := MaxDate(start, h.StartDate), MinDate(next-1, last)
		for d := from; d <= to; d++ {
			switch h.StatusOn(d, today, log) {
			case StatusDone:
				p.Hits++
			case StatusSkipped:
				p.Skips++
			}
		}
		out = append(out, p)
		start = next
	}
	return out
}

func (h Habit) periodStart(d Date, weekStart int) Date {
	if h.Schedule.Type == ScheduleMonthly {
		return d.MonthStart()
	}
	return WeekStartOf(d, weekStart)
}

func (h Habit) nextPeriodStart(start Date) Date {
	if h.Schedule.Type == ScheduleMonthly {
		return start.NextMonthStart()
	}
	return start + 7
}

// StreakOf computes current and longest streaks. Day-based habits count due
// days; rest days and today's still-open slot never break a streak. Weekly
// and monthly habits count consecutive periods that met their goal.
func (h Habit) StreakOf(log HabitLog, today Date, weekStart int) Streak {
	if h.Schedule.PeriodBased() {
		unit := UnitWeek
		if h.Schedule.Type == ScheduleMonthly {
			unit = UnitMonth
		}
		run, longest := 0, 0
		for _, p := range h.Periods(log, today, weekStart) {
			switch {
			case p.Met():
				run++
				longest = max(longest, run)
			case p.Excused():
			default:
				run = 0
			}
		}
		return Streak{Current: run, Longest: longest, Unit: unit}
	}
	run, longest := 0, 0
	for d, last := h.StartDate, h.LastDay(today); d <= last; d++ {
		switch h.StatusOn(d, today, log) {
		case StatusDone:
			run++
			longest = max(longest, run)
		case StatusMissed, StatusPartial:
			run = 0
		}
	}
	return Streak{Current: run, Longest: longest, Unit: UnitDay}
}

// ScorePoint is one sample of a habit's strength over time.
type ScorePoint struct {
	Date  Date    `json:"date"`
	Score float64 `json:"score"`
}

// halfLifeDays is how long it takes an abandoned daily habit to lose half
// its strength. Rarer habits get proportionally longer half-lives
// (13/sqrt(frequency)), in the spirit of Loop Habit Tracker's score.
func halfLifeDays(freq float64) float64 { return 13 / math.Sqrt(freq) }

// StrengthSeries returns the habit-strength score (0..1) after each
// evaluated due day or period. Strength is an exponential moving average of
// completions: it grows with consistency, decays slowly on misses, and is
// unaffected by rest days and today's still-open slot.
func (h Habit) StrengthSeries(log HabitLog, today Date, weekStart int) []ScorePoint {
	freq := h.Schedule.Frequency()
	if freq <= 0 {
		return nil
	}
	half := halfLifeDays(freq)
	score := 0.0
	var out []ScorePoint
	if h.Schedule.PeriodBased() {
		for _, p := range h.Periods(log, today, weekStart) {
			var v float64
			switch {
			case p.Met():
				v = 1
			case p.Excused():
				continue
			default:
				v = float64(p.Hits) / float64(p.Required)
			}
			m := math.Pow(0.5, float64(p.End-p.Start+1)/half)
			score = score*m + v*(1-m)
			out = append(out, ScorePoint{Date: MinDate(p.End, today), Score: score})
		}
		return out
	}
	m := math.Pow(0.5, (1/freq)/half)
	for d, last := h.StartDate, h.LastDay(today); d <= last; d++ {
		switch h.StatusOn(d, today, log) {
		case StatusDone, StatusMissed, StatusPartial:
			v := h.Credit(log[d])
			score = score*m + v*(1-m)
			out = append(out, ScorePoint{Date: d, Score: score})
		}
	}
	return out
}

// Strength returns the latest strength score (0..1).
func (h Habit) Strength(log HabitLog, today Date, weekStart int) float64 {
	s := h.StrengthSeries(log, today, weekStart)
	if len(s) == 0 {
		return 0
	}
	return s[len(s)-1].Score
}
