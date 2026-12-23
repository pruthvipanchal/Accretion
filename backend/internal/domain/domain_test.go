package domain

import (
	"encoding/json"
	"math"
	"strings"
	"testing"
)

const (
	idA = "11111111-1111-4111-8111-111111111111"
	idB = "22222222-2222-4222-8222-222222222222"
	idC = "33333333-3333-4333-8333-333333333333"
)

func d(s string) Date { return MustDate(s) }

func daily(id, start string) Habit {
	return Habit{ID: id, Name: "Habit " + id[:4], Kind: KindBuild, Measure: MeasureCheck, Target: 1,
		Schedule: Schedule{Type: ScheduleDaily}, StartDate: d(start)}
}

// logOf builds a HabitLog from "date" → value pairs; a negative value marks a skip.
func logOf(vals map[string]float64) HabitLog {
	l := HabitLog{}
	for k, v := range vals {
		if v < 0 {
			l[d(k)] = DayAgg{Skipped: true, Count: 1}
			continue
		}
		l[d(k)] = DayAgg{Value: v, Count: 1}
	}
	return l
}

func near(a, b float64) bool { return math.Abs(a-b) < 1e-9 }

func TestDateBasics(t *testing.T) {
	cases := map[string]int{"1970-01-01": 4, "2026-12-09": 3, "2026-12-13": 0, "2000-02-29": 2, "1969-12-31": 3}
	for s, wd := range cases {
		if got := d(s).Weekday(); got != wd {
			t.Errorf("%s weekday = %d, want %d", s, got, wd)
		}
		if d(s).String() != s {
			t.Errorf("round trip %s = %s", s, d(s))
		}
	}
	if got := WeekStartOf(d("2026-12-09"), 1); got != d("2026-12-07") {
		t.Errorf("monday week start = %s", got)
	}
	if got := WeekStartOf(d("2026-12-09"), 0); got != d("2026-12-06") {
		t.Errorf("sunday week start = %s", got)
	}
	if got := WeekStartOf(d("2026-12-13"), 0); got != d("2026-12-13") {
		t.Errorf("sunday on sunday = %s", got)
	}
	if got := d("2026-12-09").MonthStart(); got != d("2026-12-01") {
		t.Errorf("month start = %s", got)
	}
	if got := d("2026-12-31").NextMonthStart(); got != d("2027-01-01") {
		t.Errorf("next month = %s", got)
	}
	b, _ := json.Marshal(d("2026-02-03"))
	if string(b) != `"2026-02-03"` {
		t.Errorf("json = %s", b)
	}
	var back Date
	if err := json.Unmarshal(b, &back); err != nil || back != d("2026-02-03") {
		t.Errorf("unmarshal = %v %v", back, err)
	}
	if _, err := ParseDate("2026-13-01"); err == nil {
		t.Error("expected error for month 13")
	}
}

func TestScheduleIsDue(t *testing.T) {
	start := d("2026-11-30") // Monday
	mwf := Schedule{Type: ScheduleWeekdays, Days: []int{1, 3, 5}}
	for day, want := range map[string]bool{"2026-11-30": true, "2026-12-01": false, "2026-12-02": true, "2026-12-04": true, "2026-12-06": false, "2026-11-23": false} {
		if got := mwf.IsDue(d(day), start); got != want {
			t.Errorf("mwf %s = %v, want %v", day, got, want)
		}
	}
	every3 := Schedule{Type: ScheduleInterval, Every: 3}
	for day, want := range map[string]bool{"2026-11-30": true, "2026-12-01": false, "2026-12-03": true, "2026-12-06": true, "2026-12-07": false} {
		if got := every3.IsDue(d(day), start); got != want {
			t.Errorf("every3 %s = %v, want %v", day, got, want)
		}
	}
	if f := mwf.Frequency(); !near(f, 3.0/7) {
		t.Errorf("mwf frequency = %v", f)
	}
}

