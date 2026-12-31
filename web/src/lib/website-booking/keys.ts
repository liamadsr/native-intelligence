/**
 * The two secrets between a website and here. The key (`wk_…`) says which
 * website is calling: only its SHA-256 is kept, so it is shown once. The
 * signing secret (`ws_…`) proves to the website that a call is ours: we need
 * it again for each call, so it is kept encrypted. Neither is ever logged.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const make = (prefix: 'wk' | 'ws') => `${prefix}_${randomBytes(32).toString('base64url')}`

export const hashKey = (key: string): string => createHash('sha256').update(key).digest('hex')

export function makeKey(): { key: string; hash: string; last4: string } {
  const key = make('wk')
  return { key, hash: hashKey(key), last4: key.slice(-4) }
}

export const makeSecret = (): string => make('ws')

/** The bearer key of a request, when it has the shape of one. Pure. */
export function bearerKey(header: string | null): string | null {
  return /^Bearer (wk_[A-Za-z0-9_-]{43})$/.exec(header ?? '')?.[1] ?? null
}

export const signature = (secret: string, time: string, body: string): string => `v1=${createHmac('sha256', secret).update(`${time}.${body}`).digest('hex')}`

/** What the website checks; here for its fake and the tests. Pure. */
export function signedBy(secret: string, time: string, body: string, given: string, now = Date.now()): boolean {
  if (!/^\d{1,12}$/.test(time) || Math.abs(now / 1000 - Number(time)) > 300) return false
  const a = new Uint8Array(Buffer.from(signature(secret, time, body)))
  const b = new Uint8Array(Buffer.from(given))
  return a.length === b.length && timingSafeEqual(a, b)
}
