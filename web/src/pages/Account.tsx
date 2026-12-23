import { type FormEvent, useState } from 'react'
import { TopBar } from '../components/Shell'
import { clearLocalData } from '../db/repo'
import { useEndedSession, useSyncState, useUser } from '../hooks/useData'
import { plural } from '../lib/format'
import { navigate } from '../lib/router'
import { openSheet } from '../lib/ui'
import { ApiError, login, logout, register } from '../sync/api'
import { sync } from '../sync/engine'

export function Account() {
  const user = useUser()
  // The habits here belong to this account, so only it can sign in again.
  const ended = useEndedSession()
  const { pending } = useSyncState()
  const [wanted, setMode] = useState<'signin' | 'signup'>('signup')
  const mode = ended ? 'signin' : wanted
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (__DEMO__) {
    return (
      <>
        <TopBar showBack right={<span />} />
        <h1>Accounts live in the app</h1>
        <p className="muted lead">This page is a sample with made-up data, so there is nothing to sign in to. In the app, a free account backs up your habits and keeps every device in step.</p>
      </>
    )
  }

  if (user) {
    return (
      <>
        <TopBar showBack right={<span />} />
        <h1>You’re signed in</h1>
        <p className="muted lead">{user.email}. Your habits sync automatically.</p>
        <div className="row-actions">
          <button className="btn btn--primary" onClick={() => navigate('/')}>
            Back to today
          </button>
        </div>
      </>
    )
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (mode === 'signup') await register({ email, password, displayName: name })
      else await login(ended?.email ?? email, password)
      await sync.resetCursor()
      void sync.syncNow()
      navigate('/', { replace: true })
    } catch (err) {
      if (err instanceof ApiError) setError(err.status === 0 ? 'You are offline. Connect to sign in; your habits are safe on this device meanwhile.' : err.message)
      else setError('Something went wrong. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const switchAccount = () =>
    openSheet({
      kind: 'confirm',
      title: 'Use another account?',
      body: `The habits of ${ended?.email} are removed from this device. ${pending ? `${plural(pending, 'change')} made since the session ended would be lost. ` : ''}Everything already synced stays safe on the server.`,
      action: 'Remove and switch',
      danger: true,
      run: async () => {
        await logout()
        await clearLocalData()
      },
    })

  return (
    <>
      <TopBar showBack right={<span />} />
      <h1>{mode === 'signup' ? 'Back up your habits' : 'Welcome back'}</h1>
      <p className="muted lead">
        {ended
          ? 'Your session ended. Sign in again to keep syncing; nothing on this device was lost.'
          : 'Everything you log on this device comes with you. Accretion works offline and syncs when you are back online.'}
      </p>
      {ended ? null : (
        <div className="segmented" role="group" aria-label="Account">
          <button className="chip" aria-pressed={mode === 'signup'} onClick={() => setMode('signup')}>
            Create account
          </button>
          <button className="chip" aria-pressed={mode === 'signin'} onClick={() => setMode('signin')}>
            Sign in
          </button>
        </div>
      )}
      <form onSubmit={submit}>
        {mode === 'signup' ? (
          <label className="field">
            <span>Name</span>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={60} />
          </label>
        ) : null}
        <label className="field">
          <span>Email</span>
          <input className="input" type="email" value={ended?.email ?? email} readOnly={!!ended} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
        </label>
        <label className="field">
          <span>Password</span>
          <input
            className="input"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            minLength={8}
            required
          />
          {mode === 'signup' ? <small>At least 8 characters.</small> : null}
        </label>
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="row-actions">
          <button className="btn btn--primary btn--block" type="submit" disabled={busy}>
            {busy ? 'One moment' : mode === 'signup' ? 'Create account' : 'Sign in'}
          </button>
          {ended ? (
            <button className="btn btn--ghost btn--block" type="button" onClick={switchAccount}>
              Use another account
            </button>
          ) : null}
        </div>
      </form>
    </>
  )
}
