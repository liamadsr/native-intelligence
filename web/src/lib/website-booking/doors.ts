/**
 * What a business's website may ask here, one function per door
 * (docs/WEBSITE_BOOKING.md). Each answer is final for its reference: asked
 * twice, it is the same answer and one booking. A calendar that can't be read
 * is `unavailable`, never open. Work the website needn't wait for (its lead,
 * the owner's email) is handed back in `later`. Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { afterCancelled, rescheduleWithCalendar } from '@/lib/customers/booking-changes'
import { askOwner } from '@/lib/customers/booking'
import { remindersFollowBooking } from '@/lib/customers/reminder-store'
import { confirmHeldJob, saveCustomerJob } from '@/lib/customers/save-job'
import { bookingSetup, dayBounds, dayLimit, findOpenSlots, localDay, openSlotAt, type FindOpenSlotsDeps } from '@/lib/customers/slots'
import { getBooking, insertBooking, moveBooking } from '@/lib/customers/store'
import { BOOKING_REQUEST_TTL_MS, type CustomerBooking, type OpenSlot, type QuoteItem } from '@/lib/customers/types'
import { bookingOffLeads, bookingOnLeads, jobBookingLead } from '@/lib/leads/bookings'
import type { bookMeeting } from '@/lib/time-offers/store'
import { clashOffLeads } from './clash-lead'
import { askForSync } from './hears'
import { hashKey } from './keys'
import { callAllowed, connectionByKeyHash, dropChanges, noteEvent, oweEmail, patchConnection, patchSiteBooking, siteBooking, siteKnows, siteWaits, type Connection, type SiteBooking } from './store'
import { HOLD_MINUTES, HOLDS_PER_HOUR, READS_PER_MINUTE, WRITES_PER_HOUR, type BookingDetail, type OrderLine } from './types'
import { bookBody, detailOf, holdBody, moveBody, referenceBody, timesBody, type BookBody } from './wire'

export const DOORS = ['times', 'hold', 'book', 'move', 'cancel', 'release'] as const
export type Door = (typeof DOORS)[number]

export interface DoorAnswer {
  http: 200 | 400 | 401 | 429
  body: Record<string, unknown>
}

export interface DoorDeps {
  now?: () => number
  listEvents?: FindOpenSlotsDeps['listEvents']
  moveEvent?: Parameters<typeof rescheduleWithCalendar>[3]['moveEvent']
  deleteEvent?: (ownerUserId: string, eventId: string) => Promise<unknown>
  /** Runs after the website has its answer (default: now, waited for). */
  later?: (work: () => Promise<void>) => void
}

type Ctx = { db: SupabaseClient; c: Connection; now: number; deps: DoorDeps; later: (work: () => Promise<void>) => void }

const ok = (body: Record<string, unknown>): DoorAnswer => ({ http: 200, body })
const say = (status: string, more: Record<string, unknown> = {}): DoorAnswer => ok({ status, ...more })
const business = (c: Connection) => ({ workspaceId: c.workspace_id, ownerUserId: c.owner_user_id })
const why = (err: unknown) => (err instanceof Error ? err.message : String(err))
const iso = (at: string) => new Date(at).toISOString()

/** The open starts by local day, days with none left out. Pure. */
export function byDay(slots: readonly OpenSlot[], timeZone: string): Array<{ day: string; starts: string[] }> {
  const days = new Map<string, string[]>()
  for (const s of slots) {
    const day = localDay(s.start, timeZone)
    days.set(day, [...(days.get(day) ?? []), iso(s.start)])
  }
  return [...days].map(([day, starts]) => ({ day, starts }))
}

