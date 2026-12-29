// @vitest-environment jsdom
/**
 * The voice bird on screen (EasterEggBird), with useWatched stubbed.
 *
 * Pinned:
 *  - away: nothing rendered, no listener, no timer;
 *  - here: one small labelled button in a fixed layer on body, the agent's
 *    orb (agent-orb.tsx, stubbed) perched on the main
 *    composer's top edge; a click sends it away (voice mode ends);
 *  - it leaves when voice mode ends;
 *  - hops: one timer at a time only while watched, none unwatched (the orb
 *    still), none under reduced motion (it sits on the composer);
 *  - a hop goes to another perch (the top bar, the column) and lands on its
 *    transition's end;
 *  - it shows what voice mode is doing: listening, thinking, speaking.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act, createElement as h } from 'react'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const watch = vi.hoisted(() => ({ on: true, calls: [] as unknown[][] }))
vi.mock('@/hooks/use-watched', () => ({
  useWatched: (...args: unknown[]) => {
    watch.calls.push(args)
    return watch.on
  },
}))

vi.mock('@/components/agent-orb/agent-orb', async () => {
  const { createElement } = await import('react')
  return { AgentOrb: (p: { state: string; watched?: boolean }) => createElement('span', { 'data-agent-orb': p.state, 'data-watched': String(!!p.watched) }) }
})

/** ResizeObserver: what it watches, its callback, and whether it was let go. */
const ro = vi.hoisted(() => ({ observed: [] as Element[], callbacks: [] as Array<() => void>, disconnects: 0 }))

import { EasterEggBird, FEET, HOP_MIN_MS, HOP_SPREAD_MS, nextPerch, VOICE_BIRD_SIZE } from '../easter-egg-bird'
import { VOICE_BIRD_EVENT, __resetVoiceBirdForTests, parseVoiceBirdDetail, reportMainVoice, toggleVoiceBird } from '../voice-bird'

let container: HTMLDivElement
let root: Root
let composer: HTMLDivElement
let bar: HTMLDivElement
let ends: number
const host = (e: Event) => {
  const d = parseVoiceBirdDetail((e as CustomEvent).detail)!
  if (d.action === 'end') {
    ends++
    reportMainVoice(false, null)
    return
  }
  d.take()
  reportMainVoice(true, 'listening')
  d.onResult(true)
}

function rect(el: HTMLElement, r: { left: number; top: number; width: number; height: number }) {
  el.getBoundingClientRect = () =>
    ({ ...r, right: r.left + r.width, bottom: r.top + r.height, x: r.left, y: r.top, toJSON: () => ({}) }) as DOMRect
}

function setReducedMotion(on: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: on && q.includes('reduce'), addEventListener() {}, removeEventListener() {} }))
}

const layer = () => document.body.querySelector('[data-voice-bird]') as HTMLDivElement | null
const bird = () => document.body.querySelector('button[aria-label="Voice bird: click to send it away"]') as HTMLButtonElement | null
const translate = () => layer()!.style.transform
const orb = () => document.body.querySelector<HTMLElement>('[data-voice-bird] [data-agent-orb]')

async function mount() {
  await act(async () => root.render(h(EasterEggBird)))
}

async function hatch() {
  await act(async () => toggleVoiceBird({ canHatch: true }))
}

beforeEach(() => {
  __resetVoiceBirdForTests()
  window.localStorage.clear()
  watch.on = true
  watch.calls = []
  ro.observed = []
  ro.callbacks = []
  ro.disconnects = 0
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: () => void) {
        ro.callbacks.push(cb)
      }
      observe(el: Element) {
        ro.observed.push(el)
      }
      unobserve() {}
      disconnect() {
        ro.disconnects++
      }
    },
  )
  ends = 0
  setReducedMotion(false)
  window.addEventListener(VOICE_BIRD_EVENT, host)
  composer = document.createElement('div')
  composer.setAttribute('data-chat-input-root', '')
  rect(composer, { left: 200, top: 600, width: 600, height: 100 })
  bar = document.createElement('div')
  bar.setAttribute('data-shell-top-bar', '')
  rect(bar, { left: 0, top: 0, width: 1000, height: 48 })
  document.body.append(composer, bar)
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  composer.remove()
  bar.remove()
  window.removeEventListener(VOICE_BIRD_EVENT, host)
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('away', () => {
  it('renders nothing, and adds no listener and no timer', async () => {
    const listen = vi.spyOn(window, 'addEventListener')
    const timer = vi.spyOn(globalThis, 'setTimeout')
    await mount()
    expect(layer()).toBeNull()
    expect(listen).not.toHaveBeenCalled()
    expect(timer).not.toHaveBeenCalled()
  })
})

