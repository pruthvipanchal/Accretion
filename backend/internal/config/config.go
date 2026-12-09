// Package config loads settings from ACCRETION_* environment variables.
package config

import (
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
)

// Config is every runtime setting, with development-friendly defaults.
type Config struct {
	Env  string // development | production
	Addr string

	DatabaseURL string // Postgres; empty means the embedded store
	DBDriver    string
	DataFile    string // embedded store snapshot path; empty means memory only

	RedisAddr     string
	RedisPassword string
	RedisDB       int

	JWTSecret          string
	GeneratedSecret    bool
	CORSOrigins        []string
	TrustProxy         bool
	PasswordIterations int
	AuthPerMinute      int

	AnthropicAPIKey  string
	AIModel          string
	AnthropicVersion string
	AnthropicBaseURL string
	AIDailyLimit     int

	VAPIDPublicKey   string
	VAPIDPrivateKey  string
	VAPIDSubject     string
	PushAllowedHosts []string

	// RunWorker runs the reminder dispatcher inside the API process. It
	// defaults to on for the embedded store, which a separate worker
	// process cannot share.
	RunWorker  bool
	WorkerAddr string

	// WebDir is a built PWA (web/dist) to serve at "/" with the API under
	// "/api", so one process hosts all of Accretion. Empty serves the API only.
	WebDir string

	LogLevel  string
	LogFormat string
}

// Production reports whether the server runs in production mode.
func (c Config) Production() bool { return c.Env == "production" }

func env(key, def string) string {
	if v, ok := os.LookupEnv("ACCRETION_" + key); ok && strings.TrimSpace(v) != "" {
		return strings.TrimSpace(v)
	}
	return def
}

func envInt(key string, def int) (int, error) {
	v := env(key, "")
	if v == "" {
		return def, nil
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return 0, fmt.Errorf("ACCRETION_%s must be an integer", key)
	}
	return n, nil
}

func envBool(key string, def bool) (bool, error) {
	v := env(key, "")
	if v == "" {
		return def, nil
	}
	b, err := strconv.ParseBool(v)
	if err != nil {
		return false, fmt.Errorf("ACCRETION_%s must be true or false", key)
	}
	return b, nil
}

func list(v string) []string {
	var out []string
	for _, s := range strings.Split(v, ",") {
		if s = strings.TrimSpace(s); s != "" {
			out = append(out, s)
		}
	}
	return out
}

// defaultAddr honours PORT, which hosting platforms (Render, Fly.io,
// Railway, Cloud Run, Koyeb) set to the port they route traffic to.
func defaultAddr() string {
	if p := strings.TrimSpace(os.Getenv("PORT")); p != "" {
		return ":" + p
	}
	return ":8080"
}

// defaultSubject is the contact push services see in VAPID tokens: the
// site's own URL where the platform publishes it, else a placeholder.
func defaultSubject() string {
	if u := strings.TrimSpace(os.Getenv("RENDER_EXTERNAL_URL")); strings.HasPrefix(u, "https://") {
		return u
	}
	return "mailto:admin@localhost"
}

// Load reads the environment.
func Load() (Config, error) {
	c := Config{
		Env:              env("ENV", "development"),
		Addr:             env("ADDR", defaultAddr()),
		DatabaseURL:      env("DATABASE_URL", ""),
		DBDriver:         env("DB_DRIVER", "pgx"),
		DataFile:         env("DATA_FILE", ""),
		RedisAddr:        env("REDIS_ADDR", ""),
		RedisPassword:    env("REDIS_PASSWORD", ""),
		JWTSecret:        env("JWT_SECRET", ""),
		CORSOrigins:      list(env("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173")),
		AnthropicAPIKey:  env("ANTHROPIC_API_KEY", os.Getenv("ANTHROPIC_API_KEY")),
		AIModel:          env("AI_MODEL", "claude-sonnet-5-5"),
		AnthropicVersion: env("ANTHROPIC_VERSION", "2026-10-21"),
		AnthropicBaseURL: env("ANTHROPIC_BASE_URL", "https://api.anthropic.com"),
		VAPIDPublicKey:   env("VAPID_PUBLIC_KEY", ""),
		VAPIDPrivateKey:  env("VAPID_PRIVATE_KEY", ""),
		VAPIDSubject:     env("VAPID_SUBJECT", defaultSubject()),
		PushAllowedHosts: list(env("PUSH_ALLOWED_HOSTS", "")),
		WorkerAddr:       env("WORKER_ADDR", ":8081"),
		WebDir:           env("WEB_DIR", ""),
		LogLevel:         env("LOG_LEVEL", "info"),
		LogFormat:        env("LOG_FORMAT", ""),
	}
	var err error
	if c.RedisDB, err = envInt("REDIS_DB", 0); err != nil {
		return c, err
	}
	if c.PasswordIterations, err = envInt("PASSWORD_ITERATIONS", 600_000); err != nil {
		return c, err
	}
	if c.AuthPerMinute, err = envInt("AUTH_PER_MINUTE", 20); err != nil {
		return c, err
	}
	if c.AIDailyLimit, err = envInt("AI_DAILY_LIMIT", 20); err != nil {
		return c, err
	}
	if c.TrustProxy, err = envBool("TRUST_PROXY", false); err != nil {
		return c, err
	}
	if c.RunWorker, err = envBool("RUN_WORKER", c.DatabaseURL == ""); err != nil {
		return c, err
	}
	if c.LogFormat == "" {
		c.LogFormat = "text"
		if c.Production() {
			c.LogFormat = "json"
		}
	}
	if c.Env != "development" && c.Env != "production" {
		return c, errors.New("ACCRETION_ENV must be development or production")
	}
	if c.JWTSecret == "" {
		if c.Production() {
			return c, errors.New("ACCRETION_JWT_SECRET is required in production (run `go run ./cmd/keygen`)")
		}
		b := make([]byte, 32)
		if _, err := rand.Read(b); err != nil {
			return c, err
		}
		c.JWTSecret, c.GeneratedSecret = base64.RawURLEncoding.EncodeToString(b), true
	}
	if len(c.JWTSecret) < 32 {
		return c, errors.New("ACCRETION_JWT_SECRET must be at least 32 characters")
	}
	if c.Production() && c.PasswordIterations < 100_000 {
		return c, errors.New("ACCRETION_PASSWORD_ITERATIONS must be at least 100000 in production")
	}
	if (c.VAPIDPublicKey == "") != (c.VAPIDPrivateKey == "") {
		return c, errors.New("set both ACCRETION_VAPID_PUBLIC_KEY and ACCRETION_VAPID_PRIVATE_KEY, or neither")
	}
	return c, nil
}
