/** Connecting a website, and what the owner does with its bookings, on the real booking engine against a website that keeps the contract. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadPglite } from '@/lib/ai/jobs/__tests__/pglite-migrations'
import { FakeSite } from './fake-site'
import { ANA, busyOf, calendar, KEY, openWorld, resetWorld, SECRET, SITE, TEAM, type World } from './world'

const m = vi.hoisted(() => ({ world: null as unknown as World, arrive: vi.fn(), leads: vi.fn(), offLeads: vi.fn(), sent: vi.fn(), approve: vi.fn(), lead: null as unknown }))
vi.mock('@/lib/admin', () => ({ getServiceClient: () => m.world.client }))
vi.mock('@/lib/availability/busy', () => ({ listCountedEvents: (user: string, o: { timeMin: string; timeMax: string }) => busyOf(() => m.world)(user, o), hasCountedCalendar: async () => true }))
vi.mock('@/lib/integrations/calendar', () => ({ createCalendarEvent: (...a: Parameters<typeof calendar.create>) => calendar.create(...a), deleteCalendarEvent: (...a: Parameters<typeof calendar.remove>) => calendar.remove(...a), updateCalendarEvent: (...a: Parameters<typeof calendar.move>) => calendar.move(...a), getCalendarProvider: async () => 'google' }))
vi.mock('@/lib/safety/approvals', () => ({ createToolApproval: (...a: unknown[]) => m.approve(...a) }))
vi.mock('@/lib/leads/bookings', async (real) => ({ ...(await real<object>()), bookingOnLeads: (...a: unknown[]) => m.leads(...a), bookingOffLeads: (...a: unknown[]) => m.offLeads(...a) }))
vi.mock('@/lib/leads/door', () => ({ arriveAtDoor: (...a: unknown[]) => m.arrive(...a), cancelLeadBooking: vi.fn() }))
vi.mock('@/lib/inngest/client', () => ({ inngest: { send: (...a: unknown[]) => m.sent(...a) } }))
vi.mock('@/lib/meeting-links/bookings', () => ({ bookingMeetingCancelled: async () => false }))
vi.mock('@/lib/leads/store', async (real) => ({ ...(await real<object>()), leadOfContact: async () => m.lead }))
vi.mock('@/lib/crypto/credentials', () => ({ decryptCredential: (s: string) => s, encryptCredential: (s: string) => s }))

import { bookMeeting } from '@/lib/time-offers/store'
import { answerDoor, type Door } from '../doors'
import { readWebsitePage } from '../page'
import { callItOff, moveIt, sendOffer, siteBookingById, takeBoth, tellFromHere, viewOf, websiteBookingsOf } from '../pickup'
import { comingBookings, connectWebsite, liveConnection, practiceBooking, renewKey, setupSteps, turnOff, turnOn } from '../setup'
import { syncConnection } from '../sync'

const NY = 'America/New_York'
const HOUR = 3_600_000
const hourOf = (ms: number) => Number(new Intl.DateTimeFormat('en-US', { timeZone: NY, hour: 'numeric', hourCycle: 'h23' }).format(ms))
const day = (n: number, h = 0) => {
  const guess = Date.parse(`${new Intl.DateTimeFormat('en-CA', { timeZone: NY }).format(Date.now() + n * 24 * HOUR)}T15:00:00Z`)
  return new Date(guess + (10 - hourOf(guess) + h) * HOUR).toISOString()
}
const bookOf = (reference: string, start: string, name = 'Helen Osei') => ({ reference, start, came_by: 'web', customer: { name, email: `${name.split(' ')[0].toLowerCase()}@example.com`, phone: name.startsWith('Joel') ? '+12125550149' : '+12125550148', phone_checked: true }, address: '64 East 94th Street', lines: [{ what: '7×8 rug, cleaning', quantity: 1, cents: 33600 }], subtotal_cents: 33600, tax_cents: 2982, total_cents: 36582 })

const engine = !!(await loadPglite())
describe.skipIf(!engine)('connecting a website', () => {
  const site = new FakeSite()
  const send = vi.fn()
  const deps = { fetchImpl: site.fetch, lookup: async () => [{ address: '93.184.216.34' }], secretOf: () => SECRET, send, addressOf: async () => 'ana@example.com' }
  const pass = () => syncConnection(m.world.client, SITE, deps)
  const door = async (d: string, body: unknown, key = KEY) => (await answerDoor(m.world.client, d as Door, key, body)).body as Record<string, unknown>
  const rows = async <T,>(sql: string) => (await m.world.db.query<T>(sql)).rows
  const live = async () => (await liveConnection(m.world.client, TEAM))!
  const bookings = async () => (await rows<{ guest_name: string; starts_at: Date }>(`select guest_name, starts_at from public.meeting_booking where state = 'confirmed' order by starts_at, guest_name`)).map((r) => [r.guest_name, r.starts_at.toISOString()])
  const byPhone = (start: string, name = 'Dana Whitlock') => bookMeeting(m.world.client, { id: crypto.randomUUID(), workspace_id: TEAM, host_user_id: ANA, host_name: 'F', source: 'customer', channel: 'phone', guest_name: name, kind: 'pickup', title: name, starts_at: start, ends_at: new Date(Date.parse(start) + HOUR).toISOString(), state: 'confirmed', video: false, manage_token_hash: `none:${name}` } as never)
  const rowOf = async (ref: string) => (await siteBookingById(m.world.client, TEAM, (await rows<{ id: string }>(`select id from public.website_booking where reference = '${ref}'`))[0].id))!
  const act = async (ref: string) => ({ db: m.world.client, row: await rowOf(ref), userId: ANA })
  const view = async (ref: string) => viewOf(m.world.client, await rowOf(ref), true)
  const throughUs = async (ref: string, start: string, name?: string) => {
    const b = bookOf(ref, start, name)
    site.alone(b, { pending: false, seq: Number((await door('book', b)).seq) })
  }
  const clash = async () => {
    await byPhone(day(3))
    site.alone(bookOf('joel', day(3), 'Joel Amari'))
    await pass()
  }

  beforeAll(async () => { m.world = (await openWorld())! })
  afterAll(async () => { await m.world?.close() })
  beforeEach(async () => {
    vi.clearAllMocks()
    send.mockResolvedValue({ data: { id: 'x' }, error: null, headers: null })
    m.arrive.mockResolvedValue(null)
    m.lead = null
    site.reset()
    site.door = door
    await resetWorld(m.world)
  })

  describe('the steps', () => {
    const off = () => resetWorld(m.world, { enabled: false })

    it('gives a key and a secret once, keeps neither as it is, and refuses a second website', async () => {
      await m.world.db.exec('delete from public.website_connection')
      const made = await connectWebsite(m.world.client, { workspaceId: TEAM, host: 'https://Fernhill.example/', bookWithoutAsking: true })
      if (!made.ok) throw new Error(made.error)
      expect(await door('times', {}, made.key)).toMatchObject({ status: 'off' })
      const kept = JSON.stringify(await rows('select * from public.website_connection'))
      expect(kept).not.toContain(made.key)
      expect(setupSteps('fernhill.example', 'https://ni.example')).not.toMatch(/wk_\w{4}|ws_\w{4}/)
      expect(await connectWebsite(m.world.client, { workspaceId: TEAM, host: 'localhost', bookWithoutAsking: true })).toMatchObject({ ok: false, status: 400 })
      await m.world.db.exec('update public.website_connection set enabled = true')
      expect(await connectWebsite(m.world.client, { workspaceId: TEAM, host: 'other.example', bookWithoutAsking: true })).toMatchObject({ ok: false, status: 409 })
    })

    it('a new key stops the old one at once', async () => {
      const { key } = await renewKey(m.world.client, await live())
      expect((await answerDoor(m.world.client, 'times', KEY, {})).http).toBe(401)
      expect(await door('times', {}, key)).toMatchObject({ status: 'ok' })
    })

    it('the practice booking goes through every door and leaves nothing', async () => {
      await off()
      const p = await practiceBooking(m.world.client, await live(), deps)
      expect(p).toMatchObject({ state: 'worked', error: null })
      expect(p.moved_to).not.toBe(p.start)
      expect(await bookings()).toEqual([])
      expect(calendar.events).toEqual([])
      expect(await rows('select 1 from public.host_time_claim')).toEqual([])
      expect(await rows('select 1 from public.contact')).toEqual([])
      expect(await rows('select 1 from public.customer_quote')).toEqual([])
      expect([send.mock.calls, m.leads.mock.calls, m.arrive.mock.calls, site.emails]).toEqual([[], [], [], []])
      // Over: its reference opens nothing more.
      expect((await readWebsitePage(m.world.client, { workspaceId: TEAM, canEdit: true, viewer: m.world.client })).connection).toMatchObject({ status: 'working', enabled: false, booked: { count: 0 }, lately: [] })
    })

    it('a practice that breaks half way says where, and still leaves nothing', async () => {
      await off()
      site.door = async (d, b) => (d === 'move' ? { status: 'taken' } : door(d, b))
      expect(await practiceBooking(m.world.client, await live(), deps)).toMatchObject({ state: 'failed', error: 'It couldn’t move the practice booking' })
      expect([await bookings(), calendar.events, await rows('select 1 from public.host_time_claim')]).toEqual([[], [], []])
      site.down = true
      expect(await practiceBooking(m.world.client, await live(), deps)).toMatchObject({ state: 'failed', error: expect.stringMatching(/answer/) })
    })

    it('is turned on after the practice, with its bookings copied in, and nobody hears of it', async () => {
      await off()
      site.alone(bookOf('a', day(3)), { pending: false })
      site.alone(bookOf('b', day(4), 'Joel Amari'), { pending: false })
      site.alone(bookOf('c', day(5), 'Carla Reyes'), { pending: false, state: 'cancelled' })
      expect(await turnOn(m.world.client, await live(), deps)).toMatchObject({ ok: false, status: 409 })
      await practiceBooking(m.world.client, await live(), deps)
      expect(await comingBookings(m.world.client, await live(), deps)).toMatchObject({ ok: true, count: 2, clashes: 0 })
      expect(await bookings()).toEqual([])
      expect(await turnOn(m.world.client, await live(), deps)).toEqual({ ok: true, copied: 2 })
      await pass()
      await pass()
      expect(await bookings()).toEqual([['Helen Osei', day(3)], ['Joel Amari', day(4)]])
      expect([send.mock.calls, site.emails]).toEqual([[], []])
    })

    it('one whose hour is taken here is shown, and it stays off until that is settled', async () => {
      await off()
      await byPhone(day(3))
      site.alone(bookOf('a', day(3)), { pending: false })
      await practiceBooking(m.world.client, await live(), deps)
      expect(await comingBookings(m.world.client, await live(), deps)).toMatchObject({ count: 1, clashes: 1, items: [{ clash: true }] })
      expect(await turnOn(m.world.client, await live(), deps)).toMatchObject({ ok: false, status: 409 })
      expect((await live()).enabled).toBe(false)
    })

    it('what customers did while the website only watched is caught up on the switch', async () => {
      await off()
      for (const [ref, n] of [['stays', 3], ['moves', 4], ['cancels', 5], ['missing', 6]] as const) site.alone(bookOf(ref, day(n), `${ref} Osei`), { pending: false })
      await practiceBooking(m.world.client, await live(), deps)
      await turnOn(m.world.client, await live(), deps)
      site.mode = 'watch'
      await pass()
      site.rows.get('moves')!.start = day(7)
      site.rows.get('cancels')!.state = 'cancelled'
      site.rows.delete('missing')
      site.alone(bookOf('new', day(8), 'new Osei'), { pending: false })
      site.mode = 'on'
      await pass()
      await pass()
      expect(await bookings()).toEqual([['stays Osei', day(3)], ['missing Osei', day(6)], ['moves Osei', day(7)], ['new Osei', day(8)]])
      expect([site.emails, send.mock.calls]).toEqual([[], []])
    })

    it('turned off or disconnected, what is booked stays and its key says off', async () => {
      await throughUs('b1', day(3))
      await door('hold', { reference: 'h1', start: day(4) })
      await turnOff(m.world.client, await live(), false)
      expect(await door('times', {})).toMatchObject({ status: 'off' })
      expect(await rows(`select 1 from public.host_time_claim where kind = 'hold'`)).toEqual([])
      await turnOff(m.world.client, await live(), true)
      expect([await door('times', {}), await bookings(), await liveConnection(m.world.client, TEAM)]).toMatchObject([{ status: 'off' }, [['Helen Osei', day(3)]], null])
    })
  })

  describe('the owner and one booking', () => {
    it('shows it as it is, moves it, and says what happened', async () => {
      await throughUs('b1', day(3))
      expect(await view('b1')).toMatchObject({ state: 'booked', start: day(3), moved: false, on_calendar: true, unheard: null, detail: { total_cents: 36582, phone_checked: true } })
      expect(await moveIt(await act('b1'), day(4))).toEqual({ ok: true })
      expect(await view('b1')).toMatchObject({ start: day(4), moved: true, unheard: { what: 'moved', failing: false } })
      await pass()
      const now = await view('b1')
      expect(now.unheard).toBeNull()
      expect(now.events.map((e) => e.words)).toEqual(expect.arrayContaining(['Your website emailed Helen the new time', expect.stringMatching(/^You moved it from /)]))
      expect(now.events.filter((e) => e.words.startsWith('You moved')).length).toBe(1)
      expect(await moveIt(await act('b1'), 'soon')).toMatchObject({ ok: false, status: 400 })
      await byPhone(day(5))
      expect(await moveIt(await act('b1'), day(5))).toMatchObject({ ok: false, status: 409 })
    })

    it('calls it off', async () => {
      await throughUs('b1', day(3))
      expect(await callItOff(await act('b1'))).toEqual({ ok: true })
      await pass()
      expect(await view('b1')).toMatchObject({ state: 'cancelled', cancelled_by: 'owner', on_calendar: false })
      expect(site.emails.map((e) => e.what)).toEqual(['cancelled'])
      expect(await websiteBookingsOf(m.world.client, { workspaceId: TEAM, contactId: (await rowOf('b1')).contact_id!, canEdit: false })).toHaveLength(1)
    })

    it('email them from here: a draft for the owner, and the website stays quiet', async () => {
      await throughUs('b1', day(3))
      await moveIt(await act('b1'), day(4))
      expect(await tellFromHere(await act('b1'))).toMatchObject({ ok: true, draft: { to: 'helen@example.com', text: expect.stringContaining('The new time is') } })
      await pass()
      expect([site.emails, site.rows.get('b1')!.start]).toEqual([[], day(4)])
      expect(await tellFromHere(await act('b1'))).toMatchObject({ ok: false, status: 409 })
    })

    it('two at one time: another time for one of them, who is emailed it', async () => {
      await clash()
      expect(await view('joel')).toMatchObject({ state: 'clash', start: day(3), clash: { with: { name: 'Dana Whitlock' }, to: 'joel@example.com', sent_at: null } })
      expect(await moveIt(await act('joel'), day(3))).toMatchObject({ ok: false, status: 409 })
      expect((await view('joel')).state).toBe('clash')
      expect(await moveIt(await act('joel'), day(4))).toEqual({ ok: true })
      await pass()
      await pass()
      expect(await bookings()).toEqual([['Dana Whitlock', day(3)], ['Joel Amari', day(4)]])
      expect([site.emails.map((e) => e.what), site.rows.get('joel')!.start]).toEqual([['moved'], day(4)])
      expect(await view('joel')).toMatchObject({ state: 'booked', clash: null })
    })

    it('two at one time: both, because the owner says so', async () => {
      await clash()
      expect(await takeBoth(await act('joel'))).toEqual({ ok: true })
      await pass()
      await pass()
      expect(await bookings()).toEqual([['Dana Whitlock', day(3)], ['Joel Amari', day(3)]])
      expect(site.emails.map((e) => e.what)).toEqual(['booked'])
      expect(await takeBoth(await act('joel'))).toMatchObject({ ok: false, status: 409 })
    })

    it('two at one time, and the calendar won’t take the second: nothing changes', async () => {
      await clash()
      calendar.down = true
      expect(await takeBoth(await act('joel'))).toMatchObject({ ok: false, status: 502 })
      calendar.down = false
      expect([(await view('joel')).state, await bookings()]).toEqual(['clash', [['Dana Whitlock', day(3)]]])
      await pass()
      expect([site.emails, await rows('select 1 from public.website_change')]).toEqual([[], []])
      expect(await takeBoth(await act('joel'))).toEqual({ ok: true })
      await pass()
      expect(site.emails.map((e) => e.what)).toEqual(['booked'])
    })

    it('two at one time: called off, the other stays', async () => {
      await clash()
      expect(await callItOff(await act('joel'))).toEqual({ ok: true })
      await pass()
      await pass()
      expect(await bookings()).toEqual([['Dana Whitlock', day(3)]])
      expect(site.emails.map((e) => e.what)).toEqual(['cancelled'])
      expect((await view('joel')).state).toBe('cancelled')
    })

    it('two at one time, and the time picked can’t be written: both names stay', async () => {
      await clash()
      const real = calendar.create
      calendar.create = (async () => { throw new Error('503') }) as never
      expect(await moveIt(await act('joel'), day(4))).toMatchObject({ ok: false, status: 502 })
      calendar.create = real
      expect((await view('joel')).clash).not.toBeNull()
      await pass()
      expect(site.emails).toEqual([])
    })

    it('a member sees only the customers they may see', async () => {
      const page = (viewer: unknown, canEdit: boolean) => readWebsitePage(m.world.client, { workspaceId: TEAM, canEdit, viewer: viewer as never })
      const nobody = { from: () => ({ select: () => ({ eq: () => ({ in: async () => ({ data: [], error: null }) }) }) }) }
      await clash()
      expect((await page(m.world.client, true)).connection!.lately.length).toBeGreaterThan(0)
      expect((await page(nobody, false)).connection).toMatchObject({ lately: [], unheard: [], owner_email: null })
    })

    it('the offer goes only on the owner’s press, and is kept as sent', async () => {
      await clash()
      const reply = vi.fn().mockResolvedValue({ ok: true })
      expect(await sendOffer(await act('joel'), 'Hi', reply)).toMatchObject({ ok: false, status: 404 })
      m.lead = { id: 'l1' }
      reply.mockResolvedValueOnce({ ok: false, status: 502, error: 'no' })
      expect(await sendOffer(await act('joel'), 'Hi', reply)).toMatchObject({ ok: false, status: 502 })
      expect((await view('joel')).clash!.sent_at).toBeNull()
      expect(await sendOffer(await act('joel'), 'Hi Joel', reply)).toEqual({ ok: true })
      expect(reply).toHaveBeenLastCalledWith(expect.anything(), m.lead, ANA, { draftId: null, text: 'Hi Joel' })
      expect(await view('joel')).toMatchObject({ state: 'clash', clash: { text: 'Hi Joel', sent_at: expect.any(String) } })
    })
  })
})