func TestDailyStreakWithMissSkipAndPendingToday(t *testing.T) {
	h := daily(idA, "2026-12-01")
	today := d("2026-12-09")
	log := logOf(map[string]float64{
		"2026-12-01": 1, "2026-12-02": 1, "2026-12-03": 1, "2026-12-04": 1,
		// 12-05 missed
		"2026-12-06": 1, "2026-12-07": 1, "2026-12-08": 1,
		// today (12-09) still open
	})
	got := h.StreakOf(log, today, 1)
	if got != (Streak{Current: 3, Longest: 4, Unit: UnitDay}) {
		t.Fatalf("streak = %+v", got)
	}
	if st := h.StatusOn(today, today, log); st != StatusPending {
		t.Fatalf("today = %s", st)
	}
	log[d("2026-12-05")] = DayAgg{Skipped: true, Count: 1}
	if got := h.StreakOf(log, today, 1); got.Current != 7 || got.Longest != 7 {
		t.Fatalf("with rest day = %+v", got)
	}
	log[today] = DayAgg{Value: 1, Count: 1}
	if got := h.StreakOf(log, today, 1); got.Current != 8 {
		t.Fatalf("with today done = %+v", got)
	}
}

func TestQuantitativeAndPartial(t *testing.T) {
	h := daily(idA, "2026-12-01")
	h.Measure, h.Target, h.Unit = MeasureCount, 8, "glasses"
	today := d("2026-12-04")
	log := logOf(map[string]float64{"2026-12-01": 8, "2026-12-02": 4, "2026-12-03": 10, "2026-12-04": 3})
	want := map[string]DayStatus{"2026-12-01": StatusDone, "2026-12-02": StatusPartial, "2026-12-03": StatusDone, "2026-12-04": StatusPending}
	for day, st := range want {
		if got := h.StatusOn(d(day), today, log); got != st {
			t.Errorf("%s = %s, want %s", day, got, st)
		}
	}
	if c := h.Credit(log[d("2026-12-02")]); !near(c, 0.5) {
		t.Errorf("partial credit = %v", c)
	}
	if got := h.StreakOf(log, today, 1); got.Current != 1 || got.Longest != 1 {
		t.Errorf("streak = %+v", got)
	}
}

func TestWeekdaysAndIntervalStreaks(t *testing.T) {
	today := d("2026-12-09") // Wednesday
	mwf := Habit{ID: idA, Name: "Gym", Kind: KindBuild, Measure: MeasureCheck, Target: 1,
		Schedule: Schedule{Type: ScheduleWeekdays, Days: []int{1, 3, 5}}, StartDate: d("2026-11-30")}
	log := logOf(map[string]float64{"2026-11-30": 1, "2026-12-02": 1, "2026-12-04": 1, "2026-12-07": 1})
	if got := mwf.StreakOf(log, today, 1); got.Current != 4 || got.Longest != 4 {
		t.Errorf("mwf streak = %+v", got)
	}
	if st := mwf.StatusOn(d("2026-12-08"), today, log); st != StatusNotDue {
		t.Errorf("tuesday = %s", st)
	}

	every3 := Habit{ID: idB, Name: "Laundry", Kind: KindBuild, Measure: MeasureCheck, Target: 1,
		Schedule: Schedule{Type: ScheduleInterval, Every: 3}, StartDate: d("2026-12-01")}
	log = logOf(map[string]float64{"2026-12-01": 1, "2026-12-07": 1})
	if got := every3.StreakOf(log, today, 1); got.Current != 1 || got.Longest != 1 {
		t.Errorf("interval streak = %+v", got)
	}
}

