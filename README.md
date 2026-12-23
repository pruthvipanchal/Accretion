# Accretion

**Small daily actions gather into something massive, the way dust accretes into planets.**

Accretion is an offline-first habit tracker for your phone, your browser and your Galaxy Watch. It works fully without a connection, syncs across devices, and coaches you from your own data. Behind it are a Go backend with a zero-dependency core, a React PWA, and two Android apps.

<p align="center">
  <img src="docs/screenshots/today.webp" width="200" alt="Today: a ring with one piece per habit, 3 of 6 done, and the habits below by part of the day" />
  <img src="docs/screenshots/add.webp" width="200" alt="Adding a habit by typing a sentence, with a live preview of what was understood" />
  <img src="docs/screenshots/timer.webp" width="200" alt="A timer: the ring fills as the minutes run down" />
  <img src="docs/screenshots/today-dark.webp" width="200" alt="Today in the dark theme" />
</p>
<p align="center">
  <img src="docs/screenshots/watch.webp" width="640" alt="The watch: a habit to log with a tap, the day's count, a timer, the choices after holding, the day's mood, and the tile" />
</p>
<p align="center">
  <img src="docs/screenshots/progress.webp" width="200" alt="Progress: 82 % of what was planned, and the last seven days of every habit" />
  <img src="docs/screenshots/habit.webp" width="200" alt="A habit's page: streaks, strength and where it is heading" />
  <img src="docs/screenshots/coach.webp" width="200" alt="Coach: tips from your own days, each with a button that acts on it" />
</p>

Your day is one ring, with a piece for every habit in its own colour. A piece fills as you go, a weekly goal is a dot per time, and when everything is done the pieces join. The phone and the watch show the same ring.

## What works today (v0.3)

**Tracking**
- Build habits and quit or limit habits ("no phone in bed", "at most 2 coffees")
- Yes/no, count and duration habits, with partial credit
- Schedules: every day, specific weekdays, every N days, N times a week, N times a month
- **Type to add**: "Read 20 pages every weekday at 9pm" becomes a habit with a target, schedule and reminder, offline
- Morning, afternoon and evening groups you can drag habits between
- **Timer** for habits measured in minutes; it survives reloads and a locked screen, and one tap logs the time
- Rest days that pause a streak instead of breaking it, and logging any day since a habit began
- Habit stacking ("after I meditate, I journal"), notes, undo, archive and restore

**Progress**
- Streaks in days, weeks or months; a frequency-aware **habit strength** score
- **Forecast**: where a habit's strength is heading at your current pace, and when it will run on its own
- Points with streak bonuses, levels, 12 milestones, perfect days

**Insights and coaching**
- **Mood and energy** check-ins, and which habits go with better days
- Consistency heatmap, day-of-week and time-of-day profiles, weekly and 30-day trends
- **Habit correlations**: which habits lift or crowd out each other (phi coefficient)
- On-device coach: streaks at risk, your hardest weekday, habit pairs to stack, natural timing, habits that need a smaller start. Most advice comes with a button that does it
- **AI coach** (Claude): a weekly review grounded in your data, and goal-to-habits suggestions you can add in one tap

**On your wrist**
- An app for the **Galaxy Watch8 Classic** and other Wear OS watches: turn the bezel to a habit, tap to log it, hold for an exact amount or a rest day
- Works with the phone at home, and both catch up when they meet, without counting anything twice
- Reminders with a button that logs, timers that end with a buzz, a tile, and your ring on the watch face

**Platform**
- Offline-first: IndexedDB, an outbox, hybrid logical clocks and last-writer-wins sync with tombstones
- Works without an account; sign in to back up and sync across devices
- Backup and restore as one file, and CSV for spreadsheets
- Light and dark themes, and charts that also read as tables
- Reminders: from the server by Web Push in each user's timezone, or from the Android app without any server
- Short-lived access tokens with rotating refresh tokens and token-theft detection

## Architecture

