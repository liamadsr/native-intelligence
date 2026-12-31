/**
 * Keeping a website and the calendar here in step: one pass over a connection,
 * every five minutes and right after something happened. In order: ask the
 * website how it is, settle what it did on its own, tell it what changed here,
 * and send the owner what they are owed. Passes over one connection never
 * overlap (src/lib/inngest/website-booking.ts). Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { bookingSetup, findOpenSlots, isSlotFree } from '@/lib/customers/slots'
import { upsertCustomerContact } from '@/lib/customers/contacts'
import { getBooking } from '@/lib/customers/store'
import type { CustomerBooking } from '@/lib/customers/types'
import { arriveAtDoor } from '@/lib/leads/door'
import { bookForSite, cancelForSite, moveForSite, siteContext, type DoorDeps } from './doors'
import { sendOwnerEmails, shortKind, type OwnerEmailDeps } from './owner-email'
import { callSite, type SiteDeps } from './site'
import { changeKind } from './page'
import { connectionById, dropChanges, noteEvent, oweEmail, patchConnection, patchSiteBooking, siteBooking, siteKnows, siteWaits, type Connection, type EventWhat, type SiteBooking } from './store'
import { CHANGE_TRIES_MS, firstName, MISSES_SHOWN, whenWords, windowWords, type ClashView } from './types'
import { bookBody, changedAnswer, checkAnswer, detailOf, waitingItem, type BookBody, type CheckAnswer, type WaitingItem } from './wire'

export interface SyncDeps extends SiteDeps, OwnerEmailDeps, Pick<DoorDeps, 'listEvents' | 'moveEvent' | 'deleteEvent'> {
  now?: () => number
}

export type SyncResult = 'off' | 'missed' | 'watching' | 'done'

type Ctx = ReturnType<typeof siteContext>

/** Checks come every five minutes, give or take the queue. */
const MISS_EVERY_MS = 4 * 60_000

const iso = (at: string) => new Date(at).toISOString()
const why = (err: unknown) => (err instanceof Error ? err.message : String(err))
const compare = async (db: SupabaseClient, id: string) => {
  const { error } = await db.rpc('website_booking_compare', { p_id: id })
  if (error) throw new Error(`website_booking_compare failed: ${error.message}`)
}

/** One pass. Throws only when our own database can't be read. */
export async function syncConnection(db: SupabaseClient, connectionId: string, deps: SyncDeps = {}): Promise<SyncResult> {
  const c = await connectionById(db, connectionId)
  if (!c || !c.enabled || c.disconnected_at) return 'off'
  const now = (deps.now ?? Date.now)()
  const at = new Date(now).toISOString()
  const asked = await callSite(c, 'check', { id: crypto.randomUUID(), since: c.emailed_until ?? c.enabled_at ?? c.key_made_at }, deps)
  const parsed = asked.ok ? checkAnswer.safeParse(asked.data) : null
  if (!parsed?.success) {
    await missed(db, c, at)
    await sendOwnerEmails(db, c, null, deps)
    return 'missed'
  }
  const answer = parsed.data
  const x = siteContext(db, c, { now: () => now, listEvents: deps.listEvents, moveEvent: deps.moveEvent, deleteEvent: deps.deleteEvent })
  await noteEmails(db, c, answer)
  const waiting = new Set(answer.waiting.map((w) => (w as { reference?: string } | null)?.reference ?? ''))

  // Just switched on over there: what it did by its own list until now comes first, and again next time if some of it didn't go.
  let mode = answer.mode
  if (answer.mode === 'on' && c.site.mode !== 'on') {
    try {
      if (await catchUp(x, await readComing(c, deps), waiting)) mode = 'watch'
    } catch (err) {
      console.error(`[website-booking] its coming bookings were not read: ${why(err)}`)
      mode = 'watch'
    }
  }
  let settled = { booked: 0, clashes: 0 }
  if (answer.mode === 'on') {
    settled = await settle(x, answer)
    await letGo(db, c, [...waiting], at)
  }
  const told = answer.mode === 'on' ? await deliver(db, c, at, deps) : []
  await x.done()

  if (c.misses >= MISSES_SHOWN && c.failing_since) await oweEmail(db, { connectionId: c.id, kind: 'back', onceKey: `back:${c.id}:${iso(c.failing_since)}`, detail: { at, ...settled, told } })
  await patchConnection(db, c.id, { checked_at: at, last_ok_at: at, misses: 0, failing_since: null, site: { mode, rules: answer.rules } })
  await sendOwnerEmails(db, c, { waiting }, deps)
  return answer.mode === 'on' ? 'done' : 'watching'
}

