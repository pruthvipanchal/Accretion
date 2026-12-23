// Package memstore is an in-memory Store with optional JSON snapshots on
// disk. It needs no infrastructure, which makes `go run ./cmd/api` work out
// of the box, and it doubles as the reference adapter for the store
// conformance suite. Writes are serialised by a single mutex.
package memstore

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/pruthvipanchal/accretion/backend/internal/domain"
	"github.com/pruthvipanchal/accretion/backend/internal/store"
)

type record struct {
	UserID  string          `json:"userId"`
	Entity  store.Entity    `json:"entity"`
	ID      string          `json:"id"`
	HabitID string          `json:"habitId,omitempty"`
	Day     domain.Date     `json:"day,omitempty"`
	HLC     string          `json:"hlc"`
	Deleted bool            `json:"deleted"`
	Seq     int64           `json:"seq"`
	Data    json.RawMessage `json:"data,omitempty"`
}

type state struct {
	Version   int                               `json:"version"`
	Seq       int64                             `json:"seq"`
	Users     map[string]store.User             `json:"users"`
	Passwords map[string]string                 `json:"passwords"`
	Tokens    map[string]store.RefreshToken     `json:"tokens"`
	Records   map[string]*record                `json:"records"`
	Push      map[string]store.PushSubscription `json:"push"`
	Reminders map[string]time.Time              `json:"reminders"`
	Reviews   map[string]store.CoachReview      `json:"reviews"`
}

// Store is the in-memory adapter.
type Store struct {
	mu     sync.RWMutex
	st     state
	emails map[string]string             // lower(email) → user id
	byUser map[string]map[string]*record // user id → record key → record
	path   string
	dirty  bool
	stop   chan struct{}
	done   chan struct{}
}

var _ store.Store = (*Store)(nil)

// New returns an empty, purely in-memory store.
func New() *Store {
	s := &Store{st: state{
		Version:   1,
		Users:     map[string]store.User{},
		Passwords: map[string]string{},
		Tokens:    map[string]store.RefreshToken{},
		Records:   map[string]*record{},
		Push:      map[string]store.PushSubscription{},
		Reminders: map[string]time.Time{},
		Reviews:   map[string]store.CoachReview{},
	}}
	s.reindex()
	return s
}

// Open returns a store persisted to a JSON snapshot at path, loading it if
// it exists. Dirty state is flushed every second and on Close.
func Open(path string) (*Store, error) {
	s := New()
	s.path = path
	b, err := os.ReadFile(path)
	switch {
	case err == nil:
		var st state
		if err := json.Unmarshal(b, &st); err != nil {
			return nil, fmt.Errorf("memstore: decode %s: %w", path, err)
		}
		fill := New().st
		if st.Users == nil {
			st.Users = fill.Users
		}
		if st.Passwords == nil {
			st.Passwords = fill.Passwords
		}
		if st.Tokens == nil {
			st.Tokens = fill.Tokens
		}
		if st.Records == nil {
			st.Records = fill.Records
		}
		if st.Push == nil {
			st.Push = fill.Push
		}
		if st.Reminders == nil {
			st.Reminders = fill.Reminders
		}
		if st.Reviews == nil {
			st.Reviews = fill.Reviews
		}
		s.st = st
		s.reindex()
	case os.IsNotExist(err):
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			return nil, err
		}
	default:
		return nil, err
	}
	s.stop, s.done = make(chan struct{}), make(chan struct{})
	go s.flushLoop()
	return s, nil
}

func (s *Store) reindex() {
	s.emails = map[string]string{}
	for id, u := range s.st.Users {
		s.emails[strings.ToLower(u.Email)] = id
	}
	s.byUser = map[string]map[string]*record{}
	for k, r := range s.st.Records {
		s.index(k, r)
	}
}

func (s *Store) index(key string, r *record) {
	m := s.byUser[r.UserID]
	if m == nil {
		m = map[string]*record{}
		s.byUser[r.UserID] = m
	}
	m[key] = r
}

