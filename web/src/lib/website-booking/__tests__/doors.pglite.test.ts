/** The website's doors on the real booking engine: only the calendar provider, the approval card, Leads and the queue are stand-ins. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadPglite } from '@/lib/ai/jobs/__tests__/pglite-migrations'
import { ANA, busyOf, calendar, KEY, openWorld, resetWorld, SITE, TEAM, type World } from './world'

const m = vi.hoisted(() => ({ world: null as unknown as World, busy: vi.fn(), approve: vi.fn(), leads: vi.fn(), offLeads: vi.fn(), sent: vi.fn() }))
vi.mock('@/lib/admin', () => ({ getServiceClient: () => m.world.client }))
vi.mock('@/lib/availability/busy', () => ({ listCountedEvents: (...a: unknown[]) => m.busy(...a), hasCountedCalendar: async () => true }))
vi.mock('@/lib/integrations/calendar', () => ({ createCalendarEvent: (...a: Parameters<typeof calendar.create>) => calendar.create(...a), deleteCalendarEvent: (...a: Parameters<typeof calendar.remove>) => calendar.remove(...a), updateCalendarEvent: (...a: Parameters<typeof calendar.move>) => calendar.move(...a), getCalendarProvider: async () => 'google' }))
vi.mock('@/lib/safety/approvals', () => ({ createToolApproval: (...a: unknown[]) => m.approve(...a) }))
vi.mock('@/lib/leads/bookings', async (real) => ({ ...(await real<object>()), bookingOnLeads: (...a: unknown[]) => m.leads(...a), bookingOffLeads: (...a: unknown[]) => m.offLeads(...a) }))
vi.mock('@/lib/inngest/client', () => ({ inngest: { send: (...a: unknown[]) => m.sent(...a) } }))
vi.mock('@/lib/meeting-links/bookings', () => ({ bookingMeetingCancelled: async () => false }))
vi.mock('@/lib/customers/contacts', () => ({ upsertCustomerContact: async () => null }))

import { answerDoor, type Door } from '../doors'
import { confirmBooking } from '@/lib/customers/booking'
import { bookMeeting } from '@/lib/time-offers/store'

const NY = 'America/New_York'
const HOUR = 3_600_000
/** 10 in the morning in New York, `n` days from now, plus `h` hours. */
const day = (n: number, h = 0) => {
  const d = new Intl.DateTimeFormat('en-CA', { timeZone: NY }).format(Date.now() + n * 24 * HOUR)
  const guess = Date.parse(`${d}T15:00:00Z`)
  const shown = Number(new Intl.DateTimeFormat('en-US', { timeZone: NY, hour: 'numeric', hourCycle: 'h23' }).format(guess))
  return new Date(guess + (10 - shown + h) * HOUR).toISOString()
}
const order = { lines: [{ what: '7×8 rug, cleaning', quantity: 1, cents: 33600 }, { what: '4×6 rug, cleaning', quantity: 1, cents: 14400 }], subtotal_cents: 48000, tax_cents: 4260, total_cents: 52260 }
const helen = { name: 'Helen Osei', email: 'helen@example.com', phone: '+12125550148', phone_checked: true }
const bookOf = (reference: string, start: string, more: object = {}) => ({ reference, start, came_by: 'web', customer: helen, address: '64 East 94th Street', ...order, ...more })

