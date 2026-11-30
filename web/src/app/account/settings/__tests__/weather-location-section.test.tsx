// @vitest-environment jsdom
/**
 * Settings → Preferences → Weather location (../weather-location-section),
 * against a stubbed /api/account/sky/place and sky store:
 *  - it reads the saved setting (Automatic by default) and says what's in use;
 *  - a city picked from the search is saved as its name and rounded cell, and
 *    the sky is told at once; picking "A city" alone saves nothing;
 *  - Time zone only saves at once; a save the account refuses puts the old
 *    setting back and says so.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act, createElement as h } from 'react'
import type { SkyState } from '@/lib/sky/sky-state'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const store = vi.hoisted(() => ({
  state: { fetchedAt: null, city: null, source: null, mode: null, deviceStatus: null } as unknown as SkyState,
  changed: vi.fn(),
  ask: vi.fn(async () => 'granted'),
  start: vi.fn(() => () => {}),
}))
vi.mock('@/lib/sky/sky-state', () => ({
  useSkyState: () => store.state,
  skyPlaceChanged: store.changed,
  askForDeviceLocation: store.ask,
  startSkyFeed: store.start,
}))

import { WEATHER_PLACE_URL, WeatherLocationSection } from '../weather-location-section'

let container: HTMLDivElement
let root: Root
const server = { setting: { mode: 'auto' } as Record<string, unknown>, putOk: true }
const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
  if (init?.method === 'PUT') {
    const body = JSON.parse(String(init.body)) as { setting: Record<string, unknown> }
    if (server.putOk) server.setting = body.setting
    return new Response(JSON.stringify(server.putOk ? body : { error: 'nope' }), { status: server.putOk ? 200 : 500 })
  }
  return new Response(JSON.stringify({ setting: server.setting }), { status: 200 })
})

async function flush() {
  await act(async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve()
  })
}

async function mount() {
  await act(async () => root.render(h(WeatherLocationSection)))
  await flush()
}

const text = () => container.textContent ?? ''
const trigger = () => container.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!
const modeOption = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((o) => o.textContent?.startsWith(label))!
const puts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT').map(([, init]) => JSON.parse(String(init!.body)))

async function click(el: HTMLElement) {
  await act(async () => el.click())
  await flush()
}

async function type(value: string) {
  const input = container.querySelector<HTMLInputElement>('input[type="search"]')!
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await flush()
}

beforeEach(() => {
  server.setting = { mode: 'auto' }
  server.putOk = true
  fetchMock.mockClear()
  store.changed.mockClear()
  store.ask.mockClear()
  store.start.mockClear()
  store.state = { fetchedAt: null, city: null, source: null, mode: null, deviceStatus: null } as unknown as SkyState
  vi.stubGlobal('fetch', fetchMock)
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe('Weather location', () => {
  it('reads the setting (Automatic) and runs the sky feed while open', async () => {
    await mount()
    expect(fetchMock.mock.calls[0][0]).toBe(WEATHER_PLACE_URL)
    expect(trigger().textContent).toContain('Automatic')
    expect(store.start).toHaveBeenCalledTimes(1)
  })

  it("says what's in use: the time zone's city, with Use my location while never asked", async () => {
    store.state = { fetchedAt: '2026-11-30T16:36:00Z', city: 'Toronto', source: 'timezone', mode: 'auto', deviceStatus: 'prompt' } as unknown as SkyState
    await mount()
    expect(text()).toContain('Using your time zone’s city (Toronto).')
    await click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Use my location')!)
    expect(store.ask).toHaveBeenCalledTimes(1)
  })

  it("says this device's location when it's in use", async () => {
    store.state = { fetchedAt: '2026-11-30T16:36:00Z', city: 'New York', source: 'device', mode: 'auto', deviceStatus: 'granted' } as unknown as SkyState
    await mount()
    expect(text()).toContain('Using this device’s location (New York)')
  })

  it('a city picked by hand is saved as its name and rounded cell, and the sky told at once', async () => {
    await mount()
    await click(trigger())
    await click(modeOption('A city'))
    expect(puts()).toEqual([]) // nothing saved until a city is picked
    await type('lisb')
    const lisbon = [...container.querySelectorAll<HTMLButtonElement>('ul [role="option"]')].find((o) => o.textContent?.startsWith('Lisbon'))!
    await click(lisbon)
    expect(puts()).toEqual([{ setting: { mode: 'city', city: { name: 'Lisbon', country: 'PT', lat: 38.7, lon: -9.1 } } }])
    expect(store.changed).toHaveBeenCalledWith('city')
    expect(text()).toContain('Weather for Lisbon, PT.')
  })

  it('Time zone only saves at once', async () => {
    await mount()
    await click(trigger())
    await click(modeOption('Time zone only'))
    expect(puts()).toEqual([{ setting: { mode: 'timezone' } }])
    expect(store.changed).toHaveBeenCalledWith('timezone')
  })

  it('a refused save puts the old setting back and says so', async () => {
    server.putOk = false
    await mount()
    await click(trigger())
    await click(modeOption('Time zone only'))
    expect(trigger().textContent).toContain('Automatic')
    expect(text()).toContain('Couldn’t save the weather location')
    expect(store.changed).not.toHaveBeenCalled()
  })

  it('reads a saved city back', async () => {
    server.setting = { mode: 'city', city: { name: 'Lisbon', country: 'PT', lat: 38.7, lon: -9.1 } }
    await mount()
    expect(trigger().textContent).toContain('A city')
    expect(text()).toContain('Weather for Lisbon, PT.')
  })
})
