import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hostingOver, localStore } from '../hosting/local'
import { hostApi, serveSite, type ServeContext } from '../hosting/serve'
import { fillHost } from '../move'
import { insertOld } from '../old/store'
import { checkOwn, connectOwn, linksOf, ownPass, pathOf, removeOwn, setLink, targets, type OwnDeps } from '../own/address'
import { cloudflareNames } from '../own/certificates'
import { linesFor, readRecord } from '../own/dns'
import { ownName } from '../own/names'
import { rereadOld } from '../own/reread'
import { getDomainOf } from '../own/store'
import { readDomainView } from '../own/view'
import { changeAddress, putDraftOnline } from '../publish'
import { contentHash, getSite, getSiteById } from '../store'
import type { CustomerSite, SiteContent } from '../types'
import { ANA, content, sitesDb, WS } from './fixtures'
import { crawl, HOST } from './old-site'

vi.mock('../card', () => ({ closeSiteCard: vi.fn(async () => undefined) }))
vi.mock('@/lib/inngest/client', () => ({ inngest: { send: vi.fn(async () => undefined) } }))

const SITE = 'aaaaaaaa-0000-4000-8000-000000000001'
const OTHER = 'aaaaaaaa-0000-4000-8000-000000000002'
const V1 = 'bbbbbbbb-0000-4000-8000-000000000001'
const DAY = 86_400_000
const T0 = Date.parse('2027-01-04T10:00:00.000Z')

let db: ReturnType<typeof sitesDb>['db']
let tables: ReturnType<typeof sitesDb>['tables']
let dir: string
let clock: number
/** What the public records say: "cname www.fernhill.example" → its lines. */
let dns: Record<string, string[]>
let paidUntil: string
/** What a visitor gets at their address, and whether our own answers. */
let opened: boolean
let up: boolean
const tell = vi.fn(async (..._: unknown[]) => undefined)
const said = () => tell.mock.calls.map((c) => (c[1] as { text: string }).text)
const right = () => Object.assign(dns, { 'cname www.fernhillflowers.example': ['sites.sites.test'], 'a fernhillflowers.example': ['203.0.113.10'] })

const siteRow = (id: string, address: string, c: SiteContent) => ({ id, workspace_id: id === SITE ? WS : `${WS}2`, owner_user_id: ANA, address, status: 'online', told: [], draft: c, draft_hash: contentHash(c), making: null, live_version_id: id === SITE ? V1 : null, publishing_at: null, created_at: '', updated_at: '' })
const site = async () => (await getSite(db, WS)) as CustomerSite
let store: ReturnType<typeof localStore>
let deps: OwnDeps
let ctx: ServeContext

beforeEach(async () => {
  vi.stubEnv('SITES_DOMAIN', 'sites.test')
  vi.stubEnv('SITES_BARE_ADDRESS', '203.0.113.10')
  dir = await mkdtemp(path.join(tmpdir(), 'own-'))
  store = localStore(dir)
  clock = T0
  paidUntil = '2028-01-04T00:00:00Z'
  opened = up = true
  dns = { 'mx fernhillflowers.example': ['10 mail.example'], 'ns fernhillflowers.example': ['ns1.domaincontrol.com'], 'a sites.sites.test': ['198.51.100.7'] }
  tell.mockClear()
  const c = content()
  c.pages.push({ slug: 'weddings', title: 'Weddings', description: '', blocks: [] })
  ;({ db, tables } = sitesDb({ customer_site: [siteRow(SITE, 'fernhill', c), siteRow(OTHER, 'other', c)], customer_site_version: [{ id: V1, site_id: SITE, number: 1, content: c, content_hash: contentHash(c), title: 'One', online_at: '' }] }))
  deps = {
    now: () => clock, tell, ready: () => true, send: async () => undefined, certificates: () => null, open: async () => opened, up: async () => up,
    hosting: () => hostingOver(store),
    ask: async (type, name) => {
      const got = dns[`${type} ${name}`]
      if (got?.[0] === 'timeout') throw Object.assign(new Error('timeout'), { code: 'ETIMEOUT' })
      return got ?? []
    },
    rdap: async () => ({ entities: [{ roles: ['registrar'], vcardArray: ['vcard', [['fn', {}, 'text', 'GoDaddy.com, LLC']]] }], events: [{ eventAction: 'expiration', eventDate: paidUntil }] }),
  }
  ctx = { store, domain: 'sites.test', app: 'https://app.test', key: 'k'.repeat(32) }
  const host = hostingOver(store)
  const page = (body: string) => ({ type: 'text/html; charset=utf-8', body })
  await host.putVersion({ siteId: SITE, versionId: V1, files: [{ path: '/', ...page('front') }, { path: '/weddings', ...page('weddings') }] })
  await host.setOnline({ address: 'fernhill', siteId: SITE, versionId: V1 })
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(dir, { recursive: true, force: true })
})
const visit = (host: string, p = '/', init: RequestInit = {}) => serveSite(new Request(`https://${host}${p}`, { ...init, headers: { host, ...(init.headers as Record<string, string>) } }), ctx)
const connect = async (address = 'fernhillflowers.example') => connectOwn(db, await site(), { address, userId: ANA }, deps)
const look = async () => checkOwn(db, await site(), (await getDomainOf(db, SITE))!, deps)

