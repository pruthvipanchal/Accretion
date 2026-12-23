package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/pruthvipanchal/accretion/backend/internal/auth"
	"github.com/pruthvipanchal/accretion/backend/internal/coach"
	"github.com/pruthvipanchal/accretion/backend/internal/coord"
	"github.com/pruthvipanchal/accretion/backend/internal/store/memstore"
	"github.com/pruthvipanchal/accretion/backend/internal/syncsvc"
)

type harness struct {
	t     *testing.T
	srv   *httptest.Server
	token string
	llm   *countingLLM
}

type countingLLM struct {
	calls int
}

func (c *countingLLM) ModelName() string { return "test-model" }

func (c *countingLLM) Complete(_ context.Context, system, _ string, _ int) (string, error) {
	c.calls++
	if strings.Contains(system, "JSON array") {
		return `[{"name":"Walk 10 minutes","emoji":"🚶","kind":"build","measure":"duration","target":10,"unit":"min","schedule":{"type":"daily"},"reason":"Easy movement."}]`, nil
	}
	return "**This week** You showed up.", nil
}

func newHarness(t *testing.T, now time.Time) *harness {
	t.Helper()
	st := memstore.New()
	signer, _ := auth.NewSigner([]byte("test-secret-test-secret-test-secret!"))
	clock := func() time.Time { return now }
	llm := &countingLLM{}
	s := &Server{
		Auth:   &auth.Service{Store: st, Signer: signer, Hasher: auth.Hasher{Iterations: 1000}, Now: clock},
		Sync:   &syncsvc.Service{Store: st, Now: clock},
		Store:  st,
		Coach:  &coach.Coach{LLM: llm},
		Coord:  coord.NewMemory(),
		Log:    slog.New(slog.NewTextHandler(io.Discard, nil)),
		Config: Config{CORSOrigins: []string{"https://app.accretion.dev"}, AuthPerMinute: 50, AIDailyLimit: 3, Version: "test"},
		Now:    clock,
	}
	h := &harness{t: t, srv: httptest.NewServer(s.Handler()), llm: llm}
	t.Cleanup(h.srv.Close)
	return h
}

func (h *harness) do(method, path string, body any, out any) int {
	h.t.Helper()
	var r io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		r = bytes.NewReader(b)
	}
	req, _ := http.NewRequest(method, h.srv.URL+path, r)
	req.Header.Set("Content-Type", "application/json")
	if h.token != "" {
		req.Header.Set("Authorization", "Bearer "+h.token)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		h.t.Fatal(err)
	}
	defer resp.Body.Close()
	if out != nil {
		raw, _ := io.ReadAll(resp.Body)
		if err := json.Unmarshal(raw, out); err != nil {
			h.t.Fatalf("%s %s: decode %q: %v", method, path, raw, err)
		}
	}
	return resp.StatusCode
}

