# Accretion backend

Go 1.24, standard library only in the default build.

```bash
go run ./cmd/api                 # API on :8080 with the in-memory store
ACCRETION_DATA_FILE=data/a.json go run ./cmd/api   # persisted embedded store
go run ./cmd/keygen              # print a JWT secret and VAPID keys
go test ./...
```

## Postgres

The Postgres adapter (`internal/store/postgres`) uses only `database/sql`. The driver is linked into binaries built with the `postgres` tag:

```bash
go get github.com/jackc/pgx/v5@v5.7.2
go build -tags postgres ./cmd/api ./cmd/worker
ACCRETION_DATABASE_URL=postgres://… ./api
```

Migrations are embedded and applied at start-up under an advisory lock, so several replicas can start together.

Run the store conformance suite against a disposable database:

```bash
ACCRETION_TEST_DATABASE_URL=postgres://… go test -tags postgres ./internal/store/postgres
```

The Dockerfile and CI do both steps automatically. Once you commit the `go.mod`/`go.sum` changes from `go get`, pgx becomes an ordinary dependency.

## Redis

Set `ACCRETION_REDIS_ADDR` to share rate limits and job locks across replicas. Without it, an in-process implementation is used. The coordination tests start a throwaway `redis-server` if one is installed, or use `ACCRETION_TEST_REDIS_ADDR`.

## Layout

| Package | What it does |
|---|---|
| `domain` | Schedules, day status, streaks, strength, XP, achievements, mood, analytics. Generates `spec/fixtures/engine.json`. |
| `syncsvc` | Validates mutations and runs push/pull rounds. |
| `store` | Persistence port, `memstore`, `postgres`, and the shared `storetest` conformance suite. |
| `auth` | HS256 tokens, PBKDF2-SHA256 passwords, rotating refresh tokens. |
| `coach` | Rule-based insights; Claude-written reviews and suggestions. Generates `spec/fixtures/coach.json`. |
| `push` | Web Push encryption (RFC 8291) and VAPID (RFC 8292). |
| `reminders` | Minute-by-minute reminder dispatch with a distributed lock and an idempotency log. |
| `coord` | Rate limiting and locks, Redis or in-process. |
| `redisx` | Minimal RESP client. |
| `httpapi` | Routes, middleware (request ids, logging, CORS, security headers, panics), handlers. |
| `app`, `config` | Wiring and environment configuration. |
