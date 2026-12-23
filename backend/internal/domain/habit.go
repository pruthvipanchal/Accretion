package domain

import (
	"errors"
	"fmt"
	"math"
	"regexp"
	"strings"
	"unicode/utf8"
)

// Kind says which direction a habit pushes.
type Kind string

const (
	// KindBuild habits succeed when the day's value reaches the target
	// ("read 20 pages", "meditate").
	KindBuild Kind = "build"
	// KindQuit habits succeed while the day's value stays at or below the
	// target: 0 means abstain ("no smoking"), >0 is a limit ("max 2 coffees").
	KindQuit Kind = "quit"
)

// Measure says how a habit is quantified.
type Measure string

const (
	MeasureCheck    Measure = "check"    // done / not done
	MeasureCount    Measure = "count"    // e.g. 8 glasses of water
	MeasureDuration Measure = "duration" // minutes
)

// ScheduleType selects how often a habit is expected.
type ScheduleType string

const (
	ScheduleDaily    ScheduleType = "daily"    // every day
	ScheduleWeekdays ScheduleType = "weekdays" // specific days of the week
	ScheduleInterval ScheduleType = "interval" // every N days from the start date
	ScheduleWeekly   ScheduleType = "weekly"   // N times per week, any days
	ScheduleMonthly  ScheduleType = "monthly"  // N times per calendar month, any days
)

// Daypart is the part of the day a habit belongs to. Clients group today's
// habits by it; the engine ignores it.
type Daypart string

const (
	DaypartAny       Daypart = "" // no fixed time
	DaypartMorning   Daypart = "morning"
	DaypartAfternoon Daypart = "afternoon"
	DaypartEvening   Daypart = "evening"
)

// Schedule describes when a habit is due.
type Schedule struct {
	Type  ScheduleType `json:"type"`
	Days  []int        `json:"days,omitempty"`  // weekdays: 0=Sunday … 6=Saturday
	Every int          `json:"every,omitempty"` // interval: every N days
	Times int          `json:"times,omitempty"` // weekly/monthly: N times per period
}

// PeriodBased reports whether the schedule is a "N times per period" goal
// rather than a set of due days.
func (s Schedule) PeriodBased() bool {
	return s.Type == ScheduleWeekly || s.Type == ScheduleMonthly
}

// IsDue reports whether a day-based schedule expects the habit on day d.
// Period-based schedules are flexible, so every day is eligible.
func (s Schedule) IsDue(d, start Date) bool {
	if d < start {
		return false
	}
	switch s.Type {
	case ScheduleDaily, ScheduleWeekly, ScheduleMonthly:
		return true
	case ScheduleWeekdays:
		wd := d.Weekday()
		for _, x := range s.Days {
			if x == wd {
				return true
			}
		}
		return false
	case ScheduleInterval:
		if s.Every <= 0 {
			return false
		}
		return int(d-start)%s.Every == 0
	}
	return false
}

// Frequency is the expected number of completions per day, used to scale
// the strength score so that rare habits are not punished for being rare.
func (s Schedule) Frequency() float64 {
	switch s.Type {
	case ScheduleWeekdays:
		return float64(len(s.Days)) / 7
	case ScheduleInterval:
		return 1 / float64(s.Every)
	case ScheduleWeekly:
		return float64(s.Times) / 7
	case ScheduleMonthly:
		return float64(s.Times) / (365.25 / 12)
	default:
		return 1
	}
}

// Validate checks the schedule's shape.
func (s Schedule) Validate() error {
	switch s.Type {
	case ScheduleDaily:
		return nil
	case ScheduleWeekdays:
		if len(s.Days) == 0 || len(s.Days) > 7 {
			return errors.New("schedule.days must list 1-7 weekdays")
		}
		seen := map[int]bool{}
		for _, d := range s.Days {
			if d < 0 || d > 6 {
				return errors.New("schedule.days values must be 0 (Sunday) to 6 (Saturday)")
			}
			if seen[d] {
				return errors.New("schedule.days must not repeat a weekday")
			}
			seen[d] = true
		}
		return nil
	case ScheduleInterval:
		if s.Every < 2 || s.Every > 365 {
			return errors.New("schedule.every must be between 2 and 365 days")
		}
		return nil
	case ScheduleWeekly:
		if s.Times < 1 || s.Times > 7 {
			return errors.New("schedule.times must be between 1 and 7 per week")
		}
		return nil
	case ScheduleMonthly:
		if s.Times < 1 || s.Times > 31 {
			return errors.New("schedule.times must be between 1 and 31 per month")
		}
		return nil
	}
	return fmt.Errorf("unknown schedule type %q", s.Type)
}