func TestQuitHabit(t *testing.T) {
	h := Habit{ID: idA, Name: "No smoking", Kind: KindQuit, Measure: MeasureCheck, Target: 0,
		Schedule: Schedule{Type: ScheduleDaily}, StartDate: d("2026-12-01")}
	today := d("2026-12-09")
	log := logOf(map[string]float64{"2026-12-05": 1})
	if got := h.StreakOf(log, today, 1); got.Current != 4 || got.Longest != 4 {
		t.Fatalf("quit streak = %+v", got)
	}
	if st := h.StatusOn(today, today, log); st != StatusDone {
		t.Fatalf("today clean = %s", st)
	}
	limit := h
	limit.Measure, limit.Target = MeasureCount, 2 // max 2 coffees
	log = logOf(map[string]float64{"2026-12-08": 2, "2026-12-09": 3})
	if st := limit.StatusOn(d("2026-12-08"), today, log); st != StatusDone {
		t.Errorf("at limit = %s", st)
	}
	if st := limit.StatusOn(today, today, log); st != StatusMissed {
		t.Errorf("over limit = %s", st)
	}
}

func TestWeeklyPeriods(t *testing.T) {
	h := Habit{ID: idA, Name: "Run", Kind: KindBuild, Measure: MeasureCheck, Target: 1,
		Schedule: Schedule{Type: ScheduleWeekly, Times: 3}, StartDate: d("2026-11-16")} // Monday
	today := d("2026-12-09")
	log := logOf(map[string]float64{
		"2026-11-16": 1, "2026-11-18": 1, "2026-11-20": 1, // met
		"2026-11-24": 1,                                   // broken week
		"2026-11-30": 1, "2026-12-01": 1, "2026-12-03": 1, // met
		"2026-12-08": 1, // current week, in progress
	})
	if got := h.StreakOf(log, today, 1); got != (Streak{Current: 1, Longest: 1, Unit: UnitWeek}) {
		t.Fatalf("weekly = %+v", got)
	}
	// Two rest days excuse the broken week: 1 hit + 2 skips >= 3.
	log[d("2026-11-25")] = DayAgg{Skipped: true, Count: 1}
	log[d("2026-11-26")] = DayAgg{Skipped: true, Count: 1}
	if got := h.StreakOf(log, today, 1); got.Current != 2 || got.Longest != 2 {
		t.Fatalf("weekly excused = %+v", got)
	}
	ps := h.Periods(log, today, 1)
	if len(ps) != 4 || ps[3].Complete || ps[3].Hits != 1 || ps[0].Partial {
		t.Fatalf("periods = %+v", ps)
	}
	// Sunday-start weeks shift the windows.
	if ps := h.Periods(log, today, 0); ps[0].Start != d("2026-11-15") || !ps[0].Partial {
		t.Fatalf("sunday periods = %+v", ps[0])
	}
}

func TestMonthlyPeriods(t *testing.T) {
	h := Habit{ID: idA, Name: "Call grandma", Kind: KindBuild, Measure: MeasureCheck, Target: 1,
		Schedule: Schedule{Type: ScheduleMonthly, Times: 4}, StartDate: d("2026-10-15")}
	today := d("2026-12-09")
	log := logOf(map[string]float64{
		"2026-10-20": 1, "2026-10-27": 1, // partial first month, not met → neutral
		"2026-11-02": 1, "2026-11-09": 1, "2026-11-16": 1, "2026-11-23": 1,
		"2026-12-01": 1,
	})
	if got := h.StreakOf(log, today, 1); got != (Streak{Current: 1, Longest: 1, Unit: UnitMonth}) {
		t.Fatalf("monthly = %+v", got)
	}
}

func TestStrengthHalfLife(t *testing.T) {
	h := daily(idA, "2026-12-01")
	vals := map[string]float64{}
	for i := 0; i < 13; i++ {
		vals[d("2026-12-01").AddDays(i).String()] = 1
	}
	today := d("2026-12-13")
	// Thirteen perfect daily check-ins from zero reach exactly half strength.
	if s := h.Strength(logOf(vals), today, 1); !near(s, 0.5) {
		t.Fatalf("strength after 13 days = %v", s)
	}
	// Then 13 misses halve it again (the 14th day is "today" and still open).
	if s := h.Strength(logOf(vals), today.AddDays(14), 1); !near(s, 0.25) {
		t.Fatalf("strength after 13 misses = %v", s)
	}
	// Today's open slot does not drag the score down.
	if s := h.Strength(logOf(vals), today.AddDays(1), 1); !near(s, 0.5) {
		t.Fatalf("pending today changed strength: %v", s)
	}
}