describe('the name they mean', () => {
  it('is www for a whole domain, and itself for a name under one', () => {
    for (const t of ['fernhill.example', ' https://WWW.Fernhill.example/shop?x=1 ', 'www.fernhill.example.']) expect(ownName(t)).toEqual({ host: 'www.fernhill.example', bare: 'fernhill.example', domain: 'fernhill.example' })
    expect(ownName('shop.fernhill.example')).toEqual({ host: 'shop.fernhill.example', bare: null, domain: 'fernhill.example' })
    expect(ownName('blumen-müller.de')).toMatchObject({ host: 'www.xn--blumen-mller-klb.de' })
  })
  it('is never ours, somebody’s free page, an email address or a number', () => {
    for (const t of ['fernhill.sites.test', 'nativeintelligence.dev', 'app.dial8.ai', 'fernhill.wixsite.com', 'facebook.com/fernhill', 'ana@fernhill.example', '10.0.0.1', 'fernhill', 'a b.example', 'http://u:p@x.example', '']) expect(ownName(t), t).toHaveProperty('error')
  })
})

describe('the lines to change', () => {
  it('are two for a domain and one for a name under it', () => {
    const t = targets()
    expect(linesFor(ownName('fernhill.example') as never, t, null, null)).toEqual([{ type: 'CNAME', name: 'www', value: 'sites.sites.test', ok: false }, { type: 'A', name: '@', value: '203.0.113.10', ok: false }])
    expect(linesFor(ownName('shop.fernhill.example') as never, t, null, null)).toEqual([{ type: 'CNAME', name: 'shop', value: 'sites.sites.test', ok: false }])
  })
  it('say which old one has to go, and know who sold the domain', async () => {
    dns['aaaa fernhillflowers.example'] = ['2001:db8::1']
    await connect()
    const view = (await readDomainView(db, await site()))!
    expect(view).toMatchObject({ host: 'www.fernhillflowers.example', state: 'waiting', registrar: { name: 'GoDaddy' }, linesAt: { name: 'GoDaddy' }, move: null })
    expect(view.lines.at(-1)).toMatchObject({ type: 'AAAA', value: '2001:db8::1', remove: true })
    expect(await readRecord('x.example', { rdap: async () => 'nonsense' })).toBeNull()
    expect(await readRecord('x.example', { rdap: async () => ({ entities: 'x', events: [null] }) })).toMatchObject({ registrar: null, expiresAt: null })
    expect(await readRecord('x.example', { rdap: async () => { throw new Error('away') } })).toBeNull()
  })
})

