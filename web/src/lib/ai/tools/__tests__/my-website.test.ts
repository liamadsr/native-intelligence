import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ANA, content, sitesDb, WS } from '@/lib/sites/__tests__/fixtures'
import { getSite, updateSite } from '@/lib/sites/store'
import { createMyWebsiteTools, MY_WEBSITE_PREPARE_TOOLS, MY_WEBSITE_TOOL_NAMES, notTheirWords } from '../my-website'

const { send } = vi.hoisted(() => ({ send: vi.fn(async (_: unknown) => ({ ids: [] })) }))
vi.mock('@/lib/inngest/client', () => ({ inngest: { send } }))

let { db, tables } = sitesDb()
const role = (r: string) => ({ member: [{ workspace_id: WS, user_id: ANA, role: r }] })
const call = async (name: (typeof MY_WEBSITE_TOOL_NAMES)[number], input: unknown, opts = {}) => {
  const tools = createMyWebsiteTools(ANA, db, WS, { personWords: ['I just opened a flower shop. I need a website.', 'market bunch 38, peonies 54'], ...opts })
  return (await tools[name].execute!(input as never, {} as never)) as Record<string, unknown>
}
beforeEach(() => {
  ;({ db, tables } = sitesDb(role('owner')))
  send.mockClear()
})

describe('the agent’s website tools', () => {
  it('keeps their own words, and starts the work', async () => {
    expect(await call('make_my_website', { they_said: ['market bunch 38, peonies 54'] })).toMatchObject({ success: true, message: expect.stringContaining('about a minute') })
    expect((await getSite(db, WS))?.told.map((t) => t.text)).toEqual(['market bunch 38, peonies 54'])
    expect(send).toHaveBeenCalledTimes(1)
  })
  it('refuses words they never wrote: a price can’t be made up through the tool', async () => {
    expect(await call('make_my_website', { they_said: ['roses 20'] })).toMatchObject({ success: false, error: expect.stringContaining('roses 20') })
    expect(await call('make_my_website', { they_said: ['peonies 54'] }, { personWords: undefined })).toMatchObject({ success: false })
    expect(await getSite(db, WS)).toBeNull()
    expect(notTheirWords(['Peonies  54'], ['market bunch 38, peonies 54'])).toEqual([])
  })
  it('works only on the owner’s or an admin’s own turn', async () => {
    for (const name of MY_WEBSITE_PREPARE_TOOLS) expect(await call(name as 'make_my_website', { they_said: [], request: 'x', version: 1, front_page_only: false }, { unattended: true })).toMatchObject({ success: false })
    ;({ db } = sitesDb(role('member')))
    expect(await call('make_my_website', { they_said: [] })).toMatchObject({ success: false, error: expect.stringContaining('owner or an admin') })
    expect(send).not.toHaveBeenCalled()
  })
  it('changes the one they have, and doesn’t write a second', async () => {
    await call('create_website_photo_link', { they_said: [] })
    const s = (await getSite(db, WS))!
    expect(await call('change_my_website', { request: 'x', they_said: [] })).toMatchObject({ success: false })
    await updateSite(db, s.id, { draft: content(), status: 'draft' })
    expect(await call('make_my_website', { they_said: [] })).toMatchObject({ success: false, error: expect.stringContaining('change_my_website') })
    expect(await call('change_my_website', { request: 'peonies are 54', they_said: [] })).toMatchObject({ success: true })
    expect(await call('get_my_website', {})).toMatchObject({ success: true, being_written: true, online_at: null })
  })
  it('has no way to put anything online', () => {
    expect(MY_WEBSITE_TOOL_NAMES.join()).not.toMatch(/online|publish/)
    expect(JSON.stringify(Object.values(createMyWebsiteTools(ANA, db, WS)).map((t) => t.description))).not.toMatch(/puts? it online now/)
  })
  it('finds addresses with both prices and the page with the button, and buys nothing', async () => {
    vi.stubEnv('SITES_LOCAL_DIR', mkdtempSync(path.join(tmpdir(), 'sites-')))
    await call('create_website_photo_link', { they_said: [] })
    expect(await call('find_website_address', { name: 'fernhill.com' })).toMatchObject({ success: false, error: expect.stringContaining('online first') })
    await updateSite(db, (await getSite(db, WS))!.id, { draft: content(), status: 'online' })
    const out = await call('find_website_address', { name: 'fernhill.com' })
    expect(out).toMatchObject({ success: true, message: expect.stringContaining('Only the Buy button') })
    expect((out.free as unknown[])[0]).toMatchObject({ address: 'fernhill.com', first_year: '$13.99', each_year_after: '$21.99', page_with_the_button: expect.stringMatching(/\/website-address\?name=fernhill\.com&switch_to=/) })
    expect(tables.customer_domain_order).toEqual([])
    vi.unstubAllEnvs()
  })
  it('lets a bought address run out only in its owner’s own turn, and has no way to turn renewal on', async () => {
    tables.customer_domain.push({ name: 'fernhill.com', workspace_id: WS, site_id: null, user_id: ANA, seller: 'made-up', owner: {}, registered_at: '2026-01-01T00:00:00Z', expires_at: '2027-01-01T00:00:00Z', renew_cents: 2199, renew: true, told: {}, left_at: null })
    expect(await call('stop_renewing_website_address', { address: 'fernhill.com' }, { unattended: true })).toMatchObject({ success: false })
    expect(await call('stop_renewing_website_address', { address: 'other.com' })).toMatchObject({ success: false, error: expect.stringContaining('fernhill.com') })
    expect(tables.customer_domain[0].renew).toBe(true)
    expect(await call('stop_renewing_website_address', { address: 'www.fernhill.com' })).toMatchObject({ success: true })
    expect(tables.customer_domain[0].renew).toBe(false)
    expect(MY_WEBSITE_PREPARE_TOOLS).not.toContain('stop_renewing_website_address')
    expect(MY_WEBSITE_TOOL_NAMES.join()).not.toMatch(/buy|purchase|start_renew/)
  })
})
