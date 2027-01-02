/** What a page may say of itself, and what is kept of it. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KEY2, NOW, ORIGIN2, SITE, SITE2, WS, WS2 } from '@/lib/site-chat/__tests__/fixtures'
import { pathOf, titleOf } from '../count'
import { touchVisit } from '../link'
import { forgetDeleted } from '../queue'
import { VISITS } from '../types'
import { counted, IPHONE, MAC, page } from './fixtures'

beforeEach(() => {
  vi.stubEnv('RUN_SKILL_INTERNAL_SECRET', 'test-secret')
  vi.stubEnv('SITE_CHAT_WORKSPACES', '*')
  vi.stubEnv('SITE_VISITS_WORKSPACES', '*')
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('a visit', () => {
  it('is one visit over its pages, with where from, where, and on what', async () => {
    const w = counted()
    const first = await page(w.db).open({ r: 'www.google.com', t: 'Flowers | Fernhill Studio' })
    expect(first.status).toBe(200)
    vi.setSystemTime(NOW + 40_000)
    const second = page(w.db)
    await second.open({ p: '/weddings?secret=1#x', t: 'Weddings | Fernhill Studio', r: 'fernhill.example' })
    await second.say({ p: '/weddings', t: 'Weddings | Fernhill Studio', s: 30, v: first.body.v })
    await w.flush()
    expect(w.tables.site_visit).toHaveLength(1)
    expect(w.tables.site_visit[0]).toMatchObject({ workspace_id: WS, site_id: SITE, source: 'google', town: 'Hudson', country: 'US', device_name: 'An iPhone', first_path: '/', seconds: 30, pages: 2 })
    expect(w.tables.site_page_view.map((p) => [p.path, p.title])).toEqual([['/', 'Front page'], ['/weddings', 'Weddings']])
  })
  it('ends after half an hour without a word; the next one is another', async () => {
    const w = counted()
    await page(w.db).open()
    vi.setSystemTime(NOW + VISITS.quietMs - 1000)
    await page(w.db).open()
    await w.flush()
    expect(w.tables.site_visit).toHaveLength(1)
    vi.setSystemTime(NOW + 2 * VISITS.quietMs)
    await page(w.db).open()
    await w.flush()
    expect(w.tables.site_visit).toHaveLength(2)
  })
  it('nothing written anywhere has the address or the browser’s name', async () => {
    const w = counted()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    await page(w.db, { ip: '203.0.113.77' }).open()
    await w.flush()
    const all = JSON.stringify([w.tables.site_visit, w.tables.site_page_view, w.tables.site_day, w.calls, log.mock.calls])
    expect(all).not.toContain('203.0.113')
    expect(all).not.toContain('AppleWebKit')
  })
  it('two connections are two people; the same one on two websites is nobody we could match', async () => {
    const w = counted({ tables: {} })
    Object.assign(w.tables.site_chat[1], { counting: true, counting_since: '2026-12-01T12:00:00Z', visit_keep_days: 90 })
    await page(w.db).open()
    await page(w.db, { ip: '203.0.113.8' }).open()
    await page(w.db, { key: KEY2, origin: ORIGIN2 }).open()
    await w.flush()
    expect(new Set(w.tables.site_visit.map((v) => v.visitor)).size).toBe(3)
    expect(w.tables.site_visit.map((v) => v.workspace_id)).toEqual([WS, WS, WS2])
  })
  it('a pass opens nothing of another website’s, and a made-up one is no pass', async () => {
    const w = counted()
    Object.assign(w.tables.site_chat[1], { counting: true, counting_since: '2026-12-01T12:00:00Z' })
    const mine = (await page(w.db).open()).body.v!
    await w.flush()
    const theirs = await page(w.db, { key: KEY2, origin: ORIGIN2, ip: '203.0.113.8' }).open({ v: mine, p: '/stolen' })
    await page(w.db, { ip: '203.0.113.9' }).open({ v: `${mine.split('.')[0]}.${'x'.repeat(27)}`, p: '/made-up' })
    await w.flush()
    expect(theirs.body.v).not.toBe(mine)
    expect(w.tables.site_page_view.filter((p) => p.visit_id === mine.split('.')[0]).map((p) => p.path)).toEqual(['/'])
    expect(w.tables.site_visit.filter((v) => v.site_id === SITE2)).toHaveLength(1)
  })
  it('somebody whose visit was just deleted is counted again with their next page', async () => {
    const w = counted()
    await page(w.db).open()
    await w.flush()
    w.tables.site_visit.length = 0
    forgetDeleted(SITE)
    await page(w.db).open()
    await w.flush()
    expect(w.tables.site_visit).toHaveLength(1)
  })
  it('keeps a tap on the phone number and a form, and nothing else a page says it did', async () => {
    const w = counted()
    const p = page(w.db)
    const { v } = (await p.open()).body
    for (const a of ['called', 'form', 'booked', '<script>']) await p.say({ v, a })
    await w.flush()
    expect((w.tables.site_page_view[0].did as Array<{ what: string }>).map((d) => d.what)).toEqual(['called', 'form'])
  })
})

describe('the totals only', () => {
  const only = async (over: Parameters<typeof page>[1], body = {}) => {
    const w = counted()
    const out = await page(w.db, over).open({ r: 'www.instagram.com', p: '/weddings', t: 'Weddings', ...body })
    await w.flush()
    return { w, out }
  }
  it.each([
    ['Germany', { deps: { place: () => ({ town: 'Berlin', region: null, country: 'DE' }) } }, {}],
    ['the UK', { deps: { place: () => ({ town: 'Leeds', region: null, country: 'GB' }) } }, {}],
    ['a country we can’t tell', { deps: { place: () => ({ town: null, region: null, country: null }) } }, {}],
    ['a browser that asks not to be tracked', { headers: { 'sec-gpc': '1' } }, {}],
    ['a page that says so', {}, { g: 1 }],
  ])('%s: the day’s numbers, and no visit', async (_, over, body) => {
    const { w, out } = await only(over, body)
    expect(out.body).toEqual({ only: 1 })
    expect(w.tables.site_visit).toEqual([])
    expect(w.tables.site_page_view).toEqual([])
    expect(w.days().map((d) => [d.kind, d.key, d.visits])).toEqual([['all', undefined, 1], ['source', 'instagram', 1], ['page', '/weddings', 1]])
    expect(JSON.stringify(w.days())).not.toMatch(/Berlin|Leeds|visitor/)
  })
  it('their second page is a page, not another visit', async () => {
    const { w } = await only({ headers: { 'sec-gpc': '1' } }, { r: 'fernhill.example' })
    expect(w.days().map((d) => d.kind)).toEqual(['page'])
  })
})

describe('who is left out', () => {
  it.each([
    ['a robot', { browser: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' }, {}],
    ['a browser with no name', { browser: ' ' }, {}],
    ['a browser driven by a program', {}, { w: 1 }],
    ['a computer in a data center', { deps: { hosting: () => true } }, {}],
  ])('%s: told to stop, and only added to how many were', async (_, over, body) => {
    const w = counted()
    const p = page(w.db, over)
    expect((await p.open(body)).body).toEqual({ stop: 1 })
    await p.say(body)
    await w.flush()
    expect(w.tables.site_visit).toEqual([])
    expect(w.days()).toMatchObject([{ kind: 'all', left_out: 1 }])
  })
  it('more pages in a minute than a person opens', async () => {
    const w = counted()
    for (let i = 0; i < VISITS.pagesPerMinute; i++) expect((await page(w.db).open()).body.v).toBeTruthy()
    expect((await page(w.db).open()).body).toEqual({ stop: 1 })
    await w.flush()
    expect(w.tables.site_visit[0].robot).toBe('fast')
  })
})

describe('what is refused', () => {
  it('a key nobody has, another website’s address, none at all, and counting that is off', async () => {
    const w = counted()
    expect((await page(w.db, { key: 'z'.repeat(24) }).open()).status).toBe(404)
    expect((await page(w.db, { key: 'nonsense!' }).open()).status).toBe(404)
    for (const origin of [ORIGIN2, 'https://fernhill.example.evil.example', null]) {
      const out = await page(w.db, { origin }).open()
      expect(out.status).toBe(403)
      // Readable, so the page knows to stop asking; there is nothing in it.
      expect(out.headers.get('access-control-allow-origin')).toBe(origin)
      expect(out.body).toEqual({})
    }
    expect((await page(w.db, { deps: { on: () => false } }).open()).body).toEqual({ stop: 1 })
    const off = counted({ site: { counting: false } })
    expect((await page(off.db).open()).body).toEqual({ stop: 1 })
    await off.flush()
    expect([off.tables.site_visit, off.tables.site_day]).toEqual([[], []])
  })
  it('a body that is no page, or too long', async () => {
    const w = counted()
    const p = page(w.db)
    for (const body of ['', '[]', '{"k":"x"}', 'null', JSON.stringify({ k: 'view000000', p: 'https://x.example' }), JSON.stringify({ k: 'view000000', p: '/', t: 'x'.repeat(VISITS.bytes) })]) expect((await p.say(body)).status, body.slice(0, 30)).toBe(400)
    await w.flush()
    expect(w.tables.site_visit).toEqual([])
  })
  it('one sender, past 300 in a minute; others and the next minute are free', async () => {
    const w = counted()
    const p = page(w.db)
    const { v } = (await p.open()).body
    for (let i = 1; i < VISITS.perMinute; i++) await p.say({ v })
    expect((await p.say({ v })).status).toBe(429)
    expect((await page(w.db, { ip: '203.0.113.8' }).open()).status).toBe(200)
    vi.setSystemTime(NOW + 60_000)
    expect((await p.say({ v })).status).toBe(200)
  })
  it('a flood: past the day’s room only the totals go on, and the page is told', async () => {
    const w = counted()
    await page(w.db).open()
    const held = (globalThis as unknown as { __niVisits: { days: Map<string, { day: string; views: number }> } }).__niVisits
    held.days.get(SITE)!.views = VISITS.viewsPerDay
    expect((await page(w.db, { ip: '203.0.113.8' }).open()).body).toEqual({ only: 1 })
    expect(w.tables.site_chat[0].visits_full_on).toBe('2027-01-05')
  })
  it('a database that is down costs the page an answer, nothing more', async () => {
    const w = counted()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(w.db, 'from').mockImplementation(() => { throw new Error('down') })
    expect((await page(w.db, { browser: MAC }).open()).status).toBe(500)
    expect(JSON.stringify(log.mock.calls)).not.toContain(IPHONE)
  })
})

describe('a page’s path and title', () => {
  it('loses what could be somebody’s', () => {
    expect(pathOf('/quote/sam@example.com/?a=1')).toBe('/quote/…')
    expect(pathOf('/reset/A1b2C3d4E5f6G7h8I9j0K1l2M3')).toBe('/reset/…')
    expect(pathOf('/our-long-page-name-for-weddings-and-more')).toBe('/our-long-page-name-for-weddings-and-more')
    expect(pathOf('/caf%C3%A9/')).toBe('/café')
    expect(pathOf('/%E0%A4%A')).toBe('/%E0%A4%A')
    for (const v of ['weddings', 4, null, undefined]) expect(pathOf(v)).toBeNull()
  })
  it('is the page’s own part', () => {
    expect(titleOf('Weddings | Fernhill Studio', '/weddings', 'Fernhill Studio')).toBe('Weddings')
    expect(titleOf('Fernhill Studio – Weddings', '/weddings', 'Fernhill Studio')).toBe('Weddings')
    expect(titleOf('Fernhill Studio', '/about', 'Fernhill Studio')).toBe('Fernhill Studio')
    expect(titleOf('', '/about', 'Fernhill Studio')).toBeNull()
    expect(titleOf('Anything', '/', 'Fernhill Studio')).toBe('Front page')
  })
})

describe('what somebody could do with it', () => {
  const refuse = (w: ReturnType<typeof counted>, fn: string, bad: (rows: Array<Record<string, unknown>>) => boolean, code = '22P02') => {
    const was = w.db.rpc.bind(w.db) as unknown as (f: string, a: Record<string, never>) => Promise<unknown>
    vi.spyOn(w.db, 'rpc').mockImplementation(((f: string, a: Record<string, never>) => (f === fn && bad([...((a.p_visits ?? []) as never[]), ...((a.p_rows ?? []) as never[])]) ? Promise.resolve({ data: null, error: { code, message: 'no' } }) : was(f, a))) as never)
  }
  it('one that can’t be written costs nobody else theirs, and starts again with its next page', async () => {
    const w = counted()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let broken = true
    refuse(w, 'site_visit_write', (rows) => broken && rows.some((r) => r.first_path === '/bad'))
    for (let i = 0; i < 5; i++) await page(w.db, { ip: `203.0.113.${i + 10}` }).open()
    const bad = page(w.db, { ip: '203.0.113.99' })
    const { v } = (await bad.open({ p: '/bad' })).body
    await w.flush()
    expect(w.tables.site_visit).toHaveLength(5)
    broken = false
    const next = (await page(w.db, { ip: '203.0.113.99' }).open({ v })).body.v
    await w.flush()
    expect(next).not.toBe(v)
    expect(w.tables.site_visit).toHaveLength(6)
  })
  it('a database away for a moment is asked once more', async () => {
    const w = counted()
    let times = 0
    refuse(w, 'site_visit_write', () => times++ === 0, '57P01')
    await page(w.db).open()
    await w.flush()
    expect(w.tables.site_visit).toHaveLength(1)
  })
  it('half an emoji is never kept', () => {
    expect(titleOf(`${'x'.repeat(159)}🌷`, '/a', 'Fernhill Studio')).toBe('x'.repeat(159))
    expect(titleOf('Tulips 🌷', '/a', 'Fernhill Studio')).toBe('Tulips 🌷')
    expect(pathOf('/\ud83d')).toBe('/')
  })
  it('a page that doesn’t say it is new is counted as new all the same', async () => {
    const w = counted()
    const { v } = (await page(w.db).open()).body
    let out = {}
    for (let i = 0; i < VISITS.pagesPerMinute; i++) out = (await page(w.db).say({ v })).body
    expect(out).toEqual({ stop: 1 })
    const held = (globalThis as unknown as { __niVisits: { days: Map<string, { views: number }> } }).__niVisits
    expect(held.days.get(SITE)!.views).toBe(VISITS.pagesPerMinute + 1)
  })
  it('no page is read for longer than its visit, and an old pass goes on with nothing', async () => {
    const w = counted()
    const p = page(w.db)
    const { v } = (await p.open()).body
    vi.setSystemTime(NOW + 60_000)
    await p.say({ v, s: 86_400 })
    await w.flush()
    expect(w.tables.site_page_view[0].seconds).toBe(65)
    vi.setSystemTime(NOW + 60_000 + VISITS.quietMs)
    expect((await p.say({ v, s: 86_400 })).body.v).not.toBe(v)
    await w.flush()
    expect(w.tables.site_visit).toHaveLength(2)
  })
  it('made-up addresses and sources stop adding to the day’s totals; the count goes on', async () => {
    const w = counted()
    for (let i = 0; i < VISITS.keysPerDay; i++) await page(w.db, { ip: `203.0.${i >> 8}.${i & 255}`, headers: { 'sec-gpc': '1' } }).open({ p: `/made-up-${i}`, u: [`tag-${i}`, '', ''] })
    await w.flush()
    const of = (kind: string) => w.days().filter((d) => d.kind === kind).length
    expect(of('page') + of('source')).toBe(VISITS.keysPerDay)
    expect(of('all')).toBe(VISITS.keysPerDay)
  })
  it('somebody we keep no visit of got in touch once, however much they write', async () => {
    const w = counted()
    const site = (await import('@/lib/site-chat/store')).siteById
    const s = (await site(w.db, SITE))!
    await touchVisit(w.db, s, 'chat', new Headers(), 'only', { thread_id: 't', again: false })
    for (let i = 0; i < 5; i++) await touchVisit(w.db, s, 'chat', new Headers(), 'only', { thread_id: 't', again: true })
    await w.flush()
    expect(w.days()).toMatchObject([{ touched: 1 }])
  })
  it('a database that doesn’t answer holds nobody’s message for more than a second', async () => {
    const w = counted()
    await page(w.db).open()
    vi.spyOn(w.db, 'rpc').mockImplementation((() => new Promise(() => {})) as never)
    const from = performance.now()
    await touchVisit(w.db, (await (await import('@/lib/site-chat/store')).siteById(w.db, SITE))!, 'chat', new Headers(), null, {})
    expect(performance.now() - from).toBeLessThan(1_500)
  })
})
