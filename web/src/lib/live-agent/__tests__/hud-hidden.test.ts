// @vitest-environment jsdom
/** The live agent's panel hidden for a call: kept for that capture alone, across a reload of the window. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { __resetLiveHudHiddenForTests, hideLiveHud, liveHudHidden, showLiveHud, subscribeLiveHudHidden } from '../hud-hidden'

beforeEach(() => {
  window.sessionStorage.clear()
  __resetLiveHudHiddenForTests()
})

describe('the hidden live agent panel', () => {
  it('is hidden for its own capture, and the next starts with it shown', () => {
    hideLiveHud('cap-1')
    expect(liveHudHidden('cap-1')).toBe(true)
    expect(liveHudHidden('cap-2')).toBe(false)
    expect(liveHudHidden(null)).toBe(false)
  })

  it('survives a reload of the window, until it is shown again', () => {
    hideLiveHud('cap-1')
    __resetLiveHudHiddenForTests()
    expect(liveHudHidden('cap-1')).toBe(true)
    showLiveHud('cap-1')
    __resetLiveHudHiddenForTests()
    expect(liveHudHidden('cap-1')).toBe(false)
  })

  it('tells its listeners on a change only, and another capture cannot show it', () => {
    const heard = vi.fn()
    const off = subscribeLiveHudHidden(heard)
    hideLiveHud('cap-1')
    hideLiveHud('cap-1')
    showLiveHud('cap-2')
    expect(heard).toHaveBeenCalledTimes(1)
    expect(liveHudHidden('cap-1')).toBe(true)
    off()
  })
})
