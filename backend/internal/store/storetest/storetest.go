// Package storetest is a conformance suite every store adapter must pass.
package storetest

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/pruthvipanchal/accretion/backend/internal/domain"
	"github.com/pruthvipanchal/accretion/backend/internal/store"
)

// Opener returns a fresh, empty store for one subtest.
type Opener func(t *testing.T) store.Store

var counter int

func uid(prefix string) string {
	counter++
	return fmt.Sprintf("%s-0000-4000-8000-%012d", prefix, counter)
}

func hlc(ms int64, c int) string { return fmt.Sprintf("%013d-%04d-test", ms, c) }

func habitDoc(t *testing.T, id string, reminders ...string) json.RawMessage {
	t.Helper()
	h := domain.Habit{ID: id, Name: "Read", Kind: domain.KindBuild, Measure: domain.MeasureCheck, Target: 1,
		Schedule: domain.Schedule{Type: domain.ScheduleDaily}, StartDate: domain.MustDate("2026-12-01"), Reminders: reminders}
	b, err := json.Marshal(h)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func entryDoc(t *testing.T, id, habitID string, day domain.Date, v float64) json.RawMessage {
	t.Helper()
	b, err := json.Marshal(domain.Entry{ID: id, HabitID: habitID, Date: day, Value: v})
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func moodDoc(t *testing.T, id string, day domain.Date, mood int) json.RawMessage {
	t.Helper()
	b, err := json.Marshal(domain.Mood{ID: id, Date: day, Mood: mood, Energy: 3})
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func newUser(t *testing.T, s store.Store, email string) store.User {
	t.Helper()
	now := time.Now().UTC().Truncate(time.Millisecond)
	u := store.User{ID: uid("aaaaaaaa"), Email: email, PasswordHash: "hash:" + email, DisplayName: "Test",
		Timezone: "Asia/Kolkata", WeekStart: 1, CreatedAt: now, UpdatedAt: now}
	if err := s.CreateUser(context.Background(), u); err != nil {
		t.Fatal(err)
	}
	return u
}

// Run executes the suite.
func Run(t *testing.T, open Opener) {
	ctx := context.Background()

	t.Run("users", func(t *testing.T) {
		s := open(t)
		u := newUser(t, s, "Pruthvi@Example.com")
		dup := u
		dup.ID = uid("aaaaaaaa")
		dup.Email = "pruthvi@example.COM"
		if err := s.CreateUser(ctx, dup); !errors.Is(err, store.ErrConflict) {
			t.Fatalf("duplicate email: %v", err)
		}
		got, err := s.UserByEmail(ctx, "PRUTHVI@example.com")
		if err != nil || got.ID != u.ID || got.PasswordHash != u.PasswordHash {
			t.Fatalf("by email = %+v, %v", got, err)
		}
		if _, err := s.UserByID(ctx, uid("bbbbbbbb")); !errors.Is(err, store.ErrNotFound) {
			t.Fatalf("missing user: %v", err)
		}
		got.Timezone, got.WeekStart, got.DisplayName = "Europe/Berlin", 0, "P"
		if err := s.UpdateUser(ctx, got); err != nil {
			t.Fatal(err)
		}
		again, _ := s.UserByID(ctx, u.ID)
		if again.Timezone != "Europe/Berlin" || again.WeekStart != 0 || again.DisplayName != "P" || again.Email != u.Email {
			t.Fatalf("update = %+v", again)
		}
	})

	t.Run("refresh rotation and reuse detection", func(t *testing.T) {
		s := open(t)
		u := newUser(t, s, "rot@example.com")
		now := time.Now().UTC().Truncate(time.Millisecond)
		t1 := store.RefreshToken{ID: uid("cccccccc"), UserID: u.ID, FamilyID: uid("dddddddd"), Hash: []byte("hash-one-000000000000000000000000"), ExpiresAt: now.Add(time.Hour), CreatedAt: now}
		if err := s.CreateRefreshToken(ctx, t1); err != nil {
			t.Fatal(err)
		}
		t2 := store.RefreshToken{ID: uid("cccccccc"), Hash: []byte("hash-two-000000000000000000000000"), ExpiresAt: now.Add(time.Hour), CreatedAt: now}
		got, err := s.RotateRefreshToken(ctx, t1.Hash, t2, now)
		if err != nil || got.UserID != u.ID || got.FamilyID != t1.FamilyID {
			t.Fatalf("rotate = %+v, %v", got, err)
		}
		// The same request again is a retry after a lost answer, not a replay.
		retry := store.RefreshToken{ID: uid("cccccccc"), Hash: t2.Hash, ExpiresAt: now.Add(9 * time.Hour), CreatedAt: now}
		if got, err := s.RotateRefreshToken(ctx, t1.Hash, retry, now); err != nil || got.UserID != u.ID || got.FamilyID != t1.FamilyID || got.ID != t2.ID || !got.ExpiresAt.Equal(t2.ExpiresAt) {
			t.Fatalf("retry = %+v, %v", got, err)
		}
		// Replaying the rotated token is theft: the whole family dies.
		t3 := store.RefreshToken{ID: uid("cccccccc"), Hash: []byte("hash-three-0000000000000000000000"), ExpiresAt: now.Add(time.Hour), CreatedAt: now}
		if _, err := s.RotateRefreshToken(ctx, t1.Hash, t3, now); !errors.Is(err, store.ErrTokenReused) {
			t.Fatalf("reuse: %v", err)
		}
		if _, err := s.RotateRefreshToken(ctx, t2.Hash, t3, now); !errors.Is(err, store.ErrTokenInactive) {
			t.Fatalf("family should be revoked: %v", err)
		}
		// The retry stops working once the token it asked for is dead or used.
		if _, err := s.RotateRefreshToken(ctx, t1.Hash, retry, now); !errors.Is(err, store.ErrTokenReused) {
			t.Fatalf("retry after the family died: %v", err)
		}
		a := store.RefreshToken{ID: uid("cccccccc"), UserID: u.ID, FamilyID: uid("dddddddd"), Hash: []byte("hash-a-00000000000000000000000000"), ExpiresAt: now.Add(time.Hour), CreatedAt: now}
		b := store.RefreshToken{ID: uid("cccccccc"), Hash: []byte("hash-b-00000000000000000000000000"), ExpiresAt: now.Add(time.Hour), CreatedAt: now}
		c := store.RefreshToken{ID: uid("cccccccc"), Hash: []byte("hash-c-00000000000000000000000000"), ExpiresAt: now.Add(time.Hour), CreatedAt: now}
		if err := s.CreateRefreshToken(ctx, a); err != nil {
			t.Fatal(err)
		}
		for _, step := range [][2]store.RefreshToken{{a, b}, {b, c}} {
			if _, err := s.RotateRefreshToken(ctx, step[0].Hash, step[1], now); err != nil {
				t.Fatal(err)
			}
		}
		if _, err := s.RotateRefreshToken(ctx, a.Hash, b, now); !errors.Is(err, store.ErrTokenReused) {
			t.Fatalf("retry of a used token: %v", err)
		}
		// A next token that exists already can't be taken over.
		d := store.RefreshToken{ID: uid("cccccccc"), UserID: u.ID, FamilyID: uid("dddddddd"), Hash: []byte("hash-d-00000000000000000000000000"), ExpiresAt: now.Add(time.Hour), CreatedAt: now}
		if err := s.CreateRefreshToken(ctx, d); err != nil {
			t.Fatal(err)
		}
		if _, err := s.RotateRefreshToken(ctx, d.Hash, store.RefreshToken{ID: uid("cccccccc"), Hash: c.Hash, ExpiresAt: now.Add(time.Hour), CreatedAt: now}, now); !errors.Is(err, store.ErrTokenInactive) {
			t.Fatalf("taken next token: %v", err)
		}
		if _, err := s.RotateRefreshToken(ctx, d.Hash, store.RefreshToken{ID: uid("cccccccc"), Hash: []byte("hash-e-00000000000000000000000000"), ExpiresAt: now.Add(time.Hour), CreatedAt: now}, now); err != nil {
			t.Fatalf("a refused request should leave the token usable: %v", err)
		}
		// Expiry and logout.
		t4 := store.RefreshToken{ID: uid("cccccccc"), UserID: u.ID, FamilyID: uid("dddddddd"), Hash: []byte("hash-four-00000000000000000000000"), ExpiresAt: now.Add(time.Minute), CreatedAt: now}
		_ = s.CreateRefreshToken(ctx, t4)
		t5 := store.RefreshToken{ID: uid("cccccccc"), Hash: []byte("hash-five-00000000000000000000000"), ExpiresAt: now.Add(time.Hour), CreatedAt: now}
		if _, err := s.RotateRefreshToken(ctx, t4.Hash, t5, now.Add(2*time.Minute)); !errors.Is(err, store.ErrTokenInactive) {
			t.Fatalf("expired: %v", err)
		}
		if err := s.RevokeRefreshFamily(ctx, t4.Hash, now); err != nil {
			t.Fatal(err)
		}
		if _, err := s.RotateRefreshToken(ctx, t4.Hash, t5, now); !errors.Is(err, store.ErrTokenInactive) {
			t.Fatalf("after logout: %v", err)
		}
		if _, err := s.RotateRefreshToken(ctx, []byte("unknown-hash-00000000000000000000"), t5, now); !errors.Is(err, store.ErrNotFound) {
			t.Fatalf("unknown: %v", err)
		}
	})

	t.Run("sync last-writer-wins", func(t *testing.T) {
		s := open(t)
		u := newUser(t, s, "sync@example.com")
		other := newUser(t, s, "other@example.com")
		hid, eid, orphan := uid("eeeeeeee"), uid("ffffffff"), uid("ffffffff")
		day := domain.MustDate("2026-12-09")

		res, err := s.ApplyMutations(ctx, u.ID, []store.Mutation{
			{Entity: store.EntityHabit, ID: hid, Op: store.OpUpsert, HLC: hlc(1000, 0), Data: habitDoc(t, hid)},
			{Entity: store.EntityEntry, ID: eid, Op: store.OpUpsert, HLC: hlc(1001, 0), Data: entryDoc(t, eid, hid, day, 1), HabitID: hid, Day: day},
			{Entity: store.EntityEntry, ID: orphan, Op: store.OpUpsert, HLC: hlc(1002, 0), Data: entryDoc(t, orphan, uid("99999999"), day, 1), HabitID: uid("99999999"), Day: day},
		})
		if err != nil {
			t.Fatal(err)
		}
		if res[0].Status != store.StatusApplied || res[1].Status != store.StatusApplied || res[2].Status != store.StatusRejected || res[2].Error != "unknown_habit" {
			t.Fatalf("first batch = %+v", res)
		}
		if res[1].Seq <= res[0].Seq {
			t.Fatalf("seq must increase: %+v", res)
		}

		// Same or older clocks lose; newer wins.
		res, _ = s.ApplyMutations(ctx, u.ID, []store.Mutation{
			{Entity: store.EntityHabit, ID: hid, Op: store.OpUpsert, HLC: hlc(1000, 0), Data: habitDoc(t, hid)},
			{Entity: store.EntityHabit, ID: hid, Op: store.OpUpsert, HLC: hlc(999, 5), Data: habitDoc(t, hid)},
			{Entity: store.EntityHabit, ID: hid, Op: store.OpUpsert, HLC: hlc(1000, 1), Data: habitDoc(t, hid, "07:30")},
		})
		if res[0].Status != store.StatusStale || res[1].Status != store.StatusStale || res[2].Status != store.StatusApplied {
			t.Fatalf("lww = %+v", res)
		}

		// Another user cannot touch these ids.
		res, _ = s.ApplyMutations(ctx, other.ID, []store.Mutation{
			{Entity: store.EntityHabit, ID: hid, Op: store.OpDelete, HLC: hlc(5000, 0)},
			{Entity: store.EntityEntry, ID: uid("ffffffff"), Op: store.OpUpsert, HLC: hlc(5000, 1), Data: entryDoc(t, eid, hid, day, 1), HabitID: hid, Day: day},
		})
		if res[0].Status != store.StatusRejected || res[0].Error != "forbidden" || res[1].Status != store.StatusRejected {
			t.Fatalf("cross-user = %+v", res)
		}

		// Delete the entry: tombstone keeps the newest clock.
		res, _ = s.ApplyMutations(ctx, u.ID, []store.Mutation{{Entity: store.EntityEntry, ID: eid, Op: store.OpDelete, HLC: hlc(2000, 0)}})
		if res[0].Status != store.StatusApplied {
			t.Fatalf("delete = %+v", res)
		}
		res, _ = s.ApplyMutations(ctx, u.ID, []store.Mutation{{Entity: store.EntityEntry, ID: eid, Op: store.OpUpsert, HLC: hlc(1500, 0), Data: entryDoc(t, eid, hid, day, 1), HabitID: hid, Day: day}})
		if res[0].Status != store.StatusStale {
			t.Fatalf("late upsert must not resurrect: %+v", res)
		}

		changes, cursor, more, err := s.ChangesSince(ctx, u.ID, 0, 100)
		if err != nil || more || len(changes) != 2 {
			t.Fatalf("changes = %+v %v %v", changes, more, err)
		}
		if changes[0].Entity != store.EntityHabit || changes[0].HLC != hlc(1000, 1) || changes[0].Deleted {
			t.Fatalf("habit change = %+v", changes[0])
		}
		if changes[1].Entity != store.EntityEntry || !changes[1].Deleted || changes[1].Seq != cursor {
			t.Fatalf("entry change = %+v cursor %d", changes[1], cursor)
		}
		var h domain.Habit
		if err := json.Unmarshal(changes[0].Data, &h); err != nil || len(h.Reminders) != 1 {
			t.Fatalf("habit data = %s %v", changes[0].Data, err)
		}
		if got, c2, _, _ := s.ChangesSince(ctx, u.ID, cursor, 100); len(got) != 0 || c2 != cursor {
			t.Fatalf("nothing new expected: %+v %d", got, c2)
		}
		if got, _, _, _ := s.ChangesSince(ctx, other.ID, 0, 100); len(got) != 0 {
			t.Fatalf("other user sees foreign data: %+v", got)
		}

		// Pagination.
		var batch []store.Mutation
		for i := 0; i < 5; i++ {
			id := uid("abababab")
			batch = append(batch, store.Mutation{Entity: store.EntityEntry, ID: id, Op: store.OpUpsert, HLC: hlc(3000, i), Data: entryDoc(t, id, hid, day-domain.Date(i), 1), HabitID: hid, Day: day - domain.Date(i)})
		}
		if _, err := s.ApplyMutations(ctx, u.ID, batch); err != nil {
			t.Fatal(err)
		}
		page, c1, more, _ := s.ChangesSince(ctx, u.ID, cursor, 3)
		if len(page) != 3 || !more {
			t.Fatalf("page 1 = %d more=%v", len(page), more)
		}
		page, _, more, _ = s.ChangesSince(ctx, u.ID, c1, 3)
		if len(page) != 2 || more {
			t.Fatalf("page 2 = %d more=%v", len(page), more)
		}

		snap, err := s.Snapshot(ctx, u.ID)
		if err != nil || len(snap.Habits) != 1 || len(snap.Entries) != 5 || len(snap.Moods) != 0 || snap.Seq < c1 {
			t.Fatalf("snapshot = %d habits, %d entries, %d moods, seq %d, %v", len(snap.Habits), len(snap.Entries), len(snap.Moods), snap.Seq, err)
		}
		on, err := s.EntriesOn(ctx, u.ID, hid, day)
		if err != nil || len(on) != 1 {
			t.Fatalf("entries on day = %+v %v", on, err)
		}
	})

	t.Run("moods", func(t *testing.T) {
		s := open(t)
		u := newUser(t, s, "mood@example.com")
		other := newUser(t, s, "mood-other@example.com")
		day := domain.MustDate("2026-12-09")
		early, late := uid("abcdabcd"), uid("abcdabcd")

		// A mood needs no habit, and the snapshot orders by day.
		res, err := s.ApplyMutations(ctx, u.ID, []store.Mutation{
			{Entity: store.EntityMood, ID: late, Op: store.OpUpsert, HLC: hlc(1000, 0), Data: moodDoc(t, late, day, 4), Day: day},
			{Entity: store.EntityMood, ID: early, Op: store.OpUpsert, HLC: hlc(1000, 1), Data: moodDoc(t, early, day-3, 2), Day: day - 3},
		})
		if err != nil || res[0].Status != store.StatusApplied || res[1].Status != store.StatusApplied {
			t.Fatalf("apply = %+v %v", res, err)
		}
		snap, err := s.Snapshot(ctx, u.ID)
		if err != nil || len(snap.Moods) != 2 || snap.Moods[0].ID != early || snap.Moods[1].Mood != 4 || snap.Moods[1].Energy != 3 || snap.Seq != res[1].Seq {
			t.Fatalf("snapshot = %+v %v", snap, err)
		}

		// Clocks and ownership work as they do for every other document.
		res, _ = s.ApplyMutations(ctx, u.ID, []store.Mutation{{Entity: store.EntityMood, ID: late, Op: store.OpUpsert, HLC: hlc(900, 0), Data: moodDoc(t, late, day, 1), Day: day}})
		if res[0].Status != store.StatusStale {
			t.Fatalf("older clock = %+v", res)
		}
		res, _ = s.ApplyMutations(ctx, other.ID, []store.Mutation{{Entity: store.EntityMood, ID: late, Op: store.OpDelete, HLC: hlc(5000, 0)}})
		if res[0].Status != store.StatusRejected || res[0].Error != "forbidden" {
			t.Fatalf("cross-user = %+v", res)
		}

		// A delete leaves a tombstone that other devices can pull.
		_, _ = s.ApplyMutations(ctx, u.ID, []store.Mutation{{Entity: store.EntityMood, ID: early, Op: store.OpDelete, HLC: hlc(2000, 0)}})
		changes, _, _, err := s.ChangesSince(ctx, u.ID, 0, 100)
		if err != nil || len(changes) != 2 {
			t.Fatalf("changes = %+v %v", changes, err)
		}
		if c := changes[1]; c.Entity != store.EntityMood || c.ID != early || !c.Deleted {
			t.Fatalf("tombstone = %+v", c)
		}
		if snap, _ := s.Snapshot(ctx, u.ID); len(snap.Moods) != 1 || snap.Seq != changes[1].Seq {
			t.Fatalf("after delete = %+v", snap)
		}
	})

	t.Run("push, reminders and reviews", func(t *testing.T) {
		s := open(t)
		u := newUser(t, s, "push@example.com")
		hid := uid("eeeeeeee")
		if _, err := s.ApplyMutations(ctx, u.ID, []store.Mutation{{Entity: store.EntityHabit, ID: hid, Op: store.OpUpsert, HLC: hlc(1, 0), Data: habitDoc(t, hid, "07:30")}}); err != nil {
			t.Fatal(err)
		}
		quiet := uid("eeeeeeee")
		_, _ = s.ApplyMutations(ctx, u.ID, []store.Mutation{{Entity: store.EntityHabit, ID: quiet, Op: store.OpUpsert, HLC: hlc(2, 0), Data: habitDoc(t, quiet)}})

		sub := store.PushSubscription{UserID: u.ID, Endpoint: "https://push.example/abc", P256dh: "key", Auth: "auth", CreatedAt: time.Now().UTC().Truncate(time.Millisecond)}
		if err := s.SavePushSubscription(ctx, sub); err != nil {
			t.Fatal(err)
		}
		sub.Auth = "auth2"
		if err := s.SavePushSubscription(ctx, sub); err != nil { // upsert by endpoint
			t.Fatal(err)
		}
		subs, _ := s.PushSubscriptions(ctx, u.ID)
		if len(subs) != 1 || subs[0].Auth != "auth2" {
			t.Fatalf("subs = %+v", subs)
		}

		cands, err := s.ReminderCandidates(ctx)
		if err != nil || len(cands) != 1 || cands[0].Habit.ID != hid || cands[0].Timezone != "Asia/Kolkata" {
			t.Fatalf("candidates = %+v %v", cands, err)
		}
		day := domain.MustDate("2026-12-09")
		first, err := s.MarkReminderSent(ctx, hid, day, "07:30")
		second, _ := s.MarkReminderSent(ctx, hid, day, "07:30")
		if err != nil || !first || second {
			t.Fatalf("reminder idempotency: %v %v %v", first, second, err)
		}

		if err := s.DeletePushSubscription(ctx, u.ID, sub.Endpoint); err != nil {
			t.Fatal(err)
		}
		if subs, _ := s.PushSubscriptions(ctx, u.ID); len(subs) != 0 {
			t.Fatalf("subscription not deleted: %+v", subs)
		}

		week := domain.MustDate("2026-12-07")
		if _, err := s.CoachReview(ctx, u.ID, week); !errors.Is(err, store.ErrNotFound) {
			t.Fatalf("missing review: %v", err)
		}
		r := store.CoachReview{UserID: u.ID, WeekStart: week, Content: "Great week", Model: "test", CreatedAt: time.Now().UTC().Truncate(time.Millisecond)}
		if err := s.SaveCoachReview(ctx, r); err != nil {
			t.Fatal(err)
		}
		r.Content = "Even better"
		if err := s.SaveCoachReview(ctx, r); err != nil {
			t.Fatal(err)
		}
		got, err := s.CoachReview(ctx, u.ID, week)
		if err != nil || got.Content != "Even better" {
			t.Fatalf("review = %+v %v", got, err)
		}
	})
}