func TestEndToEnd(t *testing.T) {
	now := time.Date(2026, 12, 9, 6, 0, 0, 0, time.UTC) // 11:30 in Kolkata
	h := newHarness(t, now)

	// Unauthenticated access is refused.
	if code := h.do("GET", "/v1/me", nil, nil); code != http.StatusUnauthorized {
		t.Fatalf("me without token = %d", code)
	}

	var sess auth.Session
	if code := h.do("POST", "/v1/auth/register", map[string]any{"email": "pruthvi@example.com", "password": "orbit-every-day", "displayName": "Pruthvi", "timezone": "Asia/Kolkata", "weekStart": 1}, &sess); code != http.StatusCreated {
		t.Fatalf("register = %d", code)
	}
	if code := h.do("POST", "/v1/auth/register", map[string]any{"email": "pruthvi@example.com", "password": "orbit-every-day"}, nil); code != http.StatusConflict {
		t.Fatalf("duplicate register = %d", code)
	}
	if code := h.do("POST", "/v1/auth/register", map[string]any{"email": "x@example.com", "password": "orbit-every-day", "unexpected": true}, nil); code != http.StatusBadRequest {
		t.Fatalf("unknown field = %d", code)
	}
	h.token = sess.AccessToken

	// Sync: one habit with a week of history, logged on the phone.
	habit := "0193a1b2-0000-7000-8000-000000000001"
	muts := []map[string]any{{"entity": "habit", "id": habit, "op": "upsert", "hlc": fmt.Sprintf("%013d-0000-phone", now.UnixMilli()-1000),
		"data": map[string]any{"id": habit, "name": "Meditate", "emoji": "🧘", "kind": "build", "measure": "check", "schedule": map[string]any{"type": "daily"}, "startDate": "2026-12-01", "reminders": []string{"07:00"}}}}
	for i := 0; i < 8; i++ {
		id := fmt.Sprintf("0193a1b2-0000-7000-8000-%012d", 100+i)
		day := time.Date(2026, 12, 1+i, 0, 0, 0, 0, time.UTC).Format("2006-01-02")
		muts = append(muts, map[string]any{"entity": "entry", "id": id, "op": "upsert", "hlc": fmt.Sprintf("%013d-%04d-phone", now.UnixMilli()-1000, i+1),
			"data": map[string]any{"id": id, "habitId": habit, "date": day, "value": 1, "timeOfDay": 7*60 + 10}})
	}
	moodID := "0193a1b2-0000-7000-8000-000000000900"
	muts = append(muts, map[string]any{"entity": "mood", "id": moodID, "op": "upsert", "hlc": fmt.Sprintf("%013d-0100-phone", now.UnixMilli()-1000),
		"data": map[string]any{"id": moodID, "date": "2026-12-09", "mood": 5, "energy": 4}})
	var syncResp syncsvc.Response
	if code := h.do("POST", "/v1/sync", map[string]any{"cursor": 0, "mutations": muts}, &syncResp); code != http.StatusOK {
		t.Fatalf("sync = %d", code)
	}
	if len(syncResp.Results) != 10 || len(syncResp.Changes) != 10 || syncResp.Cursor == 0 {
		t.Fatalf("sync response = %+v", syncResp)
	}
	for _, r := range syncResp.Results {
		if r.Status != "applied" {
			t.Fatalf("result = %+v", r)
		}
	}

	// Insights: today (2026-12-09 in Kolkata) is still open on an 8-day streak.
	var ins struct {
		Today     string `json:"today"`
		Analytics struct {
			Habits []struct {
				Streak struct{ Current int } `json:"streak"`
				Today  string                `json:"today"`
			} `json:"habits"`
			Heatmap []any `json:"heatmap"`
			Mood    struct {
				Last7     float64 `json:"last7"`
				MoodLinks []any   `json:"moodLinks"`
			} `json:"mood"`
		} `json:"analytics"`
		Insights []coach.Insight        `json:"insights"`
		AI       struct{ Enabled bool } `json:"ai"`
	}
	if code := h.do("GET", "/v1/insights", nil, &ins); code != http.StatusOK {
		t.Fatalf("insights = %d", code)
	}
	if ins.Today != "2026-12-09" || ins.Analytics.Habits[0].Streak.Current != 8 || ins.Analytics.Habits[0].Today != "pending" || !ins.AI.Enabled {
		t.Fatalf("insights = %+v", ins)
	}
	if ins.Analytics.Mood.Last7 != 5 || ins.Analytics.Mood.MoodLinks == nil {
		t.Fatalf("mood = %+v", ins.Analytics.Mood)
	}
	if len(ins.Insights) == 0 || ins.Insights[0].Kind != "streak_risk" {
		t.Fatalf("expected streak risk first: %+v", ins.Insights)
	}

	var prof struct {
		Profile struct {
			XP    struct{ Total int } `json:"xp"`
			Level struct {
				Level int
				Title string
			} `json:"level"`
		} `json:"profile"`
	}
	if code := h.do("GET", "/v1/profile", nil, &prof); code != http.StatusOK || prof.Profile.XP.Total == 0 || prof.Profile.Level.Title == "" {
		t.Fatalf("profile = %d %+v", code, prof)
	}

	// Coach: a review is generated once per week and then served from cache.
	var review struct {
		Review struct{ Content string } `json:"review"`
		Cached bool                     `json:"cached"`
	}
	if code := h.do("POST", "/v1/coach/review", nil, &review); code != http.StatusOK || review.Cached || !strings.Contains(review.Review.Content, "showed up") {
		t.Fatalf("review = %d %+v", code, review)
	}
	if code := h.do("POST", "/v1/coach/review", map[string]any{}, &review); code != http.StatusOK || !review.Cached || h.llm.calls != 1 {
		t.Fatalf("cached review = %d %+v calls=%d", code, review, h.llm.calls)
	}
	var sugg struct {
		Suggestions []coach.Suggestion `json:"suggestions"`
	}
	if code := h.do("POST", "/v1/coach/suggest", map[string]any{"goal": "have more energy"}, &sugg); code != http.StatusOK || len(sugg.Suggestions) != 1 {
		t.Fatalf("suggest = %d %+v", code, sugg)
	}
	// AI limit is 3/day: review (1) + suggest (1) + this one = 3, the next is refused.
	h.do("POST", "/v1/coach/review", map[string]any{"refresh": true}, nil)
	if code := h.do("POST", "/v1/coach/review", map[string]any{"refresh": true}, nil); code != http.StatusTooManyRequests {
		t.Fatalf("ai limit = %d", code)
	}

	// Account settings.
	var me struct {
		User struct {
			Timezone  string
			WeekStart int
		} `json:"user"`
	}
	if code := h.do("PATCH", "/v1/me", map[string]any{"timezone": "Europe/Berlin", "weekStart": 0}, &me); code != http.StatusOK || me.User.Timezone != "Europe/Berlin" || me.User.WeekStart != 0 {
		t.Fatalf("patch me = %d %+v", code, me)
	}
	if code := h.do("PATCH", "/v1/me", map[string]any{"timezone": "Nowhere/Land"}, nil); code != http.StatusBadRequest {
		t.Fatalf("bad tz = %d", code)
	}

	// Export contains everything.
	var export struct {
		Habits  []any `json:"habits"`
		Entries []any `json:"entries"`
		Moods   []any `json:"moods"`
	}
	if code := h.do("GET", "/v1/export", nil, &export); code != http.StatusOK || len(export.Habits) != 1 || len(export.Entries) != 8 || len(export.Moods) != 1 {
		t.Fatalf("export = %d %d %d %d", code, len(export.Habits), len(export.Entries), len(export.Moods))
	}

	// Push is not configured in this harness.
	var key struct{ Enabled bool }
	if code := h.do("GET", "/v1/push/key", nil, &key); code != http.StatusOK || key.Enabled {
		t.Fatalf("push key = %d %+v", code, key)
	}

	// Refresh rotation and logout over HTTP.
	h.token = ""
	var next auth.Session
	if code := h.do("POST", "/v1/auth/refresh", map[string]string{"refreshToken": sess.RefreshToken}, &next); code != http.StatusOK || next.AccessToken == "" {
		t.Fatalf("refresh = %d", code)
	}
	pair := map[string]string{"refreshToken": next.RefreshToken, "nextToken": strings.Repeat("n", 42) + "A"}
	for range 2 { // the second one stands for a retry after a lost answer
		if code := h.do("POST", "/v1/auth/refresh", pair, &next); code != http.StatusOK || next.RefreshToken != pair["nextToken"] {
			t.Fatalf("refresh to a chosen token = %d %s", code, next.RefreshToken)
		}
	}
	if code := h.do("POST", "/v1/auth/refresh", map[string]string{"refreshToken": next.RefreshToken, "nextToken": "guessable"}, nil); code != http.StatusBadRequest {
		t.Fatalf("refresh to a weak token = %d", code)
	}
	if code := h.do("POST", "/v1/auth/refresh", map[string]string{"refreshToken": sess.RefreshToken}, nil); code != http.StatusUnauthorized {
		t.Fatalf("replayed refresh = %d", code)
	}
	if code := h.do("POST", "/v1/auth/logout", map[string]string{"refreshToken": next.RefreshToken}, nil); code != http.StatusNoContent {
		t.Fatalf("logout = %d", code)
	}
}