/** What was just settled goes out in this same pass: its customer has waited long enough. */
async function letGo(db: SupabaseClient, c: Connection, references: string[], at: string): Promise<void> {
  if (!references.length) return
  const { data, error } = await db.from('website_booking').select('id').eq('connection_id', c.id).in('reference', references)
  if (error) throw new Error(`website_booking read failed: ${error.message}`)
  const ids = ((data ?? []) as Array<{ id: string }>).map((r) => r.id)
  if (!ids.length) return
  const { error: failed } = await db.from('website_change').update({ not_before: at }).in('website_booking_id', ids).is('delivered_at', null).is('gave_up_at', null)
  if (failed) throw new Error(`website_change update failed: ${failed.message}`)
}

async function missed(db: SupabaseClient, c: Connection, at: string): Promise<void> {
  const since = c.failing_since ?? at
  // A pass asked for between two checks is no second miss.
  if (c.misses && c.checked_at && Date.parse(at) - Date.parse(c.checked_at) < MISS_EVERY_MS) return
  const misses = c.misses + 1
  await patchConnection(db, c.id, { checked_at: at, misses, failing_since: since })
  if (misses >= MISSES_SHOWN) await oweEmail(db, { connectionId: c.id, kind: 'down', onceKey: `down:${c.id}:${iso(since)}`, detail: { since: iso(since) } })
}

/** The booking emails that went out to customers, for the screens. */
async function noteEmails(db: SupabaseClient, c: Connection, answer: CheckAnswer): Promise<void> {
  let until = c.emailed_until
  for (const e of answer.emailed) {
    const row = await siteBooking(db, c.id, e.reference)
    if (row) await noteEvent(db, row, `emailed_${e.what}`, e.at, null)
    if (!until || Date.parse(e.at) > Date.parse(until)) until = e.at
  }
  if (until && until !== c.emailed_until) await patchConnection(db, c.id, { emailed_until: until })
}

/** What the website did while it couldn't reach us, oldest first. One that can't be settled now waits for the next pass, and stops no other. */
async function settle(x: Ctx, answer: CheckAnswer): Promise<{ booked: number; clashes: number }> {
  const n = { booked: 0, clashes: 0 }
  for (const raw of answer.waiting) {
    const item = waitingItem(raw)
    if (!item) {
      console.error('[website-booking] something the website did on its own could not be read')
      continue
    }
    try {
      const did = await settleOne(x, item)
      if (did === 'booked') n.booked++
      if (did === 'clash') n.clashes++
    } catch (err) {
      console.error(`[website-booking] not settled this time: ${why(err)}`)
    }
  }
  return n
}

async function settleOne(x: Ctx, item: WaitingItem): Promise<'booked' | 'clash' | 'cancelled' | 'nothing'> {
  const { db, c } = x
  const row = await siteBooking(db, c.id, item.reference)
  if (item.state === 'cancelled') return cancelled(x, item, row)
  if (row?.clash && Date.parse(String(row.clash.start)) === Date.parse(item.start)) return 'nothing'

  const booking = row?.booking_id ? await getBooking(db, c.workspace_id, row.booking_id) : null
  if (row && booking && Date.parse(booking.startsAt) !== Date.parse(item.start) && overtaken(item, row.seq, row.seq_at)) {
    // Our word stands, and is on its way: said again if it isn't.
    await siteWaits(db, row.id, item.start)
    return 'nothing'
  }
  if (row && booking && booking.state !== 'confirmed') {
    // Waiting for the owner, or called off here: the change says which, once there is one.
    if (row.site_state === 'none') await siteWaits(db, row.id, item.start)
    return 'nothing'
  }
  if (row && booking) {
    // The owner moved it meanwhile, and the website hasn't heard: the owner's time stands.
    if (row.site_state !== 'pending' && row.site_state !== 'none' && row.seq > row.site_seq) return 'nothing'
    if (Date.parse(booking.startsAt) === Date.parse(item.start)) {
      // Booked all along: only our answer was lost.
      await siteWaits(db, row.id, item.start)
      return 'nothing'
    }
    return movedAlone(x, item, row, booking)
  }

  const made = await bookForSite(x, item, { alone: true })
  if (made.status === 'unavailable' || made.status === 'exists') return 'nothing'
  if (made.status === 'taken' || made.status === 'day_full') return clashed(x, item, null)
  if (!('row' in made)) return 'nothing'
  await noteEvent(db, made.row, 'booked', item.taken_at, 'customer', { alone: true })
  await noteEvent(db, made.row, 'confirmed', new Date(x.now).toISOString(), null)
  return 'booked'
}