describe('from the free address to their own', () => {
  it('works once the lines are there, and the free address then sends people on', async () => {
    expect(await connect()).toMatchObject({ ok: true, domain: { state: 'waiting' } })
    expect((await visit('www.fernhillflowers.example')).status).toBe(404)
    expect((await visit('fernhill.sites.test')).status).toBe(200)
    right()
    expect(await look()).toMatchObject({ ok: true, domain: { state: 'on' } })
    expect(said()).toEqual(['www.fernhillflowers.example works: https://www.fernhillflowers.example\nYour free address sends people there.'])
    expect(await (await visit('www.fernhillflowers.example')).text()).toBe('front')
    const on = await visit('fernhill.sites.test', '/weddings?a=1')
    expect([on.status, on.headers.get('location')]).toEqual([302, 'https://www.fernhillflowers.example/weddings?a=1'])
    expect((await visit('fernhillflowers.example')).headers.get('location')).toBe('https://www.fernhillflowers.example/')
    expect(tables.customer_site_proof).toMatchObject([{ domain: 'fernhillflowers.example', kind: 'address' }])
  })
  it('isn’t said to work before a visitor would get it', async () => {
    await connect()
    right()
    deps.open = async () => false
    expect(await look()).toMatchObject({ domain: { state: 'waiting', why: 'certificate' } })
    expect(said()).toEqual([])
    expect((await visit('fernhill.sites.test')).status).toBe(200)
  })
  it('takes copied numbers for a name, as some places do, and never an empty answer', async () => {
    await connect()
    dns['a www.fernhillflowers.example'] = ['198.51.100.7']
    expect(await look()).toMatchObject({ domain: { state: 'on' } })
    dns['a sites.sites.test'] = []
    dns['a www.fernhillflowers.example'] = []
    clock += DAY
    opened = false
    await look()
    expect((await getDomainOf(db, SITE))!.brokenAt).not.toBeNull()
  })
  it('still takes a form sent from the free address', async () => {
    await connect(); right(); await look()
    const res = await serveSite(new Request('https://fernhill.sites.test/send', { method: 'POST', headers: { host: 'fernhill.sites.test', 'content-type': 'application/x-www-form-urlencoded' }, body: 'name=Jon&contact=512-555-0147&message=Hi' }), { ...ctx, fetch: (async () => new Response('{}')) as never })
    expect(res.headers.get('location')).toBe('/thanks')
  })
  it('needs a website that is online', async () => {
    tables.customer_site[0].status = 'draft'
    expect(await connect()).toMatchObject({ ok: false })
  })
})

