/**
 * A website's booking on its customer's page, and what the owner can do with
 * it: move it, call it off, and choose when two people have one hour. The
 * website tells the customer about each, except where the owner writes to
 * them from here. Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { updateCalendarEvent } from '@/lib/integrations/calendar'
import { ownerCancelBooking, ownerMoveBooking } from '@/lib/customers/booking-changes'
import { saveCustomerJob } from '@/lib/customers/save-job'
import { bookingSetup } from '@/lib/customers/slots'
import { getBooking, insertBooking } from '@/lib/customers/store'
import { BOOKING_REQUEST_TTL_MS } from '@/lib/customers/types'
import { sendLeadReply } from '@/lib/leads/send'
import { leadOfContact } from '@/lib/leads/store'
import { bookForSite, quoteItems, siteContext, type DoorDeps } from './doors'
import { clashOffLeads, offerSentAt } from './clash-lead'
import { askForSync } from './hears'
import { changeKind, linesOf } from './page'
import { connectionById, dropChanges, noteEvent, patchSiteBooking, siteWaits, type SiteBooking } from './store'
import type { Clash } from './sync'
import { firstName, MISSES_SHOWN, whenWords, windowWords, type BookingDetail, type ContactWebsiteBooking } from './types'
import type { BookBody } from './wire'

const COLUMNS =
  'id, workspace_id, connection_id, reference, booking_id, contact_id, state, starts_at, ends_at, hold_until, came_by, alone, copied, practice, detail, seq, site_state, site_starts_at, site_seq, seq_at, site_seq_at, clash, created_at, updated_at'

const iso = (at: string) => new Date(at).toISOString()

export async function siteBookingById(db: SupabaseClient, workspaceId: string, id: string): Promise<SiteBooking | null> {
  const { data, error } = await db.from('website_booking').select(COLUMNS).eq('workspace_id', workspaceId).eq('id', id).eq('practice', false).maybeSingle<SiteBooking>()
  if (error) throw new Error(`website_booking read failed: ${error.message}`)
  return data
}

/** A customer's bookings from the website, the newest first. The caller has checked they may see the contact. */
export async function websiteBookingsOf(db: SupabaseClient, input: { workspaceId: string; contactId: string; canEdit: boolean }): Promise<ContactWebsiteBooking[]> {
  const { data, error } = await db.from('website_booking').select(COLUMNS).eq('workspace_id', input.workspaceId).eq('contact_id', input.contactId).eq('practice', false).in('state', ['booked', 'clash', 'cancelled']).order('created_at', { ascending: false }).limit(20)
  if (error) throw new Error(`website_booking read failed: ${error.message}`)
  return Promise.all(((data ?? []) as SiteBooking[]).map((row) => viewOf(db, row, input.canEdit)))
}

export async function viewOf(db: SupabaseClient, row: SiteBooking, canEdit: boolean): Promise<ContactWebsiteBooking> {
  const c = await connectionById(db, row.connection_id)
  if (!c) throw new Error('its connection is gone')
  const [setup, booking, moves, change] = await Promise.all([
    bookingSetup(db, { workspaceId: row.workspace_id, ownerUserId: c.owner_user_id }),
    row.booking_id ? getBooking(db, row.workspace_id, row.booking_id) : null,
    db.from('website_booking_event').select('what, who').eq('website_booking_id', row.id).in('what', ['moved', 'cancelled']).order('at', { ascending: false }).limit(20),
    db.from('website_change').select('state, starts_at, news, gave_up_at').eq('website_booking_id', row.id).eq('tell', true).is('delivered_at', null).order('created_at', { ascending: false }).limit(1).maybeSingle<{ state: 'booked' | 'cancelled'; starts_at: string; news: 'booked' | 'moved' | 'cancelled' | null; gave_up_at: string | null }>(),
  ])
  if (moves.error || change.error) throw new Error('what happened to it could not be read')
  const happened = (moves.data ?? []) as Array<{ what: string; who: 'customer' | 'owner' | null }>
  const clash = row.clash as unknown as (Clash & { sent_at?: string }) | null
  const state = clash ? 'clash' : booking?.state === 'confirmed' ? 'booked' : booking?.state === 'requested' ? 'waiting' : 'cancelled'
  const detail = row.detail as BookingDetail
  return {
    id: row.id,
    host: c.host.replace(/^www\./, ''),
    kind: setup.rules.bookingKind,
    time_zone: setup.timeZone,
    can_edit: canEdit,
    state,
    start: iso(clash?.start ?? booking?.startsAt ?? row.starts_at),
    end: iso(clash?.end ?? booking?.endsAt ?? row.ends_at),
    moved: happened.some((e) => e.what === 'moved'),
    cancelled_by: state === 'cancelled' ? (happened.find((e) => e.what === 'cancelled')?.who ?? null) : null,
    on_calendar: state === 'booked' && !!booking?.calendarEventId,
    came_by: row.came_by,
    detail,
    held_until: state === 'waiting' && booking ? new Date(Date.parse(booking.createdAt) + BOOKING_REQUEST_TTL_MS).toISOString() : null,
    unheard: change.data ? { what: changeKind(change.data, row), failing: c.misses >= MISSES_SHOWN || !!change.data.gave_up_at || !c.enabled } : null,
    clash: clash ? { with: clash.with, taken_at: clash.taken_at, offer: clash.offer, subject: clash.subject, text: clash.text, to: detail.email, sent_at: await offerSentAt(db, row) } : null,
    events: await linesOf(db, { bookingId: row.id }, setup.timeZone, 30),
  }
}

