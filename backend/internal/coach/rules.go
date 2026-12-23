// Package coach turns analytics into guidance: deterministic rule-based
// insights that work offline and for free, plus optional LLM-written
// weekly reviews and goal-based habit suggestions.
package coach

import (
	"fmt"
	"math"
	"sort"

	"github.com/pruthvipanchal/accretion/backend/internal/domain"
)

// Insight is one actionable observation for the Coach screen.
type Insight struct {
	ID       string `json:"id"`
	Kind     string `json:"kind"`
	Icon     string `json:"icon"`
	Title    string `json:"title"`
	Body     string `json:"body"`
	HabitID  string `json:"habitId,omitempty"`
	Priority int    `json:"priority"`
}

// WeekdayNames are indexed 0=Sunday.
var WeekdayNames = [7]string{"Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"}

func pct(x float64) int { return int(math.Round(x * 100)) }

func round1(x float64) float64 { return math.Round(x*10) / 10 }

// rating renders a 1-5 average. It rounds before formatting because Go and
// JavaScript format exact ties such as 3.25 differently.
func rating(x float64) string { return fmt.Sprintf("%.1f", round1(x)) }

// FormatHour renders 0-23 as "7 AM" / "9 PM".
func FormatHour(h int) string {
	switch {
	case h == 0:
		return "12 AM"
	case h < 12:
		return fmt.Sprintf("%d AM", h)
	case h == 12:
		return "12 PM"
	default:
		return fmt.Sprintf("%d PM", h-12)
	}
}

func label(h domain.HabitStats) string {
	if h.Emoji != "" {
		return h.Emoji + " " + h.Name
	}
	return h.Name
}