func TestStrengthRareHabitsDecaySlower(t *testing.T) {
	today := d("2026-12-31")
	dailyH := daily(idA, "2026-12-01")
	weeklyOnce := Habit{ID: idB, Name: "Review", Kind: KindBuild, Measure: MeasureCheck, Target: 1,
		Schedule: Schedule{Type: ScheduleWeekdays, Days: []int{0}}, StartDate: d("2026-12-01")}
	empty := HabitLog{}
	// One evaluation of a miss: the weekly habit's single update must be
	// gentler than a daily habit's because its half-life spans fewer occurrences.
	full := HabitLog{}
	for x := d("2026-12-01"); x <= today; x++ {
		full[x] = DayAgg{Value: 1, Count: 1}
	}
	if a, b := dailyH.Strength(full, today, 1), weeklyOnce.Strength(full, today, 1); a <= 0 || b <= 0 {
		t.Fatalf("strengths should be positive: %v %v", a, b)
	}
	if dailyH.Strength(empty, today, 1) != 0 {
		t.Fatal("no check-ins must mean zero strength")
	}
	// 4 Sundays done in December: 1 - m^4 with m = 0.5^(1/(13*sqrt(1/7))).
	m := math.Pow(0.5, 1/(13*math.Sqrt(1.0/7)))
	if s := weeklyOnce.Strength(full, today, 1); !near(s, 1-math.Pow(m, 4)) {
		t.Fatalf("weekly strength = %v want %v", s, 1-math.Pow(m, 4))
	}
}

func TestXPAndPerfectDays(t *testing.T) {
	today := d("2026-12-04")
	a, b := daily(idA, "2026-12-01"), daily(idB, "2026-12-01")
	logs := map[string]HabitLog{
		idA: logOf(map[string]float64{"2026-12-01": 1, "2026-12-02": 1, "2026-12-03": 1, "2026-12-04": 1}),
	}
	xp := ComputeXP([]Habit{a}, logs, today, 1)
	// base 4×10, streak bonus (1..4)/3 = 0+0+1+1
	if xp.Checkins != 40 || xp.Streaks != 2 || xp.PerfectDays != 0 || xp.Total != 42 {
		t.Fatalf("single habit xp = %+v", xp)
	}
	logs[idB] = logOf(map[string]float64{"2026-12-01": 1, "2026-12-02": 1, "2026-12-04": 1})
	perfect := PerfectDays([]Habit{a, b}, logs, today)
	if len(perfect) != 3 || perfect[2] != today {
		t.Fatalf("perfect days = %v", perfect)
	}
	xp = ComputeXP([]Habit{a, b}, logs, today, 1)
	// A: 42. B: done 1,2 (run 1,2 → bonus 0,0), missed 3, done 4 (run 1 → 0) = 30. Perfect: 3×25.
	if xp.Total != 42+30+75 {
		t.Fatalf("two habit xp = %+v", xp)
	}
	stats := ComputeStats([]Habit{a, b}, logs, today, 1)
	if stats.TotalCheckins != 7 || stats.LongestStreak != 4 || stats.PerfectDays != 3 || stats.LongestPerfectRun != 2 || stats.ActiveHabits != 2 {
		t.Fatalf("stats = %+v", stats)
	}
}

func TestPeriodXP(t *testing.T) {
	h := Habit{ID: idA, Name: "Run", Kind: KindBuild, Measure: MeasureCheck, Target: 1,
		Schedule: Schedule{Type: ScheduleWeekly, Times: 2}, StartDate: d("2026-11-23")}
	today := d("2026-12-09")
	logs := map[string]HabitLog{idA: logOf(map[string]float64{
		"2026-11-23": 1, "2026-11-25": 1, // met (run 1 → 25)
		"2026-11-30": 1, "2026-12-02": 1, // met (run 2 → 30)
		"2026-12-08": 1, "2026-12-09": 1, // current week already met (run 3 → 35)
	})}
	xp := ComputeXP([]Habit{h}, logs, today, 1)
	if xp.Checkins != 60 || xp.Periods != 25+30+35 {
		t.Fatalf("period xp = %+v", xp)
	}
}

