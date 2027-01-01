/**
 * One call, one text. A booking made on a call reaches Leads on its own path
 * (confirmBooking), and Leads texts the owner about bookings and new leads
 * too: whatever came of the call, the owner's phone buzzes once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('@/lib/inngest/client', () => ({ inngest: { send: vi.fn(async () => ({ ids: [] })), createFunction: vi.fn() } }))
vi.mock('@/lib/flows/emit-contact-created', () => ({ notifyContactCreated: vi.fn(async () => false) }))
import { bookingOnLeads, jobBookingLead } from '@/lib/leads/bookings'
import { leadNudgePass } from '@/lib/leads/notify'
import { ANA, contact, lead, leadsDb, WS, type Tables } from '@/lib/leads/__tests__/fixtures'
import { getBooking } from '@/lib/customers/store'
import { finishCall, tellOwner } from '../after'
import { EMPTY_DETAILS, type CallDetails, type CallOutcome } from '../types'
import { ADDRESS, OPEN, RUGS, SETTINGS, TZ, callRow } from './fixtures'

const PHONE = '+12125550147'
const BOOKING = 'b0000000-0000-4000-8000-000000000001'
/** The call is over at 10 in the morning in New York, five minutes after it began. */
const STARTED = Date.parse('2026-12-30T14:55:00Z')
const ENDED = STARTED + 5 * 60_000
const dana: CallDetails = { ...EMPTY_DETAILS, name: 'Dana Whitlock', address: ADDRESS, items: RUGS as never, total_cents: 69_000, fee_cents: 0, start: OPEN[0].start, end: OPEN[0].end, time_zone: TZ }
const booking = (startsAt = OPEN[0].start) => ({
  id: BOOKING, workspace_id: WS, host_user_id: ANA, source: 'customer', channel: 'phone', link_id: null, quote_id: null, contact_id: 'c-dana', guest_id: null, kind: 'pickup', title: 'Pickup', starts_at: startsAt, ends_at: OPEN[0].end,
  guest_name: 'Dana Whitlock', guest_phone: PHONE, address: ADDRESS, guest_note: null, state: 'confirmed', approval_id: null, calendar_event_id: 'e-1', calendar_account_id: null, customer_confirmed_at: null, created_at: new Date(STARTED).toISOString(),
})

function world(over: { tables?: Tables; settings?: Partial<typeof SETTINGS> } = {}) {
  const call = callRow({ workspace_id: WS, user_id: ANA, caller_phone: PHONE, started_at: new Date(STARTED).toISOString() })
  const { db, tables } = leadsDb({ contact: [contact({ phone: PHONE, relationship_type: 'lead' })], customer_call: [call as never], meeting_booking: [], notification: [], ...over.tables })
  const texts: string[] = []
  const text = vi.fn(async (_db: unknown, m: { body: string }) => (texts.push(m.body), { sent: true as const, sid: 'SM1' }))
  const end = (outcome: CallOutcome | null, details: CallDetails, bookingId: string | null = null) =>
    finishCall(
      db,
      { call, setup: { business: { workspaceId: WS, ownerUserId: ANA }, settings: { ...SETTINGS, ...over.settings }, booking: { timeZone: TZ, rules: { bookingKind: 'pickup' } } as never }, turns: [{ who: 'caller', text: 'Hi', ms: 0 }], details, outcome, bookingId, seconds: 300 },
      { now: () => ENDED, tell: (d, id) => tellOwner(d, id, ENDED, { text: text as never, note: vi.fn(async () => {}) as never, notify: vi.fn() as never }) },
    )
  /** Every pass Leads makes over the next hours. */
  const leadsPass = async () => {
    for (const hours of [0, 1, 4]) {
      await leadNudgePass(db, { now: new Date(ENDED + hours * 3_600_000), timeZone: async () => TZ, dealsOf: (async () => ({ deals: new Map(), pipelines: [] })) as never, notify: vi.fn(async () => ({ id: 'n' })) as never, texts: { text: text as never, away: async () => false, settled: true } })
    }
  }
  return { db, tables, texts, end, leadsPass }
}

beforeEach(() => void vi.useFakeTimers({ now: ENDED, toFake: ['Date'] }))
afterEach(() => void vi.useRealTimers())

