package domain

import (
	"math"
	"sort"
)

// Analytics is the bundle behind the Insights screen and the AI coach.
type Analytics struct {
	Today        Date          `json:"today"`
	Overall      Overall       `json:"overall"`
	Heatmap      []HeatCell    `json:"heatmap"`
	Weekdays     []WeekdayStat `json:"weekdays"`
	Hours        []int         `json:"hours"`
	Habits       []HabitStats  `json:"habits"`
	Correlations []Correlation `json:"correlations"`
	Mood         MoodStats     `json:"mood"`
}

// Overall summarises consistency across every habit.
type Overall struct {
	Rate30       float64 `json:"rate30"`     // completion rate, last 30 days (today excluded)
	RatePrev30   float64 `json:"ratePrev30"` // the 30 days before that
	Trend        float64 `json:"trend"`      // Rate30 - RatePrev30
	HasPrev      bool    `json:"hasPrev"`
	ActiveHabits int     `json:"activeHabits"`
	DueToday     int     `json:"dueToday"`
	DoneToday    int     `json:"doneToday"`
}

// HeatCell is one day of the year-long consistency heatmap.
type HeatCell struct {
	Date  Date    `json:"date"`
	Due   int     `json:"due"`
	Done  float64 `json:"done"`
	Ratio float64 `json:"ratio"`
}

// WeekdayStat is completion on one day of the week (last 90 days).
type WeekdayStat struct {
	Weekday int     `json:"weekday"`
	Due     int     `json:"due"`
	Done    int     `json:"done"`
	Rate    float64 `json:"rate"`
}

// PeriodProgress is the running tally of a weekly or monthly habit.
type PeriodProgress struct {
	Start    Date `json:"start"`
	End      Date `json:"end"`
	Hits     int  `json:"hits"`
	Required int  `json:"required"`
}

// HabitStats is the per-habit analytics row.
type HabitStats struct {
	ID           string          `json:"id"`
	Name         string          `json:"name"`
	Emoji        string          `json:"emoji,omitempty"`
	Kind         Kind            `json:"kind"`
	Schedule     Schedule        `json:"schedule"`
	Today        DayStatus       `json:"today"`
	Streak       Streak          `json:"streak"`
	Strength     float64         `json:"strength"`
	Rate30       float64         `json:"rate30"` // -1 when there is no evaluable history yet
	TotalDone    int             `json:"totalDone"`
	BestWeekday  int             `json:"bestWeekday"`  // -1 when there is not enough data
	WorstWeekday int             `json:"worstWeekday"` // -1 when there is not enough data
	PeakHour     int             `json:"peakHour"`     // -1 when there is not enough data
	AgeDays      int             `json:"ageDays"`
	HasReminders bool            `json:"hasReminders"`
	Archived     bool            `json:"archived"`
	Period       *PeriodProgress `json:"period,omitempty"`
}

// Correlation describes how two habits move together day to day.
type Correlation struct {
	A          string  `json:"a"`
	B          string  `json:"b"`
	NameA      string  `json:"nameA"`
	NameB      string  `json:"nameB"`
	Days       int     `json:"days"`
	Phi        float64 `json:"phi"`        // -1..1 association strength
	BGivenA    float64 `json:"bGivenA"`    // P(B done | A done)
	BGivenNotA float64 `json:"bGivenNotA"` // P(B done | A not done)
}

const (
	analyticsWindow   = 90
	minCorrelationN   = 14
	minCorrelationPhi = 0.3
	maxCorrelations   = 6
)

