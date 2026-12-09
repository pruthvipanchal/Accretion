import { Bell, BellOff, ChevronRight, Download, FlaskConical, ListOrdered, LogOut, Monitor, Moon, RefreshCw, Smartphone, Sun, Upload } from 'lucide-react'
import { type ChangeEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { TopBar } from '../components/Shell'
import { db, setKV } from '../db/db'
import { clearLocalData } from '../db/repo'
import { LEVEL_TITLES, xpForLevel } from '../engine/progress'
import { useDemo, useHabits, useModel, useServer, useSyncState, useToday, useUser, useWeekStart } from '../hooks/useData'
import { BackupError, downloadBackup, importBackup } from '../lib/backup'
import { clearDemo, loadDemo } from '../lib/demo'
import { confirmDialog } from '../lib/dialog'
import { relativeTime } from '../lib/format'
import { promptInstall, useInstall } from '../lib/install'
import { Link } from '../lib/router'
import { currentPushSubscription, disablePush, enablePush, pushSupported, sendTestPush, updateSettings } from '../lib/server'
import { type ThemePref, setThemePref, useThemePref } from '../lib/theme'
import { toast } from '../lib/toast'
import { logout } from '../sync/api'
import { sync } from '../sync/engine'

function Planet({ level }: { level: number }) {
  const r = 26 + Math.min(level, 50) * 1.1
  return (
    <svg width={180} height={130} viewBox="0 0 180 130" aria-hidden className="planet">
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

/** One row of a settings list: what it is, why it matters, and its control. */
function Row({ title, hint, children }: { title: ReactNode; hint?: ReactNode; children?: ReactNode }) {
  return (
    <li>
      <span className="settings__text">
        {title}
        {hint ? <small>{hint}</small> : null}
      </span>
      {children ? <span className="settings__control">{children}</span> : null}
    </li>
  )
}

const THEMES: ReadonlyArray<{
  value: ThemePref
  label: string
  icon: typeof Sun
}> = [
  { value: 'system', label: 'Auto', icon: Monitor },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
]

export function Profile() {
  const model = useModel()
  const user = useUser()
  const server = useServer()
  const demo = useDemo()
  const today = useToday()
  const syncState = useSyncState()
  const weekStart = useWeekStart()
  const theme = useThemePref()
  const install = useInstall()
  const habits = useHabits()
  const [push, setPush] = useState<'unknown' | 'on' | 'off'>('unknown')
  const [busy, setBusy] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    void currentPushSubscription().then((s) => setPush(s ? 'on' : 'off'))
  }, [])

  if (!model) return null
  const { profile } = model
  const { level, stats } = profile
  const next = LEVEL_TITLES.find((t) => t.from > level.level)
  const unlocked = profile.achievements.filter((a) => a.unlocked).length
  const localOnly = server === 'absent' && !user
  // Sample data is for a fresh device: it is never mixed into real habits or an account.
  const ownHabits = (habits ?? []).some((h) => !h.deleted && !demo?.habitIds.includes(h.id))
  const offerDemo = !!demo || (!user && !ownHabits)

  const changeWeekStart = async (ws: number) => {
    await setKV('weekStart', ws)
    if (user) await updateSettings({ weekStart: ws }).catch(() => undefined)
  }

  const togglePush = async () => {
    try {
      if (push === 'on') {
        await disablePush()
        setPush('off')
        toast('Reminders are off on this device')
      } else {
        await enablePush()
        setPush('on')
        toast('Reminders are on for this device')
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e))
    }
  }

  const signOut = async () => {
    const ok = await confirmDialog({
      title: 'Sign out?',
      body: 'Your habits will be removed from this device. They stay safe in your account and come back when you sign in again.',
      confirmLabel: 'Sign out',
      danger: true,
    })
    if (!ok) return
    setBusy('signout')
    try {
      await sync.syncNow()
      const left = await db.outbox.count()
      if (left > 0) {
        const sure = await confirmDialog({
          title: `${left} ${left === 1 ? 'change has' : 'changes have'} not synced`,
          body: 'They are only on this device right now, so signing out would delete them. Connect to the internet and try again, or sign out anyway.',
          confirmLabel: 'Sign out anyway',
          cancelLabel: 'Stay signed in',
          danger: true,
        })
        if (!sure) return
      }
      await logout()
      await clearLocalData()
      toast('Signed out')
    } finally {
      setBusy(null)
    }
  }

  const exportData = async () => {
    const n = await downloadBackup()
    toast(n ? `Backup saved with ${n} ${n === 1 ? 'habit' : 'habits'}` : 'Backup saved (no habits yet)')
  }

  const importData = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setBusy('import')
    try {
      const r = await importBackup(file)
      const what = `${r.habits} ${r.habits === 1 ? 'habit' : 'habits'} and ${r.entries} ${r.entries === 1 ? 'check-in' : 'check-ins'}`
      toast(r.skipped ? `Restored ${what}. ${r.skipped} damaged ${r.skipped === 1 ? 'record was' : 'records were'} left out.` : `Restored ${what}`, { duration: 6000 })
    } catch (err) {
      toast(err instanceof BackupError ? err.message : 'Could not read that file.')
    } finally {
      setBusy(null)
    }
  }

  const toggleDemo = async () => {
    if (demo) {
      await clearDemo()
      toast('Sample data removed')
    } else {
      await loadDemo(today)
      toast('Sample habits added. Remove them here any time.', {
        duration: 5000,
      })
    }
  }

  return (
    <>
      <TopBar title="You" />

      <section className="hero-card" aria-labelledby="level-title">
        <Planet level={level.level} />
        <div className="hero-card__text">
          <p className="eyebrow">Level {level.level}</p>
          <h2 id="level-title" className="hero-card__title">
            {level.title}
          </h2>
          <div className="xpbar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level.progress * 100)} aria-label="Progress to next level">
            <span style={{ width: `${level.progress * 100}%` }} />
          </div>
          <p className="muted small">
            {level.xp.toLocaleString()} XP · {(level.nextXp - level.xp).toLocaleString()} to level {level.level + 1}
            {next ? (
              <>
                <br />
                {next.title} at level {next.from} ({xpForLevel(next.from).toLocaleString()} XP)
              </>
            ) : null}
          </p>
        </div>
      </section>

      <dl className="figures">
        <div className="figure">
          <dt>Check-ins</dt>
          <dd>{stats.totalCheckins.toLocaleString()}</dd>
        </div>
        <div className="figure">
          <dt>Perfect days</dt>
          <dd>{stats.perfectDays.toLocaleString()}</dd>
        </div>
        <div className="figure">
          <dt>Best streak</dt>
          <dd>{stats.longestStreak.toLocaleString()}</dd>
        </div>
        <div className="figure">
          <dt>Active habits</dt>
          <dd>{stats.activeHabits.toLocaleString()}</dd>
        </div>
      </dl>

      <section className="section">
        <div className="section__head">
          <h2>Milestones</h2>
          <p>
            {unlocked} of {profile.achievements.length} unlocked
          </p>
        </div>
        <ul className="badges">
          {profile.achievements.map((a) => (
            <li key={a.id} className="badge" data-locked={!a.unlocked}>
              <span className="badge__icon" aria-hidden>
                {a.icon}
              </span>
              <span className="badge__text">
                <strong>{a.title}</strong>
                <span>{a.description}</span>
                {a.unlocked ? null : (
                  <span className="badge__meter">
                    <span className="meter" aria-hidden>
                      <span
                        style={{
                          width: `${Math.min(1, a.progress / a.goal) * 100}%`,
                        }}
                      />
                    </span>
                    <span className="badge__count">
                      {Math.min(a.progress, a.goal).toLocaleString()} of {a.goal.toLocaleString()}
                    </span>
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="section">
        <div className="section__head">
          <h2>{localOnly ? 'Your data' : 'Account and sync'}</h2>
        </div>
        <ul className="settings">
          {user ? (
            <>
              <Row
                title={user.displayName || user.email}
                hint={
                  <>
                    {syncState.lastSyncedAt ? `Synced ${relativeTime(syncState.lastSyncedAt)}` : 'Not synced yet'}
                    {syncState.pending ? ` · ${syncState.pending} ${syncState.pending === 1 ? 'change' : 'changes'} waiting` : ''}
                  </>
                }
              >
                <button className="btn btn--small" onClick={() => void sync.syncNow()} disabled={syncState.status === 'syncing'}>
                  <RefreshCw size={16} aria-hidden className={syncState.status === 'syncing' ? 'spin' : undefined} /> Sync now
                </button>
              </Row>
              <Row title="Sign out" hint="Removes your habits from this device. They stay safe in your account.">
                <button className="btn btn--small btn--danger" onClick={signOut} disabled={busy === 'signout'}>
                  <LogOut size={16} aria-hidden /> Sign out
                </button>
              </Row>
            </>
          ) : localOnly ? (
            <Row title="Everything stays on this device" hint="No account needed. Save a backup now and then, and restore it on a new phone." />
          ) : (
            <Row title="Your habits live only on this device" hint="Create a free account to back them up and sync across devices.">
              <Link className="btn btn--small btn--primary" to="/account">
                Sign in
              </Link>
            </Row>
          )}
          <Row title="Save a backup" hint="Every habit and check-in, as one file.">
            <button className="btn btn--small" onClick={exportData}>
              <Download size={16} aria-hidden /> Save
            </button>
          </Row>
          <Row title="Restore a backup" hint="Adds the habits from a backup file to this device.">
            <button className="btn btn--small" onClick={() => fileRef.current?.click()} disabled={busy === 'import'}>
              <Upload size={16} aria-hidden /> Restore
            </button>
            <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={importData} />
          </Row>
        </ul>
      </section>

      <section className="section">
        <div className="section__head">
          <h2>Habits</h2>
        </div>
        <ul className="settings">
          <li>
            <Link to="/habits" className="settings__link">
              <ListOrdered size={20} aria-hidden />
              <span className="settings__text">
                Manage habits
                <small>Reorder, archive and restore</small>
              </span>
              <ChevronRight size={20} aria-hidden />
            </Link>
          </li>
          {offerDemo ? (
            <Row title="Sample data" hint={demo ? 'Sample habits are on Today and in Insights. They never sync.' : 'Add a few sample habits with history, to explore every feature.'}>
              <button className={demo ? 'btn btn--small btn--danger' : 'btn btn--small'} onClick={toggleDemo}>
                <FlaskConical size={16} aria-hidden /> {demo ? 'Remove' : 'Add'}
              </button>
            </Row>
          ) : null}
        </ul>
      </section>

      <section className="section">
        <div className="section__head">
          <h2>Preferences</h2>
        </div>
        <ul className="settings">
          <Row title="Appearance">
            <span className="segmented" role="radiogroup" aria-label="Appearance">
              {THEMES.map(({ value, label, icon: Icon }) => (
                <button key={value} className="chip" role="radio" aria-checked={theme === value} onClick={() => setThemePref(value)}>
                  <Icon size={15} aria-hidden /> {label}
                </button>
              ))}
            </span>
          </Row>
          <Row title="Weeks start on">
            <span className="segmented" role="radiogroup" aria-label="Weeks start on">
              <button className="chip" role="radio" aria-checked={weekStart === 1} onClick={() => changeWeekStart(1)}>
                Monday
              </button>
              <button className="chip" role="radio" aria-checked={weekStart === 0} onClick={() => changeWeekStart(0)}>
                Sunday
              </button>
            </span>
          </Row>
          {localOnly ? null : (
            <Row
              title="Reminders on this device"
              hint={
                !pushSupported() ? 'Not supported in this browser. On iPhone, add Accretion to your Home Screen first.' : !user ? 'Sign in to get reminders.' : 'Pick reminder times on each habit.'
              }
            >
              <button className="btn btn--small" onClick={togglePush} disabled={!user || !pushSupported() || push === 'unknown'}>
                {push === 'on' ? <BellOff size={16} aria-hidden /> : <Bell size={16} aria-hidden />}
                {push === 'on' ? 'Turn off' : 'Turn on'}
              </button>
            </Row>
          )}
          {push === 'on' && user ? (
            <Row title="Check that reminders arrive">
              <button
                className="btn btn--small"
                onClick={async () => {
                  try {
                    const r = await sendTestPush()
                    toast(r.sent ? 'Test reminder sent' : 'No device received it. Try turning reminders off and on.')
                  } catch (e) {
                    toast(e instanceof Error ? e.message : String(e))
                  }
                }}
              >
                Send a test
              </button>
            </Row>
          ) : null}
          {install === 'installed' ? null : install === 'available' ? (
            <Row title="Install the app" hint="Opens full screen from your home screen and works offline.">
              <button
                className="btn btn--small btn--primary"
                onClick={async () => {
                  if (await promptInstall()) toast('Accretion is installed')
                }}
              >
                <Smartphone size={16} aria-hidden /> Install
              </button>
            </Row>
          ) : install === 'ios' ? (
            <Row title="Install the app" hint="In Safari, tap Share, then Add to Home Screen. It opens full screen and works offline." />
          ) : null}
        </ul>
      </section>

      <p className="muted small colophon">
        Accretion {__APP_VERSION__} · Open source at{' '}
        <a href="https://github.com/pruthvipanchal/Accretion" target="_blank" rel="noreferrer">
          github.com/pruthvipanchal/Accretion
        </a>
      </p>
    </>
  )
}