/** One call through a door, from its key on. Throws only on trouble of ours (a 5xx). */
export async function answerDoor(db: SupabaseClient, door: Door, key: string | null, raw: unknown, deps: DoorDeps = {}): Promise<DoorAnswer> {
  const c = key ? await connectionByKeyHash(db, hashKey(key)) : null
  if (!c) return { http: 401, body: { error: 'That key is not in use', code: 'KEY' } }
  const read = door === 'times'
  if ((door === 'hold' && !(await callAllowed(db, c.id, 'hold', HOLDS_PER_HOUR, 3600))) || !(await callAllowed(db, c.id, read ? 'read' : 'write', read ? READS_PER_MINUTE : WRITES_PER_HOUR, read ? 60 : 3600))) {
    return { http: 429, body: { error: 'Too many calls', code: 'RATE_LIMITED' } }
  }
  const body = { times: timesBody, hold: holdBody, book: bookBody, move: moveBody, cancel: referenceBody, release: referenceBody }[door].safeParse(raw ?? {})
  if (!body.success) return { http: 400, body: { error: 'That request makes no sense', code: 'BAD_REQUEST', details: body.error.issues.slice(0, 5).map((i) => ({ path: i.path.join('.'), message: i.message })) } }

  const now = (deps.now ?? Date.now)()
  const waiting: Array<Promise<void>> = []
  const later = deps.later ?? ((work: () => Promise<void>) => void waiting.push(work()))
  const ctx: Ctx = { db, c, now, deps, later }
  const data = body.data as { reference?: string; watch?: boolean; copied?: boolean }
  // The copy script's word counts only until the connection is first turned on.
  if (data.copied && c.enabled_at) data.copied = false
  const practicing = !!data.reference && isPractice(c, data.reference, now)
  // Before it is turned on: a look at the times, the practice booking, and the bookings copied in.
  if (c.disconnected_at || (!c.enabled && !practicing && !(read && (data.watch || (!!c.practice && Date.parse(c.practice.until) > now))) && !(door === 'book' && data.copied))) return say('off')

  const answer = await {
    times: () => times(ctx),
    hold: () => hold(ctx, body.data as { reference: string; start: string }, practicing),
    book: () => book(ctx, body.data as BookBody, practicing),
    move: () => move(ctx, body.data as { reference: string; start: string; seq: number }),
    cancel: () => cancel(ctx, data.reference!),
    release: () => release(ctx, data.reference!),
  }[door]()
  await Promise.all(waiting)
  return answer
}

const isPractice = (c: Connection, reference: string, now: number) => c.practice?.reference === reference && Date.parse(c.practice.until) > now

const slotDeps = (x: Ctx, except: FindOpenSlotsDeps['except'] = {}): FindOpenSlotsDeps => ({ now: () => x.now, except, ...(x.deps.listEvents ? { listEvents: x.deps.listEvents } : {}) })

async function openDays(x: Ctx, except: FindOpenSlotsDeps['except'] = {}) {
  const found = await findOpenSlots(x.db, business(x.c), { all: true }, slotDeps(x, except))
  return { ...found, days: byDay(found.slots, found.timeZone) }
}

/** taken or day_full, with what is open; unavailable when that can't be read. */
async function refused(x: Ctx, status: 'taken' | 'day_full', except: FindOpenSlotsDeps['except'] = {}): Promise<DoorAnswer> {
  try {
    return say(status, { days: (await openDays(x, except)).days })
  } catch {
    return say('unavailable')
  }
}

async function times(x: Ctx): Promise<DoorAnswer> {
  let open: Awaited<ReturnType<typeof openDays>>
  try {
    open = await openDays(x)
  } catch (err) {
    console.warn(`[website-booking] times not read: ${why(err)}`)
    return say('unavailable')
  }
  const at = new Date(x.now).toISOString()
  await patchConnection(x.db, x.c.id, { last_read_at: at }).catch(() => {})
  return say('ok', {
    at,
    time_zone: open.timeZone,
    minutes: open.rules.slotMinutes,
    per_day: open.rules.dailyCap ?? null,
    notice_minutes: open.rules.leadHours * 60,
    window_days: open.rules.horizonDays,
    days: open.days,
  })
}

