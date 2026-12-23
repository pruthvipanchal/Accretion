package coach

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/pruthvipanchal/accretion/backend/internal/domain"
)

// ErrDisabled is returned when no LLM is configured.
var ErrDisabled = errors.New("AI coach is not configured on this server")

// Coach writes reviews and suggestions with an LLM.
type Coach struct{ LLM LLM }

// Enabled reports whether AI features are available.
func (c *Coach) Enabled() bool { return c != nil && c.LLM != nil }

// Model returns the configured model name.
func (c *Coach) Model() string {
	if !c.Enabled() {
		return ""
	}
	return c.LLM.ModelName()
}

const reviewSystem = `You are Accretion's habit coach. Accretion is a habit tracker built on one idea: small daily actions add up. Write in plain, everyday words, without space or astronomy metaphors.

Write the user's weekly review from the JSON they give you.
- Ground every claim in the data. Never invent numbers, habits or events.
- Be warm, specific and direct; celebrate real wins, name real slips without guilt.
- Use behaviour-science tactics where they fit the data: implementation intentions ("When X, I will Y"), habit stacking, environment design, the two-minute rule, "never miss twice".
- No medical, diet or clinical advice.
- If there is mood data, treat links between mood and habits as patterns, never as causes. When mood is low, be gentle and suggest doing less, not more.
- Format as Markdown with exactly three sections: "**This week**" (2-3 sentences), "**What's working**" (2-3 bullets), "**Focus for next week**" (3 concrete, numbered actions that reference specific habits).
- At most 220 words. No preamble or sign-off.`

const suggestSystem = `You design habits for a habit-tracking app. Reply with ONLY a JSON array (no prose, no code fences) of 3 to 5 habit objects that would help the user reach their goal. Each object has:
- "name": short imperative title, max 40 characters
- "emoji": a single emoji
- "kind": "build" (do more of something) or "quit" (do less / avoid something)
- "measure": "check" (done/not done), "count" or "duration" (minutes)
- "target": number per day (1 for check; 0 for quit habits that mean full abstinence)
- "unit": unit for count habits (e.g. "pages"), "min" for duration, "" for check
- "schedule": one of {"type":"daily"}, {"type":"weekdays","days":[0-6, 0=Sunday]}, {"type":"weekly","times":N}, {"type":"monthly","times":N}, {"type":"interval","every":N}
- "reason": one sentence on why this habit moves the user toward the goal
Start tiny (two-minute versions), prefer few days per week for hard habits, and avoid duplicating the user's existing habits. Quit habits must use a daily or weekdays schedule.`

type reviewHabit struct {
	Name         string   `json:"name"`
	Kind         string   `json:"kind"`
	Schedule     string   `json:"schedule"`
	Target       string   `json:"target,omitempty"`
	Streak       string   `json:"streak"`
	StrengthPct  int      `json:"strengthPct"`
	Rate30Pct    *int     `json:"completion30dPct,omitempty"`
	Last7        string   `json:"last7Days"`
	BestWeekday  string   `json:"bestWeekday,omitempty"`
	WorstWeekday string   `json:"worstWeekday,omitempty"`
	TypicalTime  string   `json:"typicalTime,omitempty"`
	Notes        []string `json:"recentNotes,omitempty"`
}

// DescribeSchedule renders a schedule in plain English.
func DescribeSchedule(s domain.Schedule) string {
	switch s.Type {
	case domain.ScheduleWeekdays:
		names := make([]string, 0, len(s.Days))
		for _, d := range s.Days {
			names = append(names, WeekdayNames[d][:3])
		}
		return strings.Join(names, ", ")
	case domain.ScheduleInterval:
		return fmt.Sprintf("every %d days", s.Every)
	case domain.ScheduleWeekly:
		return fmt.Sprintf("%d× per week", s.Times)
	case domain.ScheduleMonthly:
		return fmt.Sprintf("%d× per month", s.Times)
	}
	return "daily"
}

