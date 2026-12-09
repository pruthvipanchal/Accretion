import { ChartColumn, ChevronLeft, CircleUser, Cloud, CloudOff, Orbit, RefreshCw, Sparkles } from 'lucide-react'
import type { ReactNode } from 'react'
import { useSyncState, useUser } from '../hooks/useData'
import { relativeTime } from '../lib/format'
import { Link, back } from '../lib/router'
import { sync } from '../sync/engine'

const TABS = [
  { to: '/', label: 'Today', icon: Orbit },
  { to: '/insights', label: 'Insights', icon: ChartColumn },
  { to: '/coach', label: 'Coach', icon: Sparkles },
  { to: '/profile', label: 'You', icon: CircleUser },
]

export function TabBar({ path }: { path: string }) {
  return (
    <nav className="tabbar" aria-label="Main">
      <ul>
        {TABS.map(({ to, label, icon: Icon }) => {
          const active = to === '/' ? path === '/' : path.startsWith(to)
          return (
            <li key={to}>
              <Link to={to} aria-current={active ? 'page' : undefined}>
                <Icon size={22} aria-hidden />
                {label}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

export function SyncBadge() {
  const s = useSyncState()
  const user = useUser()
  if (!user || s.status === 'local') {
    return (
      <Link className="sync" to="/account">
        <CloudOff size={16} aria-hidden /> On this device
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
      {s.status === 'syncing' ? <RefreshCw size={16} aria-hidden /> : s.status === 'offline' ? <CloudOff size={16} aria-hidden /> : <Cloud size={16} aria-hidden />}
      {label}
    </button>
  )
}

export function TopBar({ title, showBack, right }: { title?: string; showBack?: boolean; right?: ReactNode }) {
  return (
    <header className="topbar">
      {showBack ? (
        <button className="icon-btn" onClick={() => back()} aria-label="Back">
          <ChevronLeft size={26} aria-hidden />
        </button>
      ) : (
        <span className="topbar__title">{title}</span>
      )}
      {right ?? <SyncBadge />}
    </header>
  )
}
