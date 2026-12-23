// Package postgres is the production Store adapter. It is written against
// database/sql only, so the core module stays dependency-free; the binary
// links a driver (pgx) at build time with `-tags postgres`.
package postgres

import (
	"context"
	"database/sql"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/pruthvipanchal/accretion/backend/internal/domain"
	"github.com/pruthvipanchal/accretion/backend/internal/store"
)

//go:embed migrations/*.sql
var migrationFS embed.FS

// migrationLockKey is an arbitrary constant for pg_advisory_lock so that
// replicas starting together migrate one at a time.
const migrationLockKey = 0x0acc7e7105

// Store is the Postgres adapter.
type Store struct{ db *sql.DB }

var _ store.Store = (*Store)(nil)

// New wraps db and applies pending migrations.
func New(ctx context.Context, db *sql.DB) (*Store, error) {
	if err := Migrate(ctx, db); err != nil {
		return nil, err
	}
	return &Store{db: db}, nil
}

// Migrate applies embedded migrations in order, exactly once.
func Migrate(ctx context.Context, db *sql.DB) error {
	conn, err := db.Conn(ctx)
	if err != nil {
		return err
	}
	defer conn.Close()
	if _, err := conn.ExecContext(ctx, `SELECT pg_advisory_lock($1)`, migrationLockKey); err != nil {
		return fmt.Errorf("migrate: lock: %w", err)
	}
	defer conn.ExecContext(context.Background(), `SELECT pg_advisory_unlock($1)`, migrationLockKey) //nolint:errcheck
	if _, err := conn.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS schema_migrations (
		version    INTEGER PRIMARY KEY,
		applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`); err != nil {
		return fmt.Errorf("migrate: bootstrap: %w", err)
	}
	files, err := fs.Glob(migrationFS, "migrations/*.sql")
	if err != nil {
		return err
	}
	sort.Strings(files)
	for _, f := range files {
		name := strings.TrimPrefix(f, "migrations/")
		version, err := strconv.Atoi(strings.SplitN(name, "_", 2)[0])
		if err != nil {
			return fmt.Errorf("migrate: bad file name %s", name)
		}
		var exists bool
		if err := conn.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM schema_migrations WHERE version = $1)`, version).Scan(&exists); err != nil {
			return err
		}
		if exists {
			continue
		}
		body, err := migrationFS.ReadFile(f)
		if err != nil {
			return err
		}
		tx, err := conn.BeginTx(ctx, nil)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, string(body)); err != nil {
			_ = tx.Rollback()
			return fmt.Errorf("migrate: %s: %w", name, err)
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO schema_migrations (version) VALUES ($1)`, version); err != nil {
			_ = tx.Rollback()
			return err
		}
		if err := tx.Commit(); err != nil {
			return err
		}
	}
	return nil
}

// Ping checks connectivity.
func (s *Store) Ping(ctx context.Context) error { return s.db.PingContext(ctx) }

// Close closes the pool.
func (s *Store) Close() error { return s.db.Close() }

// isUniqueViolation detects SQLSTATE 23505 without importing a driver.
func isUniqueViolation(err error) bool {
	if err == nil {
		return false
	}
	var coded interface{ SQLState() string }
	if errors.As(err, &coded) {
		return coded.SQLState() == "23505"
	}
	return strings.Contains(err.Error(), "23505") || strings.Contains(err.Error(), "duplicate key")
}

const userCols = `id::text, email, password_hash, display_name, timezone, week_start, created_at, updated_at`

func scanUser(row interface{ Scan(...any) error }) (store.User, error) {
	var u store.User
	err := row.Scan(&u.ID, &u.Email, &u.PasswordHash, &u.DisplayName, &u.Timezone, &u.WeekStart, &u.CreatedAt, &u.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return u, store.ErrNotFound
	}
	u.CreatedAt, u.UpdatedAt = u.CreatedAt.UTC(), u.UpdatedAt.UTC()
	return u, err
}

func (s *Store) CreateUser(ctx context.Context, u store.User) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO users (id, email, password_hash, display_name, timezone, week_start, created_at, updated_at)
		VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8)`,
		u.ID, u.Email, u.PasswordHash, u.DisplayName, u.Timezone, u.WeekStart, u.CreatedAt, u.UpdatedAt)
	if isUniqueViolation(err) {
		return store.ErrConflict
	}
	return err
}

