/**
 * A time booked on a customer's website, whole: the visitor's request at the
 * websites' host (hosting/serve.ts), the app's three answers, the booking
 * link's own booking over the one booking model, and the owner's emails. Only
 * the calendar provider and the mail service are made up: nothing here can
 * reach either.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { claimsCollide, bookingDb } from '@/test/booking-db'
import type { CalendarEvent } from '@/lib/integrations/calendar'
import { readLinkTimes } from '@/lib/booking-links/times'
import { seams } from '@/lib/booking-links/__tests__/fixtures'
import { cancelMeeting, rescheduleMeeting } from '@/lib/time-offers/manage'
import { getBooking } from '@/lib/time-offers/store'

const mail = vi.hoisted(() => ({ sent: [] as Array<{ to: string; subject: string; replyTo?: string; text?: string; html?: string }>, fail: false }))
vi.mock('@/lib/email', () => ({
  sendEmail: vi.fn(async (email: { to: string; subject: string }) => {
    if (mail.fail) return { data: null, error: { message: 'down' } }
    mail.sent.push(email)
    return { data: { id: 'm' }, error: null }
  }),
}))

import { bookOnSite, BookPostSchema, TimesPostSchema, type BookDeps } from '../booking/book'
import { bookingEmailsPass } from '../booking/owner'
import { bookingTimes } from '../booking/times'
import { FormPostSchema } from '../form'
import { forgetTimes } from '../hosting/book'
import { hostingOver, localStore } from '../hosting/local'
import { serveSite, type ServeContext } from '../hosting/serve'
import type { SiteStore } from '../hosting/types'
import { renderFiles, TRAP_FIELD } from '../render'
import { ANA, content, WS } from './fixtures'

const SITE = 'aaaaaaaa-0000-4000-8000-000000000001'
const V0 = 'bbbbbbbb-0000-4000-8000-000000000000'
const V1 = 'bbbbbbbb-0000-4000-8000-000000000001'
const TALK = '11111111-0000-4000-8000-000000000001'
const VISIT = '11111111-0000-4000-8000-000000000002'
const ZONE = 'America/New_York'
const HOUR = 3_600_000

type Row = Record<string, unknown>
const linkRow = (id: string, over: Row = {}): Row => ({
  id, workspace_id: WS, owner_user_id: ANA, profile_id: null, slug: id.slice(0, 4), purpose: 'meeting', title: 'Wedding talk', description: null, duration_minutes: 45, buffer_before_minutes: 0, buffer_after_minutes: 0, notice_minutes: 0, window_days: 60, step_minutes: 60, daily_cap: null,
  questions: [{ id: 'date', label: 'When is the wedding?', required: false, kind: 'text' }], video: false, call_here: false, location: '118 Elm Street', ask_first: false, host_mode: 'one', weekly_hours: [1, 1, 1, 1, 1, 1, 1].map(() => [{ start: '10:00', end: '16:00' }]), date_overrides: null, time_zone: ZONE, job_kind: null, active: true, created_at: `2026-12-01T00:00:0${id.at(-1)}.000Z`, updated_at: '2026-12-01T00:00:00.000Z', ...over,
})

let dir: string
let store: SiteStore
let tables: Record<string, Row[]>
let db: ReturnType<typeof bookingDb>
let clock: number
let events: Array<{ start: string; end: string }>
let calendar: 'read' | 'signed out'
let away: boolean
let deps: BookDeps
let made: ReturnType<typeof seams>
let calls: Array<{ path: string; body: Record<string, unknown> }>
let ctx: ServeContext

const listEvents = vi.fn(async () => {
  if (calendar === 'signed out') throw new Error('sign in again')
  // What is on the calendar, and every hour the database already holds: as listCountedEvents reads both.
  return [...events, ...(tables.host_time_claim ?? []).map((c) => ({ start: c.starts_at as string, end: c.ends_at as string }))].map((e, i) => ({ id: `e${i}`, title: 'Busy', start: e.start, end: e.end, allDay: false }) as unknown as CalendarEvent)
})

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'book-'))
  store = localStore(dir)
  mail.sent = []
  mail.fail = false
  events = []
  calendar = 'read'
  away = false
  calls = []
  clock = Date.parse('2026-12-31T14:00:00.000Z')
  vi.useFakeTimers({ toFake: ['Date'], now: clock })
  const booking = { links: [TALK, VISIT], button: 'Book a time' }
  tables = {
    workspace: [{ id: WS, name: 'Fernhill Flowers' }],
    member: [{ workspace_id: WS, user_id: ANA, role: 'owner', display_name: 'Ana Reyes', created_at: '2026-01-01T00:00:00.000Z', availability_sharing: 'busy_only' }],
    business_profile: [{ workspace_id: WS, time_zone: ZONE }],
    customer_site: [{ id: SITE, workspace_id: WS, owner_user_id: ANA, address: 'fernhill', status: 'online', live_version_id: V1, told: [], draft: null, booking_email: true }],
    customer_site_version: [{ id: V0, site_id: SITE, number: 1, title: 'First', content: content(), content_hash: 'h0', created_at: '2026-12-01T00:00:00.000Z' }, { id: V1, site_id: SITE, number: 2, title: 'Booking', content: content({ booking }), content_hash: 'h1', created_at: '2026-12-02T00:00:00.000Z' }],
    booking_link: [linkRow(TALK), linkRow(VISIT, { title: 'Office flowers visit', duration_minutes: 30, location: null })],
    booking_link_host: [{ link_id: TALK, user_id: ANA, position: 0 }, { link_id: VISIT, user_id: ANA, position: 0 }],
    booking_profile: [], booking_link_attempt: [], customer_site_booking: [], owner_email: [], business_phone_number: [],
    connected_account: [{ id: 'cal-1', user_id: ANA, provider: 'google', capability: 'calendar', is_enabled: true, is_primary: true, account_email: 'ana@fernhill.example', reauth_required_at: null }],
    connected_account_workspace: [{ account_id: 'cal-1', workspace_id: WS }],
  }
  db = bookingDb(tables, {
    host_time_claim: claimsCollide,
    customer_site_booking: (a, b) => a.site_id === b.site_id && a.post_id === b.post_id,
    owner_email: (a, b) => a.once_key === b.once_key,
  })
  Object.assign(db, { auth: { admin: { getUserById: async () => ({ data: { user: { email: 'ana@fernhill.example' } }, error: null }) } } })
  made = seams()
  const readTimes: BookDeps['readTimes'] = (link, range) => readLinkTimes(link, range, { supabase: db, now: () => clock, listEvents: listEvents as never, hasCalendar: async () => true, readHours: async () => ({ timeZone: ZONE, weekly: [[], [], [], [], [], [], []] }) })
  deps = { now: () => clock, readTimes, book: made.deps }
  const app = vi.fn(async (url: string, init: RequestInit) => {
    if (away) throw new Error('refused')
    const to = new URL(url).pathname
    const body = JSON.parse(init.body as string)
    calls.push({ path: to, body })
    if (to === '/api/sites/booking/times') return Response.json(await bookingTimes(db, TimesPostSchema.parse(body), deps))
    if (to === '/api/sites/booking/book') return Response.json(await bookOnSite(db, BookPostSchema.parse(body), deps))
    FormPostSchema.parse(body)
    return Response.json({ ok: true })
  })
  ctx = { store, domain: 'sites.test', app: 'https://app.test', key: 'k'.repeat(32), fetch: app as unknown as typeof fetch, now: () => clock, visitor: '203.0.113.7' }
  const hosting = hostingOver(store)
  await hosting.putVersion({ siteId: SITE, versionId: V0, files: renderFiles(content(), 'https://app.test/r') })
  await hosting.putVersion({ siteId: SITE, versionId: V1, files: renderFiles(content({ booking }), 'https://app.test/r') })
  await hosting.setOnline({ address: 'fernhill', siteId: SITE, versionId: V1 })
  forgetTimes(SITE)
})
afterEach(async () => {
  vi.useRealTimers()
  await rm(dir, { recursive: true, force: true })
})

const later = (ms: number) => {
  clock += ms
  vi.setSystemTime(clock)
}
const see = (p = '/book', over: Partial<ServeContext> = {}) => serveSite(new Request(`https://fernhill.sites.test${p}`, { headers: { host: 'fernhill.sites.test' } }), { ...ctx, ...over })
const send = (fields: Record<string, string>, over: Partial<ServeContext> = {}, headers: Record<string, string> = {}) =>
  serveSite(new Request('https://fernhill.sites.test/book', { method: 'POST', body: new URLSearchParams(fields).toString(), headers: { host: 'fernhill.sites.test', 'content-type': 'application/x-www-form-urlencoded', ...headers } }), { ...ctx, ...over })
/** Monday, January 4 at 11 in New York. */
const AT = '2027-01-04T16:00:00.000Z'
/** Both have read the open times before either books: the hour is decided at the database, not by who reads first. */
const together = () => {
  const read = deps.readTimes!
  let waiting: Array<() => void> = []
  let on = true
  deps.readTimes = async (link, range) => {
    const out = await read(link, range)
    if (on)
      await new Promise<void>((go) => {
        waiting.push(go)
        if (waiting.length === 2) {
          for (const w of waiting) w()
          waiting = []
          on = false
        }
      })
    return out
  }
  return () => {
    on = true
  }
}
const nora = { do: 'book', what: TALK, at: AT, name: 'Nora Ellis', email: 'nora@example.com', phone: '', q_date: 'June 12' }
const live = () => (tables.meeting_booking ?? []).filter((b) => ['requested', 'booking', 'confirmed'].includes(b.state as string))
const text = async (r: Response | Promise<Response>) => (await r).text()