func TestCORSAndHealth(t *testing.T) {
	h := newHarness(t, time.Now())
	req, _ := http.NewRequest(http.MethodOptions, h.srv.URL+"/v1/sync", nil)
	req.Header.Set("Origin", "https://app.accretion.dev")
	req.Header.Set("Access-Control-Request-Method", "POST")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusNoContent || resp.Header.Get("Access-Control-Allow-Origin") != "https://app.accretion.dev" {
		t.Fatalf("preflight = %d %v", resp.StatusCode, resp.Header)
	}
	req.Header.Set("Origin", "https://evil.example")
	resp, _ = http.DefaultClient.Do(req)
	resp.Body.Close()
	if resp.Header.Get("Access-Control-Allow-Origin") != "" {
		t.Fatal("foreign origin allowed")
	}
	if code := h.do("GET", "/readyz", nil, nil); code != http.StatusOK {
		t.Fatalf("readyz = %d", code)
	}
	if code := h.do("GET", "/nope", nil, nil); code != http.StatusNotFound {
		t.Fatalf("unknown route = %d", code)
	}
}

func TestLoginRateLimit(t *testing.T) {
	h := newHarness(t, time.Now())
	h.do("POST", "/v1/auth/register", map[string]any{"email": "rl@example.com", "password": "orbit-every-day"}, nil)
	codes := map[int]int{}
	for i := 0; i < 12; i++ {
		codes[h.do("POST", "/v1/auth/login", map[string]any{"email": "rl@example.com", "password": "wrong-password"}, nil)]++
	}
	if codes[http.StatusUnauthorized] != 10 || codes[http.StatusTooManyRequests] != 2 {
		t.Fatalf("codes = %v", codes)
	}
}
