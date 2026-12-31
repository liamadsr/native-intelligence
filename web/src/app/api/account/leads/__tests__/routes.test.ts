/** The Leads routes: who may do what, and that only the send route sends. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { contact, lead, leadsDb, mailLead, WS, ANA, type Tables } from '@/lib/leads/__tests__/fixtures'

const h = vi.hoisted(() => ({ db: null as unknown, role: 'owner', signedIn: true, deals: new Map<string, unknown>(), event: vi.fn(async () => ({ ids: [] })), send: vi.fn(), write: vi.fn(), pass: vi.fn(async () => ({ looked: 0, new: 0, waiting: 0 })) }))
const auth = () => (h.signedIn ? { supabase: h.db, user: { id: ANA }, workspaceId: WS, member: { id: 'member-ana', role: h.role } } : NextResponse.json({ error: 'Unauthorized' }, { status: 401 }))
vi.mock('@/lib/api-auth', () => ({ requireWorkspace: async () => auth(), requireWorkspaceMember: async () => auth() }))
vi.mock('@/lib/inngest/client', () => ({ inngest: { send: h.event, createFunction: vi.fn() } }))
vi.mock('@/lib/admin', () => ({ getServiceClient: () => h.db }))
vi.mock('@/lib/leads/send', () => ({ sendLeadReply: h.send }))
vi.mock('@/lib/leads/reply', async (original) => ({ ...(await original<object>()), writeLeadReply: h.write }))
vi.mock('@/lib/ai/auth', () => ({ checkUsageLimits: async () => {} }))
vi.mock('@/lib/leads/notify', () => ({ leadNudgePass: h.pass }))
vi.mock('@/lib/leads/deal', async (original) => ({ ...(await original<object>()), dealsOfLeads: async () => ({ deals: h.deals, pipelines: [] }) }))
vi.mock('@/lib/crm/deals', async (original) => ({ ...(await original<object>()), listPipelines: async () => [] }))

import { POST as add } from '../route'
import { GET as readSettings, PATCH as saveSettings } from '../settings/route'
import { GET as count } from '../count/route'
import { GET as readOne, PATCH as change } from '../[contactId]/route'
import { DELETE as stop, POST as write } from '../[contactId]/reply/route'
import { POST as send } from '../[contactId]/send/route'
import { POST as tryOne } from '../test/route'
import { POST as answered } from '../[contactId]/answered/route'

const DANA = 'c1000000-0000-4000-8000-0000000000c1'
const req = (body?: unknown, method = 'POST') => new NextRequest('http://localhost/api/account/leads', { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
const at = (contactId = DANA) => ({ params: Promise.resolve({ contactId }) })
let tables: Tables
const setup = (over: Tables = {}) => {
  const made = leadsDb({ contact: [contact({ id: DANA })], lead: [lead({ contact_id: DANA })], ...over })
  h.db = made.db
  tables = made.tables
}
beforeEach(() => {
  h.role = 'owner'
  h.signedIn = true
  h.deals = new Map()
  h.send.mockReset().mockResolvedValue({ ok: true })
  h.write.mockReset()
  setup()
})

it('every route wants a signed-in person', async () => {
  h.signedIn = false
  for (const res of [await add(req({ name: 'X' })), await readSettings(), await saveSettings(req({}, 'PATCH')), await count(), await readOne(req(undefined, 'GET'), at()), await change(req({}, 'PATCH'), at()), await send(req({ draft_id: 'd', text: 't' }), at()), await answered(req(), at())]) expect(res.status).toBe(401)
  expect(h.send).not.toHaveBeenCalled()
})

describe('settings', () => {
  it('an admin changes the nudge, and nothing else of the workspace’s settings', async () => {
    setup({ workspace: [{ id: WS, settings: { theme: 'x' } }] })
    expect((await saveSettings(req({ nudge_minutes: 60 }, 'PATCH'))).status).toBe(200)
    expect(tables.workspace[0].settings).toMatchObject({ theme: 'x', leads: { nudge_minutes: 60, email: true } })
  })
  it('a member reads them and can’t change them', async () => {
    h.role = 'member'
    expect(await (await readSettings()).json()).toMatchObject({ settings: { nudge_minutes: 120 }, can_edit: false })
    expect((await saveSettings(req({ nudge_minutes: 60 }, 'PATCH'))).status).toBe(403)
  })
  it('refuses a wrong value', async () => {
    expect((await saveSettings(req({ nudge_minutes: 1 }, 'PATCH'))).status).toBe(400)
  })
})

describe('adding by hand', () => {
  it('makes the contact and the lead, already told', async () => {
    const res = await add(req({ name: 'Omar Haddad', phone: '(303) 555-0190', request: 'Two runners' }))
    expect(res.status).toBe(201)
    const { contact_id } = (await res.json()) as { contact_id: string }
    expect(tables.contact.find((c) => c.id === contact_id)).toMatchObject({ full_name: 'Omar Haddad', relationship_type: 'lead' })
    expect(tables.lead.find((l) => l.contact_id === contact_id)).toMatchObject({ source: 'manual', turn: 'yours', notified_at: expect.any(String) })
  })
  it('someone whose deal was closed comes back to your turn', async () => {
    h.deals = new Map([[DANA, { status: 'won' }]])
    setup({ contact: [contact({ id: DANA, phone: '+13035550142' })], lead: [lead({ contact_id: DANA, turn: 'theirs', waiting_since: null, answered_at: '2026-12-28T15:10:00.000Z', opened_at: '2026-11-01T00:00:00.000Z' })] })
    await add(req({ name: 'Dana Whitlock', phone: '303 555 0142' }))
    expect(tables.lead[0].turn).toBe('yours')
    expect(Date.parse(String(tables.lead[0].opened_at))).toBeGreaterThan(Date.parse('2026-12-01'))
  })
  it('someone already in the CRM keeps their one contact; a bad address is refused', async () => {
    setup({ contact: [contact({ id: DANA, phone: '+13035550142' })], lead: [] })
    expect(await (await add(req({ name: 'Dana W', phone: '303 555 0142' }))).json()).toEqual({ contact_id: DANA })
    expect(tables.contact).toHaveLength(1)
    expect((await add(req({ name: 'X', email: 'not-an-address' }))).status).toBe(400)
    expect((await add(req({ phone: '303 555 0142' }))).status).toBe(400)
  })
})

describe('one lead', () => {
  it('reads null for someone who never got in touch', async () => {
    setup({ lead: [] })
    expect(await (await readOne(req(undefined, 'GET'), at())).json()).toEqual({ lead: null })
    expect((await readOne(req(undefined, 'GET'), at('nope'))).status).toBe(404)
  })
  it('sends only with the draft and the words the person saw, and passes a refusal on', async () => {
    setup({ lead: [mailLead({ contact_id: DANA })] })
    expect((await send(req({ text: 'Hi' }), at())).status).toBe(400)
    expect(h.send).not.toHaveBeenCalled()
    expect((await send(req({ draft_id: 'dr-1', text: 'Hi' }), at())).status).toBe(200)
    expect(h.send.mock.calls[0].slice(2)).toEqual([ANA, { draftId: 'dr-1', text: 'Hi', again: false }])
    h.send.mockResolvedValue({ ok: false, status: 502, error: "That didn't send. Your reply is saved" })
    const failed = await send(req({ draft_id: 'dr-1', text: 'Hi' }), at())
    expect([failed.status, ((await failed.json()) as { error: string }).error]).toEqual([502, "That didn't send. Your reply is saved"])
  })
  it('“I answered” stops the clock and sends nothing', async () => {
    expect((await answered(req(), at())).status).toBe(200)
    expect(tables.lead[0]).toMatchObject({ turn: 'theirs', waiting_since: null })
    expect(h.send).not.toHaveBeenCalled()
  })
  it('changes can text and a caller’s words; an email’s reply is its draft, not this', async () => {
    expect((await change(req({ can_text: true, reply_text: ' Hi Dana ' }, 'PATCH'), at())).status).toBe(200)
    expect(tables.lead[0]).toMatchObject({ can_text: true, reply_text: 'Hi Dana' })
    for (const bad of [{}, { can_text: 'yes' }, { reply_text: '' }, { stage: '' }]) expect((await change(req(bad, 'PATCH'), at())).status, JSON.stringify(bad)).toBe(400)
    setup({ lead: [mailLead({ contact_id: DANA })] })
    expect((await change(req({ reply_text: 'Hi' }, 'PATCH'), at())).status).toBe(400)
  })
  it('counts who is waiting', async () => {
    expect(await (await count()).json()).toEqual({ waiting: 1 })
  })
})

describe('the one front door', () => {
  it('a reply on no mail thread is sent with no draft; a missing one is refused', async () => {
    expect((await send(req({ draft_id: null, text: 'Hi' }), at())).status).toBe(200)
    expect(h.send).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ contact_id: DANA }), ANA, { draftId: null, text: 'Hi', again: false })
    expect((await send(req({ text: 'Hi' }), at())).status).toBe(400)
  })

  it('"No, keep them apart" is kept', async () => {
    setup({ lead: [lead({ contact_id: DANA, maybe_same_as: 'c-old' })] })
    expect((await change(req({ maybe_same_as: null }, 'PATCH'), at())).status).toBe(200)
    expect(tables.lead[0].maybe_same_as).toBeNull()
  })

  it('a test lead is one per person, however often it is pressed', async () => {
    setup({ contact: [], lead: [] })
    for (const kind of ['lead', 'lead', 'booking']) expect((await tryOne(req({ kind }))).status).toBe(201)
    expect(tables.contact).toHaveLength(1)
    expect(tables.lead).toHaveLength(1)
    expect(tables.lead[0]).toMatchObject({ source: 'booking', turn: 'theirs' })
    expect(tables.lead[0].booked_for).toBeTruthy()
    expect((await tryOne(req({ kind: 'other' }))).status).toBe(400)
  })
})

describe('stopping a reply, and another number', () => {
  it('Stop marks the lead and sends nothing; another member can’t', async () => {
    setup({ lead: [lead({ contact_id: DANA, writing_at: new Date().toISOString() })] })
    const res = await stop(req(undefined, 'DELETE'), at())
    expect(res.status).toBe(200)
    expect((await res.json()).lead).toMatchObject({ writing: false, group: 'yours' })
    expect(tables.lead[0]).toMatchObject({ writing_at: null, writing_stopped_at: expect.any(String), turn: 'yours' })
    expect(h.send).not.toHaveBeenCalled()
    setup({ lead: [lead({ contact_id: DANA, user_id: 'user-ben' })] })
    expect((await stop(req(undefined, 'DELETE'), at())).status).toBe(403)
  })
  it('a write that was stopped is not an error', async () => {
    h.write.mockResolvedValue('stopped')
    expect((await write(req(), at())).status).toBe(200)
  })
  it('another member can’t point the reply at another number', async () => {
    setup({ lead: [lead({ contact_id: DANA, user_id: 'user-ben' })] })
    expect((await change(req({ phone: '845 555 0177' }, 'PATCH'), at())).status).toBe(403)
    expect(tables.lead[0].reach_phone).toBeNull()
  })
  it('a number that isn’t one is refused', async () => {
    expect((await change(req({ phone: 'call me' }, 'PATCH'), at())).status).toBe(400)
    expect(tables.lead[0].reach_phone).toBeNull()
  })
})