/**
 * The website did this before it heard our last word, which says otherwise.
 * One it did after is news, though it carries an old number: our answer to
 * the one before was lost. A move gives way to what was decided here since; a
 * cancel only to what the website has heard.
 */
const overtaken = (item: WaitingItem, ours: number, since: string): boolean => item.seq < ours && Date.parse(item.taken_at) <= Date.parse(since)

async function cancelled(x: Ctx, item: WaitingItem, had: SiteBooking | null): Promise<'cancelled' | 'nothing'> {
  const { db, c } = x
  const row = had ?? (await newRow(x, item))
  if (row.site_state !== 'cancelled' && overtaken(item, row.site_seq, row.site_seq_at)) return 'nothing'
  // One already cancelled here whose answer was lost: the website still needs to hear it.
  await patchSiteBooking(db, row.id, { site_state: 'cancelling', clash: null, ...(row.booking_id ? {} : { state: 'cancelled' as const }) })
  const gone = await cancelForSite(x, { ...row, clash: null })
  await compare(db, row.id)
  if (gone || !had) await noteEvent(db, { id: row.id, connection_id: c.id }, 'cancelled', item.taken_at, 'customer', { alone: true })
  return 'cancelled'
}

/** The website moved it on its own: the new hour if it is free, else both keep what they have until the owner chooses. */
async function movedAlone(x: Ctx, item: WaitingItem, row: SiteBooking, booking: CustomerBooking): Promise<'booked' | 'clash' | 'nothing'> {
  const { db, c } = x
  const length = Date.parse(booking.endsAt) - Date.parse(booking.startsAt)
  const slot = { start: item.start, end: new Date(Date.parse(item.start) + length).toISOString() }
  const who = { workspaceId: c.workspace_id, ownerUserId: c.owner_user_id }
  const free = await isSlotFree(db, who, slot, { now: () => x.now, ...(x.deps.listEvents ? { listEvents: x.deps.listEvents } : {}), except: { bookingId: booking.id, eventId: booking.calendarEventId, websiteBookingId: row.id } })
  if (!free) return clashed(x, item, row)
  // Nothing is said until the calendar has it: a move put back is no word of ours.
  await patchSiteBooking(db, row.id, { site_state: 'none' })
  const moved = await moveForSite(x, row, booking, slot, (await bookingSetup(db, who)).timeZone)
  if (moved === 'taken') return clashed(x, item, row)
  if (moved === 'failed') {
    await patchSiteBooking(db, row.id, { site_state: 'pending', site_starts_at: item.start })
    // The owner moved it in that moment: that is said.
    if ((await getBooking(db, c.workspace_id, booking.id))?.startsAt !== booking.startsAt) await compare(db, row.id)
    return 'nothing'
  }
  await noteEvent(db, row, 'moved', item.taken_at, 'customer', { from: iso(booking.startsAt), to: slot.start, alone: true })
  await siteWaits(db, row.id, item.start)
  return 'booked'
}

