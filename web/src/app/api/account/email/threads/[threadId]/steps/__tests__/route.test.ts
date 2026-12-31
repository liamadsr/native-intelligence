/** The steps under a reply: read, tried again, left. Only ids come from the page, and only a press runs one. */
import { NextRequest } from 'next/server'
import { beforeEach, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ signedIn: true, on: true, find: vi.fn(), claim: vi.fn(), finish: vi.fn(), leave: vi.fn(), settled: vi.fn() }))
vi.mock('@/lib/email/mail-lanes-flag', () => ({ mailLanesOn: () => h.on }))
vi.mock('@/lib/admin', () => ({ getServiceClient: () => 'db' }))
vi.mock('@/lib/api-auth', () => ({ requireWorkspace: async () => (h.signedIn ? { supabase: {}, user: { id: 'u' }, workspaceId: 'w' } : new Response('{}', { status: 401 })) }))
vi.mock('@/lib/email/find-steps', () => ({ stepsForReply: h.find }))
vi.mock('@/lib/email/step-store', async (real) => ({ ...(await real<object>()), claimSteps: h.claim, finishSteps: h.finish, leaveStep: h.leave, readSettled: h.settled }))
const { POST } = await import('../route')

const ID = '0a000000-0000-4000-8000-000000000001'
const SCOPE = { userId: 'u', workspaceId: 'w', threadId: 't' }
const post = async (body: unknown) => {
  const res = await POST(new NextRequest('http://localhost/x', { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ threadId: 't' }) })
  return [res.status, await res.json()] as const
}
const row = { id: ID, tool: 'create_action', input: { title: 'Secret id 7' }, input_hash: 'x', title: 'Add a task', detail: 'd', done_words: 'ok', quote: 'q', status: 'offered', problem: null, created_at: new Date().toISOString(), settled_at: null }
beforeEach(() => {
  vi.resetAllMocks()
  h.signedIn = h.on = true
  h.find.mockResolvedValue([row])
  h.settled.mockResolvedValue([])
  h.claim.mockResolvedValue({ rows: [row], steps: [] })
  h.finish.mockResolvedValue([{ id: ID, status: 'done' }])
})

it('asks for a signed-in person, and isn’t there while the new Mail is off', async () => {
  h.signedIn = false
  expect((await post({ draft: 'd' }))[0]).toBe(401)
  h.signedIn = true
  h.on = false
  expect((await post({ draft: 'd' }))[0]).toBe(404)
  expect(h.find).not.toHaveBeenCalled()
})

it('reading runs nothing, and never hands the page the call itself', async () => {
  const [, body] = await post({ draft: 'd', account: 'box', zone: 'America/New_York' })
  expect(body.steps).toHaveLength(1)
  expect(JSON.stringify(body)).not.toContain('Secret id')
  expect(h.find).toHaveBeenCalledWith('db', SCOPE, { draftId: 'd', accountId: 'box', timeZone: 'America/New_York' })
  await post({})
  expect(h.settled).toHaveBeenCalled()
  expect(h.claim).not.toHaveBeenCalled()
})

it('tries one again, or leaves it, by its id only', async () => {
  expect((await post({ retry: ID }))[1]).toEqual({ steps: [{ id: ID, status: 'done' }] })
  expect(h.claim).toHaveBeenCalledWith('db', SCOPE, [ID], ['failed'])
  expect(h.finish).toHaveBeenCalledWith('db', SCOPE, [row])
  // Another device has it: how it stands, and nothing is run.
  h.claim.mockResolvedValueOnce({ rows: [], steps: [{ id: ID, status: 'running' }] })
  expect((await post({ retry: ID }))[1]).toEqual({ steps: [{ id: ID, status: 'running' }] })
  expect(h.finish).toHaveBeenCalledTimes(1)
  await post({ leave: ID })
  expect(h.leave).toHaveBeenCalledWith('db', SCOPE, ID)
  expect((await post({ retry: { tool: 'write_rows' } }))[0]).toBe(400)
  expect((await post({ draft: 5 }))[0]).toBe(400)
  expect(h.claim).toHaveBeenCalledTimes(2)
})

it('before migration 753 a reply has no steps, and is still sent', async () => {
  h.find.mockRejectedValue(Object.assign(new Error('mail steps: relation "mail_step" does not exist'), { code: '42P01' }))
  expect(await post({ draft: 'd' })).toEqual([200, { steps: [] }])
})