describe('here', () => {
  it('hatches on the composer’s top edge: a small labelled button on body', async () => {
    await mount()
    await hatch()
    expect(bird()).not.toBeNull()
    expect(layer()!.parentElement).toBe(document.body)
    expect(layer()!.dataset.perch).toBe('composer')
    expect(layer()!.style.width).toBe(`${VOICE_BIRD_SIZE}px`)
    // Feet on the composer's top edge (top 600, a hair in), within its width.
    const [, x, y] = translate().match(/translate3d\((-?\d+)px, (-?\d+)px/)!.map(Number)
    expect(Math.abs(y + VOICE_BIRD_SIZE * FEET.y - 605)).toBeLessThan(1)
    expect(x).toBeGreaterThan(200)
    expect(x + VOICE_BIRD_SIZE).toBeLessThan(800)
    // Only the bird takes the pointer.
    expect(layer()!.className).toContain('pointer-events-none')
    expect(bird()!.className).toContain('pointer-events-auto')
    expect(orb()!.dataset.agentOrb).toBe('listening')
  })

  it('a click sends it away and ends voice mode', async () => {
    await mount()
    await hatch()
    await act(async () => bird()!.click())
    expect(ends).toBe(1)
    expect(layer()).toBeNull()
  })

  it('leaves when voice mode ends', async () => {
    await mount()
    await hatch()
    await act(async () => reportMainVoice(false, null))
    expect(layer()).toBeNull()
    expect(ends).toBe(0)
  })

  it('is watched without the input rule: hands-free voice never puts it to sleep', async () => {
    await mount()
    await hatch()
    expect(watch.calls.length).toBeGreaterThan(0)
    for (const call of watch.calls) expect(call).toEqual([true, { idle: false }])
  })

  it('a layout shift of the composer or the top bar re-measures its perch; let go when it leaves', async () => {
    await mount()
    await hatch()
    expect(ro.observed).toEqual(expect.arrayContaining([composer, bar]))
    const before = translate()
    rect(composer, { left: 200, top: 400, width: 600, height: 100 })
    await act(async () => ro.callbacks.at(-1)!())
    expect(translate()).not.toBe(before)
    const [, , y] = translate().match(/translate3d\((-?\d+)px, (-?\d+)px/)!.map(Number)
    expect(Math.abs(y + VOICE_BIRD_SIZE * FEET.y - 405)).toBeLessThan(1)
    await act(async () => reportMainVoice(false, null))
    expect(ro.disconnects).toBeGreaterThan(0)
  })

  it('shows what voice mode is doing: listening, thinking, speaking', async () => {
    await mount()
    await hatch()
    expect(orb()!.dataset.agentOrb).toBe('listening')
    await act(async () => reportMainVoice(true, 'thinking'))
    expect(orb()!.dataset.agentOrb).toBe('working')
    await act(async () => reportMainVoice(true, 'speaking'))
    expect(orb()!.dataset.agentOrb).toBe('speaking')
  })
})

describe('hops', () => {
  it('only while watched: one timer, a hop to another perch, a landing on the transition’s end', async () => {
    vi.useFakeTimers()
    await mount()
    await hatch()
    const before = translate()
    await act(async () => vi.advanceTimersByTime(HOP_MIN_MS + HOP_SPREAD_MS))
    expect(layer()!.dataset.perch).not.toBe('composer')
    expect(translate()).not.toBe(before)
    expect(layer()!.hasAttribute('data-flying')).toBe(true)
    await act(async () => {
      const ev = new Event('transitionend', { bubbles: true }) as Event & { propertyName: string }
      Object.defineProperty(ev, 'propertyName', { value: 'transform' })
      layer()!.dispatchEvent(ev)
    })
    expect(layer()!.hasAttribute('data-flying')).toBe(false)
    expect(orb()!.dataset.watched).toBe('true')
    // The next hop comes on its own timer: another perch.
    const was = layer()!.dataset.perch
    await act(async () => vi.advanceTimersByTime(HOP_MIN_MS + HOP_SPREAD_MS))
    expect(layer()!.dataset.perch).not.toBe(was)
  })

  it('unwatched: no timer, the orb still', async () => {
    watch.on = false
    vi.useFakeTimers()
    await mount()
    await hatch()
    expect(vi.getTimerCount()).toBe(0)
    expect(orb()!.dataset.watched).toBe('false')
    await act(async () => vi.advanceTimersByTime(60_000))
    expect(layer()!.dataset.perch).toBe('composer')
  })

  it('reduced motion: sits still on the composer, no timer, no transition', async () => {
    setReducedMotion(true)
    vi.useFakeTimers()
    await mount()
    await hatch()
    expect(vi.getTimerCount()).toBe(0)
    expect(layer()!.style.transition).toBe('none')
    await act(async () => vi.advanceTimersByTime(60_000))
    expect(layer()!.dataset.perch).toBe('composer')
  })

  it('nextPerch never picks the perch it is on', () => {
    for (const r of [0, 0.3, 0.6, 0.99]) {
      expect(nextPerch('composer', () => r).kind).not.toBe('composer')
      expect(nextPerch('topBar', () => r).kind).not.toBe('topBar')
    }
  })
})
