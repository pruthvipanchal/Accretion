package coach

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/pruthvipanchal/accretion/backend/internal/domain"
)

func TestRulesEmpty(t *testing.T) {
	ins := Rules(domain.Analytics{}, domain.Profile{})
	if len(ins) != 1 || ins[0].Kind != "getting_started" {
		t.Fatalf("insights = %+v", ins)
	}
}

func TestRulesPrioritiseOpenStreaks(t *testing.T) {
	today := domain.MustDate("2026-12-09")
	an := domain.Analytics{
		Today:   today,
		Overall: domain.Overall{Rate30: 0.55, RatePrev30: 0.8, Trend: -0.25, HasPrev: true},
		Habits: []domain.HabitStats{
			{ID: "a", Name: "Read", Emoji: "📚", Today: domain.StatusPending, Streak: domain.Streak{Current: 12, Unit: domain.UnitDay}, PeakHour: 21, Rate30: 0.9, Strength: 0.85},
			{ID: "b", Name: "Gym", Today: domain.StatusPending, Streak: domain.Streak{Current: 1, Unit: domain.UnitDay}, PeakHour: -1, AgeDays: 40, Rate30: 0.2, Strength: 0.2},
			{ID: "c", Name: "Run", Today: domain.StatusPending, PeakHour: -1, Schedule: domain.Schedule{Type: domain.ScheduleWeekly, Times: 3},
				Period: &domain.PeriodProgress{Start: today - 2, End: today + 1, Hits: 1, Required: 3}},
		},
		Weekdays: []domain.WeekdayStat{
			{Weekday: 0, Due: 10, Done: 8, Rate: 0.8}, {Weekday: 1, Due: 10, Done: 2, Rate: 0.2}, {Weekday: 2, Due: 10, Done: 8, Rate: 0.8},
			{Weekday: 3, Due: 10, Done: 8, Rate: 0.8}, {Weekday: 4, Due: 10, Done: 8, Rate: 0.8}, {Weekday: 5, Due: 10, Done: 8, Rate: 0.8}, {Weekday: 6, Due: 10, Done: 8, Rate: 0.8},
		},
		Correlations: []domain.Correlation{{A: "a", B: "b", NameA: "Read", NameB: "Gym", Phi: 0.6, BGivenA: 0.8, BGivenNotA: 0.2}},
	}
	profile := domain.Profile{Achievements: domain.ComputeAchievements(domain.Stats{LongestStreak: 25})}
	ins := Rules(an, profile)
	kinds := map[string]Insight{}
	for _, in := range ins {
		kinds[in.Kind] = in
	}
	if ins[0].Kind != "streak_risk" || !strings.Contains(ins[0].Title, "12-day") {
		t.Fatalf("first insight = %+v", ins[0])
	}
	for _, k := range []string{"period_risk", "weak_day", "pair", "momentum", "timing", "struggling", "milestone"} {
		if _, ok := kinds[k]; !ok {
			t.Errorf("missing %s insight in %+v", k, ins)
		}
	}
	if !strings.Contains(kinds["weak_day"].Title, "Monday") || !strings.Contains(kinds["timing"].Title, "9 PM") {
		t.Errorf("weekday/timing = %+v / %+v", kinds["weak_day"], kinds["timing"])
	}
	if !strings.Contains(kinds["milestone"].Title, "30 days in a row") {
		t.Errorf("milestone = %+v", kinds["milestone"])
	}
	// Nine rules fire; the cap keeps the eight most important.
	if _, ok := kinds["anchor"]; ok || len(ins) != 8 {
		t.Errorf("expected the lowest-priority anchor insight to be capped away: %d insights", len(ins))
	}
}

func fakeClaude(t *testing.T, reply string, check func(r *http.Request, body map[string]any)) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		var body map[string]any
		_ = json.Unmarshal(b, &body)
		if check != nil {
			check(r, body)
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"id": "msg_1", "type": "message", "role": "assistant", "model": body["model"], "stop_reason": "end_turn",
			"content": []map[string]any{{"type": "text", "text": reply}},
		})
	}))
}

