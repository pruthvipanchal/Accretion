import {
  ArrowUpDown,
  Bell,
  CalendarCheck,
  CalendarDays,
  CheckCheck,
  ChevronRight,
  CircleUserRound,
  Crown,
  Download,
  FileSpreadsheet,
  Flame,
  Gem,
  Layers,
  LogOut,
  type LucideIcon,
  Medal,
  RefreshCw,
  SunMoon,
  Star,
  Target,
  Trophy,
  Upload,
  Watch,
  Zap,
} from 'lucide-react'
import { type ChangeEvent, type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Ring } from '../components/HabitIcon'
import { DialMark, TopBar } from '../components/Shell'
import { setKV } from '../db/db'
import { clearLocalData } from '../db/repo'
import { type Model, useEndedSession, useModel, useSyncState, useUser, useWeekStart } from '../hooks/useData'
import { useWatch } from '../hooks/useWatch'
import { backupName, createBackup, download, restoreBackup, toCSV } from '../lib/backup'
import { amount, plural, relativeTime } from '../lib/format'
import { hue, paint } from '../lib/hues'
import { Link } from '../lib/router'
import { currentPushSubscription, disablePush, enablePush, pushSupported, sendTestPush, updateSettings } from '../lib/server'
import { type Theme, setTheme, useTheme } from '../lib/theme'
import { openSheet, toast } from '../lib/ui'
import { type Android, android } from '../native/android'
import { logout } from '../sync/api'
import { sync } from '../sync/engine'

export function Me() {
  const model = useModel()
  if (!model) return null
  return (
    <>
      <TopBar title="Me" />
      <div className="columns">
        <div className="stack">
          <Level model={model} />
          <Milestones model={model} />
        </div>
        <div className="stack">
          <Devices />
          <Preferences />
          <YourData model={model} />
        </div>
      </div>
      <p className="foot">
        <DialMark size={22} />
        Accretion {__APP_VERSION__}
        {__DEMO__ ? null : (
          <>
            {' · '}
            <a href="https://github.com/pruthvipanchal/Accretion" target="_blank" rel="noreferrer">
              Source code
            </a>
          </>
        )}
      </p>
    </>
  )
}

function Level({ model }: { model: Model }) {
  const { level } = model.profile
  return (
    <section className="card level">
      <Ring value={level.progress} size={92} stroke={8}>
        <b aria-label={`Level ${level.level}`}>{level.level}</b>
      </Ring>
      <div>
        <h2>{level.title}</h2>
        <p>
          {amount(level.nextXp - level.xp)} points to level {level.level + 1}
        </p>
        <small>You earn points for check-ins, streaks and perfect days.</small>
      </div>
    </section>
  )
}