const holding = (row: SiteBooking | null, start: string, now: number): boolean =>
  row?.state === 'held' && !!row.hold_until && Date.parse(row.hold_until) > now && Date.parse(row.starts_at) === Date.parse(start)

async function hold(x: Ctx, b: { reference: string; start: string }, practice: boolean): Promise<DoorAnswer> {
  const row = await siteBooking(x.db, x.c.id, b.reference)
  // Asked again, it keeps the end it had.
  if (row && holding(row, b.start, x.now)) return say('ok', { start: iso(row.starts_at), until: iso(row.hold_until!) })
  let open: Awaited<ReturnType<typeof openSlotAt>>
  try {
    open = await openSlotAt(x.db, business(x.c), b.start, slotDeps(x, { websiteBookingId: row?.id }))
  } catch (err) {
    console.warn(`[website-booking] hold not checked: ${why(err)}`)
    return say('unavailable')
  }
  if (!open.slot) return refused(x, open.full ? 'day_full' : 'taken', { websiteBookingId: row?.id })
  const day = dayBounds(open.slot.start, open.timeZone)
  const { data, error } = await x.db.rpc('website_hold', {
    p_connection: x.c.id,
    p_reference: b.reference,
    p_starts_at: open.slot.start,
    p_ends_at: open.slot.end,
    p_until: new Date(x.now + HOLD_MINUTES * 60_000).toISOString(),
    p_day_start: day.start,
    p_day_end: day.end,
    p_cap: open.rules.dailyCap ?? null,
    p_practice: practice,
  })
  if (error) throw new Error(`website_hold failed: ${error.message}`)
  const out = data as { status: string; until?: string }
  if (out.status === 'taken' || out.status === 'day_full') return refused(x, out.status, { websiteBookingId: row?.id })
  if (out.status === 'invalid') throw new Error('website_hold: no such connection')
  if (out.status === 'booked') {
    // It is a booking already: that hour is its own, and no other is held for it.
    const now = await siteBooking(x.db, x.c.id, b.reference)
    const booking = now?.booking_id && !now.clash ? await getBooking(x.db, x.c.workspace_id, now.booking_id) : null
    return booking && Date.parse(booking.startsAt) === Date.parse(b.start) ? say('ok', { start: b.start, until: iso(open.slot.end) }) : refused(x, 'taken', { websiteBookingId: row?.id })
  }
  return say('ok', { start: b.start, until: iso(out.until!) })
}

/** The lines as a quote keeps them: its price is for one, the website's for the whole line. Pure. */
export function quoteItems(lines: readonly OrderLine[]): QuoteItem[] {
  return lines.map((l) => {
    const what = [l.what, l.detail].filter(Boolean).join(', ')
    if (l.cents === null) return { description: what, quantity: l.quantity }
    // A line that doesn't divide evenly stays one, so the total is to the cent.
    return l.cents % l.quantity === 0 ? { description: what, quantity: l.quantity, price_cents: l.cents / l.quantity } : { description: `${l.quantity} × ${what}`, quantity: 1, price_cents: l.cents }
  })
}

class AlreadyBooked extends Error {}

/** Writes the booking and gives up the website's own hold, in one transaction. */
function websiteWrite(x: Ctx, reference: string, day: { start: string; end: string; cap: number | null }, row: Record<string, unknown>, saw: (status: string) => void): typeof bookMeeting {
  return async (db, booking, claimExpiresAt) => {
    const { data, error } = await db.rpc('website_book', {
      p_connection: x.c.id,
      p_reference: reference,
      p_booking: booking,
      p_claim_expires_at: claimExpiresAt,
      p_day_start: day.start,
      p_day_end: day.end,
      p_cap: day.cap,
      p_row: row,
    })
    if (error) throw new Error(`website_book failed: ${error.message}`)
    const status = (data as { status?: string } | null)?.status ?? 'invalid'
    saw(status)
    if (status === 'booked' || status === 'exists') return { status, bookingId: booking.id }
    return { status: status === 'taken' || status === 'day_full' ? 'taken' : 'invalid' }
  }
}

