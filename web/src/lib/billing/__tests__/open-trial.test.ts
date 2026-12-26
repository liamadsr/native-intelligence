/**
 * The no-card trial (migration 740): who it lets in, who may not start what
 * its cap can't see, and that everything reads as "off" when it can't be read.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { SubscriptionRow } from '@/app/api/billing/status/pick-subscription'

const service = vi.hoisted(() => ({ rpc: vi.fn(), maybeSingle: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({
  getServiceClient: () => ({ rpc: service.rpc, from: () => ({ select: () => ({ maybeSingle: service.maybeSingle }) }) }),
}))

import { buildUsageLimitMessage } from '../../../../agents/chat-agent/hooks/usage-limit-gate'
import { classifyBillingAccess } from '../access'
import { OPEN_TRIAL_LIMIT_MESSAGE, OPEN_TRIAL_LIMIT_REASON } from '../open-trial'
import { lacksPaidSeat, openSignupOn, readMyOpenTrial, startOpenTrial } from '../open-trial.server'

const now = new Date('2027-01-10T12:00:00Z')
const LATER = '2027-01-15T12:00:00Z'
const EARLIER = '2027-01-05T12:00:00Z'
const seat = (status: string): SubscriptionRow => ({
  status,
  stripe_subscription_id: 'sub_1',
  stripe_customer_id: 'cus_1',
  current_period_start: '2027-01-01T00:00:00Z',
  current_period_end: '2027-02-01T00:00:00Z',
  cancel_at_period_end: false,
  created_at: '2027-01-01T00:00:00Z',
})

beforeEach(() => {
  service.rpc.mockReset()
  service.maybeSingle.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('classifyBillingAccess: a trial with no card', () => {
  const classify = (rows: SubscriptionRow[], opts: Partial<Parameters<typeof classifyBillingAccess>[1]>) =>
    classifyBillingAccess(rows, { invitedByAdmin: false, ...opts }, now)

  it('lets them in until it ends, with nothing in Stripe', () => {
    expect(classify([], { openTrialEndsAt: LATER })).toMatchObject({ state: 'open_trial', allowed: true, periodEnd: LATER, hasStripe: false, hasUsedTrial: true })
  })

  it('puts them behind the wall once it is over, with no second free trial', () => {
    expect(classify([], { openTrialEndsAt: EARLIER })).toMatchObject({ state: 'none', allowed: false, hasUsedTrial: true })
  })

  it('changes nothing for someone who never had one', () => {
    expect(classify([], {})).toMatchObject({ state: 'none', allowed: false, hasUsedTrial: false })
  })

  it('gives way to a subscription and to a ChatGPT plan, and comes before a demo place', () => {
    expect(classify([seat('active')], { openTrialEndsAt: LATER }).state).toBe('active')
    expect(classify([], { openTrialEndsAt: LATER, chatgptPlan: 'active' }).state).toBe('chatgpt')
    expect(classify([], { openTrialEndsAt: LATER, demoWorkspaceId: 'w1' })).toMatchObject({ state: 'open_trial', demoWorkspaceId: null })
  })
})

describe('the switch and the start', () => {
  it('is on only when the row says so', async () => {
    service.maybeSingle.mockResolvedValueOnce({ data: { enabled: true }, error: null })
    expect(await openSignupOn()).toBe(true)
    service.maybeSingle.mockResolvedValueOnce({ data: { enabled: false }, error: null })
    expect(await openSignupOn()).toBe(false)
  })

  it('reads as off on a server without the migration, or one that is down', async () => {
    service.maybeSingle.mockResolvedValueOnce({ data: null, error: { message: 'relation does not exist' } })
    expect(await openSignupOn()).toBe(false)
    service.maybeSingle.mockRejectedValueOnce(new Error('down'))
    expect(await openSignupOn()).toBe(false)
  })

  it('starts only when the database says "started"', async () => {
    for (const [answer, started] of [['started', true], ['off', false], ['used', false], ['full', false], ['unconfirmed', false]] as const) {
      service.rpc.mockResolvedValueOnce({ data: answer, error: null })
      expect(await startOpenTrial('u1'), answer).toBe(started)
    }
    expect(service.rpc).toHaveBeenCalledWith('start_open_trial', { p_user_id: 'u1' })
    service.rpc.mockResolvedValueOnce({ data: null, error: { message: 'no function' } })
    expect(await startOpenTrial('u1')).toBe(false)
  })

  it('reads the caller’s own trial, or none', async () => {
    const mine = (answer: unknown) => ({ rpc: async () => answer }) as unknown as SupabaseClient
    expect(await readMyOpenTrial(mine({ data: [{ ends_at: LATER, cap_usd: '5', spent_usd: '1.25' }], error: null }))).toEqual({ endsAt: LATER, capUsd: 5, spentUsd: 1.25 })
    expect(await readMyOpenTrial(mine({ data: [], error: null }))).toBeNull()
    expect(await readMyOpenTrial(mine({ data: null, error: { message: 'no function' } }))).toBeNull()
  })
})

describe('lacksPaidSeat', () => {
  const answer = (reason: string) => service.rpc.mockResolvedValueOnce({ data: [{ allowed: true, reason }], error: null })

  it('is true on a no-card trial, at its cap, and with nothing at all', async () => {
    for (const reason of ['open_trial', 'open_trial_limit_exceeded', 'subscription_required']) {
      answer(reason)
      expect(await lacksPaidSeat('u1'), reason).toBe(true)
    }
  })

  it('is false for a seat, a ChatGPT plan and a demo visitor, who have their own rules', async () => {
    for (const reason of ['ok', 'cost_limit_exceeded', 'chatgpt_plan', 'demo_workspace']) {
      answer(reason)
      expect(await lacksPaidSeat('u1'), reason).toBe(false)
    }
  })

  it('leaves things as they were when nobody is named or the check can’t be read', async () => {
    expect(await lacksPaidSeat(null)).toBe(false)
    expect(service.rpc).not.toHaveBeenCalled()
    service.rpc.mockResolvedValueOnce({ data: null, error: { message: 'timeout' } })
    expect(await lacksPaidSeat('u1')).toBe(false)
  })
})

it('the chat agent says the same words when the trial’s AI runs out', () => {
  expect(buildUsageLimitMessage({ error: 'Usage limit exceeded', reason: OPEN_TRIAL_LIMIT_REASON })).toBe(OPEN_TRIAL_LIMIT_MESSAGE)
})
