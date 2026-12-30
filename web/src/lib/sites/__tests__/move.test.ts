/** Moving every website from the Cloudflare host to our own server and back, from our database alone. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bucketStore } from '../../../../../deploy/sites/worker'
import { bothHosts, hostOf } from '../hosting'
import { localStore } from '../hosting/local'
import { remoteHosting } from '../hosting/remote'
import { hostApi, serveSite, type ServeContext } from '../hosting/serve'
import type { SiteHosting, SiteStore } from '../hosting/types'
import { fillHost } from '../move'
import { changeAddress, putDraftOnline, sitesPass, takeDown, takeOffline, versionFiles, type PublishDeps } from '../publish'
import { ensureSite, getSite, listVersions, updateSite } from '../store'
import { fakeBucket } from './fake-bucket'
import { ANA, content, sitesDb } from './fixtures'

vi.mock('../card', () => ({ closeSiteCard: vi.fn(async () => undefined) }))

const DOMAIN = 'sites.test'
const KEY = 'k'.repeat(32)
const ws = (n: number) => `b1000000-0000-4000-8000-0000000000${n}0`

let dir: string
let { db, tables } = sitesDb()
let clock: number

/** A host as the app meets it: over the wire, with the key. `away` makes it not answer. */
function host(store: SiteStore) {
  const ctx: ServeContext = { store, domain: DOMAIN, app: 'https://app.test', key: KEY, fetch: (async () => { throw new Error('refused') }) as typeof fetch, now: () => clock }
  const at = {
    store,
    away: false,
    hosting: null as unknown as SiteHosting,
    ask: (address: string, p = '/', init: RequestInit = {}) => serveSite(new Request(`https://${address}.${DOMAIN}${p}`, { ...init, headers: { host: `${address}.${DOMAIN}`, ...(init.headers as Record<string, string>) } }), ctx),
  }
  at.hosting = remoteHosting({
    url: 'https://any.host', key: KEY,
    fetch: (async (u: string, i?: RequestInit) => {
      if (at.away) throw new Error('no answer')
      return (await hostApi(new Request(u, { ...i, headers: { host: 'any.host', ...(i?.headers as Record<string, string>) } }), ctx))!
    }) as typeof fetch,
  })
  return at
}
let cloud: ReturnType<typeof host>
let own: ReturnType<typeof host>
const deps = (hosting: SiteHosting): PublishDeps => ({ hosting: () => hosting, ready: () => true, unpaid: async () => false, font: async () => new Uint8Array([1, 2, 3]), now: () => clock })
const site = async (n: number) => (await getSite(db, ws(n)))!
const headline = (words: string) => {
  const c = content()
  const top = c.pages[0].blocks[0]
  if (top.type === 'top') top.headline = words
  return c
}
async function online(n: number, words: string, hosting: SiteHosting) {
  await updateSite(db, (await site(n)).id, { draft: headline(words) })
  const s = await site(n)
  return putDraftOnline(db, s, { contentHash: s.draftHash!, userId: ANA, saidYes: 'app' }, deps(hosting))
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'move-'))
  clock = Date.parse('2026-12-30T10:00:00.000Z')
  ;({ db, tables } = sitesDb({ member: [1, 2, 3, 4].map((n) => ({ workspace_id: ws(n), user_id: ANA, role: 'owner', created_at: '2026-01-01T00:00:00.000Z' })) }))
  cloud = host(bucketStore(fakeBucket()))
  own = host(localStore(dir))
  for (const [n, name] of [[1, 'Fernhill Flowers'], [2, 'Bramble Bakery'], [3, 'Tidewater Rugs'], [4, 'Studio Oleander']] as const) await ensureSite(db, { workspaceId: ws(n), ownerUserId: ANA, name })
  // One online that changed since, one its owner closed, one we took down, one never online.
  await online(1, 'The first words.', cloud.hosting)
  await online(1, 'The words of today.', cloud.hosting)
  await online(2, 'Bread.', cloud.hosting)
  await takeOffline(db, await site(2), ANA, deps(cloud.hosting))
  await online(3, 'Rugs.', cloud.hosting)
  await takeDown(db, await site(3), { userId: ANA, reason: 'a report' }, deps(cloud.hosting))
})
afterEach(() => rm(dir, { recursive: true, force: true }))

