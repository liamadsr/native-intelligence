/** The passes between a website and the calendar here, on the real booking engine against a website that keeps the contract. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadPglite } from '@/lib/ai/jobs/__tests__/pglite-migrations'
import { FakeSite } from './fake-site'
import { ANA, busyOf, calendar, KEY, openWorld, resetWorld, SITE, TEAM, type World } from './world'

const m = vi.hoisted(() => ({ world: null as unknown as World, arrive: vi.fn(), leads: vi.fn(), offLeads: vi.fn(), sent: vi.fn(), approve: vi.fn() }))
vi.mock('@/lib/admin', () => ({ getServiceClient: () => m.world.client }))
vi.mock('@/lib/availability/busy', () => ({ listCountedEvents: (user: string, o: { timeMin: string; timeMax: string }) => busyOf(() => m.world)(user, o), hasCountedCalendar: async () => true }))
vi.mock('@/lib/integrations/calendar', () => ({ createCalendarEvent: (...a: Parameters<typeof calendar.create>) => calendar.create(...a), deleteCalendarEvent: (...a: Parameters<typeof calendar.remove>) => calendar.remove(...a), updateCalendarEvent: (...a: Parameters<typeof calendar.move>) => calendar.move(...a), getCalendarProvider: async () => 'google' }))
vi.mock('@/lib/safety/approvals', () => ({ createToolApproval: (...a: unknown[]) => m.approve(...a) }))
vi.mock('@/lib/leads/bookings', async (real) => ({ ...(await real<object>()), bookingOnLeads: (...a: unknown[]) => m.leads(...a), bookingOffLeads: (...a: unknown[]) => m.offLeads(...a) }))
vi.mock('@/lib/leads/door', () => ({ arriveAtDoor: (...a: unknown[]) => m.arrive(...a), cancelLeadBooking: vi.fn() }))
vi.mock('@/lib/inngest/client', () => ({ inngest: { send: (...a: unknown[]) => m.sent(...a) } }))
vi.mock('@/lib/meeting-links/bookings', () => ({ bookingMeetingCancelled: async () => false }))
vi.mock('@/lib/crypto/credentials', () => ({ decryptCredential: (s: string) => s, encryptCredential: (s: string) => s }))

import { ownerCancelBooking, ownerMoveBooking } from '@/lib/customers/booking-changes'
import { bookMeeting } from '@/lib/time-offers/store'
import { answerDoor, type Door } from '../doors'
import { syncConnection } from '../sync'

const NY = 'America/New_York'
const HOUR = 3_600_000
const MIN = 60_000
const local = (iso: string) => new Intl.DateTimeFormat('sv-SE', { timeZone: NY, dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso)).replace(' ', 'T')
const day = (n: number, h = 0) => {
  const guess = Date.parse(`${new Intl.DateTimeFormat('en-CA', { timeZone: NY }).format(Date.now() + n * 24 * HOUR)}T15:00:00Z`)
  return new Date(guess + (10 - Number(local(new Date(guess).toISOString()).slice(11, 13)) + h) * HOUR).toISOString()
}
const person = (name: string, more: object = {}) => ({ name, email: `${name.split(' ')[0].toLowerCase()}@example.com`, phone: { Joel: '+12125550149', Carla: '+12125550150' }[name.split(' ')[0]] ?? '+12125550148', phone_checked: true, ...more })
const bookOf = (reference: string, start: string, name = 'Helen Osei', more: object = {}) => ({ reference, start, came_by: 'web', customer: person(name), address: '64 East 94th Street', lines: [{ what: '7×8 rug, cleaning', quantity: 1, cents: 33600 }], subtotal_cents: 33600, tax_cents: 2982, total_cents: 36582, ...more })

const engine = !!(await loadPglite())
describe.skipIf(!engine)('a website and the calendar, kept in step', () => {
  const site = new FakeSite()
  const send = vi.fn()
  let clock = 0
  const now = () => Date.now() + clock
  const pass = (minutes = 0) => { clock += minutes * MIN; return syncConnection(m.world.client, SITE, { now, fetchImpl: site.fetch, lookup: async () => [{ address: '93.184.216.34' }], secretOf: (s) => s, send, addressOf: async () => 'ana@example.com' }) }
  const ask = async (door: Door, body: unknown) => (await answerDoor(m.world.client, door, KEY, body, { now })).body as Record<string, never> & { state: string; seq: number; status: string }
  /** The site books through us and keeps what we answered. */
  const throughUs = async (reference: string, start: string, name?: string, more?: object) => {
    const b = bookOf(reference, start, name, more)
    const a = await ask('book', b)
    site.alone(b, { pending: false, seq: a.seq })
    return a
  }
  const rows = async <T,>(sql: string) => (await m.world.db.query<T>(sql)).rows
  const idOf = async (ref: string) => (await rows<{ booking_id: string }>(`select booking_id from public.website_booking where reference = '${ref}'`))[0].booking_id
  const liveAt = async () => (await rows<{ starts_at: Date; guest_name: string }>(`select starts_at, guest_name from public.meeting_booking where state = 'confirmed' order by starts_at`)).map((r) => [r.guest_name, r.starts_at.toISOString()])
  const events = async (ref: string) => (await rows<{ what: string }>(`select e.what from public.website_booking_event e join public.website_booking b on b.id = e.website_booking_id where b.reference = '${ref}' order by e.created_at_order`.replace('e.created_at_order', 'e.at, e.what'))).map((r) => r.what)
  const subjects = () => send.mock.calls.map((c) => c[0].subject as string)
  const move = async (ref: string, to: string) => ownerMoveBooking(m.world.client, { userId: ANA, workspaceId: TEAM, bookingId: await idOf(ref), start: local(to), tellCustomer: true })
  const byPhone = async (start: string, name = 'Dana Whitlock') => bookMeeting(m.world.client, { id: crypto.randomUUID(), workspace_id: TEAM, host_user_id: ANA, host_name: 'F', source: 'customer', channel: 'phone', guest_name: name, kind: 'pickup', title: name, starts_at: start, ends_at: new Date(Date.parse(start) + HOUR).toISOString(), state: 'confirmed', video: false, manage_token_hash: `none:${name}` } as never)

  beforeAll(async () => { m.world = (await openWorld())! })
  afterAll(async () => { await m.world?.close() })
  beforeEach(async () => {
    vi.clearAllMocks()
    send.mockResolvedValue({ data: { id: 'x' }, error: null, headers: null })
    m.arrive.mockResolvedValue(null)
    site.reset()
    clock = 0
    site.now = now
    await resetWorld(m.world)
  })

  it('NI away mid-booking, then back: one confirmed with its email, one on Leads with both names', async () => {
    await byPhone(day(3))
    site.alone(bookOf('free', day(4)))
    site.alone(bookOf('taken', day(3), 'Joel Amari'))
    expect(await pass(2)).toBe('done')
    expect(await liveAt()).toEqual([['Dana Whitlock', day(3)], ['Helen Osei', day(4)]])
    expect(m.arrive).toHaveBeenCalledTimes(1)
    expect(m.arrive.mock.calls[0][1]).toMatchObject({ person: { name: 'Joel Amari' }, request: expect.stringContaining('Dana Whitlock') })
    // The free one hears it is booked; the other hears nothing until the owner chooses.
    await pass(2)
    expect(site.emails.map((e) => [e.reference, e.what])).toEqual([['free', 'booked']])
    expect(site.rows.get('taken')).toMatchObject({ pending: true, start: day(3) })
    // One email to the owner, about the clash; the website already emailed about the other.
    await pass(5)
    expect(subjects()).toEqual([expect.stringMatching(/^Two pickups at one time, /)])
    expect(send.mock.calls[0][0].text).toContain('Dana and Joel both have')
    expect(await rows(`select clash->'with'->>'name' as other, clash->>'offer' as offer, state from public.website_booking where reference = 'taken'`)).toEqual([{ other: 'Dana Whitlock', offer: new Date(day(3, 1)).toISOString(), state: 'clash' }])
    expect(await events('free')).toEqual(expect.arrayContaining(['booked', 'confirmed', 'emailed_booked']))
  })

  it('a booking through a door: one email, reply to the customer, in one conversation with its move and cancel', async () => {
    await throughUs('b1', day(3))
    await pass()
    await pass(5)
    expect(send).toHaveBeenCalledTimes(1)
    const first = send.mock.calls[0]
    expect(first[0]).toMatchObject({ to: 'ana@example.com', replyTo: 'helen@example.com', subject: expect.stringMatching(/^Helen Osei booked a rug pickup, \w+ at 10 AM$/), headers: { References: '<booking.b1@fernhill.example>' } })
    expect(first[0].text).toContain('(212) 555-0148, checked by text')
    expect(first[0].text).toContain('Total: $365.82')
    const { seq } = (await rows<{ seq: number }>(`select seq from public.website_booking`))[0]
    await ask('move', { reference: 'b1', start: day(4), seq })
    await ask('cancel', { reference: 'b1' })
    await pass(5)
    expect(subjects().slice(1)).toEqual([`Re: ${first[0].subject}`, `Re: ${first[0].subject}`])
    expect(new Set(send.mock.calls.map((c) => c[1].idempotencyKey)).size).toBe(3)
  })

  it('a phone nobody checked is said in the first line', async () => {
    await throughUs('b1', day(3), 'Helen Osei', { customer: person('Helen Osei', { phone_checked: false }) })
    await pass()
    expect(send.mock.calls[0][0].text.split('\n\n')[1]).toMatch(/^Helen’s phone number wasn’t checked\./)
  })

  it('a send that fails is tried again, and never sent twice', async () => {
    await throughUs('b1', day(3))
    send.mockResolvedValueOnce({ data: null, error: { message: 'no' }, headers: null })
    await pass()
    await pass(5)
    await pass(5)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('the switch turns off bookings, moves and cancels, not a clash or an outage', async () => {
    await m.world.db.exec('update public.website_connection set email_owner = false')
    await throughUs('b1', day(3))
    await pass()
    expect(send).not.toHaveBeenCalled()
    site.alone(bookOf('b2', day(3), 'Joel Amari'))
    await pass(5)
    expect(subjects()).toEqual([expect.stringMatching(/^Two pickups at one time/)])
  })

  it('the owner moves one: the website emails once, we say so only after, and the owner gets nothing', async () => {
    await throughUs('b1', day(3))
    await pass()
    send.mockClear()
    expect((await move('b1', day(4))).success).toBe(true)
    expect(m.sent).toHaveBeenCalledWith(expect.objectContaining({ name: 'website-booking/sync' }))
    site.mailDown = true
    await pass(5)
    expect(await events('b1')).not.toContain('emailed_moved')
    site.mailDown = false
    await pass(5)
    await pass(5)
    expect(site.emails.map((e) => e.what)).toEqual(['moved'])
    expect(await events('b1')).toContain('emailed_moved')
    expect(send).not.toHaveBeenCalled()
  })

  it('the owner calls one off: one email from the website', async () => {
    await throughUs('b1', day(3))
    await ownerCancelBooking(m.world.client, { userId: ANA, workspaceId: TEAM, bookingId: await idOf('b1'), tellCustomer: true })
    await pass(5)
    await pass(5)
    expect(site.emails.map((e) => e.what)).toEqual(['cancelled'])
    expect(calendar.events).toEqual([])
  })

  it('both move it at once: what stands here wins, one email', async () => {
    await throughUs('b1', day(3))
    // Out of reach: the owner moves it here, the customer moves it there.
    await move('b1', day(4))
    const row = site.rows.get('b1')!
    Object.assign(row, { pending: true, start: day(5) })
    await pass(5)
    await pass(5)
    expect(await liveAt()).toEqual([['Helen Osei', day(4)]])
    expect(site.rows.get('b1')).toMatchObject({ start: day(4), pending: false })
    expect(site.emails).toHaveLength(1)
  })

  it('moved on the website alone: the new hour if it is free, else both keep what they have', async () => {
    await throughUs('b1', day(3))
    await pass()
    Object.assign(site.rows.get('b1')!, { pending: true, start: day(5) })
    await pass(5)
    await pass(5)
    expect(await liveAt()).toEqual([['Helen Osei', day(5)]])
    await byPhone(day(6))
    Object.assign(site.rows.get('b1')!, { pending: true, start: day(6) })
    send.mockClear()
    await pass(5)
    expect(await liveAt()).toEqual([['Helen Osei', day(5)], ['Dana Whitlock', day(6)]])
    expect(subjects()).toEqual([expect.stringMatching(/^Two pickups/)])
  })

  it('cancelled on the website alone: off the calendar, and no second email to anyone', async () => {
    await throughUs('b1', day(3))
    await pass()
    send.mockClear()
    Object.assign(site.rows.get('b1')!, { pending: true, state: 'cancelled' })
    site.alone(bookOf('never-heard', day(4)), { state: 'cancelled' })
    await pass(5)
    await pass(5)
    expect(await liveAt()).toEqual([])
    expect([site.emails, send.mock.calls]).toEqual([[], []])
    expect([...site.rows.values()].map((r) => r.pending)).toEqual([false, false])
  })

  it('our answer was lost: booked all along, one email each', async () => {
    await ask('book', bookOf('b1', day(3)))
    site.alone(bookOf('b1', day(3)))
    await pass(1)
    await pass(5)
    expect(await liveAt()).toHaveLength(1)
    expect(site.emails.map((e) => e.what)).toEqual(['booked'])
    // The website, unheard, has emailed the owner itself.
    expect(send).not.toHaveBeenCalled()
  })

  it('our answer to a cancel was lost: settled, and nobody is emailed again', async () => {
    await throughUs('b1', day(3))
    await pass()
    send.mockClear()
    await ask('cancel', { reference: 'b1' })
    Object.assign(site.rows.get('b1')!, { pending: true, state: 'cancelled' })
    await pass(5)
    await pass(5)
    expect(site.rows.get('b1')!.pending).toBe(false)
    expect([site.emails, send.mock.calls]).toEqual([[], []])
  })

  it('our answer was lost, and then they moved it on the website: the move counts', async () => {
    await ask('book', bookOf('b1', day(3)))
    clock += 10 * MIN
    site.alone(bookOf('b1', day(4)))
    await pass(1)
    await pass(5)
    expect(await liveAt()).toEqual([['Helen Osei', day(4)]])
    expect(site.rows.get('b1')!.pending).toBe(false)
  })

  it('a cancel they made before they heard of the owner’s move stands', async () => {
    await throughUs('b1', day(3))
    await pass()
    Object.assign(site.rows.get('b1')!, { pending: true, state: 'cancelled', taken_at: new Date(now()).toISOString() })
    clock += MIN
    await move('b1', day(4))
    await pass(5)
    await pass(5)
    expect([await liveAt(), site.emails]).toEqual([[], []])
  })

  it('something the website did before our last word never undoes it', async () => {
    await throughUs('b1', day(3))
    const { seq } = (await rows<{ seq: number }>('select seq from public.website_booking'))[0]
    await ask('move', { reference: 'b1', start: day(4), seq })
    Object.assign(site.rows.get('b1')!, { pending: true, start: day(5), seq: 0, taken_at: new Date(Date.now() - 10 * MIN).toISOString() })
    await pass(5)
    expect(await liveAt()).toEqual([['Helen Osei', day(4)]])
  })

  it('a calendar that can’t be read settles nothing: it waits for the next pass', async () => {
    site.alone(bookOf('b1', day(3)))
    calendar.down = true
    // However long it takes, nobody is told that it was cancelled.
    await pass(); await pass(5); await pass(5)
    expect([await liveAt(), m.arrive.mock.calls, site.emails]).toEqual([[], [], []])
    calendar.down = false
    await pass(5)
    expect(await liveAt()).toHaveLength(1)
    expect(site.emails.map((e) => e.what)).toEqual(['booked'])
  })

  it('three misses: one email that it stopped, one that it is back', async () => {
    await throughUs('b1', day(3))
    await pass()
    send.mockClear()
    site.down = true
    await pass(5); await pass(1); await pass(5)
    expect(send).not.toHaveBeenCalled()
    await pass(5); await pass(5); await pass(5)
    expect(subjects()).toEqual(['Your website can’t reach your calendar'])
    site.down = false
    site.alone(bookOf('b2', day(4), 'Carla Reyes'))
    await pass(5); await pass(5)
    expect(subjects()).toEqual(['Your website can’t reach your calendar', 'Your website is back'])
    expect(send.mock.calls[1][0].text).toContain('One booking made meanwhile is on your calendar.')
  })

  it('given up after a day, and never said to be emailed', async () => {
    await throughUs('b1', day(3))
    await pass()
    await move('b1', day(4))
    site.mailDown = true
    await pass(5)
    await pass(25 * 60)
    site.mailDown = false
    await pass(5)
    expect(await rows('select gave_up_at is not null as over, emailed_at from public.website_change')).toEqual([{ over: true, emailed_at: null }])
    expect(await events('b1')).not.toContain('emailed_moved')
  })

  it('a move the calendar refused once is asked again, and never taken back', async () => {
    const { seq } = await throughUs('b1', day(3))
    await pass()
    Object.assign(site.rows.get('b1')!, { pending: true, start: day(5), seq, taken_at: new Date(now()).toISOString() })
    const real = calendar.move
    calendar.move = async () => { throw new Error('503') }
    await pass(); await pass(5)
    expect([await liveAt(), site.emails]).toEqual([[['Helen Osei', day(3)]], []])
    calendar.move = real
    await pass(5)
    expect([await liveAt(), site.rows.get('b1')!.start, site.emails.map((e) => e.what)]).toEqual([[['Helen Osei', day(5)]], day(5), ['booked']])
  })

  it('the owner moves it and back, and the website’s answer to the first was lost: both end at the same time', async () => {
    await throughUs('b1', day(3))
    await pass()
    await move('b1', day(4))
    const real = site.fetch
    site.fetch = (async (url: string, init: RequestInit) => {
      const answer = await (real as unknown as (u: string, i: RequestInit) => Promise<Response>)(url, init)
      if (String(url).endsWith('changed')) throw new TypeError('timeout')
      return answer
    }) as never
    await pass(5)
    expect(site.rows.get('b1')!.start).toBe(day(4))
    site.fetch = real
    await move('b1', day(3))
    await pass(5)
    expect([await liveAt(), site.rows.get('b1')!.start]).toEqual([[['Helen Osei', day(3)]], day(3)])
    expect(await rows('select 1 from public.website_change where delivered_at is null')).toEqual([])
  })

  it('it took the owner’s move but its email failed: moved back, both end at the same time; not moved, the email is tried again', async () => {
    for (const ref of ['b1', 'b2']) await throughUs(ref, day(ref === 'b1' ? 3 : 6))
    await pass()
    await move('b1', day(4)); await move('b2', day(7))
    site.mailDown = true
    await pass(5)
    site.mailDown = false
    await move('b1', day(3))
    await pass(5)
    expect([site.rows.get('b1')!.start, site.rows.get('b2')!.start]).toEqual([day(3), day(7)])
    expect(site.emails.map((e) => [e.reference, e.what]).sort()).toEqual([['b1', 'moved'], ['b2', 'moved']])
    expect(await events('b2')).toContain('emailed_moved')
  })

  it('a request the owner must answer is emailed with the switch off', async () => {
    await m.world.db.exec('update public.website_connection set email_owner = false, book_without_asking = false')
    m.approve.mockResolvedValue({ ok: true, approvalId: 'e0000000-0000-4000-8000-000000000001' })
    expect((await throughUs('b1', day(3))).state).toBe('waiting')
    await pass(); await pass(5)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('watch: it looks, and changes nothing', async () => {
    site.mode = 'watch'
    site.alone(bookOf('b1', day(3)))
    expect(await pass()).toBe('watching')
    expect([await liveAt(), send.mock.calls]).toEqual([[], []])
  })
})