describe('whose address it is', () => {
  const code = () => tables.customer_site_domain.find((d) => d.site_id === SITE)!.proof_code as string | null
  it('a name that leads here already needs a line only its owner can add', async () => {
    right()
    expect(await connect()).toMatchObject({ domain: { state: 'waiting' } })
    expect((await visit('www.fernhillflowers.example')).status).toBe(404)
    expect((await readDomainView(db, await site()))!.lines.at(-1)).toMatchObject({ type: 'TXT', name: '_native', value: code() })
    dns['txt _native.fernhillflowers.example'] = [code()!]
    expect(await look()).toMatchObject({ domain: { state: 'on' } })
  })
  it('two websites that ask for one name both have to show it', async () => {
    tables.customer_site_domain.push({ site_id: OTHER, host: 'www.fernhillflowers.example', bare: 'fernhillflowers.example', state: 'waiting', seen: { cname: [] }, links: {}, proof_code: null, created_at: new Date(T0).toISOString() })
    await connect()
    expect(code()).toMatch(/^native-site=/)
    right()
    expect(await look()).toMatchObject({ domain: { state: 'waiting' } })
    // The one who asked first is told, and has a code of its own.
    tables.member.push({ ...tables.member[0], workspace_id: `${WS}2` })
    const other = async () => checkOwn(db, (await getSiteById(db, OTHER))!, (await getDomainOf(db, OTHER))!, deps)
    tables.customer_site_domain[0].seen = { cname: [], a: [] }
    expect(await other()).toMatchObject({ domain: { state: 'waiting', why: null } })
    expect(said().at(-1)).toContain('Somebody else asked for www.fernhillflowers.example too')
    expect(tables.customer_site_domain[0].proof_code).toMatch(/^native-site=/)
    expect(tables.customer_site_domain[0].proof_code).not.toBe(code())
  })
  it('one who pointed it here is not held up by somebody who asks later, or asked long ago', async () => {
    await connect()
    right()
    opened = false
    expect(await look()).toMatchObject({ domain: { state: 'waiting', why: 'certificate' } })
    const rival = { site_id: OTHER, host: 'www.fernhillflowers.example', bare: null, state: 'waiting', seen: { cname: [] }, links: {}, proof_code: 'native-site=x', created_at: new Date(T0).toISOString() }
    tables.customer_site_domain.push(rival)
    opened = true
    expect(await look()).toMatchObject({ domain: { state: 'on', proofCode: null } })
  })
  it('a proof from an earlier time doesn’t replace the line', async () => {
    tables.customer_site_proof = [{ site_id: SITE, domain: 'fernhillflowers.example', kind: 'address', created_at: '' }]
    right()
    expect(await connect()).toMatchObject({ domain: { state: 'waiting' } })
    expect(await look()).toMatchObject({ domain: { state: 'waiting' } })
  })
  it('one we registered for them needs no line', async () => {
    right()
    expect(await connectOwn(db, await site(), { address: 'fernhillflowers.example', userId: ANA, ours: true }, deps)).toMatchObject({ domain: { state: 'on' } })
  })
  it('one that works for somebody goes only to who can add the line', async () => {
    await connect()
    tables.customer_site_domain.push({ site_id: OTHER, host: 'www.fernhillflowers.example', bare: null, state: 'on', seen: { cname: [] }, links: {}, proof_code: null, created_at: new Date(T0).toISOString() })
    await store.setName('www.fernhillflowers.example', { siteId: OTHER, address: 'other', to: null, links: {} })
    right()
    await look()
    expect(await look()).toMatchObject({ domain: { state: 'waiting' } })
    expect((await store.name('www.fernhillflowers.example'))!.siteId).toBe(OTHER)
    dns['txt _native.fernhillflowers.example'] = [code()!]
    expect(await look()).toMatchObject({ domain: { state: 'on' } })
    expect((await store.name('www.fernhillflowers.example'))!.siteId).toBe(SITE)
    expect(tables.customer_site_domain).toHaveLength(1)
  })
  it('a name on the host shows only the website that has it', async () => {
    await store.setName('www.fernhillflowers.example', { siteId: OTHER, address: 'fernhill', to: null, links: {} })
    await store.setName('fernhill.sites.test', { siteId: OTHER, address: 'fernhill', to: 'www.elsewhere.example', links: {} })
    expect((await visit('www.fernhillflowers.example')).status).toBe(404)
    expect((await visit('fernhill.sites.test')).status).toBe(200)
  })
})

