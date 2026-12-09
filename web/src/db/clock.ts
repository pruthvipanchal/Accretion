// Hybrid logical clock + UUIDv7, matching the server's expectations:
// HLC = "<13-digit wall ms>-<4-digit counter>-<node id>", lexically ordered.

const NODE_KEY = 'accretion:node'
const WALL_KEY = 'accretion:hlc-wall'
const OFFSET_KEY = 'accretion:clock-offset'

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

function randomNode(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
  const bytes = crypto.getRandomValues(new Uint8Array(10))
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('')
}

export const nodeId: string = (() => {
  const s = storage()
  let id = s?.getItem(NODE_KEY)
  if (!id || !/^[a-z0-9]{1,16}$/.test(id)) {
    id = randomNode()
    s?.setItem(NODE_KEY, id)
  }
  return id
})()

let lastWall = Number(storage()?.getItem(WALL_KEY) ?? 0) || 0
let counter = 0
/** Server time minus local time, learned from sync responses. */
let offset = Number(storage()?.getItem(OFFSET_KEY) ?? 0) || 0

export function setClockOffset(ms: number): void {
  // Only correct meaningful skew; small jitter is irrelevant for LWW.
  offset = Math.abs(ms) > 30_000 ? ms : 0
  storage()?.setItem(OFFSET_KEY, String(offset))
}

export function nextHLC(): string {
  const now = Date.now() + offset
  if (now > lastWall) {
    lastWall = now
    counter = 0
  } else {
    counter++
    if (counter > 9999) {
      lastWall++
      counter = 0
    }
  }
  storage()?.setItem(WALL_KEY, String(lastWall))
  return `${String(lastWall).padStart(13, '0')}-${String(counter).padStart(4, '0')}-${nodeId}`
}

/** HLC receive rule: never issue a clock older than one we have seen. */
export function observeHLC(hlc: string): void {
  const wall = Number(hlc.slice(0, 13))
  if (Number.isFinite(wall) && wall > lastWall && wall <= Date.now() + offset + 5 * 60_000) {
    lastWall = wall
    counter = 0
  }
}

/** RFC 9562 UUIDv7: time-ordered ids clients can mint offline. */
export function uuidv7(now = Date.now()): string {
  const b = crypto.getRandomValues(new Uint8Array(16))
  const ms = BigInt(now)
  for (let i = 0; i < 6; i++) b[i] = Number((ms >> BigInt(8 * (5 - i))) & 0xffn)
  b[6] = 0x70 | (b[6] & 0x0f)
  b[8] = 0x80 | (b[8] & 0x3f)
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