// Habit is the canonical habit document. It is what clients sync, what the
// server stores, and what the engine evaluates.
type Habit struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	Description string   `json:"description,omitempty"`
	Emoji       string   `json:"emoji,omitempty"`
	Color       string   `json:"color,omitempty"`
	Kind        Kind     `json:"kind"`
	Measure     Measure  `json:"measure"`
	Target      float64  `json:"target"`
	Unit        string   `json:"unit,omitempty"`
	Schedule    Schedule `json:"schedule"`
	Daypart     Daypart  `json:"daypart,omitempty"`
	StartDate   Date     `json:"startDate"`
	// ArchivedOn freezes evaluation at that day while keeping history.
	ArchivedOn *Date `json:"archivedOn,omitempty"`
	// Reminders are local wall-clock times ("HH:MM") for push nudges.
	Reminders []string `json:"reminders,omitempty"`
	// StackAfter links this habit to an anchor habit ("after I pour coffee,
	// I will journal") for habit-stacking prompts.
	StackAfter string `json:"stackAfter,omitempty"`
	// SortOrder supports conflict-free reordering (fractional indexing).
	SortOrder float64 `json:"sortOrder"`
}

var (
	uuidRe     = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)
	colorRe    = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)
	reminderRe = regexp.MustCompile(`^([01][0-9]|2[0-3]):[0-5][0-9]$`)

	minDate = NewDate(2000, 1, 1)
	maxDate = NewDate(2100, 12, 31)
)

// IsUUID reports whether s looks like a UUID (any version).
func IsUUID(s string) bool { return uuidRe.MatchString(s) }

// Normalize trims text fields and applies measure-specific defaults.
func (h *Habit) Normalize() {
	h.ID = strings.ToLower(strings.TrimSpace(h.ID))
	h.Name = strings.TrimSpace(h.Name)
	h.Description = strings.TrimSpace(h.Description)
	h.Emoji = strings.TrimSpace(h.Emoji)
	h.Unit = strings.TrimSpace(h.Unit)
	h.StackAfter = strings.ToLower(strings.TrimSpace(h.StackAfter))
	if h.Kind == "" {
		h.Kind = KindBuild
	}
	if h.Measure == "" {
		h.Measure = MeasureCheck
	}
	if h.Measure == MeasureCheck {
		h.Unit = ""
		if h.Kind == KindBuild {
			h.Target = 1
		} else {
			h.Target = 0
		}
	}
	if h.Schedule.Type == ScheduleWeekdays {
		// Canonical order makes equality checks and diffs stable.
		days := append([]int(nil), h.Schedule.Days...)
		for i := 1; i < len(days); i++ {
			for j := i; j > 0 && days[j] < days[j-1]; j-- {
				days[j], days[j-1] = days[j-1], days[j]
			}
		}
		h.Schedule.Days = days
	} else {
		h.Schedule.Days = nil
	}
	if h.Schedule.Type != ScheduleInterval {
		h.Schedule.Every = 0
	}
	if !h.Schedule.PeriodBased() {
		h.Schedule.Times = 0
	}
}

