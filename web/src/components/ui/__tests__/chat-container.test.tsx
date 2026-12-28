// @vitest-environment jsdom
/** The chat's scroller: the classes meant for it land on the element that scrolls, not the content or the root. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act, createElement as h } from 'react'
import { ChatContainerContent, ChatContainerRoot } from '../chat-container'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

it('puts scrollClassName on the thread’s parent, which is what scrolls it', () => {
  act(() => root.render(h(ChatContainerRoot, { children: h(ChatContainerContent, { id: 'thread', scrollClassName: 'overflow-y-auto overflow-x-hidden', children: 'Hi' }) })))
  const thread = document.getElementById('thread')!
  expect(thread.parentElement!.className).toBe('overflow-y-auto overflow-x-hidden')
  expect(thread.className).not.toContain('overflow-x-hidden')
})