var statusGlyph = map[domain.DayStatus]string{
	domain.StatusDone: "✓", domain.StatusPartial: "½", domain.StatusMissed: "✗", domain.StatusSkipped: "rest",
	domain.StatusPending: "open", domain.StatusIdle: "–", domain.StatusNotDue: "off", domain.StatusOutside: " ",
}

// WeeklyReview asks the LLM for a review of the last seven days.
func (c *Coach) WeeklyReview(ctx context.Context, displayName string, habits []domain.Habit, entries []domain.Entry, an domain.Analytics, profile domain.Profile, today domain.Date) (string, error) {
	if !c.Enabled() {
		return "", ErrDisabled
	}
	logs := domain.BuildLogs(entries)
	stats := map[string]domain.HabitStats{}
	for _, h := range an.Habits {
		stats[h.ID] = h
	}
	notes := map[string][]string{}
	for i := len(entries) - 1; i >= 0; i-- {
		e := entries[i]
		if e.Note == "" || e.Date < today-7 || len(notes[e.HabitID]) >= 3 {
			continue
		}
		n := e.Note
		if utf8.RuneCountInString(n) > 140 {
			n = string([]rune(n)[:140]) + "…"
		}
		notes[e.HabitID] = append(notes[e.HabitID], n)
	}
	var rows []reviewHabit
	for _, h := range habits {
		s := stats[h.ID]
		if s.Archived {
			continue
		}
		var last7 []string
		for d := today - 6; d <= today; d++ {
			last7 = append(last7, statusGlyph[h.StatusOn(d, today, logs[h.ID])])
		}
		row := reviewHabit{
			Name: h.Name, Kind: string(h.Kind), Schedule: DescribeSchedule(h.Schedule),
			Streak:      fmt.Sprintf("%d %s(s), best %d", s.Streak.Current, s.Streak.Unit, s.Streak.Longest),
			StrengthPct: pct(s.Strength), Last7: strings.Join(last7, " "), Notes: notes[h.ID],
		}
		if h.Measure != domain.MeasureCheck {
			row.Target = strings.TrimSpace(fmt.Sprintf("%g %s", h.Target, h.Unit))
		}
		if s.Rate30 >= 0 {
			r := pct(s.Rate30)
			row.Rate30Pct = &r
		}
		if s.BestWeekday >= 0 {
			row.BestWeekday = WeekdayNames[s.BestWeekday]
		}
		if s.WorstWeekday >= 0 {
			row.WorstWeekday = WeekdayNames[s.WorstWeekday]
		}
		if s.PeakHour >= 0 {
			row.TypicalTime = FormatHour(s.PeakHour)
		}
		rows = append(rows, row)
	}
	if len(rows) == 0 {
		return "", errors.New("add a habit before asking for a review")
	}
	var pairs []string
	for _, cr := range an.Correlations {
		pairs = append(pairs, fmt.Sprintf("%s → %s: %d%% vs %d%% (phi %.2f)", cr.NameA, cr.NameB, pct(cr.BGivenA), pct(cr.BGivenNotA), cr.Phi))
	}
	summary := map[string]any{
		"name":              displayName,
		"today":             today.String(),
		"level":             fmt.Sprintf("%d (%s), %d XP", profile.Level.Level, profile.Level.Title, profile.XP.Total),
		"completion30dPct":  pct(an.Overall.Rate30),
		"previous30dPct":    pct(an.Overall.RatePrev30),
		"perfectDays":       profile.Stats.PerfectDays,
		"habits":            rows,
		"habitPairs":        pairs,
		"legendForLast7Day": "oldest→today; ✓ done (for a quit habit: limit kept), ½ partial, ✗ missed, rest = planned rest day, open = still open today, off = not scheduled, – = flexible goal not done that day",
	}
	// Mood goes in as averages only: what people write next to a check-in
	// stays out of the prompt.
	if m := an.Mood; m.Last7Days > 0 {
		mood := map[string]any{"last7DaysAvg": round1(m.Last7), "checkInsLast7Days": m.Last7Days, "scale": "1 rough to 5 great"}
		if m.Before7Days > 0 {
			mood["previous30DaysAvg"] = round1(m.Before7)
		}
		var links []string
		for _, l := range m.MoodLinks {
			when, otherwise := "it is done", "it isn't"
			if stats[l.HabitID].Kind == domain.KindQuit {
				when, otherwise = "this limit is kept", "it is broken"
			}
			links = append(links, fmt.Sprintf("%s: mood averages %.1f on days %s, %.1f on days %s", l.Name, l.DoneAvg, when, l.MissedAvg, otherwise))
		}
		if links != nil {
			mood["habitLinks"] = links
		}
		summary["mood"] = mood
	}
	b, err := json.MarshalIndent(summary, "", " ")
	if err != nil {
		return "", err
	}
	return c.LLM.Complete(ctx, reviewSystem, "My habit data:\n"+string(b)+"\n\nWrite my weekly review.", 700)
}

