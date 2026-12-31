/**
 * The owner's side of a customer's call: what the contact's page shows of it,
 * and the fixes to a booking the agent got wrong: another time, a detail,
 * off, or booked after all. Nobody is told by any of these: the words to tell
 * the customer are the next step, and go only when the owner sends them.
 *
 * Service client, after the caller was checked: `requireCall` reads the call
 * with the person's own client, so only a call they may see is ever changed.
 * Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { getServiceClient } from '@/lib/supabase/service'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { forbidden, notFound } from '@/lib/api-errors'
import { textBookingCustomer } from '@/lib/customers/booking'
import { managerRefusal, ownerCancelBooking, ownerMoveBooking } from '@/lib/customers/booking-changes'
import { bookingSetup, findOpenSlots, isSlotFree } from '@/lib/customers/slots'
import { businessName, getBooking, getQuote, updateQuote } from '@/lib/customers/store'
import { quoteSummary, type CustomerBooking } from '@/lib/customers/types'
import { updateCalendarEvent } from '@/lib/integrations/calendar'
import { leadOfContact, markLeadAnswered } from '@/lib/leads/store'
import { isUuid } from '@/lib/presence/presence'
import { quoteItems, saveJob } from './book'
import { locateAddress } from './geo'
import { clockKey, dayKey, milesBetween, priceJob, tripCents } from './policy'
import { patchCall, readCallSettings } from './store'
import { CALL_COLUMNS, EMPTY_DETAILS, betweenWords, dayWords, firstNameOf, type CallDetails, type CallItem, type CallRow, type ContactCall } from './types'

export const isAdmin = (role: unknown) => role === 'owner' || role === 'admin'

export interface CallRequest {
  supabase: SupabaseClient
  db: SupabaseClient
  userId: string
  workspaceId: string
  call: CallRow
}

/** The call a route changes: one the person can see, in this workspace, and theirs to change (owner or admin). Else the refusal. */
export async function requireCall(callId: string): Promise<CallRequest | Response> {
  const auth = await requireWorkspaceMember({ select: 'id, role' })
  if (auth instanceof Response) return auth
  if (!isUuid(callId)) return notFound('Call not found')
  const { data } = await auth.supabase.from('customer_call').select(CALL_COLUMNS).eq('workspace_id', auth.workspaceId).eq('id', callId).eq('kind', 'customer').maybeSingle()
  if (!data) return notFound('Call not found')
  if (!isAdmin(auth.member.role)) return forbidden('Only the workspace owner or an admin can change this')
  return { supabase: auth.supabase, db: getServiceClient(), userId: auth.user.id, workspaceId: auth.workspaceId, call: data as unknown as CallRow }
}

const detailsOf = (call: Pick<CallRow, 'details'>): CallDetails => ({ ...EMPTY_DETAILS, ...(call.details ?? {}) })

/** What to tell the customer about the last change. Pure. */
export function tellWords(d: CallDetails, business: string, kind: string): string | null {
  const a = d.after
  const zone = d.time_zone
  if (!a || a.told || !zone) return null
  const hi = `Hi ${firstNameOf(d.name) ?? 'there'}, it's ${business}.`
  const at = (iso: string) => `${dayWords(iso, zone, true)}`
  if (a.what === 'moved' && a.to) return `${hi} I had to move your ${kind} to ${at(a.to)}, ${d.start && d.end ? betweenWords(d.start, d.end, zone, true) : ''}. Does that still work for you?`
  if (a.what === 'called_off') return `${hi} I'm sorry, I have to cancel your ${kind}${a.from ? ` on ${at(a.from)}` : ''}. Would another day work?`
  if (a.what === 'booked' && a.to) return `${hi} You're booked: your ${kind} is ${at(a.to)}, ${d.start && d.end ? betweenWords(d.start, d.end, zone, true) : ''}${d.address ? `, at ${d.address}` : ''}.`
  return null
}

