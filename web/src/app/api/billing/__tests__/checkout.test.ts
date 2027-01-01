import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * POST /api/billing/checkout. The browser names a plan and month or year; the
 * Stripe price is the server's. A plan's free trial, when it has one, goes to a
 * first-time subscriber only; somebody who already pays is refused.
 */

const hoisted = vi.hoisted(() => ({
  user: { id: 'user-1', email: 'jane@acme.com' } as { id: string; email: string } | null,
  subRows: [] as Array<Record<string, unknown>>,
  freeAccount: false,
  price: null as Record<string, unknown> | null,
  asked: [] as unknown[][],
  sessionsCreate: vi.fn(),
  customersCreate: vi.fn(),
  customers: [] as Array<{ id: string; metadata: Record<string, string> }>,
  open: [] as Array<{ id: string; mode: string }>,
  inStripe: [] as Array<Record<string, unknown>>,
  expire: vi.fn(),
  recorded: [] as Array<Record<string, unknown>>,
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: hoisted.user }, error: null }) },
    rpc: async (name: string) => ({ data: name === 'my_free_account' ? hoisted.freeAccount : null, error: null }),
    from: (table: string) => {
      if (table === 'subscriptions') {
        return { select: () => ({ eq: async () => ({ data: hoisted.subRows }) }) }
      }
      throw new Error(`unexpected table ${table}`)
    },
  }),
}))

vi.mock('@/lib/supabase/service', () => ({
  getServiceClient: () => ({
    rpc: async () => ({ error: null }),
    from: () => {
      const q = { upsert: async (row: Record<string, unknown>) => (hoisted.recorded.push(row), { error: null }), select: () => q, eq: (...a: unknown[]) => (hoisted.asked.push(a), q), maybeSingle: async () => ({ data: hoisted.price, error: null }) }
      return q
    },
  }),
}))

vi.mock('@/lib/stripe', () => ({
  getStripe: () => ({
    checkout: { sessions: { create: hoisted.sessionsCreate, list: async () => ({ data: hoisted.open }), expire: hoisted.expire } },
    customers: { create: hoisted.customersCreate, list: async () => ({ data: hoisted.customers }) },
    subscriptions: { list: async () => ({ data: hoisted.inStripe }) },
  }),
  safeCheckoutOrigin: () => 'https://nativeintelligence.dev',
}))

const { POST } = await import('@/app/api/billing/checkout/route')

const PLAN = '00000000-0000-4000-8000-000000000902'
const price = (plan: Record<string, unknown> = {}, row: Record<string, unknown> = {}) => ({
  amount_cents: 8800,
  stripe_price_id: 'price_business_month',
  plan: { id: PLAN, display_name: 'Business', purchase_action: 'plan', is_visible: true, trial_days: 0, monthly_cost_limit_usd: 45, ...plan },
  ...row,
})

function req(more: Record<string, unknown> = {}): Request {
  const body = { plan_id: PLAN, interval: 'month', ...more }
  return new Request('https://nativeintelligence.dev/api/billing/checkout', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  hoisted.user = { id: 'user-1', email: 'jane@acme.com' }
  hoisted.subRows = []
  hoisted.freeAccount = false
  hoisted.price = price()
  hoisted.asked = []
  hoisted.customers = []
  hoisted.open = []
  hoisted.inStripe = []
  hoisted.recorded = []
  hoisted.expire.mockReset().mockResolvedValue({})
  hoisted.sessionsCreate.mockReset().mockResolvedValue({ url: 'https://checkout.stripe.com/x' })
  hoisted.customersCreate.mockReset().mockResolvedValue({ id: 'cus_new' })
})