describe('the Book page', () => {
  it('shows the open times, runs no script and is not kept by a browser', async () => {
    const res = await see()
    const html = await res.text()
    expect(res.status).toBe(200)
    expect(html).toContain('<h1>Book a time</h1>')
    expect(html).toContain('Wedding talk')
    expect(html).toContain('45 minutes at 118 Elm Street')
    expect(html).not.toMatch(/<script/i)
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(res.headers.get('cache-control')).toMatch(/no-store/)
    expect(html).not.toContain('ana@fernhill.example')
  })
  it('picks a thing, a day and a time by plain links, and ignores anything else in the address', async () => {
    const html = await text(see(`/book?what=${VISIT}&day=2027-01-04&at=${encodeURIComponent(AT)}`))
    expect(html).toContain('Monday at 11')
    expect(html).toContain(`name="what" value="${VISIT}"`)
    const odd = await text(see('/book?what=%3Cscript%3E&day=nope&week=2999-99-99&at=x&name=Nora'))
    expect(odd).toContain('Pick a time')
    expect(odd).not.toContain('Nora')
    // Another workspace's link id is not one of this version's.
    await see('/book?what=99999999-0000-4000-8000-000000000009')
    expect(calls.at(-1)!.body).not.toHaveProperty('what')
  })
  it('asks the app once a minute for one thing and week, and shows a new event within that minute', async () => {
    const at11 = `/book?what=${TALK}&week=2027-01-04&day=2027-01-04`
    expect(await text(see(at11))).toContain('>11:00 AM<')
    events.push({ start: AT, end: '2027-01-04T17:00:00.000Z' })
    later(59_000)
    await see(at11)
    expect(calls).toHaveLength(1)
    later(1_001)
    expect(await text(see(at11))).not.toContain('>11:00 AM<')
    expect(calls).toHaveLength(2)
  })
  it('asks the app once a week shown, whatever day an address names', async () => {
    for (const day of ['2027-01-07', '2027-01-08', '2027-01-09', '2027-01-13']) await see(`/book?what=${TALK}&week=${day}`)
    expect(calls).toHaveLength(1)
    for (let i = 1; i < 28; i++) await see(`/book?what=${TALK}&week=2031-01-${String(i).padStart(2, '0')}`)
    expect(calls).toHaveLength(2)
    for (let i = 1; i < 28; i++) await see(`/book?what=${TALK}&week=2020-01-${String(i).padStart(2, '0')}`)
    expect(calls).toHaveLength(3)
  })
  it('has nothing on a version without booking', async () => {
    await hostingOver(store).setOnline({ address: 'fernhill', siteId: SITE, versionId: V0 })
    expect((await see()).status).toBe(404)
    expect((await send(nora)).status).toBe(404)
    expect(await text(see('/'))).not.toContain('Book a time')
    expect(calls).toHaveLength(0)
  })
  it('going back a version takes the page away and keeps the bookings, whatever an old page still sends', async () => {
    await send(nora)
    tables.customer_site[0].live_version_id = V0
    expect((await bookOnSite(db, BookPostSchema.parse({ ...calls.at(-1)!.body, id: 'f'.repeat(32) }), deps)).answer).toBe('off')
    expect(live()).toHaveLength(1)
  })
})

