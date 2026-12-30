/** Saving a price on the admin page is all or nothing: Stripe first, then the database, and never one without the other. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type Stripe from 'stripe'

const runPriceMoves = vi.hoisted(() => vi.fn())
const clearPlansCache = vi.hoisted(() => vi.fn())
vi.mock('../notices.server', () => ({ runPriceMoves }))
vi.mock('../plans.server', () => ({ clearPlansCache }))

import { parseSavePlan, savePlan } from '../admin-plans.server'

const PLAN = '00000000-0000-4000-8000-000000000902'
const row = (interval: string, amount_cents: number, stripe_price_id: string | null) => ({ id: `r-${interval}`, plan_id: PLAN, interval, amount_cents, stripe_price_id, active: true, created_at: '2026-12-30T00:00:00Z', created_by: null, retired_at: null })
let prices: ReturnType<typeof row>[]
let action: string
let rpc: ReturnType<typeof vi.fn>
let stripe: { products: Record<string, ReturnType<typeof vi.fn>>; prices: Record<string, ReturnType<typeof vi.fn>> }

const service = () => {
  const tables: Record<string, unknown> = {
    ai_plan_definitions: [{ id: PLAN, display_name: 'Business', description: '', cta_label: '', feature_highlights: [], is_default: false, is_visible: true, purchase_action: action, trial_days: 0, monthly_cost_limit_usd: '45.00' }],
    plan_prices: prices,
    billing_settings: { credit_amounts_usd: [10], credit_percent_added: '25', compare: [] },
    subscriptions: [],
    ai_user_plans: [],
  }
  return {
    rpc,
    from: (t: string) => {
      const answer = { data: tables[t], error: null }
      const q: Record<string, unknown> = { then: (ok: (v: unknown) => unknown) => Promise.resolve(answer).then(ok) }
      for (const m of ['select', 'or', 'order', 'in', 'not', 'range', 'maybeSingle']) q[m] = () => q
      return q
    },
  } as never
}
const input = (month: number | null, year: number | null = 93600, move = false) =>
  parseSavePlan({ id: PLAN, name: 'Business', button: 'Choose', description: '', features: ['A', ' '], shown: true, trialDays: 0, aiLimit: 45, prices: { month: { amount: month, move }, year: { amount: year } } })
const save = (i = input(8900), s: unknown = stripe) => savePlan({ service: service(), stripe: s as Stripe | null, by: 'Liam' }, i)

beforeEach(() => {
  prices = [row('month', 8800, 'price_88'), row('year', 93600, 'price_936')]
  action = 'plan'
  rpc = vi.fn(async () => ({ data: [{ retired_stripe_price_id: 'price_88', moving: 0 }], error: null }))
  stripe = {
    products: { create: vi.fn(async () => ({})), update: vi.fn(async () => ({})) },
    prices: { create: vi.fn(async () => ({ id: 'price_new' })), update: vi.fn(async () => ({})) },
  }
  runPriceMoves.mockReset().mockResolvedValue({})
  clearPlansCache.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('savePlan', () => {
  it('makes the new Stripe price, saves it, archives the old one and moves nobody', async () => {
    expect(await save()).toEqual({ moving: 0 })
    expect(stripe.prices.create).toHaveBeenCalledTimes(1)
    expect(stripe.prices.create.mock.calls[0][0]).toMatchObject({ unit_amount: 8900, currency: 'usd', recurring: { interval: 'month' } })
    expect(rpc.mock.calls[0]).toEqual(['save_plan', expect.objectContaining({ p_plan_id: PLAN, p_by: 'Liam', p_prices: [{ interval: 'month', amount_cents: 8900, stripe_price_id: 'price_new', move: false }] })])
    expect(stripe.prices.update.mock.calls).toEqual([['price_88', { active: false }]])
    expect(clearPlansCache).toHaveBeenCalled()
    expect(runPriceMoves).not.toHaveBeenCalled()
  })

  it('starts on the people to move at once', async () => {
    rpc.mockResolvedValue({ data: [{ retired_stripe_price_id: 'price_88', moving: 14 }], error: null })
    expect(await save(input(7800, 93600, true))).toEqual({ moving: 14 })
    expect(runPriceMoves).toHaveBeenCalledTimes(1)
  })

  it('writes nothing when Stripe doesn’t answer, and puts away what it had made', async () => {
    stripe.prices.create.mockResolvedValueOnce({ id: 'price_new' }).mockRejectedValueOnce(new Error('down'))
    await expect(save(input(8900, 96000))).rejects.toMatchObject({ status: 502, message: 'Stripe didn’t answer, so nothing was saved.' })
    expect(rpc).not.toHaveBeenCalled()
    expect(stripe.prices.update.mock.calls).toEqual([['price_new', { active: false }]])
    expect(clearPlansCache).not.toHaveBeenCalled()
  })

  it('archives the new Stripe price, and only that, when the database refuses', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'no' } })
    await expect(save()).rejects.toMatchObject({ status: 500 })
    expect(stripe.prices.update.mock.calls).toEqual([['price_new', { active: false }]])
  })

  it('asks Stripe for nothing when only words changed', async () => {
    await save(input(8800))
    expect(stripe.prices.create).not.toHaveBeenCalled()
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_prices: [], p_fields: { feature_highlights: ['A'], monthly_cost_limit_usd: 45 } })
  })

  it('makes a price that isn’t in Stripe yet, at the same amount', async () => {
    prices = [row('month', 8800, null), row('year', 93600, 'price_936')]
    await save(input(8800))
    expect(stripe.prices.create).toHaveBeenCalledTimes(1)
    expect(rpc.mock.calls[0][1].p_prices).toEqual([{ interval: 'month', amount_cents: 8800, stripe_price_id: 'price_new', move: false }])
  })

  it('needs a Stripe key for a price, but not for words or for taking one off sale', async () => {
    await expect(save(input(8900), null)).rejects.toMatchObject({ status: 503 })
    expect(rpc).not.toHaveBeenCalled()
    await save(input(8800, null), null)
    expect(rpc.mock.calls[0][1].p_prices).toEqual([{ interval: 'year', amount_cents: null, stripe_price_id: null, move: false }])
  })

  it('never changes the hidden plan', async () => {
    action = 'subscription'
    await expect(save()).rejects.toMatchObject({ status: 400 })
    expect(rpc).not.toHaveBeenCalled()
  })
})

describe('parseSavePlan', () => {
  it.each([0, 50, 12.5, -100, '8800', Number.NaN])('refuses %s as an amount', (amount) => expect(() => input(amount as number)).toThrow())
})