func (s *Store) UserByEmail(ctx context.Context, email string) (store.User, error) {
	return scanUser(s.db.QueryRowContext(ctx, `SELECT `+userCols+` FROM users WHERE lower(email) = lower($1)`, email))
}

func (s *Store) UserByID(ctx context.Context, id string) (store.User, error) {
	if !domain.IsUUID(id) {
		return store.User{}, store.ErrNotFound
	}
	return scanUser(s.db.QueryRowContext(ctx, `SELECT `+userCols+` FROM users WHERE id = $1::uuid`, id))
}

func (s *Store) UpdateUser(ctx context.Context, u store.User) error {
	res, err := s.db.ExecContext(ctx, `UPDATE users SET display_name = $2, timezone = $3, week_start = $4, updated_at = $5 WHERE id = $1::uuid`,
		u.ID, u.DisplayName, u.Timezone, u.WeekStart, u.UpdatedAt)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return store.ErrNotFound
	}
	return nil
}

func (s *Store) CreateRefreshToken(ctx context.Context, t store.RefreshToken) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO refresh_tokens (id, user_id, family_id, token_hash, expires_at, user_agent, created_at)
		VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7)`,
		t.ID, t.UserID, t.FamilyID, t.Hash, t.ExpiresAt, t.UserAgent, t.CreatedAt)
	return err
}

func (s *Store) RotateRefreshToken(ctx context.Context, oldHash []byte, next store.RefreshToken, now time.Time) (store.RefreshToken, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return store.RefreshToken{}, err
	}
	defer tx.Rollback() //nolint:errcheck
	var (
		id, userID, family string
		expires            time.Time
		revoked            sql.NullTime
		replaced           sql.NullString
	)
	err = tx.QueryRowContext(ctx, `SELECT id::text, user_id::text, family_id::text, expires_at, revoked_at, replaced_by::text
		FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE`, oldHash).Scan(&id, &userID, &family, &expires, &revoked, &replaced)
	if errors.Is(err, sql.ErrNoRows) {
		return store.RefreshToken{}, store.ErrNotFound
	}
	if err != nil {
		return store.RefreshToken{}, err
	}
	if revoked.Valid {
		if replaced.Valid {
			err := tx.QueryRowContext(ctx, `SELECT id::text, expires_at FROM refresh_tokens
				WHERE id = $1::uuid AND token_hash = $2 AND revoked_at IS NULL AND expires_at > $3`,
				replaced.String, next.Hash, now).Scan(&next.ID, &next.ExpiresAt)
			if err == nil {
				next.UserID, next.FamilyID = userID, family
				return next, nil
			}
			if !errors.Is(err, sql.ErrNoRows) {
				return store.RefreshToken{}, err
			}
			if _, err := tx.ExecContext(ctx, `UPDATE refresh_tokens SET revoked_at = $2 WHERE family_id = $1::uuid AND revoked_at IS NULL`, family, now); err != nil {
				return store.RefreshToken{}, err
			}
			if err := tx.Commit(); err != nil {
				return store.RefreshToken{}, err
			}
			return store.RefreshToken{}, store.ErrTokenReused
		}
		return store.RefreshToken{}, store.ErrTokenInactive
	}
	if !now.Before(expires) {
		return store.RefreshToken{}, store.ErrTokenInactive
	}
	next.UserID, next.FamilyID = userID, family
	if _, err := tx.ExecContext(ctx, `UPDATE refresh_tokens SET revoked_at = $2, replaced_by = $3::uuid WHERE id = $1::uuid`, id, now, next.ID); err != nil {
		return store.RefreshToken{}, err
	}
	res, err := tx.ExecContext(ctx, `INSERT INTO refresh_tokens (id, user_id, family_id, token_hash, expires_at, user_agent, created_at)
		VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7) ON CONFLICT (token_hash) DO NOTHING`,
		next.ID, next.UserID, next.FamilyID, next.Hash, next.ExpiresAt, next.UserAgent, next.CreatedAt)
	if err != nil {
		return store.RefreshToken{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return store.RefreshToken{}, store.ErrTokenInactive // that token exists already
	}
	return next, tx.Commit()
}

func (s *Store) RevokeRefreshFamily(ctx context.Context, hash []byte, now time.Time) error {
	res, err := s.db.ExecContext(ctx, `UPDATE refresh_tokens SET revoked_at = $2
		WHERE family_id = (SELECT family_id FROM refresh_tokens WHERE token_hash = $1) AND revoked_at IS NULL`, hash, now)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		var exists bool
		if err := s.db.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM refresh_tokens WHERE token_hash = $1)`, hash).Scan(&exists); err != nil {
			return err
		}
		if !exists {
			return store.ErrNotFound
		}
	}
	return nil
}