```mermaid
flowchart LR
  subgraph Watch["Watch app (Kotlin)"]
    WUI[Ring, tile, watch face] --> Rules[watch rules]
  end
  Rules <-- "plan and log, over Bluetooth or Wi-Fi" --> UI
  subgraph Device["PWA (React + TypeScript), also inside the Android app"]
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

The watch follows the same idea: its rules are written in TypeScript and in Kotlin, and one replays what the other recorded.

More detail: [architecture](docs/architecture.md), [sync protocol](docs/sync-protocol.md), [phone and watch](docs/watch.md), [engine rules](docs/engine.md).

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
make test           # Go: vet + tests. Web: typecheck + engine parity + local-first tests
make test-android   # the watch rules and both Android apps
```

## On your phone and watch

There is no store version yet, so you install two files yourself, one on each device. The browser version keeps working next to them.

**1. On the phone.** Open `accretion-phone.apk` and allow installing from that source. On a Samsung phone, [Auto Blocker](https://www.samsung.com/uk/support/mobile-devices/protect-your-galaxy-device-with-the-new-auto-blocker-feature/) has to be off for this (Settings, Security and privacy); turn it on again afterwards. Then bring your habits over: **Me → Back up** in the browser and **Me → Restore** in the app, or sign in to the same server in both.

**2. On the watch.** With the watch and the phone on the same Wi-Fi:

1. On the watch, open Settings → About watch → Software information and tap **Software version** until it says developer mode is on.
2. In Settings → Developer options, turn on **ADB debugging** and **Wireless debugging**.
3. On the phone, get **Wear Installer 2** from the Play Store and have `accretion-watch.apk` in the Download folder. Then, as on [its help page](https://freepoc.org/wear-installer-2-help-page/):
   - Type the watch's IP address, which its Wireless debugging screen shows.
   - Tap **Pair with watch**. On the watch, tap **Pair new device**, and type the code and the port it shows, with a space between them.
   - Go back one screen on the watch. Type the port shown there after the IP address; it isn't the one you paired with.
   - Tap **Custom APK**, choose the file, and tap **Install**.

   With a computer, [`adb pair` and `adb install`](https://developer.android.com/training/wearables/get-started/debug-wifi) do the same.
4. Open Accretion on the watch. Your habits come over by themselves. Turn both debugging switches off again.

**Building them** takes a JDK (17 or newer), Node, and the Android SDK with platform 36:

```bash
cd web && npm ci && cd ../android
./gradlew :phone:assembleDebug :wear:assembleDebug   # android/{phone,wear}/build/outputs/apk
```

Android lets the two apps talk only if both are signed with the same key. Debug builds from one computer are. For your own release builds, name your key in `android/signing.properties` (it is ignored by git; keep a copy, since an update must have the same one) and run `make android`:

```properties
storeFile=/path/to/accretion.jks
storePassword=…
keyAlias=accretion
keyPassword=…
```

How the two stay in step is in [docs/watch.md](docs/watch.md).

## Engineering notes

- **A watch that can't lose a check-in.** Phone and watch exchange two documents and no requests: the plan, and a log of numbered check-ins that stay in it until the plan says they were read. See [docs/watch.md](docs/watch.md).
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
  src/lib              type-to-add parser, timer, backup, themes, router
  src/watch            what phone and watch exchange, and the watch's screens as plain functions
  src/native           the page's side of the Android app around it
  src/components       ring, habit rows, sheets, charts, the drawn watch
  src/pages            Today, habit editor and detail, Arrange, Progress, Coach, Me, Watch
  demo                 the app on sample data with a watch to try, for the demo build
android/
  core                 the watch rules in Kotlin, without Android
  common               storage, the link between the devices, reminders
  phone                the web app as an Android app
  wear                 the watch app, its tile and its data for watch faces
spec/fixtures          golden fixtures shared by the engines and the watch rules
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
- Localisation (type-to-add understands English only), home-screen widgets, a store version of the Android apps

---

Part of Pruthvi's Universe, alongside CodeNebula, Quasar and Sirius.
