// @vitest-environment jsdom
/** Fitting a wide email to its pane (email-fit.ts), with the browser's measuring stood in for: jsdom lays nothing out. */
import { afterEach, describe, expect, it } from 'vitest'
import { MIN_EMAIL_ZOOM, fitEmail, wrapEmail } from '../email-fit'

let host: HTMLDivElement
afterEach(() => host.remove())

/** An email `content` px wide in a pane `pane` px wide. `grows`: it lays out this much wider for the room a zoom gives it. */
function mount(content: number, pane: number, grows = 0) {
  host = document.createElement('div')
  document.body.append(host)
  const root = host.attachShadow({ mode: 'open' })
  root.innerHTML = wrapEmail('<p>Hi</p>')
  const scroller = root.querySelector<HTMLElement>('[data-email-scroll]')!
  const fit = root.querySelector<HTMLElement>('[data-email-fit]')!
  Object.defineProperty(scroller, 'clientWidth', { get: () => pane })
  Object.defineProperty(scroller, 'scrollWidth', {
    get: () => {
      const zoom = Number(fit.style.getPropertyValue('zoom')) || 1
      return Math.max(pane, (content + (zoom < 1 ? grows : 0)) * zoom)
    },
  })
  return { root, scroller, fit }
}

describe('fitEmail', () => {
  it('leaves an email that fits as it is', () => {
    const { root, fit } = mount(400, 440)
    expect(fitEmail(root)).toBe(1)
    expect(fit.style.getPropertyValue('zoom')).toBe('')
  })

  it('draws a wide one smaller, until all of it shows', () => {
    const { root, scroller } = mount(800, 440)
    expect(fitEmail(root)).toBeCloseTo(0.55)
    expect(scroller.scrollWidth).toBeLessThanOrEqual(441)
  })

  it('measures again when the email takes the room it was given', () => {
    const { root, scroller } = mount(600, 440, 60)
    fitEmail(root)
    expect(scroller.scrollWidth).toBeLessThanOrEqual(441)
  })

  it('never goes below the smallest size: the rest is scrolled to', () => {
    const { root, scroller } = mount(2400, 440)
    expect(fitEmail(root)).toBe(MIN_EMAIL_ZOOM)
    expect(scroller.scrollWidth).toBeGreaterThan(440)
    // Read from the markup: jsdom's own style parser drops overflow-x.
    expect(wrapEmail('')).toContain('overflow-x:auto !important')
  })
})