// Validate checks every field. Call Normalize first.
func (h Habit) Validate() error {
	if !IsUUID(h.ID) {
		return errors.New("id must be a UUID")
	}
	if n := utf8.RuneCountInString(h.Name); n < 1 || n > 80 {
		return errors.New("name must be 1-80 characters")
	}
	if utf8.RuneCountInString(h.Description) > 500 {
		return errors.New("description must be at most 500 characters")
	}
	if len(h.Emoji) > 32 {
		return errors.New("emoji is too long")
	}
	if h.Color != "" && !colorRe.MatchString(h.Color) {
		return errors.New("color must be a #RRGGBB hex value")
	}
	switch h.Kind {
	case KindBuild, KindQuit:
	default:
		return fmt.Errorf("unknown kind %q", h.Kind)
	}
	switch h.Measure {
	case MeasureCheck, MeasureCount, MeasureDuration:
	default:
		return fmt.Errorf("unknown measure %q", h.Measure)
	}
	if math.IsNaN(h.Target) || math.IsInf(h.Target, 0) || h.Target < 0 || h.Target > 100000 {
		return errors.New("target must be between 0 and 100000")
	}
	if h.Kind == KindBuild && h.Target <= 0 {
		return errors.New("target must be greater than 0 for build habits")
	}
	if utf8.RuneCountInString(h.Unit) > 24 {
		return errors.New("unit must be at most 24 characters")
	}
	if err := h.Schedule.Validate(); err != nil {
		return err
	}
	if h.Kind == KindQuit && h.Schedule.PeriodBased() {
		return errors.New("quit habits need a day-based schedule (daily, weekdays or interval)")
	}
	switch h.Daypart {
	case DaypartAny, DaypartMorning, DaypartAfternoon, DaypartEvening:
	default:
		return fmt.Errorf("unknown daypart %q", h.Daypart)
	}
	if h.StartDate < minDate || h.StartDate > maxDate {
		return errors.New("startDate must be between 2000-01-01 and 2100-12-31")
	}
	if h.ArchivedOn != nil && (*h.ArchivedOn < minDate || *h.ArchivedOn > maxDate) {
		return errors.New("archivedOn is out of range")
	}
	if len(h.Reminders) > 6 {
		return errors.New("at most 6 reminders per habit")
	}
	seen := map[string]bool{}
	for _, r := range h.Reminders {
		if !reminderRe.MatchString(r) {
			return fmt.Errorf("reminder %q must be HH:MM (24h)", r)
		}
		if seen[r] {
			return fmt.Errorf("duplicate reminder %q", r)
		}
		seen[r] = true
	}
	if h.StackAfter != "" && (!IsUUID(h.StackAfter) || h.StackAfter == h.ID) {
		return errors.New("stackAfter must be another habit's id")
	}
	if math.IsNaN(h.SortOrder) || math.IsInf(h.SortOrder, 0) {
		return errors.New("sortOrder must be a finite number")
	}
	return nil
}

// LastDay is the last day the habit is evaluated: today, or the archive day.
func (h Habit) LastDay(today Date) Date {
	if h.ArchivedOn != nil && *h.ArchivedOn < today {
		return *h.ArchivedOn
	}
	return today
}

// Entry is one logged value for a habit on a day. Several entries on the
// same day are summed (e.g. logging glasses of water one at a time).
type Entry struct {
	ID      string  `json:"id"`
	HabitID string  `json:"habitId"`
	Date    Date    `json:"date"`
	Value   float64 `json:"value"`
	// Skipped marks an intentional rest day (sick, travel). It protects
	// streaks without counting as a completion.
	Skipped bool   `json:"skipped,omitempty"`
	Note    string `json:"note,omitempty"`
	// TimeOfDay is minutes after local midnight when the entry was logged
	// live (nil for backfilled entries). It powers "best time" insights.
	TimeOfDay *int `json:"timeOfDay,omitempty"`
}

// Normalize trims text fields.
func (e *Entry) Normalize() {
	e.ID = strings.ToLower(strings.TrimSpace(e.ID))
	e.HabitID = strings.ToLower(strings.TrimSpace(e.HabitID))
	e.Note = strings.TrimSpace(e.Note)
}

// Validate checks every field. Call Normalize first.
func (e Entry) Validate() error {
	if !IsUUID(e.ID) {
		return errors.New("id must be a UUID")
	}
	if !IsUUID(e.HabitID) {
		return errors.New("habitId must be a UUID")
	}
	if e.Date < minDate || e.Date > maxDate {
		return errors.New("date is out of range")
	}
	if math.IsNaN(e.Value) || math.IsInf(e.Value, 0) || e.Value < 0 || e.Value > 1000000 {
		return errors.New("value must be between 0 and 1000000")
	}
	if utf8.RuneCountInString(e.Note) > 2000 {
		return errors.New("note must be at most 2000 characters")
	}
	if e.TimeOfDay != nil && (*e.TimeOfDay < 0 || *e.TimeOfDay > 1439) {
		return errors.New("timeOfDay must be 0-1439 minutes")
	}
	return nil
}