export interface BookOptions {
  practice?: boolean
  /** Taken by the website while it couldn't reach us: no limit on the day, and its word comes as a change. */
  alone?: boolean
}

/** What came of a booking: `booked` and `waiting` are saved. */
export type BookOutcome = { status: 'booked' | 'waiting' | 'exists'; row: SiteBooking } | { status: 'taken' | 'day_full' | 'unavailable' }

/** Book it here: the contact, the quote, the hour, the calendar event. Asked first when the owner wants to be. */
export async function bookForSite(x: Ctx, b: BookBody, opts: BookOptions = {}): Promise<BookOutcome> {
  const before = await siteBooking(x.db, x.c.id, b.reference)
  // One booked already is never booked over; one the website itself cancelled may be booked anew.
  if (before && before.site_state !== 'cancelled' && (before.booking_id || before.state === 'cancelled')) return { status: 'exists', row: before }

  if (b.copied && Date.parse(b.start) <= x.now) return { status: 'taken' }

  const except = { websiteBookingId: before?.id }
  let timeZone: string
  let slot: OpenSlot
  let kind: string
  let cap: number | null
  try {
    if (holding(before, b.start, x.now) || b.copied || opts.alone) {
      const setup = await bookingSetup(x.db, business(x.c))
      timeZone = setup.timeZone
      kind = setup.rules.bookingKind
      slot = before && holding(before, b.start, x.now) ? { start: b.start, end: iso(before.ends_at) } : { start: b.start, end: new Date(Date.parse(b.start) + setup.rules.slotMinutes * 60_000).toISOString() }
      cap = b.copied || opts.alone ? null : (setup.rules.dailyCap ?? null)
    } else {
      const open = await openSlotAt(x.db, business(x.c), b.start, slotDeps(x, except))
      if (!open.slot) return { status: open.full ? 'day_full' : 'taken' }
      timeZone = open.timeZone
      kind = open.rules.bookingKind
      slot = open.slot
      cap = open.rules.dailyCap ?? null
    }
  } catch (err) {
    console.warn(`[website-booking] booking not checked: ${why(err)}`)
    return { status: 'unavailable' }
  }

  const detail = detailOf(b)
  const ask = !x.c.book_without_asking && !opts.practice && !b.copied && !opts.alone
  let wrote = 'none'
  const saw = (status: string) => { wrote = status }
  const day = dayBounds(slot.start, timeZone)
  const write = websiteWrite(
    x,
    b.reference,
    { ...day, cap },
    { came_by: b.came_by, alone: !!opts.alone, copied: b.copied, practice: !!opts.practice, detail, site_state: 'none', site_starts_at: null },
    saw,
  )
  let saved: Awaited<ReturnType<typeof saveCustomerJob>>
  try {
    saved = await saveCustomerJob(
      x.db,
      {
        business: business(x.c),
        source: 'website',
        kind,
        timeZone,
        slot,
        customer: { name: detail.name, email: detail.email, phone: detail.phone },
        address: detail.address,
        note: detail.note,
        items: quoteItems(detail.lines),
        totalCents: detail.total_cents,
        quoteNotes: detail.tax_cents ? 'Tax included.' : null,
        externalId: `website:${x.c.id.slice(0, 8)}:${b.reference}`.slice(0, 120),
        raw: { from: 'website', reference: b.reference },
      },
      {
        ask,
        bare: opts.practice,
        hold: async (booking) => {
          const held = await insertBooking(x.db, booking, write)
          // Asked twice at the same moment: the other one has it.
          if (!held.ok && wrote === 'exists') throw new AlreadyBooked()
          return held
        },
        confirm: {
          // Copied in when it was connected: the customer has this time already, whatever else is on the calendar.
          ...(b.copied ? { isSlotFree: async () => true } : {}),
          onLeads: async (_db, lead) => { if (!opts.practice) x.later(() => bookingOnLeads(x.db, lead)) },
        },
      },
    )
  } catch (err) {
    if (!(err instanceof AlreadyBooked)) throw err
    const row = await siteBooking(x.db, x.c.id, b.reference)
    return row ? { status: 'exists', row } : { status: 'unavailable' }
  }

  const row = await siteBooking(x.db, x.c.id, b.reference)
  if (saved.status === 'taken' || saved.status === 'failed') {
    await forget(x, row)
    if (saved.status === 'failed') return { status: 'unavailable' }
    return { status: wrote === 'day_full' ? 'day_full' : 'taken' }
  }
  if (!row) throw new Error('a website booking was saved and could not be read back')
  if (saved.status === 'waiting') {
    const booking = await getBooking(x.db, x.c.workspace_id, saved.bookingId)
    if (!booking || !(await askFirst(x, booking, detail, timeZone))) {
      await forget(x, await siteBooking(x.db, x.c.id, b.reference))
      return { status: 'unavailable' }
    }
  }
  // It stands now, and not before: a calendar that refuses it leaves nothing to hear.
  if (opts.alone) await siteWaits(x.db, row.id, slot.start)
  return { status: saved.status, row }
}

