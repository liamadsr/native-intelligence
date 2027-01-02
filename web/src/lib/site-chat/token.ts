/**
 * What a visitor's browser holds, and how it is known again.
 *
 *   • the PASS: signed here when the website's own page asks for the chat, so
 *     it says which chat and which address. Every other call needs one, and
 *     it ends after 12 hours. A trial's pass is its owner's;
 *   • the VISITOR id: random, made by the browser, kept there. We keep its hash;
 *   • the CHECK: before a first message the browser does a little work (about a
 *     quarter of a second) nobody sees. It costs a person nothing and a
 *     script that sends thousands a lot.
 *
 * Server only.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const DOMAIN = 'site-chat.v1.'
const PASS_MS = 12 * 3_600_000
export const CHECK_BITS = 13

function secret(): string {
  const s = process.env.RUN_SKILL_INTERNAL_SECRET?.trim()
  if (!s) throw new Error('[site-chat] RUN_SKILL_INTERNAL_SECRET is not set')
  return s
}
const sign = (v: string) => createHmac('sha256', secret()).update(DOMAIN + v).digest('base64url')

export interface Pass {
  /** The chat (site_chat.id). */
  site: string
  origin: string
  /** The owner trying it: their user id. */
  trial?: string
  salt: string
  exp: number
}
export function makePass(p: Pick<Pass, 'site' | 'origin' | 'trial'>, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ ...p, salt: randomBytes(9).toString('base64url'), exp: now + PASS_MS } satisfies Pass)).toString('base64url')
  return `${body}.${sign(body)}`
}
export function readPass(value: unknown, now = Date.now()): Pass | null {
  if (typeof value !== 'string' || value.length > 2000) return null
  const [body, mac, more] = value.split('.')
  if (!body || !mac || more !== undefined) return null
  const a = new Uint8Array(Buffer.from(mac))
  const b = new Uint8Array(Buffer.from(sign(body)))
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Pass
    return typeof p.exp === 'number' && p.exp > now ? p : null
  } catch {
    return null
  }
}

export const newKey = (): string => randomBytes(18).toString('base64url')
export const isKey = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{24}$/.test(v)
export const isVisitor = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{32,64}$/.test(v)
export const hashVisitor = (siteId: string, visitor: string): string => createHash('sha256').update(`${siteId}:${visitor}`).digest('hex')
/** An address is never stored: its keyed hash is, per website, so it says nothing anywhere else. */
export const hashConnection = (siteId: string, ip: string): string => createHmac('sha256', secret()).update(`${DOMAIN}ip.${siteId}:${ip}`).digest('hex')

/** The address the request came from, as our edge wrote it (never `x-forwarded-for`, which a client can send). An IPv6 home is its /64. */
export function connectionOf(headers: Headers): string {
  const ip = (headers.get('x-real-ip') ?? '').trim() || 'unknown'
  return ip.includes(':') && !ip.includes('.') ? ip.split(':').slice(0, 4).join(':') : ip
}

export function checkPasses(pass: Pass, clientId: string, answer: unknown, bits = CHECK_BITS): boolean {
  if (typeof answer !== 'string' || answer.length > 20) return false
  const h = createHash('sha256').update(`${pass.salt}:${clientId}:${answer}`).digest()
  for (let i = 0; i < bits; i++) if (h[i >> 3] & (128 >> (i & 7))) return false
  return true
}
