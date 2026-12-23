package domain

import (
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"testing"
)

// The golden fixture file is shared with the web client's engine tests so
// both implementations are held to the same answers. Regenerate with:
//
//	go test ./internal/domain -run TestGoldenFixtures -update
var update = flag.Bool("update", false, "rewrite spec/fixtures/engine.json")

const fixturePath = "../../../spec/fixtures/engine.json"

type fixtureFile struct {
	Version int           `json:"version"`
	Note    string        `json:"note"`
	Cases   []fixtureCase `json:"cases"`
}

type fixtureCase struct {
	Name      string        `json:"name"`
	Today     Date          `json:"today"`
	WeekStart int           `json:"weekStart"`
	Habits    []Habit       `json:"habits"`
	Entries   []Entry       `json:"entries"`
	Moods     []Mood        `json:"moods,omitempty"`
	Expect    fixtureExpect `json:"expect"`
}

type fixtureExpect struct {
	Habits       map[string]habitExpect `json:"habits"`
	XP           XP                     `json:"xp"`
	Level        Level                  `json:"level"`
	PerfectDays  []Date                 `json:"perfectDays"`
	Stats        Stats                  `json:"stats"`
	Achievements map[string]int         `json:"achievements"` // id → progress
	Analytics    analyticsExpect        `json:"analytics"`
}

// analyticsExpect is a compact projection of Analytics (the full heatmap
// would bloat the file, so it is summarised).
type analyticsExpect struct {
	Overall      Overall       `json:"overall"`
	HeatmapDays  int           `json:"heatmapDays"`
	HeatmapDue   int           `json:"heatmapDue"`
	HeatmapDone  float64       `json:"heatmapDone"`
	Weekdays     []WeekdayStat `json:"weekdays"`
	Hours        []int         `json:"hours"`
	Habits       []habitRow    `json:"habits"`
	Correlations []Correlation `json:"correlations"`
	Mood         *MoodStats    `json:"mood,omitempty"` // only for cases with check-ins
}

type habitRow struct {
	ID           string          `json:"id"`
	Today        DayStatus       `json:"today"`
	Rate30       float64         `json:"rate30"`
	TotalDone    int             `json:"totalDone"`
	BestWeekday  int             `json:"bestWeekday"`
	WorstWeekday int             `json:"worstWeekday"`
	PeakHour     int             `json:"peakHour"`
	AgeDays      int             `json:"ageDays"`
	Archived     bool            `json:"archived"`
	Period       *PeriodProgress `json:"period,omitempty"`
}

type habitExpect struct {
	Streak         Streak  `json:"streak"`
	Strength       float64 `json:"strength"`
	StrengthPoints int     `json:"strengthPoints"`
	// Statuses has one character per day from startDate to today.
	Statuses string `json:"statuses"`
}

var statusChar = map[DayStatus]byte{
	StatusDone: 'd', StatusPartial: 'p', StatusMissed: 'm', StatusSkipped: 's',
	StatusPending: 'P', StatusIdle: 'i', StatusNotDue: 'n', StatusOutside: 'o',
}

func expectFor(c fixtureCase) fixtureExpect {
	logs := BuildLogs(c.Entries)
	e := fixtureExpect{Habits: map[string]habitExpect{}}
	for _, h := range c.Habits {
		log := logs[h.ID]
		var sb bytes.Buffer
		for d := h.StartDate; d <= c.Today; d++ {
			sb.WriteByte(statusChar[h.StatusOn(d, c.Today, log)])
		}
		series := h.StrengthSeries(log, c.Today, c.WeekStart)
		e.Habits[h.ID] = habitExpect{
			Streak:         h.StreakOf(log, c.Today, c.WeekStart),
			Strength:       h.Strength(log, c.Today, c.WeekStart),
			StrengthPoints: len(series),
			Statuses:       sb.String(),
		}
	}
	e.XP = ComputeXP(c.Habits, logs, c.Today, c.WeekStart)
	e.Level = LevelFor(e.XP.Total)
	e.PerfectDays = PerfectDays(c.Habits, logs, c.Today)
	if e.PerfectDays == nil {
		e.PerfectDays = []Date{}
	}
	e.Stats = ComputeStats(c.Habits, logs, c.Today, c.WeekStart)
	e.Achievements = map[string]int{}
	for _, a := range ComputeAchievements(e.Stats) {
		e.Achievements[a.ID] = a.Progress
	}
	an := ComputeAnalytics(c.Habits, c.Entries, c.Moods, c.Today, c.WeekStart)
	ae := analyticsExpect{Overall: an.Overall, HeatmapDays: len(an.Heatmap), Weekdays: an.Weekdays, Hours: an.Hours, Correlations: an.Correlations}
	for _, cell := range an.Heatmap {
		ae.HeatmapDue += cell.Due
		ae.HeatmapDone += cell.Done
	}
	if ae.Correlations == nil {
		ae.Correlations = []Correlation{}
	}
	for _, r := range an.Habits {
		ae.Habits = append(ae.Habits, habitRow{ID: r.ID, Today: r.Today, Rate30: r.Rate30, TotalDone: r.TotalDone, BestWeekday: r.BestWeekday,
			WorstWeekday: r.WorstWeekday, PeakHour: r.PeakHour, AgeDays: r.AgeDays, Archived: r.Archived, Period: r.Period})
	}
	if len(c.Moods) > 0 {
		ae.Mood = &an.Mood
	}
	e.Analytics = ae
	return e
}

