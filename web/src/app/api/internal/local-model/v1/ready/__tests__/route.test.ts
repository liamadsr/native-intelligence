import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * GET /api/internal/local-model/v1/ready, for a turn that cannot be refused
 * (a chat turn, a meeting's live turn): `local` while the computer is ready,
 * else `ours`. Never `refused`, and never anything without an agent's secret.
 */
const caller = vi.hoisted(() => ({ value: null as unknown }))
const device = vi.hoisted(() => ({ value: null as unknown }))
const resolved = vi.hoisted(() => ({ value: null as unknown }))
const deviceReads = vi.hoisted(() => [] as unknown[])

vi.mock('@/lib/admin', () => ({ getServiceClient: () => ({}) }))
vi.mock('@/lib/local-agent/local-model-caller', () => ({ localModelCallerFrom: async () => caller.value }))
vi.mock('@/lib/ai/jobs/resolve', () => ({ resolveJob: async () => resolved.value }))
vi.mock('@/lib/ai/jobs/local-route', () => ({ localStepReadiness: async () => ({ where: 'refused', reason: 'not this test' }) }))
vi.mock('@/lib/local-agent/local-model-calls', async (orig) => ({
  ...(await orig<typeof import('@/lib/local-agent/local-model-calls')>()),
  readDeviceModel: async (_s: unknown, _u: string, _d: string, _now: number, jobModel: unknown) => (deviceReads.push(jobModel), device.value),
}))

import { GET } from '../route'

const ANA = '0a000000-0000-4000-8000-00000000000a'
const ANA_MAC = 'aa000000-0000-4000-8000-0000000000a1'
const WS = 'd1000000-0000-4000-8000-0000000000d1'
const READY = { deviceId: ANA_MAC, name: 'Ana’s Studio', online: true, capable: true, modelLabel: 'qwen3:32b', networkServer: false, perJob: false, contextWindow: null, modelProblem: null }
const LIVE = { family: 'live', userId: ANA, workspaceId: WS, deviceId: ANA_MAC, jobKey: 'meetings', feature: 'live_agent', subject: { kind: 'utility' } }

const get = (headers: Record<string, string>) => GET(new Request('http://app.test/api/internal/local-model/v1/ready', { headers }))
const LIVE_HEADERS = { 'x-live-agent-secret': 's', 'x-live-agent-token': 't' }

beforeEach(() => {
  caller.value = LIVE
  device.value = READY
  resolved.value = { engine: 'local', deviceId: ANA_MAC, localModel: 'qwen3:32b' }
  deviceReads.length = 0
})

describe('local-model readiness route: a meeting’s live turn', () => {
  it('no agent secret: 401', async () => {
    expect((await get({})).status).toBe(401)
  })

  it('the computer is ready: local, read with the Meetings setting’s own model', async () => {
    const res = await get(LIVE_HEADERS)
    expect(await res.json()).toEqual({ where: 'local' })
    expect(deviceReads).toEqual(['qwen3:32b'])
  })

  it('the computer is off or gone: ours, never refused', async () => {
    device.value = { ...READY, online: false }
    expect(await (await get(LIVE_HEADERS)).json()).toEqual({ where: 'ours' })
    device.value = null
    expect(await (await get(LIVE_HEADERS)).json()).toEqual({ where: 'ours' })
  })

  it('Meetings moved off this computer mid-turn: the next step is ours', async () => {
    resolved.value = { engine: 'local', deviceId: 'bb000000-0000-4000-8000-0000000000b1', localModel: 'llama' }
    expect(await (await get(LIVE_HEADERS)).json()).toEqual({ where: 'ours' })
    expect(deviceReads).toEqual([null])
    resolved.value = { engine: 'ours' }
    expect(await (await get(LIVE_HEADERS)).json()).toEqual({ where: 'ours' })
  })

  it('a token that does not verify: ours', async () => {
    caller.value = null
    expect(await (await get(LIVE_HEADERS)).json()).toEqual({ where: 'ours' })
  })
})