describe('when it stops, and starts again', () => {
  const on = async () => { await connect(); right(); await look(); tell.mockClear() }
  it('is said after two looks, and the free address is the website again', async () => {
    await on()
    delete dns['cname www.fernhillflowers.example']
    opened = false
    paidUntil = '2027-01-04T00:00:00Z'
    clock += DAY
    expect(await look()).toMatchObject({ domain: { state: 'on' } })
    expect(said()).toEqual([])
    clock += 3_600_000
    expect(await look()).toMatchObject({ domain: { state: 'broken', why: 'expired' } })
    expect(said()[0]).toContain('it ran out at GoDaddy. Renew it there.')
    expect((await visit('fernhill.sites.test')).status).toBe(200)
    right()
    opened = true
    paidUntil = '2028-01-04T00:00:00Z'
    expect(await look()).toMatchObject({ domain: { state: 'on', why: null } })
    expect((await visit('fernhill.sites.test')).status).toBe(302)
  })
  it('is still said when the host was away at that moment, and the free address comes back with it', async () => {
    await on()
    delete dns['cname www.fernhillflowers.example']
    opened = false
    clock += DAY; await look()
    clock += 3_600_000
    const host = hostingOver(store)
    const works = deps.hosting
    deps.hosting = () => ({ ...host, setName: async () => { throw new Error('away') } })
    expect(await look()).toMatchObject({ domain: { state: 'broken' } })
    expect((await visit('fernhill.sites.test')).status).toBe(302)
    deps.hosting = works
    await look()
    expect((await visit('fernhill.sites.test')).status).toBe(200)
  })
  it('counts what a visitor gets: lines nobody can read, or a lost certificate, end the same way', async () => {
    await on()
    opened = false
    dns['cname www.fernhillflowers.example'] = ['timeout']
    clock += DAY; await look()
    clock += 3_600_000
    expect(await look()).toMatchObject({ domain: { state: 'broken', why: 'lines' } })
    right(); opened = true
    expect(await look()).toMatchObject({ domain: { state: 'on' } })
    deps.certificates = () => ({ add: async () => 'c1', ready: async () => null, remove: async () => undefined })
    clock += DAY
    expect(await look()).toMatchObject({ domain: { state: 'on', certificateId: null } })
    opened = false
    await look()
    clock += 3_600_000
    expect(await look()).toMatchObject({ domain: { state: 'broken', why: 'certificate' } })
  })
  it('is left alone when our own address doesn’t answer either, or people still get through', async () => {
    await on()
    delete dns['cname www.fernhillflowers.example']
    opened = up = false
    for (let i = 0; i < 4; i++) { clock += DAY; await look() }
    opened = true
    up = true
    for (let i = 0; i < 4; i++) { clock += DAY; await look() }
    expect((await getDomainOf(db, SITE))!.state).toBe('on')
    expect(said()).toEqual([])
  })
  it('after weeks away it has to be shown again whose it is', async () => {
    await on()
    delete dns['cname www.fernhillflowers.example']
    opened = false
    clock += DAY; await look()
    clock += 3_600_000; await look()
    clock += 20 * DAY; await look()
    right(); opened = true
    expect(await look()).toMatchObject({ domain: { state: 'broken' } })
    expect((await readDomainView(db, await site()))!.lines.at(-1)).toMatchObject({ type: 'TXT', ok: false })
    dns['txt _native.fernhillflowers.example'] = [(await getDomainOf(db, SITE))!.proofCode!]
    expect(await look()).toMatchObject({ domain: { state: 'on' } })
  })
  it('a closed website isn’t looked at, and a look that threw goes to the back of the queue', async () => {
    await on()
    clock += 2 * DAY
    tables.customer_site[0].status = 'offline'
    expect(await ownPass(db, deps)).toMatchObject({ looked: 0 })
    tables.customer_site[0].status = 'online'
    clock += DAY
    deps.certificates = () => { throw new Error('x') }
    await ownPass(db, deps)
    expect(Date.parse(tables.customer_site_domain[0].next_check_at as string)).toBeGreaterThan(clock)
  })
  it('a free address they come back to is the website again', async () => {
    await on()
    const free = { hosting: deps.hosting, ready: () => true, now: () => clock }
    await changeAddress(db, await site(), 'fernhill-two', free)
    await removeOwn(db, await site(), (await getDomainOf(db, SITE))!, deps)
    await changeAddress(db, await site(), 'fernhill', free)
    expect((await visit('fernhill.sites.test')).status).toBe(200)
  })
  it('stopped using while the host is told, it doesn’t stay there', async () => {
    await connect()
    right()
    const host = hostingOver(store)
    let once = true
    deps.hosting = () => ({ ...host, setName: async (l) => { await host.setName(l); if (once) { once = false; await removeOwn(db, await site(), (await getDomainOf(db, SITE))!, deps) } } })
    await look()
    expect((await visit('www.fernhillflowers.example')).status).toBe(404)
    expect((await visit('fernhill.sites.test')).status).toBe(200)
  })
  it('a look that failed says nothing about the address', async () => {
    await on()
    dns['cname www.fernhillflowers.example'] = ['timeout']
    for (let i = 0; i < 4; i++) { clock += DAY; await look() }
    expect((await getDomainOf(db, SITE))!.state).toBe('on')
    expect(said()).toEqual([])
  })
  it('sees when their email lines changed', async () => {
    await on()
    expect((await readDomainView(db, await site()))!.mailChanged).toBe(false)
    dns['mx fernhillflowers.example'] = []
    await look()
    expect((await readDomainView(db, await site()))!.mailChanged).toBe(true)
  })
  it('left again, its names are gone from the host and the certificate service', async () => {
    const remove = vi.fn(async () => undefined)
    deps.certificates = () => ({ add: async () => 'c1', ready: async () => true, remove })
    await on()
    await removeOwn(db, await site(), (await getDomainOf(db, SITE))!, deps)
    expect((await visit('www.fernhillflowers.example')).status).toBe(404)
    expect((await visit('fernhillflowers.example')).status).toBe(404)
    expect((await visit('fernhill.sites.test')).status).toBe(200)
    expect(remove).toHaveBeenCalledWith('c1')
    expect(tables.customer_site_domain_gone).toEqual([])
  })
  it('keeps a name to let go of until the host answered', async () => {
    await on()
    const host = hostingOver(store)
    await removeOwn(db, await site(), (await getDomainOf(db, SITE))!, { ...deps, hosting: () => ({ ...host, dropName: async () => { throw new Error('away') } }) })
    expect(tables.customer_site_domain_gone).toHaveLength(1)
    expect(await ownPass(db, deps)).toMatchObject({ letGo: 1 })
    expect((await visit('www.fernhillflowers.example')).status).toBe(404)
  })
  it('follows a new free address, and is put on another host with its website', async () => {
    await on()
    expect(await changeAddress(db, await site(), 'fernhill-flowers', { hosting: deps.hosting, ready: () => true, now: () => clock })).toMatchObject({ ok: true })
    expect((await visit('www.fernhillflowers.example')).status).toBe(200)
    expect((await visit('fernhill-flowers.sites.test')).status).toBe(302)
    const there = await mkdtemp(path.join(tmpdir(), 'own2-'))
    try {
      const second = localStore(there)
      expect(await fillHost(db, hostingOver(second), {}, { font: async () => new Uint8Array([1]), now: () => clock })).toMatchObject({ online: 1, again: [] })
      ctx = { ...ctx, store: second }
      expect((await visit('www.fernhillflowers.example')).status).toBe(200)
      expect((await visit('fernhill-flowers.sites.test')).status).toBe(302)
    } finally {
      await rm(there, { recursive: true, force: true })
    }
  })
})