const MEDALS: Record<string, LucideIcon> = {
  'first-light': Star,
  ignition: Flame,
  'full-orbit': Medal,
  'lunar-cycle': CalendarCheck,
  perihelion: Trophy,
  'solar-year': Crown,
  constellation: Layers,
  alignment: Target,
  syzygy: CalendarDays,
  'accretion-disk': CheckCheck,
  'critical-mass': Zap,
  'event-horizon': Gem,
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
      <ul className="medals">
        {achievements.map((a) => {
          const Icon = MEDALS[a.id] ?? Star
          return (
            <li key={a.id} data-reached={a.unlocked || undefined} style={paint(hue('gold'))}>
              <Ring value={a.progress / a.goal} size={64} stroke={4}>
                <Icon size={26} aria-hidden />
              </Ring>
              <strong>{a.title}</strong>
              <small>{a.unlocked ? 'Reached' : `${amount(a.progress)} of ${amount(a.goal)}${a.id === 'critical-mass' ? '%' : ''}`}</small>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function Setting({ icon: Icon, title, note, children }: { icon?: LucideIcon; title: ReactNode; note?: ReactNode; children?: ReactNode }) {
  return (
    <li>
      {Icon ? <Icon size={22} aria-hidden /> : null}
      <span>
        {title}
        {note ? <small>{note}</small> : null}
      </span>
      {children}
    </li>
  )
}

/** The watch and the account: where else these habits live. */
function Devices() {
  const user = useUser()
  const ended = useEndedSession()
  const s = useSyncState()
  const watch = useWatch()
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
        <h2>Your devices</h2>
      </header>
      <ul className="settings">
        <li>
          <Link to="/watch">
            <Watch size={22} aria-hidden />
            <span>
              Watch
              <small>
                {!watch.available
                  ? 'Log habits from a Galaxy Watch'
                  : !watch.installed
                    ? 'Not set up yet'
                    : `${watch.name ?? 'Watch'}, ${watch.connected ? 'in step with this phone' : 'out of range'}`}
              </small>
            </span>
            <ChevronRight size={20} aria-hidden />
          </Link>
        </li>
        {__DEMO__ ? (
          <Setting icon={CircleUserRound} title="Account" note="In the app, a free account backs up your habits and keeps other devices in step." />
        ) : user ? (
          <>
            <Setting icon={CircleUserRound} title={user.displayName || user.email} note={`${s.lastSyncedAt ? `Backed up ${relativeTime(s.lastSyncedAt)}` : 'Not backed up yet'}${s.pending ? `, ${plural(s.pending, 'change')} waiting` : ''}`}>
              <button className="btn btn--small" onClick={() => void sync.syncNow()}>
                <RefreshCw size={16} aria-hidden /> Sync
              </button>
            </Setting>
            <Setting icon={LogOut} title="Sign out" note="Removes your habits from this device">
              <button className="btn btn--small" onClick={signOut}>
                Sign out
              </button>
            </Setting>
          </>
        ) : (
          <Setting
            icon={CircleUserRound}
            title={ended ? 'Your session ended' : 'Not backed up'}
            note={ended ? `Sign in again to keep syncing. Nothing on this device was lost${s.pending ? `, ${plural(s.pending, 'change')} waiting` : ''}.` : 'Your habits are only on this device. An account keeps a copy.'}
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

const THEMES: Array<{ id: Theme; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
]

function Preferences() {
  const user = useUser()
  const theme = useTheme()
  const weekStart = useWeekStart()
  const changeWeekStart = async (ws: number) => {
    await setKV('weekStart', ws)
    if (user) await updateSettings({ weekStart: ws }).catch(() => undefined)
  }

  return (
    <section className="card">
      <header className="card__head">
        <h2>Settings</h2>
      </header>
      <ul className="settings">
        <Setting icon={SunMoon} title="Theme">
          <span className="switch" role="group" aria-label="Theme">
            {THEMES.map(({ id, label }) => (
              <button key={id} aria-pressed={theme === id} onClick={() => setTheme(id)}>
                {label}
              </button>
            ))}
          </span>
        </Setting>
        <Setting icon={CalendarDays} title="Week starts">
          <span className="switch" role="group" aria-label="Week starts">
            {([[1, 'Monday'], [0, 'Sunday']] as const).map(([ws, label]) => (
              <button key={ws} aria-pressed={weekStart === ws} onClick={() => changeWeekStart(ws)}>
                {label}
              </button>
            ))}
          </span>
        </Setting>
        <li>
          <Link to="/habits">
            <ArrowUpDown size={22} aria-hidden />
            <span>
              Arrange habits
              <small>Order and part of the day</small>
            </span>
            <ChevronRight size={20} aria-hidden />
          </Link>
        </li>
        {android ? <OwnReminders android={android} /> : <SentReminders />}
      </ul>
    </section>
  )
}

/** The Android app reminds by itself, with or without an account. */
function OwnReminders({ android }: { android: Android }) {
  const state = useSyncExternalStore(
    (changed) => {
      window.addEventListener('accretion:reminders', changed)
      return () => window.removeEventListener('accretion:reminders', changed)
    },
    () => android.reminders(),
  )
  const blocked = state === 'blocked'
  return (
    <Setting icon={Bell} title="Reminders" note={blocked ? 'Notifications are off for Accretion in Android’s settings.' : 'Set the times on each habit.'}>
      <button className="btn btn--small" onClick={() => android.remind(state !== 'on')}>
        {blocked ? 'Open settings' : state === 'on' ? 'Turn off' : 'Turn on'}
      </button>
    </Setting>
  )
}

/** A browser can only be reminded by the server. */
function SentReminders() {
  const user = useUser()
  const [push, setPush] = useState<'unknown' | 'on' | 'off'>('unknown')
  useEffect(() => {
    void currentPushSubscription().then((s) => setPush(s ? 'on' : 'off'))
  }, [])
  const failed = (e: unknown) => toast(e instanceof Error ? e.message : String(e))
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
    <>
      <Setting
        icon={Bell}
        title="Reminders"
        note={__DEMO__ ? 'Available in the app.' : !pushSupported() ? 'Not supported in this browser. On iPhone, add Accretion to your Home Screen first.' : !user ? 'Sign in to receive reminders.' : 'Set the times on each habit.'}
      >
        <button className="btn btn--small" onClick={togglePush} disabled={!user || !pushSupported() || push === 'unknown'}>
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
    </>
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
        <Setting icon={Download} title="Back up" note="Everything in one file">
          <button className="btn btn--small" onClick={() => save(backupName(model.today, 'json'), 'application/json', async () => JSON.stringify(await createBackup(), null, 2))}>
            Save
          </button>
        </Setting>
        <Setting icon={Upload} title="Restore" note="Adds what is missing. Never overwrites">
          <button className="btn btn--small" onClick={() => file.current?.click()}>
            Choose file
          </button>
          <input ref={file} type="file" accept="application/json,.json" hidden onChange={restore} aria-label="Backup file" />
        </Setting>
        <Setting icon={FileSpreadsheet} title="Spreadsheet" note="Every check-in as CSV">
          <button className="btn btn--small" onClick={() => save(backupName(model.today, 'csv'), 'text/csv', () => toCSV(model.habits, model.entries, model.moods, model.today))}>
            Save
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