func (s *Store) flushLoop() {
	defer close(s.done)
	t := time.NewTicker(time.Second)
	defer t.Stop()
	for {
		select {
		case <-t.C:
			_ = s.flush()
		case <-s.stop:
			_ = s.flush()
			return
		}
	}
}

func (s *Store) flush() error {
	s.mu.Lock()
	if !s.dirty || s.path == "" {
		s.mu.Unlock()
		return nil
	}
	b, err := json.Marshal(s.st)
	s.dirty = false
	s.mu.Unlock()
	if err != nil {
		return err
	}
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, s.path)
}

func (s *Store) touch() { s.dirty = true }

// Close flushes pending writes.
func (s *Store) Close() error {
	if s.stop != nil {
		close(s.stop)
		<-s.done
		s.stop = nil
	}
	return nil
}

// Ping always succeeds.
func (s *Store) Ping(context.Context) error { return nil }

func (s *Store) CreateUser(_ context.Context, u store.User) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.emails[strings.ToLower(u.Email)]; ok {
		return store.ErrConflict
	}
	if _, ok := s.st.Users[u.ID]; ok {
		return store.ErrConflict
	}
	s.st.Passwords[u.ID] = u.PasswordHash
	s.st.Users[u.ID] = u
	s.emails[strings.ToLower(u.Email)] = u.ID
	s.touch()
	return nil
}

func (s *Store) withHash(u store.User) store.User {
	u.PasswordHash = s.st.Passwords[u.ID]
	return u
}

func (s *Store) UserByEmail(_ context.Context, email string) (store.User, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	id, ok := s.emails[strings.ToLower(email)]
	if !ok {
		return store.User{}, store.ErrNotFound
	}
	return s.withHash(s.st.Users[id]), nil
}

func (s *Store) UserByID(_ context.Context, id string) (store.User, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	u, ok := s.st.Users[id]
	if !ok {
		return store.User{}, store.ErrNotFound
	}
	return s.withHash(u), nil
}

func (s *Store) UpdateUser(_ context.Context, u store.User) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	old, ok := s.st.Users[u.ID]
	if !ok {
		return store.ErrNotFound
	}
	u.Email, u.CreatedAt = old.Email, old.CreatedAt
	s.st.Users[u.ID] = u
	s.touch()
	return nil
}

func (s *Store) CreateRefreshToken(_ context.Context, t store.RefreshToken) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.st.Tokens[hex.EncodeToString(t.Hash)] = t
	s.touch()
	return nil
}

func (s *Store) RotateRefreshToken(_ context.Context, oldHash []byte, next store.RefreshToken, now time.Time) (store.RefreshToken, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	key, nextKey := hex.EncodeToString(oldHash), hex.EncodeToString(next.Hash)
	old, ok := s.st.Tokens[key]
	if !ok {
		return store.RefreshToken{}, store.ErrNotFound
	}
	same, taken := s.st.Tokens[nextKey]
	if old.RevokedAt != nil {
		if old.ReplacedBy != "" {
			if taken && same.ID == old.ReplacedBy && same.RevokedAt == nil && now.Before(same.ExpiresAt) {
				return same, nil
			}
			s.revokeFamily(old.FamilyID, now)
			s.touch()
			return store.RefreshToken{}, store.ErrTokenReused
		}
		return store.RefreshToken{}, store.ErrTokenInactive
	}
	if !now.Before(old.ExpiresAt) || taken {
		return store.RefreshToken{}, store.ErrTokenInactive
	}
	old.RevokedAt, old.ReplacedBy = &now, next.ID
	s.st.Tokens[key] = old
	next.UserID, next.FamilyID = old.UserID, old.FamilyID
	s.st.Tokens[nextKey] = next
	s.touch()
	return next, nil
}

