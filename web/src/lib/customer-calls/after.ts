/**
 * After a customer's call: its row is closed, the caller is on Leads, and the
 * owner is told. A booked job is answered already, so its lead waits on
 * nobody; anything else is the owner's turn. A sales call is counted and
 * nothing more; a test touches nothing but its own row.
 *
 * The owner hears by text from their agent's own number, never the answering
 * one, and not in their quiet hours: that text waits for the morning
 * (/api/cron/lead-nudge). With no phone linked it is a notice in the app.
 * Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { bookingSetup, localDate, zonedTime } from '@/lib/customers/slots'
import { addDays } from '@/lib/availability/zone'
import { upsertCustomerContact } from '@/lib/customers/contacts'
import { appendHomeMessage } from '@/lib/chat/home-message-writer'
import { textPerson } from '@/lib/chat/text-turn-server'
import { getBooking } from '@/lib/customers/store'
import { bookingOnLeads, jobBookingLead } from '@/lib/leads/bookings'
import { dealsOfLeads, leadGroupOf } from '@/lib/leads/deal'
import { leadOfContact, recordLeadContact } from '@/lib/leads/store'
import { createNotification } from '@/lib/notifications'
import type { CallSetup } from './setup'
import { STALE_CALL_MS, patchCall, readCallSettings, writeCallSettings } from './store'
import { CALL_COLUMNS, EMPTY_DETAILS, betweenWords, dayWords, firstNameOf, itemsWords, money, prettyPhone, sizesWords, type CallDetails, type CallOutcome, type CallRow, type CallSettings, type CallTurn, type WaitReason } from './types'

const WHY: Readonly<Record<WaitReason, string>> = {
  asked_first: 'You say yes to each booking.',
  too_soon: 'That was too soon for the agent to book.',
  too_late: 'That was further ahead than the agent can book.',
  day_full: 'There was no open time to give.',
  too_far: 'That is further out than the agent can book.',
  big_job: 'A job this size waits for you.',
  no_place: "The address couldn't be placed.",
  no_price: "There's no price set for it.",
  not_saved: "The booking couldn't be saved, so nothing is on your calendar.",
  damage: 'This is about something that went wrong.',
  wants_person: 'They asked for you.',
  question: "The agent didn't know the answer.",
  change: 'They want to change a booking.',
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** What came of a call the conversation itself left open. Pure. */
export function outcomeOf(outcome: CallOutcome | null, turns: readonly CallTurn[], details: CallDetails): CallOutcome {
  if (outcome) return outcome
  if (!turns.some((t) => t.who === 'caller')) return 'silent'
  return details.items.length || details.address || details.message ? 'left' : 'hung_up'
}

const when = (d: CallDetails) => (d.start && d.end && d.time_zone ? `${dayWords(d.start, d.time_zone, true)}, ${betweenWords(d.start, d.end, d.time_zone, true)}` : null)

/** The call in a line or two, from what was settled on it: nothing here can be made up. Pure. */
export function callSummary(outcome: CallOutcome, d: CallDetails, kind: string): string {
  const who = firstNameOf(d.name) ?? 'The caller'
  const sizes = sizesWords(d.items)
  const things = d.items.length ? `${itemsWords(d.items)}${sizes ? ` (${sizes})` : ''}` : null
  const price = d.total_cents !== null && d.items.length ? ` The price given was ${money(d.total_cents)}.` : ''
  switch (outcome) {
    case 'booked':
      return `${who} asked about ${things ?? 'a job'} and booked a ${kind} for ${when(d) ?? 'the time below'}.${price}${d.message ? ` Then: ${d.message}` : ''}`
    case 'changed':
      return `${who} moved a ${kind} to ${when(d) ?? 'another time'}.${d.message ? ` Then: ${d.message}` : ''}`
    case 'sales':
      return 'A sales call. The agent asked them not to call again.'
    case 'silent':
      return 'Nobody spoke. It may have been a bad line.'
    case 'hung_up':
      return 'They hung up before saying what they needed.'
    case 'code':
      return 'The phone company read out its code.'
    default: {
      const about = things ? `${who} asked about ${things}.${price}` : null
      const message = d.message ? `${/^(asks|wants|says|called)/i.test(d.message) ? `${who} ${d.message.charAt(0).toLowerCase()}${d.message.slice(1)}` : d.message}`.replace(/([^.!?])$/, '$1.') : null
      return [about, message, d.wait ? WHY[d.wait] : null].filter(Boolean).join(' ') || `${who} left before the end.`
    }
  }
}

