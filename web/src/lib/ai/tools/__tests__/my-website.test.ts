import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ANA, content, sitesDb, WS } from '@/lib/sites/__tests__/fixtures'
import { getSite, updateSite } from '@/lib/sites/store'
import { createMyWebsiteTools, MY_WEBSITE_PREPARE_TOOLS, MY_WEBSITE_TOOL_NAMES, notTheirWords } from '../my-website'

const { send } = vi.hoisted(() => ({ send: vi.fn(async (_: unknown) => ({ ids: [] })) }))
vi.mock('@/lib/inngest/client', () => ({ inngest: { send } }))

let { db } = sitesDb()
const role = (r: string) => ({ member: [{ workspace_id: WS, user_id: ANA, role: r }] })
const call = async (name: (typeof MY_WEBSITE_TOOL_NAMES)[number], input: unknown, opts = {}) => {
  const tools = createMyWebsiteTools(ANA, db, WS, { personWords: ['I just opened a flower shop. I need a website.', 'market bunch 38, peonies 54'], ...opts })
  return (await tools[name].execute!(input as never, {} as never)) as Record<string, unknown>
}
beforeEach(() => {
  ;({ db } = sitesDb(role('owner')))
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
})
