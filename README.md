# Accretion

**Small daily actions gather into something massive, the way dust accretes into planets.**

Accretion is an offline-first habit tracker. A Go backend with a zero-dependency core, and an installable React PWA that works fully without a connection, syncs across devices, and coaches you from your own data.

<p align="center">
  <img src="docs/screenshots/today.webp" width="200" alt="Today: an accretion disk with one orbit per habit, recent days, mood, and habits by part of the day" />
  <img src="docs/screenshots/add.webp" width="200" alt="Adding a habit by typing a sentence, with a live preview of what was understood" />
  <img src="docs/screenshots/focus.webp" width="200" alt="Focus timer: the orbit fills as the minutes run down" />
  <img src="docs/screenshots/insights.webp" width="200" alt="Insights: consistency, mood and what goes with better days" />
</p>
<p align="center">
  <img src="docs/screenshots/habit.webp" width="200" alt="Habit page: streaks, strength and where it is heading" />
  <img src="docs/screenshots/coach.webp" width="200" alt="Coach: advice with a button that acts on it" />
  <img src="docs/screenshots/profile.webp" width="200" alt="You: level, titles and milestones" />
  <img src="docs/screenshots/today-light.webp" width="200" alt="Today in the light theme" />
</p>

Every habit is an orbit around a forming star. Complete one and its orbit ignites, hotter the longer your streak. Build habits burn amber; quit habits stay icy blue, like the frost line of a real protoplanetary disk. Your level grows the star from Stardust to Supercluster.

## What works today (v0.2)

**Tracking**
- Build habits and quit or limit habits ("no phone in bed", "at most 2 coffees")
- Yes/no, count and duration habits, with partial credit
- Schedules: every day, specific weekdays, every N days, N times a week, N times a month
- **Type to add**: "Read 20 pages every weekday at 9pm" becomes a habit with a target, schedule and reminder, offline
- Morning, afternoon and evening groups you can drag habits between
- **Focus timer** for habits measured in minutes; it survives reloads and a locked screen, and one tap logs the time
- Rest days that pause a streak instead of breaking it, and logging any day since a habit began
- Habit stacking ("after I meditate, I journal"), notes, undo, archive and restore

**Progress**
- Streaks in days, weeks or months; a frequency-aware **habit strength** score
- **Forecast**: where a habit's strength is heading at your current pace, and when it will run on its own
- XP with streak bonuses, 11 cosmic levels, 12 milestones, perfect days

**Insights and coaching**
- **Mood and energy** check-ins, and which habits go with better days
- Consistency heatmap, day-of-week and time-of-day profiles, weekly and 30-day trends
- **Habit correlations**: which habits lift or crowd out each other (phi coefficient)
- On-device coach: streaks at risk, your hardest weekday, habit pairs to stack, natural timing, habits that need a smaller start. Most advice comes with a button that does it
- **AI coach** (Claude): a weekly review grounded in your data, and goal-to-habits suggestions you can add in one tap

**Platform**
- Offline-first: IndexedDB, an outbox, hybrid logical clocks and last-writer-wins sync with tombstones
- Works without an account; sign in to back up and sync across devices
- Backup and restore as one file, and CSV for spreadsheets
- Light and dark themes, and charts that also read as tables
- Web Push reminders in each user's timezone
- Short-lived access tokens with rotating refresh tokens and token-theft detection

## Architecture

```mermaid
flowchart LR
  subgraph Device["PWA (React + TypeScript)"]
    UI[Screens] --> Engine[TS habit engine]
    UI --> IDB[(IndexedDB<br/>habits, entries, moods, outbox)]
    IDB --> SyncEng[Sync engine<br/>HLC + outbox]
    SW[Service worker<br/>precache + push]
  end
  SyncEng -- "POST /v1/sync" --> API
  subgraph Server["Go backend"]
    API[api] --> Core[domain engine]
    API --> Store[(Postgres<br/>or embedded store)]
    API --> Redis[(Redis<br/>rate limits, locks)]
    Worker[worker<br/>reminders] --> Store
    Worker --> Redis
    API --> Claude[Claude API]
  end
  Worker -- "Web Push (RFC 8291)" --> SW
```

The same habit engine and coach run on both sides. The Go code generates the golden files in [`spec/fixtures`](spec/fixtures), and the TypeScript port must reproduce every status, streak, strength score (to 1e-9), XP total, achievement, correlation, mood link and piece of advice in them. That is what lets the app show exact numbers offline that match the server.

More detail: [architecture](docs/architecture.md), [sync protocol](docs/sync-protocol.md), [engine rules](docs/engine.md).

## Quick start

**No infrastructure.** The backend runs with an embedded store, so two terminals are enough:

```bash
make api    # Go API on :8080, data in backend/data/accretion.json
make web    # PWA on http://localhost:5173 (proxies /api to :8080)
```

**Full stack** (Postgres, Redis, API, worker, nginx):

```bash
make keys   # once: writes .env with a JWT secret and VAPID keys
make up     # http://localhost:8000
```

Add `ACCRETION_ANTHROPIC_API_KEY` to `.env` to switch on the AI coach.

**Demo.** One page with made-up data, no server and nothing stored, to host anywhere or open in a sandboxed frame:

```bash
cd web && npm run build:demo   # writes web/dist-demo
```

**Tests:**

