// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Orb, type OrbState } from '../ni-orb'

// jsdom has no WebGL, so the orb draws its plain dot; when it draws is the same.
let orb: Orb
let now = 1000
const draw = { clearRect: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), fill: vi.fn() }

/** Runs the orb's clock for `seconds`, and says how many pictures it drew. */
function run(seconds: number): number {
  const before = draw.fill.mock.calls.length
  for (let ms = 0; ms < seconds * 1000; ms += 16) orb.frame((now += 16))
  return draw.fill.mock.calls.length - before
}
function make(state: OrbState, size = 56) {
  const canvas = document.createElement('canvas')
  canvas.getContext = ((kind: string) => (kind === '2d' ? draw : null)) as never
  orb = new Orb(canvas, { state, size })
  orb.visible = true
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('requestAnimationFrame', () => 1)
})
afterEach(() => {
  orb.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('when the orb draws', () => {
  it('keeps moving while it works', () => {
    make('working')
    run(20)
    expect(run(1)).toBeGreaterThan(50)
  })

  it.each([['done', 3], ['needs', 12], ['failed', 3]] as const)('%s settles, and then draws nothing', (state, seconds) => {
    make(state)
    expect(run(seconds)).toBeGreaterThan(0)
    expect(run(5)).toBe(0)
  })

  it('holds still while resting, looks round once in a while, and stops after 25 looks', () => {
    make('resting')
    run(3)
    expect(run(5)).toBe(0)
    let looks = 0
    for (let i = 0; i < 40; i++) {
      vi.advanceTimersByTime(15_000)
      if (run(3) > 0) looks++
      expect(run(1)).toBe(0)
    }
    expect(looks).toBe(25)
  })

  it('never looks round as the small drop, or once it is gone', () => {
    make('resting', 20)
    run(3)
    vi.advanceTimersByTime(60_000)
    expect(run(3)).toBe(0)
    make('resting')
    run(3)
    orb.remove()
    expect(vi.getTimerCount()).toBe(0)
  })
})
