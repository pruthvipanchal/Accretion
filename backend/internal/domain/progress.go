package domain

import "math"

// XP rules. XP is derived from history rather than stored as events, so it
// cannot be farmed by toggling a check-in on and off, and the offline client
// can compute exactly the same number (integer arithmetic only).
const (
	XPPerCheckin    = 10 // each completed day
	XPStreakCap     = 30 // streak bonus = min(run, cap) / 3 → up to +10 per day
	XPPerfectDay    = 25 // every due habit done (at least two due)
	XPPeriodBase    = 20 // weekly/monthly goal met …
	XPPeriodStep    = 5  // … plus 5 per consecutive period …
	XPPeriodStepCap = 6  // … up to 6 steps
)

// XP is a breakdown of experience points.
type XP struct {
	Total       int `json:"total"`
	Checkins    int `json:"checkins"`
	Streaks     int `json:"streaks"`
	Periods     int `json:"periods"`
	PerfectDays int `json:"perfectDays"`
}

// ComputeXP derives total XP from the full history.
func ComputeXP(habits []Habit, logs map[string]HabitLog, today Date, weekStart int) XP {
	var xp XP
	for _, h := range habits {
		log := logs[h.ID]
		last := h.LastDay(today)
		if h.Schedule.PeriodBased() {
			for d := h.StartDate; d <= last; d++ {
				if h.StatusOn(d, today, log) == StatusDone {
					xp.Checkins += XPPerCheckin
				}
			}
			run := 0
			for _, p := range h.Periods(log, today, weekStart) {
				switch {
				case p.Met():
					run++
					xp.Periods += XPPeriodBase + XPPeriodStep*min(run, XPPeriodStepCap)
				case p.Excused():
				default:
					run = 0
				}
			}
			continue
		}
		run := 0
		for d := h.StartDate; d <= last; d++ {
			switch h.StatusOn(d, today, log) {
			case StatusDone:
				run++
				xp.Checkins += XPPerCheckin
				xp.Streaks += min(run, XPStreakCap) / 3
			case StatusMissed, StatusPartial:
				run = 0
			}
		}
	}
	xp.PerfectDays = XPPerfectDay * len(PerfectDays(habits, logs, today))
	xp.Total = xp.Checkins + xp.Streaks + xp.Periods + xp.PerfectDays
	return xp
}

// PerfectDays lists the days (up to today) on which at least two day-based
// habits were due and every one of them was done. Rest days are ignored;
// today counts as soon as everything due is done.
func PerfectDays(habits []Habit, logs map[string]HabitLog, today Date) []Date {
	var dayBased []Habit
	first := today + 1
	for _, h := range habits {
		if !h.Schedule.PeriodBased() {
			dayBased = append(dayBased, h)
			first = MinDate(first, h.StartDate)
		}
	}
	var out []Date
	for d := first; d <= today; d++ {
		due, ok := 0, true
		for _, h := range dayBased {
			switch h.StatusOn(d, today, logs[h.ID]) {
			case StatusDone:
				due++
			case StatusMissed, StatusPartial, StatusPending:
				due++
				ok = false
			}
			if !ok {
				break
			}
		}
		if ok && due >= 2 {
			out = append(out, d)
		}
	}
	return out
}

// Level is a position on the cosmic progression ladder.
type Level struct {
	Level    int     `json:"level"`
	Title    string  `json:"title"`
	XP       int     `json:"xp"`
	FloorXP  int     `json:"floorXp"` // XP at which this level began
	NextXP   int     `json:"nextXp"`  // XP at which the next level begins
	Progress float64 `json:"progress"`
}

// XPForLevel is the cumulative XP needed to reach level l (l >= 1).
func XPForLevel(l int) int { return 50 * l * (l - 1) }

// LevelTitles are the accretion stages, from dust to superclusters.
var LevelTitles = []struct {
	From  int
	Title string
}{
	{1, "Newcomer"},
	{3, "Starter"},
	{5, "Regular"},
	{8, "Steady"},
	{11, "Committed"},
	{15, "Consistent"},
	{20, "Dedicated"},
	{25, "Expert"},
	{32, "Master"},
	{40, "Champion"},
	{50, "Legend"},
}

// LevelFor converts total XP into a level.
func LevelFor(xp int) Level {
	if xp < 0 {
		xp = 0
	}
	l := 1
	for XPForLevel(l+1) <= xp {
		l++
	}
	title := LevelTitles[0].Title
	for _, t := range LevelTitles {
		if l >= t.From {
			title = t.Title
		}
	}
	floor, next := XPForLevel(l), XPForLevel(l+1)
	return Level{
		Level:    l,
		Title:    title,
		XP:       xp,
		FloorXP:  floor,
		NextXP:   next,
		Progress: float64(xp-floor) / float64(next-floor),
	}
}