func TestLevels(t *testing.T) {
	cases := []struct {
		xp, level int
		title     string
	}{{0, 1, "Stardust"}, {99, 1, "Stardust"}, {100, 2, "Stardust"}, {299, 2, "Stardust"}, {300, 3, "Pebble"}, {1000, 5, "Planetesimal"}, {19000, 20, "Gas Giant"}}
	for _, c := range cases {
		l := LevelFor(c.xp)
		if l.Level != c.level || l.Title != c.title {
			t.Errorf("LevelFor(%d) = %+v", c.xp, l)
		}
		if l.Progress < 0 || l.Progress >= 1 {
			t.Errorf("progress out of range: %+v", l)
		}
	}
}

func TestAchievements(t *testing.T) {
	ach := ComputeAchievements(Stats{TotalCheckins: 120, LongestStreak: 9, ActiveHabits: 3, PerfectDays: 2, LongestPerfectRun: 2, BestStrength: 0.81})
	got := map[string]Achievement{}
	for _, a := range ach {
		got[a.ID] = a
	}
	for id, unlocked := range map[string]bool{"first-light": true, "ignition": true, "full-orbit": true, "lunar-cycle": false, "constellation": false, "alignment": true, "syzygy": false, "accretion-disk": true, "critical-mass": true, "event-horizon": false} {
		if got[id].Unlocked != unlocked {
			t.Errorf("%s unlocked = %v", id, got[id].Unlocked)
		}
	}
	if got["lunar-cycle"].Progress != 9 || got["lunar-cycle"].Goal != 30 {
		t.Errorf("lunar progress = %+v", got["lunar-cycle"])
	}
}

func TestAnalyticsCorrelationsAndWeekdays(t *testing.T) {
	today := d("2026-12-31")
	start := today - 60
	a, b, c := daily(idA, start.String()), daily(idB, start.String()), daily(idC, start.String())
	a.Name, b.Name, c.Name = "Exercise", "Meditate", "Read"
	var entries []Entry
	n := 0
	add := func(h Habit, day Date, tod int) {
		n++
		t := tod
		entries = append(entries, Entry{ID: h.ID[:8] + "-0000-4000-8000-" + padID(n), HabitID: h.ID, Date: day, Value: 1, TimeOfDay: &t})
	}
	for x := start; x < today; x++ {
		if int(x)%3 != 0 { // A and B move together
			add(a, x, 7*60+5)
			add(b, x, 7*60+30)
		}
		if x.Weekday() != 1 { // Read is never done on Mondays
			add(c, x, 21*60)
		}
	}
	an := ComputeAnalytics([]Habit{a, b, c}, entries, nil, today, 1)
	if len(an.Correlations) == 0 || an.Correlations[0].A != idA || an.Correlations[0].B != idB || !near(an.Correlations[0].Phi, 1) {
		t.Fatalf("correlations = %+v", an.Correlations)
	}
	if an.Correlations[0].BGivenA != 1 || an.Correlations[0].BGivenNotA != 0 {
		t.Fatalf("conditional = %+v", an.Correlations[0])
	}
	var readRow HabitStats
	for _, r := range an.Habits {
		if r.ID == idC {
			readRow = r
		}
	}
	if readRow.WorstWeekday != 1 || readRow.PeakHour != 21 {
		t.Fatalf("read row = %+v", readRow)
	}
	if an.Weekdays[1].Rate >= an.Weekdays[2].Rate {
		t.Fatalf("monday should be weakest: %+v", an.Weekdays)
	}
	if an.Hours[7] == 0 || an.Hours[21] == 0 {
		t.Fatalf("hours = %v", an.Hours)
	}
	if len(an.Heatmap) != 61 || an.Heatmap[len(an.Heatmap)-1].Date != today {
		t.Fatalf("heatmap len = %d", len(an.Heatmap))
	}
	if an.Overall.ActiveHabits != 3 || an.Overall.DueToday != 3 || an.Overall.DoneToday != 0 {
		t.Fatalf("overall = %+v", an.Overall)
	}
}