```bash
make test   # Go: vet + tests. Web: typecheck + engine parity + local-first tests
```

## Engineering notes

- **One engine, two languages.** Offline-first means the client must compute streaks, strength and XP itself. Instead of trusting two hand-written implementations to agree, the Go test suite emits golden fixtures and the web suite replays them. Change a rule in Go, regenerate with `make fixtures`, and the TypeScript tests tell you exactly what to port.
- **Gap-free sync cursors.** Every write takes a value from one Postgres sequence, and clients pull "everything after my cursor". Concurrent transactions could commit sequence values out of order and make a pull skip a row, so writes for a user are serialised with a transaction-scoped advisory lock. See [docs/sync-protocol.md](docs/sync-protocol.md).
- **Derived, not stored, progress.** XP, levels and achievements are pure functions of history, so they can't be farmed by toggling a check-in, and every device computes the same number.
- **A zero-dependency Go core.** Everything builds with the standard library: routing (Go 1.22 patterns), JWT, PBKDF2 passwords, UUIDv7, a small RESP client for Redis, and Web Push encryption, which is checked byte-for-byte against the RFC 8291 test vector. The Postgres adapter uses `database/sql`; the pgx driver is linked with `-tags postgres` (the Dockerfile and CI do this). See [backend/README.md](backend/README.md).
- **Store conformance suite.** The in-memory and Postgres adapters run the same behavioural tests (LWW, tombstones, token rotation, pagination, isolation between users).
- **Security.** Access tokens live 15 minutes and only in memory; refresh tokens rotate on every use, and replaying an old one revokes the whole session family. Neither two open tabs nor an answer lost on a bad connection trips that alarm (see [docs/sync-protocol.md](docs/sync-protocol.md#sessions)). Push endpoints are restricted to known push services to prevent SSRF. AI output is validated before use and rendered without HTML.

## Project layout

```
backend/
  cmd/api, cmd/worker, cmd/keygen
  internal/domain      habit engine (schedules, streaks, strength, XP, mood, analytics)
  internal/syncsvc     sync protocol
  internal/store       persistence port, memstore, postgres, conformance suite
  internal/auth        tokens, passwords, sessions
  internal/coach       rule-based insights, Claude client
  internal/push        Web Push (RFC 8291 / RFC 8292)
  internal/reminders   reminder dispatcher
  internal/coord       rate limits and locks (Redis or in-process)
  internal/httpapi     HTTP handlers and middleware
web/
  src/engine           TypeScript port of the engine and coach (+ parity tests), forecast
  src/db               IndexedDB, outbox, HLC clock
  src/sync             API client and sync engine
  src/lib              type-to-add parser, focus timer, backup, themes, router
  src/components       disk, habit cards, sheets, charts
  src/pages            Today, habit editor and detail, Arrange, Insights, Coach, You
  demo                 the app on sample data, for the demo build
spec/fixtures          golden fixtures shared by both engines
docs/                  design notes
```

## API

| Method | Path | Purpose |
|---|---|---|
| POST | `/v1/auth/register`, `/v1/auth/login` | Create an account or sign in |
| POST | `/v1/auth/refresh`, `/v1/auth/logout` | Rotate or revoke a session |
| GET, PATCH | `/v1/me` | Account settings (timezone, week start) |
| POST | `/v1/sync` | Push mutations and pull changes in one round trip |
| GET | `/v1/insights` | Analytics plus coach insights, computed server-side |
| GET | `/v1/profile` | XP, level, stats and achievements |
| POST | `/v1/coach/review` | AI weekly review (cached per week) |
| POST | `/v1/coach/suggest` | AI habit suggestions for a goal |
| GET, POST, DELETE | `/v1/push/key`, `/v1/push/subscriptions` | Web Push setup |
| GET | `/v1/export` | Download all data |

## Configuration

All settings are `ACCRETION_*` environment variables; see [`.env.example`](.env.example). The important ones:

| Variable | Default | Purpose |
|---|---|---|
| `ACCRETION_DATABASE_URL` | empty (embedded store) | Postgres connection string |
| `ACCRETION_DATA_FILE` | empty (memory only) | Snapshot file for the embedded store |
| `ACCRETION_REDIS_ADDR` | empty (in-process) | Redis for rate limits and locks across replicas |
| `ACCRETION_JWT_SECRET` | random in development | Token signing secret, required in production |
| `ACCRETION_VAPID_PUBLIC_KEY`, `_PRIVATE_KEY` | empty (reminders off) | Web Push identity |
| `ACCRETION_ANTHROPIC_API_KEY` | empty (AI off) | Enables the AI coach |
| `ACCRETION_AI_MODEL` | `claude-sonnet-5-5` | Model for reviews and suggestions |

## Roadmap

- **Social:** accountability partners and shared challenges with live leaderboards (Redis sorted sets)
- **Real-time sync:** push changes to a user's other devices over SSE, fanned out with Redis pub/sub
- **Field-level merge** (per-field clocks) so concurrent edits to different fields both survive
- Worker-generated weekly reviews and an email digest
- Health integrations (steps, sleep) as automatic check-ins
- Kubernetes manifests and OpenTelemetry tracing
- Localisation (type-to-add understands English only), home-screen widgets

---

Part of Pruthvi's Universe, alongside CodeNebula, Quasar and Sirius.
