// @vitest-environment jsdom
/**
 * The sky store's place (../sky-state with ../device-location): the app feed
 * sends this device's ~11 km cell when it has one (never a precise
 * coordinate, never from the signed-out pages), reads it silently when the
 * person allowed it and fetches again at once; a refusal leaves the time
 * zone; the saved reading is keyed on the place, so moving or changing the
 * setting never starts from the old place's weather.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SKY_PRESETS } from '../dev-override'
import { DEVICE_CELL_KEY, saveDeviceCell } from '../device-location'
import { SKY_CACHE_KEY, SKY_PLACE_KEY, SKY_PLACE_MODE_KEY, placeKeyFor, type SavedSkyReading } from '../sky-cache'

const NOW = Date.parse('2026-11-30T16:36:00Z')
const TZ = 'America/Toronto'
const PRECISE = { latitude: 40.712776, longitude: -74.005974 }

let permission: 'granted' | 'prompt' | 'denied'
let positionError: number | null
const getCurrentPosition = vi.fn((ok: PositionCallback, fail?: PositionErrorCallback | null, _options?: PositionOptions) => {
  if (positionError !== null) fail?.({ code: positionError, message: 'no' } as GeolocationPositionError)
  else ok({ coords: { ...PRECISE, accuracy: 20 } } as GeolocationPosition)
})

let fetchMock: ReturnType<typeof vi.fn>
const urls = () => fetchMock.mock.calls.map((c) => String(c[0]))

/** What the signed-in route would answer for a URL (the server's choice, simplified). */
function answer(url: string, mode: 'auto' | 'city' | 'timezone' = 'auto') {
  const u = new URL(url, 'https://nativeintelligence.dev')
  const lat = u.searchParams.get('lat')
  const device = mode === 'auto' && lat !== null
  return {
    location: device ? { lat: Number(lat), lon: Number(u.searchParams.get('lon')), city: 'New York' } : { lat: 43.7, lon: -79.4, city: 'Toronto', approximate: true },
    country: device ? 'US' : 'CA',
    weather: device ? { ...SKY_PRESETS.clear, condition: 'Fair', temperatureC: 4 } : { ...SKY_PRESETS.cloudy, condition: 'Partly cloudy', temperatureC: 3 },
    fetchedAt: new Date(NOW).toISOString(),
    source: device ? 'device' : 'timezone',
    mode,
  }
}

async function load() {
  vi.resetModules()
  return import('../sky-state')
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve))
const settle = async () => {
  for (let i = 0; i < 4; i++) await flush()
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  vi.setSystemTime(NOW)
  window.localStorage.clear()
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({ timeZone: TZ } as Intl.ResolvedDateTimeFormatOptions)
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
  permission = 'prompt'
  positionError = null
  getCurrentPosition.mockClear()
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition } })
  Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: vi.fn(async () => ({ state: permission })) } })
  fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(answer(url)), { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the request', () => {
  it('the app sends the kept cell, to one decimal; the signed-out pages never do', async () => {
    saveDeviceCell(40.7, -74.0, NOW, TZ)
    const state = await load()
    expect(state.skyUrl()).toBe('/api/account/sky?tz=America%2FToronto&lat=40.7&lon=-74.0')
    expect(state.skyUrl(state.PUBLIC_SKY_ENDPOINT)).toBe('/api/sky?tz=America%2FToronto')
  })

  it('Time zone only (or a picked city) sends no cell', async () => {
    saveDeviceCell(40.7, -74.0, NOW, TZ)
    window.localStorage.setItem(SKY_PLACE_MODE_KEY, 'timezone')
    expect((await load()).skyUrl()).toBe('/api/account/sky?tz=America%2FToronto')
    window.localStorage.setItem(SKY_PLACE_MODE_KEY, 'city')
    expect((await load()).skyUrl()).toBe('/api/account/sky?tz=America%2FToronto')
  })

  it("asks the app's route past the HTTP cache: the answer depends on the person's setting", async () => {
    const state = await load()
    const stop = state.startSkyFeed()
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ cache: 'no-store' })
    stop()
  })
})

describe('Automatic, with the location allowed (New York, on a Toronto time zone)', () => {
  it('reads it silently, fetches New York at once, and says so', async () => {
    permission = 'granted'
    const state = await load()
    const stop = state.startSkyFeed()
    // The first fetch doesn't wait for the device.
    expect(urls()[0]).toBe('/api/account/sky?tz=America%2FToronto')
    await settle()
    expect(urls().at(-1)).toBe('/api/account/sky?tz=America%2FToronto&lat=40.7&lon=-74.0')
    const s = state.getSkyState()
    expect(s.city).toBe('New York')
    expect(s.source).toBe('device')
    expect(s.weather.condition).toBe('Fair')
    expect(s.deviceStatus).toBe('granted')
    stop()
  })

  it('no request ever carries a precise coordinate, and none is kept', async () => {
    permission = 'granted'
    const state = await load()
    const stop = state.startSkyFeed()
    await settle()
    expect(getCurrentPosition).toHaveBeenCalled()
    for (const url of urls()) {
      expect(url).not.toMatch(/40\.71|74\.00|\d\.\d\d/)
    }
    const kept = Object.keys(window.localStorage).map((k) => window.localStorage.getItem(k)).join('\n')
    expect(kept).not.toMatch(/40\.71|74\.00/)
    stop()
  })
})

