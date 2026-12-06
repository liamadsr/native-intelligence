/**
 * The 30-day cost per job (src/lib/ai/jobs/cost.ts) and its place in the
 * Models page's answer (view.ts). Made-up figures.
 */
import { describe, expect, it, vi } from 'vitest'
import { COST_BY_JOB_RPC, groupJobCosts, readJobCosts30d, unsplitCost, type UsageCostRow } from '../cost'
import { buildAiJobsResponse } from '../view'

const SINCE = '2026-11-05T00:00:00.000Z'

describe('groupJobCosts', () => {
  it('groups by job then model; a row with no job_key takes its job from its feature, unless the feature is ambiguous', () => {
    const rows: UsageCostRow[] = [
      { job_key: 'main_messages', feature: 'ai_chat', provider: 'claude', model: 'claude-haiku-4-5', calls: 4, cost_usd: '0.40' },
      { job_key: 'main_messages', feature: 'ai_chat', provider: 'deepseek', model: 'deepseek-v4-flash', calls: 2, cost_usd: 0.02 },
      // Earlier chat and work-run rows: no job can be named for them.
      { job_key: null, feature: 'ai_chat', provider: 'claude', model: 'claude-haiku-4-5', calls: 6, cost_usd: 0.6 },
      { job_key: null, feature: 'work_run', provider: 'deepseek', model: 'deepseek-v4-flash', calls: 5, cost_usd: 0.05 },
      { job_key: null, feature: 'generate_title', provider: 'claude', model: 'claude-haiku-4-5', calls: 3, cost_usd: 0.03 },
    ]
    const out = groupJobCosts(rows, SINCE)
    expect(out.get('main_messages')).toEqual({
      costUsd: 0.42,
      calls: 6,
      since: SINCE,
      byModel: [
        expect.objectContaining({ model: 'claude-haiku-4-5', costUsd: 0.4, calls: 4 }),
        expect.objectContaining({ model: 'deepseek-v4-flash', costUsd: 0.02, calls: 2 }),
      ],
    })
    expect(out.get('helpers')).toBeUndefined()
    expect(out.get('recording_notes')).toMatchObject({ costUsd: 0.03, calls: 3 })
    expect(out.get('main_messages')!.byModel[0].modelLabel).toEqual(expect.any(String))
    expect(unsplitCost(rows)).toEqual({ costUsd: 0.65, calls: 11 })
  })

  it('no earlier spend: unsplit is null (nothing for the page to say)', () => {
    expect(unsplitCost([{ job_key: null, feature: 'ai_chat', provider: 'chatgpt-plan', model: 'chatgpt-plan/gpt-6-luna', calls: 5, cost_usd: 0 }])).toBeNull()
    expect(unsplitCost([{ job_key: null, feature: 'embed_batch', provider: 'openai', model: 'x', calls: 5, cost_usd: 1 }])).toBeNull()
  })

  it('leaves out rows of no job (embeddings, transcription, markers) and empty rows', () => {
    const out = groupJobCosts(
      [
        { job_key: null, feature: 'embed_batch', provider: 'openai', model: 'text-embedding-3-small', calls: 90, cost_usd: 0.01 },
        { job_key: null, feature: 'transcription', provider: 'deepgram', model: 'nova-3', calls: 2, cost_usd: 0.5 },
        { job_key: null, feature: 'ai_chat', provider: 'claude', model: 'claude-haiku-4-5', calls: 0, cost_usd: 0 },
      ],
      SINCE,
    )
    expect(out.size).toBe(0)
  })

  it('a row on the ChatGPT plan counts its calls at no cost', () => {
    const out = groupJobCosts([{ job_key: 'main_messages', feature: 'ai_chat', provider: 'chatgpt-plan', model: 'chatgpt-plan/gpt-6-luna', calls: 5, cost_usd: 0 }], SINCE)
    expect(out.get('main_messages')).toMatchObject({ costUsd: 0, calls: 5 })
  })
})

describe('readJobCosts30d', () => {
  const NOW = Date.parse('2026-12-05T00:00:00.000Z')

  it('one grouped RPC for the person since 30 days ago', async () => {
    const rpc = vi.fn(async () => ({ data: [{ job_key: 'skills', feature: 'flow_run_skill', provider: 'claude', model: 'claude-haiku-4-5', calls: 1, cost_usd: 0.1 }], error: null }))
    const out = await readJobCosts30d({ rpc }, 'user-1', { now: NOW })
    expect(rpc).toHaveBeenCalledOnce()
    expect(rpc).toHaveBeenCalledWith(COST_BY_JOB_RPC, { p_user_id: 'user-1', p_since: SINCE })
    expect(out?.since).toBe(SINCE)
    expect(out?.byJob.get('skills')).toMatchObject({ costUsd: 0.1, calls: 1 })
    expect(out?.unsplit).toBeNull()
  })

  it('null before migration 730 (no function), on an error, a throw, or past the timeout', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await readJobCosts30d({ rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'no function' } }) }, 'u', { now: NOW })).toBeNull()
    expect(warn).not.toHaveBeenCalled()
    expect(await readJobCosts30d({ rpc: async () => ({ data: null, error: { code: '57014', message: 'canceled' } }) }, 'u', { now: NOW })).toBeNull()
    expect(await readJobCosts30d({ rpc: async () => { throw new Error('down') } }, 'u', { now: NOW })).toBeNull()
    const slow = { rpc: () => new Promise<{ data: unknown; error: null }>((r) => setTimeout(() => r({ data: [], error: null }), 200)) }
    expect(await readJobCosts30d(slow, 'u', { now: NOW, timeoutMs: 10 })).toBeNull()
    warn.mockRestore()
  })
})

describe('the Models page answer', () => {
  const ctx = { plan: 'paid' as const, planContext: { premiumAllowed: true, chatgptPlan: false }, settingsAvailable: true }
  const jobs = (body: ReturnType<typeof buildAiJobsResponse>) => body.groups.flatMap((g) => g.jobs)

  it('fills cost30d from the costs: a job that spent nothing has none (no zero line)', () => {
    const byJob = groupJobCosts(
      [
        { job_key: 'skills', feature: 'flow_run_skill', provider: 'claude', model: 'claude-haiku-4-5', calls: 2, cost_usd: 0.2 },
        { job_key: 'main_messages', feature: 'ai_chat', provider: 'chatgpt-plan', model: 'chatgpt-plan/gpt-6-luna', calls: 5, cost_usd: 0 },
      ],
      SINCE,
    )
    const body = buildAiJobsResponse(new Map(), { ...ctx, costs: { since: SINCE, byJob, unsplit: { costUsd: 1.5, calls: 9 } } })
    const all = jobs(body)
    expect(all.find((j) => j.key === 'skills')?.cost30d).toMatchObject({ costUsd: 0.2, calls: 2, since: SINCE })
    expect(all.find((j) => j.key === 'main_messages')?.cost30d).toBeNull()
    expect(all.find((j) => j.key === 'dreamer')?.cost30d).toBeNull()
    expect(body.earlierCost30d).toEqual({ costUsd: 1.5, calls: 9, since: SINCE })
    expect(buildAiJobsResponse(new Map(), { ...ctx, costs: { since: SINCE, byJob, unsplit: null } }).earlierCost30d).toBeNull()
  })

  it('cost30d stays null when the costs could not be read', () => {
    expect(jobs(buildAiJobsResponse(new Map(), { ...ctx, costs: null })).every((j) => j.cost30d === null)).toBe(true)
    expect(jobs(buildAiJobsResponse(new Map(), ctx)).every((j) => j.cost30d === null)).toBe(true)
  })
})