// Suggestion is a proposed habit the client can add with one tap.
type Suggestion struct {
	Name     string          `json:"name"`
	Emoji    string          `json:"emoji"`
	Kind     domain.Kind     `json:"kind"`
	Measure  domain.Measure  `json:"measure"`
	Target   float64         `json:"target"`
	Unit     string          `json:"unit"`
	Schedule domain.Schedule `json:"schedule"`
	Reason   string          `json:"reason"`
}

// Suggest proposes habits for a free-text goal. Suggestions that fail
// domain validation are dropped rather than trusted.
func (c *Coach) Suggest(ctx context.Context, goal string, existing []domain.Habit, today domain.Date) ([]Suggestion, error) {
	if !c.Enabled() {
		return nil, ErrDisabled
	}
	goal = strings.TrimSpace(goal)
	if n := utf8.RuneCountInString(goal); n < 3 || n > 200 {
		return nil, errors.New("describe your goal in 3-200 characters")
	}
	names := make([]string, 0, len(existing))
	for _, h := range existing {
		names = append(names, h.Name)
	}
	prompt := fmt.Sprintf("My goal: %s\nHabits I already track: %s", goal, strings.Join(names, "; "))
	if len(names) == 0 {
		prompt = fmt.Sprintf("My goal: %s\nI don't track any habits yet.", goal)
	}
	text, err := c.LLM.Complete(ctx, suggestSystem, prompt, 1200)
	if err != nil {
		return nil, err
	}
	return ParseSuggestions(text, today)
}

// ParseSuggestions extracts and validates a JSON array of suggestions.
func ParseSuggestions(text string, today domain.Date) ([]Suggestion, error) {
	start, end := strings.Index(text, "["), strings.LastIndex(text, "]")
	if start < 0 || end <= start {
		return nil, errors.New("coach: model did not return a JSON list")
	}
	var raw []Suggestion
	if err := json.Unmarshal([]byte(text[start:end+1]), &raw); err != nil {
		return nil, fmt.Errorf("coach: unreadable suggestions: %w", err)
	}
	out := make([]Suggestion, 0, len(raw))
	for _, s := range raw {
		h := domain.Habit{ID: "00000000-0000-4000-8000-000000000000", Name: s.Name, Emoji: s.Emoji, Kind: s.Kind,
			Measure: s.Measure, Target: s.Target, Unit: s.Unit, Schedule: s.Schedule, StartDate: today}
		h.Normalize()
		if h.Validate() != nil {
			continue
		}
		s.Name, s.Emoji, s.Kind, s.Measure, s.Target, s.Unit, s.Schedule = h.Name, h.Emoji, h.Kind, h.Measure, h.Target, h.Unit, h.Schedule
		s.Reason = strings.TrimSpace(s.Reason)
		if utf8.RuneCountInString(s.Reason) > 240 {
			s.Reason = string([]rune(s.Reason)[:240])
		}
		out = append(out, s)
		if len(out) == 5 {
			break
		}
	}
	if len(out) == 0 {
		return nil, errors.New("coach: no usable suggestions, try rephrasing your goal")
	}
	return out, nil
}
