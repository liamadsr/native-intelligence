import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SiteHosting } from '../hosting/types'
import { allowAgain, changeAddress, goBack, putDraftOnline, sitesPass, takeDown, takeOffline, type PublishDeps } from '../publish'
import { ensureSite, getSite, listVersions, updateSite } from '../store'
import { SITE_LIMITS, type CustomerSite } from '../types'
import { ANA, content, sitesDb, WS } from './fixtures'

vi.mock('../card', () => ({ closeSiteCard: vi.fn(async () => undefined) }))

let { db, tables } = sitesDb()
let calls: string[]
let fail = false
let clock: number
const hosting: SiteHosting = {
  putVersion: async ({ files }) => {
    if (fail) throw new Error('no room')
    calls.push(`put ${files.length}`)
  },
  setOnline: async ({ address }) => void calls.push(`online ${address}`),
  takeOffline: async ({ address }) => void calls.push(`offline ${address}`),
  status: async () => ({ line: null, visits: {}, held: 0 }),
}
const deps: PublishDeps = { hosting: () => hosting, ready: () => true, unpaid: async () => false, font: async () => new Uint8Array([1]), now: () => clock }
const site = async () => (await getSite(db, WS))!
const draft = async (over = {}) => {
  const c = content(over)
  return (await updateSite(db, (await site()).id, { draft: c, change: { title: 'A change', explain: '', now: '', next: '', pages: [''] } }))!
}
const yes = (s: CustomerSite, d = deps) => putDraftOnline(db, s, { contentHash: s.draftHash!, userId: ANA, saidYes: 'app' }, d)

beforeEach(async () => {
  ;({ db, tables } = sitesDb())
  calls = []
  fail = false
  clock = Date.now()
  await ensureSite(db, { workspaceId: WS, ownerUserId: ANA, name: 'Fernhill Flowers' })
  await updateSite(db, (await site()).id, { draft: content(), status: 'draft' })
})

describe('going online', () => {
  it('uploads everything, then changes the line', async () => {
    const out = await yes(await site())
    expect(out.ok && out.url).toBe('http://fernhill-flowers.localhost:4480')
    expect(calls).toEqual(['put 6', 'online fernhill-flowers'])
    expect(await site()).toMatchObject({ status: 'online', change: null, retry: null })
  })
  it('takes a yes for the version they looked at, and no other', async () => {
    const seen = await site()
    await draft({ notice: { text: 'New', until: null } })
    expect(await yes(seen)).toMatchObject({ ok: true })
    const now = await site()
    expect(await putDraftOnline(db, now, { contentHash: '0'.repeat(64), userId: ANA, saidYes: 'app' }, deps)).toMatchObject({ code: 'STALE' })
  })
  it('works after a run that ended with a question', async () => {
    await updateSite(db, (await site()).id, { making: { id: 'm', step: 'words', startedAt: new Date().toISOString(), error: 'Which day?' } })
    expect(await yes(await site())).toMatchObject({ ok: true })
    expect((await site()).making).toBeNull()
  })
  it('changes nothing for visitors when the upload fails, and goes up with the next pass', async () => {
    await yes(await site())
    const live = (await site()).liveVersionId
    calls = []
    fail = true
    const next = await draft({ notice: { text: 'Closed today', until: null } })
    expect(await yes(next)).toMatchObject({ ok: false, code: 'HOST_FAILED' })
    expect(calls).toEqual([])
    expect(await site()).toMatchObject({ liveVersionId: live, status: 'online', retry: { tries: 1 } })
    fail = false
    clock += 10 * 60_000
    expect(await sitesPass(db, deps)).toMatchObject({ retried: 1, failed: 0 })
    expect((await site()).retry).toBeNull()
    expect((await site()).liveVersionId).not.toBe(live)
  })
  it('needs a plan, a host, and a page that may be online', async () => {
    expect(await yes(await site(), { ...deps, unpaid: async () => true })).toMatchObject({ code: 'NEEDS_PLAN' })
    expect(await yes(await site(), { ...deps, ready: () => false })).toMatchObject({ code: 'NOT_READY' })
    expect(await yes(await draft({ name: 'Harbor Bank' }))).toMatchObject({ code: 'STOPPED', error: expect.stringContaining('Harbor Bank') })
    expect((await site()).stop?.reason).toBe('brand')
    expect(calls).toEqual([])
  })
  it(`goes online at most ${SITE_LIMITS.onlinePerDay} times a day`, async () => {
    for (let i = 0; i < SITE_LIMITS.onlinePerDay; i++) expect((await yes(await draft({ notice: { text: `Line ${'x'.repeat(i + 1)}`, until: null } }))).ok).toBe(true)
    expect(await yes(await draft({ notice: { text: 'One more', until: null } }))).toMatchObject({ code: 'TOO_OFTEN' })
  })
  it('lets one yes in at a time', async () => {
    await db.from('customer_site').update({ publishing_at: new Date(clock).toISOString() }).eq('id', (await site()).id)
    expect(await yes(await site())).toMatchObject({ code: 'BUSY' })
    clock += 4 * 60_000
    expect(await yes(await site())).toMatchObject({ ok: true })
  })
})