/** The text the owner gets, or null when this call isn't worth one. Pure. */
export function alertText(outcome: CallOutcome, d: CallDetails, call: { phone: string | null; kind: string; settings: Pick<CallSettings, 'text_booked' | 'text_needs' | 'plus_tax'> }): string | null {
  const who = d.name ?? prettyPhone(call.phone) ?? 'Someone'
  const things = d.items.length ? cap(itemsWords(d.items)) : null
  // Something for the owner in it: they are told, whichever of the two texts they want.
  const tell = call.settings.text_booked || (!!d.message && call.settings.text_needs)
  const after = d.message ? ` Also: ${d.message.replace(/([^.!?])$/, '$1.')}` : ''
  if (outcome === 'booked' && tell) {
    const price = d.total_cents !== null ? `${money(d.total_cents)}${call.settings.plus_tax ? ' plus tax' : ''}${d.fee_cents ? `, ${money(d.fee_cents)} for the ${call.kind}` : ''}` : null
    return `New ${call.kind} booked. ${who}, ${when(d)}. ${d.address}. ${[things, price].filter(Boolean).join(', ')}.${after} If something's off, tell me what to change.`
  }
  if (outcome === 'changed' && tell) return `${who} moved their ${call.kind} to ${when(d)}.${after} If something's off, tell me what to change.`
  if (!call.settings.text_needs) return null
  if (outcome === 'left' || outcome === 'message' || outcome === 'question') {
    const phone = prettyPhone(call.phone ?? d.phone)
    return `${who} called and needs you. ${callSummary(outcome, d, call.kind)}${phone && phone !== who ? ` Call back: ${phone}.` : ''}`
  }
  return null
}

/** When a text may go: now, or the end of the quiet hours on the business's clock. Pure. */
export function alertDueAt(now: number, settings: Pick<CallSettings, 'quiet_start' | 'quiet_end'>, timeZone: string): string {
  const { quiet_start: from, quiet_end: to } = settings
  if (from === null || to === null || from === to) return new Date(now).toISOString()
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(new Date(now)))
  const quiet = from < to ? hour >= from && hour < to : hour >= from || hour < to
  if (!quiet) return new Date(now).toISOString()
  const today = localDate(now, timeZone)
  const day = hour < to ? today : addDays(today, 1)
  return new Date(zonedTime(day, `${String(to).padStart(2, '0')}:00`, timeZone)).toISOString()
}

export interface FinishInput {
  call: CallRow
  setup: Pick<CallSetup, 'business' | 'settings' | 'booking'>
  turns: CallTurn[]
  details: CallDetails
  outcome: CallOutcome | null
  bookingId: string | null
  seconds: number
}

export interface FinishDeps {
  now?: () => number
  tell?: (db: SupabaseClient, callId: string) => Promise<unknown>
}

