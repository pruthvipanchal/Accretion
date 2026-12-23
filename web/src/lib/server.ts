// Calls that need the server: the AI coach, push subscriptions, settings.
import type { Kind, Measure, Schedule } from '../engine/types'
import { API_BASE, ApiError, api } from '../sync/api'

export interface Review {
  weekStart: string
  content: string
  model: string
  createdAt: string
}

export async function fetchReview(refresh = false): Promise<{ review: Review; cached: boolean }> {
  return api('/v1/coach/review', { method: 'POST', body: JSON.stringify({ refresh }) })
}

export interface Suggestion {
  name: string
  emoji: string
  kind: Kind
  measure: Measure
  target: number
  unit: string
  schedule: Schedule
  reason: string
}

export async function suggestHabits(goal: string): Promise<Suggestion[]> {
  const res = await api<{ suggestions: Suggestion[] }>('/v1/coach/suggest', { method: 'POST', body: JSON.stringify({ goal }) })
  return res.suggestions
}

export async function updateSettings(patch: { weekStart?: number; timezone?: string; displayName?: string }): Promise<void> {
  await api('/v1/me', { method: 'PATCH', body: JSON.stringify(patch) })
}

export function pushSupported(): boolean {
  return !__DEMO__ && typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

export async function currentPushSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null
  const reg = await navigator.serviceWorker.getRegistration()
  return (await reg?.pushManager.getSubscription()) ?? null
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4)
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

export async function enablePush(): Promise<void> {
  if (!pushSupported()) throw new Error('This browser does not support notifications. On iPhone, add Accretion to your Home Screen first.')
  const res = await fetch(`${API_BASE}/v1/push/key`)
  const key = (await res.json()) as { enabled: boolean; publicKey?: string }
  if (!key.enabled || !key.publicKey) throw new Error('Reminders are not configured on this server.')
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') throw new Error('Notifications are blocked. Allow them in your browser settings, then try again.')
  const reg = await navigator.serviceWorker.ready
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key.publicKey) }))
  await api('/v1/push/subscriptions', { method: 'POST', body: JSON.stringify(sub.toJSON()) })
}

export async function disablePush(): Promise<void> {
  const sub = await currentPushSubscription()
  if (!sub) return
  await api('/v1/push/subscriptions', { method: 'DELETE', body: JSON.stringify({ endpoint: sub.endpoint }) }).catch((e) => {
    if (!(e instanceof ApiError)) throw e
  })
  await sub.unsubscribe()
}

export async function sendTestPush(): Promise<{ sent: number; failed: number }> {
  return api('/v1/push/test', { method: 'POST' })
}