// ComputeAnalytics derives every insight metric from habits, entries and
// mood check-ins.
func ComputeAnalytics(habits []Habit, entries []Entry, moods []Mood, today Date, weekStart int) Analytics {
	logs := BuildLogs(entries)
	a := Analytics{Today: today, Weekdays: make([]WeekdayStat, 7), Hours: make([]int, 24)}
	for i := range a.Weekdays {
		a.Weekdays[i].Weekday = i
	}

	// Overall rates and today's tally.
	var done30, due30, donePrev, duePrev float64
	for _, h := range habits {
		log := logs[h.ID]
		if !isArchived(h, today) {
			a.Overall.ActiveHabits++
			switch h.StatusOn(today, today, log) {
			case StatusDone:
				a.Overall.DueToday++
				a.Overall.DoneToday++
			case StatusPending:
				a.Overall.DueToday++
			}
		}
		d1, n1 := h.rateBetween(log, today-30, today-1, today, weekStart)
		d2, n2 := h.rateBetween(log, today-60, today-31, today, weekStart)
		done30, due30, donePrev, duePrev = done30+d1, due30+n1, donePrev+d2, duePrev+n2
	}
	a.Overall.Rate30 = ratio(done30, due30)
	a.Overall.RatePrev30 = ratio(donePrev, duePrev)
	a.Overall.HasPrev = duePrev > 0
	if a.Overall.HasPrev && due30 > 0 {
		a.Overall.Trend = a.Overall.Rate30 - a.Overall.RatePrev30
	}

	// Heatmap for up to a year.
	first := today + 1
	for _, h := range habits {
		first = MinDate(first, h.StartDate)
	}
	from := MaxDate(first, today-364)
	for d := from; d <= today; d++ {
		cell := HeatCell{Date: d}
		for _, h := range habits {
			log := logs[h.ID]
			st := h.StatusOn(d, today, log)
			switch {
			case h.Schedule.PeriodBased():
				// Flexible habits only light up the days they were done.
				if st == StatusDone {
					cell.Due++
					cell.Done++
				}
			case st == StatusDone || st == StatusMissed || st == StatusPartial || st == StatusPending:
				cell.Due++
				cell.Done += h.Credit(log[d])
			}
		}
		cell.Ratio = ratio(cell.Done, float64(cell.Due))
		a.Heatmap = append(a.Heatmap, cell)
	}

	// Weekday profile over the last 90 days (today excluded).
	windowStart := today - analyticsWindow
	for _, h := range habits {
		if h.Schedule.PeriodBased() {
			continue
		}
		log := logs[h.ID]
		for d := MaxDate(windowStart, h.StartDate); d < today; d++ {
			switch h.StatusOn(d, today, log) {
			case StatusDone:
				a.Weekdays[d.Weekday()].Due++
				a.Weekdays[d.Weekday()].Done++
			case StatusMissed, StatusPartial:
				a.Weekdays[d.Weekday()].Due++
			}
		}
	}
	for i := range a.Weekdays {
		a.Weekdays[i].Rate = ratio(float64(a.Weekdays[i].Done), float64(a.Weekdays[i].Due))
	}

	// Time-of-day histogram from live check-ins.
	habitHours := map[string][]int{}
	byID := map[string]Habit{}
	for _, h := range habits {
		byID[h.ID] = h
	}
	for _, e := range entries {
		h, ok := byID[e.HabitID]
		if !ok || h.Kind != KindBuild || e.TimeOfDay == nil || e.Skipped || e.Value <= 0 || e.Date < windowStart || e.Date > today {
			continue
		}
		hour := *e.TimeOfDay / 60
		a.Hours[hour]++
		if habitHours[e.HabitID] == nil {
			habitHours[e.HabitID] = make([]int, 24)
		}
		habitHours[e.HabitID][hour]++
	}

	// Per-habit rows.
	for _, h := range habits {
		log := logs[h.ID]
		done, due := h.rateBetween(log, today-30, today-1, today, weekStart)
		row := HabitStats{
			ID:           h.ID,
			Name:         h.Name,
			Emoji:        h.Emoji,
			Kind:         h.Kind,
			Schedule:     h.Schedule,
			Today:        h.StatusOn(today, today, log),
			Streak:       h.StreakOf(log, today, weekStart),
			Strength:     h.Strength(log, today, weekStart),
			Rate30:       -1,
			BestWeekday:  -1,
			WorstWeekday: -1,
			PeakHour:     peakHour(habitHours[h.ID]),
			AgeDays:      max(0, int(today-h.StartDate)),
			HasReminders: len(h.Reminders) > 0,
			Archived:     isArchived(h, today),
		}
		if due > 0 {
			row.Rate30 = done / due
		}
		for d, last := h.StartDate, h.LastDay(today); d <= last; d++ {
			if h.StatusOn(d, today, log) == StatusDone && !(h.Kind == KindQuit && d == today) {
				row.TotalDone++
			}
		}
		if h.Schedule.PeriodBased() {
			if ps := h.Periods(log, today, weekStart); len(ps) > 0 {
				p := ps[len(ps)-1]
				row.Period = &PeriodProgress{Start: p.Start, End: p.End, Hits: p.Hits, Required: p.Required}
			}
		} else {
			row.BestWeekday, row.WorstWeekday = h.weekdayExtremes(log, windowStart, today)
		}
		a.Habits = append(a.Habits, row)
	}

	a.Correlations = correlations(habits, logs, windowStart, today)
	a.Mood = ComputeMood(habits, logs, moods, today)
	return a
}