// Stats are lifetime aggregates used for achievements and the profile.
type Stats struct {
	TotalCheckins     int     `json:"totalCheckins"`
	LongestStreak     int     `json:"longestStreak"` // best day-streak on any habit
	ActiveHabits      int     `json:"activeHabits"`
	PerfectDays       int     `json:"perfectDays"`
	LongestPerfectRun int     `json:"longestPerfectRun"`
	BestStrength      float64 `json:"bestStrength"`
}

// ComputeStats derives lifetime aggregates.
func ComputeStats(habits []Habit, logs map[string]HabitLog, today Date, weekStart int) Stats {
	var s Stats
	for _, h := range habits {
		log := logs[h.ID]
		if h.ArchivedOn == nil || *h.ArchivedOn >= today {
			s.ActiveHabits++
		}
		for d, last := h.StartDate, h.LastDay(today); d <= last; d++ {
			// A quit habit's "clean so far" today is not a finished check-in yet.
			if h.StatusOn(d, today, log) == StatusDone && !(h.Kind == KindQuit && d == today) {
				s.TotalCheckins++
			}
		}
		if st := h.StreakOf(log, today, weekStart); st.Unit == UnitDay {
			s.LongestStreak = max(s.LongestStreak, st.Longest)
		}
		s.BestStrength = math.Max(s.BestStrength, h.Strength(log, today, weekStart))
	}
	perfect := PerfectDays(habits, logs, today)
	s.PerfectDays = len(perfect)
	run := 0
	for i, d := range perfect {
		if i > 0 && perfect[i-1] == d-1 {
			run++
		} else {
			run = 1
		}
		s.LongestPerfectRun = max(s.LongestPerfectRun, run)
	}
	return s
}

// Achievement is a milestone badge with progress toward it.
type Achievement struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	Description string `json:"description"`
	Icon        string `json:"icon"`
	Goal        int    `json:"goal"`
	Progress    int    `json:"progress"`
	Unlocked    bool   `json:"unlocked"`
}

type achievementDef struct {
	id, title, desc, icon string
	goal                  int
	value                 func(Stats) int
}

var achievementDefs = []achievementDef{
	{"first-light", "First check-in", "Log a habit for the first time", "🌟", 1, func(s Stats) int { return s.TotalCheckins }},
	{"ignition", "3 days in a row", "Keep any habit for 3 days", "🔥", 3, func(s Stats) int { return s.LongestStreak }},
	{"full-orbit", "7 days in a row", "Keep any habit for a week", "🪐", 7, func(s Stats) int { return s.LongestStreak }},
	{"lunar-cycle", "30 days in a row", "Keep any habit for a month", "🌕", 30, func(s Stats) int { return s.LongestStreak }},
	{"perihelion", "100 days in a row", "Keep any habit for 100 days", "☀️", 100, func(s Stats) int { return s.LongestStreak }},
	{"solar-year", "365 days in a row", "Keep any habit for a whole year", "🌍", 365, func(s Stats) int { return s.LongestStreak }},
	{"constellation", "Five habits", "Track 5 habits at once", "✨", 5, func(s Stats) int { return s.ActiveHabits }},
	{"alignment", "Perfect day", "Do everything due in one day", "🎯", 1, func(s Stats) int { return s.PerfectDays }},
	{"syzygy", "Perfect week", "Have 7 perfect days in a row", "🌌", 7, func(s Stats) int { return s.LongestPerfectRun }},
	{"accretion-disk", "100 check-ins", "Log habits 100 times", "💫", 100, func(s Stats) int { return s.TotalCheckins }},
	{"critical-mass", "Strong habit", "Get one habit to 80% strength", "⚛️", 80, func(s Stats) int { return int(math.Round(s.BestStrength * 100)) }},
	{"event-horizon", "1,000 check-ins", "Log habits 1,000 times", "🕳️", 1000, func(s Stats) int { return s.TotalCheckins }},
}

// ComputeAchievements evaluates every badge against the stats.
func ComputeAchievements(s Stats) []Achievement {
	out := make([]Achievement, 0, len(achievementDefs))
	for _, d := range achievementDefs {
		v := d.value(s)
		out = append(out, Achievement{
			ID:          d.id,
			Title:       d.title,
			Description: d.desc,
			Icon:        d.icon,
			Goal:        d.goal,
			Progress:    min(v, d.goal),
			Unlocked:    v >= d.goal,
		})
	}
	return out
}

// Profile bundles a user's progression.
type Profile struct {
	XP           XP            `json:"xp"`
	Level        Level         `json:"level"`
	Stats        Stats         `json:"stats"`
	Achievements []Achievement `json:"achievements"`
}

// ComputeProfile derives XP, level, stats and achievements.
func ComputeProfile(habits []Habit, entries []Entry, today Date, weekStart int) Profile {
	logs := BuildLogs(entries)
	xp := ComputeXP(habits, logs, today, weekStart)
	stats := ComputeStats(habits, logs, today, weekStart)
	return Profile{
		XP:           xp,
		Level:        LevelFor(xp.Total),
		Stats:        stats,
		Achievements: ComputeAchievements(stats),
	}
}