func tableFor(e store.Entity) (string, error) {
	switch e {
	case store.EntityHabit:
		return "habits", nil
	case store.EntityEntry:
		return "entries", nil
	case store.EntityMood:
		return "moods", nil
	}
	return "", fmt.Errorf("unknown entity %q", e)
}

func (s *Store) ApplyMutations(ctx context.Context, userID string, muts []store.Mutation) ([]store.MutationResult, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback() //nolint:errcheck
	// Serialise this user's writers: seq values are then assigned and
	// committed in the same order, which keeps cursor-based pulls gap-free.
	if _, err := tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, userID); err != nil {
		return nil, err
	}
	out := make([]store.MutationResult, len(muts))
	for i, m := range muts {
		res := store.MutationResult{Entity: m.Entity, ID: m.ID}
		table, err := tableFor(m.Entity)
		if err != nil {
			return nil, err
		}
		var owner, current string
		err = tx.QueryRowContext(ctx, `SELECT user_id::text, hlc FROM `+table+` WHERE id = $1::uuid FOR UPDATE`, m.ID).Scan(&owner, &current)
		exists := err == nil
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
		switch {
		case exists && owner != userID:
			res.Status, res.Error = store.StatusRejected, "forbidden"
		case exists && !store.HLCNewer(m.HLC, current):
			res.Status = store.StatusStale
		default:
			if m.Entity == store.EntityEntry && m.Op == store.OpUpsert {
				var ok bool
				if err := tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM habits WHERE id = $1::uuid AND user_id = $2::uuid)`, m.HabitID, userID).Scan(&ok); err != nil {
					return nil, err
				}
				if !ok {
					res.Status, res.Error = store.StatusRejected, "unknown_habit"
					break
				}
			}
			seq, err := s.write(ctx, tx, userID, m)
			if err != nil {
				return nil, err
			}
			res.Status, res.Seq = store.StatusApplied, seq
		}
		out[i] = res
	}
	return out, tx.Commit()
}

func (s *Store) write(ctx context.Context, tx *sql.Tx, userID string, m store.Mutation) (int64, error) {
	var (
		seq  int64
		data any // nil → SQL NULL for deletes
	)
	deleted := m.Op == store.OpDelete
	if !deleted {
		data = string(m.Data)
	}
	var err error
	switch m.Entity {
	case store.EntityHabit:
		err = tx.QueryRowContext(ctx, `INSERT INTO habits (id, user_id, hlc, deleted, seq, data, updated_at)
			VALUES ($1::uuid, $2::uuid, $3, $4, nextval('sync_seq'), $5::jsonb, now())
			ON CONFLICT (id) DO UPDATE SET hlc = EXCLUDED.hlc, deleted = EXCLUDED.deleted, seq = EXCLUDED.seq,
				data = EXCLUDED.data, updated_at = now()
			RETURNING seq`, m.ID, userID, m.HLC, deleted, data).Scan(&seq)
	case store.EntityEntry:
		var habitID, day any
		if !deleted {
			habitID, day = m.HabitID, m.Day.String()
		}
		// On delete, keep the existing habit_id/day so tombstones stay indexed.
		err = tx.QueryRowContext(ctx, `INSERT INTO entries (id, user_id, habit_id, day, hlc, deleted, seq, data, updated_at)
			VALUES ($1::uuid, $2::uuid, $3::uuid, $4::date, $5, $6, nextval('sync_seq'), $7::jsonb, now())
			ON CONFLICT (id) DO UPDATE SET hlc = EXCLUDED.hlc, deleted = EXCLUDED.deleted, seq = EXCLUDED.seq,
				data = EXCLUDED.data, updated_at = now(),
				habit_id = COALESCE(EXCLUDED.habit_id, entries.habit_id),
				day = COALESCE(EXCLUDED.day, entries.day)
			RETURNING seq`, m.ID, userID, habitID, day, m.HLC, deleted, data).Scan(&seq)
	case store.EntityMood:
		var day any
		if !deleted {
			day = m.Day.String()
		}
		err = tx.QueryRowContext(ctx, `INSERT INTO moods (id, user_id, day, hlc, deleted, seq, data, updated_at)
			VALUES ($1::uuid, $2::uuid, $3::date, $4, $5, nextval('sync_seq'), $6::jsonb, now())
			ON CONFLICT (id) DO UPDATE SET hlc = EXCLUDED.hlc, deleted = EXCLUDED.deleted, seq = EXCLUDED.seq,
				data = EXCLUDED.data, updated_at = now(), day = COALESCE(EXCLUDED.day, moods.day)
			RETURNING seq`, m.ID, userID, day, m.HLC, deleted, data).Scan(&seq)
	default:
		return 0, fmt.Errorf("unknown entity %q", m.Entity)
	}
	return seq, err
}

func (s *Store) ChangesSince(ctx context.Context, userID string, cursor int64, limit int) ([]store.Change, int64, bool, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT entity, id, deleted, hlc, seq, data FROM (
			SELECT 'habit' AS entity, id::text AS id, deleted, hlc, seq, data::text AS data FROM habits WHERE user_id = $1::uuid AND seq > $2
			UNION ALL
			SELECT 'entry', id::text, deleted, hlc, seq, data::text FROM entries WHERE user_id = $1::uuid AND seq > $2
			UNION ALL
			SELECT 'mood', id::text, deleted, hlc, seq, data::text FROM moods WHERE user_id = $1::uuid AND seq > $2
		) c ORDER BY seq LIMIT $3`, userID, cursor, limit+1)
	if err != nil {
		return nil, cursor, false, err
	}
	defer rows.Close()
	var out []store.Change
	for rows.Next() {
		var (
			c    store.Change
			ent  string
			data sql.NullString
		)
		if err := rows.Scan(&ent, &c.ID, &c.Deleted, &c.HLC, &c.Seq, &data); err != nil {
			return nil, cursor, false, err
		}
		c.Entity = store.Entity(ent)
		if data.Valid {
			c.Data = json.RawMessage(data.String)
		}
		out = append(out, c)
	}
	if err := rows.Err(); err != nil {
		return nil, cursor, false, err
	}
	more := len(out) > limit
	if more {
		out = out[:limit]
	}
	if len(out) > 0 {
		cursor = out[len(out)-1].Seq
	}
	return out, cursor, more, nil
}