/** The website's name for something we have no booking of. */
async function newRow(x: Ctx, item: WaitingItem): Promise<SiteBooking> {
  const { db, c } = x
  const { timeZone: _zone, rules } = await bookingSetup(db, { workspaceId: c.workspace_id, ownerUserId: c.owner_user_id })
  const { error } = await db.from('website_booking').upsert(
    { workspace_id: c.workspace_id, connection_id: c.id, reference: item.reference, state: 'released', starts_at: item.start, ends_at: new Date(Date.parse(item.start) + rules.slotMinutes * 60_000).toISOString(), came_by: item.came_by, alone: true, detail: detailOf(item) },
    { onConflict: 'connection_id,reference', ignoreDuplicates: true },
  )
  if (error) throw new Error(`website_booking write failed: ${error.message}`)
  const row = await siteBooking(db, c.id, item.reference)
  if (!row) throw new Error('a website booking could not be read back')
  return row
}

export interface Clash extends Omit<ClashView, 'sent_at' | 'to'> {
  start: string
  end: string
  at: string
  offer_end: string | null
}

/** Two people for one hour: nothing is dropped or moved. The owner gets both names, an open time and an email written, on Leads and by email. */
async function clashed(x: Ctx, item: WaitingItem, had: SiteBooking | null): Promise<'clash'> {
  const { db, c } = x
  const who = { workspaceId: c.workspace_id, ownerUserId: c.owner_user_id }
  const row = had ?? (await newRow(x, item))
  const { timeZone, rules } = await bookingSetup(db, who)
  const end = new Date(Date.parse(item.start) + rules.slotMinutes * 60_000).toISOString()
  const other = await whoHas(db, c, item.start, end, row.booking_id)
  const offer = await nearestOpen(x, item.start, row).catch(() => null)
  const detail = detailOf(item)
  const thing = shortKind(rules.bookingKind)
  const when = whenWords(item.start, timeZone)
  const subject = `Your ${thing} on ${when}`
  const text = [
    `Hi ${firstName(detail.name)},`,
    `I’m sorry, someone else already had ${when} when your booking came in.${offer ? ` Would ${windowWords(offer.start, offer.end, timeZone)} work instead?` : ' Which other time would work for you?'}`,
    offer ? 'Reply yes and it’s yours, or tell me a time that’s better.' : 'Tell me a day and I’ll make it work.',
  ].join('\n\n')
  const contact = row.contact_id ? { id: row.contact_id } : await upsertCustomerContact(db, who, { name: detail.name, email: detail.email, phone: detail.phone, source: 'web_form' })
  const clash: Clash = { start: item.start, end, at: item.taken_at, taken_at: item.taken_at, with: other, offer: offer?.start ?? null, offer_end: offer?.end ?? null, subject, text }
  await patchSiteBooking(db, row.id, {
    clash: { ...clash },
    contact_id: contact?.id ?? null,
    detail,
    came_by: item.came_by,
    alone: true,
    site_state: 'pending',
    site_starts_at: item.start,
    ...(row.booking_id ? {} : { state: 'clash' as const, starts_at: item.start, ends_at: end }),
  })
  // What was on its way is overtaken: nothing is said until the owner chooses.
  await dropChanges(db, row.id)
  await noteEvent(db, row, 'clash', new Date(x.now).toISOString(), null, { with: other?.name ?? null })
  // Before Leads, which may be slow: the owner hears of it whatever happens there.
  await oweEmail(db, { connectionId: c.id, bookingRowId: row.id, kind: 'clash', onceKey: `clash:${row.id}:${iso(item.start)}`, detail: { ...clash } })
  if (contact) {
    const lead = await arriveAtDoor(db, {
      workspaceId: c.workspace_id,
      userId: c.owner_user_id,
      source: 'booking',
      at: new Date(x.now).toISOString(),
      person: { contactId: contact.id, name: detail.name, email: detail.email, phone: detail.phone },
      request: `Booked ${when} on your website while it couldn’t reach your calendar.${other ? ` ${other.name} has that time.` : ' You’re busy then.'}`,
      reach: { subject },
      told: true,
    })
    if (lead) await db.from('lead').update({ reply_text: text }).eq('id', lead.lead.id)
  }
  return 'clash'
}

