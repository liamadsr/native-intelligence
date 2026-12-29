// @vitest-environment jsdom
/** The dot on Reviews (../reviews-needs-store.ts): when it asks, when it doesn't, and that the page's own count wins. */
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { __resetReviewsNeedYouForTests, setReviewsNeedYou, useReviewsNeedYou } from '../reviews-needs-store'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function Dot({ poke = null }: { poke?: string | null }) {
  return h('i', null, useReviewsNeedYou(poke) ? 'dot' : '')
}

let root: Root
let box: HTMLElement
let answer: () => Promise<Response>
const fetchMock = vi.fn(() => answer())
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const render = (poke: string | null = null) => act(async () => root.render(h(Dot, { poke })))
const focus = () => act(async () => void window.dispatchEvent(new Event('focus')))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  __resetReviewsNeedYouForTests()
  fetchMock.mockClear()
  answer = async () => json({ count: 2 })
  vi.stubGlobal('fetch', fetchMock)
  box = document.createElement('div')
  root = createRoot(box)
})
afterEach(() => {
  act(() => root.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('useReviewsNeedYou', () => {
  it('asks once, on focus only after two minutes, and at once for a new GitHub notice', async () => {
    await render()
    expect(box.textContent).toBe('dot')
    await focus()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    vi.setSystemTime(Date.now() + 121_000)
    await focus()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await render('notice-1')
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it("keeps the page's count over an older answer still on its way", async () => {
    let arrive = (_: Response) => {}
    answer = () => new Promise((resolve) => (arrive = resolve))
    await render()
    vi.setSystemTime(Date.now() + 1_000)
    await act(async () => setReviewsNeedYou(0))
    await act(async () => arrive(json({ count: 3 })))
    expect(box.textContent).toBe('')
  })

  it('shows nothing on an error', async () => {
    answer = async () => json({ error: 'x' }, 502)
    await render()
    expect(box.textContent).toBe('')
  })
})
