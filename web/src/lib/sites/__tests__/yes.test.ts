/** A yes on a card or by text, when it can't be used right away; and the photo link's hour. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { customerSiteYes } from '../approval'
import type { SiteHosting } from '../hosting/types'
import { LINK_PHOTOS_PER_HOUR, photoTriesUsed } from '../photos'
import { changeAddress, sitesPass, takeOffline, type PublishDeps } from '../publish'
import { ensureSite, getSite, updateSite } from '../store'
import { SITE_LIMITS } from '../types'
import { ANA, content, sitesDb, WS } from './fixtures'

vi.mock('../card', () => ({ closeSiteCard: vi.fn(async () => undefined) }))
vi.mock('@/lib/work/agent-paused', async (real) => ({ ...(await real<object>()), isAgentPaused: async () => false }))

let { db, tables } = sitesDb()
let clock: number
const takeOff = vi.fn(async () => undefined)
const raise = vi.fn(async () => 'card')
const host: SiteHosting = { putVersion: async () => undefined, setOnline: async () => undefined, takeOffline: takeOff, keepClosed: async () => undefined, waiting: async () => 0, setName: async () => undefined, dropName: async () => undefined, status: async () => ({ line: null, visits: {}, held: 0 }) }
const deps: PublishDeps = { hosting: () => host, ready: () => true, unpaid: async () => false, font: async () => new Uint8Array([1]), now: () => clock }
const site = async () => (await getSite(db, WS))!
const yes = async (wait: () => Promise<unknown>) => customerSiteYes(db, { workspace_id: WS, user_id: ANA, tool: 'x', saidYes: 'text', context: { customerSite: { siteId: (await site()).id, contentHash: (await site()).draftHash! } } }, { ...deps, wait, raise })

beforeEach(async () => {
  ;({ db, tables } = sitesDb())
  clock = Date.now()
  raise.mockClear()
  takeOff.mockClear()
  await ensureSite(db, { workspaceId: WS, ownerUserId: ANA, name: 'Fernhill Flowers' })
  await updateSite(db, (await site()).id, { draft: content(), status: 'draft' })
})

describe('a yes while something else is going online', () => {
  const busy = async () => void (await updateSite(db, (await site()).id, { publishing_at: new Date(clock).toISOString() }))
  it('waits for it, then goes online', async () => {
    await busy()
    const wait = vi.fn(async () => updateSite(db, (await site()).id, { publishing_at: null }))
    expect(await yes(wait)).toMatchObject({ success: true })
    expect(wait).toHaveBeenCalledTimes(1)
    expect(raise).not.toHaveBeenCalled()
  })
  it('asks again when it still can’t', async () => {
    await busy()
    expect(await yes(async () => undefined)).toMatchObject({ success: false, code: 'BUSY' })
    expect(raise).toHaveBeenCalledTimes(1)
  })
  it('doesn’t ask about a draft that changed meanwhile', async () => {
    await busy()
    const other = content({ notice: { text: 'New', until: null } })
    expect(await yes(async () => updateSite(db, (await site()).id, { draft: other }))).toMatchObject({ success: false, code: 'STALE' })
    expect(raise).not.toHaveBeenCalled()
  })
  it('asks again after the last time today, too', async () => {
    const s = await site()
    for (let i = 0; i < SITE_LIMITS.onlinePerDay; i++) tables.customer_site_event.push({ id: `e${i}`, site_id: s.id, workspace_id: WS, kind: 'online', created_at: new Date(clock).toISOString() })
    expect(await yes(async () => undefined)).toMatchObject({ success: false, code: 'TOO_OFTEN' })
    expect(raise).toHaveBeenCalledTimes(1)
  })
})

it('a site closed while the hosting settings are gone is closed when they are back', async () => {
  expect(await yes(async () => undefined)).toMatchObject({ success: true })
  const without = { ...deps, ready: () => false }
  expect((await changeAddress(db, await site(), 'fernhill-shop', without)).ok).toBe(false)
  expect((await takeOffline(db, await site(), ANA, without)).closed).toBe(false)
  clock += 10 * 60_000
  await sitesPass(db, without)
  expect(takeOff).not.toHaveBeenCalled()
  expect(tables.customer_site_closing).toHaveLength(1)
  await sitesPass(db, deps)
  expect(takeOff).toHaveBeenCalledTimes(1)
  expect(tables.customer_site_closing).toHaveLength(0)
})

it('the photo link has an hour’s worth of tries per site', () => {
  for (let i = 0; i < LINK_PHOTOS_PER_HOUR; i++) expect(photoTriesUsed('a', 1000)).toBe(false)
  expect(photoTriesUsed('a', 1000)).toBe(true)
  expect(photoTriesUsed('b', 1000)).toBe(false)
  expect(photoTriesUsed('a', 1000 + 3_600_000)).toBe(false)
})
