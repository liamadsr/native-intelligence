/**
 * What the agent can do on a customer's call: look at the business's open
 * times, book one, and move the caller's own booking. Nothing else: no mail,
 * no tasks, no other customer.
 *
 * A booking is taken in three steps, so two calls can't get one time and
 * "You're booked" is only ever said of something saved: the time is read
 * again and must still be inside the rules; it is held, with the day's jobs
 * counted in the same transaction (migration 756); and confirmBooking
 * (src/lib/customers/booking.ts, the owner's own yes) checks the calendar
 * once more and writes the event. Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { createCalendarEvent, deleteCalendarEvent } from '@/lib/integrations/calendar'
import { rescheduleWithCalendar } from '@/lib/customers/booking-changes'
import { confirmBooking } from '@/lib/customers/booking'
import { upsertCustomerContact } from '@/lib/customers/contacts'
import { addDays } from '@/lib/availability/zone'
import { findOpenSlots, isSlotFree, localDate, zonedTime } from '@/lib/customers/slots'
import { BOOKING_SELECT, getBooking, insertBooking, insertQuote, liveBookingsBetween, moveBooking, updateQuote, type BookingRow } from '@/lib/customers/store'
import { BOOKING_REQUEST_TTL_MS, type OpenSlot, type QuoteItem } from '@/lib/customers/types'
import type { BookingDay } from '@/lib/time-offers/store'
import type { BookResult, BrainDeps, JobToBook, TheirBooking } from './brain'
import { locateAddress } from './geo'
import { dayKey, priceLineFor, underDayCap } from './policy'
import type { CallItem, CallSettings } from './types'

const DAY_MS = 86_400_000
/** How long the open times read for the caller are offered from; a booking always reads them again. */
const OPEN_TIMES_MS = 45_000

export interface Business {
  workspaceId: string
  ownerUserId: string
}

/** The local day an instant falls on, as instants. Pure. */
export function dayBounds(at: string, timeZone: string): { start: string; end: string } {
  const d = localDate(Date.parse(at), timeZone)
  return { start: new Date(zonedTime(d, '00:00', timeZone)).toISOString(), end: new Date(zonedTime(addDays(d, 1), '00:00', timeZone)).toISOString() }
}

/** Every open time inside the rules, the jobs a day included. Throws when the calendar can't be read. */
export async function openForCallers(db: SupabaseClient, business: Business, settings: Pick<CallSettings, 'per_day'>, now: number, exceptBookingId?: string): Promise<{ slots: OpenSlot[]; timeZone: string }> {
  const { slots, timeZone, rules } = await findOpenSlots(db, business, { all: true }, { now: () => now })
  const jobs = await liveBookingsBetween(db, business.workspaceId, business.ownerUserId, new Date(now - DAY_MS).toISOString(), new Date(now + (rules.horizonDays + 2) * DAY_MS).toISOString())
  const byDay = new Map<string, number>()
  for (const b of jobs) {
    if (b.origin !== 'customer' || b.id === exceptBookingId) continue
    if (b.state !== 'confirmed' && Date.parse(b.createdAt) < now - BOOKING_REQUEST_TTL_MS) continue
    const day = dayKey(b.startsAt, timeZone)
    byDay.set(day, (byDay.get(day) ?? 0) + 1)
  }
  return { slots: underDayCap(slots, byDay, settings.per_day, timeZone), timeZone }
}

/** The job's things as a quote keeps them. Pure. */
export function quoteItems(items: readonly CallItem[], settings: Pick<CallSettings, 'prices'>): QuoteItem[] {
  return items.map((i) => {
    const line = priceLineFor(i.what, settings.prices)
    const each = !line ? undefined : line.per === 'sqft' ? (i.width && i.length ? Math.round(i.width * i.length * line.cents) : undefined) : line.cents
    return { description: i.what, ...(i.width && i.length ? { width: i.width, length: i.length, unit: 'ft' } : {}), quantity: i.quantity, ...(each !== undefined ? { price_cents: each } : {}) }
  })
}