/** Close a call and act on what came of it (see the header). Once: a call already ended is left alone. Throws on a failed write. */
export async function finishCall(db: SupabaseClient, input: FinishInput, deps: FinishDeps = {}): Promise<CallOutcome> {
  const now = (deps.now ?? Date.now)()
  const { call, setup, details, turns } = input
  const { settings } = setup
  const kind = setup.booking.rules.bookingKind
  const outcome = outcomeOf(input.outcome, turns, details)
  const summary = callSummary(outcome, details, kind).slice(0, 600)
  const base = { state: 'ended' as const, outcome, ended_at: new Date(now).toISOString(), seconds: input.seconds, turns, details, summary, ...(input.bookingId ? { booking_id: input.bookingId } : {}) }

  if (call.kind === 'test') {
    await patchCall(db, call.id, base, ['ringing', 'live'], call.session_id)
    if (turns.some((t) => t.who === 'caller') && !settings.steps.tried) {
      const fresh = await readCallSettings(db, call.workspace_id)
      await writeCallSettings(db, call.workspace_id, { ...fresh, steps: { ...fresh.steps, tried: true } })
    }
    return outcome
  }
  const text = alertText(outcome, details, { phone: call.caller_phone, kind, settings })
  // Closed first, with the text it owes: whatever fails below, the call and the alert are kept.
  const closed = await patchCall(db, call.id, { ...base, ...(text ? { alert_text: text.slice(0, 1200), alert_due_at: alertDueAt(now, settings, setup.booking.timeZone) } : {}) }, ['ringing', 'live'], call.session_id)
  if (!closed) return outcome
  if (outcome !== 'sales' && outcome !== 'code') {
    await toLeads(db, { ...input, outcome, summary, told: !!text, now }).catch((err) => console.error(`[customer-call] ALERT call=${call.id} not on Leads: ${err instanceof Error ? err.message : String(err)}`))
  }
  if (text) await (deps.tell ?? ((d, id) => tellOwner(d, id, now)))(db, call.id)
  return outcome
}

async function toLeads(db: SupabaseClient, input: FinishInput & { outcome: CallOutcome; summary: string; told: boolean; now: number }): Promise<void> {
  const { call, details, outcome } = input
  const { workspaceId, ownerUserId } = input.setup.business
  const phone = call.caller_phone ?? details.phone
  const contact = await upsertCustomerContact(db, { workspaceId, ownerUserId }, { name: details.name, email: null, phone, source: 'phone' })
  // A hidden number that gave none: the call is on its own row, with nobody to make a lead of.
  if (!contact) return
  await patchCall(db, call.id, { contact_id: contact.id })
  // Its booking (or its new time) is on Leads as one, told: put there when it was made, and here if that failed or it moved.
  const saved = (outcome === 'booked' || outcome === 'changed') && input.bookingId ? await getBooking(db, workspaceId, input.bookingId) : null
  const booking = saved?.state === 'confirmed' ? saved : null
  if (booking) await bookingOnLeads(db, jobBookingLead(booking))
  if ((outcome === 'booked' || outcome === 'changed') && !details.message) return
  const before = await leadOfContact(db, contact.id)
  const deal = before ? (await dealsOfLeads(db, workspaceId, [before], { viewer: ownerUserId })).deals.get(contact.id) ?? null : null
  const request = booking ? details.message : details.items.length ? cap(itemsWords(details.items)) : details.message ?? (outcome === 'silent' ? "Couldn't hear them" : outcome === 'hung_up' ? 'Hung up before saying what they needed' : null)
  await recordLeadContact(db, {
    workspaceId,
    contactId: contact.id,
    userId: ownerUserId,
    source: 'phone',
    request,
    // What they said besides the booking came after it.
    at: booking && before ? new Date(Math.max(Date.now(), Date.parse(before.last_contact_at))).toISOString() : call.started_at,
    messageId: `call:${call.id}`,
    offMail: true,
    reopen: !booking && !!before && leadGroupOf(before.turn, deal, before.booked_for, input.now) === 'closed',
    // The call's text is the only one a call sends: Leads never adds its own.
    told: input.told ? 'text' : 'quiet',
  })
}

/** How long a text that didn't go is tried again for. */
const ALERT_RETRY_MS = 2 * 3_600_000

