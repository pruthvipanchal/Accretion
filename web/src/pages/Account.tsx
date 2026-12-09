import { type FormEvent, useState } from 'react'
import { TopBar } from '../components/Shell'
import { useKV, useUser } from '../hooks/useData'
import { navigate } from '../lib/router'
import { ApiError, login, register } from '../sync/api'
import { sync } from '../sync/engine'

export function Account() {
  const user = useUser()
  const expired = useKV<boolean>('sessionExpired', false)
  const [mode, setMode] = useState<'signin' | 'signup'>('signup')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (user) {
    return (
      <>
        <TopBar showBack />
        <h1 style={{ marginTop: 8 }}>You're signed in</h1>
        <p className="muted" style={{ marginTop: 8 }}>
          {user.email}. Your habits sync automatically.
        </p>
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
      else await login(email, password)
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

  return (
    <>
      <TopBar showBack />
      <h1 style={{ marginTop: 8 }}>{mode === 'signup' ? 'Back up your habits' : 'Welcome back'}</h1>
      <p className="muted" style={{ marginTop: 8, maxWidth: '46ch' }}>
        {expired
          ? 'Your session ended. Sign in again to keep syncing; nothing on this device was lost.'
          : 'Everything you log on this device comes with you. Accretion works offline and syncs when you are back online.'}
      </p>
      <div className="segmented" style={{ marginTop: 20 }} role="tablist">
        <button className="chip" role="tab" aria-selected={mode === 'signup'} aria-pressed={mode === 'signup'} onClick={() => setMode('signup')}>
          Create account
        </button>
        <button className="chip" role="tab" aria-selected={mode === 'signin'} aria-pressed={mode === 'signin'} onClick={() => setMode('signin')}>
          Sign in
        </button>
      </div>
      <form onSubmit={submit}>
        {mode === 'signup' ? (
          <label className="field">
            <span>Name</span>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={60} />
          </label>
        ) : null}
        <label className="field">
          <span>Email</span>
          <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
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
        </div>
      </form>
    </>
  )
}