describe('moving from the old website', () => {
  const IMPORT = 'cccccccc-0000-4000-8000-000000000001'
  beforeEach(async () => {
    const p = (path: string, title: string, lines: string[]) => ({ url: `https://${HOST}${path}`, title, state: 'read' as const, kind: 'page' as const, data: { lines, images: [], links: [], forms: 0, signIn: false, shop: false, date: null } })
    const old = await insertOld(db, { siteId: SITE, userId: ANA, url: `https://${HOST}/`, host: HOST, state: 'used', look: {} as never, robots: null, retryAt: null, pages: [p('/', 'Front page', []), p('/weddings-2/', 'Wedding Flowers', ['# Weddings']), p('/index.php?page_id=7', 'Our Blog', []), p('/about-us/', 'About Us', ['We opened in 1998.'])] })
    tables.customer_site_import[0].id = IMPORT
    for (const row of tables.customer_site_import_page) row.import_id = IMPORT
    expect(old.host).toBe(HOST)
    for (const row of [tables.customer_site[0], tables.customer_site_version[0]]) {
      const c = (row.draft ?? row.content) as SiteContent
      c.from = { id: IMPORT, host: HOST }
    }
  })
  it('keeps every old link: to its new page, or to "this page is gone"', async () => {
    const send = vi.fn(async () => undefined)
    deps.send = send
    await connect()
    expect(send).toHaveBeenCalledWith({ name: 'sites/own-reread', data: { siteId: SITE } })
    const d = (await getDomainOf(db, SITE))!
    expect(await setLink(db, await site(), d, { from: '/weddings-2', to: 'weddings' }, deps)).toMatchObject({ ok: true })
    expect(await setLink(db, await site(), d, { from: '/nothing', to: 'weddings' }, deps)).toMatchObject({ ok: false })
    expect(await setLink(db, await site(), d, { from: '/weddings-2', to: 'nowhere' }, deps)).toMatchObject({ ok: false })
    const other = (await getDomainOf(db, SITE))!
    await setLink(db, await site(), other, { from: '/index.php?page_id=7', to: null }, deps)
    right()
    await look()
    const at = async (p: string) => { const r = await visit(HOST, p); return [r.status, r.headers.get('location')] }
    expect(await at('/weddings-2/')).toEqual([301, '/weddings'])
    expect(await at('/index.php?page_id=7')).toEqual([410, null])
    expect(await at('/weddings?utm_source=x')).toEqual([200, null])
    expect(await at('/never-was')).toEqual([404, null])
    expect(await at('/caf%C3%A9')).toEqual([404, null])
  })
  it('a link to a page that is gone from the new website says so', async () => {
    await connect()
    await setLink(db, await site(), (await getDomainOf(db, SITE))!, { from: '/weddings-2', to: 'weddings' }, deps)
    const without = { ...content(), from: { id: IMPORT, host: HOST } } as SiteContent
    expect((await linksOf(db, (await getDomainOf(db, SITE))!, without)).find((l) => l.from === '/weddings-2')!.to).toBeNull()
  })
  it('two days on, says the old website can go', async () => {
    await connect(); right(); await look(); tell.mockClear()
    clock += DAY; await look()
    expect(said()).toEqual([])
    dns['a fernhillflowers.example'] = ['198.51.100.99']
    clock += 2 * DAY; await look()
    expect(said()).toEqual([])
    expect((await readDomainView(db, await site()))!.lines.filter((l) => !l.ok)).toMatchObject([{ type: 'A', name: '@' }])
    right()
    await look()
    expect(said()[0]).toContain('you can stop paying for the old website')
    clock += DAY; await look()
    expect(said()).toHaveLength(1)
  })
  it('reads the old website once more, and shows only what is new there', async () => {
    await connect()
    tables.customer_site_import_page = tables.customer_site_import_page.filter((r) => r.title === 'About Us')
    tables.customer_site_import_page[0].url = `https://${HOST}/about-us/`
    const web = crawl({ '/about-us/': { status: 200, body: '<html><title>About</title><body><p>We opened in 1998.</p><p>Closed on Mondays from February.</p></body></html>' } })
    await rereadOld(db, SITE, { ...deps, fetch: web.fetch, sleep: async () => undefined })
    expect((await readDomainView(db, await site()))!.move!.changed).toEqual([{ title: 'About Us', lines: ['Closed on Mondays from February.'] }])
  })
  it('says nothing is new there when the address leads here already, or the page is another one now', async () => {
    await connect()
    tables.customer_site_import_page = tables.customer_site_import_page.filter((r) => r.title === 'About Us')
    const page = { status: 200, body: '<html><title>New</title><body><p>Words of the new website itself.</p></body></html>' }
    const read = (pages: Parameters<typeof crawl>[0]) => rereadOld(db, SITE, { ...deps, fetch: crawl(pages).fetch, sleep: async () => undefined })
    await read({ '/about-us/': { status: 301, headers: { location: '/other' } }, '/other': page } as never)
    expect((await readDomainView(db, await site()))!.move!.changed).toEqual([])
    right()
    await read({ '/about-us/': page })
    expect((await readDomainView(db, await site()))!.move!.changed).toEqual([])
  })
  it('keeps the links as they were written', () => {
    expect(pathOf('https://a.example/shop/')).toBe('/shop')
    expect(pathOf('https://a.example/?page_id=3#x')).toBe('/?page_id=3')
    expect(pathOf('file:1/x')).not.toBe('/')
  })
})

