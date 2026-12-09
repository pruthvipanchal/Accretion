import { Eye, EyeOff, HardDrive } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { Logo, TopBar } from '../components/Shell'
import { useDemo, useHabits, useKV, useServer, useUser } from '../hooks/useData'
import { clearDemo } from '../lib/demo'
import { navigate } from '../lib/router'
import { toast } from '../lib/toast'
import { ApiError, login, register } from '../sync/api'
import { sync } from '../sync/engine'

export function Account() {
  const user = useUser()
  const server = useServer()
  const demo = useDemo()
  const habits = useHabits()
  const expired = useKV<boolean>('sessionExpired', false)
  const [mode, setMode] = useState<'signin' | 'signup'>(expired ? 'signin' : 'signup')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [reveal, setReveal] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (user) {
    return (
      <>
        <TopBar showBack />
        <div className="auth">
          <Logo size={48} />
          <h1 className="auth__title">You’re signed in</h1>
          <p className="muted">{user.email}. Your habits back up and sync automatically.</p>
          <div className="row-actions">
            <button className="btn btn--primary" onClick={() => navigate('/')}>
              Go to today
            </button>
          </div>
        </div>
      </>
    )
  }

  if (server === 'absent') {
    return (
      <>
        <TopBar showBack />
        <div className="auth">
          <HardDrive size={40} aria-hidden className="auth__icon" />
          <h1 className="auth__title">No account needed</h1>
          <p className="muted">This copy of Accretion runs without a server, so everything is saved on this device. To move your habits to another phone, save a backup in You and restore it there.</p>
          <div className="row-actions">
            <button className="btn btn--primary" onClick={() => navigate('/profile', { replace: true })}>
              Open backups
            </button>
          </div>
        </div>
      </>
    )
  }

  const ownHabits = (habits ?? []).filter((h) => !h.deleted && !demo?.habitIds.includes(h.id)).length

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      // Sample data must never reach an account.
      if (demo) await clearDemo()
      if (mode === 'signup') await register({ email: email.trim(), password, displayName: name.trim() })
      else await login(email.trim(), password)
      await sync.resetCursor()
      void sync.syncNow()
      toast(mode === 'signup' ? 'Account created. Your habits are backing up.' : 'Signed in. Syncing your habits.')
      navigate('/', { replace: true })
    } catch (err) {
      if (err instanceof ApiError) setError(err.status === 0 ? 'You are offline. Connect to sign in; your habits are safe on this device meanwhile.' : err.message)
      else setError('Something went wrong. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <TopBar showBack />
      <div className="auth">
        <Logo size={48} />
        <h1 className="auth__title">{mode === 'signup' ? 'Back up your habits' : 'Welcome back'}</h1>
        <p className="muted">
          {expired
            ? 'Your session ended. Sign in again to keep syncing; nothing on this device was lost.'
            : mode === 'signup'
              ? 'A free account keeps your habits safe and in sync on every device. Accretion still works offline.'
              : 'Sign in to sync your habits to this device.'}
          {ownHabits > 0 ? ` The ${ownHabits === 1 ? 'habit' : `${ownHabits} habits`} on this device will be added to your account.` : ''}
        </p>
        {demo ? <p className="notice">Sample data stays behind: it is removed when you sign in.</p> : null}

        <div className="segmented segmented--wide" role="radiogroup" aria-label="Account">
          <button className="chip" role="radio" aria-checked={mode === 'signup'} onClick={() => setMode('signup')}>
            Create account
          </button>
          <button className="chip" role="radio" aria-checked={mode === 'signin'} onClick={() => setMode('signin')}>
            Sign in
          </button>
        </div>

        <form onSubmit={submit} className="auth__form">
          {mode === 'signup' ? (
            <label className="field">
              <span>Name (optional)</span>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={60} />
            </label>
          ) : null}
          <label className="field">
            <span>Email</span>
            <input className="input" type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" autoCapitalize="none" spellCheck={false} required />
          </label>
          <div className="field">
            <label htmlFor="password">Password</label>
            <div className="input-wrap">
              <input
                id="password"
                className="input"
                type={reveal ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                minLength={8}
                required
              />
              <button type="button" className="icon-btn input-wrap__btn" onClick={() => setReveal((r) => !r)} aria-label={reveal ? 'Hide password' : 'Show password'} aria-pressed={reveal}>
                {reveal ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
              </button>
            </div>
            {mode === 'signup' ? <small>At least 8 characters.</small> : null}
          </div>
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
          <button className="btn btn--primary btn--block" type="submit" disabled={busy}>
            {busy ? 'One moment…' : mode === 'signup' ? 'Create account' : 'Sign in'}
          </button>
        </form>
      </div>
    </>
  )
}