describe('POST /api/billing/checkout', () => {
  it('401s without a user', async () => {
    hoisted.user = null
    expect((await POST(req()))!.status).toBe(401)
  })

  it('charges at once: no plan has a trial today', async () => {
    const res = await POST(req())
    expect(res!.status).toBe(200)
    const args = hoisted.sessionsCreate.mock.calls[0]![0]
    expect(args.line_items).toEqual([{ price: 'price_business_month', quantity: 1 }])
    expect(args.subscription_data).not.toHaveProperty('trial_period_days')
    expect(hoisted.asked).toEqual([['plan_id', PLAN], ['interval', 'month'], ['active', true]])
  })

  it('opens a payment page that says Native Intelligence, not the shared account’s name', async () => {
    await POST(req())
    expect(hoisted.sessionsCreate.mock.calls[0]![0].branding_settings).toMatchObject({ display_name: 'Native Intelligence', icon: { type: 'url' } })
  })

  it('closes a checkout left open in another tab, and pays as the same customer', async () => {
    hoisted.customers = [{ id: 'cus_other', metadata: {} }, { id: 'cus_mine', metadata: { supabase_user_id: 'user-1' } }]
    hoisted.open = [{ id: 'cs_old', mode: 'subscription' }, { id: 'cs_credits', mode: 'payment' }]
    expect((await POST(req()))!.status).toBe(200)
    expect(hoisted.expire.mock.calls).toEqual([['cs_old']])
    expect(hoisted.customersCreate).not.toHaveBeenCalled()
    expect(hoisted.sessionsCreate.mock.calls[0]![0].customer).toBe('cus_mine')
  })

  it.each(['active', 'past_due'])('refuses a second subscription when Stripe has one that is %s and we didn’t know', async (status) => {
    hoisted.customers = [{ id: 'cus_mine', metadata: { supabase_user_id: 'user-1' } }]
    hoisted.inStripe = [{ id: 'sub_1', status, customer: 'cus_mine', items: { data: [] }, schedule: null }]
    expect((await POST(req()))!.status).toBe(409)
    expect(hoisted.sessionsCreate).not.toHaveBeenCalled()
    expect(hoisted.recorded[0]).toMatchObject({ user_id: 'user-1', stripe_subscription_id: 'sub_1', status })
  })

  it('takes no price and no amount from the browser', async () => {
    await POST(req({ price: 'price_cheap', amount: 1, stripe_price_id: 'price_cheap' }))
    expect(JSON.stringify(hoisted.sessionsCreate.mock.calls[0])).not.toContain('price_cheap')
  })

  it.each([
    ['no plan', { plan_id: undefined }, price()],
    ['an interval that isn’t one', { interval: 'week' }, price()],
    ['a plan nobody sees', {}, price({ is_visible: false })],
    ['the hidden plan', {}, price({ purchase_action: 'subscription' })],
    ['a price that isn’t in Stripe yet', {}, price({}, { stripe_price_id: null })],
    ['a plan not sold that way', { interval: 'year' }, null],
  ])('refuses %s', async (_, body, row) => {
    hoisted.price = row
    const res = await POST(req(body))
    expect(res!.status).toBeGreaterThanOrEqual(400)
    expect(res!.status).toBeLessThan(500)
    expect(hoisted.sessionsCreate).not.toHaveBeenCalled()
  })

  it('gives no trial from a free account (746)', async () => {
    hoisted.freeAccount = true
    hoisted.price = price({ trial_days: 7 })
    const res = await POST(req())
    expect(res!.status).toBe(200)
    expect((await res!.json()).trial).toBe(false)
    expect(hoisted.sessionsCreate.mock.calls[0]![0].subscription_data).not.toHaveProperty('trial_period_days')
  })

  it('starts a plan’s own trial with the card collected up front for a first-time user', async () => {
    hoisted.price = price({ trial_days: 7 })
    const res = await POST(req({ return: 'start-trial' }))
    expect(res!.status).toBe(200)
    const body = await res!.json()
    expect(body.trial).toBe(true)
    const args = hoisted.sessionsCreate.mock.calls[0][0]
    expect(args.mode).toBe('subscription')
    expect(args.payment_method_collection).toBe('always')
    expect(args.subscription_data.trial_period_days).toBe(7)
    expect(args.subscription_data.trial_settings.end_behavior.missing_payment_method).toBe('cancel')
    expect(args.subscription_data.metadata.user_id).toBe('user-1')
    expect(args.success_url).toContain('/account/start-trial?session_id={CHECKOUT_SESSION_ID}')
    expect(args.cancel_url).toBe('https://nativeintelligence.dev/account/start-trial')
    expect(args.line_items).toEqual([{ price: 'price_business_month', quantity: 1 }])
    expect(hoisted.customersCreate).toHaveBeenCalled()
  })

  it('charges immediately (no trial) when a Stripe subscription existed before', async () => {
    hoisted.price = price({ trial_days: 7 })
    hoisted.subRows = [
      { status: 'canceled', stripe_subscription_id: 'sub_old', stripe_customer_id: 'cus_old', current_period_end: '2026-01-01T00:00:00Z', created_at: '2025-12-01T00:00:00Z' },
    ]
    const res = await POST(req({ return: 'billing' }))
    const body = await res!.json()
    expect(body.trial).toBe(false)
    const args = hoisted.sessionsCreate.mock.calls[0][0]
    expect(args.subscription_data.trial_period_days).toBeUndefined()
    expect(args.customer).toBe('cus_old')
    expect(hoisted.customersCreate).not.toHaveBeenCalled()
    expect(args.success_url).toContain('/account/settings/billing?upgraded=1')
  })

  it('still offers a trial after a complimentary (granted) row only', async () => {
    hoisted.price = price({ trial_days: 7 })
    hoisted.subRows = [
      { status: 'canceled', stripe_subscription_id: 'granted_1', stripe_customer_id: null, current_period_end: null, created_at: '2025-12-01T00:00:00Z' },
    ]
    const body = await (await POST(req()))!.json()
    expect(body.trial).toBe(true)
  })

  it('refuses when a trialing or active seat already exists', async () => {
    hoisted.subRows = [
      { status: 'trialing', stripe_subscription_id: 'sub_live', stripe_customer_id: 'cus_1', current_period_end: '2099-01-01T00:00:00Z', created_at: '2026-09-01T00:00:00Z' },
    ]
    const res = await POST(req())
    expect(res!.status).toBe(400)
    expect(hoisted.sessionsCreate).not.toHaveBeenCalled()
  })
})