describe('Automatic, never asked', () => {
  it('never prompts on its own: the time zone, and the offer to ask', async () => {
    permission = 'prompt'
    const state = await load()
    const stop = state.startSkyFeed()
    await settle()
    expect(getCurrentPosition).not.toHaveBeenCalled()
    expect(urls()).toEqual(['/api/account/sky?tz=America%2FToronto'])
    const s = state.getSkyState()
    expect(s.city).toBe('Toronto')
    expect(s.source).toBe('timezone')
    expect(s.deviceStatus).toBe('prompt')
    stop()
  })

  it('"Use my location" granted: the cell is fetched at once', async () => {
    const state = await load()
    const stop = state.startSkyFeed()
    await settle()
    expect(await state.askForDeviceLocation()).toBe('granted')
    await settle()
    expect(urls().at(-1)).toBe('/api/account/sky?tz=America%2FToronto&lat=40.7&lon=-74.0')
    expect(state.getSkyState().city).toBe('New York')
    stop()
  })

  it('"Use my location" refused: falls back to the time zone (Toronto), and the offer goes', async () => {
    positionError = 1
    const state = await load()
    const stop = state.startSkyFeed()
    await settle()
    const before = fetchMock.mock.calls.length
    expect(await state.askForDeviceLocation()).toBe('denied')
    await settle()
    expect(fetchMock.mock.calls.length).toBe(before)
    const s = state.getSkyState()
    expect(s.city).toBe('Toronto')
    expect(s.deviceStatus).toBe('denied')
    expect(window.localStorage.getItem(DEVICE_CELL_KEY)).toBeNull()
    stop()
  })
})

describe('the saved reading is keyed on the place', () => {
  const toronto: SavedSkyReading = {
    location: { lat: 43.7, lon: -79.4, city: 'Toronto', approximate: true },
    city: 'Toronto',
    country: 'CA',
    weather: { ...SKY_PRESETS.cloudy, condition: 'Partly cloudy', temperatureC: 3 },
    fetchedAt: new Date(NOW - 5 * 60_000).toISOString(),
    approximate: false,
  }

  it('a reading for the time zone is not used once this device has its own cell', async () => {
    window.localStorage.setItem(SKY_CACHE_KEY, JSON.stringify(toronto))
    window.localStorage.setItem(SKY_PLACE_KEY, placeKeyFor('auto', null, TZ))
    expect((await load()).getSkyState().city).toBe('Toronto')
    saveDeviceCell(40.7, -74.0, NOW, TZ)
    const s = (await load()).getSkyState()
    expect(s.city).toBeNull()
    expect(s.ready).toBe(false)
  })

  it('a reading saved before places existed counts as the time zone’s', async () => {
    window.localStorage.setItem(SKY_CACHE_KEY, JSON.stringify(toronto))
    expect((await load()).getSkyState().city).toBe('Toronto')
    saveDeviceCell(40.7, -74.0, NOW, TZ)
    expect((await load()).getSkyState().city).toBeNull()
  })

  it('an answer is saved under its own place: the device cell, the city, or the time zone', async () => {
    const state = await load()
    state.receiveSkyResponse(answer('/api/account/sky?tz=x&lat=40.7&lon=-74.0') as never)
    expect(window.localStorage.getItem(SKY_PLACE_KEY)).toBe('cell:40.7,-74.0')
    state.receiveSkyResponse({ ...answer('/api/account/sky?tz=x'), source: 'city', mode: 'city' } as never)
    expect(window.localStorage.getItem(SKY_PLACE_KEY)).toBe('city')
    expect(window.localStorage.getItem(SKY_PLACE_MODE_KEY)).toBe('city')
    state.receiveSkyResponse(answer('/api/account/sky?tz=x') as never)
    expect(window.localStorage.getItem(SKY_PLACE_KEY)).toBe(`tz:${TZ}`)
  })

  it('changing the setting forgets the old reading and fetches the new place now', async () => {
    const state = await load()
    const stop = state.startSkyFeed()
    await settle()
    expect(window.localStorage.getItem(SKY_CACHE_KEY)).not.toBeNull()
    const before = fetchMock.mock.calls.length
    state.skyPlaceChanged('city')
    expect(window.localStorage.getItem(SKY_CACHE_KEY)).toBeNull()
    expect(window.localStorage.getItem(SKY_PLACE_MODE_KEY)).toBe('city')
    expect(fetchMock.mock.calls.length).toBe(before + 1)
    expect(fetchMock.mock.calls.at(-1)![1]).toMatchObject({ cache: 'no-store' })
    stop()
  })
})