func (s *Store) revokeFamily(family string, now time.Time) {
	for k, t := range s.st.Tokens {
		if t.FamilyID == family && t.RevokedAt == nil {
			t.RevokedAt = &now
			s.st.Tokens[k] = t
		}
	}
}

func (s *Store) RevokeRefreshFamily(_ context.Context, hash []byte, now time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	t, ok := s.st.Tokens[hex.EncodeToString(hash)]
	if !ok {
		return store.ErrNotFound
	}
	s.revokeFamily(t.FamilyID, now)
	s.touch()
	return nil
}

func recordKey(e store.Entity, id string) string { return string(e) + ":" + id }

func (s *Store) ApplyMutations(_ context.Context, userID string, muts []store.Mutation) ([]store.MutationResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]store.MutationResult, len(muts))
	for i, m := range muts {
		res := store.MutationResult{Entity: m.Entity, ID: m.ID}
		key := recordKey(m.Entity, m.ID)
		existing := s.st.Records[key]
		switch {
		case existing != nil && existing.UserID != userID:
			res.Status, res.Error = store.StatusRejected, "forbidden"
		case existing != nil && !store.HLCNewer(m.HLC, existing.HLC):
			res.Status = store.StatusStale
		case m.Entity == store.EntityEntry && m.Op == store.OpUpsert && !s.ownsHabit(userID, m.HabitID):
			res.Status, res.Error = store.StatusRejected, "unknown_habit"
		default:
			s.st.Seq++
			rec := &record{UserID: userID, Entity: m.Entity, ID: m.ID, HabitID: m.HabitID, Day: m.Day,
				HLC: m.HLC, Deleted: m.Op == store.OpDelete, Seq: s.st.Seq}
			if m.Op == store.OpUpsert {
				rec.Data = append(json.RawMessage(nil), m.Data...)
			} else if existing != nil {
				rec.HabitID, rec.Day = existing.HabitID, existing.Day
			}
			s.st.Records[key] = rec
			s.index(key, rec)
			res.Status, res.Seq = store.StatusApplied, rec.Seq
			s.touch()
		}
		out[i] = res
	}
	return out, nil
}

func (s *Store) ownsHabit(userID, habitID string) bool {
	r := s.st.Records[recordKey(store.EntityHabit, habitID)]
	return r != nil && r.UserID == userID
}

func (s *Store) ChangesSince(_ context.Context, userID string, cursor int64, limit int) ([]store.Change, int64, bool, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var out []store.Change
	for _, r := range s.byUser[userID] {
		if r.Seq > cursor {
			out = append(out, store.Change{Entity: r.Entity, ID: r.ID, Deleted: r.Deleted, HLC: r.HLC, Seq: r.Seq, Data: r.Data})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Seq < out[j].Seq })
	more := len(out) > limit
	if more {
		out = out[:limit]
	}
	if len(out) > 0 {
		cursor = out[len(out)-1].Seq
	}
	return out, cursor, more, nil
}

func (s *Store) Snapshot(_ context.Context, userID string) (store.Snapshot, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var out store.Snapshot
	for _, r := range s.byUser[userID] {
		out.Seq = max(out.Seq, r.Seq)
		if r.Deleted {
			continue
		}
		switch r.Entity {
		case store.EntityHabit:
			var h domain.Habit
			if err := json.Unmarshal(r.Data, &h); err != nil {
				return store.Snapshot{}, err
			}
			out.Habits = append(out.Habits, h)
		case store.EntityEntry:
			var e domain.Entry
			if err := json.Unmarshal(r.Data, &e); err != nil {
				return store.Snapshot{}, err
			}
			out.Entries = append(out.Entries, e)
		case store.EntityMood:
			var m domain.Mood
			if err := json.Unmarshal(r.Data, &m); err != nil {
				return store.Snapshot{}, err
			}
			out.Moods = append(out.Moods, m)
		}
	}
	sortHabits(out.Habits)
	sort.Slice(out.Entries, func(i, j int) bool {
		if out.Entries[i].Date != out.Entries[j].Date {
			return out.Entries[i].Date < out.Entries[j].Date
		}
		return out.Entries[i].ID < out.Entries[j].ID
	})
	sort.Slice(out.Moods, func(i, j int) bool {
		if out.Moods[i].Date != out.Moods[j].Date {
			return out.Moods[i].Date < out.Moods[j].Date
		}
		return out.Moods[i].ID < out.Moods[j].ID
	})
	return out, nil
}