/** The owner's yes, asked for on a card; the email that goes with it is ours. */
async function askFirst(x: Ctx, booking: CustomerBooking, detail: BookingDetail, timeZone: string): Promise<boolean> {
  return (await askOwner(x.db, booking, { timeZone, announce: false, quote: { items: [], service: detail.lines.map((l) => l.what).join(', ').slice(0, 120), totalCents: detail.total_cents, currency: 'usd' } })).ok
}

/** Long enough for the call that made a booking to have asked the owner. */
const ASKING_MS = 60_000

/** A booking that didn't come off leaves its reference free to be asked again. One that may have been saved is left alone. */
async function forget(x: Ctx, row: SiteBooking | null): Promise<void> {
  if (!row?.booking_id) return
  const booking = await getBooking(x.db, x.c.workspace_id, row.booking_id)
  if (booking && booking.state !== 'cancelled') return
  await patchSiteBooking(x.db, row.id, { state: 'released', booking_id: null })
  // It never stood: nobody is told it was cancelled.
  await dropChanges(x.db, row.id)
}

/** The booking as it stands, as `book` and `move` answer it. */
async function standing(x: Ctx, row: SiteBooking, booking: CustomerBooking | null): Promise<DoorAnswer> {
  const start = iso(booking?.startsAt ?? row.starts_at)
  const end = iso(booking?.endsAt ?? row.ends_at)
  if (booking?.state === 'confirmed') return say('ok', { state: 'booked', start, end, seq: await siteKnows(x.db, row.id, 'booked', start) })
  if (booking?.state === 'requested') {
    return say('ok', { state: 'waiting', start, end, seq: await siteKnows(x.db, row.id, 'waiting', start), until: new Date(Date.parse(booking.createdAt) + BOOKING_REQUEST_TTL_MS).toISOString() })
  }
  // Called off here. A website that knew of the booking still gets the change, and emails its customer then.
  const seq = row.site_state === 'none' ? await siteKnows(x.db, row.id, 'cancelled', start) : row.seq
  return say('ok', { state: 'cancelled', start, end, seq })
}

