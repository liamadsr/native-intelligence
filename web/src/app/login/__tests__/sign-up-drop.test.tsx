// @vitest-environment jsdom
/** The drop on the sign-in card: what the form tells it, and that it costs nothing while it sits. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createRef, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const orbs = vi.hoisted(() => ({ list: [] as { state: string; shut: boolean; aim: unknown; still: boolean; dark: boolean; removed: boolean }[], draws: true }))
const media = vi.hoisted(() => ({ still: false, heard: new Set<() => void>() }))

vi.mock('@/components/agent-orb/ni-orb', () => ({
  orbDraws: () => orbs.draws,
  Orb: class {
    shut = false
    aim: unknown = null
    removed = false
    constructor(_: unknown, o: object) {
      Object.assign(this, o)
      orbs.list.push(this as never)
    }
    wake() {}
    poke() {}
    remove() {
      this.removed = true
    }
  },
}))
vi.mock('@/lib/media-query', () => ({
  REDUCED_MOTION_QUERY: 'q',
  prefersReducedMotion: () => media.still,
  subscribeMedia: (_: string, fn: () => void) => {
    media.heard.add(fn)
    return () => media.heard.delete(fn)
  },
}))

import { SignUpDrop, type SignUpDropProps } from '../sign-up-drop'

type Props = Pick<SignUpDropProps, 'bounces' | 'state' | 'refusals'>
const REST: Props = { bounces: true, state: 'resting', refusals: 0 }

describe('SignUpDrop', () => {
  let container: HTMLDivElement
  let root: Root
  const page = createRef<HTMLDivElement>()
  const card = createRef<HTMLDivElement>()
  let frames: FrameRequestCallback[]
  let now: number
  let asked: number

  /** Run `ms` of frames and timers. */
  function run(ms: number) {
    for (let t = 0; t < ms; t += 16) {
      now += 16
      vi.advanceTimersByTime(16)
      frames.splice(0).forEach((f) => f(now))
    }
  }
  const render = (props: Partial<Props> = {}) =>
    act(() =>
      root.render(
        h('div', { ref: page }, h(SignUpDrop, { page, card, ...REST, ...props }), h('div', { ref: card }, h('input', { id: 'email', type: 'email' }), h('input', { id: 'password', type: 'password' }))),
      ),
    )
  const drop = () => container.querySelector<HTMLElement>('[data-testid="sign-up-drop"]')!
  const where = () => drop().style.transform.replace(/-(0\.0+)(?=[,)])/g, '$1')
  const orb = () => orbs.list.at(-1)!
  const field = (id: string) => container.querySelector<HTMLInputElement>(`#${id}`)!

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    Object.assign(orbs, { list: [], draws: true })
    media.still = false
    media.heard.clear()
    frames = []
    now = asked = 0
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => {
      asked++
      return frames.push(f)
    })
    vi.stubGlobal('cancelAnimationFrame', () => {})
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1440)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(900)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return (this === card.current ? new DOMRect(500, 180, 440, 640) : this === page.current ? new DOMRect(0, 0, 1440, 900) : new DOMRect(532, 400, 376, 36)) as DOMRect
    })
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  })
  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('falls in, sits, and then asks for no frames for six seconds', () => {
    render()
    run(500)
    expect(asked).toBeGreaterThan(20)
    run(6500)
    asked = 0
    run(1500)
    expect(asked).toBe(0)
  })

  it('goes again three times at most when it is left alone', () => {
    render()
    let trips = 0
    let moving = true
    for (let s = 0; s < 120; s++) {
      asked = 0
      run(1000)
      if (asked && !moving) trips++
      moving = asked > 0
    }
    expect(trips).toBe(3)
  })

  it('stays home for good once someone is in a field, or a field was filled in for them', () => {
    for (const start of [() => field('email').focus(), () => field('email').dispatchEvent(new Event('input', { bubbles: true }))]) {
      render()
      run(300)
      act(start)
      run(4000)
      asked = 0
      run(20000)
      expect(asked).toBe(0)
      act(() => root.unmount())
      root = createRoot(container)
    }
  })

  it('looks at what is typed, and shuts its eyes for the password without looking there', () => {
    render({ bounces: false })
    act(() => field('email').focus())
    run(500)
    expect(orb().aim).toBeTruthy()
    act(() => field('password').focus())
    run(500)
    expect(orb()).toMatchObject({ shut: true, aim: null })
    field('password').value = 'long-enough-1'
    act(() => void field('password').dispatchEvent(new Event('input', { bubbles: true })))
    run(200)
    expect(orb().aim).toBeNull()
    act(() => field('email').focus())
    expect(orb().shut).toBe(false)
  })

  it('signing in, it sits there from the start and nothing moves', () => {
    render({ bounces: false })
    run(100)
    const there = where()
    asked = 0
    run(30000)
    expect(where()).toBe(there)
    expect(asked).toBe(0)
  })

  it('works while the request runs, shakes its head at a refusal, and jumps when the mail is sent', () => {
    render({ bounces: true })
    act(() => field('email').focus())
    run(5000)
    const home = where()
    render({ state: 'working' })
    expect(orb().state).toBe('working')
    render({ state: 'resting', refusals: 1 })
    expect(orb().state).toBe('resting')
    run(64)
    expect(where()).not.toBe(home)
    run(2000)
    expect(where()).toBe(home)
    render({ state: 'done', refusals: 1 })
    expect(orb().state).toBe('done')
    run(200)
    expect(where()).not.toBe(home)
    run(4000)
    expect(where()).toBe(home)
  })

  it('is one still picture with Reduce Motion, also when that changes while the page is open', () => {
    media.still = true
    render()
    run(100)
    asked = 0
    run(30000)
    expect(asked).toBe(0)
    expect(orb().still).toBe(true)
    act(() => root.unmount())
    root = createRoot(container)
    media.still = false
    render()
    run(700)
    media.still = true
    media.heard.forEach((f) => f())
    run(100)
    const there = where()
    asked = 0
    run(12000)
    expect(asked).toBe(0)
    expect(where()).toBe(there)
  })

  it('leaves the page to its own dots without WebGL, and gives them back when it goes', () => {
    orbs.draws = false
    render()
    expect(orbs.list).toHaveLength(0)
    expect(page.current!.dataset.drop).toBeUndefined()
    act(() => root.unmount())
    root = createRoot(container)
    orbs.draws = true
    render()
    expect(page.current!.dataset.drop).toBe('')
    const last = orb()
    act(() => root.unmount())
    root = createRoot(container)
    expect(last.removed).toBe(true)
    expect(media.heard.size).toBe(0)
  })
})
