/** Moving people to a new price, and the emails before it: nobody pays more without 30 days’ notice, and nobody is moved over a choice of their own. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type Stripe from 'stripe'

const sendEmail = vi.hoisted(() => vi.fn())
vi.mock('@/lib/email', () => ({ sendEmail }))
const upsert = vi.hoisted(() => vi.fn())
vi.mock('../subscription-sync', async (actual) => ({ ...(await actual<object>()), upsertSubscriptionFromStripe: upsert, syncUserPlan: vi.fn() }))

import { remindYearlyRenewals, runPriceMoves, startsAtNextRenewal } from '../notices.server'

const NOW = new Date('2026-12-30T12:00:00Z')
const days = (n: number) => new Date(NOW.getTime() + n * 86_400_000)
let moves: Record<string, unknown>[]
let updates: { table: string; fields: Record<string, unknown> }[]
let sub: Record<string, unknown>
const update = vi.fn()
const stripe = { subscriptions: { retrieve: async () => sub, update } } as unknown as Stripe
let subs: Record<string, unknown>[] = []

const service = {
  auth: { admin: { getUserById: async () => ({ data: { user: { email: 'jo@fernhill.example' } } }) } },
  from: (table: string) => {
    const rows: Record<string, unknown> = {
      plan_price_moves: moves,
      subscriptions: subs,
      plan_prices: [
        { id: 'p-year', stripe_price_id: 'price_year', amount_cents: 93600, interval: 'year', plan: { display_name: 'Business' } },
        { id: 'p-new', stripe_price_id: 'price_year_new', amount_cents: 96000, interval: 'year', plan: { display_name: 'Business' } },
        { id: 'p-month', stripe_price_id: 'price_month', amount_cents: 8800, interval: 'month', plan: { display_name: 'Business' } },
      ],
    }
    const q: Record<string, unknown> = {
      then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows[table], error: null }).then(ok),
      maybeSingle: async () => ({ data: moves[0] ?? null, error: null }),
      update: (fields: Record<string, unknown>) => (updates.push({ table, fields }), q),
    }
    for (const m of ['select', 'is', 'not', 'order', 'limit', 'eq', 'gt', 'lte']) q[m] = () => q
    return q
  },
} as never

const move = (o: Record<string, unknown> = {}) => ({
  id: 'm1', user_id: 'u1', stripe_subscription_id: 'sub_1', goes_up: true, notified_at: null, to_price_id: 'p-new',
  from: { stripe_price_id: 'price_old', amount_cents: 8800 }, to: { stripe_price_id: 'price_new', amount_cents: 9800, interval: 'month', plan: { display_name: 'Business' } }, ...o,
})
const stripeSub = (o: Record<string, unknown> = {}, end = days(2)) => ({
  id: 'sub_1', status: 'active', cancel_at_period_end: false, schedule: null,
  items: { data: [{ id: 'si_1', price: { id: 'price_old' }, current_period_start: 1, current_period_end: end.getTime() / 1000 }] }, ...o,
})

beforeEach(() => {
  moves = [move()]
  subs = []
  updates = []
  sub = stripeSub()
  update.mockReset().mockImplementation(async () => sub)
  upsert.mockReset().mockResolvedValue({ error: null })
  sendEmail.mockReset().mockResolvedValue({ data: {}, error: null })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('a price that goes up', () => {
  it('tells first, with both prices and the day, and changes nothing', async () => {
    expect(await runPriceMoves(service, stripe, NOW)).toMatchObject({ told: 1, moved: 0 })
    expect(sendEmail.mock.calls[0][0]).toMatchObject({ to: 'jo@fernhill.example' })
    expect(sendEmail.mock.calls[0][0].text).toContain('You pay $88 a month for Business today. From your first bill after January 29, 2027 it will be $98 a month.')
    expect(update).not.toHaveBeenCalled()
    expect(updates).toEqual([{ table: 'plan_price_moves', fields: { notified_at: NOW.toISOString() } }])
  })

  it('counts nobody as told when the email didn’t go', async () => {
    sendEmail.mockResolvedValue({ data: null, error: { message: 'no' } })
    expect(await runPriceMoves(service, stripe, NOW)).toMatchObject({ told: 0, failed: 1 })
    expect(updates).toEqual([])
  })

  it('waits for the first renewal 30 days or more after the email', async () => {
    moves = [move({ notified_at: days(-20).toISOString() })]
    expect(await runPriceMoves(service, stripe, NOW)).toMatchObject({ moved: 0 })
    moves = [move({ notified_at: days(-29).toISOString() })]
    expect(await runPriceMoves(service, stripe, NOW)).toMatchObject({ moved: 1 })
    expect(update).toHaveBeenCalledWith('sub_1', { items: [{ id: 'si_1', price: 'price_new' }], proration_behavior: 'none' })
    expect(startsAtNextRenewal(days(0).toISOString(), days(30).toISOString())).toBe(true)
    expect(startsAtNextRenewal(days(0).toISOString(), days(29).toISOString())).toBe(false)
  })

  it('waits until that renewal is close', async () => {
    moves = [move({ notified_at: days(-29).toISOString() })]
    sub = stripeSub({}, days(20))
    expect(await runPriceMoves(service, stripe, NOW)).toMatchObject({ moved: 0 })
  })
})

describe('a price that goes down', () => {
  it('is given at once, from the next bill, with no email', async () => {
    moves = [move({ goes_up: false })]
    sub = stripeSub({}, days(25))
    expect(await runPriceMoves(service, stripe, NOW)).toMatchObject({ moved: 1 })
    expect(update.mock.calls[0][1]).toMatchObject({ proration_behavior: 'none' })
    expect(sendEmail).not.toHaveBeenCalled()
  })
})

describe('a choice of their own', () => {
  it.each([
    ['stopping', { cancel_at_period_end: true }],
    ['stopped', { status: 'canceled' }],
    ['on another plan', { items: { data: [{ id: 'si_1', price: { id: 'price_other' }, current_period_end: 1 }] } }],
  ])('drops the move for somebody %s', async (_, o) => {
    sub = stripeSub(o)
    expect(await runPriceMoves(service, stripe, NOW)).toMatchObject({ dropped: 1, moved: 0, told: 0 })
    expect(update).not.toHaveBeenCalled()
  })
  it.each([['has a change waiting', { schedule: 'sub_sched_1' }], ['owes a payment', { status: 'past_due' }]])('looks again another day when somebody %s', async (_, o) => {
    sub = stripeSub(o)
    expect(await runPriceMoves(service, stripe, NOW)).toEqual({ told: 0, moved: 0, dropped: 0, failed: 0 })
    expect(updates).toEqual([])
  })
})

describe('the reminder before a year renews', () => {
  const yearly = (o: Record<string, unknown> = {}) => ({ user_id: 'u1', stripe_subscription_id: 'sub_1', stripe_price_id: 'price_year', scheduled_stripe_price_id: null, current_period_end: days(29).toISOString(), renewal_reminded_for: null, ...o })
  beforeEach(() => {
    moves = []
  })

  it('says the day and the amount, once', async () => {
    subs = [yearly()]
    expect(await remindYearlyRenewals(service, NOW)).toEqual({ reminded: 1, failed: 0 })
    expect(sendEmail.mock.calls[0][0].text).toContain('ends on January 28, 2027. We’ll charge your card $936 that day for another year.')
    expect(updates).toEqual([{ table: 'subscriptions', fields: { renewal_reminded_for: days(29).toISOString() } }])
    subs = [yearly({ renewal_reminded_for: days(29).toISOString() })]
    expect(await remindYearlyRenewals(service, NOW)).toEqual({ reminded: 0, failed: 0 })
  })

  it('says the new price to somebody who was told about one', async () => {
    subs = [yearly()]
    moves = [{ to_price_id: 'p-new', notified_at: days(-5).toISOString() }]
    await remindYearlyRenewals(service, NOW)
    expect(sendEmail.mock.calls[0][0].text).toContain('$960')
  })

  it('leaves monthly payers alone', async () => {
    subs = [yearly({ stripe_price_id: 'price_month' })]
    expect(await remindYearlyRenewals(service, NOW)).toEqual({ reminded: 0, failed: 0 })
  })
})
