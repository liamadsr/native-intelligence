/**
 * Telling one visitor from another without keeping anything of theirs, and
 * the visit's own pass.
 *
 *   • the VISITOR: website, connection and browser's name, mixed with a secret
 *     that is new each month. The old secret is deleted, so nobody, us
 *     included, can work last month's out again;
 *   • the PASS of a visit: what the page sends with the next things it says,
 *     and hands to the chat. It opens nothing: it only adds to that visit.
 *
 * Server only.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { Db } from '@/lib/site-chat/store'

const DOMAIN = 'site-visit.v1.'
function secret(): string {
  const s = process.env.RUN_SKILL_INTERNAL_SECRET?.trim()
  if (!s) throw new Error('[site-visits] RUN_SKILL_INTERNAL_SECRET is not set')
  return s
}
const sign = (siteId: string, visit: string) => createHmac('sha256', secret()).update(`${DOMAIN}${siteId}:${visit}`).digest('base64url').slice(0, 27)
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export const makeVisitPass = (siteId: string, visit: string): string => `${visit}.${sign(siteId, visit)}`
/** The visit it names, when it is this website's. */
export function readVisitPass(siteId: string, value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 80) return null
  const [visit, mac, more] = value.split('.')
  if (!ID.test(visit) || !mac || more !== undefined) return null
  const a = new Uint8Array(Buffer.from(mac))
  const b = new Uint8Array(Buffer.from(sign(siteId, visit)))
  return a.length === b.length && timingSafeEqual(a, b) ? visit : null
}

const monthOf = (now: number) => `${new Date(now).toISOString().slice(0, 7)}-01`
const kept = globalThis as unknown as { __niVisitSecret?: { month: string; secret: string } }
async function monthSecret(db: Db, now: number): Promise<string> {
  const month = monthOf(now)
  if (kept.__niVisitSecret?.month === month) return kept.__niVisitSecret.secret
  const { data, error } = await db.rpc('site_visit_secret_of', { p_month: month, p_fresh: randomBytes(32).toString('base64url') })
  if (error || typeof data !== 'string') throw new Error(`site_visit_secret_of failed: ${error?.message ?? 'nothing came back'}`)
  kept.__niVisitSecret = { month, secret: data }
  return data
}
export const forgetSecret = (): void => void delete kept.__niVisitSecret

export async function visitorOf(db: Db, siteId: string, who: { connection: string; browser: string }, now: number): Promise<string> {
  return createHmac('sha256', await monthSecret(db, now)).update(JSON.stringify([siteId, who.connection, who.browser])).digest('hex')
}
