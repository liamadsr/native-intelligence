// @vitest-environment jsdom
/**
 * This device's place for the sky (../device-location): only its ~11 km cell
 * is ever kept, on the device; a silent read never prompts; a refusal falls
 * back (no cell, remembered so the offer goes away); a moved time zone drops
 * the old cell; the Mac app asks its own Location Services.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const platform = vi.hoisted(() => ({ desktop: false, os: null as null | 'macos' | 'windows' }))
const bridge = vi.hoisted(() => ({ skyLocation: vi.fn(), appVersion: vi.fn() }))
vi.mock('@/lib/platform', () => ({ isDesktopApp: () => platform.desktop, desktopOS: () => platform.os }))
vi.mock('@/lib/tauri-bridge', () => ({ tauriBridge: bridge }))

import {
  DEVICE_CELL_KEY,
  DEVICE_CELL_MAX_AGE_MS,
  DEVICE_CELL_REFRESH_MS,
  DEVICE_DENIED_KEY,
  deviceCellNeedsRefresh,
  loadDeviceCell,
  locateDevice,
  saveDeviceCell,
  wasDenied,
} from '../device-location'

const NOW = Date.parse('2026-11-30T16:36:00Z')
const PRECISE = { latitude: 40.712776, longitude: -74.005974 }

let permission: 'granted' | 'prompt' | 'denied' | null
let positionError: number | null
const getCurrentPosition = vi.fn((ok: PositionCallback, fail?: PositionErrorCallback | null, _options?: PositionOptions) => {
  if (positionError !== null) fail?.({ code: positionError, message: 'no' } as GeolocationPositionError)
  else ok({ coords: { ...PRECISE, accuracy: 20 } } as GeolocationPosition)
})

beforeEach(() => {
  window.localStorage.clear()
  platform.desktop = false
  platform.os = null
  bridge.skyLocation.mockReset()
  bridge.appVersion.mockReset()
  bridge.appVersion.mockResolvedValue('0.2.117')
  permission = 'prompt'
  positionError = null
  getCurrentPosition.mockClear()
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition } })
  Object.defineProperty(navigator, 'permissions', {
    configurable: true,
    value: { query: vi.fn(async () => (permission === null ? Promise.reject(new Error('no')) : { state: permission })) },
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the kept cell', () => {
  it('is rounded to one decimal whatever is saved, with when and the time zone', () => {
    const cell = saveDeviceCell(40.712776, -74.005974, NOW, 'America/Toronto')
    expect(cell).toEqual({ lat: 40.7, lon: -74, at: NOW, tz: 'America/Toronto' })
    expect(JSON.parse(window.localStorage.getItem(DEVICE_CELL_KEY)!)).toEqual(cell)
    expect(window.localStorage.getItem(DEVICE_CELL_KEY)).not.toMatch(/40\.71|74\.00/)
    expect(loadDeviceCell(NOW + 60_000, 'America/Toronto')).toEqual(cell)
  })

  it('is dropped when the time zone changes (the person travelled)', () => {
    saveDeviceCell(40.7, -74.0, NOW, 'America/Toronto')
    expect(loadDeviceCell(NOW, 'Europe/London')).toBeNull()
  })

  it('is used for a week, refreshed after three hours', () => {
    const cell = saveDeviceCell(40.7, -74.0, NOW, 'UTC')
    expect(deviceCellNeedsRefresh(cell, NOW + DEVICE_CELL_REFRESH_MS - 1)).toBe(false)
    expect(deviceCellNeedsRefresh(cell, NOW + DEVICE_CELL_REFRESH_MS)).toBe(true)
    expect(deviceCellNeedsRefresh(null, NOW)).toBe(true)
    expect(loadDeviceCell(NOW + DEVICE_CELL_MAX_AGE_MS - 1, 'UTC')).not.toBeNull()
    expect(loadDeviceCell(NOW + DEVICE_CELL_MAX_AGE_MS, 'UTC')).toBeNull()
  })

  it('reads nothing from a corrupt value or blocked storage', () => {
    window.localStorage.setItem(DEVICE_CELL_KEY, '{nope')
    expect(loadDeviceCell(NOW, 'UTC')).toBeNull()
    window.localStorage.setItem(DEVICE_CELL_KEY, JSON.stringify({ lat: 99, lon: 0, at: NOW, tz: 'UTC' }))
    expect(loadDeviceCell(NOW, 'UTC')).toBeNull()
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(loadDeviceCell(NOW, 'UTC')).toBeNull()
  })
})

describe('locateDevice in a browser', () => {
  it('a silent read never prompts: not allowed yet, it asks nothing', async () => {
    permission = 'prompt'
    expect(await locateDevice(false)).toEqual({ status: 'prompt', cell: null })
    permission = null // no Permissions API: still nothing asked
    expect(await locateDevice(false)).toEqual({ status: 'prompt', cell: null })
    expect(getCurrentPosition).not.toHaveBeenCalled()
  })

  it('already allowed: reads the position silently and keeps only its cell', async () => {
    permission = 'granted'
    const r = await locateDevice(false)
    expect(r.status).toBe('granted')
    expect(r.cell).toMatchObject({ lat: 40.7, lon: -74 })
    expect(getCurrentPosition).toHaveBeenCalledTimes(1)
    expect(getCurrentPosition.mock.calls[0][2]).toMatchObject({ enableHighAccuracy: false })
    expect(window.localStorage.getItem(DEVICE_CELL_KEY)).not.toContain('40.71')
  })

  it('"Use my location" asks (the browser prompt), and a grant keeps the cell', async () => {
    permission = 'prompt'
    const r = await locateDevice(true)
    expect(getCurrentPosition).toHaveBeenCalledTimes(1)
    expect(r).toMatchObject({ status: 'granted', cell: { lat: 40.7, lon: -74 } })
  })

  it('permission denied: no cell, the refusal remembered, so the offer goes away', async () => {
    saveDeviceCell(40.7, -74.0)
    positionError = 1
    expect(await locateDevice(true)).toEqual({ status: 'denied', cell: null })
    expect(wasDenied()).toBe(true)
    expect(window.localStorage.getItem(DEVICE_CELL_KEY)).toBeNull()
    // A refusal the browser already holds: nothing is asked at all.
    getCurrentPosition.mockClear()
    permission = 'denied'
    expect((await locateDevice(true)).status).toBe('denied')
    expect(getCurrentPosition).not.toHaveBeenCalled()
  })

  it('a later grant clears the refusal', async () => {
    window.localStorage.setItem(DEVICE_DENIED_KEY, '1')
    permission = 'granted'
    await locateDevice(true)
    expect(wasDenied()).toBe(false)
  })

  it('no fix in time: unavailable, nothing kept', async () => {
    positionError = 3
    expect(await locateDevice(true)).toEqual({ status: 'unavailable', cell: null })
    expect(window.localStorage.getItem(DEVICE_CELL_KEY)).toBeNull()
  })

  it('no geolocation at all: unsupported', async () => {
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: undefined })
    expect(await locateDevice(true)).toEqual({ status: 'unsupported', cell: null })
  })
})

describe('locateDevice in the Mac app', () => {
  beforeEach(() => {
    platform.desktop = true
    platform.os = 'macos'
  })

  it("asks Location Services through the app, never the web view's geolocation", async () => {
    bridge.skyLocation.mockResolvedValue({ status: 'granted', lat: 40.7, lon: -74.0 })
    const r = await locateDevice(true)
    expect(bridge.skyLocation).toHaveBeenCalledWith(true)
    expect(getCurrentPosition).not.toHaveBeenCalled()
    expect(r).toMatchObject({ status: 'granted', cell: { lat: 40.7, lon: -74 } })
  })

  it('rounds again whatever the app answers', async () => {
    bridge.skyLocation.mockResolvedValue({ status: 'granted', lat: 40.7128, lon: -74.006 })
    expect((await locateDevice(false)).cell).toMatchObject({ lat: 40.7, lon: -74 })
    expect(bridge.skyLocation).toHaveBeenCalledWith(false)
  })

  it('maps its answers: not asked yet, refused, Location Services off', async () => {
    bridge.skyLocation.mockResolvedValue({ status: 'not-determined', lat: null, lon: null })
    expect((await locateDevice(false)).status).toBe('prompt')
    bridge.skyLocation.mockResolvedValue({ status: 'denied', lat: null, lon: null })
    expect((await locateDevice(true)).status).toBe('denied')
    bridge.skyLocation.mockResolvedValue({ status: 'off', lat: null, lon: null })
    expect((await locateDevice(true)).status).toBe('denied')
  })

  it('an older app without the command: unsupported, the time zone stands', async () => {
    bridge.skyLocation.mockRejectedValue(new Error('command sky_location not found'))
    expect(await locateDevice(true)).toEqual({ status: 'unsupported', cell: null })
  })

  it("0.2.116, whose command crashes the app: never called, unsupported, so there's no offer", async () => {
    bridge.appVersion.mockResolvedValue('0.2.116')
    bridge.skyLocation.mockResolvedValue({ status: 'granted', lat: 40.7, lon: -74.0 })
    expect(await locateDevice(true)).toEqual({ status: 'unsupported', cell: null })
    expect(await locateDevice(false)).toEqual({ status: 'unsupported', cell: null })
    expect(bridge.skyLocation).not.toHaveBeenCalled()
  })

  it('an app whose version cannot be read still asks (older builds lack the command anyway)', async () => {
    bridge.appVersion.mockRejectedValue(new Error('not allowed'))
    bridge.skyLocation.mockResolvedValue({ status: 'not-determined', lat: null, lon: null })
    expect((await locateDevice(false)).status).toBe('prompt')
    expect(bridge.skyLocation).toHaveBeenCalledWith(false)
  })
})
