// @vitest-environment jsdom
/**
 * Name and model › the model row (../main-agent-model-row.tsx): the main
 * agent's model in words, read from /api/account/ai-jobs, and a link that
 * opens Settings › Models the way other in-settings links do.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act, createElement as h } from 'react'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const navigate = vi.fn()
vi.mock('../../settings-context', async (original) => ({ ...(await original<typeof import('../../settings-context')>()), useSettingsNavigate: () => navigate }))
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => h('a', { href, ...rest }, children),
}))

import { MainAgentModelRow, mainAgentModelText } from '../main-agent-model-row'
import { ANA_LAPTOP, MAPLE_MAC, MAPLE_READY, makeResponse, modelId } from './fixtures'
import type { AiJobsResponse } from '@/lib/ai/jobs/api-types'

let container: HTMLDivElement
let root: Root
let body: AiJobsResponse

beforeEach(() => {
  body = makeResponse()
  navigate.mockClear()
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })))
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

async function mount() {
  await act(async () => root.render(h(MainAgentModelRow)))
  await act(async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve()
  })
}

describe('MainAgentModelRow', () => {
  it('shows Auto and the model it means, and opens Models through the settings navigation', async () => {
    await mount()
    expect(container.querySelector('[data-agent-model-value]')?.textContent).toBe('Auto · Claude Haiku 5.5')
    const link = container.querySelector<HTMLAnchorElement>('a[href="/account/settings/models"]')!
    expect(link.textContent).toBe('Change in Models')
    await act(async () => link.click())
    expect(navigate).toHaveBeenCalledWith('/account/settings/models')
  })

  it('names a chosen model, and the plan’s model on the free tier', () => {
    const chosen = makeResponse({ settings: { main_messages: { model: modelId('main_messages', 'Claude Sonnet 5.5') } } })
    expect(mainAgentModelText(chosen)).toBe('Claude Sonnet 5.5')
    const free = makeResponse({ plan: 'chatgpt' })
    expect(mainAgentModelText(free)).toBe(free.chatgptPlanModel!.label)
  })

  it('names the computer when the main agent runs on one: its local model, or Claude Code', () => {
    const local = makeResponse({ localComputers: [MAPLE_READY], ownAgentDevices: [MAPLE_MAC], settings: { main_messages: { engine: 'local', deviceId: MAPLE_MAC.deviceId } } })
    expect(mainAgentModelText(local)).toBe('qwen3:32b on Maple Mac')
    const own = makeResponse({ ownAgentDevices: [ANA_LAPTOP], settings: { main_messages: { engine: 'claude_code', deviceId: ANA_LAPTOP.deviceId } } })
    expect(mainAgentModelText(own)).toBe('Claude Code on Ana’s MacBook')
  })

  it('keeps the link when the read fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })))
    await mount()
    expect(container.querySelector('[data-agent-model-value]')).toBeNull()
    expect(container.querySelector('a[href="/account/settings/models"]')).not.toBeNull()
  })
})