export type ActionResult = { ok: true; draft?: { to: string | null; subject: string; text: string } } | { ok: false; status: 400 | 404 | 409 | 502; error: string }

const no = (status: 400 | 404 | 409 | 502, error: string): ActionResult => ({ ok: false, status, error })

/** An owner's tool's answer as this page's: its words without the assistant's asides. */
const fromTool = (out: { success?: unknown; error?: unknown; code?: unknown }): ActionResult | null =>
  out.success === true ? null : no(out.code === 'CALENDAR_UNAVAILABLE' || out.code === 'CALENDAR_FAILED' ? 502 : 409, String(out.error ?? 'That didn’t work').replace(/ \([a-z_]+[^)]*\)/g, ''))

interface Act {
  db: SupabaseClient
  row: SiteBooking
  userId: string
  deps?: DoorDeps
}

/** `start`: an instant the page offered. */
export async function moveIt({ db, row, userId, deps = {} }: Act, start: string): Promise<ActionResult> {
  if (!Number.isFinite(Date.parse(start))) return no(400, 'Pick a time')
  if (row.clash) return pickTime({ db, row, userId, deps }, start)
  const booking = row.booking_id ? await getBooking(db, row.workspace_id, row.booking_id) : null
  if (!booking) return no(404, 'There is no booking to move')
  const { timeZone } = await bookingSetup(db, { workspaceId: row.workspace_id, ownerUserId: booking.ownerUserId })
  const refused = fromTool(await ownerMoveBooking(db, { userId, workspaceId: row.workspace_id, bookingId: booking.id, start: localClock(start, timeZone), tellCustomer: true }, { now: deps.now, moveEvent: deps.moveEvent, listEvents: deps.listEvents }))
  if (refused) return refused
  return { ok: true }
}

/** "2027-01-03T13:00" in the business's zone. */
const localClock = (at: string, timeZone: string) => new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' }).format(new Date(at)).replace(' ', 'T')

export async function callItOff({ db, row, userId, deps = {} }: Act): Promise<ActionResult> {
  const at = new Date((deps.now ?? Date.now)()).toISOString()
  if (row.booking_id) {
    const refused = fromTool(await ownerCancelBooking(db, { userId, workspaceId: row.workspace_id, bookingId: row.booking_id, tellCustomer: true }, { now: deps.now, deleteEvent: deps.deleteEvent }))
    if (refused) return refused
  } else await noteEvent(db, row, 'cancelled', at, 'owner')
  // Only once it is off: a refusal leaves both names in front of the owner.
  if (row.clash) await settleClash(db, row, row.booking_id ? {} : { state: 'cancelled' })
  await hears(db, row)
  return { ok: true }
}

/** What the owner chose didn't work: the two are as they were. */
async function stillClash(db: SupabaseClient, row: SiteBooking): Promise<void> {
  await patchSiteBooking(db, row.id, { state: 'clash', booking_id: null, clash: row.clash, starts_at: row.starts_at, ends_at: row.ends_at, site_state: row.site_state, site_starts_at: row.site_starts_at })
  await dropChanges(db, row.id)
}

