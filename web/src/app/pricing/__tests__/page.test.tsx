/** The pricing page follows the open sign-up switch: the free account while it is on, the card-backed trial while it is off. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'

const openSignupOn = vi.hoisted(() => vi.fn())
vi.mock('@/lib/billing/free-account.server', () => ({ openSignupOn }))
vi.mock('@/components/page-layout', () => ({ PageLayout: ({ children }: { children: ReactNode }) => children }))
vi.mock('@/components/footer', () => ({ Footer: () => null }))
vi.mock('@/components/compare-links', () => ({ CompareLinks: () => null }))

import { FREE_ACCOUNT_LINE, FREE_ACCOUNT_NO_CLAUDE_LINE } from '@/lib/billing/free-account'
import PricingPage, { generateMetadata } from '../page'

const page = async () => renderToStaticMarkup(await PricingPage())

beforeEach(() => openSignupOn.mockReset())

describe('PricingPage', () => {
  it('on: the free account in the sign-up words, and no trial anywhere', async () => {
    openSignupOn.mockResolvedValue(true)
    const html = await page()
    for (const words of [FREE_ACCOUNT_LINE, FREE_ACCOUNT_NO_CLAUDE_LINE, 'Free account', 'Your own agent needs a Mac', 'isn’t made or endorsed by Anthropic']) expect(html).toContain(words)
    expect(html).not.toMatch(/trial|7 days/i)
    expect((await generateMetadata()).description).toMatch(/^Free, with no card\./)
  })

  it('off: the trial with a card, as before', async () => {
    openSignupOn.mockResolvedValue(false)
    const html = await page()
    expect(html).toContain('Free trial')
    expect(html).toContain('card required')
    expect(html).not.toContain('Free account')
    expect((await generateMetadata()).description).toContain('7-day free trial')
  })
})