func TestAnthropicClientAndWeeklyReview(t *testing.T) {
	srv := fakeClaude(t, "**This week** Great work.", func(r *http.Request, body map[string]any) {
		if r.URL.Path != "/v1/messages" || r.Header.Get("anthropic-version") != DefaultAPIVersion || r.Header.Get("Authorization") != "Bearer test-key" {
			t.Errorf("bad request: %s %v", r.URL.Path, r.Header)
		}
		if body["model"] != "claude-haiku-5-5" || body["system"] == nil {
			t.Errorf("body = %v", body)
		}
		msgs := body["messages"].([]any)
		prompt := msgs[0].(map[string]any)["content"].(string)
		if !strings.Contains(prompt, "Read") || !strings.Contains(prompt, "last7Days") {
			t.Errorf("prompt missing data: %s", prompt)
		}
	})
	defer srv.Close()
	c := &Coach{LLM: &Anthropic{APIKey: "test-key", Model: "claude-haiku-5-5", BaseURL: srv.URL}}
	today := domain.MustDate("2026-12-09")
	h := domain.Habit{ID: "11111111-1111-4111-8111-111111111111", Name: "Read", Kind: domain.KindBuild, Measure: domain.MeasureCheck, Target: 1,
		Schedule: domain.Schedule{Type: domain.ScheduleDaily}, StartDate: today - 10}
	entries := []domain.Entry{{ID: "e1", HabitID: h.ID, Date: today - 1, Value: 1, Note: "Finished chapter 3"}}
	an := domain.ComputeAnalytics([]domain.Habit{h}, entries, nil, today, 1)
	profile := domain.ComputeProfile([]domain.Habit{h}, entries, today, 1)
	text, err := c.WeeklyReview(context.Background(), "Pruthvi", []domain.Habit{h}, entries, an, profile, today)
	if err != nil || !strings.HasPrefix(text, "**This week**") {
		t.Fatalf("review = %q %v", text, err)
	}
	if _, err := (&Coach{}).WeeklyReview(context.Background(), "", nil, nil, an, profile, today); err != ErrDisabled {
		t.Fatalf("disabled coach: %v", err)
	}
}

// The review may use how days were rated, but what people write next to a
// check-in stays private.
func TestWeeklyReviewMoodStaysPrivate(t *testing.T) {
	var prompt string
	srv := fakeClaude(t, "Fine.", func(_ *http.Request, body map[string]any) {
		prompt = body["messages"].([]any)[0].(map[string]any)["content"].(string)
	})
	defer srv.Close()
	today := domain.MustDate("2026-12-09")
	habit := domain.Habit{ID: "11111111-1111-4111-8111-111111111111", Name: "Coffee", Kind: domain.KindQuit, Measure: domain.MeasureCount, Target: 2, Unit: "cups",
		Schedule: domain.Schedule{Type: domain.ScheduleDaily}, StartDate: today - 40}
	var entries []domain.Entry
	var moods []domain.Mood
	for i := 0; i <= 40; i++ {
		day, mood := today-domain.Date(i), 4+i%2
		if i%3 == 0 {
			entries = append(entries, domain.Entry{ID: "e", HabitID: habit.ID, Date: day, Value: 5})
			mood = 2
		}
		moods = append(moods, domain.Mood{ID: "m", Date: day, Mood: mood, Note: "argued with a friend"})
	}
	habits := []domain.Habit{habit}
	an := domain.ComputeAnalytics(habits, entries, moods, today, 1)
	c := &Coach{LLM: &Anthropic{APIKey: "k", BaseURL: srv.URL}}
	if _, err := c.WeeklyReview(context.Background(), "", habits, entries, an, domain.ComputeProfile(habits, entries, today, 1), today); err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"last7DaysAvg", "on days this limit is kept"} {
		if !strings.Contains(prompt, want) {
			t.Errorf("prompt lacks %q: %s", want, prompt)
		}
	}
	if strings.Contains(prompt, "argued") {
		t.Errorf("a mood note reached the prompt: %s", prompt)
	}
}

func TestAnthropicErrorSurfaced(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}`))
	}))
	defer srv.Close()
	_, err := (&Anthropic{APIKey: "bad", BaseURL: srv.URL}).Complete(context.Background(), "s", "p", 10)
	if err == nil || !strings.Contains(err.Error(), "authentication_error") {
		t.Fatalf("err = %v", err)
	}
}

func TestSuggestValidatesModelOutput(t *testing.T) {
	reply := "Here you go:\n```json\n[" +
		`{"name":"Read 2 pages","emoji":"📚","kind":"build","measure":"count","target":2,"unit":"pages","schedule":{"type":"daily"},"reason":"Tiny daily reading builds the identity."},` +
		`{"name":"No phone in bed","emoji":"📵","kind":"quit","measure":"check","target":0,"schedule":{"type":"daily"},"reason":"Protects sleep."},` +
		`{"name":"Broken","kind":"build","measure":"count","target":0,"schedule":{"type":"daily"}},` +
		`{"name":"Bad quit","kind":"quit","measure":"check","schedule":{"type":"weekly","times":2}},` +
		`{"name":"Gym","emoji":"🏋️","kind":"build","measure":"check","target":1,"schedule":{"type":"weekly","times":3},"reason":"Strength."}` +
		"]\n```"
	srv := fakeClaude(t, reply, nil)
	defer srv.Close()
	c := &Coach{LLM: &Anthropic{APIKey: "k", BaseURL: srv.URL}}
	got, err := c.Suggest(context.Background(), "sleep better and read more", nil, domain.MustDate("2026-12-09"))
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 3 || got[0].Name != "Read 2 pages" || got[1].Kind != domain.KindQuit || got[2].Schedule.Times != 3 {
		t.Fatalf("suggestions = %+v", got)
	}
	if _, err := c.Suggest(context.Background(), "x", nil, domain.MustDate("2026-12-09")); err == nil {
		t.Fatal("too-short goal accepted")
	}
	if _, err := ParseSuggestions("no json here", 0); err == nil {
		t.Fatal("expected parse error")
	}
}