/** Hold the job's time and book it, as the owner's own yes does. `day`: the limit on that day's jobs; without it (the owner books it), only their calendar decides. */
export async function saveJob(db: SupabaseClient, args: Pick<CallBookingArgs, 'business' | 'settings' | 'kind' | 'timeZone' | 'phone'>, job: JobToBook, day?: BookingDay): Promise<BookResult> {
  const { business, settings, timeZone } = args
  const phone = args.phone()
  const contact = await upsertCustomerContact(db, business, { name: job.name, email: null, phone, source: 'phone' })
  const quote = await insertQuote(
    db,
    { workspaceId: business.workspaceId, source: 'phone', contactId: contact?.id ?? null },
    {
      externalId: null,
      customerName: job.name,
      customerEmail: null,
      customerPhone: phone,
      address: job.address,
      service: null,
      items: quoteItems(job.items, settings),
      totalCents: job.totalCents === null ? null : job.totalCents + job.feeCents,
      requestedDates: [],
      notes: job.feeCents ? `Includes the ${args.kind} fee.` : null,
      raw: { from: 'phone_call' },
    } as Parameters<typeof insertQuote>[2],
  )
  const quoteId = quote.ok ? quote.quote.id : null
  const undo = async () => {
    if (quoteId) await updateQuote(db, business.workspaceId, quoteId, { status: 'new' }).catch(() => null)
  }
  const held = await insertBooking(db, {
    ...business,
    quoteId,
    contactId: contact?.id ?? null,
    source: 'phone',
    kind: args.kind,
    startsAt: job.slot.start,
    endsAt: job.slot.end,
    customerName: job.name,
    customerPhone: phone,
    address: job.address,
    timeZone,
    ...(day ? { day } : {}),
  })
  if (!held.ok) {
    await undo()
    return { status: held.reason === 'taken' ? 'taken' : 'failed' }
  }
  // Nobody is texted: the caller hears it, and carriers haven't cleared this number to text customers.
  let eventId: string | null = null
  const done = await confirmBooking(
    db,
    { userId: business.ownerUserId, workspaceId: business.workspaceId, bookingId: held.booking.id },
    {
      textCustomer: async () => false,
      createEvent: async (...event) => {
        const made = await createCalendarEvent(...event)
        eventId = made?.id ?? null
        return made
      },
    },
  )
  if (done.success) return { status: 'booked', bookingId: held.booking.id, quoteId }
  console.warn(`[customer-call] booking not confirmed: ${String(done.code ?? 'error')}`)
  // Whatever stopped it, its hold goes, and its calendar event: that time is open again, and the day's count is right.
  const cancel = () => moveBooking(db, { workspaceId: business.workspaceId, bookingId: held.booking.id, from: 'requested', to: 'cancelled' })
  const cancelled = await cancel().catch(cancel).catch(() => null)
  const state = cancelled ? 'cancelled' : await getBooking(db, business.workspaceId, held.booking.id).then((b) => b?.state ?? 'gone', () => null)
  // Saved after all, and only the answer was lost.
  if (state === 'confirmed') return { status: 'booked', bookingId: held.booking.id, quoteId }
  if (state === null) console.error(`[customer-call] ALERT booking=${held.booking.id} not known to be booked or let go`)
  else if (eventId) await deleteCalendarEvent(business.ownerUserId, eventId).catch((err: unknown) => console.error(`[customer-call] ALERT a calendar event was left behind: ${err instanceof Error ? err.message : String(err)}`))
  await undo()
  return { status: done.code === 'SLOT_TAKEN' ? 'taken' : 'failed' }
}

export interface CallBookingArgs {
  business: Business
  settings: CallSettings
  kind: string
  timeZone: string
  /** The number they call from, or the one they gave; it is what the booking keeps. */
  phone: () => string | null
  /** The number they call from: the only one a booking from before is found by. */
  callerPhone: string | null
  test: boolean
  now?: () => number
}

/** The brain's hands on the real calendar and bookings; a test call only pretends to write. */
export function callDeps(db: SupabaseClient, args: CallBookingArgs): BrainDeps {
  const { business, settings, timeZone } = args
  const now = args.now ?? Date.now
  let open: { at: number; except?: string; slots: Promise<OpenSlot[]> } | null = null
  const openSlots = (except?: string) => {
    if (!open || open.except !== except || now() - open.at > OPEN_TIMES_MS) {
      const slots = openForCallers(db, business, settings, now(), except).then((r) => r.slots)
      open = { at: now(), except, slots }
      // A read that failed is read again the next time.
      slots.catch(() => (open = null))
    }
    return open.slots
  }

  const book = async (job: JobToBook): Promise<BookResult> => {
    const fresh = await openForCallers(db, business, settings, now())
    if (!fresh.slots.some((s) => s.start === job.slot.start)) return (open = null), { status: 'taken' }
    if (args.test) return { status: 'booked', bookingId: '', quoteId: null }
    const made = await saveJob(db, args, job, { ...dayBounds(job.slot.start, timeZone), cap: settings.per_day })
    if (made.status !== 'booked') open = null
    return made
  }

  return {
    now,
    locate: (address) => locateAddress(address),
    openSlots,
    book,
    theirBooking: async (): Promise<TheirBooking | null> => {
      if (!args.callerPhone) return null
      const { data, error } = await db
        .from('meeting_booking')
        .select(BOOKING_SELECT)
        .eq('workspace_id', business.workspaceId)
        .eq('host_user_id', business.ownerUserId)
        .eq('source', 'customer')
        .eq('state', 'confirmed')
        .eq('guest_phone', args.callerPhone)
        .gt('starts_at', new Date(now()).toISOString())
        .order('starts_at', { ascending: true })
        .limit(2)
      if (error) throw new Error(error.message)
      const rows = (data ?? []) as BookingRow[]
      // Two bookings on one number: which one is the owner's to sort out.
      if (rows.length !== 1) return null
      const b = rows[0]
      return { id: b.id, startsAt: new Date(b.starts_at).toISOString(), endsAt: new Date(b.ends_at).toISOString(), address: b.address, kind: b.kind?.trim() || args.kind }
    },
    move: async (theirs, slot) => {
      const fresh = await openForCallers(db, business, settings, now(), theirs.id)
      if (!fresh.slots.some((s) => s.start === slot.start)) return (open = null), 'taken'
      if (args.test) return 'moved'
      const booking = await getBooking(db, business.workspaceId, theirs.id)
      if (!booking || booking.state !== 'confirmed' || booking.startsAt !== theirs.startsAt) return 'failed'
      const except = { bookingId: booking.id, eventId: booking.calendarEventId }
      if (!(await isSlotFree(db, business, slot, { now, except }))) return 'taken'
      const nowIso = new Date(now()).toISOString()
      const moved = await rescheduleWithCalendar(db, booking, slot, { nowIso, confirmedAt: nowIso, day: { ...dayBounds(slot.start, timeZone), cap: settings.per_day } })
      open = null
      if (moved.ok) return moved.calendar === 'stuck' ? 'moved_not_on_calendar' : 'moved'
      return moved.code === 'SLOT_TAKEN' ? 'taken' : 'failed'
    },
  }
}