const engine = !!(await loadPglite())
describe.skipIf(!engine)('the website’s doors', () => {
  const ask = async (door: Door, body: unknown = {}, key: string | null = KEY) => (await answerDoor(m.world.client, door, key, body)) as { http: number; body: Record<string, never> & { status?: string; state?: string; seq?: number; start?: string; until?: string; days?: Array<{ day: string; starts: string[] }> } }
  const rows = async <T,>(sql: string) => (await m.world.db.query<T>(sql)).rows
  const live = () => rows<{ starts_at: Date; state: string; channel: string; guest_email: string }>(`select starts_at, state, channel, guest_email from public.meeting_booking where state in ('requested','booking','confirmed') order by starts_at`)
  const owed = async () => (await rows<{ kind: string }>('select kind from public.website_owner_email order by created_at, kind')).map((r) => r.kind)
  const starts = async () => (await ask('times')).body.days!.flatMap((d) => d.starts)
  const byPhone = async (start: string, cap = 4) => {
    const { randomUUID } = await import('node:crypto')
    const d = Date.parse(start)
    return (await bookMeeting(m.world.client, { id: randomUUID(), workspace_id: TEAM, host_user_id: ANA, host_name: 'F', source: 'customer', channel: 'phone', guest_name: 'Dana Whitlock', kind: 'pickup', title: 'Pickup: Dana', starts_at: start, ends_at: new Date(d + HOUR).toISOString(), state: 'confirmed', video: false, manage_token_hash: `none:${start}` } as never, null, { start: new Date(d - 12 * HOUR).toISOString(), end: new Date(d + 12 * HOUR).toISOString(), cap })).status
  }

  beforeAll(async () => { m.world = (await openWorld())! })
  afterAll(async () => { await m.world?.close() })
  beforeEach(async () => {
    vi.clearAllMocks()
    m.busy.mockImplementation(busyOf(() => m.world))
    m.approve.mockImplementation(async () => ({ ok: true, approvalId: 'e0000000-0000-4000-8000-000000000001' }))
    await resetWorld(m.world)
  })
  afterEach(() => { vi.useRealTimers() })

  it('a wrong key, an old one and none are all told the same', async () => {
    for (const key of [null, `wk_${'x'.repeat(43)}`]) expect(await ask('times', {}, key)).toMatchObject({ http: 401, body: { code: 'KEY' } })
  })

  it('off answers off, but lets a watch look at the times', async () => {
    await resetWorld(m.world, { enabled: false })
    expect((await ask('times')).body.status).toBe('off')
    expect((await ask('book', bookOf('b1', day(3)))).body.status).toBe('off')
    expect((await ask('times', { watch: true })).body.status).toBe('ok')
    await resetWorld(m.world, { disconnected_at: new Date().toISOString() })
    expect((await ask('times', { watch: true })).body.status).toBe('off')
    expect(await live()).toEqual([])
  })

  it('reads the times by the job link’s rules', async () => {
    const { body } = await ask('times')
    expect(body).toMatchObject({ status: 'ok', time_zone: NY, minutes: 60, per_day: 4, notice_minutes: 1080, window_days: 56 })
    const full = body.days!.find((d) => d.starts.includes(day(5)))!
    expect(full.starts).toHaveLength(8)
    expect(full.starts[0]).toBe(day(5, -1))
    expect(full.starts[7]).toBe(day(5, 6))
  })

  it('a calendar that can’t be read is never open', async () => {
    calendar.down = true
    for (const [door, body] of [['times', {}], ['hold', { reference: 'b1', start: day(3) }], ['book', bookOf('b1', day(3))]] as const) expect((await ask(door, body)).body.status).toBe('unavailable')
    expect(await live()).toEqual([])
  })

  it('holds an hour, books it, and answers the same the second time', async () => {
    const start = day(3)
    const held = await ask('hold', { reference: 'b1', start })
    expect(held.body).toMatchObject({ status: 'ok', start })
    expect((await ask('hold', { reference: 'b1', start })).body.until).toBe(held.body.until)
    expect(await starts()).not.toContain(start)
    expect((await ask('hold', { reference: 'b2', start })).body.status).toBe('taken')

    const first = await ask('book', bookOf('b1', start))
    expect(first.body).toMatchObject({ status: 'ok', state: 'booked', start, seq: 1 })
    expect(await ask('book', bookOf('b1', start))).toEqual(first)
    expect((await live()).map((b) => [b.state, b.channel, b.guest_email])).toEqual([['confirmed', 'website', 'helen@example.com']])
    expect(calendar.events).toHaveLength(1)
    expect(await owed()).toEqual(['booked'])
    expect(m.leads).toHaveBeenCalledTimes(1)
    expect(await rows('select * from public.website_change')).toEqual([])
    expect(await rows(`select total_cents, status, source from public.customer_quote`)).toEqual([{ total_cents: 52260, status: 'booked', source: 'web_form' }])
  })

  it('the same book sent twice at the same moment is one booking', async () => {
    const start = day(3)
    const [a, b] = await Promise.all([ask('book', bookOf('b1', start)), ask('book', bookOf('b1', start))])
    expect([a.body.state, b.body.state]).toEqual(['booked', 'booked'])
    expect(await live()).toHaveLength(1)
    expect(calendar.events).toHaveLength(1)
    expect(await owed()).toEqual(['booked'])
  })

  it('a taken hour carries what is open', async () => {
    expect(await byPhone(day(3))).toBe('booked')
    const no = await ask('book', bookOf('b1', day(3)))
    expect(no.body.status).toBe('taken')
    expect(no.body.days!.flatMap((d) => d.starts)).toContain(day(3, 1))
    expect(no.body.days!.flatMap((d) => d.starts)).not.toContain(day(3))
  })

  it('four a day, phone and website together; the fifth hears the day is full', async () => {
    expect(await byPhone(day(3))).toBe('booked')
    expect(await byPhone(day(3, 1))).toBe('booked')
    expect((await ask('book', bookOf('b1', day(3, 2)))).body.state).toBe('booked')
    expect((await ask('hold', { reference: 'b2', start: day(3, 3) })).body.status).toBe('ok')
    expect((await ask('hold', { reference: 'b3', start: day(3, 4) })).body.status).toBe('day_full')
    expect(await byPhone(day(3, 4))).toBe('taken')
    // The held one is the fourth, and still books.
    expect((await ask('book', bookOf('b2', day(3, 3)))).body.state).toBe('booked')
    expect((await starts()).filter((s) => s.slice(0, 10) === day(3).slice(0, 10))).toEqual([])
  })

  it('a hold that ran out holds nothing', async () => {
    await ask('hold', { reference: 'b1', start: day(3) })
    await m.world.db.exec(`update public.host_time_claim set expires_at = now() - interval '1 minute'; update public.website_booking set hold_until = now() - interval '1 minute'`)
    expect((await ask('book', bookOf('b2', day(3)))).body.state).toBe('booked')
    expect((await ask('book', bookOf('b1', day(3)))).body.status).toBe('taken')
  })

  it('moves and cancels, on the calendar too, and an old move never undoes a newer one', async () => {
    await ask('book', bookOf('b1', day(3)))
    const moved = await ask('move', { reference: 'b1', start: day(4), seq: 1 })
    expect(moved.body).toMatchObject({ status: 'ok', state: 'booked', start: day(4) })
    const seq = moved.body.seq!
    expect(seq).toBeGreaterThan(1)
    expect(await starts()).toContain(day(3))
    expect((await ask('move', { reference: 'b1', start: day(5), seq: 1 })).body).toMatchObject({ start: day(4), seq })
    expect((await ask('move', { reference: 'nobody', start: day(5), seq: 0 })).body.status).toBe('unknown')
    const gone = await ask('cancel', { reference: 'b1' })
    expect(gone.body).toMatchObject({ status: 'ok', state: 'cancelled' })
    expect(gone.body.seq).toBeGreaterThan(seq)
    expect(await ask('cancel', { reference: 'b1' })).toEqual(gone)
    expect((await ask('cancel', { reference: 'nobody' })).body).toMatchObject({ status: 'ok', state: 'cancelled' })
    expect(calendar.events).toEqual([])
    expect(await owed()).toEqual(['booked', 'moved', 'cancelled'])
    expect(await rows('select * from public.website_change')).toEqual([])
  })

  it('a move back to where it was, twice in a row, owes an email for each', async () => {
    await ask('book', bookOf('b1', day(3)))
    const there = await ask('move', { reference: 'b1', start: day(4), seq: 1 })
    expect((await ask('move', { reference: 'b1', start: day(3), seq: there.body.seq })).body.start).toBe(day(3))
    expect(await owed()).toEqual(['booked', 'moved', 'moved'])
  })

  it('asks the owner first when they want to be, and hears the yes as a change', async () => {
    await resetWorld(m.world, { book_without_asking: false })
    const start = day(3)
    const first = await ask('book', bookOf('b1', start))
    expect(first.body).toMatchObject({ status: 'ok', state: 'waiting', start })
    expect(m.approve).toHaveBeenCalledTimes(1)
    expect(m.approve.mock.calls[0][1]).toMatchObject({ announce: false, card: { why: expect.stringContaining('on your website') } })
    expect((await ask('book', bookOf('b1', start))).body.state).toBe('waiting')
    expect(m.approve).toHaveBeenCalledTimes(1)
    expect((await ask('move', { reference: 'b1', start: day(4), seq: 1 })).body.status).toBe('unavailable')
    const [{ id }] = await rows<{ id: string }>('select id from public.meeting_booking')
    expect((await confirmBooking(m.world.client, { userId: ANA, workspaceId: TEAM, bookingId: id })).success).toBe(true)
    expect(await rows('select state, tell from public.website_change')).toEqual([{ state: 'booked', tell: true }])
  })

  it('a booking the calendar refuses leaves nothing, and its reference can be asked again', async () => {
    const real = calendar.create
    calendar.create = async () => { throw new Error('refused') }
    expect((await ask('book', bookOf('b1', day(3)))).body.status).toBe('unavailable')
    calendar.create = real
    expect(await live()).toEqual([])
    expect(await starts()).toContain(day(3))
    expect((await ask('book', bookOf('b1', day(3)))).body.state).toBe('booked')
  })

  it('prices: they must add up, and one without a price leaves none', async () => {
    expect((await ask('book', bookOf('b1', day(3), { total_cents: 99 }))).http).toBe(400)
    expect((await ask('book', bookOf('b1', day(3), { lines: [{ what: 'Fringe repair', quantity: 1, cents: null }], subtotal_cents: null, tax_cents: null }))).http).toBe(400)
    expect((await ask('book', bookOf('b1', day(3), { lines: [{ what: 'Fringe repair', quantity: 1, cents: null }], subtotal_cents: null, tax_cents: null, total_cents: null }))).body.state).toBe('booked')
    expect(await rows('select total_cents from public.customer_quote')).toEqual([{ total_cents: null }])
  })

  it('practice: before it is on, nobody’s contact, quote, lead or email', async () => {
    await resetWorld(m.world, { enabled: false, practice: { reference: 'practice-1', until: new Date(Date.now() + HOUR).toISOString() } })
    expect((await ask('book', bookOf('b1', day(3)))).body.status).toBe('off')
    expect((await ask('hold', { reference: 'practice-1', start: day(3) })).body.status).toBe('ok')
    expect((await ask('book', bookOf('practice-1', day(3)))).body.state).toBe('booked')
    expect((await ask('move', { reference: 'practice-1', start: day(4), seq: 1 })).body.start).toBe(day(4))
    expect((await ask('cancel', { reference: 'practice-1' })).body.state).toBe('cancelled')
    expect([await owed(), await rows('select 1 from public.customer_quote'), calendar.events, m.leads.mock.calls]).toEqual([[], [], [], []])
  })

  it('120 reads a minute and 60 writes an hour', async () => {
    await m.world.db.exec(`insert into public.website_request (connection_id, kind, calls) values ('${SITE}', 'read', 120), ('${SITE}', 'write', 60)`)
    expect((await ask('times')).http).toBe(429)
    expect((await ask('release', { reference: 'b1' })).http).toBe(429)
  })

  it('times held never use up the room a booking or a cancel needs', async () => {
    await m.world.db.exec(`insert into public.website_request (connection_id, kind, calls) values ('${SITE}', 'hold', 40), ('${SITE}', 'write', 40)`)
    expect((await ask('hold', { reference: 'h1', start: day(3) })).http).toBe(429)
    expect((await ask('book', bookOf('b1', day(3)))).body.state).toBe('booked')
    expect((await ask('cancel', { reference: 'b1' })).body.state).toBe('cancelled')
  })

  it('a repeat while the owner is being asked is still a request, and one nobody asked about is asked again', async () => {
    await resetWorld(m.world, { book_without_asking: false })
    let second: Awaited<ReturnType<typeof ask>> | null = null
    m.approve.mockImplementation(async () => {
      if (!second) second = await ask('book', bookOf('b1', day(3)))
      return { ok: true, approvalId: 'e0000000-0000-4000-8000-000000000001' }
    })
    expect((await ask('book', bookOf('b1', day(3)))).body.state).toBe('waiting')
    expect(second!.body.state).toBe('waiting')
    const states = async () => (await live()).map((b) => b.state)
    expect([await states(), calendar.events]).toEqual([['requested'], []])
    await m.world.db.exec(`update public.meeting_booking set approval_id = null, created_at = now() - interval '5 minutes'`)
    expect((await ask('book', bookOf('b1', day(3)))).body.state).toBe('waiting')
    expect(m.approve).toHaveBeenCalledTimes(2)
    expect([await states(), calendar.events]).toEqual([['requested'], []])
  })

  it('the copy script’s word counts only before the first turn-on, and only for what is ahead', async () => {
    calendar.add(day(3), day(3, 1), 'Dentist')
    const copied = (ref: string, start: string) => ask('book', bookOf(ref, start, { copied: true }))
    await resetWorld(m.world, { enabled_at: new Date().toISOString() })
    calendar.add(day(3), day(3, 1), 'Dentist')
    expect((await copied('b1', day(3))).body.status).toBe('taken')
    await resetWorld(m.world, { enabled: false, enabled_at: new Date().toISOString() })
    expect((await copied('b1', day(3))).body.status).toBe('off')
    await resetWorld(m.world, { enabled: false, enabled_at: null })
    expect((await copied('b1', day(-3))).body.status).toBe('taken')
    expect((await copied('b2', day(3))).body.state).toBe('booked')
  })

  it('a booking holds no second hour', async () => {
    await ask('book', bookOf('b1', day(3)))
    expect((await ask('hold', { reference: 'b1', start: day(4) })).body.status).toBe('taken')
    expect((await ask('hold', { reference: 'b1', start: day(3) })).body.status).not.toBe('unavailable')
  })

  it('a line break in a name is a space', async () => {
    await ask('book', bookOf('b1', day(3), { customer: { name: 'Helen\nOsei', email: 'helen@example.com', phone: '+12125550148', phone_checked: true } }))
    expect(await rows('select guest_name from public.meeting_booking')).toEqual([{ guest_name: 'Helen Osei' }])
  })

  it('the clocks change on March 14, 2027: nine is nine on both sides', async () => {
    vi.useFakeTimers({ now: Date.parse('2027-03-10T15:00:00Z'), toFake: ['Date'] })
    const days = (await ask('times')).body.days!
    expect(days.find((d) => d.day === '2027-03-13')!.starts[0]).toBe('2027-03-13T14:00:00.000Z')
    expect(days.find((d) => d.day === '2027-03-14')!.starts).toEqual([13, 14, 15, 16, 17, 18, 19, 20].map((h) => `2027-03-14T${h}:00:00.000Z`))
    expect((await ask('book', bookOf('b1', '2027-03-14T13:00:00.000Z'))).body).toMatchObject({ state: 'booked', end: '2027-03-14T14:00:00.000Z' })
  })

  it('a pickup across midnight UTC counts on its own local day', async () => {
    vi.useFakeTimers({ now: Date.parse('2027-01-10T15:00:00Z'), toFake: ['Date'] })
    // Ten to six in Los Angeles: the last hours are the next day in UTC.
    await m.world.db.exec(`update public.booking_link set time_zone = 'America/Los_Angeles', weekly_hours = (select jsonb_agg('[{"start":"14:00","end":"18:00"}]'::jsonb) from generate_series(1,7)), daily_cap = 2; update public.business_profile set time_zone = 'America/Los_Angeles'`)
    expect((await ask('book', bookOf('b1', '2027-01-14T23:00:00.000Z'))).body.state).toBe('booked')
    expect((await ask('book', bookOf('b2', '2027-01-15T01:00:00.000Z'))).body.state).toBe('booked')
    expect((await ask('book', bookOf('b3', '2027-01-15T00:00:00.000Z'))).body.status).toBe('day_full')
    expect((await ask('book', bookOf('b4', '2027-01-15T22:00:00.000Z'))).body.state).toBe('booked')
    await m.world.db.exec(`update public.business_profile set time_zone = '${NY}'`)
  })
})
