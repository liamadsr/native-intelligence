import { beforeEach, describe, expect, it, vi } from 'vitest'

/** POST /api/billing/credits/checkout: the Stripe payment page for AI credits. */

const hoisted = vi.hoisted(() => ({ sessionsCreate: vi.fn() }))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'user-1', email: 'jane@acme.com' } }, error: null }) },
  }),
}))

vi.mock('@/lib/admin', () => ({
  getServiceClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { stripe_customer_id: 'cus_mine' } }) }) }) }),
  }),
}))

vi.mock('@/lib/billing/plans.server', () => ({ getPlans: async () => ({ creditAmounts: [25] }) }))

vi.mock('@/lib/stripe', () => ({
  getStripe: () => ({ checkout: { sessions: { create: hoisted.sessionsCreate } } }),
  safeCheckoutOrigin: () => 'https://nativeintelligence.dev',
}))

const { POST } = await import('@/app/api/billing/credits/checkout/route')

const buy = (amount: number) =>
  POST(new Request('https://nativeintelligence.dev/api/billing/credits/checkout', { method: 'POST', body: JSON.stringify({ amount_usd: amount }) }))

beforeEach(() => {
  hoisted.sessionsCreate.mockReset().mockResolvedValue({ url: 'https://checkout.stripe.com/x' })
})

describe('POST /api/billing/credits/checkout', () => {
  it('opens a payment page that says Native Intelligence', async () => {
    expect((await buy(25)).status).toBe(200)
    const args = hoisted.sessionsCreate.mock.calls[0]![0]
    expect(args.mode).toBe('payment')
    expect(args.customer).toBe('cus_mine')
    expect(args.branding_settings).toMatchObject({ display_name: 'Native Intelligence', icon: { type: 'url' } })
  })

  it('refuses an amount that isn’t for sale', async () => {
    expect((await buy(1)).status).toBe(400)
    expect(hoisted.sessionsCreate).not.toHaveBeenCalled()
  })
})
