/**
 * The joins between the jobs catalog, the Models page's view and the usage
 * ledger (docs/plans/models-and-jobs.md, phase 1):
 *   - AiJobView.onChatgptPlan: the account is on the ChatGPT plan and the job
 *     runs on a plan model, and then `resolved` names the plan model;
 *   - usageCacheMetadata carries a call's ledger into the row's metadata, so
 *     every caller that already spreads it names the job and who paid;
 *   - a skill run's ledger (skillUsageLedger);
 *   - a live (meetings) turn keeps the Gateway's per-step billing, summed
 *     over a failed first attempt.
 * Made-up ids.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ai/auth', () => ({ logUsage: vi.fn(), checkUsageLimits: vi.fn(), checkOwnKeyBilling: vi.fn(), extractGatewayCost: vi.fn() }))

const { JOB_CATALOG, jobModelLabel, jobPlanModel } = await import('../catalog')
const { buildJobView } = await import('../view')
const { usageCacheMetadata } = await import('@/lib/chat/eve-usage')
const { toGenResult, withFailedAttemptUsage } = await import('@/lib/live-agent/eve-turn')
const { skillUsageLedger } = await import('@/lib/flows/run-skill')
const { payerFromStepBilling } = await import('../usage')

describe('AiJobView.onChatgptPlan', () => {
  const onPlan = { plan: 'chatgpt' as const, planContext: { premiumAllowed: false, chatgptPlan: true } }
  const paid = { plan: 'paid' as const, planContext: { premiumAllowed: true, chatgptPlan: false } }

  it('true exactly for a job that runs on a plan model, and then the resolved model is the plan model, by its label', () => {
    let some = 0
    for (const job of JOB_CATALOG) {
      const view = buildJobView(job, null, onPlan)
      const planModel = jobPlanModel(job)
      expect(view.onChatgptPlan, job.key).toBe(planModel !== null)
      if (planModel) {
        some += 1
        expect(view.resolved.engine, job.key).toBe('chatgpt_plan')
        expect(view.resolved.model, job.key).toBe(planModel)
        expect(view.resolved.modelLabel, job.key).toBe(jobModelLabel(planModel))
      }
    }
    expect(some).toBeGreaterThan(0)
    expect(buildJobView(JOB_CATALOG.find((j) => j.key === 'main_messages')!, null, onPlan).onChatgptPlan).toBe(true)
  })

  it('a saved pick waits while the plan runs the job: still the plan model', () => {
    const job = JOB_CATALOG.find((j) => j.key === 'drafts')!
    const stored = {
      setting: { jobKey: 'drafts', engine: 'ours', model: 'claude-sonnet-5-5', effort: null, deviceId: null, ifUnavailable: null, waitMinutes: null, waitThen: null, updatedAt: '2026-11-01T00:00:00Z' },
      stored: 'table',
    }
    const view = buildJobView(job, stored as never, onPlan)
    expect(view.setting).not.toBeNull()
    expect(view.onChatgptPlan).toBe(true)
    expect(view.resolved.model).toBe(jobPlanModel(job))
  })

  it('never on an account that is not on the plan', () => {
    for (const job of JOB_CATALOG) expect(buildJobView(job, null, paid).onChatgptPlan, job.key).toBe(false)
  })
})

describe('usageCacheMetadata carries the ledger', () => {
  it('the job, the engine and who paid ride with the cache counts', () => {
    expect(usageCacheMetadata({ cacheReadTokens: 10, ledger: { jobKey: 'drafts', engine: 'ours', payer: 'own_key' } })).toEqual({
      cache_read_input_tokens: 10,
      job_key: 'drafts',
      engine: 'ours',
      payer: 'own_key',
    })
  })

  it('no ledger, no ledger keys; an unknown payer is left out', () => {
    expect(usageCacheMetadata({ cacheReadTokens: 10 })).toEqual({ cache_read_input_tokens: 10 })
    expect(usageCacheMetadata({ ledger: { jobKey: 'knowledge', engine: 'ours', payer: null } })).toEqual({ job_key: 'knowledge', engine: 'ours' })
  })
})

describe('skillUsageLedger', () => {
  it("the skills job; who paid from the Gateway's billing of the steps", () => {
    expect(skillUsageLedger('claude-sonnet-5-5', { billed: 0, zero: 3, unreported: 0 }, null)).toEqual({ jobKey: 'skills', payer: 'own_key' })
    expect(skillUsageLedger('claude-sonnet-5-5', { billed: 2, zero: 1, unreported: 0 }, null)).toEqual({ jobKey: 'skills', payer: 'credits' })
    expect(skillUsageLedger('claude-sonnet-5-5', { billed: 2, zero: 0, unreported: 1 }, null)).toEqual({ jobKey: 'skills', payer: null })
    expect(skillUsageLedger('claude-sonnet-5-5', undefined, null)).toEqual({ jobKey: 'skills', payer: null })
  })

  it('a web search on credits says nothing; our key still says own_key', () => {
    expect(skillUsageLedger('claude-sonnet-5-5', { billed: 2, zero: 0, unreported: 0 }, 0.01)).toEqual({ jobKey: 'skills', payer: null })
    expect(skillUsageLedger('claude-sonnet-5-5', { billed: 0, zero: 2, unreported: 0 }, 0.01)).toEqual({ jobKey: 'skills', payer: 'own_key' })
  })

  it("on the ChatGPT plan no payer is given: the row's provider names the plan", () => {
    expect(skillUsageLedger('chatgpt-plan/gpt-6.1-sol', { billed: 0, zero: 2, unreported: 0 }, null)).toEqual({ jobKey: 'skills' })
  })
})

describe("a live turn keeps the Gateway's per-step billing", () => {
  const step = (costUsd?: number) => ({ type: 'step.completed', data: { usage: { inputTokens: 100, outputTokens: 5, ...(costUsd !== undefined ? { costUsd } : {}) } } })

  it('toGenResult counts the billed, zero and unreported steps', () => {
    const gen = toGenResult([step(0), step(0)] as never)
    expect(gen.gatewayBilling).toEqual({ billed: 0, zero: 2, unreported: 0 })
    expect(payerFromStepBilling(gen.gatewayBilling)).toBe('own_key')
  })

  it('a failed first attempt adds its steps', () => {
    const gen = withFailedAttemptUsage(toGenResult([step(0)] as never), [step(0.002)] as never)
    expect(gen.gatewayBilling).toEqual({ billed: 1, zero: 1, unreported: 0 })
    expect(payerFromStepBilling(gen.gatewayBilling)).toBe('credits')
  })
})