describe('booking', () => {
  it('books the owner’s own link, tells the visitor, and emails the owner once with the customer to answer', async () => {
    const res = await send(nora)
    const html = await res.text()
    expect(html).toContain('See you Monday, Nora.')
    expect(html).toContain('Change or cancel')
    expect([res.headers.get('x-robots-tag'), res.headers.get('cache-control')]).toEqual(['noindex', expect.stringMatching(/no-store/)])
    expect(live()).toHaveLength(1)
    expect(live()[0]).toMatchObject({ source: 'link', link_id: TALK, state: 'confirmed', starts_at: AT })
    expect(made.createEvent).toHaveBeenCalledTimes(1)
    expect(mail.sent).toHaveLength(1)
    expect(mail.sent[0]).toMatchObject({ to: 'ana@fernhill.example', replyTo: 'nora@example.com', subject: 'Nora Ellis booked a wedding talk, Monday at 11 AM' })
    expect(mail.sent[0].text).toContain('June 12')
    // The words of a customer aren't kept once they are sent.
    expect(tables.owner_email[0].detail).toEqual({})
  })
  it('one hour, two people at once, 50 times: one booking each time, and the other is shown that day’s times with their words kept', async () => {
    const again = together()
    for (let i = 0; i < 50; i++) {
      again()
      const at = new Date(Date.parse(AT) + Math.floor(i / 5) * 86_400_000 + (i % 5) * HOUR).toISOString()
      const [a, b] = await Promise.all([send({ ...nora, at, name: 'Nora Ellis', email: `nora${i}@example.com` }, { visitor: `198.51.100.${i}` }), send({ ...nora, at, name: 'Sam Ortiz', email: `sam${i}@example.com` }, { visitor: `203.0.113.${i}` })].map(text))
      const won = [a, b].filter((h) => h.includes('See you'))
      const lost = [a, b].filter((h) => h.includes('was just taken'))
      expect([won.length, lost.length], `time ${i}`).toEqual([1, 1])
      expect(lost[0]).toContain(a === lost[0] ? 'value="Nora Ellis"' : 'value="Sam Ortiz"')
      expect(live().filter((x) => x.starts_at === at)).toHaveLength(1)
      // The cap of 30 an hour on one link is another test's.
      tables.booking_link_attempt.length = 0
    }
    expect(live()).toHaveLength(50)
    expect(mail.sent).toHaveLength(50)
    expect(made.createEvent).toHaveBeenCalledTimes(50)
  })
  it('two at the same instant, when the database ends one of them to break the tie: that one still reads "just taken"', async () => {
    const rpc = db.rpc.bind(db)
    let ended = 0
    together()
    db.rpc = ((name: string, args: never) => (name === 'book_meeting' && ended++ === 1 ? Promise.resolve({ data: null, error: { code: '40P01', message: 'deadlock detected' } }) : rpc(name as never, args))) as typeof db.rpc
    const pages = await Promise.all([send(nora), send({ ...nora, name: 'Sam Ortiz', email: 'sam@example.com' }, { visitor: '198.51.100.9' })].map(text))
    expect(ended).toBe(3)
    expect(pages.map((h) => (h.includes('See you') ? 'booked' : h.includes('was just taken') ? 'taken' : h)).sort()).toEqual(['booked', 'taken'])
    expect(live()).toHaveLength(1)
  })
  it('the same form twice, at once and later, is one booking, one event and one email', async () => {
    const both = await Promise.all([send(nora), send(nora)].map(text))
    for (const html of both) expect(html).toContain('See you Monday, Nora.')
    later(5 * 60_000)
    expect(await text(send(nora))).toContain('See you Monday, Nora.')
    expect(live()).toHaveLength(1)
    expect(made.createEvent).toHaveBeenCalledTimes(1)
    expect(mail.sent).toHaveLength(1)
  })
  it('gives the link that changes a booking only with the booking itself', async () => {
    await send(nora)
    expect(await text(send(nora))).not.toContain('rel="noopener nofollow">Change or cancel')
  })
  it('the same form after they cancelled books again', async () => {
    await send(nora)
    const b = await getBooking(db, live()[0].id as string)
    await cancelMeeting(db, { booking: b!, by: 'guest' }, { now: () => clock, tellHost: vi.fn(async () => true), deleteEvent: vi.fn(async () => {}), meetingCancelled: async () => true })
    expect(live()).toHaveLength(0)
    await send(nora)
    expect(live()).toHaveLength(1)
  })
  it('without an email it can’t be booked, and with a phone number it can be asked for', async () => {
    const typed = { ...nora, email: '', phone: '(555) 555-0142' }
    const html = await text(send(typed))
    expect(html).toContain('Email is needed to book')
    expect(html).toContain('Ask for this time instead')
    expect(html).toContain('value="(555) 555-0142"')
    expect(live()).toHaveLength(0)
    const asked = await send({ ...typed, do: 'ask' })
    expect(asked.headers.get('location')).toBe('/thanks')
    expect(calls.at(-1)).toMatchObject({ path: '/api/sites/booking/ask', body: { siteId: SITE, fields: { name: 'Nora Ellis', contact: '(555) 555-0142' }, ask: { what: TALK, at: AT } } })
    expect(live()).toHaveLength(0)
  })
  it('counts five tries an hour for each visitor, not for the host they all come through', async () => {
    const at = (i: number) => new Date(Date.parse(AT) + i * HOUR).toISOString()
    for (let i = 0; i < 5; i++) expect(await text(send({ ...nora, at: at(i), email: `n${i}@example.com` }))).toContain('See you')
    expect(await text(send({ ...nora, at: at(-1), email: 'n6@example.com' }))).toContain('We can’t book that right now')
    expect(await text(send({ ...nora, at: at(-1), email: 'other@example.com' }, { visitor: '198.51.100.9' }))).toContain('See you')
    const seen = tables.booking_link_attempt.map((a) => a.client_hash)
    expect(new Set(seen).size).toBe(2)
    expect(JSON.stringify(calls)).not.toMatch(/203\.0\.113|198\.51\.100/)
  })
  it('keeps the link’s own two a day for one guest', async () => {
    const at = (d: number) => new Date(Date.parse(AT) + d * 86_400_000).toISOString()
    await send({ ...nora, at: at(0) })
    await send({ ...nora, at: at(1) })
    expect(await text(send({ ...nora, at: at(2) }))).toContain('We can’t book that right now')
    expect(live()).toHaveLength(2)
  })
  it('never shows whose time it is to someone who knows their phone number or email', async () => {
    await send({ ...nora, phone: '(512) 555-0142' })
    const byPhone = await text(send({ ...nora, name: 'Sam Ortiz', email: 'sam@example.com', phone: '(512) 555-0142' }, { visitor: '198.51.100.9' }))
    expect(byPhone).toContain('was just taken')
    expect(byPhone).not.toMatch(/Nora|nora@/)
    const byEmail = await text(send({ ...nora, name: 'Sam Ortiz' }, { visitor: '198.51.100.9' }))
    expect(byEmail).toContain('See you Monday, Sam.')
    expect(byEmail).not.toMatch(/Nora|noopener nofollow">Change or cancel/)
    expect(live()).toHaveLength(1)
    expect(live()[0].guest_name).toBe('Nora Ellis')
    expect(tables.customer_site_booking).toHaveLength(1)
    expect(mail.sent).toHaveLength(1)
  })
  it('says the time is held while the calendar hasn’t taken it yet', async () => {
    made.createEvent.mockRejectedValueOnce(new Error('busy'))
    const html = await text(send(nora))
    expect(live()[0].state).toBe('booking')
    expect(html).toContain('The time is held for you.')
    expect(html).not.toContain('Your time is booked')
  })
  it('someone who left the business can’t be booked on its website', async () => {
    tables.member.unshift({ workspace_id: WS, user_id: '0a000000-0000-4000-8000-0000000000ee', role: 'owner', display_name: 'Mira', created_at: '2026-01-02T00:00:00.000Z' })
    tables.member = tables.member.filter((m) => m.user_id !== ANA)
    expect(await text(send(nora))).not.toContain('See you')
    expect(live()).toHaveLength(0)
  })
  it('takes no form from another website, and thanks a robot', async () => {
    expect((await send(nora, {}, { origin: 'https://elsewhere.test' })).status).toBe(403)
    expect((await send({ ...nora, [TRAP_FIELD]: 'x' })).headers.get('location')).toBe('/thanks')
    expect(calls).toHaveLength(0)
    expect(live()).toHaveLength(0)
  })
  it('a time that asks first is held, says so, and is emailed once, not again at the yes', async () => {
    tables.booking_link[0].ask_first = true
    const html = await text(send(nora))
    expect(html).toContain('Thanks, Nora.')
    expect(html).toContain('when it’s confirmed')
    expect(mail.sent.map((m) => m.subject)).toEqual(['Nora Ellis asked for a wedding talk, Monday at 11 AM'])
  })
})

describe('when the app or the calendar is away', () => {
  it('the app stopped: no times, no booking kept, and a request is held', async () => {
    await see(`/book?what=${TALK}`)
    away = true
    later(61_000)
    const html = await text(see(`/book?what=${TALK}`))
    expect(html).toContain('We can’t show times right now')
    expect(html).not.toContain('AM<')
    const booked = await send(nora)
    expect(await booked.text()).toContain('We can’t tell if that worked')
    expect(await store.heldCount(SITE)).toBe(0)
    const asked = await send({ do: 'ask', what: TALK, name: 'Nora Ellis', contact: 'nora@example.com', days: 'Any Tuesday' })
    expect(asked.headers.get('location')).toBe('/thanks')
    expect(await store.heldCount(SITE)).toBe(1)
    expect(live()).toHaveLength(0)
  })
  it('the calendar signed out: asks for days, one email, and the times are back after the sign-in', async () => {
    calendar = 'signed out'
    tables.connected_account[0].reauth_required_at = '2026-12-31T12:58:00.000Z'
    const html = await text(see())
    expect(html).toContain('Tell us when you’re free.')
    expect(html).not.toMatch(/calendar|sign/i)
    later(61_000)
    await see()
    await bookingEmailsPass(db, clock)
    expect(mail.sent).toHaveLength(1)
    expect(mail.sent[0].subject).toBe('Your website can’t see your calendar')
    expect(mail.sent[0].text).toContain('at 7:58 AM')
    expect(await text(send(nora))).toContain('Leave your details')
    expect(live()).toHaveLength(0)
    calendar = 'read'
    tables.connected_account[0].reauth_required_at = null
    later(61_000)
    expect(await text(see())).toContain('Pick a time')
    // Ended again another day: that is news again.
    calendar = 'signed out'
    tables.connected_account[0].reauth_required_at = '2027-01-01T12:58:00.000Z'
    later(61_000)
    await see()
    expect(mail.sent).toHaveLength(2)
  })
  it('an app that stopped halfway may have booked: it never says it didn’t', async () => {
    const html = await text(send(nora, { fetch: (async () => new Response('', { status: 502 })) as unknown as typeof fetch }))
    expect(html).toContain('We can’t tell if that worked')
  })
  it('a calendar that can’t take bookings shows no times', async () => {
    tables.connected_account = []
    const html = await text(see())
    expect(html).toContain('Tell us when you’re free.')
    expect(html).not.toContain('AM<')
    expect(mail.sent).toHaveLength(0)
  })
  it('a weekend with nothing in it isn’t "every time is taken"', async () => {
    tables.booking_link[0].window_days = 2
    events.push({ start: '2026-12-30T00:00:00.000Z', end: '2027-01-05T12:00:00.000Z' })
    expect(await text(see(`/book?what=${TALK}`))).toContain('Tell us when you’re free.')
    expect(mail.sent).toHaveLength(0)
  })
  it('a full month: asks for days, and the owner hears it the first time only', async () => {
    events.push({ start: '2026-12-30T00:00:00.000Z', end: '2027-02-01T12:00:00.000Z' })
    const html = await text(see(`/book?what=${TALK}`))
    expect(html).toContain('Every time is taken until January 30.')
    later(61_000)
    await see(`/book?what=${TALK}`)
    expect(mail.sent.map((m) => m.subject)).toEqual(['Your website has no free times left for wedding talk'])
  })
})

describe('the owner’s emails', () => {
  const quiet = { tellHost: vi.fn(async () => true), deleteEvent: vi.fn(async () => {}), updateEvent: vi.fn(async () => ({ id: 'evt-1' }) as never), meetingCancelled: async () => true }
  it('one for the move and one for the cancel, by the customer', async () => {
    await send(nora)
    let b = (await getBooking(db, live()[0].id as string))!
    const to = '2027-01-05T17:00:00.000Z'
    const moved = await rescheduleMeeting(db, { booking: b, by: 'guest', start: to } as never, { ...quiet, now: () => clock, linkTimes: (async () => ({ known: true, timeZone: ZONE, slots: [{ start: Date.parse(to), end: Date.parse(to) + 45 * 60_000, hostIds: [ANA] }] })) as never })
    expect(moved.ok).toBe(true)
    b = (await getBooking(db, b.id))!
    await cancelMeeting(db, { booking: b, by: 'guest' }, { ...quiet, now: () => clock })
    expect(mail.sent.map((m) => m.subject)).toEqual(['Nora Ellis booked a wedding talk, Monday at 11 AM', 'Nora Ellis moved a wedding talk to Tuesday at 12 PM', 'Nora Ellis cancelled a wedding talk, Tuesday at 12 PM'])
  })
  it('the cancel email goes later when the server stopped before noting it, and only for the customer’s own', async () => {
    await send(nora)
    await send({ ...nora, at: '2027-01-05T16:00:00.000Z' })
    const [a, b] = await Promise.all(live().map((r) => getBooking(db, r.id as string)))
    const lost = { ...quiet, now: () => clock, tellSiteBooking: vi.fn(async () => {}) }
    await cancelMeeting(db, { booking: a!, by: 'guest' }, lost)
    await cancelMeeting(db, { booking: b!, by: 'host' }, lost)
    await bookingEmailsPass(db, clock)
    expect(mail.sent).toHaveLength(2)
    later(5 * 60_000)
    await bookingEmailsPass(db, clock)
    await bookingEmailsPass(db, clock)
    expect(mail.sent.slice(2).map((m) => m.subject)).toEqual(['Nora Ellis cancelled a wedding talk, Monday at 11 AM'])
  })
  it('none when switched off, also not later when it is on again', async () => {
    tables.customer_site[0].booking_email = false
    await send(nora)
    tables.customer_site[0].booking_email = true
    await bookingEmailsPass(db, clock)
    expect(mail.sent).toHaveLength(0)
  })
  it('is tried again when the mail service was down, and sent once', async () => {
    mail.fail = true
    expect(await text(send(nora))).toContain('See you')
    mail.fail = false
    await bookingEmailsPass(db, clock)
    await bookingEmailsPass(db, clock)
    expect(mail.sent).toHaveLength(1)
  })
  it('shows what a customer typed as words, never as part of the page', async () => {
    await send({ ...nora, name: '<img src=x onerror=a>', q_date: '<a href="https://bad.example">x</a>' })
    expect(mail.sent[0].html).not.toMatch(/<img|bad\.example">/)
  })
})

describe('the clock', () => {
  it('keeps the shop’s hours over the change of March 14, 2027, and says whose time it is', async () => {
    clock = Date.parse('2027-03-12T15:00:00.000Z')
    vi.setSystemTime(clock)
    const html = await text(see(`/book?what=${TALK}&week=2027-03-12&day=2027-03-13`))
    expect(html).toContain('at=2027-03-13T15%3A00%3A00.000Z')
    const after = await text(see(`/book?what=${TALK}&week=2027-03-12&day=2027-03-14`))
    // 10 in the morning both days: an hour earlier in UTC after the change.
    expect(after).toContain('at=2027-03-14T14%3A00%3A00.000Z')
    for (const page of [html, after]) {
      expect(page).toContain('>10:00 AM<')
      expect(page).toContain('Times are in Eastern Time, where we are.')
    }
    const monday = '2027-03-15T14:00:00.000Z'
    expect(await text(send({ ...nora, at: monday }))).toContain('Monday, March 15, 10:00 to 10:45 AM (Eastern Time)')
  })
  it('counts days as the shop does near midnight', async () => {
    // 9 PM on December 31 in New York is January 1 in UTC: today is still the 31st.
    clock = Date.parse('2027-01-01T02:00:00.000Z')
    vi.setSystemTime(clock)
    expect(await text(see(`/book?what=${TALK}`))).toContain('December 31 to January 6')
  })
})