describe('what the host lets in', () => {
  const call = (p: string, init: RequestInit = {}, host = 'host.sites.test', key = ctx.key) => hostApi(new Request(`https://${host}/__host/${p}`, { ...init, headers: { host, authorization: `Bearer ${key}` } }), ctx)
  const line = { siteId: SITE, address: 'fernhill', to: null, links: {} }
  it('takes a name only with the key, and only a line that leads nowhere else', async () => {
    const put = (body: unknown, key?: string) => call('names/www.fernhillflowers.example', { method: 'PUT', body: JSON.stringify(body) }, undefined, key)
    expect((await put(line, 'wrong'))!.status).toBe(401)
    for (const bad of [null, {}, { ...line, siteId: 'x' }, { ...line, to: 'https://evil.example/' }, { ...line, links: { '/a': '//evil.example' } }, { ...line, links: { '/a': 'https://evil.example' } }, { ...line, links: { a: '' } }, { ...line, address: '../x' }]) expect((await put(bad))!.status, JSON.stringify(bad)).toBe(400)
    expect((await call('names/..%2F..%2Fx', { method: 'PUT', body: JSON.stringify(line) }))!.status).toBe(404)
    expect((await put(line))!.status).toBe(200)
    // Not reachable on the customer's own name.
    expect((await call('waiting', {}, 'www.fernhillflowers.example'))!.status).toBe(404)
    expect((await call(`names/www.fernhillflowers.example?site=${OTHER}`, { method: 'DELETE' }))!.status).toBe(200)
    expect(await store.name('www.fernhillflowers.example')).not.toBeNull()
  })
  it('answers whether a name may have a certificate', async () => {
    const may = async (d: string) => (await call(`ask?domain=${d}`, {}, undefined, ''))!.status
    expect(await may('www.fernhillflowers.example')).toBe(404)
    await store.setName('www.fernhillflowers.example', line)
    expect(await may('www.fernhillflowers.example')).toBe(200)
    expect(await may('fernhill.sites.test')).toBe(200)
  })
})

