//go:build postgres

package postgres_test

import (
	"context"
	"database/sql"
	"os"
	"testing"

	_ "github.com/jackc/pgx/v5/stdlib"

	"github.com/pruthvipanchal/accretion/backend/internal/store"
	"github.com/pruthvipanchal/accretion/backend/internal/store/postgres"
	"github.com/pruthvipanchal/accretion/backend/internal/store/storetest"
)

// Run with a disposable database:
//
//	ACCRETION_TEST_DATABASE_URL=postgres://... go test -tags postgres ./internal/store/postgres
func TestConformance(t *testing.T) {
	url := os.Getenv("ACCRETION_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("ACCRETION_TEST_DATABASE_URL not set")
	}
	db, err := sql.Open("pgx", url)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	s, err := postgres.New(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	// Migrations must be idempotent.
	if err := postgres.Migrate(ctx, db); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	storetest.Run(t, func(t *testing.T) store.Store {
		if _, err := db.ExecContext(ctx, `TRUNCATE users, refresh_tokens, habits, entries, moods, push_subscriptions, reminder_log, coach_reviews CASCADE`); err != nil {
			t.Fatal(err)
		}
		return s
	})
}