/** A contact's calls as their page shows them, the newest first; the person's client decides which. */
export async function callsOfContact(personDb: SupabaseClient, input: { workspaceId: string; contactId: string; canEdit: boolean }): Promise<ContactCall[]> {
  const { data, error } = await personDb.from('customer_call').select(CALL_COLUMNS).eq('workspace_id', input.workspaceId).eq('contact_id', input.contactId).eq('kind', 'customer').order('started_at', { ascending: false }).limit(20)
  if (error) throw new Error(error.message)
  const rows = (data ?? []) as unknown as CallRow[]
  if (!rows.length) return []
  // The booking and the business's name are this call's own: read once its row was theirs to see.
  const db = getServiceClient()
  const [settings, name, ...bookings] = await Promise.all([
    readCallSettings(db, input.workspaceId),
    businessName(db, input.workspaceId),
    ...rows.map((r) => (r.booking_id ? getBooking(db, input.workspaceId, r.booking_id).catch(() => null) : null)),
  ])
  return rows.map((r, i) => {
    const b = bookings[i]
    const details = detailsOf(r)
    return {
      id: r.id,
      state: r.state,
      outcome: r.outcome,
      started_at: r.started_at,
      seconds: r.seconds,
      summary: r.summary,
      turns: Array.isArray(r.turns) ? r.turns : [],
      details,
      phone: r.caller_phone ?? details.phone,
      plus_tax: settings.plus_tax,
      can_text: settings.can_text,
      can_edit: input.canEdit,
      tell: tellWords(details, name, b?.kind ?? 'booking'),
      booking: b ? { id: b.id, starts_at: b.startsAt, ends_at: b.endsAt, state: b.state, address: b.address, on_calendar: !!b.calendarEventId, kind: b.kind } : null,
    }
  })
}

export type FixResult = { ok: true } | { ok: false; code: string; error: string }
const no = (code: string, error: string): FixResult => ({ ok: false, code, error })
const refusal = (out: Record<string, unknown>): FixResult => no(String(out.code ?? 'FAILED'), String(out.error ?? "That didn't work."))

/** The times to pick from: open ones inside the booking hours, by day. */
export async function timesFor(db: SupabaseClient, call: Pick<CallRow, 'workspace_id' | 'user_id'>, now = Date.now()): Promise<{ time_zone: string; days: Array<{ day: string; label: string; times: Array<{ start: string; end: string; label: string }> }> }> {
  const { slots, timeZone } = await findOpenSlots(db, { workspaceId: call.workspace_id, ownerUserId: call.user_id }, { all: true }, { now: () => now })
  const days = new Map<string, { day: string; label: string; times: Array<{ start: string; end: string; label: string }> }>()
  for (const s of slots) {
    const day = dayKey(s.start, timeZone)
    if (!days.has(day)) {
      if (days.size >= 14) break
      days.set(day, { day, label: dayWords(s.start, timeZone, true), times: [] })
    }
    days.get(day)!.times.push({ start: s.start, end: s.end, label: new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(new Date(s.start)).replace(':00', '') })
  }
  return { time_zone: timeZone, days: [...days.values()] }
}

async function theBooking(db: SupabaseClient, call: CallRow): Promise<CustomerBooking | null> {
  return call.booking_id ? getBooking(db, call.workspace_id, call.booking_id) : null
}

export async function moveCallBooking(db: SupabaseClient, input: { userId: string; call: CallRow; start: string }): Promise<FixResult> {
  const { call } = input
  const booking = await theBooking(db, call)
  if (!booking) return no('NOT_FOUND', 'There is no booking to move')
  const at = Date.parse(input.start)
  if (!Number.isFinite(at)) return no('BAD_START', "That isn't a time")
  const { timeZone } = await bookingSetup(db, { workspaceId: call.workspace_id, ownerUserId: booking.ownerUserId })
  const start = new Date(at).toISOString()
  const out = await ownerMoveBooking(db, { userId: input.userId, workspaceId: call.workspace_id, bookingId: booking.id, start: `${dayKey(start, timeZone)}T${clockKey(start, timeZone)}`, tellCustomer: false })
  if (out.success !== true) return refusal(out)
  if (out.status === 'unchanged') return { ok: true }
  const end = new Date(at + Date.parse(booking.endsAt) - Date.parse(booking.startsAt)).toISOString()
  await patchCall(db, call.id, { details: { ...detailsOf(call), time_zone: timeZone, start, end, after: { what: 'moved', from: booking.startsAt, to: start, at: new Date().toISOString(), told: false } } })
  return { ok: true }
}

export async function cancelCallBooking(db: SupabaseClient, input: { userId: string; call: CallRow }): Promise<FixResult> {
  const booking = await theBooking(db, input.call)
  if (!booking) return no('NOT_FOUND', 'There is no booking to call off')
  const out = await ownerCancelBooking(db, { userId: input.userId, workspaceId: input.call.workspace_id, bookingId: booking.id, tellCustomer: false })
  if (out.success !== true) return refusal(out)
  await patchCall(db, input.call.id, { details: { ...detailsOf(input.call), after: { what: 'called_off', from: booking.startsAt, to: null, at: new Date().toISOString(), told: false } } })
  return { ok: true }
}

const clean = (v: unknown, max: number): string | null => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) || null : null)

