// @vitest-environment jsdom
/** The empty chat's greeting: the hour and the person's name, nothing about the weather, and no request made for it. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { ChatGreeting, GreetingNameProvider } from '../chat-greeting'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const greeting = <GreetingNameProvider value="Sam Rivera"><ChatGreeting /></GreetingNameProvider>
let host: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', vi.fn())
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('ChatGreeting', () => {
  it('is the greeting alone, with no request', async () => {
    vi.setSystemTime(new Date(2026, 0, 5, 9, 0))
    await act(async () => root.render(greeting))
    expect(host.textContent).toBe('Good morning, Sam')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('renders nothing on the server, which does not know the hour here', () => {
    expect(renderToString(greeting)).toBe('')
  })

  it('changes with the hour, on its clock and on coming back to the page', async () => {
    vi.setSystemTime(new Date(2026, 0, 5, 11, 58))
    await act(async () => root.render(greeting))
    await act(async () => vi.advanceTimersByTime(5 * 60_000))
    expect(host.textContent).toBe('Good afternoon, Sam')
    vi.setSystemTime(new Date(2026, 0, 5, 18, 0))
    await act(async () => document.dispatchEvent(new Event('visibilitychange')))
    expect(host.textContent).toBe('Good evening, Sam')
  })
})
