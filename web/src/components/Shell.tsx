import { ChartColumn, ChevronLeft, CircleUser, Cloud, CloudOff, HardDrive, Orbit, Plus, RefreshCw, Sparkles } from 'lucide-react'
import { type ReactNode, useId } from 'react'
import { useServer, useSyncState, useUser } from '../hooks/useData'
import { relativeTime } from '../lib/format'
import { Link, back } from '../lib/router'
import { sync } from '../sync/engine'

const TABS = [
  { to: '/', label: 'Today', icon: Orbit },
  { to: '/insights', label: 'Insights', icon: ChartColumn },
  { to: '/coach', label: 'Coach', icon: Sparkles },
  { to: '/profile', label: 'You', icon: CircleUser },
]

function isActive(to: string, path: string): boolean {
  if (to === '/') return path === '/'
  if (to === '/profile') return path.startsWith('/profile') || path === '/habits' || path === '/account'
  return path.startsWith(to)
}

function NavItems({ path, iconSize }: { path: string; iconSize: number }) {
  return (
    <ul>
      {TABS.map(({ to, label, icon: Icon }) => (
        <li key={to}>
          <Link to={to} aria-current={isActive(to, path) ? 'page' : undefined}>
            <Icon size={iconSize} aria-hidden />
            {label}
          </Link>
        </li>
      ))}
    </ul>
  )
}

/** Bottom navigation on phones and tablets. */
export function TabBar({ path }: { path: string }) {
  return (
    <nav className="tabbar" aria-label="Main">
      <NavItems path={path} iconSize={22} />
    </nav>
  )
}

export function Logo({ size = 28 }: { size?: number }) {
  const id = useId()
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <defs>
        <radialGradient id={id} cx="40%" cy="38%">
          <stop offset="0" stopColor="var(--corona)" />
          <stop offset=".5" stopColor="var(--gold)" />
          <stop offset="1" stopColor="var(--amber)" />
        </radialGradient>
      </defs>
      <ellipse cx="32" cy="32" rx="28" ry="11" fill="none" stroke="var(--amber)" strokeOpacity=".55" strokeWidth="3" />
      <circle cx="32" cy="32" r="12" fill={`url(#${id})`} />
      <path d="M4 32a28 11 0 0 0 56 0" fill="none" stroke="var(--amber)" strokeWidth="3" strokeLinecap="round" />
    </svg>
  )
}

/** Side navigation on wide screens. */
export function SideNav({ path }: { path: string }) {
  return (
    <aside className="rail">
      <Link to="/" className="rail__brand" aria-label="Accretion, today">
        <Logo />
        Accretion
      </Link>
      <Link className="btn btn--primary rail__new" to="/habits/new">
        <Plus size={18} aria-hidden /> New habit
      </Link>
      <nav aria-label="Main">
        <NavItems path={path} iconSize={20} />
      </nav>
      <div className="rail__foot">
        <SyncBadge />
      </div>
    </aside>
  )
}

export function SyncBadge() {
  const s = useSyncState()
  const user = useUser()
  const server = useServer()
  if (!user && server === 'absent') {
    return (
      <span className="sync" title="Everything is stored on this device">
        <HardDrive size={16} aria-hidden /> Saved on this device
      </span>
    )
  }
  if (!user || s.status === 'local') {
    return (
      <Link className="sync" to="/account">
        <CloudOff size={16} aria-hidden /> On this device · Back up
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
      {s.status === 'syncing' ? <RefreshCw size={16} aria-hidden className="spin" /> : s.status === 'offline' ? <CloudOff size={16} aria-hidden /> : <Cloud size={16} aria-hidden />}
      {label}
    </button>
  )
}

export function TopBar({ title, showBack, right }: { title?: string; showBack?: boolean; right?: ReactNode }) {
  return (
    <header className="topbar">
      {showBack ? (
        <button className="icon-btn icon-btn--back" onClick={() => back()} aria-label="Back">
          <ChevronLeft size={26} aria-hidden />
        </button>
      ) : (
        <h1 className="topbar__title">{title}</h1>
      )}
      {right ?? <SyncBadge />}
    </header>
  )
}