func fixtureCases() []fixtureCase {
	uuid := func(prefix string, n int) string { return fmt.Sprintf("%s-0000-4000-8000-%012d", prefix, n) }
	hab := func(prefix, name string, mutate func(*Habit)) Habit {
		h := Habit{ID: uuid(prefix, 0), Name: name, Kind: KindBuild, Measure: MeasureCheck, Target: 1,
			Schedule: Schedule{Type: ScheduleDaily}, StartDate: d("2026-12-01")}
		if mutate != nil {
			mutate(&h)
		}
		h.Normalize()
		return h
	}
	n := 0
	entry := func(h Habit, day string, value float64, skipped bool) Entry {
		n++
		return Entry{ID: uuid("eeeeeeee", n), HabitID: h.ID, Date: d(day), Value: value, Skipped: skipped}
	}
	days := func(h Habit, value float64, list ...string) []Entry {
		var out []Entry
		for _, x := range list {
			out = append(out, entry(h, x, value, false))
		}
		return out
	}

	var cases []fixtureCase

	read := hab("aaaaaaaa", "Read", nil)
	es := days(read, 1, "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-06", "2026-12-07", "2026-12-08")
	cases = append(cases, fixtureCase{Name: "daily: miss breaks, today pending", Today: d("2026-12-09"), WeekStart: 1, Habits: []Habit{read}, Entries: es})
	cases = append(cases, fixtureCase{Name: "daily: rest day protects streak", Today: d("2026-12-09"), WeekStart: 1, Habits: []Habit{read},
		Entries: append(append([]Entry{}, es...), entry(read, "2026-12-05", 0, true))})

	water := hab("bbbbbbbb", "Water", func(h *Habit) { h.Measure, h.Target, h.Unit = MeasureCount, 8, "glasses" })
	cases = append(cases, fixtureCase{Name: "quantitative: partial credit and summed entries", Today: d("2026-12-05"), WeekStart: 1, Habits: []Habit{water},
		Entries: []Entry{entry(water, "2026-12-01", 8, false), entry(water, "2026-12-02", 3, false), entry(water, "2026-12-02", 1, false),
			entry(water, "2026-12-03", 12, false), entry(water, "2026-12-05", 5, false)}})

	gym := hab("cccccccc", "Gym", func(h *Habit) {
		h.Schedule = Schedule{Type: ScheduleWeekdays, Days: []int{5, 1, 3}}
		h.StartDate = d("2026-11-30")
	})
	laundry := hab("dddddddd", "Laundry", func(h *Habit) { h.Schedule = Schedule{Type: ScheduleInterval, Every: 3} })
	cases = append(cases, fixtureCase{Name: "weekdays and interval schedules", Today: d("2026-12-09"), WeekStart: 1, Habits: []Habit{gym, laundry},
		Entries: append(days(gym, 1, "2026-11-30", "2026-12-02", "2026-12-04", "2026-12-07"), days(laundry, 1, "2026-12-01", "2026-12-07")...)})

	smoke := hab("eeeeeeee", "No smoking", func(h *Habit) { h.Kind = KindQuit })
	coffee := hab("ffffffff", "Max 2 coffees", func(h *Habit) { h.Kind, h.Measure, h.Target, h.Unit = KindQuit, MeasureCount, 2, "cups" })
	cases = append(cases, fixtureCase{Name: "quit and limit habits", Today: d("2026-12-09"), WeekStart: 1, Habits: []Habit{smoke, coffee},
		Entries: []Entry{entry(smoke, "2026-12-05", 1, false), entry(coffee, "2026-12-03", 2, false), entry(coffee, "2026-12-04", 4, false),
			entry(coffee, "2026-12-06", 3, false), entry(coffee, "2026-12-06", 0, true), entry(coffee, "2026-12-09", 1, false)}})

	run := hab("12121212", "Run", func(h *Habit) {
		h.Schedule = Schedule{Type: ScheduleWeekly, Times: 3}
		h.StartDate = d("2026-11-16")
	})
	runEntries := append(days(run, 1, "2026-11-16", "2026-11-18", "2026-11-20", "2026-11-24", "2026-11-30", "2026-12-01", "2026-12-03", "2026-12-08"),
		entry(run, "2026-11-25", 0, true), entry(run, "2026-11-26", 0, true))
	cases = append(cases, fixtureCase{Name: "weekly goal, monday weeks", Today: d("2026-12-09"), WeekStart: 1, Habits: []Habit{run}, Entries: runEntries})
	cases = append(cases, fixtureCase{Name: "weekly goal, sunday weeks", Today: d("2026-12-09"), WeekStart: 0, Habits: []Habit{run}, Entries: runEntries})

	call := hab("13131313", "Call grandma", func(h *Habit) {
		h.Schedule = Schedule{Type: ScheduleMonthly, Times: 4}
		h.StartDate = d("2026-10-15")
	})
	cases = append(cases, fixtureCase{Name: "monthly goal with partial first month", Today: d("2026-12-09"), WeekStart: 1, Habits: []Habit{call},
		Entries: days(call, 1, "2026-10-20", "2026-10-27", "2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-12-01")})

	a := hab("14141414", "Meditate", nil)
	b := hab("15151515", "Journal", nil)
	cases = append(cases, fixtureCase{Name: "perfect days and combined XP", Today: d("2026-12-04"), WeekStart: 1, Habits: []Habit{a, b},
		Entries: append(days(a, 1, "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"), days(b, 1, "2026-12-01", "2026-12-02", "2026-12-04")...)})

	arch := d("2026-12-03")
	old := hab("16161616", "Old habit", func(h *Habit) { h.ArchivedOn = &arch })
	cases = append(cases, fixtureCase{Name: "archived habit freezes", Today: d("2026-12-20"), WeekStart: 1, Habits: []Habit{old},
		Entries: days(old, 1, "2026-12-01", "2026-12-02", "2026-12-03")})

	// A long, irregular history exercises floating-point accumulation.
	long := hab("17171717", "Long haul", func(h *Habit) {
		h.Measure, h.Target, h.Unit = MeasureDuration, 30, "min"
		h.StartDate = d("2026-01-01")
	})
	stretch := hab("18181818", "Stretch", func(h *Habit) {
		h.Schedule = Schedule{Type: ScheduleWeekdays, Days: []int{0, 2, 4, 6}}
		h.StartDate = d("2026-02-15")
	})
	var longEntries []Entry
	seed := uint32(42)
	next := func() uint32 { seed = seed*1664525 + 1013904223; return seed >> 8 }
	for day := d("2026-01-01"); day <= d("2026-12-09"); day++ {
		switch r := next() % 10; {
		case r < 6:
			e := entry(long, day.String(), 30+float64(next()%20), false)
			tod := int(360 + next()%180) // 06:00-08:59
			e.TimeOfDay = &tod
			longEntries = append(longEntries, e)
		case r < 8:
			longEntries = append(longEntries, entry(long, day.String(), float64(5+next()%20), false))
		case r == 8:
			longEntries = append(longEntries, entry(long, day.String(), 0, true))
		}
		if day >= stretch.StartDate && next()%3 != 0 {
			longEntries = append(longEntries, entry(stretch, day.String(), 1, false))
		}
	}
	cases = append(cases, fixtureCase{Name: "long irregular history", Today: d("2026-12-09"), WeekStart: 1, Habits: []Habit{long, stretch}, Entries: longEntries})

	// Two habits that move together and one that ignores them.
	gym2 := hab("19191919", "Workout", func(h *Habit) { h.StartDate = d("2026-10-01") })
	shake := hab("20202020", "Protein shake", func(h *Habit) { h.StartDate = d("2026-10-01") })
	news := hab("21212121", "Read news", func(h *Habit) { h.StartDate = d("2026-10-01") })
	var pairEntries []Entry
	seed = 7
	for day := d("2026-10-01"); day < d("2026-12-09"); day++ {
		if next()%10 < 6 {
			e := entry(gym2, day.String(), 1, false)
			tod := 18*60 + int(next()%60)
			e.TimeOfDay = &tod
			pairEntries = append(pairEntries, e)
			if next()%10 < 9 {
				pairEntries = append(pairEntries, entry(shake, day.String(), 1, false))
			}
		} else if next()%10 < 2 {
			pairEntries = append(pairEntries, entry(shake, day.String(), 1, false))
		}
		if day.Weekday() != 1 && next()%10 < 8 {
			pairEntries = append(pairEntries, entry(news, day.String(), 1, false))
		}
	}
	cases = append(cases, fixtureCase{Name: "correlated habits and weekday gaps", Today: d("2026-12-09"), WeekStart: 1, Habits: []Habit{gym2, shake, news}, Entries: pairEntries})

	// Limits: their good days are the ones without the thing they name, and
	// the coach has to word every pattern that way round. In the first case the
	// limits help, move together and keep up; in the second they weigh on the
	// mood, crowd out a habit and mostly fail.
	limitStart := d("2026-09-25")
	coffeeCap := hab("26262626", "Coffee", func(h *Habit) {
		h.StartDate, h.Kind, h.Measure, h.Target, h.Unit = limitStart, KindQuit, MeasureCount, 2, "cups"
	})
	screens := hab("27272727", "Late screens", func(h *Habit) { h.StartDate, h.Kind = limitStart, KindQuit })
	smoking := hab("28282828", "Smoking", func(h *Habit) { h.StartDate, h.Kind = limitStart, KindQuit })
	journal := hab("29292929", "Journal", func(h *Habit) { h.StartDate = limitStart })
	var goodEntries, hardEntries []Entry
	var goodMoods, hardMoods []Mood
	rate := func(day Date, mood int) Mood {
		n++
		return Mood{ID: uuid("cccccccc", n), Date: day, Mood: min(5, max(1, mood))}
	}
	seed = 23
	for day := limitStart; day < d("2026-12-09"); day++ {
		slip := next()%10 < 3
		cups := 1 + float64(next()%2)
		if slip {
			cups = 4
		}
		goodEntries = append(goodEntries, entry(coffeeCap, day.String(), cups, false))
		if slip != (next()%10 == 0) {
			goodEntries = append(goodEntries, entry(screens, day.String(), 1, false))
		}
		mood := 4
		if slip {
			mood = 2
		}
		goodMoods = append(goodMoods, rate(day, mood+int(next()%2)))

		smoked := next()%10 < 7
		if smoked {
			hardEntries = append(hardEntries, entry(smoking, day.String(), 1, false))
		}
		if smoked != (next()%10 == 0) {
			hardEntries = append(hardEntries, entry(journal, day.String(), 1, false))
		}
		mood = 2
		if smoked {
			mood = 3
		}
		hardMoods = append(hardMoods, rate(day, mood+int(next()%2)))
	}
	cases = append(cases,
		fixtureCase{Name: "limits that help", Today: d("2026-12-09"), WeekStart: 1, Habits: []Habit{coffeeCap, screens}, Entries: goodEntries, Moods: goodMoods},
		fixtureCase{Name: "limits that weigh", Today: d("2026-12-09"), WeekStart: 1, Habits: []Habit{smoking, journal}, Entries: hardEntries, Moods: hardMoods})

	// Check-ins that rise with one habit, fall with another, and ignore a
	// third. Some days are unrated, some lack energy, and some were rated on
	// two devices. The last week is a rough one.
	walk := hab("22222222", "Walk outside", func(h *Habit) { h.StartDate, h.Emoji, h.Daypart = d("2026-09-20"), "🚶", DaypartMorning })
	swim := hab("23232323", "Swim", func(h *Habit) { h.StartDate, h.Schedule = d("2026-09-20"), Schedule{Type: ScheduleWeekly, Times: 3} })
	scroll := hab("24242424", "No late scrolling", func(h *Habit) { h.StartDate, h.Kind, h.Daypart = d("2026-09-20"), KindQuit, DaypartEvening })
	overtime := hab("25252525", "Overtime", func(h *Habit) {
		h.StartDate, h.Measure, h.Target, h.Unit = d("2026-09-20"), MeasureDuration, 60, "min"
	})
	var moodEntries []Entry
	var moods []Mood
	m := 0
	checkIn := func(day Date, mood, energy int) {
		m++
		moods = append(moods, Mood{ID: uuid("dddddddd", m), Date: day, Mood: min(5, max(1, mood)), Energy: energy})
	}
	seed = 11
	for day := d("2026-09-20"); day <= d("2026-12-09"); day++ {
		mood, energy := 3, 2+int(next()%2)
		if next()%10 < 6 {
			moodEntries = append(moodEntries, entry(walk, day.String(), 1, false))
			mood, energy = mood+1, energy+1
		}
		if next()%10 < 4 {
			moodEntries = append(moodEntries, entry(swim, day.String(), 1, false))
			energy++
		}
		if next()%10 < 3 {
			moodEntries = append(moodEntries, entry(scroll, day.String(), 1, false))
		}
		if next()%10 < 4 {
			moodEntries = append(moodEntries, entry(overtime, day.String(), float64(30*(1+next()%3)), false))
			mood--
		}
		if day > d("2026-12-02") {
			mood -= 2
		}
		switch r := next() % 10; {
		case r == 0: // no check-in
		case r == 1:
			checkIn(day, mood, 0)
		case r == 2:
			checkIn(day, mood, energy)
			checkIn(day, mood+1, 0)
		default:
			checkIn(day, mood+int(next()%2), energy)
		}
	}
	cases = append(cases, fixtureCase{Name: "mood check-ins linked to habits", Today: d("2026-12-09"), WeekStart: 1, Habits: []Habit{walk, swim, scroll, overtime}, Entries: moodEntries, Moods: moods})

	for i := range cases {
		cases[i].Expect = expectFor(cases[i])
	}
	return cases
}

