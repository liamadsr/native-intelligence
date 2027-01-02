/** What the Visitors page is told: who sees it, whose names, whose words; and its buttons, its pass and its ties. */
import '@/lib/site-chat/__tests__/mocks'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALEX, browser, KIM, NOW, ORIGIN, ROWAN, SAM, SITE, SITE2, WS, WS2 } from '@/lib/site-chat/__tests__/fixtures'
import { visitsAct } from '../act'
import { touchVisit } from '../link'
import { contactVisits, deleteContactVisits, nowView, placesOf, sourceView, stoodOut, visitList, visitorsView, visitView } from '../read'
import { visitsPass } from '../sweep'
import { siteById } from '@/lib/site-chat/store'
import { startEdit } from '@/lib/website/start'
import { getLiveSite } from '@/lib/website/store'
import { counted, IPHONE, MAYA, page, PRIYA, visitRow } from './fixtures'

vi.mock('@/lib/seo/google/store', () => ({ readSource: vi.fn(async () => null) }))
vi.mock('@/lib/website-forms/store', async (real) => ({ ...(await real<object>()), getKeep: vi.fn(async () => ({ url: 'https://fernhill.example' })) }))
vi.mock('@/lib/website/store', async (real) => ({ ...(await real<object>()), getLiveSite: vi.fn(async () => null) }))
vi.mock('@/lib/website/start', async (real) => ({ ...(await real<object>()), startEdit: vi.fn() }))
vi.mock('@/lib/leads/store', async (real) => ({ ...(await real<object>()), leadOfContact: vi.fn(async () => null) }))

const alex = { userId: ALEX, workspaceId: WS }
const sam = { userId: SAM, workspaceId: WS }
const kim = { userId: KIM, workspaceId: WS }
const rowan = { userId: ROWAN, workspaceId: WS2 }
const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
beforeEach(() => {
  vi.stubEnv('RUN_SKILL_INTERNAL_SECRET', 'test-secret')
  vi.stubEnv('SITE_CHAT_WORKSPACES', '*')
  vi.stubEnv('SITE_VISITS_WORKSPACES', '*')
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  vi.spyOn(console, 'info').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})
const maya = () => visitRow(ID(1), { contact_id: MAYA, touched: ['form'], touched_at: new Date(NOW - 400_000).toISOString() })

describe('one business never sees another’s visitors', () => {
  it('not in a list, by a visit’s id, by a contact, or by deleting', async () => {
    const w = counted({ tables: { site_visit: [maya(), visitRow(ID(2))] } })
    Object.assign(w.tables.site_chat[1], { counting: true, counting_since: '2026-12-01T12:00:00Z', visit_keep_days: 90 })
    expect((await visitList(w.db, alex, { range: 'month', touched: false }, NOW))!.rows).toHaveLength(2)
    expect((await visitList(w.db, rowan, { range: 'month', touched: false }, NOW))!.rows).toEqual([])
    expect((await nowView(w.db, rowan, NOW))!.earlier).toEqual([])
    expect(await visitView(w.db, rowan, { id: ID(1) }, NOW)).toBeNull()
    expect(await contactVisits(w.db, rowan, MAYA, NOW)).toBeNull()
    expect(await deleteContactVisits(w.db, rowan, MAYA)).toBeNull()
    expect(w.tables.site_visit).toHaveLength(2)
  })
  it('nor does somebody who isn’t in the workspace they name', async () => {
    const w = counted({ tables: { site_visit: [maya()] } })
    const stranger = { userId: ROWAN, workspaceId: WS }
    for (const got of [visitList(w.db, stranger, { range: 'month', touched: true }, NOW), nowView(w.db, stranger, NOW), visitView(w.db, stranger, { id: ID(1) }, NOW), sourceView(w.db, stranger, 'google', 'month', NOW), contactVisits(w.db, stranger, MAYA, NOW)]) expect(await got).toBeNull()
    expect((await visitorsView(w.db, stranger, 'month', NOW)).on).toBe(false)
    expect(await visitsAct(w.db, stranger, { do: 'erase' })).toMatchObject({ ok: false, status: 403 })
  })
  it('a workspace that isn’t switched on has none of it', async () => {
    const w = counted({ tables: { site_visit: [maya()] } })
    vi.stubEnv('SITE_VISITS_WORKSPACES', '')
    expect((await visitorsView(w.db, alex, 'month', NOW)).on).toBe(false)
    expect(await nowView(w.db, alex, NOW)).toBeNull()
    expect(await visitsAct(w.db, alex, { do: 'start' })).toMatchObject({ ok: false, status: 404 })
  })
})

