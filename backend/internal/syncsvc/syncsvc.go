// Package syncsvc implements Accretion's offline-first sync protocol.
//
// Clients keep a local database and an outbox of mutations stamped with a
// hybrid logical clock (HLC). One POST /v1/sync both pushes the outbox and
// pulls every change after the client's cursor:
//
//   - each mutation is validated, then applied with last-writer-wins on HLC
//     (ties and older clocks are "stale" and leave the server copy intact);
//   - deletes are tombstones, so a late upsert can never resurrect a record;
//   - the response carries changes with seq > cursor, including the
//     client's own writes, so every device converges on the same state.
//
// See docs/sync-protocol.md for the full design.
package syncsvc

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/pruthvipanchal/accretion/backend/internal/domain"
	"github.com/pruthvipanchal/accretion/backend/internal/store"
)

// Limits.
const (
	MaxMutations = 500
	DefaultLimit = 500
	MaxLimit     = 2000
	MaxDocBytes  = 16 << 10
)

// ErrTooManyMutations is returned when a batch exceeds MaxMutations.
var ErrTooManyMutations = fmt.Errorf("at most %d mutations per request", MaxMutations)

// Mutation is a client write as it arrives on the wire.
type Mutation struct {
	Entity store.Entity    `json:"entity"`
	ID     string          `json:"id"`
	Op     store.Op        `json:"op"`
	HLC    string          `json:"hlc"`
	Data   json.RawMessage `json:"data,omitempty"`
}

// Request is the body of POST /v1/sync.
type Request struct {
	Cursor    int64      `json:"cursor"`
	Mutations []Mutation `json:"mutations"`
	Limit     int        `json:"limit,omitempty"`
}

// Response is the reply to POST /v1/sync.
type Response struct {
	Results    []store.MutationResult `json:"results"`
	Changes    []store.Change         `json:"changes"`
	Cursor     int64                  `json:"cursor"`
	HasMore    bool                   `json:"hasMore"`
	ServerTime time.Time              `json:"serverTime"`
}

// Service applies and serves sync batches.
type Service struct {
	Store store.Store
	Now   func() time.Time
	// MaxSkew bounds how far in the future a client clock may run. Without
	// it a device with a broken clock would win every conflict forever.
	MaxSkew time.Duration
	// OnApplied, when set, is called after a batch changed data.
	OnApplied func(userID string)
}

var hlcRe = regexp.MustCompile(`^(\d{13})-(\d{4})-([a-z0-9]{1,16})$`)

// ParseHLC validates an HLC string and returns its wall-clock milliseconds.
func ParseHLC(s string) (int64, bool) {
	m := hlcRe.FindStringSubmatch(s)
	if m == nil {
		return 0, false
	}
	ms, err := strconv.ParseInt(m[1], 10, 64)
	return ms, err == nil
}

func (s *Service) now() time.Time {
	if s.Now != nil {
		return s.Now().UTC()
	}
	return time.Now().UTC()
}

// Sync pushes the request's mutations and pulls newer changes.
func (s *Service) Sync(ctx context.Context, userID string, req Request) (Response, error) {
	if len(req.Mutations) > MaxMutations {
		return Response{}, ErrTooManyMutations
	}
	if req.Cursor < 0 {
		req.Cursor = 0
	}
	limit := req.Limit
	if limit <= 0 {
		limit = DefaultLimit
	}
	limit = min(limit, MaxLimit)
	now := s.now()

	results := make([]store.MutationResult, len(req.Mutations))
	var (
		valid []store.Mutation
		index []int
	)
	for i, m := range req.Mutations {
		sm, err := s.prepare(m, now)
		if err != nil {
			results[i] = store.MutationResult{Entity: m.Entity, ID: m.ID, Status: store.StatusRejected, Error: err.Error()}
			continue
		}
		valid = append(valid, sm)
		index = append(index, i)
	}
	if len(valid) > 0 {
		applied, err := s.Store.ApplyMutations(ctx, userID, valid)
		if err != nil {
			return Response{}, err
		}
		changed := false
		for j, r := range applied {
			results[index[j]] = r
			changed = changed || r.Status == store.StatusApplied
		}
		if changed && s.OnApplied != nil {
			s.OnApplied(userID)
		}
	}
	changes, cursor, more, err := s.Store.ChangesSince(ctx, userID, req.Cursor, limit)
	if err != nil {
		return Response{}, err
	}
	if changes == nil {
		changes = []store.Change{}
	}
	return Response{Results: results, Changes: changes, Cursor: cursor, HasMore: more, ServerTime: now}, nil
}

func (s *Service) prepare(m Mutation, now time.Time) (store.Mutation, error) {
	out := store.Mutation{Entity: m.Entity, ID: strings.ToLower(m.ID), Op: m.Op, HLC: m.HLC}
	if !domain.IsUUID(out.ID) {
		return out, errors.New("invalid_id")
	}
	ms, ok := ParseHLC(m.HLC)
	if !ok {
		return out, errors.New("invalid_hlc")
	}
	skew := s.MaxSkew
	if skew <= 0 {
		skew = 5 * time.Minute
	}
	if ms > now.Add(skew).UnixMilli() {
		return out, errors.New("clock_skew")
	}
	switch m.Op {
	case store.OpDelete:
		if !m.Entity.Known() {
			return out, errors.New("invalid_entity")
		}
		return out, nil
	case store.OpUpsert:
	default:
		return out, errors.New("invalid_op")
	}
	if len(m.Data) == 0 || len(m.Data) > MaxDocBytes {
		return out, errors.New("invalid_data")
	}
	dec := json.NewDecoder(bytes.NewReader(m.Data))
	switch m.Entity {
	case store.EntityHabit:
		var h domain.Habit
		if err := dec.Decode(&h); err != nil {
			return out, fmt.Errorf("invalid_data: %v", err)
		}
		h.Normalize()
		if h.ID != out.ID {
			return out, errors.New("id_mismatch")
		}
		if err := h.Validate(); err != nil {
			return out, fmt.Errorf("invalid_habit: %v", err)
		}
		b, err := json.Marshal(h)
		if err != nil {
			return out, err
		}
		out.Data = b
	case store.EntityEntry:
		var e domain.Entry
		if err := dec.Decode(&e); err != nil {
			return out, fmt.Errorf("invalid_data: %v", err)
		}
		e.Normalize()
		if e.ID != out.ID {
			return out, errors.New("id_mismatch")
		}
		if err := e.Validate(); err != nil {
			return out, fmt.Errorf("invalid_entry: %v", err)
		}
		// Local "today" can be up to a day ahead of UTC.
		if e.Date > domain.DateOf(now, time.UTC)+1 {
			return out, errors.New("invalid_entry: date is in the future")
		}
		b, err := json.Marshal(e)
		if err != nil {
			return out, err
		}
		out.Data, out.HabitID, out.Day = b, e.HabitID, e.Date
	case store.EntityMood:
		var md domain.Mood
		if err := dec.Decode(&md); err != nil {
			return out, fmt.Errorf("invalid_data: %v", err)
		}
		md.Normalize()
		if md.ID != out.ID {
			return out, errors.New("id_mismatch")
		}
		if err := md.Validate(); err != nil {
			return out, fmt.Errorf("invalid_mood: %v", err)
		}
		if md.Date > domain.DateOf(now, time.UTC)+1 {
			return out, errors.New("invalid_mood: date is in the future")
		}
		b, err := json.Marshal(md)
		if err != nil {
			return out, err
		}
		out.Data, out.Day = b, md.Date
	default:
		return out, errors.New("invalid_entity")
	}
	return out, nil
}
