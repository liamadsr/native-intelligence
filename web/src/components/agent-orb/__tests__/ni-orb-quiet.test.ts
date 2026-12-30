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
  vi.stubGlobal('requestAnimationFrame', () => 1)
})
afterEach(() => {
  orb.remove()
  vi.unstubAllGlobals()
})

describe('when the orb draws', () => {
  it('keeps moving while it works', () => {
    make('working')
    run(20)
    expect(run(1)).toBeGreaterThan(50)
  })

  it.each([['resting', 56], ['needs', 56], ['done', 56], ['resting', 20], ['needs', 20], ['done', 14]] as const)('%s at %ipx stays alive, at a calmer pace', (state, size) => {
    make(state, size)
    run(60)
    const pictures = run(10) / 10
    expect(pictures).toBeGreaterThan(15)
    expect(pictures).toBeLessThan(33)
  })

  it.each(['failed', 'paused'] as const)('%s settles, and then draws nothing', (state) => {
    make(state)
    expect(run(3)).toBeGreaterThan(0)
    expect(run(5)).toBe(0)
  })

  it('draws nothing off screen, or while nobody can see its surface', () => {
    make('resting')
    orb.visible = false
    expect(run(3)).toBe(0)
    orb.visible = true
    orb.watched = false
    expect(run(3)).toBe(0)
    orb.watched = true
    expect(run(1)).toBeGreaterThan(0)
  })
})

describe('its eyes', () => {
  /** Every frame of `seconds`, as it was. */
  const watch = (seconds: number, see: () => void) => {
    for (let ms = 0; ms < seconds * 1000; ms += 32) {
      orb.frame((now += 32))
      see()
    }
  }

  it('blink every few seconds, never on a beat, and look to both sides', () => {
    make('resting')
    const blinks: number[] = []
    let left = 0
    let right = 0
    watch(120, () => {
      if (blinks.at(-1) !== orb.blinkAt && orb.blinkAt > 0) blinks.push(orb.blinkAt)
      left = Math.min(left, orb.gx)
      right = Math.max(right, orb.gx)
    })
    const gaps = blinks.slice(1).map((at, i) => at - blinks[i])
    expect(blinks.length).toBeGreaterThan(20)
    expect(Math.max(...gaps)).toBeLessThan(6)
    expect(new Set(gaps.map((g) => g.toFixed(1))).size).toBeGreaterThan(8)
    expect(left).toBeLessThan(-0.1)
    expect(right).toBeGreaterThan(0.1)
  })

  it('go where they are told and stay there, and look round again after', () => {
    make('resting')
    orb.aim = { x: 1, y: -1 }
    run(2)
    watch(20, () => {
      expect(orb.gx).toBeCloseTo(0.26, 2)
      expect(orb.gy).toBeCloseTo(0.24, 2)
    })
    orb.aim = null
    let least = 1
    watch(20, () => (least = Math.min(least, orb.gx)))
    expect(least).toBeLessThan(0.05)
  })

  it('stay closed while shut, and open after', () => {
    make('resting')
    orb.shut = true
    run(2)
    watch(10, () => expect(orb.closed).toBeGreaterThan(0.99))
    orb.shut = false
    run(2)
    expect(orb.closed).toBe(0)
  })
})
