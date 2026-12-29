// @vitest-environment jsdom
/** What the usage-limit dialog says and offers on a free account (migration 746), and that the others are as before. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('next/link', () => ({
  default: ({ children, href, onClick }: { children: unknown; href: string; onClick?: () => void }) => h('a', { href, onClick }, children as never),
}))

import { AGENT_NOT_SET_UP_MESSAGE, AGENT_SETUP_PATH, FREE_ACCOUNT_REASON, NEEDS_SEAT_MESSAGE } from '@/lib/billing/free-account'
import { closeUsageLimit, openUsageLimit, type UsageLimitInfo } from '@/lib/usage-limit-store'
import { UsageLimitDialog } from '../usage-limit-dialog'

describe('UsageLimitDialog', () => {
  let container: HTMLDivElement
  let root: Root
  beforeEach(() => {
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    act(() => root.render(h(UsageLimitDialog)))
  })
  afterEach(() => {
    act(() => closeUsageLimit())
    act(() => root.unmount())
    container.remove()
  })

  const show = (info: UsageLimitInfo) => {
    act(() => openUsageLimit(info))
    const dialog = document.querySelector('[role="dialog"]')!
    return {
      title: dialog.querySelector('h2')!.textContent,
      text: dialog.querySelector('p')?.textContent ?? null,
      links: [...dialog.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')]),
    }
  }

  it.each([[AGENT_NOT_SET_UP_MESSAGE], [undefined]])('sends a free account to set up its own agent, or to ours', (message) => {
    expect(show({ reason: FREE_ACCOUNT_REASON, message, isPaidPlan: false })).toEqual({
      title: 'Your agent isn’t set up yet',
      text: 'It runs in Claude Code, on your Mac.',
      links: [
        ['Use ours for $99 a month', '/account/settings/billing'],
        ['Set up Claude Code', AGENT_SETUP_PATH],
      ],
    })
  })

  it('offers our agent where only ours will do', () => {
    expect(show({ reason: FREE_ACCOUNT_REASON, message: NEEDS_SEAT_MESSAGE, isPaidPlan: false })).toEqual({
      title: 'This needs our agent, for $99 a month',
      text: null,
      links: [['Use our agent for $99 a month', '/account/settings/billing']],
    })
  })

  it('leaves a demo’s refusal and a plain limit as they were', () => {
    expect(show({ reason: 'demo_workspace_only', message: 'Demo only.' })).toEqual({ title: 'Only in the demo workspace', text: 'Demo only.', links: [] })
    expect(show({ reason: 'cost_limit_exceeded', isPaidPlan: false }).links).toEqual([['Upgrade to Pro', '/account/settings/billing']])
  })
})
