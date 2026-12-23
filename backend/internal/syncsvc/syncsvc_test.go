package syncsvc

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/pruthvipanchal/accretion/backend/internal/domain"
	"github.com/pruthvipanchal/accretion/backend/internal/store"
	"github.com/pruthvipanchal/accretion/backend/internal/store/memstore"
)

const (
	user  = "aaaaaaaa-0000-4000-8000-000000000001"
	habit = "bbbbbbbb-0000-4000-8000-000000000001"
	entry = "cccccccc-0000-4000-8000-000000000001"
	mood  = "dddddddd-0000-4000-8000-000000000001"
)

func hlc(t time.Time, c int, node string) string {
	return fmt.Sprintf("%013d-%04d-%s", t.UnixMilli(), c, node)
}

func raw(v any) json.RawMessage {
	b, _ := json.Marshal(v)
	return b
}

func setup(t *testing.T) (*Service, time.Time) {
	t.Helper()
	s := memstore.New()
	now := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	if err := s.CreateUser(context.Background(), store.User{ID: user, Email: "a@b.co", Timezone: "UTC", CreatedAt: now, UpdatedAt: now}); err != nil {
		t.Fatal(err)
	}
	return &Service{Store: s, Now: func() time.Time { return now }}, now
}

func TestTwoDevicesConverge(t *testing.T) {
	svc, now := setup(t)
	ctx := context.Background()
	h := map[string]any{"id": habit, "name": "  Read  ", "kind": "build", "measure": "check", "target": 7, "schedule": map[string]any{"type": "daily"}, "startDate": "2026-12-01"}

	// Phone creates the habit and logs today while offline, then syncs.
	phone, err := svc.Sync(ctx, user, Request{Mutations: []Mutation{
		{Entity: store.EntityHabit, ID: habit, Op: store.OpUpsert, HLC: hlc(now.Add(-time.Hour), 0, "phone"), Data: raw(h)},
		{Entity: store.EntityEntry, ID: entry, Op: store.OpUpsert, HLC: hlc(now.Add(-time.Hour), 1, "phone"),
			Data: raw(map[string]any{"id": entry, "habitId": habit, "date": "2026-12-09", "value": 1, "timeOfDay": 480})},
	}})
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range phone.Results {
		if r.Status != store.StatusApplied {
			t.Fatalf("phone results = %+v", phone.Results)
		}
	}
	if len(phone.Changes) != 2 || phone.Cursor != phone.Changes[1].Seq {
		t.Fatalf("phone pull = %+v", phone)
	}
	var stored domain.Habit
	_ = json.Unmarshal(phone.Changes[0].Data, &stored)
	if stored.Name != "Read" || stored.Target != 1 {
		t.Fatalf("server must store the normalised document: %+v", stored)
	}

	// Laptop renames with a newer clock; a stale rename from earlier loses.
	h["name"] = "Read 20 pages"
	h2 := map[string]any{}
	for k, v := range h {
		h2[k] = v
	}
	h2["name"] = "Old name"
	laptop, err := svc.Sync(ctx, user, Request{Mutations: []Mutation{
		{Entity: store.EntityHabit, ID: habit, Op: store.OpUpsert, HLC: hlc(now, 0, "laptop"), Data: raw(h)},
		{Entity: store.EntityHabit, ID: habit, Op: store.OpUpsert, HLC: hlc(now.Add(-2*time.Hour), 0, "tablet"), Data: raw(h2)},
	}})
	if err != nil {
		t.Fatal(err)
	}
	if laptop.Results[0].Status != store.StatusApplied || laptop.Results[1].Status != store.StatusStale {
		t.Fatalf("laptop results = %+v", laptop.Results)
	}

	// Phone pulls from its cursor and sees only the rename.
	again, err := svc.Sync(ctx, user, Request{Cursor: phone.Cursor})
	if err != nil {
		t.Fatal(err)
	}
	if len(again.Changes) != 1 || again.Changes[0].Entity != store.EntityHabit {
		t.Fatalf("incremental pull = %+v", again.Changes)
	}
	_ = json.Unmarshal(again.Changes[0].Data, &stored)
	if stored.Name != "Read 20 pages" {
		t.Fatalf("converged name = %q", stored.Name)
	}
}