func isArchived(h Habit, today Date) bool { return h.ArchivedOn != nil && *h.ArchivedOn < today }

func ratio(done, due float64) float64 {
	if due <= 0 {
		return 0
	}
	return done / due
}

// rateBetween returns (done, due) units in [from, to]: due days for
// day-based habits, completed periods for weekly/monthly ones.
func (h Habit) rateBetween(log HabitLog, from, to, today Date, weekStart int) (float64, float64) {
	var done, due float64
	if h.Schedule.PeriodBased() {
		for _, p := range h.Periods(log, today, weekStart) {
			if p.End < from || p.End > to || !p.Complete {
				continue
			}
			switch {
			case p.Met():
				done++
				due++
			case p.Excused():
			default:
				due++
			}
		}
		return done, due
	}
	for d := MaxDate(from, h.StartDate); d <= MinDate(to, h.LastDay(today)); d++ {
		switch h.StatusOn(d, today, log) {
		case StatusDone:
			done++
			due++
		case StatusMissed, StatusPartial:
			due++
		}
	}
	return done, due
}

// weekdayExtremes returns the best and worst weekday by completion rate,
// considering only weekdays with at least three due days.
func (h Habit) weekdayExtremes(log HabitLog, from, today Date) (int, int) {
	var done, due [7]int
	for d := MaxDate(from, h.StartDate); d < MinDate(today, h.LastDay(today)+1); d++ {
		switch h.StatusOn(d, today, log) {
		case StatusDone:
			done[d.Weekday()]++
			due[d.Weekday()]++
		case StatusMissed, StatusPartial:
			due[d.Weekday()]++
		}
	}
	best, worst := -1, -1
	bestRate, worstRate := -1.0, 2.0
	for wd := 0; wd < 7; wd++ {
		if due[wd] < 3 {
			continue
		}
		r := float64(done[wd]) / float64(due[wd])
		if r > bestRate {
			best, bestRate = wd, r
		}
		if r < worstRate {
			worst, worstRate = wd, r
		}
	}
	if best == worst {
		return best, -1
	}
	return best, worst
}

func peakHour(hours []int) int {
	best, count := -1, 0
	for h, n := range hours {
		if n > count {
			best, count = h, n
		}
	}
	if count < 3 {
		return -1
	}
	return best
}

func correlations(habits []Habit, logs map[string]HabitLog, from, today Date) []Correlation {
	type series struct {
		h    Habit
		days map[Date]bool // evaluated day → done?
	}
	var all []series
	for _, h := range habits {
		if h.Schedule.PeriodBased() || isArchived(h, today) {
			continue
		}
		s := series{h: h, days: map[Date]bool{}}
		for d := MaxDate(from, h.StartDate); d < today; d++ {
			switch h.StatusOn(d, today, logs[h.ID]) {
			case StatusDone:
				s.days[d] = true
			case StatusMissed, StatusPartial:
				s.days[d] = false
			}
		}
		all = append(all, s)
	}
	var out []Correlation
	for i := 0; i < len(all); i++ {
		for j := i + 1; j < len(all); j++ {
			var n11, n10, n01, n00 float64
			for d, a := range all[i].days {
				b, ok := all[j].days[d]
				if !ok {
					continue
				}
				switch {
				case a && b:
					n11++
				case a && !b:
					n10++
				case !a && b:
					n01++
				default:
					n00++
				}
			}
			n := n11 + n10 + n01 + n00
			if n < minCorrelationN {
				continue
			}
			den := math.Sqrt((n11 + n10) * (n01 + n00) * (n11 + n01) * (n10 + n00))
			if den == 0 {
				continue
			}
			phi := (n11*n00 - n10*n01) / den
			if math.Abs(phi) < minCorrelationPhi {
				continue
			}
			out = append(out, Correlation{
				A:          all[i].h.ID,
				B:          all[j].h.ID,
				NameA:      all[i].h.Name,
				NameB:      all[j].h.Name,
				Days:       int(n),
				Phi:        phi,
				BGivenA:    ratio(n11, n11+n10),
				BGivenNotA: ratio(n01, n01+n00),
			})
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if ai, aj := math.Abs(out[i].Phi), math.Abs(out[j].Phi); ai != aj {
			return ai > aj
		}
		if out[i].A != out[j].A {
			return out[i].A < out[j].A
		}
		return out[i].B < out[j].B
	})
	if len(out) > maxCorrelations {
		out = out[:maxCorrelations]
	}
	return out
}
