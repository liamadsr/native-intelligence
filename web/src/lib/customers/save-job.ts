/**
 * A customer's job, saved: the contact, the quote, the time held and booked as
 * the owner's own yes books it (confirmBooking checks the calendar once more
 * and writes the event). A phone call (src/lib/customer-calls/book.ts) and the
 * business's own website (src/lib/website-booking) both end here. "Booked" is
 * only ever answered for something saved; whatever stops it lets the time go.
 * Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { createCalendarEvent, deleteCalendarEvent } from '@/lib/integrations/calendar'
import type { BookingDay } from '@/lib/time-offers/store'
import { confirmBooking, type ConfirmDeps } from './booking'
import { upsertCustomerContact } from './contacts'
import { getBooking, insertBooking, insertQuote, moveBooking, updateQuote, type InsertBookingResult, type NewBooking } from './store'
import type { OpenSlot, QuoteItem } from './types'

export interface CustomerJob {
  business: { workspaceId: string; ownerUserId: string }
  source: 'phone' | 'website'
  kind: string
  timeZone: string
  slot: OpenSlot
  customer: { name: string; email: string | null; phone: string | null }
  address: string | null
  note?: string | null
  items: QuoteItem[]
  /** Null: no price yet. */
  totalCents: number | null
  quoteNotes: string | null
  /** The way in's own id for it: its quote is stored once. */
  externalId?: string | null
  raw: Record<string, unknown>
}

export type SavedJob =
  | { status: 'booked'; bookingId: string; quoteId: string | null; contactId: string | null }
  | { status: 'waiting'; bookingId: string; quoteId: string | null; contactId: string | null }
  | { status: 'taken' | 'failed' }

export interface SaveJobOptions {
  /** The limit on that day's jobs; without it only the owner's calendar decides. */
  day?: BookingDay
  /** Holds the time (default: insertBooking). */
  hold?: (booking: NewBooking) => Promise<InsertBookingResult>
  /** Stop at the hold: the owner is asked first. */
  ask?: boolean
  /** Nobody's job (the website's practice booking): no contact and no quote. */
  bare?: boolean
  confirm?: Pick<ConfirmDeps, 'isSlotFree' | 'keepTime' | 'onLeads'>
}

/** A held booking confirmed, or let go with its calendar event. */
export async function confirmHeldJob(db: SupabaseClient, held: { workspaceId: string; ownerUserId: string; bookingId: string }, deps: SaveJobOptions['confirm'] = {}): Promise<'booked' | 'taken' | 'failed'> {
  // Nobody is texted: a caller hears it, a website emails it.
  let eventId: string | null = null
  const done = await confirmBooking(
    db,
    { userId: held.ownerUserId, workspaceId: held.workspaceId, bookingId: held.bookingId },
    {
      ...deps,
      textCustomer: async () => false,
      createEvent: async (...event) => {
        const made = await createCalendarEvent(...event)
        eventId = made?.id ?? null
        return made
      },
    },
  )
  if (done.success) return 'booked'
  // Whatever stopped it, its hold goes, and its calendar event: that time is open again, and the day's count is right.
  const cancel = () => moveBooking(db, { workspaceId: held.workspaceId, bookingId: held.bookingId, from: 'requested', to: 'cancelled' })
  const cancelled = await cancel().catch(cancel).catch(() => null)
  const state = cancelled ? 'cancelled' : await getBooking(db, held.workspaceId, held.bookingId).then((b) => b?.state ?? 'gone', () => null)
  // Saved after all, and only the answer was lost (or the same booking was asked for twice at once).
  if (state === 'confirmed') return 'booked'
  console.warn(`[customer-job] booking not confirmed: ${String(done.code ?? 'error')}`)
  if (state === null) console.error(`[customer-job] ALERT booking=${held.bookingId} not known to be booked or let go`)
  else if (eventId) await deleteCalendarEvent(held.ownerUserId, eventId).catch((err: unknown) => console.error(`[customer-job] ALERT a calendar event was left behind: ${err instanceof Error ? err.message : String(err)}`))
  return done.code === 'SLOT_TAKEN' ? 'taken' : 'failed'
}

/** Hold the job's time and book it, as the owner's own yes does. */
export async function saveCustomerJob(db: SupabaseClient, job: CustomerJob, opts: SaveJobOptions = {}): Promise<SavedJob> {
  const { business } = job
  const { name, email, phone } = job.customer
  const contact = opts.bare ? null : await upsertCustomerContact(db, business, { name, email, phone, source: job.source === 'phone' ? 'phone' : 'web_form' })
  const quote = opts.bare
    ? null
    : await insertQuote(
        db,
        { workspaceId: business.workspaceId, source: job.source === 'phone' ? 'phone' : 'web_form', contactId: contact?.id ?? null },
        {
          externalId: job.externalId ?? null,
          customerName: name,
          customerEmail: email,
          customerPhone: phone,
          address: job.address,
          service: null,
          items: job.items,
          totalCents: job.totalCents,
          requestedDates: [],
          notes: job.quoteNotes,
          raw: job.raw,
        } as Parameters<typeof insertQuote>[2],
      )
  const quoteId = quote?.ok ? quote.quote.id : null
  const undo = async () => {
    if (quoteId) await updateQuote(db, business.workspaceId, quoteId, { status: 'new' }).catch(() => null)
  }
  const held = await (opts.hold ?? ((b) => insertBooking(db, b)))({
    ...business,
    quoteId,
    contactId: contact?.id ?? null,
    source: job.source,
    kind: job.kind,
    startsAt: job.slot.start,
    endsAt: job.slot.end,
    customerName: name,
    customerPhone: phone,
    ...(email ? { customerEmail: email } : {}),
    address: job.address,
    ...(job.note ? { note: job.note } : {}),
    timeZone: job.timeZone,
    ...(opts.day ? { day: opts.day } : {}),
  })
  if (!held.ok) {
    await undo()
    return { status: held.reason === 'taken' ? 'taken' : 'failed' }
  }
  const saved = { bookingId: held.booking.id, quoteId, contactId: contact?.id ?? null }
  if (opts.ask) return { status: 'waiting', ...saved }
  const done = await confirmHeldJob(db, { ...business, bookingId: held.booking.id }, opts.confirm)
  if (done === 'booked') return { status: 'booked', ...saved }
  await undo()
  return { status: done }
}
