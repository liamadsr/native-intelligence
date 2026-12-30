// @vitest-environment jsdom
/** The window for a paying person who used up the month. Everyone else gets the pop-up (lib/no-ai.ts). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { closeUsageLimit, openUsageLimit } from '@/lib/usage-limit-store'
import { PlansProvider } from '@/hooks/use-plans'
import { PLANS } from '@/test/plans'
import { UsageLimitDialog } from '../usage-limit-dialog'

describe('UsageLimitDialog', () => {
  let container: HTMLDivElement
  let root: Root
  beforeEach(() => {
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    act(() => root.render(h(PlansProvider, { plans: PLANS, children: h(UsageLimitDialog) })))
  })
  afterEach(() => {
    act(() => closeUsageLimit())
    act(() => root.unmount())
    container.remove()
  })

  it('says when the month starts again, and sells credits', () => {
    act(() => openUsageLimit({ reason: 'cost_limit_exceeded', isPaidPlan: true, usageResetDate: '2099-12-31T12:00:00Z' }))
    const dialog = document.querySelector('[role="dialog"]')!
    expect(dialog.querySelector('h2')!.textContent).toBe('You’ve used this month’s AI')
    expect(dialog.textContent).toContain('December 31')
    expect([...dialog.querySelectorAll('button')].map((b) => b.textContent)).toEqual(expect.arrayContaining(['$10', '$25', '$50', '$100', 'Not now', 'See plans']))
  })

  it('says what it waits for when the renewal isn’t paid', () => {
    act(() => openUsageLimit({ reason: 'cost_limit_exceeded', isPaidPlan: true, usageResetDate: new Date(Date.now() - 60_000).toISOString() }))
    const dialog = document.querySelector('[role="dialog"]')!
    expect(dialog.textContent).toContain('It starts again when your payment goes through.')
    expect(dialog.textContent).not.toContain('move up a plan')
    expect([...dialog.querySelectorAll('button')].map((b) => b.textContent)).toContain('Open Billing')
  })
})
