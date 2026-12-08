/**
 * The computer's side of a server job's model call (models-and-jobs phase 4):
 * the pending list names the call, the person's own computer claims it once
 * and answers it once; another person, another computer, a second claim and
 * an answer past 1 MiB are refused. Over the in-memory service client.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ user: 'u' as string | null, db: null as unknown }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: m.user ? { id: m.user } : null } }) } }),
}))
vi.mock('@/lib/supabase/service', () => ({ getServiceClient: () => m.db }))
vi.mock('@/lib/chatgpt/plan-route', () => ({ chatgptPlanFor: async () => false }))

import { GET as pendingGET } from '../device/pending/route'
import { POST as callPOST } from '../device/model-calls/[id]/route'
import { enqueueLocalCall } from '@/lib/local-agent/local-model-calls'
import { MAX_LOCAL_REPLY_BYTES } from '@/lib/local-agent/local-model-wire'
import { DEVICE, OTHER, USER, seeded, type FakeDb } from '@/lib/local-agent/__tests__/fake-db'

const post = (body: unknown) => new Request('http://localhost/api/x', { method: 'POST', headers: { origin: 'http://localhost' }, body: typeof body === 'string' ? body : JSON.stringify(body) })
const params = (id: string) => ({ params: Promise.resolve({ id }) })
const REQUEST = { messages: [{ role: 'user', content: 'What is due?' }] }

let db: FakeDb
const env = { ...process.env }
beforeEach(() => {
  m.user = USER
  db = seeded()
  m.db = db
  process.env.LOCAL_AGENT_TOKEN_SECRET = 'routes-test-secret'
  vi.spyOn(console, 'info').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
  process.env = { ...env }
  vi.restoreAllMocks()
})

const queue = () => enqueueLocalCall(db as never, { userId: USER, deviceId: DEVICE, jobKey: 'dreamer', subject: { kind: 'utility' }, request: REQUEST, modelLabel: 'qwen3:32b' })

describe('model calls on the computer', () => {
  it('the pending list names the call; claim hands its request once; answer once', async () => {
    const id = await queue()
    const pending = await (await pendingGET(new Request(`http://localhost/api/x?deviceId=${DEVICE}`))).json()
    expect(pending.localModelCalls).toEqual([{ id }])
    const claim = await callPOST(post({ deviceId: DEVICE, action: 'claim' }), params(id))
    expect(claim.status).toBe(200)
    expect(await claim.json()).toEqual({ request: REQUEST })
    expect((await callPOST(post({ deviceId: DEVICE, action: 'claim' }), params(id))).status).toBe(409)
    const answer = await callPOST(post({ deviceId: DEVICE, action: 'answer', reply: { choices: [{ message: { content: 'ok' } }] } }), params(id))
    expect(answer.status).toBe(200)
    expect((await callPOST(post({ deviceId: DEVICE, action: 'answer', reply: { choices: [] } }), params(id))).status).toBe(409)
  })

  it('the list is in the order to take them, in the same shape an older app reads ({ id } each, nothing it must know)', async () => {
    const t0 = Date.now()
    const dreamer = await enqueueLocalCall(db as never, { userId: USER, deviceId: DEVICE, jobKey: 'dreamer', subject: { kind: 'utility' }, request: REQUEST, modelLabel: 'qwen3:32b' }, t0 - 2_000)
    const mine = await enqueueLocalCall(db as never, { userId: USER, deviceId: DEVICE, jobKey: 'main_messages', subject: { kind: 'utility' }, request: REQUEST, modelLabel: 'qwen3:32b' }, t0 - 1_000)
    const pending = await (await pendingGET(new Request(`http://localhost/api/x?deviceId=${DEVICE}`))).json()
    // The person's own (a meeting's, a chat's) says so: a desktop with two slots keeps one for these.
    expect(pending.localModelCalls).toEqual([{ id: mine, waitedOn: true }, { id: dreamer }])
    // An older app answers in the order it is told and claims each by its id, as before.
    for (const id of [mine, dreamer]) expect((await callPOST(post({ deviceId: DEVICE, action: 'claim' }), params(id))).status).toBe(200)
  })

  it('another person can’t claim it; signed out is 401', async () => {
    const id = await queue()
    m.user = OTHER
    expect((await callPOST(post({ deviceId: DEVICE, action: 'claim' }), params(id))).status).toBe(409)
    m.user = null
    expect((await callPOST(post({ deviceId: DEVICE, action: 'claim' }), params(id))).status).toBe(401)
  })

  it('a failure carries its sentence; an answer past 1 MiB is refused whole', async () => {
    const id = await queue()
    await callPOST(post({ deviceId: DEVICE, action: 'claim' }), params(id))
    const big = { deviceId: DEVICE, action: 'answer', reply: { choices: [{ message: { content: 'x'.repeat(MAX_LOCAL_REPLY_BYTES + 5_000) } }] } }
    expect((await callPOST(post(big), params(id))).status).toBe(413)
    expect((await callPOST(post({ deviceId: DEVICE, action: 'fail', reason: 'The model isn’t loaded.' }), params(id))).status).toBe(200)
    expect(db.tables.local_model_call[0]).toMatchObject({ status: 'failed', reason: 'The model isn’t loaded.' })
  })

  it('off-shape: a bad id, a bad device, an unknown action', async () => {
    expect((await callPOST(post({ deviceId: DEVICE, action: 'claim' }), params('nope'))).status).toBe(400)
    const id = await queue()
    expect((await callPOST(post({ deviceId: 'x', action: 'claim' }), params(id))).status).toBe(400)
    expect((await callPOST(post({ deviceId: DEVICE, action: 'run' }), params(id))).status).toBe(400)
  })
})