/** Whose hour it is: a customer's booking, or null for anything else on the calendar. */
async function whoHas(db: SupabaseClient, c: Connection, start: string, end: string, except: string | null): Promise<Clash['with']> {
  const { data, error } = await db
    .from('meeting_booking')
    .select('id, guest_name, channel, created_at, contact_id')
    .eq('workspace_id', c.workspace_id)
    .eq('host_user_id', c.owner_user_id)
    .in('state', ['requested', 'booking', 'confirmed'])
    .lt('starts_at', end)
    .gt('ends_at', start)
    .order('starts_at')
    .limit(3)
  if (error) throw new Error(`meeting_booking read failed: ${error.message}`)
  const found = ((data ?? []) as Array<{ id: string; guest_name: string; channel: string | null; created_at: string; contact_id: string | null }>).find((b) => b.id !== except)
  return found ? { name: found.guest_name, by: found.channel === 'phone' || found.channel === 'website' ? found.channel : 'other', booked_at: iso(found.created_at), contact_id: found.contact_id } : null
}

/** The first open time from that hour on, else the first there is. */
async function nearestOpen(x: Ctx, start: string, row: SiteBooking) {
  const { slots } = await findOpenSlots(x.db, { workspaceId: x.c.workspace_id, ownerUserId: x.c.owner_user_id }, { all: true }, { now: () => x.now, except: { websiteBookingId: row.id }, ...(x.deps.listEvents ? { listEvents: x.deps.listEvents } : {}) })
  return slots.find((s) => Date.parse(s.start) > Date.parse(start)) ?? slots[0] ?? null
}

interface Change {
  id: string
  website_booking_id: string
  seq: number
  state: 'booked' | 'cancelled'
  starts_at: string
  ends_at: string
  tell: boolean
  attempts: number
  news: 'booked' | 'moved' | 'cancelled' | null
  created_at: string
}

/** Tell the website what changed here. "Emailed" is only ever its own word. Returns whose emails went. */
async function deliver(db: SupabaseClient, c: Connection, at: string, deps: SyncDeps): Promise<string[]> {
  const { data, error } = await db.from('website_change').select('id, website_booking_id, seq, state, starts_at, ends_at, tell, attempts, news, created_at').eq('connection_id', c.id).is('delivered_at', null).is('gave_up_at', null).lte('not_before', at).order('created_at').limit(100)
  if (error) throw new Error(`website_change read failed: ${error.message}`)
  const told: string[] = []
  for (const change of (data as Change[] | null) ?? []) {
    const { data: found } = await db.from('website_booking').select('id, connection_id, reference, detail, site_state, site_starts_at').eq('id', change.website_booking_id).maybeSingle<SiteBooking>()
    if (!found) continue
    const patch = async (p: Record<string, unknown>) => {
      const { error: failed } = await db.from('website_change').update(p).eq('id', change.id)
      if (failed) throw new Error(`website_change update failed: ${failed.message}`)
    }
    const start = iso(change.starts_at)
    // Counted first: whatever comes back, the website may have it.
    const { data: still, error: gone } = await db.from('website_change').update({ attempts: change.attempts + 1 }).eq('id', change.id).select('id')
    if (gone) throw new Error(`website_change update failed: ${gone.message}`)
    if (!still?.length) continue // something newer took its place
    const asked = await callSite(c, 'changed', { id: change.id, reference: found.reference, seq: change.seq, state: change.state, start, end: iso(change.ends_at), tell: change.tell }, deps)
    const answer = asked.ok ? changedAnswer.safeParse(asked.data) : null
    const late = Date.parse(at) - Date.parse(change.created_at) > CHANGE_TRIES_MS
    if (!answer?.success) {
      await patch({ last_error: asked.ok ? 'Its answer made no sense' : asked.why.slice(0, 200), ...(late ? { gave_up_at: at } : {}) })
      if (!asked.ok) break // it stopped answering: the rest waits for the next pass
      continue
    }
    const { applied, emailed, emailed_at, unknown } = answer.data
    if (unknown) {
      await patch({ last_error: 'It has no such booking', gave_up_at: at })
      continue
    }
    const news = change.news ?? changeKind(change, found)
    // What it has now, at once: a change back to where it was must reach it too.
    if (applied && change.tell && !emailed) await patch({ news })
    await siteKnows(db, found.id, change.state, start, change.seq)
    if (applied && change.tell && !emailed) {
      // It has the change; its email didn't go. The same call asks it to try the email again.
      await patch({ last_error: 'Its email didn’t go', ...(late ? { gave_up_at: at } : {}) })
      continue
    }
    await patch({ delivered_at: at, last_error: null, ...(emailed ? { emailed_at: emailed_at ?? at } : {}) })
    if (emailed) {
      await noteEvent(db, found, `emailed_${news}`, emailed_at ?? at, null)
      if (found.detail.name) told.push(found.detail.name)
    }
  }
  return told
}

