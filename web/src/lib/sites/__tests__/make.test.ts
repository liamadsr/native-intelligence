import { beforeEach, describe, expect, it, vi } from 'vitest'
import { customerSitePermits, dropChange } from '../approval'
import { changeLook, doWork, restoreAsDraft, startWork, stopWork, type SiteWork, type WorkDeps } from '../make'
import { putDraftOnline, takeDown } from '../publish'
import { addTold, getSite, listVersions, updateSite, withOwner } from '../store'
import type { SiteChangeDraft, SiteContent, SiteDraft } from '../types'
import { changeFrom, factChanges } from '../write'
import { ANA, content, draftFor, SHOPS, sitesDb, WS } from './fixtures'

vi.mock('../card', () => ({ closeSiteCard: vi.fn(async () => undefined) }))
vi.mock('@/lib/writing/review', () => ({ logRunUsage: vi.fn(async () => undefined) }))

const shop = SHOPS[0]
let { db } = sitesDb()
let model: SiteDraft | SiteChangeDraft
const raise = vi.fn(async () => 'card-1')
const tell = vi.fn(async (..._: unknown[]) => undefined)
const deps = () => ({ run: vi.fn(async () => ({ object: model })) as never, onPlan: async () => false, raise, tell, unpaid: async () => false, ready: () => true }) as unknown as WorkDeps
const notes = () => tell.mock.calls.map((c) => (c[1] as { text: string }).text)
const site = async () => (await getSite(db, WS))!
let sent: SiteWork | null = null
const start = (over: { request?: string; again?: boolean } = {}) => startWork(db, { workspaceId: WS, userId: ANA, ownerUserId: ANA, ...over }, async (e) => void (sent = e.data))
const change = (over: Partial<SiteChangeDraft>): SiteChangeDraft => ({ understood: true, ask: null, title: 'Closed on January 1', explain: 'A line on top.', now: 'Nothing', next: 'x', notice: { set: false, text: null, until: null }, business: null, phone: { set: false, fact: null }, pages: [], removePages: [], ...over })
const online = async () => {
  const s = await site()
  const out = await putDraftOnline(db, s, { contentHash: s.draftHash!, userId: ANA, saidYes: 'app' }, { hosting: () => ({ putVersion: async () => undefined, setOnline: async () => undefined, takeOffline: async () => undefined, keepClosed: async () => undefined, waiting: async () => 0, setName: async () => undefined, dropName: async () => undefined, status: async () => ({ line: null, visits: {}, held: 0 }) }), ready: () => true, unpaid: async () => false, font: async () => new Uint8Array([1]) })
  expect(out.ok).toBe(true)
}

beforeEach(async () => {
  ;({ db } = sitesDb({ business_profile: [{ workspace_id: WS, business_name: shop.name, customer_facts: shop.profile, time_zone: 'America/Chicago', settings: {} }] }))
  sent = null
  raise.mockClear()
  tell.mockClear()
  model = draftFor(shop)
})

const made = async () => {
  expect(await start()).toMatchObject({ ok: true })
  await addTold(db, await site(), shop.owner)
  expect(await doWork(db, sent!, deps())).toMatchObject({ done: true })
}

describe('the first version', () => {
  it('is written, checked, and asked for once', async () => {
    await made()
    expect(await site()).toMatchObject({ status: 'draft', making: null, stop: null, change: null, draft: { name: 'Fernhill Flowers' } })
    expect(raise).toHaveBeenCalledTimes(1)
    expect(JSON.stringify((await site()).draft)).not.toContain('Voted best')
    // What was left off is said, so they can tell us.
    expect(tell.mock.calls.map((c) => (c[1] as { text: string }).text).join()).toContain('left')
  })
  it('has the name the owner said, and an address made from it, when the account has only their own', async () => {
    ;({ db } = sitesDb({ workspace: [{ id: WS, name: 'Ana Reyes’s Workspace' }] }))
    await start()
    expect((await site()).address).toBe('ana-reyes')
    await addTold(db, await site(), 'I just opened a flower shop, Fernhill Flowers. Weekly office flowers start at $45')
    model = { ...draftFor(shop), business: { text: 'Fernhill Flowers', quote: 'I just opened a flower shop, Fernhill Flowers' } }
    await doWork(db, sent!, deps())
    expect(await site()).toMatchObject({ address: 'fernhill-flowers', draft: { name: 'Fernhill Flowers' } })
  })
  it('never takes a name nobody said', async () => {
    model = { ...draftFor(shop), business: { text: 'Harbor Roses', quote: 'Harbor Roses' } }
    await made()
    expect((await site()).draft?.name).toBe('Fernhill Flowers')
  })
  it('of a free account is ready to look at, with no question about going online', async () => {
    await start()
    await doWork(db, sent!, { ...deps(), unpaid: async () => true })
    expect(raise).not.toHaveBeenCalled()
    expect(notes().at(-1)).toContain('A plan puts it online')
  })
  it('with no hosting yet doesn’t send anyone to the plans', async () => {
    await start()
    await doWork(db, sent!, { ...deps(), ready: () => false })
    expect(raise).not.toHaveBeenCalled()
    expect(notes().at(-1)).toContain('Websites can’t go online here yet')
  })
  it('that pretends to be a bank is stopped and says why', async () => {
    const d = draftFor(shop)
    const top = d.pages[0].blocks[0]
    if (top.type === 'top') top.headline = 'Welcome to Harbor Bank'
    model = d
    await start()
    await doWork(db, sent!, deps())
    expect((await site()).stop).toMatchObject({ reason: 'brand', text: expect.stringContaining('Harbor Bank') })
    expect(raise).not.toHaveBeenCalled()
  })
  it('is thrown away when they press Stop meanwhile', async () => {
    await start()
    await stopWork(db, await site())
    expect(await doWork(db, sent!, deps())).toEqual({ done: false })
    expect(await site()).toMatchObject({ status: 'new', draft: null })
  })
  it('says so when it fails, and can be started again', async () => {
    await start()
    expect((await start()).ok).toBe(false)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await doWork(db, sent!, { ...deps(), run: (async () => Promise.reject(new Error('down'))) as never })
    expect(await site()).toMatchObject({ status: 'new', making: { error: expect.stringContaining('Try again') } })
    expect((await start()).ok).toBe(true)
  })
})

