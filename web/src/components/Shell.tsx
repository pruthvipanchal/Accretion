import { ChartNoAxesColumn, ChevronLeft, CircleUserRound, Cloud, CloudAlert, CloudOff, Lightbulb, Plus, RefreshCw, Watch } from 'lucide-react'
import type { ReactNode } from 'react'
import { useEndedSession, useSyncState, useUser } from '../hooks/useData'
import { useWatch } from '../hooks/useWatch'
import { relativeTime } from '../lib/format'
import { Link, back } from '../lib/router'
import { openSheet } from '../lib/ui'
import { sync } from '../sync/engine'
import { openWatch } from '../watch/link'

/** The dial, small: the mark of the app and of its first tab. */
export function DialMark({ size = 24, stroke = 2.6 }: { size?: number; stroke?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" aria-hidden>
      {[0.075, 0.41, 0.742].map((from) => (
        <circle key={from} cx={12} cy={12} r={9} pathLength={1} strokeDasharray="0.183 1" strokeDashoffset={-from} transform="rotate(-90 12 12)" />
      ))}
    </svg>
  )
}

const TABS = [
  { to: '/', label: 'Today', icon: <DialMark /> },
  { to: '/progress', label: 'Progress', icon: <ChartNoAxesColumn size={24} aria-hidden /> },
  { to: '/coach', label: 'Coach', icon: <Lightbulb size={24} aria-hidden /> },
  { to: '/me', label: 'Me', icon: <CircleUserRound size={24} aria-hidden /> },
]

export function TabBar({ path }: { path: string }) {
  const tab = ({ to, label, icon }: (typeof TABS)[number]) => {
    const active = to === '/' ? path === '/' || path.startsWith('/habits') : to === '/me' ? ['/me', '/account', '/watch'].includes(path) : path.startsWith(to)
    return (
      <li key={to}>
        <Link to={to} aria-current={active ? 'page' : undefined}>
          {icon}
          {label}
        </Link>
      </li>
    )
  }
  return (
    <nav className="tabbar" aria-label="Main">
      <ul>
        {TABS.slice(0, 2).map(tab)}
        <li className="tabbar__add">
          <button onClick={() => openSheet({ kind: 'add' })} aria-label="New habit">
            <Plus size={28} strokeWidth={2.6} aria-hidden />
          </button>
        </li>
        {TABS.slice(2).map(tab)}
      </ul>
    </nav>
  )
}

/** One word on whether everything is up to date. Trouble with the account comes before the watch. */
export function StatusPill() {
  const s = useSyncState()
  const user = useUser()
  const ended = useEndedSession()
  const watch = useWatch()

  if (ended) {
    return (
      <Link className="status" data-tone="bad" to="/account">
        <CloudAlert size={17} aria-hidden /> Sign in again
      </Link>
    )
  }
  if (user && s.status === 'error') {
    return (
      <button className="status" data-tone="bad" onClick={() => void sync.syncNow()} title={s.message}>
        <CloudAlert size={17} aria-hidden /> Tap to retry
      </button>
    )
  }
  if (watch.available) {
    const [text, tone] = !watch.installed ? ['Set up', undefined] : watch.connected ? ['Synced', 'good'] : ['Out of range', undefined]
    return (
      <button className="status" data-tone={tone} onClick={openWatch} aria-label={`Watch: ${text}`}>
        <Watch size={17} aria-hidden /> {text}
      </button>
    )
  }
  if (!user || s.status === 'local') {
    return (
      <Link className="status" to="/account">
        <CloudOff size={17} aria-hidden /> Not backed up
      </Link>
    )
  }
  const text = s.status === 'syncing' ? 'Syncing' : s.status === 'offline' ? 'Offline' : s.pending ? `${s.pending} to sync` : 'Synced'
  return (
    <button className="status" data-tone={text === 'Synced' ? 'good' : undefined} onClick={() => void sync.syncNow()} title={s.lastSyncedAt ? `Synced ${relativeTime(s.lastSyncedAt)}` : undefined}>
      {s.status === 'syncing' ? <RefreshCw className="spin" size={16} aria-hidden /> : s.status === 'offline' ? <CloudOff size={17} aria-hidden /> : <Cloud size={17} aria-hidden />}
      {text}
    </button>
  )
}

export function TopBar({ title, note, showBack, right }: { title?: string; note?: string; showBack?: boolean; right?: ReactNode }) {
  return (
    <header className="topbar" data-back={showBack || undefined}>
      {showBack ? (
        <button className="icon-btn topbar__back" onClick={() => back()} aria-label="Back">
          <ChevronLeft size={28} aria-hidden />
        </button>
      ) : null}
      {title ? (
        <div className="topbar__title">
          {note ? <p>{note}</p> : null}
          <h1>{title}</h1>
        </div>
      ) : null}
      {right === undefined ? null : <span className="topbar__right">{right}</span>}
    </header>
  )
}
