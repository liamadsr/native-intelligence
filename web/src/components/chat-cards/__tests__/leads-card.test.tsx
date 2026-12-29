// @vitest-environment jsdom
/** The Leads page: the real list over made-up leads, grouped by whose turn it is, with the clock and the request beside the name. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as React from 'react'
import { act } from 'react'
import { makeStore, mountRoot } from './page-card-harness'

const openSettings = vi.fn()
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/app/account/(dashboard)/settings-overlay', () => ({ useSettingsOverlay: () => ({ openSettings }), useOptionalSettingsOverlay: () => ({ openSettings }) }))

import LeadsCard from '../pages/leads-card'
import type { PageCardSpec } from '@/lib/chat-cards/pages'

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const row = (id: string, full_name: string, over = {}) => ({ id, full_name, avatar_url: null, source: 'phone', request: 'Two wool rugs cleaned', group: 'yours', waiting_since: ago(40), next_followup_at: null, last_contact_at: ago(40), stage: null, ...over })
const LEADS = [
  row('c3', 'Rob Vance', { group: 'theirs', waiting_since: null, next_followup_at: new Date(Date.now() + 86_400_000).toISOString(), source: 'email', request: 'Hallway runner' }),
  row('c1', 'Dana Whitlock', { waiting_since: ago(150) }),
  row('c2', 'Marcus Lee', { source: 'email', request: 'Couch and two chairs' }),
  row('c4', 'Ivy Chen', { group: 'closed', waiting_since: null, stage: 'Won' }),
]

const spec = { kind: 'leads', title: 'Leads' } as PageCardSpec
let mount: ReturnType<typeof mountRoot>
let leads: unknown[] = LEADS
const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))))
const render = async () => {
  await mount.render(React.createElement(LeadsCard, { toolCallId: 'l', spec, store: makeStore('l', spec), fullScreen: false }))
  await flush()
}

beforeEach(() => {
  leads = LEADS
  openSettings.mockClear()
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(String(url).startsWith('/api/account/leads') ? { leads, nudge_minutes: 120 } : {}), { status: 200 })))
  mount = mountRoot()
})
afterEach(() => {
  mount.unmount()
  vi.unstubAllGlobals()
})

describe('LeadsCard', () => {
  it('groups by whose turn it is, yours first, with the request and the clock on each person', async () => {
    await render()
    const text = document.body.textContent!
    expect(text.indexOf('Your turn')).toBeGreaterThan(-1)
    expect(text.indexOf('Your turn')).toBeLessThan(text.indexOf('Their turn'))
    for (const words of ['Dana Whitlock', 'Two wool rugs cleaned', 'Marcus Lee', 'Couch and two chairs', 'Rob Vance']) expect(text).toContain(words)
    expect(document.querySelector('[data-lead-clock="late"]')!.textContent).toBe('Waiting 2 h 30 min')
    expect(document.querySelector('[data-lead-clock="waiting"]')!.textContent).toBe('Waiting 40 min')
    expect(document.querySelector('[data-lead-clock="followup"]')!.textContent).toBe('Follow up tomorrow')
    // Closed leads are on their own tab.
    expect(text).not.toContain('Ivy Chen')
  })

  it('with no one, says so and offers the settings', async () => {
    leads = []
    await render()
    expect(document.querySelector('[data-leads-empty]')!.textContent).toContain('No one is waiting')
    await act(async () => document.querySelector<HTMLButtonElement>('[data-leads-empty] button')!.click())
    expect(openSettings).toHaveBeenCalledWith('leads')
  })
})