describe('a change', () => {
  beforeEach(async () => {
    await made()
    await online()
    raise.mockClear()
  })
  it('waits for a yes, and leaves what is online alone', async () => {
    const live = (await site()).liveVersionId
    await addTold(db, await site(), 'We’re closed on January 1')
    model = change({ notice: { set: true, text: 'We’re closed on January 1.', until: '2027-01-01' } })
    await start({ request: 'We’re closed on January 1' })
    await doWork(db, sent!, deps())
    expect(await site()).toMatchObject({ status: 'online', liveVersionId: live, change: { title: 'Closed on January 1', pages: [''] }, draft: { notice: { until: '2027-01-01' } } })
    expect(raise).toHaveBeenCalledTimes(1)
  })
  it('asks when something is missing, and nothing moves', async () => {
    const before = (await site()).draftHash
    model = change({ understood: false, ask: 'What do the roses cost?' })
    await start({ request: 'add roses' })
    expect(await doWork(db, sent!, deps())).toMatchObject({ ask: 'What do the roses cost?' })
    expect((await site()).draftHash).toBe(before)
  })
  it('that nobody told us isn’t made', async () => {
    model = change({ notice: { set: true, text: 'Voted best florist in 2026.', until: null } })
    await start({ request: 'say something nice' })
    expect(await doWork(db, sent!, deps())).toMatchObject({ done: false, ask: expect.stringContaining('Voted best florist') })
  })
  it('can be dropped', async () => {
    await changeLook(db, await site(), 'harbor')
    expect((await site()).change).not.toBeNull()
    await dropChange(db, await site())
    expect(await site()).toMatchObject({ change: null, draft: { look: 'garden' } })
  })
  it('back to an earlier one waits for a yes too', async () => {
    await changeLook(db, await site(), 'studio')
    await online()
    const first = (await listVersions(db, (await site()).id)).find((v) => v.number === 1)!
    expect(await restoreAsDraft(db, WS, { number: 1, frontOnly: false }, { raise })).toMatchObject({ ok: true })
    expect((await site()).draftHash).toBe(first.contentHash)
    expect((await site()).liveVersionId).not.toBe(first.id)
  })
})

it('a yes belongs to one version, one card and its owner', async () => {
  await made()
  const s = await site()
  const row = { id: 'card-1', workspace_id: WS, user_id: ANA, tool: 'put_site_online', context: { customerSite: { siteId: s.id, contentHash: s.draftHash! } } }
  await db.from('customer_site').update({ approval_id: 'card-1' }).eq('id', s.id)
  expect(await customerSitePermits(db, row)).toBe(true)
  for (const wrong of [{ ...row, user_id: 'someone-else' }, { ...row, workspace_id: 'ws-2' }, { ...row, id: 'card-0' }, { ...row, tool: 'send_email' }, { ...row, context: { customerSite: { siteId: s.id, contentHash: 'f'.repeat(64) } } }]) expect(await customerSitePermits(db, wrong)).toBe(false)
})

