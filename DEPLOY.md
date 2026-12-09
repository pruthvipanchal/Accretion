# Deploy Accretion for free

Every step below works from a phone browser. Pick one:

| | **Full app**: Render + Neon | **App only**: Netlify |
|---|---|---|
| Cost | Free | Free |
| Time | About 10 minutes | About 3 minutes |
| Works offline, installs like an app | Yes | Yes |
| Accounts and sync between devices | Yes | No |
| Reminder notifications | Yes, while the server is awake | No |
| AI coach | Yes, with your own Anthropic API key | No |
| Where your data lives | Your devices and your own database | Only the device (save backups) |

## First: put the code on `main`

Render and Netlify deploy one branch of your GitHub repository. The new version is on the branch `ccr-5fc7cc1a-0ulh2l`. Either:

- **Merge it** (recommended): open the repository on GitHub, tap **Compare & pull request** (or **Pull requests → New**, then pick the branch), **Create pull request**, then **Merge pull request**.
- Or **pick that branch** wherever the steps below say *Branch*.

## Option 1: Full app on Render + Neon

The app and its server run as one free Render web service. Your data goes in a free Neon Postgres database, because a free Render service loses its files whenever it restarts or sleeps.

### 1. Create the database on Neon

1. Go to [neon.com](https://neon.com) and sign up (Continue with GitHub is quickest). No card needed.
2. Create a project. Any name works (say `accretion`). Pick the region closest to you, and leave the Postgres version as it is.
3. On the project dashboard, tap **Connect**.
4. Switch **Connection pooling** off, so you get the direct connection string (its host has no `-pooler` in it). The pooled one also works; the direct one is simpler.
5. Copy the connection string. It looks like this:

   ```
   postgresql://neondb_owner:AbC123...@ep-quiet-sun-a1b2c3d4.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require
   ```

   It holds your database password, so keep it private.

### 2. Deploy the app on Render

1. Go to [dashboard.render.com](https://dashboard.render.com) and sign up with GitHub. Render may ask for a card to verify your account; the free service is not charged.
2. Tap **New → Blueprint**.
3. Connect your GitHub account if asked, then tap **Connect** next to your Accretion repository.
4. Give the Blueprint a name (`accretion`), check the **Branch** (`main`, or the branch above), and leave the path as `render.yaml`.
5. Render lists one free web service, **accretion**, and asks for `ACCRETION_DATABASE_URL`. Paste the Neon connection string.
6. Tap **Deploy Blueprint** (some screens say **Apply**). The first build takes about 5 minutes.
7. When the service shows **Live**, open its address, something like `https://accretion-abcd.onrender.com`.

Render generates the secret that signs sign-ins, and the reminder keys are derived from it, so there is nothing else to set up.

### 3. Install it and sign in

- **Android (Chrome):** menu **⋮ → Install app** (or **Add to Home screen**).
- **iPhone (Safari):** **Share → Add to Home Screen**. On iPhone, notifications only work from the Home Screen app (iOS 16.4 or later).

Then open **You → Create account**. Habits you already logged on that device move into the account. On your other devices, choose **Sign in**.

### Optional: switch on the AI coach

1. Create an API key in Anthropic's console at [console.anthropic.com](https://console.anthropic.com). The API is paid per use.
2. In Render, open the **accretion** service → **Environment** → **Add environment variable**: `ACCRETION_ANTHROPIC_API_KEY` = your key. Save; Render redeploys.

Each person can ask the coach 20 times a day; change that with `ACCRETION_AI_DAILY_LIMIT`.

### What "free" means here

- **The server sleeps.** Render stops a free service after 15 minutes without visits, and the next visit wakes it in about a minute. The installed app still opens instantly, because it runs on your device; it syncs in the background once the server is up.
- **Reminders need the server awake.** While it sleeps, reminders can arrive late or not at all. If they matter to you, a paid Render instance stays awake.
- **Hours.** Render gives 750 free instance hours a month, enough for one service running all month. Sleeping services use none.
- **Database.** Neon's free plan scales the database to zero after 5 minutes of quiet and wakes it on the next query. Habit data is tiny, so the free storage lasts a household for many years.

### Updates

Every push to the deployed branch redeploys automatically. Installed apps pick up the new version and offer a **Reload** button.

### If something goes wrong

| What you see | What to do |
|---|---|
| Deploy fails with `connect to postgres` | The connection string is wrong or incomplete. In Render: **Environment**, fix `ACCRETION_DATABASE_URL` (the whole string, starting with `postgresql://`), save. |
| `ACCRETION_JWT_SECRET is required in production` | You made the service by hand instead of with the Blueprint. Add `ACCRETION_JWT_SECRET` with **Generate** as its value. |
| The first visit spins for a minute | The free server is waking up. That is normal. |
| Everyone is signed out after a deploy | `ACCRETION_JWT_SECRET` changed. Sign in again, and switch reminders back on in **You**. |

## Option 2: App only, on Netlify

The app runs entirely on each device: no accounts, nothing to maintain. Back up from **You → Save a backup** now and then, and use **Restore** on a new phone.

1. Go to [app.netlify.com](https://app.netlify.com) and sign up with GitHub.
2. **Add new project → Import an existing project → GitHub**, and choose your Accretion repository (check the branch).
3. The build settings are read from `netlify.toml`, so they are already filled in. Tap **Deploy**.
4. Open the address Netlify gives you and install it as in step 3 above.

Other static hosts work the same way:

| Host | Settings |
|---|---|
| Vercel | Root directory `web`; everything else is detected (`web/vercel.json` handles links). |
| Cloudflare Pages | Root directory `web`, build command `npm run build`, output directory `dist`. |

## Option 3: Your own machine or server

One container serves everything (the app at `/`, the API at `/api`):

```bash
openssl rand -base64 32   # once: your secret, keep it somewhere safe
docker build -t accretion .
docker run -p 8080:8080 \
  -e ACCRETION_ENV=production \
  -e ACCRETION_JWT_SECRET="<your secret>" \
  -e ACCRETION_DATABASE_URL="postgresql://..." \
  accretion
```

Then open <http://localhost:8080>. Use the same secret every time, or everyone is signed out. For the full stack with its own Postgres and Redis, run `make keys && make up` (see the [README](README.md)).
