// Package store defines Accretion's persistence port. Adapters live in
// subpackages: memstore (in-memory with optional file snapshots) and
// postgres (database/sql). Both are held to the same behaviour by the
// shared conformance suite in storetest.
package store

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/pruthvipanchal/accretion/backend/internal/domain"
)

// Sentinel errors shared by every adapter.
var (
	ErrNotFound      = errors.New("not found")
	ErrConflict      = errors.New("already exists")
	ErrTokenReused   = errors.New("refresh token reuse detected")
	ErrTokenInactive = errors.New("refresh token expired or revoked")
)

// User is an account.
type User struct {
	ID           string    `json:"id"`
	Email        string    `json:"email"`
	PasswordHash string    `json:"-"`
	DisplayName  string    `json:"displayName"`
	Timezone     string    `json:"timezone"`
	WeekStart    int       `json:"weekStart"`
	CreatedAt    time.Time `json:"createdAt"`
	UpdatedAt    time.Time `json:"updatedAt"`
}

// RefreshToken is a long-lived, single-use session credential. Only its
// SHA-256 hash is stored. Tokens rotate on every use; all tokens descended
// from one login share a FamilyID so reuse of a rotated token (a sign of
// theft) can revoke the whole family.
type RefreshToken struct {
	ID         string
	UserID     string
	FamilyID   string
	Hash       []byte
	ExpiresAt  time.Time
	RevokedAt  *time.Time
	ReplacedBy string // set when the token was rotated (vs. revoked by logout)
	CreatedAt  time.Time
	UserAgent  string
}

// Entity is a synced document type.
type Entity string

const (
	EntityHabit Entity = "habit"
	EntityEntry Entity = "entry"
	EntityMood  Entity = "mood"
)

// Known reports whether e is a document type this server can store.
func (e Entity) Known() bool {
	return e == EntityHabit || e == EntityEntry || e == EntityMood
}

// Op is a sync mutation operation.
type Op string

const (
	OpUpsert Op = "upsert"
	OpDelete Op = "delete"
)

// Mutation is a validated client write, ready to apply with
// last-writer-wins semantics keyed on HLC.
type Mutation struct {
	Entity Entity
	ID     string
	Op     Op
	HLC    string
	// Data is the canonical JSON document (nil for deletes).
	Data json.RawMessage
	// HabitID and Day index entries, and Day indexes moods. They are zero
	// for documents without one.
	HabitID string
	Day     domain.Date
}

// Mutation outcomes.
const (
	StatusApplied  = "applied"
	StatusStale    = "stale"    // an equal or newer version already exists
	StatusRejected = "rejected" // invalid or not allowed
)

// MutationResult reports what happened to one mutation.
type MutationResult struct {
	Entity Entity `json:"entity"`
	ID     string `json:"id"`
	Status string `json:"status"`
	Error  string `json:"error,omitempty"`
	Seq    int64  `json:"seq,omitempty"`
}

// Change is a document version a client has not seen yet.
type Change struct {
	Entity  Entity          `json:"entity"`
	ID      string          `json:"id"`
	Deleted bool            `json:"deleted"`
	HLC     string          `json:"hlc"`
	Seq     int64           `json:"seq"`
	Data    json.RawMessage `json:"data,omitempty"`
}

// Snapshot is everything a user has live (not deleted) at one moment.
type Snapshot struct {
	Habits  []domain.Habit
	Entries []domain.Entry
	Moods   []domain.Mood
	// Seq is the highest seq the user has, which doubles as a cache version.
	Seq int64
}

// PushSubscription is a browser Web Push endpoint.
type PushSubscription struct {
	UserID    string    `json:"-"`
	Endpoint  string    `json:"endpoint"`
	P256dh    string    `json:"p256dh"`
	Auth      string    `json:"auth"`
	CreatedAt time.Time `json:"createdAt"`
}

// ReminderCandidate is a habit with reminders plus its owner's calendar
// settings, as needed by the reminder dispatcher.
type ReminderCandidate struct {
	UserID    string
	Timezone  string
	WeekStart int
	Habit     domain.Habit
}

// CoachReview is a cached AI weekly review.
type CoachReview struct {
	UserID    string      `json:"-"`
	WeekStart domain.Date `json:"weekStart"`
	Content   string      `json:"content"`
	Model     string      `json:"model"`
	CreatedAt time.Time   `json:"createdAt"`
}

// Store is the persistence port.
type Store interface {
	CreateUser(ctx context.Context, u User) error
	UserByEmail(ctx context.Context, email string) (User, error)
	UserByID(ctx context.Context, id string) (User, error)
	UpdateUser(ctx context.Context, u User) error

	CreateRefreshToken(ctx context.Context, t RefreshToken) error
	// RotateRefreshToken atomically retires the token with oldHash and
	// stores next in the same family. Asking again with the same next token
	// before that one is used is a retry after a lost answer: it succeeds and
	// changes nothing. Any other use of a rotated token revokes the family
	// and returns ErrTokenReused.
	RotateRefreshToken(ctx context.Context, oldHash []byte, next RefreshToken, now time.Time) (RefreshToken, error)
	RevokeRefreshFamily(ctx context.Context, hash []byte, now time.Time) error

	// ApplyMutations applies writes for one user atomically and in order.
	// Each mutation wins only if its HLC is newer than the stored one.
	ApplyMutations(ctx context.Context, userID string, muts []Mutation) ([]MutationResult, error)
	// ChangesSince returns up to limit changes with seq > cursor in seq
	// order, the new cursor, and whether more remain.
	ChangesSince(ctx context.Context, userID string, cursor int64, limit int) ([]Change, int64, bool, error)
	// Snapshot returns the user's live (non-deleted) documents.
	Snapshot(ctx context.Context, userID string) (Snapshot, error)
	// EntriesOn returns live entries for one habit on one day.
	EntriesOn(ctx context.Context, userID, habitID string, day domain.Date) ([]domain.Entry, error)

	SavePushSubscription(ctx context.Context, s PushSubscription) error
	DeletePushSubscription(ctx context.Context, userID, endpoint string) error
	PushSubscriptions(ctx context.Context, userID string) ([]PushSubscription, error)
	ReminderCandidates(ctx context.Context) ([]ReminderCandidate, error)
	// MarkReminderSent records a reminder slot; false means it was already sent.
	MarkReminderSent(ctx context.Context, habitID string, day domain.Date, slot string) (bool, error)

	CoachReview(ctx context.Context, userID string, week domain.Date) (CoachReview, error)
	SaveCoachReview(ctx context.Context, r CoachReview) error

	Ping(ctx context.Context) error
	Close() error
}

// HLCNewer reports whether a is strictly newer than b. HLC strings are
// fixed-width ("<13-digit ms>-<4-digit counter>-<node>") so lexical order
// is causal order.
func HLCNewer(a, b string) bool { return a > b }
