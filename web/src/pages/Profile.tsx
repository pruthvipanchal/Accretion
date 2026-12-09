import { Bell, BellOff, Download, LogOut, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { TopBar } from '../components/Shell'
import { db, setKV } from '../db/db'
import { clearLocalData } from '../db/repo'
import { LEVEL_TITLES, xpForLevel } from '../engine/progress'
import { useModel, useSyncState, useUser, useWeekStart } from '../hooks/useData'
import { relativeTime } from '../lib/format'
import { Link } from '../lib/router'
import { currentPushSubscription, disablePush, enablePush, pushSupported, sendTestPush, updateSettings } from '../lib/server'
import { logout } from '../sync/api'
import { sync } from '../sync/engine'

function Planet({ level }: { level: number }) {
  const r = 26 + Math.min(level, 50) * 1.1
  return (
    <svg width={180} height={130} viewBox="0 0 180 130" aria-hidden>
      <defs>
        <radialGradient id="planet-heat" cx="38%" cy="35%">
          <stop offset="0%" stopColor="var(--corona)" />
          <stop offset="50%" stopColor="var(--gold)" />
          <stop offset="100%" stopColor="var(--ember)" />
        </radialGradient>
      </defs>
      <ellipse cx={90} cy={65} rx={r + 34} ry={(r + 34) * 0.3} fill="none" stroke="var(--amber)" strokeOpacity={0.45} strokeWidth={2} />
      <circle cx={90} cy={65} r={r} fill="url(#planet-heat)" />
      <path d={`M${90 - r - 34},65 A${r + 34},${(r + 34) * 0.3} 0 0 0 ${90 + r + 34},65`} fill="none" stroke="var(--amber)" strokeWidth={2} />
    </svg>
  )
}

async function exportLocal() {
  const habits = (await db.habits.toArray()).filter((h) => !h.deleted).map(({ hlc: _h, deleted: _d, ...h }) => h)
  const entries = (await db.entries.toArray()).filter((e) => !e.deleted).map(({ hlc: _h, deleted: _d, ...e }) => e)
  const blob = new Blob([JSON.stringify({ format: 'accretion-export/v1', exportedAt: new Date().toISOString(), habits, entries }, null, 2)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `accretion-export-${new Date().toISOString().slice(0, 10)}.json`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

export function Profile() {
  const model = useModel()
  const user = useUser()
  const syncState = useSyncState()
  const weekStart = useWeekStart()
  const [push, setPush] = useState<'unknown' | 'on' | 'off'>('unknown')
  const [message, setMessage] = useState<string | null>(null)
  const [confirmSignOut, setConfirmSignOut] = useState(false)

  useEffect(() => {
    void currentPushSubscription().then((s) => setPush(s ? 'on' : 'off'))
  }, [])

  if (!model) return null
  const { profile } = model
  const { level, stats } = profile
  const next = LEVEL_TITLES.find((t) => t.from > level.level)

  const changeWeekStart = async (ws: number) => {
    await setKV('weekStart', ws)
    if (user) await updateSettings({ weekStart: ws }).catch(() => undefined)
  }

  const togglePush = async () => {
    setMessage(null)
    try {
      if (push === 'on') {
        await disablePush()
        setPush('off')
      } else {
        await enablePush()
        setPush('on')
        setMessage('Reminders are on for this device.')
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <>
      <TopBar title="You" />

      <section className="body-viz">
        <Planet level={level.level} />
        <p className="muted">Level {level.level}</p>
        <h1>{level.title}</h1>
        <div className="xpbar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level.progress * 100)} aria-label="Progress to next level">
          <span style={{ width: `${level.progress * 100}%` }} />
        </div>
        <p className="muted small" style={{ marginTop: 8 }}>
          {level.xp.toLocaleString()} XP, {(level.nextXp - level.xp).toLocaleString()} to level {level.level + 1}
          {next ? `. ${next.title} at level ${next.from} (${xpForLevel(next.from).toLocaleString()} XP)` : ''}
        </p>
      </section>

      <dl className="figures">
        <div className="figure">
          <dt>Check-ins</dt>
          <dd>{stats.totalCheckins}</dd>
        </div>
        <div className="figure">
          <dt>Perfect days</dt>
          <dd>{stats.perfectDays}</dd>
        </div>
        <div className="figure">
          <dt>Best streak</dt>
          <dd>{stats.longestStreak}</dd>
        </div>
        <div className="figure">
          <dt>Active habits</dt>
          <dd>{stats.activeHabits}</dd>
        </div>
      </dl>

      <section className="section">
        <div className="section__head">
          <h2>Milestones</h2>
          <p>
            {profile.achievements.filter((a) => a.unlocked).length} of {profile.achievements.length}
          </p>
        </div>
        <ul className="badges">
          {profile.achievements.map((a) => (
            <li key={a.id} className="badge" data-locked={!a.unlocked}>
              <span className="badge__icon" aria-hidden>
                {a.icon}
              </span>
              <span>
                <strong>{a.title}</strong>
                <span>{a.unlocked ? a.description : `${a.description} (${a.progress} of ${a.goal})`}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="section">
        <div className="section__head">
          <h2>Account and sync</h2>
        </div>
        <ul className="settings">
          {user ? (
            <>
              <li>
                <span>
                  {user.displayName || user.email}
                  <span className="muted small" style={{ display: 'block' }}>
                    {syncState.lastSyncedAt ? `Synced ${relativeTime(syncState.lastSyncedAt)}` : 'Not synced yet'}
                    {syncState.pending ? `, ${syncState.pending} changes waiting` : ''}
                  </span>
                </span>
                <button className="btn" onClick={() => void sync.syncNow()}>
                  <RefreshCw size={16} aria-hidden /> Sync now
                </button>
              </li>
              <li>
                <span>
                  Sign out
                  <span className="muted small" style={{ display: 'block' }}>
                    Removes your data from this device. It stays safe on the server.
                  </span>
                </span>
                <button
                  className="btn btn--danger"
                  onClick={async () => {
                    if (!confirmSignOut) {
                      setConfirmSignOut(true)
                      return
                    }
                    await sync.syncNow()
                    await logout()
                    await clearLocalData()
                    setConfirmSignOut(false)
                  }}
                >
                  <LogOut size={16} aria-hidden /> {confirmSignOut ? 'Tap again to sign out' : 'Sign out'}
                </button>
              </li>
            </>
          ) : (
            <li>
              <span>
                Your habits live only on this device
                <span className="muted small" style={{ display: 'block' }}>
                  Create a free account to back them up and sync across devices.
                </span>
              </span>
              <Link className="btn btn--primary" to="/account">
                Sign in
              </Link>
            </li>
          )}
        </ul>
      </section>

      <section className="section">
        <div className="section__head">
          <h2>Preferences</h2>
        </div>
        <ul className="settings">
          <li>
            <span>Weeks start on</span>
            <span className="segmented">
              <button className="chip" aria-pressed={weekStart === 1} onClick={() => changeWeekStart(1)}>
                Monday
              </button>
              <button className="chip" aria-pressed={weekStart === 0} onClick={() => changeWeekStart(0)}>
                Sunday
              </button>
            </span>
          </li>
          <li>
            <span>
              Reminders on this device
              <span className="muted small" style={{ display: 'block' }}>
                {!pushSupported() ? 'Not supported in this browser. On iPhone, add Accretion to your Home Screen first.' : !user ? 'Sign in to receive reminders.' : 'Set reminder times on each habit.'}
              </span>
            </span>
            <button className="btn" onClick={togglePush} disabled={!user || !pushSupported() || push === 'unknown'}>
              {push === 'on' ? <BellOff size={16} aria-hidden /> : <Bell size={16} aria-hidden />}
              {push === 'on' ? 'Turn off' : 'Turn on'}
            </button>
          </li>
          {push === 'on' ? (
            <li>
              <span>Check that reminders arrive</span>
              <button
                className="btn"
                onClick={async () => {
                  try {
                    const r = await sendTestPush()
                    setMessage(r.sent ? 'Test reminder sent.' : 'No device received it. Try turning reminders off and on.')
                  } catch (e) {
                    setMessage(e instanceof Error ? e.message : String(e))
                  }
                }}
              >
                Send a test
              </button>
            </li>
          ) : null}
          <li>
            <span>
              Export your data
              <span className="muted small" style={{ display: 'block' }}>
                Every habit and check-in as JSON.
              </span>
            </span>
            <button className="btn" onClick={exportLocal}>
              <Download size={16} aria-hidden /> Export
            </button>
          </li>
        </ul>
        {message ? (
          <p className="muted" role="status" style={{ marginTop: 12 }}>
            {message}
          </p>
        ) : null}
      </section>

      <p className="muted small" style={{ marginTop: 32 }}>
        Accretion {__APP_VERSION__}. Open source at{' '}
        <a href="https://github.com/pruthvipanchal/Accretion" target="_blank" rel="noreferrer">
          github.com/pruthvipanchal/Accretion
        </a>
      </p>
    </>
  )
}