// Rules derives insights from analytics and progression. It is pure and
// deterministic so it can run on every request.
func Rules(an domain.Analytics, profile domain.Profile) []Insight {
	var out []Insight
	add := func(in Insight) { out = append(out, in) }

	active := make([]domain.HabitStats, 0, len(an.Habits))
	// Limits need their own words: a good "Coffee" day is one without too much
	// of it, so "days with Coffee" would say the opposite.
	limit := map[string]bool{}
	for _, h := range an.Habits {
		limit[h.ID] = h.Kind == domain.KindQuit
		if !h.Archived {
			active = append(active, h)
		}
	}
	if len(active) == 0 {
		add(Insight{ID: "start", Kind: "getting_started", Icon: "🌱", Priority: 100,
			Title: "Start with one tiny habit",
			Body:  "Pick something so small it feels almost silly — one push-up, one page, one minute of breathing. Accretion rewards showing up, not intensity."})
		return out
	}

	// Streaks that are still open today.
	var risks []domain.HabitStats
	for _, h := range active {
		if h.Today == domain.StatusPending && h.Streak.Unit == domain.UnitDay && h.Streak.Current >= 3 {
			risks = append(risks, h)
		}
	}
	sort.Slice(risks, func(i, j int) bool { return risks[i].Streak.Current > risks[j].Streak.Current })
	for i, h := range risks {
		if i == 2 {
			break
		}
		add(Insight{ID: "risk-" + h.ID, Kind: "streak_risk", Icon: "🔥", HabitID: h.ID, Priority: 90 + min(h.Streak.Current, 50)/10,
			Title: fmt.Sprintf("Keep your %d-day streak alive", h.Streak.Current),
			Body:  fmt.Sprintf("%s is still open today. Even a two-minute version counts.", label(h))})
	}

	// Weekly/monthly goals running out of time.
	for _, h := range active {
		p := h.Period
		if p == nil || p.Hits >= p.Required {
			continue
		}
		left, need := int(p.End-an.Today)+1, p.Required-p.Hits
		if left > 0 && left <= need+1 {
			unit := "this week"
			if h.Schedule.Type == domain.ScheduleMonthly {
				unit = "this month"
			}
			add(Insight{ID: "period-" + h.ID, Kind: "period_risk", Icon: "⏳", HabitID: h.ID, Priority: 85,
				Title: fmt.Sprintf("%s needs %d more %s", h.Name, need, unit),
				Body:  fmt.Sprintf("%d of %d done with %d day%s left. Block the time now so the goal doesn't slip.", p.Hits, p.Required, left, plural(left))})
		}
	}

	// Hardest weekday.
	var due, done int
	for _, w := range an.Weekdays {
		due += w.Due
		done += w.Done
	}
	if due > 0 {
		avg := float64(done) / float64(due)
		worst := -1
		for _, w := range an.Weekdays {
			if w.Due >= 6 && w.Rate <= avg-0.2 && (worst < 0 || w.Rate < an.Weekdays[worst].Rate) {
				worst = w.Weekday
			}
		}
		if worst >= 0 {
			day := WeekdayNames[worst]
			add(Insight{ID: "weekday-" + day, Kind: "weak_day", Icon: "📅", Priority: 60,
				Title: day + "s are your toughest day",
				Body: fmt.Sprintf("You complete %d%% of habits on %ss versus %d%% overall. Plan a lighter version for %ss, or anchor habits to something you always do that day.",
					pct(an.Weekdays[worst].Rate), day, pct(avg), day)})
		}
	}

	// Habits that move together (or against each other).
	pos, neg := 0, 0
	for _, c := range an.Correlations {
		limits := limit[c.A] || limit[c.B]
		switch {
		case c.Phi >= 0.4 && pos == 0:
			pos++
			body := fmt.Sprintf("On days you complete %s, you complete %s %d%% of the time, versus %d%% when you don't. Stack them: do %s right after %s.",
				c.NameA, c.NameB, pct(c.BGivenA), pct(c.BGivenNotA), c.NameB, c.NameA)
			if limits {
				body = fmt.Sprintf("On days %s is on track, so is %s %d%% of the time, versus %d%% on other days. Protect one and the other may come easier.",
					c.NameA, c.NameB, pct(c.BGivenA), pct(c.BGivenNotA))
			}
			add(Insight{ID: "pair-" + c.A + "-" + c.B, Kind: "pair", Icon: "🔗", HabitID: c.B, Priority: 55,
				Title: c.NameA + " and " + c.NameB + " rise together", Body: body})
		case c.Phi <= -0.4 && neg == 0:
			neg++
			body := fmt.Sprintf("When %s gets done, %s happens only %d%% of the time, versus %d%% otherwise. Try giving them different times of day.",
				c.NameA, c.NameB, pct(c.BGivenA), pct(c.BGivenNotA))
			if limits {
				body = fmt.Sprintf("On days %s is on track, %s is only %d%% of the time, versus %d%% on other days. Try easing one of them for a week.",
					c.NameA, c.NameB, pct(c.BGivenA), pct(c.BGivenNotA))
			}
			add(Insight{ID: "clash-" + c.A + "-" + c.B, Kind: "clash", Icon: "⚖️", HabitID: c.B, Priority: 50,
				Title: c.NameA + " and " + c.NameB + " may be competing", Body: body})
		}
	}

	// How the days feel. A link between mood and a habit is a pattern in the
	// user's own ratings, so the text never claims a cause.
	mood := an.Mood
	if mood.Last7Days >= 3 && mood.Before7Days >= 7 && mood.Before7-mood.Last7 >= 0.7 {
		// Outranks every streak nudge: a rough week is no time for pressure.
		add(Insight{ID: "mood-low", Kind: "mood_low", Icon: "🫂", Priority: 96,
			Title: "Go easy on yourself this week",
			Body:  fmt.Sprintf("Your mood has averaged %s over the last 7 days, down from %s. Two-minute versions count, rest days protect your streaks, and talking to someone you trust can help.", rating(mood.Last7), rating(mood.Before7))})
	}
	up, down := 0, 0
	for _, l := range mood.MoodLinks {
		switch {
		case l.Lift > 0 && up == 0:
			up++
			title, otherwise := l.Name+" goes with better days", "without it"
			if limit[l.HabitID] {
				title, otherwise = "Better days when "+l.Name+" is on track", "on days it slips"
			}
			add(Insight{ID: "mood-up-" + l.HabitID, Kind: "mood_up", Icon: "💛", HabitID: l.HabitID, Priority: 58, Title: title,
				Body: fmt.Sprintf("You rate those days %s out of 5 on average, versus %s %s. That's a pattern, not proof, but a good reason to protect it.", rating(l.DoneAvg), rating(l.MissedAvg), otherwise)})
		case l.Lift < 0 && down == 0:
			down++
			title, otherwise, advice := l.Name+" goes with harder days", "without it", "A smaller version or another time of day may feel better."
			if limit[l.HabitID] {
				title, otherwise, advice = "Harder days when "+l.Name+" is on track", "on days it slips", "Cutting back in smaller steps may feel better."
			}
			add(Insight{ID: "mood-down-" + l.HabitID, Kind: "mood_down", Icon: "🌧️", HabitID: l.HabitID, Priority: 48, Title: title,
				Body: fmt.Sprintf("You rate those days %s out of 5 on average, versus %s %s. %s", rating(l.DoneAvg), rating(l.MissedAvg), otherwise, advice)})
		}
	}

	// Month-over-month momentum.
	if an.Overall.HasPrev && math.Abs(an.Overall.Trend) >= 0.1 {
		if an.Overall.Trend > 0 {
			add(Insight{ID: "momentum-up", Kind: "momentum", Icon: "📈", Priority: 45,
				Title: "Momentum is building",
				Body:  fmt.Sprintf("Your completion rate rose from %d%% to %d%% over the last 30 days. Keep the bar low and the streak alive.", pct(an.Overall.RatePrev30), pct(an.Overall.Rate30))})
		} else {
			add(Insight{ID: "momentum-down", Kind: "momentum", Icon: "📉", Priority: 70,
				Title: "Consistency dipped this month",
				Body:  fmt.Sprintf("From %d%% to %d%%. Pick one keystone habit and protect it this week — never miss twice.", pct(an.Overall.RatePrev30), pct(an.Overall.Rate30))})
		}
	}

	// Natural timing without a reminder.
	timing := 0
	for _, h := range active {
		if timing == 2 || h.PeakHour < 0 || h.HasReminders {
			continue
		}
		timing++
		add(Insight{ID: "timing-" + h.ID, Kind: "timing", Icon: "⏰", HabitID: h.ID, Priority: 40,
			Title: fmt.Sprintf("%s fits around %s", h.Name, FormatHour(h.PeakHour)),
			Body:  fmt.Sprintf("You usually complete %s around %s. A reminder just before makes it automatic.", label(h), FormatHour(h.PeakHour))})
	}

	// Struggling habits.
	for _, h := range active {
		if h.AgeDays >= 21 && h.Rate30 >= 0 && h.Rate30 < 0.4 && h.Strength < 0.35 {
			title, body := h.Name+" needs a smaller start", "%d%% this month. Shrink the target or the schedule until it feels almost too easy — consistency compounds, intensity doesn't."
			if limit[h.ID] {
				title, body = h.Name+" needs a gentler limit", "On track %d%% of days this month. Set a limit you can keep most days, then tighten it a little at a time."
			}
			add(Insight{ID: "shrink-" + h.ID, Kind: "struggling", Icon: "🪶", HabitID: h.ID, Priority: 35, Title: title, Body: fmt.Sprintf(body, pct(h.Rate30))})
		}
	}

	// Closest locked achievement.
	var best *domain.Achievement
	for i, a := range profile.Achievements {
		if a.Unlocked || a.Goal < 3 || float64(a.Progress)/float64(a.Goal) < 0.7 {
			continue
		}
		if best == nil || float64(a.Progress)/float64(a.Goal) > float64(best.Progress)/float64(best.Goal) {
			best = &profile.Achievements[i]
		}
	}
	if best != nil {
		add(Insight{ID: "milestone-" + best.ID, Kind: "milestone", Icon: best.Icon, Priority: 30,
			Title: fmt.Sprintf("%d to go for %s", best.Goal-best.Progress, best.Title),
			Body:  fmt.Sprintf("%s. You're at %d of %d.", best.Description, best.Progress, best.Goal)})
	}

	// Strongest habit, as an anchor for stacking. It has to be something you
	// do: nothing can follow a thing you avoid.
	var strongest *domain.HabitStats
	for i, h := range active {
		if h.Strength >= 0.8 && !limit[h.ID] && (strongest == nil || h.Strength > strongest.Strength) {
			strongest = &active[i]
		}
	}
	if strongest != nil {
		add(Insight{ID: "anchor-" + strongest.ID, Kind: "anchor", Icon: "⚓", HabitID: strongest.ID, Priority: 20,
			Title: strongest.Name + " is becoming automatic",
			Body:  fmt.Sprintf("Strength %d%%. It's a great anchor: stack a new habit right after it.", pct(strongest.Strength))})
	}

	// Mood check-ins are easy to miss, so point them out once there is enough
	// history for them to be useful.
	oldest := 0
	for _, h := range active {
		oldest = max(oldest, h.AgeDays)
	}
	if mood.Last30Days == 0 && oldest >= 14 {
		add(Insight{ID: "mood-start", Kind: "mood_start", Icon: "🙂", Priority: 15,
			Title: "Which habits go with your good days?",
			Body:  "Tap a face on Today once a day. After a couple of weeks, Insights shows which habits line up with your better days."})
	}

	// A gentle default so active users always see something useful.
	open := 0
	for _, h := range active {
		if h.Today == domain.StatusPending {
			open++
		}
	}
	switch {
	case open > 0:
		add(Insight{ID: "open-today", Kind: "open_today", Icon: "🪐", Priority: 10,
			Title: fmt.Sprintf("%d habit%s still open today", open, plural(open)),
			Body:  "Every check-in is a grain of dust joining the disk. Small and consistent beats big and occasional."})
	case len(out) == 0:
		add(Insight{ID: "all-done", Kind: "all_done", Icon: "✨", Priority: 10,
			Title: "Everything due today is done",
			Body:  "Rest is part of the orbit. See you tomorrow."})
	}

	sort.SliceStable(out, func(i, j int) bool { return out[i].Priority > out[j].Priority })
	if len(out) > 8 {
		out = out[:8]
	}
	return out
}

func plural(n int) string {
	if n == 1 {
		return ""
	}
	return "s"
}
