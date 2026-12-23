# Architecture

## Components

| Component | Responsibility |
|---|---|
| **PWA** (`web/`) | The whole user experience. Reads and writes IndexedDB only, computes every number with the TypeScript engine, and syncs in the background. Installable, works offline, receives push notifications. |
| **Phone app** (`android/phone`) | The PWA in a window of its own, plus the link to the watch, reminders without a server, and saving files. |
| **Watch app** (`android/wear`) | The day as a ring, logging, timers, reminders, a tile and watch-face data. Works without the phone. |
| **api** (`backend/cmd/api`) | Auth, sync, server-side analytics, AI coach, push subscriptions, export. Stateless; scale horizontally. |
| **worker** (`backend/cmd/worker`) | Background jobs. Today: reminder delivery every minute. Run any number of replicas. |
| **Postgres** | Source of truth: users, sessions, habits, entries and moods (as validated JSON documents), push subscriptions, cached reviews. |
| **Redis** | Coordination across replicas: rate limits and per-minute job locks. Nothing durable lives here. |
| **Claude API** | Writes weekly reviews and habit suggestions from a compact summary of the user's analytics. |

## Deployment shapes

- **Laptop:** `go run ./cmd/api` with the embedded store; the API also runs the reminder dispatcher in-process.
- **Compose:** nginx serves the PWA and proxies `/api` to the API; Postgres, Redis and a separate worker. See `docker-compose.yml`.
- **Production:** several API and worker replicas behind a load balancer, managed Postgres and Redis. The API is stateless (JWT access tokens, refresh tokens in Postgres).

## Decisions

**Local-first instead of API-first.** A habit tracker is used at 7 AM on a train and at 11 PM in bed. Check-ins must be instant and must never fail, so the client owns its data and the server reconciles.

**The engine runs on both sides.** Offline numbers must match what the server computes for AI prompts and other clients. Two implementations held together by generated golden fixtures was cheaper and faster at runtime than shipping the Go engine to the browser as WebAssembly.

**The phone app is the web app.** One interface to design, test and fix, in a WebView that serves it from the app's own files. Android code does only what a page can't: the watch, alarms, files. The watch app is written natively, because a watch has no browser and needs a tile, watch-face data and a bezel.

**Phone and watch talk directly.** They sync through Android's Data Layer, not through the server, so it works without an account and on a run. See [watch.md](watch.md).

**Documents plus indexed columns.** Habits, entries and moods are stored as validated JSONB with only the columns the server queries (owner, habit, day, clock, sequence). Schema evolution of the documents happens in the domain types, not in migrations.

**Derived progress.** XP, levels, streaks and achievements are recomputed from history. There are no counters to drift, no event replay, and no way to farm XP.

**Per-user serialised writes.** A transaction-scoped advisory lock per user makes cursor-based pulls gap-free without a global lock. See [sync-protocol.md](sync-protocol.md).

**A standard-library core.** The core builds with zero third-party modules (Postgres support is linked with a build tag), which keeps the supply chain small and the binaries simple. Third-party code is welcome where it earns its place; the pgx driver is the first.

**Rules before AI.** The on-device coach covers the common, predictable advice for free and offline. The LLM is reserved for synthesis (a weekly narrative, turning a goal into habits), and its output is validated against the domain rules before the app trusts it.

**Understanding text without a model.** Type-to-add ("Read 20 pages every weekday at 9pm") is a small rule-based parser on the device. It is instant, free, private and works offline, and the preview shows exactly what it understood before anything is saved. The cost is that it only knows English.

**A timer that doesn't tick.** The focus timer stores when it was started and how much was banked, and derives everything else from the clock. Reloads, locked screens and throttled background tabs can't make it drift.

## Scaling notes

- Sync and analytics are per user, so they shard naturally by user id.
- The reminder dispatcher scans habits with reminders each minute. Beyond roughly a hundred thousand reminders it should move to a time-bucketed index (reminders keyed by UTC minute) instead of a scan.
- Insights are computed per request from a user's full history. They are cheap today; a cache keyed by the user's latest `seq` is the next step and needs no invalidation logic.