describe('names and words', () => {
  it('a contact kept private is “Someone near Hudson” to everybody else', async () => {
    const w = counted({ tables: { site_visit: [visitRow(ID(1), { contact_id: PRIYA })] } })
    expect((await visitList(w.db, alex, { range: 'month', touched: false }, NOW))!.rows[0].who).toBe('Priya Shah')
    const row = (await visitList(w.db, sam, { range: 'month', touched: false }, NOW))!.rows[0]
    expect([row.who, row.name]).toEqual(['Someone near Hudson', null])
    expect(await visitView(w.db, sam, { id: ID(1) }, NOW)).toMatchObject({ name: null, contactId: null })
    expect(await contactVisits(w.db, sam, PRIYA, NOW)).toBeNull()
    expect(await deleteContactVisits(w.db, sam, PRIYA)).toBeNull()
  })
  it('what they wrote is for those who see the chats', async () => {
    const thread = ID(7)
    const w = counted({ tables: { site_visit: [visitRow(ID(1), { thread_id: thread, touched: ['chat'], touched_at: new Date(NOW - 400_000).toISOString() })], site_chat_thread: [{ id: thread, workspace_id: WS, site_id: SITE, created_at: new Date(NOW - 400_000).toISOString() }], site_chat_message: [{ id: 1, thread_id: thread, workspace_id: WS, author: 'visitor', body: 'My budget is $500', created_at: new Date(NOW - 400_000).toISOString() }] } })
    const seen = async (who: typeof alex) => (await visitView(w.db, who, { id: ID(1) }, NOW))!
    expect(JSON.stringify(await seen(alex))).toContain('My budget is $500')
    const other = await seen(kim)
    expect(JSON.stringify(other)).not.toContain('budget')
    expect(other.threadId).toBeNull()
    expect(other.days[0].steps.map((s) => s.kind)).toContain('chat')
  })
  it('a visit with no name says when it goes; one with a name stays', async () => {
    const w = counted({ tables: { site_visit: [maya(), visitRow(ID(2))] } })
    expect((await visitView(w.db, alex, { id: ID(1) }, NOW))!.until).toBeNull()
    expect((await visitView(w.db, alex, { id: ID(2) }, NOW))!.until).toBe(new Date(NOW - 600_000 + 90 * 86_400_000).toISOString())
  })
})

describe('right now', () => {
  it('is whoever we heard from in the last minute, the waiting first; robots never', async () => {
    const t = ID(7)
    const here = { last_seen_at: new Date(NOW - 5_000).toISOString() }
    const w = counted({ tables: { site_visit: [visitRow(ID(1), here), visitRow(ID(2), { ...here, thread_id: t }), visitRow(ID(3), { ...here, robot: 'fast' }), visitRow(ID(4), { last_seen_at: new Date(NOW - 61_000).toISOString() })], site_chat_thread: [{ id: t, workspace_id: WS, state: 'waiting', visitor_seen_at: new Date(NOW).toISOString(), visitor_left_at: null }] } })
    const got = (await nowView(w.db, kim, NOW))!
    expect(got.here.map((r) => [r.id, r.state])).toEqual([[ID(2), 'waiting'], [ID(1), null]])
    expect(got.earlier.map((r) => r.id)).toEqual([ID(4)])
    expect(got.here[1]).toMatchObject({ line: 'From Google. On an iPhone.', reading: 'Weddings' })
  })
  it('has somebody who came this second, before the next batch', async () => {
    const w = counted()
    await page(w.db).open()
    expect((await nowView(w.db, alex, NOW))!.here).toHaveLength(1)
  })
})