async function book(x: Ctx, b: BookBody, practice: boolean): Promise<DoorAnswer> {
  const made = await bookForSite(x, b, { practice })
  if (!('row' in made)) return made.status === 'unavailable' ? say('unavailable') : refused(x, made.status, { websiteBookingId: (await siteBooking(x.db, x.c.id, b.reference))?.id })

  const row = made.row
  let booking = row.booking_id ? await getBooking(x.db, x.c.workspace_id, row.booking_id) : null
  // Saved, and stopped before its yes: finish it. (One waiting for the owner has its card.)
  if (made.status === 'exists' && booking?.state === 'requested' && !booking.approvalId && !x.c.book_without_asking && !practice) {
    // The owner is asked first, and never passed over: the call that made it is asking now, or stopped before it could.
    if (x.now - Date.parse(booking.createdAt) > ASKING_MS && !(await askFirst(x, booking, row.detail as BookingDetail, (await bookingSetup(x.db, business(x.c))).timeZone))) {
      await forget(x, row)
      return say('unavailable')
    }
  } else if (made.status === 'exists' && booking?.state === 'requested' && !booking.approvalId) {
    const done = await confirmHeldJob(x.db, { ...business(x.c), bookingId: booking.id })
    if (done !== 'booked') {
      await forget(x, row)
      return done === 'taken' ? refused(x, 'taken') : say('unavailable')
    }
    booking = await getBooking(x.db, x.c.workspace_id, booking.id)
  }
  // Before the website is told, so a repeat never finds these missing.
  if (booking && !practice && !b.copied && (booking.state === 'confirmed' || booking.state === 'requested')) {
    const waits = booking.state === 'requested'
    await noteEvent(x.db, row, waits ? 'waiting' : 'booked', iso(booking.createdAt), 'customer')
    await oweEmail(x.db, { connectionId: x.c.id, bookingRowId: row.id, kind: 'booked', onceKey: `booked:${booking.id}`, detail: { ask: waits, start: iso(booking.startsAt), end: iso(booking.endsAt) } })
    x.later(() => askForSync(x.c.id))
  }
  return standing(x, row, booking)
}

async function move(x: Ctx, b: { reference: string; start: string; seq: number }): Promise<DoorAnswer> {
  const row = await siteBooking(x.db, x.c.id, b.reference)
  if (!row?.booking_id) return row?.state === 'cancelled' ? standing(x, row, null) : say('unknown')
  const booking = await getBooking(x.db, x.c.workspace_id, row.booking_id)
  if (!booking) return say('unknown')
  if (booking.state === 'requested') return say('unavailable')
  // Over, or an old move heard again after newer news: what stands is the answer.
  if (booking.state !== 'confirmed' || b.seq < row.site_seq) return standing(x, row, booking)
  if (Date.parse(booking.startsAt) === Date.parse(b.start) && !row.clash) return standing(x, row, booking)

  const except = { bookingId: booking.id, eventId: booking.calendarEventId, websiteBookingId: row.id }
  let open: Awaited<ReturnType<typeof openSlotAt>>
  try {
    open = await openSlotAt(x.db, business(x.c), b.start, slotDeps(x, except))
  } catch (err) {
    console.warn(`[website-booking] move not checked: ${why(err)}`)
    return say('unavailable')
  }
  if (!open.slot) return refused(x, open.full ? 'day_full' : 'taken', except)
  const moved = await moveForSite(x, row, booking, open.slot, open.timeZone, dayLimit(open.slot.start, open.timeZone, open.rules))
  if (moved === 'taken') return refused(x, 'taken', except)
  if (moved === 'failed') return say('unavailable')
  if (!row.practice) {
    const at = new Date(x.now).toISOString()
    await noteEvent(x.db, row, 'moved', at, 'customer', { from: iso(booking.startsAt), to: iso(moved.startsAt) })
    await oweEmail(x.db, { connectionId: x.c.id, bookingRowId: row.id, kind: 'moved', onceKey: `moved:${booking.id}:${row.seq + 1}`, detail: { from: iso(booking.startsAt), start: iso(moved.startsAt), end: iso(moved.endsAt) } })
    x.later(() => askForSync(x.c.id))
  }
  return standing(x, row, moved)
}

