// @vitest-environment jsdom
/**
 * Esc and a page's own inner layer (the flow canvas in a flows card): the
 * layer's Esc closes it, and neither that press nor the next leaves the page.
 * In a narrow host the card is a pop-up over the window: there the next Esc
 * puts it back.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act, createElement as h, Suspense, useEffect, useState } from 'react'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../card-body', () => ({
  // A page with a layer of its own that closes on Esc, as the flow canvas does.
  default: function Body() {
    const [open, setOpen] = useState(true)
    useEffect(() => {
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') setOpen(false)
      }
      window.addEventListener('keydown', onKey)
      return () => window.removeEventListener('keydown', onKey)
    }, [])
    return open ? h('div', { 'data-chat-card-layer': '' }, 'canvas') : h('div', null, 'list')
  },
}))

import { ShowToolCard } from '../show-tool-card'
import { ChatCardHostProvider } from '../card-host'
import { ChatCardStore } from '../card-store'
import type { CardSpec } from '@/lib/chat-cards/kinds'

const spec: CardSpec = { kind: 'flows', title: 'Flows' }
let container: HTMLDivElement
let stage: HTMLDivElement
let root: Root

beforeEach(() => {
  window.localStorage.clear()
  container = document.createElement('div')
  stage = document.createElement('div')
  document.body.append(container, stage)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  stage.remove()
})

describe('a full-screen page card with an inner layer', () => {
  it('lets Esc close the layer, and stays on the page whatever comes next', async () => {
    const store = new ChatCardStore()
    store.setCards([{ id: 'c1', spec }])
    store.enterFullScreen('c1')
    await act(async () => {
      root.render(h(Suspense, { fallback: null }, h(ChatCardHostProvider, { value: { wide: true, store, stage }, children: [h(ShowToolCard, { key: 'c1', toolCallId: 'c1', spec, count: null })] })))
    })
    await act(async () => new Promise((r) => setTimeout(r, 0)))
    expect(document.querySelector('[data-chat-card-layer]')).not.toBeNull()

    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
    expect(document.querySelector('[data-chat-card-layer]')).toBeNull()
    expect(store.fullScreen()).toBe('c1')

    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
    expect(store.fullScreen()).toBe('c1')
  })

  it('from a narrow host, Esc closes the layer first, and only the next Esc puts the card back', async () => {
    await act(async () => root.render(h(Suspense, { fallback: null }, h(ShowToolCard, { toolCallId: 'n1', spec, count: null }))))
    await act(async () => (container.querySelector('[data-chat-card-pill="n1"]') as HTMLElement).click())
    await act(async () => new Promise((r) => setTimeout(r, 0)))
    const esc = () => act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
    await esc()
    expect(document.querySelector('[data-chat-card-layer]')).toBeNull()
    expect(document.querySelector('[data-chat-card-fullscreen="n1"]')).not.toBeNull()
    await esc()
    expect(document.querySelector('[data-chat-card-fullscreen="n1"]')).toBeNull()
  })
})