describe('the page’s state', () => {
  const stateOf = async (site: Record<string, unknown>, tables = {}) => (await visitorsView(counted({ site, tables }).db, alex, 'month', NOW)).state
  it('asks once the line is there, and goes on from what was answered', async () => {
    expect(await stateOf({ counting: false, counting_since: null, state: 'setup', seen_at: null })).toBe('no_line')
    expect(await stateOf({ counting: false, counting_since: null })).toBe('ask')
    expect(await stateOf({ counting: false, counting_since: null, counting_asked_at: new Date(NOW).toISOString() })).toBe('later')
    expect(await stateOf({})).toBe('empty')
    expect(await stateOf({}, { site_visit: [maya()] })).toBe('on')
    expect(await stateOf({ counting: false, counting_stopped_at: new Date(NOW).toISOString() }, { site_visit: [maya()] })).toBe('stopped')
  })
})

describe('the buttons', () => {
  it('are for an owner or admin', async () => {
    const w = counted()
    for (const action of [{ do: 'start' }, { do: 'stop' }, { do: 'erase' }, { do: 'keep', days: 30 }] as const) expect(await visitsAct(w.db, sam, action)).toMatchObject({ ok: false, status: 403 })
    expect(w.tables.site_chat[0].counting).toBe(true)
  })
  it('stop, delete everything, start: each for this website alone, and a page already open stays gone', async () => {
    const w = counted()
    w.tables.site_visit.push(visitRow(ID(9), { site_id: SITE2, workspace_id: WS2 }))
    await page(w.db).open()
    expect(await visitsAct(w.db, alex, { do: 'erase' })).toMatchObject({ ok: false, status: 409 })
    await visitsAct(w.db, alex, { do: 'stop' })
    expect((await page(w.db).open()).body).toEqual({ stop: 1 })
    expect(await visitsAct(w.db, alex, { do: 'erase' })).toEqual({ ok: true })
    await w.flush()
    expect(w.tables.site_visit.map((v) => v.id)).toEqual([ID(9)])
    await visitsAct(w.db, alex, { do: 'start' })
    await page(w.db).open()
    await w.flush()
    expect(w.tables.site_visit).toHaveLength(2)
  })
  it('one person’s visits, as text and then gone', async () => {
    const w = counted({ tables: { site_visit: [maya(), visitRow(ID(2))] } })
    const got = (await contactVisits(w.db, alex, MAYA, NOW))!
    expect(got.count).toBe(1)
    expect(got.text).toContain('Visits of Maya Torres')
    expect(got.text).toContain('Came from: Google search')
    expect(got.canDelete).toBe(true)
    expect(await deleteContactVisits(w.db, kim, MAYA)).toBeNull()
    expect(await deleteContactVisits(w.db, alex, MAYA)).toBe(1)
    expect(w.tables.site_visit.map((v) => v.id)).toEqual([ID(2)])
  })
})

describe('the pass', () => {
  const run = async (w: ReturnType<typeof counted>, hourly = true) => visitsPass(w.db, [(await siteById(w.db, SITE))!], { now: () => NOW, hourly })
  it('marks a page nobody ever had on a screen as no person’s, unless they got in touch', async () => {
    const quiet = { seconds: 0, last_seen_at: new Date(NOW - 11 * 60_000).toISOString() }
    const w = counted({ tables: { site_visit: [visitRow(ID(1), quiet), visitRow(ID(2), { seconds: 0 }), visitRow(ID(3))] } })
    vi.spyOn(console, 'error')
    await run(w, false)
    expect(w.tables.site_visit.map((v) => v.robot)).toContain(null)
    expect(w.tables.site_visit[1].robot).toBeNull()
  })
})