/** Its customer's move, here and on the calendar. */
export async function moveForSite(x: Ctx, row: SiteBooking, booking: CustomerBooking, slot: OpenSlot, timeZone: string, day?: ReturnType<typeof dayLimit>): Promise<CustomerBooking | 'taken' | 'failed'> {
  const nowIso = new Date(x.now).toISOString()
  const done = await rescheduleWithCalendar(x.db, booking, slot, { nowIso, confirmedAt: null, moveEvent: x.deps.moveEvent, ...(day ? { day } : {}) })
  if (!done.ok) return done.code === 'SLOT_TAKEN' ? 'taken' : 'failed'
  await patchSiteBooking(x.db, row.id, { starts_at: slot.start, ends_at: slot.end, clash: null })
  if (!row.practice) {
    await remindersFollowBooking(x.db, { workspaceId: booking.workspaceId, bookingId: booking.id, startsAt: slot.start, newDay: localDay(slot.start, timeZone) !== localDay(booking.startsAt, timeZone), nowIso }).catch((err) =>
      console.warn(`[website-booking] reminders not moved: ${why(err)}`),
    )
    x.later(() => bookingOnLeads(x.db, jobBookingLead(done.booking)))
  }
  return done.booking
}

async function cancel(x: Ctx, reference: string): Promise<DoorAnswer> {
  const row = await siteBooking(x.db, x.c.id, reference)
  if (!row) return say('ok', { state: 'cancelled', seq: 0 })
  if (row.state === 'held' || row.state === 'released') {
    await release(x, reference)
    return say('ok', { state: 'cancelled', seq: row.seq })
  }
  const was = await cancelForSite(x, row)
  if (was && !row.practice) {
    await noteEvent(x.db, row, 'cancelled', new Date(x.now).toISOString(), 'customer')
    await oweEmail(x.db, { connectionId: x.c.id, bookingRowId: row.id, kind: 'cancelled', onceKey: `cancelled:${was.id}`, detail: { start: iso(was.startsAt), end: iso(was.endsAt) } })
    x.later(() => askForSync(x.c.id))
  }
  return say('ok', { state: 'cancelled', seq: await siteKnows(x.db, row.id, 'cancelled', iso(was?.startsAt ?? row.starts_at)) })
}

/** Its customer's cancel, here and on the calendar. The booking it was, or null when it was over already. */
export async function cancelForSite(x: Ctx, row: SiteBooking): Promise<CustomerBooking | null> {
  if (row.clash || !row.booking_id) await patchSiteBooking(x.db, row.id, { clash: null, ...(row.booking_id ? {} : { state: 'cancelled' as const }) })
  if (row.clash) x.later(() => clashOffLeads(x.db, row, new Date(x.now).toISOString()))
  if (!row.booking_id) return null
  const booking = await getBooking(x.db, x.c.workspace_id, row.booking_id)
  const gone = await moveBooking(x.db, { workspaceId: x.c.workspace_id, bookingId: row.booking_id, from: ['requested', 'confirmed'], to: 'cancelled' })
  if (!gone || !booking) return null
  await afterCancelled(x.db, gone, new Date(x.now).toISOString(), { deleteEvent: x.deps.deleteEvent })
  if (!row.practice) x.later(() => bookingOffLeads(x.db, jobBookingLead(gone)))
  return gone
}

async function release(x: Ctx, reference: string): Promise<DoorAnswer> {
  const { error } = await x.db.rpc('website_release', { p_connection: x.c.id, p_reference: reference })
  if (error) throw new Error(`website_release failed: ${error.message}`)
  return say('ok')
}

/** The same work, for a pass that settles what the website did on its own (./sync.ts). */
export const siteContext = (db: SupabaseClient, c: Connection, deps: DoorDeps = {}): Ctx & { done: () => Promise<void> } => {
  const waiting: Array<Promise<void>> = []
  return { db, c, now: (deps.now ?? Date.now)(), deps, later: deps.later ?? ((work) => void waiting.push(work())), done: async () => { await Promise.all(waiting) } }
}