/** Items as a fix gives them, or null when they aren't any. Pure. */
export function itemsOf(v: unknown): CallItem[] | null {
  if (!Array.isArray(v) || !v.length || v.length > 20) return null
  const out: CallItem[] = []
  for (const raw of v as Array<Record<string, unknown>>) {
    const what = clean(raw?.what, 60)
    const size = (n: unknown) => (typeof n === 'number' && n > 0 && n <= 200 ? n : null)
    const quantity = Math.round(Number(raw?.quantity ?? 1))
    if (!what || !(quantity >= 1 && quantity <= 50)) return null
    out.push({ what, quantity, ...(size(raw.width) && size(raw.length) ? { width: size(raw.width)!, length: size(raw.length)! } : {}) } as CallItem)
  }
  return out
}

export interface Fix {
  name?: string | null
  address?: string | null
  items?: CallItem[] | null
}

/** Correct a booking's address, name or things: the price follows the things, and the calendar follows it all. */
export async function fixCallBooking(db: SupabaseClient, input: { call: CallRow; fix: Fix }, deps: { locate?: typeof locateAddress; updateEvent?: typeof updateCalendarEvent } = {}): Promise<FixResult> {
  const { call, fix } = input
  const booking = await theBooking(db, call)
  if (!booking || booking.state !== 'confirmed') return no('NOT_BOOKED', 'That booking is no longer on')
  const settings = await readCallSettings(db, call.workspace_id)
  const d = detailsOf(call)
  const next: CallDetails = { ...d, name: fix.name || d.name, address: fix.address || d.address, items: fix.items ?? d.items }
  if (fix.items) {
    const priced = priceJob(fix.items, settings.prices)
    if (priced.status === 'size') return no('NEEDS_SIZE', `Add a size for the ${priced.item.what}`)
    // With no price set for it, the job keeps no made-up total.
    next.total_cents = priced.status === 'ok' ? priced.cents : null
  }
  if (fix.address && fix.address !== d.address && settings.base) {
    const place = await (deps.locate ?? locateAddress)(fix.address)
    const miles = place ? milesBetween(settings.base, place) : null
    next.miles = miles === null ? null : Math.round(miles)
    if (miles !== null) next.fee_cents = tripCents(settings, miles)
  }
  const quote = booking.quoteId ? await getQuote(db, call.workspace_id, booking.quoteId) : null
  if (quote) {
    await updateQuote(db, call.workspace_id, quote.id, { items: quoteItems(next.items, settings), totalCents: next.total_cents === null ? null : next.total_cents + (next.fee_cents ?? 0) })
    const { error } = await db.from('customer_quote').update({ customer_name: next.name, address: next.address }).eq('workspace_id', call.workspace_id).eq('id', quote.id)
    if (error) throw new Error(`customer_quote update failed: ${error.message}`)
  }
  const saved = await db.from('meeting_booking').update({ guest_name: next.name ?? booking.customerName, address: next.address }).eq('workspace_id', call.workspace_id).eq('id', booking.id).eq('state', 'confirmed').select('id')
  if (saved.error) throw new Error(`meeting_booking update failed: ${saved.error.message}`)
  if (!saved.data?.length) return no('CHANGED', 'That booking just changed. Look again')
  await patchCall(db, call.id, { details: next })
  if (booking.calendarEventId) {
    const fresh = quote ? await getQuote(db, call.workspace_id, quote.id) : null
    const name = next.name ?? booking.customerName
    const kind = booking.kind.charAt(0).toUpperCase() + booking.kind.slice(1)
    try {
      await (deps.updateEvent ?? updateCalendarEvent)(booking.ownerUserId, booking.calendarEventId, {
        title: `${kind}: ${name}`.slice(0, 120),
        ...(next.address ? { location: next.address } : {}),
        description: [`${kind} booked through Native Intelligence.`, `Customer: ${name}${booking.customerPhone ? ` (${booking.customerPhone})` : ''}`, next.address ? `Address: ${next.address}` : null, fresh ? `Quote: ${quoteSummary(fresh)}` : null].filter(Boolean).join('\n'),
      })
    } catch (err) {
      console.warn('[customer-call] calendar not corrected:', err instanceof Error ? err.message : String(err))
      return no('CALENDAR_FAILED', 'Saved here, but your calendar still shows the old details. Change the event yourself.')
    }
  }
  return { ok: true }
}