func padID(n int) string {
	s := "000000000000"
	v := []byte(s)
	for i := len(v) - 1; n > 0; i-- {
		v[i] = byte('0' + n%10)
		n /= 10
	}
	return string(v)
}

func TestMoodTrendAndLinks(t *testing.T) {
	today := d("2026-12-31")
	walk, tea, gym := daily(idA, "2026-12-01"), daily(idB, "2026-12-01"), daily(idC, "2026-12-01")
	walk.Name, tea.Name, gym.Name = "Walk", "Tea", "Gym"
	gym.Schedule = Schedule{Type: ScheduleWeekly, Times: 3}
	var entries []Entry
	var moods []Mood
	n := 0
	log := func(h Habit, day Date) {
		n++
		entries = append(entries, Entry{ID: "eeeeeeee-0000-4000-8000-" + padID(n), HabitID: h.ID, Date: day, Value: 1})
	}
	rate := func(day Date, mood, energy int) {
		n++
		moods = append(moods, Mood{ID: "dddddddd-0000-4000-8000-" + padID(n), Date: day, Mood: mood, Energy: energy})
	}
	for x := walk.StartDate; x < today; x++ {
		i := int(x - walk.StartDate)
		if i%2 == 0 { // walking days are a full point better, with some spread
			log(walk, x)
			rate(x, 4+i/2%2, 4)
		} else {
			rate(x, 3+i/2%2, 2)
		}
		if i%8 < 4 { // tea is unrelated to how the day feels
			log(tea, x)
		}
		if i%4 == 0 { // a flexible habit's idle days count as "not done"
			log(gym, x)
		}
	}
	rate(today, 5, 5) // today counts for the trend, not for the links

	s := ComputeMood([]Habit{walk, tea, gym}, BuildLogs(entries), moods, today)
	if len(s.Days) != 31 || s.Days[30] != (MoodDay{Date: today, Mood: 5, Energy: 5}) {
		t.Fatalf("days = %d, last = %+v", len(s.Days), s.Days[len(s.Days)-1])
	}
	if s.Last7Days != 7 || s.Before7Days != 24 || s.Last30Days != 30 {
		t.Fatalf("day counts = %+v", s)
	}
	if len(s.MoodLinks) != 1 || s.MoodLinks[0].HabitID != idA || !near(s.MoodLinks[0].Lift, 1) || s.MoodLinks[0].DoneDays != 15 || s.MoodLinks[0].MissedDays != 15 {
		t.Fatalf("mood links = %+v", s.MoodLinks)
	}
	if len(s.EnergyLinks) != 2 || s.EnergyLinks[0].HabitID != idA || !near(s.EnergyLinks[0].Lift, 2) || s.EnergyLinks[1].HabitID != idC {
		t.Fatalf("energy links = %+v", s.EnergyLinks)
	}

	// The same gap over only a few days is noise, not a pattern.
	few := ComputeMood([]Habit{walk}, BuildLogs(entries), moods[:8], today)
	if len(few.MoodLinks) != 0 {
		t.Fatalf("reported a link from 8 days: %+v", few.MoodLinks)
	}
	// Two check-ins on one day (one per offline device) average out.
	twice := ComputeMood(nil, nil, []Mood{{Date: today, Mood: 2}, {Date: today, Mood: 5, Energy: 3}}, today)
	if len(twice.Days) != 1 || twice.Days[0].Mood != 3.5 || twice.Days[0].Energy != 3 || twice.Last7Days != 1 {
		t.Fatalf("two devices = %+v", twice)
	}
	none := ComputeMood([]Habit{walk}, nil, nil, today)
	if none.Days == nil || none.MoodLinks == nil || none.EnergyLinks == nil || none.Last7 != 0 || none.Last30Days != 0 {
		t.Fatalf("no check-ins = %+v", none)
	}
}

