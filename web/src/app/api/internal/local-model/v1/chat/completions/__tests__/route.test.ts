import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * POST /api/internal/local-model/v1/chat/completions (models-and-jobs phase 4):
 * who may call it, what it refuses (401, 413, 424 with the plain sentence the
 * AI SDK won't retry, 502 for a malformed answer), what reaches the computer
 * (the cleaned request only: no header, no secret, no address), and the one
 * usage row it logs: no cost, engine local, place device, payer local.
 */
const caller = vi.hoisted(() => ({ value: null as unknown }))
const device = vi.hoisted(() => ({ value: null as unknown }))
const outcome = vi.hoisted(() => ({ value: { kind: 'answered', reply: null } as unknown }))
const enqueued = vi.hoisted(() => [] as unknown[])
const logged = vi.hoisted(() => [] as unknown[])
const rings = vi.hoisted(() => [] as unknown[])
const awaited = vi.hoisted(() => [] as unknown[])
const resolved = vi.hoisted(() => ({ value: null as unknown }))
const deviceReads = vi.hoisted(() => [] as unknown[])

vi.mock('@/lib/admin', () => ({ getServiceClient: () => ({}) }))
vi.mock('@/lib/ai/auth', () => ({ logUsage: vi.fn(async (_u: string, row: unknown) => void logged.push(row)) }))
vi.mock('@/lib/local-agent/local-model-caller', () => ({ localModelCallerFrom: async () => caller.value }))
vi.mock('@/lib/local-agent/doorbell', () => ({ ringDoorbell: async (_s: unknown, _u: string, p: unknown) => void rings.push(p) }))
vi.mock('@/lib/local-agent/local-model-calls', async (orig) => ({
  ...(await orig<typeof import('@/lib/local-agent/local-model-calls')>()),
  readDeviceModel: async (_s: unknown, _u: string, _d: string, _now: number, jobModel: unknown) => (deviceReads.push(jobModel), device.value),
  enqueueLocalCall: async (_s: unknown, input: unknown) => (enqueued.push(input), 'call-1'),
  awaitLocalCall: async (_s: unknown, _id: string, deps: unknown) => (awaited.push(deps), outcome.value),
}))

vi.mock('@/lib/ai/jobs/resolve', () => ({ resolveJob: async () => resolved.value }))

import { POST } from '../route'

const ANA = '0a000000-0000-4000-8000-00000000000a'
const ANA_MAC = 'aa000000-0000-4000-8000-0000000000a1'
const RUN = 'c1000000-0000-4000-8000-0000000000c1'
const WS = 'd1000000-0000-4000-8000-0000000000d1'
const READY = { deviceId: ANA_MAC, name: 'Ana’s Studio', online: true, capable: true, modelLabel: 'qwen3:32b', networkServer: false, perJob: false, contextWindow: null, modelProblem: null }
const CALLER = { family: 'agent_run', userId: ANA, workspaceId: WS, deviceId: ANA_MAC, jobKey: 'dreamer', feature: 'work_run', subject: { kind: 'agent_run', id: RUN } }

function post(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new Request('http://app.test/api/internal/local-model/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-agent-run-secret': 's', 'x-agent-run-token': 't', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  )
}
const BODY = {
  model: 'computer',
  messages: [{ role: 'user', content: 'What is due this week?' }],
  tools: [{ type: 'function', function: { name: 'list_actions', parameters: { type: 'object' } } }],
}

beforeEach(() => {
  caller.value = CALLER
  device.value = READY
  outcome.value = { kind: 'answered', reply: { choices: [{ message: { content: 'Two things.' }, finish_reason: 'stop' }], usage: { prompt_tokens: 40, completion_tokens: 4 } } }
  enqueued.length = 0
  logged.length = 0
  rings.length = 0
  awaited.length = 0
  deviceReads.length = 0
  resolved.value = { engine: 'local', deviceId: ANA_MAC, localModel: null }
})

describe('local-model chat completions route', () => {
  it('a one-shot’s deadline (C7): the wait ends with it, and nothing is queued once it has passed', async () => {
    const until = Date.now() + 60_000
    caller.value = { ...CALLER, family: 'utility', subject: { kind: 'utility' }, until }
    expect((await post(BODY)).status).toBe(200)
    expect(awaited[0]).toMatchObject({ until })
    caller.value = { ...CALLER, family: 'utility', subject: { kind: 'utility' }, until: Date.now() - 1 }
    const late = await post(BODY)
    expect(late.status).toBe(424)
    expect(enqueued).toHaveLength(1)
  })

  it('424 with its own sentence when the computer’s model is on another machine on its network (S1)', async () => {
    device.value = { ...READY, capable: false, modelLabel: null, networkServer: true }
    const res = await post(BODY)
    expect(res.status).toBe(424)
    expect((await res.json()).error.message).toMatch(/another machine on its network/)
    expect(enqueued).toHaveLength(0)
  })

  it('one per job: the model comes from the person’s setting now, never the caller, and rides on the queued request', async () => {
    resolved.value = { engine: 'local', deviceId: ANA_MAC, localModel: 'qwen3:1.7b' }
    device.value = { ...READY, modelLabel: 'qwen3:1.7b', perJob: true, contextWindow: 40_960 }
    expect((await post({ ...BODY, model: 'something-else' })).status).toBe(200)
    expect(deviceReads).toEqual(['qwen3:1.7b'])
    const queued = enqueued[0] as { request: { model?: string }; modelLabel: string }
    expect(queued.request.model).toBe('qwen3:1.7b')
    expect(queued.modelLabel).toBe('qwen3:1.7b')
  })

  it('a job set elsewhere, or to another computer, names no model: the computer’s own pick runs, as before', async () => {
    resolved.value = { engine: 'local', deviceId: 'another-mac', localModel: 'qwen3:1.7b' }
    expect((await post(BODY)).status).toBe(200)
    expect(deviceReads).toEqual([null])
    expect((enqueued[0] as { request: Record<string, unknown> }).request).not.toHaveProperty('model')
    resolved.value = null
    expect((await post(BODY)).status).toBe(200)
    expect(deviceReads).toEqual([null, null])
  })

  it('424 with the plain sentence when the job’s own model is gone', async () => {
    resolved.value = { engine: 'local', deviceId: ANA_MAC, localModel: 'qwen3:1.7b' }
    device.value = { ...READY, capable: false, modelLabel: null, perJob: true, modelProblem: 'qwen3:1.7b isn’t on Ana’s Studio any more. Pick another model for this job.' }
    const res = await post(BODY)
    expect(res.status).toBe(424)
    expect((await res.json()).error.message).toBe('qwen3:1.7b isn’t on Ana’s Studio any more. Pick another model for this job.')
    expect(enqueued).toHaveLength(0)
  })

  it('401 without a caller', async () => {
    caller.value = null
    const res = await post(BODY)
    expect(res.status).toBe(401)
    expect(enqueued).toHaveLength(0)
  })

  it('answers whole: queues the cleaned request only, rings the computer, logs one zero-cost local row', async () => {
    const res = await post(BODY)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.choices[0].message.content).toBe('Two things.')
    expect(json.model).toBe('qwen3:32b')
    expect(enqueued).toHaveLength(1)
    const sent = enqueued[0] as { request: Record<string, unknown>; userId: string; deviceId: string; subject: unknown }
    expect(sent.userId).toBe(ANA)
    expect(sent.deviceId).toBe(ANA_MAC)
    expect(Object.keys(sent.request).sort()).toEqual(['messages', 'tools'])
    expect(JSON.stringify(sent.request)).not.toMatch(/secret|token|computer|http/)
    expect(rings).toEqual([{ reason: 'model_call', callId: 'call-1' }])
    expect(logged).toEqual([
      expect.objectContaining({
        provider: 'local-model',
        model: 'local-model/qwen3:32b',
        costUsd: 0,
        inputTokens: 40,
        outputTokens: 4,
        idempotencyKey: 'local-model-call:call-1',
        ledger: { jobKey: 'dreamer', engine: 'local', place: 'device', deviceId: ANA_MAC, payer: 'local' },
        metadata: expect.objectContaining({ agent_run_id: RUN, workspace_id: WS }),
      }),
    ])
  })

  it('answers as a stream when the agent asks for one', async () => {
    const res = await post({ ...BODY, stream: true })
    expect(res.headers.get('content-type')).toMatch(/text\/event-stream/)
    const text = await res.text()
    expect(text).toContain('"content":"Two things."')
    expect(text.trim().endsWith('data: [DONE]')).toBe(true)
  })

  it('424 with a plain sentence when the computer isn’t there (the AI SDK does not retry a 424)', async () => {
    device.value = { ...READY, online: false }
    const res = await post(BODY)
    expect(res.status).toBe(424)
    expect((await res.json()).error).toMatchObject({ code: 'COMPUTER_UNAVAILABLE', message: 'Ana’s Studio isn’t connected.' })
    expect(enqueued).toHaveLength(0)
    device.value = { ...READY, capable: false, modelLabel: null }
    expect((await (await post(BODY)).json()).error.message).toBe('Ana’s Studio has no local model picked.')
  })

  it('424 when the computer goes mid-call, or never picks up; nothing is logged', async () => {
    outcome.value = { kind: 'timed_out', lost: true }
    let res = await post(BODY)
    expect(res.status).toBe(424)
    expect((await res.json()).error.message).toBe('Ana’s Studio stopped checking in while its model was answering.')
    outcome.value = { kind: 'not_picked_up' }
    res = await post(BODY)
    expect((await res.json()).error.message).toMatch(/didn’t pick up/)
    expect(logged).toHaveLength(0)
  })

  it('502 MODEL_REPLY_MALFORMED for a tool it wasn’t offered, or arguments that aren’t JSON', async () => {
    outcome.value = { kind: 'answered', reply: { choices: [{ message: { content: null, tool_calls: [{ id: 'c', function: { name: 'delete_action', arguments: '{}' } }] } }] } }
    let res = await post(BODY)
    expect(res.status).toBe(502)
    expect((await res.json()).error.code).toBe('MODEL_REPLY_MALFORMED')
    outcome.value = { kind: 'answered', reply: { choices: [{ message: { content: null, tool_calls: [{ id: 'c', function: { name: 'list_actions', arguments: '{oops' } }] } }] } }
    res = await post(BODY)
    expect(res.status).toBe(502)
    expect(logged).toHaveLength(0)
  })

  it('413 past 4 MiB, by its declared length or its body; a 100K-token prompt goes', async () => {
    let res = await post(BODY, { 'content-length': String(5 * 1024 * 1024) })
    expect(res.status).toBe(413)
    res = await post({ ...BODY, messages: [{ role: 'user', content: 'x'.repeat(4 * 1024 * 1024 + 10) }] })
    expect(res.status).toBe(413)
    expect((await res.json()).error.code).toBe('REQUEST_TOO_LARGE')
    res = await post({ ...BODY, messages: [{ role: 'user', content: 'word '.repeat(100_000) }] })
    expect(res.status).toBe(200)
  })

  it('400 for a body that isn’t JSON', async () => {
    expect((await post('{not json')).status).toBe(400)
  })
})
