/**
 * A cloud coding run's model and the person's AI job settings
 * (docs/plans/models-and-jobs.md): no row runs today's model, a row its own
 * (Anthropic models only), a premium pick needs a paid plan, and the code
 * reviewer of every model the job allows is of another vendor.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const jobs = vi.hoisted(() => ({
  readJobSettings: vi.fn(async (..._a: unknown[]): Promise<unknown[]> => []),
  usage: { is_paid_plan: true } as Record<string, unknown> | null,
}))
vi.mock('@/lib/ai/jobs/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/jobs/store')>()),
  readJobSettings: (...a: unknown[]) => jobs.readJobSettings(...a),
  readUsagePlanRow: async () => jobs.usage,
}))

import { cloudCodingModel } from '../spec-rebuild'
import { jobDefinition } from '@/lib/ai/jobs/catalog'
import { surfaceModel } from '@/lib/ai/model-defaults'
import { differentVendors, pickCodeReviewerModel } from '@/lib/ai/reviewer-model'

const supabase = {} as never
const row = (model: string) => ({ jobKey: 'cloud_coding', engine: 'ours', model, effort: null, deviceId: null, ifUnavailable: null, waitMinutes: null, waitThen: null, updatedAt: null })

beforeEach(() => {
  jobs.readJobSettings.mockReset()
  jobs.readJobSettings.mockResolvedValue([])
  jobs.usage = { is_paid_plan: true }
})

describe('cloudCodingModel', () => {
  it("no row, or no person: today's model (SURFACE_MODELS.coding_runs)", async () => {
    expect(await cloudCodingModel(supabase, 'user-1')).toBe(surfaceModel('coding_runs'))
    expect(jobs.readJobSettings).toHaveBeenCalledWith(supabase, 'user-1', ['cloud_coding'])
    jobs.readJobSettings.mockClear()
    expect(await cloudCodingModel(supabase, null)).toBe(surfaceModel('coding_runs'))
    expect(jobs.readJobSettings).not.toHaveBeenCalled()
  })

  it("a row runs its model; a model the job doesn't allow runs today's", async () => {
    jobs.readJobSettings.mockResolvedValue([row('claude-haiku-5-5')])
    expect(await cloudCodingModel(supabase, 'user-1')).toBe('claude-haiku-5-5')
    jobs.readJobSettings.mockResolvedValue([row('deepseek-v4-flash')])
    expect(await cloudCodingModel(supabase, 'user-1')).toBe(surfaceModel('coding_runs'))
  })

  it('a premium pick (Opus) runs on a paid plan only', async () => {
    jobs.readJobSettings.mockResolvedValue([row('claude-opus-5-5')])
    expect(await cloudCodingModel(supabase, 'user-1')).toBe('claude-opus-5-5')
    jobs.usage = { is_paid_plan: false }
    expect(await cloudCodingModel(supabase, 'user-1')).toBe(surfaceModel('coding_runs'))
  })

  it('a free account on its ChatGPT plan: coding has no plan model, so the row is read as for anyone (a coding start refuses the plan, as before)', async () => {
    jobs.usage = { reason: 'chatgpt_plan', is_paid_plan: false }
    jobs.readJobSettings.mockResolvedValue([row('claude-haiku-5-5')])
    expect(await cloudCodingModel(supabase, 'user-1')).toBe('claude-haiku-5-5')
  })

  it("a failed read runs today's model", async () => {
    jobs.readJobSettings.mockRejectedValue(new Error('down'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await cloudCodingModel(supabase, 'user-1')).toBe(surfaceModel('coding_runs'))
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})

describe('the code reviewer rule holds for every model the job allows', () => {
  it("each is reviewed by another vendor's model, the same reviewer today's model gets", () => {
    const today = pickCodeReviewerModel(surfaceModel('coding_runs'))
    for (const model of jobDefinition('cloud_coding').models) {
      expect([model, pickCodeReviewerModel(model)]).toEqual([model, today])
      expect([model, differentVendors(model, pickCodeReviewerModel(model))]).toEqual([model, true])
    }
  })
})