describe('filling a host from our database', () => {
  it('gives visitors the same bytes, with the old host gone', async () => {
    cloud.away = true
    expect(await fillHost(db, own.hosting, {}, deps(cloud.hosting))).toEqual({ online: 1, closed: 2, again: [], next: null })
    const s = await site(1)
    const live = (await listVersions(db, s.id)).find((v) => v.id === s.liveVersionId)!
    const paths = (await versionFiles(db, s, live.content, deps(own.hosting))).map((f) => f.path)
    expect(paths.length).toBeGreaterThan(4)
    for (const p of paths) {
      const [a, b] = await Promise.all([cloud.ask(s.address, p), own.ask(s.address, p)])
      expect([p, b.status, b.headers.get('content-type')]).toEqual([p, 200, a.headers.get('content-type')])
      expect(new Uint8Array(await b.arrayBuffer())).toEqual(new Uint8Array(await a.arrayBuffer()))
    }
    expect(await (await own.ask(s.address)).text()).toContain('The words of today.')
  })
  it('keeps closed sites closed, and one never online unknown', async () => {
    await fillHost(db, own.hosting, {}, deps(own.hosting))
    for (const n of [2, 3]) expect((await own.ask((await site(n)).address)).status).toBe(503)
    expect((await own.ask((await site(4)).address)).status).toBe(404)
    expect((await site(3)).status).toBe('taken_down')
  })
  it('changes nothing here: no yes, no event, no turn left behind', async () => {
    const before = JSON.stringify([tables.customer_site_event, tables.customer_site_version, tables.customer_site.map((r) => ({ ...r, updated_at: null }))])
    await fillHost(db, own.hosting, {}, deps(own.hosting))
    await fillHost(db, own.hosting, {}, deps(own.hosting))
    expect(JSON.stringify([tables.customer_site_event, tables.customer_site_version, tables.customer_site.map((r) => ({ ...r, updated_at: null }))])).toBe(before)
    expect(tables.customer_site_closing.filter((r) => r.site_id === (tables.customer_site.find((s) => s.workspace_id === ws(1)) as { id: string }).id)).toEqual([])
  })
  it('goes on where it stopped', async () => {
    let after: string | null = null
    let seen = 0
    for (let i = 0; i < 9; i++) {
      const out = await fillHost(db, own.hosting, { after, until: clock }, deps(own.hosting))
      seen += out.online + out.closed
      after = out.next
      if (!after) break
    }
    expect([seen, after]).toEqual([3, null])
  })
  it('leaves a site alone while it goes online, and names it', async () => {
    const s = await site(1)
    await updateSite(db, s.id, { publishing_at: new Date(clock).toISOString() })
    expect(await fillHost(db, own.hosting, {}, deps(own.hosting))).toMatchObject({ online: 0, closed: 2, again: [s.id] })
    expect(tables.customer_site.find((r) => r.id === s.id)!.publishing_at).toBeTruthy()
  })
  it('names every site a host didn’t take, and lets go of its turn', async () => {
    own.away = true
    const out = await fillHost(db, own.hosting, {}, deps(cloud.hosting))
    expect([out.online, out.closed, out.again.length, out.next]).toEqual([0, 0, 3, null])
    own.away = false
    expect(await fillHost(db, own.hosting, {}, deps(cloud.hosting))).toMatchObject({ online: 1, closed: 2, again: [] })
  })
  it('lets closing win while it fills', async () => {
    const s = await site(1)
    const slow: SiteHosting = { ...own.hosting, setOnline: async (a) => { await takeOffline(db, s, ANA, deps(cloud.hosting)); await own.hosting.setOnline(a) } }
    expect((await fillHost(db, slow, {}, deps(cloud.hosting))).again).toEqual([s.id])
    expect((await own.ask(s.address)).status).toBe(503)
    expect((await cloud.ask(s.address)).status).toBe(503)
  })
})

describe('two hosts in step', () => {
  const both = () => bothHosts(cloud.hosting, own.hosting)
  beforeEach(async () => void (await fillHost(db, own.hosting, {}, deps(cloud.hosting))))
  it('puts a change, a new address and a closing on both', async () => {
    expect((await online(1, 'Said while moving.', both())).ok).toBe(true)
    for (const h of [cloud, own]) expect(await (await h.ask((await site(1)).address)).text()).toContain('Said while moving.')
    const old = (await site(1)).address
    expect((await changeAddress(db, await site(1), 'fernhill-shop', deps(both()))).ok).toBe(true)
    for (const h of [cloud, own]) expect([(await h.ask('fernhill-shop')).status, (await h.ask(old)).status]).toEqual([200, 503])
    await takeOffline(db, await site(1), ANA, deps(both()))
    for (const h of [cloud, own]) expect((await h.ask('fernhill-shop')).status).toBe(503)
  })
  it('counts a change only when both took it, and tries it again', async () => {
    own.away = true
    expect((await online(1, 'Half there.', both())).ok).toBe(false)
    own.away = false
    clock += 5 * 60_000
    expect(await sitesPass(db, deps(both()))).toMatchObject({ retried: 1, failed: 0 })
    for (const h of [cloud, own]) expect(await (await h.ask((await site(1)).address)).text()).toContain('Half there.')
  })
  it('closes a site on the host that answers, and on the other as soon as it does', async () => {
    cloud.away = true
    const s = await site(1)
    expect((await takeOffline(db, s, ANA, deps(both()))).closed).toBe(false)
    expect((await own.ask(s.address)).status).toBe(503)
    cloud.away = false
    clock += 5 * 60_000
    await sitesPass(db, deps(both()))
    expect((await cloud.ask(s.address)).status).toBe(503)
  })
  it('counts the forms waiting on either', async () => {
    const s = await site(1)
    const form = { method: 'POST', body: 'name=Jon+Bell&contact=512-555-0147&message=Flowers', headers: { 'content-type': 'application/x-www-form-urlencoded' } }
    await cloud.ask(s.address, '/send', form)
    await own.ask(s.address, '/send', { ...form, body: form.body.replace('Jon', 'Mira') })
    expect(await both().waiting()).toBe(2)
  })
})

describe('which host', () => {
  afterEach(() => vi.unstubAllEnvs())
  it('has no second one unless it is set, and needs the key', () => {
    vi.stubEnv('SITES_SECOND_HOST_URL', '')
    expect(hostOf('second')).toBeNull()
    vi.stubEnv('SITES_SECOND_HOST_URL', 'https://sites-server.test')
    vi.stubEnv('SITES_HOST_KEY', '')
    expect(() => hostOf('second')).toThrow()
    vi.stubEnv('SITES_HOST_KEY', KEY)
    expect(hostOf('second')).not.toBeNull()
  })
})