describe('the owner hears once', () => {
  it('about a booking, which sits under Booked as a call’s', async () => {
    const w = world({ tables: { meeting_booking: [booking()] } })
    await bookingOnLeads(w.db, jobBookingLead((await getBooking(w.db, WS, BOOKING))!))
    await w.end('booked', dana, BOOKING)
    await w.leadsPass()
    expect(w.texts).toHaveLength(1)
    expect(w.texts[0]).toContain('New pickup booked. Dana Whitlock')
    expect(w.tables.lead).toHaveLength(1)
    expect(w.tables.lead[0]).toMatchObject({ source: 'phone', turn: 'theirs', booked_for: OPEN[0].start })
    expect(w.tables.contact_interaction.map((i) => i.title)).toEqual(['Booked on a call'])
  })

  it('about a booking Leads could not take when it was made', async () => {
    const w = world({ tables: { meeting_booking: [booking()] } })
    await w.end('booked', dana, BOOKING)
    await w.leadsPass()
    expect(w.texts).toHaveLength(1)
    expect(w.tables.lead[0]).toMatchObject({ turn: 'theirs', booked_for: OPEN[0].start })
  })

  it('about a moved booking, and Leads has the new time', async () => {
    const w = world({ tables: { meeting_booking: [booking(OPEN[2].start)], lead: [lead({ turn: 'theirs', waiting_since: null, booked_for: OPEN[0].start, texted_at: '2026-12-28T16:00:00.000Z', notified_at: '2026-12-28T16:00:00.000Z' })] } })
    await w.end('changed', { ...dana, start: OPEN[2].start, end: OPEN[2].end }, BOOKING)
    await w.leadsPass()
    expect(w.texts).toHaveLength(1)
    expect(w.texts[0]).toContain('moved their pickup')
    expect(w.tables.lead[0]).toMatchObject({ turn: 'theirs', booked_for: OPEN[2].start })
  })

  it('about a booking with something for them in it: it is their turn, still booked', async () => {
    const w = world({ tables: { meeting_booking: [booking()] } })
    await bookingOnLeads(w.db, jobBookingLead((await getBooking(w.db, WS, BOOKING))!))
    await w.end('booked', { ...dana, message: 'The last rug came back torn' }, BOOKING)
    await w.leadsPass()
    expect(w.texts).toHaveLength(1)
    expect(w.texts[0]).toContain('torn')
    expect(w.tables.lead[0]).toMatchObject({ turn: 'yours', booked_for: OPEN[0].start })
  })

  it('about someone who left a job for them', async () => {
    const w = world()
    await w.end('left', { ...dana, start: null, end: null, wait: 'too_far' })
    await w.leadsPass()
    expect(w.texts).toHaveLength(1)
    expect(w.tables.lead[0]).toMatchObject({ source: 'phone', turn: 'yours' })
  })

  it('about someone already waiting who calls', async () => {
    const w = world({ tables: { lead: [lead({ source: 'form', texted_at: '2026-12-28T16:00:00.000Z', notified_at: '2026-12-28T16:00:00.000Z' })] } })
    await w.end('message', { ...dana, message: 'Wants a call back' })
    await w.leadsPass()
    expect(w.texts).toHaveLength(1)
  })
})

describe('a call not worth a text', () => {
  it('a hang-up is on Leads, and nobody is texted', async () => {
    const w = world()
    await w.end('hung_up', EMPTY_DETAILS)
    await w.leadsPass()
    expect(w.tables.lead).toHaveLength(1)
    expect(w.texts).toHaveLength(0)
  })

  it('stays quiet when the owner turned the call texts off', async () => {
    const w = world({ settings: { text_needs: false, text_booked: false } })
    await w.end('left', dana)
    await w.leadsPass()
    expect(w.texts).toHaveLength(0)
  })

  it('does not swallow the text an earlier request still has coming', async () => {
    const w = world({ tables: { lead: [lead({ source: 'form', request: 'Two rugs', last_contact_at: '2026-12-30T04:00:00.000Z', waiting_since: '2026-12-30T04:00:00.000Z' })] } })
    await w.end('hung_up', EMPTY_DETAILS)
    await w.leadsPass()
    expect(w.texts).toHaveLength(1)
  })
})
