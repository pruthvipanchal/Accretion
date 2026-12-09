// HTTP client with session handling. Access tokens live in memory only;
// the rotating refresh token lives in IndexedDB so every tab shares it.
// Refreshes are serialised across tabs with the Web Locks API: a tab that
// waited for the lock re-reads the (possibly already rotated) token first,
// so two tabs never present the same refresh token, which the server would
// treat as theft and revoke the session.
import { getKV, setKV } from '../db/db'

export const API_BASE: string = import.meta.env.VITE_API_URL ?? '/api'

export interface User {
  id: string
  email: string
  displayName: string
  timezone: string
  weekStart: number
}

interface SessionResponse {
  accessToken: string
  expiresIn: number
  refreshToken: string
  user: User
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message)
  }
}

type AuthListener = (user: User | null) => void
const authListeners = new Set<AuthListener>()
let access: { token: string; exp: number } | null = null

export function onAuthChange(fn: AuthListener): () => void {
  authListeners.add(fn)
  return () => authListeners.delete(fn)
}

function emit(user: User | null) {
  for (const fn of authListeners) fn(user)
}

export async function currentUser(): Promise<User | null> {
  return (await getKV<User>('user')) ?? null
}

async function storeSession(s: SessionResponse) {
  access = { token: s.accessToken, exp: Date.now() + (s.expiresIn - 30) * 1000 }
  await setKV('refreshToken', s.refreshToken)
  await setKV('user', s.user)
  emit(s.user)
}

export const NO_SERVER = 'Sync isn’t available here: this copy of Accretion runs without a server.'

/** The JSON object in a response body; {} when empty; null when it isn't JSON. */
export function parseBody(text: string): Record<string, unknown> | null {
  if (!text.trim()) return {}
  try {
    const v: unknown = JSON.parse(text)
    return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

async function raw<T>(path: string, init: RequestInit = {}, token?: string): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body !== undefined) headers.set('Content-Type', 'application/json')
  if (token) headers.set('Authorization', `Bearer ${token}`)
  let res: Response
  try {
    res = await fetch(API_BASE + path, { ...init, headers })
  } catch {
    throw new ApiError(0, 'offline', 'You appear to be offline.')
  }
  if (res.status === 204) return undefined as T
  const body = parseBody(await res.text().catch(() => ''))
  if (body === null) {
    // Not the API: a static host's HTML fallback, or a proxy's error page.
    // Never treat that as success, or a sign-in would store an empty session.
    if (res.ok || res.status === 404) throw new ApiError(404, 'no_server', NO_SERVER)
    throw new ApiError(res.status, 'unavailable', 'The server is unavailable right now. Try again in a minute.')
  }
  if (!res.ok) {
    const err = (body as { error?: { code: string; message: string } }).error
    throw new ApiError(res.status, err?.code ?? 'http_error', err?.message ?? res.statusText)
  }
  return body as T
}

async function refresh(): Promise<string | null> {
  const run = async () => {
    // Another tab may have refreshed while we waited for the lock.
    if (access && access.exp > Date.now()) return access.token
    const token = await getKV<string>('refreshToken')
    if (!token) return null
    try {
      const s = await raw<SessionResponse>('/v1/auth/refresh', { method: 'POST', body: JSON.stringify({ refreshToken: token }) })
      await storeSession(s)
      return s.accessToken
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        await setKV('refreshToken', null)
        await setKV('sessionExpired', true)
        emit(null)
      }
      throw e
    }
  }
  if ('locks' in navigator) return navigator.locks.request('accretion-refresh', run)
  return run()
}

/** Authenticated request; refreshes the access token once on expiry. */
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  let token = access && access.exp > Date.now() ? access.token : await refresh()
  if (!token) throw new ApiError(401, 'signed_out', 'Sign in to sync.')
  try {
    return await raw<T>(path, init, token)
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 401) throw e
    access = null
    token = await refresh()
    if (!token) throw e
    return raw<T>(path, init, token)
  }
}

export async function register(input: { email: string; password: string; displayName: string }): Promise<User> {
  const s = await raw<SessionResponse>('/v1/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      ...input,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      weekStart: (await getKV<number>('weekStart')) ?? 1,
    }),
  })
  await setKV('sessionExpired', false)
  await storeSession(s)
  return s.user
}

export async function login(email: string, password: string): Promise<User> {
  const s = await raw<SessionResponse>('/v1/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) })
  await setKV('sessionExpired', false)
  await storeSession(s)
  return s.user
}

export async function logout(): Promise<void> {
  const token = await getKV<string>('refreshToken')
  access = null
  if (token) await raw('/v1/auth/logout', { method: 'POST', body: JSON.stringify({ refreshToken: token }) }).catch(() => undefined)
  await setKV('refreshToken', null)
  await setKV('user', null)
  emit(null)
}

export async function isSignedIn(): Promise<boolean> {
  return !!(await getKV<string>('refreshToken'))
}
