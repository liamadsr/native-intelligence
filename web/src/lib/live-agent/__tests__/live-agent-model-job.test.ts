/**
 * The live agent's model and the person's 'meetings' AI job setting
 * (docs/plans/models-and-jobs.md): Flash with no row or no person, the row's
 * fast model with one, a model the job doesn't allow ignored, the plan gate,
 * and a failed read running Flash.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const jobs = vi.hoisted(() => ({
  readJobSettings: vi.fn(async (..._a: unknown[]): Promise<unknown[]> => []),
  usage: { is_paid_plan: true } as Record<string, unknown> | null,
  /** The computer a local setting names, as readDeviceModel reads it. */
  device: null as Record<string, unknown> | null,
}))
vi.mock('@/lib/local-agent/local-model-calls', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/local-agent/local-model-calls')>()),
  readDeviceModel: async () => jobs.device,
}))
vi.mock('@/lib/ai/jobs/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/jobs/store')>()),
  readJobSettings: (...a: unknown[]) => jobs.readJobSettings(...a),
  readUsagePlanRow: async () => jobs.usage,
}))

import { resolveLiveAgentModel } from '../turn-composition'
import { surfaceModel } from '@/lib/ai/model-defaults'

const user = {} as never
const MAC = 'aa000000-0000-4000-8000-0000000000a1'
const service = { service: true } as never
const row = (model: string) => ({ jobKey: 'meetings', engine: 'ours', model, effort: null, deviceId: null, ifUnavailable: null, waitMinutes: null, waitThen: null, updatedAt: null })

beforeEach(() => {
  jobs.readJobSettings.mockReset()
  jobs.readJobSettings.mockResolvedValue([])
  jobs.usage = { is_paid_plan: true }
  jobs.device = null
})

describe('resolveLiveAgentModel and the meetings job', () => {
  it('no person, or no row: Flash (SURFACE_MODELS.live_agent), the row read with the service client', async () => {
    expect(await resolveLiveAgentModel(user, 'ws-1', null)).toBe(surfaceModel('live_agent'))
    expect(jobs.readJobSettings).not.toHaveBeenCalled()
    expect(await resolveLiveAgentModel(user, 'ws-1', null, { userId: 'user-1', service })).toBe(surfaceModel('live_agent'))
    expect(jobs.readJobSettings).toHaveBeenCalledWith(service, 'user-1', ['meetings'])
  })

  it("a row runs its fast model; one the job doesn't allow (a strong model) runs Flash", async () => {
    jobs.readJobSettings.mockResolvedValue([row('claude-haiku-5-5')])
    expect(await resolveLiveAgentModel(user, 'ws-1', null, { userId: 'user-1', service })).toBe('claude-haiku-5-5')
    jobs.readJobSettings.mockResolvedValue([row('claude-opus-5-5')])
    expect(await resolveLiveAgentModel(user, 'ws-1', null, { userId: 'user-1', service })).toBe(surfaceModel('live_agent'))
  })

  it('the plan gate: a fast model needs no paid plan', async () => {
    jobs.usage = { is_paid_plan: false }
    jobs.readJobSettings.mockResolvedValue([row('gpt-5.6-luna')])
    expect(await resolveLiveAgentModel(user, 'ws-1', null, { userId: 'user-1', service })).toBe('gpt-5.6-luna')
  })

  it('a meetings row set to a computer that is there: the turn is signed to that computer', async () => {
    jobs.readJobSettings.mockResolvedValue([{ ...row('qwen3:32b'), engine: 'local', model: null, deviceId: MAC }])
    jobs.device = { deviceId: MAC, name: 'Maple Mac', online: true, capable: true, modelLabel: 'qwen3:32b', networkServer: false }
    expect(await resolveLiveAgentModel(user, 'ws-1', null, { userId: 'user-1', service })).toBe(`local-model/${MAC}`)
    // An eval capture is graded against our models.
    expect(await resolveLiveAgentModel(user, 'ws-1', null, { userId: 'user-1', service, oursOnly: true })).toBe(surfaceModel('live_agent'))
  })

  it('a meetings row set to a computer that is off, or gone: Flash on ours (a live turn can’t wait)', async () => {
    jobs.readJobSettings.mockResolvedValue([{ ...row('qwen3:32b'), engine: 'local', model: null, deviceId: MAC }])
    jobs.device = { deviceId: MAC, name: 'Maple Mac', online: false, capable: true, modelLabel: 'qwen3:32b', networkServer: false }
    expect(await resolveLiveAgentModel(user, 'ws-1', null, { userId: 'user-1', service })).toBe(surfaceModel('live_agent'))
    jobs.device = null
    expect(await resolveLiveAgentModel(user, 'ws-1', null, { userId: 'user-1', service })).toBe(surfaceModel('live_agent'))
  })

  it('a failed read runs Flash', async () => {
    jobs.readJobSettings.mockRejectedValue(new Error('down'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await resolveLiveAgentModel(user, 'ws-1', null, { userId: 'user-1', service })).toBe(surfaceModel('live_agent'))
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})
