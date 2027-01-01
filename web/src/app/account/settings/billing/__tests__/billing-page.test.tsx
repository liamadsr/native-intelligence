// @vitest-environment jsdom

/**
 * Settings › Billing keeps its name and line around every state: loading,
 * a failed load, and the plan itself.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/account/settings/billing',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('@/hooks/use-plans', () => ({ usePlans: () => null }))

import { BillingLoading } from '../billing-view'
import BillingPage from '../page'

const STATUS = {
  plan: { id: 'pro', display_name: 'Pro' },
  free_account: false,
  free_open: true,
  staff: false,
  usage: { percent: 38, resets_at: '2027-01-14T12:00:00Z' },
  credits: { balance_usd: 18.4 },
  subscription: {
    has_stripe: true,
    status: 'active',
    cancel_at_period_end: false,
    next: null,
    amount: 3800,
    interval: 'month',
    current_period_end: '2027-01-14T12:00:00Z',
  },
}

let container: HTMLDivElement
let root: Root
const fetchMock = vi.fn()

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

function expectFrame() {
  const headings = container.querySelectorAll('h1')
  expect(headings).toHaveLength(1)
  expect(headings[0].textContent).toBe('Billing')
  expect(container.textContent).toContain('Your plan, your AI and your credits.')
}

describe('Settings › Billing', () => {
  it('keeps the page around the loading state', async () => {
    await act(async () => root.render(<BillingLoading />))
    expectFrame()
    expect(container.querySelector('[aria-label="Loading"]')).toBeTruthy()
  })

  it('a failed load says so, and Try again asks once more', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 500 }))
    await act(async () => root.render(<BillingPage />))
    expectFrame()
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('We couldn’t load your billing.')
    const before = fetchMock.mock.calls.length
    const again = [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Try again')
    await act(async () => again!.click())
    expect(fetchMock.mock.calls.length).toBe(before + 1)
    expect(fetchMock.mock.lastCall?.[0]).toBe('/api/billing/status')
  })

  it('shows the plan, this month’s AI and the credits', async () => {
    fetchMock.mockImplementation(async () => Response.json(STATUS))
    await act(async () => root.render(<BillingPage />))
    expectFrame()
    expect(container.querySelector('section[aria-label="Your plan"]')?.textContent).toContain('Pro')
    expect(container.querySelector('[role="progressbar"]')).toBeTruthy()
    expect(container.querySelector('section[aria-label="Credits"]')?.textContent).toContain('18.40')
  })
})
