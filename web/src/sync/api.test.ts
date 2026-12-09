/// <reference types="node" />
// The client must cope with deployments that have no API behind /api: static
// hosts answer every path with their HTML fallback page and a 200.
import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getKV } from '../db/db'
import { probeServer, sameKey } from '../lib/server'
import { login, parseBody } from './api'

const html = (status = 200) => new Response('<!doctype html><title>Accretion</title>', { status, headers: { 'content-type': 'text/html' } })

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('parseBody', () => {
  it('accepts JSON objects with or without a content type, and rejects HTML', () => {
    expect(parseBody('{"a":1}')).toEqual({ a: 1 })
    expect(parseBody('')).toEqual({})
    expect(parseBody('<!doctype html>')).toBeNull()
    expect(parseBody('"text"')).toBeNull()
  })
})

describe('api client without a server', () => {
  it('refuses an HTML fallback page instead of storing an empty session', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => html()),
    )
    await expect(login('a@b.co', 'correct horse')).rejects.toMatchObject({ status: 404, code: 'no_server' })
    expect(await getKV('user')).toBeUndefined()
    expect(await getKV('refreshToken')).toBeUndefined()
  })

  it('reports a proxy error page as temporarily unavailable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => html(502)),
    )
    await expect(login('a@b.co', 'correct horse')).rejects.toMatchObject({ status: 502, code: 'unavailable' })
  })
})

describe('probeServer', () => {
  it('recognises a server, a static host, and an unreachable network', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"status":"ok"}')),
    )
    expect(await probeServer()).toBe('online')
    expect(await getKV('server')).toBe('online')

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => html()),
    )
    expect(await probeServer()).toBe('absent')
    expect(await getKV('server')).toBe('absent')

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => html(503)),
    )
    expect(await probeServer()).toBe('unknown')

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))),
    )
    expect(await probeServer()).toBe('unknown')
    expect(await getKV('server')).toBe('absent') // an offline start keeps what we knew
  })
})

describe('sameKey', () => {
  const key = new Uint8Array([4, 1, 2, 3])
  it('matches the key a subscription was made with', () => {
    expect(sameKey(new Uint8Array([4, 1, 2, 3]).buffer, key)).toBe(true)
  })
  it('spots a subscription made for other keys', () => {
    expect(sameKey(new Uint8Array([4, 9, 9, 9]).buffer, key)).toBe(false)
    expect(sameKey(new Uint8Array([4, 1, 2]).buffer, key)).toBe(false)
  })
  it('keeps the subscription when the browser does not report its key', () => {
    expect(sameKey(null, key)).toBe(true)
  })
})
