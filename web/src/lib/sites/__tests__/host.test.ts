/** The host, over both of its stores: files on disk, and the Cloudflare Worker's bucket (deploy/sites/worker.ts). */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bucketStore } from '../../../../../deploy/sites/worker'
import { hostingOver, localStore } from '../hosting/local'
import { deliverHeld, hostApi, serveSite, type ServeContext } from '../hosting/serve'
import { remoteHosting } from '../hosting/remote'
import type { SiteStore } from '../hosting/types'
import { renderFiles, TRAP_FIELD } from '../render'
import { fakeBucket } from './fake-bucket'
import { content } from './fixtures'

const SITE = 'aaaaaaaa-0000-4000-8000-000000000001'
const V1 = 'bbbbbbbb-0000-4000-8000-000000000001'
const V2 = 'bbbbbbbb-0000-4000-8000-000000000002'
const DOMAIN = 'sites.test'

describe.each(['disk', 'bucket'])('the host on a %s', (kind) => {
  let dir: string
  let store: SiteStore
  let app: ReturnType<typeof vi.fn>
  let ctx: ServeContext
  let clock: number
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'sites-'))
    store = kind === 'disk' ? localStore(dir) : bucketStore(fakeBucket())
    app = vi.fn(async () => new Response('{}', { status: 200 }))
    clock = Date.parse('2026-12-30T10:00:00.000Z')
    ctx = { store, domain: DOMAIN, app: 'https://app.test', key: 'k'.repeat(32), fetch: app as unknown as typeof fetch, now: () => clock }
    const hosting = hostingOver(store)
    for (const [versionId, headline] of [[V1, 'The first one.'], [V2, 'The second one.']] as const) {
      const c = content()
      const top = c.pages[0].blocks[0]
      if (top.type === 'top') top.headline = headline
      await hosting.putVersion({ siteId: SITE, versionId, files: renderFiles(c, 'https://app.test/r') })
    }
    await hosting.setOnline({ address: 'fernhill', siteId: SITE, versionId: V1 })
  })
  afterEach(() => rm(dir, { recursive: true, force: true }))

  const ask = (p = '/', init: RequestInit & { host?: string } = {}) => serveSite(new Request(`https://${init.host ?? `fernhill.${DOMAIN}`}${p}`, { ...init, headers: { host: init.host ?? `fernhill.${DOMAIN}`, ...(init.headers as Record<string, string>) } }), ctx)
  const send = (fields: Record<string, string>, headers: Record<string, string> = {}) => ask('/send', { method: 'POST', body: new URLSearchParams(fields).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers } })
  const good = { name: 'Jon Bell', contact: '512-555-0147', message: 'Flowers for 40 tables', date: 'May 9' }

  it('serves the version its line names, runs nothing, and never sets a cookie', async () => {
    const res = await ask()
    expect(res.status).toBe(200)
    expect(await res.text()).toContain('The first one.')
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(res.headers.get('x-frame-options')).toBe('DENY')
    expect(res.headers.get('set-cookie')).toBeNull()
  })
  it('goes on and back by changing one line', async () => {
    const hosting = hostingOver(store)
    await hosting.setOnline({ address: 'fernhill', siteId: SITE, versionId: V2 })
    expect(await (await ask()).text()).toContain('The second one.')
    await hosting.setOnline({ address: 'fernhill', siteId: SITE, versionId: V1 })
    expect(await (await ask()).text()).toContain('The first one.')
  })
  it('says a closed site is closed, and takes no form there', async () => {
    await hostingOver(store).takeOffline({ address: 'fernhill', siteId: SITE })
    const res = await ask()
    expect(res.status).toBe(503)
    expect(await res.text()).toContain('This website is closed for now')
    expect((await send(good)).status).toBe(503)
    expect(app).not.toHaveBeenCalled()
  })
  it('knows nothing of another name, another path or a way out of its folder', async () => {
    expect((await ask('/', { host: `other.${DOMAIN}` })).status).toBe(404)
    expect((await ask('/', { host: DOMAIN })).status).toBe(404)
    for (const p of ['/nope', '/..%2f..%2flive%2ffernhill', '/%2e%2e/x']) expect((await ask(p)).status).toBe(404)
  })
  it('hands a form to the app once, with the key the page never shows', async () => {
    const res = await send(good)
    expect([res.status, res.headers.get('location')]).toEqual([303, '/thanks'])
    const [url, init] = app.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://app.test/api/sites/form')
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${ctx.key}`)
    expect(JSON.parse(init.body as string)).toMatchObject({ siteId: SITE, tries: 0, fields: good })
    expect(await (await ask()).text()).not.toContain(ctx.key)
    expect(await store.held()).toEqual([])
  })
  it('keeps a form while the app is away and hands it over later, sent twice or not', async () => {
    app.mockRejectedValue(new Error('refused'))
    expect((await send(good)).headers.get('location')).toBe('/thanks')
    await send(good)
    await send({ ...good, name: 'Mira Sol', contact: 'mira@example.com' })
    expect(await store.heldCount(SITE)).toBe(2)
    expect(await deliverHeld(ctx)).toMatchObject({ delivered: 0, waiting: 2 })
    app.mockResolvedValue(new Response('{}'))
    clock += 15 * 60_000
    expect(await deliverHeld(ctx)).toEqual({ delivered: 2, waiting: 0, dropped: 0 })
    expect(JSON.parse((app.mock.lastCall as [string, RequestInit])[1].body as string).sentAt).toBe('2026-12-30T10:00:00.000Z')
    expect(await store.held()).toEqual([])
  })
  it('lets go of a form after seven days, and of one the app can never use', async () => {
    app.mockResolvedValue(new Response('', { status: 503 }))
    await send(good)
    clock += 8 * 86_400_000
    expect(await deliverHeld(ctx)).toMatchObject({ dropped: 1, waiting: 0 })
    await send(good)
    app.mockResolvedValue(new Response('', { status: 422 }))
    expect(await deliverHeld(ctx)).toMatchObject({ dropped: 1, waiting: 0 })
  })
  it('asks again for what is missing, thanks a robot, and refuses another site’s form', async () => {
    for (const bad of [{ ...good, contact: '555-0147' }, { ...good, name: '' }, { ...good, message: ' ' }]) expect((await send(bad)).headers.get('location')).toBe('/try-again')
    expect((await send({ ...good, [TRAP_FIELD]: 'x' })).headers.get('location')).toBe('/thanks')
    expect((await send(good, { origin: 'https://elsewhere.test' })).status).toBe(403)
    expect(app).not.toHaveBeenCalled()
  })
  it('lets one site the app has no room for wait alone', async () => {
    app.mockRejectedValue(new Error('refused'))
    for (const n of ['A', 'B', 'C']) await send({ ...good, name: `Jon ${n}` })
    const other = { ...(await store.held())[0], id: 'e'.repeat(32), siteId: SITE.replace(/.$/, '9'), sentAt: '2026-12-30T11:00:00.000Z' }
    await store.hold(other)
    for (const status of [429, 500]) {
      app.mockClear()
      app.mockImplementation(async (_: string, i: RequestInit) => new Response('', { status: JSON.parse(i.body as string).siteId === SITE ? status : 503 }))
      expect(await deliverHeld(ctx)).toMatchObject({ delivered: 0, waiting: 4 })
      expect(app).toHaveBeenCalledTimes(2)
    }
    app.mockImplementation(async (_: string, i: RequestInit) => new Response('{}', { status: JSON.parse(i.body as string).siteId === SITE ? 429 : 200 }))
    expect(await deliverHeld(ctx)).toMatchObject({ delivered: 1, waiting: 3 })
  })
  it('says which names are ours before a certificate is asked for, and only that', async () => {
    const may = async (domain: string) => (await hostApi(new Request(`http://sites:4480/__host/ask?domain=${domain}`, { headers: { host: 'sites:4480' } }), ctx))?.status
    expect(await may(`fernhill.${DOMAIN}`)).toBe(200)
    for (const other of [`nobody.${DOMAIN}`, DOMAIN, 'fernhill.elsewhere.test', `a.fernhill.${DOMAIN}`, '']) expect(await may(other)).toBe(404)
  })
  it('refuses a form that says it comes from nowhere real', async () => expect((await send(good, { origin: 'not a place' })).status).toBe(403))
  it('closes only a line that is this site’s', async () => {
    await hostingOver(store).takeOffline({ address: 'fernhill', siteId: SITE.replace(/.$/, '9') })
    expect((await ask()).status).toBe(200)
  })
  it('counts pages opened by day and keeps nothing about who', async () => {
    await ask()
    await ask()
    await ask('/', { headers: { 'user-agent': 'SomeBot/1.0' } })
    expect(await store.visits(SITE)).toEqual({ '2026-12-30': 2 })
  })
  it('answers the app’s calls with the key, and nobody without it', async () => {
    const via = (key: string) => remoteHosting({ url: `https://host.${DOMAIN}`, key, fetch: (async (u: string, i?: RequestInit) => (await hostApi(new Request(u, { ...i, headers: { host: `host.${DOMAIN}`, ...(i?.headers as Record<string, string>) } }), ctx)) ?? new Response('', { status: 404 })) as typeof fetch })
    const hosting = via(ctx.key)
    const V3 = V2.replace(/2$/, '3')
    await hosting.putVersion({ siteId: SITE, versionId: V3, files: [{ path: '/', type: 'text/html; charset=utf-8', body: '<p>third</p>' }] })
    await hosting.setOnline({ address: 'fernhill', siteId: SITE, versionId: V3 })
    expect(await (await ask()).text()).toBe('<p>third</p>')
    expect((await hosting.status({ address: 'fernhill' })).line).toMatchObject({ versionId: V3, state: 'online' })
    await hosting.takeOffline({ address: 'fernhill', siteId: SITE })
    expect((await ask()).status).toBe(503)
    app.mockRejectedValue(new Error('refused'))
    await hosting.setOnline({ address: 'fernhill', siteId: SITE, versionId: V1 })
    await send(good)
    expect(await hosting.waiting()).toBe(1)
    await hosting.keepClosed({ address: 'never-here', siteId: SITE, versionId: V1 })
    expect((await ask('/', { host: `never-here.${DOMAIN}` })).status).toBe(503)
    await expect(via('wrong').waiting()).rejects.toThrow()
    await expect(via('wrong').setOnline({ address: 'fernhill', siteId: SITE, versionId: V1 })).rejects.toThrow()
    // Never on a customer's own address.
    expect((await hostApi(new Request(`https://fernhill.${DOMAIN}/__host/live/fernhill`, { headers: { host: `fernhill.${DOMAIN}`, authorization: `Bearer ${ctx.key}` } }), ctx))?.status).toBe(404)
  })
})
