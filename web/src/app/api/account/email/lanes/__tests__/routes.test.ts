/** The lanes' routes: only the person's own rows, one lane for a sender, and an undo that gives back what was. */
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryDb } from '@/test/memory-db'

const h = vi.hoisted(() => ({ tables: {} as Record<string, Array<Record<string, unknown>>>, signedIn: true, on: true, blocked: null as string | null }))
vi.mock('@/lib/email/mail-lanes-flag', () => ({ mailLanesOn: () => h.on }))
vi.mock('@/lib/admin', () => ({ getServiceClient: () => memoryDb(h.tables) }))
vi.mock('@/lib/api-auth', () => ({
  requireWorkspace: async () => (h.signedIn ? { supabase: {}, user: { id: 'u', email: 'jordan@fernhill.example' }, workspaceId: 'w' } : new Response('{}', { status: 401 })),
}))
vi.mock('@/lib/email/listed-accounts', () => ({ listedEmailAccountIds: async () => ['box'] }))
vi.mock('@/lib/email/held-threads', () => ({ heldThreadsFor: async () => [] }))
vi.mock('@/lib/workspace-member-emails', () => ({ listMemberEmails: async () => [] }))
vi.mock('@/lib/email/arrival-drafts', () => ({ draftingBlocked: async () => h.blocked }))
const ask = vi.hoisted(() => vi.fn())
vi.mock('@/lib/email/sort-mail', () => ({ askSort: ask, sortMail: vi.fn() }))
vi.mock('@/lib/email/thread-headers', () => ({ HEADER_ROW_COLUMNS: 'id', withLiveHeaders: async (_d: unknown, a: { rows: unknown[] }) => a.rows }))

const lanes = await import('../route')
const one = await import('../[id]/route')
const fit = await import('../fit/route')
const settings = await import('../../mail-settings/route')
const thread = await import('../../threads/[threadId]/lane/route')

