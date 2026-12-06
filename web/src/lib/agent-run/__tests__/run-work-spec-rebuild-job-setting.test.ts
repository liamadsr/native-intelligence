/**
 * A work run's model and the person's AI job settings
 * (docs/plans/models-and-jobs.md): the run's job (helpers, briefings for
 * meeting prep, dreamer), its row where the run has no model of its own, the
 * check-in's light model unless the person set one, the plan gate, the free
 * tier, and the job on the spec for the usage ledger.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const row: { origin: string | null; model_tier?: string | null; helper_model?: string | null; server_helper?: string | null } = { origin: null }
vi.mock('@/lib/admin', () => ({
  getServiceClient: () => ({
    from: () => {
      const api: Record<string, unknown> = {
        select: () => api,
        eq: () => api,
        maybeSingle: async () => ({
          data: { id: 'run-1', kind: 'workspace', origin: row.origin, model_tier: row.model_tier ?? null, helper_model: row.helper_model ?? null, server_helper: row.server_helper ?? null },
          error: null,
        }),
      }
      return api
    },
  }),
}))
vi.mock('@/lib/ai/system-prompt', () => ({ buildSystemPrompt: async () => 'base prompt' }))
vi.mock('@/lib/ai/gateway-telemetry', () => ({ gatewayTelemetryValues: () => null }))
const chatgptPlanFor = vi.hoisted(() => vi.fn(async (_userId: unknown) => false))
vi.mock('@/lib/chatgpt/plan-route', () => ({ chatgptPlanFor }))

const jobs = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  usage: { is_paid_plan: true } as Record<string, unknown> | null,
  readJobSettings: vi.fn(),
  failRead: false,
}))
vi.mock('@/lib/ai/jobs/store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/jobs/store')>()
  return {
    ...actual,
    readJobSettings: jobs.readJobSettings,
    readUsagePlanRow: async () => jobs.usage,
  }
})

// The daily Strong cap a Strong row asks (strong-gate.ts): granted unless a test refuses it.
const cap = vi.hoisted(() => ({ gate: vi.fn() }))
vi.mock('@/lib/ai/jobs/strong-gate', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/jobs/strong-gate')>()),
  gateSettingModel: cap.gate,
}))

import { helperKeyForJobModel, rebuildWorkRunSpec, workRunJobKey } from '../run-work-spec-rebuild'
import { chatModelPolicy } from '@/lib/ai/models'

const CLAIMS = { agentRunId: 'run-1', workspaceId: 'ws-1', userId: 'user-1', exp: Date.now() + 600_000 }

function setting(jobKey: string, model: string, effort: string | null = null) {
  return { jobKey, engine: 'ours', model, effort, deviceId: null, ifUnavailable: null, waitMinutes: null, waitThen: null, updatedAt: '2026-12-01T00:00:00Z' }
}

beforeEach(() => {
  row.origin = 'user'
  row.model_tier = null
  row.helper_model = null
  row.server_helper = null
  jobs.rows = []
  jobs.usage = { is_paid_plan: true }
  jobs.failRead = false
  jobs.readJobSettings.mockReset()
  jobs.readJobSettings.mockImplementation(async (_s: unknown, _u: unknown, keys: string[]) => {
    if (jobs.failRead) throw new Error('boom')
    return jobs.rows.filter((r) => keys.includes(r.jobKey as string))
  })
  chatgptPlanFor.mockReset()
  chatgptPlanFor.mockResolvedValue(false)
  cap.gate.mockReset()
  cap.gate.mockResolvedValue({ ok: true, strong: true })
})

describe('workRunJobKey / helperKeyForJobModel', () => {
  it("a server helper's own job, else helpers", () => {
    expect(workRunJobKey('meeting_prep')).toBe('briefings')
    expect(workRunJobKey('dreamer')).toBe('dreamer')
    expect(workRunJobKey('check_in')).toBe('helpers')
    expect(workRunJobKey('home_turn')).toBe('helpers')
    expect(workRunJobKey(null)).toBe('helpers')
    expect(workRunJobKey('something_new')).toBe('helpers')
  })

  it('the roster entry with the model and effort, else its standard entry, else its first', () => {
    expect(helperKeyForJobModel('deepseek-v4-flash', 'light')).toBe('flash')
    expect(helperKeyForJobModel('deepseek-v4-flash', 'standard')).toBe('flash-thinking')
    expect(helperKeyForJobModel('deepseek-v4-flash', null)).toBe('flash-thinking')
    expect(helperKeyForJobModel('claude-haiku-5-5', 'standard')).toBe('haiku')
    expect(helperKeyForJobModel('claude-opus-5-5', null)).toBe('opus')
    expect(helperKeyForJobModel('not-a-roster-model', null)).toBeNull()
  })
})

describe('rebuildWorkRunSpec — the person’s model for the run’s job', () => {
  it('no row: today’s model (Think), the job on the spec, one read for the run’s job', async () => {
    const spec = await rebuildWorkRunSpec(CLAIMS)
    expect(spec).toMatchObject({ model: 'deepseek/deepseek-v4-flash', modelTier: 'think', jobKey: 'helpers', jobEngine: 'ours' })
    expect(spec?.modelPolicy).toEqual(chatModelPolicy('deepseek-v4-flash', 'standard'))
    expect(jobs.readJobSettings).toHaveBeenCalledTimes(1)
    expect(jobs.readJobSettings.mock.calls[0].slice(1)).toEqual(['user-1', ['helpers']])
  })

  it('a helpers row runs where the run has no model of its own', async () => {
    jobs.rows = [setting('helpers', 'gpt-5.6-luna')]
    const spec = await rebuildWorkRunSpec(CLAIMS)
    expect(spec).toMatchObject({ model: 'openai/gpt-5.6-luna', modelTier: 'fast', jobKey: 'helpers' })
    expect(spec?.modelPolicy).toEqual(chatModelPolicy('gpt-5.6-luna', 'light'))
  })

  it('a model the start stored (the agent’s choice, or the row at the start) wins, and no row is read', async () => {
    row.helper_model = 'haiku'
    row.model_tier = 'fast'
    jobs.rows = [setting('helpers', 'gpt-5.6-luna')]
    const spec = await rebuildWorkRunSpec(CLAIMS)
    expect(spec?.model).toBe('anthropic/claude-haiku-5.5')
    expect(jobs.readJobSettings).not.toHaveBeenCalled()
  })

  it('a premium row runs on a paid plan only (the plan gate), else today’s model', async () => {
    jobs.rows = [setting('helpers', 'claude-opus-5-5')]
    expect((await rebuildWorkRunSpec(CLAIMS))).toMatchObject({ model: 'anthropic/claude-opus-5.5', modelTier: 'strong' })
    jobs.usage = { is_paid_plan: false }
    expect((await rebuildWorkRunSpec(CLAIMS))).toMatchObject({ model: 'deepseek/deepseek-v4-flash', modelTier: 'think' })
  })

  it('a Strong row asks the daily cap under the run’s key; under the cap it runs, at the cap the run keeps today’s model', async () => {
    jobs.rows = [setting('helpers', 'claude-opus-5-5')]
    expect(await rebuildWorkRunSpec(CLAIMS)).toMatchObject({ model: 'anthropic/claude-opus-5.5', modelTier: 'strong' })
    expect(cap.gate).toHaveBeenCalledWith(
      expect.anything(),
      'helpers',
      'claude-opus-5-5',
      { userId: 'user-1', workspaceId: 'ws-1', key: 'run:run-1', surface: 'background_helper', isPaidPlan: true },
      {},
    )
    cap.gate.mockResolvedValue({ ok: false, reason: 'daily_cap' })
    expect(await rebuildWorkRunSpec(CLAIMS)).toMatchObject({ model: 'deepseek/deepseek-v4-flash', modelTier: 'think' })
    // A stored tier (a loop's run) is what it runs with no setting: that, never the row's model.
    row.model_tier = 'fast'
    expect(await rebuildWorkRunSpec(CLAIMS)).toMatchObject({ modelTier: 'fast' })
  })

  it('a row cheaper than the default never asks the cap, and runs at the cap', async () => {
    cap.gate.mockResolvedValue({ ok: false, reason: 'daily_cap' })
    jobs.rows = [setting('helpers', 'claude-haiku-5-5')]
    expect((await rebuildWorkRunSpec(CLAIMS))?.model).toBe('anthropic/claude-haiku-5.5')
    expect(cap.gate).not.toHaveBeenCalled()
  })

  it('a row naming a model the job doesn’t allow, or a failed read: today’s model', async () => {
    jobs.rows = [setting('helpers', 'claude-haiku-4-5-20251001')]
    expect((await rebuildWorkRunSpec(CLAIMS))?.model).toBe('deepseek/deepseek-v4-flash')
    jobs.failRead = true
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect((await rebuildWorkRunSpec(CLAIMS))?.model).toBe('deepseek/deepseek-v4-flash')
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('meeting prep reads the briefings row', async () => {
    row.server_helper = 'meeting_prep'
    jobs.rows = [setting('briefings', 'claude-haiku-5-5'), setting('helpers', 'gpt-5.6-luna')]
    const spec = await rebuildWorkRunSpec(CLAIMS)
    expect(spec).toMatchObject({ model: 'anthropic/claude-haiku-5.5', jobKey: 'briefings' })
  })

  it('a check-in stays light with no row; a helpers row overrides the light model', async () => {
    row.server_helper = 'check_in'
    row.origin = 'chat'
    row.helper_model = 'opus'
    row.model_tier = 'strong'
    expect(await rebuildWorkRunSpec(CLAIMS)).toMatchObject({ model: 'deepseek/deepseek-v4-flash', modelTier: 'fast' })
    jobs.rows = [setting('helpers', 'claude-sonnet-5-5', 'standard')]
    expect(await rebuildWorkRunSpec(CLAIMS)).toMatchObject({ model: 'anthropic/claude-sonnet-5.5', modelTier: 'strong', jobKey: 'helpers' })
    // A light model the agent named stays, and no row is read for it.
    jobs.readJobSettings.mockClear()
    row.helper_model = 'gpt-luna'
    expect((await rebuildWorkRunSpec(CLAIMS))?.model).toBe('openai/gpt-5.6-luna')
    expect(jobs.readJobSettings).not.toHaveBeenCalled()
  })

  it('the free tier keeps the plan model, reads no row, and says chatgpt_plan', async () => {
    chatgptPlanFor.mockResolvedValue(true)
    jobs.rows = [setting('helpers', 'claude-opus-5-5')]
    const spec = await rebuildWorkRunSpec(CLAIMS)
    expect(spec).toMatchObject({ model: 'openai/gpt-6-luna', modelTier: 'think', jobKey: 'helpers', jobEngine: 'chatgpt_plan' })
    expect(jobs.readJobSettings).not.toHaveBeenCalled()
  })
})