func TestValidationAndSkew(t *testing.T) {
	svc, now := setup(t)
	ctx := context.Background()
	good := map[string]any{"id": habit, "name": "Read", "schedule": map[string]any{"type": "daily"}, "startDate": "2026-12-01"}
	bad := map[string]any{"id": habit, "name": "", "schedule": map[string]any{"type": "daily"}, "startDate": "2026-12-01"}
	resp, err := svc.Sync(ctx, user, Request{Mutations: []Mutation{
		{Entity: store.EntityHabit, ID: habit, Op: store.OpUpsert, HLC: "garbage", Data: raw(good)},
		{Entity: store.EntityHabit, ID: habit, Op: store.OpUpsert, HLC: hlc(now.Add(time.Hour), 0, "x"), Data: raw(good)},
		{Entity: store.EntityHabit, ID: habit, Op: store.OpUpsert, HLC: hlc(now, 0, "x"), Data: raw(bad)},
		{Entity: store.EntityHabit, ID: "not-a-uuid", Op: store.OpUpsert, HLC: hlc(now, 0, "x"), Data: raw(good)},
		{Entity: store.EntityHabit, ID: entry, Op: store.OpUpsert, HLC: hlc(now, 0, "x"), Data: raw(good)},
		{Entity: "journal", ID: habit, Op: store.OpUpsert, HLC: hlc(now, 0, "x"), Data: raw(good)},
		{Entity: store.EntityHabit, ID: habit, Op: "merge", HLC: hlc(now, 0, "x"), Data: raw(good)},
		{Entity: store.EntityEntry, ID: entry, Op: store.OpUpsert, HLC: hlc(now, 1, "x"),
			Data: raw(map[string]any{"id": entry, "habitId": habit, "date": "2027-01-30", "value": 1})},
		{Entity: store.EntityHabit, ID: habit, Op: store.OpUpsert, HLC: hlc(now, 2, "x"), Data: raw(good)},
	}})
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"invalid_hlc", "clock_skew", "invalid_habit", "invalid_id", "id_mismatch", "invalid_entity", "invalid_op", "invalid_entry", ""}
	for i, r := range resp.Results {
		got := r.Error
		if len(got) > len(want[i]) {
			got = got[:len(want[i])]
		}
		if got != want[i] {
			t.Errorf("mutation %d: error %q, want prefix %q (%+v)", i, r.Error, want[i], r)
		}
	}
	if resp.Results[8].Status != store.StatusApplied {
		t.Fatalf("valid mutation should apply: %+v", resp.Results[8])
	}
	tooMany := make([]Mutation, MaxMutations+1)
	if _, err := svc.Sync(ctx, user, Request{Mutations: tooMany}); err == nil {
		t.Fatal("expected batch size error")
	}
}

func TestDeleteWinsOverLateUpsert(t *testing.T) {
	svc, now := setup(t)
	ctx := context.Background()
	h := map[string]any{"id": habit, "name": "Read", "schedule": map[string]any{"type": "daily"}, "startDate": "2026-12-01"}
	e := map[string]any{"id": entry, "habitId": habit, "date": "2026-12-09", "value": 1}
	_, _ = svc.Sync(ctx, user, Request{Mutations: []Mutation{
		{Entity: store.EntityHabit, ID: habit, Op: store.OpUpsert, HLC: hlc(now, 0, "a"), Data: raw(h)},
		{Entity: store.EntityEntry, ID: entry, Op: store.OpUpsert, HLC: hlc(now, 1, "a"), Data: raw(e)},
	}})
	resp, _ := svc.Sync(ctx, user, Request{Mutations: []Mutation{
		{Entity: store.EntityEntry, ID: entry, Op: store.OpDelete, HLC: hlc(now, 5, "b")},
		{Entity: store.EntityEntry, ID: entry, Op: store.OpUpsert, HLC: hlc(now, 3, "a"), Data: raw(e)},
	}})
	if resp.Results[0].Status != store.StatusApplied || resp.Results[1].Status != store.StatusStale {
		t.Fatalf("results = %+v", resp.Results)
	}
	snap, _ := svc.Store.Snapshot(ctx, user)
	if len(snap.Entries) != 0 {
		t.Fatalf("entry resurrected: %+v", snap.Entries)
	}
}

func TestMoodSync(t *testing.T) {
	svc, now := setup(t)
	ctx := context.Background()
	doc := func(over map[string]any) json.RawMessage {
		m := map[string]any{"id": mood, "date": "2026-12-09", "mood": 4}
		for k, v := range over {
			m[k] = v
		}
		return raw(m)
	}
	resp, err := svc.Sync(ctx, user, Request{Mutations: []Mutation{
		{Entity: store.EntityMood, ID: mood, Op: store.OpUpsert, HLC: hlc(now, 0, "x"), Data: doc(map[string]any{"mood": 0})},
		{Entity: store.EntityMood, ID: mood, Op: store.OpUpsert, HLC: hlc(now, 1, "x"), Data: doc(map[string]any{"mood": 6})},
		{Entity: store.EntityMood, ID: mood, Op: store.OpUpsert, HLC: hlc(now, 2, "x"), Data: doc(map[string]any{"energy": 9})},
		{Entity: store.EntityMood, ID: mood, Op: store.OpUpsert, HLC: hlc(now, 3, "x"), Data: doc(map[string]any{"date": "2027-01-30"})},
		{Entity: store.EntityMood, ID: entry, Op: store.OpUpsert, HLC: hlc(now, 4, "x"), Data: doc(nil)},
		{Entity: store.EntityMood, ID: mood, Op: store.OpUpsert, HLC: hlc(now, 5, "x"), Data: doc(map[string]any{"energy": 2, "note": "  long day  ", "extra": true})},
	}})
	if err != nil {
		t.Fatal(err)
	}
	for i, want := range []string{"invalid_mood", "invalid_mood", "invalid_mood", "invalid_mood", "id_mismatch", ""} {
		if got := resp.Results[i]; !strings.HasPrefix(got.Error, want) || (want == "") != (got.Status == store.StatusApplied) {
			t.Errorf("mutation %d = %+v, want %q", i, got, want)
		}
	}
	// The server stores the canonical document: trimmed, and without fields it doesn't know.
	if len(resp.Changes) != 1 || string(resp.Changes[0].Data) != `{"id":"`+mood+`","date":"2026-12-09","mood":4,"energy":2,"note":"long day"}` {
		t.Fatalf("changes = %+v", resp.Changes)
	}
	resp, err = svc.Sync(ctx, user, Request{Cursor: resp.Cursor, Mutations: []Mutation{{Entity: store.EntityMood, ID: mood, Op: store.OpDelete, HLC: hlc(now, 6, "x")}}})
	if err != nil || resp.Results[0].Status != store.StatusApplied || len(resp.Changes) != 1 || !resp.Changes[0].Deleted {
		t.Fatalf("delete = %+v %v", resp, err)
	}
}