export type ComingItem = BookBody & { cancelled: boolean }

/** The bookings the website has ahead, the cancelled ones marked. Throws in plain words when it doesn't say. */
export async function readComing(c: Connection, deps: SiteDeps): Promise<ComingItem[]> {
  const asked = await callSite(c, 'check', { id: crypto.randomUUID(), since: new Date((deps.now ?? Date.now)()).toISOString(), coming: true }, deps)
  if (!asked.ok) throw new SiteTrouble(asked.why)
  const parsed = checkAnswer.safeParse(asked.data)
  if (!parsed.success || !parsed.data.coming) throw new SiteTrouble('Its answer made no sense')
  const out: ComingItem[] = []
  for (const raw of parsed.data.coming) {
    const one = bookBody.safeParse(raw)
    // One that can't be read is never left out quietly.
    if (!one.success) throw new SiteTrouble('One of its coming bookings could not be read')
    if (Date.parse(one.data.start) > (deps.now ?? Date.now)()) out.push({ ...one.data, copied: true, cancelled: (raw as { state?: unknown }).state === 'cancelled' })
  }
  return out
}

/** What a website said or didn't, in words for the owner. */
export class SiteTrouble extends Error {}

/**
 * The website's coming bookings and the calendar here, made the same: at the
 * times its customers have, and nobody is emailed. Only one the website
 * itself calls cancelled is cancelled: one it leaves out stays. Returns how
 * many couldn't be done now. Safe to run again.
 */
export async function catchUp(x: Ctx, coming: readonly ComingItem[], waiting: ReadonlySet<string> = new Set()): Promise<number> {
  let left = 0
  for (const { cancelled: off, ...b } of coming) {
    // One it did while it couldn't reach us is settled by itself.
    if (waiting.has(b.reference)) continue
    try {
      if (!(await catchUpOne(x, b, off))) left++
    } catch (err) {
      left++
      console.error(`[website-booking] a coming booking was not copied in: ${why(err)}`)
    }
  }
  if (left) console.error(`[website-booking] ${left} coming bookings were not copied in`)
  return left
}

async function catchUpOne(x: Ctx, b: BookBody, off: boolean): Promise<boolean> {
  const { db, c } = x
  const had = await siteBooking(db, c.id, b.reference)
  const item: WaitingItem = { ...b, state: off ? 'cancelled' : 'booked', seq: had?.site_seq ?? 0, taken_at: new Date(x.now).toISOString() }
  if (off) {
    if (had && had.site_state !== 'cancelled') await cancelled(x, item, had)
    return true
  }
  const made = await bookForSite(x, b)
  if (made.status === 'booked' && 'row' in made) {
    await siteKnows(db, made.row.id, 'booked', b.start)
    return true
  }
  if (made.status === 'taken' || made.status === 'day_full') {
    await clashed(x, item, had)
    return true
  }
  if (made.status !== 'exists') return false
  const booking = made.row.booking_id ? await getBooking(db, c.workspace_id, made.row.booking_id) : null
  // Moved over there since it was copied in.
  if (booking?.state === 'confirmed' && Date.parse(booking.startsAt) !== Date.parse(b.start)) await settleOne(x, item)
  return true
}

/** The connections a five-minute pass looks at. */
export async function liveConnections(db: SupabaseClient): Promise<string[]> {
  const { data, error } = await db.from('website_connection').select('id').eq('enabled', true).is('disconnected_at', null).order('checked_at', { ascending: true }).limit(1000)
  if (error) throw new Error(`website_connection read failed: ${error.message}`)
  return ((data ?? []) as Array<{ id: string }>).map((r) => r.id)
}
