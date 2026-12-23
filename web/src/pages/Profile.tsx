import { ArrowUpDown, Bell, BellOff, Download, FileSpreadsheet, LogOut, Monitor, MoonStar, RefreshCw, Sun, Upload } from 'lucide-react'
import { type ChangeEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { Disk, type Orbit } from '../components/Disk'
import { TopBar } from '../components/Shell'
import { setKV } from '../db/db'
import { clearLocalData } from '../db/repo'
import { LEVEL_TITLES, xpForLevel } from '../engine/progress'
import { type Model, useEndedSession, useModel, useSyncState, useUser, useWeekStart } from '../hooks/useData'
import { backupName, createBackup, download, restoreBackup, toCSV } from '../lib/backup'
import { amount, plural, relativeTime } from '../lib/format'
import { Link } from '../lib/router'
import { currentPushSubscription, disablePush, enablePush, pushSupported, sendTestPush, updateSettings } from '../lib/server'
import { type Theme, setTheme, useTheme } from '../lib/theme'
import { openSheet, toast } from '../lib/ui'
import { logout } from '../sync/api'
import { sync } from '../sync/engine'

export function Profile() {
  const model = useModel()
  if (!model) return null
  return (
    <>
      <TopBar title="You" />
      <div className="columns">
        <Level model={model} />
        <Milestones model={model} />
        <Account />
        <Preferences />
        <YourData model={model} />
      </div>
      <p className="muted small foot">
        Accretion {__APP_VERSION__}
        {__DEMO__ ? null : (
          <>
            . Open source at{' '}
            <a href="https://github.com/pruthvipanchal/Accretion" target="_blank" rel="noreferrer">
              github.com/pruthvipanchal/Accretion
            </a>
          </>
        )}
      </p>
    </>
  )
}

function Level({ model }: { model: Model }) {
  const { level, xp } = model.profile
  const path = useRef<HTMLOListElement>(null)
  // Here the disk shows the long run: each orbit is lit by a habit's strength.
  const orbits = useMemo<Orbit[]>(
    () =>
      model.active.slice(0, 8).map((h) => {
        const row = model.analytics.habits.find((r) => r.id === h.id)!
        return { habit: h, status: 'done', progress: row.strength, streak: row.streak }
      }),
    [model],
  )
  useEffect(() => {
    const now = path.current?.querySelector<HTMLElement>('[aria-current]')
    if (now) path.current!.scrollLeft = now.offsetLeft - path.current!.offsetLeft - 80
  }, [])
  const at = LEVEL_TITLES.findLastIndex((t) => t.from <= level.level)
  const sources: Array<[string, number]> = [
    ['Check-ins', xp.checkins],
    ['Streaks', xp.streaks],
    ['Weekly and monthly goals', xp.periods],
    ['Perfect days', xp.perfectDays],
  ]
  return (
    <section className="card level">
      <div className="hero">
        <Disk orbits={orbits} level={level.level} />
        <div className="hero__text">
          <p>Level {level.level}</p>
          <p className="hero__count">{level.title}</p>
        </div>
      </div>
      <div className="xp">
        <div className="xpbar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level.progress * 100)} aria-label="Progress to the next level">
          <i style={{ width: `${level.progress * 100}%` }} />
        </div>
        <p className="muted small">
          {amount(level.xp)} XP, {amount(level.nextXp - level.xp)} to level {level.level + 1}
        </p>
      </div>
      <ol className="journey" ref={path} aria-label="Titles" tabIndex={0}>
        {LEVEL_TITLES.map((t, i) => (
          <li key={t.title} data-reached={i <= at || undefined} aria-current={i === at ? 'step' : undefined}>
            <i style={{ width: 10 + i * 2.2, height: 10 + i * 2.2 }} />
            <strong>{t.title}</strong>
            <span>{i <= at ? `Level ${t.from}` : `${amount(xpForLevel(t.from))} XP`}</span>
          </li>
        ))}
      </ol>
      <dl className="pairs">
        {sources
          .filter(([, n]) => n > 0)
          .map(([k, n]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{amount(n)} XP</dd>
            </div>
          ))}
      </dl>
    </section>
  )
}

function Milestones({ model }: { model: Model }) {
  const { achievements } = model.profile
  return (
    <section className="card">
      <header className="card__head">
        <div>
          <h2>Milestones</h2>
          <p>
            {achievements.filter((a) => a.unlocked).length} of {achievements.length} reached
          </p>
        </div>
      </header>
      <ul className="badges">
        {achievements.map((a) => (
          <li key={a.id} className="badge" data-locked={!a.unlocked || undefined}>
            <span className="badge__icon" aria-hidden>
              {a.icon}
            </span>
            <span>
              <strong>{a.title}</strong>
              <span>{a.description}</span>
              {a.unlocked ? null : (
                <span className="meter" role="img" aria-label={`${a.progress} of ${a.goal}`}>
                  <i style={{ width: `${(a.progress / a.goal) * 100}%` }} />
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Setting({ title, note, children }: { title: ReactNode; note?: ReactNode; children?: ReactNode }) {
  return (
    <li>
      <span>
        {title}
        {note ? <span className="muted small">{note}</span> : null}
      </span>
      {children}
    </li>
  )
}

function Account() {
  const user = useUser()
  const ended = useEndedSession()
  const s = useSyncState()
  const signOut = () =>
    openSheet({
      kind: 'confirm',
      title: 'Sign out?',
      body: s.pending
        ? `${plural(s.pending, 'change')} on this device ${s.pending === 1 ? 'hasn’t' : 'haven’t'} synced yet and would be lost if you are offline. Everything already synced stays safe on the server.`
        : 'Your habits are removed from this device and stay safe on the server.',
      action: 'Sign out',
      danger: s.pending > 0,
      run: async () => {
        await sync.syncNow()
        await logout()
        await clearLocalData()
      },
    })
  return (
    <section className="card">
      <header className="card__head">
        <h2>Account and sync</h2>
      </header>
      <ul className="settings">
        {__DEMO__ ? (
          <Setting title="This is a sample" note="In the app, a free account backs up your habits and keeps every device in step." />
        ) : user ? (
          <>
            <Setting title={user.displayName || user.email} note={`${s.lastSyncedAt ? `Synced ${relativeTime(s.lastSyncedAt)}` : 'Not synced yet'}${s.pending ? `, ${plural(s.pending, 'change')} waiting` : ''}`}>
              <button className="btn btn--small" onClick={() => void sync.syncNow()}>
                <RefreshCw size={16} aria-hidden /> Sync now
              </button>
            </Setting>
            <Setting title="Sign out" note="Clears this device">
              <button className="btn btn--small" onClick={signOut}>
                <LogOut size={16} aria-hidden /> Sign out
              </button>
            </Setting>
          </>
        ) : (
          <Setting
            title={ended ? 'Your session ended' : 'Your habits live only on this device'}
            note={ended ? `Sign in again to keep syncing. Nothing on this device was lost${s.pending ? `, ${plural(s.pending, 'change')} waiting` : ''}.` : 'A free account backs them up and keeps every device in step.'}
          >
            <Link className="btn btn--primary btn--small" to="/account">
              Sign in
            </Link>
          </Setting>
        )}
      </ul>
    </section>
  )
}

const THEMES: Array<{ id: Theme; label: string; icon: typeof Sun }> = [
  { id: 'auto', label: 'Auto', icon: Monitor },
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'dark', label: 'Dark', icon: MoonStar },
]

function Preferences() {
  const user = useUser()
  const theme = useTheme()
  const weekStart = useWeekStart()
  const [push, setPush] = useState<'unknown' | 'on' | 'off'>('unknown')
  useEffect(() => {
    void currentPushSubscription().then((s) => setPush(s ? 'on' : 'off'))
  }, [])
  const failed = (e: unknown) => toast(e instanceof Error ? e.message : String(e))

  const changeWeekStart = async (ws: number) => {
    await setKV('weekStart', ws)
    if (user) await updateSettings({ weekStart: ws }).catch(() => undefined)
  }
  const togglePush = async () => {
    try {
      if (push === 'on') {
        await disablePush()
        setPush('off')
      } else {
        await enablePush()
        setPush('on')
        toast('Reminders are on for this device')
      }
    } catch (e) {
      failed(e)
    }
  }

  return (
    <section className="card">
      <header className="card__head">
        <h2>Preferences</h2>
      </header>
      <ul className="settings">
        <Setting title="Theme">
          <span className="segmented">
            {THEMES.map(({ id, label, icon: Icon }) => (
              <button key={id} className="chip" aria-pressed={theme === id} onClick={() => setTheme(id)}>
                <Icon size={15} aria-hidden /> {label}
              </button>
            ))}
          </span>
        </Setting>
        <Setting title="Weeks start on">
          <span className="segmented">
            {([[1, 'Monday'], [0, 'Sunday']] as const).map(([ws, label]) => (
              <button key={ws} className="chip" aria-pressed={weekStart === ws} onClick={() => changeWeekStart(ws)}>
                {label}
              </button>
            ))}
          </span>
        </Setting>
        <Setting title="Order and time of day" note="Morning, afternoon, evening, or any time">
          <Link className="btn btn--small" to="/habits">
            <ArrowUpDown size={16} aria-hidden /> Arrange
          </Link>
        </Setting>
        <Setting
          title="Reminders on this device"
          note={__DEMO__ ? 'Available in the app.' : !pushSupported() ? 'Not supported in this browser. On iPhone, add Accretion to your Home Screen first.' : !user ? 'Sign in to receive reminders.' : 'Set the times on each habit.'}
        >
          <button className="btn btn--small" onClick={togglePush} disabled={!user || !pushSupported() || push === 'unknown'}>
            {push === 'on' ? <BellOff size={16} aria-hidden /> : <Bell size={16} aria-hidden />}
            {push === 'on' ? 'Turn off' : 'Turn on'}
          </button>
        </Setting>
        {push === 'on' ? (
          <Setting title="Check that reminders arrive">
            <button className="btn btn--small" onClick={() => sendTestPush().then((r) => toast(r.sent ? 'Test reminder sent' : 'No device received it. Try turning reminders off and on'), failed)}>
              Send a test
            </button>
          </Setting>
        ) : null}
      </ul>
    </section>
  )
}

function YourData({ model }: { model: Model }) {
  const file = useRef<HTMLInputElement>(null)
  const user = useUser()
  const [result, setResult] = useState<string | null>(null)

  const save = async (name: string, type: string, content: () => Promise<string> | string) => {
    if (__DEMO__) toast('Files can’t be saved from this sample, only from the app')
    else download(name, type, await content())
  }
  const restore = async (e: ChangeEvent<HTMLInputElement>) => {
    const chosen = e.target.files?.[0]
    e.target.value = '' // so the same file can be picked again
    if (!chosen) return
    try {
      // Pull first, so records that are already on the server aren't added again.
      if (user) await sync.syncNow()
      const r = await restoreBackup(await chosen.text())
      const added = [r.habits ? plural(r.habits, 'habit') : '', r.entries ? plural(r.entries, 'check-in') : '', r.moods ? plural(r.moods, 'mood') : ''].filter(Boolean)
      setResult(
        [
          added.length ? `Added ${added.join(', ')}.` : 'Nothing new in that backup.',
          r.known ? `${plural(r.known, 'record was', 'records were')} already here and left as they are.` : '',
          r.unreadable ? `${plural(r.unreadable, 'record')} could not be read.` : '',
        ]
          .filter(Boolean)
          .join(' '),
      )
    } catch (err) {
      setResult(err instanceof Error ? err.message : 'That file could not be read.')
    }
  }

  return (
    <section className="card">
      <header className="card__head">
        <div>
          <h2>Your data</h2>
          <p>
            {plural(model.habits.length, 'habit')}, {plural(model.entries.length, 'check-in')}, {plural(model.moods.length, 'mood')}
          </p>
        </div>
      </header>
      <ul className="settings">
        <Setting title="Back up" note="Everything in one file">
          <button className="btn btn--small" onClick={() => save(backupName(model.today, 'json'), 'application/json', async () => JSON.stringify(await createBackup(), null, 2))}>
            <Download size={16} aria-hidden /> Save
          </button>
        </Setting>
        <Setting title="Restore a backup" note="Adds what is missing here. Never overwrites">
          <button className="btn btn--small" onClick={() => file.current?.click()}>
            <Upload size={16} aria-hidden /> Choose file
          </button>
          <input ref={file} type="file" accept="application/json,.json" hidden onChange={restore} aria-label="Backup file" />
        </Setting>
        <Setting title="Spreadsheet" note="Every check-in as CSV">
          <button className="btn btn--small" onClick={() => save(backupName(model.today, 'csv'), 'text/csv', () => toCSV(model.habits, model.entries, model.moods, model.today))}>
            <FileSpreadsheet size={16} aria-hidden /> Save
          </button>
        </Setting>
      </ul>
      {result ? (
        <p role="status" className="notice">
          {result}
        </p>
      ) : null}
    </section>
  )
}