const req = (body?: unknown, method = 'POST') => new NextRequest('http://localhost/x', { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
const at = <T extends string>(params: Record<T, string>) => ({ params: Promise.resolve(params) })
const OWN = '11111111-1111-4111-8111-111111111111'
const lane = (over: Record<string, unknown> = {}) => ({ id: OWN, user_id: 'u', kind: 'own', name: 'Suppliers', rule: 'x', people: [], domains: [], position: 1, ...over })
const mail = (over: Record<string, unknown> = {}) => ({ id: 'i', user_id: 'u', workspace_id: 'w', account_id: 'box', provider_thread_id: 't', provider_message_id: 'm', folder: 'inbox', from_email: 'dana@larkspur.example', last_message_at: new Date().toISOString(), lane: null, lane_by: null, ask: null, ask_message_id: null, ...over })

beforeEach(() => {
  h.tables = { mail_lane: [], mail_setting: [], email_thread_index: [mail()], email_auto_archive: [], company: [], contact: [] }
  h.signedIn = true
  h.on = true
  h.blocked = null
  ask.mockReset()
})

it('all ask for a signed-in person, and aren’t there while the new Mail is off', async () => {
  const all = () => Promise.all([lanes.GET(req(undefined, 'GET')), lanes.POST(req({})), one.PATCH(req({}), at({ id: 'team' })), one.DELETE(req(), at({ id: OWN })), fit.POST(req({})), settings.GET(), settings.PATCH(req({})), thread.POST(req({}), at({ threadId: 't' }))])
  h.signedIn = false
  expect((await all()).map((r) => r.status)).toEqual(Array(8).fill(401))
  h.signedIn = true
  h.on = false
  expect((await all()).map((r) => r.status)).toEqual(Array(8).fill(404))
})

describe('a lane', () => {
  it('is added with the emails that fit it, once by that name', async () => {
    const res = await lanes.POST(req({ name: 'Suppliers', rule: 'Anyone we buy from', threads: [{ id: 't', account: 'box' }, { id: 4 }] }))
    const { id } = await res.json()
    expect(h.tables.mail_lane).toMatchObject([{ user_id: 'u', kind: 'own', name: 'Suppliers', position: 1 }])
    expect(h.tables.email_thread_index[0]).toMatchObject({ lane: id, lane_by: 'app' })
    expect((await lanes.POST(req({ name: 'suppliers', rule: 'x' }))).status).toBe(400)
    expect((await lanes.POST(req({ name: 'Press' }))).status).toBe(400)
  })
  it('of someone else can’t be read, changed or removed', async () => {
    h.tables.mail_lane = [lane({ user_id: 'other' })]
    expect((await one.GET(req(undefined, 'GET'), at({ id: OWN }))).status).toBe(404)
    expect((await one.PATCH(req({ name: 'Mine' }), at({ id: OWN }))).status).toBe(404)
    expect((await one.DELETE(req(), at({ id: OWN }))).status).toBe(404)
    expect(h.tables.mail_lane).toMatchObject([{ name: 'Suppliers' }])
  })
  it('naming a sender in one takes them out of the others', async () => {
    h.tables.mail_lane = [lane({ people: ['dana@larkspur.example', 'sam@larkspur.example'] })]
    expect((await one.PATCH(req({ always: ['dana@larkspur.example'] }), at({ id: 'customers' }))).status).toBe(200)
    expect(h.tables.mail_lane.map((r) => [r.kind, r.people])).toEqual([['own', ['sam@larkspur.example']], ['customers', ['dana@larkspur.example']]])
  })
  it('one of the app’s can’t be renamed or removed', async () => {
    expect((await one.PATCH(req({ name: 'Clients' }), at({ id: 'customers' }))).status).toBe(400)
    expect((await one.DELETE(req(), at({ id: 'customers' }))).status).toBe(404)
  })
  it('says which emails would fit, unless the plan is used up', async () => {
    ask.mockResolvedValue(new Map([[1, { ask: null, lane: 'new' }]]))
    expect(await (await fit.POST(req({ name: 'S', rule: 'x' }))).json()).toMatchObject({ fits: [{ id: 't', account: 'box' }], of: 1, who: expect.any(Array) })
    expect(h.tables.email_thread_index[0].lane).toBeNull()
    h.blocked = 'usage'
    expect((await fit.POST(req({ name: 'S', rule: 'x' }))).status).toBe(429)
  })
})

describe('moving an email', () => {
  const move = async (body: unknown) => thread.POST(req(body), at({ threadId: 't' }))
  it('puts it there, for its sender too when asked, and an undo gives both back', async () => {
    const { before } = await (await move({ lane: 'team', account: 'box', always: true })).json()
    expect(h.tables.email_thread_index[0]).toMatchObject({ lane: 'team', lane_by: 'person' })
    expect(h.tables.mail_lane).toMatchObject([{ kind: 'team', people: ['dana@larkspur.example'] }])
    expect((await move({ undo: before, account: 'box' })).status).toBe(200)
    expect(h.tables.email_thread_index[0]).toMatchObject({ lane: null, lane_by: null })
    expect(h.tables.mail_lane).toMatchObject([{ people: [] }])
  })
  it('refuses a lane that isn’t theirs, and an email that isn’t', async () => {
    expect((await move({ lane: OWN })).status).toBe(400)
    expect((await move({ lane: 'needs' })).status).toBe(400)
    h.tables.email_thread_index[0].user_id = 'other'
    expect((await move({ lane: 'team' })).status).toBe(404)
  })
})

describe('settings', () => {
  it('answers the lanes and the team’s domain; takes known switches only', async () => {
    expect(await (await settings.GET()).json()).toMatchObject({ team_domain: 'fernhill.example', settings: { tidy: true }, lanes: [{ id: 'needs' }, { id: 'customers' }, { id: 'team' }, { id: 'other' }] })
    expect(await (await settings.PATCH(req({ tidy: false }))).json()).toMatchObject({ settings: { tidy: false } })
    expect((await settings.PATCH(req({ receipts: true }))).status).toBe(400)
  })
})