/** Send the text a call owes, when it is due. Claimed first, so two passes send one. Never throws. */
export async function tellOwner(db: SupabaseClient, callId: string, now: number = Date.now(), deps: { text?: typeof textPerson; notify?: typeof createNotification; note?: typeof appendHomeMessage } = {}): Promise<'sent' | 'noticed' | 'later' | 'none'> {
  try {
    const stamp = new Date(now).toISOString()
    const { data } = await db.from('customer_call').update({ alerted_at: stamp }).eq('id', callId).is('alerted_at', null).not('alert_text', 'is', null).lte('alert_due_at', stamp).select(CALL_COLUMNS).maybeSingle()
    const call = data as CallRow | null
    if (!call?.alert_text) return 'none'
    const sent = await (deps.text ?? textPerson)(db, { userId: call.user_id, workspaceId: call.workspace_id, body: call.alert_text, kind: 'needs_you' })
    // The same words in their chat with their agent, so "move it to Monday" has something to be about.
    await (deps.note ?? appendHomeMessage)(db, {
      userId: call.user_id,
      workspaceId: call.workspace_id,
      messageId: `customer-call-${call.id}`,
      parts: [{ type: 'text', text: call.alert_text }],
      metadata: { kind: 'customer_call', call_id: call.id, ...(call.booking_id ? { booking_id: call.booking_id } : {}) },
    }).catch((err: unknown) => console.warn(`[customer-call] call=${call.id} not in the chat: ${err instanceof Error ? err.message : String(err)}`))
    if (sent.sent) return 'sent'
    const lasting = ['no_phone', 'opted_out', 'no_line', 'no_seat', 'empty'].includes(sent.reason)
    if (!lasting && now - Date.parse(call.alert_due_at ?? stamp) < ALERT_RETRY_MS) {
      await db.from('customer_call').update({ alerted_at: null }).eq('id', call.id).eq('alerted_at', stamp)
      return 'later'
    }
    const { data: member } = await db.from('member').select('id').eq('workspace_id', call.workspace_id).eq('user_id', call.user_id).maybeSingle<{ id: string }>()
    if (member && call.contact_id) {
      await (deps.notify ?? createNotification)({ workspaceId: call.workspace_id, recipientId: member.id, type: 'lead_new', title: call.outcome === 'booked' ? 'New booking from a call' : 'Someone called', body: call.alert_text.slice(0, 300), targetType: 'contact', targetId: call.contact_id, groupKey: `lead:${call.contact_id}` })
    }
    return 'noticed'
  } catch (err) {
    console.error(`[customer-call] ALERT call=${callId} owner not told: ${err instanceof Error ? err.message : String(err)}`)
    return 'none'
  }
}

/** The cron's pass: texts held for the morning, and calls whose line dropped without a word from us. Never throws. */
export async function customerCallPass(db: SupabaseClient, now: number = Date.now()): Promise<{ told: number; closed: number }> {
  const out = { told: 0, closed: 0 }
  try {
    const { data: due } = await db.from('customer_call').select('id').is('alerted_at', null).not('alert_due_at', 'is', null).lte('alert_due_at', new Date(now).toISOString()).order('alert_due_at').limit(50)
    for (const { id } of (due ?? []) as Array<{ id: string }>) if ((await tellOwner(db, id, now)) === 'sent') out.told++
    const { data: lost } = await db.from('customer_call').select(CALL_COLUMNS).in('state', ['ringing', 'live']).lt('started_at', new Date(now - STALE_CALL_MS).toISOString()).limit(50)
    for (const call of (lost ?? []) as unknown as CallRow[]) {
      try {
        if (call.kind === 'code') {
          await patchCall(db, call.id, { state: 'ended', outcome: 'code', ended_at: new Date(now).toISOString() }, ['ringing', 'live'])
          continue
        }
        const business = { workspaceId: call.workspace_id, ownerUserId: call.user_id }
        const [settings, booking] = await Promise.all([readCallSettings(db, call.workspace_id), bookingSetup(db, business)])
        const turns = Array.isArray(call.turns) ? call.turns : []
        await finishCall(db, { call, setup: { business, settings, booking }, turns, details: { ...EMPTY_DETAILS, ...call.details }, outcome: call.outcome, bookingId: call.booking_id, seconds: turns.length ? Math.ceil((turns.at(-1)!.ms + 5_000) / 1000) : 0 }, { now: () => now })
        out.closed++
      } catch (err) {
        console.error(`[customer-call] ALERT call=${call.id} not closed: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
  } catch (err) {
    console.error('[customer-call] pass failed:', err instanceof Error ? err.message : err)
  }
  return out
}
