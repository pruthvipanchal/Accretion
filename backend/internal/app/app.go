// Package app wires configuration into concrete adapters. It is shared by
// the api and worker binaries.
package app

import (
	"context"
	"database/sql"
	"fmt"
	"log/slog"
	"os"
	"strings"
	"time"

	"github.com/pruthvipanchal/accretion/backend/internal/coach"
	"github.com/pruthvipanchal/accretion/backend/internal/config"
	"github.com/pruthvipanchal/accretion/backend/internal/coord"
	"github.com/pruthvipanchal/accretion/backend/internal/push"
	"github.com/pruthvipanchal/accretion/backend/internal/redisx"
	"github.com/pruthvipanchal/accretion/backend/internal/store"
	"github.com/pruthvipanchal/accretion/backend/internal/store/memstore"
	"github.com/pruthvipanchal/accretion/backend/internal/store/postgres"
)

// NewLogger builds the process logger.
func NewLogger(cfg config.Config) *slog.Logger {
	var level slog.Level
	_ = level.UnmarshalText([]byte(cfg.LogLevel))
	opts := &slog.HandlerOptions{Level: level}
	if cfg.LogFormat == "json" {
		return slog.New(slog.NewJSONHandler(os.Stdout, opts))
	}
	return slog.New(slog.NewTextHandler(os.Stdout, opts))
}

// OpenStore returns the configured store and a short description of it.
func OpenStore(ctx context.Context, cfg config.Config) (store.Store, string, error) {
	switch {
	case cfg.DatabaseURL != "":
		db, err := sql.Open(cfg.DBDriver, cfg.DatabaseURL)
		if err != nil {
			if strings.Contains(err.Error(), "unknown driver") {
				return nil, "", fmt.Errorf("postgres driver %q is not linked into this binary: build with `-tags postgres` (see backend/README.md)", cfg.DBDriver)
			}
			return nil, "", err
		}
		db.SetMaxOpenConns(20)
		db.SetMaxIdleConns(10)
		db.SetConnMaxIdleTime(5 * time.Minute)
		pctx, cancel := context.WithTimeout(ctx, 15*time.Second)
		defer cancel()
		if err := db.PingContext(pctx); err != nil {
			return nil, "", fmt.Errorf("connect to postgres: %w", err)
		}
		s, err := postgres.New(ctx, db)
		if err != nil {
			return nil, "", err
		}
		return s, "postgres", nil
	case cfg.DataFile != "":
		s, err := memstore.Open(cfg.DataFile)
		if err != nil {
			return nil, "", err
		}
		return s, "embedded file (" + cfg.DataFile + ")", nil
	default:
		return memstore.New(), "in-memory (data is lost on restart)", nil
	}
}

// OpenCoord returns Redis-backed coordination when configured.
func OpenCoord(ctx context.Context, cfg config.Config) (coord.Coordinator, string, error) {
	if cfg.RedisAddr == "" {
		return coord.NewMemory(), "in-process", nil
	}
	c := &coord.Redis{C: redisx.New(cfg.RedisAddr, cfg.RedisPassword, cfg.RedisDB, 16), Prefix: "accretion:"}
	pctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if err := c.Ping(pctx); err != nil {
		return nil, "", fmt.Errorf("connect to redis: %w", err)
	}
	return c, "redis (" + cfg.RedisAddr + ")", nil
}

// NewPush returns a Web Push sender, or nil when VAPID keys are not set.
func NewPush(cfg config.Config) (*push.Sender, error) {
	pub, priv := cfg.VAPIDPublicKey, cfg.VAPIDPrivateKey
	if pub == "" {
		// Without configured keys, derive a stable pair from the JWT secret
		// so reminders work with no extra setup. A secret generated at boot
		// changes on restart and would orphan subscriptions: no push then.
		if cfg.GeneratedSecret {
			return nil, nil
		}
		var err error
		if pub, priv, err = push.DeriveVAPIDKeys([]byte(cfg.JWTSecret)); err != nil {
			return nil, err
		}
	}
	s, err := push.NewSender(pub, priv, cfg.VAPIDSubject)
	if err != nil {
		return nil, err
	}
	if len(cfg.PushAllowedHosts) > 0 {
		s.AllowedHosts = append(append([]string(nil), push.DefaultAllowedHosts...), cfg.PushAllowedHosts...)
	}
	return s, nil
}

// NewCoach returns the AI coach; it is disabled without an API key.
func NewCoach(cfg config.Config) *coach.Coach {
	if cfg.AnthropicAPIKey == "" {
		return &coach.Coach{}
	}
	return &coach.Coach{LLM: &coach.Anthropic{APIKey: cfg.AnthropicAPIKey, Model: cfg.AIModel, Version: cfg.AnthropicVersion, BaseURL: cfg.AnthropicBaseURL}}
}
