// The address of someone's own Accretion server, for the Android app.
const KEY = 'accretion:server'

export const serverAddress = (): string => localStorage.getItem(KEY) ?? ''
export const setServerAddress = (address: string): void => localStorage.setItem(KEY, address)

/**
 * "habits.example.com/" as "https://habits.example.com", or null when it isn't
 * an address. Only https: a password goes over it.
 */
export function readAddress(text: string): string | null {
  const typed = text.trim()
  try {
    const url = new URL(typed.includes('://') ? typed : `https://${typed}`)
    if (url.protocol !== 'https:' || !url.hostname.includes('.')) return null
    return url.origin + url.pathname.replace(/\/+$/, '').replace(/\/api$/, '')
  } catch {
    return null
  }
}
