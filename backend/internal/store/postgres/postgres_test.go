//go:build postgres

package postgres_test

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"net/url"
	"os"
	"sync"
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
		if _, err := db.ExecContext(ctx, `TRUNCATE users, refresh_tokens, habits, entries, push_subscriptions, reminder_log, coach_reviews CASCADE`); err != nil {
			t.Fatal(err)
		}
		return s
	})
}

// Replicas that start together must migrate one at a time, with each step
// in its own transaction so that this also holds behind a pooler.
func TestMigrateTogether(t *testing.T) {
	dsn := os.Getenv("ACCRETION_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("ACCRETION_TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	admin, err := sql.Open("pgx", dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = admin.Close() })
	b := make([]byte, 4)
	_, _ = rand.Read(b)
	schema := "migrate_" + hex.EncodeToString(b)
	if _, err := admin.ExecContext(ctx, `CREATE SCHEMA `+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = admin.ExecContext(ctx, `DROP SCHEMA `+schema+` CASCADE`) })

	u, err := url.Parse(dsn)
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()
	q.Set("search_path", schema)
	u.RawQuery = q.Encode()

	const replicas = 4
	errs := make([]error, replicas)
	var wg sync.WaitGroup
	for i := range replicas {
		db, err := sql.Open("pgx", u.String())
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = db.Close() })
		wg.Add(1)
		go func() {
			defer wg.Done()
			errs[i] = postgres.Migrate(ctx, db)
		}()
	}
	wg.Wait()
	for i, err := range errs {
		if err != nil {
			t.Errorf("replica %d: %v", i, err)
		}
	}
	var applied int
	if err := admin.QueryRowContext(ctx, `SELECT count(*) FROM `+schema+`.schema_migrations`).Scan(&applied); err != nil {
		t.Fatal(err)
	}
	if applied == 0 {
		t.Error("no migrations recorded")
	}
}