describe('who it was', () => {
  const headers = (ip = '203.0.113.7') => new Headers({ 'x-real-ip': ip, 'user-agent': IPHONE })
  it('a chat in the same browser is that visit’s, without a pass', async () => {
    const w = counted()
    await page(w.db).open()
    await touchVisit(w.db, { workspaceId: WS }, 'booked', headers(), null, { booking_id: ID(5) }, NOW)
    expect(w.tables.site_visit[0]).toMatchObject({ touched: ['booked'], booking_id: ID(5) })
  })
  it('another connection is nobody’s, and another website’s pass isn’t taken', async () => {
    const w = counted()
    Object.assign(w.tables.site_chat[1], { counting: true })
    const { v } = (await page(w.db).open()).body
    await touchVisit(w.db, { workspaceId: WS }, 'form', headers('203.0.113.8'), null, { entry_id: ID(5) }, NOW)
    await touchVisit(w.db, { workspaceId: WS2 }, 'form', headers('203.0.113.8'), v, { entry_id: ID(6) }, NOW)
    expect(w.tables.site_visit[0].touched).toEqual([])
  })
  it('somebody counted in the totals only adds one to them, and no more', async () => {
    const w = counted()
    await touchVisit(w.db, { workspaceId: WS }, 'chat', headers('203.0.113.8'), 'only', { thread_id: ID(5) }, NOW)
    await w.flush()
    expect(w.days()).toEqual([{ workspace_id: WS, site_id: SITE, day: '2027-01-05', kind: 'all', touched: 1 }])
  })
  it('a message is sent whatever becomes of the visit', async () => {
    const w = counted()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const rpc = w.db.rpc.bind(w.db)
    vi.spyOn(w.db, 'rpc').mockImplementation(((fn: string, a: never) => (fn.startsWith('site_visit') ? Promise.reject(new Error('down')) : rpc(fn as never, a))) as never)
    const out = await browser(w.db).say('Do you do weddings?')
    expect(out.status).toBe(200)
    expect(w.tables.site_chat_message).toHaveLength(1)
  })
  it('the chat hands its visit over, and a trial of it doesn’t', async () => {
    const w = counted()
    const { v } = (await page(w.db, { ip: '203.0.113.99' }).open()).body
    await browser(w.db, { origin: ORIGIN }).say('Do you do weddings?', { visit: v })
    expect(w.tables.site_visit[0]).toMatchObject({ touched: ['chat'], thread_id: w.tables.site_chat_thread[0].id })
    const trial = counted()
    const p = (await page(trial.db).open()).body.v
    await browser(trial.db, { trial: ALEX }).say('Do you do weddings?', { visit: p })
    await trial.flush()
    expect(trial.tables.site_visit[0].touched).toEqual([])
  })
})

describe('the figures in words', () => {
  it('places: three towns, the rest of the country, and other countries', () => {
    const at = (town: string | null, people: number, country = 'US', region = 'New York') => ({ town, region, country, people })
    expect(placesOf([at('Hudson', 40), at('Albany', 20), at('Troy', 9), at('Ghent', 3), at(null, 2), at('Toronto', 4, 'CA', 'Ontario')])).toEqual([{ name: 'Hudson', people: 40 }, { name: 'Albany', people: 20 }, { name: 'Troy', people: 9 }, { name: 'Elsewhere in the US', people: 5 }, { name: 'Other countries', people: 4 }])
    expect(placesOf([at('Columbus', 5, 'US', 'Ohio'), at('Columbus', 3, 'US', 'Georgia')]).map((p) => p.name)).toEqual(['Columbus, Ohio', 'Columbus, Georgia'])
    expect(placesOf([])).toEqual([])
  })
  it('the busiest month needs three whole ones, and says no reason it can’t know', () => {
    const m = (month: string, visits: number, google = false) => ({ month, visits, google })
    expect(stoodOut([m('2026-11', 10), m('2026-12', 50), m('2027-01', 5)], new Map(), '2027-01', '2026-11')).toEqual([])
    const year = [m('2026-09', 900, true), m('2026-10', 30, true), m('2026-11', 40), m('2026-12', 50), m('2027-01', 5)]
    expect(stoodOut(year, new Map([['2026-09', 'google']]), '2027-01', '2026-11').map((s) => [s.month, s.line])).toEqual([['2026-09', '900 visits'], ['2026-10', '30 visits']])
  })
})

