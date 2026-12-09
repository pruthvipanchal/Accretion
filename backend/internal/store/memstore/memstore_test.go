package memstore

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"github.com/pruthvipanchal/accretion/backend/internal/store"
	"github.com/pruthvipanchal/accretion/backend/internal/store/storetest"
)

func TestConformance(t *testing.T) {
	storetest.Run(t, func(t *testing.T) store.Store { return New() })
}

func TestConformanceWithFile(t *testing.T) {
	storetest.Run(t, func(t *testing.T) store.Store {
		s, err := Open(filepath.Join(t.TempDir(), "accretion.json"))
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = s.Close() })
		return s
	})
}

func TestSnapshotRoundTrip(t *testing.T) {
	path := filepath.Join(t.TempDir(), "data", "accretion.json")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	u := store.User{ID: "aaaaaaaa-0000-4000-8000-000000000001", Email: "a@b.c", PasswordHash: "secret-hash", Timezone: "UTC", CreatedAt: now, UpdatedAt: now}
	if err := s.CreateUser(context.Background(), u); err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	again, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer again.Close()
	got, err := again.UserByEmail(context.Background(), "A@B.C")
	if err != nil || got.PasswordHash != "secret-hash" {
		t.Fatalf("reloaded user = %+v %v", got, err)
	}
}