describe('going back', () => {
  it('puts the earlier version online again without making a new one', async () => {
    await yes(await site())
    await yes(await draft({ notice: { text: 'Peonies are here', until: null } }))
    const versions = await listVersions(db, (await site()).id)
    expect(versions).toHaveLength(2)
    const first = versions.find((v) => v.number === 1)!
    const out = await goBack(db, await site(), { versionId: first.id, userId: ANA, saidYes: 'app' }, deps)
    expect(out).toMatchObject({ ok: true })
    expect(await site()).toMatchObject({ liveVersionId: first.id, draft: { notice: null } })
    expect(await listVersions(db, (await site()).id)).toHaveLength(2)
    expect(tables.customer_site_event.map((e) => e.kind)).toEqual(['online', 'online', 'put_back'])
  })
  it('leaves an old holiday line behind', async () => {
    await yes(await draft({ notice: { text: 'Closed on Monday', until: '2020-01-06' } }))
    const old = (await site()).liveVersionId!
    await yes(await draft())
    expect(await goBack(db, await site(), { versionId: old, userId: ANA, saidYes: 'app' }, deps)).toMatchObject({ ok: true })
    expect((await site()).draft?.notice).toBeNull()
  })
})

describe('the line on top', () => {
  it('comes down after its last day by itself, and a change that waits still waits', async () => {
    await yes(await draft({ notice: { text: 'Closed on January 1', until: '2027-01-01' } }))
    const waiting = await draft({ notice: { text: 'Closed on January 1', until: '2027-01-01' }, phone: null })
    clock = Date.parse('2027-01-02T12:00:00Z')
    expect(await sitesPass(db, deps)).toMatchObject({ noticesDown: 1, failed: 0 })
    const now = await site()
    const live = (await listVersions(db, now.id)).find((v) => v.id === now.liveVersionId)!
    expect(live.content).toMatchObject({ notice: null, phone: { text: '(555) 555-0118' } })
    expect(now.draft?.phone).toBeNull()
    expect(now.change).toEqual(waiting.change)
  })
})

describe('taking it off', () => {
  it('closes and opens again by its owner', async () => {
    await yes(await site())
    await takeOffline(db, await site(), ANA, deps)
    expect((await site()).status).toBe('offline')
    expect(await yes(await site())).toMatchObject({ ok: true })
    expect(calls).toEqual(['put 6', 'online fernhill-flowers', 'offline fernhill-flowers', 'put 6', 'online fernhill-flowers'])
  })
  it('our switch wins over the owner’s yes until we allow it again', async () => {
    await yes(await site())
    await takeDown(db, await site(), { userId: ANA, reason: 'reported' }, deps)
    expect(await yes(await site())).toMatchObject({ code: 'TAKEN_DOWN' })
    await allowAgain(db, await site())
    expect(await yes(await site())).toMatchObject({ ok: true })
  })
})

describe('its address', () => {
  it('moves the line, new one first', async () => {
    await yes(await site())
    calls = []
    expect(await changeAddress(db, await site(), 'fernhill', deps)).toMatchObject({ ok: true })
    expect(calls).toEqual(['online fernhill', 'offline fernhill-flowers'])
    expect((await site()).address).toBe('fernhill')
  })
  it('refuses one that is taken or carries another company’s name', async () => {
    tables.customer_site.push({ id: 'other', workspace_id: 'ws-2', address: 'taken', status: 'online' })
    await yes(await site())
    for (const a of ['taken', 'admin', 'paypal-help', 'A b']) expect((await changeAddress(db, await site(), a, deps)).ok).toBe(false)
    expect((await site()).address).toBe('fernhill-flowers')
  })
})