func sortHabits(hs []domain.Habit) {
	sort.Slice(hs, func(i, j int) bool {
		if hs[i].SortOrder != hs[j].SortOrder {
			return hs[i].SortOrder < hs[j].SortOrder
		}
		return hs[i].ID < hs[j].ID
	})
}

func (s *Store) EntriesOn(_ context.Context, userID, habitID string, day domain.Date) ([]domain.Entry, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var out []domain.Entry
	for _, r := range s.byUser[userID] {
		if r.Entity != store.EntityEntry || r.Deleted || r.HabitID != habitID || r.Day != day {
			continue
		}
		var e domain.Entry
		if err := json.Unmarshal(r.Data, &e); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, nil
}

func (s *Store) SavePushSubscription(_ context.Context, sub store.PushSubscription) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.st.Push[sub.Endpoint] = sub
	s.touch()
	return nil
}

func (s *Store) DeletePushSubscription(_ context.Context, userID, endpoint string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if sub, ok := s.st.Push[endpoint]; ok && (userID == "" || sub.UserID == userID) {
		delete(s.st.Push, endpoint)
		s.touch()
	}
	return nil
}

func (s *Store) PushSubscriptions(_ context.Context, userID string) ([]store.PushSubscription, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var out []store.PushSubscription
	for _, sub := range s.st.Push {
		if sub.UserID == userID {
			out = append(out, sub)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Endpoint < out[j].Endpoint })
	return out, nil
}

func (s *Store) ReminderCandidates(context.Context) ([]store.ReminderCandidate, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var out []store.ReminderCandidate
	for _, r := range s.st.Records {
		if r.Entity != store.EntityHabit || r.Deleted {
			continue
		}
		var h domain.Habit
		if err := json.Unmarshal(r.Data, &h); err != nil {
			return nil, err
		}
		if len(h.Reminders) == 0 {
			continue
		}
		u := s.st.Users[r.UserID]
		out = append(out, store.ReminderCandidate{UserID: r.UserID, Timezone: u.Timezone, WeekStart: u.WeekStart, Habit: h})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Habit.ID < out[j].Habit.ID })
	return out, nil
}

func (s *Store) MarkReminderSent(_ context.Context, habitID string, day domain.Date, slot string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	key := habitID + "|" + day.String() + "|" + slot
	if _, ok := s.st.Reminders[key]; ok {
		return false, nil
	}
	s.st.Reminders[key] = time.Now().UTC()
	// Keep the idempotency log bounded.
	if len(s.st.Reminders) > 50000 {
		cutoff := time.Now().Add(-72 * time.Hour)
		for k, t := range s.st.Reminders {
			if t.Before(cutoff) {
				delete(s.st.Reminders, k)
			}
		}
	}
	s.touch()
	return true, nil
}

func reviewKey(userID string, week domain.Date) string { return userID + "|" + week.String() }

func (s *Store) CoachReview(_ context.Context, userID string, week domain.Date) (store.CoachReview, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	r, ok := s.st.Reviews[reviewKey(userID, week)]
	if !ok {
		return store.CoachReview{}, store.ErrNotFound
	}
	return r, nil
}

func (s *Store) SaveCoachReview(_ context.Context, r store.CoachReview) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.st.Reviews[reviewKey(r.UserID, r.WeekStart)] = r
	s.touch()
	return nil
}
