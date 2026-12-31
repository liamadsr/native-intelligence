/** The pricing page shows the plans an admin set, the free one only while sign-up without paying is open, and stands without prices. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'

const openSignupOn = vi.hoisted(() => vi.fn())
const getPlans = vi.hoisted(() => vi.fn())
vi.mock('@/lib/billing/free-account.server', () => ({ openSignupOn }))
vi.mock('@/lib/billing/plans.server', () => ({ getPlans }))
vi.mock('@/components/page-layout', () => ({ PageLayout: ({ children }: { children: ReactNode }) => children }))
vi.mock('@/components/footer', () => ({ Footer: () => null }))
vi.mock('@/components/compare-links', () => ({ CompareLinks: () => null }))

import { MAX, PLANS } from '@/test/plans'
import PricingPage, { generateMetadata } from '../page'

const page = async () => renderToStaticMarkup(await PricingPage())

beforeEach(() => {
  openSignupOn.mockReset().mockResolvedValue(true)
  getPlans.mockReset().mockResolvedValue(PLANS)
})

describe('PricingPage', () => {
  it('shows the four plans with what each costs, and no trial', async () => {
    const html = await page()
    for (const words of ['Start free.', 'Add the agent for $37 a month.', '$37', '$87', '$217', '$77', '$197', '3 times the AI of Pro', '10 times the AI of Pro', 'Pay yearly and save $120', 'Mail and calendar']) expect(html).toContain(words)
    expect(html.replace(/<[^>]+>/g, ' ')).not.toMatch(/trial|7 days|\$99/i)
    expect((await generateMetadata()).description).toMatch(/^Start free, with no card\..*from \$37 a month/)
  })

  it('sends each button to its own plan', async () => {
    expect(await page()).toContain(`/login?mode=signup&amp;redirect=${encodeURIComponent(`/account/start-trial?plan=${MAX}`)}`)
  })

  it('leaves the free plan out while sign-up is closed', async () => {
    openSignupOn.mockResolvedValue(false)
    const html = await page()
    expect(html).not.toContain('Start free')
    expect(html).toContain('Choose Pro')
  })

  it('has no price, and a way to Billing, when they can’t be read', async () => {
    getPlans.mockResolvedValue(null)
    const html = await page()
    expect(html).not.toMatch(/\$\d/)
    expect(html).toContain('Add the agent when you’re ready.')
    expect(html).toContain('href="/account/settings/billing"')
  })

  it('claims nothing we don’t have', async () => {
    expect(await page()).not.toMatch(/single sign-on|SSO|priority support|dedicated support|service guarantee|SLA|custom integrations/i)
  })
})