/** The owner has chosen: what stands now is what the website hears. */
async function settleClash(db: SupabaseClient, row: SiteBooking, more: Partial<SiteBooking>): Promise<void> {
  await patchSiteBooking(db, row.id, { clash: null, ...more })
  const { error } = await db.rpc('website_booking_compare', { p_id: row.id })
  if (error) throw new Error(`website_booking_compare failed: ${error.message}`)
  await clashOffLeads(db, row, new Date().toISOString())
}

async function hears(db: SupabaseClient, row: SiteBooking): Promise<void> {
  await db.from('website_change').update({ not_before: new Date().toISOString() }).eq('website_booking_id', row.id).is('delivered_at', null).is('gave_up_at', null)
  await askForSync(row.connection_id)
}

/** Another time for the one who lost the hour: booked here, and the website emails them the new time. */
async function pickTime({ db, row, userId, deps = {} }: Act, start: string): Promise<ActionResult> {
  const at = new Date((deps.now ?? Date.now)()).toISOString()
  const asked = String(row.clash!.start)
  if (row.booking_id) {
    // They had another hour here, and tried for this one: it moves to the one picked.
    const booking = await getBooking(db, row.workspace_id, row.booking_id)
    if (!booking) return no(404, 'There is no booking to move')
    if (Date.parse(booking.startsAt) !== Date.parse(start)) {
      const { timeZone } = await bookingSetup(db, { workspaceId: row.workspace_id, ownerUserId: booking.ownerUserId })
      const refused = fromTool(await ownerMoveBooking(db, { userId, workspaceId: row.workspace_id, bookingId: booking.id, start: localClock(start, timeZone), tellCustomer: true }, { now: deps.now, moveEvent: deps.moveEvent, listEvents: deps.listEvents }))
      if (refused) return refused
    }
    await settleClash(db, row, {})
  } else {
    const c = await connectionById(db, row.connection_id)
    if (!c) return no(404, 'That website isn’t connected any more')
    const x = siteContext(db, c, deps)
    const made = await bookForSite(x, bodyOf(row, iso(start)), { alone: true })
    await x.done()
    if (!('row' in made)) {
      await stillClash(db, row)
      return made.status === 'unavailable' ? no(502, 'Your calendar can’t be read or written right now. Nothing was changed') : no(409, 'Something else has that time. Pick another')
    }
    // What its customer knows is the hour they asked for: this one is a move to them.
    await patchSiteBooking(db, row.id, { site_starts_at: asked })
  }
  await noteEvent(db, row, 'moved', at, 'owner', { from: iso(asked), to: iso(start) })
  await hears(db, row)
  return { ok: true }
}

const bodyOf = (row: SiteBooking, start: string): BookBody => {
  const d = row.detail as BookingDetail
  return { reference: row.reference, start, came_by: row.came_by, customer: { name: d.name, email: d.email, phone: d.phone, phone_checked: d.phone_checked }, address: d.address, note: d.note, lines: d.lines, subtotal_cents: d.subtotal_cents, tax_cents: d.tax_cents, total_cents: d.total_cents, copied: false } as BookBody
}

