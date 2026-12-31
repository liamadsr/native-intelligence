/**
 * Connecting a business's website, in three steps: its address, its key, and a
 * practice booking that goes through every door and comes off again. Then the
 * bookings it already has are copied in, and it is on. Server only.
 */
import { randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { listCountedEvents } from '@/lib/availability/busy'
import { readHostClaims } from '@/lib/availability/claims'
import { getJobLink } from '@/lib/booking-links/store'
import { encryptCredential } from '@/lib/crypto/credentials'
import { bookingSetup } from '@/lib/customers/slots'
import { cancelForSite, siteContext } from './doors'
import { makeKey, makeSecret } from './keys'
import { callSite } from './site'
import { connectionById, patchConnection, siteBooking, type Connection } from './store'
import { catchUp, readComing, SiteTrouble, type ComingItem, type SyncDeps } from './sync'
import { whenWords, type ComingBookings, type Practice } from './types'
import { changedAnswer, checkAnswer, hostOf } from './wire'

/** A step the owner can read when it is refused. */
export type SetupResult<T = object> = ({ ok: true } & T) | { ok: false; status: 400 | 404 | 409 | 502; error: string }

const no = (status: 400 | 404 | 409 | 502, error: string) => ({ ok: false as const, status, error })

/** The workspace's live connection, or null. */
export async function liveConnection(db: SupabaseClient, workspaceId: string): Promise<Connection | null> {
  const { data, error } = await db.from('website_connection').select('id').eq('workspace_id', workspaceId).is('disconnected_at', null).order('created_at', { ascending: false }).limit(1).maybeSingle<{ id: string }>()
  if (error) throw new Error(`website_connection read failed: ${error.message}`)
  return data ? connectionById(db, data.id) : null
}

const secrets = () => {
  const key = makeKey()
  const secret = makeSecret()
  return { shown: { key: key.key, secret }, row: { key_hash: key.hash, key_last4: key.last4, key_made_at: new Date().toISOString(), secret_encrypted: encryptCredential(secret) } }
}

/** Steps 1 and 2: the address and what it is given. Both secrets are shown this once. */
export async function connectWebsite(db: SupabaseClient, input: { workspaceId: string; host: string; bookWithoutAsking: boolean }): Promise<SetupResult<{ key: string; secret: string }>> {
  const typed = hostOf(input.host)
  if ('error' in typed) return no(400, typed.error)
  const link = await getJobLink(db, input.workspaceId)
  if (!link) return no(409, 'Set the hours customers can book first, on the Business page')
  const had = await liveConnection(db, input.workspaceId)
  if (had?.enabled) return no(409, `${had.host} is connected. Disconnect it first`)
  const { shown, row } = secrets()
  const fields = { ...row, host: typed.host, link_id: link.id, owner_user_id: link.ownerUserId, book_without_asking: input.bookWithoutAsking, updated_at: new Date().toISOString() }
  // Started before and not finished: the same connection, with a key of its own.
  const { error } = had
    ? await db.from('website_connection').update({ ...fields, practice: null, misses: 0, failing_since: null, last_read_at: null, last_ok_at: null, site: {} }).eq('id', had.id).eq('enabled', false)
    : await db.from('website_connection').insert({ ...fields, workspace_id: input.workspaceId })
  if (error) throw new Error(`website_connection write failed: ${error.message}`)
  return { ok: true, ...shown }
}

/** A new key and signing secret: the old ones stop at once. */
export async function renewKey(db: SupabaseClient, c: Connection): Promise<{ key: string; secret: string }> {
  const { shown, row } = secrets()
  const { error } = await db.from('website_connection').update({ ...row, updated_at: new Date().toISOString() }).eq('id', c.id)
  if (error) throw new Error(`website_connection update failed: ${error.message}`)
  return shown
}

const PRACTICE_MS = 5 * 60_000
const LONG_CALL_MS = 25_000

/** Step 3: a booking nobody made, through every door and off again. Emails nobody, and leaves nothing. */
export async function practiceBooking(db: SupabaseClient, c: Connection, deps: SyncDeps = {}): Promise<Practice> {
  const now = deps.now ?? Date.now
  const reference = `practice-${randomBytes(8).toString('hex')}`
  const until = new Date(now() + PRACTICE_MS).toISOString()
  const p: Practice = { state: 'running', at: new Date(now()).toISOString(), start: null, moved_to: null, error: null }
  const save = () => patchConnection(db, c.id, { practice: { ...p, reference, until } })
  await save()
  try {
    const ask = async (step: 'book' | 'finish') => {
      const asked = await callSite(c, 'check', { id: crypto.randomUUID(), since: p.at, practice: { reference, step } }, { ...deps, timeoutMs: LONG_CALL_MS })
      if (!asked.ok) throw new SiteTrouble(asked.why)
      const parsed = checkAnswer.safeParse(asked.data)
      if (!parsed.success || !parsed.data.practice) throw new SiteTrouble('Its answer made no sense')
      return parsed.data.practice
    }
    const first = await ask('book')
    const booked = await siteBooking(db, c.id, reference)
    if (!first.times) throw new SiteTrouble('It couldn’t read your open times')
    if (!first.hold) throw new SiteTrouble('It couldn’t hold a time')
    if (!first.book || !booked?.booking_id) throw new SiteTrouble('It couldn’t book the practice time')
    p.start = new Date(booked.starts_at).toISOString()

    // A change made here, as the owner's own would reach it.
    const heard = await callSite(c, 'changed', { id: crypto.randomUUID(), reference, seq: booked.seq + 1, state: 'booked', start: p.start, end: new Date(booked.ends_at).toISOString(), tell: false, practice: true }, deps)
    if (!heard.ok) throw new SiteTrouble(heard.why)
    const read = changedAnswer.safeParse(heard.data)
    if (!read.success || !read.data.applied) throw new SiteTrouble('It didn’t take a change made here')

    const last = await ask('finish')
    const after = await siteBooking(db, c.id, reference)
    if (!last.move || !after || new Date(after.starts_at).toISOString() === p.start) throw new SiteTrouble('It couldn’t move the practice booking')
    p.moved_to = new Date(after.starts_at).toISOString()
    if (!last.cancel || after.site_state !== 'cancelled') throw new SiteTrouble('It couldn’t cancel the practice booking')
    p.state = 'worked'
  } catch (err) {
    if (!(err instanceof SiteTrouble)) console.error(`[website-booking] the practice booking failed: ${err instanceof Error ? err.message : String(err)}`)
    p.state = 'failed'
    p.error = err instanceof SiteTrouble ? err.message : 'Something went wrong here. Try again in a minute'
  } finally {
    // Whatever happened, it comes off the calendar.
    const row = await siteBooking(db, c.id, reference).catch(() => null)
    if (row) {
      const x = siteContext(db, c, deps)
      await cancelForSite(x, row).catch(() => null)
      await db.rpc('website_release', { p_connection: c.id, p_reference: reference })
      await x.done()
    }
  }
  await patchConnection(db, c.id, { practice: { ...p, reference, until: new Date(now()).toISOString() }, ...(p.state === 'worked' ? { last_ok_at: new Date(now()).toISOString(), misses: 0, failing_since: null } : {}) })
  return p
}

/** Which of these have an hour a booking here has already. (Anything else on the calendar then may be the owner's own note of the same pickup.) */
async function clashing(db: SupabaseClient, c: Connection, coming: readonly ComingItem[]): Promise<Set<string>> {
  if (!coming.length) return new Set()
  const { rules } = await bookingSetup(db, { workspaceId: c.workspace_id, ownerUserId: c.owner_user_id })
  const length = rules.slotMinutes * 60_000
  const at = coming.map((b) => Date.parse(b.start))
  const claims = await readHostClaims(db, c.owner_user_id, { timeMin: new Date(Math.min(...at)).toISOString(), timeMax: new Date(Math.max(...at) + length).toISOString() })
  const { data, error } = await db.from('website_booking').select('booking_id, reference').eq('connection_id', c.id).in('reference', coming.map((b) => b.reference))
  if (error) throw new Error(`website_booking read failed: ${error.message}`)
  const own = new Map(((data ?? []) as Array<{ booking_id: string | null; reference: string }>).map((r) => [r.reference, r.booking_id]))
  const meets = (a: number, b: { start: string; end: string }) => a < Date.parse(b.end) && a + length > Date.parse(b.start)
  return new Set(coming.filter((b, i) => claims.some((k) => k.bookingId !== (own.get(b.reference) ?? undefined) && meets(at[i], k)) || coming.some((o, j) => j !== i && Math.abs(at[j] - at[i]) < length)).map((b) => b.reference))
}

/** What the website already has booked, before it is turned on. */
export async function comingBookings(db: SupabaseClient, c: Connection, deps: SyncDeps = {}): Promise<SetupResult<ComingBookings>> {
  try {
    const coming = (await readComing(c, deps)).filter((b) => !b.cancelled)
    const clashes = await clashing(db, c, coming)
    const { timeZone } = await bookingSetup(db, { workspaceId: c.workspace_id, ownerUserId: c.owner_user_id })
    return { ok: true, count: coming.length, clashes: clashes.size, items: [...coming].sort((a, b) => a.start.localeCompare(b.start)).map((b) => ({ reference: b.reference, name: b.customer.name, when: whenWords(b.start, timeZone, true), clash: clashes.has(b.reference) })) }
  } catch (err) {
    if (err instanceof SiteTrouble) return no(502, err.message)
    throw err
  }
}

/** Turn it on: its bookings onto the calendar first, then its door open. */
export async function turnOn(db: SupabaseClient, c: Connection, deps: SyncDeps = {}): Promise<SetupResult<{ copied: number }>> {
  if (c.enabled) return { ok: true, copied: 0 }
  if (c.practice?.state !== 'worked') return no(409, 'Make the practice booking first')
  const at = new Date((deps.now ?? Date.now)()).toISOString()
  try {
    // A calendar that can't be read now couldn't answer the website either.
    await listCountedEvents(c.owner_user_id, { timeMin: at, timeMax: new Date(Date.parse(at) + 86_400_000).toISOString(), workspaceId: c.workspace_id })
  } catch {
    return no(502, 'Your calendar can’t be read right now. Check it is connected, then try again')
  }
  try {
    const all = await readComing(c, deps)
    const coming = all.filter((b) => !b.cancelled)
    const clashes = await clashing(db, c, coming)
    if (clashes.size) return no(409, `${clashes.size === 1 ? 'One booking' : `${clashes.size} bookings`} on your website ${clashes.size === 1 ? 'has' : 'have'} a time that’s taken here. Move one of the two first`)
    const x = siteContext(db, c, deps)
    const left = await catchUp(x, all)
    await x.done()
    if (left) return no(502, `${left === 1 ? 'One booking' : `${left} bookings`} couldn’t be put on your calendar. Try again: the others stay`)
    await patchConnection(db, c.id, { enabled: true, enabled_at: at, emailed_until: at, misses: 0, failing_since: null })
    return { ok: true, copied: coming.length }
  } catch (err) {
    if (err instanceof SiteTrouble) return no(502, err.message)
    throw err
  }
}

/** Turned off, its key still opens the door to "off"; disconnected, for good. What is booked stays. */
export async function turnOff(db: SupabaseClient, c: Connection, forGood: boolean): Promise<void> {
  const at = new Date().toISOString()
  await patchConnection(db, c.id, { enabled: false, misses: 0, failing_since: null, ...(forGood ? { disconnected_at: at } : {}) })
  const { error } = await db.from('host_time_claim').delete().eq('host_user_id', c.owner_user_id).eq('kind', 'hold').in('website_booking_id', await heldBy(db, c.id))
  if (error) throw new Error(`held times not let go: ${error.message}`)
}

async function heldBy(db: SupabaseClient, connectionId: string): Promise<string[]> {
  const { data, error } = await db.from('website_booking').select('id').eq('connection_id', connectionId).eq('state', 'held')
  if (error) throw new Error(`website_booking read failed: ${error.message}`)
  return ((data ?? []) as Array<{ id: string }>).map((r) => r.id)
}

/** What whoever looks after the site needs. The keys are never in it. Pure. */
export function setupSteps(host: string, address: string): string {
  return [
    `Connect ${host} to its booking calendar`,
    '',
    '1. Add these settings to the website’s server, never to a page people can open:',
    `   NI_CALENDAR_URL = ${address}`,
    '   NI_CALENDAR_KEY = the key (starts with wk_), sent to you separately',
    '   NI_CALENDAR_SECRET = the signing secret (starts with ws_), sent to you separately',
    '   NI_CALENDAR_MODE = watch',
    '2. Release the website. With "watch", nothing changes for customers.',
    '3. Say when it is done. The practice booking then checks everything.',
    '4. Once it is turned on in Native Intelligence, set NI_CALENDAR_MODE to on and release again.',
    '',
    'To go back at any time, set NI_CALENDAR_MODE to off.',
  ].join('\n')
}