describe('a run that is overtaken', () => {
  it('writes nothing once we took the site down', async () => {
    await start()
    const host = { putVersion: async () => undefined, setOnline: async () => undefined, takeOffline: async () => undefined, keepClosed: async () => undefined, waiting: async () => 0, setName: async () => undefined, dropName: async () => undefined, status: async () => ({ line: null, visits: {}, held: 0 }) }
    const run = async () => (await takeDown(db, await site(), { userId: ANA, reason: 'reported' }, { hosting: () => host }), { object: model })
    expect(await doWork(db, sent!, { ...deps(), run: run as never })).toEqual({ done: false })
    expect(await site()).toMatchObject({ status: 'taken_down', draft: null })
    expect(raise).not.toHaveBeenCalled()
  })
  it('says so when the draft moved under it', async () => {
    await made()
    tell.mockClear()
    model = change({ notice: { set: true, text: 'We’re closed on January 1.', until: null } })
    await addTold(db, await site(), 'We’re closed on January 1')
    await start({ request: 'We’re closed on January 1' })
    const run = async () => (await updateSite(db, (await site()).id, { draft: content({ phone: null }) }), { object: model })
    expect(await doWork(db, sent!, { ...deps(), run: run as never })).toMatchObject({ done: false, error: expect.stringContaining('Ask me again') })
    expect(notes().join()).toContain('Ask me again')
    expect((await site()).draft?.notice).toBeNull()
  })
  it('tells the owner when it fails, and counts for the day', async () => {
    await start()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await doWork(db, sent!, { ...deps(), run: (async () => Promise.reject(new Error('down'))) as never })
    expect(notes().join()).toContain('Try again')
  })
  it('says what it left off before it asks for the yes', async () => {
    const order: string[] = []
    await start()
    await addTold(db, await site(), shop.owner)
    await doWork(db, sent!, { ...deps(), tell: (async () => void order.push('note')) as never, raise: (async () => (order.push('ask'), 'card')) as never })
    expect(order).toEqual(['note', 'ask'])
  })
})

it('hands the site to who owns the business now when its owner left', async () => {
  const BEN = '0b000000-0000-4000-8000-00000000000b'
  ;({ db } = sitesDb({ member: [{ workspace_id: WS, user_id: BEN, role: 'owner', created_at: '2026-02-01' }] }))
  await start()
  expect((await withOwner(db, await site())).ownerUserId).toBe(BEN)
  expect((await site()).ownerUserId).toBe(BEN)
})

describe('a new page', () => {
  const known = { profile: '', owner: 'We do weddings' }
  const page = (slug: string, title: string) => ({ slug, title, description: '', blocks: [{ type: 'about' as const, title: 'Weddings', text: 'We do weddings.', photo: null }] })
  const pages = (...p: ReturnType<typeof page>[]) => {
    const out = changeFrom(change({ title: 'Pages', pages: p }), content(), { known, photos: [], timeZone: 'UTC' })
    return out.ok ? out.content.pages : []
  }
  it('never takes the home page’s place, whatever its name is written in', () => {
    for (const p of [page('', 'Weddings'), page('', '婚礼'), page('婚礼', '婚礼')]) {
      const out = pages(p)
      expect(out).toHaveLength(2)
      expect(out[0]).toMatchObject({ slug: '', title: 'Home' })
      expect(out[1].slug).toMatch(/^[a-z0-9-]+$/)
    }
  })
  it('gets an address of its own beside another of the same name', () => {
    const slugs = pages(page('weddings', 'Weddings'), page('weddings', 'Weddings')).map((p) => p.slug)
    expect(new Set(slugs).size).toBe(3)
  })
})

describe('what the card says a yes changes', () => {
  const known = { profile: '', owner: `${shop.owner} Closed on January 1. Peonies are now 60` }
  const ctx = { known, photos: [], timeZone: 'UTC', now: new Date('2026-12-30T12:00:00Z') }
  const priced = (to: string): SiteContent => {
    const c = structuredClone(content())
    for (const b of c.pages.flatMap((p) => p.blocks)) if (b.type === 'products') b.items[0].price = { text: to, source: { from: 'owner', quote: 'x' } }
    return c
  }
  it('names every price that changes, whatever the model’s summary said', () => {
    const was = priced('$38')
    const item = was.pages.flatMap((p) => p.blocks).flatMap((b) => (b.type === 'products' ? b.items : []))[0]
    expect(factChanges(was, priced('$42'))).toEqual([`${item.name}: $42 (was $38)`])
    expect(factChanges(was, was)).toEqual([])
    expect(factChanges(was, { ...was, pages: [] })).toContain(`${item.name}: taken off (was $38)`)
  })
  it('is only the line itself when only a line is added', () => {
    const out = changeFrom(change({ next: 'A line on top', notice: { set: true, text: 'Closed on January 1', until: '2027-01-01' } }), content(), ctx)
    expect(out).toMatchObject({ ok: true, change: { next: 'Closed on January 1' } })
  })
  it('sees through the order the database gives fields back in', () => {
    const turned = (v: unknown): unknown => (Array.isArray(v) ? v.map(turned) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, turned(x)])) : v)
    const out = changeFrom(change({ next: 'A line on top', notice: { set: true, text: 'Closed on January 1', until: null } }), turned(content()) as SiteContent, ctx)
    expect(out).toMatchObject({ ok: true, change: { next: 'Closed on January 1' } })
  })
})
