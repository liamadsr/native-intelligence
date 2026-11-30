// @vitest-environment jsdom
/**
 * The empty chat's conditions line says where its weather is for, and offers
 * "Use my location" quietly, only when the place is merely the time zone's
 * city and this device can still be asked (Automatic, never asked). Pressing
 * it asks; nothing asks on its own.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act, createElement as h } from 'react'
import { SKY_PRESETS } from '@/lib/sky/dev-override'
import type { SkyState } from '@/lib/sky/sky-state'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const store = vi.hoisted(() => ({ state: null as unknown as SkyState, ask: vi.fn(async () => 'granted') }))
vi.mock('@/lib/sky/sky-state', () => ({ useSkyState: () => store.state, askForDeviceLocation: store.ask }))
vi.mock('next/link', () => ({ default: (p: { href: string; children: unknown }) => h('a', { href: p.href }, p.children as never) }))

import { ConditionsLine, offersDeviceLocation, placeLabel } from '../conditions-line'

const NOW = Date.parse('2026-11-30T16:36:00Z')

const sky = (over: Partial<SkyState>): SkyState => ({
  location: { lat: 43.7, lon: -79.4, city: 'Toronto', approximate: true },
  city: 'Toronto',
  country: 'CA',
  weather: { ...SKY_PRESETS.cloudy, condition: 'Partly cloudy', temperatureC: 3 },
  sunElevation: 20,
  phase: 'day',
  latitude: 43.7,
  longitude: -79.4,
  approximate: false,
  fetchedAt: new Date(NOW).toISOString(),
  ready: true,
  timeOverride: null,
  source: 'timezone',
  mode: 'auto',
  deviceStatus: 'prompt',
  ...over,
})

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  vi.setSystemTime(NOW)
  store.ask.mockClear()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
})

const render = (state: SkyState) => {
  store.state = state
  act(() => root.render(h(ConditionsLine)))
}
const offer = () => container.querySelector('[data-sky-location-offer]')

describe('where the weather is for', () => {
  it('names the place: the city, or "Your location" for an unnamed device cell', () => {
    expect(placeLabel({ city: 'New York', source: 'device' })).toBe('New York')
    expect(placeLabel({ city: null, source: 'device' })).toBe('Your location')
    expect(placeLabel({ city: null, source: 'timezone' })).toBeNull()
  })

  it('says New York when the device placed it there', () => {
    render(sky({ city: 'New York', source: 'device', deviceStatus: 'granted', weather: { ...SKY_PRESETS.clear, condition: 'Fair', temperatureC: 4 } }))
    expect(container.textContent).toContain('Fair')
    expect(container.textContent).toContain('New York')
    expect(offer()).toBeNull()
  })
})

describe('a city picked by hand', () => {
  it("names it, and gives no sunrise (it would read in this device's clock)", () => {
    render(sky({ city: 'Lisbon', source: 'city', mode: 'city', deviceStatus: null, phase: 'night', latitude: 38.7, longitude: -9.1 }))
    expect(container.textContent).toContain('Lisbon')
    expect(container.textContent).not.toContain('sunrise')
    render(sky({ phase: 'night' }))
    expect(container.textContent).toContain('sunrise')
  })
})

describe('"Use my location"', () => {
  it('is offered only for a time-zone place in Automatic that this device can still be asked about', () => {
    expect(offersDeviceLocation({ source: 'timezone', mode: 'auto', deviceStatus: 'prompt' })).toBe(true)
    expect(offersDeviceLocation({ source: 'timezone', mode: null, deviceStatus: 'prompt' })).toBe(true)
    expect(offersDeviceLocation({ source: 'device', mode: 'auto', deviceStatus: 'granted' })).toBe(false)
    expect(offersDeviceLocation({ source: 'timezone', mode: 'auto', deviceStatus: 'denied' })).toBe(false)
    expect(offersDeviceLocation({ source: 'timezone', mode: 'auto', deviceStatus: 'unsupported' })).toBe(false)
    expect(offersDeviceLocation({ source: 'timezone', mode: 'auto', deviceStatus: null })).toBe(false)
    expect(offersDeviceLocation({ source: 'timezone', mode: 'timezone', deviceStatus: 'prompt' })).toBe(false)
    expect(offersDeviceLocation({ source: 'city', mode: 'city', deviceStatus: 'prompt' })).toBe(false)
  })

  it('shows under the line, asks nothing until pressed, then asks once', async () => {
    render(sky({}))
    expect(container.textContent).toContain('Toronto')
    expect(offer()?.textContent).toContain('Not your weather?')
    expect(store.ask).not.toHaveBeenCalled()
    const button = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Use my location')!
    await act(async () => button.click())
    expect(store.ask).toHaveBeenCalledTimes(1)
    expect(container.querySelector('a')?.getAttribute('href')).toBe('/account/settings#weather-location')
  })

  it('is not shown once refused', () => {
    render(sky({ deviceStatus: 'denied' }))
    expect(container.textContent).toContain('Toronto')
    expect(offer()).toBeNull()
  })
})
