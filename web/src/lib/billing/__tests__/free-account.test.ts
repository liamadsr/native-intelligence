/**
 * The free account (migration 746): who it lets in, who may not start what we
 * pay for, and that everything reads as "off" when it can't be read.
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
import { AGENT_NOT_SET_UP_MESSAGE, FREE_ACCOUNT_REASON, NEEDS_SEAT_MESSAGE } from '../free-account'
import { lacksPaidSeat, openSignupOn, readMyFreeAccount, setFreeAccountLookupForTests, startFreeAccount } from '../free-account.server'

const now = new Date('2027-01-10T12:00:00Z')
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

describe('classifyBillingAccess: a free account', () => {
  const classify = (rows: SubscriptionRow[], opts: Partial<Parameters<typeof classifyBillingAccess>[1]>) =>
    classifyBillingAccess(rows, { invitedByAdmin: false, ...opts }, now)

  it('lets them in with no end and nothing in Stripe, and leaves no free trial', () => {
    expect(classify([], { freeAccount: true })).toMatchObject({ state: 'free', allowed: true, periodEnd: null, hasStripe: false, hasUsedTrial: true })
  })

  it('changes nothing for someone without one', () => {
    expect(classify([], {})).toMatchObject({ state: 'none', allowed: false, hasUsedTrial: false })
    expect(classify([], { freeAccount: false })).toMatchObject({ state: 'none', allowed: false })
  })

  it('is what is left after a subscription ends', () => {
    expect(classify([seat('canceled')], { freeAccount: true })).toMatchObject({ state: 'free', allowed: true })
  })

  it('gives way to a subscription and to a ChatGPT plan, and comes before a demo place', () => {
    expect(classify([seat('active')], { freeAccount: true }).state).toBe('active')
    expect(classify([], { freeAccount: true, chatgptPlan: 'active' }).state).toBe('chatgpt')
    expect(classify([], { freeAccount: true, demoWorkspaceId: 'w1' })).toMatchObject({ state: 'free', demoWorkspaceId: null })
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
    for (const [answer, started] of [['started', true], ['off', false], ['used', false], ['unconfirmed', false]] as const) {
      service.rpc.mockResolvedValueOnce({ data: answer, error: null })
      expect(await startFreeAccount('u1'), answer).toBe(started)
    }
    expect(service.rpc).toHaveBeenCalledWith('start_free_account', { p_user_id: 'u1' })
    service.rpc.mockResolvedValueOnce({ data: null, error: { message: 'no function' } })
    expect(await startFreeAccount('u1')).toBe(false)
  })

  it('reads the caller’s own free account, and none when it can’t', async () => {
    const mine = (answer: unknown) => ({ rpc: async () => answer }) as unknown as SupabaseClient
    expect(await readMyFreeAccount(mine({ data: true, error: null }))).toBe(true)
    expect(await readMyFreeAccount(mine({ data: false, error: null }))).toBe(false)
    expect(await readMyFreeAccount(mine({ data: null, error: { message: 'no function' } }))).toBe(false)
    expect(await readMyFreeAccount({ rpc: async () => Promise.reject(new Error('down')) } as unknown as SupabaseClient)).toBe(false)
  })
})

describe('lacksPaidSeat', () => {
  const answer = (reason: string) => service.rpc.mockResolvedValueOnce({ data: [{ allowed: true, reason }], error: null })

  it('is true on a free account and with nothing at all', async () => {
    for (const reason of [FREE_ACCOUNT_REASON, 'subscription_required']) {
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

  it('asks for the free account by itself when the usage check can’t be read', async () => {
    expect(await lacksPaidSeat(null)).toBe(false)
    expect(service.rpc).not.toHaveBeenCalled()
    service.rpc.mockResolvedValueOnce({ data: null, error: { message: 'timeout' } })
    expect(await lacksPaidSeat('u1')).toBe(false)
    setFreeAccountLookupForTests(() => true)
    service.rpc.mockResolvedValueOnce({ data: null, error: { message: 'timeout' } })
    expect(await lacksPaidSeat('u1')).toBe(true)
    setFreeAccountLookupForTests(() => {
      throw new Error('down')
    })
    service.rpc.mockResolvedValueOnce({ data: null, error: { message: 'timeout' } })
    await expect(lacksPaidSeat('u1')).rejects.toThrow('down')
    setFreeAccountLookupForTests(() => false)
  })
})

it('the chat agent says a free account’s refusal in its own words, or the same ones', () => {
  const refusal = { error: 'Usage limit exceeded', reason: FREE_ACCOUNT_REASON }
  expect(buildUsageLimitMessage(refusal)).toBe(AGENT_NOT_SET_UP_MESSAGE)
  expect(buildUsageLimitMessage({ ...refusal, message: NEEDS_SEAT_MESSAGE })).toBe(NEEDS_SEAT_MESSAGE)
})