func (s *Store) Snapshot(ctx context.Context, userID string) (store.Snapshot, error) {
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	if err != nil {
		return store.Snapshot{}, err
	}
	defer tx.Rollback() //nolint:errcheck
	var out store.Snapshot
	if err := tx.QueryRowContext(ctx, `SELECT GREATEST(
			(SELECT COALESCE(max(seq), 0) FROM habits WHERE user_id = $1::uuid),
			(SELECT COALESCE(max(seq), 0) FROM entries WHERE user_id = $1::uuid),
			(SELECT COALESCE(max(seq), 0) FROM moods WHERE user_id = $1::uuid))`, userID).Scan(&out.Seq); err != nil {
		return store.Snapshot{}, err
	}
	if out.Habits, err = queryDocs[domain.Habit](ctx, tx, `SELECT data::text FROM habits WHERE user_id = $1::uuid AND NOT deleted ORDER BY (data->>'sortOrder')::float8, id`, userID); err != nil {
		return store.Snapshot{}, err
	}
	if out.Entries, err = queryDocs[domain.Entry](ctx, tx, `SELECT data::text FROM entries WHERE user_id = $1::uuid AND NOT deleted ORDER BY day, id`, userID); err != nil {
		return store.Snapshot{}, err
	}
	if out.Moods, err = queryDocs[domain.Mood](ctx, tx, `SELECT data::text FROM moods WHERE user_id = $1::uuid AND NOT deleted ORDER BY day, id`, userID); err != nil {
		return store.Snapshot{}, err
	}
	return out, tx.Commit()
}

type querier interface {
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
}

