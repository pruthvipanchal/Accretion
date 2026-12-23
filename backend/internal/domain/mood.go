package domain

import (
	"errors"
	"math"
	"sort"
	"strings"
	"unicode/utf8"
)

// Mood is a one-tap check-in on how a day felt. A client keeps one per day;
// when two offline devices each create one, the day counts as their average,
// so the answer never depends on which device synced first.
type Mood struct {
	ID   string `json:"id"`
	Date Date   `json:"date"`
	// Mood runs from 1 (rough) to 5 (great).
	Mood int `json:"mood"`
	// Energy runs from 1 (drained) to 5 (charged); 0 means not recorded.
	Energy int    `json:"energy,omitempty"`
	Note   string `json:"note,omitempty"`
}

// Normalize trims text fields.
func (m *Mood) Normalize() {
	m.ID = strings.ToLower(strings.TrimSpace(m.ID))
	m.Note = strings.TrimSpace(m.Note)
}

// Validate checks every field. Call Normalize first.
func (m Mood) Validate() error {
	if !IsUUID(m.ID) {
		return errors.New("id must be a UUID")
	}
	if m.Date < minDate || m.Date > maxDate {
		return errors.New("date is out of range")
	}
	if m.Mood < 1 || m.Mood > 5 {
		return errors.New("mood must be 1-5")
	}
	if m.Energy < 0 || m.Energy > 5 {
		return errors.New("energy must be 1-5, or 0 when not recorded")
	}
	if utf8.RuneCountInString(m.Note) > 2000 {
		return errors.New("note must be at most 2000 characters")
	}
	return nil
}

// MoodStats summarises check-ins and how they move with habits.
type MoodStats struct {
	// Days has one point per day with a check-in in the last 90 days, today
	// included, oldest first.
	Days []MoodDay `json:"days"`
	// Average mood of the last 7 days, the 30 before those, and the last 30
	// (today included). 0 means there were no check-ins.
	Last7   float64 `json:"last7"`
	Before7 float64 `json:"before7"`
	Last30  float64 `json:"last30"`
	// How many days with a check-in back each of those averages.
	Last7Days   int `json:"last7Days"`
	Before7Days int `json:"before7Days"`
	Last30Days  int `json:"last30Days"`
	// Links list the habits whose days clearly differ in mood or in energy.
	MoodLinks   []MoodLink `json:"moodLinks"`
	EnergyLinks []MoodLink `json:"energyLinks"`
}

// MoodDay is one day's average check-in. Energy is 0 when not recorded.
type MoodDay struct {
	Date   Date    `json:"date"`
	Mood   float64 `json:"mood"`
	Energy float64 `json:"energy"`
}

// MoodLink compares a rating on days a habit was done with days it wasn't.
type MoodLink struct {
	HabitID    string  `json:"habitId"`
	Name       string  `json:"name"`
	Emoji      string  `json:"emoji,omitempty"`
	DoneDays   int     `json:"doneDays"`
	MissedDays int     `json:"missedDays"`
	DoneAvg    float64 `json:"doneAvg"`
	MissedAvg  float64 `json:"missedAvg"`
	Lift       float64 `json:"lift"` // DoneAvg - MissedAvg
}

const (
	// minMoodDays is how many days are needed on each side of a comparison.
	minMoodDays = 6
	// minMoodLift is the smallest gap worth mentioning on a 1-5 scale.
	minMoodLift = 0.3
)

// ComputeMood derives mood trends and mood-to-habit links.
func ComputeMood(habits []Habit, logs map[string]HabitLog, moods []Mood, today Date) MoodStats {
	type tally struct{ mood, moodN, energy, energyN int }
	byDay := map[Date]tally{}
	for _, m := range moods {
		t := byDay[m.Date]
		t.mood += m.Mood
		t.moodN++
		if m.Energy > 0 {
			t.energy += m.Energy
			t.energyN++
		}
		byDay[m.Date] = t
	}
	mood, energy := map[Date]float64{}, map[Date]float64{}
	for d, t := range byDay {
		mood[d] = float64(t.mood) / float64(t.moodN)
		if t.energyN > 0 {
			energy[d] = float64(t.energy) / float64(t.energyN)
		}
	}

	from := today - analyticsWindow
	s := MoodStats{Days: []MoodDay{}}
	for d := from; d <= today; d++ {
		if m, ok := mood[d]; ok {
			s.Days = append(s.Days, MoodDay{Date: d, Mood: m, Energy: energy[d]})
		}
	}
	s.Last7, s.Last7Days = meanBetween(mood, today-6, today)
	s.Before7, s.Before7Days = meanBetween(mood, today-36, today-7)
	s.Last30, s.Last30Days = meanBetween(mood, today-29, today)
	s.MoodLinks = moodLinks(habits, logs, mood, from, today)
	s.EnergyLinks = moodLinks(habits, logs, energy, from, today)
	return s
}

func meanBetween(v map[Date]float64, from, to Date) (float64, int) {
	sum, n := 0.0, 0
	for d := from; d <= to; d++ {
		if x, ok := v[d]; ok {
			sum += x
			n++
		}
	}
	return ratio(sum, float64(n)), n
}

// moodLinks keeps the habits whose done and not-done days are rated clearly
// differently: enough days on both sides, a gap worth mentioning, and a gap
// of at least twice its standard error, so that noise in a handful of days
// is not reported as a pattern. Today is excluded because it is still open.
func moodLinks(habits []Habit, logs map[string]HabitLog, rating map[Date]float64, from, today Date) []MoodLink {
	out := []MoodLink{}
	for _, h := range habits {
		if isArchived(h, today) {
			continue
		}
		var done, missed sample
		for d := MaxDate(from, h.StartDate); d < today; d++ {
			r, ok := rating[d]
			if !ok {
				continue
			}
			switch h.StatusOn(d, today, logs[h.ID]) {
			case StatusDone:
				done.add(r)
			case StatusMissed, StatusPartial, StatusIdle:
				missed.add(r)
			}
		}
		if done.n < minMoodDays || missed.n < minMoodDays {
			continue
		}
		lift := done.mean() - missed.mean()
		noise := done.variance()/done.n + missed.variance()/missed.n
		if math.Abs(lift) < minMoodLift || lift*lift < 4*noise {
			continue
		}
		out = append(out, MoodLink{HabitID: h.ID, Name: h.Name, Emoji: h.Emoji, DoneDays: int(done.n), MissedDays: int(missed.n),
			DoneAvg: done.mean(), MissedAvg: missed.mean(), Lift: lift})
	}
	sort.Slice(out, func(i, j int) bool {
		if ai, aj := math.Abs(out[i].Lift), math.Abs(out[j].Lift); ai != aj {
			return ai > aj
		}
		return out[i].HabitID < out[j].HabitID
	})
	return out
}

// sample accumulates a mean and variance.
type sample struct{ n, sum, squares float64 }

func (s *sample) add(x float64) {
	s.n++
	s.sum += x
	s.squares += x * x
}

func (s sample) mean() float64 { return s.sum / s.n }

func (s sample) variance() float64 {
	return math.Max(0, (s.squares-s.sum*s.sum/s.n)/(s.n-1))
}