func TestGoldenFixtures(t *testing.T) {
	file := fixtureFile{
		Version: 1,
		Note:    "Generated by backend/internal/domain/fixtures_test.go. Both the Go engine and web/src/engine must reproduce every expectation.",
		Cases:   fixtureCases(),
	}
	want, err := json.MarshalIndent(file, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	want = append(want, '\n')
	if *update {
		if err := os.MkdirAll(filepath.Dir(fixturePath), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(fixturePath, want, 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	got, err := os.ReadFile(fixturePath)
	if err != nil {
		t.Fatalf("read fixtures (run with -update to create): %v", err)
	}
	if !bytes.Equal(got, want) {
		t.Fatal("spec/fixtures/engine.json is stale: run `go test ./internal/domain -run TestGoldenFixtures -update`")
	}
	// Sanity: a few expectations are pinned by hand so the golden file can't
	// silently drift into nonsense.
	var parsed fixtureFile
	if err := json.Unmarshal(got, &parsed); err != nil {
		t.Fatal(err)
	}
	first := parsed.Cases[0].Expect.Habits["aaaaaaaa-0000-4000-8000-000000000000"]
	if first.Streak.Current != 3 || first.Streak.Longest != 4 || first.Statuses != "ddddmdddP" {
		t.Fatalf("hand-pinned expectation drifted: %+v", first)
	}
	if math.IsNaN(first.Strength) || first.Strength <= 0 || first.Strength >= 1 {
		t.Fatalf("strength out of range: %v", first.Strength)
	}
	mood := parsed.Cases[len(parsed.Cases)-1].Expect.Analytics.Mood
	if mood == nil || len(mood.MoodLinks) != 2 || mood.MoodLinks[0].Name != "Walk outside" || mood.MoodLinks[0].Lift <= 0 || mood.MoodLinks[1].Name != "Overtime" || mood.MoodLinks[1].Lift >= 0 {
		t.Fatalf("mood links drifted: %+v", mood)
	}
}