describe('what the reviews found', () => {
  it('putting the line back leaves the website’s other chat and our own switch alone', async () => {
    const w = counted({ site: { state: 'off', other_chat: 'Otherchat' } })
    vi.mocked(getLiveSite).mockResolvedValue({ connectedBy: ALEX, provider: 'github' } as never)
    const start = vi.fn(async () => ({ success: true }))
    vi.mocked(startEdit).mockImplementation(start as never)
    expect(await visitsAct(w.db, alex, { do: 'put_back' })).toEqual({ ok: true })
    const request = (start.mock.calls as unknown as Array<[unknown, unknown, { request: string }]>)[0][2].request
    expect(request).toContain('site.js')
    expect(request).not.toContain('Otherchat')
    expect(w.tables.site_chat[0].state).toBe('off')
    vi.mocked(getLiveSite).mockResolvedValue(null)
  })
  it('a contact this member may not see can’t be told from nobody', async () => {
    const w = counted({ tables: { site_visit: [visitRow(ID(1), { contact_id: PRIYA })] } })
    expect((await visitView(w.db, sam, { id: ID(1) }, NOW))!.until).not.toBeNull()
  })
  const code = (connectedBy: string) => ({ connectedBy, provider: 'github', siteUrl: null }) as never
  it('offers a change to the website’s code only to who connected it', async () => {
    const w = counted({ tables: { site_visit: [maya()] } })
    vi.mocked(getLiveSite).mockResolvedValueOnce(code(ALEX)).mockResolvedValueOnce(code(SAM))
    expect((await visitorsView(w.db, alex, 'month', NOW)).github).toBe(true)
    expect((await visitorsView(w.db, alex, 'month', NOW)).github).toBe(false)
  })
  it('says the line is gone before anybody was counted, too', async () => {
    const w = counted({ site: { gone_at: new Date(NOW - 3_600_000).toISOString() } })
    expect(await visitorsView(w.db, alex, 'month', NOW)).toMatchObject({ state: 'empty', gone: { usual: null } })
  })
  it('says how many are in the totals and not in the list', async () => {
    const day = (d: string, n: number) => ({ site_id: SITE, workspace_id: WS, day: d, kind: 'all', key: '', only_visits: n })
    const today = new Date(NOW).toISOString().slice(0, 10)
    const w = counted({ tables: { site_visit: [maya()], site_day: [day(today, 5), day('2020-01-01', 9)] } })
    expect(await visitList(w.db, alex, { range: 'month', touched: false }, NOW)).toMatchObject({ total: 1, only: 5 })
  })
  it('a chat’s own visit is kept apart from a later one of the same person', async () => {
    const later = visitRow(ID(2), { contact_id: MAYA, source: 'instagram', started_at: new Date(NOW - 60_000).toISOString(), last_seen_at: new Date(NOW).toISOString() })
    const w = counted({ tables: { site_visit: [maya(), later] } })
    const first = (await visitView(w.db, alex, { id: ID(1) }, NOW))!
    expect(first.own[0]).toMatchObject({ kind: 'came', source: 'google' })
    expect(first.before).toBeNull()
    expect((await visitView(w.db, alex, { id: ID(2) }, NOW))!).toMatchObject({ before: { source: 'google' }, own: [{ source: 'instagram' }] })
  })
})
