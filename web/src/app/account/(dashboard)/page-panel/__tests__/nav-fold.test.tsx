// @vitest-environment jsdom
/** How far the column slides for a list that opens (../nav-fold.tsx): only when it would end below, never past its name. */
import { afterEach, describe, expect, it } from 'vitest'
import { slideDistance } from '../nav-fold'

const box = (el: Element, top: number, height: number) => {
  el.getBoundingClientRect = () => ({ top, height, bottom: top + height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) })
}

/** A column of `height` whose sections are [name's top, list's full height, open, height now]. */
function column(height: number, sections: Array<[number, number, boolean, number]>) {
  const scroller = document.createElement('div')
  Object.defineProperty(scroller, 'clientHeight', { value: height })
  box(scroller, 100, height)
  for (const [top, full, open, now] of sections) {
    const name = document.createElement('button')
    box(name, 100 + top, 32)
    const slot = document.createElement('div')
    slot.setAttribute('data-nav-slot', '')
    slot.innerHTML = `<div data-nav-fold ${open ? 'data-open' : ''}><div><div></div></div></div>`
    box(slot.firstElementChild!, 0, now)
    box(slot.firstElementChild!.firstElementChild!.firstElementChild!, 0, full)
    scroller.append(name, slot)
  }
  document.body.append(scroller)
  return (i: number) => slideDistance(scroller, scroller.querySelectorAll('[data-nav-slot]')[i])
}
afterEach(() => document.body.replaceChildren())

describe('slideDistance', () => {
  it('nothing when the list ends inside the column', () => {
    expect(column(600, [[100, 200, true, 0]])(0)).toBe(0)
    expect(column(600, [[100, 468, true, 0]])(0)).toBe(0)
  })
  it('just enough, and clear of the fade, when it would end below', () => {
    // 400 + 32 + 200 = 632.
    expect(column(600, [[400, 200, true, 0]])(0)).toBe(32 + 12)
  })
  it('a list taller than the column stops with its name 8px from the top', () => {
    expect(column(600, [[100, 1300, true, 0]])(0)).toBe(92)
    // Already there, or above it: it doesn't come back down.
    expect(column(600, [[8, 1300, true, 0]])(0)).toBe(0)
    expect(column(600, [[2, 1300, true, 0]])(0)).toBe(0)
  })
  it('counts on a list above that is still closing', () => {
    expect(column(600, [[0, 300, false, 300], [400, 200, true, 0]])(1)).toBe(0)
  })
})
