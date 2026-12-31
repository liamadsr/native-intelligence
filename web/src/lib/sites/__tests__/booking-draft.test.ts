/** Booking as a part of the website: on, off and what can be booked are drafts that wait for one yes. Over the site's tables in memory; nothing is hosted and no card is sent. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bookingForNew, changeBooking, changeWords, withBooking, type DraftDeps } from '../booking/draft'
import { suggestLink, thingOf } from '../booking/offer'
import { actOnBooking, aheadWords, hoursWords, readBookingView } from '../booking/view'
import { receiveSiteForm } from '../form'
import { goBack } from '../publish'
import { renderFiles } from '../render'
import { contentHash, getSite } from '../store'
import { pagesOf, previewPage } from '../view'
import type { SiteContent } from '../types'
import { ANA, content, sitesDb, WS } from './fixtures'
import { linkOf } from '@/lib/booking-links/__tests__/fixtures'

const SITE = 'aaaaaaaa-0000-4000-8000-000000000001'
const V1 = 'bbbbbbbb-0000-4000-8000-000000000001'
const V0 = 'bbbbbbbb-0000-4000-8000-000000000000'
const TALK = '11111111-0000-4000-8000-000000000001'
const VISIT = '11111111-0000-4000-8000-000000000002'
const MIRA = '0a000000-0000-4000-8000-0000000000ee'
type Row = Record<string, unknown>
const link = (id: string, over: Row = {}): Row => ({ id, workspace_id: WS, owner_user_id: ANA, profile_id: null, slug: id.slice(-2), purpose: 'meeting', title: 'Wedding talk', description: null, duration_minutes: 45, notice_minutes: 1440, window_days: 30, questions: [], video: false, location: '118 Elm Street', ask_first: false, host_mode: 'one', weekly_hours: null, time_zone: null, job_kind: null, active: true, created_at: `2026-12-01T00:00:0${id.at(-1)}.000Z`, updated_at: '2026-12-01T00:00:00.000Z', ...over })

let db: ReturnType<typeof sitesDb>['db']
let tables: ReturnType<typeof sitesDb>['tables']
let deps: DraftDeps
let hosting: { putVersion: ReturnType<typeof vi.fn>; setOnline: ReturnType<typeof vi.fn> }
const raise = vi.fn(async (_db: unknown, _site: { draft: SiteContent | null }) => null as never)
const setup = (live: SiteContent, draft: SiteContent = live, over: Record<string, Row[]> = {}) => {
  hosting = { putVersion: vi.fn(async () => {}), setOnline: vi.fn(async () => {}) }
  ;({ db, tables } = sitesDb({
    customer_site: [{ id: SITE, workspace_id: WS, owner_user_id: ANA, address: 'fernhill', status: 'online', live_version_id: V1, told: [], draft, draft_hash: contentHash(draft), making: null, change: null, stop: null, retry: null, approval_id: null, publishing_at: null, booking_email: true, updated_at: '2026-12-31T10:00:00.000Z', created_at: '2026-12-01T00:00:00.000Z' }],
    customer_site_version: [{ id: V1, site_id: SITE, number: 1, title: 'First', content: live, content_hash: contentHash(live), created_at: '2026-12-01T00:00:00.000Z' }],
    booking_link: [link(TALK), link(VISIT, { title: 'Office flowers visit' })],
    booking_link_host: [{ link_id: TALK, user_id: ANA, position: 0 }, { link_id: VISIT, user_id: ANA, position: 0 }],
    booking_profile: [], customer_site_booking: [], meeting_booking: [],
    connected_account: [{ id: 'cal-1', user_id: ANA, provider: 'google', capability: 'calendar', is_enabled: true, is_primary: true, account_email: 'ana@fernhill.example', reauth_required_at: null }],
    connected_account_workspace: [{ account_id: 'cal-1', workspace_id: WS }],
    ...over,
  }))
  deps = { raise: raise as never, ready: () => true, unpaid: async () => false, hosting: () => hosting as never }
}
const site = async () => (await getSite(db, WS))!
const booked = (links = [TALK, VISIT]) => content({ booking: { links, button: 'Book a time' } })
beforeEach(() => {
  raise.mockClear()
  setup(content())
})

describe('turning booking on', () => {
  it('makes a draft with the Book page and a button on every page, asks once, and puts nothing online', async () => {
    const out = await changeBooking(db, await site(), {}, { userId: ANA }, deps)
    expect(out.ok).toBe(true)
    const now = await site()
    expect(now.draft?.booking).toEqual({ links: [TALK, VISIT], button: 'Book a time' })
    expect(now.liveVersionId).toBe(V1)
    expect(now.change).toMatchObject({ title: 'Booking on your website', next: 'People book Wedding talk and Office flowers visit on it' })
    expect(raise).toHaveBeenCalledTimes(1)
    expect(hosting.putVersion).not.toHaveBeenCalled()
    const pages = renderFiles(now.draft!, 'https://app.test/r')
    const html = pages.filter((f) => f.path !== '/book' && f.type.startsWith('text/html') && now.draft!.pages.some((p) => f.path === `/${p.slug}`)).map((f) => String(f.body))
    expect(html.length).toBeGreaterThan(0)
    for (const h of html) expect(h).toMatch(/href="\/book"[^>]*>Book a time</)
    expect(pagesOf(now.draft!).at(-1)).toEqual({ slug: 'book', title: 'Book' })
  })
  it('doesn’t count /book among the five pages, and moves a page of theirs called book', () => {
    const page = content().pages[0]
    const five = content({ pages: ['', 'a', 'b', 'c', 'book'].map((slug) => ({ ...page, slug })) })
    const out = withBooking(five, { links: [TALK], button: 'Book a time' })
    expect(out.pages.map((p) => p.slug)).toEqual(['', 'a', 'b', 'c', 'book-page'])
    expect(renderFiles(out, 'https://app.test/r').filter((f) => f.path === '/book')).toHaveLength(1)
  })
  it('makes the first link from the business profile, for the owner only', async () => {
    setup(content(), content(), { booking_link: [], booking_link_host: [] })
    const makeLink = vi.fn(async () => {
      tables.booking_link.push(link(TALK))
      return { ok: true as const, link: linkOf({ id: TALK, workspaceId: WS, ownerUserId: ANA, hosts: [{ userId: ANA, position: 0 }] }) }
    })
    const other = await changeBooking(db, await site(), {}, { userId: MIRA }, { ...deps, makeLink: makeLink as never })
    expect(other).toMatchObject({ ok: false, error: expect.stringContaining('owner makes the first one') })
    expect(makeLink).not.toHaveBeenCalled()
    expect((await changeBooking(db, await site(), {}, { userId: ANA }, { ...deps, makeLink: makeLink as never })).ok).toBe(true)
    expect((await site()).draft?.booking?.links).toEqual([TALK])
  })
  it('refuses a colleague’s link, a sixth thing, and words a website can’t have', async () => {
    tables.booking_link.push(link('11111111-0000-4000-8000-000000000003', { owner_user_id: MIRA }))
    expect((await changeBooking(db, await site(), { links: ['11111111-0000-4000-8000-000000000003'] }, { userId: ANA }, deps)).ok).toBe(false)
    const six = Array.from({ length: 6 }, (_, i) => `11111111-0000-4000-8000-00000000001${i}`)
    expect(await changeBooking(db, await site(), { links: six }, { userId: ANA }, deps)).toMatchObject({ ok: false, error: expect.stringContaining('5 things') })
    expect((await site()).draftHash).toBe(contentHash(content()))
  })
  it('adds nothing beside another place to book from their old website, or without a calendar', async () => {
    const s = { ...(await site()), draft: null }
    expect(await bookingForNew(db, s, content(), ANA)).toEqual({ links: [TALK, VISIT], button: 'Book a time' })
    expect(await bookingForNew(db, s, content({ links: [{ kind: 'booking', label: 'Book online', url: 'https://book.example' } as never] }), ANA)).toBeNull()
    tables.connected_account.length = 0
    expect(await bookingForNew(db, s, content(), ANA)).toBeNull()
  })
})

describe('changing and turning it off', () => {
  it('pressed and confirmed: off at once, with no second question', async () => {
    setup(booked())
    const out = await actOnBooking(db, await site(), ANA, { do: 'off' }, deps)
    expect(out).toMatchObject({ ok: true, online: true })
    expect(hosting.setOnline).toHaveBeenCalledTimes(1)
    expect((await site()).draft?.booking).toBeUndefined()
    expect(raise).not.toHaveBeenCalled()
  })
  it('asked in the chat: waits for the yes', async () => {
    setup(booked())
    await changeBooking(db, await site(), { links: null }, { userId: ANA }, deps)
    expect(hosting.setOnline).not.toHaveBeenCalled()
    expect(raise).toHaveBeenCalledTimes(1)
  })
  it('never takes another waiting change online with it', async () => {
    const live = booked()
    setup(live, { ...live, notice: { text: 'Closed on Friday', until: null } as never })
    await db.from('customer_site').update({ change: { title: 'A line at the top', explain: 'x', now: 'a', next: 'b', pages: [''] } }).eq('id', SITE)
    const out = await actOnBooking(db, await site(), ANA, { do: 'off' }, deps)
    expect(out).toMatchObject({ ok: true, online: false })
    expect(hosting.setOnline).not.toHaveBeenCalled()
    expect((await site()).change?.title).toBe('A line at the top, and no booking on your website')
  })
  it('turned on and off again before the yes leaves nothing to say yes to', async () => {
    await changeBooking(db, await site(), {}, { userId: ANA }, deps)
    await actOnBooking(db, await site(), ANA, { do: 'off' }, deps)
    const now = await site()
    expect([now.draftHash, now.change]).toEqual([contentHash(content()), null])
    expect(hosting.setOnline).not.toHaveBeenCalled()
  })
  it('off and on again keeps what they had picked, without a deleted one', async () => {
    const had = content({ booking: { links: [VISIT, '11111111-0000-4000-8000-000000000009'], button: 'Reserve' } })
    setup(had, content())
    expect((await changeBooking(db, await site(), {}, { userId: ANA }, deps)).ok).toBe(true)
    expect((await site()).draft?.booking).toEqual({ links: [VISIT], button: 'Reserve' })
  })
  it('going back to a version without booking takes it away, and the bookings stay', async () => {
    setup(booked())
    const old = content()
    tables.customer_site_version.unshift({ id: V0, site_id: SITE, number: 0, title: 'Before', content: old, content_hash: contentHash(old), created_at: '2026-11-01T00:00:00.000Z' })
    tables.meeting_booking.push({ id: 'b1', workspace_id: WS, state: 'confirmed' })
    const out = await goBack(db, await site(), { versionId: V0, userId: ANA, saidYes: 'app' }, deps)
    expect(out).toMatchObject({ ok: true })
    expect((await site()).draft?.booking).toBeUndefined()
    expect(tables.meeting_booking).toHaveLength(1)
  })
  it('says what changes', () => {
    const t = new Map([[TALK, 'Wedding talk'], [VISIT, 'Visit']])
    expect(changeWords({ links: [TALK], button: 'Book' }, { links: [TALK, VISIT], button: 'Book' }, t)).toMatchObject({ title: 'What people can book', now: 'Wedding talk', next: 'Wedding talk and Visit' })
  })
})

describe('the tab', () => {
  it('shows a colleague only what came in on the website, and no address of the owner’s', async () => {
    setup(booked(), booked(), { customer_site_booking: [{ booking_id: 'b2' }], meeting_booking: ['b1', 'b2'].map((id, i) => ({ id, workspace_id: WS, host_user_id: ANA, title: 'Wedding talk', starts_at: `2027-01-0${4 + i}T16:00:00.000Z`, ends_at: `2027-01-0${4 + i}T16:45:00.000Z`, guest_name: `Guest ${id}`, state: 'confirmed' })) })
    const opts = { address: async () => 'ana@fernhill.example', now: () => new Date('2026-12-31T10:00:00.000Z') }
    const hers = await readBookingView(db, await site(), ANA, opts)
    expect(hers.coming.map((c) => c.onSite)).toEqual([false, true])
    expect(hers).toMatchObject({ live: true, on: true, mine: true, calendar: { state: 'ready' }, email: { address: 'ana@fernhill.example', on: true } })
    const his = await readBookingView(db, await site(), MIRA, opts)
    expect(his.coming.map((c) => c.id)).toEqual(['b2'])
    expect(his.email.address).toBeNull()
  })
  it('previews the page as it would ask for days when nothing can be read', async () => {
    const html = await previewPage(db, await site(), content(), 'book', (id) => `/p/${id}`)
    expect(html).toContain('Tell us when you’re free.')
    expect(html).not.toContain('href="/book')
  })
  it('says hours and lead time as people do', () => {
    const d = [{ start: '10:00', end: '16:00' }]
    expect(hoursWords([[], [], d, d, d, d, []])).toBe('Tuesday to Friday, 10 AM to 4 PM')
    expect(hoursWords([[], d, [], d, [], [], []])).toBe('Monday, 10 AM to 4 PM; Wednesday, 10 AM to 4 PM')
    expect(hoursWords([[], [], [], [], [], [], []])).toBe('No open hours')
    expect(aheadWords(1440, 30)).toBe('At least a day ahead, and up to 30 days out')
  })
  it('suggests from the profile, inside the link’s limits', () => {
    const p = { bookingKind: 'wedding talk', slotMinutes: 45, leadHours: 24, horizonDays: 900, bookingDays: [2, 3], bookingStart: '10:00:00', bookingEnd: '16:00:00', bookingWeekly: null, timeZone: 'America/New_York' }
    expect(suggestLink(p as never, null)).toMatchObject({ title: 'Wedding talk', duration_minutes: 45, notice_minutes: 1440, video: false, time_zone: 'America/New_York' })
    expect(suggestLink(p as never, null).window_days).toBeLessThanOrEqual(365)
  })
  it('leaves out a link whose words can’t be on a website', () => {
    expect(thingOf(linkOf({ title: 'Send us your password' }))).toBeNull()
    expect(thingOf(linkOf())).toMatchObject({ title: 'Intro call', video: true, place: null })
  })
})

describe('asking for a time', () => {
  it('is a lead by the form’s path, naming the thing and the time in the shop’s zone', async () => {
    setup(booked())
    tables.booking_link[0].time_zone = 'America/New_York'
    let words = ''
    // The lead is made from this row; nothing past it is this test's.
    const quoteDeps = () => ({ upsertContact: async () => ({ id: 'c1', created: true }), insertQuote: async (_to: unknown, q: unknown) => { words = JSON.stringify(q); throw new Error('far enough') } })
    const post = (ask: { what: string | null; at: string | null }) => receiveSiteForm(db, { id: 'a'.repeat(32), siteId: SITE, sentAt: new Date().toISOString(), tries: 0, fields: { name: 'Nora Ellis', contact: '512-555-0142', message: 'Any morning works' }, ask }, { quoteDeps: quoteDeps as never }).catch(() => null)
    await post({ what: TALK, at: '2027-01-06T16:00:00.000Z' })
    expect(words).toMatch(/Wants to book: Wedding talk, [^"]*Jan 6[^"]*11:00[^"]*\. Any morning works/)
  })
})