// queryDocs decodes one JSON document per row.
func queryDocs[T any](ctx context.Context, q querier, query string, args ...any) ([]T, error) {
	rows, err := q.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []T
	for rows.Next() {
		var s string
		if err := rows.Scan(&s); err != nil {
			return nil, err
		}
		var doc T
		if err := json.Unmarshal([]byte(s), &doc); err != nil {
			return nil, err
		}
		out = append(out, doc)
	}
	return out, rows.Err()
}

func (s *Store) EntriesOn(ctx context.Context, userID, habitID string, day domain.Date) ([]domain.Entry, error) {
	return queryDocs[domain.Entry](ctx, s.db, `SELECT data::text FROM entries
		WHERE user_id = $1::uuid AND habit_id = $2::uuid AND day = $3::date AND NOT deleted ORDER BY id`, userID, habitID, day.String())
}

func (s *Store) SavePushSubscription(ctx context.Context, sub store.PushSubscription) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth, created_at)
		VALUES ($1, $2::uuid, $3, $4, $5)
		ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`,
		sub.Endpoint, sub.UserID, sub.P256dh, sub.Auth, sub.CreatedAt)
	return err
}

func (s *Store) DeletePushSubscription(ctx context.Context, userID, endpoint string) error {
	if userID == "" {
		_, err := s.db.ExecContext(ctx, `DELETE FROM push_subscriptions WHERE endpoint = $1`, endpoint)
		return err
	}
	_, err := s.db.ExecContext(ctx, `DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2::uuid`, endpoint, userID)
	return err
}

func (s *Store) PushSubscriptions(ctx context.Context, userID string) ([]store.PushSubscription, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT endpoint, user_id::text, p256dh, auth, created_at FROM push_subscriptions
		WHERE user_id = $1::uuid ORDER BY endpoint`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []store.PushSubscription
	for rows.Next() {
		var p store.PushSubscription
		if err := rows.Scan(&p.Endpoint, &p.UserID, &p.P256dh, &p.Auth, &p.CreatedAt); err != nil {
			return nil, err
		}
		p.CreatedAt = p.CreatedAt.UTC()
		out = append(out, p)
	}
	return out, rows.Err()
}

func (s *Store) ReminderCandidates(ctx context.Context) ([]store.ReminderCandidate, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT h.user_id::text, u.timezone, u.week_start, h.data::text
		FROM habits h JOIN users u ON u.id = h.user_id
		WHERE NOT h.deleted AND jsonb_typeof(h.data -> 'reminders') = 'array'
		  AND jsonb_array_length(h.data -> 'reminders') > 0
		ORDER BY h.id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []store.ReminderCandidate
	for rows.Next() {
		var (
			c    store.ReminderCandidate
			data string
		)
		if err := rows.Scan(&c.UserID, &c.Timezone, &c.WeekStart, &data); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(data), &c.Habit); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func (s *Store) MarkReminderSent(ctx context.Context, habitID string, day domain.Date, slot string) (bool, error) {
	res, err := s.db.ExecContext(ctx, `INSERT INTO reminder_log (habit_id, day, slot) VALUES ($1::uuid, $2::date, $3)
		ON CONFLICT DO NOTHING`, habitID, day.String(), slot)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n == 1, err
}

func (s *Store) CoachReview(ctx context.Context, userID string, week domain.Date) (store.CoachReview, error) {
	r := store.CoachReview{UserID: userID, WeekStart: week}
	err := s.db.QueryRowContext(ctx, `SELECT content, model, created_at FROM coach_reviews WHERE user_id = $1::uuid AND week_start = $2::date`,
		userID, week.String()).Scan(&r.Content, &r.Model, &r.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return r, store.ErrNotFound
	}
	r.CreatedAt = r.CreatedAt.UTC()
	return r, err
}

func (s *Store) SaveCoachReview(ctx context.Context, r store.CoachReview) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO coach_reviews (user_id, week_start, content, model, created_at)
		VALUES ($1::uuid, $2::date, $3, $4, $5)
		ON CONFLICT (user_id, week_start) DO UPDATE SET content = EXCLUDED.content, model = EXCLUDED.model, created_at = EXCLUDED.created_at`,
		r.UserID, r.WeekStart.String(), r.Content, r.Model, r.CreatedAt)
	return err
}
