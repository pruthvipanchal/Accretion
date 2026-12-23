import { ChartColumn, ChevronLeft, CircleUser, Cloud, CloudOff, FlaskConical, Orbit, Plus, RefreshCw, Sparkles } from 'lucide-react'
import type { ReactNode } from 'react'
import { useEndedSession, useSyncState, useUser } from '../hooks/useData'
import { relativeTime } from '../lib/format'
import { Link, back } from '../lib/router'
import { openSheet } from '../lib/ui'
import { sync } from '../sync/engine'

const TABS = [
  { to: '/', label: 'Today', icon: Orbit },
  { to: '/insights', label: 'Insights', icon: ChartColumn },
  { to: '/coach', label: 'Coach', icon: Sparkles },
  { to: '/profile', label: 'You', icon: CircleUser },
]

export function TabBar({ path }: { path: string }) {
  const tab = ({ to, label, icon: Icon }: (typeof TABS)[number]) => {
    const active = to === '/' ? path === '/' || path.startsWith('/habits') : path.startsWith(to)
    return (
      <li key={to}>
        <Link to={to} aria-current={active ? 'page' : undefined}>
          <Icon size={22} aria-hidden />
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
            <Plus size={28} strokeWidth={2.5} aria-hidden />
          </button>
        </li>
        {TABS.slice(2).map(tab)}
      </ul>
    </nav>
  )
}

export function SyncBadge() {
  const s = useSyncState()
  const user = useUser()
  const ended = useEndedSession()
  if (__DEMO__) {
    return (
      <span className="sync">
        <FlaskConical size={16} aria-hidden /> Sample data
      </span>
    )
  }
  if (!user || s.status === 'local') {
    return (
      <Link className="sync" data-status={ended ? 'error' : undefined} to="/account">
        <CloudOff size={16} aria-hidden /> {ended ? 'Signed out, tap to sign in' : 'On this device'}
      </Link>
    )
  }
  const label =
    s.status === 'syncing'
      ? 'Syncing'
      : s.status === 'offline'
        ? `Offline${s.pending ? `, ${s.pending} to sync` : ''}`
        : s.status === 'error'
          ? 'Sync paused, tap to retry'
          : s.pending
            ? `${s.pending} to sync`
            : s.lastSyncedAt
              ? `Synced ${relativeTime(s.lastSyncedAt)}`
              : 'Synced'
  return (
    <button className="sync" data-status={s.status} onClick={() => void sync.syncNow()} title={s.message}>
      {s.status === 'syncing' ? <RefreshCw className="spin" size={16} aria-hidden /> : s.status === 'offline' ? <CloudOff size={16} aria-hidden /> : <Cloud size={16} aria-hidden />}
      {label}
    </button>
  )
}

export function TopBar({ title, showBack, right }: { title?: string; showBack?: boolean; right?: ReactNode }) {
  return (
    <header className="topbar">
      {showBack ? (
        <button className="icon-btn topbar__back" onClick={() => back()} aria-label="Back">
          <ChevronLeft size={26} aria-hidden />
        </button>
      ) : null}
      {title ? <h1 className="topbar__title">{title}</h1> : null}
      <span className="topbar__right">{right ?? <SyncBadge />}</span>
    </header>
  )
}