func TestMoodValidation(t *testing.T) {
	ok := Mood{ID: " " + idA + " ", Date: d("2026-12-01"), Mood: 3, Note: " fine "}
	ok.Normalize()
	if err := ok.Validate(); err != nil || ok.Note != "fine" || ok.ID != idA {
		t.Fatalf("valid mood rejected: %+v %v", ok, err)
	}
	for i, mutate := range []func(m *Mood){
		func(m *Mood) { m.ID = "nope" },
		func(m *Mood) { m.Mood = 0 },
		func(m *Mood) { m.Mood = 6 },
		func(m *Mood) { m.Energy = -1 },
		func(m *Mood) { m.Energy = 6 },
		func(m *Mood) { m.Date = NewDate(1999, 1, 1) },
		func(m *Mood) { m.Note = strings.Repeat("é", 2001) },
	} {
		m := ok
		mutate(&m)
		if m.Validate() == nil {
			t.Errorf("case %d: expected validation error for %+v", i, m)
		}
	}
}

func TestValidation(t *testing.T) {
	ok := daily(idA, "2026-12-01")
	ok.Name = "Read"
	ok.Reminders = []string{"07:30", "21:00"}
	ok.Normalize()
	if err := ok.Validate(); err != nil {
		t.Fatalf("valid habit rejected: %v", err)
	}
	bad := []func(h *Habit){
		func(h *Habit) { h.ID = "nope" },
		func(h *Habit) { h.Name = "" },
		func(h *Habit) { h.Color = "red" },
		func(h *Habit) { h.Schedule = Schedule{Type: ScheduleWeekdays} },
		func(h *Habit) { h.Schedule = Schedule{Type: ScheduleInterval, Every: 1} },
		func(h *Habit) { h.Schedule = Schedule{Type: ScheduleWeekly, Times: 9} },
		func(h *Habit) { h.Kind, h.Schedule = KindQuit, Schedule{Type: ScheduleWeekly, Times: 2} },
		func(h *Habit) { h.Reminders = []string{"25:00"} },
		func(h *Habit) { h.Reminders = []string{"07:30", "07:30"} },
		func(h *Habit) { h.StackAfter = h.ID },
		func(h *Habit) { h.Measure, h.Target = MeasureCount, 0 },
		func(h *Habit) { h.StartDate = NewDate(1999, 1, 1) },
		func(h *Habit) { h.Daypart = "midnight" },
	}
	for i, mutate := range bad {
		h := ok
		h.Reminders = append([]string(nil), ok.Reminders...)
		mutate(&h)
		if err := h.Validate(); err == nil {
			t.Errorf("case %d: expected validation error for %+v", i, h)
		}
	}
	check := Habit{ID: idA, Name: "x", Measure: MeasureCheck, Target: 5, Unit: "u", Schedule: Schedule{Type: ScheduleWeekdays, Days: []int{5, 1, 3}, Every: 4}, StartDate: d("2026-01-01")}
	check.Normalize()
	if check.Kind != KindBuild || check.Target != 1 || check.Unit != "" || check.Schedule.Every != 0 || check.Schedule.Days[0] != 1 {
		t.Fatalf("normalize = %+v", check)
	}
}

func TestArchivedHabitFreezes(t *testing.T) {
	h := daily(idA, "2026-12-01")
	arch := d("2026-12-03")
	h.ArchivedOn = &arch
	log := logOf(map[string]float64{"2026-12-01": 1, "2026-12-02": 1, "2026-12-03": 1})
	today := d("2026-12-20")
	if got := h.StreakOf(log, today, 1); got.Current != 3 {
		t.Fatalf("archived streak should freeze at 3: %+v", got)
	}
	if st := h.StatusOn(d("2026-12-10"), today, log); st != StatusOutside {
		t.Fatalf("after archive = %s", st)
	}
}
