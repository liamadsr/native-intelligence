/**
 * @vitest-environment jsdom
 *
 * The eight kinds of business (../shop-tabs.tsx): one tab each, only the
 * picked one's picture on the page, and the keyboard and the address both
 * able to pick.
 */
import { readFileSync } from 'node:fs'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEMO_WINDOWS } from '@/components/demo/demo-screens'
import { EVENTS } from '../hero-day-events'
import { ShopTabs } from '../shop-tabs'
import { SHOPS } from '../shops'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let box: HTMLDivElement
const fetched: string[] = []

const show = () => act(() => root.render(<ShopTabs />))
const tabs = () => [...box.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
const picked = () => tabs().filter((tab) => tab.getAttribute('aria-selected') === 'true').map((tab) => tab.textContent)
const pictures = () => [...box.querySelectorAll('img')].map((img) => img.getAttribute('src'))
const press = (key: string) => act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))

beforeEach(() => {
  fetched.length = 0
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('Image', class { set src(value: string) { fetched.push(value) } })
  Element.prototype.scrollTo = vi.fn() as never
  window.location.hash = ''
  box = document.body.appendChild(document.createElement('div'))
  root = createRoot(box)
})
afterEach(() => {
  act(() => root.unmount())
  box.remove()
  vi.unstubAllGlobals()
})

describe('the eight kinds of business', () => {
  it('has a tab for each, and opens on the hair salon with its picture alone', () => {
    show()
    expect(tabs().map((tab) => tab.textContent)).toEqual(['Hair salon', 'Auto repair', 'Gym', 'Plumber', 'Restaurant', 'Flower shop', 'Dry cleaner', 'Rug cleaner'])
    expect(picked()).toEqual(['Hair salon'])
    expect(pictures()).toEqual(['/screens/demo/salonCalendar.webp', '/screens/demo/salonCalendar-light.webp'])
    expect(fetched).toEqual([])
  })

  it('shows the picked business, and fetches a picture only when its tab is reached', () => {
    show()
    act(() => tabs()[2].focus())
    expect(fetched).toEqual(['/screens/demo/gymBooking-light.webp'])
    act(() => tabs()[2].click())
    expect(picked()).toEqual(['Gym'])
    expect(pictures()[0]).toBe('/screens/demo/gymBooking.webp')
    // Every text keeps its place, so nothing moves; only the picked one shows.
    const names = [...box.querySelectorAll('h3')]
    expect(names).toHaveLength(8)
    expect(names.filter((h) => !h.parentElement!.className.includes('invisible')).map((h) => h.textContent)).toEqual([SHOPS[2].title])
  })

  it('goes round with the arrow keys, with one tab stop', () => {
    show()
    act(() => tabs()[0].focus())
    press('ArrowLeft')
    expect(picked()).toEqual(['Rug cleaner'])
    expect(document.activeElement).toBe(tabs()[7])
    press('ArrowRight')
    press('ArrowRight')
    expect(picked()).toEqual(['Auto repair'])
    press('End')
    expect(picked()).toEqual(['Rug cleaner'])
    press('Home')
    expect(picked()).toEqual(['Hair salon'])
    expect(tabs().filter((tab) => tab.tabIndex === 0)).toHaveLength(1)
  })

  it('opens the business an address names, on arrival and later', () => {
    window.location.hash = '#shops-gym'
    show()
    expect(picked()).toEqual(['Gym'])
    window.location.hash = '#shops-rugs'
    act(() => void window.dispatchEvent(new HashChangeEvent('hashchange')))
    expect(picked()).toEqual(['Rug cleaner'])
    expect(document.getElementById('shops-rugs')?.textContent).toBe('Rug cleaner')
  })

  it('shows each as the app in a desktop window of one shape, each its own workspace', () => {
    const workspaces = SHOPS.map(({ screen, name }) => {
      const { width, height } = DEMO_WINDOWS[screen]
      expect(width).toBeGreaterThanOrEqual(1180)
      // One shape, so the page keeps its height from tab to tab.
      expect(width / height).toBeCloseTo(1180 / 740, 2)
      const { answers } = JSON.parse(readFileSync(`src/lib/demo/snapshots/app/${screen}.json`, 'utf8'))
      expect(answers['/api/account/workspace'].workspace.name).toBe(name)
      return answers['/api/account/workspace'].workspace.id
    })
    expect(new Set(workspaces).size).toBe(8)
  })

  it('has a stop in the day for every one of them', () => {
    const inTheDay = new Set(EVENTS.map((event) => event.business))
    for (const { kind } of SHOPS) expect(inTheDay).toContain(kind)
  })

  it('never says the agent answers customers', () => {
    for (const { title, line, points } of SHOPS) expect([title, line, ...points].join(' ')).not.toMatch(/answers? (your )?(customers?|the phone)|texts? (your )?(customers?|clients?)/i)
  })
})