/** Both at one time, because the owner says so. */
export async function takeBoth({ db, row, deps = {} }: Act): Promise<ActionResult> {
  const clash = row.clash as unknown as Clash | null
  if (!clash) return no(409, 'That has been settled already')
  const c = await connectionById(db, row.connection_id)
  if (!c) return no(404, 'That website isn’t connected any more')
  const slot = { start: iso(clash.start), end: iso(clash.end) }
  const both = async (booking: Record<string, unknown>) => {
    const { data, error } = await db.rpc('website_take_both', { p_id: row.id, p_booking: booking, p_starts_at: slot.start, p_ends_at: slot.end })
    if (error) throw new Error(`website_take_both failed: ${error.message}`)
    return (data as { status: string }).status
  }
  if (row.booking_id) {
    const booking = await getBooking(db, row.workspace_id, row.booking_id)
    if ((await both({})) !== 'booked') return no(409, 'That booking just changed. Look again')
    if (booking?.calendarEventId) {
      await (deps.moveEvent ?? ((user, event, to) => updateCalendarEvent(user, event, to)))(booking.ownerUserId, booking.calendarEventId, slot).catch((err: unknown) => console.warn(`[website-booking] its calendar event was not moved: ${err instanceof Error ? err.message : String(err)}`))
    }
  } else {
    const setup = await bookingSetup(db, { workspaceId: c.workspace_id, ownerUserId: c.owner_user_id })
    const d = row.detail as BookingDetail
    // The website hears of it once the calendar has it, not before.
    await patchSiteBooking(db, row.id, { site_state: 'none' })
    const saved = await saveCustomerJob(
      db,
      { business: { workspaceId: c.workspace_id, ownerUserId: c.owner_user_id }, source: 'website', kind: setup.rules.bookingKind, timeZone: setup.timeZone, slot, customer: { name: d.name, email: d.email, phone: d.phone }, address: d.address, note: d.note, items: quoteItems(d.lines), totalCents: d.total_cents, quoteNotes: d.tax_cents ? 'Tax included.' : null, externalId: `website:${c.id.slice(0, 8)}:${row.reference}`.slice(0, 120), raw: { from: 'website', reference: row.reference } },
      {
        hold: (booking) => insertBooking(db, booking, async (_db, written) => ((await both(written as unknown as Record<string, unknown>)) === 'booked' ? { status: 'booked', bookingId: written.id } : { status: 'invalid' })),
        // The hour is the other one's, and stays claimed by them.
        confirm: { isSlotFree: async () => true, keepTime: async () => ({ ok: true }) },
      },
    )
    if (saved.status !== 'booked') {
      // Their two names stay in front of the owner.
      await stillClash(db, row)
      return no(502, 'Your calendar wouldn’t take it. Nothing was changed')
    }
    await siteWaits(db, row.id, slot.start)
  }
  await noteEvent(db, row, 'confirmed', new Date((deps.now ?? Date.now)()).toISOString(), 'owner')
  await hears(db, row)
  return { ok: true }
}

/** The written offer, sent from the owner's own mailbox as Leads sends a reply. */
export async function sendOffer({ db, row, userId }: Act, text: string, send: typeof sendLeadReply = sendLeadReply): Promise<ActionResult> {
  if (!row.clash) return no(409, 'That has been settled already')
  const lead = row.contact_id ? await leadOfContact(db, row.contact_id) : null
  if (!lead) return no(404, 'They have no address to write to')
  const sent = await send(db, lead, userId, { draftId: null, text })
  if (!sent.ok) return no(sent.status, sent.error)
  await patchSiteBooking(db, row.id, { clash: { ...row.clash, text, sent_at: new Date().toISOString() } })
  return { ok: true }
}

/** The owner tells them, not the website: it still hears the change, and sends no email. */
export async function tellFromHere({ db, row }: Act): Promise<ActionResult> {
  const { data, error } = await db.from('website_change').update({ tell: false }).eq('website_booking_id', row.id).is('delivered_at', null).select('state, starts_at, ends_at, news')
  if (error) throw new Error(`website_change update failed: ${error.message}`)
  const change = ((data ?? []) as Array<{ state: 'booked' | 'cancelled'; starts_at: string; ends_at: string; news: 'booked' | 'moved' | 'cancelled' | null }>).at(-1)
  if (!change) return no(409, 'Your website has told them already')
  const c = await connectionById(db, row.connection_id)
  const { timeZone, rules } = await bookingSetup(db, { workspaceId: row.workspace_id, ownerUserId: c!.owner_user_id })
  const d = row.detail as BookingDetail
  const thing = rules.bookingKind
  const words =
    change.state === 'cancelled'
      ? `I’m sorry, I have to cancel your ${thing} on ${whenWords(change.starts_at, timeZone, true)}. Would another day work?`
      : changeKind(change, row) === 'booked'
        ? `Your ${thing} is confirmed: ${windowWords(change.starts_at, change.ends_at, timeZone)}.`
        : `I had to move your ${thing}. The new time is ${windowWords(change.starts_at, change.ends_at, timeZone)}. Does that work for you?`
  return { ok: true, draft: { to: d.email, subject: `Your ${thing}`, text: `Hi ${firstName(d.name)},\n\n${words}` } }
}