describe('the certificate service', () => {
  it('is asked once for a name, and only an active certificate counts', async () => {
    const names: Array<{ id: string; hostname: string; status: string; ssl: { status: string } }> = []
    const asked: string[] = []
    const api = cloudflareNames({ zone: 'z', token: 't', fetch: (async (url: string, init: RequestInit = {}) => {
      asked.push(`${init.method ?? 'GET'} ${url.split('/zones/z/')[1]}`)
      if (init.method === 'POST') names.push({ id: 'n1', hostname: (JSON.parse(String(init.body)) as { hostname: string }).hostname, status: 'pending', ssl: { status: 'pending_validation' } })
      if (init.method === 'DELETE') return new Response('{}', { status: 404 })
      const list = url.includes('?hostname=')
      return Response.json({ result: init.method === 'POST' || !list ? names[0] : names })
    }) as typeof fetch })
    expect(await api.add('www.a.example')).toBe('n1')
    expect(await api.add('www.a.example')).toBe('n1')
    expect(asked.filter((a) => a.startsWith('POST'))).toHaveLength(1)
    expect(await api.ready('n1')).toBe(false)
    names[0].status = 'active'
    expect(await api.ready('n1')).toBe(false)
    names[0].ssl.status = 'active'
    expect(await api.ready('n1')).toBe(true)
    await api.remove('gone')
    names[0].hostname = 'xwww.a.example'
    names.push({ id: 'n2', hostname: 'www.a.example', status: 'active', ssl: { status: 'active' } })
    expect(await api.add('www.a.example')).toBe('n2')
  })
})

it('a new version sends the old links after it', async () => {
  await connect(); right(); await look()
  const before = (await getDomainOf(db, SITE))!.toldHost
  const s = await site()
  expect(await putDraftOnline(db, s, { contentHash: s.draftHash!, userId: ANA, saidYes: 'app' }, { hosting: deps.hosting, ready: () => true, unpaid: async () => false, font: async () => new Uint8Array([1]) })).toMatchObject({ ok: true })
  expect((await getDomainOf(db, SITE))!.toldHost).toBe(before)
  expect((await visit('www.fernhillflowers.example')).status).toBe(200)
})