/** fix_booking (src/lib/ai/tools/business.ts): the same correction, by the booking, in the owner's own words. */
export async function ownerFixBooking(
  db: SupabaseClient,
  input: { userId: string; workspaceId: string; bookingId: string; fix: { name?: string; address?: string; items?: unknown } },
): Promise<Record<string, unknown>> {
  const nothing = 'Nothing was changed.'
  const denied = await managerRefusal(db, input.workspaceId, input.userId, "corrects a customer's booking")
  if (denied) return denied
  const { data, error } = await db.from('customer_call').select(CALL_COLUMNS).eq('workspace_id', input.workspaceId).eq('booking_id', input.bookingId).eq('kind', 'customer').order('started_at', { ascending: false }).limit(1).maybeSingle()
  if (error) throw new Error(`customer_call read failed: ${error.message}`)
  if (!data) return { success: false, code: 'NOT_FROM_A_CALL', error: `Only a booking your agent made on a phone call can be corrected this way. ${nothing}` }
  const fix: Fix = { name: clean(input.fix.name, 120), address: clean(input.fix.address, 300), items: input.fix.items === undefined ? null : itemsOf(input.fix.items) }
  if (input.fix.items !== undefined && !fix.items) return { success: false, code: 'BAD_ITEMS', error: `Those items don't read as things with sizes. ${nothing}` }
  if (!fix.name && !fix.address && !fix.items) return { success: false, code: 'NOTHING_TO_FIX', error: `Say what is wrong: the name, the address or the items. ${nothing}` }
  const out = await fixCallBooking(db, { call: data as unknown as CallRow, fix })
  if (!out.ok) return { success: false, code: out.code, error: out.error }
  const after = await db.from('customer_call').select('details').eq('id', (data as unknown as CallRow).id).maybeSingle()
  const d = detailsOf((after.data ?? data) as unknown as CallRow)
  return { success: true, status: 'fixed', name: d.name, address: d.address, items: d.items, total_cents: d.total_cents, customer_told: false }
}

/** Book a job the agent left for the owner, at the time they pick: their calendar decides, not the agent's rules. */
export async function bookCallJob(db: SupabaseClient, input: { call: CallRow; start: string }, now = Date.now()): Promise<FixResult> {
  const { call } = input
  const d = detailsOf(call)
  const had = await theBooking(db, call)
  if (had?.state === 'confirmed') return no('BOOKED', 'This one is booked already')
  const at = Date.parse(input.start)
  if (!Number.isFinite(at) || at <= now) return no('BAD_START', 'Pick a time that is still to come')
  const business = { workspaceId: call.workspace_id, ownerUserId: call.user_id }
  const [settings, setup] = await Promise.all([readCallSettings(db, call.workspace_id), bookingSetup(db, business)])
  const slot = { start: new Date(at).toISOString(), end: new Date(at + setup.rules.slotMinutes * 60_000).toISOString() }
  if (!(await isSlotFree(db, business, slot, { now: () => now }))) return no('SLOT_TAKEN', 'Something else is on your calendar then')
  const made = await saveJob(
    db,
    { business, settings, kind: setup.rules.bookingKind, timeZone: setup.timeZone, phone: () => call.caller_phone ?? d.phone },
    { slot, name: d.name ?? 'Customer', address: d.address ?? '', items: d.items, totalCents: d.total_cents, feeCents: d.fee_cents ?? 0 },
  )
  if (made.status === 'taken') return no('SLOT_TAKEN', 'Something else is on your calendar then')
  if (made.status === 'failed') return no('NOT_SAVED', "That couldn't be saved. Check that your calendar is connected, then try again")
  await patchCall(db, call.id, { booking_id: made.bookingId, details: { ...d, time_zone: setup.timeZone, start: slot.start, end: slot.end, wait: null, after: { what: 'booked', from: null, to: slot.start, at: new Date(now).toISOString(), told: false } } })
  return { ok: true }
}

/** The customer was told: by our text (`body`), or by the owner themselves. */
export async function tellCustomer(db: SupabaseClient, input: { call: CallRow; body: string | null }): Promise<FixResult> {
  const { call } = input
  const d = detailsOf(call)
  if (input.body) {
    const sent = await textBookingCustomer(db, { workspaceId: call.workspace_id, customerPhone: call.caller_phone ?? d.phone, guestId: null, source: 'phone' }, input.body)
    if (!sent) return no('NOT_SENT', "The text didn't go. Call them, or copy the words and send them yourself")
  }
  if (d.after) await patchCall(db, call.id, { details: { ...d, after: { ...d.after, told: true } } })
  const lead = call.contact_id ? await leadOfContact(db, call.contact_id) : null
  if (lead?.turn === 'yours') await markLeadAnswered(db, lead, new Date().toISOString(), null)
  return { ok: true }
}
