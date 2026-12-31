import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Fragment, isValidElement, type ReactElement, type ReactNode } from 'react'
import { AuthSessionPinger } from '@/components/analytics/auth-session-pinger'
import { PLANS } from '@/test/plans'
import StartTrialPage from '../page'

/**
 * The trial wall is where a NEW SIGNUP lands first — the dashboard layout and
 * the onboarding page both redirect here until Stripe holds a card. So it has
 * to mount the auth-session pinger itself. When it didn't, the first ping
 * waited on Checkout, and two things quietly broke for anyone slower than the
 * windows below:
 *
 *   • persona-edition attribution — the cookie and both freshness gates are
 *     one hour, so the landing page's edition was dropped and the workspace
 *     fell back to `full`;
 *   • the signup event — a session only counts as `user_signed_up` inside 60s
 *     of account creation, so the signup was recorded as a login.
 *
 * Nothing else pins WHICH surfaces mount the pinger, so this does.
 */

const getBillingAccess = vi.hoisted(() => vi.fn())
const startFreeAccount = vi.hoisted(() => vi.fn())
const openSignupOn = vi.hoisted(() => vi.fn())
const redirect = vi.hoisted(() =>
  vi.fn((url: string) => {
    // Like Next's: it throws, so nothing after it runs.
    throw new Error(`NEXT_REDIRECT:${url}`)
  }),
)

vi.mock('next/navigation', () => ({ redirect }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'user-1', email: 'new@acme.test' } } }) },
  }),
}))
vi.mock('@/lib/supabase/service', () => ({ getServiceClient: () => ({}) }))
vi.mock('@/lib/billing/access.server', () => ({ getBillingAccess }))
vi.mock('@/lib/billing/free-account.server', () => ({ startFreeAccount, openSignupOn }))
vi.mock('@/lib/billing/plans.server', () => ({ getPlans: async () => PLANS }))
// The view is a client component with its own UI graph; this test is about
// what the page mounts around it.
const View = vi.hoisted(() => () => null)
vi.mock('../start-trial-view', () => ({ StartTrialView: View }))

function access(overrides: { allowed: boolean; state?: string; hasUsedTrial?: boolean; canSkipPayment?: boolean; hasStripe?: boolean; staff?: boolean }) {
  return {
    state: overrides.allowed ? 'trialing' : 'none',
    hasUsedTrial: false,
    canSkipPayment: false,
    hasStripe: false,
    ...overrides,
  }
}

/** Every element in a rendered tree, fragments flattened. */
function elements(node: ReactNode): ReactElement[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement(node)) return []
  const children = (node.props as { children?: ReactNode }).children
  return node.type === Fragment ? elements(children) : [node]
}

beforeEach(() => {
  getBillingAccess.mockReset()
  startFreeAccount.mockReset().mockResolvedValue(false)
  openSignupOn.mockReset().mockResolvedValue(true)
  redirect.mockClear()
})

describe('StartTrialPage', () => {
  it('mounts the auth-session pinger for an account behind the wall', async () => {
    getBillingAccess.mockResolvedValue(access({ allowed: false }))
    const tree = await StartTrialPage({ searchParams: Promise.resolve({}) })
    expect(elements(tree).some((el) => el.type === AuthSessionPinger)).toBe(true)
  })

  it('still mounts it on the return from Checkout — the route dedups the re-ping', async () => {
    getBillingAccess.mockResolvedValue(access({ allowed: true }))
    const tree = await StartTrialPage({ searchParams: Promise.resolve({ session_id: 'cs_1' }) })
    expect(elements(tree).some((el) => el.type === AuthSessionPinger)).toBe(true)
  })

  it('redirects an account that already has access before anything renders', async () => {
    getBillingAccess.mockResolvedValue(access({ allowed: true }))
    await expect(StartTrialPage({ searchParams: Promise.resolve({}) })).rejects.toThrow(
      'NEXT_REDIRECT:/account',
    )
  })
})

describe('StartTrialPage while open sign-up is on (migration 746)', () => {
  const visit = (session_id?: string) => StartTrialPage({ searchParams: Promise.resolve({ session_id }) })

  it('gives a new person a free account and lets them straight in', async () => {
    getBillingAccess.mockResolvedValue(access({ allowed: false }))
    startFreeAccount.mockResolvedValue(true)
    await expect(visit()).rejects.toThrow('NEXT_REDIRECT:/account')
    expect(startFreeAccount).toHaveBeenCalledWith('user-1')
  })

  it('asks for a plan when the database says no', async () => {
    getBillingAccess.mockResolvedValue(access({ allowed: false }))
    await visit()
    expect(redirect).not.toHaveBeenCalled()
  })

  it('gives one to somebody who stopped paying too', async () => {
    getBillingAccess.mockResolvedValue(access({ allowed: false, hasUsedTrial: true }))
    startFreeAccount.mockResolvedValue(true)
    await expect(visit()).rejects.toThrow('NEXT_REDIRECT:/account')
  })

  it('starts none for a failed payment, an admin’s invitee or a return from Checkout', async () => {
    startFreeAccount.mockResolvedValue(true)
    getBillingAccess.mockResolvedValueOnce(access({ allowed: false, state: 'past_due' }))
    await visit()
    getBillingAccess.mockResolvedValueOnce(access({ allowed: false, canSkipPayment: true }))
    await visit()
    getBillingAccess.mockResolvedValueOnce(access({ allowed: false }))
    await visit('cs_1')
    expect(startFreeAccount).not.toHaveBeenCalled()
  })
})

describe('StartTrialPage for somebody who came to choose a plan', () => {
  const props = async (params: { plan?: string; choose?: string }) =>
    elements(await StartTrialPage({ searchParams: Promise.resolve(params) })).find((el) => el.type === View)!.props as { chosen: string | null; stay: string | null }

  it('starts no free account, opens on their plan, and offers to stay free', async () => {
    getBillingAccess.mockResolvedValue(access({ allowed: false }))
    startFreeAccount.mockResolvedValue(true)
    expect(await props({ plan: 'p-max' })).toMatchObject({ chosen: 'p-max', stay: 'free' })
    expect(startFreeAccount).not.toHaveBeenCalled()
  })

  it('stays open for a free account', async () => {
    getBillingAccess.mockResolvedValue(access({ allowed: true, state: 'free' }))
    expect(await props({ choose: '1' })).toMatchObject({ stay: 'free' })
  })

  it('promises no free account while sign-up is closed', async () => {
    openSignupOn.mockResolvedValue(false)
    getBillingAccess.mockResolvedValue(access({ allowed: false }))
    expect(await props({ choose: '1' })).toMatchObject({ stay: null })
  })

  it('sends somebody who pays, and staff, to Billing', async () => {
    for (const who of [{ hasStripe: true }, { staff: true }]) {
      getBillingAccess.mockResolvedValue(access({ allowed: true, ...who }))
      await expect(props({ plan: 'p-max' })).rejects.toThrow('NEXT_REDIRECT:/account/settings/billing')
    }
  })
})
